//! Hosting a battle from this machine: opening it on the lobby, letting go of the
//! relay it may be going through, and the relay agent an earlier session of
//! coilbox can have left running.
//!
//! [`crate::relay_host`] gets the relay itself up. This is what a host's
//! controls ask for and what happens when the lobby says no.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use coilbox_lobby_protocol::{command, default_battle_status, BattleStatus};
use coilbox_relay_client::{relay_agent, relay_sidecar};
use picoframe_core::CliResult;
use serde_json::json;
use tauri::{AppHandle, Manager, Runtime, State};

use crate::conn::{ConnProtocol, Registry, READY_TIMEOUT};
use crate::{conn, enqueue, enqueue_all, lock_or_recover, relay_host, set_intended_battle_status};

/// Where a running sidecar records itself, so it can be found after coilbox
/// has been closed and opened again.
///
/// Beside the start script the play plugin writes, and through
/// `coilbox_portable` for the same reason everything else goes through it:
/// portable mode puts the data root next to the executable, and a path that
/// skipped it would be written in one place and looked for in another.
fn run_file_path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(coilbox_portable::data_dir(app)?
        .join("relay")
        .join("agent.json"))
}

/// `mp_open_battle` — host a new battle (mirrors the `OPENBATTLE` field order).
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub(crate) async fn mp_open_battle<R: Runtime>(
    app: tauri::AppHandle<R>,
    registry: State<'_, Registry>,
    server_key: String,
    battle_type: u8,
    nat_type: u8,
    key: String,
    port: u16,
    max_players: u32,
    modhash: i32,
    rank: u8,
    maphash: i32,
    engine: String,
    version: String,
    map: String,
    title: String,
    modname: String,
    relay: bool,
) -> Result<CliResult, ()> {
    // The run file is the only thing here that needs to know where coilbox is
    // installed, so it is resolved before the work and handed down as a path.
    let run_file = if relay {
        match run_file_path(&app) {
            Ok(path) => Some(path),
            Err(e) => return Ok(CliResult::err(e)),
        }
    } else {
        None
    };
    Ok(open_battle(
        registry.inner(),
        &server_key,
        port,
        BattleToOpen {
            battle_type,
            nat_type,
            key,
            max_players,
            modhash,
            rank,
            maphash,
            engine,
            version,
            map,
            title,
            modname,
        },
        run_file.as_deref(),
    )
    .await)
}

/// Everything an `OPENBATTLE` line carries except where the battle is.
///
/// Split out so that the address and the port live in exactly one place, which
/// is [`advertising`]. A battle's content and a battle's whereabouts are decided
/// by different things, and the only bug that matters here is mixing them up.
struct BattleToOpen {
    battle_type: u8,
    nat_type: u8,
    key: String,
    max_players: u32,
    modhash: i32,
    rank: u8,
    maphash: i32,
    engine: String,
    version: String,
    map: String,
    title: String,
    modname: String,
}

/// The lines that open `battle` at `advertised`, in the order they go on the
/// wire. Pure.
///
/// One port, taken from `advertised`, so there is no second one for the
/// `OPENBATTLE` line to be built from by mistake. On a relayed battle that is
/// the relay's allocated port and the host's own engine port is nowhere in
/// scope.
///
/// The address line comes first because the lobby has to know where the battle
/// is before it is told there is one. It works a host's address out from the
/// connection it is talking to, and for a relayed host that answer is this
/// machine, which is the address nobody can reach and the reason any of this
/// exists. `RELAYEDHOST` is the only place coilbox contradicts it, and it is
/// absent on every other route because on those the lobby is right.
fn advertising(advertised: relay_host::Advertised, battle: &BattleToOpen) -> Vec<String> {
    let open = command::open_battle(
        battle.battle_type,
        battle.nat_type,
        &battle.key,
        advertised.port,
        battle.max_players,
        battle.modhash,
        battle.rank,
        battle.maphash,
        &battle.engine,
        &battle.version,
        &battle.map,
        &battle.title,
        &battle.modname,
    );
    match advertised.ip {
        Some(ip) => vec![command::relayed_host(ip, advertised.port), open],
        None => vec![open],
    }
}

