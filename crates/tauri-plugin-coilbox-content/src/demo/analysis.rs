//! Replay analysis: play a replay back in the engine, headless, with coilbox's
//! own Lua recording what happened (issues #1183, #1155, #1184 and #1159).
//!
//! The run, its log reader and the divergence rules are in `coilbox-replay`,
//! which has no Tauri in it. This module re-exports them and adds the two parts
//! that need the app: the job [`queue`] and the [`store`] of finished runs, and
//! the answer to which games are installed, which unitsync gives.

pub use coilbox_replay::analysis::*;

#[cfg(all(test, unix))]
mod headless;
pub mod queue;
pub mod store;

use coilbox_replay::playback::{BaseGame, GameLookup};

/// Answers a run's questions about installed games with the engine's own
/// archive scan, through unitsync.
pub struct UnitsyncLookup;

impl GameLookup for UnitsyncLookup {
    fn short_name(&self, engine_dir: &str, datadirs: &str, game: &str) -> Result<String, String> {
        tauri_plugin_coilbox_unitsync::game_short_name_blocking(engine_dir, datadirs, game)
    }

    fn installed_game(
        &self,
        engine_dir: &str,
        datadirs: &str,
        game: &str,
    ) -> Result<BaseGame, String> {
        super::playback::installed_game(engine_dir, datadirs, game)
    }
}

#[cfg(all(test, unix))]
mod real_engine {
    use super::launch::RunControl;
    use super::*;
    use coilbox_replay::demofile::{
        find_game, parse_tdf, read_header_and_script, replace_gametype,
    };
    use coilbox_replay::match_setup::match_setup;
    use coilbox_replay::retarget::fixture::hash_of;
    use std::path::{Path, PathBuf};
    use std::time::Duration;

    // These three run a real engine and ask unitsync for the game's short name,
    // which `coilbox-replay` has no way to do, so they stay with the app. All
    // three are ignored without an engine.

    /// A gadget that ends a scratch match one second in, so the engine exits
    /// cleanly and writes the replay it recorded. If the game never starts it
    /// ends the run after twenty seconds of the engine's own clock instead.
    const QUIT_GADGET: &str = r#"
function gadget:GetInfo()
	return { name = "Coilbox scratch match end", layer = 0, enabled = true }
end

if gadgetHandler:IsSyncedCode() then
	return
end

local started = Spring.GetTimer()

function gadget:Update()
	if Spring.GetGameFrame() >= 30 or Spring.DiffTimers(Spring.GetTimer(), started) > 20 then
		Spring.SendCommands("quitforce")
	end
end
"#;

