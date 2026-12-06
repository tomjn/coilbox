//! The divergence check: did the run reproduce the match the replay recorded
//! (issue #1184).
//!
//! A replay is a stream of orders. Playing it back simulates the match again,
//! and the events a run records are only true if that simulation was the same
//! one. The replay says what the real one came to, in its trailer, from the
//! engine that played it: the winning ally teams, the time the game ended, and
//! every team's final totals. So a run is compared with its own replay, and a
//! run that disagrees is reported with the figures that disagreed rather than
//! handed on as events.
//!
//! Three kinds of figure are compared.
//!
//! - What the trailer holds against what the logger read when the game ended:
//!   the winners, every team's sample count, and every team's nineteen totals.
//! - What the logger counted against what the trailer says it should have
//!   counted: a `unit_created` line per unit a team produced and a
//!   `unit_destroyed` line per unit a team lost, and a `unit_given` line per
//!   unit a team was given, gave, captured or had captured. This is the check
//!   on the logger itself, and it is the one a log with events missing fails.
//!   A unit still dying when the game ended has a `unit_destroyed` line but is
//!   not yet in the engine's count, so the game over line names it and its
//!   line is left out.
//! - The engine's own verdict. A replay carries the checksum every player's
//!   simulation had as the match was played, and the engine compares its own
//!   against each one as it plays back, logging `[DESYNC WARNING]` for a frame
//!   that differs (`rts/Net/NetCommands.cpp`). A run with any is a different
//!   match from that frame on. That checksum covers where every object is and
//!   which way it faces, its waypoints, and the random number generator. It
//!   does not cover health or a team's resources.
//!
//! What this catches was measured by perturbing the Splinter Faction match
//! below on purpose, once each. Giving a team 500 metal was caught by the
//! totals alone. Drawing one random number was caught by both: 270 desync
//! warnings, the game a second longer, and twelve totals different. Taking 50
//! health off a unit that then regenerated it was caught by neither, and the
//! log that run wrote was the same as an unperturbed run's, byte for byte. So
//! the check answers for what coilbox records, which is where it is trusted,
//! and not for every value the simulation holds.
//!
//! When the logger gained start units, positions and units that change team,
//! one of its new reads was made a write: a start unit moved 8 elmos, once.
//! The engine caught it on both matches, with 366 desync warnings on the
//! Splinter Faction one and 100 on a 248 second Metal Factions one recorded
//! with a gift and a capture in it. A logger with no `unit_given` lines failed
//! that second match on the four counts alone.
//!
//! A replay a dedicated server recorded has no team totals, which is every
//! Zero-K replay (issue #5699). A run of one is compared on the desync
//! warnings, the winners and its game over frame, and the report says the
//! totals were not checked. See [`RecordedOutcome::NoTotals`].
//!
//! A Beyond All Reason replay its autohost recorded has one sample per team,
//! which is that team's final totals (issue #5719). A run of one is checked on
//! those totals, with the game over frame placed by the stream's first game
//! over report and the sample's frame rather than by the header's length. See
//! [`RecordedOutcome::FinalTotals`].
//!
//! Everything is compared for equality. No tolerance is applied, because none
//! was needed: on the runs measured for this issue every figure matched to the
//! last bit. Those were a 769 second Splinter Faction match
//! (`2026-08-24_00-24-25`, two teams, 23,091 frames) and a 232 second Metal
//! Factions match between two of the game's own AIs (6,976 frames, recorded for
//! the purpose), both on engine `2026.07.01-102-g6e5c5a0`, each played back
//! under the analysis game. The totals are 32 bit floats on both sides and the
//! logger writes enough digits for each to read back as the same float, so a
//! difference of any size is a real one.
//!
//! The final frame is the one figure the trailer does not hold exactly. The
//! header has the game's length in whole seconds, written as the frame divided
//! by the 30 frames a second the engine simulates, and each team's sample count
//! places the end within one statistics period. Both are compared exactly, which
//! pins the frame to the second.

use std::path::Path;

use serde::{Deserialize, Serialize};

use super::log::{unit_defs_of, EventLog, LogLine, LoggedTeam, UnitEvent};
use crate::model::{DemoTrailer, StreamEvent, StreamEventKind, TeamStatSample};
use crate::unit_def::UnitDef;

/// `GAME_SPEED` in `rts/Sim/Misc/GlobalConstants.h`: simulation frames a
/// second. A constant of the engine, not a setting.
pub const FRAMES_PER_SECOND: i32 = 30;

/// One figure the run and the replay disagree on.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Disagreement {
    /// Which figure: `winners`, `gameSeconds`, `teams`, `desyncWarnings`, or a
    /// statistic's name such as `metalProduced`.
    pub figure: String,
    /// The team the figure belongs to, when it is a team's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub team: Option<i32>,
    /// What the replay recorded.
    pub recorded: String,
    /// What the run observed.
    pub observed: String,
    /// Observed minus recorded, for a figure that is a number.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub difference: Option<f64>,
    /// On a count of the logger's unit lines, the team's last line of that
    /// kind, as a lead on where the two counts parted.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_unit: Option<DisagreementUnit>,
}

