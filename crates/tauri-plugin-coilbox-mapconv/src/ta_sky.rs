//! The sky of Core Prime (#6480): black space with stars and a low violet sun,
//! as in TA's own pictures of it. The engine's sky has no stars, so this is a
//! picture for its `atmosphere.skyBox`.

use std::f32::consts::{FRAC_PI_2, TAU};
use std::path::Path;

/// The picture's name in the project's `maps/`. It is a cube map because the
/// engine turns a flat picture into one itself, and on a Mac that comes out
/// black.
pub const SPACE: &str = "space.dds";

/// The width of a face of the cube in pixels.
const SIZE: usize = 1024;
const STARS: usize = 2600;
/// TA paints its light as coming from the west, so the sun is there, just above
/// the ground as in the pictures.
const SUN: [f32; 3] = [-0.98, 0.2, 0.0];
/// The glow round the sun.
const VIOLET: [f32; 3] = [161.0, 150.0, 202.0];

struct Star {
    towards: [f32; 3],
    light: f32,
    colour: [f32; 3],
}

/// The stars, the same ones every time.
fn stars() -> Vec<Star> {
    let mut seed = 0x2545_f491_u32;
    let mut random = move || {
        seed ^= seed << 13;
        seed ^= seed >> 17;
        seed ^= seed << 5;
        seed as f32 / u32::MAX as f32
    };
    (0..STARS)
        .map(|_| {
            let (up, turn) = (random() * 2.0 - 1.0, random() * TAU);
            let out = (1.0 - up * up).sqrt();
            let colour = match random() {
                kind if kind < 0.08 => [255.0, 150.0, 130.0],
                kind if kind < 0.35 => [185.0, 195.0, 255.0],
                _ => [255.0; 3],
            };
            Star {
                towards: [out * turn.cos(), up, out * turn.sin()],
                // Few are bright.
                light: 0.25 + random().powi(6) * 1.6,
                colour,
            }
        })
        .collect()
}

/// The direction of a point on a face of the cube, from -1 to 1 across and down.
/// The faces are in a DDS file's order: east, west, up, down, south, north.
fn towards(face: usize, across: f32, down: f32) -> [f32; 3] {
    match face {
        0 => [1.0, -down, -across],
        1 => [-1.0, -down, across],
        2 => [across, 1.0, down],
        3 => [across, -1.0, -down],
        4 => [across, -down, 1.0],
        _ => [-across, -down, -1.0],
    }
}

/// Where a direction is on a face, or `None` when it is behind it.
fn place(face: usize, [x, y, z]: [f32; 3]) -> Option<(f32, f32)> {
    let (ahead, across, down) = match face {
        0 => (x, -z, -y),
        1 => (-x, z, -y),
        2 => (y, x, z),
        3 => (-y, x, -z),
        4 => (z, x, -y),
        _ => (-z, -x, -y),
    };
    (ahead > 0.1).then(|| (across / ahead, down / ahead))
}

fn pixel_centre(at: usize) -> f32 {
    (at as f32 + 0.5) / SIZE as f32 * 2.0 - 1.0
}

fn dot(a: [f32; 3], b: [f32; 3]) -> f32 {
    a.iter().zip(b).map(|(a, b)| a * b).sum()
}

fn unit(towards: [f32; 3]) -> [f32; 3] {
    let length = dot(towards, towards).sqrt();
    towards.map(|part| part / length)
}

/// The light of the sun and its glow in a direction.
fn sunlight(near: f32) -> [f32; 3] {
    // The glow is less than a level 60 degrees out.
    if near < 0.5 {
        return [0.0; 3];
    }
    let degrees = near.min(1.0).acos().to_degrees();
    let glow = (-degrees / 7.0).exp() * 1.3;
    let core = (-(degrees / 1.6).powi(2)).exp() * 255.0;
    VIOLET.map(|part| part * glow + core)
}

