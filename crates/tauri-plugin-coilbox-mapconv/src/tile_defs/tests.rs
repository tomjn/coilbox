use std::fs;

use coilbox_springlua::SpringLua;
use serde_json::json;

use super::*;
use crate::custom_features::raw_definitions;
use crate::test_dir::temp_dir;

/// A model of one triangle that names two pictures.
pub(crate) fn model(first: &str, second: &str) -> coilbox_s3o::Model {
    let vertex = |x: f32, z: f32| coilbox_s3o::Vertex {
        pos: [x, 0.0, z],
        normal: [0.0, 1.0, 0.0],
        uv: [0.0, 0.0],
    };
    coilbox_s3o::Model {
        radius: 8.0,
        height: 36.0,
        mid: [0.0, 4.0, 0.0],
        texture1: first.into(),
        texture2: second.into(),
        root: coilbox_s3o::Piece {
            name: "base".into(),
            offset: [0.0; 3],
            primitive_type: coilbox_s3o::PrimitiveType::Triangles,
            vertices: vec![vertex(0.0, 0.0), vertex(8.0, 0.0), vertex(0.0, 8.0)],
            indices: vec![0, 1, 2],
            children: Vec::new(),
        },
    }
}

pub(crate) fn put(root: &Path, path: &str, bytes: impl AsRef<[u8]>) {
    let path = root.join(path);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, bytes).unwrap();
}

pub(crate) fn put_model(root: &Path, name: &str, first: &str, second: &str) {
    let bytes = coilbox_s3o::write(&model(first, second)).unwrap();
    put(root, &format!("objects3d/{name}"), bytes);
}

/// A picture of 4 by 4 pixels in one shade.
pub(crate) fn put_picture(root: &Path, name: &str, shade: u8) {
    let path = root.join("unittextures").join(name);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    let picture = image::RgbaImage::from_pixel(4, 4, image::Rgba([shade, 9, 9, 255]));
    picture.save(path).unwrap();
}

/// What a file that says it is a picture of this size starts with.
pub(crate) fn dds(width: u32, height: u32) -> Vec<u8> {
    let mut bytes = b"DDS ".to_vec();
    for word in [124, 0x1007, height, width] {
        bytes.extend_from_slice(&u32::to_le_bytes(word));
    }
    bytes.resize(128, 0);
    bytes
}

/// A map with these Lua definitions, and `oak.s3o` with its two pictures.
pub(crate) fn map(lua: &str) -> PathBuf {
    let root = temp_dir("tile-defs-map");
    put(&root, "features/own.lua", lua);
    put_model(&root, "oak.s3o", "bark.png", "bark2.tga");
    put_picture(&root, "bark.png", 1);
    put_picture(&root, "bark2.tga", 2);
    root
}

fn defs(root: &Path) -> Defs {
    let (found, errors) = raw_definitions(root);
    assert!(errors.is_empty(), "{errors:?}");
    let found = found.into_iter().map(|(name, raw)| {
        let (keys, root) = (raw.keys, root.to_path_buf());
        (name, Found { keys, root })
    });
    found.collect()
}

/// Puts `bundle` in a folder as a set has it, and answers what is taken from there.
fn again(bundle: &Bundle) -> Bundle {
    let folder = temp_dir("tile-defs-set");
    for (path, bytes) in &bundle.files {
        put(&folder, path, bytes);
    }
    // As it comes back from the JSON.
    let keys = bundle.defs.iter().map(|(name, def)| (name, &def.keys));
    let text = json!(keys.collect::<BTreeMap<_, _>>()).to_string();
    let defs: BTreeMap<String, Keys> = serde_json::from_str(&text).unwrap();
    check(&defs).unwrap();
    assert_eq!(files(&defs, &folder).unwrap().len(), bundle.files.len());
    let found = of_set(&defs, &folder);
    take(&found, defs.keys().map(String::as_str))
}

#[track_caller]
fn stays_the_same(bundle: &Bundle) {
    let next = again(bundle);
    assert_eq!((&next.defs, &next.files), (&bundle.defs, &bundle.files));
    assert!(next.names.iter().all(|(old, new)| old == new));
}

