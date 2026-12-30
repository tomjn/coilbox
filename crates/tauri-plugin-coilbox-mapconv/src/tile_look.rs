//! What a map needs beside its settings for its terrain tiles to look and play as in the
//! game they are from (#6592). The author gives a map the look of a tile set with a
//! button on the Compile page, or that of a world in Sky and light (#6549), and Compile
//! then writes these.
//!
//! An import of a Total Annihilation map writes the same files (`ta_import.rs`).

use std::collections::BTreeMap;
use std::path::Path;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::placer::{self, on_disk, Placement};
use crate::project::write_png;
use crate::project_files;
use crate::sea_floor::SeaFloor;
use crate::sidecar::CompileOpts;
use crate::tile_ground::{self, Placed};
use crate::{heightmap, materials, ta_import, ta_sky, ta_water};

/// The terrain types that Compile reads when only aircraft can cross some of the ground,
/// in the project's folder.
pub const TYPES_FILE: &str = "coilbox-tiles-types.png";

/// The files that [`write`] made, beside the map's folders.
pub(crate) const RECORD_FILE: &str = "coilbox-tile-look.json";

/// The pixels of a side of a cell of the type map, and the height samples.
const CELL: usize = 16;
const CELL_STEP: usize = CELL / 8;
/// `mapcompile` makes a map of whole steps of this many pixels.
const PICTURE_STEP: u32 = 1024;

/// The look that the author gave the map.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Look {
    /// The project's folder, which [`TYPES_FILE`] is written to.
    pub folder: String,
    /// The world, as Total Annihilation calls it.
    #[serde(default)]
    planet: String,
    /// `None` for a world with no sea.
    #[serde(default)]
    water: Option<Water>,
    /// The number of the terrain type for lava and cloud, where the map has one.
    #[serde(default)]
    uncrossable: Option<u8>,
    /// Whether the ground keeps the author's own detail texture. `mapinfo_write.rs` puts
    /// the flat one in the settings wherever its file is.
    #[serde(default)]
    own_ground: bool,
    /// What the sea floor is painted as, where the author wants it painted.
    #[serde(default)]
    pub sea_floor: Option<SeaFloor>,
}

#[derive(Debug, Clone, Deserialize)]
struct Water {
    /// Whether it is lava or the cloud of Slate, which only aircraft can cross.
    #[serde(default)]
    lava: bool,
}

impl Look {
    fn is_lava(&self) -> bool {
        self.water.as_ref().is_some_and(|water| water.lava)
    }
}

