//! The battle we are in, as the `play` plugin's `BattleConfig`, which is what the
//! engine's start script is written from. One mapping for joining somebody
//! else's game and one for hosting our own.

use std::collections::{BTreeMap, BTreeSet};

use coilbox_lobby_protocol::{fits_start_script, team_color_rgb, LobbyState};
use picoframe_core::CliResult;
use serde_json::{json, Value};
use tauri::State;
use tauri_plugin_coilbox_play::script::{Ai, AllyTeam, BattleConfig, Player, Team};

use crate::conn::{ConnProtocol, Registry};
use crate::{lock_or_recover, relay_host};

/// The engine option maps parsed out of a battle's script tags: start-pos type,
/// mod options, map options, and unit restrictions (unit name -> limit).
type SplitTags = (
    u8,
    BTreeMap<String, String>,
    BTreeMap<String, String>,
    BTreeMap<String, u32>,
);

/// Split a battle's opaque `script_tags` into the engine option maps the `play`
/// `BattleConfig` consumes. Keys are matched case-insensitively (SPADS lowercases
/// tag paths, but the engine is case-insensitive): `game/startpostype`,
/// `game/modoptions/<k>`, `game/mapoptions/<k>`, and the engine-native unit
/// restrictions `game/restrict/unit<N>` + `game/restrict/limit<N>` (paired by
/// index into a unit-name -> limit map; `numrestrictions` is advisory and
/// ignored — we key off the actual `unit<N>` tags). Anything else is ignored.
fn split_script_tags(tags: &BTreeMap<String, String>) -> SplitTags {
    const MOD: &str = "game/modoptions/";
    const MAP: &str = "game/mapoptions/";
    const RESTRICT: &str = "game/restrict/";
    let mut start_pos_type = 0u8;
    let mut mod_opts = BTreeMap::new();
    let mut map_opts = BTreeMap::new();
    // Restrictions arrive as parallel `unit<N>`/`limit<N>` tags; collect each by
    // index, then pair them (a limit missing its unit is dropped; a unit missing
    // its limit disables fully, limit 0).
    let mut units: BTreeMap<u32, String> = BTreeMap::new();
    let mut limits: BTreeMap<u32, u32> = BTreeMap::new();
    for (k, v) in tags {
        let lk = k.to_ascii_lowercase();
        if lk == "game/startpostype" {
            start_pos_type = v.trim().parse().unwrap_or(0);
        } else if let Some(name) = lk.strip_prefix(MOD) {
            mod_opts.insert(name.to_string(), v.clone());
        } else if let Some(name) = lk.strip_prefix(MAP) {
            map_opts.insert(name.to_string(), v.clone());
        } else if let Some(rest) = lk.strip_prefix(RESTRICT) {
            if let Some(idx) = rest
                .strip_prefix("unit")
                .and_then(|n| n.parse::<u32>().ok())
            {
                units.insert(idx, v.clone());
            } else if let Some(idx) = rest
                .strip_prefix("limit")
                .and_then(|n| n.parse::<u32>().ok())
            {
                limits.insert(idx, v.trim().parse().unwrap_or(0));
            }
        }
    }
    let mut restricted_units = BTreeMap::new();
    for (idx, name) in units {
        if name.is_empty() {
            continue;
        }
        restricted_units.insert(name, limits.get(&idx).copied().unwrap_or(0));
    }
    (start_pos_type, mod_opts, map_opts, restricted_units)
}

