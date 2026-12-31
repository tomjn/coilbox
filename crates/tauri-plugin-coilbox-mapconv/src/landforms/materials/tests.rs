use std::fs;
use std::path::Path;

use image::RgbImage;
use serde::Deserialize;
use serde_json::{json, Value};

use super::*;
use crate::ground_paint::tests::{apply, bare, materials, of, painted, placed, project, square};
use crate::ground_pass::GROUND_FILE;
use crate::ground_picture::Ground;
use crate::mip_levels::tests::nothing;
use crate::patch_ground::{Placed, HEIGHT_FILE, RECORD_FILE};
use crate::splat::{self, Over};
use crate::strokes::Strokes;
use crate::tile_ground::tests as tiles;
use crate::{prepare, Made};

/// What the view is tested with too.
const CASES: &str = include_str!("../../../../../shared/landforms.json");

#[test]
fn the_shared_cases_have_the_amounts_they_should() {
    #[derive(Deserialize)]
    struct Case {
        name: String,
        order: Vec<String>,
        landforms: Vec<Landform>,
        values: Vec<(usize, usize, Vec<u8>)>,
    }
    let all: Value = serde_json::from_str(CASES).unwrap();
    let cases: Vec<Case> = serde_json::from_value(all["amounts"].clone()).unwrap();
    assert!(cases.len() > 10);
    for case in cases {
        let list = case
            .order
            .iter()
            .map(|id| json!({ "id": id, "picture": "p", "tileSize": 64, "angle": 0 }));
        let list: Vec<Material> = serde_json::from_value(list.collect()).unwrap();
        let planes: Vec<&Material> = list.iter().collect();
        let cancel = Cancel::default();
        let made = Materials::new(&case.landforms, &planes, (256, 256), &cancel).unwrap();
        for (x, z, want) in case.values {
            let place = (z / PAINT_SIDE, x / PAINT_SIDE);
            let square = made.square(place, &cancel).unwrap();
            let at = z % PAINT_SIDE * PAINT_SIDE + x % PAINT_SIDE;
            for (n, want) in want.into_iter().enumerate() {
                let found = square.get(n * PLANE + at).copied().unwrap_or(0);
                assert!(
                    found.abs_diff(want) <= 1,
                    "{}: {found} is not {want} at {x}, {z} of {}",
                    case.name,
                    case.order[n]
                );
            }
        }
    }
}

#[test]
fn what_the_paint_leaves_goes_to_what_is_under_it() {
    let square = |planes: &[u8]| -> Vec<u8> {
        let planes = planes.iter();
        planes.flat_map(|&amount| vec![amount; PLANE]).collect()
    };
    for (paint, planes, under, all) in [
        (&[100][..], 2, &[255][..], &[100, 0, 155][..]),
        (&[255], 1, &[200], &[255, 0]),
        (&[55, 100], 2, &[128, 127], &[55, 100, 50, 50]),
        (&[], 0, &[9], &[9]),
        // A plane past the last with a material covers it too, as in the view.
        (&[55, 100], 1, &[255], &[55, 100]),
        (&[254], 1, &[128, 127], &[254, 1, 0]),
    ] {
        assert_eq!(
            below(square(paint), planes, &square(under)),
            square(all),
            "{paint:?} over {under:?}"
        );
    }
}

/// A path from west to east across the map, 64 elmos wide and with sides of 32.
fn road(z: f64) -> Value {
    json!({
        "id": "p", "kind": "path", "curved": false, "mode": "none",
        "points": [{ "x": 0, "z": z, "height": 30 }, { "x": 1024, "z": z, "height": 30 }],
        "amount": 0, "height": 0, "width": 64, "side": 32,
        "rough": { "strength": 0, "size": 64, "seed": 1 },
        "material": "sand", "sideMaterial": "rock",
    })
}

/// One from north to south across the road, with no material.
fn ramp() -> Value {
    json!({
        "id": "r", "kind": "ramp", "width": 64, "side": 0, "runIn": 0, "runOut": 0,
        "from": { "x": 512, "z": 100, "height": 10 }, "to": { "x": 512, "z": 500, "height": 40 },
    })
}

fn with(folder: &Path, landforms: Value, strokes: Strokes) -> Placed {
    Placed {
        landforms: serde_json::from_value(landforms).unwrap(),
        ..placed(folder, strokes)
    }
}

