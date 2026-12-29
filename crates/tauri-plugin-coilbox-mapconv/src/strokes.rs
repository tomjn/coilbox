//! The heights that the author sculpted with a brush, which a project keeps in `.strokes/`
//! (issue #7354). The map is cut in squares, and each square that is changed is a file that
//! is named by its values. Only this reads and writes them.
//!
//! `shared/strokes.json` tests the rule for both languages.

use std::collections::{BTreeMap, BTreeSet};
use std::fs::File;
use std::io::BufReader;
use std::path::{Path, PathBuf};

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::archive::archive_root;
use crate::resize::texts_in;
use crate::vent_mark::inside;
use crate::{heightmap, map_doc, project_files, tile_set, Cancel};

/// The folder in the project. A package leaves out names that start with a dot.
pub const FOLDER: &str = ".strokes";

/// The heightmap that Compile reads for a map with strokes and none of its own, in the
/// project's folder.
pub const LEVEL_FILE: &str = "coilbox-level-height.png";

/// The height samples along a side of a square, which is 512 elmos.
const SIDE: usize = 64;

/// The samples of a square.
const SAMPLES: usize = SIDE * SIDE;

/// The bytes of a square's values, four for each.
const BYTES: usize = SAMPLES * 4;

/// The steps of a change in an elmo.
const PER_ELMO: f64 = 64.0;

/// Squares by their key, "column,row".
pub type Squares = BTreeMap<String, String>;

/// The strokes of a project, as `coilbox-map.json` has them.
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
pub struct Strokes {
    /// The name of the file of each square that is changed.
    #[serde(default)]
    pub heights: Squares,
}

/// The column and row of the square with this key.
fn place(key: &str) -> Result<(usize, usize), String> {
    let whole = |part: &str| part.parse::<u32>().ok().filter(|n| n.to_string() == part);
    key.split_once(',')
        .and_then(|(column, row)| Some((whole(column)? as usize, whole(row)? as usize)))
        .ok_or_else(|| format!("\"{key}\" is not a square of sculpted heights."))
}

