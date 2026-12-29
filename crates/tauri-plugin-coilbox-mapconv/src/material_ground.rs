//! Covers the author's ground with a picture that repeats (issue #7358), and lays the rules of
//! automatic ground on it (#7359). Compile reads [`GROUND_FILE`] in place of their ground
//! picture, and all else goes on it: the terrain tiles, the painted sea floor, the patches and
//! the marks.
//!
//! `src/mapconv/materialShader.ts` has the same rule for the 3D view.

use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use std::thread;

use image::RgbImage;
use serde::{Deserialize, Serialize};

use crate::auto_ground::{AutoGround, Rules};
use crate::ground_picture::{Ground, SOLID};
use crate::heightmap;
use crate::patch_ground::{self, origin, sin_cos, stamp};
use crate::project::TOO_MANY_PIXELS;
use crate::sidecar::CompileOpts;
use crate::strokes::{self, Kind, Squares};
use crate::tile_ground::{self, compiled, seen};
use crate::vent_mark::inside;
use crate::Cancel;

/// The ground picture that Compile reads when a material covers the ground or a rule is on, in
/// the project's folder.
pub const GROUND_FILE: &str = "coilbox-materials-ground.png";

/// What it was made from, so an unchanged project does not write it again.
pub(crate) const RECORD_FILE: &str = "coilbox-materials.json";

/// Raise this when the same project would give another file than before.
const VERSION: u32 = 1;

/// The rows of pixels that are drawn before the next squares are read. A square is as high.
const STRIP: u32 = strokes::ELMOS as u32;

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
#[serde(rename_all = "camelCase")]
pub struct GroundMaterials {
    /// The project's folder.
    pub folder: String,
    pub list: Vec<Material>,
    /// The id of the one that covers the author's ground. One that is not in the list is as
    /// none.
    #[serde(default)]
    pub cover: Option<String>,
    /// The rules of automatic ground, which go over the cover.
    #[serde(default)]
    pub rules: Option<AutoGround>,
    /// The squares where they are kept off.
    #[serde(default)]
    pub rules_off: Squares,
}

impl GroundMaterials {
    fn find(&self, id: Option<&String>) -> Option<&Material> {
        let id = id?;
        self.list.iter().find(|material| material.id == *id)
    }

    fn covering(&self) -> Option<&Material> {
        self.find(self.cover.as_ref())
    }

    /// The materials of the rules that are on: slopes, shore and sea bed.
    pub(crate) fn ruling(&self) -> [Option<&Material>; 3] {
        let Some(AutoGround {
            slopes,
            shore,
            sea_bed,
        }) = &self.rules
        else {
            return [None; 3];
        };
        let rules = [
            (slopes.on, &slopes.material),
            (shore.on, &shore.material),
            (sea_bed.on, &sea_bed.material),
        ];
        rules.map(|(on, material)| self.find(material.as_ref().filter(|_| on)))
    }

    /// Whether a rule lays a material on the ground.
    pub(crate) fn has_rules(&self) -> bool {
        self.ruling().iter().any(Option::is_some)
    }

    /// Those that lie on the author's ground, the cover first.
    fn laid(&self) -> impl Iterator<Item = &Material> {
        self.covering()
            .into_iter()
            .chain(self.ruling().into_iter().flatten())
    }

    /// Whether a material covers the author's ground.
    pub(crate) fn has_cover(&self) -> bool {
        self.covering().is_some()
    }

    /// The kind of ground detail of the cover.
    pub(crate) fn cover_detail(&self) -> Option<Detail> {
        self.covering()?.detail
    }

