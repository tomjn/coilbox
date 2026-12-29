//! Ribbed metal, for slopes (issue #7452): the side of a ship or a platform, in the steel of the
//! deck but darker.

use super::plates::{ground, Over, Plate, Shape};
use super::{Rgb, SIDE};

/// Colours from dark to light.
const DARK: &[Rgb] = &[
    [20.0, 21.0, 22.0],
    [50.0, 52.0, 53.0],
    [80.0, 82.0, 82.0],
    [112.0, 113.0, 112.0],
    [172.0, 172.0, 168.0],
];

/// Long ribbed panels with a strip of bolts between them, in a quarter of the picture: where
/// each starts, how high it is, its tone and what it is.
const LONG: [(usize, usize, f64, Shape); 4] = [
    (0, 112, 0.5, Shape::Ribs),
    (112, 16, 0.55, Shape::Strip),
    (128, 112, 0.48, Shape::Ribs),
    (240, 16, 0.55, Shape::Strip),
];

/// Four walls look four ways, so in half of the quarters all lies the other way.
fn plates() -> Vec<Plate> {
    const HALF: usize = SIDE / 2;
    let quarters = (0..4).flat_map(|quarter| LONG.map(|one| (quarter, one)));
    let plate = |((quarter, (from, high, tone, shape)), id): ((usize, _), u32)| {
        let (left, top) = (quarter % 2 * HALF, quarter / 2 * HALF);
        let (x, y, width, height) = if matches!(quarter, 1 | 2) {
            (left + from, top, high, HALF)
        } else {
            (left, top + from, HALF, high)
        };
        Plate {
            x,
            y,
            width,
            height,
            tone,
            shape,
            over: Over::None,
            id,
            level: (shape == Shape::Strip).into(),
        }
    };
    quarters.zip(600..).map(plate).collect()
}

pub fn metal_ribs() -> Vec<u8> {
    let mut canvas = ground(&plates(), SIDE, 40, DARK, true).canvas;
    canvas.level(40, 0.8, [80.0, 82.0, 82.0]);
    canvas.bytes()
}
