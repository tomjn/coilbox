//! Which ground is a flat wall that faces between the four directions (issue #7471). Ribbed
//! metal has ribs that run from north to south and ribs from west to east, so on such a wall
//! they would lie at a slant and make a zigzag. There it is turned by 45 degrees.
//!
//! `src/mapconv/slantedWalls.ts` says how the rule works and has it for the 3D view, and
//! `shared/ground-materials.json` tests both.

use std::borrow::Cow;
use std::cmp::Ordering;

use crate::ground_pass::samples;
use crate::tile_ground::height_of;

/// How far apart the places on a line are, in elmos to the east, and how many there are on
/// either side.
const APART: f64 = 16.0;
const PLACES: u32 = 3;

/// Two heights that are less than this apart count as one, in elmos.
const SAME: f64 = 0.2;

/// How much higher or lower the ground has to be so far along the other line, in elmos to the
/// east. That is a slope of 15 degrees. It is close by, so that level ground beside a wall is
/// no part of it.
const BESIDE: f64 = 4.0;
const RISE: f64 = 1.5;

/// How far on either side the slope of a place is measured, in elmos.
const SLOPE_OVER: f64 = 8.0;

/// How far from a place the samples are that it goes by, in elmos.
pub(crate) const REACH: f64 = APART * PLACES as f64 + 8.0;

/// The heights of a map, to ask where its walls are.
pub(crate) struct Walls<'a> {
    /// For each sample how far it is above the water, in elmos, row by row.
    heights: Cow<'a, [f64]>,
    /// The samples across and down.
    count: (usize, usize),
}

impl<'a> Walls<'a> {
    /// Those of a map with sides of `size` elmos, or `None` where `heights` are not all there.
    pub fn new(heights: &'a [f64], size: (u32, u32)) -> Option<Self> {
        let count = samples(size);
        (heights.len() == count.0 * count.1).then_some(Self {
            heights: heights.into(),
            count,
        })
    }

    /// The same for `words` as `mapcompile` has them.
    pub fn of(words: &[u16], range: (f64, f64), size: (u32, u32)) -> Option<Self> {
        let count = samples(size);
        let elmos = || words.iter().map(|&word| height_of(word, range)).collect();
        (words.len() == count.0 * count.1).then(|| Self {
            heights: Cow::Owned(elmos()),
            count,
        })
    }

    /// How far a place is above the water.
    pub fn height(&self, x: f64, z: f64) -> f64 {
        let between = |elmos: f64, count: usize| {
            let at = (elmos / 8.0).clamp(0.0, (count - 1) as f64);
            let first = (at as usize).min(count - 2);
            (first, at - first as f64)
        };
        let ((column, across), (row, down)) = (between(x, self.count.0), between(z, self.count.1));
        let line = |row: usize| {
            let first = row * self.count.0 + column;
            let (west, east) = (self.heights[first], self.heights[first + 1]);
            west + (east - west) * across
        };
        let (north, south) = (line(row), line(row + 1));
        north + (south - north) * down
    }

    /// How far the ground at a place goes up for each elmo to the east and to the south.
    pub fn rise(&self, x: f64, z: f64) -> (f64, f64) {
        let over = 2.0 * SLOPE_OVER;
        (
            (self.height(x + SLOPE_OVER, z) - self.height(x - SLOPE_OVER, z)) / over,
            (self.height(x, z + SLOPE_OVER) - self.height(x, z - SLOPE_OVER)) / over,
        )
    }

    /// Whether a place is on a wall that faces north east, south east, south west or north west.
    pub fn is_slanted(&self, x: f64, z: f64) -> bool {
        let own = self.height(x, z);
        // For a line through the place at 45 degrees, to the south east or the north east.
        let off = |along: f64, south: f64| (self.height(x + along, z + along * south) - own).abs();
        let level = |south: f64| -> u32 {
            let one_side = |side: f64| {
                let places = (1..=PLACES).map(|n| off(side * f64::from(n), south));
                places.take_while(|&off| off < SAME).count() as u32
            };
            one_side(APART) + one_side(-APART)
        };
        let rises = |south: f64| off(BESIDE, south).max(off(-BESIDE, south)) >= RISE;
        let (south_east, north_east) = (level(1.0), level(-1.0));
        south_east.max(north_east) >= PLACES
            && match south_east.cmp(&north_east) {
                Ordering::Greater => rises(-1.0),
                Ordering::Less => rises(1.0),
                Ordering::Equal => false,
            }
    }
}

#[cfg(test)]
mod tests;
