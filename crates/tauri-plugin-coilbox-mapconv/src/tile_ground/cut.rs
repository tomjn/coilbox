//! A piece of the map as it is seen, to make a tile of (issue #6447): the heights and the
//! picture that Compile would give it, with its tiles turned and blended, and the ground
//! detail that is not from the shape of the land alone.
//!
//! The floor under water is the one thing that is not as Compile writes it. That is painted
//! for the map's water to change, and a tile's picture holds what is seen. So the paint is
//! taken off again, unless the author says that the tile has no sea. Then no map paints it, and
//! it is the ground as Compile writes it.

use std::collections::BTreeSet;

use image::imageops::{self, FilterType};
use image::{RgbImage, RgbaImage};

use super::*;
use crate::auto_ground::Rules;
use crate::ground_paint::Layers;
use crate::material_ground::GroundMaterials;
use crate::patch_ground::Water;
use crate::walls::Walls;
use crate::{sea_floor, splat, strokes, vent_mark};

/// A piece of the map, in elmos. All four are multiples of [`GRID`].
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Area {
    pub x: u32,
    pub z: u32,
    pub size_x: u32,
    pub size_z: u32,
}

impl Area {
    /// The columns and rows of squares that it covers on a map of `size`.
    fn squares(&self, size: (u32, u32)) -> Result<[Range<usize>; 2], String> {
        let along = |from: u32, length: u32, side: u32| {
            let end = from.checked_add(length).filter(|&end| end <= side)?;
            let on_grid = [from, length].iter().all(|n| n.is_multiple_of(GRID));
            (length > 0 && on_grid).then_some((from / GRID) as usize..(end / GRID) as usize)
        };
        along(self.x, self.size_x, size.0)
            .zip(along(self.z, self.size_z, size.1))
            .map(|(columns, rows)| [columns, rows])
            .ok_or_else(|| {
                format!("A piece is whole squares of {GRID} elmos, and all of it is on the map.")
            })
    }
}

/// Which floor is painted, and what for.
#[derive(Debug, Clone)]
pub(crate) enum Painted {
    /// None, so the picture shows the ground under the water.
    Nothing,
    /// All of it, as on a map imported from Total Annihilation.
    All(Paint),
    /// That of tiles, because the author's own was never made for the map's water.
    Tiles(Paint),
}

impl Painted {
    pub fn paint(&self) -> Option<&Paint> {
        match self {
            Self::Nothing => None,
            Self::All(paint) | Self::Tiles(paint) => Some(paint),
        }
    }
}

/// The map to cut from.
pub(crate) struct Source<'a> {
    /// The author's own ground picture and heightmap.
    pub picture: &'a Path,
    pub heightmap: &'a Path,
    pub range: (f64, f64),
    pub noclamp: bool,
    pub placed: &'a Placed,
    /// What covers the author's own ground, and what it is painted with.
    pub materials: Option<&'a GroundMaterials>,
    pub painted: &'a Painted,
    /// For a tile with no sea, what Compile paints the tiles and the patches for. With it
    /// the paint stays on.
    pub kept: Option<Option<&'a Paint>>,
    /// The pictures on the ground that belong to no feature.
    pub marks: &'a [vent_mark::Mark],
    /// The paths of the pictures that show the sea with what is in it.
    pub of_sea: BTreeSet<String>,
    /// The author's own splat distribution, which covers the whole map at any size.
    pub distribution: Option<&'a Path>,
}

/// Where the ground is painted, as the ground detail takes it.
fn painted_with(placed: &Placed) -> Option<splat::Painted> {
    let strokes = placed.patches.as_ref()?.painted()?;
    Some(splat::Painted {
        order: strokes.order.clone(),
        squares: strokes.paint.clone(),
    })
}

/// Whether any of these squares is in `area`.
fn reaches(painted: &splat::Painted, area: &Area) -> bool {
    let reaches = |square: usize, from: u32, length: u32| {
        let start = square * strokes::ELMOS;
        start < (from + length) as usize && start + strokes::ELMOS > from as usize
    };
    let mut squares = painted
        .squares
        .keys()
        .filter_map(|key| strokes::place(key).ok());
    squares.any(|(column, row)| {
        reaches(column, area.x, area.size_x) && reaches(row, area.z, area.size_z)
    })
}

