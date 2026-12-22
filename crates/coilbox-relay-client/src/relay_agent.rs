//! coilbox's end of the relay agent's control channel.
//!
//! A TURN server drops traffic from any address the host's allocation has no
//! permission for, silently, with nothing sent back. So in a relayed battle
//! every joiner has to be let through the relay before their engine sends
//! anything, or their first packets vanish and the join looks broken for no
//! visible reason. The sidecar is what installs the permission
//! (`coilbox-relay-agent`, `allowlist.rs`). This is what tells it who to
//! install one for.
//!
//! `coilbox_relay_protocol` owns the messages and carries the reasoning for
//! their shape. This module is the driver: it writes requests, matches answers
//! back to whoever is waiting on them, and hands everything else to a listener.
//!
//! It also holds the one number that is neither an answer nor an event about
//! the relay: how much the relay said it was carrying a second ago. The host's
//! in-game pill reads it through [`RelayAgent::carrying`] and issue #2024 says
//! why it exists. It is kept here rather than pushed at anybody because it
//! arrives every second for the life of the battle, and everything listening
//! for events is deciding whether there is a relay at all.
//!
//! ## Where the address comes from, and why nothing calls this yet
//!
//! This is the honest gap in relay hosting today, and it is worth stating
//! plainly rather than leaving somebody to find it.
//!
//! coilbox does not currently learn any joiner's public address. There are two
//! routes to one and neither is available:
//!
//! - The lobby server telling the host, by extending `CLIENTIPPORT` to relayed
//!   battles (ScarylePoo/uberserver#28). That is the clean route and it is the
//!   one to take. The pull request is open and unmerged, and no server runs it.
//! - `JOINBATTLEREQUEST`, which already carries the joiner's IP and which
//!   `coilbox-lobby-protocol` already parses into
//!   `ServerMessage::JoinBattleRequest` (`message.rs:157`). It only fires for a
//!   host that sent the `b` compatibility flag at login, and coilbox sends `u`
//!   and `sp` (`src/multiplayer/store.tsx:1259`). Turning `b` on makes every
//!   join in the session wait for the host to approve it, which changes
//!   ordinary non-relay hosting for everybody, and that is too broad a change
//!   to make for a feature nobody can use until the server side lands anyway.
//!
//! So [`RelayAgent::allow_joiner`] is deliberately the single seam. Whichever
//! route arrives, it arrives here, with an `IpAddr` and nothing else, and
//! nothing above or below it has to change. The tests drive it directly, and
//! issue #2025 drives it against a real coturn.
//!
//! ## Starting one, and finding one that is already there
//!
//! [`RelayAgent::spawn`] is the only thing in coilbox that starts the sidecar.
//! Where the binary is and what to run it with are in
//! [`crate::relay_sidecar`], which also explains the run file this checks
//! before it starts anything.
//!
//! [`RelayAgent::driving`] stays separate from it, taking pipes rather than a
//! process, because that is what lets the tests drive the whole channel
//! without one.
//!
//! Fetching the TURN credentials from the lobby is issue #2016's and
//! advertising the relayed address is #2017's, so the caller is handed both
//! problems rather than either being solved here.

use std::collections::HashMap;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::IpAddr;
use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use coilbox_relay_protocol::{read_event, to_line, Event, Request, RequestId, TRAFFIC_EVERY};

use crate::relay_sidecar::{self, Battle, Turn};

/// Why a joiner could not be let through the relay.
///
/// Every one of these names something a host can act on, which is the point.
/// The failure this replaces was the join simply not happening.
#[derive(Debug)]
pub enum NotAllowed {
    /// The agent read the request and said no, with its reason.
    Refused(String),
    /// The agent has stopped, or its end of the channel has closed, so nothing
    /// is going to answer.
    AgentGone(String),
    /// The request could not be written to the agent at all.
    Unreachable(io::Error),
    /// The agent is still there and still has not answered.
    NoAnswer(Duration),
}

impl std::fmt::Display for NotAllowed {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            NotAllowed::Refused(why) => write!(f, "the relay agent refused: {why}"),
            NotAllowed::AgentGone(why) => write!(f, "the relay agent has stopped: {why}"),
            NotAllowed::Unreachable(e) => write!(f, "the relay agent could not be reached: {e}"),
            NotAllowed::NoAnswer(waited) => write!(
                f,
                "the relay agent did not answer within {} seconds",
                waited.as_secs()
            ),
        }
    }
}

impl NotAllowed {
    /// Why the agent is no longer there, when that is what went wrong.
    ///
    /// `None` when the agent is alive and this one player failed. The two read
    /// differently to a host: one is about a player and the other is the battle's
    /// relay gone for everybody.
    pub fn stopped_because(&self) -> Option<String> {
        match self {
            NotAllowed::AgentGone(why) => Some(why.clone()),
            NotAllowed::Unreachable(e) => Some(e.to_string()),
            NotAllowed::Refused(_) | NotAllowed::NoAnswer(_) => None,
        }
    }
}

impl std::error::Error for NotAllowed {}

/// What an agent's output ending says when the agent gave no reason of its own,
/// which is a crash or something killing it.
pub const CLOSED_WITHOUT_A_REASON: &str = "it closed without saying why";

