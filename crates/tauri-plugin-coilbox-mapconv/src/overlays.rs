//! A map's point overlays in `mapconfig/overlays/<key>.lua`, for a gadget in the
//! game to read.
//!
//! A written file starts with `placer::MARKER`. One without it is the author's: it
//! is never removed, and is only replaced when its key is asked for. A marked file
//! can also belong to a map that was decompiled into the folder, so the folder is
//! never cleared. Only the files of keys the project names are touched.
//!
//! A project can come from a stranger and a key becomes a path, so every key is
//! checked here, whatever the page has checked. A bad one is passed over and does
//! not fail the write, or the project could not be compiled.

use std::collections::HashSet;
use std::io::ErrorKind;
use std::path::Path;

use coilbox_springlua::SpringLua;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::features::heading;
use crate::metal_layout::entries;
use crate::placer::{
    is_ours, on_disk, quoted, read_text, remove_ours, write_ours, Placement, MARKER,
};
use crate::project_files;

/// Where the files live under a map's root.
const FOLDER: &str = "mapconfig/overlays";

/// File names that Windows does not allow, beside `com1` to `com9` and `lpt1` to
/// `lpt9`.
const RESERVED: [&str; 4] = ["con", "prn", "aux", "nul"];

/// An overlay as the page sends it, with its points' kinds turned into features.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Overlay {
    pub key: String,
    pub name: Option<String>,
    pub description: Option<String>,
    pub value_name: Option<String>,
    pub points: Vec<Point>,
}

/// A place in elmos. `rot` is the document's degrees.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct Point {
    pub x: f64,
    pub z: f64,
    pub rot: f64,
    pub value: Option<f64>,
    pub feature: Option<String>,
}

/// Why an overlay was not written.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Why {
    /// The key cannot be a file name, see [`good_key`].
    BadKey,
    /// An earlier overlay has the key.
    Repeated,
    /// The file there is the author's.
    Author,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Skipped {
    /// The overlay's place in the list, as two can have one key.
    pub index: usize,
    pub key: String,
    pub why: Why,
}

/// What a write did. Files are paths under the map's root.
#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Written {
    pub written: Vec<String>,
    pub removed: Vec<String>,
    pub skipped: Vec<Skipped>,
}

/// The rule of `keyProblem` in `overlayEdits.ts`.
fn good_key(key: &str) -> bool {
    let plain = |c: char| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_';
    let port = key
        .strip_prefix("com")
        .or_else(|| key.strip_prefix("lpt"))
        .is_some_and(|n| matches!(n.as_bytes(), [b'1'..=b'9']));
    key.starts_with(|c: char| c.is_ascii_lowercase())
        && key.chars().all(plain)
        && !port
        && !RESERVED.contains(&key)
}

fn file_of(key: &str) -> String {
    format!("{FOLDER}/{key}.lua")
}

/// The points with a place to write.
fn points_of(overlay: &Overlay) -> Vec<&Point> {
    let placed = |p: &&Point| p.x.is_finite() && p.z.is_finite();
    overlay.points.iter().filter(placed).collect()
}

fn text(value: &Option<String>) -> Option<String> {
    value.as_deref().filter(|t| !t.is_empty()).map(quoted)
}

fn row(point: &Point) -> String {
    // Adding 0 turns -0 into 0.
    let mut row = format!(
        "\t\t{{ x = {}, z = {}",
        point.x.round() + 0.0,
        point.z.round() + 0.0
    );
    if let Some(value) = point.value.filter(|v| v.is_finite()) {
        row.push_str(&format!(", value = {}", value + 0.0));
    }
    if let Some(feature) = text(&point.feature) {
        let heading = heading(point.rot);
        row.push_str(&format!(", feature = {feature}, heading = {heading}"));
    }
    row + " },\n"
}

