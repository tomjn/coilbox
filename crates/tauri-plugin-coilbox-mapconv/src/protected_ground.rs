//! Ground that keeps its height in a match (issue #7524).
//!
//! The type map of a `.smf` has a number for each 16 elmos, and a row in `mapinfo.lua` says what
//! that kind of ground is. Protected ground gets rows of its own, each with the speeds and tracks
//! of the ground that was there and with [`MARK`] as its hardness, by which the engine divides
//! the depth of a crater. A gadget in the map's `LuaRules/` does the rest. Nothing else in the map
//! says where the protected ground is, because the gadget goes by the hardness too.
//!
//! [`RECORD_FILE`] says which rows are coilbox's, and what each stands for. `mapinfo.lua` can be
//! written after the map is compiled, so it is read then as well.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::archive::archive_root;
use crate::luapatch::Key;
use crate::mapinfo_read::terrain_rows;
use crate::mapinfo_write::{patch, row_edits, Edit, TerrainTypeForm};
use crate::placer::{self, Placement};
use crate::strokes::{self, Squares, PAINT_SIDE};
use crate::{project_files, smf};

/// The hardness of protected ground. A 32-bit float holds it exactly.
const MARK: f64 = 1_000_000_000.0;

/// Which terrain types are coilbox's own, beside the `.smf`.
pub(crate) const RECORD_FILE: &str = "coilbox-protected-ground.json";

/// The name of the type that no unit can enter. The gadget for doors looks for it, and puts it
/// under a door while its ground is up: a bot of some games walks over the foot of a barrier.
const BARRIER: &str = "Coilbox barrier";

const GADGET: &str = "LuaRules/Gadgets/coilbox_protected_ground.lua";
const GADGET_LUA: &str =
    include_str!("../../../lua/protected-ground/luarules/gadgets/coilbox_protected_ground.lua");

/// Types that are never taken. A map without a type map is all 0. Zero-K makes 137 impassable, and
/// Metal Factions leaves a square of every map at 255. `mapcompile` reads grey 91, 182 and 203 of
/// a picture as one less, so those would be other types after a decompile.
const NOT_FREE: [u8; 6] = [0, 91, 137, 182, 203, 255];

/// The squares of 16 elmos along a side of a square of strokes, and the amounts along a side of
/// one of them.
const CELLS: usize = strokes::ELMOS / 16;
const CELL: usize = PAINT_SIDE / CELLS;

/// The ground that the author painted as protected, as the page sends it: the project's folder,
/// and the name of the file of each square.
#[derive(Debug, Clone, Default, Deserialize)]
pub(crate) struct Painted {
    folder: PathBuf,
    squares: Squares,
}

impl Painted {
    /// Reads the squares.
    ///
    /// # Errors
    ///
    /// Names one that cannot be read.
    pub(crate) fn read(&self) -> Result<PaintedCells, String> {
        let of = strokes::Kind::Protected;
        of.check(&self.squares)?;
        let mut cells = BTreeMap::new();
        for (key, name) in &self.squares {
            let bytes = strokes::read_bytes(&self.folder, of, name)
                .map_err(|e| format!("{}: {e}", of.square(key)))?;
            let mut own = vec![false; CELLS * CELLS];
            for (at, &amount) in bytes.iter().enumerate() {
                let (x, z) = (at % PAINT_SIDE / CELL, at / PAINT_SIDE / CELL);
                own[z * CELLS + x] |= amount >= 128;
            }
            cells.insert(strokes::place(key)?, own);
        }
        Ok(PaintedCells(cells))
    }
}

/// Which squares of 16 elmos are painted, by the column and row of a square of strokes.
#[derive(Debug, Default)]
pub(crate) struct PaintedCells(BTreeMap<(usize, usize), Vec<bool>>);

impl PaintedCells {
    /// Whether the square of 16 elmos in this column and row of the map is painted, which takes
    /// one amount of half or more in it.
    pub(crate) fn has(&self, x: usize, z: usize) -> bool {
        let own = self.0.get(&(x / CELLS, z / CELLS));
        own.is_some_and(|own| own[z % CELLS * CELLS + x % CELLS])
    }
}

