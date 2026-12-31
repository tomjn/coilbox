//! What the minimap that Compile makes shows of rooms besides their ground (issue #7590): the light
//! of their lamps, a line along each wall and deck edge, stripes at the doors and a mark at each
//! metal spot and vent. `minimap.rs` has the ground on it already, made smaller.
//!
//! All of it is as wide as a small minimap needs, and is drawn on the minimap itself. On the ground
//! it would get too thin when that is made smaller. `src/mapconv/minimapRender.ts` has the same
//! stripes for the minimap of the 3D view.

use image::imageops::{self, FilterType};
use image::{Rgb, RgbImage};

use super::edges::{Edges, Near};
use super::picture::{mix, Colour};
use super::styles::Marks;
use super::textures::glow_at;
use super::{Place, Rooms, SpotKind, DROP, FLOOR, LAND, SOLID, SQUARE};
use crate::bands::bands;

/// How many pixels a side the smallest minimap has that a player still finds the doors on.
const SMALL: f64 = 256.0;

/// The elmos to a pixel of the light that is laid on the minimap.
const LIGHT: u32 = 8;

/// How wide a line is, how far a mark reaches and how wide the dark ring round it is, in pixels of
/// a minimap of [`SMALL`].
const LINE: f64 = 1.25;
const MARK: f64 = 2.6;
const RING: f64 = 0.8;

/// How far the dark ground of a door goes beyond its stripes, in the same pixels.
const EDGE: f64 = 0.75;

/// How much of the light of haze there is. With all of it, what is below is as bright as solid.
const HAZE: f64 = 0.4;

const DARK: Colour = [16.0; 3];

/// The elmos to a pixel of a minimap, from west to east and from north to south.
#[derive(Clone, Copy)]
struct Step(f64, f64);

impl Step {
    fn middle(self, x: u32, y: u32) -> Place {
        ((f64::from(x) + 0.5) * self.0, (f64::from(y) + 0.5) * self.1)
    }

    /// How much of a pixel is inside a line that its middle is this far inside of, in elmos.
    fn share(self, inside: f64) -> f64 {
        (inside / self.0.max(self.1) + 0.5).clamp(0.0, 1.0)
    }
}

/// Lays `colour` where `inside` is more than 0, no further than `reach` from `middle`.
fn stamp(
    picture: &mut RgbImage,
    step: Step,
    (middle, reach): (Place, f64),
    colour: Colour,
    inside: impl Fn(Place) -> f64,
) {
    let pixels = |middle: f64, step: f64, count: u32| {
        let at = |elmos: f64| (elmos / step).clamp(0.0, f64::from(count)) as u32;
        at(middle - reach)..(at(middle + reach) + 1).min(count)
    };
    for y in pixels(middle.1, step.1, picture.height()) {
        for x in pixels(middle.0, step.0, picture.width()) {
            let share = step.share(inside(step.middle(x, y)));
            let pixel = picture.get_pixel_mut(x, y);
            *pixel = to_pixel(mix(pixel.0.map(f64::from), colour, share));
        }
    }
}

fn to_pixel(colour: Colour) -> Rgb<u8> {
    Rgb(colour.map(|part| part.clamp(0.0, 255.0).round() as u8))
}

/// How far a place is inside the line along a wall or a deck edge, in elmos. The line of a wall is
/// on the solid and that of a deck on the floor, where their models stand.
fn inside_line(state: u8, place: Place, near: &Near, wide: f64) -> Option<f64> {
    let distance = match state {
        SOLID => near.between([SOLID, FLOOR], place),
        FLOOR => near.between([FLOOR, DROP], place),
        _ => return None,
    };
    Some(wide - distance)
}

