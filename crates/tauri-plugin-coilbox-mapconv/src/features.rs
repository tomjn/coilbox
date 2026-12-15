//! The features a map project already places, which the Compile page's 3D view
//! draws: trees, rocks, wrecks and geothermal vents.
//!
//! A project places them in two ways, and a compiled or installed map takes
//! both (the unitsync worker's `mapfeatures.rs` reads them from the archive):
//!
//! - The features file chosen in the Source maps section, which `mapcompile`
//!   writes into the `.smf`. Each line is `name x y z rotation`.
//! - `mapconfig/featureplacer/config.lua` under the project's folder, whose
//!   `objectlist` the FeaturePlacer gadget turns into features when a match
//!   starts. Each row is `{ name, x, z, rot }`.
//!
//! Both are answered as the engine will have them, which is the shape of the
//! worker's `PlacedFeature`: the type name lowercased, and the rotation in
//! radians with 0 facing +z (south) and a positive angle turning toward +x.

use std::path::Path;

use coilbox_springlua::SpringLua;
use serde::Serialize;
use serde_json::Value;

use crate::metal_layout::entries;

/// Where the feature placer's list lives under a map's root.
pub const PLACER_FILE: &str = "mapconfig/featureplacer/config.lua";

/// Which of the two sources placed a feature.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Source {
    /// The features file, which compiling stores in the `.smf`.
    Smf,
    /// The feature placer's `objectlist`.
    FeaturePlacer,
}

/// One placed feature, in the shape of `PlacedFeature` in the frontend.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Placed {
    /// The type's name, lowercased as the engine lowercases it.
    #[serde(rename = "type")]
    pub kind: String,
    pub x: f64,
    pub y: f64,
    pub z: f64,
    /// Radians about the up axis. 0 faces +z and a positive angle turns toward +x.
    pub rotation: f64,
    pub source: Source,
}

/// What the two sources place, and the lines and rows that could not be read.
#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Features {
    pub features: Vec<Placed>,
    pub errors: Vec<String>,
}

/// A rotation in degrees from a features file, as the engine will turn the
/// feature once `mapcompile` has stored it.
///
/// `mapcompile` stores `32767 - degrees / 360 * 65535` (`SMFMap.cpp`). The
/// engine casts that float to a `short` and takes it as a heading, where 32768
/// is a half turn. So the angle in the file is not the angle on the map: 90
/// faces east as it reads, and 0 faces north, where a heading of 0 faces south.
/// The cast wraps as the unitsync worker's `heading_to_radians` does.
fn compiled_rotation(degrees: f64) -> f64 {
    let stored = (32767.0 - degrees / 360.0 * 65535.0) as f32;
    f64::from(f32::from(stored as i32 as i16) * (std::f32::consts::PI / 32768.0))
}

/// A heading from the feature placer's list, as radians.
fn heading_rotation(heading: f64) -> f64 {
    let heading = heading as f32;
    f64::from(f32::from(heading as i32 as i16) * (std::f32::consts::PI / 32768.0))
}

/// The features a features file lists. A line that is not five fields, or whose
/// numbers do not read, is left out and named in the errors with its number.
fn from_features_file(text: &str, name: &str) -> Features {
    let mut out = Features::default();
    for (index, line) in text.lines().enumerate() {
        let fields: Vec<&str> = line.split_whitespace().collect();
        if fields.is_empty() {
            continue;
        }
        let number = |at: usize| {
            fields[at]
                .parse::<f64>()
                .ok()
                .filter(|value| value.is_finite())
        };
        let placed = match fields.as_slice() {
            [kind, _, _, _, _] => match (number(1), number(2), number(3), number(4)) {
                (Some(x), Some(y), Some(z), Some(degrees)) => Some(Placed {
                    kind: kind.to_lowercase(),
                    x,
                    y,
                    z,
                    rotation: compiled_rotation(degrees),
                    source: Source::Smf,
                }),
                _ => None,
            },
            _ => None,
        };
        match placed {
            Some(one) => out.features.push(one),
            None => out.errors.push(format!(
                "{name} line {}: expected a name and four numbers (x y z rotation), got \"{}\"",
                index + 1,
                line.trim()
            )),
        }
    }
    out
}