fn face(face: usize, stars: &[Star]) -> Vec<[f32; 3]> {
    let sun = unit(SUN);
    let mut pixels: Vec<[f32; 3]> = (0..SIZE * SIZE)
        .map(|at| {
            let (across, down) = (pixel_centre(at % SIZE), pixel_centre(at / SIZE));
            sunlight(dot(unit(towards(face, across, down)), sun))
        })
        .collect();
    // A pixel in the middle of a face.
    let angle = FRAC_PI_2 / SIZE as f32;
    let half = SIZE as f32 / 2.0;
    let reach = 5;
    for star in stars {
        let Some((across, down)) = place(face, star.towards) else {
            continue;
        };
        let (x, y) = ((across + 1.0) * half, (down + 1.0) * half);
        for row in (y as i32 - reach)..=(y as i32 + reach) {
            for column in (x as i32 - reach)..=(x as i32 + reach) {
                let inside = 0..SIZE as i32;
                if !inside.contains(&row) || !inside.contains(&column) {
                    continue;
                }
                let (row, column) = (row as usize, column as usize);
                let here = unit(towards(face, pixel_centre(column), pixel_centre(row)));
                let apart: f32 = here
                    .iter()
                    .zip(star.towards)
                    .map(|(a, b)| ((a - b) / angle).powi(2))
                    .sum();
                let bright = star.light * (-apart / (0.5 * (1.0 + star.light))).exp();
                for (part, colour) in pixels[row * SIZE + column].iter_mut().zip(star.colour) {
                    *part += colour * bright;
                }
            }
        }
    }
    pixels
}

/// The header of an uncompressed cube map, 32 bits to a pixel.
fn header() -> Vec<u8> {
    let size = SIZE as u32;
    let mut words = vec![0_u32; 31];
    // Caps, height, width, pitch and pixel format are given.
    words[..5].copy_from_slice(&[124, 0x100f, size, size, size * 4]);
    // The pixel format: colour with alpha, then where each part is.
    words[18..26].copy_from_slice(&[
        32,
        0x41,
        0,
        32,
        0x00ff_0000,
        0x0000_ff00,
        0x0000_00ff,
        0xff00_0000,
    ]);
    // A texture of several surfaces, which are all six faces of a cube.
    words[26..28].copy_from_slice(&[0x1008, 0xfe00]);
    let mut bytes = b"DDS ".to_vec();
    bytes.extend(words.iter().flat_map(|word| word.to_le_bytes()));
    bytes
}

pub fn write_space(maps: &Path) -> Result<(), String> {
    let stars = stars();
    let mut bytes = header();
    for at in 0..6 {
        for [red, green, blue] in face(at, &stars) {
            let level = |part: f32| part.round().min(255.0) as u8;
            bytes.extend([level(blue), level(green), level(red), 255]);
        }
    }
    let path = maps.join(SPACE);
    std::fs::write(&path, bytes).map_err(|e| format!("could not write {}: {e}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_direction_is_where_its_pixel_says() {
        for at in 0..6 {
            let (across, down) = place(at, towards(at, 0.25, -0.5)).unwrap();
            assert_eq!((across, down), (0.25, -0.5), "face {at}");
            assert_eq!(place(at ^ 1, towards(at, 0.25, -0.5)), None);
        }
    }

    #[test]
    fn space_is_black_with_stars_and_one_sun() {
        let dir = std::env::temp_dir().join(format!("coilbox-space-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        write_space(&dir).unwrap();
        let file = std::fs::read(dir.join(SPACE)).unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(file.len(), 128 + 6 * SIZE * SIZE * 4);
        let faces: Vec<&[[u8; 4]]> = file[128..].as_chunks::<4>().0.chunks(SIZE * SIZE).collect();
        let mut east = faces[0].to_vec();
        assert!(east.iter().any(|pixel| pixel[0] > 200), "no bright star");
        east.sort_unstable();
        assert_eq!(east[east.len() / 2], [0, 0, 0, 255]);
        let (across, down) = place(1, SUN).unwrap();
        let at = |part: f32| ((part + 1.0) / 2.0 * SIZE as f32) as usize;
        let sun = faces[1][at(down) * SIZE + at(across)];
        assert!(sun.iter().all(|&part| part > 240), "{sun:?}");
    }
}
