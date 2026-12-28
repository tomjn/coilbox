//! Live lobby client (Rust half). A thin async IO shell around
//! `coilbox-lobby-protocol`: it owns the tokio TCP socket (with STLS/TLS upgrade),
//! runs the reply-driven login state machine, feeds each server line through the
//! protocol reducer, and streams the resulting state deltas to the frontend over a
//! Tauri `Channel`. Registered as `"coilbox-multiplayer"`; the frontend invokes
//! `plugin:coilbox-multiplayer|<cmd>`.
//!
//! Modules: [`coilbox_lobby_tls`] establishes the (optionally TLS-upgraded) stream; [`conn`] owns
//! the per-connection event loop and the [`Registry`] of live connections. This
//! file has the commands that connect, and most of the ones for chat, friends and
//! the battle room, which choose between the protocols.

mod admin_command;
/// The battle we are in, turned into what the engine is launched with.
mod battle_config;
mod conn;
/// This client against a room the direct-hosting plugin is listening for. It
/// lives here rather than beside that plugin because [`conn::run_loop`] is
/// private, and driving anything less than the real one would prove nothing.
#[cfg(test)]
mod direct_loopback;
mod dmlog;
/// Answering Windows Firewall from the hosting drawer rather than while a game
/// is starting. Windows only, and it says so itself so that nothing else has to
/// check.
mod firewall;
/// Opening a battle of our own, and letting go of the relay behind it.
mod hosting;
mod probe;
/// Letting a player back into a running game we host on a lobby server.
mod rejoin;
/// Hosting a battle through the relay: the credential, the sidecar, the wait
/// for an allocation, and the address the battle is then advertised at. The
/// join between everything else in this milestone.
///
/// Private, like [`turn`] and for the same reason: its entry point takes a
/// [`Registry`].
mod relay_host;
/// The commands only a Tachyon server answers.
mod tachyon_commands;
mod tachyon_conn;
/// The console drawer's send path, the one place a request is sent by hand.
mod tachyon_debug;
/// Getting a relay credential out of the lobby, holding it until it runs out,
/// and turning it into what the relay agent takes. The other half of the seam
/// [`coilbox_relay_client::relay_agent`] exposes: issue #2017 asks here for what
/// it starts a sidecar with.
///
/// Private, and not in that crate, because its seam takes a [`Registry`] and a
/// public function taking one would make every type reachable through a
/// connection part of this crate's public API.
mod turn;
/// Reading uberserver's sentence for a command it did not run, which is what
/// three of coilbox's relay waits would otherwise sit out in silence.
mod uberserver;
/// Zero-K's battle stream, folded into the same battle list the other two
/// protocols fill.
mod zerok_battles;
/// Channels, direct messages, friends and ignores on a Zero-K connection, which
/// are one subject there because a relation decides what chat reaches you.
mod zerok_chat;
/// Zero-K's line protocol over plain TCP, built alongside the two above.
/// Private, like the other two connection modules: exporting it would drag the
/// registry's `pub(crate)` action types out with it.
mod zerok_conn;
/// What a Zero-K game did to everybody's rating, which is the one post-match
/// report any protocol coilbox speaks sends at all.
mod zerok_debriefing;
/// Where a Zero-K match is, which the server sends rather than putting on the
/// battle, and the request that asks it to.
mod zerok_launch;
/// The Zero-K battle room we are in, held as that protocol describes it and
/// projected into the same room the other two fill.
mod zerok_room;
/// Who is online on a Zero-K connection, and which battle each of them is in.
mod zerok_users;

use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use coilbox_lobby_protocol::{
    command, password_hash, BattleStatus, ClientStatus, LobbyState, LoginConfig, LoginMode,
    LoginPhase,
};
use coilbox_lobby_tls::{ConnectError, TlsMode};
use coilbox_tachyon_client::tachyon_friends::FriendAction;
use coilbox_tachyon_client::tachyon_messaging::Conversation;
use coilbox_tachyon_client::tachyon_room::{RoomAction, VoteChoice};
use coilbox_tachyon_client::{tachyon_auth, tachyon_ws};
use coilbox_zerok_protocol::types::Relation as ZerokRelation;
use conn::{
    spawn_connection, wait_until_ready, ConnProtocol, LobbyEvent, Outbound, Registry,
    TachyonAction, READY_TIMEOUT,
};
use hosting::{forget_relay, renew_relays_on_exit};
use picoframe_core::CliResult;
use serde_json::json;
use tachyon_conn::TachyonMarkers;
use tauri::{
    ipc::Channel,
    plugin::{Builder, TauriPlugin},
    Manager, RunEvent, Runtime, State,
};
use tokio_util::sync::CancellationToken;

/// Hard ceiling on a single connect attempt (TCP + STLS + TLS handshake). A stuck
/// server otherwise leaves the UI parked on "Connecting…" indefinitely; past this
/// the attempt self-aborts even if the user never hits Cancel.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(30);

/// Cancellation tokens for connects still in their TCP/TLS handshake, so not yet in
/// the live [`Registry`]. Keyed by the same `serverKey`. [`open_and_spawn`] inserts
/// one on entry and removes it once the connection is registered or the connect
/// has failed. `mp_cancel_connect` fires it to abandon a stuck connect that
/// `mp_disconnect` can't reach yet.
pub(crate) type PendingConnects = Arc<Mutex<HashMap<String, CancellationToken>>>;

/// Take this attempt's token out of `pending` once its connect has resolved. A
/// cancelled token is left alone, because `mp_cancel_connect` took its entry out
/// when it fired it and the key may by now hold a retry's token.
pub(crate) fn retract_pending(
    pending: &PendingConnects,
    server_key: &str,
    token: &CancellationToken,
) {
    let mut map = lock_or_recover(pending);
    if !token.is_cancelled() {
        map.remove(server_key);
    }
}

/// Lock a mutex, recovering the guard if a previous holder panicked and poisoned
/// it. Every `mp_*` command and the connection task share the registry/state/
/// sink/phase mutexes; a single panic while any is held would otherwise poison it,
/// and every later `.lock().unwrap()` would then panic too — bricking the whole
/// multiplayer surface until restart. The reducer/parser are panic-free today, so
/// this is defence-in-depth: recover the (possibly partially-updated) state in
/// place rather than cascade into a dead plugin.
pub(crate) fn lock_or_recover<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// The two lobby chat-log directories under the app data dir: DM history and
/// channel history. Both hold one `<sanitized serverKey>.jsonl` per account.
pub(crate) fn log_dirs<R: Runtime>(
    app: &tauri::AppHandle<R>,
) -> Result<(std::path::PathBuf, std::path::PathBuf), String> {
    let base = coilbox_portable::data_dir(app)?.join("coilbox");
    Ok((base.join("lobby-dms"), base.join("lobby-channels")))
}

/// Enqueue one raw wire line on a live connection. The shared body behind every
/// typed action command: look the connection up, push the line onto its writer
/// channel, and translate the failure modes (embedded line break / unknown key /
/// closed socket) into a `CliResult` error.
///
/// The break check lives here rather than in each builder because this is the one
/// path every command's arguments take to the socket, and the writer appends the
/// delimiter without looking at the payload (see `command::is_wire_safe`).
fn enqueue(registry: &Registry, server_key: &str, line: String) -> CliResult {
    if !command::is_wire_safe(&line) {
        return CliResult::err("refusing to send a line containing a line break");
    }
    let map = lock_or_recover(registry);
    match map.get(server_key) {
        // Every line this builds is TASServer syntax. Zero-K's server reads a
        // command name and a JSON object, so one of these would be a protocol
        // error rather than a command it happens not to support, and its
        // throttle counts protocol errors. Refusing here says so once, in the
        // one place every typed command passes through.
        Some(conn) if conn.protocol == ConnProtocol::Zerok => {
            CliResult::err("this server does not speak the TASServer line protocol")
        }
        Some(conn) => match conn.tx.send(Outbound::Line(line)) {
            Ok(()) => CliResult::ok(json!({ "sent": true })),
            Err(_) => CliResult::err("connection is closed"),
        },
        None => CliResult::err(format!("not connected: {server_key}")),
    }
}

/// Queue several lines as one command, stopping at the first refusal so a
/// caller sees the failure rather than a partial send reported as success.
///
/// For a command the protocol splits across lines because one would be too long
/// (see `command::SCRIPT_TAG_LINE_BUDGET`). No lines at all is a success: there
/// was nothing to say.
fn enqueue_all(registry: &Registry, server_key: &str, lines: Vec<String>) -> CliResult {
    let mut last = CliResult::ok(json!({ "sent": true }));
    for line in lines {
        last = enqueue(registry, server_key, line);
        if !last.success {
            return last;
        }
    }
    last
}

/// Queue a lobby action on a Tachyon connection, or `None` when this connection
/// is not one and the caller should send its TASServer line instead.
///
/// Having a request client is what makes a connection a Tachyon one, which is
/// the same test `mp_tachyon_request` makes.
pub(crate) fn tachyon_action(
    registry: &Registry,
    server_key: &str,
    action: TachyonAction,
) -> Option<CliResult> {
    let map = lock_or_recover(registry);
    let conn = map.get(server_key)?;
    lock_or_recover(&conn.tachyon).as_ref()?;
    Some(match conn.tx.send(Outbound::Tachyon(action)) {
        Ok(()) => CliResult::ok(json!({ "sent": true })),
        Err(_) => CliResult::err("connection is closed"),
    })
}

/// Queue an action on a Zero-K connection, or `None` when this connection is not
/// one and the caller should send its TASServer line instead.
///
/// The counterpart of [`tachyon_action`], and it tests the recorded protocol
/// rather than a handle: a Zero-K connection has no client of its own to check
/// for, and leaves the same slot empty a TASServer one does.
fn zerok_action(
    registry: &Registry,
    server_key: &str,
    action: zerok_conn::ZerokAction,
) -> Option<CliResult> {
    let map = lock_or_recover(registry);
    let conn = map.get(server_key)?;
    if conn.protocol != ConnProtocol::Zerok {
        return None;
    }
    Some(match conn.tx.send(Outbound::Zerok(action)) {
        Ok(()) => CliResult::ok(json!({ "sent": true })),
        Err(_) => CliResult::err("connection is closed"),
    })
}

