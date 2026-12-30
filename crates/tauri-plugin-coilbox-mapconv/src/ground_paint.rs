//! Paints the ground with the materials that the author laid on it with a brush (issue #7360),
//! and under those with what ramps and paths are made of (#7361). It is the last thing that
//! `patch_ground::Placed::draw` puts on the ground, so everything that draws that has it.
//!
//! `src/mapconv/materialShader.ts` has the same rule for the 3D view, and
//! `shared/ground-materials.json` tests it.

use std::collections::BTreeMap;
use std::ops::Range;
use std::path::Path;
use std::thread;

use crate::ground_picture::Ground;
use crate::landforms::materials::{below, used, Materials};
use crate::landforms::Landform;
use crate::material_ground::{Material, Pattern};
use crate::patch_ground::{mix, origin, Water};
use crate::strokes::{self, Kind, Squares, PAINT_SIDE, PLANE};
use crate::walls::Walls;
use crate::Cancel;

/// The elmos between two amounts.
const STEP: f64 = 4.0;

/// The rows of pixels that are painted before the next squares are read. A square is as high.
const STRIP: u32 = strokes::ELMOS as u32;

/// The amounts on both sides of a place, out of `count`, and how far it is from the first. It
/// is held at the edge of the map.
pub(crate) fn along(elmos: f64, count: usize) -> (usize, usize, f64) {
    let last = count - 1;
    let at = (elmos / STEP - 0.5).clamp(0.0, last as f64);
    let first = at as usize;
    (first, (first + 1).min(last), at - first as f64)
}

/// The columns or rows of squares that the amounts round these elmos are in.
fn squares(elmos: &Range<u32>, count: usize) -> Range<usize> {
    let first = along(f64::from(elmos.start) + 0.5, count).0;
    let last = along(f64::from(elmos.end) - 0.5, count).1;
    first / PAINT_SIDE..last / PAINT_SIDE + 1
}

/// How much there is of each plane on a part of the map, of paint or of rules kept off. It
/// holds the squares of a few rows at a time, because all of those of a large map take more
/// memory than is needed.
pub(crate) struct Amounts<'a> {
    folder: &'a Path,
    /// What the squares hold.
    of: Kind,
    /// The planes that are read.
    planes: Vec<usize>,
    /// The amounts across and down the map.
    count: (usize, usize),
    /// The columns of squares that the part is in.
    columns: Range<usize>,
    /// The name of each square in those columns, by its row and column.
    names: BTreeMap<(usize, usize), &'a str>,
    /// What lies under the paint, and the number of its first plane.
    under: Option<(Materials<'a>, usize)>,
    /// A square with nothing in it has no bytes.
    held: BTreeMap<(usize, usize), Vec<u8>>,
}

