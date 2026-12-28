//! A map's metal spots in `mapconfig/map_metal_layout.lua`, the file Zero-K
//! reads them from: taking the map's own spots into the project, and writing the
//! spots placed on the 3D view.
//!
//! A written file starts with `placer::MARKER`. One without it is the author's
//! and is never overwritten or removed.
//!
//! The file is Lua to run, not data to read, because maps write positions as
//! sums such as `x = 11264-1610`. It is run through the sandboxed Spring Lua VM
//! the way a gadget includes it. A spot is a `spots` entry with a numeric `x`,
//! `z` and `metal`, the rule `layout_metal_spots` in the unitsync worker's
//! `mapcatalog.rs` applies to the same file.

use std::path::Path;

use coilbox_springlua::{resolve_case, SpringLua};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::archive::archive_root;
use crate::placer::{is_ours, on_disk, read_text, remove_ours, write_ours, Placement, MARKER};
use crate::project_files;

/// Where the layout lives under a map's root.
pub(crate) const LAYOUT_FILE: &str = "mapconfig/map_metal_layout.lua";

/// A spot's position in elmos and the metal it gives.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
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

/// The spots `mapconfig/map_metal_layout.lua` places, in file order, taken from
/// the root of the map `folder` is in (see [`archive_root`]). Empty when there is
/// no such file or its `spots` is not a table. An
/// entry without a numeric `x`, `z` and `metal` is left out. A file that does
/// not run is an error.
pub fn read(folder: &Path) -> Result<Vec<LayoutSpot>, String> {
    let folder = archive_root(folder);
    if !resolve_case(folder, Path::new(LAYOUT_FILE)).is_file() {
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

/// What writing the layout did, and the spots of an author's file in the way.
#[derive(Debug, Default, Serialize)]
pub struct Written {
    #[serde(flatten)]
    pub placement: Placement,
    pub spots: Vec<LayoutSpot>,
}

/// The text of the file. Positions are whole elmos, and `metal` is written with
/// as many digits as it takes to read back the same number.
fn lua(spots: &[LayoutSpot]) -> String {
    let rows: String = spots
        .iter()
        .map(|s| {
            format!(
                "\t\t{{ x = {}, z = {}, metal = {} }},\n",
                // Adding 0 turns -0 into 0.
                s.x.round() + 0.0,
                s.z.round() + 0.0,
                s.metal
            )
        })
        .collect();
    format!("{MARKER}\nreturn {{\n\tspots = {{\n{rows}\t}},\n}}\n")
}

/// Write `spots` under `root`. With no spots there is nothing to say, so the
/// file coilbox wrote is removed. When the file there is the author's, nothing
/// is written, [`Placement::kept`] says so and [`Written::spots`] holds its
/// spots, if it runs.
pub fn write(root: &Path, spots: &[LayoutSpot]) -> Result<Written, String> {
    let mut out = Written::default();
    if spots.is_empty() {
        out.placement = clear(root)?;
        return Ok(out);
    }
    coilbox_portable::refuse_read_only(root)?;
    write_ours(root, LAYOUT_FILE, &lua(spots), &mut out.placement)?;
    if out.placement.written.is_empty() {
        out.placement.kept = Some(format!(
            "The metal layout was not written. {LAYOUT_FILE} was not written by coilbox, so it is left as it is. Move or delete it to write it."
        ));
        out.spots = read(root).unwrap_or_default();
    }
    Ok(out)
}

/// Remove the file coilbox wrote under `root`.
pub fn clear(root: &Path) -> Result<Placement, String> {
    let mut out = Placement::default();
    if !read_text(&on_disk(root, LAYOUT_FILE))?.is_some_and(|text| is_ours(&text)) {
        return Ok(out);
    }
    coilbox_portable::refuse_read_only(root)?;
    remove_ours(root, LAYOUT_FILE, &mut out)?;
    project_files::remove_empty_folder(root, &on_disk(root, "mapconfig"));
    Ok(out)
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
    fn a_decompiled_maps_folder_reads_the_layout_above_it() {
        let dir = project(
            "decompiled.sdd",
            Some("return { spots = { { x = 1, z = 2, metal = 3 } } }"),
        );
        let maps = dir.join("maps");
        std::fs::create_dir_all(&maps).unwrap();
        assert_eq!(read(&maps).unwrap(), vec![placed(1.0, 2.0, 3.0)]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_layout_spelled_with_capitals_is_read() {
        let dir = project("capitals", None);
        std::fs::remove_dir(dir.join("mapconfig")).unwrap();
        std::fs::create_dir(dir.join("MapConfig")).unwrap();
        std::fs::write(
            dir.join("MapConfig/Map_Metal_Layout.lua"),
            "return { spots = { { x = 1, z = 2, metal = 3 } } }",
        )
        .unwrap();
        assert_eq!(read(&dir).unwrap(), [placed(1.0, 2.0, 3.0)]);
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

    fn placed(x: f64, z: f64, metal: f64) -> LayoutSpot {
        LayoutSpot { x, z, metal }
    }

    #[test]
    fn the_written_file_reads_back_as_the_spots_written() {
        let dir = project("round-trip", None);
        let third = 2.0 / 3.0;
        let spots = [placed(1920.4, -0.2, 2.0), placed(6272.0, 2359.6, third)];
        assert_eq!(
            write(&dir, &spots).unwrap().placement.written,
            [LAYOUT_FILE]
        );
        assert_eq!(
            read(&dir).unwrap(),
            [placed(1920.0, 0.0, 2.0), placed(6272.0, 2360.0, third)]
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_file_is_written_as_the_ticket_shows_it() {
        assert_eq!(
            lua(&[placed(1920.0, 2360.0, 2.0)]),
            format!("{MARKER}\nreturn {{\n\tspots = {{\n\t\t{{ x = 1920, z = 2360, metal = 2 }},\n\t}},\n}}\n")
        );
    }

    #[test]
    fn an_author_s_file_is_neither_overwritten_nor_removed() {
        let own = "return { spots = { { x = 1, z = 2, metal = 3 } } }\n";
        let dir = project("own", Some(own));
        let out = write(&dir, &[placed(5.0, 6.0, 7.0)]).unwrap();
        assert!(out.placement.written.is_empty());
        assert!(out.placement.kept.unwrap().contains(LAYOUT_FILE));
        assert_eq!(out.spots, [placed(1.0, 2.0, 3.0)]);
        assert_eq!(clear(&dir).unwrap(), Placement::default());
        assert_eq!(std::fs::read_to_string(dir.join(LAYOUT_FILE)).unwrap(), own);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn switching_off_removes_coilbox_s_file() {
        let dir = project("off", None);
        write(&dir, &[placed(5.0, 6.0, 7.0)]).unwrap();
        assert_eq!(clear(&dir).unwrap().removed, [LAYOUT_FILE]);
        assert!(!dir.join("mapconfig").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_where_the_layout_goes_is_replaced() {
        use crate::project_files::links::Outside;
        let dir = project("links", None);
        let outside = Outside::holding(&format!("{MARKER}\nreturn {{}}\n"));
        outside.link(&dir, &[LAYOUT_FILE]);
        write(&dir, &[placed(1.0, 2.0, 3.0)]).unwrap();
        outside.is_replaced(&dir, &[LAYOUT_FILE]);
        outside.link(&dir, &[LAYOUT_FILE]);
        clear(&dir).unwrap();
        outside.is_untouched();
        assert!(!dir.join("mapconfig").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
