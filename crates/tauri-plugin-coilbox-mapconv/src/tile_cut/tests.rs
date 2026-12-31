use std::fs;

use image::{Luma, Rgb, RgbImage, Rgba, RgbaImage};

use super::*;
use crate::ground_paint::tests::{painted, square};
use crate::heightmap::Words;
use crate::mip_levels::tests::nothing;
use crate::ta_water::Shows;
use crate::test_dir::temp_dir;
use crate::tile_ground::tests::{add, carry, give_sea, project};
use crate::{prepare, Made};

/// The side of the test map in pixels, and in height samples.
const SIDE: u32 = 1024;
const SAMPLES: u32 = SIDE / 8 + 1;

const LIGHT: [f32; 3] = [0.8, 1.1, 0.7];

fn paint_of(tint: [f32; 3], light: [f32; 3]) -> Paint {
    let paint = json!({ "cover": 0.5, "tint": tint, "light": light });
    serde_json::from_value(paint).unwrap()
}

fn paint() -> Paint {
    paint_of([0.0, 28.0, 92.0], LIGHT)
}

/// Colours that the water of [`paint`] can show, and more than a palette has.
fn wet(x: u32, y: u32) -> [u8; 3] {
    [
        10 + (x % 80) as u8,
        20 + (y % 100) as u8,
        50 + ((x + y) % 50) as u8,
    ]
}

/// The options of the test project, in the form that the page sends them in.
fn opts(range: (f64, f64)) -> Value {
    json!({
        "maintexture": "texture.png", "outSuffix": "m", "heightmap": "heightmap.png",
        "minh": range.0, "maxh": range.1, "noclamp": true,
    })
}

fn cut_with(folder: &Path, area: [u32; 4], range: (f64, f64), more: Value) -> Cut {
    let [x, z, size_x, size_z] = area;
    let mut cut = json!({
        "opts": opts(range), "outDir": folder, "folder": folder,
        "area": { "x": x, "z": z, "sizeX": size_x, "sizeZ": size_z },
    });
    let fields = more.as_object().unwrap().clone();
    cut.as_object_mut().unwrap().extend(fields);
    serde_json::from_value(cut).unwrap()
}

fn cut(folder: &Path, area: [u32; 4], more: Value) -> Cut {
    cut_with(folder, area, (0.0, 100.0), more)
}

fn wanted(more: Value) -> Wanted {
    let mut wanted = json!({
        "newSet": "My tiles", "name": "Piece", "world": "Lush", "paintedLight": false,
        "features": true, "source": "Cut from Test",
    });
    let fields = more.as_object().unwrap().clone();
    wanted.as_object_mut().unwrap().extend(fields);
    serde_json::from_value(wanted).unwrap()
}

/// What Compile writes for a project with tiles.
struct Compiled {
    ground: RgbImage,
    words: Words,
    range: (f64, f64),
}

fn compile(folder: &Path, range: (f64, f64), tiles: Value, more: Value) -> Compiled {
    let mut placed = json!({ "folder": folder, "tiles": tiles });
    let fields = more.as_object().unwrap().clone();
    placed.as_object_mut().unwrap().extend(fields);
    let placed: Placed = serde_json::from_value(placed).unwrap();
    let opts = serde_json::from_value(opts(range)).unwrap();
    let made = Made {
        tiles: Some(placed),
        ..nothing()
    };
    let out = prepare(opts, made, folder, &Cancel::default()).unwrap();
    Compiled {
        ground: image::open(&out.maintexture).unwrap().into_rgb8(),
        words: image::open(out.heightmap.unwrap()).unwrap().into_luma16(),
        range: (out.minh.unwrap(), out.maxh.unwrap()),
    }
}

/// Saves a piece, copies it into `project` and answers it as placed at `x`, `z`.
fn placed_in(project: &Path, cut: &Cut, wanted: Wanted, x: u32, z: u32) -> Value {
    let sets = temp_dir("tile-cut-sets");
    let saved = save(cut, &Shape::default(), wanted, &sets).unwrap();
    let copied =
        tile_set::copy_to_project(&sets.join(&saved.set), &saved.tile.id, project).unwrap();
    json!([{
        "id": "t1", "set": saved.set, "tile": copied.id, "x": x, "z": z,
        "height": saved.tile.base_height,
    }])
}

fn texture(folder: &Path) -> RgbImage {
    image::open(folder.join("texture.png")).unwrap().into_rgb8()
}

fn words_of(folder: &Path) -> Words {
    image::open(folder.join("heightmap.png"))
        .unwrap()
        .into_luma16()
}

#[test]
fn a_dry_piece_placed_back_gives_the_same_map() {
    for range in [(-50.0, 50.0), (3.7, 112.3), (90.0, -30.0)] {
        let folder = project();
        let piece = cut_with(&folder, [256, 384, 384, 256], range, json!({}));
        let tiles = placed_in(&folder, &piece, wanted(json!({})), 256, 384);
        for blend in [0, 32] {
            let back = compile(&folder, range, tiles.clone(), json!({ "blend": blend }));
            assert_eq!(back.ground, texture(&folder));
            // Compile turns the words of a range that is the wrong way round.
            let turned = range.0 > range.1;
            for (x, z, word) in words_of(&folder).enumerate_pixels() {
                let want = if turned { 65535 - word[0] } else { word[0] };
                assert_eq!(back.words.get_pixel(x, z)[0], want, "{range:?} {x}, {z}");
            }
            let ends = (range.0.min(range.1), range.0.max(range.1));
            assert!((back.range.0 - ends.0).abs() < 1e-9);
            assert!((back.range.1 - ends.1).abs() < 1e-9);
        }
    }
}

/// A project whose sea floor is painted for [`paint`] as an import's is, and what it shows.
/// The sea slopes up to a shore in the first 256 elmos and is 30 deep east of that.
fn imported(fitted: bool) -> PathBuf {
    let from = project();
    add(&from, "shore", (256, 256), (-12.0, 4.0), wet);
    give_sea(&from, "shore", Some("water"), 0.0);
    add(&from, "deep", (256, 256), (-30.0, -30.0), wet);
    give_sea(&from, "deep", Some("water"), 0.0);
    let tile = |tile: &str, x: u32, z: u32| {
        json!({ "id": format!("{tile}{x}{z}"), "set": "demo", "tile": tile, "x": x, "z": z,
                "height": 0 })
    };
    let tiles = json!([
        tile("shore", 256, 256),
        tile("shore", 256, 512),
        tile("deep", 512, 256),
        tile("deep", 512, 512)
    ]);
    let made = compile(&from, (-50.0, 50.0), tiles, json!({ "paint": paint() }));
    assert_eq!(made.range, (-50.0, 50.0));
    let folder = temp_dir("tile-cut-import");
    let mut ground = made.ground;
    if fitted {
        coilbox_ta::fit_blocks(&mut ground, SIDE as usize, 3);
    }
    ground.save(folder.join("texture.png")).unwrap();
    made.words.save(folder.join("heightmap.png")).unwrap();
    fs::create_dir(folder.join(".marks")).unwrap();
    let sea = json!({ "paint": paint(), "of_sea": [] });
    fs::write(folder.join(".marks/sea.json"), sea.to_string()).unwrap();
    folder
}

#[track_caller]
fn near(found: &RgbImage, wanted: &RgbImage, most: u8) {
    assert_eq!(found.dimensions(), wanted.dimensions());
    for (x, y, pixel) in found.enumerate_pixels() {
        let want = wanted.get_pixel(x, y);
        for channel in 0..3 {
            let off = pixel[channel].abs_diff(want[channel]);
            assert!(off <= most, "{x}, {y}: {pixel:?} for {want:?}");
        }
    }
}

/// The first area is all sea and ends on the slope of the shore. The second has the shore.
#[test]
fn a_painted_sea_placed_back_is_painted_once() {
    for fitted in [false, true] {
        let folder = imported(fitted);
        for area in [[384, 384, 256, 256], [256, 256, 384, 384]] {
            let piece = cut_with(&folder, area, (-50.0, 50.0), json!({}));
            let choice = wanted(json!({ "sea": "water" }));
            let tiles = placed_in(&folder, &piece, choice, area[0], area[1]);
            let back = compile(&folder, (-50.0, 50.0), tiles, json!({ "paint": paint() }));
            near(&back.ground, &texture(&folder), 1);
        }
    }
}

