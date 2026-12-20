//! Hand-made map folders: listing them, and importing one from a zip file.
//!
//! A map folder is any directory holding a `map.json`. The frontend owns the
//! manifest format (see `src/conquest/handmade/`), so this module reads only
//! the manifest's `id`, which names the folder an imported map is stored in.
//!
//! A zip comes from a stranger. It is unpacked into a staging folder inside the
//! data folder and only renamed into place once the frontend has read it, so a
//! refused or unreadable zip leaves nothing behind and never damages a map that
//! is already installed.

use coilbox_portable::valid_id;
use coilbox_unzip::{unpack, Limits, Package};
use serde::Serialize;
use std::path::{Path, PathBuf};

/// The manifest's file name. Mirrors `MANIFEST_FILE` in the frontend reader.
pub const MANIFEST_FILE: &str = "map.json";

/// File types a map folder can use. Anything else in a zip is skipped, so a
/// stranger's archive cannot put a script or a web page in the data folder.
const ALLOWED_EXTENSIONS: &[&str] = &["json", "png", "jpg", "jpeg", "webp", "gltf", "glb", "bin"];

const PACKAGE: Package = Package {
    noun: "map",
    manifest: MANIFEST_FILE,
    extensions: ALLOWED_EXTENSIONS,
};

/// One map folder: its manifest text and the files beside it. The frontend
/// parses the manifest and builds the file URLs.
#[derive(Serialize, Debug)]
pub struct MapItem {
    /// The directory name. For an imported map this is the manifest's id.
    pub folder: String,
    pub source: &'static str, // "imported" | "bundled"
    pub manifest: String,
    /// Paths of the folder's files relative to it, with `/` separators.
    pub files: Vec<String>,
}

/// A zip unpacked into staging, waiting for the frontend to read it.
#[derive(Serialize, Debug)]
pub struct Staged {
    pub token: String,
    pub id: String,
    pub manifest: String,
    pub files: Vec<String>,
    /// How many entries were left out: hidden files and unknown file types.
    pub skipped: usize,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Commit {
    Imported,
    /// A map with this id is installed and `replace` was not set.
    Exists,
}

/// The `id` of a manifest, when it has one that is safe to use as a folder
/// name. The frontend reader applies the same character rule.
pub fn manifest_id(text: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(text).ok()?;
    let id = value.get("id")?.as_str()?;
    valid_id(id).then(|| id.to_string())
}

/// Every file under `dir` as a `/` separated relative path, sorted. Symlinks
/// are left out, so a listed file is always inside the folder.
fn list_files(dir: &Path) -> Vec<String> {
    fn walk(dir: &Path, prefix: &str, out: &mut Vec<String>) {
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            let Some(name) = entry.file_name().to_str().map(str::to_string) else {
                continue;
            };
            let rel = format!("{prefix}{name}");
            if kind.is_file() {
                out.push(rel);
            } else if kind.is_dir() {
                walk(&entry.path(), &format!("{rel}/"), out);
            }
        }
    }
    let mut out = Vec::new();
    walk(dir, "", &mut out);
    out.sort();
    out
}

/// Append every map folder directly under `dir` to `items`. A missing
/// directory, or a folder whose manifest cannot be read as text, is skipped.
pub fn list_maps(dir: &Path, source: &'static str, items: &mut Vec<MapItem>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let mut found: Vec<MapItem> = entries
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|e| {
            let folder = e.file_name().to_str()?.to_string();
            let manifest = std::fs::read_to_string(e.path().join(MANIFEST_FILE)).ok()?;
            Some(MapItem {
                folder,
                source,
                manifest,
                files: list_files(&e.path()),
            })
        })
        .collect();
    found.sort_by(|a, b| a.folder.cmp(&b.folder));
    items.append(&mut found);
}

/// True when a map folder under `dir` declares `id`.
fn dir_has_id(dir: &Path, id: &str) -> bool {
    let mut items = Vec::new();
    list_maps(dir, "", &mut items);
    items
        .iter()
        .any(|m| manifest_id(&m.manifest).as_deref() == Some(id))
}

/// A name no other import has used: the clock, the process id and a count, as
/// the clock can read the same for two calls in a row. It passes `valid_id`,
/// which the asset protocol requires of it.
fn new_token() -> String {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let count = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    format!("{nanos:x}-{:x}-{count:x}", std::process::id())
}

/// Unpack a zip into a fresh folder under `staging_root` and check it holds a
/// manifest with a usable id. Anything left in staging by an earlier import is
/// cleared first. On an error nothing is left behind.
pub fn stage(zip_path: &Path, staging_root: &Path, limits: Limits) -> Result<Staged, String> {
    if staging_root.exists() {
        std::fs::remove_dir_all(staging_root)
            .map_err(|e| format!("Could not clear the import folder: {e}"))?;
    }
    let token = new_token();
    let dest = staging_root.join(&token);
    std::fs::create_dir_all(&dest)
        .map_err(|e| format!("Could not create the import folder: {e}"))?;

    let staged = unpack(zip_path, &dest, &PACKAGE, limits).and_then(|skipped| {
        let manifest = std::fs::read_to_string(dest.join(MANIFEST_FILE))
            .map_err(|e| format!("Could not read {MANIFEST_FILE} from the zip: {e}"))?;
        // A manifest that is not JSON is the reader's to explain, so only a
        // readable one with a bad id is refused here.
        let id = match serde_json::from_str::<serde_json::Value>(&manifest) {
            Ok(_) => manifest_id(&manifest).ok_or_else(|| {
                format!("{MANIFEST_FILE} needs an \"id\" made of letters, digits and -.")
            })?,
            Err(_) => String::new(),
        };
        Ok(Staged {
            token: token.clone(),
            id,
            manifest,
            files: list_files(&dest),
            skipped,
        })
    });
    if staged.is_err() {
        let _ = std::fs::remove_dir_all(staging_root);
    }
    staged
}

/// Remove a staged import. A token that is not staged is fine.
pub fn discard(staging_root: &Path, token: &str) -> Result<(), String> {
    if !valid_id(token) {
        return Err(format!("invalid import token: {token}"));
    }
    match std::fs::remove_dir_all(staging_root.join(token)) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Could not remove the unpacked map: {e}")),
    }
}

