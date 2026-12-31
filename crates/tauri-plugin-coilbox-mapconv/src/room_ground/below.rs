//! What is under the drops of a map (issue #7506): a hole that the sky shows through, a haze that
//! glows by itself, lower decks deep in that haze, or the author's own ground.
//!
//! `scripts/indoor-kit/below.js` is the picture that the haze and the lower decks follow. Both are
//! only what the engine's ground can hold: a height, a colour and a glow. The glow is what makes the
//! haze look deep, because no shadow lies on it and night does not take it away.

use serde::{Deserialize, Serialize};

use super::edges::{Near, REACH};
use super::laid::{self, inside_polygon, Shape};
use super::light::{to_colour, to_light};
use super::picture::{cloud, mix, Colour};
use super::styles::Palette;
use super::{hash, smooth, Place, Rooms, DROP, LAND, SQUARE};

/// What the author chose for under the drops.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Below {
    Space,
    Haze,
    /// Haze with other decks far down in it.
    Decks,
    /// Nothing is drawn in a drop. It is only lower than the land round it.
    #[default]
    Land,
}

impl Below {
    pub(super) fn has_haze(self) -> bool {
        matches!(self, Self::Haze | Self::Decks)
    }
}

/// The side of the squares that the haze is worked out on, in elmos.
const STEP: usize = 16;

/// How far a square's openness goes by, in squares, and how often it is blurred each way.
const WIDE: usize = 9;
const TIMES: usize = 3;

/// How open the drop is at a place, from 0 beside a deck to 1 far from any. It is the share of land
/// and decks round the place and not the distance to the nearest, which has creases where two decks
/// are as far.
struct Openness {
    across: usize,
    down: usize,
    near: Vec<f64>,
}

impl Openness {
    fn new(rooms: &Rooms) -> Self {
        let each = SQUARE / STEP;
        let (across, down) = (rooms.across * each, rooms.down * each);
        let middle = |at: usize| (at * STEP + STEP / 2) as f64;
        let mut near: Vec<f64> = (0..across * down)
            .map(|n| {
                let place = (middle(n % across), middle(n / across));
                f64::from(u8::from(rooms.state_at(place) != DROP))
            })
            .collect();
        for _ in 0..TIMES {
            for row in near.chunks_mut(across) {
                blur(row);
            }
            let mut line = vec![0.0; down];
            for column in 0..across {
                for (row, own) in line.iter_mut().enumerate() {
                    *own = near[row * across + column];
                }
                blur(&mut line);
                for (row, own) in line.iter().enumerate() {
                    near[row * across + column] = *own;
                }
            }
        }
        Self { across, down, near }
    }

    fn at(&self, (x, z): Place) -> f64 {
        let on = |at: f64, count: usize| {
            let at = (at / STEP as f64 - 0.5).clamp(0.0, (count - 1) as f64);
            let low = (at as usize).min(count - 2);
            (low, at - low as f64)
        };
        let ((column, u), (row, v)) = (on(x, self.across), on(z, self.down));
        let get = |east, south| self.near[(row + south) * self.across + column + east];
        let north = get(0, 0) + (get(1, 0) - get(0, 0)) * u;
        let south = get(0, 1) + (get(1, 1) - get(0, 1)) * u;
        1.0 - smooth(0.02, 0.62, north + (south - north) * v)
    }
}

/// Makes each the mean of those round it. Beyond its ends the line goes on as it is there.
fn blur(line: &mut [f64]) {
    let last = line.len() - 1;
    let own = line.to_vec();
    let get = |at: isize| own[at.clamp(0, last as isize) as usize];
    let wide = WIDE as isize;
    let mut sum: f64 = (-wide..=wide).map(get).sum();
    for (at, out) in line.iter_mut().enumerate() {
        *out = sum / (2 * WIDE + 1) as f64;
        let at = at as isize;
        sum += get(at + wide + 1) - get(at - wide);
    }
}

/// How far down a lower deck is, as a share of the depth of the drop.
const LEVELS: [f64; 2] = [0.5, 0.7];

/// A map with less depth than this has no lower decks. Half of it is over what any unit climbs or
/// falls without harm, and looks far away.
const LEAST_DEPTH: f64 = 200.0;

/// How wide the side of a lower deck is. The engine cuts every square of its ground along the same
/// diagonal, so a steeper side has teeth beside a cut corner.
const SIDE: f64 = 72.0;