#[test]
fn a_cut_sea_is_the_art_and_shows_the_same_in_other_water() {
    let folder = imported(false);
    let piece = cut_with(&folder, [512, 256, 128, 128], (-50.0, 50.0), json!({}));
    let art = RgbImage::from_fn(128, 128, |x, y| Rgb(wet(x, y)));
    near(&piece.read().unwrap().ground.picture, &art, 1);

    let other = project();
    let tiles = placed_in(&other, &piece, wanted(json!({ "sea": "water" })), 0, 0);
    let water = paint_of([5.0, 35.0, 60.0], [0.9, 0.9, 1.0]);
    let made = compile(&other, (-50.0, 50.0), tiles, json!({ "paint": water }));
    let shown = RgbImage::from_fn(128, 128, |x, y| {
        Rgb(water.shown(Shows::Sea, 30.0, made.ground.get_pixel(x, y).0))
    });
    // Where the floor would have to be darker than black, no water can show the art.
    for (x, y, pixel) in made
        .ground
        .enumerate_pixels()
        .filter(|p| p.0 < 128 && p.1 < 128)
    {
        for channel in (0..3).filter(|&channel| pixel[channel] > 0) {
            let off = shown.get_pixel(x, y)[channel].abs_diff(art.get_pixel(x, y)[channel]);
            assert!(off <= 1, "{x}, {y}: {off}");
        }
    }
}

#[test]
fn the_floor_of_a_map_that_was_matched_to_its_tiles_stays_and_a_tiles_is_its_art() {
    let folder = project();
    add(&folder, "sea", (128, 128), (-30.0, -30.0), wet);
    give_sea(&folder, "sea", Some("lava"), 0.0);
    let tiles = json!([{ "id": "a", "set": "demo", "tile": "sea", "x": 0, "z": 0, "height": 0 }]);
    let more = json!({ "tiles": tiles, "paint": paint(), "matched": true });
    let piece = cut_with(&folder, [0, 0, 256, 128], (-80.0, -10.0), more);
    let ground = piece.read().unwrap().ground;
    assert!(ground.sea);
    let own = texture(&folder);
    let want = RgbImage::from_fn(256, 128, |x, y| {
        if x < 128 {
            Rgb(wet(x, y))
        } else {
            *own.get_pixel(x, y)
        }
    });
    near(&ground.picture, &want, 1);
    let author = image::imageops::crop_imm(&ground.picture, 128, 0, 128, 128).to_image();
    assert_eq!(
        author,
        image::imageops::crop_imm(&own, 128, 0, 128, 128).to_image()
    );
}

#[test]
fn a_decompiled_import_is_known_by_its_water() {
    let folder = imported(false);
    fs::remove_dir_all(folder.join(".marks")).unwrap();
    let area = [512, 256, 128, 128];
    let art = RgbImage::from_fn(128, 128, |x, y| Rgb(wet(x, y)));
    let more = json!({ "paint": paint() });
    let piece = cut_with(&folder, area, (-50.0, 50.0), more);
    near(&piece.read().unwrap().ground.picture, &art, 1);
    // A generated map has no such water, and its picture is of the ground.
    let plain = cut_with(&folder, area, (-50.0, 50.0), json!({}));
    let ground = plain.read().unwrap().ground;
    assert!(!ground.sea);
    let own = image::imageops::crop_imm(&texture(&folder), 512, 256, 128, 128).to_image();
    assert_eq!(ground.picture, own);
}

/// The tiles are turned, mirrored, blended with each other and beside the author's ground,
/// and one of them has a sea.
#[test]
fn a_piece_with_tiles_is_what_compile_makes_there() {
    let folder = project();
    let art = |by: u32| move |x: u32, y: u32| wet(x * 3 + by, y + by * 5);
    add(&folder, "long", (256, 128), (-20.0, 30.0), art(1));
    give_sea(&folder, "long", Some("water"), 0.0);
    add(&folder, "field", (256, 256), (5.0, 40.0), art(40));
    let tiles = json!([
        { "id": "a", "set": "demo", "tile": "field", "x": 256, "z": 256, "height": 3 },
        { "id": "b", "set": "demo", "tile": "long", "x": 384, "z": 128, "height": 0, "turn": 1,
          "mirror": true },
        { "id": "c", "set": "demo", "tile": "field", "x": 512, "z": 256, "height": -8, "turn": 2 },
    ]);
    let made = compile(&folder, (0.0, 100.0), tiles.clone(), json!({ "blend": 48 }));
    // The east side of the piece is on the join of the last two tiles.
    let [x, z, wide, long] = [128, 128, 384, 384];
    let more = json!({ "tiles": tiles, "blend": 48 });
    let piece = cut(&folder, [x, z, wide, long], more).read().unwrap();
    let there = image::imageops::crop_imm(&made.ground, x, z, wide, long).to_image();
    assert_eq!(piece.ground.picture, there);
    assert_eq!(piece.ground.range, made.range);
    let columns = wide / 8 + 1;
    for (at, &word) in piece.ground.words.iter().enumerate() {
        let (across, down) = (at as u32 % columns, at as u32 / columns);
        let there = made.words.get_pixel(x / 8 + across, z / 8 + down)[0];
        assert_eq!(word, there, "{across}, {down}");
    }
    let ids: Vec<_> = piece.ground.tiles.iter().map(|tile| &tile.id).collect();
    // The third one only touches the piece.
    assert_eq!(ids, ["field", "long"]);
}

#[test]
fn a_scar_is_in_the_picture_and_a_vents_mark_is_not() {
    let folder = imported(false);
    let red = RgbaImage::from_pixel(9, 9, Rgba([200, 40, 60, 255]));
    red.save(folder.join(".marks/scar.png")).unwrap();
    // One in the sea, one on dry ground, and one that is half over the edge of the piece.
    let places = [(560.0, 300.0), (490.0, 300.0), (640.0, 320.0)];
    let marks: Vec<Value> = places
        .iter()
        .map(|(x, z)| json!({ "picture": ".marks/scar.png", "x": x, "z": z }))
        .collect();
    let vent = json!({ "name": "GeoVent", "x": 600, "z": 340, "rot": 0,
                       "marks": [{ "picture": "vent", "x": 0, "z": 0 }] });
    let area = [384, 256, 256, 128];
    let more = json!({
        "marks": marks, "features": [vent], "markPictures": { "vent": ".marks/scar.png" },
    });
    let piece = cut_with(&folder, area, (-50.0, 50.0), more).read().unwrap();
    let bare = cut_with(&folder, area, (-50.0, 50.0), json!({}))
        .read()
        .unwrap();
    let mut changed = 0;
    for (x, y, pixel) in piece.ground.picture.enumerate_pixels() {
        let at = (f64::from(x) + 384.0, f64::from(y) + 256.0);
        let in_scar = |&&(mx, mz): &&(f64, f64)| {
            // A picture of 9 pixels starts four and a half before its middle.
            let side = |at: f64, middle: f64| (-4.0..5.0).contains(&(at - middle));
            side(at.0, mx) && side(at.1, mz)
        };
        let was = bare.ground.picture.get_pixel(x, y);
        if places.iter().find(in_scar).is_none() {
            assert_eq!(pixel, was, "{x}, {y}");
        } else if at.0 < 510.0 {
            changed += 1;
            assert_eq!(pixel.0, [200, 40, 60]);
        } else {
            // The water tints it, as it does on the map.
            changed += 1;
            assert!(pixel[0] < 160 && pixel[2] > 60, "{x}, {y}: {pixel:?}");
        }
    }
    assert_eq!(changed, 9 * 9 * 2 + 4 * 9);
}

/// Heights from a grid of elmos, on a range from -100 to 100.
fn level(columns: usize, heights: &[f64], sea: bool, shape: &Shape) -> Shaped {
    let words: Vec<u16> = heights
        .iter()
        .map(|height| ((height + 100.0) / 200.0 * 65535.0).round() as u16)
        .collect();
    shaped(&words, columns, (-100.0, 100.0), sea, shape).unwrap()
}

