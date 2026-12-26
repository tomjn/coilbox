//! Extends a map with copies of itself beside it (issue #6675).
//!
//! The map stays whole in one corner of the new one. A copy can be west or east of it, and
//! another north or south, each mirrored, turned by half a turn or repeated, with a gap or
//! none. With both, the fourth part is the one copy's way after the other's. [`Layout`] says
//! for every place of the new map which one of the old map it has, and the heights and the
//! pictures are written by it.

use std::path::Path;

use serde::Deserialize;

use super::layout::{between, turned, Along, Axis, Layout, Old};
use super::{laid, most, samples, GrownHeights, Kind, Picture, Sides, SOLID, UNIT};
use crate::tile_ground::seen::EdgePixel;
use crate::Cancel;

/// The length of an edge that a colour of the gap is the mean of, in elmos. Single pixels
/// would be stripes across the gap.
const SMOOTH: usize = 128;

/// Closer than this in elmos, a feature and a copy at the join are one.
const SAME_PLACE: f64 = 1.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Side {
    West,
    East,
    North,
    South,
}

/// How the copy lies.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Way {
    Mirrored,
    /// By half a turn.
    Turned,
    Repeated,
}

/// A copy that is put at one side of the map.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
pub(super) struct Copied {
    pub(super) side: Side,
    pub(super) way: Way,
    /// The map size units between the map and its copy.
    pub(super) gap: u32,
}

/// The copies that a map is extended with, one or both.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
pub struct Extension {
    /// West or east of the map.
    pub(super) across: Option<Copied>,
    /// North or south of it.
    pub(super) down: Option<Copied>,
}

impl Extension {
    fn copies(&self) -> impl Iterator<Item = Copied> {
        self.across.into_iter().chain(self.down)
    }

    /// Whether some of the new map is in a gap.
    pub(super) fn has_gap(&self) -> bool {
        self.copies().any(|copy| copy.gap > 0)
    }

    /// What is added at each side of a map of `old`, in map size units.
    pub(super) fn add(&self, old: (u32, u32)) -> Result<Sides<i32>, String> {
        let is_across = |copy: Copied| matches!(copy.side, Side::West | Side::East);
        if !self.across.is_none_or(is_across) || self.down.is_some_and(is_across) {
            return Err("A copy is at a side of the other direction.".into());
        }
        let mut add = Sides::default();
        for copy in self.copies() {
            let along = if is_across(copy) { old.0 } else { old.1 };
            let units = (along / UNIT)
                .checked_add(copy.gap)
                .and_then(|units| i32::try_from(units).ok())
                .ok_or("The map would be too large to compile.")?;
            *match copy.side {
                Side::West => &mut add.west,
                Side::East => &mut add.east,
                Side::North => &mut add.north,
                Side::South => &mut add.south,
            } = units;
        }
        Ok(add)
    }

    /// The heightmap of the map and its copies. `words` are the author's own on `range`, and
    /// `seen` is how high the ground is with its tiles, which a gap goes between.
    pub(super) fn heights(
        &self,
        words: &[u16],
        seen: &[f64],
        old: (u32, u32),
        range: (f64, f64),
    ) -> GrownHeights {
        let size = samples(old);
        let layout = Layout {
            x: Axis::samples(size.0, self.across),
            y: Axis::samples(size.1, self.down),
        };
        let number = |old: Old| old.y * size.0 + old.x;
        let new = (layout.x.new_count(), layout.y.new_count());
        laid(words, range, new, |x, z| {
            let (x, z) = (layout.x.at(x), layout.y.at(z));
            if let (Along::On(x), Along::On(z)) = (x, z) {
                return (number(layout.old(x, z)), None);
            }
            (0, Some(layout.slope(x, z, &|old| seen[number(old)])))
        })
    }