/// Whether this connection speaks Zero-K, for the one command that has to
/// answer differently rather than fall through to its TASServer line.
fn is_zerok(registry: &Registry, server_key: &str) -> bool {
    lock_or_recover(registry)
        .get(server_key)
        .is_some_and(|conn| conn.protocol == ConnProtocol::Zerok)
}

/// Queue one chat action on a Zero-K connection.
fn zerok_chat_action(
    registry: &Registry,
    server_key: &str,
    action: zerok_chat::ChatAction,
) -> Option<CliResult> {
    zerok_action(registry, server_key, zerok_conn::ZerokAction::Chat(action))
}

/// Queue one line of chat on a Zero-K connection.
///
/// The six say commands differ only in where the line goes and whether it is an
/// action, so the shape is written once.
fn zerok_say(
    registry: &Registry,
    server_key: &str,
    place: zerok_chat::Place,
    emote: bool,
    text: &str,
) -> Option<CliResult> {
    zerok_chat_action(
        registry,
        server_key,
        zerok_chat::ChatAction::Say {
            place,
            emote,
            text: text.to_owned(),
        },
    )
}

/// Answer a request for a list Zero-K sends unasked.
///
/// `FriendList` and `IgnoreList` arrive on connect and again after every change,
/// so there is nothing to ask for. Answered as sent rather than refused, because
/// the caller wanted the list to be current and it already is.
fn zerok_pushed_list(registry: &Registry, server_key: &str) -> Option<CliResult> {
    is_zerok(registry, server_key).then(|| CliResult::ok(json!({ "sent": true })))
}

/// Queue one relation change on a Zero-K connection.
///
/// Zero-K has one command for friends and ignores both. It is one-sided and
/// needs no answer: `SetAccountRelation` says what we have flagged somebody as,
/// and the server replies with a fresh list.
fn zerok_relation(
    registry: &Registry,
    server_key: &str,
    username: &str,
    relation: coilbox_zerok_protocol::types::Relation,
) -> Option<CliResult> {
    zerok_chat_action(
        registry,
        server_key,
        zerok_chat::ChatAction::Relation {
            username: username.to_owned(),
            relation,
        },
    )
}

/// Queue one battle-room action on a Zero-K connection, for the commands that
/// have a Zero-K equivalent as well as a TASServer one.
fn zerok_room_action(
    registry: &Registry,
    server_key: &str,
    action: zerok_room::RoomAction,
) -> Option<CliResult> {
    zerok_action(registry, server_key, zerok_conn::ZerokAction::Room(action))
}

/// Record our intended battle status on the connection's state so the
/// `REQUESTBATTLESTATUS` auto-reply (in `conn.rs`) reflects it. Kept in sync with
/// every status push and seeded to player when we open a battle, so the server's
/// re-prompts can't revert us to the spectator default.
fn set_intended_battle_status(
    registry: &Registry,
    server_key: &str,
    status: BattleStatus,
    color: u32,
) {
    if let Some(conn) = lock_or_recover(registry).get(server_key) {
        lock_or_recover(&conn.state).my_intended_battle_status = Some((status, color));
    }
}

/// Open (and, for TLS servers, STLS-upgrade) the socket, then hand it to the
/// connection task which runs the login/registration handshake and streams events.
/// Shared by [`mp_connect`] and [`mp_register`], which differ only in `mode`.
/// Refuses a second connection under the same `server_key`. The password is hashed
/// here and never logged in plaintext (the outbound `LOGIN`/`REGISTER` console line
/// carries only the hash).
#[allow(clippy::too_many_arguments)]
async fn open_and_spawn<R: Runtime>(
    app: &tauri::AppHandle<R>,
    registry: &Registry,
    pending: &PendingConnects,
    server_key: String,
    host: String,
    port: u16,
    tls_mode: TlsMode,
    allow_self_signed: bool,
    username: String,
    password: String,
    client_id: String,
    compat_flags: Vec<String>,
    mode: LoginMode,
    on_event: Channel<LobbyEvent>,
) -> CliResult {
    if lock_or_recover(registry).contains_key(&server_key) {
        return CliResult::err(format!("already connected: {server_key}"));
    }

    let (dm_dir, chan_dir) = match log_dirs(app) {
        Ok(dirs) => dirs,
        Err(e) => return CliResult::err(format!("no app data dir: {e}")),
    };
    let dm_log = dmlog::DmLog::new(&dm_dir, &server_key);
    let chan_log = dmlog::DmLog::new(&chan_dir, &server_key);

    // Publish a cancel token before the (potentially stalling) handshake so
    // `mp_cancel_connect` can abort it, and always retract it once the connect
    // resolves — success, failure, timeout, or cancel — so a later reconnect under
    // the same key starts clean. A pre-existing entry means a connect is already in
    // flight for this key; refuse rather than clobber its token.
    let token = CancellationToken::new();
    {
        let mut map = lock_or_recover(pending);
        if map.contains_key(&server_key) {
            return CliResult::err(format!("already connecting: {server_key}"));
        }
        map.insert(server_key.clone(), token.clone());
    }
    let result = coilbox_lobby_tls::connect_stream_cancellable(
        &host,
        port,
        tls_mode,
        allow_self_signed,
        CONNECT_TIMEOUT,
        &token,
    )
    .await;
    let stream = match result {
        // A cancel can land just as the socket comes up. It has already taken
        // the entry out, so a retry may be waiting under the same key.
        Ok(_) if token.is_cancelled() => return CliResult::err("connection cancelled"),
        Ok(s) => s,
        Err(e) => {
            retract_pending(pending, &server_key, &token);
            return match e {
                ConnectError::Cancelled => CliResult::err("connection cancelled"),
                ConnectError::TimedOut => CliResult::err(format!(
                    "connection timed out after {}s",
                    CONNECT_TIMEOUT.as_secs()
                )),
                ConnectError::Failed(e) => CliResult::err(e),
            };
        }
    };

    let login_cfg = LoginConfig {
        username,
        password_hash: password_hash(&password),
        // The server records this as the client's advertised local address; a
        // wildcard is accepted and avoids leaking a real LAN IP.
        local_ip: "*".into(),
        // The running app's version, as `open_zerok` does: `CARGO_PKG_VERSION`
        // stays the 0.0.0 placeholder in source, so every client said 0.0.0.
        agent: format!("Coilbox {}", app.package_info().version),
        client_id,
        compat_flags,
        // TLS was already upgraded up-front in `connect_stream`, so the login
        // machine drives a plain greeting on the already-secured stream.
        use_stls: false,
        mode,
    };

    spawn_connection(
        registry.clone(),
        server_key.clone(),
        stream,
        login_cfg,
        on_event,
        dm_log,
        chan_log,
    );
    // The token stays published until the connection is registered, so a Cancel
    // that lands between the socket coming up and that registration still finds
    // it. Anything after this reaches the connection through the registry.
    retract_pending(pending, &server_key, &token);
    if token.is_cancelled() {
        conn::cancel_unanswered_login(registry, &server_key);
    }
    CliResult::ok(json!({ "connected": true }))
}

/// `mp_connect` — open a lobby connection and run the login handshake.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn mp_connect<R: Runtime>(
    app: tauri::AppHandle<R>,
    registry: State<'_, Registry>,
    pending: State<'_, PendingConnects>,
    server_key: String,
    host: String,
    port: u16,
    tls_mode: TlsMode,
    allow_self_signed: bool,
    username: String,
    password: String,
    client_id: String,
    compat_flags: Vec<String>,
    on_event: Channel<LobbyEvent>,
) -> Result<CliResult, ()> {
    Ok(open_and_spawn(
        &app,
        registry.inner(),
        pending.inner(),
        server_key,
        host,
        port,
        tls_mode,
        allow_self_signed,
        username,
        password,
        client_id,
        compat_flags,
        LoginMode::Login,
        on_event,
    )
    .await)
}

/// `mp_register` — open a connection and register a new account (`REGISTER` instead
/// of `LOGIN`). Streams the same events; the frontend watches for the `registered`
/// phase (success) then disconnects, or a `disconnected` reason (denial). It does
/// NOT log in — the caller connects normally afterwards, which is when a
/// verification server issues its agreement/code challenge.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn mp_register<R: Runtime>(
    app: tauri::AppHandle<R>,
    registry: State<'_, Registry>,
    pending: State<'_, PendingConnects>,
    server_key: String,
    host: String,
    port: u16,
    tls_mode: TlsMode,
    allow_self_signed: bool,
    username: String,
    password: String,
    email: Option<String>,
    client_id: String,
    compat_flags: Vec<String>,
    on_event: Channel<LobbyEvent>,
) -> Result<CliResult, ()> {
    Ok(open_and_spawn(
        &app,
        registry.inner(),
        pending.inner(),
        server_key,
        host,
        port,
        tls_mode,
        allow_self_signed,
        username,
        password,
        client_id,
        compat_flags,
        LoginMode::Register { email },
        on_event,
    )
    .await)
}

/// `mp_recover_password` - open a connection and start account recovery
/// (`RESETPASSWORDREQUEST` instead of `LOGIN`). Streams the same events. uberserver
/// answers with the `awaitRecoveryCode` phase and the caller then calls
/// `mp_submit_recovery_code`. teiserver answers with a `recoveryUrl` delta and the
/// `recoveryRedirected` phase, and there is nothing further to send.
///
/// There is no account named yet, so the username and password the handshake
/// config wants are passed empty and never reach the wire.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn mp_recover_password<R: Runtime>(
    app: tauri::AppHandle<R>,
    registry: State<'_, Registry>,
    pending: State<'_, PendingConnects>,
    server_key: String,
    host: String,
    port: u16,
    tls_mode: TlsMode,
    allow_self_signed: bool,
    email: String,
    client_id: String,
    compat_flags: Vec<String>,
    on_event: Channel<LobbyEvent>,
) -> Result<CliResult, ()> {
    if !command::fits_one_field(&email) {
        return Ok(CliResult::err("an email address cannot contain spaces"));
    }
    Ok(open_and_spawn(
        &app,
        registry.inner(),
        pending.inner(),
        server_key,
        host,
        port,
        tls_mode,
        allow_self_signed,
        String::new(),
        String::new(),
        client_id,
        compat_flags,
        LoginMode::Recover { email },
        on_event,
    )
    .await)
}

