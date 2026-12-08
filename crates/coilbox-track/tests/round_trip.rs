//! Write a track, read it back, and compare with the curves that went in.

mod common;

use coilbox_track::*;
use common::*;
use std::collections::BTreeSet;
use std::io::Cursor;

fn open(track: &Track) -> TrackReader<Cursor<Vec<u8>>> {
    TrackReader::open(Cursor::new(track.to_bytes().unwrap())).unwrap()
}

fn close(a: &[f64], b: &[f64], eps: f64, what: &str, frame: u32) {
    for (x, y) in a.iter().zip(b) {
        assert!(
            (x - y).abs() <= eps,
            "{what} at frame {frame}: {a:?} against {b:?}, allowed {eps}"
        );
    }
}

#[test]
fn a_curve_that_crosses_a_window_boundary_reads_the_same_either_side() {
    // Windows of 100 frames from 0: boundaries at 100 and 200. The curve has
    // keys at 50 and 250 only, so both boundaries fall inside one segment.
    let mut track = Track::new(settings(0, 300, 100));
    let q = track.quantiser().unwrap();
    let r = q.rotation([0.0, 0.0, 0.0, 1.0]);
    track.units.push(Unit {
        engine_id: 1,
        serial: 0,
        unit_def: 0,
        team: 0,
        first_frame: 0,
        last_frame: 300,
        transform: vec![
            TransformKey {
                frame: 50,
                position: [0, 0, 0],
                rotation: r,
            },
            TransformKey {
                frame: 250,
                position: [8000, 0, 800],
                rotation: r,
            },
        ],
        status: vec![
            StatusKey {
                frame: 0,
                health: 0,
                build_progress: 65535,
                flags: 0,
                shield: 0,
                stockpile: 0,
                params: Vec::new(),
                sight: Vec::new(),
            },
            StatusKey {
                frame: 300,
                health: 65535,
                build_progress: 65535,
                flags: 0,
                shield: 0,
                stockpile: 0,
                params: Vec::new(),
                sight: Vec::new(),
            },
        ],
        targets: vec![],
        poses: vec![],
        queue: vec![],
        teams: vec![],
    });
    let mut reader = open(&track);
    let step = 1.0 / 8.0;

    // The segment is a straight line from (0,0,0) at 50 to (1000,0,100) elmos
    // at 250, so frame 150 is half way.
    for frame in [100u32, 150, 200] {
        let s = reader.sample(frame).unwrap();
        let x = 1000.0 * (frame as f64 - 50.0) / 200.0;
        close(
            &s.units[0].position,
            &[x, 0.0, x / 10.0],
            step,
            "position",
            frame,
        );
    }
    // Frame 100 is in windows 0 and 1, and both agree.
    let w0 = reader.window(0).unwrap().sample(100, &q).unwrap();
    let w1 = reader.window(1).unwrap().sample(100, &q).unwrap();
    assert_eq!(w0.units[0].position, w1.units[0].position);
    assert_eq!(w0.units[0].rotation, w1.units[0].rotation);
    // Window 1 holds no key of its own, so the two it has are the boundary keys.
    let inside = reader.window(1).unwrap();
    assert_eq!(
        inside.units[0]
            .unit
            .transform
            .iter()
            .map(|k| k.frame)
            .collect::<Vec<_>>(),
        [100, 200]
    );
    assert!(w0.units[0].health < 0.34 && w0.units[0].health > 0.33);
}

