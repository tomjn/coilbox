//! What thinning keeps of the unit rules parameters a game's adapter names
//! (issue #5628), on small matches written as dumps by the test helper.

mod common;

use coilbox_track::{StatusKey, UnitParam};
use coilbox_track_thin::{check_track, thin_dump, ThinOptions};
use common::*;

fn thin(scene: &Scene) -> Read {
    let dir = tempfile::tempdir().unwrap();
    let (dump, track) = scene.write(dir.path());
    thin_dump(&dump, &track, &ThinOptions::default()).unwrap();
    check_track(&dump, &track).unwrap();
    read_track(&track)
}

fn params(keys: &[StatusKey]) -> Vec<Vec<(u8, f32)>> {
    keys.iter()
        .map(|k| k.params.iter().map(|p| (p.index, p.value())).collect())
        .collect()
}

/// A made-up parameter that is set on one unit and changes twice: each
/// change is a status key on its own frame, and a unit that never has the
/// parameter has no number for it at all.
#[test]
fn a_unit_rules_parameter_keeps_a_status_key_where_it_changes() {
    let mut scene = Scene::new(300);
    scene.unit_params = vec!["slowState".into(), "on_fire".into()];
    scene.unit(1, 1, 0, 300, |_| At::place(100.0, 0.0, 100.0));
    scene.unit(2, 1, 0, 300, |_| At::place(200.0, 0.0, 100.0));
    scene.unit_param(99, 1, 1, 0.5);
    scene.unit_param(150, 1, 1, 0.25);
    // Set to 0 is still set, and is not the same as never set.
    scene.unit_param(201, 1, 1, 0.0);
    let read = thin(&scene);

    assert_eq!(read.info.unit_params, ["slowState", "on_fire"]);
    let status = &read.unit(0, 1).status;
    assert_eq!(frames(status), [0, 99, 150, 201]);
    assert_eq!(
        params(status),
        [vec![], vec![(0, 0.5)], vec![(0, 0.25)], vec![(0, 0.0)]]
    );
    let other = &read.unit(0, 2).status;
    assert_eq!(frames(other), [0]);
    assert!(other[0].params.is_empty());
}

/// Each window stands alone: a unit's first status key in a window carries
/// every parameter it had before it.
#[test]
fn a_parameter_set_in_one_window_is_on_the_first_key_of_the_next() {
    let mut scene = Scene::new(1200);
    scene.unit_params = vec!["slowState".into(), "on_fire".into()];
    scene.unit(1, 1, 0, 1200, |_| At::place(100.0, 0.0, 100.0));
    scene.unit_param(300, 1, 2, 1.0);
    scene.unit_param(600, 1, 1, 0.75);
    scene.unit_param(1050, 1, 2, 0.0);
    let read = thin(&scene);

    // A window ends on the frame the next one starts on.
    assert_eq!(frames(&read.unit(0, 1).status), [0, 300, 600, 900]);
    let second = &read.unit(1, 1).status;
    assert_eq!(frames(second), [900, 1050]);
    assert_eq!(
        params(second),
        [vec![(0, 0.75), (1, 1.0)], vec![(0, 0.75), (1, 0.0)]]
    );
    let state = read.windows[1].sample(1000, &read.header.quantiser().unwrap());
    let unit = state.unwrap().units.into_iter().find(|u| u.engine_id == 1);
    assert_eq!(
        unit.unwrap().params,
        [UnitParam::new(0, 0.75), UnitParam::new(1, 1.0)]
    );
}

#[test]
fn a_unit_parameter_the_dumps_header_does_not_name_is_refused() {
    let mut scene = Scene::new(300);
    scene.unit_params = vec!["slowState".into()];
    scene.unit(1, 1, 0, 300, |_| At::place(100.0, 0.0, 100.0));
    scene.unit_param(9, 1, 2, 5.0);
    let dir = tempfile::tempdir().unwrap();
    let (dump, track) = scene.write(dir.path());

    let err = thin_dump(&dump, &track, &ThinOptions::default()).unwrap_err();
    assert!(err.to_string().contains("unit rules parameter 2"), "{err}");
    assert!(!track.exists());
}

#[test]
fn a_dump_that_names_no_unit_parameters_makes_a_track_with_none() {
    let mut scene = Scene::new(300);
    scene.unit(1, 1, 0, 300, |_| At::place(100.0, 0.0, 100.0));
    let read = thin(&scene);
    assert!(read.info.unit_params.is_empty());
    assert!(read.unit(0, 1).status.iter().all(|k| k.params.is_empty()));
}
