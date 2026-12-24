//! `.tnt` maps from both games.

use crate::bytes::{block, records, text, words};
use crate::{Error, Game, Tiles};

/// A map from either game.
///
/// Heights and features have a cell for each 16 pixels. The ground has one for
/// each 32, so it is half as many cells wide and high.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Map {
    /// Height and feature cells from west to east.
    pub width: usize,
    /// Height and feature cells from north to south.
    pub height: usize,
    /// Ground lower than this is under water.
    pub sea_level: u32,
    /// Row by row from the north west.
    pub heights: Vec<u8>,
    /// Row by row from the north west.
    pub features: Vec<Feature>,
    /// The features the map uses. `features/**/*.tdf` defines them.
    pub feature_names: Vec<String>,
    pub ground: Ground,
    /// `None` if the map tells the game to draw its own.
    pub minimap: Option<Minimap>,
}

/// What stands on a cell.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Feature {
    None,
    /// Ground that nothing can cross, such as a cliff or the space around a
    /// space map's ground. It is not a hole. TA draws ordinary tiles there.
    Void,
    /// The feature with this place in [`Map::feature_names`], which has it.
    Named(u16),
}

/// How a map's ground is painted.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Ground {
    /// TA: tiles in palette colours, inside the map.
    Tiles(Tiles),
    /// TA:K: squares cut from pictures that are files of their own.
    Pictures(PictureGrid),
}

/// The ground of a TA:K map.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PictureGrid {
    /// 32 pixel cells from west to east.
    pub width: usize,
    /// 32 pixel cells from north to south.
    pub height: usize,
    /// Row by row from the north west.
    pub cells: Vec<PictureCell>,
}

/// Which 32 pixel square of which picture a cell of the ground shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct PictureCell {
    pub picture: u32,
    /// Squares from the left of the picture. Not checked against its size,
    /// which the map does not hold.
    pub column: u8,
    /// Squares from the top of the picture. Not checked either.
    pub row: u8,
}

impl PictureCell {
    /// Where the picture is in the install.
    pub fn path(&self) -> String {
        format!("terrain/{:08x}.jpg", self.picture)
    }
}

/// The small picture of the map that the game shows.
///
/// The map fills the top left corner, and colour `0x64` pads the rest. TA:K
/// draws it with the palette of the map's kingdom, not TA's.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Minimap {
    pub width: usize,
    pub height: usize,
    /// Palette colours, row by row from the north west.
    pub pixels: Vec<u8>,
}

/// What a list of maps shows: the header and the small picture, without the
/// ground, heights or features. A map [`Map::read`] refuses for one of those
/// still has a summary.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MapSummary {
    pub game: Game,
    /// Height and feature cells from west to east.
    pub width: usize,
    /// Height and feature cells from north to south.
    pub height: usize,
    /// Ground lower than this is under water.
    pub sea_level: u32,
    /// `None` if the map has none, or it is damaged.
    pub minimap: Option<Minimap>,
}

/// Both games write this in place of a feature number where units cannot
/// cross.
const VOID: u16 = 0xfffc;

/// TA gives no feature a number from here up, whatever the map says.
const TA_FEATURE_END: u16 = 0xfffb;

/// TA:K gives no feature a number from here up.
const KINGDOMS_FEATURE_END: u16 = 0xff00;

impl Map {
    /// Reads a `.tnt` file from either game.
    ///
    /// # Errors
    ///
    /// Fails if the version is not one of the two games', the file is cut
    /// short, or the ground uses a tile the file does not have.
    pub fn read(bytes: &[u8]) -> Result<Self, Error> {
        match words(bytes, "map header", 0)? {
            [0x2000] => Self::read_ta(bytes),
            [0x4000] => Self::read_kingdoms(bytes),
            [version] => Err(Error::UnknownVersion {
                what: "map",
                version,
            }),
        }
    }

    fn read_ta(bytes: &[u8]) -> Result<Self, Error> {
        let TaHeader {
            width,
            height,
            grid,
            cells,
            tiles,
            tile_count,
            name_count,
            names,
            sea_level,
            minimap,
        } = TaHeader::read(bytes)?;
        let ground = ground_size(width, height)?;
        let count = u64::from(width) * u64::from(height);
        let cells = records::<4>(bytes, "map cells", cells, count)?;
        let feature = |number| match number {
            VOID => Feature::Void,
            number if number < TA_FEATURE_END && u32::from(number) < name_count => {
                Feature::Named(number)
            }
            _ => Feature::None,
        };
        Ok(Self {
            width: width as usize,
            height: height as usize,
            sea_level,
            heights: cells.iter().map(|cell| cell[0]).collect(),
            features: cells
                .iter()
                .map(|cell| feature(u16::from_le_bytes([cell[1], cell[2]])))
                .collect(),
            feature_names: feature_names(bytes, names, name_count)?,
            ground: Ground::Tiles(Tiles::read(bytes, ground, grid, tiles, tile_count)?),
            minimap: minimap
                .map(|offset| Minimap::read(bytes, offset))
                .transpose()?,
        })
    }

