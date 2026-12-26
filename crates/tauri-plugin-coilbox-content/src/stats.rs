//! Local replay-stats database — the offline data layer behind every stats view
//! (personal profile, per-player head-to-head #375, per-map/faction records).
//!
//! It ingests each replay in the demos folders once, via the same native decode
//! the Replays screen uses (`demo::demo_info`), and stores a flat, denormalized
//! record per game (map, game, players + sides, winner, duration, date) in a
//! `stats.json` under app-data. This mirrors the content plugin's own `state.json`
//! approach — a serde JSON store, no database dependency — which is plenty for one
//! machine's replay library. Consumers read the whole record set and aggregate in
//! the frontend, so each view is a thin projection over the same table.
//!
//! Ingest is incremental and idempotent: a record is keyed by filename and carries
//! its `(size, mtime)` signature, so a re-ingest re-decodes only files that are new
//! or changed. A file that fails to decode (corrupt/truncated) is counted and
//! skipped, never fatal.
//!
//! **A record is a fixed handful of numbers and never a series** (#1132). Whole-file
//! reads and writes are what make a JSON store workable here, and they stop being
//! workable the moment a record grows with the length of the match it describes: one
//! 40 minute 16 team match samples about 50,000 figures, and a few hundred of those
//! is a file rewritten in full every time a replay lands. So the match's shape over
//! time is read from the replay when a match is opened (`content_replay_trailer`),
//! and what the store keeps is the end-of-match totals a library list can sort by.
//! `a_record_is_the_same_size_however_long_the_match_was` and
//! `a_record_holds_no_samples` are here to fail if that is undone by accident. The
//! day something genuinely needs every match's series at once is the day to argue
//! about a database, and it is not this day.

use picoframe_core::CliResult;
use serde_json::json;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Runtime};

use serde::{Deserialize, Serialize};

use crate::demo::{self, DemoFileEntry};
use crate::metrics::TeamTotals;
use crate::model::{DemoInfo, RecordedPick};

/// The current stats-store schema. Bumped when the record shape changes in a way a
/// stale store couldn't be read as (today: a straight re-ingest rebuilds it).
/// 2: records carry the match's skirmish AIs (`ais`), which the start-script
/// parser did not read before.
/// 3: records carry what the match measured: per-team end-of-match totals
/// (`teamTotals`), per-player `apm`, and `statsKnown` for whether there was
/// anything to measure at all.
/// 4: a record's AIs carry their team's bonus (`advantage`, `incomeMultiplier`).
/// 5: a record's players and AIs carry their team id (`team`), and the team
/// totals include units lost. Both are read off a record by the same key
/// (`teamTotals[].team`), so neither means anything without the other.
/// 6: a record's players carry the faction they picked in the match (`pick`).
/// 7: rereads Zero-K replays, which 6 recorded with no game, map or players.
pub const STATS_SCHEMA_VERSION: u32 = 7;

/// One player (or spectator) as recorded in a game, flattened from the demo's
/// start-script. `side` is the faction; `won` is set only for a decided game where
/// the player wasn't a spectator.
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct StatPlayer {
    pub name: String,
    /// The `[teamN]` index this seat plays for, which is the key of its team's
    /// entry in `teamTotals`. Absent on a record from before schema 5 and for a
    /// seat the script gives no team. Team 0 is a real team, so absent is not 0.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub team: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ally_team: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub side: Option<String>,
    /// The faction the player picked in the match, which a view shows in place
    /// of `side` when it can name it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pick: Option<RecordedPick>,
    pub spectator: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub won: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub skill: Option<String>,
    /// Actions per minute, as the decoder derived it from this seat's command
    /// count. Absent for a match that measured nothing, and for a spectator.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub apm: Option<f32>,
}

/// One skirmish AI as recorded in a game. `shortName` is the AI's identity (the
/// `name` is usually just a slot label like `AI 1`), and `won` follows the same
/// rule as a player's.
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct StatAi {
    pub name: String,
    pub short_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    /// The `[teamN]` index the bot plays for. Absent on a record from before
    /// schema 5. See [`StatPlayer::team`].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub team: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ally_team: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub side: Option<String>,
    /// The team's `Advantage` fraction (0.25 for +25%), when the script has one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub advantage: Option<f32>,
    /// The team's `IncomeMultiplier`, when the script has one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub income_multiplier: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub won: Option<bool>,
}

/// One ingested game: the denormalized row every stats view reads. `filename` is the
/// record's identity (stable within a library); `sizeBytes`/`modifiedMs` are the
/// change signature used to skip an unchanged file on re-ingest.
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct StatRecord {
    pub filename: String,
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub game_id: Option<String>,
    pub map_name: String,
    pub game_type: String,
    pub engine_version: String,
    pub duration_sec: u32,
    pub start_time_ms: u64,
    pub size_bytes: u64,
    pub modified_ms: u64,
    /// False when this file has no answer (the recording never reached a
    /// game over, or its trailer's format could not be decoded and demotool
    /// couldn't say either), so a view shows "result unknown" rather than
    /// counting the game as a loss for everyone.
    pub winners_known: bool,
    pub winning_ally_teams: Vec<u32>,
    pub remixed: bool,
    pub players: Vec<StatPlayer>,
    /// The skirmish AIs the match was played against. Kept out of `players` so a
    /// bot never becomes a name in the player list, but present so a view can
    /// count opponents (and so #543's "beat distinct AIs" has something to read).
    #[serde(default)]
    pub ais: Vec<StatAi>,
    /// False when this replay measured nothing: the recording never reached a
    /// game over, its trailer is in a format the decoder refuses, or the engine
    /// recorded no samples (five of the nine replays measured are in one of
    /// those states). A view shows "not measured" rather than a row of zeroes,
    /// which is a different claim.
    #[serde(default)]
    pub stats_known: bool,
    /// Each team's end-of-match totals for the roster metrics, so a library list
    /// can sort by damage dealt without opening 300 files. Empty when
    /// `stats_known` is false. Totals and not series, deliberately: see the
    /// module comment.
    #[serde(default)]
    pub team_totals: Vec<TeamTotals>,
    /// When this record was written (epoch-ms).
    pub ingested_at: u64,
    /// The [`STATS_SCHEMA_VERSION`] this record was decoded under. A pass over
    /// one folder brings the store's version up to date without reaching the
    /// records in other folders, so each record carries its own. 0 for a record
    /// written before records carried one.
    #[serde(default)]
    pub schema_version: u32,
}

/// The durable stats store: a schema version plus the flat record set.
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct StatsStore {
    #[serde(default)]
    pub schema_version: u32,
    #[serde(default)]
    pub records: Vec<StatRecord>,
}

/// What an ingest pass did, for the UI's status line.
#[derive(Serialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct IngestSummary {
    /// New records written.
    pub added: u32,
    /// Existing records replaced (file changed since last ingest).
    pub updated: u32,
    /// Unchanged files skipped (same size + mtime).
    pub skipped: u32,
    /// Files that couldn't be decoded (corrupt/truncated) — skipped, not fatal.
    pub failed: u32,
    /// Records dropped because their replay file is gone from the folders the
    /// pass walked. Records on a folder that could not be reached are kept.
    pub removed: u32,
    /// Total records in the store after the pass.
    pub total: u32,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Read the stats store from `path`, returning an empty store when it's absent.
