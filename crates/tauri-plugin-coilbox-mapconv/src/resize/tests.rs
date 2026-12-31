use std::fs;

use image::{Luma, Rgb, RgbImage, Rgba, RgbaImage};
use serde_json::json;

use super::*;
use crate::heightmap::Words;
use crate::test_dir::temp_dir;
use crate::tile_ground::tests as tiles;

/// The side of the test map in elmos, and in height samples.
pub(super) const SIDE: u32 = 1024;
pub(super) const SAMPLES: u32 = SIDE / 8 + 1;

const GREEN: [u8; 3] = [10, 200, 30];

/// A map with ground from 0 to 100 elmos, which `texture.png` and `heightmap.png` are of.
pub(super) fn map(folder: &Path, noclamp: bool) -> Map {
    serde_json::from_value(json!({
        "folder": folder,
        "texture": folder.join("texture.png"),
        "heightmap": folder.join("heightmap.png"),
        "minHeight": 0, "maxHeight": 100, "noclamp": noclamp,
    }))
    .unwrap()
}

fn change(add: [i32; 4], height: f64, ease: f64) -> Change {
    let new = NewGround {
        height,
        colour: GREEN,
    };
    Change {
        add: Sides {
            west: add[0],
            east: add[1],
            north: add[2],
            south: add[3],
        },
        ground: Sides {
            west: new,
            east: new,
            north: new,
            south: new,
        },
        ease,
        others: BTreeMap::new(),
        copies: None,
    }
}

pub(super) fn run(map: &Map, change: &Change) -> Grown {
    write(map, change, &Cancel::default(), &|_| {}).unwrap()
}

pub(super) fn words_of(grown: &Grown) -> Words {
    image::open(&grown.files[&Kind::Heightmap])
        .unwrap()
        .into_luma16()
}

/// The old part of a grown heightmap.
fn old_part(grown: &Grown, add: [i32; 4]) -> Vec<u16> {
    let [west, _, north, _] = add.map(i32::unsigned_abs);
    let (x, z) = (west * 64, north * 64);
    image::imageops::crop_imm(&words_of(grown), x, z, SAMPLES, SAMPLES)
        .to_image()
        .into_raw()
}

pub(super) fn names(folder: &Path) -> Vec<String> {
    let mut names: Vec<_> = fs::read_dir(folder)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}

#[test]
fn old_heights_and_ground_keep_their_place_at_each_side() {
    let folder = tiles::project();
    let before = image::open(folder.join("texture.png")).unwrap().into_rgb8();
    for noclamp in [true, false] {
        let map = map(&folder, noclamp);
        let old = map.words((SIDE, SIDE)).unwrap();
        for add in [
            [2, 0, 0, 0],
            [0, 2, 0, 0],
            [0, 0, 2, 0],
            [0, 0, 0, 2],
            [1, 1, 2, 2],
        ] {
            for ease in [0.0, 128.0, 512.0, 9000.0] {
                let grown = run(&map, &change(add, 40.0, ease));
                assert_eq!(old_part(&grown, add), old, "{add:?} {ease}");
                assert_eq!((grown.min_height, grown.max_height), (0.0, 100.0));
            }
            let grown = run(&map, &change(add, 40.0, 0.0));
            let add = add.map(i32::unsigned_abs);
            let size = (
                SIDE + (add[0] + add[1]) * 512,
                SIDE + (add[2] + add[3]) * 512,
            );
            assert_eq!((grown.width, grown.height), size);
            let ground = image::open(&grown.files[&Kind::Texture]).unwrap();
            assert_eq!(ground.color(), ColorType::Rgb8);
            let (x, y) = (add[0] * 512, add[2] * 512);
            let ground = ground.into_rgb8();
            assert_eq!(ground.dimensions(), size);
            let part = image::imageops::crop_imm(&ground, x, y, SIDE, SIDE).to_image();
            assert!(part == before, "{add:?}");
            let new = ground
                .enumerate_pixels()
                .filter(|(px, py, _)| !(x..x + SIDE).contains(px) || !(y..y + SIDE).contains(py));
            assert!({ new }.all(|(_, _, pixel)| pixel.0 == GREEN));
        }
    }
    // The author's files are as they were, and no name was used twice.
    let after = image::open(folder.join("texture.png")).unwrap().into_rgb8();
    assert!(after == before);
}

