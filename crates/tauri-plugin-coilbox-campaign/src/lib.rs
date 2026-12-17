//! Campaign storage plugin (Rust half). Campaigns are authored sequences of
//! skirmish missions; this crate persists them and their assets under app-data and
//! stays schema-agnostic — a campaign document is an opaque JSON string the
//! frontend owns and validates. The plugin's jobs are storage, safe image
//! import/re-encode, and opaque import/export round-trips.
//!
//! On-disk layout under `<data_dir>/campaign/`:
//!   - `campaigns/<id>.json`         one document per local campaign
//!   - `images/<campaignId>/<uuid>.jpg`  imported panorama art
//!   - `progress.json`               opaque per-player progress
//!   - `units/<campaignId>/<unit>/`  copies of builder units (see [`units`])
//!
//! A distribution profile can additionally ship *read-only* campaigns as export
//! files in the portable `.coilbox/campaigns/` folder; [`campaign_list`] merges
//! those in as `"bundled"` so bundled campaigns show up without being copied into
//! writable storage (progress is tracked separately, so they still record progress).
//!
//! Registered as `"coilbox-campaign"`; the frontend invokes
//! `plugin:coilbox-campaign|<cmd>`.

mod images;
mod units;

use coilbox_portable::{is_safe_rel, valid_id};
use images::{data_uri_bytes, data_url, reencode_image, ImageKind};
use picoframe_core::CliResult;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use tauri::{
    plugin::{Builder, TauriPlugin},
    AppHandle, Runtime,
};

/// Empty progress document returned when `progress.json` doesn't exist yet. Mirrors
/// the frontend `ProgressFile` schema so it parses unconditionally.
const DEFAULT_PROGRESS: &str = r#"{"schemaVersion":2,"campaigns":{},"finished":{}}"#;

/// A campaign document plus where it was read from. The frontend parses/validates
/// the JSON; `source` lets the UI mark bundled campaigns as read-only.
#[derive(Serialize)]
struct CampaignItem {
    json: String,
    source: &'static str, // "local" | "bundled"
}

/// Base storage directory: `<data_dir>/campaign`.
fn campaign_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(coilbox_portable::data_dir(app)?.join("campaign"))
}

fn campaigns_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(campaign_dir(app)?.join("campaigns"))
}

fn images_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(campaign_dir(app)?.join("images"))
}

/// Audio/video assets live under `<data_dir>/campaign/media/<campaignId>/` and are
/// served to the webview by the `coilbox://` protocol's `campaign` root (never as
/// data URIs — large AV would blow up memory and can't be range-served). Kept
/// separate from `images/` because images are re-encoded and read back as data URIs.
fn media_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(campaign_dir(app)?.join("media"))
}

fn progress_path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(campaign_dir(app)?.join("progress.json"))
}

/// Read every `*.json` file in `dir` (non-recursive) and append it to `items` with
/// the given source. A missing directory or an unreadable file is skipped, not an
/// error — a fresh install simply has no local campaigns, and a non-portable
/// install has no bundled ones.
fn read_json_dir(dir: &Path, source: &'static str, items: &mut Vec<CampaignItem>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        if let Ok(json) = std::fs::read_to_string(&path) {
            items.push(CampaignItem { json, source });
        }
    }
}

/// Resolve `<images>/<campaignId>/<file>` with both parts validated, or an error.
fn image_path<R: Runtime>(
    app: &AppHandle<R>,
    campaign_id: &str,
    file: &str,
) -> Result<PathBuf, String> {
    if !valid_id(campaign_id) {
        return Err(format!("invalid campaign id: {campaign_id}"));
    }
    let rel = Path::new(file);
    if !is_safe_rel(rel) {
        return Err(format!("unsafe image file name: {file}"));
    }
    Ok(images_dir(app)?.join(campaign_id).join(rel))
}

/// `campaign_list` — every stored campaign: local documents under app-data first,
/// then any read-only campaigns bundled in the portable `.coilbox/campaigns/`
/// folder. Non-portable installs simply contribute no bundled entries.
#[tauri::command]
async fn campaign_list<R: Runtime>(app: AppHandle<R>) -> CliResult {
    let mut items = Vec::new();
    if let Ok(dir) = campaigns_dir(&app) {
        read_json_dir(&dir, "local", &mut items);
    }
    if let Some(root) = coilbox_portable::portable_root() {
        read_json_dir(&root.join("campaigns"), "bundled", &mut items);
    }
    CliResult::ok(json!({ "items": items }))
}

/// `campaign_save` — write a campaign document (serialized by the frontend) to
/// `campaigns/<id>.json`. Treated as an opaque string; only the id is validated.
#[tauri::command]
async fn campaign_save<R: Runtime>(app: AppHandle<R>, id: String, json: String) -> CliResult {
    if !valid_id(&id) {
        return CliResult::err(format!("invalid campaign id: {id}"));
    }
    let dir = match campaigns_dir(&app) {
        Ok(d) => d,
        Err(e) => return CliResult::err(e),
    };
    match write_campaign(&dir, &id, &json) {
        Ok(()) => CliResult::ok(json!({})),
        Err(e) => CliResult::err(e),
    }
}

