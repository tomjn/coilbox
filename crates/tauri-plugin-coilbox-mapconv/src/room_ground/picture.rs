//! What each place of the rooms looks like: its colour, how it shines, how high it stands over
//! the ground round it, and how much light falls on it. Colour, relief, shine and glow all ask
//! here, so a trim is in the same place in each. `scripts/indoor-kit/ground.js` has the same rule
//! for the mockup.

use super::edges::Near;
use super::plates::{Cut, Plate, Plates};
use super::styles::{Metal, Palette};
use super::{
    hash, smooth, Place, Rooms, Spot, SpotKind, DARK, DROP, END, FLOOR, HEXAGONS, LAND, SECOND,
    SOLID, SQUARE,
};

const OF_FLOORS: Cut = Cut {
    salt: 1,
    largest: 52_000.0,
    thinnest: 90.0,
    slanted: 0.6,
};
const OF_SOLID: Cut = Cut {
    salt: 2,
    largest: 30_000.0,
    thinnest: 60.0,
    slanted: 0.8,
};
const OF_DROPS: Cut = Cut {
    salt: 3,
    largest: 90_000.0,
    thinnest: 120.0,
    slanted: 0.5,
};

/// Half the width of a hexagon, in elmos.
pub(super) const HEXAGON: f64 = 18.0;

/// How far from a spot every place has hexagons, and how far from it none has.
pub(super) const SPOT: (f64, f64) = (96.0, 168.0);

/// How far to each side of a spot nothing is higher than the floor, or it would show through a
/// building there. The widest is 288 elmos.
const LEVEL: f64 = 160.0;

/// How far outside the line of a drop that is seen through the hole starts.
const HOLE: f64 = 2.0;

pub(super) type Colour = [f64; 3];

/// The surface of a place.
#[derive(Clone, Copy)]
pub(super) struct Look {
    pub colour: Colour,
    /// From 0 for paint or concrete to 1 for bare metal.
    pub metal: f64,
    /// From 0 for a mirror to 1 for no shine.
    pub rough: f64,
}

impl Look {
    fn mix(self, other: Self, share: f64) -> Self {
        let part = |from: f64, to: f64| from + (to - from) * share;
        Self {
            colour: mix(self.colour, other.colour, share),
            metal: part(self.metal, other.metal),
            rough: part(self.rough, other.rough),
        }
    }

    fn lit(self, by: f64) -> Self {
        Self {
            colour: times(self.colour, by),
            ..self
        }
    }
}

impl From<Metal> for Look {
    fn from(Metal(colour, metal, rough): Metal) -> Self {
        Self {
            colour,
            metal,
            rough,
        }
    }
}

fn mix(from: Colour, to: Colour, share: f64) -> Colour {
    std::array::from_fn(|n| from[n] + (to[n] - from[n]) * share)
}

fn times(colour: Colour, by: f64) -> Colour {
    colour.map(|part| part * by)
}

/// How much of a pixel at `at` is between two lines, so that a slanted one has no steps.
fn within(low: f64, high: f64, at: f64) -> f64 {
    (at - low + 0.5).clamp(0.0, 1.0) * (high - at + 0.5).clamp(0.0, 1.0)
}

/// How far a place is in a groove of half this width, from 0 at its side to 1 in the middle.
fn groove(half: f64, distance: f64) -> f64 {
    1.0 - (distance / half).clamp(0.0, 1.0)
}

/// How much of a band that rises over `slope` there is at a place, which is 0 outside it.
fn band(low: f64, high: f64, slope: f64, at: f64) -> f64 {
    ((at - low).min(high - at) / slope).clamp(0.0, 1.0)
}

/// Numbers from 0 to 1 that change slowly from place to place, about 0.5 on average.
fn cloud((x, z): Place, size: f64, seed: u32) -> f64 {
    let (mut sum, mut all) = (0.0, 0.0);
    for octave in 0..3 {
        let share = 0.5_f64.powi(octave);
        let (u, v) = (
            x / size * 2.0_f64.powi(octave),
            z / size * 2.0_f64.powi(octave),
        );
        let (column, row) = (u.floor(), v.floor());
        let (across, down) = (smooth(0.0, 1.0, u - column), smooth(0.0, 1.0, v - row));
        let at = |east, south| {
            hash(
                column as i32 + east,
                row as i32 + south,
                seed + 17 * octave as u32,
            )
        };
        let north = at(0, 0) + (at(1, 0) - at(0, 0)) * across;
        let south = at(0, 1) + (at(1, 1) - at(0, 1)) * across;
        sum += share * (north + (south - north) * down);
        all += share;
    }
    sum / all
}

