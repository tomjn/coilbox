//! The plates that floors, solid and the bottom of drops are made of: ground cut again and again
//! by lines at 0, 45, 90 and 135 degrees, as `makePlates` of `scripts/indoor-kit/field.mjs` does.
//!
//! Each region of the map is cut by itself, so a map that is made larger to the south or the east
//! keeps its plates.

use super::Place;

/// The side of a region, in elmos.
const REGION: f64 = 2048.0;

/// How many tints there are. With few, many squares of the ground are the same, and the map file
/// has each of those once.
const TINTS: f64 = 4.0;

/// Lines lie on a grid of this many elmos, or a plate's edge would make each square that it
/// crosses another. `mapcompile` compares squares of 32.
const GRID: f64 = 32.0;

/// How one kind of ground is cut.
pub(super) struct Cut {
    /// Tells the plates of one kind from those of another.
    pub salt: u32,
    /// A plate larger than this is cut again, in square elmos. The least is about a third of it.
    pub largest: f64,
    /// The least that a plate is wide, about.
    pub thinnest: f64,
    /// How many of the lines are slanted, from 0 to 1.
    pub slanted: f64,
}

/// The plate at a place.
pub(super) struct Plate {
    /// From 0 to 1.
    pub tint: f64,
    /// How high it lies over the others, in steps.
    pub step: f64,
    /// How far the place is from its side.
    pub edge: f64,
}

/// How high plates lie. Half of them are level.
const STEPS: [f64; 6] = [0.0, 0.0, 0.0, 0.8, 1.6, -0.8];

enum Node {
    /// The tint of a plate and how high it lies.
    Plate(f64, f64),
    /// `x * a + z * b = c`, and the nodes on the sides where it is less and where it is more.
    Line {
        line: [f64; 3],
        less: usize,
        more: usize,
    },
}

/// Numbers from 0 up to 1 (mulberry32).
struct Random(u32);

impl Random {
    fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b_79f5);
        let mut t = (self.0 ^ (self.0 >> 15)).wrapping_mul(1 | self.0);
        t = t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t)) ^ t;
        f64::from(t ^ (t >> 14)) / 4_294_967_296.0
    }
}

/// The part of a polygon where `x * a + z * b` is less than `c`.
fn clipped(polygon: &[Place], [a, b, c]: [f64; 3]) -> Vec<Place> {
    let over = |(x, z): Place| a * x + b * z - c;
    let mut out = Vec::with_capacity(polygon.len() + 1);
    for (n, &from) in polygon.iter().enumerate() {
        let to = polygon[(n + 1) % polygon.len()];
        let (start, end) = (over(from), over(to));
        if start <= 0.0 {
            out.push(from);
        }
        if start * end < 0.0 {
            let t = start / (start - end);
            out.push((from.0 + (to.0 - from.0) * t, from.1 + (to.1 - from.1) * t));
        }
    }
    out
}

fn area(polygon: &[Place]) -> f64 {
    let next = polygon.iter().cycle().skip(1);
    let sides = polygon.iter().zip(next);
    sides.map(|(a, b)| a.0 * b.1 - b.0 * a.1).sum::<f64>().abs() / 2.0
}

/// About how wide a polygon is: its area for its length.
fn width(polygon: &[Place]) -> f64 {
    let pairs = polygon
        .iter()
        .flat_map(|a| polygon.iter().map(move |b| (a, b)));
    let long = pairs.map(|(a, b)| (a.0 - b.0).hypot(a.1 - b.1));
    area(polygon) / long.fold(1.0, f64::max)
}

/// The tree of lines of one region.
struct Region {
    nodes: Vec<Node>,
    random: Random,
}

impl Region {
    fn new(cut: &Cut, seed: u32, (column, row): (u32, u32)) -> Self {
        let seed = seed
            .wrapping_add(cut.salt)
            .wrapping_add(column.wrapping_mul(0x9e37_79b1))
            .wrapping_add(row.wrapping_mul(0x85eb_ca77));
        let mut region = Self {
            nodes: Vec::new(),
            random: Random(seed),
        };
        let whole = [(0.0, 0.0), (REGION, 0.0), (REGION, REGION), (0.0, REGION)];
        region.add(cut, &whole, 0);
        region
    }

