//! Skin storage plugin (Rust half). A skin is a package that changes how
//! Coilbox looks. This crate installs one from a zip file, lists the installed
//! ones, reads their pages and removes them. It fetches nothing: the frontend
//! downloads a zip from GitHub into `<cache_dir>/skin-download/` and hands it
//! over. It does not judge what is in a skin: the frontend does that between
//! `skin_stage` and `skin_commit` (see `src/skins/readSkin.ts`).
//!
//! The layout under `<data_dir>/skins/` and the shape of `index.json` are in
//! `store.rs`. The `coilbox://` asset protocol serves an installed skin's files
//! from `skin/<id>/` and a staged one's from `skinstaging/<token>/`. A skin
//! added from a folder, or bundled by a distribution under `.coilbox/skins/`, is
//! read where it is, and [`folder_file`] tells the protocol where.
//!
//! Registered as `"coilbox-skins"`. The frontend invokes
//! `plugin:coilbox-skins|<cmd>`.

mod store;

pub use store::{folder_file, FolderFile};

use picoframe_core::CliResult;
use serde_json::json;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use tauri::{
    plugin::{Builder, TauriPlugin},
    AppHandle, Runtime,
};

/// Held while a command changes the skins folder. Two commands at once could
/// otherwise each rewrite `index.json` and lose the other's change.
static CHANGES: Mutex<()> = Mutex::new(());

fn lock() -> MutexGuard<'static, ()> {
    CHANGES.lock().expect("skins lock poisoned")
}

/// `.coilbox/skins`, where a distribution bundles skins. None unless portable.
pub fn bundled_dir() -> Option<PathBuf> {
    coilbox_portable::portable_root().map(|root| root.join("skins"))
}

/// `<data_dir>/skins`. It is in the data folder, not in a distribution's
/// `.coilbox`, so changing skins cannot move settings or logins.
fn skins_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(coilbox_portable::data_dir(app)?.join("skins"))
}

fn cache_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    coilbox_portable::cache_dir(app)
}

/// `skin_download_prepare`: an empty folder to download a zip into, and the
/// largest size a skin may be, as `{ dir, maxBytes }`.
#[tauri::command]
async fn skin_download_prepare<R: Runtime>(app: AppHandle<R>) -> CliResult {
    let dir = cache_dir(&app).and_then(|cache| {
        let _lock = lock();
        store::empty_downloads(&cache)
    });
    match dir {
        Ok(dir) => CliResult::ok(json!({
            "dir": dir,
            "maxBytes": coilbox_unzip::MAX_UNPACKED_BYTES,
        })),
        Err(e) => CliResult::err(e),
    }
}

/// `skin_list`: the installed skins and the folders a distribution bundles, as
/// `{ items, bundled }`.
#[tauri::command]
async fn skin_list<R: Runtime>(app: AppHandle<R>) -> CliResult {
    match skins_dir(&app).and_then(|dir| store::list(&dir)) {
        Ok(items) => CliResult::ok(json!({
            "items": items,
            "bundled": store::list_bundled(bundled_dir().as_deref()),
        })),
        Err(e) => CliResult::err(e),
    }
}

/// `skin_stage`: unpack the zip at `path` into staging. The answer is
/// `{ token, json, files, texts, skipped }`, and `json`, `files` and `texts`
/// are what the frontend's `readSkin` takes. Nothing is installed until
/// `skin_commit`. A zip downloaded into `skin_download_prepare`'s folder is
/// deleted afterwards.
#[tauri::command]
async fn skin_stage<R: Runtime>(app: AppHandle<R>, path: String) -> CliResult {
    let staged = skins_dir(&app).and_then(|dir| {
        let _lock = lock();
        store::stage(Path::new(&path), &dir, coilbox_unzip::Limits::DEFAULT)
    });
    if let Ok(cache) = cache_dir(&app) {
        store::delete_download(&cache, Path::new(&path));
    }
    match staged {
        Ok(staged) => CliResult::ok(json!(staged)),
        Err(e) => CliResult::err(e),
    }
}

/// `skin_stage_folder`: read the skin folder at `path` in place, for a person
/// writing a skin. The answer has `skin_stage`'s shape, and nothing is copied.
/// `skin_commit` with its token records the folder as the skin's source.
#[tauri::command]
async fn skin_stage_folder<R: Runtime>(app: AppHandle<R>, path: String) -> CliResult {
    let staged = skins_dir(&app).and_then(|dir| {
        let _lock = lock();
        store::stage_folder(Path::new(&path), &dir)
    });
    match staged {
        Ok(staged) => CliResult::ok(json!(staged)),
        Err(e) => CliResult::err(e),
    }
}

/// `skin_commit`: install a staged skin, recording `agreed` as what the player
/// agreed to and `source` as where it came from, a zip file when absent. The
/// answer is the new `index.json` entry.
#[tauri::command]
async fn skin_commit<R: Runtime>(
    app: AppHandle<R>,
    token: String,
    agreed: store::Contents,
    source: Option<store::Source>,
) -> CliResult {
    let entry = skins_dir(&app).and_then(|dir| {
        let _lock = lock();
        store::commit(&dir, &token, agreed, source.unwrap_or_default())
    });
    match entry {
        Ok(entry) => CliResult::ok(json!(entry)),
        Err(e) => CliResult::err(e),
    }
}

/// `skin_discard`: throw away a staged skin.
#[tauri::command]
async fn skin_discard<R: Runtime>(app: AppHandle<R>, token: String) -> CliResult {
    let done = skins_dir(&app).and_then(|dir| {
        let _lock = lock();
        store::discard(&dir, &token)
    });
    match done {
        Ok(()) => CliResult::ok(json!({})),
        Err(e) => CliResult::err(e),
    }
}