#[test]
fn a_name_is_made_from_the_content_and_is_the_same_the_second_time() {
    let root = map("return {
        Oak = { object = 'oak.s3o', metal = 2.5 },
        ['an_oak_with_a_name_of_31_letters'] = { object = 'oak.s3o' },
        oak_dead = { name = 'OAK_dead', object = 'oak.s3o' },
        ['my rock-1'] = { description = 'Rock' },
    }");
    let defs = defs(&root);
    let taken = take(&defs, defs.keys().map(String::as_str));
    assert_eq!(taken.names.len(), 4);
    for (old, new) in &taken.names {
        assert!(new.len() <= MAX_NAME_BYTES, "{new}");
        assert!(has_hash(new), "{new}");
        assert!(!new.contains("_dead"), "{new}");
        let letter = |c: char| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_';
        assert!(new.chars().all(letter), "{old}: {new}");
    }
    let dead = &taken.names["oak_dead"];
    assert!(dead.starts_with("oakdead_"));
    assert_eq!(taken.defs[dead].keys["name"], json!(dead));
    assert!(taken.names["my rock-1"].starts_with("my_rock_1_"));
    // All of them have one model and its two pictures.
    assert_eq!(taken.files.len(), 3);
    stays_the_same(&taken);
}

/// Projects hold these names, so a coilbox that makes others would lose their features.
#[test]
fn names_are_what_they_were_in_the_first_version() {
    let root = temp_dir("tile-defs-map");
    put(
        &root,
        "features/a.lua",
        "return { rock = { description = 'A \"rock\"', metal = 2.5, blocking = true,
            customparams = { b = 1, a = { 1, 'x' } }, featuredead = 'stump' },
          stump = { energy = 1e300, featuredead = 'armcom_dead' } }",
    );
    let taken = take(&defs(&root), ["rock"]);
    let names: Vec<_> = taken.names.values().collect();
    assert_eq!(names, ["rock_f49eab48", "stump_7a7fec1d"]);
}

#[test]
fn a_hash_makes_no_name_of_a_wreck() {
    assert_eq!(with_hash("oak", "dead1234ff"), "oak_0ead1234");
    assert_eq!(front_of("oak__dead_heapx"), "oakdeadheapx");
    assert_eq!(front_of("oak_12345678"), "oak");
    assert_eq!(front_of("oak_1234567"), "oak_1234567");
    assert_eq!(front_of("oak_1234567G"), "oak_1234567g");
}

#[test]
fn a_feature_brings_all_that_it_turns_into() {
    let root = map("return {
        tree = { object = 'oak.s3o', featuredead = 'Stump' },
        stump = { metal = 1, featuredead = 'ash' },
        ash = { metal = 2, featuredead = 'game_ash' },
        day = { metal = 3, featuredead = 'night' },
        night = { metal = 4, featuredead = 'day' },
        dusk = { metal = 5, featuredead = 'night' },
        other = { metal = 6 },
    }");
    let defs = defs(&root);
    let taken = take(&defs, ["TREE", "dusk", "armcom"]);
    let names: Vec<_> = taken.names.keys().collect();
    assert_eq!(names, ["ash", "day", "dusk", "night", "stump", "tree"]);
    let next = |name: &str| taken.defs[&taken.names[name]].keys["featuredead"].clone();
    for (one, dead) in [("tree", "stump"), ("stump", "ash"), ("day", "night")] {
        assert_eq!(next(one), json!(taken.names[dead]));
    }
    assert_eq!(next("night"), json!(taken.names["day"]));
    assert_eq!(next("dusk"), json!(taken.names["night"]));
    assert_eq!(next("ash"), json!("game_ash"));
    stays_the_same(&taken);
}

#[test]
fn what_a_feature_turns_into_is_part_of_its_name() {
    let tree = |ash: u32| {
        let root = map(&format!(
            "return {{ tree = {{ featuredead = 'stump' }}, stump = {{ featuredead = 'ash' }},
              ash = {{ metal = {ash} }} }}"
        ));
        take(&defs(&root), ["tree"]).names["tree"].clone()
    };
    assert_eq!(tree(1), tree(1));
    assert_ne!(tree(1), tree(2));
}