    /// Play a start script headless for a second under the replay logger, and
    /// keep the two things a unit list read for that match is checked against
    /// (#3847): the engine's own unit list, as the logger's `unit_def` lines,
    /// and the match's setup, read back out of the replay the engine recorded.
    ///
    /// The unitsync worker's `the_list_read_for_a_match_is_the_engines` does
    /// the comparing. Reads what to run from the environment and does nothing
    /// without it:
    ///
    /// - `COILBOX_SCRATCH_MATCH_SCRIPT`: the start script. Its `gametype` is
    ///   the game to play, and the run plays the logger's game on top of it.
    /// - `COILBOX_SCRATCH_MATCH_ENGINE_DIR`: a copy of an engine, in scratch.
    /// - `COILBOX_SCRATCH_MATCH_DATA_DIRS`: scratch content folders holding
    ///   the game and the map, separated the way `SPRING_DATADIR` is.
    /// - `COILBOX_SCRATCH_MATCH_TIMEOUT_SECS`: how long the engine may run.
    /// - `COILBOX_SCRATCH_MATCH_KEEP`: the folder to leave `unit_defs.jsonl`,
    ///   `setup.json` and the engine's log in.
    ///
    /// The engine's write directory is a temporary directory.
    #[test]
    #[ignore = "needs an engine copy, a game, a map and a start script for them"]
    fn a_scratch_match_records_its_setup_and_the_engines_unit_list() {
        let var = |name: &str| std::env::var(name).ok().filter(|v| !v.is_empty());
        let (Some(script), Some(engine_dir), Some(data_dirs), Some(timeout), Some(keep)) = (
            var("COILBOX_SCRATCH_MATCH_SCRIPT"),
            var("COILBOX_SCRATCH_MATCH_ENGINE_DIR"),
            var("COILBOX_SCRATCH_MATCH_DATA_DIRS"),
            var("COILBOX_SCRATCH_MATCH_TIMEOUT_SECS"),
            var("COILBOX_SCRATCH_MATCH_KEEP"),
        ) else {
            eprintln!(
                "did nothing: set COILBOX_SCRATCH_MATCH_SCRIPT, COILBOX_SCRATCH_MATCH_ENGINE_DIR, \
                 COILBOX_SCRATCH_MATCH_DATA_DIRS, COILBOX_SCRATCH_MATCH_TIMEOUT_SECS and \
                 COILBOX_SCRATCH_MATCH_KEEP to run it"
            );
            return;
        };
        let keep = PathBuf::from(keep);
        let script = std::fs::read_to_string(script).expect("the start script");
        let asked = find_game(&parse_tdf(&script));
        let base_game = asked.get("gametype").expect("a gametype").to_string();
        let wanted = match_setup(&asked).expect("a script the engine would start");

        let scratch = tempfile::tempdir().unwrap();
        let data = scratch.path().join("data");
        let write_dir = scratch.path().join("write");
        let game = game::write_game(
            &data,
            &base_game,
            &tauri_plugin_coilbox_unitsync::game_short_name_blocking(
                &engine_dir,
                &data_dirs,
                &base_game,
            )
            .expect("the base game's short name"),
            game::LOGGER,
            None,
        )
        .unwrap();
        std::fs::write(
            game.join("luarules/gadgets/coilbox_scratch_match_end.lua"),
            QUIT_GADGET,
        )
        .unwrap();
        let played = scratch.path().join("script.txt");
        std::fs::write(
            &played,
            replace_gametype(&script, &game::gametype()).expect("a gametype to replace"),
        )
        .unwrap();

        let mut dirs = vec![data];
        dirs.extend(
            data_dirs
                .split(coilbox_proc::DATADIR_SEP)
                .map(PathBuf::from),
        );
        let engine_log = scratch.path().join("engine.log");
        let exit = launch::run_headless(
            &launch::Launch {
                engine: &launch::headless_binary(Path::new(&engine_dir)),
                demo: &played,
                write_dir: &write_dir,
                config: &scratch.path().join("engine.cfg"),
                pid_file: &scratch.path().join(launch::PID_FILE),
                data_dirs: &dirs,
                log: &engine_log,
                timeout: Duration::from_secs(timeout.parse().expect("seconds")),
                on_poll: &|| {},
            },
            &RunControl::default(),
        )
        .expect("the run");
        std::fs::create_dir_all(&keep).unwrap();
        let _ = std::fs::copy(&engine_log, keep.join("engine.log"));
        eprintln!("{exit:?}");
        assert!(!exit.timed_out, "the engine was killed at its time limit");

        // The engine's own list.
        let events =
            std::fs::read_to_string(write_dir.join(game::EVENTS_FILE)).expect("the logger's file");
        let defs: Vec<&str> = events
            .lines()
            .filter(|line| line.starts_with("{\"kind\":\"unit_def\""))
            .collect();
        assert!(!defs.is_empty(), "the logger wrote no unit definitions");
        std::fs::write(keep.join("unit_defs.jsonl"), defs.join("\n") + "\n").unwrap();

        // The setup, from the replay the engine recorded of this match.
        // A game may restart the engine once while it loads, which Splinter
        // Faction does on a first run to rebuild its textures. Each start
        // records a replay named by its time, so the match is the last.
        let mut demos: Vec<PathBuf> = std::fs::read_dir(write_dir.join("demos"))
            .expect("the engine recorded no replay")
            .filter_map(|entry| Some(entry.ok()?.path()))
            .filter(|path| super::super::is_replay_path(path))
            .collect();
        demos.sort();
        let demo = demos.last().expect("the engine recorded no replay");
        let raw = read_header_and_script(demo).expect("the replay");
        let recorded = match_setup(&find_game(&parse_tdf(&raw.script)))
            .expect("the replay's script is one the engine started");
        assert_eq!(
            recorded, wanted,
            "the replay's setup is not the start script's"
        );
        std::fs::write(
            keep.join("setup.json"),
            serde_json::to_string(&recorded).unwrap(),
        )
        .unwrap();
        eprintln!(
            "{} unit definitions, {} replays recorded, the last of {} seconds, \
             setup of {} mod options, {} teams, {} AIs",
            defs.len(),
            demos.len(),
            raw.game_time,
            recorded.mod_options.len(),
            recorded.teams.len(),
            recorded.ais.len()
        );
    }

