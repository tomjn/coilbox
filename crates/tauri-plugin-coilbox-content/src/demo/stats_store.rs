//! Where a replay's match stats file is kept (issue #5638).
//!
//! One file per match under the app's data directory, in
//! `content/replay-stats/`, beside the folders analyses and tracks are kept in.
//! It is named after the replay's game id, as they are, and holds what
//! [`coilbox_match_stats::encode`] writes: gzipped JSON.
//!
//! The file is made from the stored analysis, the engine's list of unit
//! definitions kept for it in `def_sets`, and the stored track, so it can be
//! made again at any time without running the engine. The analysis queue makes
//! one after each run that reproduced the match, and [`ensure`] makes one when
//! a replay's page asks for a file that is missing or was made by an older
//! [`STATS_VERSION`].
//!
//! A match whose analysis diverged has no file. Neither has one whose log
//! [`coilbox_match_stats::compute`] refuses because its unit counts disagree
//! with the engine's. The file goes when its analysis is deleted. It stays
//! when its track is removed to save space, as it is small and the track is
//! not needed to read it, and the track budget does not count it.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use coilbox_match_stats::{MatchStats, STATS_VERSION};
use coilbox_replay::analysis::log::parse_log;
use coilbox_ui_error::UiError;
use picoframe_core::CliResult;
use serde::Serialize;
use serde_json::json;
use tauri::{AppHandle, Runtime};

use super::analysis::store::{self, valid_game_id, StoredOutcome};
use super::{def_sets, track_store};

/// The folder under `<data dir>/content/` that holds the files.
const DIR: &str = "replay-stats";

/// What a stored file's name ends in.
const EXTENSION: &str = ".stats.json.gz";

/// The folder the files are kept in, given the folder analyses are kept in.
/// The two are side by side.
pub fn dir_beside(analyses: &Path) -> PathBuf {
    analyses.with_file_name(DIR)
}

/// The path a game id's file is stored at. The id is validated first, always.
pub fn stats_path(dir: &Path, game_id: &str) -> Result<PathBuf, String> {
    Ok(dir.join(format!("{}{EXTENSION}", valid_game_id(game_id)?)))
}

/// The stored file for a match. None when there is none or it does not read,
/// so the next [`ensure`] replaces it.
pub fn read(dir: &Path, game_id: &str) -> Result<Option<MatchStats>, String> {
    let bytes = match std::fs::read(stats_path(dir, game_id)?) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("could not read the match stats: {e}")),
    };
    Ok(coilbox_match_stats::decode(&bytes).ok())
}

/// Remove a match's file. Answers whether there was one.
pub fn remove(dir: &Path, game_id: &str) -> Result<bool, String> {
    match std::fs::remove_file(stats_path(dir, game_id)?) {
        Ok(()) => Ok(true),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(format!("could not remove the match stats: {e}")),
    }
}

/// Write a match's file under a temporary name and rename it into place, so a
/// file with a match's name is always a whole one.
fn write(dir: &Path, game_id: &str, stats: &MatchStats) -> Result<(), String> {
    let path = stats_path(dir, game_id)?;
    let bytes = coilbox_match_stats::encode(stats).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(dir).map_err(|e| format!("could not create {}: {e}", dir.display()))?;
    // Numbered, because the analysis queue and a replay's page can make the
    // same match's file at once.
    static WRITES: AtomicU64 = AtomicU64::new(0);
    let temp = dir.join(format!(
        "{}{EXTENSION}.tmp-{}-{}",
        valid_game_id(game_id)?,
        std::process::id(),
        WRITES.fetch_add(1, Ordering::Relaxed)
    ));
    let result = std::fs::write(&temp, bytes).and_then(|()| std::fs::rename(&temp, &path));
    if result.is_err() {
        let _ = std::fs::remove_file(&temp);
    }
    result.map_err(|e| format!("could not store the match stats: {e}"))
}

/// Why a match has no stats file.
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Reason {
    /// Nothing is stored for the match: it was never analysed, or the
    /// analysis was deleted.
    NoAnalysis,
    /// The analysis did not reproduce the match, so it has no events.
    Diverged,
    /// The match has no current track to work the file out from.
    NoTrack,
    /// The engine's list of unit definitions for the analysis is not kept, so
    /// its events cannot be named.
    NoUnitList,
    /// The stats crate refused the log and the track, most often because its
    /// count of units differs from the engine's. `message` says how.
    Refused,
}