#[test]
fn a_feature_brings_what_it_is_once_burnt_and_reclaimed() {
    let root = map("return {
        tree = { featuredead = 'stump', customparams = { ta_burnt = 'Burnt', ta_reclaimed = 'mark' } },
        burnt = { metal = 1, customparams = { ta_burnt = 'game_ash', ta_reclaimed = 'tree' } },
        mark = { metal = 2, customparams = { ta_reclaimed = 'mark' } },
        stump = { metal = 3, featuredead = 'burnt' },
        other = { metal = 4 },
        bad = { customparams = { ta_burnt = 'old' } },
        old = { object = 'old.3do' },
    }");
    let defs = defs(&root);
    let taken = take(&defs, ["tree", "bad"]);
    let names: Vec<_> = taken.names.keys().collect();
    assert_eq!(names, ["burnt", "mark", "stump", "tree"]);
    let into =
        |name: &str, key: &str| taken.defs[&taken.names[name]].keys["customparams"][key].clone();
    assert_eq!(into("tree", "ta_burnt"), json!(taken.names["burnt"]));
    assert_eq!(into("tree", "ta_reclaimed"), json!(taken.names["mark"]));
    assert_eq!(into("burnt", "ta_reclaimed"), json!(taken.names["tree"]));
    assert_eq!(into("burnt", "ta_burnt"), json!("game_ash"));
    assert_eq!(into("mark", "ta_reclaimed"), json!(taken.names["mark"]));
    stays_the_same(&taken);
}

/// Projects hold these names too.
#[test]
fn how_a_feature_turns_into_another_is_part_of_its_name() {
    let tree = |tree: &str, stump: &str| {
        let root = map(&format!(
            "return {{ tree = {{ {tree} }}, stump = {{ {stump} }}, ash = {{ metal = 1 }} }}"
        ));
        take(&defs(&root), ["tree"]).names["tree"].clone()
    };
    let (dead, ash) = ("featuredead = 'stump'", "featuredead = 'ash'");
    let burnt = |name: &str| format!("customparams = {{ ta_burnt = '{name}' }}");
    let reclaimed = "customparams = { ta_reclaimed = 'stump' }";
    let all = [
        tree(dead, &burnt("ash")),
        tree(&format!("{dead}, {}", burnt("ash")), "customparams = {}"),
        tree(&format!("{ash}, {}", burnt("stump")), "customparams = {}"),
        tree(&burnt("stump"), ash),
        tree(reclaimed, ash),
    ];
    assert_eq!(all.iter().collect::<BTreeSet<_>>().len(), all.len());
    assert_eq!(all[0], "tree_e51e71a3");
}

#[test]
fn one_picture_of_two_models_is_one_file_that_both_name() {
    let root = map(
        "return { a = { object = 'oak.s3o' }, b = { object = 'elm.s3o' },
        c = { useBuildingGroundDecal = true, buildingGroundDecalType = 'soil.png',
              customparams = { normaltex = 'unittextures/soil.png',
                               other = 'unittextures/of_the_game.dds' } } }",
    );
    put_model(&root, "elm.s3o", "BARK.png", "");
    put_picture(&root, "soil.png", 3);
    let taken = take(&defs(&root), ["a", "b", "c"]);
    let pictures = taken.files.keys().filter(|path| is_picture(path));
    assert_eq!(pictures.count(), 3);
    for (path, bytes) in taken.files.iter().filter(|(path, _)| !is_picture(path)) {
        let model = coilbox_s3o::read(bytes).unwrap();
        for name in [model.texture1, model.texture2] {
            let held = taken.files.contains_key(&format!("unittextures/{name}"));
            assert!(name.is_empty() || held, "{path}: {name}");
        }
    }
    let c = &taken.defs[&taken.names["c"]].keys;
    let soil = c["buildinggrounddecaltype"].as_str().unwrap();
    assert!(taken.files.contains_key(&format!("unittextures/{soil}")));
    assert_eq!(
        c["customparams"]["normaltex"],
        json!(format!("unittextures/{soil}"))
    );
    assert_eq!(
        c["customparams"]["other"],
        json!("unittextures/of_the_game.dds")
    );
    stays_the_same(&taken);
}

