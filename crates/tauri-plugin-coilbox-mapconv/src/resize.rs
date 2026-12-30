//! Makes a map larger or smaller at its sides (issue #6656).
//!
//! Every picture over the whole map is written again without the ground that is cut off and
//! with the new ground round it, in `.ground/` in the project. The author's own files are
//! never changed. The heights are those that Compile makes of the heightmap now, so that the
//! ground that stays is as it was, whatever is added or cut off.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError, TryLockError};

use image::{ColorType, DynamicImage, GenericImageView};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::archive::archive_root;
use crate::heightmap::{self, Filter};
use crate::mirror::{Progress, CANCELLED};
use crate::project::{check_picture_size, encode_png};
use crate::project_files::{self, Aside};
use crate::tile_ground::{compiled, height_of, seen, Placed};
use crate::{map_doc, metal_layout, patch_ground, placer, splat, ta_marks, Cancel};

mod copies;
mod layout;

/// The folder in the project that the pictures are written to. A package leaves out names
/// that start with a dot.
pub const FOLDER: &str = ".ground";

/// The pixels of ground picture, and elmos, in a map size unit.
const UNIT: u32 = 512;

/// The samples of the heightmap in a map size unit.
const UNIT_SAMPLES: usize = UNIT as usize / 8;

/// Under this alpha `mapcompile` makes a pixel clear.
const SOLID: u8 = 128;

/// Held while pictures are written, so that none is deleted before the project names it.
static WRITING: Mutex<()> = Mutex::new(());

/// Something for each side of the map.
#[derive(Debug, Clone, Copy, Default, PartialEq, Deserialize, Serialize)]
pub struct Sides<T> {
    pub west: T,
    pub east: T,
    pub north: T,
    pub south: T,
}

impl<T> Sides<T> {
    fn each(&self) -> [&T; 4] {
        [&self.west, &self.east, &self.north, &self.south]
    }

    fn map<U>(&self, change: impl Fn(&T) -> U) -> Sides<U> {
        Sides {
            west: change(&self.west),
            east: change(&self.east),
            north: change(&self.north),
            south: change(&self.south),
        }
    }
}

/// The ground added at a side.
#[derive(Debug, Clone, Copy, Default, PartialEq, Deserialize, Serialize)]
pub struct NewGround {
    /// Elmos above the water.
    pub height: f64,
    pub colour: [u8; 3],
}

/// What a picture is for. The names are those of the page's fields.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Texture,
    Heightmap,
    Mip1,
    Mip2,
    Mip3,
    Metalmap,
    Typemap,
    Vegmap,
    Shinemap,
    Distribution,
    DetailNormals,
    Specular,
    /// The one file that is no picture.
    Features,
}

impl Kind {
    const ALL: [Self; 13] = [
        Self::Texture,
        Self::Heightmap,
        Self::Mip1,
        Self::Mip2,
        Self::Mip3,
        Self::Metalmap,
        Self::Typemap,
        Self::Vegmap,
        Self::Shinemap,
        Self::Distribution,
        Self::DetailNormals,
        Self::Specular,
        Self::Features,
    ];

    /// What the name of its file has for it.
    fn word(self) -> &'static str {
        match self {
            Self::Texture => "ground",
            Self::Heightmap => "height",
            Self::Mip1 => "mip1",
            Self::Mip2 => "mip2",
            Self::Mip3 => "mip3",
            Self::Metalmap => "metal",
            Self::Typemap => "type",
            Self::Vegmap => "grass",
            Self::Shinemap => "shine",
            Self::Distribution => "distribution",
            Self::DetailNormals => "normals",
            Self::Specular => "specular",
            Self::Features => "features",
        }
    }

    fn extension(self) -> &'static str {
        match self {
            Self::Features => "txt",
            _ => "png",
        }
    }

    /// The pixels of the ground picture to one of this, for the kinds that Compile scales
    /// to a size of its own.
    fn step(self) -> Option<u32> {
        match self {
            Self::Mip1 => Some(2),
            Self::Mip2 => Some(4),
            Self::Mip3 => Some(8),
            Self::Metalmap | Self::Typemap | Self::Shinemap => Some(16),
            Self::Vegmap => Some(32),
            _ => None,
        }
    }

    /// The name of its file for a map of `size`, for the `n`th there.
    fn file_name(self, (width, height): (u32, u32), n: u32) -> String {
        let count = if n == 1 {
            String::new()
        } else {
            format!("-{n}")
        };
        format!(
            "coilbox-{}-{width}x{height}{count}.{}",
            self.word(),
            self.extension()
        )
    }

    /// The first of its names in `folder` that nothing has.
    fn free_path(self, folder: &Path, size: (u32, u32)) -> PathBuf {
        let mut n = 1;
        loop {
            let path = folder.join(self.file_name(size, n));
            if path.symlink_metadata().is_err() {
                return path;
            }
            n += 1;
        }
    }
}

