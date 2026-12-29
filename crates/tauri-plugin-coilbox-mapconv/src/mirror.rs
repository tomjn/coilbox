//! Make a map symmetric by copying one side of each source image onto the
//! others (issue #6103).
//!
//! Every pixel belongs to an orbit: itself and the places the symmetry takes it.
//! One member of the orbit is on the kept side, and the rest take its value. That
//! member is never written, so a picture is mirrored where it lies and is never
//! held twice. An orbit mirrors by pixel index, so a heightmap, which has one
//! sample more than a multiple of 8, keeps its middle row or column.
//!
//! A ring and a line at any angle take pixels to places between others, so they are in
//! [`any_angle`].

use image::{DynamicImage, ImageFormat};
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::{BufWriter, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use crate::project_files::Aside;

mod any_angle;

use any_angle::{AnyAngle, Kept};

/// The names are the ones `symmetry.ts` uses.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    EastWest,
    NorthSouth,
    /// Both of those at once, and so the half turn too.
    BothMirrors,
    Diagonal,
    OtherDiagonal,
    Centre,
    QuarterTurn,
}

/// The side, half or quarter whose content stays.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Keep {
    West,
    East,
    North,
    South,
    NorthEast,
    SouthWest,
    NorthWest,
    SouthEast,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rule {
    pub symmetry: Kind,
    pub keep: Keep,
}

/// Every form of the rule that the commands take.
#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(untagged)]
pub enum MirrorRule {
    Named(Rule),
    AnyAngle(AnyAngle),
}

/// A [`MirrorRule`] on a map of one size.
enum OnMap {
    Named(Rule),
    AnyAngle(Kept),
}

impl MirrorRule {
    fn on_map(self, size: (f64, f64)) -> Result<OnMap, String> {
        Ok(match self {
            Self::Named(rule) => OnMap::Named(rule),
            Self::AnyAngle(rule) => OnMap::AnyAngle(Kept::new(rule, size)?),
        })
    }
}

impl OnMap {
    /// The copies of what stands at a place, or `None` if that goes.
    fn copies(&self, at: Standing) -> Option<Vec<Standing>> {
        match self {
            Self::Named(rule) => rule.keeps(at).then(|| rule.copies(at)),
            Self::AnyAngle(kept) => kept.copies(at),
        }
    }
}

/// What the numbers of a picture are. Only heights are blended across the seam.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Holds {
    Heights,
    /// Each number stands for a kind of ground, so there is nothing between two of them.
    Kinds,
    Amounts,
}

/// How far the heights are blended across the seam, on a map this size.
#[derive(Clone, Copy, Debug)]
pub struct Blend {
    pub width: f64,
    pub world_width: f64,
    pub world_height: f64,
}

/// One image of a run, and how far through the run it is.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub file: String,
    pub index: usize,
    pub total: usize,
}

pub const CANCELLED: &str = "cancelled";

/// Rows between looks at the cancel flag.
const BAND: u32 = 64;

impl Rule {
    fn needs_square(self) -> bool {
        matches!(
            self.symmetry,
            Kind::Diagonal | Kind::OtherDiagonal | Kind::QuarterTurn
        )
    }

    /// The other members of the orbit of the pixel at `(x, y)`. Writes them
    /// into `out` after the pixel itself and answers how many there are.
    fn orbit(self, x: u32, y: u32, w: u32, h: u32, out: &mut [(u32, u32); 4]) -> usize {
        let (mx, my) = (w - 1 - x, h - 1 - y);
        out[0] = (x, y);
        out[1] = match self.symmetry {
            Kind::EastWest => (mx, y),
            Kind::NorthSouth => (x, my),
            Kind::Diagonal => (y, x),
            Kind::OtherDiagonal => (my, mx),
            Kind::Centre => (mx, my),
            Kind::BothMirrors => {
                out[1] = (mx, y);
                out[2] = (x, my);
                out[3] = (mx, my);
                return 4;
            }
            Kind::QuarterTurn => {
                out[1] = (my, x);
                out[2] = (mx, my);
                out[3] = (y, mx);
                return 4;
            }
        };
        2
    }