fn compiled(placed: &Placed) -> RgbImage {
    let mut opts = tiles::opts();
    (opts.minh, opts.maxh) = (Some(0.0), Some(100.0));
    let out = apply(placed, opts).unwrap();
    let path = Path::new(&placed.folder).join(out.maintexture);
    image::open(path).unwrap().into_rgb8()
}

#[test]
fn a_path_that_leaves_the_ground_writes_the_picture_and_needs_no_heights() {
    let folder = project();
    let over = with(&folder, json!([road(302.0)]), Strokes::default());
    let mut opts = tiles::opts();
    (opts.heightmap, opts.minh, opts.maxh) = (None, None, None);
    let made = Made {
        metal_image: None,
        vent_mark: None,
        height_convert: None,
        tiles: None,
        patches: Some(over),
        materials: None,
        look: None,
        rooms: None,
    };
    let out = prepare(opts, made, &folder, &Cancel::default()).unwrap();
    assert_eq!(Path::new(&out.maintexture), folder.join(GROUND_FILE));
    assert_eq!(out.heightmap, None);
    assert!(!folder.join(HEIGHT_FILE).exists());
    let ground = image::open(out.maintexture).unwrap().into_rgb8();
    let own = bare(&folder);
    for x in (0..1024).step_by(5) {
        assert_eq!(ground.get_pixel(x, 302).0, of(10, x, 302));
        assert_eq!(ground.get_pixel(x, 200), own.get_pixel(x, 200));
    }
    // At 36 elmos there are 244 of 255 of the sides, and the ground's own blue is far below.
    assert!(ground.get_pixel(100, 338)[2] > 180);
}

#[test]
fn one_with_no_material_or_one_that_is_not_listed_is_as_before() {
    let folder = project();
    let mut plain = road(302.0);
    for field in ["material", "sideMaterial"] {
        plain[field] = json!("gone");
    }
    let over = with(&folder, json!([plain]), Strokes::default());
    assert!(over.is_empty());
    let out = apply(&over, tiles::opts()).unwrap();
    let want = prepare(tiles::opts(), nothing(), &folder, &Cancel::default()).unwrap();
    assert_eq!(format!("{out:?}"), format!("{want:?}"));

    plain["mode"] = json!("follow");
    let over = with(&folder, json!([plain, ramp()]), Strokes::default());
    assert_eq!(compiled(&over), bare(&folder));
    assert!(folder.join(HEIGHT_FILE).exists() && !folder.join(GROUND_FILE).exists());
    let record = fs::read_to_string(folder.join(RECORD_FILE)).unwrap();
    assert!(!record.contains("made_of") && !record.contains("aterial"));
}

#[test]
fn a_plain_ramp_over_a_road_is_plain_and_one_under_it_is_not_seen() {
    let folder = project();
    let own = bare(&folder);
    let over = with(&folder, json!([road(302.0), ramp()]), Strokes::default());
    let ground = compiled(&over);
    assert_eq!(ground.get_pixel(512, 302), own.get_pixel(512, 302));
    assert_eq!(ground.get_pixel(300, 302).0, of(10, 300, 302));
    let under = with(&folder, json!([ramp(), road(302.0)]), Strokes::default());
    assert_eq!(compiled(&under).get_pixel(512, 302).0, of(10, 512, 302));
}

#[test]
fn paint_lies_over_a_road() {
    let folder = project();
    // All of the first 256 elmos, and 102 of 255 in the next.
    let amounts = |_: usize, x: usize, _: usize| [255, 102][x / 64];
    let held = painted(&folder, &["rock"], &[("0,0", square(1, amounts))]);
    let ground = compiled(&with(&folder, json!([road(302.0)]), held));
    for x in (0..250).step_by(3) {
        assert_eq!(ground.get_pixel(x, 302).0, of(200, x, 302));
    }
    for x in (262..500).step_by(3) {
        let [red, green, _] = of(10, x, 302);
        // 102 of the blue of 200, and the 153 that are left of that of 10.
        assert_eq!(ground.get_pixel(x, 302).0, [red, green, 86]);
    }
    assert_eq!(ground.get_pixel(700, 302).0, of(10, 700, 302));
}