/// Whether [`Kind::file_name`] can answer `name`.
fn is_own_name(name: &str) -> bool {
    let number = |text: &str| {
        text.parse::<u32>()
            .ok()
            .filter(|number| number.to_string() == text)
    };
    let read = |kind: Kind| {
        let rest = name
            .strip_prefix("coilbox-")?
            .strip_prefix(kind.word())?
            .strip_prefix('-')?
            .strip_suffix(kind.extension())?
            .strip_suffix('.')?;
        let (size, n) = match rest.split_once('-') {
            Some((size, n)) => (size, number(n).filter(|&n| n > 1)?),
            None => (rest, 1),
        };
        let (width, height) = size.split_once('x')?;
        Some(kind.file_name((number(width)?, number(height)?), n))
    };
    Kind::ALL
        .into_iter()
        .any(|kind| read(kind).as_deref() == Some(name))
}

/// The map as it is.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Map {
    /// The project's folder.
    folder: PathBuf,
    texture: PathBuf,
    heightmap: PathBuf,
    #[serde(default)]
    height_filter: Filter,
    min_height: f64,
    max_height: f64,
    noclamp: bool,
    #[serde(default)]
    tiles: Option<Placed>,
    #[serde(default)]
    patches: Option<patch_ground::Placed>,
}

impl Map {
    fn range(&self) -> (f64, f64) {
        (self.min_height, self.max_height)
    }

    fn size(&self) -> Result<(u32, u32), String> {
        let size = heightmap::dimensions(&self.texture)
            .map_err(|e| format!("could not read {}: {e}", self.texture.display()))?;
        let even = |side: u32| side > 0 && side.is_multiple_of(2 * UNIT);
        if even(size.0) && even(size.1) {
            return Ok(size);
        }
        Err(format!(
            "The ground picture is {} × {}px. Each side must be a multiple of {}.",
            size.0,
            size.1,
            2 * UNIT
        ))
    }

    /// The heights that Compile makes of the heightmap, under the tiles and the patches.
    fn words(&self, size: (u32, u32)) -> Result<Vec<u16>, String> {
        let words = heightmap::read_as_compiled(&self.heightmap, size, self.height_filter)?;
        let (columns, rows) = samples(size);
        Ok(compiled(&words, (columns, rows), self.noclamp))
    }

    fn placed(&self) -> Placed {
        let tiles = self.tiles.clone().unwrap_or_else(|| Placed {
            folder: self.folder.to_string_lossy().into_owned(),
            tiles: Vec::new(),
            paint: None,
            sea_floor: None,
            blend: 0,
            shine: false,
            patches: None,
        });
        Placed {
            patches: self.patches.clone(),
            ..tiles
        }
    }

    /// What new ground starts from: the tiles, the strokes and the paint, without the patches, ramps and
    /// paths. Compile puts those on the new ground too, so heights that have them would get
    /// them twice, and would stay when one is deleted. A stroke does not reach past the old
    /// edge, so the new ground has to start from it here.
    fn placed_for_new_ground(&self) -> Placed {
        let strokes = self.patches.clone().map(|patches| patch_ground::Placed {
            patches: Vec::new(),
            landforms: Vec::new(),
            ..patches
        });
        Placed {
            patches: strokes,
            ..self.placed()
        }
    }
}

fn samples(size: (u32, u32)) -> (usize, usize) {
    (size.0 as usize / 8 + 1, size.1 as usize / 8 + 1)
}

/// What is to be done to the map.
#[derive(Debug, Clone, Deserialize)]
pub struct Change {
    /// The map size units to add at each side. Below 0 they are cut off.
    add: Sides<i32>,
    ground: Sides<NewGround>,
    /// How far from the old ground the new ground takes to reach its own height, in elmos.
    ease: f64,
    /// The project's other files over the whole map.
    others: BTreeMap<Kind, PathBuf>,
    /// The map again beside itself. `add`, `ground` and `ease` are not used with them.
    #[serde(default)]
    copies: Option<copies::Extension>,
}

impl Change {
    fn added(&self) -> Sides<u32> {
        self.add.map(|&units| units.max(0).unsigned_abs())
    }

    fn cut(&self) -> Sides<u32> {
        self.add.map(|&units| units.min(0).unsigned_abs())
    }

    fn check(&self) -> Result<(), String> {
        if !(self.ease.is_finite() && self.ease >= 0.0) {
            return Err("The width of the slope must be 0 or more.".into());
        }
        if !self.ground.each().iter().all(|new| new.height.is_finite()) {
            return Err("The height of the new ground must be a number.".into());
        }
        Ok(())
    }

    /// Whether every side's new ground is grey.
    fn is_grey(&self) -> bool {
        let grey = |new: &&NewGround| new.colour.iter().all(|&part| part == new.colour[0]);
        self.ground.each().iter().all(grey)
    }
}

/// What was written.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Grown {
    pub files: BTreeMap<Kind, PathBuf>,
    pub width: u32,
    pub height: u32,
    pub min_height: f64,
    pub max_height: f64,
}