/// The body of [`mp_open_battle`], with the app handle taken out.
///
/// `relay` is the sidecar's run file when this battle is to be relayed and
/// `None` when it is not, so "which route" and "where the run file is" are one
/// value rather than two that could disagree.
///
/// ## Why the ordering cannot go wrong here
///
/// A relayed battle is advertised at the relay's allocation, and advertising it
/// before that allocation exists gives players a battle they cannot enter. The
/// guarantee is not the order of the statements below, it is that the port every
/// line is built from comes out of a [`relay_host::Advertised`], and the only way
/// to build a relayed one is from a [`relay_host::RelayHost`], which only
/// [`relay_host::allocate`] returns and only once the agent has said its relay is
/// open. Rearranging this function cannot produce an advertisement that runs
/// ahead of the allocation, because there is no value to advertise until there is
/// one.
///
/// `port` is the port the host's own engine will bind. On a relayed battle that
/// is not the port anybody dials, so it stays out of the wire lines and goes to
/// the relay agent instead, as `--engine-port`.
///
/// ## Why both routes wait for the lobby
///
/// Queueing two lines is not opening a battle. The lobby can still refuse, and
/// on the relay route a refusal leaves a sidecar holding an allocation for a
/// battle that never existed, plus a run file that turns the host's next
/// attempt into "a relay agent is already running as process 12345" with no way
/// out but ending it by hand (issue #2058).
///
/// So the relay route waits to hear which happened and stops the agent unless
/// the answer is a battle. A direct host has nothing running to stop, but it
/// waits too, so that a refusal reaches the form as an error instead of the
/// form closing over a battle that does not exist (issue #3534).
///
/// The lobby refusing the address, `RELAYEDHOSTFAILED`, is the same wait and the
/// same stop, with one thing more to do: the lobby usually opens the battle
/// anyway, at the address the route ladder measured as unreachable, so that room
/// is closed rather than left for players to fail to join (issue #2064).
async fn open_battle(
    registry: &Registry,
    server_key: &str,
    port: u16,
    battle: BattleToOpen,
    relay: Option<&std::path::Path>,
) -> CliResult {
    // Refused rather than sent, because a key with whitespace in it moves the
    // port, the player limit and both content hashes into the wrong slots, and
    // the battle that opens is one nobody can join. Neither end can tell
    // afterwards, so it has to stop here.
    if !command::fits_one_field(&battle.key) {
        return CliResult::err("a battle password cannot contain spaces");
    }
    // Refused for the same reason: a tab in the title ends it early, and the
    // text after it is read as the game's name in place of the real one.
    if let Some(refusal) = command::open_battle_refusal(
        &battle.engine,
        &battle.version,
        &battle.map,
        &battle.title,
        &battle.modname,
    ) {
        return CliResult::err(refusal);
    }

    // Dropped before the attempt rather than after it, so a host whose relay
    // fails is not left described as relayed. The frontend clears its own record
    // of the route in the same place and for the same reason.
    forget_relay(registry, server_key);

    let (advertised, hosted) = match relay {
        Some(run_file) => {
            // The budget the lobby round trip gets is the login handshake's,
            // because it is the same round trip to the same server. Waiting for
            // the allocation afterwards has a budget of its own, in
            // `relay_host::ALLOCATION_PATIENCE`.
            let opened = relay_host::allocate(
                registry,
                server_key,
                run_file,
                port,
                battle.max_players as usize,
                conn::now_ms(),
                READY_TIMEOUT,
            )
            .await;
            match opened {
                Ok(host) => (relay_host::Advertised::relayed(&host), Some(host)),
                // The one thing that must not happen is a battle at an address
                // nobody can reach, so nothing is sent and the host is told why
                // in the form they pressed Host in.
                Err(e) => return CliResult::err(e.to_string()),
            }
        }
        None => (relay_host::Advertised::direct(port), None),
    };

    // Seat the host as a player by default (protocol default is spectator). The
    // frontend's colour/sync/spectate pushes then refine this via mp_set_battle_status.
    let seat = BattleStatus {
        mode: true,
        ..default_battle_status()
    };
    set_intended_battle_status(registry, server_key, seat, 0);

    advertise(
        registry,
        server_key,
        advertising(advertised, &battle),
        hosted,
        READY_TIMEOUT,
    )
    .await
}

