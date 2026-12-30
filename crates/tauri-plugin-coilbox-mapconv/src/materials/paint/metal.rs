//! The picture of Metal (issue #7452), a grid of cells for a floor of plates that does not
//! repeat. `material_cells.rs` picks the cell for each place on the ground.
//!
//! A row is a state, which says which corners of the cell are rusty, and a column is a design.
//! Every cell has the same pieces at its sides: a quarter of the plate on each corner of the
//! grid, and a part of the plate across each side. So any two cells fit, and no line shows
//! where they meet. What crosses a side has the same tone, seeds and roll in every cell, and
//! has something of its design only as far as [`inner`] lets it.

use std::thread;

use super::{colour, mix, noise, wave, Canvas, Random, Rgb};
use crate::material_cells::CELLS;
use crate::splat::{hash, smooth, smoothstep, stretched, unit, value};

/// The pixels of a side of a cell.
const CELL: usize = 128;

/// The pixels of a side.
pub const SIDE: usize = CELL * CELLS as usize;

/// Colours from dark to light.
const METAL: &[Rgb] = &[
    [34.0, 37.0, 40.0],
    [78.0, 83.0, 87.0],
    [112.0, 117.0, 120.0],
    [146.0, 150.0, 151.0],
    [196.0, 198.0, 196.0],
];
const RUST: &[Rgb] = &[
    [50.0, 41.0, 37.0],
    [84.0, 61.0, 49.0],
    [112.0, 78.0, 59.0],
    [136.0, 101.0, 78.0],
];
const GRIME: Rgb = [40.0, 41.0, 41.0];

/// How far the plate on a corner of the grid reaches west and north of it, and how far east
/// and south.
const BEFORE: usize = 16;
const AFTER: usize = 24;

/// What is on a plate.
#[derive(Clone, Copy, PartialEq)]
enum Shape {
    Plain,
    Ribs,
    Hatch,
    Vent,
}
use Shape::{Hatch, Plain, Ribs, Vent};

/// A plate as it lies in a cell.
#[derive(Clone, Copy)]
struct Plate {
    /// Its west and north side, its width and its height.
    lie: [usize; 4],
    tone: f64,
    shape: Shape,
    /// One below [`FIRST_OWN`] crosses a side, and is alike in every cell.
    id: u32,
    /// How much lighter it is further into the cell.
    drift: f64,
}

impl Plate {
    /// Whether it is longer from north to south. The parts of a plate on a corner have other
    /// sides each, so all count as longer from west to east.
    fn is_tall(&self) -> bool {
        let [_, _, width, height] = self.lie;
        height > width && self.id != ON_CORNER
    }
}

/// The id of the first plate that is a design's own.
const FIRST_OWN: u32 = 8;
/// That of the plates on the corners.
const ON_CORNER: u32 = 3;

struct Design {
    /// How far the plates across the west, east, north and south side reach in. With 0 the
    /// design ends its own plate at the side.
    sides: [usize; 4],
    /// Which plates on the corners there are: north west, north east, south west and south
    /// east.
    corners: [u8; 4],
    /// How much lighter the plates across the sides get further in, in the order of `sides`.
    drift: [f64; 4],
    /// The plates that cover the rest. A later one lies over the ones before.
    own: &'static [Plate],
}

const fn plate(lie: [usize; 4], tone: f64, shape: Shape) -> Plate {
    Plate {
        lie,
        tone,
        shape,
        id: 0,
        drift: 0.0,
    }
}

const WHOLE: [usize; 4] = [0, 0, CELL, CELL];

