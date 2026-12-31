//! The textures of the whole map that rooms have besides the ground picture: relief, shine and
//! glow, and how much of the repeating textures of `splat.rs` lies where.
//!
//! In the engine's shader the repeating textures take the place of the relief by the sum of their
//! weights. So a floor has little of them, and least where there is a trim, or no seam would show.

use std::path::Path;

use image::{Rgba, RgbaImage};

use super::below::{shown_decks, Haze, ShownDeck};
use super::edges::{Edges, Near};
use super::light::Lamps;
use super::picture::{Look, Picture};
use super::{Place, Rooms, DROP, FLOOR, LAND, SOLID, SQUARE};
use crate::archive::{archive_root, maps_dir};
use crate::bands::bands;
use crate::mapinfo_write::GLOW;
use crate::shine::Record;
use crate::splat::{self, encode, Source};
use crate::strokes::name_of;
use crate::tile_look::{hash, is_as_written};
use crate::{project_files, Cancel};

/// The texture of the light on the ground, in the map's `maps/`.
pub const GLOW_FILE: &str = "coilbox_glow.dds";

/// The hash of the texture that [`write_glow`] wrote and of what it was made from, beside the
/// map's folders.
pub(crate) const GLOW_RECORD: &str = "coilbox-glow.txt";

/// Raise this when the same rooms would give another glow than before.
const GLOW_RULE: u32 = 4;

/// Raise this when the same rooms would give another relief than before.
const RELIEF_RULE: u32 = 4;

/// The elmos to a texel of the relief, and to one of shine and glow.
const FINE: u32 = 2;
const COARSE: u32 = 4;

/// The exponent of the sun's reflection on ground that is as rough as the first, and on ground
/// that is as smooth as the second.
const ROUGH: (f64, f64) = (0.6, 5.0);
const SMOOTH: (f64, f64) = (0.25, 10.0);

/// How much of the repeating textures there is on a floor, on solid, and near a trim.
const ON_FLOOR: f64 = 0.4;
const ON_SOLID: f64 = 0.45;
const ON_TRIM: f64 = 0.2;

/// What `pixel` answers for each texel of a map of `size` that is not all land, with `step`
/// elmos to each. The others are clear.
fn drawn(
    rooms: &Rooms,
    size: (u32, u32),
    step: u32,
    pixel: impl Fn(&Picture, usize, Place, &Near) -> Option<Rgba<u8>> + Sync,
) -> RgbaImage {
    let (width, height) = (size.0 / step, size.1 / step);
    let picture = Picture::new(rooms, size);
    let edges = Edges::new(rooms);
    let side = SQUARE as u32 / step;
    let parts = bands(height.div_ceil(side) as usize, |part| {
        let rows = part.start as u32 * side..(part.end as u32 * side).min(height);
        let line = width as usize * 4;
        let mut out = vec![0; rows.len() * line];
        for row in part {
            for column in 0..rooms.across {
                let quarters = &rooms.state[(row * rooms.across + column) * 4..][..4];
                if quarters.iter().all(|&state| state == LAND) {
                    continue;
                }
                let near = edges.near(column, row);
                let (left, top) = (column as u32 * side, row as u32 * side);
                for y in top..(top + side).min(height) {
                    for x in left..(left + side).min(width) {
                        let middle = |at: u32| f64::from(at * step) + f64::from(step) / 2.0;
                        let place = (middle(x), middle(y));
                        let Some(quarter) = picture.quarter(place) else {
                            continue;
                        };
                        if let Some(Rgba(own)) = pixel(&picture, quarter, place, &near) {
                            let at = (y - rows.start) as usize * line + x as usize * 4;
                            out[at..at + 4].copy_from_slice(&own);
                        }
                    }
                }
            }
        }
        out
    });
    RgbaImage::from_raw(width, height, parts.concat()).expect("there are bytes for each texel")
}

