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

/// Leaves only one kind of thing on the ground, because each counts the heights itself, and what
/// one leaves out would not show where another counts it.
fn alone(folder: &Path, layer: &str) -> Scene {
    let mut scene = Scene::new(folder);
    for mip in ["mip1", "mip2", "mip3"] {
        scene.opts[mip] = Value::Null;
    }
    scene.opts["noclamp"] = json!(true);
    // These raise the ground, and only what lies on it is wanted.
    for field in ["heights", "low", "high"] {
        scene.patches["patches"][0][field] = Value::Null;
    }
    scene.patches["landforms"] = json!([]);
    let floor = scene.look.clone();
    let all = [
        ("rules", &mut scene.materials),
        ("tiles", &mut scene.tiles),
        ("sea floor", &mut scene.look),
        ("patches", &mut scene.patches),
        ("marks", &mut scene.marks),
    ];
    for (name, one) in all {
        if !layer.starts_with(name) {
            *one = Value::Null;
        }
    }
    if layer == "tiles on a painted floor" {
        scene.look = floor;
    }
    scene
}

/// Ground a little under the water, with a line of samples across the map that is over it.
fn ridge(folder: &Path, line: Option<u32>) {
    use image::Luma;
    crate::heightmap::Words::from_fn(scene::SIZE.0 / 8 + 1, scene::SIZE.1 / 8 + 1, |x, z| {
        Luma([if Some(z) == line {
            40_000
        } else {
            20_000 + (x * 40 + z * 13) as u16
        }])
    })
    .save(folder.join("heightmap.png"))
    .unwrap();
}

