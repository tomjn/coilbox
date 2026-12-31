//! The light that lamps throw on floors (issue #7505), which is the glow texture. The engine adds
//! that to the ground and knows nothing of a wall or of the ground's colour. So both are in it: light
//! stops at solid, and it has the colour of what it falls on.
//!
//! `src/mapconv/roomLights.ts` finds the lamps. `scripts/indoor-kit/lights.js` is the picture that
//! this follows.

use serde::{Deserialize, Serialize};

use super::picture::{Colour, Look};
use super::styles::Palette;
use super::{smooth, Place, Rooms, Spot, SpotKind, SOLID, SQUARE};
use crate::bands::bands;

/// Ordinary and energy are the two light colours of a style. Edge is that of the posts of a deck,
/// and alarm is red in every style.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum LightColour {
    Ordinary,
    Energy,
    Alarm,
    Edge,
}

/// The light of a lamp on a floor, in elmos.
#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
pub struct Light {
    pub from: Place,
    /// The other end of a row of lamps.
    #[serde(default)]
    pub to: Option<Place>,
    /// How high it is over the floor. More than 0.
    pub height: f64,
    /// How far from it there is any. More than 0.
    pub reach: f64,
    /// How bright it is, where 1 is the strongest lamp.
    pub strength: f64,
    pub colour: LightColour,
}

impl Light {
    pub(super) fn is_sound(&self) -> bool {
        let (x, z) = self.to.unwrap_or(self.from);
        let all = [self.from.0, self.from.1, x, z, self.strength];
        all.into_iter().all(f64::is_finite)
            && [self.height, self.reach]
                .iter()
                .all(|&far| far > 0.0 && far.is_finite())
    }
}

/// How much of a pixel's colour the sun gives in most games, as a share of light. What a lamp adds
/// shows less where there is more of that, because brightness is not a sum of light.
const SUN: f64 = 0.5;

/// How much light paint takes. White paint in red light would be as red as a red unit.
const ON_PAINT: f64 = 0.3;

/// How much of a lamp shows in water by itself, so only close to the lamp. With more of it a puddle
/// in red light looks like blood.
const IN_WATER: f64 = 0.04;
/// What water has of the sky, from above.
const SKY: Colour = [0.0045, 0.006, 0.0085];

/// The light at a metal spot and at a vent, at its brightest.
const VIOLET: Colour = [150.0, 80.0, 255.0];
const ORANGE: Colour = [255.0, 130.0, 45.0];

/// How much of its colour the light of a spot adds. The engine adds it to ground that the sun is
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

/// A part of a colour from 0 to 255 as an amount of light from 0 to 1.
fn to_light(part: f64) -> f64 {
    (part / 255.0).powf(2.2)
}

fn to_colour(light: f64) -> f64 {
    light.powf(1.0 / 2.2) * 255.0
}

/// How a light gets less with the distance.
enum Falls {
    /// As that of a lamp this high over the floor, to this power.
    Lamp(f64, f64),
    /// Evenly to its end.
    Spot,
}

struct Lamp {
    from: Place,
    to: Place,
    reach: f64,
    /// An amount of light for a lamp, and a colour for a spot.
    colour: Colour,
    falls: Falls,
    seen: Seen,
}

impl Lamp {
    /// How far a place is from it.
    fn far(&self, place: Place) -> f64 {
        to_line(place, self.from, self.to)
    }

    /// The box of what it reaches, as its north west and south east corner.
    fn bounds(&self) -> (Place, Place) {
        let low = |a: f64, b: f64| a.min(b) - self.reach;
        let high = |a: f64, b: f64| a.max(b) + self.reach;
        (
            (low(self.from.0, self.to.0), low(self.from.1, self.to.1)),
            (high(self.from.0, self.to.0), high(self.from.1, self.to.1)),
        )
    }