/// Queue the lines that advertise a battle, and wait to hear whether the lobby
/// opened one. The relay route also stops its agent when it did not.
///
/// Split from [`open_battle`] because this is the half that can be driven
/// without a sidecar and without a TURN server: hand it a `hosted` whose control
/// channel is a pipe a test can read, and it is the whole of the decision issue
/// #2058 is about.
///
/// `patience` is a parameter for the same reason [`crate::turn::credentials`]
/// takes one: the caller owns the budget and the tests own the clock.
async fn advertise(
    registry: &Registry,
    server_key: &str,
    lines: Vec<String>,
    hosted: Option<relay_host::RelayHost>,
    patience: Duration,
) -> CliResult {
    // Not a relayed battle, so there is no allocation to take down. The host
    // still waits for the answer, because a lobby that turns the battle down
    // leaves nothing to join and the form has to say so (issue #3534).
    let Some(host) = hosted else {
        return advertise_direct(registry, server_key, lines, patience).await;
    };

    // Taken before a line is queued and marked seen in the same breath, so an
    // answer that lands while the lines are still being written is read as this
    // attempt's rather than missed or mistaken for the last one's. The refusal
    // note is cleared here for the same reason.
    let (mut answers, refused) = match watched(registry, server_key) {
        Some((mut answers, refused)) => {
            answers.borrow_and_update();
            relay_host::forget_refused_address(&refused);
            (answers, refused)
        }
        // The connection went while the allocation was being opened. There is
        // nothing to advertise on, so the relay is carrying nothing.
        None => {
            let _ = host.agent.stop();
            return CliResult::err(format!("not connected: {server_key}"));
        }
    };

    let sent = enqueue_all(registry, server_key, lines);
    if !sent.success {
        // The line never left, so there is no battle and the allocation is
        // holding the relay's bandwidth for nothing.
        let _ = host.agent.stop();
        return sent;
    }

    let opened = relay_host::confirmed(&mut answers, patience).await;
    // Read after the answer about the battle, never waited on. The server writes
    // `RELAYEDHOSTFAILED` where it reads the line and only then handles the
    // `OPENBATTLE` behind it, so a refusal that is coming has already been
    // written down by the time there is anything to read here.
    let address_refused = relay_host::refused_address(&refused);

    match (opened, address_refused) {
        // Held against the connection so the host's own start script knows to
        // point the engine at loopback rather than at the relay. From here on
        // the relay is carrying a battle, it is out of this function's reach,
        // and stopping it is issue #2018's with rules of its own.
        (Ok(_), None) => {
            remember_relay(registry, server_key, host);
            // Started here rather than in `allocate`, because until the lobby
            // has said the battle exists there is nothing in the slot for the
            // renewal loop to recognise as its own. Issue #2092.
            relay_host::renewing(registry, server_key, patience);
            sent
        }
        // A battle opened, and it is not going through the relay. It is at this
        // machine's own address, which is the address the route ladder measured
        // as unreachable, and measuring it that way is the only reason the relay
        // route was taken at all. So the room is a door that does not open, and
        // leaving it in the battle list sends players at it. Closing it costs a
        // room that existed for a fraction of a second and that no engine has
        // been launched into, because nothing launches until `mp_open_battle`
        // has returned (issue #2064).
        (Ok(_), Some(reason)) => {
            let _ = host.agent.stop();
            let _ = enqueue(registry, server_key, command::leave_battle());
            CliResult::err(relay_host::NoBattle::NotRelayed(reason).to_string())
        }
        // No battle and a refused address. Nothing to close, and both reasons
        // are said rather than one of them chosen.
        //
        // This arm used to report the address and drop the other, from when the
        // other was only ever "the lobby said nothing". It is not: uberserver
        // turns a battle down from six places in `in_OPENBATTLE`, none of which
        // has anything to do with the address line ahead of it. A host whose
        // coturn sits on a LAN and whose game hash came out zero has two
        // separate faults and was told about both, so choosing between them
        // throws away the one that may be the reason there is no battle (issue
        // #2145).
        (Err(why), Some(reason)) => {
            let _ = host.agent.stop();
            CliResult::err(
                relay_host::NoBattle::NotRelayedNorOpened {
                    reason,
                    why: Box::new(why),
                }
                .to_string(),
            )
        }
        // A refusal, a lobby that went quiet, or the connection ending: three
        // ways of having advertised a battle that does not exist. Each of them
        // leaves a sidecar that would hold its allocation and then refuse the
        // host's next attempt, and none of them leaves a game to protect.
        (Err(why), None) => {
            let _ = host.agent.stop();
            CliResult::err(why.to_string())
        }
    }
}

/// The direct half of [`advertise`]: queue the lines and wait for the lobby to
/// say a battle exists, with nothing to stop if it does not.
///
/// uberserver turns a battle down from several places. Most answer with
/// `OPENBATTLEFAILED`, which is the reason that comes back. Hosting without TLS
/// is answered with a bare `SERVERMSG` and nothing else, so for that one the
/// only evidence is that no battle was announced. The silence is reported as
/// that, and the host is pointed at the lobby's own words rather than this code
/// reading a sentence it does not own.
///
/// A connection that is not a TASServer one has no slot that is ever answered,
/// so it keeps the old behaviour of queueing and returning.
async fn advertise_direct(
    registry: &Registry,
    server_key: &str,
    lines: Vec<String>,
    patience: Duration,
) -> CliResult {
    let answers = {
        let map = lock_or_recover(registry);
        map.get(server_key)
            .filter(|conn| conn.protocol == ConnProtocol::TasServer)
            .map(|conn| conn.opened.clone())
    };
    let Some(mut answers) = answers else {
        return enqueue_all(registry, server_key, lines);
    };
    // Marked seen before anything is queued, for the reason `advertise` gives.
    answers.borrow_and_update();

    let sent = enqueue_all(registry, server_key, lines);
    if !sent.success {
        return sent;
    }
    match relay_host::confirmed(&mut answers, patience).await {
        Ok(_) => sent,
        Err(why @ relay_host::NoBattle::Silent(_)) => CliResult::err(format!(
            "{why}. The lobby may have said why in a server message"
        )),
        Err(why) => CliResult::err(why.to_string()),
    }
}

