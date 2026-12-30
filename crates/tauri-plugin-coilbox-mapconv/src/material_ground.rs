//! Covers the author's ground with a picture that repeats (issue #7358), and lays the rules of
//! automatic ground on it (#7359). It is the first layer of `ground_pass.rs`, and all else goes
//! on it: the terrain tiles, the painted sea floor, the patches and the marks.
//!
//! `src/mapconv/materialShader.ts` has the same rule for the 3D view.

use std::path::{Path, PathBuf};
use std::thread;

use image::{imageops, RgbImage};
use serde::{Deserialize, Serialize};

use crate::auto_ground::{AutoGround, Rules};
use crate::ground_pass::{stamp, Keys, Layer, MapHeights};
use crate::ground_picture::{Ground, SOLID};
use crate::heightmap;
use crate::material_cells::{cell_at, CELLS, RULE};
use crate::patch_ground::{origin, sin_cos};
use crate::project::TOO_MANY_PIXELS;
use crate::rough;
use crate::strokes::{self, Kind, Squares};
use crate::tile_ground::height_of;
use crate::vent_mark::inside;
use crate::walls::{self, Walls};
use crate::Cancel;

/// The rows of pixels that are drawn before the next squares are read. A square is as high.
const STRIP: u32 = strokes::ELMOS as u32;

/// The samples that a pixel's slope and its place on the waterline are worked out from are
/// less than this many elmos away.
const BESIDE: f64 = 32.0;

/// A material, as `coilbox-map.json` has it.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Material {
    pub id: String,
    /// The path of its picture in the project's folder.
    pub picture: String,
    /// How many elmos the width of the picture covers.
    pub tile_size: f64,
    /// Degrees clockwise, seen from above with north up.
    pub angle: f64,
    /// How many cells its picture has along each side, or none for a picture that repeats. The
    /// project's file can have any number, and only 16 can be drawn.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cells: Option<f64>,
    /// What the author sees it called. No file depends on it.
    #[serde(default, skip_serializing)]
    pub name: Option<String>,
    /// The kind of ground detail that goes with it, for what makes that.
    #[serde(default, skip_serializing)]
    pub detail: Option<Detail>,
    /// Whether it shines under the sun, for what makes the texture of that. The ground picture
    /// is the same either way.
    #[serde(default, skip_serializing)]
    pub shine: bool,
    /// Whether it is turned to follow a wall, as [`Walls`] has it. The page says so for Ribbed
    /// metal.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub turns: bool,
    /// Whether it lies as `rough.rs` says. The Rock and the Soil of today do.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub rough: bool,
    /// What its colour is multiplied by from place to place, as [`rough::tone`] says.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tones: Option<[[f64; 3]; 3]>,
    /// About how much of a shore of it is not there, from 0 to 1. With 0 only its edge goes in
    /// and out, as that of a rough one does in any case.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gaps: Option<f64>,
}

/// A kind of ground detail, in the order of the channels of a splat distribution, or none.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Detail {
    Rock,
    Pebbles,
    Ground,
    Shore,
    None,
}

impl Detail {
    /// The channels of ground that has nothing else, from 0 to 1.
    pub(crate) fn weights(self) -> [f64; 4] {
        match self {
            Self::Rock => [1.0, 0.0, 0.0, 0.0],
            Self::Pebbles => [0.0, 1.0, 0.0, 0.0],
            Self::Ground => [0.0, 0.0, 1.0, 0.0],
            Self::Shore => [0.0, 0.0, 0.0, 1.0],
            Self::None => [0.0; 4],
        }
    }
}

impl Material {
    /// The gaps in a shore of it, or none where that has a smooth edge.
    pub(crate) fn shore_gaps(&self) -> Option<f64> {
        self.gaps.or(self.rough.then_some(0.0))
    }

    /// Whether how it lies at a place goes by the heights of the map.
    pub(crate) fn goes_by_heights(&self) -> bool {
        self.turns || self.rough || self.tones.is_some()
    }

    /// How an error names it.
    fn fail(&self, why: impl std::fmt::Display) -> String {
        let name = self.name.as_ref().unwrap_or(&self.id);
        format!("Ground material \"{name}\": {why}")
    }