#[test]
fn the_base_is_the_most_common_height_of_the_edges_above_the_water() {
    let base = |edge: [f64; 8]| {
        let [a, b, c, d, e, f, g, h] = edge;
        // The middle is no edge.
        let heights = [a, b, c, d, 77.0, e, f, g, h];
        level(3, &heights, false, &Shape::default()).base
    };
    let near = |found: f64, wanted: f64| assert!((found - wanted).abs() < 0.01, "{found}");
    near(base([20.0; 8]), 20.0);
    near(
        base([-40.0, -40.0, -40.0, -40.0, 0.0, 12.0, 12.0, 30.0]),
        12.0,
    );
    near(
        base([-40.0, -40.0, -9.0, -9.0, -9.0, -3.0, -2.0, -1.0]),
        -9.0,
    );
    near(base([30.0, 30.0, 12.0, 12.0, 1.0, 2.0, 3.0, 4.0]), 12.0);
    let flat = shaped(&[9; 9], 3, (25.0, 25.0), false, &Shape::default()).unwrap();
    assert_eq!((flat.base, flat.edges, flat.words), (25.0, 0.0, vec![0; 9]));
}

#[test]
fn levelled_edges_are_the_base_and_nothing_changes_past_the_width() {
    let columns = 33;
    let heights: Vec<f64> = (0..33 * 17)
        .map(|at| 10.0 + (at % columns) as f64 * 1.5 + (at / columns) as f64)
        .collect();
    let plain = level(columns, &heights, false, &Shape::default());
    assert!(plain.edges > 60.0);
    for base in [None, Some(24.0), Some(130.0)] {
        let shape = Shape { base, level: 48 };
        let found = level(columns, &heights, false, &shape);
        assert_eq!(found.edges, 0.0);
        let step = (found.range.1 - found.range.0) / 65535.0;
        for (at, &word) in found.words.iter().enumerate() {
            let (x, z) = (at % columns, at / columns);
            let far = x.min(32 - x).min(z).min(16 - z);
            let height = height_of(word, found.range);
            if far == 0 {
                assert!((height - found.base).abs() <= step, "{x}, {z}: {height}");
            } else if far >= 6 {
                assert!((height - heights[at]).abs() <= step * 2.0, "{x}, {z}");
                if base != Some(130.0) {
                    assert_eq!(word, plain.words[at]);
                }
            }
        }
    }
    let refused = |level: u32| {
        let shape = Shape { base: None, level };
        shaped(&plain.words, columns, plain.range, false, &shape).unwrap_err()
    };
    for width in [8, 80] {
        assert!(refused(width).contains("cannot be levelled"), "{width}");
    }
}

#[test]
fn levelling_takes_no_ground_across_the_water() {
    let columns = 17;
    let heights: Vec<f64> = (0..17 * 17)
        .map(|at| (at % columns) as f64 * 5.0 - 40.0)
        .collect();
    let shape = Shape {
        base: Some(20.0),
        level: 32,
    };
    let found = level(columns, &heights, true, &shape);
    assert!(found.edges > 0.0);
    for (at, &word) in found.words.iter().enumerate() {
        let height = height_of(word, found.range);
        // The sample at 0 is the sea too.
        assert_eq!(height < 0.01, heights[at] <= 0.0, "{at}: {height}");
    }
}

fn feature(name: &str, x: f64, z: f64) -> Feature {
    let more = json!({ "name": name, "x": x, "z": z, "rot": 90, "tile": "t4", "tileFeature": 2,
                       "note": "kept" });
    serde_json::from_value(more).unwrap()
}

#[test]
fn features_on_every_edge_are_in_the_piece_and_those_left_out_are_counted() {
    let area: Area =
        serde_json::from_value(json!({ "x": 768, "z": 128, "sizeX": 256, "sizeZ": 128 })).unwrap();
    let inside = [
        (768.0, 128.0),
        (1024.0, 128.0),
        (768.0, 256.0),
        (1024.0, 256.0),
        (900.5, 128.0),
        (900.5, 256.0),
        (768.0, 200.0),
        (1024.0, 200.0),
    ];
    let mut features: Vec<Feature> = inside.iter().map(|&(x, z)| feature("tree", x, z)).collect();
    features.push(feature("tree", 767.9, 200.0));
    features.push(feature("tree", 900.0, 256.1));
    features.push(feature("OAK", 900.0, 200.0));
    features.push(feature("oak", 10.0, 10.0));
    let lost = tile_defs::Found {
        keys: json!({ "object": "lost.s3o" }).as_object().unwrap().clone(),
        root: temp_dir("tile-cut-map"),
    };
    let defined = Defs::from([("oak".to_string(), lost)]);
    let (found, _, left_out) = features_in(&area, &features, &defined);
    let places: Vec<_> = found.iter().map(|one| (one.x, one.z)).collect();
    assert_eq!(places, inside.map(|(x, z)| (x - 768.0, z - 128.0)));
    assert_eq!(left_out, 1);
    let kept: Vec<_> = found[0].rest.keys().collect();
    assert_eq!(kept, ["note"]);
}

#[test]
fn features_that_cannot_be_copied_are_left_out() {
    let folder = project();
    fs::create_dir(folder.join("features")).unwrap();
    fs::write(
        folder.join("features/own.lua"),
        "return { MyOak = { object = 'oak.3do' }, geovent = { metal = 1 } }",
    )
    .unwrap();
    let features = json!([
        { "name": "myoak", "x": 5, "z": 5, "rot": 0 },
        { "name": "MYOAK", "x": 6, "z": 5, "rot": 0 },
        { "name": "rock", "x": 7, "z": 5, "rot": 0 },
        // Every map has a vent of this name, also one that defines it again.
        { "name": "GeoVent", "x": 8, "z": 5, "rot": 0 },
    ]);
    let piece = cut(&folder, [0, 0, 128, 128], json!({ "features": features }));
    let sets = temp_dir("tile-cut-sets");
    let cache = temp_dir("tile-cut-cache");
    let seen = look(&piece, &Shape::default(), 8, &cache).unwrap();
    assert_eq!((seen.features, seen.left_out), (2, 2));
    let with = save(&piece, &Shape::default(), wanted(json!({})), &sets).unwrap();
    let names: Vec<_> = with.tile.features.iter().map(|one| &one.name).collect();
    assert_eq!(names, ["rock", "GeoVent"]);
    let without = wanted(json!({ "set": with.set, "features": false }));
    let without = save(&piece, &Shape::default(), without, &sets).unwrap();
    assert!(without.tile.features.is_empty());
}

#[test]
fn a_vent_brings_the_picture_of_its_mark() {
    let folder = project();
    fs::create_dir(folder.join(".marks")).unwrap();
    let red = RgbaImage::from_pixel(9, 9, Rgba([200, 40, 60, 255]));
    red.save(folder.join(".marks/vent.png")).unwrap();
    let vent = json!([{ "name": "GeoVent", "x": 60, "z": 60, "rot": 0, "marks": [
        { "picture": "vent", "x": 1, "z": 2 }, { "picture": "missing", "x": 0, "z": 0 },
    ] }]);
    let more = json!({ "features": vent, "markPictures": { "vent": ".marks/vent.png" } });
    let piece = cut(&folder, [0, 0, 128, 128], more.clone());
    let sets = temp_dir("tile-cut-sets");
    let saved = save(&piece, &Shape::default(), wanted(json!({})), &sets).unwrap();
    let set = tile_set::read(&sets.join(&saved.set)).unwrap();
    let marks = &set.tiles[0].features[0].marks;
    assert_eq!(marks.len(), 1);
    let path = sets
        .join(&saved.set)
        .join(&set.mark_pictures[&marks[0].picture]);
    let own = fs::read(folder.join(".marks/vent.png")).unwrap();
    assert_eq!(fs::read(path).unwrap(), own);

    // A document can be a stranger's.
    let mut out = more;
    out["markPictures"]["vent"] = json!("../vent.png");
    let piece = cut(&folder, [0, 0, 128, 128], out);
    let choice = wanted(json!({ "newSet": "Other" }));
    let refused = save(&piece, &Shape::default(), choice, &sets).unwrap_err();
    assert!(refused.contains("not in the project's folder"), "{refused}");
    // The set that was made for it is gone.
    assert!(!sets.join("other").exists());
}