#[rustfmt::skip]
const DESIGNS: [Design; CELLS as usize] = [
    Design { sides: [56, 0, 16, 0], corners: [1, 1, 1, 0], drift: [0.03, -0.02, 0.0, 0.0], own: &[plate(WHOLE, 0.42, Plain)] },
    Design { sides: [0, 60, 0, 36], corners: [0, 1, 1, 1], drift: [0.0, 0.03, 0.0, -0.03], own: &[plate(WHOLE, 0.58, Plain)] },
    Design { sides: [24, 0, 56, 0], corners: [1, 0, 1, 1], drift: [-0.03, 0.0, 0.04, 0.0], own: &[plate(WHOLE, 0.5, Plain)] },
    Design { sides: [0, 24, 0, 60], corners: [1, 1, 0, 1], drift: [0.0, 0.0, 0.02, -0.02], own: &[plate(WHOLE, 0.36, Plain)] },
    Design { sides: [36, 24, 0, 48], corners: [1, 1, 1, 1], drift: [0.02, 0.02, 0.0, 0.03], own: &[plate(WHOLE, 0.6, Plain)] },
    Design { sides: [64, 0, 0, 0], corners: [1, 0, 0, 1], drift: [0.04, 0.0, 0.0, 0.0], own: &[plate(WHOLE, 0.45, Plain)] },
    Design { sides: [0, 0, 60, 24], corners: [0, 1, 1, 0], drift: [0.0, 0.0, -0.03, 0.02], own: &[plate(WHOLE, 0.55, Plain)] },
    Design { sides: [24, 56, 16, 0], corners: [1, 1, 1, 1], drift: [0.0, -0.03, 0.0, 0.0], own: &[plate(WHOLE, 0.57, Plain)] },
    Design { sides: [24, 36, 48, 0], corners: [1, 1, 1, 1], drift: [0.0, 0.04, -0.02, 0.0], own: &[plate(WHOLE, 0.37, Plain)] },
    // Two plates.
    Design { sides: [24, 0, 16, 36], corners: [1, 1, 1, 1], drift: [0.02, 0.0, 0.0, -0.02], own: &[plate([0, 0, 80, 128], 0.38, Plain), plate([80, 0, 48, 128], 0.58, Plain)] },
    Design { sides: [0, 24, 0, 24], corners: [1, 0, 1, 1], drift: [0.0, -0.02, 0.0, 0.02], own: &[plate([0, 0, 128, 64], 0.59, Plain), plate([0, 64, 128, 64], 0.39, Plain)] },
    Design { sides: [48, 0, 24, 0], corners: [1, 1, 0, 0], drift: [-0.02, 0.0, 0.03, 0.0], own: &[plate([0, 0, 128, 76], 0.4, Plain), plate([0, 76, 128, 52], 0.57, Plain)] },
    // Ribbed panels.
    Design { sides: [24, 24, 16, 24], corners: [1, 1, 1, 1], drift: [0.0, 0.0, 0.0, 0.0], own: &[plate(WHOLE, 0.47, Ribs)] },
    Design { sides: [0, 40, 40, 0], corners: [1, 1, 1, 1], drift: [0.0, 0.0, 0.02, 0.0], own: &[plate(WHOLE, 0.52, Plain), plate([0, 40, 88, 48], 0.44, Ribs)] },
    // A round hatch, and a vent.
    Design { sides: [24, 24, 16, 24], corners: [1, 1, 1, 1], drift: [0.02, 0.0, 0.0, 0.0], own: &[plate(WHOLE, 0.48, Hatch)] },
    Design { sides: [40, 0, 24, 24], corners: [1, 1, 1, 0], drift: [0.0, 0.0, 0.0, 0.02], own: &[plate(WHOLE, 0.5, Plain), plate([56, 40, 56, 40], 0.42, Vent)] },
];

/// The plates of a design, from the bottom to the top.
fn plates(design: u32) -> Vec<Plate> {
    const END: usize = CELL - BEFORE;
    const LONG: usize = END - AFTER;
    let Design {
        sides: [west, east, north, south],
        corners,
        drift,
        own,
    } = &DESIGNS[design as usize];
    let crossing = [
        (1, [0, AFTER, *west, LONG], 0.5),
        (1, [CELL - east, AFTER, *east, LONG], 0.5),
        (2, [AFTER, 0, LONG, *north], 0.445),
        (2, [AFTER, CELL - south, LONG, *south], 0.445),
    ];
    let crossing = crossing.into_iter().zip(drift);
    let crossing = crossing.map(|((id, lie, tone), &drift)| Plate {
        id,
        drift,
        ..plate(lie, tone, Plain)
    });
    let on_corners = [
        [0, 0, AFTER, AFTER],
        [END, 0, BEFORE, AFTER],
        [0, END, AFTER, BEFORE],
        [END, END, BEFORE, BEFORE],
    ];
    let on_corners = on_corners.into_iter().zip(corners);
    let on_corners = on_corners.filter(|&(_, &there)| there == 1);
    let on_corners = on_corners.map(|(lie, _)| Plate {
        id: ON_CORNER,
        ..plate(lie, 0.47, Plain)
    });
    let own = own.iter().zip(FIRST_OWN + design * 4..);
    own.map(|(&plate, id)| Plate { id, ..plate })
        .chain(crossing.filter(|plate| plate.lie[2] > 0 && plate.lie[3] > 0))
        .chain(on_corners)
        .collect()
}

