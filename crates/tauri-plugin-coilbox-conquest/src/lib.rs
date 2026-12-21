//! Galactic-conquest storage plugin (Rust half). A galaxy is an authored or
//! generated strategic map played through skirmishes; this crate persists
//! galaxy documents and per-run conquest state under app-data and stays
//! schema-agnostic — both are opaque JSON strings the frontend owns and
//! validates (see `src/conquest/model.ts`).
//!
//! On-disk layout under `<data_dir>/conquest/`:
//!   - `galaxies/<id>.json`  one document per local (created/imported) galaxy
//!   - `state.json`          opaque per-run conquest state, keyed by galaxy id
//!   - `maps/<id>/`          one folder per imported hand-made map (see `maps`)
//!   - `map-staging/`        a zip being imported, until the frontend has read it
//!
//! The Operations page's pictures are kept in `<data_dir>/operations/pictures/`
//! (see `pictures`).
//!
//! A distribution profile can additionally ship *read-only* galaxies as export
//! files in the portable `.coilbox/galaxies/` folder; [`conquest_list`] merges
//! those in as `"bundled"` so they show up without being copied into writable
//! storage (run state is tracked separately, so they still record progress).
//!
//! Registered as `"coilbox-conquest"`; the frontend invokes
//! `plugin:coilbox-conquest|<cmd>`.

mod maps;
mod pictures;

use coilbox_portable::valid_id;
use picoframe_core::CliResult;
use serde::Serialize;
use serde_json::json;
use std::path::{Path, PathBuf};
use tauri::{
    plugin::{Builder, TauriPlugin},
    AppHandle, Runtime,
};

/// Empty state document returned when `state.json` doesn't exist yet. Mirrors
/// the frontend `ConquestStateFile` schema so it parses unconditionally.
const DEFAULT_STATE: &str = r#"{"schemaVersion":1,"conquests":{}}"#;

/// A galaxy document plus where it was read from. The frontend
/// parses/validates the JSON; `source` lets the UI mark bundled galaxies as
/// read-only.
#[derive(Serialize)]
struct GalaxyItem {
    json: String,
    source: &'static str, // "local" | "bundled"
}

/// Base storage directory: `<data_dir>/conquest`.
fn conquest_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(coilbox_portable::data_dir(app)?.join("conquest"))
}

fn galaxies_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(conquest_dir(app)?.join("galaxies"))
}

fn state_path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(conquest_dir(app)?.join("state.json"))
}

/// Read every `*.json` file in `dir` (non-recursive) and append it to `items`
/// with the given source. A missing directory or an unreadable file is
/// skipped, not an error — a fresh install simply has no local galaxies, and a
/// non-portable install has no bundled ones.
fn read_json_dir(dir: &Path, source: &'static str, items: &mut Vec<GalaxyItem>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        if let Ok(json) = std::fs::read_to_string(&path) {
            items.push(GalaxyItem { json, source });
        }
    }
}

/// `conquest_list` — every stored galaxy: local documents under app-data
/// first, then any read-only galaxies bundled in the portable
/// `.coilbox/galaxies/` folder. Non-portable installs simply contribute no
/// bundled entries.
#[tauri::command]
async fn conquest_list<R: Runtime>(app: AppHandle<R>) -> CliResult {
    let mut items = Vec::new();
    if let Ok(dir) = galaxies_dir(&app) {
        read_json_dir(&dir, "local", &mut items);
    }
    if let Some(root) = coilbox_portable::portable_root() {
        read_json_dir(&root.join("galaxies"), "bundled", &mut items);
    }
    CliResult::ok(json!({ "items": items }))
}

/// `conquest_save` — write a galaxy document (serialized by the frontend) to
/// `galaxies/<id>.json`. Treated as an opaque string; only the id is
/// validated.
#[tauri::command]
async fn conquest_save<R: Runtime>(app: AppHandle<R>, id: String, json: String) -> CliResult {
    if !valid_id(&id) {
        return CliResult::err(format!("invalid galaxy id: {id}"));
    }
    let dir = match galaxies_dir(&app) {
        Ok(d) => d,
        Err(e) => return CliResult::err(e),
    };
    match write_galaxy(&dir, &id, &json) {
        Ok(()) => CliResult::ok(json!({})),
        Err(e) => CliResult::err(e),
    }
}

