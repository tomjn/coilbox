//! The features a map project already places, which the Compile page's 3D view
//! draws: trees, rocks, wrecks and geothermal vents.
//!
//! A project places them in two ways, and a compiled or installed map takes
//! both (the unitsync worker's `mapfeatures.rs` reads them from the archive):
//!
//! - The features file chosen in the Source maps section, which `mapcompile`
//!   writes into the `.smf`. Each line is `name x y z rotation`.
//! - `mapconfig/featureplacer/config.lua` under the map's root, whose
//!   `objectlist` the FeaturePlacer gadget turns into features when a match
//!   starts. Each row is `{ name, x, z, rot }`.
//!
//! Both are answered as the engine will have them, which is the shape of the
//! worker's `PlacedFeature`: the type name lowercased, and the rotation in
//! radians with 0 facing +z (south) and a positive angle turning toward +x.

use std::path::{Path, PathBuf};

use coilbox_springlua::SpringLua;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::archive::archive_root;
use crate::metal_layout::entries;
use crate::placer;
use crate::project_files;
use crate::sidecar::CompileOpts;

/// Where the feature placer's list lives under a map's root.
pub const PLACER_FILE: &str = "mapconfig/featureplacer/config.lua";

/// The features file Compile writes from the placed features, in the project's
/// folder. The author's own features file is never touched.
pub const WRITTEN_FILE: &str = "coilbox-features.txt";

/// The longest feature name a map file holds. The engine reads each name into a
/// 32 byte slot (`SMFMapFile.h:62`) and needs the last byte for the end.
pub const MAX_NAME_BYTES: usize = 31;

/// A feature as `coilbox-map.json` places it (`MapFeature` in `mapDoc.ts`).
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct Authored {
    pub name: String,
    pub x: f64,
    pub z: f64,
    /// Degrees. 0 faces south (+z) and 90 faces east (+x).
    pub rot: f64,
}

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
pub(crate) fn heading_rotation(heading: f64) -> f64 {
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
        // Lists write numbers as strings too (`rot = "9865"`), which the engine
        // takes as numbers.
        let number = |key: &str| {
            match row.get(key)? {
                Value::String(text) => text.trim().parse::<f64>().ok(),
                other => other.as_f64(),
            }
            .filter(|n| n.is_finite())
        };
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
/// feature placer's list, which is under the map's root (see [`archive_root`]).
/// `features_file` is the path from the Source maps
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
    let placer = from_placer(archive_root(folder));
    out.features.extend(placer.features);
    out.errors.extend(placer.errors);
    out
}

/// The engine's 16-bit heading for `rot`, the document's angle in degrees,
/// where 32768 is a half turn.
pub(crate) fn heading(rot: f64) -> i16 {
    (rot / 360.0 * 65536.0).round().rem_euclid(65536.0) as u16 as i16
}

/// The angle to write in a features file so a feature faces `rot`, the
/// document's angle (0 south, 90 east). The inverse of [`compiled_rotation`].
///
/// The engine's [`heading`] for `rot` is what to aim at. `mapcompile` stores `32767 - degrees / 360 * 65535` and the
/// engine casts that float to a `short`, dropping the fraction toward zero. So
/// the angle written aims at the middle of the whole heading's cell, so the
/// cast lands on the nearest heading to `rot`. It reads `180` for a feature
/// facing south.
fn file_degrees(rot: f64) -> f64 {
    let heading = f64::from(heading(rot));
    let stored = if heading > 0.0 {
        heading + 0.5
    } else {
        heading - 0.5
    };
    (32767.0 - stored) / 65535.0 * 360.0
}

/// A number with at most four places and no trailing zeros. A heading step is
/// 0.0055 degrees, so four places keep each angle inside its own step.
fn plain(n: f64) -> String {
    let text = format!("{n:.4}");
    let text = text.trim_end_matches('0').trim_end_matches('.');
    if text == "-0" || text.is_empty() {
        "0".into()
    } else {
        text.into()
    }
}

