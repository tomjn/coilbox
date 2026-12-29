//! Makes terrain tiles from the sections in the player's copy of Total
//! Annihilation, or in a pack of them (#6444). A section is a ready made piece of
//! ground that TA's mappers pasted into maps. Each world's become one tile set, in
//! the format of [`tile_set`].
//!
//! A tile gets what [`ta_import`](crate::ta_import) does to a whole map, by the same
//! code, but its edges are held so that tiles go on fitting. The colours of land and
//! sea come from all of a world's sections, because one shows too little of them.
//! The sea is not painted for the engine's tint here, because that depends on the
//! map a tile ends up in.

use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Mutex, PoisonError, TryLockError};
use std::thread;

use coilbox_ta::{
    Archive, CorrectedGround, Files, Game, GroundOptions, Install, Map, Section, TILE_SIZE,
};
use serde::Serialize;
use serde_json::json;

use crate::project::{check_picture_size, TOO_MANY_PIXELS};
use crate::ta_import::{open, raise_shore, read, Look, BAND};
use crate::ta_shore::Seen;
use crate::ta_water::{Edges, Sea};
use crate::tile_set::{self, Installed, Tile, TileSet, GRID};

/// Where the sets are made, beside the installed ones, before any is installed.
const MAKING_FOLDER: &str = ".making";

/// Held while sets are made, because the folder they are made in is cleared first.
static MAKING: Mutex<()> = Mutex::new(());

/// A file that the game cannot start without, as it names the sides. A pack of sections
/// can have colours of its own, but has no sides.
const SIDES_FILE: &str = "gamedata/sidedata.tdf";

/// The most pixels a side of a section can have, which is a side of the largest square
/// map. The longest of the game's own has 2,560. Memory goes by the side, and a small
/// file can claim to be a very long strip.
const LONGEST_SIDE: usize = 16_384;

/// The most characters in the id of a tile or in a part of a set's. The longest of the
/// game's own has 23. A file's name can have 255, and Windows allows a whole path 260.
const LONGEST_ID: usize = 64;

/// Names that Windows does not allow a file to have, whatever its extension.
const RESERVED: [&str; 4] = ["con", "prn", "aux", "nul"];
/// The same, followed by a digit.
const RESERVED_PORTS: [&str; 2] = ["com", "lpt"];

/// One of the game's worlds. A section does not say where the sea is.
struct World {
    /// Its folder in `sections`.
    folder: &'static str,
    name: &'static str,
    /// What the `.ota` files of its maps call it, in lower case, as `SKIES` in
    /// `taProject.ts` has it.
    planet: &'static str,
    /// The most common sea level of its maps that have a sea. 0 is no sea. For Mars
    /// 47, 50 and 55 are as common.
    level: u8,
    lava: bool,
}

const fn world(folder: &'static str, name: &'static str, planet: &'static str, level: u8) -> World {
    World {
        folder,
        name,
        planet,
        level,
        lava: false,
    }
}

/// What the maps of the metal world have as their planet.
pub(crate) const METAL: &str = "metal";

const WORLDS: [World; 6] = [
    world("archipelago", "Archipelago", "archipelago", 84),
    world("greenworld", "Greenworld", "green planet", 75),
    World {
        lava: true,
        ..world("lava", "Lava", "lava", 23)
    },
    world("mars", "Mars", "red planet", 50),
    world("metal", "Metal", METAL, 75),
    world("moon", "Moon", "lunar", 0),
];

#[derive(Debug, Clone, Copy, Serialize)]
pub struct Progress {
    /// From 0 to 1.
    pub done: f64,
}

/// A set that was made, or that is in the way of one.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Named {
    pub id: String,
    pub name: String,
}

/// A section, or an archive of a pack, that no tile was made from.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct LeftOut {
    pub path: String,
    pub reason: String,
}

#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Made {
    /// The sets that are installed already. Where there are any and they are not to
    /// be replaced, nothing was made.
    pub exists: Vec<Named>,
    pub sets: Vec<Named>,
    pub left_out: Vec<LeftOut>,
}

