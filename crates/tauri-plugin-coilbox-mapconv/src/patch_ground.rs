//! The author's own pictures on part of the ground (issue #6655). Compile reads
//! [`GROUND_FILE`] in place of the ground picture, which has the terrain tiles by then.
//!
//! A patch has any size, any place and any angle, and it can be clear in parts, so it is
//! drawn by the pixel and not by the square as a tile is. `src/mapconv/patchArt.ts` draws
//! the same for the 3D view. What ramps and paths are made of goes over the patches, and then
//! what the author painted with a brush, in the same pass (`ground_paint.rs`).

use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::ops::Range;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use std::thread;

use image::{imageops, GrayImage, Rgba, RgbaImage};
use serde::{Deserialize, Serialize};

use crate::ground_paint::{self, Layers};
use crate::ground_picture::{Ground, SOLID};
use crate::heightmap::{self, Words};
use crate::landforms::{self, Landform};
use crate::material_ground::Material;
use crate::project::TOO_MANY_PIXELS;
use crate::sidecar::CompileOpts;
use crate::strokes::{self, Squares, Strokes};
use crate::ta_water::{Paint, Shows};
use crate::tile_blend::fall;
use crate::tile_ground::{compiled, SQUARE};
use crate::tile_set;
use crate::vent_mark::{inside, Sea};
use crate::{patch_heights, Cancel};

/// The ground picture that Compile reads when there are patches or paint, in the project's
/// folder.
pub const GROUND_FILE: &str = "coilbox-patches-ground.png";

/// The heightmap that Compile reads when a patch has heights.
pub const HEIGHT_FILE: &str = "coilbox-patches-height.png";

/// What the two were made from, so an unchanged project does not write them again.
pub(crate) const RECORD_FILE: &str = "coilbox-patches.json";

/// Raise this when the same project would give another file than before.
const VERSION: u32 = 1;

/// The pixels of a side of a block of the compiled map.
const BLOCK: usize = 4;

/// The most colours that a picture from a game with a palette has.
const PALETTE: usize = 256;

/// How many blocks are fitted at once, which is 4 MB of them.
const AT_ONCE: usize = 1 << 16;

/// A picture on the ground, as `coilbox-map.json` has it. Lengths are in elmos, which are
/// also the pixels of the ground picture.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Patch {
    pub name: String,
    /// The path of the picture in the project's folder.
    pub picture: String,
    /// The middle.
    pub x: f64,
    pub z: f64,
    /// The sides before it is turned.
    pub size_x: f64,
    pub size_z: f64,
    /// Degrees clockwise, seen from above with north up.
    pub angle: f64,
    /// How far in from its edges it fades, and 0 for a hard edge.
    pub blend: f64,
    /// Whether it is mirrored from west to east, which is done before it is turned.
    #[serde(default)]
    pub mirror: bool,
    /// The path of its heightmap in the project's folder. Without one the ground keeps its
    /// height.
    #[serde(default)]
    pub heights: Option<String>,
    /// How far above the water the darkest and the brightest of the heightmap are.
    #[serde(default)]
    pub low: Option<f64>,
    #[serde(default)]
    pub high: Option<f64>,
}

impl Patch {
    /// How an error names it.
    fn fail(&self, why: impl std::fmt::Display) -> String {
        format!("Patch \"{}\": {why}", self.name)
    }

    pub(crate) fn check(&self) -> Result<(), String> {
        let ends = [self.low, self.high];
        if self.heights.is_some() && !ends.iter().all(|end| end.is_some_and(f64::is_finite)) {
            return Err(self.fail("its heightmap needs a Low and a High height."));
        }
        let numbers = [self.x, self.z, self.angle];
        let right = numbers.iter().all(|n| n.is_finite())
            && [self.size_x, self.size_z]
                .iter()
                .all(|side| side.is_finite() && *side > 0.0)
            && self.blend.is_finite()
            && self.blend >= 0.0;
        if right {
            Ok(())
        } else {
            Err(self.fail("its place or size cannot be used."))
        }
    }

    /// The files of its picture and of its heightmap, if it has one.
    fn files(&self, folder: &Path) -> Result<Vec<PathBuf>, String> {
        std::iter::once(&self.picture)
            .chain(&self.heights)
            .map(|path| self.file(folder, path))
            .collect()
    }

