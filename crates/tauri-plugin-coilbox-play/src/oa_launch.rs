//! Starting Open Annihilation and reading what it says about itself (issue
//! #4944).
//!
//! Open Annihilation (OA) is started with `--status-stdout`, which makes it
//! write one JSON object per line to standard output: a `hello` line first, then
//! one line each for a screen change, the match starting or ending, the game
//! being over, and the process leaving. Each line becomes an [`OaEvent`] on the
//! channel the frontend gave the launch command.
//!
//! The program is spawned directly. `open -a` would lose both the arguments of a
//! second start and the stream.
//!
//! OA refuses an option or a launch by printing one line starting
//! `open-annihilation: ` on standard error and exiting with status 1 or 2 before
//! a window opens. That line is the error the launch command answers when the
//! process ends before `hello`. OA also refuses a player name over 16
//! characters, a game name over 16 and a password over 10. Coilbox does not
//! repeat those checks, so OA's own refusal is what the player reads.

use crate::{answer_once, launch_result, oa, ExitOutcome, LaunchRequests, Reply, POLL_INTERVAL};
use picoframe_core::CliResult;
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{ipc::Channel, State};

/// The running Open Annihilation, keyed by the frontend's run id like the
/// Recoil registry. OA's discovery port is one per machine, so this holds at
/// most one entry. A launch removes its own entry when the process exits.
///
/// This is the same Rust type as the engine's `RunRegistry`, so Tauri manages
/// one map for both, and engine runs are in it too. [`oa_runs`] tells an OA run
/// apart by its [`OaFollows`] entry.
pub(crate) type OaRegistry = Arc<Mutex<HashMap<String, Child>>>;

/// Where a run's status lines go: the channel of the page that is following it.
pub(crate) type Sink = Box<dyn Fn(&OaEvent) + Send>;

/// One OA run's status lines so far, and the page they go to.
pub(crate) struct Follow {
    events: Vec<OaEvent>,
    sink: Sink,
}

/// Every OA run started this session, by run id (issue #6231).
///
/// A reload kills the channel the launch was given, and the page's record of
/// the run goes with it. The new page follows the run with
/// [`play_oa_follow`], which hands it every line OA has sent so far and every
/// line after. An entry stays after OA exits, as the launch's answer does in
/// [`crate::requests`], so a page that reloads as OA closes still gets the last
/// lines. OA sends a line per screen change or match event, so this stays small.
pub(crate) type OaFollows = Arc<Mutex<HashMap<String, Follow>>>;

/// Keep `event` for `run_id` and send it to the page following the run.
fn follow_send(follows: &OaFollows, run_id: &str, event: OaEvent) {
    if let Some(follow) = follows.lock().unwrap().get_mut(run_id) {
        (follow.sink)(&event);
        follow.events.push(event);
    }
}

/// Send `run_id`'s lines to `sink` from now on, after every line it has sent
/// so far. Both happen under one hold of the lock, so no line can arrive
/// between the two and be missed or sent twice. False for a run id this session
/// has not started.
fn follow_swap(follows: &OaFollows, run_id: &str, sink: Sink) -> bool {
    let mut follows = follows.lock().unwrap();
    let Some(follow) = follows.get_mut(run_id) else {
        return false;
    };
    for event in &follow.events {
        sink(event);
    }
    follow.sink = sink;
    true
}

/// The live runs in `reg` that are OA runs, when `oa` is true, or engine runs.
fn live_runs_of(reg: &OaRegistry, follows: &OaFollows, oa: bool) -> Vec<String> {
    let follows = follows.lock().unwrap();
    crate::live_runs(reg)
        .into_iter()
        .filter(|run_id| follows.contains_key(run_id) == oa)
        .collect()
}

/// The OA runs whose process is still up.
pub(crate) fn oa_runs(reg: &OaRegistry, follows: &OaFollows) -> Vec<String> {
    live_runs_of(reg, follows, true)
}

/// Every OA run this session has launched, whether or not it is still up.
fn started_runs(follows: &OaFollows) -> Vec<String> {
    follows.lock().unwrap().keys().cloned().collect()
}

/// The engine runs whose process is still up.
pub(crate) fn engine_runs(reg: &OaRegistry, follows: &OaFollows) -> Vec<String> {
    live_runs_of(reg, follows, false)
}

/// [`run_blocking`] with its lines kept in `follows`, so a page can follow the
/// run after a reload.
fn launch_following(
    bin: &Path,
    args: &[String],
    run_id: &str,
    reg: &OaRegistry,
    follows: &OaFollows,
    sink: Sink,
) -> Result<Option<ExitOutcome>, String> {
    follows.lock().unwrap().insert(
        run_id.to_string(),
        Follow {
            events: Vec::new(),
            sink,
        },
    );
    run_blocking(bin, args, run_id, reg, |event| {
        follow_send(follows, run_id, event)
    })
}

fn channel_sink(channel: Channel<OaEvent>) -> Sink {
    Box::new(move |event| {
        let _ = channel.send(event.clone());
    })
}

const STATUS_FLAG: &str = "--status-stdout";

/// What OA's refusal line on standard error starts with.
const REFUSAL_PREFIX: &str = "open-annihilation: ";

/// How long to wait for standard error to close once the process has said it is
/// leaving. OA's own output is already in the pipe by then, so this only covers
/// the reader thread catching up, or a child process of OA holding the pipe
/// open. It is not a measured value. Running out costs the refusal line, and the
/// room then shows its fixed sentence.
const STDERR_WAIT: Duration = Duration::from_secs(2);

