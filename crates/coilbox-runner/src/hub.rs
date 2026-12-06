//! The runner's half of `hub-php/docs/replay-runners.md` in coilbox-hub: claim a
//! replay, renew the claim, and say it is done or why it failed.
//!
//! Each answer is read by a pure function of its status, its `Retry-After` and
//! its body, so the reading is tested without a hub.

use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::config::{Config, Restriction};

/// How long to wait when the hub says to wait and gives no `Retry-After`. The
/// hub's `idle_seconds`, as `replay-runners.md` gives it.
pub const IDLE_WAIT: Duration = Duration::from_secs(300);

/// The largest hub answer read. Every answer is a few short fields.
const ANSWER_LIMIT: usize = 64 * 1024;

/// How long one request to the hub may take.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(60);

/// What the runner sends to `POST /api/v1/runner/claims`. A restriction the
/// owner did not set is left out.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct ClaimBody {
    pub runner: String,
    pub platform: String,
    pub logger_version: u32,
    pub recorder_version: u32,
    pub track_format: u32,
    /// The version of the match stats files this runner makes.
    pub stats_version: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub games: Option<Restriction>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub engines: Option<Restriction>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_duration: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_players: Option<u64>,
}

impl ClaimBody {
    /// The body for this runner, with the versions it was built with.
    pub fn new(config: &Config, platform: &str) -> Self {
        Self {
            runner: config.runner.clone(),
            platform: platform.to_string(),
            logger_version: coilbox_replay::analysis::log::LOGGER_VERSION,
            recorder_version: u32::from(coilbox_track_thin::RECORDER_VERSION),
            track_format: u32::from(coilbox_track::FORMAT_VERSION),
            stats_version: coilbox_match_stats::STATS_VERSION,
            games: config.limits.games.clone(),
            engines: config.limits.engines.clone(),
            max_duration: config.limits.max_duration,
            max_players: config.limits.max_players,
        }
    }
}

/// The replay a claim is for. Only `game_id`, `url`, `sha256` and `size` are
/// never null.
#[derive(Debug, Clone, Deserialize, PartialEq)]
pub struct ClaimedReplay {
    pub game_id: String,
    pub url: String,
    pub sha256: String,
    pub size: u64,
    #[serde(default)]
    pub engine: Option<String>,
    #[serde(default)]
    pub game: Option<String>,
    #[serde(default)]
    pub game_version: Option<String>,
    #[serde(default)]
    pub map: Option<String>,
    #[serde(default)]
    pub duration: Option<u64>,
}

/// The listed track a `stats` or `newer_stats` claim makes its file from.
#[derive(Debug, Clone, Deserialize, PartialEq)]
pub struct ClaimedTrack {
    pub url: String,
    pub sha256: String,
    pub size: u64,
}

/// Where a `stats` or `newer_stats` claim fetches the replay's kept log, and
/// the version of the logger that wrote it. `logger_version` is `None` from a
/// hub too old to send it.
#[derive(Debug, Clone, Deserialize, PartialEq)]
pub struct ClaimedLog {
    pub url: String,
    #[serde(default)]
    pub logger_version: Option<u32>,
}

/// A claim the hub gave. `track` and `log` come only with a `stats` or
/// `newer_stats` claim.
#[derive(Debug, Clone, Deserialize, PartialEq)]
pub struct Claim {
    pub id: String,
    pub need: String,
    pub expires_at: u64,
    pub lease_seconds: u64,
    pub replay: ClaimedReplay,
    #[serde(default)]
    pub track: Option<ClaimedTrack>,
    #[serde(default)]
    pub log: Option<ClaimedLog>,
}

