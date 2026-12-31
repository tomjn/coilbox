use std::path::{Path, PathBuf};

use image::{GrayImage, Luma, Rgb, RgbImage};
use serde_json::json;

use super::*;
use crate::test_dir::temp_dir;

const STEEL: [u8; 3] = [130, 126, 122];
const RUSTY: [u8; 3] = [170, 110, 70];

/// A project of 1024 pixels square with steel ground, and a shine map of its west half.
fn project() -> PathBuf {
    let dir = temp_dir("coilbox-mapconv-shine-");
    std::fs::create_dir_all(dir.join("maps")).unwrap();
    let ground = RgbImage::from_pixel(1024, 1024, Rgb(STEEL));
    ground.save(dir.join("texture.png")).unwrap();
    GrayImage::from_fn(64, 64, |x, _| Luma([if x < 32 { 255 } else { 0 }]))
        .save(dir.join("shinemap.png"))
        .unwrap();
    std::fs::write(dir.join("maps/mapinfo.lua"), "return { name = 'M' }").unwrap();
    dir
}

fn compile(dir: &Path, shinemap: bool) {
    try_compile(dir, shinemap).unwrap();
}

fn try_compile(dir: &Path, shinemap: bool) -> Result<(), String> {
    let mut opts = json!({ "maintexture": dir.join("texture.png"), "outSuffix": "m" });
    if shinemap {
        opts["shinemap"] = json!(dir.join("shinemap.png"));
    }
    let opts = serde_json::from_value(opts).unwrap();
    apply(
        &opts,
        None,
        Over::default(),
        &dir.join("maps"),
        &Cancel::default(),
    )
}

fn named(dir: &Path) -> Option<String> {
    let maps = dir.join("maps");
    let src = std::fs::read_to_string(maps.join("mapinfo.lua")).unwrap();
    crate::mapinfo::resource_name(&maps, &src, "specularTex")
}

fn texture(dir: &Path) -> RgbaImage {
    let bytes = std::fs::read(maps_dir(&dir.join("maps")).join(SHINE_FILE)).unwrap();
    let held = coilbox_texture::decode("dds", &bytes).unwrap();
    coilbox_texture::as_the_engine_holds_it("dds", held)
}

#[test]
fn the_shine_map_says_where_the_ground_shines() {
    let dir = project();
    compile(&dir, true);
    let made = texture(&dir);
    assert_eq!(made.dimensions(), (256, 256));
    let west = made.get_pixel(20, 100).0;
    assert!(west[0] > 30 && west[0] < STEEL[0], "{west:?}");
    assert_eq!(west[3], 255);
    assert_eq!(made.get_pixel(200, 100).0[..3], [0; 3]);
    assert_eq!(named(&dir).as_deref(), Some(SHINE_FILE));
}

#[test]
fn without_a_shine_map_an_earlier_one_goes_and_a_map_has_none() {
    let dir = project();
    compile(&dir, false);
    let info = std::fs::read_to_string(dir.join("maps/mapinfo.lua")).unwrap();
    assert_eq!(info, "return { name = 'M' }");
    assert!(!maps_dir(&dir.join("maps")).join(SHINE_FILE).exists());

    compile(&dir, true);
    compile(&dir, false);
    assert!(!maps_dir(&dir.join("maps")).join(SHINE_FILE).exists());
    assert_eq!(named(&dir), None);
}

/// A decompiled map has the texture, its name, and no shine map.
#[test]
fn a_texture_that_no_compile_here_wrote_stays() {
    let dir = project();
    let maps = dir.join("maps");
    let path = maps_dir(&maps).join(SHINE_FILE);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(&path, "theirs").unwrap();
    let info = format!("return {{ resources = {{ specularTex = '{SHINE_FILE}' }} }}");
    std::fs::write(maps.join("mapinfo.lua"), info).unwrap();
    compile(&dir, false);
    assert_eq!(std::fs::read(&path).unwrap(), b"theirs");
    assert_eq!(named(&dir).as_deref(), Some(SHINE_FILE));
}

