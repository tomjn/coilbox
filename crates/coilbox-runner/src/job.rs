//! The steps a claim and the `analyse` command share: read the replay, get what
//! it needs, run it under the logger and recorder, thin the recording into a
//! track, and say what the result means to the hub.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use coilbox_replay::analysis::launch::RunControl;
use coilbox_replay::analysis::{
    analyse_replay, run_timeout, AnalysisRequest, AnalysisRun, AnalysisStatus, RecordingOutcome,
};
use coilbox_replay::demofile::{find_game, parse_tdf, read_header_and_script};

use crate::budget;
use crate::content::{Content, Say};
use crate::hub::Reason;
use crate::lookup::ArchiveLookup;

/// What the replay file says it needs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Facts {
    pub game_id: String,
    pub engine: String,
    pub game: String,
    pub map: String,
    /// The match's length in game seconds, from the header.
    pub match_seconds: u32,
}

impl Facts {
    /// The usage keys of what this replay needs.
    pub fn keys(&self) -> std::collections::HashSet<String> {
        [
            budget::engine_key(&self.engine),
            budget::game_key(&self.game),
            budget::map_key(&self.map),
        ]
        .into()
    }
}

/// Read the engine, game and map from the replay itself, since a claim's can
/// be null.
pub fn read_facts(replay: &Path) -> Result<Facts, String> {
    let raw = read_header_and_script(replay)?;
    let script = parse_tdf(&raw.script);
    let game = find_game(&script);
    let field = |key: &str| {
        game.get(key)
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .map(str::to_string)
            .ok_or_else(|| format!("the replay's start script has no {key}"))
    };
    let engine = raw.engine_version.trim().to_string();
    if engine.is_empty() {
        return Err("the replay's header names no engine".into());
    }
    Ok(Facts {
        game_id: raw.game_id.to_ascii_lowercase(),
        engine,
        game: field("gametype")?,
        map: field("mapname")?,
        match_seconds: raw.game_time,
    })
}

/// Get the engine, game and map, in that order. Answers the engine's folder, or
/// the reason to report and what went wrong.
pub async fn prepare(
    content: &Content,
    facts: &Facts,
    say: Say<'_>,
) -> Result<PathBuf, (Reason, String)> {
    say(&format!("engine {}", facts.engine));
    let engine = content
        .engine(&facts.engine, say)
        .await
        .map_err(|e| (Reason::NoEngine, e))?;
    say(&format!("game {}", facts.game));
    content
        .game(&facts.game, say)
        .await
        .map_err(|e| (Reason::NoGame, e))?;
    say(&format!("map {}", facts.map));
    content
        .map(&facts.map, say)
        .await
        .map_err(|e| (Reason::NoMap, e))?;
    Ok(engine)
}

/// A finished run, and how large its scratch folder grew.
pub struct Ran {
    pub run: Result<AnalysisRun, String>,
    pub scratch_peak: u64,
}

/// How often the scratch folder's size is measured while the engine runs. A
/// choice: the folder holds a handful of files, so walking it is cheap, and
/// the recording grows steadily rather than in bursts.
const SIZE_EVERY: Duration = Duration::from_secs(2);

/// Run the replay under the logger and the recorder. `scratch` is this job's
/// own folder: the run makes its folder inside it and leaves the recording at
/// `scratch/recording.dump`.
pub async fn run(
    replay: PathBuf,
    engine_dir: PathBuf,
    content_dir: PathBuf,
    scratch: PathBuf,
    match_seconds: u32,
    control: Arc<RunControl>,
) -> Ran {
    let peak = Arc::new(AtomicU64::new(0));
    let measured = peak.clone();
    let request = AnalysisRequest {
        replay,
        engine_dir,
        data_dirs: vec![content_dir],
        game: None,
        // The game's own adapter is read through the lookup, as the app does.
        game_short_name: None,
        scratch_root: scratch.join("run"),
        timeout: run_timeout(match_seconds),
        record: Some(dump_path(&scratch)),
        record_sight: false,
    };
    let run = tokio::task::spawn_blocking(move || {
        let last = std::cell::Cell::new(None::<Instant>);
        let on_poll = |_| {
            if last.get().is_some_and(|at| at.elapsed() < SIZE_EVERY) {
                return;
            }
            last.set(Some(Instant::now()));
            measured.fetch_max(budget::size_of(&scratch), Ordering::Relaxed);
        };
        analyse_replay(&request, &control, &on_poll, &ArchiveLookup)
    })
    .await
    .unwrap_or_else(|e| Err(format!("the run stopped: {e}")));
    Ran {
        run,
        scratch_peak: peak.load(Ordering::Relaxed),
    }
}