/// What the hub said to a claim request.
#[derive(Debug, Clone, PartialEq)]
pub enum ClaimAnswer {
    Claimed(Box<Claim>),
    /// Nothing now (`204`), too many claims (`409`) or too many requests
    /// (`429`). Wait this long and ask again.
    Wait {
        wait: Duration,
        why: String,
    },
    /// The runner is too old to take work. The hub's current versions.
    /// `stats_version` is `None` from a hub too old to send it.
    Outdated {
        logger_version: u64,
        recorder_version: u64,
        stats_version: Option<u64>,
    },
    /// The hub will not take this runner's requests: a bad key or a bad body.
    /// Asking again gets the same answer.
    Refused {
        status: u16,
        error: String,
    },
    /// The hub is in trouble, or answered in a way this runner does not read.
    /// Worth asking again after a wait.
    Trouble(String),
}

/// What the hub said to a renew, done or fail.
#[derive(Debug, Clone, PartialEq)]
pub enum ClaimUpdate {
    /// The hub did it. For a renew, the lease it gave.
    Ok { lease_seconds: Option<u64> },
    /// The claim is gone: it ran out and another runner took the replay, or
    /// the id is not this account's. Stop work on it.
    Lapsed,
    /// The hub refused or could not be asked. `error` says what happened.
    Other { status: Option<u16>, error: String },
}

/// Seconds from a `Retry-After` header. Only the whole seconds form is read.
/// The hub sends nothing else.
pub fn retry_after(header: Option<&str>) -> Option<Duration> {
    header?.trim().parse::<u64>().ok().map(Duration::from_secs)
}

pub fn text(body: &Value, key: &str) -> Option<String> {
    body.get(key).and_then(Value::as_str).map(str::to_string)
}

pub fn error_of(status: u16, body: &Value) -> String {
    text(body, "error").unwrap_or_else(|| format!("the hub answered {status}"))
}

/// Read a claim answer.
pub fn read_claim_answer(status: u16, retry: Option<&str>, body: &[u8]) -> ClaimAnswer {
    let json: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
    let reason = text(&json, "reason");
    let wait = |why: &str| ClaimAnswer::Wait {
        wait: retry_after(retry).unwrap_or(IDLE_WAIT),
        why: why.to_string(),
    };
    match (status, reason.as_deref()) {
        (201, _) => match json
            .get("claim")
            .cloned()
            .map(serde_json::from_value::<Claim>)
        {
            Some(Ok(claim)) => ClaimAnswer::Claimed(Box::new(claim)),
            _ => ClaimAnswer::Trouble("the hub's claim answer did not hold a claim".into()),
        },
        (204, _) => wait("the hub has nothing for this runner now"),
        (409, Some("outdated")) => ClaimAnswer::Outdated {
            logger_version: json
                .get("logger_version")
                .and_then(Value::as_u64)
                .unwrap_or(0),
            recorder_version: json
                .get("recorder_version")
                .and_then(Value::as_u64)
                .unwrap_or(0),
            stats_version: json.get("stats_version").and_then(Value::as_u64),
        },
        (409, Some("too_many_claims")) => wait("this account holds as many claims as it may"),
        (429, _) => wait("this account has asked for work too often"),
        (400 | 401 | 403, _) => ClaimAnswer::Refused {
            status,
            error: error_of(status, &json),
        },
        _ => ClaimAnswer::Trouble(error_of(status, &json)),
    }
}

/// Read a renew, done or fail answer.
pub fn read_update(status: u16, body: &[u8]) -> ClaimUpdate {
    let json: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
    match status {
        200 | 204 => ClaimUpdate::Ok {
            lease_seconds: json
                .get("claim")
                .and_then(|c| c.get("lease_seconds"))
                .and_then(Value::as_u64),
        },
        404 if text(&json, "reason").as_deref() == Some("lapsed") => ClaimUpdate::Lapsed,
        _ => ClaimUpdate::Other {
            status: Some(status),
            error: error_of(status, &json),
        },
    }
}

/// Why a claim failed, as the hub's `fail` route names it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reason {
    NoReplay,
    NoEngine,
    NoGame,
    NoMap,
    Diverged,
    Timeout,
    Crashed,
    /// Only for a `stats` or `newer_stats` claim: the track lacks what the
    /// stats file needs.
    TrackUnusable,
    Refused,
}

