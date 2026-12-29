use std::fs;
use std::sync::atomic::Ordering;

use serde_json::{json, Value};

use super::*;
use crate::tile_ground::tests as tiles;
use crate::{prepare, Made};

mod scene;
use scene::{Given, Scene};

fn rows(folder: &Path) -> Vec<String> {
    let bytes = fs::read(folder.join(RECORD_FILE)).unwrap();
    serde_json::from_slice::<Record>(&bytes).unwrap().rows
}

/// Compiles `scene` in `folder`, where it was compiled before a change. Answers which rows were
/// drawn again, and what is wrong with the ground by that of a new project, where all is drawn.
fn as_a_new_one(folder: &Path, scene: &Scene) -> (Range<usize>, Option<String>) {
    let before = rows(folder);
    let found = scene.given(folder);
    let drawn = changed(&rows(folder), &before);
    for name in [GROUND_FILE, RECORD_FILE] {
        fs::remove_file(folder.join(name)).unwrap();
    }
    (drawn, difference(&found, &scene.given(folder)))
}

fn difference(found: &Given, want: &Given) -> Option<String> {
    let mut pixels = found.ground.enumerate_pixels().zip(want.ground.pixels());
    let wrong = pixels.find(|((_, _, found), want)| found != want);
    if let Some(((x, y, found), want)) = wrong {
        return Some(format!("{found:?} is not {want:?} at {x}, {y}"));
    }
    (found != want).then(|| "the heights, the smaller pictures or the options".to_string())
}

type Change = fn(&mut Scene, &Path);

/// Whether a change is to draw all of the map again, or a part of it.
const ALL: bool = true;
const PART: bool = false;

/// Each changes one thing.
const CHANGES: [(&str, bool, Change); 22] = [
    ("a patch moved", PART, |all, _| {
        all.patches["patches"][1]["x"] = json!(400);
        all.patches["patches"][1]["z"] = json!(1500);
    }),
    ("a patch with heights moved", PART, |all, _| {
        all.patches["patches"][0]["z"] = json!(960);
    }),
    ("a patch turned", PART, |all, _| {
        all.patches["patches"][0]["angle"] = json!(-70);
    }),
    ("a patch under another picture", PART, |all, folder| {
        let photo = image::open(folder.join("art/photo.png")).unwrap();
        photo.fliph().save(folder.join("art/photo.png")).unwrap();
        all.patches["patches"][0]["name"] = json!("C");
    }),
    ("a patch moved under another", PART, |all, _| {
        let patches = all.patches["patches"].as_array_mut().unwrap();
        (patches[1]["x"], patches[1]["z"]) = (json!(700), json!(900));
        patches.reverse();
    }),
    ("a patch deleted", PART, |all, _| {
        all.patches["patches"].as_array_mut().unwrap().remove(0);
    }),
    ("a stroke of paint", PART, |all, folder| {
        all.patches["strokes"]["paint"]["1,2"] = scene::paint(folder, 2);
    }),
    ("a square painted that was not", PART, |all, folder| {
        all.patches["strokes"]["paint"]["0,3"] = scene::paint(folder, 1);
    }),
    ("a path moved", PART, |all, _| {
        all.patches["landforms"][0]["points"][1]["z"] = json!(1420);
    }),
    ("a ramp raised beside the sea", PART, |all, _| {
        all.patches["landforms"][1]["to"]["height"] = json!(15);
    }),
    ("the last ramp of a material in another", ALL, |all, _| {
        all.patches["landforms"][1]["material"] = json!("sand");
    }),
    ("a path deleted", ALL, |all, _| {
        all.patches["landforms"].as_array_mut().unwrap().remove(0);
    }),
    ("ground sculpted beside the sea", PART, |all, folder| {
        all.patches["strokes"]["heights"] = sculpted(folder);
    }),
    ("a tile moved", PART, |all, _| {
        all.tiles["tiles"][3]["z"] = json!(1280);
    }),
    ("a tile turned", PART, |all, _| {
        all.tiles["tiles"][3]["turn"] = json!(2);
    }),
    ("a tile raised out of the sea", PART, |all, _| {
        all.tiles["tiles"][1]["height"] = json!(18);
    }),
    ("the tiles in another order", PART, |all, _| {
        let tiles = &mut all.tiles["tiles"];
        tiles[2]["z"] = json!(512);
        tiles.as_array_mut().unwrap().swap(1, 2);
    }),
    ("a mark moved", PART, |all, _| {
        all.marks["marks"][1]["z"] = json!(1880.5);
    }),
    ("a vent moved", PART, |all, _| {
        all.marks["vents"][0]["z"] = json!(1000);
    }),
    ("the rules kept off a square", PART, |all, folder| {
        let name = kept_off(folder);
        all.materials["rulesOff"] = json!({ "1,1": name });
    }),
    ("a rule", ALL, |all, _| {
        all.materials["rules"]["slopes"]["to"] = json!(28);
    }),
    ("another sea floor", ALL, |all, _| {
        all.look["seaFloor"]["colour"] = json!([90, 20, 30]);
    }),
];

