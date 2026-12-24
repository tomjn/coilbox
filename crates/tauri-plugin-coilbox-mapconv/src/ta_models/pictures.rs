//! Models made from Total Annihilation's scenery pictures (#6496): each is a
//! shape from [`super::shape`] with the feature's own picture on it. The
//! pictures of a map share a few sheets.

use coilbox_3do_convert::{pack, Packed, Tile};
use coilbox_s3o::{Model, Piece, PrimitiveType, Vertex};
use coilbox_ta::{Frame, Palette};
use image::{Rgba, RgbaImage};

use super::form::Form;
use super::shape::{back, mesh, plain, Mesh, Painted};
use super::SIZES;

/// The most sheets a map's pictures are put on before they are drawn smaller.
/// Each is two textures of up to 2048 pixels a side.
const MOST_SHEETS: usize = 4;

/// How much light a model gives off by itself, in the red of its second
/// texture. TA painted the light into its pictures, so they are shown as they
/// are: every normal points down, where no sun reaches, and this adds to the
/// engine's default ambient light of 0.4 to make 1.
const GLOW: u8 = 153;

/// The same for Metal Factions, which sets an ambient light of 0.7.
const LIT_GLOW: u8 = 77;

/// The blue of the second texture. The engine leaves it alone. Games with an older copy
/// of Beyond All Reason's shader take it for how rough a thing is, and 0 is a mirror.
const ROUGH: u8 = 200;

/// The blue for Beyond All Reason itself. Anything less rough reflects the ground, as
/// the normals point down, and that tints it and changes from moment to moment.
const BAR_ROUGH: u8 = 255;

/// The glow that Beyond All Reason needs to show a pixel as bright as it is, for some
/// brightnesses. Its shader makes what is dark darker and what is bright brighter. These
/// were read off a chart of greys in the game, with its bloom on as it is by default.
const BAR_GLOW: [(f32, f32); 12] = [
    (0.0, 0.5),
    (12.0, 0.45),
    (24.0, 0.4),
    (36.0, 0.34),
    (50.0, 0.28),
    (64.0, 0.24),
    (80.0, 0.21),
    (96.0, 0.17),
    (112.0, 0.15),
    (128.0, 0.133),
    (144.0, 0.12),
    (255.0, 0.12),
];

/// The red of the second texture for Beyond All Reason, for a pixel of this colour.
fn bar_glow(colour: [u8; 3]) -> u8 {
    let [r, g, b] = colour.map(f32::from);
    let bright = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    let next = BAR_GLOW.iter().position(|&(at, _)| at >= bright);
    let next = next.unwrap_or(BAR_GLOW.len() - 1).max(1);
    let ((from, low), (to, high)) = (BAR_GLOW[next - 1], BAR_GLOW[next]);
    let glow = low + (high - low) * ((bright - from) / (to - from)).min(1.0);
    (glow * 255.0).round() as u8
}

/// A feature's picture, to be made into a model.
pub struct Drawing {
    /// The name of the model.
    pub name: String,
    pub form: Form,
    /// The pictures it plays, one after the other, or just one.
    pub frames: Vec<Frame>,
    pub shadow: Option<Frame>,
    pub height: f32,
}

/// Two textures that models share.
pub struct Sheet {
    /// The colours, with no alpha, which would be the player's colour.
    pub colours: RgbaImage,
    /// Where to draw, in the alpha, and the light in the red.
    pub mask: RgbaImage,
    /// The same with the light for Metal Factions.
    pub lit: RgbaImage,
    /// The same with the light for Beyond All Reason.
    pub bar: RgbaImage,
}

/// The names of the textures of sheet `number`, in the order of [`Sheet`].
pub fn textures(number: usize) -> [String; 4] {
    ["", "_mask", "_mask_lit", "_mask_bar"]
        .map(|end| format!("ta_pictures_{}{end}.png", number + 1))
}

/// The models of one drawing. The game that plays the map gets one of them. They have
/// the same size, and all show TA's camera the same.
pub struct Models {
    /// For any game: its cards are cut to their outline.
    pub any: Model,
    /// For a game with the engine's own shader, if it has cards: they are plain
    /// rectangles.
    pub plain: Option<Model>,
    /// For Metal Factions. Its cards are plain too, and it gives off less light.
    pub lit: Model,
    /// For Beyond All Reason. Only its light is not that of `any`.
    pub bar: Model,
}

