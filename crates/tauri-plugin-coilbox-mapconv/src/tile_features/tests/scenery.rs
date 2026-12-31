//! The scenery of a map that was imported from Total Annihilation. The pictures and models
//! are made here, and none is the game's.

use super::*;
use crate::ta_models::tests::{in_a_game, planted};
use crate::ta_models::{
    CHOICE_LUA, FLOATING, FLOATING_LUA, GROUND, GROUND_LUA, SCENERY, SCENERY_LUA,
};

const HANDLERS: [&str; 2] = ["LuaGaia/main.lua", "LuaGaia/draw.lua"];

/// A model that plays this many pictures.
fn playing(frames: usize, texture: &str) -> Vec<u8> {
    let mut whole = model(texture, "");
    let frame = |n| coilbox_s3o::Piece {
        name: format!("frame{n}"),
        ..whole.root.clone()
    };
    whole.root.children = (0..frames).map(frame).collect();
    coilbox_s3o::write(&whole).unwrap()
}

/// Puts the models of a feature whose model goes by the game in a folder, with a picture of
/// its own for each game.
fn put_models(root: &Path, name: &str, folders: &[&str]) {
    for (n, folder) in folders.iter().enumerate() {
        let picture = format!("sheet{n}.png");
        put_picture(root, &picture, n as u8);
        put(
            root,
            &format!("objects3d/{folder}{name}"),
            playing(2, &picture),
        );
    }
}

/// An import with an oak that burns and a barrier, and a kelp that plays two pictures, lies
/// on the ground and floats.
fn imported() -> PathBuf {
    let folder = project();
    let made = planted("tile-scenery", &["ta_oak", "ta_barrier"]).folder;
    for path in files(&made) {
        let wanted = [
            "features",
            "objects3d",
            "unittextures",
            "LuaGaia",
            "mapconfig",
        ];
        if wanted.iter().any(|one| path.starts_with(one)) {
            put(&folder, &path, fs::read(made.join(&path)).unwrap());
        }
    }
    let kelp = "local choice = VFS.Include('mapconfig/coilbox_ta_models.lua')
        return { ta_kelp = { object = choice.solid .. 'kelp.s3o', floating = true,
        customparams = { ta_model = 'solid', ta_ground = 'soil.png 3 4', ta_flat = '1',
        ta_frames = '2', ta_ticks = '5', ta_reclaimed = 'TA_Kelp', category = 'rocks',
        cuspbr = choice.cuspbr } } }";
    put(&folder, GROUND, GROUND_LUA);
    put(&folder, FLOATING, FLOATING_LUA);
    put(&folder, "features/kelp.lua", kelp);
    put_models(&folder, "kelp.s3o", ta_keys::folders(Some("solid")));
    put_picture(&folder, "soil.png", 9);
    folder
}

const ALL: [&str; 3] = ["ta_oak", "ta_barrier", "ta_kelp"];

/// A project with a tile that has `names` of the import on it, and what it held before.
fn grown(names: &[&str]) -> (PathBuf, Vec<String>, BTreeSet<String>) {
    let (set, tile) = cut(&imported(), names);
    let project = project();
    let bare = files(&project);
    let names = place(&set, &tile, &project);
    (project, names, bare)
}

/// The model that a game with this gadget gets, with its pictures in place of their names.
fn drawn_in(root: &Path, name: &str, gadget: (&str, &str)) -> (Vec<u8>, bool) {
    let (object, lit) = in_a_game(root, name, gadget.0, gadget.1);
    let bytes = fs::read(root.join("objects3d").join(object)).unwrap();
    let mut model = coilbox_s3o::read(&bytes).unwrap();
    for name in [&mut model.texture1, &mut model.texture2] {
        if !name.is_empty() {
            *name = hash(&fs::read(root.join("unittextures").join(&name)).unwrap());
        }
    }
    (coilbox_s3o::write(&model).unwrap(), lit)
}

/// What the author sees of each kind of game.
const GAMES: [(&str, &str); 4] = [
    ("map_terrain_type_override.lua", "unitAmbientColor = {0.7"),
    ("a.lua", "-- the engine draws its features"),
    ("cus_gl4.lua", "cus_gl4_editor_features"),
    ("cus_gl4.lua", "SetFeatureEngineDrawMask"),
];