/// How many squares a lower deck is from any deck or land of the map at least.
const CLEAR: usize = 3;

/// The squares from the first to before the last, from west to east and from north to south.
#[derive(Debug, Clone, Copy)]
struct Squares {
    west: usize,
    north: usize,
    east: usize,
    south: usize,
}

impl Squares {
    /// Whether the two are less than `apart` squares from each other.
    fn meets(&self, other: &Self, apart: usize) -> bool {
        self.west < other.east + apart
            && other.west < self.east + apart
            && self.north < other.south + apart
            && other.north < self.south + apart
    }

    /// The corners, each cut by this many squares.
    fn outline(&self, cut: usize) -> Vec<Place> {
        let Self {
            west,
            north,
            east,
            south,
        } = *self;
        let corners = [
            (west, north + cut),
            (west + cut, north),
            (east - cut, north),
            (east, north + cut),
            (east, south - cut),
            (east - cut, south),
            (west + cut, south),
            (west, south - cut),
        ];
        corners
            .map(|(x, z)| ((x * SQUARE) as f64, (z * SQUARE) as f64))
            .into()
    }
}

/// How many squares that are no whole drop are north and west of each corner of the grid.
struct Taken {
    across: usize,
    down: usize,
    before: Vec<usize>,
}

impl Taken {
    fn new(rooms: &Rooms) -> Self {
        let (across, down) = (rooms.across, rooms.down);
        let mut before = vec![0; (across + 1) * (down + 1)];
        for row in 0..down {
            let mut own = 0;
            for column in 0..across {
                let four = &rooms.state[(row * across + column) * 4..][..4];
                own += usize::from(four.iter().any(|&state| state != DROP));
                before[(row + 1) * (across + 1) + column + 1] =
                    before[row * (across + 1) + column + 1] + own;
            }
        }
        Self {
            across,
            down,
            before,
        }
    }

    /// Whether a lower deck fits there.
    fn is_free(&self, at: &Squares) -> bool {
        if at.west < 1 || at.north < 1 || at.east >= self.across || at.south >= self.down {
            return false;
        }
        let (west, north) = (
            at.west.saturating_sub(CLEAR),
            at.north.saturating_sub(CLEAR),
        );
        let (east, south) = (
            (at.east + CLEAR).min(self.across),
            (at.south + CLEAR).min(self.down),
        );
        let get = |column: usize, row: usize| self.before[row * (self.across + 1) + column];
        get(east, south) + get(west, north) == get(west, south) + get(east, north)
    }
}

struct LowerDeck {
    outline: Vec<Place>,
    share: f64,
}

impl Shape for LowerDeck {
    fn is_sound(&self) -> bool {
        true
    }

    fn inside(&self, place: Place) -> f64 {
        inside_polygon(&self.outline, place)
    }

    fn bounds(&self) -> (Place, Place) {
        laid::bounds(&self.outline, SIDE)
    }
}

/// The lower decks of a map and the bridges between them.
pub(super) struct LowerDecks {
    all: Vec<LowerDeck>,
    near: laid::Near,
    across: usize,
    down: usize,
}

/// A place on a lower deck or on its side.
#[derive(Clone, Copy)]
pub(super) struct OnLower {
    /// How far inside its edge that is, and less than 0 on the side.
    pub inside: f64,
    /// How far down the deck is, as a share of the depth.
    pub share: f64,
    /// From 0 at the foot of the side to 1 on the deck.
    pub on: f64,
}

/// A lower deck for the 3D view, which has no heightmap with it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub(crate) struct ShownDeck {
    /// The corners in order, in elmos.
    outline: Vec<Place>,
    height: f64,
}

/// The lower decks of a map as places and heights. Around each the ground goes down over [`SIDE`].
pub(super) fn shown_decks(rooms: &Rooms) -> Vec<ShownDeck> {
    let bottom = rooms.bottom(rooms.lowest.unwrap_or(f64::NEG_INFINITY));
    let all = LowerDecks::new(rooms).all.into_iter();
    all.map(|LowerDeck { mut outline, share }| {
        // A bridge has two corners in one place, because nothing is cut off it.
        outline.dedup();
        if outline.first() == outline.last() {
            outline.pop();
        }
        ShownDeck {
            outline,
            height: rooms.height - (rooms.height - bottom) * share,
        }
    })
    .collect()
}

