//! The colour of rooms, as a layer on the ground.
//!
//! A plate has one colour all over. `mapcompile` keeps a square of 32 by 32 pixels once if two
//! are equal, and noise would make every square another. The rule of `scripts/indoor-kit/ground.js`
//! has noise, and seams between the plates that are relief and not colour.

use std::thread;

use super::edges::{Edges, Near, REACH};
use super::plates::{Cut, Plates};
use super::styles::Palette;
use super::{
    hash, smooth, Place, Rooms, Spot, DARK, DROP, END, FLOOR, HEXAGONS, LAND, SECOND, SOLID, SQUARE,
};
use crate::ground_pass::{Keys, Layer};
use crate::ground_picture::{self, Ground};
use crate::patch_ground::origin;
use crate::Cancel;

/// Raise this when the same rooms would give another picture than before.
const RULE: u32 = 1;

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
const HEXAGON: f64 = 18.0;

/// How far from a spot every place has hexagons, and how far from it none has.
const SPOT: (f64, f64) = (96.0, 168.0);

/// How far outside the line of a drop that is seen through the hole starts.
const HOLE: f64 = 2.0;

type Colour = [f64; 3];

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

/// A hexagon of the grid that all of them lie on.
struct Hexagon {
    column: i32,
    row: i32,
    middle: Place,
}

/// The hexagon that a place is in. They stand on a point.
fn hexagon_at((x, z): Place) -> Hexagon {
    let (wide, high) = (2.0 * HEXAGON, 2.0 * HEXAGON * 0.866_025_4);
    let near = (z / high).round() as i32;
    let rows = near - 1..=near + 1;
    let all = rows.map(|row| {
        let off = if row & 1 == 1 { HEXAGON } else { 0.0 };
        let column = ((x - off) / wide).round() as i32;
        Hexagon {
            column,
            row,
            middle: (f64::from(column) * wide + off, f64::from(row) * high),
        }
    });
    let away = |one: &Hexagon| (x - one.middle.0).powi(2) + (z - one.middle.1).powi(2);
    all.min_by(|a, b| away(a).total_cmp(&away(b)))
        .expect("there are three rows")
}

/// The rooms as a layer on the ground.
pub(crate) struct Floors<'a> {
    pub rooms: &'a Rooms,
}

/// What the picture is drawn from.
struct Picture<'a> {
    rooms: &'a Rooms,
    palette: Palette,
    floors: Plates,
    solid: Plates,
    drops: Plates,
    /// Whether any floor has hexagons.
    has_hexagons: bool,
}

impl Picture<'_> {
    /// How bright a hexagon that covers a place is, or `None` where the floor has none. All of
    /// one is there or none of it, by its middle, so the edge of a field of them is ragged.
    fn hexagon(&self, place: Place) -> Option<f64> {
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
        there.then_some(0.86 + own * 0.2)
    }

    fn floor(&self, quarter: usize, place: Place, near: &Near) -> Colour {
        let palette = &self.palette;
        let mut colour = match self.rooms.floors[quarter] & !HEXAGONS {
            DARK => palette.dark,
            SECOND => palette.second,
            _ => palette.light,
        };
        colour = times(colour, 1.0 + (self.floors.tint(place) - 0.5) * 0.06);
        if let Some(bright) = self.hexagon(place) {
            colour = times(mix(colour, palette.second, 0.6), bright);
        }
        let (distance, beyond) = near.nearest(FLOOR, place);
        if matches!(beyond, SOLID | DROP | END) {
            colour = mix(colour, palette.trim, within(11.0, 21.0, distance));
        }
        if beyond == SOLID {
            // A wall keeps light off the floor beside it.
            colour = times(colour, 0.66 + 0.34 * smooth(2.0, 54.0, distance));
        }
        colour
    }

    fn solid(&self, place: Place, near: &Near) -> Colour {
        let tint = 1.0 + (self.solid.tint(place) - 0.5) * 0.5;
        let distance = near.nearest(SOLID, place).0;
        let rim = ((distance - 16.0) / 1.5).min((30.0 - distance) / 1.5);
        let share = 0.5 * rim.clamp(0.0, 1.0);
        mix(times(self.palette.hull, tint), self.palette.second, share)
    }

    /// The colour of a drop where the author's ground is `own`, or `None` for a hole.
    fn drop(&self, own: Colour, place: Place, near: &Near) -> Option<Colour> {
        let (distance, beyond) = near.nearest(DROP, place);
        if self.rooms.clear && distance > HOLE {
            return None;
        }
        let tint = self.drops.tint(place);
        // Some plates lie lower than the others.
        let lower = if tint > 0.72 && distance > 90.0 {
            0.34
        } else {
            0.0
        };
        let deep = times(self.palette.deep, 1.0 + (tint - 0.5) * 0.14 - lower);
        Some(match beyond {
            LAND => mix(times(own, 0.6), deep, smooth(40.0, 150.0, distance)),
            FLOOR | SOLID if distance < 34.0 => times(self.palette.hull, 0.5),
            _ => deep,
        })
    }

    /// Draws on a pixel of the map, whose middle is `place`.
    fn draw(&self, pixel: &mut [u8], place: Place, near: &Near) {
        let Some(mut quarter) = self.rooms.quarter_at(place) else {
            return;
        };
        // The middle of a pixel can be on a diagonal. The floor has it from both sides.
        let other = self.rooms.quarter_at((place.0 + 0.25, place.1));
        let state = |at: usize| self.rooms.state[at];
        if let Some(other) = other.filter(|&other| state(other) == FLOOR) {
            quarter = other;
        }
        let colour = match state(quarter) {
            FLOOR => Some(self.floor(quarter, place, near)),
            SOLID => Some(self.solid(place, near)),
            DROP => {
                let is_hole = pixel.get(3).is_some_and(|&a| a < ground_picture::SOLID);
                let own = if is_hole {
                    self.palette.deep
                } else {
                    [pixel[0], pixel[1], pixel[2]].map(f64::from)
                };
                self.drop(own, place, near)
            }
            _ => return,
        };
        if let Some(colour) = colour {
            let colour = colour.map(|part| part.clamp(0.0, 255.0).round() as u8);
            pixel[..3].copy_from_slice(&colour);
        }
        if let Some(alpha) = pixel.get_mut(3) {
            *alpha = if colour.is_some() { 255 } else { 0 };
        }
    }
}