/// The two places the lobby's verdict on a battle we are opening shows up: the
/// slot its answer arrives in, and the note saying it would not take the address
/// we said the battle lives at. `None` when there is no such connection.
///
/// Taken together in one lock rather than one at a time, so they cannot come
/// from different connections under the same key.
fn watched(
    registry: &Registry,
    server_key: &str,
) -> Option<(relay_host::OpenSlot, relay_host::RefusedRelayAddress)> {
    let registry = lock_or_recover(registry);
    let conn = registry.get(server_key)?;
    Some((conn.opened.clone(), conn.relay_refused.clone()))
}

/// Hold the relay a battle is being hosted through against its connection.
pub(crate) fn remember_relay(registry: &Registry, server_key: &str, host: relay_host::RelayHost) {
    if let Some(conn) = lock_or_recover(registry).get(server_key) {
        *lock_or_recover(&conn.relay) = Some(host);
    }
}

/// Forget whatever relay this connection was last hosting through, telling the
/// sidecar the battle is over on the way.
///
/// Both callers are a battle ending as far as the lobby is concerned: the host
/// leaving it, and the host opening another one over the top of it. The
/// connection ending is the third, in `conn.rs`, and all three go through
/// [`relay_host::release`].
///
/// What it deliberately does not do is stop the sidecar. Leaving a battle room
/// is not the end of a game, and a host who does it mid-match still has an
/// engine running with every other player connected through this relay.
/// [`relay_agent::RelayAgent::battle_over`] says what coilbox knows and leaves
/// the sidecar to decide, which is issue #2018 and the reason this is not a
/// `stop`.
///
/// Sent before the handle is dropped and not waited on. A write that fails is a
/// sidecar that has already gone, which is the outcome we wanted anyway.
pub(crate) fn forget_relay(registry: &Registry, server_key: &str) {
    let relay = lock_or_recover(registry)
        .get(server_key)
        .map(|conn| Arc::clone(&conn.relay));
    if let Some(relay) = relay {
        relay_host::release(&relay);
    }
}

/// How much the relay is carrying right now, for whichever connection is
/// hosting through one. `None` when nothing is.
///
/// No server key, and that is a fact about the sidecar rather than a shortcut.
/// One run file means one sidecar on this machine, and
/// [`relay_agent::RelayAgent::spawn`] refuses to start a second over a battle
/// that is already being relayed, so there is at most one relay to ask about
/// however many lobbies are connected. Making the caller name a connection
/// would mean the in-game pill had to know which lobby a game came from, which
/// it has no other reason to.
///
/// `None` also covers a relay whose sidecar has stopped saying anything. See
/// [`relay_agent::RelayAgent::carrying`], which is where that decision is made
/// and why.
fn relay_traffic(registry: &Registry) -> Option<u64> {
    lock_or_recover(registry).values().find_map(|conn| {
        lock_or_recover(&conn.relay)
            .as_ref()
            .and_then(|host| host.agent.carrying())
    })
}

/// Who the relay is carrying right now, on the same terms as [`relay_traffic`].
fn relay_peers(registry: &Registry) -> Option<relay_agent::Peers> {
    lock_or_recover(registry).values().find_map(|conn| {
        lock_or_recover(&conn.relay)
            .as_ref()
            .and_then(|host| host.agent.peers())
    })
}

/// Whether the relay this coilbox is hosting through is reached over TLS.
fn relay_over_tls(registry: &Registry) -> bool {
    lock_or_recover(registry).values().any(|conn| {
        lock_or_recover(&conn.relay)
            .as_ref()
            .is_some_and(|host| host.over_tls)
    })
}

/// What coilbox can say about the relay carrying the game that is running.
///
/// Two answers, because they go missing separately and the in-game pill uses
/// them for different things (issue #2094). That a relay is carrying the game
/// is what decides whether ending it here ends it for everybody else, so it is
/// what the X's warning hangs on. The rate is evidence that the relay is
/// working, and a rate coilbox cannot read is not a reason to stop warning.
#[derive(Debug, PartialEq, Eq)]
struct RelayBehindTheGame {
    /// A relay on this machine is up and this game's traffic goes through it.
    relaying: bool,
    /// What it last said it was carrying, or `None` if it has not said.
    bytes_per_second: Option<u64>,
    /// Who it said it was carrying, or `None` if it has not said. Only the
    /// relay this coilbox is hosting through says, because the record a
    /// leftover sidecar writes down carries the rate and nothing else.
    peers: Option<relay_agent::Peers>,
    /// Whether the sidecar reaches its relay server over TLS. False for a
    /// relay coilbox is reading off disk, whose record does not say.
    over_tls: bool,
}