/// The features the project's feature placer lists. A project with no
/// `config.lua` places none. A file that does not run is an error and places
/// none. A row without a name, or without a numeric `x` and `z`, is left out and
/// named in the errors.
fn from_placer(folder: &Path) -> Features {
    let mut out = Features::default();
    if !folder.join(PLACER_FILE).is_file() {
        return out;
    }
    let config = SpringLua::new(folder)
        .map_err(|e| format!("could not start the Lua VM: {e}"))
        .and_then(|lua| {
            lua.include_value(PLACER_FILE)
                .map_err(|e| format!("could not run {PLACER_FILE}: {e}"))
        });
    let config = match config {
        Ok(config) => config,
        Err(e) => {
            out.errors.push(e);
            return out;
        }
    };
    let Some(list) = config.get("objectlist") else {
        return out;
    };
    if !matches!(list, Value::Array(_) | Value::Object(_)) {
        out.errors
            .push(format!("{PLACER_FILE}: objectlist is not a table"));
        return out;
    }
    for (index, row) in entries(list).into_iter().enumerate() {
        let number = |key: &str| row.get(key)?.as_f64().filter(|n| n.is_finite());
        let kind = row
            .get("name")
            .and_then(Value::as_str)
            .filter(|name| !name.is_empty());
        // No `rot` is facing south, which is what the gadget does.
        let heading = match row.get("rot") {
            None => Some(0.0),
            Some(_) => number("rot"),
        };
        match (kind, number("x"), number("z"), heading) {
            (Some(kind), Some(x), Some(z), Some(heading)) => out.features.push(Placed {
                kind: kind.to_lowercase(),
                x,
                // The gadget stands the feature on the ground, so there is no height.
                y: 0.0,
                z,
                rotation: heading_rotation(heading),
                source: Source::FeaturePlacer,
            }),
            _ => out.errors.push(format!(
                "{PLACER_FILE}: objectlist row {} needs a name and a numeric x and z",
                index + 1
            )),
        }
    }
    out
}

