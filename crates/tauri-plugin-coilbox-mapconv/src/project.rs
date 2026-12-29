//! Starts a new mapping project: a folder named after the map, holding a copy of
//! the texture the map is painted with, a copy of its heightmap if there is one, and an
//! empty `maps/` folder to compile into, ready for the Compile page. The pictures of a blank project and
//! of generated land are written here rather than copied.

use crate::heightmap;
use crate::project_files;
use std::io::Write;
use std::path::{Path, PathBuf};

/// Ground picture pixels, and elmos, in one map size unit.
const UNIT_PIXELS: u32 = 512;
/// The middle of a 16-bit heightmap, so there is as much room to lower a blank
/// map's ground as to raise it.
const MIDDLE: u16 = 32768;
/// `mapcompile` holds the ground picture as RGBA and fails at 2^32 bytes of it,
/// which is this many pixels (issue #6533).
pub(crate) const TOO_MANY_PIXELS: u64 = 1 << 30;

/// Each side of a ground picture is a multiple of this many pixels.
const SIDE_PIXELS: u32 = 1024;
/// The folder that New project starts with, in the author's Documents. It is made with the
/// first project in it.
pub const PROJECTS_FOLDER: &str = "Coilbox maps";

#[derive(Debug, PartialEq)]
pub struct Created {
    pub folder: PathBuf,
    pub texture: PathBuf,
    pub heightmap: Option<PathBuf>,
}

/// Make `<parent>/<name>/maps` and copy `texture` into `<parent>/<name>` as
/// `texture.<ext>`, and `heightmap` as `heightmap.<ext>` if there is one.
///
/// The folder must not exist yet, so a project is never started on top of
/// someone's files.
pub fn create_project(
    parent: &Path,
    name: &str,
    texture: &Path,
    heightmap: Option<&Path>,
) -> Result<Created, String> {
    let texture_ext = extension(texture)?;
    let heightmap = heightmap
        .map(|path| extension(path).map(|ext| (path, ext)))
        .transpose()?;

    check_picture(texture)?;
    check_sides(texture)?;

    in_new_folder(parent, name, |folder| {
        let copy = |from: &Path, name: &str, ext: &str| {
            let dest = folder.join(format!("{name}.{ext}"));
            project_files::copy(folder, from, &dest)?;
            Ok::<_, String>(dest)
        };
        Ok(Created {
            folder: folder.to_path_buf(),
            texture: copy(texture, "texture", &texture_ext)?,
            heightmap: heightmap
                .map(|(path, ext)| copy(path, "heightmap", &ext))
                .transpose()?,
        })
    })
}

/// The extension of a file that is there, in small letters.
fn extension(file: &Path) -> Result<String, String> {
    if !file.is_file() {
        return Err(format!("{} is not there", file.display()));
    }
    file.extension()
        .and_then(|e| e.to_str())
        .map(str::to_lowercase)
        .ok_or_else(|| format!("{} has no file extension", file.display()))
}

/// Refuses a ground picture with a side that `mapcompile` does not take. One that cannot be
/// read is left for `mapcompile` to report.
fn check_sides(picture: &Path) -> Result<(), String> {
    let Ok((w, h)) = heightmap::dimensions(picture) else {
        return Ok(());
    };
    let whole = |side: u32| side > 0 && side.is_multiple_of(SIDE_PIXELS);
    if whole(w) && whole(h) {
        return Ok(());
    }
    Err(format!(
        "The ground picture is {w} × {h}px. Each side must be a multiple of {SIDE_PIXELS}px."
    ))
}

/// Whether `folder` is the one that New project starts with, not made yet.
pub(crate) fn is_new_projects_folder(folder: &Path) -> bool {
    folder
        .file_name()
        .is_some_and(|name| name == PROJECTS_FOLDER)
        && folder.symlink_metadata().is_err()
        && folder.parent().is_some_and(Path::is_dir)
}

