//! Coilbox hub account (Rust half).
//!
//! Twelve commands: four about signing in to the hub and who is signed in, one that publishes as
//! them, one that adds a widget listing ([`widgets`], issue #5553), three about sending pictures made from local archives, two about
//! sending what coilbox read out of a map ([`maps`], issue #1736) and one about
//! sending what it read out of a game ([`games`], issue #1875). None of them
//! hands a token out. Registered as `"coilbox-hub"`, so the frontend invokes
//! `plugin:coilbox-hub|<cmd>`. The flow they sit on is [`auth`], and the request
//! that uses its token is [`publish`].
//!
//! [`have`] is the first call the upload path makes, and it has two callers. The
//! upload asks for itself, before it sends anything, and the webview asks through
//! `hub_assets_have` before it *makes* anything, which is the only way a render's
//! check can come first (issue #1636).
//!
//! [`consent`] is what stands in front of it. Sending pictures made from local game
//! files to a public gallery is off until the user turns it on, and that check reads
//! the setting off disk here rather than trusting an argument. Anything that uploads
//! takes the proof it hands back.
//!
//! [`uploads`] sends a whole map or game archive to one of the hub's mirrors
//! (issue #5258). It is the only module here whose work outlives the command that
//! started it.
//!
//! Every command takes the hub address rather than knowing one. It is a user
//! setting layered over a distribution profile's own (`src/hub/config.ts`), so the
//! frontend is the only place that can resolve it.

pub mod auth;
pub mod claims;
pub mod consent;
mod endpoint;
pub mod games;
pub mod have;
pub mod maps;
pub mod publish;
pub mod skins;
#[cfg(test)]
mod testing;
pub mod upload;
pub mod uploads;
pub mod widgets;

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use picoframe_core::CliResult;
use serde_json::{json, Value};
use tauri::{
    ipc::Channel,
    plugin::{Builder, TauriPlugin},
    AppHandle, Runtime,
};

use upload::{AssetUpload, AssetUploadProgress};

/// `hub_providers`: which providers a hub offers to sign in with, in the order
/// to offer them. Read from the hub on every call, so a provider the hub adds
/// shows up without a release.
#[tauri::command]
async fn hub_providers(hub_url: String) -> CliResult {
    match auth::providers(&hub_url).await {
        Ok(providers) => CliResult::ok(json!({ "providers": providers })),
        Err(e) => CliResult::err(auth::explain(&e, &hub_url)),
    }
}

/// `hub_sign_in`: sign in to a hub with one of the providers `hub_providers`
/// listed, through the system browser.
///
/// Resolves only once the user has finished there, which can take a minute, and
/// fails if they never do. What comes back is who signed in. The refresh token goes
/// to the OS keychain and the access token stays in memory on the Rust side, so no
/// token crosses this boundary.
///
/// `problem` beside the account is a sign-in that worked but was not kept, most
/// often a keychain that did not answer inside its deadline (issue #1469). It is
/// not an error, because the session is signed in either way, and it is not
/// nothing, because the next run may not be.
#[tauri::command]
async fn hub_sign_in(hub_url: String, provider: String) -> CliResult {
    let open =
        |url: &str| tauri_plugin_opener::open_url(url, None::<&str>).map_err(|e| e.to_string());
    match auth::sign_in(&hub_url, &provider, open).await {
        Ok(signed_in) => CliResult::ok(json!({
            "account": signed_in.identity,
            "problem": signed_in.problem,
        })),
        Err(e) => CliResult::err(auth::explain(&e, &hub_url)),
    }
}

/// `hub_sign_out`: end the session on the hub, then forget this machine's sign-in.
///
/// Asking the hub is best effort. A hub that cannot be reached, answers with an
/// error or lists no logout route still ends in a local sign-out, so nobody is left
/// signed in because they are offline (issue #5278).
///
/// It always answers. The keychain delete has a deadline (issue #1469), so a
/// permission prompt nobody clicks ends the sign-out with words rather than
/// leaving the button spinning for the rest of the session.
#[tauri::command]
async fn hub_sign_out(hub_url: String) -> CliResult {
    match auth::sign_out(&hub_url).await {
        Ok(()) => CliResult::ok(json!({})),
        Err(e) => CliResult::err(auth::explain(&e, &hub_url)),
    }
}