#[test]
fn what_is_left_of_a_map_that_is_cut_keeps_its_heights_and_ground() {
    let folder = tiles::project();
    let map = map(&folder, false);
    let old = map.words((SIDE, SIDE)).unwrap();
    let before = image::open(folder.join("texture.png")).unwrap().into_rgb8();
    for add in [[-1, 1, 0, 0], [0, 0, 1, -1], [-1, 1, -1, 1]] {
        let grown = run(&map, &change(add, 40.0, 128.0));
        assert_eq!((grown.width, grown.height), (SIDE, SIDE));
        // The range stays when the highest hill is cut off.
        assert_eq!((grown.min_height, grown.max_height), (0.0, 100.0));
        let words = words_of(&grown);
        let ground = image::open(&grown.files[&Kind::Texture])
            .unwrap()
            .into_rgb8();
        // The place that was at one of the map now, or `None` for new ground.
        let was = |x: u32, z: u32, unit: i64, last: i64| {
            let from = |at: u32, first: i32| {
                let was = i64::from(at) - i64::from(first) * unit;
                (0..=last).contains(&was).then_some(was as u32)
            };
            from(x, add[0]).zip(from(z, add[2]))
        };
        let mut same = 0;
        for (x, z, word) in words.enumerate_pixels() {
            if let Some((x, z)) = was(x, z, 64, i64::from(SAMPLES) - 1) {
                let was = old[(z * SAMPLES + x) as usize];
                assert_eq!(word.0[0], was, "{add:?} {x} {z}");
                same += 1;
            }
        }
        assert!(same >= 65 * 65, "{same}");
        for (x, z, pixel) in ground.enumerate_pixels() {
            let was = was(x, z, 512, i64::from(SIDE) - 1);
            let expected = was.map_or(GREEN, |(x, z)| before.get_pixel(x, z).0);
            assert_eq!(pixel.0, expected, "{add:?} {x} {z}");
        }
    }
}

#[test]
fn a_map_that_grows_and_is_cut_by_as_much_is_as_it_was() {
    let folder = tiles::project();
    let map = map(&folder, false);
    let old = map.words((SIDE, SIDE)).unwrap();
    image::GrayImage::from_fn(64, 64, |x, y| Luma([(x * 3 + y) as u8]))
        .save(folder.join("metal.png"))
        .unwrap();
    // The engine stretches this one, so it can be any size.
    RgbImage::from_fn(100, 50, |x, y| Rgb([x as u8, y as u8, 0]))
        .save(folder.join("specular.png"))
        .unwrap();
    fs::write(folder.join("trees.txt"), "tree 10 0 20.5 90\nsign\n").unwrap();
    let mut larger = change([2, 0, 1, 1], 40.0, 256.0);
    larger.others = [
        (Kind::Metalmap, folder.join("metal.png")),
        (Kind::Specular, folder.join("specular.png")),
        (Kind::Features, folder.join("trees.txt")),
    ]
    .into();
    let grown = run(&map, &larger);
    let mut now = map.clone();
    now.texture = grown.files[&Kind::Texture].clone();
    now.heightmap = grown.files[&Kind::Heightmap].clone();
    now.noclamp = true;
    let mut smaller = change([-2, 0, -1, -1], 0.0, 0.0);
    smaller.others = grown.files.clone();
    smaller.others.remove(&Kind::Texture);
    smaller.others.remove(&Kind::Heightmap);
    let cut = run(&now, &smaller);
    assert_eq!((cut.width, cut.height), (SIDE, SIDE));
    assert_eq!(words_of(&cut).into_raw(), old);
    let same = |kind: Kind, name: &str| {
        let was = image::open(folder.join(name)).unwrap();
        image::open(&cut.files[&kind]).unwrap() == was
    };
    assert!(same(Kind::Texture, "texture.png"));
    assert!(same(Kind::Metalmap, "metal.png"));
    assert!(same(Kind::Specular, "specular.png"));
    let trees = fs::read_to_string(&cut.files[&Kind::Features]).unwrap();
    assert_eq!(trees, "tree 10 0 20.5 90\nsign\n");
}

#[test]
fn new_ground_beside_a_cut_starts_from_the_edge_that_is_left() {
    let folder = tiles::project();
    let mut map = map(&folder, true);
    // Tiles along the east, higher in the half that stays.
    let placed: Vec<_> = (0..8)
        .map(|n| ("flat", 896, n * 128, if n < 4 { 10.0 } else { 60.0 }))
        .collect();
    map.tiles = Some(tiles::placed(&folder, &placed));
    let grown = run(&map, &change([0, 2, -1, 1], 0.0, 1024.0));
    let first = words_of(&grown).get_pixel(SAMPLES, 32).0[0];
    // `flat` stands at 20 over its base. One sample on, it has hardly begun to go down.
    assert!((height_of(first, (0.0, 100.0)) - 80.0).abs() < 0.1);
}

#[test]
fn features_that_are_cut_off_are_not_in_the_file() {
    let text = "edge 1024 0 0 90\ngone 1023 5 3 0\nkept 1500 5 3 0\nlow 1500 5 700 0\nout -5 0 3 0\nsign\n";
    let sides = Sides {
        west: -2,
        south: -1,
        ..Default::default()
    };
    // One that was off the map before is no loss.
    assert_eq!(
        moved_features(text, &sides, (2048, 1024), (1024, 512)),
        "edge 0 0 0 90\nkept 476 5 3 0\nout -1029 0 3 0\nsign\n"
    );
}

