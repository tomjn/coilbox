use std::sync::Mutex;

use coilbox_lobby_protocol::{LobbyState, LoginPhase};
use tauri::ipc::Channel;
use tauri::test::{mock_app, mock_builder, mock_context, noop_assets, MockRuntime};
use tauri::{RunEvent, WebviewWindowBuilder};

use super::*;
use crate::conn::Outbound;
use crate::relay_host::tests::hosting_and_renewing;
use crate::turn::tests::{KEY, NOW};
use crate::{dmlog, init};

/// Build the plugin into an app and quit it, so the handler is reached the
/// way a real quit reaches it rather than by being called by hand.
///
/// `fill` runs once the plugin's setup has, which is where the state the
/// handler reads comes from. Closing the only window is how this runtime is
/// asked to quit: `request_exit` is unimplemented on it, so `AppHandle::exit`
/// is not a route.
fn quit(fill: impl Fn(&AppHandle<MockRuntime>) + 'static) {
    let app = mock_builder()
        .plugin(init())
        .build(mock_context(noop_assets()))
        .expect("the plugin builds into an app");
    WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .expect("a window, because closing the last one is the quit");
    app.run(move |handle, event| {
        if matches!(event, RunEvent::Ready) {
            fill(handle);
            handle
                .get_webview_window("main")
                .expect("the window is still open")
                .close()
                .expect("closing it asks the app to quit");
        }
    });
}

/// Issue #2105's wiring. A host who closes coilbox mid-battle hands the
/// sidecar one last credential on the way out, so it carries a whole
/// lifetime into the part of the game coilbox will not see.
///
/// [`relay_host::renew_before_quitting`] is what happens and has its own
/// tests. This one is about the quit reaching it at all, so it fails if the
/// handler stops being wired to `RunEvent::Exit`, if the [`Registry`] stops
/// being managed, and if the ask is spawned but the quit no longer waits
/// for it.
#[test]
fn quitting_hands_a_relayed_battle_one_last_credential() {
    let mut w = hosting_and_renewing();
    // Nothing due for the better part of an hour, so a schedule is not what
    // makes this happen.
    w.credential_runs_out_at(NOW + 5_115_000);
    // `EXIT_RENEWAL_BUDGET` is spent on the runtime the handler spawns onto,
    // so the lobby has to be answering on that same runtime rather than on
    // one of the test's own.
    let runtime = tauri::async_runtime::handle();
    let inside = runtime.inner().enter();
    w.lobby_answers_when_asked(86_400, NOW);
    drop(inside);

    // `hosting_and_renewing` builds its own registry, and the plugin manages
    // its own, so the relaying connection is moved across into the one the
    // handler will look up.
    let hosting = Mutex::new(lock_or_recover(&w.registry).remove(KEY));
    quit(move |handle| {
        let taken = lock_or_recover(&hosting)
            .take()
            .expect("the app is ready once, so this is the only call");
        lock_or_recover(&handle.state::<Registry>()).insert(KEY.to_string(), taken);
    });

    let sent = w.written.sent();
    assert!(
        sent.contains("\"type\":\"renewCredential\"")
            && sent.contains("\"user\":\"1786086400:alice\"")
            && sent.contains("\"password\":\"bWFj=\""),
        "quitting has to put a fresh credential in the sidecar's hands: {sent}"
    );
}

/// The plugin's setup has not run, so there is no [`Registry`] to read.
/// Quitting has to be nothing at all rather than a panic on the way out.
#[test]
fn quitting_with_nothing_managed_is_not_a_panic() {
    renew_relays_on_exit(mock_app().handle());
}

/// The engine's port on a relayed host, which the lobby knows nothing about.
pub(crate) const RELAYED_ENGINE_PORT: u16 = 8452;

/// A relay carrying that battle, with a control channel that goes nowhere.
pub(crate) fn a_relay() -> relay_host::RelayHost {
    a_relay_writing_to(Vec::new())
}

/// The same relay, with its control channel pointed somewhere a test can
/// read. Which is how every test about issue #2058 asks its question: not
/// "was a flag set" but "did a `stop` reach the sidecar's stdin".
fn a_relay_writing_to(to_agent: impl std::io::Write + Send + 'static) -> relay_host::RelayHost {
    struct Nothing;
    impl std::io::Read for Nothing {
        fn read(&mut self, _: &mut [u8]) -> std::io::Result<usize> {
            Ok(0)
        }
    }
    relay_host::RelayHost {
        engine_port: RELAYED_ENGINE_PORT,
        relayed: "198.51.100.9:30001".parse().expect("an address"),
        over_tls: false,
        agent: Arc::new(relay_agent::RelayAgent::driving(Nothing, to_agent, |_| {})),
        moves: relay_host::MoveWatch::default(),
        credential: relay_host::CredentialWatch::default(),
    }
}

/// Everything coilbox wrote to a relay agent's stdin, readable while the
/// agent still holds its end.
#[derive(Clone, Default)]
struct Channelled(Arc<Mutex<Vec<u8>>>);

impl Channelled {
    fn sent(&self) -> String {
        String::from_utf8(lock_or_recover(&self.0).clone()).expect("the channel is UTF-8")
    }

    fn was_stopped(&self) -> bool {
        self.sent().contains("\"type\":\"stop\"")
    }

    fn was_told_the_battle_is_over(&self) -> bool {
        self.sent().contains("\"type\":\"battleOver\"")
    }
}