/// Map the connection's current battle into the `play` plugin's `BattleConfig`
/// JSON shape, so the frontend can pass it straight to `playLaunch` to join the
/// game. This targets the JOIN-a-battle client case (`isHost: false`), where the
/// engine reads only `myPlayerName`/`hostIp`/`hostPort`/`myPasswd` — the host
/// relays the real team/player layout over the wire.
///
/// TODO(host): the `teams`/`allyTeams`/`players[].team` we synthesize key off the
/// wire `team_id`/`ally` bitfields rather than positional engine indices, so they
/// are only a best-effort approximation and are not consumed on the join path. A
/// hosting-side mapping would need to renumber teams into a contiguous 0..N index
/// space.
fn battle_to_config(state: &LobbyState) -> Result<Value, String> {
    let bid = state.current_battle.ok_or("not currently in a battle")?;
    let battle = state
        .battles
        .get(&bid)
        .ok_or("current battle missing from state")?;
    let me = state
        .my_username
        .clone()
        .ok_or("not logged in (no username)")?;

    // Deterministic ordering so the output (and its test) is stable.
    let mut members: Vec<_> = battle.members.iter().collect();
    members.sort_by(|a, b| a.0.cmp(b.0));

    let mut players = Vec::new();
    let mut teams: BTreeMap<u8, Team> = BTreeMap::new();
    let mut allies: BTreeSet<u8> = BTreeSet::new();

    for (name, ms) in members {
        let bs = ms.battle_status;
        let is_player = bs.mode; // mode == true -> playing, false -> spectating
        let mut player = Player {
            name: name.clone(),
            spectator: !is_player,
            team: None,
            password: None,
        };
        if is_player {
            player.team = Some(u32::from(bs.team_id));
            teams
                .entry(bs.team_id)
                .or_insert_with(|| team_value(bs.ally, ms.team_color));
            allies.insert(bs.ally);
        }
        players.push(player);
    }

    let mut bots: Vec<_> = battle.bots.iter().collect();
    bots.sort_by(|a, b| a.0.cmp(b.0));
    let mut ais = Vec::new();
    for (name, bot) in bots {
        let bs = bot.battle_status;
        ais.push(Ai {
            name: name.clone(),
            short_name: bot.ai_dll.clone(),
            team: u32::from(bs.team_id),
            host: 0,
            ..Default::default()
        });
        teams
            .entry(bs.team_id)
            .or_insert_with(|| team_value(bs.ally, bot.team_color));
        allies.insert(bs.ally);
    }

    // Joiners get a minimal client script from the host engine and RESTRICT is
    // host-authoritative (engine-level), so the join config drops restrictions.
    let (start_pos_type, mod_options, map_options, _restricted_units) =
        split_script_tags(&battle.script_tags);

    let ally_teams: Vec<AllyTeam> = allies
        .iter()
        .map(|_| AllyTeam {
            num_allies: 0,
            start_rect: None,
        })
        .collect();
    let my_passwd = battle
        .members
        .get(&me)
        .and_then(|m| m.script_password.clone());

    to_config_value(BattleConfig {
        map_name: battle.map.clone(),
        game_type: battle.modname.clone(),
        my_player_name: me,
        start_pos_type,
        mod_options,
        map_options,
        players,
        ais,
        teams: teams.into_values().collect(),
        ally_teams,
        is_host: false,
        host_ip: Some(battle.ip.clone()),
        host_port: battle.port.parse::<u16>().ok(),
        my_passwd,
        ..Default::default()
    })
}

/// Serialize a typed `BattleConfig` to the `Value` these builders hand back, the
/// one boundary where a `BattleConfig` becomes JSON instead of being built as
/// JSON by hand field by field.
fn to_config_value(cfg: BattleConfig) -> Result<Value, String> {
    serde_json::to_value(cfg).map_err(|e| format!("failed to serialize battle config: {e}"))
}

/// One `teams[]` entry: RGB normalized to the engine's 0..1 floats.
fn team_value(ally: u8, color: u32) -> Team {
    let (r, g, b) = team_color_rgb(color);
    Team {
        team_leader: 0,
        ally_team: u32::from(ally),
        rgb_color: [r as f32 / 255.0, g as f32 / 255.0, b as f32 / 255.0],
        ..Default::default()
    }
}

