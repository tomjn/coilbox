//! The light Total Annihilation puts on its models, painted onto them. The game draws
//! each pixel in one of the 32 shades of `palettes/palette.shd`, by which way the faces
//! at the corners round it look. No game that plays an imported map lights a model that
//! way, so it is on the texture and the engine's sun reaches little or none of it, as
//! with the pictures.

use std::collections::BTreeMap;

use coilbox_3do::{Model, Piece, Texture};
use coilbox_ta::{Files, Frame, Game, Palette};
use image::imageops::{resize, FilterType};
use image::{Rgba, RgbaImage};

const SHADES: usize = 32;

/// How bright a corner is by how far it looks east, up and south. Read off 116 faces
/// tilted 116 ways in Open Annihilation, all of which it gives the right shade.
const LIGHT: [f32; 3] = [3.99, -5.03, 1.245];

/// How many pixels of texture a face gets for each of TA's that it is long. Every face
/// with its own shades has its own piece of the sheet, and most are much smaller than
/// the texture on them. The first at which all of a map's faces fit is taken, and at the
/// last each has the least there can be.
pub const DETAIL: [f32; 3] = [2.0, 1.0, 0.0];

/// What is on a face: the shades at its corners, how large its texture has to be, and
/// the texture.
type Tile = (Vec<u8>, [u32; 2], Texture);

/// TA's table: for each shade, the colour that each colour turns into.
pub struct Shades(Vec<u8>);

impl Shades {
    /// `None` for TA: Kingdoms, which lights its models another way, and for a game
    /// without the file.
    pub fn of(files: &Files) -> Option<Self> {
        let is_ta = files.install.game() == Game::TotalAnnihilation;
        let table = files.read("palettes/palette.shd").ok()??;
        (is_ta && table.len() >= SHADES * 256).then_some(Self(table))
    }

    /// What is on the faces that [`shade`] called `name`. `None` where the game has no
    /// such texture. `picture` makes one of a texture.
    pub fn tile(
        &self,
        name: &str,
        frames: &BTreeMap<String, Frame>,
        palette: &Palette,
        picture: impl Fn(&Frame, &Palette) -> RgbaImage,
    ) -> Option<RgbaImage> {
        let (corners, size, what) = parts(name)?;
        // The number of each pixel's colour, in all three of its colours.
        let numbers = Palette(std::array::from_fn(|n| [n as u8; 3]));
        let mut tile = match what {
            Texture::Name(name) => picture(frames.get(&name)?, &numbers),
            Texture::Palette(colour) => {
                let number = u8::try_from(colour).ok()?;
                RgbaImage::from_pixel(size[0], size[1], Rgba([number, number, number, 0]))
            }
        };
        let (width, height) = (tile.width() as f32, tile.height() as f32);
        for (x, y, pixel) in tile.enumerate_pixels_mut() {
            let (u, v) = ((x as f32 + 0.5) / width, (y as f32 + 0.5) / height);
            let shade = between(&corners, u, v) as usize;
            let colour = self.0[shade.min(SHADES - 1) * 256 + usize::from(pixel[0])];
            let [r, g, b] = palette.0[usize::from(colour)];
            *pixel = Rgba([r, g, b, pixel[3]]);
        }
        let [across, down] = [size[0].min(tile.width()), size[1].min(tile.height())];
        if (across, down) != tile.dimensions() {
            // TA's own pixels and none between them. The few colours make a small file.
            tile = resize(&tile, across, down, FilterType::Nearest);
        }
        Some(tile)
    }
}

/// The shade there on a face with these at its corners, which the texture's corners are
/// on. A face of three has those of its top left, top right and bottom right.
fn between(corners: &[u8], u: f32, v: f32) -> f32 {
    let at = |n: usize| f32::from(corners[n]);
    if corners.len() < 4 {
        return (at(0) + (at(1) - at(0)) * u + (at(2) - at(1)) * v).max(0.0);
    }
    let (top, bottom) = (at(0) + (at(1) - at(0)) * u, at(3) + (at(2) - at(3)) * u);
    top + (bottom - top) * v
}

/// The shade of a corner that looks this way. The sum is cut to a whole number, and what
/// is under 0 counts back from the last shade. So a corner towards the light gets one of
/// the last, which are bright, and one edge on to it or turned away gets one of the
/// first, which are black or close to it.
fn shade_of(normal: [f32; 3]) -> u8 {
    let sum: f32 = (0..3).map(|n| normal[n] * LIGHT[n]).sum();
    (sum as i32).rem_euclid(SHADES as i32) as u8
}

/// The size of the texture of a face with these corners, up to the next power of two so
/// that more faces share one.
fn size(corners: &[[f32; 3]], detail: f32) -> [u32; 2] {
    let long = |a: usize, b: usize| {
        let away: f32 = (0..3)
            .map(|n| (corners[a][n] - corners[b][n]).powi(2))
            .sum();
        away.sqrt()
    };
    let (across, down) = match corners.len() {
        3 => (long(0, 1), long(1, 2)),
        4 => (long(0, 1).max(long(2, 3)), long(1, 2).max(long(3, 0))),
        // It shows one pixel.
        _ => (0.0, 0.0),
    };
    [across, down].map(|long| {
        ((long * detail).ceil() as u32)
            .clamp(2, 256)
            .next_power_of_two()
    })
}

