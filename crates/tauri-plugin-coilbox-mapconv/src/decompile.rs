//! What the Decompile page takes out of a map without `mapdecompile`, which
//! always writes the ground picture, and the maps a folder holds (issue #6094).

use crate::{archive, project_files, resize, sidecar, smf, Cancel};
use serde::Deserialize;
use std::path::{Path, PathBuf};

/// The page's Take choice.
#[derive(Deserialize, Clone, Copy, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Take {
    #[default]
    Everything,
    NoTexture,
    Minimap,
}

impl Take {
    /// The files that this writes beside the `.smf`, ones that not every map has
    /// included.
    pub fn files(self) -> Vec<&'static str> {
        match self {
            Take::Everything => [&sidecar::DECOMPILED_FILES[..], &["vegmap.png"]].concat(),
            Take::NoTexture => vec![
                "heightmap.png",
                "metalmap.png",
                "typemap.png",
                "vegmap.png",
                "minimap.png",
                "features.txt",
            ],
            Take::Minimap => vec!["minimap.png"],
        }
    }

    /// [`Self::files`] without the ones that this map has nothing for.
    pub fn files_of(self, mips: bool, grass: bool) -> Vec<&'static str> {
        let mut names = self.files();
        names.retain(|name| (mips || !name.starts_with("mip")) && (grass || *name != "vegmap.png"));
        names
    }
}

fn has_extension(path: &Path, wanted: &[&str]) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| wanted.iter().any(|w| e.eq_ignore_ascii_case(w)))
}

/// Whether `dir` is one map's own tree: a `.sdd`, a folder with a
/// `mapinfo.lua`, or the `maps/` folder inside either.
fn is_one_map(dir: &Path) -> bool {
    let root = archive::archive_root(dir);
    [dir, root]
        .iter()
        .any(|d| has_extension(d, &["sdd"]) || d.join("mapinfo.lua").is_file())
}

/// Whether the map that is compiled from `ground` into `out_dir` was decompiled.
///
/// `mapdecompile` writes a `Makefile` beside the ground picture, and every version of it has.
/// So it is there in a project from before coilbox looked for it, and goes with a folder that
/// is moved. What coilbox keeps of a project says less: the first compile writes over its
/// kind, and a folder that is only added counts as decompiled.
pub fn is_decompiled(ground: &Path, out_dir: &Path) -> bool {
    let beside = ground.parent().map(|folder| match folder.parent() {
        // Map size keeps its pictures in a folder in the project's.
        Some(project) if folder.ends_with(resize::FOLDER) => project,
        _ => folder,
    });
    beside.into_iter().chain([out_dir]).any(|folder| {
        std::fs::read_to_string(folder.join("Makefile"))
            .is_ok_and(|text| text.contains("springMapConvNG -t texture.png"))
    })
}

/// The `.smf`, `.sdz` and `.sd7` files directly inside `folder`, sorted. Empty
/// when `folder` is a single map's own tree, or is not a folder.
pub fn list_maps(folder: &Path) -> Result<Vec<PathBuf>, String> {
    if !folder.is_dir() || is_one_map(folder) {
        return Ok(Vec::new());
    }
    let entries = std::fs::read_dir(folder)
        .map_err(|e| format!("could not read {}: {e}", folder.display()))?;
    let mut maps: Vec<PathBuf> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_file() && has_extension(p, &["smf", "sdz", "sd7"]))
        .collect();
    maps.sort();
    Ok(maps)
}

/// Copy the `.smf` at `source` into `dest`, with its tile files when the ground
/// picture is wanted. Returns the copy.
#[expect(
    clippy::disallowed_methods,
    reason = "the folder it is copied to is new"
)]
pub fn copy_smf(source: &Path, dest: &Path, take: Take) -> Result<PathBuf, String> {
    let name = source.file_name().ok_or("invalid map filename")?;
    std::fs::create_dir_all(dest)
        .map_err(|e| format!("could not create {}: {e}", dest.display()))?;
    let copy = |from: &Path, to: &Path| {
        std::fs::copy(from, to).map_err(|e| format!("could not copy {}: {e}", from.display()))
    };
    let copied = dest.join(name);
    copy(source, &copied)?;
    if take == Take::Everything {
        let beside = source.parent().unwrap_or_else(|| Path::new("."));
        for tiles in smf::read_smf_tile_files(source)? {
            // A name, never a path out of the folder.
            if let Some(tiles) = Path::new(&tiles).file_name() {
                if beside.join(tiles).is_file() {
                    copy(&beside.join(tiles), &dest.join(tiles))?;
                }
            }
        }
    }
    Ok(copied)
}