/// Move a staged map into `maps_dir/<id>`. A map with that id already there is
/// replaced only when `replace` is set. Otherwise the staged copy is kept and
/// [`Commit::Exists`] is returned so the caller can ask. An id a bundled map
/// uses is refused, because a bundled map cannot be replaced or removed.
pub fn commit(
    staging_root: &Path,
    maps_dir: &Path,
    bundled_dir: Option<&Path>,
    token: &str,
    replace: bool,
) -> Result<(Commit, String), String> {
    if !valid_id(token) {
        return Err(format!("invalid import token: {token}"));
    }
    let staged = staging_root.join(token);
    let manifest = std::fs::read_to_string(staged.join(MANIFEST_FILE))
        .map_err(|_| "This import is no longer waiting. Import the zip again.".to_string())?;
    let id = manifest_id(&manifest)
        .ok_or_else(|| format!("{MANIFEST_FILE} needs an \"id\" made of letters, digits and -."))?;
    if bundled_dir.is_some_and(|dir| dir_has_id(dir, &id)) {
        return Err(format!(
            "A map with the id \"{id}\" ships with this copy of coilbox and cannot be replaced."
        ));
    }

    let target = maps_dir.join(&id);
    let exists = target.exists();
    if exists && !replace {
        return Ok((Commit::Exists, id));
    }
    std::fs::create_dir_all(maps_dir)
        .map_err(|e| format!("Could not create the maps folder: {e}"))?;
    // The old map is moved aside first and put back if the new one cannot be
    // moved in, so a failed replace leaves the installed map as it was.
    let aside = staging_root.join(format!("{token}-old"));
    if exists {
        std::fs::rename(&target, &aside)
            .map_err(|e| format!("Could not replace the installed map: {e}"))?;
    }
    if let Err(e) = std::fs::rename(&staged, &target) {
        if exists {
            let _ = std::fs::rename(&aside, &target);
        }
        return Err(format!("Could not install the map: {e}"));
    }
    let _ = std::fs::remove_dir_all(staging_root);
    Ok((Commit::Imported, id))
}

/// Remove the imported map `id`. A bundled map is refused. An id nothing uses
/// is fine.
pub fn remove(maps_dir: &Path, bundled_dir: Option<&Path>, id: &str) -> Result<(), String> {
    if !valid_id(id) {
        return Err(format!("invalid map id: {id}"));
    }
    let target = maps_dir.join(id);
    if !target.exists() {
        if bundled_dir.is_some_and(|dir| dir_has_id(dir, id)) {
            return Err(format!(
                "\"{id}\" ships with this copy of coilbox and cannot be removed."
            ));
        }
        return Ok(());
    }
    std::fs::remove_dir_all(&target).map_err(|e| format!("Could not remove the map: {e}"))
}

/// The sentence for a manifest with no usable id, shared with [`stage`].
fn no_id_message() -> String {
    format!("{MANIFEST_FILE} needs an \"id\" made of letters, digits and -.")
}

/// The folder of the imported map `id`, which must hold a manifest.
fn map_folder(maps_dir: &Path, id: &str) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err(format!("invalid map id: {id}"));
    }
    let folder = maps_dir.join(id);
    let manifest = std::fs::symlink_metadata(folder.join(MANIFEST_FILE));
    if !std::fs::symlink_metadata(&folder).is_ok_and(|m| m.is_dir())
        || !manifest.is_ok_and(|m| m.is_file())
    {
        return Err(format!("There is no imported map with the id \"{id}\"."));
    }
    Ok(folder)
}

/// Make the folder of a new imported map and write `json` into it as its
/// manifest. Returns the manifest's id.
pub fn create(maps_dir: &Path, bundled_dir: Option<&Path>, json: &str) -> Result<String, String> {
    let id = manifest_id(json).ok_or_else(no_id_message)?;
    if bundled_dir.is_some_and(|dir| dir_has_id(dir, &id)) {
        return Err(format!(
            "A map with the id \"{id}\" ships with this copy of coilbox."
        ));
    }
    std::fs::create_dir_all(maps_dir)
        .map_err(|e| format!("Could not create the maps folder: {e}"))?;
    let folder = maps_dir.join(&id);
    // create_dir fails on anything already at the path, so two calls cannot
    // both make the folder.
    if let Err(e) = std::fs::create_dir(&folder) {
        return Err(if e.kind() == std::io::ErrorKind::AlreadyExists {
            format!("A map with the id \"{id}\" is already imported.")
        } else {
            format!("Could not create the map folder: {e}")
        });
    }
    if let Err(e) = coilbox_portable::write_replacing(&folder.join(MANIFEST_FILE), json.as_bytes())
    {
        let _ = std::fs::remove_dir_all(&folder);
        return Err(format!("Could not write {MANIFEST_FILE}: {e}"));
    }
    Ok(id)
}

/// Replace the manifest of the imported map `id`, keeping the old one if the
/// write fails. Returns the text as written.
pub fn save(maps_dir: &Path, id: &str, json: &str) -> Result<String, String> {
    let folder = map_folder(maps_dir, id)?;
    if manifest_id(json).as_deref() != Some(id) {
        return Err(format!("The id in {MANIFEST_FILE} must stay \"{id}\"."));
    }
    coilbox_portable::write_replacing(&folder.join(MANIFEST_FILE), json.as_bytes())
        .map_err(|e| format!("Could not write {MANIFEST_FILE}: {e}"))?;
    Ok(json.to_string())
}

/// What a file picked for a map is used for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Picture,
    Heightmap,
    Model,
}

impl Role {
    pub fn parse(role: &str) -> Result<Role, String> {
        match role {
            "picture" => Ok(Role::Picture),
            "heightmap" => Ok(Role::Heightmap),
            "model" => Ok(Role::Model),
            _ => Err(format!("unknown map file role: {role}")),
        }
    }

    fn extensions(self) -> &'static [&'static str] {
        match self {
            // No WebP: the picture's size is read in Rust, which cannot decode it.
            Role::Picture => &["png", "jpg", "jpeg"],
            Role::Heightmap => &["png", "jpg", "jpeg", "webp"],
            Role::Model => &["glb", "gltf"],
        }
    }

    fn noun(self) -> &'static str {
        match self {
            Role::Picture => "picture",
            Role::Heightmap => "heightmap",
            Role::Model => "model",
        }
    }
}

