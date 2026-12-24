//! Replay (`.sdfz`/`.sdf`) discovery + decoding for the Replays screen.
//!
//! A Spring/Recoil demo is a gzip-compressed (`.sdfz`) or raw (`.sdf`) file laid
//! out (see the engine's `rts/System/LoadSave/demofile.h`) as a fixed
//! `DemoFileHeader`, then a plaintext TDF **start-script** (the full
//! `[game]{...}` setup), then the demo stream, then the **trailer**: the
//! winning ally-teams and a statistics sample per team every `teamStatPeriod`
//! seconds, which is the graph the engine drew at the end of the match. The
//! data the Replays screen wants, map, game, players, sides/factions,
//! ally-teams, lives in the start-script. The winner lives in the trailer.
//! Both are read natively: the header + script from a small gunzip of the
//! file's prefix, the trailer ([`read_trailer`]) from a seek and a struct
//! read, with header validation that refuses a format it does not recognise
//! rather than guess.
//!
//! `demotool` is only a fallback now. When a replay's trailer is in a shape
//! this decoder refuses (a future engine version, say), [`demo_info`] shells
//! out to `demotool --teamstats` for the winner alone, if the tool happens to
//! ship beside the engine.
//!
//! The demo stream itself, which is what each player did, is walked by
//! [`stream`].

use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant, UNIX_EPOCH};

pub use coilbox_replay::demofile::read_trailer;
pub(crate) use coilbox_replay::demofile::script_map_and_game;
use coilbox_replay::demofile::{
    atomic_write, find_game, i32_at, index_suffix, parse_tdf, put_cstr_at, read_all_maybe_gzip,
    read_header_and_script, read_remix_marker, same_path, RawDemo, Section, MAGIC, MIN_HEADER,
    OFF_HEADER_SIZE, OFF_SCRIPT_SIZE, OFF_VERSION_STRING, REMIX_SECTION,
};
use coilbox_replay::faction_picks;
pub(crate) use coilbox_replay::{match_setup, retarget, stream};
use picoframe_core::CliResult;
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Runtime};

use crate::metrics::{self, TeamTotals};
use crate::model::{
    AiInfo, AllyTeamInfo, ChatLine, DemoChat, DemoInfo, DemoStream, DrawnShape, MapDrawing,
    PlayerInfo, PlayerStats, ReplayDrawing, ReplayFile, StartBox, StreamEvent, StreamEventKind,
    TeamAction, TimelineEvent, TimelineEventKind, PREGAME_FRAME,
};

pub(crate) mod analysis;
mod build_orders;
pub(crate) mod def_sets;
#[cfg(all(test, unix))]
pub(crate) mod fixture_match;
pub mod hub_track;
pub mod map_grids;
pub mod open_tracks;
mod orders;
pub(crate) mod playback;
pub mod recording_costs;
pub mod stats_store;
pub mod track_budget;
pub mod track_store;
pub mod track_view;
pub mod unit_orders;

/// Folders under a write dir that hold client demos. The engine writes to
/// `demos/` (`DemoRecorder.cpp`), and some lobbies/users use `replays/`.
pub(crate) const DEMO_DIRS: &[&str] = &["demos", "replays"];
const DEMO_EXTS: &[&str] = &[".sdfz", ".sdf"];

/// `demotool` can decode the full 7 MB+ stream; keep a hard ceiling so a corrupt
/// file can't hang the worker (matches `engine::read_version`'s bounded run).
const DEMOTOOL_TIMEOUT: Duration = Duration::from_secs(30);

// ---- listing ---------------------------------------------------------------

/// List a root's replays with nothing kept between calls, newest first. Every
/// file is decoded. The command uses [`list_replays_stored`] instead.
#[cfg(test)]
fn list_replays(root: &Path) -> Vec<ReplayFile> {
    list_replays_stored(root, None).0
}

/// Bumped when [`ReplaySummary`] changes shape, or when the decode reads a file
/// differently. A store written under another version is read as empty and
/// rebuilt. 4 rereads Zero-K replays, which version 3 stored with no game, map
/// or players.
const SUMMARY_STORE_VERSION: u32 = 4;

/// What the list shows for one replay, from the cheap native decode (header and
/// start-script, no demotool, no winner).
#[derive(Serialize, Deserialize, Clone)]
struct ReplaySummary {
    map_name: Option<String>,
    game_type: Option<String>,
    duration_sec: Option<u32>,
    player_count: Option<u32>,
    start_time_ms: Option<u64>,
    skill_min: Option<f32>,
    skill_avg: Option<f32>,
    skill_max: Option<f32>,
    remixed: bool,
    stale_remix: bool,
    game_id: Option<String>,
}

/// One replay file's stored summary and the signature it was decoded under. A
/// file that would not decode keeps `summary: None`, so it is not opened again
/// until it changes.
#[derive(Serialize, Deserialize)]
struct StoredSummary {
    size_bytes: u64,
    modified_ms: u64,
    summary: Option<ReplaySummary>,
}

/// The stored summaries for one replay root, keyed by the file's full path so
/// two folders holding the same file name do not collide.
#[derive(Serialize, Deserialize)]
struct SummaryStore {
    version: u32,
    entries: HashMap<String, StoredSummary>,
}

impl Default for SummaryStore {
    fn default() -> Self {
        Self {
            version: SUMMARY_STORE_VERSION,
            entries: HashMap::new(),
        }
    }
}

/// Read a store. A missing, unreadable, corrupt or other-version file is an
/// empty store, which the next listing rebuilds.
fn load_summaries(path: &Path) -> SummaryStore {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<SummaryStore>(&s).ok())
        .filter(|s| s.version == SUMMARY_STORE_VERSION)
        .unwrap_or_default()
}

fn summarise(info: &DemoInfo) -> ReplaySummary {
    let (skill_min, skill_avg, skill_max) = skill_stats(&info.players);
    ReplaySummary {
        map_name: Some(info.map_name.clone()).filter(|s| !s.is_empty()),
        game_type: Some(info.game_type.clone()).filter(|s| !s.is_empty()),
        duration_sec: Some(info.duration_sec),
        player_count: Some(
            (info.players.iter().filter(|p| !p.spectator).count() + info.ais.len()) as u32,
        ),
        start_time_ms: Some(info.start_time_ms),
        skill_min,
        skill_avg,
        skill_max,
        remixed: info.remixed,
        stale_remix: info.stale_remix,
        game_id: info
            .game_id
            .as_deref()
            .filter(|_| !info.remixed)
            .and_then(|id| analysis::store::valid_game_id(id).ok()),
    }
}

/// List a root's replays (cheap fs metadata plus the cheap native decode, demotool
/// is never run here), newest first, and how many files were decoded.
///
/// With a `store_path` the decoded summaries are kept there. A file whose size and
/// modified time match its stored entry reuses it, so only new or changed files
/// are decoded. Entries for files that are gone are dropped. The store is written
/// only when it changed, and failing to write it is not an error.
pub fn list_replays_stored(root: &Path, store_path: Option<&Path>) -> (Vec<ReplayFile>, usize) {
    let mut store = store_path.map(load_summaries).unwrap_or_default();
    let mut decoded = 0;
    let mut changed = false;
    let mut live: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut out: Vec<ReplayFile> = Vec::new();
    for e in demo_file_entries(root) {
        let key = e.path.to_string_lossy().into_owned();
        let fresh = store
            .entries
            .get(&key)
            .is_some_and(|s| s.size_bytes == e.size_bytes && s.modified_ms == e.modified_ms);
        if !fresh {
            let summary = decode_native(&e.path).ok().map(|i| summarise(&i));
            decoded += 1;
            changed = true;
            store.entries.insert(
                key.clone(),
                StoredSummary {
                    size_bytes: e.size_bytes,
                    modified_ms: e.modified_ms,
                    summary,
                },
            );
        }
        let summary = store.entries[&key].summary.clone();
        live.insert(key.clone());
        out.push(replay_file(e, summary));
    }
    let held = store.entries.len();
    store.entries.retain(|k, _| live.contains(k));
    changed |= store.entries.len() != held;
    if changed {
        if let Some(path) = store_path {
            if let Some(parent) = path.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            if let Ok(json) = serde_json::to_string(&store) {
                let _ = coilbox_gamebackup::write_atomic(path, json.as_bytes());
            }
        }
    }
    out.sort_by_key(|r| std::cmp::Reverse(r.modified_ms));
    (out, decoded)
}

fn replay_file(e: DemoFileEntry, summary: Option<ReplaySummary>) -> ReplayFile {
    let s = summary.as_ref();
    ReplayFile {
        filename: e.filename,
        path: e.path.to_string_lossy().into_owned(),
        size_bytes: e.size_bytes,
        modified_ms: e.modified_ms,
        map_name: s.and_then(|s| s.map_name.clone()),
        game_type: s.and_then(|s| s.game_type.clone()),
        duration_sec: s.and_then(|s| s.duration_sec),
        player_count: s.and_then(|s| s.player_count),
        start_time_ms: s.and_then(|s| s.start_time_ms),
        skill_min: s.and_then(|s| s.skill_min),
        skill_avg: s.and_then(|s| s.skill_avg),
        skill_max: s.and_then(|s| s.skill_max),
        remixed: s.is_some_and(|s| s.remixed),
        stale_remix: s.is_some_and(|s| s.stale_remix),
        unfinished: e.size_bytes == 0,
        game_id: s.and_then(|s| s.game_id.clone()),
    }
}

/// A demo file's identity from cheap fs metadata only (no header/script decode) —
/// what the stats ingest needs to decide whether a file is new or changed before
/// paying for a full decode. `(size_bytes, modified_ms)` is the change signature.
pub struct DemoFileEntry {
    pub filename: String,
    pub path: PathBuf,
    pub size_bytes: u64,
    pub modified_ms: u64,
}

/// Every directory a root's replays can be written to: the root itself, then each
/// installed engine directory under it.
///
/// The engine writes `demos/` relative to its write dir, and which directory that
/// is depends on how the engine got installed. A Recoil release extracted whole
/// into `engine/<version>/` satisfies Recoil's Portable Mode test, so that engine
/// writes its replays inside its own folder. A springfiles install is not Portable
/// Mode (pr-downloader deletes the `springsettings.cfg` the test looks for), so
/// that engine writes to the shared root. Both are searched, so a player gets one
/// list of their games whichever engine recorded them, including the ones an
/// engine they have since upgraded past left behind.
pub fn demo_search_dirs(root: &Path) -> Vec<PathBuf> {
    let mut out = vec![root.to_path_buf()];
    for (dir, _) in crate::scan::engine_dirs(root) {
        if !out.contains(&dir) {
            out.push(dir);
        }
    }
    out
}

/// [`demo_search_dirs`], and the folder an engine saves into instead of `root`
/// when that is read only (see [`coilbox_proc::save_dir`]).
pub fn listed_demo_dirs(root: &Path) -> Vec<PathBuf> {
    let mut out = demo_search_dirs(root);
    if let Some(dir) = coilbox_proc::save_dir(root) {
        if !out.contains(&dir) {
            out.push(dir);
        }
    }
    out
}

/// Enumerate demo files under every [`listed_demo_dirs`] entry's `demos`/`replays`
/// folder with fs metadata only (no decode, no demotool), deduped by path. A
/// missing folder is skipped, so a root without a demos dir simply yields nothing.
pub fn demo_file_entries(root: &Path) -> Vec<DemoFileEntry> {
    let mut out: Vec<DemoFileEntry> = Vec::new();
    let mut seen: std::collections::HashSet<PathBuf> = std::collections::HashSet::new();
    for (base, dir) in listed_demo_dirs(root)
        .iter()
        .flat_map(|b| DEMO_DIRS.iter().map(move |d| (b, d)))
    {
        let Ok(rd) = std::fs::read_dir(base.join(dir)) else {
            continue;
        };
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            let lower = name.to_lowercase();
            if !DEMO_EXTS.iter().any(|ext| lower.ends_with(ext)) {
                continue;
            }
            let path = e.path();
            if !seen.insert(path.clone()) {
                continue;
            }
            let md = e.metadata().ok();
            let size_bytes = md.as_ref().map(|m| m.len()).unwrap_or(0);
            let modified_ms = md
                .as_ref()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            out.push(DemoFileEntry {
                filename: name,
                path,
                size_bytes,
                modified_ms,
            });
        }
    }
    out
}

// ---- deleting ---------------------------------------------------------------

/// Whether `path` names a replay file. Both delete commands guard on this, so
/// neither can be pointed at anything but a `.sdfz`/`.sdf`.
pub fn is_replay_path(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("sdfz") || e.eq_ignore_ascii_case("sdf"))
        .unwrap_or(false)
}

/// What a bulk delete removed, or would remove.
#[derive(Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteSummary {
    /// Whether the files were actually deleted (`false` for a dry run).
    pub applied: bool,
    pub deleted: u64,
    pub bytes: u64,
    /// One sentence per path left alone, saying why.
    pub skipped: Vec<String>,
    /// How many of the deleted replays had a stored analysis, which goes with
    /// them, and what those files free. Not counted in `deleted` or `bytes`.
    pub analyses: u64,
    pub analysis_bytes: u64,
    /// The same for recorded tracks (issue #3786): how many of the deleted
    /// replays had a stored track, and what those files free.
    pub tracks: u64,
    pub track_bytes: u64,
}

/// Delete a batch of replays, returning how many went and what they freed.
///
/// A path that is not a replay, is already gone, or that the filesystem refuses
/// to remove is skipped with a reason rather than aborting the batch: a player
/// clearing 200 files should not lose the other 199 to one bad path.
///
/// `apply` false sizes the batch without deleting, so the caller can show what
/// would go before it goes.
///
/// `analyses` is the folder stored analyses are kept in. A replay's analysis
/// is found by the game id in its header.
///
/// `tracks` is the folder recorded tracks are kept in, and a track goes by the
/// same rule as an analysis: it is found by the game id in the header and goes
/// only when no replay of that match is left, so the preview and the real run
/// count the same.
///
/// `library` is every replay in the library as its canonical path and game id
/// (see [`library_game_ids`]). An analysis goes only when no replay in it with
/// that game id is left once the batch is gone, so deleting one of two copies
/// of a match keeps the analysis the other still uses. A remix has no analysis
/// of its own and does not keep its original's, since the page shows none for
/// it. The dry run and the real run answer from the same rule, so the counts
/// match.
pub fn delete_replays(
    paths: &[PathBuf],
    apply: bool,
    analyses: Option<&Path>,
    tracks: Option<&Path>,
    library: &[(PathBuf, String)],
) -> DeleteSummary {
    let mut out = DeleteSummary {
        applied: apply,
        ..Default::default()
    };
    // The matches whose analysis may go, with its size, and the files that went
    // or would go.
    let mut candidates: std::collections::BTreeMap<String, u64> = Default::default();
    let mut track_candidates: std::collections::BTreeMap<String, u64> = Default::default();
    let mut gone: std::collections::HashSet<PathBuf> = Default::default();
    // Every match a deleted replay belonged to, whether or not it was analysed.
    let mut matches: std::collections::BTreeSet<String> = Default::default();
    for path in paths {
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| path.to_string_lossy().into_owned());
        if !is_replay_path(path) {
            out.skipped.push(format!("{name}: not a replay file"));
            continue;
        }
        let Ok(md) = std::fs::metadata(path) else {
            out.skipped.push(format!("{name}: not found"));
            continue;
        };
        // Read before the replay goes, because the key is inside it.
        let analysis = analyses.and_then(|dir| analysis::store::stored_for_replay(dir, path));
        let key = analyses.and_then(|_| analysis::store::replay_key(path).ok());
        let track = tracks.and_then(|dir| track_store::stored_for_replay(dir, path));
        let canonical = std::fs::canonicalize(path).unwrap_or_else(|_| path.clone());
        if apply {
            if let Err(e) = std::fs::remove_file(path) {
                out.skipped.push(format!("{name}: {e}"));
                continue;
            }
        }
        out.deleted += 1;
        out.bytes += md.len();
        gone.insert(canonical);
        if let Some((game_id, size)) = analysis {
            candidates.insert(game_id, size);
        }
        if let Some((game_id, size)) = track {
            track_candidates.insert(game_id, size);
        }
        matches.extend(key);
    }
    if let Some(dir) = tracks {
        for (game_id, size) in track_candidates {
            if library
                .iter()
                .any(|(path, id)| *id == game_id && !gone.contains(path))
            {
                continue;
            }
            if apply {
                match track_store::remove(dir, &game_id) {
                    Ok(true) => {}
                    Ok(false) => continue,
                    Err(e) => {
                        out.skipped.push(format!("track {game_id}: {e}"));
                        continue;
                    }
                }
            }
            out.tracks += 1;
            out.track_bytes += size;
        }
    }
    let Some(dir) = analyses else {
        return out;
    };
    // The unit definitions recorded for a match go by the same rule as its
    // analysis: when no replay of that match is left. A list no replay links to
    // any more goes with the last link. Nothing is counted for them, because a
    // list is small and may be shared with replays that stay.
    if apply {
        let orphaned: Vec<String> = matches
            .into_iter()
            .filter(|game_id| {
                !library
                    .iter()
                    .any(|(path, id)| id == game_id && !gone.contains(path))
            })
            .collect();
        if let Err(e) = def_sets::unlink(&def_sets::dir_beside(dir), &orphaned) {
            out.skipped.push(format!("unit definitions: {e}"));
        }
    }
    for (game_id, size) in candidates {
        if library
            .iter()
            .any(|(path, id)| *id == game_id && !gone.contains(path))
        {
            continue;
        }
        if apply {
            match analysis::store::delete(dir, &game_id) {
                Ok(true) => {}
                Ok(false) => continue,
                Err(e) => {
                    out.skipped.push(format!("analysis {game_id}: {e}"));
                    continue;
                }
            }
            // The match stats file was made from it.
            if let Err(e) = stats_store::remove(&stats_store::dir_beside(dir), &game_id) {
                out.skipped.push(format!("match stats {game_id}: {e}"));
            }
        }
        out.analyses += 1;
        out.analysis_bytes += size;
    }
    out
}

/// The content folders the app has published.
fn library_roots() -> Vec<PathBuf> {
    coilbox_proc::content_roots()
        .into_iter()
        .map(PathBuf::from)
        .collect()
}

/// Whether `path` is a replay inside one of the folders the Replays list reads
/// under `roots`: each root's own `demos` and `replays`, and the same folders in
/// each engine installed under it (see [`listed_demo_dirs`]). Compared by real
/// path, so a `..` or a link cannot step outside them.
pub fn is_listed_replay(path: &Path, roots: &[PathBuf]) -> bool {
    if !is_replay_path(path) {
        return false;
    }
    let Some(parent) = path.parent().and_then(|p| std::fs::canonicalize(p).ok()) else {
        return false;
    };
    roots
        .iter()
        .flat_map(|root| listed_demo_dirs(root))
        .flat_map(|base| DEMO_DIRS.iter().map(move |dir| base.join(dir)))
        .filter_map(|dir| std::fs::canonicalize(dir).ok())
        .any(|dir| dir == parent)
}

/// [`delete_replays`] for what a person asked to delete from the app.
///
/// A path outside the folders the list reads is refused, so these commands
/// cannot be pointed at a replay somewhere else on disk. With `only_unfinished`
/// a file that is no longer empty is left alone, so a recording that finished
/// between the preview and the delete is not lost.
///
/// An empty file is refused while `game_running`, because the engine writes
/// nothing until its game ends and a running game's file looks exactly like
/// one left by a crash. A game started outside coilbox cannot be seen from
/// here, which is why the page warns about it.
#[allow(clippy::too_many_arguments)]
pub fn delete_listed_replays(
    paths: &[PathBuf],
    apply: bool,
    analyses: Option<&Path>,
    tracks: Option<&Path>,
    library: &[(PathBuf, String)],
    roots: &[PathBuf],
    only_unfinished: bool,
    game_running: bool,
) -> DeleteSummary {
    let mut refused = Vec::new();
    let mut allowed = Vec::new();
    for path in paths {
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| path.to_string_lossy().into_owned());
        if is_replay_path(path) && !is_listed_replay(path, roots) {
            refused.push(format!("{name}: not in a folder the Replays list reads"));
            continue;
        }
        if coilbox_portable::refuse_read_only(path).is_err() {
            refused.push(format!("{name}: in a content folder set to read only"));
            continue;
        }
        let len = std::fs::metadata(path).map(|m| m.len()).ok();
        if only_unfinished && len.is_some_and(|len| len > 0) {
            refused.push(format!(
                "{name}: no longer empty, so the recording finished"
            ));
            continue;
        }
        if game_running && len == Some(0) {
            refused.push(format!(
                "{name}: a game is running, and this empty file may be its recording"
            ));
            continue;
        }
        allowed.push(path.clone());
    }
    let mut out = delete_replays(&allowed, apply, analyses, tracks, library);
    out.skipped.extend(refused);
    out
}

/// Every replay in the library, from the content folders the app has
/// published, as its canonical path and game id. Replays without a usable id,
/// and remixes, are left out. The listing reuses each folder's stored
/// summaries, so only new or changed files are decoded.
fn library_game_ids<R: Runtime>(app: &AppHandle<R>) -> Vec<(PathBuf, String)> {
    let mut out = Vec::new();
    for root in coilbox_proc::content_roots() {
        let root = PathBuf::from(root);
        let store = summary_store_path(app, &root);
        for replay in list_replays_stored(&root, store.as_deref()).0 {
            if let Some(id) = replay.game_id {
                let path = PathBuf::from(&replay.path);
                out.push((std::fs::canonicalize(&path).unwrap_or(path), id));
            }
        }
    }
    out
}

// ---- gathering -------------------------------------------------------------

/// Where a gather puts everything: the root's own `demos/`, which is where an
/// engine that is not in Portable Mode already writes.
const GATHER_DIR: &str = "demos";

/// How recently a replay may have been written and still be left alone.
///
/// The engine appends to a demo for the whole match and there is no portable way
/// to ask whether a file is still open, so recency stands in for it. A minute is
/// long enough that a game running right now is never touched and short enough
/// that nothing a player finished and came to tidy is held back.
const GATHER_GRACE_MS: u64 = 60_000;

/// What a gather moved, or would move.
#[derive(Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GatherSummary {
    /// Whether these were actually moved (`false` for a dry run).
    pub applied: bool,
    /// The file names moved into the root's `demos/`, or that would be.
    pub moved: Vec<String>,
    /// Total size of everything in `moved`.
    pub bytes: u64,
    /// One sentence per replay left where it was, saying why.
    pub skipped: Vec<String>,
}

/// Move each engine directory's replays into the root's `demos/`, so deleting an
/// old engine folder does not take a player's game history with it (issue #971).
///
/// A coilbox-installed Recoil release satisfies the engine's Portable Mode test,
/// so that engine writes `demos/` inside its own version folder. Nothing in
/// coilbox deletes an engine, so the folder is cleared in Finder by someone
/// making space, which is exactly when losing replays would be a surprise.
///
/// Three things are left where they are rather than moved, because moving a
/// player's files is only defensible when it cannot lose one:
///
/// - a replay written in the last [`GATHER_GRACE_MS`], which may be a match still
///   recording,
/// - one whose name is already taken in the destination, since two files of one
///   name are one game recorded once and renaming either is worse than leaving
///   both,
/// - one the filesystem refuses to move, reported with the error.
///
/// `apply` false counts without moving, so the caller can show what would go
/// before it goes. Mirrors `scenario_media_sweep`. `now_ms` is the wall clock the
/// grace window is measured against, passed in so a test can set it.
pub fn gather_replays(root: &Path, apply: bool, now_ms: u64) -> GatherSummary {
    let mut out = GatherSummary {
        applied: apply,
        ..Default::default()
    };
    let dest = root.join(GATHER_DIR);
    let mut taken: std::collections::HashSet<String> = std::fs::read_dir(&dest)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().to_lowercase())
        .collect();

    for (engine, _) in crate::scan::engine_dirs(root) {
        if engine == root {
            continue;
        }
        for entry in demo_files_in(&engine) {
            let name = entry.filename;
            if now_ms.saturating_sub(entry.modified_ms) < GATHER_GRACE_MS {
                out.skipped.push(format!(
                    "{name}: written just now, so it may still be recording"
                ));
                continue;
            }
            if !taken.insert(name.to_lowercase()) {
                out.skipped
                    .push(format!("{name}: a replay of that name is already in demos"));
                continue;
            }
            if !apply {
                out.moved.push(name);
                out.bytes += entry.size_bytes;
                continue;
            }
            if let Err(e) = std::fs::create_dir_all(&dest) {
                out.skipped.push(format!("{name}: {e}"));
                continue;
            }
            match std::fs::rename(&entry.path, dest.join(&name)) {
                Ok(()) => {
                    out.moved.push(name);
                    out.bytes += entry.size_bytes;
                }
                Err(e) => out.skipped.push(format!("{name}: {e}")),
            }
        }
    }
    out.moved.sort();
    out.skipped.sort();
    out
}

/// The demo files directly under one write dir's `demos`/`replays` folders.
fn demo_files_in(base: &Path) -> Vec<DemoFileEntry> {
    let mut out = Vec::new();
    for dir in DEMO_DIRS {
        let Ok(rd) = std::fs::read_dir(base.join(dir)) else {
            continue;
        };
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if !DEMO_EXTS
                .iter()
                .any(|ext| name.to_lowercase().ends_with(ext))
            {
                continue;
            }
            let md = e.metadata().ok();
            out.push(DemoFileEntry {
                filename: name,
                path: e.path(),
                size_bytes: md.as_ref().map(|m| m.len()).unwrap_or(0),
                modified_ms: md
                    .as_ref()
                    .and_then(|m| m.modified().ok())
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as u64)
                    .unwrap_or(0),
            });
        }
    }
    out
}

