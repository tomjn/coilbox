//! The ramps and paths of a map (issues #7356 and #7357), worked out from their numbers over
//! the tiles, the patches and the strokes.
//!
//! `src/mapconv/landforms.ts` answers the same words for the 3D view, and
//! `shared/landforms.json` tests both. So this uses only `+ - * /`, `sqrt` and `floor`,
//! which give both languages the same numbers.

use serde::{Deserialize, Serialize};

use crate::splat::{hash, smooth};
use crate::Cancel;

pub(crate) mod materials;

/// Where the values of a map lie that ramps and paths have a share in.
#[derive(Clone, Copy)]
struct Lattice {
    /// The elmos between two of them.
    step: f64,
    /// The elmos from the edge of the map to the first.
    first: f64,
    /// How far past the share of a landform its flat middle counts for a value, in elmos.
    margin: f64,
    /// Whether a path that leaves the ground as it is has a part in them.
    all: bool,
}

impl Lattice {
    /// Where a value is, in elmos.
    fn at(self, n: usize) -> f64 {
        n as f64 * self.step + self.first
    }
}

/// The height samples.
const HEIGHTS: Lattice = Lattice {
    step: 8.0,
    first: 0.0,
    margin: 0.0,
    all: false,
};

/// The longest piece of a path, in elmos.
const PIECE: f64 = 16.0;

/// A point of a path closer than this to the one before is left out, in elmos.
const LEAST_APART: f64 = 1.0;

/// The second noise of a rough edge has another seed than the first.
const NEXT_SEED: f64 = 7919.0;

/// The most pieces that all paths together are cut into, which holds 16,000,000 elmos of
/// path and about 100 MB of memory.
const MOST_PIECES: f64 = 1_000_000.0;

/// The most samples that all ramps and paths together look at, a sample under several
/// counted for each. In a release build 6,100,000,000 took 20 seconds on an Apple M series
/// laptop, so this is about a minute.
const MOST_LOOKS: u64 = 20_000_000_000;

/// A place that a ramp goes from or to, with its height in elmos above the water.
#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
pub struct End {
    x: f64,
    z: f64,
    height: f64,
}

/// A place that a path goes through. A `width` is in place of the path's own there.
#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
pub struct Point {
    x: f64,
    z: f64,
    height: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    width: Option<f64>,
}

/// What a path does to the ground.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Change,
    Level,
    Follow,
    None,
}

/// How far the edge of a path moves in and out, and how long its bends are.
#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
pub struct Rough {
    strength: f64,
    size: f64,
    seed: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Shape {
    #[serde(rename_all = "camelCase")]
    Ramp {
        from: End,
        to: End,
        run_in: f64,
        run_out: f64,
        /// How far the sides go down to the ground, or up to it, for each elmo past the middle.
        /// With it they are flat walls as steep all along, and `side` does nothing.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        bank: Option<f64>,
    },
    Path {
        curved: bool,
        mode: Mode,
        points: Vec<Point>,
        amount: f64,
        height: f64,
        rough: Rough,
    },
}

/// A ramp or a path, as `coilbox-map.json` has it.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Landform {
    /// Absent for one from before they had names.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    name: Option<String>,
    /// The same on a landform and the copies that a symmetry made of it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    group: Option<String>,
    /// Of the flat middle, from side to side.
    width: f64,
    /// How far past the middle, on each side, it takes to reach the ground.
    side: f64,
    /// Whether it is a mirrored copy, whose rough edges are mirrored too.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    flip: bool,
    /// The id of the material of the flat middle. No height depends on it.
    #[serde(default, skip_serializing)]
    material: Option<String>,
    /// That of the sides.
    #[serde(default, rename = "sideMaterial", skip_serializing)]
    side_material: Option<String>,
    #[serde(flatten)]
    shape: Shape,
}

/// Refuses numbers that cannot be used, and names the ramp or path.
pub(crate) fn check(landforms: &[Landform]) -> Result<(), String> {
    for (n, landform) in landforms.iter().enumerate() {
        if !landform.is_usable() {
            return Err(format!(
                "{} has a place or a size that cannot be used.",
                landform.name(n)
            ));
        }
    }
    Ok(())
}

impl Landform {
    /// Its name in the file, or its place in the list, from 1, where it has none.
    fn name(&self, n: usize) -> String {
        if let Some(name) = &self.name {
            return name.clone();
        }
        let kind = match self.shape {
            Shape::Ramp { .. } => "Ramp",
            Shape::Path { .. } => "Path",
        };
        format!("{kind} {}", n + 1)
    }