    /// Which member of an orbit is kept: the one that ranks highest. `a` and `b`
    /// are the position from the centre, doubled so they are whole numbers. The
    /// second and third parts settle a tie on the seam of a turn.
    fn rank(self, a: i64, b: i64) -> (i64, i64, i64) {
        let side = match self.keep {
            Keep::West => -a,
            Keep::East => a,
            Keep::North => -b,
            Keep::South => b,
            Keep::NorthEast => a - b,
            Keep::SouthWest => b - a,
            Keep::NorthWest => -a - b,
            Keep::SouthEast => a + b,
        };
        (side, -b, -a)
    }

    /// How far inside the kept region the point `(x, z)` from the centre is,
    /// negative outside it.
    fn inside(self, x: f64, z: f64) -> f64 {
        if matches!(self.symmetry, Kind::QuarterTurn | Kind::BothMirrors) {
            return match self.keep {
                Keep::NorthEast => x.min(-z),
                Keep::SouthEast => x.min(z),
                Keep::SouthWest => (-x).min(z),
                _ => (-x).min(-z),
            };
        }
        let diagonal = std::f64::consts::FRAC_1_SQRT_2;
        match self.keep {
            Keep::West => -x,
            Keep::East => x,
            Keep::North => -z,
            Keep::South => z,
            Keep::NorthEast => (x - z) * diagonal,
            Keep::SouthWest => (z - x) * diagonal,
            Keep::NorthWest => (-x - z) * diagonal,
            Keep::SouthEast => (x + z) * diagonal,
        }
    }
}

/// A place by how far it is from the map's middle, and the heading of what stands there, in
/// degrees with 0 for south and 90 for east.
type Standing = (f64, f64, f64);

impl Rule {
    /// The copies of what stands at a place, as `FOLDS` in `symmetry.ts` makes them.
    fn copies(self, (x, z, rot): Standing) -> Vec<Standing> {
        match self.symmetry {
            Kind::EastWest => vec![(-x, z, -rot)],
            Kind::NorthSouth => vec![(x, -z, 180.0 - rot)],
            Kind::BothMirrors => vec![(-x, z, -rot), (x, -z, 180.0 - rot), (-x, -z, rot + 180.0)],
            Kind::Diagonal => vec![(z, x, 90.0 - rot)],
            Kind::OtherDiagonal => vec![(-z, -x, -90.0 - rot)],
            Kind::Centre => vec![(-x, -z, rot + 180.0)],
            Kind::QuarterTurn => vec![
                (-z, x, rot - 90.0),
                (-x, -z, rot - 180.0),
                (z, -x, rot - 270.0),
            ],
        }
    }

    /// Whether this place is the one of its orbit that is kept, as [`Rule::rank`] has it for
    /// a pixel and `keptSide` in `mirrorPlaced.ts` for what is placed.
    fn keeps(self, at: Standing) -> bool {
        // A thousandth of an elmo is finer than a features file needs.
        let rank = |(x, z, _): Standing| {
            self.rank((x * 1000.0).round() as i64, (z * 1000.0).round() as i64)
        };
        self.copies(at)
            .into_iter()
            .all(|copy| rank(copy) <= rank(at))
    }
}