#[test]
fn another_texture_that_the_map_names_stays() {
    let dir = project();
    let info = "return { resources = { specularTex = 'mine.dds' } }";
    std::fs::write(dir.join("maps/mapinfo.lua"), info).unwrap();
    compile(&dir, true);
    assert_eq!(named(&dir).as_deref(), Some("mine.dds"));
}

#[test]
fn a_shine_map_that_is_all_black_gives_no_texture() {
    let dir = project();
    let black = GrayImage::new(64, 64);
    black.save(dir.join("shinemap.png")).unwrap();
    compile(&dir, true);
    assert!(!maps_dir(&dir.join("maps")).join(SHINE_FILE).exists());
    assert_eq!(named(&dir), None);
}

#[test]
fn dark_and_rusty_ground_shines_less_and_none_of_it_white() {
    let much = |ground: [u8; 3]| {
        let Rgba([r, ..]) = texel(Rgb(ground), [(&TA, 1.0), (&PLATES, 0.0)]);
        f32::from(r) / f32::from(ground[0])
    };
    assert_eq!(much([20, 22, 24]), 0.0);
    assert!(much(RUSTY) < much(STEEL) * 0.6);
    assert!(much([255; 3]) <= TA.strength + 0.01);
    // It keeps the colour of the ground.
    let Rgba([r, g, b, _]) = texel(Rgb([200, 180, 160]), [(&TA, 1.0), (&PLATES, 0.0)]);
    assert!(r > g && g > b);
}

#[test]
fn a_long_map_has_a_coarser_texture() {
    let shine = GrayImage::from_pixel(1, 1, Luma([255]));
    let side = |long: u32| {
        let ground = RgbImage::from_pixel(long, 64, Rgb(STEEL));
        let small = shrink(&Ground::new(ground.into()), Over::default());
        draw(&small, &shine, None, None).unwrap().width()
    };
    assert_eq!((side(FINE), side(FINE + 1024)), (2048, 1152));
}

/// A project with a hill of Mars at 0, 0 and a flat of the metal world at 512, 0.
fn tiled() -> (PathBuf, Placed) {
    use crate::tile_ground::tests::{placed, project};
    let folder = project();
    let tiles = placed(&folder, &[("hill", 0, 0, 0.0), ("flat", 512, 0, 0.0)]);
    let set = folder.join(".tiles/demo/tileset.json");
    let text = std::fs::read_to_string(&set).unwrap();
    let mut json: serde_json::Value = serde_json::from_str(&text).unwrap();
    for tile in json["tiles"].as_array_mut().unwrap() {
        let is_flat = tile["id"] == "flat";
        tile["world"] = json!(if is_flat { "Metal" } else { "Mars" });
    }
    std::fs::write(&set, json.to_string()).unwrap();
    (folder, tiles)
}

#[test]
fn metal_tiles_shine_with_no_shine_map_only_where_the_project_says_so() {
    let (folder, mut tiles) = tiled();
    // Bright enough to shine wherever it may.
    let ground = RgbImage::from_pixel(1024, 1024, Rgb(STEEL));
    ground.save(folder.join("texture.png")).unwrap();
    let maps = folder.join("maps");
    std::fs::create_dir_all(&maps).unwrap();
    std::fs::write(maps.join("mapinfo.lua"), "return { name = 'M' }").unwrap();
    let mut opts = crate::tile_ground::tests::opts();
    opts.maintexture = folder.join("texture.png").to_string_lossy().into();
    let heights = folder.join("heightmap.png");
    opts.heightmap = Some(heights.to_string_lossy().into());
    let mut run = |shine: bool| {
        tiles.shine = shine;
        let over = Over {
            tiles: Some(&tiles),
            ..Over::default()
        };
        apply(&opts, None, over, &maps, &Cancel::default()).unwrap();
        named(&folder)
    };
    assert_eq!(run(false), None);
    assert_eq!(run(true).as_deref(), Some(SHINE_FILE));
    let made = texture(&folder);
    let shines = |x: u32, z: u32| made.get_pixel(x / 4, z / 4).0[..3] != [0; 3];
    assert!(shines(600, 60), "the metal tile");
    assert!(!shines(100, 100), "the tile of Mars");
    assert!(!shines(900, 900), "the author's ground");
    assert_eq!(run(false), None);
}

