//! Execute an engine binary to read its sync-version. This is the *fallback* /
//! explicit-verify path — normal listing derives identity from folder names and
//! never runs anything. Runs are bounded by a hard timeout that kills the child
//! and what it started, since a manually-added folder could contain a hostile or
//! hanging binary.

use std::io::Read;
use std::path::Path;
use std::process::Stdio;
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const VERSION_FLAGS: &[&str] = &["--sync-version", "--version"];

/// How many lines of each output stream a failure report keeps, from the end.
const REPORT_LINES: usize = 20;

/// Run `executable` to obtain its version string, trying `--sync-version` then
/// `--version`. Returns the first non-empty line (e.g. `104.0.1-1828-g1f481b7 BAR`).
///
/// When neither answers, the error says what was run for each flag, how it
/// ended, the end of what it printed, and the loader variables it was given, so
/// a player's report shows why the engine did not start.
pub fn read_version(executable: &Path, timeout: Duration) -> Result<String, String> {
    let mut report = vec!["The engine did not report a version.".to_string()];
    for flag in VERSION_FLAGS {
        report.push(String::new());
        report.push(format!(
            "Command: {}",
            coilbox_proc::shell_line(executable, &[flag])
        ));
        match run_one(executable, flag, timeout) {
            Ok(run) => {
                let version = first_nonempty_line(&run.stdout);
                if !version.is_empty() {
                    return Ok(version);
                }
                report.push(format!("Result: {}", run.ended));
                push_tail(&mut report, "Stdout", &run.stdout);
                push_tail(&mut report, "Stderr", &run.stderr);
            }
            Err(e) => report.push(format!("Result: {e}")),
        }
    }
    report.push(String::new());
    report.extend(coilbox_proc::describe_host_env());
    Err(report.join("\n"))
}

/// What one run printed and how it ended.
struct Run {
    /// How it ended, in words.
    ended: String,
    stdout: String,
    stderr: String,
}

/// Read `pipe` to its end on a thread of its own, into a buffer that can be read
/// before the end. `open` is dropped at the end.
fn drain(mut pipe: impl Read + Send + 'static, open: Sender<()>) -> Arc<Mutex<Vec<u8>>> {
    let read = Arc::new(Mutex::new(Vec::new()));
    let into = read.clone();
    std::thread::spawn(move || {
        let _open = open;
        let mut chunk = [0; 4096];
        loop {
            match pipe.read(&mut chunk) {
                Ok(0) => break,
                Ok(n) => into.lock().unwrap().extend_from_slice(&chunk[..n]),
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                Err(_) => break,
            }
        }
    });
    read
}