    /// Its heightmap, if it has one.
    pub(crate) fn relief(&self, folder: &Path) -> Result<Option<Words>, String> {
        let Some(path) = &self.heights else {
            return Ok(None);
        };
        let file = self.file(folder, path)?;
        let words = patch_heights::read(&file).map_err(|e| self.fail(e))?;
        Ok(Some(words))
    }

    /// The heights that the darkest and the brightest of its heightmap stand for.
    pub(crate) fn ends(&self) -> (f64, f64) {
        (self.low.unwrap_or(0.0), self.high.unwrap_or(0.0))
    }

    /// The alpha of its picture, or `None` for one that is solid.
    pub(crate) fn alpha(&self, folder: &Path) -> Result<Option<GrayImage>, String> {
        let file = self.file(folder, &self.picture)?;
        let picture = crate::open_source(&file).map_err(|e| self.fail(e))?;
        if !picture.color().has_alpha() {
            return Ok(None);
        }
        let picture = picture.into_rgba8();
        let alpha = GrayImage::from_fn(picture.width(), picture.height(), |x, y| {
            image::Luma([picture.get_pixel(x, y)[3]])
        });
        Ok(Some(alpha))
    }

    /// The file at `path` in the project, whose size is checked before anything decodes it.
    fn file(&self, folder: &Path, path: &str) -> Result<PathBuf, String> {
        let file = inside(folder, path).map_err(|e| self.fail(e))?;
        let (width, height) = heightmap::dimensions(&file)
            .map_err(|e| self.fail(format_args!("could not read {}: {e}", file.display())))?;
        if u64::from(width) * u64::from(height) >= TOO_MANY_PIXELS {
            return Err(self.fail(format_args!(
                "{path} is {width} × {height}px, which is too large."
            )));
        }
        Ok(file)
    }
}

/// The patches that Compile is to put on the ground.
#[derive(Debug, Clone, Deserialize)]
pub struct Placed {
    /// The project's folder.
    pub folder: String,
    /// From the bottom to the top.
    pub patches: Vec<Patch>,
    /// What the ground under water is painted for, where it is. A patch there is painted
    /// too, or the water would change its colours.
    #[serde(default)]
    pub paint: Option<Paint>,
    /// What the author sculpted and painted, which goes on the patches.
    #[serde(default)]
    pub strokes: Option<Strokes>,
    /// The materials that the ground is painted with, and those of the ramps and paths.
    #[serde(default)]
    pub materials: Vec<Material>,
    /// The ramps and paths, from the bottom to the top, which go on the strokes.
    #[serde(default)]
    pub landforms: Vec<Landform>,
}

/// The sine and the cosine of an angle in degrees, which are whole for a right angle.
pub(crate) fn sin_cos(angle: f64) -> (f64, f64) {
    let angle = angle.rem_euclid(360.0);
    // The cosine of a right angle is not quite 0.
    if angle % 90.0 == 0.0 {
        [(0.0, 1.0), (1.0, 0.0), (0.0, -1.0), (-1.0, 0.0)][(angle / 90.0) as usize % 4]
    } else {
        angle.to_radians().sin_cos()
    }
}

/// Where a patch lies.
pub(crate) struct Lie {
    pub middle: (f64, f64),
    pub size: (f64, f64),
    cos: f64,
    sin: f64,
    mirror: bool,
    /// How far in from the edges it fades.
    fade: f64,
}

impl Lie {
    pub fn new(patch: &Patch) -> Self {
        let (sin, cos) = sin_cos(patch.angle);
        Self {
            middle: (patch.x, patch.z),
            size: (patch.size_x, patch.size_z),
            cos,
            sin,
            mirror: patch.mirror,
            fade: patch.blend.min(patch.size_x.min(patch.size_z) / 2.0),
        }
    }

    /// Half the sides of the box round the patch as it lies.
    pub fn half_box(&self) -> (f64, f64) {
        let (width, height) = self.size;
        let (cos, sin) = (self.cos.abs(), self.sin.abs());
        (
            (width * cos + height * sin) / 2.0,
            (width * sin + height * cos) / 2.0,
        )
    }

    /// The columns and rows of pixels it can cover in the part of the ground that starts at
    /// `origin` and has `size`.
    fn covers(&self, origin: (u32, u32), size: (u32, u32)) -> (Range<usize>, Range<usize>) {
        let half = self.half_box();
        let along = |middle: f64, half: f64, origin: u32, size: u32| {
            let on_part = |at: f64| (at - f64::from(origin)).clamp(0.0, f64::from(size));
            on_part((middle - half).floor()) as usize..on_part((middle + half).ceil()) as usize
        };
        (
            along(self.middle.0, half.0, origin.0, size.0),
            along(self.middle.1, half.1, origin.1, size.1),
        )
    }

