//! The rewind recorder's and the replay logger's checks in a real engine,
//! each on a scripted match it plays itself (issue #5673). They were
//! `scripts/rewind-headless.sh` and `scripts/replay-logger-headless.sh`, which
//! now run these.
//!
//! Every claim is a count, so a run in which the engine never started or the
//! Lua never loaded fails rather than passing on the absence of an error.
//!
//! Only one engine may run at a time on the owner's machine, so run these one
//! at a time, with `-E 'test(<name>)'` and `--test-threads 1`.

use super::super::fixture_match::{self, root, FixtureGame, Played, Setup};
use super::queue::tests::recorded_through_the_queue;
use super::real_engine::{reproduce, Reproduce};
use super::*;
use coilbox_track::{sight_flag, status_flag, TrackReader};
use coilbox_track_thin::{thin_dump, ThinOptions};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

fn var(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|v| !v.is_empty())
}

/// Prints each claim as the scripts did, and panics if any is wrong. Each is a
/// name, what the run gave and what it should have given.
fn claims(claims: &[(&str, String, String)]) {
    let mut wrong = 0;
    for (what, actual, expected) in claims {
        if actual == expected {
            eprintln!("  ok {what}: {actual}");
        } else {
            eprintln!("  fail {what}: expected {expected}, got '{actual}'");
            wrong += 1;
        }
    }
    assert_eq!(wrong, 0, "{wrong} claims were wrong");
}

/// A claim from two things that print alike.
fn claim(what: &str, actual: impl ToString, expected: impl ToString) -> (&str, String, String) {
    (what, actual.to_string(), expected.to_string())
}

/// The analysis run of a played match, as the app makes it. It must
/// reproduce the match. The scripts gave it 300 seconds.
fn analyse(
    played: &Played,
    setup: &Setup,
    record: Option<PathBuf>,
    keep: Option<PathBuf>,
) -> AnalysisRun {
    reproduce(&Reproduce {
        replay: &played.replay,
        engine_dir: &setup.engine_dir(),
        data_dirs: played.data.to_str().unwrap(),
        timeout: Duration::from_secs(300),
        substitute: None,
        substitute_reads: false,
        record,
        keep,
    })
}

// The values the recorder's test knows, and what they are for: the game and
// map named here, played by the fixture in lua/rewind-recorder/tests/headless/.
const KNOWN_GAME_ARCHIVE: &str = "SplinterFaction_0.2.08.sdz";
const KNOWN_GAME_VERSION: &str = "SplinterFaction 0.2.08";
const KNOWN_MAP_ARCHIVE: &str = "Tumult.sd7";
const KNOWN_MAP_NAME: &str = "Tumult";
/// The four units the fixture creates. Splinter Faction spawns no commander in
/// the first 900 frames, while its players choose a faction.
const KNOWN_UNITS: usize = 5;
const KNOWN_UNITS_DESTROYED: usize = 1;
const KNOWN_FEATURES: usize = 30;
/// The fixture ends the match at frame 360, and the recorder's last frame is
/// the one it ended on.
const KNOWN_LAST_FRAME: u32 = 360;
/// The rows the recorder writes for what the teams hold and for the rest of
/// their economy, each written when a number changes (issue #3982).
const KNOWN_TEAM_RESOURCE_ROWS: usize = 15;
const KNOWN_TEAM_ECONOMY_ROWS: usize = 8;
/// The samples of the dump that thinning measures against the track.
const KNOWN_SAMPLES_CHECKED: u64 = 565;
/// The frames at which the track is compared with the engine's own report of
/// where the fixture's moving unit was: at its start, on the move, nearly
/// there and stopped.
const POSITION_FRAMES: [u32; 4] = [30, 90, 150, 270];
/// The unit type the fixture creates, and what it costs and how far its
/// longest weapon reaches, in metal, energy and elmos. These are the figures
/// the unitsync worker's `--unit-dataset` reads from the game's files, so they
/// do not come from the recorder they check.
const KNOWN_UNIT_TYPE: (&str, f32, f32, f32) = ("fedak", 68.0, 204.0, 400.0);
/// The fixture's aircraft, whose definition in the game's files sets
/// `canFly`. `fedak`, a ground unit, does not.
const KNOWN_AIRCRAFT: &str = "airscoutxl";
/// The unit types in the run's match stats file: the two units that move and
/// die are one type, and the shield generator and the air scout one each.
const KNOWN_STATS_UNIT_TYPES: usize = 3;
/// The units the track has as ever cloaked, stunned and carried: the fixture
/// puts its second unit in each state in turn.
const KNOWN_UNITS_CLOAKED: usize = 1;
const KNOWN_UNITS_STUNNED: usize = 1;
const KNOWN_UNITS_CARRIED: usize = 1;
/// The units the track has with a shield below full at some frame, and with
/// a stockpile above zero: the fixture's shield generator, whose charge it
/// sets to half, and its air scout (`airscoutxl`), whose stockpile it gives one shot.
const KNOWN_UNITS_SHIELD_BELOW_FULL: usize = 1;
const KNOWN_UNITS_STOCKPILED: usize = 1;
/// The fixture's shield's lowest charge, as a fraction of full power, and the
/// most shots the stockpile holds. The shield regenerates from half, so the
/// track's lowest is half or a little above.
const KNOWN_SHIELD_LOWEST: f64 = 0.5;
const KNOWN_STOCKPILE_MOST: u16 = 1;
/// The features made during the match that hold metal: the wreck of the unit
/// the fixture destroys (issue #5633). Every other feature is on the map from
/// the start.
const KNOWN_WRECKS_WITH_METAL: usize = 1;
/// The made-up unit rules parameter the fixture game's own adapter names, and
/// each value the fixture sets it to on the shield generator (issue #5628).
/// The recorder writes one row each time it changes.
/// The unit the fixture keeps on team 0's radar and out of its sight, and how
/// many times it reports the engine's sight of it (issue #5753).
const KNOWN_RADAR_TARGET: &str = "smallshieldgenerator";
const KNOWN_RADAR_REPORTS: usize = 2;
const KNOWN_UNIT_PARAM: &str = "coilboxFixtureHeat";
const KNOWN_UNIT_PARAM_VALUES: [f32; 3] = [1.0, 2.5, 0.0];

