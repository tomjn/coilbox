use std::fs;
use std::path::PathBuf;

use base64::Engine as _;
use image::{Luma, Rgb, RgbImage};
use serde_json::{json, Value};

use super::*;
use crate::ground_paint::tests::{painted, square};
use crate::ground_pass::{GROUND_FILE, RECORD_FILE};
use crate::mip_levels;
use crate::patch_ground;
use crate::sidecar::CompileOpts;
use crate::splat;
use crate::strokes::{self, Squares};
use crate::tile_ground::tests as tiles;
use crate::{prepare, Made};

/// What the page is tested with too.
const CASES: &str = include_str!("../../../../shared/ground-materials.json");

fn shared<T: serde::de::DeserializeOwned>(name: &str) -> T {
    let all: Value = serde_json::from_str(CASES).unwrap();
    serde_json::from_value(all["rules"][name].clone()).unwrap()
}

#[track_caller]
fn close(found: f64, want: f64, what: impl std::fmt::Debug) {
    assert!(
        (found - want).abs() < 1e-6,
        "{what:?}: {found} is not {want}"
    );
}

fn shore(land: f64, water: f64) -> Shore {
    Shore {
        on: true,
        material: None,
        land,
        water,
        height: 12.0,
        steepest: 20.0,
    }
}

#[test]
fn the_shared_steps_and_angles_are_right() {
    #[derive(Deserialize)]
    struct Steps {
        cases: Vec<[f64; 4]>,
    }
    #[derive(Deserialize)]
    struct Angles {
        cases: Vec<[f64; 3]>,
    }
    for [a, b, x, want] in shared::<Steps>("steps").cases {
        close(step(a, b, x), want, (a, b, x));
    }
    for [east, south, want] in shared::<Angles>("angles").cases {
        close(degrees((east, south)), want, (east, south));
    }
}

#[test]
fn the_shared_amounts_of_each_rule_are_right() {
    #[derive(Deserialize)]
    struct Case {
        near: f64,
        height: f64,
        angle: f64,
        amount: f64,
    }
    #[derive(Deserialize)]
    struct Shores {
        height: f64,
        steepest: f64,
        cases: Vec<Case>,
    }
    #[derive(Deserialize)]
    struct Steep {
        from: f64,
        to: f64,
        cases: Vec<[f64; 2]>,
    }
    #[derive(Deserialize)]
    struct Deep {
        cases: Vec<[f64; 2]>,
    }
    let all: Shores = shared("shore");
    let rule = Shore {
        height: all.height,
        steepest: all.steepest,
        ..shore(64.0, 64.0)
    };
    for case in all.cases {
        let found = rule.amount(case.near / 255.0, case.height, case.angle);
        close(found, case.amount, (case.near, case.height, case.angle));
    }
    let Steep { from, to, cases } = shared("slopes");
    let rule = Slopes {
        on: true,
        material: None,
        from,
        to,
    };
    for [angle, want] in cases {
        close(rule.amount(angle), want, angle);
    }
    for [height, want] in shared::<Deep>("seaBed").cases {
        close(SeaBed::amount(height), want, height);
    }
}

#[test]
fn the_shared_row_is_as_close_to_the_waterline_along_both_axes() {
    #[derive(Deserialize)]
    struct Near {
        heights: Vec<f64>,
        water: f64,
        land: f64,
        bytes: Vec<u8>,
    }
    let row: Near = shared("near");
    let rule = shore(row.land, row.water);
    let across = waterline(&rule, &row.heights.repeat(3), row.heights.len());
    assert_eq!(across, row.bytes.repeat(4));
    let columns: Vec<f64> = row.heights.iter().flat_map(|&h| [h; 3]).collect();
    let down = waterline(&rule, &columns, 3);
    let want: Vec<u8> = row.bytes.iter().flat_map(|&byte| [byte; 4]).collect();
    assert_eq!(down, want);
}

