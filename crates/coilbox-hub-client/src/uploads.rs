//! Sending a map, game, replay or track to a hub mirror (issue #5258).
//!
//! The hub reserves a slot on a mirror and signs a token for it. This module
//! then sends the file to the mirror in chunks, and waits for the hub to list
//! the archive. The hub half is `app/Domain/Mirrors/Uploads.php` in
//! coilbox-hub and the mirror half is `PROTOCOL.md` sections 2 to 4 in
//! coilbox-mirror. Where this file and either disagree, they are right.
//!
//! [`run`] does the whole transfer. Starting it on a runtime, keeping a list of
//! the uploads under way and announcing changes to a page are the caller's
//! work. The app does them in `tauri-plugin-coilbox-hub`.
//!
//! # The steps
//!
//! 1. `POST /api/v1/uploads` with the archive's facts. The hub answers with a
//!    mirror's `upload_url`, its `limits_url` and a token.
//! 2. `GET limits_url` for the largest chunk the mirror takes.
//! 3. `GET upload_url` for how many bytes the mirror already holds, so a
//!    transfer that was cut off carries on instead of starting again.
//! 4. `POST upload_url` once for each chunk, at the offset the mirror holds.
//! 5. `GET /api/v1/uploads/{id}` until the hub says `listed`.
//!
//! # What it answers
//!
//! Every way an upload can end is an [`Outcome`] inside the final
//! [`UploadState`], never an error. A page switches on `code` for the wording,
//! and `said` is an English sentence for a log or a page with no wording yet.
//! `source` says who objected: the hub, the mirror, or this machine.
//!
//! # Recovering
//!
//! - A request that never arrives or comes back with a 5xx is sent again, up to
//!   [`UPLOAD_ATTEMPTS`] times in a row, with a growing wait. Before the first
//!   chunk that leaves out a 5xx that names its reason, such as `no_mirror` or
//!   `uploads_disabled`, which is an answer and ends the upload.
//! - `bad_offset` is how a lost response is recovered. The mirror says how many
//!   bytes it really holds and the next chunk starts there.
//! - `expired` means the token's first-chunk window passed. The hub is asked for
//!   a fresh token for the same upload.
//! - `hash_mismatch`, `exists`, `removed` and the rest are final. Sending the
//!   same bytes again gets the same answer.
//!
//! The hub marks an upload failed if nothing asks about it for 24 hours after
//! the mirror's report fails, so the status is polled during the transfer as
//! well as after it.

use std::io::{Read as _, Seek as _, SeekFrom};
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::endpoint::{api_url, host_of, read_capped, unreachable_message};
use crate::retry::{RETRY_BACKOFF, UPLOAD_ATTEMPTS};
use crate::HTTP_TIMEOUT;

pub mod analysis;
#[cfg(test)]
mod fakes;
pub mod stats;
#[cfg(test)]
mod tests;

/// The route an archive's slot is asked for on.
pub const UPLOADS_PATH: &str = "/api/v1/uploads";
/// The route a replay's slot is asked for on.
pub const REPLAY_UPLOADS_PATH: &str = "/api/v1/replays/uploads";

/// Largest hub or mirror answer that will be read. All of them are a few short
/// fields.
const ANSWER_LIMIT: usize = 64 * 1024;

/// How long one hub request, or one mirror request that carries no file, may
/// take.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(60);

/// The timings and sizes a run uses. Separate from the logic so a test can run
/// the whole protocol in milliseconds with a chunk of a few bytes.
#[derive(Debug, Clone, Copy)]
pub struct Pacing {
    /// The wait before the second try of a request, doubled before the third.
    pub retry_backoff: Duration,
    /// How often the hub is asked about the upload while chunks are going out.
    pub poll_during: Duration,
    /// How often it is asked once the last chunk is in, until it is listed.
    pub poll_after: Duration,
    /// The largest chunk this side sends, when the mirror would take more.
    ///
    /// A chosen value, not a measured one. A chunk is read into memory whole,
    /// and a smaller one means the progress moves and a cut connection costs
    /// less to resume. The mirror's own limit still wins when it is lower.
    pub chunk_target: u64,
    /// How long one chunk may take to send. The slowest connection this lets
    /// through is `chunk_target` divided by this.
    pub chunk_timeout: Duration,
}

impl Pacing {
    /// "Every few minutes" and "every few seconds" are the issue's words. The
    /// numbers are a choice.
    pub const REAL: Self = Self {
        retry_backoff: RETRY_BACKOFF,
        poll_during: Duration::from_secs(180),
        poll_after: Duration::from_secs(5),
        chunk_target: 8 * 1024 * 1024,
        chunk_timeout: Duration::from_secs(300),
    };
}

/// Whether an archive is a map, a game or an engine build.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ArchiveKind {
    Map,
    Game,
    /// A `recoil_<version>_<platform>.7z` build only grant holders and
    /// moderators may send. Its facts come from `dl_engine_upload_facts`.
    Engine,
    /// A match replay, sent to `POST /api/v1/replays/uploads` with its summary
    /// rather than to the archive route (issue #5493).
    Replay,
    /// A replay's recorded track, sent to
    /// `POST /api/v1/replays/{game_id}/tracks/uploads` once an analysis of the
    /// match has passed (issue #5495).
    Track,
}

/// One archive's facts, as the hub's `POST /api/v1/uploads` takes them.
///
/// The shape `unitsync_upload_facts` answers with in `facts`, field for field,
/// or for an engine `dl_engine_upload_facts` with the note added. The hub reads
/// `null` as absent, so the optional fields are sent as `null`. `platform` and
/// `note` are an engine's alone and are left out for a map or game.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ArchiveFacts {
    pub sha256: String,
    pub size: u64,
    pub filename: String,
    pub kind: ArchiveKind,
    pub internal_name: String,
    pub version: String,
    pub shortname: Option<String>,
    pub author: Option<String>,
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub platform: Option<String>,
    /// What the uploader says about an engine build, 1 to 1,000 characters.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

