use std::collections::BTreeSet;
use std::fs;
use std::io::Write;

use serde_json::json;

use super::*;
use crate::custom_features;
use crate::indoor_pieces::tests::shipped;
use crate::test_dir::temp_dir;
use crate::tile_cut::{self, Cut};
use crate::tile_defs::tests::{dds, dense, map, model, put, put_model, put_picture};
use crate::tile_defs::{Keys, MAX_MODEL_BYTES};
use crate::tile_ground::tests::project;
use crate::tile_set::{Installed, TileSet, SET_FILE};

mod pieces;
mod scenery;

/// A project with ground, `oak.s3o` and these Lua definitions.
fn forest(lua: &str) -> PathBuf {
    let (folder, own) = (project(), map(lua));
    for path in files(&own) {
        put(&folder, &path, fs::read(own.join(&path)).unwrap());
    }
    folder
}

/// Every file under `root` but for the project's tiles, by its path there.
fn files(root: &Path) -> BTreeSet<String> {
    let mut found = BTreeSet::new();
    let mut folders = vec![root.to_path_buf()];
    while let Some(folder) = folders.pop() {
        for entry in fs::read_dir(folder).unwrap() {
            let path = entry.unwrap().path();
            if path.ends_with(".tiles") {
                continue;
            }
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

/// The first square of a project with features of these names on it.
fn piece(folder: &Path, names: &[&str]) -> Cut {
    let at = |(n, name): (usize, &&str)| json!({ "name": name, "x": n * 8, "z": 9, "rot": 0 });
    let features: Vec<Value> = names.iter().enumerate().map(at).collect();
    serde_json::from_value(json!({
        "opts": { "maintexture": "texture.png", "outSuffix": "m", "heightmap": "heightmap.png",
                  "minh": 0, "maxh": 100, "noclamp": true },
        "outDir": folder, "folder": folder, "features": features,
        "area": { "x": 0, "z": 0, "sizeX": 128, "sizeZ": 128 },
    }))
    .unwrap()
}

/// Cuts that square into a new set, and answers the set's folder and the tile's id.
fn cut(folder: &Path, names: &[&str]) -> (PathBuf, String) {
    let sets = temp_dir("tile-features-sets");
    let wanted = json!({ "newSet": "Trees", "name": "Piece", "world": "Lush",
        "paintedLight": false, "features": true, "source": "" });
    let wanted = serde_json::from_value(wanted).unwrap();
    let shape = Default::default();
    let saved = tile_cut::save(&piece(folder, names), &shape, wanted, &sets).unwrap();
    (sets.join(saved.set), saved.tile.id)
}

/// Copies a tile into `project`, and answers the names of its features there.
fn place(set: &Path, tile: &str, project: &Path) -> Vec<String> {
    let copied = tile_set::copy_to_project(set, tile, project).unwrap();
    let own = tile_set::read(&copied.folder).unwrap();
    let features = own.tile(&copied.id).unwrap().features.iter();
    features.map(|feature| feature.name.clone()).collect()
}

fn compile(project: &Path, names: &[String]) -> Result<(), String> {
    compile_in(project, names, Style::Military)
}

/// The same with the indoor pieces in another style.
fn compile_in(project: &Path, names: &[String], style: Style) -> Result<(), String> {
    let placed = Placed {
        folder: project.to_path_buf(),
        names: names.to_vec(),
        style,
    };
    let pieces = Shipped {
        style: placed.style,
        ..shipped(&temp_dir("tile-features-library"))
    };
    write(project, Some(&placed), &pieces)
}

/// The evaluated keys of each definition in the map.
fn read_back(root: &Path) -> BTreeMap<String, Keys> {
    let (found, errors) = raw_definitions(root);
    assert!(errors.is_empty(), "{errors:?}");
    let found = found.into_iter();
    found.map(|(name, raw)| (name, raw.keys)).collect()
}

/// The shade of the picture that the feature `name` of the compiled map is drawn with.
fn shade(root: &Path, name: &str) -> u8 {
    let keys = &read_back(root)[name];
    let path = format!("objects3d/{}", keys["object"].as_str().unwrap());
    let model = coilbox_s3o::read(&fs::read(root.join(path)).unwrap()).unwrap();
    let picture = image::open(root.join("unittextures").join(model.texture1)).unwrap();
    picture.into_rgba8().get_pixel(0, 0)[0]
}

const OAK: &str = "return { oak = { object = 'oak.s3o', description = 'An oak' } }";

#[test]
fn a_cut_feature_is_in_the_map_that_its_tile_is_placed_on() {
    let folder = forest(OAK);
    let (set, tile) = cut(&folder, &["Oak", "rock", "oak"]);
    let project = project();
    let bare = files(&project);
    let names = place(&set, &tile, &project);
    assert_eq!(names[1], "rock");
    assert_eq!(names[0], names[2]);
    // It is seen before the map is compiled, and not as the author's own.
    let seen = custom_features::read(
        &project,
        &temp_dir("tile-features-cache"),
        &temp_dir("thumbs"),
        None,
    );
    assert!(seen.errors.is_empty(), "{:?}", seen.errors);
    assert_eq!(seen.features.len(), 1);
    assert_eq!(seen.features[0].name, names[0]);
    assert_eq!(seen.features[0].file, ".tiles/trees/tileset.json");
    assert!(!seen.features[0].owned);
    assert!(seen
        .models
        .contains_key(seen.features[0].object.as_ref().unwrap()));
    assert_eq!(files(&project), bare);

    compile(&project, &names).unwrap();
    let found = &read_back(&project)[&names[0]];
    assert_eq!(found["description"], json!("An oak"));
    assert_eq!(shade(&project, &names[0]), 1);
    let packed = crate::archive::contents(&project, "").unwrap().entries;
    let packed: Vec<_> = packed.into_iter().map(|one| one.archive_path).collect();
    assert_eq!(packed.len(), 4, "{packed:?}");
    // The form does not offer to change it.
    let seen = custom_features::read(
        &project,
        &temp_dir("tile-features-cache"),
        &temp_dir("thumbs"),
        None,
    );
    assert!(!seen.features[0].owned);

    // A tile that is cut from this map brings it too, compiled or not.
    let (again, tile) = cut(
        &project,
        &names.iter().map(String::as_str).collect::<Vec<_>>(),
    );
    let third = crate::tile_ground::tests::project();
    assert_eq!(place(&again, &tile, &third), names);
    compile(&project, &[]).unwrap();
    assert_eq!(files(&project), bare);
    let (again, tile) = cut(&project, &[&names[0]]);
    assert_eq!(place(&again, &tile, &third), [names[0].clone()]);
}

#[test]
fn two_sets_can_have_a_feature_of_one_name() {
    let project = project();
    let mut names = Vec::new();
    for shade in [40, 50, 40] {
        let folder = forest(OAK);
        put_picture(&folder, "bark.png", shade);
        let (set, tile) = cut(&folder, &["oak"]);
        // Each set has another id.
        let mut json: Value = read_json(&set);
        json["id"] = json!(format!("trees-{}", names.len()));
        fs::write(set.join(SET_FILE), json.to_string()).unwrap();
        names.extend(place(&set, &tile, &project));
    }
    assert_eq!(names[0], names[2]);
    assert_ne!(names[0], names[1]);
    compile(&project, &names).unwrap();
    assert_eq!(read_back(&project).len(), 2);
    assert_eq!(shade(&project, &names[0]), 40);
    assert_eq!(shade(&project, &names[1]), 50);
}

fn read_json(set: &Path) -> Value {
    serde_json::from_slice(&fs::read(set.join(SET_FILE)).unwrap()).unwrap()
}

/// The keys that have to differ, and all others of the author's.
fn compared(keys: &Keys) -> Keys {
    let mut keys = keys.clone();
    for key in ["name", "object", "featuredead", "buildinggrounddecaltype"] {
        keys.remove(key);
    }
    keys
}

#[test]
fn every_key_of_the_author_is_in_the_compiled_map() {
    let lua = r#"
        local tree = {
            name = "Oak", description = "An \"oak\"\nof [[mine]]", object = "oak.s3o",
            footprintX = 2, footprintZ = 3.5, height = 1/3, mass = 1e30,
            blocking = false, upright = true, reclaimTime = -1,
            collisionVolumeType = "cylY", collisionVolumeScales = "10 20 10",
            collisionVolumeOffsets = { 0, 4.25, 0 }, featureDead = "stump",
            useBuildingGroundDecal = true, buildingGroundDecalType = "soil.dds",
            buildingGroundDecalSizeX = 7,
            customParams = { Provider = "me", list = { "a", "b" }, ["a key"] = "]]" },
        }
        return lowerkeys({ [tree.name] = tree, Stump = { metal = 0.1 } })
    "#;
    let folder = forest(lua);
    put(&folder, "unittextures/soil.dds", dds(4, 4));
    let (set, tile) = cut(&folder, &["OAK"]);
    let project = project();
    let names = place(&set, &tile, &project);
    compile(&project, &names).unwrap();
    let (before, after) = (read_back(&folder), read_back(&project));
    assert_eq!(after.len(), 2);
    let oak = &after[&names[0]];
    assert_eq!(compared(oak), compared(&before["oak"]));
    assert_eq!(oak["name"], json!(names[0]));
    let stump = &after[oak["featuredead"].as_str().unwrap()];
    assert_eq!(stump, &before["stump"]);
    let soil = oak["buildinggrounddecaltype"].as_str().unwrap();
    assert!(project.join("unittextures").join(soil).is_file());
}

#[test]
fn a_tdf_definition_is_copied_with_its_sections() {
    let folder = forest("return {}");
    let tdf = "[Elm]\n{\n object=oak.s3o;\n metal=2.50;\n blocking=0;\n\
               [customParams]\n {\n  kind=tree;\n }\n}\n";
    put(&folder, "features/all/elm.tdf", tdf);
    let (set, tile) = cut(&folder, &["elm"]);
    let project = project();
    let names = place(&set, &tile, &project);
    compile(&project, &names).unwrap();
    let elm = &read_back(&project)[&names[0]];
    assert_eq!(
        compared(elm),
        json!({ "metal": "2.50", "blocking": "0", "customparams": { "kind": "tree" } })
            .as_object()
            .unwrap()
            .clone()
    );
    assert!(!definitions(&project).0[0].blocking);
}

#[test]
fn a_set_that_is_made_again_gives_a_new_tile_and_the_old_one_stays() {
    let (folder, project) = (forest(OAK), project());
    let (set, tile) = cut(&folder, &["oak"]);
    let first = place(&set, &tile, &project);
    put_picture(&folder, "bark.png", 77);
    let (set, tile) = cut(&folder, &["oak"]);
    let copied = tile_set::copy_to_project(&set, &tile, &project).unwrap();
    assert_eq!(copied.id, "piece-2");
    let second = place(&set, &tile, &project);
    assert_ne!(first, second);
    compile(&project, &[first.clone(), second.clone()].concat()).unwrap();
    assert_eq!(shade(&project, &first[0]), 1);
    assert_eq!(shade(&project, &second[0]), 77);
}

const TWO: &str = "return { oak = { object = 'oak.s3o', featuredead = 'stump' },
    elm = { object = 'elm.s3o' }, stump = { object = 'elm.s3o' } }";

/// A project with a tile that has an oak and an elm, which share a picture.
fn wood() -> (PathBuf, Vec<String>, BTreeSet<String>) {
    let folder = forest(TWO);
    put_model(&folder, "elm.s3o", "bark.png", "");
    let (set, tile) = cut(&folder, &["oak", "elm"]);
    let project = project();
    let bare = files(&project);
    let names = place(&set, &tile, &project);
    (project, names, bare)
}

#[test]
fn what_nothing_uses_any_more_is_taken_away() {
    let (project, names, bare) = wood();
    compile(&project, &names).unwrap();
    let all = files(&project);
    // Three definitions, two models, two pictures and the record.
    assert_eq!(all.len(), bare.len() + 8, "{all:?}");
    let lua = project.join(format!("features/{}.lua", names[0]));
    let made = fs::metadata(&lua).unwrap().modified().unwrap();
    compile(&project, &names).unwrap();
    assert_eq!(files(&project), all);
    assert_eq!(fs::metadata(&lua).unwrap().modified().unwrap(), made);

    // The author took the elm from the tile, in capitals, and deleted the tile.
    compile(&project, &[names[1].to_uppercase()]).unwrap();
    assert_eq!(files(&project).len(), bare.len() + 4);
    assert_eq!(shade(&project, &names[1]), 1);
    // Undo, and then all of it goes.
    compile(&project, &names).unwrap();
    assert_eq!(files(&project), all);
    let pieces = shipped(&temp_dir("tile-features-library"));
    write(&project, None, &pieces).unwrap();
    assert_eq!(files(&project), bare);
    for folder in ["features", "objects3d", "unittextures"] {
        assert!(!project.join(folder).exists(), "{folder}");
    }
}

#[test]
fn a_definition_that_the_author_changed_stays_with_its_model() {
    let (project, names, bare) = wood();
    compile(&project, &names).unwrap();
    let elm = project.join(format!("features/{}.lua", names[1]));
    let changed = fs::read_to_string(&elm).unwrap() + "-- mine\n";
    fs::write(&elm, &changed).unwrap();
    for names in [&names[..], &[], &[]] {
        compile(&project, names).unwrap();
        assert_eq!(fs::read_to_string(&elm).unwrap(), changed);
        assert_eq!(shade(&project, &names_of(&project)[0]), 1);
    }
    // The definition, its model, its picture and the record.
    assert_eq!(files(&project).len(), bare.len() + 4);
    fs::remove_file(&elm).unwrap();
    compile(&project, &[]).unwrap();
    assert_eq!(files(&project), bare);
}

#[test]
fn what_an_authors_definition_turns_into_stays() {
    let (project, names, _) = wood();
    compile(&project, &names).unwrap();
    let mut found = read_back(&project).into_keys();
    let stump = found.find(|name| name.starts_with("stump")).unwrap();
    let dead = stump.to_uppercase();
    let own = format!("return {{ mine = {{ featureDead = '{dead}' }} }}");
    put(&project, "features/mine.lua", own);
    for _ in 0..2 {
        compile(&project, &[]).unwrap();
        let found = read_back(&project);
        assert_eq!(found.keys().collect::<Vec<_>>(), ["mine", stump.as_str()]);
        assert_eq!(shade(&project, &stump), 1);
    }
    fs::remove_file(project.join("features/mine.lua")).unwrap();
    compile(&project, &[]).unwrap();
    assert!(!project.join("features").exists());
}

fn names_of(root: &Path) -> Vec<String> {
    let mut names: Vec<String> = read_back(root).into_keys().collect();
    names.retain(|name| name.starts_with("elm"));
    names
}

#[test]
fn a_feature_and_a_file_of_the_authors_own_are_kept() {
    let (project, names, _) = wood();
    let own = format!("return {{ ['{}'] = {{ metal = 5 }} }}", names[1]);
    put(&project, "features/mine.lua", &own);
    let oak = format!("features/{}.lua", names[0]);
    put(&project, &oak, "-- nothing yet\nreturn {}");
    compile(&project, &names).unwrap();
    assert!(!project.join(format!("features/{}.lua", names[1])).exists());
    assert_eq!(read_back(&project)[&names[1]]["metal"], json!(5));
    let kept = |path: &str| fs::read_to_string(project.join(path)).unwrap();
    assert_eq!(kept(&oak), "-- nothing yet\nreturn {}");
    compile(&project, &[]).unwrap();
    assert_eq!(kept(&oak), "-- nothing yet\nreturn {}");
    assert_eq!(kept("features/mine.lua"), own);
    assert!(!project.join(RECORD_FILE).exists());
}

/// A record can come from a stranger, and say that any file is one of coilbox's.
#[test]
fn only_files_that_a_compile_can_have_written_are_deleted() {
    let project = project();
    let outside = temp_dir("tile-features-outside");
    put(&outside, "a_12345678.lua", "x");
    let away = format!("features/../{}/a_12345678.lua", outside.display());
    let paths = [
        "features/oak.lua",
        "texture.png",
        "objects3d/oak_12345678.txt",
        "features/sub/oak_12345678.lua",
    ];
    for path in &paths[..] {
        put(&project, path, "x");
    }
    let record: BTreeMap<&str, String> = paths
        .into_iter()
        .chain([away.as_str()])
        .map(|path| (path, hash(b"x")))
        .collect();
    let before = files(&project);
    put(
        &project,
        RECORD_FILE,
        json!({ "files": record }).to_string(),
    );
    compile(&project, &[]).unwrap();
    assert_eq!(files(&project), before);
    assert!(outside.join("a_12345678.lua").exists());
}

#[cfg(unix)]
#[test]
fn links_in_the_map_are_replaced_and_not_followed() {
    use crate::project_files::links::Outside;
    let (project, names, _) = wood();
    compile(&project, &names).unwrap();
    let made: Vec<String> = files(&project)
        .into_iter()
        .filter(|path| path.contains('/'))
        .collect();
    let made: Vec<&str> = made.iter().map(String::as_str).collect();
    let outside = Outside::new();
    outside.link(&project, &made);
    compile(&project, &names).unwrap();
    outside.is_replaced(&project, &made);
    for folder in ["features", "objects3d", "unittextures"] {
        fs::remove_dir_all(project.join(folder)).unwrap();
    }
    outside.link_folder(&project, "objects3d");
    assert!(compile(&project, &names).is_err());
    outside.is_untouched();
}

/// Writes a zip with these files.
fn zip_of(files: &BTreeMap<String, Vec<u8>>) -> PathBuf {
    let path = temp_dir("tile-features-zip").join("set.zip");
    let mut zip = zip::ZipWriter::new(fs::File::create(&path).unwrap());
    for (name, bytes) in files {
        let options = zip::write::SimpleFileOptions::default();
        zip.start_file(name.as_str(), options).unwrap();
        zip.write_all(bytes).unwrap();
    }
    zip.finish().unwrap();
    path
}

fn held(set: &Path) -> BTreeMap<String, Vec<u8>> {
    let files = files(set).into_iter();
    files
        .map(|path| (path.clone(), fs::read(set.join(path)).unwrap()))
        .collect()
}

#[test]
fn a_set_keeps_its_features_in_a_zip() {
    let folder = forest(TWO);
    put_model(&folder, "elm.s3o", "bark.png", "");
    let (set, _) = cut(&folder, &["oak", "elm"]);
    let zip = temp_dir("tile-features-zip").join("set.zip");
    tile_set::export(&set, &zip).unwrap();
    for source in [&zip, &set] {
        let sets = temp_dir("tile-features-sets");
        tile_set::install(source, &sets, false).unwrap();
        assert_eq!(held(&sets.join("trees")), held(&set));
    }
}

/// An older coilbox takes no models from a zip, and keeps the definitions.
#[test]
fn a_set_whose_models_are_missing_can_be_used() {
    let (set, tile) = cut(&forest(OAK), &["oak"]);
    let mut only: BTreeMap<String, Vec<u8>> = held(&set);
    only.retain(|path, _| !path.contains('/'));
    let sets = temp_dir("tile-features-sets");
    let done = Installed::Done("trees".into());
    let installed = tile_set::install(&zip_of(&only), &sets, false).unwrap();
    assert_eq!(installed, done);
    let project = project();
    let bare = files(&project);
    let names = place(&sets.join("trees"), &tile, &project);
    compile(&project, &names).unwrap();
    assert_eq!(files(&project), bare);
    tile_set::export(
        &sets.join("trees"),
        &temp_dir("tile-features-zip").join("a.zip"),
    )
    .unwrap();

    // The whole set gives the same tile what it lacked.
    assert_eq!(place(&set, &tile, &project), names);
    compile(&project, &names).unwrap();
    assert_eq!(shade(&project, &names[0]), 1);
    // And one that lost a file gets it back.
    let own = project.join(".tiles/trees");
    for path in files(&own).iter().filter(|path| path.contains('/')) {
        fs::write(own.join(path), "damaged").unwrap();
    }
    compile(&project, &names).unwrap();
    assert_eq!(files(&project), bare);
    place(&set, &tile, &project);
    compile(&project, &names).unwrap();
    assert_eq!(shade(&project, &names[0]), 1);
}

/// A set made by hand, with plain names, whose definition of `oak` and files `change` can
/// make anything of.
fn by_hand(
    keys: Value,
    change: impl FnOnce(&mut BTreeMap<String, Vec<u8>>),
) -> BTreeMap<String, Vec<u8>> {
    let (set, _) = cut(&project(), &["oak"]);
    let mut json = read_json(&set);
    json["featureDefs"] = json!({ "oak": keys });
    let mut all = held(&set);
    all.insert(SET_FILE.into(), json.to_string().into_bytes());
    let own = held(&map("return {}"));
    let own = own.into_iter().filter(|(path, _)| !path.ends_with(".lua"));
    all.extend(own);
    change(&mut all);
    all
}

/// Refused as a zip, as a folder and, when `own`, in a project that has it as its copy.
#[track_caller]
fn refused(files: &BTreeMap<String, Vec<u8>>, why: &str) {
    let sets = temp_dir("tile-features-sets");
    let error = tile_set::install(&zip_of(files), &sets, false).unwrap_err();
    assert!(error.contains(why), "{why:?} is not in {error:?}");
    assert!(held(&sets).is_empty());
    // A project from a stranger gives the map nothing of it.
    let project = project();
    for (path, bytes) in files {
        put(&project.join(".tiles/trees"), path, bytes);
    }
    nothing_of_it(&project);
}

#[track_caller]
fn nothing_of_it(project: &Path) {
    let before = files(project);
    compile(project, &["oak".into(), "armcom_dead".into()]).unwrap();
    assert_eq!(files(project), before);
    let seen = custom_features::read(
        project,
        &temp_dir("tile-features-cache"),
        &temp_dir("thumbs"),
        None,
    );
    assert!(seen.features.is_empty());
}

#[test]
fn a_set_made_by_hand_gets_new_names_in_a_project() {
    let all = by_hand(json!({ "Object": "oak.s3o", "Metal": 3 }), |_| {});
    let sets = temp_dir("tile-features-sets");
    tile_set::install(&zip_of(&all), &sets, false).unwrap();
    let project = project();
    let names = place(&sets.join("trees"), "piece", &project);
    assert!(names[0].starts_with("oak_"), "{names:?}");
    compile(&project, &names).unwrap();
    assert_eq!(read_back(&project)[&names[0]]["metal"], json!(3));
}

#[test]
fn a_set_from_a_stranger_cannot_lead_outside_its_folder() {
    let oak = || json!({ "object": "oak.s3o" });
    let away = "must lead to a file in the set";
    refused(&by_hand(json!({ "object": "../oak.s3o" }), |_| {}), away);
    refused(&by_hand(json!({ "metal": null }), |_| {}), "a value is");
    refused(&by_hand(json!("os.exit()"), |_| {}), "not valid");
    let inside = |name: &'static str| {
        move |files: &mut BTreeMap<String, Vec<u8>>| {
            let bytes = coilbox_s3o::write(&model(name, "")).unwrap();
            files.insert("objects3d/oak.s3o".into(), bytes);
        }
    };
    for name in ["../../hill.png", "/etc/passwd.png", "a\\..\\x.png"] {
        refused(&by_hand(oak(), inside(name)), away);
    }
    refused(
        &by_hand(oak(), inside("notes.txt")),
        "not a PNG, DDS or TGA",
    );
}

#[test]
fn a_damaged_or_huge_file_of_a_stranger_is_refused() {
    let oak = || json!({ "object": "oak.s3o" });
    let broken = |change: fn(&mut Vec<u8>)| {
        by_hand(oak(), |files| {
            change(files.get_mut("objects3d/oak.s3o").unwrap());
        })
    };
    let count = coilbox_s3o::HEADER_SIZE + 12;
    assert_eq!(count, 64);
    // It claims four billion vertices.
    let claims = broken(|bytes| bytes[64..68].fill(255));
    refused(&claims, "runs past the end of the file");
    refused(&broken(|bytes| bytes.truncate(80)), "objects3d/oak.s3o");
    let index = coilbox_s3o::HEADER_SIZE + coilbox_s3o::PIECE_SIZE + 5 + 96;
    assert_eq!(index, 205);
    refused(&broken(|bytes| bytes[205] = 9), "is damaged");

    let huge = |bytes: Vec<u8>| {
        by_hand(oak(), |files| {
            let model = coilbox_s3o::write(&model("a.dds", "")).unwrap();
            files.insert("objects3d/oak.s3o".into(), model);
            files.insert("unittextures/a.dds".into(), bytes);
        })
    };
    refused(&huge(dds(65_536, 65_536)), "too large");
    refused(&huge(b"not a picture".to_vec()), "not a dds picture");
}

/// Each piece is small in the file, because they all have the same vertices.
#[test]
fn a_small_model_that_fills_the_memory_is_refused() {
    let bytes = dense(MAX_MODEL_BYTES / 4 * 5);
    assert!(bytes.len() < 1_000_000);
    let set = by_hand(json!({ "object": "oak.s3o" }), |files| {
        files.insert("objects3d/oak.s3o".into(), bytes);
    });
    refused(&set, "too large");
}

/// `oak` turns into `stump`, and each has a model that fits alone.
#[test]
fn a_set_whose_models_fill_the_memory_together_is_refused() {
    let mut big = dense(MAX_MODEL_BYTES / 3 * 2);
    let keys = json!({ "object": "oak.s3o", "featuredead": "stump" });
    let mut all = by_hand(keys, |files| {
        files.insert("objects3d/oak.s3o".into(), big.clone());
    });
    big[16] ^= 1;
    all.insert("objects3d/stump.s3o".into(), big);
    let mut json: Value = serde_json::from_slice(&all[SET_FILE]).unwrap();
    let mut with = |object: &str| {
        json["featureDefs"]["stump"] = json!({ "object": object });
        all.insert(SET_FILE.into(), json.to_string().into_bytes());
        all.clone()
    };
    refused(&with("stump.s3o"), "too large");
    // One model for both counts once.
    let sets = temp_dir("tile-features-sets");
    tile_set::install(&zip_of(&with("OAK.s3o")), &sets, false).unwrap();
}

/// A project from a stranger can have any number of sets.
#[test]
fn the_models_of_all_the_sets_of_a_project_have_one_limit() {
    let project = project();
    let mut names = Vec::new();
    for n in 0..2 {
        let folder = forest(OAK);
        let mut big = dense(MAX_MODEL_BYTES / 3 * 2);
        big[16] ^= n;
        put(&folder, "objects3d/oak.s3o", big);
        let (set, tile) = cut(&folder, &["oak"]);
        let mut json = read_json(&set);
        json["id"] = json!(format!("trees-{n}"));
        fs::write(set.join(SET_FILE), json.to_string()).unwrap();
        names.extend(place(&set, &tile, &project));
    }
    assert_ne!(names[0], names[1]);
    let seen = shown(&project).unwrap();
    assert_eq!(seen.features.len(), 1);
    assert_eq!(seen.features[0].name, names[0]);
    assert_eq!(seen.files.len(), 1);
    // A map with only the other one on it has that.
    compile(&project, &names[1..]).unwrap();
    assert!(read_back(&project).contains_key(&names[1]));
}

/// The definition names files with plain names, and beside them are others with the names
/// that those get.
#[test]
fn the_view_and_a_cut_have_the_files_that_were_counted() {
    let (set, tile) = cut(&forest(OAK), &["oak"]);
    let project = project();
    let names = place(&set, &tile, &project);
    let own = project.join(".tiles/trees");
    let cache = temp_dir("tile-features-cache");
    let seen = || {
        let seen = custom_features::read(&project, &cache, &cache, None);
        assert!(seen.errors.is_empty(), "{:?}", seen.errors);
        assert_eq!(seen.features[0].name, names[0]);
        json!([seen.models, seen.points])
    };
    let copied = || {
        let names = names.iter().map(String::as_str);
        tile_defs::take(&defined(&project), names)
    };
    let before = (seen(), copied());
    assert_eq!(before.1.files.len(), 3);
    assert_eq!(before.0[0].as_object().unwrap().len(), 1);

    for path in files(&own).iter().filter(|path| path.contains('/')) {
        let other = if path.ends_with(".s3o") {
            dense(MAX_MODEL_BYTES / 8)
        } else {
            b"another picture".to_vec()
        };
        fs::write(own.join(path), other).unwrap();
    }
    put_model(&own, "oak.s3o", "bark.png", "bark2.tga");
    put_picture(&own, "bark.png", 1);
    put_picture(&own, "bark2.tga", 2);
    let mut json = read_json(&own);
    json["featureDefs"][&names[0]]["object"] = json!("oak.s3o");
    fs::write(own.join(SET_FILE), json.to_string()).unwrap();
    assert!(seen() == before.0, "another file was drawn");
    assert!(copied() == before.1, "another file was cut");
}

/// A coilbox from before `featureDefs` keeps it whole, as a field it does not know, and puts
/// it in the project with the first tile.
#[test]
fn a_copy_with_definitions_that_no_tile_uses_takes_more_tiles() {
    let folder = forest(TWO);
    put_model(&folder, "elm.s3o", "bark.png", "");
    let (set, tile) = cut(&folder, &["oak", "elm"]);
    let project = project();
    let copied = tile_set::copy_to_project(&set, &tile, &project).unwrap();
    let mut json = read_json(&copied.folder);
    json["tiles"][0]["features"] = json!([]);
    fs::write(copied.folder.join(SET_FILE), json.to_string()).unwrap();
    let names = place(&set, &tile, &project);
    compile(&project, &names).unwrap();
    assert_eq!(read_back(&project).len(), 3);

    // A set is still refused with them.
    fs::write(set.join(SET_FILE), json.to_string()).unwrap();
    let error = tile_set::read(&set).unwrap_err();
    assert!(error.contains("No tile uses"), "{error}");
}

#[test]
fn definitions_that_no_tile_uses_are_refused() {
    let mut all = by_hand(json!({ "featuredead": "stump" }), |_| {});
    let mut json: Value = serde_json::from_slice(&all[SET_FILE]).unwrap();
    json["featureDefs"]["Stump"] = json!({ "featureDead": "oak" });
    all.insert(SET_FILE.into(), json.to_string().into_bytes());
    let sets = temp_dir("tile-features-sets");
    tile_set::install(&zip_of(&all), &sets, false).unwrap();
    json["featureDefs"]["ash"] = json!({});
    all.insert(SET_FILE.into(), json.to_string().into_bytes());
    refused(&all, "No tile uses");
}

/// The name of a feature of the game's, in a project's own copy of a set.
#[test]
fn a_name_that_is_not_made_from_the_content_gives_the_map_nothing() {
    let (project, names, _) = wood();
    let own = project.join(".tiles/trees");
    let mut json = read_json(&own);
    let defs = json["featureDefs"].as_object_mut().unwrap();
    let mut oak = defs[&names[0]].clone();
    defs.insert("armcom_dead".into(), oak.clone());
    oak["metal"] = json!(100_000);
    defs.insert(names[0].clone(), oak);
    let features = json["tiles"][0]["features"].as_array_mut().unwrap();
    let mut more = features[0].clone();
    more["name"] = json!("armcom_dead");
    features.push(more);
    fs::write(own.join(SET_FILE), json.to_string()).unwrap();
    let placed = ["armcom_dead".to_string(), names[0].clone()];
    let before = files(&project);
    compile(&project, &placed).unwrap();
    assert_eq!(files(&project), before);
}

#[test]
fn lua_in_a_set_is_never_read() {
    let all = by_hand(json!({ "object": "oak.s3o" }), |files| {
        let lua = b"error('it ran')".to_vec();
        files.insert("features/oak.lua".into(), lua);
    });
    let sets = temp_dir("tile-features-sets");
    tile_set::install(&zip_of(&all), &sets, false).unwrap();
    assert!(!sets.join("trees/features").exists());
    // One that is in the project's copy already is not written to the map.
    let project = project();
    for (path, bytes) in &all {
        put(&project.join(".tiles/trees"), path, bytes);
    }
    let names = place(&sets.join("trees"), "piece", &project);
    compile(&project, &names).unwrap();
    assert!(!project.join("features/oak.lua").exists());
    assert_eq!(read_back(&project).len(), 1);
}

#[cfg(unix)]
#[test]
fn a_link_in_a_set_is_refused_and_never_copied() {
    use std::os::unix::fs::symlink;
    let outside = map("return {}");
    for file in ["objects3d/oak.s3o", "unittextures/bark.png"] {
        let folder = temp_dir("tile-features-hand");
        let copy = project();
        for (path, bytes) in by_hand(json!({ "object": "oak.s3o" }), |_| {}) {
            for root in [&folder, &copy.join(".tiles/trees")] {
                put(root, &path, &bytes);
                if path == file {
                    fs::remove_file(root.join(&path)).unwrap();
                    symlink(outside.join(file), root.join(&path)).unwrap();
                }
            }
        }
        let error = tile_set::install(&folder, &temp_dir("tile-features-sets"), false);
        assert!(error.unwrap_err().contains("leads outside"));
        nothing_of_it(&copy);
    }

    // Nor is one followed where a copy goes.
    let (set, tile) = cut(&forest(OAK), &["oak"]);
    let (project, away) = (project(), temp_dir("tile-features-away"));
    fs::create_dir_all(project.join(".tiles/trees")).unwrap();
    symlink(&away, project.join(".tiles/trees/objects3d")).unwrap();
    let error = tile_set::copy_to_project(&set, &tile, &project).unwrap_err();
    assert!(error.contains("is not a folder"), "{error}");
    assert!(held(&away).is_empty());
}

/// Two that differ and have one hash can be made on purpose.
#[test]
fn a_file_with_the_name_of_another_is_refused_and_a_damaged_one_replaced() {
    let (set, tile) = cut(&forest(OAK), &["oak"]);
    let project = project();
    place(&set, &tile, &project);
    let own = project.join(".tiles/trees");
    let mut json = read_json(&own);
    let defs = json["featureDefs"].as_object_mut().unwrap();
    defs.values_mut().next().unwrap()["metal"] = json!(9);
    fs::write(own.join(SET_FILE), json.to_string()).unwrap();
    let error = tile_set::copy_to_project(&set, &tile, &project).unwrap_err();
    assert!(error.contains("has another oak_"), "{error}");
}

#[test]
fn an_older_version_of_a_set_reads_as_before() {
    let set = TileSet::new("a", "A");
    assert!(!json!(set).as_object().unwrap().contains_key("featureDefs"));
}