#[test]
fn the_waterline_is_that_of_the_nearest_sample_however_the_shore_runs() {
    let (columns, rows) = (41usize, 33usize);
    // Few enough lakes that some places are out of reach.
    let mut seed = 5u32;
    let heights: Vec<f64> = (0..columns * rows)
        .map(|_| {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            if seed >> 16 < 400 {
                -9.0
            } else {
                9.0
            }
        })
        .collect();
    let (land, water) = (70.0, 20.0);
    let share = |x: usize, z: usize| {
        let wet = heights[z * columns + x] < 0.0;
        let others = (0..heights.len()).filter(|&at| (heights[at] < 0.0) != wet);
        let nearest = others
            .map(|at| (at % columns).abs_diff(x).pow(2) + (at / columns).abs_diff(z).pow(2))
            .min()
            .unwrap();
        let reach = if wet { water } else { land };
        1.0 - step(reach / 2.0, reach, 8.0 * (nearest as f64).sqrt() - 4.0)
    };
    let shares: Vec<f64> = (0..columns * rows)
        .map(|at| share(at % columns, at / columns))
        .collect();
    let found = waterline(&shore(land, water), &heights, columns);
    assert!(found.contains(&0) && found.contains(&255));
    for (at, &found) in found.iter().enumerate() {
        let (x, z) = (at % 80, at / 80);
        let (u, v) = (0.25 + 0.5 * (x % 2) as f64, 0.25 + 0.5 * (z % 2) as f64);
        let first = z / 2 * columns + x / 2;
        let along = |first: usize| shares[first] * (1.0 - u) + shares[first + 1] * u;
        let want = (along(first) * (1.0 - v) + along(first + columns) * v) * 255.0;
        // One that is a half can be rounded to either side.
        assert!((f64::from(found) - want).abs() < 0.501, "{x}, {z}");
    }
}

#[test]
fn there_is_no_shore_without_a_waterline_or_a_reach() {
    let any = |land, water, heights: &[f64]| {
        let near = waterline(&shore(land, water), heights, 9);
        near.iter().any(|&byte| byte > 0)
    };
    assert!(!any(64.0, 64.0, &[0.0; 81]));
    assert!(!any(64.0, 64.0, &[-1.0; 81]));
    let half: Vec<f64> = (0..81).map(|at| (at % 9) as f64 - 4.5).collect();
    assert!(any(64.0, 64.0, &half));
    assert!(!any(0.0, 0.0, &half));
    assert!(any(0.0, 16.0, &half));
}

/// The colours of the pictures of the materials.
const COLOURS: [(&str, [u8; 3]); 4] = [
    ("rock", [200, 10, 20]),
    ("sand", [230, 210, 40]),
    ("seabed", [20, 40, 220]),
    ("grass", [30, 180, 60]),
];

/// The height of the test map at a sample: a hill across the waterline, steep in the north.
fn hill(x: f64, z: f64) -> f64 {
    let away = ((x - 70.0).powi(2) + (z - 60.0).powi(2)).sqrt();
    let steep = if z < 60.0 { 9.0 } else { 3.0 };
    (150.0 - away * steep).max(-50.0 + x / 8.0)
}

/// A project with the tiles of `tile_ground`, the materials and [`hill`].
fn project() -> PathBuf {
    let folder = tiles::project();
    fs::create_dir(folder.join(".materials")).unwrap();
    for (name, colour) in COLOURS {
        RgbImage::from_pixel(8, 8, Rgb(colour))
            .save(folder.join(format!(".materials/{name}.png")))
            .unwrap();
    }
    write_heights(&folder, hill);
    folder
}

/// The word of a height on the test map, which goes from 100 below the water to 200 above.
fn word(height: f64) -> u16 {
    ((height + 100.0) / 300.0 * 65535.0).round() as u16
}

fn write_heights(folder: &Path, height: impl Fn(f64, f64) -> f64) {
    image::ImageBuffer::<Luma<u16>, Vec<u16>>::from_fn(129, 129, |x, z| {
        Luma([word(height(f64::from(x), f64::from(z)))])
    })
    .save(folder.join("heightmap.png"))
    .unwrap();
}

/// [`hill`] as it is read back.
fn written() -> Vec<f64> {
    (0..129 * 129)
        .map(|at| word(hill((at % 129) as f64, (at / 129) as f64)))
        .map(|word| -100.0 + f64::from(word) / 65535.0 * 300.0)
        .collect()
}

fn opts() -> CompileOpts {
    CompileOpts {
        minh: Some(-100.0),
        maxh: Some(200.0),
        ..tiles::opts()
    }
}

/// All three rules, and the four materials.
fn materials(folder: &Path) -> GroundMaterials {
    let list = COLOURS.map(|(id, _)| {
        let detail = match id {
            "rock" => "rock",
            "grass" => "ground",
            _ => "shore",
        };
        json!({ "id": id, "picture": format!(".materials/{id}.png"), "tileSize": 8,
                "angle": 0, "detail": detail })
    });
    serde_json::from_value(json!({
        "folder": folder, "list": list,
        "rules": {
            "slopes": { "on": true, "material": "rock", "from": 30, "to": 40 },
            "shore": { "on": true, "material": "sand", "land": 64, "water": 64, "height": 16,
                       "steepest": 32 },
            "seaBed": { "on": true, "material": "seabed" },
        },
    }))
    .unwrap()
}