/// Map the current battle into a HOST-mode `BattleConfig` (`isHost:true`), binding
/// the engine to our assigned `HOSTPORT`. Unlike the join builder this renumbers the
/// wire `team_id`/`ally` bitfields into the contiguous 0..N index space the engine's
/// positional `[TEAMn]`/`[ALLYTEAMn]` blocks require (see `TODO(host)` above), so
/// `players[].team` indexes the `teams[]` array directly.
///
/// `direct` says the battle is in a direct room, which gives a returning player
/// the script password they had. A lobby server gives them the new one they sent,
/// so the config for one says the running game has to be told.
///
/// `relay` is set when this battle is being hosted through the lobby's relay, and
/// it changes both halves of where the engine listens. Read the comment at the
/// bottom of this function before changing either.
fn battle_to_host_config(
    state: &LobbyState,
    relay: Option<&relay_host::RelayHost>,
    direct: bool,
) -> Result<Value, String> {
    let bid = state.current_battle.ok_or("not currently in a battle")?;
    let battle = state
        .battles
        .get(&bid)
        .ok_or("current battle missing from state")?;
    let me = state
        .my_username
        .clone()
        .ok_or("not logged in (no username)")?;
    if battle.host != me {
        return Err("not the host of this battle".into());
    }

    // Deterministic ordering so the output (and its test) is stable.
    let mut members: Vec<_> = battle.members.iter().collect();
    members.sort_by(|a, b| a.0.cmp(b.0));
    let mut bots: Vec<_> = battle.bots.iter().collect();
    bots.sort_by(|a, b| a.0.cmp(b.0));

    // The distinct wire team ids + ally numbers actually in play, each mapped to a
    // contiguous engine index (BTreeSet keeps the mapping stable + gap-free).
    let mut team_ids: BTreeSet<u8> = BTreeSet::new();
    let mut ally_ids: BTreeSet<u8> = BTreeSet::new();
    for (_, ms) in &members {
        if ms.battle_status.mode {
            team_ids.insert(ms.battle_status.team_id);
            ally_ids.insert(ms.battle_status.ally);
        }
    }
    for (_, bot) in &bots {
        team_ids.insert(bot.battle_status.team_id);
        ally_ids.insert(bot.battle_status.ally);
    }
    let team_index: BTreeMap<u8, usize> =
        team_ids.iter().enumerate().map(|(i, t)| (*t, i)).collect();
    let ally_index: BTreeMap<u8, usize> =
        ally_ids.iter().enumerate().map(|(i, a)| (*a, i)).collect();

    // `[PLAYERn]` is positional, so a member's index in this (sorted) list *is* its
    // engine player number. `AI.Host` and `Team.TeamLeader` are both player numbers
    // and have to be looked up here rather than assumed: sorting by name means the
    // host is rarely player 0.
    let player_index: BTreeMap<&str, usize> = members
        .iter()
        .enumerate()
        .map(|(i, (name, _))| (name.as_str(), i))
        .collect();
    let my_index = player_index.get(me.as_str()).copied().unwrap_or(0);

    let mut teams: BTreeMap<usize, Team> = BTreeMap::new();
    let mut players = Vec::new();
    for (i, (name, ms)) in members.iter().enumerate() {
        let bs = ms.battle_status;
        let mut player = Player {
            name: (*name).clone(),
            spectator: !bs.mode,
            team: None,
            // The engine does not ask its own host for one.
            password: ms
                .script_password
                .clone()
                .filter(|sent| **name != me && fits_start_script(sent)),
        };
        if bs.mode {
            let pos = team_index[&bs.team_id];
            player.team = Some(pos as u32);
            teams
                .entry(pos)
                .or_insert_with(|| host_team_value(ally_index[&bs.ally], ms.team_color, i));
        }
        players.push(player);
    }

    let passwords_need_console = !direct && players.iter().any(|p| p.password.is_some());

    let mut ais = Vec::new();
    for (name, bot) in &bots {
        let bs = bot.battle_status;
        let pos = team_index[&bs.team_id];
        // The engine runs an AI only on the machine whose player number matches
        // `Host` (SkirmishAIHandler::IsLocalSkirmishAI), so it must name the bot's
        // owner. An owner who has since left the battle has no [PLAYER] section, and
        // a Host naming one is a fatal content_error, so fall back to ourselves.
        let owner = player_index
            .get(bot.owner.as_str())
            .copied()
            .unwrap_or(my_index);
        ais.push(Ai {
            name: (*name).clone(),
            short_name: bot.ai_dll.clone(),
            team: pos as u32,
            host: owner as u32,
            ..Default::default()
        });
        // Members are walked first, so this only fires for an AI-only team, whose
        // leader is by convention the player hosting the AI.
        teams
            .entry(pos)
            .or_insert_with(|| host_team_value(ally_index[&bs.ally], bot.team_color, owner));
    }

    let (start_pos_type, mod_options, map_options, restricted_units) =
        split_script_tags(&battle.script_tags);

    // One [ALLYTEAM] per distinct ally, in contiguous order, carrying its start box
    // (converted from the 0..200 wire grid to the engine's 0..1
    // `[top, left, bottom, right]`).
    let ally_teams: Vec<AllyTeam> = ally_ids
        .iter()
        .map(|raw| AllyTeam {
            num_allies: 0,
            start_rect: battle.start_rects.get(raw).map(|r| {
                [
                    r.top as f32 / 200.0,
                    r.left as f32 / 200.0,
                    r.bottom as f32 / 200.0,
                    r.right as f32 / 200.0,
                ]
            }),
        })
        .collect();

    // Where the host's engine listens, which is not where the battle is
    // advertised once a relay is involved.
    //
    // Without a relay these are the same thing: the engine binds every interface
    // on the port the battle was opened at, and joiners arrive on it straight
    // from the internet.
    //
    // With one they are two different machines. The battle is advertised at an
    // allocation on the relay server, so `battle.port` is the relay's port and
    // binding the engine to it would put the engine on a number that means
    // nothing here. The relay agent sends every player's traffic to
    // `127.0.0.1:<engine port>` (`coilbox-relay-agent`, `main.rs:380`), so that
    // is the only address the engine can usefully be at, and the port has to be
    // the one the agent was started with rather than anything the lobby echoed
    // back.
    //
    // The host still plays in their own battle, and does not go through the relay
    // to do it. `CPreGame` gives a host `InitLocalClient()`
    // (`rts/Game/PreGame.cpp:92`), an in-process connection, so `HostIP` only
    // ever decides where the host's own server binds. Narrowing it to loopback
    // costs the host's client nothing.
    //
    // The engine logs `opening socket on loopback address, other users will not
    // be able to connect!` when it binds one (`rts/System/Net/UDPListener.cpp`,
    // `TryBindSocket`). It is a warning rather than a refusal, and under a relay
    // it is untrue: other users connect to the relay, and the relay agent
    // connects here. Nothing can stop the engine saying it, so
    // `hostLoopbackReason` puts the explanation into the start script as a
    // comment, which is the file sitting next to the infolog somebody has just
    // read the warning in.
    let (host_ip, host_port) = match relay {
        Some(relay) => ("127.0.0.1", Some(relay.engine_port)),
        None => (
            "0.0.0.0",
            state.host_port.or_else(|| battle.port.parse::<u16>().ok()),
        ),
    };

    let host_loopback_reason = relay.map(|relay| {
        format!(
            "This battle is relayed through {}, so the engine listens on loopback and the relay \
             agent carries every player to it. The engine's warning about a loopback socket does \
             not apply.",
            relay.relayed
        )
    });

    to_config_value(BattleConfig {
        map_name: battle.map.clone(),
        game_type: battle.modname.clone(),
        my_player_name: me,
        start_pos_type,
        mod_options,
        map_options,
        restricted_units,
        players,
        ais,
        teams: teams.into_values().collect(),
        ally_teams,
        is_host: true,
        host_ip: Some(host_ip.to_string()),
        host_port,
        host_loopback_reason,
        passwords_need_console,
        ..Default::default()
    })
}

