//! The rules of automatic ground (issue #7359): how much rock there is on slopes, sand at the
//! shore and sea bed under water, by the heights of the finished map.
//! `material_ground.rs` lays them on the author's ground or its cover, and `splat.rs` on its
//! ground detail.
//!
//! `src/mapconv/materialShader.ts` and `src/mapconv/shore.ts` have the same rules for the 3D
//! view, and `shared/ground-materials.json` tests both.

use std::ops::Range;
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::ground_paint::{along, Amounts, Line};
use crate::material_ground::{GroundMaterials, Material};
use crate::rough;
use crate::strokes::Kind;
use crate::Cancel;

/// The elmos between two samples of the heightmap.
const STEP: f64 = 8.0;

/// The rules, as `coilbox-map.json` has them. One whose material is not listed is off.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoGround {
    pub slopes: Slopes,
    pub shore: Shore,
    pub sea_bed: SeaBed,
}

/// Steep ground.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Slopes {
    pub on: bool,
    #[serde(default)]
    pub material: Option<String>,
    /// The degrees where it starts, and where nothing else shows.
    pub from: f64,
    pub to: f64,
}

/// Both sides of the waterline.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Shore {
    pub on: bool,
    #[serde(default)]
    pub material: Option<String>,
    /// How far it reaches from the waterline on either side, in elmos along the ground.
    pub land: f64,
    pub water: f64,
    /// The greatest height above the water, in elmos.
    pub height: f64,
    /// The degrees where it stops.
    pub steepest: f64,
}

/// Ground under water.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct SeaBed {
    pub on: bool,
    #[serde(default)]
    pub material: Option<String>,
}

