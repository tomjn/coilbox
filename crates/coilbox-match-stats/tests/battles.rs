//! The battles of small logs and tracks written by hand: fights apart in place
//! or in time, a lull, a lone kill, the units each team had there and the
//! wrecks left behind.

use std::io::Cursor;

use coilbox_match_stats::{compute, MatchStats, BATTLE_RULES};
use coilbox_replay::analysis::log::parse_log;
use coilbox_replay::unit_def::UnitDef;
use coilbox_track::{
    Feature, Quantiser, Settings, StatusKey, Track, TrackReader, TransformKey, Unit,
};

const LAST: u32 = 3000;

fn defs() -> Vec<UnitDef> {
    vec![UnitDef {
        name: "tank".into(),
        metal_cost: Some(100.0),
        energy_cost: Some(1000.0),
        mobile: true,
        armed: true,
        ..Default::default()
    }]
}

/// A 4096 elmo map on a grid of 256 cells, so a cell is 16 elmos.
const HEADER: &str = r#"{"kind":"header","format":1,"mapSizeX":4096,"mapSizeZ":4096,"gaiaTeam":2,"damageFrames":450,"gridWidth":256,"gridHeight":256}"#;

fn cell(x: u32, z: u32) -> u32 {
    (z / 16) * 256 + x / 16
}

/// A log of `kills`, each `(frame, unit, team, x, z)` killed by the other
/// team, and `damage`, each `(frame, x, z, amount)` dealt by team 1 to team 0.
fn log(kills: &[(i32, i32, i32, u32, u32)], damage: &[(i32, u32, u32, f64)]) -> String {
    let mut lines = vec![
        HEADER.to_string(),
        r#"{"kind":"game_start","frame":0}"#.to_string(),
    ];
    let mut produced = [0, 0];
    for &(_, unit, team, x, z) in kills {
        lines.push(format!(
            r#"{{"kind":"unit_created","frame":0,"unit":{unit},"def":1,"team":{team},"x":{x},"y":0,"z":{z}}}"#
        ));
        lines.push(format!(
            r#"{{"kind":"unit_finished","frame":0,"unit":{unit},"def":1,"team":{team},"x":{x},"y":0,"z":{z}}}"#
        ));
        produced[team as usize] += 1;
    }
    for &(frame, x, z, amount) in damage {
        lines.push(format!(
            r#"{{"kind":"damage","frame":{frame},"team":1,"target":0,"at":[{},{amount}]}}"#,
            cell(x, z)
        ));
    }
    for &(frame, unit, team, x, z) in kills {
        let attacker_team = 1 - team;
        lines.push(format!(
            r#"{{"kind":"unit_destroyed","frame":{frame},"unit":{unit},"def":1,"team":{team},"x":{x},"y":0,"z":{z},"attacker":999,"attackerDef":1,"attackerTeam":{attacker_team}}}"#
        ));
    }
    lines.push(format!(
        r#"{{"kind":"game_over","frame":{LAST},"winners":[1],"teams":[{{"team":0,"unitsProduced":{},"unitsDied":{}}},{{"team":1,"unitsProduced":{},"unitsDied":{}}}]}}"#,
        produced[0], produced[0], produced[1], produced[1]
    ));
    lines.iter().map(|line| format!("{line}\n")).collect()
}

/// One unit in the track: its engine id, team, frames, and where it was at
/// each key, in elmos.
struct Placed {
    id: u16,
    team: u8,
    frames: (u32, u32),
    at: Vec<(u32, f64, f64)>,
}

/// A wreck: where it lay, the frames it was there and its metal.
struct Wreck {
    at: (f64, f64),
    frames: (u32, u32),
    metal: u32,
}

