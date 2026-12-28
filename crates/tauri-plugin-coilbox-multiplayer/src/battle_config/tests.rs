use coilbox_lobby_protocol::{Battle, BattleStatus, Bot, MemberStatus, StartRect};

use coilbox_lobby_protocol::server::{parse_client_line, Outbound, PeerId, RoomConfig, RoomState};
use coilbox_lobby_protocol::{command, parse_line, password_hash, reduce};
use tauri_plugin_coilbox_play::script::generate_script;

use super::*;
use crate::hosting::tests::{a_relay, RELAYED_ENGINE_PORT};

/// A battle we've joined: us playing on team 0/ally 0 with a script password,
/// plus one AI bot on team 1/ally 1.
fn joined_state() -> LobbyState {
    let mut state = LobbyState::new();
    state.my_username = Some("me".into());

    let mut battle = Battle {
        id: 7,
        host: "hoster".into(),
        ip: "203.0.113.5".into(),
        port: "8452".into(),
        map: "Comet Catcher".into(),
        modname: "BAR test".into(),
        ..Default::default()
    };

    let me_status = MemberStatus {
        battle_status: BattleStatus {
            mode: true,
            team_id: 0,
            ally: 0,
            ..Default::default()
        },
        team_color: 0x0000FF, // pure red in 0xBBGGRR
        script_password: Some("sekret".into()),
    };
    battle.members.insert("me".into(), me_status);

    battle.bots.insert(
        "BARb".into(),
        Bot {
            name: "BARb".into(),
            owner: "me".into(),
            ai_dll: "BARb".into(),
            battle_status: BattleStatus {
                mode: true,
                team_id: 1,
                ally: 1,
                ..Default::default()
            },
            team_color: 0xFF0000, // pure blue in 0xBBGGRR
        },
    );

    battle
        .script_tags
        .insert("game/startpostype".into(), "2".into());
    battle
        .script_tags
        .insert("game/modoptions/maxunits".into(), "2000".into());
    battle
        .script_tags
        .insert("game/mapoptions/waterlevel".into(), "-50".into());

    state.battles.insert(7, battle);
    state.current_battle = Some(7);
    state
}

#[test]
fn build_config_maps_join_case() {
    let cfg = battle_to_config(&joined_state()).unwrap();
    assert_eq!(cfg["mapName"], "Comet Catcher");
    assert_eq!(cfg["gameType"], "BAR test");
    assert_eq!(cfg["myPlayerName"], "me");
    assert_eq!(cfg["isHost"], false);
    assert_eq!(cfg["hostIp"], "203.0.113.5");
    assert_eq!(cfg["hostPort"], 8452);
    assert_eq!(cfg["myPasswd"], "sekret");

    // One human player (us), not spectating, on team 0.
    let players = cfg["players"].as_array().unwrap();
    assert_eq!(players.len(), 1);
    assert_eq!(players[0]["name"], "me");
    assert_eq!(players[0]["spectator"], false);
    assert_eq!(players[0]["team"], 0);

    // The bot becomes an AI on team 1.
    let ais = cfg["ais"].as_array().unwrap();
    assert_eq!(ais.len(), 1);
    assert_eq!(ais[0]["shortName"], "BARb");
    assert_eq!(ais[0]["team"], 1);

    // Two teams (0 and 1) and two ally teams (0 and 1).
    assert_eq!(cfg["teams"].as_array().unwrap().len(), 2);
    assert_eq!(cfg["allyTeams"].as_array().unwrap().len(), 2);

    // 0x0000FF (0xBBGGRR) is pure red -> rgb [1, 0, 0].
    let red = &cfg["teams"][0]["rgbColor"];
    assert_eq!(red[0], 1.0);
    assert_eq!(red[1], 0.0);
    assert_eq!(red[2], 0.0);
}

#[test]
fn build_config_maps_script_tags_to_options() {
    let cfg = battle_to_config(&joined_state()).unwrap();
    assert_eq!(cfg["startPosType"], 2);
    assert_eq!(cfg["modOptions"]["maxunits"], "2000");
    assert_eq!(cfg["mapOptions"]["waterlevel"], "-50");
}