/// A unit named on a disagreement.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DisagreementUnit {
    pub unit: i32,
    pub frame: i32,
    /// What a player calls the unit, or the definition's key when the game
    /// gives no such name. Absent when the log holds no definitions.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

fn list(values: &[u32]) -> String {
    values
        .iter()
        .map(u32::to_string)
        .collect::<Vec<_>>()
        .join(", ")
}

/// Collects disagreements, so each comparison is one line where it is made.
struct Findings(Vec<Disagreement>);

impl Findings {
    fn count(&mut self, figure: &str, team: Option<i32>, recorded: i64, observed: i64) {
        if recorded != observed {
            self.0.push(Disagreement {
                figure: figure.into(),
                team,
                recorded: recorded.to_string(),
                observed: observed.to_string(),
                difference: Some((observed - recorded) as f64),
                last_unit: None,
            });
        }
    }

    fn total(&mut self, figure: &str, team: i32, recorded: f32, observed: f32) {
        // Exact, see the module comment. Two NaNs are the same answer here.
        if recorded != observed && !(recorded.is_nan() && observed.is_nan()) {
            self.0.push(Disagreement {
                figure: figure.into(),
                team: Some(team),
                recorded: recorded.to_string(),
                observed: observed.to_string(),
                difference: Some(f64::from(observed) - f64::from(recorded)),
                last_unit: None,
            });
        }
    }

    /// A count of the logger's unit lines against the engine's own count.
    fn unit_lines(
        &mut self,
        figure: &str,
        team: i32,
        recorded: i64,
        lines: &[&UnitEvent],
        defs: Option<&[UnitDef]>,
    ) {
        let before = self.0.len();
        self.count(figure, Some(team), recorded, lines.len() as i64);
        if self.0.len() > before {
            self.0[before].last_unit = lines.last().map(|event| DisagreementUnit {
                unit: event.unit,
                frame: event.frame,
                name: name_of(defs, event.def),
            });
        }
    }

    fn team(&mut self, team: i32, recorded: &TeamStatSample, observed: &LoggedTeam) {
        let totals = [
            ("metalUsed", recorded.metal_used, observed.metal_used),
            ("energyUsed", recorded.energy_used, observed.energy_used),
            (
                "metalProduced",
                recorded.metal_produced,
                observed.metal_produced,
            ),
            (
                "energyProduced",
                recorded.energy_produced,
                observed.energy_produced,
            ),
            ("metalExcess", recorded.metal_excess, observed.metal_excess),
            (
                "energyExcess",
                recorded.energy_excess,
                observed.energy_excess,
            ),
            (
                "metalReceived",
                recorded.metal_received,
                observed.metal_received,
            ),
            (
                "energyReceived",
                recorded.energy_received,
                observed.energy_received,
            ),
            ("metalSent", recorded.metal_sent, observed.metal_sent),
            ("energySent", recorded.energy_sent, observed.energy_sent),
            ("damageDealt", recorded.damage_dealt, observed.damage_dealt),
            (
                "damageReceived",
                recorded.damage_received,
                observed.damage_received,
            ),
        ];
        for (figure, recorded, observed) in totals {
            self.total(figure, team, recorded, observed);
        }
        let counts = [
            (
                "unitsProduced",
                recorded.units_produced,
                observed.units_produced,
            ),
            ("unitsDied", recorded.units_died, observed.units_died),
            (
                "unitsReceived",
                recorded.units_received,
                observed.units_received,
            ),
            ("unitsSent", recorded.units_sent, observed.units_sent),
            (
                "unitsCaptured",
                recorded.units_captured,
                observed.units_captured,
            ),
            (
                "unitsOutCaptured",
                recorded.units_out_captured,
                observed.units_out_captured,
            ),
            ("unitsKilled", recorded.units_killed, observed.units_killed),
        ];
        for (figure, recorded, observed) in counts {
            self.count(figure, Some(team), recorded.into(), observed.into());
        }
    }
}

/// A unit's name from the run's own definitions, which number from 1.
fn name_of(defs: Option<&[UnitDef]>, def: i32) -> Option<String> {
    let index = usize::try_from(def).ok()?.checked_sub(1)?;
    let def = defs?.get(index)?;
    Some(def.human_name.clone().unwrap_or_else(|| def.name.clone()))
}

/// How many times the engine said its simulation differed from a recorded
/// player's, in the output of a run.
pub fn desync_warnings(engine_log: &str) -> usize {
    engine_log.matches("[DESYNC WARNING]").count()
}

