//! Draws a converted model from the camera of Total Annihilation, which looks
//! down from the south and shows everything at one size.

use coilbox_s3o::Model;
use image::{Rgba, RgbaImage};

/// Pixels of a picture for each of TA's.
const SCALE: f32 = 4.0;
pub const SIDE: usize = 1024;

/// A corner on the picture: across, down, towards the camera, and where on the
/// texture.
pub type Corner = [f32; 5];

/// A picture being drawn, with how near each pixel is.
pub struct Canvas {
    pub pixels: Vec<Option<[u8; 3]>>,
    near: Vec<f32>,
}

impl Canvas {
    pub fn new() -> Self {
        Self {
            pixels: vec![None; SIDE * SIDE],
            near: vec![f32::MIN; SIDE * SIDE],
        }
    }

    /// Fills a face row by row, evenly between where the row meets its edges, as
    /// TA does. One turned away is not drawn, and neither is a hole.
    pub fn fill(&mut self, face: &[Corner], colour: impl Fn(f32, f32) -> Option<[u8; 3]>) {
        let turned: f32 = (0..face.len())
            .map(|at| (face[at], face[(at + 1) % face.len()]))
            .map(|(a, b)| a[0] * b[1] - b[0] * a[1])
            .sum();
        if turned <= 0.0 {
            return;
        }
        let rows = face.iter().map(|c| c[1]);
        let (top, bottom) = (
            rows.clone().fold(f32::MAX, f32::min),
            rows.fold(f32::MIN, f32::max),
        );
        for y in top.max(0.0) as usize..=(bottom.max(0.0) as usize).min(SIDE - 1) {
            let row = y as f32 + 0.5;
            let mut meets: Vec<Corner> = (0..face.len())
                .map(|at| (face[at], face[(at + 1) % face.len()]))
                .filter(|(a, b)| (a[1] <= row) != (b[1] <= row))
                .map(|(a, b)| between(a, b, (row - a[1]) / (b[1] - a[1])))
                .collect();
            meets.sort_by(|a, b| a[0].total_cmp(&b[0]));
            let (Some(&left), Some(&right)) = (meets.first(), meets.last()) else {
                continue;
            };
            for x in left[0].max(0.0) as usize..=(right[0].max(0.0) as usize).min(SIDE - 1) {
                let across = x as f32 + 0.5;
                if across < left[0] || across >= right[0] {
                    continue;
                }
                let here = between(left, right, (across - left[0]) / (right[0] - left[0]));
                let at = y * SIDE + x;
                if here[2] < self.near[at] - 0.01 {
                    continue;
                }
                if let Some(colour) = colour(here[3], here[4]) {
                    self.near[at] = here[2];
                    self.pixels[at] = Some(colour);
                }
            }
        }
    }

    /// What is drawn, cut to its edges and clear round it. `None` for nothing.
    pub fn cut(&self) -> Option<RgbaImage> {
        let drawn = || (0..SIDE * SIDE).filter(|&at| self.pixels[at].is_some());
        let (left, right) = (
            drawn().map(|at| at % SIDE).min()?,
            drawn().map(|at| at % SIDE).max()?,
        );
        let (top, bottom) = (drawn().next()? / SIDE, drawn().next_back()? / SIDE);
        let size = |from: usize, to: usize| (to - from + 1) as u32;
        Some(RgbaImage::from_fn(
            size(left, right),
            size(top, bottom),
            |x, y| {
                let at = (top + y as usize) * SIDE + left + x as usize;
                let [r, g, b] = self.pixels[at].unwrap_or_default();
                Rgba([r, g, b, if self.pixels[at].is_some() { 255 } else { 0 }])
            },
        ))
    }
}

impl Canvas {
    /// The same for the engine to lay on the ground with its middle where the model
    /// stands, as [`super::pictures::decal`] has it.
    pub fn on_ground(&self) -> Option<(RgbaImage, u32, u32)> {
        const DOUBLE: usize = SCALE as usize / 2;
        let half = SIDE / 2;
        let drawn = || (0..SIDE * SIDE).filter(|&at| self.pixels[at].is_some());
        let reach = |place: fn(usize) -> usize| {
            let most = drawn().map(|at| place(at).abs_diff(half) + 1).max()?;
            Some((most as u32).div_ceil(8 * SCALE as u32))
        };
        let (across, along) = (reach(|at| at % SIDE)?, reach(|at| at / SIDE)?);
        let image = RgbaImage::from_fn(across * 32, along * 32, |x, y| {
            let at = |at: u32, side: u32| {
                (half + at as usize * DOUBLE).checked_sub(side as usize * 16 * DOUBLE)
            };
            let pixel = at(y, along)
                .zip(at(x, across))
                .filter(|&(y, x)| y < SIDE && x < SIDE)
                .and_then(|(y, x)| self.pixels[y * SIDE + x]);
            match pixel {
                Some([r, g, b]) => Rgba([r, g, b, 255]),
                None => Rgba([0; 4]),
            }
        });
        Some((image, across, along))
    }
}

fn between(a: Corner, b: Corner, part: f32) -> Corner {
    std::array::from_fn(|n| a[n] + (b[n] - a[n]) * part)
}

/// Where TA's camera shows a place: half its height further up the screen.
pub fn seen([x, y, z]: [f32; 3], [u, v]: [f32; 2]) -> Corner {
    let middle = SIDE as f32 / 2.0;
    [
        x * SCALE + middle,
        (z - y / 2.0) * SCALE + middle,
        y * 2.0 + z,
        u,
        v,
    ]
}

/// The colour there, or nothing for a hole.
pub fn sample(image: &RgbaImage, u: f32, v: f32) -> Option<[u8; 3]> {
    let at = |part: f32, side: u32| ((part * side as f32) as u32).min(side - 1);
    let [r, g, b, hole] = image
        .get_pixel(at(u, image.width()), at(v, image.height()))
        .0;
    (hole < 128).then_some([r, g, b])
}

/// `model` from TA's camera and unlit, as TA draws it.
pub fn draw(model: &Model, sheet: &RgbaImage) -> Canvas {
    draw_lit(model, sheet, |_| 1.0)
}

/// The same with a light on each face, by its normal.
pub fn draw_lit(model: &Model, sheet: &RgbaImage, light: impl Fn([f32; 3]) -> f32) -> Canvas {
    let mut canvas = Canvas::new();
    let mut left = vec![(&model.root, [0.0; 3])];
    while let Some((piece, parent)) = left.pop() {
        let base: [f32; 3] = std::array::from_fn(|n| parent[n] + piece.offset[n]);
        left.extend(piece.children.iter().map(|child| (child, base)));
        for corners in piece.triangles().as_chunks::<3>().0 {
            let corners = corners.map(|at| piece.vertices[at as usize]);
            // Wound the other way round from a `.3do`.
            let face = [corners[0], corners[2], corners[1]]
                .map(|c| seen(std::array::from_fn(|n| base[n] + c.pos[n]), c.uv));
            let light = light(corners[0].normal);
            canvas.fill(&face, |u, v| {
                sample(sheet, u, v)
                    .map(|colour| colour.map(|c| (f32::from(c) * light).min(255.0) as u8))
            });
        }
    }
    canvas
}