impl Reason {
    pub fn code(self) -> &'static str {
        match self {
            Self::NoReplay => "no_replay",
            Self::NoEngine => "no_engine",
            Self::NoGame => "no_game",
            Self::NoMap => "no_map",
            Self::Diverged => "diverged",
            Self::Timeout => "timeout",
            Self::Crashed => "crashed",
            Self::TrackUnusable => "track_unusable",
            Self::Refused => "refused",
        }
    }
}

/// The most of a failure's detail the hub keeps. Longer is not refused, so this
/// only saves sending what would be cut.
pub const DETAIL_CHARS: usize = 2000;

/// `detail` cut to what the hub keeps.
pub fn clip_detail(detail: &str) -> String {
    detail.chars().take(DETAIL_CHARS).collect()
}

/// The largest kept log read. The hub keeps a log it took in one request, and
/// its web server refuses bodies over 5 MB (`replay-analyses.md`).
const LOG_LIMIT: usize = 5 * 1024 * 1024;

/// What the hub said to a request for a claim's kept log.
#[derive(Debug, Clone, PartialEq)]
pub enum LogAnswer {
    Log(String),
    /// The claim is gone. Stop work on it.
    Lapsed,
    /// The replay keeps no analysis.
    NoLog,
    /// The hub refused or could not be asked.
    Other(String),
}

/// Read a log answer.
pub fn read_log_answer(status: u16, body: &[u8]) -> LogAnswer {
    if status == 200 {
        return match std::str::from_utf8(body) {
            Ok(text) => LogAnswer::Log(text.to_string()),
            Err(_) => LogAnswer::Other("the hub's log is not UTF-8 text".into()),
        };
    }
    let json: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
    match (status, text(&json, "reason").as_deref()) {
        (404, Some("lapsed")) => LogAnswer::Lapsed,
        (404, Some("no_log")) => LogAnswer::NoLog,
        _ => LogAnswer::Other(error_of(status, &json)),
    }
}

/// The runner's side of the conversation.
pub struct Hub {
    base: String,
    /// `None` for `login`, which asks for a key and so has none to send.
    key: Option<String>,
    client: reqwest::Client,
}

/// A request that came back.
pub struct Answer {
    pub status: u16,
    pub retry_after: Option<String>,
    pub body: Vec<u8>,
}

impl Hub {
    pub fn new(base: &str, key: &str, client: reqwest::Client) -> Self {
        Self {
            base: base.trim_end_matches('/').to_string(),
            key: Some(key.to_string()),
            client,
        }
    }

    /// A hub that sends no `Authorization` header.
    pub fn without_key(base: &str, client: reqwest::Client) -> Self {
        Self {
            base: base.trim_end_matches('/').to_string(),
            key: None,
            client,
        }
    }