impl LowerDecks {
    pub fn new(rooms: &Rooms) -> Self {
        let all = if rooms.has_lower_decks() {
            decks(rooms)
        } else {
            Vec::new()
        };
        let size = (rooms.across, rooms.down);
        Self {
            near: laid::Near::new(&all, size),
            all,
            across: size.0,
            down: size.1,
        }
    }

    pub fn at(&self, place: Place) -> Option<OnLower> {
        if self.all.is_empty() {
            return None;
        }
        let square = |at: f64, count: usize| ((at / SQUARE as f64) as usize).min(count - 1);
        let square = square(place.1, self.down) * self.across + square(place.0, self.across);
        let decks = self.near.at(square).iter().map(|&index| &self.all[index]);
        let nearest = decks
            .map(|deck| (deck.inside(place), deck))
            .max_by(|a, b| a.0.total_cmp(&b.0));
        let (inside, deck) = nearest.filter(|&(inside, _)| inside > -SIDE)?;
        Some(OnLower {
            inside,
            share: deck.share,
            on: 1.0 - smooth(0.0, SIDE, -inside),
        })
    }
}

/// Lays lower decks where there is room, large ones first, and bridges between those of a level.
fn decks(rooms: &Rooms) -> Vec<LowerDeck> {
    let taken = Taken::new(rooms);
    let mut count = 0;
    let mut random = || {
        count += 1;
        hash(count, 0, rooms.seed.wrapping_add(90))
    };
    // As many for its size as the mockup has.
    let tries = rooms.across * rooms.down * 2 / 5;
    let mut made: Vec<(Squares, usize, usize)> = Vec::new();
    for n in 0..tries {
        let large = 1.0 - n as f64 / tries as f64;
        let side = |random: f64, least: f64, more: f64| {
            2 * (2 + (random * (least + more * large)) as usize)
        };
        let (wide, high) = (side(random(), 1.4, 2.6), side(random(), 1.2, 1.8));
        let west = (random() * rooms.across as f64) as usize;
        let north = (random() * rooms.down as f64) as usize;
        let at = Squares {
            west,
            north,
            east: west + wide,
            south: north + high,
        };
        if !taken.is_free(&at) || made.iter().any(|(other, ..)| at.meets(other, 2)) {
            continue;
        }
        let cut = if wide.min(high) > 5 && random() < 0.6 {
            2
        } else {
            1
        };
        made.push((at, cut, usize::from(random() >= 0.62)));
    }
    let mut all: Vec<LowerDeck> = made
        .iter()
        .map(|(at, cut, level)| LowerDeck {
            outline: at.outline(*cut),
            share: LEVELS[*level],
        })
        .collect();
    for (n, (a, _, level)) in made.iter().enumerate() {
        for (m, (b, _, other)) in made.iter().enumerate().skip(n + 1) {
            let Some(bridge) = bridge(a, b).filter(|_| level == other) else {
                continue;
            };
            let mut others = made.iter().enumerate().filter(|&(k, _)| k != n && k != m);
            if taken.is_free(&bridge)
                && !others.any(|(_, (other, ..))| bridge.meets(other, 1))
                && random() >= 0.35
            {
                all.push(LowerDeck {
                    outline: bridge.outline(0),
                    share: LEVELS[*level],
                });
            }
        }
    }
    all
}

/// The two squares wide way between two decks that face each other, and one square into each.
fn bridge(a: &Squares, b: &Squares) -> Option<Squares> {
    let between = |from: usize, to: usize, low: usize, high: usize| {
        let is_near = to > from && to - from <= 6;
        (is_near && high >= low + 4).then(|| (from - 1, to + 1, (low + high) / 2 - 1))
    };
    let turned = |of: &Squares| Squares {
        west: of.north,
        north: of.west,
        east: of.south,
        south: of.east,
    };
    let along = |a: &Squares, b: &Squares| {
        let (first, second) = if a.west < b.west { (a, b) } else { (b, a) };
        let (low, high) = (a.north.max(b.north), a.south.min(b.south));
        between(first.east, second.west, low, high).map(|(west, east, north)| Squares {
            west,
            north,
            east,
            south: north + 2,
        })
    };
    along(a, b).or_else(|| along(&turned(a), &turned(b)).map(|way| turned(&way)))
}

