use std::fs;

use image::{Luma, Rgb, RgbImage, Rgba, RgbaImage};
use serde_json::{json, Value};

use super::*;
use crate::ground_pass::GROUND_FILE;
use crate::mip_levels::tests::nothing;
use crate::test_dir::temp_dir;
use crate::tile_set::TileSet;
use crate::{minimap, prepare, vent_mark, Made};

/// What a compile with nothing else on the ground answers.
fn apply(
    opts: CompileOpts,
    placed: Option<&Placed>,
    folder: &Path,
    cancel: &Cancel,
) -> Result<CompileOpts, String> {
    let made = Made {
        tiles: placed.cloned(),
        ..nothing()
    };
    prepare(opts, made, folder, cancel)
}

/// The side of the test map in pixels, and in height samples.
const SIDE: u32 = 1024;
const SAMPLES: u32 = SIDE / 8 + 1;

/// What the view is tested with too.
const LAYOUTS: &str = include_str!("../../../../shared/tile-layouts.json");

/// The author's ground has more colours than a palette, and no two rows are alike.
fn ground(x: u32, y: u32) -> [u8; 3] {
    [(x / 4) as u8, (y / 4) as u8, (x ^ y) as u8]
}

fn words(x: u32, z: u32) -> u16 {
    (x * 300 + z * 200) as u16
}

/// The colour of a tile's picture, from the number of the tile.
fn art(tile: u8, x: u32, y: u32) -> [u8; 3] {
    [200 + tile, (x / 8) as u8, (y / 8) as u8]
}

/// Adds a tile to the project's set `demo`. Its heights go from `lowest` in the west to
/// `highest` in the east.
pub(crate) fn add(
    project: &Path,
    id: &str,
    (across, down): (u32, u32),
    (lowest, highest): (f64, f64),
    art: impl Fn(u32, u32) -> [u8; 3],
) {
    let folder = project.join(".tiles/demo");
    let mut set = if folder.exists() {
        tile_set::read(&folder).unwrap()
    } else {
        TileSet::new("demo", "Demo")
    };
    let tile: Tile = serde_json::from_value(json!({
        "id": id, "name": id, "world": "Test", "sizeX": across, "sizeZ": down,
        "heights": "", "picture": "", "baseHeight": 0, "lowest": lowest, "highest": highest,
    }))
    .unwrap();
    let (columns, rows) = tile.samples();
    let heights: Vec<u16> = (0..rows)
        .flat_map(|_| (0..columns).map(|x| (x * 65535 / (columns - 1)) as u16))
        .collect();
    tile_set::add_tile(&folder, &mut set, tile, &heights, |y, row| {
        for (x, pixel) in row.as_chunks_mut::<3>().0.iter_mut().enumerate() {
            *pixel = art(x as u32, y);
        }
        Ok(())
    })
    .unwrap();
}

/// Adds a level tile that carries the distribution `detail`.
pub(crate) fn carry(
    project: &Path,
    id: &str,
    size: (u32, u32),
    detail: impl Fn(u32, u32) -> [u8; 4],
) {
    add(project, id, size, (20.0, 20.0), |x, y| art(3, x, y));
    let folder = project.join(".tiles/demo");
    let file = format!("{id}.distribution.png");
    RgbaImage::from_fn(size.0 / 8, size.1 / 8, |x, y| Rgba(detail(x, y)))
        .save(folder.join(&file))
        .unwrap();
    let mut set = tile_set::read(&folder).unwrap();
    set.tiles.last_mut().unwrap().distribution = Some(file);
    tile_set::write(&folder, &set).unwrap();
}

/// A project with ground from 0 to 100 elmos and two tiles: `hill`, 256 square and from
/// 10 to 50 high, and `flat`, 128 square at 20.
pub(crate) fn project() -> PathBuf {
    let folder = temp_dir("tile-ground");
    RgbImage::from_fn(SIDE, SIDE, |x, y| Rgb(ground(x, y)))
        .save(folder.join("texture.png"))
        .unwrap();
    Words::from_fn(SAMPLES, SAMPLES, |x, z| Luma([words(x, z)]))
        .save(folder.join("heightmap.png"))
        .unwrap();
    add(&folder, "hill", (256, 256), (10.0, 50.0), |x, y| {
        art(1, x, y)
    });
    add(&folder, "flat", (128, 128), (20.0, 20.0), |x, y| {
        art(2, x, y)
    });
    folder
}

pub(crate) fn opts() -> CompileOpts {
    serde_json::from_value(json!({
        "maintexture": "texture.png", "outSuffix": "m", "heightmap": "heightmap.png",
        "minh": 0, "maxh": 100, "noclamp": true,
    }))
    .unwrap()
}

/// Tiles of the set `demo`, each with its x, z and height.
pub(crate) fn placed(folder: &Path, tiles: &[(&str, i32, i32, f64)]) -> Placed {
    let tiles: Vec<Value> = tiles
        .iter()
        .enumerate()
        .map(|(n, (tile, x, z, height))| {
            json!({
                "id": format!("t{n}"), "set": "demo", "tile": tile,
                "x": x, "z": z, "height": height, "label": "kept by the document",
            })
        })
        .collect();
    serde_json::from_value(json!({ "folder": folder, "tiles": tiles })).unwrap()
}

fn run(folder: &Path, tiles: &[(&str, i32, i32, f64)]) -> CompileOpts {
    apply(
        opts(),
        Some(&placed(folder, tiles)),
        folder,
        &Cancel::default(),
    )
    .unwrap()
}

/// The two files that a compile with some options reads.
struct Written {
    ground: RgbImage,
    words: Words,
    range: (f64, f64),
}

impl Written {
    fn of(opts: &CompileOpts) -> Self {
        Self {
            ground: image::open(&opts.maintexture).unwrap().into_rgb8(),
            words: image::open(opts.heightmap.as_ref().unwrap())
                .unwrap()
                .into_luma16(),
            range: (opts.minh.unwrap(), opts.maxh.unwrap()),
        }
    }

    /// Checks the height in elmos of a sample, to within one step of the file.
    #[track_caller]
    fn near(&self, x: u32, z: u32, wanted: f64) {
        let step = (self.range.1 - self.range.0) / 65535.0;
        let found = height_of(self.words.get_pixel(x, z)[0], self.range);
        assert!(
            (found - wanted).abs() <= step,
            "{found} at {x}, {z} is not {wanted}"
        );
    }
}

fn fitted(across: u32, down: u32, art: impl Fn(u32, u32) -> [u8; 3]) -> RgbImage {
    let mut picture = RgbImage::from_fn(across, down, |x, y| Rgb(art(x, y)));
    coilbox_ta::fit_blocks(&mut picture, across as usize, 3);
    picture
}

#[test]
fn a_tile_is_where_it_was_placed_and_the_authors_ground_is_elsewhere() {
    let folder = project();
    let sources = || ["texture.png", "heightmap.png"].map(|n| fs::read(folder.join(n)).unwrap());
    let before = sources();
    let written = Written::of(&run(&folder, &[("hill", 256, 512, 5.0)]));

    let hill = fitted(256, 256, |x, y| art(1, x, y));
    for (x, y, pixel) in written.ground.enumerate_pixels() {
        let inside = (256..512).contains(&x) && (512..768).contains(&y);
        let want = if inside {
            hill.get_pixel(x - 256, y - 512).0
        } else {
            ground(x, y)
        };
        assert_eq!(pixel.0, want, "{x}, {y}");
    }
    // No tile is outside the author's range, so that and the words stay.
    assert_eq!(written.range, (0.0, 100.0));
    for (x, z, word) in written.words.enumerate_pixels() {
        if (32..=64).contains(&x) && (64..=96).contains(&z) {
            written.near(x, z, 15.0 + f64::from(x - 32) / 32.0 * 40.0);
        } else {
            assert_eq!(word[0], words(x, z), "{x}, {z}");
        }
    }
    assert_eq!(before, sources());
}

#[test]
fn a_tall_or_deep_tile_widens_the_range_and_the_authors_ground_stays_as_high() {
    let folder = project();
    let tiles = [("hill", 0, 0, 300.0), ("flat", 512, 512, -80.0)];
    let written = Written::of(&run(&folder, &tiles));
    assert_eq!(written.range, (-60.0, 350.0));
    written.near(0, 5, 310.0);
    written.near(32, 5, 350.0);
    written.near(70, 70, -60.0);
    for (x, z) in [(128, 0), (100, 128), (3, 90)] {
        written.near(x, z, height_of(words(x, z), (0.0, 100.0)));
    }
}

