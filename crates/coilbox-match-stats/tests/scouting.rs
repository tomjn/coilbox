//! Scouting on a small match written by hand: team 0's start unit against
//! team 1's start unit, a factory and a tank, with the sight each side had.

use std::io::Cursor;

use coilbox_match_stats::{compute, MatchStats, Scouting, ScoutingTeams, ScoutingTypes};
use coilbox_replay::analysis::log::parse_log;
use coilbox_replay::unit_def::UnitDef;
use coilbox_track::{
    sight_flag, Settings, Sight, StatusKey, Team, Track, TrackReader, TransformKey, Unit,
};

const LAST: u32 = 3000;
const BOTH: u8 = sight_flag::LOS | sight_flag::RADAR;

/// Definition 1 is a start unit, 2 a factory, which cannot move, and 3 a tank.
fn defs() -> Vec<UnitDef> {
    let def = |name: &str, mobile: bool| UnitDef {
        name: name.into(),
        metal_cost: Some(100.0),
        mobile,
        ..Default::default()
    };
    vec![def("com", true), def("lab", false), def("tank", true)]
}

/// Unit 1 is team 0's start unit, unit 2 team 1's, and team 1 makes the
/// factory, unit 3, on frame 100 and the tank, unit 4, on frame 500. Team 2
/// is Gaia.
fn log() -> String {
    let mut lines = vec![
        r#"{"kind":"header","format":1,"gaiaTeam":2}"#.to_string(),
        r#"{"kind":"game_start","frame":0}"#.to_string(),
    ];
    for (frame, unit, def, team, start) in [
        (0, 1, 1, 0, true),
        (0, 2, 1, 1, true),
        (100, 3, 2, 1, false),
        (500, 4, 3, 1, false),
    ] {
        let start = if start { r#","startUnit":true"# } else { "" };
        for kind in ["unit_created", "unit_finished"] {
            lines.push(format!(
                r#"{{"kind":"{kind}","frame":{frame},"unit":{unit},"def":{def},"team":{team},"x":0,"y":0,"z":0{start}}}"#
            ));
        }
    }
    lines.push(format!(
        r#"{{"kind":"game_over","frame":{LAST},"winners":[0],"teams":[{{"team":0,"unitsProduced":1,"unitsDied":0}},{{"team":1,"unitsProduced":3,"unitsDied":0}}]}}"#
    ));
    lines.iter().map(|line| format!("{line}\n")).collect()
}

/// One unit: its id, definition, team, first frame, and its status keys as
/// the frame and each ally team's sight bits.
type Placed = (u16, u16, u8, u32, Vec<(u32, Vec<(u8, u8)>)>);

fn units(sight: bool) -> Vec<Placed> {
    let keys = |own: u8, first: u32, later: Vec<(u32, Vec<(u8, u8)>)>| {
        let mut keys = vec![(first, vec![(own, BOTH)])];
        keys.extend(later);
        if !sight {
            for key in &mut keys {
                key.1.clear();
            }
        }
        keys
    };
    vec![
        // Side 1 has team 0's start unit on radar at 1200 and sees it at 1500.
        (
            1,
            0,
            0,
            0,
            keys(
                0,
                0,
                vec![
                    (1200, vec![(0, BOTH), (1, sight_flag::RADAR)]),
                    (1500, vec![(0, BOTH), (1, BOTH)]),
                ],
            ),
        ),
        // Side 0 never sees team 1's start unit.
        (2, 0, 1, 0, keys(1, 0, vec![])),
        // Side 0 has the factory on radar at 1800 and sees it at 2100, in
        // another window.
        (
            3,
            1,
            1,
            100,
            keys(
                1,
                100,
                vec![
                    (1800, vec![(0, sight_flag::RADAR), (1, BOTH)]),
                    (2100, vec![(0, BOTH), (1, BOTH)]),
                ],
            ),
        ),
        // Nor the tank.
        (4, 2, 1, 500, keys(1, 500, vec![])),
    ]
}

fn track(recorder_version: u16) -> TrackReader<Cursor<Vec<u8>>> {
    let mut track = Track::new(Settings {
        recorder_version,
        first_frame: 0,
        last_frame: LAST,
        window_length: 1000,
        ..Settings::default()
    });
    track.info.unit_defs = vec!["com".into(), "lab".into(), "tank".into()];
    track.info.unit_footprints = vec![[16, 16]; 3];
    track.info.teams = (0..3)
        .map(|id| Team {
            id,
            ally_team: id,
            ..Team::default()
        })
        .collect();
    let q = track.quantiser().unwrap();
    let rotation = q.rotation([0.0, 0.0, 0.0, 1.0]);
    for (serial, (id, def, team, first, keys)) in
        units(recorder_version >= 11).into_iter().enumerate()
    {
        track.units.push(Unit {
            engine_id: id,
            serial: serial as u32,
            unit_def: def,
            team,
            first_frame: first,
            last_frame: LAST,
            transform: vec![TransformKey {
                frame: first,
                position: [0, 0, 0],
                rotation,
            }],
            status: keys
                .into_iter()
                .map(|(frame, sight)| StatusKey {
                    frame,
                    health: 65535,
                    build_progress: 65535,
                    flags: 0,
                    shield: 0,
                    stockpile: 0,
                    params: Vec::new(),
                    sight: sight
                        .into_iter()
                        .map(|(ally_team, flags)| Sight { ally_team, flags })
                        .collect(),
                })
                .collect(),
            targets: vec![],
            poses: vec![],
            queue: vec![],
            teams: vec![],
        });
    }
    TrackReader::open(Cursor::new(track.to_bytes().unwrap())).unwrap()
}

fn stats(recorder_version: u16) -> MatchStats {
    compute(
        &parse_log(&log()),
        &defs(),
        10,
        &mut track(recorder_version),
    )
    .unwrap()
}

#[test]
fn each_side_first_sees_an_enemy_unit_type_on_the_frame_the_track_gives() {
    let stats = stats(11);
    assert_eq!(stats.stats_version, 9);
    assert_eq!(
        stats.unit_types.as_ref().unwrap().name,
        vec!["com", "lab", "tank"]
    );
    assert!(!stats.missing.contains(&"scouting".to_string()));
    assert_eq!(
        stats.scouting,
        Some(Scouting {
            types: ScoutingTypes {
                side: vec![0, 0, 0, 1],
                unit_type: vec![0, 1, 2, 0],
                seen: vec![None, Some(2100), None, Some(1500)],
                radar: vec![None, Some(1800), None, Some(1200)],
            },
            teams: ScoutingTeams {
                side: vec![0, 1],
                team: vec![1, 0],
                start_unit: vec![None, Some(1500)],
                building: vec![Some(2100), None],
            },
        })
    );
}

#[test]
fn a_track_with_no_sight_columns_names_scouting_missing() {
    let stats = stats(10);
    assert_eq!(stats.scouting, None);
    assert!(stats.missing.contains(&"scouting".to_string()));
}