fn write(folder: &Path, groups: crate::strokes::Groups) -> crate::strokes::Written {
    crate::strokes::write(folder, &groups).unwrap()
}

/// Ground that is raised by up to 20 elmos in one square.
fn sculpted(folder: &Path) -> Value {
    use base64::Engine as _;
    let values = (0..64 * 64).map(|at: i32| (at % 64 - 20).max(0) * 30);
    let bytes: Vec<u8> = values.flat_map(i32::to_le_bytes).collect();
    let text = base64::engine::general_purpose::STANDARD.encode(bytes);
    let groups = crate::strokes::Groups {
        heights: [("0,1".to_string(), text)].into(),
        ..Default::default()
    };
    json!({ "0,1": write(folder, groups).heights["0,1"] })
}

fn kept_off(folder: &Path) -> Value {
    use base64::Engine as _;
    let bytes = crate::ground_paint::tests::square(3, |_, x, y| (x + y) as u8);
    let text = base64::engine::general_purpose::STANDARD.encode(bytes);
    let groups = crate::strokes::Groups {
        rules_off: [("1,1".to_string(), text)].into(),
        ..Default::default()
    };
    json!(write(folder, groups).rules_off["1,1"])
}

#[test]
fn a_part_that_is_drawn_again_is_as_in_a_ground_that_is_all_drawn() {
    let folder = scene::project(false);
    let count = scene::SIZE.1 as usize / SQUARE;
    let mut wrong = Vec::new();
    for (what, all, change) in CHANGES {
        // Each starts from the same map.
        let mut scene = Scene::new(&folder);
        scene.given(&folder);
        change(&mut scene, &folder);
        let (drawn, difference) = as_a_new_one(&folder, &scene);
        if let Some(difference) = difference {
            wrong.push(format!("{what}: {difference}"));
        }
        if drawn.is_empty() || (drawn == (0..count)) != all {
            wrong.push(format!("{what}: {drawn:?} was drawn"));
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// One change after another, so that what a part leaves behind is drawn on again.
#[test]
fn a_ground_with_holes_stays_right_through_many_changes() {
    let folder = scene::project(true);
    let mut scene = Scene::new(&folder);
    scene.given(&folder);
    for (_, _, change) in CHANGES {
        change(&mut scene, &folder);
        scene.given(&folder);
    }
    let found = scene.given(&folder);
    for name in [GROUND_FILE, RECORD_FILE] {
        fs::remove_file(folder.join(name)).unwrap();
    }
    assert_eq!(difference(&found, &scene.given(&folder)), None);
}

#[test]
fn an_unchanged_project_is_not_drawn_again() {
    let folder = scene::project(false);
    let scene = Scene::new(&folder);
    let first = scene.given(&folder);
    let stamp = || crate::file_stamp(folder.join(GROUND_FILE)).unwrap();
    let before = stamp();
    assert_eq!(difference(&scene.given(&folder), &first), None);
    assert_eq!(stamp(), before);
}

#[test]
fn a_picture_that_is_not_the_one_that_was_written_is_not_copied_from() {
    let folder = scene::project(false);
    let mut scene = Scene::new(&folder);
    scene.given(&folder);
    let path = folder.join(GROUND_FILE);
    let moved = |scene: &mut Scene, x: u32| scene.marks["marks"][1]["x"] = json!(x);
    // The record knows the damaged file, as if it was damaged while it was written.
    let bytes = fs::read(&path).unwrap();
    fs::write(&path, &bytes[..bytes.len() / 2]).unwrap();
    let record = Record {
        rows: rows(&folder),
        written: stamp(&path).unwrap(),
    };
    let json = serde_json::to_vec(&record).unwrap();
    fs::write(folder.join(RECORD_FILE), json).unwrap();
    moved(&mut scene, 640);
    assert_eq!(as_a_new_one(&folder, &scene).1, None);

    // One that something else wrote is drawn over.
    image::RgbImage::new(scene::SIZE.0, scene::SIZE.1)
        .save(&path)
        .unwrap();
    moved(&mut scene, 660);
    assert_eq!(as_a_new_one(&folder, &scene).1, None);
}

/// Counts how often it is asked, and is cancelled in the middle.
struct Stops<'a>(&'a Cancel);

impl Layer for Stops<'_> {
    fn key(&self, _: &mut Keys) -> Result<(), String> {
        Ok(())
    }

    fn draw(&self, ground: &mut Ground, _: &Cancel) -> Result<(), String> {
        ground.pixels.fill(1);
        self.0 .0.store(true, Ordering::SeqCst);
        Ok(())
    }
}

#[test]
fn a_cancel_in_the_middle_leaves_the_last_picture_and_nothing_beside_it() {
    let folder = scene::project(false);
    let scene = Scene::new(&folder);
    let first = scene.given(&folder);
    let files = || {
        let entries = fs::read_dir(&folder).unwrap();
        let mut names: Vec<_> = entries.map(|entry| entry.unwrap().file_name()).collect();
        names.sort();
        names
    };
    let (before, there) = (fs::read(folder.join(GROUND_FILE)).unwrap(), files());
    let cancel = Cancel::default();
    let layers: [Box<dyn Layer + '_>; 1] = [Box::new(Stops(&cancel))];
    let opts = tiles::opts();
    let Err(error) = apply(opts, &layers, &folder, false, &folder, &cancel) else {
        panic!("it went on");
    };
    assert_eq!(error, "run was cancelled");
    assert!(fs::read(folder.join(GROUND_FILE)).unwrap() == before);
    assert_eq!(files(), there);
    assert_eq!(difference(&scene.given(&folder), &first), None);
}

#[test]
fn the_picture_that_is_written_is_refused_as_the_authors_own() {
    let folder = scene::project(false);
    let scene = Scene::new(&folder);
    scene.given(&folder);
    let mut opts = tiles::opts();
    opts.maintexture = GROUND_FILE.into();
    let made = Made {
        vent_mark: serde_json::from_value(scene.marks.clone()).unwrap(),
        ..crate::mip_levels::tests::nothing()
    };
    let error = prepare(opts, made, &folder, &Cancel::default()).unwrap_err();
    assert!(error.contains("Choose your own file"), "{error}");
}

#[cfg(unix)]
#[test]
fn a_link_where_the_ground_is_written_is_replaced() {
    use crate::project_files::links::Outside;
    let folder = scene::project(false);
    let outside = Outside::new();
    outside.link(&folder, &[GROUND_FILE, RECORD_FILE]);
    Scene::new(&folder).given(&folder);
    outside.is_replaced(&folder, &[GROUND_FILE, RECORD_FILE]);
}
