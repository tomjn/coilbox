//! The floor of the sea in the colour of the world that the author gave the map (issue
//! #6687). Total Annihilation draws no water, so the picture on the floor is the sea. On an
//! author's own ground there is sand there, which shows through the water of any world.
//!
//! Compile reads [`GROUND_FILE`] in place of the ground picture, with the terrain tiles on it
//! by then. `tile_ground.rs` paints the floor of the tiles by the same rule, because nothing
//! but marks may be painted on a tile's square after its blocks are fitted.
//! `src/mapconv/seaFloor.ts` has the same rule for the 3D view.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock, PoisonError};
use std::thread;

use serde::{Deserialize, Serialize};

use crate::ground_picture::{Ground, SOLID};
use crate::heightmap;
use crate::landforms::Landform;
use crate::patch_ground::{self, stamp, Patch};
use crate::sidecar::CompileOpts;
use crate::strokes::Squares;
use crate::ta_water::{Paint, Shows};
use crate::tile_blend::fall;
use crate::tile_ground::{self, compiled, Floor, SQUARE};
use crate::Cancel;

/// The ground picture that Compile reads when the sea floor is painted, in the project's
/// folder.
pub const GROUND_FILE: &str = "coilbox-sea-ground.png";

/// What it was made from, so an unchanged project does not write it again.
pub(crate) const RECORD_FILE: &str = "coilbox-sea.json";

/// Raise this when the same project would give another file than before.
const VERSION: u32 = 1;

/// The depth in elmos at which nothing is left of the author's floor.
const FADE: f64 = 4.0;

/// How much brighter and darker the speckle is at most, of the sea's own colour. Its values
/// are spread evenly, so its brightness varies by 0.12 of the mean, as that of Total
/// Annihilation's seas of ice and of its green planet does.
const SPECKLE: f32 = 0.208;

/// The mean colour of the picture of lava, which is that of Barathrum in `worlds.ts`.
const LAVA: [i16; 3] = [178, 28, 0];

/// What the sea of a world is painted as.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Water,
    Lava,
    Cloud,
}

/// The sea that the floor is painted as.
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
pub struct SeaFloor {
    /// The water that it is painted for.
    pub paint: Paint,
    /// The mean colour that it is to be seen in.
    pub colour: [u8; 3],
    pub kind: Kind,
}

/// A picture that repeats. `scripts/build-sea-floor.mjs` makes them.
struct Pattern {
    side: usize,
    pixels: Vec<[u8; 3]>,
}

impl Pattern {
    fn read(bytes: &[u8]) -> Self {
        let picture = image::load_from_memory(bytes)
            .expect("the picture comes with coilbox")
            .into_rgb8();
        Self {
            side: picture.width() as usize,
            pixels: picture.pixels().map(|pixel| pixel.0).collect(),
        }
    }

    fn at(&self, (x, y): (usize, usize)) -> [u8; 3] {
        self.pixels[y % self.side * self.side + x % self.side]
    }

    fn lava() -> &'static Self {
        static READ: OnceLock<Pattern> = OnceLock::new();
        READ.get_or_init(|| Self::read(include_bytes!("../../../shared/sea-floor/lava-floor.png")))
    }

    fn speckle() -> &'static Self {
        static READ: OnceLock<Pattern> = OnceLock::new();
        READ.get_or_init(|| Self::read(include_bytes!("../../../shared/sea-floor/sea-speckle.png")))
    }
}

fn mix(from: [u8; 3], to: [u8; 3], share: f32) -> [u8; 3] {
    std::array::from_fn(|n| {
        let (from, to) = (f32::from(from[n]), f32::from(to[n]));
        (from + (to - from) * share).round() as u8
    })
}

impl SeaFloor {
    /// How much of the floor at `depth` is the sea's.
    fn share(depth: f32) -> f32 {
        1.0 - fall(f64::from(depth), FADE) as f32
    }

    /// The colour that the sea is seen in at a pixel of the map.
    pub(crate) fn seen_at(&self, at: (usize, usize)) -> [u8; 3] {
        match self.kind {
            Kind::Cloud => self.colour,
            Kind::Lava => {
                let picture = Pattern::lava().at(at);
                std::array::from_fn(|n| {
                    let off = i16::from(self.colour[n]) - LAVA[n];
                    (i16::from(picture[n]) + off).clamp(0, 255) as u8
                })
            }
            Kind::Water => {
                let speckle = (f32::from(Pattern::speckle().at(at)[0]) - 128.0) / 127.0;
                self.colour.map(|part| {
                    let part = f32::from(part);
                    // No further up than white, or the mean of a bright sea would be darker.
                    let most = (part * SPECKLE).min(255.0 - part);
                    (part + speckle * most).round() as u8
                })
            }
        }
    }