fn write_campaign(dir: &Path, id: &str, json: &str) -> Result<(), String> {
    replace_file(&dir.join(format!("{id}.json")), json)
        .map_err(|e| format!("could not write campaign: {e}"))
}

/// `campaign_delete` — remove a campaign document and its image folder. Best-effort
/// on the images (a campaign with no imported art has none).
#[tauri::command]
async fn campaign_delete<R: Runtime>(app: AppHandle<R>, id: String) -> CliResult {
    if !valid_id(&id) {
        return CliResult::err(format!("invalid campaign id: {id}"));
    }
    let doc = match campaigns_dir(&app) {
        Ok(d) => d.join(format!("{id}.json")),
        Err(e) => return CliResult::err(e),
    };
    if let Err(e) = std::fs::remove_file(&doc) {
        if e.kind() != std::io::ErrorKind::NotFound {
            return CliResult::err(format!("could not delete campaign: {e}"));
        }
    }
    if let Ok(dir) = images_dir(&app) {
        let _ = std::fs::remove_dir_all(dir.join(&id));
    }
    if let Ok(dir) = media_dir(&app) {
        let _ = std::fs::remove_dir_all(dir.join(&id));
    }
    if let Ok(dir) = campaign_units_dir(&app) {
        let _ = std::fs::remove_dir_all(dir.join(&id));
    }
    CliResult::ok(json!({}))
}

/// Copies of builder units live under `<data_dir>/campaign/units/<campaignId>/`
/// (issue #4516). See [`units`].
fn campaign_units_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(campaign_dir(app)?.join("units"))
}

/// One campaign's units folder, with the id validated.
fn units_root<R: Runtime>(app: &AppHandle<R>, campaign_id: &str) -> Result<PathBuf, String> {
    scoped_units_root(app, None, campaign_id)
}

/// The units folder of one campaign, conquest or warpath run (issue #4518). A
/// conquest's copies live beside its galaxies and a run's beside its runs, so
/// each mode's data stays in its own folder.
fn scoped_units_root<R: Runtime>(
    app: &AppHandle<R>,
    scope: Option<&str>,
    id: &str,
) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err(format!("invalid units owner id: {id}"));
    }
    let data = coilbox_portable::data_dir(app)?;
    Ok(units::scope_dir(&data, scope)?.join(id))
}

/// An atlas to carry with a copy, from an extension pack. The base pack's own
/// atlas ships with coilbox, so it is never copied.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AtlasCopy {
    /// The pack's folder under `<data_dir>/lego/packs/`.
    pack: String,
    /// The atlas's file name in that pack.
    name: String,
}

/// Where a copy's textures are read from, in the unit builder's layout under
/// the same data dir: an extension pack's atlas, and the texture store an
/// imported unit's textures and a mixed unit's sheets live in.
fn texture_sources<R: Runtime>(
    app: &AppHandle<R>,
    atlas: Option<AtlasCopy>,
    stored: Vec<String>,
) -> Result<Vec<(PathBuf, String)>, String> {
    let lego = coilbox_portable::data_dir(app)?.join("lego");
    let mut sources = Vec::new();
    if let Some(atlas) = atlas {
        if !units::is_file_name(&atlas.pack) || !units::is_file_name(&atlas.name) {
            return Err(format!("invalid atlas: {}/{}", atlas.pack, atlas.name));
        }
        sources.push((
            lego.join("packs").join(&atlas.pack).join(&atlas.name),
            atlas.name,
        ));
    }
    for key in stored {
        if !units::is_file_name(&key) {
            return Err(format!("invalid texture key: {key}"));
        }
        sources.push((lego.join("textures").join(&key), key));
    }
    Ok(sources)
}

/// `campaign_unit_save` stores a campaign's copy of one unit, replacing any
/// earlier copy of it. Answers the copy's folder.
#[tauri::command]
async fn campaign_unit_save<R: Runtime>(
    app: AppHandle<R>,
    campaign_id: String,
    scope: Option<String>,
    unit_name: String,
    json: String,
    atlas: Option<AtlasCopy>,
    stored: Vec<String>,
) -> CliResult {
    let saved = scoped_units_root(&app, scope.as_deref(), &campaign_id).and_then(|root| {
        let sources = texture_sources(&app, atlas, stored)?;
        units::save_unit(&root, &unit_name, &json, &sources)
    });
    match saved {
        Ok(dir) => CliResult::ok(json!({ "dir": dir.to_string_lossy() })),
        Err(e) => CliResult::err(e),
    }
}

