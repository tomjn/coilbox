//! Starts a mapping project from a map in the player's copy of Total
//! Annihilation (#6437) or TA: Kingdoms (#6441): lists the maps of a game folder, and writes a chosen
//! one's corrected ground as `texture.png` and `heightmap.png`, with the metal
//! and type maps that [`ta_place`] makes of what the map holds (#6438). The
//! water painted into the art stays there, for [`ta_water`] to fit to the engine's
//! own (#6480).

use std::collections::{BTreeMap, HashSet};
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread;

use coilbox_ta::{
    Archive, CorrectedGround, Files, Game, GroundOptions, Install, Map, MapSummary, Palette,
};
use coilbox_tdf::Document;
use serde::Serialize;

use crate::mapinfo_write::FLAT_DETAIL;
use crate::placer::{self, Placement};
use crate::project::{check_picture_size, flat_png, in_new_folder, write_png};
use crate::ta_catalogue::world;
use crate::ta_fit::{self, Fit, Fitted};
use crate::ta_marks::{self, Mark, SeaMarks};
use crate::ta_metal;
use crate::ta_models;
use crate::ta_overlap;
use crate::ta_place::{self, Point, Scenery, Spot, Vent, Weather};
use crate::ta_shore::{self, Colours, Seen, Shore, SQUARE};
use crate::ta_sky;
use crate::ta_water::{self, Edges, Sea, Water};

/// Pixels of ground picture in a map size unit.
const UNIT_PIXELS: f64 = 512.0;
/// Rows of the picture made at a time.
pub(crate) const BAND: u32 = 512;
/// Pixels of the longer side of TA's minimap.
const MINIMAP_SIDE: usize = 252;
/// Pixels of a ground tile.
const TILE: usize = 32;
/// A pixel with no channel this bright is as dark as painted space. A third party map
/// of an asteroid field has two thirds of its art so dark. No map of a full TA install
/// has a fifth.
const SPACE_BELOW: u8 = 16;
/// Pixels between the samples of a heightmap.
const SPACING: usize = 8;
/// The terrain type of lava, where that of void is 1.
const LAVA: u8 = 2;
/// What stops building where [`LAVA`] or the void is.
pub(crate) const UNBUILDABLE: &str = "LuaGaia/Gadgets/coilbox_ta_unbuildable.lua";
pub(crate) const UNBUILDABLE_LUA: &str =
    include_str!("../../../lua/ta-unbuildable/luagaia/gadgets/coilbox_ta_unbuildable.lua");
/// What keeps Beyond All Reason from drawing lava of its own.
pub(crate) const BAR_LAVA: &str = "mapconfig/lava.lua";
pub(crate) const BAR_LAVA_GADGET: &str = "LuaGaia/Gadgets/coilbox_ta_bar_lava.lua";
pub(crate) const BAR_LAVA_GADGET_LUA: &str =
    include_str!("../../../lua/ta-bar-lava/luagaia/gadgets/coilbox_ta_bar_lava.lua");
/// The normal map of an imported map's water.
pub(crate) const FLAT_WATER: &str = "maps/flat_water.png";
/// The engine moves its water up and down, and a map can stop it only with a
/// shader of its own.
pub(crate) const STILL_WATER: &str = "shaders/GLSL/BumpWaterVS.glsl";
pub(crate) const STILL_WATER_GLSL: &str = include_str!("../assets/still_water.glsl");

/// One map in the list.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Listed {
    /// Its path in the install, or in `archive`.
    pub path: String,
    /// The `.kmp` mission archive that holds it, by its path in the folder.
    pub archive: Option<String>,
    pub name: String,
    /// The `.ota`'s own text, such as "2, 3, 4".
    pub players: Option<String>,
    /// The game's map's ground, in map size units.
    pub width: f64,
    pub height: f64,
    /// A file in the thumbnail cache.
    pub thumb: Option<String>,
    /// Whether the author has to choose between Crop and Pad.
    pub needs_fit: bool,
    /// Width and height in map size units after each. A side too short to crop
    /// has no `crop`.
    pub crop: Option<(u32, u32)>,
    pub pad: (u32, u32),
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Listing {
    pub maps: Vec<Listed>,
    /// The game that the maps take what they do not have from, where the folder
    /// holds only maps.
    pub game: Option<PathBuf>,
    /// Whether there has to be such a game, and none was given.
    pub needs_game: bool,
    /// Maps left out because they could not be read, and why the first was.
    pub unread: usize,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Stage {
    Read,
    Ground,
}

#[derive(Debug, Clone, Copy, Serialize)]
pub struct Progress {
    pub stage: Stage,
    /// From 0 to 1, of the stage.
    pub done: f64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Imported {
    /// Whether it is a TA: Kingdoms map.
    pub kingdoms: bool,
    pub folder: PathBuf,
    pub texture: PathBuf,
    pub heightmap: PathBuf,
    /// The map's sides in map size units.
    pub width: u32,
    pub height: u32,
    /// What to add to a place in the TA map, in pixels, to get its place in
    /// this one. Starts, metal and features move by it.
    pub offset_x: i32,
    pub offset_z: i32,
    pub min_height: i32,
    pub max_height: i32,
    /// The start positions, in team order, in elmos of this map.
    pub starts: Vec<Point>,
    pub spots: Vec<Spot>,
    pub vents: Vec<Vent>,
    /// The marks that are on no spot or vent, from the map's corner.
    pub ground_marks: Vec<Mark>,
    /// The path in the project of each picture the marks name.
    pub mark_pictures: BTreeMap<String, String>,
    /// Kinds of deposit, stone and vent with no mark, because their picture could
    /// not be read.
    pub unread_marks: usize,
    /// The mark that each feature asked for leaves on the ground where TA paints it
    /// there, by its name. The project has no such feature.
    pub painted: BTreeMap<String, Mark>,
    /// The places of scenery on ground the import raised, and how far each moves.
    pub moved: Vec<Moved>,
    /// The features asked for whose TA model could not be made, which the project
    /// does not have.
    pub unread_models: Vec<String>,
    /// Whether trees burn without flames, as the pictures of those are too large.
    pub no_flames: bool,
    #[serde(flatten)]
    pub weather: Weather,
    /// The metal map of ground that has metal all over, or of a map with no spots.
    pub metalmap: Option<PathBuf>,
    /// The terrain type map, with type 1 over the void and type 2 over lava, where
    /// the map has either.
    pub typemap: Option<PathBuf>,
    /// The shine map, where some ground is of the metal world.
    pub shinemap: Option<PathBuf>,
    /// Whether the map has void.
    pub void: bool,
    /// `None` for a map with nothing under the sea level.
    pub water: Option<Water>,
    /// Starts, deposits, stones and vents the crop left outside the map.
    pub dropped: usize,
    /// From the map's `.ota`, where it has one.
    pub name: Option<String>,
    pub description: Option<String>,
    /// The world the map is painted as, such as "Red Planet". For a TA:K map, its
    /// kingdom in lower case.
    pub planet: Option<String>,
    /// Whether the art is mostly the near black of space.
    pub space: bool,
    /// The picture of the sky in the project's `maps/`, for a world that has one.
    pub sky_box: Option<&'static str>,
}

/// A place that [`scenery`] gives, and how much further south the thing there goes
/// so that it stays with the art under it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Moved {
    pub x: f64,
    pub z: f64,
    pub by: f64,
}

/// What a map's `.ota` says about it.
#[derive(Default)]
struct Details {
    name: Option<String>,
    description: Option<String>,
    players: Option<String>,
    planet: Option<String>,
}

/// The map's `.ota`, where it has one that reads.
pub(crate) fn ota(files: &Files, map: &str) -> Option<Document> {
    let ota = format!("{}.ota", &map[..map.len() - ".tnt".len()]);
    let bytes = files.read(&ota).ok()??;
    coilbox_tdf::parse(&coilbox_tdf::decode(&bytes).0).ok()
}

fn details(game: Game, ota: Option<&Document>) -> Details {
    let Some(document) = ota else {
        return Details::default();
    };
    let value = |key| {
        let pair = document.lookup(&["GlobalHeader", key]).ok().flatten()?;
        let value = pair.value.trim();
        (!value.is_empty()).then(|| value.to_string())
    };
    Details {
        name: value("missionname"),
        // TA:K's is a line for its lobby, such as "6 X 6  4 Player  16MB".
        description: value("missiondescription").filter(|_| game == Game::TotalAnnihilation),
        players: value("numplayers"),
        planet: value("planet"),
    }
}

pub(crate) fn file_stem(map: &str) -> &str {
    let name = map.rsplit('/').next().unwrap_or(map);
    &name[..name.len() - ".tnt".len()]
}

pub(crate) fn open(folder: &Path) -> Result<Install, String> {
    Install::open(folder).map_err(|e| e.to_string())
}

/// Where maps are read from: a game folder, or a folder of downloaded maps over
/// the game folder `game` (#6562).
#[derive(Clone, Copy)]
pub struct Source<'a> {
    pub folder: &'a Path,
    pub game: Option<&'a Path>,
}

impl<'a, P: AsRef<Path> + ?Sized> From<&'a P> for Source<'a> {
    fn from(folder: &'a P) -> Self {
        Self {
            folder: folder.as_ref(),
            game: None,
        }
    }
}

impl Source<'_> {
    fn open(&self) -> Result<Install, String> {
        match self.game {
            Some(game) => Install::over(self.folder, open(game)?).map_err(|e| e.to_string()),
            None => open(self.folder),
        }
    }
}

/// The first of the folders `games` that has the game the maps in `folder` are
/// for. `None` if `folder` is a game folder itself, or has no map.
pub fn game_for(folder: &Path, games: &[PathBuf]) -> Result<Option<PathBuf>, String> {
    let install = open(folder)?;
    if install.has_colours().map_err(|e| e.to_string())? {
        return Ok(None);
    }
    let maps = map_paths(&install, folder)?.maps;
    let game = maps.iter().find_map(|(_, path)| {
        let bytes = install.read(path).ok()??;
        Some(MapSummary::read(&bytes).ok()?.game)
    });
    let holds = |folder: &Path, game| {
        Install::open(folder)
            .is_ok_and(|found| found.game() == game && found.has_colours().unwrap_or(false))
    };
    Ok(game.and_then(|game| games.iter().find(|folder| holds(folder, game)).cloned()))
}

pub(crate) fn read(files: &Files, path: &str) -> Result<Vec<u8>, String> {
    files
        .read(path)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("{path} is not in the game folder"))
}

/// The game folder's `.kmp` mission archives, each with its path in `folder`.
fn missions(install: &Install, folder: &Path) -> Result<Vec<(String, PathBuf)>, String> {
    let found = install.mission_archives().map_err(|e| e.to_string())?;
    Ok(found
        .into_iter()
        .map(|path| {
            let inside = path.strip_prefix(folder).unwrap_or(&path);
            let parts: Vec<_> = inside
                .components()
                .map(|part| part.as_os_str().to_string_lossy())
                .collect();
            (parts.join("/"), path)
        })
        .collect())
}

/// The mission archive `name` of the game folder, which has to be one that
/// [`list`] gave, so that no other file can be named.
fn mission(
    install: &Install,
    folder: &Path,
    name: Option<&str>,
) -> Result<Option<Archive>, String> {
    let Some(name) = name else {
        return Ok(None);
    };
    let (_, path) = missions(install, folder)?
        .into_iter()
        .find(|(inside, _)| inside == name)
        .ok_or_else(|| format!("{name} is not a mission archive of the game folder"))?;
    Archive::open(&path)
        .map(Some)
        .map_err(|e| format!("{name}: {e}"))
}

fn is_map(path: &str) -> bool {
    path.to_ascii_lowercase().ends_with(".tnt")
}

/// Where a game folder's maps are.
pub(crate) struct Paths {
    /// Each map's path, and which of `archives` holds it.
    pub maps: Vec<(Option<usize>, String)>,
    /// TA:K's mission archives, by name.
    pub archives: Vec<(String, Archive)>,
    /// Why each mission archive that would not open did not.
    pub unread: Vec<String>,
}

/// The maps of `install`, which is the folder `folder`, without those of a game
/// under it. A TA:K folder's
/// mission archives are looked in too.
pub(crate) fn map_paths(install: &Install, folder: &Path) -> Result<Paths, String> {
    let kingdoms = install.game() == Game::Kingdoms;
    let folders: &[&str] = if kingdoms {
        &["maps", "missions"]
    } else {
        &["maps"]
    };
    let mut found = Paths {
        maps: Vec::new(),
        archives: Vec::new(),
        unread: Vec::new(),
    };
    for inside in folders {
        let files = install.own_files(inside).map_err(|e| e.to_string())?;
        let mut seen = HashSet::new();
        found.maps.extend(
            files
                .into_iter()
                .filter(|path| is_map(path) && seen.insert(path.to_ascii_lowercase()))
                .map(|path| (None, path)),
        );
    }
    if kingdoms {
        for (name, path) in missions(install, folder)? {
            match Archive::open(&path) {
                Ok(archive) => {
                    let maps = archive.entries().iter().map(|entry| entry.path());
                    found.maps.extend(
                        maps.filter(|path| is_map(path))
                            .map(|path| (Some(found.archives.len()), path.to_string())),
                    );
                    found.archives.push((name, archive));
                }
                Err(e) => found.unread.push(format!("{name}: {e}")),
            }
        }
    }
    Ok(found)
}

/// The maps of the folder `from`, by name. Their minimaps are written to
/// `cache`, where there is one. A TA:K folder's mission archives are looked in
/// too.
pub fn list<'a>(from: impl Into<Source<'a>>, cache: Option<&Path>) -> Result<Listing, String> {
    let from = from.into();
    let install = from.open()?;
    let Paths {
        maps: paths,
        archives,
        unread,
    } = map_paths(&install, from.folder)?;
    let mut listing = Listing {
        game: from.game.map(Path::to_path_buf),
        needs_game: !paths.is_empty() && !install.has_colours().map_err(|e| e.to_string())?,
        maps: Vec::new(),
        unread: unread.len(),
        reason: unread.into_iter().next(),
    };
    // With no palette the maps still list, without their pictures.
    let palette = install
        .read("palettes/palette.pal")
        .ok()
        .flatten()
        .and_then(|bytes| Palette::read(&bytes).ok());
    if let Some(cache) = cache {
        let _ = std::fs::create_dir_all(cache);
    }

    let next = AtomicUsize::new(0);
    let mut results: Vec<(usize, Result<Listed, String>)> = thread::scope(|scope| {
        let workers: Vec<_> = (0..thread::available_parallelism().map_or(1, usize::from))
            .map(|_| {
                scope.spawn(|| {
                    let mut done = Vec::new();
                    loop {
                        let at = next.fetch_add(1, Ordering::Relaxed);
                        let Some((held, path)) = paths.get(at) else {
                            return done;
                        };
                        let held = held.map(|held| &archives[held]);
                        let files = Files {
                            install: &install,
                            mission: held.map(|(_, archive)| archive),
                        };
                        let listed = listed(&files, path, palette.as_ref(), cache).map(|map| {
                            let archive = held.map(|(name, _)| name.clone());
                            Listed { archive, ..map }
                        });
                        done.push((at, listed));
                    }
                })
            })
            .collect();
        workers
            .into_iter()
            .flat_map(|worker| worker.join().expect("listing a map panicked"))
            .collect()
    });
    results.sort_by_key(|(at, _)| *at);
    for (_, result) in results {
        match result {
            Ok(map) => listing.maps.push(map),
            Err(reason) => {
                listing.unread += 1;
                listing.reason.get_or_insert(reason);
            }
        }
    }
    listing.maps.sort_by_cached_key(|map| {
        (
            map.name.to_lowercase(),
            map.path.clone(),
            map.archive.clone(),
        )
    });
    // Once for the listing, so that no picture it names is dropped for another.
    if let Some(cache) = cache {
        let kept: Vec<&str> = listing
            .maps
            .iter()
            .filter_map(|map| map.thumb.as_deref())
            .collect();
        crate::sweep_cache(cache, &kept);
    }
    Ok(listing)
}

