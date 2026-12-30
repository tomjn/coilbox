//! Steel plates that lie over each other, for Metal and Ribbed metal (issue #7452): how each
//! mirrors the sky, its brushing and dirt, the light on its edges, and what is on it.
//!
//! All sizes are in pixels for a cell of [`CELL`]. A picture with a larger side has as many times
//! more cells of noise in it.

use super::{colour, mix, noise, wave, Canvas, Random, Rgb};
use crate::splat::{hash, smoothstep, stretched, unit, value};

/// The pixels of a side of a cell.
pub const CELL: usize = 128;

/// Steel, with no colour of its own, from dark to light.
pub const STEEL: &[Rgb] = &[
    [26.0, 27.0, 28.0],
    [70.0, 72.0, 73.0],
    [114.0, 116.0, 116.0],
    [156.0, 157.0, 155.0],
    [214.0, 214.0, 209.0],
];

/// What is on a plate.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Shape {
    Plain,
    /// A plate over two cells, and one over four, with points to tie things to.
    Long,
    Deck,
    /// Three pipes from west to east.
    Duct,
    /// Bars to walk on, from north to south.
    Grate,
    /// The lid over the place where pipes meet.
    Lid,
    Ribs,
    Tread,
    Vent,
    Hatch,
    /// A row of bolts.
    Strip,
}
use Shape::{Deck, Duct, Grate, Hatch, Lid, Long, Plain, Ribs, Strip, Tread, Vent};

/// The sides of its picture that a plate goes on over. It has no edge there.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Over {
    None,
    WestEast,
    NorthSouth,
}

#[derive(Clone, Copy, Debug)]
pub struct Plate {
    pub x: usize,
    pub y: usize,
    pub width: usize,
    pub height: usize,
    pub tone: f64,
    pub shape: Shape,
    pub over: Over,
    /// Its brushing, its light and its rust go by this.
    pub id: u32,
    /// How high it lies. One below 0 is sunken.
    pub level: i32,
}

impl Plate {
    /// Whether it was brushed from north to south.
    fn is_upright(&self) -> bool {
        match self.over {
            Over::WestEast => false,
            Over::NorthSouth => true,
            Over::None => {
                self.height > self.width || (self.height == self.width && self.id.is_multiple_of(2))
            }
        }
    }

    /// A number of its own from 0 to 1, by what it is for.
    pub fn own(&self, n: i64, seed: u32) -> f64 {
        unit(hash(self.id.into(), n, seed))
    }

    /// The place of a pixel on it, and its size.
    fn place(&self, x: usize, y: usize) -> ([f64; 2], [f64; 2]) {
        (
            [
                x as f64 + 0.5 - self.x as f64,
                y as f64 + 0.5 - self.y as f64,
            ],
            [self.width as f64, self.height as f64],
        )
    }
}

/// A picture of plates.
pub struct Ground {
    pub canvas: Canvas,
    /// The number of the plate on top at each pixel.
    pub top: Vec<usize>,
    /// How far from each pixel its plate ends.
    pub edge: Vec<f64>,
}

/// Which plate is on top at each pixel, and how far from the pixel its plate ends to the west,
/// the east, the north and the south.
fn layout(plates: &[Plate], side: usize, repeats: bool) -> (Vec<usize>, Vec<[f64; 4]>) {
    /// How far the furthest thing at the side of a plate reaches into it.
    const REACH: i64 = 16;
    let mut top = vec![0; side * side];
    for (n, plate) in plates.iter().enumerate() {
        for row in plate.y..plate.y + plate.height {
            top[row * side + plate.x..][..plate.width].fill(n);
        }
    }
    let size = side as i64;
    let end = |n: usize, (dx, dy): (i64, i64), over: Over| {
        let own = top[n];
        let (x, y) = (n as i64 % size, n as i64 / size);
        let stop = (1..REACH).find_map(|far| {
            let (mut x, mut y) = (x + dx * far, y + dy * far);
            if repeats {
                (x, y) = (x.rem_euclid(size), y.rem_euclid(size));
            }
            if !(0..size).contains(&x) || !(0..size).contains(&y) {
                let goes_on = plates[own].over == over;
                return Some(if goes_on { REACH } else { far });
            }
            (top[(y * size + x) as usize] != own).then_some(far)
        });
        stop.unwrap_or(REACH) as f64 - 0.5
    };
    let ends = (0..side * side)
        .map(|n| {
            [
                end(n, (-1, 0), Over::WestEast),
                end(n, (1, 0), Over::WestEast),
                end(n, (0, -1), Over::NorthSouth),
                end(n, (0, 1), Over::NorthSouth),
            ]
        })
        .collect();
    (top, ends)
}