/// Runs `write` on a new project folder, and removes the folder if it fails.
/// It is new, so nothing of the author's is in it, and a retry can use the name.
pub(crate) fn in_new_folder<T>(
    parent: &Path,
    name: &str,
    write: impl FnOnce(&Path) -> Result<T, String>,
) -> Result<T, String> {
    let first = is_new_projects_folder(parent);
    if first {
        std::fs::create_dir(parent)
            .map_err(|e| format!("could not create {}: {e}", parent.display()))?;
    }
    let made = new_project_folder(parent, name).and_then(|folder| {
        write(&folder).inspect_err(|_| {
            let _ = std::fs::remove_dir_all(&folder);
        })
    });
    if first && made.is_err() {
        // Only while it is empty.
        let _ = std::fs::remove_dir(parent);
    }
    made
}

/// Make `<parent>/<name>/maps`, which must not be there, and hand back `<parent>/<name>`.
#[expect(
    clippy::disallowed_methods,
    reason = "the author chose where, and the folder is new"
)]
fn new_project_folder(parent: &Path, name: &str) -> Result<PathBuf, String> {
    let name = name.trim();
    if name.is_empty() || name == "." || name == ".." || name.contains(['/', '\\']) {
        return Err(format!("{name:?} can't be used as a folder name"));
    }
    if !parent.is_dir() {
        return Err(format!("{} is not a folder", parent.display()));
    }
    let folder = parent.join(name);
    if folder.symlink_metadata().is_ok() {
        return Err(format!(
            "{} already exists. Pick another name or folder.",
            folder.display()
        ));
    }
    // The project compiles into its own `maps/`, beside the map's other files.
    let maps = folder.join("maps");
    std::fs::create_dir_all(&maps).map_err(|e| {
        let _ = std::fs::remove_dir_all(&folder);
        format!("could not create {}: {e}", maps.display())
    })?;
    Ok(folder)
}

/// Refuses a ground picture `mapcompile` cannot hold.
pub(crate) fn check_picture_size((w, h): (u32, u32)) -> Result<(), String> {
    if u64::from(w) * u64::from(h) < TOO_MANY_PIXELS {
        return Ok(());
    }
    Err(format!(
        "The ground picture is {w} × {h}px, which is too large to compile. It must have fewer than 1,073,741,824 pixels."
    ))
}

/// [`check_picture_size`] for the picture at `path`. One that cannot be read is
/// left for `mapcompile` to report.
pub fn check_picture(path: &Path) -> Result<(), String> {
    heightmap::dimensions(path).map_or(Ok(()), check_picture_size)
}

/// The ground picture's size in pixels for a map of `width` by `height` map
/// size units.
fn picture_size(width: u32, height: u32) -> Result<(u32, u32), String> {
    let side = |units: u32| {
        // `SIDE_PIXELS` is two units.
        if units < 2 || !units.is_multiple_of(2) {
            return Err(format!(
                "a map side of {units} is not an even number of at least 2"
            ));
        }
        // Too many units for 32 bits is too large a picture either way.
        Ok(units.saturating_mul(UNIT_PIXELS))
    };
    let size = (side(width)?, side(height)?);
    check_picture_size(size)?;
    Ok(size)
}

/// Bytes of 16-bit heights, one per 8 elmos, under a ground picture of `size`.
fn height_bytes((w, h): (u32, u32)) -> u64 {
    u64::from(w / 8 + 1) * u64::from(h / 8 + 1) * 2
}

/// A project whose pictures were written here.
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
    let (w, h) = picture_size(width, height)?;
    in_new_folder(parent, name, |folder| write_blank(folder, (w, h), colour))
}

fn write_blank(folder: &Path, (w, h): (u32, u32), colour: [u8; 3]) -> Result<Blank, String> {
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
        folder: folder.to_path_buf(),
        texture,
        heightmap,
    })
}

/// The generator's picture: `side` pixels square, RGBA row by row.
pub struct Picture<'a> {
    pub rgba: &'a [u8],
    pub side: u32,
}