/// Records a scripted Splinter Faction match with the real rewind recorder
/// and checks the dump, the track thinned from it, and the same replay put
/// through the analysis queue.
///
/// 1. Plays the fixture in `lua/rewind-recorder/tests/headless/`: one moving
///    unit, a second one cloaked, stunned, carried and then destroyed, a
///    shield generator at half charge, an air scout with one stockpiled shot,
///    a made-up unit rules parameter set on the shield generator and changed
///    twice, and the match ended at frame 360. The engine records a replay.
/// 2. Plays the replay under the analysis game with the recorder in it, the
///    route the app takes.
/// 3. Counts what the dump holds with `dump_summary.lua`, thins it into a
///    track and reads the track back, against the values above.
/// 4. Checks the moving unit's position in the track against the engine's own
///    report, and the cloaked, stunned and carried unit (issue #5627), the
///    shield and the stockpile (issue #5676), the made-up parameter's values
///    (issue #5628), and that the destroyed unit's wreck holds metal
///    (issue #5633).
/// 5. Checks one unit type's cost and range in the track, and that the match
///    stats file from the track's unit types is the one from the log's
///    `unit_def` lines (issue #5634).
/// 6. Puts the replay through the analysis queue as a recording (issue #3785).
///
/// `COILBOX_REWIND_KEEP_TRACK` names a path to copy the thinned track to,
/// for anything that needs a real track with every unit state in it.
///
/// `COILBOX_REWIND_GAME` and `COILBOX_REWIND_MAP` name other archives under
/// `games/` and `maps/`. The known values are for one version of each, and the
/// test stops before playing when given another.
#[test]
#[ignore = "needs spring-headless, Splinter Faction 0.2.08, the map Tumult, luajit and a built unitsync worker"]
fn the_rewind_recorder_records_its_fixture_match() {
    let setup = Setup::find();
    let game = var("COILBOX_REWIND_GAME").unwrap_or_else(|| KNOWN_GAME_ARCHIVE.into());
    let map = var("COILBOX_REWIND_MAP").unwrap_or_else(|| KNOWN_MAP_ARCHIVE.into());
    let headless = root().join("lua/rewind-recorder/tests/headless");
    let played = fixture_match::play(
        &setup,
        &game,
        &map,
        &FixtureGame {
            folder: "coilbox-rewind-fixture.sdd",
            modinfo: &headless.join("modinfo.lua"),
            modinfo_words: &[],
            gadgets: &[(
                headless.join("fixture_match.lua"),
                "coilbox_rewind_fixture_match.lua".into(),
            )],
            files: &[(
                headless.join("adapter.lua"),
                coilbox_replay::playback::adapter::PATH,
            )],
            map: None,
            script: None,
            script_words: &[],
            known: Some((KNOWN_GAME_VERSION, KNOWN_MAP_NAME)),
        },
    );
    // The fixture gadget says what it did. A run in which the engine started
    // and the gadget did not load has none of these lines.
    claims(&[
        claim(
            "the fixture created its units",
            played.said("FIXTURE created "),
            1,
        ),
        claim(
            "the fixture ended the match",
            played.said("FIXTURE done "),
            1,
        ),
        claim(
            "the fixture cloaked a unit",
            played.said("FIXTURE cloaked "),
            1,
        ),
        claim(
            "the fixture stunned a unit",
            played.said("FIXTURE stunned "),
            1,
        ),
        claim(
            "the fixture carried a unit",
            played.said("FIXTURE carried "),
            1,
        ),
        claim(
            "the fixture lowered a shield",
            played.said("FIXTURE shield "),
            1,
        ),
        claim(
            "the fixture filled a stockpile",
            played.said("FIXTURE stockpile "),
            1,
        ),
        claim(
            "the fixture gave a unit radar",
            played.said("FIXTURE radar post "),
            1,
        ),
        claim(
            "the fixture set its unit parameter",
            played.said("FIXTURE param "),
            KNOWN_UNIT_PARAM_VALUES.len(),
        ),
    ]);

    let work = played.dir.path();
    let dump = work.join("fixture.dump");
    let started = std::time::Instant::now();
    let run = analyse(&played, &setup, Some(dump.clone()), None);
    eprintln!(
        "the analysis run took {:.2} s, dump {} bytes",
        started.elapsed().as_secs_f64(),
        std::fs::metadata(&dump).unwrap().len()
    );
    let track = work.join("fixture.track");
    let options = ThinOptions::default();
    let report = thin_dump(&dump, &track, &options).expect("the dump thins");
    eprintln!("track {} bytes", std::fs::metadata(&track).unwrap().len());
    if let Some(keep) = var("COILBOX_REWIND_KEEP_TRACK") {
        std::fs::copy(&track, &keep).expect("the track copies");
        eprintln!("track kept at {keep}");
    }
    let open = || {
        TrackReader::open(std::io::BufReader::new(
            std::fs::File::open(&track).unwrap(),
        ))
        .unwrap()
    };

    fixture_match::steps(vec![
        (
            "counting the dump",
            Box::new(|| {
                let summary = dump_summary(&dump);
                let line = |name: &str| summary.get(name).cloned().unwrap_or_default();
                claims(&[
                    claim("units created", line("units created"), KNOWN_UNITS),
                    claim(
                        "units destroyed",
                        line("units destroyed"),
                        KNOWN_UNITS_DESTROYED,
                    ),
                    claim("features created", line("features created"), KNOWN_FEATURES),
                    claim("last frame", line("last frame"), KNOWN_LAST_FRAME),
                    claim(
                        "team resource rows",
                        line("team resource rows"),
                        KNOWN_TEAM_RESOURCE_ROWS,
                    ),
                    claim(
                        "team economy rows",
                        line("team economy rows"),
                        KNOWN_TEAM_ECONOMY_ROWS,
                    ),
                    // The recorder keeps the rules parameters the request
                    // names, taken from the game's playback adapter. The
                    // fixture game carries its own, which names one unit
                    // parameter and nothing else.
                    claim(
                        "team rules parameters asked for",
                        line("team parameters asked for"),
                        "",
                    ),
                    claim(
                        "unit rules parameters asked for",
                        line("unit parameters asked for"),
                        KNOWN_UNIT_PARAM,
                    ),
                    claim(
                        "unit parameter rows",
                        line("unit parameter rows"),
                        KNOWN_UNIT_PARAM_VALUES.len(),
                    ),
                    claim("sight recorded", line("sight recorded"), true),
                    claim(
                        "the dump has unit sight rows",
                        line("unit sight rows").parse::<usize>().unwrap_or(0) > 0,
                        true,
                    ),
                ]);
            }),
        ),
        (
            "the track is the one recorded with sight",
            Box::new(|| {
                // Recorded with this test for issue #5753, when the fixture
                // gained a radar post. A change that means to change the track records it again
                // with COILBOX_REWIND_KEEP_TRACK.
                let before = std::fs::read(headless.join("fixture_match.cbtrack")).unwrap();
                let now = std::fs::read(&track).unwrap();
                claims(&[
                    claim("bytes in the track", now.len(), before.len()),
                    claim("the track is the same", now == before, true),
                ]);
            }),
        ),
        (
            "checking sight against the units' positions",
            Box::new(|| sight_is_recorded(&track)),
        ),
        (
            "checking radar apart from line of sight",
            Box::new(|| radar_is_recorded(&track, &played.log)),
        ),
        (
            "reading the track back",
            Box::new(|| {
                let mut reader = open();
                let header = reader.header().clone();
                let mut serials = BTreeSet::new();
                // Cloaked, stunned, carried, a shield below full and a
                // stockpile above zero.
                let mut states: [BTreeSet<u32>; 5] = Default::default();
                // The first unit and frame in each state, as serial, engine
                // id and frame, printed for anyone looking for them.
                let mut first: [Option<(u32, u16, u32)>; 5] = Default::default();
                let mut shield_lowest = f64::INFINITY;
                let mut stockpile_most = 0;
                // Each unit's values of the made-up parameter, in the order
                // its status keys changed them, and the frame of each change.
                let mut param_values: BTreeMap<u32, Vec<(u32, f32)>> = BTreeMap::new();
                for k in 0..header.window_count as usize {
                    for u in reader.window(k).unwrap().units {
                        serials.insert(u.unit.serial);
                        for key in &u.unit.status {
                            let found = [
                                key.flags & status_flag::CLOAKED != 0,
                                key.flags & status_flag::STUNNED != 0,
                                key.flags & status_flag::CARRIED != 0,
                                key.shield != 0 && key.shield < u16::MAX,
                                key.stockpile > 0,
                            ];
                            if key.shield != 0 {
                                shield_lowest =
                                    shield_lowest.min(f64::from(key.shield) / f64::from(u16::MAX));
                            }
                            stockpile_most = stockpile_most.max(key.stockpile);
                            if let Some(p) = key.params.iter().find(|p| p.index == 0) {
                                let values = param_values.entry(u.unit.serial).or_default();
                                if values.last().is_none_or(|(_, v)| *v != p.value()) {
                                    values.push((key.frame, p.value()));
                                }
                            }
                            for ((set, first), found) in
                                states.iter_mut().zip(&mut first).zip(found)
                            {
                                if found {
                                    set.insert(u.unit.serial);
                                    let at = (u.unit.serial, u.unit.engine_id, key.frame);
                                    if first.is_none_or(|f| at.2 < f.2) {
                                        *first = Some(at);
                                    }
                                }
                            }
                        }
                    }
                }
                let [cloaked, stunned, carried, shield_below_full, stockpiled] =
                    states.map(|s| s.len());
                let names = [
                    "cloaked",
                    "stunned",
                    "carried",
                    "shield below full",
                    "stockpiled",
                ];
                for (name, first) in names.iter().zip(first) {
                    if let Some((serial, engine_id, frame)) = first {
                        eprintln!(
                            "  first {name}: serial {serial}, engine id {engine_id}, frame {frame}"
                        );
                    }
                }
                eprintln!(
                    "  the furthest sample is {} elmos from the track, tolerance {}",
                    report.worst_error(),
                    options.tolerance
                );
                for (serial, values) in &param_values {
                    eprintln!(
                        "  {KNOWN_UNIT_PARAM} of serial {serial}, as frame and value: {values:?}"
                    );
                }
                let unit_params = reader.info().unwrap().unit_params;
                let features = reader.features().unwrap();
                let feature_defs = reader.info().unwrap().feature_defs;
                // Bit 0 of a feature's flags: it was there before the first frame.
                let wrecks: Vec<_> = features
                    .iter()
                    .filter(|f| f.flags & 1 == 0 && f.metal.is_some_and(|m| m > 0))
                    .collect();
                for f in &wrecks {
                    eprintln!(
                        "  wreck {} from frame {}: {} metal",
                        feature_defs
                            .get(usize::from(f.feature_def))
                            .map_or("?", String::as_str),
                        f.first_frame,
                        f.metal.unwrap_or_default()
                    );
                }
                claims(&[
                    claim("units in the track", serials.len(), KNOWN_UNITS),
                    claim("features in the track", features.len(), KNOWN_FEATURES),
                    claim(
                        "features made in the match that hold metal",
                        wrecks.len(),
                        KNOWN_WRECKS_WITH_METAL,
                    ),
                    claim(
                        "last frame of the track",
                        header.last_frame,
                        KNOWN_LAST_FRAME,
                    ),
                    claim(
                        "samples measured against the track",
                        report.samples.units,
                        KNOWN_SAMPLES_CHECKED,
                    ),
                    claim("units cloaked in the track", cloaked, KNOWN_UNITS_CLOAKED),
                    claim("units stunned in the track", stunned, KNOWN_UNITS_STUNNED),
                    claim("units carried in the track", carried, KNOWN_UNITS_CARRIED),
                    claim(
                        "units with a shield below full in the track",
                        shield_below_full,
                        KNOWN_UNITS_SHIELD_BELOW_FULL,
                    ),
                    claim(
                        "units with a stockpile in the track",
                        stockpiled,
                        KNOWN_UNITS_STOCKPILED,
                    ),
                    // Two decimal places, as the charge is rounded to a u16.
                    claim(
                        "the shield's lowest charge in the track",
                        format!("{:.2}", shield_lowest),
                        format!("{KNOWN_SHIELD_LOWEST:.2}"),
                    ),
                    claim(
                        "the most shots a stockpile holds in the track",
                        stockpile_most,
                        KNOWN_STOCKPILE_MOST,
                    ),
                    claim(
                        "unit rules parameters the track names",
                        unit_params.join(" "),
                        KNOWN_UNIT_PARAM,
                    ),
                    claim(
                        "units with the unit parameter in the track",
                        param_values.len(),
                        1,
                    ),
                    claim(
                        "the unit parameter's values in the track",
                        format!(
                            "{:?}",
                            param_values
                                .values()
                                .next()
                                .map(|v| v.iter().map(|(_, v)| *v).collect::<Vec<_>>())
                                .unwrap_or_default()
                        ),
                        format!("{KNOWN_UNIT_PARAM_VALUES:?}"),
                    ),
                    claim(
                        "the furthest sample is within the tolerance",
                        report.worst_error() <= f64::from(options.tolerance),
                        true,
                    ),
                ]);
            }),
        ),
        (
            "where the engine said the moving unit was",
            Box::new(|| {
                let mut reader = open();
                let mut wrong = 0;
                for frame in POSITION_FRAMES {
                    // `FIXTURE unit <frame> <type> <team> <x> <y> <z>`
                    let said: Option<[f64; 3]> = played.log.lines().find_map(|l| {
                        let rest = l.split_once(&format!("FIXTURE unit {frame} "))?.1;
                        let words: Vec<f64> = rest
                            .split_whitespace()
                            .skip(2)
                            .filter_map(|w| w.parse().ok())
                            .collect();
                        words.try_into().ok()
                    });
                    let kept = reader
                        .sample(frame)
                        .unwrap()
                        .units
                        .into_iter()
                        .find(|u| u.team == 0)
                        .map(|u| u.position);
                    let (Some(said), Some(kept)) = (said, kept) else {
                        eprintln!("  fail frame {frame}: the engine said {said:?} and the track has {kept:?}");
                        wrong += 1;
                        continue;
                    };
                    let distance = said
                        .iter()
                        .zip(kept)
                        .map(|(a, b)| (a - b).powi(2))
                        .sum::<f64>()
                        .sqrt();
                    let ok = distance <= f64::from(options.tolerance);
                    eprintln!(
                        "  {} frame {frame}: the engine said {said:?}, the track has {kept:.3?}, {distance:.3} elmos apart",
                        if ok { "ok" } else { "fail" }
                    );
                    wrong += usize::from(!ok);
                }
                assert_eq!(wrong, 0, "{wrong} positions are further than the tolerance");
            }),
        ),
        (
            "the unit types in the track",
            Box::new(|| {
                let info = open().info().unwrap();
                let (name, metal, energy, range) = KNOWN_UNIT_TYPE;
                let known = info
                    .unit_defs
                    .iter()
                    .position(|n| n == name)
                    .map(|i| &info.unit_types[i]);
                let flies = |n: &str| {
                    info.unit_defs
                        .iter()
                        .position(|d| d == n)
                        .map_or("not in the track".to_string(), |i| {
                            info.unit_types[i].flies.to_string()
                        })
                };
                let text: String = run
                    .events
                    .as_deref()
                    .expect("events")
                    .iter()
                    .map(|l| format!("{l}\n"))
                    .collect();
                let log = coilbox_replay::analysis::log::parse_log(&text);
                let defs = coilbox_replay::analysis::log::unit_defs_of(&log.lines)
                    .expect("the log's unit_def lines");
                let from_log = coilbox_match_stats::compute(&log, &defs, 0, &mut open()).unwrap();
                let from_track =
                    coilbox_match_stats::compute_from_track(&log, 0, &mut open()).unwrap();
                let count = |s: &coilbox_match_stats::MatchStats| {
                    s.unit_types.as_ref().map_or(0, |t| t.name.len())
                };
                claims(&[
                    claim(
                        &format!("{name}'s metal cost"),
                        known.map_or(f32::NAN, |t| t.metal_cost),
                        metal,
                    ),
                    claim(
                        &format!("{name}'s energy cost"),
                        known.map_or(f32::NAN, |t| t.energy_cost),
                        energy,
                    ),
                    claim(
                        &format!("{name}'s longest weapon range"),
                        known.map_or(f32::NAN, |t| t.max_weapon_range),
                        range,
                    ),
                    claim(
                        &format!("{KNOWN_AIRCRAFT} can fly"),
                        flies(KNOWN_AIRCRAFT),
                        true,
                    ),
                    claim(&format!("{name} can fly"), flies(name), false),
                    // Counts, so a run with no unit types at all does not pass.
                    claim(
                        "unit types the stats file has from the log",
                        count(&from_log),
                        KNOWN_STATS_UNIT_TYPES,
                    ),
                    claim(
                        "unit types it has from the track",
                        count(&from_track),
                        KNOWN_STATS_UNIT_TYPES,
                    ),
                    claim(
                        "the unit types from the track are the log's",
                        from_track.unit_types == from_log.unit_types,
                        true,
                    ),
                    claim(
                        &format!("when side 0 first saw {KNOWN_RADAR_TARGET} and had it on radar"),
                        scouted(&from_track),
                        "seen None, radar Some".to_string(),
                    ),
                    claim(
                        "the whole stats file from the track is the log's",
                        from_track == from_log,
                        true,
                    ),
                ]);
            }),
        ),
        (
            "recording it through the analysis queue",
            Box::new(|| {
                recorded_through_the_queue(
                    &played.replay,
                    &setup.engine_dir(),
                    vec![played.data.clone()],
                )
            }),
        ),
    ]);
}