/// `mp_submit_recovery_code` - finish account recovery with the emailed code on a
/// connection parked awaiting it. Sends `RESETPASSWORD <email> <code>`. The server
/// disconnects us on success, which is expected rather than a failure.
#[tauri::command]
fn mp_submit_recovery_code(
    registry: State<'_, Registry>,
    server_key: String,
    code: String,
) -> CliResult {
    if !command::fits_one_field(&code) {
        return CliResult::err("a code cannot contain spaces");
    }
    let map = lock_or_recover(&registry);
    match map.get(&server_key) {
        Some(conn) => match conn.tx.send(Outbound::SubmitRecoveryCode { code }) {
            Ok(()) => CliResult::ok(json!({ "sent": true })),
            Err(_) => CliResult::err("connection is closed"),
        },
        None => CliResult::err(format!("not connected: {server_key}")),
    }
}

/// `mp_connect_tachyon`: open a lobby connection to a Tachyon server.
///
/// The counterpart to [`mp_connect`], and deliberately a separate command. There is
/// no password, no compatibility flags and no handshake to run, and the credential
/// never crosses this boundary in either direction: it is a bearer token, held on
/// the Rust side, presented as an HTTP header on the upgrade.
///
/// Two phases go out over `on_event` before the connection exists, so the UI can
/// say which part is slow: getting a token, then opening the socket. A connection
/// that opens at all is already authenticated, so it starts at `ready`.
///
/// The user has to have signed in through the browser first (`mp_tachyon_sign_in`).
/// This only ever refreshes the token that sign-in stored, so a reconnect never
/// opens a browser.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn mp_connect_tachyon(
    registry: State<'_, Registry>,
    pending: State<'_, PendingConnects>,
    markers: State<'_, TachyonMarkers>,
    server_key: String,
    host: String,
    port: u16,
    tls: bool,
    server_id: String,
    username: String,
    on_event: Channel<LobbyEvent>,
) -> Result<CliResult, ()> {
    if lock_or_recover(&registry).contains_key(&server_key) {
        return Ok(CliResult::err(format!("already connected: {server_key}")));
    }
    let (base_url, ws_url) = tachyon_conn::urls(&host, port, tls);

    // The same cancel token the line protocol publishes, so `mp_cancel_connect`
    // reaches a Tachyon connect that is still opening.
    let token = CancellationToken::new();
    {
        let mut map = lock_or_recover(&pending);
        if map.contains_key(&server_key) {
            return Ok(CliResult::err(format!("already connecting: {server_key}")));
        }
        map.insert(server_key.clone(), token.clone());
    }
    let phase = |phase| {
        let _ = on_event.send(LobbyEvent::Phase {
            phase,
            agreement: None,
        });
    };

    phase(LoginPhase::TachyonAuthorizing);
    let access = match tachyon_auth::access_token(&base_url, &server_id, &username).await {
        Ok(token) => token,
        Err(e) => {
            retract_pending(&pending, &server_key, &token);
            return Ok(CliResult::err(e.to_string()));
        }
    };

    phase(LoginPhase::TachyonOpening);
    let opened = tachyon_ws::connect(&ws_url, &access, CONNECT_TIMEOUT, &token).await;
    retract_pending(&pending, &server_key, &token);
    let socket = match opened {
        Ok(socket) => socket,
        Err(e) => return Ok(CliResult::err(e.to_string())),
    };

    tachyon_conn::spawn_connection(
        registry.inner().clone(),
        server_key,
        socket,
        on_event,
        markers.inner().clone(),
    );
    Ok(CliResult::ok(json!({ "connected": true })))
}

/// `mp_connect_zerok`: open a lobby connection to Zero-K's server.
///
/// The third connect command, and deliberately separate again. Zero-K's protocol
/// shares neither the TASServer handshake nor Tachyon's bearer token, and its
/// port carries no TLS at all, so there is no mode to pass and nothing to
/// upgrade.
///
/// The server speaks first: a `Welcome` arrives unprompted and the connection
/// task answers it with `Login`, so there is no handshake to drive from here.
/// The password is hashed here and never logged in plaintext.
///
/// `install_id` is the caller's per-install identifier, which Zero-K's server
/// uses for multi-account and ban-evasion checks. `LobbyVersion` is built from
/// the running app's version rather than from `CARGO_PKG_VERSION`, which stays a
/// placeholder in source because coilbox takes its release version from the git
/// tag.
///
/// Streams the same `LobbyEvent`s as the other two, so everything above the
/// connection is unchanged.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn mp_connect_zerok<R: Runtime>(
    app: tauri::AppHandle<R>,
    registry: State<'_, Registry>,
    pending: State<'_, PendingConnects>,
    server_key: String,
    host: String,
    port: u16,
    username: String,
    password: String,
    install_id: String,
    on_event: Channel<LobbyEvent>,
) -> Result<CliResult, ()> {
    Ok(open_zerok(
        &app,
        registry.inner(),
        pending.inner(),
        server_key,
        host,
        port,
        username,
        password,
        install_id,
        LoginMode::Login,
        on_event,
    )
    .await)
}

/// `mp_register_zerok`: open a connection and create a Zero-K account on it.
///
/// A connection of its own, thrown away afterwards. Registering does not log
/// anybody in, so the caller drops this one on success and connects normally,
/// which is what upstream's own client does.
///
/// The frontend watches for the `registered` phase, and a refusal arrives as a
/// `registrationDenied` delta ahead of the `disconnected` that follows it. There
/// is no verification step: Zero-K stores the email against the account and
/// never checks it, so the login after this one is ordinary.
///
/// A refusal must not be retried on a loop. The server counts attempts per IP
/// address and answers a run of them with `RegisterResult::TooManyAttempts`, so a
/// retry bans the address rather than telling anyone what was wrong.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn mp_register_zerok<R: Runtime>(
    app: tauri::AppHandle<R>,
    registry: State<'_, Registry>,
    pending: State<'_, PendingConnects>,
    server_key: String,
    host: String,
    port: u16,
    username: String,
    password: String,
    email: Option<String>,
    install_id: String,
    on_event: Channel<LobbyEvent>,
) -> Result<CliResult, ()> {
    Ok(open_zerok(
        &app,
        registry.inner(),
        pending.inner(),
        server_key,
        host,
        port,
        username,
        password,
        install_id,
        LoginMode::Register { email },
        on_event,
    )
    .await)
}

/// Open the socket to a Zero-K server and hand it to the connection task, which
/// answers the greeting according to `mode`. Shared by the two commands above,
/// which differ only in that.
#[allow(clippy::too_many_arguments)]
async fn open_zerok<R: Runtime>(
    app: &tauri::AppHandle<R>,
    registry: &Registry,
    pending: &PendingConnects,
    server_key: String,
    host: String,
    port: u16,
    username: String,
    password: String,
    install_id: String,
    mode: LoginMode,
    on_event: Channel<LobbyEvent>,
) -> CliResult {
    if lock_or_recover(registry).contains_key(&server_key) {
        return CliResult::err(format!("already connected: {server_key}"));
    }

    // The same store the other two connections use, so a direct-message thread
    // is where it was left whichever server it was on. Only the direct-message
    // half: see the note in [`zerok_conn::run_loop`] on why a Zero-K channel is
    // not written down.
    let dm_dir = match log_dirs(app) {
        Ok((dm_dir, _)) => dm_dir,
        Err(e) => return CliResult::err(format!("no app data dir: {e}")),
    };
    let dm_log = dmlog::DmLog::new(&dm_dir, &server_key);

    // The same cancel token the other two publish, so `mp_cancel_connect`
    // reaches a Zero-K connect that is still opening.
    let token = CancellationToken::new();
    {
        let mut map = lock_or_recover(pending);
        if map.contains_key(&server_key) {
            return CliResult::err(format!("already connecting: {server_key}"));
        }
        map.insert(server_key.clone(), token.clone());
    }
    let opened = zerok_conn::connect(&host, port, CONNECT_TIMEOUT, &token).await;
    retract_pending(pending, &server_key, &token);
    let stream = match opened {
        Ok(stream) => stream,
        Err(ConnectError::Cancelled) => return CliResult::err("connection cancelled"),
        Err(ConnectError::TimedOut) => {
            return CliResult::err(format!(
                "connection timed out after {}s",
                CONNECT_TIMEOUT.as_secs()
            ))
        }
        Err(ConnectError::Failed(e)) => return CliResult::err(e),
    };

    let login = zerok_conn::ZerokLogin {
        username,
        password_hash: password_hash(&password),
        lobby_version: format!("Coilbox {}", app.package_info().version),
        install_id,
        mode,
    };
    zerok_conn::spawn_connection(
        registry.clone(),
        server_key,
        stream,
        login,
        on_event,
        dm_log,
    );
    CliResult::ok(json!({ "connected": true }))
}

/// `mp_confirm_agreement` — resume a login parked awaiting the emailed verification
/// code. Drives the connection's login machine to send `CONFIRMAGREEMENT [code]`,
/// and the server logs us in. `code` is omitted for agreements that need no code.
#[tauri::command]
fn mp_confirm_agreement(
    registry: State<'_, Registry>,
    server_key: String,
    code: Option<String>,
) -> CliResult {
    let map = lock_or_recover(&registry);
    match map.get(&server_key) {
        Some(conn) => match conn.tx.send(Outbound::ConfirmAgreement { code }) {
            Ok(()) => CliResult::ok(json!({ "sent": true })),
            Err(_) => CliResult::err("connection is closed"),
        },
        None => CliResult::err(format!("not connected: {server_key}")),
    }
}