    /// The short run that reads only the engine's unit list (#3906), against a
    /// real engine, a real game and a real replay. Prints the seconds it took,
    /// which is the figure the issue asks for.
    ///
    /// Reads what to run from the environment and does nothing without it:
    ///
    /// - `COILBOX_UNIT_LIST_REPLAY`: the replay. It need not have a recorded
    ///   game over.
    /// - `COILBOX_UNIT_LIST_ENGINE_DIR`: the folder of an engine with a
    ///   headless build.
    /// - `COILBOX_UNIT_LIST_DATA_DIRS`: the content folders holding its game and
    ///   map, separated the way `SPRING_DATADIR` is.
    /// - `COILBOX_UNIT_LIST_TIMEOUT_SECS`: how long the engine may run.
    ///
    /// The scratch folder is a temporary directory, never the app's own cache.
    #[test]
    #[ignore = "needs an engine, a game, a map and a replay recorded with them, named by COILBOX_UNIT_LIST_REPLAY, COILBOX_UNIT_LIST_ENGINE_DIR, COILBOX_UNIT_LIST_DATA_DIRS and COILBOX_UNIT_LIST_TIMEOUT_SECS"]
    fn a_real_replay_gives_the_engines_unit_list_in_a_short_run() {
        let var = |name: &str| std::env::var(name).ok().filter(|v| !v.is_empty());
        let (Some(replay), Some(engine_dir), Some(data_dirs), Some(timeout)) = (
            var("COILBOX_UNIT_LIST_REPLAY"),
            var("COILBOX_UNIT_LIST_ENGINE_DIR"),
            var("COILBOX_UNIT_LIST_DATA_DIRS"),
            var("COILBOX_UNIT_LIST_TIMEOUT_SECS"),
        ) else {
            eprintln!(
                "did nothing: set COILBOX_UNIT_LIST_REPLAY, COILBOX_UNIT_LIST_ENGINE_DIR, \
                 COILBOX_UNIT_LIST_DATA_DIRS and COILBOX_UNIT_LIST_TIMEOUT_SECS to run it"
            );
            return;
        };
        let replay = PathBuf::from(replay);
        let before = hash_of(&replay);
        let scratch = tempfile::tempdir().unwrap();
        let began = std::time::Instant::now();

        let run = read_unit_list(
            &AnalysisRequest {
                replay: replay.clone(),
                engine_dir: PathBuf::from(engine_dir),
                data_dirs: data_dirs
                    .split(coilbox_proc::DATADIR_SEP)
                    .map(PathBuf::from)
                    .collect(),
                game: None,
                game_short_name: None,
                scratch_root: scratch.path().to_path_buf(),
                timeout: Duration::from_secs(timeout.parse().expect("seconds")),
                record: None,
                record_sight: false,
            },
            &RunControl::default(),
            &|_| {},
            &UnitsyncLookup,
        )
        .expect("the run");

        eprintln!("{:?}", run.exit);
        assert!(
            !run.exit.timed_out,
            "the engine was killed at its time limit"
        );
        let units = run.units.as_ref().expect("the engine's whole unit list");
        let header = run.header.as_ref().expect("the logger's header");
        assert_eq!(units.len(), header.unit_defs as usize);
        eprintln!(
            "unit list: {} definitions from {} on engine {}, engine run {:.1} seconds, \
             whole call {:.1} seconds",
            units.len(),
            run.base_game,
            header.engine,
            run.exit.wall_seconds,
            began.elapsed().as_secs_f64()
        );
        assert_eq!(hash_of(&replay), before, "the replay was changed");
        assert_eq!(
            std::fs::read_dir(scratch.path()).unwrap().count(),
            0,
            "the scratch folder was left behind"
        );
    }

    /// The whole route against a real engine, a real game and a real replay.
    ///
    /// Reads what to run from the environment and does nothing without it:
    ///
    /// - `COILBOX_ANALYSIS_REPLAY`: the replay.
    /// - `COILBOX_ANALYSIS_ENGINE_DIR`: the folder of the engine it was
    ///   recorded with.
    /// - `COILBOX_ANALYSIS_DATA_DIRS`: the content folders holding its game and
    ///   map, separated the way `SPRING_DATADIR` is.
    /// - `COILBOX_ANALYSIS_TIMEOUT_SECS`: how long the engine may run.
    /// - `COILBOX_ANALYSIS_LOGGER`: a gadget to run in place of the logger, for
    ///   proving the divergence check catches one that changes the match. The
    ///   run is then expected to diverge.
    /// - `COILBOX_ANALYSIS_LOGGER_READS`: set when the substitute gadget only
    ///   reads, so the run is expected to reproduce. For measuring an earlier
    ///   logger against this one.
    /// - `COILBOX_ANALYSIS_KEEP`: a folder to leave the run's lines in, as
    ///   `events.jsonl`, and the file the store would write, so both can be
    ///   measured. Nothing is kept from a run that diverged.
    /// - `COILBOX_ANALYSIS_RECORD`: a file to leave the rewind recorder's dump
    ///   in. The run then carries the recorder, and must still reproduce.
    /// - `COILBOX_ANALYSIS_RECORD_SIGHT`: set to have the recorder also write
    ///   which ally teams see each unit (issue #5631).
    ///
    /// The scratch folder is a temporary directory, never the app's own cache.
    #[test]
    #[ignore = "needs an engine, a game, a map and a replay recorded with them"]
    fn a_real_replay_reproduces_under_the_analysis_game() {
        let var = |name: &str| std::env::var(name).ok().filter(|v| !v.is_empty());
        let (Some(replay), Some(engine_dir), Some(data_dirs), Some(timeout)) = (
            var("COILBOX_ANALYSIS_REPLAY"),
            var("COILBOX_ANALYSIS_ENGINE_DIR"),
            var("COILBOX_ANALYSIS_DATA_DIRS"),
            var("COILBOX_ANALYSIS_TIMEOUT_SECS"),
        ) else {
            eprintln!(
                "did nothing: set COILBOX_ANALYSIS_REPLAY, COILBOX_ANALYSIS_ENGINE_DIR, \
                 COILBOX_ANALYSIS_DATA_DIRS and COILBOX_ANALYSIS_TIMEOUT_SECS to run it"
            );
            return;
        };
        reproduce(&Reproduce {
            replay: Path::new(&replay),
            engine_dir: Path::new(&engine_dir),
            data_dirs: &data_dirs,
            timeout: Duration::from_secs(timeout.parse().expect("seconds")),
            substitute: var("COILBOX_ANALYSIS_LOGGER")
                .map(|path| std::fs::read_to_string(path).expect("the substitute gadget")),
            substitute_reads: var("COILBOX_ANALYSIS_LOGGER_READS").is_some(),
            record: var("COILBOX_ANALYSIS_RECORD").map(PathBuf::from),
            record_sight: var("COILBOX_ANALYSIS_RECORD_SIGHT").is_some(),
            keep: var("COILBOX_ANALYSIS_KEEP").map(PathBuf::from),
        });
    }

