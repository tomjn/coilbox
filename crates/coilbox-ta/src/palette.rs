use crate::bytes::records;
use crate::Error;

/// The 256 colours TA draws with, as red, green and blue. They are in
/// `palettes/palette.pal`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Palette(pub [[u8; 3]; 256]);

impl Palette {
    /// Reads a `.pal` file. Like the game, it ignores anything after the first
    /// 1,024 bytes.
    ///
    /// # Errors
    ///
    /// Fails if the file is shorter than that.
    pub fn read(bytes: &[u8]) -> Result<Self, Error> {
        let entries = records::<4>(bytes, "palette", 0, 256)?;
        let mut colours = [[0; 3]; 256];
        for (colour, entry) in colours.iter_mut().zip(entries) {
            // The fourth byte is unused, and is not an alpha.
            let [red, green, blue, _] = *entry;
            *colour = [red, green, blue];
        }
        Ok(Self(colours))
    }

    /// Reads the palette at the end of a `.pcx` picture: a byte of 12, then
    /// red, green and blue for each colour. TA:K has one for each kingdom.
    ///
    /// # Errors
    ///
    /// Fails if the file does not end in one.
    pub fn read_pcx(bytes: &[u8]) -> Result<Self, Error> {
        let bad = || Error::BadPicture("a .pcx without a palette".to_string());
        let start = bytes.len().checked_sub(769).ok_or_else(bad)?;
        let [0x0c, entries @ ..] = &bytes[start..] else {
            return Err(bad());
        };
        let mut colours = [[0; 3]; 256];
        for (colour, entry) in colours.iter_mut().zip(entries.as_chunks::<3>().0) {
            *colour = *entry;
        }
        Ok(Self(colours))
    }
}
