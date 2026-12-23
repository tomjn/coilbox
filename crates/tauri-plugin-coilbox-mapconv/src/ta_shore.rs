//! The shore of a Total Annihilation map (#6531). TA draws no water, so it does
//! not matter to it that some of the land in its art is just below the sea level.
//! The engine tints that land, and most of it is too dark to be painted for the
//! tint as [`ta_water`](crate::ta_water) does. So it is found here and raised out
//! of the water.
//!
//! The numbers here were measured on the 211 maps with a sea in TA and its two
//! expansions.

use crate::ta_water::Sea;

/// Land deeper than this stays where it is. It takes in all the land under water
/// on Evad River Confluence and 98.9% of that on green maps. What is deeper is
/// mostly the walls of the platforms on metal maps.
const DEEPEST: f32 = 24.0;
/// Above the sea by at least this is dry ground to learn the colours of land from.
const DRY: f32 = 2.0;
/// Below the sea by at least this is a floor to learn the colours of water from.
const WET: f32 = 4.0;
/// The hundredths of a map that have to be dry. The water worlds have 0.4 at the
/// most, which is the tops of their reefs, and the least of any other coast is 1.2.
const LEAST_DRY: usize = 1;
/// How far a colour can be from TA's, from 0 to 255, before its land is raised.
const MOST_OFF: f32 = 8.0;
/// How far above the sea to raise land. TA's lowest dry ground is as high.
const RAISED: f32 = 0.5;

/// Steps of each of red, green and blue that colours are counted in.
const STEPS: usize = 32;

/// The art around each sample of a map's heightmap.
pub struct Shore<'a> {
    pub level: f32,
    /// How many samples there are in a row.
    pub columns: usize,
    /// From 0 to 65535, as in the heightmap.
    pub heights: &'a [u16],
    /// The average colour around each sample.
    pub art: &'a [[u8; 3]],
}

impl Shore<'_> {
    fn depth(&self, sample: usize) -> f32 {
        self.level - f32::from(self.heights[sample]) / 257.0
    }

    /// Which samples are land under water. It is land where the colour is more
    /// common on the map's dry ground than on its sea floor.
    pub fn land(&self) -> Vec<bool> {
        let samples = 0..self.heights.len();
        let (dry, dry_count) = self.colours(|depth| depth < -DRY);
        let (wet, wet_count) = self.colours(|depth| depth > WET);
        if wet_count == 0 || dry_count * 100 < samples.len() * LEAST_DRY {
            return vec![false; samples.len()];
        }
        samples
            .map(|sample| {
                let colour = step(self.art[sample]);
                (0.0..=DEEPEST).contains(&self.depth(sample))
                    && dry[colour] / dry_count as f32 > wet[colour] / wet_count as f32
            })
            .collect()
    }

    /// How common each colour is where `at` takes the depth, and how many samples
    /// that is.
    fn colours(&self, at: impl Fn(f32) -> bool) -> (Vec<f32>, usize) {
        let mut seen = vec![0.0; STEPS.pow(3)];
        let mut count = 0;
        for (sample, &pixel) in self.art.iter().enumerate() {
            if at(self.depth(sample)) {
                seen[step(pixel)] += 1.0;
                count += 1;
            }
        }
        // Spread to the colours next to each, which are as likely.
        for stride in [1, STEPS, STEPS * STEPS] {
            let from = seen.clone();
            for (colour, value) in seen.iter_mut().enumerate() {
                let along = colour / stride % STEPS;
                *value *= 2.0;
                if along > 0 {
                    *value += from[colour - stride];
                }
                if along + 1 < STEPS {
                    *value += from[colour + stride];
                }
            }
        }
        (seen, count)
    }

    /// The heights with the patches of `land` raised that the sea cannot be
    /// painted to show. A whole patch goes up, so that none is left with a ditch
    /// along its shore.
    pub fn raised(&self, land: &[bool], sea: &Sea) -> Vec<u16> {
        let mut heights = self.heights.to_vec();
        let height = ((self.level + RAISED).min(255.0) * 257.0).ceil() as u16;
        let mut found = vec![false; land.len()];
        for first in 0..land.len() {
            if !land[first] || found[first] {
                continue;
            }
            found[first] = true;
            let mut patch = vec![first];
            let mut next = 0;
            while let Some(&sample) = patch.get(next) {
                next += 1;
                for near in self.around(sample) {
                    if land[near] && !found[near] {
                        found[near] = true;
                        patch.push(near);
                    }
                }
            }
            let off = |&sample: &usize| {
                sea.off(self.level - self.depth(sample), self.art[sample]) > MOST_OFF
            };
            if patch.iter().any(off) {
                for sample in patch {
                    heights[sample] = height;
                }
            }
        }
        heights
    }

    /// The sample and the eight around it, less those past the edge.
    fn around(&self, sample: usize) -> impl Iterator<Item = usize> {
        let columns = self.columns;
        let rows = self.heights.len() / columns;
        let (x, z) = (sample % columns, sample / columns);
        (z.saturating_sub(1)..(z + 2).min(rows)).flat_map(move |z| {
            (x.saturating_sub(1)..(x + 2).min(columns)).map(move |x| z * columns + x)
        })
    }
}