/// Why no sidecar was started.
#[derive(Debug)]
pub enum NotStarted {
    /// One is already relaying, as process `pid`. This is not a failure so
    /// much as the answer to a question: a coilbox reopened during a relayed
    /// game gets this, and starting a second sidecar over the top of it is
    /// exactly what it prevents.
    AlreadyRelaying(u32),
    /// The sidecar binary is not where it should be, which means a broken
    /// install rather than anything the user did. Raised by whoever calls
    /// [`relay_sidecar::resolve_sidecar`], since that is where the lookup is.
    NoSidecar,
    /// It would not start.
    Failed(io::Error),
}

impl std::fmt::Display for NotStarted {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            NotStarted::AlreadyRelaying(pid) => {
                write!(f, "a relay agent is already running as process {pid}")
            }
            NotStarted::NoSidecar => write!(f, "the relay agent is missing from this install"),
            NotStarted::Failed(e) => write!(f, "the relay agent would not start: {e}"),
        }
    }
}

impl std::error::Error for NotStarted {}

type Waiting = Arc<Mutex<Answers>>;

/// Who is waiting to hear from the agent, and whether anything ever will.
///
/// One lock over both, so a request either goes on the list before the reader
/// empties it or sees that the reader has finished. Otherwise it could wait out
/// its whole patience for an answer nobody is left to give.
#[derive(Default)]
struct Answers {
    /// Answers still being waited on, by request id.
    waiting: HashMap<RequestId, mpsc::Sender<Result<(), NotAllowed>>>,
    /// Why the agent stopped, once its output has ended.
    ended: Option<String>,
}

/// How long a rate the agent reported is worth showing before it counts as no
/// news at all.
///
/// Three of the agent's own reporting intervals, which is the only number this
/// could be derived from rather than guessed at. The agent says how much it is
/// carrying every [`TRAFFIC_EVERY`] whether or not anything moved, so one late
/// report is a scheduler having a bad moment on a machine that is running a
/// game, and three in a row is the channel or the process rather than a quiet
/// relay.
///
/// It has to exist, and the reason is the whole point of the figure. A relay
/// that has stopped carrying anything reports a zero, and a sidecar that has
/// died reports nothing. Without this the second one would leave the last
/// healthy rate on screen for the rest of the game, which is the opposite of
/// what the pill is for.
const STALE_AFTER: Duration = TRAFFIC_EVERY.saturating_mul(3);

/// The last rate the agent reported, and when it said it.
///
/// The timestamp is not decoration. See [`STALE_AFTER`].
#[derive(Clone, Copy, Debug)]
struct Carrying {
    bytes_per_second: u64,
    /// Who the agent said it was carrying, or `None` from an agent built
    /// before it said.
    peers: Option<Peers>,
    said_at: Instant,
}

/// Who the relay is carrying, as the agent last counted them.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Peers {
    /// How many addresses coilbox has let through the relay, one per IP.
    pub let_through: usize,
    /// How many peer endpoints the relay has heard from within the engine's
    /// reconnect timeout.
    pub heard_from: usize,
}

/// The relay agent, as coilbox talks to it.
pub struct RelayAgent {
    /// The agent's stdin. Behind a lock because a request is one whole line and
    /// two half lines are not two requests.
    to_agent: Mutex<Box<dyn Write + Send>>,
    /// Request ids are ours to mint and nobody else's, so a counter is enough.
    next_id: AtomicU64,
    waiting: Waiting,
    /// What the relay last said it was carrying, for the in-game pill.
    ///
    /// Kept here rather than handed to the listener because the reader is a
    /// command somebody polls while a game is on, not something waiting for an
    /// event. Everything reading events is deciding whether there is a relay at
    /// all, and a rate says nothing about that.
    carrying: Arc<Mutex<Option<Carrying>>>,
}

impl RelayAgent {
    /// Start the sidecar for `battle` and take its control channel.
    ///
    /// Refuses to start a second one over a battle that is already being
    /// relayed, which is what somebody reopening coilbox mid-game hits. See
    /// [`crate::relay_sidecar`] for what that check can and cannot promise.
    ///
    /// `binary` comes from [`relay_sidecar::resolve_sidecar`] rather than
    /// being looked up here, so the one part that depends on where coilbox is
    /// installed stays out of the part that starts a process.
    ///
    /// The child is deliberately let go of. `std::process::Child` neither
    /// kills nor waits on drop, so nothing here holds the sidecar's life: it
    /// carries on when coilbox closes, which is the entire reason it is a
    /// separate process. On Windows that takes asking to leave the job object,
    /// which `command_that_outlives_us` does and issue #2033 explains.
    pub fn spawn(
        binary: &Path,
        battle: &Battle,
        run_file: &Path,
        on_event: impl Fn(Event) + Send + 'static,
    ) -> Result<RelayAgent, NotStarted> {
        if let Some(pid) = relay_sidecar::already_relaying(run_file) {
            return Err(NotStarted::AlreadyRelaying(pid));
        }

        // The sidecar creates the run file itself, but not the directory its
        // log has to be opened in, and that happens first.
        if let Some(parent) = run_file.parent() {
            std::fs::create_dir_all(parent).map_err(NotStarted::Failed)?;
        }
        let log =
            std::fs::File::create(relay_sidecar::log_path(run_file)).map_err(NotStarted::Failed)?;

        let mut command = coilbox_proc::command_that_outlives_us(binary);
        command.args(relay_sidecar::build_args(battle, run_file));
        if let Some(turn) = &battle.turn {
            command.env(relay_sidecar::PASSWORD_VAR, &turn.password);
        }
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::from(log))
            .spawn()
            .map_err(NotStarted::Failed)?;