// ---- adding a replay file ---------------------------------------------------

/// A replay file from outside the library, read and ready to add to it.
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplayFileOffer {
    pub file_name: String,
    /// The folder it would be copied into, the root's `demos/`.
    pub dest_dir: String,
    pub map_name: String,
    pub game_type: String,
    /// The file name of the library's replay of the same match, when it has one.
    /// Nothing is copied then.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub in_library: Option<String>,
}

/// Read a replay file the player handed to coilbox and say where it would go
/// in the library, without copying it. Fails with the reason when the file is
/// not a replay coilbox can read, or when a different file of that name is
/// already in the root's `demos/`.
///
/// `library` is every replay in the library as its canonical path and game id
/// (see [`library_game_ids`]). A remix shares its original's game id, so a
/// remix is never matched against it.
pub fn plan_replay_add(
    source: &Path,
    root: &Path,
    library: &[(PathBuf, String)],
) -> Result<ReplayFileOffer, String> {
    let file_name = source
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    if !is_replay_path(source) {
        return Err(format!("{file_name} is not a .sdfz replay."));
    }
    let info = demo_info(None, source)
        .map_err(|e| format!("{file_name} is not a replay coilbox can read: {e}"))?;
    let dest_dir = root.join(GATHER_DIR);
    let in_library = if info.remixed {
        None
    } else {
        info.game_id.as_ref().and_then(|id| {
            library
                .iter()
                .find(|(_, held)| held == id)
                .and_then(|(path, _)| path.file_name())
                .map(|n| n.to_string_lossy().into_owned())
        })
    };
    if in_library.is_none() && dest_dir.join(&file_name).exists() {
        return Err(format!(
            "A different replay called {file_name} is already in {}.",
            dest_dir.display()
        ));
    }
    Ok(ReplayFileOffer {
        file_name,
        dest_dir: dest_dir.display().to_string(),
        map_name: info.map_name,
        game_type: info.game_type,
        in_library,
    })
}

/// Copy a replay file into the root's `demos/`, where the library lists it.
/// A file already there is never replaced, and a copy that fails part way is
/// removed. Answers the copy's path.
pub fn add_replay(source: &Path, root: &Path) -> Result<PathBuf, String> {
    let file_name = source
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    if !is_replay_path(source) {
        return Err(format!("{file_name} is not a .sdfz replay."));
    }
    let dest_dir = root.join(GATHER_DIR);
    std::fs::create_dir_all(&dest_dir)
        .map_err(|e| format!("Could not create {}: {e}", dest_dir.display()))?;
    let dest = dest_dir.join(&file_name);
    let mut from =
        std::fs::File::open(source).map_err(|e| format!("Could not read {file_name}: {e}"))?;
    let mut to = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&dest)
        .map_err(|e| match e.kind() {
            std::io::ErrorKind::AlreadyExists => format!(
                "{file_name} is already in {}. Nothing was copied.",
                dest_dir.display()
            ),
            _ => format!("Could not write {}: {e}", dest.display()),
        })?;
    if let Err(e) = std::io::copy(&mut from, &mut to).and_then(|_| to.sync_all()) {
        drop(to);
        let _ = std::fs::remove_file(&dest);
        return Err(format!("Could not copy {file_name}: {e}"));
    }
    Ok(dest)
}

// ---- decoding --------------------------------------------------------------

/// Decode one replay: native header + start-script + trailer, with `demotool`
/// as a fallback for a trailer the decoder refuses. `engine_dir` is only where
/// that fallback looks, so `None` (no engine installed) still answers with the
/// header and script and leaves a winner the trailer cannot give unknown.
///
/// This is the detail path, so it also reads where each team started from the
/// start of the demo stream. The list and the stats ingest do not.
pub fn demo_info(engine_dir: Option<&Path>, demo: &Path) -> Result<DemoInfo, String> {
    Ok(decode(engine_dir, demo, true)?.0)
}

/// Decode one replay for the stats store: the same info as [`demo_info`], plus
/// the match's end-of-match totals, or `None` for a match the engine measured
/// nothing for.
///
/// The samples themselves stay in this function. The store is one JSON file read
/// and written whole, and a match's series is thousands of numbers, so what
/// leaves here is a few dozen per match (#1132). A caller that wants the series
/// reads the replay itself, via [`read_trailer`].
pub fn demo_info_for_stats(
    engine_dir: &Path,
    demo: &Path,
) -> Result<(DemoInfo, Option<Vec<TeamTotals>>), String> {
    decode(Some(engine_dir), demo, false)
}

fn decode(
    engine_dir: Option<&Path>,
    demo: &Path,
    with_start_positions: bool,
) -> Result<(DemoInfo, Option<Vec<TeamTotals>>), String> {
    let raw = read_header_and_script(demo)?;
    let game = find_game(&parse_tdf(&raw.script));
    // A replay of a game nobody ended has no winners to read, and neither the
    // trailer nor demotool can tell that case apart from a game over with
    // nobody winning. So the header decides whether there is an answer, and
    // the trailer (or its fallback) only says what it is.
    let trailer = raw.game_over.then(|| read_trailer(demo).ok()).flatten();
    let winners = match &trailer {
        // The trailer decoder first: it costs a seek and a struct read, no
        // subprocess. `demotool` only for a trailer this decoder refuses, so a
        // replay from a future engine version still reports a winner if the
        // tool happens to ship beside the engine. That fallback carries no
        // player statistics, since parsing them out of its text output is a
        // second decoder for a case that has never been seen.
        Some(t) => Some(t.winning_ally_teams.clone()),
        None if raw.game_over => engine_dir.and_then(|dir| demotool_winners(dir, demo)),
        None => None,
    };
    // Measured or not is the decoder's own answer, not a second guess at it:
    // it withholds the player block for exactly the match that recorded no
    // samples (see [`DemoTrailer::players`]).
    let totals = trailer
        .as_ref()
        .filter(|t| t.players.is_some())
        .map(metrics::match_totals);
    let player_stats = trailer.and_then(|t| t.players);
    let mut info = build_demo_info(raw, &game, winners, player_stats);
    info.stale_remix = is_stale_remix(demo, &info);
    // A remix's stream is the recorded game's, so its picks are read as that
    // game's.
    let recorded = info.source_gametype.clone();
    let recorded = recorded.unwrap_or_else(|| info.game_type.clone());
    let picks_end = faction_picks::picks_end(&recorded);
    if with_start_positions || picks_end.is_some() {
        // A stream this decoder cannot read costs the positions and the picks
        // and nothing else, the way a refused trailer costs the statistics.
        if let Ok(opening) = stream::read_opening(demo, picks_end.unwrap_or(PREGAME_FRAME + 1)) {
            if with_start_positions {
                let teams: HashSet<i32> = game
                    .children
                    .iter()
                    .filter_map(|(name, _)| index_suffix(name, "team"))
                    .collect();
                info.start_positions = stream::start_positions(&opening, |t| teams.contains(&t));
            }
            let seats: BTreeMap<u8, i32> = info
                .players
                .iter()
                .filter(|p| !p.spectator)
                .filter_map(|p| Some((u8::try_from(p.player).ok()?, p.team?)))
                .collect();
            let mut picks = faction_picks::counted_picks(&recorded, &opening, &seats);
            for p in &mut info.players {
                p.pick = u8::try_from(p.player)
                    .ok()
                    .and_then(|number| picks.remove(&number));
            }
        }
    }
    Ok((info, totals))
}

/// Native-only decode (header + start-script, no demotool/winner) used for the
/// cheap list summary.
fn decode_native(demo: &Path) -> Result<DemoInfo, String> {
    let raw = read_header_and_script(demo)?;
    let game = find_game(&parse_tdf(&raw.script));
    let mut info = build_demo_info(raw, &game, None, None);
    info.stale_remix = is_stale_remix(demo, &info);
    Ok(info)
}

/// A remix whose first packet names another game than its header. The engine
/// plays such a file on the packet's game. Only a remix is looked at, so an
/// ordinary replay costs nothing extra.
fn is_stale_remix(demo: &Path, info: &DemoInfo) -> bool {
    info.remixed
        && retarget::packet_game_of(demo)
            .is_some_and(|packet| !packet.trim().eq_ignore_ascii_case(info.game_type.trim()))
}

// ---- rewrite ("remix" onto a different game build) -------------------------

/// Rewrite a **copy** of `src` so its embedded start-script `gametype` becomes
/// `new_gametype` (and, when given, the header engine `versionString` becomes
/// `new_engine_version`), returning the path of the new file.
///
/// The engine binds a replay to a game by the `gametype` name string, which it
/// reads from the first packet of the demo stream and not from the header. So
/// both are rewritten (see [`retarget`]), and the header's `scriptSize` and
/// `demoStreamSize` move with them. Every later packet and the trailer are
/// copied as they are. Optionally the header `versionString` changes too.
///
/// **The source is never modified or overwritten.** The destination is derived
/// here — callers cannot supply it — is guaranteed to be a different, not-yet-
/// existing path, and is written atomically (temp file + rename) so a failed
/// write cannot clobber anything.
pub fn rewrite_demo(
    src: &Path,
    new_gametype: &str,
    new_engine_version: Option<&str>,
) -> Result<PathBuf, String> {
    let (bytes, gzip) = read_all_maybe_gzip(src)?;
    if bytes.len() < MIN_HEADER || &bytes[..MAGIC.len()] != MAGIC {
        return Err("not a Spring demo file (bad magic)".into());
    }
    let header_size = i32_at(&bytes, OFF_HEADER_SIZE)?.max(0) as usize;
    let script_size = i32_at(&bytes, OFF_SCRIPT_SIZE)?.max(0) as usize;
    // Our header edits (scriptSize @304, versionString @24) must land inside the
    // copied header, not spill into the script.
    if header_size < MIN_HEADER {
        return Err("demo header is too small".into());
    }
    let script_end = header_size
        .checked_add(script_size)
        .filter(|&e| e <= bytes.len())
        .ok_or("demo header reports an invalid script size")?;

    let script = String::from_utf8_lossy(&bytes[header_size..script_end]).into_owned();
    let game_sec = find_game(&parse_tdf(&script));
    // Don't remix a remix: the marker chain (and the "back to original" link) only
    // make sense one level deep — point people at the original instead.
    if read_remix_marker(&game_sec).remixed {
        return Err("this replay is already a remix — remix the original instead".into());
    }
    // Record the gametype the replay was recorded on and the source filename, so the
    // remix can show what it came from and link back, then swap + stamp the marker.
    let source_gametype = game_sec.get("gametype").unwrap_or("").to_string();
    let origin = src
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_string();

    // Both places a replay names its game are rewritten, because the engine loads
    // the game from the first packet of the stream and not from the header
    // (issue #3861). The packet's script gets the new gametype and no marker.
    let mut out = retarget::retarget_with(&bytes, new_gametype, |swapped| {
        Ok(inject_remix_marker(&swapped, &source_gametype, &origin))
    })?;
    if let Some(ver) = new_engine_version {
        put_cstr_at(&mut out, OFF_VERSION_STRING, 256, ver);
    }

    let payload = if gzip {
        use std::io::Write;
        let mut enc = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        enc.write_all(&out).map_err(|e| format!("gzip demo: {e}"))?;
        enc.finish().map_err(|e| format!("gzip demo: {e}"))?
    } else {
        out
    };

    let dst = derive_remix_path(src, gzip)?;
    if same_path(src, &dst) {
        return Err("refusing to write over the source demo".into());
    }
    atomic_write(&dst, &payload)?;
    Ok(dst)
}

/// Inject (replacing any prior copy) a `[coilbox]` marker as the first child of
/// `[game]`, recording that this is a remix, the gametype it came from, and the
/// original replay's filename.
fn inject_remix_marker(script: &str, source_gametype: &str, origin_filename: &str) -> String {
    let script = strip_remix_marker(script);
    let block = format!(
        "[{REMIX_SECTION}]\n{{\nremix=1;\nsource={source_gametype};\norigin={origin_filename};\n}}\n"
    );
    match script.find('{') {
        // Right after `[game]`'s opening brace, so it sits alongside [modoptions] etc.
        Some(brace) => {
            let at = brace + 1;
            let mut out = String::with_capacity(script.len() + block.len() + 1);
            out.push_str(&script[..at]);
            out.push('\n');
            out.push_str(&block);
            out.push_str(&script[at..]);
            out
        }
        None => format!("{block}{script}"),
    }
}

/// Remove an existing `[coilbox]{...}` marker block, so re-remixing doesn't stack
/// duplicates. The block has no nested braces, so the first `}` closes it.
fn strip_remix_marker(script: &str) -> String {
    let lower = script.to_ascii_lowercase();
    let needle = format!("[{REMIX_SECTION}]");
    let Some(start) = lower.find(&needle) else {
        return script.to_string();
    };
    let after = &script[start..];
    let (Some(open), Some(close)) = (after.find('{'), after.find('}')) else {
        return script.to_string();
    };
    if close < open {
        return script.to_string();
    }
    let mut end = start + close + 1;
    if script[end..].starts_with('\n') {
        end += 1;
    }
    let mut out = String::with_capacity(script.len());
    out.push_str(&script[..start]);
    out.push_str(&script[end..]);
    out
}

/// A fresh sibling path for the rewritten demo that does not yet exist, keeping
/// the source's container extension (`.sdfz` gzip / `.sdf` raw).
fn derive_remix_path(src: &Path, gzip: bool) -> Result<PathBuf, String> {
    let dir = src.parent().unwrap_or_else(|| Path::new("."));
    let stem = src
        .file_name()
        .and_then(|n| n.to_str())
        .map(strip_demo_ext)
        .ok_or("source demo has no filename")?;
    let ext = if gzip { "sdfz" } else { "sdf" };
    for n in 1..1000 {
        let name = if n == 1 {
            format!("{stem}.remix.{ext}")
        } else {
            format!("{stem}.remix-{n}.{ext}")
        };
        let cand = dir.join(name);
        if !cand.exists() {
            return Ok(cand);
        }
    }
    Err("too many existing remix copies".into())
}

/// Strip a trailing `.sdfz`/`.sdf` (case-insensitive) from a filename.
fn strip_demo_ext(name: &str) -> String {
    let lower = name.to_ascii_lowercase();
    for ext in DEMO_EXTS {
        if lower.ends_with(ext) {
            return name[..name.len() - ext.len()].to_string();
        }
    }
    name.to_string()
}

/// `player_stats` is the trailer's block, indexed by player id, or `None` when
/// this match has none to show (see [`DemoTrailer::players`]).
fn build_demo_info(
    raw: RawDemo,
    game: &Section,
    winners: Option<Vec<u32>>,
    player_stats: Option<Vec<PlayerStats>>,
) -> DemoInfo {
    let teams = team_sections(game);
    let num_ally_teams = game
        .children
        .iter()
        .filter(|(name, _)| index_suffix(name, "allyteam").is_some())
        .count() as u32;

    // Ally teams: start boxes (normalized 0..1) + a representative team colour.
    let mut ally_teams: Vec<AllyTeamInfo> = Vec::new();
    for (name, sec) in &game.children {
        let Some(id) = index_suffix(name, "allyteam") else {
            continue;
        };
        let color = game.children.iter().find_map(|(tn, ts)| {
            let team = index_suffix(tn, "team")?;
            let a: i32 = ts.get("allyteam")?.parse().ok()?;
            (a == id).then(|| team_color(team, ts)).flatten()
        });
        ally_teams.push(AllyTeamInfo {
            id,
            start_box: parse_start_box(sec),
            color,
        });
    }
    ally_teams.sort_by_key(|a| a.id);

    let winners_known = winners.is_some();
    let winning = winners.unwrap_or_default();

    let mut players: Vec<PlayerInfo> = Vec::new();
    for (name, p) in &game.children {
        // The player id, not this seat's position in the roster: the trailer's
        // statistics are indexed by the `[playerN]` number, and a script is
        // under no obligation to declare its sections in order.
        let Some(id) = index_suffix(name, "player") else {
            continue;
        };
        let spectator = p.get("spectator") == Some("1");
        let SeatTeam {
            team,
            ally_team,
            side,
            rgb_color,
            ..
        } = seat_team(p, &teams);
        let won = if spectator {
            None
        } else if winners_known {
            ally_team.map(|a| winning.contains(&(a as u32)))
        } else {
            None
        };
        let stats = usize::try_from(id)
            .ok()
            .and_then(|n| player_stats.as_ref()?.get(n).copied());
        players.push(PlayerInfo {
            player: id,
            name: p.get("name").unwrap_or("").to_string(),
            team,
            ally_team,
            side,
            pick: None,
            rgb_color,
            spectator,
            won,
            skill: p.get("skill").map(str::to_string),
            skill_uncertainty: p
                .get("skilluncertainty")
                .and_then(|v| v.trim().parse::<f64>().ok())
                .filter(|v| v.is_finite()),
            country_code: p.get("countrycode").map(str::to_string),
            account_id: account_id(p.get("accountid").or_else(|| p.get("lobbyid"))),
            stats,
            apm: stats.and_then(|s| apm(s.num_commands, raw.game_time)),
        });
    }

    // `[aiN]` seats a bot on a team, exactly as `[playerN]` seats a person, so the
    // same team lookup resolves its ally team, side, colour and result. The keys
    // are the ones `tauri-plugin-coilbox-play`'s `script.rs` writes (`Name`,
    // `ShortName`, `Version`, `Team`, `Host`), lowercased by the TDF parser. The
    // bot's bonus is on its team: `Advantage` and `IncomeMultiplier`.
    let mut ais: Vec<AiInfo> = Vec::new();
    for (name, a) in &game.children {
        if index_suffix(name, "ai").is_none() {
            continue;
        }
        let SeatTeam {
            team,
            team_sec,
            ally_team,
            side,
            rgb_color,
        } = seat_team(a, &teams);
        ais.push(AiInfo {
            name: a.get("name").unwrap_or("").to_string(),
            short_name: a.get("shortname").unwrap_or("").to_string(),
            version: a
                .get("version")
                .filter(|v| !v.is_empty())
                .map(str::to_string),
            team,
            ally_team,
            host: a.get("host").and_then(|v| v.parse().ok()),
            side,
            rgb_color,
            advantage: team_sec
                .and_then(|t| t.get("advantage"))
                .and_then(|v| v.trim().parse().ok()),
            income_multiplier: team_sec
                .and_then(|t| t.get("incomemultiplier"))
                .and_then(|v| v.trim().parse().ok()),
            won: winners_known
                .then(|| ally_team.map(|a| winning.contains(&(a as u32))))
                .flatten(),
        });
    }
    ais.sort_by_key(|a| a.team);

    let marker = read_remix_marker(game);

    let mod_options = game
        .child("modoptions")
        .map(|s| s.keys.clone())
        .unwrap_or_default();
    let map_options = game
        .child("mapoptions")
        .map(|s| s.keys.clone())
        .unwrap_or_default();

    DemoInfo {
        engine_version: raw.engine_version,
        game_id: (!raw.game_id.is_empty()).then_some(raw.game_id),
        start_time_ms: raw.unix_time.saturating_mul(1000),
        duration_sec: raw.game_time,
        wallclock_sec: raw.wallclock,
        map_name: game.get("mapname").unwrap_or("").to_string(),
        game_type: game.get("gametype").unwrap_or("").to_string(),
        start_pos_type: game.get("startpostype").and_then(|v| v.parse().ok()),
        winning_ally_teams: winning,
        winners_known,
        num_ally_teams,
        ally_teams,
        players,
        ais,
        remixed: marker.remixed,
        stale_remix: false,
        source_gametype: marker.source,
        origin_filename: marker.origin,
        mod_options,
        map_options,
        match_setup: match_setup::match_setup(game),
        start_positions: Vec::new(),
    }
}

/// teamN -> its `[teamN]` section, by index, so a seat can resolve its side,
/// ally team and colour.
pub(crate) fn team_sections(game: &Section) -> HashMap<i32, &Section> {
    game.children
        .iter()
        .filter_map(|(name, sec)| Some((index_suffix(name, "team")?, sec)))
        .collect()
}

/// What a seat's team gives it. A seat is a `[playerN]` or `[aiN]` section.
pub(crate) struct SeatTeam<'a> {
    pub team: Option<i32>,
    /// The seat's `[teamN]` section, absent when the script has none.
    pub team_sec: Option<&'a Section>,
    pub ally_team: Option<i32>,
    /// The faction name the script gives, unrenamed. Absent when empty.
    pub side: Option<String>,
    pub rgb_color: Option<[f32; 3]>,
}

/// Resolve a seat's team, ally team, faction and colour. The colour is the
/// team's `rgbcolor`, or the engine's default for the team's number.
pub(crate) fn seat_team<'a>(seat: &Section, teams: &HashMap<i32, &'a Section>) -> SeatTeam<'a> {
    let team = seat.get("team").and_then(|v| v.parse::<i32>().ok());
    let team_sec = team.and_then(|t| teams.get(&t).copied());
    SeatTeam {
        team,
        team_sec,
        ally_team: team_sec.and_then(|t| t.get("allyteam").and_then(|v| v.parse().ok())),
        side: team_sec
            .and_then(|t| t.get("side"))
            .filter(|s| !s.is_empty())
            .map(str::to_string),
        rgb_color: team.zip(team_sec).and_then(|(t, s)| team_color(t, s)),
    }
}

/// A seat's lobby account number, read as the hub reads it: digits only, and
/// above 0, because a lobby writes `0` for a seat with no account.
fn account_id(value: Option<&str>) -> Option<u32> {
    let digits = value?.trim();
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    digits.parse::<u32>().ok().filter(|id| *id > 0)
}

/// Actions per minute: orders given over the match's minutes.
///
/// The duration is the header's in-game time, which is the time the counters
/// accrued over, rather than the wall clock the players sat there for.
///
/// `None` for a match with no measured duration, because the division has no
/// answer there rather than a very large one.
fn apm(num_commands: i32, duration_sec: u32) -> Option<f32> {
    (duration_sec > 0).then_some(num_commands as f32 * 60.0 / duration_sec as f32)
}

/// Parse an ally team's `startrect*` keys into a normalized box, or `None` when
/// absent or degenerate (zero-area, e.g. fixed-position games).
fn parse_start_box(sec: &Section) -> Option<StartBox> {
    let g = |k: &str| sec.get(k).and_then(|v| v.parse::<f32>().ok());
    let (left, top, right, bottom) = (
        g("startrectleft")?,
        g("startrecttop")?,
        g("startrectright")?,
        g("startrectbottom")?,
    );
    (right > left && bottom > top).then_some(StartBox {
        left,
        top,
        right,
        bottom,
    })
}

/// The engine's colours for a team with no `rgbcolor`, by the team's number in
/// the script modulo ten (`TeamBase::teamDefaultColor` in Recoil).
const ENGINE_TEAM_COLORS: [[u8; 3]; 10] = [
    [90, 90, 255],
    [200, 0, 0],
    [255, 255, 255],
    [38, 155, 32],
    [7, 31, 125],
    [150, 10, 180],
    [255, 255, 0],
    [50, 50, 50],
    [152, 200, 220],
    [171, 171, 131],
];

/// A team's colour as the engine starts it: its `rgbcolor`, or else the
/// engine's default for its number. Zero-K writes no `rgbcolor` at all.
fn team_color(team: i32, sec: &Section) -> Option<[f32; 3]> {
    sec.get("rgbcolor").and_then(parse_rgb).or_else(|| {
        let [r, g, b] = ENGINE_TEAM_COLORS[usize::try_from(team).ok()? % ENGINE_TEAM_COLORS.len()];
        Some([r as f32 / 255.0, g as f32 / 255.0, b as f32 / 255.0])
    })
}

/// Parse an `rgbcolor` value (`"0.56 0.54 0.91"`) into normalized RGB.
fn parse_rgb(s: &str) -> Option<[f32; 3]> {
    let mut it = s.split_whitespace().filter_map(|t| t.parse::<f32>().ok());
    Some([it.next()?, it.next()?, it.next()?])
}

// ---- demotool (winners only) -----------------------------------------------

/// Resolve the `demotool` binary that ships in the engine folder (sibling of the
/// `spring`/`libunitsync` files). `DEMOTOOL_BIN` overrides for dev.
fn resolve_demotool(engine_dir: &Path) -> Option<PathBuf> {
    if let Ok(p) = std::env::var("DEMOTOOL_BIN") {
        if !p.is_empty() {
            return Some(PathBuf::from(p));
        }
    }
    let candidate = engine_dir.join(format!("demotool{}", std::env::consts::EXE_SUFFIX));
    candidate.exists().then_some(candidate)
}

/// Parse a start-script `skill` value (e.g. `[25.0]`, `(30.5)`, `[µ=25.0, σ=8.3]`)
/// to its leading number. The various lobby encodings all lead with the rating, so
/// the first numeric run is taken.
fn parse_skill(s: &str) -> Option<f32> {
    let mut num = String::new();
    let mut started = false;
    for c in s.chars() {
        if c.is_ascii_digit() || c == '.' || (c == '-' && num.is_empty()) {
            num.push(c);
            started = true;
        } else if started {
            break;
        }
    }
    num.parse().ok()
}

/// Min/avg/max of the non-spectator players' parsed skill, or all-`None` when none
/// has a parseable skill.
fn skill_stats(players: &[PlayerInfo]) -> (Option<f32>, Option<f32>, Option<f32>) {
    let skills: Vec<f32> = players
        .iter()
        .filter(|p| !p.spectator)
        .filter_map(|p| p.skill.as_deref().and_then(parse_skill))
        .collect();
    if skills.is_empty() {
        return (None, None, None);
    }
    let min = skills.iter().copied().fold(f32::INFINITY, f32::min);
    let max = skills.iter().copied().fold(f32::NEG_INFINITY, f32::max);
    let avg = skills.iter().sum::<f32>() / skills.len() as f32;
    (Some(min), Some(avg), Some(max))
}