#[test]
fn every_value_matches_the_curve_within_the_quantisation_step() {
    for seed in 1..=4u64 {
        let mut track = random_track(seed, 5, 60, 8);
        // Every other unit is given to team 1 half way through its life and
        // back to team 0 on its last frame.
        for unit in track.units.iter_mut().filter(|u| u.serial % 2 == 1) {
            let (first, last) = (unit.first_frame, unit.last_frame);
            let middle = first + (last - first) / 2;
            if middle > first {
                unit.teams.push(TeamKey {
                    frame: middle,
                    team: 1,
                });
            }
            if last > middle {
                unit.teams.push(TeamKey {
                    frame: last,
                    team: 0,
                });
            }
        }
        let q = track.quantiser().unwrap();
        let mut reader = open(&track);
        let step = 1.0 / 8.0;
        let vstep = 1.0 / 2048.0;
        let rstep = std::f64::consts::FRAC_1_SQRT_2 / 2047.0;
        let s = &track.settings;
        for frame in s.first_frame..=s.last_frame {
            let state = reader.sample(frame).unwrap();
            for unit in &track.units {
                let alive = unit.first_frame <= frame && frame <= unit.last_frame;
                let got = state.units.iter().find(|u| u.serial == unit.serial);
                assert_eq!(
                    got.is_some(),
                    alive,
                    "seed {seed} unit {} frame {frame}",
                    unit.serial
                );
                let Some(got) = got else { continue };

                let (pos, rot) = transform_at(&unit.transform, &q, frame).unwrap();
                close(&got.position, &pos, step, "unit position", frame);
                close(&got.rotation, &rot, 4.0 * rstep, "unit rotation", frame);
                let status = status_at(&unit.status, frame).unwrap();
                close(
                    &[got.health, got.build_progress, got.shield],
                    &[status.health, status.build, status.shield],
                    1.0 / 65535.0,
                    "status",
                    frame,
                );
                assert_eq!(got.flags, status.flags, "flags at frame {frame}");
                assert_eq!(
                    got.stockpile, status.stockpile,
                    "stockpile at frame {frame}"
                );
                assert_eq!(got.team, unit.team_at(frame), "team at frame {frame}");

                for track in &unit.poses {
                    let want = pose_at(&track.keys, &q, frame).unwrap();
                    let have = got.poses.iter().find(|p| p.piece == track.piece);
                    let (angles, offsets) = match have {
                        Some(p) => (p.angles, p.offsets),
                        None => ([0.0; 3], [0.0; 3]),
                    };
                    // A window may shift a track by whole turns, so compare
                    // the angle modulo a turn. It is the same drawing.
                    for a in 0..3 {
                        let d = (angles[a] - want.0[a]).rem_euclid(ANGLE_UNITS_PER_TURN as f64);
                        let d = d.min(ANGLE_UNITS_PER_TURN as f64 - d);
                        assert!(
                            d <= 1.0,
                            "angle {a} at frame {frame}: {angles:?} against {:?}",
                            want.0
                        );
                    }
                    close(&offsets, &want.1, step, "offset", frame);
                }
            }
            for p in &track.projectiles {
                let alive = p.first_frame <= frame && frame <= p.last_frame;
                let got = state.projectiles.iter().find(|x| x.serial == p.serial);
                assert_eq!(
                    got.is_some(),
                    alive,
                    "seed {seed} projectile {} frame {frame}",
                    p.serial
                );
                let Some(got) = got else { continue };
                let (pos, vel) = projectile_at(&p.keys, &q, frame).unwrap();
                close(
                    &got.position,
                    &pos,
                    2.0 * step,
                    "projectile position",
                    frame,
                );
                // The slope between a window edge key and the next key moves by
                // the rounding of both positions divided by the gap, which is
                // one frame at the least, as well as by the velocity step.
                close(
                    &got.velocity,
                    &vel,
                    2.0 * vstep + 3.0 * step,
                    "projectile velocity",
                    frame,
                );
            }
        }
    }
}

#[test]
fn the_info_and_features_round_trip() {
    let track = random_track(9, 3, 40, 4);
    let mut reader = open(&track);
    assert_eq!(reader.info().unwrap(), track.info);
    assert_eq!(reader.features().unwrap(), track.features);
    let h = reader.header();
    assert_eq!(h.unit_count, 4);
    assert_eq!(h.projectile_count, 8);
    assert_eq!(h.feature_count, 5);
    assert_eq!(h.window_count, 3);
    assert_eq!(h.window_length, 40);
    assert_eq!(h.tolerance, 0.5);
}

#[test]
fn each_feature_keeps_its_metal() {
    let track = random_track(9, 3, 40, 4);
    let metal: Vec<_> = open(&track)
        .features()
        .unwrap()
        .iter()
        .map(|f| f.metal)
        .collect();
    assert_eq!(metal, [Some(0), Some(25), Some(50), Some(75), Some(100)]);
}

