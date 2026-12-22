//! Starts a mapping project from a map in the player's copy of Total
//! Annihilation (#6437): lists the maps of a game folder, and writes a chosen
//! one's corrected ground as `texture.png` and `heightmap.png`, with the metal
//! and type maps that [`ta_place`] makes of what the map holds (#6438). The
//! water painted into the art, other than lava, is taken out by [`ta_water`]
//! (#6440).

use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread;

use coilbox_ta::{CorrectedGround, Game, GroundOptions, Install, Map, MapSummary, Palette};
use coilbox_tdf::Document;
use serde::Serialize;

use crate::project::{new_project_folder, write_png};
use crate::ta_fit::{self, Fit, Fitted};
use crate::ta_place::{self, Point, Scenery, Spot, Weather};
use crate::ta_water::{Sea, Water};

/// The widest or longest map coilbox makes, in map size units.
const MAX_UNITS: u32 = 32;
/// Pixels of ground picture in a map size unit.
const UNIT_PIXELS: f64 = 512.0;
/// Rows of the picture made at a time.
const BAND: u32 = 512;
/// Colour of the minimap's longer side.
const MINIMAP_SIDE: usize = 252;
/// Pixels of a ground tile.
const TILE: usize = 32;

/// One map in the list.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Listed {
    /// Its path in the install.
    pub path: String,
    pub name: String,
    /// The `.ota`'s own text, such as "2, 3, 4".
    pub players: Option<String>,
    /// The TA map's ground, in map size units.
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
    /// Starts, deposits and vents the crop left outside the map.
    pub dropped: usize,
    /// From the map's `.ota`, where it has one.
    pub name: Option<String>,
    pub description: Option<String>,
}

/// What a map's `.ota` says about it.
#[derive(Default)]
struct Details {
    name: Option<String>,
    description: Option<String>,
    players: Option<String>,
}

/// The map's `.ota`, where it has one that reads.
fn ota(install: &Install, map: &str) -> Option<Document> {
    let ota = format!("{}.ota", &map[..map.len() - ".tnt".len()]);
    let bytes = install.read(&ota).ok()??;
    coilbox_tdf::parse(&coilbox_tdf::decode(&bytes).0).ok()
}

fn details(ota: Option<&Document>) -> Details {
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
        description: value("missiondescription"),
        players: value("numplayers"),
    }
}

fn file_stem(map: &str) -> &str {
    let name = map.rsplit('/').next().unwrap_or(map);
    &name[..name.len() - ".tnt".len()]
}

fn open(folder: &Path) -> Result<Install, String> {
    Install::open(folder).map_err(|e| e.to_string())
}

fn read(install: &Install, path: &str) -> Result<Vec<u8>, String> {
    install
        .read(path)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("{path} is not in the game folder"))
}

/// The maps of the game folder `folder`, by name. Their minimaps are written to
/// `cache`, where there is one. A folder of another game has none.
pub fn list(folder: &Path, cache: Option<&Path>) -> Result<Listing, String> {
    let install = open(folder)?;
    let mut listing = Listing {
        maps: Vec::new(),
        unread: 0,
        reason: None,
    };
    if install.game() != Game::TotalAnnihilation {
        return Ok(listing);
    }
    let paths: Vec<String> = install
        .files("maps")
        .map_err(|e| e.to_string())?
        .into_iter()
        .filter(|path| path.to_ascii_lowercase().ends_with(".tnt"))
        .collect();
    // With no palette the maps still list, without their pictures.
    let palette = read(&install, "palettes/palette.pal")
        .ok()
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
                        let Some(path) = paths.get(at) else {
                            return done;
                        };
                        done.push((at, listed(&install, path, palette.as_ref(), cache)));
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
    listing
        .maps
        .sort_by_cached_key(|map| (map.name.to_lowercase(), map.path.clone()));
    Ok(listing)
}