    /// The path of its picture in the project in `folder`, and the stamp of that. With cells it
    /// has the number of the rule that lays them too, and so has one that lies by `rough.rs`, so
    /// that ground of an earlier rule is drawn again.
    pub(crate) fn stamp(&self, folder: &Path) -> Result<(PathBuf, String), String> {
        let file = inside(folder, &self.picture).map_err(|e| self.fail(e))?;
        let mut stamp = stamp(&file).map_err(|e| self.fail(e))?;
        if self.cells.is_some() {
            stamp.push_str(&format!(" {RULE}"));
        }
        if self.rough || self.tones.is_some() || self.gaps.is_some() {
            stamp.push_str(&format!(" rough {}", rough::RULE));
        }
        Ok((file, stamp))
    }

    pub(crate) fn check(&self) -> Result<(), String> {
        if !(self.tile_size.is_finite() && self.tile_size > 0.0 && self.angle.is_finite()) {
            return Err(self.fail("its size or angle cannot be used."));
        }
        match self.cells {
            Some(cells) if cells != f64::from(CELLS) => Err(self.fail(format_args!(
                "it has {cells} cells along each side of its picture, and can only have {CELLS}."
            ))),
            _ => Ok(()),
        }
    }

    /// Reads its picture from the project in `folder`.
    pub fn read(&self, folder: &Path) -> Result<Pattern, String> {
        self.check()?;
        let file = inside(folder, &self.picture).map_err(|e| self.fail(e))?;
        let (width, height) = heightmap::dimensions(&file)
            .map_err(|e| self.fail(format_args!("could not read {}: {e}", file.display())))?;
        if u64::from(width) * u64::from(height) >= TOO_MANY_PIXELS {
            return Err(self.fail(format_args!(
                "{} is {width} × {height}px, which is too large.",
                self.picture
            )));
        }
        if self.cells.is_some() && !(width == height && width.is_multiple_of(CELLS)) {
            return Err(self.fail(format_args!(
                "{} is {width} × {height}px, and cannot be cut into {CELLS} by {CELLS} cells. \
                 It must be square, with sides that divide by {CELLS}.",
                self.picture
            )));
        }
        let picture = crate::open_source(&file).map_err(|e| self.fail(e))?;
        Ok(Pattern::new(
            picture.into_rgb8(),
            self.tile_size,
            self.angle,
            (self.cells.is_some(), self.turns, self.rough),
        )
        .with_tones(self.tones))
    }
}

/// Refuses a second material with cells among those on a map, because the 3D view can only
/// draw one.
pub(crate) fn check_cells<'a>(all: impl Iterator<Item = &'a Material>) -> Result<(), String> {
    let mut with_cells = all.filter(|material| material.cells.is_some());
    let first = with_cells.next().map(|material| &material.id);
    match with_cells.find(|material| Some(&material.id) != first) {
        Some(second) => {
            Err(second.fail("another material on the map has cells too, and only one can."))
        }
        None => Ok(()),
    }
}

/// The picture of a material as it lies on the ground.
pub(crate) struct Pattern {
    /// With no more pixels than elmos, or it would shimmer.
    pixels: RgbImage,
    /// The elmos that it covers before it is turned.
    size: (f64, f64),
    /// Whether it is a grid of cells, one of which shows at each place, and does not repeat.
    has_cells: bool,
    turn: Turn,
    /// How it is turned on a slanted wall, where it follows those.
    on_slanted: Option<Turn>,
    is_rough: bool,
    tones: Option<[[f64; 3]; 3]>,
}

/// The sine and the cosine of how far a picture is turned.
type Turn = (f64, f64);

impl Pattern {
    fn new(
        pixels: RgbImage,
        tile_size: f64,
        angle: f64,
        (has_cells, turns, is_rough): (bool, bool, bool),
    ) -> Self {
        let (width, height) = pixels.dimensions();
        let size = (tile_size, tile_size * f64::from(height) / f64::from(width));
        let side = |pixels: u32, elmos: f64| f64::from(pixels).min(elmos.ceil()) as u32;
        let small = (side(width, size.0), side(height, size.1));
        Self {
            pixels: if has_cells {
                let own = width / CELLS;
                let small = side(own, tile_size / f64::from(CELLS));
                if small == own {
                    pixels
                } else {
                    smaller_cells(&pixels, small)
                }
            } else if small == (width, height) {
                pixels
            } else {
                mean(&pixels, small)
            },
            size,
            has_cells,
            turn: sin_cos(angle),
            on_slanted: turns.then(|| sin_cos(angle + 45.0)),
            is_rough,
            tones: None,
        }
    }

