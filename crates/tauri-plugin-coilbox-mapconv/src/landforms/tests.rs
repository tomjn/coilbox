use std::collections::BTreeMap;
use std::path::Path;
use std::time::Instant;

use image::{ImageBuffer, Luma};
use serde_json::{json, Value};

use super::*;
use crate::mip_levels;
use crate::patch_ground::HEIGHT_FILE;
use crate::sidecar::CompileOpts;
use crate::tile_ground::{height_of, tests as tiles};
use crate::{prepare, Made};

/// What the view is tested with too.
const CASES: &str = include_str!("../../../../shared/landforms.json");

fn read(list: Value) -> Vec<Landform> {
    serde_json::from_value(list).unwrap()
}

fn laid(list: &[Landform], side: usize, word: u16) -> Result<Vec<u16>, String> {
    let mut words = vec![word; side * side];
    let size = (side, side);
    lay(list, &mut words, size, (-200.0, 200.0), &Cancel::default())?;
    Ok(words)
}

fn path(points: &[(f64, f64)], mode: &str, amount: f64) -> Value {
    let points: Vec<Value> = points
        .iter()
        .map(|&(x, z)| json!({ "x": x, "z": z, "height": 20 }))
        .collect();
    json!({
        "id": "p", "kind": "path", "curved": false, "mode": mode, "points": points,
        "amount": amount, "height": 0, "width": 48, "side": 32,
        "rough": { "strength": 0, "size": 64, "seed": 1 },
    })
}

#[test]
fn the_shared_cases_have_the_words_they_should() {
    #[derive(Deserialize)]
    struct Noise {
        s: f64,
        a: f64,
        size: f64,
        seed: f64,
        noise: f64,
    }
    #[derive(Deserialize)]
    struct Case {
        name: String,
        columns: usize,
        rows: usize,
        range: (f64, f64),
        word: u16,
        #[serde(default)]
        step: u16,
        landforms: Vec<Landform>,
        words: Vec<(usize, usize, u16)>,
    }
    #[derive(Deserialize)]
    struct Cases {
        noise: Vec<Noise>,
        cases: Vec<Case>,
    }
    let Cases { noise, cases } = serde_json::from_str(CASES).unwrap();
    for one in noise {
        let (size, seed) = (one.size, one.seed);
        let rough = Rough {
            strength: 1.0,
            size,
            seed,
        };
        let found = edge_noise(one.s, one.a, rough);
        assert!((found - one.noise).abs() < 1e-9, "{found} at {}", one.s);
    }
    for case in cases {
        let size = (case.columns, case.rows);
        let mut words: Vec<u16> = (0..case.columns * case.rows)
            .map(|at| case.word + (at % case.columns) as u16 * case.step)
            .collect();
        lay(
            &case.landforms,
            &mut words,
            size,
            case.range,
            &Cancel::default(),
        )
        .unwrap();
        for (x, z, word) in case.words {
            let found = words[z * case.columns + x];
            assert!(
                found.abs_diff(word) <= 1,
                "{}: {found} is not {word} at {x}, {z}",
                case.name
            );
        }
    }
}

#[test]
fn a_curve_goes_as_the_contract_has_it() {
    let places = [
        (-100.0, 0.0),
        (0.0, 0.0),
        (100.0, 0.0),
        (100.0, 100.0),
        (100.0, 200.0),
    ];
    let halfway = |n: usize| on_curve(std::array::from_fn(|i| places[n + i]), 0.5);
    assert_eq!(halfway(0), (56.25, -6.25));
    assert_eq!(halfway(1), (106.25, 43.75));
}

#[test]
fn numbers_that_cannot_be_used_are_refused_by_the_name_or_the_place() {
    let good = path(&[(0.0, 0.0), (100.0, 0.0)], "change", 5.0);
    let broken = |field: &str, value: Value| {
        let mut one = good.clone();
        *one.pointer_mut(field).unwrap() = value;
        check(&read(json!([good, one]))).unwrap_err()
    };
    for (field, value) in [
        ("/width", json!(0)),
        ("/width", json!(-4)),
        ("/side", json!(-1)),
        ("/rough/size", json!(0)),
        ("/rough/strength", json!(-1)),
    ] {
        assert!(broken(field, value).starts_with("Path 2 "), "{field}");
    }
    let mut list = read(json!([good]));
    list[0].width = f64::NAN;
    assert!(check(&list).unwrap_err().starts_with("Path 1 "));
    list[0].name = Some("Pfad 7".to_string());
    assert!(check(&list).unwrap_err().starts_with("Pfad 7 "));
    let ramp = |bank: f64| {
        let end = |x| json!({ "x": x, "z": 0, "height": x });
        check(&read(json!([{
            "id": "r", "kind": "ramp", "from": end(0), "to": end(100), "width": 64,
            "side": 0, "runIn": 0, "runOut": 0, "bank": bank,
        }])))
    };
    assert!(ramp(1.5).is_ok());
    assert!(ramp(0.0).unwrap_err().starts_with("Ramp 1 "));
    let mut list = read(json!([good]));
    list[0].side = f64::INFINITY;
    assert!(laid(&list, 17, 0).is_err());
}