/// The type that each one of coilbox's own stands for, and the one named [`BARRIER`].
#[derive(Debug, Default, PartialEq, Deserialize, Serialize)]
pub(crate) struct Record {
    types: BTreeMap<u8, u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    barrier: Option<u8>,
}

impl Record {
    fn is_empty(&self) -> bool {
        self.types.is_empty() && self.barrier.is_none()
    }

    /// Whether one of the types is coilbox's own.
    fn has(&self, index: u8) -> bool {
        self.types.contains_key(&index) || self.barrier == Some(index)
    }

    /// The one in `dir`, and an empty one where none can be read.
    pub(crate) fn read(dir: &Path) -> Self {
        let bytes = std::fs::read(dir.join(RECORD_FILE)).ok();
        let record = bytes.and_then(|bytes| serde_json::from_slice(&bytes).ok());
        record.unwrap_or_default()
    }

    fn write(&self, dir: &Path) -> Result<(), String> {
        let path = dir.join(RECORD_FILE);
        let root = archive_root(dir);
        if !self.is_empty() {
            let json = serde_json::to_vec(self).map_err(|e| e.to_string())?;
            return project_files::write(root, &path, json);
        }
        match path.symlink_metadata() {
            Ok(_) => project_files::remove(root, &path),
            Err(_) => Ok(()),
        }
    }

    /// Whether coilbox wrote this row of `mapinfo.lua`.
    pub(crate) fn wrote(&self, row: &TerrainTypeForm) -> bool {
        self.has(row.index) && row.hardness == Some(MARK)
    }

    /// `src`, a `mapinfo.lua` with `rows`, with the rows of this and without the other rows of
    /// `before`.
    fn put_in(
        &self,
        src: &str,
        rows: &[TerrainTypeForm],
        before: &Record,
    ) -> Result<String, String> {
        let find = |index: u8| rows.iter().find(|row| row.index == index);
        let remove = |index: u8| {
            let table = Key::Name("terrainTypes".into());
            let path = vec![table, Key::Index(index.into())];
            Edit::Remove { path }
        };
        let old = rows.iter().filter(|row| before.wrote(row));
        let old = old.filter(|row| !self.has(row.index));
        let mut edits: Vec<Edit> = old.map(|row| remove(row.index)).collect();
        let own = self.types.iter().map(|(&index, &base)| TerrainTypeForm {
            index,
            hardness: Some(MARK),
            ..find(base).cloned().unwrap_or_default()
        });
        let barrier = self.barrier.map(|index| TerrainTypeForm {
            index,
            name: Some(BARRIER.into()),
            hardness: Some(MARK),
            receive_tracks: None,
            tank: Some(0.0),
            kbot: Some(0.0),
            hover: Some(0.0),
            ship: Some(0.0),
        });
        for wanted in own.chain(barrier) {
            let index = wanted.index;
            let has = find(index);
            if has == Some(&wanted) {
                continue;
            }
            edits.extend(has.map(|_| remove(index)));
            edits.extend(row_edits(&wanted));
        }
        patch(src, &edits)
    }
}

/// `src`, the next `mapinfo.lua` of the map compiled in `dir`, with the rows that its type map
/// needs. Its text came from a file in `root`, which can be another folder.
pub(crate) fn named(root: &Path, dir: &Path, src: String) -> Result<String, String> {
    let (before, now) = (Record::read(root), Record::read(dir));
    if before.is_empty() && now.is_empty() {
        return Ok(src);
    }
    // A file with an error in it gets the hardness at least.
    let rows = terrain_rows(root, &src).unwrap_or_default();
    now.put_in(&src, &rows, &before)
        .map_err(|e| format!("The terrain types of protected ground could not be written: {e}"))
}

/// The type for each one in `bases`, and one for a barrier if the map `has_doors`, `taken` does not have. One of `before` is used
/// again, so that `mapinfo.lua` stays as it is.
fn numbers(
    bases: &BTreeSet<u8>,
    mut taken: BTreeSet<u8>,
    has_doors: bool,
    before: &Record,
) -> Result<Record, String> {
    taken.extend(NOT_FREE);
    let mut record = Record::default();
    let mut take = |kept: Option<u8>| {
        let kept = kept.filter(|own| !taken.contains(own));
        let own = kept.or_else(|| (0..=255).rev().find(|own| !taken.contains(own)));
        let own = own.ok_or("The map uses so many terrain types that none is left for it.")?;
        taken.insert(own);
        Ok::<_, String>(own)
    };
    for &base in bases {
        let kept = before.types.iter().find(|(_, &of)| of == base);
        record.types.insert(take(kept.map(|(&own, _)| own))?, base);
    }
    if has_doors {
        record.barrier = Some(take(before.barrier)?);
    }
    Ok(record)
}

