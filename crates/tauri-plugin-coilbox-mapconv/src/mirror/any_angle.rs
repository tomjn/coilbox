//! Makes a picture symmetric in a ring of any number of slices (issue #7371), or across a line
//! at any angle (issue #7372).
//!
//! A turned pixel lies between others, so its value is between theirs. The part of the map
//! that is kept is only read, and the rest is only written. So a picture is not held twice,
//! but for heights with a blend, which changes the kept part too.
//!
//! `ringSlices.ts`, `mirrorLine.ts` and `mirrorPlaced.ts` have the same rules for what is
//! placed, and `turnedChanges` in `sculptedEdits.ts` for what is sculpted.
//! `shared/ring-places.json` and `shared/line-places.json` test both languages.

use std::f64::consts::{FRAC_1_SQRT_2, PI, TAU};
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;

use serde::Deserialize;

use super::{share_of, Holds, Sample, Standing, BAND, CANCELLED};

/// A place this near to a line of a ring, in parts of a slice, is in the slice after it.
const ON_SLICE_LINE: f64 = 1e-9;
/// A place this near to the middle of a ring, a mirror line or an edge of the map, in elmos, is
/// on it.
const ON_IT: f64 = 1e-6;
/// A place this near to a sample, in parts of the way to the next, has the value of that one.
const ON_SAMPLE: f64 = 1e-6;
/// What is this near to its own mirror image, in elmos, is on the line (`isOwnImage` in
/// `symmetry.ts`).
const OWN_IMAGE: f64 = 1.5;
/// The most teams that the engine has, its `MAX_TEAMS`.
const MOST_SIDES: u32 = 255;
/// Red, green, blue and how far a pixel can be seen through.
const MOST_CHANNELS: usize = 4;

/// What is kept of the map.
#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(untagged)]
pub enum AnyAngle {
    /// One of so many equal slices, counted clockwise from north and from 0.
    Ring { sides: u32, slice: u32 },
    /// One side of a line through the middle, by its angle in degrees clockwise from north. Side
    /// 0 is to the left of the line as it goes from the middle, and 1 to its right.
    Line { line: f64, side: u8 },
}

/// The cosine and the sine of an angle in degrees, exact at quarter turns.
fn turn_of(degrees: f64) -> (f64, f64) {
    let turned = degrees.rem_euclid(360.0);
    if turned == 0.0 {
        (1.0, 0.0)
    } else if turned == 90.0 {
        (0.0, 1.0)
    } else if turned == 180.0 {
        (-1.0, 0.0)
    } else if turned == 270.0 {
        (0.0, -1.0)
    } else {
        let radians = turned * PI / 180.0;
        (radians.cos(), radians.sin())
    }
}

/// Puts a coordinate that is a rounding beside an edge of the map on that edge.
fn to_edge(at: f64, side: f64) -> f64 {
    if at.abs() < ON_IT {
        0.0
    } else if (at - side).abs() < ON_IT {
        side
    } else {
        at
    }
}

/// What a copy does to a place: mirrored from west to east, if it is, and then turned.
struct Way {
    mirror: bool,
    /// Clockwise, in degrees.
    turn: f64,
    cos: f64,
    sin: f64,
}

/// [`AnyAngle`] on a map of one size. Places are in elmos from its north west corner.
pub(super) struct Kept {
    rule: AnyAngle,
    size: (f64, f64),
    /// How many parts of the map are copies of each other.
    parts: usize,
    /// One for each part but the first.
    ways: Vec<Way>,
    /// The cosine and the sine of the way that the middle of the slice goes, or the line.
    along: (f64, f64),
    /// Those of half the angle of a slice.
    half: (f64, f64),
}