/// What a plate mirrors: other on each plate, and drawn out in lines along its brushing. `line`
/// is a number of each line, from -0.5 to 0.5.
fn mirrored(plate: &Plate, (x, y): (usize, usize), line: f64) -> f64 {
    let ([s, t], [width, height]) = plate.place(x, y);
    let (s, t) = (s / width, t / height);
    // One that goes on over a side leans only across itself, or it would not meet the next.
    match plate.over {
        Over::WestEast => return 0.07 * (2.0 * t - 1.0),
        Over::NorthSouth => return 0.07 * (1.0 - 2.0 * s),
        Over::None => (),
    }
    let [a, b, at, bend] = [1, 2, 3, 4].map(|n| plate.own(n, 41) - 0.5);
    // A light band across the plate, somewhere and with some slope, over a plain slope. Each line
    // starts and ends its light at a place of its own, so the band has no soft side.
    let (along, across) = if plate.is_upright() { (t, s) } else { (s, t) };
    let off = along - 0.5 - 0.7 * at + bend * (across - 0.5) + 0.9 * line;
    let band = smoothstep(0.42, 0.0, off.abs());
    // Plates that fill their picture lie beside their like, where a strong slope would show as a
    // step.
    let is_whole = plate.width >= CELL && plate.height >= CELL;
    let much = if is_whole { 0.65 } else { 1.0 };
    much * (0.3 * (a * (s - 0.5) + b * (t - 0.5)) + 0.15 * (band - 0.45))
}

/// Paints plates, of which a later one lies over those before. `design` is the seed of what is
/// not of a plate.
pub fn ground(
    plates: &[Plate],
    side: usize,
    design: u32,
    colours: &[Rgb],
    repeats: bool,
) -> Ground {
    let (top, ends) = layout(plates, side, repeats);
    let times = (side / CELL) as i64;
    let level_at = |x: i64, y: i64, own: i32| {
        let size = side as i64;
        let is_inside = (0..size).contains(&x) && (0..size).contains(&y);
        if !repeats && !is_inside {
            return own;
        }
        let at = y.rem_euclid(size) * size + x.rem_euclid(size);
        plates[top[at as usize]].level
    };
    let mut canvas = Canvas::of(side, repeats, |u, v, n| {
        let plate = &plates[top[n]];
        let (x, y) = (n % side, n / side);
        let seed = 900 + plate.id * 16;
        let upright = plate.is_upright();
        // Brushed one way: long along it and fine across it.
        let brush = |fine: i64, long: i64, more: u32| {
            let (fine, long) = (fine * times, long * times);
            let cells = if upright { (fine, long) } else { (long, fine) };
            stretched(u, v, cells, seed + more) - 0.5
        };
        let brushed = 0.5 * brush(128, 3, 1) + 0.35 * brush(64, 2, 2) + 0.35 * brush(20, 1, 3);
        // Stains lie along the brushing too, and end with their plate.
        let stain = 0.6 * brush(22, 2, 4) + 0.4 * brush(48, 3, 5);
        let line = 0.6 * brush(64, 1, 6) + 0.4 * brush(26, 1, 7);
        let grain = value(u, v, 128 * times, 78) - 0.5;
        let is_flat = !matches!(plate.shape, Duct | Grate);
        let mut tone = plate.tone + mirrored(plate, (x, y), line);
        tone += (if is_flat { 0.23 } else { 0.05 }) * brushed + 0.09 * stain + 0.03 * grain;
        tone += detail(plate, x, y);

        // Dirt lies in the corners of a plate, and oil a little of it in spots.
        let [west, east, north, south] = ends[n];
        let (across, down) = (west.min(east), north.min(south));
        let corner = (1.0 - smoothstep(1.0, 13.0, across)) * (1.0 - smoothstep(1.0, 13.0, down));
        let dirt = 0.6 + 1.6 * noise(u, v, 6 * times, 3, 79);
        tone -= 0.17 * corner * dirt.clamp(0.0, 1.4);
        tone -= 0.08 * smoothstep(0.26, 0.42, noise(u, v, 9 * times, 3, 1400 + design));

        // The sun is in the south west. A side towards it is lit, and one away from it is dark.
        let uneven = smoothstep(-0.22, 0.14, noise(u, v, 14 * times, 2, 80));
        let strong = 0.55 + 0.45 * plate.own(9, 42);
        let near = |far: f64| (1.5 - far).clamp(0.0, 1.0);
        let to_sun = near(west).max(near(south));
        let from_sun = near(east).max(near(north));
        let (light, shade) = if plate.level < 0 {
            (from_sun, to_sun)
        } else {
            (to_sun, from_sun)
        };
        tone += 0.26 * light * uneven * strong - 0.15 * shade * (0.25 + 0.75 * uneven) * strong;
        // Here and there a length of edge is bare and bright.
        if plate.level >= 0 {
            let worn = smoothstep(0.14, 0.24, noise(u, v, 6 * times, 2, 81));
            tone += 0.2 * worn * (1.0 - smoothstep(0.5, 2.5, across.min(down)));
        }
        // A plate that lies higher throws a shadow to the north east.
        let (column, row) = (x as i64, y as i64);
        let is_higher = |far: i64| level_at(column - far, row + far, plate.level) > plate.level;
        let shadow = (1..=3).find(|&far| is_higher(far));
        let shadow = shadow.map_or(0.0, |far| 1.0 - (far - 1) as f64 / 3.0);
        tone -= 0.12 * shadow;

        let [r, g, b] = colour(colours, tone);
        // Some plates are a little olive, and some a little red.
        let is_plain = plate.over != Over::None || plate.width * plate.height > 5000;
        let kind = if is_plain { 0.5 } else { plate.own(3, 43) };
        let tint = if kind < 0.16 {
            [0.99, 0.985, 0.91]
        } else if kind > 0.86 {
            [1.03, 0.985, 0.94]
        } else {
            [1.0; 3]
        };
        let steel = [r * tint[0], g * tint[1], b * tint[2]];
        let Some((paint, share)) = stripes(plate, (x, y), (u, v), times) else {
            return steel;
        };
        // Paint takes the light and the dirt of the steel under it.
        let lightness = (r + g + b) / 3.0 / 114.0;
        mix(steel, paint.map(|part| part * lightness), share)
    });
    scratches(
        &mut canvas,
        plates,
        &top,
        &mut Random((5000 + design).into()),
    );
    for (n, plate) in plates.iter().enumerate() {
        rivets(&mut canvas, plate, |pixel| top[pixel] == n);
    }
    let edge = ends
        .iter()
        .map(|[west, east, north, south]| west.min(*east).min(*north).min(*south));
    Ground {
        edge: edge.collect(),
        canvas,
        top,
    }
}