/// `compiledHeightGrid` answers these for the same grid, in `terrainLayers.test.ts`.
#[test]
fn the_authors_heights_are_resized_and_stretched_as_mapcompile_does() {
    let small = Words::from_fn(3, 2, |x, z| Luma([(1000 + x * 500 + z * 3000) as u16]));
    let resized = [
        1000, 1000, 1500, 1500, 2000, 1000, 1000, 1500, 1500, 2000, 4000, 4000, 4500, 4500, 5000,
    ];
    assert_eq!(compiled(&small, (5, 3), true), resized);
    let stretched = [
        0, 0, 8191, 8191, 16383, 0, 0, 8191, 8191, 16383, 49151, 49151, 57343, 57343, 65535,
    ];
    assert_eq!(compiled(&small, (5, 3), false), stretched);
    let level = Words::from_pixel(3, 3, Luma([500]));
    assert_eq!(compiled(&level, (3, 3), false), [0; 9]);
}

#[test]
fn clamping_moves_the_authors_ground_and_no_tile() {
    let folder = project();
    // From 13107 to 26214, a fifth and two fifths of all there is.
    Words::from_fn(SAMPLES, SAMPLES, |x, _| {
        Luma([(13107 + x * 13107 / 128) as u16])
    })
    .save(folder.join("heightmap.png"))
    .unwrap();
    let mut given = opts();
    given.noclamp = false;
    let tiles = placed(&folder, &[("flat", 0, 0, 0.0)]);
    let out = apply(given, Some(&tiles), &folder, &Cancel::default()).unwrap();
    assert!(out.noclamp);
    let written = Written::of(&out);
    written.near(128, 60, 100.0);
    written.near(0, 60, 0.0);
    written.near(5, 5, 20.0);
}

/// The layouts that `tileGround.test.ts` tests the view's rules with.
#[test]
fn the_shared_layouts_have_the_owners_and_heights_they_should() {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Area {
        x: i64,
        z: i64,
        size_x: u32,
        size_z: u32,
        inside: f64,
        edge: f64,
    }
    #[derive(Deserialize)]
    struct Layout {
        name: String,
        ground: f64,
        tiles: Vec<Area>,
        owners: Vec<String>,
        samples: Vec<(usize, usize, i64, f64)>,
    }
    #[derive(Deserialize)]
    struct Layouts {
        layouts: Vec<Layout>,
    }
    let Layouts { layouts } = serde_json::from_str(LAYOUTS).unwrap();
    assert!(!layouts.is_empty());
    for layout in layouts {
        let covers: Vec<Cover> = layout
            .tiles
            .iter()
            .map(|area| Cover {
                corner: (area.x / 128, area.z / 128),
                size: (area.size_x / 128, area.size_z / 128),
            })
            .collect();
        let owners = Owners::new((8, 8), &covers.iter().collect::<Vec<_>>());
        let shown = |row| {
            let square = |column| owners.at(column, row);
            let text = (0..8).map(|column| square(column).map_or(".".into(), |n| n.to_string()));
            text.collect::<String>()
        };
        let rows: Vec<String> = (0..8).map(shown).collect();
        assert_eq!(rows, layout.owners, "{}", layout.name);

        let columns = owners.columns();
        let height = |at: usize| {
            let (x, z) = (at % columns, at / columns);
            let Some(tile) = owners.of_sample(x, z).map(|n| &layout.tiles[n]) else {
                return layout.ground;
            };
            let edge = |at: usize, from: i64, size: u32| {
                let at = at as i64 * 8 - from;
                at == 0 || at == i64::from(size)
            };
            if edge(x, tile.x, tile.size_x) || edge(z, tile.z, tile.size_z) {
                tile.edge
            } else {
                tile.inside
            }
        };
        let mut heights: Vec<f64> = (0..columns * columns).map(height).collect();
        owners.fill_trenches(&mut heights);
        let found: Vec<_> = layout
            .samples
            .iter()
            .map(|&(x, z, ..)| {
                let owner = owners.of_sample(x / 8, z / 8).map_or(-1, |n| n as i64);
                (x, z, owner, heights[z / 8 * columns + x / 8])
            })
            .collect();
        assert_eq!(found, layout.samples, "{}", layout.name);
    }
}

#[test]
fn the_later_of_two_tiles_shows_in_both_files() {
    let folder = project();
    let tiles = [("hill", 0, 0, 0.0), ("flat", 128, 128, 5.0)];
    let written = Written::of(&run(&folder, &tiles));
    written.near(16, 20, 25.0);
    written.near(15, 20, 10.0 + 15.0 / 32.0 * 40.0);
    assert_eq!(written.ground.get_pixel(130, 130)[0], 202);
    assert_eq!(written.ground.get_pixel(127, 130)[0], 201);
}

/// #6603. The edges of the two tiles are deep, and the ground inside them is not.
#[test]
fn a_trench_between_two_tiles_is_not_in_the_heightmap() {
    let folder = project();
    let path = folder.join(".tiles/demo");
    let mut set = tile_set::read(&path).unwrap();
    let deck = Tile {
        id: "deck".to_string(),
        lowest: -50.0,
        highest: 5.0,
        ..set.tile("flat").unwrap().clone()
    };
    let edge = |n: u32| n == 0 || n == 16;
    let heights: Vec<u16> = (0..17 * 17)
        .map(|at| {
            if edge(at % 17) || edge(at / 17) {
                0
            } else {
                u16::MAX
            }
        })
        .collect();
    tile_set::add_tile(&path, &mut set, deck, &heights, |_, _| Ok(())).unwrap();
    let written = Written::of(&run(
        &folder,
        &[("deck", 512, 512, 0.0), ("deck", 640, 512, 0.0)],
    ));
    for z in 64..=80 {
        written.near(80, z, 5.0);
    }
}

#[test]
fn a_tile_over_the_edge_of_the_map_is_cut_there() {
    let folder = project();
    let hill = fitted(256, 256, |x, y| art(1, x, y));
    for (x, z) in [
        (-128, 384),
        (896, 384),
        (384, -128),
        (384, 896),
        (-128, -128),
        (896, -128),
        (-128, 896),
        (896, 896),
    ] {
        let written = Written::of(&run(&folder, &[("hill", x, z, 0.0)]));
        for (px, py, pixel) in written.ground.enumerate_pixels() {
            let (on_x, on_y) = (px as i32 - x, py as i32 - z);
            let inside = (0..256).contains(&on_x) && (0..256).contains(&on_y);
            let want = if inside {
                hill.get_pixel(on_x as u32, on_y as u32).0
            } else {
                ground(px, py)
            };
            assert_eq!(pixel.0, want, "{px}, {py} with the tile at {x}, {z}");
        }
        for (sx, sz, word) in written.words.enumerate_pixels() {
            let (on_x, on_z) = (sx as i32 - x / 8, sz as i32 - z / 8);
            if (0..=32).contains(&on_x) && (0..=32).contains(&on_z) {
                written.near(sx, sz, 10.0 + f64::from(on_x) / 32.0 * 40.0);
            } else {
                assert_eq!(word[0], words(sx, sz));
            }
        }
    }
    // One wholly off it changes nothing.
    let written = Written::of(&run(&folder, &[("hill", 1024, 0, 900.0)]));
    assert_eq!(written.range, (0.0, 100.0));
    let mut pixels = written.ground.enumerate_pixels();
    assert!(pixels.all(|(x, y, pixel)| pixel.0 == ground(x, y)));
}

#[test]
fn only_a_picture_with_a_palette_is_fitted() {
    // Speckle, which a block of the map file cannot hold as it is.
    let speckle = |x: u32, y: u32| {
        let n = (x * 7 + y * 13) % 16;
        [(n * 16) as u8, ((n * 5) % 16 * 16) as u8, 90]
    };
    let colours = |count: u32| {
        move |x: u32, y: u32| {
            let n = (x + y * 128) % count;
            [n as u8, (n / 256 * 40) as u8, (n * 91) as u8]
        }
    };
    let folder = project();
    let level = (0.0, 0.0);
    add(&folder, "speckle", (128, 128), level, speckle);
    add(&folder, "most", (128, 128), level, colours(256));
    add(&folder, "photo", (128, 128), level, colours(257));
    let tiles = [
        ("speckle", 0, 0, 5.0),
        ("most", 128, 0, 5.0),
        ("photo", 256, 0, 5.0),
    ];
    let written = Written::of(&run(&folder, &tiles));
    let shown = |x: u32| image::imageops::crop_imm(&written.ground, x, 0, 128, 128).to_image();
    let plain =
        |art: &dyn Fn(u32, u32) -> [u8; 3]| RgbImage::from_fn(128, 128, |x, y| Rgb(art(x, y)));
    assert_eq!(shown(0), fitted(128, 128, speckle));
    assert_ne!(shown(0), plain(&speckle));
    assert_eq!(shown(128), fitted(128, 128, colours(256)));
    assert_eq!(shown(256), plain(&colours(257)));
}

