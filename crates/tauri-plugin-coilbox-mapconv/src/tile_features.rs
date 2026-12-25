//! The features that came with the terrain tiles of a project (issue #6649). Their
//! definitions, models and pictures are in the project's copies of the tile sets. Compile
//! writes those that the map uses in its folders, for the engine, and takes away those that
//! nothing uses any more.

use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::archive::archive_root;
use crate::custom_features::{
    definition, definitions, raw_definitions, used_by_others, Definition,
};
use crate::placer::on_disk;
use crate::project_files;
use crate::tile_defs::{
    self, Bundle, Defs, Found, MAX_MODEL_BYTES, MODELS, PICTURES, PICTURE_KINDS,
};
use crate::tile_look::{hash, is_as_written};
use crate::tile_set;

/// The first line of a definition written here. It is not the one of the Features tool's
/// form, which would offer to change what the next compile writes again.
const MARKER: &str = "-- Written by Coilbox for a terrain tile. The next Compile writes it again.";

/// The files that [`write`] made, beside the map's folders.
pub(crate) const RECORD_FILE: &str = "coilbox-tile-features.json";

const DEFINITIONS: &str = "features";

/// The features on a map.
#[derive(Debug, Clone, Deserialize)]
pub struct Placed {
    /// The project's folder, which has the copies of the tile sets.
    pub folder: PathBuf,
    /// The name of each, once.
    pub names: Vec<String>,
}

/// The hash of what was written, by path in the map's folder. The paths can come from
/// someone else, so only those that [`is_ours`] knows are used.
#[derive(Debug, Default, Deserialize, Serialize)]
struct Record {
    files: BTreeMap<String, String>,
}

/// Whether [`write`] can have written a file at `path`.
fn is_ours(path: &str) -> bool {
    let Some((folder, name)) = path.split_once('/') else {
        return false;
    };
    let Some((stem, kind)) = name.rsplit_once('.') else {
        return false;
    };
    let kinds: &[&str] = match folder {
        DEFINITIONS => &["lua"],
        MODELS => &["s3o"],
        PICTURES => &PICTURE_KINDS,
        _ => return false,
    };
    let letter = |c: char| c.is_ascii_alphanumeric() || c == '_';
    kinds.contains(&kind) && stem.chars().all(letter) && tile_defs::has_hash(stem)
}

/// The definitions in each of the project's copies of a set, by its id: all of them as they
/// are there, and then those that `wanted` takes and what they turn into.
///
/// A project can come from a stranger. One whose name is not made from its content is left
/// out, or it could take the place of a feature of the game's. So is one whose model does not
/// fit in what the models of all the sets may take.
fn in_sets(
    project: &Path,
    wanted: impl Fn(&str) -> bool,
) -> Result<Vec<(String, Defs, Bundle)>, String> {
    let mut out = Vec::new();
    let mut left = MAX_MODEL_BYTES;
    for (id, set) in tile_set::list_own(project)? {
        // The Tiles tool says what is wrong with one that cannot be read.
        let Ok(own) = set else { continue };
        let defs = tile_defs::of_set(&own.set.feature_defs, &own.folder);
        let names = defs.keys().map(String::as_str).filter(|name| wanted(name));
        let before = left;
        let first = tile_defs::take_within(&defs, names, &mut left);
        let bundle = if first.names.iter().all(|(name, new)| name == new) {
            first
        } else {
            let kept = first.names.iter().filter(|(name, new)| name == new);
            // Not what one that is left out turns into.
            let kept = kept.map(|(name, _)| name.as_str());
            left = before;
            tile_defs::take_within(&defs, kept.filter(|name| wanted(name)), &mut left)
        };
        out.push((id, defs, bundle));
    }
    Ok(out)
}

/// Every feature that only the map in `project` has: its own, and those of its tiles.
pub(crate) fn defined(project: &Path) -> Defs {
    let mut out = Defs::new();
    // What is wrong with the folder of the tiles is said when they are read.
    for (_, defs, bundle) in in_sets(project, |_| true).unwrap_or_default() {
        // With the names that their files have there. Under the new ones a stranger's
        // project can have other files.
        let kept = defs.into_iter();
        out.extend(kept.filter(|(name, _)| bundle.names.get(name) == Some(name)));
    }
    let root = archive_root(project);
    for (name, raw) in raw_definitions(root).0 {
        let (keys, root) = (raw.keys, root.to_path_buf());
        out.insert(name, Found { keys, root });
    }
    out
}

/// The definitions that came with the tiles of a project.
#[derive(Default)]
pub(crate) struct Shown {
    pub features: Vec<Definition>,
    /// Their models and pictures as [`tile_defs::take`] read them, by their paths in a map.
    pub files: BTreeMap<String, Vec<u8>>,
}