fn track(
    recorder_version: u16,
    units: &[Placed],
    wrecks: &[Wreck],
) -> TrackReader<Cursor<Vec<u8>>> {
    let mut track = Track::new(Settings {
        recorder_version,
        first_frame: 0,
        last_frame: LAST,
        window_length: 1000,
        ..Settings::default()
    });
    track.info.unit_defs = vec!["tank".into()];
    track.info.unit_footprints = vec![[16, 16]];
    track.info.feature_defs = vec!["wreck".into()];
    let q: Quantiser = track.quantiser().unwrap();
    let rotation = q.rotation([0.0, 0.0, 0.0, 1.0]);
    let pos = |x: f64, z: f64| [q.position(x).unwrap(), 0, q.position(z).unwrap()];
    for (serial, unit) in units.iter().enumerate() {
        track.units.push(Unit {
            engine_id: unit.id,
            serial: serial as u32,
            unit_def: 0,
            team: unit.team,
            first_frame: unit.frames.0,
            last_frame: unit.frames.1,
            transform: unit
                .at
                .iter()
                .map(|&(frame, x, z)| TransformKey {
                    frame,
                    position: pos(x, z),
                    rotation,
                })
                .collect(),
            status: vec![StatusKey {
                frame: unit.frames.0,
                health: 65535,
                build_progress: 65535,
                flags: 0,
                shield: 0,
                stockpile: 0,
                params: Vec::new(),
                sight: Vec::new(),
            }],
            targets: vec![],
            poses: vec![],
            queue: vec![],
            teams: vec![],
        });
    }
    for (i, wreck) in wrecks.iter().enumerate() {
        track.features.push(Feature {
            engine_id: i as u16,
            feature_def: 0,
            team: 0,
            flags: 0,
            first_frame: wreck.frames.0,
            last_frame: wreck.frames.1,
            position: pos(wreck.at.0, wreck.at.1),
            rotation,
            metal: (recorder_version >= 8).then_some(wreck.metal),
        });
    }
    TrackReader::open(Cursor::new(track.to_bytes().unwrap())).unwrap()
}

fn stats_of(log: &str, track: &mut TrackReader<Cursor<Vec<u8>>>) -> MatchStats {
    compute(&parse_log(log), &defs(), 10, track).unwrap()
}

/// The battles of a log with an empty track: start, end and units lost.
fn battles(log: &str) -> Vec<(i32, i32, u32)> {
    let stats = stats_of(log, &mut track(8, &[], &[]));
    let b = stats.battles.as_ref().unwrap();
    (0..b.start.len())
        .map(|i| {
            let lost = (0..b.teams.battle.len())
                .filter(|&j| b.teams.battle[j] as usize == i)
                .map(|j| b.teams.lost[j])
                .sum();
            (b.start[i], b.end[i], lost)
        })
        .collect()
}

#[test]
fn two_fights_apart_in_place_at_the_same_time_are_two_battles() {
    let log = log(
        &[
            (500, 1, 0, 500, 500),
            (520, 2, 1, 520, 500),
            (510, 3, 0, 3500, 3500),
            (530, 4, 1, 3520, 3500),
        ],
        &[(450, 500, 500, 3000.0), (450, 3500, 3500, 3000.0)],
    );
    let stats = stats_of(&log, &mut track(8, &[], &[]));
    let b = stats.battles.as_ref().unwrap();

    assert_eq!(b.start, vec![450, 450]);
    assert_eq!(b.end, vec![899, 899]);
    let boxes: Vec<(i32, i32, i32, i32)> = (0..2)
        .map(|i| (b.min_x[i], b.min_z[i], b.max_x[i], b.max_z[i]))
        .collect();
    assert_eq!(boxes, vec![(496, 496, 520, 512), (3488, 3488, 3520, 3504)]);
    assert_eq!(b.teams.team, vec![0, 1, 0, 1]);
    assert_eq!(b.teams.lost, vec![1, 1, 1, 1]);
    assert_eq!(b.teams.lost_metal, vec![100, 100, 100, 100]);
    assert_eq!(b.teams.damage_dealt, vec![0, 3000, 0, 3000]);
    assert_eq!(b.teams.damage_taken, vec![3000, 0, 3000, 0]);
    assert_eq!(b.types.lost, vec![1, 1, 1, 1]);
    assert_eq!(stats.battle_rules.as_ref().unwrap().cell, BATTLE_RULES.cell);
}

#[test]
fn one_fight_with_a_short_lull_is_one_battle() {
    // Fighting in the stretches from 450 and 1350, with the one from 900
    // quiet between them.
    let log = log(
        &[
            (500, 1, 0, 1000, 1000),
            (600, 2, 1, 1010, 1000),
            (1400, 3, 0, 1000, 1010),
            (1500, 4, 1, 1010, 1010),
        ],
        &[],
    );
    assert_eq!(battles(&log), vec![(500, 1500, 4)]);
}

#[test]
fn a_fight_after_a_long_quiet_spell_in_the_same_place_is_another_battle() {
    // The stretches from 900 and 1350 are both quiet.
    let log = log(
        &[
            (500, 1, 0, 1000, 1000),
            (600, 2, 1, 1010, 1000),
            (1850, 3, 0, 1000, 1010),
            (1900, 4, 1, 1010, 1010),
        ],
        &[],
    );
    assert_eq!(battles(&log), vec![(500, 600, 2), (1850, 1900, 2)]);
}

#[test]
fn a_unit_picked_off_far_from_anything_is_no_battle() {
    let log = log(
        &[
            (500, 1, 0, 1000, 1000),
            (600, 2, 1, 1010, 1000),
            (550, 3, 0, 3500, 500),
        ],
        &[],
    );
    assert_eq!(battles(&log), vec![(500, 600, 2)]);
}

