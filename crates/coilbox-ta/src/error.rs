use std::fmt;
use std::io;
use std::path::PathBuf;

/// Why a file could not be read.
#[derive(Debug)]
#[non_exhaustive]
pub enum Error {
    /// The disk refused.
    Io { path: PathBuf, source: io::Error },
    /// The file does not start with `HAPI`.
    NotAnArchive,
    /// The file's version is not one this crate reads. No format but the
    /// archive has a signature, so a file of another kind also ends up here.
    UnknownVersion { what: &'static str, version: u32 },
    /// The file says it holds more than it does.
    PastEnd {
        what: &'static str,
        offset: u64,
        len: u64,
        size: u64,
    },
    /// The file is larger than anything either game holds, so it is refused
    /// rather than given the memory it asks for.
    TooLarge {
        what: &'static str,
        size: u64,
        limit: u64,
    },
    /// The archive's list of files makes no sense.
    BadDirectory(&'static str),
    /// A compressed block does not unpack to what the archive says it holds.
    BadChunk(&'static str),
    /// The archive does not end with Cavedog's copyright line, so TA ignores it.
    NoTrailer,
    /// A `.gp3` archive other than `rev31.gp3`, which TA ignores.
    NotThePatch,
    /// The map or section has no width or no height.
    Empty { what: &'static str },
    /// A cell of the ground names a tile the file does not have.
    BadTile { tile: u16, tiles: usize },
    /// A ground picture is not a JPG that can be decoded, or is too small.
    BadPicture(String),
    /// A picture in an animation file makes no sense.
    BadAnimation(&'static str),
    /// The game has no file at a path that is needed.
    Missing(String),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Io { path, source } => write!(f, "could not read {}: {source}", path.display()),
            Self::NotAnArchive => write!(f, "not a Total Annihilation archive"),
            Self::UnknownVersion { what, version } => {
                write!(f, "unknown {what} version {version:#x}")
            }
            Self::PastEnd {
                what,
                offset,
                len,
                size,
            } => write!(
                f,
                "{what} needs {len} bytes at offset {offset}, but only {size} bytes exist"
            ),
            Self::TooLarge { what, size, limit } => {
                write!(f, "the {what} is {size} bytes, and the limit is {limit}")
            }
            Self::BadDirectory(why) => write!(f, "the archive's file list is damaged: {why}"),
            Self::BadChunk(why) => write!(f, "a compressed block is damaged: {why}"),
            Self::NoTrailer => write!(
                f,
                "the archive does not end with the Cavedog copyright line, so the game ignores it"
            ),
            Self::NotThePatch => write!(f, "the game loads no .gp3 archive but rev31.gp3"),
            Self::Empty { what } => write!(f, "the {what} has no width or no height"),
            Self::BadTile { tile, tiles } => {
                write!(
                    f,
                    "the ground uses tile {tile}, but the file has {tiles} tiles"
                )
            }
            Self::BadPicture(why) => write!(f, "the picture could not be used: {why}"),
            Self::BadAnimation(why) => write!(f, "the animation is damaged: {why}"),
            Self::Missing(path) => write!(f, "the game has no {path}"),
        }
    }
}

impl std::error::Error for Error {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Io { source, .. } => Some(source),
            _ => None,
        }
    }
}