/// The height along each side of the ground that new ground starts from, and the colour there
/// as it is seen.
pub fn suggest(map: &Map) -> Result<Sides<NewGround>, String> {
    let cancel = Cancel::default();
    let size = map.size()?;
    let words = map.words(size)?;
    let placed = map.placed();
    let start = map.placed_for_new_ground();
    let seen = seen::heights(&start, words.clone(), size, map.range(), &cancel)?;
    let picture = crate::open_source(&map.texture)?;
    let colours = seen::side_colours(&placed, picture, words, map.range(), &cancel)?;
    let (columns, rows) = samples(size);
    let mean = |first: usize, step: usize, count: usize| {
        let sum: f64 = (0..count).map(|n| seen[first + n * step]).sum();
        // Two places are finer than a step of most maps, and read well in a field.
        (sum / count as f64 * 100.0).round() / 100.0 + 0.0
    };
    let ground = |height: f64, side: usize| NewGround {
        height,
        colour: colours[side],
    };
    Ok(Sides {
        west: ground(mean(0, columns, rows), 0),
        east: ground(mean(columns - 1, columns, rows), 1),
        north: ground(mean(0, 1, columns), 2),
        south: ground(mean((rows - 1) * columns, 1, columns), 3),
    })
}

/// Writes every file of `map` over the whole map at its new size, and answers them. None has
/// its name until all are written, so a run that fails or is cancelled leaves none.
pub fn write(
    map: &Map,
    change: &Change,
    cancel: &Cancel,
    progress: &dyn Fn(Progress),
) -> Result<Grown, String> {
    let _guard: MutexGuard<()> = WRITING.lock().unwrap_or_else(PoisonError::into_inner);
    write_files(map, change, cancel, progress).map_err(|e| match cancel.check() {
        Ok(()) => e,
        Err(_) => CANCELLED.to_string(),
    })
}

fn write_files(
    map: &Map,
    change: &Change,
    cancel: &Cancel,
    progress: &dyn Fn(Progress),
) -> Result<Grown, String> {
    let root = archive_root(&map.folder);
    let folder = map.folder.join(FOLDER);
    coilbox_portable::refuse_read_only(&map.folder)?;
    refuse_link(&folder)?;
    if change.copies.is_none() {
        change.check()?;
    }
    let old = map.size()?;
    let change = &match &change.copies {
        Some(copies) => Change {
            add: copies.add(old)?,
            ..change.clone()
        },
        None => change.clone(),
    };
    let size = new_size(old, &change.add)?;
    let cut = change.cut();
    // From here on the map is what is left of it.
    let kept = (
        old.0 - (cut.west + cut.east) * UNIT,
        old.1 - (cut.north + cut.south) * UNIT,
    );

    let count = change.others.len() + 2;
    let started = |index: usize, path: &Path| {
        let file = path.file_name().unwrap_or_default().to_string_lossy();
        progress(Progress {
            file: file.into_owned(),
            index,
            total: count,
        });
        cancel.check()
    };
    let mut aside = Aside::default();
    let mut files = BTreeMap::new();

    started(1, &map.heightmap)?;
    let words = map.words(old)?;
    let tiles = map.placed_for_new_ground();
    // The gap beside a copy takes its colours from the ground as it is seen, too.
    let edges = if change.copies.is_some_and(|copies| copies.has_gap()) && !tiles.tiles.is_empty() {
        let picture = crate::open_source(&map.texture)?;
        let edges = seen::edges(&tiles, picture, words.clone(), map.range(), cancel)?;
        Some(edges)
    } else {
        None
    };
    // Only new ground starts from how the ground is seen.
    let seen = if change.added() == Sides::default() {
        Vec::new()
    } else {
        let seen = seen::heights(&tiles, words.clone(), old, map.range(), cancel)?;
        kept_samples(&seen, old, &cut, kept)
    };
    let words = kept_samples(&words, old, &cut, kept);
    let grown = match &change.copies {
        Some(copies) => copies.heights(&words, &seen, old, map.range()),
        None => grown_heights(&words, &seen, kept, map.range(), change),
    };
    let path = Kind::Heightmap.free_path(&folder, size);
    let (columns, rows) = samples(size);
    aside.add(root, &path, |file| {
        encode_png(
            &path,
            file,
            (columns as u32, rows as u32),
            png::ColorType::Grayscale,
            png::BitDepth::Sixteen,
            |y, row| {
                let from = &grown.words[y as usize * columns..];
                for (out, word) in row.as_chunks_mut::<2>().0.iter_mut().zip(from) {
                    *out = word.to_be_bytes();
                }
                cancel.check()
            },
        )
    })?;
    files.insert(Kind::Heightmap, path);
    drop((words, seen));

    let pictures = std::iter::once((Kind::Texture, &map.texture))
        .chain(change.others.iter().map(|(&kind, path)| (kind, path)));
    for (index, (kind, source)) in (2..).zip(pictures) {
        started(index, source)?;
        let path = kind.free_path(&folder, size);
        if kind == Kind::Features {
            let text = std::fs::read_to_string(source)
                .map_err(|e| format!("could not read {}: {e}", source.display()))?;
            let mut moved = moved_features(&text, &change.add, old, size);
            if let Some(copies) = &change.copies {
                moved += &copies.features(&text, old, size);
            }
            aside.write(root, &path, moved.as_bytes())?;
        } else {
            let edges = edges.as_ref().filter(|_| kind == Kind::Texture);
            let coloured = match (&change.copies, edges) {
                (Some(_), edges) => edges.is_some(),
                (None, _) => !change.is_grey(),
            };
            let picture = Picture::read(source, kind, old, coloured)?.without(&cut, old);
            if kind == Kind::Texture {
                check_space(&map.folder, size, picture.bytes)?;
            }
            aside.add(root, &path, |file| match &change.copies {
                Some(copies) => picture.write_copied(file, &path, kind, old, copies, edges, cancel),
                None => picture.write_grown(file, &path, kind, kept, change, cancel),
            })?;
        }
        files.insert(kind, path);
    }
    cancel.check()?;
    aside.put_in_place()?;
    Ok(Grown {
        files,
        width: size.0,
        height: size.1,
        min_height: grown.range.0,
        max_height: grown.range.1,
    })
}

