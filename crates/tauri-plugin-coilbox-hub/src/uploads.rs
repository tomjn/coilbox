//! Sending a map or game archive to a hub mirror (issue #5258).
//!
//! The transfer itself, its steps and everything it can end with are in
//! `coilbox-hub-client`, so the command line replay runner sends the same way.
//! The types it answers with are re-exported here. This module is the part
//! that belongs to the app: consent, the signed in token, the list of uploads
//! under way and the event that announces changes.
//!
//! # Who owns the transfer
//!
//! The Rust side does, not the page. [`begin`] returns at once and the transfer
//! runs as a task on the app's own runtime, so leaving the page that started
//! it changes nothing. The page finds the upload again by asking [`list`], and
//! hears about changes through the [`EVENT`] event, which carries the same
//! [`UploadState`] [`list`] answers with. A `tauri::ipc::Channel` was not used
//! because it belongs to the page that opened it.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use tauri::{AppHandle, Emitter as _, Runtime};

use crate::auth;
use crate::consent::AssetUploadConsent;
use crate::endpoint::api_url;

use coilbox_hub_client::uploads::{
    check_size, run, track_uploads_path, Env, Pacing, Sending, Stop, TokenFuture,
    REPLAY_UPLOADS_PATH, UPLOADS_PATH,
};
pub use coilbox_hub_client::uploads::{
    hash_file, ArchiveFacts, ArchiveKind, Duplicate, LobbyAddress, Outcome, Phase, ReplayRequest,
    Source, TrackRequest, UploadState,
};

pub mod analysis;
pub mod stats;
#[cfg(test)]
mod tests;

/// The event every change to an upload is announced on, carrying an
/// [`UploadState`].
pub const EVENT: &str = "coilbox-hub://archive-upload";

struct Entry {
    state: UploadState,
    cancel: Arc<AtomicBool>,
}

/// Every upload this run of the app has started, by op id. Finished ones stay
/// so a page opened afterwards can still read how it ended. A new send of the
/// same archive to the same hub replaces the old entry.
fn registry() -> &'static Mutex<HashMap<String, Entry>> {
    static REG: OnceLock<Mutex<HashMap<String, Entry>>> = OnceLock::new();
    REG.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Start sending an archive, unless the same archive is already on its way.
///
/// Answers as soon as the transfer is running. `consent` is the proof that the
/// user pressed "Send to hub" for this map or game, or has the uploads switch
/// on. It is checked here and not again, the way the other send paths do it:
/// the proof is that the user had agreed when the operation began.
pub fn begin<R: Runtime>(
    app: AppHandle<R>,
    hub_url: String,
    path: PathBuf,
    facts: ArchiveFacts,
    consent: &AssetUploadConsent,
) -> Result<UploadState, String> {
    api_url(&hub_url, UPLOADS_PATH, "Sending an archive to the hub")?;
    match (facts.kind, facts.shortname.as_deref()) {
        (ArchiveKind::Map, _) => consent.admits_maps([facts.internal_name.as_str()])?,
        (ArchiveKind::Game, shortname) => consent.admits_game(shortname.unwrap_or_default())?,
        (ArchiveKind::Engine, _) => consent.admits_engine(&facts.filename)?,
        (ArchiveKind::Replay | ArchiveKind::Track, _) => {
            return Err(
                "A replay or a track is sent through its own route, not as an archive.".to_owned(),
            )
        }
    }
    check_size(&path, facts.size, "archive")?;
    let state = fresh_state(
        &hub_url,
        facts.filename.clone(),
        facts.kind,
        &facts.sha256,
        facts.size,
    )?;
    start(app, path, Owned::Archive(facts), state)
}

/// Start sending a replay, unless the same replay is already on its way
/// (issue #5493).
///
/// `request` carries the file's hash and size, which the command worked out
/// from the file, and the summary the webview read. `consent` must come from
/// the grant a press of the replay's send button opened, or from the switch
/// that sends finished matches (issue #5494). The uploads switch is about
/// pictures and never admits a replay.
pub fn begin_replay<R: Runtime>(
    app: AppHandle<R>,
    hub_url: String,
    path: PathBuf,
    request: ReplayRequest,
    consent: &AssetUploadConsent,
) -> Result<UploadState, String> {
    api_url(&hub_url, REPLAY_UPLOADS_PATH, "Sending a replay to the hub")?;
    consent.admits_replay(&request.game_id)?;
    check_size(&path, request.size, "replay")?;
    let filename = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| format!("{}.sdfz", request.game_id));
    let state = fresh_state(
        &hub_url,
        filename,
        ArchiveKind::Replay,
        &request.sha256,
        request.size,
    )?;
    start(app, path, Owned::Replay(request), state)
}

