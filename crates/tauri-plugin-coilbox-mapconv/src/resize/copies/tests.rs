use std::fs;
use std::path::PathBuf;

use image::{Luma, Rgb, RgbImage, Rgba, RgbaImage};

use super::super::tests::{map, names, run, words_of, SAMPLES, SIDE};
use super::super::{height_of, write, Change, Grown, Map, FOLDER};
use super::*;
use crate::heightmap::Words;
use crate::mirror::CANCELLED;
use crate::test_dir::temp_dir;
use crate::tile_ground::tests as tiles;

const SIDES: [Side; 4] = [Side::West, Side::East, Side::North, Side::South];
const WAYS: [Way; 3] = [Way::Mirrored, Way::Turned, Way::Repeated];

/// The sides of the test map in elmos, which are not alike.
const WIDTH: u32 = 1024;
const HEIGHT: u32 = 2048;

fn change(side: Side, way: Way, gap: u32) -> Change {
    Change {
        add: Sides::default(),
        ground: Sides::default(),
        ease: 0.0,
        others: Default::default(),
        copy: Some(Extension { side, way, gap }),
    }
}

fn every() -> impl Iterator<Item = (Side, Way, u32)> {
    let ways = SIDES.iter().flat_map(|&side| WAYS.map(|way| (side, way)));
    ways.flat_map(|(side, way)| [0, 2].map(|gap| (side, way, gap)))
}

/// Where a place of the old map is on the new one, first as the map has it and then as the
/// copy does. `last` is the last place of the old map each way, and `far` how far the start of
/// the copy is from that of the map.
fn places(
    (side, way): (Side, Way),
    (x, y): (u32, u32),
    last: (u32, u32),
    far: u32,
) -> [(u32, u32); 2] {
    let lies = match way {
        Way::Repeated => (x, y),
        Way::Turned => (last.0 - x, last.1 - y),
        Way::Mirrored if matches!(side, Side::West | Side::East) => (last.0 - x, y),
        Way::Mirrored => (x, last.1 - y),
    };
    match side {
        Side::West => [(x + far, y), lies],
        Side::East => [(x, y), (lies.0 + far, lies.1)],
        Side::North => [(x, y + far), lies],
        Side::South => [(x, y), (lies.0, lies.1 + far)],
    }
}

/// The length of the old map the way it is extended.
fn along(side: Side, (width, height): (u32, u32)) -> u32 {
    match side {
        Side::West | Side::East => width,
        Side::North | Side::South => height,
    }
}

fn project() -> (PathBuf, Change, Map) {
    let folder = temp_dir("resize-copies");
    RgbImage::from_fn(WIDTH, HEIGHT, |x, y| {
        Rgb([(x % 251) as u8, (y % 241) as u8, (x / 8 + y / 16) as u8])
    })
    .save(folder.join("texture.png"))
    .unwrap();
    Words::from_fn(129, 257, |x, z| Luma([(x * 300 + z * 100) as u16]))
        .save(folder.join("heightmap.png"))
        .unwrap();
    let grey = |name: &str, width: u32, height: u32| {
        image::GrayImage::from_fn(width, height, |x, y| Luma([(x * 5 + y * 3) as u8]))
            .save(folder.join(name))
            .unwrap();
    };
    grey("metal.png", 64, 128);
    grey("type.png", 64, 128);
    grey("grass.png", 32, 64);
    let mut change = change(Side::East, Way::Mirrored, 0);
    change.others = [
        (Kind::Metalmap, "metal.png"),
        (Kind::Typemap, "type.png"),
        (Kind::Vegmap, "grass.png"),
    ]
    .map(|(kind, name)| (kind, folder.join(name)))
    .into();
    let map = map(&folder, true);
    (folder, change, map)
}