/// The text of a features file for `features`, one line each:
/// `name x y z rotation`. `y` is 0 because the engine stands a feature on the
/// ground under its centre, and positions are whole elmos.
///
/// A name the map file cannot hold, over [`MAX_NAME_BYTES`] bytes, stops it and
/// is named in the error, with the way that has no limit. So does a name that is
/// empty or has a space, which no line can carry.
pub fn lines(features: &[Authored]) -> Result<String, String> {
    let mut too_long: Vec<&str> = Vec::new();
    for feature in features {
        let name = feature.name.as_str();
        if name.is_empty() || name.contains(char::is_whitespace) {
            return Err(format!(
                "A feature is named \"{name}\", which a features file cannot hold. A name has no spaces and is not empty."
            ));
        }
        if name.len() > MAX_NAME_BYTES && !too_long.contains(&name) {
            too_long.push(name);
        }
    }
    if !too_long.is_empty() {
        let names = too_long
            .iter()
            .map(|n| format!("\"{n}\" ({} characters)", n.len()))
            .collect::<Vec<_>>()
            .join(", ");
        return Err(format!(
            "A map file holds feature names of up to {MAX_NAME_BYTES} characters, and the engine crashes loading a map with a longer one. Too long: {names}. Choose \"With Lua, when the match starts\" under Write the features in the Features tool, which has no limit."
        ));
    }
    let mut text = String::new();
    for feature in features {
        text.push_str(&format!(
            "{} {} 0 {} {}\n",
            feature.name,
            plain(feature.x.round()),
            plain(feature.z.round()),
            plain(file_degrees(feature.rot))
        ));
    }
    Ok(text)
}

/// Write [`WRITTEN_FILE`] in `folder` from `features` and answer its path.
/// Refused in a read only content folder.
pub fn write_file(folder: &Path, features: &[Authored]) -> Result<PathBuf, String> {
    let text = lines(features)?;
    coilbox_portable::refuse_read_only(folder)?;
    let path = folder.join(WRITTEN_FILE);
    project_files::write(archive_root(folder), &path, text)?;
    Ok(path)
}

/// What the map file holds of a project's features where Lua places the vents.
#[derive(Debug, Clone, Deserialize)]
pub struct WithoutVents {
    /// The project's folder, which [`WRITTEN_FILE`] is written to.
    pub folder: PathBuf,
    pub features: Vec<Authored>,
}

