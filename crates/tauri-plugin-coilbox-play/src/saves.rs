//! A record of each save a launched game made, kept in
//! `<app data>/play/saves.json` (issue #6377).
//!
//! A save file holds no game time coilbox can read and nothing that tells two
//! matches set up the same way apart. Coilbox knows both when it launches the
//! game: the engine's log says at which frame each save was written, and the
//! launch says which run it was and what started it. [`record_run`] reads that
//! log once the engine has exited and writes one [`SaveRecord`] per save.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

/// The engine runs 30 simulation frames a second (`GAME_SPEED` in
/// `rts/Sim/Misc/GlobalConstants.h`).
const FRAMES_PER_SECOND: f64 = 30.0;

/// What the engine logs after it writes a save, up to the file's name
/// (`ILoadSaveHandler::CreateSave`, `rts/System/LoadSave/LoadSaveHandler.cpp`).
const SAVED_MARKER: &str = "saved game to file \"";

/// Only one run writes the file at a time, but a page reload can send the same
/// call twice, and the second must not read the file before the first has
/// written it.
static FILE_LOCK: Mutex<()> = Mutex::new(());

/// One save a launched game made. The fields are the ones the Save games page
/// reads, so the names are the page's.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveRecord {
    pub path: String,
    /// The file as it was when recorded. A record whose file has since changed
    /// is ignored by the reader.
    pub size_bytes: u64,
    pub modified_ms: u64,
    /// Game time at the save. Absent when it cannot be worked out.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seconds: Option<f64>,
    /// The run id of the launch the match began with.
    pub match_id: String,
    /// Of the launch the match began with. The frontend owns the set of kinds.
    pub kind: String,
    pub screen: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// The engine that wrote the save.
    pub engine_version: String,
}

#[derive(Default, Serialize, Deserialize)]
struct SavesFile {
    records: Vec<SaveRecord>,
}

/// What `start` knows about a launch once its engine has exited.
pub struct Launch {
    pub run_id: String,
    pub started_ms: u64,
    pub kind: String,
    pub screen: String,
    pub title: Option<String>,
    pub engine_version: String,
    /// The save a save run resumed.
    pub resumed: Option<String>,
}

/// The save a run resumed, and the record it had when the run began.
struct Resumed {
    path: String,
    record: Option<SaveRecord>,
}

/// `<data dir>/play/saves.json`.
pub fn records_path(data_dir: &Path) -> PathBuf {
    data_dir.join("play").join("saves.json")
}

/// Each `saved game to file "<path>"` line of an engine log, as the frame it
/// carries and the path. A line with no `[f=...]` prefix is left out, because the
/// engine writes none before the game starts (`FramePrefixer.cpp`), as is one
/// whose frame is negative, which the first frame of a game is before it begins.
pub fn parse_save_lines(log: &str) -> Vec<(u32, String)> {
    log.lines()
        .filter_map(|line| {
            let (before, after) = line.split_once(SAVED_MARKER)?;
            let path = after.split_once('"')?.0;
            let frame = before.split_once("[f=")?.1.split_once(']')?.0;
            let frame = u32::try_from(frame.trim().parse::<i64>().ok()?).ok()?;
            Some((frame, path.to_string()))
        })
        .collect()
}

/// The file the engine logged, under the first root that has it. The engine logs
/// the path relative to its write folder (`Saves/a.ssf`), which is the content
/// folder or, for a read only one, the folder `coilbox_proc::save_dir` names.
///
/// Built a component at a time so the path is the one `list_saves` builds for
/// the same file, which is what a record is matched to its save by.
pub fn resolve_save(logged: &str, roots: &[PathBuf]) -> Option<PathBuf> {
    let logged_path = Path::new(logged);
    if logged_path.is_absolute() {
        return logged_path.is_file().then(|| logged_path.to_path_buf());
    }
    roots.iter().find_map(|root| {
        let mut path = root.clone();
        path.extend(logged.split(['/', '\\']).filter(|part| !part.is_empty()));
        path.is_file().then_some(path)
    })
}

