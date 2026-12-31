use std::fs;

use image::{ImageBuffer, Luma, Rgb, RgbImage, Rgba, RgbaImage};
use serde_json::{json, Value};

use super::*;
use crate::ground_paint::tests as paint;
use crate::ground_pass::GROUND_FILE;
use crate::mip_levels::{self, tests::nothing};
use crate::sidecar::CompileOpts;
use crate::test_dir::temp_dir;
use crate::tile_ground::tests as tiles;
use crate::{prepare, Made};

#[path = "cell_tests.rs"]
mod cells;

/// The side of the test map in pixels.
const SIDE: u32 = 1024;

/// A picture with another colour in each pixel.
fn picture(width: u32, height: u32) -> RgbImage {
    RgbImage::from_fn(width, height, |x, y| {
        Rgb([(x * 200 / width) as u8, (y * 200 / height) as u8, 70])
    })
}

/// A project with `picture` as `.materials/m.png`.
fn project(picture: &RgbImage) -> PathBuf {
    let folder = tiles::project();
    fs::create_dir(folder.join(".materials")).unwrap();
    picture.save(folder.join(".materials/m.png")).unwrap();
    folder
}

fn materials(folder: &Path, tile_size: f64, angle: f64) -> GroundMaterials {
    let material = json!({
        "id": "clay", "picture": ".materials/m.png", "tileSize": tile_size, "angle": angle,
        "detail": "ground",
    });
    let all = json!({ "folder": folder, "list": [material], "cover": "clay" });
    serde_json::from_value(all).unwrap()
}

fn run(folder: &Path, materials: &GroundMaterials) -> Result<CompileOpts, String> {
    run_with(tiles::opts(), folder, materials)
}

fn run_with(
    opts: CompileOpts,
    folder: &Path,
    materials: &GroundMaterials,
) -> Result<CompileOpts, String> {
    let made = Made {
        materials: Some(materials.clone()),
        ..nothing()
    };
    prepare(opts, made, folder, &Cancel::default())
}

fn covered(picture: &RgbImage, tile_size: f64, angle: f64) -> RgbImage {
    let folder = project(picture);
    let out = run(&folder, &materials(&folder, tile_size, angle)).unwrap();
    image::open(out.maintexture).unwrap().into_rgb8()
}

/// Checks each pixel of the ground against `want`, the colour at its column and row.
#[track_caller]
fn is(ground: &RgbImage, want: impl Fn(u32, u32) -> Rgb<u8>) {
    let wrong = ground
        .enumerate_pixels()
        .find(|&(x, y, found)| *found != want(x, y));
    assert_eq!(wrong.map(|(x, y, found)| (x, y, found, want(x, y))), None);
}

#[test]
fn a_picture_at_its_own_size_is_copied_pixel_by_pixel() {
    let own = picture(64, 64);
    is(&covered(&own, 64.0, 0.0), |x, y| {
        *own.get_pixel(x % 64, y % 64)
    });
    // Clockwise, so that its north is in the east.
    is(&covered(&own, 64.0, 90.0), |x, y| {
        *own.get_pixel(y % 64, 63 - x % 64)
    });
    is(&covered(&own, 64.0, -180.0), |x, y| {
        *own.get_pixel(63 - x % 64, 63 - y % 64)
    });
}

#[test]
fn a_picture_that_is_not_square_keeps_its_shape() {
    let own = picture(100, 40);
    is(&covered(&own, 100.0, 0.0), |x, y| {
        *own.get_pixel(x % 100, y % 40)
    });
}