enum Holds {
    Bytes(fn() -> Result<Vec<u8>, String>),
    /// The text of a file that starts with [`placer::MARKER`].
    Gadget(&'static str),
}

struct File {
    path: &'static str,
    holds: Holds,
    /// Whether a look has this file.
    wanted: fn(&Look) -> bool,
}

impl File {
    fn bytes(&self) -> Result<Vec<u8>, String> {
        match self.holds {
            Holds::Bytes(bytes) => bytes(),
            Holds::Gadget(text) => Ok(text.into()),
        }
    }
}

/// The grain of steel close up, which the Metal look has for its detail texture.
pub(crate) const GRAIN_FILE: &str = "metal_detail.png";

static FILES: [File; 9] = [
    File {
        path: "maps/flat_detail.png",
        holds: Holds::Bytes(ta_import::flat_detail),
        wanted: |look| !look.own_ground,
    },
    File {
        path: ta_import::FLAT_WATER,
        holds: Holds::Bytes(ta_import::flat_water),
        wanted: |look| look.water.is_some(),
    },
    File {
        path: ta_import::STILL_WATER,
        holds: Holds::Bytes(|| Ok(ta_import::STILL_WATER_GLSL.into())),
        wanted: |look| look.water.is_some(),
    },
    File {
        path: ta_sky::SPACE_FILE,
        holds: Holds::Bytes(|| Ok(ta_sky::space())),
        wanted: |look| look.planet.eq_ignore_ascii_case("metal"),
    },
    File {
        path: ta_sky::LOOK_SPACE_FILE,
        holds: Holds::Bytes(|| Ok(ta_sky::look_space())),
        wanted: |look| look.planet.eq_ignore_ascii_case("coilbox metal"),
    },
    File {
        path: "maps/metal_detail.png",
        holds: Holds::Bytes(materials::grain),
        wanted: |look| look.planet.eq_ignore_ascii_case("coilbox metal"),
    },
    File {
        path: ta_import::BAR_LAVA,
        holds: Holds::Bytes(|| Ok(ta_water::BAR_LAVA.into())),
        wanted: Look::is_lava,
    },
    File {
        path: ta_import::BAR_LAVA_GADGET,
        holds: Holds::Gadget(ta_import::BAR_LAVA_GADGET_LUA),
        wanted: Look::is_lava,
    },
    File {
        path: ta_import::UNBUILDABLE,
        holds: Holds::Gadget(ta_import::UNBUILDABLE_LUA),
        wanted: |look| look.uncrossable.is_some(),
    },
];

/// The files that [`write`] made, so that one of the author's or an import's is never
/// taken away.
#[derive(Debug, Default, Deserialize, Serialize)]
struct Record {
    /// The hash of what was written, by path in the map's folder. A later coilbox can
    /// write something else, and still has to tell this file from one that the author
    /// changed. The paths can come from someone else, so they are only ever compared
    /// with those of [`FILES`].
    files: BTreeMap<String, String>,
}

pub(crate) fn hash(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Writes the files of `look` under the map's `root`, and removes those of an earlier
/// look. A file of the author's is left as it is, and one that an earlier coilbox wrote
/// is brought up to date.
pub fn write(root: &Path, look: Option<&Look>) -> Result<(), String> {
    let record_path = root.join(RECORD_FILE);
    let last: Record = std::fs::read(&record_path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    if look.is_none() && last.files.is_empty() {
        return Ok(());
    }
    coilbox_portable::refuse_read_only(root)?;
    let (wanted, others): (Vec<&File>, Vec<&File>) = FILES
        .iter()
        .partition(|file| look.is_some_and(|look| (file.wanted)(look)));
    let made: Vec<(&File, &String)> = others
        .into_iter()
        .filter_map(|file| Some((file, last.files.get(file.path)?)))
        .collect();
    remove(root, &made)?;

    let mut files = BTreeMap::new();
    let mut new: Vec<(&File, Vec<u8>)> = Vec::new();
    for file in &wanted {
        let path = on_disk(root, file.path);
        let was = last.files.get(file.path);
        // A link is replaced, because it can lead anywhere.
        let missing = path.symlink_metadata().is_err() || project_files::is_link(&path);
        if missing || was.is_some_and(|was| is_as_written(&path, was)) {
            let bytes = file.bytes()?;
            let now = hash(&bytes);
            if missing || was != Some(&now) {
                new.push((file, bytes));
            }
            files.insert(file.path.to_string(), now);
        } else if let Some(was) = was {
            files.insert(file.path.to_string(), was.clone());
        }
    }
    // Before the files, so that a compile that fails here leaves none that is not in it.
    if !files.is_empty() {
        let json = serde_json::to_vec(&Record { files }).map_err(|e| e.to_string())?;
        project_files::write(root, &record_path, json)?;
    } else if record_path.symlink_metadata().is_ok() {
        project_files::remove(root, &record_path)?;
    }

    for (file, bytes) in new {
        if matches!(file.holds, Holds::Bytes(_)) {
            project_files::write(root, &on_disk(root, file.path), bytes)?;
        }
    }
    let mut gadgets = Placement::default();
    for file in wanted {
        if let Holds::Gadget(text) = file.holds {
            placer::write_ours(root, file.path, text, &mut gadgets)?;
        }
    }
    if !gadgets.written.is_empty() {
        placer::write_handlers(root)?;
    }
    Ok(())
}

/// Whether the file at `path` still has the hash `was`, which it was written with.
pub(crate) fn is_as_written(path: &Path, was: &str) -> bool {
    path.is_file() && std::fs::read(path).is_ok_and(|bytes| hash(&bytes) == was)
}

/// Removes `files`, each with the hash it was written with, from the map's `root`, but for
/// those that the author has changed.
fn remove(root: &Path, files: &[(&File, &String)]) -> Result<(), String> {
    let mut gadgets = Placement::default();
    for (file, was) in files {
        let path = on_disk(root, file.path);
        match file.holds {
            Holds::Gadget(_) => placer::remove_ours(root, file.path, &mut gadgets)?,
            Holds::Bytes(_) => {
                if is_as_written(&path, was) {
                    project_files::remove(root, &path)?;
                }
            }
        }
    }
    if !gadgets.removed.is_empty() {
        placer::clear_handlers(root, &mut gadgets)?;
    }
    if !files.is_empty() {
        for rel in [
            "mapconfig",
            "shaders/GLSL",
            "shaders",
            "LuaGaia/Gadgets",
            "LuaGaia",
        ] {
            project_files::remove_empty_folder(root, &on_disk(root, rel));
        }
    }
    Ok(())
}

/// The options with a type map in which only aircraft can cross lava and cloud, over the
/// author's own. `opts` has the heights with the tiles.
///
/// All that is under water is lava on a map with that look, because the damage is for the
/// whole map too. On another, only what is under water on a tile with a sea of it is.
pub fn apply_types(
    mut opts: CompileOpts,
    look: Option<&Look>,
    tiles: Option<&Placed>,
    out_dir: &Path,
) -> Result<CompileOpts, String> {
    let Some((look, kind)) = look.and_then(|look| Some((look, look.uncrossable?))) else {
        return Ok(opts);
    };
    if kind == 0 {
        return Err("Terrain type 0 is for all other ground, so lava cannot have it.".into());
    }
    if tiles.is_none() && !look.is_lava() {
        return Ok(opts);
    }
    let need = |what: &str| format!("Lava needs a {what}, and there is none.");
    let heights = opts.heightmap.as_ref().ok_or_else(|| need("Heightmap"))?;
    let range = (
        opts.minh.ok_or_else(|| need("Min height"))?,
        opts.maxh.ok_or_else(|| need("Max height"))?,
    );
    // `mapcompile` runs in `out_dir`, so a relative path starts there.
    let picture = out_dir.join(&opts.maintexture);
    let size = heightmap::dimensions(&picture)
        .map_err(|e| format!("could not read {}: {e}", picture.display()))?;
    let whole = |side: u32| side / PICTURE_STEP * PICTURE_STEP;
    let size = (whole(size.0), whole(size.1));
    let cells = (size.0 as usize / CELL, size.1 as usize / CELL);
    let folder = Path::new(&look.folder);
    coilbox_portable::refuse_read_only(folder)?;
    let path = folder.join(TYPES_FILE);

    let own = match &opts.typemap {
        None => None,
        Some(own) => {
            let own = out_dir.join(own);
            if heightmap::same_file(&own, &path) {
                return Err(format!(
                    "{TYPES_FILE} is where the types with the lava are written. Choose your own file."
                ));
            }
            let read = crate::open_image(&own)
                .map_err(|e| format!("could not read {}: {e}", own.display()))?;
            // `mapcompile` makes a colour grey in a way of its own, so it is given the
            // colours. It takes the high byte of a deeper picture.
            Some(read.into_rgb16())
        }
    };
    let lava_tiles = tiles
        .filter(|_| !look.is_lava())
        .map(|tiles| {
            tile_ground::squares(tiles, size, |tile| {
                matches!(tile.sea.as_deref(), Some("lava" | "cloud"))
            })
        })
        .transpose()?;

    let columns = cells.0 * CELL_STEP + 1;
    let source = heightmap::read(&out_dir.join(heights), size)?;
    let samples = (columns, cells.1 * CELL_STEP + 1);
    let words = tile_ground::compiled(&source, samples, opts.noclamp);
    // Ground that is level with the water can come out one step of the file lower.
    let step = (range.1 - range.0).abs() / 65535.0;
    let under: Vec<bool> = words
        .iter()
        .map(|&word| tile_ground::height_of(word, range) < -step)
        .collect();
    let type_at = |x: usize, y: usize| {
        let first = (y * columns + x) * CELL_STEP;
        // A cell is two squares of the heightmap wide, so three samples.
        let wet =
            (0..=CELL_STEP).any(|row| under[first + row * columns..][..=CELL_STEP].contains(&true));
        let here = lava_tiles.as_ref().is_none_or(|squares| {
            let square = |cell: usize| cell * CELL / tile_ground::SQUARE;
            squares[square(y) * square(cells.0) + square(x)]
        });
        if wet && here {
            return [kind; 3];
        }
        // The pixel that `mapcompile` takes from one of another size.
        own.as_ref().map_or([0; 3], |own| {
            let at = |cell: usize, of: usize, side: u32| (cell * side as usize / of) as u32;
            let (x, y) = (at(x, cells.0, own.width()), at(y, cells.1, own.height()));
            own.get_pixel(x, y).0.map(|part| (part >> 8) as u8)
        })
    };
    write_png(
        &path,
        (cells.0 as u32, cells.1 as u32),
        png::ColorType::Rgb,
        png::BitDepth::Eight,
        |y, row| {
            for (x, out) in row.as_chunks_mut::<3>().0.iter_mut().enumerate() {
                *out = type_at(x, y as usize);
            }
            Ok(())
        },
    )?;
    opts.typemap = Some(path.to_string_lossy().into_owned());
    Ok(opts)
}

#[cfg(test)]
mod tests;
