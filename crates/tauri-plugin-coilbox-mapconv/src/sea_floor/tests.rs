use std::fs;
use std::path::Path;

use image::{DynamicImage, GrayImage, ImageBuffer, Luma, Rgb, RgbImage, Rgba, RgbaImage};
use serde_json::{json, Value};

use super::*;
use crate::ground_pass::{GROUND_FILE, RECORD_FILE};
use crate::heightmap::Words;
use crate::mip_levels;
use crate::sidecar::CompileOpts;
use crate::ta_water::tests::drawn_in;
use crate::ta_water::Water;
use crate::tile_ground::height_of;
use crate::tile_ground::tests::{add, give_sea, opts, placed, project};
use crate::{prepare, Made};

/// The side of the test map in pixels.
const SIDE: u32 = 1024;
/// The author's ground goes up from 50 under the water.
const RANGE: (f64, f64) = (-50.0, 50.0);

/// The colour, tint, base and alpha of worlds in `worlds.ts`.
type World = (Kind, [u8; 3], [f32; 3], [f32; 3], f32);
const BARATHRUM: World = (
    Kind::Lava,
    [178, 28, 0],
    [21.6666, 0.0, 0.0],
    [1.4977, 1.5371, 1.5371],
    1.1,
);
const HYDROSS: World = (
    Kind::Water,
    [40, 81, 231],
    [0.0, 0.0, 193.2353],
    [1.8398, 1.8398, 1.3161],
    2.4,
);
const WORLDS: [World; 8] = [
    BARATHRUM,
    HYDROSS,
    // Core Prime, Temblor, acid, Gelidus, Destral II and Empyrrean.
    (
        Kind::Water,
        [7, 18, 8],
        [0.0, 0.0, 10.5263],
        [1.9585, 1.9585, 0.9666],
        2.8,
    ),
    (
        Kind::Cloud,
        [219, 239, 254],
        [121.6666, 212.1428, 254.9999],
        [1.3573, 1.2511, 1.2143],
        1.1,
    ),
    (
        Kind::Water,
        [4, 49, 34],
        [0.0, 14.5455, 61.3636],
        [2.1684, 1.8873, 0.4474],
        3.4,
    ),
    (
        Kind::Water,
        [40, 76, 225],
        [0.0, 0.0, 177.8572],
        [1.8681, 1.8681, 1.3511],
        2.5,
    ),
    (
        Kind::Water,
        [25, 25, 49],
        [0.0, 23.8889, 79.1667],
        [2.3352, 1.2804, 0.5166],
        3.8,
    ),
    (
        Kind::Water,
        [46, 83, 227],
        [0.0, 0.0, 214.375],
        [1.7857, 1.7857, 1.2464],
        2.2,
    ),
];

/// As `seaFloorOf` in `seaFloor.ts` has it.
pub(crate) fn sea_json((kind, colour, tint, base, alpha): World) -> Value {
    let light = base.map(|part| part * 210.0 / 255.0);
    json!({
        "kind": kind, "colour": colour,
        "paint": { "cover": 0.1 + 0.1 * alpha, "tint": tint, "light": light },
    })
}

pub(crate) fn lava() -> SeaFloor {
    serde_json::from_value(sea_json(BARATHRUM)).unwrap()
}

/// What is put on the ground of the test project.
#[derive(Default)]
struct Put<'a> {
    tiles: &'a [(&'a str, i32, i32, f64)],
    blend: u32,
    patches: Value,
    sea: Option<SeaFloor>,
}