    fn read_kingdoms(bytes: &[u8]) -> Result<Self, Error> {
        let KingdomsHeader {
            width,
            height,
            sea_level,
            heights,
            features,
            names,
            name_count,
            pictures,
            columns,
            rows,
            minimap,
        } = KingdomsHeader::read(bytes)?;
        let [ground_width, ground_height] = ground_size(width, height)?;
        let count = u64::from(width) * u64::from(height);
        let ground_count = u64::from(ground_width) * u64::from(ground_height);
        let feature = |number| match number {
            VOID => Feature::Void,
            number if number < KINGDOMS_FEATURE_END && u32::from(number) < name_count => {
                Feature::Named(number)
            }
            _ => Feature::None,
        };
        let pictures = records(bytes, "ground pictures", pictures, ground_count)?;
        let columns = block(bytes, "ground columns", columns, ground_count, 1)?;
        let rows = block(bytes, "ground rows", rows, ground_count, 1)?;
        let cells = pictures
            .iter()
            .zip(columns.iter().zip(rows))
            .map(|(&picture, (&column, &row))| PictureCell {
                picture: u32::from_le_bytes(picture),
                column,
                row,
            })
            .collect();
        Ok(Self {
            width: width as usize,
            height: height as usize,
            sea_level,
            heights: block(bytes, "map heights", heights, count, 1)?.to_vec(),
            features: records(bytes, "map features", features, count)?
                .iter()
                .map(|&number| feature(u16::from_le_bytes(number)))
                .collect(),
            feature_names: feature_names(bytes, names, name_count)?,
            ground: Ground::Pictures(PictureGrid {
                width: ground_width as usize,
                height: ground_height as usize,
                cells,
            }),
            minimap: Some(Minimap::read(bytes, minimap)?),
        })
    }
}

impl MapSummary {
    /// Reads the header and minimap of a `.tnt` file from either game.
    ///
    /// # Errors
    ///
    /// Fails if the version is not one of the two games', the header is cut
    /// short or the map has no size.
    pub fn read(bytes: &[u8]) -> Result<Self, Error> {
        let (game, width, height, sea_level, minimap) = match words(bytes, "map header", 0)? {
            [0x2000] => {
                let header = TaHeader::read(bytes)?;
                let TaHeader {
                    width,
                    height,
                    sea_level,
                    minimap,
                    ..
                } = header;
                (Game::TotalAnnihilation, width, height, sea_level, minimap)
            }
            [0x4000] => {
                let KingdomsHeader {
                    width,
                    height,
                    sea_level,
                    minimap,
                    ..
                } = KingdomsHeader::read(bytes)?;
                (Game::Kingdoms, width, height, sea_level, Some(minimap))
            }
            [version] => {
                return Err(Error::UnknownVersion {
                    what: "map",
                    version,
                })
            }
        };
        ground_size(width, height)?;
        Ok(Self {
            game,
            width: width as usize,
            height: height as usize,
            sea_level,
            minimap: minimap.and_then(|offset| Minimap::read(bytes, offset).ok()),
        })
    }
}

/// The numbers at the start of a TA map.
struct TaHeader {
    width: u32,
    height: u32,
    grid: u32,
    cells: u32,
    tiles: u32,
    tile_count: u32,
    name_count: u32,
    names: u32,
    sea_level: u32,
    /// Where the minimap is, if the game is to read it.
    minimap: Option<u32>,
}

impl TaHeader {
    fn read(bytes: &[u8]) -> Result<Self, Error> {
        let [width, height, grid, cells, tiles, tile_count, name_count, names, sea_level, minimap, minimap_flags] =
            words(bytes, "map header", 4)?;
        Ok(Self {
            width,
            height,
            grid,
            cells,
            tiles,
            tile_count,
            name_count,
            names,
            sea_level,
            minimap: (minimap_flags & 1 != 0).then_some(minimap),
        })
    }
}

/// The numbers at the start of a TA:K map.
struct KingdomsHeader {
    width: u32,
    height: u32,
    sea_level: u32,
    heights: u32,
    features: u32,
    names: u32,
    name_count: u32,
    pictures: u32,
    columns: u32,
    rows: u32,
    minimap: u32,
}

impl KingdomsHeader {
    fn read(bytes: &[u8]) -> Result<Self, Error> {
        let [width, height, sea_level, heights, features, names, name_count, pictures, columns, rows, minimap] =
            words(bytes, "map header", 4)?;
        Ok(Self {
            width,
            height,
            sea_level,
            heights,
            features,
            names,
            name_count,
            pictures,
            columns,
            rows,
            minimap,
        })
    }
}

impl Minimap {
    fn read(bytes: &[u8], offset: u32) -> Result<Self, Error> {
        let [width, height] = words(bytes, "minimap size", offset)?;
        let count = u64::from(width) * u64::from(height);
        // The two sizes were just read, so what follows them is in the file.
        let pixels = block(&bytes[offset as usize + 8..], "minimap", 0, count, 1)?;
        Ok(Self {
            width: width as usize,
            height: height as usize,
            pixels: pixels.to_vec(),
        })
    }
}

/// The ground's size in 32 pixel cells, from the map's in 16 pixel ones.
fn ground_size(width: u32, height: u32) -> Result<[u32; 2], Error> {
    let size = [width / 2, height / 2];
    if size.contains(&0) {
        return Err(Error::Empty { what: "map" });
    }
    Ok(size)
}

/// Each name is 128 bytes after a number that repeats its place in the list.
fn feature_names(bytes: &[u8], offset: u32, count: u32) -> Result<Vec<String>, Error> {
    let names = records::<132>(bytes, "feature names", offset, u64::from(count))?;
    Ok(names.iter().map(|entry| text(&entry[4..])).collect())
}