/// Run `executable` with `flag` for at most `timeout`. An engine can be a script
/// that starts the real one, and that program can hold the output open after the
/// script has gone, so the output is whatever has arrived by the limit.
fn run_one(executable: &Path, flag: &str, timeout: Duration) -> Result<Run, String> {
    let mut cmd = coilbox_proc::host_command(executable);
    cmd.arg(flag)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = coilbox_proc::in_own_group(&mut cmd)
        .spawn()
        .map_err(|e| format!("failed to launch engine: {e}"))?;

    // Drained while we wait: a crashing engine can print more than a pipe
    // holds, and it would block on the write and look like a hang.
    let (open, all_read) = mpsc::channel();
    let stdout = drain(child.stdout.take().expect("piped above"), open.clone());
    let stderr = drain(child.stderr.take().expect("piped above"), open);

    let start = Instant::now();
    let ended = loop {
        match child.try_wait() {
            Ok(Some(status)) => break coilbox_proc::describe_exit(&status),
            Ok(None) => {
                if start.elapsed() > timeout {
                    coilbox_proc::kill_with_group(&mut child);
                    break format!("timed out after {} ms and was killed", timeout.as_millis());
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(e) => return Err(format!("error waiting for engine: {e}")),
        }
    };
    let left = timeout.saturating_sub(start.elapsed());
    if let Err(RecvTimeoutError::Timeout) = all_read.recv_timeout(left) {
        coilbox_proc::kill_with_group(&mut child);
    }
    let text =
        |read: Arc<Mutex<Vec<u8>>>| String::from_utf8_lossy(&read.lock().unwrap()).into_owned();
    Ok(Run {
        ended,
        stdout: text(stdout),
        stderr: text(stderr),
    })
}

/// Add the last [`REPORT_LINES`] lines of `text` under `label`, or say it was
/// empty.
fn push_tail(report: &mut Vec<String>, label: &str, text: &str) {
    let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    if lines.is_empty() {
        report.push(format!("{label}: (empty)"));
        return;
    }
    let skipped = lines.len().saturating_sub(REPORT_LINES);
    if skipped > 0 {
        report.push(format!(
            "{label} (last {REPORT_LINES} of {} lines):",
            lines.len()
        ));
    } else {
        report.push(format!("{label}:"));
    }
    report.extend(lines[skipped..].iter().map(|l| format!("  {l}")));
}

fn first_nonempty_line(s: &str) -> String {
    s.lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .unwrap_or("")
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_first_nonempty_line() {
        assert_eq!(first_nonempty_line("\n  104.0 BAR \nextra"), "104.0 BAR");
        assert_eq!(first_nonempty_line(""), "");
    }

    #[cfg(unix)]
    #[test]
    fn reads_version_from_echo() {
        // /bin/echo ignores the flag and prints it back; good enough to exercise
        // the spawn/collect path without a real engine.
        let v = read_version(Path::new("/bin/echo"), Duration::from_secs(5)).unwrap();
        assert_eq!(v, "--sync-version");
    }

    #[cfg(unix)]
    #[test]
    fn times_out_on_hang() {
        // Pass "2" as the flag so `/bin/sleep 2` actually blocks; the 200ms
        // timeout must kill it.
        let run = run_one(Path::new("/bin/sleep"), "2", Duration::from_millis(200)).unwrap();
        assert!(run.ended.contains("timed out"), "got: {}", run.ended);
    }

    /// An engine folder whose `spring` is a shell script holding `body`.
    #[cfg(unix)]
    fn wrapper(body: &str) -> (tempfile::TempDir, std::path::PathBuf) {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let bin = dir.path().join("spring");
        std::fs::write(&bin, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755)).unwrap();
        (dir, bin)
    }

    /// How long the program a wrapper starts holds its output open. A run that
    /// waits for it takes at least this long, and a busy machine does not add
    /// this much to one that does not.
    #[cfg(unix)]
    const HELD: Duration = Duration::from_secs(60);

    #[cfg(unix)]
    #[test]
    fn a_hung_program_that_a_wrapper_started_is_not_waited_for() {
        // The second command stops the shell from replacing itself with `sleep`.
        let (_dir, bin) = wrapper(&format!("sleep {}\necho done", HELD.as_secs()));
        let start = Instant::now();
        let run = run_one(&bin, "--version", Duration::from_millis(200)).unwrap();
        assert!(run.ended.contains("timed out"), "got: {}", run.ended);
        assert!(start.elapsed() < HELD, "took {:?}", start.elapsed());
    }

    #[cfg(unix)]
    #[test]
    fn a_wrapper_that_ends_before_its_program_is_not_waited_for() {
        let (_dir, bin) = wrapper(&format!("sleep {} &", HELD.as_secs()));
        let start = Instant::now();
        let run = run_one(&bin, "--version", Duration::from_millis(200)).unwrap();
        assert!(start.elapsed() < HELD, "took {:?}", start.elapsed());
        assert_eq!(run.stdout, "");
    }

    #[cfg(unix)]
    #[test]
    fn a_version_printed_before_the_hang_is_used() {
        let (_dir, bin) = wrapper(&format!(
            "echo 104.0 BAR\nsleep {}\necho done",
            HELD.as_secs()
        ));
        // A busy machine may not have started the script in the first limit.
        let stdout = [1, 4, 16]
            .into_iter()
            .map(|secs| {
                run_one(&bin, "--version", Duration::from_secs(secs))
                    .unwrap()
                    .stdout
            })
            .find(|out| !out.is_empty());
        assert_eq!(stdout.as_deref(), Some("104.0 BAR\n"));
    }

    #[cfg(unix)]
    #[test]
    fn the_program_a_wrapper_started_is_ended_too() {
        let (dir, bin) = wrapper(&format!(
            "sleep {} &\necho $! > \"$(dirname \"$0\")/pid\"\nwait\necho done",
            HELD.as_secs()
        ));
        let pid = [1, 4, 16]
            .into_iter()
            .find_map(|secs| {
                run_one(&bin, "--version", Duration::from_secs(secs)).unwrap();
                let pid = std::fs::read_to_string(dir.path().join("pid")).ok()?;
                pid.trim().parse::<u32>().ok()
            })
            .expect("the script never started its program");
        let start = Instant::now();
        while coilbox_proc::is_running(pid) {
            assert!(start.elapsed() < HELD / 2, "still running");
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    #[cfg(unix)]
    #[test]
    fn an_engine_that_aborts_is_reported_with_its_command_signal_and_stderr() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let bin = dir.path().join("spring");
        std::fs::write(
            &bin,
            "#!/bin/sh\necho 'symbol lookup error' >&2\nkill -ABRT $$\n",
        )
        .unwrap();
        std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755)).unwrap();

        let err = read_version(&bin, Duration::from_secs(5)).unwrap_err();
        let shown = bin.display();
        assert!(
            err.contains(&format!("Command: '{shown}' '--sync-version'")),
            "{err}"
        );
        assert!(
            err.contains(&format!("Command: '{shown}' '--version'")),
            "{err}"
        );
        assert!(
            err.contains("Result: killed by signal 6 (SIGABRT)"),
            "{err}"
        );
        assert!(err.contains("Stderr:\n  symbol lookup error"), "{err}");
        assert!(err.contains("Stdout: (empty)"), "{err}");
        assert!(err.contains("LD_LIBRARY_PATH="), "{err}");
    }
}