/// The fields every status line after `hello` carries, passed on as OA wrote
/// them. They are numbers, but coilbox does not need to know which kind.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Stamp {
    seq: Value,
    frame: Value,
    tick: Value,
}

/// One line of OA's status stream. Fields coilbox has no use for yet stay in
/// `rest` and reach the frontend unchanged, so a field OA adds later is not
/// lost on the way. `game_over` carries what the results page needs: its
/// `results` and, in `rest`, `outcome`, `winner` and whatever else OA reports.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum OaEvent {
    Hello {
        version: String,
        pid: u64,
        #[serde(flatten)]
        rest: Map<String, Value>,
    },
    Screen {
        #[serde(flatten)]
        stamp: Stamp,
        name: String,
        #[serde(flatten)]
        rest: Map<String, Value>,
    },
    /// `change` is `started` or `ended`. It is not narrowed to those two so a
    /// third value does not turn the line into something unreadable.
    Match {
        #[serde(flatten)]
        stamp: Stamp,
        change: String,
        #[serde(flatten)]
        rest: Map<String, Value>,
    },
    GameOver {
        #[serde(flatten)]
        stamp: Stamp,
        results: Vec<Value>,
        #[serde(flatten)]
        rest: Map<String, Value>,
    },
    /// `reason` is one of `game-ended`, `left`, `connection-lost`, `quit` and
    /// `refused`. A refusal after the stream began also has `code` in `rest`,
    /// and coilbox adds `message` there: the text of OA's refusal line on
    /// standard error, without its `open-annihilation: ` prefix, when there was
    /// one.
    Exit {
        #[serde(flatten)]
        stamp: Stamp,
        reason: String,
        #[serde(flatten)]
        rest: Map<String, Value>,
    },
    /// A line with an `event` coilbox does not know, or a known one whose
    /// fields were not the expected kind. The stream carries on.
    Unknown {
        event: String,
        #[serde(flatten)]
        stamp: Stamp,
        #[serde(flatten)]
        rest: Map<String, Value>,
    },
    /// A line that was not a JSON object with an `event`. OA writes nothing else
    /// to standard output, so seeing one means something is wrong.
    Unreadable { line: String },
}

/// Remove `key` from `map` only when it holds a string, so a field of the wrong
/// kind stays in the map for the event that falls back to [`OaEvent::Unknown`].
fn take_string(map: &mut Map<String, Value>, key: &str) -> Option<String> {
    if !matches!(map.get(key), Some(Value::String(_))) {
        return None;
    }
    match map.remove(key) {
        Some(Value::String(s)) => Some(s),
        _ => None,
    }
}

/// Turn one line of standard output into an event. `first` is true for the
/// first line, the only one that can be `hello`, which also passes when it has
/// no `event` field because only its `version` and `pid` are documented.
pub(crate) fn parse_line(text: &str, first: bool) -> OaEvent {
    let unreadable = || OaEvent::Unreadable {
        line: text.to_string(),
    };
    let Ok(Value::Object(mut map)) = serde_json::from_str::<Value>(text) else {
        return unreadable();
    };
    let event = match map.remove("event") {
        Some(Value::String(event)) => Some(event),
        None => None,
        Some(_) => return unreadable(),
    };

    if first && event.as_deref().is_none_or(|e| e == "hello") {
        let pid = map.get("pid").and_then(Value::as_u64);
        if let (Some(pid), Some(version)) = (pid, take_string(&mut map, "version")) {
            map.remove("pid");
            return OaEvent::Hello {
                version,
                pid,
                rest: map,
            };
        }
    }

    let Some(event) = event else {
        return unreadable();
    };
    let mut field = |key: &str| map.remove(key).unwrap_or(Value::Null);
    let stamp = Stamp {
        seq: field("seq"),
        frame: field("frame"),
        tick: field("tick"),
    };
    match event.as_str() {
        "screen" => {
            if let Some(name) = take_string(&mut map, "name") {
                return OaEvent::Screen {
                    stamp,
                    name,
                    rest: map,
                };
            }
        }
        "match" => {
            if let Some(change) = take_string(&mut map, "change") {
                return OaEvent::Match {
                    stamp,
                    change,
                    rest: map,
                };
            }
        }
        "game_over" => {
            if matches!(map.get("results"), Some(Value::Array(_))) {
                if let Some(Value::Array(results)) = map.remove("results") {
                    return OaEvent::GameOver {
                        stamp,
                        results,
                        rest: map,
                    };
                }
            }
        }
        "exit" => {
            if let Some(reason) = take_string(&mut map, "reason") {
                return OaEvent::Exit {
                    stamp,
                    reason,
                    rest: map,
                };
            }
        }
        _ => {}
    }
    OaEvent::Unknown {
        event,
        stamp,
        rest: map,
    }
}

/// What standard error said, kept without storing all of it: the first refusal
/// line, and the last line of any kind for a program that fails some other way.
#[derive(Clone, Default)]
struct StderrNotes {
    refusal: Option<String>,
    last: Option<String>,
}

/// Standard error being read on its own thread. The notes fill in as lines
/// arrive, so a wait that runs out still has whatever came before.
struct StderrReader {
    notes: Arc<Mutex<StderrNotes>>,
    /// Disconnects when the thread has read to the end.
    done: Receiver<()>,
    gave_up: bool,
}