    fn with_tones(self, tones: Option<[[f64; 3]; 3]>) -> Self {
        Self { tones, ..self }
    }

    /// The colour of the ground at a pixel of the whole map, which has these `walls`.
    pub fn at(&self, x: u32, y: u32, walls: Option<&Walls>) -> [f64; 3] {
        let (x, z) = (f64::from(x) + 0.5, f64::from(y) + 0.5);
        if let Some(ground) = walls.filter(|_| self.is_rough) {
            return self.rough_at(x, z, ground);
        }
        if let Some((tones, ground)) = self.tones.as_ref().zip(walls) {
            let (east, south) = ground.rise(x, z);
            let slope = (east * east + south * south).sqrt();
            let tone = rough::tone(tones, x, z, ground.height(x, z), slope);
            let own = self.flat_at(x, z, self.turn);
            return std::array::from_fn(|n| (own[n] * tone[n]).min(255.0));
        }
        let slanted = self.on_slanted.zip(walls);
        let slanted = slanted.filter(|(_, walls)| walls.is_slanted(x, z));
        self.flat_at(x, z, slanted.map_or(self.turn, |(turn, _)| turn))
    }

    /// The colour at a place on ground with these heights, by the rule of `rough.rs`.
    fn rough_at(&self, x: f64, z: f64, ground: &Walls) -> [f64; 3] {
        let (east, south) = ground.rise(x, z);
        let slope = (east * east + south * south).sqrt();
        let (steep, side) = (rough::steep(slope), rough::from_side(slope));
        let height = ground.height(x, z);
        let tones = self.tones.as_ref();
        let tone = tones.map_or([1.0; 3], |all| rough::tone(all, x, z, height, slope));
        let toned = |colour: [f64; 3], by: f64| -> [f64; 3] {
            std::array::from_fn(|n| (colour[n] * tone[n] * by).min(255.0))
        };
        if steep <= 0.0 && side <= 0.0 {
            return toned(self.flat_at(x, z, self.turn), 1.0);
        }
        let of_east = rough::from_east(east, south);
        let parts = [
            (1.0 - side, x, z),
            (side * of_east, z, -height),
            (side * (1.0 - of_east), x, -height),
        ];
        let mut colour = [0.0; 3];
        for (share, across, down) in parts.into_iter().filter(|part| part.0 > 0.0) {
            let own = self.flat_at(across, down, self.turn);
            for (sum, own) in colour.iter_mut().zip(own) {
                *sum += own * share;
            }
        }
        let shade = 1.0 + (rough::shade(&rough::layer(x, z, height)) - 1.0) * steep;
        toned(colour, shade)
    }

    /// The colour of the picture at a place, where it is turned as much.
    fn flat_at(&self, x: f64, z: f64, (sin, cos): Turn) -> [f64; 3] {
        let across = x * cos + z * sin;
        let down = z * cos - x * sin;
        // The pixels on both sides of the place, and how far it is from the first.
        let ((west, east, across), (north, south, down)) = if self.has_cells {
            self.in_cell(across, down)
        } else {
            let (width, height) = self.pixels.dimensions();
            let along = |elmos: f64, size: f64, pixels: u32| {
                let at = (elmos / size).rem_euclid(1.0) * f64::from(pixels) - 0.5;
                let first = at.floor();
                let on = |at: f64| (at as i64).rem_euclid(i64::from(pixels)) as u32;
                (on(first), on(first + 1.0), at - first)
            };
            (
                along(across, self.size.0, width),
                along(down, self.size.1, height),
            )
        };
        let pixel = |x, y| self.pixels.get_pixel(x, y).0.map(f64::from);
        let mix = |a: [f64; 3], b: [f64; 3], share: f64| -> [f64; 3] {
            std::array::from_fn(|n| a[n] + (b[n] - a[n]) * share)
        };
        mix(
            mix(pixel(west, north), pixel(east, north), across),
            mix(pixel(west, south), pixel(east, south), across),
            down,
        )
    }