/// Put a galaxy document in `dir`, keeping the earlier one if the write fails.
fn write_galaxy(dir: &Path, id: &str, json: &str) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("could not create conquest dir: {e}"))?;
    coilbox_portable::write_replacing(&dir.join(format!("{id}.json")), json.as_bytes())
        .map_err(|e| format!("could not write galaxy: {e}"))
}

/// `conquest_delete` — remove a galaxy document. Missing file is fine (a
/// bundled galaxy has no local document).
#[tauri::command]
async fn conquest_delete<R: Runtime>(app: AppHandle<R>, id: String) -> CliResult {
    if !valid_id(&id) {
        return CliResult::err(format!("invalid galaxy id: {id}"));
    }
    let doc = match galaxies_dir(&app) {
        Ok(d) => d.join(format!("{id}.json")),
        Err(e) => return CliResult::err(e),
    };
    if let Err(e) = std::fs::remove_file(&doc) {
        if e.kind() != std::io::ErrorKind::NotFound {
            return CliResult::err(format!("could not delete galaxy: {e}"));
        }
    }
    CliResult::ok(json!({}))
}

/// The state document, or the empty one when there is no file yet. A file that
/// is there and cannot be read is an error, so that it is not taken for a new
/// player's and saved over (issue #6247).
fn read_state(path: &Path) -> Result<String, String> {
    match std::fs::read_to_string(path) {
        Ok(json) => Ok(json),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(DEFAULT_STATE.to_string()),
        Err(e) => Err(format!("could not read state.json: {e}")),
    }
}

/// Put the state document at `path`, keeping the earlier one if the write fails.
fn write_state(path: &Path, json: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("could not create conquest dir: {e}"))?;
    }
    coilbox_portable::write_replacing(path, json.as_bytes())
        .map_err(|e| format!("could not write conquest state: {e}"))
}

/// `conquest_state_load` — the opaque `state.json`, or an empty default when
/// it doesn't exist yet. A file that cannot be read is an error.
#[tauri::command]
async fn conquest_state_load<R: Runtime>(app: AppHandle<R>) -> CliResult {
    match state_path(&app).and_then(|p| read_state(&p)) {
        Ok(json) => CliResult::ok(json!({ "json": json })),
        Err(e) => CliResult::err(e),
    }
}

/// `conquest_state_save` — persist the opaque conquest-state document.
#[tauri::command]
async fn conquest_state_save<R: Runtime>(app: AppHandle<R>, json: String) -> CliResult {
    let path = match state_path(&app) {
        Ok(p) => p,
        Err(e) => return CliResult::err(e),
    };
    match write_state(&path, &json) {
        Ok(()) => CliResult::ok(json!({})),
        Err(e) => CliResult::err(e),
    }
}

/// Imported hand-made maps: `<data_dir>/conquest/maps/<id>/`. The
/// `coilbox://conquestmap/` asset root serves images out of it.
fn maps_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(conquest_dir(app)?.join("maps"))
}

/// Where a zip is unpacked until the frontend has read it. The
/// `coilbox://conquestmapstaging/` asset root serves images out of it.
fn map_staging_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(conquest_dir(app)?.join("map-staging"))
}

/// Bundled map folders sit beside the bundled galaxy files.
fn bundled_maps_dir() -> Option<PathBuf> {
    coilbox_portable::portable_root().map(|root| root.join("galaxies"))
}

/// `conquest_map_list` — every hand-made map folder: imported ones under
/// app-data first, then the read-only ones bundled in `.coilbox/galaxies/`.
#[tauri::command]
async fn conquest_map_list<R: Runtime>(app: AppHandle<R>) -> CliResult {
    let mut items = Vec::new();
    if let Ok(dir) = maps_dir(&app) {
        maps::list_maps(&dir, "imported", &mut items);
    }
    if let Some(dir) = bundled_maps_dir() {
        maps::list_maps(&dir, "bundled", &mut items);
    }
    CliResult::ok(json!({ "items": items }))
}