#[test]
fn a_mark_that_cannot_be_read_leaves_the_set_as_it_was() {
    let sets = temp_dir("tile-cut-sets");
    let first = cut(&project(), [0, 0, 128, 128], json!({}));
    let saved = save(&first, &Shape::default(), wanted(json!({})), &sets).unwrap();
    let file = sets.join(&saved.set).join(tile_set::SET_FILE);
    let before = fs::read(&file).unwrap();

    let vent = json!([{ "name": "GeoVent", "x": 600, "z": 300, "rot": 0, "marks": [
        { "picture": "vent", "x": 1, "z": 2 },
    ] }]);
    let more = json!({ "features": vent, "markPictures": { "vent": ".marks/gone.png" } });
    let sea = cut_with(&imported(false), [512, 256, 256, 256], (-50.0, 50.0), more);
    let choice = json!({ "set": saved.set, "sea": "water" });
    let refused = save(&sea, &Shape::default(), wanted(choice.clone()), &sets).unwrap_err();
    assert!(refused.contains("gone.png"), "{refused}");
    assert_eq!(fs::read(&file).unwrap(), before);

    // Without the features there is nothing to read, and the set would get settings.
    let mut choice = wanted(choice);
    choice.features = false;
    save(&sea, &Shape::default(), choice, &sets).unwrap();
    let set = tile_set::read(&sets.join(&saved.set)).unwrap();
    assert_eq!(set.tiles.len(), 2);
    assert!(set.rest.contains_key(SETTINGS));
}

#[test]
fn a_piece_has_the_licences_of_the_tiles_that_show_in_it() {
    let folder = project();
    let tiles = [
        ("long", "CC BY 4.0"),
        ("field", "CC0"),
        ("rest", " CC0 "),
        ("bare", ""),
    ];
    for (id, _) in tiles {
        add(&folder, id, (128, 128), (0.0, 10.0), wet);
    }
    let file = folder.join(tile_set::PROJECT_FOLDER).join("demo");
    let mut set = tile_set::read(&file).unwrap();
    for (id, licence) in tiles {
        let mut all = set.tiles.iter_mut();
        all.find(|tile| tile.id == id).unwrap().licence = licence.to_string();
    }
    tile_set::write(&file, &set).unwrap();
    let placed: Vec<Value> = tiles
        .iter()
        .enumerate()
        .map(|(at, (id, _))| json!({ "id": id, "set": "demo", "tile": id, "x": at * 128, "z": 0, "height": 0 }))
        .collect();
    let sets = temp_dir("tile-cut-sets");
    let licence = |x: u32, wide: u32| {
        let piece = cut(&folder, [x, 0, wide, 128], json!({ "tiles": placed }));
        let saved = save(&piece, &Shape::default(), wanted(json!({})), &sets).unwrap();
        saved.tile.licence
    };
    assert_eq!(licence(0, 512), "CC BY 4.0; CC0");
    assert_eq!(licence(128, 256), "CC0");
    assert_eq!(licence(384, 128), "");
}

#[test]
fn ids_are_free_and_no_set_is_one_that_coilbox_replaces() {
    let folder = project();
    let piece = cut(&folder, [0, 0, 128, 128], json!({}));
    let sets = temp_dir("tile-cut-sets");
    let save = |more: Value| save(&piece, &Shape::default(), wanted(more), &sets);
    let id_of = |more: Value| save(more).map(|saved| (saved.set, saved.tile.id)).unwrap();
    let ids = |set: &str, tile: &str| (set.to_string(), tile.to_string());

    assert_eq!(id_of(json!({})), ids("my-tiles", "piece"));
    assert_eq!(
        id_of(json!({ "set": "my-tiles", "name": " PIECE! " })),
        ids("my-tiles", "piece-2")
    );
    assert_eq!(id_of(json!({ "name": "丘" })), ids("my-tiles-2", "tile"));
    assert_eq!(id_of(json!({ "newSet": "丘" })), ids("tiles", "piece"));
    for name in ["TA Lush", "Pack one", "ta", "Coilbox temperate"] {
        let (set, _) = id_of(json!({ "newSet": name }));
        assert!(set.starts_with("cut-"), "{name}: {set}");
    }
    for set in [
        "ta-lush",
        "TA-Lush",
        "pack-one",
        "coilbox-temperate",
        "../my-tiles",
    ] {
        let refused = save(json!({ "set": set })).unwrap_err();
        assert!(refused.contains("cannot be added"), "{refused}");
    }
    for empty in ["name", "world", "newSet"] {
        let mut more = json!({});
        more[empty] = json!("  ");
        assert!(save(more).unwrap_err().contains("needs a"), "{empty}");
    }
    assert_eq!(
        tile_set::read(&sets.join("my-tiles")).unwrap().tiles[0].source,
        "Cut from Test"
    );
}

#[test]
fn an_area_that_is_off_the_map_or_the_grid_is_refused() {
    let folder = project();
    for area in [
        [960, 0, 128, 128],
        [1024, 0, 128, 128],
        [0, 64, 128, 128],
        [0, 0, 0, 128],
        [128, 0, u32::MAX - 127, 128],
    ] {
        let refused = cut(&folder, area, json!({})).read().err().unwrap();
        assert!(refused.contains("whole squares"), "{area:?}: {refused}");
    }
}

#[test]
fn a_hole_is_told_of_unless_a_tile_covers_it() {
    let folder = project();
    RgbaImage::from_fn(SIDE, SIDE, |x, _| {
        Rgba([9, 80, 70, if x < 40 { 0 } else { 255 }])
    })
    .save(folder.join("texture.png"))
    .unwrap();
    let holes = |x: u32, more: Value| {
        let ground = cut(&folder, [x, 0, 128, 128], more).read().unwrap().ground;
        (ground.holes, ground.picture.get_pixel(1, 1).0)
    };
    assert_eq!(holes(0, json!({})), (true, [9, 80, 70]));
    assert_eq!(holes(128, json!({})), (false, [9, 80, 70]));
    let tile = json!([{ "id": "a", "set": "demo", "tile": "flat", "x": 0, "z": 0, "height": 0 }]);
    assert!(!holes(0, json!({ "tiles": tile })).0);
}

/// The page reads the same file, in `tileCut.test.ts`.
const SETTINGS_FILE: &str = include_str!("../../../../shared/cut-tile-settings.json");

#[test]
fn a_set_has_the_settings_of_the_map_that_its_sea_is_from() {
    let folder = imported(false);
    let sets = temp_dir("tile-cut-sets");
    let sea = cut_with(&folder, [512, 256, 256, 256], (-50.0, 50.0), json!({}));
    let dry = cut_with(&folder, [896, 896, 128, 128], (-50.0, 50.0), json!({}));
    let save =
        |piece: &Cut, more: Value| save(piece, &Shape::default(), wanted(more), &sets).unwrap();
    let settings = |id: &str| {
        let set = tile_set::read(&sets.join(id)).unwrap();
        set.rest.get(SETTINGS).cloned().unwrap_or_default()
    };
    let shared: Value = serde_json::from_str(SETTINGS_FILE).unwrap();
    let as_text = |value: Value| serde_json::to_string_pretty(&value).unwrap();

    let water = save(&sea, json!({ "sea": "water", "newSet": "Wet" }));
    assert_eq!(
        as_text(settings(&water.set)),
        as_text(shared["water"].clone())
    );
    let choice = json!({ "sea": "lava", "newSet": "Hot", "world": "Lava", "damage": 100 });
    let lava = save(&sea, choice);
    assert_eq!(
        as_text(settings(&lava.set)),
        as_text(shared["lava"].clone())
    );

    // A set from dry ground knows the light, and the water once there is a tile with a sea.
    let first = save(&dry, json!({ "newSet": "Dry", "sea": "water" }));
    assert_eq!(first.tile.sea, None);
    let light = json!({ "planet": "lush", "water": null, "paint": null });
    assert_eq!(settings(&first.set), light);
    let other = json!({ "set": first.set, "sea": "water", "world": "Desert" });
    save(&sea, other);
    assert_eq!(settings(&first.set), light);
    save(&sea, json!({ "set": first.set, "sea": "water" }));
    assert_eq!(settings(&first.set), shared["water"]);
    // One that has some keeps them.
    let again = json!({ "set": first.set, "sea": "lava", "damage": 5 });
    save(&sea, again);
    assert_eq!(settings(&first.set), shared["water"]);

    // A map with no paint has none to give.
    let plain = save(&cut(&project(), [0, 0, 128, 128], json!({})), json!({}));
    assert_eq!(settings(&plain.set), Value::Null);
}

#[test]
fn a_piece_is_read_once_until_a_file_or_the_piece_changes() {
    let folder = project();
    let piece = cut(&folder, [0, 0, 128, 128], json!({}));
    let first = piece.read().unwrap();
    let key = |cut: &Cut| format!("{cut:?} {:?}", cut.stamps());
    let before = key(&piece);
    assert_eq!(before, key(&piece));
    assert_ne!(before, key(&cut(&folder, [128, 0, 128, 128], json!({}))));
    Words::from_pixel(SAMPLES, SAMPLES, Luma([7]))
        .save(folder.join("heightmap.png"))
        .unwrap();
    assert_ne!(before, key(&piece));
    assert_ne!(first.ground.words, piece.read().unwrap().ground.words);
}