    /// The lines of a features file for the features of the copies. One that was off the map
    /// has no copy, or that could stand on the map. Without a gap, one at a join has none
    /// where the same feature stands already.
    pub(super) fn features(&self, text: &str, old: (u32, u32), new: (u32, u32)) -> String {
        let old = [old.0, old.1].map(f64::from);
        let new = [new.0, new.1].map(f64::from);
        let read = |line: &str| {
            let fields: Vec<&str> = line.split_whitespace().collect();
            let [name, x, y, z, angle] = fields.as_slice() else {
                return None;
            };
            let number = |text: &str| text.parse::<f64>().ok().filter(|n| n.is_finite());
            let (x, z) = (number(x)?, number(z)?);
            let on = (0.0..=old[0]).contains(&x) && (0.0..=old[1]).contains(&z);
            on.then_some((
                (*name).to_string(),
                [x, z],
                (*y).to_string(),
                number(angle)?,
            ))
        };
        let along = [self.across, self.down];
        let starts = |n: usize, copied: bool| {
            let is_first = |copy: Copied| copied == matches!(copy.side, Side::West | Side::North);
            if along[n].is_none_or(is_first) {
                0.0
            } else {
                new[n] - old[n]
            }
        };
        // Where one goes in the part that is the copy each way or is not.
        let place = |at: [f64; 2], copied: [bool; 2]| {
            let way = |n: usize| along[n].filter(|_| copied[n]).map(|copy| copy.way);
            let turned = turned(way(0), way(1));
            let at = [0, 1]
                .map(|n| starts(n, copied[n]) + if turned[n] { old[n] - at[n] } else { at[n] });
            (at, turned)
        };
        let all: Vec<_> = text.lines().filter_map(read).collect();
        let mut stand: Vec<(&str, [f64; 2])> = all
            .iter()
            .map(|(name, at, ..)| (name.as_str(), place(*at, [false; 2]).0))
            .collect();
        let joins = self.copies().any(|copy| copy.gap == 0);
        let mut out = String::new();
        for copied in [[true, false], [false, true], [true, true]] {
            if (0..2).any(|n| copied[n] && along[n].is_none()) {
                continue;
            }
            // Few stand beside this part, and only those can be where one of its copies lands.
            let beside = |(_, at): &&(&str, [f64; 2])| {
                (0..2).all(|n| {
                    let from = at[n] - starts(n, copied[n]);
                    (-SAME_PLACE..=old[n] + SAME_PLACE).contains(&from)
                })
            };
            let there: Vec<_> = stand.iter().filter(beside).copied().collect();
            for (name, at, y, angle) in &all {
                let (at, turned) = place(*at, copied);
                let is_there = |(other, there): &(&str, [f64; 2])| {
                    let near = |n: usize| (there[n] - at[n]).abs() <= SAME_PLACE;
                    other.eq_ignore_ascii_case(name) && near(0) && near(1)
                };
                if joins && there.iter().any(is_there) {
                    continue;
                }
                stand.push((name, at));
                // The angle in the file goes the other way round than a heading does.
                let angle = match turned {
                    [false, false] => *angle,
                    // From 360, or a feature at 0 would have the angle -0.
                    [true, false] => (360.0 - angle).rem_euclid(360.0),
                    [false, true] => (180.0 - angle).rem_euclid(360.0),
                    [true, true] => (angle + 180.0).rem_euclid(360.0),
                };
                out += &format!("{name} {} {y} {} {angle}\n", at[0], at[1]);
            }
        }
        out
    }
}

/// The colours, or the other values, along an edge beside the gap.
struct Edge {
    channels: usize,
    values: Vec<f64>,
}

impl Edge {
    /// The mean of what is no more than `half` from each place, of those that are solid
    /// unless none is.
    fn smoothed(pixels: &[(Vec<u64>, bool)], half: usize) -> Self {
        let channels = pixels[0].0.len();
        // The sums of all before each place, first of the solid ones and then of all.
        let sums = [true, false].map(|only_solid| {
            let mut sums = vec![vec![0u64; channels + 1]];
            for (parts, solid) in pixels {
                let mut next = sums[sums.len() - 1].clone();
                if *solid || !only_solid {
                    for (sum, part) in next.iter_mut().zip(parts.iter().chain([&1])) {
                        *sum += part;
                    }
                }
                sums.push(next);
            }
            sums
        });
        let mean = |at: usize| {
            let (first, end) = (at.saturating_sub(half), (at + half + 1).min(pixels.len()));
            let [solid, all] = &sums;
            let any = solid[end][channels] > solid[first][channels];
            let sums = if any { solid } else { all };
            let count = (sums[end][channels] - sums[first][channels]) as f64;
            (0..channels).map(move |n| (sums[end][n] - sums[first][n]) as f64 / count)
        };
        Self {
            channels,
            values: (0..pixels.len()).flat_map(mean).collect(),
        }
    }