/// A replay, as the hub's `POST /api/v1/replays/uploads` takes it. The shape is
/// `hub-php/docs/replay-uploads.md` in coilbox-hub.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ReplayRequest {
    /// The 16 byte game id from the replay's header, as 32 lower case hex
    /// characters.
    pub game_id: String,
    pub sha256: String,
    pub size: u64,
    /// The name the sender was in the battle under.
    pub name: String,
    /// What the replay page read out of the file. Sent as the page built it,
    /// because the hub checks it against the file and this side has nothing
    /// to add.
    pub summary: Value,
    /// The lobby server the match was played on, when Coilbox was connected to
    /// it as the match finished (issue #5576). A replay holds each player's
    /// account number on that server but not the server itself.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lobby_host: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lobby_port: Option<u16>,
}

/// A replay's track, as the hub's `POST /api/v1/replays/{game_id}/tracks/uploads`
/// takes it. The game id goes in the path, so it is not in the body.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TrackRequest {
    #[serde(skip_serializing)]
    pub game_id: String,
    /// The format version in the track's header.
    pub format_version: u16,
    /// The recorder version in the track's header. The hub replaces a track it
    /// holds with one from a newer recorder (coilbox-hub #687).
    pub recorder_version: u16,
    pub sha256: String,
    pub size: u64,
}

/// What is being sent, which decides how the hub is asked for a slot.
pub enum Sending<'a> {
    Archive(&'a ArchiveFacts),
    Replay(&'a ReplayRequest),
    Track(&'a TrackRequest),
}

impl Sending<'_> {
    fn size(&self) -> u64 {
        match self {
            Self::Archive(facts) => facts.size,
            Self::Replay(replay) => replay.size,
            Self::Track(track) => track.size,
        }
    }

    fn path(&self) -> String {
        match self {
            Self::Archive(_) => UPLOADS_PATH.to_owned(),
            Self::Replay(_) => REPLAY_UPLOADS_PATH.to_owned(),
            Self::Track(track) => track_uploads_path(&track.game_id),
        }
    }

    /// A replay and a track have no upload id to ask about, so [`replay_checked`]
    /// waits for either. An archive is asked about by its upload id.
    fn asks_again(&self) -> bool {
        !matches!(self, Self::Archive(_))
    }

    /// What the hub's answer for one it already holds is under.
    fn held_key(&self) -> Option<&'static str> {
        match self {
            Self::Archive(_) => None,
            Self::Replay(_) => Some("replay"),
            Self::Track(_) => Some("track"),
        }
    }

    fn what(&self) -> &'static str {
        match self {
            Self::Archive(_) => "archive",
            Self::Replay(_) => "replay",
            Self::Track(_) => "track",
        }
    }

    fn body(&self) -> Result<String, serde_json::Error> {
        match self {
            Self::Archive(facts) => serde_json::to_string(facts),
            Self::Replay(replay) => serde_json::to_string(replay),
            Self::Track(track) => serde_json::to_string(track),
        }
    }
}

/// The route a track's slot is asked for on. The game id is in the path.
pub fn track_uploads_path(game_id: &str) -> String {
    format!("/api/v1/replays/{game_id}/tracks/uploads")
}

/// Where an upload has got to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    /// Asking the hub for a slot and the mirror for its limits.
    Reserving,
    /// Chunks are going to the mirror.
    Sending,
    /// The mirror has every byte. Waiting for the hub to list the archive.
    Waiting,
    /// Over. [`UploadState::outcome`] says how.
    Done,
}

/// Who refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Source {
    Hub,
    Mirror,
    /// This machine: the file, the hub address, or the sign-in.
    Local,
}

/// What the hub says it already has, on a `409 duplicate`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Duplicate {
    /// What matched: the hash or the file name.
    pub check: Option<String>,
    pub filename: Option<String>,
    pub kind: Option<String>,
    pub state: Option<String>,
    /// The page of the archive on the hub, when it is listed and has one.
    pub url: Option<String>,
}

/// How an upload ended.
///
/// The codes a page can meet, by source:
///
/// - hub: `bad_request`, `unauthorised`, `not_owner`, `duplicate`,
///   `unknown_game`, `unknown_map`, `no_mirror`, `not_engine_uploader`,
///   `no_engine_mirror`, `not_configured`, `unavailable`, `failed`
///   (the hub gave up on the upload), `removed`, `not_found`
/// - mirror: `exists` (a file with that name is already there, which is not the
///   same as the hub's `duplicate`), `hash_mismatch`, `removed`, `expired`,
///   `bad_token`, `wrong_mirror`, `too_large`, `bad_request`, `write_failed`,
///   `internal_error`, `not_configured`, `uploads_disabled`, `bad_offset`,
///   `unreachable`
/// - hub, for a replay it has stopped waiting for: `refused_<reason>` with the
///   hub's refusal reason, `replay_removed`, `lapsed`, `not_sent`, `not_kept`
/// - local: `unauthorised`, `unreachable`, `file_changed`, `unreadable`,
///   `bad_answer`
///
/// Any other string is a code a newer hub or mirror sent, and `said` has its
/// words.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Outcome {
    /// The hub lists the archive.
    Listed,
    /// Stopped by the person. The mirror keeps what it received, so sending the
    /// same archive again carries on from there.
    Cancelled,
    /// Ended without being listed.
    Stopped {
        source: Source,
        code: String,
        status: Option<u16>,
        said: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        duplicate: Option<Duplicate>,
    },
}

/// The host and port of a lobby server, as the hub keeps them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LobbyAddress {
    pub host: String,
    pub port: u16,
}