/// The number of the plate on top at each pixel, and how far the next plate or the side of the
/// cell is.
fn layout(plates: &[Plate]) -> (Vec<usize>, Vec<f64>) {
    /// How far the furthest thing at the edge of a plate reaches into it.
    const REACH: i64 = 14;
    let mut top = vec![0; CELL * CELL];
    for (n, plate) in plates.iter().enumerate() {
        let [x, y, width, height] = plate.lie;
        for row in y..y + height {
            top[row * CELL + x..][..width].fill(n);
        }
    }
    let side = CELL as i64;
    let far = |n: usize| {
        let own = top[n];
        let (x, y) = (n as i64 % side, n as i64 / side);
        let ways = [(-1, 0), (1, 0), (0, -1), (0, 1)].into_iter();
        let ends = ways.filter_map(|(dx, dy)| {
            let beside = |far: i64| {
                let (x, y) = (x + dx * far, y + dy * far);
                let is_inside = (0..side).contains(&x) && (0..side).contains(&y);
                is_inside.then(|| top[(y * side + x) as usize])
            };
            let end = (1..REACH).find(|&far| beside(far) != Some(own))?;
            // One that crosses the side goes on there.
            let goes_on = beside(end).is_none() && plates[own].id < FIRST_OWN;
            (!goes_on).then_some(end)
        });
        ends.min().unwrap_or(REACH) as f64 - 0.5
    };
    let edge = (0..CELL * CELL).map(far).collect();
    (top, edge)
}

/// How much a pixel has of what is a design's own, from 0 at the sides to 1.
fn inner(n: usize) -> f64 {
    let (x, y) = (n % CELL, n / CELL);
    let near = x.min(CELL - 1 - x).min(y).min(CELL - 1 - y);
    smoothstep(0.0, 30.0, near as f64)
}

/// How much lighter the shape on a plate makes the place `x`, `y` in the cell.
fn detail(plate: &Plate, x: f64, y: f64) -> f64 {
    let [left, top, width, height] = plate.lie.map(|side| side as f64);
    let (x, y) = (x - left, y - top);
    match plate.shape {
        Plain => 0.0,
        Ribs | Vent => {
            // What lies on top of a plate as large as the cell hides its sides.
            let rim = if plate.lie[2] == CELL { 34.0 } else { 7.0 };
            let across = (x - rim).min(width - rim - x);
            let inside = across.min(y - rim).min(height - rim - y);
            if inside <= 0.0 {
                return 0.0;
            }
            let on = smoothstep(0.0, 2.0, inside);
            if plate.shape == Vent {
                let at = (y - rim) / 6.0;
                return on * if at - at.floor() < 0.55 { -0.17 } else { 0.05 };
            }
            // Each rib is round, by a parabola, with a dark line between it and the next.
            let at = (x - rim) / 8.0;
            let off = 2.0 * (at - at.floor()) - 1.0;
            on * (0.07 - 0.17 * off * off)
        }
        Hatch => {
            const RADIUS: f64 = 27.0;
            let (dx, dy) = (x - width / 2.0, y - height / 2.0);
            let far = (dx * dx + dy * dy).sqrt();
            if far > RADIUS + 1.0 {
                return 0.0;
            }
            let ring = |at: f64, width: f64| (width / 2.0 + 0.5 - (far - at).abs()).clamp(0.0, 1.0);
            let bar = |off: f64| (2.0 - off.abs()).clamp(0.0, 1.0);
            let grip = if far < 13.0 {
                bar(dx).max(bar(dy))
            } else {
                0.0
            };
            let rim = 0.03 - 0.26 * ring(RADIUS - 0.5, 1.6) + 0.07 * ring(RADIUS - 2.6, 1.4);
            rim - 0.1 * ring(14.0, 1.4) - 0.09 * grip
        }
    }
}