/// Both sources for the project in `folder`: the features file first, then the
/// feature placer's list. `features_file` is the path from the Source maps
/// section, empty for none, and is taken from `folder` when it is relative. A
/// file that is not there places nothing and is not an error.
pub fn read(folder: &Path, features_file: &str) -> Features {
    let mut out = Features::default();
    let features_file = features_file.trim();
    if !features_file.is_empty() {
        let path = folder.join(features_file);
        match std::fs::read_to_string(&path) {
            Ok(text) => {
                let name = path
                    .file_name()
                    .map_or_else(|| features_file.to_string(), |n| n.to_string_lossy().into());
                let read = from_features_file(&text, &name);
                out.features.extend(read.features);
                out.errors.extend(read.errors);
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => out
                .errors
                .push(format!("could not read {}: {e}", path.display())),
        }
    }
    let placer = from_placer(folder);
    out.features.extend(placer.features);
    out.errors.extend(placer.errors);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn project(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "coilbox-mapconv-features-{}-{tag}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("mapconfig/featureplacer")).unwrap();
        dir
    }

    fn placer(dir: &Path, config: &str) {
        std::fs::write(dir.join(PLACER_FILE), config).unwrap();
    }

    fn close(a: f64, b: f64) -> bool {
        (a - b).abs() < 1e-3
    }

    #[test]
    fn a_features_file_line_is_read_as_the_engine_will_have_it() {
        let dir = project("file");
        std::fs::write(
            dir.join("features.txt"),
            "TreeType0 1024 0 2048 90\ngeovent 4096 12.5 512 180\n",
        )
        .unwrap();
        let read = read(&dir, "features.txt");
        assert!(read.errors.is_empty(), "{:?}", read.errors);
        assert_eq!(read.features.len(), 2);
        let tree = &read.features[0];
        assert_eq!(tree.kind, "treetype0");
        assert_eq!((tree.x, tree.y, tree.z), (1024.0, 0.0, 2048.0));
        assert_eq!(tree.source, Source::Smf);
        // 90 in the file is a heading of 16383, a quarter turn toward east.
        assert!(
            close(tree.rotation, std::f64::consts::FRAC_PI_2),
            "{}",
            tree.rotation
        );
        // 180 is a heading of 0, which faces south.
        assert!(close(read.features[1].rotation, 0.0));
        assert_eq!(read.features[1].y, 12.5);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_angle_of_nothing_in_the_file_faces_north() {
        // mapcompile stores 32767 for 0 degrees, a heading just short of half a turn.
        assert!(close(compiled_rotation(0.0), std::f64::consts::PI));
        assert!(close(
            compiled_rotation(270.0),
            -std::f64::consts::FRAC_PI_2
        ));
    }

    #[test]
    fn a_features_file_path_is_taken_from_the_project_when_relative() {
        let dir = project("relative");
        std::fs::write(dir.join("trees.txt"), "rock 1 2 3 90\n").unwrap();
        assert_eq!(read(&dir, "trees.txt").features.len(), 1);
        let absolute = dir.join("trees.txt");
        assert_eq!(read(&dir, absolute.to_str().unwrap()).features.len(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_feature_placer_set_gives_each_row_with_its_heading() {
        let dir = project("placer");
        placer(
            &dir,
            "return { objectlist = {\n\
             { name = 'Rock', x = 100, z = 200, rot = 16384 },\n\
             { name = 'tree', x = 300, z = 400, rot = 16384 },\n\
             } }",
        );
        let read = read(&dir, "");
        assert!(read.errors.is_empty(), "{:?}", read.errors);
        assert_eq!(read.features.len(), 2);
        let rock = &read.features[0];
        assert_eq!(rock.kind, "rock");
        assert_eq!((rock.x, rock.y, rock.z), (100.0, 0.0, 200.0));
        assert_eq!(rock.source, Source::FeaturePlacer);
        assert!(close(rock.rotation, std::f64::consts::FRAC_PI_2));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_config_that_includes_another_file_is_followed() {
        let dir = project("include");
        placer(
            &dir,
            "return VFS.Include('mapconfig/featureplacer/set.lua')",
        );
        std::fs::write(
            dir.join("mapconfig/featureplacer/set.lua"),
            "return { objectlist = { { name = 'rock', x = 11264-1610, z = 5 } } }",
        )
        .unwrap();
        let read = read(&dir, "");
        assert_eq!(read.features.len(), 1);
        assert_eq!(read.features[0].x, 9654.0);
        assert_eq!(read.features[0].rotation, 0.0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_file_and_the_placer_are_both_read_file_first() {
        let dir = project("both");
        std::fs::write(dir.join("f.txt"), "a 1 0 2 90\n").unwrap();
        placer(
            &dir,
            "return { objectlist = { { name = 'b', x = 3, z = 4 } } }",
        );
        let kinds: Vec<_> = read(&dir, "f.txt")
            .features
            .into_iter()
            .map(|f| (f.kind, f.source))
            .collect();
        assert_eq!(
            kinds,
            vec![
                ("a".to_string(), Source::Smf),
                ("b".to_string(), Source::FeaturePlacer)
            ]
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_missing_file_and_no_placer_give_an_empty_list() {
        let dir = project("none");
        assert_eq!(read(&dir, "gone.txt"), Features::default());
        assert_eq!(read(&dir, ""), Features::default());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_bad_line_is_reported_and_the_good_ones_kept() {
        let dir = project("bad-line");
        std::fs::write(
            dir.join("f.txt"),
            "ok 1 0 2 90\n\nmissing 1 2\nnan x 0 2 90\nok2 5 0 6 90\n",
        )
        .unwrap();
        let read = read(&dir, "f.txt");
        assert_eq!(read.features.len(), 2);
        assert_eq!(read.errors.len(), 2);
        assert!(read.errors[0].contains("f.txt line 3"), "{:?}", read.errors);
        assert!(read.errors[1].contains("line 4"), "{:?}", read.errors);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_bad_placer_row_is_reported_and_the_good_ones_kept() {
        let dir = project("bad-row");
        placer(
            &dir,
            "return { objectlist = {\n\
             { name = 'ok', x = 1, z = 2 },\n\
             { x = 1, z = 2 },\n\
             { name = 'no_z', x = 1 },\n\
             { name = 'bad_rot', x = 1, z = 2, rot = 'left' },\n\
             } }",
        );
        let read = read(&dir, "");
        assert_eq!(read.features.len(), 1);
        assert_eq!(read.errors.len(), 3);
        assert!(read.errors[0].contains("row 2"), "{:?}", read.errors);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_placer_that_does_not_run_is_an_error_and_the_file_still_reads() {
        let dir = project("broken");
        std::fs::write(dir.join("f.txt"), "ok 1 0 2 90\n").unwrap();
        placer(&dir, "return {");
        let read = read(&dir, "f.txt");
        assert_eq!(read.features.len(), 1);
        assert_eq!(read.errors.len(), 1);
        assert!(read.errors[0].contains("config.lua"), "{:?}", read.errors);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
