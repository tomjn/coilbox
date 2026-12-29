//! Paints coilbox's own ground materials, each a picture of [`SIDE`] by [`SIDE`] pixels that
//! repeats without a seam (issue #7358).
//!
//! The bytes have to be the same on every computer, because a project keeps a copy that is
//! named by them. So there is no sine, power or exponential here. Those come from the
//! system's own library, and only the root of a number is exact everywhere.
//!
//! A map repeats a picture many times, and the eye finds what is only once in it. So
//! [`Canvas::level`] takes out what is lighter or darker over a large part of the picture.

use crate::splat::{hash, smooth, smoothstep, unit, value, voronoi, Cell};

/// The pixels of a side.
pub const SIDE: usize = 512;

type Rgb = [f64; 3];

/// Colours from dark to light. Those of all but snow and metal are from the Temperate terrain
/// tiles (`MATERIALS` in `src/mapconv/ownTiles/paint.ts`), so that a tile sits well on ground
/// that is covered with them.
const GRASS: &[Rgb] = &[
    [26.0, 38.0, 20.0],
    [45.0, 66.0, 28.0],
    [70.0, 98.0, 38.0],
    [98.0, 126.0, 50.0],
    [140.0, 158.0, 78.0],
];
const DRY_GRASS: &[Rgb] = &[
    [58.0, 52.0, 28.0],
    [104.0, 96.0, 50.0],
    [146.0, 134.0, 76.0],
    [188.0, 174.0, 114.0],
];
const SOIL: &[Rgb] = &[
    [48.0, 37.0, 26.0],
    [84.0, 65.0, 45.0],
    [116.0, 91.0, 63.0],
    [150.0, 124.0, 90.0],
];
const ROCK: &[Rgb] = &[
    [42.0, 38.0, 35.0],
    [84.0, 76.0, 67.0],
    [122.0, 111.0, 98.0],
    [156.0, 147.0, 134.0],
    [190.0, 184.0, 172.0],
];
const SAND: &[Rgb] = &[
    [120.0, 102.0, 72.0],
    [168.0, 147.0, 104.0],
    [204.0, 186.0, 140.0],
    [224.0, 210.0, 168.0],
];
const SEABED: &[Rgb] = &[
    [28.0, 46.0, 50.0],
    [48.0, 70.0, 70.0],
    [78.0, 94.0, 82.0],
    [112.0, 116.0, 90.0],
    [146.0, 134.0, 98.0],
];
const SNOW: &[Rgb] = &[
    [168.0, 186.0, 208.0],
    [206.0, 217.0, 230.0],
    [230.0, 236.0, 242.0],
    [252.0, 252.0, 250.0],
];
const METAL: &[Rgb] = &[
    [34.0, 37.0, 40.0],
    [78.0, 83.0, 87.0],
    [112.0, 117.0, 120.0],
    [146.0, 150.0, 151.0],
    [196.0, 198.0, 196.0],
];

fn mix(a: Rgb, b: Rgb, share: f64) -> Rgb {
    std::array::from_fn(|c| a[c] + (b[c] - a[c]) * share)
}

/// The colour at `tone`, from 0 for the first of `colours` to 1 for the last.
fn colour(colours: &[Rgb], tone: f64) -> Rgb {
    let at = tone.clamp(0.0, 1.0) * (colours.len() - 1) as f64;
    let first = (at as usize).min(colours.len() - 2);
    mix(colours[first], colours[first + 1], at - first as f64)
}

/// Numbers that look random and are the same each time.
struct Random(u64);

