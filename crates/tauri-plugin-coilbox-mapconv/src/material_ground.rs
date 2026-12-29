//! Covers the author's ground with a picture that repeats (issue #7358). Compile reads
//! [`GROUND_FILE`] in place of their ground picture, and all else goes on it: the terrain
//! tiles, the painted sea floor, the patches and the marks.
//!
//! `src/mapconv/materialShader.ts` has the same rule for the 3D view.

use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use std::thread;

use image::RgbImage;
use serde::{Deserialize, Serialize};

use crate::ground_picture::{Ground, SOLID};
use crate::heightmap;
use crate::patch_ground::{origin, sin_cos, stamp};
use crate::project::TOO_MANY_PIXELS;
use crate::sidecar::CompileOpts;
use crate::vent_mark::inside;
use crate::Cancel;

/// The ground picture that Compile reads when a material covers the ground, in the project's
/// folder.
pub const GROUND_FILE: &str = "coilbox-materials-ground.png";

/// What it was made from, so an unchanged project does not write it again.
pub(crate) const RECORD_FILE: &str = "coilbox-materials.json";

/// Raise this when the same project would give another file than before.
const VERSION: u32 = 1;

/// A material, as `coilbox-map.json` has it.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Material {
    pub id: String,
    /// The path of its picture in the project's folder.
    pub picture: String,
    /// How many elmos the width of the picture covers.
    pub tile_size: f64,
    /// Degrees clockwise, seen from above with north up.
    pub angle: f64,
    /// What the author sees it called. No file depends on it.
    #[serde(default, skip_serializing)]
    pub name: Option<String>,
    /// The kind of ground detail that goes with it, for what makes that.
    #[serde(default, skip_serializing)]
    pub detail: Option<Detail>,
}

/// A kind of ground detail, in the order of the channels of a splat distribution.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Detail {
    Rock,
    Pebbles,
    Ground,
    Shore,
}

impl Detail {
    /// The channels of ground that has nothing else, from 0 to 1.
    pub(crate) fn weights(self) -> [f64; 4] {
        match self {
            Self::Rock => [1.0, 0.0, 0.0, 0.0],
            Self::Pebbles => [0.0, 1.0, 0.0, 0.0],
            Self::Ground => [0.0, 0.0, 1.0, 0.0],
            Self::Shore => [0.0, 0.0, 0.0, 1.0],
        }
    }
}

impl Material {
    /// How an error names it.
    fn fail(&self, why: impl std::fmt::Display) -> String {
        let name = self.name.as_ref().unwrap_or(&self.id);
        format!("Ground material \"{name}\": {why}")
    }

    /// The path of its picture in the project in `folder`, and the stamp of that.
    pub(crate) fn stamp(&self, folder: &Path) -> Result<(PathBuf, String), String> {
        let file = inside(folder, &self.picture).map_err(|e| self.fail(e))?;
        let stamp = stamp(&file).map_err(|e| self.fail(e))?;
        Ok((file, stamp))
    }

    pub(crate) fn check(&self) -> Result<(), String> {
        if self.tile_size.is_finite() && self.tile_size > 0.0 && self.angle.is_finite() {
            Ok(())
        } else {
            Err(self.fail("its size or angle cannot be used."))
        }
    }

    /// Reads its picture from the project in `folder`.
    pub fn read(&self, folder: &Path) -> Result<Pattern, String> {
        self.check()?;
        let file = inside(folder, &self.picture).map_err(|e| self.fail(e))?;
        let (width, height) = heightmap::dimensions(&file)
            .map_err(|e| self.fail(format_args!("could not read {}: {e}", file.display())))?;
        if u64::from(width) * u64::from(height) >= TOO_MANY_PIXELS {
            return Err(self.fail(format_args!(
                "{} is {width} × {height}px, which is too large.",
                self.picture
            )));
        }
        let picture = crate::open_source(&file).map_err(|e| self.fail(e))?;
        Ok(Pattern::new(
            picture.into_rgb8(),
            self.tile_size,
            self.angle,
        ))
    }
}

/// The picture of a material as it lies on the ground.
pub(crate) struct Pattern {
    /// With no more pixels than elmos, or it would shimmer.
    pixels: RgbImage,
    /// The elmos that it covers before it is turned.
    size: (f64, f64),
    sin: f64,
    cos: f64,
}