impl std::io::Write for Channelled {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        lock_or_recover(&self.0).extend_from_slice(buf);
        Ok(buf.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// A battle with nothing interesting in it, so the tests below are about the
/// address and nothing else.
fn a_battle_to_open() -> BattleToOpen {
    BattleToOpen {
        battle_type: 0,
        nat_type: 0,
        key: "*".into(),
        max_players: 8,
        modhash: -1,
        rank: 0,
        maphash: -1,
        engine: "spring".into(),
        version: "105".into(),
        map: "Comet Catcher".into(),
        title: "Title".into(),
        modname: "BAR".into(),
    }
}

/// The headline of issue #2017. A relayed battle is advertised at the
/// relay's address and the relay's port, and the address is said before the
/// battle is.
#[test]
fn a_relayed_battle_names_the_relay_before_it_opens_the_battle() {
    let relay = a_relay();
    let lines = advertising(relay_host::Advertised::relayed(&relay), &a_battle_to_open());

    assert_eq!(lines.len(), 2);
    assert_eq!(lines[0], "RELAYEDHOST 198.51.100.9 30001");
    assert!(
        lines[1].starts_with("OPENBATTLE 0 0 * 30001 8"),
        "the port a joiner dials is the relay's, got: {}",
        lines[1]
    );
}

/// And the host's own engine port never reaches the wire, because a joiner
/// dialling it would be dialling a port on the host's machine, which is the
/// machine nothing can reach.
#[test]
fn a_relayed_battle_never_puts_the_hosts_own_port_on_the_wire() {
    let relay = a_relay();
    let lines = advertising(relay_host::Advertised::relayed(&relay), &a_battle_to_open());
    assert!(
        !lines
            .iter()
            .any(|l| l.contains(&RELAYED_ENGINE_PORT.to_string())),
        "the engine's own port is for the relay agent, not the lobby: {lines:?}"
    );
}

/// Every other route says nothing about an address, because the lobby works
/// it out from the connection and is right to.
#[test]
fn a_battle_that_is_not_relayed_names_no_address() {
    let lines = advertising(relay_host::Advertised::direct(8452), &a_battle_to_open());
    assert_eq!(lines.len(), 1);
    assert!(lines[0].starts_with("OPENBATTLE 0 0 * 8452 8"));
}

/// A registered TASServer connection whose compatibility flags are
/// `compflags`, the receiving end of everything it sends, and the slot the
/// connection task would be answering into about a battle of ours opening.
///
/// Built here rather than shared with `turn.rs` because what these tests care
/// about is the wire, and what those care about is the credential.
fn a_connection(
    compflags: &str,
) -> (
    Registry,
    tokio::sync::mpsc::UnboundedReceiver<Outbound>,
    tokio::sync::watch::Sender<relay_host::OpenAnswer>,
) {
    use coilbox_lobby_protocol::{parse_line, reduce_at};
    use tokio::sync::watch;

    let registry = Registry::default();
    let (tx, sent) = tokio::sync::mpsc::unbounded_channel::<Outbound>();
    let (answers, opened) = watch::channel(relay_host::OpenAnswer::Unasked);
    let state = Arc::new(Mutex::new(LobbyState::new()));
    reduce_at(&mut lock_or_recover(&state), parse_line(compflags), 0);
    lock_or_recover(&registry).insert(
        "alice@bar:8200".to_string(),
        conn::ServerConn {
            opened,
            ..conn::ServerConn::new(
                ConnProtocol::TasServer,
                tx,
                state,
                Arc::new(Mutex::new(Channel::new(|_| Ok(())))),
                watch::channel(LoginPhase::Ready).1,
            )
        },
    );
    (registry, sent, answers)
}

/// How long a test waits for an answer that is already in the slot before
/// deciding it is never coming. Spent in full only by the one test that is
/// about a lobby saying nothing.
const HOSTING_PATIENCE: Duration = Duration::from_secs(5);

/// The lines a relayed battle advertises itself with. What they say is
/// tested above, so these tests only need something to queue.
fn relayed_lines(relay: &relay_host::RelayHost) -> Vec<String> {
    advertising(relay_host::Advertised::relayed(relay), &a_battle_to_open())
}

/// Issue #2058, and the whole of it. The lobby refuses the battle after the
/// lines are already queued, which is the one failure `enqueue_all` cannot
/// see, and the relay it was opened on has to be told.
///
/// The reason this is not a small leak: the sidecar's run file is what makes
/// the next attempt to host fail with the pid of a process nobody in coilbox
/// will end, so one refused battle costs hosting for the rest of the session.
#[tokio::test]
async fn a_battle_the_lobby_refuses_stops_the_relay_it_was_opened_on() {
    let (registry, _sent, answers) = a_connection("COMPFLAGS u sp r");
    let channel = Channelled::default();
    let relay = a_relay_writing_to(channel.clone());
    let lines = relayed_lines(&relay);

    tokio::spawn(async move {
        let _ = answers.send(relay_host::OpenAnswer::Refused(
            "you already have a battle open".to_string(),
        ));
    });
    let refused = advertise(
        &registry,
        "alice@bar:8200",
        lines,
        Some(relay),
        HOSTING_PATIENCE,
    )
    .await;

    assert!(
        channel.was_stopped(),
        "the relay has to be stopped, got: {:?}",
        channel.sent()
    );
    assert!(!refused.success);
    assert!(
        refused
            .error
            .as_deref()
            .unwrap_or_default()
            .contains("you already have a battle open"),
        "the lobby's own words have to reach the host, got: {:?}",
        refused.error
    );
    // And nothing is left describing this connection as relayed, so the next
    // start script does not point an engine at an allocation that has gone.
    assert!(lock_or_recover(&registry)
        .get("alice@bar:8200")
        .map(|conn| lock_or_recover(&conn.relay).is_none())
        .unwrap_or_default());
}

/// The other half of the rule, and the one that makes the rest safe. A
/// battle the lobby did open is a relay with a game to carry, so nothing
/// here may touch it. Getting this wrong cuts a match off mid-play, which is
/// what the whole sidecar exists to prevent.
#[tokio::test]
async fn a_battle_the_lobby_opens_leaves_its_relay_running() {
    let (registry, _sent, answers) = a_connection("COMPFLAGS u sp r");
    let channel = Channelled::default();
    let relay = a_relay_writing_to(channel.clone());
    let lines = relayed_lines(&relay);

    tokio::spawn(async move {
        let _ = answers.send(relay_host::OpenAnswer::Opened(9));
    });
    let opened = advertise(
        &registry,
        "alice@bar:8200",
        lines,
        Some(relay),
        HOSTING_PATIENCE,
    )
    .await;

    assert!(opened.success, "got: {:?}", opened.error);
    assert!(
        !channel.was_stopped(),
        "a relay carrying a battle must never be stopped here, got: {:?}",
        channel.sent()
    );
    // And it is held against the connection, which is what takes it out of
    // this function's reach for good.
    assert!(lock_or_recover(&registry)
        .get("alice@bar:8200")
        .map(|conn| lock_or_recover(&conn.relay).is_some())
        .unwrap_or_default());
}

/// Issue #2031, from the sidecar's event to the wire. The relay agent says
/// its allocation came back somewhere else and a `MOVERELAYEDHOST` naming
/// the new address goes out on the lobby connection, without the battle
/// being reopened.
///
/// Driven through the listener `allocate` installs, because that is the seam:
/// the event arrives on the agent's own thread long after anybody was waiting
/// for an address.
#[test]
fn a_relay_rebuilt_elsewhere_re_advertises_the_battle_it_is_carrying() {
    let (registry, mut sent, _answers) = a_connection("COMPFLAGS u sp r");
    remember_relay(&registry, "alice@bar:8200", a_relay());

    let (saw, heard) = std::sync::mpsc::channel();
    let listener = relay_host::listening(
        &registry,
        "alice@bar:8200",
        saw,
        relay_host::MOVE_ANSWER_PATIENCE,
    );
    listener(coilbox_relay_protocol::Event::RelayOpen {
        addr: "198.51.100.9:30002".parse().expect("an address"),
        over_tls: false,
    });

    assert_eq!(
        queued(&mut sent),
        vec!["MOVERELAYEDHOST 198.51.100.9 30002"]
    );
    // And the event still reaches whoever is waiting for an address, because
    // the same listener is what tells a host their first allocation is up.
    assert!(matches!(
        heard.try_recv(),
        Ok(coilbox_relay_protocol::Event::RelayOpen { .. })
    ));
}

/// And the case that must not fire. A host who is not relaying anything gets
/// the same events from a sidecar that is still coming up, and a
/// `MOVERELAYEDHOST` on the wire before there is a battle would ask the
/// lobby to move a battle the host has not opened yet.
#[test]
fn a_relay_that_is_still_opening_advertises_nothing_on_its_own() {
    let (registry, mut sent, _answers) = a_connection("COMPFLAGS u sp r");

    let (saw, heard) = std::sync::mpsc::channel();
    let listener = relay_host::listening(
        &registry,
        "alice@bar:8200",
        saw,
        relay_host::MOVE_ANSWER_PATIENCE,
    );
    listener(coilbox_relay_protocol::Event::RelayOpen {
        addr: "198.51.100.9:30001".parse().expect("an address"),
        over_tls: false,
    });

    assert_eq!(queued(&mut sent), Vec::<String>::new());
    drop(heard);
}

/// Every event a connection sent the frontend, by swapping the channel
/// `a_connection` installs, which throws them away, for one that keeps them.
fn recording_events(registry: &Registry, server_key: &str) -> Arc<Mutex<Vec<String>>> {
    let seen: Arc<Mutex<Vec<String>>> = Arc::default();
    let recorder = Arc::clone(&seen);
    let sink = lock_or_recover(registry)
        .get(server_key)
        .expect("the connection is registered")
        .sink
        .clone();
    *lock_or_recover(&sink) = Channel::new(move |body| {
        let json = match body {
            tauri::ipc::InvokeResponseBody::Json(s) => s,
            tauri::ipc::InvokeResponseBody::Raw(b) => String::from_utf8_lossy(&b).into_owned(),
        };
        lock_or_recover(&recorder).push(json);
        Ok(())
    });
    seen
}

/// Issue #2102, from the sidecar's event to the host's screen, and the case
/// that is every lobby server alive today. Nobody implements
/// `MOVERELAYEDHOST` (ScarylePoo/uberserver#43), so nobody refuses it
/// either, and the battle is left in the list at an allocation that has gone
/// with the host hearing nothing.
///
/// Driven with a patience a test can afford rather than
/// `MOVE_ANSWER_PATIENCE`, because what is under test is that the silence is
/// noticed and reaches the frontend, not how long the real budget is. The
/// budget's own derivation is on the constant.
#[test]
fn a_move_no_lobby_answers_tells_the_host_the_battle_cannot_be_reached() {
    let (registry, mut sent, _answers) = a_connection("COMPFLAGS u sp r");
    remember_relay(&registry, "alice@bar:8200", a_relay());
    let seen = recording_events(&registry, "alice@bar:8200");

    let (saw, heard) = std::sync::mpsc::channel();
    let listener =
        relay_host::listening(&registry, "alice@bar:8200", saw, Duration::from_millis(50));
    listener(coilbox_relay_protocol::Event::RelayOpen {
        addr: "198.51.100.9:30002".parse().expect("an address"),
        over_tls: false,
    });

    assert_eq!(
        queued(&mut sent),
        vec!["MOVERELAYEDHOST 198.51.100.9 30002"],
        "the line has to go out before anybody can call it unanswered"
    );
    // And nothing is said on the way out. A verdict passed at the moment the
    // line was written would condemn a lobby that answers instantly.
    assert!(
        !lock_or_recover(&seen)
            .join("\n")
            .contains("relayedHostMove"),
        "the host must not be warned before the lobby has had its turn"
    );

    let deadline = std::time::Instant::now() + HOSTING_PATIENCE;
    let told = loop {
        let told = lock_or_recover(&seen).join("\n");
        if told.contains("relayedHostMoveUnanswered") || std::time::Instant::now() > deadline {
            break told;
        }
        std::thread::sleep(Duration::from_millis(5));
    };
    assert!(
        told.contains(r#""kind":"relayedHostMoveUnanswered""#),
        "a lobby that says nothing leaves the same unreachable battle as one that refuses, \
         and the frontend was sent: {told}"
    );
    drop(heard);
}

/// The relay dying used to go unheard once the battle was open, and the host
/// found out from the next player who joined.
#[test]
fn a_relay_that_stops_under_an_open_battle_tells_the_host_at_once() {
    let (registry, _sent, _answers) = a_connection("COMPFLAGS u sp r");
    remember_relay(&registry, "alice@bar:8200", a_relay());
    let seen = recording_events(&registry, "alice@bar:8200");

    let (saw, _heard) = std::sync::mpsc::channel();
    let listener = relay_host::listening(&registry, "alice@bar:8200", saw, HOSTING_PATIENCE);
    listener(coilbox_relay_protocol::Event::Stopping {
        reason: "the TURN credential was refused".to_string(),
    });

    let told = told_within_patience(&seen, "relayStopped");
    assert!(
        told.contains(r#""reason":"the TURN credential was refused""#),
        "the host has to be told why, and the frontend was sent: {told}"
    );
}

/// An agent stopping with no battle held against the connection is either the
/// end of a battle or a hosting attempt that has its own error on the form.
#[test]
fn a_relay_that_stops_with_no_battle_open_says_nothing() {
    let (registry, _sent, _answers) = a_connection("COMPFLAGS u sp r");
    let seen = recording_events(&registry, "alice@bar:8200");

    let (saw, _heard) = std::sync::mpsc::channel();
    let listener = relay_host::listening(&registry, "alice@bar:8200", saw, HOSTING_PATIENCE);
    listener(coilbox_relay_protocol::Event::Stopping {
        reason: "coilbox asked it to stop".to_string(),
    });
    listener(coilbox_relay_protocol::Event::RelayDown {
        reason: "no route to the relay".to_string(),
    });

    // The forwarding thread hands events over one at a time, so a marker sent
    // after them proves they have been through it.
    let sink = lock_or_recover(&registry)
        .get("alice@bar:8200")
        .expect("the connection")
        .sink
        .clone();
    conn::emit(
        &sink,
        conn::LobbyEvent::Delta {
            delta: coilbox_lobby_protocol::Delta::RelayBack,
        },
    );
    let told = told_within_patience(&seen, "relayBack");
    assert!(
        !told.contains("relayStopped") && !told.contains("relayDown"),
        "a host with no battle open has nothing to hear about, and was sent: {told}"
    );
}

/// An agent that cannot get its relay back reports every attempt, and the host
/// hears about the outage once. A second outage is a new one.
#[test]
fn a_relay_outage_is_told_once_and_its_end_is_told_too() {
    let (registry, _sent, _answers) = a_connection("COMPFLAGS u sp r");
    remember_relay(&registry, "alice@bar:8200", a_relay());
    let seen = recording_events(&registry, "alice@bar:8200");

    let (saw, _heard) = std::sync::mpsc::channel();
    let listener = relay_host::listening(&registry, "alice@bar:8200", saw, HOSTING_PATIENCE);
    let down = || coilbox_relay_protocol::Event::RelayDown {
        reason: "no route to the relay".to_string(),
    };
    // The address the battle already has, so nothing here is a move.
    let open = || coilbox_relay_protocol::Event::RelayOpen {
        addr: a_relay().relayed,
        over_tls: false,
    };
    listener(open());
    listener(down());
    listener(down());
    listener(open());
    listener(down());
    listener(open());

    let deadline = std::time::Instant::now() + HOSTING_PATIENCE;
    let told = loop {
        let told = lock_or_recover(&seen).join("\n");
        if told.matches("relayBack").count() == 2 || std::time::Instant::now() > deadline {
            break told;
        }
        std::thread::sleep(Duration::from_millis(5));
    };
    assert_eq!(told.matches("relayDown").count(), 2, "got: {told}");
    assert_eq!(told.matches("relayBack").count(), 2, "got: {told}");
}

/// Wait for an event naming `kind` and return everything sent so far.
fn told_within_patience(seen: &Arc<Mutex<Vec<String>>>, kind: &str) -> String {
    let deadline = std::time::Instant::now() + HOSTING_PATIENCE;
    loop {
        let told = lock_or_recover(seen).join("\n");
        if told.contains(kind) || std::time::Instant::now() > deadline {
            return told;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
}

/// The lines a connection has queued, oldest first.
fn queued(sent: &mut tokio::sync::mpsc::UnboundedReceiver<Outbound>) -> Vec<String> {
    std::iter::from_fn(|| match sent.try_recv() {
        Ok(Outbound::Line(line)) => Some(line),
        _ => None,
    })
    .collect()
}

/// The note the connection task writes the lobby's refusal of our address
/// into. Taken out of the registry because that is where `advertise` reads
/// it from, and writing to it is exactly what the connection task does.
fn refusal_note(registry: &Registry, server_key: &str) -> relay_host::RefusedRelayAddress {
    lock_or_recover(registry)
        .get(server_key)
        .expect("the connection is registered")
        .relay_refused
        .clone()
}

/// Issue #2064, and the case the issue is really about. The lobby refuses
/// the relay's address and then opens the battle anyway, at this machine's
/// own address, which is the address the route ladder already measured as
/// unreachable. That room is a door that does not open, so it is closed and
/// the host is told why in the lobby's own words.
///
/// The relay agent has to stop too. Without it the sidecar holds an
/// allocation for a battle it is not carrying, and its run file turns the
/// host's next attempt into a pid nobody in coilbox will end (issue #2058).
#[tokio::test]
async fn a_refused_relay_address_closes_the_room_the_lobby_opened_anyway() {
    let (registry, mut sent, answers) = a_connection("COMPFLAGS u sp r");
    let note = refusal_note(&registry, "alice@bar:8200");
    let channel = Channelled::default();
    let relay = a_relay_writing_to(channel.clone());
    let lines = relayed_lines(&relay);

    tokio::spawn(async move {
        // Both in one go, which is what the connection task does with a read
        // holding both lines: the refusal is written down and the ack goes
        // into the slot with nothing polled in between.
        relay_host::note_refused_address(&note, "203.0.113.7 is this lobby server, not a relay");
        let _ = answers.send(relay_host::OpenAnswer::Opened(9));
    });
    let refused = advertise(
        &registry,
        "alice@bar:8200",
        lines,
        Some(relay),
        HOSTING_PATIENCE,
    )
    .await;

    assert!(
        channel.was_stopped(),
        "a relay carrying nothing has to be stopped, got: {:?}",
        channel.sent()
    );
    assert!(!refused.success);
    let why = refused.error.as_deref().unwrap_or_default();
    assert!(
        why.contains("203.0.113.7 is this lobby server, not a relay"),
        "the lobby's own words have to reach the host, got: {why}"
    );

    // The two advertising lines, and then the one that closes the room they
    // opened. Last, because the close has to come after them.
    let lines = queued(&mut sent);
    assert_eq!(
        lines.last().map(String::as_str),
        Some("LEAVEBATTLE"),
        "the room nobody can join has to be closed, queued: {lines:?}"
    );
    assert!(lock_or_recover(&registry)
        .get("alice@bar:8200")
        .map(|conn| lock_or_recover(&conn.relay).is_none())
        .unwrap_or_default());
}

/// The lobby refused the address and then refused the battle too, so there
/// is no room to close. Sending `LEAVEBATTLE` here would be aimed at a
/// battle this client is not in, and on a host who is in an earlier battle
/// it would throw them out of that one.
#[tokio::test]
async fn a_refused_relay_address_closes_nothing_when_no_battle_opened() {
    let (registry, mut sent, answers) = a_connection("COMPFLAGS u sp r");
    let note = refusal_note(&registry, "alice@bar:8200");
    let channel = Channelled::default();
    let relay = a_relay_writing_to(channel.clone());
    let lines = relayed_lines(&relay);

    tokio::spawn(async move {
        relay_host::note_refused_address(&note, "This server has no relay configured");
        let _ = answers.send(relay_host::OpenAnswer::Refused(
            "you already have a battle open".to_string(),
        ));
    });
    let refused = advertise(
        &registry,
        "alice@bar:8200",
        lines,
        Some(relay),
        HOSTING_PATIENCE,
    )
    .await;

    assert!(channel.was_stopped(), "got: {:?}", channel.sent());
    assert!(!refused.success);
    let told = refused.error.as_deref().unwrap_or_default();
    assert!(
        told.contains("This server has no relay configured"),
        "the address answer has to reach the host, got: {told}"
    );
    // Issue #2145. Two lines were turned down for two unrelated reasons and
    // the host was told one of them, so the one that stopped their battle
    // could be the one they never saw.
    assert!(
        told.contains("you already have a battle open"),
        "the battle answer has to reach the host too, got: {told}"
    );
    let lines = queued(&mut sent);
    assert!(
        !lines.iter().any(|l| l == "LEAVEBATTLE"),
        "there is no room to close, queued: {lines:?}"
    );
}

/// The refusal is per attempt. A host whose first attempt was refused and
/// who then hosts somewhere the lobby is happy with must keep that battle:
/// reading the stale note would close a working room and stop a relay with
/// a game about to run through it.
#[tokio::test]
async fn a_second_attempt_ignores_the_last_ones_refused_address() {
    let (registry, mut sent, answers) = a_connection("COMPFLAGS u sp r");
    relay_host::note_refused_address(
        &refusal_note(&registry, "alice@bar:8200"),
        "the attempt before this one",
    );

    let channel = Channelled::default();
    let relay = a_relay_writing_to(channel.clone());
    let lines = relayed_lines(&relay);
    tokio::spawn(async move {
        let _ = answers.send(relay_host::OpenAnswer::Opened(9));
    });
    let opened = advertise(
        &registry,
        "alice@bar:8200",
        lines,
        Some(relay),
        HOSTING_PATIENCE,
    )
    .await;

    assert!(opened.success, "got: {:?}", opened.error);
    assert!(
        !channel.was_stopped(),
        "the last attempt's refusal must not take this battle's relay down, got: {:?}",
        channel.sent()
    );
    let lines = queued(&mut sent);
    assert!(
        !lines.iter().any(|l| l == "LEAVEBATTLE"),
        "this battle is relayed and must not be closed, queued: {lines:?}"
    );
}

/// Issue #2018's coilbox half. A battle that ends has to tell the sidecar,
/// because otherwise the allocation stands until the relay server's own
/// timeout notices, and until then the sidecar's run file refuses the next
/// attempt to host.
///
/// What it must not say is `stop`. Leaving a battle room is not the end of
/// a game, and coilbox cannot tell from here whether an engine is still
/// playing through this relay, so it says what it knows and lets the
/// sidecar decide.
#[test]
fn a_relay_this_connection_lets_go_of_is_told_the_battle_is_over() {
    let (registry, _sent, _answers) = a_connection("COMPFLAGS u sp r");
    let channel = Channelled::default();
    remember_relay(
        &registry,
        "alice@bar:8200",
        a_relay_writing_to(channel.clone()),
    );

    forget_relay(&registry, "alice@bar:8200");

    assert!(
        channel.was_told_the_battle_is_over(),
        "a relay nobody is holding any more has to hear the battle ended, got: {:?}",
        channel.sent()
    );
    assert!(
        !channel.was_stopped(),
        "stopping a relay coilbox cannot see the engine behind would cut off a game that is \
         still being played, got: {:?}",
        channel.sent()
    );
    assert!(
        lock_or_recover(&registry)
            .get("alice@bar:8200")
            .map(|conn| lock_or_recover(&conn.relay).is_none())
            .unwrap_or_default(),
        "the connection is no longer hosting through a relay"
    );
}

/// A connection that was never hosting through a relay has nothing to let
/// go of, which is every host today and every join ever. Leaving a battle
/// must not need one.
#[test]
fn letting_go_of_a_relay_there_never_was_does_nothing() {
    let (registry, _sent, _answers) = a_connection("COMPFLAGS u sp");
    forget_relay(&registry, "alice@bar:8200");
    forget_relay(&registry, "nobody@nowhere:8200");
}

/// The lobby closes a battle with its connection, so a connection that ends
/// has a relay carrying a battle nobody can join.
#[test]
fn a_connection_that_ends_lets_go_of_its_relay() {
    let (registry, _sent, _answers) = a_connection("COMPFLAGS u sp r");
    let channel = Channelled::default();
    remember_relay(
        &registry,
        "alice@bar:8200",
        a_relay_writing_to(channel.clone()),
    );
    let relay = lock_or_recover(&registry)
        .get("alice@bar:8200")
        .map(|conn| Arc::clone(&conn.relay))
        .expect("the connection is registered");

    conn::unregister(&registry, "alice@bar:8200", &relay);

    assert!(
        channel.was_told_the_battle_is_over(),
        "got: {:?}",
        channel.sent()
    );
    assert!(!lock_or_recover(&registry).contains_key("alice@bar:8200"));
}

/// A connection finishes closing after another has been registered under
/// its key. Taking the key out then would log that one out as well.
#[test]
fn a_connection_that_ends_leaves_a_newer_login_in_place() {
    let (registry, _sent, _answers) = a_connection("COMPFLAGS u sp r");
    let old = lock_or_recover(&registry)
        .get("alice@bar:8200")
        .map(|conn| Arc::clone(&conn.relay))
        .expect("the connection is registered");
    lock_or_recover(&registry).insert("alice@bar:8200".to_string(), a_connection_hosting_nothing());

    conn::unregister(&registry, "alice@bar:8200", &old);

    assert!(
        lock_or_recover(&registry).contains_key("alice@bar:8200"),
        "the newer login has to stay registered"
    );
}

/// Hosting twice on one connection, where the first attempt was refused.
/// The second attempt must wait for its own answer rather than reading the
/// one still sitting in the slot, because the answer it would read is a
/// refusal and the relay it would take down is carrying a battle.
///
/// A fresh reader of the slot has seen nothing that was ever put in it, so
/// without the `borrow_and_update` in `advertise` this reads the last
/// attempt's refusal the moment it starts waiting.
#[tokio::test]
async fn a_second_attempt_does_not_read_the_last_ones_answer() {
    let (registry, _sent, answers) = a_connection("COMPFLAGS u sp r");
    answers
        .send(relay_host::OpenAnswer::Refused(
            "the attempt before this one".to_string(),
        ))
        .expect("the slot is open");

    let channel = Channelled::default();
    let relay = a_relay_writing_to(channel.clone());
    let lines = relayed_lines(&relay);
    tokio::spawn(async move {
        let _ = answers.send(relay_host::OpenAnswer::Opened(9));
    });
    let opened = advertise(
        &registry,
        "alice@bar:8200",
        lines,
        Some(relay),
        HOSTING_PATIENCE,
    )
    .await;

    assert!(opened.success, "got: {:?}", opened.error);
    assert!(
        !channel.was_stopped(),
        "the last attempt's refusal must not take this battle's relay down, got: {:?}",
        channel.sent()
    );
}

/// The second case the issue names: the connection dropping between the
/// lines being queued and the server reading them. Nobody is ever going to
/// say whether that battle opened, and the allocation is held either way.
#[tokio::test]
async fn a_connection_that_ends_before_the_answer_stops_the_relay() {
    let (registry, _sent, answers) = a_connection("COMPFLAGS u sp r");
    let channel = Channelled::default();
    let relay = a_relay_writing_to(channel.clone());
    let lines = relayed_lines(&relay);

    // Dropping the sender is what the connection task does when the socket
    // closes, which is how anybody waiting learns the connection has gone.
    tokio::spawn(async move { drop(answers) });
    let closed = advertise(
        &registry,
        "alice@bar:8200",
        lines,
        Some(relay),
        HOSTING_PATIENCE,
    )
    .await;

    assert!(channel.was_stopped(), "got: {:?}", channel.sent());
    assert!(!closed.success);
    assert!(
        closed
            .error
            .as_deref()
            .unwrap_or_default()
            .contains("the connection closed"),
        "got: {:?}",
        closed.error
    );
}

/// A lobby that reads the lines and says nothing at all. Waiting forever
/// would leave the host in front of a spinner with an allocation running
/// behind it, so the wait ends and takes the relay with it.
#[tokio::test]
async fn a_lobby_that_never_answers_stops_the_relay_rather_than_waiting() {
    let (registry, _sent, _answers) = a_connection("COMPFLAGS u sp r");
    let channel = Channelled::default();
    let relay = a_relay_writing_to(channel.clone());
    let lines = relayed_lines(&relay);

    let quiet = advertise(
        &registry,
        "alice@bar:8200",
        lines,
        Some(relay),
        Duration::from_millis(50),
    )
    .await;

    assert!(channel.was_stopped(), "got: {:?}", channel.sent());
    assert!(!quiet.success);
}

/// The connection going while the allocation was being opened, which is a
/// wait of up to `relay_host::ALLOCATION_PATIENCE` for the host to
/// disconnect in. There is nothing to advertise on, so the relay that just
/// came up is carrying nothing.
#[tokio::test]
async fn a_relay_with_no_connection_left_to_advertise_on_is_stopped() {
    let registry = Registry::default();
    let channel = Channelled::default();
    let relay = a_relay_writing_to(channel.clone());
    let lines = relayed_lines(&relay);

    let gone = advertise(
        &registry,
        "alice@bar:8200",
        lines,
        Some(relay),
        HOSTING_PATIENCE,
    )
    .await;

    assert!(channel.was_stopped(), "got: {:?}", channel.sent());
    assert!(!gone.success);
}

/// A lobby that logs a client in, says it has a relay, and answers an
/// `OPENBATTLE` with `answer`.
///
/// `RELAYEDHOST` arrives first and is read and ignored, which is what a
/// server that has not landed ScarylePoo/uberserver#29 does with it.
async fn lobby_answering_an_open(answer: fn(u32) -> String) -> std::net::SocketAddr {
    lobby_scripted(answer, |_| None).await
}

/// The same lobby, plus what it says to the `RELAYEDHOST` in front of the
/// open. `None` is a server that reads the line and says nothing.
async fn lobby_scripted(
    answer: fn(u32) -> String,
    to_relayed_host: fn(&str) -> Option<String>,
) -> std::net::SocketAddr {
    use coilbox_lobby_protocol::server::{line, parse_client_line, ClientCommand};
    use futures_util::{SinkExt, StreamExt};
    use tokio_util::codec::{Framed, LinesCodec};

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("a free port");
    let addr = listener.local_addr().expect("a bound address");
    tokio::spawn(async move {
        let Ok((stream, _)) = listener.accept().await else {
            return;
        };
        let mut framed = Framed::new(stream, LinesCodec::new());
        if framed
            .send(line::tas_server("0.38", "*", 8452, 0))
            .await
            .is_err()
        {
            return;
        }
        while let Some(Ok(read)) = framed.next().await {
            let reply = match parse_client_line(&read) {
                ClientCommand::ListCompFlags => line::comp_flags(&["u", "sp", "r"]),
                ClientCommand::Login { username, .. } => {
                    if framed.send(line::accepted(&username)).await.is_err() {
                        return;
                    }
                    line::login_info_end()
                }
                _ if read.starts_with("OPENBATTLE ") => answer(9),
                // Answered where it is read and before the `OPENBATTLE`
                // behind it, which is the ordering the whole refusal note
                // depends on.
                _ if read.starts_with("RELAYEDHOST ") => match to_relayed_host(&read) {
                    Some(said) => said,
                    None => continue,
                },
                _ => continue,
            };
            if framed.send(reply).await.is_err() {
                return;
            }
        }
    });
    addr
}

/// Connect and log in the way `mp_connect` does, and hand back the key and
/// the connection's conversation logs, which the caller has to hold for as
/// long as it uses the connection.
async fn logged_in(
    registry: &Registry,
    addr: std::net::SocketAddr,
) -> (String, dmlog::ScratchLogs) {
    use coilbox_lobby_protocol::{password_hash, LoginConfig, LoginMode};

    let stream = tokio::net::TcpStream::connect(addr)
        .await
        .expect("the lobby is listening");
    let key = format!("alice@{addr}");
    let logs = dmlog::ScratchLogs::new();
    conn::spawn_connection(
        registry.clone(),
        key.clone(),
        Box::new(stream),
        LoginConfig {
            username: "alice".to_string(),
            password_hash: password_hash("hunter2"),
            local_ip: "127.0.0.1".to_string(),
            agent: "Coilbox test".to_string(),
            client_id: "1".to_string(),
            compat_flags: vec!["u".to_string()],
            use_stls: false,
            mode: LoginMode::Login,
        },
        Channel::new(|_| Ok(())),
        logs.dms(&key),
        logs.channels(&key),
    );
    conn::wait_until_ready(registry, &key, HOSTING_PATIENCE)
        .await
        .expect("the lobby logged us in");
    (key, logs)
}

/// The acceptance criterion of issue #2058, over a real socket and through
/// the real connection task. This is the only test here that covers the
/// whole chain: a refusal off the wire, the parser, the reducer, the slot
/// the connection task fills, and a `stop` arriving on the sidecar's stdin.
#[tokio::test]
async fn a_lobby_refusing_over_a_socket_stops_the_relay_the_battle_was_opened_on() {
    let addr =
        lobby_answering_an_open(|_| "OPENBATTLEFAILED you are not logged in yet".to_string()).await;
    let registry = Registry::default();
    let (key, _logs) = logged_in(&registry, addr).await;

    let channel = Channelled::default();
    let relay = a_relay_writing_to(channel.clone());
    let lines = relayed_lines(&relay);
    let refused = advertise(&registry, &key, lines, Some(relay), HOSTING_PATIENCE).await;

    assert!(
        channel.was_stopped(),
        "a battle the lobby refused leaves a relay to take down, got: {:?}",
        channel.sent()
    );
    assert!(!refused.success);
    assert!(
        refused
            .error
            .as_deref()
            .unwrap_or_default()
            .contains("you are not logged in yet"),
        "got: {:?}",
        refused.error
    );
}

/// The same socket, the same code, and a lobby that opens the battle. The
/// relay is left running and held against the connection, which is what
/// says the test above is a refusal being acted on rather than every
/// relayed open being taken down.
#[tokio::test]
async fn a_lobby_opening_over_a_socket_leaves_the_relay_carrying_the_battle() {
    let addr = lobby_answering_an_open(|id| format!("OPENBATTLE {id}")).await;
    let registry = Registry::default();
    let (key, _logs) = logged_in(&registry, addr).await;

    let channel = Channelled::default();
    let relay = a_relay_writing_to(channel.clone());
    let lines = relayed_lines(&relay);
    let opened = advertise(&registry, &key, lines, Some(relay), HOSTING_PATIENCE).await;

    assert!(opened.success, "got: {:?}", opened.error);
    assert!(
        !channel.was_stopped(),
        "the battle opened, so the relay carrying it must be left alone, got: {:?}",
        channel.sent()
    );
    assert!(lock_or_recover(&registry)
        .get(&key)
        .map(|conn| lock_or_recover(&conn.relay).is_some())
        .unwrap_or_default());
}

/// Issue #2141, over a real socket and through the real connection task.
///
/// This is not the twenty second wait the issue was written about, and the
/// difference is worth being exact about. `RELAYEDHOST` goes out
/// immediately ahead of `OPENBATTLE`, and a lobby that will not run the
/// first still answers the second, promptly. So nothing here waits. What
/// happens without the rejection being read is worse than a wait: the
/// battle opens at this machine's own address, which is the address the
/// route ladder measured as unreachable, and the host is told it is up and
/// relayed.
///
/// Reading the rejection puts it where `RELAYEDHOSTFAILED` already goes, so
/// the room is closed and the host is told the truth.
#[tokio::test]
async fn a_lobby_that_will_not_advertise_at_the_relay_does_not_leave_a_battle_nobody_can_join() {
    let addr = lobby_scripted(
        |id| format!("OPENBATTLE {id}"),
        |read| {
            let args = read.strip_prefix("RELAYEDHOST ").unwrap_or_default();
            Some(format!(
                "SERVERMSG RELAYEDHOST failed. Unknown command. (args='{args}')"
            ))
        },
    )
    .await;
    let registry = Registry::default();
    let (key, _logs) = logged_in(&registry, addr).await;

    let channel = Channelled::default();
    let relay = a_relay_writing_to(channel.clone());
    let lines = relayed_lines(&relay);
    let refused = advertise(&registry, &key, lines, Some(relay), HOSTING_PATIENCE).await;

    assert!(
        !refused.success,
        "the lobby opened a battle at an address nobody can reach, and the host was told it \
         had worked"
    );
    assert!(
        refused
            .error
            .as_deref()
            .unwrap_or_default()
            .contains("would not advertise your battle at the relay's address"),
        "got: {:?}",
        refused.error
    );
    assert!(
        channel.was_stopped(),
        "a battle that is not going through the relay leaves an allocation to take down, \
         got: {:?}",
        channel.sent()
    );
    assert!(
        lock_or_recover(&registry)
            .get(&key)
            .map(|conn| lock_or_recover(&conn.relay).is_none())
            .unwrap_or_default(),
        "nothing may be held against the connection as a relayed battle"
    );
}

/// Issue #2145, over a real socket and through the real connection task.
///
/// Two lines turned down for two unrelated reasons, both of which the
/// uberserver in `~/dev/uberserver` at `6a3868f` can give an account it has
/// already handed a relay credential to. `_validRelayedHostAddress` refuses
/// an allocation whose address is not public, which is a coturn on a LAN or
/// one whose reflexive address came back private. `in_OPENBATTLE` behind it
/// refuses a game hash of zero, one of six places it turns a battle down
/// from and none of them about the address line ahead of it.
///
/// So neither answer explains the other, and a host told only the address
/// goes looking for a relay problem behind a battle a bad hash stopped.
/// Both reasons are lines this server read and understood, so neither needs
/// a malformed one.
#[tokio::test]
async fn a_lobby_that_turns_down_both_lines_gives_the_host_both_reasons() {
    let addr = lobby_scripted(
        |_| "OPENBATTLEFAILED Invalid game hash 0".to_string(),
        |_| {
            Some(
                "RELAYEDHOSTFAILED 192.168.1.5 is not a public address, so nobody could join \
                 a battle there"
                    .to_string(),
            )
        },
    )
    .await;
    let registry = Registry::default();
    let (key, _logs) = logged_in(&registry, addr).await;

    let channel = Channelled::default();
    let relay = a_relay_writing_to(channel.clone());
    let lines = relayed_lines(&relay);
    let refused = advertise(&registry, &key, lines, Some(relay), HOSTING_PATIENCE).await;

    assert!(!refused.success, "no battle was opened");
    let told = refused.error.as_deref().unwrap_or_default();
    assert!(
        told.contains("Invalid game hash 0"),
        "the reason no battle opened has to reach the host, got: {told}"
    );
    assert!(
        told.contains("192.168.1.5 is not a public address"),
        "the reason the address was refused has to reach the host, got: {told}"
    );
    assert!(
        channel.was_stopped(),
        "a battle that never opened leaves an allocation held for nothing, got: {:?}",
        channel.sent()
    );
}

/// Issue #2143, over a real socket and through the real connection task.
///
/// The wait is armed with the real [`READY_TIMEOUT`] and the answer is given
/// [`HOSTING_PATIENCE`], which is a quarter of it. So a refusal that arrives
/// here arrived because the lobby named the command, with fifteen seconds
/// still on the clock. Without the rejection being read this test does not
/// fail on the words, it hangs until the quarter runs out.
#[tokio::test]
async fn a_lobby_that_will_not_run_the_open_says_so_rather_than_being_waited_out() {
    assert!(
        READY_TIMEOUT > HOSTING_PATIENCE,
        "this test only means anything while the budget outlasts what it waits"
    );
    let addr = lobby_answering_an_open(|_| {
        "SERVERMSG OPENBATTLE failed. Incorrect arguments.".to_string()
    })
    .await;
    let registry = Registry::default();
    let (key, _logs) = logged_in(&registry, addr).await;

    let channel = Channelled::default();
    let relay = a_relay_writing_to(channel.clone());
    let lines = relayed_lines(&relay);
    let refused = tokio::time::timeout(
        HOSTING_PATIENCE,
        advertise(&registry, &key, lines, Some(relay), READY_TIMEOUT),
    )
    .await
    .expect("the lobby answered at once, so there is nothing left here to wait for");

    assert!(!refused.success, "no battle was opened");
    let told = refused.error.as_deref().unwrap_or_default();
    assert!(
        told.contains("coilbox sent an OPENBATTLE line this lobby would not run"),
        "got: {told}"
    );
    assert!(told.contains("Incorrect arguments."), "got: {told}");
    assert!(
        channel.was_stopped(),
        "a battle that never opened leaves an allocation held for nothing, got: {:?}",
        channel.sent()
    );
    assert!(
        lock_or_recover(&registry)
            .get(&key)
            .map(|conn| lock_or_recover(&conn.relay).is_none())
            .unwrap_or_default(),
        "nothing may be held against the connection as a relayed battle"
    );
}

/// A line that never reached the writer, which is the one failure this could
/// already see. Kept because it is the same rule and the easiest to lose in
/// a rearrangement.
#[tokio::test]
async fn a_line_that_never_leaves_stops_the_relay_it_would_have_advertised() {
    let (registry, sent, _answers) = a_connection("COMPFLAGS u sp r");
    let channel = Channelled::default();
    let relay = a_relay_writing_to(channel.clone());
    let lines = relayed_lines(&relay);
    // The writer's receiving end going is a closed connection as far as
    // `enqueue` can tell, which is the failure it reports.
    drop(sent);

    let unsent = advertise(
        &registry,
        "alice@bar:8200",
        lines,
        Some(relay),
        HOSTING_PATIENCE,
    )
    .await;

    assert!(channel.was_stopped(), "got: {:?}", channel.sent());
    assert!(!unsent.success);
}

/// The second acceptance criterion of issue #2017, and the failure that
/// matters most: a relay that cannot be had stops the open with a reason,
/// rather than advertising a battle at an address nobody can reach.
///
/// The refusal used here is the one every server gives today, which is a
/// lobby that never said it has a relay. It is settled before login, so
/// nothing goes on the wire at all, and that is what the second assertion is
/// about: not "the OPENBATTLE was withheld", but "the wire is untouched".
#[tokio::test]
async fn a_host_who_cannot_get_a_relay_is_told_why_and_opens_nothing() {
    let (registry, mut sent, _answers) = a_connection("COMPFLAGS u sp");

    let refused = open_battle(
        &registry,
        "alice@bar:8200",
        8452,
        a_battle_to_open(),
        Some(std::path::Path::new("/nowhere/agent.json")),
    )
    .await;

    assert!(!refused.success);
    assert!(
        refused
            .error
            .as_deref()
            .unwrap_or_default()
            .contains("this server has no relay"),
        "the host has to be told what stopped them, got: {:?}",
        refused.error
    );
    assert!(
        sent.try_recv().is_err(),
        "nothing may reach the lobby when there is no relay to host through"
    );
}

/// And the same connection hosting without a relay is untouched by any of
/// this: one line, the port it was given, and no address.
#[tokio::test]
async fn hosting_without_a_relay_still_sends_one_ordinary_line() {
    let (registry, mut sent, answers) = a_connection("COMPFLAGS u sp");
    tokio::spawn(async move {
        let _ = answers.send(relay_host::OpenAnswer::Opened(9));
    });

    let opened = open_battle(&registry, "alice@bar:8200", 8452, a_battle_to_open(), None).await;

    assert!(opened.success);
    assert!(matches!(
        sent.try_recv(),
        Ok(Outbound::Line(line)) if line.starts_with("OPENBATTLE 0 0 * 8452 8")
    ));
    assert!(sent.try_recv().is_err(), "one line and no more");
}

/// Issue #3534. A direct host used to be told "sent" the moment the line was
/// queued, so a lobby that refused the battle left the form closed over a
/// battle that did not exist. The lobby's reason has to come back as the
/// error.
#[tokio::test]
async fn a_direct_battle_the_lobby_refuses_is_an_error_with_its_reason() {
    let (registry, _sent, answers) = a_connection("COMPFLAGS u sp");

    tokio::spawn(async move {
        let _ = answers.send(relay_host::OpenAnswer::Refused(
            "Invalid game hash 0".to_string(),
        ));
    });
    let refused = advertise(
        &registry,
        "alice@bar:8200",
        advertising(relay_host::Advertised::direct(8452), &a_battle_to_open()),
        None,
        HOSTING_PATIENCE,
    )
    .await;

    assert!(!refused.success, "the lobby refused, so nothing opened");
    assert!(
        refused
            .error
            .as_deref()
            .unwrap_or_default()
            .contains("Invalid game hash 0"),
        "got: {:?}",
        refused.error
    );
}

/// Issue #3534, over a real socket. uberserver turns a battle down on a
/// connection without TLS with a bare `SERVERMSG` and nothing else, so the
/// only evidence is that no battle was announced. The host is told that, and
/// told to look at the server messages, without the sentence being matched.
#[tokio::test]
async fn a_direct_battle_a_lobby_answers_only_with_a_message_is_not_reported_as_opened() {
    let addr = lobby_answering_an_open(|_| {
        "SERVERMSG A TLS connection is required to host battles. Please upgrade your client."
            .to_string()
    })
    .await;
    let registry = Registry::default();
    let (key, _logs) = logged_in(&registry, addr).await;

    let refused = advertise(
        &registry,
        &key,
        advertising(relay_host::Advertised::direct(8452), &a_battle_to_open()),
        None,
        Duration::from_millis(300),
    )
    .await;

    assert!(!refused.success, "no battle was announced");
    assert!(
        refused
            .error
            .as_deref()
            .unwrap_or_default()
            .contains("server message"),
        "the host is pointed at the lobby's own words, got: {:?}",
        refused.error
    );
}

/// Issue #3534, over a real socket: a lobby that does open the battle still
/// gives a direct host a success, and as soon as it answers.
#[tokio::test]
async fn a_direct_battle_the_lobby_opens_over_a_socket_is_a_success() {
    let addr = lobby_answering_an_open(|id| format!("OPENBATTLE {id}")).await;
    let registry = Registry::default();
    let (key, _logs) = logged_in(&registry, addr).await;

    let opened = advertise(
        &registry,
        &key,
        advertising(relay_host::Advertised::direct(8452), &a_battle_to_open()),
        None,
        HOSTING_PATIENCE,
    )
    .await;

    assert!(opened.success, "got: {:?}", opened.error);
}

/// A password the line cannot carry is refused before anything else happens,
/// including before a relay is asked for. Hosting is the expensive half and
/// it must not be spent on a battle that was never going to open.
#[tokio::test]
async fn a_password_the_line_cannot_carry_is_refused_before_a_relay_is_asked_for() {
    let (registry, mut sent, _answers) = a_connection("COMPFLAGS u sp r");

    let refused = open_battle(
        &registry,
        "alice@bar:8200",
        8452,
        BattleToOpen {
            key: "let me in".into(),
            ..a_battle_to_open()
        },
        Some(std::path::Path::new("/nowhere/agent.json")),
    )
    .await;

    assert!(!refused.success);
    assert!(
        refused
            .error
            .as_deref()
            .unwrap_or_default()
            .contains("cannot contain spaces"),
        "got: {:?}",
        refused.error
    );
    assert!(
        sent.try_recv().is_err(),
        "a server with a relay was not even asked for a credential"
    );
}

/// Issue #4916. A tab in the title would put the text after it where the game's
/// name goes, so nothing is sent and the host is told which field it was.
#[tokio::test]
async fn a_title_with_a_tab_is_refused_before_a_relay_is_asked_for() {
    let (registry, mut sent, _answers) = a_connection("COMPFLAGS u sp r");

    let refused = open_battle(
        &registry,
        "alice@bar:8200",
        8452,
        BattleToOpen {
            title: "Fun\tOther game".into(),
            ..a_battle_to_open()
        },
        Some(std::path::Path::new("/nowhere/agent.json")),
    )
    .await;

    assert!(!refused.success);
    assert!(
        refused
            .error
            .as_deref()
            .unwrap_or_default()
            .contains("the title cannot contain a tab"),
        "got: {:?}",
        refused.error
    );
    assert!(
        sent.try_recv().is_err(),
        "a server with a relay was not even asked for a credential"
    );
}

/// A connection with nothing in its relay slot, which is every connection
/// that is not hosting a relayed battle and so is all of them most of the
/// time.
pub(crate) fn a_connection_hosting_nothing() -> conn::ServerConn {
    conn::ServerConn::new(
        ConnProtocol::TasServer,
        tokio::sync::mpsc::unbounded_channel().0,
        Arc::new(Mutex::new(LobbyState::new())),
        Arc::new(Mutex::new(Channel::new(|_| Ok(())))),
        tokio::sync::watch::channel(LoginPhase::Ready).1,
    )
}

/// The registry scan behind `mp_relay_traffic`.
///
/// Worth its own test because the honest answer and the answer a broken
/// version gives are the same shape. A scan that always found nothing would
/// leave the pill drawing exactly what it draws for an ordinary game, which
/// is the behaviour every other test in this feature is checking for, so
/// nothing else would notice.
#[test]
fn the_relay_figure_comes_from_the_connection_that_is_hosting_through_one() {
    let registry = Registry::default();
    assert_eq!(
        relay_traffic(&registry),
        None,
        "nothing is being relayed, so there is nothing to say"
    );

    lock_or_recover(&registry).insert("alice@bar:8200".to_string(), a_connection_hosting_nothing());
    assert_eq!(
        relay_traffic(&registry),
        None,
        "a connection that is not hosting through a relay has no figure either"
    );

    let _agent_said = hosting_through_a_relay(&registry, "alice@bar:8200", Some(41_984));

    let deadline = std::time::Instant::now() + Duration::from_secs(5);
    while relay_traffic(&registry) != Some(41_984) {
        assert!(
            std::time::Instant::now() < deadline,
            "the figure the relay reported has to reach the command, or the pill has \
             nothing to draw for a battle that is being relayed"
        );
        std::thread::sleep(Duration::from_millis(5));
    }
    assert_eq!(
        relay_peers(&registry),
        Some(relay_agent::Peers {
            let_through: 2,
            heard_from: 1,
        }),
        "who the relay said it was carrying has to reach the command beside the rate"
    );
}

/// A relay held against a connection that is already in `registry`, put
/// together the way `mp_open_battle` does: an agent that has reported
/// `bytes_per_second`, with two addresses let through and one heard from,
/// if it has reported anything at all, and a relay it said was open.
///
/// The writer comes back because dropping it closes the agent's pipe, so
/// the caller has to hold it for as long as it reads anything off the
/// agent.
fn hosting_through_a_relay(
    registry: &Registry,
    server_key: &str,
    bytes_per_second: Option<u64>,
) -> std::io::PipeWriter {
    let (coilbox_reads, mut agent_said) = std::io::pipe().expect("a pipe");
    let agent = relay_agent::RelayAgent::driving(coilbox_reads, Vec::new(), |_| {});
    if let Some(bytes_per_second) = bytes_per_second {
        std::io::Write::write_all(
            &mut agent_said,
            coilbox_relay_protocol::to_line(&coilbox_relay_protocol::Event::Traffic {
                bytes_per_second,
                let_through: Some(2),
                heard_from: Some(1),
            })
            .as_bytes(),
        )
        .expect("the reading thread is still there");
    }
    let (saw, heard) = std::sync::mpsc::channel();
    saw.send(coilbox_relay_protocol::Event::RelayOpen {
        addr: "198.51.100.9:30001".parse().expect("an address"),
        over_tls: false,
    })
    .expect("the channel is open");
    let host = relay_host::waiting_on(agent, heard, 8452, Duration::from_secs(5))
        .expect("the agent opened a relay");
    remember_relay(registry, server_key, host);
    agent_said
}

/// A run file naming a process that is definitely running and holding the
/// lock beside it, which is what a live sidecar leaves. This test process
/// stands in for it.
///
/// The lock comes back with the path because it lives on the open handle:
/// dropping it is the sidecar dying, so a caller that throws it away is
/// testing a leftover rather than a sidecar.
fn a_run_file_naming_a_live_sidecar(dir: &std::path::Path) -> (std::path::PathBuf, std::fs::File) {
    let run_file = dir.join("relay").join("agent.json");
    std::fs::create_dir_all(run_file.parent().expect("a parent")).expect("a writable temp dir");
    std::fs::write(
        &run_file,
        coilbox_relay_protocol::RunFile {
            pid: std::process::id(),
            locked: true,
        }
        .to_json(),
    )
    .expect("a writable temp dir");
    let held = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(coilbox_relay_protocol::lock_path(&run_file))
        .expect("a writable temp dir");
    held.try_lock_shared().expect("nothing else has it");
    (run_file, held)
}

/// The note coilbox left, if it is still there.
fn note_beside(run_file: &std::path::Path) -> std::path::PathBuf {
    coilbox_relay_protocol::stop_note_path(run_file)
}

/// Nothing to ask. The host was told a relay agent was running and by the
/// time they pressed the button it had gone, which is the ordinary way a
/// leftover from a crash clears itself.
#[tokio::test(start_paused = true)]
async fn asking_when_there_is_no_sidecar_says_so_rather_than_waiting() {
    let dir = tempfile::tempdir().expect("a temp dir");
    let run_file = dir.path().join("relay").join("agent.json");

    assert_eq!(
        ask_the_leftover_sidecar_to_stop(&run_file, false).await,
        Ok(StopAnswer::Gone)
    );
    assert!(
        !note_beside(&run_file).exists(),
        "a note for a sidecar that is not there would be read by the next one to start"
    );
}

/// The guard that keeps a host from ending their own battle. They opened a
/// relayed battle, tried to open a second one over the top, and were told a
/// relay agent was already running, which it is: theirs.
#[tokio::test(start_paused = true)]
async fn a_relay_this_coilbox_is_hosting_through_is_never_asked_to_stop() {
    let dir = tempfile::tempdir().expect("a temp dir");
    let (run_file, _held) = a_run_file_naming_a_live_sidecar(dir.path());

    assert_eq!(
        ask_the_leftover_sidecar_to_stop(&run_file, true).await,
        Ok(StopAnswer::Ours)
    );
    assert!(
        !note_beside(&run_file).exists(),
        "a note was left for the sidecar carrying this coilbox's own battle"
    );
}

/// The leftover this issue is about. The sidecar takes the note and goes,
/// and its run file goes with it, which is what was refusing the host's next
/// battle.
#[tokio::test(start_paused = true)]
async fn a_sidecar_that_takes_the_note_and_goes_is_reported_as_stopped() {
    let dir = tempfile::tempdir().expect("a temp dir");
    let (run_file, _held) = a_run_file_naming_a_live_sidecar(dir.path());

    // A sidecar that reads the note, decides it has nothing to carry, and
    // exits. One interval, which is what the real one takes.
    let stopping = run_file.clone();
    tokio::spawn(async move {
        tokio::time::sleep(coilbox_relay_protocol::NOTE_LOOKED_FOR_EVERY).await;
        std::fs::remove_file(note_beside(&stopping)).expect("coilbox left a note");
        std::fs::remove_file(&stopping).expect("the sidecar had a run file");
    });

    assert_eq!(
        ask_the_leftover_sidecar_to_stop(&run_file, false).await,
        Ok(StopAnswer::Stopped)
    );
}

/// The opposite case, and the one that costs a match if it is got wrong.
/// The sidecar read the note and kept running, which it does when a player
/// has been heard through the relay. The host has to be told that rather
/// than told nothing happened.
#[tokio::test(start_paused = true)]
async fn a_sidecar_that_takes_the_note_and_stays_is_reported_as_carrying_a_game() {
    let dir = tempfile::tempdir().expect("a temp dir");
    let (run_file, _held) = a_run_file_naming_a_live_sidecar(dir.path());

    // Takes the note, keeps its run file, carries on relaying.
    let carrying = run_file.clone();
    tokio::spawn(async move {
        tokio::time::sleep(coilbox_relay_protocol::NOTE_LOOKED_FOR_EVERY).await;
        std::fs::remove_file(note_beside(&carrying)).expect("coilbox left a note");
    });

    assert_eq!(
        ask_the_leftover_sidecar_to_stop(&run_file, false).await,
        Ok(StopAnswer::Carrying)
    );
    assert!(
        run_file.exists(),
        "the sidecar carrying the game is still there, and coilbox must not have \
         cleared the record of it"
    );
}

/// Nothing read the note, and yet something is holding the run file open,
/// so the process it names is the sidecar after all and coilbox must leave
/// it alone. The residual case: a sidecar whose note reading has stopped
/// while the process has not. Told apart from the case above only by the
/// note still sitting there.
#[tokio::test(start_paused = true)]
async fn a_note_nothing_ever_reads_is_reported_as_no_answer() {
    let dir = tempfile::tempdir().expect("a temp dir");
    let (run_file, _held) = a_run_file_naming_a_live_sidecar(dir.path());

    assert_eq!(
        ask_the_leftover_sidecar_to_stop(&run_file, false).await,
        Ok(StopAnswer::NoAnswer)
    );
    assert_eq!(
        std::fs::read_to_string(note_beside(&run_file)).expect("the note is still there"),
        coilbox_relay_protocol::StopNote {
            pid: std::process::id()
        }
        .to_json(),
        "the note has to name the process the run file named, or a sidecar that is there \
         would leave it alone"
    );
}

/// The record issue #2078 is about, reached through the button rather than
/// through hosting. The sidecar has gone and its number now belongs to
/// something else, so nothing holds the file, and the host is told they can
/// host rather than told to restart the machine.
///
/// No note is left, because there is nobody to leave one for and the next
/// sidecar to start would read it.
#[tokio::test(start_paused = true)]
async fn a_record_naming_a_process_that_is_not_the_sidecar_is_already_gone() {
    let dir = tempfile::tempdir().expect("a temp dir");
    let (run_file, held) = a_run_file_naming_a_live_sidecar(dir.path());
    // The sidecar dying, which is the kernel giving the lock back. The pid
    // in the file is this test process, which is very much still running.
    drop(held);

    assert_eq!(
        ask_the_leftover_sidecar_to_stop(&run_file, false).await,
        Ok(StopAnswer::Gone)
    );
    assert!(!note_beside(&run_file).exists());
}

/// The whole of issue #2074's first half. Somebody closed coilbox mid-game
/// and opened it again, and the relay carrying everybody else's traffic is
/// still there. coilbox has no pipe to it and never will, so the run file is
/// the only thing that can say it is there, and it does.
#[test]
fn a_relay_from_an_earlier_session_is_found_by_a_coilbox_that_never_started_it() {
    let dir = tempfile::tempdir().expect("a temp dir");
    let (run_file, _held) = a_run_file_naming_a_live_sidecar(dir.path());

    assert_eq!(
        relay_left_running(&run_file, false),
        Some(std::process::id())
    );
}

/// The host's own battle, which is the same run file and needs the opposite
/// answer. Without this the topbar would tell a host who is hosting a
/// relayed battle about their own game as though somebody else had left it
/// running.
#[test]
fn a_relay_this_coilbox_is_hosting_through_is_not_one_left_running() {
    let dir = tempfile::tempdir().expect("a temp dir");
    let (run_file, _held) = a_run_file_naming_a_live_sidecar(dir.path());

    assert_eq!(relay_left_running(&run_file, true), None);
}

/// A record naming a process id the OS has handed on to something else, so
/// nothing holds the file. There is no relay, and claiming one would put a
/// pill in the topbar for a game nobody is playing.
#[test]
fn a_record_nothing_is_holding_is_not_a_relay_left_running() {
    let dir = tempfile::tempdir().expect("a temp dir");
    let (run_file, held) = a_run_file_naming_a_live_sidecar(dir.path());
    // The sidecar dying, which is the kernel giving the lock back.
    drop(held);

    assert_eq!(relay_left_running(&run_file, false), None);
}

#[test]
fn nothing_is_left_running_when_there_is_no_run_file() {
    let dir = tempfile::tempdir().expect("a temp dir");
    assert_eq!(
        relay_left_running(&dir.path().join("relay").join("agent.json"), false),
        None
    );
}

/// The second half, and the only figure a reopened coilbox has any right to
/// show. The sidecar writes down what it is carrying beside its run file,
/// and this is coilbox reading it back through the same pid the run file
/// named.
#[test]
fn what_a_relay_left_running_is_carrying_is_read_from_the_record_it_wrote() {
    let dir = tempfile::tempdir().expect("a temp dir");
    let (run_file, _held) = a_run_file_naming_a_live_sidecar(dir.path());
    std::fs::write(
        coilbox_relay_protocol::carrying_path(&run_file),
        coilbox_relay_protocol::Carrying {
            pid: std::process::id(),
            bytes_per_second: 41_984,
        }
        .to_json(),
    )
    .expect("a writable temp dir");

    let found = relay_left_running(&run_file, false).expect("the sidecar is there");
    assert_eq!(
        coilbox_relay_protocol::carrying_now(&run_file, found),
        Some(41_984)
    );
}

/// A relay that is there and has written nothing, which is a sidecar from a
/// build before the record existed. It is still a relay and the host still
/// needs telling, and the figure is simply missing rather than invented.
#[test]
fn a_relay_left_running_that_says_nothing_is_still_a_relay_left_running() {
    let dir = tempfile::tempdir().expect("a temp dir");
    let (run_file, _held) = a_run_file_naming_a_live_sidecar(dir.path());

    let found = relay_left_running(&run_file, false).expect("the sidecar is there");
    assert_eq!(coilbox_relay_protocol::carrying_now(&run_file, found), None);
}

/// The whole of issue #2094. The host has left their battle room while the
/// game is still being played, so [`forget_relay`] has taken the handle
/// away and the sidecar is carrying every other player as it was a second
/// ago. Both of those have to reach the topbar, or its X ends the game for
/// all of them on the first press with nothing said.
#[test]
fn a_relay_is_still_behind_the_game_after_the_host_leaves_the_battle_room() {
    let dir = tempfile::tempdir().expect("a temp dir");
    let (run_file, _held) = a_run_file_naming_a_live_sidecar(dir.path());
    std::fs::write(
        coilbox_relay_protocol::carrying_path(&run_file),
        coilbox_relay_protocol::Carrying {
            pid: std::process::id(),
            bytes_per_second: 41_984,
        }
        .to_json(),
    )
    .expect("a writable temp dir");
    // Nothing holds a relay, which is exactly what leaving the battle room
    // leaves behind.
    let registry = Registry::default();

    assert_eq!(
        relay_behind_the_game(&registry, Some(&run_file)),
        RelayBehindTheGame {
            relaying: true,
            bytes_per_second: Some(41_984),
            peers: None,
            over_tls: false,
        }
    );
}

/// The same window with no figure to be had, which is a sidecar from a
/// build before the record existed or one whose last word has gone stale.
/// The warning is not the figure's to give. Everybody in that game is
/// connected through this machine either way, which is the coupling that
/// made #2094 a bug in the first place.
#[test]
fn a_relay_with_nothing_to_say_is_still_a_relay_behind_the_game() {
    let dir = tempfile::tempdir().expect("a temp dir");
    let (run_file, _held) = a_run_file_naming_a_live_sidecar(dir.path());
    let registry = Registry::default();

    assert_eq!(
        relay_behind_the_game(&registry, Some(&run_file)),
        RelayBehindTheGame {
            relaying: true,
            bytes_per_second: None,
            peers: None,
            over_tls: false,
        }
    );
}

/// The game ending. The sidecar has gone, nobody else is connected through
/// this machine any more, and the X goes back to ending a game that is only
/// this host's.
#[test]
fn nothing_is_behind_the_game_once_the_sidecar_has_gone() {
    let dir = tempfile::tempdir().expect("a temp dir");
    let (run_file, held) = a_run_file_naming_a_live_sidecar(dir.path());
    // The sidecar dying, which is the kernel giving the lock back.
    drop(held);
    let registry = Registry::default();

    assert_eq!(
        relay_behind_the_game(&registry, Some(&run_file)),
        RelayBehindTheGame {
            relaying: false,
            bytes_per_second: None,
            peers: None,
            over_tls: false,
        }
    );
}

/// The ordinary case, which must not regress on the way to fixing the one
/// above. coilbox is hosting the battle and holds the handle, and the
/// sidecar has not reported a rate yet, as it has not in the first second
/// of every relayed game there has ever been. The warning is on from that
/// first second, and it stays on with no run file to read at all, because a
/// data directory coilbox could not resolve is not evidence that nobody
/// else is in this game.
#[test]
fn the_handle_is_enough_to_warn_before_any_figure_arrives() {
    let registry = Registry::default();
    lock_or_recover(&registry).insert("alice@bar:8200".to_string(), a_connection_hosting_nothing());
    let _agent_said = hosting_through_a_relay(&registry, "alice@bar:8200", None);

    assert_eq!(
        relay_behind_the_game(&registry, None),
        RelayBehindTheGame {
            relaying: true,
            bytes_per_second: None,
            peers: None,
            over_tls: false,
        }
    );
}

/// Issue #1698. The relay pill is told when the relay is reached over TLS,
/// from the handle that holds the battle.
#[test]
fn a_relay_reached_over_tls_says_so() {
    let registry = Registry::default();
    lock_or_recover(&registry).insert("alice@bar:8200".to_string(), a_connection_hosting_nothing());
    let _agent_said = hosting_through_a_relay(&registry, "alice@bar:8200", None);
    if let Some(host) = lock_or_recover(
        &lock_or_recover(&registry)
            .get("alice@bar:8200")
            .expect("the connection is registered")
            .relay,
    )
    .as_mut()
    {
        host.over_tls = true;
    }

    assert!(relay_behind_the_game(&registry, None).over_tls);
}

/// The registry scan behind the guard above, which is the only thing
/// standing between a host and their own battle. A version that always said
/// no would pass every test that has no connection in it, which is most of
/// them.
#[test]
fn a_connection_hosting_through_the_relay_is_what_makes_the_sidecar_ours() {
    let registry = Registry::default();
    assert!(!hosting_through_the_relay(&registry));

    lock_or_recover(&registry).insert("alice@bar:8200".to_string(), a_connection_hosting_nothing());
    assert!(
        !hosting_through_the_relay(&registry),
        "an ordinary battle has no sidecar of its own"
    );

    remember_relay(
        &registry,
        "alice@bar:8200",
        a_relay_writing_to(Channelled::default()),
    );
    assert!(hosting_through_the_relay(&registry));
}

/// The registry lookup behind `mp_watch_engine`, asked the way the sidecar
/// will hear it: not "was a flag set" but "which line reached the agent's
/// stdin".
///
/// Both halves matter and they fail in opposite directions. Telling nobody
/// costs four minutes of somebody else's bandwidth. Telling a relay about a
/// process that is not the engine ends a game that is still being played,
/// so the pid on the wire has to be the pid that was asked for and there
/// has to be nothing else on there.
#[test]
fn the_engine_is_named_only_to_a_battle_that_is_being_relayed() {
    let registry = Registry::default();
    assert!(
        !watch_engine(&registry, "alice@bar:8200", 4242),
        "nothing is being relayed, so there is nobody to tell"
    );

    lock_or_recover(&registry).insert("alice@bar:8200".to_string(), a_connection_hosting_nothing());
    assert!(
        !watch_engine(&registry, "alice@bar:8200", 4242),
        "an ordinary battle has no sidecar of its own, and every game that is not \
         relayed looks like this"
    );

    let channel = Channelled::default();
    remember_relay(
        &registry,
        "alice@bar:8200",
        a_relay_writing_to(channel.clone()),
    );
    assert!(watch_engine(&registry, "alice@bar:8200", 4242));
    assert_eq!(
        channel.sent().lines().collect::<Vec<_>>(),
        vec!["{\"type\":\"watchEngine\",\"id\":1,\"pid\":4242}"],
        "the sidecar has to be given the engine's pid and nothing else: it stops \
         relaying when the process it was told about exits"
    );
}

/// A second lobby connection cannot hand its engine to the first one's
/// relay (issue #2099).
///
/// The registry is keyed by server key and has always held one relay slot
/// per connection, so two entries is the shape it is built for. What used
/// to happen is that the pid went to whichever entry the scan reached
/// first, and a `HashMap` has no first. The relay here is carrying alice's
/// battle, and the engine being launched belongs to bob's, so the only safe
/// answer is to send nothing at all: the sidecar stops when the process it
/// was named exits, and bob's engine exiting has nothing to say about
/// whether alice's game is over.
///
/// Asserted on the wire rather than on the return value, because
/// `watching: false` with a line already written would be the failure
/// happening quietly.
#[test]
fn an_engine_is_never_named_to_another_connections_relay() {
    let registry = Registry::default();
    {
        let mut map = lock_or_recover(&registry);
        map.insert("alice@bar:8200".to_string(), a_connection_hosting_nothing());
        map.insert("bob@baz:8200".to_string(), a_connection_hosting_nothing());
    }
    let channel = Channelled::default();
    remember_relay(
        &registry,
        "alice@bar:8200",
        a_relay_writing_to(channel.clone()),
    );

    assert!(
        !watch_engine(&registry, "bob@baz:8200", 4242),
        "bob's battle is hosted through no relay, so there is nothing of bob's to tell"
    );
    assert_eq!(
        channel.sent(),
        "",
        "alice's relay is carrying alice's battle, and bob's engine exiting must not \
         be what ends it"
    );

    assert!(
        watch_engine(&registry, "alice@bar:8200", 4242),
        "the connection that does hold the relay is still told"
    );
    assert_eq!(
        channel.sent().lines().collect::<Vec<_>>(),
        vec!["{\"type\":\"watchEngine\",\"id\":1,\"pid\":4242}"]
    );
}
