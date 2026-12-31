use coilbox_springlua::SpringLua;
use serde_json::{json, Value};

use super::*;
use crate::test_dir::temp_dir;

/// Two squares: a room with a deck in its west quarter, and solid beside a drop.
fn rooms() -> Rooms {
    serde_json::from_value(json!({
        "folder": "", "across": 2, "down": 1,
        "state": [1, 1, 1, 1, 2, 3, 0, 2],
        "floors": [0, 0, 0, 0, 0, 0, 0, 0],
        "height": 64, "drop": 20, "style": "military",
        "walls": {
            "roofed": [1, 1, 1, 0, 0, 0, 0, 0],
            "ceiling": 57,
            "doors": [{
                "id": "a \"door\"", "x1": 45.2548, "z1": 0, "x2": 90.5, "z2": 45,
                "state": "shut", "top": 57, "clear": 96,
            }],
        },
    }))
    .unwrap()
}

fn read(root: &Path, rel: &str) -> String {
    std::fs::read_to_string(root.join(rel)).unwrap()
}

#[test]
fn the_file_says_what_each_quarter_is_and_where_the_doors_are() {
    let root = temp_dir("mapconv-room-walls-file");
    assert_eq!(write(&root, Some(&rooms())).unwrap(), Vec::<String>::new());
    let text = read(&root, ROOMS);
    let lua = SpringLua::new(&root).unwrap();
    let value: Value = lua
        .eval_expr_value(&format!("(function()\n{text}\nend)()"), ROOMS)
        .unwrap();
    assert_eq!(value["rows"], json!(["rrrfsd.s"]));
    let sizes = ["cell", "across", "down", "height", "ceiling"].map(|key| value[key].as_f64());
    assert_eq!(sizes, [64.0, 2.0, 1.0, 64.0, 57.0].map(Some));
    let door = &value["doors"][0];
    assert_eq!(door["id"], "a \"door\"");
    assert_eq!(door["state"], "shut");
    let places = ["x1", "z1", "x2", "z2", "top", "clear"].map(|key| door[key].as_f64());
    assert_eq!(places, [45.25, 0.0, 90.5, 45.0, 57.0, 96.0].map(Some));
}

#[test]
fn the_gadgets_go_with_the_last_room() {
    let root = temp_dir("mapconv-room-walls-go");
    write(&root, Some(&rooms())).unwrap();
    for (path, text) in GADGETS {
        assert!(placer::is_ours(text), "{path}");
        assert_eq!(read(&root, path), text);
    }
    assert!(!placer::needs_handlers(&root));
    assert!(placer::runs_without_list(&root).unwrap());

    write(&root, None).unwrap();
    assert_eq!(std::fs::read_dir(&root).unwrap().count(), 0);

    // Another gadget still needs what starts it.
    write(&root, Some(&rooms())).unwrap();
    std::fs::write(root.join("LuaGaia/Gadgets/mine.lua"), "-- mine\n").unwrap();
    write(&root, None).unwrap();
    assert!(root.join("LuaGaia/main.lua").exists());
    assert!(!root.join("mapconfig").exists());
}

#[test]
fn an_authors_files_stay_and_are_named() {
    let root = temp_dir("mapconv-room-walls-own");
    let own = [GADGETS[1].0, ROOMS];
    for path in own {
        let path = root.join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, "-- mine\n").unwrap();
    }
    let said = write(&root, Some(&rooms())).unwrap();
    assert_eq!(said, own.map(placer::left_alone));
    write(&root, None).unwrap();
    for path in own {
        assert_eq!(read(&root, path), "-- mine\n");
    }
    assert!(!root.join(GADGETS[0].0).exists());
}

#[test]
fn rooms_that_do_not_fit_their_grid_are_refused() {
    let mut rooms = rooms();
    assert!(rooms.check((128, 64)).is_ok());
    rooms.walls.as_mut().unwrap().roofed.pop();
    assert!(rooms.check((128, 64)).is_err());
}