#[test]
fn imported_scenery_is_the_same_on_the_map_that_its_tile_is_placed_on() {
    let (from, (project, names, _)) = (imported(), grown(&ALL));
    // The 3D view has it before a compile.
    let seen = custom_features::read(
        &project,
        &temp_dir("tile-features-cache"),
        &temp_dir("thumbs"),
        None,
    );
    assert!(seen.errors.is_empty(), "{:?}", seen.errors);
    // The oak becomes a burnt one, and both become a smudge.
    assert_eq!((seen.features.len(), seen.models.len()), (5, 4));

    compile(&project, &names).unwrap();
    let (before, after) = (read_back(&from), read_back(&project));
    assert_eq!(after.len(), 5);
    for (old, new) in ALL.iter().zip(&names) {
        assert!(new.starts_with(old), "{new}");
        for game in GAMES {
            let found = drawn_in(&project, new, game);
            assert!(
                found == drawn_in(&from, old, game),
                "{old} in {}: {}",
                game.0,
                game.1
            );
        }
    }

    let custom = |keys: &Keys, key: &str| keys["customparams"][key].as_str().unwrap().to_string();
    let oak = &after[&names[0]];
    let burnt = custom(oak, "ta_burnt");
    assert!(burnt.starts_with("ta_oakdead_"));
    let smudge = oak["featuredead"].as_str().unwrap();
    assert_eq!(after[&burnt]["featuredead"], json!(smudge));
    let picture = after[smudge]["buildinggrounddecaltype"].as_str().unwrap();
    assert!(project.join("unittextures").join(picture).is_file());
    let kelp = &after[&names[2]];
    assert_eq!(custom(kelp, "ta_reclaimed"), names[2]);
    let ground = custom(kelp, "ta_ground");
    let picture = ground.strip_suffix(" 3 4").unwrap();
    assert!(project.join("unittextures").join(picture).is_file());

    // All else that they say is as it was.
    let rest = |keys: &Keys| {
        let mut keys = compared(keys);
        let custom = keys["customparams"].as_object_mut().unwrap();
        custom.retain(|key, _| !["ta_burnt", "ta_reclaimed", "ta_ground"].contains(&key.as_str()));
        keys
    };
    for (old, new) in ALL.iter().zip(&names) {
        assert_eq!(rest(&after[new]), rest(&before[*old]), "{old}");
    }
}

#[test]
fn a_map_gets_the_files_that_its_scenery_needs_and_no_flames() {
    for (name, wanted) in [
        ("ta_oak", &[CHOICE, SCENERY][..]),
        ("ta_barrier", &[CHOICE]),
        ("ta_kelp", &[CHOICE, SCENERY, GROUND, FLOATING]),
    ] {
        let (project, names, bare) = grown(&[name]);
        assert_eq!(files(&project), bare, "nothing is written before a compile");
        compile(&project, &names).unwrap();
        let mut wanted: BTreeSet<String> = wanted.iter().map(|path| path.to_string()).collect();
        if wanted.len() > 1 {
            wanted.extend(HANDLERS.map(String::from));
        }
        let mut found = files(&project);
        found.retain(|path| path.starts_with("LuaGaia") || path.starts_with("mapconfig"));
        assert_eq!(found, wanted, "{name}");
        for path in &found {
            let text = fs::read_to_string(project.join(path)).unwrap();
            assert!(placer::is_ours(&text), "{path}");
        }
    }
}

#[test]
fn scenery_that_nothing_uses_any_more_is_taken_away() {
    let (project, names, bare) = grown(&ALL);
    compile(&project, &names).unwrap();
    let all = files(&project);
    compile(&project, &names).unwrap();
    assert_eq!(files(&project), all);

    // Only the barrier is left, which no gadget does anything for.
    compile(&project, &names[1..2]).unwrap();
    let left = files(&project);
    assert!(left.contains(CHOICE));
    assert!(!project.join("LuaGaia").exists());
    assert!(!project.join("objects3d/ta_plain").exists());
    // Undo, and then all of it goes.
    compile(&project, &names).unwrap();
    assert_eq!(files(&project), all);
    compile(&project, &[]).unwrap();
    assert_eq!(files(&project), bare);
    for folder in [
        "LuaGaia",
        "mapconfig",
        "features",
        "objects3d",
        "unittextures",
    ] {
        assert!(!project.join(folder).exists(), "{folder}");
    }
}