fn listed(
    install: &Install,
    path: &str,
    palette: Option<&Palette>,
    cache: Option<&Path>,
) -> Result<Listed, String> {
    let summary = MapSummary::read(&read(install, path)?).map_err(|e| format!("{path}: {e}"))?;
    let details = details(ota(install, path).as_ref());
    let (width, height) = (summary.width / 2 * TILE, summary.height / 2 * TILE);
    // The north strip moves the offset and not the size, so it is not needed.
    let size = |choice| ta_fit::fit(width, height, 0, choice).map(|fitted| fitted.units());
    Ok(Listed {
        path: path.to_string(),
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
    let (width, height) = if across >= down {
        (MINIMAP_SIDE, MINIMAP_SIDE * down / across.max(1))
    } else {
        (MINIMAP_SIDE * across / down, MINIMAP_SIDE)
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

/// Makes `<parent>/<name>` from the map at `map` in the game folder `folder`.
/// Nothing is left behind if it fails.
pub fn import(
    parent: &Path,
    name: &str,
    folder: &Path,
    map: &str,
    choice: Fit,
    progress: &dyn Fn(Progress),
) -> Result<Imported, String> {
    let at = |stage, done| progress(Progress { stage, done });
    at(Stage::Read, 0.0);
    let install = open(folder)?;
    if install.game() != Game::TotalAnnihilation {
        return Err(format!(
            "{} is not a Total Annihilation folder",
            folder.display()
        ));
    }
    let read_map = Map::read(&read(&install, map)?).map_err(|e| format!("{map}: {e}"))?;
    // The size does not depend on the north strip, so a map that is too large
    // is refused before its ground is worked out.
    let (width, height) = (read_map.width / 2 * TILE, read_map.height / 2 * TILE);
    check_size(&fitted(width, height, 0, choice)?)?;
    let files = |path: &str| install.read(path);
    let mut ground = CorrectedGround::new(&read_map, &files, GroundOptions::default())
        .map_err(|e| format!("{map}: {e}"))?;
    let fitted = fitted(width, height, ground.north_strip(), choice)?;
    let ota = ota(&install, map);
    let defs = ta_place::feature_defs(&install)?;
    let places = ta_place::places(&read_map, &defs, ota.as_ref(), &fitted);
    let details = details(ota.as_ref());
    let mut sea = Sea::new(read_map.sea_level.min(255), ota.as_ref());
    at(Stage::Read, 1.0);

    let (texture, heightmap, metalmap, typemap, folder) = in_new_folder(parent, name, |folder| {
        let texture = folder.join("texture.png");
        write_texture(&texture, &mut ground, &fitted, &mut sea, &|done| {
            at(Stage::Ground, done)
        })?;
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
    })
}

/// The scenery of the map at `map`, placed as [`import`] with the same fit
/// places everything else, without correcting the ground.
pub fn scenery(folder: &Path, map: &str, choice: Fit) -> Result<Scenery, String> {
    let install = open(folder)?;
    let read_map = Map::read(&read(&install, map)?).map_err(|e| format!("{map}: {e}"))?;
    let (width, height) = (read_map.width / 2 * TILE, read_map.height / 2 * TILE);
    check_size(&fitted(width, height, 0, choice)?)?;
    let fitted = fitted(width, height, read_map.north_strip(), choice)?;
    let defs = ta_place::feature_defs(&install)?;
    Ok(ta_place::scenery(&read_map, &defs, &fitted))
}

fn fitted(width: usize, height: usize, north: usize, choice: Fit) -> Result<Fitted, String> {
    ta_fit::fit(width, height, north, choice)
        .ok_or_else(|| "This map is too small to crop. Pad it instead.".to_string())
}

fn check_size(fitted: &Fitted) -> Result<(), String> {
    let (width, height) = fitted.units();
    if width > MAX_UNITS || height > MAX_UNITS {
        return Err(format!(
            "This map is {width} by {height}. The largest map coilbox makes is {MAX_UNITS} by {MAX_UNITS}."
        ));
    }
    Ok(())
}

/// Runs `write` on a new project folder, and removes the folder if it fails.
/// It is new, so nothing of the author's is in it, and a retry can use the name.
fn in_new_folder<T>(
    parent: &Path,
    name: &str,
    write: impl FnOnce(&Path) -> Result<T, String>,
) -> Result<T, String> {
    let folder = new_project_folder(parent, name)?;
    write(&folder).inspect_err(|_| {
        let _ = std::fs::remove_dir_all(&folder);
    })
}

fn write_texture(
    path: &Path,
    ground: &mut CorrectedGround,
    fitted: &Fitted,
    sea: &mut Sea,
    progress: &dyn Fn(f64),
) -> Result<(), String> {
    let (width, height) = (fitted.across.size, fitted.down.size);
    let source_stride = ground.size().0 * 3;
    let columns: Vec<usize> = (0..width).map(|x| fitted.across.pixel(x) * 3).collect();
    // The rows of the TA map that the band being written takes from.
    let mut first = 0;
    let mut band = Vec::new();
    write_png(
        path,
        (width as u32, height as u32),
        png::ColorType::Rgb,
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
            for (pixel, &from) in row.as_chunks_mut::<3>().0.iter_mut().zip(&columns) {
                pixel.copy_from_slice(&source[from..from + 3]);
                sea.take(ground.height_at((from / 3) as f32, z as f32), pixel);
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
    use super::*;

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
        import(dir, "Made", &dir.join("game"), map, fit, &|_| {})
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
        let found = scenery(&dir.join("game"), "maps/trees.tnt", Fit::Crop).unwrap();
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
    fn a_map_that_is_too_large_is_refused_with_both_sizes() {
        let dir = temp_dir("large");
        put(&dir, "maps/seas.tnt", tnt(640, |_, _| 0));
        let error = run(&dir, "maps/seas.tnt", Fit::Pad).unwrap_err();
        assert_eq!(
            error,
            "This map is 40 by 40. The largest map coilbox makes is 32 by 32."
        );
        assert!(!dir.join("Made").exists());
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
        import(dir, name, &dir.join("game"), &map, Fit::Pad, &|_| {}).unwrap()
    }

    #[test]
    fn the_water_is_the_average_of_the_art_that_was_under_it() {
        let dir = temp_dir("water");
        let flat = tnt(40, |_, _| 0);
        let dry = with_ota(&dir, "dry", &drained(flat.clone()), "");
        let wet = with_ota(&dir, "wet", &flat, "planet=Red Planet;");
        assert_eq!(dry.water, None);
        let art = texture(&dry);
        let sum: u64 = art.pixels().map(|p| u64::from(p.0[0])).sum();
        let count = u64::from(art.width()) * u64::from(art.height());
        let mean = ((sum + count / 2) / count) as u8;
        let water = wet.water.clone().unwrap();
        assert_eq!(water.colour, [mean; 3]);
        assert_eq!((water.lava, water.damage), (false, None));
        // Deep water is all bed: the colour of Mars, at half its brightness.
        assert_eq!(texture(&wet).get_pixel(900, 900).0, [66, 39, 27]);
    }

    #[test]
    fn no_pixel_above_the_sea_level_changes() {
        let dir = temp_dir("shore");
        // The east half is a hill.
        let hill = tnt(40, |x, _| if x < 40 { 0 } else { 200 });
        let dry = with_ota(&dir, "dry", &drained(hill.clone()), "");
        let wet = with_ota(&dir, "wet", &hill, "");
        let heights = image::open(&wet.heightmap).unwrap().into_luma16();
        let (before, after) = (texture(&dry), texture(&wet));
        let (mut above, mut changed) = (0, 0);
        for (x, z, height) in heights.enumerate_pixels() {
            let (x, z) = (x * 8, z * 8);
            if x >= before.width() || z >= before.height() {
                continue;
            }
            if u32::from(height.0[0]) > SEA * 257 {
                above += 1;
                assert_eq!(before.get_pixel(x, z), after.get_pixel(x, z), "{x} {z}");
            } else if before.get_pixel(x, z) != after.get_pixel(x, z) {
                changed += 1;
            }
        }
        assert!(above > 1000 && changed > 1000, "{above} {changed}");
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
    fn lava_keeps_the_art_it_was_painted_with() {
        let dir = temp_dir("molten");
        let flat = tnt(40, |_, _| 0);
        let dry = with_ota(&dir, "dry", &drained(flat.clone()), "");
        let lava = with_ota(&dir, "lava", &flat, "lavaworld=1;");
        assert!(lava.water.is_some());
        assert_eq!(texture(&lava), texture(&dry));
    }

    #[test]
    fn a_map_with_nothing_under_the_sea_keeps_its_art() {
        let dir = temp_dir("above");
        let high = tnt(40, |_, _| 200);
        let drained = with_ota(&dir, "dry", &drained(high.clone()), "");
        let made = with_ota(&dir, "high", &high, "lavaworld=1;");
        assert_eq!(made.water, None);
        assert_eq!(texture(&made), texture(&drained));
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
        let too_large = |m: &&Listed| m.pad.0 > MAX_UNITS || m.pad.1 > MAX_UNITS;
        for map in listing.maps.iter().filter(too_large) {
            println!("too large: {} {:?} {:?}", map.name, map.crop, map.pad);
        }
        let largest = listing
            .maps
            .iter()
            .filter(|m| !too_large(m))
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
            let made = import(&out, &name, &game, &map, fit, &|_| {}).unwrap();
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
