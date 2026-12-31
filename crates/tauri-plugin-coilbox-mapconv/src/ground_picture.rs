//! The ground picture as Compile draws on it, before it is compiled.

use std::ops::{Deref, DerefMut, Range};
use std::path::Path;

use image::{imageops, DynamicImage, ImageBuffer, Rgb, RgbImage, Rgba};

use crate::project::write_png_with;
use crate::tile_ground::SQUARE;
use crate::Cancel;

/// Under this alpha `mapcompile` makes a pixel clear.
pub(crate) const SOLID: u8 = 128;

/// The bytes of a picture, or of some of its rows while the rest is elsewhere.
pub(crate) enum Pixels<'a> {
    Own(Vec<u8>),
    Lent(&'a mut [u8]),
}

impl Pixels<'_> {
    pub fn into_vec(self) -> Vec<u8> {
        match self {
            Self::Own(pixels) => pixels,
            Self::Lent(pixels) => pixels.to_vec(),
        }
    }
}

impl From<Vec<u8>> for Pixels<'_> {
    fn from(pixels: Vec<u8>) -> Self {
        Self::Own(pixels)
    }
}

impl Deref for Pixels<'_> {
    type Target = [u8];

    fn deref(&self) -> &[u8] {
        match self {
            Self::Own(pixels) => pixels,
            Self::Lent(pixels) => pixels,
        }
    }
}

impl DerefMut for Pixels<'_> {
    fn deref_mut(&mut self) -> &mut [u8] {
        match self {
            Self::Own(pixels) => pixels,
            Self::Lent(pixels) => pixels,
        }
    }
}

/// The ground picture, for tiles and patches to be drawn on.
pub(crate) struct Ground<'a> {
    pub size: (u32, u32),
    /// The size of the whole map's picture, which this can be a part of.
    pub map: (u32, u32),
    /// The column and row of the map's square that is in its north west corner.
    pub corner: (usize, usize),
    /// 4 where it can have holes, and otherwise 3.
    pub channels: usize,
    pub pixels: Pixels<'a>,
}

impl Ground<'_> {
    /// A picture that coilbox wrote. Where it is clear everywhere it is all holes.
    pub fn written(picture: DynamicImage) -> Self {
        let size = (picture.width(), picture.height());
        if !picture.color().has_alpha() {
            return Self::new(picture);
        }
        Self {
            size,
            map: size,
            corner: (0, 0),
            channels: 4,
            pixels: picture.into_rgba8().into_raw().into(),
        }
    }

    /// A picture of the author's.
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
            pixels: pixels.into(),
        }
    }

    /// The same picture, which can have holes.
    pub fn with_alpha(mut self) -> Self {
        if self.channels == 3 {
            let pixels = self.pixels.as_chunks::<3>().0.iter();
            let pixels: Vec<u8> = pixels.flat_map(|&[r, g, b]| [r, g, b, 255]).collect();
            (self.channels, self.pixels) = (4, pixels.into());
        }
        self
    }

    /// These rows of squares of the map, to be drawn on in place. A picture of the whole map
    /// has them, and the last of them can have less than its height.
    pub fn band(&mut self, rows: Range<usize>) -> Ground<'_> {
        let end = (rows.end * SQUARE).min(self.size.1 as usize);
        let first = rows.start * SQUARE;
        let line = self.size.0 as usize * self.channels;
        Ground {
            size: (self.size.0, (end - first) as u32),
            map: self.map,
            corner: (0, rows.start),
            channels: self.channels,
            pixels: Pixels::Lent(&mut self.pixels[first * line..end * line]),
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

    /// The whole picture at a smaller size, without its holes.
    pub fn thumbnail(&self, width: u32, height: u32) -> RgbImage {
        self.thumbnail_of(0..self.size.1, (width, height))
    }

    /// The same for some rows of its pixels.
    pub fn thumbnail_of(&self, rows: Range<u32>, (width, height): (u32, u32)) -> RgbImage {
        let (across, down) = (self.size.0, rows.end - rows.start);
        let line = across as usize * self.channels;
        let pixels = &self.pixels[rows.start as usize * line..rows.end as usize * line];
        let wrong = "there are pixels for its size";
        if self.channels == 4 {
            let picture = ImageBuffer::<Rgba<u8>, _>::from_raw(across, down, pixels);
            let small = imageops::thumbnail(&picture.expect(wrong), width, height);
            DynamicImage::from(small).into_rgb8()
        } else {
            let picture = ImageBuffer::<Rgb<u8>, _>::from_raw(across, down, pixels);
            imageops::thumbnail(&picture.expect(wrong), width, height)
        }
    }

    pub fn write(&self, path: &Path, cancel: &Cancel) -> Result<(), String> {
        write_rows(path, self.size, self.channels, |y, row| {
            row.copy_from_slice(&self.pixels[y as usize * row.len()..][..row.len()]);
            cancel.check()
        })
    }
}

/// Writes a ground picture whose rows `fill` answers. Compile makes this file again whenever
/// something on the ground changes, so a short wait matters more than its size.
pub(crate) fn write_rows(
    path: &Path,
    size: (u32, u32),
    channels: usize,
    fill: impl FnMut(u32, &mut [u8]) -> Result<(), String>,
) -> Result<(), String> {
    let colour = if channels == 4 {
        png::ColorType::Rgba
    } else {
        png::ColorType::Rgb
    };
    let fast = png::Compression::Fast;
    write_png_with(path, fast, size, colour, png::BitDepth::Eight, fill)
}
