use image::{Luma, Rgb, RgbImage};
use serde::Deserialize;
use serde_json::json;

use super::*;
use crate::ground_pass::GROUND_FILE;
use crate::patch_ground::{self, HEIGHT_FILE};
use crate::sidecar::CompileOpts;
use crate::test_dir::temp_dir;
use crate::tile_ground::{self, height_of, tests as tiles};
use crate::{prepare, resize, Made};

/// What the view is tested with too.
const CASES: &str = include_str!("../../../../shared/strokes.json");

fn base64_of(values: &[i32]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes_of(values))
}

/// A square with `change` at these places in it, and 0 elsewhere.
fn square(changes: &[(usize, usize, i32)]) -> Vec<i32> {
    let mut values = vec![0; SAMPLES];
    for &(x, z, change) in changes {
        values[z * SIDE + x] = change;
    }
    values
}

/// A square as [`read_to_cache`] tells of it.
fn found(of: Kind, key: &str, bytes: usize) -> ReadSquare {
    let key = key.to_string();
    ReadSquare { of, key, bytes }
}

/// Squares of heights and nothing else.
fn only(heights: Squares) -> Groups {
    Groups {
        heights,
        ..Groups::default()
    }
}

/// Writes these squares to the project and answers what its document would hold.
fn strokes(folder: &Path, squares: &[(&str, Vec<i32>)]) -> Strokes {
    let heights = squares
        .iter()
        .map(|(key, values)| (key.to_string(), base64_of(values)))
        .collect();
    let written = write(folder, &only(heights)).unwrap().heights.into_iter();
    Strokes {
        heights: written
            .filter_map(|(key, name)| Some((key, name?)))
            .collect(),
        ..Strokes::default()
    }
}

/// The whole of square `0,0`, which is the north west 512 elmos, raised by `elmos`.
fn raised(folder: &Path, elmos: i32) -> Strokes {
    strokes(folder, &[("0,0", vec![elmos * 64; SAMPLES])])
}

fn placed(folder: &Path, strokes: Strokes) -> patch_ground::Placed {
    patch_ground::Placed {
        folder: folder.to_string_lossy().into_owned(),
        patches: Vec::new(),
        paint: None,
        strokes: Some(strokes),
        materials: Vec::new(),
        landforms: Vec::new(),
    }
}