#[test]
fn build_config_errors_when_not_in_battle() {
    let mut state = LobbyState::new();
    state.my_username = Some("me".into());
    assert!(battle_to_config(&state).is_err());
}

/// A battle WE host, with deliberately non-contiguous wire team ids/allies so the
/// renumbering is actually exercised: us (team 3/ally 5), an ally (team 7/ally 5),
/// a spectator, and a bot (team 2/ally 9). `HOSTPORT` is 8452.
fn hosted_state() -> LobbyState {
    let mut state = LobbyState::new();
    state.my_username = Some("me".into());
    state.host_port = Some(8452);

    let mut battle = Battle {
        id: 9,
        host: "me".into(),
        port: "0".into(),
        map: "Comet Catcher".into(),
        modname: "BAR test".into(),
        ..Default::default()
    };
    let player = |team_id, ally, color| MemberStatus {
        battle_status: BattleStatus {
            mode: true,
            team_id,
            ally,
            ..Default::default()
        },
        team_color: color,
        script_password: None,
    };
    battle.members.insert("me".into(), player(3, 5, 0x0000FF));
    battle.members.insert("ally".into(), player(7, 5, 0x00FF00));
    battle.members.insert(
        "spec".into(),
        MemberStatus {
            battle_status: BattleStatus {
                mode: false,
                ..Default::default()
            },
            team_color: 0,
            script_password: None,
        },
    );
    battle.bots.insert(
        "BARb".into(),
        Bot {
            name: "BARb".into(),
            owner: "me".into(),
            ai_dll: "BARb".into(),
            battle_status: BattleStatus {
                mode: true,
                team_id: 2,
                ally: 9,
                ..Default::default()
            },
            team_color: 0xFF0000,
        },
    );
    battle.start_rects.insert(
        5,
        StartRect {
            left: 0,
            top: 0,
            right: 100,
            bottom: 200,
        },
    );
    battle.start_rects.insert(
        9,
        StartRect {
            left: 100,
            top: 0,
            right: 200,
            bottom: 200,
        },
    );

    // Two engine-native unit restrictions (both fully disabled, limit 0).
    battle
        .script_tags
        .insert("game/restrict/numrestrictions".into(), "2".into());
    battle
        .script_tags
        .insert("game/restrict/unit0".into(), "armcom".into());
    battle
        .script_tags
        .insert("game/restrict/limit0".into(), "0".into());
    battle
        .script_tags
        .insert("game/restrict/unit1".into(), "armflash".into());
    battle
        .script_tags
        .insert("game/restrict/limit1".into(), "0".into());

    state.battles.insert(9, battle);
    state.current_battle = Some(9);
    state
}

#[test]
fn host_config_is_host_and_binds_hostport() {
    let cfg = battle_to_host_config(&hosted_state(), None, false).unwrap();
    assert_eq!(cfg["isHost"], true);
    assert_eq!(cfg["hostIp"], "0.0.0.0");
    assert_eq!(cfg["hostPort"], 8452);
    assert_eq!(cfg["myPlayerName"], "me");
    // Host scripts carry no client script password.
    assert!(cfg.get("myPasswd").is_none());
}

/// A battle the lobby is advertising at the relay, which is what it looks
/// like from this end once `mp_open_battle` has opened one.
///
/// `battle.port` is the relay's port, because that is the port the lobby was
/// sent and the port it echoes back in `BATTLEOPENED`. `host_port` is empty
/// because `HOSTPORT` only ever arrives for a client that sent
/// `UDPSOURCEPORT`, which coilbox does not.
fn relayed_state() -> LobbyState {
    let mut state = hosted_state();
    state.host_port = None;
    if let Some(battle) = state.battles.get_mut(&9) {
        battle.port = "30001".into();
    }
    state
}

