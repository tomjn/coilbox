//! Black space with stars and one sun, for the sky of Core Prime (#6480), as in TA's own
//! pictures of it, and for that of the Metal look (#7452). The engine's sky has no stars, so
//! these are pictures for its `atmosphere.skyBox`.

use crate::sky_cube::{dds, pixel_centre, towards};
use std::f32::consts::{FRAC_PI_2, TAU};

/// The name of Core Prime's in the project's `maps/`.
pub const SPACE: &str = "space.dds";
/// Its path in the project.
pub const SPACE_FILE: &str = "maps/space.dds";
/// The path of that of the Metal look. It has a name of its own, so that a map that changes
/// from one to the other never has the wrong picture under the right name.
pub const LOOK_SPACE_FILE: &str = "maps/metal_space.dds";

/// The width of a face of the cube in pixels.
const SIZE: usize = 1024;
const STARS: usize = 2600;

struct Sun {
    towards: [f32; 3],
    /// The colour of the glow round it.
    glow: [f32; 3],
}

/// TA paints its light as coming from the west, so the sun is there, just above
/// the ground as in the pictures. Its glow is violet.
const CORE_PRIME: Sun = Sun {
    towards: [-0.98, 0.2, 0.0],
    glow: [161.0, 150.0, 202.0],
};
/// Where the light on the ground of the Metal look comes from, which is its `sunDir` in
/// `src/mapconv/lookSkies.ts`.
const LOOK: Sun = Sun {
    towards: [-0.5265, 0.5736, 0.6275],
    glow: [150.0, 168.0, 210.0],
};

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
    (ahead > 0.1).then_some((across / ahead, down / ahead))
}

fn dot(a: [f32; 3], b: [f32; 3]) -> f32 {
    a.iter().zip(b).map(|(a, b)| a * b).sum()
}

fn unit(towards: [f32; 3]) -> [f32; 3] {
    let length = dot(towards, towards).sqrt();
    towards.map(|part| part / length)
}

/// The light of the sun and its glow in a direction, by how near that is.
fn sunlight(near: f32, glow_colour: [f32; 3]) -> [f32; 3] {
    // The glow is less than a level 60 degrees out.
    if near < 0.5 {
        return [0.0; 3];
    }
    let degrees = near.min(1.0).acos().to_degrees();
    let glow = (-degrees / 7.0).exp() * 1.3;
    let core = (-(degrees / 1.6).powi(2)).exp() * 255.0;
    glow_colour.map(|part| part * glow + core)
}

fn face(face: usize, stars: &[Star], sun: &Sun) -> Vec<[f32; 3]> {
    let to_sun = unit(sun.towards);
    let mut pixels: Vec<[f32; 3]> = (0..SIZE * SIZE)
        .map(|at| {
            let (across, down) = (pixel_centre(at % SIZE, SIZE), pixel_centre(at / SIZE, SIZE));
            sunlight(dot(unit(towards(face, across, down)), to_sun), sun.glow)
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
                let here = unit(towards(
                    face,
                    pixel_centre(column, SIZE),
                    pixel_centre(row, SIZE),
                ));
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

/// The picture of a sky, as the bytes of a DDS file.
fn picture(sun: &Sun) -> Vec<u8> {
    let stars = stars();
    dds(SIZE, |at| face(at, &stars, sun))
}

/// The sky of Core Prime.
pub fn space() -> Vec<u8> {
    picture(&CORE_PRIME)
}

/// The sky of the Metal look.
pub fn look_space() -> Vec<u8> {
    picture(&LOOK)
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

    /// What each face has in all, and one pixel of it, from before there was a second sky.
    /// Another computer can round a level the other way.
    #[test]
    fn the_sky_of_core_prime_is_as_it_was() {
        let file = space();
        let faces = file[128..].as_chunks::<4>().0.chunks(SIZE * SIZE);
        let want = [
            (467_253, (101, 478), [39, 39, 39]),
            (20_243_647, (508, 425), [253, 202, 213]),
            (795_512, (274, 31), [46, 46, 46]),
            (541_159, (504, 584), [54, 41, 39]),
            (496_102, (392, 468), [41, 41, 41]),
            (498_916, (422, 40), [42, 42, 42]),
        ];
        for (at, (face, (all, (column, row), pixel))) in faces.zip(want).enumerate() {
            let parts = face.iter().flat_map(|pixel| &pixel[..3]);
            let found: u64 = parts.map(|&part| u64::from(part)).sum();
            assert!(found.abs_diff(all) * 500 < all, "{at} {found}");
            for (part, want) in face[row * SIZE + column].iter().zip(pixel) {
                assert!(part.abs_diff(want) <= 2, "{at} {part} {want}");
            }
        }
    }

    #[test]
    fn the_sky_of_the_look_has_its_sun_where_its_light_is() {
        let file = look_space();
        assert_eq!(file.len(), 128 + 6 * SIZE * SIZE * 4);
        let faces: Vec<&[[u8; 4]]> = file[128..].as_chunks::<4>().0.chunks(SIZE * SIZE).collect();
        for (at, face) in faces.iter().enumerate() {
            for (n, pixel) in face.iter().enumerate() {
                let to = towards(
                    at,
                    pixel_centre(n % SIZE, SIZE),
                    pixel_centre(n / SIZE, SIZE),
                );
                let near = dot(unit(to), unit(LOOK.towards));
                // One degree out it is white, and 60 degrees out only stars are left.
                if near > 0.99985 {
                    assert!(pixel.iter().all(|&part| part > 240), "{at} {n} {pixel:?}");
                }
            }
            let dark = face.iter().filter(|pixel| pixel[..3] == [0; 3]).count();
            // The south has the glow all over it.
            assert!(at == 4 || dark * 2 > SIZE * SIZE, "{at} {dark}");
        }
    }

    #[test]
    fn space_is_black_with_stars_and_one_sun() {
        assert!(SPACE_FILE.ends_with(SPACE));
        let file = space();
        assert_eq!(file.len(), 128 + 6 * SIZE * SIZE * 4);
        let faces: Vec<&[[u8; 4]]> = file[128..].as_chunks::<4>().0.chunks(SIZE * SIZE).collect();
        let mut east = faces[0].to_vec();
        assert!(east.iter().any(|pixel| pixel[0] > 200), "no bright star");
        east.sort_unstable();
        assert_eq!(east[east.len() / 2], [0, 0, 0, 255]);
        let (across, down) = place(1, CORE_PRIME.towards).unwrap();
        let at = |part: f32| ((part + 1.0) / 2.0 * SIZE as f32) as usize;
        let sun = faces[1][at(down) * SIZE + at(across)];
        assert!(sun.iter().all(|&part| part > 240), "{sun:?}");
    }
}