fn made(materials: GroundMaterials) -> Made {
    Made {
        metal_image: None,
        vent_mark: None,
        height_convert: None,
        tiles: None,
        patches: None,
        materials: Some(materials),
        look: None,
        rooms: None,
    }
}

fn run(folder: &Path, made: Made) -> Result<CompileOpts, String> {
    prepare(opts(), made, folder, &Cancel::default())
}

fn picture(path: impl AsRef<Path>) -> RgbImage {
    image::open(path).unwrap().into_rgb8()
}

/// Writes these squares of rules that are kept off.
fn kept_off(folder: &Path, key: &str, bytes: Vec<u8>) -> Squares {
    let text = base64::engine::general_purpose::STANDARD.encode(bytes);
    let groups = strokes::Groups {
        rules_off: Squares::from([(key.to_string(), text)]),
        ..Default::default()
    };
    let names = strokes::write(folder, &groups).unwrap().rules_off;
    names
        .into_iter()
        .map(|(key, name)| (key, name.unwrap()))
        .collect()
}

/// The amounts at a place by the text of the contract, from the heights that Compile reads and
/// the bytes of the waterline.
fn by_hand(heights: &[f64], near: &[u8], (x, z): (f64, f64)) -> [f64; 3] {
    let grid = |of: &dyn Fn(usize) -> f64, count: usize, u: f64, v: f64| {
        let most = (count - 1) as f64;
        let (u, v) = (u.clamp(0.0, most), v.clamp(0.0, most));
        let (x, z) = ((u as usize).min(count - 2), (v as usize).min(count - 2));
        let (across, down) = (u - x as f64, v - z as f64);
        let row = |z: usize| of(z * count + x) * (1.0 - across) + of(z * count + x + 1) * across;
        row(z) * (1.0 - down) + row(z + 1) * down
    };
    let h = |x: f64, z: f64| grid(&|at| heights[at], 129, x / 8.0, z / 8.0);
    let gx = (h(x + 8.0, z) - h(x - 8.0, z)) / 16.0;
    let gz = (h(x, z + 8.0) - h(x, z - 8.0)) / 16.0;
    let angle = (gx * gx + gz * gz).sqrt().atan().to_degrees();
    let byte = |at: usize| f64::from(near[at]) / 255.0;
    let near = grid(&byte, 256, x / 4.0 - 0.5, z / 4.0 - 0.5);
    [
        step(30.0, 40.0, angle),
        near * (1.0 - step(12.0, 16.0, h(x, z))) * (1.0 - step(27.0, 32.0, angle)),
        step(0.0, 4.0, -h(x, z)),
    ]
}

#[test]
fn a_hill_across_the_water_has_rock_sand_and_sea_bed() {
    let folder = project();
    let own = picture(folder.join("texture.png"));
    let heights = written();
    let near = waterline(&shore(64.0, 64.0), &heights, 129);
    // In the north east square, slopes are kept off in part in the west half and the sea bed
    // wholly in the other.
    let half = square(3, |plane, x, _| match (plane, x < 64) {
        (0, true) => 102,
        (2, false) => 255,
        _ => 0,
    });
    for cover in [None, Some("grass")] {
        let mut all = materials(&folder);
        all.cover = cover.map(str::to_string);
        all.rules_off = kept_off(&folder, "1,0", half.clone());
        let found = picture(run(&folder, made(all)).unwrap().maintexture);
        let mut full = [0; 3];
        for (x, y, found) in found.enumerate_pixels() {
            let off = match (x, y) {
                (514..766, 0..510) => [0.4, 0.0, 0.0],
                (770.., 0..510) => [0.0, 0.0, 1.0],
                // An edge, where the amounts are between those on both sides.
                (510.., 0..514) => continue,
                _ => [0.0; 3],
            };
            let place = (f64::from(x) + 0.5, f64::from(y) + 0.5);
            let amounts = by_hand(&heights, &near, place);
            let under = cover.map_or(own.get_pixel(x, y).0, |_| COLOURS[3].1);
            let mut want = under.map(f64::from);
            for n in [2, 1, 0] {
                let amount = amounts[n] * (1.0 - off[n]);
                full[n] += u32::from(amount == 1.0);
                for (part, own) in want.iter_mut().zip(COLOURS[n].1) {
                    *part = *part * (1.0 - amount) + f64::from(own) * amount;
                }
            }
            for n in 0..3 {
                let off = (f64::from(found[n]) - want[n]).abs();
                assert!(off < 0.5001, "{x}, {y}: {found:?} is not {want:?}");
            }
        }
        assert!(full.iter().all(|&count| count > 1000), "{full:?}");
    }
}