    /// Adds a polygon, cut into its plates, and answers its number.
    fn add(&mut self, cut: &Cut, polygon: &[Place], depth: u32) -> usize {
        let at = self.nodes.len();
        let small = cut.largest * (0.35 + 0.65 * self.random.next());
        let line = if depth > 14 || area(polygon) < small {
            None
        } else {
            (0..8).find_map(|_| self.line(cut, polygon))
        };
        let tint = ((self.random.next() * TINTS).floor() + 0.5) / TINTS;
        let step = STEPS[(self.random.next() * STEPS.len() as f64) as usize];
        self.nodes.push(Node::Plate(tint, step));
        if let Some((line, less, more)) = line {
            let less = self.add(cut, &less, depth + 1);
            let more = self.add(cut, &more, depth + 1);
            self.nodes[at] = Node::Line { line, less, more };
        }
        at
    }

    /// A line through a polygon and what is on its two sides, or `None` where one is too thin.
    fn line(&mut self, cut: &Cut, polygon: &[Place]) -> Option<([f64; 3], Vec<Place>, Vec<Place>)> {
        let kind = self.random.next();
        let (a, b) = match () {
            () if kind < cut.slanted / 2.0 => (1.0, 1.0),
            () if kind < cut.slanted => (-1.0, 1.0),
            () if kind < (1.0 + cut.slanted) / 2.0 => (1.0, 0.0),
            () => (0.0, 1.0),
        };
        let ways = polygon.iter().map(|(x, z)| a * x + b * z);
        let (low, high) = ways.fold((f64::MAX, f64::MIN), |(low, high), at| {
            (low.min(at), high.max(at))
        });
        let at = low + (high - low) * (0.3 + 0.4 * self.random.next());
        let c = (at / GRID).round() * GRID;
        let less = clipped(polygon, [a, b, c]);
        let more = clipped(polygon, [-a, -b, -c]);
        let fits = |part: &[Place]| part.len() > 2 && width(part) >= cut.thinnest;
        (fits(&less) && fits(&more)).then_some(([a, b, c], less, more))
    }

    fn at(&self, (x, z): Place) -> Plate {
        // The side of the region is a seam like any other.
        let mut edge = x.min(REGION - x).min(z).min(REGION - z);
        let mut at = 0;
        loop {
            match &self.nodes[at] {
                &Node::Plate(tint, step) => return Plate { tint, step, edge },
                Node::Line {
                    line: [a, b, c],
                    less,
                    more,
                } => {
                    let over = a * x + b * z - c;
                    edge = edge.min(over.abs() / a.hypot(*b));
                    at = if over < 0.0 { *less } else { *more };
                }
            }
        }
    }
}

/// The plates of one kind on a map.
pub(super) struct Plates {
    across: usize,
    regions: Vec<Region>,
}

impl Plates {
    /// For a map with a ground picture of `size`.
    pub fn new(cut: &Cut, seed: u32, size: (u32, u32)) -> Self {
        let count = |side: u32| (f64::from(side) / REGION).ceil() as u32;
        let (across, down) = (count(size.0), count(size.1));
        let regions = (0..down)
            .flat_map(|row| (0..across).map(move |column| (column, row)))
            .map(|place| Region::new(cut, seed, place))
            .collect();
        Self {
            across: across as usize,
            regions,
        }
    }

    /// The plate at a place of the map, or at the nearest that is on it.
    pub fn at(&self, (x, z): Place) -> Plate {
        let last = (self.across - 1, self.regions.len() / self.across - 1);
        let on = |at: f64, last: usize| (at / REGION).floor().clamp(0.0, last as f64);
        let (column, row) = (on(x, last.0), on(z, last.1));
        let region = &self.regions[row as usize * self.across + column as usize];
        region.at((x - column * REGION, z - row * REGION))
    }
}
