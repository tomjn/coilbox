//! The colour of rooms, as a layer on the ground.
//!
//! A plate has one colour all over. `mapcompile` keeps a square of 32 by 32 pixels once if two
//! are equal, and noise would make every square another. The rule of `scripts/indoor-kit/ground.js`
//! has noise, which is in the shine here, and seams between the plates that are relief and not
//! colour.

use std::thread;

use super::edges::{Edges, Near, REACH};
use super::laid::Shape;
use super::picture::{Picture, HEXAGON, SPOT};
use super::{Place, Rooms, DROP, FLOOR, LAND, SOLID, SQUARE};
use crate::ground_pass::{Keys, Layer};
use crate::ground_picture::{self, Ground};
use crate::patch_ground::origin;
use crate::Cancel;

/// Raise this when the same rooms would give another picture than before.
const RULE: u32 = 5;

/// The rooms as a layer on the ground.
pub(crate) struct Floors<'a> {
    pub rooms: &'a Rooms,
}

/// Draws on a pixel of the map, whose middle is `place`.
fn draw(picture: &Picture, pixel: &mut [u8], place: Place, near: &Near) {
    let Some(quarter) = picture.quarter(place) else {
        return;
    };
    let (colour, is_hole) = match picture.rooms.seen(quarter) {
        FLOOR => (picture.floor(quarter, place, near).colour, false),
        SOLID => (picture.solid(place, near).colour, false),
        DROP => {
            let was_hole = pixel.get(3).is_some_and(|&a| a < ground_picture::SOLID);
            let own = if was_hole {
                picture.palette.deep
            } else {
                [pixel[0], pixel[1], pixel[2]].map(f64::from)
            };
            picture.drop(own, place, near)
        }
        _ => {
            let own = [pixel[0], pixel[1], pixel[2]].map(f64::from);
            let Some(colour) = picture.cliff(quarter, own, place, near) else {
                return;
            };
            (colour, false)
        }
    };
    pixel[..3].copy_from_slice(&colour.map(|part| part.clamp(0.0, 255.0).round() as u8));
    if let Some(alpha) = pixel.get_mut(3) {
        *alpha = if is_hole { 0 } else { 255 };
    }
}

impl Layer for Floors<'_> {
    fn key(&self, keys: &mut Keys) -> Result<(), String> {
        let rooms = self.rooms;
        keys.all(&("rooms", RULE, rooms.style, rooms.below, rooms.seed))?;
        if rooms.has_lower_decks() {
            // Each is where the others leave room for it.
            keys.all(&rooms.state)?;
        }
        let across = rooms.across * 4;
        let rows = rooms.state.chunks(across).zip(rooms.floors.chunks(across));
        for (row, laid) in rows.enumerate() {
            let north = (row * SQUARE) as f64;
            keys.between(north - REACH, north + SQUARE as f64 + REACH, &laid)?;
        }
        for zone in &rooms.zones {
            let (low, high) = zone.bounds();
            keys.between(low.1, high.1, zone)?;
        }
        for paint in &rooms.paint {
            let (low, high) = paint.bounds();
            keys.between(low.1, high.1, paint)?;
        }
        for spot in &rooms.spots {
            let reach = SPOT.1 + 2.0 * HEXAGON;
            keys.between(spot.z - reach, spot.z + reach, spot)?;
        }
        Ok(())
    }

    fn needs_alpha(&self) -> bool {
        self.rooms.has_holes()
    }

    fn draw(&self, ground: &mut Ground, cancel: &Cancel) -> Result<(), String> {
        let rooms = self.rooms;
        let picture = Picture::new(rooms, ground.map);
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
                        draw(&picture, pixel, (x, z), &near);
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