/// The frames at which sight is checked, from the first after the fixture's
/// units exist to the end. The recorder samples on every third frame.
const SIGHT_FRAMES: std::ops::RangeInclusive<u32> = 15..=KNOWN_LAST_FRAME;
/// A unit is clearly in an enemy's sight when it is within this part of an
/// enemy unit's sight radius, and clearly out of it when it is further than
/// the radius and this many elmos from every enemy unit. The engine's line of
/// sight is kept on a grid of 16 elmo squares on Splinter Faction, the
/// `losMipLevel` 1 in its `gamedata/modrules.lua`, and updated now and then,
/// so a unit near the edge of a radius can be either.
const CLEARLY_IN: f64 = 0.8;
const CLEARLY_OUT: f64 = 64.0;

/// Checks the sight the recorder wrote (issue #5631) against the units' positions and the
/// sight radius of each unit type, which the track has from the engine's own
/// definitions.
///
/// A unit is out of an enemy's sight when it is further than every enemy's
/// sight radius, or when it is cloaked, which the engine checks before any
/// radius (`CLosHandler::InLos` in `rts/Sim/Misc/LosHandler.cpp`). The
/// shield generator stands beyond the 800 elmo sight radius Splinter Faction
/// gives `fedak`, and the second unit's cloak puts it out of sight. An
/// aircraft is seen by a sight radius of its own, and is not checked. Nor is
/// a carried unit, which the engine said ally team 0 did not see at frame 285
/// while its own carrier stood beside it. Why was not looked into.
fn sight_is_recorded(track: &Path) {
    let mut reader =
        TrackReader::open(std::io::BufReader::new(std::fs::File::open(track).unwrap())).unwrap();
    let info = reader.info().unwrap();
    let ally = |team: u8| {
        info.teams
            .iter()
            .find(|t| t.id == team)
            .map(|t| t.ally_team)
    };
    let (mut clearly_in, mut seen, mut clearly_out, mut unseen) = (0, 0, 0, 0);
    let mut radar = 0;
    // The units cloaked at the frame before, so that one whose cloak has just
    // changed, and whose sight the engine works out a frame later, is not
    // checked.
    let mut was_cloaked = BTreeSet::new();
    for frame in SIGHT_FRAMES.step_by(15) {
        let units = reader.sample(frame).unwrap().units;
        let cloaked_now: BTreeSet<u32> = units
            .iter()
            .filter(|u| u.flags & status_flag::CLOAKED != 0)
            .map(|u| u.serial)
            .collect();
        for target in &units {
            let ty = &info.unit_types[usize::from(target.unit_def)];
            if ty.flies || target.flags & status_flag::CARRIED != 0 {
                continue;
            }
            let cloaked = cloaked_now.contains(&target.serial);
            if cloaked != was_cloaked.contains(&target.serial) {
                continue;
            }
            let enemies: BTreeSet<u8> = units
                .iter()
                .filter_map(|u| ally(u.team))
                .filter(|a| Some(*a) != ally(target.team))
                .collect();
            for enemy in enemies {
                let gaps: Vec<(f64, f64)> = units
                    .iter()
                    .filter(|u| ally(u.team) == Some(enemy))
                    .map(|u| {
                        let dx = u.position[0] - target.position[0];
                        let dz = u.position[2] - target.position[2];
                        let radius = info.unit_types[usize::from(u.unit_def)].sight_distance;
                        (dx.hypot(dz), f64::from(radius))
                    })
                    .collect();
                let flags = target
                    .sight
                    .iter()
                    .find(|s| s.ally_team == enemy)
                    .map_or(0, |s| s.flags);
                radar += usize::from(flags & sight_flag::RADAR != 0);
                let in_los = flags & sight_flag::LOS != 0;
                if !cloaked && gaps.iter().any(|(gap, radius)| *gap < radius * CLEARLY_IN) {
                    clearly_in += 1;
                    seen += usize::from(in_los);
                    if !in_los {
                        eprintln!(
                            "  frame {frame}: serial {} is in sight of ally team {enemy} and recorded as unseen",
                            target.serial
                        );
                    }
                } else if cloaked || gaps.iter().all(|(gap, radius)| *gap > radius + CLEARLY_OUT) {
                    clearly_out += 1;
                    unseen += usize::from(!in_los);
                    if in_los {
                        eprintln!(
                            "  frame {frame}: serial {} is out of sight of ally team {enemy} and recorded as seen",
                            target.serial
                        );
                    }
                }
            }
        }
        was_cloaked = cloaked_now;
    }
    eprintln!(
        "  {clearly_in} times a unit was clearly in an enemy's sight, {clearly_out} times clearly out of it, {radar} times on an enemy's radar"
    );
    claims(&[
        claim(
            "a unit is clearly in an enemy's sight at some frame",
            clearly_in > 0,
            true,
        ),
        claim("each time, the track has it seen", seen, clearly_in),
        claim(
            "a unit is clearly out of an enemy's sight at some frame",
            clearly_out > 0,
            true,
        ),
        claim("each time, the track has it unseen", unseen, clearly_out),
    ]);
}