    /// The paths of the pictures, and of the squares where the rules are kept off.
    pub fn files(&self) -> impl Iterator<Item = PathBuf> + '_ {
        let folder = Path::new(&self.folder);
        let pictures = self.list.iter().map(|material| &material.picture);
        let pictures = pictures.map(|picture| folder.join(picture));
        pictures.chain(strokes::files(&self.rules_off, folder))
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
        Kind::RulesOff.check(&self.rules_off)?;
        self.laid().try_for_each(Material::check)
    }

    /// Covers `ground`, which can be a part of the map, and lays the rules on it. `heights` are
    /// how far each sample of the finished map is above the water, and are only read where a
    /// rule is on. A hole in the ground stays one.
    ///
    /// # Errors
    ///
    /// Names a material or a square that cannot be read, and stops when the run is cancelled.
    pub(crate) fn lay(
        &self,
        ground: &mut Ground,
        heights: &[f64],
        cancel: &Cancel,
    ) -> Result<(), String> {
        let folder = Path::new(&self.folder);
        let read = |material: Option<&Material>| {
            let pattern = material.map(|material| material.read(folder));
            pattern.transpose()
        };
        let cover = read(self.covering())?;
        let [slopes, shore, sea_bed] = self.ruling();
        let patterns = [read(slopes)?, read(shore)?, read(sea_bed)?];
        let (left, top) = origin(ground);
        let (width, height) = ground.size;
        let mut rules = Rules::new(self, heights, ground.map, left..left + width)?;
        if cover.is_none() && rules.is_none() {
            return Ok(());
        }
        let channels = ground.channels;
        let stride = width as usize * channels;
        let cores = thread::available_parallelism().map_or(1, usize::from);
        let strips = (top..top + height).step_by(STRIP as usize);
        for (from, pixels) in strips.zip(ground.pixels.chunks_mut(STRIP as usize * stride)) {
            let rows = pixels.len() / stride;
            if let Some(rules) = &mut rules {
                rules.reach(from..from + rows as u32, cancel)?;
            }
            let (cover, patterns, rules) = (cover.as_ref(), &patterns, rules.as_ref());
            let share = rows.div_ceil(cores);
            thread::scope(|scope| {
                for (n, band) in pixels.chunks_mut(share * stride).enumerate() {
                    scope.spawn(move || {
                        for (row, line) in band.chunks_exact_mut(stride).enumerate() {
                            if cancel.check().is_err() {
                                return;
                            }
                            let y = from + (n * share + row) as u32;
                            let rules = rules.map(|rules| rules.line(f64::from(y) + 0.5));
                            for (x, pixel) in (left..).zip(line.chunks_exact_mut(channels)) {
                                if pixel.get(3).is_some_and(|&alpha| alpha < SOLID) {
                                    continue;
                                }
                                let mut colour = match cover {
                                    Some(cover) => cover.at(x, y),
                                    None => std::array::from_fn(|n| f64::from(pixel[n])),
                                };
                                if let Some(rules) = &rules {
                                    let amounts = rules.at(f64::from(x) + 0.5);
                                    // Each lies over the one after it.
                                    for (amount, pattern) in amounts.iter().zip(patterns).rev() {
                                        let on = pattern.as_ref().filter(|_| *amount > 0.0);
                                        if let Some(pattern) = on {
                                            let own = pattern.at(x, y);
                                            for (under, own) in colour.iter_mut().zip(own) {
                                                *under += (own - *under) * amount;
                                            }
                                        }
                                    }
                                }
                                pixel[..3].copy_from_slice(&colour.map(|part| part.round() as u8));
                            }
                        }
                    });
                }
            });
            cancel.check()?;
        }
        Ok(())
    }
}

/// What the file is made from. Any change to it makes it again.
#[derive(Serialize)]
struct MadeFrom<'a> {
    version: u32,
    source: &'a Path,
    /// The stamps of the author's picture and of the materials'.
    stamps: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    cover: Option<&'a Material>,
    #[serde(skip_serializing_if = "Option::is_none")]
    rules: Option<RulesFrom<'a>>,
}

/// What the rules are made from.
#[derive(Serialize)]
struct RulesFrom<'a> {
    rules: &'a AutoGround,
    materials: [Option<&'a Material>; 3],
    /// The squares where they are kept off. A file is named by what is in it.
    off: &'a Squares,
    /// The SHA-256 of the heights of the finished map, which stands for all that shapes them.
    heights: String,
}

#[derive(Deserialize, Serialize)]
struct Record {
    /// [`MadeFrom`] as text, because a number can change when JSON is read back.
    made_from: String,
    /// The stamp of the file, so that one changed since is written again.
    written: String,
}