fn try_compile(
    folder: &Path,
    put: &Put,
    change: impl FnOnce(&mut Made),
) -> Result<CompileOpts, String> {
    // The page sends what the water is painted for with the switch off too.
    let paint = lava().paint;
    let mut tiles = placed(folder, put.tiles);
    tiles.paint = Some(paint.clone());
    tiles.blend = put.blend;
    let patches = put.patches.is_array().then(|| {
        let patches = json!({ "folder": folder, "patches": put.patches, "paint": paint });
        serde_json::from_value(patches).unwrap()
    });
    let look = json!({
        "folder": folder, "planet": "lava", "water": { "lava": false }, "ownGround": true,
        "seaFloor": put.sea,
    });
    let mut made = Made {
        rooms: None,
        materials: None,
        metal_image: None,
        vent_mark: None,
        height_convert: None,
        tiles: Some(tiles),
        patches,
        look: Some(serde_json::from_value(look).unwrap()),
    };
    change(&mut made);
    let mut given = opts();
    (given.minh, given.maxh) = (Some(RANGE.0), Some(RANGE.1));
    prepare(given, made, folder, &Cancel::default())
}

struct Written {
    ground: RgbImage,
    words: Words,
    range: (f64, f64),
}

impl Written {
    fn of(folder: &Path, opts: &CompileOpts) -> Self {
        let open = |path: &str| image::open(folder.join(path)).unwrap();
        Self {
            ground: open(&opts.maintexture).into_rgb8(),
            words: open(opts.heightmap.as_ref().unwrap()).into_luma16(),
            range: opts.minh.zip(opts.maxh).unwrap(),
        }
    }

    /// How deep a pixel is, or less than 0 for one on land.
    fn depth(&self, x: u32, y: u32) -> f32 {
        let sample = |x, z| height_of(self.words.get_pixel(x, z)[0], self.range);
        let (west, north) = (x / 8, y / 8);
        let (across, down) = (f64::from(x % 8) / 8.0, f64::from(y % 8) / 8.0);
        let row = |z| sample(west, z) * (1.0 - across) + sample(west + 1, z) * across;
        -(row(north) * (1.0 - down) + row(north + 1) * down) as f32
    }
}

fn compile(folder: &Path, put: &Put) -> Written {
    Written::of(folder, &try_compile(folder, put, |_| ()).unwrap())
}

#[track_caller]
fn near(found: [u8; 3], wanted: [u8; 3], most: u8, why: &str) {
    for (found, wanted) in found.into_iter().zip(wanted) {
        assert!(
            found.abs_diff(wanted) <= most,
            "{why}: {found} for {wanted}"
        );
    }
}

fn texture(folder: &Path) -> RgbImage {
    image::open(folder.join("texture.png")).unwrap().into_rgb8()
}

#[test]
fn a_floor_of_each_world_is_drawn_in_the_colour_of_its_sea() {
    for world in WORLDS {
        let sea: SeaFloor = serde_json::from_value(sea_json(world)).unwrap();
        let (_, colour, tint, base, alpha) = world;
        let water = Water {
            colour,
            tint,
            base,
            alpha,
            lava: false,
            damage: None,
        };
        for depth in [10.0, 40.0] {
            let side = 512;
            let mut sums = [0.0f64; 3];
            for at in 0..side * side {
                let floor = sea.put([9, 99, 9], depth, || 1.0, (at % side, at / side));
                let drawn = drawn_in(&water, depth, floor, [0.0; 2], 0.0);
                for (sum, part) in sums.iter_mut().zip(drawn) {
                    *sum += f64::from(part);
                }
            }
            for (sum, wanted) in sums.into_iter().zip(colour) {
                let mean = sum / (side * side) as f64;
                let off = (mean - f64::from(wanted)).abs();
                assert!(off <= 2.0, "{colour:?} at {depth}: {mean} for {wanted}");
            }
        }
    }
}

