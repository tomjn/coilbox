use std::path::Path;

use image::{Luma, Rgb, RgbImage, Rgba, RgbaImage};
use serde_json::{json, Value};

use super::edges::{Edges, REACH};
use super::heights::{HEIGHT_FILE, RIDGE};
use super::laid::{PaintColour, PaintShape, ZoneKind, ZoneShape};
use super::light::LightColour;
use super::picture::{Picture, HEXAGON};
use super::textures::{
    gloss, glow, relief, relief_from, shown, write_glow, GLOW_FILE, GLOW_RECORD,
};
use super::*;
use crate::ground_pass::{Keys, Layer, GROUND_FILE};
use crate::ground_picture::Ground;
use crate::heightmap::Words;
use crate::mip_levels::tests::nothing;
use crate::sidecar::CompileOpts;
use crate::splat::tests::load_like_the_engine;
use crate::test_dir::temp_dir;
use crate::tile_ground::height_of;
use crate::{prepare, Cancel, Made};

mod ground;
mod small;

/// The squares along a side of the test maps, which are 1024 elmos.
const SQUARES: usize = 16;
const SIDE: u32 = 1024;
const SAMPLES: usize = 129;

/// How high the floors of the test maps are.
const HEIGHT: f64 = 60.0;

struct Random(u32);

impl Random {
    fn up_to(&mut self, count: u32) -> u32 {
        self.0 = self.0.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (self.0 >> 16) % count
    }
}

fn empty() -> Rooms {
    let quarters = SQUARES * SQUARES * 4;
    Rooms {
        folder: String::new(),
        across: SQUARES,
        down: SQUARES,
        state: vec![LAND; quarters],
        floors: vec![0; quarters],
        height: HEIGHT,
        drop: 20.0,
        style: Style::Military,
        below: Below::Haze,
        lowest: None,
        weather: false,
        spots: Vec::new(),
        lights: Vec::new(),
        zones: Vec::new(),
        paint: Vec::new(),
        raised: Vec::new(),
        seed: 1,
        walls: None,
    }
}

/// An ordinary lamp of the usual height.
fn lamp(from: Place, reach: f64) -> Light {
    Light {
        from,
        to: None,
        height: 34.0,
        reach,
        strength: 0.5,
        colour: LightColour::Ordinary,
    }
}

/// Lays `state` in every quarter whose inside is `within`, by the place of that in squares.
fn lay(rooms: &mut Rooms, state: u8, within: impl Fn(f64, f64) -> bool) {
    let inside = [(0.5, 0.2), (0.8, 0.5), (0.5, 0.8), (0.2, 0.5)];
    for (n, own) in rooms.state.iter_mut().enumerate() {
        let (square, (x, z)) = (n / 4, inside[n % 4]);
        let (column, row) = (square % rooms.across, square / rooms.across);
        if within(column as f64 + x, row as f64 + z) {
            *own = state;
        }
    }
}

/// Boxes of all kinds over each other, straight and slanted.
fn random(seed: u32) -> Rooms {
    let mut random = Random(seed);
    let mut rooms = empty();
    for _ in 0..9 {
        let state = [LAND, FLOOR, FLOOR, SOLID, SOLID, DROP][random.up_to(6) as usize];
        let [x, z] = [(); 2].map(|()| f64::from(random.up_to(17)));
        let [w, h] = [(); 2].map(|()| f64::from(1 + random.up_to(5)));
        if random.up_to(2) == 0 {
            lay(&mut rooms, state, |a, b| {
                (a - x).abs() < w && (b - z).abs() < h
            });
        } else {
            lay(&mut rooms, state, |a, b| {
                (a - x + b - z).abs() < w && (a - x - b + z).abs() < h
            });
        }
    }
    rooms
}

/// A floor on both sides of solid that is `thick` squares, or half diagonals on a slant.
fn wall(slant: i32, thick: f64) -> Rooms {
    let mut rooms = empty();
    lay(&mut rooms, FLOOR, |_, _| true);
    lay(&mut rooms, SOLID, |x, z| {
        let across = match slant {
            0 => x - 8.0,
            1 => x + z - 16.0,
            _ => x - z,
        };
        across > 0.0 && across < thick
    });
    rooms
}

/// The heights over the floor of rooms on ground that is level at 100.
fn over_floor(rooms: &Rooms) -> Vec<f64> {
    let words = vec![0; SAMPLES * SAMPLES];
    let (words, range) = rooms
        .raise(&words, SAMPLES, (100.0, 400.0), &Cancel::default())
        .unwrap();
    words
        .iter()
        .map(|&word| height_of(word, range) - HEIGHT)
        .collect()
}

#[test]
fn a_floor_has_one_height_to_the_last_step() {
    let mut floors = 0;
    for seed in 0..300 {
        let rooms = random(seed);
        let words: Vec<u16> = (0..SAMPLES * SAMPLES).map(|n| (n * 37) as u16).collect();
        let (words, range) = rooms
            .raise(&words, SAMPLES, (-31.0, 407.3), &Cancel::default())
            .unwrap();
        let mut found = Vec::new();
        for (n, &word) in words.iter().enumerate() {
            let place = ((n % SAMPLES * 8) as f64, (n / SAMPLES * 8) as f64);
            // Every sample in a floor or on its line.
            let round = [(1.0, 2.0), (2.0, 1.0)].into_iter().flat_map(|(a, b)| {
                [(a, b), (-a, b), (a, -b), (-a, -b)].map(|(a, b)| (place.0 + a, place.1 + b))
            });
            if round.into_iter().any(|at| rooms.state_at(at) == FLOOR) {
                found.push(word);
            }
        }
        floors += found.len();
        assert!(found.iter().all(|&word| word == found[0]), "seed {seed}");
        if let Some(&word) = found.first() {
            let step = (range.1 - range.0) / 65535.0;
            assert!((height_of(word, range) - HEIGHT).abs() <= step);
        }
    }
    assert!(floors > 300_000, "{floors}");
}

#[test]
fn the_thinnest_walls_have_a_top_that_holds() {
    let rounded = |heights: &[f64], from: usize, step: usize, count: usize| -> Vec<f64> {
        (0..count)
            .map(|n| heights[from + n * step].round())
            .collect()
    };
    let straight = over_floor(&wall(0, 1.0));
    let want = [0.0, 15.0, 48.0, 48.0, 48.0, 48.0, 48.0, 15.0, 0.0];
    assert_eq!(rounded(&straight, 40 * SAMPLES + 64, 1, 9), want);
    // Along a row, two samples are on the same line as one step across the wall and one along it.
    let want = [0.0, 1.0, 48.0, 48.0, 48.0, 48.0, 48.0, 1.0, 0.0];
    let right = over_floor(&wall(1, 1.0));
    assert_eq!(rounded(&right, 64 * SAMPLES + 64, 1, 9), want);
    let left = over_floor(&wall(-1, 1.0));
    assert_eq!(rounded(&left, 64 * SAMPLES + 64, 1, 9), want);
}

/// The height of the ground at a place, as the engine has it: each square of 8 elmos is two
/// triangles, cut from its north east corner to its south west one.
fn ground_at(heights: &[f64], (x, z): Place) -> f64 {
    let last = SAMPLES - 2;
    let (column, row) = (
        ((x / 8.0) as usize).min(last),
        ((z / 8.0) as usize).min(last),
    );
    let (u, v) = (x / 8.0 - column as f64, z / 8.0 - row as f64);
    let at = |east, south| heights[(row + south) * SAMPLES + column + east];
    if u + v <= 1.0 {
        at(0, 0) + (at(1, 0) - at(0, 0)) * u + (at(0, 1) - at(0, 0)) * v
    } else {
        at(1, 1) + (at(0, 1) - at(1, 1)) * (1.0 - u) + (at(1, 0) - at(1, 1)) * (1.0 - v)
    }
}

