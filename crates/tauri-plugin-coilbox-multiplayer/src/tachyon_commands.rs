//! The Tauri commands for what only Tachyon has: the browser sign-in, lobbies of
//! our own, parties and matchmaking.
//!
//! Kept apart from the modules they call because a command takes the registry of
//! live connections, or answers in the frontend's [`CliResult`], and those
//! modules know about neither.

use picoframe_core::CliResult;
use serde_json::json;
use tauri::State;

use crate::conn::{Registry, TachyonAction};
use crate::tachyon_action;
use coilbox_tachyon_client::tachyon_auth;
use coilbox_tachyon_client::tachyon_matchmaking::MatchmakingAction;
use coilbox_tachyon_client::tachyon_parties::PartyAction;
use coilbox_tachyon_client::tachyon_room::{NewLobby, RoomAction};

/// `mp_tachyon_sign_in`: run the OAuth browser sign-in against a Tachyon server and
/// keep the result.
///
/// `base_url` is the server's own origin, for example
/// `https://server4.beyondallreason.info`. Nothing below it is hardcoded: the
/// endpoints come from the server's discovery document.
///
/// This resolves only once the user has finished in the browser, which can take a
/// minute, or fails if they never do. No token comes back over IPC. The refresh
/// token goes to the OS keychain under `{serverId}:{username}` and the access token
/// stays in memory on the Rust side.
#[tauri::command]
pub(crate) async fn mp_tachyon_sign_in(
    base_url: String,
    server_id: String,
    username: String,
) -> CliResult {
    let open =
        |url: &str| tauri_plugin_opener::open_url(url, None::<&str>).map_err(|e| e.to_string());
    match tachyon_auth::sign_in_and_store(&base_url, &server_id, &username, open).await {
        Ok(()) => CliResult::ok(json!({})),
        Err(e) => CliResult::err(e.to_string()),
    }
}

/// `mp_tachyon_sign_out`: forget a Tachyon account on this machine, both the stored
/// refresh token and any access token still in memory.
///
/// It cannot go further than this machine. Teiserver has no RFC 7009 revocation
/// endpoint, so nothing can tell the server to throw its own copy away and the
/// refresh token stays valid there. Say that rather than promise more.
#[tauri::command]
pub(crate) async fn mp_tachyon_sign_out(server_id: String, username: String) -> CliResult {
    match tachyon_auth::sign_out(&server_id, &username).await {
        Ok(()) => CliResult::ok(json!({})),
        Err(e) => CliResult::err(e.to_string()),
    }
}

/// `mp_tachyon_signed_in`: whether a connect for this account can get a token
/// without opening a browser.
///
/// False once the server has refused the stored sign-in, which is what tells an
/// auto-reconnect to stop rather than retry a refusal that will not change.
#[tauri::command]
pub(crate) async fn mp_tachyon_signed_in(server_id: String, username: String) -> CliResult {
    match tachyon_auth::signed_in(&server_id, &username).await {
        Ok(signed_in) => CliResult::ok(json!({ "signedIn": signed_in })),
        Err(e) => CliResult::err(e.to_string()),
    }
}

/// `mp_create_lobby`, Tachyon only: make a lobby of our own.
///
/// A lobby is not a battle this machine hosts. It is a room the server owns,
/// which we are put in as its first player, and the match only gets a machine to
/// run on when a member asks for it to start. So there is no port, no NAT mode
/// and no content hash to send, and nothing here seats us as a host.
#[tauri::command]
pub(crate) fn mp_create_lobby(
    registry: State<'_, Registry>,
    server_key: String,
    name: String,
    map_name: String,
    ally_teams: u8,
    players_per_team: u8,
    bosses_enabled: bool,
) -> CliResult {
    tachyon_action(
        registry.inner(),
        &server_key,
        TachyonAction::CreateLobby(NewLobby {
            name,
            map_name,
            ally_teams,
            players_per_team,
            bosses_enabled,
        }),
    )
    .unwrap_or_else(|| CliResult::err("this server hosts battles rather than lobbies"))
}

/// `mp_appoint_boss`, Tachyon only: make a member a boss, so they may change the
/// lobby. Tachyon has no founder, and a boss is the nearest thing it has.
#[tauri::command]
pub(crate) fn mp_appoint_boss(
    registry: State<'_, Registry>,
    server_key: String,
    username: String,
) -> CliResult {
    tachyon_action(
        registry.inner(),
        &server_key,
        TachyonAction::Room(RoomAction::AppointBoss { username }),
    )
    .unwrap_or_else(|| CliResult::err("this server does not have bosses"))
}

/// `mp_unboss`, Tachyon only: stand a boss down.
#[tauri::command]
pub(crate) fn mp_unboss(
    registry: State<'_, Registry>,
    server_key: String,
    username: String,
) -> CliResult {
    tachyon_action(
        registry.inner(),
        &server_key,
        TachyonAction::Room(RoomAction::Unboss { username }),
    )
    .unwrap_or_else(|| CliResult::err("this server does not have bosses"))
}

