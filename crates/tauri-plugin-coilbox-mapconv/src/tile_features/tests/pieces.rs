//! The pieces of indoor maps, which ship with coilbox.

use super::*;
use crate::indoor_pieces::{KEEPER, KEEPER_LUA};

const WALL: &str = "features/cbi_wall_plain_a.lua";
const COLOUR: &str = "unittextures/cbi_color.dds";

fn names(names: &[&str]) -> Vec<String> {
    names.iter().map(|name| name.to_string()).collect()
}

#[test]
fn a_map_with_a_wall_bay_gets_all_it_needs_and_loses_it_with_the_bay() {
    let project = project();
    let bare = files(&project);
    compile(&project, &names(&["Cbi_Wall_Plain_A", "cbi_block_1x3"])).unwrap();
    let new: Vec<String> = files(&project).difference(&bare).cloned().collect();
    assert_eq!(
        new,
        [
            KEEPER,
            "LuaGaia/draw.lua",
            "LuaGaia/main.lua",
            RECORD_FILE,
            "features/cbi_block_1x3.lua",
            WALL,
            "objects3d/cbi_wall_plain_a.s3o",
            COLOUR,
            "unittextures/cbi_normal.dds",
            "unittextures/cbi_other.dds",
        ]
    );
    let keeper = fs::read_to_string(project.join(KEEPER)).unwrap();
    assert_eq!(keeper, KEEPER_LUA);
    let wall = &read_back(&project)["cbi_wall_plain_a"];
    assert_eq!(wall["customparams"]["cuspbr"], json!("1"));
    assert_eq!(wall["upright"], json!(true));
    // A tile that is cut from the map takes the piece by its name.
    assert!(defined(&project).is_empty());

    // Another piece takes the place of the first, and then none is left.
    compile(&project, &names(&["cbi_console"])).unwrap();
    assert!(!project.join(WALL).exists());
    assert!(project.join(COLOUR).exists());
    compile(&project, &names(&["rock"])).unwrap();
    assert_eq!(files(&project), bare);
}

#[test]
fn another_style_writes_other_pictures_and_nothing_else() {
    let project = project();
    let wall = names(&["cbi_wall_plain_a"]);
    compile(&project, &wall).unwrap();
    let read = || -> BTreeMap<String, Vec<u8>> {
        let all = files(&project).into_iter();
        all.map(|path| (path.clone(), fs::read(project.join(path)).unwrap()))
            .collect()
    };
    let before = read();
    compile_in(&project, &wall, Style::Dim).unwrap();
    let after = read();
    assert!(before.keys().eq(after.keys()));
    let changed: Vec<&String> = before
        .iter()
        .filter(|(path, bytes)| after[*path] != **bytes)
        .map(|(path, _)| path)
        .collect();
    // The second picture of the small sheet is the same in every style.
    assert_eq!(changed, [RECORD_FILE, COLOUR]);
}

#[test]
fn a_piece_of_the_author_s_stays() {
    let project = project();
    let own = "return { cbi_wall_plain_a = { description = 'mine', object = 'mine.s3o' } }";
    put(&project, "features/walls.lua", own);
    put(&project, COLOUR, "mine");
    let before = files(&project);
    compile(&project, &names(&["cbi_wall_plain_a"])).unwrap();
    assert_eq!(files(&project), before);
    assert!(defined(&project).contains_key("cbi_wall_plain_a"));

    // Beside one of coilbox's own, the author's picture stays too.
    compile(&project, &names(&["cbi_wall_plain_a", "cbi_console"])).unwrap();
    assert!(!project.join(WALL).exists());
    assert_eq!(fs::read(project.join(COLOUR)).unwrap(), b"mine");
    compile(&project, &[]).unwrap();
    assert_eq!(files(&project), before);
}

#[test]
fn a_definition_that_the_author_changed_stays_with_its_files() {
    let project = project();
    compile(&project, &names(&["cbi_wall_plain_a", "cbi_console"])).unwrap();
    let changed = fs::read_to_string(project.join(WALL)).unwrap() + "-- mine\n";
    fs::write(project.join(WALL), &changed).unwrap();
    compile(&project, &[]).unwrap();
    assert_eq!(fs::read_to_string(project.join(WALL)).unwrap(), changed);
    for path in ["objects3d/cbi_wall_plain_a.s3o", COLOUR, KEEPER] {
        assert!(project.join(path).exists(), "{path}");
    }
    assert!(!project.join("features/cbi_console.lua").exists());
}

#[test]
fn pieces_and_the_features_of_tiles_do_not_disturb_each_other() {
    let folder = forest(OAK);
    let (set, tile) = cut(&folder, &["oak"]);
    let project = project();
    let mut placed = place(&set, &tile, &project);
    let oak = format!("features/{}.lua", placed[0]);
    placed.push("cbi_console".into());
    compile(&project, &placed).unwrap();
    assert!(project.join(&oak).exists());
    assert!(project.join("features/cbi_console.lua").exists());
    placed.pop();
    compile(&project, &placed).unwrap();
    assert!(project.join(&oak).exists());
    assert!(!project.join("features/cbi_console.lua").exists());
    assert!(!project.join("LuaGaia").exists());
}
