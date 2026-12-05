//! `coilbox-runner login`: the runner asks the hub for a key, the owner
//! approves it on the hub with a short code, and the runner saves the key it
//! is given (issue #5621). The hub's side is coilbox-hub#892.
//!
//! The device code and the key are secrets. Neither is ever printed: both are
//! types whose `Debug` hides them, and no message here formats either.

use std::fs::{File, OpenOptions};
use std::future::Future;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::config::{Config, Key};
use crate::hub::{error_of, retry_after, text, Hub};

/// Where the latest runner release is, for a runner the hub says is too old.
pub const RELEASES: &str = "https://github.com/tomjn/coilbox/releases";

/// What the runner sends to start a login: the same four fields a claim sends.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct LoginBody {
    pub runner: String,
    pub platform: String,
    pub logger_version: u32,
    pub recorder_version: u32,
}

impl LoginBody {
    pub fn new(config: &Config, platform: &str) -> Self {
        Self {
            runner: config.runner.clone(),
            platform: platform.to_string(),
            logger_version: coilbox_replay::analysis::log::LOGGER_VERSION,
            recorder_version: u32::from(coilbox_track_thin::RECORDER_VERSION),
        }
    }
}

/// The code the runner shows the hub when it asks for its key. Never printed.
#[derive(Clone, PartialEq, Eq, Deserialize)]
pub struct DeviceCode(String);

impl std::fmt::Debug for DeviceCode {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("DeviceCode(hidden)")
    }
}

/// A login the hub started.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Started {
    pub device_code: DeviceCode,
    pub user_code: String,
    pub verification_url: String,
    pub expires_in: u64,
    pub interval: u64,
}

/// What the hub said to `POST /api/v1/runner/logins`.
#[derive(Debug, Clone, PartialEq)]
pub enum StartAnswer {
    Started(Started),
    /// The hub's current versions, which this runner is behind.
    Outdated {
        logger_version: u64,
        recorder_version: u64,
    },
    /// Too many logins. Ask again after this long.
    Wait(Duration),
    /// Anything else. The sentence to stop with.
    Failed(String),
}

/// What the hub said to `POST /api/v1/runner/logins/token`.
#[derive(Debug, Clone, PartialEq)]
pub enum PollAnswer {
    Key(Key),
    Pending,
    /// Asked too often. Ask again after this long.
    Wait(Duration),
    Denied,
    Expired,
    /// The hub is in trouble or could not be reached. Worth asking again.
    Trouble(String),
    /// The hub refused the request. Asking again gets the same answer.
    Failed(String),
}

fn version(json: &Value, field: &str) -> u64 {
    json.get(field).and_then(Value::as_u64).unwrap_or(0)
}

/// Read a start answer.
pub fn read_start(status: u16, retry: Option<&str>, body: &[u8]) -> StartAnswer {
    let json: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
    match (status, text(&json, "reason").as_deref()) {
        (201, _) => match json
            .get("login")
            .cloned()
            .map(serde_json::from_value::<Started>)
        {
            Some(Ok(started)) => StartAnswer::Started(started),
            _ => StartAnswer::Failed("the hub's answer did not hold a login".into()),
        },
        (409, Some("outdated")) => StartAnswer::Outdated {
            logger_version: version(&json, "logger_version"),
            recorder_version: version(&json, "recorder_version"),
        },
        (429, _) => match retry_after(retry) {
            Some(wait) => StartAnswer::Wait(wait),
            None => StartAnswer::Failed(error_of(status, &json)),
        },
        _ => StartAnswer::Failed(format!(
            "the hub could not start a login ({status}): {}",
            error_of(status, &json)
        )),
    }
}

/// Read a poll answer. A `429` with no `Retry-After` waits `interval`.
pub fn read_poll(status: u16, retry: Option<&str>, body: &[u8], interval: Duration) -> PollAnswer {
    let json: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
    match (status, text(&json, "reason").as_deref()) {
        (200, _) => match text(&json, "key").map(|k| Key::parse(&k)) {
            Some(Ok(key)) => PollAnswer::Key(key),
            _ => PollAnswer::Failed("the hub's answer did not hold a runner key".into()),
        },
        (202, _) => PollAnswer::Pending,
        (403, Some("denied")) => PollAnswer::Denied,
        (404, Some("expired")) => PollAnswer::Expired,
        (429, _) => PollAnswer::Wait(retry_after(retry).unwrap_or(interval)),
        (400..=499, _) => PollAnswer::Failed(format!(
            "the hub refused to give the key ({status}): {}",
            error_of(status, &json)
        )),
        _ => PollAnswer::Trouble(error_of(status, &json)),
    }
}