/// Where a job's recording is left.
pub fn dump_path(scratch: &Path) -> PathBuf {
    scratch.join("recording.dump")
}

/// Where a job's track is written.
pub fn track_path(scratch: &Path) -> PathBuf {
    scratch.join("track.cbtrack")
}

/// A game id as the 16 bytes a track's header holds. Mirrors `id_bytes` in the
/// content plugin's `track_store.rs`.
pub fn id_bytes(game_id: &str) -> Option<[u8; 16]> {
    let mut out = [0u8; 16];
    for (i, byte) in out.iter_mut().enumerate() {
        *byte = u8::from_str_radix(game_id.get(i * 2..i * 2 + 2)?, 16).ok()?;
    }
    (game_id.len() == 32).then_some(out)
}

/// Thin a reproduced run's recording into a track, as `record_track` in the
/// content plugin's analysis queue does. Answers the track's size.
pub async fn thin(
    run: &AnalysisRun,
    scratch: &Path,
    game_id: &str,
    control: Arc<RunControl>,
) -> Result<u64, String> {
    match &run.recording {
        Some(RecordingOutcome::Kept { .. }) => {}
        Some(RecordingOutcome::NotWritten) => {
            return Err(
                "the recorder wrote no file, so it did not load or could not open one".into(),
            )
        }
        Some(RecordingOutcome::NotKept(why)) => return Err(why.clone()),
        None => return Err("the run was not asked to record".into()),
    }
    let game_id_bytes = id_bytes(game_id).ok_or_else(|| format!("{game_id:?} is not a game id"))?;
    let options = coilbox_track_thin::ThinOptions {
        game_id: game_id_bytes,
        // The dump names the generated game it was recorded in.
        game: Some(run.report.recorded_game.clone()).filter(|g| !g.trim().is_empty()),
        ..coilbox_track_thin::ThinOptions::default()
    };
    let dump = dump_path(scratch);
    let track = track_path(scratch);
    tokio::task::spawn_blocking(move || {
        coilbox_track_thin::thin_dump_cancellable(&dump, &track, &options, &|| {
            control.was_cancelled()
        })
        .map(|report| report.bytes)
        .map_err(|e| format!("could not thin the recording into a track: {e}"))
    })
    .await
    .map_err(|e| format!("the thinning stopped: {e}"))?
}

/// What a run means for the claim.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Verdict {
    /// The run reproduced the match. Send the results.
    Reproduced,
    /// Tell the hub the claim failed, and why.
    Fail(Reason, String),
    /// The run was stopped from outside: a signal or a lapsed claim. Report
    /// nothing.
    Stopped,
}

/// How many disagreements a `diverged` detail names. The rest are counted.
const DISAGREEMENTS_NAMED: usize = 10;