/// The text of a features file made symmetric: the features that stay, then the copies of
/// those on the kept side. A line that is not a name and four numbers stays as it is.
fn mirrored_features(
    text: &str,
    rule: MirrorRule,
    (width, height): (f64, f64),
) -> Result<String, String> {
    let rule = rule.on_map((width, height))?;
    let (mut kept, mut copies) = (String::new(), String::new());
    for line in text.lines() {
        let fields: Vec<&str> = line.split_whitespace().collect();
        let read = |at: usize| fields[at].parse::<f64>().ok().filter(|n| n.is_finite());
        let place = match fields.as_slice() {
            [_, _, _, _, _] => read(1).zip(read(3)).zip(read(4)),
            _ => None,
        };
        // The angle in the file is turned round from the heading (`compiled_rotation`).
        let at =
            place.map(|((x, z), degrees)| (x - width / 2.0, z - height / 2.0, 180.0 - degrees));
        let copied = at.map(|at| (at, rule.copies(at)));
        if matches!(copied, Some((_, None))) {
            continue;
        }
        kept.push_str(line);
        kept.push('\n');
        let Some((at, Some(copies_of_it))) = copied else {
            continue;
        };
        // One on an axis is its own copy, or has two copies in one place.
        let mut there = vec![(at.0, at.1)];
        for (x, z, rot) in copies_of_it {
            if there.contains(&(x, z)) {
                continue;
            }
            there.push((x, z));
            copies.push_str(&format!(
                "{} {} {} {} {}\n",
                fields[0],
                x + width / 2.0,
                fields[2],
                z + height / 2.0,
                (180.0 - rot).rem_euclid(360.0)
            ));
        }
    }
    Ok(kept + &copies)
}

/// How much of a blended join is from a place that is so far inside the kept side.
fn share_of(inside: f64, blend: f64) -> f64 {
    let t = ((inside + blend) / (2.0 * blend)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

trait Sample: Copy + Send + Sync {
    fn to(self) -> f64;
    fn from(v: f64) -> Self;
}

impl Sample for u8 {
    fn to(self) -> f64 {
        self.into()
    }
    fn from(v: f64) -> Self {
        v.round() as u8
    }
}

impl Sample for u16 {
    fn to(self) -> f64 {
        self.into()
    }
    fn from(v: f64) -> Self {
        v.round() as u16
    }
}

impl Sample for f32 {
    fn to(self) -> f64 {
        self.into()
    }
    fn from(v: f64) -> Self {
        v as f32
    }
}

fn samples<T: Sample>(
    data: &mut [T],
    (w, h, channels): (u32, u32, usize),
    rule: Rule,
    blend: Option<Blend>,
    cancel: &AtomicBool,
) -> Result<(), String> {
    let at = |(x, y): (u32, u32)| (y as usize * w as usize + x as usize) * channels;
    let doubled = |(x, y): (u32, u32)| {
        (
            2 * i64::from(x) - (i64::from(w) - 1),
            2 * i64::from(y) - (i64::from(h) - 1),
        )
    };
    let blend = blend.filter(|b| b.width > 0.0 && w > 1 && h > 1);
    let mut orbit = [(0, 0); 4];
    let mut weights = [0.0; 4];
    for y in 0..h {
        if y % BAND == 0 && cancel.load(Ordering::Relaxed) {
            return Err(CANCELLED.to_string());
        }
        for x in 0..w {
            let n = rule.orbit(x, y, w, h, &mut orbit);
            let (a, b) = doubled((x, y));
            let mine = rule.rank(a, b);
            // Each orbit is done once, from its kept member.
            if orbit[1..n].iter().any(|&p| {
                let (a, b) = doubled(p);
                rule.rank(a, b) > mine
            }) {
                continue;
            }
            let mut total = 0.0;
            if let Some(blend) = blend {
                for i in 0..n {
                    let (a, b) = doubled(orbit[i]);
                    let east = a as f64 / 2.0 * blend.world_width / f64::from(w - 1);
                    let south = b as f64 / 2.0 * blend.world_height / f64::from(h - 1);
                    weights[i] = share_of(rule.inside(east, south), blend.width);
                    total += weights[i];
                }
            }
            for c in 0..channels {
                let own = data[at((x, y)) + c];
                let value = if total > 0.0 && weights[0] < total {
                    let sum: f64 = (0..n)
                        .map(|i| weights[i] * data[at(orbit[i]) + c].to())
                        .sum();
                    T::from(sum / total)
                } else {
                    own
                };
                for &p in &orbit[..n] {
                    data[at(p) + c] = value;
                }
            }
        }
    }
    Ok(())
}

/// Make `picture` symmetric in place.
pub fn mirror(
    picture: &mut DynamicImage,
    rule: MirrorRule,
    holds: Holds,
    blend: Blend,
    cancel: &AtomicBool,
) -> Result<(), String> {
    let (w, h) = (picture.width(), picture.height());
    let rule = rule.on_map((blend.world_width, blend.world_height))?;
    if w != h && matches!(&rule, OnMap::Named(rule) if rule.needs_square()) {
        return Err(format!(
            "this symmetry needs a square picture, and this one is {w} by {h}"
        ));
    }
    let run = Run {
        rule: &rule,
        holds,
        blend,
        cancel,
    };
    let dims = |channels: usize| (w, h, channels);
    use DynamicImage as D;
    match picture {
        D::ImageLuma8(p) => run.samples(p, dims(1)),
        D::ImageLumaA8(p) => run.samples(p, dims(2)),
        D::ImageRgb8(p) => run.samples(p, dims(3)),
        D::ImageRgba8(p) => run.samples(p, dims(4)),
        D::ImageLuma16(p) => run.samples(p, dims(1)),
        D::ImageLumaA16(p) => run.samples(p, dims(2)),
        D::ImageRgb16(p) => run.samples(p, dims(3)),
        D::ImageRgba16(p) => run.samples(p, dims(4)),
        D::ImageRgb32F(p) => run.samples(p, dims(3)),
        D::ImageRgba32F(p) => run.samples(p, dims(4)),
        _ => Err("this kind of picture cannot be mirrored".to_string()),
    }
}

/// How one picture is made symmetric.
struct Run<'a> {
    rule: &'a OnMap,
    holds: Holds,
    blend: Blend,
    cancel: &'a AtomicBool,
}

impl Run<'_> {
    fn samples<T: Sample>(&self, data: &mut [T], dims: (u32, u32, usize)) -> Result<(), String> {
        match self.rule {
            OnMap::Named(rule) => {
                let blend = (self.holds == Holds::Heights).then_some(self.blend);
                samples(data, dims, *rule, blend, self.cancel)
            }
            OnMap::AnyAngle(kept) => {
                any_angle::samples(data, dims, kept, self.holds, self.blend.width, self.cancel)
            }
        }
    }
}