#[test]
fn the_view_has_what_the_drawer_shows() {
    let folder = project();
    let cache = temp_dir("tile-cut-cache");
    let piece = cut(&folder, [128, 0, 256, 128], json!({}));
    let seen = look(&piece, &Shape::default(), 8, &cache).unwrap();
    let json = json!(seen);
    assert_eq!(
        (json["columns"].as_u64(), json["rows"].as_u64()),
        (Some(33), Some(17))
    );
    let picture = image::open(cache.join(json["picture"].as_str().unwrap())).unwrap();
    assert_eq!((picture.width(), picture.height()), (32, 16));
    let bytes = fs::read(cache.join(json["heights"].as_str().unwrap())).unwrap();
    assert_eq!(
        bytes[..2],
        words_of(&folder).get_pixel(16, 0)[0].to_le_bytes()
    );
    // Another width has a view of its own, or the page would show the last one.
    let levelled = Shape {
        base: None,
        level: 32,
    };
    let other = json!(look(&piece, &levelled, 8, &cache).unwrap());
    assert_ne!(json["heights"], other["heights"]);
    assert_eq!(other["edges"], 0.0);
    assert!(json["edges"].as_f64().unwrap() > 1.0);
}

/// A patch of 128 by 128 whose picture `art` answers, with its middle at `x`, `z`.
fn patch(folder: &Path, art: impl Fn(u32, u32) -> [u8; 3], (x, z): (u32, u32)) -> Value {
    RgbImage::from_fn(128, 128, |x, y| Rgb(art(x, y)))
        .save(folder.join("patch.png"))
        .unwrap();
    json!({ "name": "Road", "picture": "patch.png", "x": x, "z": z, "sizeX": 128, "sizeZ": 128,
            "angle": 0, "blend": 0 })
}

/// The patches lie over a tile and over the author's ground, and one raises them.
#[test]
fn a_piece_with_patches_is_what_compile_makes_there() {
    let folder = project();
    add(&folder, "field", (256, 256), (5.0, 40.0), wet);
    let tiles =
        json!([{ "id": "a", "set": "demo", "tile": "field", "x": 256, "z": 256, "height": 3 }]);
    RgbaImage::from_fn(90, 70, |x, y| Rgba([200, x as u8, y as u8, (y * 3) as u8]))
        .save(folder.join("faint.png"))
        .unwrap();
    Words::from_fn(20, 20, |x, z| Luma([(x * z * 100) as u16]))
        .save(folder.join("heights.png"))
        .unwrap();
    let mut patches = json!([
        { "name": "Hill", "picture": "faint.png", "x": 300, "z": 330, "sizeX": 240, "sizeZ": 200,
          "angle": 35, "blend": 32, "heights": "heights.png", "low": -20, "high": 130 },
    ]);
    patches
        .as_array_mut()
        .unwrap()
        .push(patch(&folder, wet, (456, 200)));

    let placed = |more: Value| -> Placed {
        let mut placed = json!({ "folder": folder, "tiles": tiles });
        let fields = more.as_object().unwrap().clone();
        placed.as_object_mut().unwrap().extend(fields);
        serde_json::from_value(placed).unwrap()
    };
    let stage: patch_ground::Placed =
        serde_json::from_value(json!({ "folder": folder, "patches": patches })).unwrap();
    let cancel = Cancel::default();
    let out = serde_json::from_value(opts((0.0, 100.0))).unwrap();
    let made = Made {
        tiles: Some(placed(json!({}))),
        patches: Some(stage),
        ..nothing()
    };
    let out = prepare(out, made, &folder, &cancel).unwrap();
    let ground = image::open(&out.maintexture).unwrap().into_rgb8();
    let words = image::open(out.heightmap.unwrap()).unwrap().into_luma16();

    let [x, z, wide, long] = [128, 128, 384, 384];
    let more = json!({ "tiles": tiles, "patches": patches });
    let piece = cut(&folder, [x, z, wide, long], more).read().unwrap();
    let there = image::imageops::crop_imm(&ground, x, z, wide, long).to_image();
    assert!(piece.ground.picture == there);
    assert_eq!(piece.ground.range, (out.minh.unwrap(), out.maxh.unwrap()));
    assert_eq!(piece.ground.range, (-20.0, 130.0));
    let columns = wide / 8 + 1;
    for (at, &word) in piece.ground.words.iter().enumerate() {
        let (across, down) = (at as u32 % columns, at as u32 / columns);
        let there = words.get_pixel(x / 8 + across, z / 8 + down)[0];
        assert_eq!(word, there, "{across}, {down}");
    }
}

#[test]
fn a_patch_in_a_painted_sea_is_its_picture_in_the_piece() {
    let folder = imported(false);
    let other = |x: u32, y: u32| wet(y + 7, x + 3);
    let area = [512, 256, 128, 128];
    let patches = json!([patch(&folder, other, (576, 320))]);
    let piece = cut_with(&folder, area, (-50.0, 50.0), json!({ "patches": patches }));
    let ground = piece.read().unwrap().ground;
    assert!(ground.sea);
    let art = RgbImage::from_fn(128, 128, |x, y| Rgb(other(x, y)));
    near(&ground.picture, &art, 1);
}

/// The author's own floor is not painted there, so what fades into it is not either.
#[test]
fn a_patch_on_a_map_that_was_matched_to_its_tiles_is_its_picture_in_the_piece() {
    let folder = project();
    let range = (-80.0, -10.0);
    let own = texture(&folder);
    let mut road = patch(&folder, wet, (64, 64));
    let read = |patch: &Value| {
        let more = json!({ "patches": [patch], "paint": paint(), "matched": true });
        cut_with(&folder, [0, 0, 256, 128], range, more)
            .read()
            .unwrap()
            .ground
    };
    let ground = read(&road);
    // Placed on another map, it is painted for the water there.
    assert!(ground.sea);
    let want = RgbImage::from_fn(256, 128, |x, y| {
        if x < 128 {
            Rgb(wet(x, y))
        } else {
            *own.get_pixel(x, y)
        }
    });
    assert!(ground.picture == want);

    road["blend"] = json!(64);
    let ground = read(&road);
    let between = |a: u8, b: u8, n: u8| (a.min(b)..=a.max(b)).contains(&n);
    for (x, y, pixel) in ground.picture.enumerate_pixels() {
        let under = own.get_pixel(x, y);
        for channel in 0..3 {
            let over = want.get_pixel(x, y)[channel];
            assert!(between(under[channel], over, pixel[channel]), "{x}, {y}");
        }
    }
    assert_eq!(ground.picture.get_pixel(0, 0), own.get_pixel(0, 0));
}

#[test]
fn a_patch_can_close_a_hole_and_a_changed_one_is_read_again() {
    let folder = project();
    let mut holes = image::open(folder.join("texture.png"))
        .unwrap()
        .into_rgba8();
    for y in 40..60 {
        for x in 40..60 {
            holes.get_pixel_mut(x, y)[3] = 0;
        }
    }
    holes.save(folder.join("texture.png")).unwrap();
    let area = [0, 0, 128, 128];
    assert!(cut(&folder, area, json!({})).read().unwrap().ground.holes);
    let patches = json!([patch(&folder, wet, (64, 64))]);
    let piece = cut(&folder, area, json!({ "patches": patches }));
    assert!(!piece.read().unwrap().ground.holes);

    let before = piece.stamps();
    assert_eq!(before, piece.stamps());
    RgbImage::new(9, 9).save(folder.join("patch.png")).unwrap();
    assert_ne!(before, piece.stamps());
}