    /// How far the place `x`, `z` of the map is from the west and the north side of the
    /// patch before it is mirrored and turned.
    pub fn place(&self, x: f64, z: f64) -> (f64, f64) {
        let (dx, dz) = (x - self.middle.0, z - self.middle.1);
        let across = dx * self.cos + dz * self.sin;
        let down = dz * self.cos - dx * self.sin;
        let across = if self.mirror { -across } else { across };
        (across + self.size.0 / 2.0, down + self.size.1 / 2.0)
    }

    /// Whether a [`Lie::place`] is on the patch or on its edge.
    pub fn holds(&self, (u, v): (f64, f64)) -> bool {
        (0.0..=self.size.0).contains(&u) && (0.0..=self.size.1).contains(&v)
    }

    /// The [`Lie::place`] of the middle of a pixel, or `None` where that is not on the patch.
    fn on_patch(&self, x: u32, y: u32) -> Option<(f64, f64)> {
        let (u, v) = self.place(f64::from(x) + 0.5, f64::from(y) + 0.5);
        let on = (0.0..self.size.0).contains(&u) && (0.0..self.size.1).contains(&v);
        on.then_some((u, v))
    }

    /// How much of the patch is left at a place on it, for the nearest of its edges.
    pub fn share(&self, (u, v): (f64, f64)) -> f64 {
        if self.fade <= 0.0 {
            return 1.0;
        }
        let edge = u.min(self.size.0 - u).min(v).min(self.size.1 - v);
        1.0 - fall(edge.max(0.0), self.fade)
    }

    /// Whether each pixel of a picture of `picture` pixels falls on one pixel of the ground.
    fn is_exact(&self, picture: (u32, u32)) -> bool {
        let half = self.half_box();
        let whole = |n: f64| n.fract() == 0.0;
        self.cos * self.sin == 0.0
            && self.size == (f64::from(picture.0), f64::from(picture.1))
            && whole(self.middle.0 - half.0)
            && whole(self.middle.1 - half.1)
    }
}

/// The picture of a patch.
struct Picture {
    /// With an exact one, the colours are as they are in the file. With another, they are
    /// multiplied by the alpha, so that a clear pixel adds no colour to its neighbours.
    pixels: RgbaImage,
    exact: bool,
    /// Whether it can be from a game with a palette, whose speckle `fit_blocks` was made to
    /// keep.
    palette: bool,
}

/// Multiplies the colours of a picture by its alpha.
pub(crate) fn premultiply(picture: &mut RgbaImage) {
    for Rgba([red, green, blue, alpha]) in picture.pixels_mut() {
        for part in [red, green, blue] {
            *part = ((u16::from(*part) * u16::from(*alpha) + 127) / 255) as u8;
        }
    }
}

impl Picture {
    fn new(mut pixels: RgbaImage, lie: &Lie) -> Self {
        if lie.is_exact(pixels.dimensions()) {
            let mut colours = HashSet::new();
            let palette = pixels.pixels().all(|pixel| {
                colours.insert([pixel[0], pixel[1], pixel[2]]);
                colours.len() <= PALETTE
            });
            return Self {
                pixels,
                exact: true,
                palette,
            };
        }
        premultiply(&mut pixels);
        // One larger than its place would shimmer if single pixels were taken from it.
        let side = |pixels: u32, size: f64| f64::from(pixels).min(size.ceil()) as u32;
        let size = (
            side(pixels.width(), lie.size.0),
            side(pixels.height(), lie.size.1),
        );
        if size != pixels.dimensions() {
            pixels = shrunk(&pixels, size);
        }
        Self {
            pixels,
            exact: false,
            palette: false,
        }
    }