/// TA:K's colours for a map: those of the kingdom its `.ota` names.
fn kingdom_palette(files: &Files, ota: Option<&Document>) -> Option<Palette> {
    let pair = ota?.lookup(&["GlobalHeader", "kingdom"]).ok().flatten()?;
    pcx_palette(files, pair.value.trim())
}

/// The colours of `palettes/{name}.pcx`. `name` comes from a file, so it has to
/// be a plain one to go into a path.
pub(crate) fn pcx_palette(files: &Files, name: &str) -> Option<Palette> {
    let plain = |c: char| c.is_ascii_alphanumeric() || c == '_';
    if name.is_empty() || !name.chars().all(plain) {
        return None;
    }
    let bytes = files.read(&format!("palettes/{name}.pcx")).ok()??;
    Palette::read_pcx(&bytes).ok()
}

fn listed(
    files: &Files,
    path: &str,
    palette: Option<&Palette>,
    cache: Option<&Path>,
) -> Result<Listed, String> {
    let summary = MapSummary::read(&read(files, path)?).map_err(|e| format!("{path}: {e}"))?;
    let ota = ota(files, path);
    let details = details(files.install.game(), ota.as_ref());
    let own = match summary.game {
        Game::Kingdoms => kingdom_palette(files, ota.as_ref()),
        Game::TotalAnnihilation => None,
    };
    let palette = match summary.game {
        Game::Kingdoms => own.as_ref(),
        Game::TotalAnnihilation => palette,
    };
    let (width, height) = (summary.width / 2 * TILE, summary.height / 2 * TILE);
    // The north strip moves the offset and not the size, so it is not needed.
    let size = |choice| ta_fit::fit(width, height, 0, choice).map(|fitted| fitted.units());
    Ok(Listed {
        path: path.to_string(),
        archive: None,
        name: details.name.unwrap_or_else(|| file_stem(path).to_string()),
        players: details.players,
        width: width as f64 / UNIT_PIXELS,
        height: height as f64 / UNIT_PIXELS,
        thumb: palette
            .zip(cache)
            .and_then(|(palette, cache)| thumbnail(&summary, palette, cache)),
        needs_fit: ta_fit::needs_fit(width, height),
        crop: size(Fit::Crop),
        pad: size(Fit::Pad).ok_or_else(|| format!("{path} can't be padded"))?,
    })
}

/// Writes the part of the minimap that holds the map as a PNG in `cache`, and
/// answers its file name. The region follows kbot's `tnt.md`.
fn thumbnail(summary: &MapSummary, palette: &Palette, cache: &Path) -> Option<String> {
    let minimap = summary.minimap.as_ref()?;
    let across = (summary.width * 16).checked_sub(32)?;
    let down = (summary.height * 16).checked_sub(128)?;
    // TA:K's minimap is half the size of TA's.
    let side = MINIMAP_SIDE.min(minimap.width.max(minimap.height));
    let (width, height) = if across >= down {
        (side, side * down / across.max(1))
    } else {
        (side * across / down, side)
    };
    let (width, height) = (width.min(minimap.width), height.min(minimap.height));
    if width == 0 || height == 0 {
        return None;
    }
    let pixels: Vec<u8> = minimap
        .pixels
        .chunks(minimap.width)
        .take(height)
        .flat_map(|row| &row[..width])
        .flat_map(|&colour| palette.0[usize::from(colour)])
        .collect();
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    (width, &pixels).hash(&mut hasher);
    let name = format!("ta-{:016x}.png", hasher.finish());
    let file = cache.join(&name);
    if file.is_file() {
        coilbox_thumb_cache::touch(&file);
        return Some(name);
    }
    // Written under a name of its own and then renamed, so that a write cut
    // short, or another thread's, is never taken for the picture.
    static WRITTEN: AtomicUsize = AtomicUsize::new(0);
    let part = cache.join(format!(
        "{name}.{}-{}.tmp",
        std::process::id(),
        WRITTEN.fetch_add(1, Ordering::Relaxed)
    ));
    let stride = width * 3;
    write_png(
        &part,
        (width as u32, height as u32),
        png::ColorType::Rgb,
        png::BitDepth::Eight,
        |y, row| {
            row.copy_from_slice(&pixels[y as usize * stride..][..stride]);
            Ok(())
        },
    )
    .and_then(|()| std::fs::rename(&part, &file).map_err(|e| e.to_string()))
    .inspect_err(|_| {
        let _ = std::fs::remove_file(&part);
    })
    .ok()?;
    Some(name)
}

/// Makes `<parent>/<name>` from the map at `map` in the folder `from`,
/// or in its mission archive `archive`. `models` names the features to make of
/// TA's own models, as [`Stand::own`](ta_place::Stand::own) has them. Nothing is
/// left behind if it fails.
#[allow(clippy::too_many_arguments)]
pub fn import<'a>(
    parent: &Path,
    name: &str,
    from: impl Into<Source<'a>>,
    map: &str,
    archive: Option<&str>,
    choice: Fit,
    models: &[String],
    progress: &dyn Fn(Progress),
) -> Result<Imported, String> {
    let at = |stage, done| progress(Progress { stage, done });
    at(Stage::Read, 0.0);
    let from = from.into();
    let install = from.open()?;
    let held = mission(&install, from.folder, archive)?;
    let files = Files {
        install: &install,
        mission: held.as_ref(),
    };
    let mut read_map = Map::read(&read(&files, map)?).map_err(|e| format!("{map}: {e}"))?;
    let defs = ta_place::feature_defs(&files)?;
    let ota = ota(&files, map);
    ta_overlap::settle(&mut read_map, &defs, ota.as_ref());
    let (width, height) = (read_map.width / 2 * TILE, read_map.height / 2 * TILE);
    let reader = |path: &str| files.read(path);
    let mut ground = CorrectedGround::new(&read_map, &reader, GroundOptions::default())
        .map_err(|e| format!("{map}: {e}"))?;
    let fitted = fitted(width, height, ground.north_strip(), choice)?;
    check_picture_size((fitted.across.size as u32, fitted.down.size as u32))?;
    let world = world(&files, ota.as_ref(), &read_map, &defs);
    let mut arts = ta_marks::read(&files, &read_map, &world, &defs);
    let mut places = ta_place::places(&read_map, &defs, &arts, ota.as_ref(), &fitted);
    let details = details(install.game(), ota.as_ref());
    let in_space = details
        .planet
        .as_deref()
        .is_some_and(|planet| planet.eq_ignore_ascii_case("metal"));
    let sea_level = read_map.sea_level.min(255);
    let mut sea = Sea::new(sea_level, ota.as_ref());
    at(Stage::Read, 1.0);

    let mut space = false;
    let mut moved = Vec::new();
    let (texture, heightmap, metalmap, typemap, shinemap, mark_pictures, painted, missing, folder) =
        in_new_folder(parent, name, |folder| {
            let texture = folder.join("texture.png");
            space = survey(&mut ground, &mut sea, sea_level)?;
            let spots = places.spots.iter_mut().map(|spot| (spot.x, &mut spot.z));
            let vents = places.vents.iter_mut().map(|vent| (vent.x, &mut vent.z));
            let marks = places.ground_marks.iter_mut();
            let marks = marks.map(|mark| (mark.x, &mut mark.z));
            for (x, z) in spots.chain(vents).chain(marks) {
                *z += with_ground(&ground, &fitted, x, *z);
            }
            let scenery = ta_place::scenery(&read_map, &defs, &fitted).places;
            moved = scenery
                .into_iter()
                .map(|at| Moved {
                    x: at.x,
                    z: at.z,
                    by: with_ground(&ground, &fitted, at.x, at.z),
                })
                .filter(|moved| moved.by != 0.0)
                .collect();
            let speckled = install.game() == Game::TotalAnnihilation;
            write_texture(&texture, &mut ground, speckled, &fitted, &sea, &|done| {
                at(Stage::Ground, done)
            })?;
            if sea.water().is_some_and(|water| water.lava) {
                write_bar_lava(folder)?;
            }
            if sea.water().is_some() {
                write_new(folder, FLAT_WATER, flat_water()?)?;
                write_new(folder, STILL_WATER, STILL_WATER_GLSL)?;
            }
            if in_space {
                write_new(folder, ta_sky::SPACE_FILE, ta_sky::space())?;
            }
            write_new(folder, &format!("maps/{FLAT_DETAIL}"), flat_detail()?)?;
            let heightmap = folder.join("heightmap.png");
            write_heightmap(&heightmap, &ground, &fitted)?;
            let cells = |file: &str, bytes: Option<&Vec<u8>>| {
                bytes
                    .map(|bytes| write_cells(&folder.join(file), &fitted, bytes))
                    .transpose()
            };
            let metalmap = cells("metalmap.png", places.metal_map.as_ref())?;
            let types = if sea.water().is_some_and(|water| water.lava) {
                let void = places.type_map.as_deref();
                Some(lava_types(&ground, &fitted, read_map.sea_level, void))
            } else {
                places.type_map.clone()
            };
            let typemap = cells("typemap.png", types.as_ref())?;
            if typemap.is_some() {
                placer::write_ours(
                    folder,
                    UNBUILDABLE,
                    UNBUILDABLE_LUA,
                    &mut Placement::default(),
                )?;
                placer::write_handlers(folder)?;
            }
            let shine = ta_metal::shine(&files, &read_map, &world, &ground, &fitted)?;
            let shinemap = cells("shinemap.png", shine.as_ref())?;
            let painted = ta_models::marks(&files, &read_map, &world, &defs, models, &mut arts);
            let mark_pictures = arts.write(folder)?;
            if let Some(paint) = sea.painted_for() {
                let names = ta_models::names(&read_map, &defs);
                let of_sea = ta_place::of_sea(&read_map, &defs)
                    .iter()
                    .filter_map(|name| {
                        let own = names.get(name).and_then(|own| painted.get(own));
                        let picture = match own {
                            Some(mark) => &mark.picture,
                            None => &arts.get(name)?.name,
                        };
                        mark_pictures.get(picture).cloned()
                    })
                    .collect();
                let paint = paint.clone();
                ta_marks::write_sea(folder, &SeaMarks { paint, of_sea })?;
            }
            let missing =
                ta_models::write(folder, &files, &read_map, &world, &defs, models, &painted)?;
            at(Stage::Ground, 1.0);
            let folder = folder.to_path_buf();
            Ok((
                texture,
                heightmap,
                metalmap,
                typemap,
                shinemap,
                mark_pictures,
                painted,
                missing,
                folder,
            ))
        })?;

    let (units_across, units_down) = fitted.units();
    let level = sea_level as i32;
    let kingdoms = install.game() == Game::Kingdoms;
    Ok(Imported {
        kingdoms,
        folder,
        texture,
        heightmap,
        width: units_across,
        height: units_down,
        offset_x: fitted.across.offset as i32,
        offset_z: fitted.down.offset as i32,
        min_height: -level,
        max_height: 255 - level,
        starts: places.starts,
        spots: places.spots,
        vents: places.vents,
        ground_marks: places.ground_marks,
        mark_pictures,
        unread_marks: arts.unread,
        painted,
        moved,
        unread_models: missing.models,
        no_flames: missing.flames,
        weather: places.weather,
        metalmap,
        typemap,
        shinemap,
        void: places.type_map.is_some(),
        water: sea.water(),
        dropped: places.dropped,
        name: details.name,
        description: details.description,
        planet: if kingdoms {
            Some(world).filter(|world| !world.is_empty())
        } else {
            details.planet
        },
        space,
        sky_box: in_space.then_some(ta_sky::SPACE),
    })
}

/// The scenery of the map at `map`, placed as [`import`] with the same fit
/// places everything else, without correcting the ground.
pub fn scenery<'a>(
    from: impl Into<Source<'a>>,
    map: &str,
    archive: Option<&str>,
    choice: Fit,
) -> Result<Scenery, String> {
    let from = from.into();
    let install = from.open()?;
    let held = mission(&install, from.folder, archive)?;
    let files = Files {
        install: &install,
        mission: held.as_ref(),
    };
    let mut read_map = Map::read(&read(&files, map)?).map_err(|e| format!("{map}: {e}"))?;
    let (width, height) = (read_map.width / 2 * TILE, read_map.height / 2 * TILE);
    let fitted = fitted(width, height, read_map.north_strip(), choice)?;
    let defs = ta_place::feature_defs(&files)?;
    let ota = ota(&files, map);
    ta_overlap::settle(&mut read_map, &defs, ota.as_ref());
    let world = world(&files, ota.as_ref(), &read_map, &defs);
    let mut found = ta_place::scenery(&read_map, &defs, &fitted);
    let mut placed: Vec<BTreeMap<&str, usize>> = vec![BTreeMap::new(); found.kinds.len()];
    for at in &found.places {
        if let Some(own) = &at.own {
            *placed[at.kind].entry(own).or_default() += 1;
        }
    }
    let wanted = placed.iter().flat_map(BTreeMap::keys).copied().collect();
    let seen = ta_models::seen(&files, &read_map, &world, &defs, &wanted);
    for (kind, placed) in found.kinds.iter_mut().zip(&placed) {
        kind.picture = placed
            .iter()
            .filter_map(|(own, count)| Some((count, seen.get(*own)?)))
            .max_by_key(|(count, _)| *count)
            .and_then(|(_, picture)| coilbox_3do_convert::encode_sheet(picture))
            .map(|png| format!("data:image/png;base64,{}", crate::base64_encode(&png)));
    }
    // What the import could not make is not offered.
    for at in &mut found.places {
        at.own.take_if(|own| !seen.contains_key(own));
    }
    Ok(found)
}

fn fitted(width: usize, height: usize, north: usize, choice: Fit) -> Result<Fitted, String> {
    ta_fit::fit(width, height, north, choice)
        .ok_or_else(|| "This map is too small to crop. Pad it instead.".to_string())
}

/// How far south a thing at a place in the new map has to move to stay with the
/// art, where [`survey`] raised the ground under it. In mirrored ground that is north.
fn with_ground(ground: &CorrectedGround, fitted: &Fitted, x: f64, z: f64) -> f64 {
    let pixel = |at: f64| at.max(0.0) as usize;
    let row = fitted.down.pixel(pixel(z));
    let by = f64::from(ground.moved_south(fitted.across.pixel(pixel(x)), row));
    if fitted.down.pixel(pixel(z) + 1) < row {
        -by
    } else {
        by
    }
}

/// TA has no detail texture, and a map that names none gets the engine's grain.
/// The ground shader adds `texture * 2 - 1` to the art (`SMFFragProg.glsl`), so
/// grey 127 is within half a level of adding nothing. It is the engine's own
/// stand-in for a detail texture it cannot read (`SMFReadMap.cpp`).
pub(crate) fn flat_detail() -> Result<Vec<u8>, String> {
    flat_png((1, 1), [127; 3])
}

/// The engine bends what is under water by the slopes in its water's normal map,
/// so this one, which `taProject.ts` names, is level.
pub(crate) fn flat_water() -> Result<Vec<u8>, String> {
    flat_png((4, 4), [128, 128, 255])
}

/// Writes `bytes` to `path` in the new project `folder`.
fn write_new(folder: &Path, path: &str, bytes: impl AsRef<[u8]>) -> Result<(), String> {
    let file = folder.join(path);
    std::fs::create_dir_all(file.parent().unwrap_or(folder))
        .and_then(|()| std::fs::write(&file, bytes))
        .map_err(|e| format!("could not write {path}: {e}"))
}

/// The engine runs the gadget because every lava map has a type map, and so the
/// handlers written with it.
fn write_bar_lava(folder: &Path) -> Result<(), String> {
    write_new(folder, BAR_LAVA, ta_water::BAR_LAVA)?;
    placer::write_ours(
        folder,
        BAR_LAVA_GADGET,
        BAR_LAVA_GADGET_LUA,
        &mut Placement::default(),
    )
}