    /// Whether it is a path that leaves the ground, which has no part in the heights.
    pub(crate) fn leaves_ground(&self) -> bool {
        matches!(
            self.shape,
            Shape::Path {
                mode: Mode::None,
                ..
            }
        )
    }

    /// The ids of its material and of that of its sides.
    pub(crate) fn made_of(&self) -> [Option<&str>; 2] {
        [self.material.as_deref(), self.side_material.as_deref()]
    }

    fn is_usable(&self) -> bool {
        let finite = |numbers: &[f64]| numbers.iter().all(|n| n.is_finite());
        let above = |n: f64| n.is_finite() && n > 0.0;
        let from_0 = |n: f64| n.is_finite() && n >= 0.0;
        let shape = match &self.shape {
            Shape::Ramp {
                from,
                to,
                run_in,
                run_out,
                bank,
            } => {
                finite(&[from.x, from.z, from.height, to.x, to.z, to.height])
                    && from_0(*run_in)
                    && from_0(*run_out)
                    && bank.is_none_or(above)
            }
            Shape::Path {
                points,
                amount,
                height,
                rough,
                ..
            } => {
                points.iter().all(|point| {
                    finite(&[point.x, point.z, point.height]) && point.width.is_none_or(above)
                }) && finite(&[*amount, *height, rough.seed])
                    && from_0(rough.strength)
                    && above(rough.size)
            }
        };
        shape && above(self.width) && from_0(self.side)
    }
}

/// How far past its middle the sides of a ramp can reach.
fn ramp_side(from: &End, to: &End, side: f64, bank: Option<f64>) -> f64 {
    bank.map_or(side, |bank| (to.height - from.height).abs() / bank)
}

/// The share that is left `d` past the middle, where it takes `w` to reach the ground.
fn fall(d: f64, w: f64) -> f64 {
    if d <= 0.0 {
        1.0
    } else if w <= 0.0 || d >= w {
        0.0
    } else {
        1.0 - smooth(d / w)
    }
}

/// `n` as the 32 bits that `Math.imul` takes it as.
fn bits(n: f64) -> u32 {
    n.rem_euclid(4_294_967_296.0) as u32
}

/// The value of `splat.rs` at a place, without its period.
fn value(x: f64, y: f64, seed: f64) -> f64 {
    let (x0, y0) = (x.floor(), y.floor());
    let (fx, fy) = (smooth(x - x0), smooth(y - y0));
    let at = |i: f64, j: f64| {
        let (x, y) = (bits(x0 + i), bits(y0 + j));
        f64::from(hash(x.into(), y.into(), bits(seed))) / f64::from(u32::MAX)
    };
    let top = at(0.0, 0.0) + (at(1.0, 0.0) - at(0.0, 0.0)) * fx;
    let bottom = at(0.0, 1.0) + (at(1.0, 1.0) - at(0.0, 1.0)) * fx;
    top + (bottom - top) * fy
}

/// How far the edge of a path moves, from -1 to 1, `s` along it and `a` beside it.
fn edge_noise(s: f64, a: f64, Rough { size, seed, .. }: Rough) -> f64 {
    let n = |x: f64, y: f64, seed: f64| 2.0 * value(x, y, seed) - 1.0;
    let first = n(s / size, a / size, seed);
    let second = n(2.0 * s / size, 2.0 * a / size, seed + NEXT_SEED);
    (first + 0.5 * second) / 1.5
}

type Place = (f64, f64);

/// How far apart two places are, in elmos.
fn distance(a: Place, b: Place) -> f64 {
    let (x, z) = (b.0 - a.0, b.1 - a.1);
    (x * x + z * z).sqrt()
}

/// The place `k` of the way from `b` to `c` on the centripetal Catmull-Rom curve through
/// all four.
fn on_curve([a, b, c, d]: [Place; 4], k: f64) -> Place {
    let t1 = distance(a, b).sqrt();
    let t2 = t1 + distance(b, c).sqrt();
    let t3 = t2 + distance(c, d).sqrt();
    let t = t1 + (t2 - t1) * k;
    let mix = |a: Place, b: Place, ta: f64, tb: f64| {
        let one = |a: f64, b: f64| ((tb - t) * a + (t - ta) * b) / (tb - ta);
        (one(a.0, b.0), one(a.1, b.1))
    };
    let a1 = mix(a, b, 0.0, t1);
    let a2 = mix(b, c, t1, t2);
    let a3 = mix(c, d, t2, t3);
    mix(mix(a1, a2, 0.0, t2), mix(a2, a3, t1, t3), t1, t2)
}

