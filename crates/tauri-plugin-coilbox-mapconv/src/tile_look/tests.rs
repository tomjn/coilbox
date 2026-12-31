use std::collections::BTreeSet;
use std::fs;
use std::path::PathBuf;

use image::{GrayImage, Luma, Rgb, RgbImage};
use serde_json::json;

use super::*;
use crate::heightmap::Words;
use crate::placer::MARKER;
use crate::test_dir::temp_dir;
use crate::tile_ground::tests::{add, give_sea, opts, placed, project};
use crate::{prepare, Cancel, Made};

/// The cells across the test map, which is 1024 pixels wide.
const CELLS: u32 = 64;

/// The handlers of the gadgets, which are written with them.
const HANDLERS: [&str; 2] = ["LuaGaia/main.lua", "LuaGaia/draw.lua"];

fn look(folder: &Path, planet: &str, water: Option<bool>, uncrossable: Option<u8>) -> Look {
    // As the page has it, with fields that are not read here.
    let water = water.map(|lava| json!({ "lava": lava, "alpha": 2.5, "damage": 100 }));
    let look = json!({
        "folder": folder, "planet": planet, "water": water, "uncrossable": uncrossable,
    });
    serde_json::from_value(look).unwrap()
}

fn lava(folder: &Path) -> Look {
    look(folder, "lava", Some(true), Some(2))
}

fn archipelago(folder: &Path, uncrossable: Option<u8>) -> Look {
    look(folder, "archipelago", Some(false), uncrossable)
}

/// Every file under `root`, by its path there.
fn files(root: &Path) -> BTreeSet<String> {
    let mut found = BTreeSet::new();
    let mut folders = vec![root.to_path_buf()];
    while let Some(folder) = folders.pop() {
        for entry in fs::read_dir(folder).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                folders.push(path);
            } else {
                let path = path.strip_prefix(root).unwrap().to_string_lossy();
                found.insert(path.replace('\\', "/"));
            }
        }
    }
    found
}

fn names(names: &[&str]) -> BTreeSet<String> {
    names.iter().map(|name| name.to_string()).collect()
}

/// The author's ground is 10 under the water as far east as sample 41, and 90 above it
/// from there. The tile `pool` is 128 square, half of it 20 under the water, with lava.
fn shore() -> PathBuf {
    let folder = project();
    Words::from_fn(129, 129, |x, _| Luma([if x <= 41 { 0 } else { u16::MAX }]))
        .save(folder.join("heightmap.png"))
        .unwrap();
    // The author's types, one for each cell.
    GrayImage::from_fn(CELLS, CELLS, |x, y| Luma([own_type(x, y)]))
        .save(folder.join("types.png"))
        .unwrap();
    add(&folder, "pool", (128, 128), (-20.0, 20.0), |_, _| {
        [90, 30, 0]
    });
    give_sea(&folder, "pool", Some("lava"), 0.0);
    add(&folder, "lake", (128, 128), (-20.0, -20.0), |_, _| {
        [0, 30, 90]
    });
    give_sea(&folder, "lake", Some("water"), 0.0);
    folder
}

fn own_type(x: u32, y: u32) -> u8 {
    (x % 7 + y % 5) as u8
}

fn shore_opts() -> CompileOpts {
    CompileOpts {
        typemap: Some("types.png".to_string()),
        minh: Some(-10.0),
        maxh: Some(90.0),
        ..opts()
    }
}

fn compile(
    folder: &Path,
    tiles: &[(&str, i32, i32, f64)],
    look: Option<Look>,
) -> Result<CompileOpts, String> {
    let made = Made {
        rooms: None,
        materials: None,
        metal_image: None,
        vent_mark: None,
        height_convert: None,
        tiles: Some(placed(folder, tiles)),
        patches: None,
        look,
    };
    prepare(shore_opts(), made, folder, &Cancel::default())
}

/// Checks which cells of the type map in `opts` have type 2, the others being the
/// author's.
#[track_caller]
fn crossed(opts: &CompileOpts, wanted: impl Fn(u32, u32) -> bool) {
    let types = image::open(opts.typemap.as_ref().unwrap()).unwrap();
    let types = types.into_luma8();
    assert_eq!(types.dimensions(), (CELLS, CELLS));
    for (x, y, kind) in types.enumerate_pixels() {
        let want = if wanted(x, y) { 2 } else { own_type(x, y) };
        assert_eq!(kind[0], want, "{x}, {y}");
    }
}