/// `campaign_unit_list` answers every unit copy a campaign holds.
#[tauri::command]
async fn campaign_unit_list<R: Runtime>(
    app: AppHandle<R>,
    campaign_id: String,
    scope: Option<String>,
) -> CliResult {
    match scoped_units_root(&app, scope.as_deref(), &campaign_id) {
        Ok(root) => CliResult::ok(json!({ "units": units::list_units(&root) })),
        Err(e) => CliResult::err(e),
    }
}

/// `campaign_unit_delete` removes a campaign's copy of one unit.
#[tauri::command]
async fn campaign_unit_delete<R: Runtime>(
    app: AppHandle<R>,
    campaign_id: String,
    scope: Option<String>,
    unit_name: String,
) -> CliResult {
    match scoped_units_root(&app, scope.as_deref(), &campaign_id)
        .and_then(|root| units::delete_unit(&root, &unit_name))
    {
        Ok(deleted) => CliResult::ok(json!({ "deleted": deleted })),
        Err(e) => CliResult::err(e),
    }
}

/// `campaign_units_delete` removes every unit copy one owner holds, for a
/// conquest or warpath run that is abandoned or deleted (issue #4518). A
/// campaign's go with `campaign_delete`.
#[tauri::command]
async fn campaign_units_delete<R: Runtime>(
    app: AppHandle<R>,
    campaign_id: String,
    scope: Option<String>,
) -> CliResult {
    match scoped_units_root(&app, scope.as_deref(), &campaign_id)
        .and_then(|root| units::delete_all(&root))
    {
        Ok(deleted) => CliResult::ok(json!({ "deleted": deleted })),
        Err(e) => CliResult::err(e),
    }
}

/// `campaign_unit_file_read` reads one file of a unit copy (its `unit.json` or
/// a texture) as a `data:` URI, for a campaign export to carry.
#[tauri::command]
async fn campaign_unit_file_read<R: Runtime>(
    app: AppHandle<R>,
    campaign_id: String,
    unit_name: String,
    file: String,
) -> CliResult {
    let read = units_root(&app, &campaign_id)
        .and_then(|root| units::read_unit_file(&root, &unit_name, &file));
    match read {
        Ok(bytes) => CliResult::ok(json!({
            "dataUri": data_url("application/octet-stream", &bytes)
        })),
        Err(e) => CliResult::err(e),
    }
}

/// `campaign_unit_file_write` writes one file of a unit copy from a `data:` URI,
/// for a campaign import. Write the textures before `unit.json`.
#[tauri::command]
async fn campaign_unit_file_write<R: Runtime>(
    app: AppHandle<R>,
    campaign_id: String,
    unit_name: String,
    file: String,
    data_uri: String,
) -> CliResult {
    let Some(bytes) = data_uri_bytes(&data_uri) else {
        return CliResult::err("invalid unit file data URI");
    };
    let written = units_root(&app, &campaign_id)
        .and_then(|root| units::write_unit_file(&root, &unit_name, &file, &bytes));
    match written {
        Ok(()) => CliResult::ok(json!({ "file": file })),
        Err(e) => CliResult::err(e),
    }
}

/// `campaign_units_copy` copies every unit copy from one campaign to another,
/// for a duplicated campaign.
#[tauri::command]
async fn campaign_units_copy<R: Runtime>(
    app: AppHandle<R>,
    from_id: String,
    to_id: String,
) -> CliResult {
    let copied = units_root(&app, &from_id)
        .and_then(|from| Ok((from, units_root(&app, &to_id)?)))
        .and_then(|(from, to)| units::copy_units(&from, &to));
    match copied {
        Ok(copied) => CliResult::ok(json!({ "copied": copied })),
        Err(e) => CliResult::err(e),
    }
}

/// Shared tail of both image imports: bound + re-encode the decoded bytes for the
/// given kind, mint a uuid filename (with the kind's extension), and write it under
/// the campaign's image folder. Returns the bare filename the frontend stores.
fn store_image<R: Runtime>(
    app: &AppHandle<R>,
    campaign_id: &str,
    raw: &[u8],
    kind: ImageKind,
) -> Result<String, String> {
    if !valid_id(campaign_id) {
        return Err(format!("invalid campaign id: {campaign_id}"));
    }
    let bytes = reencode_image(raw, kind).ok_or("could not decode image")?;
    let dir = images_dir(app)?.join(campaign_id);
    std::fs::create_dir_all(&dir).map_err(|e| format!("could not create image dir: {e}"))?;
    let file = format!("{}.{}", uuid::Uuid::new_v4(), kind.ext());
    std::fs::write(dir.join(&file), bytes).map_err(|e| format!("could not write image: {e}"))?;
    Ok(file)
}

