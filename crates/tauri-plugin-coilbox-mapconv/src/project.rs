//! Starts a new mapping project: a folder named after the map, holding a copy of
//! the texture the map is painted with and an empty `maps/` folder to compile
//! into, ready for the Compile page. A blank project's two pictures are
//! written here rather than copied.

use std::io::Write;
use std::path::{Path, PathBuf};

/// Ground picture pixels, and elmos, in one map size unit.
const UNIT_PIXELS: u32 = 512;
/// The widest or longest blank map offered, in map size units.
const MAX_UNITS: u32 = 32;
/// The middle of a 16-bit heightmap, so there is as much room to lower a blank
/// map's ground as to raise it.
const MIDDLE: u16 = 32768;

#[derive(Debug, PartialEq)]
pub struct Created {
    pub folder: PathBuf,
    pub texture: PathBuf,
}

/// Make `<parent>/<name>/maps` and copy `texture` into `<parent>/<name>` as
/// `texture.<ext>`.
///
/// The folder must not exist yet, so a project is never started on top of
/// someone's files.
pub fn create_project(parent: &Path, name: &str, texture: &Path) -> Result<Created, String> {
    if !texture.is_file() {
        return Err(format!("{} is not there", texture.display()));
    }
    let ext = texture
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_lowercase)
        .ok_or_else(|| format!("{} has no file extension", texture.display()))?;

    let folder = new_project_folder(parent, name)?;
    let dest = folder.join(format!("texture.{ext}"));
    std::fs::copy(texture, &dest)
        .map_err(|e| format!("could not copy the texture into {}: {e}", folder.display()))?;
    Ok(Created {
        folder,
        texture: dest,
    })
}

/// Make `<parent>/<name>/maps` and hand back `<parent>/<name>`.
fn new_project_folder(parent: &Path, name: &str) -> Result<PathBuf, String> {
    let name = name.trim();
    if name.is_empty() || name == "." || name == ".." || name.contains(['/', '\\']) {
        return Err(format!("{name:?} can't be used as a folder name"));
    }
    if !parent.is_dir() {
        return Err(format!("{} is not a folder", parent.display()));
    }
    let folder = parent.join(name);
    if folder.exists() {
        return Err(format!(
            "{} already exists. Pick another name or folder.",
            folder.display()
        ));
    }
    // The project compiles into its own `maps/`, beside the map's other files.
    let maps = folder.join("maps");
    std::fs::create_dir_all(&maps)
        .map_err(|e| format!("could not create {}: {e}", maps.display()))?;
    Ok(folder)
}

#[derive(Debug, PartialEq)]
pub struct Blank {
    pub folder: PathBuf,
    pub texture: PathBuf,
    pub heightmap: PathBuf,
}

/// Make a project for a flat map in one colour: `texture.png`, `width` by
/// `height` map size units, and a level 16-bit `heightmap.png` to match.
pub fn create_blank_project(
    parent: &Path,
    name: &str,
    width: u32,
    height: u32,
    colour: [u8; 3],
) -> Result<Blank, String> {
    for side in [width, height] {
        // A ground picture's side is a multiple of 1024px, which is two units.
        if !(2..=MAX_UNITS).contains(&side) || side % 2 != 0 {
            return Err(format!(
                "a map side of {side} is not an even number from 2 to {MAX_UNITS}"
            ));
        }
    }
    let folder = new_project_folder(parent, name)?;
    let (w, h) = (width * UNIT_PIXELS, height * UNIT_PIXELS);
    let texture = folder.join("texture.png");
    write_flat_png(
        &texture,
        (w, h),
        png::ColorType::Rgb,
        png::BitDepth::Eight,
        &colour,
    )?;
    let heightmap = folder.join("heightmap.png");
    write_flat_png(
        &heightmap,
        (w / 8 + 1, h / 8 + 1),
        png::ColorType::Grayscale,
        png::BitDepth::Sixteen,
        &MIDDLE.to_be_bytes(),
    )?;
    Ok(Blank {
        folder,
        texture,
        heightmap,
    })
}