pub fn load(path: &Path) -> Result<StatsStore, String> {
    match std::fs::read_to_string(path) {
        Ok(s) => serde_json::from_str(&s).map_err(|e| format!("invalid stats store json: {e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(StatsStore::default()),
        Err(e) => Err(format!("could not read stats store: {e}")),
    }
}

/// Write the whole stats store to `path`, creating the parent dir if needed.
/// The file is replaced in one step, so a reader sees the old store or the new
/// one and a crash part way leaves the old one.
pub fn save(path: &Path, store: &StatsStore) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("could not create stats store dir: {e}"))?;
    }
    let json = serde_json::to_string(store).map_err(|e| e.to_string())?;
    coilbox_gamebackup::write_atomic(path, json.as_bytes())
        .map_err(|e| format!("could not write stats store: {e}"))
}

/// Run `f` as the only pass over the stats store in this process.
///
/// A pass loads the store, changes it and saves it, so two passes that overlap
/// lose the first one's update. Every pass that saves holds this around all
/// three steps.
pub(crate) fn with_store_lock<T>(f: impl FnOnce() -> T) -> T {
    static STORE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    // A pass that panicked leaves the file whole, because saves are atomic, so
    // the next pass can carry on.
    let _held = STORE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    f()
}

/// Build a record from a decoded demo + its file entry. `totals` is the match's
/// end-of-match figures, or `None` for a match that measured nothing.
fn record_from(
    entry: &DemoFileEntry,
    info: DemoInfo,
    totals: Option<Vec<TeamTotals>>,
) -> StatRecord {
    let players = info
        .players
        .into_iter()
        .map(|p| StatPlayer {
            name: p.name,
            // A spectator is on no team, whatever the script wrote beside it.
            team: if p.spectator { None } else { p.team },
            ally_team: p.ally_team,
            side: p.side,
            pick: p.pick,
            spectator: p.spectator,
            won: p.won,
            skill: p.skill,
            apm: p.apm,
        })
        .collect();
    let ais = info
        .ais
        .into_iter()
        .map(|a| StatAi {
            name: a.name,
            short_name: a.short_name,
            version: a.version,
            team: a.team,
            ally_team: a.ally_team,
            side: a.side,
            advantage: a.advantage,
            income_multiplier: a.income_multiplier,
            won: a.won,
        })
        .collect();
    StatRecord {
        filename: entry.filename.clone(),
        path: entry.path.to_string_lossy().into_owned(),
        game_id: info.game_id,
        map_name: info.map_name,
        game_type: info.game_type,
        engine_version: info.engine_version,
        duration_sec: info.duration_sec,
        start_time_ms: info.start_time_ms,
        size_bytes: entry.size_bytes,
        modified_ms: entry.modified_ms,
        winners_known: info.winners_known,
        winning_ally_teams: info.winning_ally_teams,
        remixed: info.remixed,
        players,
        ais,
        stats_known: totals.is_some(),
        team_totals: totals.unwrap_or_default(),
        ingested_at: now_ms(),
        schema_version: STATS_SCHEMA_VERSION,
    }
}

/// Whether an existing record still matches the file on disk, by size and mtime,
/// and was decoded under the current schema. If so, re-ingest skips the expensive
/// decode.
fn unchanged(existing: &StatRecord, entry: &DemoFileEntry) -> bool {
    existing.schema_version == STATS_SCHEMA_VERSION
        && existing.size_bytes == entry.size_bytes
        && existing.modified_ms == entry.modified_ms
}

/// Incrementally ingest every demo under `roots` into `store`, decoding only files
/// that are new or changed since the last pass. The winner comes from the
/// replay's own trailer. `engine_dir` locates `demotool` only as a fallback for
/// a trailer format the decoder refuses, and the native decode still yields
/// map/players/game either way (with `winners_known = false` when neither path
/// could answer). A file that fails to decode is skipped and
/// counted in `failed`, never aborting the pass. Records are keyed by filename, so
/// re-ingesting the same library is idempotent. Of several copies of one replay,
/// the first that decodes is the one recorded and the rest are not read. Records whose file has been
/// deleted are dropped at the end of the pass, see [`remove_deleted`].
///
/// Each record carries the `schema_version` it was decoded under. A record behind
/// `STATS_SCHEMA_VERSION` may be missing fields added since, even for a file whose
/// `(size, mtime)` signature has not changed, so it is decoded again whenever its
/// root is walked. That holds for a pass over only some roots, such as the one
/// after a match, and for a root on an unplugged drive. The store's own
/// `schema_version` only says a pass has run under the current version, and a
/// store behind it re-decodes every record the pass walks.
///
/// The store is only mutated in memory. The caller persists it, or discards it for
/// a dry run.
pub fn ingest(roots: &[PathBuf], engine_dir: &Path, store: &mut StatsStore) -> IngestSummary {
    let force_reingest = store.schema_version < STATS_SCHEMA_VERSION;
    store.schema_version = STATS_SCHEMA_VERSION;
    // filename -> index into records, for O(1) upsert.
    let mut index: HashMap<String, usize> = store
        .records
        .iter()
        .enumerate()
        .map(|(i, r)| (r.filename.clone(), i))
        .collect();

    let mut summary = IngestSummary::default();
    // Every file name the walk saw, whether or not it decoded.
    let mut seen: HashSet<String> = HashSet::new();
    // The file names whose record this pass has settled.
    let mut settled: HashSet<String> = HashSet::new();
    for root in roots {
        for entry in demo::demo_file_entries(root) {
            seen.insert(entry.filename.clone());
            if settled.contains(&entry.filename) {
                continue;
            }
            if let Some(&i) = index.get(&entry.filename) {
                if !force_reingest && unchanged(&store.records[i], &entry) {
                    summary.skipped += 1;
                    settled.insert(entry.filename);
                    continue;
                }
                match demo::demo_info_for_stats(engine_dir, &entry.path) {
                    Ok((info, totals)) => {
                        store.records[i] = record_from(&entry, info, totals);
                        summary.updated += 1;
                        settled.insert(entry.filename);
                    }
                    Err(_) => summary.failed += 1,
                }
            } else {
                match demo::demo_info_for_stats(engine_dir, &entry.path) {
                    Ok((info, totals)) => {
                        index.insert(entry.filename.clone(), store.records.len());
                        store.records.push(record_from(&entry, info, totals));
                        summary.added += 1;
                        settled.insert(entry.filename);
                    }
                    Err(_) => summary.failed += 1,
                }
            }
        }
    }
    summary.removed = remove_deleted(roots, &seen, store);
    summary.total = store.records.len() as u32;
    summary
}

/// Drop the records whose replay file is gone, returning how many went.
///
/// A record is gone when the walk did not see its file name. The name is what
/// counts and not the stored `path`, which is out of date for a replay moved
/// between content folders, because an unchanged file is skipped before its
/// `path` is updated. A file that failed to decode was still seen, so it stays.
///
/// A record is kept when this pass cannot vouch for it:
/// - Some root is not a directory right now, such as an unplugged drive. The
///   file may be on it, so nothing is removed.
/// - Its stored `path` is not under a root this pass walked. A pass over one
///   root, like the one after a match ends, says nothing about the others.
/// - The folder holding its stored `path` is missing, as with a mount point
///   that exists while the drive is out.
fn remove_deleted(roots: &[PathBuf], seen: &HashSet<String>, store: &mut StatsStore) -> u32 {
    if roots.is_empty() || roots.iter().any(|r| !r.is_dir()) {
        return 0;
    }
    let before = store.records.len();
    store.records.retain(|r| {
        if seen.contains(&r.filename) {
            return true;
        }
        let path = Path::new(&r.path);
        let walked = roots.iter().any(|root| path.starts_with(root));
        let folder_present = path.parent().is_some_and(|p| p.is_dir());
        !(walked && folder_present)
    });
    (before - store.records.len()) as u32
}

