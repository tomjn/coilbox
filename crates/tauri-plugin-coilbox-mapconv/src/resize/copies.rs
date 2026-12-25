//! Extends a map with a copy of itself beside it (issue #6675).
//!
//! The map stays whole at one side of the new one. The copy is at the other, mirrored, turned
//! by half a turn or repeated, with a gap between them or none. [`Layout`] says for every
//! place of the new map which one of the old map it has, and all the files are written by it.

use std::path::Path;

use serde::Deserialize;

use super::{laid, most, samples, GrownHeights, Kind, Picture, Sides, SOLID, UNIT, UNIT_SAMPLES};
use crate::tile_ground::seen::EdgePixel;
use crate::Cancel;

/// The place along an edge that a colour of the gap is the mean of, in elmos. Single pixels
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

/// The copy that is put beside the map.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
pub struct Extension {
    pub(super) side: Side,
    pub(super) way: Way,
    /// The map size units between the map and its copy.
    pub(super) gap: u32,
}

/// Where a place of the new map is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Place {
    /// On the map or on its copy, where it has what the old map has at `x` and `y`.
    Map { x: usize, y: usize, copied: bool },
    /// In the gap, the `at`th of `count` from the west or the north.
    Gap { at: usize, count: usize },
}

/// The places of the new map for one size of picture, or for the height samples.
struct Layout {
    /// Whether the copy is north or south of the map.
    upright: bool,
    copy_first: bool,
    way: Way,
    /// The sides of the old map.
    size: (usize, usize),
    /// How far the second of the two starts from the first.
    second: usize,
}

impl Layout {
    /// The old map's side along the way it is extended, and its other side.
    fn sides(&self) -> (usize, usize) {
        self.turned(self.size)
    }

    fn turned<T>(&self, (x, y): (T, T)) -> (T, T) {
        if self.upright {
            (y, x)
        } else {
            (x, y)
        }
    }

    fn new_size(&self) -> (usize, usize) {
        let (along, across) = self.sides();
        self.turned((self.second + along, across))
    }

    fn at(&self, x: usize, y: usize) -> Place {
        let (along, across) = self.turned((x, y));
        let sides = self.sides();
        let part = |starts: usize| along.checked_sub(starts).filter(|&at| at < sides.0);
        let on_map = |(along, across), copied| {
            let (x, y) = self.turned((along, across));
            Place::Map { x, y, copied }
        };
        let (map, copy) = if self.copy_first {
            (self.second, 0)
        } else {
            (0, self.second)
        };
        // The map first. Without a gap, the two share a line of height samples.
        if let Some(along) = part(map) {
            return on_map((along, across), false);
        }
        if let Some(along) = part(copy) {
            let back = (sides.0 - 1 - along, sides.1 - 1 - across);
            let from = match self.way {
                Way::Mirrored => (back.0, across),
                Way::Turned => back,
                Way::Repeated => (along, across),
            };
            return on_map(from, true);
        }
        Place::Gap {
            at: along - sides.0,
            count: self.second - sides.0,
        }
    }

    /// Where on the old map the last line before the gap is, or the first after it, at a
    /// place along that line, and whether it is the copy's.
    fn edge(&self, after: bool, across: usize) -> (usize, usize, bool) {
        let line = if after {
            self.second
        } else {
            self.sides().0 - 1
        };
        let (x, y) = self.turned((line, across));
        match self.at(x, y) {
            Place::Map { x, y, copied } => (x, y, copied),
            Place::Gap { .. } => unreachable!("the lines beside the gap are not in it"),
        }
    }
}

/// The value `step` of `steps` on the way from `low` to `high`. It is worked out from the
/// nearer end, so that a gap between two edges that are alike is alike from both.
fn between(low: f64, high: f64, step: usize, steps: usize) -> f64 {
    let (near, far, step) = if 2 * step <= steps {
        (low, high, step)
    } else {
        (high, low, steps - step)
    };
    let t = step as f64 / steps as f64;
    let share = t * t * (3.0 - 2.0 * t);
    // Rounding can take it past an end, which would make the range of the heights wider.
    (near * (1.0 - share) + far * share).clamp(low.min(high), low.max(high))
}

