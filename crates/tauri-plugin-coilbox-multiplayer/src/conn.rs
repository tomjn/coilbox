//! The live connection task: framing, the login handshake, PING/PONG keepalive,
//! and streaming state deltas to the frontend.
//!
//! One `tokio` task owns the whole duplex: it reads server lines, drives the
//! `LoginMachine`, feeds each parsed message through the pure `reduce`r, and writes
//! outbound lines. Keeping IO in a single task means a graceful `Shutdown` (on
//! disconnect) writes `EXIT`, then drops the socket and every timer at once, with no
//! cross-task shutdown handshake to get wrong.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use coilbox_lobby_protocol::{
    command, parse_line, record_outgoing_private, redact_line, reduce_at, ChatKind, Delta,
    Direction, LobbyState, LoginConfig, LoginMachine, LoginPhase, RingHost, ServerMessage,
};
use coilbox_lobby_tls::AsyncReadWrite;
use coilbox_ui_error::UiError;
use futures_util::{SinkExt, StreamExt};
use serde::Serialize;
use tauri::ipc::Channel;
use tokio::sync::mpsc::{self, UnboundedSender};
use tokio::sync::watch;
use tokio_util::codec::{Framed, LinesCodec};

use crate::admin_command::AdminQueue;
use crate::dmlog::DmLog;
use crate::lock_or_recover;
use crate::relay_host::{OpenAnswer, OpenSlot};
use crate::turn::{TurnAnswer, TurnAsk, TurnSlot};
use coilbox_tachyon_client::tachyon_rpc::TachyonClient;

/// Unix-millis now, saturating to 0 on the (impossible) pre-epoch case.
pub(crate) fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// How often we send an unsolicited `PING`. The server drops idle clients, so this
/// is a keepalive, not latency measurement; a coarse interval is plenty.
const PING_INTERVAL: Duration = Duration::from_secs(30);

/// Why a connection ended when the server closed it before sending one line.
pub(crate) const SILENT_CLOSE: &str = "the server closed the connection before sending anything";

/// A queued outbound action for the connection task. `Line` is a raw wire line;
/// `SayPrivate` is recorded into DM state + persisted + emitted as a delta by the
/// task before the wire line is sent, keeping the task the single state writer;
/// `Shutdown` requests a graceful logout (write `EXIT`, flush, then exit);
/// `ConfirmAgreement` resumes a login parked awaiting the emailed verification
/// code by driving the login machine (`CONFIRMAGREEMENT`).
/// `Tachyon` is an action with no wire line at all, carried out by the Tachyon
/// task in [`crate::tachyon_conn`]. `Zerok` is an action turned into one of
/// Zero-K's own commands by [`crate::zerok_conn`], which owns the types it is
/// built from. `Admin` is a moderator or admin command that waits its turn
/// and its answer (see [`crate::admin_command`]).
pub enum Outbound {
    Line(String),
    Admin(crate::admin_command::AdminRequest),
    SayPrivate { peer: String, text: String },
    SayPrivateEx { peer: String, text: String },
    ConfirmAgreement { code: Option<String> },
    SubmitRecoveryCode { code: String },
    Tachyon(TachyonAction),
    Zerok(crate::zerok_conn::ZerokAction),
    Shutdown,
}

/// An action only a Tachyon connection can carry out, because it is a request
/// rather than a line and its answer has to reach the task that owns the state.
pub enum TachyonAction {
    /// Join the lobby the battle handle names. The task turns the handle back
    /// into the lobby's uuid, which is what `lobby/join` names.
    JoinLobby { battle: u32 },
    /// Leave the lobby we are in.
    LeaveLobby,
    /// Make a lobby of our own. The answer carries the whole lobby, so the task
    /// folds it exactly as it folds a join and we end up in the room we asked
    /// for. It is not hosting: nothing runs here until the server allocates an
    /// autohost and sends everyone its address.
    CreateLobby(coilbox_tachyon_client::tachyon_room::NewLobby),
    /// Something a battle room control asks of the lobby we are in. The task
    /// turns it into requests against the lobby it holds, because that is the
    /// only thing that can name an ally team, a bot or a member the way Tachyon
    /// does.
    Room(coilbox_tachyon_client::tachyon_room::RoomAction),
    /// Something the Friends section asks of the server. The task turns the
    /// username it names into the user id every friend command uses, and applies
    /// what the request did once the server has taken it.
    Friend(coilbox_tachyon_client::tachyon_friends::FriendAction),
    /// Something the Party section asks of the server. The task turns the name
    /// it shows a person under into the user id every party command uses, and
    /// applies what the request did once the server has taken it.
    Party(coilbox_tachyon_client::tachyon_parties::PartyAction),
    /// Something the matchmaking screen asks of the server. The task turns the
    /// queue id it names into the id and opaque version a search request needs,
    /// and applies what the request did once the server has taken it.
    Matchmaking(coilbox_tachyon_client::tachyon_matchmaking::MatchmakingAction),
    /// One chat message, to a person or to the lobby. The task records it once
    /// the server has taken it, so a message the server refused is never shown
    /// as sent.
    Say {
        conversation: coilbox_tachyon_client::tachyon_messaging::Conversation,
        text: String,
    },
}

/// The frontend event channel, wrapped so a webview reload can swap in a fresh
/// `Channel` (via `mp_reattach`) without disturbing the running connection task.
pub type EventSink = Arc<Mutex<Channel<LobbyEvent>>>;

/// The login phase of a connection, as the connection task keeps it.
///
/// A watch rather than a lock, because the phase is not only read: a caller about
/// to send something a logged-out client cannot send has to be able to wait for
/// it (see [`wait_until_ready`]). The sending half lives in the connection task,
/// so a channel that has closed is that task having ended, which is the other
/// answer a waiter needs.
pub type PhaseSlot = watch::Receiver<LoginPhase>;

/// Codes for the failures [`wait_until_ready`] reports (issue #4596). The
/// frontend's message table in `src/i18n/uiError.ts` has an entry for each.
pub const LOGIN_REFUSED: &str = "multiplayer.login.refused";
pub const LOGIN_ENDED: &str = "multiplayer.login.ended";
pub const LOGIN_TIMEOUT: &str = "multiplayer.login.timeout";

/// How long [`wait_until_ready`] waits before calling a login failed.
///
/// Generous, because a real server behind a slow link is not a failure, and
/// bounded so a room that never sends `LOGININFOEND` is not waited on forever.
pub const READY_TIMEOUT: Duration = Duration::from_secs(20);

/// How long a login may go without a line from the server before it is called
/// stalled, counted from the last line heard or from the phase last changing.
///
/// The same 20 seconds as [`READY_TIMEOUT`], so a room and a lobby login give up
/// at the same point. uberserver sends its `TASSERVER` greeting in
/// `connectionMade` and drops an unauthenticated socket after 60 seconds
/// (`setTimeout(60)` in `twistedserver.py`). Teiserver sends its welcome as soon
/// as the socket's process starts and drops one after 60 seconds too
/// (`@init_timeout` in `spring_tcp_server.ex`). A server that has said nothing
/// for a third of that is not going to. The Zero-K connection uses the same
/// limit: its server sends `Welcome` from `ClientConnection.OnConnected`, as the
/// socket is accepted.
pub const HANDSHAKE_SILENCE: Duration = READY_TIMEOUT;

/// Whether the server is the one the login is waiting on in `phase`. A phase
/// parked on the person (the agreement code, the recovery code) is not, and
/// neither is a connection that is logged in or finished.
pub(crate) fn server_owes_a_line(phase: LoginPhase) -> bool {
    matches!(
        phase,
        LoginPhase::AwaitGreeting
            | LoginPhase::TlsUpgrade
            | LoginPhase::AwaitCompFlags
            | LoginPhase::AwaitAccepted
            | LoginPhase::AwaitRegistration
            | LoginPhase::StreamingState
            | LoginPhase::AwaitRecoveryRequest
    )
}

/// Why a login was dropped for going quiet.
pub(crate) fn stalled_reason(heard_anything: bool, silence: Duration) -> String {
    if heard_anything {
        format!(
            "the server stopped answering the login for {}s",
            silence.as_secs()
        )
    } else {
        format!(
            "the server accepted the connection but sent no greeting within {}s",
            silence.as_secs()
        )
    }
}

/// Ask a connection whose login has not been answered yet to close, so Cancel
/// reaches it once the socket is up and `mp_cancel_connect` has no pending
/// handshake token left to fire. Returns whether there was one to close.
///
/// A connection that is ready is left alone: that is a login, and ending it is
/// `mp_disconnect`'s job.
pub(crate) fn cancel_unanswered_login(registry: &Registry, server_key: &str) -> bool {
    let held = lock_or_recover(registry);
    match held.get(server_key) {
        Some(conn) if *conn.phase.borrow() != LoginPhase::Ready => {
            let _ = conn.tx.send(Outbound::Shutdown);
            true
        }
        _ => false,
    }
}

/// Wait until the connection under `server_key` has finished logging in.
///
/// `mp_connect` answers as soon as the socket is up and the connection task is
/// spawned, which is not the same as being logged in. Anything sent in between is
/// sent by a client the server does not yet know, and a room refuses it (issue
/// #1590). So a caller that opens a battle the moment it connects waits here
/// first, rather than relying on a handshake over loopback being quicker than the
/// round trips that follow it.
pub async fn wait_until_ready(
    registry: &Registry,
    server_key: &str,
    timeout: Duration,
) -> Result<(), String> {
    let mut phase = match lock_or_recover(registry).get(server_key) {
        Some(conn) => conn.phase.clone(),
        None => return Err(format!("not connected: {server_key}")),
    };
    // Mapped to unit here rather than matched on, because what `wait_for` answers
    // with borrows the receiver the failure arm below reads.
    let waited = tokio::time::timeout(timeout, phase.wait_for(|p| *p == LoginPhase::Ready))
        .await
        .map(|reached| reached.map(|_| ()));
    match waited {
        Ok(Ok(())) => Ok(()),
        // The sending half is the connection task's, so a closed channel means
        // that task has ended: a refused login, a dropped socket, or a logout.
        Ok(Err(_)) => Err(if *phase.borrow() == LoginPhase::Denied {
            UiError::new(LOGIN_REFUSED, "the server refused the login").into()
        } else {
            UiError::new(
                LOGIN_ENDED,
                "the connection ended before the login finished",
            )
            .into()
        }),
        Err(_) => Err(UiError::new(
            LOGIN_TIMEOUT,
            format!("the login did not finish within {}s", timeout.as_secs()),
        )
        .param("seconds", timeout.as_secs())
        .into()),
    }
}

/// A slot for the Tachyon request client, shared because the connection task fills
/// it after registering and a command reads it later. Empty on a line-protocol
/// connection, and on a Tachyon one for the moment between registering and the
/// correlator starting.
pub type TachyonHandle = Arc<Mutex<Option<TachyonClient>>>;

/// A slot for the `BattleConfig` of the match a Tachyon server has told us to
/// play, shared because the connection task fills it from a `battle/start`
/// request and the command that builds a launch config reads it.
///
/// It outlives the request, so an engine that exited mid-match can be launched
/// again from the room, and it is emptied when the lobby it belongs to goes.
/// Always empty on a line-protocol connection, where the battle carries the
/// host's address itself.
pub type StartedBattle = Arc<Mutex<Option<serde_json::Value>>>;