/// The band of stripes round a hatch, inside the edge of its plate: the paint at a pixel and how
/// much is left of it.
fn stripes(
    plate: &Plate,
    (x, y): (usize, usize),
    (u, v): (f64, f64),
    times: i64,
) -> Option<(Rgb, f64)> {
    if plate.shape != Hatch {
        return None;
    }
    let ([x, y], [width, height]) = plate.place(x, y);
    let inside = x.min(width - x).min(y).min(height - y);
    if !(3.0..=9.0).contains(&inside) {
        return None;
    }
    let left = smoothstep(-0.16, 0.12, noise(u, v, 13 * times, 4, 91));
    let at = (x + y) / 12.0;
    Some(if at - at.floor() < 0.5 {
        ([150.0, 122.0, 44.0], 0.75 * left)
    } else {
        ([34.0; 3], 0.6 * left)
    })
}

/// A round bar at `q`, from -1 at its side towards the sun to 1: lit there and dark behind.
fn bar(q: f64) -> f64 {
    0.2 * (1.0 - q * q) - 0.17 * q - 0.05
}

/// Half the root of 2, for a turn by 45 degrees.
#[expect(
    clippy::approx_constant,
    reason = "the picture was painted with this, and another would change its bytes"
)]
const TURN: f64 = 0.7071;