/// The text of an overlay's file.
fn lua(overlay: &Overlay, points: &[&Point]) -> String {
    let fields: String = [
        ("key", Some(quoted(&overlay.key))),
        ("name", text(&overlay.name)),
        ("description", text(&overlay.description)),
        ("valueName", text(&overlay.value_name)),
    ]
    .into_iter()
    .filter_map(|(name, value)| Some(format!("\t{name} = {},\n", value?)))
    .collect();
    let rows: String = points.iter().map(|p| row(p)).collect();
    format!("{MARKER}\nreturn {{\n{fields}\tpoints = {{\n{rows}\t}},\n}}\n")
}

/// Write `overlays` under `root`. The files coilbox wrote for an overlay with no
/// points, and for a key in `removed` that no overlay has, are removed. An author's
/// file is only replaced when its key is in `take_over`.
pub fn write(
    root: &Path,
    overlays: &[Overlay],
    removed: &[String],
    take_over: &[String],
) -> Result<Written, String> {
    let mut out = Written::default();
    let mut files = Placement::default();
    let mut taken = HashSet::new();
    let mut wanted = Vec::new();
    let mut gone = Vec::new();
    for (index, overlay) in overlays.iter().enumerate() {
        let key = overlay.key.as_str();
        let why = if !good_key(key) {
            Some(Why::BadKey)
        } else if !taken.insert(key) {
            Some(Why::Repeated)
        } else {
            None
        };
        if let Some(why) = why {
            let key = key.to_string();
            out.skipped.push(Skipped { index, key, why });
            continue;
        }
        let points = points_of(overlay);
        if points.is_empty() {
            gone.push(key);
        } else {
            wanted.push((index, key, lua(overlay, &points)));
        }
    }
    gone.extend(
        removed
            .iter()
            .map(String::as_str)
            .filter(|key| good_key(key) && !taken.contains(key)),
    );
    clear(root, &gone, &mut files)?;
    if !wanted.is_empty() {
        coilbox_portable::refuse_read_only(root)?;
    }
    for (index, key, text) in wanted {
        let rel = file_of(key);
        if take_over.iter().any(|one| one == key) {
            project_files::write(root, &on_disk(root, &rel), text)?;
            files.written.push(rel);
            continue;
        }
        let before = files.written.len();
        write_ours(root, &rel, &text, &mut files)?;
        if files.written.len() == before {
            out.skipped.push(Skipped {
                index,
                key: key.to_string(),
                why: Why::Author,
            });
        }
    }
    out.skipped.sort_by_key(|one| one.index);
    out.written = files.written;
    out.removed = files.removed;
    Ok(out)
}

/// Remove the files of `keys` that coilbox wrote, and the folders that leaves empty.
fn clear(root: &Path, keys: &[&str], out: &mut Placement) -> Result<(), String> {
    for key in keys {
        let rel = file_of(key);
        if read_text(&on_disk(root, &rel))?.is_some_and(|text| is_ours(&text)) {
            coilbox_portable::refuse_read_only(root)?;
            remove_ours(root, &rel, out)?;
        }
    }
    if !out.removed.is_empty() {
        for rel in [FOLDER, "mapconfig"] {
            project_files::remove_empty_folder(root, &on_disk(root, rel));
        }
    }
    Ok(())
}

/// A file in the folder.
#[derive(Debug, PartialEq, Serialize)]
pub struct Found {
    /// The file's name without `.lua`.
    pub key: String,
    /// Whether coilbox wrote it.
    pub own: bool,
    /// What it returns, or `None` when it did not run.
    pub overlay: Option<Contents>,
    pub error: Option<String>,
}

/// What a file says. A field it does not give, or gives as something else, is left
/// out.
#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Contents {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value_name: Option<String>,
    pub points: Vec<FoundPoint>,
}

/// A point of a file. `heading` is the engine's 16 bit angle.
#[derive(Debug, Default, PartialEq, Serialize)]
pub struct FoundPoint {
    pub x: f64,
    pub z: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub feature: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub heading: Option<f64>,
}

