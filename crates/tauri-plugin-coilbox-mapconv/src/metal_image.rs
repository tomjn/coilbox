//! The metal map written for `mapcompile` to take as `-m`: the one drawn from a
//! project's placed spots by `metalImage.ts`, or a colour image's red channel.

use std::path::{Path, PathBuf};

use serde::Deserialize;

use crate::archive::archive_root;
use crate::project_files;
use crate::sidecar::CompileOpts;

/// The metal map Compile writes, in the project's folder. The author's own
/// metal map file is never touched.
pub const WRITTEN_FILE: &str = "coilbox-metal.png";

/// A colour metal map's red channel, written in the output folder for
/// `mapcompile` to read, because it reads a colour image's brightness.
const RED_FILE: &str = "coilbox-metal-red.png";

/// The drawn metal map: one sample for each 16 elmos, north row first.
#[derive(Debug, Clone, Deserialize)]
pub struct Placed {
    /// The project's folder, which the image is written to.
    pub folder: String,
    pub width: u32,
    pub height: u32,
    /// The samples that hold metal, as `(y * width + x, byte)`. The rest are 0.
    pub cells: Vec<(u32, u8)>,
}

/// Write [`WRITTEN_FILE`] and answer its path. Refused in a read only content
/// folder.
///
/// The image is grey, so its red channel holds each sample's byte. Red alone
/// would not do: `mapcompile` reads a colour image's brightness, and compiles a
/// pure red 255 as 54.
fn write(placed: &Placed) -> Result<PathBuf, String> {
    let folder = Path::new(&placed.folder);
    coilbox_portable::refuse_read_only(folder)?;
    if placed.width == 0 || placed.height == 0 {
        return Err("the metal map needs a width and a height".into());
    }
    let mut image = image::GrayImage::new(placed.width, placed.height);
    for &(at, byte) in &placed.cells {
        let (x, y) = (at % placed.width, at / placed.width);
        if y >= placed.height {
            return Err("a metal sample lies outside the metal map".into());
        }
        image.put_pixel(x, y, image::Luma([byte]));
    }
    let path = folder.join(WRITTEN_FILE);
    project_files::save_picture(archive_root(folder), &path, image)?;
    Ok(path)
}

/// Write the red channel of a colour metal map as [`RED_FILE`] in `out_dir` and
/// answer its path. `None` leaves the author's file to be compiled: it is
/// already grey, or it cannot be read and `mapcompile` can say why.
fn write_red(source: &Path, out_dir: &Path) -> Result<Option<PathBuf>, String> {
    let Ok(image) = crate::open_image(source) else {
        return Ok(None);
    };
    if !image.color().has_color() {
        return Ok(None);
    }
    let rgb = image.into_rgb8();
    if rgb.pixels().all(|p| p[0] == p[1] && p[1] == p[2]) {
        return Ok(None);
    }
    let red = image::GrayImage::from_fn(rgb.width(), rgb.height(), |x, y| {
        image::Luma([rgb.get_pixel(x, y)[0]])
    });
    let path = out_dir.join(RED_FILE);
    project_files::save_picture(archive_root(out_dir), &path, red)?;
    Ok(Some(path))
}