    /// The columns and rows of pixels round a place in the cell that shows there, held to the
    /// inside of that cell. The place is in elmos as the material lies.
    fn in_cell(&self, across: f64, down: f64) -> (Beside, Beside) {
        let cells = f64::from(CELLS);
        // Whole numbers here are the sides of cells, as `materialCells.ts` has it.
        let (across, down) = (across * cells / self.size.0, down * cells / self.size.0);
        let (column, row) = (across.floor(), down.floor());
        let cell = cell_at(column as i32, row as i32);
        let side = self.pixels.width() / CELLS;
        let along = |part: f64, cell: u32| {
            let at = part * f64::from(side) - 0.5;
            let first = at.floor();
            let on = |at: f64| cell * side + at.clamp(0.0, f64::from(side - 1)) as u32;
            (on(first), on(first + 1.0), at - first)
        };
        (
            along(across - column, cell % CELLS),
            along(down - row, cell / CELLS),
        )
    }
}

/// The pixels on both sides of a place, and how far it is from the first.
type Beside = (u32, u32, f64);

/// A grid of cells with `side` pixels along each, made smaller one at a time, so that none has
/// a colour of the one beside it in the picture.
fn smaller_cells(picture: &RgbImage, side: u32) -> RgbImage {
    let own = picture.width() / CELLS;
    let mut small = RgbImage::new(side * CELLS, side * CELLS);
    for (column, row) in (0..CELLS * CELLS).map(|n| (n % CELLS, n / CELLS)) {
        let cell = imageops::crop_imm(picture, column * own, row * own, own, own).to_image();
        let cell = mean(&cell, (side, side));
        imageops::replace(
            &mut small,
            &cell,
            (column * side).into(),
            (row * side).into(),
        );
    }
    small
}

/// `picture` at a smaller size, each pixel the mean of those it stands for. One that is on the
/// side of two counts for both, by how much of it is in each.
fn mean(picture: &RgbImage, (width, height): (u32, u32)) -> RgbImage {
    // The new pixels that each old one is in, and its share of each.
    let shares = |from: u32, to: u32| -> Vec<Vec<(usize, f64)>> {
        let scale = f64::from(to) / f64::from(from);
        (0..from)
            .map(|at| {
                let (start, end) = (f64::from(at) * scale, f64::from(at + 1) * scale);
                (start as u32..(end.ceil() as u32).min(to))
                    .map(|new| {
                        let within = end.min(f64::from(new + 1)) - start.max(f64::from(new));
                        (new as usize, within)
                    })
                    .collect()
            })
            .collect()
    };
    let across = shares(picture.width(), width);
    let down = shares(picture.height(), height);
    let line = width as usize * 3;
    let mut sums = vec![0.0; line * height as usize];
    for (row, down) in picture.rows().zip(down) {
        let mut small = vec![0.0; line];
        for (pixel, across) in row.zip(&across) {
            for &(at, share) in across {
                for (sum, &part) in small[at * 3..].iter_mut().zip(&pixel.0) {
                    *sum += f64::from(part) * share;
                }
            }
        }
        for (at, share) in down {
            for (sum, small) in sums[at * line..][..line].iter_mut().zip(&small) {
                *sum += small * share;
            }
        }
    }
    let bytes = sums.into_iter().map(|sum| sum.round() as u8).collect();
    RgbImage::from_raw(width, height, bytes).expect("there is a sum for each part")
}

/// The materials on the ground of a map.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroundMaterials {
    /// The project's folder.
    pub folder: String,
    pub list: Vec<Material>,
    /// The id of the one that covers the author's ground. One that is not in the list is as
    /// none.
    #[serde(default)]
    pub cover: Option<String>,
    /// The rules of automatic ground, which go over the cover.
    #[serde(default)]
    pub rules: Option<AutoGround>,
    /// The squares where they are kept off.
    #[serde(default)]
    pub rules_off: Squares,
}

impl GroundMaterials {
    fn find(&self, id: Option<&String>) -> Option<&Material> {
        let id = id?;
        self.list.iter().find(|material| material.id == *id)
    }

    pub(crate) fn covering(&self) -> Option<&Material> {
        self.find(self.cover.as_ref())
    }