        let to_agent = child.stdin.take().ok_or_else(no_pipe)?;
        let from_agent = child.stdout.take().ok_or_else(no_pipe)?;
        // Reaped on a thread of its own so a sidecar that exits while coilbox
        // is still running does not sit there as a zombie. If coilbox goes
        // first this thread goes with it and the OS takes over, which is the
        // case the sidecar is built for.
        std::thread::spawn(move || {
            let _ = child.wait();
        });

        Ok(RelayAgent::driving(from_agent, to_agent, on_event))
    }

    /// Tell the sidecar which process the engine is, so it knows the game is
    /// over once that process has gone.
    ///
    /// Sent as soon as coilbox has launched one, which is always after the
    /// sidecar started. Not waited on: the only failure that matters is not
    /// being able to write at all, which means the sidecar has gone, and a
    /// sidecar that never hears this still stops on its traffic backstop
    /// rather than leaking.
    pub fn watch_engine(&self, pid: u32) -> io::Result<()> {
        self.write(&Request::WatchEngine {
            id: self.next_id.fetch_add(1, Ordering::Relaxed),
            pid,
        })
    }

    /// Tell the sidecar to stop relaying and exit.
    ///
    /// Only for a relay that is provably carrying nothing, which in practice
    /// means a battle that was being opened and never opened. Every caller is
    /// on a path that runs before `remember_relay`, so the agent it stops was
    /// started by that same attempt seconds earlier and no engine has been
    /// launched into it. See the multiplayer plugin's `relay_host` for the argument in full.
    ///
    /// Not waited on for the same reason as [`RelayAgent::watch_engine`]: a
    /// sidecar that cannot be reached has already stopped.
    pub fn stop(&self) -> io::Result<()> {
        self.write(&Request::Stop {
            id: self.next_id.fetch_add(1, Ordering::Relaxed),
        })
    }

    /// Tell the sidecar the battle it was relaying has ended in the lobby.
    ///
    /// The counterpart to [`RelayAgent::stop`] for a battle that did open, and
    /// the difference between them is the whole of issue #2018. coilbox knows
    /// the battle has gone from the lobby. It does not know whether an engine
    /// is still playing through the relay, and a host who leaves a battle room
    /// mid-match has ended neither the game nor anybody else's connection to
    /// it. So this says what coilbox knows and leaves the decision to the
    /// sidecar, which is watching the engine and its own traffic.
    ///
    /// Sent before this handle is dropped, and worth sending rather than
    /// relying on the drop, because the sidecar reads a closed stdin as coilbox
    /// going away and would then hold its allocation for the four minutes of
    /// its traffic backstop. Told outright, a relay nobody ever played through
    /// goes at once.
    pub fn battle_over(&self) -> io::Result<()> {
        self.write(&Request::BattleOver {
            id: self.next_id.fetch_add(1, Ordering::Relaxed),
        })
    }

    /// Hand the sidecar a credential to sign its next allocation with.
    ///
    /// The lobby mints these with a lifetime and a game can run past it. That
    /// costs nothing while the allocation stays up, and costs the game the
    /// moment the relay has to be rebuilt on a credential the server judges
    /// afresh and refuses (issue #2092). This is what keeps that from
    /// happening, for as long as coilbox is open to send it.
    ///
    /// Not waited on, for the same reason as [`RelayAgent::watch_engine`]. The
    /// only answer worth acting on is the write failing, which means the sidecar
    /// has gone, and the multiplayer plugin's `relay_host::renewing` reads that from the return
    /// and stops.
    pub fn renew_credential(&self, turn: &Turn) -> io::Result<()> {
        self.write(&Request::RenewCredential {
            id: self.next_id.fetch_add(1, Ordering::Relaxed),
            server: turn.server.clone(),
            user: turn.user.clone(),
            password: turn.password.clone(),
        })
    }

    /// Drive an agent over its pipes.
    ///
    /// `from_agent` is its stdout and `to_agent` its stdin. Reading runs on a
    /// thread of its own, matching how this repo already reads a sidecar
    /// (`tauri-plugin-coilbox-downloads`, `run_sidecar_streaming`).
    ///
    /// `on_event` gets everything that is not an answer to a request and not
    /// the meter: [`Event::RelayOpen`] when a relay opens or is rebuilt at a
    /// new address (issue #2031), [`Event::RelayDown`] when there is not one,
    /// and [`Event::Stopping`] when the agent is exiting. Answers and
    /// [`Event::Traffic`] are consumed here and never reach it.
    ///
    /// Keeping the meter off the listener is deliberate rather than tidiness.
    /// It arrives every second for the life of the battle, and every listener
    /// in coilbox is watching for whether there is a relay at all: one of them
    /// waits for the first thing the agent says and treats anything unexpected
    /// as a refusal to open one. A heartbeat down that channel would be a
    /// battle that could not host.
    pub fn driving<R, W>(
        from_agent: R,
        to_agent: W,
        on_event: impl Fn(Event) + Send + 'static,
    ) -> RelayAgent
    where
        R: Read + Send + 'static,
        W: Write + Send + 'static,
    {
        let waiting: Waiting = Arc::default();
        let heard = Arc::clone(&waiting);
        let carrying: Arc<Mutex<Option<Carrying>>> = Arc::default();
        let metered = Arc::clone(&carrying);
        std::thread::spawn(move || read_events(from_agent, &heard, &metered, on_event));
        RelayAgent {
            to_agent: Mutex::new(Box::new(to_agent)),
            next_id: AtomicU64::new(1),
            waiting,
            carrying,
        }
    }

    /// How much the relay carried in the last second, or `None` when there is
    /// nothing worth saying.
    ///
    /// `None` covers an agent that has not reported yet, one whose reports have
    /// stopped arriving, and one that has exited, and they all mean the same
    /// thing to the caller: coilbox does not know, so it should say nothing
    /// rather than repeat what it last heard. `Some(0)` is the opposite and is
    /// a real answer: the relay is there and nothing is going through it.
    pub fn carrying(&self) -> Option<u64> {
        self.carrying_at(Instant::now())
    }

    /// The same, against a clock the caller names.
    ///
    /// Split out so the staleness rule can be asserted without a test that
    /// sleeps for the three seconds it takes to become true.
    fn carrying_at(&self, now: Instant) -> Option<u64> {
        self.fresh_at(now).map(|carrying| carrying.bytes_per_second)
    }

    /// Who the relay is carrying, on the same terms as [`RelayAgent::carrying`].
    /// Also `None` for an agent that reports a rate and no counts, which is one
    /// built before it counted.
    pub fn peers(&self) -> Option<Peers> {
        self.peers_at(Instant::now())
    }

    /// The same, against a clock the caller names.
    fn peers_at(&self, now: Instant) -> Option<Peers> {
        self.fresh_at(now)?.peers
    }

    /// The agent's last report, if it is recent enough to repeat.
    fn fresh_at(&self, now: Instant) -> Option<Carrying> {
        let carrying = (*self.carrying.lock().unwrap())?;
        (now.duration_since(carrying.said_at) < STALE_AFTER).then_some(carrying)
    }

    /// Let `ip` through the relay, and wait to hear that it worked.
    ///
    /// This is the one place coilbox says who is allowed into a relayed
    /// battle. See the note at the top of this module for why nothing calls it
    /// yet and what would.
    ///
    /// `patience` has to clear the agent's own worst case, which is the
    /// rebuild backoff it waits out when its allocation has been lost:
    /// `LONGEST_BACKOFF` in `coilbox-relay-agent`, 32 seconds, plus however
    /// long the new allocation takes to open. A shorter value turns a relay
    /// that is coming back into a join that failed. It is a parameter rather
    /// than a constant because the caller is the one with a budget: a host
    /// opening a battle can afford to wait and a mid-game join cannot.
    ///
    /// Blocking, because the answer is what the caller needs before it can let
    /// the player in.
    pub fn allow_joiner(&self, ip: IpAddr, patience: Duration) -> Result<(), NotAllowed> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (answered, answer) = mpsc::channel();
        {
            let mut answers = self.waiting.lock().unwrap();
            if let Some(why) = &answers.ended {
                return Err(NotAllowed::AgentGone(why.clone()));
            }
            answers.waiting.insert(id, answered);
        }

        // A failed write is still waited on. The pipe breaks because the agent
        // is exiting, and that closes its output too, so the reader is about to
        // hand over the reason it gave for stopping, which says far more than
        // the pipe's own error does.
        let asked = self.write(&Request::AllowPeer { id, ip });

        match answer.recv_timeout(patience) {
            Ok(outcome) => outcome,
            // The reader thread hands out the answer and drops the sender, so a
            // disconnect without an answer means the thread has gone, which is
            // the agent's stdout having closed.
            Err(RecvTimeoutError::Disconnected) => {
                Err(NotAllowed::AgentGone(CLOSED_WITHOUT_A_REASON.to_string()))
            }
            Err(RecvTimeoutError::Timeout) => {
                self.waiting.lock().unwrap().waiting.remove(&id);
                Err(match asked {
                    Ok(()) => NotAllowed::NoAnswer(patience),
                    Err(e) => NotAllowed::Unreachable(e),
                })
            }
        }
    }

    fn write(&self, request: &Request) -> io::Result<()> {
        let line = to_line(request);
        let mut out = self.to_agent.lock().unwrap();
        out.write_all(line.as_bytes())?;
        out.flush()
    }
}

