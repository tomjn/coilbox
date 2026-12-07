//! The advantage and key moments of a small match written by hand: two sides
//! of ten tanks each, a skirmish in which side 0 loses three, and a fight in
//! which side 1 loses half its army.

use std::io::Cursor;

use coilbox_match_stats::{compute, MatchStats, ADVANTAGE_RULES, WHOLE_SHARE};
use coilbox_replay::analysis::log::parse_log;
use coilbox_replay::unit_def::UnitDef;
use coilbox_track::{value_code, Settings, Team, Track, TrackReader, ValueKey, ValueTrack};

const LAST: u32 = 6000;
const SKIRMISH: i32 = 1200;
const FIGHT: i32 = 4500;

/// Definition 1 is a tank, which is offence. Definition 2 makes energy, which
/// is economy.
fn defs() -> Vec<UnitDef> {
    vec![
        UnitDef {
            name: "tank".into(),
            metal_cost: Some(100.0),
            mobile: true,
            armed: true,
            ..Default::default()
        },
        UnitDef {
            name: "solar".into(),
            metal_cost: Some(50.0),
            energy_make: Some(20.0),
            ..Default::default()
        },
    ]
}

/// A 4096 elmo map on a grid of 256 cells, so a cell is 16 elmos. Team 2 is
/// Gaia.
const HEADER: &str = r#"{"kind":"header","format":1,"mapSizeX":4096,"mapSizeZ":4096,"gaiaTeam":2,"damageFrames":450,"gridWidth":256,"gridHeight":256}"#;

fn log() -> String {
    let mut lines = vec![
        HEADER.to_string(),
        r#"{"kind":"game_start","frame":0}"#.to_string(),
    ];
    let mut add = |unit: i32, def: i32, team: i32| {
        for kind in ["unit_created", "unit_finished"] {
            lines.push(format!(
                r#"{{"kind":"{kind}","frame":0,"unit":{unit},"def":{def},"team":{team},"x":1000,"y":0,"z":1000}}"#
            ));
        }
    };
    for unit in 1..=10 {
        add(unit, 1, 0);
        add(unit + 10, 1, 1);
    }
    add(21, 2, 0);
    add(22, 2, 0);
    add(23, 2, 1);
    // Damage in the cell at (1000, 1000) during the fight.
    let cell = (1000 / 16) * 256 + 1000 / 16;
    for frame in [FIGHT - 300, FIGHT] {
        lines.push(format!(
            r#"{{"kind":"damage","frame":{frame},"team":0,"target":1,"at":[{cell},5000]}}"#
        ));
    }
    let mut kill = |frame: i32, unit: i32, team: i32| {
        lines.push(format!(
            r#"{{"kind":"unit_destroyed","frame":{frame},"unit":{unit},"def":1,"team":{team},"x":1000,"y":0,"z":1000,"attacker":99,"attackerDef":1,"attackerTeam":{}}}"#,
            1 - team
        ));
    };
    for unit in 1..=3 {
        kill(SKIRMISH, unit, 0);
    }
    for unit in 11..=15 {
        kill(FIGHT, unit, 1);
    }
    lines.push(format!(
        r#"{{"kind":"game_over","frame":{LAST},"winners":[0],"teams":[{{"team":0,"unitsProduced":12,"unitsDied":3}},{{"team":1,"unitsProduced":11,"unitsDied":5}}]}}"#
    ));
    lines.iter().map(|line| format!("{line}\n")).collect()
}