/// A piece of a path.
struct Piece {
    from: Place,
    to: Place,
    length: f64,
    /// How far along the path it starts.
    start: f64,
    /// The span between two points that it is part of.
    span: usize,
}

/// What is along the path between two of its points.
struct Span {
    start: f64,
    length: f64,
    half: [f64; 2],
    height: [f64; 2],
}

/// The points of a path, without those that are too close to the one before.
fn apart(points: &[Point]) -> Vec<Point> {
    let mut kept: Vec<Point> = Vec::new();
    for &point in points {
        let far = kept
            .last()
            .is_none_or(|last| distance((last.x, last.z), (point.x, point.z)) >= LEAST_APART);
        if far {
            kept.push(point);
        }
    }
    kept
}

/// How many pieces the span between two points is cut into.
fn pieces_between(a: &Point, b: &Point) -> f64 {
    (distance((a.x, a.z), (b.x, b.z)) / PIECE).ceil()
}

/// The pieces of a path through `points`, which are [`apart`], and what is between them.
fn cut(points: &[Point], width: f64, curved: bool) -> (Vec<Piece>, Vec<Span>) {
    let (mut pieces, mut spans) = (Vec::new(), Vec::new());
    let place = |n: usize| (points[n].x, points[n].z);
    // The place before the first point and after the last is the next one turned round.
    let past = |end: Place, next: Place| (2.0 * end.0 - next.0, 2.0 * end.1 - next.1);
    let mut start = 0.0;
    for n in 0..points.len().saturating_sub(1) {
        let (from, to) = (place(n), place(n + 1));
        let before = if n > 0 { place(n - 1) } else { past(from, to) };
        let after = if n + 2 < points.len() {
            place(n + 2)
        } else {
            past(to, from)
        };
        let count = pieces_between(&points[n], &points[n + 1]) as u32;
        let first = start;
        let mut last = from;
        for k in 1..=count {
            let share = f64::from(k) / f64::from(count);
            let next = if k == count {
                to
            } else if curved {
                on_curve([before, from, to, after], share)
            } else {
                (
                    from.0 + (to.0 - from.0) * share,
                    from.1 + (to.1 - from.1) * share,
                )
            };
            let length = distance(last, next);
            pieces.push(Piece {
                from: last,
                to: next,
                length,
                start,
                span: n,
            });
            start += length;
            last = next;
        }
        let half = |point: &Point| point.width.unwrap_or(width) / 2.0;
        spans.push(Span {
            start: first,
            length: start - first,
            half: [half(&points[n]), half(&points[n + 1])],
            height: [points[n].height, points[n + 1].height],
        });
    }
    (pieces, spans)
}

/// Some of the samples of a map: the columns from `x0` to before `x1`, and the rows alike.
#[derive(Debug, Clone, Copy)]
struct Rect {
    x0: usize,
    z0: usize,
    x1: usize,
    z1: usize,
}

impl Rect {
    /// The samples of `within` that lie in the box from `low` to `high`, in elmos.
    fn of(low: Place, high: Place, within: Rect, lattice: Lattice) -> Option<Rect> {
        let on = |at: f64| (at - lattice.first) / lattice.step;
        let first = |at: f64, least: usize| (on(at).ceil().max(0.0) as usize).max(least);
        let end = |at: f64, most: usize| ((on(at).floor() + 1.0).max(0.0) as usize).min(most);
        let rect = Rect {
            x0: first(low.0, within.x0),
            z0: first(low.1, within.z0),
            x1: end(high.0, within.x1),
            z1: end(high.1, within.z1),
        };
        (rect.x0 < rect.x1 && rect.z0 < rect.z1).then_some(rect)
    }

    fn join(self, other: Rect) -> Rect {
        Rect {
            x0: self.x0.min(other.x0),
            z0: self.z0.min(other.z0),
            x1: self.x1.max(other.x1),
            z1: self.z1.max(other.z1),
        }
    }