#[test]
fn new_ground_goes_from_the_old_edge_to_its_own_height() {
    let folder = tiles::project();
    let map = map(&folder, true);
    let old = map.words((SIDE, SIDE)).unwrap();
    let grown = run(&map, &change([2, 0, 2, 0], 40.0, 256.0));
    let words = words_of(&grown);
    let height = |x: u32, z: u32| height_of(words.get_pixel(x, z).0[0], (0.0, 100.0));
    let step = 100.0 / 65535.0;
    // Half way, at 128 elmos, it is half way between the two.
    let edge = height_of(old[50 * SAMPLES as usize], (0.0, 100.0));
    assert!((height(128 - 16, 128 + 50) - (edge + 40.0) / 2.0).abs() < step);
    for x in 0..=128 - 32 {
        assert!((height(x, 128 + 50) - 40.0).abs() < step, "{x}");
    }
    // A corner goes on from the ground on both sides of it, with no cliff in it.
    let all: Vec<f64> = words
        .pixels()
        .map(|word| height_of(word.0[0], (0.0, 100.0)))
        .collect();
    let columns = words.width() as usize;
    for z in 0..128 {
        for x in 0..128 {
            let here = all[z * columns + x];
            assert!((here - all[z * columns + x + 1]).abs() < 8.0, "{x} {z}");
            assert!((here - all[(z + 1) * columns + x]).abs() < 8.0, "{x} {z}");
        }
    }
}

#[test]
fn ground_outside_the_range_makes_it_wider_and_moves_no_height_by_more_than_half_a_step() {
    let folder = tiles::project();
    let map = map(&folder, false);
    let old = map.words((SIDE, SIDE)).unwrap();
    for (height, range) in [(-50.0, (-50.0, 100.0)), (300.0, (0.0, 300.0))] {
        let grown = run(&map, &change([2, 0, 0, 0], height, 0.0));
        assert_eq!((grown.min_height, grown.max_height), range);
        let half = (range.1 - range.0) / 65535.0 / 2.0;
        for (&was, &now) in old.iter().zip(&old_part(&grown, [2, 0, 0, 0])) {
            let moved = height_of(now, range) - height_of(was, (0.0, 100.0));
            assert!(moved.abs() <= half * 1.001, "{moved}");
        }
    }
}

#[test]
fn new_ground_starts_from_the_tiles_that_show_and_is_suggested_from_them() {
    let folder = tiles::project();
    let mut map = map(&folder, true);
    // Its east half is off the map.
    let placed: Vec<_> = (0..8).map(|n| ("flat", 896, n * 128, 60.0)).collect();
    map.tiles = Some(tiles::placed(&folder, &placed));
    let found = suggest(&map).unwrap();
    // `flat` stands at 20 over its base, and its picture has 202 for red.
    assert!((found.east.height - 80.0).abs() < 0.01, "{found:?}");
    assert_eq!(found.east.colour[0], 202);
    let bare = image::open(folder.join("texture.png")).unwrap().into_rgb8();
    let mean = (0..SIDE)
        .flat_map(|y| (0..8).map(move |x| (x, y)))
        .map(|(x, y)| u64::from(bare.get_pixel(x, y).0[1]))
        .sum::<u64>() as f64
        / f64::from(SIDE * 8);
    assert!((f64::from(found.west.colour[1]) - mean).abs() <= 0.5);

    let mut change = change([0, 2, 0, 0], 0.0, 0.0);
    change.ground.east.height = found.east.height;
    let grown = run(&map, &change);
    let old = map.words((SIDE, SIDE)).unwrap();
    // The author's own ground is still what is under the tiles.
    assert_eq!(old_part(&grown, [0; 4]), old);
    let first = words_of(&grown).get_pixel(SAMPLES, 40).0[0];
    let range = (grown.min_height, grown.max_height);
    assert!((height_of(first, range) - 80.0).abs() < 0.01);
}