impl StderrReader {
    /// Drain `stderr` on a new thread. It is always drained, because a program
    /// that fills the pipe stops writing and would never exit.
    fn start(stderr: impl Read + Send + 'static) -> Self {
        let notes = Arc::new(Mutex::new(StderrNotes::default()));
        let (finished, done) = mpsc::channel::<()>();
        let shared = notes.clone();
        std::thread::spawn(move || {
            read_stderr(stderr, &shared);
            drop(finished);
        });
        StderrReader {
            notes,
            done,
            gave_up: false,
        }
    }

    /// What standard error has said, after waiting up to [`STDERR_WAIT`] for it
    /// to close. Once a wait has run out, later calls do not wait again.
    fn notes(&mut self) -> StderrNotes {
        if !self.gave_up {
            // The sender never sends, so the only answers are a close or a timeout.
            if let Err(RecvTimeoutError::Timeout) = self.done.recv_timeout(STDERR_WAIT) {
                self.gave_up = true;
            }
        }
        self.notes.lock().unwrap().clone()
    }
}

/// Read standard error to its end into `notes`.
fn read_stderr(stderr: impl Read, notes: &Mutex<StderrNotes>) {
    for line in BufReader::new(stderr).split(b'\n') {
        let Ok(bytes) = line else { break };
        let text = String::from_utf8_lossy(&bytes);
        let text = text.trim();
        if text.is_empty() {
            continue;
        }
        let mut notes = notes.lock().unwrap();
        if notes.refusal.is_none() {
            if let Some(reason) = text.strip_prefix(REFUSAL_PREFIX) {
                notes.refusal = Some(reason.to_string());
            }
        }
        notes.last = Some(text.to_string());
    }
}

/// What the launch answers when the process ended before `hello` without
/// success: OA's refusal line, else the last thing it said, else the status.
fn failure_before_hello(notes: StderrNotes, outcome: &ExitOutcome) -> String {
    notes
        .refusal
        .or(notes.last)
        .unwrap_or_else(|| match (outcome.code, outcome.signal) {
            (Some(code), _) => {
                format!("Open Annihilation exited with status {code} before it started.")
            }
            (None, Some(signal)) => {
                format!("Open Annihilation was stopped by signal {signal} before it started.")
            }
            (None, None) => "Open Annihilation ended before it started.".to_string(),
        })
}

/// Spawn OA and pass each status line to `on_event` until the process ends.
///
/// Answers `Ok(None)` when [`cancel`] ended it, as the Recoil launch does, and
/// the exit status otherwise. A process that ends without success before it
/// said `hello` is an error carrying OA's refusal line. Runs on a blocking
/// thread.
pub(crate) fn run_blocking(
    bin: &Path,
    args: &[String],
    run_id: &str,
    reg: &OaRegistry,
    mut on_event: impl FnMut(OaEvent),
) -> Result<Option<ExitOutcome>, String> {
    // The check and the insert share one hold of the lock, so two starts that
    // arrive together cannot both pass.
    let (stdout, mut stderr) = {
        let mut map = reg.lock().unwrap();
        if !map.is_empty() {
            // The registry holds engine games too, so this names neither.
            return Err("A game is already running.".to_string());
        }
        let mut cmd = coilbox_proc::host_command(bin);
        cmd.args(args);
        if !args.iter().any(|a| a == STATUS_FLAG) {
            cmd.arg(STATUS_FLAG);
        }
        cmd.stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let mut child = cmd
            .spawn()
            .map_err(|e| format!("failed to launch Open Annihilation: {e}"))?;
        let stdout = child.stdout.take().expect("stdout was piped");
        let stderr = child.stderr.take().expect("stderr was piped");
        map.insert(run_id.to_string(), child);
        (stdout, StderrReader::start(stderr))
    };

    let mut seen_a_line = false;
    let mut said_hello = false;
    for line in BufReader::new(stdout).split(b'\n') {
        let Ok(bytes) = line else { break };
        let text = String::from_utf8_lossy(&bytes);
        let text = text.trim();
        if text.is_empty() {
            continue;
        }
        let mut event = parse_line(text, !seen_a_line);
        seen_a_line = true;
        // A refusal's words are on standard error, which this thread has not
        // read. The event is held until that closes, within a bound, so the
        // frontend gets the words with it.
        if let OaEvent::Exit { reason, rest, .. } = &mut event {
            if reason == "refused" {
                if let Some(message) = stderr.notes().refusal {
                    rest.entry("message").or_insert(Value::String(message));
                }
            }
        }
        said_hello |= matches!(event, OaEvent::Hello { .. });
        on_event(event);
    }

    // Standard output closes when the process ends, so this is normally one
    // check. The registry entry stays until then so a cancel can still find it.
    let outcome = loop {
        let exited = {
            let mut map = reg.lock().unwrap();
            match map.get_mut(run_id) {
                Some(child) => match child.try_wait().map_err(|e| e.to_string())? {
                    Some(status) => {
                        map.remove(run_id);
                        Some(ExitOutcome::from_status(&status))
                    }
                    None => None,
                },
                None => return Ok(None),
            }
        };
        if let Some(outcome) = exited {
            break outcome;
        }
        std::thread::sleep(POLL_INTERVAL);
    };

    if !said_hello && (outcome.code != Some(0)) {
        return Err(failure_before_hello(stderr.notes(), &outcome));
    }
    Ok(Some(outcome))
}