/// `hub_account`: who is signed in to a hub, if anybody.
///
/// `signedIn` and `problem` are separate answers because the two ways this goes
/// wrong need different words. A refresh token the project has thrown away means
/// signed out, and the user has to go through the browser again. A hub nobody can
/// reach means nothing at all about the sign-in, and telling somebody on a flaky
/// connection that they have been signed out would be a lie.
///
/// The first call after a restart costs one refresh, because the name arrives
/// beside the token and there is nothing on disk that remembers it.
///
/// It always answers. The keychain read it starts with has a deadline (issue
/// #1456), so a prompt nobody has clicked ends as an error the reader can act on
/// rather than a command that stays pending for the rest of the session.
#[tauri::command]
async fn hub_account(hub_url: String) -> CliResult {
    let answer = |signed_in: bool, account: Value, problem: Value| {
        CliResult::ok(json!({
            "signedIn": signed_in,
            "account": account,
            "problem": problem,
        }))
    };
    match auth::signed_in(&hub_url).await {
        Err(e) => return CliResult::err(auth::explain(&e, &hub_url)),
        Ok(false) => return answer(false, Value::Null, Value::Null),
        Ok(true) => {}
    }
    if let Some(identity) = auth::cached_identity(&hub_url) {
        return answer(true, json!(identity), Value::Null);
    }
    // Nothing known yet, so the stored token is spent on finding out, both the
    // provider's name that comes back beside it and the name set on the hub.
    match auth::access_token(&hub_url).await {
        Ok(token) => {
            auth::fetch_display_name(&hub_url, &token).await;
            match auth::cached_identity(&hub_url) {
                Some(identity) => answer(true, json!(identity), Value::Null),
                None => answer(true, Value::Null, Value::Null),
            }
        }
        Err(e) if e.needs_sign_in() => {
            answer(false, Value::Null, json!(auth::explain(&e, &hub_url)))
        }
        Err(e) => answer(true, Value::Null, json!(auth::explain(&e, &hub_url))),
    }
}

/// `hub_can_upload_engines`: whether whoever is signed in may upload engine
/// builds, read fresh from the hub's profile. `allowed` is false when nobody is
/// signed in. The hub refuses an upload from anyone else anyway, so this only
/// decides whether the upload button is shown.
#[tauri::command]
async fn hub_can_upload_engines(hub_url: String) -> CliResult {
    profile_grant(
        &hub_url,
        "can_upload_engines",
        "Checking whether you can upload engines",
    )
    .await
}

/// `hub_can_seed_replays`: whether whoever is signed in may send replays of
/// matches they did not play or watch, read fresh from the hub's profile.
/// `allowed` is false when nobody is signed in. The hub refuses such a replay
/// from anyone else anyway, so this only decides whether the send is offered.
#[tauri::command]
async fn hub_can_seed_replays(hub_url: String) -> CliResult {
    profile_grant(
        &hub_url,
        "can_seed_replays",
        "Checking whether you can send other people's replays",
    )
    .await
}

/// One grant from the signed in person's hub profile, answered as `allowed`.
async fn profile_grant(hub_url: &str, field: &str, doing: &str) -> CliResult {
    let allowed = |allowed: bool| CliResult::ok(json!({ "allowed": allowed }));
    match auth::signed_in(hub_url).await {
        Err(e) => return CliResult::err(auth::explain(&e, hub_url)),
        Ok(false) => return allowed(false),
        Ok(true) => {}
    }
    let token = match auth::access_token(hub_url).await {
        Ok(token) => token,
        Err(e) if e.needs_sign_in() => return allowed(false),
        Err(e) => return CliResult::err(auth::explain(&e, hub_url)),
    };
    match auth::fetch_grant(hub_url, &token, field, doing).await {
        Ok(granted) => allowed(granted),
        Err(said) => CliResult::err(said),
    }
}

/// `hub_publish`: publish a share code to a hub, as whoever is signed in.
///
/// The request is made here because the access token is here. What comes back is
/// the hub's own answer, `status` and `body`, rather than a verdict: which status
/// means what is the hub's API talking, and `src/hub/publish.ts` already owns that
/// vocabulary for the read side. An error is only for what the frontend cannot see
/// for itself - no usable sign-in, or the hub never answering.
#[tauri::command]
async fn hub_publish(
    hub_url: String,
    code: String,
    title: String,
    description: String,
    tags: Vec<String>,
) -> CliResult {
    let publication = publish::Publication {
        code,
        title,
        description,
        tags,
    };
    match publish::publish(&hub_url, &publication).await {
        Ok(answer) => CliResult::ok(json!({
            "status": answer.status,
            "body": answer.body.unwrap_or(Value::Null),
        })),
        Err(said) => CliResult::err(said),
    }
}