#[test]
fn the_files_of_an_import_and_of_the_author_stay_when_the_tile_goes() {
    let (set, tile) = cut(&imported(), &ALL);
    let target = imported();
    let before = held(&target);
    let names = place(&set, &tile, &target);
    compile(&target, &names).unwrap();
    assert!(files(&target).len() > before.len());
    compile(&target, &[]).unwrap();
    let after = held(&target);
    let changed = |path: &&String| after.get(*path) != before.get(*path);
    let all: BTreeSet<&String> = after.keys().chain(before.keys()).collect();
    assert_eq!(
        all.into_iter().filter(changed).collect::<Vec<_>>(),
        Vec::<&String>::new()
    );

    // One of the author's own in the place of a gadget, and one beside them.
    let project = project();
    let mine = "-- mine\n";
    let weather = "LuaGaia/Gadgets/weather.lua";
    for path in [SCENERY, weather] {
        put(&project, path, mine);
    }
    let names = place(&set, &tile, &project);
    compile(&project, &names).unwrap();
    compile(&project, &[]).unwrap();
    for path in [SCENERY, weather] {
        let text = fs::read_to_string(project.join(path)).unwrap();
        assert_eq!(text, mine, "{path}");
    }
    // What runs the author's gadgets stays, and the gadgets of the tile are gone.
    assert!(HANDLERS.iter().all(|path| project.join(path).is_file()));
    assert!(!project.join(GROUND).exists() && !project.join(CHOICE).exists());
}

#[test]
fn a_definition_that_the_author_changed_keeps_all_of_its_models_and_gadgets() {
    let (project, names, bare) = grown(&["ta_oak", "ta_kelp"]);
    compile(&project, &names).unwrap();
    // The oak's burnt self, and the smudge that both of those leave, are not changed.
    assert_eq!(read_back(&project).len(), 4);
    let own: Vec<PathBuf> = names
        .iter()
        .map(|name| project.join(format!("features/{name}.lua")))
        .collect();
    for lua in &own {
        let changed = fs::read_to_string(lua).unwrap() + "-- mine\n";
        fs::write(lua, changed).unwrap();
    }
    let all = files(&project);
    for _ in 0..2 {
        compile(&project, &[]).unwrap();
        assert_eq!(files(&project), all);
    }
    for lua in &own {
        fs::remove_file(lua).unwrap();
    }
    compile(&project, &[]).unwrap();
    assert_eq!(files(&project), bare);
}

#[test]
fn scenery_keeps_its_names_in_a_zip_and_in_a_second_cut() {
    let (set, tile) = cut(&imported(), &ALL);
    let zip = temp_dir("tile-features-zip").join("set.zip");
    tile_set::export(&set, &zip).unwrap();
    let sets = temp_dir("tile-features-sets");
    tile_set::install(&zip, &sets, false).unwrap();
    assert!(held(&sets.join("trees")) == held(&set));
    let project = project();
    let names = place(&sets.join("trees"), &tile, &project);
    assert_eq!(place(&set, &tile, &project), names);

    let named: Vec<&str> = names.iter().map(String::as_str).collect();
    let third = crate::tile_ground::tests::project();
    let (again, tile) = cut(&project, &named);
    assert_eq!(place(&again, &tile, &third), names);
    compile(&project, &names).unwrap();
    let (again, tile) = cut(&project, &named);
    assert_eq!(place(&again, &tile, &third), names);

    // An older coilbox takes no models from a zip.
    let mut only = held(&set);
    only.retain(|path, _| !path.contains('/'));
    let sets = temp_dir("tile-features-sets");
    tile_set::install(&zip_of(&only), &sets, false).unwrap();
}

#[test]
fn two_sets_can_have_scenery_of_one_name() {
    let project = project();
    let mut names = Vec::new();
    for (n, shade) in [40, 50].into_iter().enumerate() {
        let folder = imported();
        // Only what Beyond All Reason shows differs.
        put_picture(&folder, "sheet1.png", shade);
        let (set, tile) = cut(&folder, &["ta_kelp"]);
        let mut json = read_json(&set);
        json["id"] = json!(format!("trees-{n}"));
        fs::write(set.join(SET_FILE), json.to_string()).unwrap();
        names.extend(place(&set, &tile, &project));
    }
    assert_ne!(names[0], names[1]);
    compile(&project, &names).unwrap();
    let from = |name| drawn_in(&project, name, GAMES[2]);
    assert!(from(&names[0]) != from(&names[1]));
    let from = |name| drawn_in(&project, name, GAMES[0]);
    assert!(from(&names[0]) == from(&names[1]));
}

