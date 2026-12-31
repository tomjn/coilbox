use std::fs;
use std::path::PathBuf;

use base64::Engine as _;
use image::{Luma, Rgb, RgbImage, Rgba, RgbaImage};
use serde::Deserialize;
use serde_json::{json, Value};

use super::*;
use crate::ground_pass::GROUND_FILE;
use crate::mip_levels::tests::nothing;
use crate::patch_ground::{self, HEIGHT_FILE};
use crate::sidecar::CompileOpts;
use crate::splat::{self, Over};
use crate::strokes::Strokes;
use crate::ta_water::{Paint, Shows};
use crate::test_dir::temp_dir;
use crate::tile_ground::{self, tests as tiles};
use crate::{prepare, Made};

/// What the page is tested with too.
const CASES: &str = include_str!("../../../../shared/ground-materials.json");

/// The side of the test map in pixels.
const SIDE: u32 = 1024;

fn shared<T: serde::de::DeserializeOwned>(name: &str) -> T {
    let all: Value = serde_json::from_str(CASES).unwrap();
    serde_json::from_value(all[name].clone()).unwrap()
}

/// A square with the byte that `amount` answers for each plane, column and row.
pub(crate) fn square(planes: usize, amount: impl Fn(usize, usize, usize) -> u8) -> Vec<u8> {
    (0..planes * PLANE)
        .map(|at| amount(at / PLANE, at % PAINT_SIDE, at % PLANE / PAINT_SIDE))
        .collect()
}

/// Writes these squares of paint to the project and answers what its document would hold.
pub(crate) fn painted(folder: &Path, order: &[&str], squares: &[(&str, Vec<u8>)]) -> Strokes {
    let paint = squares.iter().map(|(key, bytes)| {
        let text = base64::engine::general_purpose::STANDARD.encode(bytes);
        (key.to_string(), text)
    });
    let groups = strokes::Groups {
        paint: paint.collect(),
        ..Default::default()
    };
    let written = strokes::write(folder, &groups).unwrap().paint;
    Strokes {
        order: order.iter().map(|id| id.to_string()).collect(),
        paint: written
            .into_iter()
            .filter_map(|(key, name)| Some((key, name?)))
            .collect(),
        ..Strokes::default()
    }
}

/// Another colour in each pixel of 64 by 64.
fn picture(blue: u8) -> RgbImage {
    RgbImage::from_fn(64, 64, |x, y| Rgb([x as u8 * 3, y as u8 * 3, blue]))
}

/// The materials `sand` and `rock`, whose pictures are those of blue 10 and 200.
pub(crate) fn materials() -> Value {
    json!([
        { "id": "sand", "name": "Beach", "picture": ".materials/sand.png", "tileSize": 64,
          "angle": 0, "detail": "shore" },
        { "id": "rock", "picture": ".materials/rock.png", "tileSize": 64,
          "angle": 0, "detail": "rock" },
    ])
}

/// A project with the tiles of `tile_ground` and two materials.
pub(crate) fn project() -> PathBuf {
    let folder = tiles::project();
    fs::create_dir(folder.join(".materials")).unwrap();
    for (name, blue) in [("sand", 10), ("rock", 200)] {
        let path = folder.join(format!(".materials/{name}.png"));
        picture(blue).save(path).unwrap();
    }
    folder
}

pub(crate) fn placed(folder: &Path, strokes: Strokes) -> patch_ground::Placed {
    patch_ground::Placed {
        folder: folder.to_string_lossy().into_owned(),
        patches: Vec::new(),
        paint: None,
        strokes: Some(strokes),
        materials: serde_json::from_value(materials()).unwrap(),
        landforms: Vec::new(),
    }
}

pub(crate) fn apply(
    placed: &patch_ground::Placed,
    opts: CompileOpts,
) -> Result<CompileOpts, String> {
    let made = Made {
        patches: Some(placed.clone()),
        ..nothing()
    };
    prepare(opts, made, Path::new(&placed.folder), &Cancel::default())
}

fn compiled(folder: &Path, strokes: Strokes) -> RgbImage {
    let out = apply(&placed(folder, strokes), tiles::opts()).unwrap();
    image::open(out.maintexture).unwrap().into_rgb8()
}

pub(crate) fn bare(folder: &Path) -> RgbImage {
    image::open(folder.join("texture.png")).unwrap().into_rgb8()
}