/// Whether the game frame carries on after a save is resumed, or starts again
/// from 0.
///
/// Read from the engine's source, not from a run. A `.ssf` saves through creg,
/// and `CGlobalSynced` lists `CR_MEMBER(frameNum)` in
/// `rts/Sim/Misc/GlobalSynced.cpp`, so a resumed game picks up at the saved
/// frame. A `.slsf` goes through `rts/System/LoadSave/LuaLoadSaveHandler.cpp`,
/// which does not touch `frameNum`, so a resumed game starts at frame 0. If a
/// later engine changes this, this is the one place to change.
fn frame_carries_on(resumed_path: &str) -> bool {
    resumed_path.to_ascii_lowercase().ends_with(".ssf")
}

/// Game time at a save made at `frame` in a run, or `None` when it cannot be
/// worked out. `resumed` is the save the run began from, `None` for a new game.
fn seconds_for(frame: u32, resumed: Option<&Resumed>) -> Option<f64> {
    let in_this_run = f64::from(frame) / FRAMES_PER_SECOND;
    match resumed {
        None => Some(in_this_run),
        Some(r) if frame_carries_on(&r.path) => Some(in_this_run),
        Some(r) => Some(r.record.as_ref()?.seconds? + in_this_run),
    }
}

/// A file's size and modified time in milliseconds since the epoch.
fn stamp(path: &Path) -> Option<(u64, u64)> {
    let md = std::fs::metadata(path).ok()?;
    let modified = md.modified().ok()?.duration_since(UNIX_EPOCH).ok()?;
    Some((md.len(), modified.as_millis() as u64))
}

/// The record of the save a run resumed, if there is one that still describes
/// the file.
///
/// It describes the file when path, size and modified time all match, the rule
/// the page reads a record by. The exception is a save the run wrote over
/// (`/save <name> -y` on the save it resumed from). That file now differs from
/// its record by design, and the record in the file has not yet been replaced,
/// so it is the record of what the run began with.
fn resumed_record(path: &str, existing: &[SaveRecord], started_ms: u64) -> Option<SaveRecord> {
    let record = existing.iter().find(|r| r.path == path)?;
    let (size, modified) = stamp(Path::new(path))?;
    let rewritten_by_run = modified >= started_ms;
    (rewritten_by_run || (record.size_bytes == size && record.modified_ms == modified))
        .then(|| record.clone())
}

/// Read the records file. A missing file has no records. `None` means the file
/// is there but is not a records file, which a hand edit can cause, or a later
/// build that changed a field.
fn read_file(file: &Path) -> Result<Option<Vec<SaveRecord>>, String> {
    match std::fs::read(file) {
        Ok(bytes) => Ok(serde_json::from_slice::<SavesFile>(&bytes)
            .ok()
            .map(|f| f.records)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Some(Vec::new())),
        Err(e) => Err(format!("could not read {}: {e}", file.display())),
    }
}

/// Move a file that is not a records file to `saves.json.bad`, replacing an
/// older one there, before a write replaces it. Writing over it would lose every
/// earlier record without a word. Fails, and leaves the file where it is, when it
/// cannot be moved.
fn set_aside(file: &Path) -> Result<(), String> {
    let aside = file.with_extension("json.bad");
    std::fs::rename(file, &aside).map_err(|e| {
        format!(
            "could not move the unreadable {} aside to {}: {e}",
            file.display(),
            aside.display()
        )
    })?;
    eprintln!(
        "play: {} is not a records file, kept as {} and started again",
        file.display(),
        aside.display()
    );
    Ok(())
}