/// `frame` drawn `scale` times as large, with `room` clear pixels round it.
/// Clear pixels take the colour of the nearest drawn one, or the engine would
/// mix black into the edges.
fn tile(name: String, frame: &Painted, scale: u32, room: u32) -> Tile {
    let (width, height) = (frame.width as u32, frame.height as u32);
    let near = nearest(&frame.pixels, frame.width);
    let image = RgbaImage::from_fn(
        width * scale + 2 * room,
        height * scale + 2 * room,
        |x, y| {
            let from = |at: u32, side: u32| {
                let at = at as i32 - room as i32;
                let inside = at.clamp(0, (side * scale) as i32 - 1);
                (inside as usize / scale as usize, inside == at)
            };
            let ((x, in_x), (y, in_y)) = (from(x, width), from(y, height));
            let at = y * frame.width + x;
            let [r, g, b] = near[at];
            let drawn = in_x && in_y && frame.pixels[at].is_some();
            Rgba([r, g, b, if drawn { 255 } else { 0 }])
        },
    );
    Tile { name, image }
}

/// `frame` in colour, clear where TA draws nothing.
pub fn whole(frame: &Frame, palette: &Palette) -> RgbaImage {
    tile(String::new(), &Painted::of(frame, palette), 1, 0).image
}

/// The colour of each pixel, or of one near it where it is clear.
fn nearest(pixels: &[Option<[u8; 3]>], width: usize) -> Vec<[u8; 3]> {
    let mut colours = pixels.to_vec();
    let height = pixels.len() / width.max(1);
    let mut edge: Vec<usize> = (0..colours.len())
        .filter(|&at| colours[at].is_some())
        .collect();
    while !edge.is_empty() {
        let mut next = Vec::new();
        for at in edge {
            let (x, y) = (at % width, at / width);
            let around = [
                (x > 0).then(|| at - 1),
                (x + 1 < width).then(|| at + 1),
                (y > 0).then(|| at - width),
                (y + 1 < height).then(|| at + width),
            ];
            for to in around.into_iter().flatten() {
                if colours[to].is_none() {
                    colours[to] = colours[at];
                    next.push(to);
                }
            }
        }
        edge = next;
    }
    colours.into_iter().map(|c| c.unwrap_or_default()).collect()
}

fn tile_name(drawing: &Drawing, frame: usize) -> String {
    format!("{}/{frame}", drawing.name)
}

/// Puts `tiles`, a list for each drawing, on as few sheets as they fit, `most`
/// at the most. A drawing's own are never split. The last drawing on each sheet
/// comes with it.
fn arrange(tiles: &[Vec<Tile>], most: usize) -> Option<Vec<(usize, Packed)>> {
    if tiles.is_empty() {
        return Some(Vec::new());
    }
    if most == 0 {
        return None;
    }
    let all = |tiles: &[Vec<Tile>]| -> Option<Packed> {
        let tiles: Vec<Tile> = tiles
            .iter()
            .flatten()
            .map(|tile| Tile {
                name: tile.name.clone(),
                image: tile.image.clone(),
            })
            .collect();
        pack(&tiles).ok()
    };
    // The most from the front that fit, found by halves.
    let (mut fit, mut packed, mut past) = (0, None, tiles.len() + 1);
    let mut count = tiles.len();
    while fit + 1 < past {
        match all(&tiles[..count]) {
            Some(done) => (fit, packed) = (count, Some(done)),
            None => past = count,
        }
        count = (fit + past) / 2;
    }
    let mut sheets = vec![(fit, packed?)];
    let rest = arrange(&tiles[fit..], most - 1)?;
    sheets.extend(rest.into_iter().map(|(end, packed)| (fit + end, packed)));
    Some(sheets)
}