    /// The samples that are in both.
    fn meet(self, other: Rect) -> Option<Rect> {
        let rect = Rect {
            x0: self.x0.max(other.x0),
            z0: self.z0.max(other.z0),
            x1: self.x1.min(other.x1),
            z1: self.z1.min(other.z1),
        };
        (rect.x0 < rect.x1 && rect.z0 < rect.z1).then_some(rect)
    }

    fn len(&self) -> usize {
        (self.x1 - self.x0) * (self.z1 - self.z0)
    }

    /// Where the sample is in a list of those of the rect, row by row.
    fn index(&self, x: usize, z: usize) -> usize {
        (z - self.z0) * (self.x1 - self.x0) + x - self.x0
    }

    /// Each sample, with where it is in such a list.
    fn samples(self) -> impl Iterator<Item = (usize, (usize, usize))> {
        (self.z0..self.z1)
            .flat_map(move |z| (self.x0..self.x1).map(move |x| (x, z)))
            .enumerate()
    }
}

/// A landform that reaches the map.
struct Laid<'a> {
    landform: &'a Landform,
    rect: Rect,
    /// Those of a path.
    pieces: Vec<Piece>,
    spans: Vec<Span>,
}

/// What a landform has at a sample.
struct Found {
    share: f64,
    target: Target,
    /// How far inside the flat middle the sample is, in elmos.
    inside: f64,
}

/// The height that a landform wants at a sample.
#[derive(Clone, Copy)]
enum Target {
    /// So much over the ground.
    Over(f64),
    At(f64),
    /// No lower than the first and no higher than the second.
    Within(f64, f64),
}

impl Found {
    /// The share that it has in ground of a height, and the height that it wants there.
    fn on(&self, ground: f64) -> (f64, f64) {
        match self.target {
            Target::Over(amount) => (self.share, ground + amount),
            Target::At(height) => (self.share, height),
            Target::Within(low, high) => {
                let height = high.min(low.max(ground));
                (if height == ground { 0.0 } else { 1.0 }, height)
            }
        }
    }
}

/// A turn smaller than this, as a share of the lengths of its two pieces, is none. The
/// pieces of a straight path are apart by rounding only, which is about 1e-14.
const STRAIGHT: f64 = 1e-9;

/// The `cross` of [`Near`] for the sample at `x, z`, nearest to the joint of piece `one` and
/// the next. The turn there says which side it is on, because a sample that is in line with
/// one of the pieces is on neither side of that one. Where the path goes straight on, the
/// sample is on the side of `one` that it lies on.
fn joint_cross(one: &Piece, two: &Piece, (x, z): Place) -> f64 {
    let along = |piece: &Piece| (piece.to.0 - piece.from.0, piece.to.1 - piece.from.1);
    let ((dx1, dz1), (dx2, dz2)) = (along(one), along(two));
    let turn = dx1 * dz2 - dz1 * dx2;
    if turn.abs() > STRAIGHT * one.length * two.length {
        -turn
    } else {
        dx1 * (z - one.from.1) - dz1 * (x - one.from.0)
    }
}

/// The nearest place of a path to a sample, of the pieces looked at so far.
#[derive(Clone, Copy)]
struct Near {
    /// How far it is, squared.
    away: f64,
    /// How far along the path.
    along: f64,
    span: usize,
    /// Below 0 for a sample on the left of the path. See [`joint_cross`].
    cross: f64,
    /// The length of the piece where the place is the very start or end of the path, and 0
    /// elsewhere.
    end: f64,
}

const NOWHERE: Near = Near {
    away: f64::INFINITY,
    along: 0.0,
    span: 0,
    cross: 0.0,
    end: 0.0,
};

/// How far from the middle of a path its share can reach.
fn path_reach(width: f64, side: f64, points: &[Point], rough: Rough) -> f64 {
    let widest = points
        .iter()
        .map(|point| point.width.unwrap_or(width))
        .fold(width, f64::max);
    widest / 2.0 + side + rough.strength
}

/// The box round the piece, `reach` wider on each side.
fn piece_box(piece: &Piece, reach: f64, within: Rect, lattice: Lattice) -> Option<Rect> {
    let (from, to) = (piece.from, piece.to);
    Rect::of(
        (from.0.min(to.0) - reach, from.1.min(to.1) - reach),
        (from.0.max(to.0) + reach, from.1.max(to.1) + reach),
        within,
        lattice,
    )
}

