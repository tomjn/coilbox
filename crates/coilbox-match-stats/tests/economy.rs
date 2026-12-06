//! The economy part of a small match written by hand. Team 0 has a factory
//! that stands idle between its units and is out of energy for 300 frames.
//! Team 1 has no factory and one builder, which starts work halfway through.

use std::io::Cursor;

use coilbox_match_stats::{compute, economy_kind, MatchStats, ECONOMY_RULES};
use coilbox_replay::analysis::log::parse_log;
use coilbox_replay::unit_def::UnitDef;
use coilbox_track::{
    value_code, Quantiser, Settings, StatusKey, TargetKey, TargetTrack, Team, Track, TrackReader,
    TransformKey, Unit, ValueKey, ValueTrack,
};

const LAST: u32 = 3000;
/// Team 0's energy is at nothing from this frame for 300 frames.
const OUT_OF_ENERGY: u32 = 1200;
/// Team 1's builder starts work on this frame.
const WORK: u32 = 1500;
/// The first frames of the three steps team 1 loses energy to full storage in.
const TEAM_1_EXCESS: [u32; 3] = [600, 900, 1200];

/// Definition 1 is a factory, 2 a tank and 3 a builder that moves.
fn defs() -> Vec<UnitDef> {
    vec![
        UnitDef {
            name: "factory".into(),
            metal_cost: Some(500.0),
            builder: true,
            builds: true,
            ..Default::default()
        },
        UnitDef {
            name: "tank".into(),
            metal_cost: Some(100.0),
            mobile: true,
            armed: true,
            ..Default::default()
        },
        UnitDef {
            name: "con".into(),
            metal_cost: Some(50.0),
            mobile: true,
            builder: true,
            builds: true,
            ..Default::default()
        },
    ]
}

const HEADER: &str = r#"{"kind":"header","format":1,"mapSizeX":4096,"mapSizeZ":4096,"gaiaTeam":2,"damageFrames":450,"gridWidth":256,"gridHeight":256}"#;

