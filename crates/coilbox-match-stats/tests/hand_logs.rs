//! The match stats of small logs and tracks written by hand, one for each
//! thing a unit can do, and the check that refuses a log with a line missing.

use std::io::Cursor;

use coilbox_match_stats::{
    compute, compute_from_track, decode, encode, unit_defs_of_track, why, CountDifference,
    MatchStats, StatsError, CLASSES,
};
use coilbox_replay::analysis::log::parse_log;
use coilbox_replay::unit_def::UnitDef;
use coilbox_track::{
    Info, Quantiser, Settings, StatusKey, TeamKey, Track, TrackReader, TransformKey, Unit, UnitType,
};
use coilbox_unit_class::UnitClass;

const GAME_ID: [u8; 16] = [0xab; 16];

/// Definition 1 is an armed unit that moves, which is offence. Definition 2
/// builds and does not move, which is a factory.
fn defs() -> Vec<UnitDef> {
    vec![
        UnitDef {
            name: "tank".into(),
            metal_cost: Some(100.0),
            energy_cost: Some(1000.0),
            mobile: true,
            armed: true,
            icon_type: Some("tank".into()),
            ..Default::default()
        },
        UnitDef {
            name: "plant".into(),
            metal_cost: Some(300.0),
            builder: true,
            builds: true,
            ..Default::default()
        },
    ]
}

/// One unit as the track holds it: its build progress at each key, as a
/// fraction, and the team it went to at each change.
struct Recorded {
    id: u16,
    def: u16,
    team: u8,
    frames: (u32, u32),
    progress: Vec<(u32, f64)>,
    teams: Vec<(u32, u8)>,
}

/// A track of frames 0 to 180 in windows of 100 frames, so the samples at
/// frames 90 and 120 are in different windows.
fn track(units: &[Recorded]) -> TrackReader<Cursor<Vec<u8>>> {
    track_of(units, 5, vec![])
}

/// What a recorder of version 6 writes for [`defs`], in the track's order.
fn unit_types() -> Vec<UnitType> {
    vec![
        UnitType {
            engine_id: 1,
            mobile: true,
            armed: true,
            icon_type: "tank".into(),
            metal_cost: 100.0,
            energy_cost: 1000.0,
            max_weapon_range: 350.0,
            ..UnitType::default()
        },
        UnitType {
            engine_id: 2,
            builder: true,
            builds: true,
            metal_cost: 300.0,
            ..UnitType::default()
        },
    ]
}

fn track_of(
    units: &[Recorded],
    recorder_version: u16,
    unit_types: Vec<UnitType>,
) -> TrackReader<Cursor<Vec<u8>>> {
    let mut track = Track::new(Settings {
        recorder_version,
        first_frame: 0,
        last_frame: 180,
        window_length: 100,
        game_id: GAME_ID,
        ..Settings::default()
    });
    track.info.unit_defs = vec!["tank".into(), "plant".into()];
    track.info.unit_footprints = vec![[16, 16], [64, 64]];
    track.info.unit_types = unit_types;
    let q: Quantiser = track.quantiser().unwrap();
    let rotation = q.rotation([0.0, 0.0, 0.0, 1.0]);
    for (serial, unit) in units.iter().enumerate() {
        track.units.push(Unit {
            engine_id: unit.id,
            serial: serial as u32,
            unit_def: unit.def,
            team: unit.team,
            first_frame: unit.frames.0,
            last_frame: unit.frames.1,
            transform: vec![TransformKey {
                frame: unit.frames.0,
                position: [800, 0, 800],
                rotation,
            }],
            status: unit
                .progress
                .iter()
                .map(|&(frame, progress)| StatusKey {
                    frame,
                    health: 65535,
                    build_progress: (progress * 65535.0).round() as u16,
                    flags: 0,
                    shield: 0,
                    stockpile: 0,
                    params: Vec::new(),
                    sight: Vec::new(),
                })
                .collect(),
            targets: vec![],
            poses: vec![],
            queue: vec![],
            teams: unit
                .teams
                .iter()
                .map(|&(frame, team)| TeamKey { frame, team })
                .collect(),
        });
    }
    TrackReader::open(Cursor::new(track.to_bytes().unwrap())).unwrap()
}

fn lines(lines: &[&str]) -> String {
    lines.iter().map(|line| format!("{line}\n")).collect()
}

fn stats(log: &str, units: &[Recorded]) -> Result<MatchStats, StatsError> {
    compute(&parse_log(log), &defs(), 9, &mut track(units))
}

/// The composition as one row for each change: frame, team, type, why, built
/// and building.
fn rows(stats: &MatchStats) -> Vec<(i32, i32, u32, u8, i8, i8)> {
    let c = stats.composition.as_ref().unwrap();
    (0..c.frame.len())
        .map(|i| {
            (
                c.frame[i],
                c.team[i],
                c.unit_type[i],
                c.why[i],
                c.built[i],
                c.building[i],
            )
        })
        .collect()
}