/// Codes for the reasons a player reads. The frontend's message table in
/// `src/i18n/uiError.ts` has an entry for each.
pub mod codes {
    pub const NO_ANALYSIS: &str = "content.match_stats.no_analysis";
    pub const DIVERGED: &str = "content.match_stats.diverged";
    pub const NO_TRACK: &str = "content.match_stats.no_track";
    pub const NO_UNIT_LIST: &str = "content.match_stats.no_unit_list";
    pub const NO_EVENTS: &str = "content.match_stats.no_events";
}

/// A match with no stats file, and why. `message` is a [`UiError`] in its string
/// form, or plain text for a fault with no code.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Unavailable {
    pub reason: Reason,
    pub message: String,
}

fn unavailable(reason: Reason, message: impl Into<String>) -> Unavailable {
    Unavailable {
        reason,
        message: message.into(),
    }
}

/// The English text, for logs.
impl std::fmt::Display for Unavailable {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match UiError::parse(&self.message) {
            Some(error) => error.fmt(f),
            None => f.write_str(&self.message),
        }
    }
}

fn no_analysis() -> Unavailable {
    let error = UiError::new(codes::NO_ANALYSIS, "This replay has no stored analysis.");
    unavailable(Reason::NoAnalysis, error)
}

/// Where a stats file is made from and kept.
#[derive(Clone, Copy)]
pub struct Folders<'a> {
    pub analyses: &'a Path,
    pub tracks: &'a Path,
    pub stats: &'a Path,
}

/// Work out a match's file from what is stored for it and store it,
/// replacing any file it had. Nothing is stored when it cannot be made, and an
/// earlier file is removed then, since it no longer describes the analysis.
pub fn make(folders: Folders<'_>, game_id: &str) -> Result<MatchStats, Unavailable> {
    let result = compute(folders, game_id);
    match &result {
        Ok(stats) => {
            // The page can still use a file that could not be kept.
            if let Err(e) = write(folders.stats, game_id, stats) {
                eprintln!("match stats: {e}");
            }
        }
        Err(_) => {
            if let Err(e) = remove(folders.stats, game_id) {
                eprintln!("match stats: {e}");
            }
        }
    }
    result
}

/// Work out a match's file from its stored analysis, unit list and track.
fn compute(folders: Folders<'_>, game_id: &str) -> Result<MatchStats, Unavailable> {
    let fail = |reason| move |e: String| unavailable(reason, e);
    let analysis = store::read(folders.analyses, game_id)
        .map_err(fail(Reason::NoAnalysis))?
        .ok_or_else(no_analysis)?;
    if analysis.provenance.outcome == StoredOutcome::Diverged {
        return Err(unavailable(
            Reason::Diverged,
            UiError::new(codes::DIVERGED, "The analysis did not reproduce the match."),
        ));
    }
    if track_store::state(folders.tracks, game_id).map_err(fail(Reason::NoTrack))?
        != Some(track_store::TrackState::Current)
    {
        return Err(unavailable(
            Reason::NoTrack,
            UiError::new(codes::NO_TRACK, "This replay has no current track."),
        ));
    }
    let defs_dir = def_sets::dir_beside(folders.analyses);
    let link = def_sets::links_for(&defs_dir, game_id)
        .map_err(fail(Reason::NoUnitList))?
        .into_iter()
        .find(|link| link.origin == def_sets::Origin::Engine);
    let unit_defs = match link {
        Some(link) => {
            def_sets::read_set(&defs_dir, &link.digest).map_err(fail(Reason::NoUnitList))?
        }
        None => None,
    }
    .ok_or_else(|| {
        unavailable(
            Reason::NoUnitList,
            UiError::new(
                codes::NO_UNIT_LIST,
                "The engine's list of unit definitions for this analysis is not kept.",
            ),
        )
    })?;
    let (logger_version, events) = store::log_for_hub(folders.analyses, game_id)
        .map_err(fail(Reason::NoAnalysis))?
        .ok_or_else(|| {
            unavailable(
                Reason::NoAnalysis,
                UiError::new(codes::NO_EVENTS, "This replay has no stored events."),
            )
        })?;
    let path = track_store::track_path(folders.tracks, game_id).map_err(fail(Reason::NoTrack))?;
    let mut track = std::fs::File::open(&path)
        .map_err(|e| e.to_string())
        .and_then(|file| {
            coilbox_track::TrackReader::open(std::io::BufReader::new(file))
                .map_err(|e| e.to_string())
        })
        .map_err(fail(Reason::NoTrack))?;
    coilbox_match_stats::compute(&parse_log(&events), &unit_defs, logger_version, &mut track)
        .map_err(|e| unavailable(Reason::Refused, e.to_string()))
}

