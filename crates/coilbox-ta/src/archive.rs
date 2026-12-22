//! `.hpi` archives, and the same format under the names `.ufo`, `.ccx`, `.gp3`
//! and `.kmp`.

use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use crate::bytes::{block, records, text, words};
use crate::{chunk, Error};

/// How much of a file one compressed block holds in a TA archive.
const CHUNK: u32 = 64 * 1024;

/// Windows' `MAX_PATH`. Both games are Windows programs of the 1990s, so no
/// path they can open is longer. It also ends the walk of a folder that
/// contains itself.
const MAX_PATH: usize = 260;

/// The most bytes a file may have, packed or unpacked. The largest in a full TA
/// install and the TA:K demo is 32,311,035 bytes, an archive inside
/// `totala3.hpi`, and the largest map is 13,876,668. This is four times the
/// first.
pub(crate) const MAX_FILE: u64 = 128 * 1024 * 1024;

/// The most bytes a TA archive's directory, or each of a TA:K archive's two
/// lists, may have. The largest in a full TA install is a directory of 59,817,
/// and in the TA:K demo a list of 49,276. At 24 bytes a file this is room for
/// 174,762 files, where a full TA install has under 20,000 in all its
/// archives.
const MAX_LIST: u64 = 4 * 1024 * 1024;

const TRAILER_START: &[u8] = b"Copyright ";
const TRAILER_END: &[u8] = b" Cavedog Entertainment";
/// The four characters between the two are the year, which TA does not check.
const TRAILER_LEN: u64 = 36;

/// Which game an archive was made for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Version {
    /// `0x00010000`, Total Annihilation.
    Ta,
    /// `0x00020000`, TA: Kingdoms.
    Kingdoms,
}

/// A file in an archive.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    path: String,
    size: u32,
    offset: u32,
    packing: Packing,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Packing {
    Stored,
    /// TA: a table of block sizes, then the blocks.
    Chunks,
    /// TA:K: one block of this many bytes.
    One(u32),
}

impl Entry {
    /// The path as the archive spells it, with `/` between folders.
    pub fn path(&self) -> &str {
        &self.path
    }

    /// The size in bytes once unpacked, as the archive states it.
    pub fn size(&self) -> u32 {
        self.size
    }
}

/// An open archive. The file list is in memory and the contents stay on disk.
#[derive(Debug)]
pub struct Archive {
    source: Source,
    version: Version,
    cipher: Option<u8>,
    entries: Vec<Entry>,
    /// Lower case path to its place in `entries`.
    index: HashMap<String, usize>,
}

impl Archive {
    /// Opens the archive at `path` and reads its file list.
    ///
    /// # Errors
    ///
    /// Fails if the file cannot be read, is not an archive, or has a damaged
    /// file list.
    pub fn open(path: impl AsRef<Path>) -> Result<Self, Error> {
        let path = path.as_ref();
        let io = |source| Error::Io {
            path: path.to_path_buf(),
            source,
        };
        let file = File::open(path).map_err(io)?;
        let size = file.metadata().map_err(io)?.len();
        Self::from_source(Source::File {
            path: path.to_path_buf(),
            file: Mutex::new(file),
            size,
        })
    }

    /// Reads an archive that is already in memory, such as one inside another.
    ///
    /// # Errors
    ///
    /// As [`Archive::open`].
    pub fn from_bytes(bytes: Vec<u8>) -> Result<Self, Error> {
        Self::from_source(Source::Bytes(bytes))
    }

    fn from_source(source: Source) -> Result<Self, Error> {
        if source.size() < 8 {
            return Err(Error::NotAnArchive);
        }
        let start = source.read("archive header", 0, 8)?;
        if !start.starts_with(b"HAPI") {
            return Err(Error::NotAnArchive);
        }
        let [version] = words(&start, "archive header", 4)?;
        let (version, cipher, entries) = match version {
            0x0001_0000 => {
                let (cipher, entries) = read_ta_directory(&source)?;
                (Version::Ta, cipher, entries)
            }
            0x0002_0000 => (Version::Kingdoms, None, read_kingdoms_directory(&source)?),
            version => {
                return Err(Error::UnknownVersion {
                    what: "archive",
                    version,
                })
            }
        };
        let index = entries
            .iter()
            .enumerate()
            .map(|(i, entry)| (entry.path.to_ascii_lowercase(), i))
            .collect();
        Ok(Self {
            source,
            version,
            cipher,
            entries,
            index,
        })
    }