/// One host-mode `teams[]` entry, with an already-renumbered ally index and the
/// player number leading the team.
fn host_team_value(ally: usize, color: u32, leader: usize) -> Team {
    let (r, g, b) = team_color_rgb(color);
    Team {
        team_leader: leader as u32,
        ally_team: ally as u32,
        rgb_color: [r as f32 / 255.0, g as f32 / 255.0, b as f32 / 255.0],
        ..Default::default()
    }
}

/// `mp_build_host_config` — return the current (hosted) battle as a host-mode
/// `play` `BattleConfig`, and say whether that battle is going through a relay.
///
/// `relayed` is the same handle the config is built from, said out loud. The
/// launch needs it: the in-game pill's warning and the engine it names to the
/// sidecar both turn on whether this game is the relayed one, and until issue
/// #2099 the launch worked that out from a module singleton holding the route
/// of the last battle this client hosted anywhere. Here it is a fact about the
/// connection whose battle is being launched, read under the same lock as the
/// config, so the two cannot come from different battles.
///
/// `direct` is whether the battle is in a direct room, which the frontend knows
/// from how it connected. See [`battle_to_host_config`].
///
/// The handle is exactly "the relay the battle currently open on this
/// connection is hosted through". `open_battle` in `hosting.rs` drops it before
/// every attempt and [`crate::hosting::forget_relay`] drops it when the host
/// leaves, so it never outlives the battle it describes.
#[tauri::command]
pub(crate) fn mp_build_host_config(
    registry: State<'_, Registry>,
    server_key: String,
    direct: bool,
) -> CliResult {
    let map = lock_or_recover(&registry);
    match map.get(&server_key) {
        Some(conn) => {
            let relay = lock_or_recover(&conn.relay);
            let state = lock_or_recover(&conn.state);
            match host_config_answer(&state, relay.as_ref(), direct) {
                Ok(answer) => CliResult::ok(answer),
                Err(e) => CliResult::err(e),
            }
        }
        None => CliResult::err(format!("not connected: {server_key}")),
    }
}

