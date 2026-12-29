//! Ribbed metal, for slopes (issue #7452).

use super::{colour, noise, Canvas, Rgb, SIDE};
use crate::splat::{hash, smoothstep, stretched, unit, value};

/// Colours from dark to light, darker than those of the plates of Metal.
const DARK: &[Rgb] = &[
    [20.0, 22.0, 24.0],
    [48.0, 51.0, 54.0],
    [74.0, 78.0, 81.0],
    [100.0, 104.0, 106.0],
    [140.0, 143.0, 143.0],
];

/// The sides of a panel with ribs, and how far a place is into it.
struct Panel {
    size: (f64, f64),
    at: (f64, f64),
    id: u32,
    /// Whether its ribs run north and south.
    upright: bool,
}

/// The panel at a pixel of the picture. Each block of 128 by 128 is one panel, or two beside or
/// over each other. A slope is seen from the side, where the ribs that go down it read as ribs
/// and those along it are drawn out. So neighbours have them the other way.
fn panel(x: f64, y: f64) -> Panel {
    const BLOCK: f64 = 128.0;
    const HALF: f64 = BLOCK / 2.0;
    let (column, row) = ((x / BLOCK).floor(), (y / BLOCK).floor());
    let (x, y) = (x - column * BLOCK, y - row * BLOCK);
    let (column, row) = (column as i64, row as i64);
    let kind = (column + 2 * row) % 4;
    let (size, at, part, upright) = match kind {
        1 => ((HALF, BLOCK), (x % HALF, y), (x / HALF) as i64, x < HALF),
        3 => ((BLOCK, HALF), (x, y % HALF), (y / HALF) as i64, y >= HALF),
        _ => ((BLOCK, BLOCK), (x, y), 0, kind == 0),
    };
    Panel {
        size,
        at,
        id: hash(column * 2 + part, row, 861),
        upright,
    }
}

pub fn metal_ribs() -> Vec<u8> {
    /// The pixels from one rib to the next, and from the edge of a panel to the first.
    const RIB: f64 = 12.0;
    const FIRST: f64 = 10.0;
    let side = SIDE as f64;
    let mut canvas = Canvas::new(|u, v, _| {
        let Panel {
            size: (width, height),
            at: (x, y),
            id,
            upright,
        } = panel(u * side, v * side);
        let edge = x.min(width - x).min(y).min(height - y);
        let seam = 1.0 - smoothstep(0.4, 1.9, edge);
        let lip = smoothstep(1.4, 2.4, edge) * (1.0 - smoothstep(2.4, 4.0, edge));
        let grain = value(u, v, 512, 812) - 0.5;
        let worn = noise(u, v, 24, 5, 813);
        let grime = (1.0 - smoothstep(1.0, 14.0, edge)) * (0.5 + noise(u, v, 40, 3, 814));
        let rolled = if upright { (512, 16) } else { (16, 512) };
        let brushed = stretched(u, v, rolled, 815) - 0.5;
        let own = 0.52 + 0.1 * (unit(id) - 0.5);
        let mut tone = own + 0.06 * grain + 0.08 * brushed + 0.22 * worn - 0.22 * grime;
        // Each rib has round ends, by the distance to its middle line.
        let (along, across, long, wide) = if upright {
            (y, x, height, width)
        } else {
            (x, y, width, height)
        };
        let count = (wide - 2.0 * FIRST) / RIB;
        let whole = count.floor();
        let n = ((across - FIRST) / RIB).floor().clamp(0.0, whole - 1.0);
        let spare = (count - whole) * RIB * 0.5;
        let off = across - (FIRST + spare + (n + 0.5) * RIB);
        let past = (FIRST + 5.0 - along).max(along - (long - FIRST - 5.0));
        let past = past.max(0.0);
        let far = (off * off + past * past).sqrt();
        let on = (5.0 - far).clamp(0.0, 1.0);
        let rim = (1.0 - (far - 5.2).abs() / 1.2).clamp(0.0, 1.0);
        tone += on * (0.13 - 0.007 * far * far) - 0.2 * rim;
        colour(DARK, tone - 0.34 * seam + 0.09 * lip)
    });
    canvas.level(24, 0.9, [75.0, 78.0, 80.0]);
    canvas.bytes()
}