/// The ground of a design without rust, and how far the edge of a plate is from each pixel.
fn clean(design: u32) -> (Canvas, Vec<f64>) {
    let plates = plates(design);
    let (top, edge) = layout(&plates);
    let mut canvas = Canvas::of(CELL, false, |u, v, n| {
        let plate = &plates[top[n]];
        let seed = 900 + plate.id * 16;
        let [_, _, width, height] = plate.lie;
        let upright = plate.is_tall() || (height == width && plate.id.is_multiple_of(2));
        // Rolled one way: long along it and fine across it.
        let roll = |fine, long, more| {
            let cells = if upright { (fine, long) } else { (long, fine) };
            stretched(u, v, cells, seed + more) - 0.5
        };
        let brushed = 0.6 * roll(128, 3, 1) + 0.4 * roll(64, 5, 2);
        let own = inner(n);
        let stain = noise(u, v, 5, 4, 77) * (1.0 - own) + noise(u, v, 5, 4, 1000 + design) * own;
        let grain = value(u, v, 128, 78) - 0.5;
        let near = edge[n];
        let grime = (1.0 - smoothstep(1.0, 12.0, near)) * (0.55 + 0.9 * noise(u, v, 8, 3, 79));
        let seam = 1.0 - smoothstep(0.4, 1.5, near);
        let lip = smoothstep(1.2, 2.0, near) * (1.0 - smoothstep(2.0, 3.6, near));
        let mut tone = plate.tone + plate.drift * own;
        tone += 0.13 * brushed + 0.24 * stain + 0.035 * grain - 0.11 * grime;
        tone += detail(plate, u * CELL as f64, v * CELL as f64);
        tone += 0.07 * lip - 0.3 * seam;
        // A few plates are a little warmer.
        let is_warm = plate.id >= FIRST_OWN && unit(hash(plate.id.into(), 3, 5)) < 0.3;
        let warm = if is_warm { 3.0 } else { 0.0 };
        let [red, green, blue] = colour(METAL, tone);
        [red + warm, green + warm * 0.4, blue - warm]
    });
    let random = &mut Random((5000 + design).into());
    scratches(&mut canvas, &plates, &top, random);
    for (n, plate) in plates.iter().enumerate() {
        rivets(&mut canvas, plate, |pixel| top[pixel] == n);
    }
    (canvas, edge)
}

/// Fine lines, each of which ends with its plate.
fn scratches(canvas: &mut Canvas, plates: &[Plate], top: &[usize], random: &mut Random) {
    let far = CELL as f64 - 10.0;
    for _ in 0..46 {
        let at = (random.within(10.0, far), random.within(10.0, far));
        let own = top[at.1 as usize * CELL + at.0 as usize];
        let (dx, dy) = random.direction();
        // Most lie more or less as the plate was rolled.
        let way = if plates[own].is_tall() {
            (dx * 0.25, dy)
        } else {
            (dx, dy * 0.25)
        };
        let long = (way.0 * way.0 + way.1 * way.1).sqrt().max(0.01);
        let way = (way.0 / long, way.1 / long);
        let size = random.next();
        let light = if random.next() < 0.65 { 0.85 } else { 0.2 };
        let share = random.within(0.08, 0.3);
        canvas.line(at, way, 5.0 + 30.0 * size * size, 0.35, |along, pixel| {
            let share = if top[pixel] == own { share } else { 0.0 };
            (colour(METAL, light), share * wave(along))
        });
    }
}

/// One at each corner of a plate that is not hidden, and between those of a long side. `is_own`
/// answers whether the plate is on top at a pixel.
fn rivets(canvas: &mut Canvas, plate: &Plate, is_own: impl Fn(usize) -> bool) {
    const INSET: f64 = 7.0;
    let [x, y, width, height] = plate.lie;
    if plate.id == ON_CORNER || width < 24 || height < 24 {
        return;
    }
    // Each with whether it is halfway along.
    let places = |from: usize, size: usize| {
        let (from, size) = (from as f64, size as f64);
        let ends = [(from + INSET, false), (from + size - INSET, false)];
        let middle = (size > 60.0).then_some((from + size / 2.0, true));
        ends.into_iter().chain(middle)
    };
    for (y, halfway_down) in places(y, height) {
        for (x, halfway_across) in places(x, width) {
            // All of it has to be on its plate, and not at a side of the cell.
            let around = [(-4.0, -4.0), (4.0, -4.0), (-4.0, 4.0), (4.0, 4.0)];
            let is_whole = around.iter().all(|(dx, dy)| {
                let (x, y) = (x + dx, y + dy);
                let on = |at: f64| (0.0..CELL as f64).contains(&at);
                on(x) && on(y) && is_own(y as usize * CELL + x as usize)
            });
            if is_whole && !(halfway_down && halfway_across) {
                rivet(canvas, (x, y));
            }
        }
    }
}

