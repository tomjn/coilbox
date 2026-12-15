//! The metal spots a map project already places in
//! `mapconfig/map_metal_layout.lua`, which the Compile page's Metal tool offers
//! to take as its own.
//!
//! The file is Lua to run, not data to read, because maps write positions as
//! sums such as `x = 11264-1610`. It is run through the sandboxed Spring Lua VM
//! the way a gadget includes it. A spot is a `spots` entry with a numeric `x`,
//! `z` and `metal`, the rule `layout_metal_spots` in the unitsync worker's
//! `mapcatalog.rs` applies to the same file.

use std::path::Path;

use coilbox_springlua::SpringLua;
use serde::Serialize;
use serde_json::Value;

/// Where the layout lives under a map's root.
const LAYOUT_FILE: &str = "mapconfig/map_metal_layout.lua";

/// A spot's position in elmos and the metal it gives.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct LayoutSpot {
    pub x: f64,
    pub z: f64,
    pub metal: f64,
}

/// A spot in a table keyed by position. Lua gives a table with no gaps as a
/// list, and one with gaps as an object keyed by index.
pub(crate) fn entries(spots: &Value) -> Vec<&Value> {
    match spots {
        Value::Array(list) => list.iter().collect(),
        Value::Object(map) => {
            let mut keyed: Vec<(i64, &Value)> = map
                .iter()
                .filter_map(|(key, value)| Some((key.parse().ok()?, value)))
                .collect();
            keyed.sort_by_key(|(key, _)| *key);
            keyed.into_iter().map(|(_, value)| value).collect()
        }
        _ => Vec::new(),
    }
}

fn spot(entry: &Value) -> Option<LayoutSpot> {
    let field = |name: &str| entry.get(name)?.as_f64().filter(|n| n.is_finite());
    Some(LayoutSpot {
        x: field("x")?,
        z: field("z")?,
        metal: field("metal")?,
    })
}

/// The spots `folder`'s `mapconfig/map_metal_layout.lua` places, in file order.
/// Empty when the folder has no such file or its `spots` is not a table. An
/// entry without a numeric `x`, `z` and `metal` is left out. A file that does
/// not run is an error.
pub fn read(folder: &Path) -> Result<Vec<LayoutSpot>, String> {
    if !folder.join(LAYOUT_FILE).is_file() {
        return Ok(Vec::new());
    }
    let lua = SpringLua::new(folder).map_err(|e| format!("could not start the Lua VM: {e}"))?;
    let layout = lua
        .include_value(LAYOUT_FILE)
        .map_err(|e| format!("could not run {LAYOUT_FILE}: {e}"))?;
    Ok(layout
        .get("spots")
        .map(|spots| entries(spots).into_iter().filter_map(spot).collect())
        .unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project(tag: &str, layout: Option<&str>) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "coilbox-mapconv-metal-layout-{}-{tag}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("mapconfig")).unwrap();
        if let Some(text) = layout {
            std::fs::write(dir.join(LAYOUT_FILE), text).unwrap();
        }
        dir
    }

    #[test]
    fn a_position_written_as_a_sum_is_worked_out() {
        let dir = project(
            "sum",
            Some("return { spots = { { x = 11264-1610, z = 512, metal = 2.5 } } }"),
        );
        assert_eq!(
            read(&dir).unwrap(),
            vec![LayoutSpot {
                x: 9654.0,
                z: 512.0,
                metal: 2.5
            }]
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_entry_with_no_metal_is_skipped() {
        let dir = project(
            "no-metal",
            Some(
                "return { spots = {\n\
                 { x = 100, z = 200, metal = 2 },\n\
                 { x = 300, z = 400 },\n\
                 { x = 500, z = 600, metal = 1.5 },\n\
                 } }",
            ),
        );
        let spots = read(&dir).unwrap();
        assert_eq!(
            spots.iter().map(|s| (s.x, s.z)).collect::<Vec<_>>(),
            vec![(100.0, 200.0), (500.0, 600.0)]
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_folder_with_no_layout_has_no_spots() {
        let dir = project("none", None);
        assert!(read(&dir).unwrap().is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_layout_with_no_spots_table_has_no_spots() {
        let dir = project("no-table", Some("return { other = 1 }"));
        assert!(read(&dir).unwrap().is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_layout_that_does_not_run_is_an_error() {
        let dir = project("broken", Some("return {"));
        let err = read(&dir).unwrap_err();
        assert!(err.contains("map_metal_layout.lua"), "{err}");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
