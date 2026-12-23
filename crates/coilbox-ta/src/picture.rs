use std::io::Cursor;

use image::{ImageFormat, ImageReader};

use crate::Error;

/// The longest side of a picture that is decoded, four times the largest in the
/// TA:K demo. A JPG of a few bytes can declare any size, and is given the
/// memory for it.
const MAX_SIDE: usize = 4096;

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
    /// Fails if the bytes are not a JPG that can be decoded, or either side is
    /// over 4096 pixels.
    pub fn read(bytes: &[u8]) -> Result<Self, Error> {
        Self::size(bytes)?;
        let picture = image::load_from_memory_with_format(bytes, ImageFormat::Jpeg)
            .map_err(|error| Error::BadPicture(error.to_string()))?
            .into_rgb8();
        Ok(Self {
            width: picture.width() as usize,
            height: picture.height() as usize,
            pixels: picture.pixels().map(|pixel| pixel.0).collect(),
        })
    }

    /// The width and height the JPG's header declares, without decoding it.
    pub(crate) fn size(bytes: &[u8]) -> Result<(usize, usize), Error> {
        let (width, height) = ImageReader::with_format(Cursor::new(bytes), ImageFormat::Jpeg)
            .into_dimensions()
            .map_err(|error| Error::BadPicture(error.to_string()))?;
        let (width, height) = (width as usize, height as usize);
        if width > MAX_SIDE || height > MAX_SIDE {
            return Err(Error::BadPicture(format!(
                "it is {width} by {height}, and the limit is {MAX_SIDE} by {MAX_SIDE}"
            )));
        }
        Ok((width, height))
    }
}