/// What the art of some ground shows, before any of it is raised.
pub(crate) struct Look {
    columns: usize,
    heights: Vec<u16>,
    /// The average colour of each square of [`SQUARE`] pixels.
    art: Vec<[u8; 3]>,
    /// A pixel in every 7 each way, with the ground's height there and its square.
    /// TA's tiles are 32 across, so a step that divides them would see the same few
    /// pixels of each.
    seen: Vec<([u8; 3], f32, u32)>,
}

impl Look {
    pub fn at(ground: &mut CorrectedGround) -> Result<Self, String> {
        const STEP: usize = 7;
        let (width, height) = ground.size();
        let across = width / SQUARE;
        let mut art = Vec::with_capacity(across * height / SQUARE);
        let mut seen = Vec::new();
        let mut band = Vec::new();
        for top in (0..height).step_by(BAND as usize) {
            let end = height.min(top + BAND as usize);
            band.resize((end - top) * width * 3, 0);
            ground
                .even_rows(top..end, &mut band)
                .map_err(|e| e.to_string())?;
            let (pixels, _) = band.as_chunks::<3>();
            for rows in pixels.chunks_exact(width * SQUARE) {
                art.extend((0..across).map(|square| {
                    let mut sum = [0; 3];
                    for row in rows.chunks_exact(width) {
                        for pixel in &row[square * SQUARE..][..SQUARE] {
                            for (sum, &value) in sum.iter_mut().zip(pixel) {
                                *sum += usize::from(value);
                            }
                        }
                    }
                    sum.map(|sum| (sum / (SQUARE * SQUARE)) as u8)
                }));
            }
            for z in (top..end).filter(|z| z % STEP == 0) {
                let row = &pixels[(z - top) * width..][..width];
                let row = row.iter().enumerate().step_by(STEP);
                seen.extend(row.map(|(x, &pixel)| {
                    let square = z / SQUARE * across + x / SQUARE;
                    (pixel, ground.height_at(x as f32, z as f32), square as u32)
                }));
            }
        }
        Ok(Self {
            columns: ground.samples().0,
            heights: ground.heights().to_vec(),
            art,
            seen,
        })
    }

    pub fn shore(&self, level: u32) -> Shore<'_> {
        Shore {
            level: level as f32,
            columns: self.columns,
            heights: self.heights.clone(),
            art: &self.art,
        }
    }

    /// Shows `sea` the art under water that is not land by `colours`.
    pub fn count(&self, level: u32, colours: Option<&Colours>, sea: &mut Sea) {
        let land = self.shore(level).land(colours);
        for &(pixel, height, square) in &self.seen {
            if !land[square as usize] {
                sea.count(height, pixel);
            }
        }
    }

    fn mostly_space(&self) -> bool {
        let dark = self
            .seen
            .iter()
            .filter(|(pixel, ..)| pixel.iter().all(|&part| part < SPACE_BELOW));
        dark.count() * 2 > self.seen.len()
    }
}

/// Shows `sea` the art under water, and then raises the shore and the floor. Returns
/// whether the art is mostly space.
fn survey(ground: &mut CorrectedGround, sea: &mut Sea, level: u32) -> Result<bool, String> {
    let look = Look::at(ground)?;
    let mut seen = Seen::default();
    look.shore(level).count(&mut seen);
    let colours = seen.colours();
    look.count(level, colours.as_ref(), sea);
    sea.settle();
    raise_shore(ground, sea, level, &look, colours.as_ref(), Edges::Free)?;
    Ok(look.mostly_space())
}

/// Raises the land that [`Shore`] finds under water in `look`, which is of this
/// ground, and the floor where it is steep or deep. `sea` has to be settled.
pub(crate) fn raise_shore(
    ground: &mut CorrectedGround,
    sea: &Sea,
    level: u32,
    look: &Look,
    colours: Option<&Colours>,
    edges: Edges,
) -> Result<(), String> {
    let shore = look.shore(level);
    let land = shore.land(colours);
    let mut raised = shore.raise(&land, sea, edges);
    sea.level_floor(look.columns, &mut raised, edges);
    ground.lift(raised);
    if sea.painted_for().is_some() {
        mend_shore(ground, sea, level, colours, edges)?;
    }
    Ok(())
}

/// Raises the cells at the shore that the engine would still draw in the wrong
/// colours (#6589). The art moves with them, so the shore stays where TA draws it.
fn mend_shore(
    ground: &mut CorrectedGround,
    sea: &Sea,
    level: u32,
    colours: Option<&Colours>,
    edges: Edges,
) -> Result<(), String> {
    let (width, height) = ground.size();
    let samples = ground.heights().len();
    let columns = ground.samples().0;
    let every = || (0..height).step_by(BAND as usize);
    let mut tops: Vec<usize> = every().collect();
    let mut band = Vec::new();
    // Once to bring deep ground up to where the art shows whether it is land, once to
    // raise that, and once for what the moved art then shows.
    for _ in 0..3 {
        let mut wrong = Vec::new();
        for &top in &tops {
            let end = height.min(top + BAND as usize);
            band.resize((end - top) * width * 3, 0);
            ground
                .even_rows(top..end, &mut band)
                .map_err(|e| e.to_string())?;
            let pixels = band.as_chunks::<3>().0;
            let at = |x: usize, z: usize| ground.height_at(x as f32, z as f32);
            let found =
                ta_shore::wrong_corners(pixels, top, columns, level as f32, colours, sea, at);
            let free = |&(sample, _): &(usize, u16)| !edges.hold(columns, samples, sample);
            wrong.extend(found.into_iter().filter(free));
        }
        if wrong.is_empty() {
            break;
        }
        let mut heights = ground.heights().to_vec();
        for &(sample, to) in &wrong {
            heights[sample] = heights[sample].max(to);
        }
        sea.level_floor(columns, &mut heights, edges);
        let moved = |&top: &usize| {
            let first = top / SPACING * columns;
            let last = (height.min(top + BAND as usize) / SPACING + 1) * columns;
            ground.heights()[first..last] != heights[first..last]
        };
        tops = every().filter(moved).collect();
        ground.lift(heights);
    }
    Ok(())
}

/// The colour type of a ground picture this size. `mapcompile` turns RGB into
/// RGBA, which took a 20480 square picture from 1.8 GB of memory to 3.1 GB, and
/// before SpringMapConvNG 1.4.4 crashed on more than 2^30 bytes of RGB.
fn texture_colour(width: usize, height: usize) -> png::ColorType {
    if width * height * 3 > 1 << 30 {
        png::ColorType::Rgba
    } else {
        png::ColorType::Rgb
    }
}

/// Writes the ground picture. `speckled` is whether it is TA's dithered art, which
/// [`coilbox_ta::fit_blocks`] gets through the map format, and not a JPG of TA: Kingdoms.
fn write_texture(
    path: &Path,
    ground: &mut CorrectedGround,
    speckled: bool,
    fitted: &Fitted,
    sea: &Sea,
    progress: &dyn Fn(f64),
) -> Result<(), String> {
    let (width, height) = (fitted.across.size, fitted.down.size);
    let source_stride = ground.size().0 * 3;
    let columns: Vec<usize> = (0..width).map(|x| fitted.across.pixel(x) * 3).collect();
    let elmos = |&height: &u16| f32::from(height) / f32::from(ta_water::ELMO);
    let heights: Vec<f32> = ground.heights().iter().map(elmos).collect();
    let slopes = ta_water::slope_light(ground.samples().0, &heights);
    let mut band = Vec::new();
    // The rows being written, which `fit_blocks` needs whole blocks of.
    let mut painted = Vec::new();
    let colour = texture_colour(width, height);
    let (channels, stride) = (colour.samples(), width * colour.samples());
    write_png(
        path,
        (width as u32, height as u32),
        colour,
        png::BitDepth::Eight,
        |y, row| {
            if y % BAND == 0 {
                progress(f64::from(y) / height as f64);
                // The rows of the TA map that these take from.
                let rows =
                    (y as usize..height.min((y + BAND) as usize)).map(|y| fitted.down.pixel(y));
                let first = rows.clone().min().unwrap_or(0);
                painted.resize(rows.len() * stride, 0);
                let end = rows.clone().max().map_or(0, |last| last + 1);
                band.resize((end - first) * source_stride, 0);
                ground
                    .rows(first..end, &mut band)
                    .map_err(|e| e.to_string())?;
                for (z, out) in rows.zip(painted.chunks_exact_mut(stride)) {
                    let source = &band[(z - first) * source_stride..];
                    for (out, &from) in out.chunks_exact_mut(channels).zip(&columns) {
                        let mut pixel = [source[from], source[from + 1], source[from + 2]];
                        let (x, z) = ((from / 3) as f32, z as f32);
                        let slope = || ground.between(x, z, |sample| slopes[sample]);
                        sea.paint(ground.height_at(x, z), slope, &mut pixel);
                        out[..3].copy_from_slice(&pixel);
                        out[3..].fill(255);
                    }
                }
                if speckled {
                    coilbox_ta::fit_blocks(&mut painted, width, channels);
                }
            }
            row.copy_from_slice(&painted[(y % BAND) as usize * stride..][..stride]);
            Ok(())
        },
    )
}

fn write_heightmap(path: &Path, ground: &CorrectedGround, fitted: &Fitted) -> Result<(), String> {
    let (columns, rows) = (
        fitted.across.size / SPACING + 1,
        fitted.down.size / SPACING + 1,
    );
    let (source_columns, _) = ground.samples();
    let heights = ground.heights();
    let across: Vec<usize> = (0..columns)
        .map(|x| fitted.across.sample(x, SPACING))
        .collect();
    write_png(
        path,
        (columns as u32, rows as u32),
        png::ColorType::Grayscale,
        png::BitDepth::Sixteen,
        |y, row| {
            let line = fitted.down.sample(y as usize, SPACING) * source_columns;
            // PNG holds a 16-bit sample high byte first.
            for (out, &x) in row.as_chunks_mut::<2>().0.iter_mut().zip(&across) {
                *out = heights[line + x].to_be_bytes();
            }
            Ok(())
        },
    )
}

/// The terrain type map `void`, with [`LAVA`] over each cell that is partly
/// under the sea level (#6550). Only aircraft cross lava in TA, and the engine lets
/// everything that floats or wades into any sea.
fn lava_types(
    ground: &CorrectedGround,
    fitted: &Fitted,
    level: u32,
    void: Option<&[u8]>,
) -> Vec<u8> {
    let (width, height) = (fitted.across.size / 16, fitted.down.size / 16);
    let (columns, _) = ground.samples();
    // A height of 1 is 257 in a heightmap whose 65535 is 255.
    let under = |x: usize, y: usize| {
        let at = fitted.down.sample(y, SPACING) * columns + fitted.across.sample(x, SPACING);
        u32::from(ground.heights()[at]) < level * 257
    };
    (0..width * height)
        .map(|cell| {
            // A cell is two squares of the heightmap wide, so three samples.
            let (x, y) = (cell % width * 2, cell / width * 2);
            match void.map_or(0, |void| void[cell]) {
                0 if (y..=y + 2).any(|y| (x..=x + 2).any(|x| under(x, y))) => LAVA,
                kind => kind,
            }
        })
        .collect()
}