#[test]
fn what_would_take_minutes_is_refused() {
    // Too far for its pieces to be held.
    let far = path(&[(0.0, 0.0), (1.0e12, 0.0)], "change", 5.0);
    let error = laid(&read(json!([far])), 17, 0).unwrap_err();
    assert_eq!(error, "Path 1 is too large to work out.");
    // Too far apart to measure.
    let apart = path(&[(-1.0e308, 0.0), (1.0e308, 0.0)], "change", 5.0);
    assert!(laid(&read(json!([apart])), 17, 0).is_err());
    // So wide that each of its pieces looks at all of the map.
    let zigzag: Vec<(f64, f64)> = (0..100)
        .map(|n| (f64::from(n % 2) * 16384.0, 0.0))
        .collect();
    let mut wide = path(&zigzag, "change", 5.0);
    wide["width"] = json!(1.0e6);
    let error = laid(&read(json!([wide])), 2049, 0).unwrap_err();
    assert_eq!(error, "Path 1 is too large to work out.");
}

/// A level map of 65 samples a side at 20 elmos, from -200 to 200.
fn project() -> (std::path::PathBuf, CompileOpts) {
    let folder = tiles::project();
    let word = (220.0 / 400.0 * 65535.0_f64).round() as u16;
    ImageBuffer::<Luma<u16>, _>::from_pixel(129, 129, Luma([word]))
        .save(folder.join("heightmap.png"))
        .unwrap();
    let mut opts = tiles::opts();
    (opts.minh, opts.maxh) = (Some(-200.0), Some(200.0));
    (folder, opts)
}

fn made(folder: &Path, list: Value) -> Made {
    Made {
        metal_image: None,
        vent_mark: None,
        height_convert: Some(serde_json::from_value(json!({ "folder": folder })).unwrap()),
        tiles: None,
        patches: Some(
            serde_json::from_value(json!({ "folder": folder, "patches": [], "landforms": list }))
                .unwrap(),
        ),
        materials: None,
        look: None,
        rooms: None,
    }
}

fn run(folder: &Path, opts: CompileOpts, made: Made) -> Result<CompileOpts, String> {
    prepare(opts, made, folder, &Cancel::default())
}

/// The height at a sample of the heightmap that `out` names.
fn height_at(out: &CompileOpts, (x, z): (u32, u32)) -> f64 {
    let words = image::open(out.heightmap.as_ref().unwrap())
        .unwrap()
        .into_luma16();
    let range = (out.minh.unwrap(), out.maxh.unwrap());
    height_of(words.get_pixel(x, z)[0], range)
}

#[track_caller]
fn near(found: f64, wanted: f64) {
    assert!((found - wanted).abs() < 0.01, "{found} is not {wanted}");
}

fn files(folder: &Path) -> BTreeMap<String, Vec<u8>> {
    std::fs::read_dir(folder)
        .unwrap()
        .map(Result::unwrap)
        .filter(|entry| entry.file_type().unwrap().is_file())
        .map(|entry| {
            let name = entry.file_name().into_string().unwrap();
            (name, std::fs::read(entry.path()).unwrap())
        })
        .collect()
}

#[test]
fn a_map_with_no_landforms_is_as_before() {
    let folder = tiles::project();
    let plain = Made {
        patches: None,
        ..made(&folder, json!([]))
    };
    let opts = run(&folder, tiles::opts(), plain).unwrap();
    let before = files(&folder);
    let found = run(&folder, tiles::opts(), made(&folder, json!([]))).unwrap();
    assert_eq!(format!("{found:?}"), format!("{opts:?}"));
    assert_eq!(files(&folder), before);
}