/// The files to make tiles from.
struct Source {
    install: Install,
    /// The archive that is the whole pack.
    archive: Option<Archive>,
    /// The name of the pack, or `None` for the game itself.
    pack: Option<String>,
    sections: Vec<String>,
    left_out: Vec<LeftOut>,
}

/// The sections of one world.
struct Group {
    id: String,
    name: String,
    /// What the author sees as the tiles' world.
    world: String,
    known: Option<&'static World>,
    /// Each section's path, with the id of its tile.
    sections: Vec<(String, String)>,
}

pub(crate) fn is_section(path: &str) -> bool {
    path.to_ascii_lowercase().ends_with(".sct")
}

/// Whether `install` is a game, and not a pack that has some of a game's files.
fn is_game(install: &Install) -> Result<bool, coilbox_ta::Error> {
    if install.game() == Game::Kingdoms {
        return install.has_colours();
    }
    let sides = install.files("gamedata")?;
    let sides = sides
        .iter()
        .any(|path| path.eq_ignore_ascii_case(SIDES_FILE));
    Ok(sides && install.has_colours()?)
}

/// The first of the folders `games` that holds Total Annihilation.
fn game(games: &[PathBuf]) -> Result<Install, String> {
    let holds = |install: &Install| {
        install.game() == Game::TotalAnnihilation && is_game(install).unwrap_or(false)
    };
    let mut found = games.iter().filter_map(|folder| Install::open(folder).ok());
    found.find(holds).ok_or_else(|| {
        "These sections have no colours of their own, so making tiles from them needs a copy of \
         Total Annihilation as well."
            .to_string()
    })
}

impl Source {
    /// Opens a game folder, a folder of sections or of archives of them, or one
    /// archive.
    fn open(source: &Path, games: &[PathBuf]) -> Result<Self, String> {
        let name = |name: Option<&std::ffi::OsStr>| {
            name.map_or_else(|| "Pack".to_string(), |n| n.to_string_lossy().into_owned())
        };
        let mut opened = if source.is_file() {
            let archive = Archive::open(source).map_err(|e| e.to_string())?;
            let paths = archive.entries().iter().map(|entry| entry.path());
            let sections = paths.filter(|path| is_section(path));
            Self {
                sections: sections.map(str::to_string).collect(),
                install: game(games)?,
                archive: Some(archive),
                pack: Some(name(source.file_stem())),
                left_out: Vec::new(),
            }
        } else {
            let install = open(source)?;
            if is_game(&install).map_err(|e| e.to_string())? {
                if install.game() == Game::Kingdoms {
                    return Err("TA: Kingdoms has no sections to make tiles from. \
                                Choose a copy of Total Annihilation."
                        .to_string());
                }
                Self {
                    sections: install.own_files("sections").map_err(|e| e.to_string())?,
                    install,
                    archive: None,
                    pack: None,
                    left_out: Vec::new(),
                }
            } else {
                let skipped = install.skipped().iter().map(|skipped| LeftOut {
                    path: skipped.name.clone(),
                    reason: skipped.reason.to_string(),
                });
                let left_out = skipped.collect();
                // Reading a pack this way follows none of its links.
                let install = Install::over(source, game(games)?).map_err(|e| e.to_string())?;
                Self {
                    sections: install.own_files("").map_err(|e| e.to_string())?,
                    install,
                    archive: None,
                    pack: Some(name(source.file_name())),
                    left_out,
                }
            }
        };
        let mut seen = HashSet::new();
        opened
            .sections
            .retain(|path| is_section(path) && seen.insert(path.to_ascii_lowercase()));
        opened
            .sections
            .sort_by_key(|path| path.to_ascii_lowercase());
        if opened.sections.is_empty() {
            return Err(format!(
                "{} has no sections (.sct files) to make tiles from.",
                source.display()
            ));
        }
        Ok(opened)
    }