/// The third acceptance criterion of issue #2017, and the easiest thing in
/// it to get wrong.
///
/// A relayed battle is advertised at the relay's port, so that is the port
/// the lobby hands back. Binding the host's own engine to it would put the
/// engine on a number that means nothing on this machine, while the relay
/// agent went on delivering every player to the port it was started with. The
/// host would then be relaying a battle their own engine is not in.
#[test]
fn a_relayed_host_binds_its_own_engine_port_and_not_the_relays() {
    let cfg = battle_to_host_config(&relayed_state(), Some(&a_relay()), false).unwrap();
    assert_eq!(cfg["hostPort"], RELAYED_ENGINE_PORT);
    assert_ne!(
        cfg["hostPort"], 30001,
        "the relay's port is where players send, not where this engine listens"
    );
}

/// And the other half: the same battle with no relay is read the way it
/// always was, off the port the lobby named. This is what says the line above
/// is the relay changing the answer rather than the answer having been
/// nothing to do with the lobby all along.
#[test]
fn the_same_battle_without_a_relay_still_binds_the_port_the_lobby_named() {
    let cfg = battle_to_host_config(&relayed_state(), None, false).unwrap();
    assert_eq!(cfg["hostPort"], 30001);
    assert_eq!(cfg["hostIp"], "0.0.0.0");
}

/// The agent sends every player's traffic to `127.0.0.1:<engine port>`, so
/// that is the only address a relayed engine can usefully be listening at.
#[test]
fn a_relayed_host_listens_where_the_relay_agent_sends() {
    let cfg = battle_to_host_config(&relayed_state(), Some(&a_relay()), false).unwrap();
    assert_eq!(cfg["hostIp"], "127.0.0.1");
}

/// The engine warns about a loopback socket and is wrong to under a relay.
/// The start script is the file next to the infolog, so the explanation goes
/// in it, naming the relay so the note is about this battle rather than
/// relaying in general.
#[test]
fn a_relayed_host_says_in_its_script_why_loopback_is_deliberate() {
    let cfg = battle_to_host_config(&relayed_state(), Some(&a_relay()), false).unwrap();
    let note = cfg["hostLoopbackReason"]
        .as_str()
        .expect("a relayed host explains its loopback bind");
    assert!(note.contains("198.51.100.9:30001"), "got: {note}");

    // And a host that is not relayed says nothing, because for them the
    // engine's warning would be true.
    let direct = battle_to_host_config(&hosted_state(), None, false).unwrap();
    assert!(direct.get("hostLoopbackReason").is_none());
}

/// The launch is told whether its own battle is relayed, rather than
/// working it out from the route of the last battle hosted anywhere
/// (issue #2099).
///
/// This is what the in-game pill's warning and the engine named to the
/// sidecar both turn on, and the two directions cost different things. Said
/// falsely, an unrelated process decides when a relayed match ends. Not
/// said at all, the X on the pill ends a relayed game for everybody in it
/// with no warning, which is issue #2094.
///
/// Asserted next to the config rather than on its own, because the point is
/// that one relay handle produces both and a caller cannot pair the config
/// for one battle with the verdict for another.
#[test]
fn a_host_config_says_whether_that_battle_is_going_through_a_relay() {
    let relayed = host_config_answer(&relayed_state(), Some(&a_relay()), false).unwrap();
    assert_eq!(relayed["relayed"], true);
    assert_eq!(relayed["config"]["hostIp"], "127.0.0.1");

    let direct = host_config_answer(&hosted_state(), None, false).unwrap();
    assert_eq!(direct["relayed"], false);
    assert_eq!(direct["config"]["hostIp"], "0.0.0.0");
}