#[test]
fn the_colour_of_new_ground_is_suggested_from_a_patch_at_that_side() {
    let folder = tiles::project();
    RgbImage::from_pixel(64, 64, Rgb([240, 10, 20]))
        .save(folder.join("patch.png"))
        .unwrap();
    let mut map = map(&folder, true);
    let bare = suggest(&map).unwrap();
    let patch = json!({ "folder": folder, "patches": [{
        "id": "p", "name": "p", "picture": "patch.png",
        "x": 1024, "z": 512, "sizeX": 128, "sizeZ": 1024, "angle": 0, "blend": 0,
    }]});
    map.patches = Some(serde_json::from_value(patch).unwrap());
    let found = suggest(&map).unwrap();
    assert_eq!(found.east.colour, [240, 10, 20]);
    assert_eq!(found.west, bare.west);
    assert_eq!(found.east.height, bare.east.height);

    // The new files are the author's own ground, without the patch.
    let grown = run(&map, &change([2, 0, 0, 0], 40.0, 0.0));
    let ground = image::open(&grown.files[&Kind::Texture])
        .unwrap()
        .into_rgb8();
    let own = image::open(folder.join("texture.png")).unwrap().into_rgb8();
    let part = image::imageops::crop_imm(&ground, 1024, 0, SIDE, SIDE).to_image();
    assert!(part == own);

    // With heights it does not raise what is suggested, as new ground starts from the
    // ground under it.
    RgbImage::new(4, 4).save(folder.join("level.png")).unwrap();
    let patch = &mut map.patches.as_mut().unwrap().patches[0];
    patch.heights = Some("level.png".to_string());
    (patch.low, patch.high) = (Some(90.0), Some(200.0));
    let found = suggest(&map).unwrap();
    assert_eq!(found.east.height, bare.east.height);
    assert_eq!(found.west, bare.west);
    // The new heightmap is the author's own too.
    let grown = run(&map, &change([2, 0, 0, 0], 40.0, 0.0));
    let old = map.words((SIDE, SIDE)).unwrap();
    assert_eq!(old_part(&grown, [2, 0, 0, 0]), old);
}

#[test]
fn new_ground_starts_from_the_ground_under_a_patch() {
    let folder = tiles::project();
    let bare = map(&folder, true);

    // It ends 64 elmos over the east edge, halfway through its fade.
    RgbImage::new(4, 4).save(folder.join("level.png")).unwrap();
    let patches = json!({ "folder": folder, "patches": [{
        "id": "p", "name": "p", "picture": "level.png", "heights": "level.png",
        "low": 300, "high": 400,
        "x": 832, "z": 512, "sizeX": 512, "sizeZ": 512, "angle": 0, "blend": 128,
    }]});
    let mut patched = bare.clone();
    patched.patches = Some(serde_json::from_value(patches).unwrap());
    let range = |grown: &Grown| (grown.min_height, grown.max_height);
    // With the patch taken off, it is all the author's own, beside a cut too.
    for add in [[-1, 1, 0, 0], [0, 2, 0, 0]] {
        let change = change(add, 40.0, 256.0);
        let (grown, own) = (run(&patched, &change), run(&bare, &change));
        assert_eq!(words_of(&grown), words_of(&own));
        assert_eq!(range(&grown), range(&own));
    }

    let grown = run(&patched, &change([0, 2, 0, 0], 40.0, 256.0));
    patched.heightmap = grown.files[&Kind::Heightmap].clone();
    (patched.min_height, patched.max_height) = range(&grown);
    let size = (grown.width, grown.height);
    let words = patched.words(size).unwrap();
    let cancel = Cancel::default();
    let seen = seen::heights(&patched.placed(), words, size, patched.range(), &cancel).unwrap();
    let row = &seen[64 * samples(size).0..][..samples(size).0];
    let step = |x: usize| (row[x + 1] - row[x]).abs();
    // From the start of the fade to the old edge, and then to the end of the fade.
    let before = (120..128).map(step).fold(0.0, f64::max);
    let after = (128..136).map(step).fold(0.0, f64::max);
    assert!(before > 10.0, "{before}");
    assert!(after < before * 1.2, "{before} {after}");
}

#[test]
fn ground_that_shows_tiles_is_as_high_beside_new_ground_as_at_the_edge() {
    let folder = tiles::project();
    let mut map = map(&folder, true);
    // One reaches over the edge, and one is up against it.
    let at = |by: i32| {
        let placed = [("hill", by - 128, 256, 5.0), ("flat", by, 512, 30.0)];
        tiles::placed(&folder, &placed)
    };
    map.tiles = Some(at(0));
    let grown = run(&map, &change([2, 0, 0, 0], 40.0, 256.0));
    let heights = |map: &Map, tiles: &Placed, size| {
        let words = map.words(size).unwrap();
        seen::heights(tiles, words, size, map.range(), &Cancel::default()).unwrap()
    };
    let before = heights(&map, &at(0), (SIDE, SIDE));
    let mut larger = map.clone();
    larger.heightmap = grown.files[&Kind::Heightmap].clone();
    larger.noclamp = true;
    let size = (grown.width, grown.height);
    let after = heights(&larger, &at(1024), size);
    let (old, new) = (samples((SIDE, SIDE)), samples(size));
    for z in 0..old.1 {
        for x in 0..old.0 {
            let moved = after[z * new.0 + 128 + x] - before[z * old.0 + x];
            assert!(moved.abs() < 0.01, "{x} {z} {moved}");
        }
    }
}