impl Kept {
    /// # Errors
    ///
    /// Refuses a slice, a side or an angle that there is not.
    pub fn new(rule: AnyAngle, size: (f64, f64)) -> Result<Self, String> {
        if !(size.0 > 0.0 && size.1 > 0.0) {
            return Err("the size of the map is not known".to_string());
        }
        let way = |mirror, turn| {
            let (cos, sin) = turn_of(turn);
            Way {
                mirror,
                turn,
                cos,
                sin,
            }
        };
        match rule {
            AnyAngle::Ring { sides, slice } => {
                if !(3..=MOST_SIDES).contains(&sides) {
                    return Err(format!(
                        "a ring has 3 to {MOST_SIDES} sides, and not {sides}"
                    ));
                }
                if slice >= sides {
                    return Err(format!("a ring of {sides} sides has no slice {slice}"));
                }
                let half = PI / f64::from(sides);
                let middle = f64::from(2 * slice + 1) * half;
                Ok(Self {
                    rule,
                    size,
                    parts: sides as usize,
                    ways: (1..sides)
                        .map(|n| way(false, 360.0 * f64::from(n) / f64::from(sides)))
                        .collect(),
                    along: (middle.cos(), middle.sin()),
                    half: (half.cos(), half.sin()),
                })
            }
            AnyAngle::Line { line, side } => {
                if !(0.0..180.0).contains(&line) {
                    return Err(format!(
                        "a line has an angle from 0 up to 180 degrees, and not {line}"
                    ));
                }
                if side > 1 {
                    return Err(format!("a line has the sides 0 and 1, and not {side}"));
                }
                let (cos, sin) = turn_of(line);
                Ok(Self {
                    rule,
                    size,
                    parts: 2,
                    ways: vec![way(true, 2.0 * line)],
                    // On a diagonal both have to be the same number.
                    along: if line % 90.0 == 45.0 {
                        (cos.signum() * FRAC_1_SQRT_2, FRAC_1_SQRT_2)
                    } else {
                        (cos, sin)
                    },
                    half: (0.0, 1.0),
                })
            }
        }
    }

    fn off_middle(&self, (x, z): (f64, f64)) -> (f64, f64) {
        (x - self.size.0 / 2.0, z - self.size.1 / 2.0)
    }

    /// How far a place is inside the kept part, in elmos. Below 0 outside it.
    fn inside(&self, place: (f64, f64)) -> f64 {
        let (u, v) = self.off_middle(place);
        let (cos, sin) = self.along;
        match self.rule {
            AnyAngle::Line { side: 1, .. } => u * cos + v * sin,
            AnyAngle::Line { .. } => -(u * cos + v * sin),
            AnyAngle::Ring { .. } => {
                let along = u * sin - v * cos;
                let across = (u * cos + v * sin).abs();
                let (cos_half, sin_half) = self.half;
                // The lines end at the middle, so what is behind it is as far off as that.
                if along * cos_half + across * sin_half < 0.0 {
                    -(u * u + v * v).sqrt()
                } else {
                    along * sin_half - across * cos_half
                }
            }
        }
    }

    /// Which copy of a place is on the kept part. 0 is the place itself.
    fn number(&self, place: (f64, f64)) -> usize {
        match self.rule {
            AnyAngle::Line { .. } => usize::from(self.inside(place) < -ON_IT),
            AnyAngle::Ring { sides, slice } => {
                let (u, v) = self.off_middle(place);
                if u * u + v * v < ON_IT * ON_IT {
                    return 0;
                }
                let round = u.atan2(-v);
                let round = if round < 0.0 { round + TAU } else { round };
                let own = (round / (TAU / f64::from(sides)) + ON_SLICE_LINE) as u32 % sides;
                ((slice + sides - own) % sides) as usize
            }
        }
    }

    fn is_kept(&self, place: (f64, f64)) -> bool {
        self.number(place) == 0
    }

    /// The copy of a place with this number, which can be outside the map.
    fn copy(&self, place: (f64, f64), number: usize) -> (f64, f64) {
        if number == 0 {
            return place;
        }
        let way = &self.ways[number - 1];
        let (u, v) = self.off_middle(place);
        let u = if way.mirror { -u } else { u };
        let (width, height) = self.size;
        (
            to_edge(width / 2.0 + (u * way.cos - v * way.sin), width),
            to_edge(height / 2.0 + (u * way.sin + v * way.cos), height),
        )
    }

    fn is_on_map(&self, (x, z): (f64, f64)) -> bool {
        (0.0..=self.size.0).contains(&x) && (0.0..=self.size.1).contains(&z)
    }

    /// What becomes of a thing that stands at a place from the middle of the map: `None` if it
    /// goes, and its copies if it stays. Where nothing comes in its place it stays without any.
    pub fn copies(&self, (u, v, rot): Standing) -> Option<Vec<Standing>> {
        let (width, height) = self.size;
        let place = (width / 2.0 + u, height / 2.0 + v);
        let is_on_line = matches!(self.rule, AnyAngle::Line { .. }) && {
            let (x, z) = self.copy(place, 1);
            (x - place.0).abs() <= OWN_IMAGE && (z - place.1).abs() <= OWN_IMAGE
        };
        if is_on_line {
            return Some(Vec::new());
        }
        let number = self.number(place);
        if number > 0 {
            let source = self.copy(place, number);
            return (!self.is_on_map(source)).then(Vec::new);
        }
        let copies = self.ways.iter().enumerate().filter_map(|(n, way)| {
            let copy = self.copy(place, n + 1);
            let rot = if way.mirror { -rot } else { rot };
            let (u, v) = self.off_middle(copy);
            self.is_on_map(copy).then_some((u, v, rot - way.turn))
        });
        Some(copies.collect())
    }
}