#[test]
fn a_tile_closes_a_hole_in_the_ground() {
    let folder = project();
    let save = |solid_from: u32| {
        RgbaImage::from_fn(SIDE, SIDE, |x, y| {
            let [r, g, b] = ground(x, y);
            Rgba([r, g, b, if x >= solid_from { 255 } else { 0 }])
        })
        .save(folder.join("texture.png"))
        .unwrap();
        let out = run(&folder, &[("flat", 0, 0, 0.0)]);
        image::open(&out.maintexture).unwrap()
    };
    let written = save(300).into_rgba8();
    assert_eq!(written.get_pixel(5, 5)[3], 255);
    assert_eq!(written.get_pixel(5, 200)[3], 0);
    assert_eq!(written.get_pixel(400, 200)[3], 255);
    // One that is clear everywhere is solid to `mapcompile`, and has to stay so.
    assert!(!save(SIDE).color().has_alpha());
}

fn made(folder: &Path, tiles: &[(&str, i32, i32, f64)]) -> Made {
    Made {
        metal_image: None,
        vent_mark: None,
        height_convert: Some(serde_json::from_value(json!({ "folder": folder })).unwrap()),
        tiles: Some(placed(folder, tiles)),
        patches: None,
        materials: None,
        look: None,
        rooms: None,
    }
}

#[test]
fn a_mark_is_stamped_on_the_tile() {
    let folder = project();
    RgbImage::from_pixel(8, 8, Rgb([1, 2, 3]))
        .save(folder.join("vent.png"))
        .unwrap();
    let mut made = made(&folder, &[("flat", 0, 0, 0.0)]);
    let stamp = json!({
        "folder": folder, "picture": folder.join("vent.png"),
        "vents": [{ "x": 64, "z": 64 }],
    });
    made.vent_mark = Some(serde_json::from_value::<vent_mark::Stamp>(stamp).unwrap());
    let out = prepare(opts(), made, &folder, &Cancel::default()).unwrap();
    let texture = image::open(&out.maintexture).unwrap().into_rgb8();
    assert_eq!(texture.get_pixel(64, 64).0, [1, 2, 3]);
    assert_eq!(texture.get_pixel(20, 64)[0], 202);
    assert_eq!(texture.get_pixel(500, 64).0, ground(500, 64));
}

#[test]
fn the_authors_mips_are_copied_only_for_tiles() {
    let folder = project();
    RgbImage::new(512, 512)
        .save(folder.join("mip1.png"))
        .unwrap();
    let mut given = opts();
    given.mip1 = Some("mip1.png".to_string());
    let without = prepare(
        given.clone(),
        made(&folder, &[]),
        &folder,
        &Cancel::default(),
    )
    .unwrap();
    assert_eq!(without.mip1.as_deref(), Some("mip1.png"));
    let with = prepare(
        given,
        made(&folder, &[("flat", 0, 0, 0.0)]),
        &folder,
        &Cancel::default(),
    )
    .unwrap();
    assert_ne!(with.mip1.as_deref(), Some("mip1.png"));
}

#[test]
fn a_map_with_tiles_or_a_mark_keeps_each_square_of_its_ground() {
    let folder = project();
    RgbImage::new(8, 8).save(folder.join("mark.png")).unwrap();
    let mark = || {
        let marks = [json!({ "picture": "mark.png", "x": 64, "z": 64 })];
        let stamp = json!({ "folder": folder, "vents": [], "marks": marks });
        serde_json::from_value::<vent_mark::Stamp>(stamp).unwrap()
    };
    let threshold = |given: Option<f64>, tiles: &[(&str, i32, i32, f64)], marked: bool| {
        let mut opts = opts();
        opts.th = given;
        let mut made = made(&folder, tiles);
        made.vent_mark = marked.then(mark);
        prepare(opts, made, &folder, &Cancel::default()).unwrap().th
    };
    let tiles = [("flat", 0, 0, 0.0)];
    for (tiles, marked) in [(&tiles[..], false), (&[], true)] {
        assert_eq!(threshold(None, tiles, marked), Some(0.0));
        assert_eq!(threshold(Some(0.5), tiles, marked), Some(0.5));
    }
    assert_eq!(threshold(None, &[], false), None);
}

#[test]
fn a_decompiled_map_keeps_each_square_of_its_ground() {
    let folder = project();
    let threshold = |given: Option<f64>| {
        let mut opts = opts();
        opts.th = given;
        let made = made(&folder, &[]);
        prepare(opts, made, &folder, &Cancel::default()).unwrap().th
    };
    assert_eq!(threshold(None), None);
    std::fs::write(
        folder.join("Makefile"),
        "m.smf: texture.png\n\tspringMapConvNG -t texture.png -th 0.8\n",
    )
    .unwrap();
    assert_eq!(threshold(None), Some(0.0));
    assert_eq!(threshold(Some(0.5)), Some(0.5));
}

#[test]
fn a_project_with_no_tiles_compiles_its_own_files() {
    let folder = project();
    let mut want = opts();
    let minimap = folder.join(minimap::WRITTEN_FILE);
    want.minimap = Some(minimap.to_string_lossy().into_owned());
    for tiles in [None, Some(placed(&folder, &[]))] {
        let made = Made {
            tiles,
            ..made(&folder, &[])
        };
        let out = prepare(opts(), made, &folder, &Cancel::default()).unwrap();
        assert_eq!(format!("{out:?}"), format!("{want:?}"));
        assert!(!folder.join(HEIGHT_FILE).exists());
    }
}

#[test]
fn a_raw_heightmap_goes_under_the_tiles() {
    let folder = project();
    let bytes: Vec<u8> = (0..SAMPLES * SAMPLES)
        .flat_map(|at| words(at % SAMPLES, at / SAMPLES).to_le_bytes())
        .collect();
    fs::write(folder.join("heights.raw"), bytes).unwrap();
    let mut given = opts();
    given.heightmap = Some("heights.raw".to_string());
    let made = made(&folder, &[("flat", 0, 0, 0.0)]);
    let written = Written::of(&prepare(given, made, &folder, &Cancel::default()).unwrap());
    written.near(3, 3, 20.0);
    assert_eq!(written.words.get_pixel(90, 40)[0], words(90, 40));
}

#[test]
fn a_lobby_picture_does_not_replace_the_authors_heightmap() {
    let folder = project();
    let mut given = opts();
    given.out_suffix = "heightmap".to_string();
    let made = made(&folder, &[("flat", 0, 0, 0.0)]);
    let error = prepare(given, made, &folder, &Cancel::default()).unwrap_err();
    assert!(
        error.contains("heightmap.png is one of your source files"),
        "{error}"
    );
}

/// Changes a project with two tiles, and checks that the compile then stops with `why`
/// and writes nothing.
#[track_caller]
fn refused(why: &[&str], change: impl FnOnce(&Path, &mut CompileOpts, &mut Placed)) {
    let left = left_by_refused(why, change);
    assert!(left.is_empty(), "{left:?} was written");
}

/// The same for a fault in the picture of a tile. The heights are written by then, which do
/// not go by it.
#[track_caller]
fn picture_refused(why: &[&str], change: impl FnOnce(&Path, &mut CompileOpts, &mut Placed)) {
    let mut left = left_by_refused(why, change);
    left.retain(|name| ![HEIGHT_FILE, RECORD_FILE].contains(&name.as_str()));
    assert!(left.is_empty(), "{left:?} was written");
}

/// The files of coilbox's that a compile leaves which stops with `why`.
#[track_caller]
fn left_by_refused(
    why: &[&str],
    change: impl FnOnce(&Path, &mut CompileOpts, &mut Placed),
) -> Vec<String> {
    let folder = project();
    let mut placed = placed(&folder, &[("flat", 512, 0, 0.0), ("hill", 0, 0, 0.0)]);
    let mut given = opts();
    change(&folder, &mut given, &mut placed);
    let error = apply(given, Some(&placed), &folder, &Cancel::default()).unwrap_err();
    for part in why {
        assert!(error.contains(part), "{part:?} is not in {error:?}");
    }
    fs::read_dir(&folder)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .filter(|name| name.starts_with("coilbox-"))
        .collect()
}

/// Cuts a file short where its pixels are, so that its header still reads.
fn cut(path: &Path) {
    let bytes = fs::read(path).unwrap();
    fs::write(path, &bytes[..bytes.len() / 2]).unwrap();
}

const HILL: &str = "Tile \"hill\" of the set \"demo\"";