    /// The archive's own size in bytes.
    pub(crate) fn disk_size(&self) -> u64 {
        self.source.size()
    }

    pub fn version(&self) -> Version {
        self.version
    }

    /// Every file the game can reach, in the order the archive stores them.
    ///
    /// The order matters: where two `.tdf` files define the same feature, TA
    /// uses the one it meets first.
    pub fn entries(&self) -> &[Entry] {
        &self.entries
    }

    /// The file at `path`. Letter case does not matter, and `\` is a `/`.
    pub fn entry(&self, path: &str) -> Option<&Entry> {
        self.index.get(&key(path)).map(|&i| &self.entries[i])
    }

    /// The unpacked contents of the file at `path`, or `None` if there is no
    /// such file.
    ///
    /// # Errors
    ///
    /// Fails if the file is damaged, is over 128 MiB, or the disk cannot be
    /// read.
    pub fn read(&self, path: &str) -> Result<Option<Vec<u8>>, Error> {
        self.entry(path).map(|entry| self.unpack(entry)).transpose()
    }

    /// Whether the archive ends with the copyright line TA looks for. TA does
    /// not load an archive without one.
    ///
    /// # Errors
    ///
    /// Fails if the disk cannot be read.
    pub fn has_trailer(&self) -> Result<bool, Error> {
        let Some(offset) = self.source.size().checked_sub(TRAILER_LEN) else {
            return Ok(false);
        };
        let end = self.source.read("trailer", offset, TRAILER_LEN)?;
        Ok(end.starts_with(TRAILER_START) && end.ends_with(TRAILER_END))
    }

    fn unpack(&self, entry: &Entry) -> Result<Vec<u8>, Error> {
        check_size("file", u64::from(entry.size), MAX_FILE)?;
        let offset = u64::from(entry.offset);
        match entry.packing {
            Packing::Stored => self.plain("stored file", offset, u64::from(entry.size)),
            Packing::One(packed) => {
                let packed = self.plain("compressed file", offset, u64::from(packed))?;
                chunk::unpack(&packed, entry.size)
            }
            Packing::Chunks => {
                let count = u64::from(entry.size.div_ceil(CHUNK));
                let table = self.plain("block size table", offset, count * 4)?;
                let mut at = offset + count * 4;
                let mut left = entry.size;
                let mut out = Vec::new();
                for &size in table.as_chunks::<4>().0 {
                    let size = u32::from_le_bytes(size);
                    let packed = self.plain("compressed block", at, u64::from(size))?;
                    let expected = left.min(CHUNK);
                    out.extend(chunk::unpack(&packed, expected)?);
                    left -= expected;
                    at += u64::from(size);
                }
                Ok(out)
            }
        }
    }

    /// Bytes from the file, with TA's cipher undone.
    fn plain(&self, what: &'static str, offset: u64, len: u64) -> Result<Vec<u8>, Error> {
        check_size(what, len, MAX_FILE)?;
        let mut bytes = self.source.read(what, offset, len)?;
        decipher(&mut bytes, offset, self.cipher);
        Ok(bytes)
    }
}

pub(crate) fn check_size(what: &'static str, size: u64, limit: u64) -> Result<(), Error> {
    if size > limit {
        return Err(Error::TooLarge { what, size, limit });
    }
    Ok(())
}

/// TA's cipher depends on where in the file a byte is.
fn decipher(bytes: &mut [u8], offset: u64, cipher: Option<u8>) {
    if let Some(cipher) = cipher {
        for (i, byte) in bytes.iter_mut().enumerate() {
            // The position is meant to wrap at a byte.
            *byte ^= (offset as u8).wrapping_add(i as u8) ^ cipher;
        }
    }
}