#[test]
fn tiles_shine_only_where_they_are_of_the_metal_world() {
    let (folder, tiles) = tiled();
    let half = GrayImage::from_fn(2, 1, |x, _| Luma([if x == 0 { 255 } else { 0 }]));
    let dry = |_: u32, _: u32| false;
    let made = with_tiles(half.clone(), (1024, 1024), &tiles, dry).unwrap();
    assert_eq!(made.dimensions(), (64, 64));
    let at = |x: u32, z: u32| made.get_pixel(x / 16, z / 16).0[0];
    assert_eq!((at(100, 100), at(100, 400)), (0, 255), "under the hill");
    assert_eq!((at(600, 60), at(600, 200)), (255, 0), "under the flat");

    // The heights rise to the east, and the flat is where they are a third of the range.
    let mut opts = crate::tile_ground::tests::opts();
    for (minh, shines) in [(0.0, 255), (-100.0, 0)] {
        opts.minh = Some(minh);
        let map = heights(&opts, (1024, 1024), &folder).unwrap();
        let is_wet = |x, z| is_wet(map.as_ref(), x, z);
        let made = with_tiles(half.clone(), (1024, 1024), &tiles, is_wet).unwrap();
        assert_eq!(made.get_pixel(600 / 16, 60 / 16).0, [shines], "{minh}");
        // Ground with no tile is as the shine map has it.
        assert_eq!(made.get_pixel(20, 40).0, [255]);
    }
}

#[test]
fn a_mapinfo_with_an_error_keeps_the_shine_until_it_is_mended() {
    let dir = project();
    compile(&dir, true);
    let info = dir.join("maps/mapinfo.lua");
    let good = std::fs::read_to_string(&info).unwrap();
    let broken = good.replace("return {", "return {{");
    std::fs::write(&info, &broken).unwrap();
    for _ in 0..2 {
        let refused = try_compile(&dir, false).unwrap_err();
        assert!(refused.contains("mapinfo.lua"), "{refused}");
        assert!(maps_dir(&dir.join("maps")).join(SHINE_FILE).exists());
        assert_eq!(std::fs::read_to_string(&info).unwrap(), broken);
    }
    std::fs::write(&info, good).unwrap();
    compile(&dir, false);
    assert_eq!(named(&dir), None);
    assert!(!maps_dir(&dir.join("maps")).join(SHINE_FILE).exists());
    assert!(!dir.join(RECORD_FILE).exists());
}

/// An error elsewhere in the file does not keep the name in it.
#[test]
fn the_name_goes_from_a_mapinfo_with_an_error_after_it() {
    let dir = project();
    compile(&dir, true);
    let info = dir.join("maps/mapinfo.lua");
    let good = std::fs::read_to_string(&info).unwrap();
    std::fs::write(&info, format!("{good} }}")).unwrap();
    compile(&dir, false);
    let left = std::fs::read_to_string(&info).unwrap();
    assert!(!left.contains(SHINE_FILE), "{left}");
    assert!(!dir.join(RECORD_FILE).exists());
}

/// A project of 1024 pixels square with the materials `metal`, which shines, and `sand`, and
/// sand painted from 512 to 768 elmos from the west, down to 512 from the north. `change` gets
/// what [`apply`] is given, with both materials in both lists. The page sends in each only those
/// that are used there, and so does this.
fn laid_ground(
    change: impl FnOnce(&mut serde_json::Value, &mut serde_json::Value, &mut serde_json::Value),
) -> Option<RgbaImage> {
    ground_with(change, None)
}