/// Protects the ground of the map that was just compiled as `<dir>/<name>.smf` where
/// `is_protected` says so, by the column and row of a square of 16 elmos. Where that is nowhere,
/// what an earlier compile did for it is taken away. A map that `has_doors` gets the type for a
/// barrier too.
///
/// Answers what the author should know, which is that a file of theirs is in the way.
///
/// # Errors
///
/// Says why the ground is not protected.
pub(crate) fn write(
    dir: &Path,
    name: &str,
    is_protected: impl Fn(usize, usize) -> bool,
    has_doors: bool,
) -> Result<Option<String>, String> {
    let done = mark(dir, name, is_protected, has_doors, &Record::read(dir));
    if done.is_err() {
        // The type map is as `mapcompile` made it, so no row stands for anything.
        Record::default().write(dir)?;
    }
    let root = archive_root(dir);
    let mut placement = Placement::default();
    if done? {
        placer::write_ours(root, GADGET, GADGET_LUA, &mut placement)?;
        return Ok(placer::is_theirs(root, GADGET)?.then(|| placer::left_alone(GADGET)));
    }
    placer::remove_ours(root, GADGET, &mut placement)?;
    if !placement.removed.is_empty() {
        for folder in ["LuaRules/Gadgets", "LuaRules"] {
            project_files::remove_empty_folder(root, &placer::on_disk(root, folder));
        }
    }
    Ok(None)
}

/// Does the type map, `mapinfo.lua` where there is one, and the record. Answers whether any
/// ground is protected.
fn mark(
    dir: &Path,
    name: &str,
    is_protected: impl Fn(usize, usize) -> bool,
    has_doors: bool,
    before: &Record,
) -> Result<bool, String> {
    let path = dir.join(format!("{name}.smf"));
    let (width, _, mut types) = smf::read_smf_types(&path)?;
    let width = (width as usize).max(1);
    let mut squares: Vec<usize> = (0..types.len()).collect();
    squares.retain(|at| is_protected(at % width, at / width));
    if squares.is_empty() && before.is_empty() {
        return Ok(false);
    }

    let mapinfo = dir.join("mapinfo.lua");
    let root = archive_root(dir);
    project_files::refuse_way_out(root, &mapinfo)?;
    let src = placer::read_text(&mapinfo)?;
    let rows = match &src {
        Some(src) => terrain_rows(dir, src).map_err(|e| format!("mapinfo.lua: {e}"))?,
        None => Vec::new(),
    };
    let own: Vec<_> = rows.iter().filter(|row| !before.wrote(row)).collect();
    let is_hard = |base: &u8| {
        let row = own.iter().find(|row| row.index == *base);
        let hardness = row.and_then(|row| row.hardness);
        hardness.is_some_and(|hardness| hardness >= MARK)
    };
    let mut bases: BTreeSet<u8> = squares.iter().map(|&at| types[at]).collect();
    bases.retain(|base| !is_hard(base));
    let taken = types.iter().copied().chain(own.iter().map(|row| row.index));
    let record = numbers(&bases, taken.collect(), has_doors, before)?;

    if let Some(src) = src {
        let after = record.put_in(&src, &rows, before)?;
        if after != src {
            project_files::write(root, &mapinfo, &after)?;
        }
    }
    if !record.types.is_empty() {
        let in_place: BTreeMap<u8, u8> = record.types.iter().map(|(&own, &of)| (of, own)).collect();
        for &at in &squares {
            types[at] = in_place.get(&types[at]).copied().unwrap_or(types[at]);
        }
        smf::write_smf_types(&path, &types)?;
    }
    record.write(dir)?;
    Ok(!squares.is_empty())
}

#[cfg(test)]
mod tests;