/// How much lighter what is on a plate makes it.
fn detail(plate: &Plate, px: usize, py: usize) -> f64 {
    let ([x, y], [width, height]) = plate.place(px, py);
    let inside = x.min(width - x).min(y).min(height - y);
    let part = |at: f64| at - at.floor();
    match plate.shape {
        Plain => 0.0,
        Ribs => {
            const RIM: f64 = 5.0;
            if inside <= RIM {
                return 0.04;
            }
            // Bars of 8 pixels along the shorter side.
            let across = if width >= height { x } else { height - y };
            let q = 2.0 * part((across - RIM) / 8.0) - 1.0;
            let on = smoothstep(0.0, 1.5, inside - RIM);
            on * if q.abs() > 0.76 { -0.2 } else { bar(q / 0.76) }
        }
        Vent => {
            const RIM: f64 = 5.0;
            if inside <= RIM {
                return 0.06;
            }
            // Slats that lie open to the north, dark between them.
            match part((y - RIM) / 7.0) {
                at if at < 0.5 => -0.5,
                at if at < 0.65 => -0.16,
                _ => 0.06,
            }
        }
        Tread => {
            // Short raised bars that lie one way and the other, as on a step.
            let flip = (px / 8 + py / 8).is_multiple_of(2);
            let (dx, dy) = ((px % 8) as f64 - 3.5, (py % 8) as f64 - 3.5);
            let (sum, difference) = ((dx + dy) * TURN, (dx - dy) * TURN);
            let (along, across) = if flip {
                (sum, difference)
            } else {
                (difference, sum)
            };
            let far = (across.abs() - 0.2).max(0.0) + (along.abs() - 2.4).max(0.0);
            let on = (1.4 - far).clamp(0.0, 1.0);
            let is_lit = flip && across <= 0.0;
            on * if is_lit { 0.17 } else { 0.03 } - (1.0 - on) * 0.03
        }
        Hatch => hatch(x - width / 2.0, y - height / 2.0),
        Strip => {
            // Every 16 pixels along it.
            let (along, off) = if width > height {
                (x, y - height / 2.0)
            } else {
                (y, x - width / 2.0)
            };
            let at = along - (along / 16.0).floor() * 16.0 - 8.0;
            let far = (off * off + at * at).sqrt();
            0.16 * (2.4 - far).clamp(0.0, 1.0) - 0.18 * (1.0 - (far - 3.2).abs()).clamp(0.0, 1.0)
        }
        Grate => {
            // Bars across it over the dark, with a rail on each side.
            if x < 4.0 || x > width - 4.0 {
                let is_edge = x < 2.0 || x > width - 1.0;
                return if is_edge { 0.3 } else { 0.2 };
            }
            match y - (y / 8.0).floor() * 8.0 {
                at if at < 3.0 => 0.2,
                at if at < 4.0 => -0.14,
                _ => -0.08,
            }
        }
        Deck => {
            let points = [(44.0, 44.0), (212.0, 44.0), (44.0, 212.0), (212.0, 212.0)];
            points
                .iter()
                .map(|point| tie(x - point.0, y - point.1))
                .sum()
        }
        Long => tie(x - 26.0, y - 64.0) + tie(x - 230.0, y - 64.0),
        Duct => {
            let over = height - y;
            if over < 2.0 || over > height - 2.0 {
                return 0.12;
            }
            // A clamp over them every 32 pixels.
            let on = ((px % 32) as f64 - 16.0).abs() < 2.5;
            let pipes = [(13.0, 7.0), (27.0, 4.0), (38.0, 5.0)].into_iter();
            let mut across = pipes.map(|(middle, radius)| (over - middle) / radius);
            match across.find(|q: &f64| q.abs() <= 1.0) {
                Some(q) => 0.3 + bar(q) + if on { 0.14 } else { 0.0 },
                None if on => 0.12,
                None => -0.06,
            }
        }
        Lid => {
            let (dx, dy) = ((x - width / 2.0).abs(), (y - height / 2.0).abs());
            let out = (dx - (width / 2.0 - 8.0)).max(dy - (height / 2.0 - 8.0));
            match out {
                out if out > 0.0 => -0.06,
                out if out > -1.0 => 0.12,
                _ => 0.0,
            }
        }
    }
}

/// How far a place is to the side of the sun, from -1 to 1, by the way to it from the middle of
/// something round.
fn to_sun(dx: f64, dy: f64, far: f64) -> f64 {
    if far > 0.0 {
        ((dy - dx) * TURN) / far
    } else {
        0.0
    }
}

/// A point to tie things to, let into its plate: a bar over a hollow.
fn tie(dx: f64, dy: f64) -> f64 {
    let far = (dx * dx + dy * dy).sqrt();
    if far > 11.0 {
        return 0.0;
    }
    let hollow = if far > 8.0 {
        0.0
    } else if dy.abs() < 2.2 {
        0.1 - 0.05 * dy
    } else {
        -0.24
    };
    // Its far side is lit, because it lies deeper than the plate.
    hollow - 0.17 * to_sun(dx, dy, far) * (1.5 - (far - 9.0).abs()).clamp(0.0, 1.0)
}

