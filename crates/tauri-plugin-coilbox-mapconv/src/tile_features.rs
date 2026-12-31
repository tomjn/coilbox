//! The features that came with the terrain tiles of a project (issue #6649), and the pieces of
//! indoor maps (issue #7495). The definitions, models and pictures of the first are in the
//! project's copies of the tile sets, and those of the pieces ship with coilbox. Compile writes
//! those that the map uses in its folders, for the engine, and takes away those that nothing
//! uses any more.

use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::archive::archive_root;
use crate::custom_features::{
    definition, definitions, raw_definitions, used_by_others, Definition, CHOICE,
};
use crate::indoor_pieces::{self, Shipped};
use crate::placer::{self, on_disk, quoted, Placement};
use crate::project_files;
use crate::room_ground::Style;
use crate::ta_keys::{self, by_game};
use crate::ta_models;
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

/// A file of coilbox's own that some features need beside their definition. A set never holds
/// one.
struct Helper {
    path: &'static str,
    /// It starts with [`placer::MARKER`].
    text: &'static str,
    /// Whether this feature needs it.
    serves: fn(&Definition) -> bool,
}

static HELPERS: [Helper; 5] = [
    Helper {
        path: CHOICE,
        text: ta_models::CHOICE_LUA,
        serves: |def| by_game(def).is_some(),
    },
    Helper {
        path: ta_models::SCENERY,
        text: ta_models::SCENERY_LUA,
        serves: ta_keys::has_scenery,
    },
    Helper {
        path: ta_models::GROUND,
        text: ta_models::GROUND_LUA,
        serves: |def| def.keys.custom.contains_key(ta_keys::GROUND),
    },
    Helper {
        path: ta_models::FLOATING,
        text: ta_models::FLOATING_LUA,
        // The gadget knows them by their names.
        serves: |def| def.keys.floating && def.name.starts_with(ta_models::PREFIX),
    },
    Helper {
        path: indoor_pieces::KEEPER,
        text: indoor_pieces::KEEPER_LUA,
        serves: |def| def.keys.custom.contains_key(indoor_pieces::KEPT),
    },
];

/// Whether the engine runs the file at `path` of the map's.
fn is_gadget(path: &str) -> bool {
    path.starts_with("LuaGaia/")
}

/// The features on a map.
#[derive(Debug, Clone, Deserialize)]
pub struct Placed {
    /// The project's folder, which has the copies of the tile sets.
    pub folder: PathBuf,
    /// The name of each, once.
    pub names: Vec<String>,
    /// The look of the indoor pieces among them.
    #[serde(default)]
    pub style: Style,
}

/// The hash of what was written, by path in the map's folder. The paths can come from
/// someone else, so only those that [`is_ours`] knows are used.
#[derive(Debug, Default, Deserialize, Serialize)]
struct Record {
    files: BTreeMap<String, String>,
}

/// Whether [`write`] can have written a file at `path`.
fn is_ours(path: &str) -> bool {
    let Some((folder, name)) = path.rsplit_once('/') else {
        return false;
    };
    let Some((stem, kind)) = name.rsplit_once('.') else {
        return false;
    };
    let kinds: &[&str] = match folder {
        DEFINITIONS => &["lua"],
        PICTURES => &PICTURE_KINDS,
        _ if model_folders().any(|one| one == folder) => &["s3o"],
        _ => return false,
    };
    let letter = |c: char| c.is_ascii_alphanumeric() || c == '_';
    let is_piece = stem.starts_with(indoor_pieces::PREFIX);
    kinds.contains(&kind) && stem.chars().all(letter) && (is_piece || tile_defs::has_hash(stem))
}