fn ground_with(
    change: impl FnOnce(&mut serde_json::Value, &mut serde_json::Value, &mut serde_json::Value),
    rooms: Option<&Rooms>,
) -> Option<RgbaImage> {
    let dir = project();
    std::fs::create_dir_all(dir.join(".materials")).unwrap();
    let steel = RgbImage::from_pixel(8, 8, Rgb(STEEL));
    steel.save(dir.join(".materials/m.png")).unwrap();
    let mut opts = json!({ "maintexture": dir.join("texture.png"), "outSuffix": "m" });
    let one = |id: &str, shine: bool| {
        json!({ "id": id, "picture": ".materials/m.png", "tileSize": 64, "angle": 0,
                "shine": shine })
    };
    let list = json!([one("metal", true), one("sand", false)]);
    let mut materials = json!({ "folder": dir, "list": list, "cover": "metal" });
    let half = crate::ground_paint::tests::square(1, |_, x, _| if x < 64 { 255 } else { 0 });
    let strokes = crate::ground_paint::tests::painted(&dir, &["sand"], &[("1,0", half)]);
    let mut patches = json!({
        "folder": dir, "patches": [], "materials": list,
        "strokes": strokes,
    });
    change(&mut opts, &mut materials, &mut patches);
    let opts = serde_json::from_value(opts).unwrap();
    let mut materials: GroundMaterials = serde_json::from_value(materials).unwrap();
    let laid: Vec<String> = materials.laid().map(|one| one.id.clone()).collect();
    materials.list.retain(|one| laid.contains(&one.id));
    let mut patches: patch_ground::Placed = serde_json::from_value(patches).unwrap();
    let used: Vec<String> = patches
        .painted_with()
        .iter()
        .map(|one| one.id.clone())
        .collect();
    patches.materials.retain(|one| used.contains(&one.id));
    let over = Over {
        tiles: None,
        patches: Some(&patches),
        materials: (!laid.is_empty()).then_some(&materials),
        rooms,
    };
    apply(&opts, None, over, &dir.join("maps"), &Cancel::default()).unwrap();
    named(&dir).map(|_| texture(&dir))
}

/// Whether the ground shines at a place in elmos.
fn at(made: &RgbaImage, x: u32, z: u32) -> bool {
    made.get_pixel(x / 4, z / 4)[0] > 30
}

#[test]
fn metal_shines_and_sand_on_it_does_not() {
    let made = laid_ground(|_, _, _| ()).unwrap();
    assert!(at(&made, 100, 100) && at(&made, 900, 100) && at(&made, 600, 700));
    assert!(!at(&made, 600, 100));
    // The edge of the paint is soft, with no step from one texel to the next as large as all.
    let row: Vec<i32> = (0..256).map(|x| made.get_pixel(x, 25)[0].into()).collect();
    let most = row
        .windows(2)
        .map(|two| (two[1] - two[0]).abs())
        .max()
        .unwrap();
    assert!(most < row[10], "{most} {}", row[10]);
}

#[test]
fn metal_on_sand_shines_and_the_sand_does_not() {
    let made = laid_ground(|_, materials, patches| {
        materials["cover"] = json!("sand");
        patches["strokes"]["order"] = json!(["metal"]);
    })
    .unwrap();
    assert!(!at(&made, 100, 100) && !at(&made, 600, 700));
    assert!(at(&made, 600, 100));
}

#[test]
fn a_slope_shines_by_its_own_material() {
    // The heights rise to the east, steeply enough for all of it to be a slope.
    for (slopes, shines) in [("metal", true), ("sand", false)] {
        let made = laid_ground(|opts, materials, _| {
            let dir = materials["folder"].as_str().unwrap().to_string();
            let heights = image::ImageBuffer::from_fn(129, 129, |x, _| Luma([x as u16 * 511]));
            heights.save(Path::new(&dir).join("height.png")).unwrap();
            opts["heightmap"] = json!(format!("{dir}/height.png"));
            (opts["minh"], opts["maxh"]) = (json!(100), json!(2000));
            materials["cover"] = json!(if shines { "sand" } else { "metal" });
            materials["rules"] = json!({
                "slopes": { "on": true, "material": slopes, "from": 30, "to": 40 },
                "shore": { "on": false, "land": 0, "water": 0, "height": 0, "steepest": 0 },
                "seaBed": { "on": false },
            });
        });
        assert_eq!(
            made.is_some_and(|made| at(&made, 300, 800)),
            shines,
            "{slopes}"
        );
    }
}