/// Read the agent's stdout until it ends, answering whoever is waiting.
///
/// Ending is not an error. It is what coilbox sees when the agent exits, and
/// the important part is what happens next: everybody still waiting is told,
/// rather than being left to wait out their own deadline for an answer that is
/// never coming. So is the listener, with a [`Event::Stopping`] of our own if the
/// agent went without sending one, because a crash and a clean exit leave the
/// host's battle in the same state.
fn read_events<R: Read>(
    from_agent: R,
    waiting: &Waiting,
    carrying: &Mutex<Option<Carrying>>,
    on_event: impl Fn(Event),
) {
    let mut ending = CLOSED_WITHOUT_A_REASON.to_string();
    let mut said_it_was_stopping = false;
    for line in BufReader::new(from_agent).lines() {
        let line = match line {
            Ok(line) => line,
            Err(e) => {
                ending = format!("its output could not be read: {e}");
                break;
            }
        };
        if line.trim().is_empty() {
            continue;
        }
        let event = match read_event(&line) {
            Ok(event) => event,
            // An event from a newer agent than this coilbox. Nothing to answer
            // and nothing to do, and taking the channel down over it would be
            // far worse than not understanding one line.
            Err(_) => continue,
        };
        match event {
            Event::Done { id } => hand_over(waiting, id, Ok(())),
            Event::Failed { id, reason } => {
                hand_over(waiting, id, Err(NotAllowed::Refused(reason)))
            }
            Event::Traffic {
                bytes_per_second,
                let_through,
                heard_from,
            } => {
                *carrying.lock().unwrap() = Some(Carrying {
                    bytes_per_second,
                    peers: let_through
                        .zip(heard_from)
                        .map(|(let_through, heard_from)| Peers {
                            let_through,
                            heard_from,
                        }),
                    said_at: Instant::now(),
                });
            }
            Event::Stopping { ref reason } => {
                ending = reason.clone();
                said_it_was_stopping = true;
                on_event(event);
            }
            other => on_event(other),
        }
    }
    // Whatever the agent was doing, it is not doing it any more.
    let stranded: Vec<_> = {
        let mut answers = waiting.lock().unwrap();
        answers.ended = Some(ending.clone());
        answers.waiting.drain().collect()
    };
    for (_, answered) in stranded {
        let _ = answered.send(Err(NotAllowed::AgentGone(ending.clone())));
    }
    if !said_it_was_stopping {
        on_event(Event::Stopping { reason: ending });
    }
}