/// How paths are compared: lower case, with single `/` separators.
pub(crate) fn key(path: &str) -> String {
    let parts: Vec<&str> = path
        .split(['/', '\\'])
        .filter(|part| !part.is_empty())
        .collect();
    parts.join("/").to_ascii_lowercase()
}

#[derive(Debug)]
enum Source {
    Bytes(Vec<u8>),
    File {
        path: PathBuf,
        file: Mutex<File>,
        size: u64,
    },
}

impl Source {
    fn size(&self) -> u64 {
        match self {
            Self::Bytes(bytes) => bytes.len() as u64,
            Self::File { size, .. } => *size,
        }
    }

    /// Checks the range before it makes room for it.
    fn read(&self, what: &'static str, offset: u64, len: u64) -> Result<Vec<u8>, Error> {
        let size = self.size();
        if offset.checked_add(len).is_none_or(|end| end > size) {
            return Err(Error::PastEnd {
                what,
                offset,
                len,
                size,
            });
        }
        match self {
            Self::Bytes(bytes) => Ok(bytes[offset as usize..(offset + len) as usize].to_vec()),
            Self::File { path, file, .. } => {
                let mut out = vec![0; len as usize];
                let mut file = file.lock().expect("archive file lock poisoned");
                file.seek(SeekFrom::Start(offset))
                    .and_then(|_| file.read_exact(&mut out))
                    .map_err(|source| Error::Io {
                        path: path.clone(),
                        source,
                    })?;
                Ok(out)
            }
        }
    }
}

/// Something in a folder, before its full path is known.
struct Node {
    name: String,
    kind: NodeKind,
}

enum NodeKind {
    /// Where the folder is, in whatever terms the version uses.
    Folder(u32),
    File {
        size: u32,
        offset: u32,
        packing: Packing,
    },
}

/// Collects the files below `root`. `most` is how many entries the directory
/// has room for, so entries that point at each other cannot go on for ever.
fn walk(
    root: u32,
    most: usize,
    children: &dyn Fn(u32) -> Result<Vec<Node>, Error>,
) -> Result<Vec<Entry>, Error> {
    let mut entries = Vec::new();
    let mut left = most;
    walk_folder(root, "", &mut left, children, &mut entries)?;
    Ok(entries)
}

fn walk_folder(
    folder: u32,
    prefix: &str,
    left: &mut usize,
    children: &dyn Fn(u32) -> Result<Vec<Node>, Error>,
    entries: &mut Vec<Entry>,
) -> Result<(), Error> {
    let nodes = children(folder)?;
    *left = left.checked_sub(nodes.len()).ok_or(Error::BadDirectory(
        "it lists more files than it has room for",
    ))?;

    // Where names differ only in letter case, the games read the last.
    let last: HashMap<String, usize> = nodes
        .iter()
        .enumerate()
        .map(|(i, node)| (node.name.to_ascii_lowercase(), i))
        .collect();

    for (i, node) in nodes.into_iter().enumerate() {
        let shadowed = last.get(&node.name.to_ascii_lowercase()) != Some(&i);
        if shadowed || !reachable(&node.name) {
            continue;
        }
        let path = format!("{prefix}{}", node.name);
        if path.len() > MAX_PATH {
            return Err(Error::BadDirectory("a path is too long"));
        }
        match node.kind {
            NodeKind::Folder(folder) => {
                walk_folder(folder, &format!("{path}/"), left, children, entries)?;
            }
            NodeKind::File {
                size,
                offset,
                packing,
            } => entries.push(Entry {
                path,
                size,
                offset,
                packing,
            }),
        }
    }
    Ok(())
}

/// Whether a path can name this entry. Leaving the others out also means no
/// entry's path climbs out of the folder it is joined to.
fn reachable(name: &str) -> bool {
    !matches!(name, "" | "." | "..") && !name.contains(['/', '\\'])
}

fn name_at(names: &[u8], offset: u32) -> Result<String, Error> {
    let rest = names.get(offset as usize..).unwrap_or_default();
    let rest = &rest[..rest.len().min(MAX_PATH + 1)];
    if !rest.contains(&0) {
        return Err(Error::BadDirectory("a file name has no end"));
    }
    Ok(text(rest))
}