#[test]
fn no_level_line_gets_through_a_wall() {
    // The middle of the wall, and the way across it.
    let slant = std::f64::consts::FRAC_1_SQRT_2;
    let walls = [
        (0, (544.0, 512.0), (1.0, 0.0)),
        (1, (528.0, 528.0), (slant, slant)),
        (-1, (528.0, 496.0), (slant, -slant)),
    ];
    for (kind, middle, across) in walls {
        let heights = over_floor(&wall(kind, 1.0));
        let along = (-across.1, across.0);
        for up in [20.0, 36.0] {
            let mut lowest = f64::INFINITY;
            for shift in -40..=40 {
                for angle in (-60..=60).step_by(5) {
                    let (sin, cos) = f64::from(angle).to_radians().sin_cos();
                    let way = (
                        across.0 * cos + along.0 * sin,
                        across.1 * cos + along.1 * sin,
                    );
                    let start = f64::from(shift) * 1.3;
                    let start = (middle.0 + along.0 * start, middle.1 + along.1 * start);
                    let line = (-400..=400).map(|n| {
                        let far = f64::from(n) * 0.25;
                        ground_at(&heights, (start.0 + way.0 * far, start.1 + way.1 * far))
                    });
                    lowest = lowest.min(line.fold(0.0, f64::max));
                }
            }
            assert!(lowest > up, "wall {kind} has {lowest} on a line at {up}");
        }
    }
}

#[test]
fn a_drop_falls_to_the_bottom_and_land_is_eased_to_a_floor() {
    let mut rooms = empty();
    lay(&mut rooms, FLOOR, |x, _| x > 4.0 && x < 8.0);
    lay(&mut rooms, DROP, |x, _| x > 8.0 && x < 12.0);
    let words = vec![65535 / 4; SAMPLES * SAMPLES];
    let raise = |rooms: &Rooms, range| {
        let all = rooms.raise(&words, SAMPLES, range, &Cancel::default());
        let (words, range) = all.unwrap();
        let row: Vec<f64> = words[..SAMPLES]
            .iter()
            .map(|&word| height_of(word, range))
            .collect();
        (row, range)
    };
    let near = |found: f64, want: f64| assert!((found - want).abs() < 0.02, "{found} {want}");
    // Land is at 100, and its lowest is over the floor. The drop is 48 deep all the same.
    let (row, range) = raise(&rooms, (0.0, 400.0));
    assert_eq!(range, (0.0, 400.0));
    near(row[80], HEIGHT - 48.0);
    near(row[24], 100.0);
    near(row[28], 80.0);
    near(row[32], HEIGHT);

    // A floor over the drop falls to 20, and the cliff behind that starts at the land.
    rooms.height = 400.0;
    let low = (-20.0, 60.0);
    let (row, range) = raise(&rooms, low);
    assert_eq!(range, (-20.0, 400.0));
    near(row[64], 400.0);
    near(row[72], 20.0);
    near(row[96], 0.0);
    near(row[88], 20.0);
    near(row[110], 0.0);

    // One that is close to the water has a drop that goes under it.
    rooms.height = 56.0;
    near(raise(&rooms, low).0[72], 8.0);
    rooms.height = 40.0;
    let (row, range) = raise(&rooms, (0.0, 90.0));
    assert_eq!(range, (-8.0, 90.0));
    near(row[72], -8.0);
}

#[test]
fn raised_ground_stands_as_high_as_solid() {
    let mut rooms = empty();
    lay(&mut rooms, FLOOR, |_, _| true);
    rooms.raised = vec![[
        (512.0, 512.0),
        (576.0, 512.0),
        (576.0, 544.0),
        (512.0, 544.0),
    ]];
    let heights = over_floor(&rooms);
    assert!((heights[66 * SAMPLES + 66] - RIDGE).abs() < 0.01);
    assert!(heights[69 * SAMPLES + 66].abs() < 0.01);
    assert!(heights[66 * SAMPLES + 73].abs() < 0.01);
}

/// A mission moves the ground of a door with Lua, which has to find the same samples. The list is
/// also read by `lua/indoor-walls/tests/doors_test.lua`.
#[test]
fn the_ground_of_a_door_is_the_samples_that_its_gadget_moves() {
    #[derive(Deserialize)]
    struct Case {
        door: u32,
        turn: u32,
        leaf: [Place; 4],
        /// The z of each row, and the x of its first and last sample.
        rows: Vec<[usize; 3]>,
    }
    const CASES: &str = include_str!("../../../../shared/door-ground.json");
    let cases: Vec<Case> = serde_json::from_str(CASES).unwrap();
    assert_eq!(cases.len(), 12);
    for case in cases {
        let mut rooms = empty();
        lay(&mut rooms, FLOOR, |_, _| true);
        rooms.raised = vec![case.leaf];
        let mut wanted = vec![0.0; SAMPLES * SAMPLES];
        for [z, from, to] in case.rows {
            let row = z / 8 * SAMPLES;
            wanted[row + from / 8..=row + to / 8].fill(RIDGE);
        }
        let heights = over_floor(&rooms);
        for (n, (found, want)) in heights.iter().zip(&wanted).enumerate() {
            let (x, z) = (n % SAMPLES * 8, n / SAMPLES * 8);
            assert!(
                (found - want).abs() < 0.01,
                "door of {} at {}: {found} at {x}, {z}",
                case.door,
                case.turn
            );
        }
    }
}

#[test]
fn ground_is_the_rooms_up_to_their_lines() {
    let mut rooms = empty();
    // Its side goes from the north west to the south east through a square of the grid.
    lay(&mut rooms, FLOOR, |x, z| {
        x > 4.0 && x < 8.0 && z > 4.0 && z < 8.0 && x > z
    });
    let made = |rooms: &Rooms, x: usize, z: usize| rooms.makes_ground(x, z);
    assert!(made(&rooms, 31, 16) && !made(&rooms, 32, 16) && !made(&rooms, 31, 15));
    // The diagonal goes through this one, and the next to the south west has nothing.
    assert!(made(&rooms, 20, 20) && !made(&rooms, 20, 21));

    let mut rooms = empty();
    rooms.raised = vec![[
        (512.0, 512.0),
        (576.0, 512.0),
        (576.0, 544.0),
        (512.0, 544.0),
    ]];
    assert!(made(&rooms, 33, 33) && !made(&rooms, 40, 40));
}

#[test]
fn raised_ground_with_no_area_raises_nothing() {
    let mut rooms = empty();
    lay(&mut rooms, FLOOR, |_, _| true);
    let (a, b) = ((512.0, 512.0), (576.0, 512.0));
    rooms.raised = vec![[a; 4], [a, b, a, b]];
    assert!(over_floor(&rooms).iter().all(|height| height.abs() < 0.01));
}

#[test]
fn a_place_on_a_diagonal_is_in_the_quarter_that_the_page_says() {
    let quarters = [(16.0, 16.0), (48.0, 48.0), (16.0, 48.0), (48.0, 16.0)];
    let quarters = quarters.map(|place| empty().quarter_at(place).unwrap());
    // As `roomGround.test.ts` has them for `quarterAt`.
    assert_eq!(quarters, [3, 2, 3, 1]);
}