#[test]
fn each_kind_of_picture_stays_that_kind() {
    let folder = temp_dir("resize-kinds");
    let size = (SIDE, SIDE);
    let hole = |x: u32, y: u32| if x < 40 && y < 40 { 0 } else { 255 };
    let sources: Vec<(DynamicImage, ColorType)> = vec![
        (
            image::GrayImage::from_fn(size.0, size.1, |x, _| Luma([x as u8])).into(),
            // A green side cannot be grey.
            ColorType::Rgb8,
        ),
        (
            RgbaImage::from_fn(size.0, size.1, |x, y| Rgba([x as u8, 1, 2, hole(x, y)])).into(),
            ColorType::Rgba8,
        ),
        (
            image::ImageBuffer::from_fn(size.0, size.1, |x, y| Rgb([x as u16 * 60, y as u16, 9]))
                .into(),
            ColorType::Rgb16,
        ),
        // Clear everywhere, which Compile reads as solid.
        (
            RgbaImage::from_pixel(size.0, size.1, Rgba([1, 2, 3, 0])).into(),
            ColorType::Rgb8,
        ),
    ];
    for (picture, kind) in sources {
        let path = folder.join("texture.png");
        let _ = fs::remove_file(&path);
        picture.save(&path).unwrap();
        let ground = Sides::<NewGround> {
            west: NewGround {
                height: 0.0,
                colour: GREEN,
            },
            ..Default::default()
        };
        let read = Picture::read(&path, Kind::Texture, size, true).unwrap();
        let mut to = change([2, 0, 0, 0], 0.0, 0.0);
        to.ground = ground;
        let out = folder.join("out.png");
        let mut file = fs::File::create(&out).unwrap();
        read.write_grown(
            &mut file,
            &out,
            Kind::Texture,
            size,
            &to,
            &Cancel::default(),
        )
        .unwrap();
        let grown = image::open(&out).unwrap();
        assert_eq!(grown.color(), kind);
        assert_eq!((grown.width(), grown.height()), (SIDE * 2, SIDE));
        let same = |a: [u16; 4], b: [u16; 4]| {
            // The alpha of the one that was clear everywhere is gone.
            a[..3] == b[..3] && (kind != ColorType::Rgba8 || a[3] == b[3])
        };
        let (was, now) = (picture.into_rgba16(), grown.into_rgba16());
        for (x, y) in [(0, 0), (39, 39), (40, 40), (700, 13), (1023, 1023)] {
            assert!(same(was.get_pixel(x, y).0, now.get_pixel(x + SIDE, y).0));
        }
        let new = GREEN.map(|part| u16::from(part) * 257);
        assert_eq!(now.get_pixel(5, 5).0, [new[0], new[1], new[2], 65535]);
    }
}

#[test]
fn maps_of_cells_take_what_most_of_a_side_has_and_others_its_mean() {
    let folder = tiles::project();
    // Metal at its own size, types at a quarter of theirs, and grass that has to be scaled.
    image::GrayImage::from_fn(64, 64, |x, y| {
        Luma([if x > 0 {
            7
        } else if y < 40 {
            90
        } else {
            3
        }])
    })
    .save(folder.join("metal.png"))
    .unwrap();
    image::GrayImage::from_fn(16, 16, |x, y| Luma([(y * 16 + x) as u8]))
        .save(folder.join("type.png"))
        .unwrap();
    image::GrayImage::from_fn(33, 31, |x, _| Luma([x as u8]))
        .save(folder.join("grass.png"))
        .unwrap();
    RgbImage::from_fn(100, 50, |_, y| Rgb([if y < 25 { 10 } else { 20 }, 0, 0]))
        .save(folder.join("specular.png"))
        .unwrap();
    RgbImage::from_pixel(512, 512, Rgb([1, 2, 3]))
        .save(folder.join("mip.png"))
        .unwrap();
    fs::write(
        folder.join("trees.txt"),
        "tree 10 0 20.5 90\n\nnot a feature\n",
    )
    .unwrap();
    let mut change = change([2, 0, 2, 0], 40.0, 0.0);
    change.others = [
        (Kind::Metalmap, "metal.png"),
        (Kind::Typemap, "type.png"),
        (Kind::Shinemap, "type.png"),
        (Kind::Vegmap, "grass.png"),
        (Kind::Specular, "specular.png"),
        (Kind::Mip1, "mip.png"),
        (Kind::Features, "trees.txt"),
    ]
    .map(|(kind, name)| (kind, folder.join(name)))
    .into();
    let seen = std::cell::RefCell::new(Vec::new());
    let grown = write(&map(&folder, true), &change, &Cancel::default(), &|p| {
        seen.borrow_mut().push((p.index, p.total));
    })
    .unwrap();
    assert_eq!(
        seen.into_inner(),
        (1..=9).map(|n| (n, 9)).collect::<Vec<_>>()
    );
    let read = |kind: Kind| image::open(&grown.files[&kind]).unwrap();

    let metal = read(Kind::Metalmap).into_luma8();
    assert_eq!(metal.dimensions(), (128, 128));
    // The corner is the west side's.
    assert_eq!(metal.get_pixel(0, 0).0, [90]);
    assert_eq!(metal.get_pixel(5, 120).0, [90]);
    assert_eq!(metal.get_pixel(70, 3).0, [7]);
    assert_eq!(metal.get_pixel(64, 64 + 50).0, [3]);
    let types = read(Kind::Typemap).into_luma8();
    assert_eq!(types.dimensions(), (32, 32));
    assert_eq!(types.get_pixel(16 + 3, 16 + 5).0, [83]);
    assert_eq!(read(Kind::Shinemap).into_luma8(), types);
    let grass = read(Kind::Vegmap).into_luma8();
    assert_eq!(grass.dimensions(), (64, 64));
    // As `mapcompile` takes them from 33 pixels for 32 cells.
    assert_eq!(grass.get_pixel(32 + 31, 40).0, [(31 * 33 / 32) as u8]);
    let specular = read(Kind::Specular).into_rgb8();
    assert_eq!(specular.dimensions(), (200, 100));
    assert_eq!(specular.get_pixel(0, 70).0, [15, 0, 0]);
    let mip = read(Kind::Mip1).into_rgb8();
    assert_eq!(mip.dimensions(), (1024, 1024));
    assert_eq!(mip.get_pixel(0, 0).0, GREEN);
    assert_eq!(mip.get_pixel(512, 512).0, [1, 2, 3]);
    let trees = fs::read_to_string(&grown.files[&Kind::Features]).unwrap();
    assert_eq!(trees, "tree 1034 0 1044.5 90\n\nnot a feature\n");
}