/// The hash of all that [`relief`] goes by.
pub(crate) fn relief_from(rooms: &Rooms, size: (u32, u32), land: &RgbaImage) -> String {
    // The project's folder can move, and light has no relief.
    let rooms = Rooms {
        folder: String::new(),
        lights: Vec::new(),
        ..rooms.clone()
    };
    name_of(
        format!(
            "{RELIEF_RULE} {size:?} {rooms:?} {}",
            name_of(land.as_raw())
        )
        .as_bytes(),
    )
}

/// The relief of the rooms alone, which is clear on land.
fn own_relief(rooms: &Rooms, size: (u32, u32), step: u32) -> RgbaImage {
    drawn(rooms, size, step, |picture, quarter, place, near| {
        if picture.rooms.seen(quarter) == LAND {
            return None;
        }
        // As steep as in the mockup.
        let (east, south) = picture.slope(place, f64::from(step), near);
        Some(encode(-1.25 * east, -1.25 * south, 1.0))
    })
}

/// The relief of the rooms on a map of `size`, over `land`, which has that of the land at any
/// size. Red is a lean to the east and green one to the south. The alpha says how much of it
/// there is, and is full in the rooms.
pub(crate) fn relief(rooms: &Rooms, size: (u32, u32), land: &RgbaImage) -> RgbaImage {
    let mut made = own_relief(rooms, size, FINE);
    let (width, height) = made.dimensions();
    for (x, y, pixel) in made.enumerate_pixels_mut().filter(|(.., one)| one[3] == 0) {
        let at = |at: u32, of: u32, count: u32| {
            (u64::from(at) * u64::from(of) / u64::from(count)) as u32
        };
        *pixel = *land.get_pixel(at(x, land.width(), width), at(y, land.height(), height));
    }
    made
}

/// How the rooms shine on a map of `size`: red is how much of it is metal, green is unused, blue is
/// 255 where there are rooms, and alpha is how sharp the reflection is.
pub(crate) fn gloss(rooms: &Rooms, size: (u32, u32)) -> RgbaImage {
    gloss_at(rooms, size, COARSE)
}

fn gloss_at(rooms: &Rooms, size: (u32, u32), step: u32) -> RgbaImage {
    let byte = |part: f64| (part.clamp(0.0, 1.0) * 255.0).round() as u8;
    drawn(rooms, size, step, |picture, quarter, place, near| {
        let Look { metal, rough, .. } = match picture.rooms.seen(quarter) {
            FLOOR => picture.floor(quarter, place, near),
            SOLID => picture.solid(place, near),
            // A drop is dark and does not shine.
            DROP => return Some(Rgba([0, 0, 0, 255])),
            _ => return None,
        };
        let part = ((ROUGH.0 - rough) / (ROUGH.0 - SMOOTH.0)).clamp(0.0, 1.0);
        let exponent = ROUGH.1 + (SMOOTH.1 - ROUGH.1) * part;
        // The engine takes 16 times the alpha.
        Some(Rgba([byte(metal), 0, 255, byte(exponent / 16.0)]))
    })
}

/// The light on the ground of a map of `size`, or `None` where there is none. Its alpha is 0,
/// because the engine takes that much of the ground's own colour away.
pub(super) fn glow(rooms: &Rooms, size: (u32, u32)) -> Option<RgbaImage> {
    glow_at(rooms, size, COARSE)
}

pub(super) fn glow_at(rooms: &Rooms, size: (u32, u32), step: u32) -> Option<RgbaImage> {
    let palette = rooms.style.palette();
    let lamps = Lamps::new(rooms, &palette);
    let haze = Haze::new(rooms, &palette);
    let made = drawn(rooms, size, step, |picture, quarter, place, near| {
        let light = match picture.rooms.seen(quarter) {
            FLOOR => lamps.on(quarter, place, &picture.floor(quarter, place, near)),
            SOLID => lamps.on(quarter, place, &picture.solid(place, near)),
            DROP => {
                let lower = picture.lower.at(place);
                haze.as_ref()?.at(place, near, lower, rooms.inland(place))
            }
            _ => return None,
        };
        let [red, green, blue] = light.map(|part| part.clamp(0.0, 255.0).round() as u8);
        Some(Rgba([red, green, blue, 0]))
    });
    let has_light = made.pixels().any(|pixel| pixel.0 != [0; 4]);
    has_light.then_some(made)
}