impl Pattern {
    fn new(pixels: RgbImage, tile_size: f64, angle: f64) -> Self {
        let (width, height) = pixels.dimensions();
        let size = (tile_size, tile_size * f64::from(height) / f64::from(width));
        let side = |pixels: u32, elmos: f64| f64::from(pixels).min(elmos.ceil()) as u32;
        let small = (side(width, size.0), side(height, size.1));
        let (sin, cos) = sin_cos(angle);
        Self {
            pixels: if small == (width, height) {
                pixels
            } else {
                mean(&pixels, small)
            },
            size,
            sin,
            cos,
        }
    }

    /// The colour of the ground at a pixel of the whole map.
    pub fn at(&self, x: u32, y: u32) -> [f64; 3] {
        let (x, z) = (f64::from(x) + 0.5, f64::from(y) + 0.5);
        let (width, height) = self.pixels.dimensions();
        // The pixels on both sides of the place, and how far it is from the first.
        let along = |elmos: f64, size: f64, pixels: u32| {
            let at = (elmos / size).rem_euclid(1.0) * f64::from(pixels) - 0.5;
            let first = at.floor();
            let on = |at: f64| (at as i64).rem_euclid(i64::from(pixels)) as u32;
            (on(first), on(first + 1.0), at - first)
        };
        let (west, east, across) = along(x * self.cos + z * self.sin, self.size.0, width);
        let (north, south, down) = along(z * self.cos - x * self.sin, self.size.1, height);
        let pixel = |x, y| self.pixels.get_pixel(x, y).0.map(f64::from);
        let mix = |a: [f64; 3], b: [f64; 3], share: f64| -> [f64; 3] {
            std::array::from_fn(|n| a[n] + (b[n] - a[n]) * share)
        };
        mix(
            mix(pixel(west, north), pixel(east, north), across),
            mix(pixel(west, south), pixel(east, south), across),
            down,
        )
    }

    /// Covers `ground`, which can be a part of the map. A hole in it stays one.
    fn cover(&self, ground: &mut Ground, cancel: &Cancel) -> Result<(), String> {
        let (left, top) = origin(ground);
        let channels = ground.channels;
        let stride = ground.size.0 as usize * channels;
        let cores = thread::available_parallelism().map_or(1, usize::from);
        let rows = (ground.size.1 as usize).div_ceil(cores);
        thread::scope(|scope| {
            for (n, band) in ground.pixels.chunks_mut(rows * stride).enumerate() {
                scope.spawn(move || {
                    for (row, line) in band.chunks_exact_mut(stride).enumerate() {
                        if cancel.check().is_err() {
                            return;
                        }
                        let y = top + (n * rows + row) as u32;
                        for (x, pixel) in (left..).zip(line.chunks_exact_mut(channels)) {
                            if pixel.get(3).is_none_or(|&alpha| alpha >= SOLID) {
                                let colour = self.at(x, y).map(|part| part.round() as u8);
                                pixel[..3].copy_from_slice(&colour);
                            }
                        }
                    }
                });
            }
        });
        cancel.check()
    }
}

/// `picture` at a smaller size, each pixel the mean of those it stands for. One that is on the
/// side of two counts for both, by how much of it is in each.
fn mean(picture: &RgbImage, (width, height): (u32, u32)) -> RgbImage {
    // The new pixels that each old one is in, and its share of each.
    let shares = |from: u32, to: u32| -> Vec<Vec<(usize, f64)>> {
        let scale = f64::from(to) / f64::from(from);
        (0..from)
            .map(|at| {
                let (start, end) = (f64::from(at) * scale, f64::from(at + 1) * scale);
                (start as u32..(end.ceil() as u32).min(to))
                    .map(|new| {
                        let within = end.min(f64::from(new + 1)) - start.max(f64::from(new));
                        (new as usize, within)
                    })
                    .collect()
            })
            .collect()
    };
    let across = shares(picture.width(), width);
    let down = shares(picture.height(), height);
    let line = width as usize * 3;
    let mut sums = vec![0.0; line * height as usize];
    for (row, down) in picture.rows().zip(down) {
        let mut small = vec![0.0; line];
        for (pixel, across) in row.zip(&across) {
            for &(at, share) in across {
                for (sum, &part) in small[at * 3..].iter_mut().zip(&pixel.0) {
                    *sum += f64::from(part) * share;
                }
            }
        }
        for (at, share) in down {
            for (sum, small) in sums[at * line..][..line].iter_mut().zip(&small) {
                *sum += small * share;
            }
        }
    }
    let bytes = sums.into_iter().map(|sum| sum.round() as u8).collect();
    RgbImage::from_raw(width, height, bytes).expect("there is a sum for each part")
}