    /// The materials of the rules that are on: slopes, shore and sea bed.
    pub(crate) fn ruling(&self) -> [Option<&Material>; 3] {
        let Some(AutoGround {
            slopes,
            shore,
            sea_bed,
        }) = &self.rules
        else {
            return [None; 3];
        };
        let rules = [
            (slopes.on, &slopes.material),
            (shore.on, &shore.material),
            (sea_bed.on, &sea_bed.material),
        ];
        rules.map(|(on, material)| self.find(material.as_ref().filter(|_| on)))
    }

    /// Whether what it draws goes by the heights of the map.
    pub(crate) fn needs_heights(&self) -> bool {
        self.has_rules() || self.laid().any(Material::goes_by_heights)
    }

    /// Whether a rule lays a material on the ground.
    pub(crate) fn has_rules(&self) -> bool {
        self.ruling().iter().any(Option::is_some)
    }

    /// Those that lie on the author's ground, the cover first.
    pub(crate) fn laid(&self) -> impl Iterator<Item = &Material> {
        self.covering()
            .into_iter()
            .chain(self.ruling().into_iter().flatten())
    }

    /// Whether one of those has tones.
    pub(crate) fn has_tones(&self) -> bool {
        self.laid().any(|one| one.tones.is_some())
    }

    /// Whether a material covers the author's ground.
    pub(crate) fn has_cover(&self) -> bool {
        self.covering().is_some()
    }

    /// The kind of ground detail that `material` has on this map. A shore has pebbles, which
    /// suit a beach, so what covers the whole map has plain ground.
    pub(crate) fn detail_of(&self, material: &Material) -> Option<Detail> {
        let covers = self.cover.as_ref() == Some(&material.id);
        match material.detail {
            Some(Detail::Shore) if covers => Some(Detail::Ground),
            detail => detail,
        }
    }

    /// The path of the picture of the cover.
    pub(crate) fn cover_picture(&self) -> Option<PathBuf> {
        inside(Path::new(&self.folder), &self.covering()?.picture).ok()
    }

    /// The paths of the pictures, and of the squares where the rules are kept off.
    pub fn files(&self) -> impl Iterator<Item = PathBuf> + '_ {
        let folder = Path::new(&self.folder);
        let pictures = self.list.iter().map(|material| &material.picture);
        let pictures = pictures.map(|picture| folder.join(picture));
        pictures.chain(strokes::files(&self.rules_off, folder))
    }

    /// Refuses what cannot be drawn before anything is written.
    pub fn check(&self) -> Result<(), String> {
        Kind::RulesOff.check(&self.rules_off)?;
        self.laid().try_for_each(Material::check)
    }

    /// Covers `ground`, which can be a part of the map, and lays the rules on it. `heights` are
    /// how far each sample of the finished map is above the water, and are only read where a
    /// rule is on or a material follows walls. A hole in the ground stays one.
    ///
    /// # Errors
    ///
    /// Names a material or a square that cannot be read, and stops when the run is cancelled.
    pub(crate) fn lay(
        &self,
        ground: &mut Ground,
        heights: &[f64],
        cancel: &Cancel,
    ) -> Result<(), String> {
        let folder = Path::new(&self.folder);
        let read = |material: Option<&Material>| {
            let pattern = material.map(|material| material.read(folder));
            pattern.transpose()
        };
        let cover = read(self.covering())?;
        let [slopes, shore, sea_bed] = self.ruling();
        let patterns = [read(slopes)?, read(shore)?, read(sea_bed)?];
        let (left, top) = origin(ground);
        let (width, height) = ground.size;
        let mut rules = Rules::new(self, heights, ground.map, left..left + width)?;
        let by_heights = self.laid().any(Material::goes_by_heights);
        let walls = by_heights.then(|| Walls::new(heights, ground.map));
        let walls = walls.flatten();
        let walls = walls.as_ref();
        // Where the slopes have it, what is above a cliff lies on its ledges.
        let ledges = walls.filter(|_| slopes.is_some_and(|material| material.rough));
        if cover.is_none() && rules.is_none() {
            return Ok(());
        }
        let channels = ground.channels;
        let stride = width as usize * channels;
        let cores = thread::available_parallelism().map_or(1, usize::from);
        let strips = (top..top + height).step_by(STRIP as usize);
        for (from, pixels) in strips.zip(ground.pixels.chunks_mut(STRIP as usize * stride)) {
            let rows = pixels.len() / stride;
            if let Some(rules) = &mut rules {
                rules.reach(from..from + rows as u32, cancel)?;
            }
            let (cover, patterns, rules) = (cover.as_ref(), &patterns, rules.as_ref());
            let share = rows.div_ceil(cores);
            thread::scope(|scope| {
                for (n, band) in pixels.chunks_mut(share * stride).enumerate() {
                    scope.spawn(move || {
                        for (row, line) in band.chunks_exact_mut(stride).enumerate() {
                            if cancel.check().is_err() {
                                return;
                            }
                            let y = from + (n * share + row) as u32;
                            let rules = rules.map(|rules| rules.line(f64::from(y) + 0.5));
                            for (x, pixel) in (left..).zip(line.chunks_exact_mut(channels)) {
                                if pixel.get(3).is_some_and(|&alpha| alpha < SOLID) {
                                    continue;
                                }
                                let mut colour = match cover {
                                    Some(cover) => cover.at(x, y, walls),
                                    None => std::array::from_fn(|n| f64::from(pixel[n])),
                                };
                                if let Some(rules) = &rules {
                                    let mut amounts = rules.at(f64::from(x) + 0.5);
                                    if let Some(ground) = ledges.filter(|_| amounts[0] > 0.0) {
                                        let place = (f64::from(x) + 0.5, f64::from(y) + 0.5);
                                        amounts[0] *= 1.0 - dust(ground, place);
                                    }
                                    // Each lies over the one after it.
                                    for (amount, pattern) in amounts.iter().zip(patterns).rev() {
                                        let on = pattern.as_ref().filter(|_| *amount > 0.0);
                                        if let Some(pattern) = on {
                                            let own = pattern.at(x, y, walls);
                                            for (under, own) in colour.iter_mut().zip(own) {
                                                *under += (own - *under) * amount;
                                            }
                                        }
                                    }
                                }
                                pixel[..3].copy_from_slice(&colour.map(|part| part.round() as u8));
                            }
                        }
                    });
                }
            });
            cancel.check()?;
        }
        Ok(())
    }
}