fn rivet(canvas: &mut Canvas, at: (f64, f64)) {
    canvas.put(at, 4.0, |x, y, under, _| {
        let far = (x * x + y * y).sqrt();
        let on = (2.0 - far).clamp(0.0, 1.0);
        if on > 0.0 {
            return Some((mix(under, colour(METAL, 0.8), 0.35), on));
        }
        let shade = (2.9 - far).clamp(0.0, 1.0) * 0.4;
        (shade > 0.0).then(|| (colour(METAL, 0.12), shade))
    });
}

/// Where rust is and how it looks on a design, which all its states share.
struct Rust {
    blot: Vec<f64>,
    flakes: Vec<f64>,
}

impl Rust {
    fn of(design: u32) -> Self {
        // The first is for the sides, alike in all cells, and the second is the design's own.
        let blended = |shared: &dyn Fn(f64, f64) -> f64, own: &dyn Fn(f64, f64) -> f64| {
            let place = |n: usize| (n as f64 + 0.5) / CELL as f64;
            let at = |n: usize| {
                let (u, v, share) = (place(n % CELL), place(n / CELL), inner(n));
                shared(u, v) * (1.0 - share) + own(u, v) * share
            };
            (0..CELL * CELL).map(at).collect()
        };
        Self {
            // This seed is among the most even along the sides, with a mean there of 0.08.
            // Another would leave a hole or a spot at the same place of every side.
            blot: blended(&|u, v| noise(u, v, 4, 4, 938) - 0.08, &|u, v| {
                noise(u, v, 3, 5, 2000 + design)
            }),
            flakes: blended(&|u, v| noise(u, v, 9, 5, 72), &|u, v| {
                noise(u, v, 9, 5, 3000 + design)
            }),
        }
    }

    /// How much there is on a pixel in a state, from 0 to 1. At the sides it goes by the state
    /// alone. `edge` is how far the edge of a plate is.
    fn at(&self, state: u32, n: usize, edge: f64) -> f64 {
        if state == 0 {
            return 0.0;
        }
        let place = |n: usize| smooth((n as f64 + 0.5) / CELL as f64);
        let (fx, fy) = (place(n % CELL), place(n / CELL));
        let corner = |n: u32| f64::from((state >> n) & 1);
        let top = corner(0) + (corner(1) - corner(0)) * fx;
        let bottom = corner(2) + (corner(3) - corner(2)) * fx;
        let near = top + (bottom - top) * fy;
        // It starts at the seams.
        let seams = 0.12 * (1.0 - smoothstep(1.0, 10.0, edge)) * inner(n);
        let much = 1.3 * near - 0.5 + 2.1 * self.blot[n] + seams;
        smoothstep(0.0, 0.95, much) * smoothstep(0.0, 0.2, near)
    }
}

/// The bytes of all 16 cells of a design, one state after the other.
fn cells(design: u32) -> Vec<u8> {
    let (canvas, edge) = clean(design);
    let rust = Rust::of(design);
    let rusted = |state: u32| {
        Canvas::of(CELL, false, |_, _, n| {
            let under = canvas.pixels[n];
            let on = rust.at(state, n, edge[n]);
            if on == 0.0 {
                return under;
            }
            // Its middle is darker than its edge, and the plate under it shows through.
            let light = (under[0] + under[1] + under[2]) / 3.0 - 108.0;
            let tone = 0.58 + 0.9 * rust.flakes[n] - 0.16 * on + light * 0.009;
            mix(mix(under, GRIME, 0.15 * on), colour(RUST, tone), 0.56 * on)
        })
    };
    (0..CELLS).flat_map(|state| rusted(state).bytes()).collect()
}

pub fn metal() -> Vec<u8> {
    let designs: Vec<Vec<u8>> = thread::scope(|scope| {
        let each: Vec<_> = (0..CELLS)
            .map(|design| scope.spawn(move || cells(design)))
            .collect();
        let each = each.into_iter();
        each.map(|one| one.join().expect("a design can be painted"))
            .collect()
    });
    let line = CELL * 3;
    (0..SIDE)
        .flat_map(|row| {
            designs
                .iter()
                .flat_map(move |all| &all[row * line..][..line])
        })
        .copied()
        .collect()
}

#[cfg(test)]
mod tests;