/// `skin_remove`: remove an installed skin.
#[tauri::command]
async fn skin_remove<R: Runtime>(app: AppHandle<R>, id: String) -> CliResult {
    let done = skins_dir(&app).and_then(|dir| {
        let _lock = lock();
        store::remove(&dir, &id)
    });
    match done {
        Ok(()) => CliResult::ok(json!({})),
        Err(e) => CliResult::err(e),
    }
}

/// `skin_update`: install the staged skin `token` as a new version of the skin
/// `id`. `agreed` is null when the new version asks for nothing the player has
/// not agreed to. With `trial` the old version stays until `skin_settle`. The
/// answer is the new version's `index.json` entry.
#[tauri::command]
async fn skin_update<R: Runtime>(
    app: AppHandle<R>,
    token: String,
    id: String,
    agreed: Option<store::Contents>,
    source: store::Source,
    trial: bool,
) -> CliResult {
    let entry = skins_dir(&app).and_then(|dir| {
        let _lock = lock();
        store::update(&dir, &token, &id, agreed, source, trial)
    });
    match entry {
        Ok(entry) => CliResult::ok(json!(entry)),
        Err(e) => CliResult::err(e),
    }
}

/// `skin_settle`: finish each update that went on trial and is no longer on
/// trial, keeping the version `kept` names and deleting the other.
#[tauri::command]
async fn skin_settle<R: Runtime>(app: AppHandle<R>, kept: Option<String>) -> CliResult {
    let trial = TRIAL.lock().expect("trial lock poisoned").clone();
    let done = skins_dir(&app).and_then(|dir| {
        let _lock = lock();
        store::settle(&dir, kept.as_deref(), trial.as_deref())
    });
    match done {
        Ok(()) => CliResult::ok(json!({})),
        Err(e) => CliResult::err(e),
    }
}

/// `skin_auto_update`: turn the auto-update switch of the skin `id` on or off.
/// The answer is its `index.json` entry.
#[tauri::command]
async fn skin_auto_update<R: Runtime>(app: AppHandle<R>, id: String, on: bool) -> CliResult {
    let entry = skins_dir(&app).and_then(|dir| {
        let _lock = lock();
        store::set_auto_update(&dir, &id, on)
    });
    match entry {
        Ok(entry) => CliResult::ok(json!(entry)),
        Err(e) => CliResult::err(e),
    }
}

/// `skin_pages`: the Markdown pages of the installed or bundled skin `id`, as
/// `{ pages: [{ path, content }] }`, the shape `profile_pages` answers with.
#[tauri::command]
async fn skin_pages<R: Runtime>(app: AppHandle<R>, id: String) -> CliResult {
    match skins_dir(&app).and_then(|dir| store::pages(&dir, bundled_dir().as_deref(), &id)) {
        Ok(pages) => CliResult::ok(json!({ "pages": pages })),
        Err(e) => CliResult::err(e),
    }
}

/// `skin_read`: the files of the installed or bundled skin `id`, as `{ json, files, texts }`,
/// so the frontend's `readSkin` can check it again before applying it.
#[tauri::command]
async fn skin_read<R: Runtime>(app: AppHandle<R>, id: String) -> CliResult {
    match skins_dir(&app).and_then(|dir| store::read(&dir, bundled_dir().as_deref(), &id)) {
        Ok(skin) => CliResult::ok(json!(skin)),
        Err(e) => CliResult::err(e),
    }
}

/// The skin on trial: an installed skin's id or `standard`. Held for the life of
/// the process and never written to disk, so restarting Coilbox ends the trial.
static TRIAL: Mutex<Option<String>> = Mutex::new(None);

/// Put `id` on trial, or end the trial when it is `None`.
fn set_trial(slot: &Mutex<Option<String>>, id: Option<String>) -> Result<(), String> {
    if let Some(id) = &id {
        if !coilbox_portable::valid_id(id) {
            return Err(format!("invalid skin id: {id}"));
        }
    }
    *slot.lock().expect("trial lock poisoned") = id;
    Ok(())
}

/// `skin_trial_set`: put the skin `id` on trial, or end the trial when `id` is
/// null. The page reloads afterwards to apply it.
#[tauri::command]
async fn skin_trial_set(id: Option<String>) -> CliResult {
    match set_trial(&TRIAL, id) {
        Ok(()) => CliResult::ok(json!({})),
        Err(e) => CliResult::err(e),
    }
}

/// `skin_trial_get`: the skin on trial, as `{ id }`, with `id` null when none is.
#[tauri::command]
async fn skin_trial_get() -> CliResult {
    let id = TRIAL.lock().expect("trial lock poisoned").clone();
    CliResult::ok(json!({ "id": id }))
}

/// Build the plugin. Registered as `"coilbox-skins"`.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("coilbox-skins")
        .invoke_handler(tauri::generate_handler![
            skin_download_prepare,
            skin_list,
            skin_stage,
            skin_stage_folder,
            skin_commit,
            skin_discard,
            skin_remove,
            skin_update,
            skin_settle,
            skin_auto_update,
            skin_pages,
            skin_read,
            skin_trial_set,
            skin_trial_get
        ])
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_trial_holds_one_valid_id_until_it_ends() {
        let slot = Mutex::new(None);
        set_trial(&slot, Some("standard".into())).unwrap();
        assert_eq!(slot.lock().unwrap().as_deref(), Some("standard"));
        assert!(set_trial(&slot, Some("../x".into())).is_err());
        assert_eq!(slot.lock().unwrap().as_deref(), Some("standard"));
        set_trial(&slot, None).unwrap();
        assert_eq!(*slot.lock().unwrap(), None);
    }
}