#[test]
fn the_map_and_its_copy_have_every_height_pixel_and_cell_of_the_old_map() {
    let (folder, base, map) = project();
    let old_words = image::open(folder.join("heightmap.png"))
        .unwrap()
        .into_luma16();
    let pictures = [
        (Kind::Texture, "texture.png"),
        (Kind::Metalmap, "metal.png"),
        (Kind::Typemap, "type.png"),
        (Kind::Vegmap, "grass.png"),
    ]
    .map(|(kind, name)| (kind, image::open(folder.join(name)).unwrap().into_rgb8()));
    // They share nothing but the folder, whose lock lets one write at a time.
    for (side, way, gap) in every() {
        let named = format!("{side:?} {way:?} {gap}");
        let mut change = base.clone();
        change.copy = Some(Extension { side, way, gap });
        let grown = run(&map, &change);
        let longer = along(side, (WIDTH, HEIGHT)) * 2 + gap * UNIT;
        let size = match side {
            Side::West | Side::East => (longer, HEIGHT),
            Side::North | Side::South => (WIDTH, longer),
        };
        assert_eq!((grown.width, grown.height), size, "{named}");
        assert_eq!((grown.min_height, grown.max_height), (0.0, 100.0));

        let words = words_of(&grown);
        assert_eq!(words.dimensions(), (size.0 / 8 + 1, size.1 / 8 + 1));
        let far = along(side, (128, 256)) + gap * 64;
        for (x, z, was) in old_words.enumerate_pixels() {
            let [own, copy] = places((side, way), (x, z), (128, 256), far);
            assert_eq!(words.get_pixel(own.0, own.1), was, "{named} {x} {z}");
            // Without a gap, the line they share is the map's own.
            let shared = gap == 0 && {
                let line = along(side, copy);
                line == far && matches!(side, Side::East | Side::South)
                    || line == along(side, (128, 256)) && matches!(side, Side::West | Side::North)
            };
            if !shared {
                assert_eq!(words.get_pixel(copy.0, copy.1), was, "{named} {x} {z}");
            }
        }
        for (kind, was) in &pictures {
            let now = image::open(&grown.files[kind]).unwrap().into_rgb8();
            let last = (was.width() - 1, was.height() - 1);
            let unit = was.width() / (WIDTH / UNIT);
            let far = along(side, was.dimensions()) + gap * unit;
            for (x, y, pixel) in was.enumerate_pixels() {
                for (x, y) in places((side, way), (x, y), last, far) {
                    assert_eq!(now.get_pixel(x, y), pixel, "{named} {kind:?} {x} {y}");
                }
            }
        }
        for path in grown.files.values() {
            fs::remove_file(path).unwrap();
        }
    }
}

#[test]
fn the_gap_goes_from_one_edge_to_the_other_and_never_past_them() {
    let (_, base, map) = project();
    for (side, way) in SIDES.iter().flat_map(|&side| WAYS.map(|way| (side, way))) {
        let named = format!("{side:?} {way:?}");
        let mut change = base.clone();
        change.copy = Some(Extension { side, way, gap: 2 });
        let grown = run(&map, &change);
        let words = words_of(&grown);
        let ground = image::open(&grown.files[&Kind::Texture])
            .unwrap()
            .into_rgb8();
        let upright = matches!(side, Side::North | Side::South);
        let turned = |along: u32, across: u32| {
            if upright {
                (across, along)
            } else {
                (along, across)
            }
        };
        let word = |along, across| {
            let (x, z) = turned(along, across);
            i32::from(words.get_pixel(x, z).0[0])
        };
        let (edge, count) = if upright { (256, 129) } else { (128, 257) };
        for across in 0..count {
            let (low, high) = (word(edge, across), word(edge + 128, across));
            let line: Vec<i32> = (edge..=edge + 128).map(|at| word(at, across)).collect();
            let up = (high - low).signum();
            assert!(line.is_sorted_by_key(|word| word * up), "{named} {across}");
            assert_eq!(
                line[64],
                (f64::from(low + high) / 2.0).round() as i32,
                "{named}"
            );
            // It leaves each edge level.
            assert!(
                (line[1] - low).abs() <= (high - low).abs() / 500 + 1,
                "{named}"
            );
            if way != Way::Repeated {
                let other = if way == Way::Turned {
                    count - 1 - across
                } else {
                    across
                };
                for (n, &here) in line.iter().enumerate() {
                    assert_eq!(
                        here,
                        word(edge + 128 - n as u32, other),
                        "{named} {across} {n}"
                    );
                }
            }
        }
        // The colours are alike from both sides too, and start as those near the edge.
        let (edge, count) = if upright {
            (HEIGHT, WIDTH)
        } else {
            (WIDTH, HEIGHT)
        };
        let pixel = |along, across| {
            let (x, y) = turned(along, across);
            ground.get_pixel(x, y).0
        };
        for across in (0..count).step_by(37) {
            if way != Way::Repeated {
                let other = if way == Way::Turned {
                    count - 1 - across
                } else {
                    across
                };
                for n in (0..1024).step_by(31) {
                    let back = pixel(edge + 1023 - n, other);
                    assert_eq!(pixel(edge + n, across), back, "{named} {across} {n}");
                }
            }
            let near: Vec<u32> = (across.saturating_sub(64)..=(across + 64).min(count - 1))
                .map(|at| pixel(edge - 1, at)[2].into())
                .collect();
            let mean = f64::from(near.iter().sum::<u32>()) / near.len() as f64;
            assert!(
                (f64::from(pixel(edge, across)[2]) - mean).abs() <= 1.0,
                "{named}"
            );
        }
    }
}