#[test]
fn a_tile_whose_files_cannot_be_used_stops_the_compile_and_is_named() {
    refused(
        &["\"hill\" of the set \"other\"", "no copy"],
        |_, _, placed| placed.tiles[1].set = "other".to_string(),
    );
    refused(
        &["\"valley\" of the set \"demo\"", "does not have it"],
        |_, _, placed| placed.tiles[1].tile = "valley".to_string(),
    );
    let remove = |folder: &Path, name| {
        fs::remove_file(folder.join(".tiles/demo").join(name)).unwrap();
    };
    let cut = |folder: &Path, name| cut(&folder.join(".tiles/demo").join(name));
    let name = "hill.height.png";
    refused(&[HILL, name, "missing"], |folder, _, _| {
        remove(folder, name)
    });
    refused(&[HILL, name, "could not be read"], |folder, _, _| {
        cut(folder, name)
    });
    let name = "hill.png";
    picture_refused(&[HILL, name, "missing"], |folder, _, _| {
        remove(folder, name)
    });
    picture_refused(&[HILL, name, "could not be read"], |folder, _, _| {
        cut(folder, name)
    });
    picture_refused(&[HILL, "8 by 8 pixels"], |folder, _, _| {
        let path = folder.join(".tiles/demo/hill.png");
        RgbImage::new(8, 8).save(path).unwrap();
    });
}

#[test]
fn a_placement_that_cannot_be_is_refused_by_name() {
    for id in ["../demo", "", ".demo", "a/b"] {
        refused(&["is not an id"], |_, _, placed| {
            placed.tiles[1].set = id.to_string();
        });
        refused(&["is not an id"], |_, _, placed| {
            placed.tiles[1].tile = id.to_string();
        });
    }
    for at in [64.0, 0.5, f64::NAN, f64::INFINITY] {
        refused(&[HILL, "its x is", "multiple of 128"], |_, _, placed| {
            placed.tiles[1].x = at;
        });
        refused(&[HILL, "its z is", "multiple of 128"], |_, _, placed| {
            placed.tiles[1].z = at;
        });
    }
    for height in [f64::NAN, f64::NEG_INFINITY, 1e300] {
        refused(&[HILL, "its height cannot be"], |_, _, placed| {
            placed.tiles[1].height = height;
        });
    }
    // Far away is off the map, and no more than that.
    let folder = project();
    let mut far = placed(&folder, &[("hill", 0, 0, 0.0)]);
    (far.tiles[0].x, far.tiles[0].z) = (128.0 * 1e30, -128.0 * 1e30);
    apply(opts(), Some(&far), &folder, &Cancel::default()).unwrap();
}

#[test]
fn what_tiles_need_is_named_when_it_is_not_there() {
    refused(&["Heightmap"], |_, opts, _| opts.heightmap = None);
    refused(&["Min height"], |_, opts, _| opts.minh = None);
    refused(&["Max height"], |_, opts, _| opts.maxh = None);
    refused(&["1000 × 1024px", "multiple of 1024"], |folder, _, _| {
        let path = folder.join("texture.png");
        RgbImage::new(1000, 1024).save(path).unwrap();
    });
}

#[cfg(unix)]
#[test]
fn a_tiles_folder_that_is_a_link_is_refused() {
    for linked in [".tiles", ".tiles/demo"] {
        refused(&["is not a folder"], |folder, _, _| {
            let away = temp_dir("tile-outside").join("moved");
            fs::rename(folder.join(linked), &away).unwrap();
            std::os::unix::fs::symlink(&away, folder.join(linked)).unwrap();
        });
    }
}

#[test]
fn a_file_written_here_is_not_taken_for_the_authors_own() {
    for name in [HEIGHT_FILE, GROUND_FILE] {
        let folder = project();
        run(&folder, &[("flat", 0, 0, 0.0)]);
        let was = fs::read(folder.join(name)).unwrap();
        let mut given = opts();
        if name == HEIGHT_FILE {
            given.heightmap = Some(name.to_string());
        } else {
            given.maintexture = name.to_string();
        }
        let tiles = placed(&folder, &[("hill", 0, 0, 0.0)]);
        let error = apply(given, Some(&tiles), &folder, &Cancel::default()).unwrap_err();
        assert!(error.contains(name), "{error}");
        assert_eq!(fs::read(folder.join(name)).unwrap(), was);
    }
}

#[test]
fn a_damaged_tile_that_is_not_placed_does_not_stop_a_compile() {
    for damage in [
        (|path: &Path| fs::remove_file(path).unwrap()) as fn(&Path),
        cut,
    ] {
        let folder = project();
        damage(&folder.join(".tiles/demo/hill.png"));
        run(&folder, &[("flat", 0, 0, 0.0)]);
    }
}

#[test]
fn the_files_are_written_again_only_when_something_changed() {
    let folder = project();
    let tiles = [("hill", 0, 0, 0.1), ("flat", 512, 512, 0.0)];
    let first = run(&folder, &tiles);
    let stamps = || [GROUND_FILE, HEIGHT_FILE].map(|name| stamp(&folder.join(name)).unwrap());
    // Longer than the clock of a file takes to move on.
    let wait = || std::thread::sleep(std::time::Duration::from_millis(20));
    let was = stamps();
    wait();
    let again = run(&folder, &tiles);
    assert_eq!(stamps(), was);
    assert_eq!(format!("{first:?}"), format!("{again:?}"));

    let changed = |what: &str, act: &dyn Fn()| {
        let was = stamps();
        wait();
        act();
        assert_ne!(stamps(), was, "{what}");
    };
    changed("moved", &|| {
        run(&folder, &[("hill", 128, 0, 0.1), tiles[1]]);
    });
    changed("reordered", &|| {
        run(&folder, &[tiles[1], ("hill", 128, 0, 0.1)]);
    });
    changed("another range", &|| {
        let mut given = opts();
        given.maxh = Some(120.0);
        apply(
            given,
            Some(&placed(&folder, &tiles)),
            &folder,
            &Cancel::default(),
        )
        .unwrap();
    });
    let blended = || run_blended(&folder, &tiles, 32);
    changed("another width", &|| drop(blended()));
    let was = stamps();
    wait();
    blended();
    assert_eq!(stamps(), was);
    let painted = |light: f32| {
        let mut tiles = placed(&folder, &tiles);
        tiles.paint = Some(paint([light, 1.0, 1.0]));
        apply(opts(), Some(&tiles), &folder, &Cancel::default()).unwrap();
    };
    changed("water to paint for", &|| painted(0.5));
    changed("other water", &|| painted(0.6));
    let was = stamps();
    wait();
    painted(0.6);
    assert_eq!(stamps(), was);
    changed("a new heightmap", &|| {
        Words::new(SAMPLES, SAMPLES)
            .save(folder.join("heightmap.png"))
            .unwrap();
        run(&folder, &tiles);
    });
    let path = folder.join(HEIGHT_FILE);
    fs::write(&path, "x").unwrap();
    let written = Written::of(&run(&folder, &tiles));
    written.near(20, 20, 10.1 + 20.0 / 32.0 * 40.0);
}

/// A project can come from a stranger, who can put a link where a file will be written.
#[cfg(unix)]
#[test]
fn a_link_where_a_file_is_written_is_replaced_and_not_followed() {
    let folder = project();
    let theirs = temp_dir("tile-ground-link").join("theirs.txt");
    let names = [GROUND_FILE, HEIGHT_FILE, RECORD_FILE];
    fs::write(&theirs, "not yours").unwrap();
    for name in names {
        std::os::unix::fs::symlink(&theirs, folder.join(name)).unwrap();
    }
    let written = Written::of(&run(&folder, &[("flat", 0, 0, 0.0)]));
    written.near(3, 3, 20.0);
    assert_eq!(fs::read_to_string(&theirs).unwrap(), "not yours");
    for name in [GROUND_FILE, HEIGHT_FILE, RECORD_FILE] {
        let found = fs::symlink_metadata(folder.join(name)).unwrap();
        assert!(found.is_file(), "{name} is still a link");
    }
}

#[test]
fn a_cancelled_compile_stops_while_the_tiles_are_drawn() {
    let folder = project();
    let cancel = Cancel::default();
    cancel.0.store(true, std::sync::atomic::Ordering::SeqCst);
    let tiles = placed(&folder, &[("flat", 0, 0, 0.0)]);
    let error = apply(opts(), Some(&tiles), &folder, &cancel).unwrap_err();
    assert_eq!(error, "run was cancelled");
    let made = made(&folder, &[("flat", 0, 0, 0.0)]);
    let error = prepare(opts(), made, &folder, &cancel).unwrap_err();
    assert_eq!(error, "run was cancelled");
    for name in [GROUND_FILE, HEIGHT_FILE, RECORD_FILE] {
        assert!(!folder.join(name).exists(), "{name} was written");
    }
}

#[test]
fn the_heights_written_alone_are_those_that_compile_writes() {
    let folder = project();
    let tiles = placed(
        &folder,
        &[("hill", 128, 0, 80.0), ("flat", -128, 256, -30.0)],
    );
    let alone = || {
        let source = folder.join("heightmap.png");
        write_heights(&tiles, Some(&source), (SIDE, SIDE), (0.0, 100.0), true).unwrap()
    };
    let (path, range) = alone();
    let out = apply(opts(), Some(&tiles), &folder, &Cancel::default()).unwrap();
    let compiled = PathBuf::from(out.heightmap.unwrap());
    assert_eq!(fs::read(&path).unwrap(), fs::read(&compiled).unwrap());
    assert_eq!((out.minh, out.maxh), (Some(range.0), Some(range.1)));
}

