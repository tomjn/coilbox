use std::fs;

use serde_json::json;

use super::*;
use crate::splat::{distribution, tiled, Heights, Over};
use crate::tile_ground::tests::{carry, placed, project};

/// The pixels of a side of the test map's distribution.
const MAP: usize = 128;

const ROCK: [u8; 4] = [255, 0, 0, 0];
const SHORE: [u8; 4] = [0, 0, 0, 255];

/// A map whose sample at a column and row is this high.
fn land(height: impl Fn(usize, usize) -> f64) -> Heights {
    let side = MAP + 1;
    Heights {
        w: side,
        h: side,
        elmos: (0..side * side)
            .map(|at| height(at % side, at / side))
            .collect(),
    }
}

/// Land of every kind: a shore, slopes and a hollow.
fn hills() -> Heights {
    land(|x, z| x as f64 * 2.0 - 40.0 + 60.0 * (z as f64 / 9.0).sin())
}

fn blended(folder: &Path, tiles: &[(&str, i32, i32, f64)], blend: u32) -> Placed {
    Placed {
        blend,
        ..placed(folder, tiles)
    }
}

/// The land's own picture and the one with the tiles.
fn both(map: &Heights, tiles: &Placed) -> [RgbaImage; 2] {
    [Over::default(), tiled(tiles)].map(|over| distribution(map, over).unwrap())
}

#[test]
fn a_map_whose_tiles_carry_nothing_is_as_it_was() {
    let folder = project();
    carry(&folder, "sand", (128, 128), |_, _| SHORE);
    let plain = [
        ("hill", 0, 0, 5.0),
        ("flat", 128, 128, 0.0),
        ("flat", 256, 0, 0.0),
    ];
    let hidden = [
        ("sand", 0, 0, 0.0),
        ("hill", 0, 0, 5.0),
        ("sand", 1024, 0, 0.0),
    ];
    for tiles in [&plain[..], &hidden, &[]] {
        let [before, after] = both(&hills(), &blended(&folder, tiles, 64));
        assert_eq!(before, after);
    }
    // One that is not there is still told of.
    let missing = placed(&folder, &[("nowhere", 0, 0, 0.0)]);
    let error = distribution(&hills(), tiled(&missing)).unwrap_err();
    assert!(error.contains("\"nowhere\""), "{error}");
}

#[test]
fn a_tile_that_is_all_shore_is_that_and_the_ground_round_it_does_not_change() {
    let folder = project();
    carry(&folder, "sand", (128, 256), |_, _| SHORE);
    let level = land(|_, _| 100.0);
    for blend in [0, 64] {
        let [before, after] = both(&level, &blended(&folder, &[("sand", 256, 384, 0.0)], blend));
        for (x, z, pixel) in after.enumerate_pixels() {
            let inside = (32..48).contains(&x) && (48..80).contains(&z);
            let want = if inside {
                Rgba(SHORE)
            } else {
                *before.get_pixel(x, z)
            };
            assert_eq!(*pixel, want, "{x}, {z}");
        }
    }
}

#[test]
fn a_tile_lies_each_way_with_its_detail() {
    let folder = project();
    // Each pixel has its own colour, and does not add up to 255.
    let art = |x: u32, z: u32| [x as u8, z as u8, 7, 9];
    carry(&folder, "oblong", (384, 256), art);
    for turn in 0..4 {
        for mirror in [false, true] {
            let mut tiles = placed(&folder, &[("oblong", 128, 256, 0.0)]);
            let way = Way::new(Some(&json!(turn)), Some(&json!(mirror))).unwrap();
            tiles.tiles[0].way = way;
            let [before, after] = both(&hills(), &tiles);
            let (across, down) = way.sides((48usize, 32usize));
            for (x, z, pixel) in after.enumerate_pixels() {
                let (x, z) = (x as usize, z as usize);
                let inside = (16..16 + across).contains(&x) && (32..32 + down).contains(&z);
                let want = if inside {
                    let at = way.on_tile((x - 16, z - 32), (47, 31));
                    Rgba(art(at.0 as u32, at.1 as u32))
                } else {
                    *before.get_pixel(x as u32, z as u32)
                };
                assert_eq!(*pixel, want, "{way:?} {x}, {z}");
            }
        }
    }
}

