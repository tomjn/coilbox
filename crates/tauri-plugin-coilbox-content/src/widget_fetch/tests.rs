use std::net::TcpListener;
use std::path::Path;

use tauri::async_runtime::block_on;

use super::*;

const URL: &str = "https://example.com/widgets/unit_ranges.lua";

fn widget(header: &str) -> Vec<u8> {
    format!("-- @updateURL {header}\nfunction widget:GetInfo() return {{ name = \"A\" }} end\n")
        .into_bytes()
}

fn staged(url: &str, dir: &Path) -> std::path::PathBuf {
    match receive(url, &widget(url), None, dir).unwrap() {
        Answer::Fetched { source, .. } => source.into(),
        other => panic!("not fetched: {other:?}"),
    }
}

#[test]
fn a_widget_is_staged_under_the_name_in_its_address() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("widget-fetch");
    let body = widget(URL);
    let source = dir.join("unit_ranges.lua");
    assert_eq!(
        receive(URL, &body, Some("\"v1\"".to_string()), &dir).unwrap(),
        Answer::Fetched {
            source: source.to_string_lossy().into_owned(),
            sha256: sha256_hex(&body),
            etag: Some("\"v1\"".to_string()),
        }
    );
    assert_eq!(std::fs::read(source).unwrap(), body);
}

#[test]
fn only_the_last_file_fetched_is_kept() {
    let tmp = tempfile::tempdir().unwrap();
    let first = staged("https://example.com/one.lua", tmp.path());
    let second = staged("https://example.com/two.lua", tmp.path());
    assert!(!first.exists());
    assert!(second.exists());
}

#[test]
fn a_header_naming_another_address_is_refused_and_nothing_is_staged() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("widget-fetch");
    let other = "https://example.com/new.lua";
    assert_eq!(
        receive(URL, &widget(other), None, &dir).unwrap(),
        Answer::OtherAddress {
            update_url: other.to_string()
        }
    );
    assert!(!dir.exists());
}

#[test]
fn a_body_that_is_not_a_widget_is_refused() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("widget-fetch");
    let answer = receive(URL, b"<html>A gist page</html>", None, &dir).unwrap();
    assert!(
        matches!(
            answer,
            Answer::Failed {
                problem: Problem::NoInfo { .. }
            }
        ),
        "{answer:?}"
    );
    assert!(!dir.exists());
}

#[test]
fn an_address_that_cannot_be_reached_is_a_problem() {
    let tmp = tempfile::tempdir().unwrap();
    // Bound and dropped, so nothing listens on the port.
    let port = TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let url = format!("https://127.0.0.1:{port}/a.lua");
    let answer = block_on(from_address(&client(true).unwrap(), url, tmp.path().into())).unwrap();
    assert!(
        matches!(
            answer,
            Answer::Failed {
                problem: Problem::Unreachable { .. }
            }
        ),
        "{answer:?}"
    );
}

#[test]
fn the_file_name_comes_from_the_last_part_of_the_path() {
    for (url, name) in [
        (URL, "unit_ranges.lua"),
        ("https://example.com/raw/a.lua?token=1#top", "a.lua"),
        ("https://example.com/Unit%20ranges.LUA", "Unit ranges.LUA"),
        ("https://example.com/raw/abc123", "abc123.lua"),
        ("https://example.com/widgets/", "widgets.lua"),
        ("https://example.com", "widget.lua"),
        ("https://example.com/.lua", "widget.lua"),
        ("https://example.com/..%2F..%2Fevil.lua", "_.._evil.lua"),
        ("https://example.com/a%5Cb%3Ac.lua", "a_b_c.lua"),
        ("https://example.com/100%.lua", "100%.lua"),
    ] {
        assert_eq!(file_name(url), name, "{url}");
    }
    let long = format!("https://example.com/{}.lua", "a".repeat(300));
    assert_eq!(file_name(&long), "widget.lua");
}

#[test]
fn an_answer_is_spelled_as_the_frontend_reads_it() {
    assert_eq!(
        serde_json::to_value(Answer::OtherAddress {
            update_url: "u".into()
        })
        .unwrap(),
        serde_json::json!({ "kind": "otherAddress", "updateUrl": "u" })
    );
}