#[test]
fn a_track_written_with_no_metal_reads_as_having_none() {
    let mut track = random_track(9, 3, 40, 4);
    for f in &mut track.features {
        f.metal = None;
    }
    let features = open(&track).features().unwrap();
    assert_eq!(features.len(), 5);
    assert!(features.iter().all(|f| f.metal.is_none()));
}

#[test]
fn each_unit_definition_keeps_its_footprint() {
    let track = random_track(9, 3, 40, 4);
    let info = open(&track).info().unwrap();
    assert_eq!(info.unit_defs, ["armcom", "armpw", "armsolar"]);
    assert_eq!(info.unit_footprints, [[32, 32], [32, 48], [80, 64]]);
}

#[test]
fn a_track_written_with_no_footprints_reads_as_having_none() {
    let mut track = random_track(9, 3, 40, 4);
    track.info.unit_footprints.clear();
    let info = open(&track).info().unwrap();
    assert_eq!(info.unit_defs.len(), 3);
    assert!(info.unit_footprints.is_empty());
}

#[test]
fn footprints_that_do_not_pair_with_the_names_are_refused() {
    let mut track = random_track(9, 3, 40, 4);
    track.info.unit_footprints.pop();
    let error = track.to_bytes().unwrap_err().to_string();
    assert!(
        error.contains("2 footprints") && error.contains("3 unit definitions"),
        "{error}"
    );
}

#[test]
fn a_unit_type_that_can_fly_reads_back_as_flying() {
    let mut track = random_track(9, 3, 40, 4);
    track.info.unit_types[1].flies = true;
    let info = open(&track).info().unwrap();
    let flies: Vec<bool> = info.unit_types.iter().map(|t| t.flies).collect();
    assert_eq!(flies, [false, true, false]);
    let kbot = &info.unit_types[1];
    assert!(kbot.mobile && kbot.armed && !kbot.builder && !kbot.builds);
}

#[test]
fn each_unit_definition_keeps_its_unit_type() {
    let track = random_track(9, 3, 40, 4);
    let info = open(&track).info().unwrap();
    assert_eq!(info.unit_types, unit_types());
    let kbot = &info.unit_types[1];
    assert_eq!(kbot.engine_id, 11);
    assert_eq!(kbot.icon_type, "kbot");
    assert!(kbot.mobile && kbot.armed && !kbot.builder && !kbot.builds);
    assert_eq!(kbot.metal_cost, 1000.25);
    assert_eq!(kbot.max_weapon_range, 1007.25);
    assert_eq!(kbot.metal_extractor_mult, 1027.25);
}

#[test]
fn a_track_written_with_no_unit_types_reads_as_having_none() {
    let mut track = random_track(9, 3, 40, 4);
    track.info.unit_types.clear();
    let info = open(&track).info().unwrap();
    assert_eq!(info.unit_defs.len(), 3);
    assert!(info.unit_types.is_empty());
}

#[test]
fn a_unit_type_of_zeros_keeps_its_place() {
    let mut track = random_track(9, 3, 40, 4);
    track.info.unit_types = vec![UnitType::default(); 3];
    let info = open(&track).info().unwrap();
    assert_eq!(info.unit_types, vec![UnitType::default(); 3]);
}

#[test]
fn unit_types_that_do_not_pair_with_the_names_are_refused() {
    let mut track = random_track(9, 3, 40, 4);
    track.info.unit_types.pop();
    let error = track.to_bytes().unwrap_err().to_string();
    assert!(
        error.contains("2 unit types") && error.contains("3 unit definitions"),
        "{error}"
    );
}