/// A hexagon of the grid that all of them lie on.
struct Hexagon {
    column: i32,
    row: i32,
    middle: Place,
    /// How far the place is from its side.
    inside: f64,
}

/// The hexagon that a place is in. They stand on a point.
fn hexagon_at((x, z): Place) -> Hexagon {
    const SLOPE: f64 = 0.866_025_4;
    let (wide, high) = (2.0 * HEXAGON, 2.0 * HEXAGON * SLOPE);
    let near = (z / high).round() as i32;
    let rows = near - 1..=near + 1;
    let all = rows.map(|row| {
        let off = if row & 1 == 1 { HEXAGON } else { 0.0 };
        let column = ((x - off) / wide).round() as i32;
        let middle = (f64::from(column) * wide + off, f64::from(row) * high);
        let (east, south) = ((x - middle.0).abs(), (z - middle.1).abs());
        Hexagon {
            column,
            row,
            middle,
            inside: HEXAGON - east.max(east * 0.5 + south * SLOPE),
        }
    });
    all.max_by(|a, b| a.inside.total_cmp(&b.inside))
        .expect("there are three rows")
}

/// How much of a light there is at a part of its reach: all in the middle, and none from 1 on.
fn falls(part: f64) -> f64 {
    (1.0 - part).clamp(0.0, 1.0).powi(2)
}

/// How much of its colour the brightest light adds. The engine adds it to ground that the sun is
/// on and cuts off what is over white, so more than this burns a bright floor out.
const LIT: f64 = 0.5;

impl Spot {
    /// The light on the floor round it, and how far it reaches.
    fn light(&self) -> (Colour, f64) {
        match self.kind {
            SpotKind::Poor => (VIOLET, 136.0),
            SpotKind::Normal => (VIOLET, 162.0),
            SpotKind::Rich => (VIOLET, 188.0),
            SpotKind::Vent => (ORANGE, 150.0),
        }
    }
}

/// The light at a metal spot and at a vent, at its brightest.
const VIOLET: Colour = [150.0, 80.0, 255.0];
const ORANGE: Colour = [255.0, 130.0, 45.0];

/// A light on the ground.
struct Lamp {
    colour: Colour,
    at: Place,
    reach: f64,
    strength: f64,
}

/// The lights of `rooms`, and for each square which of them reach it.
fn lamps(rooms: &Rooms, palette: &Palette) -> (Vec<Lamp>, Vec<Vec<usize>>) {
    let [first, second] = palette.lights;
    let pools = rooms.pools.iter().map(|pool| Lamp {
        colour: if pool.second { second } else { first },
        at: (pool.x, pool.z),
        reach: pool.reach,
        strength: pool.strength,
    });
    let spots = rooms.spots.iter().map(|spot| {
        let (colour, reach) = spot.light();
        Lamp {
            colour,
            at: (spot.x, spot.z),
            reach,
            strength: 1.0,
        }
    });
    let lamps: Vec<Lamp> = pools.chain(spots).collect();
    let mut near = vec![Vec::new(); rooms.across * rooms.down];
    for (index, lamp) in lamps.iter().enumerate() {
        // Below 0 becomes 0, and a light beyond the map has no squares.
        let reached = |middle: f64, count: usize| {
            let square = |at: f64| (at / SQUARE as f64) as usize;
            square(middle - lamp.reach)..(square(middle + lamp.reach) + 1).min(count)
        };
        for row in reached(lamp.at.1, rooms.down) {
            for column in reached(lamp.at.0, rooms.across) {
                near[row * rooms.across + column].push(index);
            }
        }
    }
    (lamps, near)
}