/// One upload, as a page sees it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadState {
    /// What the app's `cancel` takes.
    pub op_id: String,
    pub hub_url: String,
    pub filename: String,
    pub kind: ArchiveKind,
    /// The archive's hash, which is how a page finds the upload for the archive
    /// it is showing.
    pub sha256: String,
    pub phase: Phase,
    /// Bytes the mirror is known to hold.
    pub sent: u64,
    pub size: u64,
    /// The hub's id for the upload, once it has given one.
    pub upload_id: Option<String>,
    /// The page the hub shows the upload on, once it says. Only a replay's
    /// answer carries one.
    pub page_url: Option<String>,
    /// A listed replay's lobby server, as the hub settled it from everyone who
    /// sent the match. `None` when the hub has none, or is too old to say.
    pub lobby: Option<LobbyAddress>,
    /// The hub held this replay before this send, from this sender or another,
    /// so nothing was uploaded.
    pub held_already: bool,
    /// A track's alone: the recorder version of the track being sent, or once
    /// the hub says it holds one, of the hub's.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub recorder_version: Option<u16>,
    /// Set when `phase` is `done`.
    pub outcome: Option<Outcome>,
}

impl UploadState {
    /// A new upload's first state, under the op id the caller chose.
    pub fn fresh(
        op_id: String,
        hub_url: &str,
        filename: String,
        kind: ArchiveKind,
        sha256: &str,
        size: u64,
    ) -> Self {
        Self {
            op_id,
            hub_url: hub_url.to_owned(),
            filename,
            kind,
            sha256: sha256.to_owned(),
            phase: Phase::Reserving,
            sent: 0,
            size,
            upload_id: None,
            page_url: None,
            lobby: None,
            held_already: false,
            recorder_version: None,
            outcome: None,
        }
    }

    /// A new track upload's first state. The file is named for its game id and
    /// carries the recorder version being sent.
    pub fn for_track(op_id: String, hub_url: &str, request: &TrackRequest) -> Self {
        let mut state = Self::fresh(
            op_id,
            hub_url,
            format!("{}.cbtrack", request.game_id),
            ArchiveKind::Track,
            &request.sha256,
            request.size,
        );
        state.recorder_version = Some(request.recorder_version);
        state
    }
}

/// A way a run ends other than listing the archive.
#[derive(Debug)]
pub struct Stop {
    source: Source,
    code: String,
    status: Option<u16>,
    said: String,
    /// Boxed so the error side of every `Result` here stays small.
    duplicate: Option<Box<Duplicate>>,
}

impl Stop {
    fn new(source: Source, code: &str, said: impl Into<String>) -> Self {
        Self {
            source,
            code: code.to_owned(),
            status: None,
            said: said.into(),
            duplicate: None,
        }
    }

    /// A stop that is this machine's doing, such as a sign-in that cannot be
    /// used. `code` is one of the local codes an [`Outcome`] lists.
    pub fn local(code: &str, said: impl Into<String>) -> Self {
        Self::new(Source::Local, code, said)
    }
}

enum End {
    Cancelled,
    Stop(Stop),
}

impl From<Stop> for End {
    fn from(stop: Stop) -> Self {
        Self::Stop(stop)
    }
}

/// What a [`TokenSource`] answers with: the bearer token, or the stop to end
/// the run with.
pub type TokenFuture = Pin<Box<dyn std::future::Future<Output = Result<String, Stop>> + Send>>;

/// Where the hub's bearer token comes from. Asked for again on every hub call,
/// because an upload can outlast one access token.
pub type TokenSource = dyn Fn() -> TokenFuture + Send + Sync;

/// Everything a run is given.
pub struct Env<'a> {
    /// The hub's address, as configured.
    pub hub_url: &'a str,
    /// Where the bearer token comes from.
    pub token: &'a TokenSource,
    /// The timings and sizes to use, [`Pacing::REAL`] outside a test.
    pub pacing: Pacing,
    /// Raised by another task to stop the run.
    pub cancel: &'a Arc<AtomicBool>,
    /// Called with the state after every change, and once more with the final
    /// one.
    pub report: &'a (dyn Fn(&UploadState) + Send + Sync),
}

/// A slot the hub reserved on a mirror.
struct Reservation {
    id: String,
    upload_url: String,
    limits_url: String,
    token: String,
}

struct Raw {
    status: u16,
    body: Value,
}

impl Raw {
    /// A 5xx with neither the hub's `reason` nor the `error` both sides send, so
    /// it says nothing about the upload and the same request may well go through.
    fn is_bare_server_error(&self) -> bool {
        self.status >= 500 && self.body.get("reason").is_none() && self.body.get("error").is_none()
    }
}

/// Send one archive and wait for the hub to list it.
///
/// Reports after every change and returns the last state, whose `outcome` is
/// always set. Never errors: every way out is an [`Outcome`].
pub async fn run(
    env: &Env<'_>,
    mut state: UploadState,
    path: &Path,
    sending: &Sending<'_>,
) -> UploadState {
    let ended = tokio::select! {
        biased;
        () = watch(env.cancel) => Err(End::Cancelled),
        ended = drive(env, &mut state, path, sending) => ended,
    };
    state.outcome = Some(match ended {
        Ok(()) => Outcome::Listed,
        Err(End::Cancelled) => Outcome::Cancelled,
        Err(End::Stop(stop)) => Outcome::Stopped {
            source: stop.source,
            code: stop.code,
            status: stop.status,
            said: stop.said,
            duplicate: stop.duplicate.map(|d| *d),
        },
    });
    state.phase = Phase::Done;
    (env.report)(&state);
    state
}

