//! A fake hub on a loopback port, for testing the conversation over real HTTP.
//! It follows `fakes.rs` in coilbox-hub-client: a thread per connection and
//! blocking sockets, with a handler that answers each request.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};

pub struct Request {
    pub method: String,
    pub path: String,
    /// Header names lowercased.
    pub headers: HashMap<String, String>,
    pub body: Vec<u8>,
}

/// An answer: status, extra headers and a body, which may be empty.
pub struct Reply {
    pub status: u16,
    pub headers: Vec<(&'static str, String)>,
    pub body: Vec<u8>,
}

impl Reply {
    pub fn json(status: u16, body: serde_json::Value) -> Self {
        Self {
            status,
            headers: Vec::new(),
            body: body.to_string().into_bytes(),
        }
    }

    pub fn bytes(status: u16, body: Vec<u8>) -> Self {
        Self {
            status,
            headers: Vec::new(),
            body,
        }
    }

    pub fn empty(status: u16) -> Self {
        Self {
            status,
            headers: Vec::new(),
            body: Vec::new(),
        }
    }
}

/// One request as a test reads it back: `METHOD path`, its authorisation and
/// its body.
pub type Seen = (String, Option<String>, String);

type Handler = dyn Fn(&Request) -> Reply + Send + Sync;

pub struct FakeHub {
    pub base: String,
    /// Every request, as `METHOD path`, with its authorisation and body.
    pub seen: Arc<Mutex<Vec<Seen>>>,
}

impl FakeHub {
    pub fn start(handler: impl Fn(&Request) -> Reply + Send + Sync + 'static) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let handler: Arc<Handler> = Arc::new(handler);
        let seen = Arc::new(Mutex::new(Vec::new()));
        let log = seen.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(stream) = stream else { continue };
                let handler = handler.clone();
                let log = log.clone();
                std::thread::spawn(move || serve(stream, handler.as_ref(), &log));
            }
        });
        Self {
            base: format!("http://127.0.0.1:{port}"),
            seen,
        }
    }

    pub fn requests(&self) -> Vec<(String, Option<String>, String)> {
        self.seen.lock().unwrap().clone()
    }
}

fn serve(mut stream: TcpStream, handler: &Handler, log: &Mutex<Vec<Seen>>) {
    let Some(request) = read_request(&mut stream) else {
        return;
    };
    log.lock().unwrap().push((
        format!("{} {}", request.method, request.path),
        request.headers.get("authorization").cloned(),
        String::from_utf8_lossy(&request.body).into_owned(),
    ));
    let reply = handler(&request);
    let mut head = format!(
        "HTTP/1.1 {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n",
        reply.status,
        reply.body.len()
    );
    for (name, value) in &reply.headers {
        head.push_str(&format!("{name}: {value}\r\n"));
    }
    head.push_str("\r\n");
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(&reply.body);
    let _ = stream.flush();
}