#[test]
fn terrain_rows_follow_the_height_the_writer_last_wrote() {
    let mut track = Track::new(settings(0, 200, 100));
    let row = |frame, before, after| TerrainRow {
        frame,
        x: 3,
        z: 4,
        before,
        after,
    };
    // The second row's `before` is wrong on purpose. Rule 3 says the writer
    // works it out. The third rounds to nothing once that is done.
    track.terrain = vec![row(10, 800, 900), row(150, 5, 1000), row(160, 777, 1000)];
    let mut reader = open(&track);
    let a = reader.terrain(0).unwrap();
    let b = reader.terrain(1).unwrap();
    assert_eq!(a, vec![row(10, 800, 900)]);
    assert_eq!(b, vec![row(150, 900, 1000)]);

    // Forwards then backwards lands on the heights it started with.
    let mut heights = std::collections::HashMap::new();
    heights.insert((3u16, 4u16), 800);
    let all: Vec<TerrainRow> = a.into_iter().chain(b).collect();
    apply_terrain(&all, 0, 200, |x, z, h| {
        heights.insert((x, z), h);
    });
    assert_eq!(heights[&(3, 4)], 1000);
    apply_terrain(&all, 200, 0, |x, z, h| {
        heights.insert((x, z), h);
    });
    assert_eq!(heights[&(3, 4)], 800);
}

#[test]
fn an_empty_track_round_trips() {
    let track = Track::new(settings(0, 0, 900));
    let mut reader = open(&track);
    let h = reader.header();
    assert_eq!(
        (h.window_count, h.unit_count, h.projectile_count),
        (1, 0, 0)
    );
    let w = reader.window(0).unwrap();
    assert!(w.units.is_empty() && w.projectiles.is_empty());
    assert!(reader.terrain(0).unwrap().is_empty());
    let s = reader.sample(0).unwrap();
    assert!(s.units.is_empty() && s.projectiles.is_empty());
    assert_eq!(reader.info().unwrap(), track.info);
}