fn refuse_link(folder: &Path) -> Result<(), String> {
    if project_files::is_link(folder) {
        return Err(format!(
            "{} is a link. Delete it or replace it with a folder first.",
            folder.display()
        ));
    }
    Ok(())
}

/// The size of a map of `old` with `add` at its sides.
fn new_size(old: (u32, u32), add: &Sides<i32>) -> Result<(u32, u32), String> {
    if *add == Sides::default() {
        return Err("No ground is added or cut off at any side.".into());
    }
    let units = |side: u32| i64::from(side / UNIT);
    let is_left =
        |side: u32, a: i32, b: i32| units(side) + i64::from(a.min(0)) + i64::from(b.min(0)) > 0;
    if !is_left(old.0, add.west, add.east) || !is_left(old.1, add.north, add.south) {
        return Err("Nothing of the map would be left.".into());
    }
    let side = |old: u32, a: i32, b: i32| {
        let units = units(old) + i64::from(a) + i64::from(b);
        u32::try_from(units).ok()?.checked_mul(UNIT)
    };
    let size = side(old.0, add.west, add.east)
        .zip(side(old.1, add.north, add.south))
        .ok_or("The map would be too large to compile.")?;
    if !size.0.is_multiple_of(2 * UNIT) || !size.1.is_multiple_of(2 * UNIT) {
        return Err(format!(
            "The map would be {} by {} map size units. Each side must be an even number.",
            size.0 / UNIT,
            size.1 / UNIT
        ));
    }
    check_picture_size(size)?;
    Ok(size)
}

/// Refuses to start where the ground picture may not fit on the disk.
fn check_space(folder: &Path, size: (u32, u32), pixel: usize) -> Result<(), String> {
    let needed = u64::from(size.0) * u64::from(size.1) * pixel as u64;
    let free = coilbox_proc::free_space(folder)
        .map_err(|e| format!("could not read how much of the disk is free: {e}"))?;
    if free >= needed {
        return Ok(());
    }
    Err(format!(
        "The new ground picture can take {} MB, and the disk has {} MB free.",
        needed.div_ceil(1_000_000),
        free / 1_000_000
    ))
}

/// The part of `all`, which has a value for each height sample of a map of `old`, that is
/// left once `cut` is off.
fn kept_samples<T: Copy>(all: &[T], old: (u32, u32), cut: &Sides<u32>, kept: (u32, u32)) -> Vec<T> {
    let (columns, rows) = samples(kept);
    let first = (
        cut.west as usize * UNIT_SAMPLES,
        cut.north as usize * UNIT_SAMPLES,
    );
    all.chunks_exact(samples(old).0)
        .skip(first.1)
        .take(rows)
        .flat_map(|row| &row[first.0..first.0 + columns])
        .copied()
        .collect()
}

struct GrownHeights {
    words: Vec<u16>,
    /// The heights that 0 and 65535 stand for.
    range: (f64, f64),
}

/// The heightmap with the new ground round it. `words` are the author's own on `range`, and
/// `seen` is how high the ground is with its tiles, which the new ground starts from.
///
/// The old words stay unless the new ground is outside the range.
fn grown_heights(
    words: &[u16],
    seen: &[f64],
    old: (u32, u32),
    range: (f64, f64),
    change: &Change,
) -> GrownHeights {
    let Change { ground, ease, .. } = change;
    let add = change.added();
    let (columns, rows) = samples(old);
    let (west, north) = (
        add.west as usize * UNIT_SAMPLES,
        add.north as usize * UNIT_SAMPLES,
    );
    let across = columns + west + add.east as usize * UNIT_SAMPLES;
    let down = rows + north + add.south as usize * UNIT_SAMPLES;

    // How far each place is on from the old ground to a side's own height. The new ground
    // always gets there, so a wide slope is held to the ground there is.
    let eased = |samples: usize, added: u32| {
        let width = ease.min(f64::from(added * UNIT));
        let away = samples as f64 * 8.0;
        if away >= width {
            return 1.0;
        }
        let t = away / width;
        t * t * (3.0 - 2.0 * t)
    };
    // The nearest old place along a side, and what is beyond it there.
    let beyond = |at: usize, before: usize, count: usize, sides: [(u32, f64); 2]| {
        if at < before {
            (0, Some((eased(before - at, sides[0].0), sides[0].1)))
        } else if at >= before + count {
            let away = at - (before + count - 1);
            (count - 1, Some((eased(away, sides[1].0), sides[1].1)))
        } else {
            (at - before, None)
        }
    };
    let to = |height: f64, side: Option<(f64, f64)>| match side {
        // As a sum, the target itself would come out a little off.
        Some((share, target)) => height * (1.0 - share) + target * share,
        None => height,
    };
    // `None` is old ground. North and south come first, so that a corner is the west's or the
    // east's and goes on from both.
    let new = |x: usize, z: usize| {
        let (row, down) = beyond(
            z,
            north,
            rows,
            [
                (add.north, ground.north.height),
                (add.south, ground.south.height),
            ],
        );
        let (column, across) = beyond(
            x,
            west,
            columns,
            [
                (add.west, ground.west.height),
                (add.east, ground.east.height),
            ],
        );
        if down.is_none() && across.is_none() {
            return (row * columns + column, None);
        }
        let at = row * columns + column;
        (at, Some(to(to(seen[at], down), across)))
    };

    laid(words, range, (across, down), new)
}

