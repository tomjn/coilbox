//! Skin storage plugin (Rust half). A skin is a package that changes how
//! Coilbox looks. This crate installs one from a zip file, lists the installed
//! ones, reads their pages and removes them. It does not judge what is in a skin: the frontend
//! does that between `skin_stage` and `skin_commit` (see
//! `src/skins/readSkin.ts`).
//!
//! The layout under `<data_dir>/skins/` and the shape of `index.json` are in
//! `store.rs`. The `coilbox://` asset protocol serves an installed skin's files
//! from `skin/<id>/` and a staged one's from `skinstaging/<token>/`.
//!
//! Registered as `"coilbox-skins"`. The frontend invokes
//! `plugin:coilbox-skins|<cmd>`.

mod store;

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

/// `<data_dir>/skins`. It is in the data folder, not in a distribution's
/// `.coilbox`, so changing skins cannot move settings or logins.
fn skins_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(coilbox_portable::data_dir(app)?.join("skins"))
}

/// `skin_list`: the installed skins, as `{ items }`.
#[tauri::command]
async fn skin_list<R: Runtime>(app: AppHandle<R>) -> CliResult {
    match skins_dir(&app).and_then(|dir| store::list(&dir)) {
        Ok(items) => CliResult::ok(json!({ "items": items })),
        Err(e) => CliResult::err(e),
    }
}

/// `skin_stage`: unpack the zip at `path` into staging. The answer is
/// `{ token, json, files, texts, skipped }`, and `json`, `files` and `texts`
/// are what the frontend's `readSkin` takes. Nothing is installed until
/// `skin_commit`.
#[tauri::command]
async fn skin_stage<R: Runtime>(app: AppHandle<R>, path: String) -> CliResult {
    let staged = skins_dir(&app).and_then(|dir| {
        let _lock = lock();
        store::stage(Path::new(&path), &dir, coilbox_unzip::Limits::DEFAULT)
    });
    match staged {
        Ok(staged) => CliResult::ok(json!(staged)),
        Err(e) => CliResult::err(e),
    }
}

/// `skin_commit`: install a staged skin, recording `agreed` as what the player
/// agreed to. The answer is the new `index.json` entry.
#[tauri::command]
async fn skin_commit<R: Runtime>(
    app: AppHandle<R>,
    token: String,
    agreed: store::Contents,
) -> CliResult {
    let entry = skins_dir(&app).and_then(|dir| {
        let _lock = lock();
        store::commit(&dir, &token, agreed)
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

/// `skin_pages`: the Markdown pages of the installed skin `id`, as
/// `{ pages: [{ path, content }] }`, the shape `profile_pages` answers with.
#[tauri::command]
async fn skin_pages<R: Runtime>(app: AppHandle<R>, id: String) -> CliResult {
    match skins_dir(&app).and_then(|dir| store::pages(&dir, &id)) {
        Ok(pages) => CliResult::ok(json!({ "pages": pages })),
        Err(e) => CliResult::err(e),
    }
}

/// Build the plugin. Registered as `"coilbox-skins"`.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("coilbox-skins")
        .invoke_handler(tauri::generate_handler![
            skin_list,
            skin_stage,
            skin_commit,
            skin_discard,
            skin_remove,
            skin_pages
        ])
        .build()
}
