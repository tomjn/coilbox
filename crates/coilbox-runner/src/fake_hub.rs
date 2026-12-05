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
    pub body: String,
}

impl Reply {
    pub fn json(status: u16, body: serde_json::Value) -> Self {
        Self {
            status,
            headers: Vec::new(),
            body: body.to_string(),
        }
    }

    pub fn empty(status: u16) -> Self {
        Self {
            status,
            headers: Vec::new(),
            body: String::new(),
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
    let _ = stream.write_all(reply.body.as_bytes());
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
            body: String::new(),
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
}
