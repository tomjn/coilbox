use crate::bytes::records;
use crate::Error;

/// Pixels along each side of a tile.
pub const TILE_SIZE: usize = 32;

const TILE_BYTES: usize = TILE_SIZE * TILE_SIZE;

/// Ground made of 32 pixel tiles in palette colours.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Tiles {
    width: usize,
    height: usize,
    grid: Vec<u16>,
    pixels: Vec<[u8; TILE_BYTES]>,
}

impl Tiles {
    /// Reads `count` tiles at `tiles` and a grid of tile numbers at `grid`.
    pub(crate) fn read(
        bytes: &[u8],
        [width, height]: [u32; 2],
        grid: u32,
        tiles: u32,
        count: u32,
    ) -> Result<Self, Error> {
        let cells = u64::from(width) * u64::from(height);
        let grid: Vec<u16> = records(bytes, "tile grid", grid, cells)?
            .iter()
            .map(|&number| u16::from_le_bytes(number))
            .collect();
        let pixels = records(bytes, "tiles", tiles, u64::from(count))?;
        if let Some(&tile) = grid.iter().find(|&&tile| usize::from(tile) >= pixels.len()) {
            return Err(Error::BadTile {
                tile,
                tiles: pixels.len(),
            });
        }
        Ok(Self {
            width: width as usize,
            height: height as usize,
            grid,
            pixels: pixels.to_vec(),
        })
    }

    /// Tiles from west to east.
    pub fn width(&self) -> usize {
        self.width
    }

    /// Tiles from north to south.
    pub fn height(&self) -> usize {
        self.height
    }

    /// The tile number at each place, row by row from the north west. Each is
    /// below [`Tiles::count`].
    pub fn grid(&self) -> &[u16] {
        &self.grid
    }

    /// How many different tiles there are.
    pub fn count(&self) -> usize {
        self.pixels.len()
    }

    /// The palette colours of tile `number`, row by row, or `None` past the
    /// last tile.
    pub fn tile(&self, number: u16) -> Option<&[u8; TILE_SIZE * TILE_SIZE]> {
        self.pixels.get(usize::from(number))
    }
}