/// From 0 at `a` to 1 at `b`, with no bend at either. It is hard where they are not apart.
fn step(a: f64, b: f64, x: f64) -> f64 {
    if b <= a {
        return if x >= b { 1.0 } else { 0.0 };
    }
    let t = ((x - a) / (b - a)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// The degrees of ground that rises this much for each elmo to the east and to the south.
fn degrees((east, south): (f64, f64)) -> f64 {
    (east * east + south * south).sqrt().atan().to_degrees()
}

impl Slopes {
    fn amount(&self, angle: f64) -> f64 {
        step(self.from, self.to, angle)
    }

    /// The same for a material that is rough, at the place `x`, `z`.
    fn rough_amount(&self, angle: f64, x: f64, z: f64) -> f64 {
        rough::slope_amount((self.from, self.to), angle, x, z)
    }
}

impl Shore {
    /// `near` is how close the waterline is, from 0 to 1.
    fn amount(&self, near: f64, height: f64, angle: f64) -> f64 {
        near * (1.0 - step(self.height * 0.75, self.height, height))
            * (1.0 - step(self.steepest - 5.0, self.steepest, angle))
    }

    /// The same for a material whose shores have this many `gaps`, at the place `x`, `z`.
    fn broken_amount(
        &self,
        (near, height, angle): (f64, f64, f64),
        gaps: f64,
        (x, z): (f64, f64),
    ) -> f64 {
        rough::shore_amount((near, height), (self.height, gaps), x, z)
            * (1.0 - step(self.steepest - 5.0, self.steepest, angle))
    }
}

impl SeaBed {
    fn amount(height: f64) -> f64 {
        step(0.0, 4.0, -height)
    }
}

/// For each sample how many rows away the nearest one is that is `wanted`, in its own column.
/// It is `None` where that is more than `most`.
fn down_columns(
    wanted: impl Fn(usize) -> bool,
    (columns, rows): (usize, usize),
    most: f64,
) -> Vec<Option<u32>> {
    let mut away: Vec<Option<u32>> = vec![None; columns * rows];
    for at in 0..away.len() {
        away[at] = if wanted(at) {
            Some(0)
        } else {
            let north = at.checked_sub(columns).and_then(|north| away[north]);
            north.map(|rows| rows + 1)
        };
    }
    for at in (0..columns * (rows - 1)).rev() {
        let south = away[at + columns].map(|rows| rows + 1);
        away[at] = match (away[at], south) {
            (Some(north), Some(south)) => Some(north.min(south)),
            (north, south) => north.or(south),
        };
    }
    for rows in &mut away {
        *rows = rows.filter(|&rows| f64::from(rows) <= most);
    }
    away
}

/// The square of the straight distance from each place in a row to the nearest sample, from
/// the rows that [`down_columns`] answered for it. Those are the lowest of the parabolas
/// `(x - n)² + rows[n]²`, as Felzenszwalb and Huttenlocher find them. Without any it is empty.
fn along_row(rows: &[Option<u32>]) -> Vec<f64> {
    // The parabolas that are lowest somewhere: the place of each, its height there, and where
    // it starts to be the lowest.
    let mut lowest: Vec<(f64, f64, f64)> = Vec::new();
    for (n, rows) in rows.iter().enumerate() {
        let Some(rows) = *rows else { continue };
        let (place, height) = (n as f64, f64::from(rows) * f64::from(rows));
        let mut start = f64::NEG_INFINITY;
        while let Some(&(other, its, first)) = lowest.last() {
            start = (height + place * place - its - other * other) / (2.0 * (place - other));
            if start > first {
                break;
            }
            lowest.pop();
            start = f64::NEG_INFINITY;
        }
        lowest.push((place, height, start));
    }
    if lowest.is_empty() {
        return Vec::new();
    }
    let mut at = 0;
    (0..rows.len())
        .map(|x| {
            let x = x as f64;
            while lowest.get(at + 1).is_some_and(|next| next.2 < x) {
                at += 1;
            }
            let (place, height, _) = lowest[at];
            (x - place) * (x - place) + height
        })
        .collect()
}

/// How close the waterline is, as a byte for each 4 elmos of the map, row by row: 255 at the
/// waterline, and 0 where that is out of reach. `heights` has `columns` samples in a row.
fn waterline(shore: &Shore, heights: &[f64], columns: usize) -> Vec<u8> {
    let rows = heights.len() / columns;
    let across = (columns - 1) * 2;
    let mut near = vec![0; across * (rows - 1) * 2];
    let is_wet = |at: usize| heights[at] < 0.0;
    let first = is_wet(0);
    if (0..heights.len()).all(|at| is_wet(at) == first) {
        return near;
    }
    let most = |reach: f64| (reach + STEP / 2.0) / STEP;
    let to_wet = down_columns(is_wet, (columns, rows), most(shore.land));
    let to_dry = down_columns(|at| !is_wet(at), (columns, rows), most(shore.water));
    // How close it is to the samples of a row, from 0 to 1.
    let shares = |z: usize| -> Vec<f64> {
        let row = z * columns..(z + 1) * columns;
        let (from_wet, from_dry) = (along_row(&to_wet[row.clone()]), along_row(&to_dry[row]));
        (0..columns)
            .map(|x| {
                let (reach, squares) = if is_wet(z * columns + x) {
                    (shore.water, from_dry.get(x))
                } else {
                    (shore.land, from_wet.get(x))
                };
                squares.filter(|_| reach > 0.0).map_or(0.0, |squares| {
                    let away = STEP * squares.sqrt() - STEP / 2.0;
                    1.0 - step(reach / 2.0, reach, away)
                })
            })
            .collect()
    };
    let mut north = shares(0);
    for (z, lines) in near.chunks_exact_mut(across * 2).enumerate() {
        let south = shares(z + 1);
        // Two values lie between two samples, a quarter of the way from either.
        for (line, down) in lines.chunks_exact_mut(across).zip([0.25, 0.75]) {
            let between = |x: usize| north[x] * (1.0 - down) + south[x] * down;
            for (x, pair) in line.as_chunks_mut::<2>().0.iter_mut().enumerate() {
                let (west, east) = (between(x), between(x + 1));
                if west > 0.0 || east > 0.0 {
                    let byte = |share: f64| (share * 255.0 + 0.5).floor() as u8;
                    *pair = [
                        byte(west * 0.75 + east * 0.25),
                        byte(west * 0.25 + east * 0.75),
                    ];
                }
            }
        }
        north = south;
    }
    near
}

/// The rules on a part of a map, each by its place: slopes, shore and sea bed. They lie over
/// each other from the last to the first.
pub(crate) struct Rules<'a> {
    rules: &'a AutoGround,
    /// Which of them are on.
    on: [bool; 3],
    /// Whether the material of the slopes is rough.
    rough: bool,
    /// How many gaps the shore has, or none for one with a smooth edge.
    gaps: Option<f64>,
    /// How far each sample of the whole map is above the water, in elmos, row by row.
    heights: &'a [f64],
    /// The samples across and down the map.
    count: (usize, usize),
    /// What [`waterline`] answered, or nothing without the shore.
    near: Vec<u8>,
    /// Where the author keeps them off.
    off: Amounts<'a>,
}

impl<'a> Rules<'a> {
    /// The rules of `materials` for the part between `sides` from west to east of a map with
    /// sides of `size` elmos, or `None` where none is on. `heights` are those of the finished
    /// map.
    ///
    /// # Errors
    ///
    /// Refuses a key that is not a square.
    pub fn new(
        materials: &'a GroundMaterials,
        heights: &'a [f64],
        size: (u32, u32),
        sides: Range<u32>,
    ) -> Result<Option<Self>, String> {
        let on = materials.ruling().map(|material| material.is_some());
        let [slopes, shore, _] = materials.ruling();
        let rough = slopes.is_some_and(|material| material.rough);
        let gaps = shore.and_then(Material::shore_gaps);
        let Some(rules) = materials.rules.as_ref().filter(|_| on.contains(&true)) else {
            return Ok(None);
        };
        let count = (size.0 as usize / 8 + 1, size.1 as usize / 8 + 1);
        if heights.len() != count.0 * count.1 {
            return Err("Automatic ground needs a height for each 8 elmos of the map.".into());
        }
        let near = if on[1] {
            waterline(&rules.shore, heights, count.0)
        } else {
            Vec::new()
        };
        let folder = Path::new(&materials.folder);
        let off = (Kind::RulesOff, &materials.rules_off);
        Ok(Some(Self {
            rules,
            on,
            rough,
            gaps,
            heights,
            count,
            near,
            off: Amounts::new(folder, off, vec![0, 1, 2], size, sides)?,
        }))
    }

    /// Reads where they are kept off for these elmos from north to south.
    ///
    /// # Errors
    ///
    /// As [`Amounts::reach`].
    pub fn reach(&mut self, elmos: Range<u32>, cancel: &Cancel) -> Result<(), String> {
        self.off.reach(elmos, cancel).map(|_| ())
    }

    /// The rules on the line across the part that is `z` elmos from the north. That has to be
    /// in what [`Rules::reach`] was last given.
    pub fn line(&self, z: f64) -> RuleLine<'_> {
        let columns = self.count.0;
        let heights = |z: f64| -> Vec<f64> {
            let (north, south, down) = between(z, self.count.1);
            let row = |z: usize| &self.heights[z * columns..][..columns];
            let pairs = row(north).iter().zip(row(south));
            pairs
                .map(|(north, south)| north + (south - north) * down)
                .collect()
        };
        let near = if self.near.is_empty() {
            Vec::new()
        } else {
            let (across, rows) = ((columns - 1) * 2, (self.count.1 - 1) * 2);
            let (north, south, down) = along(z, rows);
            let row = |z: usize| self.near[z * across..][..across].iter();
            let pairs = row(north).zip(row(south));
            pairs
                .map(|(&north, &south)| {
                    let (north, south) = (f64::from(north), f64::from(south));
                    (north + (south - north) * down) / 255.0
                })
                .collect()
        };
        RuleLine {
            rules: self.rules,
            on: self.on,
            rough: self.rough,
            gaps: self.gaps,
            z,
            north: heights(z - STEP),
            heights: heights(z),
            south: heights(z + STEP),
            near,
            off: self.off.line(z),
        }
    }
}