/// Gives every block of 4 by 4 texels that is nearly of one colour the mean of it. The file keeps such
/// a block to a step of colour, and one of two colours close to each other to 4 or 8, which shows as
/// green and violet bands in dark haze.
fn even(mut picture: RgbaImage) -> RgbaImage {
    let (width, height) = picture.dimensions();
    for top in (0..height).step_by(4) {
        for left in (0..width).step_by(4) {
            let places = (top..(top + 4).min(height))
                .flat_map(|y| (left..(left + 4).min(width)).map(move |x| (x, y)));
            let (mut low, mut high, mut sum, mut count) = ([255; 4], [0; 4], [0_u32; 4], 0);
            for (x, y) in places.clone() {
                for (n, part) in picture.get_pixel(x, y).0.into_iter().enumerate() {
                    low[n] = part.min(low[n]);
                    high[n] = part.max(high[n]);
                    sum[n] += u32::from(part);
                }
                count += 1;
            }
            if low.iter().zip(high).all(|(&low, high)| high - low <= 2) {
                let mean = Rgba(sum.map(|sum| ((sum + count / 2) / count) as u8));
                for (x, y) in places {
                    picture.put_pixel(x, y, mean);
                }
            }
        }
    }
    picture
}

/// The ground of rooms as pictures of the whole map, for the 3D view.
pub(crate) struct Shown {
    /// Clear on land and where one sees through a drop.
    pub colour: RgbaImage,
    /// What is added to that, or `None` where nothing gives light.
    pub light: Option<RgbaImage>,
    /// As [`gloss`].
    pub surface: RgbaImage,
    pub relief: RgbaImage,
    pub lower: Vec<ShownDeck>,
}

/// The longest side of a picture for the 3D view.
const SHOWN: u32 = 2048;

/// The ground of `rooms` on a map of `size`, from the rule that Compile draws with. There is a pixel
/// for each 4 elmos, or for more on a large map.
///
/// # Errors
///
/// Stops when the run is cancelled.
pub(crate) fn shown(rooms: &Rooms, size: (u32, u32), cancel: &Cancel) -> Result<Shown, String> {
    let mut step = COARSE;
    while size.0.max(size.1) / step > SHOWN {
        step *= 2;
    }
    let colour = drawn(rooms, size, step, |picture, quarter, place, near| {
        let (colour, is_hole) = match picture.rooms.seen(quarter) {
            FLOOR => (picture.floor(quarter, place, near).colour, false),
            SOLID => (picture.solid(place, near).colour, false),
            DROP => picture.drop(picture.palette.deep, place, near),
            _ => return None,
        };
        let [red, green, blue] = colour.map(|part| part.clamp(0.0, 255.0).round() as u8);
        Some(Rgba([red, green, blue, if is_hole { 0 } else { 255 }]))
    });
    cancel.check()?;
    let light = glow_at(rooms, size, step);
    cancel.check()?;
    let surface = gloss_at(rooms, size, step);
    cancel.check()?;
    Ok(Shown {
        colour,
        light,
        surface,
        relief: own_relief(rooms, size, step),
        lower: shown_decks(rooms),
    })
}