/// `mp_change_password` - change the signed-in account's password.
///
/// Both passwords are hashed here rather than by the caller, so a raw password
/// never crosses the bridge and the wire form is decided in one place. uberserver
/// answers with a bare `SERVERMSG` and no accept or deny token, so the caller has
/// to read the announcement to learn what happened.
#[tauri::command]
fn mp_change_password(
    registry: State<'_, Registry>,
    server_key: String,
    current_password: String,
    new_password: String,
) -> CliResult {
    enqueue(
        registry.inner(),
        &server_key,
        command::change_password(
            &password_hash(&current_password),
            &password_hash(&new_password),
        ),
    )
}

/// `mp_change_email_request` - ask for a code to confirm a new email address.
#[tauri::command]
fn mp_change_email_request(
    registry: State<'_, Registry>,
    server_key: String,
    email: String,
) -> CliResult {
    if !command::fits_one_field(&email) {
        return CliResult::err("an email address cannot contain spaces");
    }
    enqueue(
        registry.inner(),
        &server_key,
        command::change_email_request(&email),
    )
}

/// `mp_change_email` - confirm a new email address with the emailed code.
#[tauri::command]
fn mp_change_email(
    registry: State<'_, Registry>,
    server_key: String,
    email: String,
    code: String,
) -> CliResult {
    if !command::fits_one_field(&email) || !command::fits_one_field(&code) {
        return CliResult::err("an email address and a code cannot contain spaces");
    }
    enqueue(
        registry.inner(),
        &server_key,
        command::change_email(&email, &code),
    )
}

/// `mp_resend_verification` - ask for the signup verification code again.
#[tauri::command]
fn mp_resend_verification(
    registry: State<'_, Registry>,
    server_key: String,
    email: String,
) -> CliResult {
    if !command::fits_one_field(&email) {
        return CliResult::err("an email address cannot contain spaces");
    }
    enqueue(
        registry.inner(),
        &server_key,
        command::resend_verification(&email),
    )
}

/// `mp_get_user_info` - request the signed-in account's details. Answered as three
/// labelled `SERVERMSG` lines, which the reducer turns into `accountInfo` deltas.
#[tauri::command]
fn mp_get_user_info(registry: State<'_, Registry>, server_key: String) -> CliResult {
    enqueue(registry.inner(), &server_key, command::get_user_info())
}

/// `mp_admin_command` - send a moderator or admin command to uberserver and
/// wait for its outcome: the parsed answer, the server's refusal, or nothing
/// within [`admin_command::patience_for`] the reply shape.
///
/// Commands on one connection go one at a time, so this can take several
/// timeouts to settle behind others. The lines that answer never reach the
/// event channel as deltas, so none of them becomes a toast. They are still in
/// the protocol console.
#[tauri::command]
async fn mp_admin_command(
    registry: State<'_, Registry>,
    server_key: String,
    command: String,
    args: Vec<String>,
    shape: coilbox_lobby_protocol::AdminShape,
) -> Result<CliResult, ()> {
    let sent = admin_command::send(
        registry.inner(),
        &server_key,
        &command,
        &args,
        shape,
        admin_command::patience_for(shape),
    )
    .await;
    Ok(match sent.map(serde_json::to_value) {
        Ok(Ok(outcome)) => CliResult::ok(outcome),
        Ok(Err(e)) => CliResult::err(format!("could not encode the outcome: {e}")),
        Err(e) => CliResult::err(e),
    })
}

/// `mp_disconnect` — request a graceful logout: the connection task writes `EXIT`,
/// flushes it, and exits (self-evicting). Evicting from the registry here as well
/// makes it idempotent; the queued `Shutdown` still reaches the task's receiver.
#[tauri::command]
fn mp_disconnect(registry: State<'_, Registry>, server_key: String) -> CliResult {
    let conn = lock_or_recover(&registry).remove(&server_key);
    match conn {
        Some(conn) => {
            let _ = conn.tx.send(Outbound::Shutdown);
            CliResult::ok(json!({ "disconnected": true }))
        }
        None => CliResult::ok(json!({ "disconnected": false })),
    }
}

/// `mp_cancel_connect` — abort a connect that has not been answered yet. While
/// the socket is still opening, that fires the pending cancel token;
/// `open_and_spawn` then unwinds with "connection cancelled" and never spawns a
/// task, leaving no lingering socket. Once the socket is up and the connection is
/// registered, the token is gone and the login is the thing that may be stalled,
/// so a connection that has not reached `ready` is asked to close instead. A
/// connection that is already logged in is left to `mp_disconnect`. Idempotent: a
/// no-op if there is nothing left to cancel.
#[tauri::command]
fn mp_cancel_connect(
    pending: State<'_, PendingConnects>,
    registry: State<'_, Registry>,
    server_key: String,
) -> CliResult {
    // Fired with the lock held, so `retract_pending` never sees the entry gone
    // while the token still reads as live.
    let token = {
        let mut map = lock_or_recover(&pending);
        let token = map.remove(&server_key);
        if let Some(token) = &token {
            token.cancel();
        }
        token
    };
    let cancelled = token.is_some() || conn::cancel_unanswered_login(&registry, &server_key);
    CliResult::ok(json!({ "cancelled": cancelled }))
}

/// `mp_wait_until_ready`: resolve once a connection has finished logging in.
///
/// For a caller whose next act is a command only a logged-in client may send, and
/// which cannot watch the phase events itself because it is inside one `await`
/// (see `connectDirect`, which starts a room and opens a battle in it before React
/// has re-rendered once). Fails rather than waits forever on a login that is
/// refused, dropped, or never finished.
#[tauri::command]
async fn mp_wait_until_ready(
    registry: State<'_, Registry>,
    server_key: String,
) -> Result<CliResult, ()> {
    Ok(
        match wait_until_ready(registry.inner(), &server_key, READY_TIMEOUT).await {
            Ok(()) => CliResult::ok(json!({ "ready": true })),
            Err(e) => CliResult::err(e),
        },
    )
}

/// `mp_reattach` — after a webview reload the connect `Channel` is dead but the
/// connection task keeps running. Swap in the fresh `Channel` and replay
/// `Connected` + the current login phase so the frontend can re-adopt the live
/// connection (it then pulls a snapshot to refill its mirror).
#[tauri::command]
fn mp_reattach(
    registry: State<'_, Registry>,
    server_key: String,
    on_event: Channel<LobbyEvent>,
) -> CliResult {
    let map = lock_or_recover(&registry);
    match map.get(&server_key) {
        Some(conn) => {
            *lock_or_recover(&conn.sink) = on_event.clone();
            let _ = on_event.send(LobbyEvent::Connected);
            let phase = *conn.phase.borrow();
            let agreement = lock_or_recover(&conn.agreement).clone();
            let _ = on_event.send(LobbyEvent::Phase { phase, agreement });
            CliResult::ok(json!({ "reattached": true }))
        }
        None => CliResult::err(format!("not connected: {server_key}")),
    }
}

/// `mp_active_keys` — the server keys of all live connections, so the frontend can
/// discover and re-adopt one after a reload.
#[tauri::command]
fn mp_active_keys(registry: State<'_, Registry>) -> CliResult {
    let keys: Vec<String> = lock_or_recover(&registry).keys().cloned().collect();
    CliResult::ok(json!({ "keys": keys }))
}

/// `mp_snapshot` — clone and return the authoritative state for one connection so
/// the frontend can seed or resync its mirror.
#[tauri::command]
fn mp_snapshot(registry: State<'_, Registry>, server_key: String) -> CliResult {
    let map = lock_or_recover(&registry);
    match map.get(&server_key) {
        Some(conn) => {
            let state = lock_or_recover(&conn.state).clone();
            CliResult::ok(json!({ "state": state }))
        }
        None => CliResult::err(format!("not connected: {server_key}")),
    }
}

/// `mp_send` — raw escape hatch: enqueue an arbitrary wire line as-is.
#[tauri::command]
fn mp_send(registry: State<'_, Registry>, server_key: String, line: String) -> CliResult {
    enqueue(registry.inner(), &server_key, line)
}

/// `mp_say` — chat to a channel.
#[tauri::command]
fn mp_say(
    registry: State<'_, Registry>,
    server_key: String,
    channel: String,
    message: String,
) -> CliResult {
    if let Some(result) = zerok_say(
        registry.inner(),
        &server_key,
        zerok_chat::Place::Channel(channel.clone()),
        false,
        &message,
    ) {
        return result;
    }
    enqueue(
        registry.inner(),
        &server_key,
        command::say(&channel, &message),
    )
}

/// `mp_say_private` - direct message to a user. Posts a typed `SayPrivate` so the
/// connection task records it into DM state, persists it, and emits a delta before
/// sending the wire line (the server does not echo SAYPRIVATE).
#[tauri::command]
fn mp_say_private(
    registry: State<'_, Registry>,
    server_key: String,
    username: String,
    message: String,
) -> CliResult {
    // On a Tachyon connection this becomes `messaging/send` to the player, and
    // the line is recorded once the server has taken it rather than before.
    if let Some(result) = tachyon_action(
        registry.inner(),
        &server_key,
        TachyonAction::Say {
            conversation: Conversation::Peer(username.clone()),
            text: message.clone(),
        },
    ) {
        return result;
    }
    // Zero-K echoes our own `Say` back to us, private ones included, so nothing
    // is recorded here. Doing it as well would double every line we sent.
    if let Some(result) = zerok_say(
        registry.inner(),
        &server_key,
        zerok_chat::Place::Peer(username.clone()),
        false,
        &message,
    ) {
        return result;
    }
    let map = lock_or_recover(&registry);
    match map.get(&server_key) {
        Some(conn) => match conn.tx.send(Outbound::SayPrivate {
            peer: username,
            text: message,
        }) {
            Ok(()) => CliResult::ok(json!({ "sent": true })),
            Err(_) => CliResult::err("connection is closed"),
        },
        None => CliResult::err(format!("not connected: {server_key}")),
    }
}