#[test]
fn landforms_alone_change_the_heightmap_and_a_changed_one_makes_it_again() {
    let (folder, opts) = project();
    let lower = |amount: f64| json!([path(&[(0.0, 0.0), (400.0, 0.0)], "change", amount)]);
    let out = run(&folder, opts.clone(), made(&folder, lower(-30.0))).unwrap();
    assert_eq!(
        Path::new(out.heightmap.as_ref().unwrap()),
        folder.join(HEIGHT_FILE)
    );
    assert!(out.noclamp);
    assert!(!folder.join(crate::ground_pass::GROUND_FILE).exists());
    near(height_at(&out, (0, 0)), -10.0);
    near(height_at(&out, (0, 100)), 20.0);
    let out = run(&folder, opts, made(&folder, lower(-60.0))).unwrap();
    near(height_at(&out, (0, 0)), -40.0);
}

#[test]
fn a_ramp_goes_over_a_stroke() {
    let (folder, opts) = project();
    let values: Vec<u8> = (0..4096)
        .flat_map(|_| (30 * 64_i32).to_le_bytes())
        .collect();
    let text = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, values);
    let written = crate::strokes::write(
        &folder,
        &crate::strokes::Groups {
            heights: [("0,0".to_string(), text)].into(),
            ..Default::default()
        },
    )
    .unwrap();
    let name = written.heights["0,0"].clone().unwrap();
    let ramp = json!([{
        "id": "r", "kind": "ramp",
        "from": { "x": 0, "z": 0, "height": 0 }, "to": { "x": 256, "z": 0, "height": 100 },
        "width": 64, "side": 0, "runIn": 0, "runOut": 0,
    }]);
    let mut made = made(&folder, ramp);
    made.patches.as_mut().unwrap().strokes =
        Some(serde_json::from_value(json!({ "heights": { "0,0": name } })).unwrap());
    let out = run(&folder, opts, made).unwrap();
    // The ramp's own height, and not 30 over it.
    near(height_at(&out, (16, 0)), 50.0);
    // Beside it the stroke is there.
    near(height_at(&out, (16, 20)), 50.0);
    near(height_at(&out, (100, 100)), 20.0);
}

#[test]
fn a_ramp_out_of_the_water_takes_the_painted_sea_floor_with_it() {
    let folder = tiles::project();
    let sea = crate::sea_floor::tests::lava();
    let picture = |height: f64, list: Value| {
        let word = (height / 100.0 * 65535.0).round() as u16;
        ImageBuffer::<Luma<u16>, _>::from_pixel(129, 129, Luma([word]))
            .save(folder.join("heightmap.png"))
            .unwrap();
        let mut opts = tiles::opts();
        (opts.minh, opts.maxh) = (Some(-50.0), Some(50.0));
        let mut made = made(&folder, list);
        made.look =
            Some(serde_json::from_value(json!({ "folder": folder, "seaFloor": &sea })).unwrap());
        let out = run(&folder, opts, made).unwrap();
        image::open(out.maintexture).unwrap().into_rgb8()
    };
    // From -50 to 50 elmos, so 20 is under the water and 80 is over it.
    let (under, over) = (picture(20.0, json!([])), picture(80.0, json!([])));
    assert_ne!(under.get_pixel(100, 100), over.get_pixel(100, 100));
    let ramp = json!([{
        "id": "r", "kind": "ramp",
        "from": { "x": 0, "z": 100, "height": 30 }, "to": { "x": 300, "z": 100, "height": 30 },
        "width": 128, "side": 0, "runIn": 0, "runOut": 0,
    }]);
    let lifted = picture(20.0, ramp);
    assert_eq!(lifted.get_pixel(100, 100), over.get_pixel(100, 100));
    assert_eq!(lifted.get_pixel(700, 700), under.get_pixel(700, 700));
}

#[test]
fn a_map_with_no_heightmap_has_its_ramps_on_level_ground() {
    let (folder, mut opts) = project();
    opts.heightmap = None;
    let list = json!([path(&[(0.0, 0.0), (400.0, 0.0)], "level", 0.0)]);
    let level = |list| Made {
        height_convert: None,
        ..made(&folder, list)
    };
    let out = run(&folder, opts.clone(), level(list.clone())).unwrap();
    near(height_at(&out, (0, 0)), 0.0);
    near(height_at(&out, (100, 100)), -200.0);
    opts.minh = None;
    let error = run(&folder, opts, level(list)).unwrap_err();
    assert!(error.contains("Min height"), "{error}");
}

