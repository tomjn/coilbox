use crate::bytes::{block, words};
use crate::{Error, Feature, Ground, Map, Tiles};

/// A `.sct` tile section: a small piece of map that TA's map editor pastes in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Section {
    pub tiles: Tiles,
    /// One height for each 16 pixels, row by row from the north west. There are
    /// two for each tile along each side.
    pub heights: Vec<u8>,
}

impl Section {
    /// Reads a `.sct` file of version 2 or 3.
    ///
    /// # Errors
    ///
    /// Fails if the version is another one, the file is cut short, or the
    /// ground uses a tile the file does not have.
    pub fn read(bytes: &[u8]) -> Result<Self, Error> {
        let [version] = words(bytes, "section header", 0)?;
        // The height comes first in a cell, and the rest is the editor's.
        let cell = match version {
            2 => 8,
            3 => 4,
            version => {
                return Err(Error::UnknownVersion {
                    what: "section",
                    version,
                })
            }
        };
        let [_minimap, count, tiles, width, height, grid] = words(bytes, "section header", 4)?;
        if width == 0 || height == 0 {
            return Err(Error::Empty { what: "section" });
        }
        let tiles = Tiles::read(bytes, [width, height], grid, tiles, count)?;

        // The heights follow the grid, which is known to be inside the file.
        let places = u64::from(width) * u64::from(height);
        let after_grid = &bytes[grid as usize + 2 * places as usize..];
        let heights = block(after_grid, "section heights", 0, places * 4, cell)?;
        Ok(Self {
            tiles,
            heights: heights
                .chunks_exact(cell as usize)
                .map(|cell| cell[0])
                .collect(),
        })
    }

    /// The section as a map with nothing on it. A section does not say where the
    /// sea is, so the caller does. 0 is no sea.
    pub fn into_map(self, sea_level: u32) -> Map {
        Map {
            width: self.tiles.width() * 2,
            height: self.tiles.height() * 2,
            sea_level,
            features: vec![Feature::None; self.heights.len()],
            heights: self.heights,
            feature_names: Vec::new(),
            ground: Ground::Tiles(self.tiles),
            minimap: None,
        }
    }
}