#[test]
fn what_cannot_be_copied_is_left_out() {
    let root = map("return {
        good = { object = 'oak.s3o' },
        old = { object = 'old.3do' },
        lost = { object = 'lost.s3o' },
        bare = { object = 'bare.s3o' },
        odd = { object = 'odd.s3o' },
        broken = { object = 'broken.s3o' },
        away = { object = 'away.s3o' },
        soil = { useBuildingGroundDecal = true, buildingGroundDecalType = 'lost.png' },
        imported = { customparams = { ta_of_a_later_coilbox = 'x' } },
        burning = { customparams = { ta_burn = 'x' } },
        infinite = { metal = 1/0 },
        becomes = { featuredead = 'old' },
        geovent = { description = 'Vent' },
    }");
    put(&root, "objects3d/old.3do", "x");
    put_model(&root, "bare.s3o", "none.png", "");
    put_model(&root, "odd.s3o", "bark.bmp", "");
    image::RgbImage::new(4, 4)
        .save(root.join("unittextures/bark.bmp"))
        .unwrap();
    put_model(&root, "away.s3o", "../bark.png", "");
    put_picture(&root, "../bark.png", 1);
    let mut broken = coilbox_s3o::write(&model("bark.png", "")).unwrap();
    // The first index, after the header, the piece, its name and its vertices.
    let at = coilbox_s3o::HEADER_SIZE + coilbox_s3o::PIECE_SIZE + 5 + 3 * coilbox_s3o::VERTEX_SIZE;
    broken[at] = 200;
    put(&root, "objects3d/broken.s3o", broken);
    let defs = defs(&root);
    let taken = take(&defs, defs.keys().map(String::as_str));
    assert_eq!(taken.names.keys().collect::<Vec<_>>(), ["good"]);
    assert_eq!(taken.files.len(), 3);
}

/// A model whose pieces all have the vertices of the first, `held` bytes of them together.
pub(crate) fn dense(held: usize) -> Vec<u8> {
    const VERTICES: usize = 4096;
    let pieces = held / (VERTICES * coilbox_s3o::VERTEX_SIZE);
    let mut whole = model("", "");
    whole.root.vertices = vec![whole.root.vertices[0]; VERTICES];
    let leaf = coilbox_s3o::Piece {
        vertices: Vec::new(),
        indices: Vec::new(),
        ..whole.root.clone()
    };
    whole.root.children = vec![leaf; pieces - 1];
    let mut bytes = coilbox_s3o::write(&whole).unwrap();
    let count = coilbox_s3o::HEADER_SIZE + 12;
    let first = bytes[count..count + 8].to_vec();
    for piece in 1..pieces {
        let at = count + piece * coilbox_s3o::PIECE_SIZE;
        bytes[at..at + 8].copy_from_slice(&first);
    }
    bytes
}

#[test]
fn one_model_of_many_definitions_is_read_once() {
    let names: Vec<String> = (0..64).map(|n| format!("oak{n}")).collect();
    // The file is found in any case.
    let objects = ["big.s3o", "BIG.s3o", "Big.S3O"];
    let rows = names.iter().zip(objects.iter().cycle());
    let rows = rows.map(|(name, object)| format!("{name} = {{ object = '{object}' }},"));
    let root = map(&format!("return {{ {} }}", rows.collect::<String>()));
    put(&root, "objects3d/big.s3o", dense(MAX_MODEL_BYTES / 2));
    let mut left = MAX_MODEL_BYTES;
    let taken = take_within(&defs(&root), names.iter().map(String::as_str), &mut left);
    assert_eq!((taken.names.len(), taken.files.len()), (64, 1));
    let once = MAX_MODEL_BYTES - left;
    let range = MAX_MODEL_BYTES / 2..MAX_MODEL_BYTES / 4 * 3;
    assert!(range.contains(&once), "{once}");
}

/// Such a file keeps its bytes, and with them its name.
#[test]
fn what_follows_a_model_in_its_file_is_counted() {
    let mut bytes = coilbox_s3o::write(&model("", "")).unwrap();
    let count = |bytes: &[u8]| {
        let name = named("oak", &hash(bytes));
        let root = map(&format!("return {{ oak = {{ object = '{name}.s3o' }} }}"));
        put(&root, &format!("objects3d/{name}.s3o"), bytes);
        let mut left = MAX_MODEL_BYTES;
        let taken = take_within(&defs(&root), ["oak"], &mut left);
        (taken, MAX_MODEL_BYTES - left)
    };
    let (_, alone) = count(&bytes);
    bytes.resize(bytes.len() + 100_000, 7);
    let (taken, more) = count(&bytes);
    assert_eq!(more, alone + 100_000);
    let kept: Vec<Vec<u8>> = taken.files.into_values().collect();
    assert!(kept.len() == 1 && kept[0] == bytes);

    bytes.resize(MAX_MODEL_BYTES + 1000, 7);
    assert!(count(&bytes).0.names.is_empty());
    let keys = json!({ "oak": { "object": "oak.s3o" } });
    let keys: BTreeMap<String, Keys> = serde_json::from_value(keys).unwrap();
    let folder = temp_dir("tile-defs-set");
    put(&folder, "objects3d/oak.s3o", &bytes);
    for error in [
        files(&keys, &folder).unwrap_err(),
        check_room(&keys, &folder).unwrap_err(),
    ] {
        assert!(error.contains("too large"), "{error}");
    }
}