#[test]
fn a_height_that_is_missing_is_named_alone() {
    let (folder, opts) = project();
    let list = json!([path(&[(0.0, 0.0), (400.0, 0.0)], "level", 0.0)]);
    let refused = |opts: CompileOpts| run(&folder, opts, made(&folder, list.clone())).unwrap_err();
    let mut no_max = opts.clone();
    no_max.maxh = None;
    assert_eq!(refused(no_max), "A ramp or a path needs a Max height.");
    let mut none = opts;
    (none.minh, none.maxh) = (None, None);
    assert_eq!(
        refused(none),
        "A ramp or a path needs a Min height and a Max height."
    );
}

/// Run in a release build to see how long a path across a 32 by 32 map takes.
#[test]
#[ignore = "needs a release build for its time to mean anything"]
fn how_long_a_path_across_a_32_by_32_map_takes() {
    let across = path(&[(0.0, 0.0), (16384.0, 16384.0)], "change", 5.0);
    for (name, strength, width) in [
        ("plain", 0, 48),
        ("rough", 16, 48),
        ("wide", 0, 512),
        ("all of the map", 0, 100_000),
    ] {
        let mut one = across.clone();
        one["rough"]["strength"] = json!(strength);
        one["width"] = json!(width);
        let list = read(json!([one]));
        let started = Instant::now();
        laid(&list, 2049, 30000).unwrap();
        println!("{name}: {:?}", started.elapsed());
    }
}

#[test]
fn ground_added_beside_an_edge_gets_a_path_that_crosses_it_once() {
    let (folder, _) = project();
    // Across the east edge of the map, 1024 elmos along.
    let across = json!([path(&[(900.0, 80.0), (1200.0, 80.0)], "change", 30.0)]);
    let map_with = |landforms: &Value| -> crate::resize::Map {
        serde_json::from_value(json!({
            "folder": folder, "texture": folder.join("texture.png"),
            "heightmap": folder.join("heightmap.png"), "minHeight": -200, "maxHeight": 200,
            "noclamp": true,
            "patches": { "folder": folder, "patches": [], "landforms": landforms },
        }))
        .unwrap()
    };
    // Its height is suggested from the ground that it starts from.
    let suggested = |landforms| crate::resize::suggest(&map_with(landforms)).unwrap();
    assert_eq!(suggested(&across), suggested(&json!([])));
    let grown = |landforms: &Value| {
        let map = map_with(landforms);
        let change = serde_json::from_value(json!({
            "add": { "west": 0, "east": 2, "north": 0, "south": 0 },
            "ground": {
                "west": { "height": 0, "colour": [1, 1, 1] },
                "east": { "height": 90, "colour": [1, 1, 1] },
                "north": { "height": 0, "colour": [1, 1, 1] },
                "south": { "height": 0, "colour": [1, 1, 1] },
            },
            "ease": 256, "others": {},
        }))
        .unwrap();
        let out = crate::resize::write(&map, &change, &Cancel::default(), &|_| {}).unwrap();
        let words = image::open(&out.files[&crate::resize::Kind::Heightmap])
            .unwrap()
            .into_luma16();
        let size = (words.width() as usize, words.height() as usize);
        (words.into_raw(), size, (out.min_height, out.max_height))
    };
    let (plain, plain_size, plain_range) = grown(&json!([]));
    let (under, size, range) = grown(&across);
    // With the path deleted there is no trace of it on the new ground.
    assert_eq!((size, range), (plain_size, plain_range));
    assert_eq!(under, plain);
    // What Compile then makes of it has the amount once.
    let mut words = under.clone();
    lay(&read(across), &mut words, size, range, &Cancel::default()).unwrap();
    for x in [127, 129, 140] {
        let at = 10 * size.0 + x;
        near(
            height_of(words[at], range) - height_of(under[at], range),
            30.0,
        );
    }
}

#[test]
fn the_smaller_pictures_change_only_under_a_path_with_a_material() {
    let (folder, opts) = project();
    let opts = mip_levels::tests::given(&folder, opts);
    std::fs::create_dir(folder.join(".materials")).unwrap();
    image::RgbImage::from_pixel(8, 8, image::Rgb([200, 10, 10]))
        .save(folder.join(".materials/sand.png"))
        .unwrap();
    let mut road = path(&[(100.0, 300.0), (600.0, 700.0)], "change", 0.0);
    road["material"] = json!("sand");
    let mut made = made(&folder, json!([road]));
    let materials = json!([{ "id": "sand", "picture": ".materials/sand.png", "tileSize": 8,
                             "angle": 0, "detail": "shore" }]);
    made.patches.as_mut().unwrap().materials = serde_json::from_value(materials).unwrap();
    let out = run(&folder, opts.clone(), made).unwrap();
    mip_levels::tests::follow_the_ground(&folder, &opts, &out);
}