    /// The colour at a place on the patch and how much of it there is, from 0 to 1.
    fn at(&self, lie: &Lie, (u, v): (f64, f64)) -> ([f64; 3], f64) {
        let (width, height) = self.pixels.dimensions();
        if self.exact {
            let [red, green, blue, alpha] = self.pixels.get_pixel(u as u32, v as u32).0;
            return ([red, green, blue].map(f64::from), f64::from(alpha) / 255.0);
        }
        // The pixels on both sides of the place, and how far it is from the first.
        let along = |at: f64, size: f64, pixels: u32| {
            let at = (at / size * f64::from(pixels) - 0.5).clamp(0.0, f64::from(pixels - 1));
            let first = at as u32;
            (first, (first + 1).min(pixels - 1), at.fract())
        };
        let (west, east, across) = along(u, lie.size.0, width);
        let (north, south, down) = along(v, lie.size.1, height);
        let pixel = |x, y| self.pixels.get_pixel(x, y).0.map(f64::from);
        let mix = |a: [f64; 4], b: [f64; 4], share: f64| -> [f64; 4] {
            std::array::from_fn(|n| a[n] + (b[n] - a[n]) * share)
        };
        let [red, green, blue, alpha] = mix(
            mix(pixel(west, north), pixel(east, north), across),
            mix(pixel(west, south), pixel(east, south), across),
            down,
        );
        if alpha <= 0.0 {
            return ([0.0; 3], 0.0);
        }
        let share = alpha / 255.0;
        ([red, green, blue].map(|part| part / share), share)
    }
}

/// `picture` at a smaller size, each pixel the mean of those it stands for.
pub(crate) fn shrunk(picture: &RgbaImage, (width, height): (u32, u32)) -> RgbaImage {
    // `thumbnail` adds up the pixels in 32 bits. This many of them along both sides fit.
    const MOST: u32 = 2048;
    let steps = |from: u32, to: u32| from.div_ceil(to);
    if steps(picture.width(), width) <= MOST && steps(picture.height(), height) <= MOST {
        imageops::thumbnail(picture, width, height)
    } else {
        imageops::resize(picture, width, height, imageops::FilterType::Triangle)
    }
}

/// The blocks of the ground that are to be fitted, as `coilbox_ta::fit_blocks` does.
struct Blocks {
    across: usize,
    wanted: Vec<bool>,
}

impl Blocks {
    fn new(size: (u32, u32)) -> Self {
        let across = (size.0 as usize).div_ceil(BLOCK);
        Self {
            across,
            wanted: vec![false; across * (size.1 as usize).div_ceil(BLOCK)],
        }
    }

    /// Fits them, which is for after everything is painted.
    fn fit(&self, ground: &mut Ground) {
        let channels = ground.channels;
        let stride = ground.size.0 as usize * channels;
        let line = BLOCK * channels;
        let wanted: Vec<usize> = (0..self.wanted.len()).filter(|&n| self.wanted[n]).collect();
        for blocks in wanted.chunks(AT_ONCE) {
            // One block wide, because `fit_blocks` takes whole rows of them.
            let places = blocks.iter().flat_map(|block| {
                let first = block / self.across * BLOCK * stride + block % self.across * line;
                (0..BLOCK).map(move |row| first + row * stride)
            });
            let mut strip: Vec<u8> = places
                .clone()
                .flat_map(|at| &ground.pixels[at..at + line])
                .copied()
                .collect();
            coilbox_ta::fit_blocks(&mut strip, BLOCK, channels);
            for (at, row) in places.zip(strip.chunks_exact(line)) {
                ground.pixels[at..at + line].copy_from_slice(row);
            }
        }
    }
}

/// The sea of a map whose floor is painted.
pub(crate) struct Water {
    paint: Paint,
    sea: Sea,
    /// Whether the floor is painted in each square of the map, row by row, or `None` where
    /// all of it is.
    painted: Option<Vec<bool>>,
}

impl Water {
    /// `words` are the heights as `mapcompile` has them, on `range`, for a ground picture of
    /// `size`.
    pub fn new(paint: &Paint, words: Vec<u16>, range: (f64, f64), size: (u32, u32)) -> Self {
        let (columns, rows) = (size.0 / 8 + 1, size.1 / 8 + 1);
        let words = Words::from_raw(columns, rows, words).expect("there is a word for each sample");
        Self {
            paint: paint.clone(),
            sea: Sea::new(paint.clone(), BTreeSet::new(), words, range, size),
            painted: None,
        }
    }

    /// The same where only these squares of the map are painted, row by row.
    pub fn only(self, painted: Vec<bool>) -> Self {
        Self {
            painted: Some(painted),
            ..self
        }
    }

    /// How deep a pixel of the map is, or `None` where its floor is not painted.
    fn depth(&self, x: u32, y: u32) -> Option<f32> {
        if let Some(painted) = &self.painted {
            let across = self.sea.across() as usize / SQUARE;
            if !painted[y as usize / SQUARE * across + x as usize / SQUARE] {
                return None;
            }
        }
        self.sea.depth(x, y)
    }

