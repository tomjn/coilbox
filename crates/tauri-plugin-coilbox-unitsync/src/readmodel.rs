//! Having a model file read for the unit builder by a worker started for that
//! file alone (issue #7310). The worker's side is `readmodel` in its crate.
//!
//! The model comes back as the bytes of an `.s3o`, for the caller to read and
//! check as it does any other.

use crate::{pool, sidecar, WORKER_MISSING};
use coilbox_unitsync_worker::protocol::{self, MAX_MODEL_BYTES};
pub use coilbox_unitsync_worker::protocol::{ReadModel, ReadModelSummary};
use std::io::{BufReader, ErrorKind, Read, Take, Write};
use std::path::Path;
use std::process::{ChildStdin, ChildStdout, Stdio};
use std::sync::mpsc;
use std::time::Duration;

/// How long one read may take.
///
/// The slowest that was measured is 5.58s, for a `.3ds` of 64 MiB, the largest
/// file coilbox opens, while the whole workspace was being built on the same
/// arm64 Mac. With no build running it took 2.91s, and a text `.dae`, `.fbx`,
/// `.obj` or `.stl` of that size at most 2.08s. This is a little over three
/// times the slowest, so a read that gets here is stuck rather than slow. No
/// `.lwo` or `.blend` of that size was tried.
const READ_MODEL_TIMEOUT: Duration = Duration::from_secs(20);

/// Everything a worker may print: the summary and the model at their largest,
/// and as much as one of those again for whatever a library prints.
const MOST_OUTPUT: u64 = 3 * MAX_MODEL_BYTES as u64;

/// Characters of an error that are shown.
const MOST_WORDS: usize = 1000;

const STOPPED: &str = "the model stopped the reader";
const TOO_LARGE: &str = "the model is larger than a unit can be";

/// A summary, and a model as an `.s3o`.
type Answer = (ReadModelSummary, Vec<u8>);

/// Read a model file in a process of its own. Blocks until it is read or the
/// time is up.
///
/// # Errors
///
/// Why the file could not be read, in words for the person who picked it: the
/// worker is missing, took too long or ended by itself, or Assimp refused the
/// file.
pub fn read_model_blocking(request: &ReadModel) -> Result<Answer, String> {
    let worker = sidecar::resolve_sidecar().ok_or(WORKER_MISSING)?;
    read_with(&worker, request, READ_MODEL_TIMEOUT, MOST_OUTPUT)
}

