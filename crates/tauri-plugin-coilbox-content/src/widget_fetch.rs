//! Fetching a widget from an address the player pastes (issue #5551).
//!
//! The file is fetched and checked as an update check does it
//! ([`widget_check`](crate::widget_check)), and its header has to name the same
//! address. It is then written under the cache dir, where it is added like a
//! file from disk ([`widget_add`](crate::widget_add)). Only the last file
//! fetched is kept.

use coilbox_springlua::widget_page;
use picoframe_core::CliResult;
use serde::Serialize;
use serde_json::json;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Runtime};

use crate::player_widgets::sha256_hex;
use crate::widget_check::{client, fetch, read, Problem, Response};

/// Under the app cache dir.
const FOLDER: &str = "widget-fetch";

/// The longest file name macOS, Linux and Windows file systems all take.
const NAME_MAX: usize = 255;

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Answer {
    #[serde(rename_all = "camelCase")]
    Fetched {
        /// The address as the file's header names it.
        url: String,
        /// The file written, to plan and add.
        source: String,
        sha256: String,
        etag: Option<String>,
    },
    /// The file's header names another address than the one asked.
    #[serde(rename_all = "camelCase")]
    OtherAddress {
        update_url: String,
    },
    Failed {
        problem: Problem,
    },
}

/// `%20` and the like as the bytes they stand for. A `%` that starts no such
/// sequence stays.
fn percent_decoded(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = bytes
            .get(i + 1..i + 3)
            .filter(|h| bytes[i] == b'%' && h.iter().all(u8::is_ascii_hexdigit))
            .and_then(|h| std::str::from_utf8(h).ok())
            .and_then(|h| u8::from_str_radix(h, 16).ok());
        match hex {
            Some(byte) => {
                out.push(byte);
                i += 3;
            }
            None => {
                out.push(bytes[i]);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// What to call the file at `url`: the last part of its path as [`lua_name`]
/// spells it.
fn file_name(url: &str) -> String {
    let last = reqwest::Url::parse(url)
        .ok()
        .and_then(|u| {
            u.path_segments()?
                .rfind(|s| !s.is_empty())
                .map(percent_decoded)
        })
        .unwrap_or_default();
    lua_name(&last)
}

/// `wanted` made safe to be a file name and ending `.lua`, or `widget.lua` when
/// nothing is left of it.
fn lua_name(wanted: &str) -> String {
    let safe: String = wanted
        .chars()
        .map(|c| {
            if c.is_control() || r#"/\:*?"<>|"#.contains(c) {
                '_'
            } else {
                c
            }
        })
        .collect();
    // A leading dot hides the file, and `.lua` alone has no extension.
    let safe = safe.trim_start_matches(['.', ' ']);
    let name = if safe.to_lowercase().ends_with(".lua") {
        safe.to_string()
    } else if safe.is_empty() || safe.eq_ignore_ascii_case("lua") {
        "widget.lua".to_string()
    } else {
        format!("{safe}.lua")
    };
    if name.len() > NAME_MAX {
        "widget.lua".to_string()
    } else {
        name
    }
}

/// Check the body `url` sent and, when it is that address's widget, write it to
/// `dir`, which is emptied first.
fn receive(url: &str, bytes: &[u8], etag: Option<String>, dir: &Path) -> Result<Answer, String> {
    let info = match read(bytes) {
        Ok(info) => info,
        Err(problem) => return Ok(Answer::Failed { problem }),
    };
    let page = widget_page(url);
    // A gist's address names no file, so the widget's own name does.
    let name = match (&page, &info.name) {
        (Some(page), Some(name)) if !page.names_file => lua_name(name),
        _ => file_name(url),
    };
    let url = page.map_or_else(|| url.to_string(), |page| page.address);
    let Some(update_url) = coilbox_springlua::update_url(&String::from_utf8_lossy(bytes)) else {
        return Ok(Answer::Failed {
            problem: Problem::NoHeader,
        });
    };
    if update_url != url {
        return Ok(Answer::OtherAddress { update_url });
    }
    match std::fs::remove_dir_all(dir) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
            return Err(format!("could not empty {}: {e}", dir.display()))
        }
        _ => {}
    }
    std::fs::create_dir_all(dir).map_err(|e| format!("could not create {}: {e}", dir.display()))?;
    let at = dir.join(name);
    std::fs::write(&at, bytes).map_err(|e| format!("could not write {}: {e}", at.display()))?;
    Ok(Answer::Fetched {
        url,
        source: at.to_string_lossy().into_owned(),
        sha256: sha256_hex(bytes),
        etag,
    })
}

async fn from_address(
    client: &reqwest::Client,
    url: String,
    dir: PathBuf,
) -> Result<Answer, String> {
    let (bytes, etag) = match fetch(client, &url, None).await {
        Ok(Response::Body { bytes, etag }) => (bytes, etag),
        // `fetch` takes a 304 only when it sent an ETag.
        Ok(Response::NotModified) => {
            return Ok(Answer::Failed {
                problem: Problem::Status { status: 304 },
            })
        }
        Err(problem) => return Ok(Answer::Failed { problem }),
    };
    // Running the file's Lua takes as long as the file likes, up to the
    // sandbox's instruction cap.
    tauri::async_runtime::spawn_blocking(move || receive(&url, &bytes, etag, &dir))
        .await
        .map_err(|e| format!("widget fetch task failed: {e}"))?
}

/// `content_widget_fetch`: get the widget at `url` ready for
/// `content_widget_plan` and `content_widget_add`.
#[tauri::command]
pub(crate) async fn content_widget_fetch<R: Runtime>(app: AppHandle<R>, url: String) -> CliResult {
    let dir = match coilbox_portable::cache_dir(&app) {
        Ok(d) => d.join(FOLDER),
        Err(e) => return CliResult::err(e),
    };
    let client = match client(true) {
        Ok(c) => c,
        Err(e) => return CliResult::err(format!("could not start the widget fetch: {e}")),
    };
    match from_address(&client, url, dir).await {
        Ok(answer) => CliResult::ok(json!(answer)),
        Err(e) => CliResult::err(e),
    }
}

#[cfg(test)]
mod tests;