/// Write a PNG whose every pixel is `pixel`, a row at a time: a 32 by 32 map's
/// ground picture is 16384px square.
fn write_flat_png(
    path: &Path,
    (width, height): (u32, u32),
    colour: png::ColorType,
    depth: png::BitDepth,
    pixel: &[u8],
) -> Result<(), String> {
    let fail = |e: &dyn std::fmt::Display| format!("could not write {}: {e}", path.display());
    let file = std::fs::File::create(path).map_err(|e| fail(&e))?;
    let mut encoder = png::Encoder::new(std::io::BufWriter::new(file), width, height);
    encoder.set_color(colour);
    encoder.set_depth(depth);
    let mut writer = encoder.write_header().map_err(|e| fail(&e))?;
    let mut stream = writer.stream_writer().map_err(|e| fail(&e))?;
    let row = pixel.repeat(width as usize);
    for _ in 0..height {
        stream.write_all(&row).map_err(|e| fail(&e))?;
    }
    stream.finish().map_err(|e| fail(&e))?;
    writer.finish().map_err(|e| fail(&e))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "coilbox-mapconv-project-{}-{tag}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_project_is_a_folder_holding_the_texture() {
        let dir = temp_dir("new");
        let src = dir.join("Painted.PNG");
        std::fs::write(&src, b"pixels").unwrap();
        let made = create_project(&dir, " My Map ", &src).unwrap();
        assert_eq!(made.folder, dir.join("My Map"));
        assert_eq!(made.texture, dir.join("My Map/texture.png"));
        assert_eq!(std::fs::read(&made.texture).unwrap(), b"pixels");
    }

    #[test]
    fn a_project_has_a_maps_folder_to_compile_into() {
        let dir = temp_dir("maps");
        let src = dir.join("t.png");
        std::fs::write(&src, b"pixels").unwrap();
        let made = create_project(&dir, "Mapped", &src).unwrap();
        assert!(made.folder.join("maps").is_dir());
    }

    #[test]
    fn a_blank_map_is_a_flat_picture_and_a_level_heightmap() {
        for (width, height, picture, ground) in [
            (2, 2, (1024, 1024), (129, 129)),
            (4, 2, (2048, 1024), (257, 129)),
        ] {
            let dir = temp_dir(&format!("blank-{width}x{height}"));
            let made = create_blank_project(&dir, "Flat", width, height, [10, 20, 30]).unwrap();
            assert!(made.folder.join("maps").is_dir());
            assert_eq!(made.texture, dir.join("Flat/texture.png"));
            assert_eq!(made.heightmap, dir.join("Flat/heightmap.png"));

            let texture = image::open(&made.texture).unwrap().into_rgb8();
            assert_eq!(texture.dimensions(), picture);
            assert!(texture.pixels().all(|p| p.0 == [10, 20, 30]));

            let heightmap = image::open(&made.heightmap).unwrap();
            assert_eq!(heightmap.color(), image::ColorType::L16);
            let heightmap = heightmap.into_luma16();
            assert_eq!(heightmap.dimensions(), ground);
            assert!(heightmap.pixels().all(|p| p.0 == [MIDDLE]));
        }
    }

    #[test]
    fn a_blank_map_leaves_an_existing_folder_alone() {
        let dir = temp_dir("blank-exists");
        std::fs::create_dir(dir.join("taken")).unwrap();
        assert!(create_blank_project(&dir, "taken", 2, 2, [0; 3]).is_err());
        assert_eq!(std::fs::read_dir(dir.join("taken")).unwrap().count(), 0);
    }

    #[test]
    fn a_blank_map_side_is_even_and_from_2_to_32() {
        let dir = temp_dir("blank-sizes");
        for (width, height) in [(0, 2), (3, 2), (2, 34), (2, 5)] {
            assert!(create_blank_project(&dir, "Odd", width, height, [0; 3]).is_err());
            assert!(!dir.join("Odd").exists(), "{width}x{height}");
        }
    }

    #[test]
    fn an_existing_folder_is_left_alone() {
        let dir = temp_dir("exists");
        let src = dir.join("t.png");
        std::fs::write(&src, b"pixels").unwrap();
        std::fs::create_dir(dir.join("taken")).unwrap();
        assert!(create_project(&dir, "taken", &src).is_err());
        assert!(!dir.join("taken/texture.png").exists());
    }

    #[test]
    fn a_name_cannot_reach_outside_the_parent() {
        let dir = temp_dir("names");
        let src = dir.join("t.png");
        std::fs::write(&src, b"pixels").unwrap();
        for bad in ["", "  ", ".", "..", "a/b", "a\\b"] {
            assert!(create_project(&dir, bad, &src).is_err(), "{bad:?}");
        }
    }
}