const TILES: [(&str, i32, i32, f64); 2] = [("pool", 768, 512, 0.0), ("lake", 768, 128, 0.0)];

/// The cells of the pool that are partly under the water, which it leaves in its middle.
fn in_pool(x: u32, y: u32) -> bool {
    (48..52).contains(&x) && (32..40).contains(&y)
}

#[test]
fn all_that_is_under_water_is_uncrossable_on_a_lava_map() {
    let folder = shore();
    let shore = |x: u32| x <= 20;
    let out = compile(&folder, &TILES, Some(lava(&folder))).unwrap();
    crossed(&out, |x, y| {
        let lake = (48..56).contains(&x) && (8..16).contains(&y);
        // The cells beside a tile share its samples.
        let near_lake = (47..57).contains(&x) && (7..17).contains(&y);
        let near_pool = (47..52).contains(&x) && (31..41).contains(&y);
        shore(x) || lake || near_lake || near_pool || in_pool(x, y)
    });
    // With no tile left, what is under water still hurts.
    let out = compile(&folder, &[], Some(lava(&folder))).unwrap();
    crossed(&out, |x, _| shore(x));
}

#[test]
fn only_a_lava_tile_is_uncrossable_on_another_map() {
    let folder = shore();
    for kind in ["lava", "cloud"] {
        give_sea(&folder, "pool", Some(kind), 0.0);
        let look = archipelago(&folder, Some(2));
        crossed(&compile(&folder, &TILES, Some(look)).unwrap(), in_pool);
    }
    // A tile that covers it takes it away.
    let covered = [TILES[0], ("lake", 768, 512, 0.0)];
    let look = archipelago(&folder, Some(2));
    crossed(&compile(&folder, &covered, Some(look)).unwrap(), |_, _| {
        false
    });
}

#[test]
fn a_look_with_no_lava_leaves_the_authors_types() {
    let folder = shore();
    // Acid hurts, and units cross it.
    let acid = look(&folder, "acid", Some(false), None);
    for look in [Some(acid), None] {
        let out = compile(&folder, &TILES, look).unwrap();
        assert_eq!(out.typemap.as_deref(), Some("types.png"));
        assert!(!folder.join(TYPES_FILE).exists());
    }
}

#[test]
fn a_type_map_of_another_size_or_none_goes_under_the_lava() {
    let folder = shore();
    GrayImage::from_fn(32, 32, |x, y| Luma([(x + y) as u8 + 3]))
        .save(folder.join("types.png"))
        .unwrap();
    let read = |opts: CompileOpts| {
        let out = apply_types(opts, Some(&lava(&folder)), None, &folder).unwrap();
        image::open(out.typemap.unwrap()).unwrap().into_luma8()
    };
    let types = read(shore_opts());
    assert_eq!(types.get_pixel(3, 9)[0], 2);
    assert_eq!(types.get_pixel(41, 9)[0], 20 + 4 + 3);
    let none = read(CompileOpts {
        typemap: None,
        ..shore_opts()
    });
    assert_eq!((none.get_pixel(3, 9)[0], none.get_pixel(41, 9)[0]), (2, 0));
}

/// `mapcompile` makes a colour grey with rounding of its own, so it has to get the colour.
#[test]
fn a_type_map_in_colour_keeps_its_colours() {
    let folder = shore();
    let colour = |x: u32, y: u32| [x as u8 * 3, y as u8 * 2, 91];
    RgbImage::from_fn(CELLS, CELLS, |x, y| Rgb(colour(x, y)))
        .save(folder.join("types.png"))
        .unwrap();
    let out = apply_types(shore_opts(), Some(&lava(&folder)), None, &folder).unwrap();
    let types = image::open(out.typemap.unwrap()).unwrap().into_rgb8();
    assert_eq!(types.get_pixel(3, 9).0, [2, 2, 2]);
    assert_eq!(types.get_pixel(41, 9).0, colour(41, 9));
}

