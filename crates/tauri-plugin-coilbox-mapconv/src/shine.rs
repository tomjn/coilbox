//! The shine of metal ground under the engine's sun (#6548). A shine map says where the
//! ground of a map shines. An import from Total Annihilation's metal world starts with one.
//! Compile makes the engine's specular texture of it and of the ground's own picture.

use std::path::Path;

use image::imageops::FilterType;
use image::{GrayImage, Luma, Rgb, RgbImage, Rgba, RgbaImage};

use crate::archive::{archive_root, maps_dir};
use crate::sidecar::CompileOpts;
use crate::tile_ground::{self, Placed};
use crate::tile_look::{hash, is_as_written};
use crate::{heightmap, mapinfo_write, project_files, splat, ta_tiles, Cancel};

/// The texture, in the map's `maps/`.
pub const SHINE_FILE: &str = "coilbox_shine.dds";

/// The hash of the texture that [`apply`] wrote, beside the map's folders. A map that was
/// decompiled has a texture of this name too, and no shine map to make it again from.
pub(crate) const RECORD_FILE: &str = "coilbox-shine.txt";

/// The longest side of a map that gets a texel for each 4 pixels of its ground, which shows
/// the seams of the plates. A longer one gets one for each 8, or its texture would be up to
/// 89 MB.
const FINE: u32 = 8192;

/// The engine adds the texture to the ground where the sun is mirrored. At this much of the
/// ground's own colour the art still reads there.
const STRENGTH: f32 = 0.6;

/// Ground as dark as the first does not shine, such as seams and painted shadow, and ground
/// as bright as the second shines fully.
const LIGHT: (f32, f32) = (0.1, 0.45);

/// The same for how much colour it has. Rust has the most, and shines half as much.
const COLOUR: (f32, f32) = (0.08, 0.3);
const RUST: f32 = 0.5;

fn smooth(value: f32, (from, to): (f32, f32)) -> f32 {
    let part = ((value - from) / (to - from)).clamp(0.0, 1.0);
    part * part * (3.0 - 2.0 * part)
}

/// The texel for ground of this colour, which `shine` from 0 to 1 is the map's word on. The
/// engine takes a sharper highlight for a higher alpha, and this is the sharpest.
fn texel(Rgb(ground): Rgb<u8>, shine: f32) -> Rgba<u8> {
    let [r, g, b] = ground.map(|part| f32::from(part) / 255.0);
    let light = 0.3 * r + 0.59 * g + 0.11 * b;
    let colour = r.max(g).max(b) - r.min(g).min(b);
    let much = STRENGTH * shine * smooth(light, LIGHT) * (1.0 - RUST * smooth(colour, COLOUR));
    let [r, g, b] = [r, g, b].map(|part| (part * much * 255.0).round() as u8);
    Rgba([r, g, b, 255])
}

/// The texture for `ground`, or nothing where none of it shines.
fn draw(ground: &RgbImage, shine: &GrayImage) -> Option<RgbaImage> {
    let step = if ground.width().max(ground.height()) > FINE {
        8
    } else {
        4
    };
    let size = (ground.width() / step, ground.height() / step);
    let small = image::imageops::thumbnail(ground, size.0, size.1);
    // Its cells have hard edges, as the tiles of the game's ground do.
    let shine = image::imageops::resize(shine, size.0, size.1, FilterType::Nearest);
    let made = RgbaImage::from_fn(size.0, size.1, |x, y| {
        let Luma([much]) = *shine.get_pixel(x, y);
        texel(*small.get_pixel(x, y), f32::from(much) / 255.0)
    });
    let shines = made.pixels().any(|pixel| pixel.0[..3] != [0; 3]);
    shines.then_some(made)
}