#[test]
fn host_config_renumbers_teams_and_allies_contiguously() {
    let cfg = battle_to_host_config(&hosted_state(), None, false).unwrap();

    // Wire teams {2,3,7} -> positions {0,1,2}; wire allies {5,9} -> {0,1}.
    let teams = cfg["teams"].as_array().unwrap();
    assert_eq!(teams.len(), 3);
    let ally_teams = cfg["allyTeams"].as_array().unwrap();
    assert_eq!(ally_teams.len(), 2);

    // Players (sorted by name): ally, me, spec. `me` (wire team 3) -> pos 1;
    // `ally` (wire team 7) -> pos 2; `spec` spectates (no team).
    let players = cfg["players"].as_array().unwrap();
    let by_name = |n: &str| players.iter().find(|p| p["name"] == n).unwrap();
    assert_eq!(by_name("me")["team"], 1);
    assert_eq!(by_name("ally")["team"], 2);
    assert_eq!(by_name("spec")["spectator"], true);
    assert!(by_name("spec").get("team").is_none());

    // The bot (wire team 2) renumbers to position 0.
    assert_eq!(cfg["ais"][0]["team"], 0);

    // Each team references a contiguous ally index (0 or 1): pos 0 = bot's
    // ally 9 -> 1; pos 1 = our ally 5 -> 0.
    assert_eq!(teams[0]["allyTeam"], 1);
    assert_eq!(teams[1]["allyTeam"], 0);
}

/// The engine runs an AI only where `AI.Host` matches the local player number,
/// so a hardcoded 0 hands our bots to whoever sorts first by name, and they then
/// never get placed. `me` hosts but is player 1 here, which is the whole point.
#[test]
fn host_config_points_ai_host_at_the_owning_player() {
    let cfg = battle_to_host_config(&hosted_state(), None, false).unwrap();
    let players = cfg["players"].as_array().unwrap();
    assert_eq!(players[0]["name"], "ally", "the host does not sort first");
    assert_eq!(players[1]["name"], "me");

    // BARb is owned by `me`, so it runs on player 1's machine, not player 0's.
    assert_eq!(cfg["ais"][0]["host"], 1);
}

#[test]
fn host_config_leads_an_ai_only_team_with_the_ai_host() {
    let cfg = battle_to_host_config(&hosted_state(), None, false).unwrap();
    let teams = cfg["teams"].as_array().unwrap();
    // Team pos 0 holds only BARb, owned by `me` -> player 1.
    assert_eq!(teams[0]["teamLeader"], 1);
}

#[test]
fn host_config_leads_human_teams_with_their_own_player() {
    let cfg = battle_to_host_config(&hosted_state(), None, false).unwrap();
    let teams = cfg["teams"].as_array().unwrap();
    // pos 1 is `me` (player 1); pos 2 is `ally` (player 0).
    assert_eq!(teams[1]["teamLeader"], 1);
    assert_eq!(teams[2]["teamLeader"], 0);
}

/// A bot whose owner left has no [PLAYER] section; naming it in `Host` is a
/// fatal content_error in the engine, so we take the team over instead.
#[test]
fn host_config_falls_back_to_us_for_an_orphaned_bot() {
    let mut state = hosted_state();
    let battle = state.battles.get_mut(&9).unwrap();
    battle.bots.get_mut("BARb").unwrap().owner = "departed".into();

    let cfg = battle_to_host_config(&state, None, false).unwrap();
    assert_eq!(cfg["ais"][0]["host"], 1, "falls back to us, not player 0");
    assert_eq!(cfg["teams"][0]["teamLeader"], 1);
}

/// A non-host member's bot runs on that member's machine, matching skylobby and
/// springlobby.
#[test]
fn host_config_points_a_guests_bot_at_the_guest() {
    let mut state = hosted_state();
    let battle = state.battles.get_mut(&9).unwrap();
    battle.bots.get_mut("BARb").unwrap().owner = "ally".into();

    let cfg = battle_to_host_config(&state, None, false).unwrap();
    assert_eq!(cfg["ais"][0]["host"], 0);
    assert_eq!(cfg["teams"][0]["teamLeader"], 0);
}

/// Every emitted TeamLeader/Host must name a real [PLAYERn], or the engine
/// throws "invalid AI.Host" / "Team N has invalid leader" and the script dies.
#[test]
fn host_config_player_references_are_all_in_range() {
    let cfg = battle_to_host_config(&hosted_state(), None, false).unwrap();
    let n = cfg["players"].as_array().unwrap().len();
    for team in cfg["teams"].as_array().unwrap() {
        assert!(team["teamLeader"].as_u64().unwrap() < n as u64);
    }
    for ai in cfg["ais"].as_array().unwrap() {
        assert!(ai["host"].as_u64().unwrap() < n as u64);
    }
}