/// The relay behind the running game: from the handle while coilbox holds one,
/// and from the sidecar's own run file once it does not.
///
/// The second half is the whole of issue #2094. A host who leaves their battle
/// room mid-game has the handle taken off them by [`forget_relay`], and that is
/// right: the lobby battle really is over and the sidecar has been told so. The
/// game is not over. The engine is still running, every other player is still
/// connected through this machine, and ending it here still ends it for all of
/// them, so the topbar has to carry on saying so. The run file the sidecar
/// holds a lock on is the only thing left that knows.
///
/// It asks the handle first rather than only reading the file, because the file
/// cannot tell a relay this coilbox is hosting through from one left over by a
/// previous session, and [`relay_left_running`] needs that difference to stay
/// out of the topbar of a host who is in their own battle.
///
/// `run_file` is `None` only when the data directory could not be resolved.
/// That leaves the handle's answer standing rather than turning a path problem
/// into "no relay", which would be a missing warning on a destructive button.
fn relay_behind_the_game(registry: &Registry, run_file: Option<&Path>) -> RelayBehindTheGame {
    if hosting_through_the_relay(registry) {
        return RelayBehindTheGame {
            relaying: true,
            bytes_per_second: relay_traffic(registry),
            peers: relay_peers(registry),
            over_tls: relay_over_tls(registry),
        };
    }
    // The outer `Option` is whether a sidecar is there, the inner one is
    // whether it has written down what it is carrying lately, and they are not
    // the same question.
    let left_running = run_file.and_then(|path| {
        relay_sidecar::already_relaying(path)
            .map(|pid| coilbox_relay_protocol::carrying_now(path, pid))
    });
    RelayBehindTheGame {
        relaying: left_running.is_some(),
        bytes_per_second: left_running.flatten(),
        peers: None,
        over_tls: false,
    }
}

/// `mp_relay_traffic`: whether a relay on this machine is carrying the game
/// that is running and how much it is carrying, so the in-game pill can show
/// that a relayed game is still working and can ask before its X ends that game
/// for everybody (issues #2024 and #2094).
///
/// Polled rather than pushed, once a second, by the one component that draws
/// it. An event would go through the lobby event channel and redraw everything
/// mirroring it, once a second, on a machine that is busy running a game.
///
/// `relaying` is false only when there is no relay on this machine at all.
/// `bytesPerSecond` is null when there is no figure to give, which includes a
/// relay that is up and has not been heard from lately. Zero is a different
/// answer and a real one, and means the relay is there and carrying nothing.
///
/// `letThrough` and `heardFrom` are who the relay is carrying, for the panel
/// behind the host's relay pill. Null on the same terms as the rate, and null
/// for a relay coilbox is reading off disk.
///
/// `overTls` is whether the relay is reached over TLS, so the panel can say it
/// may add delay (issue #1698).
#[tauri::command]
pub(crate) fn mp_relay_traffic<R: Runtime>(
    app: tauri::AppHandle<R>,
    registry: State<'_, Registry>,
) -> CliResult {
    let run_file = run_file_path(&app).ok();
    let relay = relay_behind_the_game(&registry, run_file.as_deref());
    CliResult::ok(json!({
        "relaying": relay.relaying,
        "bytesPerSecond": relay.bytes_per_second,
        "letThrough": relay.peers.map(|p| p.let_through),
        "heardFrom": relay.peers.map(|p| p.heard_from),
        "overTls": relay.over_tls,
    }))
}

/// Whether this coilbox is itself hosting a battle through the relay sidecar.
///
/// The one thing that tells a leftover from the sidecar this coilbox started
/// seconds ago. There is at most one sidecar on the machine, so a run file
/// naming a live process while a connection holds a relay is naming that relay,
/// and asking it to stop would end a battle the host is in the middle of
/// opening.
fn hosting_through_the_relay(registry: &Registry) -> bool {
    lock_or_recover(registry)
        .values()
        .any(|conn| lock_or_recover(&conn.relay).is_some())
}

/// What came of asking a leftover relay sidecar to stop.
///
/// Five answers because the host needs five different things said to them, and
/// two of them are opposites that look identical from out here until the
/// sidecar has answered.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum StopAnswer {
    /// There was no sidecar to ask. Either nothing was running or it has gone
    /// since the host was told about it, and either way they can host now.
    Gone,
    /// It is this coilbox's own relay, for a battle it is hosting. Not a
    /// leftover, and ending it would end that battle.
    Ours,
    /// It took the note and stopped. Nothing was ever played through it.
    Stopped,
    /// It took the note and kept running, which it does when a player has been
    /// heard through the relay. Stopping it would have cut off a game.
    Carrying,
    /// Nothing took the note, and coilbox cannot show that the process is not
    /// the sidecar.
    ///
    /// The residual case, and it is genuinely two. Either something is holding
    /// the run file open, which means the sidecar is there and has stopped
    /// reading notes, or the record is from a build that took no lock and there
    /// is nothing to read. Neither can be cleared from here and both need the
    /// same thing said about them (issue #2078).
    ///
    /// A record naming a process id the OS has handed on is no longer one of
    /// these. [`relay_sidecar::already_relaying`] does not report it as a relay
    /// at all, so it arrives here as [`StopAnswer::Gone`].
    NoAnswer,
}