/// `mapcompile` reads the file after `apply` is done, and the author can move a tile
/// before it has.
#[test]
fn the_heights_written_alone_leave_those_of_a_compile_as_they_were() {
    let folder = project();
    let tiles = placed(&folder, &[("hill", 128, 0, 80.0)]);
    let out = apply(opts(), Some(&tiles), &folder, &Cancel::default()).unwrap();
    let compiled = PathBuf::from(out.heightmap.unwrap());
    let before = fs::read(&compiled).unwrap();

    let moved = placed(&folder, &[("hill", 256, 0, 20.0)]);
    let source = folder.join("heightmap.png");
    let view = |tiles: &Placed, source: &Path| {
        write_heights(tiles, Some(source), (SIDE, SIDE), (0.0, 100.0), true)
    };
    let (path, _) = view(&moved, &source).unwrap();
    assert_eq!(fs::read(&compiled).unwrap(), before);
    assert_ne!(fs::read(&path).unwrap(), before);

    let error = view(&moved, &path).unwrap_err();
    assert!(error.contains("Choose your own file"), "{error}");
}

#[cfg(unix)]
#[test]
fn the_heights_are_not_written_alone_through_a_linked_folder() {
    let mut tiles = placed(&project(), &[("hill", 128, 0, 80.0)]);
    let away = PathBuf::from(&tiles.folder);
    let before = fs::read_dir(&away).unwrap().count();
    let maps = temp_dir("tile-ground-linked").join("maps");
    std::os::unix::fs::symlink(&away, &maps).unwrap();
    tiles.folder = maps.to_string_lossy().into_owned();
    let source = maps.join("heightmap.png");
    let error = write_heights(&tiles, Some(&source), (SIDE, SIDE), (0.0, 100.0), true).unwrap_err();
    assert!(error.contains("is a link"), "{error}");
    assert_eq!(fs::read_dir(&away).unwrap().count(), before);
}

fn paint(light: [f32; 3]) -> Paint {
    let paint = json!({ "cover": 0.5, "tint": [0.0, 28.0, 92.0], "light": light });
    serde_json::from_value(paint).unwrap()
}

/// Colours that water painted for `LIGHT` can show, and more than a palette has.
fn wet(x: u32, y: u32) -> [u8; 3] {
    [
        10 + (x % 80) as u8,
        20 + (y % 100) as u8,
        50 + ((x + y) % 50) as u8,
    ]
}

const LIGHT: [f32; 3] = [0.8, 1.1, 0.7];

/// Says that the picture of a tile shows a sea, and how high its base is above that.
pub(crate) fn give_sea(project: &Path, id: &str, sea: Option<&str>, base: f64) {
    let path = project.join(".tiles/demo/tileset.json");
    let mut set: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    let mut tiles = set["tiles"].as_array_mut().unwrap().iter_mut();
    let tile = tiles.find(|tile| tile["id"] == id).unwrap();
    tile["baseHeight"] = json!(base);
    tile["sea"] = json!(sea);
    fs::write(&path, set.to_string()).unwrap();
}

/// The author's ground from 50 under the water to 50 above it, with tiles whose sea is
/// painted for `LIGHT`.
fn run_painted(folder: &Path, tiles: &[(&str, i32, i32, f64)]) -> Written {
    let mut tiles = placed(folder, tiles);
    tiles.paint = Some(paint(LIGHT));
    let mut given = opts();
    (given.minh, given.maxh) = (Some(-50.0), Some(50.0));
    Written::of(&apply(given, Some(&tiles), folder, &Cancel::default()).unwrap())
}

#[test]
fn a_tiles_sea_shows_as_its_picture_does_under_the_water() {
    let folder = project();
    add(&folder, "sea", (128, 128), (0.0, 0.0), wet);
    give_sea(&folder, "sea", Some("water"), -30.0);
    let written = run_painted(&folder, &[("sea", 256, 384, -30.0)]);
    let paint = paint(LIGHT);
    let mut changed = 0;
    for (x, y, pixel) in written.ground.enumerate_pixels() {
        if !(256..384).contains(&x) || !(384..512).contains(&y) {
            // The author's own is as it was, under water too.
            assert_eq!(pixel.0, ground(x, y), "{x}, {y}");
            continue;
        }
        let art = wet(x - 256, y - 384);
        changed += usize::from(pixel.0 != art);
        for (shown, art) in paint.shown(Shows::Sea, 30.0, pixel.0).into_iter().zip(art) {
            assert!(shown.abs_diff(art) <= 1, "{x}, {y}: {shown} for {art}");
        }
    }
    assert!(changed > 16_000, "{changed}");
}

#[test]
fn a_shallow_slope_of_a_tile_is_painted_for_its_light() {
    let folder = project();
    // Up to the east, away from the sun, which is in the west.
    add(&folder, "shore", (128, 128), (-40.0, 11.2), wet);
    give_sea(&folder, "shore", Some("water"), 0.0);
    let written = run_painted(&folder, &[("shore", 256, 384, 0.0)]);
    let rise = 51.2 / 128.0;
    let plane: Vec<f32> = (0..9).map(|at| (at % 3) as f32 * 8.0 * rise).collect();
    let slope = slope_light(3, &plane)[4];
    assert!((slope - 1.0).abs() > 0.02, "{slope}");
    let mut seen = 0;
    for x in 8..120 {
        let depth = 40.0 - x as f32 * rise;
        let pixel = written.ground.get_pixel(256 + x, 440).0;
        let art = wet(x, 56);
        if depth < 0.0 {
            assert_eq!(pixel, art, "{x}");
        } else if (0.1..10.0).contains(&depth) {
            seen += 1;
            let cover = 0.1 + 0.4 * (depth / 5.3).min(1.0);
            for (channel, tint) in [0.0, 28.0, 92.0].into_iter().enumerate() {
                let light = slope + (LIGHT[channel] - slope) * depth / 10.0;
                let shown = f32::from(pixel[channel]) * light * (1.0 - cover) + tint * cover;
                let art = f32::from(art[channel]);
                assert!((shown - art).abs() <= 1.0, "{depth}: {shown} for {art}");
            }
        }
    }
    assert!(seen > 15, "{seen}");
}

#[test]
fn land_that_was_put_under_water_is_tinted_by_it() {
    let folder = project();
    add(&folder, "field", (128, 128), (0.0, 0.0), wet);
    give_sea(&folder, "field", Some("water"), 20.0);
    add(&folder, "dry", (128, 128), (0.0, 0.0), wet);
    let tiles = [
        ("field", 0, 0, -15.0),
        ("dry", 128, 0, -15.0),
        // Its sea is above the map's here, and shows as it is.
        ("field", 256, 0, 12.0),
    ];
    let written = run_painted(&folder, &tiles);
    let paint = paint(LIGHT);
    for (x, y) in [(3, 5), (70, 64), (120, 100)] {
        let land = paint.put(Shows::Land, 15.0, wet(x, y));
        assert_ne!(land, paint.put(Shows::Sea, 15.0, wet(x, y)));
        assert_eq!(written.ground.get_pixel(x, y).0, land);
        assert_eq!(written.ground.get_pixel(128 + x, y).0, land);
        assert_eq!(written.ground.get_pixel(256 + x, y).0, wet(x, y));
    }
}

/// The picture of a tile with no sea shows the ground itself under its own water, as the
/// author's does.
#[test]
fn the_floor_of_a_tile_with_no_sea_is_not_painted_until_it_is_moved_out_of_its_water() {
    let folder = project();
    add(&folder, "coast", (128, 128), (-20.0, 20.0), wet);
    let tiles = [("coast", 0, 0, 0.0), ("coast", 128, 0, -10.0)];
    let written = run_painted(&folder, &tiles);
    let pixel = |x: u32| written.ground.get_pixel(x, 64).0;
    for x in 0..128 {
        assert_eq!(pixel(x), wet(x, 64), "{x}");
    }
    // The second is 10 lower, so that much of its land is under water now.
    for x in (0..60).chain(100..128) {
        assert_eq!(pixel(128 + x), wet(x, 64), "{x}");
    }
    for x in 66..85 {
        assert_ne!(pixel(128 + x), wet(x, 64), "{x}");
    }
}

/// The blocks are fitted last, so what `mapcompile` reads is still fitted.
#[test]
fn a_painted_sea_from_a_game_with_a_palette_is_fitted() {
    let folder = project();
    let speckle = |x: u32, y: u32| {
        let n = (x * 7 + y * 13) % 16;
        [30 + n as u8 * 3, 40 + (n * 5 % 16) as u8 * 4, 90]
    };
    add(&folder, "sea", (128, 128), (0.0, 0.0), speckle);
    give_sea(&folder, "sea", Some("water"), -30.0);
    let written = run_painted(&folder, &[("sea", 0, 0, -30.0)]);
    let shown = image::imageops::crop_imm(&written.ground, 0, 0, 128, 128).to_image();
    let paint = paint(LIGHT);
    let painted = |x, y| paint.put(Shows::Sea, 30.0, speckle(x, y));
    assert_eq!(shown, fitted(128, 128, painted));
}