#[test]
fn host_config_converts_start_rects_to_unit_grid() {
    let cfg = battle_to_host_config(&hosted_state(), None, false).unwrap();
    // Ally 5 -> index 0: rect (l0,t0,r100,b200) -> [top,left,bottom,right] in 0..1.
    let rect = &cfg["allyTeams"][0]["startRect"];
    assert_eq!(rect[0], 0.0); // top
    assert_eq!(rect[1], 0.0); // left
    assert_eq!(rect[2], 1.0); // bottom (200/200)
    assert_eq!(rect[3], 0.5); // right (100/200)
}

#[test]
fn host_config_errors_when_not_the_host() {
    // The join fixture is founded by "hoster", not us.
    assert!(battle_to_host_config(&joined_state(), None, false).is_err());
}

#[test]
fn host_config_includes_unit_restrictions() {
    let cfg = battle_to_host_config(&hosted_state(), None, false).unwrap();
    // Both restricted units surface as a name -> limit map the play crate
    // renders into the [RESTRICT] block.
    assert_eq!(cfg["restrictedUnits"]["armcom"], 0);
    assert_eq!(cfg["restrictedUnits"]["armflash"], 0);
    assert_eq!(cfg["restrictedUnits"].as_object().unwrap().len(), 2);
}

#[test]
fn split_script_tags_pairs_restrict_indices() {
    let mut tags = BTreeMap::new();
    tags.insert("game/restrict/numrestrictions".into(), "2".into());
    tags.insert("game/restrict/unit0".into(), "armcom".into());
    tags.insert("game/restrict/limit0".into(), "0".into());
    tags.insert("game/restrict/unit1".into(), "corak".into());
    tags.insert("game/restrict/limit1".into(), "5".into());
    // A limit with no matching unit is ignored; numrestrictions is advisory.
    tags.insert("game/restrict/limit9".into(), "0".into());

    let (_, _, _, restricted) = split_script_tags(&tags);
    assert_eq!(restricted.len(), 2);
    assert_eq!(restricted["armcom"], 0);
    assert_eq!(restricted["corak"], 5);
}

/// A direct room with the lobby state each client folds out of the lines the
/// room sends it, and nothing else. A client keeps no note of the script
/// password it sent with its join, and none has since 1.9.0.
pub(super) struct Direct {
    room: RoomState,
    clients: BTreeMap<PeerId, LobbyState>,
}

pub(super) const HOST: PeerId = 1;

impl Direct {
    /// A room `alice` hosts, with her as a player.
    pub(super) fn hosted(game: &str, map: &str, port: u16) -> Direct {
        let mut direct = Direct {
            room: RoomState::new(RoomConfig {
                host: "alice".into(),
                host_key_hash: password_hash("key"),
                ip: "127.0.0.1".into(),
                approve_joins: false,
            }),
            clients: BTreeMap::new(),
        };
        direct.log_in(HOST, "alice");
        direct.send(
            HOST,
            &command::open_battle(
                0, 0, "*", port, 16, -1, 0, -1, "spring", "1", map, "Room", game,
            ),
        );
        let seat = BattleStatus {
            mode: true,
            ..Default::default()
        };
        direct.send(HOST, &command::my_battle_status(seat, 255));
        direct
    }

    pub(super) fn log_in(&mut self, peer: PeerId, name: &str) {
        self.clients.insert(peer, LobbyState::new());
        let greeting = self.room.connect(peer);
        self.deliver(greeting);
        let hash = password_hash("key");
        self.send(
            peer,
            &command::login(name, &hash, "127.0.0.1", "Coilbox", "1", &["u", "sp"]),
        );
    }

    pub(super) fn drop_connection(&mut self, peer: PeerId) {
        self.clients.remove(&peer);
        let out = self.room.disconnect(peer);
        self.deliver(out);
    }

    pub(super) fn send(&mut self, peer: PeerId, line: &str) {
        let out = self.room.apply(peer, parse_client_line(line));
        self.deliver(out);
    }