#[test]
fn ground_level_with_the_water_is_not_lava() {
    let folder = project();
    // 0 is between two steps of the file.
    let word = (23.0_f64 / 232.0 * 65535.0) as u16;
    Words::from_pixel(129, 129, Luma([word]))
        .save(folder.join("heightmap.png"))
        .unwrap();
    let given = CompileOpts {
        minh: Some(-23.0),
        maxh: Some(209.0),
        ..opts()
    };
    let out = apply_types(given, Some(&lava(&folder)), None, &folder).unwrap();
    let types = image::open(out.typemap.unwrap()).unwrap().into_luma8();
    assert!(types.pixels().all(|kind| kind[0] == 0));
}

#[test]
fn what_lava_cannot_be_put_in_is_refused() {
    let folder = shore();
    compile(&folder, &TILES, Some(lava(&folder))).unwrap();
    let refused = |given: CompileOpts, look: Look, why: &str| {
        let error = apply_types(given, Some(&look), None, &folder).unwrap_err();
        assert!(error.contains(why), "{error}");
    };
    let own = CompileOpts {
        typemap: Some(TYPES_FILE.to_string()),
        ..shore_opts()
    };
    refused(own, lava(&folder), "Choose your own file");
    let zero = look(&folder, "lava", Some(true), Some(0));
    refused(shore_opts(), zero, "Terrain type 0");
    let level = CompileOpts {
        heightmap: None,
        ..shore_opts()
    };
    refused(level, lava(&folder), "needs a Heightmap");
}

#[test]
fn a_look_has_the_files_of_its_world_and_no_look_takes_them_away() {
    let root = temp_dir("tile-look");
    let water = [
        "maps/flat_detail.png",
        "maps/flat_water.png",
        "shaders/GLSL/BumpWaterVS.glsl",
    ];
    let lava_files = [
        "mapconfig/lava.lua",
        "LuaGaia/Gadgets/coilbox_ta_bar_lava.lua",
        "LuaGaia/Gadgets/coilbox_ta_unbuildable.lua",
        HANDLERS[0],
        HANDLERS[1],
    ];
    let mut all = names(&[&water[..], &lava_files[..], &[RECORD_FILE]].concat());
    write(&root, Some(&lava(&root))).unwrap();
    assert_eq!(files(&root), all);

    write(&root, Some(&archipelago(&root, None))).unwrap();
    all.retain(|name| !lava_files.contains(&name.as_str()));
    assert_eq!(files(&root), all);

    let metal = look(&root, "metal", Some(false), None);
    write(&root, Some(&metal)).unwrap();
    all.insert("maps/space.dds".to_string());
    assert_eq!(files(&root), all);

    let moon = look(&root, "lunar", None, None);
    write(&root, Some(&moon)).unwrap();
    assert_eq!(files(&root), names(&[water[0], RECORD_FILE]));

    // The Metal look has a sky of its own, and the other looks have none.
    let of = |planet| Look {
        own_ground: true,
        ..look(&root, planet, None, None)
    };
    let core_prime = Look {
        own_ground: true,
        ..metal
    };
    write(&root, Some(&core_prime)).unwrap();
    assert!(files(&root).contains("maps/space.dds"));
    write(&root, Some(&of("coilbox metal"))).unwrap();
    assert_eq!(
        files(&root),
        names(&["maps/metal_detail.png", "maps/metal_space.dds", RECORD_FILE])
    );
    write(&root, Some(&of("coilbox desert"))).unwrap();
    assert_eq!(files(&root), names(&[]));

    write(&root, Some(&moon)).unwrap();
    write(&root, None).unwrap();
    assert_eq!(files(&root), names(&[]));
    assert!(!root.join("LuaGaia").exists() && !root.join("shaders").exists());
}