/// A slot for the relay a battle on this connection is being hosted through,
/// filled by `mp_open_battle` once the allocation is open and read by whatever
/// needs to know that this host is relayed.
///
/// Empty on every connection that is not hosting a relayed battle, which today
/// is all of them, and emptied again at the start of each attempt so a host that
/// failed leaves nothing behind for the next reader to believe.
///
/// It is here rather than in [`coilbox_lobby_protocol::LobbyState`] because it
/// is not something the lobby said. The engine's own port and the control
/// channel are facts about this machine, and the state is a mirror of the
/// server.
pub type HostedRelay = Arc<Mutex<Option<crate::relay_host::RelayHost>>>;

/// Send one event to the current frontend channel, ignoring a detached/dead one.
pub(crate) fn emit(sink: &EventSink, ev: LobbyEvent) {
    let _ = lock_or_recover(sink).send(ev);
}

/// Put one wire line in the frontend's protocol console.
///
/// The only way a TASServer line is allowed to reach the frontend, because it is
/// the only place [`redact_line`] is applied to one. The console is what people
/// copy into a bug report, so a relay credential shown here is a relay
/// credential pasted into a public issue (issue #2019).
fn console(sink: &EventSink, direction: Direction, line: &str) {
    emit(
        sink,
        LobbyEvent::Console {
            direction: direction.as_str().to_string(),
            line: redact_line(line, direction).into_owned(),
        },
    );
}

/// The protocol a live connection speaks.
///
/// Coilbox talks to three kinds of server and only one of them reads a TASServer
/// line, so a command that builds one has to be able to tell them apart. An
/// empty [`TachyonHandle`] answered that on its own back when the two
/// possibilities were Tachyon and not-Tachyon. Zero-K is a second line protocol
/// and leaves the same slot empty, so which one it is gets recorded rather than
/// inferred.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ConnProtocol {
    /// TASServer, or one of the servers speaking it, including a room we host.
    TasServer,
    /// Teiserver's Tachyon, over a WebSocket.
    Tachyon,
    /// Zero-K, over its own line protocol.
    Zerok,
}

/// One live connection, held in the plugin registry so commands can push lines and
/// disconnect. `state` is the shared authoritative mirror the read task mutates and
/// `mp_snapshot` clones; `sink` is the swappable event channel and `phase` the last
/// login phase, both so a reload can re-adopt the connection via `mp_reattach`.
pub struct ServerConn {
    /// What this connection speaks, so a command can refuse rather than send
    /// syntax the server cannot read.
    pub protocol: ConnProtocol,
    pub tx: UnboundedSender<Outbound>,
    pub state: Arc<Mutex<LobbyState>>,
    pub sink: EventSink,
    /// The login phase, watched rather than locked so it can be waited on. See
    /// [`PhaseSlot`].
    pub phase: PhaseSlot,
    /// The Tachyon request client, on a connection that has one. Set by
    /// [`crate::tachyon_conn`] once the correlator is running, and left empty on a
    /// line-protocol connection, which is what tells the two apart from a command.
    pub tachyon: TachyonHandle,
    /// Where the match this connection is playing wants the engine pointed, as a
    /// `play` `BattleConfig`. Only ever filled on a Tachyon connection.
    pub started: StartedBattle,
    /// The agreement text sent by the server while parked on `AwaitAgreement`, so
    /// `mp_reattach` can replay it alongside the phase after a webview reload.
    pub agreement: Arc<Mutex<Option<String>>>,
    /// The lobby's last answer about a relay credential, watched rather than
    /// locked for the same reason [`PhaseSlot`] is: somebody about to host a
    /// relayed battle has to be able to wait for the next one. Stays at
    /// [`TurnAnswer::Unasked`] on a connection to a server without the command,
    /// which today is all of them.
    pub turn: TurnSlot,
    /// Held while this connection asks the lobby for a relay credential, so a
    /// second caller waits for the first answer instead of spending another of
    /// the account's rationed credentials.
    pub turn_ask: TurnAsk,
    /// The relay this connection's battle is being hosted through, if it is
    /// being hosted through one. See [`HostedRelay`].
    pub relay: HostedRelay,
    /// The lobby's last answer about a battle we asked it to open, watched for
    /// the same reason [`TurnSlot`] is: queueing `OPENBATTLE` is not opening a
    /// battle, and a relayed host has an allocation riding on which of the two
    /// happened. Stays at [`crate::relay_host::OpenAnswer::Unasked`] on a
    /// connection nobody hosts on.
    pub opened: OpenSlot,
    /// The lobby's refusal of the address this connection last said its relayed
    /// battle lives at, if it refused one. Kept apart from [`Self::opened`]
    /// rather than folded into it because the two lines arrive together and a
    /// `watch` would keep only the second. See
    /// [`crate::relay_host::RefusedRelayAddress`].
    pub relay_refused: crate::relay_host::RefusedRelayAddress,
    /// Who this connection's battle has rung and when, shared between the
    /// loop, which answers `!ring` typed in the battle, and `mp_ring`, which is
    /// the founder ringing by hand. One memory, so the delay between rings of
    /// a player holds whichever way they were rung.
    pub ring: Arc<Mutex<RingHost>>,
}

impl ServerConn {
    /// A connection with every optional slot empty. Each protocol sets the ones
    /// its own task fills, and the rest stay empty for the life of the
    /// connection: only a TASServer lobby has an agreement, a relay credential
    /// or a battle this machine hosts.
    pub(crate) fn new(
        protocol: ConnProtocol,
        tx: UnboundedSender<Outbound>,
        state: Arc<Mutex<LobbyState>>,
        sink: EventSink,
        phase: PhaseSlot,
    ) -> Self {
        Self {
            protocol,
            tx,
            state,
            sink,
            phase,
            tachyon: TachyonHandle::default(),
            started: StartedBattle::default(),
            agreement: Arc::default(),
            turn: watch::channel(TurnAnswer::Unasked).1,
            turn_ask: TurnAsk::default(),
            relay: HostedRelay::default(),
            opened: watch::channel(OpenAnswer::Unasked).1,
            relay_refused: crate::relay_host::RefusedRelayAddress::default(),
            ring: Arc::default(),
        }
    }
}

/// The registry of live connections, keyed by a frontend-supplied `serverKey`
/// (e.g. `"user@host:port"`).
pub type Registry = Arc<Mutex<HashMap<String, ServerConn>>>;

/// An event streamed to the frontend over the connect `Channel`. `Console` carries
/// raw wire lines (both directions) for a debug view; the frontend refreshes its
/// state mirror from `Delta`/`Phase` and pulls a full snapshot when it needs one.
#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum LobbyEvent {
    Connected,
    Phase {
        phase: LoginPhase,
        /// The server's agreement text when `phase` is `AwaitAgreement`, else null,
        /// so the confirmation dialog can show what the user is accepting.
        agreement: Option<String>,
    },
    Delta {
        delta: Delta,
    },
    Console {
        direction: String,
        line: String,
    },
    /// A Tachyon server has told us where the match is and we have said we will
    /// be there, so the room launches the engine. The config itself is fetched
    /// with `mp_build_battle_config` rather than carried here, so a room that
    /// launches again after our engine exits reads the same one.
    BattleStarting,
    /// A Zero-K server says the player is still in a running match they left,
    /// and offers the way back (`RejoinOption`). Nothing launches until the
    /// player accepts and the frontend sends `RequestConnectSpring`.
    #[serde(rename_all = "camelCase")]
    RejoinOffered {
        battle_id: i32,
    },
    Disconnected {
        reason: Option<String>,
    },
}

/// Spawn the connection task for an already-connected (and, if requested, already
/// TLS-upgraded) `stream`, registering its [`ServerConn`] so other commands can act
/// on it. Returns once the task is spawned and registered; the task itself runs
/// until the socket closes or a `Shutdown` from `mp_disconnect` ends it.
pub fn spawn_connection(
    registry: Registry,
    server_key: String,
    stream: Box<dyn AsyncReadWrite>,
    login_cfg: LoginConfig,
    on_event: Channel<LobbyEvent>,
    dm_log: DmLog,
    chan_log: DmLog,
) {
    spawn_connection_within(
        registry,
        server_key,
        stream,
        login_cfg,
        on_event,
        dm_log,
        chan_log,
        HANDSHAKE_SILENCE,
    );
}

/// [`spawn_connection`] with the silence a login may go through chosen by the
/// caller, so a test does not have to wait out [`HANDSHAKE_SILENCE`].
#[allow(clippy::too_many_arguments)]
fn spawn_connection_within(
    registry: Registry,
    server_key: String,
    stream: Box<dyn AsyncReadWrite>,
    login_cfg: LoginConfig,
    on_event: Channel<LobbyEvent>,
    dm_log: DmLog,
    chan_log: DmLog,
    silence_limit: Duration,
) {
    let (tx, rx) = mpsc::unbounded_channel::<Outbound>();
    let mut initial = LobbyState::new();
    initial.dms = dm_log.load();
    let state = Arc::new(Mutex::new(initial));
    let sink: EventSink = Arc::new(Mutex::new(on_event));
    // Filled only by a host that takes the relay route, which is decided when
    // they press Host and not when they connect. Shared with the task because
    // the task is where a joiner's address arrives and the relay is what has to
    // be told about it.
    let relay = HostedRelay::default();
    // The sending half goes to the task and nowhere else, so it is dropped when
    // the connection ends and everything waiting on the phase is woken.
    let (phase_tx, phase) = watch::channel(LoginPhase::AwaitGreeting);
    let agreement = Arc::new(Mutex::new(None));
    // Same arrangement as the phase: the task holds the only sender, so a
    // connection that ends wakes anybody waiting on a relay credential rather
    // than leaving them to wait out their own deadline.
    let (turn_tx, turn) = watch::channel(TurnAnswer::Unasked);
    // And the same again for the battle we asked the lobby to open, which is
    // the other thing somebody hosting through the relay is waiting on. A
    // connection that ends while they wait is a battle that did not open, and
    // they have an allocation to take down over it.
    let (opened_tx, opened) = watch::channel(OpenAnswer::Unasked);
    // And the refusal that says the battle those two are about is not going
    // through the relay after all. A note rather than a third slot, because it
    // arrives in the same read as the answer above and a slot would lose it.
    let relay_refused = crate::relay_host::RefusedRelayAddress::default();
    let ring = Arc::new(Mutex::new(RingHost::default()));

    let task = run_loop(
        stream,
        login_cfg,
        ConnContext {
            registry: registry.clone(),
            server_key: server_key.clone(),
            sink: sink.clone(),
            rx,
            state: state.clone(),
            phase_slot: phase_tx,
            agreement_slot: agreement.clone(),
            turn_slot: turn_tx,
            opened_slot: opened_tx,
            relay_refused: relay_refused.clone(),
            relay: relay.clone(),
            ring: ring.clone(),
            dm_log,
            chan_log,
            silence_limit,
        },
    );

    // Registered before the task starts. A server can close the socket at once,
    // and a task that ended first would leave an entry nothing takes out.
    lock_or_recover(&registry).insert(
        server_key,
        // The Tachyon client and the started battle stay empty. A Tachyon-only
        // command reads the first to refuse this connection, and the battle we
        // join carries the host's address itself.
        ServerConn {
            agreement,
            turn,
            relay,
            opened,
            relay_refused,
            ring,
            ..ServerConn::new(ConnProtocol::TasServer, tx, state, sink, phase)
        },
    );
    tokio::spawn(task);
}