/// Queue one party action, refusing on a connection with no parties.
///
/// The seven commands differ only in the action they name, so the refusal and
/// the Tachyon test are written once. TASServer has no parties at all, which is
/// why there is no line to fall back to.
fn party_action(registry: &Registry, server_key: &str, action: PartyAction) -> CliResult {
    tachyon_action(registry, server_key, TachyonAction::Party(action))
        .unwrap_or_else(|| CliResult::err("this server does not have parties"))
}

/// `mp_party_create`, Tachyon only: start a party of your own.
#[tauri::command]
pub(crate) fn mp_party_create(registry: State<'_, Registry>, server_key: String) -> CliResult {
    party_action(registry.inner(), &server_key, PartyAction::Create)
}

/// `mp_party_leave`, Tachyon only: leave the party you are in.
#[tauri::command]
pub(crate) fn mp_party_leave(registry: State<'_, Registry>, server_key: String) -> CliResult {
    party_action(registry.inner(), &server_key, PartyAction::Leave)
}

/// `mp_party_invite`, Tachyon only: ask somebody into your party.
#[tauri::command]
pub(crate) fn mp_party_invite(
    registry: State<'_, Registry>,
    server_key: String,
    username: String,
) -> CliResult {
    party_action(registry.inner(), &server_key, PartyAction::Invite(username))
}

/// `mp_party_cancel_invite`, Tachyon only: withdraw an invitation you sent.
#[tauri::command]
pub(crate) fn mp_party_cancel_invite(
    registry: State<'_, Registry>,
    server_key: String,
    username: String,
) -> CliResult {
    party_action(
        registry.inner(),
        &server_key,
        PartyAction::CancelInvite(username),
    )
}

/// `mp_party_kick_member`, Tachyon only: put a member out of your party.
#[tauri::command]
pub(crate) fn mp_party_kick_member(
    registry: State<'_, Registry>,
    server_key: String,
    username: String,
) -> CliResult {
    party_action(registry.inner(), &server_key, PartyAction::Kick(username))
}

/// `mp_party_accept_invite`, Tachyon only: take up an invitation. A party has no
/// name, so it is named by the id the state carries.
#[tauri::command]
pub(crate) fn mp_party_accept_invite(
    registry: State<'_, Registry>,
    server_key: String,
    party_id: String,
) -> CliResult {
    party_action(registry.inner(), &server_key, PartyAction::Accept(party_id))
}

/// `mp_party_decline_invite`, Tachyon only: turn an invitation down.
#[tauri::command]
pub(crate) fn mp_party_decline_invite(
    registry: State<'_, Registry>,
    server_key: String,
    party_id: String,
) -> CliResult {
    party_action(
        registry.inner(),
        &server_key,
        PartyAction::Decline(party_id),
    )
}

/// Queue one matchmaking action, refusing on a connection with no matchmaking.
///
/// The four commands differ only in the action they name, so the refusal and the
/// Tachyon test are written once. TASServer has no matchmaking at all, which is
/// why there is no line to fall back to.
fn matchmaking_action(
    registry: &Registry,
    server_key: &str,
    action: MatchmakingAction,
) -> CliResult {
    tachyon_action(registry, server_key, TachyonAction::Matchmaking(action))
        .unwrap_or_else(|| CliResult::err("this server does not have matchmaking"))
}

/// `mp_matchmaking_list`, Tachyon only: fetch the queues on offer. The
/// connection asks once as it comes up, so this is the screen asking again.
#[tauri::command]
pub(crate) fn mp_matchmaking_list(registry: State<'_, Registry>, server_key: String) -> CliResult {
    matchmaking_action(registry.inner(), &server_key, MatchmakingAction::List)
}

/// `mp_matchmaking_queue`, Tachyon only: start searching in one queue. A party
/// searches as one, so this puts every member of yours in it.
#[tauri::command]
pub(crate) fn mp_matchmaking_queue(
    registry: State<'_, Registry>,
    server_key: String,
    queue_id: String,
) -> CliResult {
    matchmaking_action(
        registry.inner(),
        &server_key,
        MatchmakingAction::Search(queue_id),
    )
}

/// `mp_matchmaking_ready`, Tachyon only: accept the match the server has found.
#[tauri::command]
pub(crate) fn mp_matchmaking_ready(registry: State<'_, Registry>, server_key: String) -> CliResult {
    matchmaking_action(registry.inner(), &server_key, MatchmakingAction::Accept)
}

/// `mp_matchmaking_cancel`, Tachyon only: stop searching, or turn down a match
/// that has been found.
#[tauri::command]
pub(crate) fn mp_matchmaking_cancel(
    registry: State<'_, Registry>,
    server_key: String,
) -> CliResult {
    matchmaking_action(registry.inner(), &server_key, MatchmakingAction::Cancel)
}