/// Checks each pixel against `want`, the colour at its column and row.
#[track_caller]
fn is(ground: &RgbImage, want: impl Fn(u32, u32) -> [u8; 3]) {
    let mut pixels = ground.enumerate_pixels();
    let wrong = pixels.find(|&(x, y, found)| found.0 != want(x, y));
    assert_eq!(wrong.map(|(x, y, found)| (x, y, found.0, want(x, y))), None);
}

/// The pixel of a material at a pixel of the map.
pub(crate) fn of(blue: u8, x: u32, y: u32) -> [u8; 3] {
    [(x % 64) as u8 * 3, (y % 64) as u8 * 3, blue]
}

#[test]
fn the_shared_amounts_are_between_the_values_round_a_pixel() {
    #[derive(Deserialize)]
    struct Map {
        side: u32,
        values: Vec<(String, usize, usize, u8)>,
        pixels: Vec<(u32, u32, f64)>,
    }
    let map: Map = shared("amounts");
    let folder = temp_dir("paint-amounts");
    let mut squares: BTreeMap<&str, Vec<u8>> = BTreeMap::new();
    for (key, column, row, amount) in &map.values {
        let square = squares.entry(key).or_insert_with(|| vec![0; PLANE]);
        square[row * PAINT_SIDE + column] = *amount;
    }
    let squares: Vec<(&str, Vec<u8>)> = squares.into_iter().collect();
    let held = painted(&folder, &["sand"], &squares);
    let size = (map.side, map.side);
    let mut amounts = Amounts::new(
        &folder,
        (Kind::Paint, &held.paint),
        vec![0],
        size,
        0..map.side,
    )
    .unwrap();
    for (x, y, want) in map.pixels {
        assert!(amounts.reach(y..y + 1, &Cancel::default()).unwrap());
        let line = amounts.line(f64::from(y) + 0.5);
        let found = line
            .at(f64::from(x) + 0.5)
            .map_or(0.0, |all| all.sum::<f64>());
        assert!(
            (found - want).abs() < 1e-8,
            "{x}, {y}: {found} is not {want}"
        );
    }
}

#[test]
fn the_shared_colours_are_mixed_in_the_values_of_the_picture() {
    #[derive(Deserialize)]
    struct Layer {
        amount: u8,
        colour: [f64; 3],
    }
    #[derive(Deserialize)]
    struct Case {
        under: [u8; 3],
        layers: Vec<Layer>,
        colour: [u8; 3],
    }
    #[derive(Deserialize)]
    struct Colours {
        cases: Vec<Case>,
    }
    for case in shared::<Colours>("colours").cases {
        let layers = case.layers.iter();
        let layers = layers.map(|one| (f64::from(one.amount) / 255.0, one.colour));
        let mut pixel = case.under;
        if let Some((share, colour)) = together(layers) {
            mix(&mut pixel, colour, share, None);
        }
        assert_eq!(pixel, case.colour);
    }
}

#[test]
fn a_full_amount_is_the_materials_own_pixel_and_two_planes_with_one_material_add_up() {
    let folder = project();
    // Rock in the west half of the square, and sand from two planes in the east.
    let held = painted(
        &folder,
        &["rock", "sand", "sand"],
        &[(
            "0,1",
            square(3, |plane, x, _| match (plane, x < 64) {
                (0, true) => 255,
                (1, false) => 100,
                (2, false) => 155,
                _ => 0,
            }),
        )],
    );
    let own = bare(&folder);
    let ground = compiled(&folder, held);
    // Two pixels round the square are between its values and the bare ground.
    for (x, y, found) in ground.enumerate_pixels() {
        let near = |at: u32, line: u32| at.abs_diff(line) <= 2;
        if y.abs_diff(512) <= 2 || near(x, 256) || near(x, 512) {
            continue;
        }
        let want = match (x, y) {
            (0..256, 512..) => of(200, x, y),
            (256..512, 512..) => of(10, x, y),
            _ => own.get_pixel(x, y).0,
        };
        assert_eq!(found.0, want, "{x}, {y}");
    }
}

