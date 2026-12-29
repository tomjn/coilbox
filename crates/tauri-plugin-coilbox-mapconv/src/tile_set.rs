//! Terrain tiles, squares of ground with heights and art that maps are built
//! from, and the sets they are kept in (issue #6443). The format is written down
//! in `docs/reference/terrain-tiles.md`.
//!
//! A set is a folder with a `tileset.json` and two or three PNGs for each tile. It can also hold
//! features that its tiles have and no game does (`tile_defs.rs`). The tiles
//! a project uses are copied into it in the same form, so [`read`] serves an
//! installed set, a bundled one and a project's own copy.
//!
//! A set can come from a stranger, as a zip or inside a project, so every path in
//! its JSON is checked before it is opened.

use std::cmp::Reverse;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fmt::Display;
use std::fs;
use std::io::{BufReader, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError};

use coilbox_portable::{refuse_read_only, valid_id, write_replacing};
use coilbox_unzip::{unpack, Limits, Package};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use tauri::{AppHandle, Runtime};

use crate::project::{check_picture_size, write_png};
use crate::ta_marks::MAX_PIXELS;
use crate::tile_defs::{self, Bundle, Keys};
use crate::vent_mark;

/// The file that makes a folder a tile set.
pub const SET_FILE: &str = "tileset.json";

/// The version this coilbox writes.
pub const VERSION: u32 = 1;

/// The folder in a project that holds its own copies of the tiles it uses. Its
/// name starts with a dot so that Package leaves it out of the map.
pub const PROJECT_FOLDER: &str = ".tiles";

/// A tile's sides are multiples of this many elmos.
pub const GRID: u32 = 128;

/// The folder in a project's copy that holds the pictures of vents' marks.
const MARKS_FOLDER: &str = "marks";

/// Where a set is put together before it takes its place among the others.
const STAGING_FOLDER: &str = ".staging";

/// Taken by everything that changes a set, so that one change is not lost to another.
/// [`install`] clears the staging folder, so there is one of those at a time too.
fn one_at_a_time() -> MutexGuard<'static, ()> {
    static LOCK: Mutex<()> = Mutex::new(());
    LOCK.lock().unwrap_or_else(PoisonError::into_inner)
}

const PACKAGE: Package = Package {
    noun: "tile set",
    manifest: SET_FILE,
    extensions: &["json", "png", "txt", "s3o", "dds", "tga"],
};

/// A tile set, as `tileset.json` holds it. A field this version does not know is
/// kept in `rest`, here and in each part, and written back.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TileSet {
    /// A file from a newer coilbox keeps its own number.
    pub version: u32,
    /// Also the name of the folder the set is installed in.
    pub id: String,
    pub name: String,
    /// The pictures that features' marks use, by name, each a path in the set.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub mark_pictures: BTreeMap<String, String>,
    /// The features on its tiles that no game has, by name, each with its keys as the engine
    /// reads them. Their files are where a map has them, in `objects3d/` and `unittextures/`.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub feature_defs: BTreeMap<String, Keys>,
    #[serde(flatten)]
    pub rest: Map<String, Value>,
    #[serde(default)]
    pub tiles: Vec<Tile>,
}

/// One tile. Lengths are in elmos.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tile {
    /// Unique in the set, ignoring letter case.
    pub id: String,
    pub name: String,
    pub world: String,
    pub size_x: u32,
    pub size_z: u32,
    /// The path in the set of the heights, a 16-bit grey PNG with a sample for
    /// each 8 elmos and the far edge.
    pub heights: String,
    /// The path in the set of the ground picture, an 8-bit RGB PNG with a pixel
    /// for each elmo.
    pub picture: String,
    /// The path in the set of the tile's splat distribution, an 8-bit RGBA PNG with a pixel
    /// for each 8 elmos: rock, pebbles, ground and shore. `None` for the one that the shape
    /// of the land gives.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub distribution: Option<String>,
    /// How far the tile's base is above the engine's water. The base is the most
    /// common height along the edges that is above the water, or the most common
    /// of any when none is. See [`most_common_edge`].
    pub base_height: f64,
    /// The height from the base that 0 in the heights stands for.
    pub lowest: f64,
    /// The height from the base that 65535 in the heights stands for.
    pub highest: f64,
    /// Set when the picture of the ground under water is the sea itself: `water`,
    /// `acid`, `lava` or `cloud`, or a kind a newer coilbox knows.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sea: Option<String>,
    /// Whether sun and shadow are painted into the picture.
    #[serde(default)]
    pub painted_light: bool,
    #[serde(default)]
    pub features: Vec<Feature>,
    /// Where the tile came from.
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub licence: String,
    #[serde(flatten)]
    pub rest: Map<String, Value>,
}

/// A feature on a tile, as in `coilbox-map.json`, but with its place from the
/// tile's north west corner.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Feature {
    pub name: String,
    pub x: f64,
    pub z: f64,
    /// Degrees.
    pub rot: f64,
    /// For a vent, the pictures drawn on the ground there.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub marks: Vec<Mark>,
    #[serde(flatten)]
    pub rest: Map<String, Value>,
}

/// A picture drawn on the ground at a feature. Its place is from the feature.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Mark {
    /// The picture's name in [`TileSet::mark_pictures`].
    pub picture: String,
    pub x: f64,
    pub z: f64,
    #[serde(flatten)]
    pub rest: Map<String, Value>,
}

impl TileSet {
    /// A set with no tiles.
    pub fn new(id: &str, name: &str) -> Self {
        Self {
            version: VERSION,
            id: id.to_string(),
            name: name.to_string(),
            mark_pictures: BTreeMap::new(),
            feature_defs: BTreeMap::new(),
            rest: Map::new(),
            tiles: Vec::new(),
        }
    }

    /// The tile called `id`.
    pub fn tile(&self, id: &str) -> Option<&Tile> {
        self.tiles.iter().find(|tile| tile.id == id)
    }

    /// The path of every picture the set names.
    fn pictures(&self) -> impl Iterator<Item = &str> {
        self.tiles
            .iter()
            .flat_map(Tile::pictures)
            .chain(self.mark_pictures.values().map(String::as_str))
    }
}

impl Tile {
    /// How many samples the heights are across and down.
    pub fn samples(&self) -> (u32, u32) {
        (self.size_x / 8 + 1, self.size_z / 8 + 1)
    }

    fn fail(&self, why: impl Display) -> String {
        format!("Tile \"{}\": {why}", self.id)
    }

    /// The path of one of its pictures, if it has that one.
    pub fn path(&self, part: Part) -> Option<&str> {
        match part {
            Part::Heights => Some(&self.heights),
            Part::Picture => Some(&self.picture),
            Part::Distribution => self.distribution.as_deref(),
        }
    }

    /// The paths of those that it has.
    fn pictures(&self) -> impl Iterator<Item = &str> {
        Part::ALL.into_iter().filter_map(|part| self.path(part))
    }

    /// What is wrong with the size or the kind of one of its pictures.
    fn check_header(&self, part: Part, path: &str, found: &png::Info) -> Result<(), String> {
        let (want, colour, depth, kind) = match part {
            Part::Heights => (
                self.samples(),
                png::ColorType::Grayscale,
                png::BitDepth::Sixteen,
                "a 16-bit grey PNG",
            ),
            Part::Picture => (
                (self.size_x, self.size_z),
                png::ColorType::Rgb,
                png::BitDepth::Eight,
                "an 8-bit RGB PNG",
            ),
            Part::Distribution => (
                (self.size_x / 8, self.size_z / 8),
                png::ColorType::Rgba,
                png::BitDepth::Eight,
                "an 8-bit RGBA PNG",
            ),
        };
        let (width, height) = (found.width, found.height);
        if (width, height) != want {
            return Err(format!(
                "{path} is {width} by {height} pixels, and it must be {} by {}.",
                want.0, want.1
            ));
        }
        if (found.color_type, found.bit_depth) != (colour, depth) {
            return Err(format!("{path} is not {kind}."));
        }
        if found.interlaced {
            return Err(format!("{path} is interlaced, and it must not be."));
        }
        Ok(())
    }
}

/// One of the pictures of a tile.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Part {
    Heights,
    Picture,
    Distribution,
}

impl Part {
    const ALL: [Self; 3] = [Self::Heights, Self::Picture, Self::Distribution];
}

/// The folder of the sets installed for every project.
pub fn sets_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(coilbox_portable::data_dir(app)?
        .join("mapconv")
        .join("tile-sets"))
}

/// Where the bundled sets can sit inside the resource directory. The Windows installer
/// moves them into `.coilbox\\resources`, and every other platform leaves them at the top.
const BUNDLED: [&str; 2] = [".coilbox/resources/tilesets", "tilesets"];

fn bundled_in(resources: &Path) -> impl Iterator<Item = PathBuf> + '_ {
    BUNDLED.into_iter().map(|name| resources.join(name))
}

/// The folders to look for the sets that come with coilbox in, which are only ever read.
/// Any of them can be missing. A debug build looks first where `bun run tiles:own` writes,
/// so that a changed tile is seen before it ships.
pub fn bundled_dirs<R: Runtime>(app: &AppHandle<R>) -> Vec<PathBuf> {
    let resources = coilbox_portable::resource_dir(app);
    let mut folders: Vec<_> = resources.iter().flat_map(|dir| bundled_in(dir)).collect();
    if cfg!(debug_assertions) {
        let made = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../dist/own-tiles");
        folders.insert(0, made);
    }
    folders
}

/// The folder of the set `id`: the one installed in `sets`, or else the first in `bundled`.
///
/// # Errors
///
/// Fails when `id` cannot be the id of a set. The folder may not exist.
pub fn find(sets: &Path, bundled: &[PathBuf], id: &str) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err(format!("\"{id}\" is not the id of a tile set."));
    }
    let installed = sets.join(id);
    // The first look is without the lock, which an install holds for as long as it takes.
    if installed.exists() || is_installed(sets, id) {
        return Ok(installed);
    }
    let mut folders = bundled.iter().map(|dir| dir.join(id));
    Ok(folders.find(|folder| folder.is_dir()).unwrap_or(installed))
}

/// Read and check the set in `folder`. Only the size and kind of each picture
/// are read, so one that is damaged further in is found when it is decoded.
///
/// # Errors
///
/// Says what is wrong with the set, naming the tile and the file.
pub fn read(folder: &Path) -> Result<TileSet, String> {
    let set = parse(&json_text(folder)?)?;
    check(&set)?;
    check_pictures(folder, &set)?;
    Ok(set)
}

/// A project's own copy of a set, in which some tiles can be damaged.
#[derive(Debug)]
pub struct OwnSet {
    pub folder: PathBuf,
    /// The tiles that can be used.
    pub set: TileSet,
    /// The others, by id.
    pub damaged: BTreeMap<String, Damaged>,
    /// What stands for `folder` in the names of the files made from the set. `None` is
    /// its path.
    known_as: Option<String>,
}

/// A tile that cannot be used.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Damaged {
    /// What is wrong with it.
    pub why: String,
    pub name: Option<String>,
    /// The picture that is wrong, if it is one of them.
    pub part: Option<Part>,
    /// Whether there is no file for `part`.
    pub missing: bool,
    /// Its sides in elmos, where they can be told.
    pub size: Option<(u32, u32)>,
}

/// Read the copy that `project` has of the set `id`. Where [`read`] refuses the whole
/// set for one bad tile, this answers the good ones, so that a damaged tile does not
/// stop the others from being used.
///
/// # Errors
///
/// Says why nothing of the set can be used.
pub fn read_own(project: &Path, id: &str) -> Result<OwnSet, String> {
    read_usable(own_set(project, id)?, None)
}

/// The folder of the copy that `project` has of the set `id`.
pub fn own_set(project: &Path, id: &str) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err(format!("\"{id}\" is not the id of a tile set."));
    }
    let mut folder = project.to_path_buf();
    for name in [PROJECT_FOLDER, id] {
        folder.push(name);
        // A project can come from someone else, so a link is refused: it could lead
        // anywhere.
        match fs::symlink_metadata(&folder) {
            Ok(found) if found.is_dir() => {}
            Ok(_) => return Err(format!("{} is not a folder.", folder.display())),
            Err(_) => return Err("the project has no copy of the set.".to_string()),
        }
    }
    Ok(folder)
}

/// The tile `id` of the set in `folder` and none of the others, which are not looked at.
pub fn read_tile(folder: PathBuf, id: &str) -> Result<OwnSet, String> {
    read_usable(folder, Some(id))
}