    fn files(&self) -> Files<'_> {
        Files {
            install: &self.install,
            mission: self.archive.as_ref(),
        }
    }

    /// The sections by world, in the order of their sets' ids.
    fn groups(&self) -> Vec<Group> {
        let mut groups: BTreeMap<String, Group> = BTreeMap::new();
        let mut taken = HashSet::new();
        for path in &self.sections {
            let (folder, inside) = split(path);
            let known = folder.and_then(|folder| {
                let mut worlds = WORLDS.iter();
                worlds.find(|world| world.folder.eq_ignore_ascii_case(folder))
            });
            let world = known.map(|world| world.name).or(folder);
            // The game's own sets start with `ta`, so a pack cannot replace one.
            let mut id = match &self.pack {
                Some(pack) => format!("pack-{}", id_part(pack)),
                None => "ta".to_string(),
            };
            if let Some(folder) = folder {
                id = format!("{id}-{}", id_part(folder));
            }
            let group = groups.entry(id).or_insert_with_key(|id| Group {
                id: id.clone(),
                name: match (&self.pack, world) {
                    (Some(pack), Some(world)) => format!("{pack} {world}"),
                    (Some(name), None) => name.clone(),
                    (None, world) => world.unwrap_or("Total Annihilation").to_string(),
                },
                world: world
                    .or(self.pack.as_deref())
                    .unwrap_or_default()
                    .to_string(),
                known,
                sections: Vec::new(),
            });
            let plain = tile_id(&inside[..inside.len() - ".sct".len()]);
            let mut tile = plain.clone();
            for number in 2.. {
                if taken.insert((group.id.clone(), tile.clone())) {
                    break;
                }
                tile = format!("{plain}-{number}");
            }
            group.sections.push((path.clone(), tile));
        }
        groups.into_values().collect()
    }
}

/// The world's folder in a section's path, and the rest of the path. The world is
/// the folder after `sections`, or the first one where no folder is called that.
fn split(path: &str) -> (Option<&str>, &str) {
    let lower = path.to_ascii_lowercase();
    let inside = if lower.starts_with("sections/") {
        &path["sections/".len()..]
    } else if let Some(at) = lower.find("/sections/") {
        &path[at + "/sections/".len()..]
    } else {
        path
    };
    match inside.split_once('/') {
        Some((world, rest)) => (Some(world), rest),
        None => (None, inside),
    }
}

/// Whether the section at `path` is one of the metal world's.
pub(crate) fn is_of_metal(path: &str) -> bool {
    split(path).0.is_some_and(|world| planet_of(world) == METAL)
}

/// What the maps of the world called `world` have as their planet, in lower case.
pub(crate) fn planet_of(world: &str) -> String {
    let world = world.trim();
    let mut worlds = WORLDS.iter();
    let known = worlds.find(|known| known.name.eq_ignore_ascii_case(world));
    known.map_or_else(|| world.to_lowercase(), |known| known.planet.to_string())
}

/// Whether making tiles again could replace a set with this id.
pub(crate) fn can_replace(id: &str) -> bool {
    let id = id.to_ascii_lowercase();
    id == "ta" || id.starts_with("ta-") || id.starts_with("pack-")
}

/// An id for what an author called `name`, or `other` where an id can have nothing of it.
pub(crate) fn id_for(name: &str, other: &str) -> String {
    let plain = slug(name);
    let words: Vec<&str> = plain.split('-').filter(|word| !word.is_empty()).collect();
    if words.is_empty() {
        other.to_string()
    } else {
        tile_id(&words.join("-"))
    }
}

/// `name` with only what an id can have.
fn slug(name: &str) -> String {
    let plain = |c: char| {
        if c.is_ascii_alphanumeric() {
            c.to_ascii_lowercase()
        } else {
            '-'
        }
    };
    if name.is_empty() {
        return "-".to_string();
    }
    name.chars().map(plain).collect()
}

/// `plain`, or its start and a number made from `name` where it is too long.
fn shortened(plain: String, name: &str) -> String {
    if plain.len() <= LONGEST_ID {
        return plain;
    }
    let number = hash(name);
    format!("{}-{number}", &plain[..LONGEST_ID - number.len() - 1])
}

/// The id of the tile from the section at `path` in its world.
fn tile_id(path: &str) -> String {
    let id = shortened(slug(path), path);
    let port = RESERVED_PORTS.iter().any(|port| {
        let digit = id.strip_prefix(port).map(str::as_bytes);
        matches!(digit, Some([b'0'..=b'9']))
    });
    if port || RESERVED.contains(&id.as_str()) {
        format!("tile-{id}")
    } else {
        id
    }
}