/// The heightmap of `across` by `down` samples in which `new` answers, for each, its number in
/// `words`, and its height where it is new ground.
fn laid(
    words: &[u16],
    range: (f64, f64),
    (across, down): (usize, usize),
    new: impl Fn(usize, usize) -> (usize, Option<f64>),
) -> GrownHeights {
    let places = || (0..down).flat_map(|z| (0..across).map(move |x| (x, z)));
    let (low, high) = places()
        .filter_map(|(x, z)| new(x, z).1)
        .fold((range.0.min(range.1), range.0.max(range.1)), |ends, h| {
            (ends.0.min(h), ends.1.max(h))
        });
    let same = low >= range.0.min(range.1) && high <= range.0.max(range.1);
    let range_now = if same { range } else { (low, high) };
    let word = |height: f64| {
        let share = (height - range_now.0) / (range_now.1 - range_now.0);
        // Ground that is all at one height has no share.
        if share.is_finite() {
            (share * 65535.0).round() as u16
        } else {
            0
        }
    };
    let words = places()
        .map(|(x, z)| match new(x, z) {
            (_, Some(height)) => word(height),
            (at, None) if same => words[at],
            (at, None) => word(height_of(words[at], range)),
        })
        .collect();
    GrownHeights {
        words,
        range: range_now,
    }
}

/// The text of a features file with each feature moved with the ground, without those that
/// were on the map and are off it now. A line that is not a name and four numbers stays as
/// it is.
fn moved_features(text: &str, add: &Sides<i32>, old: (u32, u32), new: (u32, u32)) -> String {
    let by = [add.west, add.north].map(|units| f64::from(units) * f64::from(UNIT));
    let on = |(x, z): (f64, f64), (width, height): (u32, u32)| {
        (0.0..=f64::from(width)).contains(&x) && (0.0..=f64::from(height)).contains(&z)
    };
    let moved = |line: &str| {
        let fields: Vec<&str> = line.split_whitespace().collect();
        let [name, x, y, z, rotation] = fields.as_slice() else {
            return None;
        };
        let (x, z) = (x.parse::<f64>().ok()?, z.parse::<f64>().ok()?);
        let to = (x + by[0], z + by[1]);
        if on((x, z), old) && !on(to, new) {
            return Some(String::new());
        }
        Some(format!("{name} {} {y} {} {rotation}\n", to.0, to.1))
    };
    let lines = text
        .lines()
        .map(|line| moved(line).unwrap_or_else(|| format!("{line}\n")));
    lines.collect()
}

/// A picture as bytes, whatever its kind.
struct Picture {
    width: u32,
    height: u32,
    colour: png::ColorType,
    sixteen: bool,
    /// The bytes of a pixel. Those of 16 bits are in the computer's own order.
    bytes: usize,
    pixels: Vec<u8>,
}

impl Picture {
    /// Reads a picture of the map, and scales one that the ground cannot be added to by
    /// whole pixels. `coloured` is whether the new ground has a colour that is no grey.
    fn read(path: &Path, kind: Kind, map: (u32, u32), coloured: bool) -> Result<Self, String> {
        let mut picture = crate::open_source(path)?;
        let is_ground = matches!(kind, Kind::Texture | Kind::Mip1 | Kind::Mip2 | Kind::Mip3);
        if is_ground && !picture.color().has_color() && coloured {
            picture = in_colour(picture);
        }
        if is_ground && picture.color().has_alpha() && !picture.pixels().any(|p| p.2[3] >= SOLID) {
            // `mapcompile` reads one that is clear everywhere as solid, but beside new ground
            // it would be a hole.
            picture = without_alpha(picture);
        }
        let units = (map.0 / UNIT, map.1 / UNIT);
        let whole =
            picture.width().is_multiple_of(units.0) && picture.height().is_multiple_of(units.1);
        let smooth = image::imageops::FilterType::Triangle;
        match kind.step() {
            _ if whole => Ok(Self::new(picture)),
            Some(step) if is_ground => {
                let picture = picture.resize_exact(map.0 / step, map.1 / step, smooth);
                Ok(Self::new(picture))
            }
            Some(step) => Ok(Self::new(picture).taken((map.0 / step, map.1 / step))),
            None => {
                // The engine stretches these over the map whatever size they are.
                let up = |side: u32, units: u32| side.div_ceil(units) * units;
                let (width, height) = (up(picture.width(), units.0), up(picture.height(), units.1));
                Ok(Self::new(picture.resize_exact(width, height, smooth)))
            }
        }
    }