/// What the ground of rooms is drawn from.
pub(super) struct Picture<'a> {
    pub rooms: &'a Rooms,
    pub palette: Palette,
    floors: Plates,
    solid: Plates,
    drops: Plates,
    /// Whether any floor has hexagons.
    has_hexagons: bool,
    lamps: Vec<Lamp>,
    /// Which of the lights reach each square.
    near: Vec<Vec<usize>>,
}

impl<'a> Picture<'a> {
    /// For a map with a ground picture of `size`.
    pub fn new(rooms: &'a Rooms, size: (u32, u32)) -> Self {
        let plates = |cut: &Cut| Plates::new(cut, rooms.seed, size);
        let palette = rooms.style.palette();
        let (lamps, near) = lamps(rooms, &palette);
        Self {
            rooms,
            palette,
            floors: plates(&OF_FLOORS),
            solid: plates(&OF_SOLID),
            drops: plates(&OF_DROPS),
            has_hexagons: !rooms.spots.is_empty()
                || rooms.floors.iter().any(|&laid| laid & HEXAGONS != 0),
            lamps,
            near,
        }
    }

    /// The quarter that a place is in. On a diagonal the floor has it from both sides.
    pub fn quarter(&self, place: Place) -> Option<usize> {
        let quarter = self.rooms.quarter_at(place)?;
        let other = self.rooms.quarter_at((place.0 + 0.25, place.1));
        let is_floor = |&at: &usize| self.rooms.state[at] == FLOOR;
        Some(other.filter(is_floor).unwrap_or(quarter))
    }

    /// The hexagon that covers a place and how bright it is, or `None` where the floor has none.
    /// All of one is there or none of it, by its middle, so the edge of a field of them is ragged.
    fn hexagon(&self, place: Place) -> Option<(Hexagon, f64)> {
        if !self.has_hexagons {
            return None;
        }
        let one = hexagon_at(place);
        let own = hash(one.column, one.row, 4);
        let at = self.rooms.quarter_at(one.middle)?;
        if self.rooms.state[at] != FLOOR {
            return None;
        }
        let far = SPOT.0 + (SPOT.1 - SPOT.0) * own;
        let is_near = |spot: &Spot| (spot.x - one.middle.0).hypot(spot.z - one.middle.1) < far;
        let there = self.rooms.floors[at] & HEXAGONS != 0 || self.rooms.spots.iter().any(is_near);
        there.then_some((one, own))
    }

    /// Whether a place in a floor has hexagons.
    pub fn has_hexagon(&self, place: Place) -> bool {
        self.hexagon(place).is_some()
    }

    fn laid(&self, quarter: usize) -> u8 {
        self.rooms.floors[quarter] & !HEXAGONS
    }

    pub fn floor(&self, quarter: usize, place: Place, near: &Near) -> Look {
        let palette = &self.palette;
        let mut look = Look::from(match self.laid(quarter) {
            DARK => palette.dark,
            SECOND => palette.second,
            _ => palette.light,
        });
        let tint = self.floors.at(place).tint - 0.5;
        look = look.lit(1.0 + tint * 0.06);
        look.rough += tint * 0.1 + (cloud(place, 220.0, 7) - 0.5) * 0.2;
        if let Some((_, own)) = self.hexagon(place) {
            look = look.mix(palette.second.into(), 0.6).lit(0.86 + own * 0.2);
            look.rough += 0.06 + own * 0.08;
        }
        let (distance, beyond) = near.nearest(FLOOR, place);
        if matches!(beyond, SOLID | DROP | END) {
            look = look.mix(palette.trim.into(), within(11.0, 21.0, distance));
        }
        if beyond == SOLID {
            // A wall keeps light off the floor beside it.
            look = look.lit(0.66 + 0.34 * smooth(2.0, 54.0, distance));
        }
        look
    }

    pub fn solid(&self, place: Place, near: &Near) -> Look {
        let tint = self.solid.at(place).tint - 0.5;
        let mut look = Look::from(self.palette.hull).lit(1.0 + tint * 0.5);
        look.rough += tint * 0.2 + (cloud(place, 170.0, 5) - 0.5) * 0.16;
        let distance = near.nearest(SOLID, place).0;
        look.mix(
            self.palette.second.into(),
            0.5 * band(16.0, 30.0, 1.5, distance),
        )
    }