/// A track whose teams are 0 and 1 on ally teams 0 and 1, and Gaia. From
/// recorder version 4, team 0's metal income is 3 and team 1's is 1, and
/// neither has any energy income.
fn track(recorder_version: u16) -> TrackReader<Cursor<Vec<u8>>> {
    let mut track = Track::new(Settings {
        recorder_version,
        first_frame: 0,
        last_frame: LAST,
        window_length: 1000,
        ..Settings::default()
    });
    track.info.unit_defs = vec!["tank".into(), "solar".into()];
    track.info.unit_footprints = vec![[16, 16], [32, 32]];
    track.info.teams = (0..3)
        .map(|id| Team {
            id,
            ally_team: id,
            ..Team::default()
        })
        .collect();
    if recorder_version >= 4 {
        for (team, income) in [(0, 3.0), (1, 1.0)] {
            track.values.push(ValueTrack {
                team,
                code: value_code::INCOME,
                keys: vec![ValueKey::new(0, income)],
            });
        }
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

/// Each side's share at the sample on `frame`.
fn at(series: &[Vec<i64>], frame: i32) -> Vec<i64> {
    let i = (frame as u32 / ADVANTAGE_RULES.step) as usize;
    series.iter().map(|side| side[i]).collect()
}

#[test]
fn a_side_that_loses_half_its_army_in_one_fight_is_the_first_key_moment() {
    let stats = stats(5);
    assert_eq!(stats.advantage_rules, Some(ADVANTAGE_RULES));
    let m = stats.key_moments.as_ref().unwrap();
    let battles = stats.battles.as_ref().unwrap();
    assert_eq!(battles.start.len(), 2);
    assert!(battles.start[1] <= FIGHT && battles.end[1] >= FIGHT);

    // Side 0 goes from 700 against 1000 to 700 against 500.
    assert_eq!(m.frame[0], FIGHT);
    assert_eq!(m.side[0], 0);
    assert_eq!(m.swing[0], 5833 - 4118);
    assert_eq!(m.end[0] - m.start[0], ADVANTAGE_RULES.stretch as i32);
    assert!(m.start[0] < FIGHT && m.end[0] >= FIGHT);
    assert_eq!(m.battle[0], Some(1));

    // The skirmish is the second, and a battle of its own.
    assert_eq!(m.frame[1], SKIRMISH);
    assert_eq!(m.side[1], 1);
    assert_eq!(m.swing[1], 5882 - 5000);
    assert_eq!(m.battle[1], Some(0));
    assert_eq!(m.frame.len(), 2);
}

#[test]
fn each_side_s_shares_add_up_to_a_whole_at_every_sample() {
    let stats = stats(5);
    let a = stats.advantage.as_ref().unwrap();
    assert_eq!(a.sides, vec![0, 1]);
    assert_eq!(a.teams, vec![vec![0], vec![1]]);
    let samples = (LAST / ADVANTAGE_RULES.step + 1) as usize;
    for series in [
        &a.army,
        &a.economy,
        a.metal_income.as_ref().unwrap(),
        a.energy_income.as_ref().unwrap(),
    ] {
        assert_eq!(series.len(), 2);
        for i in 0..samples {
            assert_eq!(series[0][i] + series[1][i], WHOLE_SHARE, "sample {i}");
        }
    }
    assert_eq!(at(&a.army, 0), vec![5000, 5000]);
    assert_eq!(at(&a.army, SKIRMISH), vec![4118, 5882]);
    assert_eq!(at(&a.army, FIGHT), vec![5833, 4167]);
    assert_eq!(at(&a.economy, 0), vec![6667, 3333]);
    assert_eq!(
        at(a.metal_income.as_ref().unwrap(), FIGHT),
        vec![7500, 2500]
    );
    // Nobody has energy income, so neither side is ahead.
    assert_eq!(
        at(a.energy_income.as_ref().unwrap(), FIGHT),
        vec![5000, 5000]
    );
    assert_eq!(
        stats.missing,
        vec!["battles.wreckMetal", "matchups.damage", "scouting"]
    );
}

#[test]
fn a_track_with_no_team_numbers_names_the_income_missing() {
    let stats = stats(3);
    let a = stats.advantage.as_ref().unwrap();
    assert_eq!(
        (a.metal_income.as_ref(), a.energy_income.as_ref()),
        (None, None)
    );
    assert_eq!(
        stats.missing,
        vec![
            "battles.wreckMetal",
            "advantage.metalIncome",
            "advantage.energyIncome",
            "economy.stallFrames",
            "economy.excess",
            "economy.excessFrames",
            "matchups.damage",
            "scouting"
        ]
    );
    assert_eq!(stats.key_moments.as_ref().unwrap().frame[0], FIGHT);
}

#[test]
fn the_awards_go_to_teams_by_the_track_s_sides() {
    let stats = stats(4);
    let a = stats.awards.as_ref().unwrap();
    let fighting: Vec<(u32, i32, Option<f64>)> = (0..a.award.len())
        .filter(|&i| a.award[i] == "fightingKilled")
        .map(|i| (a.place[i], a.team[i], a.score[i]))
        .collect();

    assert_eq!(fighting, [(1, 0, Some(500.0)), (2, 1, Some(300.0))]);
    assert!(!stats.missing.contains(&"awards".to_string()));
}
