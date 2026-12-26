//! A stand-in lobby server, coilbox's real connection to it, and a stand-in
//! engine on the other end of the real socket the game is told through.

use std::net::UdpSocket;
use std::time::{Duration, Instant};

use coilbox_lobby_protocol::{password_hash, LoginConfig, LoginMode};
use tauri::ipc::Channel;
use tokio::sync::mpsc::UnboundedSender;

use super::*;
use crate::conn;
use crate::conn::tests::lobby_that_says_what_it_is_told;
use crate::dmlog::ScratchLogs;

/// A limit for a test that hangs, not a measured time.
const PATIENCE: Duration = Duration::from_secs(10);

const OPENED: &str =
    "BATTLEOPENED 9 0 0 alice 192.0.2.4 8452 8 0 0 -1 spring\t105\tA map\tMine\tA game";

/// `alice`, logged in to a lobby of her own under `key`.
struct Alice {
    registry: Registry,
    key: String,
    lobby: UnboundedSender<String>,
    _logs: ScratchLogs,
}

impl Alice {
    async fn log_in(registry: &Registry, key: &str) -> Alice {
        let (addr, lobby) = lobby_that_says_what_it_is_told().await;
        let stream = tokio::net::TcpStream::connect(addr).await.expect("connect");
        let logs = ScratchLogs::new();
        conn::spawn_connection(
            registry.clone(),
            key.to_string(),
            Box::new(stream),
            LoginConfig {
                username: "alice".to_string(),
                password_hash: password_hash("hunter2"),
                local_ip: "127.0.0.1".to_string(),
                agent: "Coilbox test".to_string(),
                client_id: "1".to_string(),
                compat_flags: vec!["u".to_string(), "sp".to_string()],
                use_stls: false,
                mode: LoginMode::Login,
            },
            Channel::new(|_| Ok(())),
            logs.dms(key),
            logs.channels(key),
        );
        conn::wait_until_ready(registry, key, PATIENCE)
            .await
            .expect("logged in");
        Alice {
            registry: registry.clone(),
            key: key.to_string(),
            lobby,
            _logs: logs,
        }
    }

    /// Have the lobby say these, and wait until the connection has read them.
    async fn hears(&self, lines: &[&str]) {
        let marker = format!("read{}", lines.len());
        for line in lines {
            self.lobby.send(line.to_string()).unwrap();
        }
        self.lobby
            .send(format!("ADDUSER {marker} XX 5 Lobby"))
            .unwrap();
        self.until(|state| state.users.contains_key(&marker)).await;
        self.lobby.send(format!("REMOVEUSER {marker}")).unwrap();
        self.until(|state| !state.users.contains_key(&marker)).await;
    }