/// The distance to every edge, one after the other, with what is behind the nearest.
fn slowly(rooms: &Rooms, state: u8, place: Place) -> (f64, Vec<u8>) {
    let mut best = REACH;
    let mut beyond = Vec::new();
    // Quarters that touch along a side have an edge between them where they differ.
    let side = SQUARE as f64;
    let mut add = |a: u8, b: u8, from: Place, to: Place| {
        let is_edge = a != b && (a.max(b) != END || a.min(b) == FLOOR);
        if !is_edge || (a != state && b != state) {
            return;
        }
        let (dx, dz) = (to.0 - from.0, to.1 - from.1);
        let t = ((place.0 - from.0) * dx + (place.1 - from.1) * dz) / (dx * dx + dz * dz);
        let t = t.clamp(0.0, 1.0);
        let far = (place.0 - from.0 - dx * t).hypot(place.1 - from.1 - dz * t);
        if far < best - 1e-9 {
            best = far;
            beyond.clear();
        }
        if far < best + 1e-9 {
            beyond.push(if a == state { b } else { a });
        }
    };
    for row in 0..rooms.down {
        for column in 0..rooms.across {
            let (x, z) = (column as f64 * side, row as f64 * side);
            let middle = (x + side / 2.0, z + side / 2.0);
            let corners = [(x, z), (x + side, z), (x + side, z + side), (x, z + side)];
            for n in 0..4 {
                let own = rooms.state[(row * rooms.across + column) * 4 + n];
                let next = rooms.state[(row * rooms.across + column) * 4 + (n + 1) % 4];
                add(own, next, middle, corners[(n + 1) % 4]);
                let (from, to) = (corners[n], corners[(n + 1) % 4]);
                let out = [(0.0, -1.0), (1.0, 0.0), (0.0, 1.0), (-1.0, 0.0)][n];
                let over = ((from.0 + to.0) / 2.0 + out.0, (from.1 + to.1) / 2.0 + out.1);
                add(own, rooms.state_at(over), from, to);
            }
        }
    }
    (best, beyond)
}

#[test]
fn an_edge_is_as_far_as_it_is_by_the_slow_way() {
    for seed in 0..12 {
        let rooms = random(seed);
        let edges = Edges::new(&rooms);
        let mut random = Random(seed + 7);
        for _ in 0..400 {
            let [x, z] = [(); 2].map(|()| f64::from(random.up_to(SIDE)) + 0.5);
            let state = rooms.state_at((x, z));
            let near = edges.near(x as usize / SQUARE, z as usize / SQUARE);
            let (far, beyond) = near.nearest(state, (x, z));
            let (want, behind) = slowly(&rooms, state, (x, z));
            assert!((far - want).abs() < 1e-9, "{seed}: {x} {z} {far} {want}");
            assert!(far == REACH || behind.contains(&beyond), "{seed}: {x} {z}");
        }
    }
}

/// Each quarter of `rooms` where `to` moves a place to, on a map of [`SQUARES`] by itself.
fn moved(rooms: &Rooms, to: impl Fn(Place) -> Place) -> Rooms {
    let mut out = rooms.clone();
    let inside = [(32.0, 8.0), (56.0, 32.0), (32.0, 56.0), (8.0, 32.0)];
    for (n, &state) in rooms.state.iter().enumerate() {
        let (column, row) = (n / 4 % SQUARES, n / 4 / SQUARES);
        let (x, z) = inside[n % 4];
        let place = to(((column * 64) as f64 + x, (row * 64) as f64 + z));
        out.state[rooms.quarter_at(place).unwrap()] = state;
    }
    out
}

#[test]
fn edges_are_alike_where_the_map_is_turned_or_mirrored() {
    let side = f64::from(SIDE);
    let ways: [fn(Place, f64) -> Place; 2] =
        [|(x, z), side| (side - z, x), |(x, z), side| (side - x, z)];
    for seed in 0..20 {
        let rooms = random(seed);
        let edges = Edges::new(&rooms);
        for way in ways {
            let other = moved(&rooms, |place| way(place, side));
            let others = Edges::new(&other);
            let mut random = Random(seed);
            for _ in 0..2000 {
                let place = (
                    f64::from(random.up_to(SIDE)) + 0.5,
                    f64::from(random.up_to(SIDE)) + 0.5,
                );
                if place.0 % 64.0 == place.1 % 64.0 || (place.0 + place.1) % 64.0 == 0.0 {
                    continue;
                }
                let there = way(place, side);
                let at = |edges: &Edges, rooms: &Rooms, (x, z): Place| {
                    let near = edges.near(x as usize / SQUARE, z as usize / SQUARE);
                    near.nearest(rooms.state_at((x, z)), (x, z))
                };
                assert_eq!(at(&edges, &rooms, place), at(&others, &other, there));
            }
        }
    }
}

fn drawn(rooms: &Rooms) -> RgbImage {
    let own = RgbImage::from_fn(SIDE, SIDE, |x, y| Rgb([x as u8, y as u8, 7]));
    let mut ground = Ground::new(own.into());
    Floors { rooms }
        .draw(&mut ground, &Cancel::default())
        .unwrap();
    RgbImage::from_raw(SIDE, SIDE, ground.pixels.into_vec()).unwrap()
}

#[test]
fn a_slanted_trim_has_straight_sides() {
    let picture = drawn(&wall(1, 2.0));
    // The wall starts on the line where x and z add up to 1024.
    let trim = Style::Military.palette().trim.0;
    let middle = |x: u32| {
        // The ground is lit less near a wall, so the trim is known by its blue against its red.
        let mut found = Vec::new();
        // Off the trim at the end of the map, and not up to the wall itself.
        for z in 40..SIDE - x - 6 {
            let [red, _, blue] = picture.get_pixel(x, z).0.map(f64::from);
            if red > 0.0 && blue / red > (1.0 + trim[2] / trim[0]) / 2.0 - 0.02 {
                found.push(z + x);
            }
        }
        (found[0], *found.last().unwrap())
    };
    let ends: Vec<(u32, u32)> = (300..700).map(middle).collect();
    let (first, last) = ends[0];
    assert!(last - first > 12 && last - first < 17, "{first} {last}");
    for (from, to) in ends {
        assert!(from.abs_diff(first) <= 1 && to.abs_diff(last) <= 1);
    }
}

#[test]
fn a_slab_has_one_colour_and_land_is_left_alone() {
    let mut rooms = wall(0, 1.0);
    lay(&mut rooms, LAND, |_, z| z > 12.0);
    let picture = drawn(&rooms);
    let own = |x: u32, y: u32| [x as u8, y as u8, 7];
    for y in 768..SIDE {
        assert_eq!(picture.get_pixel(300, y).0, own(300, y));
    }
    let mut colours = std::collections::HashMap::new();
    for y in 60..600 {
        for x in 60..450 {
            *colours.entry(picture.get_pixel(x, y).0).or_insert(0) += 1;
        }
    }
    let mut counts: Vec<u32> = colours.into_values().collect();
    counts.sort_unstable_by(|a, b| b.cmp(a));
    // The rest is seams, and the plates beside one are alike.
    let slabs: u32 = counts.iter().take(4).sum();
    assert!(slabs > 540 * 390 * 9 / 10, "{slabs}");
}

#[test]
fn a_spot_and_a_painted_floor_have_hexagons() {
    let mut rooms = empty();
    lay(&mut rooms, FLOOR, |_, _| true);
    let bare = drawn(&rooms);
    let differs =
        |picture: &RgbImage, x: u32, y: u32| picture.get_pixel(x, y) != bare.get_pixel(x, y);
    rooms.spots = vec![Spot {
        x: 512.0,
        z: 512.0,
        kind: SpotKind::Normal,
    }];
    let spot = drawn(&rooms);
    for (x, y, wanted) in [(512, 512, true), (590, 512, true), (512, 710, false)] {
        assert_eq!(differs(&spot, x, y), wanted, "{x} {y}");
    }
    rooms.spots.clear();
    rooms.floors[(2 * SQUARES + 2) * 4..][..4].fill(HEXAGONS);
    let field = drawn(&rooms);
    assert!(differs(&field, 160, 160) && !differs(&field, 512, 512));
    // They are darker in a dark floor.
    rooms.floors[(2 * SQUARES + 2) * 4..][..4].fill(DARK + HEXAGONS);
    let dark = drawn(&rooms);
    assert!(dark.get_pixel(160, 160)[0] < field.get_pixel(160, 160)[0]);
}