/// Writes the light on the ground of a map with a ground picture of `size`, and names it in the
/// `mapinfo.lua` that is in `out_dir`. Without any, the one of an earlier compile goes, with its
/// name.
///
/// # Errors
///
/// Says what cannot be written, and stops when the run is cancelled.
pub(crate) fn write_glow(
    rooms: Option<&Rooms>,
    size: (u32, u32),
    out_dir: &Path,
    cancel: &Cancel,
) -> Result<(), String> {
    let root = archive_root(out_dir);
    let path = maps_dir(out_dir).join(GLOW_FILE);
    let record = root.join(GLOW_RECORD);
    let last = Record::read(&record);
    let lit = rooms
        .filter(|rooms| !rooms.lights.is_empty() || !rooms.spots.is_empty() || rooms.has_haze());
    if let Some(rooms) = lit {
        let from = serde_json::to_vec(&(
            GLOW_RULE,
            size,
            (&rooms.state, &rooms.floors, rooms.style, rooms.seed),
            (&rooms.lights, &rooms.spots),
            (&rooms.zones, &rooms.paint),
            (rooms.below, rooms.has_lower_decks()),
        ));
        let from = name_of(&from.map_err(|e| e.to_string())?);
        let is_same = last.as_ref().is_some_and(|last| {
            last.from.as_ref() == Some(&from) && is_as_written(&path, &last.texture)
        });
        if is_same {
            return GLOW.name(out_dir, true);
        }
        if let Some(made) = glow(rooms, size) {
            cancel.check()?;
            let bytes = splat::dds_with(&even(made), |above| even(splat::half_plain(above)));
            project_files::write(root, &path, &bytes)?;
            project_files::write(root, &record, format!("{}\n{from}\n", hash(&bytes)))?;
            return GLOW.name(out_dir, true);
        }
    }
    if let Some(last) = last {
        // The name goes first, as that of the shine does.
        let ours = is_as_written(&path, &last.texture);
        GLOW.name(out_dir, path.is_file() && !ours)?;
        if ours {
            project_files::remove(root, &path)?;
        }
        project_files::remove(root, &record)?;
    }
    Ok(())
}

/// Which of the four repeating textures a map with rooms has, in the order of the channels of its
/// distribution. One that is all rooms has no use for those of land.
pub(crate) fn sources(rooms: &Rooms) -> [Source; 4] {
    if rooms.has_land() {
        [Source::Rock, Source::Metal, Source::Ground, Source::Hull]
    } else {
        [Source::Metal, Source::Hexagons, Source::Hull, Source::Rock]
    }
}

/// The weights of ground that is no room, from rock, pebbles, ground and shore to [`sources`].
pub(crate) fn folded(rooms: &Rooms, [rock, pebbles, ground, shore]: [f64; 4]) -> [f64; 4] {
    if rooms.has_land() {
        [rock, 0.0, pebbles + ground + shore, 0.0]
    } else {
        [0.0, 0.0, 0.0, rock]
    }
}

/// Puts the weights of the rooms on `picture`, a distribution with a pixel for each 8 elmos.
pub(crate) fn lay_weights(rooms: &Rooms, picture: &mut RgbaImage) {
    const STEP: u32 = 8;
    let sources = sources(rooms);
    let has_hexagons = sources.contains(&Source::Hexagons);
    let size = (picture.width() * STEP, picture.height() * STEP);
    let own = drawn(rooms, size, STEP, |picture, quarter, place, near| {
        let state = picture.rooms.seen(quarter);
        let (source, much) = match state {
            FLOOR => {
                let distance = near.nearest(FLOOR, place).0;
                let much = if (8.0..30.0).contains(&distance) {
                    ON_TRIM
                } else {
                    ON_FLOOR
                };
                // Water is smooth.
                let much = much * (1.0 - picture.floor(quarter, place, near).wet);
                if has_hexagons && picture.has_hexagon(place) {
                    (Source::Hexagons, much)
                } else {
                    (Source::Metal, much)
                }
            }
            SOLID => (Source::Hull, ON_SOLID),
            DROP => (Source::Hull, 0.0),
            _ => return None,
        };
        let part = |one: &Source| if *one == source { much } else { 0.0 };
        Some(Rgba(
            sources
                .each_ref()
                .map(|one| (part(one) * 255.0).round() as u8),
        ))
    });
    for (x, y, pixel) in picture.enumerate_pixels_mut() {
        let middle = |at: u32| f64::from(at * STEP + STEP / 2);
        // A pixel with no weights at all is one of the rooms too.
        if rooms.draws((middle(x), middle(y))) {
            *pixel = *own.get_pixel(x, y);
        }
    }
}