#[test]
fn a_raw_heightmap_and_one_that_is_too_large_are_read_as_compile_reads_them() {
    let folder = tiles::project();
    let words = Words::from_fn(SAMPLES, SAMPLES, |x, z| Luma([(x * 90 + z * 7) as u16]));
    let bytes: Vec<u8> = words.iter().flat_map(|word| word.to_le_bytes()).collect();
    fs::write(folder.join("height.r16"), bytes).unwrap();
    let mut map = map(&folder, true);
    map.heightmap = folder.join("height.r16");
    let change = change([2, 0, 0, 0], 40.0, 64.0);
    assert_eq!(
        old_part(&run(&map, &change), [2, 0, 0, 0]),
        words.into_raw()
    );

    Words::from_fn(SIDE, SIDE, |x, z| Luma([(x * 30 + z * 7) as u16]))
        .save(folder.join("large.png"))
        .unwrap();
    map.heightmap = folder.join("large.png");
    let compiled = heightmap::convert(&map.heightmap, (SIDE, SIDE), Filter::Nearest, &folder);
    let compiled = image::open(compiled.unwrap()).unwrap().into_luma16();
    assert_eq!(
        old_part(&run(&map, &change), [2, 0, 0, 0]),
        compiled.into_raw()
    );
}

#[test]
fn a_map_can_be_made_larger_from_the_pictures_of_the_last_time() {
    let folder = tiles::project();
    let mut map = map(&folder, false);
    let first = run(&map, &change([1, 1, 0, 0], 40.0, 64.0));
    let before = fs::read(&first.files[&Kind::Texture]).unwrap();
    map.texture = first.files[&Kind::Texture].clone();
    map.heightmap = first.files[&Kind::Heightmap].clone();
    map.noclamp = true;
    let second = run(&map, &change([1, 1, 0, 0], 40.0, 64.0));
    assert_eq!((second.width, second.height), (SIDE * 3, SIDE));
    assert_eq!(fs::read(&first.files[&Kind::Texture]).unwrap(), before);
    assert_eq!(
        names(&folder.join(FOLDER)),
        [
            "coilbox-ground-2048x1024.png",
            "coilbox-ground-3072x1024.png",
            "coilbox-height-2048x1024.png",
            "coilbox-height-3072x1024.png",
        ]
    );
}

#[test]
fn a_run_that_is_cancelled_or_fails_leaves_no_file() {
    let folder = tiles::project();
    let map = map(&folder, true);
    let cancel = Cancel::default();
    let stopped = write(&map, &change([2, 0, 0, 0], 0.0, 0.0), &cancel, &|p| {
        if p.index == 2 {
            cancel.0.store(true, std::sync::atomic::Ordering::SeqCst);
        }
    });
    assert_eq!(stopped.unwrap_err(), CANCELLED);
    assert!(names(&folder.join(FOLDER)).is_empty());

    let mut change = change([2, 0, 0, 0], 0.0, 0.0);
    change.others = [(Kind::Metalmap, folder.join("gone.png"))].into();
    let failed = write(&map, &change, &Cancel::default(), &|_| {}).unwrap_err();
    assert!(failed.contains("gone.png"), "{failed}");
    assert!(names(&folder.join(FOLDER)).is_empty());
}

