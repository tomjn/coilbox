//! Sending a replay's match stats file to the hub (issue #5639).
//!
//! `POST /api/v1/replays/{game_id}/stats` with the file's stats version and the
//! file as it was written, gzip and all, in standard base64, as
//! `hub-php/docs/replay-stats.md` in coilbox-hub sets out. The hub needs a kept
//! analysis and a listed track for the replay first. Like an analysis, the hub
//! answers at once and checks the file afterwards, and sending the same file
//! again answers with the first send in whatever state its check reached.

use std::time::Duration;

use base64::Engine as _;

use super::analysis::{post_checked, AnalysisAnswer};
use super::{TokenFuture, TokenSource};
use crate::retry::RETRY_BACKOFF;

/// What the hub said about a sent stats file. The same shape as an analysis's
/// answer. `state` is `checking`, `kept`, `older` or `refused`, and a stop's
/// `code` can be the hub's `no_analysis`, `no_track` or `not_listed`.
pub type StatsAnswer = AnalysisAnswer;

/// Send one stats file and say what the hub made of it. Never errors.
///
/// `file` is the gzip bytes `coilbox_match_stats::encode` wrote, and
/// `stats_version` the version written in it.
pub async fn send(
    hub_url: &str,
    token: &TokenSource,
    backoff: Duration,
    game_id: &str,
    stats_version: u32,
    file: &[u8],
) -> StatsAnswer {
    let path = format!("/api/v1/replays/{game_id}/stats");
    let body = serde_json::json!({
        "stats_version": stats_version,
        "file": base64::engine::general_purpose::STANDARD.encode(file),
    })
    .to_string();
    post_checked(
        hub_url,
        token,
        backoff,
        &path,
        "Sending a match stats file to the hub",
        body,
        "stats",
    )
    .await
}

/// Send one stats file with a bearer token the caller already holds, such as a
/// runner key. See [`send`].
pub async fn send_with_bearer(
    hub_url: &str,
    bearer: &str,
    game_id: &str,
    stats_version: u32,
    file: &[u8],
) -> StatsAnswer {
    let bearer = bearer.to_owned();
    let token = move || -> TokenFuture {
        let bearer = bearer.clone();
        Box::pin(async move { Ok(bearer) })
    };
    send(hub_url, &token, RETRY_BACKOFF, game_id, stats_version, file).await
}
