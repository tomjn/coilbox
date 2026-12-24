//! A map's start boxes in `mapconfig/map_startboxes.lua`, the file Zero-K reads
//! them from: taking the map's own boxes into the project, and writing the
//! boxes drawn on the 3D view. The file is Lua, read by `coilbox-startboxes`.
//!
//! A written file starts with [`MARKER`]. One without it is the author's and is
//! never overwritten or removed.

use std::path::Path;

use coilbox_startboxes::{find, GameConstants, RoomAllyTeam, Source, StartBoxTeam, MAP_FILE};
use serde::Deserialize;

use crate::placer::{
    is_ours, on_disk, quoted, read_text, remove_ours, write_ours, Placement, MARKER,
};
use crate::project_files;

/// A point as `coilbox-map.json` keeps it, in elmos.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
pub struct Point {
    pub x: f64,
    pub z: f64,
}

/// A box as `coilbox-map.json` keeps it (`StartBox` in `mapDoc.ts`).
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Authored {
    pub name_long: String,
    pub name_short: String,
    pub start_points: Vec<Point>,
    /// Polygons, each its corners in order.
    pub boxes: Vec<Vec<Point>>,
}

/// The boxes the map under `root` defines, or `None` when it has no file. The
/// file is asked as for a match of two players, one a side.
pub fn read(root: &Path, game: &GameConstants) -> Result<Option<Vec<StartBoxTeam>>, String> {
    let duel = [0, 1].map(|ally_team| RoomAllyTeam {
        ally_team,
        bots: vec![false],
    });
    let found = find(
        |source, name| {
            if source == Source::Game {
                return Ok(None);
            }
            match crate::sanitize_rel(name) {
                Some(rel) => read_text(&on_disk(root, &rel.to_string_lossy().replace('\\', "/"))),
                None => Ok(None),
            }
        },
        game,
        &duel,
    )?;
    Ok(found.map(|config| config.teams))
}

/// `{ x, z }` pairs as a Lua list, in whole elmos.
fn pairs(points: &[Point]) -> String {
    let items: Vec<String> = points
        .iter()
        // Adding 0 turns -0 into 0.
        .map(|p| format!("{{ {}, {} }}", p.x.round() + 0.0, p.z.round() + 0.0))
        .collect();
    list(&items)
}

fn list(items: &[String]) -> String {
    if items.is_empty() {
        "{}".into()
    } else {
        format!("{{ {} }}", items.join(", "))
    }
}

/// The text of the file for `boxes`, a list counted from 1.
fn lua(boxes: &[Authored]) -> String {
    let teams: String = boxes
        .iter()
        .map(|team| {
            let shapes: Vec<String> = team.boxes.iter().map(|shape| pairs(shape)).collect();
            format!(
                "\t{{\n\t\tnameLong = {},\n\t\tnameShort = {},\n\t\tstartpoints = {},\n\t\tboxes = {},\n\t}},\n",
                quoted(&team.name_long),
                quoted(&team.name_short),
                pairs(&team.start_points),
                list(&shapes),
            )
        })
        .collect();
    format!("{MARKER}\nreturn {{\n{teams}}}\n")
}

/// Write `boxes` under `root`. With no boxes there is nothing to say, so the
/// file coilbox wrote is removed. When the file there is the author's, nothing
/// is written and [`Placement::kept`] says so.
pub fn write(root: &Path, boxes: &[Authored]) -> Result<Placement, String> {
    if boxes.is_empty() {
        return clear(root);
    }
    coilbox_portable::refuse_read_only(root)?;
    let mut out = Placement::default();
    write_ours(root, MAP_FILE, &lua(boxes), &mut out)?;
    if out.written.is_empty() {
        out.kept = Some(format!(
            "The start boxes were not written. {MAP_FILE} was not written by coilbox, so it is left as it is. Move or delete it to write them."
        ));
    }
    Ok(out)
}