/// Make a project for generated land (#6102): `heightmap.png`, 16-bit, from
/// `heights`, which are little-endian words one per 8 elmos, and `texture.png`,
/// the middle strip of `picture` scaled up to the map's size.
pub fn create_generated_project(
    parent: &Path,
    name: &str,
    width: u32,
    height: u32,
    heights: &[u8],
    picture: Picture,
) -> Result<Blank, String> {
    let (w, h) = picture_size(width, height)?;
    let (columns, rows) = (w / 8 + 1, h / 8 + 1);
    if heights.len() as u64 != height_bytes((w, h)) {
        return Err(format!(
            "the heightmap is not {columns} by {rows} 16-bit samples"
        ));
    }
    let side = picture.side as usize;
    if side < 2 || picture.rgba.len() != side * side * 4 {
        return Err("the ground picture is not the size it says it is".to_string());
    }
    in_new_folder(parent, name, |folder| {
        write_generated(folder, (width, height), heights, &picture)
    })
}

fn write_generated(
    folder: &Path,
    (width, height): (u32, u32),
    heights: &[u8],
    picture: &Picture,
) -> Result<Blank, String> {
    let (w, h) = picture_size(width, height)?;
    let (columns, rows) = (w / 8 + 1, h / 8 + 1);
    let side = picture.side as usize;
    let texture = folder.join("texture.png");
    let longer = f64::from(width.max(height));
    // Where pixel `i` of `of` falls in the picture, along a side that takes
    // `units` of the longer side's share of it: the two source pixels and how
    // far it is from the first to the second.
    let sample = |i: u32, of: u32, units: u32| {
        let share = f64::from(units) / longer;
        let at = ((1.0 - share) / 2.0 + (f64::from(i) + 0.5) / f64::from(of) * share)
            * (side - 1) as f64;
        let first = (at as usize).min(side - 2);
        (first, (at - first as f64) as f32)
    };
    let across: Vec<_> = (0..w).map(|x| sample(x, w, width)).collect();
    write_png(
        &texture,
        (w, h),
        png::ColorType::Rgb,
        png::BitDepth::Eight,
        |y, row| {
            let (top, down) = sample(y, h, height);
            for (pixel, &(left, over)) in row.as_chunks_mut::<3>().0.iter_mut().zip(&across) {
                let at = (top * side + left) * 4;
                let below = at + side * 4;
                for (c, out) in pixel.iter_mut().enumerate() {
                    let mix =
                        |a: u8, b: u8, t: f32| f32::from(a) + (f32::from(b) - f32::from(a)) * t;
                    let upper = mix(picture.rgba[at + c], picture.rgba[at + 4 + c], over);
                    let lower = mix(picture.rgba[below + c], picture.rgba[below + 4 + c], over);
                    *out = (upper + (lower - upper) * down).round() as u8;
                }
            }
            Ok(())
        },
    )?;

    let heightmap = folder.join("heightmap.png");
    write_png(
        &heightmap,
        (columns, rows),
        png::ColorType::Grayscale,
        png::BitDepth::Sixteen,
        |y, row| {
            let from = y as usize * row.len();
            // PNG holds a 16-bit sample high byte first.
            let words = heights[from..].as_chunks::<2>().0;
            for (out, word) in row.as_chunks_mut::<2>().0.iter_mut().zip(words) {
                *out = [word[1], word[0]];
            }
            Ok(())
        },
    )?;
    Ok(Blank {
        folder: folder.to_path_buf(),
        texture,
        heightmap,
    })
}

/// Write a PNG whose every pixel is `pixel`.
pub(crate) fn write_flat_png(
    path: &Path,
    size: (u32, u32),
    colour: png::ColorType,
    depth: png::BitDepth,
    pixel: &[u8],
) -> Result<(), String> {
    write_png(path, size, colour, depth, |_, row| {
        for out in row.chunks_exact_mut(pixel.len()) {
            out.copy_from_slice(pixel);
        }
        Ok(())
    })
}

/// An 8-bit RGB PNG whose every pixel is `pixel`.
pub(crate) fn flat_png(size: (u32, u32), pixel: [u8; 3]) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    encode_png(
        Path::new("a picture"),
        &mut bytes,
        size,
        png::ColorType::Rgb,
        png::BitDepth::Eight,
        |_, row| {
            row.as_chunks_mut::<3>().0.fill(pixel);
            Ok(())
        },
    )?;
    Ok(bytes)
}