/// The name a mirrored copy of `source` is written under, beside it. A lossy or
/// unwritable format becomes a PNG, so the two sides stay equal. A file that is
/// already there is left alone.
fn copy_name(source: &Path, is_picture: bool, taken: &[PathBuf]) -> PathBuf {
    let ext = source
        .extension()
        .map(|e| e.to_string_lossy().to_string())
        .unwrap_or_default();
    let ext = match ext.to_ascii_lowercase().as_str() {
        "png" | "bmp" | "tga" | "tif" | "tiff" => ext,
        text if !is_picture && !text.is_empty() => ext,
        _ if !is_picture => "txt".to_string(),
        _ => "png".to_string(),
    };
    let stem = source
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let mut n = 1;
    loop {
        let suffix = if n == 1 {
            String::new()
        } else {
            format!("-{n}")
        };
        let path = source.with_file_name(format!("{stem}-sym{suffix}.{ext}"));
        if !path.exists() && !taken.contains(&path) {
            return path;
        }
        n += 1;
    }
}

/// A file that fails its writes once the run is cancelled.
struct Cancellable<'a> {
    file: BufWriter<&'a mut File>,
    cancel: &'a AtomicBool,
}

impl Write for Cancellable<'_> {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        if self.cancel.load(Ordering::Relaxed) {
            return Err(std::io::Error::other(CANCELLED));
        }
        self.file.write(buf)
    }
    fn flush(&mut self) -> std::io::Result<()> {
        self.file.flush()
    }
}

impl Seek for Cancellable<'_> {
    fn seek(&mut self, pos: SeekFrom) -> std::io::Result<u64> {
        self.file.seek(pos)
    }
}

fn save(
    picture: &DynamicImage,
    file: &mut File,
    as_name: &Path,
    cancel: &AtomicBool,
) -> Result<(), String> {
    let could_not =
        |e: &dyn std::fmt::Display| format!("could not write {}: {e}", as_name.display());
    let format = ImageFormat::from_path(as_name).map_err(|e| could_not(&e))?;
    let mut out = Cancellable {
        file: BufWriter::new(file),
        cancel,
    };
    picture
        .write_to(&mut out, format)
        .map_err(|e| could_not(&e))?;
    out.flush().map_err(|e| could_not(&e))
}