/// How far each sample of a map with a ground picture of `size` is above the water once the
/// `tiles` and the `patches`, with what goes on those, are on it. Without a heightmap the
/// ground is level at Min height, as `mapcompile` has it.
fn finished_heights(
    opts: &CompileOpts,
    folder: &str,
    (tiles, patches): (Option<&tile_ground::Placed>, Option<&patch_ground::Placed>),
    size: (u32, u32),
    out_dir: &Path,
    cancel: &Cancel,
) -> Result<Vec<f64>, String> {
    let need = |what: &str| format!("Automatic ground needs a {what}, and there is none.");
    let range = (
        opts.minh.ok_or_else(|| need("Min height"))?,
        opts.maxh.ok_or_else(|| need("Max height"))?,
    );
    let samples = (size.0 as usize / 8 + 1, size.1 as usize / 8 + 1);
    let words = match &opts.heightmap {
        // `mapcompile` runs in `out_dir`, so a relative path starts there.
        Some(path) => {
            let words = heightmap::read(&out_dir.join(path), size)?;
            compiled(&words, samples, opts.noclamp)
        }
        None => vec![0; samples.0 * samples.1],
    };
    let placed = tile_ground::Placed {
        folder: folder.to_string(),
        tiles: tiles.map_or_else(Vec::new, |tiles| tiles.tiles.clone()),
        paint: None,
        sea_floor: None,
        blend: tiles.map_or(0, |tiles| tiles.blend),
        patches: patches.cloned(),
    };
    seen::heights(&placed, words, size, range, cancel)
}

/// The options with the author's ground picture covered, and with the rules of automatic
/// ground on it. `opts` has the heightmap that `heightmap::apply` answered, and the tiles and
/// the patches are those that go on the ground afterwards. Without a cover or a rule nothing
/// changes.
///
/// # Errors
///
/// Stops at a material whose picture is missing or damaged, and names it. Stops too when the
/// run is cancelled, and where the heights of the map cannot be worked out for the rules.
pub fn apply(
    mut opts: CompileOpts,
    materials: Option<&GroundMaterials>,
    placed: (Option<&tile_ground::Placed>, Option<&patch_ground::Placed>),
    out_dir: &Path,
    cancel: &Cancel,
) -> Result<CompileOpts, String> {
    let Some(materials) = materials.filter(|all| all.laid().next().is_some()) else {
        return Ok(opts);
    };
    // `mapcompile` runs in `out_dir`, so a relative path starts there.
    let source = out_dir.join(&opts.maintexture);
    materials.check(std::slice::from_ref(&source))?;
    let folder = Path::new(&materials.folder);
    coilbox_portable::refuse_read_only(folder)?;
    let unread = |e: image::ImageError| format!("could not read {}: {e}", source.display());
    let heights = if materials.has_rules() {
        let size = heightmap::dimensions(&source).map_err(unread)?;
        finished_heights(&opts, &materials.folder, placed, size, out_dir, cancel)?
    } else {
        Vec::new()
    };

    static WRITING: Mutex<()> = Mutex::new(());
    let _guard = WRITING.lock().unwrap_or_else(PoisonError::into_inner);
    let mut stamps = vec![stamp(&source)?];
    for material in materials.laid() {
        stamps.push(material.stamp(folder)?.1);
    }
    let rules = materials.rules.as_ref().filter(|_| materials.has_rules());
    let made_from = serde_json::to_string(&MadeFrom {
        version: VERSION,
        source: &source,
        stamps,
        cover: materials.covering(),
        rules: rules.map(|rules| {
            let heights = heights.iter().flat_map(|height| height.to_le_bytes());
            RulesFrom {
                rules,
                materials: materials.ruling(),
                off: &materials.rules_off,
                heights: strokes::name_of(&heights.collect::<Vec<u8>>()),
            }
        }),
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
        let mut ground = Ground::new(crate::open_image(&source).map_err(unread)?);
        materials.lay(&mut ground, &heights, cancel)?;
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