#[test]
fn the_rules_go_by_the_finished_heights_and_lie_under_what_is_placed() {
    let folder = project();
    write_heights(&folder, |_, _| 50.0);
    RgbImage::from_pixel(40, 40, Rgb([250, 0, 250]))
        .save(folder.join("photo.png"))
        .unwrap();
    // A ramp of 45 degrees to the east, with a picture on it, and a tile that is steep in the
    // west alone.
    let patches: patch_ground::Placed = serde_json::from_value(json!({
        "folder": folder,
        "patches": [{ "name": "P", "picture": "photo.png", "x": 704, "z": 640, "sizeX": 40,
                      "sizeZ": 40, "angle": 0, "blend": 0 }],
        "landforms": [{ "kind": "ramp", "width": 200, "side": 0, "runIn": 0, "runOut": 0,
                        "from": { "x": 640, "z": 704, "height": 50 },
                        "to": { "x": 768, "z": 704, "height": 178 } }],
    }))
    .unwrap();
    tiles::add(&folder, "cliff", (128, 128), (0.0, 190.0), |_, _| [7, 7, 7]);
    let placed = tiles::placed(&folder, &[("cliff", 128, 256, 0.0)]);
    let run = |tiles, patches| {
        let made = Made {
            tiles,
            patches,
            ..made(materials(&folder))
        };
        run(&folder, made).unwrap()
    };
    let own = picture(folder.join("texture.png"));
    assert!(picture(run(None, None).maintexture) == own);
    let out = run(Some(placed), Some(patches));
    let whole = picture(&out.maintexture);
    assert_eq!(whole.get_pixel(560, 704), own.get_pixel(560, 704));
    assert_eq!(whole.get_pixel(704, 704).0, COLOURS[0].1);
    assert_eq!(whole.get_pixel(704, 640).0, [250, 0, 250]);
    // On the tile, which is as steep. The rules lay rock there, and the tile goes over it.
    assert_eq!(whole.get_pixel(200, 300).0, [7, 7, 7]);
    let size = own.dimensions();
    let words = crate::heightmap::read(Path::new(&out.heightmap.unwrap()), size).unwrap();
    let range = (out.minh.unwrap(), out.maxh.unwrap());
    let heights = crate::ground_pass::MapHeights::new(words.into_raw(), range, size);
    let materials = materials(&folder);
    let rules = crate::material_ground::Covered {
        materials: &materials,
        heights: Some(&heights),
    };
    let mut under = crate::ground_picture::Ground::new(own.clone().into());
    crate::ground_pass::Layer::draw(&rules, &mut under, &Cancel::default()).unwrap();
    let under = RgbImage::from_raw(size.0, size.1, under.pixels.to_vec()).unwrap();
    assert_eq!(under.get_pixel(200, 300).0, COLOURS[0].1);
    assert_eq!(under.get_pixel(560, 704), own.get_pixel(560, 704));
}

#[test]
fn a_rule_that_is_off_or_has_no_material_lays_nothing() {
    let folder = project();
    let own = picture(folder.join("texture.png"));
    let with = |change: &dyn Fn(&mut AutoGround)| {
        let mut all = materials(&folder);
        change(all.rules.as_mut().unwrap());
        all
    };
    // Deep under water, far from the shore.
    let deep = (20, 1000);
    let whole = picture(run(&folder, made(with(&|_| ()))).unwrap().maintexture);
    assert_eq!(whole.get_pixel(deep.0, deep.1).0, COLOURS[2].1);
    let dry = with(&|rules| rules.sea_bed.on = false);
    let dry = picture(run(&folder, made(dry)).unwrap().maintexture);
    assert_eq!(dry.get_pixel(deep.0, deep.1), own.get_pixel(deep.0, deep.1));
    assert!(dry.pixels().any(|pixel| pixel.0 == COLOURS[0].1));

    // With none that does anything, no file is written and the options are as before.
    fs::remove_file(folder.join(GROUND_FILE)).unwrap();
    fs::remove_file(folder.join(RECORD_FILE)).unwrap();
    let count = || fs::read_dir(&folder).unwrap().count();
    let before = count();
    let none = with(&|rules| {
        rules.sea_bed.on = false;
        rules.shore.material = Some("gone".into());
        rules.slopes.material = None;
    });
    let without = Made {
        materials: None,
        ..made(materials(&folder))
    };
    let without = format!("{:?}", run(&folder, without).unwrap());
    assert_eq!(format!("{:?}", run(&folder, made(none)).unwrap()), without);
    assert_eq!(count(), before);
}