impl StopAnswer {
    /// The word the frontend switches on.
    fn word(self) -> &'static str {
        match self {
            StopAnswer::Gone => "gone",
            StopAnswer::Ours => "ours",
            StopAnswer::Stopped => "stopped",
            StopAnswer::Carrying => "carrying",
            StopAnswer::NoAnswer => "noAnswer",
        }
    }
}

/// Ask the sidecar named in `run_file` to stop, and wait to see what it did.
///
/// The body of [`mp_ask_leftover_relay_to_stop`], with the app handle taken out
/// so the whole rule can be tested against real files.
///
/// ## Why this cannot end somebody's match
///
/// Three separate things, and any one of them would be enough on its own.
///
/// Nothing here ends a process. It writes a note and reads the answer, and the
/// sidecar decides, because the sidecar is the only thing that knows whether a
/// game is being played through the relay. Its rule is in `stopping.rs` in
/// `coilbox-relay-agent`: a relay a player has ever been heard through keeps
/// running.
///
/// A sidecar this coilbox is hosting through is not asked at all, because it is
/// not a leftover. That is `we_are_hosting`, and without it a host who opened a
/// relayed battle and then tried to open a second one could end the first.
///
/// And the sidecar ignores a note while its own coilbox is still there, so even
/// a note written by mistake reaches a process that will not act on it.
async fn ask_the_leftover_sidecar_to_stop(
    run_file: &Path,
    we_are_hosting: bool,
) -> Result<StopAnswer, String> {
    if we_are_hosting {
        return Ok(StopAnswer::Ours);
    }
    let Some(pid) = relay_sidecar::already_relaying(run_file) else {
        return Ok(StopAnswer::Gone);
    };
    relay_sidecar::leave_a_stop_note(run_file, pid)
        .map_err(|e| format!("could not leave a note for the relay agent: {e}"))?;

    let until = tokio::time::Instant::now() + relay_sidecar::NOTE_PATIENCE;
    while tokio::time::Instant::now() < until {
        tokio::time::sleep(coilbox_relay_protocol::NOTE_LOOKED_FOR_EVERY).await;
        // The run file going is the sidecar's own last act, so this is the
        // answer rather than an inference from one.
        if relay_sidecar::already_relaying(run_file).is_none() {
            return Ok(StopAnswer::Stopped);
        }
    }
    // Still running, so the difference is whether anything read the note. A
    // sidecar carrying a game takes it and stays. A process id that is not the
    // sidecar's leaves it where it is.
    Ok(if relay_sidecar::note_was_taken(run_file) {
        StopAnswer::Carrying
    } else {
        StopAnswer::NoAnswer
    })
}

/// `mp_leftover_relay_agent`: whether a relay sidecar from an earlier session is
/// still running on this machine (issue #2062).
///
/// Asked by the hosting form when a battle would not open, so the host who was
/// told "a relay agent is already running as process 12345" gets somewhere to go
/// rather than a number. Reading the run file rather than matching on the
/// refusal's wording, because the sentence is for a person and is not a
/// protocol.
///
/// `pid` is null when there is nothing running to talk about. `ours` says the
/// sidecar belongs to a battle this coilbox is hosting, which is a different
/// problem with a different answer: end that battle first.
#[tauri::command]
pub(crate) fn mp_leftover_relay_agent<R: Runtime>(
    app: tauri::AppHandle<R>,
    registry: State<'_, Registry>,
) -> CliResult {
    let run_file = match run_file_path(&app) {
        Ok(path) => path,
        Err(e) => return CliResult::err(e),
    };
    CliResult::ok(json!({
        "pid": relay_sidecar::already_relaying(&run_file),
        "ours": hosting_through_the_relay(&registry),
    }))
}

/// The sidecar relaying a battle this coilbox did not start, if there is one.
///
/// The one question a reopened coilbox can answer about a game it knows nothing
/// about (issue #2074). Somebody who closes coilbox mid-game and opens it again
/// is still carrying every other player's traffic on their machine, and until
/// this there was nothing on screen to say so.
///
/// `we_are_hosting` is what keeps a host's own battle out of it. There is one
/// sidecar per machine, so the relay this coilbox started and a relay left over
/// from a previous one are the same run file, and only the registry tells them
/// apart. Without the check, opening a relayed battle would put a second pill in
/// the topbar telling the host about their own game in the third person.
///
/// That check goes false the moment the host leaves their battle room, which is
/// the window [`relay_behind_the_game`] covers, so for that window both readers
/// answer yes about the same sidecar. Two pills do not appear, because the
/// caller here stops asking the first time it hears no and a coilbox that could
/// host through the relay had already heard one: a sidecar is refused while
/// another is relaying, so there was nothing to find when this coilbox opened.
///
/// The pid stays in Rust. It is what [`coilbox_relay_protocol::carrying_now`]
/// checks the figure against, and it has no other reader.
fn relay_left_running(run_file: &Path, we_are_hosting: bool) -> Option<u32> {
    if we_are_hosting {
        return None;
    }
    relay_sidecar::already_relaying(run_file)
}

