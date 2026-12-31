//! What the author made with a brush, which a project keeps in `.strokes/`: the heights they
//! sculpted (issue #7354), the paint they laid on the ground (#7360), and where they keep off the
//! rules of automatic ground (#7359) and the features that are placed by rule (#7426), and the
//! ground that can never be deformed (#7524). The map is cut in squares, and each square that is changed is a file that is named by its values. Only
//! this reads and writes them.
//!
//! `shared/strokes.json` and `shared/ground-materials.json` test the rules for both languages.

use std::collections::{BTreeMap, BTreeSet};
use std::fs::File;
use std::io::BufReader;
use std::path::{Path, PathBuf};

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::archive::archive_root;
use crate::ground_pass::Keys;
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

/// The amounts along a side of a square of paint, one for each 4 elmos.
pub(crate) const PAINT_SIDE: usize = 128;

/// The elmos along a side of a square of any kind.
pub(crate) const ELMOS: usize = 512;

/// The amounts of one material in a square of paint, which are a plane of it.
pub(crate) const PLANE: usize = PAINT_SIDE * PAINT_SIDE;

/// The most materials that a map is painted with.
const MOST_PAINTED: usize = 16;

/// The rules of automatic ground: slopes, shore and sea bed.
const RULES: usize = 3;

/// Squares by their key, "column,row".
pub type Squares = BTreeMap<String, String>;

/// The strokes of a project, as `coilbox-map.json` has them.
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
pub struct Strokes {
    /// The name of the file of each square that is sculpted.
    #[serde(default)]
    pub heights: Squares,
    /// The id of the material of each plane of a square of paint.
    #[serde(default)]
    pub order: Vec<String>,
    /// The name of the file of each square that is painted.
    #[serde(default)]
    pub paint: Squares,
}

/// What a square holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Heights,
    Paint,
    RulesOff,
    FeaturesOff,
    Protected,
}

impl Kind {
    /// The most planes of bytes that a square of it has.
    fn most_planes(self) -> usize {
        match self {
            Self::Heights => 0,
            Self::Paint => MOST_PAINTED,
            Self::RulesOff => RULES,
            Self::FeaturesOff | Self::Protected => 1,
        }
    }

    /// How an error names a square of it.
    pub(crate) fn square(self, key: &str) -> String {
        match self {
            Self::Heights => format!("Sculpted square {key}"),
            Self::Paint => format!("Painted square {key}"),
            Self::RulesOff => format!("Square {key} of the rules that are kept off"),
            Self::FeaturesOff => format!("Square {key} of the features that are kept off"),
            Self::Protected => format!("Square {key} of the protected ground"),
        }
    }

    /// Refuses a key that is not a square, and a name that must not become a path.
    pub(crate) fn check(self, squares: &Squares) -> Result<(), String> {
        for (key, name) in squares {
            place(key)?;
            if !is_hash(name) {
                return Err(format!(
                    "{}: \"{name}\" is not the name of a file of strokes.",
                    self.square(key)
                ));
            }
        }
        Ok(())
    }
}

/// Squares of each kind, by their keys.
#[derive(Debug, Clone, Default)]
pub struct Groups {
    pub heights: Squares,
    pub paint: Squares,
    pub rules_off: Squares,
    pub features_off: Squares,
    pub protected: Squares,
}

impl Groups {
    fn all(&self) -> impl Iterator<Item = (Kind, &String, &String)> {
        [
            (Kind::Heights, &self.heights),
            (Kind::Paint, &self.paint),
            (Kind::RulesOff, &self.rules_off),
            (Kind::FeaturesOff, &self.features_off),
            (Kind::Protected, &self.protected),
        ]
        .into_iter()
        .flat_map(|(of, squares)| squares.iter().map(move |(key, text)| (of, key, text)))
    }
}

/// The column and row of the square with this key.
pub(crate) fn place(key: &str) -> Result<(usize, usize), String> {
    let whole = |part: &str| part.parse::<u32>().ok().filter(|n| n.to_string() == part);
    key.split_once(',')
        .and_then(|(column, row)| Some((whole(column)? as usize, whole(row)? as usize)))
        .ok_or_else(|| format!("\"{key}\" is not a square of the map."))
}

/// Counts these squares of paint or of rules kept off for the rows of the ground that they
/// reach. The name of a square's file stands for what is in it.
pub(crate) fn key(squares: &Squares, keys: &mut Keys) -> Result<(), String> {
    for square in squares {
        key_row(place(square.0)?.1, &square, keys)?;
    }
    Ok(())
}

/// Counts `what` for the rows of the ground that a square in this row reaches.
pub(crate) fn key_row(row: usize, what: &impl Serialize, keys: &mut Keys) -> Result<(), String> {
    // A pixel at the edge of a square is between its amounts and those of the next one.
    const BESIDE: f64 = 4.0;
    let north = (row * ELMOS) as f64;
    keys.between(north - BESIDE, north + ELMOS as f64 + BESIDE, what)
}