#[test]
fn only_what_the_look_wrote_is_taken_away() {
    let root = temp_dir("tile-look");
    let put = |name: &str, text: &str| {
        let path = root.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    };
    // From an import, and one of the author's own.
    fs::create_dir_all(root.join("maps")).unwrap();
    let flat = ta_import::flat_detail().unwrap();
    fs::write(root.join("maps/flat_detail.png"), &flat).unwrap();
    put(ta_import::UNBUILDABLE, ta_import::UNBUILDABLE_LUA);
    put(ta_import::BAR_LAVA, "return { level = 5 }");
    write(&root, Some(&lava(&root))).unwrap();
    let text = |name: &str| fs::read_to_string(root.join(name)).unwrap();
    assert_eq!(text(ta_import::BAR_LAVA), "return { level = 5 }");
    // Written by the look, and changed since.
    put(ta_import::STILL_WATER, "// mine");
    write(&root, None).unwrap();
    let left = names(&[
        "maps/flat_detail.png",
        ta_import::UNBUILDABLE,
        ta_import::BAR_LAVA,
        ta_import::STILL_WATER,
        HANDLERS[0],
        HANDLERS[1],
    ]);
    assert_eq!(files(&root), left);
    assert_eq!(fs::read(root.join("maps/flat_detail.png")).unwrap(), flat);
    assert_eq!(text(ta_import::STILL_WATER), "// mine");
    // An import has no record, and nothing of it is touched.
    write(&root, None).unwrap();
    assert_eq!(files(&root), left);
}

/// What an earlier coilbox wrote can differ from what this one does.
#[test]
fn a_file_of_an_earlier_coilbox_is_brought_up_to_date_or_taken_away() {
    let root = temp_dir("tile-look");
    let at = |name: &str| root.join(name);
    let read = |name: &str| fs::read(at(name)).unwrap();
    write(&root, Some(&archipelago(&root, None))).unwrap();
    let record = |name: &str, held: &str| {
        let mut record: Record = serde_json::from_slice(&read(RECORD_FILE)).unwrap();
        *record.files.get_mut(name).unwrap() = hash(held.as_bytes());
        fs::write(at(RECORD_FILE), serde_json::to_vec(&record).unwrap()).unwrap();
    };
    let old = || {
        record(ta_import::STILL_WATER, "// old");
        fs::write(at(ta_import::STILL_WATER), "// old").unwrap();
    };
    old();
    write(&root, Some(&archipelago(&root, None))).unwrap();
    let now = ta_import::STILL_WATER_GLSL.as_bytes();
    assert_eq!(read(ta_import::STILL_WATER), now);
    // It is still known as coilbox's own after that.
    write(&root, Some(&look(&root, "lunar", None, None))).unwrap();
    assert!(!at(ta_import::STILL_WATER).exists());

    write(&root, Some(&archipelago(&root, None))).unwrap();
    old();
    // The author's change to an old one stays.
    fs::write(at(ta_import::FLAT_WATER), "mine").unwrap();
    record(ta_import::FLAT_WATER, "old");
    write(&root, None).unwrap();
    assert!(!at(ta_import::STILL_WATER).exists());
    assert_eq!(read(ta_import::FLAT_WATER), b"mine");
}

#[test]
fn a_record_names_no_file_but_those_of_a_look() {
    let root = temp_dir("tile-look");
    let outside = root.join("theirs");
    let project = root.join("project");
    fs::create_dir(&project).unwrap();
    fs::write(&outside, "x").unwrap();
    let record = json!({ "files": {
        "../theirs": hash(b"x"), outside.to_str().unwrap(): hash(b"x"), "mine.txt": hash(b"x"),
    } });
    fs::write(project.join("mine.txt"), "x").unwrap();
    fs::write(project.join(RECORD_FILE), record.to_string()).unwrap();
    write(&project, None).unwrap();
    assert!(outside.exists());
    assert_eq!(files(&project), names(&["mine.txt"]));
    // One that is damaged is no record.
    fs::write(project.join(RECORD_FILE), "{").unwrap();
    write(&project, None).unwrap();
}

#[test]
fn a_project_with_no_look_compiles_as_before() {
    let folder = shore();
    let before = files(&folder);
    let out = compile(&folder, &TILES, None).unwrap();
    let path = |name: &str| Some(folder.join(name).to_string_lossy().into_owned());
    let want = CompileOpts {
        maintexture: path(crate::ground_pass::GROUND_FILE).unwrap(),
        heightmap: path(tile_ground::HEIGHT_FILE),
        minimap: path(crate::minimap::WRITTEN_FILE),
        minh: Some(-20.0),
        th: Some(0.0),
        noclamp: true,
        ..shore_opts()
    };
    assert_eq!(format!("{out:?}"), format!("{want:?}"));
    let made = files(&folder);
    let made: Vec<&str> = made.difference(&before).map(String::as_str).collect();
    assert_eq!(
        made,
        [
            crate::ground_pass::GROUND_FILE,
            tile_ground::HEIGHT_FILE,
            tile_ground::RECORD_FILE,
            crate::ground_pass::RECORD_FILE,
            crate::minimap::WRITTEN_FILE,
        ]
        .into_iter()
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect::<Vec<_>>()
    );
}

