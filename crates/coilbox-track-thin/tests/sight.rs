//! What thinning keeps of which ally teams see each unit (issue #5631), on
//! small matches written as dumps by the test helper.

mod common;

use coilbox_track::{sight_flag, Sight, StatusKey};
use coilbox_track_thin::{check_track, thin_dump, ThinOptions};
use common::*;

fn thin(scene: &Scene) -> Read {
    let dir = tempfile::tempdir().unwrap();
    let (dump, track) = scene.write(dir.path());
    thin_dump(&dump, &track, &ThinOptions::default()).unwrap();
    check_track(&dump, &track).unwrap();
    read_track(&track)
}

fn sight(keys: &[StatusKey]) -> Vec<Vec<(u8, u8)>> {
    keys.iter()
        .map(|k| k.sight.iter().map(|s| (s.ally_team, s.flags)).collect())
        .collect()
}

const LOS: u32 = sight_flag::LOS as u32;
const RADAR: u32 = sight_flag::RADAR as u32;

/// Each change of sight is a status key on its own frame, an ally team that
/// stops seeing a unit is gone from the key, and a unit nobody sees has none.
#[test]
fn sight_keeps_a_status_key_where_it_changes() {
    let mut scene = Scene::new(300);
    scene.unit(1, 1, 0, 300, |_| At::place(100.0, 0.0, 100.0));
    scene.unit(2, 1, 0, 300, |_| At::place(200.0, 0.0, 100.0));
    scene.sight(99, 1, 1, RADAR);
    scene.sight(150, 1, 1, LOS | RADAR);
    scene.sight(150, 1, 0, LOS);
    scene.sight(201, 1, 1, 0);
    let read = thin(&scene);

    let status = &read.unit(0, 1).status;
    assert_eq!(frames(status), [0, 99, 150, 201]);
    assert_eq!(
        sight(status),
        [vec![], vec![(1, 2)], vec![(0, 1), (1, 3)], vec![(0, 1)]]
    );
    let other = &read.unit(0, 2).status;
    assert_eq!(frames(other), [0]);
    assert!(other[0].sight.is_empty());
}

/// Each window stands alone: a unit's first status key in a window has every
/// ally team that saw it before.
#[test]
fn sight_from_one_window_is_on_the_first_key_of_the_next() {
    let mut scene = Scene::new(1200);
    scene.unit(1, 1, 0, 1200, |_| At::place(100.0, 0.0, 100.0));
    scene.sight(300, 1, 2, LOS);
    scene.sight(1050, 1, 2, 0);
    let read = thin(&scene);

    let second = &read.unit(1, 1).status;
    assert_eq!(frames(second), [900, 1050]);
    assert_eq!(sight(second), [vec![(2, 1)], vec![]]);
    let state = read.windows[1].sample(1000, &read.header.quantiser().unwrap());
    let unit = state.unwrap().units.into_iter().find(|u| u.engine_id == 1);
    assert_eq!(
        unit.unwrap().sight,
        [Sight {
            ally_team: 2,
            flags: sight_flag::LOS
        }]
    );
}

#[test]
fn sight_flags_a_track_does_not_know_are_refused() {
    let mut scene = Scene::new(300);
    scene.unit(1, 1, 0, 300, |_| At::place(100.0, 0.0, 100.0));
    scene.sight(9, 1, 0, 4);
    let dir = tempfile::tempdir().unwrap();
    let (dump, track) = scene.write(dir.path());

    let err = thin_dump(&dump, &track, &ThinOptions::default()).unwrap_err();
    assert!(err.to_string().contains("sight flags 4"), "{err}");
    assert!(!track.exists());
}