fn read_request(stream: &mut TcpStream) -> Option<Request> {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 8192];
    let head_end = loop {
        let n = stream.read(&mut chunk).ok()?;
        if n == 0 {
            return None;
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(at) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break at + 4;
        }
    };
    let head = String::from_utf8_lossy(&buf[..head_end]).into_owned();
    let mut lines = head.lines();
    let mut first = lines.next()?.split(' ');
    let method = first.next()?.to_owned();
    let path = first.next()?.to_owned();
    let headers: HashMap<String, String> = lines
        .filter_map(|l| l.split_once(':'))
        .map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_owned()))
        .collect();
    let length: usize = headers
        .get("content-length")
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    while buf.len() < head_end + length {
        let n = stream.read(&mut chunk).ok()?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
    }
    Some(Request {
        method,
        path,
        headers,
        body: buf.split_off(head_end),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::{Config, Limits, Restriction};
    use crate::halt::{Halt, Why};
    use crate::hub::{ClaimAnswer, ClaimBody, ClaimUpdate, Hub, Reason};
    use serde_json::{json, Value};
    use std::time::Duration;

    const ID: &str = "0b6f6c2e-6d0a-4c43-9d55-2f9a7c1e8b10";

    fn hub_at(base: &str) -> Hub {
        Hub::new(base, "cbrn_secret", crate::http::client().unwrap())
    }

    fn body() -> ClaimBody {
        let config = Config {
            hub: String::new(),
            runner: "attic-1".into(),
            key: None,
            work_dir: "w".into(),
            limits: Limits {
                games: Some(Restriction::Only(vec!["Beyond All Reason".into()])),
                ..Limits::default()
            },
        };
        ClaimBody::new(&config, "amd64-linux")
    }

    #[tokio::test]
    async fn claim_renew_done_and_fail_go_to_the_hub_with_the_key() {
        let fake = FakeHub::start(|request| {
            match (request.method.as_str(), request.path.as_str()) {
                ("POST", "/api/v1/runner/claims") => {
                    Reply::json(201, serde_json::from_str(crate::hub::tests::CLAIM).unwrap())
                }
                ("POST", path) if path.ends_with("/renew") => Reply::json(
                    200,
                    json!({ "claim": { "id": ID, "need": "analysis", "expires_at": 2, "lease_seconds": 900 } }),
                ),
                ("POST", path) if path.ends_with("/done") || path.ends_with("/fail") => {
                    Reply::empty(204)
                }
                _ => Reply::json(404, json!({ "error": "no route" })),
            }
        });
        let hub = hub_at(&fake.base);

        let ClaimAnswer::Claimed(claim) = hub.claim(&body()).await else {
            panic!("a claim");
        };
        assert_eq!(claim.id, ID);
        assert_eq!(
            hub.renew(ID).await,
            ClaimUpdate::Ok {
                lease_seconds: Some(900)
            }
        );
        assert_eq!(
            hub.done(ID).await,
            ClaimUpdate::Ok {
                lease_seconds: None
            }
        );
        assert_eq!(
            hub.fail(
                ID,
                Reason::NoMap,
                "Supreme Isthmus v1.8 is on none of the map sources."
            )
            .await,
            ClaimUpdate::Ok {
                lease_seconds: None
            }
        );

        let seen = fake.requests();
        let paths: Vec<&str> = seen.iter().map(|(p, _, _)| p.as_str()).collect();
        assert_eq!(
            paths,
            [
                "POST /api/v1/runner/claims".to_string(),
                format!("POST /api/v1/runner/claims/{ID}/renew"),
                format!("POST /api/v1/runner/claims/{ID}/done"),
                format!("POST /api/v1/runner/claims/{ID}/fail"),
            ]
        );
        assert!(seen
            .iter()
            .all(|(_, auth, _)| auth.as_deref() == Some("Bearer cbrn_secret")));
        let sent: Value = serde_json::from_str(&seen[0].2).unwrap();
        assert_eq!(sent["games"], json!({ "only": ["Beyond All Reason"] }));
        assert!(sent.get("engines").is_none());
        let failed: Value = serde_json::from_str(&seen[3].2).unwrap();
        assert_eq!(failed["reason"], "no_map");
        assert!(seen[1].2.is_empty(), "a renew has no body");
    }

    #[tokio::test]
    async fn a_204_waits_as_long_as_retry_after_says() {
        let fake = FakeHub::start(|_| Reply {
            status: 204,
            headers: vec![("Retry-After", "42".into())],
            body: Vec::new(),
        });
        assert!(matches!(
            hub_at(&fake.base).claim(&body()).await,
            ClaimAnswer::Wait { wait, .. } if wait == Duration::from_secs(42)
        ));
    }

    #[tokio::test]
    async fn an_unreachable_hub_is_trouble_not_a_refusal() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        drop(listener);
        assert!(matches!(
            hub_at(&base).claim(&body()).await,
            ClaimAnswer::Trouble(_)
        ));
        assert!(matches!(
            hub_at(&base).renew(ID).await,
            ClaimUpdate::Other { status: None, .. }
        ));
    }

    #[tokio::test]
    async fn a_lapsed_renew_stops_the_claim() {
        let fake =
            FakeHub::start(|_| Reply::json(404, json!({ "error": "gone", "reason": "lapsed" })));
        let hub = std::sync::Arc::new(hub_at(&fake.base));
        let halt = Halt::new();
        // A three second lease renews every second.
        crate::claim::renew_on_a_timer(hub, ID.into(), 3, halt.clone()).await;
        assert_eq!(halt.why(), Some(Why::Lapsed));
        assert_eq!(fake.requests().len(), 1);
    }

    // ------------------------------------------------------------ a claim's results

    const GAME_ID: &str = "9f2c4b1ad07e5386c1f4a92b6e8d0375";

    /// How a hub answers that keeps the analysis, already lists the track,
    /// answers a stats file with `stats`, and takes done and fail.
    fn results_reply(request: &Request, stats: &Value) -> Reply {
        let path = request.path.as_str();
        match path {
            _ if path.ends_with("/analyses") => Reply::json(
                202,
                json!({ "analysis": { "id": 1, "state": "kept", "reason": null } }),
            ),
            _ if path.ends_with("/tracks/uploads") => Reply::json(
                200,
                json!({ "track": { "state": "listed", "recorder_version": coilbox_track_thin::RECORDER_VERSION } }),
            ),
            _ if path.ends_with("/stats") => Reply::json(202, stats.clone()),
            _ if path.ends_with("/done") || path.ends_with("/fail") => Reply::empty(204),
            _ => Reply::json(404, json!({ "error": "no route" })),
        }
    }

    fn results_hub(stats: Value) -> FakeHub {
        FakeHub::start(move |request| results_reply(request, &stats))
    }

    fn worker_for(fake: &FakeHub, scratch: &std::path::Path) -> crate::claim::Worker {
        let client = crate::http::client().unwrap();
        crate::claim::Worker {
            hub: std::sync::Arc::new(Hub::new(&fake.base, "cbrn_secret", client.clone())),
            hub_url: fake.base.clone(),
            key: "cbrn_secret".into(),
            content: crate::content::Content {
                dir: scratch.join("content"),
                work_dir: scratch.to_path_buf(),
                hub: fake.base.clone(),
                client,
            },
            scratch_root: scratch.to_path_buf(),
        }
    }

    fn claim() -> crate::hub::Claim {
        let ClaimAnswer::Claimed(claim) =
            crate::hub::read_claim_answer(201, None, crate::hub::tests::CLAIM.as_bytes())
        else {
            panic!("a claim");
        };
        *claim
    }

    /// Send a claim's results: a log, a track file of a few bytes, and `stats`.
    async fn send_results(fake: &FakeHub, stats: Option<&[u8]>) -> crate::claim::Ended {
        let scratch = tempfile::tempdir().unwrap();
        std::fs::write(crate::job::track_path(scratch.path()), b"a track").unwrap();
        let worker = worker_for(fake, scratch.path());
        let say = |_: &str| {};
        worker
            .send_results(
                &claim(),
                &Halt::new(),
                &say,
                "{\"kind\":\"game_over\"}\n",
                scratch.path(),
                &std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false)),
                stats,
            )
            .await
    }

    fn paths(fake: &FakeHub) -> Vec<String> {
        fake.requests()
            .into_iter()
            .map(|(path, _, _)| path)
            .collect()
    }

    #[tokio::test]
    async fn a_claim_sends_its_log_then_its_track_then_its_stats_file() {
        let fake = results_hub(
            json!({ "stats": { "id": 3, "game_id": GAME_ID, "stats_version": 7, "state": "kept", "reason": null } }),
        );

        let ended = send_results(&fake, Some(b"gzip bytes")).await;

        assert_eq!(ended, crate::claim::Ended::Done);
        assert_eq!(
            paths(&fake),
            [
                format!("POST /api/v1/replays/{GAME_ID}/analyses"),
                format!("POST /api/v1/replays/{GAME_ID}/tracks/uploads"),
                format!("POST /api/v1/replays/{GAME_ID}/stats"),
                format!("POST /api/v1/runner/claims/{ID}/done"),
            ]
        );
        let seen = fake.requests();
        let stats: Value = serde_json::from_str(&seen[2].2).unwrap();
        assert_eq!(stats["stats_version"], coilbox_match_stats::STATS_VERSION);
        assert_eq!(stats["file"], "Z3ppcCBieXRlcw==");
        assert_eq!(seen[2].1.as_deref(), Some("Bearer cbrn_secret"));
    }

    #[tokio::test]
    async fn a_refused_stats_file_fails_the_claim_with_refused() {
        let fake = results_hub(
            json!({ "stats": { "id": 3, "game_id": GAME_ID, "stats_version": 7, "state": "refused", "reason": "count_mismatch" } }),
        );

        let ended = send_results(&fake, Some(b"gzip bytes")).await;

        assert_eq!(ended, crate::claim::Ended::Failed(Reason::Refused));
        let seen = fake.requests();
        let (last, _, body) = seen.last().unwrap();
        assert_eq!(last, &format!("POST /api/v1/runner/claims/{ID}/fail"));
        let failed: Value = serde_json::from_str(body).unwrap();
        assert_eq!(failed["reason"], "refused");
        assert!(failed["detail"]
            .as_str()
            .unwrap()
            .contains("count_mismatch"));
        assert!(!paths(&fake).iter().any(|p| p.ends_with("/done")));
    }

    #[tokio::test]
    async fn a_claim_with_no_stats_file_still_sends_its_log_and_track_and_is_done() {
        let fake = results_hub(json!({}));

        let ended = send_results(&fake, None).await;

        assert_eq!(ended, crate::claim::Ended::Done);
        assert_eq!(
            paths(&fake),
            [
                format!("POST /api/v1/replays/{GAME_ID}/analyses"),
                format!("POST /api/v1/replays/{GAME_ID}/tracks/uploads"),
                format!("POST /api/v1/runner/claims/{ID}/done"),
            ]
        );
    }

    #[tokio::test]
    async fn a_stats_file_the_hub_cannot_take_leaves_the_claim_done() {
        let fake = FakeHub::start(|request| {
            if request.path.ends_with("/stats") {
                return Reply::json(409, json!({ "error": "No track.", "reason": "no_track" }));
            }
            results_reply(request, &json!({}))
        });

        let ended = send_results(&fake, Some(b"gzip bytes")).await;

        assert_eq!(ended, crate::claim::Ended::Done);
        assert!(paths(&fake).last().unwrap().ends_with("/done"));
    }

    #[tokio::test]
    async fn a_claim_for_a_need_this_runner_does_not_know_is_let_go_untouched() {
        let fake = results_hub(json!({}));
        let scratch = tempfile::tempdir().unwrap();
        let worker = worker_for(&fake, scratch.path());
        let mut claim = claim();
        claim.need = "summary".into();

        let (ended, needs) = worker.work(&claim, &Halt::new()).await;

        assert!(matches!(ended, crate::claim::Ended::Dropped(ref why) if why.contains("summary")));
        assert!(needs.is_empty());
        assert!(fake.requests().is_empty());
    }

    // ------------------------------------------------------------ a stats claim

    const TRACK_PATH: &str = "/mirror/track.cbtrack";
    const LOG: &str = "{\"kind\":\"game_start\",\"frame\":0}\n{\"kind\":\"game_over\",\"frame\":180,\"winners\":[1],\"teams\":[{\"team\":0,\"unitsProduced\":0,\"unitsDied\":0}]}\n";

    /// A track of a match with no units, from `recorder_version`, holding one
    /// unit type when `with_types`.
    fn track_bytes(recorder_version: u16, with_types: bool) -> Vec<u8> {
        use coilbox_track::{Settings, Track, UnitType};
        let mut track = Track::new(Settings {
            recorder_version,
            first_frame: 0,
            last_frame: 180,
            window_length: 100,
            game_id: [0x9f; 16],
            ..Settings::default()
        });
        track.info.unit_defs = vec!["tank".into()];
        track.info.unit_footprints = vec![[16, 16]];
        if with_types {
            track.info.unit_types = vec![UnitType {
                engine_id: 1,
                mobile: true,
                metal_cost: 100.0,
                ..UnitType::default()
            }];
        }
        track.to_bytes().unwrap()
    }

    /// A hub that serves the kept log and, as the mirror, `track`, and keeps
    /// the stats file it is sent.
    fn stats_hub(track: Vec<u8>) -> FakeHub {
        FakeHub::start(move |request| {
            let path = request.path.as_str();
            match (request.method.as_str(), path) {
                ("GET", TRACK_PATH) => Reply::bytes(200, track.clone()),
                ("GET", _) if path.ends_with("/log") => Reply::bytes(200, LOG.into()),
                _ => results_reply(
                    request,
                    &json!({ "stats": { "id": 3, "game_id": GAME_ID, "stats_version": 7, "state": "kept", "reason": null } }),
                ),
            }
        })
    }

    fn stats_claim(fake: &FakeHub, track: &[u8], logger_version: Option<u32>) -> crate::hub::Claim {
        use sha2::Digest;
        let mut claim = claim();
        claim.need = "stats".into();
        claim.track = Some(crate::hub::ClaimedTrack {
            url: format!("{}{TRACK_PATH}", fake.base),
            sha256: crate::http::hex(&sha2::Sha256::digest(track)),
            size: track.len() as u64,
        });
        claim.log = Some(crate::hub::ClaimedLog {
            url: format!("{}/api/v1/runner/claims/{ID}/log", fake.base),
            logger_version,
        });
        claim
    }

    async fn work_stats(
        track: Vec<u8>,
        logger_version: Option<u32>,
    ) -> (FakeHub, crate::claim::Ended) {
        let fake = stats_hub(track.clone());
        let scratch = tempfile::tempdir().unwrap();
        let worker = worker_for(&fake, scratch.path());
        let claim = stats_claim(&fake, &track, logger_version);
        let (ended, needs) = worker.work(&claim, &Halt::new()).await;
        assert!(needs.is_empty(), "a stats claim needs no content");
        assert_eq!(
            std::fs::read_dir(scratch.path()).unwrap().count(),
            0,
            "nothing is left in the scratch folder, and no content was fetched"
        );
        (fake, ended)
    }

    fn fail_body(fake: &FakeHub) -> Value {
        let seen = fake.requests();
        let (last, _, body) = seen.last().unwrap();
        assert_eq!(last, &format!("POST /api/v1/runner/claims/{ID}/fail"));
        serde_json::from_str(body).unwrap()
    }

    #[tokio::test]
    async fn a_stats_claim_fetches_the_log_and_track_and_sends_one_stats_file() {
        let (fake, ended) = work_stats(track_bytes(6, true), Some(8)).await;

        assert_eq!(ended, crate::claim::Ended::Done);
        assert_eq!(
            paths(&fake),
            [
                format!("GET /api/v1/runner/claims/{ID}/log"),
                format!("GET {TRACK_PATH}"),
                format!("POST /api/v1/replays/{GAME_ID}/stats"),
                format!("POST /api/v1/runner/claims/{ID}/done"),
            ]
        );
        let seen = fake.requests();
        assert_eq!(seen[0].1.as_deref(), Some("Bearer cbrn_secret"));
        let sent: Value = serde_json::from_str(&seen[2].2).unwrap();
        assert_eq!(sent["stats_version"], coilbox_match_stats::STATS_VERSION);
        use base64::Engine as _;
        let gz = base64::engine::general_purpose::STANDARD
            .decode(sent["file"].as_str().unwrap())
            .unwrap();
        let stats = coilbox_match_stats::decode(&gz).unwrap();
        assert_eq!(
            stats.logger_version, 8,
            "stamped with the kept log's version"
        );
    }

    #[tokio::test]
    async fn a_track_with_no_unit_types_fails_the_stats_claim_as_unusable() {
        let (fake, ended) = work_stats(track_bytes(5, false), Some(8)).await;

        assert_eq!(ended, crate::claim::Ended::Failed(Reason::TrackUnusable));
        let failed = fail_body(&fake);
        assert_eq!(failed["reason"], "track_unusable");
        assert!(failed["detail"]
            .as_str()
            .unwrap()
            .contains("recorder version 5"));
        assert!(!paths(&fake)
            .iter()
            .any(|p| p.ends_with("/stats") || p.ends_with("/done")));
    }

    #[tokio::test]
    async fn a_stats_claim_with_no_logger_version_fails_before_fetching_anything() {
        let (fake, ended) = work_stats(track_bytes(6, true), None).await;

        assert_eq!(ended, crate::claim::Ended::Failed(Reason::NoReplay));
        assert!(fail_body(&fake)["detail"]
            .as_str()
            .unwrap()
            .contains("log.logger_version"));
        assert_eq!(fake.requests().len(), 1);
    }

    #[tokio::test]
    async fn a_track_that_is_not_the_one_described_fails_the_stats_claim_as_no_replay() {
        let fake = stats_hub(track_bytes(6, true));
        let scratch = tempfile::tempdir().unwrap();
        let worker = worker_for(&fake, scratch.path());
        let mut claim = stats_claim(&fake, &track_bytes(6, true), Some(8));
        claim.track.as_mut().unwrap().sha256 = "00".repeat(32);

        let (ended, _) = worker.work(&claim, &Halt::new()).await;

        assert_eq!(ended, crate::claim::Ended::Failed(Reason::NoReplay));
        assert!(fail_body(&fake)["detail"]
            .as_str()
            .unwrap()
            .contains("SHA-256"));
    }

    #[tokio::test]
    async fn the_key_goes_only_to_a_log_address_on_the_hub() {
        let fake = stats_hub(track_bytes(6, true));
        let scratch = tempfile::tempdir().unwrap();
        let worker = worker_for(&fake, scratch.path());
        let mut claim = stats_claim(&fake, &track_bytes(6, true), Some(8));
        claim.log.as_mut().unwrap().url = "http://127.0.0.1:1/api/v1/runner/claims/x/log".into();

        let (ended, _) = worker.work(&claim, &Halt::new()).await;

        assert!(
            matches!(ended, crate::claim::Ended::Dropped(ref why) if why.contains("not on the hub"))
        );
        assert!(fake.requests().is_empty());
    }
}