/// `hub_publish_widget`: add a listing for a widget its author hosts, as whoever
/// is signed in (issue #5553). Answers the hub's `status` and `body`, as
/// `hub_publish` does.
#[tauri::command]
async fn hub_publish_widget(hub_url: String, listing: widgets::Listing) -> CliResult {
    match widgets::add(&hub_url, &listing).await {
        Ok(answer) => CliResult::ok(json!({
            "status": answer.status,
            "body": answer.body.unwrap_or(Value::Null),
        })),
        Err(said) => CliResult::err(said),
    }
}

/// `hub_publish_skin`: add a listing for the skin in a GitHub repo, as whoever
/// is signed in (issue #5805). Answers the hub's `status` and `body`, as
/// `hub_publish` does.
#[tauri::command]
async fn hub_publish_skin(hub_url: String, repo: String) -> CliResult {
    match skins::add(&hub_url, &skins::Listing { repo }).await {
        Ok(answer) => CliResult::ok(json!({
            "status": answer.status,
            "body": answer.body.unwrap_or(Value::Null),
        })),
        Err(said) => CliResult::err(said),
    }
}

/// `hub_claim_player_page`: claim a player's hub page for the lobby account the
/// user is signed in as, as whoever is signed in to the hub (issue #5580).
/// Answers the hub's `status` and `body`, as `hub_publish` does.
#[tauri::command]
async fn hub_claim_player_page(hub_url: String, claim: claims::Claim) -> CliResult {
    match claims::claim(&hub_url, &claim).await {
        Ok(answer) => CliResult::ok(json!({
            "status": answer.status,
            "body": answer.body.unwrap_or(Value::Null),
        })),
        Err(said) => CliResult::err(said),
    }
}

/// `hub_assets_have`: ask the hub which of these pictures it still wants.
///
/// The same check [`upload::upload_all`] makes for itself, exposed because the
/// webview has to be able to ask *before* it makes a picture (issue #1636). A
/// render is drawn in the webview and its `source_hash` is over the model rather
/// than the pixels, so `unitsync_unit_render_keys` can name one without drawing
/// it. Asking here is what turns that into a saved render, and rendering to find
/// out the hub already had it is the cost the whole design exists to avoid.
///
/// The consent check runs here for the same reason it runs on the upload: this
/// spends the hub's request allowance as the signed-in account, so it is not
/// something a webview gets to start without the user having agreed to it.
///
/// Keys the hub cannot answer are refused before anything is sent, so a typo
/// costs nothing. Answers come back in the order the keys were given.
#[tauri::command]
async fn hub_assets_have<R: Runtime>(
    app: AppHandle<R>,
    hub_url: String,
    keys: Vec<have::AssetKey>,
    grant: Option<String>,
) -> CliResult {
    let consent = match consent::AssetUploadConsent::check(&app, grant.as_deref()) {
        Ok(consent) => consent,
        Err(refused) => return CliResult::err(refused),
    };
    match have::have(&hub_url, &keys, &consent).await {
        Ok(results) => CliResult::ok(json!({ "results": results })),
        Err(said) => CliResult::err(said),
    }
}

/// Maps a caller-supplied op id to the flag its run polls, so `hub_upload_cancel`
/// can stop an upload somebody else started. The same shape as the downloads
/// plugin's registry, minus its child process slot: there is no child here.
fn cancel_registry() -> &'static Mutex<HashMap<String, Arc<AtomicBool>>> {
    static REG: OnceLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = OnceLock::new();
    REG.get_or_init(|| Mutex::new(HashMap::new()))
}

/// The flag for a run. Registered when the caller supplied an `op_id`, so
/// `hub_upload_cancel` can find it, and standalone otherwise.
fn cancel_slot(op_id: &Option<String>) -> Arc<AtomicBool> {
    let flag = Arc::new(AtomicBool::new(false));
    if let Some(id) = op_id {
        cancel_registry()
            .lock()
            .unwrap()
            .insert(id.clone(), flag.clone());
    }
    flag
}