/// `campaign_image_import` — import an image from a file the user picked: read,
/// decode, downscale to the kind's bounds, re-encode (opaque JPEG or alpha PNG),
/// and store it. `kind` is one of panorama/background/icon/sideGraphic (absent =
/// panorama). Returns the stored filename.
#[tauri::command]
async fn campaign_image_import<R: Runtime>(
    app: AppHandle<R>,
    campaign_id: String,
    src_path: String,
    kind: Option<String>,
) -> CliResult {
    let raw = match std::fs::read(&src_path) {
        Ok(b) => b,
        Err(e) => return CliResult::err(format!("could not read image: {e}")),
    };
    match store_image(&app, &campaign_id, &raw, ImageKind::parse(kind.as_deref())) {
        Ok(file) => CliResult::ok(json!({ "file": file })),
        Err(e) => CliResult::err(e),
    }
}

/// `campaign_image_import_data` — import an image from a base64 `data:` URI (used
/// when an imported campaign carries embedded art). Enforces the same decode +
/// downscale + re-encode bounds as the file path, so a hostile import file can't
/// write unbounded data to disk.
#[tauri::command]
async fn campaign_image_import_data<R: Runtime>(
    app: AppHandle<R>,
    campaign_id: String,
    data_uri: String,
    kind: Option<String>,
) -> CliResult {
    let raw = match data_uri_bytes(&data_uri) {
        Some(b) => b,
        None => return CliResult::err("invalid image data URI"),
    };
    match store_image(&app, &campaign_id, &raw, ImageKind::parse(kind.as_deref())) {
        Ok(file) => CliResult::ok(json!({ "file": file })),
        Err(e) => CliResult::err(e),
    }
}

/// `campaign_image_read` — read a stored image and return it as a `data:` URL (this
/// codebase never uses `convertFileSrc`). Content type follows the stored
/// extension, so alpha-preserving PNG icons/side graphics keep their transparency.
#[tauri::command]
async fn campaign_image_read<R: Runtime>(
    app: AppHandle<R>,
    campaign_id: String,
    file: String,
) -> CliResult {
    let path = match image_path(&app, &campaign_id, &file) {
        Ok(p) => p,
        Err(e) => return CliResult::err(e),
    };
    let content_type = match path.extension().and_then(|e| e.to_str()) {
        Some("png") => "image/png",
        _ => "image/jpeg",
    };
    match std::fs::read(&path) {
        Ok(bytes) => CliResult::ok(json!({ "dataUrl": data_url(content_type, &bytes) })),
        Err(e) => CliResult::err(format!("could not read image: {e}")),
    }
}

/// Whether `file` is a name this plugin could itself have written: a bare
/// `<uuid>.<ext>` sitting directly in a campaign's own folder.
///
/// Stricter than the read path's [`is_safe_rel`], which also allows sub-paths.
/// A delete is the destructive one, so it takes the tighter guard: with no
/// separator, no `..` and no root, the joined path can only be a file inside the
/// campaign folder it was built from.
fn is_stored_file_name(file: &str) -> bool {
    let rel = Path::new(file);
    is_safe_rel(rel) && rel.components().count() == 1
}

/// Remove one stored media file from whichever of the two campaign folders holds
/// it, and say which that was. `Ok(None)` means neither held it.
///
/// The roots are passed in rather than read from the app handle so the guards and
/// the folder choice are testable against real directories.
fn delete_stored_media(
    images: &Path,
    media: &Path,
    campaign_id: &str,
    file: &str,
) -> Result<Option<&'static str>, String> {
    if !valid_id(campaign_id) {
        return Err(format!("invalid campaign id: {campaign_id}"));
    }
    if !is_stored_file_name(file) {
        return Err(format!("unsafe media file name: {file}"));
    }
    for (folder, root) in [("images", images), ("media", media)] {
        match std::fs::remove_file(root.join(campaign_id).join(file)) {
            Ok(()) => return Ok(Some(folder)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(e) => return Err(format!("could not delete media: {e}")),
        }
    }
    Ok(None)
}

/// `campaign_media_delete` — remove one file a mission imported, whichever folder
/// it went into (issue #2210).
///
/// An image is re-encoded into `images/<id>/` and audio/video is copied verbatim
/// into `media/<id>/`, but the document stores a bare filename and no record of
/// which. So this looks in both, and reports what it found: `deleted` false means
/// the file was not there, which is fine when a mission is dropping a reference
/// but is not the same as having removed something. The command this replaces
/// resolved `images/` alone and returned success either way, so every video it
/// was asked to delete stayed on disk with the caller told otherwise.
///
/// A campaign id or file name that could reach outside those two folders is
/// refused rather than ignored.
#[tauri::command]
async fn campaign_media_delete<R: Runtime>(
    app: AppHandle<R>,
    campaign_id: String,
    file: String,
) -> CliResult {
    let images = match images_dir(&app) {
        Ok(d) => d,
        Err(e) => return CliResult::err(e),
    };
    let media = match media_dir(&app) {
        Ok(d) => d,
        Err(e) => return CliResult::err(e),
    };
    match delete_stored_media(&images, &media, &campaign_id, &file) {
        Ok(from) => CliResult::ok(json!({ "deleted": from.is_some(), "from": from })),
        Err(e) => CliResult::err(e),
    }
}

