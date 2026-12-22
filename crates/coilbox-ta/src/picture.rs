use image::ImageFormat;

use crate::Error;

/// One of the JPGs a TA:K map's ground is cut from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Picture {
    pub width: usize,
    pub height: usize,
    /// Red, green and blue for each pixel, row by row from the top left.
    pub pixels: Vec<[u8; 3]>,
}

impl Picture {
    /// Decodes a JPG from the game's `terrain` folder.
    ///
    /// # Errors
    ///
    /// Fails if the bytes are not a JPG that can be decoded.
    pub fn read(bytes: &[u8]) -> Result<Self, Error> {
        let picture = image::load_from_memory_with_format(bytes, ImageFormat::Jpeg)
            .map_err(|error| Error::BadPicture(error.to_string()))?
            .into_rgb8();
        Ok(Self {
            width: picture.width() as usize,
            height: picture.height() as usize,
            pixels: picture.pixels().map(|pixel| pixel.0).collect(),
        })
    }
}