/// The author matched the map to its tiles, and one patch and one tile lie on their own bare
/// floor under water.
#[test]
fn a_cut_with_no_sea_is_the_ground_that_compile_makes_and_no_water_changes_it() {
    let folder = project();
    let range = (-80.0, -10.0);
    add(&folder, "sea", (128, 128), (-30.0, -30.0), wet);
    give_sea(&folder, "sea", Some("water"), 0.0);
    let tiles = json!([{ "id": "a", "set": "demo", "tile": "sea", "x": 256, "z": 0, "height": 0 }]);
    let patches = json!([patch(&folder, wet, (64, 64))]);
    let more = json!({ "tiles": tiles, "patches": patches, "paint": paint(), "matched": true,
                       "noSea": true });
    let piece = cut_with(&folder, [0, 0, 384, 128], range, more);

    let cancel = Cancel::default();
    let placed = json!({ "folder": folder, "tiles": tiles, "paint": paint() });
    let placed: Placed = serde_json::from_value(placed).unwrap();
    let stage = json!({ "folder": folder, "patches": patches, "paint": paint() });
    let stage: patch_ground::Placed = serde_json::from_value(stage).unwrap();
    let out = serde_json::from_value(opts(range)).unwrap();
    let made = Made {
        tiles: Some(placed),
        patches: Some(stage),
        ..nothing()
    };
    let out = prepare(out, made, &folder, &cancel).unwrap();
    let made = image::open(&out.maintexture).unwrap().into_rgb8();
    let part = |of: &RgbImage, x: u32, wide: u32| {
        image::imageops::crop_imm(of, x, 0, wide, 128).to_image()
    };
    let ground = piece.read().unwrap().ground;
    // The drawer still asks.
    assert!(ground.sea);
    assert!(ground.picture == part(&made, 0, 384));
    assert!(part(&made, 128, 128) == part(&texture(&folder), 128, 128));

    let other = project();
    let tiles = placed_in(&other, &piece, wanted(json!({})), 0, 0);
    let waters = [
        json!({}),
        json!({ "paint": paint() }),
        json!({ "paint": paint_of([5.0, 35.0, 60.0], [0.9, 2.0, 0.6]) }),
    ];
    for water in waters {
        let back = compile(&other, (-50.0, 50.0), tiles.clone(), water);
        assert!(part(&back.ground, 0, 384) == ground.picture);
    }
}

#[test]
fn a_cut_of_an_import_with_no_sea_keeps_the_paint_of_its_floor() {
    let folder = imported(false);
    let area = [384, 384, 256, 256];
    let piece = cut_with(&folder, area, (-50.0, 50.0), json!({ "noSea": true }));
    let own = image::imageops::crop_imm(&texture(&folder), 384, 384, 256, 256).to_image();
    assert!(piece.read().unwrap().ground.picture == own);

    let sets = temp_dir("tile-cut-sets");
    // A kind that is sent with it is not put on the tile.
    let saved = save(
        &piece,
        &Shape::default(),
        wanted(json!({ "sea": "water" })),
        &sets,
    )
    .unwrap();
    assert_eq!(saved.tile.sea, None);
    let set = tile_set::read(&sets.join(&saved.set)).unwrap();
    let light = json!({ "planet": "lush", "water": null, "paint": null });
    assert_eq!(set.rest[SETTINGS], light);
}

/// The author matched an import to tiles of another world, which Compile paints for the new
/// water. The floor of the import has the paint that it came with.
#[test]
fn a_cut_with_no_sea_has_its_tiles_painted_as_compile_paints_them() {
    let folder = imported(false);
    add(&folder, "sea", (128, 128), (-30.0, -30.0), wet);
    give_sea(&folder, "sea", Some("water"), 0.0);
    let tiles =
        json!([{ "id": "a", "set": "demo", "tile": "sea", "x": 512, "z": 256, "height": 0 }]);
    let area = [512, 256, 256, 128];
    let there = |of: &RgbImage| image::imageops::crop_imm(of, 512, 256, 256, 128).to_image();
    for water in [
        json!({ "paint": paint_of([5.0, 35.0, 60.0], [0.9, 0.9, 1.0]) }),
        json!({}),
    ] {
        let made = compile(&folder, (-50.0, 50.0), tiles.clone(), water.clone());
        let mut more = water;
        more["tiles"] = tiles.clone();
        more["matched"] = json!(true);
        more["noSea"] = json!(true);
        let piece = cut_with(&folder, area, (-50.0, 50.0), more);
        assert!(piece.read().unwrap().ground.picture == there(&made.ground));
    }
}

/// What Compile writes with a painted sea floor, or without `sea`, and how deep a pixel is.
fn compile_sea(folder: &Path, tiles: &Value, patches: &Value, sea: &Value) -> Compiled {
    let look = json!({ "folder": folder, "planet": "lava", "water": { "lava": false },
                       "seaFloor": sea });
    let paint = &sea_floor()["paint"];
    let made = Made {
        rooms: None,
        materials: None,
        metal_image: None,
        vent_mark: None,
        height_convert: None,
        tiles: serde_json::from_value(
            json!({ "folder": folder, "tiles": tiles, "paint": paint, "blend": 32 }),
        )
        .unwrap(),
        patches: serde_json::from_value(
            json!({ "folder": folder, "patches": patches, "paint": paint }),
        )
        .unwrap(),
        look: serde_json::from_value(look).unwrap(),
    };
    let given = serde_json::from_value(opts((-50.0, 50.0))).unwrap();
    let out = prepare(given, made, folder, &Cancel::default()).unwrap();
    let open = |path: &str| image::open(folder.join(path)).unwrap();
    Compiled {
        ground: open(&out.maintexture).into_rgb8(),
        words: open(&out.heightmap.unwrap()).into_luma16(),
        range: (out.minh.unwrap(), out.maxh.unwrap()),
    }
}

fn sea_floor() -> Value {
    serde_json::to_value(crate::sea_floor::tests::lava()).unwrap()
}

/// A tile with a sea beside one without, which are blended, and a patch that raises some of
/// the second. The author's own ground is under water beside them.
fn sea_map(folder: &Path) -> (Value, Value) {
    add(folder, "bay", (128, 256), (-30.0, -10.0), |x, y| {
        [150 + (x % 60) as u8, 20 + (y % 40) as u8, 0]
    });
    give_sea(folder, "bay", Some("lava"), 0.0);
    add(folder, "bed", (128, 256), (-30.0, 10.0), wet);
    Words::from_pixel(9, 9, Luma([0]))
        .save(folder.join("level.png"))
        .unwrap();
    let mut patch = patch(folder, |x, y| [x as u8, 200, y as u8], (460, 200));
    (patch["heights"], patch["low"], patch["high"]) =
        (json!("level.png"), json!(-8.0), json!(-8.0));
    let tile = |tile: &str, x: u32| json!({ "id": tile, "set": "demo", "tile": tile, "x": x, "z": 128, "height": 0 });
    (json!([tile("bay", 256), tile("bed", 384)]), json!([patch]))
}

const SEA_AREA: [u32; 4] = [128, 0, 512, 512];

#[test]
fn a_piece_of_a_painted_sea_is_what_compile_makes_as_it_is_seen() {
    let folder = project();
    let (tiles, patches) = sea_map(&folder);
    let made = compile_sea(&folder, &tiles, &patches, &sea_floor());
    let more = json!({ "tiles": tiles, "patches": patches, "blend": 32, "matched": true,
                       "seaFloor": sea_floor(), "paint": sea_floor()["paint"] });
    let piece = cut_with(&folder, SEA_AREA, (-50.0, 50.0), more);
    let ground = piece.read().unwrap().ground;
    assert!(ground.sea);
    let paint: Paint = serde_json::from_value(sea_floor()["paint"].clone()).unwrap();
    let depth = |x: u32, y: u32| {
        let sample = |x, z| height_of(made.words.get_pixel(x, z)[0], made.range);
        let (across, down) = (f64::from(x % 8) / 8.0, f64::from(y % 8) / 8.0);
        let row = |z| sample(x / 8, z) * (1.0 - across) + sample(x / 8 + 1, z) * across;
        -(row(y / 8) * (1.0 - down) + row(y / 8 + 1) * down) as f32
    };
    let (mut deep, mut dry) = (0, 0);
    for (x, y, pixel) in ground.picture.enumerate_pixels() {
        let (x, y) = (x + SEA_AREA[0], y + SEA_AREA[1]);
        let mut wanted = made.ground.get_pixel(x, y).0;
        let depth = depth(x, y);
        // Between the two, the slope counts too.
        if depth >= 10.0 {
            deep += 1;
            wanted = paint.shown(Shows::Sea, depth, wanted);
        } else if depth < 0.0 {
            dry += 1;
        } else {
            continue;
        }
        for (found, wanted) in pixel.0.into_iter().zip(wanted) {
            assert!(
                found.abs_diff(wanted) <= 1,
                "{x}, {y}: {found} for {wanted}"
            );
        }
    }
    assert!(deep > 50_000 && dry > 1_000, "{deep} {dry}");

    // As a tile on the same map, it is that ground again.
    let choice = wanted(json!({ "sea": "lava" }));
    let back = placed_in(&folder, &piece, choice, SEA_AREA[0], SEA_AREA[1]);
    let again = compile_sea(&folder, &back, &json!([]), &sea_floor());
    near(&again.ground, &made.ground, 2);
}

