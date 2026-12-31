use std::collections::BTreeSet;

use coilbox_springlua::SpringLua;
use serde_json::{json, Value};

use super::*;
use crate::room_ground::Style;
use crate::test_dir::temp_dir;

fn part(kind: &str) -> Value {
    json!({ "name": format!("cbi_door_96_{kind}"), "x": 45.2548, "z": 8 })
}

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
                "state": "shut", "top": 57, "clear": 96, "name": "Main \"gate\"",
                "leaf": [[1, 2.004], [3, 2], [3, 4], [1, 4]],
                "parts": {
                    "leaf": part("leaf"), "bar": part("bar"), "open": part("lamp_open"),
                    "shut": part("lamp_shut"), "broken": part("lamp_broken"),
                },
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
    assert_eq!(
        write(&root, Some(&rooms()), &[]).unwrap(),
        Vec::<String>::new()
    );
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
    assert_eq!(door["name"], "Main \"gate\"");
    let numbers = |list: &Value| -> Vec<f64> {
        let list = list.as_array().unwrap().iter();
        list.filter_map(Value::as_f64).collect()
    };
    let leaf: Vec<_> = door["leaf"]
        .as_array()
        .unwrap()
        .iter()
        .map(numbers)
        .collect();
    assert_eq!(leaf, [[1.0, 2.0], [3.0, 2.0], [3.0, 4.0], [1.0, 4.0]]);
    let kinds = [
        ("leaf", "leaf"),
        ("bar", "bar"),
        ("open", "lamp_open"),
        ("shut", "lamp_shut"),
        ("broken", "lamp_broken"),
    ];
    assert_eq!(door["parts"].as_object().unwrap().len(), kinds.len());
    for (kind, name) in kinds {
        let part = &door["parts"][kind];
        assert_eq!(part[0], format!("cbi_door_96_{name}"));
        assert_eq!(numbers(part), [45.25, 8.0]);
    }
}

#[test]
fn the_gadgets_go_with_the_last_room() {
    let root = temp_dir("mapconv-room-walls-go");
    write(&root, Some(&rooms()), &[]).unwrap();
    for (path, text) in GADGETS.into_iter().chain([DOORS]) {
        assert!(placer::is_ours(text), "{path}");
        assert_eq!(read(&root, path), text);
    }
    assert!(!placer::needs_handlers(&root));
    assert!(placer::runs_without_list(&root).unwrap());

    write(&root, None, &[]).unwrap();
    assert_eq!(std::fs::read_dir(&root).unwrap().count(), 0);

    // Nothing of the author's folders goes with them.
    let own = root.join("LuaRules/Gadgets/mine.lua");
    write(&root, Some(&rooms()), &[]).unwrap();
    std::fs::write(&own, "-- mine\n").unwrap();
    write(&root, None, &[]).unwrap();
    assert!(own.exists());

    // Another gadget still needs what starts it.
    write(&root, Some(&rooms()), &[]).unwrap();
    std::fs::write(root.join("LuaGaia/Gadgets/mine.lua"), "-- mine\n").unwrap();
    write(&root, None, &[]).unwrap();
    assert!(root.join("LuaGaia/main.lua").exists());
    assert!(!root.join("mapconfig").exists());
}

#[test]
fn the_gadget_for_doors_goes_with_the_last_door_that_moves() {
    let root = temp_dir("mapconv-room-walls-doors");
    let mut rooms = rooms();
    write(&root, Some(&rooms), &[]).unwrap();
    assert!(root.join(DOORS.0).exists());
    // One with no frame stays in the file, and nothing of it moves.
    let doors = &mut rooms.walls.as_mut().unwrap().doors;
    (doors[0].leaf, doors[0].parts) = (None, None);
    write(&root, Some(&rooms), &[]).unwrap();
    assert!(!root.join(DOORS.0).exists());
    assert!(root.join(GADGETS[0].0).exists());
    assert!(read(&root, ROOMS).contains("clear = 96, name = \"Main \\\"gate\\\"\" },\n"));

    std::fs::write(root.join(DOORS.0), "-- mine\n").unwrap();
    assert_eq!(
        write(&root, Some(&rooms), &[]).unwrap(),
        Vec::<String>::new()
    );
    assert_eq!(read(&root, DOORS.0), "-- mine\n");
}

#[test]
fn the_gadget_for_effects_goes_with_the_last_piece_that_has_one() {
    let root = temp_dir("mapconv-room-walls-effects");
    let mut rooms = rooms();
    let names = |names: &[&str]| -> Vec<String> { names.iter().map(ToString::to_string).collect() };
    for piece in WITH_EFFECTS {
        for name in [piece.to_string(), format!("CBI{}{SLANTED}", &piece[3..])] {
            let features = names(&["cbi_door_96_leaf", &name]);
            write(&root, Some(&rooms), &features).unwrap();
            assert_eq!(read(&root, EFFECTS.0), EFFECTS.1, "{name}");
            write(&root, Some(&rooms), &names(&["cbi_door_96_leaf"])).unwrap();
            assert!(!root.join(EFFECTS.0).exists());
        }
    }
    assert!(placer::is_ours(EFFECTS.1));

    let colours = [
        (Style::Flagship, "{ 0.345, 0.949, 0.886 }"),
        (Style::Military, "{ 0.525, 0.839, 1.000 }"),
        (Style::Research, "{ 0.278, 0.953, 1.000 }"),
        (Style::Dim, "{ 0.208, 0.784, 0.706 }"),
    ];
    for (style, colour) in colours {
        rooms.style = style;
        write(&root, Some(&rooms), &names(&["cbi_core"])).unwrap();
        let line = format!("\n\tenergy = {colour},\n");
        assert!(read(&root, ROOMS).contains(&line), "{colour}");
    }
    write(&root, None, &[]).unwrap();
    assert_eq!(std::fs::read_dir(&root).unwrap().count(), 0);
}

#[test]
fn the_pieces_with_an_effect_are_those_of_the_gadget() {
    const SHARED: &str = include_str!("../../../../shared/room-effects.json");
    let shared: Value = serde_json::from_str(SHARED).unwrap();
    let theirs = shared.as_array().unwrap().iter().map(|row| {
        let name = row["feature"].as_str().unwrap();
        name.strip_suffix(SLANTED).unwrap_or(name)
    });
    assert_eq!(
        theirs.collect::<BTreeSet<_>>(),
        WITH_EFFECTS.into_iter().collect()
    );
}

#[test]
fn an_authors_files_stay_and_are_named() {
    let root = temp_dir("mapconv-room-walls-own");
    let own = [GADGETS[1].0, DOORS.0, ROOMS];
    for path in own {
        let path = root.join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, "-- mine\n").unwrap();
    }
    let said = write(&root, Some(&rooms()), &[]).unwrap();
    assert_eq!(said, own.map(placer::left_alone));
    write(&root, None, &[]).unwrap();
    for path in own {
        assert_eq!(read(&root, path), "-- mine\n");
    }
    assert!(!root.join(GADGETS[0].0).exists());
}

#[test]
fn rooms_that_do_not_fit_their_grid_are_refused() {
    let mut rooms = rooms();
    assert!(rooms.check((128, 64)).is_ok());
    let walls = rooms.walls.as_mut().unwrap();
    walls.doors[0].parts.as_mut().unwrap().bar.x = f64::NAN;
    assert!(rooms.check((128, 64)).is_err());
    let walls = rooms.walls.as_mut().unwrap();
    walls.doors.clear();
    walls.roofed.pop();
    assert!(rooms.check((128, 64)).is_err());
}