    pub async fn post(&self, path: &str, body: Option<String>) -> Result<Answer, String> {
        let url = coilbox_hub_client::endpoint::api_url(&self.base, path, "Talking to the hub")?;
        let mut request = self
            .client
            .post(&url)
            .timeout(REQUEST_TIMEOUT)
            .header(reqwest::header::ACCEPT, "application/json");
        if let Some(key) = &self.key {
            request = request.bearer_auth(key);
        }
        if let Some(body) = body {
            request = request
                .header(reqwest::header::CONTENT_TYPE, "application/json")
                .body(body);
        }
        let response = request.send().await.map_err(|e| {
            format!(
                "could not reach the hub at {}: {e}",
                coilbox_hub_client::endpoint::host_of(&url)
            )
        })?;
        let status = response.status().as_u16();
        let retry_after = response
            .headers()
            .get(reqwest::header::RETRY_AFTER)
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);
        let body = coilbox_hub_client::endpoint::read_capped(response, ANSWER_LIMIT).await?;
        Ok(Answer {
            status,
            retry_after,
            body,
        })
    }

    /// Whether `url` is on this hub, so the key may be sent to it.
    pub fn owns(&self, url: &str) -> bool {
        match (url::Url::parse(url), url::Url::parse(&self.base)) {
            (Ok(url), Ok(base)) => url.origin() == base.origin(),
            _ => false,
        }
    }

    /// Fetch a claim's kept log from `url`, its claim's `log.url`, which must
    /// be on this hub.
    pub async fn log(&self, url: &str) -> LogAnswer {
        if !self.owns(url) {
            return LogAnswer::Other(format!("the log's address {url} is not on the hub"));
        }
        let mut request = self.client.get(url).timeout(REQUEST_TIMEOUT);
        if let Some(key) = &self.key {
            request = request.bearer_auth(key);
        }
        let response = match request.send().await {
            Ok(response) => response,
            Err(e) => return LogAnswer::Other(format!("could not fetch the log: {e}")),
        };
        let status = response.status().as_u16();
        match coilbox_hub_client::endpoint::read_capped(response, LOG_LIMIT).await {
            Ok(body) => read_log_answer(status, &body),
            Err(e) => LogAnswer::Other(e),
        }
    }

    /// Ask for a replay to run.
    pub async fn claim(&self, body: &ClaimBody) -> ClaimAnswer {
        let json = match serde_json::to_string(body) {
            Ok(json) => json,
            Err(e) => return ClaimAnswer::Trouble(e.to_string()),
        };
        match self.post("/api/v1/runner/claims", Some(json)).await {
            Ok(answer) => {
                read_claim_answer(answer.status, answer.retry_after.as_deref(), &answer.body)
            }
            Err(e) => ClaimAnswer::Trouble(e),
        }
    }

    async fn update(&self, id: &str, action: &str, body: Option<String>) -> ClaimUpdate {
        let path = format!(
            "/api/v1/runner/claims/{}/{action}",
            crate::http::query_value(id)
        );
        match self.post(&path, body).await {
            Ok(answer) => read_update(answer.status, &answer.body),
            Err(error) => ClaimUpdate::Other {
                status: None,
                error,
            },
        }
    }

    pub async fn renew(&self, id: &str) -> ClaimUpdate {
        self.update(id, "renew", None).await
    }

    pub async fn done(&self, id: &str) -> ClaimUpdate {
        self.update(id, "done", None).await
    }

    pub async fn fail(&self, id: &str, reason: Reason, detail: &str) -> ClaimUpdate {
        let body = serde_json::json!({ "reason": reason.code(), "detail": clip_detail(detail) });
        self.update(id, "fail", Some(body.to_string())).await
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use crate::config::Limits;
    use serde_json::json;

    fn config(limits: Limits) -> Config {
        crate::config::Config {
            hub: "http://127.0.0.1:1".into(),
            runner: "attic-1".into(),
            key: None,
            work_dir: "w".into(),
            limits,
        }
    }

    #[test]
    fn a_claim_body_leaves_out_what_the_owner_did_not_set() {
        let body = serde_json::to_value(ClaimBody::new(&config(Limits::default()), "arm64-linux"))
            .unwrap();
        assert_eq!(
            body,
            json!({
                "runner": "attic-1",
                "platform": "arm64-linux",
                "logger_version": coilbox_replay::analysis::log::LOGGER_VERSION,
                "recorder_version": coilbox_track_thin::RECORDER_VERSION,
                "track_format": coilbox_track::FORMAT_VERSION,
                "stats_version": coilbox_match_stats::STATS_VERSION,
            })
        );
    }

    #[test]
    fn a_claim_body_carries_every_restriction_set() {
        let limits = Limits {
            games: Some(Restriction::Only(vec!["Beyond All Reason".into()])),
            engines: Some(Restriction::Except(vec!["2025.04.01".into()])),
            max_duration: Some(3600),
            max_players: Some(8),
            max_content_bytes: Some(1),
        };
        let body = serde_json::to_value(ClaimBody::new(&config(limits), "amd64-linux")).unwrap();
        assert_eq!(body["games"], json!({ "only": ["Beyond All Reason"] }));
        assert_eq!(body["engines"], json!({ "except": ["2025.04.01"] }));
        assert_eq!(body["max_duration"], 3600);
        assert_eq!(body["max_players"], 8);
        assert!(body.get("max_content_bytes").is_none());
    }

    /// A `201` body as `replay-runners.md` shows it. The URL's slashes are JSON
    /// escapes.
    pub const CLAIM: &str = r#"{"claim":{"id":"0b6f6c2e-6d0a-4c43-9d55-2f9a7c1e8b10","need":"analysis","expires_at":1794787560,"lease_seconds":900,"replay":{"game_id":"9f2c4b1ad07e5386c1f4a92b6e8d0375","url":"https:\/\/mirror.example\/r.sdfz","sha256":"77ab","size":684112,"engine":null,"game":"Beyond All Reason","game_version":null,"map":"Supreme Isthmus v1.8","duration":1830}}}"#;

    #[test]
    fn a_201_is_a_claim_with_its_replay() {
        let ClaimAnswer::Claimed(claim) = read_claim_answer(201, None, CLAIM.as_bytes()) else {
            panic!("a claim");
        };
        assert_eq!(claim.id, "0b6f6c2e-6d0a-4c43-9d55-2f9a7c1e8b10");
        assert_eq!(claim.lease_seconds, 900);
        assert_eq!(claim.replay.size, 684_112);
        assert!(claim.replay.url.ends_with("mirror.example/r.sdfz"));
        assert_eq!(claim.replay.engine, None);
        assert_eq!(claim.replay.duration, Some(1830));
        assert!(matches!(
            read_claim_answer(201, None, b"{}"),
            ClaimAnswer::Trouble(_)
        ));
    }

    #[test]
    fn a_stats_claim_carries_its_track_and_its_log_s_logger_version() {
        let body = r#"{"claim":{"id":"a","need":"stats","expires_at":1,"lease_seconds":900,"replay":{"game_id":"g","url":"u","sha256":"s","size":1},"track":{"url":"https://mirror.example/t.cbtrack","sha256":"5d41","size":2310455},"log":{"url":"https://hub.example/api/v1/runner/claims/a/log","logger_version":8,"new_field":true}}}"#;
        let ClaimAnswer::Claimed(claim) = read_claim_answer(201, None, body.as_bytes()) else {
            panic!("a claim");
        };
        assert_eq!(claim.track.unwrap().size, 2_310_455);
        assert_eq!(claim.log.unwrap().logger_version, Some(8));
        // A hub that has not sent the version yet still gives a claim.
        let older = body.replace(r#","logger_version":8"#, "");
        let ClaimAnswer::Claimed(claim) = read_claim_answer(201, None, older.as_bytes()) else {
            panic!("a claim");
        };
        assert_eq!(claim.log.unwrap().logger_version, None);
        let ClaimAnswer::Claimed(claim) = read_claim_answer(201, None, CLAIM.as_bytes()) else {
            panic!("a claim");
        };
        assert!(claim.track.is_none() && claim.log.is_none());
    }

    #[test]
    fn a_log_answer_is_the_text_or_why_not() {
        assert_eq!(read_log_answer(200, b"{}\n"), LogAnswer::Log("{}\n".into()));
        assert_eq!(
            read_log_answer(404, br#"{"error":"x","reason":"lapsed"}"#),
            LogAnswer::Lapsed
        );
        assert_eq!(
            read_log_answer(404, br#"{"error":"x","reason":"no_log"}"#),
            LogAnswer::NoLog
        );
        assert!(matches!(read_log_answer(500, b""), LogAnswer::Other(_)));
    }

    #[test]
    fn the_key_goes_only_to_the_hub_s_own_origin() {
        let hub = Hub::new("https://hub.example/", "k", crate::http::client().unwrap());
        assert!(hub.owns("https://hub.example/api/v1/runner/claims/a/log"));
        assert!(!hub.owns("https://mirror.example/api/v1/runner/claims/a/log"));
        assert!(!hub.owns("http://hub.example/api/v1/runner/claims/a/log"));
        assert!(!hub.owns("not a url"));
    }

    #[test]
    fn a_wait_obeys_retry_after_or_falls_back_to_the_idle_time() {
        let wait =
            |status, retry, body: &str| match read_claim_answer(status, retry, body.as_bytes()) {
                ClaimAnswer::Wait { wait, .. } => wait,
                other => panic!("a wait, not {other:?}"),
            };
        assert_eq!(wait(204, Some("120"), ""), Duration::from_secs(120));
        assert_eq!(wait(204, None, ""), IDLE_WAIT);
        assert_eq!(
            wait(204, Some("Wed, 21 Oct 2015 07:28:00 GMT"), ""),
            IDLE_WAIT
        );
        assert_eq!(
            wait(
                409,
                Some("30"),
                r#"{"error":"x","reason":"too_many_claims"}"#
            ),
            Duration::from_secs(30)
        );
        assert_eq!(
            wait(
                429,
                Some(" 7 "),
                r#"{"error":"x","reason":"too_many_requests"}"#
            ),
            Duration::from_secs(7)
        );
    }

    #[test]
    fn outdated_carries_the_hub_s_versions() {
        assert_eq!(
            read_claim_answer(
                409,
                None,
                br#"{"error":"x","reason":"outdated","logger_version":11,"recorder_version":6,"stats_version":8}"#
            ),
            ClaimAnswer::Outdated {
                logger_version: 11,
                recorder_version: 6,
                stats_version: Some(8),
            }
        );
        assert_eq!(
            read_claim_answer(
                409,
                None,
                br#"{"error":"x","reason":"outdated","logger_version":11,"recorder_version":6}"#
            ),
            ClaimAnswer::Outdated {
                logger_version: 11,
                recorder_version: 6,
                stats_version: None,
            }
        );
    }

    #[test]
    fn a_bad_key_or_body_is_refused_with_the_hub_s_words() {
        assert_eq!(
            read_claim_answer(401, None, br#"{"error":"That key does not work."}"#),
            ClaimAnswer::Refused {
                status: 401,
                error: "That key does not work.".into()
            }
        );
        assert!(matches!(
            read_claim_answer(
                400,
                None,
                br#"{"error":"runner must be text","reason":"bad_request"}"#
            ),
            ClaimAnswer::Refused { status: 400, .. }
        ));
        assert!(matches!(
            read_claim_answer(502, None, b"<html>bad gateway</html>"),
            ClaimAnswer::Trouble(_)
        ));
    }

    #[test]
    fn renew_done_and_fail_answers_read() {
        assert_eq!(
            read_update(
                200,
                br#"{"claim":{"id":"a","need":"analysis","expires_at":1,"lease_seconds":600}}"#
            ),
            ClaimUpdate::Ok {
                lease_seconds: Some(600)
            }
        );
        assert_eq!(
            read_update(204, b""),
            ClaimUpdate::Ok {
                lease_seconds: None
            }
        );
        assert_eq!(
            read_update(404, br#"{"error":"gone","reason":"lapsed"}"#),
            ClaimUpdate::Lapsed
        );
        assert!(matches!(
            read_update(400, br#"{"error":"bad reason","reason":"bad_request"}"#),
            ClaimUpdate::Other {
                status: Some(400),
                ..
            }
        ));
    }

    #[test]
    fn a_detail_is_cut_to_what_the_hub_keeps() {
        assert_eq!(clip_detail(&"é".repeat(2500)).chars().count(), DETAIL_CHARS);
        assert_eq!(clip_detail("short"), "short");
    }
}