fn project(tag: &str) -> std::path::PathBuf {
    let folder = temp_dir(tag);
    RgbImage::from_fn(SIDE, SIDE, |x, y| {
        Rgb([(x / 4) as u8, (y / 4) as u8, (x ^ y) as u8])
    })
    .save(folder.join("texture.png"))
    .unwrap();
    Words::from_fn(129, 129, |x, z| Luma([(x * 300 + z * 200) as u16]))
        .save(folder.join("heightmap.png"))
        .unwrap();
    folder
}

fn opts(over: Value) -> CompileOpts {
    let mut opts = json!({
        "maintexture": "texture.png", "outSuffix": "m", "heightmap": "heightmap.png",
        "minh": 0, "maxh": 100, "noclamp": true,
    });
    for (key, value) in over.as_object().unwrap() {
        opts[key] = value.clone();
    }
    serde_json::from_value(opts).unwrap()
}

fn run(folder: &Path, opts: CompileOpts, rooms: Option<Rooms>) -> Result<CompileOpts, String> {
    let rooms = rooms.map(|rooms| Rooms {
        folder: folder.to_string_lossy().into_owned(),
        ..rooms
    });
    let made = Made { rooms, ..nothing() };
    prepare(opts, made, folder, &Cancel::default())
}

fn boxed() -> Rooms {
    let mut rooms = empty();
    lay(&mut rooms, SOLID, |x, z| {
        x > 2.0 && x < 9.0 && z > 2.0 && z < 6.0
    });
    lay(&mut rooms, FLOOR, |x, z| {
        x > 3.0 && x < 8.0 && z > 3.0 && z < 5.0
    });
    rooms
}

#[test]
fn without_rooms_nothing_changes() {
    let folder = project("no-rooms");
    let bare = format!("{:?}", run(&folder, opts(json!({})), None).unwrap());
    let empty = run(&folder, opts(json!({})), Some(empty())).unwrap();
    assert_eq!(format!("{empty:?}"), bare);
    assert!(!folder.join(HEIGHT_FILE).exists() && !folder.join(GROUND_FILE).exists());
    let with = run(&folder, opts(json!({})), Some(boxed())).unwrap();
    assert_eq!(
        Path::new(with.heightmap.as_ref().unwrap()),
        folder.join(HEIGHT_FILE)
    );
    assert_eq!(Path::new(&with.maintexture), folder.join(GROUND_FILE));
    let after = run(&folder, opts(json!({})), None).unwrap();
    assert_eq!(format!("{after:?}"), bare);
}

#[test]
fn a_range_that_is_too_small_is_made_wider_and_land_keeps_its_height() {
    let folder = project("rooms-range");
    // An author's heightmap with 8 bits, which is stretched to all of its range.
    image::GrayImage::from_fn(129, 129, |x, z| Luma([((x + z) / 2) as u8]))
        .save(folder.join("heightmap.png"))
        .unwrap();
    let given = opts(json!({ "noclamp": false, "smooth": true }));
    let out = run(&folder, given, Some(boxed())).unwrap();
    assert!(out.noclamp && !out.smooth);
    let range = (out.minh.unwrap(), out.maxh.unwrap());
    assert_eq!(range, (0.0, HEIGHT + RIDGE));
    let words = image::open(out.heightmap.unwrap()).unwrap().into_luma16();
    for (x, z) in [(0, 0), (128, 128), (5, 90), (100, 100)] {
        let want = f64::from((x + z) / 2) / 128.0 * 100.0;
        let found = height_of(words.get_pixel(x, z)[0], range);
        assert!(
            (found - want).abs() <= 2.0 * range.1 / 65535.0,
            "{found} {want}"
        );
    }
}

#[test]
fn rooms_need_no_heightmap_but_a_min_and_a_max_height() {
    let folder = project("rooms-level");
    let out = run(&folder, opts(json!({ "heightmap": null })), Some(boxed())).unwrap();
    let words = image::open(out.heightmap.unwrap()).unwrap().into_luma16();
    let floor = height_of(words.get_pixel(44, 32)[0], (0.0, HEIGHT + RIDGE));
    assert!((floor - HEIGHT).abs() < 0.01);
    for missing in ["minh", "maxh"] {
        let error = run(&folder, opts(json!({ missing: null })), Some(boxed())).unwrap_err();
        assert!(error.contains("eight"), "{error}");
    }
    let mut wrong = boxed();
    wrong.across = 8;
    assert!(run(&folder, opts(json!({})), Some(wrong)).is_err());
    let error = run(
        &folder,
        opts(json!({ "heightmap": HEIGHT_FILE })),
        Some(boxed()),
    );
    assert!(error.unwrap_err().contains(HEIGHT_FILE));
}

#[test]
fn a_change_is_drawn_again_as_the_whole_would_be() {
    let whole = |rooms: &Rooms| {
        let folder = project("rooms-whole");
        let out = run(&folder, opts(json!({})), Some(rooms.clone())).unwrap();
        image::open(out.maintexture).unwrap().into_rgba8()
    };
    for below in [Below::Haze, Below::Space, Below::Land] {
        let mut rooms = boxed();
        rooms.below = below;
        lay(&mut rooms, DROP, |x, z| x > 10.0 && z < 4.0);
        let folder = project("rooms-again");
        run(&folder, opts(json!({})), Some(rooms.clone())).unwrap();
        // Another room in the south, and the drop is still there.
        lay(&mut rooms, SOLID, |x, z| x > 2.0 && x < 7.0 && z > 12.0);
        let out = run(&folder, opts(json!({})), Some(rooms.clone())).unwrap();
        let again = image::open(out.maintexture).unwrap().into_rgba8();
        assert!(again == whole(&rooms), "{below:?}");
        // And then none is seen through.
        rooms.below = Below::Haze;
        let out = run(&folder, opts(json!({})), Some(rooms.clone())).unwrap();
        let again = image::open(out.maintexture).unwrap().into_rgba8();
        assert!(again == whole(&rooms));
    }
}

#[test]
fn a_change_reaches_no_further_than_an_edge_does() {
    let keys = |rooms: &Rooms| {
        let mut keys = Keys::new((SIDE, SIDE));
        Floors { rooms }.key(&mut keys).unwrap();
        keys.finish()
    };
    let rooms = boxed();
    let before = keys(&rooms);
    let mut other = rooms.clone();
    // The squares from 768 to 832 elmos.
    lay(&mut other, FLOOR, |_, z| z > 12.0 && z < 13.0);
    let after = keys(&other);
    let changed: Vec<usize> = (0..before.len())
        .filter(|&n| before[n] != after[n])
        .collect();
    // Rows of 128: those from 598 to 1002.
    assert_eq!(changed, [4, 5, 6, 7]);
    let (old, new) = (drawn(&rooms), drawn(&other));
    let differs =
        (0..SIDE).filter(|&y| (0..SIDE).any(|x| old.get_pixel(x, y) != new.get_pixel(x, y)));
    let rows: Vec<u32> = differs.collect();
    assert!(f64::from(rows[0]) >= 768.0 - REACH);
    assert!(f64::from(*rows.last().unwrap()) <= 832.0 + REACH);
}

#[test]
fn ground_that_is_all_holes_is_read_with_them() {
    let clear = || image::DynamicImage::from(RgbaImage::new(8, 8));
    let ours = Ground::written(clear());
    assert_eq!(ours.channels, 4);
    assert!(ours
        .with_alpha()
        .pixels
        .into_vec()
        .iter()
        .all(|&byte| byte == 0));
    // An author's is solid, as it is for `mapcompile`.
    let own = Ground::new(clear()).with_alpha().pixels.into_vec();
    assert!(own.chunks(4).all(|pixel| pixel[3] == 255));
}