    /// What to put on the bare floor `pixel`, at `depth` and at a pixel of the map. `slope`
    /// is as [`Paint::put_on_slope`] has it.
    pub(crate) fn put(
        &self,
        pixel: [u8; 3],
        depth: f32,
        slope: impl FnOnce() -> f32,
        at: (usize, usize),
    ) -> [u8; 3] {
        let share = Self::share(depth);
        if share <= 0.0 {
            return pixel;
        }
        let sea = self
            .paint
            .put_on_slope(Shows::Sea, depth, slope, self.seen_at(at));
        mix(pixel, sea, share)
    }

    /// The colour that a join of tiles is to take the bare floor `pixel` for at `depth`.
    pub(crate) fn as_seen(&self, pixel: [u8; 3], depth: f32) -> [u8; 3] {
        mix(pixel, self.colour, Self::share(depth))
    }

    /// Refuses the file that is written here as one of `sources`, the author's own.
    pub(crate) fn check(&self, folder: &Path, sources: &[PathBuf]) -> Result<(), String> {
        let ours = folder.join(GROUND_FILE);
        if sources
            .iter()
            .any(|source| heightmap::same_file(source, &ours))
        {
            return Err(format!(
                "{GROUND_FILE} is where the ground with its painted sea floor is written. Choose your own file."
            ));
        }
        self.paint.check()
    }
}

/// Paints the sea floor of `ground`, which can be a part of the map, but for the squares of
/// the map that are `tiled`. A hole stays as it is.
pub(crate) fn paint_ground(
    ground: &mut Ground,
    floor: &Floor,
    tiled: impl Fn(usize, usize) -> bool + Sync,
    cancel: &Cancel,
) -> Result<(), String> {
    let channels = ground.channels;
    let line = SQUARE * channels;
    let stride = ground.size.0 as usize * channels;
    let (first_column, first_row) = ground.corner;
    let paint_row = |row: usize, pixels: &mut [u8]| {
        for column in 0..stride / line {
            let on_map = (first_column + column, first_row + row);
            if tiled(on_map.0, on_map.1) || !floor.is_wet(on_map) {
                continue;
            }
            let places = (0..SQUARE).map(|y| y * stride + column * line);
            let mut square: Vec<u8> = places
                .clone()
                .flat_map(|at| pixels[at..at + line].chunks_exact(channels))
                .flat_map(|pixel| &pixel[..3])
                .copied()
                .collect();
            floor.paint_bare(on_map, &mut square);
            for (at, painted) in places.zip(square.as_chunks::<{ SQUARE * 3 }>().0) {
                let own = pixels[at..at + line].chunks_exact_mut(channels);
                for (own, painted) in own.zip(painted.as_chunks::<3>().0) {
                    if own.get(3).is_none_or(|&alpha| alpha >= SOLID) {
                        own[..3].copy_from_slice(painted);
                    }
                }
            }
        }
    };
    let rows = ground.size.1 as usize / SQUARE;
    let cores = thread::available_parallelism().map_or(1, usize::from);
    let share = rows.div_ceil(cores).max(1);
    let row_bytes = stride * SQUARE;
    thread::scope(|scope| {
        for (n, pixels) in ground.pixels.chunks_mut(share * row_bytes).enumerate() {
            let paint_row = &paint_row;
            scope.spawn(move || {
                for (row, pixels) in pixels.chunks_exact_mut(row_bytes).enumerate() {
                    if cancel.check().is_err() {
                        return;
                    }
                    paint_row(n * share + row, pixels);
                }
            });
        }
    });
    cancel.check()
}

/// What the file is made from. Any change to it makes it again.
#[derive(Serialize)]
struct MadeFrom<'a> {
    version: u32,
    source: &'a Path,
    /// Every file read, with its stamp.
    files: BTreeMap<PathBuf, String>,
    sea: &'a SeaFloor,
    /// Which squares of the map show a tile.
    tiled: &'a [bool],
    /// Those with heights change how deep the floor is.
    patches: Option<&'a [Patch]>,
    range: (f64, f64),
    noclamp: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    strokes: Option<&'a Squares>,
    #[serde(skip_serializing_if = "Option::is_none")]
    landforms: Option<Vec<&'a Landform>>,
}

#[derive(Deserialize, Serialize)]
struct Record {
    /// [`MadeFrom`] as text, because a number can change when JSON is read back.
    made_from: String,
    /// The stamp of the file, so that one changed since is written again.
    written: String,
}