#[test]
fn a_hard_edge_is_soft_over_the_elmos_between_two_values() {
    let folder = project();
    let held = painted(
        &folder,
        &["sand", "rock"],
        &[(
            "0,0",
            square(2, |plane, x, _| match (plane, x) {
                (0, 0..40) => 255,
                (0, 40) => 128,
                (1, 41..80) => 255,
                _ => 0,
            }),
        )],
    );
    let own = bare(&folder);
    let ground = compiled(&folder, held);
    let y = 100;
    // The middles of the values 39, 40 and 41 are at 158, 162 and 166.
    let sand = |x: f64| {
        let at = (x - 158.0) / 4.0;
        if at < 1.0 {
            1.0 - at.max(0.0) * (127.0 / 255.0)
        } else {
            (2.0 - at).max(0.0) * (128.0 / 255.0)
        }
    };
    let rock = |x: f64| ((x - 162.0) / 4.0).clamp(0.0, 1.0);
    for x in 150..180 {
        let (sand, rock) = (sand(f64::from(x) + 0.5), rock(f64::from(x) + 0.5));
        let (own, one, two) = (own.get_pixel(x, y).0, of(10, x, y), of(200, x, y));
        for n in 0..3 {
            let want = f64::from(own[n]) * (1.0 - sand - rock)
                + f64::from(one[n]) * sand
                + f64::from(two[n]) * rock;
            let found = f64::from(ground.get_pixel(x, y)[n]);
            assert!((found - want).abs() <= 0.501, "{x}: {found} is not {want}");
        }
    }
}

#[test]
fn a_plane_with_no_material_paints_nothing_and_a_square_off_the_map_is_not_read() {
    let folder = project();
    let all = square(3, |plane, _, _| [90, 90, 75][plane]);
    let mut held = painted(&folder, &["gone", "rock"], &[("1,1", all)]);
    let nowhere = "0".repeat(64);
    for key in ["2,0", "0,2", "7,7"] {
        held.paint.insert(key.to_string(), nowhere.clone());
    }
    let own = bare(&folder);
    let share = 90.0 / 255.0;
    is(&compiled(&folder, held), |x, y| {
        if x < 510 || y < 510 {
            return own.get_pixel(x, y).0;
        }
        // In from the edge of the square, so that all of the four values round it are in it.
        let edge = |at: u32| ((f64::from(at) + 0.5 - 510.0) / 4.0).min(1.0);
        let share = share * edge(x) * edge(y);
        let (own, rock) = (own.get_pixel(x, y).0, of(200, x, y));
        std::array::from_fn(|n| {
            let own = f64::from(own[n]);
            (own + (f64::from(rock[n]) - own) * share).round() as u8
        })
    });
}

fn made(folder: &Path, tiles: Option<tile_ground::Placed>, placed: patch_ground::Placed) -> Made {
    Made {
        metal_image: None,
        vent_mark: None,
        height_convert: Some(serde_json::from_value(json!({ "folder": folder })).unwrap()),
        tiles,
        patches: Some(placed),
        materials: None,
        look: None,
        rooms: None,
    }
}

#[test]
fn paint_goes_over_a_tile_and_a_patch() {
    let folder = project();
    RgbImage::from_pixel(100, 100, Rgb([250, 0, 250]))
        .save(folder.join("patch.png"))
        .unwrap();
    let held = painted(
        &folder,
        &["sand"],
        &[("0,0", square(1, |_, x, _| if x < 64 { 255 } else { 0 }))],
    );
    let mut over = placed(&folder, held);
    let patch = json!([{
        "name": "P", "picture": "patch.png", "x": 256, "z": 450, "sizeX": 100, "sizeZ": 100,
        "angle": 0, "blend": 0,
    }]);
    over.patches = serde_json::from_value(patch).unwrap();
    let hill = tiles::placed(&folder, &[("hill", 128, 0, 0.0)]);
    let run = |over: patch_ground::Placed| {
        let made = made(&folder, Some(hill.clone()), over);
        let out = prepare(tiles::opts(), made, &folder, &Cancel::default()).unwrap();
        image::open(out.maintexture).unwrap().into_rgb8()
    };
    let tiled = run(placed(&folder, Strokes::default()));
    let ground = run(over);
    for y in (0..500).step_by(7) {
        for x in 0..254 {
            assert_eq!(ground.get_pixel(x, y).0, of(10, x, y), "{x}, {y}");
        }
    }
    assert_eq!(ground.get_pixel(300, 100), tiled.get_pixel(300, 100));
    assert_ne!(tiled.get_pixel(300, 100), bare(&folder).get_pixel(300, 100));
    assert_eq!(ground.get_pixel(300, 450).0, [250, 0, 250]);
}