/// `mp_say_battle` — chat to the current battle via `SAYBATTLE`. Battle chat is
/// not a channel (no channel argument); the server echoes it back as `SAIDBATTLE`,
/// which the reducer parks in the battle's synthetic `__battle__<id>` bucket.
#[tauri::command]
fn mp_say_battle(registry: State<'_, Registry>, server_key: String, message: String) -> CliResult {
    // On a Tachyon connection this becomes `messaging/send` to the lobby, which
    // is the nearest thing it has to battle chat.
    if let Some(result) = tachyon_action(
        registry.inner(),
        &server_key,
        TachyonAction::Say {
            conversation: Conversation::Lobby,
            text: message.clone(),
        },
    ) {
        return result;
    }
    if let Some(result) = zerok_say(
        registry.inner(),
        &server_key,
        zerok_chat::Place::Battle,
        false,
        &message,
    ) {
        return result;
    }
    enqueue(registry.inner(), &server_key, command::say_battle(&message))
}

/// `mp_say_ex` — a channel action / `/me` via `SAYEX`. The server echoes `SAIDEX`,
/// so (like `mp_say`) we just enqueue the wire line and let the echo render it.
#[tauri::command]
fn mp_say_ex(
    registry: State<'_, Registry>,
    server_key: String,
    channel: String,
    message: String,
) -> CliResult {
    if let Some(result) = zerok_say(
        registry.inner(),
        &server_key,
        zerok_chat::Place::Channel(channel.clone()),
        true,
        &message,
    ) {
        return result;
    }
    enqueue(
        registry.inner(),
        &server_key,
        command::say_ex(&channel, &message),
    )
}

/// `mp_say_battle_ex` — a battle-chat action / `/me` via `SAYBATTLEEX`. Echoed back
/// as `SAIDBATTLEEX`, like `mp_say_battle`.
#[tauri::command]
fn mp_say_battle_ex(
    registry: State<'_, Registry>,
    server_key: String,
    message: String,
) -> CliResult {
    // Tachyon has one kind of message and no action form, so a `/me` goes out
    // as its body and reads the same to everyone, us included.
    if let Some(result) = tachyon_action(
        registry.inner(),
        &server_key,
        TachyonAction::Say {
            conversation: Conversation::Lobby,
            text: message.clone(),
        },
    ) {
        return result;
    }
    if let Some(result) = zerok_say(
        registry.inner(),
        &server_key,
        zerok_chat::Place::Battle,
        true,
        &message,
    ) {
        return result;
    }
    enqueue(
        registry.inner(),
        &server_key,
        command::say_battle_ex(&message),
    )
}

/// `mp_say_private_ex` — a private action / `/me` via `SAYPRIVATEEX`. Posts a typed
/// `SayPrivateEx` so the connection task records the local emote copy and emits a
/// delta before sending (the server does not echo it back to us in a parsed form).
#[tauri::command]
fn mp_say_private_ex(
    registry: State<'_, Registry>,
    server_key: String,
    username: String,
    message: String,
) -> CliResult {
    // Tachyon has no action form, so a private `/me` is sent as its body.
    if let Some(result) = tachyon_action(
        registry.inner(),
        &server_key,
        TachyonAction::Say {
            conversation: Conversation::Peer(username.clone()),
            text: message.clone(),
        },
    ) {
        return result;
    }
    // Echoed back to us like the plain form above, so it is not recorded here.
    if let Some(result) = zerok_say(
        registry.inner(),
        &server_key,
        zerok_chat::Place::Peer(username.clone()),
        true,
        &message,
    ) {
        return result;
    }
    let map = lock_or_recover(&registry);
    match map.get(&server_key) {
        Some(conn) => match conn.tx.send(Outbound::SayPrivateEx {
            peer: username,
            text: message,
        }) {
            Ok(()) => CliResult::ok(json!({ "sent": true })),
            Err(_) => CliResult::err("connection is closed"),
        },
        None => CliResult::err(format!("not connected: {server_key}")),
    }
}

/// `mp_join_channel` — join a chat channel (optional key).
#[tauri::command]
fn mp_join_channel(
    registry: State<'_, Registry>,
    server_key: String,
    channel: String,
    key: Option<String>,
) -> CliResult {
    if let Some(result) = zerok_chat_action(
        registry.inner(),
        &server_key,
        zerok_chat::ChatAction::JoinChannel {
            channel: channel.clone(),
            password: key.clone(),
        },
    ) {
        return result;
    }
    enqueue(
        registry.inner(),
        &server_key,
        command::join_channel(&channel, key.as_deref()),
    )
}

/// `mp_leave_channel` — leave a chat channel.
#[tauri::command]
fn mp_leave_channel(
    registry: State<'_, Registry>,
    server_key: String,
    channel: String,
) -> CliResult {
    if let Some(result) = zerok_chat_action(
        registry.inner(),
        &server_key,
        zerok_chat::ChatAction::LeaveChannel {
            channel: channel.clone(),
        },
    ) {
        return result;
    }
    enqueue(
        registry.inner(),
        &server_key,
        command::leave_channel(&channel),
    )
}

/// `mp_list_channels` - clear the cached directory and request the server's public
/// channel list (`CHANNELS`); the reply streams as `CHANNEL...ENDOFCHANNELS`.
#[tauri::command]
fn mp_list_channels(registry: State<'_, Registry>, server_key: String) -> CliResult {
    if let Some(conn) = lock_or_recover(&registry).get(&server_key) {
        coilbox_lobby_protocol::begin_channel_list(&mut lock_or_recover(&conn.state));
    }
    enqueue(registry.inner(), &server_key, command::list_channels())
}

/// `mp_ignore` — ask the server to ignore a user (`IGNORE`), so it stops relaying
/// their chat/rings to us. Best-effort: servers without ignore support drop it and
/// the client's local hiding still applies.
#[tauri::command]
fn mp_ignore(
    registry: State<'_, Registry>,
    server_key: String,
    username: String,
    reason: Option<String>,
) -> CliResult {
    // Zero-K's relation carries no note, so the reason the line protocol can
    // send is dropped there.
    if let Some(result) = zerok_relation(
        registry.inner(),
        &server_key,
        &username,
        ZerokRelation::Ignore,
    ) {
        return result;
    }
    if let Some(refusal) = command::tagged_command_refusal("reason", &username, reason.as_deref()) {
        return CliResult::err(refusal);
    }
    enqueue(
        registry.inner(),
        &server_key,
        command::ignore(&username, reason.as_deref()),
    )
}

/// `mp_unignore` — ask the server to stop ignoring a user (`UNIGNORE`).
#[tauri::command]
fn mp_unignore(registry: State<'_, Registry>, server_key: String, username: String) -> CliResult {
    if let Some(result) = zerok_relation(
        registry.inner(),
        &server_key,
        &username,
        ZerokRelation::None,
    ) {
        return result;
    }
    enqueue(registry.inner(), &server_key, command::unignore(&username))
}

/// `mp_ignore_list` — request the server's stored ignore list (`IGNORELIST`); the
/// reply streams as `IGNORELISTBEGIN...IGNORELISTEND` and rebuilds `server_ignores`.
#[tauri::command]
fn mp_ignore_list(registry: State<'_, Registry>, server_key: String) -> CliResult {
    if let Some(result) = zerok_pushed_list(registry.inner(), &server_key) {
        return result;
    }
    enqueue(registry.inner(), &server_key, command::ignore_list())
}

/// `mp_friend_request` — send a friend request (optional message).
#[tauri::command]
fn mp_friend_request(
    registry: State<'_, Registry>,
    server_key: String,
    username: String,
    message: Option<String>,
) -> CliResult {
    // `friend/sendRequest` names the person and nothing else, so the note the
    // line protocol can carry is dropped on a Tachyon connection.
    if let Some(result) = tachyon_action(
        registry.inner(),
        &server_key,
        TachyonAction::Friend(FriendAction::Send(username.clone())),
    ) {
        return result;
    }
    // Zero-K has no friend request. A relation is one-sided and takes effect at
    // once, so asking is befriending and the note goes nowhere.
    if let Some(result) = zerok_relation(
        registry.inner(),
        &server_key,
        &username,
        ZerokRelation::Friend,
    ) {
        return result;
    }
    if let Some(refusal) = command::tagged_command_refusal("message", &username, message.as_deref())
    {
        return CliResult::err(refusal);
    }
    enqueue(
        registry.inner(),
        &server_key,
        command::friend_request(&username, message.as_deref()),
    )
}

/// `mp_accept_friend_request` — accept an incoming friend request.
#[tauri::command]
fn mp_accept_friend_request(
    registry: State<'_, Registry>,
    server_key: String,
    username: String,
) -> CliResult {
    if let Some(result) = tachyon_action(
        registry.inner(),
        &server_key,
        TachyonAction::Friend(FriendAction::Accept(username.clone())),
    ) {
        return result;
    }
    enqueue(
        registry.inner(),
        &server_key,
        command::accept_friend_request(&username),
    )
}

/// `mp_decline_friend_request` — decline an incoming friend request.
#[tauri::command]
fn mp_decline_friend_request(
    registry: State<'_, Registry>,
    server_key: String,
    username: String,
) -> CliResult {
    if let Some(result) = tachyon_action(
        registry.inner(),
        &server_key,
        TachyonAction::Friend(FriendAction::Reject(username.clone())),
    ) {
        return result;
    }
    enqueue(
        registry.inner(),
        &server_key,
        command::decline_friend_request(&username),
    )
}