/// Take a connection that has ended out of the registry, and let go of the
/// relay it was hosting through.
///
/// Only its own entry. One registered under the same key since is somebody
/// else's, and removing it would log that one out too. `relay` is how the entry is
/// recognised, because the connection and its entry share that slot and nothing
/// else has it. That holds on Tachyon and Zero-K too, where the slot is always
/// empty.
///
/// The lobby closes a battle with the connection it was opened on, so the relay
/// behind it is carrying a battle nobody can join any more. It is told what
/// leaving the battle tells it, which is not a stop: a game already running
/// through it carries on.
pub(crate) fn unregister(registry: &Registry, server_key: &str, relay: &HostedRelay) {
    {
        let mut held = lock_or_recover(registry);
        let ours = held
            .get(server_key)
            .is_some_and(|conn| Arc::ptr_eq(&conn.relay, relay));
        if ours {
            held.remove(server_key);
        }
    }
    crate::relay_host::release(relay);
}

/// Everything [`run_loop`] needs beyond the socket and the login config: the
/// registry it registers into, the channels it drives, and the per-connection
/// state slots the rest of the plugin shares with it.
struct ConnContext {
    registry: Registry,
    server_key: String,
    sink: EventSink,
    rx: mpsc::UnboundedReceiver<Outbound>,
    state: Arc<Mutex<LobbyState>>,
    phase_slot: watch::Sender<LoginPhase>,
    agreement_slot: Arc<Mutex<Option<String>>>,
    turn_slot: watch::Sender<TurnAnswer>,
    opened_slot: watch::Sender<OpenAnswer>,
    relay_refused: crate::relay_host::RefusedRelayAddress,
    relay: HostedRelay,
    ring: Arc<Mutex<RingHost>>,
    dm_log: DmLog,
    chan_log: DmLog,
    /// How long the login may go without a line before it is dropped.
    silence_limit: Duration,
}

