//! Models made from Total Annihilation's scenery pictures (#6496): each is a
//! shape from [`super::shape`] with the feature's own picture on it. The
//! pictures of a map share a few sheets.

use coilbox_3do_convert::{pack, Packed, Tile};
use coilbox_s3o::{Model, Piece, PrimitiveType, Vertex};
use coilbox_ta::{Frame, Palette};
use image::{Rgba, RgbaImage};

use super::form::Form;
use super::shape::{mesh, Mesh};
use super::SIZES;

/// The most sheets a map's pictures are put on before they are drawn smaller.
/// Each is two textures of up to 2048 pixels a side.
const MOST_SHEETS: usize = 4;

/// How much light a model gives off by itself, in the red of its second
/// texture. TA painted the light into its pictures, so they are shown as they
/// are: every normal points down, where no sun reaches, and this adds to the
/// engine's default ambient light of 0.4 to make 1.
const GLOW: u8 = 153;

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
}

/// The names of the textures of sheet `number`.
pub fn textures(number: usize) -> [String; 2] {
    [
        format!("ta_pictures_{}.png", number + 1),
        format!("ta_pictures_{}_mask.png", number + 1),
    ]
}

/// `frame` drawn `scale` times as large, with `room` clear pixels round it.
/// Clear pixels take the colour of the nearest drawn one, or the engine would
/// mix black into the edges.
fn tile(name: String, frame: &Frame, palette: &Palette, scale: u32, room: u32) -> Tile {
    let (width, height) = (frame.width as u32, frame.height as u32);
    let near = nearest_colours(frame);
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
            let [r, g, b] = palette.0[usize::from(near[at])];
            let drawn = in_x && in_y && frame.pixels[at].is_some();
            Rgba([r, g, b, if drawn { 255 } else { 0 }])
        },
    );
    Tile { name, image }
}

/// `frame` in colour, clear where TA draws nothing.
pub fn whole(frame: &Frame, palette: &Palette) -> RgbaImage {
    tile(String::new(), frame, palette, 1, 0).image
}

/// The colour of each pixel, or of one near it where it is clear.
fn nearest_colours(frame: &Frame) -> Vec<u8> {
    let mut colours = frame.pixels.clone();
    let mut edge: Vec<usize> = (0..colours.len())
        .filter(|&at| colours[at].is_some())
        .collect();
    while !edge.is_empty() {
        let mut next = Vec::new();
        for at in edge {
            let (x, y) = (at % frame.width, at / frame.width);
            let around = [
                (x > 0).then(|| at - 1),
                (x + 1 < frame.width).then(|| at + 1),
                (y > 0).then(|| at - frame.width),
                (y + 1 < frame.height).then(|| at + frame.width),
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
    colours.into_iter().map(|c| c.unwrap_or(0)).collect()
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

/// The model of each of `drawings`, in their order, and the sheets they use. A
/// drawing with no pixels is `None`.
pub fn draw(
    drawings: &[Drawing],
    palette: &Palette,
) -> Result<(Vec<Option<Model>>, Vec<Sheet>), String> {
    for (scale, room) in SIZES {
        // More than fits at any arrangement is not worth drawing first.
        let pixels: usize = drawings
            .iter()
            .flat_map(|drawing| &drawing.frames)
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
            .map(|drawing| {
                let frames = drawing.frames.iter().enumerate();
                frames
                    .map(|(n, frame)| tile(tile_name(drawing, n), frame, palette, scale, room))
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
                model(drawing, &sheets[number].1, textures(number), scale, room)
            })
            .collect();
        let sheets = sheets
            .into_iter()
            .map(|(_, Packed { image, .. })| Sheet {
                mask: map(&image, |[.., a]| [GLOW, 0, 0, a]),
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

fn model(
    drawing: &Drawing,
    packed: &Packed,
    [texture1, texture2]: [String; 2],
    scale: u32,
    room: u32,
) -> Option<Model> {
    let side = packed.image.width() as f32;
    let meshes: Vec<Mesh> = drawing
        .frames
        .iter()
        .map(|frame| mesh(drawing.form, frame, drawing.shadow.as_ref(), drawing.height))
        .collect();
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
        texture1,
        texture2,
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
    let near = nearest_colours(frame);
    let image = RgbaImage::from_fn(across * 32, along * 32, |x, y| {
        let x = (x / 2) as i32 - (across * 8) as i32 + frame.anchor.0;
        let y = (y / 2) as i32 - (along * 8) as i32 + frame.anchor.1;
        let to = |at: i32, side: usize| at.clamp(0, side as i32 - 1);
        let (in_x, in_y) = (to(x, frame.width), to(y, frame.height));
        let at = in_y as usize * frame.width + in_x as usize;
        let [r, g, b] = palette.0[usize::from(near[at])];
        let drawn = (in_x, in_y) == (x, y) && frame.pixels[at].is_some();
        Rgba([r, g, b, if drawn { crate::ta_marks::HALF } else { 0 }])
    });
    (image, across, along)
}