fn made(folder: &Path, patches: Option<patch_ground::Placed>) -> Made {
    Made {
        metal_image: None,
        vent_mark: None,
        height_convert: Some(serde_json::from_value(json!({ "folder": folder })).unwrap()),
        tiles: None,
        patches,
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

/// Ground from 0 to 100 elmos that stands at `height` all over.
fn level_at(folder: &Path, height: f64) -> CompileOpts {
    let word = (height / 100.0 * 65535.0).round() as u16;
    Words::from_pixel(129, 129, Luma([word]))
        .save(folder.join("heightmap.png"))
        .unwrap();
    tiles::opts()
}

type Words = image::ImageBuffer<Luma<u16>, Vec<u16>>;

#[test]
fn the_shared_cases_have_the_words_they_should() {
    #[derive(Deserialize)]
    struct Case {
        word: u16,
        change: i32,
        range: (f64, f64),
        result: u16,
    }
    #[derive(Deserialize)]
    struct Map {
        columns: usize,
        rows: usize,
        range: (f64, f64),
        word: u16,
        squares: BTreeMap<String, Vec<(usize, usize, i32)>>,
        words: Vec<(usize, usize, u16)>,
    }
    #[derive(Deserialize)]
    struct Cases {
        cases: Vec<Case>,
        map: Map,
    }
    let Cases { cases, map } = serde_json::from_str(CASES).unwrap();
    for case in cases {
        let found = changed(case.word, case.change, case.range);
        assert_eq!(found, case.result, "{} by {}", case.word, case.change);
    }

    let folder = temp_dir("strokes-shared");
    let squares: Vec<(&str, Vec<i32>)> = map
        .squares
        .iter()
        .map(|(key, changes)| (key.as_str(), square(changes)))
        .collect();
    let mut words = vec![map.word; map.columns * map.rows];
    let size = (map.columns, map.rows);
    strokes(&folder, &squares)
        .lay(&folder, &mut words, size, map.range, &Cancel::default())
        .unwrap();
    let mut wanted = vec![map.word; map.columns * map.rows];
    for (x, z, word) in map.words {
        wanted[z * map.columns + x] = word;
    }
    assert_eq!(words, wanted);
}

#[test]
fn a_square_is_packed_as_the_contract_has_it() {
    let mut values = vec![0; SAMPLES];
    (values[0], values[1]) = (3200, -1);
    let planes = planes(&values);
    let small: Vec<u32> = (0..3)
        .map(|at| u32::from_le_bytes(std::array::from_fn(|p| planes[p * SAMPLES + at])))
        .collect();
    assert_eq!(small, [6400, 6401, 2]);
}

#[test]
fn a_square_is_read_back_with_the_largest_and_smallest_numbers() {
    let folder = temp_dir("strokes-read");
    let mut values: Vec<i32> = (0..SAMPLES as i32)
        .map(|n| n.wrapping_mul(2_654_435))
        .collect();
    values[..4].copy_from_slice(&[i32::MAX, i32::MIN, i32::MIN, i32::MAX]);
    values[SIDE..SIDE + 2].copy_from_slice(&[i32::MIN, i32::MAX]);
    let held = strokes(&folder, &[("3,4", values.clone())]);
    let name = &held.heights["3,4"];
    assert_eq!(name, &name_of(&bytes_of(&values)));
    assert_eq!(read(&folder, name).unwrap(), values);

    let cache = temp_dir("strokes-cache");
    let mut wanted = only(held.heights.clone());
    let missing = &mut wanted.heights;
    missing.insert("0,0".to_string(), "0".repeat(64));
    let seen = read_to_cache(&folder, &wanted, &cache).unwrap();
    assert_eq!(seen.squares, [found(Kind::Heights, "3,4", BYTES)]);
    assert_eq!(seen.damaged.len(), 1);
    assert_eq!(seen.damaged[0].key, "0,0");
    assert!(seen.damaged[0].why.contains("not there"));
    assert_eq!(
        std::fs::read(cache.join(seen.file)).unwrap(),
        bytes_of(&values)
    );
}

#[test]
fn a_square_has_one_name_and_a_changed_file_is_damaged() {
    let folder = temp_dir("strokes-name");
    let values = square(&[(3, 4, 5)]);
    let first = strokes(&folder, &[("0,0", values.clone())]);
    let second = strokes(
        &folder,
        &[("1,1", values.clone()), ("2,2", vec![0; SAMPLES])],
    );
    assert_eq!(first.heights["0,0"], second.heights["1,1"]);
    assert_eq!(
        second.heights.len(),
        1,
        "a square with no change has no file"
    );
    let name = &first.heights["0,0"];
    let path = folder.join(FOLDER).join(file_name(name));
    std::fs::write(&path, encode(&square(&[(3, 4, 6)])).unwrap()).unwrap();
    assert!(read(&folder, name).unwrap_err().contains("damaged"));
    // Writing it again puts it right.
    strokes(&folder, &[("0,0", values.clone())]);
    assert_eq!(read(&folder, name).unwrap(), values);
}

#[test]
fn what_is_not_a_square_or_a_name_is_refused() {
    let folder = temp_dir("strokes-refused");
    let values = base64_of(&square(&[(0, 0, 1)]));
    for key in ["", "1", "1, 2", "-1,0", "01,0", "+1,0", "1,2,3"] {
        let wanted = Squares::from([(key.to_string(), values.clone())]);
        assert!(write(&folder, &only(wanted)).is_err(), "{key}");
    }
    let short = Squares::from([("0,0".to_string(), "AAAA".to_string())]);
    assert!(write(&folder, &only(short)).is_err());
    assert!(!folder.join(FOLDER).exists());
    for name in ["../../secret", &"A".repeat(64), &"a".repeat(63)] {
        let held = Strokes {
            heights: Squares::from([("9,9".to_string(), name.to_string())]),
            ..Strokes::default()
        };
        assert!(held.check().is_err(), "{name}");
        assert!(read(&folder, name).is_err(), "{name}");
        assert_eq!(super::files(&held.heights, &folder).count(), 0, "{name}");
    }
}

/// What the page is tested with too.
const MATERIAL_CASES: &str = include_str!("../../../../shared/ground-materials.json");

fn groups(paint: &[(&str, Vec<u8>)], rules_off: &[(&str, Vec<u8>)]) -> Groups {
    let texts = |squares: &[(&str, Vec<u8>)]| {
        let engine = base64::engine::general_purpose::STANDARD;
        let squares = squares.iter();
        squares
            .map(|(key, bytes)| (key.to_string(), engine.encode(bytes)))
            .collect()
    };
    Groups {
        paint: texts(paint),
        rules_off: texts(rules_off),
        ..Groups::default()
    }
}

#[test]
fn a_square_of_paint_has_the_name_and_the_file_that_the_contract_says() {
    #[derive(Deserialize)]
    struct Square {
        planes: usize,
        values: Vec<(usize, usize, usize, u8)>,
        name: String,
    }
    let all: serde_json::Value = serde_json::from_str(MATERIAL_CASES).unwrap();
    let shared: Square = serde_json::from_value(all["square"].clone()).unwrap();
    let mut bytes = vec![0; shared.planes * PLANE];
    for (plane, column, row, amount) in shared.values {
        bytes[plane * PLANE + row * PAINT_SIDE + column] = amount;
    }
    let folder = temp_dir("strokes-paint");
    // An empty plane at the end is left out, and one between two others is not.
    let mut longer = bytes.clone();
    longer.resize(5 * PLANE, 0);
    let off = vec![7; 3 * PLANE];
    let sent = groups(
        &[
            ("0,0", bytes.clone()),
            ("1,2", longer),
            ("3,3", vec![0; PLANE]),
        ],
        &[("4,0", off.clone())],
    );
    let written = write(&folder, &sent).unwrap();
    assert!(written.heights.is_empty());
    assert_eq!(written.paint["0,0"].as_deref(), Some(shared.name.as_str()));
    assert_eq!(written.paint["1,2"], written.paint["0,0"]);
    assert_eq!(written.paint["3,3"], None);
    let path = folder.join(FOLDER).join(file_name(&shared.name));
    let picture = image::open(&path).unwrap();
    assert_eq!(picture.color(), image::ColorType::L8);
    assert_eq!((picture.width(), picture.height()), (128, 3 * 128));
    assert_eq!(picture.into_luma8().into_raw(), bytes);

    // All kinds come back in one file, one after another.
    let heights = strokes(&folder, &[("9,9", square(&[(0, 0, 5)]))]).heights;
    let present = |names: &Names| -> Squares {
        let names = names.iter();
        names
            .filter_map(|(key, name)| Some((key.clone(), name.clone()?)))
            .collect()
    };
    let names = Groups {
        heights,
        paint: present(&written.paint),
        rules_off: present(&written.rules_off),
        ..Groups::default()
    };
    let cache = temp_dir("strokes-paint-cache");
    let seen = read_to_cache(&folder, &names, &cache).unwrap();
    let paint = shared.planes * PLANE;
    assert_eq!(
        seen.squares,
        [
            found(Kind::Heights, "9,9", BYTES),
            found(Kind::Paint, "0,0", paint),
            found(Kind::Paint, "1,2", paint),
            found(Kind::RulesOff, "4,0", off.len()),
        ]
    );
    let all = std::fs::read(cache.join(&seen.file)).unwrap();
    assert_eq!(all.len(), BYTES + 2 * paint + off.len());
    assert_eq!(all[BYTES..BYTES + paint], bytes);
    assert_eq!(all[BYTES + 2 * paint..], off);
    let json = serde_json::to_value(&seen).unwrap();
    assert_eq!(json["squares"][3]["of"], "rulesOff");

    // Cleaning keeps a file that any of the three names.
    let doc = json!({ "strokes": {
        "heights": names.heights, "paint": names.paint, "rulesOff": names.rules_off,
    } });
    std::fs::write(folder.join(map_doc::FILE_NAME), doc.to_string()).unwrap();
    assert_eq!(clean(&folder).unwrap(), Vec::<String>::new());
    let doc = json!({ "strokes": { "rulesOff": names.rules_off } });
    std::fs::write(folder.join(map_doc::FILE_NAME), doc.to_string()).unwrap();
    assert_eq!(clean(&folder).unwrap().len(), 2);
    let name = &names.rules_off["4,0"];
    assert_eq!(read_bytes(&folder, Kind::RulesOff, name).unwrap(), off);
}

#[test]
fn paint_that_is_no_square_is_refused_and_so_is_a_file_of_another_kind() {
    let folder = temp_dir("strokes-paint-refused");
    let too_much = vec![128; 2 * PLANE];
    for bad in [
        vec![1; PLANE - 1],
        vec![0; (MOST_PAINTED + 1) * PLANE],
        too_much.clone(),
    ] {
        assert!(write(&folder, &groups(&[("0,0", bad)], &[])).is_err());
    }
    assert!(write(&folder, &groups(&[], &[("0,0", vec![1; 4 * PLANE])])).is_err());
    assert!(!folder.join(FOLDER).exists());

    let written = write(&folder, &groups(&[], &[("0,0", too_much)])).unwrap();
    let off = written.rules_off["0,0"].clone().unwrap();
    let error = read_bytes(&folder, Kind::Paint, &off).unwrap_err();
    assert!(error.contains("too much paint"), "{error}");
    let heights = strokes(&folder, &[("0,0", square(&[(0, 0, 5)]))]).heights;
    assert!(read_bytes(&folder, Kind::Paint, &heights["0,0"]).is_err());
    assert!(read(&folder, &off).is_err());
}

/// Squares of where features are kept off and nothing else.
fn features_off(squares: &[(&str, &[u8])]) -> Groups {
    let engine = base64::engine::general_purpose::STANDARD;
    let squares = squares.iter();
    Groups {
        features_off: squares
            .map(|(key, bytes)| (key.to_string(), engine.encode(bytes)))
            .collect(),
        ..Groups::default()
    }
}

#[test]
fn where_features_are_kept_off_is_a_square_of_one_plane() {
    let folder = temp_dir("strokes-features-off");
    let two = vec![1; 2 * PLANE];
    let error = write(&folder, &features_off(&[("0,0", &two)])).unwrap_err();
    assert!(error.contains("1 to 1 times"), "{error}");
    assert!(!folder.join(FOLDER).exists());

    let mut off = vec![0; PLANE];
    (off[3], off[PLANE - 1]) = (255, 7);
    let sent = features_off(&[("4,0", &off), ("5,0", &[0; PLANE])]);
    let written = serde_json::to_value(write(&folder, &sent).unwrap()).unwrap();
    assert_eq!(written["featuresOff"]["5,0"], json!(null));
    let name = written["featuresOff"]["4,0"].as_str().unwrap().to_string();

    let names = Groups {
        features_off: Squares::from([
            ("4,0".to_string(), name.clone()),
            ("6,0".to_string(), "0".repeat(64)),
        ]),
        ..Groups::default()
    };
    let cache = temp_dir("strokes-features-off-cache");
    let seen = read_to_cache(&folder, &names, &cache).unwrap();
    assert_eq!(seen.squares, [found(Kind::FeaturesOff, "4,0", PLANE)]);
    assert_eq!(std::fs::read(cache.join(&seen.file)).unwrap(), off);
    let json = serde_json::to_value(&seen).unwrap();
    assert_eq!(json["squares"][0]["of"], "featuresOff");
    assert_eq!(json["damaged"][0]["of"], "featuresOff");
    assert_eq!(json["damaged"][0]["key"], "6,0");

    // A file of the rules has more planes than one of these can have.
    let rules = write(&folder, &groups(&[], &[("0,0", two)])).unwrap();
    let rules = rules.rules_off["0,0"].clone().unwrap();
    assert!(read_bytes(&folder, Kind::FeaturesOff, &rules).is_err());

    // Cleaning keeps the file that only this kind names.
    let doc = json!({ "strokes": { "featuresOff": { "4,0": name } } });
    std::fs::write(folder.join(map_doc::FILE_NAME), doc.to_string()).unwrap();
    assert_eq!(clean(&folder).unwrap(), [file_name(&rules)]);
    assert_eq!(read_bytes(&folder, Kind::FeaturesOff, &name).unwrap(), off);
}

#[test]
fn protected_ground_is_a_square_of_one_plane_with_a_name_of_its_own() {
    let folder = temp_dir("strokes-protected");
    let cells = vec![255; PLANE];
    let engine = base64::engine::general_purpose::STANDARD;
    let sent = Groups {
        protected: Squares::from([("3,1".to_string(), engine.encode(&cells))]),
        ..Groups::default()
    };
    let written = serde_json::to_value(write(&folder, &sent).unwrap()).unwrap();
    let name = written["protected"]["3,1"].as_str().unwrap().to_string();
    assert_eq!(written["featuresOff"], json!({}));

    let names = Groups {
        protected: Squares::from([("3,1".to_string(), name)]),
        ..Groups::default()
    };
    let seen = read_to_cache(&folder, &names, &temp_dir("strokes-protected-cache")).unwrap();
    assert_eq!(seen.squares, [found(Kind::Protected, "3,1", PLANE)]);
    let json = serde_json::to_value(&seen).unwrap();
    assert_eq!(json["squares"][0]["of"], "protected");
}

#[cfg(unix)]
#[test]
fn a_link_out_of_the_project_is_neither_read_nor_written_through() {
    let (folder, away) = (temp_dir("strokes-link"), temp_dir("strokes-away"));
    std::os::unix::fs::symlink(&away, folder.join(FOLDER)).unwrap();
    let values = square(&[(0, 0, 1)]);
    let wanted = Squares::from([("0,0".to_string(), base64_of(&values))]);
    assert!(write(&folder, &only(wanted)).is_err());
    assert_eq!(std::fs::read_dir(&away).unwrap().count(), 0);
    let name = name_of(&bytes_of(&values));
    std::fs::write(away.join(file_name(&name)), encode(&values).unwrap()).unwrap();
    assert!(read(&folder, &name).is_err());
    assert_eq!(clean(&folder).unwrap(), Vec::<String>::new());
    assert_eq!(std::fs::read_dir(&away).unwrap().count(), 1);
}

#[test]
fn clean_keeps_what_the_document_names_and_nothing_goes_when_it_cannot_be_read() {
    let folder = temp_dir("strokes-clean");
    let held = strokes(
        &folder,
        &[("0,0", square(&[(0, 0, 1)])), ("1,0", square(&[(0, 0, 2)]))],
    );
    std::fs::write(folder.join(FOLDER).join("mine.png"), "x").unwrap();
    assert!(clean(&folder).is_err(), "there is no document");
    std::fs::write(folder.join(map_doc::FILE_NAME), "{ not json").unwrap();
    assert!(clean(&folder).is_err());
    assert_eq!(
        super::files(&held.heights, &folder)
            .filter(|file| file.is_file())
            .count(),
        2
    );

    let doc = json!({ "strokes": { "heights": { "0,0": held.heights["0,0"] } } });
    std::fs::write(folder.join(map_doc::FILE_NAME), doc.to_string()).unwrap();
    let gone = file_name(&held.heights["1,0"]);
    assert_eq!(clean(&folder).unwrap(), [gone]);
    assert!(folder.join(FOLDER).join("mine.png").is_file());
    assert!(read(&folder, &held.heights["0,0"]).is_ok());
}

/// Every file in the project, but for the folders that coilbox reads from, with its bytes.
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
fn a_map_with_no_strokes_is_as_before() {
    let folder = tiles::project();
    let opts = run(&folder, tiles::opts(), made(&folder, None)).unwrap();
    let before = files(&folder);
    let empty = placed(&folder, Strokes::default());
    let found = run(&folder, tiles::opts(), made(&folder, Some(empty))).unwrap();
    assert_eq!(format!("{found:?}"), format!("{opts:?}"));
    assert_eq!(files(&folder), before);
}

#[test]
fn strokes_alone_change_the_heightmap_only() {
    let folder = tiles::project();
    let mut opts = level_at(&folder, 20.0);
    opts.mip1 = Some("mip1.png".to_string());
    let plain = run(&folder, opts.clone(), made(&folder, None)).unwrap();
    let sculpted = placed(&folder, raised(&folder, 30));
    let out = run(&folder, opts.clone(), made(&folder, Some(sculpted))).unwrap();
    assert_eq!(out.maintexture, plain.maintexture);
    assert_eq!((out.mip1, out.th), (plain.mip1.clone(), plain.th));
    assert_eq!(
        Path::new(out.heightmap.as_ref().unwrap()),
        folder.join(HEIGHT_FILE)
    );
    assert!(!folder.join(GROUND_FILE).exists());
    assert_eq!((out.minh, out.maxh), (Some(0.0), Some(100.0)));
    assert!(out.noclamp);
    let out = CompileOpts { mip1: None, ..out };
    near(height_at(&out, (0, 0)), 50.0);
    near(height_at(&out, (63, 63)), 50.0);
    near(height_at(&out, (64, 63)), 20.0);
}

#[test]
fn strokes_moved_to_another_square_make_the_files_again() {
    let folder = tiles::project();
    let opts = level_at(&folder, 20.0);
    let mut sculpted = placed(&folder, raised(&folder, 30));
    let out = run(&folder, opts.clone(), made(&folder, Some(sculpted.clone()))).unwrap();
    near(height_at(&out, (0, 0)), 50.0);
    let strokes = sculpted.strokes.as_mut().unwrap();
    let name = strokes.heights.remove("0,0").unwrap();
    strokes.heights.insert("1,0".to_string(), name);
    let out = run(&folder, opts, made(&folder, Some(sculpted))).unwrap();
    near(height_at(&out, (0, 0)), 20.0);
    near(height_at(&out, (64, 0)), 50.0);
}

#[test]
fn a_square_that_cannot_be_read_stops_compile_and_is_named() {
    let folder = tiles::project();
    let held = raised(&folder, 30);
    for file in super::files(&held.heights, &folder) {
        std::fs::remove_file(file).unwrap();
    }
    let sculpted = Some(placed(&folder, held));
    let error = run(&folder, tiles::opts(), made(&folder, sculpted)).unwrap_err();
    assert!(error.contains("Sculpted square 0,0"), "{error}");
}

#[test]
fn a_map_with_no_heightmap_is_sculpted_from_level_ground() {
    let folder = tiles::project();
    let mut opts = tiles::opts();
    opts.heightmap = None;
    opts.minh = Some(-10.0);
    let made = |sculpted| Made {
        height_convert: None,
        ..made(&folder, Some(sculpted))
    };
    let sculpted = placed(&folder, raised(&folder, 30));
    let out = run(&folder, opts.clone(), made(sculpted.clone())).unwrap();
    near(height_at(&out, (0, 0)), 20.0);
    near(height_at(&out, (100, 100)), -10.0);
    let level = image::open(folder.join(LEVEL_FILE)).unwrap().into_luma16();
    assert_eq!(level.dimensions(), (129, 129));
    assert!(level.pixels().all(|pixel| pixel[0] == 0));

    opts.maxh = None;
    let error = run(&folder, opts.clone(), made(sculpted.clone())).unwrap_err();
    assert!(error.contains("Max height"), "{error}");
    // With a heightmap it is not said to need one.
    opts.heightmap = tiles::opts().heightmap;
    let error = run(&folder, opts, made(sculpted)).unwrap_err();
    assert_eq!(error, "Sculpted ground needs a Max height.");
}

#[test]
fn the_view_has_strokes_over_tiles_and_a_patch() {
    let folder = tiles::project();
    RgbImage::from_pixel(64, 64, Rgb([240, 10, 20]))
        .save(folder.join("photo.png"))
        .unwrap();
    Words::from_pixel(9, 9, Luma([0]))
        .save(folder.join("patch.png"))
        .unwrap();
    // A tile with its base 20 over the water, and a patch at 40 on a part of it.
    let patch = json!({
        "name": "p", "picture": "photo.png", "heights": "patch.png",
        "x": 352, "z": 352, "sizeX": 64, "sizeZ": 64, "angle": 0, "blend": 0,
        "low": 40, "high": 40,
    });
    let mut sculpted = placed(&folder, raised(&folder, 30));
    sculpted.patches = vec![serde_json::from_value(patch).unwrap()];
    let range = (0.0, 100.0);
    let heightmap = level_at(&folder, 0.0).heightmap.unwrap();
    let view = |heightmap: Option<&str>, list: &[(&str, i32, i32, f64)]| {
        let mut tiles = tiles::placed(&folder, list);
        tiles.patches = Some(sculpted.clone());
        let source = heightmap.map(|path| folder.join(path));
        let source = source.as_deref();
        let (path, range) =
            tile_ground::write_heights(&tiles, source, (1024, 1024), range, true).unwrap();
        let words = image::open(path).unwrap().into_luma16();
        move |x, z| height_of(words.get_pixel(x, z)[0], range)
    };
    let tile = [("flat", 256, 256, 20.0)];
    let at = view(Some(&heightmap), &tile);
    near(at(44, 44), 70.0);
    near(at(34, 34), tiles_height(&folder, &tile, (34, 34)) + 30.0);
    // With no heightmap the ground is level at Min height.
    let level = view(None, &[]);
    near(level(0, 0), 30.0);
    near(level(44, 44), 70.0);
    near(level(100, 100), 0.0);
}

/// How much higher the tiles make a sample of the level ground, without the strokes.
fn tiles_height(folder: &Path, list: &[(&str, i32, i32, f64)], (x, z): (u32, u32)) -> f64 {
    let tiles = tiles::placed(folder, list);
    let source = folder.join("heightmap.png");
    let (path, range) =
        tile_ground::write_heights(&tiles, Some(&source), (1024, 1024), (0.0, 100.0), true)
            .unwrap();
    let words = image::open(path).unwrap().into_luma16();
    height_of(words.get_pixel(x, z)[0], range)
}

#[test]
fn a_painted_sea_floor_follows_the_strokes() {
    let folder = tiles::project();
    let sea = crate::sea_floor::tests::lava();
    let picture = |height: f64, strokes: Option<Strokes>| {
        let mut opts = level_at(&folder, height);
        (opts.minh, opts.maxh) = (Some(-50.0), Some(50.0));
        let mut made = made(&folder, strokes.map(|strokes| placed(&folder, strokes)));
        made.look =
            Some(serde_json::from_value(json!({ "folder": folder, "seaFloor": &sea })).unwrap());
        let out = run(&folder, opts, made).unwrap();
        image::open(out.maintexture).unwrap().into_rgb8()
    };
    // From -50 to 50 elmos, so 20 is under the water and 80 is over it.
    let (under, over) = (picture(20.0, None), picture(80.0, None));
    assert_ne!(under.get_pixel(100, 100), over.get_pixel(100, 100));
    let lifted = picture(20.0, Some(raised(&folder, 60)));
    assert_eq!(lifted.get_pixel(100, 100), over.get_pixel(100, 100));
    assert_eq!(lifted.get_pixel(700, 700), under.get_pixel(700, 700));
    let sunk = picture(80.0, Some(raised(&folder, -60)));
    assert_eq!(sunk.get_pixel(100, 100), under.get_pixel(100, 100));
    assert_eq!(sunk.get_pixel(700, 700), over.get_pixel(700, 700));
}

#[test]
fn ground_added_beside_a_sculpted_edge_has_no_step() {
    let folder = tiles::project();
    level_at(&folder, 20.0);
    // The last column of samples is sculpted from 20 to 50.
    let held = strokes(&folder, &[("2,0", vec![30 * 64; SAMPLES])]);
    let map: resize::Map = serde_json::from_value(json!({
        "folder": folder, "texture": folder.join("texture.png"),
        "heightmap": folder.join("heightmap.png"), "minHeight": 0, "maxHeight": 100,
        "noclamp": true,
        "patches": { "folder": folder, "patches": [], "strokes": held },
    }))
    .unwrap();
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
    let grown = resize::write(&map, &change, &Cancel::default(), &|_| {}).unwrap();
    let words = image::open(&grown.files[&resize::Kind::Heightmap])
        .unwrap()
        .into_luma16();
    let range = (grown.min_height, grown.max_height);
    let at = |x| height_of(words.get_pixel(x, 10)[0], range);
    // The old words are the author's, and the new ground goes on from what they show.
    near(at(128), 20.0);
    assert!((at(129) - 50.0).abs() < 0.5, "{}", at(129));
}