#[test]
fn a_size_that_cannot_be_compiled_is_refused() {
    let add = |west, south| Sides {
        west,
        south,
        ..Default::default()
    };
    let old = (SIDE, SIDE);
    assert_eq!(new_size(old, &add(2, 4)).unwrap(), (2048, 3072));
    assert!(new_size(old, &add(0, 0)).unwrap_err().contains("No ground"));
    // What is added at one side makes up for no cut that takes the whole map.
    assert!(new_size(old, &add(-2, 0)).unwrap_err().contains("left"));
    let past = Sides {
        west: -3,
        east: 5,
        ..Default::default()
    };
    assert!(new_size(old, &past).unwrap_err().contains("left"));
    let along = Sides {
        west: -1,
        east: 1,
        ..Default::default()
    };
    assert_eq!(new_size(old, &along).unwrap(), old);
    assert_eq!(new_size((4096, 1024), &add(-4, 0)).unwrap(), (2048, 1024));
    assert!(new_size(old, &add(-1, 0)).unwrap_err().contains("even"));
    assert!(new_size(old, &add(1, 0)).unwrap_err().contains("even"));
    assert!(new_size(old, &add(62, 62)).unwrap_err().contains("large"));
    assert!(new_size(old, &add(i32::MAX, 0)).is_err());
}

#[test]
fn only_names_that_coilbox_gives_are_its_own() {
    for kind in Kind::ALL {
        assert!(is_own_name(&kind.file_name((8192, 12288), 1)));
        assert!(is_own_name(&kind.file_name((1024, 1024), 12)));
    }
    for name in [
        "ground.png",
        "coilbox-ground.png",
        "coilbox-ground-8192x.png",
        "coilbox-ground-8192x12288.jpg",
        "coilbox-ground-8192x12288.png.bak",
        "coilbox-ground-8192x12288-1.png",
        "coilbox-ground-8192x12288-02.png",
        "coilbox-ground-8192x12288-mine.png",
        "coilbox-features-8192x12288.png",
        "coilbox-tiles-ground.png",
        "my-coilbox-ground-8192x12288.png",
    ] {
        assert!(!is_own_name(name), "{name}");
    }
}

const OWN: &str = "coilbox-ground-2048x1024.png";

/// A project with a file of coilbox's in `.ground/`, and its path.
fn with_ground() -> (PathBuf, PathBuf) {
    let folder = temp_dir("resize-clean");
    fs::create_dir(folder.join(FOLDER)).unwrap();
    let path = folder.join(FOLDER).join(OWN);
    fs::write(&path, "a picture").unwrap();
    (folder, path)
}

/// [`clean`] where the file of [`with_ground`] was written on this computer.
fn clean_own(folder: &Path, named: &[String]) -> Result<Vec<String>, String> {
    let written = folder.join(FOLDER).join(OWN);
    clean(folder, named, &[written.to_string_lossy().into_owned()])
}

#[test]
fn the_pictures_of_a_project_that_was_copied_here_are_kept() {
    let (copy, path) = with_ground();
    let (original, there) = with_ground();
    // Its form names the picture that it was given when it was opened, and not these.
    let named = [copy.join("texture.png").to_string_lossy().into_owned()];
    let written = [there.to_string_lossy().into_owned()];
    assert!(clean(&copy, &named, &written).unwrap().is_empty());
    fs::remove_dir_all(&original).unwrap();
    assert!(clean(&copy, &named, &written).unwrap().is_empty());
    assert!(clean(&copy, &named, &[]).unwrap().is_empty());
    assert!(path.exists());
}

#[test]
fn a_picture_of_coilboxs_that_nothing_names_is_deleted() {
    let (folder, path) = with_ground();
    let other = temp_dir("resize-other").join(FOLDER).join(OWN);
    fs::create_dir(other.parent().unwrap()).unwrap();
    fs::write(&other, "theirs").unwrap();
    // The same name in another project is another file.
    let named = [other.to_string_lossy().into_owned(), String::new()];
    assert_eq!(
        clean_own(&folder, &named).unwrap(),
        [path.to_string_lossy()]
    );
    assert!(!path.exists() && other.exists());
}

#[test]
fn a_picture_that_the_settings_name_is_kept_however_they_write_it() {
    let (folder, path) = with_ground();
    let around = folder.join(FOLDER).join("..").join(FOLDER).join(OWN);
    for named in [
        path.to_string_lossy().into_owned(),
        around.to_string_lossy().into_owned(),
        format!("{FOLDER}/{OWN}"),
        // Nothing is at these, so they may be another way to write it.
        format!("/gone/{OWN}"),
        format!("Z:\\maps\\{}", OWN.to_uppercase()),
    ] {
        assert!(clean_own(&folder, std::slice::from_ref(&named))
            .unwrap()
            .is_empty());
        assert!(path.exists(), "{named}");
    }
}

#[test]
fn a_file_with_another_name_is_kept() {
    let (folder, path) = with_ground();
    let mine = folder.join(FOLDER).join("coilbox-ground-mine.png");
    fs::rename(&path, &mine).unwrap();
    assert!(clean_own(&folder, &[]).unwrap().is_empty());
    assert!(mine.exists());
}