/// The models of each of `drawings`, in their order, and the sheets they use. A
/// drawing with no pixels is `None`.
pub fn draw(
    drawings: &[Drawing],
    palette: &Palette,
) -> Result<(Vec<Option<Models>>, Vec<Sheet>), String> {
    // As they go on the sheets, some with a picture for the back.
    let painted: Vec<Vec<Painted>> = drawings
        .iter()
        .map(|drawing| {
            let frames = drawing.frames.iter();
            frames
                .map(|frame| {
                    let stone = back(drawing.form, frame, drawing.shadow.as_ref());
                    let front = Painted::of(frame, palette);
                    stone.map_or(front.clone(), |stone| stone.under(&front))
                })
                .collect()
        })
        .collect();
    for (scale, room) in SIZES {
        // More than fits at any arrangement is not worth drawing first.
        let pixels: usize = painted
            .iter()
            .flatten()
            .map(|frame| {
                let side = |side: usize| side * scale as usize + 2 * room as usize;
                side(frame.width) * side(frame.height)
            })
            .sum();
        let side = coilbox_3do_convert::MAX_SIDE as usize;
        if pixels > MOST_SHEETS * side * side {
            continue;
        }
        let tiles: Vec<Vec<Tile>> = drawings
            .iter()
            .zip(&painted)
            .map(|(drawing, painted)| {
                let frames = painted.iter().enumerate();
                frames
                    .map(|(n, frame)| tile(tile_name(drawing, n), frame, scale, room))
                    .collect()
            })
            .collect();
        let Some(sheets) = arrange(&tiles, MOST_SHEETS) else {
            continue;
        };
        let models = drawings
            .iter()
            .enumerate()
            .map(|(at, drawing)| {
                let number = sheets.iter().position(|(end, _)| at < *end)?;
                models(drawing, &sheets[number].1, textures(number), scale, room)
            })
            .collect();
        let sheets = sheets
            .into_iter()
            .map(|(_, Packed { image, .. })| Sheet {
                mask: map(&image, |[.., a]| [GLOW, 0, ROUGH, a]),
                lit: map(&image, |[.., a]| [LIT_GLOW, 0, ROUGH, a]),
                bar: map(&image, |[r, g, b, a]| {
                    [bar_glow([r, g, b]), 0, BAR_ROUGH, a]
                }),
                colours: map(&image, |[r, g, b, _]| [r, g, b, 0]),
            })
            .collect();
        return Ok((models, sheets));
    }
    Err("the map's scenery pictures are too large for the textures".to_string())
}

fn map(image: &RgbaImage, change: impl Fn([u8; 4]) -> [u8; 4]) -> RgbaImage {
    RgbaImage::from_fn(image.width(), image.height(), |x, y| {
        Rgba(change(image.get_pixel(x, y).0))
    })
}

fn models(
    drawing: &Drawing,
    packed: &Packed,
    [colours, mask, lit, bar]: [String; 4],
    scale: u32,
    room: u32,
) -> Option<Models> {
    let meshes = |of: fn(Form, &Frame, Option<&Frame>, f32) -> Mesh| -> Vec<Mesh> {
        let frames = drawing.frames.iter();
        frames
            .map(|frame| of(drawing.form, frame, drawing.shadow.as_ref(), drawing.height))
            .collect()
    };
    let any = model(
        drawing,
        packed,
        meshes(mesh),
        [&colours, &mask],
        scale,
        room,
    )?;
    let plain = drawing.form.has_cards().then(|| {
        let made = model(
            drawing,
            packed,
            meshes(plain),
            [&colours, &mask],
            scale,
            room,
        )?;
        // The same size, whatever is clear at the edges.
        Some(Model {
            root: made.root,
            ..any.clone()
        })
    });
    let plain = plain.flatten();
    let lit = Model {
        texture2: lit,
        ..plain.as_ref().unwrap_or(&any).clone()
    };
    let bar = Model {
        texture2: bar,
        ..any.clone()
    };
    Some(Models {
        any,
        plain,
        lit,
        bar,
    })
}

fn model(
    drawing: &Drawing,
    packed: &Packed,
    meshes: Vec<Mesh>,
    [texture1, texture2]: [&str; 2],
    scale: u32,
    room: u32,
) -> Option<Model> {
    let side = packed.image.width() as f32;
    let all = || meshes.iter().flat_map(|mesh| &mesh.corners).map(|c| c.at);
    all().next()?;
    let ends = |n: usize| {
        all().fold((f32::MAX, f32::MIN), |(low, high), at| {
            (low.min(at[n]), high.max(at[n]))
        })
    };
    let ends = [ends(0), ends(1), ends(2)];
    let mid = ends.map(|(low, high)| (low + high) / 2.0);
    let radius = all()
        .map(|at| (0..3).map(|n| (at[n] - mid[n]).powi(2)).sum::<f32>().sqrt())
        .fold(0.0, f32::max);

    let mut pieces: Vec<Piece> = meshes
        .into_iter()
        .enumerate()
        .map(|(n, mesh)| {
            let place = packed.placements[&tile_name(drawing, n)];
            let on = |at: f32, from: u32| (from as f32 + room as f32 + at * scale as f32) / side;
            Piece {
                name: format!("frame{n}"),
                primitive_type: PrimitiveType::Triangles,
                offset: [0.0; 3],
                vertices: mesh
                    .corners
                    .iter()
                    .map(|corner| Vertex {
                        pos: corner.at,
                        normal: [0.0, -1.0, 0.0],
                        uv: [on(corner.on[0], place.left), on(corner.on[1], place.top)],
                    })
                    .collect(),
                indices: mesh.indices,
                children: Vec::new(),
            }
        })
        .collect();
    let root = if pieces.len() == 1 {
        Piece {
            name: "base".to_string(),
            ..pieces.remove(0)
        }
    } else {
        Piece {
            name: "base".to_string(),
            primitive_type: PrimitiveType::Triangles,
            offset: [0.0; 3],
            vertices: Vec::new(),
            indices: Vec::new(),
            children: pieces,
        }
    };
    Some(Model {
        radius,
        height: ends[1].1,
        mid,
        texture1: texture1.to_string(),
        texture2: texture2.to_string(),
        root,
    })
}