/// Whether `name` is one that a square can have.
fn is_hash(name: &str) -> bool {
    name.len() == 64 && name.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn file_name(name: &str) -> String {
    format!("coilbox-{name}.png")
}

fn name_of(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn bytes_of(values: &[i32]) -> Vec<u8> {
    values
        .iter()
        .flat_map(|value| value.to_le_bytes())
        .collect()
}

/// What is west, north and north west of a sample of a square, each 0 outside it.
fn before(values: &[i32], at: usize) -> (i32, i32, i32) {
    let (x, z) = (at % SIDE, at / SIDE);
    let value = |there: bool, back: usize| if there { values[at - back] } else { 0 };
    (
        value(x > 0, 1),
        value(z > 0, SIDE),
        value(x > 0 && z > 0, SIDE + 1),
    )
}

/// The pixels of a square's file: how far each value is from what those round it point to, as
/// a small number of either sign, in four planes under each other from its lowest byte.
fn planes(values: &[i32]) -> Vec<u8> {
    let mut planes = vec![0; BYTES];
    for (at, &value) in values.iter().enumerate() {
        let (west, north, corner) = before(values, at);
        let off = value
            .wrapping_sub(west)
            .wrapping_sub(north)
            .wrapping_add(corner);
        let small = ((off << 1) ^ (off >> 31)) as u32;
        for (plane, byte) in small.to_le_bytes().into_iter().enumerate() {
            planes[plane * SAMPLES + at] = byte;
        }
    }
    planes
}

/// The values that [`planes`] was given.
fn unplanes(planes: &[u8]) -> Vec<i32> {
    let mut values = vec![0; SAMPLES];
    for at in 0..SAMPLES {
        let small = u32::from_le_bytes(std::array::from_fn(|plane| planes[plane * SAMPLES + at]));
        let off = ((small >> 1) as i32) ^ -((small & 1) as i32);
        let (west, north, corner) = before(&values, at);
        values[at] = off
            .wrapping_add(west)
            .wrapping_add(north)
            .wrapping_sub(corner);
    }
    values
}

fn encode(values: &[i32]) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    let mut encoder = png::Encoder::new(&mut bytes, SIDE as u32, 4 * SIDE as u32);
    encoder.set_color(png::ColorType::Grayscale);
    encoder.set_depth(png::BitDepth::Eight);
    let mut writer = encoder.write_header().map_err(|e| e.to_string())?;
    writer
        .write_image_data(&planes(values))
        .map_err(|e| e.to_string())?;
    writer.finish().map_err(|e| e.to_string())?;
    Ok(bytes)
}

/// The values in the file at `path`, which its header is checked to be the size of before
/// anything of that size is made.
fn decode(path: &Path) -> Result<Vec<i32>, String> {
    let file = File::open(path).map_err(|e| e.to_string())?;
    let decoder = png::Decoder::new(BufReader::new(file));
    let mut reader = decoder.read_info().map_err(|e| e.to_string())?;
    let info = reader.info();
    if (info.width, info.height) != (SIDE as u32, 4 * SIDE as u32)
        || info.color_type != png::ColorType::Grayscale
        || info.bit_depth != png::BitDepth::Eight
    {
        return Err("it is not a file of sculpted heights".to_string());
    }
    let mut pixels = vec![0; BYTES];
    reader.next_frame(&mut pixels).map_err(|e| e.to_string())?;
    Ok(unplanes(&pixels))
}

/// The values of the square with this `name` in the project in `folder`.
///
/// # Errors
///
/// Refuses a name that is not one, a link that leaves the project, and a file that does not
/// hold what its name says.
pub fn read(folder: &Path, name: &str) -> Result<Vec<i32>, String> {
    if !is_hash(name) {
        return Err(format!("\"{name}\" is not the name of a file of heights."));
    }
    let path = format!("{FOLDER}/{}", file_name(name));
    let could_not = |e: String| format!("could not read {path}: {e}");
    let file = inside(folder, &path).map_err(|_| could_not("it is not there".to_string()))?;
    let values = decode(&file).map_err(could_not)?;
    if name_of(&bytes_of(&values)) != name {
        return Err(could_not("it is damaged".to_string()));
    }
    Ok(values)
}

/// Writes the file of a square with these values, and answers its name.
fn write_square(folder: &Path, values: &[i32]) -> Result<String, String> {
    let name = name_of(&bytes_of(values));
    let path = folder.join(FOLDER).join(file_name(&name));
    // One that is there with other values is written again.
    if project_files::is_link(&path) || read(folder, &name).is_err() {
        project_files::write(archive_root(folder), &path, encode(values)?)?;
    }
    Ok(name)
}

/// Writes squares of the project in `folder` and answers their names, by key. `heights` has
/// the values of each as base64 of 32 bit numbers, low byte first. A square with no change
/// has no file.
///
/// # Errors
///
/// Writes nothing where a square is not one.
pub fn write(folder: &Path, heights: &Squares) -> Result<BTreeMap<String, Option<String>>, String> {
    let squares = heights
        .iter()
        .map(|(key, text)| {
            place(key)?;
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(text)
                .ok()
                .filter(|bytes| bytes.len() == BYTES)
                .ok_or_else(|| format!("Square {key} does not have {SAMPLES} heights."))?;
            let values: Vec<i32> = bytes
                .as_chunks::<4>()
                .0
                .iter()
                .map(|&value| i32::from_le_bytes(value))
                .collect();
            Ok((key, values))
        })
        .collect::<Result<Vec<_>, String>>()?;
    coilbox_portable::refuse_read_only(folder)?;
    squares
        .into_iter()
        .map(|(key, values)| {
            let changed = values.iter().any(|&value| value != 0);
            let name = changed.then(|| write_square(folder, &values)).transpose()?;
            Ok((key.clone(), name))
        })
        .collect()
}

/// The squares that were read.
#[derive(Debug, Serialize)]
pub struct Read {
    /// The name in the thumbnail cache of the values of the squares in `keys`, one after
    /// another, each a 32 bit number, low byte first.
    pub file: String,
    pub keys: Vec<String>,
    /// Why each square that cannot be read cannot, by key.
    pub damaged: BTreeMap<String, String>,
}

/// Reads squares of the project in `folder` by their names, into one file in `cache`.
///
/// # Errors
///
/// Where the cache cannot be written. A square that cannot be read is in the answer.
#[expect(
    clippy::disallowed_methods,
    reason = "the cache is coilbox's own folder"
)]
pub fn read_to_cache(folder: &Path, heights: &Squares, cache: &Path) -> Result<Read, String> {
    let mut bytes = Vec::new();
    let mut keys = Vec::new();
    let mut damaged = BTreeMap::new();
    for (key, name) in heights {
        match place(key).and_then(|_| read(folder, name)) {
            Ok(values) => {
                bytes.extend(bytes_of(&values));
                keys.push(key.clone());
            }
            Err(why) => {
                damaged.insert(key.clone(), why);
            }
        }
    }
    let file = format!("{}-strokes.bin", name_of(&bytes));
    let written = cache.join(&file);
    if written.is_file() {
        coilbox_thumb_cache::touch(&written);
    } else {
        std::fs::create_dir_all(cache)
            .map_err(|e| format!("could not create {}: {e}", cache.display()))?;
        coilbox_portable::write_replacing(&written, &bytes)
            .map_err(|e| format!("could not write {}: {e}", written.display()))?;
        crate::sweep_cache(cache, &[&file]);
    }
    Ok(Read {
        file,
        keys,
        damaged,
    })
}

