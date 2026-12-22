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
}
