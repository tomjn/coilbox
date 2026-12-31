use std::fs;

use image::{imageops, Rgb, RgbImage};
use serde_json::{json, Value};

use super::*;
use crate::ground_pass::{GROUND_FILE, RECORD_FILE};
use crate::mip_levels::tests::nothing;
use crate::project::tests::png_header;
use crate::test_dir::temp_dir;
use crate::tile_ground::tests as tiles;
use crate::{minimap, prepare, Made};

/// The side of the test map in pixels.
const SIDE: u32 = 1024;

/// A project with ground from 0 to 100 elmos, two tiles, and `photo.png` of 40 by 24 pixels.
fn project() -> PathBuf {
    let folder = tiles::project();
    photo().save(folder.join("photo.png")).unwrap();
    folder
}

/// Every pixel is another colour, and there are more than a palette has.
fn photo() -> RgbImage {
    RgbImage::from_fn(40, 24, |x, y| Rgb([x as u8 * 6, y as u8 * 10, 90]))
}

fn patch(over: Value) -> Patch {
    let mut patch = json!({
        "id": "p", "name": "Crater", "picture": "photo.png",
        "x": 220, "z": 312, "sizeX": 40, "sizeZ": 24, "angle": 0, "blend": 0,
    });
    for (key, value) in over.as_object().unwrap() {
        patch[key] = value.clone();
    }
    serde_json::from_value(patch).unwrap()
}

fn placed(folder: &Path, patches: &[Patch]) -> Placed {
    Placed {
        folder: folder.to_string_lossy().into_owned(),
        patches: patches.to_vec(),
        paint: None,
        strokes: None,
        materials: Vec::new(),
        landforms: Vec::new(),
    }
}

fn try_run(opts: CompileOpts, placed: &Placed) -> Result<CompileOpts, String> {
    run_with(opts, placed, &Cancel::default())
}

fn run_with(opts: CompileOpts, placed: &Placed, cancel: &Cancel) -> Result<CompileOpts, String> {
    let made = Made {
        patches: Some(placed.clone()),
        ..nothing()
    };
    prepare(opts, made, Path::new(&placed.folder), cancel)
}

fn run(folder: &Path, patches: &[Patch]) -> RgbImage {
    let out = try_run(tiles::opts(), &placed(folder, patches)).unwrap();
    image::open(out.maintexture).unwrap().into_rgb8()
}

fn bare(folder: &Path) -> RgbImage {
    image::open(folder.join("texture.png")).unwrap().into_rgb8()
}

/// Checks that `picture` is on the ground at a corner, and the author's ground elsewhere.
#[track_caller]
fn is_only_at(folder: &Path, ground: &RgbImage, picture: &RgbImage, corner: (i64, i64)) {
    let mut want = bare(folder);
    imageops::replace(&mut want, picture, corner.0, corner.1);
    let mut pixels = ground.enumerate_pixels().zip(want.pixels());
    let wrong = pixels.find(|((_, _, found), want)| found != want);
    assert_eq!(wrong, None);
}