/// The compile's options with the metal map `mapcompile` is to read. The placed
/// spots replace the author's file when there are any. Otherwise a colour file
/// is replaced by its red channel, which is what Coilbox shows as the metal.
pub fn apply(
    mut opts: CompileOpts,
    placed: Option<Placed>,
    out_dir: &Path,
) -> Result<CompileOpts, String> {
    let written = match (placed, &opts.metalmap) {
        (Some(placed), _) => Some(write(&placed)?),
        // `mapcompile` runs in `out_dir`, so a relative path starts there.
        (None, Some(source)) => write_red(&out_dir.join(source), out_dir)?,
        (None, None) => None,
    };
    if let Some(path) = written {
        opts.metalmap = Some(path.to_string_lossy().into_owned());
    }
    Ok(opts)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sidecar::build_compile_args;

    fn folder(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "coilbox-mapconv-metal-image-{}-{tag}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn opts() -> CompileOpts {
        serde_json::from_value(serde_json::json!({
            "maintexture": "/m/texture.png",
            "outSuffix": "m",
            "metalmap": "/m/metalmap.png",
        }))
        .unwrap()
    }

    fn dash_m(opts: &CompileOpts) -> String {
        let args = build_compile_args(opts);
        let at = args.iter().position(|a| a == "-m").expect("a -m flag");
        args[at + 1].clone()
    }

    #[test]
    fn placed_spots_are_compiled_from_coilbox_metal_png() {
        let dir = folder("on");
        let placed = Placed {
            folder: dir.to_string_lossy().into_owned(),
            width: 4,
            height: 2,
            cells: vec![(1, 200), (6, 17)],
        };
        let out = apply(opts(), Some(placed), &dir).unwrap();
        assert_eq!(dash_m(&out), dir.join(WRITTEN_FILE).to_string_lossy());

        let written = image::open(dir.join(WRITTEN_FILE)).unwrap().into_rgb8();
        assert_eq!(written.dimensions(), (4, 2));
        // Sample 1 is on the north row and sample 6 on the south one.
        assert_eq!(written.get_pixel(1, 0).0, [200, 200, 200]);
        assert_eq!(written.get_pixel(2, 1).0, [17, 17, 17]);
        assert_eq!(written.get_pixel(1, 1).0, [0, 0, 0]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn without_placed_spots_the_authors_file_is_compiled() {
        let out = apply(opts(), None, Path::new("/m")).unwrap();
        assert_eq!(dash_m(&out), "/m/metalmap.png");
    }

    #[test]
    fn a_colour_metal_map_is_compiled_from_its_red_channel() {
        let dir = folder("colour");
        image::RgbImage::from_fn(2, 1, |x, _| {
            image::Rgb([[255, 0, 0], [7, 7, 7]][x as usize])
        })
        .save(dir.join("metalmap.png"))
        .unwrap();
        let mut given = opts();
        // Relative to the output folder, which `mapcompile` runs in.
        given.metalmap = Some("metalmap.png".into());
        let out = apply(given, None, &dir).unwrap();
        assert_eq!(dash_m(&out), dir.join(RED_FILE).to_string_lossy());

        let written = image::open(dir.join(RED_FILE)).unwrap();
        assert_eq!(written.color(), image::ColorType::L8);
        assert_eq!(written.into_luma8().into_raw(), [255, 7]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_grey_metal_map_is_compiled_as_it_is() {
        let dir = folder("grey");
        image::GrayImage::new(2, 1)
            .save(dir.join("grey.png"))
            .unwrap();
        image::RgbImage::from_pixel(2, 1, image::Rgb([9, 9, 9]))
            .save(dir.join("rgb.png"))
            .unwrap();
        for file in ["grey.png", "rgb.png"] {
            let mut given = opts();
            given.metalmap = Some(file.into());
            assert_eq!(dash_m(&apply(given, None, &dir).unwrap()), file);
        }
        assert!(!dir.join(RED_FILE).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_sample_outside_the_map_writes_nothing() {
        let dir = folder("outside");
        let placed = Placed {
            folder: dir.to_string_lossy().into_owned(),
            width: 4,
            height: 2,
            cells: vec![(8, 1)],
        };
        assert!(apply(opts(), Some(placed), &dir).is_err());
        assert!(!dir.join(WRITTEN_FILE).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_where_the_metal_goes_is_replaced() {
        use crate::project_files::links::Outside;
        let dir = folder("links");
        let outside = Outside::new();
        outside.link(&dir, &[WRITTEN_FILE, RED_FILE]);
        let placed = Placed {
            folder: dir.to_string_lossy().into_owned(),
            width: 4,
            height: 2,
            cells: vec![],
        };
        apply(opts(), Some(placed), &dir).unwrap();
        image::RgbImage::from_pixel(2, 1, image::Rgb([255, 0, 0]))
            .save(dir.join("metalmap.png"))
            .unwrap();
        let mut given = opts();
        given.metalmap = Some("metalmap.png".into());
        apply(given, None, &dir).unwrap();
        outside.is_replaced(&dir, &[WRITTEN_FILE, RED_FILE]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