/// A file copied into a map folder.
#[derive(Serialize, Debug)]
pub struct Imported {
    /// The name for the manifest, relative to the map folder.
    pub file: String,
    /// Every file written, `file` included.
    pub files: Vec<String>,
}

/// The lower case extension of `path`, if it has one.
fn extension(path: &Path) -> Option<String> {
    Some(path.extension()?.to_str()?.to_ascii_lowercase())
}

/// Decode `%XX` escapes as `decodeURIComponent` does. Text whose escapes are
/// broken or do not make UTF-8 is returned as it was, as the frontend does.
fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = text
                .get(i + 1..i + 3)
                .and_then(|h| u8::from_str_radix(h, 16).ok());
            match hex {
                Some(b) => {
                    out.push(b);
                    i += 3;
                    continue;
                }
                None => return text.to_string(),
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| text.to_string())
}

/// True when Windows would read `step` as another name, because it drops a
/// trailing dot or space. `map.json.` would reach `map.json` there.
fn is_windows_alias(step: &str) -> bool {
    step.ends_with('.') || step.ends_with(' ')
}

/// True when `text` starts with a uri scheme such as `data:` or `https:`.
fn has_scheme(text: &str) -> bool {
    let Some((scheme, _)) = text.split_once(':') else {
        return false;
    };
    let mut chars = scheme.chars();
    chars.next().is_some_and(|c| c.is_ascii_alphabetic())
        && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '.' | '-'))
}

/// The steps of a `.gltf` uri, relative to the `.gltf`'s own folder. `None`
/// for a uri with a scheme, which names no file beside it. `Err` for one that
/// climbs out of the folder, starts at the root or has a backslash. Mirrors
/// `resolveGltfUri` in `src/conquest/handmade/gltf.ts`, and is stricter about
/// the root and backslashes, which that never meets in a map folder.
fn gltf_uri_steps(uri: &str) -> Option<Result<Vec<String>, String>> {
    if has_scheme(uri) {
        return None;
    }
    let decoded = percent_decode(uri);
    let outside = || Err(format!("The model names a file outside its folder: {uri}"));
    if decoded.starts_with('/') || decoded.contains('\\') || decoded.contains('\0') {
        return Some(outside());
    }
    let mut steps: Vec<String> = Vec::new();
    for step in decoded.split('/') {
        match step {
            "" | "." => {}
            ".." => {
                if steps.pop().is_none() {
                    return Some(outside());
                }
            }
            // A drive or stream name on Windows, or a name it would shorten.
            s if s.contains(':') || is_windows_alias(s) => return Some(outside()),
            s => steps.push(s.to_string()),
        }
    }
    if steps.is_empty() {
        return Some(Err(format!("The model names a file with no name: {uri}")));
    }
    Some(Ok(steps))
}

/// The files a `.gltf` names beside itself, as steps relative to its folder.
fn gltf_siblings(gltf: &Path) -> Result<Vec<Vec<String>>, String> {
    let text =
        std::fs::read_to_string(gltf).map_err(|e| format!("Could not read the model: {e}"))?;
    let json: serde_json::Value =
        serde_json::from_str(&text).map_err(|e| format!("The model is not readable JSON: {e}"))?;
    let mut out: Vec<Vec<String>> = Vec::new();
    for list in ["buffers", "images"] {
        let Some(entries) = json.get(list).and_then(|v| v.as_array()) else {
            continue;
        };
        for uri in entries.iter().filter_map(|e| e.get("uri")?.as_str()) {
            if let Some(steps) = gltf_uri_steps(uri) {
                let steps = steps?;
                if !out.contains(&steps) {
                    out.push(steps);
                }
            }
        }
    }
    Ok(out)
}

/// Copy the file at `src_path` into the imported map `id` for `role`, byte for
/// byte. A picture or heightmap goes at the top under a fresh name. A model
/// goes in a fresh folder under `models/` with its own name, and a `.gltf`
/// brings the files it names. On an error nothing is left in the map folder.
pub fn import_file(
    maps_dir: &Path,
    id: &str,
    src_path: &Path,
    role: Role,
) -> Result<Imported, String> {
    let folder = map_folder(maps_dir, id)?;
    let ext = extension(src_path)
        .filter(|e| role.extensions().contains(&e.as_str()))
        .ok_or_else(|| {
            format!(
                "A {} must be a {} file.",
                role.noun(),
                role.extensions()
                    .iter()
                    .map(|e| format!(".{e}"))
                    .collect::<Vec<_>>()
                    .join(", ")
            )
        })?;
    if !std::fs::metadata(src_path).is_ok_and(|m| m.is_file()) {
        return Err(format!("There is no file at {}.", src_path.display()));
    }
    let token = new_token();

    if role != Role::Model {
        let file = format!("{}-{token}.{ext}", role.noun());
        let dest = folder.join(&file);
        if let Err(e) = std::fs::copy(src_path, &dest) {
            let _ = std::fs::remove_file(&dest);
            return Err(format!("Could not copy the {}: {e}", role.noun()));
        }
        return Ok(Imported {
            files: vec![file.clone()],
            file,
        });
    }

    let name = src_path
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|n| {
            !n.contains('\\') && !n.contains(':') && !n.starts_with('.') && !is_windows_alias(n)
        })
        .ok_or_else(|| "The model's file name cannot be used in a map.".to_string())?
        .to_string();
    let siblings = if ext == "gltf" {
        gltf_siblings(src_path)?
    } else {
        Vec::new()
    };
    let models = folder.join("models");
    let had_models = models.exists();
    let dest = models.join(&token);
    let copied = copy_model(src_path, &name, &siblings, &dest);
    if copied.is_err() {
        let _ = std::fs::remove_dir_all(&dest);
        if !had_models {
            let _ = std::fs::remove_dir(&models);
        }
    }
    let prefix = format!("models/{token}/");
    let mut files = vec![format!("{prefix}{name}")];
    for rel in copied? {
        files.push(format!("{prefix}{rel}"));
    }
    Ok(Imported {
        file: files[0].clone(),
        files,
    })
}