#[test]
fn a_picture_that_only_the_saved_project_names_is_kept() {
    let (folder, path) = with_ground();
    let doc = json!({ "metalSpots": [], "later": { "field": [format!("{FOLDER}/{OWN}")] } });
    fs::write(folder.join(map_doc::FILE_NAME), doc.to_string()).unwrap();
    assert!(clean_own(&folder, &[]).unwrap().is_empty());
    assert!(path.exists());
}

#[test]
fn nothing_is_deleted_where_the_saved_project_cannot_be_read() {
    let (folder, path) = with_ground();
    fs::write(folder.join(map_doc::FILE_NAME), "{ \"metalSpots\": ").unwrap();
    assert!(clean_own(&folder, &[]).is_err());
    fs::remove_file(folder.join(map_doc::FILE_NAME)).unwrap();
    fs::create_dir(folder.join(map_doc::FILE_NAME)).unwrap();
    assert!(clean_own(&folder, &[]).is_err());
    assert!(path.exists());
}

#[test]
fn nothing_is_deleted_while_pictures_are_written() {
    let (folder, path) = with_ground();
    let guard = WRITING.lock().unwrap_or_else(PoisonError::into_inner);
    assert!(clean_own(&folder, &[]).unwrap().is_empty());
    drop(guard);
    assert!(path.exists());
}

#[cfg(unix)]
#[test]
fn a_link_is_neither_deleted_nor_written_through() {
    use crate::project_files::links::Outside;
    let (folder, path) = with_ground();
    let outside = Outside::new();
    outside.link(&folder, &[&format!("{FOLDER}/{OWN}")]);
    assert!(clean_own(&folder, &[]).unwrap().is_empty());
    assert!(project_files::is_link(&path));

    fs::remove_file(&path).unwrap();
    fs::remove_dir(folder.join(FOLDER)).unwrap();
    fs::write(outside.folder.join(OWN), "theirs").unwrap();
    outside.link_folder(&folder, FOLDER);
    assert!(clean_own(&folder, &[]).unwrap().is_empty());
    assert!(outside.folder.join(OWN).exists());

    let map_folder = tiles::project();
    outside.link_folder(&map_folder, FOLDER);
    let to = change([2, 0, 0, 0], 0.0, 0.0);
    let refused = write(&map(&map_folder, true), &to, &Cancel::default(), &|_| {});
    assert!(refused.unwrap_err().contains("is a link"));
}

#[test]
fn what_cannot_be_moved_is_named() {
    let root = temp_dir("resize-left");
    let out = root.join("maps");
    for (rel, text) in [
        ("maps/m.smf", ""),
        ("mapconfig/map_metal_layout.lua", "return {}"),
        ("mapconfig/map_startboxes.lua", placer::MARKER),
        ("mapconfig/featureplacer/set.lua", "return {}"),
        ("LuaGaia/Gadgets/lava.lua", "-- mine"),
        ("LuaGaia/Gadgets/ours.lua", placer::MARKER),
        ("LuaGaia/Gadgets/readme.txt", "mine"),
        (
            "maps/mapinfo.lua",
            "return { resources = { specularTex = 'shine.dds', detailTex = 'grain.dds', \
             splatDistrTex = 'splat_distribution.png' } }",
        ),
    ] {
        let path = root.join(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }
    let found = left(&out, &root).unwrap();
    assert_eq!(
        found.places,
        [metal_layout::LAYOUT_FILE, "mapconfig/featureplacer/set.lua"]
    );
    assert_eq!(found.scripts, ["LuaGaia/Gadgets/lava.lua"]);
    assert!(!found.runs_gaia, "nothing starts it");
    fs::write(root.join("LuaGaia/main.lua"), placer::MARKER).unwrap();
    assert!(left(&out, &root).unwrap().runs_gaia);
    assert_eq!(found.pictures, ["shine.dds (resources.specularTex)"]);
    assert!(found.detail && !found.painted_light);
    // Compile makes that one again only where it made it before.
    let own = "return { resources = { specularTex = 'coilbox_shine.dds' } }";
    fs::write(root.join("maps/mapinfo.lua"), own).unwrap();
    let pictures = || left(&out, &root).unwrap().pictures;
    assert_eq!(pictures(), ["coilbox_shine.dds (resources.specularTex)"]);
    fs::write(root.join(crate::shine::RECORD_FILE), "").unwrap();
    assert!(pictures().is_empty());
    let none = temp_dir("resize-none");
    assert_eq!(left(&none, &none).unwrap(), Left::default());
    // An import is known by its own folder, wherever its map is written.
    fs::create_dir(root.join(ta_marks::FOLDER)).unwrap();
    assert!(left(&none, &root).unwrap().painted_light);
}

#[test]
fn the_maps_own_files_are_found_from_a_picture_in_the_folder() {
    let maps = Path::new("/m/maps");
    let near = crate::nearby_dirs(maps);
    assert_eq!(near, [maps, Path::new("/m")]);
    assert_eq!(crate::nearby_dirs(&maps.join(FOLDER)), near);
}