/// The folders in the map that models are written to, the one with the others in it last.
fn model_folders() -> impl Iterator<Item = String> {
    let folders = ta_keys::FOLDERS.iter().rev();
    folders.map(|one| format!("{MODELS}/{one}").trim_end_matches('/').to_string())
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

/// Every feature that only the map in `project` has: its own, and those of its tiles. An indoor
/// piece is not one of them, because coilbox has it for every map.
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
        let is_shipped = name.starts_with(indoor_pieces::PREFIX)
            && std::fs::read_to_string(root.join(&raw.file))
                .is_ok_and(|text| text.starts_with(indoor_pieces::MARKER));
        if is_shipped {
            continue;
        }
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

/// Writes what `placed` needs of the tiles' own features and of the `pieces` under the map's
/// `root`, and removes what an earlier compile wrote and nothing needs now. A file of the author's is left as it
/// is, and a definition of theirs takes the place of a tile's or a piece's. What theirs turn into
/// is needed too.
pub fn write(root: &Path, placed: Option<&Placed>, pieces: &Shipped) -> Result<(), String> {
    let record_path = root.join(RECORD_FILE);
    let last: Record = std::fs::read(&record_path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    let has_tiles = placed.is_some_and(|placed| {
        let tiles = placed.folder.join(tile_set::PROJECT_FOLDER);
        tiles.symlink_metadata().is_ok()
    });
    let is_piece = |name: &str| name.to_lowercase().starts_with(indoor_pieces::PREFIX);
    let has_pieces = placed.is_some_and(|placed| placed.names.iter().any(|name| is_piece(name)));
    if !has_tiles && !has_pieces && last.files.is_empty() {
        return Ok(());
    }

    let (all, _) = definitions(root);
    let written = |file: &str| {
        let was = last.files.get(&file.to_lowercase());
        was.is_some_and(|was| is_as_written(&root.join(file), was))
    };
    let authors: Vec<&Definition> = all.iter().filter(|def| !written(&def.file)).collect();
    let used = used_by_others(root, &authors);

    let next = authors.iter().flat_map(|def| {
        let more = ta_keys::TURNS_INTO.map(|key| def.keys.custom.get(key));
        more.into_iter().flatten().chain([&def.keys.dead])
    });
    let next = next.filter(|name| !name.is_empty());
    let names = placed.into_iter().flat_map(|placed| &placed.names);
    let names: HashSet<String> = names.chain(next).map(|name| name.to_lowercase()).collect();
    let mut bundles: Vec<(&str, Bundle)> = match placed {
        Some(placed) if !names.is_empty() => in_sets(&placed.folder, |name| names.contains(name))?
            .into_iter()
            .map(|(.., bundle)| (MARKER, bundle))
            .collect(),
        _ => Vec::new(),
    };
    if names.iter().any(|name| is_piece(name)) {
        let is_authors = |name: &str| authors.iter().any(|own| own.name == name);
        let bundle = pieces.bundle(|name| names.contains(name) && !is_authors(name))?;
        bundles.push((indoor_pieces::MARKER, bundle));
    }
    if bundles.iter().all(|(_, bundle)| bundle.defs.is_empty()) && last.files.is_empty() {
        return Ok(());
    }
    coilbox_portable::refuse_read_only(root)?;

    let mut wanted: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    let mut placed_defs = Vec::new();
    for (marker, bundle) in bundles {
        let mut made = BTreeMap::new();
        let mut needed = HashSet::new();
        for (name, def) in bundle.defs {
            if authors.iter().any(|own| own.name == name) {
                continue;
            }
            let seen = definition(&name, &Value::Object(def.keys.clone()), false, "");
            let lua = definition_lua(marker, &name, def.keys, by_game(&seen)).into_bytes();
            placed_defs.push(seen);
            needed.extend(def.files);
            made.insert(format!("{DEFINITIONS}/{name}.lua"), lua);
        }
        let files = bundle.files.into_iter();
        made.extend(files.filter(|(path, _)| needed.contains(path)));
        for (path, bytes) in made {
            if wanted.get(&path).is_some_and(|other| *other != bytes) {
                return Err(format!(
                    "Two of the map's tile sets have a different {path}. Delete the tiles of one of them."
                ));
            }
            wanted.insert(path, bytes);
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

    let serves = |helper: &Helper, defs: &[Definition]| defs.iter().any(helper.serves);
    let mut helpers = Vec::new();
    let mut old_helpers = Vec::new();
    for helper in &HELPERS {
        let was = last.files.get(helper.path);
        if serves(helper, &placed_defs) {
            helpers.push(helper);
            // One that was there before, as an import's is, does not go with the tile.
            let missing = on_disk(root, helper.path).symlink_metadata().is_err();
            if missing || was.is_some() {
                files.insert(helper.path.to_string(), hash(helper.text.as_bytes()));
            }
        } else if let Some(was) = was {
            if authors.iter().any(|def| (helper.serves)(def)) {
                files.insert(helper.path.to_string(), was.clone());
            } else {
                old_helpers.push(helper);
            }
        }
    }

    for path in &old {
        project_files::remove(root, &on_disk(root, path))?;
    }
    let mut placement = Placement::default();
    for helper in &old_helpers {
        placer::remove_ours(root, helper.path, &mut placement)?;
    }
    if placement.removed.iter().any(|path| is_gadget(path)) {
        placer::clear_handlers(root, &mut placement)?;
    }
    // Before the files, so that a compile that fails here leaves none that is not in it.
    if !files.is_empty() {
        let json = serde_json::to_vec(&Record { files }).map_err(|e| e.to_string())?;
        project_files::write(root, &record_path, json)?;
    } else if record_path.symlink_metadata().is_ok() {
        project_files::remove(root, &record_path)?;
    }
    for helper in &helpers {
        placer::write_ours(root, helper.path, helper.text, &mut placement)?;
    }
    if helpers.iter().any(|helper| is_gadget(helper.path)) {
        placer::write_handlers(root)?;
    }
    for (target, bytes) in new {
        project_files::write(root, &target, bytes)?;
    }
    if !old.is_empty() || !old_helpers.is_empty() {
        let folders = [
            DEFINITIONS,
            PICTURES,
            "mapconfig",
            "LuaGaia/Gadgets",
            "LuaGaia",
        ];
        for folder in model_folders().chain(folders.map(String::from)) {
            project_files::remove_empty_folder(root, &on_disk(root, &folder));
        }
    }
    Ok(())
}

/// The file of the definition called `name`, which starts with `marker`. The map chooses the folder of its model when it
/// has one `by_game`, as in what an import writes.
fn definition_lua(
    marker: &str,
    name: &str,
    keys: Map<String, Value>,
    by_game: Option<&str>,
) -> String {
    let file = Map::from_iter([(name.to_string(), Value::Object(keys))]);
    let table = tile_defs::lua(&Value::Object(file), 0);
    let Some(kind) = by_game else {
        return format!("{marker}\nreturn {table}\n");
    };
    let (name, choice) = (quoted(name), quoted(CHOICE));
    format!(
        "{marker}\n\
         local defs = {table}\n\
         local def = defs[{name}]\n\
         local choice = VFS.Include({choice})\n\
         def.object = choice.{kind} .. def.object\n\
         def.customparams.cuspbr = choice.cuspbr\n\
         return defs\n"
    )
}

#[cfg(test)]
mod tests;