#[test]
fn a_gap_between_edges_at_the_top_of_the_range_leaves_the_range_alone() {
    for value in [100.0, 33.3, -0.1, 1e-3] {
        for step in 1..999 {
            assert_eq!(between(value, value, step, 999), value);
        }
    }
    assert_eq!(between(0.0, 10.0, 1, 2), 5.0);
}

#[test]
fn cells_of_the_gap_have_what_most_of_the_nearer_edge_has() {
    let folder = tiles::project();
    image::GrayImage::from_fn(64, 64, |x, y| {
        Luma([match (x, y < 40) {
            (0, true) => 90,
            (63, true) => 7,
            _ => 1,
        }])
    })
    .save(folder.join("metal.png"))
    .unwrap();
    let mut change = change(Side::East, Way::Repeated, 2);
    change.others = [(Kind::Metalmap, folder.join("metal.png"))].into();
    let grown = run(&map(&folder, true), &change);
    let metal = image::open(&grown.files[&Kind::Metalmap])
        .unwrap()
        .into_luma8();
    assert_eq!(metal.width(), 64 * 3);
    for x in 64..128 {
        let edge = if x < 96 { 7 } else { 90 };
        assert_eq!(
            [metal.get_pixel(x, 3).0, metal.get_pixel(x, 60).0],
            [[edge]; 2]
        );
    }
}

#[test]
fn features_are_copied_where_the_ground_is_and_turn_with_it() {
    let text = "a 100 5 200 30\nsign\nout -5 0 3 0\n";
    let copy = |side, way, new| Extension { side, way, gap: 2 }.features(text, (1024, 2048), new);
    let (wide, tall) = ((3072, 2048), (1024, 5120));
    let expected = [
        (Side::East, Way::Mirrored, wide, "a 2972 5 200 330\n"),
        (Side::East, Way::Turned, wide, "a 2972 5 1848 210\n"),
        (Side::East, Way::Repeated, wide, "a 2148 5 200 30\n"),
        (Side::West, Way::Mirrored, wide, "a 924 5 200 330\n"),
        (Side::West, Way::Turned, wide, "a 924 5 1848 210\n"),
        (Side::West, Way::Repeated, wide, "a 100 5 200 30\n"),
        (Side::North, Way::Mirrored, tall, "a 100 5 1848 150\n"),
        (Side::North, Way::Turned, tall, "a 924 5 1848 210\n"),
        (Side::North, Way::Repeated, tall, "a 100 5 200 30\n"),
        (Side::South, Way::Mirrored, tall, "a 100 5 4920 150\n"),
        (Side::South, Way::Turned, tall, "a 924 5 4920 210\n"),
        (Side::South, Way::Repeated, tall, "a 100 5 3272 30\n"),
    ];
    for (side, way, new, line) in expected {
        assert_eq!(copy(side, way, new), line, "{side:?} {way:?}");
    }

    // At the join there is one of each, but not of two with other names.
    let text = "tree 1024 0 50 0\ntree 1023 0 90 0\nrock 0 0 50 0\n";
    let join = |way| {
        Extension {
            side: Side::East,
            way,
            gap: 0,
        }
        .features(text, (1024, 2048), (2048, 2048))
    };
    assert_eq!(join(Way::Mirrored), "tree 1025 0 90 0\nrock 2048 0 50 0\n");
    assert!(join(Way::Repeated).contains("rock 1024 0 50 0\n"));

    let folder = tiles::project();
    fs::write(folder.join("trees.txt"), "tree 100 0 20 90\nsign\n").unwrap();
    let mut change = change(Side::West, Way::Mirrored, 0);
    change.others = [(Kind::Features, folder.join("trees.txt"))].into();
    let grown = run(&map(&folder, true), &change);
    let trees = fs::read_to_string(&grown.files[&Kind::Features]).unwrap();
    assert_eq!(trees, "tree 1124 0 20 90\nsign\ntree 924 0 20 270\n");
}