/// Checks the radar the recorder wrote against the engine's own report
/// (issue #5753). The fixture's shield generator stands beyond the sight of
/// every team 0 unit and inside its radar post's radar, and the fixture says
/// at two frames what `Spring.GetUnitLosState` gives for it. The track must
/// have it on team 0's radar and out of its sight at both.
fn radar_is_recorded(track: &Path, log: &str) {
    let mut reader =
        TrackReader::open(std::io::BufReader::new(std::fs::File::open(track).unwrap())).unwrap();
    let info = reader.info().unwrap();
    let ally = |team: u8| {
        info.teams
            .iter()
            .find(|t| t.id == team)
            .map(|t| t.ally_team)
    };
    let side = ally(0).expect("team 0 in the track");
    let target = info
        .unit_defs
        .iter()
        .position(|n| n == KNOWN_RADAR_TARGET)
        .and_then(|i| u16::try_from(i).ok());
    // `FIXTURE sight of <id> at frame <frame> los <bool> radar <bool>`
    let reports: Vec<(u32, bool, bool)> = log
        .lines()
        .filter_map(|l| {
            let words: Vec<&str> = l
                .split_once("FIXTURE sight of ")?
                .1
                .split_whitespace()
                .collect();
            match words.as_slice() {
                [_, "at", "frame", frame, "los", los, "radar", radar] => {
                    Some((frame.parse().ok()?, *los == "true", *radar == "true"))
                }
                _ => None,
            }
        })
        .collect();
    let mut wrong = 0;
    for &(frame, los, radar) in &reports {
        let flags = reader
            .sample(frame)
            .unwrap()
            .units
            .iter()
            .find(|u| Some(u.unit_def) == target && u.team == 1)
            .map(|u| {
                u.sight
                    .iter()
                    .find(|s| s.ally_team == side)
                    .map_or(0, |s| s.flags)
            });
        eprintln!(
            "  frame {frame}: the engine said los {los} radar {radar}, the track has bits {flags:?}"
        );
        wrong += usize::from(los || !radar || flags != Some(sight_flag::RADAR));
    }
    claims(&[
        claim(
            "the fixture's reports of its sight",
            reports.len(),
            KNOWN_RADAR_REPORTS,
        ),
        claim(
            "reports where the engine and the track do not both have it on radar and out of sight",
            wrong,
            0,
        ),
    ]);
}