    fn at(&self, place: Place) -> f64 {
        let far = self.far(place);
        if far >= self.reach {
            return 0.0;
        }
        let much = match self.falls {
            Falls::Lamp(height, power) => {
                (height / height.hypot(far)).powf(power)
                    * (1.0 - smooth(self.reach * 0.35, self.reach, far))
            }
            Falls::Spot => (1.0 - far / self.reach).powi(2),
        };
        much * self.seen.at(place)
    }
}

/// How far a place is from a line.
fn to_line((x, z): Place, from: Place, to: Place) -> f64 {
    let (east, south) = (to.0 - from.0, to.1 - from.1);
    let long = east * east + south * south;
    let part = if long > 0.0 {
        (((x - from.0) * east + (z - from.1) * south) / long).clamp(0.0, 1.0)
    } else {
        0.0
    };
    (x - from.0 - east * part).hypot(z - from.1 - south * part)
}

/// How much of a lamp each place sees, on a grid. It is soft between the places of the grid, so a
/// shadow has no steps.
#[derive(Default)]
struct Seen {
    corner: Place,
    across: usize,
    much: Vec<f64>,
}

impl Seen {
    /// The elmos between two places of the grid.
    const STEP: f64 = 16.0;
    /// The elmos between the parts of a row of lamps. Each part has a shadow of its own.
    const PARTS: f64 = 24.0;

    fn of(lamp: &Lamp, rooms: &Rooms) -> Self {
        let (corner, end) = lamp.bounds();
        let count = |from: f64, to: f64| ((to - from) / Self::STEP).ceil() as usize + 2;
        let (across, down) = (count(corner.0, end.0), count(corner.1, end.1));
        let (east, south) = (lamp.to.0 - lamp.from.0, lamp.to.1 - lamp.from.1);
        let parts = (east.hypot(south) / Self::PARTS).round().max(1.0) as usize;
        let sources: Vec<Place> = (0..=parts)
            .map(|n| n as f64 / parts as f64)
            .map(|part| (lamp.from.0 + east * part, lamp.from.1 + south * part))
            .collect();
        let much = (0..across * down)
            .map(|n| {
                let place = (
                    corner.0 + (n % across) as f64 * Self::STEP,
                    corner.1 + (n / across) as f64 * Self::STEP,
                );
                let least = lamp.far(place);
                if least > lamp.reach + 2.0 * Self::STEP {
                    return 0.0;
                }
                let (mut seen, mut all) = (0.0, 0.0);
                for &source in &sources {
                    let far = (place.0 - source.0).hypot(place.1 - source.1);
                    // The nearest parts give the most light.
                    let share = 1.0 / (1.0 + ((far - least) / 40.0).powi(2));
                    all += share;
                    seen += share * through(rooms, source, place, far);
                }
                seen / all
            })
            .collect();
        Self {
            corner,
            across,
            much,
        }
    }

    fn at(&self, (x, z): Place) -> f64 {
        let on = |at: f64, corner: f64| ((at - corner) / Self::STEP).max(0.0);
        let (u, v) = (on(x, self.corner.0), on(z, self.corner.1));
        let (column, row) = (u as usize, v as usize);
        let (right, low) = (u.fract(), v.fract());
        let get =
            |east: usize, south: usize| self.much[(row + south) * self.across + column + east];
        let north = get(0, 0) + (get(1, 0) - get(0, 0)) * right;
        let south = get(0, 1) + (get(1, 1) - get(0, 1)) * right;
        north + (south - north) * low
    }
}

/// How much light comes from one place to another that is `far` away. The foot of a wall has some,
/// so that light meets the wall with no dark seam.
fn through(rooms: &Rooms, (x, z): Place, to: Place, far: f64) -> f64 {
    const STEP: f64 = 6.0;
    let mut solid = 0.0;
    let mut at = 8.0;
    while at < far {
        let part = at / far;
        if rooms.state_at((x + (to.0 - x) * part, z + (to.1 - z) * part)) == SOLID {
            solid += STEP;
            if solid >= 30.0 {
                return 0.0;
            }
        }
        at += STEP;
    }
    1.0 - smooth(12.0, 30.0, solid)
}