#[test]
fn directions_in_a_normals_picture_go_round_with_the_copy() {
    let folder = tiles::project();
    let normals = folder.join("normals.png");
    RgbaImage::from_pixel(64, 64, Rgba([200, 90, 250, 77]))
        .save(&normals)
        .unwrap();
    let specular = folder.join("specular.png");
    RgbaImage::from_pixel(64, 64, Rgba([200, 90, 250, 77]))
        .save(&specular)
        .unwrap();
    let expected = [
        (Side::East, Way::Mirrored, [55, 90, 250, 77]),
        (Side::South, Way::Mirrored, [200, 165, 250, 77]),
        (Side::West, Way::Turned, [55, 165, 250, 77]),
        (Side::North, Way::Repeated, [200, 90, 250, 77]),
    ];
    for (side, way, lies) in expected {
        let mut change = change(side, way, 2);
        change.others = [
            (Kind::DetailNormals, normals.clone()),
            (Kind::Specular, specular.clone()),
        ]
        .into();
        let grown = run(&map(&folder, true), &change);
        let read = |kind: Kind| image::open(&grown.files[&kind]).unwrap().into_rgba8();
        let now = read(Kind::DetailNormals);
        let [own, copy] = places((side, way), (5, 6), (63, 63), 128);
        assert_eq!(now.get_pixel(own.0, own.1).0, [200, 90, 250, 77]);
        assert_eq!(now.get_pixel(copy.0, copy.1).0, lies, "{side:?} {way:?}");
        // Halfway, a direction that turns round is level.
        let middle = now.get_pixel(now.width() / 2, now.height() / 2).0;
        for n in 0..4 {
            let mean = (f64::from(lies[n]) + f64::from([200u8, 90, 250, 77][n])) / 2.0;
            assert!(
                (f64::from(middle[n]) - mean).abs() <= 2.0,
                "{side:?} {way:?} {n}"
            );
        }
        assert!(read(Kind::Specular)
            .pixels()
            .all(|pixel| pixel.0 == [200, 90, 250, 77]));
    }
}