/// Whether `name` is one that a square can have.
fn is_hash(name: &str) -> bool {
    name.len() == 64 && name.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn file_name(name: &str) -> String {
    format!("coilbox-{name}.png")
}

/// The SHA-256 of these bytes, as text.
pub(crate) fn name_of(bytes: &[u8]) -> String {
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

/// The file of a square of any kind but heights, whose planes are under each other.
/// Paint is level over large parts, so each byte is stored as how far it is from the one to
/// its west.
fn encode_planes(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let mut file = Vec::new();
    let rows = (bytes.len() / PAINT_SIDE) as u32;
    let mut encoder = png::Encoder::new(&mut file, PAINT_SIDE as u32, rows);
    encoder.set_color(png::ColorType::Grayscale);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.set_filter(png::Filter::Sub);
    let mut writer = encoder.write_header().map_err(|e| e.to_string())?;
    writer.write_image_data(bytes).map_err(|e| e.to_string())?;
    writer.finish().map_err(|e| e.to_string())?;
    Ok(file)
}

/// The bytes in the file at `path`, which its header is checked to be the size of before
/// anything of that size is made.
fn decode_planes(of: Kind, path: &Path) -> Result<Vec<u8>, String> {
    let file = File::open(path).map_err(|e| e.to_string())?;
    let decoder = png::Decoder::new(BufReader::new(file));
    let mut reader = decoder.read_info().map_err(|e| e.to_string())?;
    let info = reader.info();
    let rows = info.height as usize;
    let most = of.most_planes() * PAINT_SIDE;
    if info.width as usize != PAINT_SIDE
        || !rows.is_multiple_of(PAINT_SIDE)
        || !(PAINT_SIDE..=most).contains(&rows)
        || info.color_type != png::ColorType::Grayscale
        || info.bit_depth != png::BitDepth::Eight
    {
        return Err("it is not a square of paint".to_string());
    }
    let mut bytes = vec![0; rows * PAINT_SIDE];
    reader.next_frame(&mut bytes).map_err(|e| e.to_string())?;
    Ok(bytes)
}

/// The bytes of the square with this `name` in the project in `folder`, whose file `decode`
/// reads.
///
/// # Errors
///
/// Refuses a name that is not one, a link that leaves the project, and a file that does not
/// hold what its name says.
fn read_named(
    folder: &Path,
    name: &str,
    decode: impl FnOnce(&Path) -> Result<Vec<u8>, String>,
) -> Result<Vec<u8>, String> {
    if !is_hash(name) {
        return Err(format!("\"{name}\" is not the name of a file of strokes."));
    }
    let path = format!("{FOLDER}/{}", file_name(name));
    let could_not = |e: String| format!("could not read {path}: {e}");
    let file = inside(folder, &path).map_err(|_| could_not("it is not there".to_string()))?;
    let bytes = decode(&file).map_err(could_not)?;
    if name_of(&bytes) != name {
        return Err(could_not("it is damaged".to_string()));
    }
    Ok(bytes)
}

/// The values of the square of heights with this `name` in the project in `folder`.
///
/// # Errors
///
/// As [`read_named`].
pub fn read(folder: &Path, name: &str) -> Result<Vec<i32>, String> {
    read_bytes(folder, Kind::Heights, name).map(|bytes| values_of(&bytes))
}

/// The bytes of the square of this kind with this `name` in the project in `folder`.
///
/// # Errors
///
/// As [`read_named`]. Paint that adds up to more than all of a place is refused too.
pub(crate) fn read_bytes(folder: &Path, of: Kind, name: &str) -> Result<Vec<u8>, String> {
    if of == Kind::Heights {
        return read_named(folder, name, |file| Ok(bytes_of(&decode(file)?)));
    }
    let bytes = read_named(folder, name, |file| decode_planes(of, file))?;
    if of == Kind::Paint && !fits(&bytes) {
        return Err(format!(
            "{} has too much paint in one place.",
            file_name(name)
        ));
    }
    Ok(bytes)
}

/// The heights in the bytes of a square of them.
fn values_of(bytes: &[u8]) -> Vec<i32> {
    let values = bytes.as_chunks::<4>().0.iter();
    values.map(|&value| i32::from_le_bytes(value)).collect()
}

/// Whether the planes at each place add up to no more than 255.
fn fits(bytes: &[u8]) -> bool {
    let mut sums = vec![0u16; PLANE];
    for plane in bytes.as_chunks::<PLANE>().0 {
        for (sum, &amount) in sums.iter_mut().zip(plane) {
            *sum += u16::from(amount);
        }
    }
    sums.iter().all(|&sum| sum <= 255)
}

/// Writes the file of a square with these bytes, and answers its name.
fn write_square(folder: &Path, of: Kind, bytes: &[u8]) -> Result<String, String> {
    let name = name_of(bytes);
    let path = folder.join(FOLDER).join(file_name(&name));
    // One that is there with other values is written again.
    if project_files::is_link(&path) || read_bytes(folder, of, &name).is_err() {
        let file = match of {
            Kind::Heights => encode(&values_of(bytes))?,
            Kind::Paint | Kind::RulesOff | Kind::FeaturesOff | Kind::Protected => {
                encode_planes(bytes)?
            }
        };
        project_files::write(archive_root(folder), &path, file)?;
    }
    Ok(name)
}

/// The bytes of a square that the page sends as base64, without the empty planes at its end.
/// One with nothing in it is `None`.
fn sent(of: Kind, key: &str, text: &str) -> Result<Option<Vec<u8>>, String> {
    place(key)?;
    let bytes = base64::engine::general_purpose::STANDARD.decode(text).ok();
    if of == Kind::Heights {
        let bytes = bytes.filter(|bytes| bytes.len() == BYTES);
        let bytes =
            bytes.ok_or_else(|| format!("Square {key} does not have {SAMPLES} heights."))?;
        return Ok(bytes.iter().any(|&byte| byte != 0).then_some(bytes));
    }
    let most = of.most_planes();
    let mut bytes = bytes
        .filter(|bytes| bytes.len().is_multiple_of(PLANE) && bytes.len() <= most * PLANE)
        .ok_or_else(|| format!("Square {key} does not have 1 to {most} times {PLANE} amounts."))?;
    if of == Kind::Paint && !fits(&bytes) {
        return Err(format!("Square {key} has too much paint in one place."));
    }
    let end = bytes.iter().rposition(|&byte| byte != 0);
    bytes.truncate(end.map_or(0, |last| (last / PLANE + 1) * PLANE));
    Ok((!bytes.is_empty()).then_some(bytes))
}

/// The name of each square that was written, by its key, or `None` for one with nothing in it.
type Names = BTreeMap<String, Option<String>>;

/// The names of the squares that were written.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Written {
    pub heights: Names,
    pub paint: Names,
    pub rules_off: Names,
    pub features_off: Names,
    pub protected: Names,
}

/// Writes squares of the project in `folder` and answers their names. `groups` has the values
/// of each as base64: heights as 32 bit numbers, low byte first, and the others as one plane
/// of bytes after another. A square with nothing in it has no file.
///
/// # Errors
///
/// Writes nothing where a square is not one.
pub fn write(folder: &Path, groups: &Groups) -> Result<Written, String> {
    let squares = groups
        .all()
        .map(|(of, key, text)| Ok((of, key, sent(of, key, text)?)))
        .collect::<Result<Vec<_>, String>>()?;
    coilbox_portable::refuse_read_only(folder)?;
    let mut written = Written::default();
    for (of, key, bytes) in squares {
        let bytes = bytes.as_deref();
        let name = bytes.map(|bytes| write_square(folder, of, bytes));
        let names = match of {
            Kind::Heights => &mut written.heights,
            Kind::Paint => &mut written.paint,
            Kind::RulesOff => &mut written.rules_off,
            Kind::FeaturesOff => &mut written.features_off,
            Kind::Protected => &mut written.protected,
        };
        names.insert(key.clone(), name.transpose()?);
    }
    Ok(written)
}

/// The squares that were read.
#[derive(Debug, Serialize)]
pub struct Read {
    /// The name in the thumbnail cache of the bytes of `squares`, one after another, as
    /// [`write`] takes them.
    pub file: String,
    pub squares: Vec<ReadSquare>,
    pub damaged: Vec<Damaged>,
}

/// A square in the file of a [`Read`].
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct ReadSquare {
    pub of: Kind,
    pub key: String,
    /// How many bytes of the file it has.
    pub bytes: usize,
}

/// A square that cannot be read, and why.
#[derive(Debug, Serialize)]
pub struct Damaged {
    pub of: Kind,
    pub key: String,
    pub why: String,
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
pub fn read_to_cache(folder: &Path, names: &Groups, cache: &Path) -> Result<Read, String> {
    let mut bytes = Vec::new();
    let mut squares = Vec::new();
    let mut damaged = Vec::new();
    for (of, key, name) in names.all() {
        let key = key.clone();
        match place(&key).and_then(|_| read_bytes(folder, of, name)) {
            Ok(own) => {
                squares.push(ReadSquare {
                    of,
                    key,
                    bytes: own.len(),
                });
                bytes.extend(own);
            }
            Err(why) => damaged.push(Damaged { of, key, why }),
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
        squares,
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

/// The files of `squares` in the project in `folder`.
pub(crate) fn files<'a>(
    squares: &'a Squares,
    folder: &'a Path,
) -> impl Iterator<Item = PathBuf> + 'a {
    let names = squares.values().filter(|name| is_hash(name));
    names.map(|name| folder.join(FOLDER).join(file_name(name)))
}

impl Strokes {
    /// Refuses a key that is not a square, and a name that must not become a path.
    pub(crate) fn check(&self) -> Result<(), String> {
        Kind::Heights.check(&self.heights)?;
        Kind::Paint.check(&self.paint)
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
            let values =
                read(folder, name).map_err(|e| format!("{}: {e}", Kind::Heights.square(key)))?;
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
