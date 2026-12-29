//! The materials of ramps and paths on the ground (issue #7361), worked out from their numbers
//! into the same amounts as paint, which lies on them. No file has them.
//!
//! `src/mapconv/landformPaint.ts` works out the same bytes for the 3D view, and
//! `shared/landforms.json` tests both.

use std::collections::{BTreeMap, BTreeSet};

use super::{path_reach, piece_box, place, reaching, Laid, Landform, Lattice, Rect, Shape};
use crate::ground_pass::Keys;
use crate::material_ground::Material;
use crate::strokes::{self, PAINT_SIDE, PLANE};
use crate::Cancel;

/// The values of paint. The edge of a flat middle is as soft as they are far apart, half of
/// it on either side.
const AMOUNTS: Lattice = Lattice {
    step: 4.0,
    first: 2.0,
    margin: 2.0,
    all: true,
};

/// The materials in `list` that these ramps and paths are made of, each once.
pub(crate) fn used<'a>(landforms: &[Landform], list: &'a [Material]) -> Vec<&'a Material> {
    let mut used: Vec<&Material> = Vec::new();
    for one in landforms {
        for id in [&one.material, &one.side_material].into_iter().flatten() {
            let known = used.iter().any(|material| material.id == *id);
            let listed = list.iter().find(|material| material.id == *id);
            used.extend(listed.filter(|_| !known));
        }
    }
    used
}

/// Counts what the ramps and paths are made of for the rows of the ground that they reach.
pub(crate) fn key(
    landforms: &[Landform],
    list: &[Material],
    keys: &mut Keys,
) -> Result<(), String> {
    let used = used(landforms, list);
    if used.is_empty() {
        return Ok(());
    }
    let count = keys.size().map(|side| (side as usize).div_ceil(4));
    let made = Materials::new(landforms, &used, (count[0], count[1]), &Cancel::default())?;
    // In the order that they are laid in. A square is worked out from those that reach it, and
    // from the numbers of their materials' planes.
    for one in &made.reached {
        let landform = one.laid.landform;
        let what = (landform, landform.made_of(), one.planes);
        let rows: BTreeSet<usize> = one.squares.keys().map(|&(row, _)| row).collect();
        for row in rows {
            strokes::key_row(row, &what, keys)?;
        }
    }
    Ok(())
}

/// The row and column of a square of the map.
type Square = (usize, usize);

/// A ramp or a path that reaches the map.
struct Reached<'a> {
    laid: Laid<'a>,
    /// The squares that it reaches, each with the numbers of the pieces of a path that do.
    squares: BTreeMap<Square, Vec<usize>>,
    /// The planes of its material and of that of its sides. `None` takes away what is under it.
    planes: [Option<usize>; 2],
}

impl<'a> Reached<'a> {
    fn new(laid: Laid<'a>, planes: [Option<usize>; 2], map: Rect) -> Self {
        let mut squares: BTreeMap<Square, Vec<usize>> = BTreeMap::new();
        let of = |rect: Rect| {
            let rows = rect.z0 / PAINT_SIDE..=(rect.z1 - 1) / PAINT_SIDE;
            let columns = rect.x0 / PAINT_SIDE..=(rect.x1 - 1) / PAINT_SIDE;
            rows.flat_map(move |row| columns.clone().map(move |column| (row, column)))
        };
        let Landform { width, side, .. } = *laid.landform;
        match &laid.landform.shape {
            Shape::Ramp { .. } => squares.extend(of(laid.rect).map(|square| (square, Vec::new()))),
            Shape::Path { points, rough, .. } => {
                let reach = path_reach(width, side, points, *rough) + AMOUNTS.margin;
                for (n, piece) in laid.pieces.iter().enumerate() {
                    if let Some(rect) = piece_box(piece, reach, map, AMOUNTS) {
                        for square in of(rect) {
                            squares.entry(square).or_default().push(n);
                        }
                    }
                }
            }
        }
        Self {
            laid,
            squares,
            planes,
        }
    }

    /// Whether the two are laid as one: members of a group that are made of the same.
    fn is_one_with(&self, other: &Self) -> bool {
        let of = |one: &Self| {
            let landform = one.laid.landform;
            (&landform.material, &landform.side_material)
        };
        let group = &self.laid.landform.group;
        group.is_some() && *group == other.laid.landform.group && of(self) == of(other)
    }
}

/// What the ramps and paths of a map are made of. Its squares are worked out one at a time,
/// because all of those of a large map take more memory than is needed.
pub(crate) struct Materials<'a> {
    /// From the bottom to the top.
    reached: Vec<Reached<'a>>,
    map: Rect,
    planes: usize,
}

