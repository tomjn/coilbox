//! The heights of the patches that have a heightmap (issue #6655).
//!
//! `src/mapconv/patchHeights.ts` answers the same words for the 3D view, and
//! `shared/patch-heights.json` tests both.

use std::path::Path;

use image::{imageops, GrayImage};

use crate::heightmap::Words;
use crate::landforms::{self, materials, Landform};
use crate::patch_ground::{Lie, Placed};
use crate::strokes::Strokes;
use crate::tile_ground::height_of;
use crate::Cancel;

/// The elmos between two height samples.
const STEP: f64 = 8.0;

/// The most samples along a side of a heightmap that are used, which is one for each of a
/// map of 64 map size units.
const MOST: u32 = 4097;

/// The heightmap at `path`, no larger than [`MOST`] samples along a side. The 3D view is
/// given this too.
pub fn read(path: &Path) -> Result<Words, String> {
    let words = crate::open_source(path)?.into_luma16();
    let size = (words.width().min(MOST), words.height().min(MOST));
    if size == words.dimensions() {
        return Ok(words);
    }
    let smooth = imageops::FilterType::Triangle;
    Ok(imageops::resize(&words, size.0, size.1, smooth))
}

/// The heights of a patch, from 0 for the darkest of its heightmap to 1 for the brightest.
/// The first and the last sample are on its edges.
struct Relief {
    columns: usize,
    rows: usize,
    shares: Vec<f64>,
}

/// The samples that are put together for each of `count`, out of `from` along a side.
fn runs(from: usize, count: usize) -> Vec<(usize, usize)> {
    if count < 2 || count == from {
        return (0..count).map(|n| (n, n)).collect();
    }
    let last = (from - 1) as f64;
    let step = last / (count - 1) as f64;
    (0..count)
        .map(|n| {
            let middle = n as f64 * step;
            let first = (middle - step / 2.0).ceil().max(0.0);
            (
                first as usize,
                (middle + step / 2.0).floor().min(last) as usize,
            )
        })
        .collect()
}

impl Relief {
    /// For a patch with sides of `size`. More samples than the map has there would only
    /// make its ground rough, so they are put together first.
    fn new(words: &Words, size: (f64, f64)) -> Self {
        let along = |from: u32, size: f64| {
            let on_map = (size / STEP).ceil() as usize + 1;
            (from as usize).min(on_map)
        };
        let columns = along(words.width(), size.0);
        let rows = along(words.height(), size.1);
        let all = words.as_raw();
        let low = f64::from(all.iter().copied().min().unwrap_or(0));
        let high = f64::from(all.iter().copied().max().unwrap_or(0));
        let share = |value: f64| {
            if high > low {
                (value - low) / (high - low)
            } else {
                0.0
            }
        };
        let across = runs(words.width() as usize, columns);
        let down = runs(words.height() as usize, rows);
        let wide = words.width() as usize;
        let shares = down
            .iter()
            .flat_map(|&(north, south)| across.iter().map(move |&run| (north, south, run)))
            .map(|(north, south, (west, east))| {
                let sum: f64 = (north..=south)
                    .flat_map(|z| &all[z * wide..][west..=east])
                    .map(|&word| f64::from(word))
                    .sum();
                let count = (south - north + 1) * (east - west + 1);
                share(sum / count as f64)
            })
            .collect();
        Self {
            columns,
            rows,
            shares,
        }
    }

    /// The share at a place on a patch with sides of `size`.
    fn at(&self, (u, v): (f64, f64), size: (f64, f64)) -> f64 {
        let on = |at: f64, size: f64, count: usize| at / size * (count - 1) as f64;
        let at = (on(u, size.0, self.columns), on(v, size.1, self.rows));
        between(at, (self.columns, self.rows), |x, z| {
            self.shares[z * self.columns + x]
        })
    }
}

/// What is at a place between the four samples round it, of a grid of `size`.
fn between(
    (x, z): (f64, f64),
    (columns, rows): (usize, usize),
    sample: impl Fn(usize, usize) -> f64,
) -> f64 {
    let along = |at: f64, count: usize| {
        let at = at.clamp(0.0, (count - 1) as f64);
        let first = at as usize;
        (first, (first + 1).min(count - 1), at.fract())
    };
    let (west, east, across) = along(x, columns);
    let (north, south, down) = along(z, rows);
    let row = |z| {
        let west = sample(west, z);
        west + (sample(east, z) - west) * across
    };
    let north = row(north);
    north + (row(south) - north) * down
}

/// How much of a picture there is at a place on a patch with sides of `size`, from 0 to 1.
pub(crate) fn alpha_at(alpha: &GrayImage, (u, v): (f64, f64), size: (f64, f64)) -> f64 {
    let on = |at: f64, size: f64, count: u32| at / size * f64::from(count) - 0.5;
    let (columns, rows) = alpha.dimensions();
    let at = (on(u, size.0, columns), on(v, size.1, rows));
    let sample = |x: usize, z: usize| f64::from(alpha.as_raw()[z * columns as usize + x]) / 255.0;
    between(at, (columns as usize, rows as usize), sample)
}

impl Placed {
    /// Whether nothing is put on the ground.
    pub fn is_empty(&self) -> bool {
        !self.has_art() && self.strokes().is_none() && self.shaping().is_none()
    }