/// The materials on the ground of a map.
#[derive(Debug, Clone, Deserialize)]
pub struct GroundMaterials {
    /// The project's folder.
    pub folder: String,
    pub list: Vec<Material>,
    /// The id of the one that covers the author's ground. One that is not in the list is as
    /// none.
    #[serde(default)]
    pub cover: Option<String>,
}

impl GroundMaterials {
    fn covering(&self) -> Option<&Material> {
        let cover = self.cover.as_ref()?;
        self.list.iter().find(|material| material.id == *cover)
    }

    /// Whether a material covers the author's ground.
    pub(crate) fn has_cover(&self) -> bool {
        self.covering().is_some()
    }

    /// The kind of ground detail of the cover.
    pub(crate) fn cover_detail(&self) -> Option<Detail> {
        self.covering()?.detail
    }

    /// The paths of the pictures.
    pub fn files(&self) -> impl Iterator<Item = PathBuf> + '_ {
        let pictures = self.list.iter().map(|material| &material.picture);
        pictures.map(|picture| Path::new(&self.folder).join(picture))
    }

    /// Refuses what cannot be drawn before anything is written, and any of `sources`, the
    /// author's ground picture and heightmap, that is the file that is written here.
    pub fn check(&self, sources: &[PathBuf]) -> Result<(), String> {
        let ours = Path::new(&self.folder).join(GROUND_FILE);
        if sources
            .iter()
            .any(|source| heightmap::same_file(source, &ours))
        {
            return Err(format!(
                "{GROUND_FILE} is where the ground with its material is written. Choose your own file."
            ));
        }
        self.covering().map_or(Ok(()), Material::check)
    }

    /// Covers `ground`, which can be a part of the map, if there is a cover.
    pub(crate) fn cover(&self, ground: &mut Ground, cancel: &Cancel) -> Result<(), String> {
        match self.covering() {
            Some(cover) => cover.read(Path::new(&self.folder))?.cover(ground, cancel),
            None => Ok(()),
        }
    }
}

/// What the file is made from. Any change to it makes it again.
#[derive(Serialize)]
struct MadeFrom<'a> {
    version: u32,
    source: &'a Path,
    /// The stamps of the author's picture and of the material's.
    stamps: [String; 2],
    cover: &'a Material,
}

#[derive(Deserialize, Serialize)]
struct Record {
    /// [`MadeFrom`] as text, because a number can change when JSON is read back.
    made_from: String,
    /// The stamp of the file, so that one changed since is written again.
    written: String,
}

/// The options with the author's ground picture covered. Without a cover nothing changes.
///
/// # Errors
///
/// Stops at a material whose picture is missing or damaged, and names it. Stops too when the
/// run is cancelled.
pub fn apply(
    mut opts: CompileOpts,
    materials: Option<&GroundMaterials>,
    out_dir: &Path,
    cancel: &Cancel,
) -> Result<CompileOpts, String> {
    let Some((materials, cover)) = materials.and_then(|all| Some((all, all.covering()?))) else {
        return Ok(opts);
    };
    // `mapcompile` runs in `out_dir`, so a relative path starts there.
    let source = out_dir.join(&opts.maintexture);
    materials.check(std::slice::from_ref(&source))?;
    let folder = Path::new(&materials.folder);
    coilbox_portable::refuse_read_only(folder)?;

    static WRITING: Mutex<()> = Mutex::new(());
    let _guard = WRITING.lock().unwrap_or_else(PoisonError::into_inner);
    let (_, picture) = cover.stamp(folder)?;
    let made_from = serde_json::to_string(&MadeFrom {
        version: VERSION,
        source: &source,
        stamps: [stamp(&source)?, picture],
        cover,
    })
    .map_err(|e| e.to_string())?;
    let path = folder.join(GROUND_FILE);
    let record_path = folder.join(RECORD_FILE);
    let last: Option<Record> = std::fs::read(&record_path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok());
    let is_same = last.is_some_and(|last| {
        last.made_from == made_from && crate::file_stamp(&path).as_ref() == Some(&last.written)
    });
    if !is_same {
        let pattern = cover.read(folder)?;
        let own = crate::open_image(&source)
            .map_err(|e| format!("could not read {}: {e}", source.display()))?;
        let mut ground = Ground::new(own);
        pattern.cover(&mut ground, cancel)?;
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
    // As with tiles: smaller pictures of the author's ground would show it from far away, and
    // at its own threshold `mapcompile` draws one square of a dark ground in place of another.
    (opts.mip1, opts.mip2, opts.mip3) = (None, None, None);
    opts.th = opts.th.or(Some(0.0));
    Ok(opts)
}

#[cfg(test)]
mod tests;