#[test]
fn metal_under_water_does_not_shine() {
    let sunk = |low: f64| {
        laid_ground(|opts, materials, _| {
            let dir = materials["folder"].as_str().unwrap().to_string();
            let flat = GrayImage::from_pixel(129, 129, Luma([0]));
            flat.save(Path::new(&dir).join("height.png")).unwrap();
            opts["heightmap"] = json!(format!("{dir}/height.png"));
            (opts["minh"], opts["maxh"]) = (json!(low), json!(low + 100.0));
        })
    };
    assert!(sunk(-50.0).is_none());
    assert!(at(&sunk(50.0).unwrap(), 100, 100));
}

#[test]
fn a_material_from_before_gives_no_shine() {
    let made = laid_ground(|_, materials, patches| {
        for list in [&mut materials["list"], &mut patches["materials"]] {
            list[0].as_object_mut().unwrap().remove("shine");
        }
    });
    assert!(made.is_none());
}

#[test]
fn a_patch_on_metal_takes_its_shine_by_how_solid_it_is() {
    let with = |alpha: u8| {
        laid_ground(|_, _, patches| {
            let dir = patches["folder"].as_str().unwrap().to_string();
            RgbaImage::from_pixel(8, 8, Rgba([90, 90, 90, alpha]))
                .save(Path::new(&dir).join("patch.png"))
                .unwrap();
            patches["patches"] = json!([{
                "id": "p", "name": "P", "picture": "patch.png", "x": 200, "z": 800,
                "sizeX": 100, "sizeZ": 100, "angle": 0, "blend": 0,
            }]);
        })
        .unwrap()
    };
    let solid = with(255);
    assert!(!at(&solid, 200, 800) && at(&solid, 300, 800) && at(&solid, 200, 700));
    assert!(at(&with(0), 200, 800));
    let half = with(128).get_pixel(50, 200)[0];
    let whole = solid.get_pixel(80, 200)[0];
    assert!(half.abs_diff(whole / 2) < 6, "{half} {whole}");
}

#[test]
fn a_material_covers_what_the_shine_map_says() {
    // The west of the shine map is white, and the cover is sand.
    let made = laid_ground(|opts, materials, patches| {
        let dir = materials["folder"].as_str().unwrap().to_string();
        opts["shinemap"] = json!(format!("{dir}/shinemap.png"));
        materials["cover"] = json!("sand");
        patches["strokes"]["paint"] = json!({});
    });
    assert!(made.is_none());
    let made = laid_ground(|opts, materials, _| {
        let dir = materials["folder"].as_str().unwrap().to_string();
        opts["shinemap"] = json!(format!("{dir}/shinemap.png"));
        materials.as_object_mut().unwrap().remove("cover");
    })
    .unwrap();
    assert!(at(&made, 100, 100) && !at(&made, 900, 100));
}

/// The document of a ramp from 100 to 400 elmos at 800 from the north, which `material` covers.
fn ramp(material: &str) -> serde_json::Value {
    json!([{
        "id": "r", "kind": "ramp", "width": 100, "side": 32, "runIn": 0, "runOut": 0,
        "material": material, "sideMaterial": material,
        "from": { "x": 100, "z": 800, "height": 50 }, "to": { "x": 400, "z": 800, "height": 50 },
    }])
}

#[test]
fn metal_painted_where_no_material_covers_the_map_shines() {
    let made = laid_ground(|_, materials, patches| {
        materials.as_object_mut().unwrap().remove("cover");
        patches["strokes"]["order"] = json!(["metal"]);
    })
    .unwrap();
    assert!(at(&made, 600, 100) && !at(&made, 100, 100));
}

#[test]
fn a_floor_shines_the_same_with_metal_painted_on_it() {
    // A floor in the northern quarter, and land in the south. The paint is on both.
    let state: Vec<u8> = (0..16 * 16 * 4).map(|n| u8::from(n / 64 < 4)).collect();
    let rooms = json!({
        "folder": "", "across": 16, "down": 16, "floors": vec![0; state.len()],
        "state": state, "height": 60, "drop": 20, "style": "military",
    });
    let rooms: Rooms = serde_json::from_value(rooms).unwrap();
    let made = |order: &str| {
        let change = |_: &mut _, _: &mut _, patches: &mut serde_json::Value| {
            patches["strokes"]["order"] = json!([order]);
        };
        ground_with(change, Some(&rooms)).unwrap()
    };
    let (metal, sand) = (made("metal"), made("sand"));
    assert_eq!(metal.get_pixel(150, 25), sand.get_pixel(150, 25));
    assert_ne!(metal.get_pixel(150, 100), sand.get_pixel(150, 100));
}