fn made(folder: &Path, patches: Option<Placed>) -> Made {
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

#[test]
fn without_a_patch_the_options_stay_as_they_are() {
    let folder = project();
    let run = |patches: Option<Placed>| {
        let made = made(&folder, patches);
        prepare(tiles::opts(), made, &folder, &Cancel::default()).unwrap()
    };
    let mut want = tiles::opts();
    let minimap = folder.join(minimap::WRITTEN_FILE);
    want.minimap = Some(minimap.to_string_lossy().into_owned());
    let want = format!("{want:?}");
    assert_eq!(format!("{:?}", run(None)), want);
    assert_eq!(format!("{:?}", run(Some(placed(&folder, &[])))), want);
    assert!(!folder.join(GROUND_FILE).exists());

    // With one the ground is another file, and once it is deleted all is as before.
    let with = run(Some(placed(&folder, &[patch(json!({}))])));
    assert_eq!(Path::new(&with.maintexture), folder.join(GROUND_FILE));
    assert_eq!(with.heightmap, tiles::opts().heightmap);
    assert_eq!((with.minh, with.maxh), (Some(0.0), Some(100.0)));
    assert_eq!(format!("{:?}", run(Some(placed(&folder, &[])))), want);
}

#[test]
fn a_patch_does_not_turn_no_clamp_on() {
    let folder = project();
    let mut opts = tiles::opts();
    opts.noclamp = false;
    let out = try_run(opts, &placed(&folder, &[patch(json!({}))])).unwrap();
    assert!(!out.noclamp);
    assert_eq!(out.th, Some(0.0));
}

#[test]
fn a_picture_at_its_own_size_is_copied_at_each_quarter_turn() {
    let folder = project();
    for mirror in [false, true] {
        let photo = if mirror {
            imageops::flip_horizontal(&photo())
        } else {
            photo()
        };
        for (angle, want) in [
            (0, photo.clone()),
            (90, imageops::rotate90(&photo)),
            (180, imageops::rotate180(&photo)),
            (270, imageops::rotate270(&photo)),
            (-90, imageops::rotate270(&photo)),
        ] {
            let patch = patch(json!({ "angle": angle, "mirror": mirror }));
            let corner = (
                220 - i64::from(want.width()) / 2,
                312 - i64::from(want.height()) / 2,
            );
            is_only_at(&folder, &run(&folder, &[patch]), &want, corner);
        }
    }
}

#[test]
fn a_resized_and_turned_picture_is_where_it_lies() {
    let folder = project();
    RgbImage::from_fn(300, 100, |x, _| {
        Rgb(if x < 150 { [250, 0, 0] } else { [0, 0, 250] })
    })
    .save(folder.join("halves.png"))
    .unwrap();
    // 100 by 50 and turned 30 degrees, so its east end points down.
    let lies = json!({
        "picture": "halves.png", "x": 500, "z": 500, "sizeX": 100, "sizeZ": 50, "angle": 30,
    });
    let ground = run(&folder, &[patch(lies)]);
    let bare = bare(&folder);
    let (sin, cos) = 30f64.to_radians().sin_cos();
    let at = |across: f64, down: f64| {
        let x = 500.0 + across * cos - down * sin;
        let z = 500.0 + across * sin + down * cos;
        (x as u32, z as u32)
    };
    for down in [-23.0, 0.0, 23.0] {
        for (across, want) in [(-47.0, [250, 0, 0]), (47.0, [0, 0, 250])] {
            let (x, z) = at(across, down);
            assert_eq!(ground.get_pixel(x, z).0, want, "{across}, {down}");
        }
        for across in [-53.0, 53.0] {
            let (x, z) = at(across, down);
            assert_eq!(ground.get_pixel(x, z), bare.get_pixel(x, z));
        }
    }
}

#[test]
fn a_patch_fades_into_the_ground_over_its_blend_width() {
    let folder = project();
    RgbImage::from_pixel(1024, 1024, Rgb([0; 3]))
        .save(folder.join("texture.png"))
        .unwrap();
    RgbImage::from_pixel(100, 100, Rgb([200; 3]))
        .save(folder.join("white.png"))
        .unwrap();
    let ground = |blend: f64| {
        let lies = json!({
            "picture": "white.png", "x": 550, "z": 550, "sizeX": 100, "sizeZ": 100, "blend": blend,
        });
        run(&folder, &[patch(lies)])
    };
    let wide = ground(32.0);
    // Half way in the fade is half of it.
    let half = i32::from(wide.get_pixel(516, 550)[0]);
    assert!((half - 100).abs() <= 6, "{half}");
    assert!(wide.get_pixel(500, 550)[0] < 3);
    assert_eq!(wide.get_pixel(532, 550)[0], 200);
    assert_eq!(wide.get_pixel(499, 550)[0], 0);
    assert_eq!(ground(0.0).get_pixel(500, 550)[0], 200);
    // It stops at the middle.
    assert!(ground(5000.0).get_pixel(550, 550)[0] >= 199);
}

#[test]
fn a_clear_pixel_keeps_the_ground_and_gives_it_no_colour() {
    let folder = project();
    RgbaImage::from_fn(40, 24, |x, _| {
        Rgba(if x < 20 {
            [255, 0, 255, 0]
        } else {
            [9, 8, 7, 255]
        })
    })
    .save(folder.join("cut.png"))
    .unwrap();
    let exact = run(&folder, &[patch(json!({ "picture": "cut.png" }))]);
    let bare = bare(&folder);
    assert_eq!(exact.get_pixel(210, 312), bare.get_pixel(210, 312));
    assert_eq!(exact.get_pixel(230, 312).0, [9, 8, 7]);

    // Twice as large, the pixels between the two are of the solid one's colour.
    let large = json!({ "picture": "cut.png", "sizeX": 80, "sizeZ": 48 });
    let large = run(&folder, &[patch(large)]);
    for x in 180..260 {
        let (found, under) = (large.get_pixel(x, 312), bare.get_pixel(x, 312));
        let between = |n: usize, own: u8| {
            let (low, high) = (own.min(under[n]), own.max(under[n]));
            (low..=high).contains(&found[n])
        };
        assert!(between(0, 9) && between(1, 8) && between(2, 7), "{x}");
    }
}

#[test]
fn the_later_of_two_patches_shows() {
    let folder = project();
    RgbImage::from_pixel(40, 24, Rgb([1, 2, 3]))
        .save(folder.join("plain.png"))
        .unwrap();
    let (photo, plain) = (patch(json!({})), patch(json!({ "picture": "plain.png" })));
    let middle = |patches: &[Patch]| run(&folder, patches).get_pixel(220, 312).0;
    assert_eq!(middle(&[photo.clone(), plain.clone()]), [1, 2, 3]);
    assert_eq!(middle(&[plain, photo]), [120, 120, 90]);
}

#[test]
fn a_patch_over_the_edge_of_the_map_is_cut_there() {
    let folder = project();
    let edge = i64::from(SIDE);
    for (x, z) in [(0, 500), (edge, 500), (500, 0), (500, edge), (0, 0)] {
        let ground = run(&folder, &[patch(json!({ "x": x, "z": z }))]);
        is_only_at(&folder, &ground, &photo(), (x - 20, z - 12));
    }
    for (x, z) in [
        (-500, 500),
        (edge + 21, 500),
        (500, -12),
        (5, 1_000_000_000),
    ] {
        let ground = run(&folder, &[patch(json!({ "x": x, "z": z }))]);
        assert!(ground == bare(&folder), "{x}, {z}");
    }
}

#[test]
fn a_patch_far_larger_than_the_map_shows_the_part_that_is_on_it() {
    let folder = project();
    let huge = json!({ "x": 512, "z": 512, "sizeX": 1e8, "sizeZ": 1e8, "blend": 32,
        "heights": "photo.png", "low": 10, "high": 20 });
    let ground = run(&folder, &[patch(huge)]);
    // The middle of the picture is between four of its pixels.
    let near = |at: u8, want: u8| at.abs_diff(want) <= 1;
    assert!(ground
        .pixels()
        .all(|Rgb([r, g, b])| near(*r, 117) && near(*g, 115) && near(*b, 90)));
}

#[test]
fn a_patch_covers_a_tile_and_does_not_write_its_heights_again() {
    let folder = project();
    let run = |x: u32| {
        let patches = placed(&folder, &[patch(json!({ "x": x }))]);
        let made = Made {
            tiles: Some(tiles::placed(&folder, &[("flat", 128, 256, 0.0)])),
            ..made(&folder, Some(patches))
        };
        let out = prepare(tiles::opts(), made, &folder, &Cancel::default()).unwrap();
        image::open(out.maintexture).unwrap().into_rgb8()
    };
    let first = run(220);
    assert_eq!(first.get_pixel(220, 312).0, [120, 120, 90]);
    assert_eq!(first.get_pixel(140, 270)[0], 202);
    let stamp = || crate::file_stamp(folder.join(crate::tile_ground::HEIGHT_FILE)).unwrap();
    let before = stamp();
    let moved = run(180);
    assert_eq!(moved.get_pixel(180, 312).0, [120, 120, 90]);
    assert_eq!(moved.get_pixel(240, 312)[0], 202);
    assert_eq!(before, stamp());
}

fn paint() -> Paint {
    let paint = json!({ "cover": 0.4, "tint": [0.0, 28.0, 92.0], "light": [0.9, 1.0, 1.1] });
    serde_json::from_value(paint).unwrap()
}

#[test]
fn a_patch_under_a_painted_sea_shows_its_own_colours() {
    let folder = project();
    // The ground goes from 60 below the water in the west to 40 above it in the east.
    Words::from_fn(129, 129, |x, _| image::Luma([(x * 65535 / 128) as u16]))
        .save(folder.join("heightmap.png"))
        .unwrap();
    RgbImage::from_fn(900, 40, |x, _| Rgb([60 + (x % 60) as u8, 90, 110]))
        .save(folder.join("coast.png"))
        .unwrap();
    let mut opts = tiles::opts();
    (opts.minh, opts.maxh) = (Some(-60.0), Some(40.0));
    let coast = json!({ "picture": "coast.png", "x": 500, "z": 500, "sizeX": 900, "sizeZ": 40 });
    let mut placed = placed(&folder, &[patch(coast)]);
    placed.paint = Some(paint());
    let out = try_run(opts, &placed).unwrap();
    let ground = image::open(out.maintexture).unwrap().into_rgb8();
    let depth = |x: u32| 60.0 - f64::from(x) / 1024.0 * 100.0;
    let (mut wet, mut dry) = (0, 0);
    for x in 50..950 {
        let want = [60 + ((x - 50) % 60) as u8, 90, 110];
        let found = ground.get_pixel(x, 500).0;
        // At the water's edge itself, the heights are a step of the file off.
        if depth(x) < -0.1 {
            assert_eq!(found, want, "{x}");
            dry += 1;
        } else if depth(x) > 0.1 {
            let shown = paint().shown(Shows::Sea, depth(x) as f32, found);
            for (shown, want) in shown.into_iter().zip(want) {
                assert!(shown.abs_diff(want) <= 2, "{x}: {shown} is not {want}");
            }
            wet += 1;
        }
    }
    assert!(wet > 500 && dry > 300);
    let bare = bare(&folder);
    assert_eq!(ground.get_pixel(20, 500), bare.get_pixel(20, 500));
    assert_eq!(ground.get_pixel(300, 540), bare.get_pixel(300, 540));
}

#[test]
fn a_solid_patch_closes_a_hole_and_a_faint_one_does_not() {
    let folder = project();
    RgbaImage::from_fn(SIDE, SIDE, |x, _| {
        Rgba([10, 20, 30, if x < 512 { 0 } else { 255 }])
    })
    .save(folder.join("texture.png"))
    .unwrap();
    RgbaImage::from_fn(60, 20, |x, _| {
        Rgba([200, 100, 50, [255, 100, 0][x as usize / 20]])
    })
    .save(folder.join("steps.png"))
    .unwrap();
    let steps = json!({ "picture": "steps.png", "x": 230, "z": 110, "sizeX": 60, "sizeZ": 20 });
    let out = try_run(tiles::opts(), &placed(&folder, &[patch(steps)])).unwrap();
    let ground = image::open(out.maintexture).unwrap().into_rgba8();
    assert_eq!(ground.get_pixel(205, 110).0, [200, 100, 50, 255]);
    for x in [230, 250, 400] {
        assert_eq!(ground.get_pixel(x, 110)[3], 0, "{x}");
    }
    assert_eq!(ground.get_pixel(700, 110).0, [10, 20, 30, 255]);
}

#[test]
fn only_whole_blocks_of_a_patch_with_few_colours_are_fitted() {
    let folder = project();
    let speckle = |x: u32, y: u32| match (x * 7 + y * 5) % 4 {
        0 => [90, 120, 40],
        1 => [60, 110, 70],
        2 => [120, 90, 30],
        _ => [70, 80, 90],
    };
    let art = RgbImage::from_fn(42, 26, |x, y| Rgb(speckle(x, y)));
    art.save(folder.join("photo.png")).unwrap();
    // The corner is on the second pixel of a block.
    let lies = json!({ "x": 201 + 21, "z": 301 + 13, "sizeX": 42, "sizeZ": 26 });
    let ground = run(&folder, &[patch(lies)]);

    let mut want = bare(&folder);
    imageops::replace(&mut want, &art, 201, 301);
    let whole = imageops::crop_imm(&want, 204, 304, 36, 20).to_image();
    let mut fitted = whole.clone();
    coilbox_ta::fit_blocks(&mut fitted, 36, 3);
    assert!(fitted != whole);
    imageops::replace(&mut want, &fitted, 204, 304);
    assert!(ground == want);
}

#[test]
fn a_patch_that_cannot_be_used_stops_with_its_name() {
    let folder = project();
    png_header(&folder.join("huge.png"), 32768, 32768);
    fs::write(folder.join("text.png"), "no picture").unwrap();
    let outside = temp_dir("patch-outside");
    photo().save(outside.join("photo.png")).unwrap();
    let name = outside.file_name().unwrap().to_string_lossy();
    let away = format!("../{name}/photo.png");
    let not_inside = "is not in the project's folder";
    let not_right = "its place or size cannot be used";
    for (over, why) in [
        (json!({ "picture": away }), not_inside),
        (json!({ "picture": "/photo.png" }), not_inside),
        (json!({ "picture": "gone.png" }), "could not read"),
        (json!({ "picture": "text.png" }), "could not read"),
        (
            json!({ "picture": "huge.png" }),
            "32768 × 32768px, which is too large",
        ),
        (json!({ "sizeX": 0 }), not_right),
        (json!({ "blend": -1 }), not_right),
    ] {
        let e = try_run(tiles::opts(), &placed(&folder, &[patch(over)])).unwrap_err();
        assert!(
            e.starts_with("Patch \"Crater\": ") && e.contains(why),
            "{e}"
        );
    }
    assert!(!folder.join(GROUND_FILE).exists());
}

#[test]
fn the_ground_with_patches_is_not_taken_for_the_authors() {
    let folder = project();
    run(&folder, &[patch(json!({}))]);
    let mut opts = tiles::opts();
    opts.maintexture = GROUND_FILE.to_string();
    let made = Made {
        tiles: Some(tiles::placed(&folder, &[("flat", 0, 0, 0.0)])),
        ..made(&folder, Some(placed(&folder, &[patch(json!({}))])))
    };
    let e = prepare(opts, made, &folder, &Cancel::default()).unwrap_err();
    assert!(e.contains("Choose your own file"), "{e}");
}

#[test]
fn the_file_is_written_again_only_for_a_change() {
    let folder = project();
    let path = folder.join(GROUND_FILE);
    let record = folder.join(RECORD_FILE);
    // What the record is made from says whether a run found something new. The stamp of the
    // file itself is new with each write.
    let written = |placed: &Placed| {
        let before = fs::read(&record).ok();
        try_run(tiles::opts(), placed).unwrap();
        before != fs::read(&record).ok()
    };
    let first = placed(&folder, &[patch(json!({}))]);
    assert!(written(&first));
    assert!(!written(&first));
    let turned = placed(&folder, &[patch(json!({ "angle": 10 }))]);
    assert!(written(&turned));
    assert!(written(&first));
    imageops::flip_vertical(&photo())
        .save(folder.join("photo.png"))
        .unwrap();
    assert!(written(&first));
    let mut painted = first.clone();
    painted.paint = Some(paint());
    assert!(written(&painted));
    assert!(!written(&painted));
    // One that something else changed is put right.
    fs::write(&path, "no picture").unwrap();
    assert!(written(&painted));
    assert!(image::open(&path).is_ok());
}

#[test]
fn a_cancelled_run_leaves_the_file_as_it_was() {
    let folder = project();
    run(&folder, &[patch(json!({}))]);
    let before = fs::read(folder.join(GROUND_FILE)).unwrap();
    let cancel = Cancel::default();
    cancel.0.store(true, std::sync::atomic::Ordering::SeqCst);
    let turned = placed(&folder, &[patch(json!({ "angle": 10 }))]);
    assert!(run_with(tiles::opts(), &turned, &cancel).is_err());
    assert!(fs::read(folder.join(GROUND_FILE)).unwrap() == before);
}

#[test]
fn a_picture_larger_than_the_ground_still_compiles() {
    let folder = project();
    RgbImage::from_pixel(1500, 1100, Rgb([7, 8, 9]))
        .save(folder.join("large.png"))
        .unwrap();
    let large = json!({ "picture": "large.png", "sizeX": 150, "sizeZ": 110 });
    let ground = run(&folder, &[patch(large)]);
    assert_eq!(ground.get_pixel(220, 312).0, [7, 8, 9]);
    assert_eq!(
        ground.get_pixel(300, 312),
        bare(&folder).get_pixel(300, 312)
    );
}