#[test]
fn the_tile_on_top_shows_and_a_plain_one_shows_the_land() {
    let folder = project();
    carry(&folder, "sand", (256, 256), |_, _| SHORE);
    carry(&folder, "rock", (128, 128), |_, _| ROCK);
    let tiles = [
        ("sand", 0, 0, 0.0),
        ("rock", 0, 0, 0.0),
        ("flat", 128, 128, 0.0),
        // Partly off the map.
        ("sand", 896, -128, 0.0),
    ];
    let [before, after] = both(&hills(), &placed(&folder, &tiles));
    for (x, z, pixel) in after.enumerate_pixels() {
        let want = match (x / 16, z / 16) {
            (0, 0) => Rgba(ROCK),
            (1, 0) | (0, 1) | (7, 0) => Rgba(SHORE),
            _ => *before.get_pixel(x, z),
        };
        assert_eq!(*pixel, want, "{x}, {z}");
    }
}

#[test]
fn a_patch_over_a_tile_changes_nothing() {
    let folder = project();
    carry(&folder, "sand", (256, 256), |_, _| SHORE);
    let mut tiles = placed(&folder, &[("sand", 0, 0, 0.0)]);
    let bare = both(&hills(), &tiles);
    tiles.patches = Some(
        serde_json::from_value(json!({ "folder": folder, "patches": [{
            "name": "Road", "angle": 0, "blend": 0, "picture": "texture.png", "x": 64, "z": 64, "sizeX": 128, "sizeZ": 128,
        }] }))
        .unwrap(),
    );
    assert_eq!(both(&hills(), &tiles), bare);
}

/// The most that a channel of two pixels differs by.
fn apart(a: &Rgba<u8>, b: &Rgba<u8>) -> u8 {
    let parts = a.0.iter().zip(&b.0);
    parts.map(|(&a, &b)| a.abs_diff(b)).max().unwrap()
}

#[test]
fn rock_and_shore_meet_half_way_and_always_add_up() {
    let folder = project();
    carry(&folder, "rock", (256, 256), |_, _| ROCK);
    carry(&folder, "sand", (256, 256), |_, _| SHORE);
    let tiles = [("rock", 256, 256, 0.0), ("sand", 512, 256, 0.0)];
    for (width, most) in [(16, 40), (32, 12), (64, 4)] {
        let [before, after] = both(&hills(), &blended(&folder, &tiles, width));
        for (x, z, pixel) in after.enumerate_pixels() {
            assert_eq!(
                pixel.0.iter().map(|&part| u32::from(part)).sum::<u32>(),
                255
            );
            // Whole pixels from the join, which is at 64.
            let off = if x < 64 { 63 - x } else { x - 64 };
            let on_tiles = (32..96).contains(&x) && (32..64).contains(&z);
            let whole = if !on_tiles {
                *before.get_pixel(x, z)
            } else if x < 64 {
                Rgba(ROCK)
            } else {
                Rgba(SHORE)
            };
            if !on_tiles || off >= width / 8 {
                assert_eq!(*pixel, whole, "{width}: {x}, {z}");
            }
        }
        // The ends of the join are at the author's ground, where nothing is blended.
        let (west, east) = (after.get_pixel(63, 48), after.get_pixel(64, 48));
        assert!(apart(west, east) <= most, "{width}: {west:?} {east:?}");
        assert!(west[0] < 200 && west[3] > 55, "{width}: {west:?}");
        assert_eq!((west[1], west[2]), (0, 0));
    }
}