/// Extract a demo's chat log from the native stream walk. It needs no engine
/// folder. Player numbers resolve to names through the start script first, then
/// through the name packets in the stream.
pub fn demo_chat(demo: &Path) -> Result<DemoChat, String> {
    let raw = read_header_and_script(demo)?;
    let game = find_game(&parse_tdf(&raw.script));
    let stream = stream::read_stream(demo)?;
    Ok(chat_from_stream(
        &stream,
        player_names(&game),
        player_seats(&game),
    ))
}

/// The chat and system lines of a walked stream, and the typed events that
/// belong on a timeline, with every other event dropped. A match is tens of
/// thousands of events and only these are wanted.
///
/// A late joiner's name applies from the frame they joined. A player number can
/// be reused, so the map is changed as the walk goes and a line or an event
/// takes the name its player held when it happened. `seats` is the engine team
/// each playing player controls, which names who lost an army when a team died.
fn chat_from_stream(
    stream: &DemoStream,
    mut names: HashMap<u32, String>,
    mut seats: HashMap<u32, u8>,
) -> DemoChat {
    for e in &stream.events {
        if let StreamEventKind::PlayerName { player, name } = &e.kind {
            names
                .entry(u32::from(*player))
                .or_insert_with(|| name.clone());
        }
    }
    let mut messages = Vec::new();
    let mut events = Vec::new();
    let mut dead_teams = Vec::new();
    let mut awards = Vec::new();
    // The team each player draws for, as it changes. A player missing from it
    // is spectating, which decides whose drawings their erase can take off.
    let mut drawer = seats.clone();
    let mut drawings = Vec::new();
    for e in &stream.events {
        match &e.kind {
            StreamEventKind::Team { player, action } => match *action {
                TeamAction::Resign => {
                    drawer.remove(&u32::from(*player));
                }
                TeamAction::JoinTeam { team } => {
                    drawer.insert(u32::from(*player), team);
                }
                // Everyone on a dead team starts spectating, as `CTeam::Died` has it.
                TeamAction::TeamDied { team } => drawer.retain(|_, t| *t != team),
                _ => {}
            },
            StreamEventKind::NewPlayer {
                player,
                spectator,
                team,
                ..
            } => {
                if *spectator {
                    drawer.remove(&u32::from(*player));
                } else {
                    drawer.insert(u32::from(*player), *team);
                }
            }
            StreamEventKind::MapDraw { player, drawing } => {
                let team = drawer.get(&u32::from(*player)).copied();
                let shape = match drawing {
                    MapDrawing::Point { x, z, label, .. } => DrawnShape::Point {
                        x: *x,
                        z: *z,
                        label: label.clone(),
                    },
                    MapDrawing::Line { x1, z1, x2, z2, .. } => DrawnShape::Line {
                        x1: *x1,
                        z1: *z1,
                        x2: *x2,
                        z2: *z2,
                    },
                    MapDrawing::Erase { x, z } => {
                        erase_near(&mut drawings, *x, *z, team.is_none(), e.frame);
                        continue;
                    }
                };
                drawings.push(ReplayDrawing {
                    frame: e.frame,
                    player: *player,
                    player_name: names.get(&u32::from(*player)).cloned(),
                    team,
                    until: None,
                    shape,
                });
                continue;
            }
            _ => {}
        }
        let (player, dest, text, system) = match &e.kind {
            StreamEventKind::NewPlayer {
                player,
                spectator,
                team,
                name,
            } => {
                names.insert(u32::from(*player), name.clone());
                if *spectator {
                    seats.remove(&u32::from(*player));
                } else {
                    seats.insert(u32::from(*player), *team);
                }
                events.push(timeline_event(
                    e,
                    *player,
                    &names,
                    TimelineEventKind::Joined {
                        spectator: *spectator,
                        team: *team,
                    },
                ));
                continue;
            }
            StreamEventKind::Pause { player, paused } => {
                events.push(timeline_event(
                    e,
                    *player,
                    &names,
                    TimelineEventKind::Paused { paused: *paused },
                ));
                continue;
            }
            StreamEventKind::PlayerLeft { player, reason } => {
                events.push(timeline_event(
                    e,
                    *player,
                    &names,
                    TimelineEventKind::PlayerLeft { reason: *reason },
                ));
                continue;
            }
            StreamEventKind::Team { player, action } => {
                let kind = match *action {
                    TeamAction::Resign => TimelineEventKind::Resigned,
                    // Every player reports a death, so one report per team.
                    TeamAction::TeamDied { team } => {
                        if dead_teams.contains(&team) {
                            continue;
                        }
                        dead_teams.push(team);
                        let mut owners: Vec<u32> = seats
                            .iter()
                            .filter(|(_, t)| **t == team)
                            .map(|(p, _)| *p)
                            .collect();
                        owners.sort_unstable();
                        TimelineEventKind::TeamDied {
                            team,
                            players: owners
                                .iter()
                                .filter_map(|p| names.get(p).cloned())
                                .collect(),
                        }
                    }
                    TeamAction::GiveAway { to_team, from_team } => {
                        TimelineEventKind::GiveAway { to_team, from_team }
                    }
                    TeamAction::Other {
                        action,
                        param1,
                        param2,
                    } => TimelineEventKind::Other {
                        action,
                        param1,
                        param2,
                    },
                    // How a match starts, not something that happened in it.
                    TeamAction::JoinTeam { .. } => continue,
                };
                events.push(timeline_event(e, *player, &names, kind));
                continue;
            }
            // The copies agree, so the first is the one kept.
            StreamEventKind::MatchAwards { awards: sent } => {
                if awards.is_empty() {
                    awards.clone_from(sent);
                }
                continue;
            }
            StreamEventKind::Chat { from, dest, text } => (*from, Some(*dest), text, false),
            StreamEventKind::SystemMessage { player, text } => (*player, None, text, true),
            _ => continue,
        };
        messages.push(ChatLine {
            frame: e.frame,
            time: e.time,
            player,
            player_name: names.get(&u32::from(player)).cloned(),
            dest,
            text: text.clone(),
            system,
        });
    }
    DemoChat {
        messages,
        incomplete: stream.stopped.is_some(),
        events,
        awards,
        drawings,
    }
}

/// How near an erase takes a drawing off, in elmos, from the engine's
/// `CInMapDrawModel::EraseNear`.
const ERASE_RADIUS: i64 = 100;

/// Takes off the drawings an erase at (`x`, `z`) reaches, as the engine's
/// `CInMapDrawModel::EraseNear` does: every point, and every line by its first
/// end, less than [`ERASE_RADIUS`] away, drawn by a spectator exactly when the
/// eraser is one.
fn erase_near(drawings: &mut [ReplayDrawing], x: u32, z: u32, spectator: bool, frame: i32) {
    for d in drawings.iter_mut() {
        if d.until.is_some() || d.team.is_none() != spectator {
            continue;
        }
        let (dx, dz) = match d.shape {
            DrawnShape::Point { x: px, z: pz, .. } => (px, pz),
            DrawnShape::Line { x1, z1, .. } => (x1, z1),
        };
        let (dx, dz) = (i64::from(dx) - i64::from(x), i64::from(dz) - i64::from(z));
        if dx * dx + dz * dz < ERASE_RADIUS * ERASE_RADIUS {
            d.until = Some(frame);
        }
    }
}

/// One timeline event, named from the map as it stands at this point of the walk.
fn timeline_event(
    e: &StreamEvent,
    player: u8,
    names: &HashMap<u32, String>,
    kind: TimelineEventKind,
) -> TimelineEvent {
    TimelineEvent {
        frame: e.frame,
        time: e.time,
        player,
        player_name: names.get(&u32::from(player)).cloned(),
        kind,
    }
}

/// Map player number -> name from the start-script's `[playerN]` sections.
fn player_names(game: &Section) -> HashMap<u32, String> {
    let mut out = HashMap::new();
    for (name, sec) in &game.children {
        if let Some(num) = name
            .strip_prefix("player")
            .and_then(|n| n.parse::<u32>().ok())
        {
            if let Some(pname) = sec.get("name") {
                out.insert(num, pname.to_string());
            }
        }
    }
    out
}

/// Map player number -> the engine team they control, from the start-script's
/// `[playerN]` sections. Spectators control none.
fn player_seats(game: &Section) -> HashMap<u32, u8> {
    let mut out = HashMap::new();
    for (name, sec) in &game.children {
        let Some(num) = name
            .strip_prefix("player")
            .and_then(|n| n.parse::<u32>().ok())
        else {
            continue;
        };
        if sec.get("spectator") == Some("1") {
            continue;
        }
        if let Some(team) = sec.get("team").and_then(|t| t.parse::<u8>().ok()) {
            out.insert(num, team);
        }
    }
    out
}

/// Run `demotool --teamstats <demo>` and parse its trailing `Winning Allyteams:`
/// line. Only reached from [`read_winners`], once the native trailer decode has
/// already refused the file. Returns `None` when demotool is absent or fails
/// too, so the file genuinely has no answer rather than an error.
fn demotool_winners(engine_dir: &Path, demo: &Path) -> Option<Vec<u32>> {
    let bin = resolve_demotool(engine_dir)?;
    let out = run_demotool(&bin, demo, "--teamstats", DEMOTOOL_TIMEOUT).ok()?;
    parse_winners(&out)
}

/// Spawn demotool with `flag` and a bounded timeout (kills the child on overrun),
/// modeled on `engine::read_version`. Returns captured stdout.
///
/// The pipe is drained on its own thread while we wait. `--teamstats` on a long
/// game prints more than the OS pipe buffer (64 KB on macOS), and demotool blocks
/// on the write until someone reads it, so waiting for the exit first and reading
/// afterwards would never let the child finish.
fn run_demotool(bin: &Path, demo: &Path, flag: &str, timeout: Duration) -> Result<String, String> {
    let mut cmd = coilbox_proc::host_command(bin);
    cmd.arg(flag)
        .arg(demo)
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("failed to run demotool: {e}"))?;
    let stdout = child.stdout.take();
    let reader = std::thread::spawn(move || {
        let mut out = String::new();
        if let Some(mut s) = stdout {
            let _ = s.read_to_string(&mut out);
        }
        out
    });
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if start.elapsed() > timeout {
                    // Killing the child closes the pipe, so the reader thread ends
                    // by itself. Its partial output is no use here, so leave it
                    // rather than joining.
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("demotool timed out".into());
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(e) => return Err(format!("error waiting for demotool: {e}")),
        }
    }
    reader
        .join()
        .map_err(|_| "demotool output could not be read".to_string())
}

/// Extract the winning ally-team numbers from demotool's `Winning Allyteams: N N`
/// line. An empty list still returns `Some(vec![])`, because a game over with
/// nobody winning is a real outcome. Callers must already have established that
/// the game ended, see [`RawDemo::game_over`].
fn parse_winners(out: &str) -> Option<Vec<u32>> {
    let idx = out.find("Winning Allyteams:")?;
    let rest = &out[idx + "Winning Allyteams:".len()..];
    let line = rest.lines().next().unwrap_or(rest);
    Some(
        line.split_whitespace()
            .filter_map(|t| t.parse().ok())
            .collect(),
    )
}

/// `content_list_replays`, list demo files under `<root>/demos` and
/// `<root>/replays`, and in the same folders of every engine installed under the
/// root (fast fs metadata, no decoding). `root` is a `ContentRoot.path`.
#[tauri::command]
pub(crate) async fn content_list_replays<R: Runtime>(app: AppHandle<R>, root: String) -> CliResult {
    let p = PathBuf::from(&root);
    let store = summary_store_path(&app, &p);
    match tauri::async_runtime::spawn_blocking(move || list_replays_stored(&p, store.as_deref()).0)
        .await
    {
        Ok(replays) => CliResult::ok(json!({ "replays": replays })),
        Err(e) => CliResult::err(format!("list replays task failed: {e}")),
    }
}

/// Where a root's replay summaries are kept: one file per root under the app
/// cache dir. `None` when the cache dir cannot be resolved, and every listing
/// then decodes every file.
fn summary_store_path<R: Runtime>(app: &AppHandle<R>, root: &Path) -> Option<PathBuf> {
    let dir = coilbox_portable::cache_dir(app).ok()?;
    let id = crate::hash_id(&[&root.to_string_lossy()]);
    Some(dir.join("replay-summaries").join(format!("{id}.json")))
}

/// `content_demo_info`, decode one replay: native header + start-script (map,
/// game, players, sides, ally-teams) plus the trailer's winner, with `demotool`
/// as a fallback for a trailer format the decoder refuses. `enginePath` is an
/// `Engine.path` (where `demotool` lives), and is omitted when no engine is
/// installed. `replayPath` is an absolute demo path.
#[tauri::command]
pub(crate) async fn content_demo_info(
    engine_path: Option<String>,
    replay_path: String,
) -> CliResult {
    let engine = engine_path.filter(|p| !p.is_empty()).map(PathBuf::from);
    let demo_path = PathBuf::from(&replay_path);
    match tauri::async_runtime::spawn_blocking(move || demo_info(engine.as_deref(), &demo_path))
        .await
    {
        Ok(Ok(info)) => CliResult::ok(json!({ "info": info })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("demo info task failed: {e}")),
    }
}

/// `content_replay_trailer`: decode the records after a replay's demo stream,
/// which are the winning ally-teams and every team's statistics samples. No
/// engine folder and no `demotool`, so it answers for a replay whose game is not
/// installed. `replayPath` is an absolute demo path from `content_list_replays`.
/// Read on demand (it reads the whole file), not during listing.
#[tauri::command]
pub(crate) async fn content_replay_trailer(replay_path: String) -> CliResult {
    let demo_path = PathBuf::from(&replay_path);
    match tauri::async_runtime::spawn_blocking(move || read_trailer(&demo_path)).await {
        Ok(Ok(trailer)) => CliResult::ok(json!({ "trailer": trailer })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("replay trailer task failed: {e}")),
    }
}

/// `content_demo_chat`, extract a replay's chat log (its `NETMSG_CHAT` and
/// `NETMSG_SYSTEMMSG` lines) from the native stream walk. No engine folder is
/// needed. Each line carries its frame, so the page can show match time.
/// `replayPath` is an absolute demo path. Read on demand (it walks the whole
/// demo stream), not during listing.
#[tauri::command]
pub(crate) async fn content_demo_chat(replay_path: String) -> CliResult {
    let demo_path = PathBuf::from(&replay_path);
    match tauri::async_runtime::spawn_blocking(move || demo_chat(&demo_path)).await {
        Ok(Ok(chat)) => CliResult::ok(json!(chat)),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("demo chat task failed: {e}")),
    }
}

/// `content_demo_build_orders`, every order to build something in a replay
/// (#1145), with the unit definition ids as the engine recorded them. Turning an
/// id into a unit is the caller's job, through unitsync and the game the replay
/// names. `replayPath` is an absolute demo path. Read on demand (it walks the
/// whole demo stream), not during listing.
#[tauri::command]
pub(crate) async fn content_demo_build_orders(replay_path: String) -> CliResult {
    let demo_path = PathBuf::from(&replay_path);
    match tauri::async_runtime::spawn_blocking(move || build_orders::demo_build_orders(&demo_path))
        .await
    {
        Ok(Ok(orders)) => CliResult::ok(json!(orders)),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("demo build orders task failed: {e}")),
    }
}

/// `content_demo_order_points`, every order in a replay that points at a place
/// on the map, packed into parallel columns (#1152). See [`DemoOrderPoints`]
/// for the layout, and `orders.rs` for which commands have a position. `replayPath`
/// is an absolute demo path. Read on demand (it walks the whole demo stream),
/// not during listing.
#[tauri::command]
pub(crate) async fn content_demo_order_points(replay_path: String) -> CliResult {
    let demo_path = PathBuf::from(&replay_path);
    match tauri::async_runtime::spawn_blocking(move || orders::demo_order_points(&demo_path)).await
    {
        Ok(Ok(points)) => CliResult::ok(json!(points)),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("demo order points task failed: {e}")),
    }
}

/// `content_replay_map_grids`, each replay in `paths` reduced to counts on its
/// map's grid, for a picture of many replays of one map (#1161). `worldWidth`
/// and `worldHeight` are the map's size in elmos, which a replay does not hold.
/// See [`map_grids`] for the layers and for the kept files.
///
/// A path must be a replay in a folder the Replays list reads, as the delete
/// commands require, and one that is not is answered in `failed` beside any
/// that would not read. Replays are reduced one at a time. A caller that wants
/// to show progress asks for one path a call.
#[tauri::command]
pub(crate) async fn content_replay_map_grids<R: Runtime>(
    app: AppHandle<R>,
    paths: Vec<String>,
    world_width: u32,
    world_height: u32,
) -> CliResult {
    let Some(grid) = map_grids::Grid::for_world(world_width, world_height) else {
        return CliResult::err("the map has no size".to_string());
    };
    let cache = coilbox_portable::cache_dir(&app)
        .ok()
        .map(|dir| dir.join(map_grids::CACHE_DIR));
    let analyses = analysis::store::app_store_dir(&app).ok();
    match tauri::async_runtime::spawn_blocking(move || {
        let roots = library_roots();
        if let Some(cache) = &cache {
            sweep_map_grids_once(cache, &roots);
        }
        let paths: Vec<PathBuf> = paths.iter().map(PathBuf::from).collect();
        map_grids::listed_replay_grids(&paths, &grid, cache.as_deref(), analyses.as_deref(), &roots)
    })
    .await
    {
        Ok((replays, failed)) => {
            CliResult::ok(json!({ "grid": grid, "replays": replays, "failed": failed }))
        }
        Err(e) => CliResult::err(format!("replay map grids task failed: {e}")),
    }
}

/// Drop the kept grids of replays that have left the library, once for each
/// run of the app. It needs a listing of every replay folder, which is too
/// much to do on every call and enough to do once.
fn sweep_map_grids_once(cache: &Path, roots: &[PathBuf]) {
    static SWEPT: std::sync::Once = std::sync::Once::new();
    SWEPT.call_once(|| {
        let live = roots
            .iter()
            .flat_map(|root| demo_file_entries(root))
            .map(|entry| entry.path);
        map_grids::sweep(cache, live);
    });
}

/// `content_demo_command_rates`, how many orders each team gave in each period
/// of a replay, by who sent them (#1149). The period is the replay's own team
/// statistics period. `replayPath` is an absolute demo path. Read on demand (it
/// walks the whole demo stream), not during listing.
#[tauri::command]
pub(crate) async fn content_demo_command_rates(replay_path: String) -> CliResult {
    let demo_path = PathBuf::from(&replay_path);
    match tauri::async_runtime::spawn_blocking(move || orders::demo_command_rates(&demo_path)).await
    {
        Ok(Ok(rates)) => CliResult::ok(json!(rates)),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("demo command rates task failed: {e}")),
    }
}

/// `content_rewrite_demo`, write a "remixed" **copy** of a replay whose
/// embedded `gametype` is `targetGametype` (and, when `engineVersion` is given,
/// whose header engine version is restamped), so the engine loads a different
/// local game build when the copy is watched. Returns the new sibling path, the
/// source is never modified (see [`rewrite_demo`]). `replayPath` is an
/// absolute demo path from `content_list_replays`.
#[tauri::command]
pub(crate) async fn content_rewrite_demo(
    replay_path: String,
    target_gametype: String,
    engine_version: Option<String>,
) -> CliResult {
    let src = PathBuf::from(&replay_path);
    // The remix is written beside the source replay.
    if let Err(e) = coilbox_portable::refuse_read_only(&src) {
        return CliResult::err(e);
    }
    match tauri::async_runtime::spawn_blocking(move || {
        rewrite_demo(&src, &target_gametype, engine_version.as_deref())
    })
    .await
    {
        Ok(Ok(path)) => CliResult::ok(json!({ "path": path.to_string_lossy() })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("rewrite demo task failed: {e}")),
    }
}

/// `content_delete_replay`, delete one replay file. `path` must be a `.sdfz`/`.sdf`
/// path from `content_list_replays` (guarded against deleting anything else).
/// The replay's stored analysis and track go with it, and `analysisDeleted` and
/// `trackDeleted` say whether there was one.
#[tauri::command]
pub(crate) async fn content_delete_replay<R: Runtime>(
    app: AppHandle<R>,
    path: String,
    only_unfinished: Option<bool>,
) -> CliResult {
    let p = PathBuf::from(&path);
    if !is_replay_path(&p) {
        return CliResult::err("not a replay file".to_string());
    }
    let analyses = analysis::store::app_store_dir(&app).ok();
    let tracks = track_store::app_store_dir(&app).ok();
    let library = match tauri::async_runtime::spawn_blocking({
        let app = app.clone();
        move || library_game_ids(&app)
    })
    .await
    {
        Ok(library) => library,
        Err(e) => return CliResult::err(format!("delete replay task failed: {e}")),
    };
    let summary = delete_listed_replays(
        &[p],
        true,
        analyses.as_deref(),
        tracks.as_deref(),
        &library,
        &library_roots(),
        only_unfinished.unwrap_or(false),
        coilbox_proc::game_running(),
    );
    if summary.deleted == 0 {
        let reason = summary.skipped.first().cloned().unwrap_or_default();
        return CliResult::err(format!("delete failed: {reason}"));
    }
    CliResult::ok(json!({
        "ok": true,
        "analysisDeleted": summary.analyses > 0,
        "trackDeleted": summary.tracks > 0,
    }))
}

/// `content_delete_replays`: delete a batch of replays, for the storage screen's
/// bulk cleanup (issue #386). Each path is guarded the same way
/// `content_delete_replay` guards its one, and a path that fails is skipped with a
/// reason rather than aborting the batch. `apply=false` sizes the batch without
/// deleting. The summary counts the stored analyses and tracks that go with the replays.
/// See [`delete_replays`].
#[tauri::command]
pub(crate) async fn content_delete_replays<R: Runtime>(
    app: AppHandle<R>,
    paths: Vec<String>,
    apply: bool,
    only_unfinished: Option<bool>,
) -> CliResult {
    let paths: Vec<PathBuf> = paths.iter().map(PathBuf::from).collect();
    let analyses = analysis::store::app_store_dir(&app).ok();
    let tracks = track_store::app_store_dir(&app).ok();
    match tauri::async_runtime::spawn_blocking(move || {
        let library = library_game_ids(&app);
        delete_listed_replays(
            &paths,
            apply,
            analyses.as_deref(),
            tracks.as_deref(),
            &library,
            &library_roots(),
            only_unfinished.unwrap_or(false),
            coilbox_proc::game_running(),
        )
    })
    .await
    {
        Ok(summary) => CliResult::ok(json!({ "summary": summary })),
        Err(e) => CliResult::err(format!("delete replays task failed: {e}")),
    }
}

/// `content_gather_replays`: move the replays sitting inside each installed
/// engine's own folder into the root's `demos/`, so deleting an old engine
/// folder does not take them (issue #971). `apply` false previews without moving
/// anything. `root` is a `ContentRoot.path`. See [`gather_replays`].
#[tauri::command]
pub(crate) async fn content_gather_replays(root: String, apply: bool) -> CliResult {
    let p = PathBuf::from(&root);
    // Replays move out of the engine folders under this root into its `demos/`.
    if let Err(e) = coilbox_portable::refuse_read_only(&p) {
        return CliResult::err(e);
    }
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    match tauri::async_runtime::spawn_blocking(move || gather_replays(&p, apply, now_ms)).await {
        Ok(summary) => CliResult::ok(json!({ "summary": summary })),
        Err(e) => CliResult::err(format!("gather replays task failed: {e}")),
    }
}

/// `content_inspect_replay_file`: read a replay file dropped on the window and
/// say where it would go in `root`'s library, and whether the library already
/// has that match. Copies nothing. See [`plan_replay_add`].
#[tauri::command]
pub(crate) async fn content_inspect_replay_file<R: Runtime>(
    app: AppHandle<R>,
    path: String,
    root: String,
) -> CliResult {
    match tauri::async_runtime::spawn_blocking(move || {
        let library = library_game_ids(&app);
        plan_replay_add(Path::new(&path), Path::new(&root), &library)
    })
    .await
    {
        Ok(Ok(offer)) => CliResult::ok(json!({ "offer": offer })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("inspect replay task failed: {e}")),
    }
}