/// `conquest_map_stage` — unpack the zip at `path` into staging and return its
/// manifest and file list. Nothing is installed until `conquest_map_commit`.
#[tauri::command]
async fn conquest_map_stage<R: Runtime>(app: AppHandle<R>, path: String) -> CliResult {
    let staging = match map_staging_dir(&app) {
        Ok(d) => d,
        Err(e) => return CliResult::err(e),
    };
    match maps::stage(Path::new(&path), &staging, coilbox_unzip::Limits::DEFAULT) {
        Ok(staged) => CliResult::ok(json!(staged)),
        Err(e) => CliResult::err(e),
    }
}

/// `conquest_map_commit` — install a staged map. `status` is `"exists"` when a
/// map with that id is installed and `replace` was not set, and the staged
/// copy is kept so the caller can ask and commit again.
#[tauri::command]
async fn conquest_map_commit<R: Runtime>(
    app: AppHandle<R>,
    token: String,
    replace: bool,
) -> CliResult {
    let (staging, installed) = match (map_staging_dir(&app), maps_dir(&app)) {
        (Ok(s), Ok(m)) => (s, m),
        (Err(e), _) | (_, Err(e)) => return CliResult::err(e),
    };
    let bundled = bundled_maps_dir();
    match maps::commit(&staging, &installed, bundled.as_deref(), &token, replace) {
        Ok((outcome, id)) => {
            let status = match outcome {
                maps::Commit::Imported => "imported",
                maps::Commit::Exists => "exists",
            };
            CliResult::ok(json!({ "status": status, "id": id }))
        }
        Err(e) => CliResult::err(e),
    }
}

/// `conquest_map_discard` — throw away a staged map.
#[tauri::command]
async fn conquest_map_discard<R: Runtime>(app: AppHandle<R>, token: String) -> CliResult {
    match map_staging_dir(&app).and_then(|dir| maps::discard(&dir, &token)) {
        Ok(()) => CliResult::ok(json!({})),
        Err(e) => CliResult::err(e),
    }
}

/// `conquest_map_remove` — remove an imported map. A bundled one is refused.
#[tauri::command]
async fn conquest_map_remove<R: Runtime>(app: AppHandle<R>, id: String) -> CliResult {
    let bundled = bundled_maps_dir();
    match maps_dir(&app).and_then(|dir| maps::remove(&dir, bundled.as_deref(), &id)) {
        Ok(()) => CliResult::ok(json!({})),
        Err(e) => CliResult::err(e),
    }
}

/// `conquest_map_create` makes a new imported map folder holding `json` as its
/// manifest. An id an imported or bundled map has is refused.
#[tauri::command]
async fn conquest_map_create<R: Runtime>(app: AppHandle<R>, json: String) -> CliResult {
    let bundled = bundled_maps_dir();
    match maps_dir(&app).and_then(|dir| maps::create(&dir, bundled.as_deref(), &json)) {
        Ok(id) => CliResult::ok(json!({ "id": id })),
        Err(e) => CliResult::err(e),
    }
}

/// `conquest_map_save` replaces the manifest of an imported map. It returns the
/// text as written, which the caller carries on from.
#[tauri::command]
async fn conquest_map_save<R: Runtime>(app: AppHandle<R>, id: String, json: String) -> CliResult {
    match maps_dir(&app).and_then(|dir| maps::save(&dir, &id, &json)) {
        Ok(json) => CliResult::ok(json!({ "json": json })),
        Err(e) => CliResult::err(e),
    }
}

/// `conquest_map_file_import` copies a picked file into an imported map for
/// `role` (`picture`, `heightmap` or `model`) and returns its name in the map.
#[tauri::command]
async fn conquest_map_file_import<R: Runtime>(
    app: AppHandle<R>,
    id: String,
    src_path: String,
    role: String,
) -> CliResult {
    let result = maps::Role::parse(&role).and_then(|role| {
        maps_dir(&app).and_then(|dir| maps::import_file(&dir, &id, Path::new(&src_path), role))
    });
    match result {
        Ok(imported) => CliResult::ok(json!(imported)),
        Err(e) => CliResult::err(e),
    }
}