/// Where the samples of a picture are on the map, along one side.
struct Axis {
    /// The last sample.
    last: f64,
    /// The elmos between two of them.
    step: f64,
    /// How far the first is from the edge, in steps.
    first: f64,
}

impl Axis {
    /// Heights are at the corners of the squares of the map, so the first and the last are on
    /// its edges. A pixel of any other picture is a part of the map with its place in the middle.
    fn new(count: u32, side: f64, holds: Holds) -> Self {
        let last = f64::from(count) - 1.0;
        let (step, first) = match holds {
            Holds::Heights if count > 1 => (side / last, 0.0),
            _ => (side / f64::from(count), 0.5),
        };
        Self { last, step, first }
    }

    fn place(&self, sample: f64) -> f64 {
        (sample + self.first) * self.step
    }

    /// The samples on both sides of a place, and how far it is from the first of them.
    fn round(&self, place: f64) -> (f64, f64, f64) {
        let at = (place / self.step - self.first).clamp(0.0, self.last);
        let whole = at.round();
        let at = if (at - whole).abs() < ON_SAMPLE {
            whole
        } else {
            at
        };
        let first = at.floor();
        (first, (first + 1.0).min(self.last), at - first)
    }
}

/// The samples that a value is made of, and the share of each.
type Shares = [(usize, f64); 4];

/// A picture over the whole map.
struct Picture<'a> {
    kept: &'a Kept,
    holds: Holds,
    x: Axis,
    z: Axis,
    /// The samples of a row.
    width: usize,
    /// How far samples that are next to each other are apart at most, in elmos.
    reach: f64,
}

impl Picture<'_> {
    fn at(&self, x: f64, z: f64) -> usize {
        z as usize * self.width + x as usize
    }

    fn place(&self, x: f64, z: f64) -> (f64, f64) {
        (self.x.place(x), self.z.place(z))
    }

    /// The four samples round a place.
    fn round(&self, (x, z): (f64, f64)) -> [(f64, f64, f64); 4] {
        let (west, east, across) = self.x.round(x);
        let (north, south, down) = self.z.round(z);
        [
            (west, north, (1.0 - across) * (1.0 - down)),
            (east, north, across * (1.0 - down)),
            (west, south, (1.0 - across) * down),
            (east, south, across * down),
        ]
    }

    /// What a place on the kept part has its value from, without the samples outside that part.
    fn of_kept(&self, place: (f64, f64)) -> Option<Shares> {
        let mut round = self.round(place);
        if self.kept.inside(place) <= self.reach {
            for (x, z, share) in &mut round {
                if *share > 0.0 && !self.kept.is_kept(self.place(*x, *z)) {
                    *share = 0.0;
                }
            }
        }
        let total: f64 = round.iter().map(|(_, _, share)| share).sum();
        let one = |at| [(at, 1.0), (at, 0.0), (at, 0.0), (at, 0.0)];
        if total <= 0.0 {
            return self.nearest_kept(place).map(one);
        }
        if matches!(self.holds, Holds::Kinds) {
            // Nothing is between two kinds of ground.
            let most = round
                .into_iter()
                .reduce(|most, next| if next.2 > most.2 { next } else { most })?;
            return Some(one(self.at(most.0, most.1)));
        }
        Some(round.map(|(x, z, share)| (self.at(x, z), share / total)))
    }

    /// The nearest sample on the kept part, looked for in squares round a place. A slice can be
    /// narrower than a pixel near the middle. `nearestKept` in `sculptedEdits.ts` does the
    /// same.
    fn nearest_kept(&self, place: (f64, f64)) -> Option<usize> {
        let (west, _, across) = self.x.round(place.0);
        let (north, _, down) = self.z.round(place.1);
        let (x, z) = (west + across.round(), north + down.round());
        for reach in 1..=self.x.last.max(self.z.last) as i32 {
            let mut nearest: Option<(f64, usize)> = None;
            for down in -reach..=reach {
                let is_end = down.abs() == reach;
                let step = if is_end { 1 } else { 2 * reach as usize };
                for across in (-reach..=reach).step_by(step) {
                    let (x, z) = (x + f64::from(across), z + f64::from(down));
                    let is_there =
                        (0.0..=self.x.last).contains(&x) && (0.0..=self.z.last).contains(&z);
                    let sample = self.place(x, z);
                    if !is_there || !self.kept.is_kept(sample) {
                        continue;
                    }
                    let (dx, dz) = (sample.0 - place.0, sample.1 - place.1);
                    let far = dx * dx + dz * dz;
                    if nearest.is_none_or(|(least, _)| far < least) {
                        nearest = Some((far, self.at(x, z)));
                    }
                }
            }
            if let Some((_, at)) = nearest {
                return Some(at);
            }
        }
        None
    }

    /// Works out one row, from the picture as it was in all that is read.
    fn row<T: Sample>(&self, before: &[T], z: u32, blend: f64, line: &mut [T], channels: usize) {
        let kept = self.kept;
        let value = |shares: &Shares, channel: usize| -> f64 {
            shares
                .iter()
                .map(|&(at, share)| before[at * channels + channel].to() * share)
                .sum()
        };
        for (x, pixel) in line.chunks_exact_mut(channels).enumerate() {
            let place = self.place(x as f64, f64::from(z));
            let number = kept.number(place);
            if blend > 0.0 {
                let mut sums = [0.0; MOST_CHANNELS];
                let mut total = 0.0;
                // Adds what is so many parts from the kept one, and answers whether it has a
                // share.
                let mut add = |more: usize| {
                    let from = kept.copy(place, (number + more) % kept.parts);
                    let share = share_of(kept.inside(from), blend);
                    if share > 0.0 && kept.is_on_map(from) {
                        let round = self.round(from).map(|(x, z, s)| (self.at(x, z), s));
                        for (channel, sum) in sums[..channels].iter_mut().enumerate() {
                            *sum += share * value(&round, channel);
                        }
                        total += share;
                    }
                    share > 0.0
                };
                // Each way from the kept part, a place is further from it than the one before.
                let _ = (0..=kept.parts / 2).all(&mut add);
                let _ = (1..kept.parts.div_ceil(2)).all(|more| add(kept.parts - more));
                if total > 0.0 {
                    for (out, sum) in pixel.iter_mut().zip(sums) {
                        *out = T::from(sum / total);
                    }
                    continue;
                }
            }
            if number == 0 {
                continue;
            }
            let source = kept.copy(place, number);
            if !kept.is_on_map(source) {
                continue;
            }
            let Some(shares) = self.of_kept(source) else {
                continue;
            };
            for (channel, out) in pixel.iter_mut().enumerate() {
                *out = T::from(value(&shares, channel));
            }
        }
    }
}