/// One source file. The heights alone are blended.
#[derive(Clone, Deserialize)]
pub struct Source {
    pub path: String,
    #[serde(default)]
    pub heights: bool,
    /// One whose numbers stand for kinds of ground.
    #[serde(default)]
    pub kinds: bool,
    /// A features file, which is a list of places and no picture.
    #[serde(default)]
    pub features: bool,
}

impl Source {
    fn holds(&self) -> Holds {
        if self.heights {
            Holds::Heights
        } else if self.kinds {
            Holds::Kinds
        } else {
            Holds::Amounts
        }
    }
}

/// Write a mirrored copy of each source, and answer the copies in the same
/// order. Nothing takes its `-sym` name until every copy is written, so a run
/// that fails or is cancelled leaves none behind.
pub fn write_copies(
    sources: &[Source],
    rule: MirrorRule,
    blend: Blend,
    cancel: &AtomicBool,
    progress: &dyn Fn(Progress),
) -> Result<Vec<PathBuf>, String> {
    let mut names: Vec<PathBuf> = Vec::new();
    let mut aside = Aside::default();
    let done = (|| {
        for (index, source) in sources.iter().enumerate() {
            if cancel.load(Ordering::Relaxed) {
                return Err(CANCELLED.to_string());
            }
            let path = Path::new(&source.path);
            progress(Progress {
                file: path
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_default(),
                index: index + 1,
                total: sources.len(),
            });
            // The author chose the file, so also the folder it is in.
            let dir = path.parent().unwrap_or(Path::new(""));
            coilbox_portable::refuse_read_only(dir)?;
            let name = copy_name(path, !source.features, &names);
            if source.features {
                let text = std::fs::read_to_string(path)
                    .map_err(|e| format!("could not read {}: {e}", path.display()))?;
                let size = (blend.world_width, blend.world_height);
                let mirrored = mirrored_features(&text, rule, size)?;
                aside.write(dir, &name, mirrored.as_bytes())?;
                names.push(name);
                continue;
            }
            let mut picture = crate::open_source(path)?;
            mirror(&mut picture, rule, source.holds(), blend, cancel).map_err(|e| {
                match e.as_str() {
                    CANCELLED => e,
                    _ => format!("{}: {e}", path.display()),
                }
            })?;
            aside.add(dir, &name, |file| save(&picture, file, &name, cancel))?;
            names.push(name);
        }
        aside.put_in_place()
    })();
    match done {
        Ok(()) => Ok(names),
        Err(_) if cancel.load(Ordering::Relaxed) => Err(CANCELLED.to_string()),
        Err(e) => Err(e),
    }
}

/// The mirrored ground and heights at preview size, as files in `cache`.
#[derive(Serialize)]
pub struct Preview {
    pub picture: String,
    pub width: u32,
    pub height: u32,
    /// `width * height` 16 bit words, little endian.
    pub heights: String,
}