/// How much of the haze there is at a place that is `distance` from the edge of the drop, behind
/// which is `beyond`. The side of a deck is steep, so its first few elmos are all of its height.
pub(super) fn foot((distance, beyond): (f64, u8)) -> f64 {
    if beyond == LAND {
        smooth(40.0, REACH - 2.0, distance)
    } else {
        smooth(6.0, 46.0, distance)
    }
}

/// The glow of the drops.
pub(super) struct Haze {
    open: Openness,
    /// The two as an amount of light.
    haze: Colour,
    lamp: Colour,
    /// As a colour.
    beyond: Colour,
}

impl Haze {
    /// `None` for a map that has no haze.
    pub fn new(rooms: &Rooms, palette: &Palette) -> Option<Self> {
        rooms.has_haze().then(|| Self {
            open: Openness::new(rooms),
            haze: palette.haze.map(to_light),
            lamp: palette.lights[0].map(to_light),
            beyond: palette.beyond,
        })
    }

    /// What it adds to a place in a drop, from 0 to 255.
    pub fn at(&self, place: Place, near: &Near, lower: Option<OnLower>, inland: f64) -> Colour {
        // Slow swells, so that the haze is not one flat colour.
        let swell = 0.8 + 0.4 * cloud(place, 625.0, 71);
        let foot = foot(near.nearest(DROP, place));
        let mut much = self.open.at(place) * swell * foot;
        let mut lamps = 0.0;
        if let Some(OnLower { inside, share, on }) = lower {
            // There is less haze over what is less deep.
            much *= 1.0 + (share * 0.8 - 1.0) * on;
            lamps = lamps_on(inside, place) * (1.35 - share);
        }
        let own = std::array::from_fn(|n| to_colour(self.haze[n] * much + self.lamp[n] * lamps));
        mix(self.beyond.map(|part| part * foot), own, inland)
    }
}

/// How much light there is along the whole edge of a lower deck, and at a lamp.
const RIM: f64 = 0.014;
const LAMP: f64 = 0.9;

/// How bright the lamps on the edge of a lower deck make a place this far inside that edge.
fn lamps_on(inside: f64, (x, z): Place) -> f64 {
    if inside <= 6.0 {
        return 0.0;
    }
    let rim = RIM * (-(inside - 6.0) / 30.0).exp();
    let side = SQUARE as f64;
    let (column, row) = ((x / side).floor(), (z / side).floor());
    if !(22.0..=60.0).contains(&inside) || hash(column as i32, row as i32, 81) > 0.45 {
        return rim;
    }
    let far = (x - (column + 0.5) * side).hypot(z - (row + 0.5) * side);
    // Wide enough for a texel of the glow, which is 4 elmos. A smaller one is a square.
    rim + LAMP * ((-(far / 5.5).powi(2)).exp() + 0.12 * (-far / 12.0).exp())
}

/// The colour of a place on a lower deck, where that of the drop is `deep`.
pub(super) fn lower_colour(deep: Colour, lower: OnLower, palette: &Palette) -> Colour {
    let own = match lower.inside {
        inside if inside > 14.0 && inside < 52.0 => palette.dark.0,
        inside if inside > 0.0 => palette.hull.0,
        _ => [0.0; 3],
    };
    mix(deep, own, lower.on.powi(3) * (1.0 - lower.share) * 0.75)
}

/// How far from the end of the map a drop takes on the colour that is beyond it.
const FADES: f64 = 384.0;

impl Rooms {
    /// From 0 at the end of the map to 1 where a drop looks as it does in the middle of the map.
    pub(super) fn inland(&self, (x, z): Place) -> f64 {
        let to_end = |at: f64, count: usize| at.min((count * SQUARE) as f64 - at);
        smooth(0.0, FADES, to_end(x, self.across).min(to_end(z, self.down)))
    }

    pub(super) fn has_haze(&self) -> bool {
        self.below.has_haze() && self.state.contains(&DROP)
    }

    /// Whether one sees through the drops to what is behind the map.
    pub(crate) fn has_holes(&self) -> bool {
        self.below == Below::Space && self.state.contains(&DROP)
    }

    pub(super) fn has_lower_decks(&self) -> bool {
        let lowest = self.lowest.unwrap_or(f64::NEG_INFINITY);
        self.below == Below::Decks && self.height - self.bottom(lowest) >= LEAST_DEPTH
    }
}