/// A round lid with bolts, a grip and a rim that is lit on the side of the sun.
fn hatch(dx: f64, dy: f64) -> f64 {
    let far = (dx * dx + dy * dy).sqrt();
    if far > 34.0 {
        return -0.16;
    }
    let ring = |at: f64, width: f64| (width / 2.0 + 0.5 - (far - at).abs()).clamp(0.0, 1.0);
    let sun = to_sun(dx, dy, far);
    let mut tone = 0.03 - 0.3 * ring(33.5, 2.0) + (0.14 + 0.16 * sun) * ring(30.0, 3.4)
        - 0.12 * sun * ring(20.0, 1.6);
    // Eight bolts, at the turns of a square and of its corners.
    for (a, b) in [(25.5, 0.0), (0.0, 25.5), (18.0, 18.0), (18.0, -18.0)] {
        for side in [1.0, -1.0] {
            let (x, y) = (dx - a * side, dy - b * side);
            let near = (x * x + y * y).sqrt();
            tone += 0.2 * (2.3 - near).clamp(0.0, 1.0)
                - 0.14 * (1.0 - (near - 3.0).abs()).clamp(0.0, 1.0);
        }
    }
    if far < 17.0 {
        let grip = |across: f64, along: f64| {
            (3.2 - across.abs()).clamp(0.0, 1.0) * (13.0 - along.abs()).clamp(0.0, 1.0)
        };
        tone += grip(dx, dy).max(grip(dy, dx)) * 0.13 - 0.05;
    }
    tone
}

/// Fine lines, each of which ends with its plate.
fn scratches(canvas: &mut Canvas, plates: &[Plate], top: &[usize], random: &mut Random) {
    let side = canvas.side;
    let times = side / CELL;
    let far = side as f64 - 8.0;
    for _ in 0..60 * times * times {
        let at = (random.within(8.0, far), random.within(8.0, far));
        let own = top[at.1 as usize * side + at.0 as usize];
        let (dx, dy) = random.direction();
        // Most lie more or less as the plate was brushed.
        let way = if plates[own].height > plates[own].width {
            (dx * 0.2, dy)
        } else {
            (dx, dy * 0.2)
        };
        let long = (way.0 * way.0 + way.1 * way.1).sqrt().max(0.01);
        let way = (way.0 / long, way.1 / long);
        let size = random.next();
        let light = if random.next() < 0.75 { 0.95 } else { 0.15 };
        let share = random.within(0.08, 0.34);
        canvas.line(at, way, 5.0 + 34.0 * size * size, 0.35, |along, pixel| {
            let share = if top[pixel] == own {
                share * wave(along)
            } else {
                0.0
            };
            (colour(STEEL, light), share)
        });
    }
}

/// Rows of them along the two shorter sides of a plate. `is_own` answers whether the plate is on
/// top at a pixel.
fn rivets(canvas: &mut Canvas, plate: &Plate, is_own: impl Fn(usize) -> bool) {
    const INSET: f64 = 5.0;
    let has_room = plate.width >= 24 && plate.height >= 24;
    if plate.over != Over::None || !matches!(plate.shape, Plain | Deck | Long) || !has_room {
        return;
    }
    // About half of the plain ones have them.
    if plate.shape == Plain && plate.own(5, 44) < 0.4 {
        return;
    }
    let side = canvas.side;
    let (x, y) = (plate.x as f64, plate.y as f64);
    let (width, height) = (plate.width as f64, plate.height as f64);
    let upright = height > width;
    let (long, short) = if upright {
        (height, width)
    } else {
        (width, height)
    };
    let count = ((short - 2.0 * INSET) / 9.0).floor() as usize;
    for n in 0..=count {
        let across = INSET + ((short - 2.0 * INSET) * n as f64) / count as f64;
        for along in [INSET, long - INSET] {
            let at = if upright {
                (x + across, y + along)
            } else {
                (x + along, y + across)
            };
            // All of it has to be on its plate, and not at a side of the picture.
            let around = [(-3.0, -3.0), (3.0, -3.0), (-3.0, 3.0), (3.0, 3.0)];
            let is_whole = around.iter().all(|(dx, dy)| {
                let (x, y) = (at.0 + dx, at.1 + dy);
                let on = |at: f64| (0.0..side as f64).contains(&at);
                on(x) && on(y) && is_own(y as usize * side + x as usize)
            });
            if is_whole {
                rivet(canvas, at);
            }
        }
    }
}

fn rivet(canvas: &mut Canvas, at: (f64, f64)) {
    canvas.put(at, 3.0, |x, y, _, _| {
        let far = (x * x + y * y).sqrt();
        let on = (2.1 - far).clamp(0.0, 1.0);
        // Lit on the side of the sun, with its shadow on the other.
        if on > 0.0 {
            return Some((colour(STEEL, 0.62 + 0.14 * (y - x)), 0.75 * on));
        }
        let shade = (3.2 - far).clamp(0.0, 1.0) * if x > y { 0.4 } else { 0.0 };
        (shade > 0.0).then(|| (colour(STEEL, 0.08), shade))
    });
}