/// Where in the list a landform is laid: a group is as one, at the place of the first of its
/// members, also of one that does not reach the map.
fn place(landforms: &[Landform], one: &Landform, lattice: Lattice) -> Option<usize> {
    landforms.iter().position(|other| match one.group {
        Some(_) => other.group == one.group && (lattice.all || !other.leaves_ground()),
        None => std::ptr::eq(other, one),
    })
}

/// The landforms that reach the map, from the bottom to the top. Those that would take
/// minutes are refused.
fn reaching<'a>(
    landforms: &'a [Landform],
    map: Rect,
    lattice: Lattice,
    cancel: &Cancel,
) -> Result<Vec<Laid<'a>>, String> {
    let mut laid = Vec::new();
    let mut pieces_left = MOST_PIECES;
    let mut looks: u64 = 0;
    for (n, landform) in landforms.iter().enumerate() {
        cancel.check()?;
        if landform.leaves_ground() && !lattice.all {
            continue;
        }
        let too_large = || format!("{} is too large to work out.", landform.name(n));
        let mut pieces = Vec::new();
        let mut spans = Vec::new();
        let rect = match &landform.shape {
            Shape::Ramp {
                from,
                to,
                run_in,
                run_out,
                bank,
            } => {
                let length = distance((from.x, from.z), (to.x, to.z));
                if !length.is_finite() {
                    return Err(too_large());
                }
                let rect = (length > 0.0)
                    .then(|| {
                        let (ux, uz) = ((to.x - from.x) / length, (to.z - from.z) / length);
                        let margin = lattice.margin;
                        let out = landform.width / 2.0
                            + ramp_side(from, to, landform.side, *bank).max(margin);
                        let (first, last) = (-run_in.max(margin), length + run_out.max(margin));
                        let corners = [(first, -out), (last, -out), (last, out), (first, out)]
                            .map(|(s, d)| (from.x + ux * s - uz * d, from.z + uz * s + ux * d));
                        let low = corners
                            .iter()
                            .fold((f64::INFINITY, f64::INFINITY), |low, at| {
                                (low.0.min(at.0), low.1.min(at.1))
                            });
                        let high = corners
                            .iter()
                            .fold((f64::NEG_INFINITY, f64::NEG_INFINITY), |high, at| {
                                (high.0.max(at.0), high.1.max(at.1))
                            });
                        Rect::of(low, high, map, lattice)
                    })
                    .flatten();
                looks = looks.saturating_add(rect.map_or(0, |rect| rect.len() as u64));
                rect
            }
            Shape::Path {
                curved,
                points,
                rough,
                ..
            } => {
                let points = apart(points);
                // Before any piece is made, because there can be too many to hold.
                pieces_left -= points
                    .windows(2)
                    .map(|pair| pieces_between(&pair[0], &pair[1]))
                    .sum::<f64>();
                // Not a number when two points are too far apart to measure.
                if pieces_left.is_nan() || pieces_left < 0.0 {
                    return Err(too_large());
                }
                (pieces, spans) = cut(&points, landform.width, *curved);
                let reach = path_reach(landform.width, landform.side, &points, *rough);
                let reach = reach + lattice.margin;
                let mut all: Option<Rect> = None;
                for piece in &pieces {
                    let Some(part) = piece_box(piece, reach, map, lattice) else {
                        continue;
                    };
                    looks = looks.saturating_add(part.len() as u64);
                    all = Some(all.map_or(part, |all| all.join(part)));
                }
                all
            }
        };
        if looks > MOST_LOOKS {
            return Err(too_large());
        }
        if let Some(rect) = rect {
            laid.push(Laid {
                landform,
                rect,
                pieces,
                spans,
            });
        }
    }
    Ok(laid)
}