/// When side 0 first had the radar target in sight and on radar, from the
/// scouting part of a stats file. Side 0 is the ally team of team 0.
fn scouted(stats: &coilbox_match_stats::MatchStats) -> String {
    let (Some(scouting), Some(names)) = (&stats.scouting, &stats.unit_types) else {
        return "no scouting".into();
    };
    let types = &scouting.types;
    (0..types.side.len())
        .find(|&i| {
            types.side[i] == 0 && names.name[types.unit_type[i] as usize] == KNOWN_RADAR_TARGET
        })
        .map_or("no row".into(), |i| {
            let some = |f: Option<i32>| if f.is_some() { "Some" } else { "None" };
            format!(
                "seen {}, radar {}",
                some(types.seen[i]),
                some(types.radar[i])
            )
        })
}

/// The lines `dump_summary.lua` prints for a dump, by name.
fn dump_summary(dump: &Path) -> BTreeMap<String, String> {
    let out = Command::new("luajit")
        .arg(root().join("lua/rewind-recorder/tests/dump_summary.lua"))
        .arg(dump)
        .output()
        .expect("luajit");
    assert!(
        out.status.success(),
        "dump_summary.lua failed: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    // Each line is the name padded to 34 characters, a space and the value.
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter(|l| l.len() >= 34)
        .map(|l| {
            (
                l[..34].trim_end().to_string(),
                l.get(35..).unwrap_or("").to_string(),
            )
        })
        .collect()
}

/// One fixture of the replay logger's on one game.
struct LoggerRun<'a> {
    fixture: &'a str,
    archive: &'a str,
    sides: (&'a str, &'a str),
    gadgets: &'a [&'a str],
}