/// All lamps and spots of a map, and for each square which of them reach it.
pub(super) struct Lamps {
    all: Vec<Lamp>,
    near: Vec<Vec<usize>>,
    /// The light of the strongest lamp.
    power: f64,
}

impl Lamps {
    pub fn new(rooms: &Rooms, palette: &Palette) -> Self {
        let lights = rooms.lights.iter().map(|light| {
            let index = match light.colour {
                LightColour::Ordinary => 0,
                LightColour::Energy => 1,
                LightColour::Alarm => 2,
                LightColour::Edge => 3,
            };
            let power = light.strength * palette.powers[index];
            Lamp {
                from: light.from,
                to: light.to.unwrap_or(light.from),
                reach: light.reach,
                colour: palette.lights[index].map(|part| to_light(part) * power),
                falls: Falls::Lamp(light.height, palette.fade),
                seen: Seen::default(),
            }
        });
        let spots = rooms.spots.iter().map(|spot| {
            let (colour, reach) = spot.light();
            let at = (spot.x, spot.z);
            Lamp {
                from: at,
                to: at,
                reach,
                colour,
                falls: Falls::Spot,
                seen: Seen::default(),
            }
        });
        let mut all: Vec<Lamp> = lights.chain(spots).collect();
        let seen = bands(all.len(), |part| {
            all[part]
                .iter()
                .map(|lamp| Seen::of(lamp, rooms))
                .collect::<Vec<_>>()
        });
        for (lamp, seen) in all.iter_mut().zip(seen.into_iter().flatten()) {
            lamp.seen = seen;
        }
        let mut near = vec![Vec::new(); rooms.across * rooms.down];
        for (index, lamp) in all.iter().enumerate() {
            let (low, high) = lamp.bounds();
            // Below 0 becomes 0, and a light beyond the map has no squares.
            let square = |at: f64| (at / SQUARE as f64) as usize;
            let reached =
                |low: f64, high: f64, count: usize| square(low)..(square(high) + 1).min(count);
            for row in reached(low.1, high.1, rooms.down) {
                for column in reached(low.0, high.0, rooms.across) {
                    near[row * rooms.across + column].push(index);
                }
            }
        }
        Self {
            all,
            near,
            power: palette.powers.into_iter().fold(0.0, f64::max),
        }
    }

    /// What light adds to a place in a quarter that is a floor or solid and looks like `look`, from
    /// 0 to 255.
    pub fn on(&self, quarter: usize, place: Place, look: &Look) -> Colour {
        let mut light = [0.0; 3];
        let mut glow = [0.0; 3];
        for &index in &self.near[quarter / 4] {
            let lamp = &self.all[index];
            let much = lamp.at(place);
            if much <= 0.0 {
                continue;
            }
            for (n, part) in lamp.colour.into_iter().enumerate() {
                match lamp.falls {
                    Falls::Lamp(..) => light[n] += part * much,
                    // Where two fall, each takes a part of what the other leaves.
                    Falls::Spot => glow[n] += (255.0 - glow[n]) * (part / 255.0 * much * LIT),
                }
            }
        }
        let takes = 1.0 - (1.0 - ON_PAINT) * look.painted;
        // Where many lamps meet, the floor is not many times as bright as at one.
        let brightest = light.into_iter().fold(0.0, f64::max);
        let kept = 1.0 / (1.0 + brightest / self.power);
        let light = light.map(|part| part * kept);
        let mirrored = IN_WATER * look.wet * brightest / self.power;
        std::array::from_fn(|n| {
            let own = to_light(look.colour[n]);
            let more = light[n] * (own * takes + mirrored) + SKY[n] * look.wet;
            glow[n] + to_colour(own * SUN + more) - to_colour(own * SUN)
        })
    }
}
