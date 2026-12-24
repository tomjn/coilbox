//! Reads the files of Total Annihilation (TA, 1997) and TA: Kingdoms (TA:K,
//! 1999): archives, maps, tile sections, animations and the palette. It also
//! corrects a map's ground for the games' tilted camera, with
//! [`CorrectedGround`].
//!
//! It writes no files. Text files such as `.ota` and `.tdf` are left to `coilbox-tdf`.
//!
//! Start with [`Install`], which answers "read this path" for a game folder as
//! the game would. [`Map::read`], [`Section::read`], [`Palette::read`],
//! [`Picture::read`] and [`Gaf::read`] take the bytes it returns.
//!
//! The formats are described byte by byte in the kbot project's notes,
//! <https://github.com/coreprime/kbot/tree/main/docs/formats>. Everything is
//! little endian. The files come from outside coilbox, so every offset and
//! count is checked against the length of the file, and a bad one is an
//! [`Error`].

mod archive;
mod blocks;
mod bytes;
mod chunk;
mod error;
mod files;
mod gaf;
mod ground;
mod install;
mod map;
mod palette;
mod picture;
mod section;
mod tiles;

pub use archive::{Archive, Entry, Version};
pub use blocks::fit_blocks;
pub use error::Error;
pub use files::Files;
pub use gaf::{Frame, Gaf, Sequence};
pub use ground::{CorrectedGround, GroundOptions, ReadFile, Smoothing};
pub use install::{Game, Install, Skipped};
pub use map::{Feature, Ground, Map, MapSummary, Minimap, PictureCell, PictureGrid};
pub use palette::Palette;
pub use picture::Picture;
pub use section::Section;
pub use tiles::{Tiles, TILE_SIZE};