/// Whether a stored file is one this build would make for the analysis stored
/// now: from this [`STATS_VERSION`] and the same logger version.
fn is_current(stats: &MatchStats, logger_version: u32) -> bool {
    stats.stats_version == STATS_VERSION && stats.logger_version == logger_version
}

/// A match's file, made first when it is missing or older than this build's.
///
/// A file from an older [`STATS_VERSION`] that cannot be made again, because
/// the track has since been removed, is answered as it is. Its
/// `statsVersion` and `missing` say what it lacks.
pub fn ensure(folders: Folders<'_>, game_id: &str) -> Result<MatchStats, Unavailable> {
    let analysis =
        store::read(folders.analyses, game_id).map_err(|e| unavailable(Reason::NoAnalysis, e))?;
    let Some(analysis) = analysis else {
        return Err(no_analysis());
    };
    if analysis.provenance.outcome == StoredOutcome::Diverged {
        // Removes a file made from an earlier run that reproduced the match.
        return make(folders, game_id);
    }
    let logger_version = analysis.provenance.logger_version;
    let stored = read(folders.stats, game_id)
        .ok()
        .flatten()
        .filter(|stats| stats.logger_version == logger_version);
    if let Some(stats) = &stored {
        if is_current(stats, logger_version) {
            return Ok(stats.clone());
        }
    }
    let track_current = track_store::state(folders.tracks, game_id)
        .is_ok_and(|state| state == Some(track_store::TrackState::Current));
    match stored {
        Some(older) if !track_current => Ok(older),
        _ => make(folders, game_id),
    }
}

/// `content_replay_match_stats`: a match's stats file, decoded, as `stats`.
/// When it is missing, or older than this build's, it is worked out from the
/// stored analysis and track first, which runs no engine. The answer then
/// comes when that is done. `stats` is null when the match has none, and
/// `unavailable` then has a `reason` (`noAnalysis`, `diverged`, `noTrack`,
/// `noUnitList` or `refused`) and a `message`.
#[tauri::command]
pub(crate) async fn content_replay_match_stats<R: Runtime>(
    app: AppHandle<R>,
    game_id: String,
) -> CliResult {
    let dirs = store::app_store_dir(&app)
        .and_then(|analyses| Ok((track_store::app_store_dir(&app)?, analyses)));
    let (tracks, analyses) = match dirs {
        Ok(dirs) => dirs,
        Err(e) => return CliResult::err(e),
    };
    let answer = tauri::async_runtime::spawn_blocking(move || {
        let stats = dir_beside(&analyses);
        let folders = Folders {
            analyses: &analyses,
            tracks: &tracks,
            stats: &stats,
        };
        ensure(folders, &game_id)
    })
    .await;
    match answer {
        Ok(Ok(stats)) => CliResult::ok(json!({ "stats": stats, "unavailable": null })),
        Ok(Err(why)) => CliResult::ok(json!({ "stats": null, "unavailable": why })),
        Err(e) => CliResult::err(format!("match stats task failed: {e}")),
    }
}

/// What sending a match's file to the hub needs: the stored file's path and
/// the version in it, after [`ensure`] has made it.
fn upload_facts(folders: Folders<'_>, game_id: &str) -> Result<(PathBuf, u32), Unavailable> {
    let stats = ensure(folders, game_id)?;
    let path =
        stats_path(folders.stats, game_id).map_err(|e| unavailable(Reason::NoAnalysis, e))?;
    if !path.is_file() {
        return Err(unavailable(
            Reason::Refused,
            "the match stats could not be stored",
        ));
    }
    Ok((path, stats.stats_version))
}

