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
            url: URL.to_string(),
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

const GIST: &str = "https://gist.github.com/someone/abc123";

#[test]
fn a_gist_address_takes_the_file_whose_header_names_it() {
    for end in ["", "/", "#file-a-lua", "/#file-a-lua"] {
        for header in [GIST.to_string(), format!("{GIST}{end}")] {
            let tmp = tempfile::tempdir().unwrap();
            let body = widget(&header);
            assert_eq!(
                receive(&format!("{GIST}{end}"), &body, None, tmp.path()).unwrap(),
                Answer::Fetched {
                    url: GIST.to_string(),
                    // Named after the widget, as the address names no file.
                    source: tmp.path().join("A.lua").to_string_lossy().into_owned(),
                    sha256: sha256_hex(&body),
                    etag: None,
                },
                "{end:?} {header}"
            );
        }
    }
}

#[test]
fn a_widget_with_no_name_at_a_gist_address_is_named_after_the_gist() {
    let tmp = tempfile::tempdir().unwrap();
    let body = format!("-- @updateURL {GIST}\nfunction widget:GetInfo() return {{}} end\n");
    receive(GIST, body.as_bytes(), None, tmp.path()).unwrap();
    assert!(tmp.path().join("abc123.lua").exists());
}

#[test]
fn a_gist_address_refuses_a_header_naming_the_raw_file() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("widget-fetch");
    let raw = "https://gist.githubusercontent.com/someone/abc123/raw/a.lua";
    for end in ["", "/#file-a-lua"] {
        assert_eq!(
            receive(&format!("{GIST}{end}"), &widget(raw), None, &dir).unwrap(),
            Answer::OtherAddress {
                update_url: raw.to_string()
            }
        );
    }
    assert!(!dir.exists());
}

#[test]
fn a_github_file_page_takes_the_file_whose_header_names_it() {
    let page = "https://github.com/someone/widgets/blob/main/unit_ranges.lua";
    for end in ["", "?plain=1", "#L10"] {
        for header in [page.to_string(), format!("{page}{end}")] {
            let tmp = tempfile::tempdir().unwrap();
            let body = widget(&header);
            assert_eq!(
                receive(&format!("{page}{end}"), &body, None, tmp.path()).unwrap(),
                Answer::Fetched {
                    url: page.to_string(),
                    source: tmp
                        .path()
                        .join("unit_ranges.lua")
                        .to_string_lossy()
                        .into_owned(),
                    sha256: sha256_hex(&body),
                    etag: None,
                },
                "{end:?} {header}"
            );
        }
    }
}

#[test]
fn a_github_file_page_refuses_a_header_naming_the_raw_file() {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("widget-fetch");
    let page = "https://github.com/someone/widgets/blob/main/a.lua";
    let raw = "https://raw.githubusercontent.com/someone/widgets/main/a.lua";
    assert_eq!(
        receive(page, &widget(raw), None, &dir).unwrap(),
        Answer::OtherAddress {
            update_url: raw.to_string()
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