/// Work out the records for the saves in `log` and add them to `file`. Answers
/// how many it wrote.
///
/// A save is kept only when its file exists and was written after the run
/// started: the log line is written even when the write failed, and a file of
/// the same name from an earlier run is not this run's. A path saved twice
/// (`-y`) keeps its later record, and replaces any older one in the file.
pub fn record_run(
    file: &Path,
    log: &str,
    roots: &[PathBuf],
    launch: &Launch,
) -> Result<usize, String> {
    let mut lines = parse_save_lines(log);
    if lines.is_empty() {
        return Ok(0);
    }
    // The same line can come from two logs. Frame order puts the later save of
    // a path last whichever log it was read from.
    lines.sort_by_key(|(frame, _)| *frame);

    let _guard = FILE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let existing = read_file(file)?;
    let unreadable = existing.is_none();
    let mut records = existing.unwrap_or_default();

    let resumed = launch.resumed.as_ref().map(|path| Resumed {
        path: path.clone(),
        record: resumed_record(path, &records, launch.started_ms),
    });
    let (match_id, kind, screen, title) = match resumed.as_ref().and_then(|r| r.record.as_ref()) {
        Some(r) => (
            r.match_id.clone(),
            r.kind.clone(),
            r.screen.clone(),
            r.title.clone(),
        ),
        None => (
            launch.run_id.clone(),
            launch.kind.clone(),
            launch.screen.clone(),
            launch.title.clone(),
        ),
    };

    let mut made: Vec<SaveRecord> = Vec::new();
    for (frame, logged) in lines {
        let Some(path) = resolve_save(&logged, roots) else {
            continue;
        };
        let Some((size_bytes, modified_ms)) = stamp(&path) else {
            continue;
        };
        if modified_ms < launch.started_ms {
            continue;
        }
        let path = path.to_string_lossy().into_owned();
        made.retain(|r| r.path != path);
        made.push(SaveRecord {
            path,
            size_bytes,
            modified_ms,
            seconds: seconds_for(frame, resumed.as_ref()),
            match_id: match_id.clone(),
            kind: kind.clone(),
            screen: screen.clone(),
            title: title.clone(),
            engine_version: launch.engine_version.clone(),
        });
    }
    if made.is_empty() {
        return Ok(0);
    }

    records.retain(|old| !made.iter().any(|new| new.path == old.path));
    let count = made.len();
    records.extend(made);
    if unreadable {
        set_aside(file)?;
    }
    write_file(file, records)?;
    Ok(count)
}

fn write_file(file: &Path, records: Vec<SaveRecord>) -> Result<(), String> {
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir)
            .map_err(|e| format!("could not create {}: {e}", dir.display()))?;
    }
    let bytes = serde_json::to_vec_pretty(&SavesFile { records })
        .map_err(|e| format!("could not write the save records: {e}"))?;
    coilbox_portable::write_replacing(file, &bytes)
        .map_err(|e| format!("could not write {}: {e}", file.display()))
}