#[test]
fn a_picture_with_more_pixels_than_elmos_is_made_smaller_first() {
    let own = picture(64, 32);
    let small = RgbImage::from_fn(32, 16, |x, y| {
        let sum = |c: usize| -> u32 {
            let four = [(0, 0), (1, 0), (0, 1), (1, 1)];
            let four = four.map(|(i, j)| own.get_pixel(x * 2 + i, y * 2 + j)[c]);
            four.into_iter().map(u32::from).sum()
        };
        Rgb([0, 1, 2].map(|c| ((sum(c) + 2) / 4) as u8))
    });
    is(&covered(&own, 32.0, 0.0), |x, y| {
        *small.get_pixel(x % 32, y % 16)
    });
    // Three pixels to two, so the middle one counts for both by half.
    let three = RgbImage::from_fn(3, 3, |x, _| Rgb([[30, 60, 150][x as usize], 0, 9]));
    let two = mean(&three, (2, 2));
    assert_eq!(two.get_pixel(0, 1).0, [40, 0, 9]);
    assert_eq!(two.get_pixel(1, 0).0, [120, 0, 9]);
}

#[test]
fn a_larger_picture_is_mixed_across_its_edges() {
    let own = RgbImage::from_fn(2, 2, |x, _| Rgb([[0, 200][x as usize], 0, 0]));
    // Each pixel is 4 elmos, with its own colour in the middle.
    let want = [75, 25, 25, 75, 125, 175, 175, 125];
    is(&covered(&own, 8.0, 0.0), |x, _| {
        Rgb([want[x as usize % 8], 0, 0])
    });
}

#[test]
fn a_part_of_the_map_has_the_same_ground_as_the_whole() {
    let whole = covered(&picture(50, 30), 77.0, 30.0);
    let folder = project(&picture(50, 30));
    let mut part = Ground {
        size: (256, 128),
        map: (SIDE, SIDE),
        corner: (3, 5),
        channels: 3,
        pixels: vec![0; 256 * 128 * 3].into(),
    };
    let materials = materials(&folder, 77.0, 30.0);
    materials.lay(&mut part, &[], &Cancel::default()).unwrap();
    let part = RgbImage::from_raw(256, 128, part.pixels.into_vec()).unwrap();
    is(&part, |x, y| *whole.get_pixel(x + 3 * 128, y + 5 * 128));
}

#[test]
fn a_hole_in_the_authors_ground_stays() {
    let own = picture(64, 64);
    let folder = project(&own);
    let texture = RgbaImage::from_fn(SIDE, SIDE, |x, _| {
        Rgba([1, 2, 3, if x < 500 { 0 } else { 255 }])
    });
    texture.save(folder.join("texture.png")).unwrap();
    let out = run(&folder, &materials(&folder, 64.0, 0.0)).unwrap();
    let ground = image::open(out.maintexture).unwrap().into_rgba8();
    assert_eq!(ground.get_pixel(499, 7).0, [1, 2, 3, 0]);
    let [red, green, blue] = own.get_pixel(500 % 64, 7).0;
    assert_eq!(ground.get_pixel(500, 7).0, [red, green, blue, 255]);
}

fn made(over: impl FnOnce(&mut Made)) -> Made {
    let mut made = Made {
        metal_image: None,
        vent_mark: None,
        height_convert: None,
        tiles: None,
        patches: None,
        materials: None,
        look: None,
        rooms: None,
    };
    over(&mut made);
    made
}

#[test]
fn tiles_and_patches_go_over_the_material() {
    let own = picture(64, 64);
    let folder = project(&own);
    RgbImage::from_pixel(40, 40, Rgb([250, 0, 250]))
        .save(folder.join("photo.png"))
        .unwrap();
    let patch = json!({
        "id": "p", "name": "Photo", "picture": "photo.png", "x": 600, "z": 600,
        "sizeX": 40, "sizeZ": 40, "angle": 0, "blend": 0,
    });
    let patches: Value = json!({ "folder": folder, "patches": [patch] });
    let run = |cover: bool| {
        let made = made(|made| {
            made.tiles = Some(tiles::placed(&folder, &[("flat", 128, 256, 0.0)]));
            made.patches = Some(serde_json::from_value(patches.clone()).unwrap());
            made.materials = cover.then(|| materials(&folder, 64.0, 0.0));
        });
        let out = prepare(tiles::opts(), made, &folder, &Cancel::default()).unwrap();
        image::open(out.maintexture).unwrap().into_rgb8()
    };
    let (bare, ground) = (run(false), run(true));
    is(&ground, |x, y| {
        let tile = (128..256).contains(&x) && (256..384).contains(&y);
        let patch = (580..620).contains(&x) && (580..620).contains(&y);
        if tile || patch {
            *bare.get_pixel(x, y)
        } else {
            *own.get_pixel(x % 64, y % 64)
        }
    });
}