/// `campaign_media_import` — copy an audio/video file the user picked into the
/// campaign's `media/<campaignId>/` folder **verbatim** (no re-encode: AV is served
/// as-is by the `coilbox://` protocol, which range-serves it for `<video>` seeking).
/// Unlike images, AV is never inlined as a data URI. Returns the bare stored
/// filename to reference as a `{ kind: "file" }` media ref.
#[tauri::command]
async fn campaign_media_import<R: Runtime>(
    app: AppHandle<R>,
    campaign_id: String,
    src_path: String,
) -> CliResult {
    if !valid_id(&campaign_id) {
        return CliResult::err(format!("invalid campaign id: {campaign_id}"));
    }
    // Preserve the source extension (alnum-sanitized) so the protocol's `mime_for`
    // picks the right content type; default to `bin` when there's no usable one.
    let ext: String = Path::new(&src_path)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect::<String>()
        .to_ascii_lowercase();
    let ext = if ext.is_empty() {
        "bin".to_string()
    } else {
        ext
    };
    let dir = match media_dir(&app) {
        Ok(d) => d.join(&campaign_id),
        Err(e) => return CliResult::err(e),
    };
    if let Err(e) = std::fs::create_dir_all(&dir) {
        return CliResult::err(format!("could not create media dir: {e}"));
    }
    let file = format!("{}.{}", uuid::Uuid::new_v4(), ext);
    match std::fs::copy(&src_path, dir.join(&file)) {
        Ok(_) => CliResult::ok(json!({ "file": file })),
        Err(e) => CliResult::err(format!("could not import media: {e}")),
    }
}

/// `campaign_media_import_data`, importing an audio/video clip from a base64
/// `data:` URI (the archive-import path, the frontend reads the clip out of a
/// game archive via unitsync and hands its bytes here). Copied verbatim, like
/// `campaign_media_import`, just sourced from bytes instead of a file path.
/// `ext` is the extension to store it under (no leading dot), sanitized the same
/// way. Returns the bare stored filename.
#[tauri::command]
async fn campaign_media_import_data<R: Runtime>(
    app: AppHandle<R>,
    campaign_id: String,
    data_uri: String,
    ext: String,
) -> CliResult {
    if !valid_id(&campaign_id) {
        return CliResult::err(format!("invalid campaign id: {campaign_id}"));
    }
    let raw = match data_uri_bytes(&data_uri) {
        Some(b) => b,
        None => return CliResult::err("invalid media data URI"),
    };
    let ext: String = ext
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect::<String>()
        .to_ascii_lowercase();
    let ext = if ext.is_empty() {
        "bin".to_string()
    } else {
        ext
    };
    let dir = match media_dir(&app) {
        Ok(d) => d.join(&campaign_id),
        Err(e) => return CliResult::err(e),
    };
    if let Err(e) = std::fs::create_dir_all(&dir) {
        return CliResult::err(format!("could not create media dir: {e}"));
    }
    let file = format!("{}.{}", uuid::Uuid::new_v4(), ext);
    match std::fs::write(dir.join(&file), raw) {
        Ok(()) => CliResult::ok(json!({ "file": file })),
        Err(e) => CliResult::err(format!("could not import media: {e}")),
    }
}

/// `campaign_export` — write a caller-serialized campaign export document to a
/// caller-chosen path (opaque; the frontend builds the export shape and picks the
/// destination via the save dialog).
#[tauri::command]
async fn campaign_export(json: String, dest: String) -> CliResult {
    match std::fs::write(&dest, json) {
        Ok(()) => CliResult::ok(json!({})),
        Err(e) => CliResult::err(format!("could not write campaign export: {e}")),
    }
}

/// `campaign_import` — read a campaign export file the user picked and hand its raw
/// contents back for the frontend to parse and validate.
#[tauri::command]
async fn campaign_import(src: String) -> CliResult {
    match std::fs::read_to_string(&src) {
        Ok(json) => CliResult::ok(json!({ "json": json })),
        Err(e) => CliResult::err(format!("could not read campaign import: {e}")),
    }
}

/// The progress document, or the empty one when there is no file yet. A file
/// that is there and cannot be read is an error, so that it is not taken for a
/// new player's and saved over (issue #6207).
fn read_progress(path: &Path) -> Result<String, String> {
    match std::fs::read_to_string(path) {
        Ok(json) => Ok(json),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(DEFAULT_PROGRESS.to_string()),
        Err(e) => Err(format!("could not read progress.json: {e}")),
    }
}