/// End the OA that `run_id` started. Answers whether there was one.
pub(crate) fn cancel(reg: &OaRegistry, run_id: &str) -> bool {
    let child = reg.lock().unwrap().remove(run_id);
    match child {
        Some(mut child) => {
            let _ = child.kill();
            let _ = child.wait();
            true
        }
        None => false,
    }
}

/// `play_oa_launch` starts the Open Annihilation program at `executable` with
/// `args`, always adding `--status-stdout`, and sends each line of its status
/// stream down `on_event`. It resolves when the process exits, as
/// `play_launch` does, with `exitCode` and `signal` both null when
/// `play_oa_cancel` ended it.
///
/// It is refused while another Open Annihilation runs, because its discovery
/// port is one per machine. It rejects with OA's own words when OA refuses an
/// option before it opens a window.
///
/// A request Tauri sends again after a reload gets the first request's answer
/// and starts nothing (issue #6231).
#[tauri::command]
pub async fn play_oa_launch(
    reg: State<'_, OaRegistry>,
    follows: State<'_, OaFollows>,
    requests: State<'_, LaunchRequests>,
    executable: String,
    args: Vec<String>,
    run_id: String,
    on_event: Channel<OaEvent>,
) -> Reply {
    let id = run_id.clone();
    let (reg, follows) = (reg.inner().clone(), follows.inner().clone());
    answer_once(requests.inner(), &id, || async move {
        let bin = PathBuf::from(&executable);
        if !bin.is_file() {
            return Ok(CliResult::err(format!(
                "Open Annihilation not found: {executable}"
            )));
        }
        let result = tauri::async_runtime::spawn_blocking(move || {
            // The stored path may have gone stale since the player chose it, and
            // running it would otherwise start whatever is there now.
            oa::check_with_default_wait(&bin)?;
            launch_following(&bin, &args, &run_id, &reg, &follows, channel_sink(on_event))
        })
        .await;
        Ok(launch_result(result))
    })
    .await
}

/// `play_oa_status` lists the Open Annihilation runs whose process is up, as
/// `play_status` does for engines, and in `started` every run this session has
/// launched, ended or not. A page that has reloaded asks this before it starts
/// OA, and follows a run it holds a record of if it is in `started`: one that
/// ended during the reload still has its last lines and its end to hand over.
#[tauri::command]
pub async fn play_oa_status(
    reg: State<'_, OaRegistry>,
    follows: State<'_, OaFollows>,
) -> Result<CliResult, ()> {
    Ok(CliResult::ok(json!({
        "runs": oa_runs(&reg, &follows),
        "started": started_runs(&follows),
    })))
}

/// The page that follows `run_id` from now on gets its lines on `sink`, every
/// one sent so far first. Answers what the launch answers, once OA has exited.
async fn follow(follows: &OaFollows, requests: &LaunchRequests, run_id: &str, sink: Sink) -> Reply {
    if !follow_swap(follows, run_id, sink) {
        return Ok(CliResult::err(
            "no Open Annihilation was started with that id",
        ));
    }
    requests.answer_of(run_id).await.unwrap_or_else(|| {
        Ok(CliResult::err(
            "the Open Annihilation launch ended without an answer",
        ))
    })
}

/// `play_oa_follow` sends the status lines of the Open Annihilation `run_id`
/// started down `on_event` instead of the channel its launch was given, every
/// line so far first. It resolves as `play_oa_launch` does for that run. This
/// is how a page that has reloaded picks up the run (issue #6231).
#[tauri::command]
pub async fn play_oa_follow(
    follows: State<'_, OaFollows>,
    requests: State<'_, LaunchRequests>,
    run_id: String,
    on_event: Channel<OaEvent>,
) -> Reply {
    follow(
        follows.inner(),
        requests.inner(),
        &run_id,
        channel_sink(on_event),
    )
    .await
}