/// Lays the light and the lines, which are `wide`, on every pixel of the rooms.
fn light_and_lines(
    picture: &mut RgbImage,
    step: Step,
    rooms: &Rooms,
    size: (u32, u32),
    marks: &Marks,
    wide: f64,
) {
    let (width, height) = picture.dimensions();
    let light = glow_at(rooms, size, LIGHT)
        .map(|light| imageops::resize(&light, width, height, FilterType::Triangle));
    let edges = Edges::new(rooms);
    let before = &*picture;
    let square = |at: f64| (at / SQUARE as f64) as usize;
    let rows = bands(height as usize, |rows| {
        let mut out = Vec::with_capacity(rows.len() * width as usize * 3);
        let mut near: Vec<Option<Near>> = Vec::new();
        let mut last = None;
        for y in rows.start as u32..rows.end as u32 {
            let row = square(step.middle(0, y).1);
            if last != Some(row) {
                near = (0..rooms.across).map(|_| None).collect();
                last = Some(row);
            }
            for x in 0..width {
                let own = *before.get_pixel(x, y);
                let place = step.middle(x, y);
                let quarter = rooms.quarter_at(place);
                let Some(quarter) = quarter.filter(|&quarter| rooms.seen(quarter) != LAND) else {
                    out.extend(own.0);
                    continue;
                };
                let state = rooms.state[quarter];
                let (lift, lit) = match state {
                    FLOOR => (marks.floor, 1.0),
                    SOLID => (marks.solid, 1.0),
                    _ => (1.0, HAZE),
                };
                let more = light
                    .as_ref()
                    .map_or([0; 4], |light| light.get_pixel(x, y).0);
                let bright = f64::from(own.0.into_iter().max().unwrap_or(0)) / 255.0;
                let lift = lift + (1.0 - lift) * bright;
                let mut colour =
                    std::array::from_fn(|n| f64::from(own[n]) * lift + f64::from(more[n]) * lit);
                let column = square(place.0);
                let near = near[column].get_or_insert_with(|| edges.near(column, row));
                if let Some(inside) = inside_line(state, place, near, wide) {
                    colour = mix(colour, marks.wall, step.share(inside));
                }
                out.extend(to_pixel(colour).0);
            }
        }
        out
    });
    *picture =
        RgbImage::from_raw(width, height, rows.concat()).expect("there are bytes for each pixel");
}

/// Draws `rooms` on `picture`, which is the ground of a map of `size` made smaller.
pub(crate) fn draw_on_minimap(rooms: &Rooms, size: (u32, u32), picture: &mut RgbImage) {
    let marks = rooms.style.marks();
    // A pixel of the small minimap, in elmos.
    let one = f64::from(size.0.max(size.1)) / SMALL;
    let step = Step(
        f64::from(size.0) / f64::from(picture.width()),
        f64::from(size.1) / f64::from(picture.height()),
    );
    light_and_lines(picture, step, rooms, size, &marks, LINE * one);
    for spot in &rooms.spots {
        let middle = (spot.x, spot.z);
        let colour = match spot.kind {
            SpotKind::Vent => marks.vent,
            _ => marks.metal,
        };
        for (wide, colour) in [(MARK + RING, DARK), (MARK, colour)] {
            let within = (middle, (wide + 1.0) * one);
            stamp(picture, step, within, colour, |place| {
                wide * one - (place.0 - middle.0).hypot(place.1 - middle.1)
            });
        }
    }
    for (from, to, strip) in rooms.walls.iter().flat_map(|walls| walls.frames()) {
        let long = (to.0 - from.0).hypot(to.1 - from.1);
        let (east, south) = ((to.0 - from.0) / long, (to.1 - from.1) / long);
        let middle = ((from.0 + to.0) / 2.0, (from.1 + to.1) / 2.0);
        // Paint on a floor has the colours of the stripes. Nothing else has a dark ground.
        let ground = (0.0, strip + (1.0 + EDGE) * one, DARK);
        for (near, far, colour) in [ground, (strip, strip + one, marks.door)] {
            stamp(picture, step, (middle, long + far), colour, |place| {
                let (x, z) = (place.0 - middle.0, place.1 - middle.1);
                let (along, away) = ((x * east + z * south).abs(), (z * east - x * south).abs());
                let across = if near > 0.0 {
                    away - near
                } else {
                    f64::INFINITY
                };
                across.min(far - away).min(long / 2.0 - along)
            });
        }
    }
}