/// A piped stdio handle that was not there, which cannot happen after a spawn
/// that asked for one and succeeded.
fn no_pipe() -> NotStarted {
    NotStarted::Failed(io::Error::other(
        "the relay agent was spawned without pipes",
    ))
}

fn hand_over(waiting: &Waiting, id: RequestId, outcome: Result<(), NotAllowed>) {
    let answered = waiting.lock().unwrap().waiting.remove(&id);
    if let Some(answered) = answered {
        let _ = answered.send(outcome);
    }
}

#[cfg(test)]
mod tests {
    //! Real pipes rather than a mock of the agent, so what is under test is the
    //! bytes on the channel. The agent's own end is tested in its own crate,
    //! and issue #2025 puts the two together against a real coturn.

    use super::*;
    use std::net::Ipv4Addr;
    use std::sync::mpsc::Sender;

    /// How long a test waits for a thread to get round to something before
    /// deciding it never will. Generous next to a pipe write, and spent in full
    /// only when a test is about to fail.
    const PATIENCE: Duration = Duration::from_secs(5);

    fn joiner() -> IpAddr {
        IpAddr::V4(Ipv4Addr::new(198, 51, 100, 4))
    }

    /// A stand-in for the agent's stdout that a test feeds a line at a time.
    struct Scripted {
        say: Sender<Vec<u8>>,
    }

    impl Scripted {
        fn new() -> (Scripted, impl Read + Send + 'static) {
            let (say, heard) = mpsc::channel::<Vec<u8>>();
            (Scripted { say }, Spoken { heard, held: None })
        }

        fn line(&self, line: String) {
            let _ = self.say.send(line.into_bytes());
        }
    }

    /// The reading half of [`Scripted`]. A `Read` rather than a real pipe so a
    /// test can also close it, which is how the agent exiting is spelled here.
    struct Spoken {
        heard: mpsc::Receiver<Vec<u8>>,
        held: Option<std::vec::IntoIter<u8>>,
    }

