//! The back of a statue (#6577). TA never drew one, and the front's picture will not do,
//! as it would put the shadows that TA painted on the front on the back too. So the back
//! gets a picture of its own: stone in the front's lit colours, shaded by its shape, with
//! only the fine lines of the front, such as round a head or a shoulder.

use std::collections::HashMap;

use coilbox_ta::{Frame, Palette};

use super::Mesh;

/// Clear rows between a statue's picture and its back's, and between the parts of that.
const APART: usize = 4;

/// The way to the light, from the north west and above. Both games light their pictures
/// from the west.
const LIGHT: [f32; 3] = [-0.45, 0.75, -0.48];

/// How bright the stone is with no light on it, how much the light adds, and how much more
/// is on what faces up. 1 is as bright as the front's brightest but for a glint.
const LEAST: f32 = 0.21;
const LIT: f32 = 0.45;
const UP: f32 = 0.1;

/// How much the light goes by the shape and not only by which way a face points. More, and
/// the folds look like stripes in Beyond All Reason.
const SHAPE: f32 = 0.9;

/// How much darker it is where the back is less deep than round there, such as between a
/// head and a shoulder, for each elmo, and at the most.
const CREASE: f32 = 0.05;
const DARKEST: f32 = 0.28;

/// How much brighter or darker each pixel is, and how much of it is the colour of any lit
/// pixel of the front and not the mean of them all. TA's own stone has such a grain.
const GRAIN: f32 = 0.16;
const MIXED: f32 = 0.3;

/// A line of the front is what is darker or brighter than the mean this far round it. How
/// strong they are, from 0 to 1, and the least and the most they change the stone.
const NEAR_BY: i32 = 13;
const LINES: f32 = 0.9;
const CHANGE: [f32; 2] = [0.64, 1.6];

/// A pixel of the front is lit if it is this bright, as a part of its brightest.
const BRIGHT: f32 = 0.38;

/// How light each pixel is of the picture for a back, which is as wide as the front's and
/// goes below it.
#[derive(Debug, Clone, PartialEq)]
pub struct Stone {
    width: usize,
    /// Below the rows of the front.
    light: Vec<Option<Lit>>,
}

/// How light a pixel is, how much of the front's lines it shows, and which pixel of the
/// front has those.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Lit {
    light: f32,
    lines: f32,
    on: [f32; 2],
}

/// One side of the back, drawn flat on the picture.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Side {
    North,
    East,
    West,
    /// What faces up or down.
    Level,
}