#[test]
fn the_ground_is_made_again_for_another_material_and_for_a_path_that_moves() {
    let folder = project();
    let own = bare(&folder);
    let run = |list: Value| compiled(&with(&folder, list, Strokes::default()));
    let first = run(json!([road(302.0)]));
    assert_eq!(first.get_pixel(100, 302).0, of(10, 100, 302));
    let moved = run(json!([road(602.0)]));
    assert_eq!(moved.get_pixel(100, 302), own.get_pixel(100, 302));
    assert_eq!(moved.get_pixel(100, 602).0, of(10, 100, 602));
    let mut other = road(602.0);
    other["material"] = json!("rock");
    let rock = run(json!([other]));
    assert_eq!(rock.get_pixel(100, 602).0, of(200, 100, 602));
    other["sideMaterial"] = Value::Null;
    let plain = run(json!([other]));
    assert_eq!(plain.get_pixel(100, 650), own.get_pixel(100, 650));

    // It is not written again for no change.
    let stamp = || crate::file_stamp(folder.join(GROUND_FILE));
    let before = stamp();
    run(json!([other]));
    assert_eq!(stamp(), before);
}

#[test]
fn a_part_of_the_map_has_the_same_road_as_the_whole() {
    let folder = project();
    let mut bend = road(302.0);
    bend["curved"] = json!(true);
    bend["points"] = json!([
        { "x": 60, "z": 200, "height": 0 }, { "x": 520, "z": 700, "height": 0, "width": 90 },
        { "x": 800, "z": 190, "height": 0 },
    ]);
    bend["rough"]["strength"] = json!(24);
    let held = painted(&folder, &["rock"], &[("1,0", square(1, |_, x, _| x as u8))]);
    let over = with(&folder, json!([road(302.0), bend]), held);
    let whole = compiled(&over);
    let all = Ground::new(image::open(folder.join("texture.png")).unwrap());
    for (columns, rows) in [(3..5, 2..5), (0..1, 0..8), (7..8, 1..3)] {
        let mut part = all.part(&columns, &rows);
        over.draw(&mut part, None, None, &Cancel::default())
            .unwrap();
        let part = RgbImage::from_raw(part.size.0, part.size.1, part.pixels.into_vec()).unwrap();
        let (left, top) = (columns.start as u32 * 128, rows.start as u32 * 128);
        for (x, y, pixel) in part.enumerate_pixels() {
            assert_eq!(pixel, whole.get_pixel(x + left, y + top), "{x}, {y}");
        }
    }
}

#[test]
fn ground_detail_follows_a_road_and_the_paint_on_it() {
    let folder = project();
    let map = splat::Heights {
        w: 129,
        h: 129,
        elmos: vec![20.0; 129 * 129],
    };
    let all = json!({ "folder": folder, "list": materials() });
    let all = serde_json::from_value(all).unwrap();
    let landforms: Vec<Landform> = serde_json::from_value(json!([road(302.0)])).unwrap();
    let held = painted(&folder, &["rock"], &[("0,0", square(1, |_, _, _| 255))]);
    let paint = splat::Painted {
        order: held.order,
        squares: held.paint,
    };
    let detail = |painted, landforms| {
        let over = Over {
            tiles: None,
            materials: Some(&all),
            painted,
            landforms,
            rooms: None,
        };
        splat::distribution(&map, over).unwrap()
    };
    let bare = detail(None, &[]);
    let road = detail(None, &landforms);
    // Row 37 is at 300, on the middle, and row 42 at 340, on the sides.
    assert_eq!(road.get_pixel(100, 37).0, [0, 0, 0, 255]);
    assert!(road.get_pixel(100, 42)[0] > 200);
    assert_eq!(road.get_pixel(100, 60), bare.get_pixel(100, 60));
    let over = detail(Some(&paint), &landforms);
    assert_eq!(over.get_pixel(30, 37).0, [255, 0, 0, 0]);
    assert_eq!(over.get_pixel(100, 37).0, [0, 0, 0, 255]);
}

#[test]
fn a_road_that_cannot_be_worked_out_is_named() {
    let folder = project();
    let mut far = road(302.0);
    far["points"][1]["x"] = json!(1.0e12);
    let over = with(&folder, json!([far]), Strokes::default());
    let error = apply(&over, tiles::opts()).unwrap_err();
    assert_eq!(error, "Path 1 is too large to work out.");
    let over = with(&folder, json!([road(302.0)]), Strokes::default());
    fs::remove_file(folder.join(".materials/rock.png")).unwrap();
    let error = apply(&over, tiles::opts()).unwrap_err();
    assert!(error.contains("rock"), "{error}");
}