/// The part of a set's id for the pack or the world called `name`. Two names that
/// differ in more than letter case and spaces have different ones, or replacing the
/// set of one would lose the other's.
fn id_part(name: &str) -> String {
    let plain = slug(name);
    let same = name.to_ascii_lowercase().replace(' ', "-") == plain;
    if same {
        shortened(plain, name)
    } else {
        shortened(format!("{plain}-{}", hash(name)), name)
    }
}

/// Eight characters that stand for `name`, which are the same each time coilbox runs.
fn hash(name: &str) -> String {
    // FNV-1a.
    let number = name.bytes().fold(0x811c_9dc5_u32, |number, byte| {
        (number ^ u32::from(byte)).wrapping_mul(0x0100_0193)
    });
    format!("{number:08x}")
}

/// Deletes what a run that was stopped left in `sets`, unless one is going on.
pub fn clear_unfinished(sets: &Path) {
    let making = sets.join(MAKING_FOLDER);
    let guard = match MAKING.try_lock() {
        Ok(guard) => guard,
        Err(TryLockError::Poisoned(guard)) => guard.into_inner(),
        Err(TryLockError::WouldBlock) => return,
    };
    if making.exists() {
        // What cannot be deleted is tried again the next time.
        let _ = fs::remove_dir_all(making);
    }
    drop(guard);
}

/// Makes a tile set in `sets` for each world in `source`, which is a game folder, a
/// folder of sections or an archive of them. A pack takes its colours from the first
/// of the folders `games` that has the game.
///
/// A section that cannot be used does not stop the others. It is in
/// [`Made::left_out`].
///
/// # Errors
///
/// Fails if there are no sections, if a pack's game is not there, or if a set cannot
/// be written. The installed sets are then as they were, unless what failed was
/// putting the new ones in their place.
pub fn make(
    source: &Path,
    games: &[PathBuf],
    sets: &Path,
    replace: bool,
    progress: &(dyn Fn(Progress) + Sync),
) -> Result<Made, String> {
    let _guard = MAKING.lock().unwrap_or_else(PoisonError::into_inner);

    let source = Source::open(source, games)?;
    let groups = source.groups();
    if !replace {
        let there = groups
            .iter()
            .filter(|group| tile_set::is_installed(sets, &group.id));
        let exists: Vec<Named> = there.map(Group::named).collect();
        if !exists.is_empty() {
            return Ok(Made {
                exists,
                ..Made::default()
            });
        }
    }

    let making = sets.join(MAKING_FOLDER);
    let fail = |e: std::io::Error| format!("Could not prepare the tile sets folder: {e}");
    if making.exists() {
        fs::remove_dir_all(&making).map_err(fail)?;
    }
    fs::create_dir_all(&making).map_err(fail)?;
    let made = make_in(&making, &source, &groups, sets, replace, progress);
    let _ = fs::remove_dir_all(&making);
    made
}