    fn at(&self, at: usize) -> &[f64] {
        &self.values[at * self.channels..][..self.channels]
    }

    /// The values at its first or its last place.
    fn end(&self, last: bool) -> &[f64] {
        self.at(if last {
            self.values.len() / self.channels - 1
        } else {
            0
        })
    }

    /// Goes from `ends`, at the first and the last place, to its own values over `width`
    /// places.
    fn joined(&mut self, ends: [&[f64]; 2], width: usize) {
        let last = self.values.len() / self.channels - 1;
        for (at, values) in self.values.chunks_exact_mut(self.channels).enumerate() {
            let away = at.min(last - at);
            if away >= width {
                continue;
            }
            let end = ends[usize::from(at > last - at)];
            for (value, &end) in values.iter_mut().zip(end) {
                *value = between(end, *value, away, width);
            }
        }
    }
}

/// What the ground in a gap goes between: each side of the old map, in the order of
/// [`Sides`].
enum Rim {
    /// What each side has most of, up to the middle of the gap.
    Cells([Vec<u8>; 4]),
    Slope([Edge; 4]),
}

/// How the picture in a gap is made.
struct Gaps<'a> {
    /// [`SMOOTH`] in pixels of the west and east sides, and in those of the north and south.
    smooth: [usize; 2],
    /// Whether two gaps cross.
    cross: bool,
    /// The sides of the ground with its tiles.
    seen: Option<&'a [Vec<EdgePixel>; 4]>,
}

impl Picture {
    /// The highest value of a channel.
    fn full(&self) -> u64 {
        if self.sixteen {
            u16::MAX.into()
        } else {
            u8::MAX.into()
        }
    }

    /// Writes the values of a pixel's channels.
    fn put(&self, out: &mut [u8], parts: impl Iterator<Item = u64>) {
        if self.sixteen {
            for (word, part) in out.as_chunks_mut::<2>().0.iter_mut().zip(parts) {
                *word = (part as u16).to_ne_bytes();
            }
        } else {
            for (byte, part) in out.iter_mut().zip(parts) {
                *byte = part as u8;
            }
        }
    }

    fn rim(&self, kind: Kind, gaps: &Gaps) -> Rim {
        let sides = self.sides();
        let sides = sides.each();
        if matches!(
            kind,
            Kind::Metalmap | Kind::Typemap | Kind::Vegmap | Kind::Shinemap
        ) {
            return Rim::Cells(sides.map(|pixels| most(pixels).to_vec()));
        }
        let is_ground = matches!(kind, Kind::Texture | Kind::Mip1 | Kind::Mip2 | Kind::Mip3);
        let with_alpha = matches!(
            self.colour,
            png::ColorType::Rgba | png::ColorType::GrayscaleAlpha
        );
        let scale = self.full() / u64::from(u8::MAX);
        let shown = |&(colour, solid): &EdgePixel| {
            let mut parts: Vec<u64> = colour.map(|part| u64::from(part) * scale).into();
            if with_alpha {
                parts.push(self.full());
            }
            (parts, solid)
        };
        let own = |pixel: &&[u8]| {
            let mut parts = self.channels(pixel);
            if !(is_ground && with_alpha) {
                return (parts, true);
            }
            // The gap is solid, and a hole has no colour of its own.
            let alpha = parts.len() - 1;
            let solid = parts[alpha] >= u64::from(SOLID) * scale;
            parts[alpha] = self.full();
            (parts, solid)
        };
        let half = |side: usize| gaps.smooth[side / 2] / 2;
        let mut edges = [0, 1, 2, 3].map(|side| {
            let pixels: Vec<_> = match gaps.seen {
                Some(seen) => seen[side].iter().map(shown).collect(),
                None => sides[side].iter().map(own).collect(),
            };
            Edge::smoothed(&pixels, half(side))
        });
        if gaps.cross {
            // Two sides meet in each corner with a mean of their own, which would be a step
            // round the place where the gaps cross.
            let corner = |east: bool, south: bool| -> Vec<f64> {
                let upright = edges[usize::from(east)].end(south);
                let level = edges[2 + usize::from(south)].end(east);
                let mean = |(a, b): (&f64, &f64)| (a + b) / 2.0;
                upright.iter().zip(level).map(mean).collect()
            };
            let [nw, ne] = [corner(false, false), corner(true, false)];
            let [sw, se] = [corner(false, true), corner(true, true)];
            for (side, ends) in [[&nw, &sw], [&ne, &se], [&nw, &ne], [&sw, &se]]
                .into_iter()
                .enumerate()
            {
                edges[side].joined(ends.map(|end| &end[..]), half(side).max(1));
            }
        }
        Rim::Slope(edges)
    }