    fn new(picture: DynamicImage) -> Self {
        let picture = match picture.color() {
            ColorType::Rgb32F => picture.into_rgb16().into(),
            ColorType::Rgba32F => picture.into_rgba16().into(),
            _ => picture,
        };
        let kind = picture.color();
        Self {
            width: picture.width(),
            height: picture.height(),
            colour: match (kind.has_color(), kind.has_alpha()) {
                (false, false) => png::ColorType::Grayscale,
                (false, true) => png::ColorType::GrayscaleAlpha,
                (true, false) => png::ColorType::Rgb,
                (true, true) => png::ColorType::Rgba,
            },
            sixteen: kind.bytes_per_pixel() > kind.channel_count(),
            bytes: usize::from(kind.bytes_per_pixel()),
            pixels: picture.into_bytes(),
        }
    }

    fn at(&self, x: u32, y: u32) -> &[u8] {
        let first = (y as usize * self.width as usize + x as usize) * self.bytes;
        &self.pixels[first..first + self.bytes]
    }

    /// The picture at another size, each pixel the one at or before it, as `mapcompile`
    /// scales one whose values are no colours.
    fn taken(self, (width, height): (u32, u32)) -> Self {
        let from = |at: u32, count: u32, length: u32| {
            (u64::from(at) * u64::from(length) / u64::from(count)) as u32
        };
        let pixels = (0..height)
            .flat_map(|y| (0..width).map(move |x| (x, y)))
            .flat_map(|(x, y)| self.at(from(x, width, self.width), from(y, height, self.height)))
            .copied()
            .collect();
        Self {
            width,
            height,
            pixels,
            ..self
        }
    }

    /// The picture of a map of `map` with `cut` off its sides. What is left moves up in the
    /// same buffer, because two whole ground pictures may not fit in memory.
    fn without(mut self, cut: &Sides<u32>, map: (u32, u32)) -> Self {
        if *cut == Sides::default() {
            return self;
        }
        let unit = (self.width / (map.0 / UNIT), self.height / (map.1 / UNIT));
        let width = self.width - (cut.west + cut.east) * unit.0;
        let height = self.height - (cut.north + cut.south) * unit.1;
        let (was, is) = (
            self.width as usize * self.bytes,
            width as usize * self.bytes,
        );
        let first = (cut.north * unit.1) as usize * was + (cut.west * unit.0) as usize * self.bytes;
        for row in 0..height as usize {
            let from = first + row * was;
            self.pixels.copy_within(from..from + is, row * is);
        }
        self.pixels.truncate(height as usize * is);
        Self {
            width,
            height,
            ..self
        }
    }

    /// The pixels along each side.
    fn sides(&self) -> Sides<Vec<&[u8]>> {
        let column = |x: u32| (0..self.height).map(|y| self.at(x, y)).collect();
        let row = |y: u32| (0..self.width).map(|x| self.at(x, y)).collect();
        Sides {
            west: column(0),
            east: column(self.width - 1),
            north: row(0),
            south: row(self.height - 1),
        }
    }

    /// The channels of a pixel as numbers.
    fn channels(&self, pixel: &[u8]) -> Vec<u64> {
        if self.sixteen {
            let words = pixel.as_chunks::<2>().0;
            words
                .iter()
                .map(|&word| u16::from_ne_bytes(word).into())
                .collect()
        } else {
            pixel.iter().map(|&byte| byte.into()).collect()
        }
    }

    fn mean(&self, pixels: &[&[u8]]) -> Vec<u8> {
        let count = pixels.len() as u64;
        let mut sums = vec![0; self.channels(pixels[0]).len()];
        for pixel in pixels {
            for (sum, part) in sums.iter_mut().zip(self.channels(pixel)) {
                *sum += part;
            }
        }
        let means = sums.iter().map(|sum| (sum + count / 2) / count);
        if self.sixteen {
            means.flat_map(|part| (part as u16).to_ne_bytes()).collect()
        } else {
            means.map(|part| part as u8).collect()
        }
    }

    /// A pixel of solid ground in a colour.
    fn solid(&self, [red, green, blue]: [u8; 3]) -> Vec<u8> {
        let parts = match self.colour {
            png::ColorType::Grayscale => vec![red],
            png::ColorType::GrayscaleAlpha => vec![red, 255],
            png::ColorType::Rgb => vec![red, green, blue],
            _ => vec![red, green, blue, 255],
        };
        let sixteen = |part: u8| (u16::from(part) * 257).to_ne_bytes();
        if self.sixteen {
            parts.into_iter().flat_map(sixteen).collect()
        } else {
            parts
        }
    }

    /// What the new ground has at each side.
    fn new_ground(&self, kind: Kind, ground: &Sides<NewGround>) -> Sides<Vec<u8>> {
        match kind {
            Kind::Metalmap | Kind::Typemap | Kind::Vegmap | Kind::Shinemap => {
                self.sides().map(|pixels| most(pixels).to_vec())
            }
            Kind::Distribution | Kind::DetailNormals | Kind::Specular => {
                self.sides().map(|pixels| self.mean(pixels))
            }
            _ => ground.map(|new| self.solid(new.colour)),
        }
    }