/// The connection event loop. Interleaves inbound lines, queued outbound lines
/// (from commands), and the keepalive timer over one socket; on exit it reports the
/// reason and evicts itself from the registry.
async fn run_loop(stream: Box<dyn AsyncReadWrite>, login_cfg: LoginConfig, ctx: ConnContext) {
    let ConnContext {
        registry,
        server_key,
        sink,
        mut rx,
        state,
        phase_slot,
        agreement_slot,
        turn_slot,
        opened_slot,
        relay_refused,
        relay,
        ring,
        dm_log,
        chan_log,
        silence_limit,
    } = ctx;

    emit(&sink, LobbyEvent::Connected);

    let mut framed = Framed::new(stream, LinesCodec::new());
    let mut login = LoginMachine::new(login_cfg);
    let mut ping = tokio::time::interval(PING_INTERVAL);
    // The first tick fires immediately; skip it so we don't PING before the
    // greeting/login has even started.
    ping.tick().await;

    // The last plain announcement the server sent, so a clean close with no
    // protocol-level reason (an EOF, not a read error) can still say why. A
    // room names its own closing (or a kick) with a `SERVERMSG` right before
    // it drops the socket, and today that line lands as a toast disconnected
    // from the drop that follows it (issue #2733). Cleared on every other
    // kind of line, so a stale announcement from earlier in the session is
    // never mistaken for why a later, unrelated drop happened.
    let mut last_server_msg: Option<String> = None;
    // Whether the server has sent a single line. A close before the greeting is
    // a server that accepted the socket and then would not talk, which BAR's
    // 8201 port did after its TLS handshake, and with no line there is no other
    // way for the drop to say so.
    let mut heard_anything = false;
    // When the server last spoke or the login last changed phase, which is where
    // its silence is counted from. See [`HANDSHAKE_SILENCE`].
    let mut quiet_since = tokio::time::Instant::now();
    let mut quiet_in = login.phase();

    // Moderator and admin commands, one on the wire at a time.
    let mut admin = AdminQueue::default();

    let reason: Option<String> = 'conn: loop {
        // Each iteration collects the lines to write, then flushes them at the end,
        // so the single owned sink is only ever borrowed in one place.
        let mut outbound: Vec<String> = Vec::new();
        let mut shutdown = false;
        let admin_deadline = admin.deadline();
        if login.phase() != quiet_in {
            quiet_in = login.phase();
            quiet_since = tokio::time::Instant::now();
        }
        let stalled_at = server_owes_a_line(quiet_in).then(|| quiet_since + silence_limit);

        tokio::select! {
            item = framed.next() => match item {
                Some(Ok(line)) => {
                    heard_anything = true;
                    quiet_since = tokio::time::Instant::now();
                    console(&sink, Direction::In, &line);
                    let msg = parse_line(&line);
                    last_server_msg = match &msg {
                        ServerMessage::ServerMsg { text } => Some(text.clone()),
                        _ => None,
                    };

                    let before = login.phase();
                    outbound.extend(login.on_message(&msg));
                    if login.phase() != before {
                        let agreement = (login.phase() == LoginPhase::AwaitAgreement)
                            .then(|| login.agreement_text());
                        let _ = phase_slot.send(login.phase());
                        *lock_or_recover(&agreement_slot) = agreement.clone();
                        emit(
                            &sink,
                            LobbyEvent::Phase {
                                phase: login.phase(),
                                agreement,
                            },
                        );
                        if login.phase() == LoginPhase::RecoveryRedirected {
                            if let Some(url) = login.recovery_url() {
                                emit(
                                    &sink,
                                    LobbyEvent::Delta {
                                        delta: Delta::RecoveryUrl {
                                            url: url.to_string(),
                                        },
                                    },
                                );
                            }
                        }
                    }

                    // A rejected login (e.g. wrong password) leaves the socket open
                    // but useless — we tear it down (below) so the frontend returns to
                    // the connect screen and the registry slot frees for a retry.
                    // Capture the server's reason before `msg` is moved into `reduce`,
                    // but defer the teardown until AFTER the reducer runs so its
                    // LoginDenied/RegistrationDenied delta reaches the login/
                    // registration form ahead of the Disconnected event — otherwise
                    // breaking here would skip `reduce` and the delta would never emit.
                    let denied_reason = (login.phase() == LoginPhase::Denied).then(|| match &msg {
                        ServerMessage::Denied { reason } => reason.clone(),
                        ServerMessage::RegistrationDenied { reason } => reason.clone(),
                        _ => "login denied".to_string(),
                    });

                    // The server's PING must be answered promptly or it drops us.
                    if let ServerMessage::Ping { token } = &msg {
                        outbound.push(command::pong(token.as_deref()));
                    }

                    // On joining/opening a battle the server prompts us for our
                    // battle status; reply with our current (or default) status so we
                    // register as a participant. The frontend refines it afterwards.
                    if matches!(&msg, ServerMessage::RequestBattleStatus) {
                        let (bs, color) = lock_or_recover(&state).my_battle_status_or_default();
                        outbound.push(command::my_battle_status(bs, color));
                    }

                    // As a host, the server relays every client's join through us as
                    // JOINBATTLEREQUEST (carrying their IP for NAT hole punching); auto-
                    // accept so joins complete. Only hosts receive this, so it's safe to
                    // answer unconditionally.
                    if let ServerMessage::JoinBattleRequest { username, .. } = &msg {
                        outbound.push(command::join_battle_accept(username));
                    }

                    // As the host of a relayed battle, the lobby names each
                    // joiner's public address just before announcing their join.
                    // The relay drops traffic from an address it holds no
                    // permission for, and says so to nobody, so this has to be
                    // acted on before that player's engine sends anything.
                    //
                    // Handled here rather than off a delta because here is the
                    // earliest point: the reducer has nothing to record about it
                    // and the deltas from this line are read after it. The wait
                    // for the relay's answer happens on a thread of its own, so
                    // this loop carries on reading the connection either way.
                    if let ServerMessage::ClientIp { username, ip } = &msg {
                        let named = username.clone();
                        let sink = sink.clone();
                        crate::relay_host::let_joiner_through(
                            &relay,
                            *ip,
                            crate::relay_host::ALLOW_JOINER_PATIENCE,
                            move |why| {
                                let delta = match why.stopped_because() {
                                    Some(reason) => Delta::JoinerMetStoppedRelay {
                                        username: named,
                                        reason,
                                    },
                                    None => Delta::JoinerNotLetThrough {
                                        username: named,
                                        reason: why.to_string(),
                                    },
                                };
                                emit(&sink, LobbyEvent::Delta { delta });
                            },
                        );
                    }

                    // A battle this client founded has no autohost in it, so
                    // `!ring` typed there is ours to answer. Read off the line
                    // rather than in the frontend, so it is answered whichever
                    // page the host has open.
                    if let ServerMessage::SaidBattle { username, message } = &msg {
                        let answer = {
                            let state = lock_or_recover(&state);
                            lock_or_recover(&ring).hear(&state, username, message, now_ms())
                        };
                        outbound.extend(answer.send);
                        if let Some(from) = answer.ring_me {
                            emit(
                                &sink,
                                LobbyEvent::Delta {
                                    delta: Delta::Ring { from },
                                },
                            );
                        }
                    }

                    // We just joined a channel and it starts empty: ask for its stored
                    // backlog so the conversation has some history behind it. Safe to
                    // ask unconditionally — a channel that stores no history (the
                    // default) replies with nothing rather than an error — except for
                    // battle channels, which are never registered and so never have any.
                    //
                    // Cursor 0 asks for the channel's whole retained window. How much
                    // that is, is the server's call: some cap the read, some don't.
                    if let ServerMessage::Join { channel } = &msg {
                        if !channel.starts_with("__battle__") {
                            outbound.push(command::get_channel_messages(channel, 0));
                        }
                    }

                    // ChanServ's reply to a ChanServ admin command is a private
                    // message. Offered to the command before the reducer, which
                    // would otherwise store and log it as chat.
                    let claimed = match &msg {
                        ServerMessage::SaidPrivate { username, message } => {
                            let heard = admin.hear_private(
                                username,
                                message,
                                tokio::time::Instant::now(),
                            );
                            outbound.extend(heard.send);
                            heard.claimed
                        }
                        _ => false,
                    };

                    // Taken from the line itself, because the delta for it says
                    // only who joined.
                    let joined = match &msg {
                        ServerMessage::JoinedBattle {
                            id,
                            username,
                            script_password: Some(password),
                        } => Some((*id, username.clone(), password.clone())),
                        _ => None,
                    };

                    let now = now_ms();
                    let deltas = if claimed {
                        Vec::new()
                    } else {
                        reduce_at(&mut lock_or_recover(&state), msg, now)
                    };
                    if let Some((id, name, password)) = joined {
                        crate::rejoin::joined(&server_key, &state, id, &name, &password);
                    }
                    for delta in deltas {
                        if let Delta::PrivateMessage { from } = &delta {
                            let last = lock_or_recover(&state)
                                .dms
                                .get(from)
                                .and_then(|t| t.last())
                                .cloned();
                            if let Some(m) = last {
                                dm_log.append(from, &m);
                            }
                        }
                        // Named-channel chat: log to the channel store (the server
                        // echoes our own SAID too, so this covers both directions).
                        // A `None` channel is transient battle chat — not logged.
                        if let Delta::ChatMessage {
                            channel: Some(ch),
                            index,
                        } = &delta
                        {
                            let m = lock_or_recover(&state)
                                .channels
                                .get(ch)
                                .and_then(|c| c.messages.get(*index))
                                .cloned();
                            // An id means the server replayed this from its own history,
                            // so it is already in the log from when it was live. Writing
                            // it again would grow a fresh duplicate copy of the backlog
                            // on every connect.
                            if let Some(m) = m.filter(|m| m.id.is_none()) {
                                chan_log.append(ch, &m);
                            }
                        }
                        // Somebody may be waiting on this line to open a relayed
                        // battle, so wake them with what it said.
                        if let Some(answer) = crate::turn::answer_in(&delta, &state) {
                            let _ = turn_slot.send(answer);
                        }
                        // And somebody may be waiting on it to find out whether
                        // the battle they advertised exists. On the relay route
                        // that is the difference between a sidecar carrying a
                        // battle and one holding an allocation for nothing.
                        if let Some(answer) = crate::relay_host::open_answer_in(&delta, &state) {
                            let _ = opened_slot.send(answer);
                        }
                        // The lobby would not advertise our battle at the
                        // relay's address. Written down rather than sent,
                        // because the answer above is usually in the same read
                        // and a slot holds only the last thing put in it. The
                        // delta below goes out either way, so a host who has
                        // stopped waiting is still told.
                        if let Delta::RelayedHostRefused { reason } = &delta {
                            crate::relay_host::note_refused_address(&relay_refused, reason);
                        }
                        // Or it would not run the line at all and says so in its
                        // own words, which is the same battle at the same
                        // unreachable address and so goes in the same place
                        // (issue #2141). Without this the `OPENBATTLE` behind it
                        // is acknowledged, nothing contradicts it, and the host
                        // is told their battle is relayed when it is not.
                        if let Some(reason) = crate::relay_host::advertise_rejected_in(&delta) {
                            crate::relay_host::note_refused_address(&relay_refused, reason);
                        }
                        // And the lobby has said something about a battle of
                        // ours moving, which is the only proof there is that it
                        // read the `MOVERELAYEDHOST` behind it. Whichever way it
                        // answered, it answered, so the wait that would have
                        // called the battle unreachable stands down (issue
                        // #2102).
                        if crate::relay_host::move_answer_in(&delta, &state) {
                            crate::relay_host::move_answered(&relay);
                        }
                        // Or the lobby has neither of those two answers in it,
                        // and says so by naming the command in a `SERVERMSG`
                        // (issue #2103). Same unreachable battle, same warning,
                        // told while the rebuild is still fresh rather than
                        // twenty seconds later. Only heard while a move is
                        // outstanding, which is what makes reading a server's
                        // own words safe here.
                        if crate::relay_host::move_rejected_in(&delta)
                            && crate::relay_host::move_failed(&relay)
                        {
                            emit(
                                &sink,
                                LobbyEvent::Delta {
                                    delta: Delta::RelayedHostMoveUnanswered,
                                },
                            );
                        }
                        // A line that answers the admin command on the wire
                        // goes to that command and not to the frontend.
                        let heard = admin.hear(&delta, tokio::time::Instant::now());
                        outbound.extend(heard.send);
                        if !heard.claimed {
                            emit(&sink, LobbyEvent::Delta { delta });
                        }
                    }

                    // Now that the denial delta has been emitted, tear the
                    // connection down (the socket is open but useless).
                    if let Some(reason) = denied_reason {
                        break 'conn Some(reason);
                    }
                }
                Some(Err(e)) => break 'conn Some(e.to_string()),
                // A clean EOF carries no reason of its own, but the last thing
                // the server said may be one: a room's `stop` (and a future
                // kick) says why in a `SERVERMSG` right before it closes.
                None if !heard_anything => break 'conn Some(SILENT_CLOSE.to_string()),
                None => break 'conn last_server_msg.clone(),
            },
            Some(out) = rx.recv() => match out {
                Outbound::Line(line) => outbound.push(line),
                Outbound::Admin(request) => {
                    outbound.extend(admin.push(request, tokio::time::Instant::now()));
                }
                Outbound::ConfirmAgreement { code } => {
                    let before = login.phase();
                    outbound.extend(login.submit_agreement_code(code.as_deref()));
                    if login.phase() != before {
                        let agreement = (login.phase() == LoginPhase::AwaitAgreement)
                            .then(|| login.agreement_text());
                        let _ = phase_slot.send(login.phase());
                        *lock_or_recover(&agreement_slot) = agreement.clone();
                        emit(
                            &sink,
                            LobbyEvent::Phase {
                                phase: login.phase(),
                                agreement,
                            },
                        );
                    }
                }
                // `submit_recovery_code` deliberately leaves the phase alone, so a
                // refused code can be retried with the attempts the server has left.
                // The phase changes when the server answers, on the read side above.
                Outbound::SubmitRecoveryCode { code } => {
                    outbound.extend(login.submit_recovery_code(&code));
                }
                // Only queued for a connection whose protocol it belongs to, so
                // a TASServer one never sees either.
                Outbound::Tachyon(_) | Outbound::Zerok(_) => {}
                Outbound::Shutdown => {
                    outbound.push(command::exit(None));
                    shutdown = true;
                }
                Outbound::SayPrivate { peer, text } => {
                    let now = now_ms();
                    let deltas = record_outgoing_private(
                        &mut lock_or_recover(&state),
                        &peer,
                        &text,
                        ChatKind::Private,
                        now,
                    );
                    let last = lock_or_recover(&state)
                        .dms
                        .get(&peer)
                        .and_then(|t| t.last())
                        .cloned();
                    if let Some(m) = last {
                        dm_log.append(&peer, &m);
                    }
                    for delta in deltas {
                        emit(&sink, LobbyEvent::Delta { delta });
                    }
                    outbound.push(command::say_private(&peer, &text));
                }
                Outbound::SayPrivateEx { peer, text } => {
                    // A private `/me` action. Mirrors SayPrivate but records the local
                    // copy as an emote and sends the SAYPRIVATEEX verb.
                    let now = now_ms();
                    let deltas = record_outgoing_private(
                        &mut lock_or_recover(&state),
                        &peer,
                        &text,
                        ChatKind::SaidEx,
                        now,
                    );
                    let last = lock_or_recover(&state)
                        .dms
                        .get(&peer)
                        .and_then(|t| t.last())
                        .cloned();
                    if let Some(m) = last {
                        dm_log.append(&peer, &m);
                    }
                    for delta in deltas {
                        emit(&sink, LobbyEvent::Delta { delta });
                    }
                    outbound.push(command::say_private_ex(&peer, &text));
                }
            },
            _ = ping.tick() => outbound.push(command::ping(None)),
            // A server that accepted the socket and went quiet in the middle of
            // the login. Nothing else here ends that: the socket is open, so
            // there is no read error and no close to report.
            _ = tokio::time::sleep_until(stalled_at.unwrap_or_else(tokio::time::Instant::now)),
                if stalled_at.is_some() =>
            {
                break 'conn Some(stalled_reason(heard_anything, silence_limit));
            }
            // The precondition keeps this branch off while nothing is on the
            // wire. The sleep is still built, so it needs some instant.
            _ = tokio::time::sleep_until(admin_deadline.unwrap_or_else(tokio::time::Instant::now)),
                if admin_deadline.is_some() =>
            {
                outbound.extend(admin.expire(tokio::time::Instant::now()));
            }
        }

        for line in outbound {
            console(&sink, Direction::Out, &line);
            // A write failure means the socket is gone; report it and stop.
            if let Err(e) = framed.send(line).await {
                break 'conn Some(e.to_string());
            }
        }

        // A `Shutdown` request wrote its `EXIT` above; now exit cleanly.
        if shutdown {
            break 'conn None;
        }
    };

    emit(&sink, LobbyEvent::Disconnected { reason });
    unregister(&registry, &server_key, &relay);
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use coilbox_lobby_protocol::server::{line, parse_client_line, ClientCommand};
    use coilbox_lobby_protocol::{password_hash, LoginMode};

    /// How long a test waits for the handshake to finish.
    const PATIENCE: Duration = Duration::from_secs(5);

    /// Fails if the connection `spawn` starts does anything before it is in the
    /// registry. A connection that ends before it is registered leaves an entry
    /// nothing takes out, and every later login is told it is already connected.
    ///
    /// The registry is locked while `spawn` runs on another thread, so the
    /// insert cannot happen. The first thing every connection task does is send
    /// the frontend an event, so an event now is a task that did not wait.
    pub(crate) fn assert_registered_before_it_runs<S: Send + 'static>(
        open: impl std::future::Future<Output = S>,
        spawn: impl FnOnce(Registry, String, S, Channel<LobbyEvent>) + Send + 'static,
    ) {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .expect("a runtime");
        let stream = runtime.block_on(open);
        let registry = Registry::default();
        let (event, events) = std::sync::mpsc::channel();
        let on_event = Channel::new(move |_| {
            let _ = event.send(());
            Ok(())
        });

        let held = lock_or_recover(&registry);
        let spawner = std::thread::spawn({
            let registry = registry.clone();
            let handle = runtime.handle().clone();
            move || {
                let _inside = handle.enter();
                spawn(registry, "alice@bar".to_string(), stream, on_event);
            }
        });
        runtime.block_on(async { tokio::time::sleep(Duration::from_millis(200)).await });
        let ran_early = events.try_recv().is_ok();
        drop(held);
        spawner.join().expect("the connection was spawned");

        assert!(!ran_early, "the connection ran before it was registered");
        assert!(lock_or_recover(&registry).contains_key("alice@bar"));
    }

    #[test]
    fn a_connection_is_registered_before_it_runs() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind");
        let addr = listener.local_addr().expect("addr");
        assert_registered_before_it_runs(
            async move { tokio::net::TcpStream::connect(addr).await.expect("connect") },
            |registry, key, stream, events| {
                let logs = crate::dmlog::ScratchLogs::new();
                spawn_connection(
                    registry,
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
                    events,
                    logs.dms(&key),
                    logs.channels(&key),
                );
            },
        );
    }

    /// A lobby that greets, answers `LISTCOMPFLAGS`, and finishes whichever
    /// of `LOGIN` or `REGISTER` the client sends: `ACCEPTED` then
    /// `LOGININFOEND` for a login, `REGISTRATIONACCEPTED` for a
    /// registration. Driving the handshake this way, rather than pushing a
    /// hand-built `Outbound::Line` at the task, is what makes the test below
    /// prove something about the `LOGIN`/`REGISTER` lines `LoginMachine`
    /// itself builds, and not about a line the test invented.
    async fn lobby_finishing_login_or_registration() -> std::net::SocketAddr {
        lobby_advertising(&["u", "sp"], Arc::default()).await
    }

    /// The same lobby, saying what it likes about its own compatibility flags
    /// and keeping the flags the client's `LOGIN` came back with. Which is the
    /// pair issue #2021 turns on: what the server offered, and what we claimed.
    async fn lobby_advertising(
        compflags: &[&str],
        login_flags: Arc<Mutex<Vec<String>>>,
    ) -> std::net::SocketAddr {
        let compflags = line::comp_flags(compflags);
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
                    ClientCommand::ListCompFlags => compflags.clone(),
                    ClientCommand::Login {
                        username, flags, ..
                    } => {
                        *lock_or_recover(&login_flags) = flags;
                        if framed.send(line::accepted(&username)).await.is_err() {
                            return;
                        }
                        line::login_info_end()
                    }
                    ClientCommand::Register { .. } => "REGISTRATIONACCEPTED".to_string(),
                    _ => continue,
                };
                if framed.send(reply).await.is_err() {
                    return;
                }
            }
        });
        addr
    }

    /// Connect, drive `mode`'s handshake through the real connection task
    /// over a real socket, and hand back every console event the frontend
    /// would have seen, as the JSON it would have seen it as. Waits for the
    /// handshake's own terminal phase, so by the time it returns, every line
    /// the handshake sent (including the `LOGIN`/`REGISTER` line itself) has
    /// already been through `console` and recorded.
    async fn console_lines_seen_during(mode: LoginMode) -> Vec<String> {
        let addr = lobby_finishing_login_or_registration().await;

        let seen: Arc<Mutex<Vec<String>>> = Arc::default();
        let recorder = seen.clone();
        let events = Channel::new(move |body| {
            let json = match body {
                tauri::ipc::InvokeResponseBody::Json(s) => s,
                tauri::ipc::InvokeResponseBody::Raw(b) => String::from_utf8_lossy(&b).into_owned(),
            };
            lock_or_recover(&recorder).push(json);
            Ok(())
        });
        let (_registry, _key, _logs) = handshake(addr, mode, events).await;

        let recorded = lock_or_recover(&seen).clone();
        recorded
    }

    /// A lobby that finishes a login and then says whatever the test hands it,
    /// line by line.
    ///
    /// The lobbies above only answer what the client asks, which is enough for
    /// the handshake but no use for a line the server sends unprompted.
    /// `CLIENTIP` is one of those: it arrives because somebody else joined a
    /// battle, at a moment nothing on this connection chose.
    pub(crate) async fn lobby_that_says_what_it_is_told(
    ) -> (std::net::SocketAddr, UnboundedSender<String>) {
        let (addr, says, _heard) = lobby_that_listens().await;
        (addr, says)
    }

    /// The same lobby, handing back every line the client sent it after the
    /// login, so a test can see what reached the wire and when.
    async fn lobby_that_listens() -> (
        std::net::SocketAddr,
        UnboundedSender<String>,
        mpsc::UnboundedReceiver<String>,
    ) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("a free port");
        let addr = listener.local_addr().expect("a bound address");
        let (says, mut told) = mpsc::unbounded_channel::<String>();
        let (hears, heard) = mpsc::unbounded_channel::<String>();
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
            loop {
                tokio::select! {
                    read = framed.next() => {
                        let Some(Ok(read)) = read else { return };
                        let reply = match parse_client_line(&read) {
                            ClientCommand::ListCompFlags => line::comp_flags(&["u", "sp", "r"]),
                            ClientCommand::Login { username, .. } => {
                                if framed.send(line::accepted(&username)).await.is_err() {
                                    return;
                                }
                                line::login_info_end()
                            }
                            _ => {
                                // Nobody listening is fine: most tests only talk.
                                let _ = hears.send(read);
                                continue;
                            }
                        };
                        if framed.send(reply).await.is_err() {
                            return;
                        }
                    }
                    Some(line) = told.recv() => {
                        if framed.send(line).await.is_err() {
                            return;
                        }
                    }
                }
            }
        });
        (addr, says, heard)
    }

    /// Run `mode`'s handshake against `addr` through the real connection task,
    /// over a real socket, returning once it has reached its terminal phase. By
    /// then every line the handshake sent, the `LOGIN` included, has been
    /// written and has been through `console`.
    ///
    /// Hands back the registry it registered the connection in, the key it used,
    /// so a test can reach the live connection afterwards, and the connection's
    /// conversation logs, which the caller has to hold for as long as it uses
    /// the connection.
    async fn handshake(
        addr: std::net::SocketAddr,
        mode: LoginMode,
        events: Channel<LobbyEvent>,
    ) -> (Registry, String, crate::dmlog::ScratchLogs) {
        let stream = tokio::net::TcpStream::connect(addr)
            .await
            .expect("the lobby is listening");
        let registry: Registry = Registry::default();
        let key = format!("alice@{addr}");

        let terminal = match mode {
            LoginMode::Login => LoginPhase::Ready,
            LoginMode::Register { .. } => LoginPhase::Registered,
            LoginMode::Recover { .. } => LoginPhase::Recovered,
        };

        let logs = crate::dmlog::ScratchLogs::new();
        spawn_connection(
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
                mode,
            },
            events,
            logs.dms(&key),
            logs.channels(&key),
        );

        let mut phase = lock_or_recover(&registry)
            .get(&key)
            .expect("spawn_connection registered it")
            .phase
            .clone();
        tokio::time::timeout(PATIENCE, phase.wait_for(|p| *p == terminal))
            .await
            .expect("the handshake did not finish in time")
            .expect("the connection task is still running");
        (registry, key, logs)
    }

    /// The acceptance test for issue #2060, on the wire. A `CLIENTIP` arriving
    /// on a connection that is hosting through the relay has to reach the relay
    /// agent as a request to let that address through, and it has to be the
    /// address the lobby named.
    ///
    /// Driven through the real connection task off a real socket, because the
    /// question is whether this line is acted on where it arrives rather than
    /// whether a function does what it says.
    #[tokio::test]
    async fn a_named_joiner_reaches_the_relay_this_connection_hosts_through() {
        let (addr, lobby_says) = lobby_that_says_what_it_is_told().await;
        let (registry, key, _logs) =
            handshake(addr, LoginMode::Login, Channel::new(|_| Ok(()))).await;

        // Everything coilbox writes to the agent's stdin, which is where the
        // answer to this test is.
        #[derive(Clone, Default)]
        struct Written(Arc<Mutex<Vec<u8>>>);
        impl std::io::Write for Written {
            fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
                self.0.lock().unwrap().extend_from_slice(buf);
                Ok(buf.len())
            }
            fn flush(&mut self) -> std::io::Result<()> {
                Ok(())
            }
        }
        // Blocks until the sender is dropped, so this is an agent that is still
        // there. One whose output has ended has gone, and is not written to.
        struct StillThere(std::sync::mpsc::Receiver<()>);
        impl std::io::Read for StillThere {
            fn read(&mut self, _: &mut [u8]) -> std::io::Result<usize> {
                let _ = self.0.recv();
                Ok(0)
            }
        }
        let (_there, quiet) = std::sync::mpsc::channel();

        let written = Written::default();
        put_a_relay_behind(
            &registry,
            &key,
            coilbox_relay_client::relay_agent::RelayAgent::driving(
                StillThere(quiet),
                written.clone(),
                |_| {},
            ),
        );

        lobby_says
            .send("CLIENTIP joiner 203.0.113.7".to_string())
            .expect("the lobby is listening");

        let deadline = std::time::Instant::now() + PATIENCE;
        let asked = loop {
            let asked =
                String::from_utf8(written.0.lock().unwrap().clone()).expect("the channel is UTF-8");
            if asked.contains("allowPeer") || std::time::Instant::now() > deadline {
                break asked;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        };
        assert!(
            asked.contains("\"type\":\"allowPeer\""),
            "the joiner the lobby named has to be asked through the relay, and the agent was \
             sent: {asked:?}"
        );
        assert!(
            asked.contains("\"ip\":\"203.0.113.7\""),
            "the address asked for has to be the one the lobby named, and the agent was sent: \
             {asked:?}"
        );
    }

    /// Issue #2102, and the half of it that must not fire. A lobby that does
    /// answer a `MOVERELAYEDHOST` stands the wait down, so a host whose battle
    /// moved successfully is never told nobody can reach it.
    ///
    /// Driven through the real connection task because the wiring is the whole
    /// question: the answer arrives as an ordinary battle-list line, and unless
    /// the read loop recognises it as ours, every relayed battle on every server
    /// gets the warning whether the move worked or not.
    #[tokio::test]
    async fn a_lobby_that_answers_a_move_stands_the_warning_down() {
        let (addr, lobby_says) = lobby_that_says_what_it_is_told().await;
        let (seen, events) = recording_channel();
        let (registry, key, _logs) = handshake(addr, LoginMode::Login, events).await;
        put_a_relay_behind(&registry, &key, silent_agent());

        let relay = lock_or_recover(&registry)
            .get(&key)
            .map(|conn| Arc::clone(&conn.relay))
            .expect("the connection is registered");
        let moved = crate::relay_host::readvertise(&relay, "198.51.100.4:30002".parse().unwrap())
            .expect("the relay moved, which is what put the line on the wire");

        for line in [
            "BATTLEOPENED 9 0 0 alice 198.51.100.9 30001 8 0 0 -1 spring\t105\tComet \
             Catcher\tMine\tBAR",
            "BATTLEHOSTMOVED 9 198.51.100.4 30002",
        ] {
            lobby_says
                .send(line.to_string())
                .expect("the lobby is listening");
        }
        wait_until_heard(&seen, "battleHostMoved").await;

        assert!(
            !crate::relay_host::move_unanswered(&relay, moved.number),
            "the lobby moved the battle, so the wait on that move has to be over"
        );
    }

    /// The reason the address is handed off rather than acted on here.
    /// `allow_joiner` waits for the agent, and the agent does not answer an
    /// `allowPeer` until it has a relay, so acting on this line inline would
    /// stop the connection reading anything for as long as
    /// `ALLOW_JOINER_PATIENCE`. Chat, joins, the battle list and the lobby's own
    /// PING would stop with it, for one player joining.
    ///
    /// The agent here takes the request and never answers it, and the line after
    /// the `CLIENTIP` has to arrive anyway.
    #[tokio::test]
    async fn a_relayed_connection_keeps_reading_while_the_agent_thinks() {
        let (addr, lobby_says) = lobby_that_says_what_it_is_told().await;
        let (seen, events) = recording_channel();
        let (registry, key, _logs) = handshake(addr, LoginMode::Login, events).await;
        put_a_relay_behind(&registry, &key, silent_agent());

        lobby_says
            .send("CLIENTIP joiner 203.0.113.7".to_string())
            .expect("the lobby is listening");
        // Sent after it, so reading this one is proof the loop got past the one
        // before rather than stopping on it.
        lobby_says
            .send("SERVERMSG still here".to_string())
            .expect("the lobby is listening");

        // How long it took, and not merely that it arrived. A connection task
        // that blocked would still deliver this in the end, and on the
        // single-threaded runtime a test runs on it would take the test's own
        // timers down with it, so a deadline checked between polls would never
        // get to fire. Elapsed wall time is the one measure that survives the
        // runtime being held.
        let started = std::time::Instant::now();
        wait_until_heard(&seen, "still here").await;
        let took = started.elapsed();

        assert!(
            took < PATIENCE,
            "the line after the CLIENTIP took {took:?} to arrive, so the connection was held \
             waiting on the relay agent rather than handing the address over"
        );
        assert!(
            lock_or_recover(&registry).contains_key(&key),
            "the connection ended on a CLIENTIP"
        );
    }

    /// And the case that must not fire. A host on the direct route can still be
    /// sent a `CLIENTIP`, because the login flag that asks for one is session
    /// wide while the route is chosen per battle. There is no relay to tell, and
    /// the connection has to carry on as if the line were any other it does not
    /// act on.
    #[tokio::test]
    async fn a_connection_with_no_relay_carries_on_past_a_named_joiner() {
        let (addr, lobby_says) = lobby_that_says_what_it_is_told().await;
        let (seen, events) = recording_channel();
        let (registry, key, _logs) = handshake(addr, LoginMode::Login, events).await;

        lobby_says
            .send("CLIENTIP joiner 203.0.113.7".to_string())
            .expect("the lobby is listening");
        lobby_says
            .send("SERVERMSG still here".to_string())
            .expect("the lobby is listening");

        wait_until_heard(&seen, "still here").await;
        assert!(
            lock_or_recover(&registry).contains_key(&key),
            "the connection ended on a CLIENTIP"
        );
    }

    /// Wait for the lobby to be sent `wanted`, skipping the keepalive.
    async fn lobby_hears(heard: &mut mpsc::UnboundedReceiver<String>, wanted: &str) {
        loop {
            let line = tokio::time::timeout(PATIENCE, heard.recv())
                .await
                .unwrap_or_else(|_| panic!("the lobby was never sent {wanted:?}"))
                .expect("the lobby is listening");
            if line == wanted {
                return;
            }
            assert!(
                line.starts_with("PING"),
                "the lobby was sent {line:?} first"
            );
        }
    }

    /// Issue #2773. The lines that answer an admin command go to the command,
    /// and a server announcement arriving in the middle of them still reaches
    /// the frontend, where it becomes a toast.
    #[tokio::test]
    async fn an_admin_answer_goes_to_the_command_and_not_the_frontend() {
        let (addr, lobby_says, mut heard) = lobby_that_listens().await;
        let (seen, events) = recording_channel();
        let (registry, key, _logs) = handshake(addr, LoginMode::Login, events).await;

        let asked = tokio::spawn({
            let (registry, key) = (registry.clone(), key.clone());
            async move {
                crate::admin_command::send(
                    &registry,
                    &key,
                    "LISTBANS",
                    &[],
                    coilbox_lobby_protocol::AdminShape::BanList,
                    PATIENCE,
                )
                .await
            }
        });
        lobby_hears(&mut heard, "LISTBANS").await;
        for line in [
            "SERVERMSG -- Banlist --",
            "SERVERMSG Server restarting in 5 minutes",
            "SERVERMSG Spammer, 203.0.113.7, None :: 'flooding' :: ends 2026-10-01 00:00:00 (Mod)",
            "SERVERMSG -- End Banlist --",
        ] {
            lobby_says
                .send(line.to_string())
                .expect("the lobby is listening");
        }

        let outcome = asked.await.expect("the command task").expect("an outcome");
        let crate::admin_command::AdminOutcome::Answered {
            reply: coilbox_lobby_protocol::AdminReply::BanList { entries },
        } = outcome
        else {
            panic!("expected a ban list, got {outcome:?}");
        };
        assert_eq!(entries.len(), 1);

        wait_until_heard(&seen, r#""text":"Server restarting in 5 minutes""#).await;
        let heard = lock_or_recover(&seen).join("\n");
        for answer in ["-- Banlist --", "Spammer, ", "-- End Banlist --"] {
            assert!(
                !heard.contains(&format!(r#""text":"{answer}"#)),
                "{answer:?} answers the command and must not be a toast:\n{heard}"
            );
        }
    }

    /// uberserver refuses with a sentence and a tagged line. The command gets
    /// the reason and the frontend gets neither, so no toast says it twice.
    #[tokio::test]
    async fn an_admin_refusal_goes_to_the_command_and_not_the_frontend() {
        let (addr, lobby_says, mut heard) = lobby_that_listens().await;
        let (seen, events) = recording_channel();
        let (registry, key, _logs) = handshake(addr, LoginMode::Login, events).await;

        let asked = tokio::spawn({
            let (registry, key) = (registry.clone(), key.clone());
            async move {
                crate::admin_command::send(
                    &registry,
                    &key,
                    "getip",
                    &["Bob".to_string()],
                    coilbox_lobby_protocol::AdminShape::IpLookup,
                    PATIENCE,
                )
                .await
            }
        });
        lobby_hears(&mut heard, "GETIP Bob").await;
        for line in [
            "SERVERMSG GETIP failed. Insufficient rights.",
            "FAILED msg=Insufficient rights.\tcmd=GETIP",
            "SERVERMSG after the refusal",
        ] {
            lobby_says
                .send(line.to_string())
                .expect("the lobby is listening");
        }

        assert_eq!(
            asked.await.expect("the command task"),
            Ok(crate::admin_command::AdminOutcome::Refused {
                reason: "Insufficient rights.".to_string()
            })
        );
        wait_until_heard(&seen, r#""text":"after the refusal""#).await;
        let heard = lock_or_recover(&seen).join("\n");
        assert!(
            !heard.contains(r#""kind":"commandFailed""#),
            "the tagged refusal must not be a toast:\n{heard}"
        );
        assert!(
            !heard.contains(r#""text":"GETIP failed."#),
            "the refusal sentence must not be a toast:\n{heard}"
        );
    }

    /// Issue #2782. ChanServ's private reply to a ChanServ command goes to the
    /// command, and never into the ChanServ chat thread. A ChanServ message
    /// that is not the answer still does.
    #[tokio::test]
    async fn a_chanserv_answer_goes_to_the_command_and_not_the_chat() {
        let (addr, lobby_says, mut heard) = lobby_that_listens().await;
        let (seen, events) = recording_channel();
        let (registry, key, _logs) = handshake(addr, LoginMode::Login, events).await;

        let asked = tokio::spawn({
            let (registry, key) = (registry.clone(), key.clone());
            async move {
                crate::admin_command::send(
                    &registry,
                    &key,
                    "listmutes",
                    &["main".to_string()],
                    coilbox_lobby_protocol::AdminShape::ChannelMuteList,
                    PATIENCE,
                )
                .await
            }
        });
        lobby_hears(&mut heard, "SAYPRIVATE ChanServ :listmutes main").await;
        for line in [
            // uberserver echoes the sender's own private message first.
            "SAYPRIVATE ChanServ :listmutes main",
            "SAIDPRIVATE ChanServ  -- Mutelist for main -- ",
            "SAIDPRIVATE ChanServ Hello from ChanServ",
            "SAIDPRIVATE ChanServ Spammer :: flooding :: ends 2026-09-17 12:19:15 (cbmod)",
            "SAIDPRIVATE ChanServ  -- End Mutelist -- ",
        ] {
            lobby_says
                .send(line.to_string())
                .expect("the lobby is listening");
        }

        let outcome = asked.await.expect("the command task").expect("an outcome");
        let crate::admin_command::AdminOutcome::Answered {
            reply: coilbox_lobby_protocol::AdminReply::ChannelMuteList { entries },
        } = outcome
        else {
            panic!("expected a mute list, got {outcome:?}");
        };
        assert_eq!(entries.len(), 1);

        wait_until_heard(&seen, r#""from":"ChanServ""#).await;
        let state = lock_or_recover(&registry)
            .get(&key)
            .expect("still connected")
            .state
            .clone();
        let thread: Vec<String> = lock_or_recover(&state)
            .dms
            .get("ChanServ")
            .map(|t| t.iter().map(|m| m.text.clone()).collect())
            .unwrap_or_default();
        assert_eq!(thread, vec!["Hello from ChanServ".to_string()]);
    }

    /// The second command is not written until the first has answered, so a
    /// slow answer to the first can never be read as the second's.
    #[tokio::test]
    async fn admin_commands_go_on_the_wire_one_at_a_time() {
        let (addr, lobby_says, mut heard) = lobby_that_listens().await;
        let (registry, key, _logs) =
            handshake(addr, LoginMode::Login, Channel::new(|_| Ok(()))).await;
        let ask = |command: &'static str, args: Vec<String>, shape| {
            let (registry, key) = (registry.clone(), key.clone());
            tokio::spawn(async move {
                crate::admin_command::send(&registry, &key, command, &args, shape, PATIENCE).await
            })
        };

        let bans = ask(
            "LISTBANS",
            vec![],
            coilbox_lobby_protocol::AdminShape::BanList,
        );
        lobby_hears(&mut heard, "LISTBANS").await;
        let ip = ask(
            "GETIP",
            vec!["Bob".to_string()],
            coilbox_lobby_protocol::AdminShape::IpLookup,
        );
        // Long enough for the task to have taken the second request. It must
        // still be holding it.
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(
            heard.try_recv().is_err(),
            "GETIP was written while LISTBANS was waiting"
        );

        lobby_says
            .send("SERVERMSG Banlist is empty".to_string())
            .expect("the lobby is listening");
        lobby_hears(&mut heard, "GETIP Bob").await;
        lobby_says
            .send("SERVERMSG <Bob> was recently bound to 198.51.100.4".to_string())
            .expect("the lobby is listening");

        assert!(matches!(
            bans.await.expect("the command task"),
            Ok(crate::admin_command::AdminOutcome::Answered {
                reply: coilbox_lobby_protocol::AdminReply::BanList { .. }
            })
        ));
        assert!(matches!(
            ip.await.expect("the command task"),
            Ok(crate::admin_command::AdminOutcome::Answered {
                reply: coilbox_lobby_protocol::AdminReply::IpLookup { .. }
            })
        ));
    }

    /// Two servers at once. A line on one never answers a command waiting on
    /// the other: that command runs out of time, and the line is an ordinary
    /// toast on its own connection.
    #[tokio::test]
    async fn an_answer_on_one_connection_does_not_answer_another() {
        let (addr_a, _a_says, mut a_heard) = lobby_that_listens().await;
        let (addr_b, b_says, _b_heard) = lobby_that_listens().await;
        let (registry_a, key_a, _logs_a) =
            handshake(addr_a, LoginMode::Login, Channel::new(|_| Ok(()))).await;
        let (b_seen, b_events) = recording_channel();
        let (_registry_b, _key_b, _logs_b) = handshake(addr_b, LoginMode::Login, b_events).await;

        let asked = tokio::spawn(async move {
            crate::admin_command::send(
                &registry_a,
                &key_a,
                "GETIP",
                &["Bob".to_string()],
                coilbox_lobby_protocol::AdminShape::IpLookup,
                Duration::from_millis(300),
            )
            .await
        });
        lobby_hears(&mut a_heard, "GETIP Bob").await;
        b_says
            .send("SERVERMSG <Bob> was recently bound to 198.51.100.4".to_string())
            .expect("the lobby is listening");

        wait_until_heard(
            &b_seen,
            r#""text":"<Bob> was recently bound to 198.51.100.4""#,
        )
        .await;
        assert_eq!(
            asked.await.expect("the command task"),
            Ok(crate::admin_command::AdminOutcome::Unanswered)
        );
    }

    /// Every event the frontend was sent, as the JSON it was sent as.
    fn recording_channel() -> (Arc<Mutex<Vec<String>>>, Channel<LobbyEvent>) {
        let seen: Arc<Mutex<Vec<String>>> = Arc::default();
        let recorder = seen.clone();
        let events = Channel::new(move |body| {
            let json = match body {
                tauri::ipc::InvokeResponseBody::Json(s) => s,
                tauri::ipc::InvokeResponseBody::Raw(b) => String::from_utf8_lossy(&b).into_owned(),
            };
            lock_or_recover(&recorder).push(json);
            Ok(())
        });
        (seen, events)
    }

    /// Wait for `wanted` to turn up in what the frontend was sent.
    async fn wait_until_heard(seen: &Arc<Mutex<Vec<String>>>, wanted: &str) {
        let deadline = std::time::Instant::now() + PATIENCE;
        loop {
            let heard = lock_or_recover(seen).join("\n");
            if heard.contains(wanted) {
                return;
            }
            assert!(
                std::time::Instant::now() < deadline,
                "{wanted:?} never reached the frontend, so the connection stopped short of \
                 it:\n{heard}"
            );
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    }

    /// Connect to a server that runs `serve` on the one socket it accepts, and
    /// record what the frontend is sent until the connection ends.
    async fn drop_from(
        serve: impl FnOnce(
                tokio::net::TcpStream,
            ) -> std::pin::Pin<Box<dyn std::future::Future<Output = ()> + Send>>
            + Send
            + 'static,
    ) -> Arc<Mutex<Vec<String>>> {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let (sock, _) = listener.accept().await.expect("accept");
            serve(sock).await;
        });
        let stream = tokio::net::TcpStream::connect(addr).await.expect("connect");
        let (seen, events) = recording_channel();
        let key = format!("alice@{addr}");
        let logs = crate::dmlog::ScratchLogs::new();
        spawn_connection(
            Registry::default(),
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
            events,
            logs.dms(&key),
            logs.channels(&key),
        );
        wait_until_heard(&seen, "\"disconnected\"").await;
        seen
    }

    /// The disconnect event the frontend was sent.
    fn disconnected(seen: &Arc<Mutex<Vec<String>>>) -> serde_json::Value {
        lock_or_recover(seen)
            .iter()
            .filter_map(|s| serde_json::from_str::<serde_json::Value>(s).ok())
            .find(|v| v["kind"] == "disconnected")
            .expect("a disconnected event")
    }

    /// BAR's 8201 port completed its TLS handshake and then closed the socket
    /// without a line, which reached the player as a bare "Disconnected" and an
    /// empty console. A close before the greeting has to say what happened.
    #[tokio::test]
    async fn a_server_that_closes_before_saying_anything_is_named_as_the_reason() {
        let seen = drop_from(|sock| Box::pin(async move { drop(sock) })).await;
        assert_eq!(disconnected(&seen)["reason"], SILENT_CLOSE);
    }

    /// A login against `addr` through the real connection task, with the
    /// silence it tolerates chosen by the test. Returns without waiting for
    /// anything, so a test can act while the handshake is stalled.
    async fn login_within(
        addr: std::net::SocketAddr,
        silence: Duration,
    ) -> (
        Registry,
        String,
        Arc<Mutex<Vec<String>>>,
        crate::dmlog::ScratchLogs,
    ) {
        let stream = tokio::net::TcpStream::connect(addr).await.expect("connect");
        let (seen, events) = recording_channel();
        let registry = Registry::default();
        let key = format!("alice@{addr}");
        let logs = crate::dmlog::ScratchLogs::new();
        spawn_connection_within(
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
            events,
            logs.dms(&key),
            logs.channels(&key),
            silence,
        );
        (registry, key, seen, logs)
    }

    /// A server that accepts the socket and never sends a byte, which is what
    /// `lobby.springrts.com:8200` did when issue #1593 was filed. The socket is
    /// held open until the returned sender is dropped, because a close would be
    /// the case the test above already covers.
    async fn silent_server() -> (std::net::SocketAddr, tokio::sync::oneshot::Sender<()>) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let addr = listener.local_addr().expect("addr");
        let (hang_up, held) = tokio::sync::oneshot::channel::<()>();
        tokio::spawn(async move {
            let Ok((sock, _)) = listener.accept().await else {
                return;
            };
            let _ = held.await;
            drop(sock);
        });
        (addr, hang_up)
    }

    /// Issue #1593: the login form sat on "Connecting…" for good because nothing
    /// below it ever stopped waiting for the greeting.
    #[tokio::test]
    async fn a_server_that_accepts_the_socket_and_never_greets_times_out_with_a_reason() {
        let (addr, _hang_up) = silent_server().await;
        let started = std::time::Instant::now();
        let (registry, key, seen, _logs) = login_within(addr, Duration::from_millis(200)).await;

        wait_until_heard(&seen, "\"disconnected\"").await;

        let reason = disconnected(&seen)["reason"]
            .as_str()
            .expect("a reason the login form can show")
            .to_string();
        assert!(
            reason.contains("no greeting"),
            "the reason should say the greeting never came, got {reason:?}"
        );
        assert!(
            started.elapsed() < PATIENCE,
            "the attempt took {:?}",
            started.elapsed()
        );
        assert!(
            !lock_or_recover(&registry).contains_key(&key),
            "a timed-out login must leave the registry free for a retry"
        );
    }

    /// A server that greets and then stops answering is stalled too, and says
    /// so differently from one that never greeted.
    #[tokio::test]
    async fn a_server_that_greets_and_then_goes_quiet_times_out_with_a_reason() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let addr = listener.local_addr().expect("addr");
        let (_hang_up, held) = tokio::sync::oneshot::channel::<()>();
        tokio::spawn(async move {
            let Ok((sock, _)) = listener.accept().await else {
                return;
            };
            let mut framed = Framed::new(sock, LinesCodec::new());
            let _ = framed.send(line::tas_server("0.38", "*", 8452, 0)).await;
            let _ = held.await;
        });
        let (_registry, _key, seen, _logs) = login_within(addr, Duration::from_millis(200)).await;

        wait_until_heard(&seen, "\"disconnected\"").await;

        let reason = disconnected(&seen)["reason"].as_str().map(str::to_string);
        assert!(
            reason
                .as_deref()
                .is_some_and(|r| r.contains("stopped answering")),
            "got {reason:?}"
        );
    }

    /// The deadline must not touch a server that behaves. A login that is
    /// finished is not waiting on anything, so it outlives the silence limit.
    #[tokio::test]
    async fn a_server_that_greets_normally_is_not_timed_out() {
        let silence = Duration::from_millis(200);
        let addr = lobby_advertising(&["u", "sp"], Arc::default()).await;
        let (registry, key, seen, _logs) = login_within(addr, silence).await;

        let mut phase = lock_or_recover(&registry)
            .get(&key)
            .expect("spawn_connection registered it")
            .phase
            .clone();
        tokio::time::timeout(PATIENCE, phase.wait_for(|p| *p == LoginPhase::Ready))
            .await
            .expect("the handshake did not finish in time")
            .expect("the connection task is still running");

        tokio::time::sleep(silence * 3).await;

        assert!(lock_or_recover(&registry).contains_key(&key));
        assert!(
            !lock_or_recover(&seen)
                .join("\n")
                .contains("\"disconnected\""),
            "a logged in connection was dropped for being quiet"
        );
        assert!(
            !cancel_unanswered_login(&registry, &key),
            "Cancel must not log out a connection that is already logged in"
        );
    }

    /// Cancel during the stalled handshake, after the socket is up. The pending
    /// token is long gone by then, so this is the path `mp_cancel_connect` falls
    /// back to. The silence limit here is the real one, so a pass cannot come
    /// from the deadline firing.
    #[tokio::test]
    async fn cancel_ends_a_login_stalled_after_the_socket_is_up() {
        let (addr, _hang_up) = silent_server().await;
        let (registry, key, seen, _logs) = login_within(addr, HANDSHAKE_SILENCE).await;
        wait_until_heard(&seen, "\"connected\"").await;

        let started = std::time::Instant::now();
        assert!(cancel_unanswered_login(&registry, &key));
        wait_until_heard(&seen, "\"disconnected\"").await;

        assert!(
            started.elapsed() < HANDSHAKE_SILENCE,
            "cancel took {:?}, so it waited for the deadline",
            started.elapsed()
        );
        assert_eq!(
            disconnected(&seen)["reason"],
            serde_json::Value::Null,
            "a cancel is not a failure and should carry no reason"
        );
        assert!(!lock_or_recover(&registry).contains_key(&key));
    }

    /// Phases parked on the person, or past the login, are not the server's to
    /// answer, so silence in them is not a stall.
    #[test]
    fn only_phases_the_server_owes_a_line_in_can_stall() {
        assert!(server_owes_a_line(LoginPhase::AwaitGreeting));
        assert!(server_owes_a_line(LoginPhase::AwaitAccepted));
        assert!(server_owes_a_line(LoginPhase::StreamingState));
        assert!(!server_owes_a_line(LoginPhase::AwaitAgreement));
        assert!(!server_owes_a_line(LoginPhase::AwaitRecoveryCode));
        assert!(!server_owes_a_line(LoginPhase::Ready));
        assert!(!server_owes_a_line(LoginPhase::Denied));
    }

    /// A server that has spoken and then closes is not silent, so it keeps the
    /// reason it always had, which is none unless its last line was a SERVERMSG.
    #[tokio::test]
    async fn a_server_that_greets_and_then_closes_is_not_called_silent() {
        let seen = drop_from(|sock| {
            Box::pin(async move {
                let mut framed = Framed::new(sock, LinesCodec::new());
                let _ = framed.send("TASSERVER 0.38 * 8201 0".to_string()).await;
                // Close the way a server does once it has finished: send a FIN, then
                // read what the client sent until the client closes too. Dropping the
                // socket with the client's login unread makes the operating system
                // answer with a reset, which can discard the greeting and reaches
                // the client as an error instead of the end of the stream.
                let mut sock = framed.into_inner();
                let _ = tokio::io::AsyncWriteExt::shutdown(&mut sock).await;
                let _ = tokio::io::copy(&mut sock, &mut tokio::io::sink()).await;
            })
        })
        .await;
        assert_eq!(disconnected(&seen)["reason"], serde_json::Value::Null);
    }

    /// An agent that takes requests and never answers them, which is what the
    /// real one looks like while it is rebuilding a lost allocation.
    fn silent_agent() -> coilbox_relay_client::relay_agent::RelayAgent {
        struct NeverAnswers(std::sync::mpsc::Receiver<()>);
        impl std::io::Read for NeverAnswers {
            fn read(&mut self, _: &mut [u8]) -> std::io::Result<usize> {
                // Blocks until the sender is dropped, which nothing here does.
                let _ = self.0.recv();
                Ok(0)
            }
        }
        let (held, quiet) = std::sync::mpsc::channel();
        std::mem::forget(held);
        coilbox_relay_client::relay_agent::RelayAgent::driving(
            NeverAnswers(quiet),
            Vec::new(),
            |_| {},
        )
    }

    /// Put a relay behind a live connection, which is what `mp_open_battle` does
    /// once its allocation is open.
    fn put_a_relay_behind(
        registry: &Registry,
        key: &str,
        agent: coilbox_relay_client::relay_agent::RelayAgent,
    ) {
        *lock_or_recover(
            &lock_or_recover(registry)
                .get(key)
                .expect("the connection is registered")
                .relay,
        ) = Some(crate::relay_host::RelayHost {
            engine_port: 8452,
            relayed: "198.51.100.9:30001".parse().expect("an address"),
            over_tls: false,
            agent: Arc::new(agent),
            moves: crate::relay_host::MoveWatch::default(),
            credential: crate::relay_host::CredentialWatch::default(),
        });
    }

    /// The acceptance test for issue #2021, on the wire, where it matters. A
    /// server that never offered the relay flag must not be sent it: uberserver
    /// answers a flag it does not know with `MOTD Your client has compatibility
    /// errors`, shown to the person logging in, so getting this wrong is a
    /// warning for every coilbox user on every server that has no relay.
    #[tokio::test]
    async fn the_relay_flag_is_on_the_login_only_when_the_lobby_offered_it() {
        for (advertised, claimed) in [
            (vec!["u", "sp", "r"], vec!["u", "r"]),
            // Every server today.
            (vec!["u", "sp"], vec!["u"]),
        ] {
            let sent: Arc<Mutex<Vec<String>>> = Arc::default();
            let addr = lobby_advertising(&advertised, sent.clone()).await;
            let (_registry, _key, _logs) =
                handshake(addr, LoginMode::Login, Channel::new(|_| Ok(()))).await;
            assert_eq!(
                *lock_or_recover(&sent),
                claimed,
                "the lobby advertised {advertised:?}"
            );
        }
    }

    /// The acceptance test for issue #2044. A real login, driven through the
    /// real connection task over a real socket, must not leave a usable
    /// password hash anywhere in what the frontend was sent, because a
    /// TASServer takes that hash as the login itself: holding it is holding
    /// the account.
    #[tokio::test]
    async fn a_login_never_reaches_the_frontend_with_its_password_hash() {
        let hash = password_hash("hunter2");
        let seen = console_lines_seen_during(LoginMode::Login).await.join("\n");

        assert!(
            !seen.contains(&hash),
            "the frontend was told the login hash:\n{seen}"
        );
        // The absence above is redaction, not a line that never arrived: the
        // username and the rest of the LOGIN line are still there.
        assert!(
            seen.contains("LOGIN alice <redacted> 0 127.0.0.1 Coilbox test"),
            "the console should still show the rest of the LOGIN line:\n{seen}"
        );
    }

    /// The same, for `REGISTER`, which sends the same hash `LOGIN` does.
    #[tokio::test]
    async fn a_registration_never_reaches_the_frontend_with_its_password_hash() {
        let hash = password_hash("hunter2");
        let seen = console_lines_seen_during(LoginMode::Register { email: None })
            .await
            .join("\n");

        assert!(
            !seen.contains(&hash),
            "the frontend was told the registration hash:\n{seen}"
        );
        assert!(
            seen.contains("REGISTER alice <redacted>"),
            "the console should still show the username:\n{seen}"
        );
    }

    /// The acceptance test for issue #2046. A real `JOINBATTLE` and a real
    /// `OPENBATTLE`, built by `command::join_battle` and
    /// `command::open_battle` and driven through the real connection task
    /// over the same TCP fixture the login tests above use, must not leave
    /// the room key or the script password anywhere in what the frontend
    /// was sent. Neither secret is the account itself the way the login
    /// hash is, but both let somebody into a room they were not invited to.
    #[tokio::test]
    async fn joining_and_opening_a_battle_never_reach_the_frontend_with_their_secrets() {
        let addr = lobby_finishing_login_or_registration().await;
        let stream = tokio::net::TcpStream::connect(addr)
            .await
            .expect("the lobby is listening");
        let registry: Registry = Registry::default();
        let key = format!("alice@{addr}");

        let seen: Arc<Mutex<Vec<String>>> = Arc::default();
        let recorder = seen.clone();
        let events = Channel::new(move |body| {
            let json = match body {
                tauri::ipc::InvokeResponseBody::Json(s) => s,
                tauri::ipc::InvokeResponseBody::Raw(b) => String::from_utf8_lossy(&b).into_owned(),
            };
            lock_or_recover(&recorder).push(json);
            Ok(())
        });

        let logs = crate::dmlog::ScratchLogs::new();
        spawn_connection(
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
            events,
            logs.dms(&key),
            logs.channels(&key),
        );

        // Wait for the login this fixture drives to finish, the same way
        // `console_lines_seen_during` does, then read the task's own sender
        // back out of the registry so this test can queue lines the way a
        // real command would, rather than reaching into the task directly.
        let mut phase = lock_or_recover(&registry)
            .get(&key)
            .expect("spawn_connection registered it")
            .phase
            .clone();
        tokio::time::timeout(PATIENCE, phase.wait_for(|p| *p == LoginPhase::Ready))
            .await
            .expect("the handshake did not finish in time")
            .expect("the connection task is still running");
        let tx = lock_or_recover(&registry)
            .get(&key)
            .expect("still registered")
            .tx
            .clone();

        tx.send(Outbound::Line(command::join_battle(
            3,
            Some("roomkey"),
            Some("scriptpw"),
        )))
        .expect("the connection task is still receiving");
        tx.send(Outbound::Line(command::open_battle(
            0,
            0,
            "hostkey",
            8452,
            16,
            -1,
            0,
            -1,
            "spring",
            "105",
            "Map",
            "Title Here",
            "BAR",
        )))
        .expect("the connection task is still receiving");

        // Both lines are queued rather than replied to (the fixture ignores
        // anything but LOGIN/REGISTER/LISTCOMPFLAGS), so wait for the
        // console to have recorded them rather than for a reply that never
        // comes.
        let deadline = tokio::time::Instant::now() + PATIENCE;
        loop {
            let recorded = lock_or_recover(&seen).clone();
            if recorded.iter().any(|l| l.contains("JOINBATTLE"))
                && recorded.iter().any(|l| l.contains("OPENBATTLE"))
            {
                break;
            }
            if tokio::time::Instant::now() >= deadline {
                panic!("timed out waiting for the JOINBATTLE/OPENBATTLE console lines");
            }
            tokio::time::sleep(Duration::from_millis(2)).await;
        }

        let text = lock_or_recover(&seen).join("\n");
        assert!(!text.contains("roomkey"), "the room key leaked:\n{text}");
        assert!(
            !text.contains("scriptpw"),
            "the script password leaked:\n{text}"
        );
        assert!(
            !text.contains("hostkey"),
            "the host's room key leaked:\n{text}"
        );
        // The absence above is redaction, not lines that never arrived: the
        // battle id, the type, the NAT mode, the port and the rest of the
        // OPENBATTLE tab block are all still there.
        assert!(
            text.contains("JOINBATTLE 3 <redacted> <redacted>"),
            "the console should still show the rest of the JOINBATTLE line:\n{text}"
        );
        // Stops short of the tab-separated block: the recorded line is JSON,
        // which escapes a literal tab as the two characters `\` and `t`
        // rather than the byte this Rust string literal would produce, so a
        // real tab here would never match.
        assert!(
            text.contains("OPENBATTLE 0 0 <redacted> 8452 16 -1 0 -1 spring"),
            "the console should still show the rest of the OPENBATTLE line:\n{text}"
        );
    }

    /// The acceptance test for issue #2048. A real `JOIN` with a key, built
    /// by `command::join_channel` and driven through the real connection
    /// task over the same TCP fixture the tests above use, must not leave
    /// the channel key anywhere in what the frontend was sent: whoever
    /// holds it can join a locked channel they were not invited to. A
    /// second `JOIN` with no key, the bare shape `join_channel` sends for
    /// an unlocked channel, must show as-is: there was never a key to hide,
    /// so nothing here should print `<redacted>` for it.
    #[tokio::test]
    async fn joining_a_channel_never_reaches_the_frontend_with_its_key() {
        let addr = lobby_finishing_login_or_registration().await;
        let stream = tokio::net::TcpStream::connect(addr)
            .await
            .expect("the lobby is listening");
        let registry: Registry = Registry::default();
        let key = format!("alice@{addr}");

        let seen: Arc<Mutex<Vec<String>>> = Arc::default();
        let recorder = seen.clone();
        let events = Channel::new(move |body| {
            let json = match body {
                tauri::ipc::InvokeResponseBody::Json(s) => s,
                tauri::ipc::InvokeResponseBody::Raw(b) => String::from_utf8_lossy(&b).into_owned(),
            };
            lock_or_recover(&recorder).push(json);
            Ok(())
        });

        let logs = crate::dmlog::ScratchLogs::new();
        spawn_connection(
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
            events,
            logs.dms(&key),
            logs.channels(&key),
        );

        let mut phase = lock_or_recover(&registry)
            .get(&key)
            .expect("spawn_connection registered it")
            .phase
            .clone();
        tokio::time::timeout(PATIENCE, phase.wait_for(|p| *p == LoginPhase::Ready))
            .await
            .expect("the handshake did not finish in time")
            .expect("the connection task is still running");
        let tx = lock_or_recover(&registry)
            .get(&key)
            .expect("still registered")
            .tx
            .clone();

        tx.send(Outbound::Line(command::join_channel(
            "locked",
            Some("chankey"),
        )))
        .expect("the connection task is still receiving");
        tx.send(Outbound::Line(command::join_channel("open", None)))
            .expect("the connection task is still receiving");

        // Neither line gets a reply from the fixture (it only answers
        // LOGIN/REGISTER/LISTCOMPFLAGS), so wait for the console to have
        // recorded both rather than for a reply that never comes.
        let deadline = tokio::time::Instant::now() + PATIENCE;
        loop {
            let recorded = lock_or_recover(&seen).clone();
            if recorded.iter().any(|l| l.contains("JOIN locked"))
                && recorded.iter().any(|l| l.contains("JOIN open"))
            {
                break;
            }
            if tokio::time::Instant::now() >= deadline {
                panic!("timed out waiting for the JOIN console lines");
            }
            tokio::time::sleep(Duration::from_millis(2)).await;
        }

        let text = lock_or_recover(&seen).join("\n");
        assert!(!text.contains("chankey"), "the channel key leaked:\n{text}");
        // The absence above is redaction, not a line that never arrived: the
        // channel name is still there.
        assert!(
            text.contains("JOIN locked <redacted>"),
            "the console should still show the rest of the JOIN line:\n{text}"
        );
        // A channel with no key was never sent one, so nothing should show
        // as redacted for it.
        assert!(
            text.contains("JOIN open") && !text.contains("JOIN open <redacted>"),
            "a keyless JOIN should not show a redaction:\n{text}"
        );
    }
}