/// A team's metal in one class at the sample on `frame`.
fn alive_metal(stats: &MatchStats, team: i32, class: UnitClass, frame: i32) -> i64 {
    let value = stats.value.as_ref().unwrap();
    let t = value.teams.iter().position(|&x| x == team).unwrap();
    let c = CLASSES.iter().position(|&x| x == class).unwrap();
    value.alive.metal[t][c][(frame / value.step as i32) as usize]
}

fn production_metal(stats: &MatchStats, team: i32, frame: i32) -> i64 {
    let value = stats.value.as_ref().unwrap();
    let t = value.teams.iter().position(|&x| x == team).unwrap();
    value.production.metal[t][(frame / value.step as i32) as usize]
}

const START: &str = r#"{"kind":"game_start","frame":0}"#;
const BUILT_AND_KILLED: [&str; 3] = [
    r#"{"kind":"unit_created","frame":30,"unit":10,"def":1,"team":0,"x":0,"y":0,"z":0,"builder":2}"#,
    r#"{"kind":"unit_finished","frame":90,"unit":10,"def":1,"team":0,"x":0,"y":0,"z":0}"#,
    r#"{"kind":"unit_destroyed","frame":150,"unit":10,"def":1,"team":0,"x":0,"y":0,"z":0,"attacker":20,"attackerDef":1,"attackerTeam":1,"weapon":1}"#,
];