/// Names what is on each face of `model` by the shades at its corners and its size, for
/// [`Shades::tile`], with this much [`DETAIL`].
pub fn shade(model: &mut Model, detail: f32) {
    fn all(piece: &mut Piece, detail: f32) {
        // The game takes the average of the faces at a corner as it is. So where they
        // look different ways it is shorter, and the light on it weaker.
        let mut corners = vec![([0.0f32; 3], 0.0f32); piece.vertices.len()];
        for face in &piece.primitives {
            for &at in &face.indices {
                let (sum, count) = &mut corners[at as usize];
                (0..3).for_each(|n| sum[n] += face.normal[n]);
                *count += 1.0;
            }
        }
        for face in &mut piece.primitives {
            let mut shades: Vec<u8> = face
                .indices
                .iter()
                .map(|&at| {
                    let (sum, count) = corners[at as usize];
                    shade_of(sum.map(|n| n / count))
                })
                .collect();
            // A texture has no more than four corners, and a face with more is one
            // pixel of it.
            if !matches!(shades.len(), 3 | 4) {
                let sum: u32 = shades.iter().map(|&shade| u32::from(shade)).sum();
                shades = vec![(sum / shades.len().max(1) as u32) as u8; 3];
            }
            let shades: Vec<String> = shades.iter().map(u8::to_string).collect();
            let shades = shades.join(",");
            let places: Vec<[f32; 3]> = face
                .indices
                .iter()
                .map(|&at| piece.vertices[at as usize])
                .collect();
            let [across, down] = size(&places, detail);
            let look = format!("{shades}:{across}:{down}");
            let name = match &face.texture {
                Texture::Name(name) => format!("{look}/{name}"),
                Texture::Palette(colour @ 0..256) => format!("{look}#{colour}"),
                // No colour of the palette, so it stays as one that has none.
                Texture::Palette(_) => continue,
            };
            face.texture = Texture::Name(name);
        }
        for child in &mut piece.children {
            all(child, detail);
        }
    }
    all(&mut model.root, detail);
}

/// What a name that [`shade`] gave says.
pub fn parts(name: &str) -> Option<Tile> {
    let end = name.find(['/', '#'])?;
    let mut look = name[..end].split(':');
    let shades: Result<Vec<u8>, _> = look.next()?.split(',').map(str::parse).collect();
    let shades = shades.ok().filter(|shades| matches!(shades.len(), 3 | 4))?;
    let size = [look.next()?.parse().ok()?, look.next()?.parse().ok()?];
    let what = &name[end + 1..];
    let what = match name.as_bytes()[end] {
        b'/' => Texture::Name(what.to_string()),
        _ => Texture::Palette(what.parse().ok()?),
    };
    Some((shades, size, what))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_corner_is_in_the_shade_the_game_gives_it() {
        // Up, then to the west, east, south and north, then down.
        let ways = [
            [0.0, 1.0, 0.0],
            [-1.0, 0.0, 0.0],
            [1.0, 0.0, 0.0],
            [0.0, 0.0, 1.0],
            [0.0, 0.0, -1.0],
            [0.0, -1.0, 0.0],
        ];
        assert_eq!(ways.map(shade_of), [27, 29, 3, 1, 31, 5]);
        // Towards the light, which is high in the west.
        assert_eq!(shade_of([-0.611, 0.768, -0.19]), 26);
    }

    #[test]
    fn a_shade_blends_from_corner_to_corner() {
        let square = [10, 20, 40, 30];
        assert_eq!(between(&square, 0.0, 0.0), 10.0);
        assert_eq!(between(&square, 1.0, 1.0), 40.0);
        assert_eq!(between(&square, 0.5, 0.5), 25.0);
        let three = [10, 20, 40];
        assert_eq!(between(&three, 1.0, 0.0), 20.0);
        assert_eq!(between(&three, 1.0, 1.0), 40.0);
        assert_eq!(between(&three, 0.5, 0.5), 25.0);
    }

    #[test]
    fn a_texture_is_as_large_as_its_face_needs() {
        let square = [
            [0.0, 0.0, 0.0],
            [9.0, 0.0, 0.0],
            [9.0, 0.0, 3.0],
            [0.0, 0.0, 3.0],
        ];
        assert_eq!(size(&square, 2.0), [32, 8]);
        assert_eq!(size(&square, 1.0), [16, 4]);
        assert_eq!(size(&square[..3], 1.0), [16, 4]);
    }

    #[test]
    fn a_model_turned_round_swaps_its_light_and_dark_sides() {
        let face = |normal, from, texture| coilbox_3do::Primitive {
            indices: (from..from + 3).collect(),
            texture,
            normal,
            vertex_normals: vec![normal; 3],
        };
        let mut model = coilbox_3do::Model {
            radius: 1.0,
            height: 1.0,
            mid: [0.0; 3],
            base_plate_faces: 0,
            root: Piece {
                name: "base".to_string(),
                offset: [0.0; 3],
                vertices: vec![[0.0; 3]; 6],
                primitives: vec![
                    face([-1.0, 0.0, 0.0], 0, Texture::Name("metal".to_string())),
                    face([1.0, 0.0, 0.0], 3, Texture::Palette(77)),
                ],
                children: Vec::new(),
            },
        };
        let shades = |model: &Model| -> Vec<_> {
            let names = coilbox_3do_convert::tile_names(model).into_iter();
            names
                .map(|name| parts(&name).unwrap())
                .map(|(shades, _, what)| (shades, what))
                .collect()
        };
        let metal = || Texture::Name("metal".to_string());
        let mut turned = model.clone();
        super::super::turn(&mut turned);
        shade(&mut model, 1.0);
        assert_eq!(
            shades(&model),
            [(vec![29; 3], metal()), (vec![3; 3], Texture::Palette(77))]
        );
        shade(&mut turned, 1.0);
        assert_eq!(
            shades(&turned),
            [(vec![3; 3], metal()), (vec![29; 3], Texture::Palette(77))]
        );
    }
}