/// Ask the hub to start a login. It sends no key.
pub async fn start(hub: &Hub, body: &LoginBody) -> StartAnswer {
    let json = match serde_json::to_string(body) {
        Ok(json) => json,
        Err(e) => return StartAnswer::Failed(e.to_string()),
    };
    match hub.post("/api/v1/runner/logins", Some(json)).await {
        Ok(a) => read_start(a.status, a.retry_after.as_deref(), &a.body),
        Err(e) => StartAnswer::Failed(e),
    }
}

/// Ask the hub whether the owner has approved the login yet.
pub async fn poll(hub: &Hub, code: &DeviceCode, interval: Duration) -> PollAnswer {
    let json = serde_json::json!({ "device_code": code.0 }).to_string();
    match hub.post("/api/v1/runner/logins/token", Some(json)).await {
        Ok(a) => read_poll(a.status, a.retry_after.as_deref(), &a.body, interval),
        Err(e) => PollAnswer::Trouble(e),
    }
}

/// "15 minutes" for 900 seconds.
pub fn lasts(seconds: u64) -> String {
    let (n, unit) = if seconds >= 60 {
        (seconds / 60, "minute")
    } else {
        (seconds, "second")
    };
    format!("{n} {unit}{}", if n == 1 { "" } else { "s" })
}

fn temp_path(path: &Path) -> PathBuf {
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("key");
    path.with_file_name(format!(".{name}.part"))
}

/// A new file only its owner can read and write.
fn create_private(path: &Path) -> std::io::Result<File> {
    let _ = std::fs::remove_file(path);
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)
}

/// Check the key can be saved at `path`, before the owner approves a key that
/// the hub gives only once.
pub fn check_can_save(path: &Path) -> Result<(), String> {
    let fail = |e: std::io::Error| format!("could not save a key in {}: {e}", path.display());
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(fail)?;
    }
    let temp = temp_path(path);
    create_private(&temp).map_err(fail)?;
    std::fs::remove_file(&temp).map_err(fail)
}

/// Save `key` at `path`, readable by its owner only. The file is written
/// beside `path` and renamed over it, so a key already there is replaced
/// whole or not at all.
pub fn save_key(path: &Path, key: &Key) -> Result<(), String> {
    let temp = temp_path(path);
    let written = create_private(&temp).and_then(|mut file| {
        file.write_all(format!("{}\n", key.expose()).as_bytes())?;
        file.sync_all()?;
        std::fs::rename(&temp, path)
    });
    written.map_err(|e| {
        let _ = std::fs::remove_file(&temp);
        format!(
            "could not save the key in {}: {e}. The hub gives a key once, so delete this runner's key on your account page and run `coilbox-runner login` again",
            path.display()
        )
    })
}