/// The tiles of the set in `folder` that can be used, or only the one called `only`.
fn read_usable(folder: PathBuf, only: Option<&str>) -> Result<OwnSet, String> {
    let (mut set, tiles) = parse_each(&json_text(&folder)?)?;
    check_set(&set)?;
    let parsed = tiles.iter().filter_map(|(_, tile)| tile.as_ref().ok());
    keep_reached(&mut set.feature_defs, parsed);
    let mut damaged = BTreeMap::new();
    for (id, tile) in tiles {
        if only.is_some() && id.as_deref() != only {
            continue;
        }
        let size = tile
            .as_ref()
            .map(|tile| (tile.size_x, tile.size_z))
            .ok()
            .filter(|&(x, z)| check_size(x, z).is_ok());
        let name = tile.as_ref().ok().map(|tile| tile.name.clone());
        let mut part = None;
        let mut missing = false;
        let checked = tile.and_then(|tile| {
            if set.tile(&tile.id).is_some() {
                return Err(SAME_ID.to_string());
            }
            check_tile(&set, &tile)?;
            for one in Part::ALL {
                check_tile_picture(&folder, &tile, one).inspect_err(|_| {
                    part = Some(one);
                    missing = tile
                        .path(one)
                        .is_some_and(|path| !folder.join(path).exists());
                })?;
            }
            Ok(tile)
        });
        match (checked, id) {
            (Ok(tile), _) => set.tiles.push(tile),
            (Err(why), Some(id)) => {
                let bad = Damaged {
                    why,
                    name,
                    part,
                    missing,
                    size,
                };
                damaged.insert(id, bad);
            }
            // Nothing can ask for one with no id.
            (Err(_), None) => {}
        }
    }
    Ok(OwnSet {
        folder,
        set,
        damaged,
        known_as: None,
    })
}

/// A project's copy of a set by its folder's name, or why nothing of it can be used.
type Own = (String, Result<OwnSet, String>);

/// The sets that `project` has copies of, by folder name, each with what can be used of
/// it or why nothing can.
///
/// # Errors
///
/// Fails when the folder of the copies cannot be read, or is a link.
pub fn list_own(project: &Path) -> Result<Vec<Own>, String> {
    let folder = project.join(PROJECT_FOLDER);
    match fs::symlink_metadata(&folder) {
        Ok(found) if found.is_dir() => {}
        Ok(_) => return Err(format!("{} is not a folder.", folder.display())),
        Err(_) => return Ok(Vec::new()),
    }
    let entries = fs::read_dir(&folder)
        .map_err(|e| format!("{} could not be read: {e}", folder.display()))?;
    let mut ids: Vec<String> = entries
        .flatten()
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| valid_id(name))
        .collect();
    ids.sort();
    Ok(ids
        .into_iter()
        .map(|id| {
            let set = read_own(project, &id);
            (id, set)
        })
        .collect())
}

/// Remove the installed set `id`. An id that nothing has is fine.
pub fn remove(sets: &Path, id: &str) -> Result<(), String> {
    if !valid_id(id) {
        return Err(format!("\"{id}\" is not the id of a tile set."));
    }
    let _guard = one_at_a_time();
    // One left aside would come back in its place.
    for folder in [sets.join(format!(".{id}.old")), sets.join(id)] {
        match fs::remove_dir_all(&folder) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                return Err(format!("Could not remove the tile set: {e}"));
            }
            _ => {}
        }
    }
    Ok(())
}

impl OwnSet {
    /// Keeps what is made from the set where another start of the app finds it, for one
    /// that came with the app at `version`. A Linux AppImage is at another path each time.
    pub fn bundled_with(mut self, version: &str) -> Self {
        self.known_as = Some(format!("bundled {version} {}", self.set.id));
        self
    }

    /// The name in the cache of what is made from the picture at `path` in the set.
    pub fn cache_key(&self, path: &str, size: u32) -> Result<String, String> {
        let file = self.folder.join(path);
        let name = match &self.known_as {
            Some(set) => format!("{set}/{path}"),
            None => file.to_string_lossy().into_owned(),
        };
        crate::cache_key(&file, &name, size).ok_or_else(|| format!("{path} could not be read."))
    }

    /// The tile called `id`, or why it cannot be used.
    pub fn tile(&self, id: &str) -> Result<&Tile, String> {
        self.set.tile(id).ok_or_else(|| {
            let why = self.damaged.get(id).map(|tile| tile.why.as_str());
            why.unwrap_or("the project's copy of the set does not have it.")
                .to_string()
        })
    }

    /// Decode a picture of `tile` a row at a time, from the north, because a small file
    /// can claim to be a huge picture.
    ///
    /// # Errors
    ///
    /// Fails where the picture is damaged, or as soon as `each` does. The rows before
    /// that have been given to `each`.
    pub fn rows(
        &self,
        tile: &Tile,
        part: Part,
        mut each: impl FnMut(usize, &[u8]) -> Result<(), String>,
    ) -> Result<(), String> {
        let path = tile
            .path(part)
            .ok_or_else(|| format!("it has no {part:?} picture."))?;
        let fail = |e: &dyn Display| format!("{path} could not be read: {e}");
        let file = fs::File::open(existing(&self.folder, path)?).map_err(|e| fail(&e))?;
        let decoder = png::Decoder::new(BufReader::new(file));
        let mut reader = decoder.read_info().map_err(|e| fail(&e))?;
        // It can have changed since the set was read.
        tile.check_header(part, path, reader.info())?;
        for y in 0..reader.info().height as usize {
            match reader.next_row().map_err(|e| fail(&e))? {
                Some(row) => each(y, row.data())?,
                None => return Err(fail(&"it ends too soon")),
            }
        }
        Ok(())
    }
}

fn json_text(folder: &Path) -> Result<String, String> {
    let path = existing(folder, SET_FILE)?;
    fs::read_to_string(path).map_err(|e| format!("{SET_FILE} could not be read: {e}"))
}

/// Check `set` and its pictures in `folder`, and then replace `tileset.json`.
pub fn write(folder: &Path, set: &TileSet) -> Result<(), String> {
    let _guard = one_at_a_time();
    check(set)?;
    check_pictures(folder, set)?;
    write_json(folder, set)
}

/// Add a tile to the `set` in `folder`, which is made if it is missing. Its
/// `heights` and `picture` paths are filled in here. `rows` fills one row of the
/// picture at a time, three bytes a pixel, from the north.
///
/// # Errors
///
/// Fails when the id is taken, when `set` is not the set on disk, or when the
/// tile is not valid or cannot be written. `set` and the set on disk are then as
/// they were.
pub fn add_tile(
    folder: &Path,
    set: &mut TileSet,
    tile: Tile,
    heights: &[u16],
    rows: impl FnMut(u32, &mut [u8]) -> Result<(), String>,
) -> Result<(), String> {
    add_tile_with(folder, set, tile, &Bundle::default(), heights, None, rows)
}

/// [`add_tile`] for a tile with features of its `own`, or with a `distribution`.
pub(crate) fn add_tile_with(
    folder: &Path,
    set: &mut TileSet,
    mut tile: Tile,
    own: &Bundle,
    heights: &[u16],
    distribution: Option<&image::RgbaImage>,
    rows: impl FnMut(u32, &mut [u8]) -> Result<(), String>,
) -> Result<(), String> {
    let names = file_names(&tile.id);
    (tile.heights, tile.picture) = (names.0, names.1);
    tile.distribution = distribution.map(|_| names.2);
    let (columns, lines) = tile.samples();
    if heights.len() as u64 != u64::from(columns) * u64::from(lines) {
        return Err(tile.fail(format_args!(
            "there are {} heights, and it needs {columns} by {lines}.",
            heights.len()
        )));
    }
    if let Some(found) = distribution.map(image::RgbaImage::dimensions) {
        let (across, down) = (tile.size_x / 8, tile.size_z / 8);
        if found != (across, down) {
            return Err(tile.fail(format_args!(
                "its distribution is {} by {} pixels, and it must be {across} by {down}.",
                found.0, found.1
            )));
        }
    }
    let before = set.clone();
    add_defs(set, own)?;
    with_tile(set, tile, |set, tile| {
        fs::create_dir_all(folder)
            .map_err(|e| format!("Could not make the tile set's folder: {e}"))?;
        // Written under other names first, because this is slow, and nothing else can
        // change a set while the lock is held.
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let number = NEXT.fetch_add(1, Ordering::Relaxed);
        let files: Vec<PathBuf> = tile.pictures().map(|path| folder.join(path)).collect();
        let partial = (0..files.len()).map(|n| {
            let name = format!(".{}.{number}.{n}.partial", std::process::id());
            folder.join(name)
        });
        let partial: Vec<PathBuf> = partial.collect();
        let remove = |files: &[PathBuf]| {
            for file in files {
                let _ = fs::remove_file(file);
            }
        };
        write_heights(&partial[0], (columns, lines), heights)
            .and_then(|()| {
                write_png(
                    &partial[1],
                    (tile.size_x, tile.size_z),
                    png::ColorType::Rgb,
                    png::BitDepth::Eight,
                    rows,
                )
            })
            .and_then(|()| match distribution {
                Some(picture) => write_distribution(&partial[2], picture),
                None => Ok(()),
            })
            .map_err(|e| tile.fail(e))
            .and_then(|()| {
                let _guard = one_at_a_time();
                check_unchanged(folder, &before)?;
                let new = write_def_files(folder, set, own)?;
                // The set does not name these files yet, so what is there is left over.
                partial
                    .iter()
                    .zip(&files)
                    .try_for_each(|(from, to)| fs::rename(from, to))
                    .map_err(|e| tile.fail(e))
                    .and_then(|()| write_json(folder, set))
                    .inspect_err(|_| {
                        remove(&files);
                        remove(&new);
                    })
            })
            .inspect_err(|_| remove(&partial))
    })
    .inspect_err(|_| set.feature_defs = before.feature_defs)
}

/// Puts the definitions of `own` in `set`. Answers whether it had them already.
fn add_defs(set: &mut TileSet, own: &Bundle) -> Result<bool, String> {
    let text = |keys: &Keys| tile_defs::lua(&Value::Object(keys.clone()), 0);
    let mut had = true;
    // Names are made from the content, so only one made on purpose could differ.
    for (name, def) in &own.defs {
        match set.feature_defs.get(name) {
            Some(theirs) if text(theirs) != text(&def.keys) => return Err(clash(set, name)),
            Some(_) => {}
            None => had = false,
        }
    }
    let defs = own.defs.iter();
    set.feature_defs
        .extend(defs.map(|(name, def)| (name.clone(), def.keys.clone())));
    Ok(had)
}

fn clash(set: &TileSet, name: &str) -> String {
    format!(
        "The tile set \"{}\" has another {name}, so the tile was not added.",
        set.name
    )
}

/// Writes the models and pictures of `own` that the `set` in `folder` lacks, and answers
/// those. What it wrote is gone again when it fails.
fn write_def_files(folder: &Path, set: &TileSet, own: &Bundle) -> Result<Vec<PathBuf>, String> {
    let mut new = Vec::new();
    let mut write = || {
        for (path, bytes) in &own.files {
            let (parents, name) = path.rsplit_once('/').unwrap_or_default();
            let mut parents = parents.split('/');
            let parent =
                parents.try_fold(folder.to_path_buf(), |at, name| own_folder(&at, name))?;
            let file = parent.join(name);
            let is_file = fs::symlink_metadata(&file).is_ok_and(|found| found.is_file());
            if let Some(theirs) = is_file.then(|| fs::read(&file).ok()).flatten() {
                if theirs == *bytes {
                    continue;
                }
                // One that is not what its name says is damaged.
                if tile_defs::is_named_for(folder, path, &theirs) {
                    return Err(clash(set, path));
                }
            }
            write_replacing(&file, bytes).map_err(|e| format!("Could not write {path}: {e}"))?;
            new.push(file);
        }
        tile_defs::check_room(&set.feature_defs, folder)
    };
    let done = write();
    if let Err(e) = done {
        for file in new {
            let _ = fs::remove_file(file);
        }
        return Err(e);
    }
    Ok(new)
}

/// Refuse to add to `set` when it is not the set in `folder`. The caller would replace
/// tiles it does not know of.
fn check_unchanged(folder: &Path, set: &TileSet) -> Result<(), String> {
    let same = if folder.join(SET_FILE).exists() {
        parse(&json_text(folder)?)? == *set
    } else {
        set.tiles.is_empty()
    };
    if same {
        return Ok(());
    }
    Err(changed(set))
}

fn changed(set: &TileSet) -> String {
    format!(
        "The tile set \"{}\" has changed since it was read, so nothing was added to it.",
        set.name
    )
}