#[test]
fn a_drop_that_is_clear_is_a_hole_and_nothing_else_is() {
    let folder = project("rooms-clear");
    let mut rooms = boxed();
    rooms.below = Below::Space;
    lay(&mut rooms, DROP, |x, z| x > 10.0 && z < 4.0);
    let out = run(&folder, opts(json!({})), Some(rooms.clone())).unwrap();
    let picture: RgbaImage = image::open(out.maintexture).unwrap().into_rgba8();
    for (x, y, &Rgba([.., alpha])) in picture.enumerate_pixels() {
        // The drop is at the end of the map, where it has no line.
        let (x, y) = (f64::from(x) + 0.5, f64::from(y) + 0.5);
        let is_hole = x > 642.0 && y < 254.0;
        assert_eq!(alpha, if is_hole { 0 } else { 255 }, "{x} {y}");
        // The minimap shows what is under a hole, which is not the author's ground.
        if is_hole {
            let deep = rooms.style.palette().deep.map(|part| part * 0.5);
            let Rgba([red, green, blue, _]) = *picture.get_pixel(x as u32, y as u32);
            let own = [red, green, blue].map(f64::from);
            assert!((0..3).all(|n| own[n] < deep[n]), "{own:?}");
        }
    }
}

#[test]
fn the_page_sends_what_is_below_in_these_words() {
    let read = |below: &str| serde_json::from_value::<Below>(json!(below)).unwrap();
    assert_eq!(
        ["space", "haze", "decks", "land"].map(read),
        [Below::Space, Below::Haze, Below::Decks, Below::Land]
    );
}

/// A deck in the north west of a map that is a drop otherwise, with this under it.
fn deck_over(below: Below) -> Rooms {
    let mut rooms = empty();
    rooms.below = below;
    rooms.height = 400.0;
    lay(&mut rooms, DROP, |_, _| true);
    lay(&mut rooms, FLOOR, |x, z| x < 4.0 && z < 4.0);
    rooms
}

#[test]
fn haze_is_in_the_glow_and_gets_thicker_away_from_a_deck() {
    let rooms = deck_over(Below::Haze);
    let [beside, near, far] = glows(&rooms, [(262, 200), (280, 200), (600, 600)]);
    assert!(beside < near && near < far, "{beside} {near} {far}");
    // It has no plates, so one square of the ground is as another.
    let picture = drawn(&rooms);
    assert_eq!(picture.get_pixel(600, 600), picture.get_pixel(520, 560));
    let relief = relief(&rooms, (SIDE, SIDE), &flat());
    assert_eq!(relief.get_pixel(350, 350)[0], 128);
    for below in [Below::Space, Below::Land] {
        assert!(glow(&deck_over(below), (SIDE, SIDE)).is_none());
    }
    // The file is there without any lamp.
    let folder = temp_dir("rooms-haze");
    write_glow(Some(&rooms), (SIDE, SIDE), &folder, &Cancel::default()).unwrap();
    assert!(folder.join("maps").join(GLOW_FILE).is_file());
}

#[test]
fn a_drop_has_the_colour_of_the_sky_at_the_end_of_the_map() {
    for style in [Style::Military, Style::Research, Style::Dim] {
        let rooms = Rooms {
            style,
            ..deck_over(Below::Decks)
        };
        let beyond = style.palette().beyond;
        let light = glow(&rooms, (SIDE, SIDE)).unwrap();
        let picture = drawn(&rooms);
        for (x, y) in [(1023, 700), (700, 1023), (1023, 1023)] {
            let Rgba([red, green, blue, _]) = *light.get_pixel(x / 4, y / 4);
            let own = [red, green, blue].map(f64::from);
            assert!((0..3).all(|n| (own[n] - beyond[n]).abs() < 1.5), "{own:?}");
            // The sun would make it lighter than the sky, and night would not.
            assert_eq!(picture.get_pixel(x, y), &Rgb([0; 3]));
        }
    }
}

#[test]
fn lower_decks_are_flat_and_far_from_every_edge_and_from_the_floor() {
    let level = |rooms: &Rooms| {
        let words = vec![0; SAMPLES * SAMPLES];
        let range = (20.0, 448.0);
        let (words, range) = rooms
            .raise(&words, SAMPLES, range, &Cancel::default())
            .unwrap();
        words
            .into_iter()
            .map(|word| height_of(word, range))
            .collect::<Vec<f64>>()
    };
    let mut levels = Vec::new();
    for seed in 0..12 {
        let rooms = Rooms {
            seed,
            ..deck_over(Below::Decks)
        };
        let heights = level(&rooms);
        for (n, &height) in heights.iter().enumerate() {
            let (x, z) = (n % SAMPLES * 8, n / SAMPLES * 8);
            // The deck ends at 256, and its side is 26 wide.
            if (x > 288 || z > 288) && height > 20.1 {
                assert!(x >= 7 * 64 - 72 || z >= 7 * 64 - 72, "{seed}: {x} {z}");
                assert!(height <= 300.0);
                levels.push(height);
            }
        }
    }
    // Most of a lower deck is at one of the two levels.
    let is_level = |height: &&f64| (**height - 210.0).abs() < 0.1 || (**height - 134.0).abs() < 0.1;
    let flat = levels.iter().filter(is_level).count();
    assert!(flat * 3 > levels.len(), "{flat} of {}", levels.len());

    for (below, height) in [
        (Below::Decks, 210.0),
        (Below::Haze, 400.0),
        (Below::Space, 400.0),
    ] {
        let rooms = Rooms {
            height,
            ..deck_over(below)
        };
        let heights = level(&rooms);
        assert!((heights[SAMPLES * SAMPLES - 1] - 20.0).abs() < 0.1);
        let rest = heights.iter().enumerate().filter(|(n, _)| {
            let (x, z) = (n % SAMPLES * 8, n / SAMPLES * 8);
            x > 288 || z > 288
        });
        assert!(
            rest.into_iter().all(|(_, height)| *height < 20.1),
            "{below:?}"
        );
    }
}

#[test]
fn the_3d_view_gets_the_lower_decks_where_the_ground_has_them() {
    let rooms = Rooms {
        lowest: Some(20.0),
        ..deck_over(Below::Decks)
    };
    let show = |rooms: &Rooms| {
        let made = shown(rooms, (SIDE, SIDE), &Cancel::default()).unwrap();
        serde_json::to_value(made.lower).unwrap()
    };
    let decks = show(&rooms);
    let decks = decks.as_array().unwrap();
    assert!(!decks.is_empty());
    let words = vec![0; SAMPLES * SAMPLES];
    let range = (20.0, 448.0);
    let (words, range) = rooms
        .raise(&words, SAMPLES, range, &Cancel::default())
        .unwrap();
    for deck in decks {
        let outline: Vec<Place> = serde_json::from_value(deck["outline"].clone()).unwrap();
        assert!(outline.len() >= 4);
        let next = outline.iter().cycle().skip(1);
        assert!(outline.iter().zip(next).all(|(a, b)| a != b));
        for (x, z) in outline {
            let word = words[z as usize / 8 * SAMPLES + x as usize / 8];
            let own = height_of(word, range);
            assert!((own - deck["height"].as_f64().unwrap()).abs() < 0.1);
        }
    }
    let high = Rooms {
        lowest: Some(250.0),
        ..rooms
    };
    assert_eq!(show(&high), json!([]));
}

#[test]
fn ground_that_is_too_high_has_no_lower_decks_in_its_picture_either() {
    let mut rooms = deck_over(Below::Decks);
    let deep = drawn(&rooms);
    rooms.lowest = Some(250.0);
    let shallow = drawn(&rooms);
    rooms.below = Below::Haze;
    assert!(deep != shallow && shallow == drawn(&rooms));
}