/// The steps, in order. `Ok` is a listed archive.
async fn drive(
    env: &Env<'_>,
    state: &mut UploadState,
    path: &Path,
    sending: &Sending<'_>,
) -> Result<(), End> {
    let client = coilbox_http::builder()
        .connect_timeout(HTTP_TIMEOUT)
        .build()
        .map_err(|e| Stop::local("unreachable", e.to_string()))?;
    let size = sending.size();
    if size == 0 {
        return Err(Stop::local("unreadable", "The archive file is empty.").into());
    }

    match std::fs::metadata(path) {
        Ok(md) if md.len() == size => {}
        Ok(md) => {
            return Err(Stop::local(
                "file_changed",
                format!(
                    "The archive is {} bytes now and was {size} bytes when its details were read.",
                    md.len()
                ),
            )
            .into())
        }
        Err(_) => {
            return Err(Stop::local(
                "unreadable",
                format!("There is no archive at {}.", path.display()),
            )
            .into())
        }
    }

    let mut reservation = match reserve(env, &client, sending).await? {
        Reserved::Slot(reservation) => reservation,
        Reserved::Held(held) => {
            state.held_already = true;
            return replay_held(env, &client, state, sending, held).await;
        }
    };
    state.upload_id = Some(reservation.id.clone());
    state.phase = Phase::Sending;
    (env.report)(state);

    let limit = mirror_limit(env, &client, &reservation).await?;
    let chunk_size = limit.min(env.pacing.chunk_target);

    let held = mirror_held(env, &client, &reservation).await?;
    let mut received = held.received;
    if received > size {
        return Err(bad_mirror_answer(&reservation.upload_url).into());
    }
    state.sent = received;
    (env.report)(state);

    let mut finished = held.complete;
    let mut last_poll = Instant::now();
    let mut failures = 0u32;
    let mut resyncs = 0u32;
    let mut reissues = 0u32;
    let mut waiting = env.pacing.retry_backoff;

    while !finished {
        if env.cancel.load(Ordering::Relaxed) {
            return Err(End::Cancelled);
        }
        // A replay has no upload id to ask about. Its reservation lasts as long
        // as the hub says, and the transfer does not keep it alive.
        if matches!(sending, Sending::Archive(_)) && last_poll.elapsed() >= env.pacing.poll_during {
            last_poll = Instant::now();
            match hub_status(env, &client, &reservation.id).await {
                HubStatus::Listed => return Ok(()),
                HubStatus::Ended(stop) => return Err(stop.into()),
                // The poll is there to keep the hub from giving up on the
                // upload. A failed one is not a reason to stop sending.
                HubStatus::Pending | HubStatus::Unknown => {}
            }
        }

        // A mirror holding every byte without having finished was cut short
        // while hashing. Any non-empty chunk makes it finish, so the last byte
        // goes again.
        let (from, len) = if received >= size {
            (size - 1, 1)
        } else {
            (received, chunk_size.min(size - received))
        };
        let bytes = read_chunk(path, from, len).await?;

        match post_chunk(env, &client, &reservation, received, bytes).await {
            Posted::Held(now) => {
                if now < received || now > size {
                    return Err(bad_mirror_answer(&reservation.upload_url).into());
                }
                received = now;
                state.sent = received;
                (env.report)(state);
                failures = 0;
                resyncs = 0;
                waiting = env.pacing.retry_backoff;
            }
            Posted::Finished => finished = true,
            Posted::Resync(now) => {
                if now > size {
                    return Err(bad_mirror_answer(&reservation.upload_url).into());
                }
                // Three in a row with no chunk accepted between them means
                // something else is writing to this upload.
                resyncs += 1;
                if resyncs >= UPLOAD_ATTEMPTS {
                    return Err(Stop::new(
                        Source::Mirror,
                        "bad_offset",
                        "The mirror keeps changing how many bytes it holds.",
                    )
                    .into());
                }
                failures = 0;
                received = now;
                state.sent = received;
                (env.report)(state);
            }
            Posted::Expired => {
                reissues += 1;
                if reissues >= UPLOAD_ATTEMPTS {
                    return Err(Stop::new(
                        Source::Mirror,
                        "expired",
                        "The mirror keeps saying the upload token has expired.",
                    )
                    .into());
                }
                // The hub knows this upload and answers the same request with
                // a fresh token for it.
                reservation = match reserve(env, &client, sending).await? {
                    Reserved::Slot(reservation) => reservation,
                    // The mirror's report reached the hub first, so the file is
                    // there after all.
                    Reserved::Held(_) => break,
                };
            }
            Posted::Retry(stop) => {
                failures += 1;
                if failures >= UPLOAD_ATTEMPTS {
                    return Err(stop.into());
                }
                tokio::time::sleep(waiting).await;
                waiting *= 2;
            }
            Posted::Final(stop) => return Err(stop.into()),
        }
    }

    state.sent = size;
    state.phase = Phase::Waiting;
    (env.report)(state);

    if sending.asks_again() {
        return replay_checked(env, &client, state, sending).await;
    }

    loop {
        match hub_status(env, &client, &reservation.id).await {
            HubStatus::Listed => return Ok(()),
            HubStatus::Ended(stop) => return Err(stop.into()),
            HubStatus::Pending | HubStatus::Unknown => {}
        }
        tokio::time::sleep(env.pacing.poll_after).await;
    }
}

// ------------------------------------------------------------------- the hub

/// What the hub said to a request for a slot.
enum Reserved {
    Slot(Reservation),
    /// The hub already holds this replay, so there is nothing to send.
    Held(HeldReplay),
}

/// The hub's `replay` or `track` answer: a match, or a match's track, it
/// already holds.
struct HeldReplay {
    listed: bool,
    /// A replay's page on the hub. A track's `url` is where to download the
    /// file, not a page, so it is not kept.
    url: Option<String>,
    /// A replay's lobby server, when the hub has settled one.
    lobby: Option<LobbyAddress>,
    /// A listed track's recorder version.
    recorder_version: Option<u16>,
}

