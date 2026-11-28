//! Asking a widget's `@updateURL` address what it holds now (issue #5548).
//! `widget_update` and `widget_fetch` fetch through [`fetch`] too.
//!
//! Only the address is looked at here. Whether that is an update depends on the
//! record of each file copy, which `src/widgets/widgetCheck.ts` compares.

use coilbox_springlua::WidgetInfo;
use picoframe_core::CliResult;
use serde::Serialize;
use serde_json::json;
use std::time::Duration;

use crate::demo::hub_track::read_up_to;
use crate::player_widgets::sha256_hex;

/// As long as the content plugin waits for an image host, and for a stalled
/// transfer (`branding.rs`).
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const IDLE_TIMEOUT: Duration = Duration::from_secs(10);

/// The largest file the hub takes for a widget listing, from the updatable
/// widgets spec.
const BODY_LIMIT: u64 = 512 * 1024;

/// Why an address gave nothing coilbox can use.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Problem {
    Unreachable { detail: String },
    Status { status: u16 },
    TooLarge,
    NotText,
    NoInfo { detail: String },
    NoHeader,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Answer {
    /// The file is still the one the ETag sent names.
    NotModified,
    Fetched {
        sha256: String,
        etag: Option<String>,
        /// Set when the body is not a widget coilbox could update to. A copy
        /// with this hash already holds it, so that copy has no problem.
        problem: Option<Problem>,
    },
    Failed {
        problem: Problem,
    },
}

pub(crate) fn client(https_only: bool) -> Result<reqwest::Client, reqwest::Error> {
    reqwest::Client::builder()
        .user_agent("coilbox")
        .https_only(https_only)
        .connect_timeout(CONNECT_TIMEOUT)
        .read_timeout(IDLE_TIMEOUT)
        .build()
}

/// An error with the causes under it, because reqwest's own message often stops
/// at "error sending request".
fn unreachable(error: reqwest::Error) -> Problem {
    let mut detail = error.to_string();
    let mut cause = std::error::Error::source(&error);
    while let Some(next) = cause {
        detail = format!("{detail}: {next}");
        cause = next.source();
    }
    Problem::Unreachable { detail }
}

/// What the widget in `bytes` says about itself, or why it is not one coilbox
/// could update to.
pub(crate) fn read(bytes: &[u8]) -> Result<WidgetInfo, Problem> {
    let src = std::str::from_utf8(bytes).map_err(|_| Problem::NotText)?;
    // A fetched body has no files beside it to read.
    let info = coilbox_springlua::SpringLua::new(std::env::temp_dir())
        .map_err(|e| e.to_string())
        .and_then(|lua| lua.widget_info(src, "widget"))
        .and_then(|info| info.ok_or_else(|| "the file defines no GetInfo function".to_string()))
        .map_err(|detail| Problem::NoInfo { detail })?;
    coilbox_springlua::update_url(src)
        .map(|_| info)
        .ok_or(Problem::NoHeader)
}

/// Why `bytes` are not a widget coilbox could update to.
pub(crate) fn problem(bytes: &[u8]) -> Option<Problem> {
    read(bytes).err()
}

/// What to ask for the widget at `url`. A gist's own address is a web page, and
/// `/raw` under it redirects to the gist's current file.
fn request_url(url: &str) -> String {
    match coilbox_springlua::gist_address(url) {
        Some(gist) => format!("{gist}/raw"),
        None => url.to_string(),
    }
}

/// What an address sent.
pub(crate) enum Response {
    NotModified,
    Body {
        bytes: Vec<u8>,
        etag: Option<String>,
    },
}

/// Get the widget at `url`, with `If-None-Match` set to `etag` when there is
/// one, taking no more than [`BODY_LIMIT`].
pub(crate) async fn fetch(
    client: &reqwest::Client,
    url: &str,
    etag: Option<&str>,
) -> Result<Response, Problem> {
    let mut request = client.get(request_url(url));
    if let Some(etag) = etag {
        request = request.header(reqwest::header::IF_NONE_MATCH, etag);
    }
    let response = request.send().await.map_err(unreachable)?;
    let status = response.status();
    if status == reqwest::StatusCode::NOT_MODIFIED && etag.is_some() {
        return Ok(Response::NotModified);
    }
    if !status.is_success() {
        return Err(Problem::Status {
            status: status.as_u16(),
        });
    }
    let etag = response
        .headers()
        .get(reqwest::header::ETAG)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    match read_up_to(response, BODY_LIMIT).await {
        Ok(Some(bytes)) => Ok(Response::Body { bytes, etag }),
        Ok(None) => Err(Problem::TooLarge),
        Err(e) => Err(unreachable(e)),
    }
}

async fn check(client: &reqwest::Client, url: &str, etag: Option<&str>) -> Answer {
    let (bytes, etag) = match fetch(client, url, etag).await {
        Ok(Response::NotModified) => return Answer::NotModified,
        Ok(Response::Body { bytes, etag }) => (bytes, etag),
        Err(problem) => return Answer::Failed { problem },
    };
    // Running the file's Lua takes as long as the file likes, up to the
    // sandbox's instruction cap.
    let read = tauri::async_runtime::spawn_blocking(move || Answer::Fetched {
        sha256: sha256_hex(&bytes),
        etag,
        problem: problem(&bytes),
    });
    read.await.unwrap_or_else(|e| Answer::Failed {
        problem: Problem::NoInfo {
            detail: format!("reading the file failed: {e}"),
        },
    })
}

/// `content_widget_check`: what the address `url` holds, asked with
/// `If-None-Match` set to `etag` when there is one.
#[tauri::command]
pub(crate) async fn content_widget_check(url: String, etag: Option<String>) -> CliResult {
    match client(true) {
        Ok(client) => CliResult::ok(json!(check(&client, &url, etag.as_deref()).await)),
        Err(e) => CliResult::err(format!("could not start the widget check: {e}")),
    }
}

#[cfg(test)]
mod tests;