/// Writes a grey picture of one byte for each 16 pixels of the ground, and
/// answers where.
fn write_cells(path: &Path, fitted: &Fitted, bytes: &[u8]) -> Result<PathBuf, String> {
    let (width, height) = (fitted.across.size / 16, fitted.down.size / 16);
    write_png(
        path,
        (width as u32, height as u32),
        png::ColorType::Grayscale,
        png::BitDepth::Eight,
        |y, row| {
            row.copy_from_slice(&bytes[y as usize * width..][..width]);
            Ok(())
        },
    )?;
    Ok(path.to_path_buf())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use coilbox_springlua::SpringLua;

    const SEA: u32 = 75;

    /// A made up game's folder, deleted when the test ends.
    pub(crate) fn temp_dir(tag: &str) -> PathBuf {
        let dir = crate::test_dir::temp_dir(&format!("coilbox-mapconv-ta-{tag}-"));
        std::fs::create_dir_all(dir.join("game/maps")).unwrap();
        std::fs::create_dir_all(dir.join("game/palettes")).unwrap();
        // Colour n is grey n.
        let palette: Vec<u8> = (0..=255u8).flat_map(|n| [n, n, n, 0]).collect();
        std::fs::write(dir.join("game/palettes/palette.pal"), palette).unwrap();
        dir
    }

    /// A TA map of `tiles` by `tiles` ground tiles. Each column of tiles is one
    /// grey, ten times its number, and `height` gives each cell's height.
    pub(crate) fn tnt(tiles: usize, height: impl Fn(usize, usize) -> u8) -> Vec<u8> {
        let cells = tiles * 2;
        let mut out = vec![0; 64];
        let grid = out.len();
        for i in 0..tiles * tiles {
            out.extend(((i % tiles) as u16).to_le_bytes());
        }
        let attributes = out.len();
        for i in 0..cells * cells {
            out.extend([height(i % cells, i / cells), 0xff, 0xff, 0]);
        }
        let graphics = out.len();
        for tile in 0..tiles {
            out.extend([(tile * 10) as u8; 1024]);
        }
        let header = [
            0x2000,
            cells as u32,
            cells as u32,
            grid as u32,
            attributes as u32,
            graphics as u32,
            tiles as u32,
            0,
            0,
            SEA,
            0,
            0,
        ];
        for (at, value) in header.into_iter().enumerate() {
            out[at * 4..at * 4 + 4].copy_from_slice(&value.to_le_bytes());
        }
        out
    }

    pub(crate) fn put(dir: &Path, path: &str, bytes: impl AsRef<[u8]>) {
        std::fs::write(dir.join("game").join(path), bytes).unwrap();
    }

    fn run(dir: &Path, map: &str, fit: Fit) -> Result<Imported, String> {
        import(dir, "Made", &dir.join("game"), map, None, fit, &[], &|_| {})
    }

    #[test]
    fn a_ground_picture_too_big_for_the_compiler_as_rgb_is_rgba() {
        // The biggest that compiled as RGB, and the smallest that crashed.
        assert_eq!(texture_colour(18432, 18432), png::ColorType::Rgb);
        assert_eq!(texture_colour(19456, 18432), png::ColorType::Rgba);
    }

    #[test]
    fn a_map_is_listed_from_its_ota() {
        let dir = temp_dir("list");
        put(&dir, "maps/b.tnt", tnt(40, |_, _| 0));
        put(
            &dir,
            "maps/b.ota",
            "[GlobalHeader]\n{\n\tmissionname=Alpha;\n\tnumplayers=2, 3;\n}\n",
        );
        // No `.ota`, and a bad tile number.
        let mut bad = tnt(64, |_, _| 0);
        bad[64] = 0xff;
        put(&dir, "maps/Zulu.tnt", bad);
        put(&dir, "maps/broken.tnt", [1, 2, 3]);

        let listing = list(&dir.join("game"), None).unwrap();
        let found: Vec<_> = listing
            .maps
            .iter()
            .map(|m| (m.name.as_str(), m.players.as_deref(), m.needs_fit))
            .collect();
        assert_eq!(
            found,
            [("Alpha", Some("2, 3"), true), ("Zulu", None, false)]
        );
        assert_eq!(listing.maps[0].pad, (4, 4));
        assert_eq!(listing.maps[0].crop, Some((2, 2)));
        assert_eq!(listing.unread, 1);
        assert!(listing.reason.unwrap().contains("broken.tnt"));

        let error = run(&dir, "maps/Zulu.tnt", Fit::Pad).unwrap_err();
        assert!(error.contains("Zulu.tnt"), "{error}");
        assert!(!dir.join("Made").exists());
    }

    #[test]
    fn a_thumbnail_is_renamed_into_place() {
        let dir = temp_dir("thumb");
        let summary = MapSummary {
            game: Game::TotalAnnihilation,
            width: 64,
            height: 64,
            sea_level: 0,
            minimap: Some(coilbox_ta::Minimap {
                width: 252,
                height: 252,
                pixels: vec![7; 252 * 252],
            }),
        };
        let name = thumbnail(&summary, &Palette([[9; 3]; 256]), &dir).unwrap();
        let written: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .filter(|file| file != "game")
            .collect();
        assert_eq!(written, std::slice::from_ref(&name));
        assert!(image::open(dir.join(name)).is_ok());
    }

    /// A map in a folder of its own, with a feature of its own, and a game
    /// folder that has another of that name.
    #[test]
    fn a_loose_map_takes_what_it_lacks_from_the_game() {
        let dir = temp_dir("loose");
        std::fs::create_dir_all(dir.join("game/features")).unwrap();
        let tree = |what: &str| format!("[tree]{{category={what};footprintx=1;footprintz=1;}}");
        put(&dir, "features/a.tdf", tree("rocks"));
        put(&dir, "maps/other.tnt", tnt(40, |_, _| 0));
        let loose = dir.join("loose");
        std::fs::create_dir_all(loose.join("maps")).unwrap();
        std::fs::create_dir_all(loose.join("features")).unwrap();
        std::fs::write(loose.join("maps/mine.tnt"), tnt(40, |_, _| 0)).unwrap();
        std::fs::write(loose.join("features/z.tdf"), tree("trees")).unwrap();

        let alone = list(&loose, None).unwrap();
        assert_eq!(alone.maps.len(), 1);
        assert!(alone.needs_game);

        let game = dir.join("game");
        let games = [dir.join("missing"), loose.clone(), game.clone()];
        assert_eq!(game_for(&loose, &games).unwrap(), Some(game.clone()));
        assert_eq!(game_for(&loose, &games[..2]).unwrap(), None);
        // A game folder needs no other, and neither does one with no map.
        assert_eq!(game_for(&game, &games).unwrap(), None);
        assert_eq!(game_for(&dir, &games).unwrap(), None);

        let from = Source {
            folder: &loose,
            game: Some(&game),
        };
        let listing = list(from, None).unwrap();
        let paths: Vec<_> = listing.maps.iter().map(|m| m.path.as_str()).collect();
        assert_eq!(paths, ["maps/mine.tnt"]);
        assert!(!listing.needs_game);
        let install = from.open().unwrap();
        let files = Files {
            install: &install,
            mission: None,
        };
        let defs = ta_place::feature_defs(&files).unwrap();
        assert_eq!(defs["tree"].category, "trees");

        let path = "maps/mine.tnt";
        import(&dir, "Made", from, path, None, Fit::Pad, &[], &|_| {}).unwrap();
    }

    #[test]
    fn a_folder_with_no_maps_lists_none() {
        let dir = temp_dir("none");
        assert!(list(&dir.join("game"), None).unwrap().maps.is_empty());
    }

    #[test]
    fn a_padded_map_mirrors_art_and_heights_over_the_same_line() {
        let dir = temp_dir("pad");
        // 1280px square, with a hill near the west edge.
        put(
            &dir,
            "maps/hill.tnt",
            tnt(40, |x, _| if x < 4 { 100 } else { 0 }),
        );
        let made = run(&dir, "maps/hill.tnt", Fit::Pad).unwrap();
        assert_eq!((made.width, made.height), (4, 4));
        assert_eq!((made.offset_x, made.offset_z), (384, 384));
        assert_eq!((made.min_height, made.max_height), (-75, 180));
        assert_eq!(made.name, None);

        let texture = image::open(&made.texture).unwrap().into_rgb8();
        assert_eq!(texture.dimensions(), (2048, 2048));
        for x in 0..384 {
            assert_eq!(
                texture.get_pixel(383 - x, 1000),
                texture.get_pixel(384 + x, 1000),
                "{x}"
            );
        }
        let heightmap = image::open(&made.heightmap).unwrap().into_luma16();
        assert_eq!(heightmap.dimensions(), (257, 257));
        for x in 1..48 {
            assert_eq!(
                heightmap.get_pixel(48 - x, 100),
                heightmap.get_pixel(48 + x, 100),
                "{x}"
            );
        }
        assert!(heightmap.get_pixel(48, 100).0[0] > 90 * 257);
    }

    #[test]
    fn scenery_is_placed_by_the_offset_the_import_gives() {
        // A cliff at the north edge leaves a strip with no art, which a crop
        // takes off first.
        let dir = temp_dir("scenery");
        let mut tnt = tnt(72, |_, y| if y < 6 { 200 } else { 80 });
        // Feature 0 at cell (40, 40).
        let cell = |at: usize| u32::from_le_bytes(tnt[at..at + 4].try_into().unwrap()) as usize;
        let (cells, attributes) = (cell(4), cell(16));
        let at = attributes + (40 * cells + 40) * 4 + 1;
        tnt[at..at + 2].copy_from_slice(&0u16.to_le_bytes());
        let names = tnt.len() as u32;
        tnt.extend(0u32.to_le_bytes());
        tnt.extend(b"oak\0");
        tnt.resize(names as usize + 132, 0);
        tnt[28..32].copy_from_slice(&1u32.to_le_bytes());
        tnt[32..36].copy_from_slice(&names.to_le_bytes());
        put(&dir, "maps/trees.tnt", tnt);
        std::fs::create_dir_all(dir.join("game/features")).unwrap();
        put(&dir, "features/oak.tdf", "[oak]{category=trees;}");

        let made = run(&dir, "maps/trees.tnt", Fit::Crop).unwrap();
        let found = scenery(&dir.join("game"), "maps/trees.tnt", None, Fit::Crop).unwrap();
        assert!(made.offset_z < -16, "no strip: {}", made.offset_z);
        let middle = 40.0 * 16.0 + 8.0;
        assert_eq!(
            (found.places[0].x, found.places[0].z),
            (
                middle + f64::from(made.offset_x),
                middle + f64::from(made.offset_z)
            )
        );
    }

    #[test]
    fn a_cropped_map_is_moved_back_by_its_offset() {
        let dir = temp_dir("crop");
        put(&dir, "maps/flat.tnt", drained(tnt(40, |_, _| 0)));
        let made = run(&dir, "maps/flat.tnt", Fit::Crop).unwrap();
        assert_eq!((made.width, made.height), (2, 2));
        // 256px over: 32 hidden across and 128 down, and the rest from both ends.
        assert_eq!((made.offset_x, made.offset_z), (-112, -64));
        let texture = image::open(&made.texture).unwrap().into_rgb8();
        assert_eq!(texture.dimensions(), (1024, 1024));
        // Column 112 of the TA map is in the fourth tile.
        assert_eq!(texture.get_pixel(0, 0).0, [30; 3]);
    }

    /// The strip at the north keeps the sea it has, beside a hill with no art there.
    #[test]
    fn the_sea_at_the_north_edge_is_not_mirrored_over() {
        let dir = temp_dir("north");
        let hill = |x: usize, z: usize| match (x, z) {
            (0..64, 0..8) => 0,
            _ => 120,
        };
        put(&dir, "maps/north.tnt", tnt(64, hill));
        let made = run(&dir, "maps/north.tnt", Fit::Pad).unwrap();
        assert_eq!((made.width, made.height, made.offset_z), (4, 4, 0));
        let heights = image::open(&made.heightmap).unwrap().into_luma16();
        let under = |x, z| u32::from(heights.get_pixel(x, z).0[0]) < SEA * 257;
        assert!((0..12).all(|z| under(20, z)), "the sea is gone");
        assert!((0..12).all(|z| !under(200, z)), "the hill is gone");
    }

    #[test]
    fn what_stands_on_a_raised_sea_floor_moves_with_the_art() {
        let dir = temp_dir("moved");
        std::fs::create_dir_all(dir.join("game/features")).unwrap();
        let defs = "[coral]{category=corals;filename=a;}\
                    [ore]{metal=200;indestructible=1;}[pit]{geothermal=1;}";
        put(&dir, "features/a.tdf", defs);
        // A sea 75 deep in the west, whose floor the import raises to 52.
        let shore = tnt(64, |x, _| if x < 64 { 0 } else { 200 });
        let at = [(10, 60, 0), (100, 60, 0), (20, 60, 1), (30, 60, 2)];
        let map = with_features(shore, 128, &["coral", "ore", "pit"], &at);
        put(&dir, "maps/deep.tnt", map);
        let made = run(&dir, "maps/deep.tnt", Fit::Pad).unwrap();
        let place = |x: f64| x * 16.0 + 8.0;
        // Half of the 23 it was raised. The coral on land stays.
        let moved = Moved {
            x: place(10.0),
            z: place(60.0),
            by: 11.5,
        };
        assert_eq!(made.moved, [moved]);
        assert_eq!(
            (made.spots[0].x, made.spots[0].z),
            (place(20.0), place(60.0) + 11.5)
        );
        assert_eq!(
            (made.vents[0].x, made.vents[0].z),
            (place(30.0), place(60.0) + 11.5)
        );
    }

    #[test]
    fn scenery_in_mirrored_ground_moves_the_other_way() {
        let dir = temp_dir("mirrored");
        std::fs::create_dir_all(dir.join("game/features")).unwrap();
        put(
            &dir,
            "features/a.tdf",
            "[coral]{category=corals;filename=a;}",
        );
        let map = with_features(tnt(40, |_, _| 0), 80, &["coral"], &[(40, 5, 0)]);
        put(&dir, "maps/deep.tnt", map);
        let made = run(&dir, "maps/deep.tnt", Fit::Pad).unwrap();
        let north = f64::from(made.offset_z);
        let by: Vec<_> = made.moved.iter().map(|at| (at.z - north, at.by)).collect();
        assert_eq!(by, [(88.0, 11.5), (-88.0, -11.5)]);
    }

    #[test]
    fn a_map_larger_than_32_by_32_is_imported() {
        let dir = temp_dir("large");
        put(&dir, "maps/seas.tnt", tnt(640, |_, _| 0));
        let made = run(&dir, "maps/seas.tnt", Fit::Pad).unwrap();
        assert_eq!((made.width, made.height), (40, 40));
    }

    #[test]
    fn an_imported_map_names_a_flat_detail_texture() {
        let dir = temp_dir("detail");
        put(&dir, "maps/flat.tnt", drained(tnt(40, |_, _| 0)));
        let made = run(&dir, "maps/flat.tnt", Fit::Pad).unwrap();
        // Where the project compiles to, with a stand-in for what it writes.
        let maps = made.folder.join("maps");
        std::fs::write(maps.join("made.smf"), b"stand-in").unwrap();
        crate::mapinfo_write::write(&crate::mapinfo_write::WriteOpts {
            out_dir: maps.to_string_lossy().into(),
            out_suffix: "made".into(),
            min_height: Some(-75.0),
            max_height: Some(180.0),
            info: Default::default(),
            seed_from: None,
            other: Vec::new(),
        })
        .unwrap();

        let src = std::fs::read_to_string(maps.join("mapinfo.lua")).unwrap();
        let info = SpringLua::new(&maps)
            .unwrap()
            .eval_expr_value(&format!("(function()\n{src}\nend)()"), "mapinfo.lua")
            .unwrap();
        assert_eq!(info["resources"]["detailTex"], FLAT_DETAIL);
        let picture = image::open(maps.join(FLAT_DETAIL)).unwrap().into_rgb8();
        assert!(picture.pixels().all(|pixel| pixel.0 == [127; 3]));
        assert!(!maps.join("mapinfo.lua.tmp").exists());
    }

    #[test]
    fn a_failed_write_leaves_no_folder() {
        let dir = temp_dir("failed");
        let failed: Result<(), String> = in_new_folder(&dir, "Made", |folder| {
            std::fs::write(folder.join("texture.png"), b"half").unwrap();
            Err("disk full".to_string())
        });
        assert_eq!(failed, Err("disk full".to_string()));
        assert!(!dir.join("Made").exists());
    }

    /// `tnt` with the sea level changed to none.
    fn drained(mut tnt: Vec<u8>) -> Vec<u8> {
        tnt[36..40].copy_from_slice(&0u32.to_le_bytes());
        tnt
    }

    fn texture(made: &Imported) -> image::RgbImage {
        image::open(&made.texture).unwrap().into_rgb8()
    }

    /// Imports `map` as a map named `name`, with its `.ota` header `ota`.
    fn with_ota(dir: &Path, name: &str, map: &[u8], ota: &str) -> Imported {
        put(dir, &format!("maps/{name}.tnt"), map);
        put(
            dir,
            &format!("maps/{name}.ota"),
            format!("[GlobalHeader]\n{{\n{ota}\n}}\n"),
        );
        let map = format!("maps/{name}.tnt");
        import(
            dir,
            name,
            &dir.join("game"),
            &map,
            None,
            Fit::Pad,
            &[],
            &|_| {},
        )
        .unwrap()
    }

    #[test]
    fn the_water_is_the_average_of_the_art_under_it() {
        let dir = temp_dir("water");
        let flat = tnt(40, |_, _| 0);
        let dry = with_ota(&dir, "dry", &drained(flat.clone()), "");
        let wet = with_ota(&dir, "wet", &flat, "planet=Red Planet;");
        assert_eq!(dry.water, None);
        let art = texture(&dry);
        // The map itself, without what Pad mirrored around it.
        let (left, top) = (dry.offset_x as u32, dry.offset_z.max(0) as u32);
        let own = art
            .enumerate_pixels()
            .filter(|(x, z, _)| (left..left + 1280).contains(x) && (top..top + 1280).contains(z));
        let (sum, count) = own.fold((0, 0), |(sum, count), (_, _, p)| {
            (sum + u64::from(p.0[0]), count + 1)
        });
        let mean = sum as f64 / f64::from(count);
        let water = wet.water.clone().unwrap();
        // Only some of the pixels are looked at.
        assert!(
            (f64::from(water.colour[0]) - mean).abs() < 3.0,
            "{} for {mean}",
            water.colour[0]
        );
        assert_eq!((water.lava, water.damage), (false, None));
        assert!(wet.folder.join(FLAT_WATER).is_file());
        assert!(!dry.folder.join(FLAT_WATER).exists());
        assert!(wet.folder.join("shaders/GLSL/BumpWaterVS.glsl").is_file());
        assert!(!dry.folder.join("shaders").exists());
    }

    #[test]
    fn a_picture_of_the_sea_is_told_from_one_of_land() {
        let dir = temp_dir("aqua");
        std::fs::create_dir_all(dir.join("game/features")).unwrap();
        std::fs::create_dir_all(dir.join("game/anims")).unwrap();
        let metal = "metal=200;indestructible=1;filename=ore;";
        let defs = format!("[Aqua]{{{metal}seqname=one;}}[ore]{{{metal}seqname=two;}}");
        put(&dir, "features/ore.tdf", defs);
        put(&dir, "anims/ore.gaf", gaf(&[("one", 90), ("two", 80)]));
        // The west half is sea. One of each lies on the wrong side.
        let shore = tnt(64, |x, _| if x < 64 { 0 } else { 200 });
        let at = [
            (10, 10, 0),
            (20, 20, 0),
            (90, 10, 0),
            (90, 20, 1),
            (90, 40, 1),
            (20, 40, 1),
        ];
        let map = with_features(shore, 128, &["aqua", "ore"], &at);
        put(&dir, "maps/shore.tnt", &map);
        let made = run(&dir, "maps/shore.tnt", Fit::Pad).unwrap();
        let sea = |made: &Imported| {
            let path = made.folder.join(ta_marks::FOLDER).join(ta_marks::SEA_FILE);
            std::fs::read(path)
                .ok()
                .map(|bytes| serde_json::from_slice::<SeaMarks>(&bytes).unwrap())
        };
        let of_sea = sea(&made).unwrap().of_sea;
        assert_eq!(Vec::from_iter(of_sea), [".marks/aqua.png"]);

        std::fs::remove_dir_all(&made.folder).unwrap();
        put(&dir, "maps/dry.tnt", drained(map));
        assert!(sea(&run(&dir, "maps/dry.tnt", Fit::Pad).unwrap()).is_none());
    }

    #[test]
    fn every_sea_comes_out_as_the_art_did() {
        let dir = temp_dir("shore");
        // The east half is a hill.
        let hill = tnt(40, |x, _| if x < 40 { 0 } else { 200 });
        let dry = with_ota(&dir, "dry", &drained(hill.clone()), "");
        let art = texture(&dry);
        for (name, ota) in [
            ("mars", "planet=Red Planet;"),
            ("metal", "planet=Metal;"),
            ("lava", "lavaworld=1;"),
        ] {
            let wet = with_ota(&dir, name, &hill, ota);
            let water = wet.water.clone().unwrap();
            let floor = texture(&wet);
            // Deep water, and the top of the hill.
            for (x, z) in [(100, 100), (200, 700), (301, 555)] {
                for channel in 0..3 {
                    let painted = f32::from(floor.get_pixel(x, z).0[channel]);
                    let lit = (painted * water.base[channel] * 210.0 / 255.0).min(255.0);
                    let cover = 0.1 + 0.1 * water.alpha;
                    let drawn = lit * (1.0 - cover) + water.tint[channel] * cover;
                    let art = f32::from(art.get_pixel(x, z).0[channel]);
                    assert!(
                        (drawn - art).abs() <= 2.0,
                        "{name} {x} {z}: {drawn} for {art}"
                    );
                }
            }
            assert_eq!(floor.get_pixel(1200, 300), art.get_pixel(1200, 300));
        }
    }

    #[test]
    fn a_lava_map_hurts_and_an_acid_one_by_what_its_ota_says() {
        let dir = temp_dir("lava");
        let flat = tnt(40, |_, _| 0);
        let damage = |name, ota| {
            let water = with_ota(&dir, name, &flat, ota).water.unwrap();
            (water.lava, water.damage)
        };
        assert_eq!(damage("core", "lavaworld=1;"), (true, Some(100.0)));
        assert_eq!(
            damage("arm", "lavaworld=1;\nwaterdoesdamage=0;\nwaterdamage=40;"),
            (true, Some(40.0))
        );
        assert_eq!(
            damage("acid", "waterdoesdamage=1;\nwaterdamage=6;"),
            (false, Some(6.0))
        );
        // TA's editor writes an amount into maps whose water is harmless.
        assert_eq!(
            damage("sea", "waterdoesdamage=0;\nwaterdamage=100;"),
            (false, None)
        );
    }

    #[test]
    fn a_map_that_is_mostly_near_black_is_of_space() {
        let dir = temp_dir("space");
        // Paints the first `columns` of 40 columns of tiles `dark`, and the rest 90.
        let space = |name, columns: usize, dark| {
            let mut map = tnt(40, |_, _| 0);
            let graphics = map.len() - 40 * 1024;
            map[graphics..].fill(90);
            map[graphics..][..columns * 1024].fill(dark);
            with_ota(&dir, name, &map, "").space
        };
        assert!(space("asteroids", 24, 15));
        assert!(!space("rock", 16, 15));
        assert!(!space("night", 40, 16));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn lava_is_a_terrain_type_of_its_own_and_acid_is_not() {
        let dir = temp_dir("lava_types");
        // The west half is sea, and its last cell slopes up to the hill. The void is a
        // cell of each.
        let shore = tnt(64, |x, _| if x < 64 { 0 } else { 200 });
        let map = with_features(shore, 128, &[], &[(10, 10, 0xfffc), (90, 10, 0xfffc)]);
        let types = |made: &Imported| {
            let picture = image::open(made.typemap.as_ref().unwrap()).unwrap();
            assert_eq!((picture.width(), picture.height()), (128, 128));
            let picture = picture.into_luma8();
            [(9, 10), (10, 10), (63, 50), (64, 50), (90, 10)]
                .map(|(x, y)| picture.get_pixel(x, y).0[0])
        };
        let lava = with_ota(&dir, "lava", &map, "lavaworld=1;");
        assert_eq!(types(&lava), [2, 1, 2, 0, 1]);
        assert!(lava.void);
        let acid = with_ota(&dir, "acid", &map, "waterdoesdamage=1;\nwaterdamage=6;");
        assert_eq!(types(&acid), [0, 1, 0, 0, 1]);
    }

    /// A section of a row of ground tiles, each of one colour.
    fn section(dir: &Path, path: &str, colours: &[u8]) {
        let count = colours.len();
        let (grid, heights) = (28, 28 + count * 2);
        let tiles = heights + count * 4 * 4;
        let words = [3, 0, count, tiles, count, 1, grid].map(|word| word as u32);
        let mut out: Vec<u8> = words.iter().flat_map(|word| word.to_le_bytes()).collect();
        out.extend((0..count).flat_map(|tile| (tile as u16).to_le_bytes()));
        out.resize(tiles, 0);
        out.extend(colours.iter().flat_map(|&colour| [colour; 1024]));
        std::fs::create_dir_all(dir.join("game").join(path).parent().unwrap()).unwrap();
        put(dir, path, out);
    }

    #[test]
    fn only_ground_of_the_metal_world_shines() {
        let dir = temp_dir("shine");
        section(&dir, "sections/Metal/Flats/a.sct", &[10, 20]);
        // The last is a picture that both worlds have.
        section(&dir, "sections/Metal/Flats/both.sct", &[40]);
        section(&dir, "sections/Mars/Flats/b.sct", &[30, 40]);
        // The north half is sea. Each column of tiles is ten times its number.
        let map = tnt(64, |_, z| if z < 64 { 0 } else { 200 });
        let map = with_features(map, 128, &[], &[(2, 100, 0xfffc)]);
        // Whether each of the first six columns shines on land, the first of them in the
        // sea, and the void.
        let shines = |made: &Imported| {
            let picture = image::open(made.shinemap.as_ref()?).unwrap().into_luma8();
            assert_eq!(picture.dimensions(), (128, 128));
            let at = |x: u32, z: u32| picture.get_pixel(x, z).0[0] == 255;
            Some((
                [0, 1, 2, 3, 4, 5].map(|x| at(x * 2, 90)),
                at(2, 20),
                at(2, 100),
            ))
        };
        let (y, n) = (true, false);
        let mixed = with_ota(&dir, "mixed", &map, "planet=Red Planet;");
        assert_eq!(shines(&mixed), Some(([n, y, y, n, n, n], n, n)));
        // Ground that is in no section is of the map's own world.
        let metal = with_ota(&dir, "metal", &map, "planet=Metal;");
        assert_eq!(shines(&metal), Some(([y, y, y, n, n, y], n, n)));
        std::fs::remove_dir_all(dir.join("game/sections/Metal")).unwrap();
        let mars = with_ota(&dir, "mars", &map, "planet=Red Planet;");
        assert_eq!(mars.shinemap, None);
        assert!(!mars.folder.join("shinemap.png").exists());
    }

    #[test]
    fn a_map_says_which_world_it_is_painted_as() {
        let dir = temp_dir("planet");
        let flat = tnt(40, |_, _| 0);
        let planet = |name, ota| with_ota(&dir, name, &flat, ota).planet;
        assert_eq!(
            planet("mars", "planet=Red Planet;").as_deref(),
            Some("Red Planet")
        );
        assert_eq!(planet("blank", "planet=;"), None);
        assert_eq!(planet("bare", ""), None);
        let metal = with_ota(&dir, "metal", &flat, "planet=Metal;");
        let sky = metal.sky_box.unwrap();
        assert!(metal.folder.join("maps").join(sky).is_file());
        assert_eq!(with_ota(&dir, "ice", &flat, "planet=Ice;").sky_box, None);
    }

    #[test]
    fn a_lava_map_puts_away_the_lava_and_acid_of_bar() {
        let dir = temp_dir("bar_lava");
        let flat = tnt(40, |_, _| 0);
        let made = with_ota(&dir, "lava", &flat, "lavaworld=1;");
        assert!(made.typemap.is_some() && !made.void);
        assert!(made.folder.join(UNBUILDABLE).exists());
        assert!(made.folder.join(BAR_LAVA_GADGET).exists());
        assert!(made.folder.join("LuaGaia/main.lua").exists());
        let lava = SpringLua::new(made.folder)
            .unwrap()
            .include_value("mapconfig/lava.lua")
            .unwrap();
        // BAR's gadget fails as it starts without a tide.
        let tide = lava["tideRhythm"][0].as_array().unwrap();
        assert_eq!(tide.len(), 3);
        // The level the gadget knows, and a tide that never leaves it.
        assert!(BAR_LAVA_GADGET_LUA.contains("NONE = -99999"));
        assert_eq!(lava["level"].as_f64(), Some(-99999.0));
        assert_eq!(tide[0].as_f64(), Some(-99999.0));
        assert_eq!(tide[1].as_f64(), Some(0.0));
        assert_eq!(lava["grow"].as_f64(), Some(0.0));
        assert_eq!(lava["damage"].as_f64(), Some(0.0));

        let acid = with_ota(&dir, "acid", &flat, "waterdoesdamage=1;\nwaterdamage=6;");
        assert!(!acid.folder.join("mapconfig/lava.lua").exists());
        assert_eq!(acid.typemap, None);
        assert!(!acid.folder.join("LuaGaia").exists());
    }

    #[test]
    fn a_map_with_nothing_under_the_sea_keeps_its_art() {
        let dir = temp_dir("above");
        let high = tnt(40, |_, _| 200);
        let drained = with_ota(&dir, "dry", &drained(high.clone()), "");
        let made = with_ota(&dir, "high", &high, "lavaworld=1;");
        assert_eq!(made.water, None);
        assert!(!made.folder.join("mapconfig/lava.lua").exists());
        assert_eq!(texture(&made), texture(&drained));
    }

    /// `tnt` of `cells` cells a side with the features `names`, one at each of
    /// `at`, given as column, row and number.
    pub(crate) fn with_features(
        mut tnt: Vec<u8>,
        cells: usize,
        names: &[&str],
        at: &[(usize, usize, u16)],
    ) -> Vec<u8> {
        let attributes = u32::from_le_bytes(tnt[16..20].try_into().unwrap()) as usize;
        for &(x, y, name) in at {
            let at = attributes + (y * cells + x) * 4 + 1;
            tnt[at..at + 2].copy_from_slice(&name.to_le_bytes());
        }
        let list = tnt.len() as u32;
        for (number, name) in names.iter().enumerate() {
            let end = tnt.len() + 132;
            tnt.extend((number as u32).to_le_bytes());
            tnt.extend(name.as_bytes());
            tnt.resize(end, 0);
        }
        tnt[28..32].copy_from_slice(&(names.len() as u32).to_le_bytes());
        tnt[32..36].copy_from_slice(&list.to_le_bytes());
        tnt
    }

    /// A `.gaf` of one raw frame a sequence, each 4 by 2 of one colour with its
    /// anchor at (1, 0) and its first pixel clear.
    pub(crate) fn gaf(sequences: &[(&str, u8)]) -> Vec<u8> {
        let played: Vec<_> = sequences
            .iter()
            .map(|(name, colour)| (*name, std::slice::from_ref(colour)))
            .collect();
        gaf_played(&played)
    }

    /// The same with a frame for each of a sequence's colours.
    pub(crate) fn gaf_played(sequences: &[(&str, &[u8])]) -> Vec<u8> {
        const FRAME: usize = 24 + 8;
        let mut out: Vec<u8> = [0x10100, sequences.len() as u32, 0]
            .into_iter()
            .flat_map(u32::to_le_bytes)
            .collect();
        let mut next = out.len() + sequences.len() * 4;
        for (_, colours) in sequences {
            out.extend((next as u32).to_le_bytes());
            next += 40 + colours.len() * (8 + FRAME);
        }
        for (name, colours) in sequences {
            out.extend((colours.len() as u16).to_le_bytes());
            out.extend([1, 0, 0, 0, 0, 0]);
            let end = out.len() + 32;
            out.extend(name.as_bytes());
            out.resize(end, 0);
            let first = out.len() + colours.len() * 8;
            for n in 0..colours.len() {
                out.extend(((first + n * FRAME) as u32).to_le_bytes());
                out.extend(1u32.to_le_bytes());
            }
            for colour in *colours {
                let pixels = (out.len() + 24) as u32;
                out.extend([4, 0, 2, 0, 1, 0, 0, 0, 9, 0, 0, 0, 0, 0, 0, 0]);
                out.extend(pixels.to_le_bytes());
                out.extend(0u32.to_le_bytes());
                out.push(9);
                out.extend([*colour; 7]);
            }
        }
        out
    }

    #[test]
    fn an_import_keeps_each_picture_once_and_marks_every_spot_and_vent() {
        let dir = temp_dir("marks");
        for folder in ["features", "anims"] {
            std::fs::create_dir_all(dir.join("game").join(folder)).unwrap();
        }
        let metal = "metal=200;indestructible=1;footprintx=3;footprintz=3;filename=Ore;";
        let defs = format!(
            "[ore1]{{{metal}seqname=ONE;}}[ore2]{{{metal}seqname=two;}}\
             [ore1b]{{{metal}seqname=one;}}[lost]{{{metal}seqname=three;}}\
             [vent1]{{geothermal=1;filename=ore;seqname=vent;animtrans=1;}}"
        );
        put(&dir, "features/ore.tdf", defs);
        // White, which has to stay solid.
        put(
            &dir,
            "anims/ORE.GAF",
            gaf(&[("one", 255), ("two", 80), ("vent", 90)]),
        );
        let names = ["Ore1", "ore2", "ore1b", "lost", "vent1"];
        let at = [
            (10, 10, 0),
            (20, 10, 1),
            (30, 10, 2),
            (40, 10, 3),
            (50, 10, 4),
            (20, 30, 0),
        ];
        let flat = drained(tnt(64, |_, _| 0));
        put(&dir, "maps/ores.tnt", with_features(flat, 128, &names, &at));
        let made = run(&dir, "maps/ores.tnt", Fit::Pad).unwrap();

        // `ore1b` shows the picture `ore1` does.
        let mut files: Vec<_> = std::fs::read_dir(made.folder.join(".marks"))
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect();
        files.sort();
        assert_eq!(files, ["half.mix.png", "ore1.png", "ore2.png", "vent1.png"]);
        assert_eq!(made.mark_pictures["ore1"], ".marks/ore1.png");
        assert_eq!(made.mark_pictures.len(), 3);
        assert_eq!(made.unread_marks, 1);

        let shown: Vec<_> = made
            .spots
            .iter()
            .map(|spot| spot.marks.first().map(|mark| mark.picture.as_str()))
            .collect();
        let one = Some("ore1");
        assert_eq!(shown, [one, Some("ore2"), one, None, one]);
        let mark = Mark {
            picture: "vent1".to_string(),
            x: 1.0,
            z: 1.0,
        };
        assert_eq!(made.vents[0].marks, [mark]);

        let open = |name: &str| {
            let path = made.folder.join(&made.mark_pictures[name]);
            image::open(path).unwrap().into_rgba8()
        };
        let picture = open("ore1");
        assert_eq!(picture.dimensions(), (4, 2));
        assert_eq!(picture.get_pixel(0, 0).0[3], 0);
        assert_eq!(picture.get_pixel(1, 0).0, [255; 4]);
        // TA draws this one half and half with the ground.
        assert_eq!(open("vent1").get_pixel(1, 0).0, [90, 90, 90, 128]);

        // Compiled into the project's `maps/` folder and packaged, the map
        // brings none of them, and an author's own `marks/` folder is kept.
        let maps = made.folder.join("maps");
        std::fs::create_dir_all(made.folder.join("marks")).unwrap();
        std::fs::write(made.folder.join("marks/own.lua"), "return {}").unwrap();
        for file in ["ores.smf", "ores.smt"] {
            std::fs::write(maps.join(file), b"compiled").unwrap();
        }
        let info = "return { mapfile = \"ores.smf\" }";
        std::fs::write(maps.join("mapinfo.lua"), info).unwrap();
        let packed = crate::archive::pack_map(&maps, "ores", Default::default()).unwrap();
        assert!(packed.files.contains(&"marks/own.lua".to_string()));
        let pictures: Vec<_> = packed
            .files
            .iter()
            .filter(|f| f.ends_with(".png"))
            .collect();
        assert!(pictures.is_empty(), "{pictures:?}");
    }

    /// A TA:K map of 40 by 40 tiles of flat ground: the west half shows one
    /// picture and the east another. A sacred stone stands at cell (40, 40).
    fn tak_map() -> Vec<u8> {
        tak_map_of(&["stone"], &[(40, 40, 0)])
    }

    /// The same with the features `at` named by their place in `names`.
    pub(crate) fn tak_map_of(names: &[&str], at: &[(usize, usize, u16)]) -> Vec<u8> {
        let (cells, tiles) = (80usize, 40usize);
        let mut out = vec![0; 48];
        let mut append = |part: Vec<u8>| {
            let at = out.len() as u32;
            out.extend(part);
            at
        };
        let heights = append(vec![0; cells * cells]);
        let mut features = vec![0xff; cells * cells * 2];
        for &(x, y, name) in at {
            features[(y * cells + x) * 2..][..2].copy_from_slice(&name.to_le_bytes());
        }
        let features = append(features);
        let count = names.len() as u32;
        let names = append(
            names
                .iter()
                .flat_map(|name| {
                    let mut record = vec![0; 4];
                    record.extend(name.bytes());
                    record.resize(132, 0);
                    record
                })
                .collect(),
        );
        let pictures = append(
            (0..tiles * tiles)
                .flat_map(|i| (if i % tiles < 20 { 1u32 } else { 2 }).to_le_bytes())
                .collect(),
        );
        let columns = append(vec![0; tiles * tiles]);
        let rows = append(vec![0; tiles * tiles]);
        // A minimap of 126, all colour 7.
        let mut minimap = [126u32.to_le_bytes(), 126u32.to_le_bytes()].concat();
        minimap.resize(8 + 126 * 126, 7);
        let minimap = append(minimap);
        let header = [
            0x4000,
            cells as u32,
            cells as u32,
            0,
            heights,
            features,
            names,
            count,
            pictures,
            columns,
            rows,
            minimap,
        ];
        for (at, value) in header.into_iter().enumerate() {
            out[at * 4..at * 4 + 4].copy_from_slice(&value.to_le_bytes());
        }
        out
    }

    pub(crate) fn jpg(grey: u8) -> Vec<u8> {
        let mut bytes = std::io::Cursor::new(Vec::new());
        image::RgbImage::from_pixel(32, 32, image::Rgb([grey; 3]))
            .write_to(&mut bytes, image::ImageFormat::Jpeg)
            .unwrap();
        bytes.into_inner()
    }

    /// A version 2 archive of `files`, by folder and name, with nothing
    /// compressed.
    pub(crate) fn archive(files: &[(&str, &str, Vec<u8>)]) -> Vec<u8> {
        let mut folders: BTreeMap<&str, Vec<(&str, &[u8])>> = BTreeMap::new();
        for (folder, file, data) in files {
            folders.entry(folder).or_default().push((file, data));
        }
        let mut out = vec![0; 32];
        let mut names = vec![0];
        let mut directory = vec![0; 20 + folders.len() * 20];
        let put = |bytes: &mut [u8], at: usize, value: u32| {
            bytes[at..at + 4].copy_from_slice(&value.to_le_bytes());
        };
        put(&mut directory, 4, 20);
        put(&mut directory, 8, folders.len() as u32);
        put(&mut directory, 12, 20);
        let mut name_at = |name: &str| {
            let at = names.len() as u32;
            names.extend(name.bytes().chain([0]));
            at
        };
        for (i, (folder, inside)) in folders.into_iter().enumerate() {
            let record = 20 + i * 20;
            put(&mut directory, record, name_at(folder));
            let list = directory.len() as u32;
            put(&mut directory, record + 12, list);
            put(&mut directory, record + 16, inside.len() as u32);
            for (file, data) in inside {
                let entry = [name_at(file), out.len() as u32, data.len() as u32, 0, 0, 0];
                directory.extend(entry.into_iter().flat_map(u32::to_le_bytes));
                out.extend(data);
            }
        }
        for (at, list) in [(8, directory), (16, names)] {
            let start = out.len() as u32;
            put(&mut out, at, start);
            put(&mut out, at + 4, list.len() as u32);
            out.extend(list);
        }
        out[..4].copy_from_slice(b"HAPI");
        put(&mut out, 4, 0x20000);
        out
    }

    const TAK_OTA: &[u8] = b"[GlobalHeader]{kingdom=zhon;missiondescription=6 X 6;\
        [Map Data]{Type=Schema;[specials]{[special0]{specialwhat=StartPos1;XPos=64;ZPos=33;}}}}";
    const STONE: &[u8] = b"[stone]{footprintx=2;footprintz=2;sacredsite=1.5;}";

    /// A TA:K folder whose one archive holds both pictures.
    fn tak_dir(tag: &str) -> PathBuf {
        let dir = temp_dir(tag);
        let mut pcx = vec![12];
        pcx.extend((0..=255u8).flat_map(|n| [n, 0, 0]));
        put(
            &dir,
            "data.hpi",
            archive(&[
                ("terrain", "00000001.jpg", jpg(50)),
                ("terrain", "00000002.jpg", jpg(150)),
                ("features", "stone.tdf", STONE.to_vec()),
                ("palettes", "zhon.pcx", pcx),
            ]),
        );
        dir
    }

    #[test]
    fn a_kingdoms_map_is_imported_from_two_pictures() {
        let dir = tak_dir("tak");
        put(&dir, "maps/pits.tnt", tak_map());
        put(&dir, "maps/pits.ota", TAK_OTA);
        let cache = dir.join("cache");
        let listing = list(&dir.join("game"), Some(&cache)).unwrap();
        let thumb = listing.maps[0].thumb.as_ref().unwrap();
        // The map shows 1248 of its 1280 pixels across and 1152 down.
        let thumb = image::open(cache.join(thumb)).unwrap().into_rgb8();
        assert_eq!(thumb.dimensions(), (126, 116));
        assert_eq!(thumb.get_pixel(0, 0).0, [7, 0, 0]);

        let made = run(&dir, "maps/pits.tnt", Fit::Pad).unwrap();
        assert!(made.kingdoms);
        assert_eq!(made.description, None);
        let (x, z) = (f64::from(made.offset_x), f64::from(made.offset_z));
        assert_eq!(
            made.starts,
            [Point {
                x: 1032.0 + x,
                z: 536.0 + z
            }]
        );
        assert_eq!(
            made.spots,
            [Spot {
                x: 656.0 + x,
                z: 656.0 + z,
                metal: 1.5,
                marks: vec![],
            }]
        );
        let art = texture(&made);
        let grey = |x: i32| art.get_pixel((x + made.offset_x) as u32, 1000).0[0];
        assert_eq!((grey(100), grey(1000)), (50, 150));
    }

    const TAK_TREES: &[u8] = b"[Oak]{world=zhon;category=trees;filename=green;seqname=oak;\
        blocking=1;height=20;reclaimable=1;featuredead=Twigs;featurereclamate=Oak;}\
        [Twigs]{world=zhon;category=trees;filename=green;seqname=dirt;indestructible=1;}\
        [Menhir]{world=zhon;category=mana;filename=green;seqname=stone;blocking=1;height=20;}";

    #[test]
    fn a_kingdoms_maps_scenery_is_in_the_colours_of_its_kingdom() {
        let dir = temp_dir("tak-scenery");
        // The map's own colours, and those of the kingdom's features.
        let pcx = |shift: u8| {
            let mut bytes = vec![12];
            bytes.extend((0..=255u8).flat_map(|n| [n.wrapping_add(shift), 0, 0]));
            bytes
        };
        put(
            &dir,
            "data.hpi",
            archive(&[
                ("terrain", "00000001.jpg", jpg(50)),
                ("terrain", "00000002.jpg", jpg(150)),
                ("features", "all.tdf", TAK_TREES.to_vec()),
                (
                    "anims",
                    "green.gaf",
                    gaf(&[("oak", 200), ("dirt", 30), ("stone", 90)]),
                ),
                ("palettes", "zhon.pcx", pcx(0)),
                ("palettes", "zhon_features.pcx", pcx(5)),
            ]),
        );
        let names = ["OAK", "twigs", "menhir"];
        let at = [(20, 20, 0), (40, 20, 1), (20, 40, 2)];
        put(&dir, "maps/pits.tnt", tak_map_of(&names, &at));
        put(&dir, "maps/pits.ota", TAK_OTA);
        // With no `.ota` the features say which kingdom it is.
        put(&dir, "maps/bare.tnt", tak_map_of(&names, &at));
        let game = dir.join("game");
        for map in ["pits", "bare"] {
            let path = format!("maps/{map}.tnt");
            let found = scenery(&game, &path, None, Fit::Pad).unwrap();
            let owns: std::collections::BTreeMap<_, _> = found
                .places
                .iter()
                .map(|at| (found.kinds[at.kind].name.as_str(), at.own.is_some()))
                .collect();
            let expected = [("mana", true), ("trees", true)];
            assert_eq!(owns, std::collections::BTreeMap::from(expected));
            // Each kind comes with its picture, in the same colours.
            for (kind, red) in [("mana", 95), ("trees", 205)] {
                let kind = found.kinds.iter().find(|k| k.name == kind).unwrap();
                assert_eq!(picture_of(kind).get_pixel(1, 0).0, [red, 0, 0, 255]);
            }

            let wanted = ["ta_oak", "ta_twigs", "ta_menhir"].map(str::to_string);
            let made = import(&dir, map, &game, &path, None, Fit::Pad, &wanted, &|_| {}).unwrap();
            assert_eq!(made.unread_models, Vec::<String>::new());
            assert_eq!(made.planet.as_deref(), Some("zhon"));
            // The twigs are part of the ground, in the kingdom's colours.
            let mark = &made.mark_pictures[&made.painted["ta_twigs"].picture];
            let mark = image::open(made.folder.join(mark)).unwrap().into_rgba8();
            assert_eq!(mark.get_pixel(1, 0).0, [35, 0, 0, 255]);
            for (name, red) in [("ta_oak", 205), ("ta_menhir", 95)] {
                let bytes = std::fs::read(made.folder.join(format!("objects3d/{name}.s3o")));
                let model = coilbox_s3o::read(&bytes.unwrap()).unwrap();
                let sheet = made.folder.join("unittextures").join(&model.texture1);
                let sheet = image::open(sheet).unwrap().into_rgba8();
                let [u, v] = model.root.vertices[0]
                    .uv
                    .map(|at| at * sheet.width() as f32);
                assert_eq!(
                    sheet.get_pixel(u as u32 + 1, v as u32 + 1).0,
                    [red, 0, 0, 0]
                );
            }
            // A tree that is reclaimed into itself stays.
            let (defs, errors) = crate::custom_features::definitions(&made.folder);
            assert_eq!(errors, Vec::<String>::new());
            let oak = defs.iter().find(|def| def.name == "ta_oak").unwrap();
            assert!(!oak.reclaimable && oak.keys.dead == "ta_twigs");
        }
    }

    /// The picture of `kind`, back from its URL.
    fn picture_of(kind: &ta_place::Kind) -> image::RgbaImage {
        use base64::Engine;
        let url = kind.picture.as_ref().unwrap();
        let png = url.strip_prefix("data:image/png;base64,").unwrap();
        let png = base64::engine::general_purpose::STANDARD
            .decode(png)
            .unwrap();
        image::load_from_memory(&png).unwrap().into_rgba8()
    }

    #[test]
    fn scenery_whose_picture_cannot_be_read_is_not_offered() {
        let dir = temp_dir("tak-unread");
        let defs = b"[Oak]{world=zhon;category=trees;filename=green;seqname=oak;}\
            [Ash]{world=zhon;category=trees;filename=green;seqname=ash;}\
            [Rock]{world=zhon;category=rocks;filename=lost;seqname=rock;}\
            [Wreck]{world=zhon;category=wrecks;object=lost;}";
        let mut pcx = vec![12];
        pcx.extend((0..=255u8).flat_map(|n| [n, 0, 0]));
        put(
            &dir,
            "data.hpi",
            archive(&[
                ("features", "all.tdf", defs.to_vec()),
                ("anims", "green.gaf", gaf(&[("oak", 200)])),
                ("palettes", "zhon_features.pcx", pcx),
            ]),
        );
        let names = ["oak", "ash", "rock", "wreck"];
        // The ash is the most common tree, and has no picture to show.
        let at = [
            (20, 20, 0),
            (30, 20, 1),
            (40, 20, 1),
            (20, 40, 2),
            (40, 40, 3),
        ];
        put(&dir, "maps/pits.tnt", tak_map_of(&names, &at));
        put(&dir, "maps/pits.ota", TAK_OTA);
        let found = scenery(&dir.join("game"), "maps/pits.tnt", None, Fit::Pad).unwrap();
        let owns: std::collections::BTreeSet<_> = found
            .places
            .iter()
            .map(|at| (found.kinds[at.kind].name.as_str(), at.own.as_deref()))
            .collect();
        let expected = [
            ("rocks", None),
            ("trees", None),
            ("trees", Some("ta_oak")),
            ("wrecks", None),
        ];
        assert_eq!(owns, expected.into());
        for kind in &found.kinds {
            match kind.name.as_str() {
                "trees" => assert_eq!(picture_of(kind).get_pixel(1, 0).0, [200, 0, 0, 255]),
                _ => assert_eq!(kind.picture, None),
            }
        }
    }

    #[test]
    fn a_missing_picture_stops_the_import_and_leaves_no_folder() {
        let dir = temp_dir("tak-missing");
        put(
            &dir,
            "data.hpi",
            archive(&[("features", "stone.tdf", STONE.to_vec())]),
        );
        put(&dir, "maps/pits.tnt", tak_map());
        let error = run(&dir, "maps/pits.tnt", Fit::Pad).unwrap_err();
        assert!(error.contains("terrain/00000001.jpg"), "{error}");
        assert!(!dir.join("Made").exists());
    }

    #[test]
    fn mission_archives_hold_maps_of_their_own() {
        let dir = tak_dir("tak-kmp");
        for (name, grey) in [("one.kmp", 90), ("two.kmp", 200)] {
            put(
                &dir,
                name,
                archive(&[
                    ("missions", "m.tnt", tak_map()),
                    ("terrain", "00000001.jpg", jpg(grey)),
                ]),
            );
        }
        put(&dir, "bad.kmp", [1, 2, 3]);

        let listing = list(&dir.join("game"), None).unwrap();
        let found: Vec<_> = listing.maps.iter().map(|m| m.archive.as_deref()).collect();
        assert_eq!(found, [Some("one.kmp"), Some("two.kmp")]);
        assert_eq!(listing.unread, 1);
        assert!(listing.reason.unwrap().contains("bad.kmp"));

        let game = dir.join("game");
        let get = |name: &str, archive| {
            import(
                &dir,
                name,
                &game,
                "missions/m.tnt",
                Some(archive),
                Fit::Pad,
                &[],
                &|_| {},
            )
        };
        for (archive, own) in [("one.kmp", 90), ("two.kmp", 200)] {
            let made = get(archive, archive).unwrap();
            let art = texture(&made);
            let grey = |x: i32| art.get_pixel((x + made.offset_x) as u32, 1000).0[0];
            // The west picture is the mission's own, and the east the game's.
            assert_eq!((grey(100), grey(1000)), (own, 150), "{archive}");
            assert_eq!(made.spots.len(), 1);
        }
        let error = get("other", "../one.kmp").unwrap_err();
        assert!(error.contains("not a mission archive"), "{error}");
    }

    #[test]
    fn a_kingdom_that_is_not_a_plain_name_gets_no_picture() {
        let dir = tak_dir("tak-path");
        put(&dir, "maps/pits.tnt", tak_map());
        put(
            &dir,
            "maps/pits.ota",
            "[GlobalHeader]{kingdom=../palettes/zhon;}",
        );
        let listing = list(&dir.join("game"), Some(&dir.join("cache"))).unwrap();
        assert_eq!(listing.maps[0].thumb, None);
    }

    #[test]
    fn a_sacred_stones_disc_is_in_the_colours_of_the_maps_kingdom() {
        let dir = temp_dir("tak-stone");
        // The kingdom's colours for its ground, and those for its features.
        let pcx = |shift: u8| {
            let mut bytes = vec![12];
            bytes.extend((0..=255u8).flat_map(|n| [n.wrapping_add(shift), 0, 0]));
            bytes
        };
        let stone = "[stone]{footprintx=2;footprintz=2;sacredsite=1.5;world=Zhon;\
                     filename=ZonMana;seqname=Disc;animating=1;}";
        put(
            &dir,
            "data.hpi",
            archive(&[
                ("terrain", "00000001.jpg", jpg(50)),
                ("terrain", "00000002.jpg", jpg(150)),
                ("features", "stone.tdf", stone.into()),
                (
                    "anims",
                    "zonmana.gaf",
                    gaf_played(&[("disc", &[40, 90, 60])]),
                ),
                ("palettes", "zhon.pcx", pcx(0)),
                ("palettes", "zhon_features.pcx", pcx(5)),
            ]),
        );
        put(&dir, "maps/pits.tnt", tak_map());
        put(&dir, "maps/pits.ota", TAK_OTA);
        // With no `.ota` the features say which kingdom it is.
        put(&dir, "maps/bare.tnt", tak_map());
        for map in ["pits", "bare"] {
            let path = format!("maps/{map}.tnt");
            let game = dir.join("game");
            let made = import(&dir, map, &game, &path, None, Fit::Pad, &[], &|_| {}).unwrap();
            assert_eq!(made.unread_marks, 0);
            let mark = Mark {
                picture: "stone".to_string(),
                x: 1.0,
                z: 1.0,
            };
            assert_eq!(made.spots[0].marks, [mark]);
            let disc = made.folder.join(&made.mark_pictures["stone"]);
            let disc = image::open(disc).unwrap().into_rgba8();
            assert_eq!(disc.get_pixel(1, 0).0, [95, 0, 0, 255], "{map}");
        }
    }

    /// Lists a real TA:K folder and imports every map in it. The projects stay
    /// in `COILBOX_TA_IMPORT_OUT`, where one is set, each map's ground beside
    /// them both corrected and as painted, to be looked at.
    #[test]
    #[ignore = "needs COILBOX_TAK_INSTALL, a TA: Kingdoms folder"]
    fn imports_maps_from_a_real_kingdoms_install() {
        let game = PathBuf::from(std::env::var("COILBOX_TAK_INSTALL").unwrap());
        let out = std::env::var("COILBOX_TA_IMPORT_OUT")
            .map(PathBuf::from)
            .unwrap_or_else(|_| temp_dir("real-tak"));
        let listing = list(&game, Some(&out.join("thumbs"))).unwrap();
        println!("{} unread: {:?}", listing.unread, listing.reason);
        assert!(!listing.maps.is_empty());
        let install = open(&game).unwrap();
        for listed in &listing.maps {
            let stem = file_stem(&listed.path);
            println!(
                "{stem}: {:?} {} by {}, {:?}, {:?}",
                listed.name, listed.width, listed.height, listed.players, listed.thumb
            );
            let archive = listed.archive.as_deref();
            let places = scenery(&game, &listed.path, archive, Fit::Pad)
                .unwrap()
                .places;
            // Every picture the map places can be made.
            let mut wanted: Vec<String> = places
                .iter()
                .map(|at| at.own.clone().expect("a feature that is not made"))
                .collect();
            wanted.sort();
            wanted.dedup();
            let started = std::time::Instant::now();
            let made = import(
                &out,
                stem,
                &game,
                &listed.path,
                archive,
                Fit::Pad,
                &wanted,
                &|_| {},
            )
            .unwrap();
            assert_eq!(made.unread_models, Vec::<String>::new());
            println!(
                "  {} features of {} kinds in {:?}",
                places.len(),
                wanted.len(),
                started.elapsed()
            );
            println!(
                "  {} by {}, offset {} {}, {} starts, {} spots, {} vents, type map {}, {} dropped, {:?}",
                made.width,
                made.height,
                made.offset_x,
                made.offset_z,
                made.starts.len(),
                made.spots.len(),
                made.vents.len(),
                made.typemap.is_some(),
                made.dropped,
                made.water
            );

            let held = mission(&install, &game, archive).unwrap();
            let files = Files {
                install: &install,
                mission: held.as_ref(),
            };
            let mut map = Map::read(&read(&files, &listed.path).unwrap()).unwrap();
            let reader = |path: &str| files.read(path);
            for kind in ["corrected", "painted"] {
                // With level ground there is nothing to move the art by.
                if kind == "painted" {
                    map.heights.fill(0);
                }
                let mut ground =
                    CorrectedGround::new(&map, &reader, GroundOptions::default()).unwrap();
                let (width, height) = ground.size();
                let mut pixels = vec![0; width * height * 3];
                ground.rows(0..height, &mut pixels).unwrap();
                write_png(
                    &out.join(format!("{stem}-{kind}.png")),
                    (width as u32, height as u32),
                    png::ColorType::Rgb,
                    png::BitDepth::Eight,
                    |y, row| {
                        row.copy_from_slice(&pixels[y as usize * width * 3..][..width * 3]);
                        Ok(())
                    },
                )
                .unwrap();
            }
        }
    }

    /// Lists a real install and imports two of its maps, one that needs no
    /// fitting and one that does. The projects stay in
    /// `COILBOX_TA_IMPORT_OUT`, where one is set, to be looked at.
    #[test]
    #[ignore = "needs COILBOX_TA_INSTALL, a Total Annihilation folder"]
    fn imports_maps_from_a_real_install() {
        let game = PathBuf::from(std::env::var("COILBOX_TA_INSTALL").unwrap());
        let out = std::env::var("COILBOX_TA_IMPORT_OUT")
            .map(PathBuf::from)
            .unwrap_or_else(|_| temp_dir("real"));
        let started = std::time::Instant::now();
        let listing = list(&game, Some(&out.join("thumbs"))).unwrap();
        println!(
            "listed {} maps in {:?}, {} unread: {:?}",
            listing.maps.len(),
            started.elapsed(),
            listing.unread,
            listing.reason
        );
        for m in &listing.maps {
            println!("THUMB|{}|{:?}", file_stem(&m.path), m.thumb);
        }
        let largest = listing
            .maps
            .iter()
            .max_by_key(|m| m.pad.0 * m.pad.1)
            .unwrap();
        for (stem, fit) in [
            ("lava highground", Fit::Pad),
            ("coast to coast", Fit::Pad),
            ("coast to coast", Fit::Crop),
            ("ac21", Fit::Pad),
            ("evad river confluence", Fit::Pad),
            ("gods of war", Fit::Pad),
            (file_stem(&largest.path), Fit::Pad),
        ] {
            let map = format!("maps/{stem}.tnt");
            let started = std::time::Instant::now();
            let name = format!("{stem} {fit:?}");
            let made = import(&out, &name, &game, &map, None, fit, &[], &|_| {}).unwrap();
            println!(
                "{name}: {} by {}, offset {} {}, heights {} to {}, {:?}, {:?}, in {:?}",
                made.width,
                made.height,
                made.offset_x,
                made.offset_z,
                made.min_height,
                made.max_height,
                made.name,
                made.description,
                started.elapsed()
            );
            println!(
                "  {} starts, {} spots, {} vents, {:?}, metal map {}, type map {}, {} dropped",
                made.starts.len(),
                made.spots.len(),
                made.vents.len(),
                made.weather,
                made.metalmap.is_some(),
                made.typemap.is_some(),
                made.dropped
            );
            println!("  {:?}", made.water);
            let json = serde_json::to_string(&made).unwrap();
            std::fs::write(out.join(format!("{name}.json")), json).unwrap();
        }
    }

    /// The brightest frame of each disc in the TA:K demo, counting from 0, as
    /// measured from the pictures without [`ta_marks`].
    const GLOW: [(&str, usize); 12] = [
        ("aramana01", 3),
        ("aramana02", 6),
        ("aramana03", 9),
        ("tarmana01", 5),
        ("tarmana02", 5),
        ("tarmana03", 5),
        ("vermana01", 4),
        ("vermana02", 4),
        ("vermana03", 5),
        ("zonmana01", 6),
        ("zonmana02", 5),
        ("zonmana03", 5),
    ];

    /// A picture as TA's own files give it, with the pixel its corner goes on.
    type Drawn = (i64, i64, coilbox_ta::Frame, bool);

    /// The deposits, stones and vents of `map` in the order TA draws them, worked out
    /// from the game's files without [`ta_place::places`] or [`ta_marks`]. A stone
    /// is at the brightest of its glow.
    fn as_ta_draws(files: &Files, map: &Map, fitted: &Fitted) -> Vec<Drawn> {
        let defs = ta_place::feature_defs(files).unwrap();
        let mut gafs = BTreeMap::new();
        let mut out = Vec::new();
        for (cell, feature) in map.features.iter().enumerate() {
            let coilbox_ta::Feature::Named(number) = *feature else {
                continue;
            };
            let name = map.feature_names[usize::from(number)].to_lowercase();
            let Some(def) = defs.get(&name) else {
                continue;
            };
            if !def.geothermal && def.deposit().is_none() && def.sacred.is_none() {
                continue;
            }
            let gaf = gafs.entry(def.filename.to_lowercase()).or_insert_with(|| {
                let path = format!("anims/{}.gaf", def.filename);
                coilbox_ta::Gaf::read(files.read(&path).unwrap().unwrap()).unwrap()
            });
            let (x, z) = ((cell % map.width) as i64, (cell / map.width) as i64);
            let (across, down) = def.footprint;
            let shown = if def.sacred.is_some() {
                let glow = GLOW.iter().find(|(disc, _)| *disc == name);
                glow.expect("a disc of the demo's").1
            } else {
                0
            };
            let half = [
                (&def.seqnameshad, def.shadtrans),
                (&def.seqname, def.animtrans),
            ];
            for (sequence, half) in half {
                let frame = gaf
                    .sequence(sequence)
                    .and_then(|sequence| gaf.frame(sequence, shown).unwrap());
                if let Some(frame) = frame {
                    let left = x * 16 + across as i64 * 8 + fitted.across.offset as i64;
                    let top = z * 16 + down as i64 * 8 + fitted.down.offset as i64;
                    let (left, top) = (
                        left - i64::from(frame.anchor.0),
                        top - i64::from(frame.anchor.1),
                    );
                    out.push((left, top, frame, half));
                }
            }
        }
        out
    }

    /// Draws `drawn` as TA does, `table` being its `palette.alp`. Answers how many
    /// pixels went through the table.
    fn draw(on: &mut image::RgbImage, palette: &Palette, table: &[u8], drawn: &[Drawn]) -> usize {
        let closest = |pixel: [u8; 3]| {
            let far = |colour: &[u8; 3]| -> u32 {
                let apart = colour
                    .iter()
                    .zip(pixel)
                    .map(|(a, b)| u32::from(a.abs_diff(b)));
                apart.map(|n| n * n).sum()
            };
            (0..256).min_by_key(|&n| far(&palette.0[n])).unwrap()
        };
        let mut mixed = 0;
        for (left, top, frame, half) in drawn {
            for (at, colour) in frame.pixels.iter().enumerate() {
                let Some(colour) = colour else {
                    continue;
                };
                let x = left + (at % frame.width) as i64;
                let y = top + (at / frame.width) as i64;
                let (Ok(x), Ok(y)) = (u32::try_from(x), u32::try_from(y)) else {
                    continue;
                };
                let Some(pixel) = on.get_pixel_mut_checked(x, y) else {
                    continue;
                };
                let mut number = usize::from(*colour);
                if *half {
                    number = usize::from(table[number * 256 + closest(pixel.0)]);
                    mixed += 1;
                }
                pixel.0 = palette.0[number];
            }
        }
        mixed
    }

    /// Every mark at its place on the map, in the order `placedMarks` in
    /// `mapDoc.ts` gives them to Compile.
    fn in_order(spots: &[Spot], vents: &[Vent], ground: &[Mark]) -> Vec<Mark> {
        let mut spots: Vec<_> = spots.iter().map(|at| (at.x, at.z, &at.marks)).collect();
        let mut vents: Vec<_> = vents.iter().map(|at| (at.x, at.z, &at.marks)).collect();
        for list in [&mut spots, &mut vents] {
            list.sort_by(|a, b| a.0.total_cmp(&b.0));
        }
        let mut owners = [spots, vents].concat();
        owners.sort_by(|a, b| a.1.total_cmp(&b.1));
        let owned = owners.into_iter().flat_map(|(x, z, marks)| {
            marks.iter().map(move |mark| Mark {
                picture: mark.picture.clone(),
                x: x + mark.x,
                z: z + mark.z,
            })
        });
        ground.iter().cloned().chain(owned).collect()
    }

    /// How many pixels of the two differ.
    fn differ(a: &image::RgbImage, b: &image::RgbImage) -> usize {
        assert_eq!(a.dimensions(), b.dimensions());
        a.as_raw()
            .as_chunks::<3>()
            .0
            .iter()
            .zip(b.as_raw().as_chunks::<3>().0)
            .filter(|(a, b)| a != b)
            .count()
    }

    /// Prints the water of each world, for the table in `worlds.ts` (#6549). A world with
    /// terrain tiles has the water of those. Another has that of all its maps as one sea.
    /// A kingdom's maps with lava are left out, because the import gives those the sky of
    /// Barathrum.
    #[test]
    #[ignore = "needs COILBOX_TA_INSTALL or COILBOX_TAK_INSTALL, a game folder"]
    fn prints_the_water_of_each_world() {
        /// Where the seas of all maps are moved to, so that they can be counted as one.
        const LEVEL: u32 = 1000;
        struct Seas {
            sea: Sea,
            maps: usize,
            damage: BTreeMap<String, usize>,
        }
        for key in ["COILBOX_TA_INSTALL", "COILBOX_TAK_INSTALL"] {
            let Ok(game) = std::env::var(key) else {
                continue;
            };
            let game = PathBuf::from(game);
            let install = open(&game).unwrap();
            let kingdoms = install.game() == Game::Kingdoms;
            let mut lines = BTreeMap::new();
            if !kingdoms {
                let sets = temp_dir("waters");
                let made = crate::ta_tiles::make(&game, &[], &sets, true, &|_| {}).unwrap();
                for set in made.sets {
                    let file = std::fs::read(sets.join(set.id).join("tileset.json")).unwrap();
                    let set: serde_json::Value = serde_json::from_slice(&file).unwrap();
                    let settings = &set["settings"];
                    let planet = settings["planet"].as_str().unwrap().to_string();
                    lines.insert(planet, format!("{} (its tiles)", settings["water"]));
                }
            }

            let defs = ta_place::feature_defs(&Files {
                install: &install,
                mission: None,
            })
            .unwrap();
            let paths = map_paths(&install, &game).unwrap();
            let mut worlds: BTreeMap<String, Seas> = BTreeMap::new();
            for (at, path) in &paths.maps {
                let files = Files {
                    install: &install,
                    mission: at.map(|at| &paths.archives[at].1),
                };
                let Ok(map) = Map::read(&read(&files, path).unwrap()) else {
                    println!("{path} is not read");
                    continue;
                };
                let ota = ota(&files, path);
                let name = if kingdoms {
                    world(&files, ota.as_ref(), &map, &defs)
                } else {
                    details(install.game(), ota.as_ref())
                        .planet
                        .unwrap_or_default()
                }
                .to_lowercase();
                let level = map.sea_level.min(255);
                let own = Sea::new(level, ota.as_ref());
                if name.is_empty() || lines.contains_key(&name) || (kingdoms && own.lava()) {
                    continue;
                }
                let reader = |path: &str| files.read(path);
                let ground = CorrectedGround::new(&map, &reader, GroundOptions::default());
                let Ok(look) = ground
                    .map_err(|e| e.to_string())
                    .and_then(|mut ground| Look::at(&mut ground))
                else {
                    println!("{path} has ground that is not read");
                    continue;
                };
                let seas = worlds.entry(name).or_insert_with(|| Seas {
                    sea: Sea::at(LEVEL, own.lava()),
                    maps: 0,
                    damage: BTreeMap::new(),
                });
                if level == 0 {
                    continue;
                }
                let mut seen = Seen::default();
                look.shore(level).count(&mut seen);
                let land = look.shore(level).land(seen.colours().as_ref());
                let mut wet = false;
                for &(pixel, height, square) in &look.seen {
                    if !land[square as usize] {
                        wet |= height < level as f32;
                        seas.sea.count(height - level as f32 + LEVEL as f32, pixel);
                    }
                }
                if wet {
                    seas.maps += 1;
                    let mut own = own;
                    own.count(-1.0, [0; 3]);
                    let hurts = format!("{:?}", own.water().unwrap().damage);
                    *seas.damage.entry(hurts).or_default() += 1;
                }
            }
            for (name, mut seas) in worlds {
                seas.sea.settle();
                let water = serde_json::to_string(&seas.sea.water()).unwrap();
                let from = format!("{} maps, damage {:?}", seas.maps, seas.damage);
                lines.insert(name, format!("{water} ({from})"));
            }
            for (name, line) in lines {
                println!("{name}: {line}");
            }
        }
    }

    /// Every mark on every map of a real install, against TA's own pictures at
    /// TA's own places. The ground is left grey, so no art is corrected.
    #[test]
    #[ignore = "needs COILBOX_TA_INSTALL, a Total Annihilation folder"]
    fn marks_match_every_map_of_a_real_install() {
        let game = PathBuf::from(std::env::var("COILBOX_TA_INSTALL").unwrap());
        let install = open(&game).unwrap();
        let files = Files {
            install: &install,
            mission: None,
        };
        let palette = install.read("palettes/palette.pal").unwrap().unwrap();
        let palette = Palette::read(&palette).unwrap();
        let table = install.read("palettes/palette.alp").unwrap().unwrap();
        let defs = ta_place::feature_defs(&files).unwrap();
        let paths: Vec<String> = install
            .files("maps")
            .unwrap()
            .into_iter()
            .filter(|path| is_map(path))
            .collect();
        let next = AtomicUsize::new(0);
        let work = || {
            let mut counts = [0usize; 6];
            while let Some(path) = paths.get(next.fetch_add(1, Ordering::Relaxed)) {
                let map = Map::read(&read(&files, path).unwrap()).unwrap();
                let (width, height) = (map.width / 2 * TILE, map.height / 2 * TILE);
                let fitted = fitted(width, height, map.north_strip(), Fit::Pad).unwrap();
                let arts = ta_marks::read(&files, &map, "", &defs);
                assert_eq!(arts.unread, 0, "{path}");
                let ota = ota(&files, path);
                let places = ta_place::places(&map, &defs, &arts, ota.as_ref(), &fitted);
                let marks = in_order(&places.spots, &places.vents, &places.ground_marks);
                let pictures: BTreeMap<String, image::RgbaImage> = marks
                    .iter()
                    .map(|mark| {
                        let art = arts.get(&mark.picture).unwrap();
                        let (width, height) = (art.width as u32, art.height as u32);
                        let picture = image::RgbaImage::from_raw(width, height, art.pixels.clone());
                        (mark.picture.clone(), picture.unwrap())
                    })
                    .collect();
                let blank = image::RgbImage::from_pixel(
                    fitted.across.size as u32,
                    fitted.down.size as u32,
                    image::Rgb([100; 3]),
                );
                let mut ours = blank.clone();
                for mark in &marks {
                    let at = crate::vent_mark::Vent {
                        x: mark.x,
                        z: mark.z,
                    };
                    crate::vent_mark::stamp(
                        &mut ours,
                        (0, 0),
                        &pictures[&mark.picture],
                        at,
                        arts.blend(),
                        None,
                    );
                }
                let mut ta = blank;
                draw(
                    &mut ta,
                    &palette,
                    &table,
                    &as_ta_draws(&files, &map, &fitted),
                );
                let wrong = differ(&ours, &ta);
                if wrong > 0 {
                    println!("{path}: {wrong} pixels differ");
                }
                let joined = places.spots.iter().filter(|spot| spot.marks.len() > 1);
                let found = [
                    1,
                    places.spots.len(),
                    joined.count(),
                    places.vents.len(),
                    marks.len(),
                    wrong,
                ];
                for (count, more) in counts.iter_mut().zip(found) {
                    *count += more;
                }
            }
            counts
        };
        // Few at a time, because a map's ground is held twice.
        let totals = thread::scope(|scope| {
            let workers: Vec<_> = (0..3).map(|_| scope.spawn(work)).collect();
            workers
                .into_iter()
                .map(|worker| worker.join().unwrap())
                .fold([0; 6], |a: [usize; 6], b| {
                    std::array::from_fn(|n| a[n] + b[n])
                })
        });
        let [maps, spots, joined, vents, marks, wrong] = totals;
        println!(
            "{maps} maps, {spots} spots, {joined} of them joined, {vents} vents, {marks} marks, {wrong} pixels differ"
        );
        assert_eq!(wrong, 0);
    }

    /// Imports the map at `path` and stamps its marks as Compile does, and checks
    /// them against the game's own pictures. The stamped texture goes in `out`,
    /// with a sheet that shows up to `each` places of every picture: the import on
    /// the left, and on the right the same place as the game shows it, from its
    /// own art and pictures. Answers how many pixels went through `table`.
    fn stamp_real_map(
        (game, out): (&Path, &Path),
        (path, archive): (&str, Option<&str>),
        (palette, table): (&Palette, &[u8]),
        each: usize,
    ) -> usize {
        const SIDE: u32 = 144;
        const ZOOM: u32 = 3;
        let stem = file_stem(path);
        let install = open(game).unwrap();
        let held = mission(&install, game, archive).unwrap();
        let files = Files {
            install: &install,
            mission: held.as_ref(),
        };
        let made = import(out, stem, game, path, archive, Fit::Pad, &[], &|_| {}).unwrap();
        let marks = in_order(&made.spots, &made.vents, &made.ground_marks);
        let author = std::fs::read(&made.texture).unwrap();
        let wanted: crate::vent_mark::Stamp = serde_json::from_value(serde_json::json!({
            "folder": made.folder,
            "vents": [],
            "marks": marks
                .iter()
                .map(|mark| serde_json::json!({
                    "picture": made.mark_pictures[&mark.picture],
                    "x": mark.x,
                    "z": mark.z,
                }))
                .collect::<Vec<_>>(),
        }))
        .unwrap();
        let opts = serde_json::from_value(serde_json::json!({
            "maintexture": made.texture,
            "outSuffix": "m",
        }))
        .unwrap();
        crate::ta_glow::write(&made.folder, Some(&wanted)).unwrap();
        let marks = crate::Made {
            vent_mark: Some(wanted),
            ..crate::mip_levels::tests::nothing()
        };
        crate::prepare(opts, marks, &made.folder, &crate::Cancel::default()).unwrap();
        assert_eq!(author, std::fs::read(&made.texture).unwrap());
        let stamped = made.folder.join(crate::ground_pass::GROUND_FILE);
        let stamped = image::open(stamped).unwrap().into_rgb8();

        let mut map = Map::read(&read(&files, path).unwrap()).unwrap();
        let defs = ta_place::feature_defs(&files).unwrap();
        ta_overlap::settle(&mut map, &defs, ota(&files, path).as_ref());
        let (width, height) = (map.width / 2 * TILE, map.height / 2 * TILE);
        let fitted = fitted(width, height, map.north_strip(), Fit::Pad).unwrap();
        // The same picture from TA's frames, on the import's own ground.
        let mut expected = image::open(&made.texture).unwrap().into_rgb8();
        let drawn = as_ta_draws(&files, &map, &fitted);
        // Where the import raised the sea floor, they are where its art went.
        let reader = |path: &str| files.read(path);
        let mut ground = CorrectedGround::new(&map, &reader, GroundOptions::default()).unwrap();
        let level = map.sea_level.min(255);
        let mut sea = Sea::new(level, ota(&files, path).as_ref());
        survey(&mut ground, &mut sea, level).unwrap();
        let on_import: Vec<Drawn> = drawn
            .iter()
            .map(|(left, top, frame, half)| {
                let x = (left + i64::from(frame.anchor.0)) as f64;
                let z = (top + i64::from(frame.anchor.1)) as f64;
                let top = *top as f64 + with_ground(&ground, &fitted, x, z);
                (*left, top.round() as i64, frame.clone(), *half)
            })
            .collect();
        drop(ground);
        let mixed = draw(&mut expected, palette, table, &on_import);
        assert_eq!(differ(&stamped, &expected), 0, "{stem}");

        // TA's screen: the art as painted, and each feature half the
        // ground's height further up.
        let shift = |x: f64, z: f64| {
            let x = (x - f64::from(made.offset_x)) as usize / 16;
            let z = (z - f64::from(made.offset_z)) as usize / 16;
            i64::from(map.heights[z * map.width + x]) / 2
        };
        let owners: Vec<(f64, f64, &str)> = made
            .spots
            .iter()
            .map(|spot| (spot.x, spot.z, &spot.marks))
            .chain(made.vents.iter().map(|vent| (vent.x, vent.z, &vent.marks)))
            .filter_map(|(x, z, marks)| Some((x, z, marks.first()?.picture.as_str())))
            .collect();
        let lifted: Vec<Drawn> = drawn
            .into_iter()
            .map(|(left, top, frame, half)| {
                let x = (left + i64::from(frame.anchor.0)) as f64;
                let z = (top + i64::from(frame.anchor.1)) as f64;
                (left, top - shift(x, z), frame, half)
            })
            .collect();
        let mut shown: BTreeMap<&str, Vec<(f64, f64, i64)>> = BTreeMap::new();
        // A crop at the map's north edge would not be of the same place.
        let clear = |at: &&(f64, f64, &str)| at.1 > 200.0;
        for &(x, z, picture) in owners.iter().filter(clear).chain(&owners) {
            let places = shown.entry(picture).or_default();
            if places.len() < each && !places.iter().any(|at| (at.0, at.1) == (x, z)) {
                places.push((x, z, shift(x, z)));
            }
        }
        let shown: Vec<_> = shown
            .into_iter()
            .flat_map(|(picture, places)| places.into_iter().map(move |at| (picture, at)))
            .collect();
        map.heights.fill(0);
        let reader = |path: &str| files.read(path);
        let mut ground = CorrectedGround::new(&map, &reader, GroundOptions::default()).unwrap();
        let mut pixels = vec![0; width * height * 3];
        ground.rows(0..height, &mut pixels).unwrap();
        let painted = image::RgbImage::from_raw(width as u32, height as u32, pixels).unwrap();
        let mut screen = image::RgbImage::from_fn(stamped.width(), stamped.height(), |x, y| {
            let (x, y) = (
                fitted.across.pixel(x as usize),
                fitted.down.pixel(y as usize),
            );
            *painted.get_pixel(x as u32, y as u32)
        });
        draw(&mut screen, palette, table, &lifted);

        let crop = |of: &image::RgbImage, x: f64, z: f64| {
            let at = |at: f64, size: u32| {
                (at - f64::from(SIDE / 2)).clamp(0.0, f64::from(size - SIDE)) as u32
            };
            let (left, top) = (at(x, of.width()), at(z, of.height()));
            let part = image::imageops::crop_imm(of, left, top, SIDE, SIDE).to_image();
            image::imageops::resize(
                &part,
                SIDE * ZOOM,
                SIDE * ZOOM,
                image::imageops::FilterType::Nearest,
            )
        };
        let across = 2;
        let cell = SIDE * ZOOM + 8;
        let count = shown.len() as u32;
        let mut sheet = image::RgbImage::from_pixel(
            (cell * 2 + 24) * across,
            cell * count.div_ceil(across),
            image::Rgb([255; 3]),
        );
        for (i, (picture, (x, z, up))) in shown.into_iter().enumerate() {
            let i = i as u32;
            let (left, top) = ((i % across) * (cell * 2 + 24), i / across * cell);
            println!(
                "{stem} row {} pair {}: {picture} at {x}, {z}",
                i / across,
                i % across
            );
            let ours = crop(&stamped, x, z);
            let theirs = crop(&screen, x, z - up as f64);
            // The game's picture has one height for all of it, the spot's, so
            // the ground is the same only where it is level.
            println!(
                "  {} of {} pixels differ",
                differ(&ours, &theirs) as u32 / ZOOM.pow(2),
                SIDE * SIDE
            );
            image::imageops::replace(&mut sheet, &ours, left.into(), top.into());
            image::imageops::replace(&mut sheet, &theirs, (left + cell).into(), top.into());
        }
        sheet.save(out.join(format!("{stem}-spots.png"))).unwrap();
        let joined = made.spots.iter().filter(|spot| spot.marks.len() > 1);
        println!(
            "{stem}: {} spots, {} of them joined, {} vents, {} pictures",
            made.spots.len(),
            joined.count(),
            made.vents.len(),
            made.mark_pictures.len()
        );
        mixed
    }

    /// Stamps the marks of maps of a real install. The textures and sheets go in
    /// `COILBOX_TA_IMPORT_OUT`.
    #[test]
    #[ignore = "needs COILBOX_TA_INSTALL, a Total Annihilation folder"]
    fn stamps_the_marks_of_real_maps() {
        let game = PathBuf::from(std::env::var("COILBOX_TA_INSTALL").unwrap());
        let out = std::env::var("COILBOX_TA_IMPORT_OUT")
            .map(PathBuf::from)
            .unwrap_or_else(|_| temp_dir("stamped"));
        let install = open(&game).unwrap();
        let palette = install.read("palettes/palette.pal").unwrap().unwrap();
        let palette = Palette::read(&palette).unwrap();
        let table = install.read("palettes/palette.alp").unwrap().unwrap();
        for stem in ["lava highground", "exp1cc08", "lava run"] {
            let path = format!("maps/{stem}.tnt");
            if install.read(&path).unwrap().is_none() {
                println!("{stem}: not in this install");
                continue;
            }
            let mixed = stamp_real_map((&game, &out), (&path, None), (&palette, &table), 1);
            println!("{stem}: {mixed} pixels mixed by palette.alp");
            // Only this one has the vent that TA draws half see-through.
            assert_eq!(mixed > 0, stem == "lava run", "{stem}");
        }
    }

    /// Stamps the discs of every map of a real TA:K folder. The textures and
    /// sheets go in `COILBOX_TA_IMPORT_OUT`.
    #[test]
    #[ignore = "needs COILBOX_TAK_INSTALL, a TA: Kingdoms folder"]
    fn stamps_the_stones_of_real_kingdoms_maps() {
        let game = PathBuf::from(std::env::var("COILBOX_TAK_INSTALL").unwrap());
        let out = std::env::var("COILBOX_TA_IMPORT_OUT")
            .map(PathBuf::from)
            .unwrap_or_else(|_| temp_dir("stamped-tak"));
        let install = open(&game).unwrap();
        for listed in list(&game, None).unwrap().maps {
            let archive = listed.archive.as_deref();
            let held = mission(&install, &game, archive).unwrap();
            let files = Files {
                install: &install,
                mission: held.as_ref(),
            };
            let ota = ota(&files, &listed.path).unwrap();
            let kingdom = ota.lookup(&["GlobalHeader", "kingdom"]).unwrap().unwrap();
            let kingdom = kingdom.value.trim();
            println!("{}: {kingdom}", listed.path);
            let palette = files.read(&format!("palettes/{kingdom}_features.pcx"));
            let palette = Palette::read_pcx(&palette.unwrap().unwrap()).unwrap();
            // No stone is half see-through, so the table is not looked at.
            let mixed = stamp_real_map(
                (&game, &out),
                (&listed.path, archive),
                (&palette, &[]),
                usize::MAX,
            );
            assert_eq!(mixed, 0);
            // Every kind of stone on the map glows, so each has three files.
            let made = out.join(file_stem(&listed.path));
            let kinds = std::fs::read_dir(made.join(ta_marks::FOLDER))
                .unwrap()
                .count()
                / 3;
            let glow = std::fs::read_to_string(made.join("mapconfig/coilbox_ta_glow.lua"));
            assert_eq!(glow.unwrap().matches("first = ").count(), kinds);
        }
    }
}