/// What a replay recorded of how its match ended, and so what a run of it can
/// be checked against.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RecordedOutcome {
    /// A player's engine recorded it. The trailer holds every team's final
    /// totals and the header the game's length at game over.
    Totals,
    /// A dedicated server recorded it (issue #5699). In RecoilEngine the
    /// server writes the winners and leaves the team statistics out, as the
    /// lines that would write them are commented out in
    /// `CGameServer::WriteDemoData`. It writes that block when it shuts down,
    /// so the header's length is the server's last frame rather than the game
    /// over, and its team count leaves out one team too many when the game
    /// has Gaia. The replay's stream still holds each player's game over
    /// report, and `first_report` is the frame of the first. A client sends
    /// that report once it has simulated the game over, and the server has
    /// sent that frame before it records the report, so the run's game over
    /// can be no later.
    NoTotals { first_report: i32 },
    /// A Beyond All Reason autohost recorded it (issue #5719). Its trailer has
    /// one sample per team, as no engine writes one: a server writes none, as
    /// for [`RecordedOutcome::NoTotals`], and a player's engine writes a
    /// sample every statistics period. The one sample is the team's running
    /// totals when the game ended, which `CTeam::SlowUpdate` in
    /// `rts/Sim/Misc/Team.cpp` labels with the frame its next sample was due.
    /// Those totals are the same on every player's machine, and they are what
    /// each player's game sends the server as `NETMSG_TEAMSTAT` from
    /// `CGame::GameEnd`. The header's length is the server's last frame, as
    /// for a server's replay, so `first_report` places the game over instead,
    /// and the sample's frame places it within one statistics period.
    FinalTotals { first_report: i32 },
}

impl RecordedOutcome {
    /// Whether a run was checked against every team's final totals.
    pub fn has_totals(self) -> bool {
        !matches!(self, RecordedOutcome::NoTotals { .. })
    }

    /// The frame of the stream's first game over report, for a replay whose
    /// header's length is not the game over's.
    fn first_report(self) -> Option<i32> {
        match self {
            RecordedOutcome::Totals => None,
            RecordedOutcome::NoTotals { first_report }
            | RecordedOutcome::FinalTotals { first_report } => Some(first_report),
        }
    }
}

/// What the replay recorded of its outcome, or `None` when it recorded none
/// to check a run against.
///
/// A player's engine writes the statistics when a game ends and at no other
/// time, so a match that was quit part way through has no teams in its
/// trailer. A server writes its block even then, with no samples, so for a
/// replay with no samples a game over report in the stream is what says the
/// match ended. A Beyond All Reason autohost's replay has one sample per team
/// and needs the report too. `first_game_over` reads the stream, which costs
/// reading the whole file, and is only called for those two kinds.
///
/// A player's engine writes a team's first sample at frame 0 and keeps its
/// running totals as one more, so a match it recorded has at least two.
pub fn recorded_outcome(
    trailer: &DemoTrailer,
    first_game_over: impl FnOnce() -> Option<i32>,
) -> Option<RecordedOutcome> {
    if trailer.teams.is_empty() {
        return None;
    }
    if trailer.team_stat_period_sec > 0 && trailer.teams.iter().all(|team| team.samples.len() == 1)
    {
        return first_game_over().map(|first_report| RecordedOutcome::FinalTotals { first_report });
    }
    if trailer.teams.iter().all(|team| !team.samples.is_empty()) {
        return Some(RecordedOutcome::Totals);
    }
    if trailer.teams.iter().all(|team| team.samples.is_empty()) {
        return first_game_over().map(|first_report| RecordedOutcome::NoTotals { first_report });
    }
    None
}

/// The frame of the first game over report in a replay's stream.
pub fn first_game_over(events: &[StreamEvent]) -> Option<i32> {
    events
        .iter()
        .filter(|event| matches!(event.kind, StreamEventKind::GameOver { .. }))
        .map(|event| event.frame)
        .min()
}

/// [`recorded_outcome`] of a replay file, with its trailer.
pub fn read_recorded_outcome(
    replay: &Path,
) -> Result<(DemoTrailer, Option<RecordedOutcome>), String> {
    let trailer = crate::demofile::read_trailer(replay)?;
    let outcome = recorded_outcome(&trailer, || {
        crate::stream::read_stream(replay)
            .ok()
            .and_then(|stream| first_game_over(&stream.events))
    });
    Ok((trailer, outcome))
}