#[test]
fn only_what_is_under_water_and_no_tiles_own_sea_is_painted() {
    let folder = project();
    add(&folder, "bay", (256, 256), (-30.0, 20.0), |x, y| {
        [90 + (x % 90) as u8, (y % 30) as u8, 0]
    });
    give_sea(&folder, "bay", Some("lava"), 0.0);
    let put = |sea| Put {
        tiles: &[("bay", 0, 0, 0.0)],
        sea,
        ..Put::default()
    };
    let (off, on) = (
        compile(&folder, &put(None)),
        compile(&folder, &put(Some(lava()))),
    );
    let mut changed = 0;
    for (x, y, pixel) in on.ground.enumerate_pixels() {
        let own = off.ground.get_pixel(x, y);
        if on.depth(x, y) <= 0.0 || (x < 256 && y < 256) {
            assert_eq!(pixel, own, "{x}, {y}");
        } else {
            changed += usize::from(pixel != own);
        }
    }
    assert!(changed > 200_000, "{changed}");
}

#[test]
fn the_paint_goes_from_none_at_the_waterline_to_all_at_four_elmos() {
    let sea = lava();
    let own = [40, 200, 250];
    let at = (77, 300);
    assert_eq!(sea.put(own, 0.0, || 1.0, at), own);
    let mut last = 0.0;
    for step in 1..=40 {
        let depth = step as f32 / 10.0;
        let share = SeaFloor::share(depth);
        assert!(share > last, "{depth}: {share}");
        last = share;
    }
    assert_eq!(last, 1.0);
    for depth in [4.0, 5.0, 60.0] {
        let other = sea.put([0; 3], depth, || 1.0, at);
        assert_eq!(sea.put(own, depth, || 1.0, at), other);
    }

    let folder = project();
    let written = compile(
        &folder,
        &Put {
            sea: Some(lava()),
            ..Put::default()
        },
    );
    let mut deep = 0;
    for (x, y, pixel) in written.ground.enumerate_pixels() {
        let depth = written.depth(x, y);
        if depth >= 10.0 {
            deep += 1;
            let wanted = sea.put([0; 3], depth, || 1.0, (x as usize, y as usize));
            near(pixel.0, wanted, 1, &format!("{x}, {y}"));
        }
    }
    assert!(deep > 100_000, "{deep}");
}

/// A square patch 128 elmos wide round 512, 256, whose own ground is 30 above the water.
fn island(folder: &Path) -> Value {
    RgbaImage::from_pixel(8, 8, Rgba([20, 220, 40, 255]))
        .save(folder.join("green.png"))
        .unwrap();
    Words::from_pixel(9, 9, Luma([0]))
        .save(folder.join("level.png"))
        .unwrap();
    json!([{
        "name": "Island", "picture": "green.png", "x": 512, "z": 256, "sizeX": 128, "sizeZ": 128,
        "angle": 0, "blend": 0, "heights": "level.png", "low": 30, "high": 30,
    }])
}

#[test]
fn ground_that_a_patch_raises_out_of_the_sea_is_not_painted() {
    let folder = project();
    // More colours than a palette has, so that no block is fitted to a painted pixel in it.
    let bed = |x: u32, y: u32| [60 + (x % 32) as u8, 80 + (y % 32) as u8, 70];
    add(&folder, "bed", (256, 256), (-20.0, -20.0), bed);
    let tiles = [("bed", 512, 128, 0.0)];
    let patches = island(&folder);
    let written = compile(
        &folder,
        &Put {
            tiles: &tiles,
            patches,
            sea: Some(lava()),
            ..Put::default()
        },
    );
    assert_eq!(written.ground.get_pixel(512, 256).0, [20, 220, 40]);
    let own = texture(&folder);
    // Beside the patch the ground slopes up to it, on the author's in the west and on the
    // tile in the east.
    let mut dry = 0;
    for y in 200..312 {
        for x in (441..448).chain(576..583) {
            if written.depth(x, y) > 0.0 {
                continue;
            }
            dry += 1;
            let wanted = if x < 512 {
                own.get_pixel(x, y).0
            } else {
                bed(x - 512, y - 128)
            };
            assert_eq!(written.ground.get_pixel(x, y).0, wanted, "{x}, {y}");
        }
    }
    assert!(dry > 600, "{dry}");
}