/// In a game that gets the one that is missing, the feature would have no model.
#[test]
fn scenery_that_lacks_one_of_its_models_is_left_out_and_counted() {
    for folder in ta_keys::FOLDERS {
        let root = imported();
        fs::remove_file(root.join(format!("objects3d/{folder}ta_oak.s3o"))).unwrap();
        let taken = tile_defs::take(&defined(&root), ["ta_oak", "ta_kelp"]);
        let names: Vec<_> = taken.names.keys().collect();
        assert_eq!(names, ["ta_kelp"], "{folder}");
    }
}

/// A set with plain names, and a kelp with these keys for the gadgets.
fn kelp_with(more: Value) -> BTreeMap<String, Vec<u8>> {
    let mut custom = json!({ "ta_model": "solid" });
    let custom_keys = custom.as_object_mut().unwrap();
    custom_keys.extend(more.as_object().unwrap().clone());
    by_hand(
        json!({ "object": "kelp.s3o", "customparams": custom }),
        |files| {
            let root = temp_dir("tile-features-hand");
            put_models(&root, "kelp.s3o", ta_keys::folders(Some("solid")));
            files.extend(held(&root));
        },
    )
}

#[test]
fn a_gadget_never_gets_a_value_that_it_cannot_use() {
    let sets = temp_dir("tile-features-sets");
    let good = kelp_with(json!({ "ta_frames": "2", "ta_ticks": "3", "ta_burn": 40 }));
    tile_set::install(&zip_of(&good), &sets, false).unwrap();
    let project = project();
    let names = place(&sets.join("trees"), "piece", &project);
    compile(&project, &names).unwrap();
    assert!(project.join(SCENERY).is_file());

    for key in ["ta_burn", "ta_spark", "ta_catches", "ta_ticks", "ta_frames"] {
        for value in [
            "",
            "-1",
            "1e9",
            "0x10",
            "nan",
            "2.5",
            " 2",
            "71582789",
            "os.exit()",
        ] {
            refused(&kelp_with(json!({ key: value })), "must be a whole number");
        }
    }
    let needs = "needs a model";
    refused(&kelp_with(json!({ "ta_frames": "2" })), needs);
    refused(
        &kelp_with(json!({ "ta_frames": "0", "ta_ticks": "1" })),
        needs,
    );
    refused(
        &kelp_with(json!({ "ta_frames": "2", "ta_ticks": "0" })),
        needs,
    );
    // A game would go through all of them as it starts.
    let many = json!({ "ta_frames": "257", "ta_ticks": "1" });
    refused(&kelp_with(many), "ta_frames can be 256 at most");
    let more = json!({ "ta_frames": "3", "ta_ticks": "1" });
    refused(&kelp_with(more), "does not have 3 pictures");
    // Or through all the pieces of its model, however few it plays.
    let with = |pieces| {
        let mut all = kelp_with(json!({ "ta_frames": "2", "ta_ticks": "1" }));
        for folder in ta_keys::folders(Some("solid")) {
            let bytes = playing(pieces, "sheet0.png");
            all.insert(format!("objects3d/{folder}kelp.s3o"), bytes);
        }
        all
    };
    tile_set::install(&zip_of(&with(256)), &temp_dir("tile-features-sets"), false).unwrap();
    refused(&with(257), "too many pieces");
    for ground in ["soil.png", "soil.png 0 4", "a b.png 1 1", " 1 1"] {
        let ground = json!({ "ta_ground": ground });
        refused(&kelp_with(ground), "ta_ground must be a picture");
    }
    let away = json!({ "ta_ground": "../../hill.png 1 1" });
    refused(&kelp_with(away), "must lead to a file in the set");
    let other = json!({ "ta_ground": "notes.txt 1 1" });
    refused(&kelp_with(other), "not a PNG, DDS or TGA");
}