/// `content_add_replay_file`: copy a replay file into `root`'s `demos/`. See
/// [`add_replay`].
#[tauri::command]
pub(crate) async fn content_add_replay_file(path: String, root: String) -> CliResult {
    let root = PathBuf::from(&root);
    if let Err(e) = coilbox_portable::refuse_read_only(&root) {
        return CliResult::err(e);
    }
    match tauri::async_runtime::spawn_blocking(move || add_replay(Path::new(&path), &root)).await {
        Ok(Ok(dest)) => CliResult::ok(json!({ "path": dest.display().to_string() })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("add replay task failed: {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::TeamStatSample;
    use coilbox_replay::demofile::fixture::{put_i32, DemoFixture, SCRIPT};
    use coilbox_replay::demofile::{
        decode_team_stats, decode_trailer, read_team_stat_sample, recorded_game, replace_gametype,
        RemixMarker, OFF_DEMO_STREAM_SIZE, OFF_NUM_PLAYERS, OFF_NUM_TEAMS, OFF_PLAYER_STAT_SIZE,
        OFF_TEAM_STAT_SIZE, OFF_WINNING_ALLY_TEAMS_SIZE,
    };

    /// A 1v2 skirmish, in the shape and key order a real recording uses.
    ///
    /// Taken from `~/.spring/demos/2026-07-20_01-20-41-873_All That Glitters
    /// v2.2.3_2025.06.21.sdfz`, which the engine wrote with the `[ai0]` block
    /// entirely lowercase, keys in the order `team, host, version, name,
    /// shortname`, and its sections in no particular order. A second bot is added
    /// here on a team declared before the one it sits on, and with no `version`
    /// key at all, since neither is guaranteed.
    const AI_SCRIPT: &str = "[game]\n{\n\
        mapname=All That Glitters v2.2.3;\n\
        gametype=SplinterFaction 0.1.77;\n\
        [allyteam1]\n{\nnumallies=0;\n}\n\
        [team2]\n{\nallyteam=1;\nteamleader=0;\nrgbcolor=0.9 0.1 0.1;\nside=Cortex;\nincomemultiplier=1.5;\n}\n\
        [player0]\n{\nteam=0;\nspectator=0;\nname=You;\n}\n\
        [ai1]\n{\nteam=2;\nhost=0;\nname=AI 2;\nshortname=BARb;\n}\n\
        [ai0]\n{\nteam=1;\nhost=0;\nversion=<game>;\nname=AI 1;\nshortname=SurvivalAI;\n}\n\
        [team1]\n{\nallyteam=1;\nteamleader=0;\nrgbcolor=0.31 0.55 1;\nside=Federation of Kala;\nadvantage=0.25;\n}\n\
        [team0]\n{\nallyteam=0;\nteamleader=0;\nrgbcolor=0.99 0.12 0.87;\nside=Federation of Kala;\n}\n\
        [allyteam0]\n{\nnumallies=0;\n}\n}\n";

    /// Build a minimal v5 demo (352-byte header + script), optionally gzipped.
    /// The header carries the end-of-game statistics counts, so it reads as a
    /// game that ended. `build_unfinished_demo` is the one that did not.
    fn build_demo(script: &str, gzip: bool) -> Vec<u8> {
        let f = DemoFixture {
            script: script.into(),
            stream: retarget::fixture::stream_with_game_data(script, &[]),
            team_samples: vec![Vec::new(), Vec::new()],
            ..Default::default()
        };
        if gzip {
            f.gzipped()
        } else {
            f.bytes()
        }
    }

    /// A demo of a game that never reached a game over: the engine leaves every
    /// end-of-game statistics count at zero, `numTeams` among them.
    fn build_unfinished_demo(script: &str) -> Vec<u8> {
        DemoFixture {
            script: script.into(),
            ..Default::default()
        }
        .bytes()
    }

    fn write_tmp(name: &str, bytes: &[u8]) -> PathBuf {
        let dir = std::env::temp_dir().join("coilbox_demo_test");
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join(name);
        std::fs::write(&p, bytes).unwrap();
        p
    }

    #[test]
    fn reads_header_and_script_from_gzip() {
        let p = write_tmp("g.sdfz", &build_demo(SCRIPT, true));
        let raw = read_header_and_script(&p).unwrap();
        assert_eq!(raw.engine_version, "105.1.2 TEST");
        assert_eq!(raw.unix_time, 1_777_320_845);
        assert_eq!(raw.game_time, 2356);
        assert_eq!(raw.wallclock, 2531);
        assert!(raw.script.contains("mapname=Valles Marineris 2.6.1"));
        assert_eq!(raw.game_id.len(), 32); // 16 bytes hex
    }

    #[test]
    fn reads_uncompressed_demo_too() {
        let p = write_tmp("r.sdf", &build_demo(SCRIPT, false));
        let raw = read_header_and_script(&p).unwrap();
        assert_eq!(raw.engine_version, "105.1.2 TEST");
    }

    #[test]
    fn rejects_non_demo() {
        let p = write_tmp(
            "bad.sdf",
            b"not a demo at all, just text padding padding padding padding",
        );
        assert!(read_header_and_script(&p).is_err());
    }

    #[test]
    fn parses_players_teams_sides_and_winner() {
        let raw = read_header_and_script(&write_tmp("w.sdfz", &build_demo(SCRIPT, true))).unwrap();
        let game = find_game(&parse_tdf(&raw.script));
        // Winner = allyteam 1 (Bob's side). Pass winners explicitly (no demotool).
        let info = build_demo_info(raw, &game, Some(vec![1]), None);

        assert_eq!(info.map_name, "Valles Marineris 2.6.1");
        assert_eq!(info.game_type, "Beyond All Reason test-30018");
        assert_eq!(info.start_pos_type, Some(2));
        assert_eq!(info.num_ally_teams, 2);
        assert_eq!(info.ally_teams.len(), 2);
        let at0 = info.ally_teams.iter().find(|a| a.id == 0).unwrap();
        let box0 = at0.start_box.as_ref().expect("ally 0 has a start box");
        assert_eq!((box0.left, box0.right, box0.bottom), (0.0, 0.3, 1.0));
        assert_eq!(at0.color, Some([0.1, 0.2, 0.3])); // team0's colour (Armada)
        assert_eq!(info.start_time_ms, 1_777_320_845_000);
        assert!(info.winners_known);
        assert_eq!(info.winning_ally_teams, vec![1]);
        assert_eq!(info.players.len(), 3);

        let alice = info.players.iter().find(|p| p.name == "Alice").unwrap();
        assert_eq!(alice.side.as_deref(), Some("Armada"));
        assert_eq!(alice.ally_team, Some(0));
        assert_eq!(alice.rgb_color, Some([0.1, 0.2, 0.3]));
        assert_eq!(alice.won, Some(false));
        assert!(!alice.spectator);

        let bob = info.players.iter().find(|p| p.name == "Bob").unwrap();
        assert_eq!(bob.side.as_deref(), Some("Cortex"));
        assert_eq!(bob.won, Some(true));

        let specs = info.players.iter().find(|p| p.name == "Specs").unwrap();
        assert!(specs.spectator);
        assert_eq!(specs.team, None);
        assert_eq!(specs.won, None); // spectators never "win"
    }

    fn ai_info(name: &str, script: &str, winners: Option<Vec<u32>>) -> DemoInfo {
        let raw = read_header_and_script(&write_tmp(name, &build_demo(script, true))).unwrap();
        let game = find_game(&parse_tdf(&raw.script));
        build_demo_info(raw, &game, winners, None)
    }

    /// The seat a bot occupies is a team like any other, so its faction, colour
    /// and ally team come from the same `[teamN]` lookup a player's do.
    #[test]
    fn an_ai_is_read_out_of_the_script_with_the_team_it_controls() {
        let info = ai_info("ai-roster.sdfz", AI_SCRIPT, Some(vec![0]));

        assert_eq!(info.players.len(), 1, "one human seat");
        assert_eq!(info.ais.len(), 2);

        // Ordered by the team each controls, not by the order they were written.
        let first = &info.ais[0];
        assert_eq!(first.name, "AI 1");
        assert_eq!(first.short_name, "SurvivalAI");
        assert_eq!(first.version.as_deref(), Some("<game>"));
        assert_eq!(first.team, Some(1));
        assert_eq!(first.host, Some(0));
        assert_eq!(first.ally_team, Some(1));
        assert_eq!(first.side.as_deref(), Some("Federation of Kala"));
        assert_eq!(first.rgb_color, Some([0.31, 0.55, 1.0]));
        // The bonus is on the team, so each bot carries its own team's.
        assert_eq!(first.advantage, Some(0.25));
        assert_eq!(first.income_multiplier, None);

        let second = &info.ais[1];
        assert_eq!(second.short_name, "BARb");
        assert_eq!(second.team, Some(2));
        assert_eq!(second.side.as_deref(), Some("Cortex"));
        // The engine omits `version` for a bot that has none, so it is absent
        // rather than an empty string.
        assert_eq!(second.version, None);
        assert_eq!(second.advantage, None);
        assert_eq!(second.income_multiplier, Some(1.5));
    }

    /// The shape a SPADS-hosted recording uses: `skill` in brackets and
    /// `skilluncertainty` as a bare number, one key each per seat.
    const SKILL_SCRIPT: &str = "[game]\n{\n\
        mapname=Comet Catcher;\n\
        gametype=BAR;\n\
        [team0]\n{\nallyteam=0;\n}\n\
        [team1]\n{\nallyteam=1;\n}\n\
        [team2]\n{\nallyteam=1;\n}\n\
        [player0]\n{\nteam=0;\nname=Rated;\nskill=[25.06];\nskilluncertainty=2.65;\n}\n\
        [player1]\n{\nteam=1;\nname=Unrated;\n}\n\
        [player2]\n{\nteam=2;\nname=Garbled;\nskill=[20];\nskilluncertainty=lots;\n}\n\
        [player3]\n{\nteam=2;\nname=Empty;\nskill=[20];\nskilluncertainty=;\n}\n\
        [allyteam0]\n{\nnumallies=0;\n}\n\
        [allyteam1]\n{\nnumallies=0;\n}\n}\n";

    #[test]
    fn skill_uncertainty_is_read_when_present_and_absent_when_not() {
        let info = ai_info("skill-unc.sdfz", SKILL_SCRIPT, None);
        let by = |n: &str| info.players.iter().find(|p| p.name == n).unwrap();
        assert_eq!(by("Rated").skill.as_deref(), Some("[25.06]"));
        assert_eq!(by("Rated").skill_uncertainty, Some(2.65));
        assert_eq!(by("Unrated").skill_uncertainty, None);
    }

    /// A value that is not a number is no uncertainty, and does not take the
    /// rating or the roster down with it.
    #[test]
    fn a_malformed_skill_uncertainty_is_absent() {
        let info = ai_info("skill-unc-bad.sdfz", SKILL_SCRIPT, None);
        for name in ["Garbled", "Empty"] {
            let p = info.players.iter().find(|p| p.name == name).unwrap();
            assert_eq!(p.skill_uncertainty, None, "{name}");
            assert_eq!(p.skill.as_deref(), Some("[20]"), "{name}");
        }
        assert_eq!(info.players.len(), 4);
    }

    const ACCOUNT_SCRIPT: &str = "[game]\n{\n\
        mapname=Comet Catcher;\n\
        gametype=BAR;\n\
        [team0]\n{\nallyteam=0;\n}\n\
        [player0]\n{\nteam=0;\nname=Spads;\naccountid=1234;\n}\n\
        [player1]\n{\nteam=0;\nname=Zerok;\nlobbyid=77;\n}\n\
        [player2]\n{\nteam=0;\nname=NoAccount;\naccountid=0;\n}\n\
        [player3]\n{\nteam=0;\nname=Plus;\naccountid=+12;\n}\n\
        [player4]\n{\nteam=0;\nname=Absent;\n}\n\
        [allyteam0]\n{\nnumallies=0;\n}\n}\n";

    #[test]
    fn a_seats_lobby_account_number_is_read_the_way_the_hub_reads_it() {
        let info = ai_info("accounts.sdfz", ACCOUNT_SCRIPT, None);
        let by = |n: &str| info.players.iter().find(|p| p.name == n).unwrap();
        assert_eq!(by("Spads").account_id, Some(1234));
        assert_eq!(by("Zerok").account_id, Some(77));
        assert_eq!(by("NoAccount").account_id, None);
        assert_eq!(by("Plus").account_id, None);
        assert_eq!(by("Absent").account_id, None);
    }

    /// A bot's win is its ally team's win, exactly as a player's is.
    #[test]
    fn an_ai_wins_and_loses_with_its_ally_team() {
        let human_won = ai_info("ai-won-human.sdfz", AI_SCRIPT, Some(vec![0]));
        assert!(human_won.ais.iter().all(|a| a.won == Some(false)));
        assert_eq!(human_won.players[0].won, Some(true));

        let bots_won = ai_info("ai-won-bots.sdfz", AI_SCRIPT, Some(vec![1]));
        assert!(bots_won.ais.iter().all(|a| a.won == Some(true)));

        let undecided = ai_info("ai-undecided.sdfz", AI_SCRIPT, None);
        assert!(undecided.ais.iter().all(|a| a.won.is_none()));
    }

    /// `[allyteam0]` must not be mistaken for an AI section, and a match with no
    /// bots reports none rather than an empty seat.
    #[test]
    fn a_match_without_bots_has_no_ais() {
        assert!(ai_info("ai-none.sdfz", SCRIPT, Some(vec![1]))
            .ais
            .is_empty());
    }

    /// The Replays list counted seated players only, so a 1v2 skirmish read as a
    /// one-player game.
    #[test]
    fn the_replay_list_counts_an_ai_seat() {
        let root = std::env::temp_dir().join("coilbox_ai_count_test");
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("demos")).unwrap();
        std::fs::write(
            root.join("demos").join("bots.sdfz"),
            build_demo(AI_SCRIPT, true),
        )
        .unwrap();

        let list = list_replays(&root);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].player_count, Some(3));

        let _ = std::fs::remove_dir_all(&root);
    }

    /// `build_demo_info` with `None` winners is what both routing failures
    /// collapse to: neither the trailer nor its `demotool` fallback could say.
    #[test]
    fn winner_unknown_when_nothing_can_answer() {
        let raw = read_header_and_script(&write_tmp("u.sdfz", &build_demo(SCRIPT, true))).unwrap();
        let game = find_game(&parse_tdf(&raw.script));
        let info = build_demo_info(raw, &game, None, None);
        assert!(!info.winners_known);
        assert!(info.winning_ally_teams.is_empty());
        assert!(info.players.iter().all(|p| p.won.is_none()));
    }

    /// The header tells a game that ended with nobody winning from one that
    /// never ended, which demotool's output alone cannot: it prints an empty
    /// `Winning Allyteams:` line for both.
    ///
    /// Measured on three replays recorded by spring-headless
    /// (2026.07.01-18-g30201dc macos, map AcidicQuarry 5.17, one player on ally
    /// team 0) from a gadget that ended the game three different ways:
    ///
    /// | ending                | numTeams | GAMEOVER packet | demotool  |
    /// |-----------------------|----------|-----------------|-----------|
    /// | never ended           | 0        | absent          | empty     |
    /// | `GameOver({})`        | 2        | `1e 03 00`      | empty     |
    /// | `GameOver({0})`       | 2        | `1e 04 00 00`   | `0`       |
    #[test]
    fn a_game_that_never_ended_has_no_winners() {
        let p = write_tmp("unfinished.sdf", &build_unfinished_demo(SCRIPT));
        let raw = read_header_and_script(&p).unwrap();
        assert!(!raw.game_over);

        // A finished game reads the other way, so the flag is about the ending
        // and not about this synthetic header.
        let q = write_tmp("finished.sdf", &build_demo(SCRIPT, false));
        assert!(read_header_and_script(&q).unwrap().game_over);
    }

    #[test]
    fn a_game_over_with_nobody_winning_is_still_a_result() {
        // `Spring.GameOver({})`, which the mission runtime's `defeat` action
        // produces in a mission with one non-Gaia ally team. Everyone lost, and
        // that is an answer rather than a missing one.
        let raw = read_header_and_script(&write_tmp("n.sdf", &build_demo(SCRIPT, false))).unwrap();
        let game = find_game(&parse_tdf(&raw.script));
        let info = build_demo_info(raw, &game, Some(vec![]), None);
        assert!(info.winners_known);
        let alice = info.players.iter().find(|p| p.name == "Alice").unwrap();
        assert_eq!(alice.won, Some(false));
    }

    // ---- trailer -----------------------------------------------------------

    /// A sample whose every field is a different, index-derived number, so a
    /// decoder that reads the right bytes in the wrong order, or strides by the
    /// wrong amount, produces a value no assertion here accepts.
    ///
    /// Values grow with `i` because the engine's figures are running totals.
    fn sample(i: i32) -> TeamStatSample {
        let n = i as f32;
        TeamStatSample {
            frame: i * 450,
            metal_used: 100.0 * n,
            energy_used: 200.0 * n,
            metal_produced: 300.0 * n,
            energy_produced: 400.0 * n,
            metal_excess: 500.0 * n,
            energy_excess: 600.0 * n,
            metal_received: 700.0 * n,
            energy_received: 800.0 * n,
            metal_sent: 900.0 * n,
            energy_sent: 1000.0 * n,
            damage_dealt: 1100.0 * n,
            damage_received: 1200.0 * n,
            units_produced: 13 * i,
            units_died: 14 * i,
            units_received: 15 * i,
            units_sent: 16 * i,
            units_captured: 17 * i,
            units_out_captured: 18 * i,
            units_killed: 19 * i,
        }
    }

    fn series(n: i32) -> Vec<TeamStatSample> {
        (0..n).map(sample).collect()
    }

    /// A finished two-sided match, which is the case every chart in this
    /// milestone is drawn from.
    #[test]
    fn a_finished_match_decodes_its_winners_and_every_sample() {
        let f = DemoFixture {
            stream: vec![0x77; 1024],
            winning_ally_teams: vec![1],
            player_stats: vec![[163, 163, 416_476, 493, 277], [194, 230, 227_928, 364, 462]],
            team_samples: vec![series(5), series(5)],
            ..Default::default()
        };
        let t = decode_trailer(&f.bytes()).unwrap();

        assert_eq!(t.winning_ally_teams, vec![1]);
        assert_eq!(t.team_stat_period_sec, 15);
        assert_eq!(t.teams.len(), 2);
        for (i, team) in t.teams.iter().enumerate() {
            assert_eq!(team.team, i as i32);
            assert_eq!(team.samples, series(5), "team {i}");
        }
        // Spelled out for the one sample a wrong stride lands on first: sample 0
        // reads correctly under any stride, sample 1 does not.
        let s1 = &t.teams[0].samples[1];
        assert_eq!(s1.frame, 450);
        assert_eq!(s1.metal_produced, 300.0);
        assert_eq!(s1.damage_dealt, 1100.0);
        assert_eq!(s1.units_produced, 13);
        assert_eq!(s1.units_killed, 19);
    }

    /// The counts are one run in front of the samples, not one before each
    /// team's. Read interleaved, team 0's second sample would be team 1's count.
    #[test]
    fn every_teams_sample_count_comes_before_any_samples() {
        let f = DemoFixture {
            team_samples: vec![series(3), series(3), series(3)],
            ..Default::default()
        };
        let bytes = f.bytes();
        let at = 352 + SCRIPT.len();
        assert_eq!(
            &bytes[at..at + 12],
            &[3, 0, 0, 0, 3, 0, 0, 0, 3, 0, 0, 0],
            "three counts, back to back, then the samples"
        );
        // And the whole block is the size the header claims.
        let team_stat_size = i32::from_le_bytes(
            bytes[OFF_TEAM_STAT_SIZE..OFF_TEAM_STAT_SIZE + 4]
                .try_into()
                .unwrap(),
        );
        assert_eq!(team_stat_size, 12 + 9 * 80);
        assert_eq!(bytes.len(), at + team_stat_size as usize);
    }

    /// A team that never scored is a flat line, not missing data. Every sample is
    /// present and every figure is zero.
    #[test]
    fn an_ally_side_that_never_scored_is_zeroes_rather_than_nothing() {
        let f = DemoFixture {
            winning_ally_teams: vec![0],
            team_samples: vec![series(4), vec![TeamStatSample::default(); 4]],
            ..Default::default()
        };
        let t = decode_trailer(&f.bytes()).unwrap();
        assert_eq!(t.teams[1].samples.len(), 4);
        assert!(t.teams[1]
            .samples
            .iter()
            .all(|s| *s == TeamStatSample::default()));
        assert_eq!(t.teams[0].samples.len(), 4);
    }

    /// A recording the engine never got to finish: a valid header, zeroed counts,
    /// no samples. That is "no statistics", not an error and not a match everyone
    /// lost. Both of the small replays in `~/.spring/demos` are this file.
    #[test]
    fn an_aborted_recording_reads_as_no_statistics() {
        let t = decode_trailer(&DemoFixture::default().bytes()).unwrap();
        assert!(t.winning_ally_teams.is_empty());
        assert!(t.teams.is_empty());
        assert!(t.players.is_none());
    }

    /// The other zero case, which four of the nine real replays are: the trailer
    /// is fully formed, names a winner, and holds nine teams with no samples
    /// between them.
    #[test]
    fn a_finished_match_with_no_samples_is_still_a_winner() {
        let f = DemoFixture {
            winning_ally_teams: vec![1],
            player_stats: vec![[0; 5]; 14],
            team_samples: vec![Vec::new(); 9],
            ..Default::default()
        };
        let t = decode_trailer(&f.bytes()).unwrap();
        assert_eq!(t.winning_ally_teams, vec![1]);
        assert_eq!(t.teams.len(), 9);
        assert!(t.teams.iter().all(|s| s.samples.is_empty()));
    }

    /// The five counters, in the order they are on disk rather than the order
    /// the engine's header declares them. Asserted on the second row as well as
    /// the first, because a wrong stride reads row 0 perfectly.
    #[test]
    fn player_statistics_decode_in_their_true_on_disk_order() {
        let f = DemoFixture {
            winning_ally_teams: vec![0],
            player_stats: vec![[163, 141, 416_476, 493, 277], [194, 230, 227_928, 364, 462]],
            team_samples: vec![series(3), series(3)],
            ..Default::default()
        };
        let players = decode_trailer(&f.bytes()).unwrap().players.unwrap();
        assert_eq!(players.len(), 2);
        assert_eq!(
            players[0],
            PlayerStats {
                num_commands: 163,
                unit_commands: 141,
                mouse_pixels: 416_476,
                mouse_clicks: 493,
                key_presses: 277,
            }
        );
        assert_eq!(
            players[1],
            PlayerStats {
                num_commands: 194,
                unit_commands: 230,
                mouse_pixels: 227_928,
                mouse_clicks: 364,
                key_presses: 462,
            }
        );
    }

    /// A `PlayerStatistics` that grew is strided by the size the header
    /// declares, the same way a team sample is, so the second row is still the
    /// second player rather than the first one's tail.
    #[test]
    fn a_grown_player_statistics_row_is_strided_by_the_size_the_header_declares() {
        let f = DemoFixture {
            player_stat_elem_size: 28,
            player_stats: vec![[1, 2, 3, 4, 5], [11, 12, 13, 14, 15], [21, 22, 23, 24, 25]],
            team_samples: vec![series(2)],
            ..Default::default()
        };
        let players = decode_trailer(&f.bytes()).unwrap().players.unwrap();
        assert_eq!(players.len(), 3);
        assert_eq!(players[2].num_commands, 21);
        assert_eq!(players[2].key_presses, 25);
    }

    /// Issue #1190. Three of the nine real replays hold a structurally valid
    /// trailer, nine teams with no samples, and player statistics that are
    /// whatever was in that memory: command counts of -335216640 and 1863057408
    /// which would read as an APM in the millions.
    ///
    /// The file's own evidence that it recorded nothing is that every team's
    /// sample count is zero, so that is what withholds the block.
    #[test]
    fn statistics_nobody_recorded_are_not_handed_out_as_numbers() {
        let f = DemoFixture {
            winning_ally_teams: vec![1],
            player_stats: vec![
                [-335_216_640, 1_863_057_408, 889_389_056, 0, 32_767],
                [1_863_057_408, -335_216_640, 0, 889_389_056, 1],
            ],
            team_samples: vec![Vec::new(); 9],
            ..Default::default()
        };
        let t = decode_trailer(&f.bytes()).unwrap();
        assert_eq!(
            t.winning_ally_teams,
            vec![1],
            "the winner is still readable"
        );
        assert!(
            t.players.is_none(),
            "a match with no samples has no statistics to trust"
        );
    }

    /// The guard is "the engine recorded nothing", not "somebody scored
    /// nothing". One team with samples is a recorded match, even when the other
    /// side has none, so the statistics stand.
    #[test]
    fn one_team_with_samples_is_a_recorded_match() {
        let f = DemoFixture {
            winning_ally_teams: vec![0],
            player_stats: vec![[163, 141, 416_476, 493, 277], [0; 5]],
            team_samples: vec![series(3), Vec::new()],
            ..Default::default()
        };
        let players = decode_trailer(&f.bytes()).unwrap().players.unwrap();
        assert_eq!(players[0].num_commands, 163);
        assert_eq!(players[1], PlayerStats::default());
    }

    /// A file that stops before the trailer the header promised is refused, and
    /// the header and roster keep decoding, so the replay still lists its players.
    #[test]
    fn a_truncated_trailer_is_refused_and_the_roster_survives() {
        let f = DemoFixture {
            winning_ally_teams: vec![0],
            team_samples: vec![series(6), series(6)],
            truncate_by: 200,
            ..Default::default()
        };
        let p = write_tmp("truncated.sdf", &f.bytes());

        let err = read_trailer(&p).unwrap_err();
        assert!(err.contains("truncated"), "got: {err}");

        let raw = read_header_and_script(&p).unwrap();
        let info = build_demo_info(raw, &find_game(&parse_tdf(SCRIPT)), None, None);
        assert_eq!(info.map_name, "Valles Marineris 2.6.1");
        assert_eq!(info.players.len(), 3);
    }

    /// A team statistics element that grew is strided by its declared size, so a
    /// struct with fields appended still decodes for the fields we understand.
    /// Striding by our own 80 would read the padding as the second sample.
    #[test]
    fn a_grown_sample_is_strided_by_the_size_the_header_declares() {
        let f = DemoFixture {
            team_stat_elem_size: 88,
            team_samples: vec![series(4)],
            ..Default::default()
        };
        let t = decode_trailer(&f.bytes()).unwrap();
        assert_eq!(t.teams[0].samples, series(4));
    }

    /// The reverse: an element too small to hold what we read is refused, because
    /// our own read would run into the next sample.
    #[test]
    fn a_sample_smaller_than_we_read_is_refused() {
        let f = DemoFixture {
            team_stat_elem_size: 72,
            team_samples: vec![series(2)],
            ..Default::default()
        };
        let err = decode_trailer(&f.bytes()).unwrap_err();
        assert!(err.contains("teamStatElemSize is 72"), "got: {err}");
    }

    /// Every field the header states its own shape with, and what a replay from a
    /// format we have not read looks like when it disagrees.
    ///
    /// Each case says which field disagreed, because "could not read the
    /// statistics" is not something anyone can act on.
    #[test]
    fn a_header_from_a_format_we_do_not_know_is_refused_by_name() {
        for (field, f) in [
            (
                "version",
                DemoFixture {
                    version: 6,
                    team_samples: vec![series(3), series(3)],
                    ..Default::default()
                },
            ),
            (
                "headerSize",
                DemoFixture {
                    header_size: 360,
                    team_samples: vec![series(3), series(3)],
                    ..Default::default()
                },
            ),
            (
                "teamStatElemSize",
                DemoFixture {
                    team_stat_elem_size: 64,
                    team_samples: vec![series(3), series(3)],
                    ..Default::default()
                },
            ),
            (
                "playerStatElemSize",
                DemoFixture {
                    player_stat_elem_size: 16,
                    player_stats: vec![[1, 2, 3, 4, 0]; 2],
                    team_samples: vec![series(3), series(3)],
                    ..Default::default()
                },
            ),
        ] {
            let err = decode_trailer(&f.bytes())
                .expect_err("{field} should refuse")
                .to_string();
            assert!(err.contains(field), "expected {field} named, got: {err}");
        }
    }

    /// Refusing the statistics leaves the rest of the replay alone, so a future
    /// engine's replay still lists its map, its players and their factions.
    #[test]
    fn a_refused_trailer_still_lists_the_map_and_the_roster() {
        let f = DemoFixture {
            version: 6,
            winning_ally_teams: vec![1],
            team_samples: vec![series(4), series(4)],
            ..Default::default()
        };
        let p = write_tmp("v6.sdfz", &f.gzipped());
        assert!(read_trailer(&p).is_err());

        let raw = read_header_and_script(&p).unwrap();
        assert_eq!(raw.engine_version, "105.1.2 TEST");
        let info = build_demo_info(raw, &find_game(&parse_tdf(SCRIPT)), None, None);
        assert_eq!(info.map_name, "Valles Marineris 2.6.1");
        assert_eq!(info.players.len(), 3);
        assert_eq!(
            info.players
                .iter()
                .find(|p| p.name == "Alice")
                .unwrap()
                .side
                .as_deref(),
            Some("Armada")
        );
    }

    /// A header that grew both element sizes, but is still version 5 at 352
    /// bytes, is a struct with fields appended. Striding by the declared sizes
    /// decodes every sample we understand rather than throwing the match away.
    #[test]
    fn elements_that_grew_are_read_rather_than_refused() {
        let f = DemoFixture {
            player_stat_elem_size: 24,
            player_stats: vec![[7, 8, 9, 10, 11]; 3],
            team_stat_elem_size: 96,
            winning_ally_teams: vec![0],
            team_samples: vec![series(6), series(6)],
            ..Default::default()
        };
        let t = decode_trailer(&f.bytes()).unwrap();
        assert_eq!(t.winning_ally_teams, vec![0]);
        assert_eq!(t.teams[0].samples, series(6));
        assert_eq!(t.teams[1].samples, series(6));
    }

    /// The whole trailer round-trips through gzip, which is what a `.sdfz` is,
    /// and through the command's own entry point.
    #[test]
    fn a_gzipped_replay_decodes_its_trailer() {
        let f = DemoFixture {
            stream: vec![0x11; 4096],
            winning_ally_teams: vec![0, 2],
            player_stats: vec![[1, 2, 3, 4, 5]],
            team_samples: vec![series(3), series(3)],
            ..Default::default()
        };
        let p = write_tmp("trailer.sdfz", &f.gzipped());
        let t = read_trailer(&p).unwrap();
        assert_eq!(t.winning_ally_teams, vec![0, 2]);
        assert_eq!(t.teams.len(), 2);
        assert_eq!(t.teams[1].samples, series(3));

        // The frontend reads camelCase keys off this.
        let js = serde_json::to_string(&t).unwrap();
        assert!(js.contains("\"winningAllyTeams\":[0,2]"), "{js}");
        assert!(js.contains("\"teamStatPeriodSec\":15"), "{js}");
        assert!(js.contains("\"metalProduced\""), "{js}");
    }

    /// A header whose own numbers contradict each other is refused rather than
    /// read from wherever the arithmetic lands.
    #[test]
    fn a_header_that_disagrees_with_itself_is_refused() {
        let mut bytes = DemoFixture {
            player_stats: vec![[1, 2, 3, 4, 5]; 2],
            team_samples: vec![series(2)],
            ..Default::default()
        }
        .bytes();
        // Claim three players' worth of statistics in a block sized for two.
        put_i32(&mut bytes, OFF_NUM_PLAYERS, 3);
        let err = decode_trailer(&bytes).unwrap_err();
        assert!(err.contains("playerStatSize"), "got: {err}");
    }

    /// A negative count is a corrupt file, not a huge unsigned one.
    #[test]
    fn a_negative_count_is_refused_rather_than_cast() {
        let mut bytes = DemoFixture {
            team_samples: vec![series(2)],
            ..Default::default()
        }
        .bytes();
        put_i32(&mut bytes, OFF_NUM_TEAMS, -1);
        let err = decode_trailer(&bytes).unwrap_err();
        assert!(err.contains("negative team count"), "got: {err}");
    }

    /// The bytes of a fixture's trailer, which start straight after the script
    /// when the fixture has no demo stream.
    fn trailer_bytes(f: &DemoFixture) -> Vec<u8> {
        f.bytes()[f.header_size + f.script.len()..].to_vec()
    }

    /// Why every assertion above names a sample other than the first.
    ///
    /// Read with the wrong stride, sample 0 comes out perfect, because it starts
    /// where the block does. Sample 1 is the first one the stride has had a
    /// chance to get wrong. A fixture asserted only on its first sample proves
    /// nothing at all, which is the failure this milestone exists to prevent.
    #[test]
    fn a_wrong_stride_is_caught_by_the_second_sample_not_the_first() {
        let f = DemoFixture {
            team_stat_elem_size: 88,
            team_samples: vec![series(5)],
            ..Default::default()
        };
        let block = trailer_bytes(&f);
        let samples = &block[4..]; // past the one sample count

        // Striding by the 80 bytes we know how to read, rather than the 88 the
        // header declares.
        assert_eq!(read_team_stat_sample(&samples[0..]), sample(0));
        assert_ne!(read_team_stat_sample(&samples[80..]), sample(1));

        // Striding by the declared size gets every one of them.
        for i in 0..5usize {
            assert_eq!(read_team_stat_sample(&samples[i * 88..]), sample(i as i32));
        }
    }

    /// The synthetic files are only worth anything if they are shaped like a file
    /// the engine wrote, so this pins them to one that was measured by hand:
    /// `2026-07-20_02-27-48-248_Greenhaven BAR v1.2_2025.06.21.sdfz`, a 490 second
    /// 3 team game with 2 players, one winning ally-team, and 34 samples a team.
    ///
    /// Its trailer is 8213 bytes: 1 winner, 40 of player statistics, and a
    /// `teamStatSize` of 8172, which is `3*4 + 3*34*80`. Both figures matched the
    /// real file to the byte.
    #[test]
    fn a_fixture_is_shaped_like_the_file_the_engine_wrote() {
        let f = DemoFixture {
            winning_ally_teams: vec![0],
            player_stats: vec![[163, 163, 416_476, 493, 277], [194, 230, 227_928, 364, 462]],
            team_samples: vec![series(34), series(34), series(34)],
            game_time: 490,
            ..Default::default()
        };
        let bytes = f.bytes();
        let read = |off: usize| i32::from_le_bytes(bytes[off..off + 4].try_into().unwrap());
        assert_eq!(read(OFF_NUM_PLAYERS), 2);
        assert_eq!(read(OFF_PLAYER_STAT_SIZE), 40);
        assert_eq!(read(OFF_NUM_TEAMS), 3);
        assert_eq!(read(OFF_TEAM_STAT_SIZE), 8172);
        assert_eq!(read(OFF_WINNING_ALLY_TEAMS_SIZE), 1);
        assert_eq!(trailer_bytes(&f).len(), 8213);

        // And a player's first int32 is their command count, not their mouse
        // travel. `PlayerStatistics` derives from `TeamControllerStatistics`, so
        // the base members come first and this is not the order the header file
        // declares. Reading it as declared reports 416476 commands over 8 minutes.
        let players_at = f.header_size + f.script.len() + 1;
        assert_eq!(read(players_at), 163, "numCommands");
        assert_eq!(read(players_at + 8), 416_476, "mousePixels");
    }

    /// [`decode_team_stats`] checks the element size again on its own account,
    /// because it is the thing that would index past the end of a sample, and a
    /// panic is a worse answer than a refusal. Reached directly, since
    /// [`DemoHeader::require_known_layout`] gets there first on a whole file.
    #[test]
    fn splitting_samples_refuses_an_element_too_small_to_hold_one() {
        let err = decode_team_stats(&[0u8; 44], 1, 40).unwrap_err();
        assert!(err.contains("teamStatElemSize is 40"), "got: {err}");
    }

    /// A file that stops inside the player statistics, with no team statistics
    /// behind them, is the truncation that reads as an answer: every later block
    /// is empty either way, so nothing downstream notices. It has to be refused
    /// where it is found.
    #[test]
    fn a_file_that_stops_inside_the_player_statistics_is_refused() {
        let f = DemoFixture {
            winning_ally_teams: vec![0],
            player_stats: vec![[1, 2, 3, 4, 5]; 3],
            truncate_by: 20,
            ..Default::default()
        };
        let err = decode_trailer(&f.bytes()).unwrap_err();
        assert!(err.contains("player statistics"), "got: {err}");
        assert!(err.contains("truncated"), "got: {err}");
    }

    /// A `teamStatSize` bigger than its own sample counts account for means the
    /// counts and the block disagree, so one of them is not what we think.
    #[test]
    fn a_team_statistics_block_bigger_than_its_counts_is_refused() {
        let f = DemoFixture {
            team_samples: vec![series(3), series(3)],
            ..Default::default()
        };
        let mut bytes = f.bytes();
        let declared = i32::from_le_bytes(
            bytes[OFF_TEAM_STAT_SIZE..OFF_TEAM_STAT_SIZE + 4]
                .try_into()
                .unwrap(),
        );
        put_i32(&mut bytes, OFF_TEAM_STAT_SIZE, declared + 80);
        bytes.extend_from_slice(&[0u8; 80]);

        let err = decode_trailer(&bytes).unwrap_err();
        assert!(err.contains("teamStatSize"), "got: {err}");
    }

    // ---- the demo stream, inside a whole file --------------------------------

    use super::stream::fixture::Packets;
    use crate::model::{
        ChatDest, LeaveReason, PickedFaction, RecordedPick, StreamEventKind, TeamAction,
        PREGAME_FRAME,
    };

    /// A finished 1v1 with a demo stream in it: a start position, two frames,
    /// and a line of chat.
    fn fixture_with_stream(stream: Vec<u8>) -> DemoFixture {
        DemoFixture {
            stream,
            winning_ally_teams: vec![1],
            player_stats: vec![[163, 163, 416_476, 493, 277], [194, 230, 227_928, 364, 462]],
            team_samples: vec![series(3), series(3)],
            ..Default::default()
        }
    }

    fn short_match() -> Packets {
        Packets::default()
            .start_pos(0, 0, 1, [724.0, 0.0, 800.0])
            .keyframe(0)
            .newframes(1)
            .chat(1, 254, "gg")
    }

    /// The stream sits between the start script and the trailer, and the
    /// header's sizes are the only thing that says where. A walk that started
    /// a byte off would read the script's tail as a packet header.
    #[test]
    fn the_stream_is_found_between_the_script_and_the_trailer() {
        let bytes = fixture_with_stream(short_match().bytes()).bytes();
        let s = stream::decode_stream(&bytes).unwrap();

        assert_eq!(s.stopped, None);
        assert_eq!(s.undecoded, 0);
        assert_eq!(s.packets, 4);
        assert_eq!(s.last_frame, 1);
        assert_eq!(s.events.len(), 2);
        assert_eq!(s.events[0].frame, PREGAME_FRAME);
        assert_eq!(
            s.events[1].kind,
            StreamEventKind::Chat {
                from: 1,
                dest: ChatDest::Everyone,
                text: "gg".into()
            }
        );
        assert_eq!(s.events[1].frame, 1);
    }

    #[test]
    fn a_gzipped_replay_walks_its_stream() {
        let p = write_tmp(
            "stream_gz.sdfz",
            &fixture_with_stream(short_match().bytes()).gzipped(),
        );
        let s = stream::read_stream(&p).unwrap();
        assert_eq!(s.events.len(), 2);
        assert_eq!(s.last_frame, 1);
    }

    /// The two robustness points in issue #1144. A stream whose framing breaks
    /// stops the walk and is not an error, and the trailer behind it decodes
    /// exactly as it would have, because it is found from the header and not
    /// from where the walk stopped.
    #[test]
    fn a_broken_stream_stops_the_walk_and_leaves_the_trailer_readable() {
        let mut stream = short_match().bytes();
        let break_at = stream.len();
        // A chunk header claiming far more than the file holds, then junk.
        stream.extend_from_slice(&9.0f32.to_le_bytes());
        stream.extend_from_slice(&0x7FFF_FFFFu32.to_le_bytes());
        stream.extend_from_slice(&[0xAB; 40]);
        let f = fixture_with_stream(stream);
        let bytes = f.bytes();

        let s = stream::decode_stream(&bytes).unwrap();
        assert_eq!(s.events.len(), 2);
        assert_eq!(s.stopped.expect("should have stopped").offset, break_at);

        let t = decode_trailer(&bytes).unwrap();
        assert_eq!(t.winning_ally_teams, vec![1]);
        assert_eq!(t.teams[1].samples[2], sample(2));
        assert_eq!(t.players.unwrap()[1].num_commands, 194);
    }

    /// A recording cut off part way through its stream still gives up the
    /// packets that made it to disk, and says it stopped.
    #[test]
    fn a_file_that_ends_inside_its_stream_keeps_the_packets_it_has() {
        let stream = short_match().bytes();
        let stream_len = stream.len();
        let mut f = fixture_with_stream(stream);
        let trailer_len = f.bytes().len() - (f.header_size + f.script.len() + stream_len);
        // Drop the whole trailer and the last 3 bytes of the chat packet.
        f.truncate_by = trailer_len + 3;

        let s = stream::decode_stream(&f.bytes()).unwrap();
        assert_eq!(s.events.len(), 1, "the start position, not the chat");
        assert_eq!(s.last_frame, 1);
        assert!(s.stopped.is_some());

        // Cut exactly at a packet boundary, the walk itself sees nothing
        // wrong, so the missing bytes have to be reported from the header.
        // The chat packet is an 8 byte chunk header and a 7 byte payload.
        let chat_packet = 8 + 7;
        f.truncate_by = trailer_len + chat_packet;
        let s = stream::decode_stream(&f.bytes()).unwrap();
        let stop = s.stopped.expect("should have stopped");
        assert_eq!(stop.offset, stream_len - chat_packet);
        assert!(stop.reason.contains("15 bytes before"), "{}", stop.reason);
    }

    #[test]
    fn a_replay_with_no_stream_walks_to_nothing() {
        let s = stream::decode_stream(&fixture_with_stream(Vec::new()).bytes()).unwrap();
        assert_eq!(s.events, vec![]);
        assert_eq!(s.last_frame, PREGAME_FRAME);
        assert_eq!(s.stopped, None);
    }

    /// The stream refuses the same two header fields the trailer does. A
    /// different version or header size moves where the stream starts.
    #[test]
    fn a_stream_behind_an_unknown_header_is_refused() {
        let f = DemoFixture {
            version: 6,
            ..fixture_with_stream(short_match().bytes())
        };
        let err = stream::decode_stream(&f.bytes()).unwrap_err();
        assert!(err.contains("version is 6, not 5"), "got: {err}");

        let f = DemoFixture {
            header_size: 360,
            ..fixture_with_stream(short_match().bytes())
        };
        let err = stream::decode_stream(&f.bytes()).unwrap_err();
        assert!(err.contains("headerSize is 360, not 352"), "got: {err}");

        let err = stream::decode_stream(b"not a demo").unwrap_err();
        assert!(err.contains("bad magic"), "got: {err}");
    }

    /// Prints every team's sequence of start positions in each real replay next
    /// to what `demo_info` reduces it to (#1146). Ignored by default.
    ///
    ///   COILBOX_REAL_DEMO_DIR=~/.spring/demos \
    ///   cargo test -p tauri-plugin-coilbox-content real_demo_start_positions -- --ignored --nocapture
    #[test]
    #[ignore]
    fn real_demo_start_positions() {
        let dir = std::env::var("COILBOX_REAL_DEMO_DIR").expect("set COILBOX_REAL_DEMO_DIR");
        for e in std::fs::read_dir(&dir).unwrap().flatten() {
            let path = e.path();
            if !is_replay_path(&path) || e.metadata().unwrap().len() == 0 {
                continue;
            }
            let info = demo_info(None, &path).unwrap();
            let s = stream::read_stream(&path).unwrap();
            eprintln!(
                "{} startPosType={:?} ais={} reduced={}",
                path.file_name().unwrap().to_string_lossy(),
                info.start_pos_type,
                info.ais.len(),
                info.start_positions.len()
            );
            let mut seq: std::collections::BTreeMap<u8, Vec<String>> = Default::default();
            for ev in &s.events {
                if let StreamEventKind::StartPos {
                    player,
                    team,
                    ready,
                    x,
                    y,
                    z,
                } = ev.kind
                {
                    seq.entry(team).or_default().push(format!(
                        "f{} p{player} r{ready} ({x:.0},{y:.0},{z:.0})",
                        ev.frame
                    ));
                }
            }
            for (team, msgs) in &seq {
                let kept = info
                    .start_positions
                    .iter()
                    .find(|p| p.team == i32::from(*team));
                eprintln!("  team {team}: {} -> {kept:?}", msgs.join(" | "));
            }
        }
    }

    /// Times `demo_info` on the largest replay in a directory, for the cost of
    /// the detail path (#1146). Ignored by default, it needs replays on disk.
    ///
    ///   COILBOX_REAL_DEMO_DIR=~/.spring/demos \
    ///   cargo test --release -p tauri-plugin-coilbox-content real_demo_info_timing -- --ignored --nocapture
    #[test]
    #[ignore]
    fn real_demo_info_timing() {
        let dir = std::env::var("COILBOX_REAL_DEMO_DIR").expect("set COILBOX_REAL_DEMO_DIR");
        let biggest = std::fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .filter(|e| is_replay_path(&e.path()))
            .max_by_key(|e| e.metadata().unwrap().len())
            .expect("no replays");
        let path = biggest.path();
        let mut times = Vec::new();
        for _ in 0..7 {
            let t = std::time::Instant::now();
            let info = demo_info(None, &path).unwrap();
            times.push(t.elapsed());
            std::hint::black_box(&info);
        }
        times.sort();
        eprintln!(
            "demo_info on {} bytes: min {:?} median {:?} max {:?}",
            biggest.metadata().unwrap().len(),
            times[0],
            times[times.len() / 2],
            times[times.len() - 1]
        );
    }

    /// End-to-end over real replays, for the check a synthetic stream cannot
    /// make: thatthe layouts agree with packets the engine wrote. Ignored by
    /// default, it needs replays on disk.
    ///
    ///   COILBOX_REAL_DEMO_DIR=~/.spring/demos \
    ///   cargo test -p tauri-plugin-coilbox-content real_demo_streams -- --ignored --nocapture
    #[test]
    #[ignore]
    fn real_demo_streams() {
        let dir = std::env::var("COILBOX_REAL_DEMO_DIR").expect("set COILBOX_REAL_DEMO_DIR");
        let mut seen = 0;
        for e in std::fs::read_dir(&dir).unwrap().flatten() {
            let path = e.path();
            // A zero length file is a recording in progress, not a replay yet.
            if !is_replay_path(&path) || e.metadata().unwrap().len() == 0 {
                continue;
            }
            seen += 1;
            let s = stream::read_stream(&path).unwrap_or_else(|err| {
                panic!("{}: {err}", path.display());
            });
            let mut counts: std::collections::BTreeMap<&str, usize> = Default::default();
            for e in &s.events {
                *counts
                    .entry(match e.kind {
                        StreamEventKind::UnitDefNames { .. } => "unitDefNames",
                        StreamEventKind::PlayerName { .. } => "playerName",
                        StreamEventKind::Chat { .. } => "chat",
                        StreamEventKind::SystemMessage { .. } => "systemMessage",
                        StreamEventKind::Command { .. } => "command",
                        StreamEventKind::Select { .. } => "select",
                        StreamEventKind::GameOver { .. } => "gameOver",
                        StreamEventKind::StartPos { .. } => "startPos",
                        StreamEventKind::Pause { .. } => "pause",
                        StreamEventKind::PlayerLeft { .. } => "playerLeft",
                        StreamEventKind::Team { .. } => "team",
                        StreamEventKind::NewPlayer { .. } => "newPlayer",
                        StreamEventKind::MatchAwards { .. } => "matchAwards",
                        StreamEventKind::FactionPick { .. } => "factionPick",
                        StreamEventKind::MapDraw { .. } => "mapDraw",
                    })
                    .or_default() += 1;
            }
            eprintln!(
                "{}: packets={} lastFrame={} undecoded={} stopped={:?} {counts:?}",
                path.file_name().unwrap().to_string_lossy(),
                s.packets,
                s.last_frame,
                s.undecoded,
                s.stopped,
            );
            // A few of the timeline events, by number only, leaving out the join
            // messages every replay opens with. A late joiner's
            // name is checked for presence and never printed.
            for e in s
                .events
                .iter()
                .filter(|e| {
                    matches!(
                        e.kind,
                        StreamEventKind::Pause { .. }
                            | StreamEventKind::PlayerLeft { .. }
                            | StreamEventKind::Team { .. }
                            | StreamEventKind::NewPlayer { .. }
                    )
                })
                .filter(|e| {
                    !matches!(
                        e.kind,
                        StreamEventKind::Team {
                            action: TeamAction::JoinTeam { .. },
                            ..
                        }
                    )
                })
                .take(20)
            {
                match &e.kind {
                    StreamEventKind::NewPlayer {
                        player,
                        spectator,
                        team,
                        name,
                    } => eprintln!(
                        "  frame {} newPlayer player={player} spectator={spectator} team={team} nameLen={}",
                        e.frame,
                        name.len()
                    ),
                    kind => eprintln!("  frame {} {kind:?}", e.frame),
                }
            }
            // Every chat line from a late joiner carries a name.
            let joined: Vec<u8> = s
                .events
                .iter()
                .filter_map(|e| match e.kind {
                    StreamEventKind::NewPlayer { player, .. } => Some(player),
                    _ => None,
                })
                .collect();
            if !joined.is_empty() {
                let chat = chat_from_stream(&s, HashMap::new(), HashMap::new());
                let from_joiners: Vec<_> = chat
                    .messages
                    .iter()
                    .filter(|m| joined.contains(&m.player))
                    .collect();
                eprintln!(
                    "  late joiners {joined:?}: {} chat lines from them, {} without a name",
                    from_joiners.len(),
                    from_joiners
                        .iter()
                        .filter(|m| m.player_name.is_none())
                        .count()
                );
            }
            // Every packet of a kind the walk reads fits the layout it reads
            // it with, and the framing holds to the last byte.
            assert_eq!(s.undecoded, 0, "{}", path.display());
            assert_eq!(s.stopped, None, "{}", path.display());
            // The stream's own clock reaches the header's match length, which
            // is in whole seconds at 30 frames each. It can run past it: a
            // client writes that field when the game ends (`CGame::GameEnd`)
            // and keeps recording until the player leaves, which on the 2313
            // second All That Glitters replay is 14 seconds later.
            let info = decode_native(&path).unwrap();
            let secs = s.last_frame / 30;
            assert!(
                secs >= info.duration_sec as i32,
                "{}: stream ends at {secs}s, header says {}s",
                path.display(),
                info.duration_sec
            );
        }
        assert!(seen > 0, "no replays in {dir}");
    }

    /// What `demo_chat` hands the timeline for each real replay, by player
    /// number and never by name. Ignored by default, it needs replays on disk.
    ///
    ///   COILBOX_REAL_DEMO_DIR=~/.spring/demos \
    ///   cargo test -p tauri-plugin-coilbox-content real_demo_timeline_events -- --ignored --nocapture
    #[test]
    #[ignore]
    fn real_demo_timeline_events() {
        let dir = std::env::var("COILBOX_REAL_DEMO_DIR").expect("set COILBOX_REAL_DEMO_DIR");
        for e in std::fs::read_dir(&dir).unwrap().flatten() {
            let path = e.path();
            if !is_replay_path(&path) || e.metadata().unwrap().len() == 0 {
                continue;
            }
            let chat = demo_chat(&path).unwrap();
            if chat.events.is_empty() {
                continue;
            }
            eprintln!(
                "{}: {} chat lines, {} events, incomplete={}",
                path.file_name().unwrap().to_string_lossy(),
                chat.messages.len(),
                chat.events.len(),
                chat.incomplete
            );
            // The join messages left out, and when they arrive.
            let joins: Vec<i32> = stream::read_stream(&path)
                .unwrap()
                .events
                .iter()
                .filter(|e| {
                    matches!(
                        e.kind,
                        StreamEventKind::Team {
                            action: TeamAction::JoinTeam { .. },
                            ..
                        }
                    )
                })
                .map(|e| e.frame)
                .collect();
            eprintln!(
                "  {} JoinTeam left out, frames {:?} to {:?}",
                joins.len(),
                joins.iter().min(),
                joins.iter().max()
            );
            for ev in &chat.events {
                // A team's controllers are names, so they print as a count.
                let mut kind = serde_json::to_value(&ev.kind).unwrap();
                if let Some(p) = kind.get_mut("players") {
                    *p = serde_json::json!(p.as_array().map_or(0, Vec::len));
                }
                eprintln!(
                    "  frame {} ({}s) player={} named={} {kind}",
                    ev.frame,
                    ev.frame / 30,
                    ev.player,
                    ev.player_name.is_some(),
                );
            }
        }
    }

    /// End-to-end over the real replays in `~/.spring/demos`, which is the check a
    /// synthetic fixture cannot make: that the fixtures agree with a file the
    /// engine wrote. Ignored by default, it needs replays on disk.
    ///
    ///   COILBOX_REAL_DEMO_DIR=~/.spring/demos \
    ///   cargo test -p tauri-plugin-coilbox-content real_demo_trailers -- --ignored --nocapture
    #[test]
    #[ignore]
    fn real_demo_trailers() {
        let dir = std::env::var("COILBOX_REAL_DEMO_DIR").expect("set COILBOX_REAL_DEMO_DIR");
        let mut seen = 0;
        for e in std::fs::read_dir(&dir).unwrap().flatten() {
            let path = e.path();
            if !is_replay_path(&path) {
                continue;
            }
            seen += 1;
            let t = read_trailer(&path).unwrap_or_else(|err| {
                panic!("{}: {err}", path.display());
            });
            let total: usize = t.teams.iter().map(|s| s.samples.len()).sum();
            let info = demo_info(Some(Path::new("/no/such/engine")), &path).unwrap();
            eprintln!(
                "{}: winners={:?} teams={} samples={total} statistics={}",
                path.file_name().unwrap().to_string_lossy(),
                t.winning_ally_teams,
                t.teams.len(),
                match &t.players {
                    Some(p) => format!("{} players", p.len()),
                    None => "none recorded".into(),
                }
            );
            for p in &info.players {
                eprintln!(
                    "    {:<20} apm={:?} stats={:?}",
                    p.name,
                    p.apm.map(|v| v.round()),
                    p.stats
                );
                // Whatever survives the guard has to be a figure a human would
                // accept. The junk rows read as tens of millions.
                if let Some(v) = p.apm {
                    assert!((0.0..1000.0).contains(&v), "{}: {} apm", p.name, v);
                }
            }
            for s in &t.teams {
                // Samples are one every teamStatPeriod seconds at 30 frames a
                // second, and every figure is a running total.
                let step = (t.team_stat_period_sec * 30) as i32;
                for w in s.samples.windows(2) {
                    assert_eq!(w[1].frame - w[0].frame, step, "{}", path.display());
                    assert!(w[1].metal_produced >= w[0].metal_produced);
                    assert!(w[1].damage_dealt >= w[0].damage_dealt);
                    assert!(w[1].units_produced >= w[0].units_produced);
                }
            }
        }
        assert!(seen > 0, "no replays in {dir}");
    }

    #[test]
    fn parses_winner_line() {
        assert_eq!(
            parse_winners("noise\nWinning Allyteams: 0 2"),
            Some(vec![0, 2])
        );
        assert_eq!(parse_winners("Winning Allyteams:"), Some(vec![]));
        assert_eq!(parse_winners("no such line"), None);
    }

    /// End-to-end check against a real replay + engine (with demotool present).
    /// Ignored by default; run with the paths supplied, e.g.:
    ///   COILBOX_ENGINE_DIR=~/.spring \
    ///   COILBOX_REAL_DEMO=~/.spring/demos/<file>.sdfz \
    ///   cargo test -p tauri-plugin-coilbox-content real_demo -- --ignored --nocapture
    #[test]
    #[ignore]
    fn real_demo() {
        let demo = std::env::var("COILBOX_REAL_DEMO").expect("set COILBOX_REAL_DEMO");
        let engine = std::env::var("COILBOX_ENGINE_DIR").expect("set COILBOX_ENGINE_DIR");
        let info = demo_info(Some(Path::new(&engine)), Path::new(&demo)).unwrap();
        eprintln!(
            "engine={} map={} game={} dur={}s players={} allyteams={} winnersKnown={} winners={:?}",
            info.engine_version,
            info.map_name,
            info.game_type,
            info.duration_sec,
            info.players.len(),
            info.num_ally_teams,
            info.winners_known,
            info.winning_ally_teams,
        );
        for p in &info.players {
            eprintln!(
                "  {} team={:?} ally={:?} side={:?} spec={} won={:?}",
                p.name, p.team, p.ally_team, p.side, p.spectator, p.won
            );
        }
        assert!(!info.map_name.is_empty(), "map name should parse");
        assert!(
            !info.engine_version.is_empty(),
            "engine version should parse"
        );
    }

    #[test]
    fn list_replays_scans_demos_and_replays() {
        let root = std::env::temp_dir().join("coilbox_list_test");
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("demos")).unwrap();
        std::fs::create_dir_all(root.join("replays")).unwrap();
        std::fs::write(root.join("demos").join("a.sdfz"), b"x").unwrap();
        std::fs::write(root.join("replays").join("b.sdf"), b"x").unwrap();
        std::fs::write(root.join("demos").join("notademo.txt"), b"x").unwrap();
        let list = list_replays(&root);
        assert_eq!(list.len(), 2);
        assert!(list.iter().any(|r| r.filename == "a.sdfz"));
        assert!(list.iter().any(|r| r.filename == "b.sdf"));
    }

    /// A root with two real replays and a store path beside it.
    fn stored_fixture(name: &str) -> (PathBuf, PathBuf) {
        let root = std::env::temp_dir().join(name);
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("demos")).unwrap();
        let demo = build_demo(SCRIPT, true);
        std::fs::write(root.join("demos").join("a.sdfz"), &demo).unwrap();
        std::fs::write(root.join("demos").join("b.sdfz"), &demo).unwrap();
        let store = root.join("cache").join("summaries.json");
        (root, store)
    }

    #[test]
    fn a_second_listing_of_an_unchanged_folder_decodes_nothing() {
        let (root, store) = stored_fixture("coilbox_summary_second_test");
        let (first, decoded) = list_replays_stored(&root, Some(&store));
        assert_eq!(decoded, 2);
        let (second, decoded) = list_replays_stored(&root, Some(&store));
        assert_eq!(decoded, 0);
        assert_eq!(second.len(), 2);
        assert_eq!(second[0].map_name, first[0].map_name);
        assert_eq!(
            second[0].map_name.as_deref(),
            Some("Valles Marineris 2.6.1")
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_new_file_is_the_only_one_decoded() {
        let (root, store) = stored_fixture("coilbox_summary_new_test");
        list_replays_stored(&root, Some(&store));
        std::fs::write(root.join("demos").join("c.sdfz"), build_demo(SCRIPT, true)).unwrap();
        let (list, decoded) = list_replays_stored(&root, Some(&store));
        assert_eq!(decoded, 1);
        assert_eq!(list.len(), 3);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_changed_size_or_modified_time_decodes_that_file_again() {
        let (root, store) = stored_fixture("coilbox_summary_changed_test");
        list_replays_stored(&root, Some(&store));
        let a = root.join("demos").join("a.sdfz");
        let mut bytes = build_demo(SCRIPT, true);
        bytes.push(0);
        std::fs::write(&a, bytes).unwrap();
        assert_eq!(list_replays_stored(&root, Some(&store)).1, 1);

        let b = std::fs::File::options()
            .write(true)
            .open(root.join("demos").join("b.sdfz"))
            .unwrap();
        b.set_modified(std::time::SystemTime::now() + Duration::from_secs(60))
            .unwrap();
        assert_eq!(list_replays_stored(&root, Some(&store)).1, 1);
        assert_eq!(list_replays_stored(&root, Some(&store)).1, 0);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_removed_file_is_dropped_from_the_store() {
        let (root, store) = stored_fixture("coilbox_summary_removed_test");
        list_replays_stored(&root, Some(&store));
        std::fs::remove_file(root.join("demos").join("a.sdfz")).unwrap();
        let (list, decoded) = list_replays_stored(&root, Some(&store));
        assert_eq!((list.len(), decoded), (1, 0));
        let kept = load_summaries(&store);
        assert_eq!(kept.entries.len(), 1);
        assert!(kept.entries.keys().all(|k| k.ends_with("b.sdfz")));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_corrupt_or_old_store_is_rebuilt() {
        let (root, store) = stored_fixture("coilbox_summary_corrupt_test");
        std::fs::create_dir_all(store.parent().unwrap()).unwrap();
        std::fs::write(&store, b"not json").unwrap();
        let (list, decoded) = list_replays_stored(&root, Some(&store));
        assert_eq!((list.len(), decoded), (2, 2));
        assert_eq!(list_replays_stored(&root, Some(&store)).1, 0);

        std::fs::write(&store, br#"{"version":0,"entries":{}}"#).unwrap();
        assert_eq!(list_replays_stored(&root, Some(&store)).1, 2);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn the_same_file_name_in_two_folders_is_stored_twice() {
        let (root, store) = stored_fixture("coilbox_summary_collide_test");
        std::fs::create_dir_all(root.join("replays")).unwrap();
        std::fs::write(
            root.join("replays").join("a.sdfz"),
            build_demo(SCRIPT, true),
        )
        .unwrap();
        assert_eq!(list_replays_stored(&root, Some(&store)).1, 3);
        assert_eq!(list_replays_stored(&root, Some(&store)).1, 0);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// The engine writes `demos/` relative to its write dir, and a Recoil release
    /// extracted into `engine/<version>/` is Portable Mode, so that is its own
    /// folder. Measured on a real headless match run out of a staged
    /// `engine/1.0/` (issue #966), which wrote
    /// `engine/1.0/demos/2026-08-07_..._AcidicQuarry 5.17_....sdfz`.
    ///
    /// The fixtures here are real demo files, so a replay only counts when its
    /// header and start-script actually decode out of the engine directory.
    #[test]
    fn a_replay_an_engine_wrote_into_its_own_directory_is_listed() {
        let root = std::env::temp_dir().join("coilbox_engine_demos_test");
        let _ = std::fs::remove_dir_all(&root);
        let demo = build_demo(SCRIPT, true);

        // engine/<version>/, a Recoil install.
        let flat = root.join("engine").join("1.0");
        std::fs::create_dir_all(flat.join("demos")).unwrap();
        std::fs::write(flat.join("spring"), b"x").unwrap();
        std::fs::write(flat.join("demos").join("flat.sdfz"), &demo).unwrap();

        // engine/<platform>/<version>/, the springfiles layout.
        let nested = root.join("engine").join("macos_arm64").join("2.0");
        std::fs::create_dir_all(nested.join("demos")).unwrap();
        std::fs::write(nested.join("spring-headless"), b"x").unwrap();
        std::fs::write(nested.join("demos").join("nested.sdfz"), &demo).unwrap();

        // And the shared root, where a non-Portable-Mode engine writes.
        std::fs::create_dir_all(root.join("demos")).unwrap();
        std::fs::write(root.join("demos").join("shared.sdfz"), &demo).unwrap();

        let list = list_replays(&root);
        let names: Vec<&str> = list.iter().map(|r| r.filename.as_str()).collect();
        assert_eq!(list.len(), 3, "got {names:?}");
        for want in ["flat.sdfz", "nested.sdfz", "shared.sdfz"] {
            let r = list
                .iter()
                .find(|r| r.filename == want)
                .unwrap_or_else(|| panic!("{want} missing from {names:?}"));
            assert_eq!(r.map_name.as_deref(), Some("Valles Marineris 2.6.1"));
        }

        let _ = std::fs::remove_dir_all(&root);
    }

    /// Only a directory that actually holds an engine is a write dir, so a stray
    /// folder under `engine/` is not searched.
    #[test]
    fn a_folder_under_engine_with_no_engine_in_it_is_not_searched() {
        let root = std::env::temp_dir().join("coilbox_engine_demos_stray_test");
        let _ = std::fs::remove_dir_all(&root);
        let stray = root.join("engine").join("leftovers");
        std::fs::create_dir_all(stray.join("demos")).unwrap();
        std::fs::write(stray.join("demos").join("x.sdfz"), build_demo(SCRIPT, true)).unwrap();

        assert_eq!(demo_search_dirs(&root), vec![root.clone()]);
        assert!(list_replays(&root).is_empty());

        let _ = std::fs::remove_dir_all(&root);
    }

    /// A single-folder portable install is both the root and its own engine
    /// directory, so it must not be searched twice.
    #[test]
    fn a_single_folder_install_is_searched_once() {
        let root = std::env::temp_dir().join("coilbox_engine_demos_portable_test");
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("demos")).unwrap();
        std::fs::write(root.join("spring"), b"x").unwrap();
        std::fs::write(
            root.join("demos").join("only.sdfz"),
            build_demo(SCRIPT, true),
        )
        .unwrap();

        assert_eq!(demo_search_dirs(&root), vec![root.clone()]);
        assert_eq!(list_replays(&root).len(), 1);

        let _ = std::fs::remove_dir_all(&root);
    }

    /// A bulk delete preview sizes the batch and removes nothing.
    #[test]
    fn a_bulk_delete_preview_removes_nothing() {
        let dir = std::env::temp_dir().join("coilbox_bulk_delete_preview_test");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let a = dir.join("a.sdfz");
        let b = dir.join("b.sdf");
        std::fs::write(&a, b"1234").unwrap();
        std::fs::write(&b, b"123").unwrap();

        let summary = delete_replays(&[a.clone(), b.clone()], false, None, None, &[]);
        assert!(!summary.applied);
        assert_eq!(summary.deleted, 2);
        assert_eq!(summary.bytes, 7);
        assert!(a.is_file() && b.is_file());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// One bad path is skipped with a reason, and the rest of the batch still goes.
    #[test]
    fn a_bulk_delete_skips_what_it_cannot_take() {
        let dir = std::env::temp_dir().join("coilbox_bulk_delete_apply_test");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let replay = dir.join("keep-me-not.sdfz");
        let other = dir.join("springsettings.cfg");
        std::fs::write(&replay, b"12345").unwrap();
        std::fs::write(&other, b"config").unwrap();

        let summary = delete_replays(
            &[replay.clone(), other.clone(), dir.join("gone.sdf")],
            true,
            None,
            None,
            &[],
        );
        assert!(summary.applied);
        assert_eq!(summary.deleted, 1);
        assert_eq!(summary.bytes, 5);
        assert_eq!(summary.skipped.len(), 2, "{:?}", summary.skipped);
        assert!(summary.skipped[0].contains("not a replay file"));
        assert!(summary.skipped[1].contains("not found"));
        assert!(!replay.exists());
        assert!(other.is_file(), "a non-replay must survive");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A root with an empty replay in its own `demos`, one in an installed
    /// engine's `demos` (the owner's two September files), and a real replay.
    fn unfinished_fixture() -> (tempfile::TempDir, PathBuf, [PathBuf; 3]) {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("root");
        let engine = root.join("engine").join("macos_arm64").join("2.0");
        std::fs::create_dir_all(root.join("demos")).unwrap();
        std::fs::create_dir_all(engine.join("demos")).unwrap();
        std::fs::write(engine.join("spring-headless"), b"x").unwrap();
        let shared = root.join("demos").join("shared.sdfz");
        let inside = engine.join("demos").join("engine.sdfz");
        let real = root.join("demos").join("real.sdfz");
        std::fs::write(&shared, b"").unwrap();
        std::fs::write(&inside, b"").unwrap();
        std::fs::write(&real, build_demo(SCRIPT, true)).unwrap();
        (tmp, root, [shared, inside, real])
    }

    #[test]
    fn an_empty_replay_is_listed_as_unfinished_wherever_it_is_found() {
        let (_tmp, root, _) = unfinished_fixture();
        let list = list_replays(&root);
        let flags: HashMap<&str, bool> = list
            .iter()
            .map(|r| (r.filename.as_str(), r.unfinished))
            .collect();
        assert_eq!(flags.len(), 3);
        assert!(flags["shared.sdfz"]);
        assert!(flags["engine.sdfz"]);
        assert!(!flags["real.sdfz"]);
    }

    #[test]
    fn an_empty_replay_nothing_is_writing_is_deleted_from_either_folder() {
        let (_tmp, root, [shared, inside, real]) = unfinished_fixture();
        let roots = [root];

        let dry = delete_listed_replays(
            &[shared.clone(), inside.clone()],
            false,
            None,
            None,
            &[],
            &roots,
            true,
            false,
        );
        assert_eq!(dry.deleted, 2);
        assert!(shared.is_file() && inside.is_file());

        let done = delete_listed_replays(
            &[shared.clone(), inside.clone()],
            true,
            None,
            None,
            &[],
            &roots,
            true,
            false,
        );
        assert_eq!(
            (done.deleted, done.bytes, done.skipped.len()),
            (dry.deleted, dry.bytes, 0)
        );
        assert!(!shared.exists() && !inside.exists());
        assert!(real.is_file());
    }

    /// The engine writes nothing until its game ends, so a running game's file is
    /// indistinguishable from a dead one.
    #[test]
    fn an_empty_replay_is_left_alone_while_a_game_is_running() {
        let (_tmp, root, [shared, inside, real]) = unfinished_fixture();

        let out = delete_listed_replays(
            &[shared.clone(), inside.clone()],
            true,
            None,
            None,
            &[],
            &[root],
            true,
            true,
        );
        assert_eq!(out.deleted, 0);
        assert_eq!(out.skipped.len(), 2);
        assert!(out.skipped[0].contains("a game is running"));
        assert!(shared.is_file() && inside.is_file() && real.is_file());
    }

    /// A recording that finished between the preview and the delete is a real
    /// replay now.
    #[test]
    fn a_replay_that_finished_since_the_preview_is_not_taken_as_unfinished() {
        let (_tmp, root, [_, _, real]) = unfinished_fixture();

        let out = delete_listed_replays(
            std::slice::from_ref(&real),
            true,
            None,
            None,
            &[],
            &[root],
            true,
            false,
        );
        assert_eq!(out.deleted, 0);
        assert!(out.skipped[0].contains("no longer empty"));
        assert!(real.is_file());
    }

    #[test]
    fn a_replay_outside_the_listed_folders_is_refused() {
        let (tmp, root, _) = unfinished_fixture();
        let elsewhere = tmp.path().join("elsewhere");
        std::fs::create_dir_all(&elsewhere).unwrap();
        let stray = elsewhere.join("stray.sdfz");
        std::fs::write(&stray, b"").unwrap();
        // A spelling that reaches the same stray file through a listed folder.
        let sneaky = root
            .join("demos")
            .join("..")
            .join("..")
            .join("elsewhere")
            .join("stray.sdfz");

        let out = delete_listed_replays(
            &[stray.clone(), sneaky],
            true,
            None,
            None,
            &[],
            &[root],
            false,
            false,
        );
        assert_eq!(out.deleted, 0);
        assert_eq!(out.skipped.len(), 2);
        assert!(stray.is_file());
    }

    /// A root with two engines that both recorded, plus one replay of the root's
    /// own. Names are distinct unless a caller plants a clash.
    fn gather_fixture(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(name);
        let _ = std::fs::remove_dir_all(&root);
        for (dir, file) in [
            ("engine/1.0", "old.sdfz"),
            ("engine/macos_arm64/2.0", "new.sdfz"),
        ] {
            let engine = root.join(dir);
            std::fs::create_dir_all(engine.join("demos")).unwrap();
            std::fs::write(engine.join("spring"), b"x").unwrap();
            std::fs::write(engine.join("demos").join(file), b"replay").unwrap();
        }
        std::fs::create_dir_all(root.join("demos")).unwrap();
        std::fs::write(root.join("demos").join("already.sdfz"), b"replay").unwrap();
        root
    }

    /// A clock far enough ahead of the fixture's files that nothing is inside
    /// the grace window.
    fn later() -> u64 {
        std::time::SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_millis() as u64
            + GATHER_GRACE_MS * 10
    }

    /// A dry run says what would move and moves nothing (issue #971).
    #[test]
    fn a_preview_moves_nothing() {
        let root = gather_fixture("coilbox_gather_preview_test");
        let summary = gather_replays(&root, false, later());
        assert!(!summary.applied);
        assert_eq!(summary.moved, vec!["new.sdfz", "old.sdfz"]);
        assert!(summary.skipped.is_empty(), "{:?}", summary.skipped);
        assert_eq!(summary.bytes, 12);
        assert!(root.join("engine/1.0/demos/old.sdfz").is_file());
        assert!(!root.join("demos/old.sdfz").exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    /// Applying moves each engine's replays into the root, leaving the engine
    /// folders with nothing to lose.
    #[test]
    fn applying_moves_each_engines_replays_into_the_root() {
        let root = gather_fixture("coilbox_gather_apply_test");
        let summary = gather_replays(&root, true, later());
        assert!(summary.applied);
        assert_eq!(summary.moved, vec!["new.sdfz", "old.sdfz"]);
        assert!(root.join("demos/old.sdfz").is_file());
        assert!(root.join("demos/new.sdfz").is_file());
        assert!(!root.join("engine/1.0/demos/old.sdfz").exists());
        // The root's own replay is untouched, and every replay is still listed.
        assert!(root.join("demos/already.sdfz").is_file());
        assert_eq!(list_replays(&root).len(), 3);
        let _ = std::fs::remove_dir_all(&root);
    }

    /// A name already taken in the destination is left alone rather than
    /// overwritten, and the same name in two engines only moves once.
    #[test]
    fn a_name_already_taken_is_left_where_it_is() {
        let root = gather_fixture("coilbox_gather_clash_test");
        std::fs::write(root.join("demos").join("old.sdfz"), b"the original").unwrap();
        std::fs::write(
            root.join("engine/macos_arm64/2.0/demos/new.sdfz"),
            b"replay",
        )
        .unwrap();
        std::fs::write(root.join("engine/1.0/demos/new.sdfz"), b"replay").unwrap();

        let summary = gather_replays(&root, true, later());
        assert_eq!(summary.moved, vec!["new.sdfz"]);
        assert_eq!(summary.skipped.len(), 2, "{:?}", summary.skipped);
        assert!(summary
            .skipped
            .iter()
            .all(|s| s.contains("already in demos")));
        // Neither the original nor the one that could not move was lost.
        assert_eq!(
            std::fs::read(root.join("demos/old.sdfz")).unwrap(),
            b"the original"
        );
        assert!(root.join("engine/1.0/demos/old.sdfz").is_file());
        let _ = std::fs::remove_dir_all(&root);
    }

    /// A replay written moments ago may be a match still recording, so it stays.
    #[test]
    fn a_replay_written_just_now_is_left_alone() {
        let root = gather_fixture("coilbox_gather_recent_test");
        let now = std::time::SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_millis() as u64;
        let summary = gather_replays(&root, true, now);
        assert!(summary.moved.is_empty(), "{:?}", summary.moved);
        assert_eq!(summary.skipped.len(), 2);
        assert!(summary
            .skipped
            .iter()
            .all(|s| s.contains("may still be recording")));
        assert!(root.join("engine/1.0/demos/old.sdfz").is_file());
        let _ = std::fs::remove_dir_all(&root);
    }

    /// A single-folder portable install is its own root, so there is nothing to
    /// gather out of it and nothing to move onto itself.
    #[test]
    fn a_single_folder_install_gathers_nothing() {
        let root = std::env::temp_dir().join("coilbox_gather_portable_test");
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("demos")).unwrap();
        std::fs::write(root.join("spring"), b"x").unwrap();
        std::fs::write(root.join("demos").join("only.sdfz"), b"replay").unwrap();

        let summary = gather_replays(&root, true, later());
        assert!(summary.moved.is_empty());
        assert!(summary.skipped.is_empty());
        assert!(root.join("demos/only.sdfz").is_file());
        let _ = std::fs::remove_dir_all(&root);
    }

    /// A scratch folder holding one dropped replay and an empty library root.
    fn dropped_replay(name: &str, bytes: &[u8]) -> (PathBuf, PathBuf) {
        let base = std::env::temp_dir().join(name);
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("downloads")).unwrap();
        std::fs::create_dir_all(base.join("root")).unwrap();
        let file = base.join("downloads").join("match.sdfz");
        std::fs::write(&file, bytes).unwrap();
        (file, base.join("root"))
    }

    /// A readable replay is offered for the root's `demos/` with what it is.
    #[test]
    fn a_dropped_replay_is_offered_for_demos() {
        let (file, root) = dropped_replay("coilbox_add_offer_test", &build_demo(SCRIPT, true));
        let offer = plan_replay_add(&file, &root, &[]).unwrap();
        assert_eq!(offer.file_name, "match.sdfz");
        assert_eq!(offer.dest_dir, root.join("demos").display().to_string());
        assert!(!offer.map_name.is_empty());
        assert!(offer.in_library.is_none());
        assert!(!root.join("demos").exists(), "planning copies nothing");
    }

    /// A file that is not a replay is refused, by its name or its contents.
    #[test]
    fn a_dropped_non_replay_is_refused() {
        let (file, root) = dropped_replay("coilbox_add_garbage_test", b"not a replay at all");
        let err = plan_replay_add(&file, &root, &[]).unwrap_err();
        assert!(err.contains("not a replay coilbox can read"), "{err}");

        let text = file.with_extension("txt");
        std::fs::write(&text, build_demo(SCRIPT, true)).unwrap();
        assert!(plan_replay_add(&text, &root, &[]).is_err());
        assert!(add_replay(&text, &root).is_err());
    }

    /// A match the library already has is named rather than copied again.
    #[test]
    fn a_dropped_replay_of_a_held_match_names_the_held_one() {
        let (file, root) = dropped_replay("coilbox_add_held_test", &build_demo(SCRIPT, true));
        let id = demo_info(None, &file).unwrap().game_id.unwrap();
        let library = vec![(root.join("demos").join("2026-01-01_mine.sdfz"), id)];
        let offer = plan_replay_add(&file, &root, &library).unwrap();
        assert_eq!(offer.in_library.as_deref(), Some("2026-01-01_mine.sdfz"));
    }

    /// Adding copies the file into `demos/`, leaves the original, and never
    /// replaces a file of the same name.
    #[test]
    fn adding_a_replay_copies_it_and_never_replaces() {
        let bytes = build_demo(SCRIPT, true);
        let (file, root) = dropped_replay("coilbox_add_copy_test", &bytes);
        let dest = add_replay(&file, &root).unwrap();
        assert_eq!(dest, root.join("demos").join("match.sdfz"));
        assert_eq!(std::fs::read(&dest).unwrap(), bytes);
        assert!(file.is_file(), "the original stays");

        std::fs::write(&dest, b"the one already there").unwrap();
        let err = add_replay(&file, &root).unwrap_err();
        assert!(err.contains("already in"), "{err}");
        assert_eq!(std::fs::read(&dest).unwrap(), b"the one already there");
        let err = plan_replay_add(&file, &root, &[]).unwrap_err();
        assert!(err.contains("already in"), "{err}");
    }

    /// Write an executable `/bin/sh` script standing in for demotool.
    #[cfg(unix)]
    fn fake_demotool(name: &str, body: &str) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join("coilbox_demotool_test");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(name);
        std::fs::write(&path, format!("#!/bin/sh\n{body}")).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path
    }

    /// A real `--teamstats` run on a 40 minute game prints past the 64 KB pipe
    /// buffer, and the winners are on the last line. Reading only after the child
    /// exits deadlocks, because the child cannot exit until someone reads.
    #[test]
    #[cfg(unix)]
    fn run_demotool_reads_more_than_the_pipe_buffer() {
        let bin = fake_demotool(
            "chatty",
            "i=0\n\
             while [ $i -lt 4000 ]; do\n\
             echo 'Team 0 stat line padded out to look like a teamstats block'\n\
             i=$((i+1))\n\
             done\n\
             echo 'Winning Allyteams: 1'\n",
        );
        let out = run_demotool(
            &bin,
            Path::new("unused.sdfz"),
            "--teamstats",
            Duration::from_secs(10),
        )
        .expect("demotool should finish");
        assert!(
            out.len() > 200_000,
            "expected a big dump, got {}",
            out.len()
        );
        assert_eq!(parse_winners(&out), Some(vec![1]));
    }

    /// A demotool that never exits is still given up on.
    #[test]
    #[cfg(unix)]
    fn run_demotool_times_out_on_a_hanging_child() {
        let bin = fake_demotool("hangs", "sleep 30\n");
        let start = Instant::now();
        let err = run_demotool(
            &bin,
            Path::new("unused.sdfz"),
            "--teamstats",
            Duration::from_millis(200),
        )
        .expect_err("a hanging demotool should time out");
        assert!(err.contains("timed out"), "unexpected error: {err}");
        assert!(start.elapsed() < Duration::from_secs(5));
    }

    // ---- demo_info routing: trailer first, demotool only as a fallback -----

    /// Plant a fake `demotool` at the exact path `resolve_demotool` looks for
    /// inside an engine dir, so `demo_info` can find (or be proven not to
    /// reach for) it without touching `DEMOTOOL_BIN`, which is process-global
    /// and would race with any test running in parallel.
    #[cfg(unix)]
    fn plant_demotool(engine_dir: &Path, body: &str) {
        use std::os::unix::fs::PermissionsExt;
        std::fs::create_dir_all(engine_dir).unwrap();
        let path = engine_dir.join(format!("demotool{}", std::env::consts::EXE_SUFFIX));
        std::fs::write(&path, format!("#!/bin/sh\n{body}")).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    /// A trailer that validates answers on its own. Proven by planting a
    /// `demotool` that would report a different winner and leave a marker
    /// file if it ran: neither shows up, so the answer came from the seek and
    /// struct read, not a subprocess.
    #[test]
    #[cfg(unix)]
    fn demo_info_answers_from_the_trailer_without_touching_demotool() {
        let engine = std::env::temp_dir().join("coilbox_demo_info_trailer_only_test");
        let _ = std::fs::remove_dir_all(&engine);
        let marker = engine.join("called.marker");
        plant_demotool(
            &engine,
            &format!(
                "touch '{}'\necho 'Winning Allyteams: 9'\n",
                marker.display()
            ),
        );

        let f = DemoFixture {
            winning_ally_teams: vec![1],
            team_samples: vec![Vec::new(), Vec::new()],
            ..Default::default()
        };
        let demo = write_tmp("trailer-only.sdfz", &f.gzipped());

        let info = demo_info(Some(&engine), &demo).unwrap();
        assert!(info.winners_known);
        assert_eq!(info.winning_ally_teams, vec![1]);
        assert!(
            !marker.exists(),
            "a valid trailer must not shell out to demotool"
        );

        let _ = std::fs::remove_dir_all(&engine);
    }

    /// A header the trailer decoder refuses (version 6, a future engine) falls
    /// back to `demotool`. The demotool script reports a winner the fixture's
    /// own (unreadable) trailer does not carry, so the only way it can show up
    /// is through the fallback.
    #[test]
    #[cfg(unix)]
    fn demo_info_falls_back_to_demotool_when_the_trailer_is_refused() {
        let engine = std::env::temp_dir().join("coilbox_demo_info_fallback_test");
        let _ = std::fs::remove_dir_all(&engine);
        let marker = engine.join("called.marker");
        plant_demotool(
            &engine,
            &format!(
                "touch '{}'\necho 'Winning Allyteams: 2'\n",
                marker.display()
            ),
        );

        let f = DemoFixture {
            version: 6,
            winning_ally_teams: vec![1],
            team_samples: vec![series(3), series(3)],
            ..Default::default()
        };
        let demo = write_tmp("fallback.sdfz", &f.gzipped());
        assert!(
            read_trailer(&demo).is_err(),
            "the fixture must actually be a refusal case"
        );

        let info = demo_info(Some(&engine), &demo).unwrap();
        assert!(marker.exists(), "a refused trailer must ask demotool");
        assert!(info.winners_known);
        assert_eq!(info.winning_ally_teams, vec![2]);

        let _ = std::fs::remove_dir_all(&engine);
    }

    /// A machine with no engine installed still reads a replay's engine
    /// version, game and map (#3403). Only a winner `demotool` would have
    /// supplied is absent, and it reads as unknown, not as a result.
    #[test]
    fn demo_info_reads_header_and_script_with_no_engine() {
        let f = DemoFixture {
            winning_ally_teams: vec![1],
            team_samples: vec![Vec::new(), Vec::new()],
            ..Default::default()
        };
        let demo = write_tmp("no-engine.sdfz", &f.gzipped());
        let info = demo_info(None, &demo).unwrap();
        assert_eq!(info.engine_version, "105.1.2 TEST");
        assert_eq!(info.game_type, "Beyond All Reason test-30018");
        assert_eq!(info.map_name, "Valles Marineris 2.6.1");
        assert_eq!(
            info.winning_ally_teams,
            vec![1],
            "the trailer needs no engine"
        );
    }

    /// The detail path carries where each team started (#1146). A team in the
    /// stream that the script does not declare is dropped, and the stats
    /// ingest's decode leaves the field empty because it never walks the stream.
    #[test]
    fn demo_info_carries_where_each_team_started() {
        let stream = Packets::default()
            .start_pos(0, 0, 0, [10.0, 0.0, 20.0])
            .start_pos(0, 0, 1, [724.0, 3.0, 800.0])
            .start_pos(255, 1, 1, [4000.0, 0.0, 5000.0])
            .start_pos(255, 9, 1, [1.0, 1.0, 1.0])
            .keyframe(0)
            .start_pos(0, 0, 0, [7.0, 7.0, 7.0])
            .bytes();
        let demo = write_tmp(
            "start-positions.sdfz",
            &fixture_with_stream(stream).gzipped(),
        );
        let info = demo_info(None, &demo).unwrap();
        let got: Vec<_> = info
            .start_positions
            .iter()
            .map(|p| (p.team, p.x, p.y, p.z))
            .collect();
        assert_eq!(got, vec![(0, 724.0, 3.0, 800.0), (1, 4000.0, 0.0, 5000.0)]);

        let json = serde_json::to_value(&info).unwrap();
        assert_eq!(json["startPositions"][0]["team"], 0);
        assert_eq!(json["startPositions"][1]["z"], 5000.0);

        let (stats, _) = demo_info_for_stats(Path::new("/no/such/engine"), &demo).unwrap();
        assert!(stats.start_positions.is_empty());
        assert!(decode_native(&demo).unwrap().start_positions.is_empty());
    }

    /// The read stops early, so a pregame longer than the first read has to be
    /// read on, in a plain file and a gzipped one.
    #[test]
    fn a_pregame_longer_than_the_first_read_is_read_to_its_end() {
        let mut p = Packets::default();
        for i in 0..30_000 {
            p = p.start_pos(0, 0, 0, [i as f32, 0.0, 1.0]);
        }
        let stream = p.start_pos(0, 0, 1, [123.0, 4.0, 5.0]).keyframe(0).bytes();
        assert!(stream.len() > 2 * 256 * 1024);
        for (name, bytes) in [
            (
                "long-pregame.sdf",
                fixture_with_stream(stream.clone()).bytes(),
            ),
            ("long-pregame.sdfz", fixture_with_stream(stream).gzipped()),
        ] {
            let demo = write_tmp(name, &bytes);
            let info = demo_info(None, &demo).unwrap();
            assert_eq!(info.start_positions.len(), 1, "{name}");
            assert_eq!(info.start_positions[0].x, 123.0, "{name}");
        }
    }

    /// A recording with no stream, and one in a layout the walk refuses, still
    /// decode, with no positions and no key in the JSON.
    #[test]
    fn demo_info_without_a_readable_stream_has_no_start_positions() {
        let demo = write_tmp("no-stream.sdfz", &fixture_with_stream(Vec::new()).gzipped());
        let info = demo_info(None, &demo).unwrap();
        assert!(info.start_positions.is_empty());
        assert!(serde_json::to_value(&info)
            .unwrap()
            .get("startPositions")
            .is_none());
        assert_eq!(info.map_name, "Valles Marineris 2.6.1");
    }

    /// With no engine, a refused trailer has no `demotool` to fall back to, so
    /// the winner is unknown while the header and script still read.
    #[test]
    fn demo_info_with_no_engine_and_a_refused_trailer_has_no_winner() {
        let f = DemoFixture {
            version: 6,
            winning_ally_teams: vec![1],
            team_samples: vec![series(3), series(3)],
            ..Default::default()
        };
        let demo = write_tmp("no-engine-refused.sdfz", &f.gzipped());
        assert!(read_trailer(&demo).is_err());
        let info = demo_info(None, &demo).unwrap();
        assert_eq!(info.map_name, "Valles Marineris 2.6.1");
        assert!(!info.winners_known);
    }

    /// An aborted recording (no game over recorded in the header) has no
    /// winners to read from either source, and that must not read as a loss
    /// for every seated player.
    #[test]
    fn demo_info_reports_no_winner_for_an_aborted_recording() {
        let engine = std::env::temp_dir().join("coilbox_demo_info_aborted_test");
        let demo = write_tmp("aborted.sdfz", &DemoFixture::default().gzipped());

        let info = demo_info(Some(&engine), &demo).unwrap();
        assert!(!info.winners_known);
        assert!(info.winning_ally_teams.is_empty());
        assert!(
            info.players.iter().all(|p| p.won.is_none()),
            "no seated player may be recorded as having lost an unfinished game"
        );
    }

    /// The roster row a player reads their APM off, end to end: a file on disk,
    /// through `demo_info`, with no engine folder and no demotool.
    ///
    /// 163 commands over a 490 second match is 19.96 a minute, which is the
    /// figure the real `Greenhaven` replay gives. Written out rather than
    /// recomputed from the same two numbers the code divides.
    #[test]
    fn a_roster_row_carries_the_players_actions_per_minute() {
        let f = DemoFixture {
            winning_ally_teams: vec![0],
            player_stats: vec![
                [163, 141, 416_476, 493, 277],
                [194, 230, 227_928, 364, 462],
                [3, 0, 51_204, 12, 4],
            ],
            team_samples: vec![series(34), series(34)],
            game_time: 490,
            ..Default::default()
        };
        let demo = write_tmp("apm.sdfz", &f.gzipped());
        let info = demo_info(None, &demo).unwrap();

        let alice = info.players.iter().find(|p| p.name == "Alice").unwrap();
        assert_eq!(alice.stats.unwrap().num_commands, 163);
        assert_eq!(alice.stats.unwrap().unit_commands, 141);
        assert!(
            (alice.apm.unwrap() - 19.96).abs() < 0.01,
            "got {:?}",
            alice.apm
        );

        let bob = info.players.iter().find(|p| p.name == "Bob").unwrap();
        assert_eq!(bob.stats.unwrap().mouse_pixels, 227_928);
        assert!((bob.apm.unwrap() - 23.75).abs() < 0.01, "got {:?}", bob.apm);

        // The frontend reads these off camelCase keys.
        let js = serde_json::to_string(&info).unwrap();
        assert!(js.contains("\"numCommands\":163"), "{js}");
        assert!(js.contains("\"keyPresses\":277"), "{js}");
    }

    /// Issue #1190 as the player meets it: a finished match whose statistics
    /// were never recorded offers no figure at all, rather than a junk one or a
    /// zero that reads as somebody who did nothing.
    #[test]
    fn a_match_with_no_recorded_statistics_offers_no_apm() {
        let f = DemoFixture {
            winning_ally_teams: vec![1],
            player_stats: vec![[-335_216_640, 1_863_057_408, 889_389_056, 0, 32_767]; 3],
            team_samples: vec![Vec::new(); 9],
            game_time: 490,
            ..Default::default()
        };
        let demo = write_tmp("uninitialised.sdfz", &f.gzipped());
        let info = demo_info(None, &demo).unwrap();

        assert!(info.winners_known, "the winner is still readable");
        assert!(
            info.players.iter().all(|p| p.apm.is_none()),
            "uninitialised memory must not reach a roster row"
        );
        assert!(info.players.iter().all(|p| p.stats.is_none()));
        let js = serde_json::to_string(&info).unwrap();
        assert!(!js.contains("numCommands"), "{js}");
        assert!(!js.contains("\"apm\""), "{js}");
    }

    /// The statistics are indexed by the `[playerN]` id, not by where the seat
    /// happens to sit in the script. A real recording writes its sections in no
    /// particular order, so the two differ.
    #[test]
    fn player_statistics_follow_the_player_id_not_the_script_order() {
        let script = "[game]\n{\n\
            mapname=Valles Marineris 2.6.1;\n\
            gametype=Beyond All Reason test-30018;\n\
            [player2]\n{\nname=Third;\nteam=0;\nspectator=0;\n}\n\
            [player0]\n{\nname=First;\nteam=0;\nspectator=0;\n}\n\
            [player1]\n{\nname=Second;\nteam=1;\nspectator=0;\n}\n\
            [team0]\n{\nallyteam=0;\nside=Armada;\n}\n\
            [team1]\n{\nallyteam=1;\nside=Cortex;\n}\n}\n";
        let f = DemoFixture {
            script: script.into(),
            winning_ally_teams: vec![0],
            player_stats: vec![[100, 0, 0, 0, 0], [200, 0, 0, 0, 0], [300, 0, 0, 0, 0]],
            team_samples: vec![series(2), series(2)],
            game_time: 60,
            ..Default::default()
        };
        let demo = write_tmp("player_ids.sdfz", &f.gzipped());
        let info = demo_info(None, &demo).unwrap();
        let commands = |name: &str| {
            info.players
                .iter()
                .find(|p| p.name == name)
                .unwrap()
                .stats
                .unwrap()
                .num_commands
        };
        assert_eq!(commands("First"), 100);
        assert_eq!(commands("Second"), 200);
        assert_eq!(commands("Third"), 300);
    }

    /// A match with no measured duration has no actions per minute, rather than
    /// a division that lands on infinity.
    #[test]
    fn actions_per_minute_over_no_duration_has_no_answer() {
        assert_eq!(apm(120, 60), Some(120.0));
        assert_eq!(apm(0, 60), Some(0.0));
        assert_eq!(apm(120, 0), None);
    }

    #[test]
    fn parse_skill_reads_leading_number() {
        assert_eq!(parse_skill("[25.0]"), Some(25.0));
        assert_eq!(parse_skill("(30.5)"), Some(30.5));
        assert_eq!(parse_skill("[µ=12.3, σ=8.3]"), Some(12.3));
        assert_eq!(parse_skill(""), None);
        assert_eq!(parse_skill("n/a"), None);
    }

    #[test]
    fn skill_stats_over_nonspectators() {
        let game = find_game(&parse_tdf(SCRIPT));
        let info = build_demo_info(
            RawDemo {
                engine_version: String::new(),
                game_id: String::new(),
                unix_time: 0,
                game_time: 0,
                wallclock: 0,
                team_stat_period_sec: 0,
                game_over: true,
                script: SCRIPT.to_string(),
            },
            &game,
            None,
            None,
        );
        // Only Alice has a skill ([25.0]); Bob has none, Specs is a spectator.
        let (min, avg, max) = skill_stats(&info.players);
        assert_eq!(min, Some(25.0));
        assert_eq!(avg, Some(25.0));
        assert_eq!(max, Some(25.0));
    }

    #[test]
    fn build_demo_info_reads_modoptions() {
        let game = find_game(&parse_tdf(SCRIPT));
        let info = build_demo_info(
            RawDemo {
                engine_version: String::new(),
                game_id: String::new(),
                unix_time: 0,
                game_time: 0,
                wallclock: 0,
                team_stat_period_sec: 0,
                game_over: true,
                script: SCRIPT.to_string(),
            },
            &game,
            None,
            None,
        );
        assert_eq!(
            info.mod_options.get("zombies").map(String::as_str),
            Some("disabled")
        );
        assert_eq!(
            info.mod_options.get("emptyval").map(String::as_str),
            Some("")
        );
        assert_eq!(info.mod_options.len(), 2);
        assert!(info.map_options.is_empty());
    }

    /// Zero-K writes `startboxes=return { };` into its modoptions. A value runs to
    /// its `;` as in the engine's parser, so the `}` in it does not close the
    /// section and leave the game's own keys outside `[game]`.
    #[test]
    fn a_brace_inside_a_value_does_not_close_its_section() {
        let script = "[game]\n{\n[modoptions]\n{\nstartboxes=return { };\n}\n\
            gametype=Zero-K v1.14.10.3;\nmapname=Supreme Strait v1.3;\n}\n";
        assert_eq!(
            script_map_and_game(script),
            (
                Some("Supreme Strait v1.3".to_string()),
                Some("Zero-K v1.14.10.3".to_string())
            )
        );
        let game = find_game(&parse_tdf(script));
        assert_eq!(
            game.child("modoptions").and_then(|m| m.get("startboxes")),
            Some("return { }")
        );
    }

    /// Zero-K writes no `rgbcolor`, and the engine then colours a team from its
    /// default palette by the team's number in the script.
    #[test]
    fn a_team_with_no_colour_takes_the_engines_default() {
        let script = "[game]\n{\n\
            [player0]\n{\nname=A;\nteam=1;\n}\n\
            [ai0]\n{\nname=Bot;\nteam=12;\n}\n\
            [team1]\n{\nallyteam=0;\n}\n\
            [team12]\n{\nallyteam=1;\n}\n\
            [team3]\n{\nallyteam=1;\nrgbcolor=0.5 0.25 1;\n}\n\
            [allyteam0]\n{\n}\n[allyteam1]\n{\n}\n}\n";
        let game = find_game(&parse_tdf(script));
        let info = build_demo_info(
            RawDemo {
                engine_version: String::new(),
                game_id: String::new(),
                unix_time: 0,
                game_time: 0,
                wallclock: 0,
                team_stat_period_sec: 0,
                game_over: true,
                script: script.to_string(),
            },
            &game,
            None,
            None,
        );
        let red = [200.0 / 255.0, 0.0, 0.0];
        let white = [1.0, 1.0, 1.0];
        assert_eq!(info.players[0].rgb_color, Some(red));
        // Team 12 wraps round the ten colours to the third.
        assert_eq!(info.ais[0].rgb_color, Some(white));
        assert_eq!(info.ally_teams[0].color, Some(red));
    }

    #[test]
    fn build_demo_info_reads_mapoptions() {
        let script = "[game]\n{\nmapname=BlockFort v1;\n\
            [modoptions]\n{\nzombies=disabled;\n}\n\
            [mapoptions]\n{\nfog=1;\nextractorradius=150;\n}\n}\n";
        let game = find_game(&parse_tdf(script));
        let info = build_demo_info(
            RawDemo {
                engine_version: String::new(),
                game_id: String::new(),
                unix_time: 0,
                game_time: 0,
                wallclock: 0,
                team_stat_period_sec: 0,
                game_over: true,
                script: script.to_string(),
            },
            &game,
            None,
            None,
        );
        assert_eq!(
            info.map_options.get("extractorradius").map(String::as_str),
            Some("150")
        );
        assert_eq!(info.map_options.get("fog").map(String::as_str), Some("1"));
        assert_eq!(info.map_options.len(), 2);
        assert_eq!(info.mod_options.len(), 1);
    }

    #[test]
    fn replace_gametype_swaps_only_the_value() {
        let s = "[game]\n{\ngametype=Old Name-123;\nmapname=Foo;\n}\n";
        let out = replace_gametype(s, "New Build").unwrap();
        assert!(out.contains("gametype=New Build;"));
        assert!(out.contains("mapname=Foo;"));
        assert!(!out.contains("Old Name-123"));
        // Also handle the generated-script capitalisation (`GameType`).
        assert!(replace_gametype("[GAME]{GameType=x;}", "y")
            .unwrap()
            .contains("GameType=y;"));
        // No key -> error, not a silent no-op.
        assert!(replace_gametype("[game]{mapname=x;}", "y").is_err());
    }

    #[test]
    fn rewrite_redirects_gametype_and_never_touches_source() {
        // A fake later packet we expect to survive verbatim.
        let tail: &[u8] = b"\x00\x01\x02DEMO-STREAM-TAIL\xff\xfe";
        let demo = DemoFixture {
            script: SCRIPT.into(),
            stream: retarget::fixture::stream_with_game_data(SCRIPT, tail),
            winning_ally_teams: vec![1],
            team_samples: vec![Vec::new(), Vec::new()],
            ..Default::default()
        }
        .bytes();
        let src = write_tmp("jb_src.sdf", &demo);
        let before = std::fs::read(&src).unwrap();

        let dst = rewrite_demo(&src, "Beyond All Reason LOCAL-GIT", None).unwrap();
        assert_ne!(dst, src);
        // Source is byte-for-byte untouched.
        assert_eq!(std::fs::read(&src).unwrap(), before);

        let out = std::fs::read(&dst).unwrap(); // raw .sdf, no gzip
        let hs = i32::from_le_bytes(
            out[OFF_HEADER_SIZE..OFF_HEADER_SIZE + 4]
                .try_into()
                .unwrap(),
        ) as usize;
        let ss = i32::from_le_bytes(
            out[OFF_SCRIPT_SIZE..OFF_SCRIPT_SIZE + 4]
                .try_into()
                .unwrap(),
        ) as usize;
        let script = std::str::from_utf8(&out[hs..hs + ss]).unwrap();
        assert!(script.contains("gametype=Beyond All Reason LOCAL-GIT;"));
        // The gametype line itself no longer names the original build...
        let gt_line = script.lines().find(|l| l.starts_with("gametype=")).unwrap();
        assert!(!gt_line.contains("test-30018"));
        // ...but the remix marker records where it came from + its origin file.
        assert!(script.contains("[coilbox]"));
        assert!(script.contains("source=Beyond All Reason test-30018;"));
        assert!(script.contains("origin=jb_src.sdf;"));
        assert!(script.contains("mapname=Valles Marineris 2.6.1")); // map untouched

        // The packet the engine loads the game from names the new game too, and
        // carries no marker (issue #3861).
        assert_eq!(
            retarget::packet_game_of(&dst).as_deref(),
            Some("Beyond All Reason LOCAL-GIT")
        );
        // Every later packet and the trailer are copied as they are.
        assert_eq!(&out[out.len() - 2..], &before[before.len() - 2..]);
        assert!(out.windows(tail.len()).any(|w| w == tail));
        assert_eq!(
            decode_trailer(&out).unwrap(),
            decode_trailer(&before).unwrap()
        );

        // Re-reading detects the remix, its source gametype, and its origin file.
        let game = find_game(&parse_tdf(script));
        let m = read_remix_marker(&game);
        assert!(m.remixed);
        assert_eq!(m.source.as_deref(), Some("Beyond All Reason test-30018"));
        assert_eq!(m.origin.as_deref(), Some("jb_src.sdf"));

        // End-to-end: the decoded DemoInfo carries the fields the UI reads, and they
        // serialize with the camelCase keys the frontend expects.
        let raw = read_header_and_script(&dst).unwrap();
        let info = build_demo_info(raw, &game, None, None);
        assert!(info.remixed);
        assert_eq!(info.origin_filename.as_deref(), Some("jb_src.sdf"));
        let js = serde_json::to_string(&info).unwrap();
        assert!(js.contains("\"remixed\":true"), "{js}");
        assert!(js.contains("\"originFilename\":\"jb_src.sdf\""), "{js}");

        let _ = std::fs::remove_file(&dst);
    }

    #[test]
    fn a_remix_sent_its_lua_messages_as_the_game_it_was_recorded_on() {
        let plain = "[game]\n{\ngametype=Old Game 1;\nmapname=M;\n}\n";
        assert_eq!(recorded_game(plain.as_bytes()), "Old Game 1");
        let remix = inject_remix_marker(
            &replace_gametype(plain, "New Game 2").unwrap(),
            "Old Game 1",
            "orig.sdfz",
        );
        assert_eq!(recorded_game(remix.as_bytes()), "Old Game 1");
        assert_eq!(recorded_game(b"[game]{mapname=M;}"), "");
    }

    #[test]
    fn remix_marker_is_not_duplicated_on_re_stamp() {
        let s = "[game]\n{\ngametype=A;\nmapname=M;\n}\n";
        let once = inject_remix_marker(s, "A", "one.sdfz");
        let twice = inject_remix_marker(&once, "B", "two.sdfz");
        assert_eq!(twice.matches("[coilbox]").count(), 1);
        let m = read_remix_marker(&find_game(&parse_tdf(&twice)));
        assert!(m.remixed);
        assert_eq!(m.source.as_deref(), Some("B"));
        assert_eq!(m.origin.as_deref(), Some("two.sdfz"));
        // Non-remixed scripts read as not-remixed.
        assert_eq!(
            read_remix_marker(&find_game(&parse_tdf(s))),
            RemixMarker::default()
        );
    }

    #[test]
    fn rewrite_refuses_to_remix_a_remix() {
        // A demo whose script already carries the remix marker.
        let script = inject_remix_marker(SCRIPT, "Beyond All Reason test-30018", "orig.sdfz");
        let src = write_tmp("already.remix.sdf", &build_demo(&script, false));
        let err = rewrite_demo(&src, "Some Other Build", None).unwrap_err();
        assert!(err.contains("already a remix"), "got: {err}");
    }

    #[test]
    fn rewrite_stamps_engine_version_and_round_trips_gzip() {
        let src = write_tmp("jb_ver.sdfz", &build_demo(SCRIPT, true));
        let dst = rewrite_demo(&src, "Some Game 1.0", Some("2025.06.19")).unwrap();
        // dst is gzip (.sdfz) and re-reads cleanly with the new fields.
        let raw = read_header_and_script(&dst).unwrap();
        assert_eq!(raw.engine_version, "2025.06.19");
        assert!(raw.script.contains("gametype=Some Game 1.0;"));
        let _ = std::fs::remove_file(&dst);
    }

    /// The trailer is found from `demoStreamSize`, so a remix that wrote a packet
    /// of another length and left the size alone would decode other bytes.
    #[test]
    fn a_remix_keeps_its_stream_size_and_trailer_right_whatever_the_new_name_length() {
        let f = DemoFixture {
            script: SCRIPT.into(),
            stream: retarget::fixture::stream_with_game_data(SCRIPT, b"later packets"),
            winning_ally_teams: vec![1],
            team_samples: vec![Vec::new(), Vec::new()],
            ..Default::default()
        };
        let original = f.bytes();
        let src = write_tmp("remix_sizes.sdf", &original);

        for name in [
            "G",
            "A game with a very much longer name than the first 99.9",
        ] {
            let dst = rewrite_demo(&src, name, None).unwrap();
            let out = std::fs::read(&dst).unwrap();
            let header = i32_at(&out, OFF_HEADER_SIZE).unwrap() as usize;
            let script = i32_at(&out, OFF_SCRIPT_SIZE).unwrap() as usize;
            let stream = i32_at(&out, OFF_DEMO_STREAM_SIZE).unwrap() as usize;
            let trailer_at = header + script + stream;
            assert_eq!(
                &out[trailer_at..trailer_at + 1],
                &[1],
                "the winner is where the header says the trailer starts"
            );
            assert_eq!(
                decode_trailer(&out).unwrap(),
                decode_trailer(&original).unwrap()
            );
            let _ = std::fs::remove_file(&dst);
        }
    }

    /// A remix made before issue #3861 has the original game in its first
    /// packet. The engine plays it on that game, so the list says so.
    #[test]
    fn a_remix_whose_packet_names_another_game_than_its_header_is_flagged() {
        let header_script = inject_remix_marker(
            &replace_gametype(SCRIPT, "Balanced Annihilation V15.9.8").unwrap(),
            "Beyond All Reason test-30018",
            "orig.sdfz",
        );
        let old = DemoFixture {
            script: header_script,
            stream: retarget::fixture::stream_with_game_data(SCRIPT, &[]),
            team_samples: vec![Vec::new(), Vec::new()],
            ..Default::default()
        };
        let path = write_tmp("old_remix.sdf", &old.bytes());
        let info = decode_native(&path).unwrap();
        assert!(info.remixed);
        assert!(info.stale_remix);
        assert_eq!(info.game_type, "Balanced Annihilation V15.9.8");
        assert_eq!(
            info.source_gametype.as_deref(),
            Some("Beyond All Reason test-30018")
        );
    }

    #[test]
    fn a_remix_made_now_and_an_ordinary_replay_are_not_flagged() {
        let src = write_tmp("fresh_remix_src.sdf", &build_demo(SCRIPT, false));
        let dst = rewrite_demo(&src, "Some Game 1.0", None).unwrap();
        let info = decode_native(&dst).unwrap();
        assert!(info.remixed);
        assert!(!info.stale_remix);
        assert!(!decode_native(&src).unwrap().stale_remix);
        let _ = std::fs::remove_file(&dst);
    }

    /// A remix has to name the game the engine will load, or it is no remix.
    #[test]
    fn a_replay_with_no_game_data_packet_cannot_be_remixed() {
        let f = DemoFixture {
            script: SCRIPT.into(),
            team_samples: vec![Vec::new(), Vec::new()],
            ..Default::default()
        };
        let src = write_tmp("no_packet.sdf", &f.bytes());
        assert!(rewrite_demo(&src, "Some Game 1.0", None).is_err());
    }

    /// Remixes an older coilbox made, read and never written. Set
    /// `COILBOX_OLD_REMIXES` to their paths, separated the way `PATH` is.
    #[test]
    #[ignore = "needs remixes made before issue #3861"]
    fn a_remix_an_older_coilbox_made_is_flagged() {
        let Some(paths) = std::env::var_os("COILBOX_OLD_REMIXES") else {
            eprintln!("did nothing: set COILBOX_OLD_REMIXES to run it");
            return;
        };
        for path in std::env::split_paths(&paths) {
            let info = decode_native(&path).unwrap();
            eprintln!(
                "{}: header {:?}, packet {:?}, stale {}",
                path.display(),
                info.game_type,
                retarget::packet_game_of(&path),
                info.stale_remix
            );
            assert!(info.remixed && info.stale_remix, "{}", path.display());
        }
    }

    /// A real engine loading a real remix, to see which game it says it loaded.
    ///
    /// Reads what to run from the environment and does nothing without it:
    ///
    /// - `COILBOX_REMIX_REPLAY`: a replay.
    /// - `COILBOX_REMIX_GAMETYPE`: the name of an installed game to remix it to.
    /// - `COILBOX_REMIX_ENGINE_DIR`: a copy of an engine folder in scratch.
    /// - `COILBOX_REMIX_DATA_DIRS`: scratch data folders holding that game and
    ///   the replay's map, separated the way `SPRING_DATADIR` is.
    /// - `COILBOX_REMIX_TIMEOUT_SECS`: how long the engine may run.
    ///
    /// The replay is copied into a temporary folder and the remix written
    /// beside the copy. The engine gets a write folder and a `--config` file
    /// in that folder too, so nothing of the player's is read or written.
    #[test]
    #[ignore = "needs an engine copy, two installed games, a map and a replay"]
    fn a_real_engine_plays_a_remix_on_the_game_it_was_remixed_to() {
        let var = |name: &str| std::env::var(name).ok().filter(|v| !v.is_empty());
        let (Some(replay), Some(gametype), Some(engine_dir), Some(data_dirs), Some(timeout)) = (
            var("COILBOX_REMIX_REPLAY"),
            var("COILBOX_REMIX_GAMETYPE"),
            var("COILBOX_REMIX_ENGINE_DIR"),
            var("COILBOX_REMIX_DATA_DIRS"),
            var("COILBOX_REMIX_TIMEOUT_SECS"),
        ) else {
            eprintln!(
                "did nothing: set COILBOX_REMIX_REPLAY, COILBOX_REMIX_GAMETYPE, \
                 COILBOX_REMIX_ENGINE_DIR, COILBOX_REMIX_DATA_DIRS and \
                 COILBOX_REMIX_TIMEOUT_SECS to run it"
            );
            return;
        };
        let scratch = tempfile::tempdir().unwrap();
        let copy = scratch.path().join("replay.sdfz");
        std::fs::copy(&replay, &copy).unwrap();
        let remix = rewrite_demo(&copy, &gametype, None).unwrap();
        let engine_dir = PathBuf::from(engine_dir);
        let data_dirs: Vec<PathBuf> = data_dirs
            .split(coilbox_proc::DATADIR_SEP)
            .map(PathBuf::from)
            .collect();
        let log = scratch.path().join("engine.log");

        analysis::launch::run_headless(
            &analysis::launch::Launch {
                engine: &analysis::launch::headless_binary(&engine_dir),
                demo: &remix,
                write_dir: &scratch.path().join("write"),
                config: &scratch.path().join("engine.cfg"),
                pid_file: &scratch.path().join(analysis::launch::PID_FILE),
                data_dirs: &data_dirs,
                log: &log,
                timeout: Duration::from_secs(timeout.parse().expect("seconds")),
                on_poll: &|| {},
            },
            &analysis::launch::RunControl::default(),
        )
        .expect("the run");

        let output = std::fs::read_to_string(&log).unwrap_or_default();
        let line = output
            .lines()
            .find(|l| l.contains("using game"))
            .unwrap_or_else(|| panic!("the engine never named a game:\n{output}"));
        eprintln!("{line}");
        assert!(
            line.contains(&format!("using game \"{gametype}\"")),
            "{line}"
        );
    }

    // ---- the chat log, from the stream walk ------------------------------------

    fn chat_of(name: &str, f: DemoFixture) -> DemoChat {
        demo_chat(&write_tmp(name, &f.bytes())).unwrap()
    }

    #[test]
    fn chat_has_a_frame_a_name_and_a_destination() {
        let c = chat_of(
            "chat_normal.sdf",
            fixture_with_stream(short_match().bytes()),
        );
        assert!(!c.incomplete);
        assert_eq!(c.messages.len(), 1);
        let m = &c.messages[0];
        assert_eq!(m.frame, 1);
        assert_eq!(m.player, 1);
        assert_eq!(m.player_name.as_deref(), Some("Bob"));
        assert_eq!(m.dest, Some(ChatDest::Everyone));
        assert_eq!(m.text, "gg");
        assert!(!m.system);
    }

    #[test]
    fn the_chat_read_carries_the_awards_of_a_beyond_all_reason_replay() {
        let s = Packets::default()
            .keyframe(0)
            .lua_msg(0, 100, 0, b"\xa12:97270")
            .lua_msg(1, 100, 0, b"\xa12:97270");
        let script = "[game]\n{\ngametype=Beyond All Reason test-1;\n}\n";
        let mut f = fixture_with_stream(s.bytes());
        f.script = script.to_string();
        let c = chat_of("chat_awards.sdf", f);
        assert_eq!(c.awards.len(), 1);
        assert_eq!(c.awards[0].places[0].team, 1);
        assert!(c.messages.is_empty());
    }

    #[test]
    fn a_players_pick_is_on_both_decodes_beside_the_scripts_side() {
        // A real Splinter Faction 0.1.97 packet: player 0 picks unit def 19.
        let s = Packets::default()
            .start_pos(0, 0, 1, [724.0, 0.0, 800.0])
            .keyframe(0)
            .newframes(34)
            .raw(b"\x32\x0a\x00\x00\x64\x00\x00\x8a19");
        let script = "[game]\n{\ngametype=SplinterFaction 0.1.97;\n[player0]\n{\nname=A;\nteam=0;\n}\n[player1]\n{\nname=B;\nspectator=1;\nteam=0;\n}\n[team0]\n{\nside=Loz Alliance;\nallyteam=0;\n}\n}\n";
        let mut f = fixture_with_stream(s.bytes());
        f.script = script.to_string();
        let path = write_tmp("faction_pick.sdf", &f.bytes());
        let picked = RecordedPick {
            frame: 34,
            picked: PickedFaction::UnitDefId(19),
            unit: None,
        };
        let detail = demo_info(None, &path).unwrap();
        assert_eq!(detail.start_positions.len(), 1);
        let (stats, _) = decode(None, &path, false).unwrap();
        assert!(stats.start_positions.is_empty());
        for info in [detail, stats] {
            assert_eq!(info.players[0].pick, Some(picked.clone()));
            assert_eq!(info.players[0].side.as_deref(), Some("Loz Alliance"));
            assert_eq!(info.players[1].pick, None);
        }
        let stored = serde_json::json!({ "frame": 34, "unitDefId": 19 });
        assert_eq!(serde_json::to_value(&picked).unwrap(), stored);
        // The stats store reads it back.
        assert_eq!(
            serde_json::from_value::<RecordedPick>(stored).unwrap(),
            picked
        );
    }

    #[test]
    fn a_whisper_keeps_its_recipient() {
        let s = Packets::default()
            .keyframe(0)
            .chat(0, 1, "psst")
            .chat(0, 252, "allies")
            .chat(2, 253, "specs");
        let c = chat_of("chat_whisper.sdf", fixture_with_stream(s.bytes()));
        let dests: Vec<_> = c.messages.iter().map(|m| m.dest).collect();
        assert_eq!(
            dests,
            [
                Some(ChatDest::Player { player: 1 }),
                Some(ChatDest::Allies),
                Some(ChatDest::Spectators)
            ]
        );
    }

    #[test]
    fn a_system_message_has_no_destination() {
        let s = Packets::default()
            .keyframe(0)
            .newframes(2)
            .system_message(255, "Bob paused");
        let c = chat_of("chat_system.sdf", fixture_with_stream(s.bytes()));
        assert_eq!(c.messages.len(), 1);
        let m = &c.messages[0];
        assert!(m.system);
        assert_eq!(m.dest, None);
        assert_eq!(m.player, 255);
        assert_eq!(m.player_name, None);
        assert_eq!(m.frame, 2);
    }

    #[test]
    fn pregame_lines_keep_the_pregame_frame_and_their_order() {
        let s = Packets::default()
            .chat(0, 254, "first")
            .chat(1, 254, "second")
            .keyframe(0)
            .chat(0, 254, "in game");
        let c = chat_of("chat_pregame.sdf", fixture_with_stream(s.bytes()));
        let frames: Vec<_> = c.messages.iter().map(|m| m.frame).collect();
        assert_eq!(frames, [PREGAME_FRAME, PREGAME_FRAME, 0]);
        assert!(c.messages[0].time < c.messages[1].time);
        assert_eq!(c.messages[0].text, "first");
    }

    #[test]
    fn a_stream_that_stopped_early_keeps_its_chat_and_says_so() {
        let mut bytes = Packets::default()
            .keyframe(0)
            .chat(0, 254, "before the break")
            .bytes();
        // Three bytes where a packet header should be.
        bytes.extend_from_slice(&[1, 2, 3]);
        let c = chat_of("chat_stopped.sdf", fixture_with_stream(bytes));
        assert!(c.incomplete);
        assert_eq!(c.messages.len(), 1);
        assert_eq!(c.messages[0].text, "before the break");
    }

    #[test]
    fn a_replay_with_no_chat_gives_an_empty_complete_log() {
        let s = Packets::default().keyframe(0).newframes(3);
        let c = chat_of("chat_none.sdf", fixture_with_stream(s.bytes()));
        assert!(c.messages.is_empty());
        assert!(!c.incomplete);
    }

    #[test]
    fn a_sender_the_script_lacks_is_named_by_the_stream_or_left_unnamed() {
        let s = Packets::default()
            .player_name(7, "Latecomer")
            .keyframe(0)
            .chat(7, 254, "hi")
            .chat(9, 254, "who am I");
        let c = chat_of("chat_names.sdf", fixture_with_stream(s.bytes()));
        assert_eq!(c.messages[0].player_name.as_deref(), Some("Latecomer"));
        assert_eq!(c.messages[1].player_name, None);
        assert_eq!(c.messages[1].player, 9);
    }

    /// A number reused by a later joiner. The same seat holds one name before
    /// the join and another after, so a map built up front would give every
    /// line the last name.
    #[test]
    fn a_late_joiner_is_named_from_the_frame_they_joined() {
        let s = Packets::default()
            .keyframe(0)
            .chat(9, 254, "before anyone joined")
            .new_player(9, 1, 0, "First")
            .chat(9, 254, "first speaks")
            .new_player(9, 1, 0, "Second")
            .chat(9, 254, "second speaks");
        let c = chat_of("chat_reused.sdf", fixture_with_stream(s.bytes()));
        let names: Vec<_> = c
            .messages
            .iter()
            .map(|m| m.player_name.as_deref())
            .collect();
        assert_eq!(names, [None, Some("First"), Some("Second")]);
    }

    // ---- timeline events, from the same walk -----------------------------------

    #[test]
    fn a_resignation_a_departure_and_a_pause_become_named_events() {
        let s = Packets::default()
            .player_name(3, "Carol")
            .keyframe(0)
            .newframes(2)
            .team(3, 2, 0, 0)
            .pause(3, 1)
            .pause(3, 0)
            .player_left(3, 0);
        let c = chat_of("tl_basic.sdf", fixture_with_stream(s.bytes()));
        let got: Vec<_> = c
            .events
            .iter()
            .map(|e| (e.frame, e.player, e.player_name.as_deref(), e.kind.clone()))
            .collect();
        assert_eq!(
            got,
            [
                (2, 3, Some("Carol"), TimelineEventKind::Resigned),
                (
                    2,
                    3,
                    Some("Carol"),
                    TimelineEventKind::Paused { paused: true }
                ),
                (
                    2,
                    3,
                    Some("Carol"),
                    TimelineEventKind::Paused { paused: false }
                ),
                (
                    2,
                    3,
                    Some("Carol"),
                    TimelineEventKind::PlayerLeft {
                        reason: LeaveReason::LostConnection
                    }
                ),
            ]
        );
        assert!(c.messages.is_empty(), "events are not chat lines");
    }

    #[test]
    fn join_team_is_left_out_and_an_unknown_action_is_kept_as_other() {
        let s = Packets::default()
            .keyframe(0)
            .team(1, 3, 2, 0)
            .team(1, 9, 5, 6)
            .player_left(1, 7);
        let c = chat_of("tl_other.sdf", fixture_with_stream(s.bytes()));
        let kinds: Vec<_> = c.events.iter().map(|e| e.kind.clone()).collect();
        assert_eq!(
            kinds,
            [
                TimelineEventKind::Other {
                    action: 9,
                    param1: 5,
                    param2: 6
                },
                TimelineEventKind::PlayerLeft {
                    reason: LeaveReason::Other { code: 7 }
                },
            ]
        );
    }

    #[test]
    fn a_team_death_reported_by_every_player_is_one_event_naming_who_lost_it() {
        let s = Packets::default()
            .new_player(8, 0, 2, "Dee")
            .new_player(9, 0, 2, "Eve")
            .new_player(10, 1, 2, "Watcher")
            .keyframe(0)
            .team(0, 4, 2, 0)
            .team(1, 4, 2, 0)
            .team(1, 4, 3, 0);
        let c = chat_of("tl_died.sdf", fixture_with_stream(s.bytes()));
        let got: Vec<_> = c
            .events
            .iter()
            .filter(|e| !matches!(e.kind, TimelineEventKind::Joined { .. }))
            .map(|e| (e.player, e.kind.clone()))
            .collect();
        assert_eq!(
            got,
            [
                (
                    0,
                    TimelineEventKind::TeamDied {
                        team: 2,
                        players: vec!["Dee".into(), "Eve".into()]
                    }
                ),
                (
                    1,
                    TimelineEventKind::TeamDied {
                        team: 3,
                        players: vec![]
                    }
                ),
            ]
        );
    }

    /// The name on an event is the one its player held when it happened.
    #[test]
    fn a_late_joiner_is_an_event_and_names_what_follows() {
        let s = Packets::default()
            .keyframe(0)
            .team(9, 2, 0, 0)
            .new_player(9, 0, 1, "First")
            .team(9, 2, 0, 0);
        let c = chat_of("tl_joined.sdf", fixture_with_stream(s.bytes()));
        let got: Vec<_> = c
            .events
            .iter()
            .map(|e| (e.player_name.as_deref(), e.kind.clone()))
            .collect();
        assert_eq!(
            got,
            [
                (None, TimelineEventKind::Resigned),
                (
                    Some("First"),
                    TimelineEventKind::Joined {
                        spectator: false,
                        team: 1
                    }
                ),
                (Some("First"), TimelineEventKind::Resigned),
            ]
        );
    }

    #[test]
    fn events_serialise_with_a_type_and_the_reason_as_a_kind() {
        let s = Packets::default()
            .keyframe(0)
            .player_left(1, 2)
            .team(1, 2, 0, 0);
        let c = chat_of("tl_json.sdf", fixture_with_stream(s.bytes()));
        let js = serde_json::to_value(&c).unwrap();
        assert_eq!(js["events"][0]["type"], "playerLeft");
        assert_eq!(js["events"][0]["reason"]["kind"], "kicked");
        assert_eq!(js["events"][1]["type"], "resigned");
        assert_eq!(js["messages"], serde_json::json!([]));
    }

    // ---- map drawings, from the same walk -------------------------------------

    /// (frame, player, team, until) of each drawing.
    fn drawn(c: &DemoChat) -> Vec<(i32, u8, Option<u8>, Option<i32>)> {
        c.drawings
            .iter()
            .map(|d| (d.frame, d.player, d.team, d.until))
            .collect()
    }

    #[test]
    fn a_point_is_on_the_map_from_its_frame_until_an_erase_near_it() {
        let s = Packets::default()
            .new_player(3, 0, 1, "Carol")
            .keyframe(0)
            .newframes(2)
            .map_point(3, 1200, 3400, 0, "NUKE")
            .map_line(3, [1250, 3450, 4000, 4000], 0)
            .map_point(3, 1400, 3400, 0, "far")
            .newframes(3)
            .map_erase(3, 1210, 3390);
        let c = chat_of("draw_erase.sdf", fixture_with_stream(s.bytes()));
        assert_eq!(
            drawn(&c),
            [
                (2, 3, Some(1), Some(5)),
                (2, 3, Some(1), Some(5)),
                (2, 3, Some(1), None),
            ]
        );
        assert_eq!(c.drawings[0].player_name.as_deref(), Some("Carol"));
        assert_eq!(
            c.drawings[0].shape,
            DrawnShape::Point {
                x: 1200,
                z: 3400,
                label: "NUKE".into()
            }
        );
    }

    /// A line goes by its first end only, and exactly 100 elmos is too far.
    #[test]
    fn an_erase_reaches_a_line_by_its_first_end_and_less_than_100_elmos() {
        let s = Packets::default()
            .new_player(3, 0, 1, "Carol")
            .keyframe(0)
            .map_line(3, [5000, 5000, 1000, 1000], 0)
            .map_point(3, 1100, 1000, 0, "")
            .map_point(3, 1099, 1000, 0, "")
            .map_erase(3, 1000, 1000);
        let c = chat_of("draw_reach.sdf", fixture_with_stream(s.bytes()));
        let until: Vec<_> = c.drawings.iter().map(|d| d.until).collect();
        assert_eq!(until, [None, None, Some(0)]);
    }

    /// A spectator's erase takes off only spectators' drawings, and a player who
    /// resigned draws and erases as a spectator from then on.
    #[test]
    fn an_erase_takes_off_only_drawings_by_the_same_kind_of_player() {
        let s = Packets::default()
            .new_player(3, 0, 1, "Carol")
            .new_player(4, 1, 0, "Watcher")
            .keyframe(0)
            .map_point(3, 100, 100, 0, "player")
            .map_point(4, 100, 100, 0, "spectator")
            .map_erase(4, 100, 100)
            .team(3, 2, 0, 0)
            .map_point(3, 100, 100, 0, "resigned")
            .map_erase(3, 100, 100);
        let c = chat_of("draw_kind.sdf", fixture_with_stream(s.bytes()));
        assert_eq!(
            drawn(&c),
            [
                (0, 3, Some(1), None),
                (0, 4, None, Some(0)),
                (0, 3, None, Some(0)),
            ]
        );
    }

    #[test]
    fn drawings_serialise_with_a_kind_and_no_erase_rows() {
        let s = Packets::default()
            .new_player(3, 0, 1, "Carol")
            .keyframe(0)
            .map_point(3, 10, 20, 1, "<b>here</b>")
            .map_line(3, [1, 2, 3, 4], 0)
            .map_erase(3, 5000, 5000);
        let c = chat_of("draw_json.sdf", fixture_with_stream(s.bytes()));
        let js = serde_json::to_value(&c).unwrap();
        assert_eq!(
            js["drawings"],
            serde_json::json!([
                {"frame": 0, "player": 3, "playerName": "Carol", "team": 1,
                 "kind": "point", "x": 10, "z": 20, "label": "<b>here</b>"},
                {"frame": 0, "player": 3, "playerName": "Carol", "team": 1,
                 "kind": "line", "x1": 1, "z1": 2, "x2": 3, "z2": 4},
            ])
        );
        assert!(
            c.messages.is_empty()
                && c.events
                    .iter()
                    .all(|e| matches!(e.kind, TimelineEventKind::Joined { .. }))
        );
    }

    /// `demo_chat` takes a replay path and nothing else, so it cannot look for
    /// `demotool`. The only inputs are the file's own bytes.
    #[test]
    fn chat_reads_with_no_engine_folder() {
        let p = write_tmp(
            "chat_no_engine.sdfz",
            &fixture_with_stream(short_match().bytes()).gzipped(),
        );
        let c = demo_chat(&p).unwrap();
        assert_eq!(c.messages.len(), 1);
        assert_eq!(c.messages[0].text, "gg");
    }
}
