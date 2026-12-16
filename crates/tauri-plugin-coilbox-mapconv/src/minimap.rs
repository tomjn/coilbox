//! The minimap made from the texture when no Minimap file is chosen (issue
//! #6147). Without `-minimap` the bundled `mapcompile` writes an empty one,
//! which shows as all black.

use std::path::Path;

use crate::sidecar::CompileOpts;

/// The minimap Compile writes, in the output folder.
pub const WRITTEN_FILE: &str = "coilbox-minimap.png";

/// The side of every Spring minimap.
const SIDE: u32 = 1024;

/// The compile's options with a minimap for `mapcompile` to read: the author's
/// own file when one is chosen, and otherwise the texture scaled down. Run this
/// after anything that changes the texture, so the minimap shows it too.
pub fn apply(mut opts: CompileOpts, out_dir: &Path) -> Result<CompileOpts, String> {
    if opts.minimap.is_some() {
        return Ok(opts);
    }
    // `mapcompile` runs in `out_dir`, so a relative path starts there.
    let source = out_dir.join(&opts.maintexture);
    let path = out_dir.join(WRITTEN_FILE);
    let same = |p: &Path| std::fs::canonicalize(p).ok();
    if same(&path).is_some_and(|p| Some(p) == same(&source)) {
        return Err(format!(
            "the main texture is {WRITTEN_FILE}, which the minimap is written to. Choose your own texture."
        ));
    }
    let texture = crate::open_image(&source)
        .map_err(|e| format!("could not read {}: {e}", source.display()))?;
    texture
        .thumbnail_exact(SIDE, SIDE)
        .into_rgb8()
        .save(&path)
        .map_err(|e| format!("could not write {}: {e}", path.display()))?;
    opts.minimap = Some(path.to_string_lossy().into_owned());
    Ok(opts)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgb, RgbImage};
    use std::path::PathBuf;

    fn folder(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "coilbox-mapconv-minimap-{}-{tag}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn opts(texture: &str, minimap: Option<&str>) -> CompileOpts {
        serde_json::from_value(serde_json::json!({
            "maintexture": texture,
            "minimap": minimap,
            "outSuffix": "m",
        }))
        .unwrap()
    }

    #[test]
    fn the_texture_is_scaled_to_a_1024_square_minimap() {
        let dir = folder("scaled");
        // Twice as wide as it is high, with a colour in each quarter.
        let colour = |east: bool, south: bool| {
            Rgb([
                if east { 200 } else { 10 },
                if south { 200 } else { 10 },
                90,
            ])
        };
        RgbImage::from_fn(2048, 1024, |x, y| colour(x >= 1024, y >= 512))
            .save(dir.join("texture.png"))
            .unwrap();

        let out = apply(opts("texture.png", None), &dir).unwrap();
        let path = dir.join(WRITTEN_FILE);
        assert_eq!(out.minimap.as_deref(), path.to_str());
        let made = image::open(path).unwrap().into_rgb8();
        assert_eq!(made.dimensions(), (1024, 1024));
        for (x, y) in [(256, 256), (768, 256), (256, 768), (768, 768)] {
            assert_eq!(*made.get_pixel(x, y), colour(x > 512, y > 512), "{x},{y}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_chosen_minimap_is_compiled_as_it_is() {
        let dir = folder("chosen");
        let out = apply(opts("texture.png", Some("mine.png")), &dir).unwrap();
        assert_eq!(out.minimap.as_deref(), Some("mine.png"));
        assert!(!dir.join(WRITTEN_FILE).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_texture_that_cannot_be_read_stops_the_compile() {
        let dir = folder("unreadable");
        let error = apply(opts("missing.png", None), &dir).unwrap_err();
        assert!(error.contains("missing.png"), "{error}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_authors_texture_is_never_written_over() {
        let dir = folder("itself");
        RgbImage::from_pixel(2048, 2048, Rgb([0, 255, 0]))
            .save(dir.join(WRITTEN_FILE))
            .unwrap();
        assert!(apply(opts(WRITTEN_FILE, None), &dir).is_err());
        let kept = image::open(dir.join(WRITTEN_FILE)).unwrap();
        assert_eq!(kept.into_rgb8().dimensions(), (2048, 2048));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