#[test]
fn a_map_without_a_cover_is_as_before() {
    let folder = project(&picture(64, 64));
    let names = || {
        let mut names: Vec<_> = fs::read_dir(&folder)
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        names.sort();
        names
    };
    let run = |materials| {
        let made = made(|made| made.materials = materials);
        let out = prepare(tiles::opts(), made, &folder, &Cancel::default()).unwrap();
        format!("{out:?}")
    };
    let before = run(None);
    let files = names();
    let with = |cover: Option<&str>| {
        let mut all = materials(&folder, 64.0, 0.0);
        all.cover = cover.map(str::to_string);
        Some(all)
    };
    assert_eq!(run(with(None)), before);
    assert_eq!(run(with(Some("not in the list"))), before);
    assert_eq!(names(), files);
}

#[test]
fn a_cover_keeps_the_authors_threshold() {
    let folder = project(&picture(64, 64));
    let materials = materials(&folder, 64.0, 0.0);
    let mut opts = tiles::opts();
    let run = |opts| run_with(opts, &folder, &materials).unwrap();
    assert_eq!(run(opts.clone()).th, Some(0.0));
    opts.th = Some(0.7);
    assert_eq!(run(opts).th, Some(0.7));
}

#[test]
fn ground_with_tones_is_compared_with_fewer_squares() {
    let folder = project(&picture(64, 64));
    let mut materials = materials(&folder, 64.0, 0.0);
    let mut opts = tiles::opts();
    let count =
        |opts, materials: &GroundMaterials| run_with(opts, &folder, materials).unwrap().ccount;
    assert_eq!(count(opts.clone(), &materials), None);
    materials.list[0].tones = Some([[1.0; 3]; 3]);
    assert_eq!(count(opts.clone(), &materials), Some(8));
    opts.ccount = Some(20);
    assert_eq!(count(opts, &materials), Some(20));
}

#[test]
fn the_ground_is_written_again_only_after_a_change() {
    let folder = project(&picture(64, 64));
    let stamp = || crate::file_stamp(folder.join(GROUND_FILE)).unwrap();
    let mut all = materials(&folder, 64.0, 0.0);
    run(&folder, &all).unwrap();
    let first = stamp();
    run(&folder, &all).unwrap();
    assert_eq!(stamp(), first);
    all.list[0].angle = 30.0;
    run(&folder, &all).unwrap();
    let second = stamp();
    assert_ne!(second, first);
    picture(32, 32)
        .save(folder.join(".materials/m.png"))
        .unwrap();
    run(&folder, &all).unwrap();
    let third = stamp();
    assert_ne!(third, second);
    fs::write(folder.join(GROUND_FILE), "painted over").unwrap();
    run(&folder, &all).unwrap();
    assert!(image::open(folder.join(GROUND_FILE)).is_ok());
}

#[test]
fn a_material_that_cannot_be_used_stops_and_is_named() {
    let folder = project(&picture(64, 64));
    let fails = |change: &dyn Fn(&mut GroundMaterials)| {
        let mut all = materials(&folder, 64.0, 0.0);
        change(&mut all);
        let error = run(&folder, &all).unwrap_err();
        assert!(error.contains("\"clay\""), "{error}");
        error
    };
    fails(&|all| all.list[0].tile_size = 0.0);
    fails(&|all| all.list[0].tile_size = f64::NAN);
    let outside = temp_dir("materials-outside");
    picture(8, 8).save(outside.join("m.png")).unwrap();
    let path = outside.join("m.png").to_string_lossy().into_owned();
    fails(&|all| all.list[0].picture = path.clone());
    fails(&|all| all.list[0].picture = "../m.png".into());
    fs::remove_file(folder.join(".materials/m.png")).unwrap();
    assert!(fails(&|_| ()).contains("m.png"));
}

