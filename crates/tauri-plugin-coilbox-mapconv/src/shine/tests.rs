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
    apply(&opts, None, &dir.join("maps"), &Cancel::default())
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
        let Rgba([r, ..]) = texel(Rgb(ground), 1.0);
        f32::from(r) / f32::from(ground[0])
    };
    assert_eq!(much([20, 22, 24]), 0.0);
    assert!(much(RUSTY) < much(STEEL) * 0.6);
    assert!(much([255; 3]) <= STRENGTH + 0.01);
    // It keeps the colour of the ground.
    let Rgba([r, g, b, _]) = texel(Rgb([200, 180, 160]), 1.0);
    assert!(r > g && g > b);
}

#[test]
fn a_long_map_has_a_coarser_texture() {
    let shine = GrayImage::from_pixel(1, 1, Luma([255]));
    let side = |long: u32| {
        let ground = RgbImage::from_pixel(long, 64, Rgb(STEEL));
        draw(&ground, &shine).unwrap().width()
    };
    assert_eq!((side(FINE), side(FINE + 1024)), (2048, 1152));
}

#[test]
fn tiles_shine_only_where_they_are_of_the_metal_world() {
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
        let is_wet = water(&opts, (1024, 1024), &folder).unwrap();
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