/// `conquest_map_file_remove` deletes one file from an imported map.
#[tauri::command]
async fn conquest_map_file_remove<R: Runtime>(
    app: AppHandle<R>,
    id: String,
    name: String,
) -> CliResult {
    match maps_dir(&app).and_then(|dir| maps::remove_file(&dir, &id, &name)) {
        Ok(deleted) => CliResult::ok(json!({ "deleted": deleted })),
        Err(e) => CliResult::err(e),
    }
}

/// `conquest_map_export` writes a zip of the imported map `id` to `dest`:
/// `map.json` and the files `names` lists, which Import map takes back.
#[tauri::command]
async fn conquest_map_export<R: Runtime>(
    app: AppHandle<R>,
    id: String,
    dest: String,
    names: Vec<String>,
) -> CliResult {
    let result = maps_dir(&app).and_then(|dir| {
        maps::export(
            &dir,
            &id,
            &names,
            Path::new(&dest),
            coilbox_unzip::Limits::DEFAULT,
        )
    });
    match result {
        Ok(()) => CliResult::ok(json!({})),
        Err(e) => CliResult::err(e),
    }
}

/// `conquest_map_files_read` reads the files of the imported map `id` that a
/// campaign export carries: `map.json` and the files `names` lists, each as a
/// `data:` URI. The names are checked as `conquest_map_export` checks them.
#[tauri::command]
async fn conquest_map_files_read<R: Runtime>(
    app: AppHandle<R>,
    id: String,
    names: Vec<String>,
) -> CliResult {
    let result = maps_dir(&app)
        .and_then(|dir| maps::read_files(&dir, &id, &names, coilbox_unzip::Limits::DEFAULT));
    match result {
        Ok(files) => CliResult::ok(json!({ "files": files })),
        Err(e) => CliResult::err(e),
    }
}

/// `conquest_map_stage_files` writes a map a campaign export carries into
/// staging and answers as `conquest_map_stage` does. `files` maps each file's
/// name in the map to a `data:` URI.
#[tauri::command]
async fn conquest_map_stage_files<R: Runtime>(
    app: AppHandle<R>,
    files: std::collections::BTreeMap<String, String>,
) -> CliResult {
    let staging = match map_staging_dir(&app) {
        Ok(d) => d,
        Err(e) => return CliResult::err(e),
    };
    match maps::stage_files(&files, &staging, coilbox_unzip::Limits::DEFAULT) {
        Ok(staged) => CliResult::ok(json!(staged)),
        Err(e) => CliResult::err(e),
    }
}

/// Operation pictures: `<data_dir>/operations/pictures/` (see `pictures`).
fn pictures_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(coilbox_portable::data_dir(app)?
        .join("operations")
        .join("pictures"))
}

/// `operation_picture_save` keeps `image`, a base64 `data:` URI of a picture,
/// as the picture for the operation `key`, scaled down to fit and as JPEG.
#[tauri::command]
async fn operation_picture_save<R: Runtime>(
    app: AppHandle<R>,
    key: String,
    image: String,
) -> CliResult {
    match pictures_dir(&app).and_then(|dir| pictures::save(&dir, &key, &image)) {
        Ok(()) => CliResult::ok(json!({})),
        Err(e) => CliResult::err(e),
    }
}

/// `operation_picture_read` gives the picture for the operation `key` as a
/// `data:image/jpeg` URI, or null when it has none.
#[tauri::command]
async fn operation_picture_read<R: Runtime>(app: AppHandle<R>, key: String) -> CliResult {
    match pictures_dir(&app).and_then(|dir| pictures::read(&dir, &key)) {
        Ok(picture) => CliResult::ok(json!({ "picture": picture })),
        Err(e) => CliResult::err(e),
    }
}

/// `operation_picture_delete` removes the picture for the operation `key`. One
/// that is not there is not an error.
#[tauri::command]
async fn operation_picture_delete<R: Runtime>(app: AppHandle<R>, key: String) -> CliResult {
    match pictures_dir(&app).and_then(|dir| pictures::delete(&dir, &key)) {
        Ok(()) => CliResult::ok(json!({})),
        Err(e) => CliResult::err(e),
    }
}