#[test]
fn models_that_are_too_large_together_are_left_out() {
    let root = map(
        "return { a = { object = 'a.s3o' }, b = { object = 'b.s3o' },
        c = { description = 'C' } }",
    );
    let mut big = dense(MAX_MODEL_BYTES / 3 * 2);
    put(&root, "objects3d/a.s3o", &big);
    // Another radius, or the two would be one file.
    big[16] ^= 1;
    put(&root, "objects3d/b.s3o", &big);
    let taken = take(&defs(&root), ["a", "b", "c"]);
    assert_eq!(taken.names.keys().collect::<Vec<_>>(), ["a", "c"]);
}

#[test]
fn one_picture_is_read_once_in_any_case() {
    let root = map("return { a = { object = 'a.s3o' }, b = { object = 'b.s3o' } }");
    put_model(&root, "a.s3o", "bark.png", "");
    put_model(&root, "b.s3o", "BARK.PNG", "");
    let found = defs(&root);
    let mut left = MAX_MODEL_BYTES;
    let mut taker = Taker {
        found: &found,
        left: &mut left,
        ready: HashMap::new(),
        models: HashMap::new(),
        pictures: HashMap::new(),
    };
    assert!(taker.ready("a").is_some() && taker.ready("b").is_some());
    assert_eq!((taker.models.len(), taker.pictures.len()), (2, 1));
}

#[cfg(unix)]
#[test]
fn a_link_that_leads_out_is_not_copied() {
    let outside = map("return {}");
    let lua = "return { oak = { object = 'oak.s3o' } }";
    for file in ["objects3d/oak.s3o", "unittextures/bark.png"] {
        let root = map(lua);
        fs::remove_file(root.join(file)).unwrap();
        std::os::unix::fs::symlink(outside.join(file), root.join(file)).unwrap();
        assert_eq!(take(&defs(&root), ["oak"]), Bundle::default(), "{file}");
    }
}

/// The first bytes of a file of another kind, which read as a TGA of one grey pixel.
fn disguised(start: &[u8]) -> Vec<u8> {
    let mut bytes = start.to_vec();
    // The first byte is how much text a TGA has before its pixels, 255 at most.
    bytes.resize(1024, 0);
    // The width, the height, the bits of a pixel and a byte of flags.
    bytes[12..18].copy_from_slice(&[1, 0, 1, 0, 8, 0]);
    bytes
}

#[test]
fn a_picture_of_another_kind_than_its_name_says_is_refused() {
    // Where the first part of a TIFF is, and the length of a comment, leave the rest free.
    let tiff = disguised(b"II*\0\x40\0\0\0");
    let jpeg = disguised(&[0xff, 0xd8, 0xff, 0xfe, 0, 58]);
    for bytes in [&tiff, &jpeg] {
        let tga = ImageReader::with_format(Cursor::new(bytes), ImageFormat::Tga);
        assert_eq!(tga.into_dimensions().unwrap(), (1, 1));
        assert!(image::guess_format(bytes).is_ok());
    }

    let root = map("return {}");
    let own = |name: &str| fs::read(root.join("unittextures").join(name)).unwrap();
    let (png, tga, dds) = (own("bark.png"), own("bark2.tga"), dds(4, 4));
    let all = [&png, &tga, &dds, &tiff, &jpeg];
    for (kind, right) in [("png", &png), ("tga", &tga), ("dds", &dds)] {
        for bytes in all {
            let pixels = pixels_in(kind, &mut Cursor::new(bytes));
            assert_eq!(pixels, (bytes == right).then_some(16), "{kind}");
        }
        assert_eq!(pixels_in(kind, &mut Cursor::new(b"x")), None);
    }

    for (name, bytes) in [
        ("a.tga", &tiff),
        ("a.tga", &jpeg),
        ("a.png", &jpeg),
        ("a.dds", &png),
    ] {
        let root = map("return { oak = { object = 'a.s3o' }, elm = { object = 'oak.s3o' } }");
        put_model(&root, "a.s3o", name, "");
        put(&root, &format!("unittextures/{name}"), bytes);
        let taken = take(&defs(&root), ["oak", "elm"]);
        assert_eq!(taken.names.keys().collect::<Vec<_>>(), ["elm"], "{name}");
        let keys = json!({ "oak": { "object": "a.s3o" } });
        let keys: BTreeMap<String, Keys> = serde_json::from_value(keys).unwrap();
        let error = files(&keys, &root).unwrap_err();
        assert!(error.contains(&format!("{name} is not a")), "{error}");
    }
}