/// [`read_model_blocking`] with the worker at `worker`, for as long as `timeout`
/// and as far as `most` bytes of what it prints.
fn read_with(
    worker: &Path,
    request: &ReadModel,
    timeout: Duration,
    most: u64,
) -> Result<Answer, String> {
    let request = serde_json::to_vec(request).map_err(|e| e.to_string())?;
    let token = pool::new_token();
    let mut command = coilbox_proc::command(worker);
    command
        .arg(protocol::READ_MODEL_FLAG)
        .env(protocol::TOKEN_ENV, &token)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        // Of use to a developer only, so it is not collected.
        .stderr(if cfg!(debug_assertions) {
            Stdio::inherit()
        } else {
            Stdio::null()
        });
    // This thread waits for the child below.
    coilbox_proc::die_with_parent(&mut command);
    #[cfg(debug_assertions)]
    let _dev_run = crate::devstats::WorkerRun::start("model file");
    let mut child = command
        .spawn()
        .map_err(|e| format!("failed to start unitsync worker: {e}"))?;
    #[cfg(debug_assertions)]
    crate::devstats::worker_started(child.id(), "one-shot");

    let (tx, rx) = mpsc::channel();
    if let (Some(stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) {
        std::thread::spawn(move || {
            let _ = tx.send(ask(stdin, stdout.take(most), &request, &token));
        });
    }
    let answer = rx.recv_timeout(timeout);
    // Whether it answered or not, it has nothing left to do.
    let _ = child.kill();
    let _ = child.wait();
    match answer {
        Ok(answer) => answer,
        Err(mpsc::RecvTimeoutError::Timeout) => {
            Err(format!("it took longer than {} seconds", timeout.as_secs()))
        }
        Err(mpsc::RecvTimeoutError::Disconnected) => Err(STOPPED.to_string()),
    }
}

/// Send the request and read the two frames that answer it, or the one that
/// says why not.
fn ask(
    mut stdin: ChildStdin,
    stdout: Take<ChildStdout>,
    request: &[u8],
    token: &str,
) -> Result<Answer, String> {
    // A worker that has already ended is found out by its answer.
    let _ = stdin.write_all(request);
    drop(stdin);
    let mut output = BufReader::new(stdout);
    let summary = next_frame(&mut output, token)?;
    let summary = serde_json::from_slice(&summary).map_err(|_| STOPPED)?;
    let model = next_frame(&mut output, token)?;
    Ok((summary, model))
}

fn next_frame(output: &mut BufReader<Take<ChildStdout>>, token: &str) -> Result<Vec<u8>, String> {
    match protocol::read_reply_within(output, token, MAX_MODEL_BYTES) {
        Ok(Some((head, payload))) if head.code == 0 => Ok(payload),
        Ok(Some((_, error))) => Err(words(&error)),
        Err(e) if e.kind() == ErrorKind::FileTooLarge => Err(TOO_LARGE.to_string()),
        Ok(None) | Err(_) if output.get_ref().limit() == 0 => Err(TOO_LARGE.to_string()),
        Ok(None) | Err(_) => Err(STOPPED.to_string()),
    }
}

/// The start of what the reader says is wrong, for the drawer to show.
fn words(error: &[u8]) -> String {
    // No character takes more than four bytes.
    let start = &error[..error.len().min(4 * MOST_WORDS)];
    String::from_utf8_lossy(start)
        .chars()
        .take(MOST_WORDS)
        .collect()
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    use std::path::PathBuf;
    use std::time::Instant;

    /// Longer than any of these stand-ins needs, so waiting it out shows.
    const LONG: Duration = Duration::from_secs(30);

    /// A shell script in place of the worker.
    struct StandIn {
        dir: tempfile::TempDir,
        path: PathBuf,
    }

    impl StandIn {
        fn new(script: &str) -> StandIn {
            let dir = tempfile::tempdir().expect("tempdir");
            let path = dir.path().join("worker");
            std::fs::write(&path, format!("#!/bin/sh\n{script}\n")).expect("write");
            let mode = std::fs::Permissions::from_mode(0o755);
            std::fs::set_permissions(&path, mode).expect("chmod");
            StandIn { dir, path }
        }

        fn asked(&self, timeout: Duration) -> Result<Answer, String> {
            self.asked_within(timeout, MOST_OUTPUT)
        }

        fn asked_within(&self, timeout: Duration, most: u64) -> Result<Answer, String> {
            let request = ReadModel {
                path: self.dir.path().join("tank.dae"),
                format: "dae".to_string(),
                own: true,
                metafile: serde_json::Value::Null,
            };
            read_with(&self.path, &request, timeout, most)
        }
    }

    /// Shell that prints a frame which holds `payload` and says it is `len`
    /// bytes long.
    fn frame(code: i32, len: usize, payload: &str) -> String {
        let marker = protocol::MARKER;
        let token = protocol::TOKEN_ENV;
        format!(
            r#"printf '\n{marker} %s {{"id":0,"code":{code},"len":{len}}}\n%s\n' "${token}" '{payload}'"#
        )
    }

    fn summary() -> (ReadModelSummary, String) {
        let summary = ReadModelSummary {
            texture: Some("skin.png".to_string()),
            ..ReadModelSummary::default()
        };
        let json = serde_json::to_string(&summary).expect("json");
        (summary, frame(0, json.len(), &json))
    }

    #[test]
    fn an_answer_is_read_past_whatever_a_library_prints() {
        let (want, first) = summary();
        let second = frame(0, 5, "model");
        let worker = StandIn::new(&format!(
            "cat > /dev/null\necho loading\nprintf 'half a line'\n{first}\necho more\n{second}"
        ));
        assert_eq!(worker.asked(LONG), Ok((want, b"model".to_vec())));
    }

    #[test]
    fn the_readers_own_words_come_back() {
        let error = frame(1, 11, "not a model");
        let worker = StandIn::new(&format!("cat > /dev/null\n{error}\nexit 1"));
        assert_eq!(worker.asked(LONG), Err("not a model".to_string()));
    }

    #[test]
    fn a_long_error_is_cut() {
        for letter in ["a", "é", "🙂"] {
            let long = letter.repeat(MOST_WORDS + 5);
            let error = frame(1, long.len(), &long);
            let worker = StandIn::new(&format!("cat > /dev/null\n{error}\nexit 1"));
            assert_eq!(worker.asked(LONG), Err(letter.repeat(MOST_WORDS)));
        }
    }

    #[test]
    fn a_worker_that_ends_by_a_signal_is_noticed_at_once() {
        let start = Instant::now();
        let worker = StandIn::new("kill -SEGV $$");
        assert_eq!(worker.asked(LONG), Err(STOPPED.to_string()));
        assert!(start.elapsed() < LONG);
    }

    #[test]
    fn a_worker_that_never_ends_is_stopped() {
        let worker = StandIn::new("echo $$ > \"$0.pid\"\nexec sleep 60");
        let error = worker.asked(Duration::from_secs(1));
        assert_eq!(error, Err("it took longer than 1 seconds".to_string()));
        let pid = std::fs::read_to_string(worker.path.with_extension("pid")).expect("a pid");
        let pid = pid.trim().parse().expect("a number");
        assert!(!coilbox_proc::is_running(pid));
    }

    #[test]
    fn a_worker_that_prints_without_end_is_stopped() {
        let start = Instant::now();
        let worker = StandIn::new(r"exec tr '\0' x < /dev/zero");
        let answer = worker.asked_within(LONG, 100_000);
        assert_eq!(answer, Err(TOO_LARGE.to_string()));
        assert!(start.elapsed() < LONG);
    }

    #[test]
    fn a_frame_that_says_it_is_too_large_is_refused_without_waiting_for_it() {
        let start = Instant::now();
        let large = frame(0, MAX_MODEL_BYTES + 1, "");
        let worker = StandIn::new(&format!("{large}\nexec sleep 60"));
        assert_eq!(worker.asked(LONG), Err(TOO_LARGE.to_string()));
        assert!(start.elapsed() < LONG);
    }

    #[test]
    fn an_answer_that_is_cut_short_is_no_answer() {
        let (_, first) = summary();
        let cut = frame(0, 4096, "only this much");
        for script in [first.clone(), cut.clone(), format!("{first}\n{cut}")] {
            let worker = StandIn::new(&script);
            assert_eq!(worker.asked(LONG), Err(STOPPED.to_string()), "{script}");
        }
    }

    #[test]
    fn a_worker_that_is_not_there_cannot_be_started() {
        let mut worker = StandIn::new("");
        worker.path = worker.dir.path().join("gone");
        let error = worker.asked(LONG).expect_err("nothing to start");
        assert!(
            error.starts_with("failed to start unitsync worker"),
            "{error}"
        );
    }
}