#[test]
fn a_map_with_the_switch_off_compiles_the_authors_own_files() {
    let folder = project();
    let run = |sea| {
        try_compile(
            &folder,
            &Put {
                sea,
                ..Put::default()
            },
            |_| (),
        )
        .unwrap()
    };
    let off = run(None);
    assert_eq!(off.maintexture, "texture.png");
    assert_eq!(off.th, None);
    assert!(!folder.join(GROUND_FILE).exists() && !folder.join(RECORD_FILE).exists());
    let before = fs::read(folder.join("texture.png")).unwrap();
    let on = run(Some(lava()));
    assert!(on.maintexture.ends_with(GROUND_FILE));
    assert_eq!(on.th, Some(0.0));
    assert_eq!(fs::read(folder.join("texture.png")).unwrap(), before);
    assert_eq!(run(None).maintexture, "texture.png");
}

#[test]
fn the_file_is_written_again_only_after_a_change() {
    let folder = project();
    add(&folder, "bed", (128, 128), (-20.0, -20.0), |_, _| {
        [60, 80, 70]
    });
    let mut seen: Vec<RgbImage> = Vec::new();
    let mut run = |put: Put, is_new: bool| {
        let path = folder.join(GROUND_FILE);
        let before = crate::file_stamp(&path);
        seen.push(compile(&folder, &put).ground);
        assert_eq!(crate::file_stamp(&path) != before, is_new);
    };
    let hydross: SeaFloor = serde_json::from_value(sea_json(HYDROSS)).unwrap();
    let put = |sea, tiles| Put {
        sea: Some(sea),
        tiles,
        ..Put::default()
    };
    run(put(lava(), &[]), true);
    run(put(lava(), &[]), false);
    run(put(hydross.clone(), &[]), true);
    // The tiles are made again too, for another world and for the switch.
    let tiles = [("bed", 0, 0, 0.0)];
    run(put(hydross, &tiles), true);
    run(put(lava(), &tiles), true);
    let off = compile(
        &folder,
        &Put {
            tiles: &tiles,
            ..Put::default()
        },
    );
    assert_eq!(off.ground.get_pixel(60, 60).0, [60, 80, 70]);
    assert_ne!(seen[2], seen[0]);
    assert_ne!(seen[3].get_pixel(60, 60), seen[4].get_pixel(60, 60));
}

#[test]
fn without_known_heights_nothing_is_painted() {
    let folder = project();
    for change in [
        |opts: &mut CompileOpts| opts.heightmap = None,
        |opts: &mut CompileOpts| opts.minh = None,
        |opts: &mut CompileOpts| opts.maxh = None,
    ] {
        let mut given = opts();
        change(&mut given);
        let look = json!({ "folder": folder, "planet": "lava", "ownGround": true,
                           "seaFloor": lava() });
        let made = Made {
            look: Some(serde_json::from_value(look).unwrap()),
            ..mip_levels::tests::nothing()
        };
        let out = prepare(given, made, &folder, &Cancel::default()).unwrap();
        assert_eq!(out.maintexture, "texture.png");
    }
    assert!(!folder.join(GROUND_FILE).exists());
}

#[test]
fn the_file_that_is_written_is_not_taken_for_the_authors_own() {
    let folder = project();
    fs::copy(folder.join("texture.png"), folder.join(GROUND_FILE)).unwrap();
    let mut given = opts();
    given.maintexture = GROUND_FILE.to_string();
    let look = json!({ "folder": folder, "planet": "lava", "seaFloor": lava() });
    let made = Made {
        rooms: None,
        materials: None,
        metal_image: None,
        vent_mark: None,
        height_convert: None,
        tiles: None,
        patches: None,
        look: Some(serde_json::from_value(look).unwrap()),
    };
    let Err(error) = prepare(given, made, &folder, &Cancel::default()) else {
        panic!("it was taken");
    };
    assert!(error.contains("Choose your own file"), "{error}");
}