/// The cipher and the files of a version 1 archive.
fn read_ta_directory(source: &Source) -> Result<(Option<u8>, Vec<Entry>), Error> {
    /// Name, details and a flag.
    const ENTRY: usize = 9;

    let header = source.read("archive header", 0, 20)?;
    let [end, seed, start] = words(&header, "archive header", 8)?;
    // Only the low byte counts, and TA treats both 0 and 255 as "not encrypted".
    let cipher = match seed as u8 {
        0 | 0xff => None,
        seed => Some(seed.rotate_left(2)),
    };

    // Offsets count from the start of the file, so keep the bytes before the
    // directory in place.
    // A tool may write the directory at the back of the archive, so its length
    // is what is limited, not where it ends.
    let length = u64::from(end.saturating_sub(start));
    check_size("directory", length, MAX_LIST)?;
    let mut bytes = source.read("directory", 0, u64::from(end))?;
    let Some(directory) = bytes.get_mut(start as usize..) else {
        return Err(Error::BadDirectory("it starts after its own end"));
    };
    decipher(directory, u64::from(start), cipher);

    let children = |folder: u32| {
        let [count, list] = words(&bytes, "folder", folder)?;
        let list = records::<ENTRY>(&bytes, "folder entries", list, u64::from(count))?;
        list.iter()
            .map(|entry| {
                let [name, details] = words(entry, "folder entry", 0)?;
                let kind = if entry[8] & 1 == 1 {
                    NodeKind::Folder(details)
                } else {
                    let file = block(&bytes, "file details", details, 1, 9)?;
                    let [offset, size] = words(file, "file details", 0)?;
                    let packing = match file[8] {
                        0 => Packing::Stored,
                        _ => Packing::Chunks,
                    };
                    NodeKind::File {
                        size,
                        offset,
                        packing,
                    }
                };
                Ok(Node {
                    name: name_at(&bytes, name)?,
                    kind,
                })
            })
            .collect()
    };
    // A folder's list may point anywhere in `bytes`, so the number of entries
    // is held to what the directory itself has room for.
    let entries = walk(start, length as usize / ENTRY, &children)?;
    Ok((cipher, entries))
}

/// The files of a version 2 archive.
fn read_kingdoms_directory(source: &Source) -> Result<Vec<Entry>, Error> {
    const FOLDER: usize = 20;
    const FILE: usize = 24;

    let header = source.read("archive header", 0, 32)?;
    let [directory, directory_size, names, names_size] = words(&header, "archive header", 8)?;
    let part = |what, offset, size| {
        check_size(what, u64::from(size), MAX_LIST)?;
        let bytes = source.read(what, u64::from(offset), u64::from(size))?;
        if bytes.starts_with(chunk::MARKER) {
            let size = chunk::stated_size(&bytes)?;
            check_size(what, u64::from(size), MAX_LIST)?;
            chunk::unpack(&bytes, size)
        } else {
            Ok(bytes)
        }
    };
    let directory = part("directory", directory, directory_size)?;
    let names = part("file names", names, names_size)?;

    let children = |folder: u32| {
        let [_, folders, folder_count, files, file_count] = words(&directory, "folder", folder)?;
        let mut nodes = Vec::new();
        let list = records::<FOLDER>(
            &directory,
            "folder entries",
            folders,
            u64::from(folder_count),
        )?;
        for (i, entry) in list.iter().enumerate() {
            let [name] = words(entry, "folder entry", 0)?;
            nodes.push(Node {
                name: name_at(&names, name)?,
                // Fits, because the whole list is inside the directory.
                kind: NodeKind::Folder(folders + (i * FOLDER) as u32),
            });
        }
        let list = records::<FILE>(&directory, "file entries", files, u64::from(file_count))?;
        for entry in list {
            let [name, offset, size, packed] = words(entry, "file entry", 0)?;
            nodes.push(Node {
                name: name_at(&names, name)?,
                kind: NodeKind::File {
                    size,
                    offset,
                    packing: match packed {
                        0 => Packing::Stored,
                        packed => Packing::One(packed),
                    },
                },
            });
        }
        Ok(nodes)
    };
    walk(0, directory.len() / FOLDER, &children)
}