/// A replay answer's `lobby`: the server the hub settled on, or `None` for
/// `null`, for a field a hub that does not send it leaves out, and for a value
/// that is not a host and a port.
fn parse_lobby(replay: &Value) -> Option<LobbyAddress> {
    let lobby = replay.get("lobby")?;
    let host = lobby.get("host")?.as_str()?;
    let port = u16::try_from(lobby.get("port")?.as_u64()?).ok()?;
    (!host.is_empty() && port > 0).then(|| LobbyAddress {
        host: host.to_owned(),
        port,
    })
}

fn parse_held(sending: &Sending<'_>, body: &Value) -> Option<HeldReplay> {
    let key = sending.held_key()?;
    let replay = body.get(key)?;
    let listed = match replay.get("state")?.as_str()? {
        "listed" => true,
        "checking" => false,
        _ => return None,
    };
    Some(HeldReplay {
        listed,
        url: matches!(sending, Sending::Replay(_))
            .then(|| replay.get("url").and_then(Value::as_str).map(str::to_owned))
            .flatten(),
        lobby: matches!(sending, Sending::Replay(_))
            .then(|| parse_lobby(replay))
            .flatten(),
        recorder_version: replay
            .get("recorder_version")
            .and_then(Value::as_u64)
            .and_then(|version| u16::try_from(version).ok()),
    })
}

/// What a listed answer ends a run as.
///
/// The hub can answer with a listed track from an older recorder than the one
/// being sent. It does while no mirror can replace it, which includes after its
/// check refused the new one (coilbox-hub #687). The track sent is then not on
/// the hub, so that is not the end of a send that worked.
fn listed(state: &mut UploadState, sending: &Sending<'_>, held: HeldReplay) -> Result<(), End> {
    if let (Sending::Track(track), Some(theirs)) = (sending, held.recorder_version) {
        if theirs < track.recorder_version {
            return Err(replay_stop(
                200,
                "older_kept",
                "The hub is keeping an older track of this match. It cannot replace it just now.",
            )
            .into());
        }
        state.recorder_version = Some(theirs);
    }
    state.page_url = held.url;
    state.lobby = held.lobby;
    Ok(())
}

/// Ask the hub for a slot, or for a fresh token for the one it already gave.
/// The hub answers `201` the first time and `200` after that, with the same
/// body shape. A replay's `200` may instead say the hub holds the match.
async fn reserve(
    env: &Env<'_>,
    client: &reqwest::Client,
    sending: &Sending<'_>,
) -> Result<Reserved, Stop> {
    let raw = ask_for_slot(env, client, sending).await?;
    let url = env.hub_url;
    if raw.status == 200 || raw.status == 201 {
        if let Some(reservation) = parse_reservation(&raw.body) {
            return Ok(Reserved::Slot(reservation));
        }
        if let Some(held) = parse_held(sending, &raw.body) {
            return Ok(Reserved::Held(held));
        }
        return Err(bad_hub_answer(url));
    }
    Err(hub_stop(raw.status, &raw.body, url))
}

/// The request [`reserve`] makes, answered as it came back.
async fn ask_for_slot(
    env: &Env<'_>,
    client: &reqwest::Client,
    sending: &Sending<'_>,
) -> Result<Raw, Stop> {
    let url = api_url(env.hub_url, &sending.path(), "Sending to the hub")
        .map_err(|said| Stop::local("unreachable", said))?;
    let body = sending
        .body()
        .map_err(|e| Stop::local("bad_answer", e.to_string()))?;
    let token = (env.token)().await?;
    send_with_retries(env, Source::Hub, &url, || {
        client
            .post(&url)
            .timeout(REQUEST_TIMEOUT)
            .header(reqwest::header::AUTHORIZATION, format!("Bearer {token}"))
            .header(reqwest::header::ACCEPT, "application/json")
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .body(body.clone())
    })
    .await
}

/// A replay the hub held before anything was sent. Listed is the end, and one
/// still being checked is waited for as a sent one is.
async fn replay_held(
    env: &Env<'_>,
    client: &reqwest::Client,
    state: &mut UploadState,
    sending: &Sending<'_>,
    held: HeldReplay,
) -> Result<(), End> {
    if held.listed {
        return listed(state, sending, held);
    }
    state.page_url = held.url;
    state.phase = Phase::Waiting;
    (env.report)(state);
    replay_checked(env, client, state, sending).await
}

/// Wait for the hub's check of a replay (coilbox-hub #663) or of a track.
///
/// The hub's status route says how a replay's check went. A track has no such
/// route, and nor does an older hub for a replay, so for those the same request
/// is made again and its answer read. `replay` or `track` is what the hub holds,
/// listed or still being checked. `200` with an upload is this sender's
/// reservation, which waits for the mirror's report. `201` is a reservation made
/// afresh, which means the hub no longer had the file: its check refused it, or
/// the reservation lapsed before the mirror's report arrived. This answer does
/// not say which, or why.
async fn replay_checked(
    env: &Env<'_>,
    client: &reqwest::Client,
    state: &mut UploadState,
    sending: &Sending<'_>,
) -> Result<(), End> {
    loop {
        tokio::time::sleep(env.pacing.poll_after).await;
        if let Sending::Replay(replay) = sending {
            match replay_status(env, client, &replay.game_id).await {
                ReplayStatus::Listed { url, lobby } => {
                    state.page_url = url;
                    state.lobby = lobby;
                    return Ok(());
                }
                ReplayStatus::Pending => continue,
                ReplayStatus::Ended(stop) => return Err(stop.into()),
                ReplayStatus::NoRoute => {}
            }
        }
        let raw = match ask_for_slot(env, client, sending).await {
            Ok(raw) => raw,
            Err(stop) if stop.code == "unauthorised" => return Err(stop.into()),
            // A hub that cannot be reached now says nothing about the check.
            Err(_) => continue,
        };
        match raw.status {
            200 => {
                if let Some(held) = parse_held(sending, &raw.body) {
                    if held.listed {
                        return listed(state, sending, held);
                    }
                }
            }
            201 => return Err(not_kept(201, sending.what()).into()),
            401 | 409 | 410 | 422 => {
                return Err(hub_stop(raw.status, &raw.body, env.hub_url).into())
            }
            _ => {}
        }
    }
}