impl<'a> Materials<'a> {
    /// For a map with `count` amounts across and down. The planes are those of [`used`].
    ///
    /// # Errors
    ///
    /// Names a ramp or path that cannot be used or is too large, and stops when the run is
    /// cancelled.
    pub fn new(
        landforms: &'a [Landform],
        planes: &[&Material],
        count: (usize, usize),
        cancel: &Cancel,
    ) -> Result<Self, String> {
        super::check(landforms)?;
        let map = Rect {
            x0: 0,
            z0: 0,
            x1: count.0,
            z1: count.1,
        };
        let plane = |id: &Option<String>| {
            let id = id.as_ref()?;
            planes.iter().position(|material| material.id == *id)
        };
        let mut laid = reaching(landforms, map, AMOUNTS, cancel)?;
        laid.sort_by_cached_key(|one| place(landforms, one.landform, AMOUNTS));
        let reached = laid.into_iter().map(|laid| {
            let Landform {
                material,
                side_material,
                ..
            } = laid.landform;
            Reached::new(laid, [plane(material), plane(side_material)], map)
        });
        Ok(Self {
            reached: reached.collect(),
            map,
            planes: planes.len(),
        })
    }

    /// The amounts in a square, one plane after another, or nothing where there are none.
    pub fn square(&self, square: Square, cancel: &Cancel) -> Result<Vec<u8>, String> {
        let (x0, z0) = (square.1 * PAINT_SIDE, square.0 * PAINT_SIDE);
        let whole = Rect {
            x0,
            z0,
            x1: (x0 + PAINT_SIDE).min(self.map.x1),
            z1: (z0 + PAINT_SIDE).min(self.map.z1),
        };
        // One with no material only takes away what is under it.
        let own: Vec<(&Reached, &[usize])> = self
            .reached
            .iter()
            .filter_map(|one| Some((one, one.squares.get(&square)?.as_slice())))
            .skip_while(|(one, _)| one.planes == [None; 2])
            .collect();
        if own.is_empty() {
            return Ok(Vec::new());
        }
        let mut values = vec![0; self.planes * PLANE];
        let mut done = vec![false; own.len()];
        for first in 0..own.len() {
            if done[first] {
                continue;
            }
            // How much there is of the middle, and of the middle and the sides together.
            let mut middles = vec![0.0_f64; PLANE];
            let mut wholes = vec![0.0_f64; PLANE];
            for (n, &(one, pieces)) in own.iter().enumerate().skip(first) {
                if n > first && !one.is_one_with(own[first].0) {
                    continue;
                }
                done[n] = true;
                let Some(rect) = one.laid.rect.meet(whole) else {
                    continue;
                };
                let pieces = pieces.iter().copied();
                one.laid
                    .cover(rect, pieces, AMOUNTS, cancel, |(x, z), found| {
                        let at = (z - z0) * PAINT_SIDE + x - x0;
                        let middle = (found.inside / AMOUNTS.step + 0.5).clamp(0.0, 1.0);
                        middles[at] = middles[at].max(middle);
                        if found.share > 0.0 {
                            wholes[at] = wholes[at].max(found.share.max(middle));
                        }
                    })?;
            }
            // The sides first, and under the middle too. Side by side the two would let the
            // ground show between them.
            let [middle, side] = own[first].0.planes;
            lay(&mut values, &wholes, side);
            lay(&mut values, &middles, middle);
        }
        if values.iter().all(|&amount| amount == 0) {
            values.clear();
        }
        Ok(values)
    }
}

/// Lays these amounts, from 0 to 1, of a plane of `values` as a stroke of paint does, or takes
/// away so much of all planes for `None`.
fn lay(values: &mut [u8], amounts: &[f64], plane: Option<usize>) {
    let rounded = |amount: f64| (amount + 0.5).floor() as u8;
    for (at, &amount) in amounts.iter().enumerate() {
        if amount == 0.0 {
            continue;
        }
        let mut left = 255;
        for n in 0..values.len() / PLANE {
            let value = &mut values[n * PLANE + at];
            if plane != Some(n) {
                *value = rounded(f64::from(*value) * (1.0 - amount));
                left -= *value;
            }
        }
        if let Some(plane) = plane {
            let value = &mut values[plane * PLANE + at];
            let before = f64::from(*value);
            *value = rounded(before + (255.0 - before) * amount).min(left);
        }
    }
}

/// Puts `under`, the amounts in a square of ramps and paths, below its `paint`, as planes
/// after the first `planes` of that. What the paint leaves of a place goes to them.
pub(crate) fn below(mut paint: Vec<u8>, planes: usize, under: &[u8]) -> Vec<u8> {
    let mut bare = vec![255_u8; PLANE];
    for plane in paint.as_chunks::<PLANE>().0 {
        for (left, &amount) in bare.iter_mut().zip(plane) {
            *left = left.saturating_sub(amount);
        }
    }
    let mut left = bare.clone();
    paint.resize(planes * PLANE, 0);
    for plane in under.as_chunks::<PLANE>().0 {
        for ((&amount, &bare), left) in plane.iter().zip(&bare).zip(&mut left) {
            let share = f64::from(amount) * f64::from(bare) / 255.0;
            let shown = ((share + 0.5).floor() as u8).min(*left);
            *left -= shown;
            paint.push(shown);
        }
    }
    paint
}

#[cfg(test)]
mod tests;
