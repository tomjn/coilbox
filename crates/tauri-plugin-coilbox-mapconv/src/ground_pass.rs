//! Draws all that lies on the ground of a map in one go (issue #7428). Compile reads
//! [`GROUND_FILE`] in place of the author's ground picture.
//!
//! What lies on the ground is a list of layers, from the bottom to the top. Each says what
//! every row of the map's squares is drawn from, and the record beside the file keeps a hash
//! of that for each row. After a change, only the rows from the first to the last that differ
//! are drawn again. The others are copied from the file that is there (`redraw.rs`).

use std::ops::Range;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock, PoisonError};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::ground_picture::Ground;
use crate::mip_levels::{self, Prints};
use crate::sidecar::CompileOpts;
use crate::strokes::name_of;
use crate::tile_ground::height_of;
use crate::tile_ground::SQUARE;
use crate::{heightmap, Cancel};

mod redraw;

/// The ground picture that Compile reads when anything is drawn on the ground, in the
/// project's folder.
pub const GROUND_FILE: &str = "coilbox-ground.png";

/// What it was drawn from, so that what has not changed is not drawn again.
pub(crate) const RECORD_FILE: &str = "coilbox-ground.json";

/// Raise this when the same project would give another picture than before.
const VERSION: u32 = 1;

/// The height samples from the north side of a row of squares to the south side.
const STEP: usize = SQUARE / 8;

/// The heights of a map as `mapcompile` has them.
pub(crate) struct MapHeights {
    pub words: Vec<u16>,
    /// The heights in elmos that 0 and 65535 stand for, where the water is at 0.
    pub range: (f64, f64),
    /// How many samples there are across and down.
    pub samples: (usize, usize),
    strips: OnceLock<Vec<String>>,
}

impl MapHeights {
    /// For a map with a ground picture of `size`.
    /// The lowest of them, in elmos.
    pub fn lowest(&self) -> f64 {
        let all = self.words.iter().map(|&word| height_of(word, self.range));
        all.fold(f64::INFINITY, f64::min)
    }

    pub fn new(words: Vec<u16>, range: (f64, f64), size: (u32, u32)) -> Self {
        Self {
            words,
            range,
            samples: samples(size),
            strips: OnceLock::new(),
        }
    }
}

/// The height samples of a map with a ground picture of `size`.
pub(crate) fn samples(size: (u32, u32)) -> (usize, usize) {
    (size.0 as usize / 8 + 1, size.1 as usize / 8 + 1)
}

/// A hash for the samples of each row of squares, `across` of them in a line. The line on the
/// south side of a row is in the next.
fn strips(words: &[u16], across: usize) -> Vec<String> {
    let bytes = |strip: &[u16]| -> Vec<u8> { strip.iter().flat_map(|w| w.to_le_bytes()).collect() };
    let strips = words.chunks(across * STEP);
    strips.map(|strip| name_of(&bytes(strip))).collect()
}

/// What each row of squares is drawn from.
pub(crate) struct Keys {
    size: (u32, u32),
    rows: Vec<Sha256>,
}

impl Keys {
    pub fn new(size: (u32, u32)) -> Self {
        Self {
            size,
            rows: vec![Sha256::new(); (size.1 as usize).div_ceil(SQUARE)],
        }
    }

    /// The size of the ground picture, across and down.
    pub fn size(&self) -> [u32; 2] {
        self.size.into()
    }

    /// Counts `what` for every row.
    pub fn all(&mut self, what: &impl Serialize) -> Result<(), String> {
        self.between(0.0, f64::INFINITY, what)
    }

    /// Counts `what` for the rows that have a pixel from `north` to `south`, by how many
    /// pixels those are from the north side of the map.
    pub fn between(&mut self, north: f64, south: f64, what: &impl Serialize) -> Result<(), String> {
        let text = serde_json::to_vec(what).map_err(|e| e.to_string())?;
        let count = self.rows.len();
        let square = SQUARE as f64;
        let first = (north / square).floor().max(0.0) as usize;
        let end = (south / square).ceil().max(0.0) as usize;
        for row in &mut self.rows[first.min(count)..end.clamp(first.min(count), count)] {
            row.update(&text);
            // No text has this byte, so two of them never read as one.
            row.update([0]);
        }
        Ok(())
    }