/// The samples on both sides of a place, out of `count`, and how far it is from the first. It
/// is held at the edge of the map.
fn between(elmos: f64, count: usize) -> (usize, usize, f64) {
    let last = count - 1;
    let at = (elmos / STEP).clamp(0.0, last as f64);
    let first = at as usize;
    (first, (first + 1).min(last), at - first as f64)
}

/// The rules along a line from west to east.
pub(crate) struct RuleLine<'a> {
    rules: &'a AutoGround,
    on: [bool; 3],
    rough: bool,
    gaps: Option<f64>,
    /// How far it is from the north of the map, in elmos.
    z: f64,
    /// The heights at each sample 8 elmos to the north, on the line, and 8 to the south.
    north: Vec<f64>,
    heights: Vec<f64>,
    south: Vec<f64>,
    near: Vec<f64>,
    off: Line,
}

impl RuleLine<'_> {
    /// How much there is of each rule's material `x` elmos from the west side of the map, from
    /// 0 to 1: slopes, shore and sea bed.
    pub fn at(&self, x: f64) -> [f64; 3] {
        let of = |row: &[f64], x: f64| {
            let (west, east, across) = between(x, row.len());
            row[west] + (row[east] - row[west]) * across
        };
        let height = of(&self.heights, x);
        let near = if self.near.is_empty() {
            0.0
        } else {
            let (west, east, across) = along(x, self.near.len());
            self.near[west] + (self.near[east] - self.near[west]) * across
        };
        let [slopes, shore, sea_bed] = self.on;
        let angle = if slopes || near > 0.0 {
            degrees((
                (of(&self.heights, x + STEP) - of(&self.heights, x - STEP)) / (2.0 * STEP),
                (of(&self.south, x) - of(&self.north, x)) / (2.0 * STEP),
            ))
        } else {
            0.0
        };
        let when = |on: bool, amount: f64| if on { amount } else { 0.0 };
        let (z, rules) = (self.z, self.rules);
        let slope = if self.rough {
            rules.slopes.rough_amount(angle, x, z)
        } else {
            rules.slopes.amount(angle)
        };
        let beach = match self.gaps.filter(|_| near > 0.0) {
            Some(gaps) => rules
                .shore
                .broken_amount((near, height, angle), gaps, (x, z)),
            None => rules.shore.amount(near, height, angle),
        };
        let mut amounts = [
            when(slopes, slope),
            when(shore, beach),
            when(sea_bed, SeaBed::amount(height)),
        ];
        if let Some(off) = self.off.at(x) {
            for (amount, off) in amounts.iter_mut().zip(off) {
                *amount *= 1.0 - off;
            }
        }
        amounts
    }
}

#[cfg(test)]
mod tests;