/// `hub_upload_assets`: send pictures made from local archives to a hub, as
/// whoever is signed in.
///
/// The consent check runs here and nowhere else (issue #1635). It reads the user's
/// setting and the distribution profile off disk rather than trusting an argument,
/// so nothing the webview passes can turn an upload on, and the proof it hands back
/// is what [`upload::upload_all`] requires to be called at all.
///
/// The have check runs before anything is sent, so an asset the hub already holds
/// costs one key in a batch rather than a transfer. What comes back is one outcome
/// per asset in the order they were given, carrying the hub's own status and words
/// for a refusal plus an [`upload::Verdict`] saying whether another request would
/// answer any differently. `src/hub/uploadOutcomes.ts` is what turns a run's worth
/// of those into something a person is told (issue #1634).
///
/// `out_of_date` comes back true only when the run had a terminal refusal and the
/// hub names an asset vocabulary this build does not hold (issue #1708). It turns
/// "the hub would not take 40 pictures" into "update coilbox", which is the one
/// thing the reader can act on.
///
/// `op_id` makes the run cancellable by `hub_upload_cancel`. `on_progress` takes a
/// sample per asset.
#[tauri::command]
async fn hub_upload_assets<R: Runtime>(
    app: AppHandle<R>,
    hub_url: String,
    assets: Vec<AssetUpload>,
    op_id: Option<String>,
    on_progress: Channel<AssetUploadProgress>,
    grant: Option<String>,
) -> CliResult {
    let consent = match consent::AssetUploadConsent::check(&app, grant.as_deref()) {
        Ok(consent) => consent,
        Err(refused) => return CliResult::err(refused),
    };
    let cancel = cancel_slot(&op_id);
    let report = move |sample: AssetUploadProgress| {
        let _ = on_progress.send(sample);
    };
    let sent = upload::upload_all(&hub_url, &assets, &consent, &report, &cancel).await;
    if let Some(id) = &op_id {
        cancel_registry().lock().unwrap().remove(id);
    }
    match sent {
        Ok(outcomes) => {
            // Only on the failing path, and only after the run, so a healthy
            // backfill spends nothing finding out it was fine (issue #1708).
            let out_of_date = upload::has_terminal_refusal(&outcomes)
                && auth::is_behind_hub_vocabulary(&hub_url).await;
            CliResult::ok(json!({ "outcomes": outcomes, "outOfDate": out_of_date }))
        }
        Err(said) => CliResult::err(said),
    }
}

/// `hub_maps_have`: ask the hub which maps' facts it still wants.
///
/// The first call the catalog path makes, and the reason a library of three
/// thousand maps costs six requests rather than three thousand writes. Answers
/// come back in the order the keys were given, and a batch the hub does not
/// answer in that order is refused rather than lined up wrongly.
///
/// Behind the same consent gate the pictures use. This spends the hub's request
/// allowance as the signed-in account, and what it is asking about is what
/// coilbox read off local archives, which is the thing the switch is about.
///
/// `on_progress` takes a sample after every request, so a library that costs six
/// requests reports six times rather than sitting at zero until the last one
/// lands (issue #3147).
#[tauri::command]
async fn hub_maps_have<R: Runtime>(
    app: AppHandle<R>,
    hub_url: String,
    keys: Vec<maps::MapHaveKey>,
    on_progress: Channel<maps::MapBatchProgress>,
    grant: Option<String>,
) -> CliResult {
    let consent = match consent::AssetUploadConsent::check(&app, grant.as_deref()) {
        Ok(consent) => consent,
        Err(refused) => return CliResult::err(refused),
    };
    let report = move |sample: maps::MapBatchProgress| {
        let _ = on_progress.send(sample);
    };
    match maps::have_maps(&hub_url, &keys, &consent, &report).await {
        Ok(results) => CliResult::ok(json!({ "results": results })),
        Err(said) => CliResult::err(said),
    }
}

