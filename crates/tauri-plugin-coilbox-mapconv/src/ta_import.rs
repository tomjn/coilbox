//! Starts a mapping project from a map in the player's copy of Total
//! Annihilation (#6437) or TA: Kingdoms (#6441): lists the maps of a game folder, and writes a chosen
//! one's corrected ground as `texture.png` and `heightmap.png`, with the metal
//! and type maps that [`ta_place`] makes of what the map holds (#6438). The
//! water painted into the art stays there, for [`ta_water`] to fit to the engine's
//! own (#6480).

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
use crate::project::{in_new_folder, write_flat_png, write_png};
use crate::ta_fit::{self, Fit, Fitted};
use crate::ta_place::{self, Point, Scenery, Spot, Weather};
use crate::ta_sky;
use crate::ta_water::{self, Sea, Water};

/// Pixels of ground picture in a map size unit.
const UNIT_PIXELS: f64 = 512.0;
/// Rows of the picture made at a time.
const BAND: u32 = 512;
/// Pixels of the longer side of TA's minimap.
const MINIMAP_SIDE: usize = 252;
/// Pixels of a ground tile.
const TILE: usize = 32;
/// The normal map of an imported map's water, in the project's `maps/`.
const FLAT_WATER: &str = "flat_water.png";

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
    pub vents: Vec<Point>,
    #[serde(flatten)]
    pub weather: Weather,
    /// The metal map of ground that has metal all over, instead of spots.
    pub metalmap: Option<PathBuf>,
    /// The terrain type map, with type 1 over the void, where the map has any.
    pub typemap: Option<PathBuf>,
    /// `None` for a map with nothing under the sea level.
    pub water: Option<Water>,
    /// Starts, deposits, stones and vents the crop left outside the map.
    pub dropped: usize,
    /// From the map's `.ota`, where it has one.
    pub name: Option<String>,
    pub description: Option<String>,
    /// The world the map is painted as, such as "Red Planet".
    pub planet: Option<String>,
    /// The picture of the sky in the project's `maps/`, for a world that has one.
    pub sky_box: Option<&'static str>,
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
fn ota(files: &Files, map: &str) -> Option<Document> {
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

fn file_stem(map: &str) -> &str {
    let name = map.rsplit('/').next().unwrap_or(map);
    &name[..name.len() - ".tnt".len()]
}

fn open(folder: &Path) -> Result<Install, String> {
    Install::open(folder).map_err(|e| e.to_string())
}

fn read(files: &Files, path: &str) -> Result<Vec<u8>, String> {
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

/// The maps of the game folder `folder`, by name. Their minimaps are written to
/// `cache`, where there is one. A TA:K folder's mission archives are looked in
/// too.
pub fn list(folder: &Path, cache: Option<&Path>) -> Result<Listing, String> {
    let install = open(folder)?;
    let mut listing = Listing {
        maps: Vec::new(),
        unread: 0,
        reason: None,
    };
    let kingdoms = install.game() == Game::Kingdoms;
    let folders: &[&str] = if kingdoms {
        &["maps", "missions"]
    } else {
        &["maps"]
    };
    // Each map's path, and which of `archives` holds it.
    let mut paths: Vec<(Option<usize>, String)> = Vec::new();
    for inside in folders {
        let files = install.files(inside).map_err(|e| e.to_string())?;
        paths.extend(
            files
                .into_iter()
                .filter(|path| is_map(path))
                .map(|path| (None, path)),
        );
    }
    let mut archives: Vec<(String, Archive)> = Vec::new();
    if kingdoms {
        for (name, path) in missions(&install, folder)? {
            match Archive::open(&path) {
                Ok(archive) => {
                    let maps = archive.entries().iter().map(|entry| entry.path());
                    paths.extend(
                        maps.filter(|path| is_map(path))
                            .map(|path| (Some(archives.len()), path.to_string())),
                    );
                    archives.push((name, archive));
                }
                Err(e) => {
                    listing.unread += 1;
                    listing.reason.get_or_insert(format!("{name}: {e}"));
                }
            }
        }
    }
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
    Ok(listing)
}

/// TA:K's colours for a map: those of the kingdom its `.ota` names.
fn kingdom_palette(files: &Files, ota: Option<&Document>) -> Option<Palette> {
    let pair = ota?.lookup(&["GlobalHeader", "kingdom"]).ok().flatten()?;
    let kingdom = pair.value.trim();
    // It goes into a path.
    let plain = |c: char| c.is_ascii_alphanumeric() || c == '_';
    if kingdom.is_empty() || !kingdom.chars().all(plain) {
        return None;
    }
    let bytes = files.read(&format!("palettes/{kingdom}.pcx")).ok()??;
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

/// Makes `<parent>/<name>` from the map at `map` in the game folder `folder`,
/// or in its mission archive `archive`. Nothing is left behind if it fails.
pub fn import(
    parent: &Path,
    name: &str,
    folder: &Path,
    map: &str,
    archive: Option<&str>,
    choice: Fit,
    progress: &dyn Fn(Progress),
) -> Result<Imported, String> {
    let at = |stage, done| progress(Progress { stage, done });
    at(Stage::Read, 0.0);
    let install = open(folder)?;
    let held = mission(&install, folder, archive)?;
    let files = Files {
        install: &install,
        mission: held.as_ref(),
    };
    let read_map = Map::read(&read(&files, map)?).map_err(|e| format!("{map}: {e}"))?;
    let (width, height) = (read_map.width / 2 * TILE, read_map.height / 2 * TILE);
    let reader = |path: &str| files.read(path);
    let mut ground = CorrectedGround::new(&read_map, &reader, GroundOptions::default())
        .map_err(|e| format!("{map}: {e}"))?;
    let fitted = fitted(width, height, ground.north_strip(), choice)?;
    let ota = ota(&files, map);
    let defs = ta_place::feature_defs(&files)?;
    let places = ta_place::places(&read_map, &defs, ota.as_ref(), &fitted);
    let details = details(install.game(), ota.as_ref());
    let in_space = details
        .planet
        .as_deref()
        .is_some_and(|planet| planet.eq_ignore_ascii_case("metal"));
    let mut sea = Sea::new(read_map.sea_level.min(255), ota.as_ref());
    at(Stage::Read, 1.0);

    let (texture, heightmap, metalmap, typemap, folder) = in_new_folder(parent, name, |folder| {
        let texture = folder.join("texture.png");
        survey(&mut ground, &mut sea)?;
        write_texture(&texture, &mut ground, &fitted, &sea, &|done| {
            at(Stage::Ground, done)
        })?;
        if sea.water().is_some_and(|water| water.lava) {
            write_bar_lava(folder)?;
        }
        if sea.water().is_some() {
            write_flat_water(&folder.join("maps"))?;
            write_still_water(folder)?;
        }
        if in_space {
            ta_sky::write_space(&folder.join("maps"))?;
        }
        write_flat_detail(&folder.join("maps"))?;
        let heightmap = folder.join("heightmap.png");
        write_heightmap(&heightmap, &ground, &fitted)?;
        let cells = |file: &str, bytes: Option<&Vec<u8>>| {
            bytes
                .map(|bytes| write_cells(&folder.join(file), &fitted, bytes))
                .transpose()
        };
        let metalmap = cells("metalmap.png", places.metal_map.as_ref())?;
        let typemap = cells("typemap.png", places.type_map.as_ref())?;
        at(Stage::Ground, 1.0);
        Ok((texture, heightmap, metalmap, typemap, folder.to_path_buf()))
    })?;

    let (units_across, units_down) = fitted.units();
    let level = read_map.sea_level.min(255) as i32;
    Ok(Imported {
        kingdoms: install.game() == Game::Kingdoms,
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
        weather: places.weather,
        metalmap,
        typemap,
        water: sea.water(),
        dropped: places.dropped,
        name: details.name,
        description: details.description,
        planet: details.planet,
        sky_box: in_space.then_some(ta_sky::SPACE),
    })
}

/// The scenery of the map at `map`, placed as [`import`] with the same fit
/// places everything else, without correcting the ground.
pub fn scenery(
    folder: &Path,
    map: &str,
    archive: Option<&str>,
    choice: Fit,
) -> Result<Scenery, String> {
    let install = open(folder)?;
    let held = mission(&install, folder, archive)?;
    let files = Files {
        install: &install,
        mission: held.as_ref(),
    };
    let read_map = Map::read(&read(&files, map)?).map_err(|e| format!("{map}: {e}"))?;
    let (width, height) = (read_map.width / 2 * TILE, read_map.height / 2 * TILE);
    let fitted = fitted(width, height, read_map.north_strip(), choice)?;
    let defs = ta_place::feature_defs(&files)?;
    Ok(ta_place::scenery(&read_map, &defs, &fitted))
}

fn fitted(width: usize, height: usize, north: usize, choice: Fit) -> Result<Fitted, String> {
    ta_fit::fit(width, height, north, choice)
        .ok_or_else(|| "This map is too small to crop. Pad it instead.".to_string())
}

/// TA has no detail texture, and a map that names none gets the engine's grain.
/// The ground shader adds `texture * 2 - 1` to the art (`SMFFragProg.glsl`), so
/// grey 127 is within half a level of adding nothing. It is the engine's own
/// stand-in for a detail texture it cannot read (`SMFReadMap.cpp`).
fn write_flat_detail(maps: &Path) -> Result<(), String> {
    write_flat_png(
        &maps.join(FLAT_DETAIL),
        (1, 1),
        png::ColorType::Rgb,
        png::BitDepth::Eight,
        &[127; 3],
    )
}

/// The engine bends what is under water by the slopes in its water's normal map,
/// so this one, which `taProject.ts` names, is level.
fn write_flat_water(maps: &Path) -> Result<(), String> {
    write_flat_png(
        &maps.join(FLAT_WATER),
        (4, 4),
        png::ColorType::Rgb,
        png::BitDepth::Eight,
        &[128, 128, 255],
    )
}

/// The engine moves its water up and down, and a map can stop it only with a
/// shader of its own.
fn write_still_water(folder: &Path) -> Result<(), String> {
    let shaders = folder.join("shaders").join("GLSL");
    let shader = include_str!("../assets/still_water.glsl");
    std::fs::create_dir_all(&shaders)
        .and_then(|()| std::fs::write(shaders.join("BumpWaterVS.glsl"), shader))
        .map_err(|e| format!("could not write shaders/GLSL/BumpWaterVS.glsl: {e}"))
}

fn write_bar_lava(folder: &Path) -> Result<(), String> {
    let config = folder.join("mapconfig");
    std::fs::create_dir_all(&config)
        .and_then(|()| std::fs::write(config.join("lava.lua"), ta_water::BAR_LAVA))
        .map_err(|e| format!("could not write mapconfig/lava.lua: {e}"))
}

/// Shows `sea` the art under water, a pixel in every 7 each way. TA's tiles are
/// 32 across, so a step that divides them would see the same few pixels of each.
fn survey(ground: &mut CorrectedGround, sea: &mut Sea) -> Result<(), String> {
    const STEP: usize = 7;
    let (width, height) = ground.size();
    let mut row = vec![0; width * 3];
    for z in (0..height).step_by(STEP) {
        ground.rows(z..z + 1, &mut row).map_err(|e| e.to_string())?;
        for (x, pixel) in row.as_chunks::<3>().0.iter().enumerate().step_by(STEP) {
            sea.count(ground.height_at(x as f32, z as f32), *pixel);
        }
    }
    sea.settle();
    Ok(())
}

/// The colour type of a ground picture this size. `mapcompile` crashes on more
/// than 2^30 bytes of RGB, where it turns it into RGBA, but takes RGBA as it is.
fn texture_colour(width: usize, height: usize) -> png::ColorType {
    if width * height * 3 > 1 << 30 {
        png::ColorType::Rgba
    } else {
        png::ColorType::Rgb
    }
}

fn write_texture(
    path: &Path,
    ground: &mut CorrectedGround,
    fitted: &Fitted,
    sea: &Sea,
    progress: &dyn Fn(f64),
) -> Result<(), String> {
    let (width, height) = (fitted.across.size, fitted.down.size);
    let source_stride = ground.size().0 * 3;
    let columns: Vec<usize> = (0..width).map(|x| fitted.across.pixel(x) * 3).collect();
    // The rows of the TA map that the band being written takes from.
    let mut first = 0;
    let mut band = Vec::new();
    let colour = texture_colour(width, height);
    write_png(
        path,
        (width as u32, height as u32),
        colour,
        png::BitDepth::Eight,
        |y, row| {
            if y % BAND == 0 {
                progress(f64::from(y) / height as f64);
                let rows =
                    (y as usize..height.min((y + BAND) as usize)).map(|y| fitted.down.pixel(y));
                first = rows.clone().min().unwrap_or(0);
                let end = rows.max().map_or(0, |last| last + 1);
                band.resize((end - first) * source_stride, 0);
                ground
                    .rows(first..end, &mut band)
                    .map_err(|e| e.to_string())?;
            }
            let z = fitted.down.pixel(y as usize);
            let source = &band[(z - first) * source_stride..];
            let channels = colour.samples();
            for (out, &from) in row.chunks_exact_mut(channels).zip(&columns) {
                let mut pixel = [source[from], source[from + 1], source[from + 2]];
                sea.paint(ground.height_at((from / 3) as f32, z as f32), &mut pixel);
                out[..3].copy_from_slice(&pixel);
                out[3..].fill(255);
            }
            Ok(())
        },
    )
}

fn write_heightmap(path: &Path, ground: &CorrectedGround, fitted: &Fitted) -> Result<(), String> {
    /// Pixels between the samples of a heightmap.
    const SPACING: usize = 8;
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
mod tests {
    use std::collections::BTreeMap;

    use super::*;
    use coilbox_springlua::SpringLua;

    const SEA: u32 = 75;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("coilbox-mapconv-ta-{}-{tag}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("game/maps")).unwrap();
        std::fs::create_dir_all(dir.join("game/palettes")).unwrap();
        // Colour n is grey n.
        let palette: Vec<u8> = (0..=255u8).flat_map(|n| [n, n, n, 0]).collect();
        std::fs::write(dir.join("game/palettes/palette.pal"), palette).unwrap();
        dir
    }

    /// A TA map of `tiles` by `tiles` ground tiles. Each column of tiles is one
    /// grey, ten times its number, and `height` gives each cell's height.
    fn tnt(tiles: usize, height: impl Fn(usize, usize) -> u8) -> Vec<u8> {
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

    fn put(dir: &Path, path: &str, bytes: impl AsRef<[u8]>) {
        std::fs::write(dir.join("game").join(path), bytes).unwrap();
    }

    fn run(dir: &Path, map: &str, fit: Fit) -> Result<Imported, String> {
        import(dir, "Made", &dir.join("game"), map, None, fit, &|_| {})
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
        import(dir, name, &dir.join("game"), &map, None, Fit::Pad, &|_| {}).unwrap()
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
        assert!(wet.folder.join("maps").join(FLAT_WATER).is_file());
        assert!(!dry.folder.join("maps").join(FLAT_WATER).exists());
        assert!(wet.folder.join("shaders/GLSL/BumpWaterVS.glsl").is_file());
        assert!(!dry.folder.join("shaders").exists());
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
    fn a_lava_map_ships_the_file_that_stops_bar_drawing_acid() {
        let dir = temp_dir("bar_lava");
        let flat = tnt(40, |_, _| 0);
        let made = with_ota(&dir, "lava", &flat, "lavaworld=1;");
        let lava = SpringLua::new(made.folder)
            .unwrap()
            .include_value("mapconfig/lava.lua")
            .unwrap();
        // BAR's gadget fails as it starts without a tide.
        assert_eq!(lava["tideRhythm"][0].as_array().map(Vec::len), Some(3));
        assert_eq!(lava["level"].as_f64(), Some(1.0));
        assert_eq!(lava["grow"].as_f64(), Some(0.0));
        assert_eq!(lava["damage"].as_f64(), Some(0.0));

        let acid = with_ota(&dir, "acid", &flat, "waterdoesdamage=1;\nwaterdamage=6;");
        assert!(!acid.folder.join("mapconfig/lava.lua").exists());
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

    /// A TA:K map of 40 by 40 tiles of flat ground: the west half shows one
    /// picture and the east another. A sacred stone stands at cell (40, 40).
    fn tak_map() -> Vec<u8> {
        let (cells, tiles) = (80usize, 40usize);
        let mut out = vec![0; 48];
        let mut append = |part: Vec<u8>| {
            let at = out.len() as u32;
            out.extend(part);
            at
        };
        let heights = append(vec![0; cells * cells]);
        let mut features = vec![0xff; cells * cells * 2];
        features[(40 * cells + 40) * 2..][..2].copy_from_slice(&[0, 0]);
        let features = append(features);
        let mut name = vec![0; 4];
        name.extend(b"stone");
        name.resize(132, 0);
        let names = append(name);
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
            1,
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

    fn jpg(grey: u8) -> Vec<u8> {
        let mut bytes = std::io::Cursor::new(Vec::new());
        image::RgbImage::from_pixel(32, 32, image::Rgb([grey; 3]))
            .write_to(&mut bytes, image::ImageFormat::Jpeg)
            .unwrap();
        bytes.into_inner()
    }

    /// A version 2 archive of `files`, by folder and name, with nothing
    /// compressed.
    fn archive(files: &[(&str, &str, Vec<u8>)]) -> Vec<u8> {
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
                metal: 1.5
            }]
        );
        let art = texture(&made);
        let grey = |x: i32| art.get_pixel((x + made.offset_x) as u32, 1000).0[0];
        assert_eq!((grey(100), grey(1000)), (50, 150));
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
            let made = import(&out, stem, &game, &listed.path, archive, Fit::Pad, &|_| {}).unwrap();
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
            let made = import(&out, &name, &game, &map, None, fit, &|_| {}).unwrap();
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
}