/// Where a colour is counted.
fn step(pixel: [u8; 3]) -> usize {
    pixel.iter().fold(0, |at, &value| {
        at * STEPS + usize::from(value) * STEPS / 256
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const LEVEL: f32 = 75.0;
    const GRASS: [u8; 3] = [48, 85, 25];
    const SHALLOWS: [u8; 3] = [82, 117, 241];
    const DEEP: [u8; 3] = [40, 76, 226];

    /// The depths left after raising a strip of samples 1 across, each a depth
    /// and a colour, that stands beside ten more of dry grass and of deep water.
    fn depths(strip: &[(f32, [u8; 3])]) -> Vec<f32> {
        let mut all = strip.to_vec();
        all.extend([(-20.0, GRASS); 10]);
        all.extend([(50.0, DEEP); 9]);
        all.push((50.0, SHALLOWS));
        depths_of_all(&all)[..strip.len()].to_vec()
    }

    fn depths_of_all(all: &[(f32, [u8; 3])]) -> Vec<f32> {
        let heights: Vec<u16> = all
            .iter()
            .map(|(depth, _)| ((LEVEL - depth) * 257.0) as u16)
            .collect();
        let art: Vec<_> = all.iter().map(|&(_, colour)| colour).collect();
        let shore = Shore {
            level: LEVEL,
            columns: 1,
            heights: &heights,
            art: &art,
        };
        let land = shore.land();
        let mut sea = Sea::new(LEVEL as u32, None);
        for (sample, &(depth, colour)) in all.iter().enumerate() {
            if !land[sample] {
                sea.count(LEVEL - depth, colour);
            }
        }
        sea.settle();
        let raised = shore.raised(&land, &sea);
        raised
            .iter()
            .map(|&height| LEVEL - f32::from(height) / 257.0)
            .collect()
    }

    #[test]
    fn grass_under_water_is_raised_and_water_is_not() {
        let left = depths(&[(1.0, GRASS), (20.0, GRASS), (1.0, SHALLOWS), (12.0, DEEP)]);
        for (left, wanted) in left.into_iter().zip([-0.5, -0.5, 1.0, 12.0]) {
            assert!((left - wanted).abs() < 0.01, "{left} for {wanted}");
        }
    }

    #[test]
    fn grass_too_deep_or_that_can_be_painted_stays() {
        // The tint hides nothing of grass that is barely covered.
        for depth in [30.0, 0.1] {
            let left = depths(&[(depth, GRASS), (5.0, SHALLOWS)])[0];
            assert!((left - depth).abs() < 0.01, "{left} for {depth}");
        }
    }

    #[test]
    fn a_reef_is_not_land() {
        // Its top is dry, but that is too little of the map to be a coast.
        let mut all = vec![(-5.0, SHALLOWS), (12.0, SHALLOWS)];
        all.extend([(50.0, DEEP); 200]);
        assert!((depths_of_all(&all)[1] - 12.0).abs() < 0.01);
    }
}