    /// The colour of a drop where the author's ground is `own`, or `None` for a hole.
    pub fn drop(&self, own: Colour, place: Place, near: &Near) -> Option<Colour> {
        let (distance, beyond) = near.nearest(DROP, place);
        if self.rooms.clear && distance > HOLE {
            return None;
        }
        let tint = self.drops.at(place).tint;
        // Some plates lie lower than the others.
        let lower = if tint > 0.72 && distance > 90.0 {
            0.34
        } else {
            0.0
        };
        let deep = times(self.palette.deep, 1.0 + (tint - 0.5) * 0.14 - lower);
        Some(match beyond {
            LAND => mix(times(own, 0.6), deep, smooth(40.0, 150.0, distance)),
            FLOOR | SOLID if distance < 34.0 => times(self.palette.hull.0, 0.5),
            _ => deep,
        })
    }

    /// How high the surface of a place is over the heightmap, in elmos, and 0 on land.
    fn relief(&self, place: Place, near: &Near) -> f64 {
        let Some(quarter) = self.quarter(place) else {
            return 0.0;
        };
        match self.rooms.state[quarter] {
            FLOOR => {
                let mut height = -0.45 * groove(1.3, self.floors.at(place).edge);
                height -= match self.laid(quarter) {
                    DARK => 0.7,
                    SECOND => 0.4,
                    _ => 0.0,
                };
                if let Some((one, _)) = self.hexagon(place) {
                    height -= 0.5 + 0.9 * groove(2.0, one.inside);
                }
                let (distance, beyond) = near.nearest(FLOOR, place);
                if matches!(beyond, SOLID | DROP | END) {
                    height += 0.8 * band(11.0, 21.0, 2.6, distance);
                    height -= 0.35 * band(24.0, 26.5, 0.6, distance);
                }
                let is_level = |spot: &Spot| {
                    (spot.x - place.0).abs() < LEVEL && (spot.z - place.1).abs() < LEVEL
                };
                if self.rooms.spots.iter().any(is_level) {
                    height = height.min(0.0);
                }
                height
            }
            SOLID => {
                let distance = near.nearest(SOLID, place).0;
                let Plate { step, edge, .. } = self.solid.at(place);
                let own = step * 1.5 - groove(1.6, edge);
                own * band(16.0, f64::INFINITY, 1.5, distance)
                    + 1.2 * band(16.0, 30.0, 1.5, distance)
            }
            DROP => -2.0 * groove(6.0, self.drops.at(place).edge),
            _ => 0.0,
        }
    }

    /// How much the surface of a place rises to the east and to the south, over a pixel that is
    /// `wide`. It is worked out from the rule and not from a picture of heights, which would give a
    /// slanted seam steps.
    pub fn slope(&self, (x, z): Place, wide: f64, near: &Near) -> (f64, f64) {
        let half = wide / 2.0;
        // Along both halves of the pixel, because a seam can cross one of them alone.
        let [a, b, c, d] = [(-half, -half), (half, -half), (-half, half), (half, half)]
            .map(|(east, south)| self.relief((x + east, z + south), near));
        ((b - a + d - c) / 2.0 / wide, (c - a + d - b) / 2.0 / wide)
    }

    /// The light that falls on a place, which is added to the colour of the ground.
    pub fn light(&self, quarter: usize, (x, z): Place) -> Colour {
        let much = match self.rooms.state[quarter] {
            FLOOR => 1.0,
            SOLID => 0.25,
            _ => return [0.0; 3],
        };
        let mut light = [0.0; 3];
        for &at in &self.near[quarter / 4] {
            let lamp = &self.lamps[at];
            let far = (x - lamp.at.0).hypot(z - lamp.at.1);
            let share = falls(far / lamp.reach) * lamp.strength * much;
            for (sum, part) in light.iter_mut().zip(lamp.colour) {
                // Where two lights fall, each takes a part of what the other leaves.
                *sum += (255.0 - *sum) * (part / 255.0 * share * LIT);
            }
        }
        light
    }
}