/// Write `json` beside `path` and then rename it over, so a save that fails part
/// way leaves the earlier version whole. One write runs at a time, because a
/// reloaded page can send a save again while the first is running, and both use
/// the same temporary file (issue #6228).
fn replace_file(path: &Path, json: &str) -> std::io::Result<()> {
    static WRITING: Mutex<()> = Mutex::new(());
    let _writing = WRITING.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let partial = path.with_extension("json.tmp");
    std::fs::File::create(&partial)
        .and_then(|mut file| {
            file.write_all(json.as_bytes())?;
            file.sync_all()
        })
        .and_then(|()| std::fs::rename(&partial, path))
        .inspect_err(|_| {
            let _ = std::fs::remove_file(&partial);
        })
}

fn write_progress(path: &Path, json: &str) -> Result<(), String> {
    replace_file(path, json).map_err(|e| format!("could not write progress: {e}"))
}

/// The progress file's path and its text. A file that cannot be read gives
/// `error` in place of the text, so the message a player gets can still name
/// the file (issue #6228).
fn load_progress(path: &Path) -> serde_json::Value {
    let shown = path.to_string_lossy();
    match read_progress(path) {
        Ok(json) => json!({ "path": shown, "json": json }),
        Err(error) => json!({ "path": shown, "json": null, "error": error }),
    }
}

/// `campaign_progress_load` — the opaque `progress.json`, or an empty default when
/// it doesn't exist yet, with its path. See [`load_progress`].
#[tauri::command]
async fn campaign_progress_load<R: Runtime>(app: AppHandle<R>) -> CliResult {
    match progress_path(&app) {
        Ok(path) => CliResult::ok(load_progress(&path)),
        Err(e) => CliResult::err(e),
    }
}

/// `campaign_progress_save` — persist the opaque progress document.
#[tauri::command]
async fn campaign_progress_save<R: Runtime>(app: AppHandle<R>, json: String) -> CliResult {
    let path = match progress_path(&app) {
        Ok(p) => p,
        Err(e) => return CliResult::err(e),
    };
    match write_progress(&path, &json) {
        Ok(()) => CliResult::ok(json!({})),
        Err(e) => CliResult::err(e),
    }
}

/// The file the mission runtime writes a campaign mission's persistent vars to,
/// in the engine's write directory (issue #5294). Kept in step with
/// `VARS_FILE` in `lua/mission-runtime/luarules/gadgets/coilbox_mission_runtime.lua`.
const MISSION_VARS_FILE: &str = "coilbox-campaign-vars.json";

/// Where the vars file of the launch that wrote `replay` is: the engine writes
/// a replay to `<write dir>/demos/`, so the write directory is two folders up.
fn mission_vars_path(replay: &Path) -> Option<PathBuf> {
    Some(replay.parent()?.parent()?.join(MISSION_VARS_FILE))
}

/// `campaign_mission_vars_read` - the persistent vars file beside the replay a
/// campaign mission just wrote, or `null` when there is none. The frontend
/// checks the launch token inside it.
#[tauri::command]
async fn campaign_mission_vars_read(replay_path: String) -> CliResult {
    let Some(path) = mission_vars_path(Path::new(&replay_path)) else {
        return CliResult::ok(json!({ "json": null }));
    };
    match std::fs::read_to_string(&path) {
        Ok(text) => CliResult::ok(json!({ "json": text })),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            CliResult::ok(json!({ "json": null }))
        }
        Err(e) => CliResult::err(format!("could not read {}: {e}", path.display())),
    }
}