#[test]
fn damage_too_light_to_count_does_not_join_two_fights() {
    // Two fights 1200 elmos apart, with light damage in the cells between.
    let light = BATTLE_RULES.min_cell_damage / 2.0;
    let log = log(
        &[
            (500, 1, 0, 1000, 1000),
            (510, 2, 1, 1010, 1000),
            (520, 3, 0, 2200, 1000),
            (530, 4, 1, 2210, 1000),
        ],
        &[(450, 1400, 1000, light), (450, 1800, 1000, light)],
    );
    assert_eq!(battles(&log), vec![(500, 510, 2), (520, 530, 2)]);
}

/// A fight at (1000, 1000): unit 1 of team 0 killed at 500 and unit 2 of
/// team 1 at 600, with team 1 dealing damage there from 450.
fn fight() -> String {
    log(
        &[(500, 1, 0, 1000, 1000), (600, 2, 1, 1000, 1000)],
        &[(450, 1000, 1000, 3000.0)],
    )
}

fn fight_units() -> Vec<Placed> {
    vec![
        Placed {
            id: 1,
            team: 0,
            frames: (0, 500),
            at: vec![(0, 1000.0, 1000.0)],
        },
        Placed {
            id: 2,
            team: 1,
            frames: (0, 600),
            at: vec![(0, 1000.0, 1000.0)],
        },
        // Stays beside the fight the whole time.
        Placed {
            id: 3,
            team: 0,
            frames: (0, LAST),
            at: vec![(0, 1100.0, 1000.0)],
        },
        // Drives through the fight in 20 frames.
        Placed {
            id: 4,
            team: 1,
            frames: (0, LAST),
            at: vec![
                (0, 1000.0, 3000.0),
                (590, 1000.0, 3000.0),
                (600, 1000.0, 1000.0),
                (610, 1000.0, 3000.0),
            ],
        },
        // Stays far away.
        Placed {
            id: 5,
            team: 1,
            frames: (0, LAST),
            at: vec![(0, 3000.0, 3000.0)],
        },
    ]
}

#[test]
fn a_battle_counts_the_units_each_team_had_there_and_the_wrecks_left() {
    let wrecks = [
        // Made in the fight and still there at its end.
        Wreck {
            at: (1000.0, 1000.0),
            frames: (500, LAST),
            metal: 60,
        },
        // Made in the fight and reclaimed before its end.
        Wreck {
            at: (1000.0, 1000.0),
            frames: (600, 700),
            metal: 70,
        },
        // Made far away.
        Wreck {
            at: (3000.0, 3000.0),
            frames: (500, LAST),
            metal: 80,
        },
        // There before the fight.
        Wreck {
            at: (1000.0, 1000.0),
            frames: (0, LAST),
            metal: 90,
        },
    ];
    let stats = stats_of(&fight(), &mut track(8, &fight_units(), &wrecks));
    let b = stats.battles.as_ref().unwrap();

    assert_eq!((b.start.clone(), b.end.clone()), (vec![450], vec![899]));
    assert_eq!(b.wreck_metal, vec![Some(60)]);
    assert_eq!(b.teams.team, vec![0, 1]);
    assert_eq!(b.teams.lost, vec![1, 1]);
    // Team 0 had the unit it lost and the one beside the fight. Team 1 had
    // only the unit it lost: one driving through is not counted.
    assert_eq!(b.teams.present, vec![2, 1]);
    assert_eq!(b.teams.present_metal, vec![200, 100]);
    assert_eq!(b.teams.present_energy, vec![2000, 1000]);
    assert_eq!(b.types.present, vec![2, 1]);
    assert_eq!(stats.missing, vec!["matchups.damage", "awards", "scouting"]);
}

#[test]
fn a_track_with_no_feature_metal_names_the_wreck_value_missing() {
    let stats = stats_of(&fight(), &mut track(7, &fight_units(), &[]));
    let b = stats.battles.as_ref().unwrap();

    assert_eq!(b.wreck_metal, vec![None]);
    assert_eq!(
        stats.missing,
        vec![
            "battles.wreckMetal",
            "matchups.damage",
            "awards",
            "scouting"
        ]
    );
}

#[test]
fn a_log_with_no_damage_stretches_has_no_battles() {
    let log = fight().replacen(HEADER, r#"{"kind":"header","format":1}"#, 1);
    let stats = stats_of(&log, &mut track(8, &fight_units(), &[]));

    assert_eq!((stats.battles, stats.battle_rules), (None, None));
    assert_eq!(
        stats.missing,
        vec!["battles", "matchups.damage", "awards", "scouting"]
    );
}