#[test]
fn holes_stay_and_grey_and_deep_pictures_are_painted() {
    let folder = project();
    let run = |picture: DynamicImage| {
        picture.save(folder.join("texture.png")).unwrap();
        let put = Put {
            sea: Some(lava()),
            ..Put::default()
        };
        let out = try_compile(&folder, &put, |_| ()).unwrap();
        image::open(out.maintexture).unwrap()
    };
    let wanted = lava().put([0; 3], 40.0, || 1.0, (40, 40));
    let holes = RgbaImage::from_fn(SIDE, SIDE, |x, y| {
        Rgba([10, 120, 30, if x < 32 && y < 32 { 0 } else { 255 }])
    });
    let painted = run(holes.into()).into_rgba8();
    assert_eq!(painted.get_pixel(20, 20)[3], 0);
    assert_eq!(painted.get_pixel(40, 40)[3], 255);
    let Rgba([red, green, blue, _]) = *painted.get_pixel(40, 40);
    near([red, green, blue], wanted, 1, "with holes");
    let grey = GrayImage::from_pixel(SIDE, SIDE, Luma([99]));
    let deep = ImageBuffer::from_pixel(SIDE, SIDE, Rgb([9000u16, 40000, 700]));
    for picture in [grey.into(), DynamicImage::ImageRgb16(deep)] {
        let painted = run(picture).into_rgb8();
        near(painted.get_pixel(40, 40).0, wanted, 1, "no holes");
    }
}

#[test]
fn the_picture_of_lava_is_as_the_games_and_repeats() {
    let picture = Pattern::lava();
    let side = picture.side;
    assert_eq!(side, 512);
    for channel in 0..3 {
        let sum: u64 = picture.pixels.iter().map(|p| u64::from(p[channel])).sum();
        let mean = sum as f64 / picture.pixels.len() as f64;
        assert!((mean - f64::from(LAVA[channel])).abs() < 0.5, "{mean}");
    }
    let bright = |x: usize, y: usize| {
        let [red, green, blue] = picture.at((x, y)).map(f64::from);
        0.299 * red + 0.587 * green + 0.114 * blue
    };
    // How much the mean of a block varies, for the four sizes measured in Lava Run.
    for (size, wanted) in [(1, 0.29), (4, 0.18), (16, 0.11), (64, 0.06)] {
        let count = side / size;
        let blocks: Vec<f64> = (0..count * count)
            .map(|at| {
                let first = (at % count * size, at / count * size);
                let pixels =
                    (0..size * size).map(|n| bright(first.0 + n % size, first.1 + n / size));
                pixels.sum::<f64>() / (size * size) as f64
            })
            .collect();
        let mean = blocks.iter().sum::<f64>() / blocks.len() as f64;
        let off = blocks.iter().map(|block| (block - mean).powi(2));
        let spread = (off.sum::<f64>() / blocks.len() as f64).sqrt() / mean;
        assert!((spread - wanted).abs() < 0.02, "{size}: {spread}");
    }
    // The step over its edges is no larger than any other. The fine noise is taken out.
    let row = |y: usize, x: usize| (0..8).map(|n| bright(x + n % 4, y + n / 4)).sum::<f64>();
    let step = |a: usize, b: usize| {
        let steps = (0..side).step_by(4).map(|at| {
            let across = row(at, a) - row(at, b);
            let down = row(a, at) - row(b, at);
            across.abs() + down.abs()
        });
        steps.sum::<f64>()
    };
    let most = (4..side - 4).step_by(4).map(|at| step(at, at + 4));
    assert!(step(side - 4, side) <= most.fold(0.0, f64::max));

    let speckle = Pattern::speckle();
    let sum: u64 = speckle.pixels.iter().map(|p| u64::from(p[0])).sum();
    let mean = sum as f64 / speckle.pixels.len() as f64;
    assert!((mean - 128.0).abs() < 0.1, "{mean}");
}