    /// What a pixel of the map is painted for and how deep it is, where its floor is painted.
    pub(crate) fn sea_at(&self, x: u32, y: u32) -> Option<(&Paint, f32)> {
        Some((&self.paint, self.depth(x, y)?))
    }
}

/// Puts `share` of `colour` on a pixel of the ground. `depth` is how deep that is under a
/// sea whose floor is painted.
pub(crate) fn mix(pixel: &mut [u8], colour: [f64; 3], share: f64, sea: Option<(&Paint, f32)>) {
    let hole = pixel.get(3).is_some_and(|&alpha| alpha < SOLID);
    if hole && share < 0.5 {
        return;
    }
    // The colour that is stored in a hole means nothing.
    let share = if hole { 1.0 } else { share };
    let mut under = [pixel[0], pixel[1], pixel[2]];
    if let Some((paint, depth)) = sea {
        under = paint.shown(Shows::Sea, depth, under);
    }
    let mut mixed: [u8; 3] = std::array::from_fn(|n| {
        let under = f64::from(under[n]);
        (under + (colour[n] - under) * share).round() as u8
    });
    if let Some((paint, depth)) = sea {
        mixed = paint.put(Shows::Sea, depth, mixed);
    }
    pixel[..3].copy_from_slice(&mixed);
    if hole {
        pixel[3] = 255;
    }
}

/// Draws a patch on `ground`, which can be a part of the map, and puts in `blocks` which of
/// those it covers are to be fitted.
fn draw(
    ground: &mut Ground,
    lie: &Lie,
    picture: &Picture,
    water: Option<&Water>,
    blocks: &mut Blocks,
    cancel: &Cancel,
) -> Result<(), String> {
    let origin = origin(ground);
    let (columns, rows) = lie.covers(origin, ground.size);
    if columns.is_empty() || rows.is_empty() {
        return Ok(());
    }
    let channels = ground.channels;
    let stride = ground.size.0 as usize * channels;
    let band = stride * BLOCK;
    let bands = rows.start / BLOCK..rows.end.div_ceil(BLOCK);
    let cores = thread::available_parallelism().map_or(1, usize::from);
    let share = bands.len().div_ceil(cores);

    // One row of blocks.
    let draw_band = |row: usize, pixels: &mut [u8], wanted: &mut [bool]| {
        // How many pixels of each block the patch is on, and how many it covers whole.
        let mut on = vec![(0u8, 0u8); wanted.len()];
        for (line, pixels) in pixels.chunks_exact_mut(stride).enumerate() {
            let y = row * BLOCK + line;
            if !rows.contains(&y) {
                continue;
            }
            for x in columns.clone() {
                let map = (x as u32 + origin.0, y as u32 + origin.1);
                let Some(place) = lie.on_patch(map.0, map.1) else {
                    continue;
                };
                let (colour, alpha) = picture.at(lie, place);
                let share = alpha * lie.share(place);
                if share <= 0.0 {
                    continue;
                }
                let sea = water.and_then(|water| water.sea_at(map.0, map.1));
                mix(&mut pixels[x * channels..][..channels], colour, share, sea);
                let on = &mut on[x / BLOCK];
                on.0 += 1;
                on.1 += u8::from(share >= 1.0);
            }
        }
        for (wanted, (some, whole)) in wanted.iter_mut().zip(on) {
            if some > 0 {
                *wanted = picture.palette && usize::from(whole) == BLOCK * BLOCK;
            }
        }
    };

    let last = (bands.end * band).min(ground.pixels.len());
    let pixels = &mut ground.pixels[bands.start * band..last];
    let wanted = &mut blocks.wanted[bands.start * blocks.across..bands.end * blocks.across];
    thread::scope(|scope| {
        let shares = pixels
            .chunks_mut(share * band)
            .zip(wanted.chunks_mut(share * blocks.across));
        for (n, (pixels, wanted)) in shares.enumerate() {
            let first = bands.start + n * share;
            let draw_band = &draw_band;
            let across = blocks.across;
            scope.spawn(move || {
                let bands = pixels.chunks_mut(band).zip(wanted.chunks_mut(across));
                for (n, (pixels, wanted)) in bands.enumerate() {
                    if cancel.check().is_err() {
                        return;
                    }
                    draw_band(first + n, pixels, wanted);
                }
            });
        }
    });
    cancel.check()
}

/// The pixel of the map that is in the north west corner of `ground`.
pub(crate) fn origin(ground: &Ground) -> (u32, u32) {
    let (column, row) = ground.corner;
    ((column * SQUARE) as u32, (row * SQUARE) as u32)
}