/// Copy a model and the files it names into `dest`. Each named file must be a
/// file inside the model's folder, with a type a map folder can hold. Returns
/// the named files as `/` separated paths relative to `dest`.
fn copy_model(
    src: &Path,
    name: &str,
    siblings: &[Vec<String>],
    dest: &Path,
) -> Result<Vec<String>, String> {
    // The real folder, so a link inside it that points elsewhere is caught.
    let src_dir = src
        .parent()
        .and_then(|p| std::fs::canonicalize(p).ok())
        .ok_or_else(|| "Could not read the model's folder.".to_string())?;
    let mut plan = Vec::new();
    for steps in siblings {
        let rel = steps.join("/");
        let from = steps.iter().fold(src_dir.clone(), |p, s| p.join(s));
        let ext = extension(&from).unwrap_or_default();
        if !ALLOWED_EXTENSIONS.contains(&ext.as_str()) {
            return Err(format!("The model names a file a map cannot hold: {rel}"));
        }
        let real = std::fs::canonicalize(&from)
            .map_err(|_| format!("The model names a file that is missing: {rel}"))?;
        if !real.starts_with(&src_dir) {
            return Err(format!("The model names a file outside its folder: {rel}"));
        }
        if !real.is_file() {
            return Err(format!("The model names a file that is missing: {rel}"));
        }
        plan.push((rel, real, steps));
    }

    std::fs::create_dir_all(dest).map_err(|e| format!("Could not create the model folder: {e}"))?;
    std::fs::copy(src, dest.join(name)).map_err(|e| format!("Could not copy the model: {e}"))?;
    let mut done = Vec::new();
    for (rel, real, steps) in plan {
        let to = steps.iter().fold(dest.to_path_buf(), |p, s| p.join(s));
        if let Some(parent) = to.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Could not create the model folder: {e}"))?;
        }
        std::fs::copy(&real, &to).map_err(|e| format!("Could not copy {rel}: {e}"))?;
        // The model itself may name a file with its own name, already copied.
        if rel != name {
            done.push(rel);
        }
    }
    Ok(done)
}

/// True when `name` is a path inside a map folder: relative, `/` separated,
/// with no empty or `..` step. Mirrors `isFolderFile` in
/// `src/conquest/handmade/manifest.ts`.
fn is_folder_file(name: &str) -> bool {
    !(name.is_empty()
        || name.starts_with('/')
        || name.contains('\\')
        || name.contains('\0')
        || has_scheme(name)
        || name
            .split('/')
            .any(|s| s.is_empty() || s == "." || s == ".." || is_windows_alias(s)))
}

