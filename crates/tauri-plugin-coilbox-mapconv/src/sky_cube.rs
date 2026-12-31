//! Skies as DDS cube maps, the one kind of sky picture the engine draws as it
//! is. It turns a flat picture into a cube map itself, and on a Mac that comes
//! out black (#6510).

use image::RgbImage;
use std::f32::consts::{PI, TAU};

/// The direction of a point on a face of the cube, from -1 to 1 across and down.
/// The faces are in a DDS file's order: east, west, up, down, south, north.
pub fn towards(face: usize, across: f32, down: f32) -> [f32; 3] {
    match face {
        0 => [1.0, -down, -across],
        1 => [-1.0, -down, across],
        2 => [across, 1.0, down],
        3 => [across, -1.0, -down],
        4 => [across, -down, 1.0],
        _ => [-across, -down, -1.0],
    }
}

/// Where the centre of a pixel is on a face `size` pixels wide, from -1 to 1.
pub fn pixel_centre(at: usize, size: usize) -> f32 {
    (at as f32 + 0.5) / size as f32 * 2.0 - 1.0
}

/// The header of an uncompressed cube map, 32 bits to a pixel.
fn header(size: usize) -> Vec<u8> {
    let size = size as u32;
    let mut words = [0_u32; 31];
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

/// The file for a cube map with faces `size` pixels wide. `face` gives the
/// pixels of one, row by row from the top, as red, green and blue up to 255.
pub fn dds(size: usize, face: impl Fn(usize) -> Vec<[f32; 3]>) -> Vec<u8> {
    let mut bytes = header(size);
    bytes.reserve(6 * size * size * 4);
    for at in 0..6 {
        for [red, green, blue] in face(at) {
            let level = |part: f32| part.round().min(255.0) as u8;
            bytes.extend([level(blue), level(green), level(red), 255]);
        }
    }
    bytes
}

/// The widest that a face is. In its middle a face of 1,024 is as fine as a picture 1,608 high.
const WIDEST: usize = 1024;

/// The cube map the engine would make from a flat 2:1 sky picture, read as
/// `EquiRectConverterFS.glsl` reads it. The faces are as tall as the picture, up to [`WIDEST`].
pub fn from_panorama(sky: &RgbImage) -> Vec<u8> {
    let size = (sky.height() as usize).min(WIDEST);
    dds(size, |face| {
        (0..size * size)
            .map(|at| {
                let across = pixel_centre(at % size, size);
                panorama_colour(sky, towards(face, across, pixel_centre(at / size, size)))
            })
            .collect()
    })
}

/// The colour of a flat sky picture in a world direction, blended from the four
/// pixels nearest to it.
fn panorama_colour(sky: &RgbImage, [x, y, z]: [f32; 3]) -> [f32; 3] {
    let (width, height) = (sky.width() as f32, sky.height() as f32);
    let up = y / (x * x + y * y + z * z).sqrt();
    let column = (z.atan2(x) / TAU + 0.5) * width - 0.5;
    let row = up.acos() / PI * height - 0.5;
    let (right, below) = (column - column.floor(), row - row.floor());
    let pixel = |column: f32, row: f32| {
        // The picture's sides meet. Its top and bottom are straight up and down.
        let column = column.rem_euclid(width) as u32 % sky.width();
        let row = row.clamp(0.0, height - 1.0) as u32;
        sky.get_pixel(column, row).0.map(f32::from)
    };
    let mix = |a: [f32; 3], b: [f32; 3], share: f32| {
        std::array::from_fn(|part| a[part] + (b[part] - a[part]) * share)
    };
    let along = |row: f32| {
        mix(
            pixel(column.floor(), row),
            pixel(column.floor() + 1.0, row),
            right,
        )
    };
    mix(along(row.floor()), along(row.floor() + 1.0), below)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgb;

    /// A picture whose colour is the direction each pixel shows.
    fn directions(height: u32) -> RgbImage {
        RgbImage::from_fn(height * 2, height, |column, row| {
            let turn = ((column as f32 + 0.5) / (height * 2) as f32 - 0.5) * TAU;
            let from_up = (row as f32 + 0.5) / height as f32 * PI;
            let out = from_up.sin();
            Rgb([out * turn.cos(), from_up.cos(), out * turn.sin()]
                .map(|part| ((part + 1.0) * 127.5).round() as u8))
        })
    }

    #[test]
    fn a_fine_picture_makes_no_wider_faces_than_1024() {
        assert_eq!(
            from_panorama(&directions(1536)).len(),
            128 + 6 * 1024 * 1024 * 4
        );
    }

    #[test]
    fn a_panorama_is_the_same_sky_as_a_cube_map() {
        let size = 128;
        let file = from_panorama(&directions(size as u32));
        assert_eq!(file.len(), 128 + 6 * size * size * 4);
        for (at, pixel) in file[128..].as_chunks::<4>().0.iter().enumerate() {
            let (face, at) = (at / (size * size), at % (size * size));
            let (across, down) = (pixel_centre(at % size, size), pixel_centre(at / size, size));
            let to = towards(face, across, down);
            let length = to.iter().map(|part| part * part).sum::<f32>().sqrt();
            let shown = [pixel[2], pixel[1], pixel[0]];
            for (shown, part) in shown.iter().zip(to) {
                let wanted = (part / length + 1.0) * 127.5;
                let off = (f32::from(*shown) - wanted).abs();
                assert!(off < 3.0, "face {face} {to:?}: {shown} not {wanted}");
            }
            assert_eq!(pixel[3], 255);
        }
    }
}