impl Placed {
    /// Refuses what cannot be drawn before anything is written, and any of `sources`, the
    /// author's ground picture and heightmap, that is a file that is written here.
    pub fn check(&self, sources: &[PathBuf]) -> Result<(), String> {
        let folder = Path::new(&self.folder);
        for name in [GROUND_FILE, HEIGHT_FILE] {
            let ours = folder.join(name);
            if sources
                .iter()
                .any(|source| heightmap::same_file(source, &ours))
            {
                return Err(format!(
                    "{name} is where the ground with its patches is written. Choose your own file."
                ));
            }
        }
        if let Some(paint) = &self.paint {
            paint.check()?;
        }
        if let Some(strokes) = &self.strokes {
            strokes.check()?;
        }
        self.painted_with()
            .into_iter()
            .try_for_each(Material::check)?;
        landforms::check(&self.landforms)?;
        self.patches.iter().try_for_each(Patch::check)
    }

    /// What lies on the patches.
    fn layers(&self) -> Layers<'_> {
        let painted = self.painted();
        Layers {
            order: painted.map_or(&[], |strokes| &strokes.order),
            paint: painted.map(|strokes| &strokes.paint),
            landforms: &self.landforms,
        }
    }

    /// The materials that lie on the patches.
    fn painted_with(&self) -> Vec<&Material> {
        let materials = self.layers().materials(&self.materials);
        materials
            .into_iter()
            .map(|(_, material)| material)
            .collect()
    }

    /// Puts the stamps of the files of the paint in `files`.
    fn stamp_paint(&self, files: &mut BTreeMap<PathBuf, String>) -> Result<(), String> {
        let folder = Path::new(&self.folder);
        for material in self.painted_with() {
            files.extend([material.stamp(folder)?]);
        }
        if let Some(strokes) = self.painted() {
            stamp_squares(&strokes.paint, folder, files);
        }
        Ok(())
    }

    /// Puts the stamps of the files of the patches and the sculpted squares in `files`. Paint
    /// changes no heights, so it is not among them.
    pub(crate) fn stamp_files(&self, files: &mut BTreeMap<PathBuf, String>) -> Result<(), String> {
        for patch in &self.patches {
            for file in patch.files(Path::new(&self.folder))? {
                let stamp = stamp(&file).map_err(|e| patch.fail(e))?;
                files.insert(file, stamp);
            }
        }
        if let Some(strokes) = self.strokes() {
            stamp_squares(&strokes.heights, Path::new(&self.folder), files);
        }
        Ok(())
    }

    /// Draws the patches, what the ramps and paths are made of, and the paint on `ground`,
    /// which can be a part of the map. The pictures of patches are read one at a time, because
    /// one can be as large as the ground.
    pub(crate) fn draw(
        &self,
        ground: &mut Ground,
        water: Option<&Water>,
        cancel: &Cancel,
    ) -> Result<(), String> {
        let mut blocks = Blocks::new(ground.size);
        for patch in &self.patches {
            patch.check()?;
            let lie = Lie::new(patch);
            let file = patch.file(Path::new(&self.folder), &patch.picture)?;
            let (columns, rows) = lie.covers(origin(ground), ground.size);
            if columns.is_empty() || rows.is_empty() {
                continue;
            }
            let read = crate::open_source(&file).map_err(|e| patch.fail(e))?;
            let picture = Picture::new(read.into_rgba8(), &lie);
            draw(ground, &lie, &picture, water, &mut blocks, cancel)?;
        }
        blocks.fit(ground);
        let folder = Path::new(&self.folder);
        ground_paint::draw(
            ground,
            folder,
            self.layers(),
            &self.materials,
            water,
            cancel,
        )
    }
}

/// Puts the stamps of the files of these squares in `files`.
fn stamp_squares(squares: &Squares, folder: &Path, files: &mut BTreeMap<PathBuf, String>) {
    files.extend(strokes::files(squares, folder).map(|file| {
        // Reading it says why one cannot be read. One past the edge is never read.
        let stamp = crate::file_stamp(&file).unwrap_or_default();
        (file, stamp)
    }));
}

/// What the files are made from. Any change to it makes them again.
#[derive(Serialize)]
struct MadeFrom<'a> {
    version: u32,
    source: &'a Path,
    /// Every file read, with its stamp.
    files: BTreeMap<PathBuf, String>,
    patches: &'a [Patch],
    paint: Option<&'a Paint>,
    range: Option<(f64, f64)>,
    noclamp: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    strokes: Option<&'a Squares>,
    #[serde(skip_serializing_if = "Option::is_none")]
    landforms: Option<Vec<&'a Landform>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    painted: Option<PaintFrom<'a>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    made_of: Option<MadeOf<'a>>,
}