/// Plays the replay logger's fixtures in a real engine and checks what the
/// logger wrote. No ordinary replay reaches the rule for a building or the
/// choice between two candidates, and that choice reads the Lua stack with
/// `getfenv`, so this is the proof that both work on the engine's own Lua and
/// not only under LuaJIT.
///
/// For each fixture in `lua/replay-logger/tests/headless/`, it plays a match
/// in a scratch game holding the fixture's gadgets, plays the replay under the
/// analysis game, which must reproduce it, and checks the logger's lines with
/// `check_fixture.lua`.
///
/// The building fixture plays on Splinter Faction, the only one of the two
/// games whose teams have no unit before a fixture can make one a building.
/// The two gadget fixture plays on both, because Splinter Faction has a
/// gadget handler of its own and Metal Factions uses the engine's, and
/// `getfenv` depends on how a handler loads a gadget. The transfer fixture
/// plays on both too, because Splinter Faction cuts a share down to what the
/// receiver has room for. The unit type damage fixture plays on Splinter
/// Faction, and checks the `unit_type_damage` line for one unit type that hits
/// another, is hit back and kills it.
///
/// `COILBOX_LOGGER_SF` names a Splinter Faction archive under `games/`, by
/// default the newest `SplinterFaction_<version>.sdz`. `COILBOX_LOGGER_MF`
/// names Metal Factions', by default `metal_factions-v2.58.sdz`, and
/// `COILBOX_LOGGER_MAP` the map's, by default `Tumult.sd7`.
#[test]
#[ignore = "needs spring-headless, Splinter Faction, Metal Factions, the map Tumult, luajit and a built unitsync worker"]
fn the_replay_logger_follows_its_fixtures_in_the_engine() {
    let setup = Setup::find();
    let sf = var("COILBOX_LOGGER_SF").unwrap_or_else(|| setup.newest_splinter_faction());
    let mf = var("COILBOX_LOGGER_MF").unwrap_or_else(|| "metal_factions-v2.58.sdz".into());
    let map = var("COILBOX_LOGGER_MAP").unwrap_or_else(|| "Tumult.sd7".into());
    for archive in [&sf, &mf] {
        setup.needs("games", archive);
    }
    setup.needs("maps", &map);
    let fixtures = root().join("lua/replay-logger/tests/headless");
    let sf_sides = ("Federation of Kala", "Loz Alliance");
    let mf_sides = ("Aven", "Gear");
    let two_gadgets = [
        "fixture_two_gadgets_morph.lua",
        "fixture_two_gadgets_spawner.lua",
    ];
    let runs = [
        LoggerRun {
            fixture: "building",
            archive: &sf,
            sides: sf_sides,
            gadgets: &["fixture_building.lua"],
        },
        LoggerRun {
            fixture: "two_gadgets",
            archive: &sf,
            sides: sf_sides,
            gadgets: &two_gadgets,
        },
        LoggerRun {
            fixture: "two_gadgets",
            archive: &mf,
            sides: mf_sides,
            gadgets: &two_gadgets,
        },
        LoggerRun {
            fixture: "transfer",
            archive: &sf,
            sides: sf_sides,
            gadgets: &["fixture_transfer.lua"],
        },
        LoggerRun {
            fixture: "transfer",
            archive: &mf,
            sides: mf_sides,
            gadgets: &["fixture_transfer.lua"],
        },
        LoggerRun {
            fixture: "type_damage",
            archive: &sf,
            sides: sf_sides,
            gadgets: &["fixture_type_damage.lua"],
        },
    ];
    let names: Vec<String> = runs
        .iter()
        .map(|r| format!("{} on {}", r.fixture, r.archive))
        .collect();
    let steps = runs
        .iter()
        .zip(&names)
        .map(|(run, name)| {
            let (setup, fixtures, map) = (&setup, &fixtures, &map);
            let step: Box<dyn FnOnce()> = Box::new(move || {
                let gadgets: Vec<(PathBuf, String)> = run
                    .gadgets
                    .iter()
                    .map(|g| (fixtures.join(g), format!("coilbox_logger_{g}")))
                    .collect();
                let title = format!("Coilbox logger fixture {}", run.fixture);
                let played = fixture_match::play(
                    setup,
                    run.archive,
                    map,
                    &FixtureGame {
                        folder: "coilbox-logger-fixture.sdd",
                        modinfo: &fixtures.join("modinfo.lua"),
                        modinfo_words: &[("@NAME@", &title)],
                        gadgets: &gadgets,
                        files: &[],
                        map: None,
                        script: None,
                        script_words: &[
                            (
                                "side=Federation of Kala;",
                                &format!("side={};", run.sides.0),
                            ),
                            ("side=Loz Alliance;", &format!("side={};", run.sides.1)),
                        ],
                        known: None,
                    },
                );
                // A run in which the engine started and the gadget did not
                // load has none of these.
                assert_eq!(
                    played.said("FIXTURE created "),
                    1,
                    "the fixture did not play:\n{}",
                    played.log
                );
                assert!(
                    played.said("FIXTURE done ") > 0,
                    "the fixture did not end:\n{}",
                    played.log
                );
                let keep = played.dir.path().join("keep");
                analyse(&played, setup, None, Some(keep.clone()));
                let status = Command::new("luajit")
                    .arg(fixtures.join("check_fixture.lua"))
                    .arg(run.fixture)
                    .arg(keep.join("events.jsonl"))
                    .status()
                    .expect("luajit");
                assert!(
                    status.success(),
                    "check_fixture.lua found the logger's lines wrong"
                );
            });
            (name.as_str(), step)
        })
        .collect();
    fixture_match::steps(steps);
}

/// Zero-K v1.14.10.3's rapid package, the version the Zero-K adapter's names
/// were read from.
const ZERO_K_PACKAGE: &str = "ea34cf7623f03a43a2ab5f263f00e849.sdp";
const ZERO_K_VERSION: &str = "Zero-K v1.14.10.3";
/// The unit rules parameters the Zero-K adapter names, each of which the
/// fixture puts a unit in.
const ZERO_K_UNIT_PARAMS: [&str; 4] = ["slowState", "on_fire", "disarmed", "cloak_shield"];