/// The base of a tile whose edges have these heights: the most common one above
/// `water`, or the most common of any when none is above it. The lower one wins a
/// tie. `None` when there are no heights.
///
/// Counting the seabed too would give two coasts that fit each other different
/// bases when one of them has more sea along its edges, and then their shores
/// would not meet.
pub fn most_common_edge<T: Copy + Ord>(edges: &[T], water: T) -> Option<T> {
    let mut counts: BTreeMap<T, usize> = BTreeMap::new();
    for &height in edges {
        *counts.entry(height).or_default() += 1;
    }
    counts
        .into_iter()
        .max_by_key(|&(height, count)| (height > water, count, Reverse(height)))
        .map(|(height, _)| height)
}

/// What [`install`] did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Installed {
    /// The set with this id is installed.
    Done(String),
    /// A set with this id was there already, and is as it was.
    Exists(String),
}

/// Install the set at `source`, a zip or a folder, into `<sets>/<its id>`. One
/// already there is replaced only when `replace` is set.
///
/// # Errors
///
/// Says what is wrong with the set. What was installed is then as it was.
pub fn install(source: &Path, sets: &Path, replace: bool) -> Result<Installed, String> {
    let _guard = one_at_a_time();
    let staging = sets.join(STAGING_FOLDER);
    let fail = |e: std::io::Error| format!("Could not prepare the tile sets folder: {e}");
    if staging.exists() {
        fs::remove_dir_all(&staging).map_err(fail)?;
    }
    fs::create_dir_all(&staging).map_err(fail)?;
    let installed = stage(source, &staging).and_then(|id| commit(&staging, sets, id, replace));
    // Gone already when the set took its place.
    let _ = fs::remove_dir_all(&staging);
    installed
}

/// Put the set at `source` in the empty folder `staging` and check it. Answers
/// its id.
fn stage(source: &Path, staging: &Path) -> Result<String, String> {
    if !source.is_dir() {
        unpack(source, staging, &PACKAGE, Limits::DEFAULT)?;
        return Ok(read(staging)?.id);
    }
    let set = read(source)?;
    for (name, path) in files(source, &set)? {
        let to = staging.join(&name);
        if let Some(parent) = to.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("Could not copy {name}: {e}"))?;
        }
        fs::copy(path, to).map_err(|e| format!("Could not copy {name}: {e}"))?;
    }
    write_json(staging, &set)?;
    Ok(set.id)
}

/// Move the staged set to its place in `sets`.
fn commit(staging: &Path, sets: &Path, id: String, replace: bool) -> Result<Installed, String> {
    let target = sets.join(&id);
    // The old set waits here while the new one is moved in.
    let aside = sets.join(format!(".{id}.old"));
    let fail = |e: std::io::Error| format!("Could not replace the installed tile set: {e}");
    put_back(sets, &id).map_err(fail)?;
    if aside.exists() {
        fs::remove_dir_all(&aside).map_err(fail)?;
    }
    let exists = target.exists();
    if exists && !replace {
        return Ok(Installed::Exists(id));
    }
    if exists {
        fs::rename(&target, &aside).map_err(fail)?;
    }
    if let Err(e) = fs::rename(staging, &target) {
        if exists {
            let _ = fs::rename(&aside, &target);
        }
        return Err(format!("Could not install the tile set: {e}"));
    }
    if exists {
        let _ = fs::remove_dir_all(&aside);
    }
    Ok(Installed::Done(id))
}

/// Move the set `id` back to its place in `sets`, if an install that stopped
/// between its two moves, or could not undo the first, left it aside.
fn put_back(sets: &Path, id: &str) -> std::io::Result<()> {
    let (aside, target) = (sets.join(format!(".{id}.old")), sets.join(id));
    if aside.exists() && !target.exists() {
        fs::rename(aside, target)?;
    }
    Ok(())
}

/// Whether a set called `id` is installed in `sets`.
pub fn is_installed(sets: &Path, id: &str) -> bool {
    let _guard = one_at_a_time();
    // One that cannot be put back is still in the way of another.
    put_back(sets, id).is_err() || sets.join(id).exists()
}

/// Write a zip of the set in `folder` to `dest`: the JSON, the pictures it names,
/// the files of its features and the text files beside it, such as a licence.
///
/// # Errors
///
/// Fails when the set is not valid, when it is too large for [`install`] to take
/// back, or when the zip cannot be written. `dest` is then as it was.
pub fn export(folder: &Path, dest: &Path) -> Result<(), String> {
    export_within(folder, dest, Limits::DEFAULT)
}

fn export_within(folder: &Path, dest: &Path, limits: Limits) -> Result<(), String> {
    let set = read(folder)?;
    let mut files = files(folder, &set)?;
    files.insert(SET_FILE.to_string(), folder.join(SET_FILE));
    if files.len() > limits.max_entries {
        return Err(format!(
            "The tile set has {} files, and a zip of one may hold {} at most.",
            files.len(),
            limits.max_entries
        ));
    }
    let mut bytes = 0;
    for (name, path) in &files {
        bytes += fs::metadata(path)
            .map_err(|e| format!("Could not read {name}: {e}"))?
            .len();
    }
    if bytes > limits.max_bytes {
        return Err(format!(
            "The tile set is larger than {} MB, the most a zip of one may hold.",
            limits.max_bytes / (1024 * 1024)
        ));
    }

    static NEXT: AtomicU64 = AtomicU64::new(0);
    let name = dest
        .file_name()
        .ok_or_else(|| format!("Cannot save a zip at {}", dest.display()))?;
    let partial = dest.with_file_name(format!(
        ".{}.{}.{}.partial",
        name.to_string_lossy(),
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    write_zip(&partial, &files)
        .and_then(|()| {
            fs::rename(&partial, dest).map_err(|e| format!("Could not save the zip: {e}"))
        })
        .inspect_err(|_| {
            let _ = fs::remove_file(&partial);
        })
}

fn write_zip(path: &Path, files: &BTreeMap<String, PathBuf>) -> Result<(), String> {
    let fail = |e: &dyn Display| format!("Could not write the zip: {e}");
    let out = fs::File::create(path).map_err(|e| fail(&e))?;
    let mut zip = zip::ZipWriter::new(std::io::BufWriter::new(out));
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    for (name, source) in files {
        let mut from = fs::File::open(source).map_err(|e| format!("Could not read {name}: {e}"))?;
        zip.start_file(name.as_str(), options)
            .map_err(|e| fail(&e))?;
        std::io::copy(&mut from, &mut zip).map_err(|e| fail(&e))?;
    }
    let mut out = zip.finish().map_err(|e| fail(&e))?;
    out.flush().map_err(|e| fail(&e))?;
    out.get_ref().sync_all().map_err(|e| fail(&e))
}

/// One set found by [`list`].
#[derive(Debug, Clone, PartialEq)]
pub struct Listed {
    pub folder: PathBuf,
    /// It came with coilbox, so it cannot be removed.
    pub bundled: bool,
    /// The set, or why it cannot be read.
    pub set: Result<TileSet, String>,
}

/// The sets installed in `sets` and then those in the folders `bundled`, each by folder
/// name. Of the sets with one id only the first is listed, which is the one that [`find`]
/// answers. A folder that does not exist has none.
///
/// A set that a stopped [`install`] left aside is put back first, and what a stopped
/// [`make`](crate::ta_tiles::make) left is deleted. Nothing in `bundled` is written to.
pub fn list(sets: &Path, bundled: &[PathBuf]) -> Vec<Listed> {
    crate::ta_tiles::clear_unfinished(sets);
    let mut out = Vec::new();
    for id in left_aside(sets) {
        let _guard = one_at_a_time();
        if let Err(e) = put_back(sets, &id) {
            out.push(Listed {
                folder: sets.join(format!(".{id}.old")),
                bundled: false,
                set: Err(format!("The tile set could not be put back: {e}")),
            });
        }
    }
    out.extend(list_in(sets, false));
    let mut seen = BTreeSet::new();
    for listed in bundled.iter().flat_map(|dir| list_in(dir, true)) {
        let id = listed.folder.file_name().unwrap_or_default();
        let id = id.to_string_lossy().into_owned();
        if !is_installed(sets, &id) && seen.insert(id) {
            out.push(listed);
        }
    }
    out
}

/// The sets in `dir`, which is only read.
fn list_in(dir: &Path, bundled: bool) -> Vec<Listed> {
    let listed = |folder: PathBuf, set| Listed {
        folder,
        bundled,
        set,
    };
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Vec::new(),
        Err(e) => {
            let why = format!("The tile sets folder could not be read: {e}");
            return vec![listed(dir.to_path_buf(), Err(why))];
        }
    };
    let mut found: Vec<PathBuf> = entries
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter(|e| !e.file_name().to_string_lossy().starts_with('.'))
        .map(|e| e.path())
        .collect();
    found.sort();
    found
        .into_iter()
        .map(|folder| {
            let set = read(&folder);
            listed(folder, set)
        })
        .collect()
}

/// The ids of the sets in `dir` that are aside and not in their place.
fn left_aside(dir: &Path) -> Vec<String> {
    let entries = fs::read_dir(dir).into_iter().flatten().flatten();
    entries
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            let id = name.strip_prefix('.')?.strip_suffix(".old")?;
            (valid_id(id) && !dir.join(id).exists()).then(|| id.to_string())
        })
        .collect()
}

/// What [`copy_to_project`] did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Copied {
    /// The project's copy of the set, which [`read`] takes.
    pub folder: PathBuf,
    /// The tile's id in that copy.
    pub id: String,
}

/// Copy the tile called `id`, and the mark pictures it uses, from the set in
/// `set_folder` into `project`. A tile the project has already is left as it is,
/// so a set that is made again does not change the maps built from it.
///
/// A field of the set itself that the project's copy lacks, such as its settings, is
/// added on every call, because the copy can be from before the set had it.
///
/// The features that only its set has come with the tile, under names made from their
/// content.
///
/// Where the project has a different tile with this id, or a damaged one, it keeps
/// both. The new one gets the id with the next free number, such as `<id>-2`.
pub fn copy_to_project(set_folder: &Path, id: &str, project: &Path) -> Result<Copied, String> {
    let _guard = one_at_a_time();
    refuse_read_only(&project.join(PROJECT_FOLDER))?;
    crate::make_output(project)?;
    let source = read(set_folder)?;
    let mut tile = source
        .tile(id)
        .cloned()
        .ok_or_else(|| format!("The tile set \"{}\" has no tile \"{id}\".", source.name))?;
    let defs = tile_defs::of_set(&source.feature_defs, set_folder);
    let brought = tile_defs::take(&defs, feature_names([&tile]));
    for feature in &mut tile.features {
        if let Some(name) = brought.names.get(&feature.name.to_lowercase()) {
            feature.name.clone_from(name);
        }
    }

    let folder = own_folder(&own_folder(project, PROJECT_FOLDER)?, &source.id)?;
    let mut own = if folder.join(SET_FILE).exists() {
        // Not its pictures, or one damaged tile would stop the rest.
        let mut own = parse(&json_text(&folder)?)?;
        // A coilbox that did not know the definitions copied all of them with any tile.
        keep_reached(&mut own.feature_defs, &own.tiles);
        check(&own)?;
        own
    } else {
        TileSet {
            mark_pictures: BTreeMap::new(),
            feature_defs: BTreeMap::new(),
            tiles: Vec::new(),
            ..source.clone()
        }
    };
    let mut gained = false;
    for (field, value) in &source.rest {
        if !own.rest.contains_key(field) {
            own.rest.insert(field.clone(), value.clone());
            gained = true;
        }
    }
    let version = own.version.max(source.version);
    let (mut own_id, mut count) = (id.to_string(), 1);
    while let Some(kept) = own
        .tiles
        .iter()
        .find(|tile| tile.id.eq_ignore_ascii_case(&own_id))
    {
        if same_tile((&folder, &own, kept), (set_folder, &source, &tile))? {
            let id = kept.id.clone();
            // The copy can be from before the set had the features, or have lost a file.
            gained |= !add_defs(&mut own, &brought)?;
            write_def_files(&folder, &own, &brought)?;
            if gained {
                own.version = version;
                write_json(&folder, &own)?;
            }
            return Ok(Copied { folder, id });
        }
        count += 1;
        own_id = format!("{id}-{count}");
    }
    tile.id.clone_from(&own_id);
    own.version = version;

    let load = |path: &str| {
        fs::read(existing(set_folder, path)?).map_err(|e| format!("Could not read {path}: {e}"))
    };
    let mut copies = Vec::new();
    let names = file_names(&tile.id);
    for (path, name) in [
        (Some(&mut tile.heights), names.0),
        (Some(&mut tile.picture), names.1),
        (tile.distribution.as_mut(), names.2),
    ] {
        if let Some(path) = path {
            copies.push((name.clone(), load(path)?));
            *path = name;
        }
    }
    let of_tile = copies.len();
    // The name each mark picture has in the project's copy.
    let mut renamed: HashMap<String, String> = HashMap::new();
    for mark in tile.features.iter_mut().flat_map(|f| &mut f.marks) {
        if let Some(name) = renamed.get(&mark.picture) {
            mark.picture.clone_from(name);
            continue;
        }
        let bytes = load(&source.mark_pictures[&mark.picture])?;
        let name = name_mark(&folder, &mut own, &mut copies, &mark.picture, bytes);
        renamed.insert(std::mem::replace(&mut mark.picture, name.clone()), name);
    }

    add_defs(&mut own, &brought)?;
    with_tile(&mut own, tile, |own, _| {
        write_def_files(&folder, own, &brought)?;
        if copies.len() > of_tile {
            own_folder(&folder, MARKS_FOLDER)?;
        }
        for (path, bytes) in &copies {
            write_replacing(&folder.join(path), bytes)
                .map_err(|e| format!("Could not copy {path} into the project: {e}"))?;
        }
        write_json(&folder, own)
    })?;
    Ok(Copied { folder, id: own_id })
}