/// The replay-stats store, alongside the content `state.json` under app-data.
pub(crate) fn stats_path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(coilbox_portable::data_dir(app)?
        .join("content")
        .join("stats.json"))
}

/// Load the store, ingest into it and save it. The file is only rewritten when
/// the pass changed something, or the stored schema was behind and the pass
/// stamped it current. A pass that skipped every file leaves the file alone, so
/// opening a view that ingests does not rewrite the whole store each time.
fn ingest_and_save(
    path: &Path,
    roots: &[PathBuf],
    engine_dir: &Path,
    dry_run: bool,
) -> Result<(IngestSummary, StatsStore), String> {
    let mut store = load(path)?;
    let was_behind = store.schema_version < STATS_SCHEMA_VERSION;
    let summary = ingest(roots, engine_dir, &mut store);
    if !dry_run && (was_behind || summary.added > 0 || summary.updated > 0 || summary.removed > 0) {
        save(path, &store)?;
    }
    Ok((summary, store))
}

/// `content_stats_ingest`, incrementally parse every replay under `roots` into the
/// local stats database, decoding only files new or changed since the last pass
/// (idempotent, keyed by filename). The winner comes from each replay's own
/// trailer. `enginePath` locates `demotool` only as a fallback for a trailer
/// format the decoder refuses, and the native decode still records map/players/
/// game either way. With `dryRun`, the pass runs but the store isn't written
/// (returns the would-be summary). `roots` are `ContentRoot.path`s. Runs off the
/// UI thread.
#[tauri::command]
pub(crate) async fn content_stats_ingest<R: Runtime>(
    app: AppHandle<R>,
    roots: Vec<String>,
    engine_path: String,
    dry_run: Option<bool>,
) -> CliResult {
    let sp = match stats_path(&app) {
        Ok(p) => p,
        Err(e) => return CliResult::err(e),
    };
    let dry_run = dry_run.unwrap_or(false);
    let res = tauri::async_runtime::spawn_blocking(move || {
        with_store_lock(|| {
            let root_paths: Vec<PathBuf> = roots.iter().map(PathBuf::from).collect();
            let engine_dir = PathBuf::from(&engine_path);
            ingest_and_save(&sp, &root_paths, &engine_dir, dry_run)
        })
    })
    .await;
    match res {
        Ok(Ok((summary, store))) => {
            CliResult::ok(json!({ "summary": summary, "records": store.records }))
        }
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("stats ingest task failed: {e}")),
    }
}

