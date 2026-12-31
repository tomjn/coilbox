//! What each place of the rooms looks like: its colour, how it shines and how high it stands over
//! the ground round it. Colour, relief, shine and glow all ask here, so a trim is in the same place in each. `scripts/indoor-kit/ground.js` has the same rule
//! for the mockup.

use super::below::{foot, lower_colour, LowerDecks};
use super::edges::Near;
use super::laid::{self, PaintColour, Shape, ZoneKind};
use super::plates::{Cut, Plate, Plates};
use super::styles::{Metal, Palette};
use super::{
    hash, smooth, Place, Rooms, Spot, DARK, DROP, END, FLOOR, HEXAGONS, LAND, SECOND, SOLID,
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

/// Half the width of a hexagon, in elmos.
pub(super) const HEXAGON: f64 = 18.0;

/// How far from a spot every place has hexagons, and how far from it none has.
pub(super) const SPOT: (f64, f64) = (96.0, 168.0);

/// How far to each side of a spot nothing is higher than the floor, or it would show through a
/// building there. The widest is 288 elmos.
const LEVEL: f64 = 160.0;

/// How far outside the line of a drop that is seen through the hole starts.
const HOLE: f64 = 2.0;

/// How far from a deck over the author's own ground its side ends. It is as wide as the slope in
/// `heights.rs`.
const CLIFF: (f64, f64) = (22.0, 30.0);

/// How much of the colour of the hull the side under a deck has.
const UNDER: f64 = 0.42;

/// How much of the style's colour for depth the ground of a drop has. With more of it the shadows of
/// the decks show, and the eye reads a floor.
const DEEP: f64 = 0.08;

/// How much darker the middle of a seam between two plates is. The relief of a seam shows from some
/// sides only, and then as a bright line that stops at the next seam. So some of it is colour. The first is for floors, where a darker
/// one looks drawn with a pen.
const SEAM: (f64, f64) = (0.05, 0.16);

/// How far to each side of the middle of a seam it is darker.
const SEAMS: f64 = 3.0;

/// How much of a place is a hole of a grate. The bars are 8 elmos apart, so every square of the
/// ground under a grate is the same.
fn hole((x, z): Place) -> f64 {
    let bar = |at: f64, apart: f64, half: f64| {
        let off = at.rem_euclid(apart);
        (off.min(apart - off) - half + 0.5).clamp(0.0, 1.0)
    };
    bar(x, 8.0, 2.0) * bar(z, 32.0, 2.5)
}

/// How rough water is. The sun's reflection is as wide as it can be there, so that a puddle has a
/// sheen from more than one side.
const WATER: f64 = 0.6;

pub(super) type Colour = [f64; 3];

/// The surface of a place.
#[derive(Clone, Copy)]
pub(super) struct Look {
    pub colour: Colour,
    /// From 0 for paint or concrete to 1 for bare metal.
    pub metal: f64,
    /// From 0 for a mirror to 1 for no shine.
    pub rough: f64,
    /// How much of it is under water, and how much of it is paint, from 0 to 1.
    pub wet: f64,
    pub painted: f64,
}

impl Look {
    fn mix(self, other: Self, share: f64) -> Self {
        let part = |from: f64, to: f64| from + (to - from) * share;
        Self {
            colour: mix(self.colour, other.colour, share),
            metal: part(self.metal, other.metal),
            rough: part(self.rough, other.rough),
            ..self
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
            wet: 0.0,
            painted: 0.0,
        }
    }
}

pub(super) fn mix(from: Colour, to: Colour, share: f64) -> Colour {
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
pub(super) fn cloud((x, z): Place, size: f64, seed: u32) -> f64 {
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

/// The side of the squares that puddles are spread over, in elmos.
const APART: f64 = 208.0;

/// How far inside a puddle a place is, in elmos, and less than 0 where it is dry. A puddle is long
/// and round. Two that touch flow into one, so no edge has a corner.
fn puddle((x, z): Place, seed: u32) -> f64 {
    const DRY: f64 = -99.0;
    /// How soft the place is where two meet.
    const SOFT: f64 = 9.0;
    /// How far the noise can move an edge.
    const BENT: f64 = 32.0;
    let (column, row) = ((x / APART).floor() as i32, (z / APART).floor() as i32);
    let mut near = Vec::new();
    for south in row - 1..=row + 1 {
        for east in column - 1..=column + 1 {
            let chance = |salt: u32| hash(east, south, seed.wrapping_add(salt));
            if chance(61) > 0.5 {
                continue;
            }
            let turn = (chance(62) * 4.0).floor() * std::f64::consts::FRAC_PI_4;
            let (half, wide) = (14.0 + 40.0 * chance(63), 16.0 + 16.0 * chance(64));
            let middle = (
                (f64::from(east) + 0.2 + 0.6 * chance(65)) * APART,
                (f64::from(south) + 0.2 + 0.6 * chance(66)) * APART,
            );
            let reach = half + 1.65 * 1.15 * wide + 1.5 * BENT + 4.0 * SOFT;
            if (x - middle.0).hypot(z - middle.1) < reach {
                near.push((middle, turn, half, wide));
            }
        }
    }
    if near.is_empty() {
        return DRY;
    }
    let bent = |salt: u32| (cloud((x, z), 120.0, seed.wrapping_add(salt)) - 0.5) * 2.0 * BENT;
    let (x, z) = (x + bent(51), z + bent(52));
    let broad = 0.55 + 1.1 * cloud((x, z), 50.0, seed.wrapping_add(67));
    let sum: f64 = near
        .into_iter()
        .map(|(middle, turn, half, wide)| {
            let (east, south) = (x - middle.0, z - middle.1);
            let along = east * turn.cos() + south * turn.sin();
            let part = (along / half).clamp(-1.0, 1.0);
            let far = (along - part * half).hypot(south * turn.cos() - east * turn.sin());
            ((wide * broad * (1.15 - 0.3 * part * part) - far) / SOFT).exp()
        })
        .sum();
    SOFT * sum.ln()
}

/// What the ground of rooms is drawn from.
pub(super) struct Picture<'a> {
    pub rooms: &'a Rooms,
    pub palette: Palette,
    floors: Plates,
    solid: Plates,
    pub lower: LowerDecks,
    /// Whether any floor has hexagons.
    has_hexagons: bool,
    /// The zones and the paint near each square.
    zones: laid::Near,
    paint: laid::Near,
}

impl<'a> Picture<'a> {
    /// For a map with a ground picture of `size`.
    pub fn new(rooms: &'a Rooms, size: (u32, u32)) -> Self {
        let plates = |cut: &Cut| Plates::new(cut, rooms.seed, size);
        Self {
            rooms,
            palette: rooms.style.palette(),
            floors: plates(&OF_FLOORS),
            solid: plates(&OF_SOLID),
            lower: LowerDecks::new(rooms),
            has_hexagons: !rooms.spots.is_empty()
                || rooms.floors.iter().any(|&laid| laid & HEXAGONS != 0)
                || rooms.zones.iter().any(|zone| zone.is == ZoneKind::Hexagons),
            zones: laid::Near::new(&rooms.zones, (rooms.across, rooms.down)),
            paint: laid::Near::new(&rooms.paint, (rooms.across, rooms.down)),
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
        let there = self.rooms.floors[at] & HEXAGONS != 0
            || self.rooms.spots.iter().any(is_near)
            || self.zones.at(at / 4).iter().any(|&index| {
                let zone = &self.rooms.zones[index];
                // Some near the edge are left out, so that it looks no more regular than round a spot.
                zone.is == ZoneKind::Hexagons && zone.inside(one.middle) > own * 30.0
            });
        there.then_some((one, own))
    }

    /// Whether a place in a floor has hexagons.
    pub fn has_hexagon(&self, place: Place) -> bool {
        self.hexagon(place).is_some()
    }

    fn laid(&self, quarter: usize) -> u8 {
        self.rooms.floors[quarter] & !HEXAGONS
    }

    /// Each zone that a place of a floor is in or at the edge of, and how far inside it is. Hexagons
    /// are not among them.
    fn zones(&self, quarter: usize, place: Place) -> impl Iterator<Item = (ZoneKind, f64)> + '_ {
        self.zones
            .at(quarter / 4)
            .iter()
            .map(move |&index| &self.rooms.zones[index])
            .filter(|zone| zone.is != ZoneKind::Hexagons)
            .map(move |zone| (zone.is, zone.inside(place)))
            .filter(|&(_, inside)| inside > -SEAMS)
    }

    /// A floor with the zones on it.
    fn zoned(&self, mut look: Look, quarter: usize, place: Place) -> Look {
        for (is, inside) in self.zones(quarter, place) {
            let own = match is {
                ZoneKind::Inlay => Look::from(self.palette.inlay),
                ZoneKind::Grate => Look::from(self.palette.second).lit(1.0 - 0.6 * hole(place)),
                ZoneKind::Metal | ZoneKind::Hexagons => self.palette.second.into(),
            };
            look = look.mix(own, (inside + 0.5).clamp(0.0, 1.0));
            look = look.lit(1.0 - SEAM.0 * groove(SEAMS, inside.abs()));
        }
        look
    }

    /// A floor with the paint on it.
    fn painted(&self, mut look: Look, quarter: usize, place: Place) -> Look {
        let near = self.paint.at(quarter / 4);
        if near.is_empty() {
            return look;
        }
        // Worn off in patches, because a pattern in every pixel would make each square of the ground
        // another.
        let off = self.palette.worn * 0.68 * smooth(0.42, 0.7, cloud(place, 44.0, 23));
        let left = 0.92 * (1.0 - off);
        for &index in near {
            let paint = &self.rooms.paint[index];
            let share = (paint.inside(place) + 0.5).clamp(0.0, 1.0) * left;
            if share > 0.0 {
                let colour = self.palette.paint[match paint.colour {
                    PaintColour::White => 0,
                    PaintColour::Yellow => 1,
                }];
                look = look.mix(Look::from(Metal(colour, 0.0, 0.55)), share);
                look.painted = look.painted.max(share);
            }
        }
        look
    }

    /// How much of a place of a floor is under water. `distance` is that to the edge of the floor,
    /// whose trim stays dry.
    fn water(&self, place: Place, distance: f64) -> f64 {
        if !self.palette.wet {
            return 0.0;
        }
        let inside = puddle(place, self.rooms.seed);
        smooth(-3.0, 3.0, inside) * smooth(23.0, 27.0, distance)
    }

    pub fn floor(&self, quarter: usize, place: Place, near: &Near) -> Look {
        let palette = &self.palette;
        let mut look = Look::from(match self.laid(quarter) {
            DARK => palette.dark,
            SECOND => palette.second,
            _ => palette.light,
        });
        let Plate { tint, edge } = self.floors.at(place);
        let tint = tint - 0.5;
        look = look.lit((1.0 + tint * 0.06) * (1.0 - SEAM.0 * groove(SEAMS, edge)));
        look.rough += tint * 0.1 + (cloud(place, 220.0, 7) - 0.5) * 0.2;
        look = self.zoned(look, quarter, place);
        if let Some((_, own)) = self.hexagon(place) {
            look = look.mix(palette.second.into(), 0.6).lit(0.86 + own * 0.2);
            look.rough += 0.06 + own * 0.08;
        }
        look = self.painted(look, quarter, place);
        let (distance, beyond) = near.nearest(FLOOR, place);
        if matches!(beyond, SOLID | DROP | END) {
            look = look.mix(palette.trim.into(), within(11.0, 21.0, distance));
        }
        if beyond == SOLID {
            // A wall keeps light off the floor beside it.
            look = look.lit(0.66 + 0.34 * smooth(2.0, 54.0, distance));
        }
        let wet = self.water(place, distance);
        if wet > 0.0 {
            look = look.lit(1.0 - 0.5 * wet);
            look.metal *= 1.0 - wet;
            look.rough += (WATER - look.rough) * wet;
            look.wet = wet;
        }
        look
    }

    pub fn solid(&self, place: Place, near: &Near) -> Look {
        let Plate { tint, edge } = self.solid.at(place);
        let tint = tint - 0.5;
        let mut look = Look::from(self.palette.hull).lit(1.0 + tint * 0.5);
        look = look.lit(1.0 - SEAM.1 * groove(2.5, edge));
        look.rough += tint * 0.2 + (cloud(place, 170.0, 5) - 0.5) * 0.16;
        let distance = near.nearest(SOLID, place).0;
        look.mix(
            self.palette.second.into(),
            0.5 * band(16.0, 30.0, 1.5, distance),
        )
    }

    /// The colour of a drop where the author's ground is `own`, and whether it is a hole. The minimap
    /// has no holes and shows the colour.
    pub fn drop(&self, own: Colour, place: Place, near: &Near) -> (Colour, bool) {
        let deep = times(self.palette.deep, DEEP);
        let (distance, beyond) = near.nearest(DROP, place);
        if self.rooms.has_holes() && distance > HOLE {
            return (deep, true);
        }
        let side = match beyond {
            LAND => times(own, 0.6),
            _ => times(self.palette.hull.0, UNDER),
        };
        // The glow has all of the colour at the end of the map, where the sun must add nothing to it.
        let open = times(deep, self.rooms.inland(place));
        let mut colour = mix(side, open, foot((distance, beyond)));
        if let Some(lower) = self.lower.at(place) {
            // The same near the end of the map, or no two decks would have a square in common.
            colour = mix(colour, lower_colour(deep, lower, &self.palette), lower.on);
        }
        (colour, false)
    }

    /// The colour of the side under a deck where the ground below is the author's own, which is
    /// `own` there. `None` where all of that shows.
    pub fn cliff(&self, quarter: usize, own: Colour, place: Place, near: &Near) -> Option<Colour> {
        if self.rooms.state[quarter] != DROP {
            return None;
        }
        let (distance, beyond) = near.nearest(DROP, place);
        let is_under = matches!(beyond, FLOOR | SOLID) && distance < CLIFF.1;
        let side = times(self.palette.hull.0, UNDER);
        is_under.then(|| mix(side, own, smooth(CLIFF.0, CLIFF.1, distance)))
    }

    /// How high the surface of a place is over the heightmap, in elmos, and 0 on land.
    fn relief(&self, place: Place, near: &Near) -> f64 {
        let Some(quarter) = self.quarter(place) else {
            return 0.0;
        };
        match self.rooms.state[quarter] {
            FLOOR => {
                let mut height = -0.15 * groove(1.6, self.floors.at(place).edge);
                height -= match self.laid(quarter) {
                    DARK => 0.7,
                    SECOND => 0.4,
                    _ => 0.0,
                };
                for (is, inside) in self.zones(quarter, place) {
                    height -= 0.4 * (inside + 0.5).clamp(0.0, 1.0);
                    height -= 0.3 * groove(1.6, inside.abs());
                    if is == ZoneKind::Grate && inside > 0.0 {
                        height -= hole(place);
                    }
                }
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
                height * (1.0 - self.water(place, distance))
            }
            SOLID => {
                let distance = near.nearest(SOLID, place).0;
                let own = -0.4 * groove(1.6, self.solid.at(place).edge);
                own * band(16.0, f64::INFINITY, 1.5, distance)
                    + 1.2 * band(16.0, 30.0, 1.5, distance)
            }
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
}