/// `mp_unfriend` — remove an existing friendship.
#[tauri::command]
fn mp_unfriend(registry: State<'_, Registry>, server_key: String, username: String) -> CliResult {
    // Tachyon splits this in two: a friendship ends with `friend/remove` and a
    // request we sent is withdrawn with `friend/cancelRequest`. The connection
    // holds which of the two this person is, so it picks.
    if let Some(result) = tachyon_action(
        registry.inner(),
        &server_key,
        TachyonAction::Friend(FriendAction::Remove(username.clone())),
    ) {
        return result;
    }
    if let Some(result) = zerok_relation(
        registry.inner(),
        &server_key,
        &username,
        ZerokRelation::None,
    ) {
        return result;
    }
    enqueue(registry.inner(), &server_key, command::unfriend(&username))
}

/// `mp_friend_list` — request the mutual-friend list (streams
/// `FRIENDLISTBEGIN..FRIENDLISTEND`). No-ops on servers without friend support.
#[tauri::command]
fn mp_friend_list(registry: State<'_, Registry>, server_key: String) -> CliResult {
    if let Some(result) = tachyon_action(
        registry.inner(),
        &server_key,
        TachyonAction::Friend(FriendAction::List),
    ) {
        return result;
    }
    if let Some(result) = zerok_pushed_list(registry.inner(), &server_key) {
        return result;
    }
    enqueue(registry.inner(), &server_key, command::friend_list())
}

/// `mp_friend_request_list` — request pending incoming friend requests (streams
/// `FRIENDREQUESTLISTBEGIN..FRIENDREQUESTLISTEND`).
#[tauri::command]
fn mp_friend_request_list(registry: State<'_, Registry>, server_key: String) -> CliResult {
    // One Tachyon request answers both this and `mp_friend_list`: `friend/list`
    // carries the friends and the pending requests together.
    if let Some(result) = tachyon_action(
        registry.inner(),
        &server_key,
        TachyonAction::Friend(FriendAction::List),
    ) {
        return result;
    }
    if let Some(result) = zerok_pushed_list(registry.inner(), &server_key) {
        return result;
    }
    enqueue(
        registry.inner(),
        &server_key,
        command::friend_request_list(),
    )
}

/// `mp_join_battle` — join an open battle (optional battle key and script password).
#[tauri::command]
fn mp_join_battle(
    registry: State<'_, Registry>,
    server_key: String,
    id: u32,
    key: Option<String>,
    script_password: Option<String>,
) -> CliResult {
    // On a Tachyon connection this becomes `lobby/join`, which names the lobby
    // by its uuid and takes neither a key nor a script password: the schema has
    // no passworded lobby, so both are dropped there.
    if let Some(result) = tachyon_action(
        registry.inner(),
        &server_key,
        TachyonAction::JoinLobby { battle: id },
    ) {
        return result;
    }
    // Zero-K takes the battle's password and no script password: the server
    // hands one out itself, in the `ConnectSpring` that says where the match is.
    // Nothing about our seat can go with the join, so the connection sends it
    // once `JoinBattleSuccess` confirms we are in the room.
    if let Some(result) = zerok_room_action(
        registry.inner(),
        &server_key,
        zerok_room::RoomAction::Join {
            battle: id,
            password: key.clone(),
        },
    ) {
        return result;
    }
    enqueue(
        registry.inner(),
        &server_key,
        command::join_battle(id, key.as_deref(), script_password.as_deref()),
    )
}

/// `mp_leave_battle` — leave the current battle.
///
/// A host leaving their own battle closes it, so a relay opened for that battle
/// is carrying one that no longer exists and the sidecar has to hear about it
/// (issue #2018). [`forget_relay`] is what says so, and what explains why this
/// cannot cut off a game that is still being played. It runs before the
/// protocol branches below because a relayed host is always a TASServer host,
/// and it is a no-op on every connection that is not hosting through a relay.
#[tauri::command]
fn mp_leave_battle(registry: State<'_, Registry>, server_key: String) -> CliResult {
    forget_relay(registry.inner(), &server_key);
    if let Some(result) = tachyon_action(registry.inner(), &server_key, TachyonAction::LeaveLobby) {
        return result;
    }
    if let Some(result) =
        zerok_room_action(registry.inner(), &server_key, zerok_room::RoomAction::Leave)
    {
        return result;
    }
    enqueue(registry.inner(), &server_key, command::leave_battle())
}

/// `mp_set_status` — set the client status. Only `ingame`/`away` are client-set;
/// rank/access/bot are server-authoritative so we always send them as `false`.
#[tauri::command]
fn mp_set_status(
    registry: State<'_, Registry>,
    server_key: String,
    ingame: bool,
    away: bool,
) -> CliResult {
    // Zero-K has no status bitfield. `ChangeUserStatus` carries the two flags on
    // their own, and the server owns rank, moderator and bot outright, so there
    // is nothing to send it about those.
    if let Some(result) = zerok_action(
        registry.inner(),
        &server_key,
        zerok_conn::ZerokAction::Status { ingame, away },
    ) {
        return result;
    }
    let status = ClientStatus {
        ingame,
        away,
        rank: 0,
        access: false,
        bot: false,
    };
    enqueue(registry.inner(), &server_key, command::my_status(status))
}

/// `mp_set_battle_status` — set our per-battle status and team color.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn mp_set_battle_status(
    registry: State<'_, Registry>,
    server_key: String,
    ready: bool,
    team_id: u8,
    ally: u8,
    mode: bool,
    handicap: u8,
    sync: u8,
    side: u8,
    color: u32,
) -> CliResult {
    let status = BattleStatus {
        ready,
        team_id,
        ally,
        mode,
        handicap,
        sync,
        side,
    };
    // On a Tachyon connection the seat is three separate requests, so the task
    // works out which of them this push actually changed. Colour, faction and
    // handicap have no Tachyon equivalent and the room hides those controls
    // there, so nothing is lost by a push that carries them.
    if let Some(result) = tachyon_action(
        registry.inner(),
        &server_key,
        TachyonAction::Room(RoomAction::OwnStatus(status)),
    ) {
        return result;
    }
    // The intent is recorded before the send on every protocol, and on Zero-K it
    // is also what the connection sends when a join lands: the server takes
    // nothing about a seat until it has confirmed we are in the room.
    set_intended_battle_status(registry.inner(), &server_key, status, color);
    // Zero-K carries the ally team, the spectator flag and the sync flag, and
    // has nothing for the colour, the faction, the team number, the handicap or
    // readiness. The room hides those controls there, so a push that carries
    // them loses nothing.
    if let Some(result) = zerok_room_action(
        registry.inner(),
        &server_key,
        zerok_room::RoomAction::OwnStatus(status),
    ) {
        return result;
    }
    enqueue(
        registry.inner(),
        &server_key,
        command::my_battle_status(status, color),
    )
}

/// `mp_zerok_open_battle`, Zero-K only: ask the server to open a room for us.
///
/// The Zero-K counterpart of [`hosting::mp_open_battle`], and a different thing
/// under the same word. Opening a battle on TASServer makes this machine the host, so the
/// line carries a port, a NAT mode and the hashes joiners check themselves
/// against. Zero-K's server runs every match itself, so none of those exist and
/// what is left is what the room is: a title, a map, a size, a mode and an
/// optional password. Being its founder is the right to run the room's commands
/// without a vote, not a game running here.
///
/// The map is a request rather than a setting. The server resolves it against
/// its own content and picks a recommended one when it cannot, which is also
/// why the game is not asked for at all.
#[tauri::command]
fn mp_zerok_open_battle(
    registry: State<'_, Registry>,
    server_key: String,
    title: String,
    map: Option<String>,
    mode: String,
    max_players: u32,
    password: Option<String>,
) -> CliResult {
    let Some(mode) = zerok_room::autohost_mode(&mode) else {
        return CliResult::err(format!("{mode} is not a battle mode"));
    };
    zerok_room_action(
        registry.inner(),
        &server_key,
        zerok_room::RoomAction::Open {
            title,
            map,
            mode,
            max_players,
            password,
        },
    )
    .unwrap_or_else(|| CliResult::err("this server does not open battles for its players"))
}

/// `mp_zerok_request_connect_spring`, Zero-K only: ask the server where the
/// running match in battle `battle_id` is.
///
/// The answer is a `ConnectSpring`, which the connection reads like the one sent
/// at a match's start and which the battle room launches. So this is the way
/// back into a match whose engine exited, and the way in to watch one.
#[tauri::command]
fn mp_zerok_request_connect_spring(
    registry: State<'_, Registry>,
    server_key: String,
    battle_id: u32,
) -> CliResult {
    // Zero-K's battle ids are a C# `int` counting up from 1, so one that does not
    // fit was never one of its battles.
    let Ok(battle_id) = i32::try_from(battle_id) else {
        return CliResult::err(format!("{battle_id} is not a Zero-K battle"));
    };
    zerok_action(
        registry.inner(),
        &server_key,
        zerok_conn::ZerokAction::RequestConnectSpring { battle_id },
    )
    .unwrap_or_else(|| CliResult::err("this server does not send where its matches are"))
}

/// `mp_start_battle`: ask for the match to begin.
#[tauri::command]
fn mp_start_battle(registry: State<'_, Registry>, server_key: String) -> CliResult {
    // On Tachyon any member may ask, and the server allocates a machine to run
    // the match and sends every player its address. SPADS has no command for it,
    // so on the line protocol this stays `!start` in battle chat for the
    // autohost bot in the room to read.
    if let Some(result) = tachyon_action(
        registry.inner(),
        &server_key,
        TachyonAction::Room(RoomAction::StartBattle),
    ) {
        return result;
    }
    // Zero-K has no command for it either, and its autohost reads `!start` out
    // of battle chat the same way SPADS does.
    if let Some(result) = zerok_room_action(
        registry.inner(),
        &server_key,
        zerok_room::RoomAction::Say {
            text: "!start".into(),
        },
    ) {
        return result;
    }
    enqueue(registry.inner(), &server_key, command::say_battle("!start"))
}