fn game_over(teams: &[(i32, i32, i32)]) -> String {
    let teams: Vec<String> = teams
        .iter()
        .map(|(team, produced, died)| {
            format!(r#"{{"team":{team},"unitsProduced":{produced},"unitsDied":{died}}}"#)
        })
        .collect();
    format!(
        r#"{{"kind":"game_over","frame":180,"winners":[1],"teams":[{}]}}"#,
        teams.join(",")
    )
}

fn built_and_killed_track() -> Vec<Recorded> {
    vec![Recorded {
        id: 10,
        def: 0,
        team: 0,
        frames: (30, 150),
        progress: vec![(30, 0.0), (90, 1.0)],
        teams: vec![],
    }]
}

#[test]
fn a_unit_built_and_killed_is_started_finished_and_lost_and_counts_half_while_half_built() {
    let over = game_over(&[(0, 1, 1), (1, 0, 0)]);
    let mut log = vec![START];
    log.extend(BUILT_AND_KILLED);
    log.push(&over);
    let stats = stats(&lines(&log), &built_and_killed_track()).unwrap();

    assert_eq!(
        rows(&stats),
        vec![
            (30, 0, 0, why::STARTED, 0, 1),
            (90, 0, 0, why::FINISHED, 1, -1),
            (150, 0, 0, why::LOST, -1, 0),
        ]
    );
    let types = stats.unit_types.as_ref().unwrap();
    assert_eq!(types.name, vec!["tank"]);
    assert_eq!(types.class, vec![UnitClass::Offence]);
    assert_eq!(
        (types.metal[0], types.energy[0], types.icon[0].as_deref()),
        (Some(100.0), Some(1000.0), Some("tank"))
    );
    assert_eq!(
        (stats.first_frame, stats.last_frame, stats.game_id.as_str()),
        (0, 180, "abababababababababababababababab")
    );
    assert_eq!((stats.logger_version, stats.recorder_version), (9, 5));

    // Half built at frame 60, so half its cost is in production.
    assert_eq!(production_metal(&stats, 0, 30), 0);
    assert_eq!(production_metal(&stats, 0, 60), 50);
    assert_eq!(alive_metal(&stats, 0, UnitClass::Offence, 60), 0);
    // Finished on frame 90: alive, and no longer in production.
    assert_eq!(production_metal(&stats, 0, 90), 0);
    assert_eq!(alive_metal(&stats, 0, UnitClass::Offence, 90), 100);
    assert_eq!(alive_metal(&stats, 0, UnitClass::Offence, 120), 100);
    assert_eq!(alive_metal(&stats, 0, UnitClass::Offence, 150), 0);
    let value = stats.value.as_ref().unwrap();
    assert_eq!(value.teams, vec![0]);
    assert_eq!(value.alive.energy[0][2], vec![0, 0, 0, 1000, 1000, 0, 0]);
}

#[test]
fn the_unit_types_of_a_track_give_the_file_the_log_s_unit_definitions_give() {
    let over = game_over(&[(0, 1, 1), (1, 0, 0)]);
    let mut log = vec![START];
    log.extend(BUILT_AND_KILLED);
    log.push(&over);
    let log = parse_log(&lines(&log));
    let from_log = compute(
        &log,
        &defs(),
        9,
        &mut track_of(&built_and_killed_track(), 6, unit_types()),
    )
    .unwrap();
    let from_track = compute_from_track(
        &log,
        9,
        &mut track_of(&built_and_killed_track(), 6, unit_types()),
    )
    .unwrap();
    assert_eq!(from_track.unit_types.as_ref().unwrap().name, vec!["tank"]);
    assert_eq!(from_track, from_log);
}

#[test]
fn a_track_s_unit_definitions_are_read_as_the_log_writes_them() {
    let info = Info {
        unit_defs: vec!["tank".into(), "plant".into()],
        unit_types: vec![
            UnitType {
                metal_cost: 33.3333,
                radar_distance: 0.00001,
                ..unit_types()[0].clone()
            },
            unit_types()[1].clone(),
        ],
        ..Info::default()
    };
    let read = unit_defs_of_track(&info);
    assert_eq!(read.keys().copied().collect::<Vec<_>>(), vec![1, 2]);
    // Four decimal places, as the logger writes a number, and a number that
    // rounds to 0 is left out as the logger leaves it out.
    assert_eq!(read[&1].metal_cost, Some(33.3333));
    assert_eq!(read[&1].radar_distance, None);
    assert_eq!(
        read[&1],
        UnitDef {
            metal_cost: Some(33.3333),
            ..defs()[0].clone()
        }
    );
    // The plant here has no energy cost. A real log writes 0, as the track does.
    assert_eq!(
        read[&2],
        UnitDef {
            energy_cost: Some(0.0),
            ..defs()[1].clone()
        }
    );
}

#[test]
fn a_track_with_no_unit_types_gives_no_file_without_the_log_s_definitions() {
    let over = game_over(&[(0, 1, 1), (1, 0, 0)]);
    let mut log = vec![START];
    log.extend(BUILT_AND_KILLED);
    log.push(&over);
    let result = compute_from_track(
        &parse_log(&lines(&log)),
        9,
        &mut track(&built_and_killed_track()),
    );
    assert!(
        matches!(
            result,
            Err(StatsError::TrackHasNoUnitTypes {
                recorder_version: 5
            })
        ),
        "{result:?}"
    );
}

#[test]
fn a_unit_killed_half_built_leaves_production_and_was_never_alive() {
    let over = game_over(&[(0, 1, 1)]);
    let log = lines(&[
        START,
        r#"{"kind":"unit_created","frame":30,"unit":10,"def":1,"team":0,"x":0,"y":0,"z":0,"builder":2}"#,
        r#"{"kind":"unit_destroyed","frame":90,"unit":10,"def":1,"team":0,"x":0,"y":0,"z":0,"attacker":20,"attackerDef":1,"attackerTeam":1,"weapon":1}"#,
        &over,
    ]);
    let track = [Recorded {
        id: 10,
        def: 0,
        team: 0,
        frames: (30, 89),
        progress: vec![(30, 0.0), (89, 0.5)],
        teams: vec![],
    }];
    let stats = stats(&log, &track).unwrap();

    assert_eq!(
        rows(&stats),
        vec![(30, 0, 0, why::STARTED, 0, 1), (90, 0, 0, why::LOST, 0, -1),]
    );
    let value = stats.value.as_ref().unwrap();
    assert!(value.alive.metal[0].iter().flatten().all(|&v| v == 0));
    // A quarter built at frame 60.
    assert_eq!(value.production.metal[0], vec![0, 0, 25, 0, 0, 0, 0]);
}

#[test]
fn a_unit_given_to_another_team_moves_its_count_and_its_value() {
    let over = game_over(&[(0, 1, 0), (1, 0, 1)]);
    let log = lines(&[
        START,
        r#"{"kind":"unit_created","frame":0,"unit":10,"def":2,"team":0,"x":0,"y":0,"z":0,"startUnit":true}"#,
        r#"{"kind":"unit_finished","frame":0,"unit":10,"def":2,"team":0,"x":0,"y":0,"z":0,"startUnit":true}"#,
        r#"{"kind":"unit_given","frame":120,"unit":10,"def":2,"team":1,"from":0,"x":0,"y":0,"z":0}"#,
        r#"{"kind":"unit_destroyed","frame":150,"unit":10,"def":2,"team":1,"x":0,"y":0,"z":0}"#,
        &over,
    ]);
    let track = [Recorded {
        id: 10,
        def: 1,
        team: 0,
        frames: (0, 150),
        progress: vec![(0, 1.0)],
        teams: vec![(120, 1)],
    }];
    let stats = stats(&log, &track).unwrap();

    assert_eq!(
        rows(&stats),
        vec![
            (0, 0, 0, why::STARTED, 0, 1),
            (0, 0, 0, why::FINISHED, 1, -1),
            (120, 0, 0, why::GIVEN, -1, 0),
            (120, 1, 0, why::RECEIVED, 1, 0),
            (150, 1, 0, why::LOST, -1, 0),
        ]
    );
    assert_eq!(
        stats.unit_types.as_ref().unwrap().class,
        vec![UnitClass::Factory]
    );
    assert_eq!(alive_metal(&stats, 0, UnitClass::Factory, 90), 300);
    assert_eq!(alive_metal(&stats, 1, UnitClass::Factory, 90), 0);
    assert_eq!(alive_metal(&stats, 0, UnitClass::Factory, 120), 0);
    assert_eq!(alive_metal(&stats, 1, UnitClass::Factory, 120), 300);
    assert_eq!(alive_metal(&stats, 1, UnitClass::Factory, 150), 0);
}

#[test]
fn a_log_with_a_unit_line_removed_is_refused() {
    let over = game_over(&[(0, 1, 1), (1, 0, 0)]);
    let differs = |figure| CountDifference {
        team: 0,
        figure,
        log: 1,
        counted: 0,
    };
    // A unit with no `unit_created` line is never alive, so its death goes
    // uncounted too.
    for (removed, expected) in [
        (0, vec![differs("created"), differs("destroyed")]),
        (2, vec![differs("destroyed")]),
    ] {
        let mut log = vec![START];
        log.extend(
            BUILT_AND_KILLED
                .iter()
                .enumerate()
                .filter(|(i, _)| *i != removed)
                .map(|(_, line)| *line),
        );
        log.push(&over);
        match stats(&lines(&log), &built_and_killed_track()) {
            Err(StatsError::CountsDiffer(differences)) => assert_eq!(differences, expected),
            other => panic!("removing line {removed} gave {other:?}"),
        }
    }
}

#[test]
fn a_log_with_no_game_over_is_refused() {
    let mut log = vec![START];
    log.extend(BUILT_AND_KILLED);
    let result = stats(&lines(&log), &built_and_killed_track());
    assert!(matches!(result, Err(StatsError::NoGameOver)), "{result:?}");
}

/// The 45 minute Beyond All Reason benchmark has a unit whose
/// `unit_destroyed` line comes before its `unit_created` line on one frame.
#[test]
fn a_unit_destroyed_on_the_frame_it_was_created_is_counted_when_its_death_is_written_first() {
    let over = game_over(&[(0, 1, 1)]);
    let log = lines(&[
        START,
        r#"{"kind":"unit_destroyed","frame":60,"unit":10,"def":1,"team":0,"x":0,"y":0,"z":0,"weapon":-21}"#,
        r#"{"kind":"unit_created","frame":60,"unit":10,"def":1,"team":0,"x":0,"y":0,"z":0,"builder":2}"#,
        &over,
    ]);
    let stats = stats(&log, &[]).unwrap();

    assert_eq!(
        rows(&stats),
        vec![(60, 0, 0, why::STARTED, 0, 1), (60, 0, 0, why::LOST, 0, -1)]
    );
}

#[test]
fn a_start_unit_the_game_swapped_for_another_is_replaced_and_not_lost() {
    let over = game_over(&[(0, 2, 1)]);
    let log = lines(&[
        START,
        r#"{"kind":"unit_created","frame":0,"unit":1,"def":1,"team":0,"x":0,"y":0,"z":0,"startUnit":true}"#,
        r#"{"kind":"unit_finished","frame":0,"unit":1,"def":1,"team":0,"x":0,"y":0,"z":0,"startUnit":true}"#,
        r#"{"kind":"unit_destroyed","frame":60,"unit":1,"def":1,"team":0,"x":0,"y":0,"z":0}"#,
        r#"{"kind":"unit_created","frame":60,"unit":3,"def":1,"team":0,"x":0,"y":0,"z":0}"#,
        r#"{"kind":"unit_finished","frame":60,"unit":3,"def":1,"team":0,"x":0,"y":0,"z":0}"#,
        r#"{"kind":"start_unit_replaced","frame":60,"unit":1,"by":3,"team":0,"x":0,"z":0}"#,
        &over,
    ]);
    let stats = stats(&log, &[]).unwrap();

    let whys: Vec<u8> = rows(&stats).iter().map(|row| row.3).collect();
    assert_eq!(
        whys,
        vec![
            why::STARTED,
            why::FINISHED,
            why::REPLACED,
            why::STARTED,
            why::FINISHED
        ]
    );
    assert_eq!(alive_metal(&stats, 0, UnitClass::Offence, 60), 100);
}

/// A unit the engine still held when the game ended is not in its count of
/// units died, and the game over line names it.
#[test]
fn a_unit_still_dying_at_game_over_is_not_counted_as_destroyed() {
    let log = lines(&[
        START,
        BUILT_AND_KILLED[0],
        BUILT_AND_KILLED[1],
        BUILT_AND_KILLED[2],
        r#"{"kind":"game_over","frame":180,"winners":[1],"teams":[{"team":0,"unitsProduced":1,"unitsDied":0}],"dying":[10]}"#,
    ]);
    assert!(stats(&log, &built_and_killed_track()).is_ok());
}

#[test]
fn a_track_from_another_run_is_refused() {
    let over = game_over(&[(0, 1, 1)]);
    let mut log = vec![START];
    log.extend(BUILT_AND_KILLED);
    log.push(&over);
    let result = compute(
        &parse_log(&lines(&log)),
        &defs()[..1],
        9,
        &mut track(&[Recorded {
            id: 4,
            def: 1,
            team: 0,
            frames: (0, 60),
            progress: vec![(0, 0.5)],
            teams: vec![],
        }]),
    );
    assert!(
        matches!(&result, Err(StatsError::TrackUnitDefUnknown(name)) if name == "plant"),
        "{result:?}"
    );
}

#[test]
fn the_file_reads_back_as_it_was_written() {
    let over = game_over(&[(0, 1, 1), (1, 0, 0)]);
    let mut log = vec![START];
    log.extend(BUILT_AND_KILLED);
    log.push(&over);
    let stats = stats(&lines(&log), &built_and_killed_track()).unwrap();
    let file = encode(&stats).unwrap();

    assert_eq!(&file[..2], &[0x1f, 0x8b], "gzip");
    assert_eq!(decode(&file).unwrap(), stats);
    let json: serde_json::Value = serde_json::from_slice(
        &std::io::Read::bytes(flate2::read::GzDecoder::new(&file[..]))
            .collect::<Result<Vec<u8>, _>>()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(json["statsVersion"], 9);
    assert_eq!(json["advantageRules"]["stretch"], 1800);
    assert!(json["advantage"]["metalIncome"].is_array());
    assert!(json["keyMoments"]["swing"].is_array());
    assert_eq!(json["unitTypes"]["mobile"], serde_json::json!([true]));
    assert_eq!(json["kills"]["killerTeam"], serde_json::json!([1]));
    assert_eq!(
        json["teamUnitTypes"]["killedMetal"],
        serde_json::json!([0, 100])
    );
    assert_eq!(json["composition"]["type"], serde_json::json!([0, 0, 0]));
    assert_eq!(json["value"]["classes"][2], "offence");
    assert_eq!(json["matchups"]["killedEnergy"], serde_json::json!([1000]));
    // A log with no damage stretches has no battles, and one with no
    // `unit_type_damage` line has no damage in its matchups. A track that
    // lists no teams says nothing of sides, so there are no awards, and one from
    // before recorder version 11 holds no sight, so there is no scouting.
    assert_eq!(
        json["missing"],
        serde_json::json!(["battles", "matchups.damage", "awards", "scouting"])
    );
}

/// The kills list as one row for each death: frame, unit, type, team, killer,
/// killer type, killer team, metal and energy.
type KillRow = (
    i32,
    i32,
    u32,
    i32,
    Option<i32>,
    Option<u32>,
    Option<i32>,
    i64,
    i64,
);

fn kills(stats: &MatchStats) -> Vec<KillRow> {
    let k = stats.kills.as_ref().unwrap();
    (0..k.frame.len())
        .map(|i| {
            (
                k.frame[i],
                k.unit[i],
                k.unit_type[i],
                k.team[i],
                k.killer[i],
                k.killer_type[i],
                k.killer_team[i],
                k.metal[i],
                k.energy[i],
            )
        })
        .collect()
}

/// What each team did with each unit type, as one row for each: team, type,
/// built, lost, kills, metal and energy killed, damage dealt and taken.
type TeamUnitTypeRow = (i32, u32, u32, u32, u32, i64, i64, i64, i64);

fn team_unit_types(stats: &MatchStats) -> Vec<TeamUnitTypeRow> {
    let t = stats.team_unit_types.as_ref().unwrap();
    (0..t.team.len())
        .map(|i| {
            (
                t.team[i],
                t.unit_type[i],
                t.built[i],
                t.lost[i],
                t.kills[i],
                t.killed_metal[i],
                t.killed_energy[i],
                t.damage_dealt[i],
                t.damage_taken[i],
            )
        })
        .collect()
}

#[test]
fn a_finished_unit_killed_by_another_team_is_a_kill_worth_its_whole_cost() {
    let over = game_over(&[(0, 1, 1), (1, 1, 0)]);
    let log = lines(&[
        START,
        r#"{"kind":"unit_created","frame":0,"unit":20,"def":1,"team":1,"x":0,"y":0,"z":0,"startUnit":true}"#,
        r#"{"kind":"unit_finished","frame":0,"unit":20,"def":1,"team":1,"x":0,"y":0,"z":0,"startUnit":true}"#,
        BUILT_AND_KILLED[0],
        BUILT_AND_KILLED[1],
        BUILT_AND_KILLED[2],
        r#"{"kind":"unit_damage","frame":150,"unit":10,"def":1,"team":0,"dealt":12.4,"taken":250}"#,
        r#"{"kind":"unit_damage","frame":180,"unit":20,"def":1,"team":1,"dealt":250,"taken":12.4}"#,
        &over,
    ]);
    let stats = stats(&log, &built_and_killed_track()).unwrap();

    assert_eq!(
        kills(&stats),
        vec![(150, 10, 0, 0, Some(20), Some(0), Some(1), 100, 1000)]
    );
    assert_eq!(
        team_unit_types(&stats),
        vec![
            (0, 0, 1, 1, 0, 0, 0, 12, 250),
            (1, 0, 1, 0, 1, 100, 1000, 250, 12),
        ]
    );
}

#[test]
fn a_death_with_no_attacker_is_lost_and_is_nobody_s_kill() {
    let over = game_over(&[(0, 1, 1)]);
    let log = lines(&[
        START,
        BUILT_AND_KILLED[0],
        BUILT_AND_KILLED[1],
        r#"{"kind":"unit_destroyed","frame":150,"unit":10,"def":1,"team":0,"x":0,"y":0,"z":0}"#,
        &over,
    ]);
    let stats = stats(&log, &built_and_killed_track()).unwrap();

    assert_eq!(
        kills(&stats),
        vec![(150, 10, 0, 0, None, None, None, 100, 1000)]
    );
    assert_eq!(team_unit_types(&stats), vec![(0, 0, 1, 1, 0, 0, 0, 0, 0)]);
}

#[test]
fn a_unit_killed_half_built_is_worth_half_its_cost() {
    let over = game_over(&[(0, 1, 1), (1, 0, 0)]);
    // Killed on frame 100, the first frame of the track's second window, and
    // last in the track on frame 99, in the first.
    let log = lines(&[
        START,
        r#"{"kind":"unit_created","frame":30,"unit":10,"def":1,"team":0,"x":0,"y":0,"z":0,"builder":2}"#,
        r#"{"kind":"unit_destroyed","frame":100,"unit":10,"def":1,"team":0,"x":0,"y":0,"z":0,"attacker":20,"attackerDef":2,"attackerTeam":1,"weapon":1}"#,
        &over,
    ]);
    let track = [Recorded {
        id: 10,
        def: 0,
        team: 0,
        frames: (30, 99),
        progress: vec![(30, 0.0), (99, 0.5)],
        teams: vec![],
    }];
    let stats = stats(&log, &track).unwrap();

    assert_eq!(
        kills(&stats),
        vec![(100, 10, 0, 0, Some(20), Some(1), Some(1), 50, 500)]
    );
    assert_eq!(
        stats.unit_types.as_ref().unwrap().name,
        vec!["tank", "plant"]
    );
    assert_eq!(
        team_unit_types(&stats),
        vec![(0, 0, 0, 1, 0, 0, 0, 0, 0), (1, 1, 0, 0, 1, 50, 500, 0, 0)]
    );
}

/// The engine hands a dead unit's id to a later unit, and the track's unit
/// with that id that lasted to the death is the one that died.
#[test]
fn a_half_built_unit_is_valued_from_its_own_track_unit_when_its_id_was_used_before() {
    let over = game_over(&[(0, 2, 2)]);
    let log = lines(&[
        START,
        r#"{"kind":"unit_created","frame":0,"unit":10,"def":1,"team":0,"x":0,"y":0,"z":0}"#,
        r#"{"kind":"unit_destroyed","frame":20,"unit":10,"def":1,"team":0,"x":0,"y":0,"z":0}"#,
        r#"{"kind":"unit_created","frame":40,"unit":10,"def":1,"team":0,"x":0,"y":0,"z":0}"#,
        r#"{"kind":"unit_destroyed","frame":80,"unit":10,"def":1,"team":0,"x":0,"y":0,"z":0}"#,
        &over,
    ]);
    let track = [
        Recorded {
            id: 10,
            def: 0,
            team: 0,
            frames: (0, 20),
            progress: vec![(0, 0.0), (20, 0.9)],
            teams: vec![],
        },
        Recorded {
            id: 10,
            def: 0,
            team: 0,
            frames: (40, 80),
            progress: vec![(40, 0.0), (80, 0.2)],
            teams: vec![],
        },
    ];
    let stats = stats(&log, &track).unwrap();

    let metal: Vec<i64> = kills(&stats).iter().map(|k| k.7).collect();
    assert_eq!(metal, vec![90, 20]);
}

#[test]
fn a_start_unit_the_game_swapped_for_another_is_not_in_the_kills() {
    // The engine counts each replaced start unit as died.
    let over = game_over(&[(0, 3, 3), (1, 1, 0)]);
    let log = lines(&[
        START,
        r#"{"kind":"unit_created","frame":0,"unit":1,"def":1,"team":0,"x":0,"y":0,"z":0,"startUnit":true}"#,
        r#"{"kind":"unit_finished","frame":0,"unit":1,"def":1,"team":0,"x":0,"y":0,"z":0,"startUnit":true}"#,
        r#"{"kind":"unit_created","frame":0,"unit":20,"def":1,"team":1,"x":0,"y":0,"z":0,"startUnit":true}"#,
        r#"{"kind":"unit_finished","frame":0,"unit":20,"def":1,"team":1,"x":0,"y":0,"z":0,"startUnit":true}"#,
        // Replaced, with the replacement line after the death.
        r#"{"kind":"unit_destroyed","frame":60,"unit":1,"def":1,"team":0,"x":0,"y":0,"z":0}"#,
        r#"{"kind":"unit_created","frame":60,"unit":3,"def":1,"team":0,"x":0,"y":0,"z":0}"#,
        r#"{"kind":"unit_finished","frame":60,"unit":3,"def":1,"team":0,"x":0,"y":0,"z":0}"#,
        r#"{"kind":"start_unit_replaced","frame":60,"unit":1,"by":3,"team":0,"x":0,"z":0}"#,
        // Replaced again, with the replacement line first.
        r#"{"kind":"start_unit_replaced","frame":90,"unit":3,"by":4,"team":0,"x":0,"z":0}"#,
        r#"{"kind":"unit_destroyed","frame":90,"unit":3,"def":1,"team":0,"x":0,"y":0,"z":0}"#,
        r#"{"kind":"unit_created","frame":90,"unit":4,"def":1,"team":0,"x":0,"y":0,"z":0}"#,
        r#"{"kind":"unit_finished","frame":90,"unit":4,"def":1,"team":0,"x":0,"y":0,"z":0}"#,
        r#"{"kind":"unit_destroyed","frame":150,"unit":4,"def":1,"team":0,"x":0,"y":0,"z":0,"attacker":20,"attackerDef":1,"attackerTeam":1,"weapon":1}"#,
        &over,
    ]);
    let stats = stats(&log, &[]).unwrap();

    assert_eq!(
        kills(&stats),
        vec![(150, 4, 0, 0, Some(20), Some(0), Some(1), 100, 1000)]
    );
    assert_eq!(
        team_unit_types(&stats),
        vec![
            (0, 0, 3, 1, 0, 0, 0, 0, 0),
            (1, 0, 1, 0, 1, 100, 1000, 0, 0),
        ]
    );
}

#[test]
fn a_unit_killed_on_the_frame_it_was_created_keeps_its_killer_when_its_death_is_written_first() {
    let over = game_over(&[(0, 1, 1)]);
    let log = lines(&[
        START,
        r#"{"kind":"unit_destroyed","frame":60,"unit":10,"def":1,"team":0,"x":0,"y":0,"z":0,"attacker":20,"attackerDef":1,"attackerTeam":1,"weapon":1}"#,
        r#"{"kind":"unit_created","frame":60,"unit":10,"def":1,"team":0,"x":0,"y":0,"z":0,"builder":2}"#,
        &over,
    ]);
    let stats = stats(&log, &[]).unwrap();

    assert_eq!(
        kills(&stats),
        vec![(60, 10, 0, 0, Some(20), Some(0), Some(1), 0, 0)]
    );
}

/// A unit that killed one of its own team's units gets no kill for it.
#[test]
fn a_kill_of_a_unit_on_the_killer_s_own_team_is_lost_but_no_kill() {
    let over = game_over(&[(0, 1, 1)]);
    let log = lines(&[
        START,
        BUILT_AND_KILLED[0],
        BUILT_AND_KILLED[1],
        r#"{"kind":"unit_destroyed","frame":150,"unit":10,"def":1,"team":0,"x":0,"y":0,"z":0,"attacker":11,"attackerDef":1,"attackerTeam":0,"weapon":1}"#,
        &over,
    ]);
    let stats = stats(&log, &built_and_killed_track()).unwrap();

    assert_eq!(kills(&stats).len(), 1);
    assert_eq!(team_unit_types(&stats), vec![(0, 0, 1, 1, 0, 0, 0, 0, 0)]);
}

/// Two unit types on each side, made and finished at the start. Team 1's tank,
/// unit 20, kills team 0's tank and one of its own team's tanks. Team 0's
/// plant, unit 11, kills team 1's plant.
const MATCHUP_UNITS: [&str; 12] = [
    r#"{"kind":"unit_created","frame":0,"unit":10,"def":1,"team":0,"x":0,"y":0,"z":0}"#,
    r#"{"kind":"unit_finished","frame":0,"unit":10,"def":1,"team":0,"x":0,"y":0,"z":0}"#,
    r#"{"kind":"unit_created","frame":0,"unit":11,"def":2,"team":0,"x":0,"y":0,"z":0}"#,
    r#"{"kind":"unit_finished","frame":0,"unit":11,"def":2,"team":0,"x":0,"y":0,"z":0}"#,
    r#"{"kind":"unit_created","frame":0,"unit":20,"def":1,"team":1,"x":0,"y":0,"z":0}"#,
    r#"{"kind":"unit_finished","frame":0,"unit":20,"def":1,"team":1,"x":0,"y":0,"z":0}"#,
    r#"{"kind":"unit_created","frame":0,"unit":21,"def":2,"team":1,"x":0,"y":0,"z":0}"#,
    r#"{"kind":"unit_finished","frame":0,"unit":21,"def":2,"team":1,"x":0,"y":0,"z":0}"#,
    r#"{"kind":"unit_created","frame":0,"unit":22,"def":1,"team":1,"x":0,"y":0,"z":0}"#,
    r#"{"kind":"unit_finished","frame":0,"unit":22,"def":1,"team":1,"x":0,"y":0,"z":0}"#,
    r#"{"kind":"unit_destroyed","frame":150,"unit":10,"def":1,"team":0,"x":0,"y":0,"z":0,"attacker":20,"attackerDef":1,"attackerTeam":1,"weapon":1}"#,
    r#"{"kind":"unit_destroyed","frame":160,"unit":21,"def":2,"team":1,"x":0,"y":0,"z":0,"attacker":11,"attackerDef":2,"attackerTeam":0,"weapon":1}"#,
];

/// Team 1's tank killing its own team's tank, which is lost and no kill.
const OWN_TEAM_KILL: &str = r#"{"kind":"unit_destroyed","frame":170,"unit":22,"def":1,"team":1,"x":0,"y":0,"z":0,"attacker":20,"attackerDef":1,"attackerTeam":1,"weapon":1}"#;

/// The logger's line for [`MATCHUP_UNITS`]: team 0's tank hit team 1's plant
/// without killing it, and team 1's tank hit team 0's plant. It gives team 1's
/// tank 2 kills of team 0's tanks, where the kills list has 1.
const MATCHUP_LINE: &str = r#"{"kind":"unit_type_damage","frame":180,"pairs":[0,1,1,2,40.5,0,0,2,1,2,300,1,1,1,0,1,250,2,1,1,0,2,12.3,0]}"#;

/// The matchups as one row for each pair: team, type, target team, target
/// type, damage, kills, metal and energy killed.
type MatchupRow = (i32, u32, i32, u32, Option<i64>, u32, i64, i64);

fn matchups(stats: &MatchStats) -> Vec<MatchupRow> {
    let m = stats.matchups.as_ref().unwrap();
    (0..m.team.len())
        .map(|i| {
            (
                m.team[i],
                m.unit_type[i],
                m.target_team[i],
                m.target_type[i],
                m.damage.as_ref().map(|d| d[i]),
                m.kills[i],
                m.killed_metal[i],
                m.killed_energy[i],
            )
        })
        .collect()
}

fn matchup_stats(with_line: bool) -> MatchStats {
    let over = game_over(&[(0, 2, 1), (1, 3, 2)]);
    let mut log = vec![START];
    log.extend(MATCHUP_UNITS);
    log.push(OWN_TEAM_KILL);
    if with_line {
        log.push(MATCHUP_LINE);
    }
    log.push(&over);
    compute(&parse_log(&lines(&log)), &defs(), 10, &mut track(&[])).unwrap()
}

/// Type 0 is the tank and type 1 the plant. The kills come from the kills
/// list, so the line's second kill of a tank is not counted, and the damage
/// from the line.
#[test]
fn each_unit_type_s_damage_kills_and_value_killed_against_each_other_team_s_types() {
    let stats = matchup_stats(true);
    assert_eq!(
        stats.unit_types.as_ref().unwrap().name,
        vec!["tank", "plant"]
    );
    assert_eq!(
        matchups(&stats),
        vec![
            (0, 0, 1, 1, Some(41), 0, 0, 0),
            (0, 1, 1, 1, Some(300), 1, 300, 0),
            (1, 0, 0, 0, Some(250), 1, 100, 1000),
            (1, 0, 0, 1, Some(12), 0, 0, 0),
        ]
    );
    assert!(!stats.missing.iter().any(|m| m.starts_with("matchups")));

    // A team and type's kills and value killed add up to its row in the team
    // unit types.
    let m = stats.matchups.as_ref().unwrap();
    for (team, unit_type, _, _, kills, metal, energy, _, _) in team_unit_types(&stats) {
        let rows = (0..m.team.len()).filter(|&i| m.team[i] == team && m.unit_type[i] == unit_type);
        let added = rows.fold((0, 0, 0), |(k, km, ke), i| {
            (
                k + m.kills[i],
                km + m.killed_metal[i],
                ke + m.killed_energy[i],
            )
        });
        assert_eq!(
            added,
            (kills, metal, energy),
            "team {team} type {unit_type}"
        );
    }
}

/// A log from before logger version 10 has no `unit_type_damage` line, so the
/// part has the kills list's kills and no damage.
#[test]
fn a_logger_9_log_gives_matchups_with_kills_and_no_damage() {
    let stats = matchup_stats(false);
    assert_eq!(
        matchups(&stats),
        vec![
            (0, 1, 1, 1, None, 1, 300, 0),
            (1, 0, 0, 0, None, 1, 100, 1000),
        ]
    );
    assert!(stats.missing.iter().any(|m| m == "matchups.damage"));
    let json = serde_json::to_value(&stats).unwrap();
    assert!(json["matchups"].get("damage").is_none());
    assert_eq!(json["matchups"]["targetType"], serde_json::json!([1, 0]));
}