/// `content_replay_stats_upload_facts`: what sending a match's stats file to
/// the hub needs, made first as `content_replay_match_stats` does. Answers
/// `stats` with `path` and `statsVersion`, or null when the match has none,
/// with `unavailable` saying why.
#[tauri::command]
pub(crate) async fn content_replay_stats_upload_facts<R: Runtime>(
    app: AppHandle<R>,
    game_id: String,
) -> CliResult {
    let dirs = store::app_store_dir(&app)
        .and_then(|analyses| Ok((track_store::app_store_dir(&app)?, analyses)));
    let (tracks, analyses) = match dirs {
        Ok(dirs) => dirs,
        Err(e) => return CliResult::err(e),
    };
    let answer = tauri::async_runtime::spawn_blocking(move || {
        let stats = dir_beside(&analyses);
        let folders = Folders {
            analyses: &analyses,
            tracks: &tracks,
            stats: &stats,
        };
        upload_facts(folders, &game_id)
    })
    .await;
    match answer {
        Ok(Ok((path, version))) => CliResult::ok(json!({
            "stats": { "path": path.to_string_lossy(), "statsVersion": version },
            "unavailable": null,
        })),
        Ok(Err(why)) => CliResult::ok(json!({ "stats": null, "unavailable": why })),
        Err(e) => CliResult::err(format!("match stats task failed: {e}")),
    }
}