impl Laid<'_> {
    /// Calls `visit` with each sample of `rect` that the landform has a share in, or that is
    /// no further from its flat middle than the margin of the lattice. `pieces` are the
    /// numbers of those of a path that reach the rect, from its start.
    fn cover(
        &self,
        rect: Rect,
        pieces: impl Iterator<Item = usize>,
        lattice: Lattice,
        cancel: &Cancel,
        mut visit: impl FnMut((usize, usize), Found),
    ) -> Result<(), String> {
        let counts = |share: f64, inside: f64| share > 0.0 || inside > -lattice.margin;
        let Landform {
            width,
            side,
            flip,
            ref shape,
            ..
        } = *self.landform;
        match shape {
            Shape::Ramp {
                from,
                to,
                run_in,
                run_out,
                bank,
            } => {
                let length = distance((from.x, from.z), (to.x, to.z));
                let (ux, uz) = ((to.x - from.x) / length, (to.z - from.z) / length);
                let rise = to.height - from.height;
                let lower = from.height.min(to.height);
                let reach = ramp_side(from, to, side, *bank);
                for (_, (x, z)) in rect.samples() {
                    let (px, pz) = (lattice.at(x) - from.x, lattice.at(z) - from.z);
                    let s = px * ux + pz * uz;
                    let d = (px * uz - pz * ux).abs();
                    let inside = (width / 2.0 - d).min(s).min(length - s);
                    let height = from.height + rise * s.clamp(0.0, length) / length;
                    let past = d - width / 2.0;
                    if let Some(bank) = bank {
                        if past > 0.0 && s >= 0.0 && s <= length {
                            let drop = past * bank;
                            // On ground as low as the lower end.
                            let share = if height - drop > lower { 1.0 } else { 0.0 };
                            if past <= reach || inside > -lattice.margin {
                                let target = Target::Within(height - drop, height + drop);
                                let found = Found {
                                    share,
                                    target,
                                    inside,
                                };
                                visit((x, z), found);
                            }
                            continue;
                        }
                    }
                    let ends = if s < 0.0 {
                        fall(-s, *run_in)
                    } else {
                        fall(s - length, *run_out)
                    };
                    let share = fall(past, if bank.is_some() { 0.0 } else { side }) * ends;
                    if counts(share, inside) {
                        let target = Target::At(height);
                        let found = Found {
                            share,
                            target,
                            inside,
                        };
                        visit((x, z), found);
                    }
                }
            }
            Shape::Path {
                mode,
                points,
                amount,
                height,
                rough,
                ..
            } => {
                let reach = path_reach(width, side, points, *rough) + lattice.margin;
                let near = self.nearest(rect, pieces, reach, lattice, cancel)?;
                for (at, sample) in rect.samples() {
                    let near = near[at];
                    if near.away == f64::INFINITY {
                        continue;
                    }
                    let d = near.away.sqrt();
                    let span = &self.spans[near.span];
                    let part = (near.along - span.start) / span.length;
                    let between = |[a, b]: [f64; 2]| a + (b - a) * part;
                    let edge = if rough.strength > 0.0 {
                        // Round an end it goes evenly from one side to the other.
                        let a = if near.end > 0.0 {
                            near.cross / near.end
                        } else if near.cross < 0.0 {
                            -d
                        } else {
                            d
                        };
                        let a = if flip { -a } else { a };
                        rough.strength * edge_noise(near.along, a, *rough)
                    } else {
                        0.0
                    };
                    let past = d + edge - between(span.half);
                    let (share, inside) = (fall(past, side), -past);
                    if counts(share, inside) {
                        let target = match mode {
                            Mode::Change => Target::Over(*amount),
                            Mode::Level => Target::At(*height),
                            Mode::Follow => Target::At(between(span.height)),
                            Mode::None => Target::Over(0.0),
                        };
                        let found = Found {
                            share,
                            target,
                            inside,
                        };
                        visit(sample, found);
                    }
                }
            }
        }
        Ok(())
    }

    /// The nearest place on these pieces of the path to each sample of the rect. It goes by
    /// pieces and not by samples, because a long path has over a thousand and each is near
    /// only a few.
    fn nearest(
        &self,
        rect: Rect,
        pieces: impl Iterator<Item = usize>,
        reach: f64,
        lattice: Lattice,
        cancel: &Cancel,
    ) -> Result<Vec<Near>, String> {
        let mut near = vec![NOWHERE; rect.len()];
        for n in pieces {
            let piece = &self.pieces[n];
            cancel.check()?;
            let Some(part) = piece_box(piece, reach, rect, lattice) else {
                continue;
            };
            let (from, to, length) = (piece.from, piece.to, piece.length);
            let (dx, dz) = (to.0 - from.0, to.1 - from.1);
            let squared = dx * dx + dz * dz;
            let last = n + 1 == self.pieces.len();
            let before = n.checked_sub(1).map(|n| &self.pieces[n]);
            let after = self.pieces.get(n + 1);
            for z in part.z0..part.z1 {
                for x in part.x0..part.x1 {
                    let place = (lattice.at(x), lattice.at(z));
                    let (px, pz) = (place.0 - from.0, place.1 - from.1);
                    let t = if squared > 0.0 {
                        ((px * dx + pz * dz) / squared).clamp(0.0, 1.0)
                    } else {
                        0.0
                    };
                    let (ox, oz) = (px - dx * t, pz - dz * t);
                    let away = ox * ox + oz * oz;
                    let held = &mut near[rect.index(x, z)];
                    // Where two are as near, the first stays.
                    if away < held.away {
                        let at_end = (n == 0 && t == 0.0) || (last && t == 1.0);
                        let joint = if t == 0.0 {
                            before.map(|before| (before, piece))
                        } else if t == 1.0 {
                            after.map(|after| (piece, after))
                        } else {
                            None
                        };
                        *held = Near {
                            away,
                            along: piece.start + length * t,
                            span: piece.span,
                            cross: joint.map_or(dx * pz - dz * px, |(one, two)| {
                                joint_cross(one, two, place)
                            }),
                            end: if at_end { length } else { 0.0 },
                        };
                    }
                }
            }
        }
        Ok(near)
    }
}