    async fn until(&self, done: impl Fn(&LobbyState) -> bool) {
        let state = self.registry.lock().unwrap()[&self.key].state.clone();
        let deadline = Instant::now() + PATIENCE;
        while !done(&state.lock().unwrap()) {
            assert!(Instant::now() < deadline, "the connection never read it");
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    }

    /// Host battle 9 with `bob` in it, who sent the password `first`.
    async fn hosts(&self) {
        self.hears(&[OPENED, "OPENBATTLE 9", "JOINEDBATTLE 9 bob first"])
            .await;
    }
}

/// A running game whose script asks `bob` for the password `first`, and the
/// engine playing it.
fn a_game() -> (Arc<Autohost>, UdpSocket) {
    let passwords = BTreeMap::from([("bob".to_string(), "first".to_string())]);
    let game = Autohost::bind(passwords).expect("bind");
    let engine = UdpSocket::bind(("127.0.0.1", 0)).expect("bind");
    engine.connect(("127.0.0.1", game.port())).expect("connect");
    engine.set_read_timeout(Some(PATIENCE)).unwrap();
    // The server says it has started.
    engine.send(&[0]).unwrap();
    (game, engine)
}

fn heard(engine: &UdpSocket) -> String {
    let mut buf = [0u8; 512];
    let len = engine.recv(&mut buf).expect("a command");
    String::from_utf8_lossy(&buf[..len]).into_owned()
}

#[tokio::test]
async fn a_player_who_joins_the_battle_again_can_get_back_into_the_game() {
    let registry = Registry::default();
    let alice = Alice::log_in(&registry, "alice@again").await;
    alice.hosts().await;
    let (game, engine) = a_game();
    follow(&registry, &alice.key, game.clone());

    alice
        .hears(&["LEFTBATTLE 9 bob", "JOINEDBATTLE 9 bob second"])
        .await;
    assert_eq!(heard(&engine), "/adduser bob second");
    game.close();
}

/// Between the start script being made and the game being followed.
#[tokio::test]
async fn a_player_who_joined_again_while_the_game_was_starting_can_get_in() {
    let registry = Registry::default();
    let alice = Alice::log_in(&registry, "alice@starting").await;
    alice.hosts().await;
    let (game, engine) = a_game();
    alice
        .hears(&["LEFTBATTLE 9 bob", "JOINEDBATTLE 9 bob second"])
        .await;
    follow(&registry, &alice.key, game.clone());
    assert_eq!(heard(&engine), "/adduser bob second");
    game.close();
}

#[tokio::test]
async fn only_a_player_the_game_asks_for_a_password_is_passed_on() {
    let registry = Registry::default();
    let alice = Alice::log_in(&registry, "alice@others").await;
    alice.hosts().await;
    let (game, engine) = a_game();
    follow(&registry, &alice.key, game.clone());

    alice
        .hears(&[
            // Not in the game's script, then somebody else's battle, then a
            // password that does not fit, then none at all.
            "JOINEDBATTLE 9 carol hers",
            "BATTLEOPENED 10 0 0 dave 192.0.2.5 8452 8 0 0 -1 spring\t105\tA map\tHis\tA game",
            "JOINEDBATTLE 10 bob theirs",
            "LEFTBATTLE 10 bob",
            "JOINEDBATTLE 9 bob a;b",
            "LEFTBATTLE 9 bob",
            "JOINEDBATTLE 9 bob",
            "LEFTBATTLE 9 bob",
            "JOINEDBATTLE 9 bob last",
        ])
        .await;
    assert_eq!(heard(&engine), "/adduser bob last", "and nothing before it");
    game.close();
}

/// The lobby closes the battle with the connection, so the host opens another.
#[tokio::test]
async fn a_host_whose_connection_dropped_still_lets_players_back_in() {
    let registry = Registry::default();
    let key = "alice@dropped";
    let first = Alice::log_in(&registry, key).await;
    first.hosts().await;
    let (game, engine) = a_game();
    follow(&registry, key, game.clone());

    let _ = registry.lock().unwrap()[key]
        .tx
        .send(conn::Outbound::Shutdown);
    let deadline = Instant::now() + PATIENCE;
    while registry.lock().unwrap().contains_key(key) {
        assert!(Instant::now() < deadline, "the connection never ended");
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    let second = Alice::log_in(&registry, key).await;
    second
        .hears(&[
            &OPENED.replace("BATTLEOPENED 9", "BATTLEOPENED 12"),
            "OPENBATTLE 12",
            "JOINEDBATTLE 12 bob second",
        ])
        .await;
    assert_eq!(heard(&engine), "/adduser bob second");
    game.close();
}

#[tokio::test]
async fn a_game_that_is_over_is_let_go_of() {
    let registry = Registry::default();
    let (over, _engine) = a_game();
    follow(&registry, "alice@over", over.clone());
    over.close();
    let (next, _engine) = a_game();
    follow(&registry, "alice@next", next.clone());
    let games = lock_or_recover(&GAMES);
    assert!(!games.contains_key("alice@over"));
    assert!(games.contains_key("alice@next"));
    next.close();
}