    /// Whether the ground picture changes, by a patch, by paint, or by what a ramp or a path is
    /// made of.
    pub(crate) fn has_art(&self) -> bool {
        !self.patches.is_empty() || self.painted().is_some() || self.has_made_of()
    }

    /// Whether a ramp or a path is made of a material that is listed.
    pub(crate) fn has_made_of(&self) -> bool {
        !materials::used(&self.landforms, &self.materials).is_empty()
    }

    /// The strokes, where any square is painted.
    pub(crate) fn painted(&self) -> Option<&Strokes> {
        let strokes = self.strokes.as_ref();
        strokes.filter(|strokes| !strokes.paint.is_empty())
    }

    /// The strokes, where any square is sculpted.
    pub(crate) fn strokes(&self) -> Option<&Strokes> {
        let strokes = self.strokes.as_ref();
        strokes.filter(|strokes| !strokes.heights.is_empty())
    }

    /// The ramps and paths that change the heights, where there are any.
    pub(crate) fn shaping(&self) -> Option<Vec<&Landform>> {
        let landforms = self.landforms.iter();
        let shaping: Vec<&Landform> = landforms.filter(|one| !one.leaves_ground()).collect();
        Some(shaping).filter(|list| !list.is_empty())
    }

    /// Whether the heights change, by a patch with a heightmap, a stroke, a ramp or a path.
    pub fn have_heights(&self) -> bool {
        self.patches_have_heights() || self.strokes().is_some() || self.shaping().is_some()
    }

    fn patches_have_heights(&self) -> bool {
        self.patches.iter().any(|patch| patch.heights.is_some())
    }

    /// Puts the heights of the patches, then the strokes, then the ramps and paths in
    /// `words`, those of a map with `columns` by `rows` samples on `range`, and answers the
    /// range that they are on now. That is wider where a patch goes higher or lower, and
    /// nothing else makes it so. Where it is not, the words outside all of these stay.
    ///
    /// A patch with no heightmap changes nothing.
    pub fn raise(
        &self,
        words: Vec<u16>,
        size: (usize, usize),
        range: (f64, f64),
        cancel: &Cancel,
    ) -> Result<(Vec<u16>, (f64, f64)), String> {
        let (mut words, range) = self.raise_by_patches(words, size, range, cancel)?;
        if let Some(strokes) = self.strokes() {
            strokes.lay(Path::new(&self.folder), &mut words, size, range, cancel)?;
        }
        landforms::lay(&self.landforms, &mut words, size, range, cancel)?;
        Ok((words, range))
    }

    fn raise_by_patches(
        &self,
        mut words: Vec<u16>,
        (columns, rows): (usize, usize),
        range: (f64, f64),
        cancel: &Cancel,
    ) -> Result<(Vec<u16>, (f64, f64)), String> {
        if !self.patches_have_heights() {
            return Ok((words, range));
        }
        let folder = Path::new(&self.folder);
        let mut heights: Vec<f64> = words.iter().map(|&word| height_of(word, range)).collect();
        let mut raised = vec![false; words.len()];
        let (mut low, mut high) = (range.0.min(range.1), range.0.max(range.1));
        for patch in &self.patches {
            cancel.check()?;
            patch.check()?;
            let Some(relief) = patch.relief(folder)? else {
                continue;
            };
            let ends = patch.ends();
            let lie = Lie::new(patch);
            let half = lie.half_box();
            let on = |middle: f64, half: f64, count: usize| {
                let first = ((middle - half) / STEP).ceil().max(0.0);
                let end = ((middle + half) / STEP).floor() + 1.0;
                first as usize..(end.max(0.0) as usize).min(count)
            };
            let across = on(lie.middle.0, half.0, columns);
            let down = on(lie.middle.1, half.1, rows);
            if across.is_empty() || down.is_empty() {
                continue;
            }
            let relief = Relief::new(&relief, lie.size);
            let alpha = patch.alpha(folder)?;
            // By what the patch can reach and not by what it does where it lies, so that the
            // range stays the same while it is dragged.
            let flat = relief.shares.iter().all(|&share| share == 0.0);
            let reach = [ends.0, if flat { ends.0 } else { ends.1 }];
            (low, high) = reach.into_iter().fold((low, high), |(low, high), end| {
                (low.min(end), high.max(end))
            });
            for z in down {
                for x in across.clone() {
                    let place = lie.place(x as f64 * STEP, z as f64 * STEP);
                    // A sample on the edge is the patch's own.
                    if !lie.holds(place) {
                        continue;
                    }
                    let alpha = alpha
                        .as_ref()
                        .map_or(1.0, |alpha| alpha_at(alpha, place, lie.size));
                    let share = alpha * lie.share(place);
                    if share <= 0.0 {
                        continue;
                    }
                    let at = z * columns + x;
                    let height = ends.0 + relief.at(place, lie.size) * (ends.1 - ends.0);
                    heights[at] += (height - heights[at]) * share;
                    raised[at] = true;
                }
            }
        }
        let same = (low, high) == range;
        for ((word, height), raised) in words.iter_mut().zip(heights).zip(raised) {
            if raised || !same {
                let share = (height - low) / (high - low);
                // Ground that is all at one height has no share.
                *word = if share.is_finite() {
                    (share * 65535.0).round() as u16
                } else {
                    0
                };
            }
        }
        Ok((words, (low, high)))
    }
}

#[cfg(test)]
mod tests;
