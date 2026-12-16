//! The metal map drawn from a project's placed spots, written for `mapcompile`
//! to take as `-m`. The drawing is `metalImage.ts`'s. This writes it down.

use std::path::{Path, PathBuf};

use serde::Deserialize;

use crate::sidecar::CompileOpts;

/// The metal map Compile writes, in the project's folder. The author's own
/// metal map file is never touched.
pub const WRITTEN_FILE: &str = "coilbox-metal.png";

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
    image
        .save(&path)
        .map_err(|e| format!("could not write {}: {e}", path.display()))?;
    Ok(path)
}

/// The compile's options with the metal map taken from the placed spots. With
/// none drawn they are left as they are, naming the author's own file.
pub fn apply(mut opts: CompileOpts, placed: Option<Placed>) -> Result<CompileOpts, String> {
    if let Some(placed) = placed {
        opts.metalmap = Some(write(&placed)?.to_string_lossy().into_owned());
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
        let out = apply(opts(), Some(placed)).unwrap();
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
        let out = apply(opts(), None).unwrap();
        assert_eq!(dash_m(&out), "/m/metalmap.png");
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
        assert!(apply(opts(), Some(placed)).is_err());
        assert!(!dir.join(WRITTEN_FILE).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