fn make_in(
    making: &Path,
    source: &Source,
    groups: &[Group],
    sets: &Path,
    replace: bool,
    progress: &(dyn Fn(Progress) + Sync),
) -> Result<Made, String> {
    // Each section is looked at and then made into a tile.
    let steps = source.sections.len() * 2;
    let done = Mutex::new(0);
    let failed = Mutex::new(None);
    let lock = |failed: &Mutex<Option<String>>| {
        let held = failed.lock().unwrap_or_else(PoisonError::into_inner);
        held.clone()
    };
    let step = |count: usize| {
        // Another world's failure stops this one too.
        if let Some(error) = lock(&failed) {
            return Err(error);
        }
        // Held while it is sent, so that none is sent out of order.
        let mut done = done.lock().unwrap_or_else(PoisonError::into_inner);
        *done += count;
        progress(Progress {
            done: *done as f64 / steps as f64,
        });
        Ok(())
    };
    let next = AtomicUsize::new(0);
    // Of all the worlds, because a pack can have any number of them.
    let pixels = AtomicU64::new(0);
    let work = || {
        let mut out = Vec::new();
        while let Some(group) = groups.get(next.fetch_add(1, Ordering::Relaxed)) {
            match make_set(source, group, &making.join(&group.id), &pixels, &step) {
                Ok(left_out) => out.extend(left_out),
                Err(error) => {
                    let mut failed = failed.lock().unwrap_or_else(PoisonError::into_inner);
                    failed.get_or_insert(error);
                    break;
                }
            }
        }
        out
    };
    let cores = thread::available_parallelism().map_or(1, usize::from);
    let mut left_out: Vec<LeftOut> = thread::scope(|scope| {
        let workers: Vec<_> = (0..cores.min(groups.len()))
            .map(|_| scope.spawn(work))
            .collect();
        workers
            .into_iter()
            .flat_map(|worker| worker.join().expect("making a tile set panicked"))
            .collect()
    });
    if let Some(error) = lock(&failed) {
        return Err(error);
    }
    left_out.sort_by(|a, b| a.path.cmp(&b.path));
    let mut made = Made {
        left_out: [source.left_out.clone(), left_out].concat(),
        ..Made::default()
    };
    for group in groups {
        let folder = making.join(&group.id);
        // A world with no section that could be used has no set.
        if !folder.exists() {
            continue;
        }
        match tile_set::install(&folder, sets, replace)? {
            Installed::Done(_) => made.sets.push(group.named()),
            Installed::Exists(_) => made.exists.push(group.named()),
        }
        let _ = fs::remove_dir_all(&folder);
    }
    Ok(made)
}

impl Group {
    fn named(&self) -> Named {
        Named {
            id: self.id.clone(),
            name: self.name.clone(),
        }
    }
}

/// Makes the set of one world in `folder`, and answers the sections it left out.
/// `pixels` counts those of every section of the run, and `step` is told how many of
/// its steps are done.
fn make_set(
    source: &Source,
    group: &Group,
    folder: &Path,
    pixels: &AtomicU64,
    step: &dyn Fn(usize) -> Result<(), String>,
) -> Result<Vec<LeftOut>, String> {
    let files = source.files();
    let reader = |path: &str| files.read(path);
    let level = group.known.map_or(0, |world| world.level);
    let mut sea = Sea::at(level.into(), group.known.is_some_and(|world| world.lava));
    let mut seen = Seen::default();
    let mut left_out = Vec::new();
    let mut looks = Vec::new();
    for (path, id) in &group.sections {
        let look = load(files, path, level).and_then(|(map, base)| {
            // What a world's tiles show is held until all are looked at. A small file
            // can claim to be huge, so this says how much of that there can be.
            let own = (map.width * map.height) as u64 * 256;
            if pixels.fetch_add(own, Ordering::Relaxed) + own > TOO_MANY_PIXELS {
                pixels.fetch_sub(own, Ordering::Relaxed);
                return Err("there are too many sections to make at once.".to_string());
            }
            if level == 0 {
                return Ok(None);
            }
            let mut ground = CorrectedGround::tile(&map, base, &reader, GroundOptions::default())
                .map_err(|e| e.to_string())?;
            Look::at(&mut ground).map(Some)
        });
        match look {
            Ok(look) => {
                if let Some(look) = &look {
                    look.shore(level.into()).count(&mut seen);
                }
                looks.push((path, id, look));
                step(1)?;
            }
            Err(reason) => {
                left_out.push(LeftOut {
                    path: path.clone(),
                    reason,
                });
                step(2)?;
            }
        }
    }
    let colours = seen.colours();
    for (_, _, look) in &looks {
        if let Some(look) = look {
            look.count(level.into(), colours.as_ref(), &mut sea);
        }
    }
    sea.settle();

    let mut set = TileSet::new(&group.id, &group.name);
    if let Some(world) = group.known {
        // What #6592 gives a map so that these tiles look right on it.
        let settings = json!({
            "planet": world.planet,
            "paint": sea.painted_for(),
            "water": sea.water(),
        });
        set.rest.insert("settings".to_string(), settings);
    }
    for (path, id, look) in looks {
        let (map, base) = load(files, path, level).map_err(|e| format!("{path}: {e}"))?;
        let mut ground = CorrectedGround::tile(&map, base, &reader, GroundOptions::default())
            .map_err(|e| format!("{path}: {e}"))?;
        let base = sea.limit_depth(u16::from(base) * 257);
        ground.set_base(base);
        if let Some(look) = &look {
            let colours = colours.as_ref();
            raise_shore(&mut ground, &sea, level.into(), look, colours, Edges::Held)?;
        }
        add(folder, &mut set, group, (path, id), ground, base, source)?;
        step(1)?;
    }
    Ok(left_out)
}

