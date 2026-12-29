//! What the problems list needs that only the disk can answer (issue #6097):
//! the sizes of the chosen images, what the folder's `mapinfo.lua` sets, a
//! metal map written upside down and feature names too long for a map file.
//! Nothing is written.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use coilbox_springlua::SpringLua;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::mapinfo_write::{seed_mapinfo, teams_in, StartPos};
use crate::ta_water::Paint;
use crate::{decompile, features, smf, ta_marks, vent_mark};

#[derive(Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct InspectOpts {
    /// The output folder, empty while none is chosen.
    pub out_dir: String,
    /// The decompiled folder whose `mapinfo.lua` a write starts from.
    pub seed_from: Option<String>,
    /// Images to measure.
    pub images: Vec<String>,
    /// The metal map image, empty for none.
    pub metalmap: String,
    /// The features file the compile will take, empty for none.
    pub features_file: String,
    /// The ground picture, empty for none.
    pub ground: String,
    /// The project's folder, which a relative features file is under.
    pub folder: String,
}

/// One key of the evaluated `mapinfo.lua`, as `buildMapReport` takes it.
#[derive(Debug, PartialEq, Serialize)]
pub struct Entry {
    /// Lowercased dotted path.
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct MapinfoFacts {
    pub entries: Vec<Entry>,
    /// The start positions the file holds, one slot per team.
    pub teams: Vec<Option<StartPos>>,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Inspection {
    /// Width and height by path. A file that will not read is left out.
    pub images: BTreeMap<String, [u32; 2]>,
    /// `None` when there is a `mapinfo.lua` that will not evaluate. A folder
    /// with none has no entries and no teams.
    pub mapinfo: Option<MapinfoFacts>,
    /// The `.smf` beside the metal map whose own metal map the image is the
    /// north to south mirror of.
    pub mirrored_metal: Option<String>,
    /// Names in the features file that a map file cannot hold.
    pub long_feature_names: Vec<String>,
    /// What the sea floor of an imported map is painted for.
    pub sea_paint: Option<Paint>,
    /// Whether the map was decompiled, so that Compile keeps every square of its ground.
    pub decompiled: bool,
}

pub fn inspect(opts: &InspectOpts) -> Inspection {
    let images = opts
        .images
        .iter()
        .filter_map(|path| {
            let (w, h) = image::image_dimensions(path).ok()?;
            Some((path.clone(), [w, h]))
        })
        .collect();
    Inspection {
        images,
        mapinfo: mapinfo_facts(&opts.out_dir, opts.seed_from.as_deref()),
        mirrored_metal: mirrored_metal(Path::new(&opts.metalmap)),
        long_feature_names: long_feature_names(&opts.folder, &opts.features_file),
        sea_paint: sea_paint(Path::new(&opts.folder)),
        decompiled: !opts.ground.is_empty()
            && decompile::is_decompiled(Path::new(&opts.ground), Path::new(&opts.out_dir)),
    }
}

/// The `mapinfo.lua` a write would start from: the output folder's, else the
/// decompiled map's.
fn mapinfo_facts(out_dir: &str, seed_from: Option<&str>) -> Option<MapinfoFacts> {
    let empty = || MapinfoFacts {
        entries: Vec::new(),
        teams: Vec::new(),
    };
    if out_dir.is_empty() {
        return Some(empty());
    }
    let dir = PathBuf::from(out_dir);
    let (root, src) = match std::fs::read_to_string(dir.join("mapinfo.lua")) {
        Ok(src) => (dir, src),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => match seed_from.map(seed_mapinfo) {
            Some(Ok(Some(seed))) => seed,
            Some(Err(_)) => return None,
            _ => return Some(empty()),
        },
        Err(_) => return None,
    };
    let value = SpringLua::new(&root)
        .and_then(|lua| lua.eval_expr_value(&format!("(function()\n{src}\nend)()"), "mapinfo.lua"))
        .ok()?;
    let mut entries = Vec::new();
    flatten(&value, "", &mut entries);
    entries.sort_by(|a, b| a.path.cmp(&b.path));
    Some(MapinfoFacts {
        entries,
        teams: teams_in(&root, &src).ok()?,
    })
}

fn flatten(value: &Value, prefix: &str, out: &mut Vec<Entry>) {
    let children: Vec<(String, &Value)> = match value {
        Value::Object(map) => map.iter().map(|(k, v)| (k.to_lowercase(), v)).collect(),
        // A table written as a list has Lua keys from 1.
        Value::Array(list) => list
            .iter()
            .enumerate()
            .map(|(i, v)| ((i + 1).to_string(), v))
            .collect(),
        _ => return,
    };
    for (key, child) in children {
        let path = if prefix.is_empty() {
            key
        } else {
            format!("{prefix}.{key}")
        };
        out.push(Entry {
            path: path.clone(),
            value: child.as_str().map(str::to_string),
        });
        flatten(child, &path, out);
    }
}

/// Projects decompiled before #5106 hold a `metalmap.png` that mapdecompile
/// wrote upside down. The `.smf` it was decompiled from sits beside it, so the
/// two are compared. A metal map that reads the same either way up says
/// nothing.
fn mirrored_metal(metalmap: &Path) -> Option<String> {
    let dir = metalmap.parent()?;
    let mut smfs: Vec<PathBuf> = std::fs::read_dir(dir)
        .ok()?
        .filter_map(|e| Some(e.ok()?.path()))
        .filter(|p| p.extension().is_some_and(|x| x.eq_ignore_ascii_case("smf")))
        .collect();
    if smfs.is_empty() {
        return None;
    }
    smfs.sort();
    // mapcompile reads the red channel.
    let image = crate::open_image(metalmap).ok()?.into_rgb8();
    let (width, height) = image.dimensions();
    let red: Vec<u8> = image.pixels().map(|p| p.0[0]).collect();
    smfs.into_iter().find_map(|path| {
        let metal = smf::locate_smf_heights(&path).ok()?.metal?;
        if (metal.width, metal.height) != (width as i32, height as i32) {
            return None;
        }
        let own = smf::read_smf_metal(&path, &metal).ok()?;
        let mirrored = own.chunks(width as usize).rev().flatten().eq(red.iter());
        (mirrored && own != red).then(|| path.file_name()?.to_str().map(str::to_string))?
    })
}

fn sea_paint(folder: &Path) -> Option<Paint> {
    let path = format!("{}/{}", ta_marks::FOLDER, ta_marks::SEA_FILE);
    let bytes = std::fs::read(vent_mark::inside(folder, &path).ok()?).ok()?;
    let marks: ta_marks::SeaMarks = serde_json::from_slice(&bytes).ok()?;
    Some(marks.paint)
}

fn long_feature_names(folder: &str, features_file: &str) -> Vec<String> {
    if features_file.trim().is_empty() {
        return Vec::new();
    }
    let mut names: Vec<String> = features::read(Path::new(folder), features_file)
        .features
        .into_iter()
        .filter(|f| f.source == features::Source::Smf && f.kind.len() > features::MAX_NAME_BYTES)
        .map(|f| f.kind)
        .collect();
    names.sort();
    names.dedup();
    names
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("coilbox-inspect-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// An `.smf` holding only what reading its metal map needs: a 128 by 128
    /// square map, whose metal map is 64 by 64.
    fn write_smf(path: &Path, metal: &[u8]) {
        let heights = 129 * 129 * 2;
        let mut bytes = vec![0u8; 80];
        bytes[..16].copy_from_slice(b"spring map file\0");
        let mut word = |at: usize, v: i32| bytes[at..at + 4].copy_from_slice(&v.to_le_bytes());
        word(16, 1); // version
        word(24, 128); // mapx
        word(28, 128); // mapy
        word(32, 8); // squareSize
        word(36, 8); // texelPerSquare
        word(40, 32); // tilesize
        word(52, 80); // heightmapPtr
        word(68, 80 + heights); // metalmapPtr
        bytes.resize(80 + heights as usize, 0);
        bytes.extend_from_slice(metal);
        std::fs::write(path, bytes).unwrap();
    }

    /// Metal in the north west corner only.
    fn corner() -> Vec<u8> {
        let mut metal = vec![0u8; 64 * 64];
        metal[65] = 200;
        metal
    }

    fn write_png(path: &Path, metal: &[u8]) {
        image::GrayImage::from_raw(64, 64, metal.to_vec())
            .unwrap()
            .save(path)
            .unwrap();
    }

    fn mirrored(metal: &[u8]) -> Vec<u8> {
        metal.chunks(64).rev().flatten().copied().collect()
    }

    #[test]
    fn a_metal_map_written_upside_down_is_told_apart_from_a_right_one() {
        let dir = temp_dir("mirror");
        write_smf(&dir.join("old.smf"), &corner());
        let png = dir.join("metalmap.png");
        write_png(&png, &corner());
        assert_eq!(mirrored_metal(&png), None);
        write_png(&png, &mirrored(&corner()));
        assert_eq!(mirrored_metal(&png), Some("old.smf".to_string()));
        // A compile of the mirrored image under another name leaves the
        // original beside it, which still says so.
        write_smf(&dir.join("new.smf"), &mirrored(&corner()));
        assert_eq!(mirrored_metal(&png), Some("old.smf".to_string()));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_metal_map_that_reads_the_same_either_way_up_is_not_reported() {
        let dir = temp_dir("mirror-same");
        let metal = vec![7u8; 64 * 64];
        write_smf(&dir.join("old.smf"), &metal);
        let png = dir.join("metalmap.png");
        write_png(&png, &metal);
        assert_eq!(mirrored_metal(&png), None);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn mapinfo_is_read_as_lowercased_paths_and_teams() {
        let dir = temp_dir("mapinfo");
        let out = dir.join("maps");
        std::fs::create_dir_all(&out).unwrap();
        let out_dir = out.to_str().unwrap();
        let none = mapinfo_facts(out_dir, None).unwrap();
        assert!(none.entries.is_empty() && none.teams.is_empty());

        std::fs::write(
            dir.join("mapinfo.lua"),
            "return { Name = 'Seed', Atmosphere = { SkyDir = {0,0,1} }, teams = { [0] = { startPos = { x = 1, z = 2 } } } }",
        )
        .unwrap();
        // The decompiled map's file, a folder above, until one is written.
        let seeded = mapinfo_facts(out_dir, Some(out_dir)).unwrap();
        assert!(seeded.entries.contains(&Entry {
            path: "name".into(),
            value: Some("Seed".into()),
        }));
        assert!(seeded.entries.iter().any(|e| e.path == "atmosphere.skydir"));
        assert_eq!(seeded.teams, vec![Some(StartPos { x: 1.0, z: 2.0 })]);

        std::fs::write(out.join("mapinfo.lua"), "return nil +").unwrap();
        assert!(mapinfo_facts(out_dir, Some(out_dir)).is_none());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_long_name_in_the_features_file_is_found() {
        let dir = temp_dir("features");
        let long = "a".repeat(32);
        let ok = "b".repeat(31);
        std::fs::write(
            dir.join("features.txt"),
            format!("{long} 1 0 2 0\n{long} 3 0 4 0\n{ok} 1 0 2 0\n"),
        )
        .unwrap();
        let folder = dir.to_str().unwrap();
        assert_eq!(long_feature_names(folder, "features.txt"), vec![long]);
        assert!(long_feature_names(folder, "").is_empty());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn images_are_measured_and_unreadable_ones_left_out() {
        let dir = temp_dir("images");
        let png = dir.join("a.png");
        write_png(&png, &corner());
        let found = inspect(&InspectOpts {
            images: vec![
                png.to_string_lossy().into(),
                dir.join("gone.png").to_string_lossy().into(),
            ],
            ..Default::default()
        });
        assert_eq!(found.images.len(), 1);
        assert_eq!(found.images[&*png.to_string_lossy()], [64, 64]);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