    /// What [`reproduce`] runs.
    pub(super) struct Reproduce<'a> {
        pub replay: &'a Path,
        pub engine_dir: &'a Path,
        /// Separated the way `SPRING_DATADIR` is.
        pub data_dirs: &'a str,
        pub timeout: Duration,
        pub substitute: Option<String>,
        pub substitute_reads: bool,
        pub record: Option<PathBuf>,
        /// Whether the recorder also writes sight (issue #5631).
        pub record_sight: bool,
        pub keep: Option<PathBuf>,
    }

    /// The body of [`a_real_replay_reproduces_under_the_analysis_game`], for
    /// the tests that play their own match first. Gives the run.
    pub(super) fn reproduce(asked: &Reproduce) -> AnalysisRun {
        let Reproduce {
            replay,
            engine_dir,
            data_dirs,
            timeout,
            ..
        } = *asked;
        let substitute = asked.substitute.clone();
        let perturbed = substitute.as_ref().filter(|_| !asked.substitute_reads);
        let record = asked.record.clone();
        let replay = replay.to_path_buf();
        let before = hash_of(&replay);
        let scratch = tempfile::tempdir().unwrap();
        // An engine left to find its own configuration rewrites this file in
        // every data directory it is given.
        let settings: Vec<(PathBuf, u64, std::time::SystemTime)> = data_dirs
            .split(coilbox_proc::DATADIR_SEP)
            .map(|dir| PathBuf::from(dir).join("springsettings.cfg"))
            .filter(|path| path.is_file())
            .map(|path| {
                let modified = std::fs::metadata(&path).unwrap().modified().unwrap();
                (path.clone(), hash_of(&path), modified)
            })
            .collect();

        let started = std::time::Instant::now();
        let run = analyse_with(
            &AnalysisRequest {
                replay: replay.clone(),
                engine_dir: engine_dir.to_path_buf(),
                data_dirs: data_dirs
                    .split(coilbox_proc::DATADIR_SEP)
                    .map(PathBuf::from)
                    .collect(),
                game: None,
                game_short_name: None,
                scratch_root: scratch.path().to_path_buf(),
                timeout,
                record: record.clone(),
                record_sight: asked.record_sight,
            },
            &RunControl::default(),
            &|_| {},
            &UnitsyncLookup,
            substitute.as_deref().unwrap_or(game::LOGGER),
        )
        .expect("the run");
        eprintln!(
            "the analysis run took {:.2} s",
            started.elapsed().as_secs_f64()
        );

        eprintln!("{}", serde_json::to_string_pretty(&run.report).unwrap());
        eprintln!("recording: {:?}", run.recording);
        match (&record, &run.recording) {
            (Some(to), Some(RecordingOutcome::Kept { path, bytes })) => {
                assert_eq!(path, to);
                assert_eq!(std::fs::metadata(to).unwrap().len(), *bytes);
                assert!(*bytes > 0, "the recording is empty");
                // Thinned beside the dump, so a measurement has the track's
                // size too.
                let track = to.with_extension("cbtrack");
                let options = coilbox_track_thin::ThinOptions::default();
                coilbox_track_thin::thin_dump(to, &track, &options).expect("the dump thins");
                eprintln!(
                    "dump {bytes} bytes, track {} bytes at {}",
                    std::fs::metadata(&track).unwrap().len(),
                    track.display()
                );
            }
            (None, None) => {}
            other => panic!("the recording was not kept: {other:?}"),
        }
        assert_eq!(hash_of(&replay), before, "the replay was changed");
        for (path, hash, modified) in settings {
            assert_eq!(hash_of(&path), hash, "{} was changed", path.display());
            assert_eq!(
                std::fs::metadata(&path).unwrap().modified().unwrap(),
                modified,
                "{} was rewritten",
                path.display()
            );
        }
        assert_eq!(
            std::fs::read_dir(scratch.path()).unwrap().count(),
            0,
            "the scratch folder was left behind"
        );
        // Counts, never the absence of errors.
        assert_eq!(run.report.counts.header, 1, "the logger did not load");
        assert_eq!(run.report.counts.game_over, 1, "the game never ended");
        assert!(run.report.counts.unit_created > 0);
        assert!(run.report.counts.unit_destroyed > 0);
        if perturbed.is_some() {
            assert_eq!(run.report.status, AnalysisStatus::Diverged);
            assert!(run.events.is_none());
        } else {
            assert_eq!(run.report.status, AnalysisStatus::Reproduced);
            let counts = run.report.counts;
            assert_eq!(
                run.events.as_ref().expect("events").len(),
                counts.header
                    + counts.unit_def
                    + counts.game_start
                    + counts.unit_created
                    + counts.unit_finished
                    + counts.unit_destroyed
                    + counts.unit_given
                    + counts.start_unit_position
                    + counts.start_unit_replaced
                    + counts.damage
                    + counts.unit_damage
                    + counts.unit_type_damage
                    + counts.game_over
                    + counts.unknown
            );
            if let Some(keep) = asked.keep.clone() {
                let events = run.events.as_deref().expect("events");
                std::fs::create_dir_all(&keep).unwrap();
                let lines: String = events.iter().map(|line| format!("{line}\n")).collect();
                std::fs::write(keep.join("events.jsonl"), &lines).unwrap();
                let provenance = store::Provenance::of("0123456789abcdef0123456789abcdef", &run, 0)
                    .expect("a run that reproduced is stored");
                let stored = store::write(&keep, &provenance, Some(events)).expect("the store");
                eprintln!(
                    "kept {} lines, {} bytes of JSON, {stored} bytes stored",
                    events.len(),
                    lines.len()
                );
            }
        }
        run
    }

    /// The unit type the check reads from the track: its name, then metal
    /// cost, energy cost and longest weapon range in elmos. These are what the
    /// unitsync worker's `--unit-dataset` reads from Splinter Faction 0.2.01's
    /// files, so they do not come from the recorder they check.
    const KNOWN_UNIT_TYPE: (&str, f32, f32, f32) = ("fedak", 68.0, 204.0, 400.0);

    /// Record a real Splinter Faction replay the way the app does, thin it,
    /// and check the track's unit types (issue #5634): one known unit type's
    /// cost and longest range, and that the match stats file made from the
    /// track's unit types is the one made from the log's `unit_def` lines.
    /// Then checks that each team's `unit_type_damage` pairs add up to what its
    /// `unit_damage` lines dealt (issue #5629).
    ///
    /// Checks the same on any replay, where
    /// `the_rewind_recorder_records_its_fixture_match` checks a scripted one.
    /// Reads what to run from the environment and does nothing without it:
    ///
    /// - `COILBOX_UNIT_TYPES_REPLAY`: a replay of Splinter Faction 0.2.01 in
    ///   which a unit of [`KNOWN_UNIT_TYPE`] is made. Work on a copy.
    /// - `COILBOX_UNIT_TYPES_ENGINE_DIR`: the folder of the engine it was
    ///   recorded with.
    /// - `COILBOX_UNIT_TYPES_DATA_DIRS`: the content folders holding its game
    ///   and map, separated the way `SPRING_DATADIR` is.
    /// - `COILBOX_UNIT_TYPES_KEEP_TRACK`: optional, a path to copy the thinned
    ///   track to.
    /// - `COILBOX_UNIT_TYPES_KEEP_LOG`: optional, a path to write the event log
    ///   to, every line as the logger wrote it. The match stats `measure`
    ///   example reads it with the track.
    #[test]
    #[ignore = "needs an engine and Splinter Faction"]
    fn a_recorded_track_gives_the_unit_types_the_log_gives() {
        let var = |name: &str| std::env::var(name).ok().filter(|v| !v.is_empty());
        let (Some(replay), Some(engine_dir), Some(data_dirs)) = (
            var("COILBOX_UNIT_TYPES_REPLAY"),
            var("COILBOX_UNIT_TYPES_ENGINE_DIR"),
            var("COILBOX_UNIT_TYPES_DATA_DIRS"),
        ) else {
            eprintln!(
                "did nothing: set COILBOX_UNIT_TYPES_REPLAY, COILBOX_UNIT_TYPES_ENGINE_DIR and \
                 COILBOX_UNIT_TYPES_DATA_DIRS to run it"
            );
            return;
        };
        let game_id = store::replay_key(Path::new(&replay)).expect("the replay's game id");
        let scratch = tempfile::tempdir().unwrap();
        let out = tempfile::tempdir().unwrap();
        let dump = out.path().join("recording.dump");
        let started = std::time::Instant::now();
        let run = analyse_with(
            &AnalysisRequest {
                replay: PathBuf::from(replay),
                engine_dir: PathBuf::from(engine_dir),
                data_dirs: data_dirs
                    .split(coilbox_proc::DATADIR_SEP)
                    .map(PathBuf::from)
                    .collect(),
                game: None,
                game_short_name: None,
                scratch_root: scratch.path().to_path_buf(),
                timeout: Duration::from_secs(1800),
                record: Some(dump.clone()),
                record_sight: false,
            },
            &RunControl::default(),
            &|_| {},
            &UnitsyncLookup,
            game::LOGGER,
        )
        .expect("the run");
        let engine_seconds = started.elapsed().as_secs_f64();
        assert_eq!(run.report.status, AnalysisStatus::Reproduced);
        assert!(
            matches!(run.recording, Some(RecordingOutcome::Kept { .. })),
            "the recording was not kept: {:?}",
            run.recording
        );

        let track = out.path().join("recording.cbtrack");
        // Named as the app names a stored track: the replay's game id, and the
        // game it was recorded on rather than the generated one it ran in.
        let options = coilbox_track_thin::ThinOptions {
            game_id: crate::demo::track_store::id_bytes(&game_id).expect("a game id"),
            game: Some(run.report.recorded_game.clone()).filter(|game| !game.trim().is_empty()),
            ..coilbox_track_thin::ThinOptions::default()
        };
        coilbox_track_thin::thin_dump(&dump, &track, &options).expect("the dump thins");
        if let Some(keep) = var("COILBOX_UNIT_TYPES_KEEP_TRACK") {
            std::fs::copy(&track, &keep).expect("the track is copied");
        }
        eprintln!(
            "run with recording: {engine_seconds:.1} s, dump {} bytes, track {} bytes",
            std::fs::metadata(&dump).unwrap().len(),
            std::fs::metadata(&track).unwrap().len()
        );
        let open = || {
            coilbox_track::TrackReader::open(std::io::BufReader::new(
                std::fs::File::open(&track).unwrap(),
            ))
            .unwrap()
        };
        let info = open().info().unwrap();
        assert_eq!(info.unit_types.len(), info.unit_defs.len());
        let (name, metal, energy, range) = KNOWN_UNIT_TYPE;
        let known = info
            .unit_defs
            .iter()
            .position(|n| n == name)
            .map(|i| &info.unit_types[i])
            .expect("the known unit type is in the track");
        eprintln!("{name} in the track: {known:?}");
        assert_eq!(
            (known.metal_cost, known.energy_cost, known.max_weapon_range),
            (metal, energy, range)
        );

        let text: String = run
            .events
            .as_deref()
            .expect("events")
            .iter()
            .map(|line| format!("{line}\n"))
            .collect();
        if let Some(keep) = var("COILBOX_UNIT_TYPES_KEEP_LOG") {
            std::fs::write(&keep, &text).expect("the log is written");
        }
        let log = coilbox_replay::analysis::log::parse_log(&text);
        let defs = coilbox_replay::analysis::log::unit_defs_of(&log.lines)
            .expect("the log's unit_def lines");
        let from_log = coilbox_match_stats::compute(&log, &defs, 0, &mut open()).unwrap();
        let from_track = coilbox_match_stats::compute_from_track(&log, 0, &mut open()).unwrap();
        let types = from_track.unit_types.as_ref().expect("unit types");
        eprintln!(
            "{} unit types from the track, {} from the log",
            types.name.len(),
            from_log.unit_types.as_ref().map_or(0, |t| t.name.len())
        );
        assert!(!types.name.is_empty());
        assert_eq!(from_track.unit_types, from_log.unit_types);
        assert_eq!(from_track, from_log);

        type_damage_adds_up(&log, run.events.as_deref().expect("events"));

        // Thinning has already checked every sample's flags, shield charge and
        // stockpile against the track. This checks the recording has a state
        // in it at all. Of the five, the replay this was written against,
        // 2026-11-27_13-09-52-305_Altair_Crossing_V4.1, has cloaked units
        // and none of the others.
        let states = unit_states(&mut open());
        eprintln!("units in each state in the track: {states:?}");
        assert!(states.cloaked > 0, "no unit is ever cloaked: {states:?}");
        if states.shielded > 0 {
            assert!(
                states.shield_below_full > 0,
                "every shield is always full: {states:?}"
            );
        }
        eprintln!(
            "never seen: {}",
            [
                ("stunned", states.stunned),
                ("carried", states.carried),
                ("shielded", states.shielded),
                ("stockpiled", states.stockpiled),
            ]
            .iter()
            .filter(|(_, n)| *n == 0)
            .map(|(name, _)| *name)
            .collect::<Vec<_>>()
            .join(", ")
        );
    }

    /// Runs the analysis on a replay a dedicated server recorded, such as any
    /// Zero-K replay, and prints what the check found (issue #5699). Such a
    /// replay has no team totals, so the run is checked only on the desync
    /// warnings, the winners and the game over frame. A Beyond All Reason
    /// autohost's replay has each team's final totals, and the run is checked
    /// on those too (issue #5719). Reads what to run from the environment and
    /// does nothing without it:
    ///
    /// - `COILBOX_SERVER_REPLAY`: the replay.
    /// - `COILBOX_SERVER_REPLAY_ENGINE_DIR`: the engine to play it on.
    /// - `COILBOX_SERVER_REPLAY_DATA_DIRS`: the content folders holding its
    ///   game and map, separated the way `SPRING_DATADIR` is.
    /// - `COILBOX_SERVER_REPLAY_AS_ENGINE`: optional. The engine refuses a
    ///   replay recorded by another engine version, so a copy whose header
    ///   names this version is played instead. The match may then drift from
    ///   the one that was played, which the check is there to say.
    #[test]
    #[ignore = "needs an engine, a server recorded replay and its game"]
    fn a_server_recorded_replay_is_checked_on_what_it_holds() {
        let var = |name: &str| std::env::var(name).ok().filter(|v| !v.is_empty());
        let (Some(replay), Some(engine_dir), Some(data_dirs)) = (
            var("COILBOX_SERVER_REPLAY"),
            var("COILBOX_SERVER_REPLAY_ENGINE_DIR"),
            var("COILBOX_SERVER_REPLAY_DATA_DIRS"),
        ) else {
            eprintln!(
                "did nothing: set COILBOX_SERVER_REPLAY, COILBOX_SERVER_REPLAY_ENGINE_DIR and \
                 COILBOX_SERVER_REPLAY_DATA_DIRS to run it"
            );
            return;
        };
        let scratch = tempfile::tempdir().unwrap();
        let replay = match var("COILBOX_SERVER_REPLAY_AS_ENGINE") {
            None => PathBuf::from(replay),
            Some(version) => {
                let (mut bytes, _) =
                    coilbox_replay::demofile::read_all_maybe_gzip(Path::new(&replay)).unwrap();
                let at = coilbox_replay::demofile::OFF_VERSION_STRING;
                bytes[at..at + 256].fill(0);
                bytes[at..at + version.len()].copy_from_slice(version.as_bytes());
                let copy = scratch.path().join("replay.sdf");
                std::fs::write(&copy, bytes).unwrap();
                copy
            }
        };
        let (_, outcome) =
            coilbox_replay::analysis::divergence::read_recorded_outcome(&replay).unwrap();
        let outcome = outcome.expect("a replay with an outcome to check");
        let run = analyse_with(
            &AnalysisRequest {
                replay,
                engine_dir: PathBuf::from(engine_dir),
                data_dirs: data_dirs
                    .split(coilbox_proc::DATADIR_SEP)
                    .map(PathBuf::from)
                    .collect(),
                game: None,
                game_short_name: None,
                scratch_root: scratch.path().join("run"),
                timeout: Duration::from_secs(3600),
                record: None,
                record_sight: false,
            },
            &RunControl::default(),
            &|_| {},
            &UnitsyncLookup,
            game::LOGGER,
        )
        .expect("the run");
        let report = &run.report;
        eprintln!(
            "status {:?}, totals unchecked {}, match {} s, engine took {:.0} s, exit {:?}",
            report.status,
            report.totals_unchecked,
            report.match_seconds,
            report.exit.wall_seconds,
            report.exit.code
        );
        for d in &report.disagreements {
            eprintln!(
                "disagreement: {} {:?}: recorded {}, observed {}",
                d.figure, d.team, d.recorded, d.observed
            );
        }
        for line in &report.log_excerpt {
            eprintln!("engine: {line}");
        }
        assert_eq!(report.totals_unchecked, !outcome.has_totals());
        assert!(
            matches!(
                report.status,
                AnalysisStatus::Reproduced | AnalysisStatus::Diverged
            ),
            "the run did not reach the end: {:?}",
            report.status
        );
    }

    /// Checks a real match's `unit_type_damage` line against its `unit_damage`
    /// lines (issue #5629): for each team, the damage in its pairs adds up to
    /// the `dealt` of its units, give or take each line's rounding to a tenth.
    /// Prints what the line adds to the log the hub is sent.
    fn type_damage_adds_up(log: &coilbox_replay::analysis::log::EventLog, raw: &[String]) {
        use coilbox_replay::analysis::log::{hub_events, kind_of, LogLine};
        use std::collections::BTreeMap;
        let lines: Vec<_> = log
            .lines
            .iter()
            .filter_map(|line| match line {
                LogLine::UnitTypeDamage(line) => Some(line),
                _ => None,
            })
            .collect();
        assert_eq!(lines.len(), 1, "one unit_type_damage line");
        // team -> (sum from the pairs, sum of dealt, lines added up)
        let mut sums: BTreeMap<i32, (f64, f64, usize)> = BTreeMap::new();
        let mut kills = 0;
        for entry in lines[0].entries() {
            let sum = sums.entry(entry.team).or_default();
            sum.0 += entry.damage;
            sum.2 += 1;
            kills += entry.kills;
        }
        for (team, dealt) in log.lines.iter().filter_map(|line| match line {
            LogLine::UnitDamage(line) => Some((line.team, line.dealt?)),
            _ => None,
        }) {
            let sum = sums.entry(team).or_default();
            sum.1 += dealt;
            sum.2 += 1;
        }
        eprintln!(
            "unit_type_damage: {} pairs, {kills} kills",
            lines[0].pairs.len() / 6
        );
        for (team, (pairs, dealt, count)) in &sums {
            eprintln!("  team {team}: pairs {pairs:.1}, dealt {dealt:.1}, over {count} lines");
            assert!(
                (pairs - dealt).abs() <= 0.05 * *count as f64 + 1e-6,
                "team {team}: the pairs add up to {pairs} and its units dealt {dealt}"
            );
        }
        let sent = hub_events(raw).len();
        let without: Vec<String> = raw
            .iter()
            .filter(|line| kind_of(line).as_deref() != Some("unit_type_damage"))
            .cloned()
            .collect();
        eprintln!(
            "the log the hub is sent: {} bytes without the line, {sent} with it",
            hub_events(&without).len()
        );
    }

    /// How many of a track's units were ever in each state its status keys
    /// hold (issue #5627), by serial.
    #[derive(Debug, Default)]
    struct UnitStates {
        cloaked: usize,
        stunned: usize,
        carried: usize,
        shielded: usize,
        stockpiled: usize,
        /// Of the units with a shield, those whose charge was ever below full.
        shield_below_full: usize,
    }

    fn unit_states<R: std::io::Read + std::io::Seek>(
        track: &mut coilbox_track::TrackReader<R>,
    ) -> UnitStates {
        use coilbox_track::status_flag;
        use std::collections::HashSet;
        let mut seen: [HashSet<u32>; 6] = Default::default();
        for k in 0..track.header().window_count as usize {
            for wu in track.window(k).unwrap().units {
                let u = &wu.unit;
                for key in &u.status {
                    let found = [
                        key.flags & status_flag::CLOAKED != 0,
                        key.flags & status_flag::STUNNED != 0,
                        key.flags & status_flag::CARRIED != 0,
                        key.shield != 0,
                        key.stockpile != 0,
                        key.shield != 0 && key.shield < coilbox_track::FRACTION_FULL,
                    ];
                    for (set, found) in seen.iter_mut().zip(found) {
                        if found {
                            set.insert(u.serial);
                        }
                    }
                }
            }
        }
        let [cloaked, stunned, carried, shielded, stockpiled, shield_below_full] =
            seen.map(|s| s.len());
        UnitStates {
            cloaked,
            stunned,
            carried,
            shielded,
            stockpiled,
            shield_below_full,
        }
    }
}