    /// Writes the picture with the new ground round it, a row at a time, because two whole
    /// ground pictures may not fit in memory.
    fn write_grown(
        &self,
        file: &mut std::fs::File,
        path: &Path,
        kind: Kind,
        map: (u32, u32),
        change: &Change,
        cancel: &Cancel,
    ) -> Result<(), String> {
        let new = self.new_ground(kind, &change.ground);
        let unit = (self.width / (map.0 / UNIT), self.height / (map.1 / UNIT));
        let add = change.added();
        let (west, east) = (add.west * unit.0, add.east * unit.0);
        let (north, south) = (add.north * unit.1, add.south * unit.1);
        let size = (west + self.width + east, north + self.height + south);
        let old = west as usize * self.bytes..(west + self.width) as usize * self.bytes;
        let fill = |row: &mut [u8], pixel: &[u8]| {
            for out in row.chunks_exact_mut(self.bytes) {
                out.copy_from_slice(pixel);
            }
        };
        self.encode(path, file, size, cancel, |y, row| {
            fill(&mut row[..old.start], &new.west);
            fill(&mut row[old.end..], &new.east);
            if y < north {
                fill(&mut row[old.clone()], &new.north);
            } else if y >= north + self.height {
                fill(&mut row[old.clone()], &new.south);
            } else {
                let length = old.len();
                let from = (y - north) as usize * length;
                row[old.clone()].copy_from_slice(&self.pixels[from..from + length]);
            }
        })
    }

    /// Writes a picture of `size` in the format of this one, with the rows that `fill` puts
    /// this one's pixels in.
    fn encode(
        &self,
        path: &Path,
        file: &mut std::fs::File,
        size: (u32, u32),
        cancel: &Cancel,
        fill: impl Fn(u32, &mut [u8]),
    ) -> Result<(), String> {
        let depth = if self.sixteen {
            png::BitDepth::Sixteen
        } else {
            png::BitDepth::Eight
        };
        encode_png(path, file, size, self.colour, depth, |y, row| {
            cancel.check()?;
            fill(y, row);
            if self.sixteen {
                // PNG holds a 16-bit sample high byte first.
                for word in row.as_chunks_mut::<2>().0 {
                    *word = u16::from_ne_bytes(*word).to_be_bytes();
                }
            }
            Ok(())
        })
    }
}

/// A grey picture as one that can hold colours.
fn in_colour(picture: DynamicImage) -> DynamicImage {
    match picture.color() {
        ColorType::L8 => picture.into_rgb8().into(),
        ColorType::La8 => picture.into_rgba8().into(),
        ColorType::L16 => picture.into_rgb16().into(),
        _ => picture.into_rgba16().into(),
    }
}

fn without_alpha(picture: DynamicImage) -> DynamicImage {
    match picture.color() {
        ColorType::La8 => picture.into_luma8().into(),
        ColorType::Rgba8 => picture.into_rgb8().into(),
        ColorType::La16 => picture.into_luma16().into(),
        _ => picture.into_rgb16().into(),
    }
}

/// The pixel that there are most of, and the lowest of those that tie.
fn most<'a>(pixels: &[&'a [u8]]) -> &'a [u8] {
    let mut counts: HashMap<&[u8], usize> = HashMap::new();
    for pixel in pixels {
        *counts.entry(pixel).or_default() += 1;
    }
    counts
        .into_iter()
        .max_by_key(|&(pixel, count)| (count, std::cmp::Reverse(pixel)))
        .map(|(pixel, _)| pixel)
        .unwrap_or_default()
}

/// What stays where it is when the map gets another size, for the author to put right. All
/// are paths under the map's root.
#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Left {
    /// The author's own files of places, which the page can take into the project.
    pub places: Vec<String>,
    /// Lua of the map's that can hold places.
    pub scripts: Vec<String>,
    /// Whether the engine starts LuaGaia for the map, but for the list of placed features.
    pub runs_gaia: bool,
    /// Pictures over the whole map that only `mapinfo.lua` names.
    pub pictures: Vec<String>,
    /// Whether the map has ground detail of coilbox's, which is written again by hand.
    pub detail: bool,
    /// Whether the map was imported from Total Annihilation, whose ground has light painted
    /// in it.
    pub painted_light: bool,
}

/// The folders whose Lua runs in a match or gives places to what does.
const SCRIPT_FOLDERS: [&str; 4] = ["LuaGaia", "LuaRules", "LuaUI", "mapconfig"];

/// Finds [`Left`] for the map of the project in `folder` that compiles into `out_dir`.
pub fn left(out_dir: &Path, folder: &Path) -> Result<Left, String> {
    let root = archive_root(out_dir);
    let is_authors = |path: &Path| {
        Ok::<_, String>(placer::read_text(path)?.is_some_and(|text| !placer::is_ours(&text)))
    };
    let mut out = Left {
        painted_light: folder.join(ta_marks::FOLDER).is_dir(),
        runs_gaia: placer::runs_without_list(root)?,
        ..Left::default()
    };
    let mut known = HashSet::new();
    for rel in [
        metal_layout::LAYOUT_FILE,
        coilbox_startboxes::MAP_FILE,
        placer::SET,
        placer::CONFIG,
    ] {
        let path = placer::on_disk(root, rel);
        if is_authors(&path)? {
            out.places.push(rel.to_string());
            known.insert(path);
        }
    }
    for folder in SCRIPT_FOLDERS {
        let mut found = Vec::new();
        scripts(&placer::on_disk(root, folder), &mut found);
        for path in found {
            if !known.contains(&path) && is_authors(&path)? {
                let rel = path.strip_prefix(root).unwrap_or(&path);
                out.scripts.push(rel.to_string_lossy().replace('\\', "/"));
            }
        }
    }
    let dir = if out_dir.join("mapinfo.lua").is_file() {
        out_dir
    } else {
        root
    };
    (out.pictures, out.detail) = splat::whole_map_pictures(dir);
    Ok(out)
}