impl<'a> Amounts<'a> {
    /// The amounts in these `planes` of the squares of the project in `folder`, for the part
    /// of a map with sides of `size` elmos that is between `sides` from west to east. A square
    /// that is off the map does nothing.
    ///
    /// # Errors
    ///
    /// Refuses a key that is not a square.
    pub fn new(
        folder: &'a Path,
        (of, squares_of): (Kind, &'a Squares),
        planes: Vec<usize>,
        size: (u32, u32),
        sides: Range<u32>,
    ) -> Result<Self, String> {
        let count = |side: u32| (side as usize).div_ceil(STEP as usize);
        let count = (count(size.0), count(size.1));
        let columns = squares(&sides, count.0);
        let mut names = BTreeMap::new();
        for (key, name) in squares_of {
            let (column, row) = strokes::place(key)?;
            if columns.contains(&column) && row < count.1.div_ceil(PAINT_SIDE) {
                names.insert((row, column), name.as_str());
            }
        }
        Ok(Self {
            folder,
            of,
            planes,
            count,
            columns,
            names,
            under: None,
            held: BTreeMap::new(),
        })
    }

    /// Reads or works out the squares for these elmos from north to south, and lets go of those
    /// before them. Answers whether there are any.
    ///
    /// # Errors
    ///
    /// Names a square that cannot be read, and stops when the run is cancelled.
    pub fn reach(&mut self, elmos: Range<u32>, cancel: &Cancel) -> Result<bool, String> {
        if self.planes.is_empty() {
            return Ok(false);
        }
        let rows = squares(&elmos, self.count.1);
        self.held.retain(|(row, _), _| rows.contains(row));
        for square in rows.flat_map(|row| self.columns.clone().map(move |column| (row, column))) {
            if !self.held.contains_key(&square) {
                cancel.check()?;
                let bytes = self.read(square, cancel)?;
                self.held.insert(square, bytes);
            }
        }
        Ok(self.held.values().any(|bytes| !bytes.is_empty()))
    }

    /// The bytes of a square, with what lies under the paint in planes of its own.
    fn read(&self, square: (usize, usize), cancel: &Cancel) -> Result<Vec<u8>, String> {
        let bytes = match self.names.get(&square) {
            Some(name) => strokes::read_bytes(self.folder, self.of, name).map_err(|e| {
                let (row, column) = square;
                format!("{}: {e}", self.of.square(&format!("{column},{row}")))
            })?,
            None => Vec::new(),
        };
        let Some((under, first)) = &self.under else {
            return Ok(bytes);
        };
        let under = under.square(square, cancel)?;
        Ok(if under.is_empty() {
            bytes
        } else {
            below(bytes, *first, &under)
        })
    }

    /// The amounts on the line across the part that is `z` elmos from the north. That has to
    /// be in what [`Amounts::reach`] was last given.
    pub fn line(&self, z: f64) -> Line {
        let (north, south, down) = along(z, self.count.1);
        let across = self.columns.len() * PAINT_SIDE;
        let mut shares = vec![0.0; self.planes.len() * across];
        let mut sums = vec![0.0; across];
        for (n, plane) in self.planes.iter().enumerate() {
            for (at, column) in self.columns.clone().enumerate() {
                // A square has no planes past the last that it uses.
                let row = |z: usize| {
                    let square = self.held.get(&(z / PAINT_SIDE, column))?;
                    let first = plane * PLANE + z % PAINT_SIDE * PAINT_SIDE;
                    square.get(first..first + PAINT_SIDE)
                };
                let (north, south) = (row(north), row(south));
                if north.is_none() && south.is_none() {
                    continue;
                }
                for x in 0..PAINT_SIDE {
                    let amount = |row: Option<&[u8]>| row.map_or(0.0, |row| f64::from(row[x]));
                    let (from, to) = (amount(north), amount(south));
                    let share = (from + (to - from) * down) / 255.0;
                    shares[n * across + at * PAINT_SIDE + x] = share;
                    sums[at * PAINT_SIDE + x] += share;
                }
            }
        }
        Line {
            shares,
            sums,
            first: self.columns.start * PAINT_SIDE,
            count: self.count.0,
        }
    }
}

/// The amounts along a line from west to east.
pub(crate) struct Line {
    /// All those of the first plane, then the next.
    shares: Vec<f64>,
    /// All planes together.
    sums: Vec<f64>,
    /// The column on the map of the first.
    first: usize,
    /// The amounts across the map.
    count: usize,
}

impl Line {
    /// How much of each plane there is `x` elmos from the west side of the map, from 0 to 1,
    /// or `None` where there is no paint.
    pub fn at(&self, x: f64) -> Option<impl Iterator<Item = f64> + '_> {
        let (west, east, across) = along(x, self.count);
        let (west, east) = (west - self.first, east - self.first);
        if self.sums[west] == 0.0 && self.sums[east] == 0.0 {
            return None;
        }
        let planes = self.shares.chunks_exact(self.sums.len());
        Some(planes.map(move |shares| shares[west] + (shares[east] - shares[west]) * across))
    }
}

/// The planes of paint that have a material in `list`, each with that. One whose material is
/// not there paints nothing.
fn listed<'a>(
    order: &'a [String],
    list: &'a [Material],
) -> impl Iterator<Item = (usize, &'a Material)> {
    let planes = order.iter().enumerate();
    planes.filter_map(|(plane, id)| Some((plane, list.iter().find(|one| one.id == *id)?)))
}

/// The materials that lie on the ground over all else.
#[derive(Clone, Copy)]
pub(crate) struct Layers<'a> {
    /// The id of the material of each plane of the paint.
    pub order: &'a [String],
    /// The squares of paint, or `None` without any.
    pub paint: Option<&'a Squares>,
    /// The ramps and paths, whose materials are under the paint.
    pub landforms: &'a [Landform],
}

impl<'a> Layers<'a> {
    /// Those in `list` that are used, each with its plane. The ramps and paths have theirs
    /// after those of the paint, so one that is both has two.
    pub fn materials(&self, list: &'a [Material]) -> Vec<(usize, &'a Material)> {
        let paint = self.paint.map(|_| listed(self.order, list));
        let under = used(self.landforms, list).into_iter();
        let under = under.enumerate();
        let under = under.map(|(n, material)| (self.order.len() + n, material));
        paint.into_iter().flatten().chain(under).collect()
    }