#[test]
fn pictures_that_claim_to_be_huge_are_left_out() {
    let root = map("return { a = { object = 'a.s3o' }, b = { object = 'b.s3o' } }");
    put_model(&root, "a.s3o", "a.dds", "");
    put_model(&root, "b.s3o", "b.dds", "");
    put(&root, "unittextures/a.dds", dds(8192, 4097));
    put(&root, "unittextures/b.dds", dds(8192, 4098));
    let taken = take(&defs(&root), ["a", "b"]);
    assert_eq!(taken.names.keys().collect::<Vec<_>>(), ["a"]);
    put(&root, "unittextures/a.dds", dds(u32::MAX, u32::MAX));
    let taken = take(&defs(&root), ["a", "b"]);
    assert_eq!(taken.names.keys().collect::<Vec<_>>(), ["b"]);
}

/// Text that would end a Lua string or start a call, as values and as keys.
#[test]
fn any_text_is_the_same_after_it_was_lua() {
    let evil = "\"]] .. os.exit() --[[\\ \n\r\t\0\u{7f} é \\\" ]=] $HOME";
    let value = json!({
        "a": evil, evil: [1, -2.5, 1e300, true, evil, { evil: {} }],
        "end": { "7": "x" }, "whole": 123456789, "tiny": 1e-9,
    });
    let source = format!("return {}", lua(&value, 0));
    let read = SpringLua::new(temp_dir("tile-defs-lua"))
        .unwrap()
        .eval_value_raw(&source, "test")
        .unwrap();
    // An empty table is a list or not.
    let text = |value: &Value| lua(value, 0);
    assert_eq!(text(&read), text(&value));
    assert_eq!(read["a"], json!(evil));
}

#[test]
fn a_definition_that_a_set_cannot_have_is_refused() {
    let one = |name: &str, keys: Value| -> BTreeMap<String, Keys> {
        serde_json::from_value(json!({ name: keys })).unwrap()
    };
    let refused = |defs: BTreeMap<String, Keys>, why: &str| {
        let error = check(&defs).unwrap_err();
        assert!(error.contains(why), "{error}");
    };
    check(&one(
        "Oak_1",
        json!({ "Object": "trees/oak.s3o", "x": [1, "a"] }),
    ))
    .unwrap();
    for name in ["", "../oak", "a/b", "a.b", "a b", "ö", "a\\b"] {
        refused(one(name, json!({})), "letters, digits and underscores");
    }
    let away = "must lead to a file in the set";
    let decal = |path: &str| {
        json!({ "useBuildingGroundDecal": 1, "buildingGroundDecalType": path,
                "description": "Soil" })
    };
    for path in [
        "../x.s3o", "/x.s3o", "a\\x.s3o", "C:x.s3o", ".x.s3o", "a//x.s3o",
    ] {
        refused(one("oak", json!({ "OBJECT": path })), away);
        refused(one("oak", decal(path)), away);
        let custom = json!({ "customparams": { "n": format!("unittextures/{path}") } });
        refused(one("oak", custom), away);
    }
    refused(one("oak", json!({ "object": "oak.3do" })), ".s3o");
    refused(one("oak", decal("x.lua")), "PNG, DDS or TGA");
    refused(one("oak", json!({ "metal": null })), "a value is");
    refused(one("oak", json!({ "a": [{ "b": null }] })), "a value is");
    let two = serde_json::from_value(json!({ "Oak": {}, "oak": {} })).unwrap();
    refused(two, "Letter case");
    let many = (0..=coilbox_unzip::MAX_ENTRIES).map(|n| (format!("f{n}"), Keys::new()));
    refused(many.collect(), "at most");
}
