//! Telling a game this coilbox hosts on a lobby server about a player who joins
//! its battle again while it runs.
//!
//! Their lobby client sends a new script password with every join, and the
//! running engine still has the one from its start script.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

use coilbox_lobby_protocol::{fits_start_script, LobbyState};
use picoframe_core::CliResult;
use serde_json::json;
use tauri::{Runtime, State};
use tauri_plugin_coilbox_play::autohost::Autohost;

use crate::conn::Registry;
use crate::lock_or_recover;

/// The running game hosted from each connection, by server key.
///
/// Apart from the connection, because one that drops and comes back is a new
/// one, and the game runs on through that.
static GAMES: Mutex<BTreeMap<String, Arc<Autohost>>> = Mutex::new(BTreeMap::new());

fn tell(game: &Autohost, name: &str, password: &str) {
    if !fits_start_script(password) {
        return;
    }
    if let Err(e) = game.set_password(name, password) {
        eprintln!("multiplayer: {e}");
    }
}

/// Tie a running game to the connection its battle is on.
pub(crate) fn follow(registry: &Registry, server_key: &str, game: Arc<Autohost>) {
    {
        let mut games = lock_or_recover(&GAMES);
        games.retain(|_, game| !game.is_closed());
        games.insert(server_key.to_string(), game.clone());
    }
    let state = lock_or_recover(registry)
        .get(server_key)
        .map(|conn| conn.state.clone());
    let Some(state) = state else {
        return;
    };
    // Somebody can have joined again since the start script was made. The state
    // stays locked until they are all told, so a password that arrives now is
    // sent after these and not before.
    let state = lock_or_recover(&state);
    let battle = state.current_battle.and_then(|id| state.battles.get(&id));
    if let Some(battle) = battle.filter(|b| state.my_username.as_ref() == Some(&b.host)) {
        for (name, member) in &battle.members {
            if let Some(password) = &member.script_password {
                tell(&game, name, password);
            }
        }
    }
}

/// A player joined battle `id` with this script password. Called once `state`
/// has them, so [`follow`] cannot miss a player this did.
pub(crate) fn joined(
    server_key: &str,
    state: &Mutex<LobbyState>,
    id: u32,
    name: &str,
    password: &str,
) {
    let ours = {
        let state = lock_or_recover(state);
        let host = state.battles.get(&id).map(|battle| &battle.host);
        host.is_some() && host == state.my_username.as_ref()
    };
    let game = lock_or_recover(&GAMES).get(server_key).cloned();
    if let Some(game) = game.filter(|_| ours) {
        tell(&game, name, password);
    }
}

/// `mp_follow_hosted_game`: tie the game coilbox has just launched to the
/// connection its battle is on, so a player who joins the battle again while it
/// runs can get back into it.
///
/// Takes a run id and looks the game up at the moment of asking, for the reason
/// [`crate::hosting::mp_watch_engine`] does. Answers `following: false` for a
/// game with no script passwords, which lets everybody back in as it is.
#[tauri::command]
pub(crate) fn mp_follow_hosted_game<R: Runtime>(
    app: tauri::AppHandle<R>,
    registry: State<'_, Registry>,
    server_key: String,
    run_id: String,
) -> CliResult {
    let game = tauri_plugin_coilbox_play::autohost_of(&app, &run_id);
    let following = game.is_some();
    if let Some(game) = game {
        follow(&registry, &server_key, game);
    }
    CliResult::ok(json!({ "following": following }))
}

#[cfg(test)]
pub(crate) mod tests;