/// The name that the mark picture `bytes`, called `wanted`, has in the set in `folder`. One
/// that the `set` lacks is put in it, and its path and bytes in `added`, for the caller to
/// write.
fn name_mark(
    folder: &Path,
    set: &mut TileSet,
    added: &mut Vec<(String, Vec<u8>)>,
    wanted: &str,
    bytes: Vec<u8>,
) -> String {
    // The set can have another picture of this name, such as one from the set as it was
    // before. The tiles that use it keep it.
    let (mut name, mut count) = (wanted.to_string(), 1);
    while set.mark_pictures.get(&name).is_some_and(|path| {
        // One that is in `added` is not on disk yet.
        match added.iter().find(|(added, _)| added == path) {
            Some((_, theirs)) => *theirs != bytes,
            None => fs::read(folder.join(path)).map_or(true, |theirs| theirs != bytes),
        }
    }) {
        count += 1;
        name = format!("{wanted}-{count}");
    }
    if !set.mark_pictures.contains_key(&name) {
        let taken: BTreeSet<_> = set.pictures().map(str::to_lowercase).collect();
        let path = (1..=taken.len() + 1)
            .map(|n| format!("{MARKS_FOLDER}/{n}.png"))
            .find(|path| !taken.contains(path))
            .expect("there is one more name than there are pictures");
        set.mark_pictures.insert(name.clone(), path.clone());
        added.push((path, bytes));
    }
    name
}

/// Add mark pictures, each with the name it is to have and its bytes, to the `set` in
/// `folder`. Answers the name that each has there. One that is there already is used again,
/// and where another picture has the name, this gets the next free number.
///
/// # Errors
///
/// Fails when `set` is not the set on disk, or when a picture is not a PNG or cannot be
/// written. `set` and the set on disk are then as they were.
pub fn add_marks(
    folder: &Path,
    set: &mut TileSet,
    pictures: Vec<(String, Vec<u8>)>,
) -> Result<Vec<String>, String> {
    let _guard = one_at_a_time();
    if parse(&json_text(folder)?)? != *set {
        return Err(changed(set));
    }
    let mut next = set.clone();
    let mut added = Vec::new();
    let names = pictures
        .into_iter()
        .map(|(name, bytes)| name_mark(folder, &mut next, &mut added, &name, bytes))
        .collect();
    if added.is_empty() {
        return Ok(names);
    }
    own_folder(folder, MARKS_FOLDER)?;
    added
        .iter()
        .try_for_each(|(path, bytes)| {
            write_replacing(&folder.join(path), bytes)
                .map_err(|e| format!("Could not write {path}: {e}"))
        })
        .and_then(|()| check(&next))
        .and_then(|()| check_pictures(folder, &next))
        .and_then(|()| write_json(folder, &next))
        .inspect_err(|_| {
            // The set on disk does not name these.
            for (path, _) in &added {
                let _ = fs::remove_file(folder.join(path));
            }
        })?;
    *set = next;
    Ok(names)
}

/// Make a set with no tiles in `sets`, called `name`. Its id is `id`, or that with the next
/// free number.
pub fn create(sets: &Path, id: &str, name: &str) -> Result<(PathBuf, TileSet), String> {
    let fail = |e: std::io::Error| format!("Could not make the tile set's folder: {e}");
    fs::create_dir_all(sets).map_err(fail)?;
    let (mut own_id, mut count) = (id.to_string(), 1);
    let folder = loop {
        let folder = sets.join(&own_id);
        if !is_installed(sets, &own_id) {
            match fs::create_dir(&folder) {
                Ok(()) => break folder,
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
                Err(e) => return Err(fail(e)),
            }
        }
        count += 1;
        own_id = format!("{id}-{count}");
    };
    let set = TileSet::new(&own_id, name);
    write(&folder, &set).inspect_err(|_| {
        let _ = fs::remove_dir_all(&folder);
    })?;
    Ok((folder, set))
}

/// Whether a project's tile is the same as one of a set but for its id and the names
/// of its pictures. Each comes with its set and the folder that is in. A project's
/// tile whose pictures cannot be read is not.
fn same_tile(own: (&Path, &TileSet, &Tile), new: (&Path, &TileSet, &Tile)) -> Result<bool, String> {
    let split = |(_, set, tile): (&Path, &TileSet, &Tile)| {
        let mut tile = tile.clone();
        tile.id.clear();
        let mut paths = vec![
            std::mem::take(&mut tile.heights),
            std::mem::take(&mut tile.picture),
        ];
        // It stays named, so a tile that has one is not the same as one that has none.
        paths.extend(tile.distribution.as_mut().map(std::mem::take));
        for mark in tile.features.iter_mut().flat_map(|f| &mut f.marks) {
            paths.push(set.mark_pictures[&std::mem::take(&mut mark.picture)].clone());
        }
        (tile, paths)
    };
    let ((own_tile, own_paths), (new_tile, new_paths)) = (split(own), split(new));
    if own_tile != new_tile {
        return Ok(false);
    }
    let load = |folder: &Path, path: &str| {
        fs::read(existing(folder, path)?).map_err(|e| format!("Could not read {path}: {e}"))
    };
    for (own_path, new_path) in own_paths.iter().zip(&new_paths) {
        let wanted = load(new.0, new_path)?;
        if load(own.0, own_path).ok() != Some(wanted) {
            return Ok(false);
        }
    }
    Ok(true)
}

/// The folder called `name` in `parent`, made if it is missing. A project can
/// come from someone else, so a link is refused: it could lead anywhere.
fn own_folder(parent: &Path, name: &str) -> Result<PathBuf, String> {
    let folder = parent.join(name);
    if let Err(e) = fs::create_dir(&folder) {
        if !fs::symlink_metadata(&folder).is_ok_and(|m| m.is_dir()) {
            return Err(if e.kind() == std::io::ErrorKind::AlreadyExists {
                format!("{} is not a folder.", folder.display())
            } else {
                format!("Could not make {}: {e}", folder.display())
            });
        }
    }
    Ok(folder)
}

/// The files of the tile called `id`: its heights, its picture and its distribution.
fn file_names(id: &str) -> (String, String, String) {
    // An id has no dot in it, so no tile's picture has the name of another file of a tile.
    (
        format!("{id}.height.png"),
        format!("{id}.png"),
        format!("{id}.distribution.png"),
    )
}

/// Put `tile` in `set`, check the two together and `save` them. `set` is as it
/// was when either fails.
fn with_tile(
    set: &mut TileSet,
    tile: Tile,
    save: impl FnOnce(&TileSet, &Tile) -> Result<(), String>,
) -> Result<(), String> {
    let taken = set
        .pictures()
        .find(|path| tile.pictures().any(|own| path.eq_ignore_ascii_case(own)))
        .map(|path| tile.fail(format_args!("the set uses {path} for something else.")));
    set.tiles.push(tile);
    // The check of the set comes first, because it says when the id is taken.
    check(set)
        .and_then(|()| taken.map_or(Ok(()), Err))
        .and_then(|()| save(set, &set.tiles[set.tiles.len() - 1]))
        .inspect_err(|_| {
            set.tiles.pop();
        })
}

pub(crate) fn write_heights(path: &Path, size: (u32, u32), heights: &[u16]) -> Result<(), String> {
    let grey = png::ColorType::Grayscale;
    write_png(path, size, grey, png::BitDepth::Sixteen, |y, row| {
        let from = y as usize * size.0 as usize;
        // PNG holds a 16-bit sample high byte first.
        for (out, word) in row.as_chunks_mut::<2>().0.iter_mut().zip(&heights[from..]) {
            *out = word.to_be_bytes();
        }
        Ok(())
    })
}

fn write_distribution(path: &Path, picture: &image::RgbaImage) -> Result<(), String> {
    let (colour, depth) = (png::ColorType::Rgba, png::BitDepth::Eight);
    write_png(path, picture.dimensions(), colour, depth, |y, row| {
        row.copy_from_slice(&picture.as_raw()[y as usize * row.len()..][..row.len()]);
        Ok(())
    })
}

fn write_json(folder: &Path, set: &TileSet) -> Result<(), String> {
    let fail = |e: &dyn Display| format!("Could not write {SET_FILE}: {e}");
    let mut text = serde_json::to_string_pretty(set).map_err(|e| fail(&e))?;
    text.push('\n');
    write_replacing(&folder.join(SET_FILE), text.as_bytes()).map_err(|e| fail(&e))
}

/// The set in the text of a `tileset.json`. Each tile is read on its own, so an
/// error can name it.
fn parse(text: &str) -> Result<TileSet, String> {
    let (mut set, tiles) = parse_each(text)?;
    for (at, (id, tile)) in tiles.into_iter().enumerate() {
        let name = match id {
            Some(id) => format!("\"{id}\""),
            None => format!("number {}", at + 1),
        };
        set.tiles
            .push(tile.map_err(|e| format!("Tile {name}: {e}"))?);
    }
    Ok(set)
}

/// A tile as it was read, or what is wrong with it, with its id where it has one.
type Parsed = (Option<String>, Result<Tile, String>);

/// The set in the text of a `tileset.json` without its tiles, and each of those.
fn parse_each(text: &str) -> Result<(TileSet, Vec<Parsed>), String> {
    let mut whole: Map<String, Value> =
        serde_json::from_str(text).map_err(|e| format!("{SET_FILE} is not valid: {e}"))?;
    let Some(Value::Array(tiles)) = whole.remove("tiles") else {
        return Err(format!("{SET_FILE} has no list of tiles."));
    };
    let set = serde_json::from_value(Value::Object(whole))
        .map_err(|e| format!("{SET_FILE} is not valid: {e}"))?;
    let tiles = tiles.into_iter().map(|tile| {
        let id = tile.get("id").and_then(Value::as_str).map(str::to_string);
        (id, serde_json::from_value(tile).map_err(|e| e.to_string()))
    });
    Ok((set, tiles.collect()))
}

/// Check everything about `set` that can be told without its pictures.
fn check(set: &TileSet) -> Result<(), String> {
    check_set(set)?;
    let mut ids = BTreeSet::new();
    for tile in &set.tiles {
        if !ids.insert(tile.id.to_ascii_lowercase()) {
            return Err(tile.fail(SAME_ID));
        }
        check_tile(set, tile).map_err(|e| tile.fail(e))?;
    }
    let used = tile_defs::reached(&set.feature_defs, feature_names(&set.tiles));
    let mut defs = set.feature_defs.keys();
    if let Some(name) = defs.find(|name| !used.contains(&name.to_lowercase())) {
        return Err(format!("No tile uses the set's feature \"{name}\"."));
    }
    // Two such files are one on some computers.
    let mut paths: HashMap<String, &str> = HashMap::new();
    for path in set.pictures() {
        if let Some(other) = paths.insert(path.to_lowercase(), path) {
            if other != path {
                return Err(format!(
                    "The pictures {other} and {path} differ only in letter case."
                ));
            }
        }
    }
    Ok(())
}

const ID_RULE: &str = "must be made of letters, digits and hyphens";
const SAME_ID: &str = "another tile has the same id. Letter case does not count.";

/// The part of [`check`] that is not about its tiles.
fn check_set(set: &TileSet) -> Result<(), String> {
    if set.version == 0 {
        return Err("The tile set's version must be 1 or more.".to_string());
    }
    if !valid_id(&set.id) {
        return Err(format!("The tile set's id \"{}\" {ID_RULE}.", set.id));
    }
    for (name, path) in &set.mark_pictures {
        check_path(path).map_err(|e| format!("Mark picture \"{name}\": {e}"))?;
    }
    tile_defs::check(&set.feature_defs)
}

/// The names of the features on `tiles`.
fn feature_names<'a>(tiles: impl IntoIterator<Item = &'a Tile>) -> impl Iterator<Item = &'a str> {
    let features = tiles.into_iter().flat_map(|tile| &tile.features);
    features.map(|feature| feature.name.as_str())
}