/// Whether there is anything of the material of a ramp or a path on one of the pixels of ground
/// detail in `area` of a map of `size`.
fn made_of_reaches(
    placed: &Placed,
    size: (u32, u32),
    area: &Area,
    cancel: &Cancel,
) -> Result<bool, String> {
    let Some(patches) = placed.patches.as_ref().filter(|all| all.has_made_of()) else {
        return Ok(false);
    };
    let layers = Layers {
        order: &[],
        paint: None,
        landforms: &patches.landforms,
    };
    let list = patches.materials.as_slice();
    let planes = layers.materials(list).into_iter().map(|(plane, _)| plane);
    let wanted = (list, planes.collect());
    let sides = area.x..area.x + area.size_x;
    let folder = Path::new(&placed.folder);
    let mut amounts = layers.amounts(folder, wanted, size, sides.clone(), cancel)?;
    for z in (area.z..area.z + area.size_z).step_by(8) {
        if amounts.reach(z..z + 8, cancel)? {
            let line = amounts.line(f64::from(z) + 4.0);
            let mut places = sides.clone().step_by(8);
            if places.any(|x| line.at(f64::from(x) + 4.0).is_some()) {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

/// Whether a rule of automatic ground lays anything on one of the pixels of ground detail in
/// `area`, in the squares that are `bare`. `heights` are those of a whole map of `size`.
fn rules_reach(
    materials: Option<&GroundMaterials>,
    heights: &[f64],
    size: (u32, u32),
    area: &Area,
    bare: impl Fn(usize, usize) -> bool,
) -> Result<bool, String> {
    let sides = area.x..area.x + area.size_x;
    let rules = materials.map(|all| Rules::new(all, heights, size, sides.clone()));
    let Some(mut rules) = rules.transpose()?.flatten() else {
        return Ok(false);
    };
    for z in (area.z..area.z + area.size_z).step_by(8) {
        rules.reach(z..z + 8, &Cancel::default())?;
        let line = rules.line(f64::from(z) + 4.0);
        let mut places = sides.clone().step_by(8);
        if places.any(|x| {
            bare((x / GRID) as usize, (z / GRID) as usize)
                && line
                    .at(f64::from(x) + 4.0)
                    .iter()
                    .any(|&amount| amount > 0.0)
        }) {
            return Ok(true);
        }
    }
    Ok(false)
}

pub(crate) struct Piece {
    pub words: Vec<u16>,
    /// The heights above the water that 0 and 65535 stand for, the lower one first.
    pub range: (f64, f64),
    pub picture: RgbImage,
    /// Whether some of the ground is a hole. The picture has the colour that is stored there.
    pub holes: bool,
    /// Whether what is under water can be a sea in the picture.
    pub sea: bool,
    /// The mean colour of the floor that the paint was taken off, where it was off some.
    pub sea_colour: Option<[u8; 3]>,
    /// The tiles that show in it, the one that covers the most first.
    pub tiles: Vec<Tile>,
    /// The splat distribution that the tile is to carry, if it is to have one.
    pub distribution: Option<RgbaImage>,
}

/// Cuts `area` out of the map.
///
/// # Errors
///
/// As [`apply`], and where the area is not on the map or not on the grid.
pub(crate) fn cut(source: Source, area: &Area, cancel: &Cancel) -> Result<Piece, String> {
    let Source {
        picture, placed, ..
    } = source;
    placed.check()?;
    let own = source.painted.paint();
    let keep = source.kept.is_some();
    // What the tiles and the patches are painted for.
    let put = source.kept.unwrap_or(own);
    let paint = put.or(own);
    for paint in [own, put].into_iter().flatten() {
        paint.check()?;
    }
    let unread = |e: image::ImageError| format!("could not read {}: {e}", picture.display());
    let size = heightmap::dimensions(picture).map_err(unread)?;
    let [columns, rows] = area.squares(size)?;
    let folder = Path::new(&placed.folder);
    let sets = read_sets(folder, &placed.tiles)?;
    let found = find(&placed.tiles, &sets)?;
    let land = Land::new(&found, size)?;
    let owners = &land.owners;
    let (words, range) = land.heights(
        placed,
        &found,
        source.heightmap,
        source.range,
        source.noclamp,
        cancel,
    )?;
    let sea_floor = placed.sea_floor.as_ref();
    let floor_of = |words: &[u16], range| {
        let floor = Floor::new(paint?, owners.columns(), words, range);
        Some(floor.with_sea(sea_floor))
    };
    let under = floor_of(&words, range).filter(|_| sea_floor.is_some());
    let (words, range) = placed.raise(words, &land, range, cancel)?;
    let floor = floor_of(&words, range);

    let ground = Ground::new(crate::open_image(picture).map_err(unread)?);
    let mut ground = ground.part(&columns, &rows);
    let elmos: Vec<f64> = words.iter().map(|&word| height_of(word, range)).collect();
    if let Some(materials) = source.materials {
        materials.lay(&mut ground, &elmos, cancel)?;
    }
    draw_tiles(
        &mut ground,
        (&found, &land),
        (&columns, &rows),
        placed.blend,
        floor.as_ref().filter(|_| put.is_some()),
        under.as_ref(),
        false,
        cancel,
    )?;
    if let Some(floor) = floor.as_ref().filter(|_| sea_floor.is_some()) {
        let tiled = |column, row| owners.at(column, row).is_some();
        sea_floor::paint_ground(&mut ground, floor, tiled, cancel)?;
    }
    let is_painted = |column: usize, row: usize| match source.painted {
        Painted::Nothing => false,
        Painted::All(_) => true,
        Painted::Tiles(_) => owners.at(column, row).is_some(),
    };
    // Which pixels show a patch, on a map whose own floor is not painted.
    let mut art = None;
    if let Some(patches) = &placed.patches {
        let walls = patches.goes_by_heights().then(|| Walls::new(&elmos, size));
        let walls = walls.flatten();
        // There, the picture of a patch goes on the author's as it is. What Compile paints it
        // with is for the water.
        let water = put.map(|paint| {
            let water = Water::new(paint, words.clone(), range, size);
            if keep {
                return water;
            }
            let squares = 0..owners.squares.len();
            let painted = squares.map(|at| is_painted(at % owners.across, at / owners.across));
            water.only(painted.collect())
        });
        patches.draw(&mut ground, water.as_ref(), walls.as_ref(), cancel)?;
        if matches!(source.painted, Painted::Tiles(_)) {
            let mut blank = Ground {
                size: ground.size,
                map: ground.map,
                corner: ground.corner,
                channels: 4,
                pixels: vec![0; ground.size.0 as usize * ground.size.1 as usize * 4].into(),
            };
            patches.draw(&mut blank, None, walls.as_ref(), cancel)?;
            art = Some(blank);
        }
    }
    let mut pixels = ground.pixels.as_chunks::<4>().0.iter();
    let holes = ground.channels == 4 && pixels.any(|pixel| pixel[3] < SOLID);
    let mut picture = ground.into_rgb();

    let sea = paint.map(|paint| {
        let samples = land.samples();
        let heights = Words::from_raw(samples.0 as u32, samples.1 as u32, words.clone())
            .expect("there is a word for each sample");
        vent_mark::Sea::new(paint.clone(), source.of_sea, heights, range, size)
    });
    let origin = (area.x, area.z);
    let painted_at = |x: u32, y: u32| is_painted((x / GRID) as usize, (y / GRID) as usize);
    vent_mark::stamp_piece(
        &mut picture,
        origin,
        folder,
        source.marks,
        sea.as_ref(),
        |x, y| keep || painted_at(x, y),
    )?;

    // Every pixel under water, for one way back. What is no sea in a picture is tinted by the
    // map's water, and the look of it has that tint.
    let (mut sums, mut count) = ([0u64; 3], 0u64);
    let squares = rows
        .clone()
        .flat_map(|row| columns.clone().map(move |column| (column, row)));
    if let Some(floor) = &floor {
        for (column, row) in squares.clone().filter(|&(x, z)| is_painted(x, z)) {
            cancel.check()?;
            let at = (column - columns.start, row - rows.start);
            change_square(&mut picture, at, |square| {
                floor.under_water((column, row), square, |_, height, slope, pixel| {
                    if !keep {
                        *pixel = floor
                            .paint
                            .shown_on_slope(Shows::Sea, -height, slope, *pixel);
                    }
                    for (sum, &part) in sums.iter_mut().zip(&*pixel) {
                        *sum += u64::from(part);
                    }
                    count += 1;
                });
            });
        }
    }

    // A patch under water there is a picture of the sea too.
    if let (Some(sea), Some(art)) = (&sea, &art) {
        let shown = art.pixels.as_chunks::<4>().0.iter();
        for ((x, y, pixel), shown) in picture.enumerate_pixels().zip(shown) {
            let (x, y) = (x + area.x, y + area.z);
            if shown[3] >= SOLID && !painted_at(x, y) && sea.depth(x, y).is_some() {
                for (sum, &part) in sums.iter_mut().zip(&pixel.0) {
                    *sum += u64::from(part);
                }
                count += 1;
            }
        }
    }

    // The same word can be a step above or below the height it was made from.
    let step = (range.1 - range.0).abs() / 65535.0;
    let (mut in_sea, mut in_plain) = (false, false);
    for (column, row) in squares.clone() {
        let first = (row * owners.columns() + column) * STEP;
        let lowest = (0..=STEP)
            .flat_map(|z| &words[first + z * owners.columns()..][..=STEP])
            .min()
            .map_or(0.0, |&word| height_of(word, range));
        let own_sea = owners
            .at(column, row)
            .is_some_and(|tile| found[tile].tile.sea.is_some());
        if own_sea {
            in_sea |= lowest <= step;
        } else {
            in_plain |= lowest < -step;
        }
    }

    let mut covers: BTreeMap<usize, usize> = BTreeMap::new();
    for tile in squares.filter_map(|(column, row)| owners.at(column, row)) {
        *covers.entry(tile).or_default() += 1;
    }
    // Whether the author's own ground shows in it.
    let bare = covers.values().sum::<usize>() < columns.len() * rows.len();
    let mut covers: Vec<(usize, usize)> = covers.into_iter().collect();
    covers.sort_by_key(|&(_, squares)| std::cmp::Reverse(squares));

    let tiles: Vec<Tile> = covers
        .into_iter()
        .map(|(tile, _)| found[tile].tile.clone())
        .collect();
    let painted_with = painted_with(placed);
    // That of the whole map, as Write ground detail and the engine have it.
    let detail = if let Some(own) = source.distribution {
        let own = crate::open_source(own)?.into_rgba8();
        Some(imageops::resize(
            &own,
            size.0 / 8,
            size.1 / 8,
            FilterType::Triangle,
        ))
    } else if tiles.iter().any(|tile| tile.distribution.is_some())
        || (bare && source.materials.is_some_and(GroundMaterials::has_cover))
        || rules_reach(source.materials, &elmos, size, area, |column, row| {
            owners.at(column, row).is_none()
        })?
        || painted_with
            .as_ref()
            .is_some_and(|painted| reaches(painted, area))
        || made_of_reaches(placed, size, area, cancel)?
    {
        let samples = land.samples();
        let map = splat::Heights {
            w: samples.0,
            h: samples.1,
            elmos,
        };
        let over = splat::Over {
            tiles: Some(placed),
            materials: source.materials,
            painted: painted_with.as_ref(),
            landforms: placed.patches.as_ref().map_or(&[], |all| &all.landforms),
            rooms: None,
        };
        Some(splat::distribution(&map, over)?)
    } else {
        None
    };
    let detail = detail.map(|detail| {
        let part = imageops::crop_imm(
            &detail,
            area.x / 8,
            area.z / 8,
            area.size_x / 8,
            area.size_z / 8,
        );
        part.to_image()
    });

    let samples = |of: &Range<usize>| of.start * STEP..=of.end * STEP;
    Ok(Piece {
        words: samples(&rows)
            .flat_map(|z| &words[z * owners.columns()..][samples(&columns)])
            .copied()
            .collect(),
        range,
        picture,
        holes,
        sea: count > 0 || (in_sea && !in_plain),
        sea_colour: (count > 0 && !keep).then(|| sums.map(|sum| ((sum + count / 2) / count) as u8)),
        tiles,
        distribution: detail,
    })
}

/// Draws the tiles that show in a part of the map. `under` is the floor without the patches, for
/// the joins of tiles whose bare floor is painted. Compile has the colours of a tile from a game
/// with a palette fitted to the blocks of a compiled map, which is what `fit` is for. A piece
/// that is cut out goes without, because it is fitted once it is placed.
#[allow(clippy::too_many_arguments)]
pub(super) fn draw_tiles(
    ground: &mut Ground,
    (found, land): (&[Found], &Land),
    (columns, rows): (&Range<usize>, &Range<usize>),
    blend: u32,
    floor: Option<&Floor>,
    under: Option<&Floor>,
    fit: bool,
    cancel: &Cancel,
) -> Result<(), String> {
    // Those that show in the part, or no more than `off` squares from it, each list with the
    // number of its picture.
    let within = |off: usize| -> Vec<(usize, Vec<Shown>)> {
        let near = |of: &Range<usize>, at: usize| at + off >= of.start && at < of.end + off;
        land.shown
            .values()
            .enumerate()
            .map(|(n, shown)| {
                let here = shown
                    .iter()
                    .filter(|shown| near(columns, shown.on_map.0) && near(rows, shown.on_map.1));
                (n, here.cloned().collect::<Vec<_>>())
            })
            .filter(|(_, shown)| !shown.is_empty())
            .collect()
    };
    let named = |shown: &[Shown], e: String| found[shown[0].placed].placed.fail(e);
    let mut joins = Joins::new(blend, &land.owners);
    let mut palettes = vec![false; land.shown.len()];
    if blend > 0 || fit {
        // A square is blended with those round it.
        for (n, shown) in within(1) {
            let palette = look_at(found, &shown, &land.owners, &mut joins, under, cancel)
                .map_err(|e| named(&shown, e))?;
            palettes[n] = fit && palette;
        }
    }
    let change = |square: &Shown, picture: &mut [u8]| {
        joins.blend(&land.owners, square, picture);
        if let Some(floor) = floor {
            floor.paint(square, &found[square.placed], picture);
        }
    };
    for (n, shown) in within(0) {
        draw(ground, found, &shown, palettes[n], change, cancel).map_err(|e| named(&shown, e))?;
    }
    Ok(())
}

impl Ground<'_> {
    /// The part of the whole picture in these columns and rows of squares.
    pub(crate) fn part(&self, columns: &Range<usize>, rows: &Range<usize>) -> Ground<'static> {
        let line = self.size.0 as usize * self.channels;
        let across = columns.start * SQUARE * self.channels..columns.end * SQUARE * self.channels;
        let pixels: Vec<u8> = (rows.start * SQUARE..rows.end * SQUARE)
            .flat_map(|y| &self.pixels[y * line..][across.clone()])
            .copied()
            .collect();
        Ground {
            size: (
                (columns.len() * SQUARE) as u32,
                (rows.len() * SQUARE) as u32,
            ),
            map: self.map,
            corner: (columns.start, rows.start),
            channels: self.channels,
            pixels: pixels.into(),
        }
    }

    fn into_rgb(self) -> RgbImage {
        let pixels = if self.channels == 3 {
            self.pixels.into_vec()
        } else {
            let colours = self.pixels.chunks_exact(self.channels);
            colours.flat_map(|pixel| &pixel[..3]).copied().collect()
        };
        RgbImage::from_raw(self.size.0, self.size.1, pixels).expect("there are pixels for its size")
    }
}

/// Changes the square at a column and row of `picture`, which `change` gets on its own.
fn change_square(
    picture: &mut RgbImage,
    (column, row): (usize, usize),
    change: impl FnOnce(&mut [u8]),
) {
    let stride = picture.width() as usize * 3;
    let lines = |y: usize| {
        let first = (row * SQUARE + y) * stride + column * SQUARE * 3;
        first..first + SQUARE * 3
    };
    let mut square: Vec<u8> = (0..SQUARE)
        .flat_map(|y| &picture.as_raw()[lines(y)])
        .copied()
        .collect();
    change(&mut square);
    let pixels: &mut [u8] = picture;
    let read = square.as_chunks::<{ SQUARE * 3 }>().0;
    for (y, line) in read.iter().enumerate() {
        pixels[lines(y)].copy_from_slice(line);
    }
}