/// Compare a run with the replay it played.
///
/// `game_seconds` is the header's game length. `desync_warnings` is
/// [`desync_warnings`] of the engine's output. The log must hold a game over
/// line: a run without one did not finish, which is a different answer from one
/// that diverged and is the caller's to give.
///
/// For a replay with [`RecordedOutcome::NoTotals`] only the desync warnings,
/// the winners and the game over frame are compared, as the rest is not in
/// the file. For one with [`RecordedOutcome::FinalTotals`] the header's
/// length is left out, and each team's sample count is the one its sample's
/// frame says the run should have.
///
/// Empty means the run reproduced the match.
pub fn compare(
    trailer: &DemoTrailer,
    outcome: RecordedOutcome,
    game_seconds: u32,
    log: &EventLog,
    desync_warnings: usize,
) -> Vec<Disagreement> {
    let mut found = Findings(Vec::new());
    let Some(over) = log.game_over() else {
        found.0.push(Disagreement {
            figure: "gameOver".into(),
            team: None,
            recorded: "the game ended".into(),
            observed: "the run recorded no game over".into(),
            difference: None,
            last_unit: None,
        });
        return found.0;
    };

    found.count("desyncWarnings", None, 0, desync_warnings as i64);

    let mut recorded_winners = trailer.winning_ally_teams.clone();
    let mut observed_winners = over.winners.clone();
    recorded_winners.sort_unstable();
    observed_winners.sort_unstable();
    if recorded_winners != observed_winners {
        found.0.push(Disagreement {
            figure: "winners".into(),
            team: None,
            recorded: list(&recorded_winners),
            observed: list(&observed_winners),
            difference: None,
            last_unit: None,
        });
    }

    if let Some(first_report) = outcome.first_report() {
        if over.frame > first_report {
            found.0.push(Disagreement {
                figure: "gameOverFrame".into(),
                team: None,
                recorded: format!("at or before {first_report}"),
                observed: over.frame.to_string(),
                difference: Some(f64::from(over.frame - first_report)),
                last_unit: None,
            });
        }
    }
    match outcome {
        RecordedOutcome::NoTotals { .. } => return found.0,
        RecordedOutcome::FinalTotals { .. } => {}
        RecordedOutcome::Totals => found.count(
            "gameSeconds",
            None,
            i64::from(game_seconds),
            i64::from(over.frame / FRAMES_PER_SECOND),
        ),
    }
    found.count(
        "teams",
        None,
        trailer.teams.len() as i64,
        over.teams.len() as i64,
    );

    let defs = unit_defs_of(&log.lines);
    // The death line of each unit the engine still held at game over: the
    // last one with its id, as the engine can hand an id out again.
    let still_dying: Vec<(i32, i32)> = over
        .dying
        .iter()
        .filter_map(|unit| {
            log.lines.iter().rev().find_map(|line| match line {
                LogLine::UnitDestroyed(event) if event.unit == *unit => {
                    Some((event.unit, event.frame))
                }
                _ => None,
            })
        })
        .collect();

    for series in &trailer.teams {
        let team = series.team;
        let Some(observed) = over.teams.iter().find(|t| t.team == team) else {
            // Already reported as a team count that differs, unless the run saw
            // the same number of other teams.
            found.count("samples", Some(team), series.samples.len() as i64, 0);
            continue;
        };
        let Some(last) = series.samples.last() else {
            found.count("samples", Some(team), 0, observed.samples as i64);
            continue;
        };
        let recorded_samples = match outcome {
            // The sample is labelled with the frame the next was due, and the
            // first is at frame 0, so the frame says how many the team had.
            RecordedOutcome::FinalTotals { .. } => {
                let period = trailer.team_stat_period_sec as i32 * FRAMES_PER_SECOND;
                i64::from(last.frame / period) + 1
            }
            _ => series.samples.len() as i64,
        };
        found.count(
            "samples",
            Some(team),
            recorded_samples,
            observed.samples as i64,
        );
        found.team(team, last, observed);

        // The logger against the trailer: one line per unit made and per unit
        // lost. A log with events missing fails here even when the simulation
        // itself reproduced.
        let lines = |wanted: &dyn Fn(&LogLine) -> Option<(i32, &UnitEvent)>| {
            log.lines
                .iter()
                .filter_map(|line| wanted(line).filter(|(of, _)| *of == team))
                .map(|(_, event)| event)
                .collect::<Vec<_>>()
        };
        let defs = defs.as_deref();
        found.unit_lines(
            "unitCreatedLines",
            team,
            last.units_produced.into(),
            &lines(&|line| match line {
                LogLine::UnitCreated(event) => Some((event.team, event)),
                _ => None,
            }),
            defs,
        );
        // A unit still dying when the game ended has its line, and the engine
        // counts it only once it removes the unit, so that line is left out.
        let destroyed: Vec<_> = lines(&|line| match line {
            LogLine::UnitDestroyed(event) => Some((event.team, event)),
            _ => None,
        })
        .into_iter()
        .filter(|event| !still_dying.contains(&(event.unit, event.frame)))
        .collect();
        found.unit_lines(
            "unitDestroyedLines",
            team,
            last.units_died.into(),
            &destroyed,
            defs,
        );
        // One `unit_given` line per unit that changed team. The engine raises
        // these four counters in `CUnit::ChangeTeam` and nowhere else, one for
        // the team that gained the unit and one for the team that lost it.
        fn captured(event: &UnitEvent) -> bool {
            event.captured == Some(true)
        }
        found.unit_lines(
            "unitsReceivedLines",
            team,
            last.units_received.into(),
            &lines(&|line| match line {
                LogLine::UnitGiven(event) if !captured(event) => Some((event.team, event)),
                _ => None,
            }),
            defs,
        );
        found.unit_lines(
            "unitsSentLines",
            team,
            last.units_sent.into(),
            &lines(&|line| match line {
                LogLine::UnitGiven(event) if !captured(event) => {
                    event.from.map(|from| (from, event))
                }
                _ => None,
            }),
            defs,
        );
        found.unit_lines(
            "unitsCapturedLines",
            team,
            last.units_captured.into(),
            &lines(&|line| match line {
                LogLine::UnitGiven(event) if captured(event) => Some((event.team, event)),
                _ => None,
            }),
            defs,
        );
        found.unit_lines(
            "unitsOutCapturedLines",
            team,
            last.units_out_captured.into(),
            &lines(&|line| match line {
                LogLine::UnitGiven(event) if captured(event) => {
                    event.from.map(|from| (from, event))
                }
                _ => None,
            }),
            defs,
        );
    }
    found.0
}