/// `content_match_stats_version`: the [`STATS_VERSION`] this build makes, as
/// `statsVersion`. The background sender compares it with the version it sent
/// to find matches whose file is worth sending again (issue #5689).
#[tauri::command]
pub(crate) fn content_match_stats_version() -> CliResult {
    CliResult::ok(json!({ "statsVersion": STATS_VERSION }))
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use coilbox_track::{Settings, Track};
    use coilbox_track_thin::RECORDER_VERSION;

    const ID: &str = "00112233445566778899aabbccddeeff";

    /// One team's figures on the game over line, with its count of units.
    fn team_over(team: i32, produced: i32) -> String {
        format!(
            r#"{{"team":{team},"samples":1,"frame":90,"metalUsed":0,"energyUsed":0,"metalProduced":0,"energyProduced":0,"metalExcess":0,"energyExcess":0,"metalReceived":0,"energyReceived":0,"metalSent":0,"energySent":0,"damageDealt":0,"damageReceived":0,"unitsProduced":{produced},"unitsDied":0,"unitsReceived":0,"unitsSent":0,"unitsCaptured":0,"unitsOutCaptured":0,"unitsKilled":0}}"#
        )
    }

    /// A logger's lines for a match in which team 0 builds one tank, with the
    /// engine's list of unit definitions. `produced` is what the game over line
    /// says team 0 made, which is 1 when the log agrees with itself.
    fn lines_with(produced: i32) -> Vec<String> {
        vec![
            r#"{"kind":"header","format":1,"game":"Test Game","gameVersion":"1.0","map":"Test Map","engine":"2026.01.0 test","mapSizeX":4096,"mapSizeZ":4096,"gaiaTeam":-1,"positionFrames":60,"unitDefs":1,"damageFrames":450,"gridWidth":256,"gridHeight":256}"#.to_string(),
            r#"{"kind":"unit_def","id":1,"name":"tank","metalCost":100,"energyCost":1000,"mobile":true,"armed":true}"#.to_string(),
            r#"{"kind":"game_start","frame":0}"#.to_string(),
            r#"{"kind":"unit_created","frame":30,"unit":1,"def":1,"team":0,"x":100.0,"y":5.0,"z":100.0}"#.to_string(),
            r#"{"kind":"unit_finished","frame":60,"unit":1,"def":1,"team":0,"x":100.0,"y":5.0,"z":100.0}"#.to_string(),
            format!(
                r#"{{"kind":"game_over","frame":90,"winners":[0],"teams":[{}],"dying":[]}}"#,
                team_over(0, produced)
            ),
        ]
    }

    /// The lines of a match whose stats file can be made.
    pub(crate) fn match_lines() -> Vec<String> {
        lines_with(1)
    }

    /// The match has no file for this reason, with a code the page translates.
    fn assert_refused(world: &World, reason: Reason, code: &str) {
        let why = world.ensure().unwrap_err();
        assert_eq!(why.reason, reason);
        assert_eq!(UiError::parse(&why.message).expect("a UiError").code, code);
        // The log has the sentence alone.
        assert!(!why.to_string().contains('{'), "{why}");
    }

    pub(crate) fn provenance(game_id: &str, outcome: &str) -> store::Provenance {
        serde_json::from_value(json!({
            "kind": "analysis",
            "storeFormat": store::STORE_FORMAT,
            "outcome": outcome,
            "gameId": game_id,
            "loggerFormat": 1,
            "loggerVersion": coilbox_replay::analysis::log::LOGGER_VERSION,
            "engine": "2026.01.0 test",
            "game": "Test Game 1.0",
            "map": "Test Map",
            "analysedAtMs": 1,
            "matchSeconds": 3,
            "wallSeconds": 1.0,
        }))
        .unwrap()
    }

    struct World {
        dir: tempfile::TempDir,
    }

    impl World {
        fn analyses(&self) -> PathBuf {
            self.dir.path().join("content").join("replay-analyses")
        }

        fn tracks(&self) -> PathBuf {
            self.dir.path().join("content").join("replay-tracks")
        }

        fn stats(&self) -> PathBuf {
            dir_beside(&self.analyses())
        }

        fn ensure(&self) -> Result<MatchStats, Unavailable> {
            let (analyses, tracks, stats) = (self.analyses(), self.tracks(), self.stats());
            ensure(
                Folders {
                    analyses: &analyses,
                    tracks: &tracks,
                    stats: &stats,
                },
                ID,
            )
        }

        fn on_disk(&self) -> Option<MatchStats> {
            read(&self.stats(), ID).unwrap()
        }
    }

    /// What an analysis run that reproduced the match leaves: the analysis,
    /// the engine's unit list and a track. No stats file.
    fn analysed(lines: Vec<String>) -> World {
        let world = World {
            dir: tempfile::tempdir().unwrap(),
        };
        let provenance = provenance(ID, "reproduced");
        store::write(&world.analyses(), &provenance, Some(&lines)).unwrap();
        let units = coilbox_replay::analysis::log::unit_defs_of_raw(&lines).unwrap();
        def_sets::record(
            &def_sets::dir_beside(&world.analyses()),
            ID,
            &units,
            &def_sets::Source {
                origin: def_sets::Origin::Engine,
                game: "Test Game 1.0",
                game_differs: Some(false),
                taken_at_ms: 1,
                list_version: 0,
            },
        )
        .unwrap();
        let mut track = Track::new(Settings {
            recorder_version: RECORDER_VERSION,
            game_id: track_store::id_bytes(ID).unwrap(),
            last_frame: 90,
            ..Settings::default()
        });
        track.info.unit_defs = vec!["tank".into()];
        let bytes = track.to_bytes().unwrap();
        track_store::store(&world.tracks(), ID, |path| std::fs::write(path, &bytes)).unwrap();
        world
    }

    #[test]
    fn a_stored_analysis_with_no_stats_file_gets_one_without_an_engine_run() {
        let world = analysed(match_lines());
        assert_eq!(world.on_disk(), None);

        let stats = world.ensure().expect("a stats file");

        assert_eq!(stats.stats_version, STATS_VERSION);
        assert_eq!(stats.game_id, ID);
        assert_eq!(stats.last_frame, 90);
        assert_eq!(stats.unit_types.as_ref().unwrap().name, vec!["tank"]);
        assert_eq!(world.on_disk(), Some(stats.clone()));
        assert!(stats_path(&world.stats(), ID)
            .unwrap()
            .to_string_lossy()
            .ends_with("content/replay-stats/00112233445566778899aabbccddeeff.stats.json.gz"));
        // Asking again reads the file.
        assert_eq!(world.ensure(), Ok(stats));
    }

    #[test]
    fn the_upload_facts_name_the_stored_file_and_its_version() {
        let world = analysed(match_lines());
        let (analyses, tracks, stats) = (world.analyses(), world.tracks(), world.stats());
        let folders = Folders {
            analyses: &analyses,
            tracks: &tracks,
            stats: &stats,
        };

        let (path, version) = upload_facts(folders, ID).unwrap();

        assert_eq!(path, stats_path(&stats, ID).unwrap());
        assert_eq!(version, STATS_VERSION);
        assert!(path.is_file());

        track_store::remove(&tracks, ID).unwrap();
        remove(&stats, ID).unwrap();
        assert_eq!(
            upload_facts(folders, ID).unwrap_err().reason,
            Reason::NoTrack
        );
    }

    #[test]
    fn a_stats_file_from_an_older_version_is_replaced() {
        let world = analysed(match_lines());
        let mut older = world.ensure().unwrap();
        older.stats_version = STATS_VERSION - 1;
        older.kills = None;
        write(&world.stats(), ID, &older).unwrap();

        let stats = world.ensure().unwrap();

        assert_eq!(stats.stats_version, STATS_VERSION);
        assert!(stats.kills.is_some());
        assert_eq!(world.on_disk(), Some(stats));
    }

    #[test]
    fn an_older_file_whose_track_has_gone_is_answered_as_it_is() {
        let world = analysed(match_lines());
        let mut older = world.ensure().unwrap();
        older.stats_version = STATS_VERSION - 1;
        write(&world.stats(), ID, &older).unwrap();
        track_store::remove(&world.tracks(), ID).unwrap();

        assert_eq!(world.ensure(), Ok(older.clone()));
        assert_eq!(world.on_disk(), Some(older));
    }

    #[test]
    fn a_match_with_no_track_has_no_stats_file() {
        let world = analysed(match_lines());
        track_store::remove(&world.tracks(), ID).unwrap();
        assert_refused(&world, Reason::NoTrack, codes::NO_TRACK);
        assert_eq!(world.on_disk(), None);
    }

    #[test]
    fn a_diverged_analysis_has_no_stats_file_and_loses_an_earlier_one() {
        let world = analysed(match_lines());
        world.ensure().unwrap();
        store::write(&world.analyses(), &provenance(ID, "diverged"), None).unwrap();

        assert_refused(&world, Reason::Diverged, codes::DIVERGED);
        assert_eq!(world.on_disk(), None);
    }

    #[test]
    fn a_log_whose_counts_disagree_has_no_stats_file_and_is_not_an_error() {
        let world = analysed(lines_with(2));
        let why = world.ensure().unwrap_err();
        assert_eq!(why.reason, Reason::Refused);
        assert!(why.message.contains("counts differ"), "{}", why.message);
        assert_eq!(world.on_disk(), None);
        // The reason goes to the page as camel case.
        assert_eq!(
            serde_json::to_value(&why).unwrap()["reason"],
            json!("refused")
        );
    }

    #[test]
    fn a_match_with_no_analysis_or_no_unit_list_has_no_stats_file() {
        let world = World {
            dir: tempfile::tempdir().unwrap(),
        };
        assert_refused(&world, Reason::NoAnalysis, codes::NO_ANALYSIS);

        let world = analysed(match_lines());
        def_sets::unlink_engine(&def_sets::dir_beside(&world.analyses()), ID).unwrap();
        assert_refused(&world, Reason::NoUnitList, codes::NO_UNIT_LIST);
    }

    #[test]
    fn deleting_the_last_replay_of_a_match_removes_its_stats_file() {
        let fixture = coilbox_replay::demofile::fixture::DemoFixture::default();
        let id: String = fixture.game_id.iter().map(|b| format!("{b:02x}")).collect();
        let dir = tempfile::tempdir().unwrap();
        let analyses = dir.path().join("replay-analyses");
        let stats = dir_beside(&analyses);
        store::write(
            &analyses,
            &provenance(&id, "reproduced"),
            Some(&match_lines()),
        )
        .unwrap();
        let file = ensure_written(&stats, &id);
        let replay = dir.path().join("match.sdfz");
        let script = "[game]\n{\ngametype=Some Game 1.0;\nmapname=Some Map;\n}\n";
        let bytes = coilbox_replay::demofile::fixture::DemoFixture {
            script: script.into(),
            stream: coilbox_replay::retarget::fixture::stream_with_game_data(script, &[]),
            ..fixture
        }
        .gzipped();
        std::fs::write(&replay, bytes).unwrap();

        let applied = super::super::delete_replays(
            std::slice::from_ref(&replay),
            true,
            Some(&analyses),
            None,
            &[],
        );

        assert_eq!(applied.analyses, 1);
        assert!(applied.skipped.is_empty(), "{:?}", applied.skipped);
        assert!(!file.exists());
    }

    /// Put a stats file in place for a match, and answer its path.
    fn ensure_written(stats: &Path, game_id: &str) -> PathBuf {
        let world = analysed(match_lines());
        let mut made = world.ensure().unwrap();
        made.game_id = game_id.into();
        write(stats, game_id, &made).unwrap();
        stats_path(stats, game_id).unwrap()
    }
}