    /// Counts the `heights` that are no more than `reach` elmos from a row.
    pub fn heights(&mut self, heights: &MapHeights, reach: f64) -> Result<(), String> {
        let strips = heights
            .strips
            .get_or_init(|| strips(&heights.words, heights.samples.0));
        self.all(&heights.range)?;
        self.strips(strips, reach)
    }

    /// The same for `words` that are not as `mapcompile` has them, with `across` in a line.
    pub fn words(
        &mut self,
        words: &[u16],
        across: usize,
        range: (f64, f64),
        reach: f64,
    ) -> Result<(), String> {
        self.all(&(range, across, words.len()))?;
        let strips = strips(words, across);
        if words.len() / across / STEP == self.rows.len() {
            self.strips(&strips, reach)
        } else {
            // The samples are not 8 elmos apart.
            self.all(&strips)
        }
    }

    fn strips(&mut self, strips: &[String], reach: f64) -> Result<(), String> {
        for (n, strip) in strips.iter().enumerate() {
            let north = (n * SQUARE) as f64;
            self.between(north - reach, north + SQUARE as f64 + reach, strip)?;
        }
        Ok(())
    }

    pub fn finish(self) -> Vec<String> {
        let hex = |row: Sha256| row.finalize().iter().map(|b| format!("{b:02x}")).collect();
        self.rows.into_iter().map(hex).collect()
    }
}

/// Something that lies on the ground.
pub(crate) trait Layer: Sync {
    /// Counts all that each row is drawn from. What is left out here stays on the ground as it
    /// was after a change to it.
    ///
    /// # Errors
    ///
    /// Names a file that cannot be read.
    fn key(&self, keys: &mut Keys) -> Result<(), String>;

    /// Draws on `ground`, which is all of the map or some rows of its squares. A row has to
    /// come out the same in both.
    ///
    /// # Errors
    ///
    /// Names what cannot be drawn, and stops when the run is cancelled.
    fn draw(&self, ground: &mut Ground, cancel: &Cancel) -> Result<(), String>;

    /// Whether it makes holes in the ground.
    fn needs_alpha(&self) -> bool {
        false
    }
}

#[derive(Deserialize, Serialize)]
struct Record {
    /// The hash of what each row of squares is drawn from.
    rows: Vec<String>,
    /// The stamp of the file, so that one changed since is drawn again.
    written: String,
}

/// The ground with all that lies on it.
pub(crate) struct Drawn {
    pub ground: Ground<'static>,
    /// What the author's own ground was like, where the smaller copies need to know.
    pub author: Option<Prints>,
}

/// Refuses the file that is written here as one of `sources`, the author's own. Drawing the
/// ground would write over it.
pub(crate) fn check(folder: &Path, sources: &[PathBuf]) -> Result<(), String> {
    let ours = folder.join(GROUND_FILE);
    if sources
        .iter()
        .any(|source| heightmap::same_file(source, &ours))
    {
        return Err(format!(
            "{GROUND_FILE} is where Compile draws the ground. Choose your own file."
        ));
    }
    Ok(())
}

/// The rows from the first to the last that is not as in `last`.
fn changed(now: &[String], last: &[String]) -> Range<usize> {
    if now.len() != last.len() {
        return 0..now.len();
    }
    let differs = |row: &usize| now[*row] != last[*row];
    let first = (0..now.len()).find(differs);
    let end = (0..now.len()).rfind(differs).map(|row| row + 1);
    first.unwrap_or(0)..end.unwrap_or(0)
}