#[test]
fn heights_that_change_beside_a_row_reach_each_layer_in_it() {
    let folder = scene::project(false);
    let layers = [
        "rules",
        "tiles",
        "tiles on a painted floor",
        "sea floor",
        "patches",
        "marks",
    ];
    let mut wrong = Vec::new();
    for layer in layers {
        let mut scene = alone(&folder, layer);
        // On the side between two rows of squares, for what lies on both.
        if layer.starts_with("tiles") {
            scene.tiles["tiles"] = json!([
                { "id": "a", "set": "demo", "tile": "bay", "x": 256, "z": 896, "height": 30 },
                { "id": "b", "set": "demo", "tile": "flat", "x": 256, "z": 768, "height": 0 },
                { "id": "c", "set": "demo", "tile": "flat", "x": 384, "z": 1024, "height": 0 },
            ]);
        }
        if layer == "marks" {
            scene.marks["marks"][0]["z"] = json!(1024);
        }
        // The sample 128 is on that side. The others are up to 6 samples from it.
        for line in [122, 125, 127, 128, 129, 131, 134] {
            ridge(&folder, None);
            scene.given(&folder);
            ridge(&folder, Some(line));
            let (drawn, difference) = as_a_new_one(&folder, &scene);
            if let Some(difference) = difference {
                wrong.push(format!("{layer} at {line}: {difference}"));
            }
            if drawn.is_empty() || drawn.len() == rows(&folder).len() {
                wrong.push(format!("{layer} at {line}: {drawn:?} was drawn"));
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

#[test]
fn a_tile_that_moves_changes_the_joins_of_the_rows_beside_it() {
    let folder = scene::project(false);
    let mut scene = alone(&folder, "tiles");
    let tiles = |x: u32| {
        json!([
            { "id": "a", "set": "demo", "tile": "hill", "x": 256, "z": 512, "height": 5 },
            { "id": "b", "set": "demo", "tile": "flat", "x": x, "z": 768, "height": 0 },
            { "id": "c", "set": "demo", "tile": "hill", "x": 256, "z": 896, "height": 5 },
        ])
    };
    scene.tiles["paint"] = Value::Null;
    scene.tiles["tiles"] = tiles(256);
    scene.given(&folder);
    scene.tiles["tiles"] = tiles(384);
    let (drawn, difference) = as_a_new_one(&folder, &scene);
    assert_eq!((drawn, difference), (5..8, None));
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

/// Nothing on the map has changed, and the file has the size and the time that the record knows.
#[test]
fn a_damaged_picture_of_an_unchanged_project_is_drawn_again() {
    let folder = scene::project(false);
    let scene = Scene::new(&folder);
    let first = scene.given(&folder);
    let path = folder.join(GROUND_FILE);
    let before = stamp(&path).unwrap();
    let time = fs::metadata(&path).unwrap().modified().unwrap();
    let mut bytes = fs::read(&path).unwrap();
    let middle = bytes.len() / 2;
    bytes[middle..].fill(0);
    fs::write(&path, &bytes).unwrap();
    let file = fs::File::options().write(true).open(&path).unwrap();
    file.set_modified(time).unwrap();
    assert_eq!(stamp(&path).unwrap(), before);
    assert!(crate::open_image(&path).is_err());

    assert_eq!(difference(&scene.given(&folder), &first), None);
    assert!(crate::open_image(&path).is_ok());
}

/// A layer on one row of squares, which is cancelled while it is drawn.
struct Stops<'a> {
    cancel: Option<&'a Cancel>,
    colour: u8,
}

impl Layer for Stops<'_> {
    fn key(&self, keys: &mut Keys) -> Result<(), String> {
        keys.between(640.0, 768.0, &self.colour)
    }

    fn draw(&self, ground: &mut Ground, _: &Cancel) -> Result<(), String> {
        ground.pixels.fill(self.colour);
        if let Some(cancel) = self.cancel {
            cancel.0.store(true, Ordering::SeqCst);
        }
        Ok(())
    }
}

#[test]
fn a_cancel_in_the_middle_leaves_the_last_picture_and_nothing_beside_it() {
    let folder = scene::project(false);
    let files = || {
        let entries = fs::read_dir(&folder).unwrap();
        let mut names: Vec<_> = entries.map(|entry| entry.unwrap().file_name()).collect();
        names.sort();
        names
    };
    let run = |colour: u8, stops: bool| {
        let cancel = Cancel::default();
        let layers: [Box<dyn Layer + '_>; 1] = [Box::new(Stops {
            cancel: stops.then_some(&cancel),
            colour,
        })];
        let opts = tiles::opts();
        let done = apply(opts, &layers, &folder, false, &folder, &cancel);
        done.map(|(_, drawn)| drawn.unwrap().ground.pixels.into_vec())
    };
    // While all of it is drawn, there is nothing yet.
    let none = files();
    assert_eq!(run(1, true).unwrap_err(), "run was cancelled");
    assert_eq!(files(), none);
    // While a part of it is, there is the one before.
    run(1, false).unwrap();
    let (before, there) = (fs::read(folder.join(GROUND_FILE)).unwrap(), files());
    assert_eq!(run(2, true).unwrap_err(), "run was cancelled");
    assert!(fs::read(folder.join(GROUND_FILE)).unwrap() == before);
    assert_eq!(files(), there);
    // The next one starts from that.
    let part = run(2, false).unwrap();
    let line = scene::SIZE.0 as usize * 3;
    let rows = |pixels: &[u8], colour: u8| -> Vec<usize> {
        let lines = pixels.chunks_exact(line).enumerate();
        let of_it = lines.filter(|(_, line)| line.iter().all(|&part| part == colour));
        of_it.map(|(row, _)| row).collect()
    };
    assert_eq!(rows(&part, 2), (640..768).collect::<Vec<_>>());
    assert_eq!(rows(&part, 1).len(), scene::SIZE.1 as usize - 128);
    assert_eq!(files(), there);
}

/// Only a plain picture can be read by the row, and any other is drawn on as a whole.
#[test]
fn a_change_on_each_kind_of_picture_is_as_in_a_ground_that_is_all_drawn() {
    use image::DynamicImage;
    let folder = scene::project(false);
    let path = folder.join("texture.png");
    let own = image::open(&path).unwrap();
    let clear = image::RgbaImage::from_fn(scene::SIZE.0, scene::SIZE.1, |x, y| {
        image::Rgba([x as u8, y as u8, 9, 20])
    });
    let kinds: [(&str, DynamicImage); 5] = [
        ("grey", own.to_luma8().into()),
        ("grey with alpha", own.to_luma_alpha8().into()),
        ("16 bits", own.to_rgb16().into()),
        ("solid with alpha", own.to_rgba8().into()),
        ("clear everywhere", clear.into()),
    ];
    for (kind, picture) in kinds {
        picture.save(&path).unwrap();
        let mut scene = Scene::new(&folder);
        scene.given(&folder);
        scene.patches["patches"][1]["x"] = json!(400);
        let (drawn, difference) = as_a_new_one(&folder, &scene);
        assert_eq!((drawn, difference), (12..14, None), "{kind}");
    }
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

/// Any of them would be gone after the compile.
#[test]
fn no_file_that_the_map_is_made_from_is_written_over() {
    let folder = scene::project(false);
    let marks = Scene::new(&folder).marks;
    let own = fs::read(folder.join("heightmap.png")).unwrap();
    fs::write(folder.join(GROUND_FILE), &own).unwrap();
    let marked = || Made {
        vent_mark: serde_json::from_value(marks.clone()).unwrap(),
        ..crate::mip_levels::tests::nothing()
    };
    let run = |opts: &Value, made| {
        let opts = serde_json::from_value(opts.clone()).unwrap();
        prepare(opts, made, &folder, &Cancel::default())
    };
    let refused = |what: &str, opts: &Value, made| {
        let error = run(opts, made).expect_err(what);
        assert!(error.contains("Choose your own file"), "{what}: {error}");
        assert!(fs::read(folder.join(GROUND_FILE)).unwrap() == own, "{what}");
    };
    let opts = json!({
        "maintexture": "texture.png", "outSuffix": "m", "heightmap": "heightmap.png",
        "minh": 0, "maxh": 100,
    });
    let names = [
        "heightmap",
        "metalmap",
        "typemap",
        "minimap",
        "vegmap",
        "shinemap",
        "features",
        "mip1",
        "mip2",
        "mip3",
    ];
    for name in names {
        let mut opts = opts.clone();
        opts[name] = json!(GROUND_FILE);
        refused(name, &opts, marked());
    }

    let mut vent = marked();
    let path = folder.join(GROUND_FILE).to_string_lossy().into_owned();
    vent.vent_mark.as_mut().unwrap().picture = Some(path);
    refused("the picture for vents", &opts, vent);
    let patch = json!({
        "folder": folder,
        "patches": [{ "name": "P", "picture": GROUND_FILE, "x": 500, "z": 500, "sizeX": 40,
                      "sizeZ": 40, "angle": 0, "blend": 0 }],
    });
    let mut patched = marked();
    patched.patches = Some(serde_json::from_value(patch).unwrap());
    refused("the picture of a patch", &opts, patched);

    // Nothing is written there for a map with nothing on its ground.
    let mut bare = opts.clone();
    bare["heightmap"] = json!(GROUND_FILE);
    run(&bare, crate::mip_levels::tests::nothing()).unwrap();
    assert!(fs::read(folder.join(GROUND_FILE)).unwrap() == own);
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