/// The picture of something TA paints half see-through, for the engine to lay
/// on the ground with its middle at the anchor. Answers how many 16 pixels wide
/// and high it is, before it is drawn twice as large.
pub fn decal(frame: &Frame, palette: &Palette) -> (RgbaImage, u32, u32) {
    let half = |anchor: i32, side: usize| {
        let reach = anchor.max(side as i32 - anchor).max(1) as u32;
        reach.div_ceil(8)
    };
    let across = half(frame.anchor.0, frame.width);
    let along = half(frame.anchor.1, frame.height);
    let near = nearest(&Painted::of(frame, palette).pixels, frame.width);
    let image = RgbaImage::from_fn(across * 32, along * 32, |x, y| {
        let x = (x / 2) as i32 - (across * 8) as i32 + frame.anchor.0;
        let y = (y / 2) as i32 - (along * 8) as i32 + frame.anchor.1;
        let to = |at: i32, side: usize| at.clamp(0, side as i32 - 1);
        let (in_x, in_y) = (to(x, frame.width), to(y, frame.height));
        let at = in_y as usize * frame.width + in_x as usize;
        let [r, g, b] = near[at];
        let drawn = (in_x, in_y) == (x, y) && frame.pixels[at].is_some();
        Rgba([r, g, b, if drawn { crate::ta_marks::HALF } else { 0 }])
    });
    (image, across, along)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_picture_is_as_bright_as_ta_has_it_in_the_light_of_each_game() {
        for (ambient, glow) in [(0.4, GLOW), (0.7, LIT_GLOW)] {
            let bright: f32 = ambient + f32::from(glow) / 255.0;
            assert!((bright - 1.0).abs() < 0.01, "{bright}");
        }
    }

    #[test]
    fn what_is_dark_glows_more_in_beyond_all_reason() {
        let glow: Vec<u8> = (0..=255).map(|n| bar_glow([n; 3])).collect();
        assert!(glow.is_sorted_by(|a, b| a >= b));
        assert_eq!((glow[0], glow[80], glow[255]), (128, 54, 31));
    }

    #[test]
    fn the_models_of_a_picture_differ_only_in_their_light_and_their_cards() {
        let round = |x: f32, y: f32| (x - 20.0).hypot(y - 20.0) < 19.0;
        let frame = Frame {
            width: 40,
            height: 40,
            anchor: (20, 38),
            pixels: (0..1600)
                .map(|at| round((at % 40) as f32, (at / 40) as f32).then_some(1))
                .collect(),
        };
        let drawing = |name: &str, form| Drawing {
            name: name.to_string(),
            form,
            frames: vec![frame.clone()],
            shadow: None,
            height: 30.0,
        };
        let drawings = [drawing("rock", Form::Boulders), drawing("tree", Form::Tree)];
        let palette = Palette([[90, 80, 70]; 256]);
        let (models, sheets) = draw(&drawings, &palette).unwrap();
        let [Some(rock), Some(tree)] = &models[..] else {
            panic!("both are drawn");
        };
        assert!(rock.plain.is_none());
        assert_eq!(rock.any.root, rock.lit.root);
        let plain = tree.plain.as_ref().unwrap();
        assert_eq!(plain.root, tree.lit.root);
        assert!(plain.root.indices.len() < tree.any.root.indices.len());
        assert_eq!(tree.any.root, tree.bar.root);
        let [colours, mask, lit, bar] = textures(0);
        for (one, second) in [
            (&tree.any, &mask),
            (plain, &mask),
            (&tree.lit, &lit),
            (&tree.bar, &bar),
        ] {
            assert_eq!((&one.texture1, &one.texture2), (&colours, second));
            let size = |model: &Model| (model.radius, model.height, model.mid);
            assert_eq!(size(one), size(&tree.any));
        }
        let [sheet] = &sheets[..] else {
            panic!("one sheet is enough");
        };
        for (a, b) in sheet.mask.pixels().zip(sheet.lit.pixels()) {
            assert_eq!((a[0], b[0]), (GLOW, LIT_GLOW));
            assert_eq!(a.0[1..], b.0[1..]);
        }
        // They leave out the same.
        for (a, b) in sheet.mask.pixels().zip(sheet.bar.pixels()) {
            assert_eq!((b[1], b[2], b[3]), (0, BAR_ROUGH, a[3]));
        }
    }
}