#[test]
fn each_model_of_a_stranger_is_checked() {
    let sets = || temp_dir("tile-features-sets");
    for folder in ta_keys::folders(Some("solid")) {
        let path = format!("objects3d/{folder}kelp.s3o");
        let with = |bytes: Vec<u8>| {
            let mut all = kelp_with(json!({}));
            all.insert(path.clone(), bytes);
            all
        };
        refused(&with(b"damaged".to_vec()), "kelp.s3o");
        refused(
            &with(playing(2, "../../hill.png")),
            "must lead to a file in the set",
        );
        refused(&with(dense(MAX_MODEL_BYTES / 4 * 5)), "too large");
    }
    // Each fits alone.
    let mut all = kelp_with(json!({}));
    for (n, folder) in ta_keys::folders(Some("solid")).iter().enumerate() {
        let mut big = dense(MAX_MODEL_BYTES / 5 * 2);
        big[16] ^= n as u8;
        all.insert(format!("objects3d/{folder}kelp.s3o"), big);
    }
    refused(&all, "too large");

    // A set can be without one, as an older coilbox leaves it, and gives the map nothing.
    let mut all = kelp_with(json!({}));
    all.remove("objects3d/ta_bar/kelp.s3o").unwrap();
    let sets = sets();
    tile_set::install(&zip_of(&all), &sets, false).unwrap();
    let project = project();
    let bare = files(&project);
    let names = place(&sets.join("trees"), "piece", &project);
    compile(&project, &names).unwrap();
    assert_eq!(files(&project), bare);
}

#[cfg(unix)]
#[test]
fn a_link_in_the_place_of_a_model_for_one_game_is_refused() {
    let outside = imported().join("objects3d/ta_bar/kelp.s3o");
    let folder = temp_dir("tile-features-hand");
    for (path, bytes) in kelp_with(json!({})) {
        put(&folder, &path, &bytes);
    }
    let link = folder.join("objects3d/ta_bar/kelp.s3o");
    fs::remove_file(&link).unwrap();
    std::os::unix::fs::symlink(&outside, &link).unwrap();
    let error = tile_set::install(&folder, &temp_dir("tile-features-sets"), false);
    assert!(error.unwrap_err().contains("leads outside"));

    let source = imported();
    let link = source.join("objects3d/ta_bar/ta_oak.s3o");
    fs::remove_file(&link).unwrap();
    std::os::unix::fs::symlink(&outside, &link).unwrap();
    let taken = tile_defs::take(&defined(&source), ["ta_oak"]);
    assert_eq!(taken, Bundle::default());
}

/// The gadgets and the choice are coilbox's own, whatever is in the set.
#[test]
fn no_gadget_comes_from_a_set() {
    let evil = b"error('it ran')".to_vec();
    let mut all = kelp_with(json!({ "ta_burn": "1", "cuspbr": "yes" }));
    for path in [CHOICE, SCENERY] {
        all.insert(path.into(), evil.clone());
    }
    let sets = temp_dir("tile-features-sets");
    tile_set::install(&zip_of(&all), &sets, false).unwrap();
    let found = files(&sets.join("trees"));
    assert!(!found.iter().any(|path| path.ends_with(".lua")));
    let project = project();
    for (path, bytes) in &all {
        put(&project.join(".tiles/trees"), path, bytes);
    }
    let names = place(&sets.join("trees"), "piece", &project);
    compile(&project, &names).unwrap();
    let text = |path: &str| fs::read_to_string(project.join(path)).unwrap();
    assert_eq!(text(CHOICE), CHOICE_LUA);
    assert_eq!(text(SCENERY), SCENERY_LUA);
    // Only the choice says that, for the one game.
    assert!(!drawn_in(&project, &names[0], GAMES[0]).1);
    assert!(drawn_in(&project, &names[0], GAMES[2]).1);
}

/// A record can come from a stranger too.
#[test]
fn a_record_takes_no_other_gadget_away() {
    let project = project();
    let marked = format!("{}\n", placer::MARKER);
    let paths = [
        "LuaGaia/Gadgets/other.lua",
        "LuaGaia/Gadgets/coilbox_ta_fire.lua",
        "mapconfig/other.lua",
        "objects3d/ta_other/oak_12345678.s3o",
    ];
    for path in paths {
        put(&project, path, &marked);
    }
    let record: BTreeMap<&str, String> = paths
        .into_iter()
        .map(|path| (path, hash(marked.as_bytes())))
        .collect();
    let before = files(&project);
    put(
        &project,
        RECORD_FILE,
        json!({ "files": record }).to_string(),
    );
    compile(&project, &[]).unwrap();
    assert_eq!(files(&project), before);
}

#[cfg(unix)]
#[test]
fn a_linked_folder_of_gadgets_is_not_written_to() {
    use crate::project_files::links::Outside;
    let (project, names, _) = grown(&["ta_kelp"]);
    let outside = Outside::new();
    outside.link_folder(&project, "LuaGaia");
    assert!(compile(&project, &names).is_err());
    outside.is_untouched();
}