/// Start sending a replay's recorded track (issue #5495), unless the same track
/// is already on its way.
///
/// `request` carries the track file's hash and size and the format version its
/// header holds. The file is sent as it was stored. `consent` must come from
/// the grant a press of the track's send button opened, or from the switch
/// that sends finished matches.
pub fn begin_track<R: Runtime>(
    app: AppHandle<R>,
    hub_url: String,
    path: PathBuf,
    request: TrackRequest,
    consent: &AssetUploadConsent,
) -> Result<UploadState, String> {
    api_url(
        &hub_url,
        &track_uploads_path(&request.game_id),
        "Sending a track to the hub",
    )?;
    consent.admits_track(&request.game_id)?;
    check_size(&path, request.size, "track")?;
    let state = UploadState::for_track(op_id()?, &hub_url, &request);
    start(app, path, Owned::Track(request), state)
}

/// What [`start`] hands the task, which outlives the command.
enum Owned {
    Archive(ArchiveFacts),
    Replay(ReplayRequest),
    Track(TrackRequest),
}

/// A fresh op id for a new upload.
fn op_id() -> Result<String, String> {
    coilbox_oauth::random_token(16).map_err(|e| e.to_string())
}

/// A new upload's first state, under a fresh op id.
fn fresh_state(
    hub_url: &str,
    filename: String,
    kind: ArchiveKind,
    sha256: &str,
    size: u64,
) -> Result<UploadState, String> {
    Ok(UploadState::fresh(
        op_id()?,
        hub_url,
        filename,
        kind,
        sha256,
        size,
    ))
}

/// Run the transfer on the app's runtime, unless the same file to the same hub
/// is already on its way.
fn start<R: Runtime>(
    app: AppHandle<R>,
    path: PathBuf,
    owned: Owned,
    state: UploadState,
) -> Result<UploadState, String> {
    let cancel = Arc::new(AtomicBool::new(false));
    if let Some(running) = claim(&state, &cancel) {
        return Ok(running);
    }

    let hub_url = state.hub_url.clone();
    let announce = app.clone();
    let report_id = state.op_id.clone();
    let started = state.clone();
    tauri::async_runtime::spawn(async move {
        let token = signed_in_token(hub_url.clone());
        let report = move |state: &UploadState| {
            update(&report_id, state);
            let _ = announce.emit(EVENT, state);
        };
        let env = Env {
            hub_url: &hub_url,
            token: &token,
            pacing: Pacing::REAL,
            cancel: &cancel,
            report: &report,
        };
        let sending = match &owned {
            Owned::Archive(facts) => Sending::Archive(facts),
            Owned::Replay(request) => Sending::Replay(request),
            Owned::Track(request) => Sending::Track(request),
        };
        run(&env, started, &path, &sending).await;
    });
    Ok(state)
}

/// The signed in user's bearer token for this hub, asked for afresh each time.
fn signed_in_token(hub_url: String) -> impl Fn() -> TokenFuture + Send + Sync {
    move || -> TokenFuture {
        let hub = hub_url.clone();
        Box::pin(async move {
            auth::access_token(&hub).await.map_err(|e| {
                let code = if e.needs_sign_in() {
                    "unauthorised"
                } else {
                    "unreachable"
                };
                Stop::local(code, auth::explain(&e, &hub))
            })
        })
    }
}

/// Record a new upload, unless the same archive to the same hub is already
/// running. Answers the running one in that case, so a page that lost track of
/// it and pressed the button again finds it.
fn claim(state: &UploadState, cancel: &Arc<AtomicBool>) -> Option<UploadState> {
    let mut registry = registry().lock().unwrap();
    if let Some(running) = registry.values().find(|entry| {
        entry.state.sha256 == state.sha256
            && entry.state.hub_url == state.hub_url
            && entry.state.phase != Phase::Done
    }) {
        return Some(running.state.clone());
    }
    registry.retain(|_, entry| {
        entry.state.sha256 != state.sha256 || entry.state.hub_url != state.hub_url
    });
    registry.insert(
        state.op_id.clone(),
        Entry {
            state: state.clone(),
            cancel: cancel.clone(),
        },
    );
    None
}

fn update(op_id: &str, state: &UploadState) {
    if let Some(entry) = registry().lock().unwrap().get_mut(op_id) {
        entry.state = state.clone();
    }
}

/// Every upload this run of the app has started.
pub fn list() -> Vec<UploadState> {
    registry()
        .lock()
        .unwrap()
        .values()
        .map(|entry| entry.state.clone())
        .collect()
}

/// Stop an upload by its op id. A no-op for an unknown or finished one.
pub fn cancel(op_id: &str) {
    if let Some(entry) = registry().lock().unwrap().get(op_id) {
        entry.cancel.store(true, Ordering::Relaxed);
    }
}