/// Build the plugin. Registered as `"coilbox-conquest"` (crate name minus the
/// `tauri-plugin-` prefix); the frontend invokes `plugin:coilbox-conquest|<cmd>`.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("coilbox-conquest")
        .invoke_handler(tauri::generate_handler![
            conquest_list,
            conquest_save,
            conquest_delete,
            conquest_state_load,
            conquest_state_save,
            conquest_map_list,
            conquest_map_stage,
            conquest_map_commit,
            conquest_map_discard,
            conquest_map_remove,
            conquest_map_create,
            conquest_map_save,
            conquest_map_file_import,
            conquest_map_file_remove,
            conquest_map_export,
            conquest_map_files_read,
            conquest_map_stage_files,
            operation_picture_save,
            operation_picture_read,
            operation_picture_delete
        ])
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_missing_state_file_reads_as_the_empty_state() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("conquest").join("state.json");
        assert_eq!(read_state(&path), Ok(DEFAULT_STATE.to_string()));
    }

    #[test]
    fn a_state_file_that_cannot_be_read_is_an_error() {
        let tmp = tempfile::tempdir().unwrap();
        // A folder exists at the path and cannot be read as a file.
        let path = tmp.path().join("state.json");
        std::fs::create_dir(&path).unwrap();
        assert!(read_state(&path).is_err());
    }

    #[test]
    fn a_saved_state_reads_back_with_nothing_left_beside_it() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("conquest").join("state.json");
        write_state(&path, "first").unwrap();
        write_state(&path, "second").unwrap();
        assert_eq!(read_state(&path), Ok("second".to_string()));
        assert_eq!(
            std::fs::read_dir(path.parent().unwrap()).unwrap().count(),
            1
        );
    }

    /// A folder nothing can be created in. An overwrite in place opens the file
    /// that is already there, which the folder's permissions do not stop, and
    /// would give the new text. Returns false where permissions do not apply,
    /// such as when running as root.
    #[cfg(unix)]
    fn lock_dir(dir: &Path) -> bool {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o555)).unwrap();
        std::fs::write(dir.join("probe"), b"").is_err()
    }

    #[cfg(unix)]
    fn unlock_dir(dir: &Path) {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_state_save_that_fails_keeps_the_earlier_state() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("state.json");
        std::fs::write(&path, "old").unwrap();
        let locked = lock_dir(tmp.path());

        let result = write_state(&path, "new");

        unlock_dir(tmp.path());
        if !locked {
            return; // running as root
        }
        assert!(result.is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "old");
    }

    #[cfg(unix)]
    #[test]
    fn a_galaxy_save_that_fails_keeps_the_earlier_galaxy() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("g-1.json");
        std::fs::write(&path, "old").unwrap();
        let locked = lock_dir(tmp.path());

        let result = write_galaxy(tmp.path(), "g-1", "new");

        unlock_dir(tmp.path());
        if !locked {
            return; // running as root
        }
        assert!(result.is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "old");
    }

    #[test]
    fn a_saved_galaxy_leaves_no_temporary_file() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("galaxies");
        write_galaxy(&dir, "g-1", "first").unwrap();
        write_galaxy(&dir, "g-1", "second").unwrap();
        assert_eq!(
            std::fs::read_to_string(dir.join("g-1.json")).unwrap(),
            "second"
        );
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
    }

    #[test]
    fn default_state_is_valid_json() {
        let parsed: serde_json::Value = serde_json::from_str(DEFAULT_STATE).unwrap();
        assert_eq!(parsed["schemaVersion"], 1);
        assert!(parsed["conquests"].is_object());
    }

    #[test]
    fn read_json_dir_reads_only_json_and_tags_source() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("a.json"), r#"{"id":"a"}"#).unwrap();
        std::fs::write(tmp.path().join("notes.txt"), "ignore me").unwrap();

        let mut items = Vec::new();
        read_json_dir(tmp.path(), "bundled", &mut items);

        assert_eq!(items.len(), 1);
        assert_eq!(items[0].source, "bundled");
        assert_eq!(items[0].json, r#"{"id":"a"}"#);
    }

    #[test]
    fn read_json_dir_missing_dir_is_empty() {
        let mut items = Vec::new();
        read_json_dir(Path::new("/no/such/conquest/dir"), "local", &mut items);
        assert!(items.is_empty());
    }
}