/// `mp_update_battle_info` — host: change the open battle's map, lock flag, and
/// advertised spectator count via `UPDATEBATTLEINFO`. The four fields travel
/// together, so callers resend the current values for whichever they aren't
/// changing (the frontend `setMap`/`setLocked` helpers do this). The server
/// echoes the change back as `UPDATEBATTLEINFO`, which the reducer applies (and
/// turns into a system chat notice).
#[tauri::command]
fn mp_update_battle_info(
    registry: State<'_, Registry>,
    server_key: String,
    spectators: u32,
    locked: bool,
    maphash: i32,
    map: String,
) -> CliResult {
    // `lobby/update` changes one field at a time and has no lock, so only the
    // map crosses over. The room hides the lock toggle on a Tachyon connection.
    if let Some(result) = tachyon_action(
        registry.inner(),
        &server_key,
        TachyonAction::Room(RoomAction::SetMap { map: map.clone() }),
    ) {
        return result;
    }
    enqueue(
        registry.inner(),
        &server_key,
        command::update_battle_info(spectators, locked, maphash, &map),
    )
}

/// `mp_join_battle_deny` — host: reject a pending join request (`JOINBATTLEDENY`).
#[tauri::command]
fn mp_join_battle_deny(
    registry: State<'_, Registry>,
    server_key: String,
    username: String,
    reason: Option<String>,
) -> CliResult {
    enqueue(
        registry.inner(),
        &server_key,
        command::join_battle_deny(&username, reason.as_deref()),
    )
}

/// `mp_add_bot` — add an AI bot. Takes decoded battle-status fields (packed here,
/// the single source of truth) mirroring `mp_set_battle_status`.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn mp_add_bot(
    registry: State<'_, Registry>,
    server_key: String,
    name: String,
    ready: bool,
    team_id: u8,
    ally: u8,
    mode: bool,
    handicap: u8,
    sync: u8,
    side: u8,
    color: u32,
    ai_dll: String,
) -> CliResult {
    let status = BattleStatus {
        ready,
        team_id,
        ally,
        mode,
        handicap,
        sync,
        side,
    };
    // `lobby/addBot` seats a bot on an ally team and lets the server pick the
    // team within it, so the ally index is the only part of the status it takes.
    if let Some(result) = tachyon_action(
        registry.inner(),
        &server_key,
        TachyonAction::Room(RoomAction::AddBot {
            name: name.clone(),
            ally,
            ai: ai_dll.clone(),
        }),
    ) {
        return result;
    }
    // `UpdateBotStatus` both seats a bot and moves one, keyed by the name, so
    // adding and updating are the same command on Zero-K. The name is ours to
    // pick: the server looks it straight up in the room's bot dictionary and
    // throws on an absent one rather than generating anything.
    if let Some(result) = zerok_room_action(
        registry.inner(),
        &server_key,
        zerok_room::RoomAction::Bot {
            name: name.clone(),
            ally,
            ai: ai_dll.clone(),
        },
    ) {
        return result;
    }
    enqueue(
        registry.inner(),
        &server_key,
        command::add_bot(&name, status, color, &ai_dll),
    )
}

/// `mp_update_bot` — update a bot's status/color (decoded fields, as `mp_add_bot`).
#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn mp_update_bot(
    registry: State<'_, Registry>,
    server_key: String,
    name: String,
    ready: bool,
    team_id: u8,
    ally: u8,
    mode: bool,
    handicap: u8,
    sync: u8,
    side: u8,
    color: u32,
    ai_dll: Option<String>,
    new_name: Option<String>,
) -> CliResult {
    let status = BattleStatus {
        ready,
        team_id,
        ally,
        mode,
        handicap,
        sync,
        side,
    };
    // `lobby/updateBot` carries the AI, the display name and the bot's options,
    // and nothing about where the bot sits, so the room hides a bot's team and
    // ally pickers on a Tachyon connection and only an AI change comes through.
    // On a TASServer connection there is no such command, so the caller changes
    // a bot's AI by removing it and adding it back (see `botAi.ts`).
    if let Some(ai) = ai_dll.clone() {
        if let Some(result) = tachyon_action(
            registry.inner(),
            &server_key,
            TachyonAction::Room(RoomAction::ChangeBotAi {
                name: name.clone(),
                ai,
                new_name,
            }),
        ) {
            return result;
        }
    }
    // Zero-K's `UpdateBotStatus` is a patch keyed by the name, so it moves a bot
    // and changes its AI in one command rather than needing a remove and a
    // re-add. The AI it is already running goes back out when the caller is only
    // moving it, because the message carries both.
    if let Some(conn_ai) = ai_dll.or_else(|| {
        let map = lock_or_recover(&registry);
        let conn = map.get(&server_key)?;
        let held = lock_or_recover(&conn.state);
        let battle = held.battles.get(&held.current_battle?)?;
        Some(battle.bots.get(&name)?.ai_dll.clone())
    }) {
        if let Some(result) = zerok_room_action(
            registry.inner(),
            &server_key,
            zerok_room::RoomAction::Bot {
                name: name.clone(),
                ally,
                ai: conn_ai,
            },
        ) {
            return result;
        }
    }
    enqueue(
        registry.inner(),
        &server_key,
        command::update_bot(&name, status, color),
    )
}

/// `mp_remove_bot` — remove a bot.
#[tauri::command]
fn mp_remove_bot(registry: State<'_, Registry>, server_key: String, name: String) -> CliResult {
    if let Some(result) = tachyon_action(
        registry.inner(),
        &server_key,
        TachyonAction::Room(RoomAction::RemoveBot { name: name.clone() }),
    ) {
        return result;
    }
    if let Some(result) = zerok_room_action(
        registry.inner(),
        &server_key,
        zerok_room::RoomAction::RemoveBot { name: name.clone() },
    ) {
        return result;
    }
    enqueue(registry.inner(), &server_key, command::remove_bot(&name))
}

/// `mp_force_team` — host: move a user to a team.
#[tauri::command]
fn mp_force_team(
    registry: State<'_, Registry>,
    server_key: String,
    username: String,
    team: u8,
) -> CliResult {
    enqueue(
        registry.inner(),
        &server_key,
        command::force_team_no(&username, team),
    )
}

/// `mp_force_ally` — host: move a user to an ally team.
#[tauri::command]
fn mp_force_ally(
    registry: State<'_, Registry>,
    server_key: String,
    username: String,
    ally: u8,
) -> CliResult {
    enqueue(
        registry.inner(),
        &server_key,
        command::force_ally_no(&username, ally),
    )
}

/// `mp_force_color` — host: set a user's team color.
#[tauri::command]
fn mp_force_color(
    registry: State<'_, Registry>,
    server_key: String,
    username: String,
    color: u32,
) -> CliResult {
    enqueue(
        registry.inner(),
        &server_key,
        command::force_team_color(&username, color),
    )
}

/// `mp_force_spectator` — host: force a user to spectate.
#[tauri::command]
fn mp_force_spectator(
    registry: State<'_, Registry>,
    server_key: String,
    username: String,
) -> CliResult {
    enqueue(
        registry.inner(),
        &server_key,
        command::force_spectator_mode(&username),
    )
}

/// `mp_kick` — host: kick a user from the battle.
#[tauri::command]
fn mp_kick(registry: State<'_, Registry>, server_key: String, username: String) -> CliResult {
    // `lobby/kickban` is lobby-scoped and open to any member subject to a vote,
    // so on a Tachyon connection this is not a host power and the room offers it
    // to everyone. Sent without `banUntil`, which is what makes it a kick.
    if let Some(result) = tachyon_action(
        registry.inner(),
        &server_key,
        TachyonAction::Room(RoomAction::Kick {
            username: username.clone(),
        }),
    ) {
        return result;
    }
    if let Some(result) = zerok_room_action(
        registry.inner(),
        &server_key,
        zerok_room::RoomAction::Kick {
            username: username.clone(),
        },
    ) {
        return result;
    }
    enqueue(
        registry.inner(),
        &server_key,
        command::kick_from_battle(&username),
    )
}

/// Ring from the battle this connection founded: one member by name, or
/// everybody who is not ready. A ring that would reach nobody is an error the
/// founder reads, and nothing is said in the battle about it.
fn ring_from_host(registry: &Registry, server_key: &str, username: Option<&str>) -> CliResult {
    let lines = {
        let map = lock_or_recover(registry);
        let Some(conn) = map.get(server_key) else {
            return CliResult::err(format!("not connected: {server_key}"));
        };
        let state = lock_or_recover(&conn.state);
        let rung = lock_or_recover(&conn.ring).host_rings(&state, username, conn::now_ms());
        rung
    };
    match lines {
        Ok(lines) => enqueue_all(registry, server_key, lines),
        Err(why) => CliResult::err(why),
    }
}

/// `mp_ring`: host: ring a member, or with no name everybody who is not ready.
#[tauri::command]
fn mp_ring(
    registry: State<'_, Registry>,
    server_key: String,
    username: Option<String>,
) -> CliResult {
    ring_from_host(registry.inner(), &server_key, username.as_deref())
}

/// `mp_cast_vote`: vote yes, no or abstain in the battle's open vote.
#[tauri::command]
fn mp_cast_vote(
    registry: State<'_, Registry>,
    server_key: String,
    choice: VoteChoice,
) -> CliResult {
    // Tachyon holds the vote itself, so this is `lobby/voteSubmit` against the
    // vote the lobby is holding. SPADS has no command for it: a vote there is
    // battle chat to the autohost, which is what the scraper reads back.
    if let Some(result) = tachyon_action(
        registry.inner(),
        &server_key,
        TachyonAction::Room(RoomAction::CastVote { choice }),
    ) {
        return result;
    }
    // Zero-K has no vote command either. Its official client puts a vote in
    // battle chat, which is why its autohost reads one there. There is no third
    // answer to type, and the room does not offer one because a Zero-K poll
    // never advertises an abstain.
    if is_zerok(registry.inner(), &server_key) {
        return match zerok_room::vote_text(choice) {
            Some(text) => zerok_room_action(
                registry.inner(),
                &server_key,
                zerok_room::RoomAction::Say { text: text.into() },
            )
            .unwrap_or_else(|| CliResult::err("connection is closed")),
            None => CliResult::err("a Zero-K poll has only two answers"),
        };
    }
    let letter = match choice {
        VoteChoice::Yes => "y",
        VoteChoice::No => "n",
        VoteChoice::Abstain => "b",
    };
    enqueue(
        registry.inner(),
        &server_key,
        command::say_battle(&format!("!vote {letter}")),
    )
}