/// The options with the author's sea floor painted on the ground picture. `opts` has the
/// ground and the heights with the `tiles`, and `patches` go on it afterwards. Without the
/// heights nothing is known to be under water, so then nothing changes.
///
/// # Errors
///
/// Says which file cannot be read or written, and stops when the run is cancelled.
pub(crate) fn apply(
    mut opts: CompileOpts,
    folder: &Path,
    sea: Option<&SeaFloor>,
    tiles: Option<&tile_ground::Placed>,
    patches: Option<&patch_ground::Placed>,
    out_dir: &Path,
    cancel: &Cancel,
) -> Result<CompileOpts, String> {
    let (Some(sea), Some(heights), Some(range)) = (sea, &opts.heightmap, opts.minh.zip(opts.maxh))
    else {
        return Ok(opts);
    };
    // `mapcompile` runs in `out_dir`, so a relative path starts there.
    let source = out_dir.join(&opts.maintexture);
    let heights = out_dir.join(heights);
    let unread = |e: image::ImageError| format!("could not read {}: {e}", source.display());
    let size = heightmap::dimensions(&source).map_err(unread)?;
    // `mapcompile` says why it will not take a picture of such a size.
    if [size.0, size.1]
        .iter()
        .any(|side| side % SQUARE as u32 != 0)
    {
        return Ok(opts);
    }
    coilbox_portable::refuse_read_only(folder)?;
    let across = size.0 as usize / SQUARE;
    let tiled = match tiles {
        Some(tiles) => tile_ground::squares(tiles, size, |_| true)?,
        None => vec![false; across * (size.1 as usize / SQUARE)],
    };
    let patches = patches.filter(|patches| patches.have_heights());

    static WRITING: Mutex<()> = Mutex::new(());
    let _guard = WRITING.lock().unwrap_or_else(PoisonError::into_inner);
    let mut files = BTreeMap::new();
    for file in [&source, &heights] {
        files.insert(file.clone(), stamp(file)?);
    }
    if let Some(patches) = patches {
        patches.stamp_files(&mut files)?;
    }
    let made_from = serde_json::to_string(&MadeFrom {
        version: VERSION,
        source: &source,
        files,
        sea,
        tiled: &tiled,
        patches: patches.map(|patches| patches.patches.as_slice()),
        range,
        noclamp: opts.noclamp,
        strokes: patches
            .and_then(patch_ground::Placed::strokes)
            .map(|strokes| &strokes.heights),
        landforms: patches.and_then(patch_ground::Placed::shaping),
    })
    .map_err(|e| e.to_string())?;

    let path = folder.join(GROUND_FILE);
    let record_path = folder.join(RECORD_FILE);
    let last: Option<Record> = std::fs::read(&record_path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok());
    let is_same = last.is_some_and(|last| {
        last.made_from == made_from && crate::file_stamp(&path) == Some(last.written)
    });
    if !is_same {
        // `mapcompile` says why it will not read one.
        let Ok(words) = heightmap::read(&heights, size) else {
            return Ok(opts);
        };
        let samples = (size.0 as usize / 8 + 1, size.1 as usize / 8 + 1);
        let words = compiled(&words, samples, opts.noclamp);
        let (words, range) = match patches {
            Some(patches) => patches.raise(words, samples, range, cancel)?,
            None => (words, range),
        };
        let floor = Floor::new(&sea.paint, samples.0, &words, range).with_sea(Some(sea));
        let mut ground = Ground::new(crate::open_image(&source).map_err(unread)?);
        paint_ground(
            &mut ground,
            &floor,
            |column, row| tiled[row * across + column],
            cancel,
        )?;
        ground.write(&path, cancel)?;
        let record = Record {
            made_from,
            written: stamp(&path)?,
        };
        let json = serde_json::to_vec(&record).map_err(|e| e.to_string())?;
        coilbox_portable::write_replacing(&record_path, &json)
            .map_err(|e| format!("could not write {}: {e}", record_path.display()))?;
    }

    opts.maintexture = path.to_string_lossy().into_owned();
    // As with tiles: smaller pictures of the author's ground would show their floor from far
    // away, and at its own threshold `mapcompile` draws one square of the sea in place of
    // others, which shows as a pattern of blocks.
    (opts.mip1, opts.mip2, opts.mip3) = (None, None, None);
    opts.th = opts.th.or(Some(0.0));
    Ok(opts)
}

#[cfg(test)]
pub(crate) mod tests;