/// Makes a picture symmetric in place. `blend` is in elmos.
///
/// # Errors
///
/// Stops when the run is cancelled.
pub(super) fn samples<T: Sample>(
    data: &mut [T],
    (w, h, channels): (u32, u32, usize),
    kept: &Kept,
    holds: Holds,
    blend: f64,
    cancel: &AtomicBool,
) -> Result<(), String> {
    let blend = match holds {
        Holds::Heights if w > 1 && h > 1 => blend,
        _ => 0.0,
    };
    let (x, z) = (
        Axis::new(w, kept.size.0, holds),
        Axis::new(h, kept.size.1, holds),
    );
    let picture = Picture {
        kept,
        holds,
        reach: (x.step * x.step + z.step * z.step).sqrt(),
        x,
        z,
        width: w as usize,
    };
    let as_it_was = (blend > 0.0).then(|| data.to_vec());
    let stride = w as usize * channels;
    let cores = thread::available_parallelism().map_or(1, usize::from);
    for from in (0..h).step_by(BAND as usize) {
        if cancel.load(Ordering::Relaxed) {
            return Err(CANCELLED.to_string());
        }
        let rows = BAND.min(h - from) as usize;
        let here = from as usize * stride..(from as usize + rows) * stride;
        // The rows are worked out beside the picture, which all cores read meanwhile.
        let mut strip = data[here.clone()].to_vec();
        let before = as_it_was.as_deref().unwrap_or(data);
        let share = rows.div_ceil(cores);
        let picture = &picture;
        thread::scope(|scope| {
            for (n, band) in strip.chunks_mut(share * stride).enumerate() {
                scope.spawn(move || {
                    for (row, line) in band.chunks_exact_mut(stride).enumerate() {
                        let z = from + (n * share + row) as u32;
                        picture.row(before, z, blend, line, channels);
                    }
                });
            }
        });
        data[here].copy_from_slice(&strip);
    }
    Ok(())
}

#[cfg(test)]
mod tests;
