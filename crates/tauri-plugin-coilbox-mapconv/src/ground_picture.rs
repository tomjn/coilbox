//! The ground picture as Compile draws on it, before it is compiled.

use std::path::Path;

use image::DynamicImage;

use crate::project::write_png_with;
use crate::tile_ground::SQUARE;
use crate::Cancel;

/// Under this alpha `mapcompile` makes a pixel clear.
pub(crate) const SOLID: u8 = 128;

/// The ground picture, for tiles and patches to be drawn on.
pub(crate) struct Ground {
    pub size: (u32, u32),
    /// The size of the whole map's picture, which this can be a part of.
    pub map: (u32, u32),
    /// The column and row of the map's square that is in its north west corner.
    pub corner: (usize, usize),
    /// 4 where the author's picture can have holes, and otherwise 3.
    pub channels: usize,
    pub pixels: Vec<u8>,
}

impl Ground {
    pub fn new(picture: DynamicImage) -> Self {
        let size = (picture.width(), picture.height());
        let (channels, pixels) = if picture.color().has_alpha() {
            let picture = picture.into_rgba8();
            if picture.pixels().any(|pixel| pixel[3] >= SOLID) {
                (4, picture.into_raw())
            } else {
                // `mapcompile` reads a picture that is clear everywhere as solid, but
                // beside a tile this one would be holes.
                (3, DynamicImage::from(picture).into_rgb8().into_raw())
            }
        } else {
            (3, picture.into_rgb8().into_raw())
        };
        Self {
            size,
            map: size,
            corner: (0, 0),
            channels,
            pixels,
        }
    }

    /// Puts the picture of a square, three bytes a pixel, at this column and row.
    pub fn put(&mut self, (column, row): (usize, usize), square: &[u8]) {
        let (column, row) = (column - self.corner.0, row - self.corner.1);
        let stride = self.size.0 as usize * self.channels;
        let left = column * SQUARE * self.channels;
        for (line, pixels) in square.as_chunks::<{ SQUARE * 3 }>().0.iter().enumerate() {
            let out = &mut self.pixels[(row * SQUARE + line) * stride + left..];
            let out = out[..SQUARE * self.channels].chunks_exact_mut(self.channels);
            for (out, pixel) in out.zip(pixels.as_chunks::<3>().0) {
                out[..3].copy_from_slice(pixel);
                out[3..].fill(255);
            }
        }
    }

    /// Compile makes this file again whenever something under it changes, so a short wait
    /// matters more than its size.
    pub fn write(&self, path: &Path, cancel: &Cancel) -> Result<(), String> {
        let colour = if self.channels == 4 {
            png::ColorType::Rgba
        } else {
            png::ColorType::Rgb
        };
        write_png_with(
            path,
            png::Compression::Fast,
            self.size,
            colour,
            png::BitDepth::Eight,
            |y, row| {
                row.copy_from_slice(&self.pixels[y as usize * row.len()..][..row.len()]);
                cancel.check()
            },
        )
    }
}