/// What the paint is made from.
#[derive(Serialize)]
struct PaintFrom<'a> {
    order: &'a [String],
    squares: &'a Squares,
    materials: &'a [Material],
}

/// What the materials of the ramps and paths are laid from. One without any counts too,
/// because it takes away those of the ones under it.
#[derive(Serialize)]
struct MadeOf<'a> {
    /// Each with the ids of its material and of that of its sides.
    landforms: Vec<(&'a Landform, [Option<&'a str>; 2])>,
    materials: &'a [Material],
}

#[derive(Deserialize, Serialize)]
struct Record {
    /// [`MadeFrom`] as text, because a number can change when JSON is read back.
    made_from: String,
    /// The stamps of the ground picture and of the heightmap, if there is one, so that a
    /// file changed since is written again.
    written: Vec<String>,
    /// The heights that the words 0 and 65535 of the heightmap stand for.
    range: Option<(f64, f64)>,
}

pub(crate) fn stamp(path: &Path) -> Result<String, String> {
    crate::file_stamp(path).ok_or_else(|| format!("could not read {}", path.display()))
}

/// The options with the patches, the paint, and what ramps and paths are made of on the ground
/// picture, and on the heightmap where any patch has heights or there are sculpted squares,
/// ramps or paths. Those three with no material leave the ground picture as it was. With none
/// of these, nothing changes.
///
/// # Errors
///
/// Stops at a patch or a material that is missing or damaged, and names it. Stops too when
/// the run is cancelled.
pub fn apply(
    mut opts: CompileOpts,
    placed: Option<&Placed>,
    out_dir: &Path,
    cancel: &Cancel,
) -> Result<CompileOpts, String> {
    let Some(placed) = placed.filter(|placed| !placed.is_empty()) else {
        return Ok(opts);
    };
    // `mapcompile` runs in `out_dir`, so a relative path starts there.
    let source = out_dir.join(&opts.maintexture);
    let heightmap = opts.heightmap.as_ref().map(|path| out_dir.join(path));
    let sources: Vec<PathBuf> = std::iter::once(source.clone())
        .chain(heightmap.clone())
        .collect();
    placed.check(&sources)?;
    let folder = Path::new(&placed.folder);
    coilbox_portable::refuse_read_only(folder)?;
    let raises = placed.have_heights();
    let known = heightmap.zip(opts.minh.zip(opts.maxh));
    if raises && known.is_none() {
        let what = if placed.strokes().is_some() {
            "Sculpted ground"
        } else if placed.shaping().is_some() {
            "A ramp or a path"
        } else {
            "A patch with heights"
        };
        let missing = [
            ("a Heightmap", opts.heightmap.is_none()),
            ("a Min height", opts.minh.is_none()),
            ("a Max height", opts.maxh.is_none()),
        ];
        let missing: Vec<&str> = missing
            .into_iter()
            .filter_map(|(name, is_missing)| is_missing.then_some(name))
            .collect();
        let missing = match missing.as_slice() {
            [first @ .., last] if !first.is_empty() => format!("{} and {last}", first.join(", ")),
            all => all.concat(),
        };
        return Err(format!("{what} needs {missing}."));
    }
    // Without all of these it is not known what is under water, and `mapcompile` says what
    // is missing.
    let known = known.filter(|_| raises || placed.paint.is_some());
    let targets = Targets {
        ground: placed.has_art().then(|| folder.join(GROUND_FILE)),
        heights: raises.then(|| folder.join(HEIGHT_FILE)),
    };
    let paths: Vec<&PathBuf> = targets.ground.iter().chain(&targets.heights).collect();

    static WRITING: Mutex<()> = Mutex::new(());
    let _guard = WRITING.lock().unwrap_or_else(PoisonError::into_inner);
    let mut files = BTreeMap::new();
    let read = std::iter::once(&source).chain(known.as_ref().map(|(path, _)| path));
    for file in read {
        files.insert(file.clone(), stamp(file)?);
    }
    placed.stamp_files(&mut files)?;
    placed.stamp_paint(&mut files)?;
    let made_from = serde_json::to_string(&MadeFrom {
        version: VERSION,
        source: &source,
        files,
        patches: &placed.patches,
        paint: placed.paint.as_ref(),
        range: known.as_ref().map(|&(_, range)| range),
        noclamp: opts.noclamp,
        strokes: placed.strokes().map(|strokes| &strokes.heights),
        landforms: placed.shaping(),
        painted: placed.painted().map(|strokes| PaintFrom {
            order: &strokes.order,
            squares: &strokes.paint,
            materials: &placed.materials,
        }),
        made_of: placed.has_made_of().then(|| MadeOf {
            landforms: placed
                .landforms
                .iter()
                .map(|one| (one, one.made_of()))
                .collect(),
            materials: &placed.materials,
        }),
    })
    .map_err(|e| e.to_string())?;

    let record_path = folder.join(RECORD_FILE);
    let last: Option<Record> = std::fs::read(&record_path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok());
    let same = |last: &Record| {
        let written: Option<Vec<String>> = paths.iter().map(crate::file_stamp).collect();
        last.made_from == made_from && written.as_ref() == Some(&last.written)
    };
    let range = if let Some(last) = last.filter(same) {
        last.range
    } else {
        let range = write(placed, &source, known, opts.noclamp, &targets, cancel)?;
        let record = Record {
            made_from,
            written: paths
                .iter()
                .map(|path| stamp(path))
                .collect::<Result<_, _>>()?,
            range,
        };
        let json = serde_json::to_vec(&record).map_err(|e| e.to_string())?;
        coilbox_portable::write_replacing(&record_path, &json)
            .map_err(|e| format!("could not write {}: {e}", record_path.display()))?;
        range
    };

    if let (Some(path), Some((low, high))) = (&targets.heights, range) {
        opts.heightmap = Some(path.to_string_lossy().into_owned());
        (opts.minh, opts.maxh) = (Some(low), Some(high));
        // They are stretched already.
        opts.noclamp = true;
    }
    if let Some(path) = &targets.ground {
        opts.maintexture = path.to_string_lossy().into_owned();
        // As with tiles: smaller pictures of the author's ground would show it from far
        // away in place of the patches and the paint, and at its own threshold `mapcompile`
        // draws one dark square in place of another.
        (opts.mip1, opts.mip2, opts.mip3) = (None, None, None);
        opts.th = opts.th.or(Some(0.0));
    }
    Ok(opts)
}