#[cfg(any(test, feature = "test-support"))]
pub mod fixture {
    use super::*;
    use crate::model::TeamStatSeries;

    /// The trailer of the match the logger's fixture file records: the same
    /// winners, sample counts and totals, as the engine would have written them.
    pub fn fixture_trailer() -> DemoTrailer {
        let early = |frame| TeamStatSample {
            frame,
            ..Default::default()
        };
        DemoTrailer {
            winning_ally_teams: vec![0],
            team_stat_period_sec: 16,
            players: None,
            teams: vec![
                TeamStatSeries {
                    team: 0,
                    samples: vec![
                        early(0),
                        early(480),
                        TeamStatSample {
                            // The trailer holds the frame the next sample was
                            // due, which is past the end of the game.
                            frame: 1920,
                            metal_used: 1234.5677,
                            energy_used: 5000.0,
                            metal_produced: 1500.0,
                            energy_produced: 9000.5,
                            metal_excess: 0.3,
                            damage_dealt: 4100.0,
                            units_produced: 4,
                            units_died: 1,
                            units_sent: 1,
                            units_captured: 1,
                            units_killed: 2,
                            ..Default::default()
                        },
                    ],
                },
                TeamStatSeries {
                    team: 1,
                    samples: vec![
                        early(0),
                        TeamStatSample {
                            frame: 1920,
                            metal_used: 300.0,
                            energy_used: 2000.0,
                            metal_produced: 900.0,
                            energy_produced: 4000.0,
                            damage_received: 4100.0,
                            units_produced: 2,
                            units_died: 2,
                            units_received: 1,
                            units_out_captured: 1,
                            ..Default::default()
                        },
                    ],
                },
            ],
        }
    }

    /// 1501 frames is 50 whole seconds.
    pub const FIXTURE_SECONDS: u32 = 50;
}

#[cfg(test)]
mod tests {
    use super::super::log::{fixture::FIXTURE, parse_log};
    use super::fixture::{fixture_trailer, FIXTURE_SECONDS};
    use super::*;
    use crate::model::TeamStatSeries;

    /// [`super::compare`] for a replay a player's engine recorded.
    fn compare(
        trailer: &DemoTrailer,
        game_seconds: u32,
        log: &EventLog,
        desync_warnings: usize,
    ) -> Vec<Disagreement> {
        super::compare(
            trailer,
            RecordedOutcome::Totals,
            game_seconds,
            log,
            desync_warnings,
        )
    }

    /// The fixture match's trailer as a dedicated server writes it: the same
    /// winners, one team short, and no samples.
    fn server_trailer() -> DemoTrailer {
        let mut trailer = fixture_trailer();
        trailer.teams.pop();
        for team in &mut trailer.teams {
            team.samples.clear();
        }
        trailer
    }

    /// The fixture's game over line is at frame 1501.
    const SERVER: RecordedOutcome = RecordedOutcome::NoTotals { first_report: 1510 };

    #[test]
    fn a_run_of_a_server_replay_is_checked_on_what_the_server_recorded() {
        // The server's length is its last frame, long after the game over.
        let found = super::compare(&server_trailer(), SERVER, 70, &parse_log(FIXTURE), 0);
        assert_eq!(found, Vec::new());

        let mut trailer = server_trailer();
        trailer.winning_ally_teams = vec![1];
        let d = only(super::compare(&trailer, SERVER, 70, &parse_log(FIXTURE), 0));
        assert_eq!(d.figure, "winners");

        let d = only(super::compare(
            &server_trailer(),
            SERVER,
            70,
            &parse_log(FIXTURE),
            3,
        ));
        assert_eq!(d.figure, "desyncWarnings");
    }

    #[test]
    fn a_run_that_ended_after_a_player_reported_the_game_over_diverged() {
        let reported = RecordedOutcome::NoTotals { first_report: 1500 };

        let d = only(super::compare(
            &server_trailer(),
            reported,
            70,
            &parse_log(FIXTURE),
            0,
        ));
        assert_eq!(d.figure, "gameOverFrame");
        assert_eq!(
            (d.recorded.as_str(), d.observed.as_str()),
            ("at or before 1500", "1501")
        );
        assert_eq!(d.difference, Some(1.0));
    }

    #[test]
    fn a_server_replay_with_a_game_over_report_has_an_outcome_without_totals() {
        let reported = || Some(1510);
        assert_eq!(recorded_outcome(&server_trailer(), reported), Some(SERVER));
        assert_eq!(
            recorded_outcome(&fixture_trailer(), || panic!("not read")),
            Some(RecordedOutcome::Totals)
        );
        // A server writes its block when it shuts down, so one quit part way
        // through has teams and no report.
        assert_eq!(recorded_outcome(&server_trailer(), || None), None);
    }

    /// The fixture match's trailer as a Beyond All Reason autohost writes it:
    /// one sample per team, the team's last, labelled with the frame its next
    /// sample was due. The fixture's teams had 3 and 2 samples, the first at
    /// frame 0, 480 frames apart.
    fn autohost_trailer() -> DemoTrailer {
        let mut trailer = fixture_trailer();
        for team in &mut trailer.teams {
            let count = team.samples.len() as i32;
            let mut last = team.samples.pop().unwrap();
            last.frame = (count - 1) * 480;
            team.samples = vec![last];
        }
        trailer
    }