/// The records in `file`, less those whose save file is gone.
///
/// A record whose file has changed size or time is kept. The page ignores it
/// when it reads the save, and dropping it here would lose a record a later
/// read could still use if the change was a copy that kept the times.
pub fn load_records(file: &Path) -> Result<Vec<SaveRecord>, String> {
    let _guard = FILE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    // A file that is not a records file has none to give. Only a write moves it
    // aside, so reading never changes what is on disk.
    let mut records = read_file(file)?.unwrap_or_default();
    records.retain(|r| Path::new(&r.path).is_file());
    Ok(records)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{Duration, SystemTime};

    fn tmp(name: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("play_saves_test_{name}"));
        let _ = fs::remove_dir_all(&p);
        fs::create_dir_all(&p).unwrap();
        p
    }

    /// A log line as the engine writes it, from `FramePrefixer.cpp` and
    /// `LoadSaveHandler.cpp`. Written from the source, not taken from a run.
    fn line(frame: i64, file: &str) -> String {
        format!(
            "[t=00:12:34.567890][f={frame:07}] [ILoadSaveHandler::CreateSave] saved game to file \"{file}\""
        )
    }

    fn launch(started_ms: u64) -> Launch {
        Launch {
            run_id: "run-1".into(),
            started_ms,
            kind: "skirmish".into(),
            screen: "/skirmish".into(),
            title: None,
            engine_version: "2025.06.19".into(),
            resumed: None,
        }
    }

    /// A save file in `<root>/Saves`, written `ago_ms` before now.
    fn save(root: &Path, name: &str, ago_ms: u64) -> PathBuf {
        let dir = root.join("Saves");
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join(name);
        fs::write(&path, b"save").unwrap();
        let when = SystemTime::now() - Duration::from_millis(ago_ms);
        fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_modified(when)
            .unwrap();
        path
    }

    fn record_of(path: &Path, seconds: Option<f64>, match_id: &str) -> SaveRecord {
        let (size_bytes, modified_ms) = stamp(path).unwrap();
        SaveRecord {
            path: path.to_string_lossy().into_owned(),
            size_bytes,
            modified_ms,
            seconds,
            match_id: match_id.into(),
            kind: "campaign".into(),
            screen: "/campaign/c1/m1".into(),
            title: Some("Beachhead".into()),
            engine_version: "2025.06.19".into(),
        }
    }

    fn now_ms() -> u64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_millis() as u64
    }

    /// A run that started a minute ago.
    const RUN_AGE: u64 = 60_000;

    #[test]
    fn parses_the_frame_and_path_of_each_save_line() {
        let log = format!(
            "{}\nunrelated\n{}\n",
            line(21_600, "Saves/a.ssf"),
            line(54_000, "Saves/b.slsf")
        );
        assert_eq!(
            parse_save_lines(&log),
            vec![
                (21_600, "Saves/a.ssf".to_string()),
                (54_000, "Saves/b.slsf".to_string())
            ]
        );
    }

    #[test]
    fn skips_a_save_line_with_no_frame_prefix() {
        let log = "[t=00:00:01.000000] [ILoadSaveHandler::CreateSave] saved game to file \"Saves/a.ssf\"\n";
        assert!(parse_save_lines(log).is_empty());
    }

    #[test]
    fn skips_a_save_line_from_before_the_first_frame() {
        assert!(parse_save_lines(&line(-1, "Saves/a.ssf")).is_empty());
    }

    #[test]
    fn two_saves_make_two_records_with_their_own_seconds() {
        let root = tmp("two");
        save(&root, "a.ssf", 1_000);
        save(&root, "b.ssf", 500);
        let file = records_path(&root);
        let log = format!(
            "{}\n{}\n",
            line(21_600, "Saves/a.ssf"),
            line(54_000, "Saves/b.ssf")
        );

        let n = record_run(
            &file,
            &log,
            std::slice::from_ref(&root),
            &launch(now_ms() - RUN_AGE),
        )
        .unwrap();

        assert_eq!(n, 2);
        let records = load_records(&file).unwrap();
        let by_name = |n: &str| records.iter().find(|r| r.path.ends_with(n)).unwrap();
        assert_eq!(by_name("a.ssf").seconds, Some(720.0));
        assert_eq!(by_name("b.ssf").seconds, Some(1800.0));
        assert_eq!(by_name("a.ssf").match_id, "run-1");
        assert_eq!(by_name("a.ssf").kind, "skirmish");
        assert_eq!(by_name("a.ssf").engine_version, "2025.06.19");
    }

    #[test]
    fn a_save_line_for_a_file_that_is_not_there_makes_no_record() {
        let root = tmp("gone");
        let file = records_path(&root);
        let n = record_run(
            &file,
            &line(30, "Saves/nope.ssf"),
            std::slice::from_ref(&root),
            &launch(now_ms() - RUN_AGE),
        )
        .unwrap();
        assert_eq!(n, 0);
        assert!(!file.exists());
    }

    #[test]
    fn a_file_written_before_the_run_started_makes_no_record() {
        let root = tmp("old");
        save(&root, "a.ssf", 3 * RUN_AGE);
        let n = record_run(
            &records_path(&root),
            &line(30, "Saves/a.ssf"),
            std::slice::from_ref(&root),
            &launch(now_ms() - RUN_AGE),
        )
        .unwrap();
        assert_eq!(n, 0);
    }

    #[test]
    fn finds_a_save_under_the_second_root() {
        let content = tmp("roots_content");
        let writable = tmp("roots_writable");
        let path = save(&writable, "a.ssf", 1_000);
        let found = resolve_save("Saves/a.ssf", &[content, writable]);
        assert_eq!(found, Some(path));
    }

    #[test]
    fn the_path_matches_the_one_a_listing_builds() {
        let root = tmp("same_path");
        let listed = root.join("Saves").join("a.ssf");
        save(&root, "a.ssf", 1_000);
        assert_eq!(resolve_save("Saves/a.ssf", &[root]), Some(listed));
    }

    #[test]
    fn a_save_run_resuming_a_ssf_takes_the_match_and_counts_on_from_its_frame() {
        let root = tmp("ssf");
        let resumed = save(&root, "from.ssf", 3 * RUN_AGE);
        save(&root, "next.ssf", 1_000);
        let file = records_path(&root);
        write_file(&file, vec![record_of(&resumed, Some(600.0), "match-9")]).unwrap();
        let mut l = launch(now_ms() - RUN_AGE);
        l.kind = "save".into();
        l.resumed = Some(resumed.to_string_lossy().into_owned());

        record_run(
            &file,
            &line(30_000, "Saves/next.ssf"),
            std::slice::from_ref(&root),
            &l,
        )
        .unwrap();

        let records = load_records(&file).unwrap();
        let next = records
            .iter()
            .find(|r| r.path.ends_with("next.ssf"))
            .unwrap();
        assert_eq!(next.match_id, "match-9");
        assert_eq!(next.kind, "campaign");
        assert_eq!(next.screen, "/campaign/c1/m1");
        assert_eq!(next.title.as_deref(), Some("Beachhead"));
        assert_eq!(next.seconds, Some(1000.0));
    }

    #[test]
    fn a_save_run_resuming_a_slsf_adds_the_resumed_seconds() {
        let root = tmp("slsf");
        let resumed = save(&root, "from.slsf", 3 * RUN_AGE);
        save(&root, "next.slsf", 1_000);
        let file = records_path(&root);
        write_file(&file, vec![record_of(&resumed, Some(600.0), "match-9")]).unwrap();
        let mut l = launch(now_ms() - RUN_AGE);
        l.kind = "save".into();
        l.resumed = Some(resumed.to_string_lossy().into_owned());

        record_run(
            &file,
            &line(900, "Saves/next.slsf"),
            std::slice::from_ref(&root),
            &l,
        )
        .unwrap();

        let records = load_records(&file).unwrap();
        let next = records
            .iter()
            .find(|r| r.path.ends_with("next.slsf"))
            .unwrap();
        assert_eq!(next.seconds, Some(630.0));
        assert_eq!(next.match_id, "match-9");
    }

    #[test]
    fn a_save_run_resuming_a_slsf_with_no_record_starts_a_match_with_no_time() {
        let root = tmp("slsf_none");
        let resumed = save(&root, "from.slsf", 3 * RUN_AGE);
        save(&root, "next.slsf", 1_000);
        let file = records_path(&root);
        let mut l = launch(now_ms() - RUN_AGE);
        l.kind = "save".into();
        l.resumed = Some(resumed.to_string_lossy().into_owned());

        record_run(
            &file,
            &line(900, "Saves/next.slsf"),
            std::slice::from_ref(&root),
            &l,
        )
        .unwrap();

        let records = load_records(&file).unwrap();
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].match_id, "run-1");
        assert_eq!(records[0].kind, "save");
        assert_eq!(records[0].seconds, None);
    }

    #[test]
    fn a_save_run_resuming_a_slsf_whose_record_has_no_time_records_none() {
        let root = tmp("slsf_no_seconds");
        let resumed = save(&root, "from.slsf", 3 * RUN_AGE);
        save(&root, "next.slsf", 1_000);
        let file = records_path(&root);
        write_file(&file, vec![record_of(&resumed, None, "match-9")]).unwrap();
        let mut l = launch(now_ms() - RUN_AGE);
        l.resumed = Some(resumed.to_string_lossy().into_owned());

        record_run(
            &file,
            &line(900, "Saves/next.slsf"),
            std::slice::from_ref(&root),
            &l,
        )
        .unwrap();

        let records = load_records(&file).unwrap();
        let next = records
            .iter()
            .find(|r| r.path.ends_with("next.slsf"))
            .unwrap();
        assert_eq!(next.match_id, "match-9");
        assert_eq!(next.seconds, None);
    }

    #[test]
    fn a_record_whose_file_has_changed_is_not_the_resumed_saves_record() {
        let root = tmp("changed");
        let resumed = save(&root, "from.ssf", 3 * RUN_AGE);
        save(&root, "next.ssf", 1_000);
        let file = records_path(&root);
        let mut stale = record_of(&resumed, Some(600.0), "match-9");
        stale.size_bytes += 1;
        write_file(&file, vec![stale]).unwrap();
        let mut l = launch(now_ms() - RUN_AGE);
        l.kind = "save".into();
        l.resumed = Some(resumed.to_string_lossy().into_owned());

        record_run(
            &file,
            &line(30, "Saves/next.ssf"),
            std::slice::from_ref(&root),
            &l,
        )
        .unwrap();

        let records = load_records(&file).unwrap();
        let next = records
            .iter()
            .find(|r| r.path.ends_with("next.ssf"))
            .unwrap();
        assert_eq!(next.match_id, "run-1");
        assert_eq!(next.kind, "save");
    }

    #[test]
    fn a_save_written_over_the_one_the_run_resumed_keeps_its_match() {
        let root = tmp("overwrite_resumed");
        let resumed = save(&root, "a.slsf", 3 * RUN_AGE);
        let file = records_path(&root);
        write_file(&file, vec![record_of(&resumed, Some(600.0), "match-9")]).unwrap();
        // The run saves over it, so the file no longer matches its record.
        save(&root, "a.slsf", 1_000);
        let mut l = launch(now_ms() - RUN_AGE);
        l.kind = "save".into();
        l.resumed = Some(resumed.to_string_lossy().into_owned());

        record_run(
            &file,
            &line(900, "Saves/a.slsf"),
            std::slice::from_ref(&root),
            &l,
        )
        .unwrap();

        let records = load_records(&file).unwrap();
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].match_id, "match-9");
        assert_eq!(records[0].seconds, Some(630.0));
    }

    #[test]
    fn the_same_path_saved_twice_keeps_the_later_record() {
        let root = tmp("twice");
        save(&root, "a.ssf", 1_000);
        let file = records_path(&root);
        let log = format!(
            "{}\n{}\n",
            line(3_000, "Saves/a.ssf"),
            line(9_000, "Saves/a.ssf")
        );
        let n = record_run(
            &file,
            &log,
            std::slice::from_ref(&root),
            &launch(now_ms() - RUN_AGE),
        )
        .unwrap();
        assert_eq!(n, 1);
        let records = load_records(&file).unwrap();
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].seconds, Some(300.0));
    }

    #[test]
    fn a_log_read_twice_in_the_wrong_order_still_keeps_the_later_save() {
        let root = tmp("order");
        save(&root, "a.ssf", 1_000);
        let file = records_path(&root);
        let log = format!(
            "{}\n{}\n",
            line(9_000, "Saves/a.ssf"),
            line(3_000, "Saves/a.ssf")
        );
        record_run(
            &file,
            &log,
            std::slice::from_ref(&root),
            &launch(now_ms() - RUN_AGE),
        )
        .unwrap();
        assert_eq!(load_records(&file).unwrap()[0].seconds, Some(300.0));
    }

    #[test]
    fn load_drops_a_record_whose_file_is_gone() {
        let root = tmp("load_gone");
        let kept = save(&root, "kept.ssf", 1_000);
        let gone = save(&root, "gone.ssf", 1_000);
        let file = records_path(&root);
        write_file(
            &file,
            vec![record_of(&kept, None, "m1"), record_of(&gone, None, "m2")],
        )
        .unwrap();
        fs::remove_file(&gone).unwrap();

        let records = load_records(&file).unwrap();
        assert_eq!(records.len(), 1);
        assert!(records[0].path.ends_with("kept.ssf"));
    }

    #[test]
    fn load_keeps_a_record_whose_file_has_changed() {
        let root = tmp("load_changed");
        let path = save(&root, "a.ssf", 1_000);
        let file = records_path(&root);
        let mut changed = record_of(&path, None, "m1");
        changed.size_bytes += 10;
        write_file(&file, vec![changed]).unwrap();
        assert_eq!(load_records(&file).unwrap().len(), 1);
    }

    #[test]
    fn a_write_keeps_the_records_of_other_paths() {
        let root = tmp("keeps_others");
        let other = save(&root, "other.ssf", 3 * RUN_AGE);
        save(&root, "new.ssf", 1_000);
        let file = records_path(&root);
        write_file(&file, vec![record_of(&other, Some(5.0), "m1")]).unwrap();

        record_run(
            &file,
            &line(30, "Saves/new.ssf"),
            std::slice::from_ref(&root),
            &launch(now_ms() - RUN_AGE),
        )
        .unwrap();

        let records = load_records(&file).unwrap();
        assert_eq!(records.len(), 2);
        assert!(records.iter().any(|r| r.path.ends_with("other.ssf")));
    }

    #[test]
    fn a_save_overwritten_by_a_later_run_replaces_its_old_record() {
        let root = tmp("replaces");
        let path = save(&root, "a.ssf", 1_000);
        let file = records_path(&root);
        write_file(&file, vec![record_of(&path, Some(5.0), "old-match")]).unwrap();

        record_run(
            &file,
            &line(3_000, "Saves/a.ssf"),
            std::slice::from_ref(&root),
            &launch(now_ms() - RUN_AGE),
        )
        .unwrap();

        let records = load_records(&file).unwrap();
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].match_id, "run-1");
    }

    #[test]
    fn a_missing_or_unreadable_file_has_no_records() {
        let root = tmp("empty_file");
        let file = records_path(&root);
        assert!(load_records(&file).unwrap().is_empty());
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file, "not json").unwrap();
        assert!(load_records(&file).unwrap().is_empty());
        // Reading leaves it where it is.
        assert_eq!(fs::read_to_string(&file).unwrap(), "not json");
    }

    #[test]
    fn an_unreadable_file_is_kept_aside_and_the_new_records_are_written() {
        let root = tmp("set_aside");
        save(&root, "a.ssf", 1_000);
        let file = records_path(&root);
        let aside = file.with_extension("json.bad");
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        // An older file already aside is replaced.
        fs::write(&aside, "older").unwrap();
        fs::write(&file, "{ \"records\": [ { \"future\": true } ] }").unwrap();

        let n = record_run(
            &file,
            &line(3_000, "Saves/a.ssf"),
            std::slice::from_ref(&root),
            &launch(now_ms() - RUN_AGE),
        )
        .unwrap();

        assert_eq!(n, 1);
        assert_eq!(
            fs::read_to_string(&aside).unwrap(),
            "{ \"records\": [ { \"future\": true } ] }"
        );
        let records = load_records(&file).unwrap();
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].seconds, Some(100.0));
    }

    #[test]
    fn a_run_with_no_saves_leaves_an_unreadable_file_where_it_is() {
        let root = tmp("no_saves_unreadable");
        let file = records_path(&root);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file, "not json").unwrap();

        let n = record_run(
            &file,
            "nothing saved\n",
            std::slice::from_ref(&root),
            &launch(now_ms() - RUN_AGE),
        )
        .unwrap();

        assert_eq!(n, 0);
        assert_eq!(fs::read_to_string(&file).unwrap(), "not json");
        assert!(!file.with_extension("json.bad").exists());
    }

    #[test]
    fn the_file_uses_the_camel_case_names_the_page_reads() {
        let root = tmp("json_shape");
        let path = save(&root, "a.ssf", 1_000);
        let file = records_path(&root);
        write_file(&file, vec![record_of(&path, Some(1.5), "m1")]).unwrap();
        let json: serde_json::Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
        let r = &json["records"][0];
        for key in [
            "path",
            "sizeBytes",
            "modifiedMs",
            "seconds",
            "matchId",
            "kind",
            "screen",
            "title",
            "engineVersion",
        ] {
            assert!(r.get(key).is_some(), "missing {key}");
        }
    }
}