#[test]
fn water_that_cannot_be_painted_for_is_refused() {
    for (light, cover) in [
        ([1.0, 0.0, 1.0], 0.5),
        ([1.0, -1.0, 1.0], 0.5),
        ([1e300, 1.0, 1.0], 0.5),
        ([1.0; 3], 1.0),
        ([1.0; 3], -0.1),
    ] {
        refused(&["The sea floor cannot be painted"], |_, _, placed| {
            let paint = json!({ "cover": cover, "tint": [0, 28, 92], "light": light });
            placed.paint = Some(serde_json::from_value(paint).unwrap());
        });
    }
}

fn run_blended(folder: &Path, tiles: &[(&str, i32, i32, f64)], blend: u32) -> Written {
    let mut tiles = placed(folder, tiles);
    tiles.blend = blend;
    Written::of(&apply(opts(), Some(&tiles), folder, &Cancel::default()).unwrap())
}

/// The layouts that `tileBlend.test.ts` and `tileHeights.test.ts` test the view with.
#[test]
fn the_shared_layouts_blend_to_the_heights_and_colours_they_should() {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Area {
        x: i64,
        z: i64,
        size_x: u32,
        size_z: u32,
        height: f64,
        colour: [u8; 3],
    }
    #[derive(Deserialize)]
    struct Blend {
        name: String,
        width: u32,
        tiles: Vec<Area>,
        samples: Vec<(usize, usize, f64)>,
        pixels: Vec<(usize, usize, [u8; 3])>,
    }
    #[derive(Deserialize)]
    struct Layouts {
        blends: Vec<Blend>,
    }
    let Layouts { blends } = serde_json::from_str(LAYOUTS).unwrap();
    assert!(!blends.is_empty());
    for blend in blends {
        let covers: Vec<Cover> = blend
            .tiles
            .iter()
            .map(|area| Cover {
                corner: (area.x / 128, area.z / 128),
                size: (area.size_x / 128, area.size_z / 128),
            })
            .collect();
        let owners = Owners::new((8, 8), &covers.iter().collect::<Vec<_>>());
        let columns = owners.columns();
        let mut heights: Vec<f64> = (0..columns * columns)
            .map(|at| {
                let tile = owners.of_sample(at % columns, at / columns);
                tile.map_or(10.0, |tile| blend.tiles[tile].height)
            })
            .collect();
        let edges: Vec<Option<Heights>> = owners
            .squares
            .iter()
            .map(|tile| tile.map(|tile| Heights::read(|_, _| blend.tiles[tile].height)))
            .collect();
        owners.blend(&mut heights, blend.width, &edges, |_| None);
        for (x, z, wanted) in blend.samples {
            let found = heights[z / 8 * columns + x / 8];
            let name = &blend.name;
            assert!((found - wanted).abs() < 1e-5, "{name}: {found} at {x}, {z}");
        }

        let picture = |tile: usize| blend.tiles[tile].colour.repeat(SQUARE * SQUARE);
        let mut joins = Joins::new(blend.width, &owners);
        for (edge, tile) in joins.edges.iter_mut().zip(&owners.squares) {
            *edge = tile.map(|tile| Colours::read(&picture(tile)));
        }
        for (x, z, wanted) in blend.pixels {
            let on_map = (x / SQUARE, z / SQUARE);
            let tile = owners.at(on_map.0, on_map.1).unwrap();
            let mut art = picture(tile);
            let shown = Shown {
                placed: tile,
                on_map,
                on_tile: (0, 0),
                way: Way::default(),
            };
            joins.blend(&owners, &shown, &mut art);
            let found = art.as_chunks::<3>().0[z % SQUARE * SQUARE + x % SQUARE];
            assert_eq!(found, wanted, "{} at {x}, {z}", blend.name);
        }
    }
}