#[test]
fn a_value_over_the_limit_is_refused() {
    let mut track = Track::new(settings(0, 10, 900));
    let q = track.quantiser().unwrap();
    let r = q.rotation([0.0, 0.0, 0.0, 1.0]);
    track.units.push(Unit {
        engine_id: 1,
        serial: 0,
        unit_def: 0,
        team: 0,
        first_frame: 0,
        last_frame: 10,
        transform: vec![TransformKey {
            frame: 0,
            position: [16_777_216, 0, 0],
            rotation: r,
        }],
        status: vec![StatusKey {
            frame: 0,
            health: 1,
            build_progress: 1,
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
    let err = track.to_bytes().unwrap_err();
    assert!(matches!(err, TrackError::OutOfRange { .. }), "{err}");

    // The largest value that fits is accepted.
    track.units[0].transform[0].position[0] = 16_777_215;
    track.to_bytes().unwrap();

    // The same limit applies when converting from elmos.
    let err = q.position(16_777_216.0 / 8.0).unwrap_err();
    assert!(matches!(err, TrackError::OutOfRange { .. }), "{err}");
    assert_eq!(q.position(16_777_215.0 / 8.0).unwrap(), 16_777_215);
}

#[test]
fn quantise_and_dequantise_agree_within_half_a_step() {
    let q = Quantiser::new(3, 11, 12).unwrap();
    for e in [0.0, 0.06, -0.06, 1.0, 724.0, -33.33, 5000.123] {
        let back = q.position_value(q.position(e).unwrap());
        assert!((back - e).abs() <= 0.0625 + 1e-12, "{e} -> {back}");
    }
    for v in [0.0, 1.0, -600.0, 0.00049] {
        let back = q.velocity_value(q.velocity(v).unwrap());
        assert!((back - v).abs() <= 0.5 / 2048.0 + 1e-12, "{v} -> {back}");
    }
    // The documented example: 1447 is the y component of a 60 degree turn.
    let r = q.rotation([0.0, 0.5, 0.0, 0.75f64.sqrt()]);
    assert_eq!(
        r,
        Rotation {
            dropped: 3,
            kept: [0, 1447, 0]
        }
    );
    // A negative largest component flips the whole quaternion.
    assert_eq!(q.rotation([0.0, -0.5, 0.0, -0.75f64.sqrt()]), r);
}

#[test]
fn a_rotation_from_front_and_up_matches_the_documented_formulas() {
    let q = Quantiser::new(3, 11, 16).unwrap();
    let front = [0.86603, 0.0, 0.5];
    let up = [0.0, 1.0, 0.0];
    let r = q.rotation_value(&q.rotation_from_front_up(front, up));
    let (x, y, z, w) = (r[0], r[1], r[2], r[3]);
    let f = [
        2.0 * (x * z + w * y),
        2.0 * (y * z - w * x),
        1.0 - 2.0 * (x * x + y * y),
    ];
    let u = [
        2.0 * (x * y - w * z),
        1.0 - 2.0 * (x * x + z * z),
        2.0 * (y * z + w * x),
    ];
    close(&f, &front, 1e-3, "front", 0);
    close(&u, &up, 1e-3, "up", 0);
}

#[test]
fn unit_rules_parameters_round_trip_and_each_window_carries_what_it_starts_with() {
    let mut track = random_track(3792, 4, 600, 5);
    let (serial, at) = with_unit_params(&mut track);
    let last = track
        .units
        .iter()
        .find(|u| u.serial == serial)
        .unwrap()
        .last_frame;
    let mut reader = open(&track);
    assert_eq!(reader.info().unwrap().unit_params, ["slowState", "on_fire"]);
    let q = reader.header().quantiser().unwrap();
    let none = vec![];
    let fire = vec![UnitParam::new(1, 1.0)];
    let both = vec![UnitParam::new(0, 0.5), UnitParam::new(1, 1.0)];
    let zero = vec![UnitParam::new(0, 0.0), UnitParam::new(1, 1.0)];
    let mut windows = BTreeSet::new();
    for (frame, expected) in [
        (at[0] - 1, &none),
        (at[0], &fire),
        (at[1] - 1, &fire),
        (at[1], &both),
        (at[2], &zero),
        (last, &zero),
    ] {
        let k = reader.header().window_of_frame(frame) as usize;
        windows.insert(k);
        let state = reader.window(k).unwrap().sample(frame, &q).unwrap();
        let unit = state.units.iter().find(|u| u.serial == serial).unwrap();
        assert_eq!(&unit.params, expected, "at frame {frame}");
    }
    assert!(
        windows.len() > 1,
        "the frames are all in window {windows:?}"
    );
}

#[test]
fn a_track_with_no_unit_rules_parameters_has_none_of_their_columns() {
    let track = random_track(3792, 4, 600, 5);
    let mut reader = open(&track);
    assert!(reader.info().unwrap().unit_params.is_empty());
    for k in 0..reader.header().window_count as usize {
        let chunk = reader.window_chunk(k).unwrap();
        assert!(chunk.ids().all(|id| !(49..=51).contains(&id)));
    }
}

#[test]
fn a_unit_rules_parameter_the_info_does_not_name_is_refused() {
    let mut track = random_track(3792, 4, 600, 5);
    with_unit_params(&mut track);
    track.info.unit_params.pop();
    assert!(track.to_bytes().is_err());
}

#[test]
fn a_status_key_that_drops_a_unit_rules_parameter_is_refused() {
    let mut track = random_track(3792, 4, 600, 5);
    let (serial, _) = with_unit_params(&mut track);
    let unit = track.units.iter_mut().find(|u| u.serial == serial).unwrap();
    let last = unit.status.last_mut().unwrap();
    last.params.remove(1);
    assert!(track.to_bytes().is_err());
}

/// Gives the first unit with four status keys sight from its second key on:
/// ally team 1 in line of sight, then ally team 3 on radar as well, then ally
/// team 1 no longer. Gives the unit's serial and the frames of those keys.
fn with_sight(track: &mut Track) -> (u32, [u32; 3]) {
    let unit = track
        .units
        .iter_mut()
        .find(|u| u.status.len() >= 4)
        .expect("a unit with four status keys");
    let status = &mut unit.status;
    let at = [status[1].frame, status[2].frame, status[3].frame];
    let los = |ally_team| Sight {
        ally_team,
        flags: sight_flag::LOS,
    };
    let radar = Sight {
        ally_team: 3,
        flags: sight_flag::RADAR,
    };
    for k in status.iter_mut() {
        k.sight = if k.frame >= at[2] {
            vec![radar]
        } else if k.frame >= at[1] {
            vec![los(1), radar]
        } else if k.frame >= at[0] {
            vec![los(1)]
        } else {
            vec![]
        };
    }
    (unit.serial, at)
}

/// Sight round trips, an ally team that stops seeing a unit is gone from the
/// next key, and a window that starts while a unit is seen says so on its own
/// (issue #5631).
#[test]
fn sight_round_trips_and_each_window_carries_what_it_starts_with() {
    let mut track = random_track(3792, 4, 600, 5);
    let (serial, at) = with_sight(&mut track);
    let last = track
        .units
        .iter()
        .find(|u| u.serial == serial)
        .unwrap()
        .last_frame;
    let mut reader = open(&track);
    let q = reader.header().quantiser().unwrap();
    let one = Sight {
        ally_team: 1,
        flags: sight_flag::LOS,
    };
    let three = Sight {
        ally_team: 3,
        flags: sight_flag::RADAR,
    };
    let mut windows = BTreeSet::new();
    for (frame, expected) in [
        (at[0] - 1, vec![]),
        (at[0], vec![one]),
        (at[1] - 1, vec![one]),
        (at[1], vec![one, three]),
        (at[2], vec![three]),
        (last, vec![three]),
    ] {
        let k = reader.header().window_of_frame(frame) as usize;
        windows.insert(k);
        let state = reader.window(k).unwrap().sample(frame, &q).unwrap();
        let unit = state.units.iter().find(|u| u.serial == serial).unwrap();
        assert_eq!(unit.sight, expected, "at frame {frame}");
    }
    assert!(
        windows.len() > 1,
        "the frames are all in window {windows:?}"
    );
}

#[test]
fn a_track_with_no_sight_has_none_of_its_columns() {
    let track = random_track(3792, 4, 600, 5);
    let mut reader = open(&track);
    for k in 0..reader.header().window_count as usize {
        let chunk = reader.window_chunk(k).unwrap();
        assert!(chunk.ids().all(|id| !(52..=54).contains(&id)));
    }
}

#[test]
fn sight_out_of_order_or_with_no_flags_is_refused() {
    for spoil in [
        |s: &mut Vec<Sight>| s.reverse(),
        |s: &mut Vec<Sight>| s[0].flags = 0,
        |s: &mut Vec<Sight>| s[0].flags = 4,
    ] {
        let mut track = random_track(3792, 4, 600, 5);
        let (serial, _) = with_sight(&mut track);
        let unit = track.units.iter_mut().find(|u| u.serial == serial).unwrap();
        let key = unit.status.iter_mut().find(|k| k.sight.len() == 2).unwrap();
        spoil(&mut key.sight);
        assert!(track.to_bytes().is_err());
    }
}

/// A track whose one unit has a build queue of `items` buildings.
fn with_queue(items: usize) -> Track {
    let mut track = Track::new(settings(0, 300, 300));
    let q = track.quantiser().unwrap();
    track.units.push(Unit {
        engine_id: 1,
        serial: 0,
        unit_def: 0,
        team: 0,
        first_frame: 0,
        last_frame: 300,
        transform: vec![TransformKey {
            frame: 0,
            position: [0, 0, 0],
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
        targets: vec![],
        poses: vec![],
        queue: vec![QueueKey {
            frame: 0,
            items: (0..items)
                .map(|i| QueueItem {
                    unit_def: 0,
                    x: i as i32,
                    z: 2 * i as i32,
                    facing: (i % 4) as u8,
                })
                .collect(),
        }],
        teams: vec![],
    });
    track
}

#[test]
fn a_build_queue_longer_than_a_byte_can_count_round_trips() {
    let track = with_queue(264);
    let read = open(&track).window(0).unwrap();
    assert_eq!(read.units[0].unit.queue, track.units[0].queue);
}

#[test]
fn a_window_with_byte_queue_counts_still_reads() {
    // Recorder version 11 and earlier counted a queue's items in column 73.
    let track = with_queue(3);
    let window = open(&track).window(0).unwrap();
    let mut chunk = window.to_chunk().unwrap();
    chunk.set_u16(78, vec![]);
    chunk.set_u8(73, vec![3]);
    let read = Window::from_chunk(&chunk, 0, window.start_frame, window.end_frame).unwrap();
    assert_eq!(read, window);
}