    /// Writes the picture with its copies beside it, a row at a time, because two whole
    /// ground pictures may not fit in memory. `map` is the old map's size in elmos.
    #[allow(clippy::too_many_arguments)]
    pub(super) fn write_copied(
        &self,
        file: &mut std::fs::File,
        path: &Path,
        kind: Kind,
        map: (u32, u32),
        copies: &Extension,
        seen: Option<&[Vec<EdgePixel>; 4]>,
        cancel: &Cancel,
    ) -> Result<(), String> {
        let unit = (self.width / (map.0 / UNIT), self.height / (map.1 / UNIT));
        let layout = Layout {
            x: Axis::pixels(self.width, unit.0, copies.across),
            y: Axis::pixels(self.height, unit.1, copies.down),
        };
        let gaps = [layout.x.has_gap(), layout.y.has_gap()];
        let rim = gaps.contains(&true).then(|| {
            let smooth = [unit.1, unit.0].map(|unit| unit as usize * SMOOTH / UNIT as usize);
            let cross = gaps == [true; 2];
            self.rim(
                kind,
                &Gaps {
                    smooth,
                    cross,
                    seen,
                },
            )
        });
        // Red is from west to east and green from north to south.
        let has_directions = kind == Kind::DetailNormals
            && matches!(self.colour, png::ColorType::Rgb | png::ColorType::Rgba);
        let turns = |old: Old, channel: usize| {
            has_directions && old.turned.get(channel).is_some_and(|&turned| turned)
        };
        let full = self.full();
        // The side of the old map that a place beside a gap is on, and where along it. A
        // corner where two gaps cross is at the ends of both of its sides.
        let beside = |old: Old, in_x: bool| {
            if in_x {
                (usize::from(old.x > 0), old.y)
            } else {
                (2 + usize::from(old.y > 0), old.x)
            }
        };
        let columns: Vec<Along> = (0..layout.x.new_count()).map(|x| layout.x.at(x)).collect();
        let size = (columns.len() as u32, layout.y.new_count() as u32);
        self.encode(path, file, size, cancel, |y, row| {
            let y = layout.y.at(y as usize);
            for (&x, out) in columns.iter().zip(row.chunks_exact_mut(self.bytes)) {
                let in_x = matches!(x, Along::Gap { .. });
                match (&rim, x, y) {
                    (_, Along::On(x), Along::On(y)) => {
                        let old = layout.old(x, y);
                        let pixel = self.at(old.x as u32, old.y as u32);
                        if has_directions && old.turned != [false; 2] {
                            let parts = self.channels(pixel).into_iter().enumerate();
                            let part = |(n, part)| if turns(old, n) { full - part } else { part };
                            self.put(out, parts.map(part));
                        } else {
                            out.copy_from_slice(pixel);
                        }
                    }
                    (Some(Rim::Cells(cells)), ..) => {
                        let (side, _) = beside(layout.old(x.nearer(), y.nearer()), in_x);
                        out.copy_from_slice(&cells[side]);
                    }
                    (Some(Rim::Slope(edges)), ..) => {
                        let part = |n: usize| {
                            let value = |old: Old| {
                                let (side, at) = beside(old, in_x);
                                let value = edges[side].at(at)[n];
                                if turns(old, n) {
                                    full as f64 - value
                                } else {
                                    value
                                }
                            };
                            layout.slope(x, y, &value).round() as u64
                        };
                        self.put(out, (0..edges[0].channels).map(part));
                    }
                    (None, ..) => unreachable!("there is no gap"),
                }
            }
        })
    }
}

#[cfg(test)]
mod tests;