/// `hub_publish_maps`: send what coilbox read out of these maps to the hub.
///
/// One outcome per entry, in the order they were given. The outcomes are inside
/// a 200 rather than in the status, because a batch carries fifty maps and one
/// the hub will not take says nothing about the other forty nine, so a caller
/// reads every result rather than the status code.
///
/// Only `conflict` and `refused` are worth surfacing, and only as a count. A
/// conflict is the interesting one: it means an archive on this machine differs
/// from the one everybody else has under that name.
///
/// `on_progress` takes a sample after every request, for the reason
/// `hub_maps_have`'s does.
#[tauri::command]
async fn hub_publish_maps<R: Runtime>(
    app: AppHandle<R>,
    hub_url: String,
    entries: Vec<coilbox_map_catalog::MapCatalogEntry>,
    on_progress: Channel<maps::MapBatchProgress>,
    grant: Option<String>,
) -> CliResult {
    let consent = match consent::AssetUploadConsent::check(&app, grant.as_deref()) {
        Ok(consent) => consent,
        Err(refused) => return CliResult::err(refused),
    };
    let report = move |sample: maps::MapBatchProgress| {
        let _ = on_progress.send(sample);
    };
    match maps::publish_maps(&hub_url, &entries, &consent, &report).await {
        Ok(results) => CliResult::ok(json!({ "results": results })),
        Err(said) => CliResult::err(said),
    }
}

/// `hub_publish_game_facts`: send what a game says about its units to the hub.
///
/// One request is one whole game (issue #1875). The submission declares itself
/// complete, so the hub retires every unit it did not name, and half a game
/// would retire the other half.
///
/// One outcome per unit inside a 200. `accepted` and `recorded` are the hub
/// writing something down, `unchanged` is the ordinary answer for a game that
/// has not moved since the last run, and `refused` carries the hub's own words
/// for the one unit it objected to. A body the hub will not parse at all is an
/// error rather than a list of refusals, because nothing in that answer is about
/// any particular unit.
#[tauri::command]
async fn hub_publish_game_facts<R: Runtime>(
    app: AppHandle<R>,
    hub_url: String,
    game: games::GameFacts,
    grant: Option<String>,
) -> CliResult {
    let consent = match consent::AssetUploadConsent::check(&app, grant.as_deref()) {
        Ok(consent) => consent,
        Err(refused) => return CliResult::err(refused),
    };
    match games::publish_game_facts(&hub_url, &game, &consent).await {
        Ok(results) => CliResult::ok(json!({ "results": results })),
        Err(said) => CliResult::err(said),
    }
}

/// `hub_manual_send_begin`: open a grant for one send somebody asked for by
/// pressing "Send to hub" on a map or game's page.
///
/// The press is the agreement, so the uploads switch is not read. The profile is,
/// because a distribution that turned sending off turned all of it off. The id
/// that comes back goes with every command the send makes, and admits only the
/// subject named here. See [`consent`].
#[tauri::command]
fn hub_manual_send_begin(subject: consent::SendSubject) -> CliResult {
    match consent::begin_grant(subject) {
        Ok(grant) => CliResult::ok(json!({ "grant": grant })),
        Err(refused) => CliResult::err(refused),
    }
}

/// `hub_manual_send_end`: close a grant, however its send ended. A no-op for an
/// id that is unknown or already closed.
#[tauri::command]
fn hub_manual_send_end(grant: String) -> CliResult {
    consent::end_grant(&grant);
    CliResult::ok(json!({}))
}

/// `hub_upload_cancel`: stop a running upload by its `op_id`. The run drops the
/// request it has in flight and leaves the rest untried. A no-op for an unknown or
/// finished id.
#[tauri::command]
fn hub_upload_cancel(op_id: String) -> CliResult {
    if let Some(flag) = cancel_registry().lock().unwrap().get(&op_id) {
        flag.store(true, Ordering::Relaxed);
    }
    CliResult::ok(json!({}))
}

/// `hub_archive_upload_start`: send a map or game archive to one of the hub's
/// mirrors, as whoever is signed in (issue #5258).
///
/// `facts` is what `unitsync_upload_facts` answered with, and `path` is the
/// archive it was read from. Answers as soon as the transfer is running, because
/// the transfer belongs to the app and not to the page that started it. See
/// [`uploads`] for how a page follows it and for every way it can end.
///
/// Behind the same consent gate as the other sends: `grant` is the one a press of
/// "Send to hub" opened for this map or game. Starting the same archive again
/// while it is on its way answers the upload that is already running.
#[tauri::command]
async fn hub_archive_upload_start<R: Runtime>(
    app: AppHandle<R>,
    hub_url: String,
    path: String,
    facts: uploads::ArchiveFacts,
    grant: Option<String>,
) -> CliResult {
    let consent = match consent::AssetUploadConsent::check(&app, grant.as_deref()) {
        Ok(consent) => consent,
        Err(refused) => return CliResult::err(refused),
    };
    match uploads::begin(app, hub_url, path.into(), facts, &consent) {
        Ok(state) => CliResult::ok(json!({ "upload": state })),
        Err(said) => CliResult::err(said),
    }
}