/// Map a run to the hub's failure reasons.
pub fn verdict(run: &Result<AnalysisRun, String>) -> Verdict {
    let run = match run {
        Ok(run) => run,
        // Nothing ran: the replay has no recorded end, or the installed game
        // could not be read.
        Err(e) => return Verdict::Fail(Reason::Crashed, e.clone()),
    };
    let report = &run.report;
    if report.exit.cancelled {
        return Verdict::Stopped;
    }
    match report.status {
        AnalysisStatus::Reproduced => Verdict::Reproduced,
        AnalysisStatus::Diverged => {
            let mut lines: Vec<String> = report
                .disagreements
                .iter()
                .take(DISAGREEMENTS_NAMED)
                .map(|d| {
                    let team = d.team.map(|t| format!(" for team {t}")).unwrap_or_default();
                    format!(
                        "{}{team}: the replay recorded {}, the run saw {}",
                        d.figure, d.recorded, d.observed
                    )
                })
                .collect();
            let more = report
                .disagreements
                .len()
                .saturating_sub(DISAGREEMENTS_NAMED);
            if more > 0 {
                lines.push(format!("and {more} more"));
            }
            Verdict::Fail(
                Reason::Diverged,
                format!(
                    "The run disagreed with the replay on {} figures.\n{}",
                    report.disagreements.len(),
                    lines.join("\n")
                ),
            )
        }
        AnalysisStatus::Incomplete | AnalysisStatus::LoggerNotLoaded if report.exit.timed_out => {
            Verdict::Fail(
                Reason::Timeout,
                format!(
                    "The engine had not finished after {:.0} seconds, for a match of {} seconds.",
                    report.exit.wall_seconds, report.match_seconds
                ),
            )
        }
        AnalysisStatus::Incomplete | AnalysisStatus::LoggerNotLoaded => {
            let mut detail = match (report.exit.code, report.exit.signal) {
                (_, Some(signal)) => format!("The engine stopped on signal {signal}"),
                (Some(code), None) => format!("The engine exited with code {code}"),
                (None, None) => "The engine stopped".to_string(),
            };
            detail.push_str(if report.status == AnalysisStatus::LoggerNotLoaded {
                " before the replay logger loaded."
            } else {
                " before the end of the match."
            });
            if !report.log_excerpt.is_empty() {
                detail.push('\n');
                detail.push_str(&report.log_excerpt.join("\n"));
            }
            Verdict::Fail(Reason::Crashed, detail)
        }
    }
}