#[test]
fn paint_under_a_painted_sea_shows_as_it_does_on_land() {
    let folder = project();
    image::ImageBuffer::<Luma<u16>, Vec<u16>>::from_fn(129, 129, |x, _| {
        Luma([(x * 65535 / 128) as u16])
    })
    .save(folder.join("heightmap.png"))
    .unwrap();
    // The ground goes from 60 below the water in the west to 40 above it in the east.
    let mut opts = tiles::opts();
    (opts.minh, opts.maxh) = (Some(-60.0), Some(40.0));
    let sea: Paint = serde_json::from_value(
        json!({ "cover": 0.4, "tint": [0.0, 28.0, 92.0], "light": [0.9, 1.0, 1.1] }),
    )
    .unwrap();
    RgbImage::from_pixel(8, 8, Rgb([70, 90, 110]))
        .save(folder.join(".materials/sand.png"))
        .unwrap();
    let under = |share: u8| {
        let all = || square(1, |_, _, _| share);
        let held = painted(&folder, &["sand"], &[("0,0", all()), ("1,0", all())]);
        let mut placed = placed(&folder, held);
        placed.paint = Some(sea.clone());
        let out = apply(&placed, opts.clone()).unwrap();
        image::open(out.maintexture).unwrap().into_rgb8()
    };
    let depth = |x: u32| (60.0 - f64::from(x) / f64::from(SIDE) * 100.0) as f32;
    let own = bare(&folder);
    let (whole, half) = (under(255), under(51));
    for x in (0..SIDE).filter(|&x| depth(x).abs() > 0.1) {
        let seen = |ground: &RgbImage| {
            let found = ground.get_pixel(x, 100).0;
            if depth(x) > 0.0 {
                sea.shown(Shows::Sea, depth(x), found)
            } else {
                found
            }
        };
        let before = seen(&own);
        for n in 0..3 {
            let want = [70, 90, 110][n];
            assert!(seen(&whole)[n].abs_diff(want) <= 2, "{x}");
            let want = f64::from(before[n]) * 0.8 + f64::from(want) * 0.2;
            // What the water cannot show is held at its nearest colour.
            let found = f64::from(seen(&half)[n]);
            assert!((found - want).abs() <= 3.0, "{x}: {found} is not {want}");
        }
    }
}

#[test]
fn a_hole_takes_paint_that_is_more_than_half_there() {
    let folder = project();
    RgbaImage::from_pixel(SIDE, SIDE, Rgba([9, 9, 9, 0]))
        .save(folder.join("texture.png"))
        .unwrap();
    // One that is solid somewhere, or it is no hole.
    let mut texture = image::open(folder.join("texture.png"))
        .unwrap()
        .into_rgba8();
    texture.put_pixel(900, 900, Rgba([1, 2, 3, 255]));
    texture.save(folder.join("texture.png")).unwrap();
    let held = painted(
        &folder,
        &["sand", "rock"],
        &[(
            "0,0",
            square(2, |plane, x, _| match (x < 64, plane) {
                (true, _) => 100,
                (false, 0) => 100,
                (false, _) => 0,
            }),
        )],
    );
    let out = apply(&placed(&folder, held), tiles::opts()).unwrap();
    let ground = image::open(out.maintexture).unwrap().into_rgba8();
    let [red, green, _] = of(0, 100, 100);
    // The colour that is stored in a hole is no part of it.
    assert_eq!(ground.get_pixel(100, 100).0, [red, green, 105, 255]);
    assert_eq!(ground.get_pixel(400, 100)[3], 0);
}

#[test]
fn a_part_of_the_map_has_the_same_paint_as_the_whole() {
    let folder = project();
    let spots = |seed: usize| {
        square(2, move |plane, x, y| {
            let n = (x / 3 * 7 + y / 5 * 13 + plane * 31 + seed) % 5;
            [0, 127, 0, 90, 20][n]
        })
    };
    let keys = ["0,0", "1,0", "0,1", "1,1"];
    let squares: Vec<_> = keys
        .iter()
        .zip(0..)
        .map(|(&key, n)| (key, spots(n)))
        .collect();
    let held = painted(&folder, &["sand", "rock"], &squares);
    let whole = compiled(&folder, held.clone());
    let all = Ground::new(image::open(folder.join("texture.png")).unwrap());
    // The last is at the edge of the map, where the amounts are held.
    for (columns, rows) in [(3..5, 2..5), (0..1, 0..8), (7..8, 7..8)] {
        let mut part = all.part(&columns, &rows);
        let over = placed(&folder, held.clone());
        over.draw(&mut part, None, None, &Cancel::default())
            .unwrap();
        let part = RgbImage::from_raw(part.size.0, part.size.1, part.pixels.into_vec()).unwrap();
        let (left, top) = (columns.start as u32 * 128, rows.start as u32 * 128);
        is(&part, |x, y| whole.get_pixel(x + left, y + top).0);
    }
}