    const AUTOHOST: RecordedOutcome = RecordedOutcome::FinalTotals { first_report: 1510 };

    #[test]
    fn a_run_of_an_autohost_replay_is_checked_on_its_final_totals() {
        // The header's length is the server's last frame, after the game over.
        let found = super::compare(&autohost_trailer(), AUTOHOST, 70, &parse_log(FIXTURE), 0);
        assert_eq!(found, Vec::new());

        let mut trailer = autohost_trailer();
        trailer.teams[1].samples[0].metal_used += 1.0;
        let d = only(super::compare(
            &trailer,
            AUTOHOST,
            70,
            &parse_log(FIXTURE),
            0,
        ));
        assert_eq!((d.figure.as_str(), d.team), ("metalUsed", Some(1)));

        let mut trailer = autohost_trailer();
        trailer.teams[0].samples[0].units_produced += 1;
        let found = super::compare(&trailer, AUTOHOST, 70, &parse_log(FIXTURE), 0);
        let figures: Vec<_> = found.iter().map(|d| d.figure.as_str()).collect();
        assert_eq!(figures, ["unitsProduced", "unitCreatedLines"]);
    }

    #[test]
    fn a_run_that_ended_in_another_statistics_period_than_the_autohost_s_sample_diverged() {
        let mut trailer = autohost_trailer();
        trailer.teams[0].samples[0].frame += 480;
        let d = only(super::compare(
            &trailer,
            AUTOHOST,
            70,
            &parse_log(FIXTURE),
            0,
        ));
        assert_eq!(d.figure, "samples");
        assert_eq!((d.recorded.as_str(), d.observed.as_str()), ("4", "3"));

        let reported = RecordedOutcome::FinalTotals { first_report: 1500 };
        let d = only(super::compare(
            &autohost_trailer(),
            reported,
            70,
            &parse_log(FIXTURE),
            0,
        ));
        assert_eq!(d.figure, "gameOverFrame");
    }

    #[test]
    fn an_autohost_replay_with_a_game_over_report_has_final_totals() {
        assert_eq!(
            recorded_outcome(&autohost_trailer(), || Some(1510)),
            Some(AUTOHOST)
        );
        assert!(AUTOHOST.has_totals());
        // Nothing places the game over without a report.
        assert_eq!(recorded_outcome(&autohost_trailer(), || None), None);
    }

    #[test]
    fn the_first_game_over_report_is_the_earliest() {
        let over = |frame, player| StreamEvent {
            frame,
            time: 0.0,
            kind: StreamEventKind::GameOver {
                player,
                winning_ally_teams: vec![1],
            },
        };
        let events = [over(52310, 2), over(52305, 1), over(52349, 3)];
        assert_eq!(first_game_over(&events), Some(52305));
        assert_eq!(first_game_over(&[]), None);
    }

    #[test]
    fn a_run_that_matches_its_replay_has_nothing_to_report() {
        let log = parse_log(FIXTURE);

        assert_eq!(
            compare(&fixture_trailer(), FIXTURE_SECONDS, &log, 0),
            Vec::new()
        );
    }

    /// The recorder writing more must not change whether a run is kept.
    #[test]
    fn what_each_unit_dealt_and_took_has_no_part_in_the_check() {
        let line = "{\"kind\":\"unit_damage\",\"frame\":1501,\"unit\":3,\"def\":40,\"team\":0,\"dealt\":9999}\n";
        let cut = FIXTURE
            .rfind("{\"kind\":\"game_over\"")
            .expect("the game over line");
        let text = format!("{}{line}{}", &FIXTURE[..cut], &FIXTURE[cut..]);
        let log = parse_log(&text);

        assert_eq!(log.counts().unit_damage, 1);
        assert_eq!(
            compare(&fixture_trailer(), FIXTURE_SECONDS, &log, 0),
            Vec::new()
        );
    }

    fn only(found: Vec<Disagreement>) -> Disagreement {
        assert_eq!(found.len(), 1, "{found:?}");
        found.into_iter().next().unwrap()
    }

    #[test]
    fn a_different_winner_is_named() {
        let mut trailer = fixture_trailer();
        trailer.winning_ally_teams = vec![1];

        let d = only(compare(&trailer, FIXTURE_SECONDS, &parse_log(FIXTURE), 0));
        assert_eq!((d.figure.as_str(), d.team), ("winners", None));
        assert_eq!((d.recorded.as_str(), d.observed.as_str()), ("1", "0"));
    }

    #[test]
    fn winners_are_compared_whatever_order_they_come_in() {
        let mut trailer = fixture_trailer();
        trailer.winning_ally_teams = vec![2, 0];
        let text = FIXTURE.replace("\"winners\":[0]", "\"winners\":[0,2]");

        assert_eq!(
            compare(&trailer, FIXTURE_SECONDS, &parse_log(&text), 0),
            Vec::new()
        );
    }