/// The files that are written, each where it is needed.
struct Targets {
    ground: Option<PathBuf>,
    heights: Option<PathBuf>,
}

/// Writes the ground picture, for patches, paint and what ramps and paths are made of, and the
/// heightmap, for patches with heights and for strokes. Answers the heights that 0 and 65535 of
/// that stand for.
fn write(
    placed: &Placed,
    source: &Path,
    known: Option<(PathBuf, (f64, f64))>,
    noclamp: bool,
    targets: &Targets,
    cancel: &Cancel,
) -> Result<Option<(f64, f64)>, String> {
    let unread = |e: image::ImageError| format!("could not read {}: {e}", source.display());
    // Without any of those nothing is drawn on it, so only its size is wanted.
    let ground = match &targets.ground {
        Some(path) => Some((
            path,
            Ground::new(crate::open_image(source).map_err(unread)?),
        )),
        None => None,
    };
    let size = match &ground {
        Some((_, ground)) => ground.size,
        None => heightmap::dimensions(source).map_err(unread)?,
    };
    let samples = (size.0 as usize / 8 + 1, size.1 as usize / 8 + 1);
    let raises = placed.have_heights();
    let heights = match known {
        None => None,
        Some((path, range)) => match heightmap::read(&path, size) {
            Ok(words) => {
                let words = compiled(&words, samples, noclamp);
                Some(placed.raise(words, samples, range, cancel)?)
            }
            Err(e) if raises => return Err(e),
            // `mapcompile` says why it will not read.
            Err(_) => None,
        },
    };
    if let Some((path, mut ground)) = ground {
        let water = placed
            .paint
            .as_ref()
            .zip(heights.as_ref())
            .map(|(paint, (words, range))| Water::new(paint, words.clone(), *range, size));
        placed.draw(&mut ground, water.as_ref(), cancel)?;
        ground.write(path, cancel)?;
    }
    let Some((path, (words, range))) = targets.heights.as_ref().zip(heights) else {
        return Ok(None);
    };
    let size = (samples.0 as u32, samples.1 as u32);
    tile_set::write_heights(path, size, &words)?;
    Ok(Some(range))
}

#[cfg(test)]
mod tests;