/// Draw what [`write_copies`] would write, shrunk to the longest edges in
/// `max` (ground, then heights), into `cache` under names holding `name`.
#[expect(
    clippy::disallowed_methods,
    reason = "the cache is coilbox's own folder"
)]
pub fn preview(
    texture: &Path,
    heightmap: &Path,
    rule: MirrorRule,
    blend: Blend,
    (texture_max, height_max): (u32, u32),
    cache: &Path,
    name: &str,
) -> Result<Preview, String> {
    let never = AtomicBool::new(false);
    let could_not = |e: &dyn std::fmt::Display| format!("could not write the preview: {e}");
    let mut ground = crate::open_source(texture)?.thumbnail(texture_max, texture_max);
    mirror(&mut ground, rule, Holds::Amounts, blend, &never)?;
    let heights = crate::open_source(heightmap)?
        .thumbnail(height_max, height_max)
        .to_luma16();
    let mut heights = DynamicImage::ImageLuma16(heights);
    mirror(&mut heights, rule, Holds::Heights, blend, &never)?;
    let words = heights.to_luma16();
    let bytes: Vec<u8> = words
        .as_raw()
        .iter()
        .flat_map(|w| w.to_le_bytes())
        .collect();
    let out = Preview {
        picture: format!("mirror-{name}.png"),
        width: words.width(),
        height: words.height(),
        heights: format!("mirror-{name}-hf.bin"),
    };
    std::fs::create_dir_all(cache).map_err(|e| could_not(&e))?;
    ground
        .save(cache.join(&out.picture))
        .map_err(|e| could_not(&e))?;
    std::fs::write(cache.join(&out.heights), bytes).map_err(|e| could_not(&e))?;
    crate::sweep_cache(cache, &[&out.picture, &out.heights]);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageBuffer, Luma, Rgb};

    const QUARTERS: &[Keep] = &[
        Keep::NorthWest,
        Keep::NorthEast,
        Keep::SouthEast,
        Keep::SouthWest,
    ];
    const RULES: [(Kind, &[Keep]); 7] = [
        (Kind::EastWest, &[Keep::West, Keep::East]),
        (Kind::NorthSouth, &[Keep::North, Keep::South]),
        (Kind::Diagonal, &[Keep::NorthEast, Keep::SouthWest]),
        (Kind::OtherDiagonal, &[Keep::NorthWest, Keep::SouthEast]),
        (
            Kind::Centre,
            &[Keep::West, Keep::East, Keep::North, Keep::South],
        ),
        (Kind::QuarterTurn, QUARTERS),
        (Kind::BothMirrors, QUARTERS),
    ];

    fn heights(side: u32) -> DynamicImage {
        DynamicImage::ImageLuma16(ImageBuffer::from_fn(side, side, |x, y| {
            Luma([(x * 700 + y * 37) as u16])
        }))
    }

    fn run(mut picture: DynamicImage, rule: Rule, width: f64) -> DynamicImage {
        let world = f64::from((picture.width() - 1) * 8);
        let blend = Blend {
            width,
            world_width: world,
            world_height: world,
        };
        let named = MirrorRule::Named(rule);
        let never = AtomicBool::new(false);
        mirror(&mut picture, named, Holds::Heights, blend, &never).unwrap();
        picture
    }

    fn assert_symmetric(picture: &DynamicImage, rule: Rule) {
        let (w, h) = (picture.width(), picture.height());
        let data = picture.to_rgb16();
        let mut orbit = [(0, 0); 4];
        for y in 0..h {
            for x in 0..w {
                let n = rule.orbit(x, y, w, h, &mut orbit);
                for &(a, b) in &orbit[1..n] {
                    assert_eq!(data.get_pixel(x, y), data.get_pixel(a, b), "{rule:?}");
                }
            }
        }
    }

    #[test]
    fn every_kind_and_side_gives_a_symmetric_picture() {
        let picture = DynamicImage::ImageRgb8(ImageBuffer::from_fn(8, 8, |x, y| {
            Rgb([x as u8 * 30, y as u8 * 30, (x + y) as u8])
        }));
        for (symmetry, sides) in RULES {
            for &keep in sides {
                let rule = Rule { symmetry, keep };
                assert_symmetric(&run(picture.clone(), rule, 0.0), rule);
                assert_symmetric(&run(heights(9), rule, 20.0), rule);
            }
        }
    }

    #[test]
    fn the_kept_side_stays_as_it_was() {
        let before = heights(9).to_luma16();
        let after = |symmetry, keep| run(heights(9), Rule { symmetry, keep }, 0.0).to_luma16();
        let west = after(Kind::EastWest, Keep::West);
        let south = after(Kind::Centre, Keep::South);
        let quarter = after(Kind::QuarterTurn, Keep::NorthWest);
        for y in 0..9 {
            for x in 0..4 {
                assert_eq!(west.get_pixel(x, y), before.get_pixel(x, y));
                assert_eq!(west.get_pixel(8 - x, y), before.get_pixel(x, y));
            }
        }
        for y in 5..9 {
            for x in 0..9 {
                assert_eq!(south.get_pixel(x, y), before.get_pixel(x, y));
            }
        }
        for y in 0..4 {
            for x in 0..4 {
                assert_eq!(quarter.get_pixel(x, y), before.get_pixel(x, y));
            }
        }
    }

    #[test]
    fn the_axis_row_of_a_mirrored_heightmap_is_unchanged() {
        let before = heights(9).to_luma16();
        let rule = Rule {
            symmetry: Kind::NorthSouth,
            keep: Keep::North,
        };
        for width in [0.0, 24.0] {
            let after = run(heights(9), rule, width).to_luma16();
            for x in 0..9 {
                assert_eq!(after.get_pixel(x, 4), before.get_pixel(x, 4));
            }
        }
    }

    #[test]
    fn a_blend_takes_the_step_out_of_a_half_turn_seam() {
        let rule = Rule {
            symmetry: Kind::Centre,
            keep: Keep::North,
        };
        // The height rises eastwards, so turning it half round leaves a cliff.
        let step = |width| {
            let p = run(heights(65), rule, width).to_luma16();
            i32::from(p.get_pixel(0, 33)[0]).abs_diff(i32::from(p.get_pixel(0, 31)[0]))
        };
        let (hard, soft) = (step(0.0), step(128.0));
        assert!(hard > 30_000, "{hard}");
        assert!(soft < hard / 8, "{soft} against {hard}");
    }

    #[test]
    fn a_diagonal_refuses_a_picture_that_is_not_square() {
        let mut wide = DynamicImage::ImageLuma8(ImageBuffer::new(4, 2));
        let rule = Rule {
            symmetry: Kind::Diagonal,
            keep: Keep::NorthEast,
        };
        let named = MirrorRule::Named(rule);
        let never = AtomicBool::new(false);
        assert!(mirror(&mut wide, named, Holds::Amounts, FLAT, &never).is_err());
    }

    fn sources(dir: &Path) -> Vec<Source> {
        ["texture.png", "height.png"]
            .iter()
            .map(|name| {
                let path = dir.join(name);
                heights(9).save(&path).unwrap();
                Source {
                    path: path.to_string_lossy().to_string(),
                    heights: *name == "height.png",
                    kinds: false,
                    features: false,
                }
            })
            .collect()
    }

    fn listing(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
            .collect();
        names.sort();
        names
    }

    const WEST: Rule = Rule {
        symmetry: Kind::EastWest,
        keep: Keep::West,
    };

    const FLAT: Blend = Blend {
        width: 0.0,
        world_width: 64.0,
        world_height: 64.0,
    };

    #[test]
    fn copies_are_written_beside_the_untouched_originals() {
        let dir = tempfile::tempdir().unwrap();
        let sources = sources(dir.path());
        let originals: Vec<_> = sources
            .iter()
            .map(|s| std::fs::read(&s.path).unwrap())
            .collect();
        let cancel = AtomicBool::new(false);
        let written =
            write_copies(&sources, MirrorRule::Named(WEST), FLAT, &cancel, &|_| {}).unwrap();
        assert_eq!(written[0], dir.path().join("texture-sym.png"));
        assert_symmetric(&crate::open_image(&written[0]).unwrap(), WEST);
        for (source, original) in sources.iter().zip(&originals) {
            assert_eq!(&std::fs::read(&source.path).unwrap(), original);
        }
        // A second run leaves the first copies alone.
        let again =
            write_copies(&sources, MirrorRule::Named(WEST), FLAT, &cancel, &|_| {}).unwrap();
        assert_eq!(again[0], dir.path().join("texture-sym-2.png"));
    }

    fn mirrored_features(text: &str, rule: Rule, size: (f64, f64)) -> String {
        super::mirrored_features(text, MirrorRule::Named(rule), size).unwrap()
    }

    #[test]
    fn a_features_file_is_mirrored_by_its_places() {
        let text = "tree 100 5 200 180\nrock 900 0 900 0\nnot a feature\npine 512 0 300 90\n";
        let size = (1024.0, 1024.0);
        assert_eq!(
            mirrored_features(text, WEST, size),
            "tree 100 5 200 180\nnot a feature\npine 512 0 300 90\ntree 924 5 200 180\n"
        );
        // One that faces east faces west in the mirror.
        assert_eq!(
            mirrored_features("a 100 0 200 90\n", WEST, size),
            "a 100 0 200 90\na 924 0 200 270\n"
        );
        let turned = Rule {
            symmetry: Kind::QuarterTurn,
            keep: Keep::NorthWest,
        };
        assert_eq!(
            mirrored_features("a 100 0 200 90\n", turned, size),
            "a 100 0 200 90\na 824 0 100 180\na 924 0 824 270\na 200 0 924 0\n"
        );
        // One on both axes has no copy, and one on a single axis has one.
        let both = Rule {
            symmetry: Kind::BothMirrors,
            keep: Keep::NorthWest,
        };
        assert_eq!(
            mirrored_features("a 100 0 200 90\nb 512 0 9 0\nc 512 0 512 0\n", both, size),
            "a 100 0 200 90\nb 512 0 9 0\nc 512 0 512 0\n\
             a 924 0 200 270\na 100 0 824 90\na 924 0 824 270\nb 512 0 1015 180\n"
        );
        // Mirroring what is symmetric changes nothing but the order.
        for (symmetry, sides) in RULES {
            for &keep in sides {
                let rule = Rule { symmetry, keep };
                let once = mirrored_features("a 100 0 200 90\nb 700 0 90 30\n", rule, size);
                let sorted = |text: &str| {
                    let mut lines: Vec<String> = text.lines().map(str::to_string).collect();
                    lines.sort();
                    lines
                };
                let twice = mirrored_features(&once, rule, size);
                assert_eq!(sorted(&once), sorted(&twice), "{rule:?}");
            }
        }
    }

    #[test]
    fn a_features_file_is_written_beside_the_pictures() {
        let dir = tempfile::tempdir().unwrap();
        let mut sources = sources(dir.path());
        let path = dir.path().join("features.txt");
        std::fs::write(&path, "tree 10 0 20 0\n").unwrap();
        sources.push(Source {
            path: path.to_string_lossy().to_string(),
            heights: false,
            kinds: false,
            features: true,
        });
        let written = write_copies(
            &sources,
            MirrorRule::Named(WEST),
            FLAT,
            &AtomicBool::new(false),
            &|_| {},
        )
        .unwrap();
        assert_eq!(written[2], dir.path().join("features-sym.txt"));
        assert_eq!(
            std::fs::read_to_string(&written[2]).unwrap(),
            "tree 10 0 20 0\ntree 54 0 20 0\n"
        );
    }

    #[test]
    fn a_cancelled_run_leaves_no_copy() {
        let dir = tempfile::tempdir().unwrap();
        let sources = sources(dir.path());
        let cancel = AtomicBool::new(false);
        // Cancelled once the first copy is written.
        let result = write_copies(&sources, MirrorRule::Named(WEST), FLAT, &cancel, &|p| {
            if p.index == 2 {
                cancel.store(true, Ordering::Relaxed);
            }
        });
        assert_eq!(result.unwrap_err(), CANCELLED);
        assert_eq!(listing(dir.path()), ["height.png", "texture.png"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_beside_a_source_is_not_written_through() {
        use crate::project_files::links::Outside;
        let dir = crate::test_dir::temp_dir("coilbox-mirror-links");
        let sources = sources(&dir);
        let outside = Outside::new();
        // A link to nothing has a name that looks free.
        std::os::unix::fs::symlink(outside.folder.join("new"), dir.join("texture-sym.png"))
            .unwrap();
        outside.link(&dir, &["texture-sym.png.part", "height-sym.png.part"]);
        write_copies(
            &sources,
            MirrorRule::Named(WEST),
            FLAT,
            &AtomicBool::new(false),
            &|_| {},
        )
        .unwrap();
        outside.is_replaced(&dir, &["texture-sym.png", "height-sym.png"]);
    }
}