/// Reads the section at `path` as a map, with the height of its base.
fn load(files: Files, path: &str, level: u8) -> Result<(Map, u8), String> {
    let section = Section::read(&read(&files, path)?).map_err(|e| e.to_string())?;
    let size = [section.tiles.width(), section.tiles.height()].map(|side| side * TILE_SIZE);
    if size.iter().any(|side| !side.is_multiple_of(GRID as usize)) {
        return Err(format!(
            "{} by {} pixels. Each side must be a multiple of {GRID}.",
            size[0], size[1]
        ));
    }
    if size.iter().any(|&side| side > LONGEST_SIDE) {
        return Err(format!(
            "{} by {} pixels, which is too large. A side can have {LONGEST_SIDE}.",
            size[0], size[1]
        ));
    }
    // One too large for 32 bits is too large a picture either way.
    let [width, height] = size.map(|side| u32::try_from(side).unwrap_or(u32::MAX));
    check_picture_size((width, height))?;
    let map = section.into_map(level.into());
    let edges: Vec<u8> = map
        .heights
        .iter()
        .enumerate()
        .filter(|&(at, _)| Edges::Held.hold(map.width, map.heights.len(), at))
        .map(|(_, &height)| height)
        .collect();
    let base = tile_set::most_common_edge(&edges, level).ok_or("it has no heights.")?;
    Ok((map, base))
}

/// Adds the finished `ground` to the `set` in `folder`. `base` is on the scale of its
/// heights.
fn add(
    folder: &Path,
    set: &mut TileSet,
    group: &Group,
    (path, id): (&str, &str),
    mut ground: CorrectedGround,
    base: u16,
    source: &Source,
) -> Result<(), String> {
    let (width, height) = ground.size();
    let heights = ground.heights().to_vec();
    let level = group.known.map_or(0, |world| world.level);
    let wet = heights
        .iter()
        .any(|&height| height < u16::from(level) * 257);
    let sea = if group.known.is_some_and(|world| world.lava) {
        "lava"
    } else {
        "water"
    };
    let base = f64::from(base) / 257.0;
    let file = path.rsplit('/').next().unwrap_or(path);
    let tile = Tile {
        id: id.to_string(),
        name: file[..file.len() - ".sct".len()].to_string(),
        world: group.world.clone(),
        size_x: width as u32,
        size_z: height as u32,
        heights: String::new(),
        picture: String::new(),
        distribution: None,
        base_height: base - f64::from(level),
        // So every tile's heights are on the scale of the game's, and equal edges
        // have equal samples.
        lowest: -base,
        highest: 255.0 - base,
        sea: wet.then(|| sea.to_string()),
        painted_light: true,
        features: Vec::new(),
        source: match &source.pack {
            Some(pack) => format!("{pack}, {path}"),
            None => format!("Total Annihilation, {path}"),
        },
        licence: String::new(),
        rest: serde_json::Map::new(),
    };
    let stride = width * 3;
    let mut band = Vec::new();
    tile_set::add_tile(folder, set, tile, &heights, |y, row| {
        if y % BAND == 0 {
            let rows = y as usize..height.min((y + BAND) as usize);
            band.resize(rows.len() * stride, 0);
            ground.rows(rows, &mut band).map_err(|e| e.to_string())?;
        }
        row.copy_from_slice(&band[(y % BAND) as usize * stride..][..stride]);
        Ok(())
    })
}

#[cfg(test)]
mod tests;