/// Whether a place in pixels of the ground is under water, by the heights in `opts`, which
/// have the tiles and the patches. Nowhere is where the map has no heights.
fn water(
    opts: &CompileOpts,
    size: (u32, u32),
    out_dir: &Path,
) -> Result<impl Fn(u32, u32) -> bool, String> {
    let columns = size.0 as usize / 8 + 1;
    let samples = (columns, size.1 as usize / 8 + 1);
    let range = opts.minh.zip(opts.maxh);
    let found = match opts.heightmap.as_ref().zip(range) {
        Some((heights, range)) => {
            let source = heightmap::read(&out_dir.join(heights), size)?;
            Some((tile_ground::compiled(&source, samples, opts.noclamp), range))
        }
        None => None,
    };
    Ok(move |x: u32, z: u32| {
        found.as_ref().is_some_and(|(words, range)| {
            let word = words[z as usize / 8 * columns + x as usize / 8];
            tile_ground::height_of(word, *range) <= 0.0
        })
    })
}

/// `shine` with the terrain tiles over it. Only those of the metal world shine, and only
/// above the water, as on an import. `is_wet` is for a place in pixels of the ground.
fn with_tiles(
    shine: GrayImage,
    size: (u32, u32),
    tiles: &Placed,
    is_wet: impl Fn(u32, u32) -> bool,
) -> Result<GrayImage, String> {
    let covered = tile_ground::squares(tiles, size, |_| true)?;
    let metal = tile_ground::squares(tiles, size, |tile| {
        ta_tiles::planet_of(&tile.world) == ta_tiles::METAL
    })?;
    // One pixel for each 16 of the ground, as the import writes it, or finer.
    let wide = shine.width().max(size.0 / 16);
    let high = shine.height().max(size.1 / 16);
    let mut shine = image::imageops::resize(&shine, wide, high, FilterType::Nearest);
    let across = size.0 as usize / tile_ground::SQUARE;
    for (x, y, pixel) in shine.enumerate_pixels_mut() {
        // The middle of the pixel.
        let place = |at: u32, of: u32, side: u32| {
            ((2 * u64::from(at) + 1) * u64::from(side) / (2 * u64::from(of))) as u32
        };
        let (x, z) = (place(x, wide, size.0), place(y, high, size.1));
        let square = |at: u32| at as usize / tile_ground::SQUARE;
        let at = square(z) * across + square(x);
        if covered[at] {
            let shines = metal[at] && !is_wet(x, z);
            *pixel = Luma([if shines { 255 } else { 0 }]);
        }
    }
    Ok(shine)
}

/// Writes the texture of the ground in `opts`, which has its tiles and marks, and names it
/// in the `mapinfo.lua` that is there. Without a shine map, the one that an earlier compile
/// wrote goes. `mapcompile` runs in `out_dir`.
pub fn apply(
    opts: &CompileOpts,
    tiles: Option<&Placed>,
    out_dir: &Path,
    cancel: &Cancel,
) -> Result<(), String> {
    let root = archive_root(out_dir);
    let path = maps_dir(out_dir).join(SHINE_FILE);
    let record = root.join(RECORD_FILE);
    let made = match &opts.shinemap {
        None => None,
        Some(map) => {
            let map = out_dir.join(map);
            let shine = crate::open_image(&map)
                .map_err(|e| format!("could not read {}: {e}", map.display()))?
                .into_luma8();
            let source = out_dir.join(&opts.maintexture);
            let ground = crate::open_image(&source)
                .map_err(|e| format!("could not read {}: {e}", source.display()))?
                .into_rgb8();
            cancel.check()?;
            let shine = match tiles {
                Some(tiles) => {
                    let size = ground.dimensions();
                    with_tiles(shine, size, tiles, water(opts, size, out_dir)?)?
                }
                None => shine,
            };
            draw(&ground, &shine)
        }
    };
    cancel.check()?;
    if let Some(made) = made {
        let bytes = splat::dds_picture(&made);
        project_files::write(root, &path, &bytes)?;
        project_files::write(root, &record, hash(&bytes))?;
        mapinfo_write::name_shine(out_dir, true)?;
    } else if let Ok(was) = std::fs::read_to_string(&record) {
        // The name goes first. If it cannot, the next compile finds the record and tries
        // again, where a name with no texture would make all of the ground shine.
        let ours = is_as_written(&path, was.trim());
        mapinfo_write::name_shine(out_dir, path.is_file() && !ours)?;
        if ours {
            project_files::remove(root, &path)?;
        }
        project_files::remove(root, &record)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests;