/// `hub_replay_upload_start`: send a replay of a match the user was in to the
/// hub, as whoever is signed in (issue #5493).
///
/// `summary` is what the replay page read out of the file, which the hub checks
/// against it. The file's hash and size are worked out here, from the file
/// itself. `name` is the name the user was in the battle under. `grant` is the
/// one a press of the replay's send button opened. Without one the switch that
/// sends finished matches has to be on. The upload is followed as an archive's
/// is, through `hub_archive_upload_list` and its event, with `kind` `replay`.
/// `lobby_host` and `lobby_port` are the lobby server the match was played on,
/// sent only together, and only for a match Coilbox saw finish (issue #5576).
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn hub_replay_upload_start<R: Runtime>(
    app: AppHandle<R>,
    hub_url: String,
    path: String,
    game_id: String,
    name: String,
    summary: Value,
    grant: Option<String>,
    lobby_host: Option<String>,
    lobby_port: Option<u16>,
) -> CliResult {
    let consent = match consent::AssetUploadConsent::check_replay(&app, grant.as_deref()) {
        Ok(consent) => consent,
        Err(refused) => return CliResult::err(refused),
    };
    if !hub_game_id(&game_id) {
        return CliResult::err(NO_GAME_ID);
    }
    let (lobby_host, lobby_port) = match (lobby_host, lobby_port) {
        (Some(host), Some(port)) if !host.is_empty() && port > 0 => (Some(host), Some(port)),
        _ => (None, None),
    };
    let file = std::path::PathBuf::from(&path);
    let read = file.clone();
    let hashed = tauri::async_runtime::spawn_blocking(move || uploads::hash_file(&read)).await;
    let (sha256, size) = match hashed {
        Ok(Ok(hashed)) => hashed,
        Ok(Err(said)) => return CliResult::err(said),
        Err(e) => return CliResult::err(e.to_string()),
    };
    let request = uploads::ReplayRequest {
        game_id,
        sha256,
        size,
        name,
        summary,
        lobby_host,
        lobby_port,
    };
    match uploads::begin_replay(app, hub_url, file, request, &consent) {
        Ok(state) => CliResult::ok(json!({ "upload": state })),
        Err(said) => CliResult::err(said),
    }
}

const NO_GAME_ID: &str = "This replay has no game id the hub can file it under.";