/// Build the plugin. Registered as `"coilbox-campaign"` (crate name minus the
/// `tauri-plugin-` prefix); the frontend invokes `plugin:coilbox-campaign|<cmd>`.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("coilbox-campaign")
        .invoke_handler(tauri::generate_handler![
            campaign_list,
            campaign_save,
            campaign_delete,
            campaign_image_import,
            campaign_image_import_data,
            campaign_image_read,
            campaign_media_delete,
            campaign_media_import,
            campaign_media_import_data,
            campaign_export,
            campaign_import,
            campaign_progress_load,
            campaign_progress_save,
            campaign_mission_vars_read,
            campaign_unit_save,
            campaign_unit_list,
            campaign_unit_delete,
            campaign_units_delete,
            campaign_unit_file_read,
            campaign_unit_file_write,
            campaign_units_copy
        ])
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_missing_progress_file_reads_as_the_empty_document() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("campaign").join("progress.json");
        assert_eq!(read_progress(&path), Ok(DEFAULT_PROGRESS.to_string()));
    }

    #[test]
    fn a_progress_file_that_cannot_be_read_is_an_error() {
        let tmp = tempfile::tempdir().unwrap();
        // A folder exists at the path and cannot be read as a file.
        let path = tmp.path().join("progress.json");
        std::fs::create_dir(&path).unwrap();
        assert!(read_progress(&path).is_err());
    }

    #[test]
    fn a_saved_progress_file_reads_back_with_nothing_left_beside_it() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("campaign").join("progress.json");
        write_progress(&path, "first").unwrap();
        write_progress(&path, "second").unwrap();
        assert_eq!(read_progress(&path), Ok("second".to_string()));
        assert_eq!(
            std::fs::read_dir(path.parent().unwrap()).unwrap().count(),
            1
        );
    }

    #[test]
    fn a_save_that_cannot_write_its_temporary_file_keeps_the_old_progress() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("progress.json");
        std::fs::write(&path, "old").unwrap();
        std::fs::create_dir(tmp.path().join("progress.json.tmp")).unwrap();

        assert!(write_progress(&path, "new").is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "old");
    }

    #[test]
    fn a_save_that_cannot_replace_the_file_leaves_no_temporary_file() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("progress.json");
        std::fs::create_dir(&path).unwrap();

        assert!(write_progress(&path, "new").is_err());
        assert!(!tmp.path().join("progress.json.tmp").exists());
    }

    /// Two copies of one save share a temporary file, so without a lock one
    /// renames it away from under the other (issue #6228).
    #[test]
    fn saves_of_one_file_at_once_all_succeed() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("progress.json");
        let text = "x".repeat(4096);
        std::thread::scope(|scope| {
            let saves: Vec<_> = (0..8)
                .map(|_| scope.spawn(|| (0..50).try_for_each(|_| write_progress(&path, &text))))
                .collect();
            for save in saves {
                assert_eq!(save.join().unwrap(), Ok(()));
            }
        });
        assert_eq!(read_progress(&path), Ok(text));
    }

    #[test]
    fn a_campaign_save_that_fails_keeps_the_earlier_campaign() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("camp-1.json");
        std::fs::write(&path, "old").unwrap();
        // A folder where the temporary file goes stops the save part way.
        std::fs::create_dir(tmp.path().join("camp-1.json.tmp")).unwrap();

        assert!(write_campaign(tmp.path(), "camp-1", "new").is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "old");
    }

    #[test]
    fn a_saved_campaign_leaves_no_temporary_file() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("campaigns");
        write_campaign(&dir, "camp-1", "first").unwrap();
        write_campaign(&dir, "camp-1", "second").unwrap();
        assert_eq!(
            std::fs::read_to_string(dir.join("camp-1.json")).unwrap(),
            "second"
        );
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
    }

    #[test]
    fn a_progress_load_names_its_file_whether_or_not_it_can_be_read() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("progress.json");
        std::fs::write(&path, "text").unwrap();
        assert_eq!(
            load_progress(&path),
            json!({ "path": path.to_string_lossy(), "json": "text" })
        );

        std::fs::remove_file(&path).unwrap();
        std::fs::create_dir(&path).unwrap();
        let load = load_progress(&path);
        assert_eq!(load["path"], json!(path.to_string_lossy()));
        assert_eq!(load["json"], json!(null));
        assert!(load["error"].is_string());
    }

    #[test]
    fn mission_vars_sit_beside_the_demos_folder() {
        let replay = Path::new("/w/demos/20261126_mission.sdfz");
        assert_eq!(
            mission_vars_path(replay),
            Some(PathBuf::from("/w/coilbox-campaign-vars.json"))
        );
    }

    #[test]
    fn valid_id_accepts_charset() {
        assert!(valid_id("abc"));
        assert!(valid_id("Camp-01"));
        assert!(valid_id("0123456789"));
        assert!(valid_id("a-b-c"));
    }

    #[test]
    fn valid_id_rejects_bad_ids() {
        assert!(!valid_id(""));
        assert!(!valid_id("a b"));
        assert!(!valid_id("a/b"));
        assert!(!valid_id("../etc"));
        assert!(!valid_id("a.json"));
        assert!(!valid_id("café"));
    }

    #[test]
    fn read_json_dir_reads_only_json_and_tags_source() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("a.json"), r#"{"id":"a"}"#).unwrap();
        std::fs::write(tmp.path().join("b.json"), r#"{"id":"b"}"#).unwrap();
        std::fs::write(tmp.path().join("notes.txt"), "ignore me").unwrap();

        let mut items = Vec::new();
        read_json_dir(tmp.path(), "local", &mut items);

        assert_eq!(items.len(), 2);
        assert!(items.iter().all(|i| i.source == "local"));
        let mut jsons: Vec<&str> = items.iter().map(|i| i.json.as_str()).collect();
        jsons.sort();
        assert_eq!(jsons, vec![r#"{"id":"a"}"#, r#"{"id":"b"}"#]);
    }

    #[test]
    fn read_json_dir_missing_dir_is_empty() {
        let mut items = Vec::new();
        read_json_dir(Path::new("/no/such/campaign/dir"), "local", &mut items);
        assert!(items.is_empty());
    }

    /// `images/<id>/` and `media/<id>/` under one temp dir, each holding `file`.
    fn media_roots(id: &str, file: &str) -> (tempfile::TempDir, PathBuf, PathBuf) {
        let tmp = tempfile::tempdir().unwrap();
        let images = tmp.path().join("images");
        let media = tmp.path().join("media");
        for root in [&images, &media] {
            std::fs::create_dir_all(root.join(id)).unwrap();
            std::fs::write(root.join(id).join(file), b"bytes").unwrap();
        }
        (tmp, images, media)
    }

    #[test]
    fn delete_stored_media_removes_a_re_encoded_image() {
        let (_tmp, images, media) = media_roots("camp-1", "art.jpg");
        std::fs::remove_file(media.join("camp-1").join("art.jpg")).unwrap();

        assert_eq!(
            delete_stored_media(&images, &media, "camp-1", "art.jpg"),
            Ok(Some("images"))
        );
        assert!(!images.join("camp-1").join("art.jpg").exists());
    }

    /// The case the old `campaign_image_delete` could not reach: a verbatim clip
    /// under `media/`, which is where every voiceover, cutscene and video
    /// panorama lives.
    #[test]
    fn delete_stored_media_removes_a_verbatim_clip() {
        let (_tmp, images, media) = media_roots("camp-1", "intro.mp4");
        std::fs::remove_file(images.join("camp-1").join("intro.mp4")).unwrap();

        assert_eq!(
            delete_stored_media(&images, &media, "camp-1", "intro.mp4"),
            Ok(Some("media"))
        );
        assert!(!media.join("camp-1").join("intro.mp4").exists());
    }

    /// A file that was never there is not an error, but the caller is told so
    /// rather than being handed a success that removed nothing.
    #[test]
    fn delete_stored_media_reports_a_file_that_is_not_there() {
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(
            delete_stored_media(
                &tmp.path().join("images"),
                &tmp.path().join("media"),
                "camp-1",
                "gone.ogg"
            ),
            Ok(None)
        );
    }

    /// Only the campaign's own file goes, whichever folder it was found in.
    #[test]
    fn delete_stored_media_leaves_the_other_campaigns_alone() {
        let (tmp, images, media) = media_roots("camp-1", "art.jpg");
        std::fs::create_dir_all(media.join("camp-2")).unwrap();
        std::fs::write(media.join("camp-2").join("art.jpg"), b"bytes").unwrap();

        delete_stored_media(&images, &media, "camp-1", "art.jpg").unwrap();

        assert!(media.join("camp-2").join("art.jpg").exists());
        assert!(tmp.path().join("media").exists());
    }

    #[test]
    fn delete_stored_media_refuses_an_id_that_is_not_one() {
        let (_tmp, images, media) = media_roots("camp-1", "art.jpg");
        for id in ["", "../camp-1", "camp 1", "camp/1", "café"] {
            assert!(
                delete_stored_media(&images, &media, id, "art.jpg").is_err(),
                "accepted campaign id {id:?}"
            );
        }
    }

    /// The guard is what stops a delete reaching outside the two folders it
    /// owns, so it is asserted against a real file that must survive.
    #[test]
    fn delete_stored_media_refuses_a_name_that_could_escape() {
        let (tmp, images, media) = media_roots("camp-1", "art.jpg");
        let outside = tmp.path().join("keep.json");
        std::fs::write(&outside, b"campaign document").unwrap();

        for file in [
            "",
            "../keep.json",
            "../../keep.json",
            "./art.jpg",
            "sub/art.jpg",
            "camp-1/../../keep.json",
        ] {
            let result = delete_stored_media(&images, &media, "camp-1", file);
            assert!(result.is_err(), "accepted file name {file:?}");
        }
        assert!(outside.exists());
        assert!(images.join("camp-1").join("art.jpg").exists());
    }

    #[cfg(unix)]
    #[test]
    fn delete_stored_media_refuses_an_absolute_path() {
        let (tmp, images, media) = media_roots("camp-1", "art.jpg");
        let outside = tmp.path().join("keep.json");
        std::fs::write(&outside, b"campaign document").unwrap();

        let absolute = outside.to_string_lossy().to_string();
        assert!(delete_stored_media(&images, &media, "camp-1", &absolute).is_err());
        assert!(outside.exists());
    }

    #[test]
    fn read_json_dir_merges_local_then_bundled() {
        let local = tempfile::tempdir().unwrap();
        let bundled = tempfile::tempdir().unwrap();
        std::fs::write(local.path().join("one.json"), r#"{"n":1}"#).unwrap();
        std::fs::write(bundled.path().join("two.json"), r#"{"n":2}"#).unwrap();

        let mut items = Vec::new();
        read_json_dir(local.path(), "local", &mut items);
        read_json_dir(bundled.path(), "bundled", &mut items);

        assert_eq!(items.len(), 2);
        assert_eq!(items[0].source, "local");
        assert_eq!(items[1].source, "bundled");
    }
}