/// Drops the definitions that no feature on `tiles` leads to.
fn keep_reached<'a>(defs: &mut BTreeMap<String, Keys>, tiles: impl IntoIterator<Item = &'a Tile>) {
    let used = tile_defs::reached(defs, feature_names(tiles));
    defs.retain(|name, _| used.contains(&name.to_lowercase()));
}

fn check_size(x: u32, z: u32) -> Result<(), String> {
    if [x, z].iter().any(|&n| n == 0 || !n.is_multiple_of(GRID)) {
        return Err(format!(
            "its size is {x} by {z} elmos, and each side must be a multiple of {GRID}."
        ));
    }
    check_picture_size((x, z))
}

/// The part of [`check`] that is about one tile of `set`.
fn check_tile(set: &TileSet, tile: &Tile) -> Result<(), String> {
    if !valid_id(&tile.id) {
        return Err(format!("its id {ID_RULE}."));
    }
    check_size(tile.size_x, tile.size_z)?;
    let (base, lowest, highest) = (tile.base_height, tile.lowest, tile.highest);
    if ![base + lowest, base + highest, highest - lowest]
        .iter()
        .all(|n| n.is_finite())
    {
        return Err("baseHeight, lowest and highest must be ordinary numbers.".to_string());
    }
    if highest < lowest {
        return Err(format!(
            "its highest, {highest}, is below its lowest, {lowest}."
        ));
    }
    tile.pictures().try_for_each(check_path)?;
    for feature in &tile.features {
        let marks = feature.marks.iter().flat_map(|mark| [mark.x, mark.z]);
        if !marks
            .chain([feature.x, feature.z, feature.rot])
            .all(f64::is_finite)
        {
            return Err(format!(
                "the place of its feature {} must be ordinary numbers.",
                feature.name
            ));
        }
        for mark in &feature.marks {
            if !set.mark_pictures.contains_key(&mark.picture) {
                return Err(format!(
                    "its feature {} uses the mark picture \"{}\", which the set does not have.",
                    feature.name, mark.picture
                ));
            }
        }
    }
    Ok(())
}

/// Whether `coilbox_unzip` takes a file or a folder with this name.
pub(crate) fn is_plain(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('.')
        && name != "__MACOSX"
        && !name.contains(|c: char| c == '\\' || c == ':' || c.is_control())
}

/// Refuse a path that leaves the set's folder, or that a zip of the set would
/// not carry. `coilbox_unzip` skips hidden files and every kind but these.
fn check_path(path: &str) -> Result<(), String> {
    if !path.split('/').all(is_plain) {
        return Err(format!("the path {path:?} must lead to a file in the set."));
    }
    if !path.to_ascii_lowercase().ends_with(".png") {
        return Err(format!("{path} is not a PNG."));
    }
    Ok(())
}

/// The file at `path` in `folder`, when it is there and no link leads out.
fn existing(folder: &Path, path: &str) -> Result<PathBuf, String> {
    if !folder.join(path).is_file() {
        return Err(format!("{path} is missing."));
    }
    // Its message is about a project's folder. The file is there, so a link that
    // leads out is what is left to refuse.
    vent_mark::inside(folder, path).map_err(|_| format!("{path} leads outside its folder."))
}

/// Check that every picture of `set` is in `folder`, and that each has the size
/// and the kind it must have. Nothing is decoded, because a small file can claim
/// to be a huge picture.
fn check_pictures(folder: &Path, set: &TileSet) -> Result<(), String> {
    let mut pixels = 0;
    for (name, path) in &set.mark_pictures {
        let found = header(folder, path).map_err(|e| format!("Mark picture \"{name}\": {e}"))?;
        pixels += u64::from(found.width) * u64::from(found.height);
        if pixels > MAX_PIXELS as u64 {
            return Err(format!(
                "Mark picture \"{name}\" makes the mark pictures too large. Together they can \
                 have {MAX_PIXELS} pixels."
            ));
        }
    }
    for tile in &set.tiles {
        check_tile_pictures(folder, tile).map_err(|e| tile.fail(e))?;
    }
    tile_defs::files(&set.feature_defs, folder).map(|_| ())
}

/// The part of [`check_pictures`] that is about one tile.
fn check_tile_pictures(folder: &Path, tile: &Tile) -> Result<(), String> {
    Part::ALL
        .into_iter()
        .try_for_each(|part| check_tile_picture(folder, tile, part))
}

/// Fine where the tile does not have the picture.
fn check_tile_picture(folder: &Path, tile: &Tile, part: Part) -> Result<(), String> {
    match tile.path(part) {
        Some(path) => tile.check_header(part, path, &header(folder, path)?),
        None => Ok(()),
    }
}

/// What the PNG at `path` in `folder` says it is.
fn header(folder: &Path, path: &str) -> Result<png::Info<'static>, String> {
    let fail = |e: &dyn Display| format!("{path} could not be read: {e}");
    let file = fs::File::open(existing(folder, path)?).map_err(|e| fail(&e))?;
    let mut decoder = png::Decoder::new(BufReader::new(file));
    decoder.read_header_info().cloned().map_err(|e| fail(&e))
}