/// The join that `seaFloor.test.ts` tests the view with.
#[test]
fn a_join_takes_a_floor_that_is_painted_for_its_colour_as_the_shared_join_says() {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Area {
        x: i64,
        z: i64,
        colour: [u8; 3],
        own_sea: Option<f64>,
    }
    #[derive(Deserialize)]
    struct Join {
        width: u32,
        colour: [u8; 3],
        heights: (f64, f64),
        tiles: Vec<Area>,
        pixels: Vec<(usize, usize, [u8; 3])>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Layouts {
        painted_join: Join,
    }
    let Layouts { painted_join: join } = serde_json::from_str(LAYOUTS).unwrap();
    let covers: Vec<Cover> = join
        .tiles
        .iter()
        .map(|area| Cover {
            corner: (area.x / 128, area.z / 128),
            size: (1, 1),
        })
        .collect();
    let owners = Owners::new((8, 8), &covers.iter().collect::<Vec<_>>());
    let columns = owners.columns();
    let (west, rise) = join.heights;
    let words: Vec<u16> = (0..columns * columns)
        .map(|at| ((at % columns) as f64 / (columns - 1) as f64 * 65535.0).round() as u16)
        .collect();
    let sea = SeaFloor {
        colour: join.colour,
        ..crate::sea_floor::tests::lava()
    };
    let range = (west, west + rise * f64::from(SIDE));
    let floor = Floor::new(&sea.paint, columns, &words, range).with_sea(Some(&sea));
    let picture = |tile: usize| join.tiles[tile].colour.repeat(SQUARE * SQUARE);
    let mut joins = Joins::new(join.width, &owners);
    for (tile, area) in join.tiles.iter().enumerate() {
        let mut seen = picture(tile);
        floor.as_seen(&sea, (tile, 0), area.own_sea, &mut seen);
        joins.edges[tile] = Some(Colours::read(&seen));
    }
    let found = |&(x, z, _): &(usize, usize, [u8; 3])| {
        let tile = x / SQUARE;
        let mut art = picture(tile);
        let shown = Shown {
            placed: tile,
            on_map: (tile, 0),
            on_tile: (0, 0),
            way: Way::default(),
        };
        joins.blend(&owners, &shown, &mut art);
        (x, z, art.as_chunks::<3>().0[z * SQUARE + x % SQUARE])
    };
    let pixels: Vec<_> = join.pixels.iter().map(found).collect();
    assert_eq!(pixels, join.pixels);
}

/// Speckle in a few shades, `base` or up to 45 brighter.
fn speckle(base: u8) -> impl Fn(u32, u32) -> [u8; 3] {
    move |x, y| {
        let n = ((x * 7 + y * 13) % 16) as u8;
        [base + n * 3, base + n * 2, base + n]
    }
}

#[test]
fn a_blend_changes_only_what_is_near_a_join_of_two_tiles() {
    let folder = project();
    add(&folder, "dark", (128, 128), (20.0, 20.0), speckle(60));
    add(&folder, "pale", (256, 128), (44.0, 44.0), speckle(140));
    // A photo is not fitted, and has to be as it was past the width too.
    let photo = |x: u32, y: u32| [x as u8, y as u8, (x ^ y) as u8];
    add(&folder, "photo", (128, 128), (5.0, 5.0), photo);
    let tiles = [
        ("dark", 256, 256, 0.0),
        ("pale", 384, 256, 0.0),
        ("photo", 256, 384, 0.0),
    ];
    let before = run_blended(&folder, &tiles, 0);
    for width in [16, 32, 48, 64] {
        let after = run_blended(&folder, &tiles, width);
        // Whether a place is by one of the two joins, one down and one across.
        let near = |x: u32, y: u32| {
            let by = 384 - width..384 + width;
            let down = (256..=384).contains(&y) && by.contains(&x);
            down || ((256..=384).contains(&x) && by.contains(&y))
        };
        let mut changed = 0;
        for (x, y, pixel) in after.ground.enumerate_pixels() {
            let same = pixel == before.ground.get_pixel(x, y);
            assert!(same || near(x, y), "{x}, {y} with a width of {width}");
            changed += u32::from(!same);
        }
        assert!(changed > width * 100, "{changed}");
        let mut changed = 0;
        for (x, z, word) in after.words.enumerate_pixels() {
            let same = word == before.words.get_pixel(x, z);
            assert!(same || near(x * 8, z * 8), "{x}, {z}");
            changed += u32::from(!same);
        }
        assert!(changed > width, "{changed}");
        after.near(48, 40, 32.0);
    }
}

#[test]
fn a_join_that_fits_is_left_alone() {
    let folder = project();
    add(&folder, "west", (128, 128), (20.0, 20.0), speckle(60));
    add(&folder, "east", (128, 128), (20.0, 20.0), speckle(70));
    let tiles = [("west", 256, 256, 0.0), ("east", 384, 256, 0.0)];
    let files = |blend| {
        run_blended(&folder, &tiles, blend);
        [GROUND_FILE, HEIGHT_FILE].map(|name| fs::read(folder.join(name)).unwrap())
    };
    assert!(files(0) == files(64));
}

/// The corners of their join are at the map's side and beside the author's ground.
#[test]
fn a_slope_up_from_the_end_of_a_join_is_no_trench() {
    let folder = project();
    // The edges of the last are lower than the ground inside them, on all four sides.
    let on_edge = |n: u32| n == 0 || n == 16;
    for id in ["east", "south", "pit"] {
        let up = |x: u32, z: u32| match id {
            "east" => x,
            "south" => z,
            _ if on_edge(x) || on_edge(z) => 0,
            _ => 16,
        };
        add(&folder, id, (128, 128), (-60.0, -10.0), speckle(60));
        let heights = Words::from_fn(17, 17, |x, z| Luma([(up(x, z) * 4095) as u16]));
        let path = format!(".tiles/demo/{id}.height.png");
        heights.save(folder.join(path)).unwrap();
    }
    let tiles = [
        ("east", 0, 0, 0.0),
        ("east", 0, 128, 0.0),
        ("east", 512, 512, 0.0),
        ("east", 512, 640, 0.0),
        ("south", 256, 0, 0.0),
        ("south", 384, 0, 0.0),
        ("pit", 768, 0, 0.0),
        ("pit", 768, 128, 0.0),
        ("pit", 896, 128, 0.0),
        ("east", 896, 512, 0.0),
        ("south", 768, 640, 0.0),
    ];
    let heights = |blend| {
        run_blended(&folder, &tiles, blend);
        fs::read(folder.join(HEIGHT_FILE)).unwrap()
    };
    assert!(heights(0) == heights(32));
}

#[test]
fn blended_tiles_meet_and_keep_their_speckle() {
    let (west, east) = (speckle(60), speckle(120));
    let picture = |art: &dyn Fn(u32, u32) -> [u8; 3]| -> Vec<u8> {
        let pixels = (0..128 * 128).flat_map(|at| art(at % 128, at / 128));
        pixels.collect()
    };
    let art = [picture(&west), picture(&east)];
    let cover = |x| Cover {
        corner: (x, 0),
        size: (1, 1),
    };
    let owners = Owners::new((2, 1), &[&cover(0), &cover(1)]);
    let mut joins = Joins::new(32, &owners);
    joins.edges = art.iter().map(|art| Some(Colours::read(art))).collect();
    let after = [0, 1].map(|tile| {
        let shown = Shown {
            placed: tile,
            on_map: (tile, 0),
            on_tile: (0, 0),
            way: Way::default(),
        };
        let mut out = art[tile].clone();
        joins.blend(&owners, &shown, &mut out);
        out
    });
    let pixel = |of: &[u8], x: usize, y: usize| of.as_chunks::<3>().0[y * 128 + x][0];
    for y in 0..128 {
        let (a, b) = (pixel(&after[0], 127, y), pixel(&after[1], 0, y));
        // The two arts have the same speckle, one pixel on.
        let (c, d) = (pixel(&art[0], 127, y), pixel(&art[1], 0, y) - 60);
        assert!((i16::from(a) - i16::from(b) - i16::from(c) + i16::from(d)).abs() <= 1);
        for x in 1..128 {
            let step = |of: &[u8]| i16::from(pixel(of, x, y)) - i16::from(pixel(of, x - 1, y));
            // What is added changes by up to 1.4 from one pixel to the next.
            assert!((step(&after[0]) - step(&art[0])).abs() <= 3, "{x}, {y}");
        }
    }
}

#[test]
fn a_blend_does_not_take_ground_across_the_water_or_dig_at_a_trench() {
    let folder = project();
    for (id, height) in [("deep", -40.0), ("high", 60.0)] {
        add(&folder, id, (128, 128), (height, height), |_, _| [9, 9, 9]);
    }
    // Its edge is deep, and the ground just inside is not.
    let path = folder.join(".tiles/demo");
    let mut set = tile_set::read(&path).unwrap();
    let deck = Tile {
        id: "deck".to_string(),
        lowest: -50.0,
        highest: 5.0,
        ..set.tile("flat").unwrap().clone()
    };
    let edge = |n: u32| n == 0 || n == 16;
    let heights: Vec<u16> = (0..17 * 17)
        .map(|at| {
            if edge(at % 17) || edge(at / 17) {
                0
            } else {
                u16::MAX
            }
        })
        .collect();
    tile_set::add_tile(&path, &mut set, deck, &heights, |_, _| Ok(())).unwrap();
    let written = run_blended(
        &folder,
        &[
            ("deep", 0, 0, 0.0),
            ("high", 128, 0, 0.0),
            ("deck", 512, 512, 0.0),
            ("high", 640, 512, -35.0),
            ("deck", 512, 768, 0.0),
            ("deck", 640, 768, 0.0),
        ],
        32,
    );
    let height = |x, z| height_of(written.words.get_pixel(x, z)[0], written.range);
    for x in 12..16 {
        assert!(height(x, 8) < 0.0, "{x}: {}", height(x, 8));
    }
    for x in 16..20 {
        assert!(height(x, 8) > 0.0, "{x}: {}", height(x, 8));
    }
    // The deck is 5 high and what is beside it 25, so they meet at 15.
    written.near(80, 72, 15.0);
    written.near(79, 72, 5.0 + 10.0 * 0.84375);
    // Two edges as deep as each other are filled, as without a blend.
    written.near(80, 104, 5.0);
}

#[test]
fn ground_level_with_its_own_sea_stays_in_it() {
    let folder = project();
    // Level with a sea that is 4.7 under the base.
    add(&folder, "shallows", (128, 128), (-4.7, -4.7), wet);
    give_sea(&folder, "shallows", Some("water"), 4.7);
    // As level, with no sea of its own.
    add(&folder, "field", (128, 128), (0.0, 0.0), wet);
    add(&folder, "high", (128, 128), (40.0, 40.0), wet);
    let tiles = [
        ("shallows", 0, 0, 15.3),
        ("high", 128, 0, 0.0),
        ("field", 0, 512, 0.0),
        ("high", 128, 512, 0.0),
    ];
    let written = run_blended(&folder, &tiles, 32);
    for x in 12..16 {
        written.near(x, 8, 10.6);
    }
    assert!(height_of(written.words.get_pixel(15, 72)[0], written.range) > 10.0);
    for off in [-1e-9, 0.0, 1e-9] {
        let height = tile_blend::lifted(-20.3 + off, 9.0, Some(-20.3));
        assert!((height + 20.3).abs() < 1e-6, "{height}");
    }
}

#[test]
fn a_sea_is_blended_before_it_is_painted() {
    let folder = project();
    add(&folder, "west", (128, 128), (0.0, 0.0), |_, _| [40, 70, 80]);
    add(&folder, "east", (128, 128), (0.0, 0.0), |_, _| {
        [80, 110, 120]
    });
    for id in ["west", "east"] {
        give_sea(&folder, id, Some("water"), -30.0);
    }
    let mut tiles = placed(&folder, &[("west", 0, 0, -30.0), ("east", 128, 0, -30.0)]);
    tiles.paint = Some(paint(LIGHT));
    tiles.blend = 32;
    let mut given = opts();
    (given.minh, given.maxh) = (Some(-50.0), Some(50.0));
    let written = Written::of(&apply(given, Some(&tiles), &folder, &Cancel::default()).unwrap());
    for x in [127, 128] {
        let floor = written.ground.get_pixel(x, 64).0;
        let shown = paint(LIGHT).shown(Shows::Sea, 30.0, floor);
        for (shown, wanted) in shown.into_iter().zip([60u8, 90, 100]) {
            assert!(shown.abs_diff(wanted) <= 1, "{x}: {shown} for {wanted}");
        }
    }
}

#[test]
fn a_width_that_is_not_one_of_them_is_refused() {
    refused(&["blended over 24 elmos"], |_, _, placed| placed.blend = 24);
}

/// Heights that go up by 0.1 for each sample to the east and by 1 for each to the south, and
/// a picture with a colour of its own for each pixel.
fn add_oblong(folder: &Path) {
    let level = (0.0, 65.535);
    add(folder, "oblong", (384, 256), level, |x, y| {
        [x as u8, y as u8, (x >> 8) as u8]
    });
    let path = folder.join(".tiles/demo/oblong.height.png");
    let heights = Words::from_fn(49, 33, |x, z| Luma([(x * 100 + z * 1000) as u16]));
    heights.save(path).unwrap();
}

/// A tile that lies as the two fields in `way` say.
fn turned(folder: &Path, tile: (&str, i32, i32, f64), way: &Value) -> Placed {
    let mut one = json!({
        "id": "t0", "set": "demo", "tile": tile.0, "x": tile.1, "z": tile.2, "height": tile.3,
    });
    for (key, value) in way.as_object().unwrap() {
        one[key] = value.clone();
    }
    serde_json::from_value(json!({ "folder": folder, "tiles": [one] })).unwrap()
}

/// The turns that `tileTurn.test.ts` tests the view with.
#[test]
fn a_tile_lies_in_each_of_the_eight_ways_as_the_shared_layouts_say() {
    #[derive(Deserialize)]
    struct Turn {
        name: String,
        way: Value,
        owners: Vec<String>,
        samples: Vec<(u32, u32, f64)>,
        pixels: Vec<(u32, u32, (u32, u32))>,
    }
    #[derive(Deserialize)]
    struct Layouts {
        turns: Vec<Turn>,
    }
    let Layouts { turns } = serde_json::from_str(LAYOUTS).unwrap();
    assert_eq!(turns.len(), 8);
    let folder = project();
    add_oblong(&folder);
    for turn in turns {
        let placed = turned(&folder, ("oblong", 256, 384, 0.0), &turn.way);
        let shows = squares(&placed, (SIDE, SIDE), |_| true).unwrap();
        let rows: Vec<String> = shows
            .chunks(8)
            .map(|row| row.iter().map(|&is| if is { '0' } else { '.' }).collect())
            .collect();
        assert_eq!(rows, turn.owners, "{}", turn.name);
        let out = apply(opts(), Some(&placed), &folder, &Cancel::default()).unwrap();
        let written = Written::of(&out);
        for (x, z, height) in turn.samples {
            written.near(x / 8, z / 8, height);
        }
        for (x, z, (column, row)) in turn.pixels {
            let wanted = [column as u8, row as u8, (column >> 8) as u8];
            let found = written.ground.get_pixel(x, z).0;
            assert_eq!(found, wanted, "{} at {x}, {z}", turn.name);
        }
        // Past it is the author's.
        assert_eq!(written.ground.get_pixel(255, 400).0, ground(255, 400));
    }
}

/// Its heights go up to the south once it is turned, and the sun is where it was.
#[test]
fn a_turned_tile_with_a_sea_is_painted_for_its_slope_as_it_lies() {
    let folder = project();
    add(&folder, "shore", (128, 128), (-40.0, 11.2), wet);
    give_sea(&folder, "shore", Some("water"), 0.0);
    let mut tiles = turned(&folder, ("shore", 256, 384, 0.0), &json!({ "turn": 1 }));
    tiles.paint = Some(paint(LIGHT));
    let mut given = opts();
    (given.minh, given.maxh) = (Some(-50.0), Some(50.0));
    let written = Written::of(&apply(given, Some(&tiles), &folder, &Cancel::default()).unwrap());
    let rise = 51.2 / 128.0;
    // The light on a slope up to the east, and on one up to the south.
    let light = |along: fn(usize) -> usize| {
        let plane: Vec<f32> = (0..9).map(|at| along(at) as f32 * 8.0 * rise).collect();
        slope_light(3, &plane)[4]
    };
    let slope = light(|at| at / 3);
    assert!((slope - light(|at| at % 3)).abs() > 0.02);
    let paint = paint(LIGHT);
    let mut seen = 0;
    for y in 8..120u32 {
        let depth = 40.0 - y as f32 * rise;
        // The stored tile's column is the row now, and its row counts from the east.
        let art = wet(y, 127 - 56);
        let pixel = written.ground.get_pixel(256 + 56, 384 + y).0;
        if depth < 0.0 {
            assert_eq!(pixel, art, "{y}");
        } else if (0.1..10.0).contains(&depth) {
            seen += 1;
            let wanted = paint.put_on_slope(Shows::Sea, depth, || slope, art);
            for (found, wanted) in pixel.into_iter().zip(wanted) {
                assert!(found.abs_diff(wanted) <= 1, "{y}: {found} for {wanted}");
            }
        }
    }
    assert!(seen > 15, "{seen}");
}

#[test]
fn a_turned_tile_is_blended_along_the_side_it_has_there() {
    let folder = project();
    // Its west half is 0 high and dark, and its east half is 30 high and pale.
    let halves = |x: u32, _| if x < 128 { [60; 3] } else { [160; 3] };
    add(&folder, "halves", (256, 128), (0.0, 30.0), halves);
    add(&folder, "level", (128, 256), (30.0, 30.0), |_, _| [160; 3]);
    Words::from_fn(33, 17, |x, _| Luma([if x < 16 { 0 } else { u16::MAX }]))
        .save(folder.join(".tiles/demo/halves.height.png"))
        .unwrap();
    let mut tiles = turned(&folder, ("halves", 128, 0, 0.0), &json!({ "turn": 1 }));
    let level = placed(&folder, &[("level", 256, 0, 0.0)]).tiles;
    tiles.tiles.extend(level);
    tiles.blend = 32;
    let written = Written::of(&apply(opts(), Some(&tiles), &folder, &Cancel::default()).unwrap());
    // The dark half is in the north, and meets the level tile half way. The other is like it.
    written.near(32, 8, 15.0);
    written.near(32, 24, 30.0);
    let red = |x, y| written.ground.get_pixel(x, y)[0];
    assert!((108..=112).contains(&red(255, 64)), "{}", red(255, 64));
    assert_eq!([red(140, 64), red(255, 192), red(300, 192)], [60, 160, 160]);
}

#[test]
fn a_way_that_no_tile_can_lie_is_refused_by_name() {
    for way in [
        json!({ "turn": 4 }),
        json!({ "turn": 1.5 }),
        json!({ "turn": null }),
        json!({ "mirror": 1 }),
        json!({ "mirror": null }),
    ] {
        let mut tile = json!({
            "id": "t0", "set": "demo", "tile": "hill", "x": 0, "z": 0, "height": 0,
        });
        let fields = tile.as_object_mut().unwrap();
        fields.extend(way.as_object().unwrap().clone());
        let error = serde_json::from_value::<PlacedTile>(tile).unwrap_err();
        assert!(error.to_string().contains(HILL), "{error}");
    }
}

/// Or every map that has tiles would draw its ground again.
#[test]
fn a_tile_that_lies_as_it_is_stored_is_recorded_as_before() {
    let folder = project();
    let fields = |way: Value| {
        let placed = turned(&folder, ("flat", 128, 0, 5.0), &way);
        let text = serde_json::to_string(&placed.tiles[0]).unwrap();
        let end = text.split(r#""height":5.0"#).nth(1).unwrap();
        end.to_string()
    };
    assert_eq!(fields(json!({})), "}");
    assert_eq!(fields(json!({ "turn": 0, "mirror": false })), "}");
    let both = fields(json!({ "turn": 3, "mirror": true }));
    assert_eq!(both, r#","turn":3,"mirror":true}"#);
}

/// Two of the tiles show one square of one picture in different ways, so this finds a
/// memory of its colours that leaves the way out.
#[test]
fn turned_tiles_are_blended_along_the_sides_they_have_there_as_the_shared_join_says() {
    #[derive(Deserialize)]
    struct Area {
        x: i32,
        z: i32,
        slope: bool,
        way: Value,
    }
    #[derive(Deserialize)]
    struct Join {
        width: u32,
        tiles: Vec<Area>,
        samples: Vec<(u32, u32, f64)>,
        pixels: Vec<(u32, u32, [u8; 3])>,
    }
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Layouts {
        turned_join: Join,
    }
    let Layouts { turned_join: join } = serde_json::from_str(LAYOUTS).unwrap();
    let folder = project();
    add(&folder, "slope", (128, 128), (20.0, 32.0), |x, y| {
        [x as u8, y as u8, 40]
    });
    let up = |x: u32, z: u32| f64::from(x) / 2.0 + f64::from(z) / 4.0;
    Words::from_fn(17, 17, |x, z| {
        Luma([(up(x, z) / 12.0 * 65535.0).round() as u16])
    })
    .save(folder.join(".tiles/demo/slope.height.png"))
    .unwrap();
    add(&folder, "level", (128, 128), (30.0, 30.0), |_, _| {
        [200, 200, 40]
    });
    let mut tiles = placed(&folder, &[]);
    tiles.blend = join.width;
    for one in join.tiles {
        let name = if one.slope { "slope" } else { "level" };
        let lies = turned(&folder, (name, one.x, one.z, 0.0), &one.way);
        tiles.tiles.extend(lies.tiles);
    }
    let written = Written::of(&apply(opts(), Some(&tiles), &folder, &Cancel::default()).unwrap());
    let found = |&(x, z, _): &(u32, u32, [u8; 3])| (x, z, written.ground.get_pixel(x, z).0);
    let pixels: Vec<_> = join.pixels.iter().map(found).collect();
    assert_eq!(pixels, join.pixels);
    for (x, z, height) in join.samples {
        written.near(x / 8, z / 8, height);
    }
}