/// Checks that the damage in a log of the Zero-K fixture is put down to the
/// units that dealt it, whose ids, types and teams are in their `unit_created`
/// lines (issue #5700). Zero-K's gadget handler passes `UnitDamaged` the
/// attacker before the projectile, and a logger that read the engine's order
/// credited unit ids that were types and teams that were projectiles.
fn zero_k_damage_is_the_attackers(log: &coilbox_replay::analysis::log::EventLog) {
    use coilbox_replay::analysis::log::LogLine;
    let mut created = BTreeMap::new();
    let mut names = BTreeMap::new();
    for line in &log.lines {
        match line {
            LogLine::UnitCreated(unit) => {
                created.insert(unit.unit, (unit.def, unit.team));
            }
            LogLine::UnitDef(def) => {
                names.insert(def.id as i32, def.def.name.clone());
            }
            _ => {}
        }
    }
    let attacker_types = ["jumpskirm", "jumpraid", "shieldarty"];
    let is_attacker_type = |def: i32| {
        names
            .get(&def)
            .is_some_and(|name| attacker_types.contains(&name.as_str()))
    };

    let mut dealers = 0;
    for line in &log.lines {
        let LogLine::UnitDamage(line) = line else {
            continue;
        };
        if line.dealt.is_none() {
            continue;
        }
        dealers += 1;
        assert_eq!(
            created.get(&line.unit),
            Some(&(line.def, line.team)),
            "a unit that dealt damage has the id, type and team it was created with: {line:?}"
        );
        assert!(
            line.team == 0 && is_attacker_type(line.def),
            "only the fixture's attackers dealt damage: {line:?}"
        );
    }
    assert!(dealers > 1, "{dealers} units are credited with damage");

    let pairs: Vec<_> = log
        .lines
        .iter()
        .filter_map(|line| match line {
            LogLine::UnitTypeDamage(line) => Some(line.entries().collect::<Vec<_>>()),
            _ => None,
        })
        .flatten()
        .collect();
    assert!(!pairs.is_empty(), "the log has unit type pairs");
    for pair in &pairs {
        assert!(
            pair.team == 0
                && is_attacker_type(pair.def)
                && pair.target_team == 1
                && names.get(&pair.target_def).map(String::as_str) == Some("tankassault"),
            "each pair is an attacker's type and team against a Minotaur: {pair:?}"
        );
    }
    eprintln!(
        "{dealers} units credited with damage, {} unit type pairs",
        pairs.len()
    );
}

/// Records a scripted Zero-K fight with the Zero-K adapter, and again with the
/// adapter's `unitParams` taken out, and checks the unit rules parameters in
/// the track against what the engine held (issue #5694). Prints each run's
/// wall time and track size.
///
/// No real Zero-K replay will do: Zero-K's replays are recorded by its
/// dedicated server, which writes no team statistics, so the analysis refuses
/// them as having no outcome to check against. And Zero-K plays on engine
/// 2026.07.04, which has no build for an Apple silicon Mac.
///
/// 1. Plays `lua/rewind-recorder/tests/headless/zero-k/`, in which Zero-K's
///    own weapons slow, burn and disarm three Minotaurs and an Iris cloaks
///    the attackers. Each state then wears off and the match ends at frame
///    1800. The engine records a replay.
/// 2. Plays the replay under the analysis game with the recorder twice, with
///    and without the adapter's `unitParams`.
/// 3. Checks that the damage in the event log is put down to the attackers,
///    and that a match stats file is made from the log and the track.
/// 4. Checks that the track holds each parameter out of 0 and back to 0, at
///    frames the engine's own report agrees with.
///
/// `COILBOX_ZK_GAME` names another rapid package under `packages/`, and
/// `COILBOX_ZK_KEEP_TRACK` a path to copy the track made with the adapter to,
/// and `COILBOX_ZK_KEEP_LOG` a path to write the match's engine log to.
#[test]
#[ignore = "needs spring-headless, Zero-K v1.14.10.3 from rapid, the map Tumult, luajit and a built unitsync worker"]
fn the_zero_k_adapter_records_its_fixture_match_s_unit_states() {
    let setup = Setup::find();
    let game = var("COILBOX_ZK_GAME").unwrap_or_else(|| ZERO_K_PACKAGE.into());
    let headless = root().join("lua/rewind-recorder/tests/headless/zero-k");
    let played = fixture_match::play(
        &setup,
        &game,
        KNOWN_MAP_ARCHIVE,
        &FixtureGame {
            folder: "coilbox-zero-k-states-fixture.sdd",
            modinfo: &headless.join("modinfo.lua"),
            modinfo_words: &[],
            gadgets: &[(
                headless.join("unit_states.lua"),
                "coilbox_zero_k_unit_states.lua".into(),
            )],
            files: &[],
            map: None,
            // Zero-K has no sides to choose. Its game over gadget ends a
            // match in which only one ally team has a player or an AI, so the
            // targets' team is given Zero-K's own Lua AI that does nothing.
            script: None,
            script_words: &[
                ("side=Federation of Kala;", ""),
                ("side=Loz Alliance;", ""),
                (
                    "[allyteam0]",
                    "[ai0]\n\t{\n\t\tname=targets;\n\t\tshortname=Null AI;\n\t\tteam=1;\n\t\thost=0;\n\t}\n\t[allyteam0]",
                ),
            ],
            known: Some((ZERO_K_VERSION, KNOWN_MAP_NAME)),
        },
    );
    if let Some(keep) = var("COILBOX_ZK_KEEP_LOG") {
        std::fs::write(&keep, &played.log).expect("the log is written");
    }
    claims(&[
        claim(
            "the fixture created its units",
            played.said("FIXTURE created 3 targets"),
            1,
        ),
        claim(
            "the fixture ended the match",
            played.said("FIXTURE done "),
            1,
        ),
    ]);

    // What the engine held: for each parameter, the frames the fixture saw it
    // out of 0, and the first frame after those at which it was 0 again.
    let mut engine: BTreeMap<String, (Vec<u32>, Option<u32>)> = BTreeMap::new();
    for line in played.log.lines() {
        let Some(rest) = line.split("FIXTURE state ").nth(1) else {
            continue;
        };
        let words: Vec<&str> = rest.split_whitespace().collect();
        let [frame, _, _, param, value] = words[..] else {
            continue;
        };
        let frame: u32 = frame.parse().unwrap();
        let value: f32 = value.parse().unwrap_or(0.0);
        let seen = engine.entry(param.to_string()).or_default();
        if value != 0.0 {
            seen.0.push(frame);
        } else if !seen.0.is_empty() && seen.1.is_none() {
            seen.1 = Some(frame);
        }
    }
    for (param, (out, back)) in &engine {
        eprintln!(
            "engine: {param} out of 0 at {} of the reported frames, from frame {:?} to {:?}, 0 again at {back:?}",
            out.len(),
            out.first(),
            out.last()
        );
    }

    let changed = "return {\n\tname = \"Zero-K\",\n\tshortname = \"ZK\",\n}\n";
    let mut tracks = Vec::new();
    for without in [false, true] {
        let adapters: Vec<(&str, &str)> = coilbox_replay::playback::REWIND_PLAYER_ADAPTERS
            .iter()
            .map(|&(file, source)| match file {
                "zero_k.lua" if without => (file, changed),
                _ => (file, source),
            })
            .collect();
        let work = played.dir.path();
        let name = if without { "without" } else { "with" };
        let dump = work.join(format!("{name}.dump"));
        let scratch = tempfile::tempdir().unwrap();
        let started = std::time::Instant::now();
        let run = analyse_with_adapters(
            &AnalysisRequest {
                replay: played.replay.clone(),
                engine_dir: setup.engine_dir(),
                data_dirs: vec![played.data.clone()],
                game: None,
                game_short_name: None,
                scratch_root: scratch.path().to_path_buf(),
                timeout: Duration::from_secs(600),
                record: Some(dump.clone()),
            },
            &launch::RunControl::default(),
            &|_| {},
            &UnitsyncLookup,
            game::LOGGER,
            &adapters,
        )
        .expect("the run");
        let seconds = started.elapsed().as_secs_f64();
        assert_eq!(
            run.report.status,
            AnalysisStatus::Reproduced,
            "{:#?}",
            run.report
        );
        let track = work.join(format!("{name}.cbtrack"));
        thin_dump(&dump, &track, &ThinOptions::default()).expect("the dump thins");
        eprintln!(
            "run {name} the adapter's unitParams: {seconds:.2} s, dump {} bytes, track {} bytes",
            std::fs::metadata(&dump).unwrap().len(),
            std::fs::metadata(&track).unwrap().len()
        );
        if !without {
            if let Some(keep) = var("COILBOX_ZK_KEEP_TRACK") {
                std::fs::copy(&track, &keep).expect("the track copies");
                eprintln!("track kept at {keep}");
            }
            let events = run.events.as_deref().expect("events");
            let text: String = events.iter().map(|line| format!("{line}\n")).collect();
            if let Some(keep) = var("COILBOX_ZK_KEEP_EVENTS") {
                std::fs::write(&keep, &text).expect("the event log is written");
            }
            let log = coilbox_replay::analysis::log::parse_log(&text);
            let mut reader = TrackReader::open(std::io::BufReader::new(
                std::fs::File::open(&track).unwrap(),
            ))
            .unwrap();
            zero_k_damage_is_the_attackers(&log);
            // The economy is printed rather than checked: it is not what this
            // test is for.
            let stats = coilbox_match_stats::compute_from_track(&log, 0, &mut reader)
                .expect("a stats file is made for the match");
            eprintln!(
                "economy in the stats file: {}",
                serde_json::to_string(&stats.economy).unwrap()
            );
        }
        tracks.push(track);
    }

    let read = |track: &Path| {
        let mut reader =
            TrackReader::open(std::io::BufReader::new(std::fs::File::open(track).unwrap()))
                .unwrap();
        let info = reader.info().unwrap();
        let mut params = vec![ParamSeen::default(); info.unit_params.len()];
        for k in 0..reader.header().window_count as usize {
            for wu in reader.window(k).unwrap().units {
                for key in &wu.unit.status {
                    for p in &key.params {
                        params[p.index as usize].saw(
                            &wu.unit,
                            &info.unit_defs,
                            key.frame,
                            p.value(),
                        );
                    }
                }
            }
        }
        (info.unit_params, params)
    };
    let (names, params) = read(&tracks[0]);
    for (name, p) in names.iter().zip(&params) {
        eprintln!("track: {name}: {p}");
    }
    let (without_names, _) = read(&tracks[1]);
    let mut checks = vec![
        claim(
            "parameters in the track",
            names.join(" "),
            ZERO_K_UNIT_PARAMS.join(" "),
        ),
        claim(
            "parameters in the track without them",
            without_names.join(" "),
            "",
        ),
    ];
    for name in ZERO_K_UNIT_PARAMS {
        let p = names
            .iter()
            .position(|n| n == name)
            .map(|i| &params[i])
            .cloned()
            .unwrap_or_default();
        let (out, back) = engine.get(name).cloned().unwrap_or_default();
        checks.push((
            "a unit out of 0 in the track and the engine",
            format!("{name} {} {}", p.units_nonzero > 0, !out.is_empty()),
            format!("{name} true true"),
        ));
        checks.push((
            "a unit back to 0 in the track and the engine",
            format!("{name} {} {}", p.units_back_to_zero > 0, back.is_some()),
            format!("{name} true true"),
        ));
    }
    claims(&checks);
}