/// The author's ground is level with the tile's bed, so that the shore goes on across them.
#[test]
fn the_floor_of_a_tile_with_no_sea_is_painted_as_the_authors_beside_it() {
    let folder = project();
    // From 20 under the water in the west to 12 above it, along both.
    let height = |x: u32| ((x as f64 / 32.0) * 65535.0) as u16;
    Words::from_fn(SIDE / 8 + 1, SIDE / 8 + 1, |x, _| Luma([height(x % 33)]))
        .save(folder.join("heightmap.png"))
        .unwrap();
    let sand = |x: u32, _| [150 - (x % 7) as u8, 138, 101];
    add(&folder, "coast", (256, 256), (-20.0, 12.0), sand);
    RgbImage::from_fn(SIDE, SIDE, |x, y| Rgb(sand(x % 256, y)))
        .save(folder.join("texture.png"))
        .unwrap();
    let run = |sea: Option<SeaFloor>| {
        let mut given = opts();
        (given.minh, given.maxh) = (Some(-20.0), Some(12.0));
        let mut tiles = placed(&folder, &[("coast", 0, 0, 0.0)]);
        tiles.paint = Some(lava().paint);
        let look = json!({ "folder": folder, "planet": "lava", "water": { "lava": false },
                           "seaFloor": sea });
        let made = Made {
            rooms: None,
            materials: None,
            metal_image: None,
            vent_mark: None,
            height_convert: None,
            tiles: Some(tiles),
            patches: None,
            look: Some(serde_json::from_value(look).unwrap()),
        };
        let out = prepare(given, made, &folder, &Cancel::default()).unwrap();
        Written::of(&folder, &out)
    };
    let on = run(Some(lava()));
    let sea = lava();
    let shown = |x: u32, y: u32| {
        let depth = on.depth(x, y);
        sea.paint
            .shown(Shows::Sea, depth, on.ground.get_pixel(x, y).0)
    };
    // The mean over the length of the tile and an elmo of depth, because the tile's blocks are
    // fitted. The author's is where the picture of lava has come round again.
    let strip = |west: u32, first: u32| {
        let pixels = (first..first + 256).flat_map(|y| (west..west + 8).map(move |x| (x, y)));
        let sums = pixels.fold([0u32; 3], |sums, (x, y)| {
            let pixel = shown(x, y);
            std::array::from_fn(|n| sums[n] + u32::from(pixel[n]))
        });
        sums.map(|sum| (sum / (256 * 8)) as u8)
    };
    let mut fades = 0;
    for x in (0..248).step_by(8) {
        let depth = on.depth(x + 4, 100);
        let (tile, author) = (strip(x, 0), strip(x, 512));
        near(tile, author, 3, &format!("{x}, {depth} deep"));
        if depth >= 10.0 {
            near(author, [178, 28, 0], 16, "a strip of lava");
        }
        fades += usize::from((0.0..4.0).contains(&depth));
    }
    assert_eq!(fades, 4);
    // With the switch off, the bed is the ground itself.
    let off = run(None);
    for x in (0..250).step_by(7) {
        assert_eq!(off.ground.get_pixel(x, 40).0, sand(x, 40), "{x}");
    }
}