/// The definitions that came with the tiles of `project`, for the Features tool and the 3D
/// view.
pub(crate) fn shown(project: &Path) -> Result<Shown, String> {
    let mut out = BTreeMap::new();
    let mut files = BTreeMap::new();
    for (id, _, bundle) in in_sets(project, |_| true)? {
        let file = format!("{}/{id}/{}", tile_set::PROJECT_FOLDER, tile_set::SET_FILE);
        for (name, def) in bundle.defs {
            let def = definition(&name, &Value::Object(def.keys), false, &file);
            out.entry(name).or_insert(def);
        }
        files.extend(bundle.files);
    }
    Ok(Shown {
        features: out.into_values().collect(),
        files,
    })
}

/// Writes what `placed` needs of the tiles' own features under the map's `root`, and removes
/// what an earlier compile wrote and nothing needs now. A file of the author's is left as it
/// is, and a definition of theirs takes the place of a tile's. What theirs turn into is
/// needed too.
pub fn write(root: &Path, placed: Option<&Placed>) -> Result<(), String> {
    let record_path = root.join(RECORD_FILE);
    let last: Record = std::fs::read(&record_path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    let has_tiles = placed.is_some_and(|placed| {
        let tiles = placed.folder.join(tile_set::PROJECT_FOLDER);
        tiles.symlink_metadata().is_ok()
    });
    if !has_tiles && last.files.is_empty() {
        return Ok(());
    }

    let (all, _) = definitions(root);
    let written = |file: &str| {
        let was = last.files.get(&file.to_lowercase());
        was.is_some_and(|was| is_as_written(&root.join(file), was))
    };
    let authors: Vec<&Definition> = all.iter().filter(|def| !written(&def.file)).collect();
    let used = used_by_others(root, &authors);

    let dead = authors.iter().map(|def| &def.keys.dead);
    let dead = dead.filter(|name| !name.is_empty());
    let names = placed.into_iter().flat_map(|placed| &placed.names);
    let names: HashSet<String> = names.chain(dead).map(|name| name.to_lowercase()).collect();
    let sets = match placed {
        Some(placed) if !names.is_empty() => in_sets(&placed.folder, |name| names.contains(name))?,
        _ => Vec::new(),
    };
    if sets.iter().all(|(.., bundle)| bundle.defs.is_empty()) && last.files.is_empty() {
        return Ok(());
    }
    coilbox_portable::refuse_read_only(root)?;

    let mut wanted: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    for (.., bundle) in sets {
        for (name, def) in bundle.defs {
            if authors.iter().any(|own| own.name == name) {
                continue;
            }
            let lua = definition_lua(&name, def.keys).into_bytes();
            let files = def.files.into_iter().map(|path| {
                let bytes = bundle.files[&path].clone();
                (path, bytes)
            });
            for (path, bytes) in files.chain([(format!("{DEFINITIONS}/{name}.lua"), lua)]) {
                if wanted.get(&path).is_some_and(|other| *other != bytes) {
                    return Err(format!(
                        "Two of the map's tile sets have a different {path}. Delete the tiles of one of them."
                    ));
                }
                wanted.insert(path, bytes);
            }
        }
    }

    let mut files = BTreeMap::new();
    let mut old = Vec::new();
    for (path, was) in &last.files {
        if wanted.contains_key(path) || !is_ours(path) {
            continue;
        }
        let name = path.rsplit('/').next().unwrap_or_default();
        if !path.starts_with(DEFINITIONS) && used.contains(name) {
            // A definition that the author changed still needs it.
            files.insert(path.clone(), was.clone());
        } else if is_as_written(&on_disk(root, path), was) {
            old.push(path);
        }
    }
    let mut new = Vec::new();
    for (path, bytes) in wanted {
        let target = on_disk(root, &path);
        let was = last.files.get(&path);
        // A link is replaced, because it can lead anywhere.
        let missing = target.symlink_metadata().is_err() || project_files::is_link(&target);
        if missing || was.is_some_and(|was| is_as_written(&target, was)) {
            let now = hash(&bytes);
            if missing || was != Some(&now) {
                new.push((target, bytes));
            }
            files.insert(path, now);
        } else if let Some(was) = was {
            files.insert(path, was.clone());
        }
    }

    for path in &old {
        project_files::remove(root, &on_disk(root, path))?;
    }
    // Before the files, so that a compile that fails here leaves none that is not in it.
    if !files.is_empty() {
        let json = serde_json::to_vec(&Record { files }).map_err(|e| e.to_string())?;
        project_files::write(root, &record_path, json)?;
    } else if record_path.symlink_metadata().is_ok() {
        project_files::remove(root, &record_path)?;
    }
    for (target, bytes) in new {
        project_files::write(root, &target, bytes)?;
    }
    if !old.is_empty() {
        for folder in [DEFINITIONS, MODELS, PICTURES] {
            project_files::remove_empty_folder(root, &on_disk(root, folder));
        }
    }
    Ok(())
}

fn definition_lua(name: &str, keys: Map<String, Value>) -> String {
    let file = Map::from_iter([(name.to_string(), Value::Object(keys))]);
    let table = tile_defs::lua(&Value::Object(file), 0);
    format!("{MARKER}\nreturn {table}\n")
}

#[cfg(test)]
mod tests;