/// Run a login to its end. `say` gets every line for the owner, and `wait`
/// sleeps. Answers the sentence to stop with when the runner gets no key.
pub async fn login<W, F>(
    hub: &Hub,
    body: &LoginBody,
    key_file: &Path,
    say: &mut dyn FnMut(&str),
    mut wait: W,
) -> Result<(), String>
where
    W: FnMut(Duration) -> F,
    F: Future<Output = ()>,
{
    check_can_save(key_file)?;
    let started = loop {
        match start(hub, body).await {
            StartAnswer::Started(started) => break started,
            StartAnswer::Wait(time) => {
                say(&format!(
                    "The hub has had too many logins. Asking again in {} seconds.",
                    time.as_secs()
                ));
                wait(time).await;
            }
            StartAnswer::Outdated {
                logger_version,
                recorder_version,
            } => {
                return Err(format!(
                    "This runner is too old for the hub. The hub is at logger version {logger_version} and recorder version {recorder_version}, and this runner at {} and {}. Download the latest release from {RELEASES}",
                    body.logger_version, body.recorder_version
                ))
            }
            StartAnswer::Failed(error) => return Err(error),
        }
    };

    say(&format!(
        "To add this runner to your hub account:\n\n  1. Open {}\n  2. Type the code {}\n\nWaiting for you to approve {}. The code lasts {}.",
        started.verification_url,
        started.user_code,
        body.runner,
        lasts(started.expires_in)
    ));

    let ran_out = format!(
        "The code ran out before {} was approved. Run `coilbox-runner login` again.",
        body.runner
    );
    let deadline = Instant::now() + Duration::from_secs(started.expires_in);
    let interval = Duration::from_secs(started.interval);
    let mut next = interval;
    loop {
        wait(next).await;
        if Instant::now() >= deadline {
            return Err(ran_out);
        }
        next = interval;
        match poll(hub, &started.device_code, interval).await {
            PollAnswer::Key(key) => {
                save_key(key_file, &key)?;
                say(&format!(
                    "{} is added. The key is saved in {}.",
                    body.runner,
                    key_file.display()
                ));
                return Ok(());
            }
            PollAnswer::Pending => {}
            PollAnswer::Wait(time) => next = time,
            PollAnswer::Trouble(error) => say(&format!("{error}. Asking again.")),
            PollAnswer::Denied => {
                return Err(format!(
                    "{} was refused on the hub, so it has no key.",
                    body.runner
                ))
            }
            PollAnswer::Expired => {
                return Err(
                    "The code ran out or was already used. Run `coilbox-runner login` again."
                        .into(),
                )
            }
            PollAnswer::Failed(error) => return Err(error),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fake_hub::{FakeHub, Reply};
    use serde_json::json;
    use std::collections::{HashSet, VecDeque};
    use std::sync::{Arc, Mutex};

    const DEVICE_CODE: &str = "Zk3c0b7Jm1Qe9s2Lx8Vd4Tn6Ra5Wy0Hu7Gf3Pi1Bo";
    const KEY: &str = "cbrn_k9Vq2LmXp7Rt4Wz8";

    fn started(expires_in: u64, interval: u64) -> Reply {
        Reply::json(
            201,
            json!({ "login": {
                "device_code": DEVICE_CODE,
                "user_code": "WDJB-MJHT",
                "verification_url": "https://hub.coilbox.org/add-runner",
                "expires_in": expires_in,
                "interval": interval,
            }}),
        )
    }

    fn reason(status: u16, reason: &str) -> Reply {
        Reply::json(status, json!({ "error": "x", "reason": reason }))
    }

    fn with_retry_after(mut reply: Reply, seconds: &str) -> Reply {
        reply.headers.push(("Retry-After", seconds.into()));
        reply
    }

    /// A hub that answers start requests and poll requests from two queues,
    /// in order. An empty queue answers 500.
    fn hub(starts: Vec<Reply>, polls: Vec<Reply>) -> FakeHub {
        let starts = Mutex::new(VecDeque::from(starts));
        let polls = Mutex::new(VecDeque::from(polls));
        FakeHub::start(move |request| {
            let queue = match request.path.as_str() {
                "/api/v1/runner/logins" => &starts,
                "/api/v1/runner/logins/token" => &polls,
                _ => return Reply::json(404, json!({ "error": "no route" })),
            };
            queue
                .lock()
                .unwrap()
                .pop_front()
                .unwrap_or_else(|| Reply::json(500, json!({ "error": "the fake ran out" })))
        })
    }

    fn body() -> LoginBody {
        LoginBody {
            runner: "attic-1".into(),
            platform: "arm64-linux".into(),
            logger_version: 9,
            recorder_version: 5,
        }
    }

    /// What one login printed, waited and answered.
    struct Run {
        said: String,
        waits: Vec<Duration>,
        result: Result<(), String>,
    }

    async fn run_login(fake: &FakeHub, key_file: &Path) -> Run {
        let hub = Hub::without_key(&fake.base, crate::http::client().unwrap());
        let mut said = String::new();
        let waits = Arc::new(Mutex::new(Vec::new()));
        let log = waits.clone();
        let result = login(
            &hub,
            &body(),
            key_file,
            &mut |line| {
                said.push_str(line);
                said.push('\n');
            },
            move |d| {
                log.lock().unwrap().push(d);
                std::future::ready(())
            },
        )
        .await;
        let waits = waits.lock().unwrap().clone();
        Run {
            said,
            waits,
            result,
        }
    }

    /// Neither secret appears in anything the owner or a log could see.
    fn assert_no_secret(run: &Run) {
        let error = run.result.clone().err().unwrap_or_default();
        for secret in [DEVICE_CODE, KEY] {
            assert!(!run.said.contains(secret), "printed a secret: {}", run.said);
            assert!(!error.contains(secret), "error held a secret: {error}");
        }
    }

    #[tokio::test]
    async fn an_approved_login_saves_the_key_after_waiting_as_told() {
        let work = tempfile::tempdir().unwrap();
        let key_file = work.path().join("key");
        let fake = hub(
            vec![started(900, 5)],
            vec![
                Reply::json(202, json!({ "state": "pending" })),
                with_retry_after(reason(429, "too_many_requests"), "7"),
                Reply::json(503, json!({ "error": "down for a moment" })),
                Reply::json(200, json!({ "key": KEY })),
            ],
        );

        let run = run_login(&fake, &key_file).await;

        assert_eq!(run.result, Ok(()));
        let s = Duration::from_secs;
        assert_eq!(run.waits, [s(5), s(5), s(7), s(5)]);
        assert_eq!(
            std::fs::read_to_string(&key_file).unwrap(),
            format!("{KEY}\n")
        );
        assert!(run.said.contains("Open https://hub.coilbox.org/add-runner"));
        assert!(run.said.contains("Type the code WDJB-MJHT"));
        assert!(run.said.contains("The code lasts 15 minutes."));
        assert!(run.said.contains("attic-1 is added. The key is saved in"));
        assert_no_secret(&run);

        let seen = fake.requests();
        assert!(
            seen.iter().all(|(_, auth, _)| auth.is_none()),
            "no Authorization header"
        );
        let sent: Value = serde_json::from_str(&seen[0].2).unwrap();
        assert_eq!(
            sent,
            json!({ "runner": "attic-1", "platform": "arm64-linux", "logger_version": 9, "recorder_version": 5 })
        );
        for (_, _, body) in &seen[1..] {
            let sent: Value = serde_json::from_str(body).unwrap();
            assert_eq!(sent, json!({ "device_code": DEVICE_CODE }));
        }
        assert_eq!(seen.len(), 5);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn the_key_file_is_readable_by_its_owner_only() {
        use std::os::unix::fs::PermissionsExt;
        let work = tempfile::tempdir().unwrap();
        let key_file = work.path().join("key");
        // A key already there, readable by anyone, is replaced by a private one.
        std::fs::write(&key_file, "cbrn_old\n").unwrap();
        std::fs::set_permissions(&key_file, std::fs::Permissions::from_mode(0o644)).unwrap();
        let fake = hub(
            vec![started(900, 5)],
            vec![Reply::json(200, json!({ "key": KEY }))],
        );

        assert_eq!(run_login(&fake, &key_file).await.result, Ok(()));

        let mode = std::fs::metadata(&key_file).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
        assert_eq!(
            std::fs::read_to_string(&key_file).unwrap(),
            format!("{KEY}\n")
        );
    }

    #[tokio::test]
    async fn a_refusal_stops_with_no_key() {
        let work = tempfile::tempdir().unwrap();
        let key_file = work.path().join("key");
        let fake = hub(vec![started(900, 5)], vec![reason(403, "denied")]);
        let run = run_login(&fake, &key_file).await;
        let error = run.result.clone().unwrap_err();
        assert!(error.contains("attic-1 was refused"), "{error}");
        assert!(!key_file.exists());
        assert_no_secret(&run);
    }

    #[tokio::test]
    async fn an_expired_code_says_to_log_in_again() {
        let work = tempfile::tempdir().unwrap();
        let key_file = work.path().join("key");
        let fake = hub(
            vec![started(900, 5)],
            vec![
                Reply::json(202, json!({ "state": "pending" })),
                reason(404, "expired"),
            ],
        );
        let run = run_login(&fake, &key_file).await;
        let error = run.result.clone().unwrap_err();
        assert!(
            error.contains("Run `coilbox-runner login` again"),
            "{error}"
        );
        assert!(!key_file.exists());
        assert_no_secret(&run);
    }

    #[tokio::test]
    async fn an_outdated_runner_is_told_before_any_code_is_shown() {
        let work = tempfile::tempdir().unwrap();
        let fake = hub(
            vec![Reply::json(
                409,
                json!({ "error": "x", "reason": "outdated", "logger_version": 11, "recorder_version": 6 }),
            )],
            Vec::new(),
        );
        let run = run_login(&fake, &work.path().join("key")).await;
        let error = run.result.unwrap_err();
        assert!(error.contains("too old"), "{error}");
        assert!(
            error.contains("logger version 11 and recorder version 6"),
            "{error}"
        );
        assert!(error.contains(RELEASES), "{error}");
        assert!(run.said.is_empty());
        assert_eq!(fake.requests().len(), 1, "no poll after outdated");
    }

    #[tokio::test]
    async fn a_busy_hub_is_asked_to_start_again_after_retry_after() {
        let work = tempfile::tempdir().unwrap();
        let fake = hub(
            vec![
                with_retry_after(reason(429, "too_many_requests"), "12"),
                started(900, 5),
            ],
            vec![Reply::json(200, json!({ "key": KEY }))],
        );
        let run = run_login(&fake, &work.path().join("key")).await;
        assert_eq!(run.result, Ok(()));
        assert_eq!(run.waits, [Duration::from_secs(12), Duration::from_secs(5)]);
    }

    #[tokio::test]
    async fn a_bad_start_request_stops_with_the_hub_s_words() {
        let work = tempfile::tempdir().unwrap();
        let fake = hub(
            vec![Reply::json(
                400,
                json!({ "error": "runner must be text", "reason": "bad_request" }),
            )],
            Vec::new(),
        );
        let error = run_login(&fake, &work.path().join("key"))
            .await
            .result
            .unwrap_err();
        assert!(error.contains("runner must be text"), "{error}");
    }

    #[tokio::test]
    async fn trouble_while_waiting_is_retried_until_the_code_runs_out() {
        let work = tempfile::tempdir().unwrap();
        let key_file = work.path().join("key");
        // The hub is down for every poll. A one second code with real waits
        // of a tenth of a second asks several times, then gives up.
        let fake = hub(vec![started(1, 0)], Vec::new());
        let hub = Hub::without_key(&fake.base, crate::http::client().unwrap());
        let mut said = String::new();
        let result = login(
            &hub,
            &body(),
            &key_file,
            &mut |line| said.push_str(line),
            |_| tokio::time::sleep(Duration::from_millis(100)),
        )
        .await;
        let error = result.unwrap_err();
        assert!(error.contains("The code ran out"), "{error}");
        let polls = fake.requests().len() - 1;
        assert!(polls > 1, "asked {polls} times");
        assert!(said.contains("Asking again."));
        assert!(!said.contains(DEVICE_CODE));
    }

    #[test]
    fn neither_secret_shows_in_debug_output() {
        let Ok(started) = serde_json::from_value::<Started>(json!({
            "device_code": DEVICE_CODE, "user_code": "WDJB-MJHT",
            "verification_url": "https://h.example/add-runner", "expires_in": 900, "interval": 5,
        })) else {
            panic!("a login");
        };
        assert!(!format!("{started:?}").contains(DEVICE_CODE));
        let answer = read_poll(
            200,
            None,
            format!(r#"{{"key":"{KEY}"}}"#).as_bytes(),
            Duration::ZERO,
        );
        assert!(matches!(answer, PollAnswer::Key(_)));
        assert!(!format!("{answer:?}").contains(KEY));
    }

    #[test]
    fn a_code_s_life_reads_in_minutes() {
        assert_eq!(lasts(900), "15 minutes");
        assert_eq!(lasts(60), "1 minute");
        assert_eq!(lasts(59), "59 seconds");
        assert_eq!(lasts(1), "1 second");
    }

    #[test]
    fn the_saved_key_survives_clearing_scratch_and_the_disk_budget() {
        let work = tempfile::tempdir().unwrap();
        let text = format!(
            "hub = \"https://h.example\"\nrunner = \"a\"\nwork_dir = {:?}\n",
            work.path().to_str().unwrap()
        );
        let config = crate::config::parse(&text, None).unwrap();
        save_key(&config.key_file(), &Key::parse(KEY).unwrap()).unwrap();

        let leftover = config.scratch_dir().join("claim-1");
        std::fs::create_dir_all(&leftover).unwrap();
        std::fs::write(leftover.join("replay.sdfz"), b"x").unwrap();
        let content = config.content_dir();
        std::fs::create_dir_all(content.join("maps")).unwrap();
        std::fs::write(content.join("maps/a.sd7"), vec![0u8; 100]).unwrap();
        crate::budget::record(&config.work_dir, "map:a", vec!["maps/a.sd7".into()]).unwrap();

        crate::claim::clear_scratch(&config.scratch_dir());
        let deleted = crate::budget::enforce(&config.work_dir, &content, 0, &HashSet::new());

        assert!(!leftover.exists(), "scratch was cleared");
        assert_eq!(deleted, ["map:a"], "the budget deleted content");
        assert_eq!(config.find_key().unwrap().expose(), KEY);
    }
}