/// Write a PNG a row at a time, each filled by `fill`, because a whole map's
/// ground picture may not fit in memory.
///
/// It is written beside `path` and takes its place when it is whole. A link at `path` is
/// replaced and never followed, because a project can come from a stranger.
pub(crate) fn write_png(
    path: &Path,
    size: (u32, u32),
    colour: png::ColorType,
    depth: png::BitDepth,
    fill: impl FnMut(u32, &mut [u8]) -> Result<(), String>,
) -> Result<(), String> {
    write_png_with(path, png::Compression::default(), size, colour, depth, fill)
}

/// [`write_png`] with another balance of time and file size.
pub(crate) fn write_png_with(
    path: &Path,
    compression: png::Compression,
    size: (u32, u32),
    colour: png::ColorType,
    depth: png::BitDepth,
    fill: impl FnMut(u32, &mut [u8]) -> Result<(), String>,
) -> Result<(), String> {
    let fail = |e: std::io::Error| format!("could not write {}: {e}", path.display());
    let (partial, file) = coilbox_portable::new_beside(path).map_err(fail)?;
    encode_png_with(path, file, compression, size, colour, depth, fill)
        .and_then(|()| std::fs::rename(&partial, path).map_err(fail))
        .inspect_err(|_| {
            let _ = std::fs::remove_file(&partial);
        })
}

/// The part of [`write_png`] that fills `file`. An error names `path`.
pub(crate) fn encode_png(
    path: &Path,
    file: impl Write,
    size: (u32, u32),
    colour: png::ColorType,
    depth: png::BitDepth,
    fill: impl FnMut(u32, &mut [u8]) -> Result<(), String>,
) -> Result<(), String> {
    let compression = png::Compression::default();
    encode_png_with(path, file, compression, size, colour, depth, fill)
}

fn encode_png_with(
    path: &Path,
    file: impl Write,
    compression: png::Compression,
    (width, height): (u32, u32),
    colour: png::ColorType,
    depth: png::BitDepth,
    mut fill: impl FnMut(u32, &mut [u8]) -> Result<(), String>,
) -> Result<(), String> {
    let fail = |e: &dyn std::fmt::Display| format!("could not write {}: {e}", path.display());
    // Kept here and flushed below: dropping it would lose a full disk's error.
    let mut out = std::io::BufWriter::new(file);
    let mut encoder = png::Encoder::new(&mut out, width, height);
    encoder.set_color(colour);
    encoder.set_depth(depth);
    encoder.set_compression(compression);
    let bytes = colour.samples()
        * if depth == png::BitDepth::Sixteen {
            2
        } else {
            1
        };
    let mut writer = encoder.write_header().map_err(|e| fail(&e))?;
    let mut stream = writer.stream_writer().map_err(|e| fail(&e))?;
    let mut row = Vec::new();
    let length = width as usize * bytes;
    row.try_reserve_exact(length)
        .map_err(|_| fail(&"not enough memory"))?;
    row.resize(length, 0);
    for y in 0..height {
        fill(y, &mut row)?;
        stream.write_all(&row).map_err(|e| fail(&e))?;
    }
    stream.finish().map_err(|e| fail(&e))?;
    writer.finish().map_err(|e| fail(&e))?;
    out.flush().map_err(|e| fail(&e))
}