#[test]
fn the_ground_is_written_again_when_the_heights_or_the_kept_off_squares_change() {
    let folder = project();
    let stamp = |all: &GroundMaterials| {
        run(&folder, made(all.clone())).unwrap();
        crate::file_stamp(folder.join(GROUND_FILE)).unwrap()
    };
    let mut all = materials(&folder);
    let first = stamp(&all);
    assert_eq!(stamp(&all), first);
    write_heights(&folder, |x, z| hill(z, x));
    let second = stamp(&all);
    assert_ne!(second, first);
    all.rules_off = kept_off(&folder, "0,1", square(1, |_, _, _| 9));
    let third = stamp(&all);
    assert_ne!(third, second);
    all.rules.as_mut().unwrap().slopes.to = 60.0;
    assert_ne!(stamp(&all), third);
}

#[test]
fn a_map_with_no_heightmap_is_level_at_its_min_height() {
    let folder = project();
    let run = |minh, maxh| {
        let opts = CompileOpts {
            heightmap: None,
            minh,
            maxh,
            ..opts()
        };
        prepare(opts, made(materials(&folder)), &folder, &Cancel::default())
    };
    let sea = picture(run(Some(-20.0), Some(50.0)).unwrap().maintexture);
    assert!(sea.pixels().all(|pixel| pixel.0 == COLOURS[2].1));
    let error = run(None, Some(50.0)).unwrap_err();
    assert!(error.contains("Min height"), "{error}");
}

#[test]
fn a_square_that_cannot_be_read_is_named() {
    let folder = project();
    let mut all = materials(&folder);
    all.rules_off.insert("0,1".into(), "0".repeat(64));
    let named = "Square 0,1 of the rules that are kept off:";
    let error = run(&folder, made(all.clone())).unwrap_err();
    assert!(error.starts_with(named), "{error}");
    all.rules_off.insert("0,1".into(), "../secret".into());
    let error = run(&folder, made(all)).unwrap_err();
    assert!(error.starts_with(named), "{error}");
}

#[test]
fn ground_detail_follows_the_rules_but_for_a_tile_and_under_paint() {
    let folder = project();
    let heights = written();
    let map = splat::Heights {
        w: 129,
        h: 129,
        elmos: heights.clone(),
    };
    let all = materials(&folder);
    let placed = tiles::placed(&folder, &[("flat", 512, 256, 0.0)]);
    let half = square(1, |_, _, _| 128);
    let held = painted(&folder, &["grass"], &[("1,1", half)]);
    let held = splat::Painted {
        order: held.order,
        squares: held.paint,
    };
    let detail = |materials, painted| {
        let over = splat::Over {
            rooms: None,
            tiles: Some(&placed),
            materials,
            painted,
            landforms: &[],
        };
        splat::distribution(&map, over).unwrap()
    };
    let land = detail(None, None);
    let found = detail(Some(&all), None);
    let with = detail(Some(&all), Some(&held));
    let near = waterline(&shore(64.0, 64.0), &heights, 129);
    let (mut rock, mut bare, mut mixed) = (0, 0, 0);
    for (x, y, pixel) in found.enumerate_pixels() {
        if (64..80).contains(&x) && (32..48).contains(&y) {
            assert_eq!(pixel, land.get_pixel(x, y), "{x}, {y}");
            continue;
        }
        let place = (f64::from(x * 8 + 4), f64::from(y * 8 + 4));
        let amounts = by_hand(&heights, &near, place);
        if amounts[0] == 1.0 {
            assert_eq!(pixel.0, [255, 0, 0, 0], "{x}, {y}");
            rock += 1;
        } else if amounts == [0.0; 3] {
            assert_eq!(pixel, land.get_pixel(x, y), "{x}, {y}");
            bare += 1;
        }
        if x > 64 && y > 64 && amounts == [0.0, 0.0, 1.0] {
            assert_eq!(with.get_pixel(x, y).0, [0, 0, 128, 127], "{x}, {y}");
            mixed += 1;
        }
    }
    assert!(
        rock > 100 && bare > 100 && mixed > 100,
        "{rock} {bare} {mixed}"
    );
}

#[test]
fn the_smaller_pictures_change_only_under_the_rules() {
    let folder = project();
    let opts = mip_levels::tests::given(&folder, opts());
    let out = run_with(&folder, opts.clone(), made(materials(&folder)));
    mip_levels::tests::follow_the_ground(&folder, &opts, &out);
}

fn run_with(folder: &Path, opts: CompileOpts, made: Made) -> CompileOpts {
    prepare(opts, made, folder, &Cancel::default()).unwrap()
}