#[test]
fn a_tile_that_is_moved_is_painted_by_the_depth_it_has_on_the_map() {
    let folder = project();
    // More colours than a palette has, so that no block is fitted.
    let art = |x: u32, y: u32| [100 + (x % 64) as u8, 100 + (y % 64) as u8, 20];
    for (id, sea) in [("field", None), ("bay", Some("lava"))] {
        add(&folder, id, (256, 256), (-30.0, 30.0), art);
        give_sea(&folder, id, sea, 0.0);
    }
    let run = |height: f64, sea| {
        let tiles = [("field", 0, 0, height), ("bay", 512, 0, height)];
        let put = Put {
            tiles: &tiles,
            sea,
            ..Put::default()
        };
        compile(&folder, &put)
    };
    for height in [-20.0, 20.0] {
        let (off, on) = (run(height, None), run(height, Some(lava())));
        let mut painted = [0; 2];
        for y in (0..256).step_by(5) {
            for x in 0..256 {
                let depth = on.depth(x, y);
                let pixel = |of: &Written, east| of.ground.get_pixel(x + east, y).0;
                if depth <= 0.0 {
                    assert_eq!(pixel(&on, 0), pixel(&off, 0));
                    assert_eq!(pixel(&on, 512), pixel(&off, 512));
                    continue;
                }
                if depth >= 10.0 {
                    let at = |east| (x as usize + east, y as usize);
                    let red = |east| lava().put([0; 3], depth, || 1.0, at(east));
                    near(pixel(&on, 0), red(0), 1, "the field");
                    painted[0] += 1;
                    // Its own sea is 20 under the map's, or 20 above it.
                    if f64::from(-depth) > height + 0.1 {
                        near(pixel(&on, 512), red(512), 1, "land of the bay");
                        painted[1] += 1;
                    }
                }
                if f64::from(-depth) < height - 0.1 {
                    assert_eq!(pixel(&on, 512), pixel(&off, 512), "the bay's own sea");
                }
            }
        }
        assert!(painted[0] > 0);
        assert_eq!(painted[1] > 0, height < 0.0);
    }
}

#[test]
fn a_join_does_not_make_the_lava_of_a_tile_muddy() {
    let folder = project();
    let bed = |_, _| [62, 77, 70];
    add(&folder, "lava", (128, 128), (-20.0, -20.0), |_, _| {
        [178, 28, 0]
    });
    give_sea(&folder, "lava", Some("lava"), 0.0);
    add(&folder, "bed", (128, 128), (-20.0, -20.0), bed);
    add(&folder, "dark", (128, 128), (20.0, 20.0), |_, _| {
        [40, 40, 40]
    });
    add(&folder, "pale", (128, 128), (20.0, 20.0), |_, _| {
        [160, 160, 160]
    });
    let run = |sea| {
        let tiles = [
            ("lava", 0, 0, 0.0),
            ("bed", 128, 0, 0.0),
            ("dark", 512, 512, 0.0),
            ("pale", 640, 512, 0.0),
        ];
        let put = Put {
            tiles: &tiles,
            blend: 32,
            sea,
            ..Put::default()
        };
        compile(&folder, &put)
    };
    let (off, on) = (run(None), run(Some(lava())));
    let seen = |of: &Written, x| {
        let floor = of.ground.get_pixel(x, 64).0;
        lava().paint.shown(Shows::Sea, 20.0, floor)
    };
    // Half way to the bed at the join, which is what the switch mends.
    assert!(seen(&off, 127)[0] < 130, "{:?}", seen(&off, 127));
    for x in 0..128 {
        near(seen(&on, x), [178, 28, 0], 1, &format!("{x}"));
    }
    for x in 512..768 {
        assert_eq!(on.ground.get_pixel(x, 576), off.ground.get_pixel(x, 576));
    }
    assert_eq!(on.ground.get_pixel(639, 576)[0], 100);
}

#[test]
fn the_smaller_pictures_change_only_under_the_sea() {
    let folder = project();
    let mut opts = mip_levels::tests::given(&folder, opts());
    (opts.minh, opts.maxh) = (Some(RANGE.0), Some(RANGE.1));
    let look = json!({ "folder": folder, "planet": "lava", "water": { "lava": false },
                       "ownGround": true, "seaFloor": lava() });
    let made = Made {
        rooms: None,
        materials: None,
        metal_image: None,
        vent_mark: None,
        height_convert: None,
        tiles: None,
        patches: None,
        look: Some(serde_json::from_value(look).unwrap()),
    };
    let out = prepare(opts.clone(), made, &folder, &Cancel::default()).unwrap();
    mip_levels::tests::follow_the_ground(&folder, &opts, &out);
}