impl Layer for Floors<'_> {
    fn key(&self, keys: &mut Keys) -> Result<(), String> {
        let rooms = self.rooms;
        keys.all(&("rooms", RULE, rooms.style, rooms.clear, rooms.seed))?;
        let across = rooms.across * 4;
        let rows = rooms.state.chunks(across).zip(rooms.floors.chunks(across));
        for (row, laid) in rows.enumerate() {
            let north = (row * SQUARE) as f64;
            keys.between(north - REACH, north + SQUARE as f64 + REACH, &laid)?;
        }
        for spot in &rooms.spots {
            let reach = SPOT.1 + 2.0 * HEXAGON;
            keys.between(spot.z - reach, spot.z + reach, spot)?;
        }
        Ok(())
    }

    fn needs_alpha(&self) -> bool {
        self.rooms.clear && self.rooms.state.contains(&DROP)
    }

    fn draw(&self, ground: &mut Ground, cancel: &Cancel) -> Result<(), String> {
        let rooms = self.rooms;
        let plates = |cut: &Cut| Plates::new(cut, rooms.seed, ground.map);
        let picture = Picture {
            rooms,
            palette: rooms.style.palette(),
            floors: plates(&OF_FLOORS),
            solid: plates(&OF_SOLID),
            drops: plates(&OF_DROPS),
            has_hexagons: !rooms.spots.is_empty()
                || rooms.floors.iter().any(|&laid| laid & HEXAGONS != 0),
        };
        let edges = Edges::new(rooms);
        let first = origin(ground).1 as usize / SQUARE;
        let channels = ground.channels;
        let stride = ground.size.0 as usize * channels;
        let draw_row = |row: usize, pixels: &mut [u8]| {
            for column in 0..rooms.across {
                let quarters = &rooms.state[(row * rooms.across + column) * 4..][..4];
                if quarters.iter().all(|&state| state == LAND) {
                    continue;
                }
                let near = edges.near(column, row);
                for (y, line) in pixels.chunks_exact_mut(stride).enumerate() {
                    let z = (row * SQUARE + y) as f64 + 0.5;
                    let line = line[column * SQUARE * channels..].chunks_exact_mut(channels);
                    for (x, pixel) in line.take(SQUARE).enumerate() {
                        let x = (column * SQUARE + x) as f64 + 0.5;
                        picture.draw(pixel, (x, z), &near);
                    }
                }
            }
        };
        let rows = (ground.size.1 as usize).div_ceil(SQUARE);
        let cores = thread::available_parallelism().map_or(1, usize::from);
        let share = rows.div_ceil(cores).max(1);
        thread::scope(|scope| {
            let parts = ground.pixels.chunks_mut(share * SQUARE * stride);
            for (n, pixels) in parts.enumerate() {
                let draw_row = &draw_row;
                scope.spawn(move || {
                    for (row, pixels) in pixels.chunks_mut(SQUARE * stride).enumerate() {
                        if cancel.check().is_err() {
                            return;
                        }
                        draw_row(first + n * share + row, pixels);
                    }
                });
            }
        });
        cancel.check()
    }
}
