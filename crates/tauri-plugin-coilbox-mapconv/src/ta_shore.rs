//! The shore of a Total Annihilation map (#6531). TA draws no water, so it does
//! not matter to it that some of the land in its art is just below the sea level.
//! The engine tints that land, and most of it is too dark to be painted for the
//! tint as [`ta_water`](crate::ta_water) does. So it is found here and raised out
//! of the water.
//!
//! The numbers here were measured on the 211 maps with a sea in TA and its two
//! expansions.

use crate::ta_water::{Edges, Sea};

/// Pixels of a side of the squares that the art is averaged in. There are two of
/// them, each way, between the samples of a heightmap.
pub const SQUARE: usize = 4;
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
/// Of the pixels of Evad River Confluence that were more than 16 off, this leaves
/// 6 in a hundred, and twice this leaves 11.
const MOST_OFF: u8 = 4;
/// How far above the sea to raise land. TA's lowest dry ground is as high.
pub const RAISED: f32 = 0.5;

/// Steps of each of red, green and blue that colours are counted in.
const STEPS: usize = 32;

/// Pixels between the samples of a heightmap, along a side of a cell.
const CELL: usize = 8;
/// A pixel of a cell is wrong if a colour is further from TA's than this, from 0 to 255.
const WRONG: u8 = 8;
/// The wrong pixels, of the 64 in a cell, for which it is raised.
const ENOUGH: u32 = 6;
/// Ground deeper than this is raised to [`JUST_UNDER`] first, because the art
/// moves with it and may then show the sea.
const SHALLOW: f32 = 4.0;
/// Foam deeper than this stays, because ships may sail over it.
const FOAM: f32 = 10.0;
/// How far under water that ground is raised to.
const JUST_UNDER: f32 = 1.0;

/// How common each colour is on dry ground and on the sea floor.
pub struct Colours {
    dry: Vec<f32>,
    wet: Vec<f32>,
}

/// The colours counted so far, of a map or of all the tiles of a world.
pub struct Seen {
    dry: Vec<f32>,
    wet: Vec<f32>,
    dry_count: usize,
    wet_count: usize,
    squares: usize,
}

impl Default for Seen {
    fn default() -> Self {
        let none = vec![0.0; STEPS.pow(3)];
        Self {
            dry: none.clone(),
            wet: none,
            dry_count: 0,
            wet_count: 0,
            squares: 0,
        }
    }
}

impl Seen {
    /// The colours of dry ground and of the sea floor, or `None` where there is no
    /// coast to learn them from.
    pub fn colours(self) -> Option<Colours> {
        if self.wet_count == 0 || self.dry_count * 100 < self.squares * LEAST_DRY {
            return None;
        }
        let share = |seen: Vec<f32>, count: usize| {
            let spread = spread(seen).into_iter();
            spread.map(|n| n / count as f32).collect()
        };
        Some(Colours {
            dry: share(self.dry, self.dry_count),
            wet: share(self.wet, self.wet_count),
        })
    }
}

/// Counts for the colours next to each, which are as likely.
fn spread(mut seen: Vec<f32>) -> Vec<f32> {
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
    seen
}

impl Colours {
    /// Whether a colour is more common on dry ground than on the sea floor.
    fn land(&self, pixel: [u8; 3]) -> bool {
        let colour = step(pixel);
        self.dry[colour] > self.wet[colour]
    }
}