/// The overlay files under `root`, by name. A map with no such folder has none, and a
/// file that does not run has its own error.
pub fn read(root: &Path) -> Result<Vec<Found>, String> {
    let folder = on_disk(root, FOLDER);
    let could_not = |e| format!("could not read {}: {e}", folder.display());
    let listed = match std::fs::read_dir(&folder) {
        Ok(listed) => listed,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(could_not(e)),
    };
    let mut found = Vec::new();
    for entry in listed {
        let path = entry.map_err(could_not)?.path();
        let is_lua = path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("lua"));
        if !is_lua || !path.is_file() {
            continue;
        }
        let stem = path.file_stem().and_then(|stem| stem.to_str());
        let name = path.file_name().and_then(|name| name.to_str());
        let Some((key, name)) = stem.zip(name) else {
            continue;
        };
        let (own, ran) = match read_text(&path) {
            Ok(text) => (
                text.is_some_and(|text| is_ours(&text)),
                contents(root, &format!("{FOLDER}/{name}")),
            ),
            Err(e) => (false, Err(e)),
        };
        let (overlay, error) = match ran {
            Ok(overlay) => (Some(overlay), None),
            Err(e) => (None, Some(e)),
        };
        found.push(Found {
            key: key.to_string(),
            own,
            overlay,
            error,
        });
    }
    found.sort_by(|a, b| a.key.cmp(&b.key));
    Ok(found)
}