/// Deletes the files in the project's `.strokes/` that coilbox wrote and `coilbox-map.json`
/// does not name, and answers their names. This is for when a project is opened, because
/// undo needs them until then.
///
/// # Errors
///
/// Deletes nothing where the document cannot be read.
pub fn clean(folder: &Path) -> Result<Vec<String>, String> {
    let squares = folder.join(FOLDER);
    if project_files::is_link(&squares) || !squares.is_dir() {
        return Ok(Vec::new());
    }
    coilbox_portable::refuse_read_only(folder)?;
    let text = map_doc::read(folder)?
        .ok_or_else(|| format!("{} is not in the project", map_doc::FILE_NAME))?;
    let doc = serde_json::from_str(&text)
        .map_err(|e| format!("could not read {}: {e}", map_doc::FILE_NAME))?;
    let mut texts = BTreeSet::new();
    texts_in(&doc, &mut texts);
    // Any text that has the name in it counts, so that a field added later does too.
    let texts: BTreeSet<String> = texts.iter().map(|text| text.to_lowercase()).collect();
    let could_not = |e: std::io::Error| format!("could not read {}: {e}", squares.display());
    let mut removed = Vec::new();
    for entry in std::fs::read_dir(&squares).map_err(could_not)? {
        let entry = entry.map_err(could_not)?;
        let Ok(file) = entry.file_name().into_string() else {
            continue;
        };
        let name = file
            .strip_prefix("coilbox-")
            .and_then(|rest| rest.strip_suffix(".png"))
            .filter(|name| is_hash(name));
        let is_file = entry.file_type().map_err(could_not)?.is_file();
        if is_file && name.is_some_and(|name| !texts.iter().any(|text| text.contains(name))) {
            project_files::remove(archive_root(folder), &entry.path())?;
            removed.push(file);
        }
    }
    removed.sort();
    Ok(removed)
}

/// Writes the level heightmap of a map with a ground picture of `size`, in the project in
/// `folder`, and answers its path. All its words are 0, so the ground lies at Min height.
/// One that is there already stays, so that what was made from it can be used again.
pub(crate) fn level_heightmap(folder: &Path, size: (u32, u32)) -> Result<PathBuf, String> {
    let path = folder.join(LEVEL_FILE);
    let samples = (size.0 / 8 + 1, size.1 / 8 + 1);
    let is_there = !project_files::is_link(&path)
        && heightmap::dimensions(&path).is_ok_and(|have| have == samples)
        && crate::open_source(&path)
            .is_ok_and(|have| have.into_luma16().pixels().all(|pixel| pixel[0] == 0));
    if !is_there {
        let words = vec![0; samples.0 as usize * samples.1 as usize];
        tile_set::write_heights(&path, samples, &words)?;
    }
    Ok(path)
}

impl Strokes {
    /// Refuses a key that is not a square, and a name that must not become a path.
    pub(crate) fn check(&self) -> Result<(), String> {
        for (key, name) in &self.heights {
            place(key)?;
            if !is_hash(name) {
                return Err(format!(
                    "Sculpted square {key}: \"{name}\" is not the name of a file of heights."
                ));
            }
        }
        Ok(())
    }

    /// The files of the squares in the project in `folder`.
    pub(crate) fn files<'a>(&'a self, folder: &'a Path) -> impl Iterator<Item = PathBuf> + 'a {
        let squares = folder.join(FOLDER);
        self.heights
            .values()
            .filter(|name| is_hash(name))
            .map(move |name| squares.join(file_name(name)))
    }

    /// Changes `words`, those of a map with `columns` by `rows` samples on `range`, by the
    /// squares in the project in `folder`. A square past the edge of the map does nothing.
    ///
    /// # Errors
    ///
    /// Names a square that cannot be read, and stops when the run is cancelled.
    pub(crate) fn lay(
        &self,
        folder: &Path,
        words: &mut [u16],
        (columns, rows): (usize, usize),
        (low, high): (f64, f64),
        cancel: &Cancel,
    ) -> Result<(), String> {
        self.check()?;
        for (key, name) in &self.heights {
            cancel.check()?;
            let (column, row) = place(key)?;
            let (west, north) = (column.saturating_mul(SIDE), row.saturating_mul(SIDE));
            if west >= columns || north >= rows {
                continue;
            }
            let values = read(folder, name).map_err(|e| format!("Sculpted square {key}: {e}"))?;
            for z in 0..SIDE.min(rows - north) {
                for x in 0..SIDE.min(columns - west) {
                    let word = &mut words[(north + z) * columns + west + x];
                    *word = changed(*word, values[z * SIDE + x], (low, high));
                }
            }
        }
        Ok(())
    }
}

/// The word of a sample on `range` after `change`, which is held to that range.
fn changed(word: u16, change: i32, (low, high): (f64, f64)) -> u16 {
    if change == 0 || high <= low {
        return word;
    }
    let height = low + f64::from(word) / 65535.0 * (high - low) + f64::from(change) / PER_ELMO;
    let height = high.min(low.max(height));
    ((height - low) / (high - low) * 65535.0 + 0.5).floor() as u16
}

#[cfg(test)]
mod tests;