/// The corners of the cells that the engine still draws wrong once [`Shore::raise`] has
/// been over them (#6589), with the height each needs, from the rows of pixels
/// that start with `top`. `height` is the ground's height at a pixel.
///
/// The engine draws nothing brighter than white under its tint, so sand in shallow
/// water comes out lilac, and nothing as dark as a grassy bank. Only the colours of
/// land count, or the sparks of a sea of lava would be raised as islands. A map of
/// reefs has no coast to learn those from, and there the white foam round its tips
/// counts.
pub fn wrong_corners(
    pixels: &[[u8; 3]],
    top: usize,
    columns: usize,
    level: f32,
    colours: Option<&Colours>,
    sea: &Sea,
    height: impl Fn(usize, usize) -> f32,
) -> Vec<(usize, u16)> {
    let width = (columns - 1) * CELL;
    let mut found = Vec::new();
    for (row, cells) in pixels.chunks_exact(width * CELL).enumerate() {
        let row = top / CELL + row;
        for column in 0..columns - 1 {
            let corner = |x: usize, z: usize| ((column + x) * CELL, (row + z) * CELL);
            let corners = [corner(0, 0), corner(1, 0), corner(0, 1), corner(1, 1)];
            if corners.iter().all(|&(x, z)| height(x, z) > level) {
                continue;
            }
            let mut wrong = 0;
            for (z, line) in cells.chunks_exact(width).enumerate() {
                for (x, &pixel) in line[column * CELL..][..CELL].iter().enumerate() {
                    let at = height(column * CELL + x, row * CELL + z);
                    let is_wrong = match colours {
                        Some(colours) => sea.off(at, pixel) > WRONG && colours.land(pixel),
                        None => !sea.lava() && level - at < FOAM && sea.too_dark(at, pixel) > WRONG,
                    };
                    wrong += u32::from(is_wrong);
                }
            }
            if wrong < ENOUGH {
                continue;
            }
            for (x, z) in corners {
                let own = height(x, z);
                let to = if own < level - SHALLOW {
                    level - JUST_UNDER
                } else {
                    level + RAISED
                };
                if own < to {
                    let to = (to.min(255.0) * 257.0).ceil() as u16;
                    found.push((z / CELL * columns + x / CELL, to));
                }
            }
        }
    }
    found
}

/// The heights and the art of a map.
pub struct Shore<'a> {
    pub level: f32,
    /// How many samples there are in a row of `heights`.
    pub columns: usize,
    /// From 0 to 65535, as in the heightmap.
    pub heights: Vec<u16>,
    /// The average colour of each square of the art.
    pub art: &'a [[u8; 3]],
}