/// Both halves of [`mp_build_host_config`]'s answer, built from one relay
/// handle so they cannot disagree about whether this battle is relayed.
fn host_config_answer(
    state: &LobbyState,
    relay: Option<&relay_host::RelayHost>,
    direct: bool,
) -> Result<Value, String> {
    Ok(json!({
        "config": battle_to_host_config(state, relay, direct)?,
        "relayed": relay.is_some(),
    }))
}

/// `mp_build_battle_config` — return the current battle as a `play` `BattleConfig`.
///
/// A Tachyon battle is not built from the lobby at all. The server picks an
/// autohost and tells each player where to connect in a `battle/start` request,
/// so the config the connection built from that request is the only one there
/// is, and until one arrives there is nothing to launch. A Zero-K battle is the
/// same, with `ConnectSpring` in place of `battle/start`.
#[tauri::command]
pub(crate) fn mp_build_battle_config(
    registry: State<'_, Registry>,
    server_key: String,
) -> CliResult {
    let map = lock_or_recover(&registry);
    match map.get(&server_key) {
        Some(conn) if matches!(conn.protocol, ConnProtocol::Tachyon | ConnProtocol::Zerok) => {
            match lock_or_recover(&conn.started).clone() {
                // Nothing needs opening through a router: the address is the
                // server's own autohost.
                Some(config) => CliResult::ok(json!({ "config": config, "natType": "0" })),
                None => CliResult::err("this lobby has not started a battle"),
            }
        }
        Some(conn) => {
            let state = lock_or_recover(&conn.state);
            match battle_to_config(&state) {
                // The NAT mode rides alongside the config rather than inside it:
                // it is a lobby-level fact about how to reach the host, not
                // something the engine's start script has a slot for.
                Ok(config) => {
                    let nat_type = state
                        .current_battle
                        .and_then(|id| state.battles.get(&id))
                        .map(|b| b.nat_type.clone())
                        .unwrap_or_default();
                    CliResult::ok(json!({ "config": config, "natType": nat_type }))
                }
                Err(e) => CliResult::err(e),
            }
        }
        None => CliResult::err(format!("not connected: {server_key}")),
    }
}

#[cfg(test)]
mod tests;

#[cfg(all(test, unix))]
mod headless;