/// `mp_relay_left_running`: whether a relay this coilbox did not start is
/// running on this machine, and what it says it is carrying (issue #2074).
///
/// ## What it can and cannot know
///
/// That a relay is running is proved rather than inferred: the sidecar holds a
/// shared lock on its run file for as long as it lives, so the record naming a
/// live process is the sidecar and not a process id the OS handed on
/// (issue #2078).
///
/// The rate is the sidecar's own measurement, read from the record it writes
/// beside that run file every second. `bytesPerSecond` is null whenever coilbox
/// cannot read a current one, which the caller draws as nothing at all rather
/// than as a figure.
///
/// What is not here is anything about the game. coilbox did not launch this
/// engine, has no handle on it and no record of it, so it cannot say a game is
/// running, cannot say which battle it is, and cannot end it. The relay ends on
/// its own when the game does, which is `stopping.rs` in `coilbox-relay-agent`.
#[tauri::command]
pub(crate) fn mp_relay_left_running<R: Runtime>(
    app: tauri::AppHandle<R>,
    registry: State<'_, Registry>,
) -> CliResult {
    let run_file = match run_file_path(&app) {
        Ok(path) => path,
        Err(e) => return CliResult::err(e),
    };
    let found = relay_left_running(&run_file, hosting_through_the_relay(&registry));
    CliResult::ok(json!({
        "relaying": found.is_some(),
        "bytesPerSecond": found
            .and_then(|pid| coilbox_relay_protocol::carrying_now(&run_file, pid)),
    }))
}

/// `mp_ask_leftover_relay_to_stop`: ask a leftover relay sidecar to stop, and
/// say what it did (issue #2062).
///
/// The way out of the dead end. A sidecar that outlived its coilbox cannot be
/// spoken to over the control channel, because that is a dead process's pipes,
/// so this leaves a note beside the run file and reads the answer.
///
/// It asks rather than ends, and [`ask_the_leftover_sidecar_to_stop`] carries
/// the three reasons that makes it safe to offer as a button. The short version
/// is that a running sidecar may be carrying a match, and the one process that
/// knows is the one that decides.
///
/// Takes up to [`relay_sidecar::NOTE_PATIENCE`], which is spent in full only
/// when the answer is that the sidecar kept going.
#[tauri::command]
pub(crate) async fn mp_ask_leftover_relay_to_stop<R: Runtime>(
    app: tauri::AppHandle<R>,
    registry: State<'_, Registry>,
) -> Result<CliResult, ()> {
    let run_file = match run_file_path(&app) {
        Ok(path) => path,
        Err(e) => return Ok(CliResult::err(e)),
    };
    let we_are_hosting = hosting_through_the_relay(&registry);
    Ok(
        match ask_the_leftover_sidecar_to_stop(&run_file, we_are_hosting).await {
            Ok(answer) => CliResult::ok(json!({ "outcome": answer.word() })),
            Err(e) => CliResult::err(e),
        },
    )
}

/// Tell the relay this connection's battle is hosted through which process the
/// engine is. Answers whether there was one to tell.
///
/// Named by connection rather than found by looking, which is the difference
/// between "the relay for the battle that was launched" and "a relay". Those
/// are the same thing today only because [`relay_agent::RelayAgent::spawn`]
/// refuses to start a second sidecar over a run file that already names a live
/// one, so a scan of the registry has at most one thing to find. That is a
/// check on a file made by a process that has not written it yet, in a plugin
/// two layers down, and the thing riding on it is which game's players get cut
/// off. So this asks the connection whose engine it is (issue #2099).
///
/// [`relay_traffic`] still takes no key, and that is not an inconsistency. It
/// answers "is there a relay on this machine", which the in-game pill asks
/// without knowing which lobby a game came from. This one names a process to a
/// specific sidecar and has a caller that always knows.
///
/// The agent is taken out of the registry before the write, so the lock is not
/// held across it. Nothing here waits for an answer and a write that fails is
/// not reported, both for the reason on
/// [`relay_agent::RelayAgent::watch_engine`]: a sidecar that cannot be reached
/// has already stopped, and one that never hears this stops on its traffic
/// backstop rather than leaking.
fn watch_engine(registry: &Registry, server_key: &str, pid: u32) -> bool {
    let agent = lock_or_recover(registry).get(server_key).and_then(|conn| {
        lock_or_recover(&conn.relay)
            .as_ref()
            .map(|host| Arc::clone(&host.agent))
    });
    match agent {
        Some(agent) => {
            let _ = agent.watch_engine(pid);
            true
        }
        None => false,
    }
}