/// What the hub's status route says about a replay this user sent.
enum ReplayStatus {
    /// Listed, with its page and the lobby server the hub settled on.
    Listed {
        url: Option<String>,
        lobby: Option<LobbyAddress>,
    },
    /// Not decided yet, or the hub could not be asked just now.
    Pending,
    /// The hub is not going to list it from this send.
    Ended(Stop),
    /// The hub has no status route.
    NoRoute,
}

/// Ask `GET /api/v1/replays/{game_id}/uploads/status`, which changes nothing on
/// the hub. The shape is `hub-php/docs/replay-uploads.md` in coilbox-hub.
async fn replay_status(env: &Env<'_>, client: &reqwest::Client, game_id: &str) -> ReplayStatus {
    let path = format!("/api/v1/replays/{game_id}/uploads/status");
    let Ok(url) = api_url(env.hub_url, &path, "Sending a replay to the hub") else {
        return ReplayStatus::Pending;
    };
    let token = match (env.token)().await {
        Ok(token) => token,
        Err(stop) if stop.code == "unauthorised" => return ReplayStatus::Ended(stop),
        Err(_) => return ReplayStatus::Pending,
    };
    let sent = send_once(&url, || {
        client
            .get(&url)
            .timeout(REQUEST_TIMEOUT)
            .header(reqwest::header::AUTHORIZATION, format!("Bearer {token}"))
            .header(reqwest::header::ACCEPT, "application/json")
    })
    .await;
    let Ok(raw) = sent else {
        return ReplayStatus::Pending;
    };
    let reason = raw.body.get("reason").and_then(Value::as_str);
    match (raw.status, reason) {
        (200, _) => parse_status(&raw.body).unwrap_or(ReplayStatus::NoRoute),
        (401, _) => ReplayStatus::Ended(hub_stop(raw.status, &raw.body, &url)),
        (404, Some("not_sent")) => ReplayStatus::Ended(replay_stop(
            404,
            "not_sent",
            "The hub has no record of this upload any more.",
        )),
        // A hub in trouble says nothing about the check, or about its routes.
        (408 | 429 | 500..=599, _) => ReplayStatus::Pending,
        _ => ReplayStatus::NoRoute,
    }
}

/// The status route's `200`, or `None` when the body is not one.
fn parse_status(body: &Value) -> Option<ReplayStatus> {
    let replay = body.get("replay")?;
    let ended = |code: &str, said: &str| ReplayStatus::Ended(replay_stop(200, code, said));
    Some(match replay.get("state")?.as_str()? {
        "listed" => ReplayStatus::Listed {
            url: replay.get("url").and_then(Value::as_str).map(str::to_owned),
            lobby: parse_lobby(replay),
        },
        "uploading" | "checking" => ReplayStatus::Pending,
        "lapsed" => ended(
            "lapsed",
            "The upload ran out of time before the hub heard the file had arrived.",
        ),
        "refused" => {
            let text = |key: &str| replay.get("refusal")?.get(key)?.as_str();
            let reason = text("reason").unwrap_or("unknown");
            ended(
                &format!("refused_{reason}"),
                text("message").unwrap_or("The hub's check refused this replay."),
            )
        }
        "removed" => ended("replay_removed", "The hub has removed this replay."),
        // A state a newer hub added. It is not one this side can wait on.
        _ => ReplayStatus::Ended(not_kept(200, "replay")),
    })
}

/// A replay the hub has stopped waiting on.
fn replay_stop(status: u16, code: &str, said: &str) -> Stop {
    Stop {
        status: Some(status),
        ..Stop::new(Source::Hub, code, said)
    }
}

/// `what` is the thing sent, a replay or a track.
fn not_kept(status: u16, what: &str) -> Stop {
    replay_stop(
        status,
        "not_kept",
        &format!("The hub did not keep this {what}. Its check may have refused the file, and the hub does not say why."),
    )
}

fn parse_reservation(body: &Value) -> Option<Reservation> {
    let upload = body.get("upload")?;
    let text = |key: &str| upload.get(key)?.as_str().map(str::to_owned);
    Some(Reservation {
        id: text("id")?,
        upload_url: text("upload_url")?,
        limits_url: text("limits_url")?,
        token: text("token")?,
    })
}

enum HubStatus {
    Listed,
    /// Not listed yet and not going to fail yet.
    Pending,
    /// The hub could not be asked, or answered something unreadable.
    Unknown,
    /// The hub will never list it, or will not say.
    Ended(Stop),
}

async fn hub_status(env: &Env<'_>, client: &reqwest::Client, id: &str) -> HubStatus {
    let path = format!("{UPLOADS_PATH}/{id}");
    let Ok(url) = api_url(env.hub_url, &path, "Sending an archive to the hub") else {
        return HubStatus::Unknown;
    };
    let token = match (env.token)().await {
        Ok(token) => token,
        Err(stop) if stop.code == "unauthorised" => return HubStatus::Ended(stop),
        Err(_) => return HubStatus::Unknown,
    };
    let sent = send_once(&url, || {
        client
            .get(&url)
            .timeout(REQUEST_TIMEOUT)
            .header(reqwest::header::AUTHORIZATION, format!("Bearer {token}"))
            .header(reqwest::header::ACCEPT, "application/json")
    })
    .await;
    let Ok(raw) = sent else {
        return HubStatus::Unknown;
    };
    match raw.status {
        200 => match raw.body.pointer("/upload/state").and_then(Value::as_str) {
            Some("listed") => HubStatus::Listed,
            Some("uploading") => HubStatus::Pending,
            Some(state @ ("failed" | "removed")) => HubStatus::Ended(Stop {
                source: Source::Hub,
                code: state.to_owned(),
                status: Some(200),
                said: if state == "failed" {
                    "The hub gave up on this upload.".to_owned()
                } else {
                    "The hub has removed this archive.".to_owned()
                },
                duplicate: None,
            }),
            _ => HubStatus::Unknown,
        },
        401 | 404 => HubStatus::Ended(hub_stop(raw.status, &raw.body, &url)),
        _ => HubStatus::Unknown,
    }
}