impl Mesh {
    /// Gives each face that TA's camera does not see a place on a picture for the back,
    /// below the `width` by `height` pixels of the front's. `deep` is how far back the
    /// figure would go at a place from west to east and a height if it stood straight. The
    /// light goes by that too, so that a head or a shoulder shows from behind.
    pub(super) fn stone(
        &mut self,
        (width, height): (usize, usize),
        deep: &dyn Fn([f32; 2]) -> f32,
    ) -> Stone {
        type Place = [f32; 3];
        let minus = |a: Place, b: Place| [0, 1, 2].map(|n| a[n] - b[n]);
        let backs: Vec<(usize, [Place; 3])> = self
            .indices
            .as_chunks::<3>()
            .0
            .iter()
            .enumerate()
            .map(|(number, face)| (number, face.map(|n| self.corners[n as usize].at)))
            .filter(|(_, at)| {
                let [a, b, c] = at.map(|[x, y, z]| [x, z - y / 2.0]);
                (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) >= -0.01
            })
            .collect();
        let outward = |[a, b, c]: [Place; 3]| {
            let (u, v) = (minus(b, a), minus(c, a));
            [1, 2, 0].map(|n| u[n] * v[(n + 1) % 3] - u[(n + 1) % 3] * v[n])
        };
        // Corners at one place have one normal, so that the light has no edges.
        let key = |at: Place| at.map(|n| (n * 4.0).round() as i32);
        let mut normals: HashMap<[i32; 3], Place> = HashMap::new();
        for (_, at) in &backs {
            let own = outward(*at);
            for at in at {
                let sum = normals.entry(key(*at)).or_default();
                *sum = [0, 1, 2].map(|n| sum[n] + own[n]);
            }
        }
        let ends = |n: usize| {
            let all = backs.iter().flat_map(|(_, at)| at).map(|at| at[n]);
            all.fold((f32::MAX, f32::MIN), |(low, high), at| {
                (low.min(at), high.max(at))
            })
        };
        let ((west, _), (low, top), (north, south)) = (ends(0), ends(1), ends(2));
        let long = |from: f32, to: f32| (to - from).max(0.0).ceil() as usize + APART;
        let (tall, far) = (long(low, top), long(north, south));
        // The east and the west are side by side.
        let front = width;
        let width = front.max(2 * far);
        let start = height + APART;
        let sides = start + tall;
        let level = sides + tall;
        let rows = level + far;
        let on = |side: Side, [x, y, z]: Place| {
            let margin = APART as f32 / 2.0;
            let (x, y, z) = (x - west, top - y, z - north);
            let (across, row) = match side {
                Side::North => (x, start as f32 + y),
                Side::East => (z, sides as f32 + y),
                Side::West => (far as f32 + z, sides as f32 + y),
                Side::Level => (x, level as f32 + z),
            };
            [(across + margin).min(width as f32 - 0.5), row + margin]
        };

        let mut light: Vec<Option<Lit>> = vec![None; width * rows];
        let mut near = vec![f32::MIN; width * rows];
        for (number, at) in backs {
            let own = outward(at);
            let size = own.map(f32::abs);
            let side = if size[1] > size[0].max(size[2]) {
                Side::Level
            } else if size[2] >= size[0] {
                Side::North
            } else if own[0] > 0.0 {
                Side::East
            } else {
                Side::West
            };
            let places = at.map(|at| on(side, at));
            // The place on the front that is as high.
            let shown = [0, 1, 2].map(|n| {
                let from = self.indices[number * 3 + n] as usize;
                self.corners[from].on
            });
            // On a side they would be drawn out into streaks.
            let long = own.iter().map(|n| n * n).sum::<f32>().sqrt().max(1e-6);
            let lines = (-1.4 * own[2] / long).clamp(0.0, 1.0);
            for n in 0..3 {
                let from = self.indices[number * 3 + n] as usize;
                self.indices[number * 3 + n] = self.corners.len() as u32;
                let corner = super::Corner {
                    on: places[n],
                    ..self.corners[from]
                };
                self.corners.push(corner);
            }
            let unit = |of: Place| {
                let long = of.iter().map(|n| n * n).sum::<f32>().sqrt().max(1e-6);
                of.map(|n| n / long)
            };
            let lit = [0, 1, 2].map(|n| {
                let own = unit(normals[&key(at[n])]);
                let [x, y, _] = at[n];
                const NEAR: f32 = 3.0;
                let slope = |dx: f32, dy: f32| {
                    (deep([x + dx, y + dy]) - deep([x - dx, y - dy])) / (2.0 * NEAR)
                };
                let round = unit([-slope(NEAR, 0.0), -slope(0.0, NEAR), -1.0]);
                let north = (-own[2]).max(0.0);
                let normal = unit([0, 1, 2].map(|n| own[n] + SHAPE * north * round[n]));
                let dot: f32 = (0..3).map(|n| normal[n] * LIGHT[n]).sum();
                const ROUND: f32 = 9.0;
                let around = [(1.0, 0.0), (0.7, 0.7), (0.0, 1.0), (-0.7, 0.7)];
                // Across it both ways, so that a slope is no crease.
                let crease = around
                    .map(|(dx, dy)| {
                        let (dx, dy) = (dx * ROUND, dy * ROUND);
                        (deep([x + dx, y + dy]) + deep([x - dx, y - dy])) / 2.0 - deep([x, y])
                    })
                    .into_iter()
                    .fold(0.0, f32::max);
                let light = LEAST + LIT * dot.max(0.0) + UP * (0.5 + normal[1] / 2.0);
                light * (1.0 - (CREASE * crease).min(DARKEST))
            });
            // How far out each corner is, as what is further out is what shows.
            let out = at.map(|[x, y, z]| match side {
                Side::North => -z,
                Side::East => x,
                Side::West => -x,
                Side::Level => y,
            });
            let turn = |p: [f32; 2], q: [f32; 2], r: [f32; 2]| {
                (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
            };
            let [a, b, c] = places;
            let area = turn(a, b, c);
            if area.abs() < 1e-4 {
                continue;
            }
            let ends = |n: usize, most: usize| {
                let low = a[n].min(b[n]).min(c[n]).max(0.0) as usize;
                low..(a[n].max(b[n]).max(c[n]).ceil() as usize).min(most)
            };
            for (x, y) in ends(1, rows).flat_map(|y| ends(0, width).map(move |x| (x, y))) {
                let here = [x as f32 + 0.5, y as f32 + 0.5];
                let parts = [turn(b, c, here), turn(c, a, here), turn(a, b, here)];
                let parts = parts.map(|part| part / area);
                if parts.iter().any(|&part| part < -1e-3) {
                    continue;
                }
                let mix = |of: [f32; 3]| (0..3).map(|n| of[n] * parts[n]).sum::<f32>();
                let pixel = y * width + x;
                if mix(out) > near[pixel] {
                    near[pixel] = mix(out);
                    light[pixel] = Some(Lit {
                        light: mix(lit),
                        lines,
                        on: [0, 1].map(|n| mix(shown.map(|on| on[n]))),
                    });
                }
            }
        }
        // Past each edge, as a face can end inside a pixel.
        for _ in 0..APART {
            let held = light.clone();
            for at in width * height..light.len() {
                if held[at].is_some() {
                    continue;
                }
                let x = at % width;
                let around = [
                    (x > 0).then(|| at - 1),
                    (x + 1 < width).then_some(at + 1),
                    at.checked_sub(width),
                    (at + width < held.len()).then_some(at + width),
                ];
                light[at] = around.into_iter().flatten().find_map(|at| held[at]);
            }
        }
        light.drain(..width * height);
        Stone { width, light }
    }
}

/// A picture in colour, clear where there is none.
#[derive(Debug, Clone, PartialEq)]
pub struct Painted {
    pub width: usize,
    pub height: usize,
    pub pixels: Vec<Option<[u8; 3]>>,
}

impl Painted {
    pub fn of(frame: &Frame, palette: &Palette) -> Self {
        let colour = |colour: &Option<u8>| colour.map(|colour| palette.0[usize::from(colour)]);
        Self {
            width: frame.width,
            height: frame.height,
            pixels: frame.pixels.iter().map(colour).collect(),
        }
    }
}

impl Stone {
    /// The picture of the front with that of the back below it.
    pub fn under(&self, front: &Painted) -> Painted {
        let bright = |[r, g, b]: [f32; 3]| 0.2126 * r + 0.7152 * g + 0.0722 * b;
        let mut lit: Vec<[f32; 3]> = front
            .pixels
            .iter()
            .flatten()
            .map(|c| c.map(f32::from))
            .collect();
        lit.sort_by(|&a, &b| bright(a).total_cmp(&bright(b)));
        // The brightest but for a glint.
        let most = lit.get(lit.len() * 97 / 100).map_or(0.0, |&at| bright(at));
        lit.retain(|&colour| bright(colour) >= BRIGHT * most);
        // Each as if it was as bright as that.
        let full = |colour: [f32; 3]| colour.map(|part| part * most / bright(colour).max(1.0));
        let count = lit.len().max(1) as f32;
        let mean = lit.iter().fold([0.0; 3], |sum, &own| {
            let own = full(own);
            [0, 1, 2].map(|n| sum[n] + own[n] / count)
        });
        let lines = lines(front, most);
        let mut pixels: Vec<Option<[u8; 3]>> = Vec::new();
        for row in front.pixels.chunks(front.width.max(1)) {
            pixels.extend(row);
            pixels.resize(pixels.len() + self.width - front.width, None);
        }
        pixels.extend(self.light.iter().enumerate().map(|(at, light)| {
            let (x, y) = (at % self.width, at / self.width);
            let Lit {
                light,
                lines: part,
                on,
            } = (*light)?;
            let side = |n: usize, side: usize| (on[n].max(0.0) as usize).min(side - 1);
            let line = lines[side(1, front.height) * front.width + side(0, front.width)];
            let light = light * (1.0 + LINES * part * (line - 1.0));
            let light = light * (1.0 + GRAIN * (2.0 * noise(x, y) - 1.0));
            let any = full(*lit.get((noise(y, x) * (count - 1.0)) as usize)?);
            let own = [0, 1, 2].map(|n| mean[n] + MIXED * (any[n] - mean[n]));
            Some(own.map(|part| (part * light).clamp(0.0, 255.0) as u8))
        }));
        Painted {
            width: self.width,
            height: front.height + self.light.len() / self.width,
            pixels,
        }
    }
}

/// How bright each pixel of `front` is next to those around it, which leaves out its large
/// patches of light and shadow. `most` is how bright it is where it is brightest.
fn lines(front: &Painted, most: f32) -> Vec<f32> {
    let (width, height) = (front.width as i32, front.height as i32);
    let bright = |x: i32, y: i32| {
        let is_in = x >= 0 && y >= 0 && x < width && y < height;
        let [r, g, b] = front.pixels[is_in.then_some((y * width + x) as usize)?]?.map(f32::from);
        // So that the grain of what is nearly black does not count.
        Some(0.2126 * r + 0.7152 * g + 0.0722 * b + 0.12 * most)
    };
    let mean = |x: i32, y: i32, reach: i32| {
        let around = (y - reach..=y + reach)
            .flat_map(|y| (x - reach..=x + reach).map(move |x| (x, y)))
            .filter_map(|(x, y)| bright(x, y));
        let count = around.clone().count().max(1) as f32;
        around.sum::<f32>() / count
    };
    (0..height)
        .flat_map(|y| (0..width).map(move |x| (x, y)))
        .map(|(x, y)| {
            let [least, most] = CHANGE;
            (mean(x, y, 1) / mean(x, y, NEAR_BY).max(1.0)).clamp(least, most)
        })
        .collect()
}

/// From 0 to 1, and always the same for a pixel.
fn noise(x: usize, y: usize) -> f32 {
    let mut n = (x as u32).wrapping_mul(0x9E37_79B1) ^ (y as u32).wrapping_mul(0x85EB_CA77);
    n = (n ^ (n >> 15)).wrapping_mul(0x2C1B_3C6D);
    n = (n ^ (n >> 12)).wrapping_mul(0x297A_2D39);
    ((n ^ (n >> 15)) & 0xFFFF) as f32 / 65535.0
}