#[test]
fn a_cut_with_no_sea_has_no_painted_sea_floor() {
    let folder = project();
    let (tiles, patches) = sea_map(&folder);
    let read = |patches: &Value, sea: Value| {
        let more = json!({ "tiles": tiles, "patches": patches, "blend": 32, "matched": true,
                           "seaFloor": sea, "paint": sea_floor()["paint"], "noSea": true });
        cut_with(&folder, SEA_AREA, (-50.0, 50.0), more)
    };
    let picture = |cut: &Cut| cut.read().unwrap().ground.picture;
    let on = picture(&read(&patches, sea_floor()));
    assert!(on == picture(&read(&patches, Value::Null)));
    let off = compile_sea(&folder, &tiles, &patches, &Value::Null);
    let [x, z, wide, long] = SEA_AREA;
    let there = |of: &RgbImage| image::imageops::crop_imm(of, x, z, wide, long).to_image();
    assert!(on == there(&off.ground));

    // On the same map its floor is painted there, but for the lava that was the bay's own.
    let none = json!([]);
    let made = compile_sea(&folder, &tiles, &none, &sea_floor());
    let piece = read(&none, sea_floor());
    let back = placed_in(&folder, &piece, wanted(json!({})), x, z);
    let again = compile_sea(&folder, &back, &none, &sea_floor());
    for (x, y, pixel) in again.ground.enumerate_pixels() {
        if (256..384).contains(&x) && (128..384).contains(&y) {
            continue;
        }
        let wanted = made.ground.get_pixel(x, y);
        for channel in 0..3 {
            let off = pixel[channel].abs_diff(wanted[channel]);
            assert!(off <= 1, "{x}, {y}: {pixel:?} for {wanted:?}");
        }
    }
}

/// The distribution of the piece that `more` makes of a map with tiles.
fn detail_of(folder: &Path, area: [u32; 4], more: Value) -> Option<RgbaImage> {
    let piece = cut(folder, area, more).read().unwrap();
    piece.ground.distribution
}

#[test]
fn a_piece_has_the_part_of_the_authors_distribution_that_lies_over_it() {
    let folder = project();
    carry(&folder, "sand", (256, 256), |_, _| [0, 0, 0, 255]);
    let tiles =
        json!([{ "id": "a", "set": "demo", "tile": "sand", "x": 256, "z": 128, "height": 0 }]);
    // Its see-through pixels keep their colours.
    let art = |x: u32, z: u32| Rgba([x as u8, z as u8, 200, (x + z) as u8]);
    let own = |side: u32, times: u32, name: &str| {
        let path = folder.join(name);
        let picture = RgbaImage::from_fn(side, side, |x, z| art(x / times, z / times));
        if name.ends_with(".dds") {
            fs::write(&path, crate::splat::dds_picture(&picture)).unwrap();
        } else {
            picture.save(&path).unwrap();
        }
        json!({ "distribution": path, "tiles": tiles })
    };
    let area = [256, 128, 384, 256];
    let want = RgbaImage::from_fn(48, 32, |x, z| art(x + 32, z + 16));
    let found = detail_of(&folder, area, own(128, 1, "same.png")).unwrap();
    assert!(found == want);
    for (side, times, name) in [(512, 4, "large.png"), (512, 4, "large.dds")] {
        let found = detail_of(&folder, area, own(side, times, name)).unwrap();
        assert_eq!(found.dimensions(), (48, 32));
        for (found, want) in found.pixels().zip(want.pixels()) {
            for channel in 0..4 {
                let off = found[channel].abs_diff(want[channel]);
                assert!(off <= 5, "{name}: {found:?} for {want:?}");
            }
        }
    }
    // A pixel for each square of the map.
    let small = json!({ "distribution": folder.join("small.png") });
    RgbaImage::from_fn(8, 8, |x, z| Rgba([x as u8 * 30, z as u8 * 30, 0, 9]))
        .save(folder.join("small.png"))
        .unwrap();
    let found = detail_of(&folder, area, small).unwrap();
    let (left, right) = (found.get_pixel(0, 8), found.get_pixel(47, 8));
    assert!(
        left[0].abs_diff(46) <= 1 && right[0].abs_diff(134) <= 1,
        "{left:?} {right:?}"
    );

    let more = json!({ "distribution": folder.join("nowhere.png") });
    let error = cut(&folder, area, more).read().err().unwrap();
    assert!(error.contains("nowhere.png"), "{error}");
}

#[test]
fn a_piece_has_the_detail_of_the_map_only_where_a_tile_in_it_carries_some() {
    let folder = project();
    let art = |x: u32, z: u32| [x as u8, z as u8, 100, 155 - x as u8 - z as u8];
    carry(&folder, "oblong", (256, 128), art);
    let tiles = json!([
        { "id": "a", "set": "demo", "tile": "oblong", "x": 256, "z": 256, "height": 0, "turn": 1 },
        { "id": "b", "set": "demo", "tile": "flat", "x": 512, "z": 256, "height": 0 },
    ]);
    let more = json!({ "tiles": tiles, "blend": 0 });
    let found = detail_of(&folder, [256, 256, 384, 256], more.clone()).unwrap();
    for z in 0..32 {
        for x in 0..16 {
            // It is turned clockwise, so its west is in the north.
            assert_eq!(found.get_pixel(x, z).0, art(z, 15 - x), "{x}, {z}");
        }
    }
    let sums = found
        .pixels()
        .map(|pixel| pixel.0.iter().map(|&part| u32::from(part)).sum::<u32>());
    assert!(sums.eq([255; 48 * 32]));
    for area in [[512, 256, 128, 256], [0, 0, 256, 256]] {
        assert!(detail_of(&folder, area, more.clone()).is_none());
    }
}

#[test]
fn a_cut_tile_placed_back_gives_the_same_detail() {
    let folder = project();
    let own = RgbaImage::from_fn(128, 128, |x, z| Rgba([x as u8, z as u8, 0, 255 - x as u8]));
    let path = folder.join("own.png");
    own.save(&path).unwrap();
    let piece = cut(
        &folder,
        [128, 256, 256, 384],
        json!({ "distribution": path }),
    );
    let tiles = placed_in(&folder, &piece, wanted(json!({})), 128, 256);
    let placed = serde_json::from_value(json!({ "folder": folder, "tiles": tiles })).unwrap();
    let map = crate::splat::Heights {
        w: 129,
        h: 129,
        elmos: vec![50.0; 129 * 129],
    };
    let back = crate::splat::distribution(&map, crate::splat::tiled(&placed)).unwrap();
    for (x, z, pixel) in back.enumerate_pixels() {
        if (16..48).contains(&x) && (32..80).contains(&z) {
            assert_eq!(pixel, own.get_pixel(x, z), "{x}, {z}");
        }
    }
}

#[test]
fn a_piece_is_read_again_when_the_authors_distribution_changes() {
    let folder = project();
    let path = folder.join("own.png");
    let piece = cut(&folder, [0, 0, 128, 128], json!({ "distribution": path }));
    RgbaImage::new(128, 128).save(&path).unwrap();
    let before = piece.stamps();
    RgbaImage::new(256, 256).save(&path).unwrap();
    assert_ne!(before, piece.stamps());
}