/// Run the file at `rel` in a VM of its own, so that one which uses up the limits
/// does not stop the next.
fn contents(root: &Path, rel: &str) -> Result<Contents, String> {
    let lua = SpringLua::new(root).map_err(|e| format!("could not start the Lua VM: {e}"))?;
    let value = lua
        .include_value(rel)
        .map_err(|e| format!("could not run {rel}: {e}"))?;
    if !value.is_object() && !value.is_array() {
        return Err(format!("{rel} does not return a table"));
    }
    let text = |from: &Value, name: &str| Some(from.get(name)?.as_str()?.to_string());
    let number = |from: &Value, name: &str| from.get(name)?.as_f64().filter(|n| n.is_finite());
    let point = |entry: &Value| {
        Some(FoundPoint {
            x: number(entry, "x")?,
            z: number(entry, "z")?,
            value: number(entry, "value"),
            feature: text(entry, "feature"),
            heading: number(entry, "heading"),
        })
    };
    Ok(Contents {
        name: text(&value, "name"),
        description: text(&value, "description"),
        value_name: text(&value, "valueName"),
        points: value
            .get("points")
            .map(|points| entries(points).into_iter().filter_map(point).collect())
            .unwrap_or_default(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::temp_dir;
    use std::fs;

    fn at(x: f64, z: f64) -> Point {
        Point {
            x,
            z,
            ..Point::default()
        }
    }

    fn overlay(key: &str, points: Vec<Point>) -> Overlay {
        Overlay {
            key: key.into(),
            points,
            ..Overlay::default()
        }
    }

    fn put(root: &Path, key: &str, text: &str) {
        fs::create_dir_all(root.join(FOLDER)).unwrap();
        fs::write(root.join(file_of(key)), text).unwrap();
    }

    fn on(root: &Path, key: &str) -> Option<String> {
        fs::read_to_string(root.join(file_of(key))).ok()
    }

    fn keys(keys: &[&str]) -> Vec<String> {
        keys.iter().map(|key| key.to_string()).collect()
    }

    #[test]
    fn the_file_is_written_as_the_ticket_shows_it() {
        let root = temp_dir("overlays");
        let seep = |x, value, feature: &str, rot| Point {
            x,
            z: 2048.0,
            rot,
            value: Some(value),
            feature: Some(feature.into()),
        };
        let oil = Overlay {
            name: Some("Oil".into()),
            description: Some("Build derricks here".into()),
            value_name: Some("Barrels".into()),
            ..overlay(
                "oil",
                vec![
                    seep(1024.4, 150.0, "oilseep_medium", 90.0),
                    seep(3071.6, 400.0, "oilseep_large", 0.0),
                ],
            )
        };
        let out = write(&root, &[oil], &[], &[]).unwrap();
        assert_eq!(out.written, ["mapconfig/overlays/oil.lua"]);
        assert!(out.skipped.is_empty());
        let expected = [
            MARKER,
            "return {",
            "\tkey = \"oil\",",
            "\tname = \"Oil\",",
            "\tdescription = \"Build derricks here\",",
            "\tvalueName = \"Barrels\",",
            "\tpoints = {",
            "\t\t{ x = 1024, z = 2048, value = 150, feature = \"oilseep_medium\", heading = 16384 },",
            "\t\t{ x = 3072, z = 2048, value = 400, feature = \"oilseep_large\", heading = 0 },",
            "\t},",
            "}",
            "",
        ];
        assert_eq!(on(&root, "oil").unwrap(), expected.join("\n"));
    }

    #[test]
    fn what_there_is_none_of_is_left_out() {
        let point = Point {
            rot: 90.0,
            feature: Some(String::new()),
            ..at(-0.2, 5.0)
        };
        let named = Overlay {
            name: Some(String::new()),
            ..overlay("oil", vec![point])
        };
        assert_eq!(
            lua(&named, &points_of(&named)),
            format!("{MARKER}\nreturn {{\n\tkey = \"oil\",\n\tpoints = {{\n\t\t{{ x = 0, z = 5 }},\n\t}},\n}}\n")
        );
    }

    #[test]
    fn texts_cannot_end_their_string_or_add_lua() {
        let root = temp_dir("overlays");
        let nasty = [
            "a \"quote\" and a \\",
            "one\ntwo\r\nthree\rfour",
            "null \0 9 and \u{7f}",
            "]] --[[ ]==]",
            "\\\" }, error(\"ran\") --",
            "\", error(\"ran\"), \"",
            "Öl \u{2028} 石油",
        ];
        for bad in nasty {
            let some = || Some(bad.to_string());
            let point = Point {
                feature: some(),
                ..at(1.0, 2.0)
            };
            let one = Overlay {
                name: some(),
                description: some(),
                value_name: some(),
                ..overlay("oil", vec![point])
            };
            write(&root, &[one], &[], &[]).unwrap();
            let found = read(&root).unwrap().remove(0);
            assert_eq!(found.error, None, "{bad:?}");
            assert!(found.own);
            assert_eq!(
                found.overlay,
                Some(Contents {
                    name: some(),
                    description: some(),
                    value_name: some(),
                    points: vec![FoundPoint {
                        x: 1.0,
                        z: 2.0,
                        value: None,
                        feature: some(),
                        heading: Some(0.0),
                    }],
                })
            );
        }
    }

    #[test]
    fn a_number_that_is_not_finite_does_not_reach_the_file() {
        let root = temp_dir("overlays");
        let infinite = Point {
            rot: f64::NAN,
            value: Some(f64::INFINITY),
            feature: Some("seep".into()),
            ..at(1.0, 2.0)
        };
        let points = vec![at(f64::NAN, 1.0), at(1.0, f64::NEG_INFINITY), infinite];
        write(&root, &[overlay("oil", points)], &[], &[]).unwrap();
        let text = on(&root, "oil").unwrap();
        assert!(
            text.contains(
                "points = {\n\t\t{ x = 1, z = 2, feature = \"seep\", heading = 0 },\n\t}"
            ),
            "{text}"
        );
        // With none left there is nothing to write.
        let none = overlay("oil", vec![at(f64::NAN, 1.0)]);
        let out = write(&root, &[none], &[], &[]).unwrap();
        assert_eq!(out.removed, ["mapconfig/overlays/oil.lua"]);
    }

    #[test]
    fn no_points_a_renamed_key_and_a_deleted_overlay_leave_no_file() {
        let root = temp_dir("overlays");
        let point = || vec![at(1.0, 2.0)];
        let first = ["empty", "old", "deleted"].map(|key| overlay(key, point()));
        write(&root, &first, &[], &[]).unwrap();
        let next = [overlay("empty", vec![]), overlay("new", point())];
        let out = write(&root, &next, &keys(&["old", "deleted"]), &[]).unwrap();
        assert_eq!(out.removed, ["empty", "old", "deleted"].map(file_of));
        assert_eq!(out.written, [file_of("new")]);
        assert_eq!(fs::read_dir(root.join(FOLDER)).unwrap().count(), 1);

        write(&root, &[], &keys(&["new"]), &[]).unwrap();
        assert!(!root.join("mapconfig").exists());
    }

    #[test]
    fn the_file_of_a_removed_key_that_an_overlay_has_stays() {
        let root = temp_dir("overlays");
        let oil = [overlay("oil", vec![at(1.0, 2.0)])];
        let out = write(&root, &oil, &keys(&["oil"]), &[]).unwrap();
        assert!(out.removed.is_empty());
        assert!(on(&root, "oil").is_some());
    }

    #[test]
    fn an_author_s_file_is_left_alone_and_replaced_only_when_asked() {
        let root = temp_dir("overlays");
        let own = "return { points = { { x = 9, z = 9 } } }";
        put(&root, "oil", own);
        put(&root, "gas", own);
        let both = ["oil", "gas"].map(|key| overlay(key, vec![at(1.0, 2.0)]));
        let out = write(&root, &both, &[], &keys(&["gas"])).unwrap();
        assert_eq!(out.written, [file_of("gas")]);
        assert_eq!(
            out.skipped,
            [Skipped {
                index: 0,
                key: "oil".into(),
                why: Why::Author
            }]
        );
        assert_eq!(on(&root, "oil").unwrap(), own);
        assert!(on(&root, "gas").unwrap().starts_with(MARKER));

        // It is never removed, also when it could be written over.
        let empty = [overlay("oil", vec![])];
        write(&root, &empty, &[], &keys(&["oil"])).unwrap();
        write(&root, &[], &keys(&["oil"]), &keys(&["oil"])).unwrap();
        assert_eq!(on(&root, "oil").unwrap(), own);
    }

    #[test]
    fn coilbox_s_file_for_a_key_the_project_never_had_is_left_alone() {
        let root = temp_dir("overlays");
        let text = format!("{MARKER}\nreturn {{}}\n");
        put(&root, "gas", &text);
        let oil = [overlay("oil", vec![at(1.0, 2.0)])];
        write(&root, &oil, &keys(&["old"]), &[]).unwrap();
        write(&root, &[], &keys(&["oil"]), &[]).unwrap();
        assert_eq!(on(&root, "gas").unwrap(), text);
        assert_eq!(on(&root, "oil"), None);
    }

    const BAD: [&str; 20] = [
        "",
        "Oil",
        "1oil",
        "_oil",
        "oil field",
        "oil.lua",
        "../../mapinfo",
        "..\\mapinfo",
        "/etc/oil",
        "c:oil",
        "oil\0",
        "oil\n",
        "öl",
        "con",
        "prn",
        "aux",
        "nul",
        "com1",
        "com9",
        "lpt5",
    ];

    #[test]
    fn a_key_has_the_page_s_rule() {
        for bad in BAD {
            assert!(!good_key(bad), "{bad:?}");
        }
        for good in ["oil", "o", "oil_2", "com", "com0", "com10", "lpt", "cont"] {
            assert!(good_key(good), "{good}");
        }
    }

    #[test]
    fn overlays_with_bad_and_repeated_keys_are_passed_over_and_named() {
        let root = temp_dir("overlays");
        let map = root.join("map");
        fs::create_dir_all(map.join(FOLDER)).unwrap();
        // Where "../../mapinfo" and "../../../outside" lead from the folder.
        let mark = format!("{MARKER}\n");
        let targets = [map.join("mapinfo.lua"), root.join("outside.lua")];
        for file in &targets {
            fs::write(file, &mark).unwrap();
        }
        let mut overlays: Vec<_> = BAD
            .iter()
            .map(|key| overlay(key, vec![at(1.0, 2.0)]))
            .collect();
        overlays.push(overlay("oil", vec![at(3.0, 4.0)]));
        overlays.push(overlay("oil", vec![at(5.0, 6.0)]));
        let mut removed = keys(&BAD);
        removed.push("../../../outside".into());
        let out = write(&map, &overlays, &removed, &keys(&BAD)).unwrap();
        assert_eq!(out.written, [file_of("oil")]);
        assert!(out.removed.is_empty());
        let skipped: Vec<_> = out
            .skipped
            .iter()
            .map(|s| (s.index, s.key.as_str(), s.why))
            .collect();
        let mut expected: Vec<_> = BAD
            .iter()
            .enumerate()
            .map(|(index, key)| (index, *key, Why::BadKey))
            .collect();
        expected.push((BAD.len() + 1, "oil", Why::Repeated));
        assert_eq!(skipped, expected);
        assert!(on(&map, "oil").unwrap().contains("x = 3"));
        assert_eq!(fs::read_dir(map.join(FOLDER)).unwrap().count(), 1);
        for file in targets {
            assert_eq!(fs::read_to_string(file).unwrap(), mark);
        }
    }

    #[test]
    fn a_map_with_only_overlays_gets_nothing_that_places_features() {
        let root = temp_dir("overlays");
        let seep = Point {
            feature: Some("seep".into()),
            ..at(1.0, 2.0)
        };
        write(&root, &[overlay("oil", vec![seep])], &[], &[]).unwrap();
        assert!(!root.join("LuaGaia").exists());
        assert!(!root.join(crate::placer::SET).exists());
    }

    #[test]
    fn one_file_that_does_not_run_does_not_fail_the_others() {
        let root = temp_dir("overlays");
        assert!(read(&root).unwrap().is_empty());
        put(&root, "broken", "return {");
        put(&root, "endless", "while true do end");
        put(&root, "number", "return 5");
        put(
            &root,
            "oil",
            "return { name = 7, points = { { x = 2 * 8, z = 1 }, { x = '3', z = 1 }, { z = 1 }, { x = 1 / 0, z = 1 } } }",
        );
        fs::write(root.join(FOLDER).join("notes.txt"), "mine").unwrap();
        let found = read(&root).unwrap();
        let named: Vec<_> = found.iter().map(|f| f.key.as_str()).collect();
        assert_eq!(named, ["broken", "endless", "number", "oil"]);
        for bad in &found[..3] {
            assert_eq!(bad.overlay, None);
            assert!(bad.error.as_ref().unwrap().contains(&file_of(&bad.key)));
        }
        assert_eq!(found[3].error, None);
        assert!(!found[3].own);
        assert_eq!(
            serde_json::to_value(&found[3].overlay).unwrap(),
            serde_json::json!({ "points": [{ "x": 16.0, "z": 1.0 }] })
        );
    }

    #[cfg(unix)]
    #[test]
    fn links_are_replaced_and_nothing_is_done_in_a_linked_folder() {
        use crate::project_files::links::Outside;
        let root = temp_dir("overlays");
        let outside = Outside::holding(&format!("{MARKER}\nreturn {{}}\n"));
        let oil = [overlay("oil", vec![at(1.0, 2.0)])];
        let file = file_of("oil");
        for take_over in [vec![], keys(&["oil"])] {
            outside.link(&root, &[&file]);
            write(&root, &oil, &[], &take_over).unwrap();
            outside.is_replaced(&root, &[&file]);
        }
        fs::remove_dir_all(root.join(FOLDER)).unwrap();
        outside.link_folder(&root, FOLDER);
        assert!(write(&root, &oil, &[], &[]).is_err());
        assert!(write(&root, &oil, &[], &keys(&["oil"])).is_err());
        outside.is_untouched();
    }
}