    /// The smallest step a 32 bit float can take is a difference, and it is
    /// reported with its size.
    #[test]
    fn a_total_that_differs_by_one_step_of_a_float_is_a_disagreement() {
        let mut trailer = fixture_trailer();
        let next = f32::from_bits(1500.0_f32.to_bits() + 1);
        trailer.teams[0].samples[2].metal_produced = next;

        let d = only(compare(&trailer, FIXTURE_SECONDS, &parse_log(FIXTURE), 0));
        assert_eq!((d.figure.as_str(), d.team), ("metalProduced", Some(0)));
        assert_eq!(d.observed, "1500");
        let difference = d.difference.expect("a number");
        assert!(difference < 0.0 && difference > -0.001, "{difference}");
    }

    #[test]
    fn a_game_that_ended_at_another_second_is_a_disagreement() {
        let d = only(compare(&fixture_trailer(), 51, &parse_log(FIXTURE), 0));

        assert_eq!(d.figure, "gameSeconds");
        assert_eq!((d.recorded.as_str(), d.observed.as_str()), ("51", "50"));
        assert_eq!(d.difference, Some(-1.0));
    }

    #[test]
    fn a_team_with_another_number_of_samples_is_a_disagreement() {
        let mut trailer = fixture_trailer();
        let extra = trailer.teams[1].samples[0].clone();
        trailer.teams[1].samples.insert(0, extra);

        let d = only(compare(&trailer, FIXTURE_SECONDS, &parse_log(FIXTURE), 0));
        assert_eq!((d.figure.as_str(), d.team), ("samples", Some(1)));
        assert_eq!(d.difference, Some(-1.0));
    }

    /// The check on the logger rather than on the simulation: the totals agree
    /// and a line is missing.
    #[test]
    fn a_log_missing_a_destroyed_unit_is_caught_by_the_trailers_own_count() {
        let missing: String = FIXTURE
            .lines()
            .filter(|line| !(line.contains("unit_destroyed") && line.contains("\"unit\":5,")))
            .map(|line| format!("{line}\n"))
            .collect();

        let d = only(compare(
            &fixture_trailer(),
            FIXTURE_SECONDS,
            &parse_log(&missing),
            0,
        ));
        assert_eq!((d.figure.as_str(), d.team), ("unitDestroyedLines", Some(1)));
        assert_eq!((d.recorded.as_str(), d.observed.as_str()), ("2", "1"));
        // The last loss the log does hold for the team, as a lead.
        let last = d.last_unit.expect("a unit named");
        assert_eq!((last.unit, last.frame, last.name), (2, 1500, None));
    }

    /// The engine had not removed team 1's start unit when the game ended, so
    /// its count, in the trailer and in the logger's totals alike, is one
    /// short of the logger's lines.
    fn trailer_with_unit_still_dying() -> DemoTrailer {
        let mut trailer = fixture_trailer();
        trailer.teams[1].samples[1].units_died = 1;
        trailer
    }

    fn log_with_unit_still_dying(dying: &str) -> String {
        let text = FIXTURE
            .replace("\"unitsDied\":2", "\"unitsDied\":1")
            .replace("\"dying\":[]", dying);
        assert_ne!(text, FIXTURE);
        text
    }

    #[test]
    fn a_unit_still_dying_at_game_over_is_left_out_of_the_count() {
        let text = log_with_unit_still_dying("\"dying\":[2]");

        assert_eq!(
            compare(
                &trailer_with_unit_still_dying(),
                FIXTURE_SECONDS,
                &parse_log(&text),
                0
            ),
            Vec::new()
        );
    }

    #[test]
    fn a_unit_still_dying_that_the_logger_did_not_name_is_a_disagreement() {
        let d = only(compare(
            &trailer_with_unit_still_dying(),
            FIXTURE_SECONDS,
            &parse_log(&log_with_unit_still_dying("\"dying\":[]")),
            0,
        ));
        assert_eq!((d.figure.as_str(), d.team), ("unitDestroyedLines", Some(1)));
        assert_eq!((d.recorded.as_str(), d.observed.as_str()), ("1", "2"));
        let last = d.last_unit.expect("a unit named");
        assert_eq!((last.unit, last.frame), (2, 1500));
    }

    /// A dying unit belongs to the team on its last death line, as the engine
    /// can hand its id to a unit of another team after the first one died.
    #[test]
    fn a_dying_unit_is_counted_against_the_team_of_its_last_death() {
        // Unit 5 died for team 1 at frame 900. Here its id comes back for team
        // 0 and that unit is still dying at game over.
        let cut = FIXTURE
            .rfind("{\"kind\":\"game_over\"")
            .expect("the game over line");
        let reused = "{\"kind\":\"unit_destroyed\",\"frame\":1500,\"unit\":5,\"def\":40,\"team\":0,\"x\":0,\"y\":0,\"z\":0}\n";
        let text = format!("{}{reused}{}", &FIXTURE[..cut], &FIXTURE[cut..])
            .replace("\"dying\":[]", "\"dying\":[5]");

        assert_eq!(
            compare(&fixture_trailer(), FIXTURE_SECONDS, &parse_log(&text), 0),
            Vec::new()
        );
    }