/// How much of a place on a cliff has what is above it.
fn dust(ground: &Walls, (x, z): (f64, f64)) -> f64 {
    let (east, south) = ground.rise(x, z);
    let slope = (east * east + south * south).sqrt();
    let steep = rough::steep(slope);
    if steep <= 0.0 {
        return 0.0;
    }
    steep * rough::dust(&rough::layer(x, z, ground.height(x, z)), x, z, slope)
}

/// The cover and the rules as the first layer on the ground.
pub(crate) struct Covered<'a> {
    pub materials: &'a GroundMaterials,
    /// Those of the finished map, for [`GroundMaterials::needs_heights`].
    pub heights: Option<&'a MapHeights>,
}

impl Layer for Covered<'_> {
    fn key(&self, keys: &mut Keys) -> Result<(), String> {
        let Self { materials, heights } = self;
        let folder = Path::new(&materials.folder);
        let of = |material: Option<&Material>| {
            let stamp = material
                .map(|material| material.stamp(folder))
                .transpose()?;
            Ok::<_, String>(serde_json::json!([material, stamp.map(|(_, stamp)| stamp)]))
        };
        keys.all(&("materials", of(materials.covering())?))?;
        let Some(heights) = *heights else {
            return Ok(());
        };
        if materials.laid().any(Material::goes_by_heights) {
            keys.heights(heights, walls::REACH)?;
        }
        let Some(rules) = &materials.rules else {
            return Ok(());
        };
        let ruling = materials.ruling().map(of);
        let ruling = ruling.into_iter().collect::<Result<Vec<_>, _>>()?;
        keys.all(&(rules, ruling))?;
        strokes::key(&materials.rules_off, keys)?;
        // A waterline this far away still counts.
        let shore = rules.shore.land.max(rules.shore.water).max(0.0);
        keys.heights(heights, shore + BESIDE)
    }

    fn draw(&self, ground: &mut Ground, cancel: &Cancel) -> Result<(), String> {
        let elmos = |heights: &MapHeights| -> Vec<f64> {
            let words = heights.words.iter();
            words.map(|&word| height_of(word, heights.range)).collect()
        };
        let heights = self.heights.map(elmos).unwrap_or_default();
        self.materials.lay(ground, &heights, cancel)
    }
}

#[cfg(test)]
mod tests;
