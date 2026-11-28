use std::io::{Read as _, Write as _};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};

use tauri::async_runtime::block_on;

use super::*;

const WIDGET: &str = "-- @updateURL https://example.com/a.lua\nfunction widget:GetInfo() return { name = \"A\" } end\n";

/// One answer from a loopback port. Every request's headers are kept.
struct Server {
    url: String,
    asked: Arc<Mutex<Vec<String>>>,
}

fn serve(status: u16, headers: &'static str, body: Vec<u8>) -> Server {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/a.lua", listener.local_addr().unwrap());
    let asked = Arc::new(Mutex::new(Vec::new()));
    let seen = Arc::clone(&asked);
    std::thread::spawn(move || {
        for socket in listener.incoming() {
            let Ok(mut socket) = socket else { return };
            // The request is read first: closing a socket with it unread
            // resets the connection and the client loses the answer.
            let mut request = Vec::new();
            let mut chunk = [0u8; 1024];
            while !request.windows(4).any(|w| w == b"\r\n\r\n") {
                match socket.read(&mut chunk) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => request.extend_from_slice(&chunk[..n]),
                }
            }
            seen.lock()
                .unwrap()
                .push(String::from_utf8_lossy(&request).to_lowercase());
            let head = format!(
                "HTTP/1.1 {status} X\r\n{headers}Content-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            let _ = socket.write_all(head.as_bytes());
            let _ = socket.write_all(&body);
        }
    });
    Server { url, asked }
}

/// The app's client, except that it will speak plain HTTP to the loopback port.
fn ask_at(url: &str, https_only: bool, etag: Option<&str>) -> Answer {
    block_on(check(&client(https_only).unwrap(), url, etag))
}

fn ask(server: &Server, etag: Option<&str>) -> Answer {
    ask_at(&server.url, false, etag)
}

fn problem_of(body: &[u8]) -> Option<Problem> {
    match ask(&serve(200, "", body.to_vec()), None) {
        Answer::Fetched { problem, .. } => problem,
        other => panic!("not fetched: {other:?}"),
    }
}

/// The address the client asked for, with a proxy that is not there in place of
/// the network.
fn address_asked(url: &str) -> String {
    let port = TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let client = reqwest::Client::builder()
        .proxy(reqwest::Proxy::all(format!("http://127.0.0.1:{port}")).unwrap())
        .build()
        .unwrap();
    match block_on(check(&client, url, None)) {
        Answer::Failed {
            problem: Problem::Unreachable { detail },
        } => {
            let (_, rest) = detail.split_once("for url (").unwrap();
            rest.split_once(')').unwrap().0.to_string()
        }
        other => panic!("reached something: {other:?}"),
    }
}

#[test]
fn a_gist_address_is_asked_for_its_raw_file() {
    let gist = "https://gist.github.com/someone/abc123";
    for end in ["", "/", "#file-a-lua", "/#file-a-lua", "?x=1"] {
        assert_eq!(
            address_asked(&format!("{gist}{end}")),
            format!("{gist}/raw"),
            "{end:?}"
        );
    }
}

#[test]
fn a_github_file_page_is_asked_for_its_raw_file() {
    let page = "https://github.com/someone/widgets/blob/main/luaui/a.lua";
    for end in ["", "?plain=1", "#L10-L20"] {
        assert_eq!(
            address_asked(&format!("{page}{end}")),
            "https://github.com/someone/widgets/raw/main/luaui/a.lua",
            "{end:?}"
        );
    }
}

#[test]
fn a_raw_address_is_asked_for_as_it_is() {
    for url in [
        "https://gist.githubusercontent.com/someone/abc123/raw/a.lua",
        "https://gist.github.com/someone/abc123/raw",
        "https://github.com/someone/widgets/raw/main/a.lua",
        "https://example.com/a.lua?x=1",
    ] {
        assert_eq!(address_asked(url), url);
    }
}

#[test]
fn a_304_to_a_stored_etag_is_not_modified() {
    let server = serve(304, "", Vec::new());
    assert_eq!(ask(&server, Some("\"v1\"")), Answer::NotModified);
    assert!(server.asked.lock().unwrap()[0].contains("if-none-match: \"v1\""));
}

#[test]
fn a_304_that_was_not_asked_for_is_an_error() {
    let server = serve(304, "", Vec::new());
    assert_eq!(
        ask(&server, None),
        Answer::Failed {
            problem: Problem::Status { status: 304 }
        }
    );
    assert!(!server.asked.lock().unwrap()[0].contains("if-none-match"));
}

#[test]
fn a_widget_comes_back_with_the_hash_of_its_bytes_and_its_etag() {
    let server = serve(200, "ETag: \"v2\"\r\n", WIDGET.into());
    assert_eq!(
        ask(&server, Some("\"v1\"")),
        Answer::Fetched {
            sha256: sha256_hex(WIDGET.as_bytes()),
            etag: Some("\"v2\"".to_string()),
            problem: None,
        }
    );
}

#[test]
fn a_body_that_is_not_utf8_is_a_problem() {
    assert_eq!(problem_of(&[0xff, 0xfe, 0x00]), Some(Problem::NotText));
}

#[test]
fn a_body_whose_get_info_cannot_be_read_is_a_problem() {
    for body in ["# A readme\n\nNot Lua.", "local x = 1"] {
        assert!(
            matches!(problem_of(body.as_bytes()), Some(Problem::NoInfo { .. })),
            "{body}"
        );
    }
}

#[test]
fn a_widget_without_the_header_is_a_problem() {
    assert_eq!(
        problem_of(b"function widget:GetInfo() return {} end"),
        Some(Problem::NoHeader)
    );
}

#[test]
fn a_header_naming_another_address_is_not_a_problem() {
    assert_eq!(problem_of(WIDGET.as_bytes()), None);
}

#[test]
fn an_error_status_is_a_problem() {
    let server = serve(404, "", Vec::new());
    assert_eq!(
        ask(&server, None),
        Answer::Failed {
            problem: Problem::Status { status: 404 }
        }
    );
}

#[test]
fn an_address_that_cannot_be_reached_is_a_problem() {
    // Bound and dropped, so nothing listens on the port.
    let port = TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let url = format!("http://127.0.0.1:{port}/a.lua");
    assert!(matches!(
        ask_at(&url, false, None),
        Answer::Failed {
            problem: Problem::Unreachable { .. }
        }
    ));
}

#[test]
fn the_apps_client_refuses_an_address_that_is_not_https() {
    let server = serve(200, "", WIDGET.into());
    assert!(matches!(
        ask_at(&server.url, true, None),
        Answer::Failed {
            problem: Problem::Unreachable { .. }
        }
    ));
    assert!(server.asked.lock().unwrap().is_empty());
}

#[test]
fn a_body_over_the_limit_is_a_problem() {
    let server = serve(200, "", vec![b' '; BODY_LIMIT as usize + 1]);
    assert_eq!(
        ask(&server, None),
        Answer::Failed {
            problem: Problem::TooLarge
        }
    );
}

#[test]
fn an_answer_is_spelled_as_the_frontend_reads_it() {
    assert_eq!(
        serde_json::to_value(Answer::NotModified).unwrap(),
        serde_json::json!({ "kind": "notModified" })
    );
    assert_eq!(
        serde_json::to_value(Answer::Fetched {
            sha256: "aa".into(),
            etag: None,
            problem: Some(Problem::NoInfo { detail: "d".into() }),
        })
        .unwrap(),
        serde_json::json!({
            "kind": "fetched",
            "sha256": "aa",
            "etag": null,
            "problem": { "kind": "noInfo", "detail": "d" },
        })
    );
}