#[cfg(test)]
pub(crate) mod tests {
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
        let made = create_project(&dir, " My Map ", &src, None).unwrap();
        assert_eq!(made.folder, dir.join("My Map"));
        assert_eq!(made.texture, dir.join("My Map/texture.png"));
        assert_eq!(std::fs::read(&made.texture).unwrap(), b"pixels");
    }

    #[test]
    fn a_project_has_a_maps_folder_to_compile_into() {
        let dir = temp_dir("maps");
        let src = dir.join("t.png");
        std::fs::write(&src, b"pixels").unwrap();
        let made = create_project(&dir, "Mapped", &src, None).unwrap();
        assert!(made.folder.join("maps").is_dir());
    }

    #[test]
    fn a_heightmap_is_copied_beside_the_texture() {
        let dir = temp_dir("heightmap");
        let texture = dir.join("t.png");
        let heights = dir.join("Hills.R16");
        std::fs::write(&texture, b"pixels").unwrap();
        std::fs::write(&heights, b"heights").unwrap();
        let made = create_project(&dir, "Hilly", &texture, Some(&heights)).unwrap();
        let copy = dir.join("Hilly/heightmap.r16");
        assert_eq!(made.heightmap.as_ref(), Some(&copy));
        assert_eq!(std::fs::read(&copy).unwrap(), b"heights");

        let gone = dir.join("gone.png");
        assert!(create_project(&dir, "Gone", &texture, Some(&gone)).is_err());
        assert!(!dir.join("Gone").exists());
    }

    #[test]
    fn a_picture_with_a_side_the_compiler_does_not_take_is_refused() {
        let dir = temp_dir("sides");
        let picture = dir.join("t.png");
        for (width, height, fits) in [
            (1024, 2048, true),
            (1000, 1000, false),
            (1024, 1536, false),
            (1025, 1024, false),
        ] {
            png_header(&picture, width, height);
            let name = format!("{width}x{height}");
            let made = create_project(&dir, &name, &picture, None);
            assert_eq!(made.is_ok(), fits, "{name}");
            assert_eq!(dir.join(&name).exists(), fits, "{name}");
        }
    }

    #[test]
    fn the_projects_folder_is_made_with_the_first_project_in_it() {
        let dir = temp_dir("projects");
        let parent = dir.join(PROJECTS_FOLDER);
        assert!(create_blank_project(&parent, "a/b", 2, 2, [0; 3]).is_err());
        assert!(
            !parent.exists(),
            "left behind by a project that was not made"
        );
        create_blank_project(&parent, "One", 2, 2, [0; 3]).unwrap();
        create_blank_project(&parent, "Two", 2, 2, [0; 3]).unwrap();
        assert!(create_blank_project(&parent, "Two", 2, 2, [0; 3]).is_err());
        assert_eq!(std::fs::read_dir(&parent).unwrap().count(), 2);

        // No other folder is made, and nothing above this one.
        assert!(create_blank_project(&dir.join("Other"), "One", 2, 2, [0; 3]).is_err());
        let deeper = dir.join("Other").join(PROJECTS_FOLDER);
        assert!(create_blank_project(&deeper, "One", 2, 2, [0; 3]).is_err());
        assert!(!dir.join("Other").exists());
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
    fn a_map_side_is_even_and_at_least_2() {
        for units in [2, 34, 66] {
            assert_eq!(picture_size(units, 2), Ok((units * 512, 1024)));
            assert_eq!(picture_size(2, units), Ok((1024, units * 512)));
        }
        // Wrapping 32 bits would make this a small picture.
        assert!(picture_size(1 << 23, 2).is_err());
        let dir = temp_dir("blank-sizes");
        for (width, height) in [(0, 2), (3, 2), (2, 0), (2, 5)] {
            assert!(create_blank_project(&dir, "Odd", width, height, [0; 3]).is_err());
            assert!(!dir.join("Odd").exists(), "{width}x{height}");
        }
    }

    #[test]
    fn a_map_the_compiler_cannot_hold_is_refused() {
        // SpringMapConvNG 1.4.4 compiles 64 by 62 and 64 by 48.
        for (width, height) in [(64, 62), (62, 64), (64, 48), (128, 30), (510, 8)] {
            assert!(picture_size(width, height).is_ok(), "{width}x{height}");
        }
        let dir = temp_dir("too-large");
        for (width, height) in [(64, 64), (128, 32), (66, 64), (u32::MAX - 1, u32::MAX - 1)] {
            let e = create_blank_project(&dir, "Huge", width, height, [0; 3]).unwrap_err();
            assert!(e.contains("too large to compile"), "{e}");
            assert!(!dir.join("Huge").exists());
        }
    }

    /// A PNG that says it is `width` by `height` and holds no pixels.
    pub(crate) fn png_header(path: &Path, width: u32, height: u32) {
        let file = std::fs::File::create(path).unwrap();
        let mut writer = png::Encoder::new(file, width, height)
            .write_header()
            .unwrap();
        writer.write_chunk(png::chunk::IDAT, &[]).unwrap();
    }

    #[test]
    fn a_picture_the_compiler_cannot_hold_is_refused() {
        let dir = temp_dir("too-large-picture");
        let huge = dir.join("huge.png");
        png_header(&huge, 32768, 32768);
        let e = create_project(&dir, "Huge", &huge, None).unwrap_err();
        assert_eq!(
            e,
            "The ground picture is 32768 × 32768px, which is too large to compile. It must have fewer than 1,073,741,824 pixels."
        );
        assert!(!dir.join("Huge").exists());

        let largest = dir.join("largest.png");
        png_header(&largest, 32768, 31744);
        assert_eq!(heightmap::dimensions(&largest).unwrap(), (32768, 31744));
        assert_eq!(check_picture(&largest), Ok(()));
        assert_eq!(check_picture(&dir.join("missing.png")), Ok(()));
    }

    #[test]
    fn a_byte_count_past_32_bits_is_right() {
        assert_eq!(height_bytes((1 << 19, 1 << 19)), 8_590_196_738);
    }

    #[cfg(unix)]
    #[test]
    fn a_project_that_cannot_be_written_leaves_no_folder() {
        use std::os::unix::fs::PermissionsExt;
        let dir = temp_dir("unreadable");
        let src = dir.join("t.png");
        std::fs::write(&src, b"pixels").unwrap();
        std::fs::set_permissions(&src, std::fs::Permissions::from_mode(0o000)).unwrap();
        assert!(create_project(&dir, "Half", &src, None).is_err());
        assert!(!dir.join("Half").exists());
    }

    #[test]
    fn generated_land_is_its_heights_and_the_middle_of_its_picture() {
        let dir = temp_dir("generated");
        // A square picture whose top and bottom quarters are red.
        let side = 16;
        let rgba: Vec<u8> = (0..side * side)
            .flat_map(|i| match i / side {
                4..=11 => [0, 200, 0, 255],
                _ => [200, 0, 0, 255],
            })
            .collect();
        let heights: Vec<u8> = (0..513u32 * 257)
            .flat_map(|i| (i as u16).to_le_bytes())
            .collect();
        let picture = Picture { rgba: &rgba, side };
        let made = create_generated_project(&dir, "Land", 8, 4, &heights, picture).unwrap();
        assert!(made.folder.join("maps").is_dir());

        let texture = image::open(&made.texture).unwrap().into_rgb8();
        assert_eq!(texture.dimensions(), (4096, 2048));
        assert_eq!(texture.get_pixel(2000, 1024).0, [0, 200, 0]);

        let heightmap = image::open(&made.heightmap).unwrap();
        assert_eq!(heightmap.color(), image::ColorType::L16);
        let heightmap = heightmap.into_luma16();
        assert_eq!(heightmap.dimensions(), (513, 257));
        assert_eq!(heightmap.get_pixel(3, 2).0, [2 * 513 + 3]);
    }

    #[test]
    fn generated_land_of_the_wrong_size_makes_nothing() {
        let dir = temp_dir("generated-wrong");
        let rgba = [0; 16];
        let picture = Picture {
            rgba: &rgba,
            side: 2,
        };
        assert!(create_generated_project(&dir, "Short", 2, 2, &[0; 4], picture).is_err());
        assert!(!dir.join("Short").exists());
    }

    #[test]
    fn an_existing_folder_is_left_alone() {
        let dir = temp_dir("exists");
        let src = dir.join("t.png");
        std::fs::write(&src, b"pixels").unwrap();
        std::fs::create_dir(dir.join("taken")).unwrap();
        assert!(create_project(&dir, "taken", &src, None).is_err());
        assert!(!dir.join("taken/texture.png").exists());
    }

    #[test]
    fn a_name_cannot_reach_outside_the_parent() {
        let dir = temp_dir("names");
        let src = dir.join("t.png");
        std::fs::write(&src, b"pixels").unwrap();
        for bad in ["", "  ", ".", "..", "a/b", "a\\b"] {
            assert!(create_project(&dir, bad, &src, None).is_err(), "{bad:?}");
        }
    }
}