#[test]
fn a_drop_with_the_land_in_it_keeps_the_authors_ground() {
    let rooms = deck_over(Below::Land);
    let folder = project("rooms-land");
    let own = image::open(folder.join("texture.png")).unwrap().into_rgb8();
    let out = run(&folder, opts(json!({})), Some(rooms.clone())).unwrap();
    let made = image::open(out.maintexture).unwrap().into_rgb8();
    // The side under the deck has the hull's colour, for as far as it slopes.
    let [red, green, blue] = Style::Military.palette().hull.0.map(|part| part * 0.42);
    let side = Rgb([red, green, blue].map(|part| part.round() as u8));
    for (x, y, pixel) in made.enumerate_pixels() {
        let is_drop = x >= 256 || y >= 256;
        let far = f64::from(x.saturating_sub(255)).hypot(f64::from(y.saturating_sub(255)));
        if is_drop && far < 20.0 {
            assert_eq!(pixel, &side, "{x} {y}");
        } else if !is_drop || far > 32.0 {
            assert_eq!(pixel == own.get_pixel(x, y), is_drop, "{x} {y}");
        }
    }
    assert_eq!(
        relief(&rooms, (SIDE, SIDE), &flat()).get_pixel(400, 400)[3],
        9
    );
    assert_eq!(
        gloss(&rooms, (SIDE, SIDE)).get_pixel(200, 200),
        &Rgba([0; 4])
    );
    assert_eq!(out.minh, Some(0.0));
}

#[test]
fn without_a_drop_it_is_all_one_what_is_below() {
    let made = |below| {
        let rooms = Rooms { below, ..boxed() };
        (drawn(&rooms), glow(&rooms, (SIDE, SIDE)).is_some())
    };
    let land = made(Below::Land);
    for below in [Below::Space, Below::Haze, Below::Decks] {
        assert!(made(below) == land);
    }
}

fn flat() -> RgbaImage {
    RgbaImage::from_pixel(1, 1, Rgba([128, 128, 255, 9]))
}

#[test]
fn relief_leans_to_where_the_surface_falls() {
    // Solid south of a floor, from 512 to 576 elmos. The trim is from 11 to 21 off the line.
    let mut rooms = empty();
    lay(&mut rooms, FLOOR, |_, _| true);
    lay(&mut rooms, SOLID, |_, z| z > 8.0 && z < 9.0);
    let made = relief(&rooms, (SIDE, SIDE), &flat());
    assert_eq!(made.dimensions(), (512, 512));
    // Away from any seam, all along the line. A pixel is 2 elmos.
    let green = |z: u32| {
        let mut row: Vec<u8> = (100..400).map(|x| made.get_pixel(x, z)[1]).collect();
        row.sort_unstable();
        row[150]
    };
    // To the south it rises on to the trim, and falls off it near the wall.
    assert!(green((512 - 20) / 2) < 110, "{}", green((512 - 20) / 2));
    assert!(green((512 - 12) / 2) > 146, "{}", green((512 - 12) / 2));
    assert_eq!(green((512 - 16) / 2), 128);
    assert!(made.pixels().all(|pixel| pixel[3] == 255));
}

#[test]
fn a_slanted_trim_has_the_same_relief_all_along() {
    let made = relief(&wall(1, 2.0), (SIDE, SIDE), &flat());
    // Across the trim, for each place along the wall. It is on the line where x and z are 1024.
    let across = |x: u32| -> Vec<[u8; 4]> {
        (4..16)
            .map(|off| made.get_pixel(x, 512 - x - off).0)
            .collect()
    };
    let places: Vec<Vec<[u8; 4]>> = (150..350).map(across).collect();
    // A seam of the floor crosses it in some.
    let most = places
        .iter()
        .map(|one| places.iter().filter(|other| *other == one).count())
        .max();
    assert!(most.unwrap() > 120, "{most:?}");
}

#[test]
fn land_keeps_the_relief_of_the_land() {
    let mut rooms = wall(0, 1.0);
    lay(&mut rooms, LAND, |_, z| z > 12.0);
    let made = relief(&rooms, (SIDE, SIDE), &flat());
    assert_eq!(made.get_pixel(100, 500).0, [128, 128, 255, 9]);
    assert_eq!(made.get_pixel(100, 300)[3], 255);
}

#[test]
fn nothing_is_higher_than_the_floor_at_a_spot() {
    let mut rooms = empty();
    lay(&mut rooms, FLOOR, |x, _| x > 4.0);
    lay(&mut rooms, SOLID, |x, _| x < 4.0);
    let trim = |rooms: &Rooms| {
        let made = relief(rooms, (SIDE, SIDE), &flat());
        // In a corner of the square round the spot, where its hexagons do not reach.
        made.get_pixel((256 + 12) / 2, 175)[0]
    };
    let before = trim(&rooms);
    rooms.spots = vec![Spot {
        x: 425.0,
        z: 500.0,
        kind: SpotKind::Rich,
    }];
    assert!(before.abs_diff(128) > 15 && trim(&rooms).abs_diff(128) < 5);
}

#[test]
fn floors_shine_with_an_exponent_of_5_to_10_and_drops_do_not_shine() {
    let mut rooms = random(3);
    lay(&mut rooms, DROP, |x, z| x < 3.0 && z < 3.0);
    for style in [
        Style::Flagship,
        Style::Military,
        Style::Research,
        Style::Dim,
    ] {
        rooms.style = style;
        let made = gloss(&rooms, (SIDE, SIDE));
        assert_eq!(made.dimensions(), (256, 256));
        for (x, y, &Rgba([metal, _, is_room, sharp])) in made.enumerate_pixels() {
            let place = (f64::from(x * 4 + 2), f64::from(y * 4 + 2));
            match rooms.state_at(place) {
                FLOOR | SOLID => {
                    // Water is no metal.
                    assert!(is_room == 255 && (metal > 0 || style == Style::Dim));
                    assert!((80..=159).contains(&sharp), "{sharp}");
                }
                DROP => assert!(is_room == 0 || (80..=159).contains(&sharp)),
                _ => {}
            }
        }
    }
}

#[test]
fn the_shine_of_a_room_is_in_the_texture_and_goes_with_the_room() {
    let folder = project("rooms-shine");
    let info = folder.join("mapinfo.lua");
    std::fs::write(&info, "return { name = 'x' }").unwrap();
    run(&folder, opts(json!({})), Some(boxed())).unwrap();
    let path = folder.join("maps").join(crate::shine::SHINE_FILE);
    let (_, levels) = load_like_the_engine(&std::fs::read(&path).unwrap());
    assert_eq!(levels[0].dimensions(), (256, 256));
    let Rgba([red, .., sharp]) = *levels[0].get_pixel(80, 64);
    assert!(red > 8 && (78..=161).contains(&sharp), "{red} {sharp}");
    assert_eq!(levels[0].get_pixel(20, 200).0[..3], [0; 3]);
    assert!(std::fs::read_to_string(&info)
        .unwrap()
        .contains("specularTex"));
    run(&folder, opts(json!({})), None).unwrap();
    assert!(!path.exists());
    assert!(!std::fs::read_to_string(&info)
        .unwrap()
        .contains("specularTex"));
}

#[test]
fn light_has_no_alpha_on_any_level_and_goes_with_its_lamps() {
    let folder = temp_dir("rooms-glow");
    let info = folder.join("mapinfo.lua");
    std::fs::write(&info, "return { name = 'x' }").unwrap();
    let mut rooms = boxed();
    let write = |rooms: Option<&Rooms>| {
        write_glow(rooms, (SIDE, SIDE), &folder, &Cancel::default()).unwrap();
        let path = folder.join("maps").join(GLOW_FILE);
        let named = std::fs::read_to_string(&info)
            .unwrap()
            .contains("lightEmissionTex");
        assert_eq!(
            (path.exists(), folder.join(GLOW_RECORD).exists()),
            (named, named)
        );
        named.then(|| std::fs::read(path).unwrap())
    };
    // No glow, no file and no key.
    assert_eq!(write(Some(&rooms)), None);
    rooms.lights = vec![lamp((350.0, 260.0), 120.0)];
    rooms.spots = vec![Spot {
        x: 460.0,
        z: 260.0,
        kind: SpotKind::Vent,
    }];
    let bytes = write(Some(&rooms)).unwrap();
    let (_, levels) = load_like_the_engine(&bytes);
    assert_eq!(levels.len(), 9);
    for level in &levels {
        assert!(level.pixels().all(|pixel| pixel[3] == 0));
    }
    let at = |x: u32, z: u32| levels[0].get_pixel(x / 4, z / 4).0;
    assert!(at(350, 260)[0] > 2 * at(240, 260)[0] && at(350, 260)[0] > 30);
    assert!(at(460, 260)[0] > at(460, 260)[2]);
    assert_eq!(at(900, 900), [0; 4]);
    // The same again is not written again, and another is.
    let stamp = || crate::file_stamp(folder.join("maps").join(GLOW_FILE));
    let before = stamp();
    write(Some(&rooms));
    assert_eq!(stamp(), before);
    rooms.lights[0].strength = 0.9;
    assert_ne!(write(Some(&rooms)).unwrap(), bytes);
    assert_eq!(write(None), None);
}