/// Remove the file coilbox wrote under `root`.
pub fn clear(root: &Path) -> Result<Placement, String> {
    let mut out = Placement::default();
    if !read_text(&on_disk(root, MAP_FILE))?.is_some_and(|text| is_ours(&text)) {
        return Ok(out);
    }
    coilbox_portable::refuse_read_only(root)?;
    remove_ours(root, MAP_FILE, &mut out)?;
    project_files::remove_empty_folder(root, &on_disk(root, "mapconfig"));
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn project(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "coilbox-mapconv-startboxes-{}-{tag}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("mapconfig")).unwrap();
        dir
    }

    fn game() -> GameConstants {
        GameConstants {
            map_name: "Test".into(),
            map_size_x: 10240.0,
            map_size_z: 10240.0,
        }
    }

    fn point(x: f64, z: f64) -> Point {
        Point { x, z }
    }

    fn west() -> Authored {
        Authored {
            name_long: "West".into(),
            name_short: "W".into(),
            start_points: vec![point(1200.0, 5120.0)],
            boxes: vec![vec![
                point(0.0, 0.0),
                point(2400.0, 0.0),
                point(2400.0, 10240.0),
                point(0.0, 10240.0),
            ]],
        }
    }

    #[test]
    fn the_written_file_reads_back_as_the_boxes_written() {
        let dir = project("round-trip");
        let east = Authored {
            name_long: "East \"far\"".into(),
            name_short: "E".into(),
            start_points: Vec::new(),
            boxes: vec![
                vec![
                    point(8000.4, 0.0),
                    point(10240.0, 0.0),
                    point(9000.0, 500.6),
                ],
                vec![
                    point(8000.0, 600.0),
                    point(9000.0, 600.0),
                    point(9000.0, 700.0),
                ],
            ],
        };
        let out = write(&dir, &[west(), east]).unwrap();
        assert_eq!(out.written, [MAP_FILE]);

        let read = read(&dir, &game()).unwrap().unwrap();
        assert_eq!(read.len(), 2);
        assert_eq!(read[0].name_long.as_deref(), Some("West"));
        assert_eq!(read[0].name_short.as_deref(), Some("W"));
        assert_eq!(read[0].start_points, [[1200.0, 5120.0]]);
        assert_eq!(
            read[0].boxes,
            [[[0.0, 0.0], [2400.0, 0.0], [2400.0, 10240.0], [0.0, 10240.0]]]
        );
        assert_eq!(read[1].name_long.as_deref(), Some("East \"far\""));
        assert!(read[1].start_points.is_empty());
        assert_eq!(
            read[1].boxes,
            [
                [[8000.0, 0.0], [10240.0, 0.0], [9000.0, 501.0]],
                [[8000.0, 600.0], [9000.0, 600.0], [9000.0, 700.0]],
            ]
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_file_starts_with_coilbox_s_line_and_lists_pairs() {
        assert_eq!(
            lua(&[west()]),
            format!(
                "{MARKER}\nreturn {{\n\t{{\n\t\tnameLong = \"West\",\n\t\tnameShort = \"W\",\n\t\tstartpoints = {{ {{ 1200, 5120 }} }},\n\t\tboxes = {{ {{ {{ 0, 0 }}, {{ 2400, 0 }}, {{ 2400, 10240 }}, {{ 0, 10240 }} }} }},\n\t}},\n}}\n"
            )
        );
    }

    #[test]
    fn an_author_s_file_is_neither_overwritten_nor_removed() {
        let dir = project("own");
        let own = "return { { nameLong = 'Mine', boxes = {}, startpoints = {} } }\n";
        std::fs::write(dir.join(MAP_FILE), own).unwrap();
        let out = write(&dir, &[west()]).unwrap();
        assert!(out.written.is_empty());
        assert!(out.kept.unwrap().contains(MAP_FILE));
        assert_eq!(clear(&dir).unwrap(), Placement::default());
        assert_eq!(std::fs::read_to_string(dir.join(MAP_FILE)).unwrap(), own);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn no_boxes_takes_coilbox_s_file_away() {
        let dir = project("empty");
        write(&dir, &[west()]).unwrap();
        let out = write(&dir, &[]).unwrap();
        assert_eq!(out.removed, [MAP_FILE]);
        assert!(!dir.join("mapconfig").exists());
        assert_eq!(read(&dir, &game()).unwrap(), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_where_the_boxes_go_is_replaced() {
        use crate::project_files::links::Outside;
        let dir = project("links");
        let outside = Outside::holding(&format!("{MARKER}\nreturn {{}}\n"));
        outside.link(&dir, &[MAP_FILE]);
        write(&dir, &[west()]).unwrap();
        outside.is_replaced(&dir, &[MAP_FILE]);
        outside.link(&dir, &[MAP_FILE]);
        clear(&dir).unwrap();
        outside.is_untouched();
        let _ = std::fs::remove_dir_all(&dir);
    }
}