#[test]
fn paint_alone_writes_the_ground_and_no_heights() {
    let folder = project();
    let held = painted(&folder, &["sand"], &[("0,0", square(1, |_, _, _| 200))]);
    let out = apply(&placed(&folder, held), tiles::opts()).unwrap();
    assert_eq!(Path::new(&out.maintexture), folder.join(GROUND_FILE));
    assert_eq!(out.heightmap, tiles::opts().heightmap);
    assert_eq!(out.th, Some(0.0));
    assert!(!folder.join(HEIGHT_FILE).exists());

    // It needs no heights at all.
    let held = painted(&folder, &["rock"], &[("0,0", square(1, |_, _, _| 200))]);
    let mut opts = tiles::opts();
    (opts.heightmap, opts.minh, opts.maxh) = (None, None, None);
    let made = Made {
        height_convert: None,
        ..made(&folder, None, placed(&folder, held))
    };
    let out = prepare(opts, made, &folder, &Cancel::default()).unwrap();
    assert_eq!(out.heightmap, None);
}

#[test]
fn a_project_with_no_paint_has_the_options_it_had() {
    let folder = project();
    let empty = placed(&folder, painted(&folder, &["sand"], &[]));
    let before = prepare(tiles::opts(), nothing(), &folder, &Cancel::default()).unwrap();
    let before = format!("{before:?}");
    assert_eq!(
        format!("{:?}", apply(&empty, tiles::opts()).unwrap()),
        before
    );
    assert!(!folder.join(GROUND_FILE).exists());
}

#[test]
fn the_ground_is_written_again_for_a_change_to_the_paint_and_not_for_a_name() {
    let folder = project();
    let held = painted(&folder, &["sand"], &[("0,0", square(1, |_, _, _| 255))]);
    let mut over = placed(&folder, held);
    let ground = |over: &patch_ground::Placed| {
        let out = apply(over, tiles::opts()).unwrap();
        let picture = image::open(&out.maintexture).unwrap().into_rgb8();
        (crate::file_stamp(Path::new(&out.maintexture)), picture)
    };
    let (first, _) = ground(&over);
    over.materials[0].name = Some("Strand".to_string());
    assert_eq!(ground(&over).0, first);

    over.materials[0].tile_size = 128.0;
    let (_, second) = ground(&over);
    assert_ne!(second.get_pixel(33, 33).0, of(10, 33, 33));
    over.materials[0].tile_size = 64.0;
    picture(77)
        .save(folder.join(".materials/sand.png"))
        .unwrap();
    assert_eq!(ground(&over).1.get_pixel(33, 33).0, of(77, 33, 33));
    let order = &mut over.strokes.as_mut().unwrap().order;
    order[0] = "rock".to_string();
    assert_eq!(ground(&over).1.get_pixel(33, 33).0, of(200, 33, 33));
}

#[test]
fn what_cannot_be_read_is_named() {
    let folder = project();
    let held = painted(&folder, &["sand"], &[("1,0", square(1, |_, _, _| 9))]);
    let over = placed(&folder, held.clone());
    fs::remove_file(folder.join(".materials/sand.png")).unwrap();
    let error = apply(&over, tiles::opts()).unwrap_err();
    assert!(error.starts_with("Ground material \"Beach\":"), "{error}");

    let mut over = placed(&project(), held);
    let error = apply(&over, tiles::opts()).unwrap_err();
    assert!(error.starts_with("Painted square 1,0:"), "{error}");
    assert!(error.contains("not there"), "{error}");
    let paint = &mut over.strokes.as_mut().unwrap().paint;
    paint.insert("1,0".to_string(), "../secret".to_string());
    assert!(over.check(&[]).unwrap_err().contains("Painted square 1,0"));
}

/// The distribution of a map of level ground, 20 elmos high, that is 1024 elmos a side.
fn detail(folder: &Path, tiled: &tile_ground::Placed, cover: bool, held: &Strokes) -> RgbaImage {
    detail_with(folder, tiled, cover, held, None)
}