impl Shore<'_> {
    /// The samples at the corners of the cell that a square is in, and how much
    /// each counts at the square's middle. The nearest is first.
    fn corners(&self, square: usize) -> [(usize, f32); 4] {
        let across = (self.columns - 1) * 2;
        let (x, z) = (square % across, square / across);
        // The sample nearest along each side, and the one at its other end.
        let (near_x, far_x) = (x.div_ceil(2), x / 2 + 1 - x % 2);
        let (near_z, far_z) = (z.div_ceil(2), z / 2 + 1 - z % 2);
        [
            (near_z * self.columns + near_x, 0.5625),
            (near_z * self.columns + far_x, 0.1875),
            (far_z * self.columns + near_x, 0.1875),
            (far_z * self.columns + far_x, 0.0625),
        ]
    }

    fn height(&self, square: usize) -> f32 {
        let corners = self.corners(square).into_iter();
        corners
            .map(|(sample, share)| f32::from(self.heights[sample]) / 257.0 * share)
            .sum()
    }

    /// Which squares are land under water, by the map's `colours`.
    pub fn land(&self, colours: Option<&Colours>) -> Vec<bool> {
        let Some(colours) = colours else {
            return vec![false; self.art.len()];
        };
        let wet = |square| self.height(square) <= self.level;
        let squares = self.art.iter().enumerate();
        squares
            .map(|(square, &pixel)| wet(square) && colours.land(pixel))
            .collect()
    }

    /// Adds the colours of dry ground and of the sea floor to `seen`.
    pub fn count(&self, seen: &mut Seen) {
        for (square, &pixel) in self.art.iter().enumerate() {
            let depth = self.level - self.height(square);
            if depth < -DRY {
                seen.dry[step(pixel)] += 1.0;
                seen.dry_count += 1;
            } else if depth > WET {
                seen.wet[step(pixel)] += 1.0;
                seen.wet_count += 1;
            }
        }
        seen.squares += self.art.len();
    }

    /// Raises the squares of `land` that the sea cannot be painted to show, and
    /// answers the heights. Each time round raises one corner of every square
    /// that is still under water, first the nearest and then the deepest, so that
    /// no more of the water beside it is lost than has to be.
    pub fn raise(mut self, land: &[bool], sea: &Sea, edges: Edges) -> Vec<u16> {
        let raised = ((self.level + RAISED).min(255.0) * 257.0).ceil() as u16;
        let deepest = ((self.level - DEEPEST).max(0.0) * 257.0) as u16;
        let mut squares: Vec<usize> = (0..land.len()).filter(|&square| land[square]).collect();
        // A square has four corners to raise.
        for _ in 0..4 {
            squares.retain(|&square| sea.off(self.height(square), self.art[square]) > MOST_OFF);
            let corners: Vec<usize> = squares
                .iter()
                .filter_map(|&square| {
                    let corners = self.corners(square).map(|(sample, _)| sample);
                    let can = |sample: &usize| {
                        (deepest..raised).contains(&self.heights[*sample])
                            && !edges.hold(self.columns, self.heights.len(), *sample)
                    };
                    let nearest = Some(corners[0]).filter(can);
                    nearest.or_else(|| {
                        let rest = corners.into_iter().filter(can);
                        rest.min_by_key(|&sample| self.heights[sample])
                    })
                })
                .collect();
            for sample in corners {
                self.heights[sample] = raised;
            }
        }
        self.heights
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

    /// The depths left of a map 2 cells high, where each sample from the west is
    /// as deep as `depths` says and `art` colours each square from the west.
    fn left(depths: &[f32], art: impl Fn(usize) -> [u8; 3]) -> Vec<f32> {
        left_with(Edges::Free, depths, art)
    }

    fn left_with(edges: Edges, depths: &[f32], art: impl Fn(usize) -> [u8; 3]) -> Vec<f32> {
        let columns = depths.len();
        let across = (columns - 1) * 2;
        let heights = |depth: &f32| ((LEVEL - depth) * 257.0) as u16;
        let art: Vec<_> = (0..across * 4).map(|square| art(square % across)).collect();
        let shore = Shore {
            level: LEVEL,
            columns,
            heights: depths.iter().map(heights).collect::<Vec<_>>().repeat(3),
            art: &art,
        };
        let mut seen = Seen::default();
        shore.count(&mut seen);
        let land = shore.land(seen.colours().as_ref());
        let mut sea = Sea::new(LEVEL as u32, None);
        for (square, &pixel) in art.iter().enumerate() {
            if !land[square] {
                sea.count(shore.height(square), pixel);
            }
        }
        sea.settle();
        let heights = shore.raise(&land, &sea, edges);
        assert_eq!(heights[..columns], heights[columns * 2..]);
        let depth = |&height: &u16| LEVEL - f32::from(height) / 257.0;
        heights[columns..columns * 2].iter().map(depth).collect()
    }

    /// Ten dry samples, `shore`, and then twenty deep ones.
    fn coast(shore: &[f32]) -> Vec<f32> {
        [&[-20.0; 10], shore, &[50.0; 20]].concat()
    }

    fn near(left: &[f32], wanted: &[f32]) {
        let same = left.iter().zip(wanted).all(|(a, b)| (a - b).abs() < 0.01);
        assert!(
            same && left.len() == wanted.len(),
            "{left:?} for {wanted:?}"
        );
    }

    #[test]
    fn a_square_is_as_high_as_the_ground_at_its_middle() {
        let shore = Shore {
            level: LEVEL,
            columns: 3,
            heights: [0, 80, 160, 8, 88, 168].map(|height| height * 257).to_vec(),
            art: &[],
        };
        // Ten a pixel from the west, and one a pixel from the north.
        let heights = [0, 1, 2, 3, 4, 7].map(|square| shore.height(square));
        near(&heights, &[22.0, 62.0, 102.0, 142.0, 26.0, 146.0]);
    }

    #[test]
    fn grass_under_water_is_raised_and_water_is_not() {
        // Grass as far as the second of the four.
        let shore = left(&coast(&[4.0, 20.0, 12.0, 6.0]), |square| match square {
            0..22 => GRASS,
            22..28 => SHALLOWS,
            _ => DEEP,
        });
        near(&shore[..10], &[-20.0; 10]);
        near(&shore[10..15], &[-0.5, -0.5, 12.0, 6.0, 50.0]);
    }

    #[test]
    fn grass_under_water_is_not_raised_on_a_held_edge() {
        // Grass over the first sample in the water and over the last three.
        let depths = [&coast(&[4.0])[..], &[4.0; 4]].concat();
        let art = |square| match square {
            0..22 | 63.. => GRASS,
            _ => DEEP,
        };
        let held = left_with(Edges::Held, &depths, art);
        near(&held[10..11], &[-0.5]);
        near(&held[32..], &[-0.5, -0.5, 4.0]);
        near(&left(&depths, art)[32..], &[-0.5; 3]);
    }

    #[test]
    fn a_sample_in_the_water_is_raised_where_grass_beside_it_is_still_tinted() {
        // Grass to halfway between the two samples.
        let shore = |second: f32| {
            left(&coast(&[4.0, second]), |square| match square {
                0..21 => GRASS,
                _ => DEEP,
            })
        };
        near(&shore(23.0)[9..13], &[-20.0, -0.5, -0.5, 50.0]);
        // Here raising the first is enough.
        near(&shore(4.0)[9..13], &[-20.0, -0.5, 4.0, 50.0]);
    }

    #[test]
    fn grass_that_is_too_deep_or_barely_covered_stays() {
        for depth in [30.0, 0.1] {
            let depths = coast(&[depth, depth]);
            let shore = left(&depths, |square| if square < 21 { GRASS } else { DEEP });
            near(&shore, &depths);
        }
    }

    const SAND: [u8; 3] = [245, 240, 225];
    const FOAM: [u8; 3] = [250, 250, 255];
    const SEA: [u8; 3] = [32, 82, 126];

    /// The corners [`wrong_corners`] finds, as column and row, on a map 6 cells wide
    /// and 3 high whose floor is `depth` down and whose pixels are `art`. The sand and the
    /// sea are what the map has on land and under water.
    fn wrong(
        depth: f32,
        coast: bool,
        lava: bool,
        art: impl Fn(usize, usize) -> [u8; 3],
    ) -> Vec<(usize, usize, f32)> {
        let ota = coilbox_tdf::parse("[GlobalHeader]{lavaworld=1;}").unwrap();
        let mut sea = Sea::new(LEVEL as u32, lava.then_some(&ota));
        (0..100).for_each(|_| sea.count(20.0, SEA));
        sea.settle();
        let known = |own: &[[u8; 3]]| {
            let mut seen = vec![0.0; STEPS.pow(3)];
            own.iter().for_each(|&pixel| seen[step(pixel)] = 1.0);
            seen
        };
        let colours = Colours {
            dry: known(&[SAND, GRASS]),
            wet: known(&[SEA, FOAM]),
        };
        let pixels: Vec<_> = (0..48 * 24).map(|at| art(at % 48, at / 48)).collect();
        let colours = coast.then_some(&colours);
        let mut found = wrong_corners(&pixels, 8, 7, LEVEL, colours, &sea, |_, _| LEVEL - depth);
        found.sort_unstable();
        found.dedup();
        let place = |(at, to): (usize, u16)| (at % 7, at / 7, f32::from(to) / 257.0 - LEVEL);
        found.into_iter().map(place).collect()
    }

    /// `pixel` over the first `across` pixels of the cell in column 2 and row 2, and sea
    /// elsewhere.
    fn patch(pixel: [u8; 3], across: usize) -> impl Fn(usize, usize) -> [u8; 3] {
        move |x, z| {
            let inside = (16..16 + across).contains(&x) && (8..16).contains(&z);
            if inside {
                pixel
            } else {
                SEA
            }
        }
    }

    #[test]
    fn sand_in_shallow_water_is_raised_out_of_it() {
        // Part of a cell, which starts in the second row of the map's cells.
        let found = wrong(3.0, true, false, patch(SAND, 3));
        let corners: Vec<_> = found.iter().map(|&(x, z, _)| (x, z)).collect();
        assert_eq!(corners, [(2, 2), (3, 2), (2, 3), (3, 3)]);
        assert!(found.iter().all(|&(_, _, to)| (0.49..0.52).contains(&to)));
        // The odd pixel does not show.
        assert_eq!(wrong(3.0, true, false, |x, z| patch(SAND, 1)(x, z * 2)), []);
    }

    #[test]
    fn a_deep_bank_is_raised_to_just_under_water_first() {
        let found = wrong(30.0, true, false, patch(GRASS, 8));
        assert_eq!(found.len(), 4);
        assert!(found.iter().all(|&(_, _, to)| (-1.01..-0.98).contains(&to)));
    }

    #[test]
    fn foam_is_raised_only_on_a_map_with_no_coast_and_never_in_lava() {
        assert_eq!(wrong(3.0, true, false, patch(FOAM, 8)), []);
        assert_eq!(wrong(3.0, false, false, patch(FOAM, 8)).len(), 4);
        assert_eq!(wrong(3.0, false, true, patch(FOAM, 8)), []);
        // Ships may sail over it here.
        assert_eq!(wrong(11.0, false, false, patch(FOAM, 8)), []);
        // Nor is plain sea, on any of them.
        for coast in [true, false] {
            assert_eq!(wrong(3.0, coast, false, |_, _| SEA), []);
        }
    }

    #[test]
    fn a_reef_is_not_land() {
        // Its top is dry, but that is too little of the map to be a coast.
        let mut depths = vec![50.0; 300];
        depths[..3].copy_from_slice(&[-5.0, -5.0, 12.0]);
        let shore = left(&depths, |square| if square < 6 { SHALLOWS } else { DEEP });
        near(&shore, &depths);
    }
}