    fn deliver(&mut self, out: Vec<Outbound>) {
        for sent in &out {
            for (peer, state) in &mut self.clients {
                if let Some(line) = sent.line_for(*peer) {
                    reduce(state, parse_line(line));
                }
            }
        }
    }

    /// What the host's coilbox launches with.
    pub(super) fn host_config(&self) -> Value {
        battle_to_host_config(&self.clients[&HOST], None, true).unwrap()
    }

    /// What a guest's coilbox launches with.
    pub(super) fn guest_config(&self, peer: PeerId) -> Value {
        battle_to_config(&self.clients[&peer]).unwrap()
    }
}

fn player<'a>(config: &'a Value, name: &str) -> &'a Value {
    let players = config["players"].as_array().unwrap();
    players.iter().find(|p| p["name"] == name).unwrap()
}

/// Both scripts come from what the room sent, and the engine lets the guest in
/// only if they agree.
#[test]
fn a_guest_sends_the_password_the_hosts_script_has_for_them() {
    let mut direct = Direct::hosted("A game", "A map", 8452);
    direct.log_in(2, "bob");
    direct.send(2, "JOINBATTLE 1 * 0f8fad5b-d9cb-469f-a165-70867728950e");
    direct.log_in(3, "carol");
    direct.send(3, "JOINBATTLE 1 * hers");

    let host = direct.host_config();
    for (peer, name) in [(2, "bob"), (3, "carol")] {
        let guest = direct.guest_config(peer);
        assert!(guest["myPasswd"].is_string(), "{name} has one: {guest}");
        assert_eq!(guest["myPasswd"], player(&host, name)["password"], "{name}");
    }
    assert_ne!(
        player(&host, "bob")["password"],
        player(&host, "carol")["password"]
    );
    assert!(player(&host, "alice")["password"].is_null());

    // A guest's own config holds nobody's password but theirs.
    let guest = direct.guest_config(2).to_string();
    assert!(!guest.contains("hers"), "{guest}");
    assert_eq!(guest.matches("0f8fad5b").count(), 1, "{guest}");
}

/// The host's engine is still running with the script it was started with, and
/// the guest's coilbox has restarted and makes a new password.
#[test]
fn a_guest_who_comes_back_sends_what_the_running_game_has_for_them() {
    let mut direct = Direct::hosted("A game", "A map", 8452);
    direct.log_in(2, "bob");
    direct.send(2, "JOINBATTLE 1 * first");
    let running = direct.host_config();

    direct.drop_connection(2);
    direct.log_in(3, "bob");
    direct.send(3, "JOINBATTLE 1 * second");
    assert_eq!(
        direct.guest_config(3)["myPasswd"],
        player(&running, "bob")["password"]
    );
}

/// No password on either side, which the engine takes as open.
#[test]
fn a_guest_without_a_password_has_none_in_the_hosts_script() {
    let mut direct = Direct::hosted("A game", "A map", 8452);
    direct.log_in(2, "bob");
    direct.send(2, "JOINBATTLE 1");
    assert!(player(&direct.host_config(), "bob")["password"].is_null());
    assert!(direct.guest_config(2)["myPasswd"].is_null());
    let script = generate_script(&serde_json::from_value(direct.host_config()).unwrap()).unwrap();
    assert!(!script.contains("Password"), "{script}");
}

/// A battle on a lobby server, with the lobby state each client folds out of
/// the lines uberserver sends it (`protocol/Battle.py`, `joinBattle`). It passes
/// on the script password a player sent to them and to the host, and to nobody
/// else.
pub(super) struct Lobby {
    clients: BTreeMap<String, LobbyState>,
}

impl Lobby {
    /// A battle `alice` hosts, with her as a player.
    pub(super) fn hosted(game: &str, map: &str, port: u16) -> Lobby {
        let mut lobby = Lobby {
            clients: BTreeMap::new(),
        };
        let opened = format!(
            "BATTLEOPENED 9 0 0 alice 127.0.0.1 {port} 8 0 0 -1 spring\t1\t{map}\tRoom\t{game}"
        );
        for name in ["alice", "bob", "carol"] {
            lobby.clients.insert(name.into(), LobbyState::new());
            lobby.tell(name, &format!("ACCEPTED {name}"));
            lobby.tell(name, &opened);
        }
        lobby.tell("alice", "OPENBATTLE 9");
        lobby.seats("alice");
        lobby
    }