#[test]
fn a_piece_has_the_cover_under_its_tiles() {
    let folder = project();
    let art = RgbImage::from_fn(64, 64, |x, y| Rgb([x as u8 * 3, y as u8 * 3, 9]));
    std::fs::create_dir(folder.join(".materials")).unwrap();
    let picture = folder.join(".materials/m.png");
    art.save(&picture).unwrap();
    let placed =
        json!([{ "id": "t", "set": "demo", "tile": "flat", "x": 256, "z": 384, "height": 0 }]);
    let area = [256, 384, 256, 128];
    let bare = cut(&folder, area, json!({ "tiles": placed }))
        .read()
        .unwrap();
    let materials = json!({
        "folder": folder, "cover": "m",
        "list": [{ "id": "m", "picture": ".materials/m.png", "tileSize": 100, "angle": 30 }],
    });
    let covered = cut(
        &folder,
        area,
        json!({ "tiles": placed, "materials": materials }),
    );
    let piece = covered.read().unwrap().ground.picture;

    let opts = serde_json::from_value(opts((0.0, 100.0))).unwrap();
    let made = Made {
        materials: Some(serde_json::from_value(materials).unwrap()),
        ..nothing()
    };
    let out = prepare(opts, made, &folder, &Cancel::default()).unwrap();
    let whole = image::open(out.maintexture).unwrap().into_rgb8();
    for (x, y, pixel) in piece.enumerate_pixels() {
        let want = if x < 128 {
            bare.ground.picture.get_pixel(x, y)
        } else {
            whole.get_pixel(x + 256, y + 384)
        };
        assert_eq!(pixel, want, "{x}, {y}");
    }

    // A piece that is kept is read again after its material has changed.
    let (_, first) = kept(&covered).unwrap();
    RgbImage::from_pixel(30, 30, Rgb([1, 2, 3]))
        .save(&picture)
        .unwrap();
    let (_, second) = kept(&covered).unwrap();
    assert_ne!(first.ground.picture, second.ground.picture);
}

#[test]
fn a_piece_has_the_paint_of_the_map_and_its_ground_detail() {
    let folder = project();
    std::fs::create_dir(folder.join(".materials")).unwrap();
    RgbImage::from_pixel(8, 8, Rgb([200, 100, 50]))
        .save(folder.join(".materials/m.png"))
        .unwrap();
    // The west half of the north west square.
    let paint = square(1, |_, x, _| if x < 64 { 255 } else { 0 });
    let strokes = painted(&folder, &["m"], &[("0,0", paint)]);
    let materials = json!({ "folder": folder, "list": [{
        "id": "m", "picture": ".materials/m.png", "tileSize": 8, "angle": 0, "detail": "rock",
    }] });
    let more = json!({ "strokes": strokes, "materials": materials });
    let piece = |x: u32, more: &Value| cut(&folder, [x, 0, 256, 128], more.clone()).read();
    let ground = piece(128, &more).unwrap().ground;
    assert_eq!(ground.picture.get_pixel(100, 60).0, [200, 100, 50]);
    let bare = piece(128, &json!({})).unwrap().ground;
    assert_eq!(
        ground.picture.get_pixel(200, 60),
        bare.picture.get_pixel(200, 60)
    );
    assert_eq!(ground.words, bare.words);
    assert!(bare.distribution.is_none());
    let detail = ground.distribution.unwrap();
    assert_eq!(detail.dimensions(), (32, 16));
    assert_eq!(detail.get_pixel(10, 5).0, [255, 0, 0, 0]);
    // One with no paint in it is as it was.
    assert!(piece(512, &more).unwrap().ground.distribution.is_none());

    let covered = json!({ "materials": {
        "folder": folder, "list": materials["list"], "cover": "m",
    } });
    let detail = piece(512, &covered).unwrap().ground.distribution.unwrap();
    assert!(detail.pixels().all(|pixel| pixel.0 == [255, 0, 0, 0]));
}

#[test]
fn a_piece_has_the_road_of_the_map_and_its_ground_detail_where_that_reaches() {
    let folder = project();
    std::fs::create_dir(folder.join(".materials")).unwrap();
    RgbImage::from_pixel(8, 8, Rgb([200, 100, 50]))
        .save(folder.join(".materials/m.png"))
        .unwrap();
    let materials = json!({ "folder": folder, "list": [{
        "id": "m", "picture": ".materials/m.png", "tileSize": 8, "angle": 0, "detail": "rock",
    }] });
    let road = json!([{
        "kind": "path", "curved": false, "mode": "none", "amount": 0, "height": 0,
        "points": [{ "x": 0, "z": 64, "height": 0 }, { "x": 1024, "z": 64, "height": 0 }],
        "width": 64, "side": 0, "rough": { "strength": 0, "size": 64, "seed": 1 },
        "material": "m",
    }]);
    let more = json!({ "landforms": road, "materials": materials });
    let piece = |z: u32, more: &Value| cut(&folder, [128, z, 256, 128], more.clone()).read();
    let ground = piece(0, &more).unwrap().ground;
    let bare = piece(0, &json!({})).unwrap().ground;
    assert_eq!(ground.picture.get_pixel(100, 64).0, [200, 100, 50]);
    assert_eq!(
        ground.picture.get_pixel(100, 10),
        bare.picture.get_pixel(100, 10)
    );
    assert_eq!(ground.words, bare.words);
    let detail = ground.distribution.unwrap();
    assert_eq!(detail.get_pixel(10, 8).0, [255, 0, 0, 0]);
    // One beside the road, in the same square of paint, is as it was.
    assert!(piece(128, &more).unwrap().ground.distribution.is_none());
}

#[test]
fn a_piece_has_the_automatic_ground_of_the_map_where_that_reaches() {
    let folder = project();
    std::fs::create_dir(folder.join(".materials")).unwrap();
    RgbImage::from_pixel(8, 8, Rgb([200, 100, 50]))
        .save(folder.join(".materials/m.png"))
        .unwrap();
    // A ramp of 45 degrees to the east, from 256 to 320, in the middle of a level map.
    let ramp = json!([{
        "kind": "ramp", "width": 128, "side": 0, "runIn": 0, "runOut": 0,
        "from": { "x": 256, "z": 512, "height": 20 },
        "to": { "x": 320, "z": 512, "height": 84 },
    }]);
    image::ImageBuffer::<image::Luma<u16>, Vec<u16>>::from_pixel(129, 129, image::Luma([13107]))
        .save(folder.join("heightmap.png"))
        .unwrap();
    let rule = json!({ "on": false });
    let materials = json!({
        "folder": folder,
        "list": [{ "id": "m", "picture": ".materials/m.png", "tileSize": 8, "angle": 0,
                   "detail": "rock" }],
        "rules": {
            "slopes": { "on": true, "material": "m", "from": 30, "to": 40 },
            "shore": { "on": false, "land": 0, "water": 0, "height": 0, "steepest": 0 },
            "seaBed": rule,
        },
    });
    let tiles =
        json!([{ "id": "t", "set": "demo", "tile": "flat", "x": 256, "z": 512, "height": 20 }]);
    let piece = |area, materials: &Value, tiles: &Value| {
        let more = json!({ "materials": materials, "landforms": ramp, "tiles": tiles });
        cut(&folder, area, more)
    };
    let none = json!([]);
    let area = [256, 384, 256, 256];
    let steep = piece(area, &materials, &none).read().unwrap().ground;
    let bare = piece(area, &Value::Null, &none).read().unwrap().ground;
    assert_eq!(steep.words, bare.words);

    let opts = serde_json::from_value(opts((0.0, 100.0))).unwrap();
    let raised: patch_ground::Placed =
        serde_json::from_value(json!({ "folder": folder, "patches": [], "landforms": ramp }))
            .unwrap();
    let made = Made {
        materials: Some(serde_json::from_value(materials.clone()).unwrap()),
        patches: Some(raised),
        ..nothing()
    };
    let out = prepare(opts, made, &folder, &Cancel::default()).unwrap();
    let whole = image::open(out.maintexture).unwrap().into_rgb8();
    for (x, y, pixel) in steep.picture.enumerate_pixels() {
        assert_eq!(pixel, whole.get_pixel(x + 256, y + 384), "{x}, {y}");
    }
    assert_eq!(steep.picture.get_pixel(30, 128).0, [200, 100, 50]);
    let detail = steep.distribution.unwrap();
    assert_eq!(detail.get_pixel(3, 16).0, [255, 0, 0, 0]);

    // On level ground, and where a tile covers the slope, there is nothing of the rules.
    let level = piece([640, 0, 128, 128], &materials, &none).read().unwrap();
    assert!(level.ground.distribution.is_none());
    let tiled = piece([256, 512, 128, 128], &materials, &tiles).read();
    assert!(tiled.unwrap().ground.distribution.is_none());

    // It is another piece once a square of rules that are kept off changes.
    let with = |name: &str| {
        let mut materials = materials.clone();
        materials["rulesOff"] = json!({ "0,0": name.repeat(64) });
        piece(area, &materials, &none)
    };
    assert_eq!(
        with("0").stamps().len(),
        piece(area, &materials, &none).stamps().len() + 1
    );
}