/// The files that go with the set in `folder`, by their paths in it: the pictures
/// it names, the files of its features and the text files beside its JSON.
fn files(folder: &Path, set: &TileSet) -> Result<BTreeMap<String, PathBuf>, String> {
    let mut out = tile_defs::files(&set.feature_defs, folder)?;
    for path in set.pictures() {
        out.insert(path.to_string(), existing(folder, path)?);
    }
    let fail = |e: std::io::Error| format!("Could not read the tile set's folder: {e}");
    for entry in fs::read_dir(folder).map_err(fail)? {
        let entry = entry.map_err(fail)?;
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        // A link is not a file here, so it is left out.
        if entry.file_type().map_err(fail)?.is_file()
            && name.to_ascii_lowercase().ends_with(".txt")
            && is_plain(&name)
        {
            out.insert(name, entry.path());
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::temp_dir;
    use serde_json::json;

    fn tile(id: &str, size_x: u32, size_z: u32) -> Tile {
        serde_json::from_value(json!({
            "id": id, "name": id, "world": "Test", "sizeX": size_x, "sizeZ": size_z,
            "heights": "", "picture": "", "baseHeight": 2.1, "lowest": -54.3, "highest": 165.7
        }))
        .unwrap()
    }

    /// Heights with every byte different from its neighbour's, so a swap shows.
    fn heights(tile: &Tile) -> Vec<u16> {
        let (w, h) = tile.samples();
        (0..w * h).map(|i| (i * 257 + 3) as u16).collect()
    }

    fn row(y: u32, row: &mut [u8]) -> Result<(), String> {
        for (x, out) in row.iter_mut().enumerate() {
            *out = (x as u32 * 7 + y * 3) as u8;
        }
        Ok(())
    }

    fn add(folder: &Path, set: &mut TileSet, tile: Tile) -> Result<(), String> {
        let heights = heights(&tile);
        add_tile(folder, set, tile, &heights, row)
    }

    /// A set called `demo` in a new folder: a square tile, one that is not and has
    /// a vent with a mark, and a licence.
    fn demo() -> (PathBuf, TileSet) {
        let folder = temp_dir("tile-set");
        let mut set = TileSet::new("demo", "Demo");
        fs::create_dir(folder.join("marks")).unwrap();
        image::RgbaImage::new(4, 4)
            .save(folder.join("marks/vent.png"))
            .unwrap();
        set.mark_pictures
            .insert("vent".to_string(), "marks/vent.png".to_string());
        add(&folder, &mut set, tile("hill", 128, 128)).unwrap();
        let mut coast = tile("coast", 256, 128);
        coast.sea = Some("water".to_string());
        coast.painted_light = true;
        coast.source = "Made for a test".to_string();
        coast.licence = "CC0".to_string();
        coast.features = serde_json::from_value(json!([{
            "name": "GeoVent", "x": 100.1, "z": 20, "rot": 90,
            "marks": [{ "picture": "vent", "x": 1, "z": -2 }]
        }]))
        .unwrap();
        add(&folder, &mut set, coast).unwrap();
        fs::write(folder.join("LICENCE.txt"), "CC0").unwrap();
        (folder, set)
    }

    /// Change the JSON of the set in `folder` without the checks of [`write`].
    fn edit(folder: &Path, change: impl FnOnce(&mut Value)) {
        let path = folder.join(SET_FILE);
        let mut json = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        change(&mut json);
        fs::write(path, json.to_string()).unwrap();
    }

    #[track_caller]
    fn refused(folder: &Path, parts: &[&str]) {
        let error = read(folder).unwrap_err();
        for part in parts {
            assert!(error.contains(part), "{part:?} is not in {error:?}");
        }
    }

    /// Every file under `dir` and what is in it.
    fn contents(dir: &Path) -> BTreeMap<PathBuf, Vec<u8>> {
        fn walk(dir: &Path, root: &Path, out: &mut BTreeMap<PathBuf, Vec<u8>>) {
            for entry in fs::read_dir(dir).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    walk(&path, root, out);
                } else {
                    let name = path.strip_prefix(root).unwrap().to_path_buf();
                    out.insert(name, fs::read(path).unwrap());
                }
            }
        }
        let mut out = BTreeMap::new();
        walk(dir, dir, &mut out);
        out
    }

    fn zip_of(files: &[(&str, &[u8])]) -> PathBuf {
        let path = temp_dir("tile-set-zip").join("set.zip");
        let mut zip = zip::ZipWriter::new(fs::File::create(&path).unwrap());
        for (name, bytes) in files {
            zip.start_file(*name, zip::write::SimpleFileOptions::default())
                .unwrap();
            zip.write_all(bytes).unwrap();
        }
        zip.finish().unwrap();
        path
    }

    #[test]
    fn a_set_written_and_read_back_is_the_same() {
        let (folder, set) = demo();
        assert_eq!(read(&folder).unwrap(), set);
        write(&folder, &set).unwrap();
        assert_eq!(read(&folder).unwrap(), set);
        for tile in &set.tiles {
            let words = image::open(folder.join(&tile.heights)).unwrap();
            assert_eq!(words.into_luma16().into_raw(), heights(tile));
            let picture = image::open(folder.join(&tile.picture)).unwrap().into_rgb8();
            assert_eq!(picture.dimensions(), (tile.size_x, tile.size_z));
            let mut want = vec![0; tile.size_x as usize * 3];
            for (y, got) in picture.into_raw().chunks_exact(want.len()).enumerate() {
                row(y as u32, &mut want).unwrap();
                assert_eq!(got, want);
            }
        }
    }

    #[test]
    fn a_set_exported_and_installed_is_the_same() {
        let (folder, set) = demo();
        let zip = temp_dir("tile-set-zip").join("demo.zip");
        export(&folder, &zip).unwrap();
        for source in [&zip, &folder] {
            let sets = temp_dir("tile-sets");
            let done = Installed::Done("demo".to_string());
            assert_eq!(install(source, &sets, false).unwrap(), done);
            assert_eq!(read(&sets.join("demo")).unwrap(), set);
            assert_eq!(contents(&sets.join("demo")), contents(&folder));
            // Nothing else is left behind.
            assert_eq!(fs::read_dir(&sets).unwrap().count(), 1);
        }
    }

    #[test]
    fn an_export_too_large_to_install_is_refused() {
        let (folder, _) = demo();
        let dest = temp_dir("tile-set-zip").join("demo.zip");
        fs::write(&dest, "old").unwrap();
        for limits in [
            Limits {
                max_entries: 6,
                ..Limits::DEFAULT
            },
            Limits {
                max_bytes: 100,
                ..Limits::DEFAULT
            },
        ] {
            assert!(export_within(&folder, &dest, limits).is_err());
        }
        assert_eq!(contents(dest.parent().unwrap()).len(), 1);
        assert_eq!(fs::read(&dest).unwrap(), b"old");
        let seven = Limits {
            max_entries: 7,
            ..Limits::DEFAULT
        };
        export_within(&folder, &dest, seven).unwrap();
    }

    #[test]
    fn a_missing_picture_is_refused_by_name() {
        for name in ["coast.png", "coast.height.png"] {
            let (folder, _) = demo();
            fs::remove_file(folder.join(name)).unwrap();
            refused(&folder, &["\"coast\"", name, "missing"]);
        }
        let (folder, _) = demo();
        fs::remove_file(folder.join("marks/vent.png")).unwrap();
        refused(&folder, &["\"vent\"", "marks/vent.png", "missing"]);
    }

    #[test]
    fn a_picture_of_the_wrong_size_or_kind_is_refused_by_name() {
        use image::{DynamicImage, ImageBuffer};
        for (name, picture, why) in [
            (
                "hill.png",
                DynamicImage::new_rgb8(127, 128),
                "127 by 128 pixels, and it must be 128 by 128",
            ),
            (
                "hill.height.png",
                DynamicImage::new_luma16(16, 17),
                "16 by 17 pixels, and it must be 17 by 17",
            ),
            (
                "hill.height.png",
                DynamicImage::new_luma8(17, 17),
                "16-bit grey",
            ),
            (
                "hill.png",
                DynamicImage::ImageRgba8(ImageBuffer::new(128, 128)),
                "8-bit RGB",
            ),
        ] {
            let (folder, _) = demo();
            picture.save(folder.join(name)).unwrap();
            refused(&folder, &["\"hill\"", name, why]);
        }
        let (folder, _) = demo();
        fs::write(folder.join("hill.png"), "not a picture").unwrap();
        refused(&folder, &["\"hill\"", "hill.png"]);
    }

    /// The settings that #6592 adds are such a field.
    #[test]
    fn unknown_fields_and_values_survive_a_save() {
        let (folder, _) = demo();
        let settings = json!({ "sun": [0.5, 1], "water": { "damage": 3 } });
        edit(&folder, |set| {
            set["version"] = json!(2);
            set["settings"] = settings.clone();
            set["tiles"][1]["sea"] = json!("honey");
            set["tiles"][1]["edges"] = json!([1, null, "a"]);
            set["tiles"][1]["features"][0]["team"] = json!(4);
            set["tiles"][1]["features"][0]["marks"][0]["turn"] = json!(5);
        });
        let before: Value =
            serde_json::from_slice(&fs::read(folder.join(SET_FILE)).unwrap()).unwrap();
        let mut set = read(&folder).unwrap();
        write(&folder, &set).unwrap();
        let after: Value =
            serde_json::from_slice(&fs::read(folder.join(SET_FILE)).unwrap()).unwrap();
        assert_eq!(before, after);

        add(&folder, &mut set, tile("third", 128, 128)).unwrap();
        let project = temp_dir("tile-project");
        let copied = copy_to_project(&folder, "coast", &project).unwrap();
        let own = read(&copied.folder).unwrap();
        assert_eq!((own.version, &own.rest["settings"]), (2, &settings));
        assert_eq!(own.tiles[0].rest, set.tiles[1].rest);
    }

    /// The project can have a copy from before its set had settings.
    #[test]
    fn a_projects_copy_gains_the_settings_it_lacks_and_keeps_its_own() {
        let project = temp_dir("tile-project");
        let (folder, _) = demo();
        let own = || read(&project.join(".tiles/demo")).unwrap();
        let give = |planet: &str| {
            edit(&folder, |set| {
                set["version"] = json!(2);
                set["settings"] = json!({ "planet": planet });
            });
        };
        copy_to_project(&folder, "coast", &project).unwrap();
        let before = own();
        assert!(before.rest.is_empty());

        give("lava");
        let copied = copy_to_project(&folder, "coast", &project).unwrap();
        assert_eq!(copied.id, "coast");
        let after = own();
        assert_eq!(after.rest["settings"], json!({ "planet": "lava" }));
        assert_eq!((after.version, &after.tiles), (2, &before.tiles));

        give("mars");
        for tile in ["coast", "hill"] {
            copy_to_project(&folder, tile, &project).unwrap();
            assert_eq!(own().rest, after.rest, "{tile}");
        }
    }

    #[test]
    fn a_zip_whose_paths_lead_outside_is_refused() {
        let root = temp_dir("tile-sets");
        let sets = root.join("sets");
        let zip = zip_of(&[(SET_FILE, b"{}"), ("../escape.png", b"x")]);
        assert!(install(&zip, &sets, false).unwrap_err().contains("outside"));
        assert!(contents(&root).is_empty());
    }

    #[test]
    fn a_path_that_leaves_the_folder_is_refused() {
        let outside = temp_dir("tile-outside");
        image::RgbImage::new(128, 128)
            .save(outside.join("x.png"))
            .unwrap();
        let absolute = outside.join("x.png").to_string_lossy().into_owned();
        for path in ["../x.png", &absolute, "a\\x.png", ".x.png", "a//x.png", ""] {
            for field in ["picture", "heights"] {
                let (folder, _) = demo();
                edit(&folder, |set| set["tiles"][0][field] = json!(path));
                refused(&folder, &["\"hill\"", "must lead to a file in the set"]);
                let sets = temp_dir("tile-sets");
                assert!(install(&folder, &sets, false).is_err());
                assert!(contents(&sets).is_empty());
            }
            let (folder, _) = demo();
            edit(&folder, |set| set["markPictures"]["vent"] = json!(path));
            refused(&folder, &["\"vent\"", "must lead to a file in the set"]);
        }
        let (folder, _) = demo();
        edit(&folder, |set| {
            set["tiles"][0]["picture"] = json!("LICENCE.txt")
        });
        refused(&folder, &["\"hill\"", "not a PNG"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_that_leaves_the_folder_is_refused() {
        use std::os::unix::fs::symlink;
        let (other, _) = demo();
        let (folder, _) = demo();
        fs::remove_file(folder.join("hill.png")).unwrap();
        symlink(other.join("hill.png"), folder.join("hill.png")).unwrap();
        refused(&folder, &["\"hill\"", "hill.png", "outside"]);

        let (folder, _) = demo();
        fs::remove_file(folder.join(SET_FILE)).unwrap();
        symlink(other.join(SET_FILE), folder.join(SET_FILE)).unwrap();
        refused(&folder, &["outside"]);

        // A linked text file is left behind rather than followed.
        let (folder, _) = demo();
        symlink(other.join("LICENCE.txt"), folder.join("secret.txt")).unwrap();
        let sets = temp_dir("tile-sets");
        install(&folder, &sets, false).unwrap();
        assert!(!sets.join("demo/secret.txt").exists());
    }

    #[cfg(unix)]
    #[test]
    fn a_project_whose_tiles_folder_is_a_link_is_refused() {
        let (folder, _) = demo();
        for linked in [".tiles", ".tiles/demo", ".tiles/demo/marks"] {
            let (project, outside) = (temp_dir("tile-project"), temp_dir("tile-outside"));
            let link = project.join(linked);
            fs::create_dir_all(link.parent().unwrap()).unwrap();
            std::os::unix::fs::symlink(&outside, &link).unwrap();
            let error = copy_to_project(&folder, "coast", &project).unwrap_err();
            assert!(error.contains("is not a folder"), "{error}");
            assert!(contents(&outside).is_empty());
        }

        // The project's own folder is a `maps/` that came with a map.
        let (root, outside) = (temp_dir("tile-project"), temp_dir("tile-outside"));
        std::os::unix::fs::symlink(&outside, root.join("maps")).unwrap();
        let error = copy_to_project(&folder, "coast", &root.join("maps")).unwrap_err();
        assert!(error.contains("is a link"), "{error}");
        assert!(contents(&outside).is_empty());
    }

    #[test]
    fn a_size_that_cannot_be_is_refused_before_the_picture_is_opened() {
        for (size, why) in [
            (0, "multiple of 128"),
            (100, "multiple of 128"),
            (32_768, "too large"),
            (u32::MAX - 127, "too large"),
        ] {
            let (folder, _) = demo();
            fs::remove_file(folder.join("hill.png")).unwrap();
            edit(&folder, |set| {
                set["tiles"][0]["sizeX"] = json!(size);
                set["tiles"][0]["sizeZ"] = json!(size);
            });
            refused(&folder, &["\"hill\"", why]);
        }
    }

    #[test]
    fn a_mark_picture_that_claims_to_be_huge_is_refused() {
        let (folder, _) = demo();
        let path = folder.join("marks/vent.png");
        let mut encoder = png::Encoder::new(fs::File::create(path).unwrap(), 65_536, 65_536);
        encoder.set_color(png::ColorType::Rgba);
        // Only the header is written.
        drop(encoder.write_header().unwrap());
        refused(&folder, &["\"vent\"", "too large"]);
    }

    #[test]
    fn fields_that_cannot_be_are_refused() {
        type Change = fn(&mut Value);
        let cases: [(Change, &str); 11] = [
            (|set| set["version"] = json!(0), "version"),
            (|set| set["id"] = json!("../demo"), "id"),
            (|set| set["tiles"] = json!({}), "no list of tiles"),
            (|set| set["tiles"][1]["id"] = json!("HILL"), "\"HILL\""),
            (|set| set["tiles"][1]["id"] = json!("a/b"), "\"a/b\""),
            (|set| set["tiles"][1]["world"] = json!(3), "\"coast\""),
            (|set| set["tiles"][1]["id"] = json!(3), "number 2"),
            (
                |set| set["tiles"][1]["highest"] = json!(-60),
                "below its lowest",
            ),
            (
                |set| {
                    set["tiles"][1]["lowest"] = json!(-1e308);
                    set["tiles"][1]["highest"] = json!(1e308);
                },
                "ordinary numbers",
            ),
            (
                |set| set["tiles"][1]["features"][0]["marks"][0]["picture"] = json!("x"),
                "mark picture \"x\"",
            ),
            (
                |set| set["tiles"][1]["picture"] = json!("HILL.png"),
                "only in letter case",
            ),
        ];
        for (change, why) in cases {
            let (folder, _) = demo();
            edit(&folder, change);
            refused(&folder, &[why]);
        }
        let (folder, mut set) = demo();
        set.tiles[1].features[0].x = f64::NAN;
        assert!(write(&folder, &set).unwrap_err().contains("GeoVent"));
        read(&folder).unwrap();
    }

    #[test]
    fn the_base_is_the_most_common_edge_height_above_the_water() {
        // More of the edge is seabed than land.
        assert_eq!(most_common_edge(&[0, 0, 0, 86, 86, 90], 84), Some(86));
        // A height at the water is not above it.
        assert_eq!(most_common_edge(&[84, 84, 84, 90], 84), Some(90));
        // All under water.
        assert_eq!(most_common_edge(&[0, 40, 40], 84), Some(40));
        assert_eq!(most_common_edge(&[90, 86, 90, 86], 84), Some(86));
        assert_eq!(most_common_edge(&[], 84), None);
    }

    #[test]
    fn a_flat_tile_is_accepted() {
        let (folder, mut set) = demo();
        let mut flat = tile("flat", 128, 128);
        (flat.lowest, flat.highest) = (0.0, 0.0);
        add_tile(&folder, &mut set, flat, &[0; 17 * 17], row).unwrap();
        assert_eq!(read(&folder).unwrap(), set);
    }

    #[test]
    fn a_broken_set_is_listed_with_the_reason() {
        let sets = temp_dir("tile-sets");
        let (folder, set) = demo();
        install(&folder, &sets, false).unwrap();
        fs::create_dir(sets.join("broken")).unwrap();
        fs::create_dir(sets.join(".hidden")).unwrap();
        let missing = sets.join("nowhere");
        let found = list(&sets, &[missing]);
        assert_eq!(found.len(), 2);
        assert_eq!(found[0].folder, sets.join("broken"));
        assert!(found[0].set.as_ref().unwrap_err().contains(SET_FILE));
        assert_eq!(found[1].set.as_ref(), Ok(&set));
        assert!(!found[1].bundled);
    }

    #[test]
    fn a_set_is_replaced_only_when_asked() {
        let sets = temp_dir("tile-sets");
        let (folder, mut set) = demo();
        install(&folder, &sets, false).unwrap();
        let old = contents(&sets);

        set.name = "Newer".to_string();
        write(&folder, &set).unwrap();
        let exists = Installed::Exists("demo".to_string());
        assert_eq!(install(&folder, &sets, false).unwrap(), exists);
        assert_eq!(contents(&sets), old);

        // The JSON of a good set with none of its pictures.
        let json = fs::read(folder.join(SET_FILE)).unwrap();
        assert!(install(&zip_of(&[(SET_FILE, &json)]), &sets, true).is_err());
        assert_eq!(contents(&sets), old);

        install(&folder, &sets, true).unwrap();
        assert_eq!(read(&sets.join("demo")).unwrap(), set);
        assert_eq!(fs::read_dir(&sets).unwrap().count(), 1);
    }

    #[test]
    fn a_set_is_removed_by_its_id_alone() {
        let (folder, _) = demo();
        let sets = temp_dir("tile-remove");
        install(&folder, &sets, false).unwrap();
        fs::create_dir(sets.join(".demo.old")).unwrap();
        for id in ["..", "", "a/b", ".demo.old"] {
            assert!(remove(&sets, id).unwrap_err().contains("is not the id"));
        }
        assert!(is_installed(&sets, "demo"));
        remove(&sets, "demo").unwrap();
        assert!(!is_installed(&sets, "demo"));
        remove(&sets, "demo").unwrap();
    }

    #[test]
    fn a_projects_tiles_are_listed_with_what_is_wrong() {
        let (folder, set) = demo();
        let project = temp_dir("tile-own");
        assert!(list_own(&project).unwrap().is_empty());
        for tile in &set.tiles {
            copy_to_project(&folder, &tile.id, &project).unwrap();
        }
        let bad = &set.tiles[0];
        let own = project.join(PROJECT_FOLDER).join("demo");
        fs::remove_file(own.join(file_names(&bad.id).1)).unwrap();
        fs::create_dir(project.join(PROJECT_FOLDER).join("empty")).unwrap();

        let listed = list_own(&project).unwrap();
        assert_eq!(listed.len(), 2);
        assert_eq!(
            (listed[0].0.as_str(), listed[1].0.as_str()),
            ("demo", "empty")
        );
        assert!(listed[1].1.is_err());
        let own = listed[0].1.as_ref().unwrap();
        assert_eq!(own.set.tiles.len(), set.tiles.len() - 1);
        let damaged = &own.damaged[&bad.id];
        assert_eq!(damaged.size, Some((bad.size_x, bad.size_z)));
        assert!(damaged.why.contains(".png"), "{}", damaged.why);
        assert_eq!(damaged.name.as_ref(), Some(&bad.name));
        assert_eq!((damaged.part, damaged.missing), (Some(Part::Picture), true));

        fs::write(project.join(".tiles/demo").join(file_names(&bad.id).0), "x").unwrap();
        let own = read_own(&project, "demo").unwrap();
        let damaged = &own.damaged[&bad.id];
        assert_eq!(
            (damaged.part, damaged.missing),
            (Some(Part::Heights), false)
        );
    }

    #[test]
    fn a_set_left_aside_by_a_stopped_install_comes_back() {
        let sets = temp_dir("tile-sets");
        let (folder, _) = demo();
        install(&folder, &sets, false).unwrap();
        let old = contents(&sets);
        fs::rename(sets.join("demo"), sets.join(".demo.old")).unwrap();
        let exists = Installed::Exists("demo".to_string());
        assert_eq!(install(&folder, &sets, false).unwrap(), exists);
        assert_eq!(contents(&sets), old);

        fs::rename(sets.join("demo"), sets.join(".demo.old")).unwrap();
        let found = list(&sets, &[]);
        assert_eq!(found.len(), 1);
        assert!(found[0].set.is_ok());
        assert_eq!(contents(&sets), old);
    }

    /// A folder of bundled sets with `demo` in it, and that set.
    fn bundle() -> (PathBuf, TileSet) {
        let (folder, set) = demo();
        let bundled = temp_dir("tile-bundled");
        fs::rename(folder, bundled.join("demo")).unwrap();
        (bundled, set)
    }

    #[test]
    fn a_bundled_set_is_found_in_the_first_folder_that_has_it() {
        let (own, set) = bundle();
        let resources = temp_dir("tile-resources");
        let mut folders: Vec<_> = bundled_in(&resources).collect();
        // What a debug build has: its resources hold no more than a text about them.
        fs::create_dir(resources.join("tilesets")).unwrap();
        fs::write(resources.join("tilesets/README.md"), "None yet").unwrap();
        folders.push(own.clone());
        let sets = temp_dir("tile-sets");
        assert_eq!(find(&sets, &folders, "demo").unwrap(), own.join("demo"));

        for (name, dir) in [("tilesets", 1), (".coilbox/resources/tilesets", 0)] {
            let folder = resources.join(name).join("demo");
            fs::create_dir_all(&folder).unwrap();
            for (file, bytes) in contents(&own.join("demo")) {
                fs::create_dir_all(folder.join(&file).parent().unwrap()).unwrap();
                fs::write(folder.join(file), bytes).unwrap();
            }
            assert_eq!(folder, folders[dir].join("demo"));
            assert_eq!(find(&sets, &folders, "demo").unwrap(), folder);
            let found = list(&sets, &folders);
            assert_eq!(found.len(), 1);
            assert_eq!(found[0].folder, folder);
            assert_eq!(found[0].set.as_ref(), Ok(&set));
        }
    }

    #[test]
    fn a_bundled_set_needs_nothing_installed() {
        let (bundled, set) = bundle();
        let empty = temp_dir("tile-sets");
        for sets in [&empty, &empty.join("missing")] {
            let found = list(sets, std::slice::from_ref(&bundled));
            assert_eq!(found.len(), 1);
            assert!(found[0].bundled);
            assert_eq!(found[0].set.as_ref(), Ok(&set));

            let from = find(sets, std::slice::from_ref(&bundled), "demo").unwrap();
            assert_eq!(from, bundled.join("demo"));
            let project = temp_dir("tile-project");
            let copied = copy_to_project(&from, "hill", &project).unwrap();
            assert!(read(&copied.folder).unwrap().tile("hill").is_some());
            let own = read_tile(from, "hill").unwrap();
            let cache = temp_dir("tile-cache");
            crate::tile_view::view(&own, own.tile("hill").unwrap(), 8, &cache).unwrap();
            crate::tile_edges::edges(&own, own.tile("hill").unwrap(), &cache).unwrap();
            let zip = temp_dir("tile-zip").join("demo.zip");
            export(&own.folder, &zip).unwrap();
            assert!(install(&zip, &temp_dir("tile-sets"), false).is_ok());
        }
        assert!(find(&empty, std::slice::from_ref(&bundled), "../demo").is_err());
        assert_eq!(
            find(&empty, std::slice::from_ref(&bundled), "other").unwrap(),
            empty.join("other")
        );
    }

    #[test]
    fn an_installed_set_hides_the_bundled_one_until_it_is_removed() {
        let (bundled, set) = bundle();
        let sets = temp_dir("tile-sets");
        let mut newer = set.clone();
        newer.name = "Newer".to_string();
        let (folder, _) = demo();
        write(&folder, &newer).unwrap();
        // The bundled set is no reason to ask about replacing one.
        let done = Installed::Done("demo".to_string());
        assert_eq!(install(&folder, &sets, false).unwrap(), done);

        let check = || {
            let from = find(&sets, std::slice::from_ref(&bundled), "demo").unwrap();
            assert_eq!(from, sets.join("demo"));
            let found = list(&sets, std::slice::from_ref(&bundled));
            assert_eq!(found.len(), 1);
            assert!(!found[0].bundled);
            found.into_iter().next().unwrap().set
        };
        assert_eq!(check(), Ok(newer));
        // Also when an install that stopped left it aside, or when it is broken.
        fs::rename(sets.join("demo"), sets.join(".demo.old")).unwrap();
        assert!(check().is_ok());
        fs::remove_file(sets.join("demo").join(SET_FILE)).unwrap();
        assert!(check().is_err());

        remove(&sets, "demo").unwrap();
        let found = list(&sets, std::slice::from_ref(&bundled));
        assert_eq!(found.len(), 1);
        assert!(found[0].bundled);
        assert_eq!(found[0].set.as_ref(), Ok(&set));
        let from = find(&sets, std::slice::from_ref(&bundled), "demo").unwrap();
        assert_eq!(from, bundled.join("demo"));
        // Removing it again leaves the bundled one.
        remove(&sets, "demo").unwrap();
        assert!(read(&bundled.join("demo")).is_ok());
    }

    #[test]
    fn a_bundled_set_has_one_place_in_the_cache_for_each_version() {
        let (bundled, _) = bundle();
        let key = |folder: PathBuf, version: Option<&str>| {
            let own = read_tile(folder, "hill").unwrap();
            let own = match version {
                Some(version) => own.bundled_with(version),
                None => own,
            };
            let path = own.tile("hill").unwrap().picture.clone();
            own.cache_key(&path, 8).unwrap()
        };
        let before = bundled.join("demo");
        let (old, own) = (
            key(before.clone(), Some("1.0.0")),
            key(before.clone(), None),
        );
        assert_ne!(old, key(before.clone(), Some("1.0.1")));
        // Moved with the times of its files, as an AppImage is at each start.
        let after = temp_dir("tile-mounted").join("demo");
        fs::rename(before, &after).unwrap();
        assert_eq!(key(after.clone(), Some("1.0.0")), old);
        assert_ne!(key(after, None), own);
    }

    #[cfg(unix)]
    #[test]
    fn a_bundled_set_is_never_written_to() {
        use std::os::unix::fs::PermissionsExt;

        /// Sets the mode of everything under `path`: folders to `folder`, files to `file`.
        fn lock(path: &Path, folder: u32, file: u32) {
            let to = |mode| fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
            if !path.is_dir() {
                return to(file);
            }
            to(0o755);
            for entry in fs::read_dir(path).unwrap() {
                lock(&entry.unwrap().path(), folder, file);
            }
            to(folder);
        }

        let (bundled, _) = bundle();
        // What `list` would tidy away in the user's folder.
        fs::create_dir(bundled.join(".making")).unwrap();
        fs::create_dir(bundled.join(".other.old")).unwrap();
        let names = || {
            let names = fs::read_dir(&bundled).unwrap();
            let mut names: Vec<_> = names.map(|entry| entry.unwrap().file_name()).collect();
            names.sort();
            names
        };
        let before = (names(), contents(&bundled));
        // Writable first, because a write to a locked folder can fail without a word.
        for (folder, file) in [(0o755, 0o644), (0o555, 0o444)] {
            lock(&bundled, folder, file);
            let sets = temp_dir("tile-sets");
            let project = temp_dir("tile-project");
            let found = list(&sets, std::slice::from_ref(&bundled));
            assert_eq!(found.len(), 1);
            let from = find(&sets, std::slice::from_ref(&bundled), "demo").unwrap();
            for tile in ["hill", "coast"] {
                let copied = copy_to_project(&from, tile, &project).unwrap();
                // The project's own copy can be changed and deleted.
                for name in contents(&copied.folder).into_keys() {
                    let file = fs::metadata(copied.folder.join(name)).unwrap();
                    assert!(!file.permissions().readonly());
                }
            }
            remove(&sets, "demo").unwrap();
            let after = (names(), contents(&bundled));
            lock(&bundled, 0o755, 0o644);
            assert_eq!(before, after);
        }
    }

    #[test]
    fn a_projects_copy_of_a_tile_does_not_change() {
        let project = temp_dir("tile-project");
        let (folder, mut set) = demo();
        let copied = |id: &str| Copied {
            folder: project.join(".tiles/demo"),
            id: id.to_string(),
        };
        let copy = |id: &str| copy_to_project(&folder, id, &project);
        assert_eq!(copy("coast").unwrap(), copied("coast"));
        assert_eq!(copy("coast").unwrap(), copied("coast"));
        let own_folder = project.join(".tiles/demo");
        let own = read(&own_folder).unwrap();
        assert_eq!(own.tiles.len(), 1);
        assert_eq!(own.tiles[0], set.tiles[1]);
        for name in ["coast.png", "coast.height.png"] {
            let bytes = |dir: &Path| fs::read(dir.join(name)).unwrap();
            assert_eq!(bytes(&own_folder), bytes(&folder));
        }

        // The set is made again with another tile and another mark picture.
        let before = own.tiles[0].clone();
        set.tiles[1].base_height = 40.0;
        set.tiles[0].features = set.tiles[1].features.clone();
        image::RgbaImage::new(8, 8)
            .save(folder.join("marks/vent.png"))
            .unwrap();
        write(&folder, &set).unwrap();
        // Both are kept, and the new one is copied once.
        assert_eq!(copy("coast").unwrap(), copied("coast-2"));
        assert_eq!(copy("coast").unwrap(), copied("coast-2"));
        let own = read(&own_folder).unwrap();
        assert_eq!((own.tiles.len(), own.tile("coast")), (2, Some(&before)));
        assert_eq!(own.tile("coast-2").unwrap().base_height, 40.0);

        assert_eq!(copy("hill").unwrap(), copied("hill"));
        let own = read(&own_folder).unwrap();
        let size = |id: &str| {
            let mark = &own.tile(id).unwrap().features[0].marks[0].picture;
            image::image_dimensions(own_folder.join(&own.mark_pictures[mark])).unwrap()
        };
        assert_eq!((size("coast"), size("hill")), ((4, 4), (8, 8)));
        assert_eq!(size("coast-2"), (8, 8));
        assert!(copy("valley").is_err());
    }

    /// Another set with the same id, whose tile differs only in a picture.
    #[test]
    fn a_tile_with_another_picture_is_kept_beside_the_first() {
        let project = temp_dir("tile-project");
        let (folder, _) = demo();
        copy_to_project(&folder, "coast", &project).unwrap();
        for (name, other, id) in [
            (
                "coast.png",
                image::DynamicImage::new_rgb8(256, 128),
                "coast-2",
            ),
            (
                "marks/vent.png",
                image::DynamicImage::new_rgba8(5, 5),
                "coast-3",
            ),
        ] {
            let (folder, _) = demo();
            other.save(folder.join(name)).unwrap();
            for _ in 0..2 {
                let copied = copy_to_project(&folder, "coast", &project).unwrap();
                assert_eq!(copied.id, id);
            }
            let own = |file: &str| fs::read(project.join(".tiles/demo").join(file)).unwrap();
            assert_eq!(
                own(&format!("{id}.png")),
                fs::read(folder.join("coast.png")).unwrap()
            );
        }
        assert_eq!(read(&project.join(".tiles/demo")).unwrap().tiles.len(), 3);
    }

    #[test]
    fn a_tile_can_be_placed_again_when_the_projects_copy_is_damaged() {
        for damage in [
            (|path: &Path| fs::remove_file(path).unwrap()) as fn(&Path),
            |path| fs::write(path, "not a picture").unwrap(),
        ] {
            let project = temp_dir("tile-project");
            let (folder, _) = demo();
            let copied = copy_to_project(&folder, "coast", &project).unwrap();
            damage(&copied.folder.join("coast.png"));
            for (id, want) in [("coast", "coast-2"), ("coast", "coast-2"), ("hill", "hill")] {
                assert_eq!(copy_to_project(&folder, id, &project).unwrap().id, want);
            }
        }
    }

    #[test]
    fn tiles_copied_at_once_are_all_kept() {
        let project = temp_dir("tile-project");
        let folder = temp_dir("tile-set");
        let mut set = TileSet::new("demo", "Demo");
        let ids: Vec<String> = (0..12).map(|n| format!("tile-{n}")).collect();
        for id in &ids {
            add(&folder, &mut set, tile(id, 128, 128)).unwrap();
        }
        std::thread::scope(|scope| {
            for id in &ids {
                scope.spawn(|| copy_to_project(&folder, id, &project).unwrap());
            }
        });
        let own = read(&project.join(".tiles/demo")).unwrap();
        assert_eq!(own.tiles.len(), ids.len());
    }

    #[test]
    fn a_tile_is_not_added_to_a_set_that_has_changed() {
        let (folder, mut set) = demo();
        let mut stale = set.clone();
        add(&folder, &mut set, tile("third", 128, 128)).unwrap();
        let files = contents(&folder);
        let mut other_id = set.clone();
        other_id.id = "other".to_string();
        for other in [&mut stale, &mut TileSet::new("demo", "Demo"), &mut other_id] {
            let was = other.clone();
            let error = add(&folder, other, tile("fourth", 128, 128)).unwrap_err();
            assert!(error.contains("has changed"), "{error}");
            assert_eq!(*other, was);
            assert_eq!(contents(&folder), files);
        }
        // Nor to one whose folder is gone.
        assert!(add(&temp_dir("tile-set"), &mut set, tile("fourth", 128, 128)).is_err());
        add(&folder, &mut set, tile("fourth", 128, 128)).unwrap();
        assert_eq!(read(&folder).unwrap(), set);
    }

    #[test]
    fn a_text_file_no_zip_can_hold_is_left_out() {
        let (folder, _) = demo();
        let zip = temp_dir("tile-set-zip").join("demo.zip");
        #[cfg(unix)]
        for name in ["a:b.txt", "a\\b.txt"] {
            fs::write(folder.join(name), "x").unwrap();
        }
        export(&folder, &zip).unwrap();
        let sets = temp_dir("tile-sets");
        install(&zip, &sets, false).unwrap();
        assert!(sets.join("demo/LICENCE.txt").exists());
        assert!(!["", "a:b.txt", "a\\b.txt"]
            .iter()
            .any(|name| is_plain(name)));
    }

    #[test]
    fn mark_pictures_that_are_huge_together_are_refused() {
        let (folder, _) = demo();
        for name in ["a", "b"] {
            let path = folder.join(format!("marks/{name}.png"));
            // Each is more than half of what all of them can have.
            let mut encoder = png::Encoder::new(fs::File::create(path).unwrap(), 8192, 4097);
            encoder.set_color(png::ColorType::Rgba);
            drop(encoder.write_header().unwrap());
        }
        edit(&folder, |set| {
            set["markPictures"]["a"] = json!("marks/a.png")
        });
        read(&folder).unwrap();
        edit(&folder, |set| {
            set["markPictures"]["b"] = json!("marks/b.png")
        });
        refused(&folder, &["too large"]);
    }

    #[test]
    fn a_tile_that_cannot_be_added_leaves_the_set_as_it_was() {
        let (folder, mut set) = demo();
        let (was, files) = (set.clone(), contents(&folder));
        let new = tile("new", 128, 128);
        let words = heights(&new);
        let stop = |y, row: &mut [u8]| match y {
            50 => Err("stopped".to_string()),
            _ => self::row(y, row),
        };
        let error = add_tile(&folder, &mut set, new.clone(), &words, stop).unwrap_err();
        assert!(error.contains("\"new\"") && error.contains("stopped"));
        let short = add_tile(&folder, &mut set, new, &words[1..], row).unwrap_err();
        assert!(short.contains("288 heights"), "{short}");
        let taken = add(&folder, &mut set, tile("HILL", 128, 128)).unwrap_err();
        assert!(taken.contains("same id"), "{taken}");
        assert_eq!(set, was);
        assert_eq!(contents(&folder), files);

        // Another tile uses the file this one would be written to.
        fs::rename(folder.join("hill.png"), folder.join("new.png")).unwrap();
        set.tiles[0].picture = "new.png".to_string();
        write(&folder, &set).unwrap();
        let error = add(&folder, &mut set, tile("new", 128, 128)).unwrap_err();
        assert!(error.contains("something else"), "{error}");
        assert_eq!(read(&folder).unwrap(), set);
    }

    /// [`demo`] with one more tile, `beach`, that has a distribution.
    fn demo_with_beach() -> (PathBuf, TileSet) {
        let (folder, mut set) = demo();
        let beach = tile("beach", 256, 128);
        let words = heights(&beach);
        let picture = distribution();
        let own = Bundle::default();
        add_tile_with(&folder, &mut set, beach, &own, &words, Some(&picture), row).unwrap();
        (folder, set)
    }

    /// One for a tile of 256 by 128. Some of its pixels are see-through, and keep their colours.
    fn distribution() -> image::RgbaImage {
        image::RgbaImage::from_fn(32, 16, |x, y| {
            let shore = (x * 8) as u8;
            image::Rgba([y as u8, 0, 255 - shore - y as u8 % 8, shore])
        })
    }

    #[test]
    fn a_distribution_is_in_the_set_its_zip_and_the_projects_one_copy() {
        const FILE: &str = "beach.distribution.png";
        let (folder, set) = demo_with_beach();
        assert_eq!(set.tiles[2].distribution.as_deref(), Some(FILE));
        assert_eq!(read(&folder).unwrap(), set);
        let written = image::open(folder.join(FILE)).unwrap();
        assert_eq!(written.into_rgba8(), distribution());

        let zip = temp_dir("tile-set-zip").join("demo.zip");
        export(&folder, &zip).unwrap();
        let sets = temp_dir("tile-sets");
        install(&zip, &sets, false).unwrap();
        assert_eq!(contents(&sets.join("demo")), contents(&folder));

        let project = temp_dir("tile-project");
        for _ in 0..2 {
            let copied = copy_to_project(&sets.join("demo"), "beach", &project).unwrap();
            assert_eq!(copied.id, "beach");
        }
        let own = project.join(".tiles/demo");
        let copies = read(&own).unwrap();
        assert_eq!(copies.tiles, set.tiles[2..]);
        let bytes = |folder: &Path| fs::read(folder.join(FILE)).unwrap();
        assert_eq!(bytes(&own), bytes(&folder));
        assert!(!own.join(MARKS_FOLDER).exists());
    }

    #[test]
    fn a_tile_with_another_distribution_is_kept_beside_the_first() {
        let project = temp_dir("tile-project");
        let (folder, _) = demo_with_beach();
        copy_to_project(&folder, "beach", &project).unwrap();
        image::RgbaImage::new(32, 16)
            .save(folder.join("beach.distribution.png"))
            .unwrap();
        let copy = || copy_to_project(&folder, "beach", &project).unwrap().id;
        assert_eq!([copy(), copy()], ["beach-2", "beach-2"]);
        edit(&folder, |set| {
            set["tiles"][2]
                .as_object_mut()
                .unwrap()
                .remove("distribution");
        });
        assert_eq!([copy(), copy()], ["beach-3", "beach-3"]);
        let own = read(&project.join(".tiles/demo")).unwrap();
        let names = own.tiles.iter().map(|tile| tile.distribution.as_deref());
        let wanted = [
            Some("beach.distribution.png"),
            Some("beach-2.distribution.png"),
            None,
        ];
        assert!(names.eq(wanted));
    }

    #[test]
    fn a_distribution_that_is_wrong_is_refused_with_its_tiles_name() {
        use image::DynamicImage;
        const FILE: &str = "beach.distribution.png";
        let interlaced = |path: &Path| {
            // The kind of interlacing is the last byte of the header, before its checksum.
            let mut bytes = fs::read(path).unwrap();
            bytes[28] = 1;
            let sum = crc32(&bytes[12..29]);
            bytes[29..33].copy_from_slice(&sum.to_be_bytes());
            fs::write(path, bytes).unwrap();
        };
        let save = |picture: DynamicImage| move |path: &Path| picture.save(path).unwrap();
        type Damage = Box<dyn Fn(&Path)>;
        let cases: [(Damage, &str); 6] = [
            (Box::new(|path| fs::remove_file(path).unwrap()), "missing"),
            (Box::new(|path| fs::write(path, "x").unwrap()), "read"),
            (
                Box::new(save(DynamicImage::new_rgba8(33, 17))),
                "33 by 17 pixels, and it must be 32 by 16",
            ),
            (
                Box::new(save(DynamicImage::new_rgb8(32, 16))),
                "an 8-bit RGBA PNG",
            ),
            (
                Box::new(save(DynamicImage::new_rgba16(32, 16))),
                "an 8-bit RGBA PNG",
            ),
            (Box::new(interlaced), "interlaced"),
        ];
        for (damage, why) in cases {
            let (folder, _) = demo_with_beach();
            let project = temp_dir("tile-project");
            let own = copy_to_project(&folder, "beach", &project).unwrap().folder;
            damage(&folder.join(FILE));
            refused(&folder, &["\"beach\"", FILE, why]);

            damage(&own.join(FILE));
            let own = read_own(&project, "demo").unwrap();
            let bad = &own.damaged["beach"];
            assert_eq!(bad.part, Some(Part::Distribution));
            assert_eq!(bad.missing, why == "missing");
        }
        for (path, why) in [("../x.png", "in the set"), ("BEACH.png", "letter case")] {
            let (folder, _) = demo_with_beach();
            edit(&folder, |set| set["tiles"][2]["distribution"] = json!(path));
            refused(&folder, &[why]);
        }
    }

    fn crc32(bytes: &[u8]) -> u32 {
        !bytes.iter().fold(!0u32, |sum, &byte| {
            (0..8).fold(sum ^ u32::from(byte), |sum, _| {
                (sum >> 1) ^ (0xEDB8_8320 & (sum & 1).wrapping_neg())
            })
        })
    }

    #[test]
    fn a_distribution_does_not_take_the_file_of_another_tile() {
        let (folder, mut set) = demo_with_beach();
        fs::rename(folder.join("hill.png"), folder.join("new.distribution.png")).unwrap();
        set.tiles[0].picture = "new.distribution.png".to_string();
        write(&folder, &set).unwrap();
        let files = contents(&folder);
        let new = tile("new", 256, 128);
        let (words, picture, own) = (heights(&new), distribution(), Bundle::default());
        let error = add_tile_with(&folder, &mut set, new, &own, &words, Some(&picture), row);
        assert!(error.unwrap_err().contains("something else"));
        assert_eq!(contents(&folder), files);
    }

    /// Two small tiles of coilbox's own set, as `scripts/build-own-tiles.ts` makes them.
    /// `src/mapconv/ownTiles/paint.test.ts` checks that the files are still what the script makes.
    #[test]
    fn coilboxs_own_set_is_read() {
        let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("fixtures/coilbox-temperate");
        let set = read(&folder).unwrap();
        assert_eq!((set.id.as_str(), set.tiles.len()), ("coilbox-temperate", 2));
        for tile in &set.tiles {
            assert_eq!((tile.size_x, tile.samples()), (256, (33, 33)));
            assert!(!tile.painted_light && tile.sea.is_none());
            assert_eq!(tile.licence, "CC0 1.0");
            assert_eq!(tile.base_height + tile.lowest, -64.0);
        }
    }
}