/// Has `opts` compile `without` where the map under `root` starts LuaGaia, and answers whether
/// it does. A game's own gadgets run there too, and Splinter Faction has one that deletes the
/// vents of the map file. Call it once the map's gadgets are written.
pub fn leave_vents(
    opts: CompileOpts,
    root: &Path,
    without: Option<&WithoutVents>,
) -> Result<(CompileOpts, bool), String> {
    let Some(without) = without else {
        return Ok((opts, false));
    };
    if !placer::runs_without_list(root)? {
        return Ok((opts, false));
    }
    let features = if without.features.is_empty() {
        None
    } else {
        let path = write_file(&without.folder, &without.features)?;
        Some(path.to_string_lossy().into_owned())
    };
    Ok((CompileOpts { features, ..opts }, true))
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
             { name = 'tree', x = 300, z = 400, rot = \"16384\" },\n\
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
        assert!(close(
            read.features[1].rotation,
            std::f64::consts::FRAC_PI_2
        ));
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
    fn a_decompiled_maps_folder_reads_the_list_above_it_and_the_file_in_it() {
        let dir = project("decompiled.sdd");
        let maps = dir.join("maps");
        std::fs::create_dir_all(&maps).unwrap();
        std::fs::write(maps.join("features.txt"), "a 1 0 2 90\n").unwrap();
        placer(
            &dir,
            "return { objectlist = { { name = 'b', x = 3, z = 4 } } }",
        );
        let read = read(&maps, "features.txt");
        assert!(read.errors.is_empty(), "{:?}", read.errors);
        let kinds: Vec<_> = read.features.iter().map(|f| f.kind.as_str()).collect();
        assert_eq!(kinds, ["a", "b"]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn authored(name: &str, x: f64, z: f64, rot: f64) -> Authored {
        Authored {
            name: name.into(),
            x,
            z,
            rot,
        }
    }

    /// The smallest distance round the circle between two angles in radians.
    fn apart(a: f64, b: f64) -> f64 {
        let turn = std::f64::consts::TAU;
        let d = (a - b).rem_euclid(turn);
        d.min(turn - d)
    }

    const STEP: f64 = std::f64::consts::PI / 32768.0;

    #[test]
    fn a_written_line_is_name_x_zero_z_and_the_angle_the_compiler_takes() {
        let text = lines(&[
            authored("wreck", 1024.0, 2048.0, 0.0),
            authored("wreck", 1024.0, 2048.0, 90.0),
            authored("wreck", 1024.0, 2048.0, 270.0),
        ])
        .unwrap();
        // Facing south is 180 in a features file. East and west sit just off
        // 90 and 270 because the compiler divides by 65535, not 65536.
        assert_eq!(
            text,
            "wreck 1024 0 2048 180\nwreck 1024 0 2048 89.9931\nwreck 1024 0 2048 270.0014\n"
        );
    }

    #[test]
    fn positions_are_written_as_whole_elmos() {
        let text = lines(&[
            authored("rock", 100.4, 200.5, 0.0),
            authored("rock", -0.2, 7.6, 0.0),
        ])
        .unwrap();
        assert_eq!(text, "rock 100 0 201 180\nrock 0 0 8 180\n");
    }

    #[test]
    fn no_features_write_an_empty_file() {
        assert_eq!(lines(&[]).unwrap(), "");
    }

    #[test]
    fn every_angle_reads_back_within_one_step_of_the_one_placed() {
        let mut rot = -400.0;
        while rot < 800.0 {
            let text = lines(&[authored("rock", 5.0, 6.0, rot)]).unwrap();
            let read = from_features_file(&text, "written");
            assert!(read.errors.is_empty(), "{:?}", read.errors);
            let got = read.features[0].rotation;
            let want = rot.to_radians();
            assert!(
                apart(got, want) <= STEP,
                "{rot} read back as {got}, {} steps out",
                apart(got, want) / STEP
            );
            rot += 0.37;
        }
    }

    #[test]
    fn a_name_of_thirty_one_characters_is_written_and_thirty_two_stops_the_compile() {
        let ok = "a".repeat(31);
        assert!(lines(&[authored(&ok, 1.0, 2.0, 0.0)]).is_ok());
        let long = "b".repeat(32);
        let err = lines(&[
            authored("fine", 1.0, 2.0, 0.0),
            authored(&long, 1.0, 2.0, 0.0),
            authored(&long, 3.0, 4.0, 0.0),
        ])
        .unwrap_err();
        assert!(
            err.contains(&format!("\"{long}\" (32 characters)")),
            "{err}"
        );
        assert_eq!(err.matches(&long).count(), 1, "named once: {err}");
        assert!(err.contains("With Lua"), "{err}");
    }

    #[test]
    fn a_name_no_line_can_carry_is_refused() {
        assert!(lines(&[authored("two words", 1.0, 2.0, 0.0)]).is_err());
        assert!(lines(&[authored("", 1.0, 2.0, 0.0)]).is_err());
    }

    #[test]
    fn the_written_file_goes_in_the_folder_and_reads_back() {
        let dir = project("written");
        let path = write_file(&dir, &[authored("rock", 300.0, 400.0, 90.0)]).unwrap();
        assert_eq!(path, dir.join(WRITTEN_FILE));
        let read = read(&dir, WRITTEN_FILE);
        assert!(read.errors.is_empty(), "{:?}", read.errors);
        assert_eq!(read.features.len(), 1);
        assert_eq!((read.features[0].x, read.features[0].z), (300.0, 400.0));
        assert!(apart(read.features[0].rotation, std::f64::consts::FRAC_PI_2) <= STEP);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_name_that_is_too_long_writes_no_file() {
        let dir = project("too-long");
        let long = "c".repeat(40);
        assert!(write_file(&dir, &[authored(&long, 1.0, 2.0, 0.0)]).is_err());
        assert!(!dir.join(WRITTEN_FILE).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_vents_leave_the_map_file_only_where_the_map_starts_luagaia() {
        let dir = project("vents");
        let all = write_file(
            &dir,
            &[
                authored("GeoVent", 8.0, 8.0, 0.0),
                authored("rock", 1.0, 2.0, 0.0),
            ],
        )
        .unwrap();
        let opts: CompileOpts = serde_json::from_value(serde_json::json!({
            "maintexture": "/m/texture.png",
            "outSuffix": "m",
            "features": all,
        }))
        .unwrap();
        let mut without = WithoutVents {
            folder: dir.clone(),
            features: vec![authored("rock", 1.0, 2.0, 0.0)],
        };
        let names = || {
            let read = read(&dir, WRITTEN_FILE).features;
            read.into_iter().map(|one| one.kind).collect::<Vec<_>>()
        };

        let (same, left) = leave_vents(opts.clone(), &dir, Some(&without)).unwrap();
        assert!(!left && same.features == opts.features);
        assert_eq!(names(), ["geovent", "rock"]);

        std::fs::create_dir_all(dir.join("LuaGaia/Gadgets")).unwrap();
        std::fs::write(dir.join("LuaGaia/Gadgets/fire.lua"), placer::MARKER).unwrap();
        placer::write_handlers(&dir).unwrap();
        assert!(!leave_vents(opts.clone(), &dir, None).unwrap().1);
        let (rest, left) = leave_vents(opts.clone(), &dir, Some(&without)).unwrap();
        assert!(left && rest.features == opts.features);
        assert_eq!(names(), ["rock"]);

        without.features.clear();
        let (none, left) = leave_vents(opts, &dir, Some(&without)).unwrap();
        assert!(left && none.features.is_none());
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

    #[cfg(unix)]
    #[test]
    fn a_link_where_the_features_go_is_replaced() {
        use crate::project_files::links::Outside;
        let dir = project("links");
        let outside = Outside::new();
        outside.link(&dir, &[WRITTEN_FILE]);
        write_file(&dir, &[]).unwrap();
        outside.is_replaced(&dir, &[WRITTEN_FILE]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