/// The engine's peak memory in bytes, from `getrusage(RUSAGE_CHILDREN)`: the
/// largest resident size of any child this process has waited for. Linux gives
/// it in kilobytes and macOS in bytes. `None` where there is no `getrusage`.
pub fn children_peak_memory() -> Option<u64> {
    #[cfg(unix)]
    {
        // SAFETY: getrusage writes only into the struct it is given, which is
        // zeroed, sized for it and lives for the call.
        let mut usage: libc::rusage = unsafe { std::mem::zeroed() };
        if unsafe { libc::getrusage(libc::RUSAGE_CHILDREN, &mut usage) } != 0 {
            return None;
        }
        let maxrss = u64::try_from(usage.ru_maxrss).ok()?;
        Some(if cfg!(target_os = "macos") {
            maxrss
        } else {
            maxrss * 1024
        })
    }
    #[cfg(not(unix))]
    {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use coilbox_replay::analysis::divergence::Disagreement;
    use coilbox_replay::analysis::launch::EngineExit;
    use coilbox_replay::analysis::log::EventCounts;
    use coilbox_replay::analysis::AnalysisReport;

    fn run_with(status: AnalysisStatus, exit: EngineExit) -> AnalysisRun {
        AnalysisRun {
            report: AnalysisReport {
                status,
                base_game: "G 1".into(),
                recorded_game: "G 1".into(),
                recorded_engine: "2025.06.21".into(),
                match_seconds: 600,
                exit,
                header: None,
                counts: EventCounts::default(),
                malformed_lines: 0,
                truncated: false,
                disagreements: Vec::new(),
                totals_unchecked: false,
                log_excerpt: vec!["Fatal: out of cheese".into()],
            },
            events: None,
            recording: None,
        }
    }

    fn exit(
        code: Option<i32>,
        signal: Option<i32>,
        timed_out: bool,
        cancelled: bool,
    ) -> EngineExit {
        EngineExit {
            code,
            signal,
            timed_out,
            cancelled,
            wall_seconds: 900.0,
        }
    }

    #[test]
    fn each_result_maps_to_the_hub_s_reason() {
        let clean = exit(Some(0), None, false, false);
        assert_eq!(
            verdict(&Ok(run_with(AnalysisStatus::Reproduced, clean.clone()))),
            Verdict::Reproduced
        );
        assert!(matches!(
            verdict(&Ok(run_with(
                AnalysisStatus::Incomplete,
                exit(None, Some(9), true, false)
            ))),
            Verdict::Fail(Reason::Timeout, _)
        ));
        let Verdict::Fail(Reason::Crashed, detail) = verdict(&Ok(run_with(
            AnalysisStatus::Incomplete,
            exit(None, Some(11), false, false),
        ))) else {
            panic!("crashed");
        };
        assert!(detail.contains("signal 11"));
        assert!(detail.contains("Fatal: out of cheese"));
        assert!(matches!(
            verdict(&Ok(run_with(
                AnalysisStatus::LoggerNotLoaded,
                exit(Some(1), None, false, false)
            ))),
            Verdict::Fail(Reason::Crashed, _)
        ));
        assert_eq!(
            verdict(&Err("this replay never recorded a game over".into())),
            Verdict::Fail(
                Reason::Crashed,
                "this replay never recorded a game over".into()
            )
        );
        assert_eq!(
            verdict(&Ok(run_with(
                AnalysisStatus::Incomplete,
                exit(None, Some(9), false, true)
            ))),
            Verdict::Stopped
        );
    }

    /// A run of a replay a server recorded, which holds no team totals, is
    /// sent when it agreed and failed as diverged when it did not (#5706).
    #[test]
    fn a_partly_checked_run_is_judged_as_any_other() {
        let clean = exit(Some(0), None, false, false);
        let mut agreed = run_with(AnalysisStatus::Reproduced, clean.clone());
        agreed.report.totals_unchecked = true;
        assert_eq!(verdict(&Ok(agreed)), Verdict::Reproduced);

        let mut diverged = run_with(AnalysisStatus::Diverged, clean);
        diverged.report.totals_unchecked = true;
        assert!(matches!(
            verdict(&Ok(diverged)),
            Verdict::Fail(Reason::Diverged, _)
        ));
    }

    #[test]
    fn a_diverged_run_names_its_first_disagreements() {
        let mut run = run_with(AnalysisStatus::Diverged, exit(Some(0), None, false, false));
        run.report.disagreements = (0..12)
            .map(|i| Disagreement {
                figure: format!("metal_used{i}"),
                team: Some(1),
                recorded: "10".into(),
                observed: "11".into(),
                difference: Some(1.0),
                last_unit: None,
            })
            .collect();
        let Verdict::Fail(Reason::Diverged, detail) = verdict(&Ok(run)) else {
            panic!("diverged");
        };
        assert!(detail.starts_with("The run disagreed with the replay on 12 figures."));
        assert!(detail.contains("metal_used0 for team 1: the replay recorded 10, the run saw 11"));
        assert!(!detail.contains("metal_used10"));
        assert!(detail.ends_with("and 2 more"));
    }

    #[test]
    fn a_game_id_is_32_hex_digits() {
        let bytes = id_bytes("9f2c4b1ad07e5386c1f4a92b6e8d0375").unwrap();
        assert_eq!(bytes[0], 0x9f);
        assert_eq!(bytes[15], 0x75);
        assert!(id_bytes("9f2c").is_none());
        assert!(id_bytes("zz2c4b1ad07e5386c1f4a92b6e8d0375").is_none());
        assert!(id_bytes("9f2c4b1ad07e5386c1f4a92b6e8d037500").is_none());
    }

    #[test]
    fn the_replay_says_what_it_needs() {
        let dir = tempfile::tempdir().unwrap();
        let fixture = coilbox_replay::demofile::fixture::DemoFixture::default();
        let path = dir.path().join("r.sdfz");
        std::fs::write(&path, fixture.bytes()).unwrap();
        assert_eq!(
            read_facts(&path).unwrap(),
            Facts {
                game_id: "a0a1a2a3a4a5a6a7a8a9aaabacadaeaf".into(),
                engine: "105.1.2 TEST".into(),
                game: "Beyond All Reason test-30018".into(),
                map: "Valles Marineris 2.6.1".into(),
                match_seconds: 2356,
            }
        );
    }
}