/// The options with the ground picture that has the `layers` on it, and that picture. With no
/// layers nothing changes. `folder` is the project's, and [`check`] has been asked about what
/// the map is compiled from. With `prints`, it answers what the author's ground was like too.
///
/// # Errors
///
/// Says what cannot be read, drawn or written, and stops when the run is cancelled. The file
/// is then as it was.
pub(crate) fn apply(
    mut opts: CompileOpts,
    layers: &[Box<dyn Layer + '_>],
    folder: &Path,
    prints: bool,
    out_dir: &Path,
    cancel: &Cancel,
) -> Result<(CompileOpts, Option<Drawn>), String> {
    if layers.is_empty() {
        return Ok((opts, None));
    }
    // `mapcompile` runs in `out_dir`, so a relative path starts there.
    let source = out_dir.join(&opts.maintexture);
    coilbox_portable::refuse_read_only(folder)?;
    let unread =
        |path: &Path, e: image::ImageError| format!("could not read {}: {e}", path.display());
    let size = heightmap::dimensions(&source).map_err(|e| unread(&source, e))?;

    static WRITING: Mutex<()> = Mutex::new(());
    let _guard = WRITING.lock().unwrap_or_else(PoisonError::into_inner);
    let mut keys = Keys::new(size);
    keys.all(&(VERSION, &source, stamp(&source)?, size))?;
    for layer in layers {
        layer.key(&mut keys)?;
    }
    let rows = keys.finish();
    let path = folder.join(GROUND_FILE);
    let record_path = folder.join(RECORD_FILE);
    let last: Option<Record> = std::fs::read(&record_path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .filter(|last: &Record| crate::file_stamp(&path).as_ref() == Some(&last.written));
    let all = 0..rows.len();
    let again = last.map_or(all.clone(), |last| changed(&rows, &last.rows));

    let alpha = layers.iter().any(|layer| layer.needs_alpha());
    let read =
        |path: &Path, of: fn(image::DynamicImage) -> Ground<'static>| -> Result<Ground, String> {
            cancel.check()?;
            let ground = of(crate::open_image(path).map_err(|e| unread(path, e))?);
            Ok(if alpha { ground.with_alpha() } else { ground })
        };
    let print = |ground: &Ground| {
        let prints = prints.then(|| mip_levels::prints(ground, cancel));
        prints.transpose()
    };
    let kept = if again.is_empty() {
        // Before the other is read, because two of a large map do not fit in memory.
        let author = if prints {
            print(&read(&source, Ground::new)?)?
        } else {
            None
        };
        let ground = read(&path, Ground::written);
        cancel.check()?;
        // A file that cannot be read is damaged, and all of it is drawn again.
        ground.ok().map(|ground| (ground, author))
    } else {
        None
    };
    let (ground, author) = if let Some(kept) = kept {
        kept
    } else {
        let part = if again.is_empty() || again == all {
            None
        } else {
            let part = redraw::Redraw {
                source: &source,
                old: &path,
                size,
                again,
                prints,
                alpha,
            };
            part.run(layers, cancel)?
        };
        let (ground, author) = match part {
            Some(done) => done,
            None => {
                let mut ground = read(&source, Ground::new)?;
                let author = print(&ground)?;
                let mut band = ground.band(all);
                for layer in layers {
                    layer.draw(&mut band, cancel)?;
                    cancel.check()?;
                }
                ground.write(&path, cancel)?;
                (ground, author)
            }
        };
        let record = Record {
            rows,
            written: stamp(&path)?,
        };
        let json = serde_json::to_vec(&record).map_err(|e| e.to_string())?;
        coilbox_portable::write_replacing(&record_path, &json)
            .map_err(|e| format!("could not write {}: {e}", record_path.display()))?;
        (ground, author)
    };
    opts.maintexture = path.to_string_lossy().into_owned();
    // At its own threshold `mapcompile` draws one square of the ground in place of another
    // that is close to it, which shows as blocks on dark ground.
    opts.th = opts.th.or(Some(0.0));
    Ok((opts, Some(Drawn { ground, author })))
}

/// The stamp of a file that has to be there.
pub(crate) fn stamp(path: &Path) -> Result<String, String> {
    crate::file_stamp(path).ok_or_else(|| format!("could not read {}", path.display()))
}

#[cfg(test)]
pub(crate) mod tests;