/// The Lua files in `folder` and below, by name. A link is not followed.
fn scripts(folder: &Path, out: &mut Vec<PathBuf>) {
    let entries = std::fs::read_dir(folder).into_iter().flatten().flatten();
    let mut paths: Vec<_> = entries
        .filter_map(|entry| Some((entry.path(), entry.file_type().ok()?)))
        .collect();
    paths.sort_by(|a, b| a.0.cmp(&b.0));
    for (path, kind) in paths {
        if kind.is_dir() {
            scripts(&path, out);
        } else if kind.is_file()
            && path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("lua"))
        {
            out.push(path);
        }
    }
}

/// Deletes the files in the project's `.ground/` that coilbox wrote and nothing names, and
/// answers those of `written` that are gone. `written` has the full path of every file that
/// was written on this computer, and no other is deleted, because the pictures of a project
/// that was copied here are named by nothing. `named` is every text in the settings that can
/// name one. What the project itself names is read here.
///
/// # Errors
///
/// Deletes nothing where it cannot be read what is named.
pub fn clean(folder: &Path, named: &[String], written: &[String]) -> Result<Vec<String>, String> {
    // A run has written files that no project names yet.
    let _guard = match WRITING.try_lock() {
        Ok(guard) => guard,
        Err(TryLockError::Poisoned(poisoned)) => poisoned.into_inner(),
        Err(TryLockError::WouldBlock) => return Ok(Vec::new()),
    };
    let ground = folder.join(FOLDER);
    if project_files::is_link(&ground) || !ground.is_dir() {
        return Ok(Vec::new());
    }
    coilbox_portable::refuse_read_only(folder)?;
    let could_not = |e: std::io::Error| format!("could not read {}: {e}", ground.display());
    let mut own = Vec::new();
    for entry in std::fs::read_dir(&ground).map_err(could_not)? {
        let entry = entry.map_err(could_not)?;
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        if is_own_name(&name) && entry.file_type().map_err(could_not)?.is_file() {
            own.push(name);
        }
    }
    if own.is_empty() {
        return Ok(own);
    }
    own.sort();

    let named = Named::read(folder, named)?;
    let written: HashMap<PathBuf, &String> = written
        .iter()
        .filter_map(|path| Some((std::fs::canonicalize(path).ok()?, path)))
        .collect();
    let mut removed = Vec::new();
    for name in own {
        let path = ground.join(&name);
        let real = std::fs::canonicalize(&path).map_err(could_not)?;
        let Some(&as_written) = written.get(&real) else {
            continue;
        };
        if named.has(&path) {
            continue;
        }
        project_files::remove(archive_root(folder), &path)?;
        removed.push(as_written.clone());
    }
    Ok(removed)
}

/// The files that a project names.
pub(crate) struct Named {
    paths: HashSet<PathBuf>,
    /// The file names of those that are not where their text says, in small letters.
    names: HashSet<String>,
}

impl Named {
    /// Those that `coilbox-map.json` in `folder` names, and any text in `named`.
    ///
    /// # Errors
    ///
    /// Says why the project cannot be read.
    pub fn read(folder: &Path, named: &[String]) -> Result<Self, String> {
        let mut texts: BTreeSet<String> = named.iter().cloned().collect();
        if let Some(text) = map_doc::read(folder)? {
            let doc = serde_json::from_str(&text)
                .map_err(|e| format!("could not read {}: {e}", map_doc::FILE_NAME))?;
            texts_in(&doc, &mut texts);
        }
        let (mut paths, mut names) = (HashSet::new(), HashSet::new());
        for text in &texts {
            let path = folder.join(text.trim());
            match std::fs::canonicalize(&path) {
                Ok(real) => {
                    paths.insert(real);
                }
                // It can be this file by a way that is not read here.
                Err(_) => {
                    let name = text.trim().rsplit(['/', '\\']).next().unwrap_or_default();
                    names.insert(name.to_lowercase());
                }
            }
        }
        Ok(Self { paths, names })
    }

    /// Whether the file at `path` can be one of them. One that cannot be looked at can.
    pub fn has(&self, path: &Path) -> bool {
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        self.names.contains(&name.to_lowercase())
            || std::fs::canonicalize(path).map_or(true, |real| self.paths.contains(&real))
    }
}

/// Every text in `value`, keys too.
pub(crate) fn texts_in(value: &Value, out: &mut BTreeSet<String>) {
    match value {
        Value::String(text) => {
            out.insert(text.clone());
        }
        Value::Array(list) => list.iter().for_each(|one| texts_in(one, out)),
        Value::Object(map) => {
            for (key, one) in map {
                out.insert(key.clone());
                texts_in(one, out);
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests;