fn line(kind: &str, frame: u32, unit: i32, def: i32, team: i32, builder: Option<i32>) -> String {
    let builder = builder.map_or(String::new(), |b| format!(r#","builder":{b}"#));
    format!(
        r#"{{"kind":"{kind}","frame":{frame},"unit":{unit},"def":{def},"team":{team},"x":1000,"y":0,"z":1000{builder}}}"#
    )
}

/// The factory, unit 1, is finished on frame 300. It builds tank 2 from 600
/// to 900 and tank 3 from 1500 to 1800, and tank 4, destroyed on the frame it
/// was created, at 2000. The log has tank 4's `unit_destroyed` line before its
/// `unit_created` line, as real logs can.
fn log() -> String {
    let lines = [
        HEADER.to_string(),
        r#"{"kind":"game_start","frame":0}"#.to_string(),
        line("unit_created", 0, 1, 1, 0, None),
        line("unit_created", 0, 10, 3, 1, None),
        line("unit_finished", 0, 10, 3, 1, None),
        line("unit_finished", 300, 1, 1, 0, None),
        line("unit_created", 600, 2, 2, 0, Some(1)),
        line("unit_finished", 900, 2, 2, 0, None),
        line("unit_created", 1500, 3, 2, 0, Some(1)),
        line("unit_finished", 1800, 3, 2, 0, None),
        line("unit_destroyed", 2000, 4, 2, 0, None),
        line("unit_created", 2000, 4, 2, 0, Some(1)),
        format!(
            r#"{{"kind":"game_over","frame":{LAST},"winners":[0],"teams":[{{"team":0,"unitsProduced":4,"unitsDied":1}},{{"team":1,"unitsProduced":1,"unitsDied":0}}]}}"#
        ),
    ];
    lines.iter().map(|line| format!("{line}\n")).collect()
}

fn keys(points: &[(u32, f32)]) -> Vec<ValueKey> {
    points.iter().map(|&(f, v)| ValueKey::new(f, v)).collect()
}

/// Team 0 holds 500 energy but none from [`OUT_OF_ENERGY`] for 300 frames,
/// while its units ask for 300 a second and it makes 100. It loses 60 metal a
/// second to full storage from frame 2400 for 60 frames. Team 1's builder,
/// unit 10, has no work until [`WORK`], and team 1 loses a little energy to
/// full storage in each of [`TEAM_1_EXCESS`].
fn track(recorder_version: u16) -> TrackReader<Cursor<Vec<u8>>> {
    let mut track = Track::new(Settings {
        recorder_version,
        first_frame: 0,
        last_frame: LAST,
        window_length: 1000,
        ..Settings::default()
    });
    track.info.unit_defs = vec!["factory".into(), "tank".into(), "con".into()];
    track.info.unit_footprints = vec![[64, 64], [16, 16], [16, 16]];
    track.info.teams = (0..3)
        .map(|id| Team {
            id,
            ally_team: id,
            ..Team::default()
        })
        .collect();
    if recorder_version >= 4 {
        let out = OUT_OF_ENERGY;
        let energy = value_code::ENERGY;
        for (code, points) in [
            (value_code::HELD, vec![(0, 500.0)]),
            (value_code::INCOME, vec![(0, 10.0)]),
            (
                value_code::EXCESS,
                vec![
                    (0, 0.0),
                    (2399, 0.0),
                    (2400, 60.0),
                    (2459, 60.0),
                    (2460, 0.0),
                ],
            ),
            (
                energy + value_code::HELD,
                vec![
                    (0, 500.0),
                    (out - 1, 500.0),
                    (out, 0.0),
                    (out + 299, 0.0),
                    (out + 300, 500.0),
                ],
            ),
            (energy + value_code::PULL, vec![(0, 300.0)]),
            (energy + value_code::INCOME, vec![(0, 100.0)]),
        ] {
            track.values.push(ValueTrack {
                team: 0,
                code,
                keys: keys(&points),
            });
        }
        // Team 1 loses 1.4 energy to full storage in each of three steps
        // apart, so its stretches round to 1 each.
        let mut points = vec![(0, 0.0)];
        for start in TEAM_1_EXCESS {
            points.extend([
                (start - 1, 0.0),
                (start, 1.4),
                (start + 29, 1.4),
                (start + 30, 0.0),
            ]);
        }
        track.values.push(ValueTrack {
            team: 1,
            code: value_code::ENERGY + value_code::EXCESS,
            keys: keys(&points),
        });
    }
    let q: Quantiser = track.quantiser().unwrap();
    let position = [q.position(1000.0).unwrap(), 0, q.position(1000.0).unwrap()];
    let work = |frame: u32, kind: u8| TargetKey {
        frame,
        kind,
        reference: 0,
        build_power: if kind == 0 { 0 } else { 255 },
        position: if kind >= 128 { position } else { [0; 3] },
    };
    track.units.push(Unit {
        engine_id: 10,
        serial: 0,
        unit_def: 2,
        team: 1,
        first_frame: 0,
        last_frame: LAST,
        transform: vec![TransformKey {
            frame: 0,
            position,
            rotation: q.rotation([0.0, 0.0, 0.0, 1.0]),
        }],
        status: vec![StatusKey {
            frame: 0,
            health: 65535,
            build_progress: 65535,
            flags: 0,
            shield: 0,
            stockpile: 0,
            params: Vec::new(),
            sight: Vec::new(),
        }],
        targets: vec![TargetTrack {
            weapon: 0,
            keys: vec![work(WORK, 129)],
        }],
        poses: vec![],
        queue: vec![],
        teams: vec![],
    });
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

/// The stretches of one team and kind, as start and end.
fn stretches(stats: &MatchStats, team: i32, kind: u8) -> Vec<(i32, i32)> {
    let s = &stats.economy.as_ref().unwrap().stretches;
    (0..s.team.len())
        .filter(|&r| s.team[r] == team && s.kind[r] == kind)
        .map(|r| (s.start[r], s.end[r]))
        .collect()
}

#[test]
fn a_team_with_energy_at_nothing_for_300_frames_stalls_for_300_frames() {
    let stats = stats(5);
    assert_eq!(stats.economy_rules, Some(ECONOMY_RULES));
    let e = stats.economy.as_ref().unwrap();
    assert_eq!(e.teams, vec![0, 1]);
    let out = OUT_OF_ENERGY as i32;
    assert_eq!(
        stretches(&stats, 0, economy_kind::ENERGY_STALL),
        vec![(out, out + 300)]
    );
    let stalls = e.stall_frames.as_ref().unwrap();
    assert_eq!(
        (stalls.energy.clone(), stalls.metal.clone()),
        (vec![300, 0], vec![0, 0])
    );
    assert!(stretches(&stats, 0, economy_kind::METAL_STALL).is_empty());
    assert!(stretches(&stats, 1, economy_kind::ENERGY_STALL).is_empty());
}

#[test]
fn metal_lost_to_full_storage_is_added_up() {
    let stats = stats(5);
    let e = stats.economy.as_ref().unwrap();
    assert_eq!(
        stretches(&stats, 0, economy_kind::METAL_EXCESS),
        vec![(2400, 2460)]
    );
    let s = &e.stretches;
    let row = (0..s.kind.len())
        .find(|&r| s.kind[r] == economy_kind::METAL_EXCESS)
        .unwrap();
    assert_eq!(s.amount[row], Some(120));
    assert_eq!(s.unit[row], None);
    assert_eq!(e.excess.as_ref().unwrap().metal, vec![120, 0]);
    assert_eq!(e.excess_frames.as_ref().unwrap().metal, vec![60, 0]);
    assert_eq!(e.excess.as_ref().unwrap().energy[0], 0);
}

/// Each stretch's amount is rounded, and the total is those amounts added up
/// rather than the unrounded loss rounded, so the two agree (issue #5684).
#[test]
fn a_teams_losses_to_full_storage_are_its_stretches_amounts_added_up() {
    let stats = stats(5);
    let e = stats.economy.as_ref().unwrap();
    let starts: Vec<(i32, i32)> = TEAM_1_EXCESS
        .iter()
        .map(|&s| (s as i32, s as i32 + 30))
        .collect();
    assert_eq!(stretches(&stats, 1, economy_kind::ENERGY_EXCESS), starts);
    // 4.2 lost in all, but 1 in each of three stretches.
    assert_eq!(e.excess.as_ref().unwrap().energy[1], 3);
    let excess = e.excess.as_ref().unwrap();
    for (t, &team) in e.teams.iter().enumerate() {
        for (kind, total) in [
            (economy_kind::METAL_EXCESS, excess.metal[t]),
            (economy_kind::ENERGY_EXCESS, excess.energy[t]),
        ] {
            let s = &e.stretches;
            let added: i64 = (0..s.kind.len())
                .filter(|&r| s.team[r] == team && s.kind[r] == kind)
                .map(|r| s.amount[r].unwrap())
                .sum();
            assert_eq!(added, total, "team {team} kind {kind}");
        }
    }
}

#[test]
fn a_factory_is_idle_between_two_units_and_after_the_last() {
    let stats = stats(5);
    let e = stats.economy.as_ref().unwrap();
    // The tank destroyed on the frame it was created leaves the factory idle.
    assert_eq!(
        stretches(&stats, 0, economy_kind::IDLE_FACTORY),
        vec![(300, 600), (900, 1500), (1800, LAST as i32)]
    );
    let s = &e.stretches;
    assert!((0..s.kind.len())
        .filter(|&r| s.kind[r] == economy_kind::IDLE_FACTORY)
        .all(|r| s.unit[r] == Some(1) && s.amount[r].is_none()));
    assert_eq!(e.factory_frames, vec![LAST - 300, 0]);
    assert_eq!(e.idle_factory_frames, vec![300 + 600 + 1200, 0]);
}

#[test]
fn a_builder_with_no_work_is_idle_until_it_starts() {
    let stats = stats(5);
    let e = stats.economy.as_ref().unwrap();
    let step = ECONOMY_RULES.builder_step;
    let samples = (LAST / step + 1) as usize;
    let before = (WORK / step) as usize;
    let mut expected = vec![Some(10_000); before];
    expected.resize(samples, Some(0));
    assert_eq!(e.idle_builders[1], expected);
    // Team 0 has a factory and no builder.
    assert_eq!(e.idle_builders[0], vec![None; samples]);
    assert_eq!(e.builder_frames, vec![0, samples as u32 * step]);
    assert_eq!(e.idle_builder_frames, vec![0, before as u32 * step]);
}

#[test]
fn a_track_with_no_team_numbers_names_the_stalls_and_excess_missing() {
    let stats = stats(3);
    let e = stats.economy.as_ref().unwrap();
    assert_eq!(
        (&e.stall_frames, &e.excess, &e.excess_frames),
        (&None, &None, &None)
    );
    for key in [
        "economy.stallFrames",
        "economy.excess",
        "economy.excessFrames",
    ] {
        assert!(stats.missing.iter().any(|m| m == key), "{key}");
    }
    assert_eq!(e.idle_factory_frames, vec![2100, 0]);
}