#[test]
fn a_map_with_tiles_gets_its_own_ground_twice_and_a_gap_between_the_tiles() {
    let folder = tiles::project();
    let mut map = map(&folder, true);
    let old = map.words((SIDE, SIDE)).unwrap();
    // `flat` stands at 20 over its base, and its picture has 202 for red.
    let placed: Vec<_> = (0..8).map(|n| ("flat", 896, n * 128, 60.0)).collect();
    map.tiles = Some(tiles::placed(&folder, &placed));
    let grown = run(&map, &change(Side::East, Way::Mirrored, 2));
    let words = words_of(&grown);
    for (n, &was) in old.iter().enumerate() {
        let (x, z) = (n as u32 % SAMPLES, n as u32 / SAMPLES);
        assert_eq!(words.get_pixel(x, z).0[0], was, "{x} {z}");
        assert_eq!(
            words.get_pixel(words.width() - 1 - x, z).0[0],
            was,
            "{x} {z}"
        );
    }
    let ground = image::open(&grown.files[&Kind::Texture])
        .unwrap()
        .into_rgb8();
    let own = image::open(folder.join("texture.png")).unwrap().into_rgb8();
    let part = image::imageops::crop_imm(&ground, 0, 0, SIDE, SIDE).to_image();
    assert!(part == own);
    for (x, z) in [(SAMPLES, 40), (SAMPLES + 60, 100), (SAMPLES + 126, 3)] {
        let height = height_of(words.get_pixel(x, z).0[0], (0.0, 100.0));
        assert!((height - 80.0).abs() < 0.01, "{height}");
    }
    assert_eq!(ground.get_pixel(SIDE + 500, 300).0[0], 202);

    // On a grey picture, the gap still has the colours of the tiles.
    let grey = image::GrayImage::from_pixel(SIDE, SIDE, Luma([128]));
    grey.save(folder.join("grey.png")).unwrap();
    map.texture = folder.join("grey.png");
    let coloured = run(&map, &change(Side::East, Way::Mirrored, 2));
    let coloured = image::open(&coloured.files[&Kind::Texture])
        .unwrap()
        .into_rgb8();
    assert_eq!(
        coloured.get_pixel(SIDE + 500, 300),
        ground.get_pixel(SIDE + 500, 300)
    );
    assert_eq!(coloured.get_pixel(5, 5).0, [128; 3]);
}

#[test]
fn a_gap_beside_a_hole_is_solid_and_has_the_colour_of_the_ground() {
    let folder = tiles::project();
    RgbaImage::from_fn(SIDE, SIDE, |_, y| {
        if y < 300 {
            Rgba([255, 0, 255, 0])
        } else {
            Rgba([10, 20, 30, 255])
        }
    })
    .save(folder.join("texture.png"))
    .unwrap();
    let grown = run(&map(&folder, true), &change(Side::East, Way::Repeated, 2));
    let ground = image::open(&grown.files[&Kind::Texture])
        .unwrap()
        .into_rgba8();
    assert_eq!(ground.get_pixel(SIDE + 9, 290).0, [10, 20, 30, 255]);
    assert_eq!(ground.get_pixel(SIDE + 9, 9).0[3], 255);
    assert_eq!(ground.get_pixel(9, 9).0, [255, 0, 255, 0]);
}

fn refused(map: &Map, change: &Change) -> String {
    write(map, change, &Cancel::default(), &|_| {}).unwrap_err()
}

#[test]
fn a_copy_that_cannot_be_written_leaves_no_file() {
    let folder = tiles::project();
    let map = map(&folder, true);
    let copy = |gap| change(Side::East, Way::Mirrored, gap);
    assert!(refused(&map, &copy(1)).contains("even"));
    assert!(refused(&map, &copy(4000)).contains("large"));
    assert!(refused(&map, &copy(u32::MAX)).contains("large"));

    let cancel = Cancel::default();
    let stopped = write(&map, &copy(2), &cancel, &|p| {
        if p.index == 2 {
            cancel.0.store(true, std::sync::atomic::Ordering::SeqCst);
        }
    });
    assert_eq!(stopped.unwrap_err(), CANCELLED);
    let mut change = copy(0);
    change.others = [(Kind::Metalmap, folder.join("gone.png"))].into();
    assert!(refused(&map, &change).contains("gone.png"));
    assert!(names(&folder.join(FOLDER)).is_empty());
}

#[test]
fn a_copy_leaves_the_authors_own_files_alone() {
    let (folder, change, map) = project();
    let read = || {
        [
            "texture.png",
            "heightmap.png",
            "metal.png",
            "type.png",
            "grass.png",
        ]
        .map(|name| fs::read(folder.join(name)).unwrap())
    };
    let before = read();
    let grown: Grown = run(&map, &change);
    assert_eq!(read(), before);
    assert_eq!(grown.files.len(), 5);
}