#[test]
fn a_ramp_of_sand_on_metal_does_not_shine() {
    let made = laid_ground(|_, _, patches| {
        patches["landforms"] = ramp("sand");
        patches["strokes"]["paint"] = json!({});
    })
    .unwrap();
    assert!(!at(&made, 250, 800) && at(&made, 250, 600) && at(&made, 600, 100));
}

#[test]
fn a_ramp_of_metal_shines_on_sand_and_on_the_authors_ground() {
    for cover in [Some("sand"), None] {
        let made = laid_ground(|_, materials, patches| {
            materials["cover"] = json!(cover);
            patches["landforms"] = ramp("metal");
            patches["strokes"]["paint"] = json!({});
        })
        .unwrap();
        assert!(at(&made, 250, 800) && !at(&made, 250, 600), "{cover:?}");
    }
}

#[test]
fn each_surface_of_metal_shines_as_it_was_chosen_in_a_game() {
    let made = |ground| texel(Rgb(ground), [(&TA, 0.0), (&PLATES, 1.0)]).0;
    for (surface, ground, want) in [
        ("large deck plate", [129, 131, 130], [81, 82, 82, 212]),
        ("tread", [100, 102, 102], [42, 43, 43, 171]),
        ("ribbed metal", [80, 82, 82], [20, 21, 21, 138]),
        ("worn edge", [156, 157, 155], [113, 113, 112, 229]),
        ("grating", [74, 75, 76], [15, 15, 15, 128]),
        ("rust", [96, 71, 55], [16, 12, 9, 131]),
    ] {
        let made = made(ground);
        let is_near = made
            .iter()
            .zip(want)
            .all(|(made, want)| made.abs_diff(want) <= 1);
        assert!(is_near, "{surface} {made:?} {want:?}");
    }
    // Half of it is Metal, and the other half does not shine.
    let half = texel(Rgb([129, 131, 130]), [(&TA, 0.0), (&PLATES, 0.5)]).0;
    assert_eq!(half, [41, 41, 41, 212]);
}

#[test]
fn a_large_map_has_the_fine_texture_only_with_metal() {
    let material = |shine: bool| {
        let one =
            json!({ "id": "m", "picture": "m.png", "tileSize": 64, "angle": 0, "shine": shine });
        let all = json!({ "folder": "", "list": [one], "cover": "m" });
        serde_json::from_value::<GroundMaterials>(all).unwrap()
    };
    let [metal, sand] = [true, false].map(material);
    let over = |materials| Over {
        materials,
        ..Over::default()
    };
    let large = (16_384, 8192);
    assert_eq!(step(large, over(Some(&metal))), 4);
    assert_eq!(step(large, over(Some(&sand))), 8);
    assert_eq!(step(large, Over::default()), 8);
    assert_eq!(step((8192, 8192), Over::default()), 4);
}

#[test]
fn a_texture_that_would_be_the_same_is_not_made_again() {
    let dir = project();
    compile(&dir, true);
    let path = maps_dir(&dir.join("maps")).join(SHINE_FILE);
    let stamp = || crate::file_stamp(&path).unwrap();
    let first = (stamp(), std::fs::read(&path).unwrap());
    compile(&dir, true);
    assert_eq!(stamp(), first.0);
    // One that somebody changed is made again, and so is one of other ground.
    std::fs::write(&path, "changed").unwrap();
    compile(&dir, true);
    assert_eq!(std::fs::read(&path).unwrap(), first.1);
    let ground = RgbImage::from_pixel(1024, 1024, Rgb(RUSTY));
    ground.save(dir.join("texture.png")).unwrap();
    compile(&dir, true);
    assert_ne!(std::fs::read(&path).unwrap(), first.1);
    assert_eq!(named(&dir).as_deref(), Some(SHINE_FILE));
}