#[test]
fn the_file_that_is_written_is_refused_as_the_authors_own() {
    let folder = project(&picture(64, 64));
    let materials = materials(&folder, 64.0, 0.0);
    run(&folder, &materials).unwrap();
    let mut opts = tiles::opts();
    opts.maintexture = GROUND_FILE.into();
    let made = made(|made| made.materials = Some(materials));
    let error = prepare(opts, made, &folder, &Cancel::default()).unwrap_err();
    assert!(error.contains(GROUND_FILE), "{error}");
}

#[test]
fn the_smaller_pictures_of_a_covered_map_are_left_to_mapcompile() {
    let folder = project(&picture(64, 64));
    let opts = mip_levels::tests::given(&folder, tiles::opts());
    let made = made(|made| made.materials = Some(materials(&folder, 64.0, 0.0)));
    let out = prepare(opts, made, &folder, &Cancel::default()).unwrap();
    assert_eq!((out.mip1, out.mip2, out.mip3), (None, None, None));
}

/// Writes a wall to the project that faces north west, from 700 to 850 elmos east and south
/// of the corner of the map taken together. The rest of the map is level.
fn write_slanted_wall(folder: &Path) {
    // The map of `tiles::opts` is 100 elmos high.
    let word = |sum: u32| (sum * 8).clamp(700, 850).abs_diff(700) * 65535 / 200;
    ImageBuffer::<Luma<u16>, Vec<u16>>::from_fn(SIDE / 8 + 1, SIDE / 8 + 1, |x, z| {
        Luma([word(x + z) as u16])
    })
    .save(folder.join("heightmap.png"))
    .unwrap();
}

/// Checks that a picture lies as it does at 45 degrees on that wall and as at 0 elsewhere. The
/// sides of the map are left out, and so are the 8 elmos on both sides of an edge of the wall.
#[track_caller]
fn is_turned_on_the_wall(ground: &RgbImage, own: &RgbImage) {
    let (straight, turned) = (covered(own, 64.0, 0.0), covered(own, 64.0, 45.0));
    let inside = 60..SIDE - 60;
    is(ground, |x, y| {
        let near = [700, 850].iter().any(|&at| (x + y).abs_diff(at) <= 8);
        if near || !inside.contains(&x) || !inside.contains(&y) {
            *ground.get_pixel(x, y)
        } else if (700..850).contains(&(x + y)) {
            *turned.get_pixel(x, y)
        } else {
            *straight.get_pixel(x, y)
        }
    });
}

#[test]
fn a_material_that_turns_is_turned_on_a_slanted_wall_alone() {
    let own = picture(64, 64);
    let folder = project(&own);
    let mut all = materials(&folder, 64.0, 0.0);
    all.list[0].turns = true;
    let ground = |all: &GroundMaterials| {
        let out = run(&folder, all).unwrap();
        image::open(out.maintexture).unwrap().into_rgb8()
    };
    ground(&all);
    // The ground is drawn again for a wall that was not there.
    write_slanted_wall(&folder);
    is_turned_on_the_wall(&ground(&all), &own);
    all.list[0].turns = false;
    assert!(ground(&all) == covered(&own, 64.0, 0.0));
}

#[test]
fn paint_of_a_material_that_turns_is_turned_too() {
    let own = picture(64, 64);
    let folder = project(&own);
    write_slanted_wall(&folder);
    let whole = |_: usize, _: usize, _: usize| 255;
    let keys = ["0,0", "1,0", "0,1", "1,1"];
    let squares = keys.map(|key| (key, paint::square(1, whole)));
    let mut placed = paint::placed(&folder, paint::painted(&folder, &["clay"], &squares));
    let mut clay = materials(&folder, 64.0, 0.0).list;
    clay[0].turns = true;
    placed.materials = clay;
    let out = paint::apply(&placed, tiles::opts()).unwrap();
    let ground = image::open(out.maintexture).unwrap().into_rgb8();
    is_turned_on_the_wall(&ground, &own);
}