/// `play_oa_cancel` ends the Open Annihilation a launch started, by run id. The
/// launch resolves shortly after.
#[tauri::command]
pub async fn play_oa_cancel(reg: State<'_, OaRegistry>, run_id: String) -> Result<CliResult, ()> {
    let cancelled = cancel(&reg, &run_id);
    Ok(CliResult::ok(json!({ "cancelled": cancelled })))
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    use std::sync::mpsc;
    use std::time::Duration;

    const A_FEW_SECONDS: Duration = Duration::from_secs(10);

    /// A folder for one test's stand-in programs, removed on drop.
    struct Dir(PathBuf);

    impl Dir {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir()
                .join(format!("coilbox-oa-launch-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            Dir(dir)
        }

        /// A shell script standing in for OA, with its execute bit.
        fn program(&self, name: &str, body: &str) -> PathBuf {
            let path = self.0.join(name);
            std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
            path
        }
    }

    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn run(bin: &Path, args: &[&str]) -> (Result<Option<ExitOutcome>, String>, Vec<OaEvent>) {
        let reg = OaRegistry::default();
        let args: Vec<String> = args.iter().map(|a| a.to_string()).collect();
        let mut events = Vec::new();
        let result = run_blocking(bin, &args, "run", &reg, |e| events.push(e));
        (result, events)
    }

    const HELLO: &str = r#"echo '{"event":"hello","version":"0.8.9","pid":4242}'"#;

    #[test]
    fn a_whole_match_arrives_as_events_in_order() {
        let dir = Dir::new("whole");
        let oa = dir.program(
            "oa",
            &format!(
                r#"{HELLO}
echo '{{"event":"screen","seq":1,"frame":0,"tick":0,"name":"main-menu"}}'
echo '{{"event":"match","seq":2,"frame":0,"tick":0,"change":"started"}}'
echo '{{"event":"match","seq":3,"frame":900,"tick":900,"change":"ended"}}'
echo '{{"event":"game_over","seq":4,"frame":900,"tick":900,"outcome":"victory","winner":1,"results":[{{"slot":0,"name":"Tom","team":1,"side":"arm","outcome":"won","units":12,"kills":3,"losses":1}}]}}'
echo '{{"event":"exit","seq":5,"frame":901,"tick":901,"reason":"game-ended"}}'"#
            ),
        );
        let (result, events) = run(&oa, &[]);
        let outcome = result.unwrap().expect("not cancelled");
        assert_eq!(outcome.code, Some(0));

        let json: Vec<Value> = events
            .iter()
            .map(|e| serde_json::to_value(e).unwrap())
            .collect();
        assert_eq!(
            json[0],
            json!({"kind": "hello", "version": "0.8.9", "pid": 4242})
        );
        assert_eq!(
            json[1],
            json!({"kind": "screen", "seq": 1, "frame": 0, "tick": 0, "name": "main-menu"})
        );
        assert_eq!(
            json[2],
            json!({"kind": "match", "seq": 2, "frame": 0, "tick": 0, "change": "started"})
        );
        assert_eq!(json[3]["change"], "ended");
        // Everything game_over carries reaches the frontend, not only `results`.
        assert_eq!(
            json[4],
            json!({
                "kind": "gameOver", "seq": 4, "frame": 900, "tick": 900,
                "outcome": "victory", "winner": 1,
                "results": [{"slot": 0, "name": "Tom", "team": 1, "side": "arm",
                             "outcome": "won", "units": 12, "kills": 3, "losses": 1}],
            })
        );
        assert_eq!(
            json[5],
            json!({"kind": "exit", "seq": 5, "frame": 901, "tick": 901, "reason": "game-ended"})
        );
        assert_eq!(json.len(), 6);
    }

    #[test]
    fn a_hello_without_an_event_field_is_still_hello() {
        assert_eq!(
            parse_line(r#"{"version":"0.8.9","pid":7}"#, true),
            OaEvent::Hello {
                version: "0.8.9".into(),
                pid: 7,
                rest: Map::new()
            }
        );
        // Only the first line can be hello.
        assert!(matches!(
            parse_line(r#"{"version":"0.8.9","pid":7}"#, false),
            OaEvent::Unreadable { .. }
        ));
    }

    #[test]
    fn an_unknown_event_keeps_its_fields_and_does_not_stop_the_stream() {
        let dir = Dir::new("unknown");
        let oa = dir.program(
            "oa",
            &format!(
                r#"{HELLO}
echo '{{"event":"lobby-warmup","seq":1,"frame":0,"tick":0,"players":3}}'
echo '{{"event":"screen","seq":2,"frame":0,"tick":0,"name":"skirmish"}}'"#
            ),
        );
        let (result, events) = run(&oa, &[]);
        assert!(result.is_ok());
        assert_eq!(events.len(), 3);
        let unknown = serde_json::to_value(&events[1]).unwrap();
        assert_eq!(unknown["kind"], "unknown");
        assert_eq!(unknown["event"], "lobby-warmup");
        assert_eq!(unknown["players"], 3);
        assert!(matches!(events[2], OaEvent::Screen { .. }));
    }

    #[test]
    fn a_known_event_with_the_wrong_field_kind_falls_back_to_unknown() {
        let event = parse_line(
            r#"{"event":"screen","seq":1,"frame":0,"tick":0,"name":5}"#,
            false,
        );
        let OaEvent::Unknown { event, rest, .. } = event else {
            panic!("expected Unknown");
        };
        assert_eq!(event, "screen");
        assert_eq!(rest["name"], 5);
    }

    #[test]
    fn a_line_that_is_not_json_is_reported_and_skipped() {
        let dir = Dir::new("garbage");
        let oa = dir.program(
            "oa",
            &format!(
                r#"{HELLO}
echo 'not json at all'
echo '{{"event":"exit","seq":1,"frame":0,"tick":0,"reason":"quit"}}'"#
            ),
        );
        let (result, events) = run(&oa, &[]);
        assert!(result.is_ok());
        assert_eq!(
            events[1],
            OaEvent::Unreadable {
                line: "not json at all".into()
            }
        );
        assert!(matches!(events[2], OaEvent::Exit { .. }));
    }

    #[test]
    fn a_refusal_before_hello_is_the_error_without_its_prefix() {
        let dir = Dir::new("refused");
        let oa = dir.program(
            "oa",
            "echo 'open-annihilation: --metal: 20000 is above 10000' >&2; exit 2",
        );
        let (result, events) = run(&oa, &["--metal", "20000", "--host"]);
        assert_eq!(result.unwrap_err(), "--metal: 20000 is above 10000");
        assert!(events.is_empty());
    }

    #[test]
    fn a_failure_with_no_refusal_line_still_says_something() {
        let dir = Dir::new("plain-failure");
        let said = dir.program("said", "echo 'out of memory' >&2; exit 1");
        assert_eq!(run(&said, &[]).0.unwrap_err(), "out of memory");
        let silent = dir.program("silent", "exit 3");
        assert_eq!(
            run(&silent, &[]).0.unwrap_err(),
            "Open Annihilation exited with status 3 before it started."
        );
    }

    const REFUSED_EXIT: &str =
        r#"echo '{"event":"exit","seq":1,"frame":0,"tick":0,"reason":"refused","code":2}'"#;
    const REFUSAL_LINE: &str =
        "echo 'open-annihilation: --game-password: is longer than 10 characters' >&2";
    const REFUSAL_TEXT: &str = "--game-password: is longer than 10 characters";

    fn exit_json(events: &[OaEvent]) -> Value {
        assert!(matches!(events[0], OaEvent::Hello { .. }));
        assert_eq!(events.len(), 2);
        serde_json::to_value(&events[1]).unwrap()
    }

    #[test]
    fn a_refusal_after_hello_carries_the_line_written_after_the_exit_event() {
        let dir = Dir::new("refused-late");
        let oa = dir.program(
            "oa",
            &format!("{HELLO}\n{REFUSED_EXIT}\n{REFUSAL_LINE}\nexit 2"),
        );
        let (result, events) = run(&oa, &[]);
        // A failure after hello is a result, not an error.
        assert_eq!(result.unwrap().unwrap().code, Some(2));
        let exit = exit_json(&events);
        assert_eq!(exit["reason"], "refused");
        assert_eq!(exit["code"], 2);
        assert_eq!(exit["message"], REFUSAL_TEXT);
    }

    #[test]
    fn a_refusal_after_hello_carries_the_line_written_before_the_exit_event() {
        let dir = Dir::new("refused-early");
        let oa = dir.program(
            "oa",
            &format!("{HELLO}\n{REFUSAL_LINE}\n{REFUSED_EXIT}\nexit 2"),
        );
        let (result, events) = run(&oa, &[]);
        assert_eq!(result.unwrap().unwrap().code, Some(2));
        assert_eq!(exit_json(&events)["message"], REFUSAL_TEXT);
    }

    #[test]
    fn a_refusal_after_hello_without_a_refusal_line_has_no_message() {
        let dir = Dir::new("refused-silent");
        let oa = dir.program("oa", &format!("{HELLO}\n{REFUSED_EXIT}\nexit 2"));
        let (_, events) = run(&oa, &[]);
        assert!(exit_json(&events).get("message").is_none());
        // A line that is not a refusal is not passed on as one.
        let other = dir.program(
            "other",
            &format!("{HELLO}\necho 'out of memory' >&2\n{REFUSED_EXIT}\nexit 2"),
        );
        let (_, events) = run(&other, &[]);
        assert!(exit_json(&events).get("message").is_none());
    }

    #[test]
    fn a_refusal_event_still_arrives_when_standard_error_never_closes() {
        let dir = Dir::new("refused-open-pipe");
        // The background `sleep` keeps standard error open after OA has gone, as
        // a child process of OA could. Its standard output is closed.
        let oa = dir.program(
            "oa",
            &format!("{HELLO}\n{REFUSAL_LINE}\n(sleep 5 >/dev/null &)\n{REFUSED_EXIT}\nexit 2"),
        );
        let started = std::time::Instant::now();
        let (result, events) = run(&oa, &[]);
        assert_eq!(result.unwrap().unwrap().code, Some(2));
        // The line was read before the wait ran out, so it still arrives.
        assert_eq!(exit_json(&events)["message"], REFUSAL_TEXT);
        assert!(started.elapsed() < A_FEW_SECONDS);
    }

    #[test]
    fn an_exit_that_is_not_a_refusal_does_not_wait_for_standard_error() {
        let dir = Dir::new("quit-open-pipe");
        let oa = dir.program(
            "oa",
            &format!(
                r#"{HELLO}
(sleep 5 >/dev/null &)
echo '{{"event":"exit","seq":1,"frame":0,"tick":0,"reason":"quit"}}'"#
            ),
        );
        let started = std::time::Instant::now();
        let (result, events) = run(&oa, &[]);
        assert_eq!(result.unwrap().unwrap().code, Some(0));
        assert!(exit_json(&events).get("message").is_none());
        assert!(started.elapsed() < STDERR_WAIT);
    }

    #[test]
    fn the_status_flag_is_added_once_after_the_arguments_given() {
        let dir = Dir::new("flag");
        // Reports its own arguments as the screen name.
        let oa = dir.program(
            "oa",
            &format!(
                r#"{HELLO}
echo "{{\"event\":\"screen\",\"seq\":1,\"frame\":0,\"tick\":0,\"name\":\"$*\"}}""#
            ),
        );
        let name_of = |events: &[OaEvent]| match &events[1] {
            OaEvent::Screen { name, .. } => name.clone(),
            other => panic!("expected a screen, got {other:?}"),
        };
        let (_, events) = run(&oa, &["--skip-intro"]);
        assert_eq!(name_of(&events), "--skip-intro --status-stdout");
        let (_, events) = run(&oa, &["--status-stdout", "--skip-intro"]);
        assert_eq!(name_of(&events), "--status-stdout --skip-intro");
    }

    /// Start `body` as a running OA on its own thread, and return once its
    /// `hello` has arrived so the registry certainly holds it.
    fn start_running(
        dir: &Dir,
        reg: &OaRegistry,
    ) -> std::thread::JoinHandle<Result<Option<ExitOutcome>, String>> {
        let oa = dir.program("oa", &format!("{HELLO}\nexec sleep 60"));
        let (said_hello, heard) = mpsc::channel();
        let reg = reg.clone();
        let handle = std::thread::spawn(move || {
            run_blocking(&oa, &[], "first", &reg, |event| {
                if matches!(event, OaEvent::Hello { .. }) {
                    let _ = said_hello.send(());
                }
            })
        });
        heard.recv_timeout(A_FEW_SECONDS).expect("hello arrived");
        handle
    }

    #[test]
    fn a_second_start_is_refused_while_the_first_runs() {
        let dir = Dir::new("second");
        let reg = OaRegistry::default();
        let first = start_running(&dir, &reg);

        let other = dir.program("other", &format!("{HELLO}\nexit 0"));
        let refused = run_blocking(&other, &[], "second", &reg, |_| {});
        assert_eq!(
            refused.unwrap_err(),
            "A game is already running."
        );

        assert!(cancel(&reg, "first"));
        assert!(first.join().unwrap().unwrap().is_none());

        // With the first gone a new start goes through.
        assert!(run_blocking(&other, &[], "second", &reg, |_| {}).is_ok());
    }

    #[test]
    fn cancel_ends_the_process_and_the_launch_reports_no_status() {
        let dir = Dir::new("cancel");
        let reg = OaRegistry::default();
        let launch = start_running(&dir, &reg);

        assert!(!cancel(&reg, "someone-else"));
        assert!(cancel(&reg, "first"));
        assert!(launch.join().unwrap().unwrap().is_none());
        assert!(reg.lock().unwrap().is_empty());
        assert!(!cancel(&reg, "first"));
    }

    /// What one page hears from a run: the kind of each line, in order.
    fn a_page() -> (Sink, mpsc::Receiver<String>) {
        let (tx, rx) = mpsc::channel();
        let sink: Sink = Box::new(move |event| {
            let kind = serde_json::to_value(event).unwrap()["kind"].clone();
            let _ = tx.send(kind.as_str().unwrap().to_string());
        });
        (sink, rx)
    }

    fn heard(page: &mpsc::Receiver<String>, count: usize) -> Vec<String> {
        (0..count)
            .map(|_| page.recv_timeout(A_FEW_SECONDS).expect("a line arrives"))
            .collect()
    }

    /// One `play_oa_launch` request, as the command handles it but without
    /// checking the program is OA.
    fn a_launch_request(
        requests: &LaunchRequests,
        reg: &OaRegistry,
        follows: &OaFollows,
        bin: &Path,
        run_id: &str,
        sink: Sink,
    ) -> Value {
        let (reg, follows, bin, id) = (
            reg.clone(),
            follows.clone(),
            bin.to_path_buf(),
            run_id.to_string(),
        );
        let reply = tauri::async_runtime::block_on(answer_once(requests, run_id, || async move {
            let result = tauri::async_runtime::spawn_blocking(move || {
                launch_following(&bin, &[], &id, &reg, &follows, sink)
            })
            .await;
            Ok(launch_result(result))
        }));
        serde_json::to_value(reply.unwrap()).unwrap()
    }

    /// A stand-in OA that says hello and shows a screen, waits for a file
    /// named `go` beside it, then starts a match and exits.
    fn an_oa_that_waits(dir: &Dir) -> PathBuf {
        let go = dir.0.join("go");
        dir.program(
            "oa",
            &format!(
                r#"{HELLO}
echo '{{"event":"screen","seq":1,"frame":0,"tick":0,"name":"battle-room"}}'
while [ ! -f '{go}' ]; do sleep 0.05; done
echo '{{"event":"match","seq":2,"frame":0,"tick":0,"change":"started"}}'"#,
                go = go.display()
            ),
        )
    }

    fn let_it_go(dir: &Dir) {
        std::fs::write(dir.0.join("go"), "").unwrap();
    }

    /// Issue #6231: the page reloads while OA runs. The new page follows the
    /// run, hears what it missed and what comes after, and gets the launch's
    /// answer when OA exits.
    #[test]
    fn a_page_that_follows_a_running_oa_hears_every_line_and_the_answer() {
        let dir = Dir::new("follow");
        let oa = an_oa_that_waits(&dir);
        let (requests, reg, follows) = (
            LaunchRequests::default(),
            OaRegistry::default(),
            OaFollows::default(),
        );
        let (old_sink, old_page) = a_page();
        let launch = {
            let (requests, reg, follows, oa) =
                (requests.clone(), reg.clone(), follows.clone(), oa.clone());
            std::thread::spawn(move || {
                a_launch_request(&requests, &reg, &follows, &oa, "run", old_sink)
            })
        };
        assert_eq!(heard(&old_page, 2), ["hello", "screen"]);
        assert_eq!(oa_runs(&reg, &follows), ["run"]);

        let (new_sink, new_page) = a_page();
        let followed = {
            let (requests, follows) = (requests.clone(), follows.clone());
            std::thread::spawn(move || {
                let reply =
                    tauri::async_runtime::block_on(follow(&follows, &requests, "run", new_sink));
                serde_json::to_value(reply.unwrap()).unwrap()
            })
        };
        assert_eq!(heard(&new_page, 2), ["hello", "screen"]);
        let_it_go(&dir);
        assert_eq!(heard(&new_page, 1), ["match"]);

        let launched = launch.join().unwrap();
        assert_eq!(launched["data"]["exitCode"], 0, "{launched}");
        assert_eq!(followed.join().unwrap(), launched);
        assert!(
            old_page.try_recv().is_err(),
            "the dead page's channel gets nothing after the follow"
        );
        assert!(oa_runs(&reg, &follows).is_empty(), "OA has gone");
    }

    #[test]
    fn following_a_run_id_never_started_is_an_error() {
        let (sink, _) = a_page();
        let reply = tauri::async_runtime::block_on(follow(
            &OaFollows::default(),
            &LaunchRequests::default(),
            "never",
            sink,
        ));
        let reply = serde_json::to_value(reply.unwrap()).unwrap();
        assert_eq!(reply["success"], false, "{reply}");
    }

    /// OA closed while the page was reloading. Following gets its lines and its
    /// answer, so the page records the match and ends the run.
    #[test]
    fn following_a_run_that_has_ended_answers_how_it_ended() {
        let dir = Dir::new("follow-ended");
        let oa = an_oa_that_waits(&dir);
        let_it_go(&dir);
        let (requests, reg, follows) = (
            LaunchRequests::default(),
            OaRegistry::default(),
            OaFollows::default(),
        );
        let (sink, _) = a_page();
        let launched = a_launch_request(&requests, &reg, &follows, &oa, "run", sink);
        assert!(oa_runs(&reg, &follows).is_empty(), "OA has gone");
        assert_eq!(
            started_runs(&follows),
            ["run"],
            "but the page can follow it"
        );

        let (sink, page) = a_page();
        let followed = tauri::async_runtime::block_on(follow(&follows, &requests, "run", sink));
        assert_eq!(serde_json::to_value(followed.unwrap()).unwrap(), launched);
        assert_eq!(heard(&page, 3), ["hello", "screen", "match"]);
    }

    /// Each status lists its own kind of run, though both share one registry.
    /// A page that took an OA run for an engine game would show a game running.
    #[test]
    fn the_oa_and_engine_statuses_each_list_only_their_own_runs() {
        let dir = Dir::new("status");
        let reg = OaRegistry::default();
        let follows = OaFollows::default();
        let engine = std::process::Command::new("sleep")
            .arg("60")
            .spawn()
            .unwrap();
        reg.lock().unwrap().insert("engine".to_string(), engine);
        let oa = an_oa_that_waits(&dir);
        let (sink, page) = a_page();
        let launch = {
            let (reg, follows) = (reg.clone(), follows.clone());
            std::thread::spawn(move || {
                // The engine run holds the registry, so this one is refused.
                launch_following(&oa, &[], "oa", &reg, &follows, sink)
            })
        };
        assert_eq!(
            launch.join().unwrap().unwrap_err(),
            "A game is already running."
        );
        assert!(oa_runs(&reg, &follows).is_empty());
        assert_eq!(engine_runs(&reg, &follows), ["engine"]);
        drop(page);
        assert!(cancel(&reg, "engine"));

        let oa = an_oa_that_waits(&dir);
        let (sink, page) = a_page();
        let launch = {
            let (reg, follows) = (reg.clone(), follows.clone());
            std::thread::spawn(move || launch_following(&oa, &[], "oa", &reg, &follows, sink))
        };
        heard(&page, 2);
        assert_eq!(oa_runs(&reg, &follows), ["oa"]);
        assert!(engine_runs(&reg, &follows).is_empty());
        let_it_go(&dir);
        assert!(launch.join().unwrap().is_ok());
        assert!(oa_runs(&reg, &follows).is_empty());
    }

    /// A launch Tauri sends again after a reload gets the first answer and
    /// starts no second OA.
    #[test]
    fn a_launch_sent_again_while_oa_runs_gets_the_first_answer() {
        let dir = Dir::new("resent");
        let oa = an_oa_that_waits(&dir);
        let (requests, reg, follows) = (
            LaunchRequests::default(),
            OaRegistry::default(),
            OaFollows::default(),
        );
        let (sink, page) = a_page();
        let first = {
            let (requests, reg, follows, oa) =
                (requests.clone(), reg.clone(), follows.clone(), oa.clone());
            std::thread::spawn(move || {
                a_launch_request(&requests, &reg, &follows, &oa, "run", sink)
            })
        };
        heard(&page, 2);
        let copy = {
            let (requests, reg, follows, oa) =
                (requests.clone(), reg.clone(), follows.clone(), oa.clone());
            std::thread::spawn(move || {
                let (sink, _) = a_page();
                a_launch_request(&requests, &reg, &follows, &oa, "run", sink)
            })
        };
        requests.wait_for_a_copy("run");
        let_it_go(&dir);

        let first = first.join().unwrap();
        assert_eq!(first["data"]["exitCode"], 0, "{first}");
        assert_eq!(copy.join().unwrap(), first, "not refused as a second OA");
        assert_eq!(heard(&page, 1), ["match"]);
        assert!(page.try_recv().is_err(), "one OA said one match line");
    }

    /// The real OA, started in the one way that opens no window: an option it
    /// refuses. It needs Open Annihilation installed, and the program's path in
    /// `COILBOX_OA_PROGRAM` outside macOS.
    #[test]
    #[ignore = "needs Open Annihilation installed"]
    fn the_real_oa_refuses_a_metal_value_over_the_limit() {
        let program = std::env::var("COILBOX_OA_PROGRAM").unwrap_or_else(|_| {
            "/Applications/Open Annihilation.app/Contents/MacOS/open-annihilation".to_string()
        });
        let (result, events) = run(Path::new(&program), &["--metal", "20000", "--host"]);
        assert_eq!(result.unwrap_err(), "--metal: 20000 is above 10000");
        assert!(
            !events.iter().any(|e| matches!(e, OaEvent::Hello { .. })),
            "a refused start says no hello"
        );
    }
}