/// Lays the landforms on `words`, those of a map with `columns` by `rows` samples on
/// `range`, the first at the bottom. They are held to that range.
///
/// # Errors
///
/// Names a ramp or path that cannot be used or is too large, and stops when the run is
/// cancelled.
pub(crate) fn lay(
    landforms: &[Landform],
    words: &mut [u16],
    (columns, rows): (usize, usize),
    (low, high): (f64, f64),
    cancel: &Cancel,
) -> Result<(), String> {
    check(landforms)?;
    if high <= low {
        return Ok(());
    }
    let map = Rect {
        x0: 0,
        z0: 0,
        x1: columns,
        z1: rows,
    };
    let mut laid = reaching(landforms, map, HEIGHTS, cancel)?;
    laid.sort_by_cached_key(|one| place(landforms, one.landform, HEIGHTS));
    if laid.is_empty() {
        return Ok(());
    }
    // The ground so far in elmos, not rounded between landforms. NaN where it has its word.
    let mut ground = vec![f64::NAN; words.len()];
    let so_far = |ground: &[f64], words: &[u16], at: usize| {
        if ground[at].is_nan() {
            low + f64::from(words[at]) / 65535.0 * (high - low)
        } else {
            ground[at]
        }
    };
    let mut done = vec![false; laid.len()];
    for first in 0..laid.len() {
        if done[first] {
            continue;
        }
        cancel.check()?;
        let group = laid[first].landform.group.as_deref();
        let members: Vec<usize> = (first..laid.len())
            .filter(|&n| {
                n == first || (group.is_some() && laid[n].landform.group.as_deref() == group)
            })
            .collect();
        for &member in &members {
            done[member] = true;
        }
        if let [only] = members[..] {
            let one = &laid[only];
            let pieces = 0..one.pieces.len();
            one.cover(one.rect, pieces, HEIGHTS, cancel, |(x, z), found| {
                let at = z * columns + x;
                let g = so_far(&ground, words, at);
                let (share, target) = found.on(g);
                ground[at] = g + (target - g) * share;
            })?;
            continue;
        }
        let rect = members
            .iter()
            .fold(laid[first].rect, |all, &n| all.join(laid[n].rect));
        // The largest share of each sample, and the targets put together by their shares.
        let mut together = vec![(0.0_f64, 0.0_f64, 0.0_f64); rect.len()];
        for &member in &members {
            let one = &laid[member];
            let pieces = 0..one.pieces.len();
            one.cover(one.rect, pieces, HEIGHTS, cancel, |(x, z), found| {
                let g = so_far(&ground, words, z * columns + x);
                let (most, sum, total) = &mut together[rect.index(x, z)];
                let (share, target) = found.on(g);
                *most = most.max(share);
                *sum += share * target;
                *total += share;
            })?;
        }
        for (held, (x, z)) in rect.samples() {
            let (most, sum, total) = together[held];
            if total > 0.0 {
                let at = z * columns + x;
                let g = so_far(&ground, words, at);
                ground[at] = g + (sum / total - g) * most;
            }
        }
    }
    for (word, height) in words.iter_mut().zip(ground) {
        if !height.is_nan() {
            let height = high.min(low.max(height));
            *word = ((height - low) / (high - low) * 65535.0 + 0.5).floor() as u16;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests;