    fn tell(&mut self, name: &str, line: &str) {
        reduce(self.clients.get_mut(name).unwrap(), parse_line(line));
    }

    fn tell_all(&mut self, line: &str) {
        for state in self.clients.values_mut() {
            reduce(state, parse_line(line));
        }
    }

    /// Everybody plays for themselves.
    fn seats(&mut self, name: &str) {
        let team = self.clients.keys().position(|n| n == name).unwrap() as u8;
        let seat = BattleStatus {
            mode: true,
            team_id: team,
            ally: team,
            ..Default::default()
        };
        self.tell_all(&format!("CLIENTBATTLESTATUS {name} {} 255", seat.to_int()));
    }

    pub(super) fn joins(&mut self, name: &str, password: Option<&str>) {
        self.tell(name, "JOINBATTLE 9 0");
        for client in ["alice", "bob", "carol"] {
            let told = password.filter(|_| client == "alice" || client == name);
            let told = told.map(|p| format!(" {p}")).unwrap_or_default();
            self.tell(client, &format!("JOINEDBATTLE 9 {name}{told}"));
        }
        self.seats(name);
    }

    pub(super) fn leaves(&mut self, name: &str) {
        self.tell_all(&format!("LEFTBATTLE 9 {name}"));
    }

    /// The lobby state of the host's coilbox.
    pub(super) fn host(&self) -> &LobbyState {
        &self.clients["alice"]
    }

    /// What the host's coilbox launches with.
    pub(super) fn host_config(&self) -> Value {
        battle_to_host_config(self.host(), None, false).unwrap()
    }

    /// What a guest's coilbox launches with.
    pub(super) fn guest_config(&self, name: &str) -> Value {
        battle_to_config(&self.clients[name]).unwrap()
    }
}

#[test]
fn a_battle_on_a_lobby_server_gives_both_sides_the_same_password() {
    let mut lobby = Lobby::hosted("A game", "A map", 8452);
    lobby.joins("bob", Some("0f8fad5b-d9cb-469f-a165-70867728950e"));
    lobby.joins("carol", Some("hers"));
    let host = lobby.host_config();
    for name in ["bob", "carol"] {
        let guest = lobby.guest_config(name);
        assert!(guest["myPasswd"].is_string(), "{name} has one: {guest}");
        assert_eq!(guest["myPasswd"], player(&host, name)["password"], "{name}");
        assert!(guest["passwordsNeedConsole"].is_null());
    }
    assert!(player(&host, "alice")["password"].is_null());
    assert_eq!(host["passwordsNeedConsole"], true);
}

/// The host's own never goes in, nor one a start script cannot hold.
#[test]
fn a_battle_on_a_lobby_server_leaves_out_what_the_script_cannot_use() {
    let mut lobby = Lobby::hosted("A game", "A map", 8452);
    lobby.tell("alice", "JOINEDBATTLE 9 alice own");
    lobby.joins("bob", Some("a;b"));
    lobby.joins("carol", None);
    let host = lobby.host_config();
    for name in ["alice", "bob", "carol"] {
        assert!(player(&host, name)["password"].is_null(), "{name}");
    }
    // Nothing in the script can change, so the launch needs nothing extra.
    assert!(host["passwordsNeedConsole"].is_null());
}

/// The room keeps a returning player's password the same, so the running game
/// never has to be told.
#[test]
fn a_direct_rooms_game_does_not_have_to_be_told_anything() {
    let mut direct = Direct::hosted("A game", "A map", 8452);
    direct.log_in(2, "bob");
    direct.send(2, "JOINBATTLE 1 * sent");
    let config = direct.host_config();
    assert_eq!(player(&config, "bob")["password"], "sent");
    assert!(config["passwordsNeedConsole"].is_null());
}