/// The child process of the queue's
/// `a_coilbox_killed_outright_leaves_its_engine_for_the_next_sweep`. It is a
/// test only so that the queue's test can start it as a process of its own, by
/// this path, and it does nothing otherwise.
#[cfg(all(test, unix))]
mod killed_child {
    use super::launch::{run_headless, Launch, RunControl, PID_FILE};
    use coilbox_replay::analysis::launch::fixture::fake_engine;
    use std::path::PathBuf;
    use std::time::Duration;

    #[test]
    #[ignore = "started as a child process by the queue's killed coilbox test"]
    fn the_coilbox_that_gets_killed() {
        let Some(root) = std::env::var_os("COILBOX_KILLED_RUN_ROOT") else {
            return;
        };
        let scratch = PathBuf::from(root).join(format!("run-{}-0", std::process::id()));
        std::fs::create_dir_all(&scratch).unwrap();
        let engine = fake_engine(&scratch, "while :; do sleep 1; done");
        let _ = run_headless(
            &Launch {
                engine: &engine,
                demo: &scratch.join("replay.sdfz"),
                write_dir: &scratch.join("write"),
                config: &scratch.join("engine.cfg"),
                pid_file: &scratch.join(PID_FILE),
                data_dirs: &[],
                log: &scratch.join("engine.log"),
                timeout: Duration::from_secs(60),
                on_poll: &|| {},
            },
            &RunControl::default(),
        );
    }
}