/// How bright the glow is at each of these places, all colours together.
fn glows<const N: usize>(rooms: &Rooms, places: [(u32, u32); N]) -> [u32; N] {
    let made = glow(rooms, (SIDE, SIDE)).unwrap();
    places.map(|(x, z)| {
        let [red, green, blue, _] = made.get_pixel(x / 4, z / 4).0;
        u32::from(red) + u32::from(green) + u32::from(blue)
    })
}

#[test]
fn what_the_3d_view_is_shown_is_what_compile_draws() {
    let mut rooms = boxed();
    lay(&mut rooms, DROP, |x, z| x > 10.0 && z < 4.0);
    rooms.below = Below::Space;
    rooms.lights = vec![lamp((350.0, 260.0), 200.0)];
    let size = (SIDE, SIDE);
    let made = shown(&rooms, size, &Cancel::default()).unwrap();
    assert_eq!(made.colour.dimensions(), (256, 256));
    assert_eq!(made.light, glow(&rooms, size));
    assert_eq!(made.surface, gloss(&rooms, size));
    let whole = drawn(&rooms);
    let near = |x: u32, z: u32| {
        let own = made.colour.get_pixel(x / 4, z / 4).0;
        let theirs = whole.get_pixel(x, z).0;
        assert_eq!(own[3], 255);
        (0..3).all(|n| own[n].abs_diff(theirs[n]) < 4)
    };
    assert!(near(350, 260) && near(150, 260));
    // Land and a drop that one sees through are clear.
    assert_eq!(made.colour.get_pixel(20, 220)[3], 0);
    assert_eq!(made.colour.get_pixel(210, 20)[3], 0);

    rooms.lights.clear();
    assert!(shown(&rooms, size, &Cancel::default())
        .unwrap()
        .light
        .is_none());
    let stopped = Cancel::default();
    stopped.0.store(true, std::sync::atomic::Ordering::SeqCst);
    assert!(shown(&rooms, size, &stopped).is_err());
}

fn zone(is: ZoneKind, outline: Vec<Place>) -> Zone {
    let shape = ZoneShape::Outline { outline };
    Zone { is, shape }
}

fn all_floor() -> Rooms {
    let mut rooms = empty();
    lay(&mut rooms, FLOOR, |_, _| true);
    rooms
}

#[test]
fn the_page_sends_zones_and_paint_in_these_shapes() {
    let zones: Vec<Zone> = serde_json::from_value(json!([
        { "is": "metal", "outline": [[0, 0], [10, 0], [10, 10]] },
        { "is": "hexagons", "middle": [50, 60], "outer": 40, "inner": 0 },
    ]))
    .unwrap();
    assert!(matches!(zones[0].shape, ZoneShape::Outline { .. }));
    assert!(matches!(zones[1].shape, ZoneShape::Ring { .. }));
    assert_eq!(zones[1].inside((50.0, 90.0)), 10.0);
    let paint: Vec<Paint> = serde_json::from_value(json!([
        { "line": [[0, 0], [100, 0]], "wide": 7, "colour": "white" },
        { "fill": [[0, 0], [10, 0], [10, 10]], "colour": "yellow" },
    ]))
    .unwrap();
    assert!(matches!(paint[0].shape, PaintShape::Line { .. }));
    // Its ends are round.
    assert_eq!(paint[0].inside((102.0, 0.0)), 1.5);
    assert!(matches!(paint[1].shape, PaintShape::Fill { .. }));
}

#[test]
fn shapes_that_cannot_be_drawn_are_refused() {
    let line = |wide: f64, line: Vec<Place>| Paint {
        colour: PaintColour::White,
        shape: PaintShape::Line { line, wide },
    };
    let two = vec![(0.0, 0.0), (9.0, 0.0)];
    let is_right = |zone: Option<Zone>, paint: Option<Paint>| {
        let mut rooms = all_floor();
        rooms.zones.extend(zone);
        rooms.paint.extend(paint);
        rooms.check((SIDE, SIDE)).is_ok()
    };
    let ring = |outer: f64, inner: f64| Zone {
        is: ZoneKind::Metal,
        shape: ZoneShape::Ring {
            middle: (9.0, 9.0),
            outer,
            inner,
        },
    };
    assert!(is_right(
        Some(ring(20.0, 5.0)),
        Some(line(7.0, two.clone()))
    ));
    assert!(!is_right(Some(ring(5.0, 20.0)), None));
    assert!(!is_right(Some(zone(ZoneKind::Metal, two.clone())), None));
    assert!(!is_right(None, Some(line(0.0, two))));
    assert!(!is_right(None, Some(line(7.0, vec![(f64::NAN, 0.0); 2]))));
}

#[test]
fn a_slanted_zone_has_an_edge_that_follows_its_line() {
    let mut rooms = all_floor();
    // Its north side falls by 1 in 3, which is on no line of the grid.
    let north = |x: f64| 300.0 + x / 3.0;
    rooms.zones = vec![zone(
        ZoneKind::Metal,
        vec![
            (90.0, north(90.0)),
            (900.0, north(900.0)),
            (900.0, 800.0),
            (90.0, 800.0),
        ],
    )];
    let picture = Picture::new(&rooms, (SIDE, SIDE));
    let edges = Edges::new(&rooms);
    let second = picture.palette.second.0;
    let light = picture.palette.light.0;
    for x in (150..850).step_by(7) {
        // From 3 elmos over the edge to 3 under it, along a line across.
        for (off, is_second) in [(-3.2, false), (3.2, true)] {
            let place = (f64::from(x), north(f64::from(x)) + off);
            let near = edges.near(place.0 as usize / SQUARE, place.1 as usize / SQUARE);
            let quarter = picture.quarter(place).unwrap();
            let look = picture.floor(quarter, place, &near);
            let far = |to: [f64; 3]| (0..3).map(|n| (look.colour[n] - to[n]).abs()).sum::<f64>();
            assert_eq!(far(second) < far(light), is_second, "{place:?}");
        }
    }
}

#[test]
fn a_zone_and_paint_are_on_floors_alone() {
    let mut rooms = boxed();
    let plain = drawn(&rooms);
    let whole = vec![(0.0, 0.0), (1024.0, 0.0), (1024.0, 1024.0), (0.0, 1024.0)];
    rooms.zones = vec![zone(ZoneKind::Inlay, whole.clone())];
    rooms.paint = vec![Paint {
        colour: PaintColour::Yellow,
        shape: PaintShape::Fill { fill: whole },
    }];
    let made = drawn(&rooms);
    for (x, y, pixel) in made.enumerate_pixels() {
        let place = (f64::from(x) + 0.5, f64::from(y) + 0.5);
        if rooms.state_at(place) != FLOOR && rooms.state_at((place.0 + 0.25, place.1)) != FLOOR {
            assert_eq!(pixel, plain.get_pixel(x, y), "{place:?}");
        }
    }
    assert_ne!(made.get_pixel(350, 260), plain.get_pixel(350, 260));
}