/// `content_stats_query`, return the whole local stats record set (the flat table
/// every stats view aggregates over). Read-only, never triggers an ingest.
#[tauri::command]
pub(crate) async fn content_stats_query<R: Runtime>(app: AppHandle<R>) -> CliResult {
    let sp = match stats_path(&app) {
        Ok(p) => p,
        Err(e) => return CliResult::err(e),
    };
    match tauri::async_runtime::spawn_blocking(move || load(&sp)).await {
        Ok(Ok(store)) => CliResult::ok(json!({ "records": store.records })),
        Ok(Err(e)) => CliResult::err(e),
        Err(e) => CliResult::err(format!("stats query task failed: {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::metrics;
    use crate::model::{DemoTrailer, PlayerInfo, TeamStatSample, TeamStatSeries};

    fn demo_info(map: &str, winners_known: bool, players: Vec<PlayerInfo>) -> DemoInfo {
        DemoInfo {
            engine_version: "105".into(),
            game_id: Some("abc".into()),
            start_time_ms: 1000,
            duration_sec: 600,
            wallclock_sec: 610,
            map_name: map.into(),
            game_type: "BAR".into(),
            start_pos_type: None,
            winning_ally_teams: vec![0],
            winners_known,
            num_ally_teams: 2,
            ally_teams: Vec::new(),
            players,
            ais: Vec::new(),
            remixed: false,
            stale_remix: false,
            source_gametype: None,
            origin_filename: None,
            mod_options: std::collections::HashMap::new(),
            map_options: std::collections::HashMap::new(),
            match_setup: None,
            start_positions: Vec::new(),
        }
    }

    fn player(name: &str, ally: i32, won: Option<bool>) -> PlayerInfo {
        PlayerInfo {
            player: 0,
            name: name.into(),
            team: Some(ally),
            ally_team: Some(ally),
            side: Some("Armada".into()),
            pick: None,
            rgb_color: None,
            spectator: false,
            won,
            skill: None,
            skill_uncertainty: None,
            country_code: None,
            account_id: None,
            stats: None,
            apm: Some(42.5),
        }
    }

    /// A match's totals, the way `demo::demo_info_for_stats` hands them over:
    /// one figure per roster metric per team, computed from a trailer of
    /// `samples_per_team` samples that always ends on the same figures. Two
    /// matches of different lengths therefore have identical totals, and any
    /// difference between the records built from them is the samples leaking in.
    fn totals(samples_per_team: usize) -> Option<Vec<TeamTotals>> {
        let sample = |i: usize, last: bool| TeamStatSample {
            frame: (i as i32 + 1) * 450,
            damage_dealt: if last { 90_000.0 } else { 100.0 * i as f32 },
            units_produced: if last { 700 } else { i as i32 },
            ..Default::default()
        };
        let series = |team: i32| TeamStatSeries {
            team,
            samples: (0..samples_per_team)
                .map(|i| sample(i, i + 1 == samples_per_team))
                .collect(),
        };
        Some(metrics::match_totals(&DemoTrailer {
            winning_ally_teams: vec![0],
            team_stat_period_sec: 15,
            teams: vec![series(0), series(1)],
            players: None,
        }))
    }

    fn entry(name: &str, size: u64, mtime: u64) -> DemoFileEntry {
        DemoFileEntry {
            filename: name.into(),
            path: PathBuf::from(format!("/demos/{name}")),
            size_bytes: size,
            modified_ms: mtime,
        }
    }

    #[test]
    fn record_from_flattens_players() {
        let info = demo_info(
            "Comet",
            true,
            vec![
                player("Alice", 0, Some(true)),
                player("Bob", 1, Some(false)),
            ],
        );
        let rec = record_from(&entry("a.sdfz", 10, 20), info, totals(3));
        assert_eq!(rec.filename, "a.sdfz");
        assert_eq!(rec.map_name, "Comet");
        assert_eq!(rec.players.len(), 2);
        assert_eq!(rec.players[0].name, "Alice");
        assert_eq!(rec.players[0].won, Some(true));
        assert_eq!(rec.size_bytes, 10);
        assert_eq!(rec.modified_ms, 20);
        // The figure the roster sorts on, carried from the decoder rather than
        // divided again here.
        assert_eq!(rec.players[0].apm, Some(42.5));
    }

    /// What a record keeps of the statistics: a team's closing figures, and the
    /// fact that there were any.
    #[test]
    fn record_from_carries_each_teams_end_of_match_totals() {
        let info = demo_info("Comet", true, vec![player("Alice", 0, Some(true))]);
        let rec = record_from(&entry("a.sdfz", 10, 20), info, totals(40));
        assert!(rec.stats_known);
        assert_eq!(
            rec.team_totals.iter().map(|t| t.team).collect::<Vec<_>>(),
            [0, 1]
        );
        assert_eq!(rec.team_totals[0].totals["damageDealt"], 90_000.0);
        assert_eq!(rec.team_totals[0].totals.len(), 7);
    }

    /// Five of the nine replays on this machine measured nothing. That is an
    /// answer, and a row of zeroes would be a different one.
    #[test]
    fn a_match_that_measured_nothing_says_so_rather_than_storing_zeroes() {
        let info = demo_info("Comet", true, vec![player("Alice", 0, Some(true))]);
        let rec = record_from(&entry("a.sdfz", 10, 20), info, None);
        assert!(!rec.stats_known);
        assert!(rec.team_totals.is_empty());
    }

    /// The size decision this shape exists for (#1132): a record is a fixed
    /// handful of numbers, so a long match costs the store exactly what a short
    /// one does. Storing the samples would break this on the first assert.
    #[test]
    fn a_record_is_the_same_size_however_long_the_match_was() {
        let short = record_from(
            &entry("a.sdfz", 10, 20),
            demo_info("Comet", true, vec![player("Alice", 0, Some(true))]),
            totals(2),
        );
        let mut long = record_from(
            &entry("a.sdfz", 10, 20),
            demo_info("Comet", true, vec![player("Alice", 0, Some(true))]),
            totals(400),
        );
        long.ingested_at = short.ingested_at;
        let short = serde_json::to_string(&short).unwrap();
        let long = serde_json::to_string(&long).unwrap();
        assert_eq!(short.len(), long.len(), "a record grew with the match");
        assert_eq!(short, long);
    }

    /// The other half of the same guard, for a shape that happened to be the
    /// same length: nothing in a record is a sample. Every sample carries the
    /// frame it was taken at, so one smuggled in anywhere is found here without
    /// this test having to know the record's fields.
    #[test]
    fn a_record_holds_no_samples() {
        let rec = record_from(
            &entry("a.sdfz", 10, 20),
            demo_info("Comet", true, vec![player("Alice", 0, Some(true))]),
            totals(40),
        );
        fn walk(v: &serde_json::Value, path: &str) {
            match v {
                serde_json::Value::Object(o) => {
                    assert!(
                        !o.contains_key("frame"),
                        "{path} is a statistics sample: the store keeps totals, \
                         and the series is read from the replay (#1132)"
                    );
                    for (k, child) in o {
                        walk(child, &format!("{path}.{k}"));
                    }
                }
                serde_json::Value::Array(a) => {
                    for (i, child) in a.iter().enumerate() {
                        walk(child, &format!("{path}[{i}]"));
                    }
                }
                _ => {}
            }
        }
        walk(&serde_json::to_value(&rec).unwrap(), "record");
    }

    #[test]
    fn record_from_carries_the_ais_the_match_was_played_against() {
        let mut info = demo_info("Comet", true, vec![player("Alice", 0, Some(true))]);
        info.ais = vec![crate::model::AiInfo {
            name: "AI 1".into(),
            short_name: "BARb".into(),
            version: Some("stable".into()),
            team: Some(1),
            ally_team: Some(1),
            host: Some(0),
            side: Some("Cortex".into()),
            rgb_color: None,
            advantage: Some(0.25),
            income_multiplier: Some(1.5),
            won: Some(false),
        }];
        let rec = record_from(&entry("a.sdfz", 10, 20), info, None);
        // A bot is an opponent, not a name in the player list.
        assert_eq!(rec.players.len(), 1);
        assert_eq!(rec.ais.len(), 1);
        assert_eq!(rec.ais[0].short_name, "BARb");
        assert_eq!(rec.ais[0].version.as_deref(), Some("stable"));
        assert_eq!(rec.ais[0].side.as_deref(), Some("Cortex"));
        assert_eq!(rec.ais[0].won, Some(false));
        assert_eq!(rec.ais[0].advantage, Some(0.25));
        assert_eq!(rec.ais[0].income_multiplier, Some(1.5));
    }

    /// A store written before AIs were recorded has no `ais` key at all. It must
    /// still load, so the ingest that refills it can run.
    #[test]
    fn a_record_written_without_ais_still_loads() {
        let json = r#"{"schemaVersion":1,"records":[{"filename":"a.sdfz","path":"/demos/a.sdfz",
            "mapName":"M","gameType":"G","engineVersion":"105","durationSec":1,"startTimeMs":2,
            "sizeBytes":3,"modifiedMs":4,"winnersKnown":false,"winningAllyTeams":[],
            "remixed":false,"players":[],"ingestedAt":5}]}"#;
        let store: StatsStore = serde_json::from_str(json).unwrap();
        assert!(store.records[0].ais.is_empty());
    }

    /// Same again for the schema-2 store every machine has today, which carries
    /// no statistics keys. It must load for the ingest that fills them in to run.
    #[test]
    fn a_record_written_before_the_statistics_still_loads() {
        let json = r#"{"schemaVersion":2,"records":[{"filename":"a.sdfz","path":"/demos/a.sdfz",
            "mapName":"M","gameType":"G","engineVersion":"105","durationSec":1,"startTimeMs":2,
            "sizeBytes":3,"modifiedMs":4,"winnersKnown":false,"winningAllyTeams":[],
            "remixed":false,"players":[{"name":"Alice","spectator":false}],"ais":[],
            "ingestedAt":5}]}"#;
        let store: StatsStore = serde_json::from_str(json).unwrap();
        assert!(!store.records[0].stats_known);
        assert!(store.records[0].team_totals.is_empty());
        assert_eq!(store.records[0].players[0].apm, None);
    }

    /// A record from schema 4 has no `team` on a player or an AI. It loads with
    /// the team unknown, not 0, and serialises back without inventing one.
    #[test]
    fn a_record_written_before_team_ids_loads_with_the_team_unknown() {
        let json = r#"{"schemaVersion":4,"records":[{"filename":"a.sdfz","path":"/demos/a.sdfz",
            "mapName":"M","gameType":"G","engineVersion":"105","durationSec":1,"startTimeMs":2,
            "sizeBytes":3,"modifiedMs":4,"winnersKnown":false,"winningAllyTeams":[],
            "remixed":false,"players":[{"name":"Alice","allyTeam":0,"spectator":false}],
            "ais":[{"name":"AI 1","shortName":"BARb","allyTeam":1}],
            "statsKnown":true,"teamTotals":[{"team":0,"totals":{"unitsProduced":5.0}}],
            "ingestedAt":5}]}"#;
        let store: StatsStore = serde_json::from_str(json).unwrap();
        let rec = &store.records[0];
        assert_eq!(rec.players[0].team, None);
        assert_eq!(rec.ais[0].team, None);
        let back = serde_json::to_value(rec).unwrap();
        assert!(back["players"][0].get("team").is_none());
        assert!(back["ais"][0].get("team").is_none());
    }

    /// The team id is the `[teamN]` index, which is what `teamTotals` is keyed
    /// by, and it is not the ally team. Here the human sits on team 0 and the bot
    /// on team 1 of ally team 5, so mixing them up fails.
    #[test]
    fn record_from_carries_each_seats_team_id() {
        let mut human = player("Alice", 0, Some(true));
        human.team = Some(0);
        let mut other = player("Bob", 5, Some(false));
        other.team = Some(3);
        let mut spectator = player("Watcher", 0, None);
        spectator.spectator = true;
        spectator.team = Some(0);
        let mut no_team = player("Nobody", 0, None);
        no_team.team = None;
        let mut info = demo_info("Comet", true, vec![human, other, spectator, no_team]);
        info.ais = vec![crate::model::AiInfo {
            name: "AI 1".into(),
            short_name: "BARb".into(),
            version: None,
            team: Some(1),
            ally_team: Some(5),
            host: Some(0),
            side: None,
            rgb_color: None,
            advantage: None,
            income_multiplier: None,
            won: None,
        }];
        let rec = record_from(&entry("a.sdfz", 10, 20), info, None);
        let team = |n: &str| rec.players.iter().find(|p| p.name == n).unwrap().team;
        // Team 0 is a real team and is kept as 0.
        assert_eq!(team("Alice"), Some(0));
        assert_eq!(team("Bob"), Some(3));
        assert_eq!(rec.players[1].ally_team, Some(5));
        // A spectator is on no team, whatever the script wrote.
        assert_eq!(team("Watcher"), None);
        assert_eq!(team("Nobody"), None);
        assert_eq!(rec.ais[0].team, Some(1));
        assert_eq!(rec.ais[0].ally_team, Some(5));
    }

    /// The units lost total is stored because the registry flags it, with no
    /// change to the code that stores totals.
    #[test]
    fn a_teams_stored_totals_include_units_lost() {
        let totals = totals(3).unwrap();
        assert!(totals.iter().all(|t| t.totals.contains_key("unitsDied")));
    }

    #[test]
    fn unchanged_matches_signature() {
        let rec = record_from(&entry("a.sdfz", 10, 20), demo_info("M", true, vec![]), None);
        assert!(unchanged(&rec, &entry("a.sdfz", 10, 20)));
        assert!(!unchanged(&rec, &entry("a.sdfz", 11, 20))); // size changed
        assert!(!unchanged(&rec, &entry("a.sdfz", 10, 21))); // mtime changed
    }

    #[test]
    fn store_roundtrips_through_disk() {
        let dir = std::env::temp_dir().join("coilbox_stats_test");
        let p = dir.join("stats.json");
        let _ = std::fs::remove_dir_all(&dir);
        let mut store = StatsStore::default();
        store.records.push(record_from(
            &entry("a.sdfz", 1, 2),
            demo_info("M", true, vec![]),
            totals(3),
        ));
        save(&p, &store).unwrap();
        let back = load(&p).unwrap();
        assert_eq!(back.records.len(), 1);
        assert_eq!(back.records[0].filename, "a.sdfz");
        assert!(back.records[0].stats_known);
        assert_eq!(
            back.records[0].team_totals[1].totals["unitsProduced"],
            700.0
        );
    }

    /// A pass that loads, adds a record and saves, slow enough between load and
    /// save for another pass to get in.
    fn add_record_in_a_pass(path: &Path, name: &str) {
        with_store_lock(|| {
            let mut store = load(path).unwrap();
            std::thread::sleep(std::time::Duration::from_millis(20));
            store.records.push(record_from(
                &entry(name, 1, 2),
                demo_info("M", true, vec![]),
                totals(3),
            ));
            save(path, &store).unwrap();
        });
    }

    #[test]
    fn overlapping_passes_keep_every_record() {
        let dir = std::env::temp_dir().join("coilbox_stats_lock_test");
        let p = dir.join("stats.json");
        let _ = std::fs::remove_dir_all(&dir);
        let names: Vec<String> = (0..6).map(|i| format!("r{i}.sdfz")).collect();
        let handles: Vec<_> = names
            .iter()
            .cloned()
            .map(|name| {
                let p = p.clone();
                std::thread::spawn(move || add_record_in_a_pass(&p, &name))
            })
            .collect();
        for h in handles {
            h.join().unwrap();
        }
        assert_eq!(load(&p).unwrap().records.len(), names.len());
    }

    /// A save writes a new file and renames it over the store. Where it cannot
    /// make that file, the store on disk is the old one, never a truncated one.
    /// A directory that refuses new files shows it: writing in place would still
    /// succeed there and replace the contents.
    #[cfg(unix)]
    #[test]
    fn a_save_that_cannot_finish_leaves_the_old_store() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join("coilbox_stats_atomic_test");
        let p = dir.join("stats.json");
        let _ = std::fs::remove_dir_all(&dir);
        let mut one = StatsStore::default();
        one.records.push(record_from(
            &entry("a.sdfz", 1, 2),
            demo_info("M", true, vec![]),
            totals(3),
        ));
        save(&p, &one).unwrap();

        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o555)).unwrap();
        let result = save(&p, &StatsStore::default());
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o755)).unwrap();

        assert!(
            result.is_err(),
            "the save could not make its temporary file"
        );
        assert_eq!(load(&p).unwrap().records.len(), 1);
    }

    #[test]
    fn saving_leaves_no_temporary_file_behind() {
        let dir = std::env::temp_dir().join("coilbox_stats_tmp_test");
        let p = dir.join("stats.json");
        let _ = std::fs::remove_dir_all(&dir);
        save(&p, &StatsStore::default()).unwrap();
        let names: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(names, vec![std::ffi::OsString::from("stats.json")]);
    }

    #[test]
    fn missing_store_loads_empty() {
        let p = std::env::temp_dir().join("coilbox_stats_absent_xyz.json");
        let _ = std::fs::remove_file(&p);
        let store = load(&p).unwrap();
        assert!(store.records.is_empty());
    }

    // ---- schema-version-driven re-ingest ---------------------------------
    //
    // A tiny synthetic `.sdfz` builder, mirroring demo.rs's own test fixture, so
    // `ingest()` can be exercised end to end without a real replay file. The
    // header offsets are private to demo.rs, so they are duplicated here rather
    // than shared.

    const TEST_MAGIC: &[u8] = b"spring demofile";
    const TEST_OFF_HEADER_SIZE: usize = 20;
    const TEST_OFF_VERSION_STRING: usize = 24;
    const TEST_OFF_GAME_ID: usize = 280;
    const TEST_OFF_UNIX_TIME: usize = 296;
    const TEST_OFF_SCRIPT_SIZE: usize = 304;
    const TEST_OFF_GAME_TIME: usize = 312;
    const TEST_OFF_WALLCLOCK: usize = 316;
    const TEST_SCRIPT: &str = "[game]\n{\nmapname=TestMap;\ngametype=TestGame;\n\
        [player0]\n{\nname=Alice;\nteam=0;\nspectator=0;\n}\n\
        [ai0]\n{\nname=AI 1;\nshortname=BARb;\nversion=stable;\nteam=1;\nhost=0;\n}\n\
        [team0]\n{\nallyteam=0;\n}\n[team1]\n{\nallyteam=1;\n}\n}\n";

    fn build_test_demo(script: &str) -> Vec<u8> {
        let mut h = vec![0u8; 352];
        h[..TEST_MAGIC.len()].copy_from_slice(TEST_MAGIC);
        h[16..20].copy_from_slice(&5i32.to_le_bytes());
        h[TEST_OFF_HEADER_SIZE..TEST_OFF_HEADER_SIZE + 4].copy_from_slice(&352i32.to_le_bytes());
        let ver = b"105.1.2 TEST";
        h[TEST_OFF_VERSION_STRING..TEST_OFF_VERSION_STRING + ver.len()].copy_from_slice(ver);
        for (k, b) in (0..16).zip(0xA0u8..) {
            h[TEST_OFF_GAME_ID + k] = b;
        }
        h[TEST_OFF_UNIX_TIME..TEST_OFF_UNIX_TIME + 8]
            .copy_from_slice(&1_777_320_845u64.to_le_bytes());
        h[TEST_OFF_SCRIPT_SIZE..TEST_OFF_SCRIPT_SIZE + 4]
            .copy_from_slice(&(script.len() as i32).to_le_bytes());
        h[TEST_OFF_GAME_TIME..TEST_OFF_GAME_TIME + 4].copy_from_slice(&2356i32.to_le_bytes());
        h[TEST_OFF_WALLCLOCK..TEST_OFF_WALLCLOCK + 4].copy_from_slice(&2531i32.to_le_bytes());
        h.extend_from_slice(script.as_bytes());
        h
    }

    /// Write a synthetic demo under `<dir>/demos/<name>` and return its on-disk
    /// `(size, mtime)` signature, matching what `demo::demo_file_entries` would see.
    fn write_test_demo(dir: &Path, name: &str) -> (u64, u64) {
        let demos = dir.join("demos");
        std::fs::create_dir_all(&demos).unwrap();
        let p = demos.join(name);
        std::fs::write(&p, build_test_demo(TEST_SCRIPT)).unwrap();
        let md = std::fs::metadata(&p).unwrap();
        let mtime = md
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        (md.len(), mtime)
    }

    #[test]
    fn ingest_redecodes_stale_schema_record_despite_unchanged_signature() {
        let dir = std::env::temp_dir().join("coilbox_stats_ingest_stale");
        let _ = std::fs::remove_dir_all(&dir);
        let (size, mtime) = write_test_demo(&dir, "a.sdfz");

        // A record whose (size, mtime) signature already matches the file on disk,
        // but whose shape stands in for a record written before a field was added
        // (here, an empty roster), stored under an older schema version.
        let stale = record_from(
            &entry("a.sdfz", size, mtime),
            demo_info("Stale", true, vec![]),
            None,
        );
        // Pinned to 1 rather than `STATS_SCHEMA_VERSION - 1`: 1 is the version
        // every store on disk was written at before AIs were parsed, so this
        // fails if the constant is left where it is when the shape changes.
        let mut store = StatsStore {
            schema_version: 1,
            records: vec![stale],
        };

        let summary = ingest(
            std::slice::from_ref(&dir),
            Path::new("/no/such/engine"),
            &mut store,
        );

        assert_eq!(summary.updated, 1);
        assert_eq!(summary.skipped, 0);
        assert_eq!(store.records[0].map_name, "TestMap");
        assert_eq!(store.records[0].players.len(), 1);
        // The field the version bump exists for: a record written before AI
        // sections were parsed gains its opponents on the forced re-decode.
        assert_eq!(store.records[0].ais.len(), 1);
        assert_eq!(store.records[0].ais[0].short_name, "BARb");
        assert_eq!(store.records[0].ais[0].ally_team, Some(1));
        assert_eq!(store.schema_version, STATS_SCHEMA_VERSION);

        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The bump this issue makes. 2 is pinned rather than written as
    /// `STATS_SCHEMA_VERSION - 1`, which would follow the constant wherever it
    /// went and pass without re-ingesting anything: 2 is the version every store
    /// on disk is at today, and leaving the constant there leaves this file on
    /// the fast path with figures it was never asked for.
    #[test]
    fn ingest_redecodes_a_schema_2_record_and_reads_back_what_it_measured() {
        let dir = std::env::temp_dir().join("coilbox_stats_ingest_schema2");
        let _ = std::fs::remove_dir_all(&dir);
        let (size, mtime) = write_test_demo(&dir, "a.sdfz");

        // A record claiming figures the file on disk does not have, with a
        // signature that already matches it.
        let stale = record_from(
            &entry("a.sdfz", size, mtime),
            demo_info("Stale", true, vec![]),
            totals(3),
        );
        assert!(stale.stats_known);
        let mut store = StatsStore {
            schema_version: 2,
            records: vec![stale],
        };

        let summary = ingest(
            std::slice::from_ref(&dir),
            Path::new("/no/such/engine"),
            &mut store,
        );

        assert_eq!(summary.updated, 1);
        assert_eq!(summary.skipped, 0);
        assert_eq!(store.records[0].map_name, "TestMap");
        // The synthetic demo never reached a game over, so the honest answer is
        // that nothing was measured, and the claimed figures are gone.
        assert!(!store.records[0].stats_known);
        assert!(store.records[0].team_totals.is_empty());
        assert_eq!(store.schema_version, STATS_SCHEMA_VERSION);

        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The bump this change makes. 4 is the version every store on disk is at
    /// before it, with no team ids and no units lost total. A record that
    /// already matches its file must still be decoded again, and gains the
    /// team ids.
    #[test]
    fn ingest_redecodes_a_schema_4_record_and_gains_team_ids() {
        let dir = std::env::temp_dir().join("coilbox_stats_ingest_schema4");
        let _ = std::fs::remove_dir_all(&dir);
        let (size, mtime) = write_test_demo(&dir, "a.sdfz");

        let mut old = record_from(
            &entry("a.sdfz", size, mtime),
            demo_info("Old", true, vec![player("Alice", 0, Some(true))]),
            None,
        );
        old.players[0].team = None;
        let mut store = StatsStore {
            schema_version: 4,
            records: vec![old],
        };

        let summary = ingest(
            std::slice::from_ref(&dir),
            Path::new("/no/such/engine"),
            &mut store,
        );

        assert_eq!(summary.updated, 1);
        assert_eq!(summary.skipped, 0);
        // The script puts Alice on team 0 and the bot on team 1.
        assert_eq!(store.records[0].players[0].team, Some(0));
        assert_eq!(store.records[0].ais[0].team, Some(1));
        assert_eq!(store.schema_version, STATS_SCHEMA_VERSION);

        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The pass after a match walks one folder. A record in another folder that
    /// is behind the schema has to be decoded again when its own folder is next
    /// walked, though that first pass brought the store up to date.
    #[test]
    fn a_record_another_pass_did_not_walk_is_decoded_when_its_folder_is() {
        let base = std::env::temp_dir().join("coilbox_stats_ingest_per_record");
        let _ = std::fs::remove_dir_all(&base);
        let (one, two) = (base.join("one"), base.join("two"));
        let (size, mtime) = write_test_demo(&two, "b.sdfz");
        write_test_demo(&one, "a.sdfz");

        let mut stale = record_from(
            &entry("b.sdfz", size, mtime),
            demo_info("Stale", true, vec![]),
            None,
        );
        stale.schema_version = STATS_SCHEMA_VERSION - 1;
        let mut store = StatsStore {
            schema_version: STATS_SCHEMA_VERSION - 1,
            records: vec![stale],
        };
        let engine = Path::new("/no/such/engine");

        ingest(std::slice::from_ref(&one), engine, &mut store);
        assert_eq!(store.schema_version, STATS_SCHEMA_VERSION);
        let summary = ingest(std::slice::from_ref(&two), engine, &mut store);

        assert_eq!(summary.updated, 1);
        let b = store
            .records
            .iter()
            .find(|r| r.filename == "b.sdfz")
            .unwrap();
        assert_eq!(b.map_name, "TestMap");
        assert_eq!(b.schema_version, STATS_SCHEMA_VERSION);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn ingest_skips_unchanged_record_already_at_current_schema() {
        let dir = std::env::temp_dir().join("coilbox_stats_ingest_current");
        let _ = std::fs::remove_dir_all(&dir);
        let (size, mtime) = write_test_demo(&dir, "a.sdfz");

        let current = record_from(
            &entry("a.sdfz", size, mtime),
            demo_info("Current", true, vec![player("Alice", 0, Some(true))]),
            totals(3),
        );
        let mut store = StatsStore {
            schema_version: STATS_SCHEMA_VERSION,
            records: vec![current],
        };

        let summary = ingest(
            std::slice::from_ref(&dir),
            Path::new("/no/such/engine"),
            &mut store,
        );

        assert_eq!(summary.skipped, 1);
        assert_eq!(summary.updated, 0);
        // Unchanged: still carries the pre-ingest (unreal) shape, since the fast
        // path never re-decoded it.
        assert_eq!(store.records[0].map_name, "Current");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn ingest_and_save_leaves_the_file_alone_when_nothing_changed() {
        let dir = std::env::temp_dir().join("coilbox_stats_ingest_no_rewrite");
        let _ = std::fs::remove_dir_all(&dir);
        write_test_demo(&dir, "a.sdfz");
        let store_path = dir.join("stats.json");
        let engine = Path::new("/no/such/engine");

        let (first, _) =
            ingest_and_save(&store_path, std::slice::from_ref(&dir), engine, false).unwrap();
        assert_eq!(first.added, 1);

        // Move the file's modified time into the past, so a rewrite shows as a
        // newer time without the test having to wait for the clock.
        let past = SystemTime::now() - std::time::Duration::from_secs(3600);
        let file = std::fs::File::options()
            .write(true)
            .open(&store_path)
            .unwrap();
        file.set_modified(past).unwrap();
        drop(file);
        let before = std::fs::metadata(&store_path).unwrap().modified().unwrap();
        let bytes = std::fs::read(&store_path).unwrap();

        let (second, store) =
            ingest_and_save(&store_path, std::slice::from_ref(&dir), engine, false).unwrap();
        assert_eq!(second.skipped, 1);
        assert_eq!(second.added + second.updated, 0);
        assert_eq!(store.records.len(), 1);
        assert_eq!(
            std::fs::metadata(&store_path).unwrap().modified().unwrap(),
            before
        );
        assert_eq!(std::fs::read(&store_path).unwrap(), bytes);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn ingest_and_save_writes_when_a_replay_is_new() {
        let dir = std::env::temp_dir().join("coilbox_stats_ingest_rewrite");
        let _ = std::fs::remove_dir_all(&dir);
        write_test_demo(&dir, "a.sdfz");
        let store_path = dir.join("stats.json");
        let engine = Path::new("/no/such/engine");
        ingest_and_save(&store_path, std::slice::from_ref(&dir), engine, false).unwrap();

        write_test_demo(&dir, "b.sdfz");
        let (summary, _) =
            ingest_and_save(&store_path, std::slice::from_ref(&dir), engine, false).unwrap();
        assert_eq!(summary.added, 1);
        assert_eq!(load(&store_path).unwrap().records.len(), 2);

        let _ = std::fs::remove_dir_all(&dir);
    }

    // ---- deleted replays (#1202) -----------------------------------------

    const NO_ENGINE: &str = "/no/such/engine";

    fn fresh_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(name);
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn filenames(store: &StatsStore) -> Vec<&str> {
        let mut names: Vec<&str> = store.records.iter().map(|r| r.filename.as_str()).collect();
        names.sort_unstable();
        names
    }

    #[test]
    fn ingest_and_save_drops_a_deleted_replay_and_rewrites_the_store() {
        let dir = fresh_dir("coilbox_stats_deleted");
        write_test_demo(&dir, "a.sdfz");
        write_test_demo(&dir, "b.sdfz");
        let store_path = dir.join("stats.json");
        let roots = std::slice::from_ref(&dir);
        let engine = Path::new(NO_ENGINE);
        ingest_and_save(&store_path, roots, engine, false).unwrap();

        std::fs::remove_file(dir.join("demos").join("a.sdfz")).unwrap();
        let (summary, store) = ingest_and_save(&store_path, roots, engine, false).unwrap();

        assert_eq!(summary.removed, 1);
        assert_eq!(summary.skipped, 1);
        assert_eq!(summary.total, 1);
        assert_eq!(filenames(&store), ["b.sdfz"]);
        // The removal alone was enough to rewrite the file.
        assert_eq!(filenames(&load(&store_path).unwrap()), ["b.sdfz"]);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn ingest_keeps_the_record_of_a_replay_moved_between_content_folders() {
        let one = fresh_dir("coilbox_stats_moved_one");
        let two = fresh_dir("coilbox_stats_moved_two");
        write_test_demo(&one, "a.sdfz");
        let roots = [one.clone(), two.clone()];
        let mut store = StatsStore::default();
        ingest(&roots, Path::new(NO_ENGINE), &mut store);
        assert_eq!(store.records.len(), 1);

        std::fs::create_dir_all(two.join("demos")).unwrap();
        std::fs::rename(
            one.join("demos").join("a.sdfz"),
            two.join("demos").join("a.sdfz"),
        )
        .unwrap();
        let summary = ingest(&roots, Path::new(NO_ENGINE), &mut store);

        assert_eq!(summary.removed, 0);
        assert_eq!(filenames(&store), ["a.sdfz"]);

        let _ = std::fs::remove_dir_all(&one);
        let _ = std::fs::remove_dir_all(&two);
    }

    /// Set when a replay under `<dir>/demos/` was last changed.
    fn set_modified(dir: &Path, name: &str, secs: u64) {
        std::fs::File::options()
            .write(true)
            .open(dir.join("demos").join(name))
            .unwrap()
            .set_modified(UNIX_EPOCH + std::time::Duration::from_secs(secs))
            .unwrap();
    }

    #[test]
    fn ingest_reads_one_of_two_copies_of_a_replay_and_then_neither() {
        let one = fresh_dir("coilbox_stats_copies_one");
        let two = fresh_dir("coilbox_stats_copies_two");
        for (dir, secs) in [(&one, 1_000), (&two, 2_000)] {
            write_test_demo(dir, "a.sdfz");
            set_modified(dir, "a.sdfz", secs);
        }
        let roots = [one.clone(), two.clone()];
        let mut store = StatsStore::default();

        let first = ingest(&roots, Path::new(NO_ENGINE), &mut store);
        assert_eq!((first.added, first.updated), (1, 0));
        let second = ingest(&roots, Path::new(NO_ENGINE), &mut store);
        assert_eq!((second.added, second.updated), (0, 0));
        assert_eq!(filenames(&store), ["a.sdfz"]);
        assert!(Path::new(&store.records[0].path).starts_with(&one));

        let _ = std::fs::remove_dir_all(&one);
        let _ = std::fs::remove_dir_all(&two);
    }

    #[test]
    fn ingest_reads_the_second_copy_of_a_replay_whose_first_copy_is_broken() {
        let one = fresh_dir("coilbox_stats_broken_copy_one");
        let two = fresh_dir("coilbox_stats_broken_copy_two");
        write_test_demo(&one, "a.sdfz");
        std::fs::write(one.join("demos").join("a.sdfz"), b"not a replay").unwrap();
        write_test_demo(&two, "a.sdfz");
        let mut store = StatsStore::default();

        let summary = ingest(
            &[one.clone(), two.clone()],
            Path::new(NO_ENGINE),
            &mut store,
        );

        assert_eq!((summary.failed, summary.added), (1, 1));
        assert!(Path::new(&store.records[0].path).starts_with(&two));

        let _ = std::fs::remove_dir_all(&one);
        let _ = std::fs::remove_dir_all(&two);
    }

    #[test]
    fn ingest_keeps_every_record_while_a_content_folder_is_unavailable() {
        let here = fresh_dir("coilbox_stats_drive_here");
        let drive = fresh_dir("coilbox_stats_drive_away");
        write_test_demo(&here, "a.sdfz");
        write_test_demo(&drive, "b.sdfz");
        let roots = [here.clone(), drive.clone()];
        let mut store = StatsStore::default();
        ingest(&roots, Path::new(NO_ENGINE), &mut store);
        assert_eq!(store.records.len(), 2);

        // Unplug the drive. A replay deleted from the folder that is still there
        // stays recorded too, because it may have been moved onto the drive.
        std::fs::remove_dir_all(&drive).unwrap();
        std::fs::remove_file(here.join("demos").join("a.sdfz")).unwrap();
        let summary = ingest(&roots, Path::new(NO_ENGINE), &mut store);
        assert_eq!(summary.removed, 0);
        assert_eq!(filenames(&store), ["a.sdfz", "b.sdfz"]);

        // Plug it back in and the pass can tell what is gone.
        write_test_demo(&drive, "b.sdfz");
        let summary = ingest(&roots, Path::new(NO_ENGINE), &mut store);
        assert_eq!(summary.removed, 1);
        assert_eq!(filenames(&store), ["b.sdfz"]);

        let _ = std::fs::remove_dir_all(&here);
        let _ = std::fs::remove_dir_all(&drive);
    }

    #[test]
    fn ingest_keeps_a_record_whose_folder_is_missing_under_a_root_that_exists() {
        // A mount point exists while the drive is out, so the root is a directory
        // but the demos folder inside it is not there.
        let dir = fresh_dir("coilbox_stats_mount_point");
        write_test_demo(&dir, "a.sdfz");
        let mut store = StatsStore::default();
        ingest(std::slice::from_ref(&dir), Path::new(NO_ENGINE), &mut store);

        std::fs::remove_dir_all(dir.join("demos")).unwrap();
        let summary = ingest(std::slice::from_ref(&dir), Path::new(NO_ENGINE), &mut store);

        assert_eq!(summary.removed, 0);
        assert_eq!(filenames(&store), ["a.sdfz"]);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_pass_over_one_root_leaves_the_records_of_the_other_roots_alone() {
        let one = fresh_dir("coilbox_stats_partial_one");
        let two = fresh_dir("coilbox_stats_partial_two");
        write_test_demo(&one, "a.sdfz");
        write_test_demo(&two, "b.sdfz");
        let mut store = StatsStore::default();
        ingest(
            &[one.clone(), two.clone()],
            Path::new(NO_ENGINE),
            &mut store,
        );

        let summary = ingest(std::slice::from_ref(&one), Path::new(NO_ENGINE), &mut store);

        assert_eq!(summary.removed, 0);
        assert_eq!(filenames(&store), ["a.sdfz", "b.sdfz"]);

        let _ = std::fs::remove_dir_all(&one);
        let _ = std::fs::remove_dir_all(&two);
    }

    #[test]
    fn ingest_keeps_the_record_of_a_replay_that_no_longer_decodes() {
        let dir = fresh_dir("coilbox_stats_undecodable");
        write_test_demo(&dir, "a.sdfz");
        let mut store = StatsStore::default();
        ingest(std::slice::from_ref(&dir), Path::new(NO_ENGINE), &mut store);

        // Same name, different size, so the file counts as changed and is
        // decoded again.
        std::fs::write(dir.join("demos").join("a.sdfz"), b"not a replay at all").unwrap();
        let summary = ingest(std::slice::from_ref(&dir), Path::new(NO_ENGINE), &mut store);

        assert_eq!(summary.failed, 1);
        assert_eq!(summary.removed, 0);
        assert_eq!(filenames(&store), ["a.sdfz"]);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn ingest_with_no_roots_removes_nothing() {
        let dir = fresh_dir("coilbox_stats_no_roots");
        write_test_demo(&dir, "a.sdfz");
        let mut store = StatsStore::default();
        ingest(std::slice::from_ref(&dir), Path::new(NO_ENGINE), &mut store);

        let summary = ingest(&[], Path::new(NO_ENGINE), &mut store);

        assert_eq!(summary.removed, 0);
        assert_eq!(summary.total, 1);

        let _ = std::fs::remove_dir_all(&dir);
    }

    /// What the store costs, measured on the machine's own replay library rather
    /// than argued about (#1132), and the upgrade of a real store proved on the
    /// same pass. Ignored by default because it needs real replays. Run it with
    ///
    /// ```text
    ///   COILBOX_STATS_STORE=/tmp/copy-of-stats.json \
    ///     cargo test -p tauri-plugin-coilbox-content real_store_size -- --ignored --nocapture
    /// ```
    ///
    /// `COILBOX_STATS_STORE` is a **copy** of a store to upgrade in place, and
    /// the pass starts empty without it. `COILBOX_STATS_ROOTS` is a
    /// colon-separated list of content roots, defaulting to `~/.spring`.
    #[test]
    #[ignore]
    fn real_store_size() {
        let roots: Vec<PathBuf> = match std::env::var("COILBOX_STATS_ROOTS") {
            Ok(v) => v.split(':').map(PathBuf::from).collect(),
            Err(_) => vec![PathBuf::from(std::env::var("HOME").expect("HOME")).join(".spring")],
        };
        let copy = std::env::var_os("COILBOX_STATS_STORE").map(PathBuf::from);
        let mut store = match &copy {
            Some(p) => load(p).expect("the store loads"),
            None => StatsStore::default(),
        };
        // The file's own length, not a reserialization of it: the store is read
        // into today's shape, which is a few hundred bytes bigger before a
        // single record has been re-decoded.
        let was = copy
            .as_deref()
            .and_then(|p| std::fs::metadata(p).ok())
            .map(|m| m.len())
            .unwrap_or(0);
        println!(
            "before: schema {}, {} records, {was} bytes on disk",
            store.schema_version,
            store.records.len(),
        );

        let summary = ingest(&roots, Path::new("/no/such/engine"), &mut store);
        let stored = serde_json::to_string(&store).expect("serializes").len();
        if let Some(p) = &copy {
            save(p, &store).expect("the store saves");
        }

        // What the same records would cost carrying their matches' samples.
        let mut series_bytes = 0usize;
        let mut measured = 0usize;
        for r in &store.records {
            if let Ok(t) = demo::read_trailer(Path::new(&r.path)) {
                if t.teams.iter().any(|s| !s.samples.is_empty()) {
                    measured += 1;
                }
                series_bytes += serde_json::to_string(&t.teams)
                    .expect("a series serializes")
                    .len();
            }
        }

        println!(
            "after: schema {}, {} records ({} measured a match), {stored} bytes",
            store.schema_version, summary.total, measured
        );
        println!(
            "the same store with every match's series: {} bytes",
            stored + series_bytes
        );
        println!(
            "added {} updated {} skipped {} failed {}",
            summary.added, summary.updated, summary.skipped, summary.failed
        );

        assert_eq!(store.schema_version, STATS_SCHEMA_VERSION);
        assert_eq!(summary.skipped, 0, "a stale store must not skip anything");
        // Every record the pass re-decoded is at the new shape: a match that
        // measured something carries a figure per team, and one that did not
        // says so rather than carrying zeroes.
        for r in &store.records {
            assert_eq!(r.stats_known, !r.team_totals.is_empty(), "{}", r.filename);
        }
    }
}