/// Delete the file `name` from the imported map `id`, and any folder in the
/// map that this leaves empty. A file that is not there is fine. Returns true
/// when a file was removed.
pub fn remove_file(maps_dir: &Path, id: &str, name: &str) -> Result<bool, String> {
    if !is_folder_file(name) {
        return Err(format!("Not a file in the map folder: {name}"));
    }
    // Compared without case, because the disk may not tell MAP.JSON apart.
    if name.eq_ignore_ascii_case(MANIFEST_FILE) {
        return Err(format!("{MANIFEST_FILE} cannot be removed."));
    }
    let folder = map_folder(maps_dir, id)?;
    let steps: Vec<&str> = name.split('/').collect();
    // A linked folder on the way could lead outside the map, so the delete
    // stops at one.
    let mut path = folder.clone();
    for step in &steps[..steps.len() - 1] {
        path.push(step);
        match std::fs::symlink_metadata(&path) {
            Ok(m) if m.is_dir() => {}
            Ok(_) => return Err(format!("Not a file in the map folder: {name}")),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
            Err(e) => return Err(format!("Could not remove {name}: {e}")),
        }
    }
    path.push(steps[steps.len() - 1]);
    match std::fs::symlink_metadata(&path) {
        Ok(m) if m.is_dir() => return Err(format!("Not a file in the map folder: {name}")),
        Ok(_) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(format!("Could not remove {name}: {e}")),
    }
    std::fs::remove_file(&path).map_err(|e| format!("Could not remove {name}: {e}"))?;
    let mut dir = path.parent().map(Path::to_path_buf);
    while let Some(d) = dir.filter(|d| *d != folder) {
        // remove_dir fails on a folder that still holds something.
        if std::fs::remove_dir(&d).is_err() {
            break;
        }
        dir = d.parent().map(Path::to_path_buf);
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Cursor, Write};
    use std::path::PathBuf;
    use zip::write::SimpleFileOptions;

    const MANIFEST: &str = r#"{"id":"two-shores","title":"Two Shores"}"#;

    const SMALL: Limits = Limits {
        max_bytes: 64 * 1024,
        max_entries: 16,
    };

    /// A zip of `(name, bytes)` entries written to `dir/map.zip`.
    fn zip_of(dir: &Path, entries: &[(&str, &[u8])]) -> PathBuf {
        let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (name, bytes) in entries {
            writer
                .start_file(*name, SimpleFileOptions::default())
                .unwrap();
            writer.write_all(bytes).unwrap();
        }
        let path = dir.join("map.zip");
        std::fs::write(&path, writer.finish().unwrap().into_inner()).unwrap();
        path
    }

    /// The tree a test works in: the zip's folder, staging, maps and bundled.
    struct Dirs {
        _tmp: tempfile::TempDir,
        zips: PathBuf,
        staging: PathBuf,
        maps: PathBuf,
        bundled: PathBuf,
    }

    fn dirs() -> Dirs {
        let tmp = tempfile::tempdir().unwrap();
        let at = |name: &str| tmp.path().join(name);
        std::fs::create_dir_all(at("zips")).unwrap();
        Dirs {
            zips: at("zips"),
            staging: at("data/conquest/map-staging"),
            maps: at("data/conquest/maps"),
            bundled: at("bundled"),
            _tmp: tmp,
        }
    }

    /// Every path under the data folder, so a test can show nothing was left.
    fn leftovers(d: &Dirs) -> Vec<String> {
        let mut all = list_files(&d.staging);
        all.extend(list_files(&d.maps));
        all
    }

    fn import(d: &Dirs, zip: &Path, replace: bool) -> Result<(Commit, String), String> {
        let staged = stage(zip, &d.staging, SMALL)?;
        commit(
            &d.staging,
            &d.maps,
            Some(&d.bundled),
            &staged.token,
            replace,
        )
    }

    #[test]
    fn imports_a_zip_with_its_files_at_the_top_level() {
        let d = dirs();
        let zip = zip_of(
            &d.zips,
            &[("map.json", MANIFEST.as_bytes()), ("picture.png", b"png")],
        );
        let staged = stage(&zip, &d.staging, SMALL).unwrap();
        assert_eq!(staged.id, "two-shores");
        assert_eq!(staged.files, ["map.json", "picture.png"]);

        let done = commit(&d.staging, &d.maps, None, &staged.token, false).unwrap();
        assert_eq!(done, (Commit::Imported, "two-shores".to_string()));
        assert_eq!(
            std::fs::read(d.maps.join("two-shores/picture.png")).unwrap(),
            b"png"
        );
        assert!(!d.staging.exists());
    }

    #[test]
    fn imports_a_zip_with_its_files_inside_one_folder() {
        let d = dirs();
        let zip = zip_of(
            &d.zips,
            &[
                ("My Map/map.json", MANIFEST.as_bytes()),
                ("My Map/picture.png", b"png"),
                ("My Map/models/tower.glb", b"glb"),
                // What macOS adds when it zips a folder, and a stray file type.
                ("__MACOSX/My Map/._map.json", b"x"),
                ("My Map/.DS_Store", b"x"),
                ("My Map/run.sh", b"x"),
            ],
        );
        let staged = stage(&zip, &d.staging, SMALL).unwrap();
        assert_eq!(
            staged.files,
            ["map.json", "models/tower.glb", "picture.png"]
        );
        assert_eq!(staged.skipped, 3);
    }

    #[test]
    fn refuses_a_zip_with_no_manifest_and_leaves_nothing() {
        let d = dirs();
        let zip = zip_of(&d.zips, &[("a/picture.png", b"png"), ("b/map.json", b"{}")]);
        let err = stage(&zip, &d.staging, SMALL).unwrap_err();
        assert!(err.contains("no map.json"), "{err}");
        assert!(leftovers(&d).is_empty());
        assert!(!d.staging.exists());
    }

    #[test]
    fn refuses_a_manifest_with_an_id_that_is_not_a_folder_name() {
        let d = dirs();
        let zip = zip_of(&d.zips, &[("map.json", br#"{"id":"../../escape"}"#)]);
        let err = stage(&zip, &d.staging, SMALL).unwrap_err();
        assert!(err.contains("\"id\""), "{err}");
        assert!(leftovers(&d).is_empty());
    }

    #[test]
    fn a_file_that_is_not_a_zip_leaves_nothing() {
        let d = dirs();
        let zip = d.zips.join("map.zip");
        std::fs::write(&zip, b"not a zip").unwrap();
        assert!(stage(&zip, &d.staging, SMALL).is_err());
        assert!(!d.staging.exists());
    }

    #[test]
    fn discarding_a_staged_import_leaves_nothing() {
        let d = dirs();
        let zip = zip_of(&d.zips, &[("map.json", MANIFEST.as_bytes())]);
        let staged = stage(&zip, &d.staging, SMALL).unwrap();
        discard(&d.staging, &staged.token).unwrap();
        assert!(leftovers(&d).is_empty());
        assert!(discard(&d.staging, "../maps").is_err());
    }

    #[test]
    fn replacing_an_installed_map_needs_the_flag() {
        let d = dirs();
        let first = zip_of(
            &d.zips,
            &[("map.json", MANIFEST.as_bytes()), ("picture.png", b"old")],
        );
        import(&d, &first, false).unwrap();

        let second = zip_of(
            &d.zips,
            &[("map.json", MANIFEST.as_bytes()), ("picture.png", b"new")],
        );
        let picture = d.maps.join("two-shores/picture.png");
        assert_eq!(import(&d, &second, false).unwrap().0, Commit::Exists);
        assert_eq!(std::fs::read(&picture).unwrap(), b"old");

        assert_eq!(import(&d, &second, true).unwrap().0, Commit::Imported);
        assert_eq!(std::fs::read(&picture).unwrap(), b"new");
        assert!(!d.staging.exists());
    }

    #[test]
    fn a_bundled_map_cannot_be_removed_or_replaced() {
        let d = dirs();
        // The folder name need not match the id.
        let folder = d.bundled.join("Two Shores");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("map.json"), MANIFEST).unwrap();

        let err = remove(&d.maps, Some(&d.bundled), "two-shores").unwrap_err();
        assert!(err.contains("cannot be removed"), "{err}");
        assert!(folder.join("map.json").exists());

        let zip = zip_of(&d.zips, &[("map.json", MANIFEST.as_bytes())]);
        let err = import(&d, &zip, true).unwrap_err();
        assert!(err.contains("cannot be replaced"), "{err}");
        assert!(list_files(&d.maps).is_empty());
    }

    #[test]
    fn removes_an_imported_map_and_guards_the_id() {
        let d = dirs();
        let zip = zip_of(&d.zips, &[("map.json", MANIFEST.as_bytes())]);
        import(&d, &zip, false).unwrap();

        assert!(remove(&d.maps, Some(&d.bundled), "../zips").is_err());
        assert!(zip.exists());

        remove(&d.maps, Some(&d.bundled), "two-shores").unwrap();
        assert!(!d.maps.join("two-shores").exists());
        // Removing it again is fine.
        remove(&d.maps, Some(&d.bundled), "two-shores").unwrap();
    }

    #[test]
    fn lists_map_folders_and_skips_other_directories() {
        let d = dirs();
        let map = d.bundled.join("shores");
        std::fs::create_dir_all(map.join("models")).unwrap();
        std::fs::write(map.join("map.json"), MANIFEST).unwrap();
        std::fs::write(map.join("models/tower.glb"), b"glb").unwrap();
        std::fs::create_dir_all(d.bundled.join("not-a-map")).unwrap();
        std::fs::write(d.bundled.join("galaxy.json"), "{}").unwrap();

        let mut items = Vec::new();
        list_maps(&d.bundled, "bundled", &mut items);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].folder, "shores");
        assert_eq!(items[0].source, "bundled");
        assert_eq!(items[0].manifest, MANIFEST);
        assert_eq!(items[0].files, ["map.json", "models/tower.glb"]);
    }

    /// A new imported map `two-shores`, made with [`create`].
    fn new_map(d: &Dirs) -> PathBuf {
        assert_eq!(
            create(&d.maps, Some(&d.bundled), MANIFEST).unwrap(),
            "two-shores"
        );
        d.maps.join("two-shores")
    }

    /// Write `bytes` at `dir/rel`, making its folders.
    fn put(dir: &Path, rel: &str, bytes: &[u8]) -> PathBuf {
        let path = dir.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, bytes).unwrap();
        path
    }

    /// A `.gltf` at `dir/model/tower.gltf` naming `uris` as buffers.
    fn gltf_naming(dir: &Path, uris: &[&str]) -> PathBuf {
        let buffers: Vec<_> = uris
            .iter()
            .map(|u| serde_json::json!({ "uri": u }))
            .collect();
        let text = serde_json::json!({ "buffers": buffers }).to_string();
        put(dir, "model/tower.gltf", text.as_bytes())
    }

    #[test]
    fn create_writes_the_folder_and_its_manifest() {
        let d = dirs();
        let map = new_map(&d);
        assert_eq!(
            std::fs::read_to_string(map.join("map.json")).unwrap(),
            MANIFEST
        );
        assert_eq!(list_files(&map), ["map.json"]);
    }

    #[test]
    fn create_refuses_an_id_an_imported_map_has() {
        let d = dirs();
        let map = new_map(&d);
        let err = create(&d.maps, None, r#"{"id":"two-shores","title":"Other"}"#).unwrap_err();
        assert!(err.contains("already imported"), "{err}");
        assert_eq!(
            std::fs::read_to_string(map.join("map.json")).unwrap(),
            MANIFEST
        );
    }

    #[test]
    fn create_refuses_an_id_a_bundled_map_has() {
        let d = dirs();
        put(&d.bundled, "Shores/map.json", MANIFEST.as_bytes());
        let err = create(&d.maps, Some(&d.bundled), MANIFEST).unwrap_err();
        assert!(err.contains("ships with"), "{err}");
        assert!(!d.maps.join("two-shores").exists());
    }

    #[test]
    fn create_refuses_text_with_no_usable_id() {
        let d = dirs();
        for text in [
            "not json",
            r#"{"title":"No id"}"#,
            r#"{"id":"../escape"}"#,
            r#"{"id":"/abs"}"#,
            r#"{"id":""}"#,
        ] {
            let err = create(&d.maps, None, text).unwrap_err();
            assert_eq!(err, no_id_message(), "{text}");
        }
        assert!(list_files(&d.maps).is_empty());
        assert!(!d._tmp.path().join("escape").exists());
    }

    #[test]
    fn save_replaces_the_manifest() {
        let d = dirs();
        let map = new_map(&d);
        let text = r#"{"id":"two-shores","title":"Renamed"}"#;
        assert_eq!(save(&d.maps, "two-shores", text).unwrap(), text);
        assert_eq!(std::fs::read_to_string(map.join("map.json")).unwrap(), text);
        assert_eq!(list_files(&map), ["map.json"]);
    }

    #[test]
    fn save_refuses_a_map_that_does_not_exist() {
        let d = dirs();
        let err = save(&d.maps, "two-shores", MANIFEST).unwrap_err();
        assert!(err.contains("no imported map"), "{err}");
        assert!(!d.maps.join("two-shores").exists());
        // A folder with no manifest is not a map either.
        std::fs::create_dir_all(d.maps.join("two-shores")).unwrap();
        assert!(save(&d.maps, "two-shores", MANIFEST).is_err());
        assert!(list_files(&d.maps).is_empty());
    }

    #[test]
    fn save_refuses_a_manifest_whose_id_is_not_the_folders() {
        let d = dirs();
        let map = new_map(&d);
        let err = save(&d.maps, "two-shores", r#"{"id":"other"}"#).unwrap_err();
        assert!(err.contains("must stay"), "{err}");
        assert!(save(&d.maps, "two-shores", "not json").is_err());
        assert_eq!(
            std::fs::read_to_string(map.join("map.json")).unwrap(),
            MANIFEST
        );
    }

    #[test]
    fn every_command_refuses_an_id_valid_id_refuses() {
        let d = dirs();
        new_map(&d);
        put(&d.maps, "x/map.json", br#"{"id":"x"}"#);
        let src = put(&d.zips, "picture.png", b"png");
        for id in ["../two-shores", "two-shores/..", "", "/tmp", "a\\b", "a.b"] {
            let err = save(&d.maps, id, MANIFEST).unwrap_err();
            assert!(err.contains("invalid map id"), "{id}: {err}");
            let err = import_file(&d.maps, id, &src, Role::Picture).unwrap_err();
            assert!(err.contains("invalid map id"), "{id}: {err}");
            let err = remove_file(&d.maps, id, "picture.png").unwrap_err();
            assert!(err.contains("invalid map id"), "{id}: {err}");
        }
    }

    #[test]
    fn an_imported_picture_gets_a_new_name_each_time() {
        let d = dirs();
        let map = new_map(&d);
        let src = put(&d.zips, "My Picture.PNG", b"png");
        let first = import_file(&d.maps, "two-shores", &src, Role::Picture).unwrap();
        let second = import_file(&d.maps, "two-shores", &src, Role::Picture).unwrap();
        assert_ne!(first.file, second.file);
        for imported in [&first, &second] {
            assert!(imported.file.starts_with("picture-"), "{}", imported.file);
            assert!(imported.file.ends_with(".png"), "{}", imported.file);
            assert!(!imported.file.contains('/'));
            assert_eq!(imported.files, std::slice::from_ref(&imported.file));
            assert_eq!(std::fs::read(map.join(&imported.file)).unwrap(), b"png");
        }

        let height = put(&d.zips, "height.webp", b"webp");
        let imported = import_file(&d.maps, "two-shores", &height, Role::Heightmap).unwrap();
        assert!(imported.file.starts_with("heightmap-"), "{}", imported.file);
        assert!(imported.file.ends_with(".webp"), "{}", imported.file);
    }

    #[test]
    fn a_file_of_the_wrong_type_for_its_role_is_refused() {
        let d = dirs();
        let map = new_map(&d);
        let cases = [
            ("picture.webp", Role::Picture),
            ("picture.gif", Role::Picture),
            ("noext", Role::Picture),
            ("tower.glb", Role::Heightmap),
            ("picture.png", Role::Model),
            ("tower.bin", Role::Model),
        ];
        for (name, role) in cases {
            let src = put(&d.zips, name, b"x");
            assert!(
                import_file(&d.maps, "two-shores", &src, role).is_err(),
                "{name}"
            );
        }
        assert!(Role::parse("script").is_err());
        assert_eq!(Role::parse("model"), Ok(Role::Model));
        assert_eq!(list_files(&map), ["map.json"]);
    }

    #[test]
    fn a_missing_source_file_is_refused() {
        let d = dirs();
        let map = new_map(&d);
        let src = d.zips.join("gone.png");
        assert!(import_file(&d.maps, "two-shores", &src, Role::Picture).is_err());
        let src = d.zips.join("gone.glb");
        assert!(import_file(&d.maps, "two-shores", &src, Role::Model).is_err());
        assert_eq!(list_files(&map), ["map.json"]);
    }

    #[test]
    fn a_glb_model_is_stored_under_models() {
        let d = dirs();
        let map = new_map(&d);
        let src = put(&d.zips, "Tall Tower.glb", b"glb");
        let imported = import_file(&d.maps, "two-shores", &src, Role::Model).unwrap();
        assert!(imported.file.starts_with("models/"), "{}", imported.file);
        assert!(
            imported.file.ends_with("/Tall Tower.glb"),
            "{}",
            imported.file
        );
        assert_eq!(imported.file.split('/').count(), 3);
        assert_eq!(imported.files, std::slice::from_ref(&imported.file));
        assert_eq!(std::fs::read(map.join(&imported.file)).unwrap(), b"glb");
    }

    #[test]
    fn a_gltf_model_brings_its_buffer_and_texture() {
        let d = dirs();
        let map = new_map(&d);
        let src_dir = d.zips.join("model");
        put(&src_dir, "tower.bin", b"bin");
        put(&src_dir, "textures/wood grain.png", b"png");
        let gltf = serde_json::json!({
            "buffers": [
                { "uri": "tower.bin" },
                { "uri": "data:application/octet-stream;base64,AAAA" },
                { "byteLength": 4 }
            ],
            "images": [
                { "uri": "./textures/wood%20grain.png" },
                { "uri": "textures/../textures/wood grain.png" }
            ]
        });
        let src = put(&src_dir, "tower.gltf", gltf.to_string().as_bytes());

        let imported = import_file(&d.maps, "two-shores", &src, Role::Model).unwrap();
        let folder = imported.file.strip_suffix("tower.gltf").unwrap();
        assert!(folder.starts_with("models/"), "{folder}");
        assert_eq!(
            imported.files,
            [
                imported.file.clone(),
                format!("{folder}tower.bin"),
                format!("{folder}textures/wood grain.png"),
            ]
        );
        assert_eq!(
            std::fs::read(map.join(format!("{folder}tower.bin"))).unwrap(),
            b"bin"
        );
        assert_eq!(
            std::fs::read(map.join(format!("{folder}textures/wood grain.png"))).unwrap(),
            b"png"
        );
        // The model is copied as it was, not rewritten.
        assert_eq!(
            std::fs::read(map.join(&imported.file)).unwrap(),
            std::fs::read(&src).unwrap()
        );
    }

    #[test]
    fn a_gltf_naming_a_file_outside_its_folder_is_refused_and_leaves_nothing() {
        let d = dirs();
        let map = new_map(&d);
        let secret = put(&d.zips, "secret.bin", b"secret");
        put(&d.zips, "model/sub/inner.bin", b"inner");
        let absolute = secret.to_str().unwrap().to_string();
        let uris = [
            "../secret.bin",
            "%2e%2e/secret.bin",
            "%2E%2E%2Fsecret.bin",
            "sub/../../secret.bin",
            "..\\secret.bin",
            "sub\\inner.bin",
            absolute.as_str(),
            "/etc/hosts",
            "%2Fetc%2Fhosts",
        ];
        for uri in uris {
            let src = gltf_naming(&d.zips, &["sub/inner.bin", uri]);
            let err = import_file(&d.maps, "two-shores", &src, Role::Model).unwrap_err();
            assert!(err.contains("outside"), "{uri}: {err}");
            assert_eq!(list_files(&map), ["map.json"], "{uri}");
            assert!(!map.join("models").exists(), "{uri}");
        }
    }

    #[test]
    fn a_gltf_naming_a_missing_file_or_a_wrong_type_is_refused_and_leaves_nothing() {
        let d = dirs();
        let map = new_map(&d);
        put(&d.zips, "model/run.sh", b"#!/bin/sh");
        put(&d.zips, "model/folder.bin/x", b"x");
        for uri in ["missing.bin", "run.sh", "folder.bin", "", "%zz.bin"] {
            let src = gltf_naming(&d.zips, &[uri]);
            assert!(
                import_file(&d.maps, "two-shores", &src, Role::Model).is_err(),
                "{uri}"
            );
            assert_eq!(list_files(&map), ["map.json"], "{uri}");
            assert!(!map.join("models").exists(), "{uri}");
        }
        // A model that is not JSON is refused too.
        let src = put(&d.zips, "model/broken.gltf", b"not json");
        assert!(import_file(&d.maps, "two-shores", &src, Role::Model).is_err());
        assert_eq!(list_files(&map), ["map.json"]);
    }

    #[test]
    fn a_failed_gltf_leaves_the_models_already_imported() {
        let d = dirs();
        let map = new_map(&d);
        let glb = put(&d.zips, "tower.glb", b"glb");
        let kept = import_file(&d.maps, "two-shores", &glb, Role::Model).unwrap();
        let src = gltf_naming(&d.zips, &["../tower.glb"]);
        assert!(import_file(&d.maps, "two-shores", &src, Role::Model).is_err());
        assert_eq!(list_files(&map), ["map.json".to_string(), kept.file]);
    }

    #[cfg(unix)]
    #[test]
    fn a_gltf_naming_a_link_out_of_its_folder_is_refused() {
        let d = dirs();
        let map = new_map(&d);
        let secret = put(&d.zips, "secret.bin", b"secret");
        let src = gltf_naming(&d.zips, &["link.bin"]);
        std::os::unix::fs::symlink(&secret, d.zips.join("model/link.bin")).unwrap();
        let err = import_file(&d.maps, "two-shores", &src, Role::Model).unwrap_err();
        assert!(err.contains("outside"), "{err}");
        assert_eq!(list_files(&map), ["map.json"]);
    }

    #[test]
    fn gltf_uris_resolve_as_the_frontend_resolves_them() {
        let ok = |uri: &str| gltf_uri_steps(uri).unwrap().unwrap().join("/");
        assert_eq!(ok("a/./b//c.bin"), "a/b/c.bin");
        assert_eq!(ok("a/../b.bin"), "b.bin");
        assert_eq!(ok("a%20b.bin"), "a b.bin");
        // Broken escapes are kept as written, as decodeURIComponent throws.
        assert_eq!(ok("100%.bin"), "100%.bin");
        assert_eq!(ok("%ff.bin"), "%ff.bin");
        assert!(gltf_uri_steps("data:,x").is_none());
        assert!(gltf_uri_steps("https://example.com/x.bin").is_none());
        assert!(gltf_uri_steps("..").unwrap().is_err());
        assert!(gltf_uri_steps("a/%2e%2e/%2e%2e/x").unwrap().is_err());
        // Names Windows would shorten to another file's.
        assert!(gltf_uri_steps("tower.bin.").unwrap().is_err());
        assert!(gltf_uri_steps("tower.bin%20").unwrap().is_err());
        assert!(gltf_uri_steps("textures./wood.png").unwrap().is_err());
    }

    #[test]
    fn remove_deletes_a_file_and_the_folder_it_emptied() {
        let d = dirs();
        let map = new_map(&d);
        put(&map, "models/a/tower.gltf", b"{}");
        put(&map, "models/a/textures/wood.png", b"png");
        put(&map, "models/b/tower.glb", b"glb");

        assert_eq!(
            remove_file(&d.maps, "two-shores", "models/a/textures/wood.png"),
            Ok(true)
        );
        assert!(!map.join("models/a/textures").exists());
        assert!(map.join("models/a").exists());

        assert_eq!(
            remove_file(&d.maps, "two-shores", "models/a/tower.gltf"),
            Ok(true)
        );
        assert!(!map.join("models/a").exists());
        assert!(map.join("models/b/tower.glb").exists());

        assert_eq!(
            remove_file(&d.maps, "two-shores", "models/b/tower.glb"),
            Ok(true)
        );
        assert!(!map.join("models").exists());
        assert!(map.join("map.json").exists());
    }

    #[test]
    fn remove_accepts_a_file_that_is_not_there() {
        let d = dirs();
        new_map(&d);
        assert_eq!(remove_file(&d.maps, "two-shores", "picture.png"), Ok(false));
        assert_eq!(
            remove_file(&d.maps, "two-shores", "models/x/tower.glb"),
            Ok(false)
        );
    }

    #[test]
    fn remove_refuses_the_manifest_and_names_outside_the_folder() {
        let d = dirs();
        let map = new_map(&d);
        put(&map, "models/a/tower.glb", b"glb");
        let outside = put(&d.maps, "outside.png", b"png");
        let absolute = outside.to_str().unwrap().to_string();
        let names = [
            "map.json",
            "MAP.JSON",
            "./map.json",
            "map.json.",
            "map.json ",
            "models/./a/tower.glb",
            "models/a./tower.glb",
            "models/a /tower.glb",
            "models/a/tower.glb.",
            "../outside.png",
            "models/../map.json",
            "models/a/../../../outside.png",
            "..",
            "models\\a\\tower.glb",
            "..\\outside.png",
            absolute.as_str(),
            "/etc/hosts",
            "",
            "models//a/tower.glb",
            "models/a/",
            "C:/outside.png",
            "models/a",
        ];
        for name in names {
            assert!(remove_file(&d.maps, "two-shores", name).is_err(), "{name}");
        }
        assert!(outside.exists());
        assert_eq!(list_files(&map), ["map.json", "models/a/tower.glb"]);
    }

    #[cfg(unix)]
    #[test]
    fn remove_does_not_follow_a_link_out_of_the_map() {
        let d = dirs();
        let map = new_map(&d);
        let outside = put(&d.zips, "elsewhere/picture.png", b"png");
        std::os::unix::fs::symlink(d.zips.join("elsewhere"), map.join("linked")).unwrap();
        assert!(remove_file(&d.maps, "two-shores", "linked/picture.png").is_err());
        assert!(outside.exists());
    }

    #[test]
    fn the_listing_holds_the_files_the_commands_reported() {
        let d = dirs();
        new_map(&d);
        let picture = put(&d.zips, "picture.jpg", b"jpg");
        let glb = put(&d.zips, "tower.glb", b"glb");
        put(&d.zips, "model/tower.bin", b"bin");
        let gltf = gltf_naming(&d.zips, &["tower.bin"]);

        let mut expected = vec!["map.json".to_string()];
        for (src, role) in [
            (&picture, Role::Picture),
            (&glb, Role::Model),
            (&gltf, Role::Model),
        ] {
            expected.extend(import_file(&d.maps, "two-shores", src, role).unwrap().files);
        }
        let removed = import_file(&d.maps, "two-shores", &picture, Role::Picture).unwrap();
        assert_eq!(remove_file(&d.maps, "two-shores", &removed.file), Ok(true));
        let saved = r#"{"id":"two-shores","title":"Saved"}"#;
        save(&d.maps, "two-shores", saved).unwrap();
        expected.sort();

        let mut items = Vec::new();
        list_maps(&d.maps, "imported", &mut items);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].folder, "two-shores");
        assert_eq!(items[0].manifest, saved);
        assert_eq!(items[0].files, expected);
    }
}