#[test]
fn a_hexagon_is_whole_or_not_there() {
    let mut rooms = all_floor();
    rooms.zones = vec![Zone {
        is: ZoneKind::Hexagons,
        shape: ZoneShape::Ring {
            middle: (512.0, 512.0),
            outer: 150.0,
            inner: 0.0,
        },
    }];
    let picture = Picture::new(&rooms, (SIDE, SIDE));
    let (mut with, mut without) = (0, 0);
    for row in 8..26 {
        for column in 8..22 {
            // The middle of a hexagon, and places near each of its corners.
            let off = if row & 1 == 1 { HEXAGON } else { 0.0 };
            let middle = (
                f64::from(column) * 2.0 * HEXAGON + off,
                f64::from(row) * 2.0 * HEXAGON * 0.866_025_4,
            );
            let has = picture.has_hexagon(middle);
            for eighth in 0..12 {
                let angle = f64::from(eighth) * std::f64::consts::PI / 6.0;
                let far = 0.95 * HEXAGON;
                let place = (middle.0 + far * angle.cos(), middle.1 + far * angle.sin());
                assert_eq!(picture.has_hexagon(place), has, "{place:?}");
            }
            if has {
                with += 1;
            } else {
                without += 1;
            }
        }
    }
    assert!(with > 20 && without > 20, "{with} and {without}");
}

#[test]
fn paint_takes_less_light_than_the_floor_beside_it() {
    let mut rooms = all_floor();
    rooms.style = Style::Research;
    let mut red = lamp((500.0, 512.0), 300.0);
    red.colour = LightColour::Alarm;
    rooms.lights = vec![red];
    let [bare] = glows(&rooms, [(500, 540)]);
    rooms.paint = vec![Paint {
        colour: PaintColour::White,
        shape: PaintShape::Line {
            line: vec![(400.0, 540.0), (600.0, 540.0)],
            wide: 30.0,
        },
    }];
    let [painted] = glows(&rooms, [(500, 540)]);
    assert!(painted < bare * 3 / 4, "{painted} of {bare}");
}

#[test]
fn a_changed_zone_draws_its_own_rows_again() {
    let mut rooms = all_floor();
    let folder = project("rooms-zone");
    let box_at = |south: f64| {
        let north = south - 100.0;
        vec![
            (200.0, north),
            (400.0, north),
            (400.0, south),
            (200.0, south),
        ]
    };
    let made = |rooms: &Rooms| {
        let out = run(&folder, opts(json!({})), Some(rooms.clone())).unwrap();
        image::open(out.maintexture).unwrap().into_rgba8()
    };
    rooms.zones = vec![zone(ZoneKind::Metal, box_at(300.0))];
    let before = made(&rooms);
    rooms.zones = vec![zone(ZoneKind::Metal, box_at(700.0))];
    let after = made(&rooms);
    assert_ne!(before, after);
    let whole = project("rooms-zone-whole");
    let out = run(&whole, opts(json!({})), Some(rooms.clone())).unwrap();
    assert!(after == image::open(out.maintexture).unwrap().into_rgba8());
}

#[test]
fn light_stops_at_walls_and_takes_the_colour_of_the_floor() {
    // Two rooms with a wall of 128 elmos between them, and a lamp in the west one.
    let mut rooms = empty();
    lay(&mut rooms, FLOOR, |_, _| true);
    lay(&mut rooms, SOLID, |x, _| x > 8.0 && x < 10.0);
    rooms.lights = vec![lamp((440.0, 512.0), 500.0)];
    let [near, further, far, wall, behind] = glows(
        &rooms,
        [(420, 512), (340, 512), (240, 512), (600, 512), (700, 512)],
    );
    assert!(near > further && further > far && far > 0);
    assert_eq!((wall, behind), (0, 0));

    // The same lamp with nothing between.
    lay(&mut rooms, FLOOR, |_, _| true);
    let [open] = glows(&rooms, [(700, 512)]);
    assert!(open > 0);

    rooms.floors.fill(DARK);
    let [on_dark] = glows(&rooms, [(420, 512)]);
    assert!(on_dark < near * 3 / 4, "{on_dark} of {near}");
}

#[test]
fn a_row_of_lamps_lights_along_all_of_it() {
    let mut rooms = empty();
    lay(&mut rooms, FLOOR, |_, _| true);
    let mut row = lamp((300.0, 512.0), 200.0);
    row.to = Some((700.0, 512.0));
    rooms.lights = vec![row];
    let [start, middle, end, past] =
        glows(&rooms, [(300, 540), (500, 540), (700, 540), (950, 540)]);
    // Each is on a plate of its own.
    assert!(start.abs_diff(middle) * 8 < middle && end.abs_diff(middle) * 8 < middle);
    assert_eq!(past, 0);
}

#[test]
fn a_puddle_is_smooth_and_only_where_floors_are_wet() {
    let mut rooms = empty();
    lay(&mut rooms, FLOOR, |_, _| true);
    let size = (SIDE, SIDE);
    let wet = |rooms: &Rooms| {
        let picture = Picture::new(rooms, size);
        let edges = Edges::new(rooms);
        let mut wet = Vec::new();
        for z in (4..SIDE).step_by(8) {
            for x in (4..SIDE).step_by(8) {
                let place = (f64::from(x), f64::from(z));
                let near = edges.near(x as usize / SQUARE, z as usize / SQUARE);
                let quarter = picture.quarter(place).unwrap();
                let look = picture.floor(quarter, place, &near);
                if look.wet > 0.999 {
                    let slope = picture.slope(place, 2.0, &near);
                    assert!(slope.0.abs().max(slope.1.abs()) < 0.01, "{slope:?}");
                    wet.push((x, z));
                }
            }
        }
        wet
    };
    assert_eq!(wet(&rooms), []);
    rooms.style = Style::Dim;
    let all = (SIDE / 8).pow(2) as usize;
    let count = wet(&rooms).len();
    assert!(count > all / 100 && count < all / 5, "{count} of {all}");
}

#[test]
fn another_light_leaves_the_ground_and_its_relief_as_they_are() {
    let mut rooms = boxed();
    let land = flat();
    let folder = project("rooms-lit");
    let made = |rooms: &Rooms| {
        run(&folder, opts(json!({})), Some(rooms.clone())).unwrap();
        let from = relief_from(rooms, (SIDE, SIDE), &land);
        (crate::file_stamp(folder.join(GROUND_FILE)), from)
    };
    let before = made(&rooms);
    rooms.lights = vec![lamp((350.0, 260.0), 120.0)];
    assert_eq!(made(&rooms), before);
}

#[test]
fn lights_that_cannot_be_drawn_are_refused() {
    let is_right = |light: Light| {
        let mut rooms = boxed();
        rooms.lights = vec![light];
        rooms.check((SIDE, SIDE)).is_ok()
    };
    let right = lamp((350.0, 260.0), 120.0);
    let wrong = [
        Light {
            reach: 0.0,
            ..right
        },
        Light {
            height: 0.0,
            ..right
        },
        Light {
            strength: f64::NAN,
            ..right
        },
        Light {
            to: Some((f64::INFINITY, 0.0)),
            ..right
        },
    ];
    let answers: Vec<bool> = [right].into_iter().chain(wrong).map(is_right).collect();
    assert_eq!(answers, [true, false, false, false, false]);
}

#[test]
fn an_authors_own_light_stays() {
    let folder = temp_dir("rooms-own-glow");
    let info = folder.join("mapinfo.lua");
    std::fs::write(
        &info,
        "return { resources = { lightEmissionTex = 'mine.png' } }",
    )
    .unwrap();
    let mut rooms = boxed();
    rooms.spots = vec![Spot {
        x: 460.0,
        z: 260.0,
        kind: SpotKind::Poor,
    }];
    let names = || crate::mapinfo_write::GLOW.replaced_by(&folder);
    for rooms in [Some(&rooms), None] {
        write_glow(rooms, (SIDE, SIDE), &folder, &Cancel::default()).unwrap();
        assert_eq!(names().unwrap(), "mine.png (resources.lightEmissionTex)");
    }
}