/// `mp_set_start_rect` — host: set an ally team's start rectangle.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn mp_set_start_rect(
    registry: State<'_, Registry>,
    server_key: String,
    ally: u8,
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
) -> CliResult {
    enqueue(
        registry.inner(),
        &server_key,
        command::add_start_rect(ally, left, top, right, bottom),
    )
}

/// `mp_remove_start_rect` — host: clear an ally team's start rectangle.
#[tauri::command]
fn mp_remove_start_rect(registry: State<'_, Registry>, server_key: String, ally: u8) -> CliResult {
    enqueue(
        registry.inner(),
        &server_key,
        command::remove_start_rect(ally),
    )
}

/// `mp_set_script_tags` — host: set game script tags.
///
/// Several lines for a long tag list, since a preset can carry many options and
/// SPADS packs script tags to 900 characters a line.
#[tauri::command]
fn mp_set_script_tags(
    registry: State<'_, Registry>,
    server_key: String,
    tags: BTreeMap<String, String>,
) -> CliResult {
    // Every route below starts here, so nothing in the app can get around it.
    if let Some(refused) = command::script_tags_refusal(&tags) {
        return CliResult::err(refused);
    }
    // Zero-K splits this in two. `SetModOptions` and `SetMapOptions` assign the
    // dictionary they are handed, so the caller's tags are laid over the room's
    // current options before they go. It has nothing for a start position type
    // or a unit restriction, so those go nowhere.
    if is_zerok(registry.inner(), &server_key) {
        return zerok_option_actions(registry.inner(), &server_key, &tags);
    }
    enqueue_all(
        registry.inner(),
        &server_key,
        command::set_script_tags(&tags),
    )
}

/// Send a tag map to a Zero-K connection as its two option commands.
///
/// Each namespace goes out as the room's current options with the caller's tags
/// laid over them (see [`zerok_room::option_actions`]), so editing one option
/// does not clear the rest. A push that carried nothing but unit restrictions
/// sends nothing.
fn zerok_option_actions(
    registry: &Registry,
    server_key: &str,
    tags: &BTreeMap<String, String>,
) -> CliResult {
    zerok_send_option_actions(registry, server_key, |state| {
        zerok_room::option_actions(state, tags)
    })
}

/// Build a Zero-K connection's option commands from its state, and send them.
fn zerok_send_option_actions(
    registry: &Registry,
    server_key: &str,
    build: impl FnOnce(&LobbyState) -> Vec<zerok_room::RoomAction>,
) -> CliResult {
    let actions = {
        let map = lock_or_recover(registry);
        let Some(conn) = map.get(server_key) else {
            return CliResult::err("connection is closed");
        };
        let state = lock_or_recover(&conn.state);
        build(&state)
    };
    let mut last = CliResult::ok(json!({ "sent": true }));
    for action in actions {
        last = zerok_room_action(registry, server_key, action)
            .unwrap_or_else(|| CliResult::err("connection is closed"));
        if !last.success {
            return last;
        }
    }
    last
}

/// `mp_remove_script_tags` — host: clear game script tags by key.
///
/// Several lines for a long key list, the same as setting them. Cutting a unit
/// restriction list back removes two tags per unit (#1867), so a hundred units
/// is 201 keys and four times the budget SPADS packs a removal line to.
#[tauri::command]
fn mp_remove_script_tags(
    registry: State<'_, Registry>,
    server_key: String,
    tags: Vec<String>,
) -> CliResult {
    // Space separated, so a key holding a space names two other tags. Only that is
    // refused: these keys are read from the room, and one a server set under a
    // looser rule still has to be removable.
    if let Some(key) = tags.iter().find(|key| !command::fits_one_field(key)) {
        return CliResult::err(format!(
            "Coilbox did not change the room's options: the option {key:?} has a space or tab in its name."
        ));
    }
    if is_zerok(registry.inner(), &server_key) {
        return zerok_send_option_actions(registry.inner(), &server_key, |state| {
            zerok_room::option_removal_actions(state, &tags)
        });
    }
    let refs: Vec<&str> = tags.iter().map(String::as_str).collect();
    enqueue_all(
        registry.inner(),
        &server_key,
        command::remove_script_tags(&refs),
    )
}

/// Build the plugin. Registered as `"coilbox-multiplayer"`.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("coilbox-multiplayer")
        .on_event(|app, event| {
            if matches!(event, RunEvent::Exit) {
                renew_relays_on_exit(app);
            }
        })
        .setup(|app, _api| {
            app.manage(Registry::default());
            app.manage(PendingConnects::default());
            app.manage(TachyonMarkers::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            mp_connect,
            mp_connect_tachyon,
            mp_connect_zerok,
            mp_register_zerok,
            mp_register,
            mp_recover_password,
            mp_submit_recovery_code,
            mp_confirm_agreement,
            mp_change_password,
            mp_change_email_request,
            mp_change_email,
            mp_resend_verification,
            mp_get_user_info,
            mp_admin_command,
            mp_disconnect,
            mp_cancel_connect,
            mp_wait_until_ready,
            mp_reattach,
            mp_active_keys,
            mp_snapshot,
            mp_send,
            mp_say,
            mp_say_private,
            mp_say_battle,
            mp_say_ex,
            mp_say_battle_ex,
            mp_say_private_ex,
            mp_join_channel,
            mp_leave_channel,
            mp_list_channels,
            mp_ignore,
            mp_unignore,
            mp_ignore_list,
            mp_friend_request,
            mp_accept_friend_request,
            mp_decline_friend_request,
            mp_unfriend,
            mp_friend_list,
            mp_friend_request_list,
            tachyon_commands::mp_party_create,
            tachyon_commands::mp_party_leave,
            tachyon_commands::mp_party_invite,
            tachyon_commands::mp_party_cancel_invite,
            tachyon_commands::mp_party_kick_member,
            tachyon_commands::mp_party_accept_invite,
            tachyon_commands::mp_party_decline_invite,
            tachyon_commands::mp_matchmaking_list,
            tachyon_commands::mp_matchmaking_queue,
            tachyon_commands::mp_matchmaking_ready,
            tachyon_commands::mp_matchmaking_cancel,
            mp_join_battle,
            mp_join_battle_deny,
            mp_leave_battle,
            mp_set_status,
            mp_set_battle_status,
            hosting::mp_open_battle,
            mp_zerok_open_battle,
            mp_zerok_request_connect_spring,
            tachyon_commands::mp_create_lobby,
            mp_start_battle,
            mp_update_battle_info,
            mp_add_bot,
            mp_remove_bot,
            mp_update_bot,
            mp_force_team,
            mp_force_ally,
            mp_force_color,
            mp_force_spectator,
            mp_kick,
            mp_ring,
            mp_cast_vote,
            tachyon_commands::mp_appoint_boss,
            tachyon_commands::mp_unboss,
            mp_set_start_rect,
            mp_remove_start_rect,
            mp_set_script_tags,
            mp_remove_script_tags,
            battle_config::mp_build_battle_config,
            battle_config::mp_build_host_config,
            probe::mp_probe_host,
            turn::mp_turn_credentials,
            turn::mp_relay_ping,
            turn::mp_battle_relay_ping,
            hosting::mp_relay_traffic,
            hosting::mp_leftover_relay_agent,
            hosting::mp_relay_left_running,
            firewall::mp_firewall,
            firewall::mp_firewall_allow,
            hosting::mp_ask_leftover_relay_to_stop,
            hosting::mp_watch_engine,
            rejoin::mp_follow_hosted_game,
            dmlog::mp_chat_logs,
            dmlog::mp_chat_log_open,
            dmlog::mp_move_chat_logs,
            tachyon_commands::mp_tachyon_sign_in,
            tachyon_commands::mp_tachyon_sign_out,
            tachyon_commands::mp_tachyon_signed_in,
            tachyon_debug::mp_tachyon_request,
        ])
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A cancelled attempt that finishes after the player has retried must not
    /// take the retry's token with it, or the retry could not be cancelled.
    #[test]
    fn a_cancelled_attempt_leaves_a_retrys_pending_token_alone() {
        let pending = PendingConnects::default();
        let first = CancellationToken::new();
        lock_or_recover(&pending).insert("k".to_string(), first.clone());

        // What mp_cancel_connect does, then the retry publishing its own.
        let taken = lock_or_recover(&pending).remove("k").expect("a token");
        taken.cancel();
        let retry = CancellationToken::new();
        lock_or_recover(&pending).insert("k".to_string(), retry.clone());

        retract_pending(&pending, "k", &first);
        assert!(lock_or_recover(&pending).contains_key("k"));

        retract_pending(&pending, "k", &retry);
        assert!(!lock_or_recover(&pending).contains_key("k"));
    }

    #[test]
    fn lock_or_recover_survives_poison() {
        let m = Arc::new(Mutex::new(0u32));
        let m2 = m.clone();
        // Poison the mutex by panicking while holding the guard.
        let panicked = std::thread::spawn(move || {
            let _g = m2.lock().unwrap();
            panic!("poison the lock");
        })
        .join();
        assert!(panicked.is_err(), "the holder thread panicked");
        assert!(m.lock().is_err(), "mutex is now poisoned");

        // The plain unwrap would panic here; lock_or_recover yields a usable guard.
        let mut g = lock_or_recover(&m);
        *g += 1;
        assert_eq!(*g, 1, "recovered state is usable and mutable");
    }
}