fn detail_with(
    folder: &Path,
    tiled: &tile_ground::Placed,
    cover: bool,
    held: &Strokes,
    rooms: Option<&crate::room_ground::Rooms>,
) -> RgbaImage {
    let map = splat::Heights {
        w: 129,
        h: 129,
        elmos: (0..129 * 129)
            .map(|at| 20.0 + f64::from(at % 129) / 3.0)
            .collect(),
    };
    let all = json!({
        "folder": folder, "list": materials(), "cover": cover.then_some("sand"),
    });
    let all = serde_json::from_value(all).unwrap();
    let painted = splat::Painted {
        order: held.order.clone(),
        squares: held.paint.clone(),
    };
    let over = Over {
        tiles: Some(tiled),
        materials: Some(&all),
        painted: Some(&painted),
        landforms: &[],
        rooms,
    };
    splat::distribution(&map, over).unwrap()
}

#[test]
fn paint_on_a_floor_leaves_the_ground_detail_of_the_room() {
    let folder = project();
    let bare = tiles::placed(&folder, &[]);
    // A floor in the west half, and land in the east.
    let state: Vec<u8> = (0..16 * 16 * 4).map(|n| u8::from(n / 4 % 16 < 8)).collect();
    let rooms = json!({
        "folder": "", "across": 16, "down": 16, "floors": vec![0; state.len()],
        "state": state, "height": 60, "drop": 20, "style": "military",
    });
    let rooms = serde_json::from_value(rooms).unwrap();
    let all = || square(1, |_, _, _| 255);
    let rock = painted(&folder, &["rock"], &[("0,0", all()), ("1,0", all())]);
    let detail = |held: &Strokes| detail_with(&folder, &bare, true, held, Some(&rooms));
    let (without, with) = (detail(&Strokes::default()), detail(&rock));
    assert_eq!(with.get_pixel(30, 30), without.get_pixel(30, 30));
    assert_ne!(with.get_pixel(90, 30), without.get_pixel(90, 30));
}

#[test]
fn ground_detail_follows_the_cover_and_the_paint() {
    let folder = project();
    tiles::carry(&folder, "pebbly", (256, 256), |_, _| [0, 255, 0, 0]);
    let none = Strokes::default();
    let bare = tiles::placed(&folder, &[]);
    let land = detail(&folder, &bare, false, &none);
    // The cover names a shore, whose pebbles are for a beach and not for a whole map.
    let covered = detail(&folder, &bare, true, &none);
    assert!(covered.pixels().all(|pixel| pixel.0 == [0, 0, 255, 0]));

    // A tile that carries none shows the land's, and one that does its own.
    let list = tiles::placed(&folder, &[("hill", 0, 0, 0.0), ("pebbly", 512, 0, 0.0)]);
    let with = detail(&folder, &list, true, &none);
    assert_eq!(with.get_pixel(10, 10), land.get_pixel(10, 10));
    assert_ne!(land.get_pixel(10, 10).0, [0, 0, 255, 0]);
    assert_eq!(with.get_pixel(70, 10).0, [0, 255, 0, 0]);
    assert_eq!(with.get_pixel(40, 10).0, [0, 0, 255, 0]);

    // A beach keeps its pebbles where the same sand does not cover the map.
    let beach = painted(&folder, &["sand"], &[("0,0", square(1, |_, _, _| 255))]);
    let with_beach = |cover| detail(&folder, &bare, cover, &beach).get_pixel(10, 10).0;
    assert_eq!(with_beach(false), [0, 0, 0, 255]);
    assert_eq!(with_beach(true), [0, 0, 255, 0]);

    // Rock over all of these to the 40th value from the west of each square.
    let half = || square(1, |_, x, _| if x < 40 { 255 } else { 0 });
    let held = painted(&folder, &["rock"], &[("0,0", half()), ("1,0", half())]);
    let painted = detail(&folder, &list, true, &held);
    for (x, y, pixel) in painted.enumerate_pixels() {
        let want = if y < 64 && x % 64 < 20 {
            [255, 0, 0, 0]
        } else {
            with.get_pixel(x, y).0
        };
        assert_eq!(pixel.0, want, "{x}, {y}");
    }
    // Without a cover the ground beside the paint is as it was too.
    let painted = detail(&folder, &bare, false, &held);
    assert_eq!(painted.get_pixel(30, 10), land.get_pixel(30, 10));
    assert_eq!(painted.get_pixel(19, 63).0, [255, 0, 0, 0]);
}