impl Extension {
    /// What is added at each side of a map of `old`, in map size units.
    pub(super) fn add(&self, old: (u32, u32)) -> Result<Sides<i32>, String> {
        let along = if self.is_upright() { old.1 } else { old.0 };
        let units = (along / UNIT)
            .checked_add(self.gap)
            .and_then(|units| i32::try_from(units).ok())
            .ok_or("The map would be too large to compile.")?;
        let mut add = Sides::default();
        *match self.side {
            Side::West => &mut add.west,
            Side::East => &mut add.east,
            Side::North => &mut add.north,
            Side::South => &mut add.south,
        } = units;
        Ok(add)
    }

    fn is_upright(&self) -> bool {
        matches!(self.side, Side::North | Side::South)
    }

    /// The layout of what has `size` on the old map, with `second` from the start of one of
    /// the two to that of the other.
    fn layout(&self, size: (usize, usize), second: usize) -> Layout {
        Layout {
            upright: self.is_upright(),
            copy_first: matches!(self.side, Side::West | Side::North),
            way: self.way,
            size,
            second,
        }
    }

    /// The heightmap of the map and its copy. `words` are the author's own on `range`, and
    /// `seen` is how high the ground is with its tiles, which the gap goes between.
    pub(super) fn heights(
        &self,
        words: &[u16],
        seen: &[f64],
        old: (u32, u32),
        range: (f64, f64),
    ) -> GrownHeights {
        let size = samples(old);
        let along = if self.is_upright() { size.1 } else { size.0 };
        // The last sample of one is at the first of the other, plus the gap.
        let layout = self.layout(size, along - 1 + self.gap as usize * UNIT_SAMPLES);
        let number = |x: usize, y: usize| y * size.0 + x;
        laid(words, range, layout.new_size(), |x, z| {
            match layout.at(x, z) {
                Place::Map { x, y, .. } => (number(x, y), None),
                Place::Gap { at, count } => {
                    let (_, across) = layout.turned((x, z));
                    let [low, high] = [false, true].map(|after| {
                        let (x, y, _) = layout.edge(after, across);
                        number(x, y)
                    });
                    let height = between(seen[low], seen[high], at + 1, count + 1);
                    (low, Some(height))
                }
            }
        })
    }