    impl Read for Spoken {
        fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
            loop {
                if let Some(held) = &mut self.held {
                    let mut wrote = 0;
                    for slot in buf.iter_mut() {
                        match held.next() {
                            Some(byte) => {
                                *slot = byte;
                                wrote += 1;
                            }
                            None => break,
                        }
                    }
                    if wrote > 0 {
                        return Ok(wrote);
                    }
                    self.held = None;
                }
                match self.heard.recv() {
                    Ok(next) => self.held = Some(next.into_iter()),
                    // Every sender dropped, which is the agent's stdout closing.
                    Err(_) => return Ok(0),
                }
            }
        }
    }

    /// A stand-in for the agent's stdin that a test can read back.
    #[derive(Clone, Default)]
    struct Written(Arc<Mutex<Vec<u8>>>);

    impl Written {
        fn lines(&self) -> Vec<String> {
            String::from_utf8(self.0.lock().unwrap().clone())
                .expect("the channel is UTF-8")
                .lines()
                .map(str::to_string)
                .collect()
        }
    }

    impl Write for Written {
        fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(buf);
            Ok(buf.len())
        }

        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    /// A write that always fails, which is what a sidecar that has already
    /// exited looks like from here.
    struct Broken;

    impl Write for Broken {
        fn write(&mut self, _buf: &[u8]) -> io::Result<usize> {
            Err(io::Error::new(
                io::ErrorKind::BrokenPipe,
                "the agent has gone",
            ))
        }

        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    /// Answer whatever gets asked, so a test that cares about the answer does
    /// not have to hand-write the id.
    fn answering(written: Written, scripted: Arc<Scripted>, with: fn(RequestId) -> Event) {
        std::thread::spawn(move || {
            let deadline = std::time::Instant::now() + PATIENCE;
            while std::time::Instant::now() < deadline {
                if let Some(line) = written.lines().first() {
                    let asked: serde_json::Value =
                        serde_json::from_str(line).expect("a JSON request");
                    let id = asked["id"].as_u64().expect("a request carries its id");
                    scripted.line(to_line(&with(id)));
                    return;
                }
                std::thread::sleep(Duration::from_millis(5));
            }
        });
    }

    /// The whole point: coilbox names an address and the agent is told about it
    /// in the shape it reads.
    #[test]
    fn allowing_a_joiner_asks_the_agent_to_let_that_address_through() {
        let (scripted, reading) = Scripted::new();
        let scripted = Arc::new(scripted);
        let written = Written::default();
        let agent = RelayAgent::driving(reading, written.clone(), |_| {});

        answering(written.clone(), Arc::clone(&scripted), |id| Event::Done {
            id,
        });
        agent
            .allow_joiner(joiner(), PATIENCE)
            .expect("an agent that answered done let them through");

        assert_eq!(
            written.lines(),
            vec!["{\"type\":\"allowPeer\",\"id\":1,\"ip\":\"198.51.100.4\"}"]
        );
    }

    /// The two ways a battle ends are two different lines, and which one goes
    /// out decides whether a game in progress survives. `stop` is obeyed
    /// outright and `battleOver` is a fact the sidecar weighs against what it
    /// can see for itself, so sending the wrong one is the difference between a
    /// tidy exit and cutting off every player in a match.
    #[test]
    fn ending_a_battle_and_stopping_a_relay_are_different_lines() {
        let (scripted, reading) = Scripted::new();
        let written = Written::default();
        let agent = RelayAgent::driving(reading, written.clone(), |_| {});

        agent.battle_over().expect("the channel takes a request");
        agent.stop().expect("the channel takes a request");

        assert_eq!(
            written.lines(),
            vec![
                "{\"type\":\"battleOver\",\"id\":1}",
                "{\"type\":\"stop\",\"id\":2}",
            ]
        );
        drop(scripted);
    }

    /// A join that cannot be allowed through has to fail with the agent's own
    /// reason. Anything vaguer and the host is left guessing at a battle nobody
    /// can enter.
    #[test]
    fn a_refusal_carries_the_agents_reason_back_to_the_caller() {
        let (scripted, reading) = Scripted::new();
        let scripted = Arc::new(scripted);
        let written = Written::default();
        let agent = RelayAgent::driving(reading, written.clone(), |_| {});

        answering(written.clone(), Arc::clone(&scripted), |id| Event::Failed {
            id,
            reason: "the TURN allocation is gone".to_string(),
        });
        let refused = agent
            .allow_joiner(joiner(), PATIENCE)
            .expect_err("an agent that answered failed did not let them through");

        assert!(
            refused.to_string().contains("the TURN allocation is gone"),
            "the reason has to survive as far as the caller, got: {refused}"
        );
    }

    /// The failure this whole issue is about, on this side of the channel: an
    /// agent that has stopped must not leave a join hanging until somebody
    /// gives up on it.
    #[test]
    fn an_agent_that_stops_fails_the_join_instead_of_leaving_it_waiting() {
        let (scripted, reading) = Scripted::new();
        let written = Written::default();
        let agent = RelayAgent::driving(reading, written, |_| {});

        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(20));
            scripted.line(to_line(&Event::Stopping {
                reason: "the TURN credential was refused".to_string(),
            }));
            // Dropping the sender closes the agent's stdout, which is what an
            // exiting process does.
        });

        let stranded = agent
            .allow_joiner(joiner(), PATIENCE)
            .expect_err("an agent that has gone cannot let anybody through");
        assert!(
            stranded
                .to_string()
                .contains("the TURN credential was refused"),
            "the reason the agent gave for stopping is the reason the join failed, got: {stranded}"
        );
    }

    /// An agent that is there but says nothing has to give up rather than
    /// holding the caller open, since the caller is a host waiting to admit
    /// somebody.
    #[test]
    fn an_agent_that_says_nothing_gives_up_rather_than_holding_the_caller() {
        let (scripted, reading) = Scripted::new();
        let written = Written::default();
        let agent = RelayAgent::driving(reading, written, |_| {});

        let waited = Duration::from_millis(50);
        let quiet = agent
            .allow_joiner(joiner(), waited)
            .expect_err("an agent that never answered did not let them through");
        assert!(matches!(quiet, NotAllowed::NoAnswer(_)), "got: {quiet}");
        drop(scripted);
    }

    /// What a host hit on Windows: the agent was exiting, so the write failed
    /// with "the pipe is being closed", and that was all they were told. The
    /// reason it gave for stopping is what they need.
    #[test]
    fn a_failed_write_reports_why_the_agent_stopped_rather_than_the_pipe_error() {
        let (scripted, reading) = Scripted::new();
        let agent = RelayAgent::driving(reading, Broken, |_| {});

        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(20));
            scripted.line(to_line(&Event::Stopping {
                reason: "the TURN credential was refused".to_string(),
            }));
        });

        let stranded = agent
            .allow_joiner(joiner(), PATIENCE)
            .expect_err("an agent that has gone cannot let anybody through");
        assert!(
            matches!(&stranded, NotAllowed::AgentGone(why) if why == "the TURN credential was refused"),
            "got: {stranded}"
        );
    }

    /// The same, when the agent had already gone by the time anybody asked. The
    /// reader has finished, so nothing is left to hand over an answer, and the
    /// join must not wait out its patience for one.
    #[test]
    fn asking_an_agent_that_has_already_gone_fails_at_once_with_its_reason() {
        let (scripted, reading) = Scripted::new();
        let (saw, seen) = mpsc::channel();
        let agent = RelayAgent::driving(reading, Broken, move |event| {
            let _ = saw.send(event);
        });
        scripted.line(to_line(&Event::Stopping {
            reason: "the TURN credential was refused".to_string(),
        }));
        drop(scripted);
        seen.recv_timeout(PATIENCE)
            .expect("the agent said stopping");
        // The reader tells the listener before it has finished, so this is the
        // other side of that moment.
        let started = Instant::now();
        let stranded = agent
            .allow_joiner(joiner(), PATIENCE)
            .expect_err("an agent that has gone cannot let anybody through");

        assert!(
            matches!(&stranded, NotAllowed::AgentGone(why) if why == "the TURN credential was refused"),
            "got: {stranded}"
        );
        assert!(
            started.elapsed() < PATIENCE,
            "the join waited out its patience on a reader that had finished"
        );
    }

    /// The fallback, for a pipe that broke while the agent's output stayed open.
    /// Nothing says why, so the pipe's own error is all there is.
    #[test]
    fn a_broken_pipe_with_no_reason_behind_it_reports_the_pipe() {
        let (scripted, reading) = Scripted::new();
        let agent = RelayAgent::driving(reading, Broken, |_| {});

        let unreachable = agent
            .allow_joiner(joiner(), Duration::from_millis(50))
            .expect_err("a broken pipe lets nobody through");
        assert!(
            matches!(unreachable, NotAllowed::Unreachable(_)),
            "got: {unreachable}"
        );
        drop(scripted);
    }

    /// An agent that crashes says nothing on its way out. The listener still has
    /// to hear, or a host goes on advertising a battle nobody can join.
    #[test]
    fn an_agent_that_dies_silently_still_tells_the_listener_it_stopped() {
        let (scripted, reading) = Scripted::new();
        let (saw, seen) = mpsc::channel();
        let _agent = RelayAgent::driving(reading, Written::default(), move |event| {
            let _ = saw.send(event);
        });

        drop(scripted);

        match seen.recv_timeout(PATIENCE) {
            Ok(Event::Stopping { reason }) => assert_eq!(reason, CLOSED_WITHOUT_A_REASON),
            other => panic!("expected the agent to be reported stopped, got: {other:?}"),
        }
    }

    /// One stop is one message, so an agent that said why is not reported a
    /// second time when its output then ends.
    #[test]
    fn an_agent_that_said_why_it_stopped_is_only_reported_once() {
        let (scripted, reading) = Scripted::new();
        let (saw, seen) = mpsc::channel();
        let _agent = RelayAgent::driving(reading, Written::default(), move |event| {
            let _ = saw.send(event);
        });

        scripted.line(to_line(&Event::Stopping {
            reason: "the TURN credential was refused".to_string(),
        }));
        drop(scripted);

        assert!(matches!(
            seen.recv_timeout(PATIENCE),
            Ok(Event::Stopping { .. })
        ));
        assert!(
            matches!(
                seen.recv_timeout(PATIENCE),
                Err(RecvTimeoutError::Disconnected)
            ),
            "the reader has to finish without saying anything else"
        );
    }

    /// Everything that is not an answer goes to the listener, which is how the
    /// relayed address reaches whatever is advertising the battle, both the
    /// first time and after a rebuild.
    #[test]
    fn a_relay_address_reaches_the_listener_every_time_one_opens() {
        let (scripted, reading) = Scripted::new();
        let (saw, seen) = mpsc::channel();
        let _agent = RelayAgent::driving(reading, Written::default(), move |event| {
            let _ = saw.send(event);
        });

        for port in [41641u16, 41642] {
            scripted.line(to_line(&Event::RelayOpen {
                addr: (Ipv4Addr::new(198, 51, 100, 7), port).into(),
                over_tls: false,
            }));
        }

        for port in [41641u16, 41642] {
            assert_eq!(
                seen.recv_timeout(PATIENCE).expect("an event arrived"),
                Event::RelayOpen {
                    addr: (Ipv4Addr::new(198, 51, 100, 7), port).into(),
                    over_tls: false,
                }
            );
        }
    }

    /// Wait for the reading thread to have taken a line off the channel and
    /// filed the rate in it.
    fn eventually_carrying(agent: &RelayAgent) -> Option<u64> {
        let deadline = std::time::Instant::now() + PATIENCE;
        while std::time::Instant::now() < deadline {
            if let Some(carrying) = agent.carrying() {
                return Some(carrying);
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        None
    }

    /// The pill's whole supply, on this side of the channel: the agent says a
    /// rate and coilbox can read it back.
    #[test]
    fn the_rate_the_agent_reports_is_the_one_coilbox_reads_back() {
        let (scripted, reading) = Scripted::new();
        let agent = RelayAgent::driving(reading, Written::default(), |_| {});

        assert_eq!(
            agent.carrying(),
            None,
            "an agent that has not reported yet has nothing to show, and a zero here would \
             read as a relay that had stopped"
        );

        scripted.line(to_line(&Event::Traffic {
            bytes_per_second: 41_984,
            let_through: None,
            heard_from: None,
        }));
        assert_eq!(eventually_carrying(&agent), Some(41_984));

        // And a later report replaces it rather than adding to it, because the
        // figure is what is going through the relay now.
        scripted.line(to_line(&Event::Traffic {
            bytes_per_second: 0,
            let_through: None,
            heard_from: None,
        }));
        let deadline = std::time::Instant::now() + PATIENCE;
        while agent.carrying() != Some(0) {
            assert!(
                std::time::Instant::now() < deadline,
                "a relay that stopped carrying anything has to replace the last rate, or the \
                 pill shows a healthy number for the rest of the game"
            );
            std::thread::sleep(Duration::from_millis(5));
        }
        drop(scripted);
    }

    /// The failure the timestamp exists to prevent. A sidecar that dies stops
    /// reporting, and a figure with no expiry would sit on screen saying the
    /// relay was fine for as long as the game ran.
    #[test]
    fn a_rate_nobody_has_repeated_stops_being_shown() {
        let (scripted, reading) = Scripted::new();
        let agent = RelayAgent::driving(reading, Written::default(), |_| {});

        scripted.line(to_line(&Event::Traffic {
            bytes_per_second: 41_984,
            let_through: None,
            heard_from: None,
        }));
        assert_eq!(eventually_carrying(&agent), Some(41_984));

        assert_eq!(
            agent.carrying_at(std::time::Instant::now() + STALE_AFTER),
            None,
            "a rate nothing has repeated is no news, and showing it would be coilbox vouching \
             for a sidecar it has not heard from"
        );
        drop(scripted);
    }

    /// The panel's supply beside the rate: who the agent said it was carrying,
    /// read back as it was said, and gone once the report is stale.
    #[test]
    fn who_the_agent_says_it_is_carrying_is_read_back_and_goes_stale() {
        let (scripted, reading) = Scripted::new();
        let agent = RelayAgent::driving(reading, Written::default(), |_| {});

        scripted.line(to_line(&Event::Traffic {
            bytes_per_second: 41_984,
            let_through: Some(3),
            heard_from: Some(2),
        }));
        assert_eq!(eventually_carrying(&agent), Some(41_984));
        assert_eq!(
            agent.peers(),
            Some(Peers {
                let_through: 3,
                heard_from: 2,
            })
        );
        assert_eq!(
            agent.peers_at(std::time::Instant::now() + STALE_AFTER),
            None,
            "counts nothing has repeated are no news, the same as the rate"
        );
        drop(scripted);
    }

    /// An agent from before the counts existed still reports a rate, and the
    /// counts read as not known rather than as nobody.
    #[test]
    fn an_agent_that_does_not_count_has_a_rate_and_no_counts() {
        let (scripted, reading) = Scripted::new();
        let agent = RelayAgent::driving(reading, Written::default(), |_| {});

        scripted.line(to_line(&Event::Traffic {
            bytes_per_second: 41_984,
            let_through: None,
            heard_from: None,
        }));
        assert_eq!(eventually_carrying(&agent), Some(41_984));
        assert_eq!(agent.peers(), None);
        drop(scripted);
    }

    /// The meter must not reach the listener. Every listener in coilbox is
    /// working out whether there is a relay at all, and `relay_host::waiting_on`
    /// treats what it hears as the agent's verdict on that. A rate arriving
    /// there once a second would be a battle that could not host.
    #[test]
    fn the_meter_does_not_reach_the_listener_watching_for_a_relay() {
        let (scripted, reading) = Scripted::new();
        let (saw, seen) = mpsc::channel();
        let agent = RelayAgent::driving(reading, Written::default(), move |event| {
            let _ = saw.send(event);
        });

        scripted.line(to_line(&Event::Traffic {
            bytes_per_second: 41_984,
            let_through: None,
            heard_from: None,
        }));
        // Read back through `carrying` rather than by sleeping, so the rate has
        // certainly been handled by the time the listener is asked about it.
        assert_eq!(eventually_carrying(&agent), Some(41_984));

        scripted.line(to_line(&Event::RelayOpen {
            addr: (Ipv4Addr::new(198, 51, 100, 7), 41641).into(),
            over_tls: false,
        }));
        assert_eq!(
            seen.recv_timeout(PATIENCE).expect("an event arrived"),
            Event::RelayOpen {
                addr: (Ipv4Addr::new(198, 51, 100, 7), 41641).into(),
                over_tls: false,
            },
            "the first thing the listener hears has to be the relay, not the meter"
        );
        drop(scripted);
    }

    /// An event from a newer agent than this coilbox is ignored, not fatal. The
    /// name here is deliberately one no agent sends: `traffic` is a real event
    /// now, so asking the question with it would stop asking it.
    #[test]
    fn an_event_this_coilbox_does_not_know_does_not_break_the_channel() {
        let (scripted, reading) = Scripted::new();
        let scripted = Arc::new(scripted);
        let written = Written::default();
        let agent = RelayAgent::driving(reading, written.clone(), |_| {});

        scripted.line("{\"type\":\"trafficSoFar\",\"bytes\":9001}\n".to_string());
        answering(written, Arc::clone(&scripted), |id| Event::Done { id });

        agent
            .allow_joiner(joiner(), PATIENCE)
            .expect("the unknown event was stepped over, not tripped on");
    }
}