/// What the hub's refusal is, in codes a page can word.
fn hub_stop(status: u16, body: &Value, url: &str) -> Stop {
    let reason = body.get("reason").and_then(Value::as_str);
    let said_by_hub = body.get("error").and_then(Value::as_str);
    let code = match (status, reason) {
        (401, _) => "unauthorised".to_owned(),
        (404, _) => "not_found".to_owned(),
        // A moderator took the match down (coilbox-hub #671). Told apart from a
        // mirror's `removed`, which is about an archive.
        (410, Some("removed")) => "replay_removed".to_owned(),
        (_, Some(reason)) => reason.to_owned(),
        (400, None) => "bad_request".to_owned(),
        _ => format!("http_{status}"),
    };
    let said = match (status, said_by_hub) {
        (401, _) => format!(
            "The hub at {} did not accept the sign-in. Sign in again and try once more.",
            host_of(url)
        ),
        (_, Some(said)) => said.to_owned(),
        (_, None) => format!(
            "The hub at {} refused the upload, with a {status}.",
            host_of(url)
        ),
    };
    let duplicate = (code == "duplicate")
        .then(|| {
            body.get("duplicate")
                .and_then(|d| serde_json::from_value::<Duplicate>(d.clone()).ok())
                .map(Box::new)
        })
        .flatten();
    Stop {
        source: Source::Hub,
        code,
        status: Some(status),
        said,
        duplicate,
    }
}

fn bad_hub_answer(url: &str) -> Stop {
    Stop::new(
        Source::Hub,
        "bad_answer",
        format!("The hub at {} did not answer with an upload.", host_of(url)),
    )
}

// ---------------------------------------------------------------- the mirror

/// The largest chunk the mirror takes.
async fn mirror_limit(
    env: &Env<'_>,
    client: &reqwest::Client,
    reservation: &Reservation,
) -> Result<u64, Stop> {
    let url = &reservation.limits_url;
    let raw = send_with_retries(env, Source::Mirror, url, || {
        client.get(url).timeout(REQUEST_TIMEOUT)
    })
    .await?;
    if raw.status != 200 {
        return Err(mirror_stop(raw.status, &raw.body, url));
    }
    match raw.body.get("max_chunk_bytes").and_then(Value::as_u64) {
        Some(max) if max >= 1 => Ok(max),
        _ => Err(bad_mirror_answer(url)),
    }
}

struct Held {
    received: u64,
    complete: bool,
}

/// How many bytes the mirror holds for this upload.
async fn mirror_held(
    env: &Env<'_>,
    client: &reqwest::Client,
    reservation: &Reservation,
) -> Result<Held, Stop> {
    let url = &reservation.upload_url;
    let raw = send_with_retries(env, Source::Mirror, url, || {
        client
            .get(url)
            .timeout(REQUEST_TIMEOUT)
            .header("X-Mirror-Token", &reservation.token)
    })
    .await?;
    if raw.status != 200 {
        return Err(mirror_stop(raw.status, &raw.body, url));
    }
    let received = raw.body.get("received").and_then(Value::as_u64);
    let complete = raw.body.get("complete").and_then(Value::as_bool);
    match (received, complete) {
        (Some(received), Some(complete)) => Ok(Held { received, complete }),
        _ => Err(bad_mirror_answer(url)),
    }
}

enum Posted {
    /// Accepted, and the mirror now holds this many bytes.
    Held(u64),
    /// The mirror has the whole file and has put it in place.
    Finished,
    /// The mirror holds this many bytes, not the number the chunk was for.
    Resync(u64),
    Expired,
    /// Worth sending again. Carries what to end with if it never goes through.
    Retry(Stop),
    Final(Stop),
}

/// Send one chunk and say what the mirror made of it.
///
/// The request is the envelope `limits.php`'s figure assumes: one part named
/// `chunk`, with the file name `chunk` and `application/octet-stream`, and no
/// other header on the part.
async fn post_chunk(
    env: &Env<'_>,
    client: &reqwest::Client,
    reservation: &Reservation,
    offset: u64,
    bytes: Vec<u8>,
) -> Posted {
    let url = &reservation.upload_url;
    let len = bytes.len() as u64;
    let sent = send_once(url, || {
        let part = reqwest::multipart::Part::bytes(bytes)
            .file_name("chunk")
            .mime_str("application/octet-stream")
            .expect("a literal media type");
        client
            .post(url)
            .timeout(env.pacing.chunk_timeout)
            .header("X-Mirror-Token", &reservation.token)
            .header("X-Mirror-Offset", offset.to_string())
            .multipart(reqwest::multipart::Form::new().part("chunk", part))
    })
    .await;
    let raw = match sent {
        Ok(raw) => raw,
        Err(said) => return Posted::Retry(Stop::new(Source::Mirror, "unreachable", said)),
    };

    let error = raw.body.get("error").and_then(Value::as_str);
    match (raw.status, error) {
        (200, _) => Posted::Held(
            raw.body
                .get("received")
                .and_then(Value::as_u64)
                .unwrap_or(offset + len),
        ),
        (201, _) => Posted::Finished,
        // An upload id that has finished is one that got there, whether it was
        // this run or an earlier one whose answer was lost.
        (409, Some("used")) => Posted::Finished,
        (409, Some("bad_offset")) => match raw.body.get("received").and_then(Value::as_u64) {
            Some(held) => Posted::Resync(held),
            None => Posted::Final(bad_mirror_answer(url)),
        },
        (410, Some("expired")) => Posted::Expired,
        // The mirror failing on its own side, or a request it could not read.
        // The same chunk may well go through next time.
        (400 | 500..=599, _) => Posted::Retry(mirror_stop(raw.status, &raw.body, url)),
        _ => Posted::Final(mirror_stop(raw.status, &raw.body, url)),
    }
}