impl Random {
    /// One from 0 to 1.
    fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut n = self.0;
        n = (n ^ (n >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        n = (n ^ (n >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        ((n ^ (n >> 31)) >> 11) as f64 / (1u64 << 53) as f64
    }

    fn within(&mut self, low: f64, high: f64) -> f64 {
        low + (high - low) * self.next()
    }

    fn place(&mut self) -> (f64, f64) {
        let side = SIDE as f64;
        (self.within(0.0, side), self.within(0.0, side))
    }

    /// One pixel in any direction.
    fn direction(&mut self) -> (f64, f64) {
        loop {
            let (x, y) = (self.within(-1.0, 1.0), self.within(-1.0, 1.0));
            let length = (x * x + y * y).sqrt();
            if (0.1..=1.0).contains(&length) {
                return (x / length, y / length);
            }
        }
    }

    /// A grain for each pixel, from half under 0 to half over it.
    fn grains(&mut self) -> Vec<f64> {
        (0..SIDE * SIDE).map(|_| self.next() - 0.5).collect()
    }
}

/// The mean of the pixels within `radius` of each one in its row, or in its column, across the
/// edges.
fn box_blur(from: &[f64], radius: usize, in_rows: bool) -> Vec<f64> {
    let at = |line: usize, n: usize| {
        let n = n % SIDE;
        if in_rows {
            line * SIDE + n
        } else {
            n * SIDE + line
        }
    };
    let mut out = vec![0.0; from.len()];
    let count = (2 * radius + 1) as f64;
    for line in 0..SIDE {
        let mut sum: f64 = (0..=2 * radius).map(|n| from[at(line, n)]).sum();
        for n in 0..SIDE {
            out[at(line, n + radius)] = sum / count;
            sum += from[at(line, n + 2 * radius + 1)] - from[at(line, n)];
        }
    }
    out
}

struct Canvas(Vec<Rgb>);

impl Canvas {
    /// `at` answers the colour of the place `u`, `v`, each from 0 to 1, which is the pixel with
    /// this number.
    fn new(at: impl Fn(f64, f64, usize) -> Rgb) -> Self {
        let place = |n: usize| (n as f64 + 0.5) / SIDE as f64;
        Self(
            (0..SIDE * SIDE)
                .map(|n| at(place(n % SIDE), place(n / SIDE), n))
                .collect(),
        )
    }

    /// Puts `mark` on the pixels no further than `reach` from `middle`, across the edges. It
    /// gets the way to a pixel and the colour there, and answers a colour and how much of it
    /// there is.
    fn put(
        &mut self,
        middle: (f64, f64),
        reach: f64,
        mark: impl Fn(f64, f64, Rgb) -> Option<(Rgb, f64)>,
    ) {
        let along = |at: f64| (at - reach).floor() as i64..=(at + reach).ceil() as i64;
        let side = SIDE as i64;
        for y in along(middle.1) {
            for x in along(middle.0) {
                let (dx, dy) = (x as f64 + 0.5 - middle.0, y as f64 + 0.5 - middle.1);
                let at = (y.rem_euclid(side) * side + x.rem_euclid(side)) as usize;
                if let Some((colour, share)) = mark(dx, dy, self.0[at]) {
                    self.0[at] = mix(self.0[at], colour, share.clamp(0.0, 1.0));
                }
            }
        }
    }

    /// A line round `middle`. `tone` gets how far along it a pixel is, from 0 to 1.
    fn line(
        &mut self,
        middle: (f64, f64),
        (dx, dy): (f64, f64),
        length: f64,
        width: f64,
        tone: impl Fn(f64) -> (Rgb, f64),
    ) {
        self.put(middle, length / 2.0 + width, |x, y, _| {
            let (along, across) = (x * dx + y * dy, y * dx - x * dy);
            let past = (along.abs() - length / 2.0).max(0.0);
            let far = (across * across + past * past).sqrt();
            let on = (width / 2.0 + 0.5 - far).clamp(0.0, 1.0);
            (on > 0.0).then(|| {
                let (colour, share) = tone((along / length + 0.5).clamp(0.0, 1.0));
                (colour, on * share)
            })
        });
    }

    /// Takes out `share` of what is not alike over more than `radius` pixels, and gives the
    /// whole the colour `mean`.
    fn level(&mut self, radius: usize, share: f64, mean: Rgb) {
        for (c, mean) in mean.into_iter().enumerate() {
            let own: Vec<f64> = self.0.iter().map(|pixel| pixel[c]).collect();
            let mut slow = own.clone();
            for in_rows in [true, false, true, false, true, false] {
                slow = box_blur(&slow, radius, in_rows);
            }
            let next: Vec<f64> = own
                .iter()
                .zip(slow)
                .map(|(own, slow)| own - slow * share)
                .collect();
            let now = next.iter().sum::<f64>() / next.len() as f64;
            for (pixel, next) in self.0.iter_mut().zip(next) {
                pixel[c] = next - now + mean;
            }
        }
    }

    fn bytes(&self) -> Vec<u8> {
        self.0
            .iter()
            .flat_map(|pixel| pixel.map(|part| part.round().clamp(0.0, 255.0) as u8))
            .collect()
    }
}

/// Noise round 0, no more than a half from it, with about `cells` across the picture. Each
/// octave has twice the cells of the last and is turned, or their sides would show as lines.
/// A turn by whole numbers repeats with the picture.
fn noise(u: f64, v: f64, cells: i64, octaves: u32, seed: u32) -> f64 {
    const TURNS: [(f64, f64); 3] = [(2.0, 1.0), (1.0, 1.0), (3.0, 1.0)];
    let (mut sum, mut total, mut share) = (0.0, 0.0, 1.0);
    for octave in 0..octaves {
        let (a, b) = TURNS[octave as usize % TURNS.len()];
        let across = (cells << octave) as f64 / (a * a + b * b).sqrt();
        let period = across.round().max(1.0) as i64;
        let seed = seed.wrapping_add(octave * 7919);
        sum += share * value(a * u + b * v, a * v - b * u, period, seed);
        total += share;
        share *= 0.5;
    }
    sum / total - 0.5
}

/// A place near `u`, `v`, by which noise loses the lines of its cells.
fn bent(u: f64, v: f64, by: f64, seed: u32) -> (f64, f64) {
    let along = |seed| by * noise(u, v, 9, 4, seed);
    (u + along(seed), v + along(seed + 1000))
}

/// A wave from 0 to 1 and back for each 1 of `at`.
fn wave(at: f64) -> f64 {
    let at = at - at.floor();
    smooth(1.0 - (2.0 * at - 1.0).abs())
}

/// How deep the crack is that goes round the cell of a place, from 0 to 1.
fn crack(cell: &Cell, width: f64) -> f64 {
    1.0 - smoothstep(0.0, width, cell.f2 - cell.f1)
}

/// How a kind of grass is drawn.
struct Blades {
    count: usize,
    length: (f64, f64),
    colours: &'static [Rgb],
    /// The colours of some of them, and how many those are of all.
    others: (&'static [Rgb], f64),
}

impl Blades {
    /// Draws them from those that lie deepest to those on top, which are lighter.
    fn draw(&self, canvas: &mut Canvas, seed: u32) {
        let random = &mut Random(seed.into());
        for n in 0..self.count {
            let up = n as f64 / self.count as f64;
            let at = random.place();
            let (u, v) = bent(at.0 / SIDE as f64, at.1 / SIDE as f64, 0.05, seed + 4);
            // Those of a tuft lie more or less one way.
            let lean = (noise(u, v, 22, 2, seed + 1), noise(u, v, 22, 2, seed + 2));
            let own = random.direction();
            let way = (own.0 * 0.55 + lean.0 * 3.0, own.1 * 0.55 + lean.1 * 3.0);
            let long = (way.0 * way.0 + way.1 * way.1).sqrt().max(0.01);
            let way = (way.0 / long, way.1 / long);
            let length = random.within(self.length.0, self.length.1);
            let tuft = noise(u, v, 18, 2, seed + 3);
            let tone = 0.12 + 0.42 * up + 0.34 * tuft + random.within(-0.12, 0.14);
            let colours = if random.next() < self.others.1 {
                self.others.0
            } else {
                self.colours
            };
            canvas.line(at, way, length, 0.9, |along| {
                (colour(colours, tone + 0.22 * (along - 0.4)), 0.85)
            });
        }
    }
}

pub fn grass() -> Vec<u8> {
    let mut canvas = Canvas::new(|u, v, _| {
        let clump = noise(u, v, 24, 3, 101);
        let earth = colour(SOIL, 0.2 + 0.4 * clump);
        mix(colour(GRASS, 0.16 + 0.4 * clump), earth, 0.25)
    });
    let blades = Blades {
        count: 34_000,
        length: (4.0, 10.0),
        colours: GRASS,
        others: (DRY_GRASS, 0.05),
    };
    blades.draw(&mut canvas, 110);
    canvas.level(14, 0.95, [61.0, 86.0, 35.0]);
    canvas.bytes()
}

pub fn dry_grass() -> Vec<u8> {
    let mut canvas = Canvas::new(|u, v, _| colour(SOIL, 0.35 + 0.7 * noise(u, v, 24, 4, 201)));
    let blades = Blades {
        count: 24_000,
        length: (6.0, 14.0),
        colours: DRY_GRASS,
        others: (GRASS, 0.09),
    };
    blades.draw(&mut canvas, 210);
    canvas.level(14, 0.95, [113.0, 104.0, 57.0]);
    canvas.bytes()
}

/// Loose stones or grains.
struct Stones {
    count: usize,
    /// The radius of the smallest and of the largest. There are more small ones.
    size: (f64, f64),
    colours: &'static [Rgb],
    tone: f64,
    /// How much of the ground they hide.
    share: f64,
}

impl Stones {
    fn draw(&self, canvas: &mut Canvas, random: &mut Random) {
        for _ in 0..self.count {
            let small = random.next();
            let radius = self.size.0 + (self.size.1 - self.size.0) * small * small * small;
            let at = random.place();
            let (dx, dy) = random.direction();
            let flat = random.within(0.6, 0.95);
            let tone = self.tone + random.within(-0.14, 0.14);
            // One side is broken off.
            let cut = random.direction();
            let deep = random.within(0.55, 1.0);
            canvas.put(at, radius + 2.0, |x, y, under| {
                let (along, across) = (x * dx + y * dy, (y * dx - x * dy) / flat);
                let round = (along * along + across * across).sqrt();
                let far = round.max((x * cut.0 + y * cut.1) / deep);
                let on = (radius + 0.5 - far).clamp(0.0, 1.0);
                if on > 0.0 {
                    let rim = smoothstep(radius * 0.45, radius, far);
                    return Some((colour(self.colours, tone - 0.24 * rim), on * self.share));
                }
                // A grain is too small to throw a shadow.
                let shade = (radius + 1.8 - far).clamp(0.0, 1.0) * (radius - 1.2).clamp(0.0, 0.4);
                (shade > 0.0).then(|| (under.map(|part| part * 0.6), shade * self.share))
            });
        }
    }
}

pub fn soil() -> Vec<u8> {
    let mut canvas = Canvas::new(|u, v, _| {
        let place = bent(u, v, 0.04, 301);
        let clod = |cells, seed| {
            let cell = voronoi(place.0, place.1, cells, seed);
            smoothstep(0.0, 0.6, cell.f2 - cell.f1) * unit(cell.id)
        };
        let crumbs = 0.4 * clod(38, 303) + 0.4 * clod(71, 304) + 0.4 * clod(127, 308);
        let grain = noise(u, v, 128, 2, 305);
        let damp = noise(place.0, place.1, 24, 5, 306);
        colour(SOIL, 0.25 + 0.6 * crumbs + 0.3 * grain + 0.5 * damp)
    });
    let random = &mut Random(307);
    let stones = |count, size, colours, tone, share| Stones {
        count,
        size,
        colours,
        tone,
        share,
    };
    stones(900, (0.9, 3.0), SOIL, 0.72, 0.7).draw(&mut canvas, random);
    stones(260, (0.9, 3.4), ROCK, 0.5, 0.6).draw(&mut canvas, random);
    canvas.level(14, 0.95, [99.0, 78.0, 54.0]);
    canvas.bytes()
}

pub fn sand() -> Vec<u8> {
    let random = &mut Random(401);
    let grains = random.grains();
    let mut canvas = Canvas::new(|u, v, n| {
        let bend = noise(u, v, 7, 3, 402);
        let faint = smoothstep(-0.25, 0.25, noise(u, v, 17, 2, 403));
        let ripple = wave(27.0 * v + 9.0 * u + 3.0 * bend) - 0.5;
        let place = bent(u, v, 0.04, 406);
        let soft = noise(place.0, place.1, 24, 4, 404);
        // Some grains lie together.
        let grain = 0.6 * grains[n] + 0.9 * noise(u, v, 256, 1, 405);
        let tone = 0.6 + 0.09 * ripple * (0.5 + 0.5 * faint) + 0.2 * soft + 0.13 * grain;
        colour(SAND, tone)
    });
    let larger = |count, size, tone, share| Stones {
        count,
        size,
        colours: SAND,
        tone,
        share,
    };
    larger(700, (0.5, 1.1), 0.3, 0.45).draw(&mut canvas, random);
    larger(500, (0.5, 1.0), 1.0, 0.5).draw(&mut canvas, random);
    canvas.level(16, 0.95, [196.0, 177.0, 133.0]);
    canvas.bytes()
}

pub fn rock() -> Vec<u8> {
    let mut canvas = Canvas::new(|u, v, _| {
        let (wu, wv) = (noise(u, v, 9, 5, 501), noise(u, v, 9, 5, 502));
        let slab = voronoi(u + 0.11 * wu, v + 0.11 * wv, 10, 503);
        let facet = voronoi(u + 0.08 * wu, v + 0.08 * wv, 23, 504);
        let chip = voronoi(u + 0.03 * wu, v + 0.03 * wv, 61, 505);
        // Each face leans its own way, so that the light is from no side.
        let lean = |cell: &Cell, by: f64| {
            let other = cell.id.wrapping_mul(0x9e37_79b1);
            by * (cell.dx * (unit(cell.id) - 0.5) + cell.dy * (unit(other) - 0.5))
        };
        let faces = lean(&slab, 0.32) + lean(&facet, 0.42) + 0.12 * (unit(facet.id) - 0.5);
        let grain = noise(u, v, 40, 4, 506);
        let stain = noise(u, v, 22, 4, 507);
        // Cracks are open in some places and closed in others.
        let open = smoothstep(-0.25, 0.25, noise(u, v, 21, 3, 508));
        let cracks = 0.36 * crack(&slab, 0.05 + 0.02 * open)
            + 0.3 * open * crack(&facet, 0.09)
            + 0.07 * crack(&chip, 0.16);
        // The edge beside a crack is worn and light.
        let worn = 0.12 * crack(&slab, 0.2) + 0.07 * open * crack(&facet, 0.25);
        let tone = 0.47 + faces + 0.42 * grain + 0.3 * stain + worn - cracks;
        colour(ROCK, tone)
    });
    canvas.level(14, 0.95, [103.0, 95.0, 85.0]);
    canvas.bytes()
}

pub fn snow() -> Vec<u8> {
    let random = &mut Random(601);
    let grains = random.grains();
    let mut canvas = Canvas::new(|u, v, n| {
        let bend = noise(u, v, 9, 3, 602);
        let place = bent(u, v, 0.05, 606);
        let drift = noise(place.0, place.1, 19, 4, 603);
        // Low ridges that the wind made, which break off everywhere.
        let ridge = wave(17.0 * u + 9.0 * v + 3.0 * bend) - 0.5;
        let broken = smoothstep(-0.20, 0.20, noise(u, v, 21, 3, 604));
        let grain = 0.5 * grains[n] + noise(u, v, 128, 2, 605);
        let tone = 0.62 + 0.6 * drift + 0.2 * ridge * broken + 0.13 * grain;
        colour(SNOW, tone)
    });
    // Crystals that shine, and small hollows.
    let marks = |count, size, tone, share| Stones {
        count,
        size,
        colours: SNOW,
        tone,
        share,
    };
    marks(900, (0.4, 0.7), 1.2, 0.5).draw(&mut canvas, random);
    marks(500, (0.5, 1.4), 0.5, 0.25).draw(&mut canvas, random);
    canvas.level(18, 0.95, [226.0, 233.0, 240.0]);
    canvas.bytes()
}

pub fn seabed() -> Vec<u8> {
    let random = &mut Random(701);
    let grains = random.grains();
    let mut canvas = Canvas::new(|u, v, n| {
        let bend = noise(u, v, 10, 3, 709);
        let ripple = wave(8.0 * v - 19.0 * u + 2.2 * bend) - 0.5;
        let faint = smoothstep(-0.30, 0.30, noise(u, v, 19, 2, 703));
        let place = bent(u, v, 0.05, 706);
        let silt = noise(place.0, place.1, 23, 5, 704);
        let grain = 0.5 * grains[n] + noise(u, v, 128, 2, 705);
        let tone = 0.42 + 0.16 * ripple * faint + 0.5 * silt + 0.14 * grain;
        colour(SEABED, tone)
    });
    // Stones, and bits of shell.
    let marks = |size, tone, share| Stones {
        count: 420,
        size,
        colours: SEABED,
        tone,
        share,
    };
    marks((0.8, 3.0), 0.62, 0.55).draw(&mut canvas, random);
    marks((0.6, 1.4), 0.95, 0.4).draw(&mut canvas, random);
    canvas.level(16, 0.95, [67.0, 81.0, 73.0]);
    canvas.bytes()
}

/// The sides of a plate of [`metal`] and how far a place is into it.
struct Plate {
    size: (f64, f64),
    at: (f64, f64),
    id: u32,
}

/// The plate at a pixel of the picture. Each cell of 128 by 128 is one plate, or two beside or
/// over each other.
fn plate(x: f64, y: f64) -> Plate {
    const CELL: f64 = 128.0;
    let (column, row) = ((x / CELL).floor(), (y / CELL).floor());
    let (x, y) = (x - column * CELL, y - row * CELL);
    let (column, row) = (column as i64, row as i64);
    let half = CELL / 2.0;
    let (size, at, part) = match (column + 2 * row).rem_euclid(4) {
        1 => ((half, CELL), (x % half, y), (x / half) as i64),
        3 => ((CELL, half), (x, y % half), (y / half) as i64),
        _ => ((CELL, CELL), (x, y), 0),
    };
    Plate {
        size,
        at,
        id: hash(column * 2 + part, row, 801),
    }
}

pub fn metal() -> Vec<u8> {
    let side = SIDE as f64;
    let mut canvas = Canvas::new(|u, v, _| {
        let Plate { size, at, id } = plate(u * side, v * side);
        let edge = at.0.min(size.0 - at.0).min(at.1).min(size.1 - at.1);
        let seam = 1.0 - smoothstep(0.4, 1.5, edge);
        let lip = smoothstep(1.2, 2.0, edge) * (1.0 - smoothstep(2.0, 3.6, edge));
        let grain = noise(u, v, 256, 1, 804);
        let worn = noise(u, v, 24, 5, 805);
        let grime = (1.0 - smoothstep(1.0, 12.0, edge)) * (0.5 + noise(u, v, 40, 3, 806));
        let tone = 0.5 + 0.07 * (unit(id) - 0.5) + 0.12 * grain + 0.2 * worn - 0.2 * grime;
        colour(METAL, tone - 0.34 * seam + 0.08 * lip)
    });
    // Rivets along the sides of each plate.
    for n in 0..(SIDE / 8) * (SIDE / 8) {
        let at = ((n % (SIDE / 8)) as f64 * 8.0, (n / (SIDE / 8)) as f64 * 8.0);
        let Plate {
            size, at: inside, ..
        } = plate(at.0, at.1);
        let on = |at: f64, size: f64| at == 8.0 || at == size - 8.0;
        let along = |at: f64, size: f64| on(at, size) || (size == 128.0 && at == 64.0);
        let (x, y) = inside;
        if (on(x, size.0) && along(y, size.1)) || (on(y, size.1) && along(x, size.0)) {
            rivet(&mut canvas, at);
        }
    }
    let random = &mut Random(807);
    // Each plate was rolled along its longer side, and one with none either way.
    for _ in 0..9000 {
        let at = random.place();
        let Plate { size, id, .. } = plate(at.0, at.1);
        let across = size.0 > size.1 || (size.0 == size.1 && id & 1 == 0);
        let way = if across { (1.0, 0.0) } else { (0.0, 1.0) };
        let light = if random.next() < 0.5 { 0.9 } else { 0.1 };
        let length = random.within(12.0, 44.0);
        canvas.line(at, way, length, 0.3, |along| {
            (colour(METAL, light), 0.1 * wave(along))
        });
    }
    for _ in 0..2600 {
        let (at, way) = (random.place(), random.direction());
        let long = random.next();
        let length = 3.0 + 26.0 * long * long * long;
        let light = if random.next() < 0.6 { 0.85 } else { 0.2 };
        let share = random.within(0.1, 0.4);
        canvas.line(at, way, length, 0.35, |along| {
            (colour(METAL, light), share * wave(along))
        });
    }
    canvas.level(24, 0.93, [112.0, 117.0, 120.0]);
    canvas.bytes()
}

fn rivet(canvas: &mut Canvas, at: (f64, f64)) {
    canvas.put(at, 4.0, |x, y, under| {
        let far = (x * x + y * y).sqrt();
        let on = (2.2 - far).clamp(0.0, 1.0);
        if on > 0.0 {
            return Some((mix(under, colour(METAL, 0.8), 0.45), on));
        }
        let shade = (3.1 - far).clamp(0.0, 1.0) * 0.5;
        (shade > 0.0).then(|| (colour(METAL, 0.12), shade))
    });
}