    /// How much there is of these `planes` of [`Layers::materials`]. The rest is as
    /// [`Amounts::new`] has it.
    ///
    /// # Errors
    ///
    /// Refuses a key that is not a square, and a ramp or path that cannot be worked out.
    pub fn amounts(
        &self,
        folder: &'a Path,
        (list, planes): (&'a [Material], Vec<usize>),
        size: (u32, u32),
        sides: Range<u32>,
        cancel: &Cancel,
    ) -> Result<Amounts<'a>, String> {
        static NONE: Squares = Squares::new();
        let paint = (Kind::Paint, self.paint.unwrap_or(&NONE));
        let mut amounts = Amounts::new(folder, paint, planes, size, sides)?;
        let used = used(self.landforms, list);
        if !used.is_empty() {
            let under = Materials::new(self.landforms, &used, amounts.count, cancel)?;
            amounts.under = Some((under, self.order.len()));
        }
        Ok(amounts)
    }
}

/// Paints `ground`, which can be a part of the map, with the materials in `list`.
///
/// # Errors
///
/// Names a square or a material that cannot be read, and stops when the run is cancelled.
pub(crate) fn draw(
    ground: &mut Ground,
    folder: &Path,
    layers: Layers,
    list: &[Material],
    (water, walls): (Option<&Water>, Option<&Walls>),
    cancel: &Cancel,
) -> Result<(), String> {
    let (left, top) = origin(ground);
    let (width, height) = ground.size;
    let (planes, used): (Vec<usize>, Vec<&Material>) = layers.materials(list).into_iter().unzip();
    if planes.is_empty() {
        return Ok(());
    }
    let sides = left..left + width;
    let mut amounts = layers.amounts(folder, (list, planes), ground.map, sides, cancel)?;
    // Two planes can have one material, and its picture is read once.
    let mut patterns: BTreeMap<&str, Pattern> = BTreeMap::new();
    let channels = ground.channels;
    let stride = width as usize * channels;
    let cores = thread::available_parallelism().map_or(1, usize::from);
    let strips = (top..top + height).step_by(STRIP as usize);
    for (from, pixels) in strips.zip(ground.pixels.chunks_mut(STRIP as usize * stride)) {
        let rows = pixels.len() / stride;
        if !amounts.reach(from..from + rows as u32, cancel)? {
            continue;
        }
        for material in &used {
            if !patterns.contains_key(material.id.as_str()) {
                patterns.insert(&material.id, material.read(folder)?);
            }
        }
        let patterns: Vec<&Pattern> = used.iter().map(|one| &patterns[one.id.as_str()]).collect();
        let (amounts, patterns) = (&amounts, &patterns);
        let share = rows.div_ceil(cores);
        thread::scope(|scope| {
            for (n, band) in pixels.chunks_mut(share * stride).enumerate() {
                scope.spawn(move || {
                    for (row, line) in band.chunks_exact_mut(stride).enumerate() {
                        if cancel.check().is_err() {
                            return;
                        }
                        let y = from + (n * share + row) as u32;
                        let shares = amounts.line(f64::from(y) + 0.5);
                        for (x, pixel) in (left..).zip(line.chunks_exact_mut(channels)) {
                            if let Some(shares) = shares.at(f64::from(x) + 0.5) {
                                let layers = shares.zip(patterns.iter().copied());
                                paint(pixel, (x, y), layers, (water, walls));
                            }
                        }
                    }
                });
            }
        });
        cancel.check()?;
    }
    Ok(())
}

/// Puts this much of each material on a pixel of the ground, which is at a place on the map.
fn paint<'a>(
    pixel: &mut [u8],
    (x, y): (u32, u32),
    layers: impl Iterator<Item = (f64, &'a Pattern)>,
    (water, walls): (Option<&Water>, Option<&Walls>),
) {
    let layers = layers.filter(|&(share, _)| share > 0.0);
    let layers = layers.map(|(share, pattern)| (share, pattern.at(x, y, walls)));
    if let Some((share, colour)) = together(layers) {
        let sea = water.and_then(|water| water.sea_at(x, y));
        mix(pixel, colour, share, sea);
    }
}

/// How much there is of all layers together, and their colour, or `None` for nothing.
fn together(layers: impl Iterator<Item = (f64, [f64; 3])>) -> Option<(f64, [f64; 3])> {
    let (mut sum, mut colour) = (0.0, [0.0; 3]);
    for (share, own) in layers {
        sum += share;
        for (all, part) in colour.iter_mut().zip(own) {
            *all += part * share;
        }
    }
    (sum > 0.0).then(|| (sum, colour.map(|part| part / sum)))
}

#[cfg(test)]
pub(crate) mod tests;