/// Write `picture` as `name` in `directory`, which may be from someone else's map.
pub(crate) fn save(
    directory: &Path,
    name: &str,
    picture: impl Into<image::DynamicImage>,
) -> Result<(), String> {
    project_files::save_picture(directory, &directory.join(name), picture)
}

fn write_minimap(directory: &Path, smf_path: &Path) -> Result<(), String> {
    let blocks = smf::read_smf_minimap(smf_path)?;
    let mut pixels = vec![0u8; 1024 * 1024 * 4];
    texpresso::Format::Bc1.decompress(&blocks, 1024, 1024, &mut pixels);
    let picture = image::RgbaImage::from_raw(1024, 1024, pixels);
    save(
        directory,
        "minimap.png",
        picture.ok_or("the minimap is the wrong size")?,
    )
}

fn write_heightmap(directory: &Path, smf_path: &Path) -> Result<(), String> {
    let at = smf::locate_smf_heights(smf_path)?;
    let words = smf::read_smf_heights(smf_path, &at)?
        .as_chunks::<2>()
        .0
        .iter()
        .map(|w| u16::from_le_bytes(*w))
        .collect();
    let picture = image::ImageBuffer::<image::Luma<u16>, Vec<u16>>::from_raw(
        at.info.mapx as u32 + 1,
        at.info.mapy as u32 + 1,
        words,
    );
    save(
        directory,
        "heightmap.png",
        picture.ok_or("the heightmap is the wrong size")?,
    )
}

/// Write `features.txt` as `mapcompile` reads it, grouped by name as
/// `mapdecompile` writes it. The angle is the one the compiler stored as
/// `32767 - degrees / 360 * 65535`.
fn write_features(directory: &Path, smf_path: &Path) -> Result<(), String> {
    let mut features = smf::read_smf_features(smf_path)?;
    features.sort_by(|a, b| a.name.cmp(&b.name));
    let text: String = features
        .iter()
        .map(|f| {
            let degrees = (32767.0 - f64::from(f.rotation)) / 65535.0 * 360.0;
            format!("{} {:.6} {:.6} {:.6} {degrees:.6}\n", f.name, f.x, f.y, f.z)
        })
        .collect();
    project_files::write(directory, &directory.join("features.txt"), text)
}

/// Write what `take` asks for, ground picture aside, from `directory/mapfile`
/// into `directory`. The metal and grass maps are the caller's, which writes
/// them after `mapdecompile` too.
pub fn write_layers(
    directory: &Path,
    mapfile: &str,
    take: Take,
    cancel: &Cancel,
) -> Result<(), String> {
    let smf_path = directory.join(mapfile);
    write_minimap(directory, &smf_path)?;
    if take == Take::Minimap {
        return Ok(());
    }
    cancel.check()?;
    write_heightmap(directory, &smf_path)?;
    cancel.check()?;
    let (width, height, bytes) = smf::read_smf_types(&smf_path)?;
    let types = image::GrayImage::from_raw(width, height, bytes);
    save(
        directory,
        "typemap.png",
        types.ok_or("the map layer is the wrong size")?,
    )?;
    cancel.check()?;
    write_features(directory, &smf_path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::temp_dir;

    #[test]
    fn a_decompiled_ground_is_known_by_the_makefile_beside_it() {
        let dir = temp_dir("came-from-decompile");
        let (map, other) = (dir.join("map"), dir.join("other"));
        for folder in [&map.join(resize::FOLDER), &other] {
            std::fs::create_dir_all(folder).unwrap();
        }
        let ground = map.join("texture.png");
        assert!(!is_decompiled(&ground, &map));
        std::fs::write(map.join("Makefile"), "all:\n\tcc main.c\n").unwrap();
        assert!(!is_decompiled(&ground, &map));

        // As every version of `mapdecompile` writes it.
        let text = "a.smf: texture.png\n\tspringMapConvNG -t texture.png -h heightmap.png\n";
        std::fs::write(map.join("Makefile"), text).unwrap();
        assert!(is_decompiled(&ground, &other));
        // The picture that Map size wrote, and one from somewhere else.
        assert!(is_decompiled(
            &map.join(resize::FOLDER).join("ground.png"),
            &other
        ));
        assert!(is_decompiled(&other.join("texture.png"), &map));
        assert!(!is_decompiled(&other.join("texture.png"), &other));
    }
}