/// What a track holds of one unit rules parameter, over its status keys.
#[derive(Clone, Default)]
struct ParamSeen {
    keys: usize,
    values: BTreeMap<String, usize>,
    min: Option<f32>,
    max: Option<f32>,
    last: BTreeMap<u32, f32>,
    units: BTreeSet<u32>,
    units_nonzero: usize,
    nonzero: BTreeSet<u32>,
    units_back_to_zero: usize,
    back: BTreeSet<u32>,
    /// The first few units seen out of 0: serial, type, first frame out of 0,
    /// and the frame it went back to 0.
    examples: Vec<(u32, String, u32, Option<u32>)>,
}

impl ParamSeen {
    fn saw(&mut self, u: &coilbox_track::Unit, defs: &[String], frame: u32, value: f32) {
        self.keys += 1;
        self.units.insert(u.serial);
        self.min = Some(self.min.map_or(value, |m| m.min(value)));
        self.max = Some(self.max.map_or(value, |m| m.max(value)));
        let bucket = if value == 0.0 || value.fract() == 0.0 {
            format!("{value}")
        } else {
            format!("({}, {})", value.floor(), value.floor() + 1.0)
        };
        *self.values.entry(bucket).or_default() += 1;
        let before = self.last.insert(u.serial, value).unwrap_or(0.0);
        if value != 0.0 && self.nonzero.insert(u.serial) {
            self.units_nonzero += 1;
            if self.examples.len() < 5 {
                let def = defs.get(u.unit_def as usize).cloned().unwrap_or_default();
                self.examples.push((u.serial, def, frame, None));
            }
        }
        if value == 0.0 && before != 0.0 {
            if self.back.insert(u.serial) {
                self.units_back_to_zero += 1;
            }
            if let Some(e) = self
                .examples
                .iter_mut()
                .find(|e| e.0 == u.serial && e.3.is_none())
            {
                e.3 = Some(frame);
            }
        }
    }
}

impl std::fmt::Display for ParamSeen {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        write!(
            f,
            "held by {} status keys of {} units, min {:?}, max {:?}, {} units out of 0, {} of them back to 0, \
             values {:?}, first units out of 0 (serial, type, frame, back to 0) {:?}",
            self.keys,
            self.units.len(),
            self.min,
            self.max,
            self.units_nonzero,
            self.units_back_to_zero,
            self.values,
            self.examples
        )
    }
}