/// `mp_watch_engine`: name the engine coilbox has just launched to the relay
/// sidecar, so it knows the game is over once that process has gone (issue
/// #2065).
///
/// Without this the sidecar has only its traffic backstop to go on, and a host
/// who finishes a relayed game and leaves the battle holds the relay server's
/// port and bandwidth for the four minutes of
/// `coilbox_relay_agent::stopping::IDLE_TIMEOUT`. With it the allocation goes
/// back about a second after the engine exits.
///
/// ## Why this takes a run id and not a pid
///
/// Because the sidecar stops relaying when the process it was told to watch
/// exits. A pid that is not the engine's, or one belonging to something that
/// ends early, cuts off a game other people are still playing, which is the
/// failure the whole sidecar exists to prevent. So the pid is never a number
/// somebody passes in. It is looked up here, at the moment of asking, in the
/// launcher plugin's registry of running engines
/// ([`tauri_plugin_coilbox_play::engine_pid`]), which only ever holds a child
/// nothing has waited on. A run that has finished has no pid to give and this
/// says so rather than sending the one it used to have.
///
/// A pid the OS later gives to something unrelated is the other way round and
/// is safe: the sidecar reads it as an engine that is still running, so it
/// falls back to the backstop it would have used anyway. `run_file.rs` in the
/// agent reasons about a recycled pid the same way.
///
/// ## Why it also takes a server key
///
/// Because "which engine" and "which relay" are two halves of one pairing and
/// both have to be about the same battle. The run id settles the engine. The
/// key settles the relay, so a launch on a connection that is hosting nothing
/// through a relay answers `watching: false` and writes no line, rather than
/// handing its pid to a sidecar carrying a different battle (issue #2099).
///
/// ## What calls it
///
/// Only a host whose battle went through the relay, on the launch of the engine
/// that is playing it. An ordinary game never reaches here at all, and one that
/// does with no relay to tell answers `watching: false` rather than failing.
#[tauri::command]
pub(crate) fn mp_watch_engine<R: Runtime>(
    app: tauri::AppHandle<R>,
    registry: State<'_, Registry>,
    server_key: String,
    run_id: String,
) -> CliResult {
    match tauri_plugin_coilbox_play::engine_pid(&app, &run_id) {
        Some(pid) => {
            CliResult::ok(json!({ "watching": watch_engine(&registry, &server_key, pid) }))
        }
        None => CliResult::err("no running game with that id"),
    }
}

/// How long quitting waits for the lobby to mint one last relay credential.
///
/// A budget for the quit rather than a deadline the lobby has to meet. Half a
/// second is more than twice the slowest lobby round trip anybody has measured
/// for this repo, 234 ms across 90 `LISTCOMPFLAGS` exchanges with three real
/// TASServer lobbies on 30 August 2026, recorded on
/// [`relay_host::MOVE_ANSWER_PATIENCE`]. It is also the half second
/// `tauri-plugin-coilbox-direct` already spends handing router ports back on
/// the way out, and the two never fire together: a host takes the relay route
/// precisely because their ports do not work.
///
/// Being mean costs the renewal, which leaves the sidecar holding what it holds
/// today. Being generous costs a slow quit, and an app that hangs on quit is the
/// worse bug.
const EXIT_RENEWAL_BUDGET: Duration = Duration::from_millis(500);

/// Top a relayed battle's credential up on the way out, so the sidecar carries a
/// whole lifetime into the part of the game coilbox will not see (issue #2105).
///
/// [`relay_host::renew_before_quitting`] is what it does and why it is all that
/// can be done. This is the wiring: the same shape as
/// `tauri-plugin-coilbox-direct`'s port release, because it has the same
/// problem. The work is async, `RunEvent::Exit` is not, and the runtime is still
/// turning while this thread waits, so the ask makes progress and the app quits
/// regardless once the budget is gone.
///
/// Nothing is spawned on a quit with no relayed battle, which is every quit but
/// a host's.
///
/// `quitting_hands_a_relayed_battle_one_last_credential` drives this through a
/// real `RunEvent::Exit`. The sentence above has no test of its own and issue
/// #2136 asked for one: a version that spawned regardless would find nothing to
/// renew and finish just as fast, so there is no difference between the two to
/// assert on.
pub(crate) fn renew_relays_on_exit<R: Runtime>(app: &AppHandle<R>) {
    let Some(registry) = app.try_state::<Registry>() else {
        return;
    };
    let registry = Registry::clone(&registry);
    if relay_host::relaying_on(&registry).is_empty() {
        return;
    }
    let (done, finished) = std::sync::mpsc::channel();
    tauri::async_runtime::spawn(async move {
        relay_host::renew_before_quitting(&registry, EXIT_RENEWAL_BUDGET).await;
        let _ = done.send(());
    });
    let _ = finished.recv_timeout(EXIT_RENEWAL_BUDGET);
}

#[cfg(test)]
pub(crate) mod tests;