/// Whether this is a game id as the hub files replays under: 32 lower case hex
/// characters.
fn hub_game_id(game_id: &str) -> bool {
    game_id.len() == 32
        && game_id
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// `hub_replay_analysis_send`: send a match's analysis to the hub, as whoever
/// is signed in (issue #5495).
///
/// `events` is the run's log, only the logger's lines, and `logger_version` is
/// the version of the logger that wrote it, as `content_replay_analysis_log`
/// answers. Answers `answer`, with `kind` `sent` and the hub's `state`, or
/// `stopped` and a `code`. Sending the same log again answers with how the
/// first send's check has gone, which is how its end is learned. `grant` is the
/// one a press of the analysis's send button opened. Without one the switch
/// that sends finished matches has to be on.
#[tauri::command]
async fn hub_replay_analysis_send<R: Runtime>(
    app: AppHandle<R>,
    hub_url: String,
    game_id: String,
    logger_version: u32,
    events: String,
    grant: Option<String>,
) -> CliResult {
    let consent = match consent::AssetUploadConsent::check_replay(&app, grant.as_deref()) {
        Ok(consent) => consent,
        Err(refused) => return CliResult::err(refused),
    };
    if !hub_game_id(&game_id) {
        return CliResult::err(NO_GAME_ID);
    }
    match uploads::analysis::send_signed_in(hub_url, &game_id, logger_version, &events, &consent)
        .await
    {
        Ok(answer) => CliResult::ok(json!({ "answer": answer })),
        Err(said) => CliResult::err(said),
    }
}

/// `hub_replay_track_upload_start`: send a match's recorded track to the hub,
/// as whoever is signed in (issue #5495).
///
/// `path` is the stored track, and `format_version` and `recorder_version` the
/// ones in its header, as `content_replay_track_upload_facts` answers. The file's hash and size are
/// worked out here. The upload is followed as an archive's is, with `kind`
/// `track`. `grant` is the one a press of the track's send button opened.
/// Without one the switch that sends finished matches has to be on.
#[tauri::command]
async fn hub_replay_track_upload_start<R: Runtime>(
    app: AppHandle<R>,
    hub_url: String,
    game_id: String,
    path: String,
    format_version: u16,
    recorder_version: u16,
    grant: Option<String>,
) -> CliResult {
    let consent = match consent::AssetUploadConsent::check_replay(&app, grant.as_deref()) {
        Ok(consent) => consent,
        Err(refused) => return CliResult::err(refused),
    };
    if !hub_game_id(&game_id) {
        return CliResult::err(NO_GAME_ID);
    }
    let file = std::path::PathBuf::from(&path);
    let read = file.clone();
    let hashed = tauri::async_runtime::spawn_blocking(move || uploads::hash_file(&read)).await;
    let (sha256, size) = match hashed {
        Ok(Ok(hashed)) => hashed,
        Ok(Err(said)) => return CliResult::err(said),
        Err(e) => return CliResult::err(e.to_string()),
    };
    let request = uploads::TrackRequest {
        game_id,
        format_version,
        recorder_version,
        sha256,
        size,
    };
    match uploads::begin_track(app, hub_url, file, request, &consent) {
        Ok(state) => CliResult::ok(json!({ "upload": state })),
        Err(said) => CliResult::err(said),
    }
}

/// `hub_replay_stats_send`: send a match's stats file to the hub, as whoever
/// is signed in (issue #5647).
///
/// `path` is the stored file and `stats_version` the version in it, as
/// `content_replay_stats_upload_facts` answers. Answers `answer` as
/// `hub_replay_analysis_send` does. Sending the same file again answers with
/// how the first send's check has gone. `grant` is the one a press of the
/// stats's send button opened. Without one the switch that sends finished
/// matches has to be on.
#[tauri::command]
async fn hub_replay_stats_send<R: Runtime>(
    app: AppHandle<R>,
    hub_url: String,
    game_id: String,
    path: String,
    stats_version: u32,
    grant: Option<String>,
) -> CliResult {
    let consent = match consent::AssetUploadConsent::check_replay(&app, grant.as_deref()) {
        Ok(consent) => consent,
        Err(refused) => return CliResult::err(refused),
    };
    if !hub_game_id(&game_id) {
        return CliResult::err(NO_GAME_ID);
    }
    let path = std::path::PathBuf::from(&path);
    match uploads::stats::send_signed_in(hub_url, &game_id, &path, stats_version, &consent).await {
        Ok(answer) => CliResult::ok(json!({ "answer": answer })),
        Err(said) => CliResult::err(said),
    }
}

/// `hub_archive_upload_list`: every archive upload this run of the app has
/// started, finished ones included, so a page opened after one began can find
/// it by `sha256` and read how far it got.
#[tauri::command]
fn hub_archive_upload_list() -> CliResult {
    CliResult::ok(json!({ "uploads": uploads::list() }))
}

/// `hub_archive_upload_cancel`: stop an archive upload by its `opId`. The mirror
/// keeps what it received, so starting the same archive again carries on from
/// there. A no-op for an unknown or finished id.
#[tauri::command]
fn hub_archive_upload_cancel(op_id: String) -> CliResult {
    uploads::cancel(&op_id);
    CliResult::ok(json!({}))
}

/// Build the plugin. Registered as `"coilbox-hub"`.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("coilbox-hub")
        .invoke_handler(tauri::generate_handler![
            hub_providers,
            hub_sign_in,
            hub_sign_out,
            hub_account,
            hub_can_upload_engines,
            hub_can_seed_replays,
            hub_publish,
            hub_publish_widget,
            hub_publish_skin,
            hub_claim_player_page,
            hub_assets_have,
            hub_upload_assets,
            hub_upload_cancel,
            hub_maps_have,
            hub_publish_maps,
            hub_publish_game_facts,
            hub_manual_send_begin,
            hub_manual_send_end,
            hub_archive_upload_start,
            hub_replay_upload_start,
            hub_replay_analysis_send,
            hub_replay_track_upload_start,
            hub_replay_stats_send,
            hub_archive_upload_list,
            hub_archive_upload_cancel
        ])
        .build()
}