/// What the mirror's refusal is, in codes a page can word.
fn mirror_stop(status: u16, body: &Value, url: &str) -> Stop {
    let code = body
        .get("error")
        .and_then(Value::as_str)
        .map(str::to_owned)
        .unwrap_or_else(|| format!("http_{status}"));
    let host = host_of(url);
    let said = match code.as_str() {
        "exists" => format!("The mirror at {host} already has a file with this name."),
        "hash_mismatch" => format!(
            "The mirror at {host} received the file, but its hash was not the one declared. The file may have changed while it was sent."
        ),
        "removed" => format!("The mirror at {host} will not take this archive. It is on the removal list."),
        "bad_token" | "wrong_mirror" => {
            format!("The mirror at {host} did not accept the hub's upload token.")
        }
        "too_large" => format!("The mirror at {host} says the file is larger than declared."),
        "uploads_disabled" => format!("The mirror at {host} has uploads turned off."),
        _ => format!("The mirror at {host} refused the upload: {code}."),
    };
    Stop {
        source: Source::Mirror,
        code,
        status: Some(status),
        said,
        duplicate: None,
    }
}

fn bad_mirror_answer(url: &str) -> Stop {
    Stop::new(
        Source::Mirror,
        "bad_answer",
        format!(
            "The mirror at {} answered with something this version of coilbox does not understand.",
            host_of(url)
        ),
    )
}

// ------------------------------------------------------------------ plumbing

/// Make a request once. `Err` is a sentence for a request that never came back.
async fn send_once(
    url: &str,
    build: impl FnOnce() -> reqwest::RequestBuilder,
) -> Result<Raw, String> {
    let response = build()
        .send()
        .await
        .map_err(|e| unreachable_message(url, e.is_timeout()))?;
    let status = response.status().as_u16();
    let bytes = read_capped(response, ANSWER_LIMIT)
        .await
        .map_err(|_| unreachable_message(url, false))?;
    Ok(Raw {
        status,
        body: serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    })
}

/// [`send_once`], tried again while the request never comes back or comes back
/// with a server error that names no reason, up to [`UPLOAD_ATTEMPTS`] times.
async fn send_with_retries(
    env: &Env<'_>,
    source: Source,
    url: &str,
    build: impl Fn() -> reqwest::RequestBuilder,
) -> Result<Raw, Stop> {
    let mut waiting = env.pacing.retry_backoff;
    let mut attempt = 1;
    loop {
        match send_once(url, &build).await {
            Ok(raw) if attempt >= UPLOAD_ATTEMPTS || !raw.is_bare_server_error() => return Ok(raw),
            Ok(_) => {}
            Err(said) if attempt >= UPLOAD_ATTEMPTS => {
                return Err(Stop::new(source, "unreachable", said))
            }
            Err(_) => {}
        }
        tokio::time::sleep(waiting).await;
        waiting *= 2;
        attempt += 1;
    }
}

/// Read `len` bytes of the archive from `from`. On a blocking thread, because a
/// chunk can be the better part of a gigabyte.
async fn read_chunk(path: &Path, from: u64, len: u64) -> Result<Vec<u8>, Stop> {
    let owned: PathBuf = path.to_owned();
    let read = tokio::task::spawn_blocking(move || {
        let mut file = std::fs::File::open(&owned)?;
        file.seek(SeekFrom::Start(from))?;
        let mut buf = vec![0u8; len as usize];
        file.read_exact(&mut buf)?;
        Ok::<_, std::io::Error>(buf)
    })
    .await;
    match read {
        Ok(Ok(bytes)) => Ok(bytes),
        _ => Err(Stop::local(
            "unreadable",
            format!("The archive at {} could not be read.", path.display()),
        )),
    }
}

fn cancelled(cancel: &Arc<AtomicBool>) -> bool {
    cancel.load(Ordering::Relaxed)
}

/// Resolves once the flag is up. Polled, because the flag is what the app's
/// `cancel` reaches from another command with no channel between them.
async fn watch(cancel: &Arc<AtomicBool>) {
    while !cancelled(cancel) {
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

/// The SHA-256 of a file, as 64 lower case hex characters, and its size.
/// Reads the whole file, so call it off the async runtime.
pub fn hash_file(path: &Path) -> Result<(String, u64), String> {
    use sha2::{Digest as _, Sha256};
    let unreadable = || format!("The file at {} could not be read.", path.display());
    let mut file = std::fs::File::open(path).map_err(|_| unreadable())?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 64 * 1024];
    let mut size = 0u64;
    loop {
        let n = file.read(&mut buf).map_err(|_| unreadable())?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        size += n as u64;
    }
    let hex = hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    Ok((hex, size))
}

/// Check the file at `path` is `size` bytes, so a file that changed since its
/// hash was taken is caught before anything is sent. `what` names the thing in
/// the message.
pub fn check_size(path: &Path, size: u64, what: &str) -> Result<(), String> {
    let on_disk = std::fs::metadata(path)
        .map_err(|_| format!("There is no {what} at {}.", path.display()))?
        .len();
    if on_disk != size {
        return Err(format!(
            "The {what} is {on_disk} bytes and its details say {size}. Read them again."
        ));
    }
    Ok(())
}