    /// The lines of a features file for the features of the copy. One that was off the map
    /// has no copy, or that could stand on the map. Without a gap, one at the join has none
    /// where the same feature stands already.
    pub(super) fn features(&self, text: &str, old: (u32, u32), new: (u32, u32)) -> String {
        let size = |(x, z): (u32, u32)| (f64::from(x), f64::from(z));
        let (old, new) = (size(old), size(new));
        let read = |line: &str| {
            let fields: Vec<&str> = line.split_whitespace().collect();
            let [name, x, y, z, angle] = fields.as_slice() else {
                return None;
            };
            let number = |text: &str| text.parse::<f64>().ok().filter(|n| n.is_finite());
            let (x, z) = (number(x)?, number(z)?);
            let on = (0.0..=old.0).contains(&x) && (0.0..=old.1).contains(&z);
            on.then_some(((*name).to_string(), x, (*y).to_string(), z, number(angle)?))
        };
        let far = (new.0 - old.0, new.1 - old.1);
        // Where the old map starts on the new one.
        let start = match self.side {
            Side::West | Side::North => far,
            Side::East | Side::South => (0.0, 0.0),
        };
        let all: Vec<_> = text.lines().filter_map(read).collect();
        let copy = |x: f64, z: f64, angle: f64| {
            let at = (start.0 + x, start.1 + z);
            let back = (new.0 - at.0, new.1 - at.1);
            // The angle in the file goes the other way round than a heading does.
            match (self.way, self.is_upright()) {
                (Way::Repeated, _) => (far.0 - start.0 + x, far.1 - start.1 + z, angle),
                (Way::Turned, _) => (back.0, back.1, (angle + 180.0).rem_euclid(360.0)),
                // From 360, or a feature at 0 would have the angle -0.
                (Way::Mirrored, false) => (back.0, at.1, (360.0 - angle).rem_euclid(360.0)),
                (Way::Mirrored, true) => (at.0, back.1, (180.0 - angle).rem_euclid(360.0)),
            }
        };
        // Only one that is on the edge, too, can be where a copy lands. Without a gap, that
        // is where the two parts meet.
        let edge = match self.side {
            Side::East | Side::South => (old.0, old.1),
            Side::West | Side::North => (0.0, 0.0),
        };
        let there: Vec<_> = all
            .iter()
            .filter(|(_, x, _, z, _)| {
                let away = if self.is_upright() {
                    z - edge.1
                } else {
                    x - edge.0
                };
                self.gap == 0 && away.abs() <= SAME_PLACE
            })
            .collect();
        let stands = |name: &str, x: f64, z: f64| {
            there.iter().any(|(other, ox, _, oz, _)| {
                other.eq_ignore_ascii_case(name)
                    && (start.0 + ox - x).abs() <= SAME_PLACE
                    && (start.1 + oz - z).abs() <= SAME_PLACE
            })
        };
        all.iter()
            .filter_map(|(name, x, y, z, angle)| {
                let (x, z, angle) = copy(*x, *z, *angle);
                (!stands(name, x, z)).then(|| format!("{name} {x} {y} {z} {angle}\n"))
            })
            .collect()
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

    fn at(&self, across: usize) -> &[f64] {
        &self.values[across * self.channels..][..self.channels]
    }
}

/// What a pixel in the gap has.
enum Filling {
    /// What each of the two edges has most of, up to the middle.
    Halves([Vec<u8>; 2]),
    Slope([Edge; 2]),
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

    /// The channels of a picture of directions that go the other way on the copy. Red is
    /// from west to east and green from north to south.
    fn turned_round(&self, kind: Kind, copy: &Extension) -> [bool; 2] {
        let has_directions = matches!(self.colour, png::ColorType::Rgb | png::ColorType::Rgba);
        if kind != Kind::DetailNormals || !has_directions {
            return [false; 2];
        }
        match copy.way {
            Way::Repeated => [false; 2],
            Way::Turned => [true; 2],
            Way::Mirrored => [!copy.is_upright(), copy.is_upright()],
        }
    }

    /// The channels of the pixel at a place of the old map, as the map or its copy has them.
    fn parts(&self, (x, y, copied): (usize, usize, bool), turned: [bool; 2]) -> Vec<u64> {
        let mut parts = self.channels(self.at(x as u32, y as u32));
        for (part, _) in parts
            .iter_mut()
            .zip(turned)
            .filter(|(_, turn)| copied && *turn)
        {
            *part = self.full() - *part;
        }
        parts
    }