    #[test]
    fn a_unit_is_named_from_the_runs_own_definitions() {
        let defs = vec![
            UnitDef {
                name: "armcom".into(),
                human_name: Some("Commander".into()),
                ..Default::default()
            },
            UnitDef {
                name: "corscout".into(),
                ..Default::default()
            },
        ];
        assert_eq!(name_of(Some(&defs), 1).as_deref(), Some("Commander"));
        assert_eq!(name_of(Some(&defs), 2).as_deref(), Some("corscout"));
        assert_eq!(name_of(Some(&defs), 3), None);
        assert_eq!(name_of(Some(&defs), 0), None);
        assert_eq!(name_of(None, 1), None);
    }

    #[test]
    fn a_log_missing_a_created_unit_is_caught_too() {
        let missing: String = FIXTURE
            .lines()
            .filter(|line| !(line.contains("unit_created") && line.contains("\"unit\":3,")))
            .map(|line| format!("{line}\n"))
            .collect();

        let d = only(compare(
            &fixture_trailer(),
            FIXTURE_SECONDS,
            &parse_log(&missing),
            0,
        ));
        assert_eq!((d.figure.as_str(), d.team), ("unitCreatedLines", Some(0)));
    }

    /// A gift the log calls a capture moves two counts on each of the two
    /// teams, so the engine's four counters pin both the line and its flag.
    #[test]
    fn a_gift_logged_as_a_capture_is_caught_on_both_teams() {
        let wrong = FIXTURE.replace("\"from\":0}", "\"from\":0,\"captured\":true}");
        assert_ne!(wrong, FIXTURE);

        let found = compare(&fixture_trailer(), FIXTURE_SECONDS, &parse_log(&wrong), 0);
        let figures: Vec<_> = found.iter().map(|d| (d.figure.as_str(), d.team)).collect();
        assert_eq!(
            figures,
            vec![
                ("unitsSentLines", Some(0)),
                ("unitsOutCapturedLines", Some(0)),
                ("unitsReceivedLines", Some(1)),
                ("unitsCapturedLines", Some(1)),
            ]
        );
    }

    #[test]
    fn a_log_missing_a_unit_that_changed_team_is_caught() {
        let missing: String = FIXTURE
            .lines()
            .filter(|line| !(line.contains("unit_given") && line.contains("\"captured\"")))
            .map(|line| format!("{line}\n"))
            .collect();

        let found = compare(&fixture_trailer(), FIXTURE_SECONDS, &parse_log(&missing), 0);
        let figures: Vec<_> = found.iter().map(|d| (d.figure.as_str(), d.team)).collect();
        assert_eq!(
            figures,
            vec![
                ("unitsCapturedLines", Some(0)),
                ("unitsOutCapturedLines", Some(1)),
            ]
        );
    }

    #[test]
    fn an_engine_that_reported_a_desync_did_not_reproduce_the_match() {
        let log = "[f=0000450] Error: [DESYNC WARNING] checksum a from demo player 0 (x) does not match our checksum b for frame-number 450\n\
            [f=0000480] Error: [DESYNC WARNING] checksum c from demo player 0 (x) does not match our checksum d for frame-number 480\n";
        assert_eq!(desync_warnings(log), 2);
        assert_eq!(desync_warnings("[f=0000450] nothing wrong\n"), 0);

        let d = only(compare(
            &fixture_trailer(),
            FIXTURE_SECONDS,
            &parse_log(FIXTURE),
            desync_warnings(log),
        ));
        assert_eq!(d.figure, "desyncWarnings");
        assert_eq!((d.recorded.as_str(), d.observed.as_str()), ("0", "2"));
    }

    #[test]
    fn a_run_with_no_game_over_is_not_called_a_match() {
        let cut = FIXTURE.rfind("{\"kind\":\"game_over\"").unwrap();

        let d = only(compare(
            &fixture_trailer(),
            FIXTURE_SECONDS,
            &parse_log(&FIXTURE[..cut]),
            0,
        ));
        assert_eq!(d.figure, "gameOver");
    }

    #[test]
    fn a_team_the_run_never_saw_is_a_disagreement() {
        let mut trailer = fixture_trailer();
        trailer.teams.push(TeamStatSeries {
            team: 2,
            samples: vec![TeamStatSample::default()],
        });

        let found = compare(&trailer, FIXTURE_SECONDS, &parse_log(FIXTURE), 0);
        let figures: Vec<_> = found.iter().map(|d| (d.figure.as_str(), d.team)).collect();
        assert_eq!(figures, vec![("teams", None), ("samples", Some(2))]);
    }

    #[test]
    fn a_replay_that_was_quit_part_way_has_no_outcome_to_check_against() {
        let none = || -> Option<i32> { panic!("not read") };
        assert!(recorded_outcome(&fixture_trailer(), none).is_some());

        let mut quit = fixture_trailer();
        quit.teams.clear();
        assert_eq!(recorded_outcome(&quit, none), None);

        let mut unrecorded = fixture_trailer();
        unrecorded.teams[1].samples.clear();
        assert_eq!(recorded_outcome(&unrecorded, none), None);
    }
}