/// The files go beside the folder that the map is compiled into.
#[test]
fn a_compile_writes_the_files_where_the_map_is_packed_from() {
    let folder = shore();
    let mut given = shore_opts();
    given.maintexture = "../texture.png".to_string();
    given.heightmap = Some("../heightmap.png".to_string());
    given.typemap = None;
    let made = Made {
        rooms: None,
        materials: None,
        metal_image: None,
        vent_mark: None,
        height_convert: None,
        tiles: None,
        patches: None,
        look: Some(lava(&folder)),
    };
    let maps = folder.join("maps");
    let out = prepare(given, made, &maps, &Cancel::default()).unwrap();
    assert_eq!(
        out.typemap,
        Some(folder.join(TYPES_FILE).to_string_lossy().into_owned())
    );
    for name in [RECORD_FILE, "maps/flat_water.png", ta_import::BAR_LAVA] {
        assert!(folder.join(name).is_file(), "{name}");
    }
    assert!(!maps.join("maps").exists());
}

#[cfg(unix)]
#[test]
fn a_link_where_a_file_of_the_look_goes_is_replaced() {
    use crate::project_files::links::Outside;
    let folder = shore();
    let outside = Outside::holding(&format!("{MARKER}\nreturn {{}}\n"));
    // Those of the Metal look, which no other look has.
    let own = [ta_sky::LOOK_SPACE_FILE, "maps/metal_detail.png"];
    outside.link(&folder, &own);
    write(&folder, Some(&look(&folder, "coilbox metal", None, None))).unwrap();
    outside.is_replaced(&folder, &own);

    let mut names: Vec<&str> = FILES.iter().map(|file| file.path).collect();
    names.retain(|name| !own.contains(name));
    let count = names.len();
    names.extend(HANDLERS);
    names.push(RECORD_FILE);
    outside.link(&folder, &names);
    let metal = look(&folder, "metal", Some(true), Some(2));
    write(&folder, Some(&metal)).unwrap();
    outside.is_replaced(&folder, &names);
    outside.link(&folder, &[TYPES_FILE]);
    apply_types(shore_opts(), Some(&metal), None, &folder).unwrap();
    outside.is_replaced(&folder, &[TYPES_FILE]);
    // What a link has taken the place of is not followed to be removed.
    outside.link(&folder, &names[..count]);
    write(&folder, None).unwrap();
    outside.is_untouched();
}

#[cfg(unix)]
#[test]
fn a_folder_that_a_link_takes_out_of_the_project_is_refused() {
    use crate::project_files::links::Outside;
    let folder = temp_dir("tile-look");
    let outside = Outside::new();
    outside.link_folder(&folder, "maps");
    let error = write(&folder, Some(&lava(&folder))).unwrap_err();
    assert!(error.contains("maps is a link"), "{error}");
    outside.is_untouched();
}

#[test]
fn a_look_on_the_authors_own_ground_leaves_its_detail_alone() {
    let root = project();
    let own = |planet, water, uncrossable| Look {
        own_ground: true,
        ..look(&root, planet, water, uncrossable)
    };
    let before = files(&root);
    let made = || &files(&root) - &before;
    write(&root, Some(&own("metal", Some(false), None))).unwrap();
    // `mapinfo_write.rs` would name a flat detail texture that it found here.
    assert_eq!(
        made(),
        names(&[
            RECORD_FILE,
            ta_import::FLAT_WATER,
            ta_import::STILL_WATER,
            ta_sky::SPACE_FILE,
        ])
    );
    write(&root, Some(&own("lunar", None, None))).unwrap();
    assert_eq!(made(), names(&[]));
    write(&root, Some(&lava(&root))).unwrap();
    assert!(made().contains("maps/flat_detail.png"));
    write(&root, None).unwrap();
    assert_eq!(made(), names(&[]));
}