    /// The two edges beside the gap. `seen` has those of the ground with its tiles, in the
    /// order of [`Sides`].
    fn filling(
        &self,
        kind: Kind,
        layout: &Layout,
        turned: [bool; 2],
        smooth: usize,
        seen: Option<&[Vec<EdgePixel>; 4]>,
    ) -> Filling {
        let across = layout.sides().1;
        let is_ground = matches!(kind, Kind::Texture | Kind::Mip1 | Kind::Mip2 | Kind::Mip3);
        if matches!(kind, Kind::Metalmap | Kind::Typemap | Kind::Vegmap) {
            return Filling::Halves([false, true].map(|after| {
                let pixels: Vec<&[u8]> = (0..across)
                    .map(|at| layout.edge(after, at))
                    .map(|(x, y, _)| self.at(x as u32, y as u32))
                    .collect();
                most(&pixels).to_vec()
            }));
        }
        let with_alpha = matches!(
            self.colour,
            png::ColorType::Rgba | png::ColorType::GrayscaleAlpha
        );
        let scale = self.full() / u64::from(u8::MAX);
        let pixel = |place: (usize, usize, bool)| {
            if let Some(sides) = seen {
                let (along, at) = layout.turned((place.0, place.1));
                let side = 2 * usize::from(layout.upright) + usize::from(along > 0);
                let (colour, solid) = sides[side][at];
                let mut parts: Vec<u64> = colour.map(|part| u64::from(part) * scale).into();
                if with_alpha {
                    parts.push(self.full());
                }
                return (parts, solid);
            }
            let mut parts = self.parts(place, turned);
            if !(is_ground && with_alpha) {
                return (parts, true);
            }
            // The gap is solid, and a hole has no colour of its own.
            let alpha = parts.len() - 1;
            let solid = parts[alpha] >= u64::from(SOLID) * scale;
            parts[alpha] = self.full();
            (parts, solid)
        };
        Filling::Slope([false, true].map(|after| {
            let pixels: Vec<_> = (0..across)
                .map(|at| pixel(layout.edge(after, at)))
                .collect();
            Edge::smoothed(&pixels, smooth / 2)
        }))
    }

    /// Writes the picture with its copy beside it, a row at a time, because two whole ground
    /// pictures may not fit in memory. `map` is the old map's size in elmos.
    #[allow(clippy::too_many_arguments)]
    pub(super) fn write_copied(
        &self,
        file: &mut std::fs::File,
        path: &Path,
        kind: Kind,
        map: (u32, u32),
        copy: &Extension,
        seen: Option<&[Vec<EdgePixel>; 4]>,
        cancel: &Cancel,
    ) -> Result<(), String> {
        let size = (self.width as usize, self.height as usize);
        let unit = (self.width / (map.0 / UNIT), self.height / (map.1 / UNIT));
        let (along, unit, other) = if copy.is_upright() {
            (size.1, unit.1, unit.0)
        } else {
            (size.0, unit.0, unit.1)
        };
        let layout = copy.layout(size, along + (copy.gap * unit) as usize);
        let turned = self.turned_round(kind, copy);
        let filling = (copy.gap > 0).then(|| {
            let smooth = other as usize * SMOOTH / UNIT as usize;
            self.filling(kind, &layout, turned, smooth, seen)
        });
        let new = layout.new_size();
        self.encode(
            path,
            file,
            (new.0 as u32, new.1 as u32),
            cancel,
            |y, row| {
                let y = y as usize;
                for (x, out) in row.chunks_exact_mut(self.bytes).enumerate() {
                    match (layout.at(x, y), &filling) {
                        (Place::Map { x, y, copied }, _) if copied && turned != [false; 2] => {
                            self.put(out, self.parts((x, y, copied), turned).into_iter());
                        }
                        (Place::Map { x, y, .. }, _) => {
                            out.copy_from_slice(self.at(x as u32, y as u32));
                        }
                        (Place::Gap { at, count }, Some(Filling::Halves(halves))) => {
                            out.copy_from_slice(&halves[usize::from(2 * at >= count)]);
                        }
                        (Place::Gap { at, count }, Some(Filling::Slope(edges))) => {
                            let (_, across) = layout.turned((x, y));
                            let ends = edges[0].at(across).iter().zip(edges[1].at(across));
                            // A pixel's place is its middle.
                            let part = |(&low, &high): (&f64, &f64)| {
                                between(low, high, 2 * at + 1, 2 * count).round() as u64
                            };
                            self.put(out, ends.map(part));
                        }
                        (Place::Gap { .. }, None) => unreachable!("there is no gap"),
                    }
                }
            },
        )
    }
}

#[cfg(test)]
mod tests;