#[test]
fn a_plain_tile_blends_with_one_that_carries_detail_and_not_with_another_plain_one() {
    let folder = project();
    carry(&folder, "rock", (128, 128), |_, _| ROCK);
    // A cliff just east of the join of the two plain tiles, at 32.
    let map = land(|x, _| if x < 33 { 100.0 } else { 300.0 });
    let tiles = [
        ("rock", 0, 0, 0.0),
        ("flat", 128, 0, 0.0),
        ("flat", 256, 0, 0.0),
    ];
    let [before, after] = both(&map, &blended(&folder, &tiles, 64));
    let (west, east) = (after.get_pixel(15, 8), after.get_pixel(16, 8));
    assert!(apart(west, east) <= 6, "{west:?} {east:?}");
    assert!(east[0] > 100, "{east:?}");
    let differs = apart(before.get_pixel(31, 8), before.get_pixel(32, 8));
    assert!(differs > 200, "{differs}");
    for x in 24..128 {
        assert_eq!(after.get_pixel(x, 8), before.get_pixel(x, 8), "{x}");
    }
}

/// Rock only at its edge, so a join takes more rock from the ground inside than it has.
#[test]
fn a_channel_that_would_be_below_nothing_makes_the_others_no_larger() {
    let folder = project();
    const GROUND: [u8; 4] = [0, 0, 255, 0];
    carry(&folder, "rim", (128, 128), |x, _| {
        if x == 15 {
            ROCK
        } else {
            GROUND
        }
    });
    carry(&folder, "sand", (128, 128), |_, _| SHORE);
    let tiles = [("rim", 0, 0, 0.0), ("sand", 128, 0, 0.0)];
    let [_, after] = both(&hills(), &blended(&folder, &tiles, 64));
    for x in 0..32 {
        let pixel = after.get_pixel(x, 8).0;
        let sum: u32 = pixel.iter().map(|&part| u32::from(part)).sum();
        assert_eq!(sum, 255, "{x}: {pixel:?}");
    }
    let [rock, _, ground, shore] = after.get_pixel(14, 8).0;
    assert!(
        rock == 0 && ground < 200 && shore > 55,
        "{rock} {ground} {shore}"
    );
}

#[test]
fn what_is_left_out_of_a_join_stays_left_out() {
    let folder = project();
    // They add up to 100 and to 200.
    carry(&folder, "weak", (128, 128), |_, _| [100, 0, 0, 0]);
    carry(&folder, "strong", (128, 128), |_, _| [0, 0, 0, 200]);
    carry(&folder, "none", (128, 128), |_, _| [0; 4]);
    carry(&folder, "full", (128, 128), |_, _| [255; 4]);
    let sum = |pixel: &Rgba<u8>| pixel.0.iter().map(|&part| i32::from(part)).sum::<i32>();
    let across = |west, east| {
        let tiles = [(west, 0, 0, 0.0), (east, 128, 0, 0.0)];
        let map = distribution(&hills(), tiled(&blended(&folder, &tiles, 64))).unwrap();
        (0..32)
            .map(|x| sum(map.get_pixel(x, 8)))
            .collect::<Vec<_>>()
    };
    let rises = |sums: &[i32]| sums.is_sorted();
    let sums = across("weak", "strong");
    assert!(rises(&sums), "{sums:?}");
    assert_eq!((sums[0], sums[31]), (100, 200));
    assert!(
        (148..=152).contains(&((sums[15] + sums[16]) / 2)),
        "{sums:?}"
    );
    let sums = across("none", "full");
    assert!(rises(&sums), "{sums:?}");
    assert_eq!((sums[0], sums[31]), (0, 1020));
}

#[test]
fn a_distribution_that_cannot_be_used_is_refused_with_its_tiles_name() {
    let folder = project();
    carry(&folder, "sand", (128, 128), |_, _| SHORE);
    let file = folder.join(".tiles/demo/sand.distribution.png");
    let tiles = placed(&folder, &[("sand", 0, 0, 0.0)]);
    let refused = |why: &str| {
        let error = distribution(&hills(), tiled(&tiles)).unwrap_err();
        assert!(error.contains("\"sand\"") && error.contains(why), "{error}");
    };
    let good = fs::read(&file).unwrap();
    // Its header is good, so only reading it finds this.
    fs::write(&file, &good[..good.len() / 2]).unwrap();
    refused("sand.distribution.png could not be read");
    image::RgbImage::new(16, 16).save(&file).unwrap();
    refused("8-bit RGBA");
    fs::remove_file(&file).unwrap();
    refused("missing");
}
