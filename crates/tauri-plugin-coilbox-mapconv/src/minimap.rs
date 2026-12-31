//! The minimap made from the texture when no Minimap file is chosen (issue
//! #6147). Without `-minimap` the bundled `mapcompile` writes an empty one,
//! which shows as all black.
//!
//! Also the minimap drawn from the 3D view, and the two lobby pictures written
//! beside a compiled map (issue #6092).

use std::path::{Path, PathBuf};

use image::ImageFormat;

use crate::archive::archive_root;
use crate::ground_picture::Ground;
use crate::project_files;
use crate::room_ground::{self, Rooms};
use crate::sidecar::CompileOpts;

/// The minimap Compile writes, in the output folder.
pub const WRITTEN_FILE: &str = "coilbox-minimap.png";

/// The minimap drawn from the 3D view, in the project's folder. Not
/// [`WRITTEN_FILE`], which a compile with no Minimap file writes over, and the
/// project's folder can be the output folder.
pub const RENDERED_FILE: &str = "coilbox-minimap-3d.png";

/// The side of every Spring minimap.
const SIDE: u32 = 1024;

/// The side of the small lobby picture, as PyMapConv writes it.
const SMALL_SIDE: u32 = 128;

/// Save the picture the 3D view drew as `<folder>/coilbox-minimap-3d.png`.
pub fn write_rendered(folder: &Path, png: &[u8]) -> Result<PathBuf, String> {
    let picture = image::load_from_memory_with_format(png, ImageFormat::Png)
        .map_err(|e| format!("the picture of the 3D view could not be read: {e}"))?;
    if (picture.width(), picture.height()) != (SIDE, SIDE) {
        return Err(format!(
            "the picture of the 3D view is {} by {}, not {SIDE} by {SIDE}",
            picture.width(),
            picture.height()
        ));
    }
    let path = folder.join(RENDERED_FILE);
    project_files::save_picture(archive_root(folder), &path, picture.into_rgb8())?;
    Ok(path)
}

fn same_file(a: &Path, b: &Path) -> bool {
    matches!(
        (std::fs::canonicalize(a), std::fs::canonicalize(b)),
        (Ok(a), Ok(b)) if a == b
    )
}

/// `<name>.jpg` and `<name>.png` in the output folder, with their sides.
fn lobby_paths(opts: &CompileOpts, out_dir: &Path) -> [(PathBuf, u32); 2] {
    let name = &opts.out_suffix;
    [
        (out_dir.join(format!("{name}.jpg")), SIDE),
        (out_dir.join(format!("{name}.png")), SMALL_SIDE),
    ]
}

/// Refuse a compile whose lobby pictures would be written over one of its own
/// source files. The `.jpg` may be the minimap itself, which is left as it is.
pub fn check_lobby_pictures(opts: &CompileOpts, out_dir: &Path) -> Result<(), String> {
    let [(jpg, _), (png, _)] = lobby_paths(opts, out_dir);
    let others = [
        Some(&opts.maintexture),
        opts.heightmap.as_ref(),
        opts.metalmap.as_ref(),
        opts.typemap.as_ref(),
        opts.vegmap.as_ref(),
        opts.shinemap.as_ref(),
        opts.features.as_ref(),
        opts.mip1.as_ref(),
        opts.mip2.as_ref(),
        opts.mip3.as_ref(),
    ];
    for (path, minimap) in [(&jpg, None), (&png, opts.minimap.as_ref())] {
        let mut sources = others.iter().flatten().copied().chain(minimap);
        if sources.any(|s| same_file(&out_dir.join(s), path)) {
            let file = path.file_name().unwrap_or_default().to_string_lossy();
            return Err(format!(
                "{file} is one of your source files, and a lobby picture is written there. Change the output name."
            ));
        }
    }
    Ok(())
}

/// Write the two pictures a lobby shows before a map is downloaded, from the
/// minimap the compile used: `<name>.jpg` at 1024 square and `<name>.png` at
/// 128 square. They sit beside the map and are not packed.
pub fn write_lobby_pictures(opts: &CompileOpts, out_dir: &Path) -> Result<(), String> {
    let Some(minimap) = &opts.minimap else {
        return Ok(());
    };
    let source = out_dir.join(minimap);
    let picture = crate::open_image(&source)
        .map_err(|e| format!("could not read {}: {e}", source.display()))?;
    for (path, side) in lobby_paths(opts, out_dir) {
        if same_file(&path, &source) {
            continue;
        }
        let small = picture.thumbnail_exact(side, side).into_rgb8();
        project_files::save_picture(archive_root(out_dir), &path, small)?;
    }
    Ok(())
}

/// The compile's options with a minimap for `mapcompile` to read: the author's
/// own file when one is chosen, and otherwise the texture scaled down. Run this
/// after anything that changes the texture, so the minimap shows it too. `ground` is what the
/// texture holds, for one that is in memory already.
pub fn apply(
    mut opts: CompileOpts,
    ground: Option<&Ground>,
    rooms: Option<&Rooms>,
    out_dir: &Path,
) -> Result<CompileOpts, String> {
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
    let small = match ground {
        Some(ground) => {
            let mut small = ground.thumbnail(SIDE, SIDE);
            if let Some(rooms) = rooms.filter(|rooms| !rooms.is_empty()) {
                room_ground::draw_on_minimap(rooms, ground.size, &mut small);
            }
            small
        }
        None => crate::open_image(&source)
            .map_err(|e| format!("could not read {}: {e}", source.display()))?
            .thumbnail_exact(SIDE, SIDE)
            .into_rgb8(),
    };
    project_files::save_picture(archive_root(out_dir), &path, small)?;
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

        let out = apply(opts("texture.png", None), None, None, &dir).unwrap();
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
        let out = apply(opts("texture.png", Some("mine.png")), None, None, &dir).unwrap();
        assert_eq!(out.minimap.as_deref(), Some("mine.png"));
        assert!(!dir.join(WRITTEN_FILE).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_texture_that_cannot_be_read_stops_the_compile() {
        let dir = folder("unreadable");
        let error = apply(opts("missing.png", None), None, None, &dir).unwrap_err();
        assert!(error.contains("missing.png"), "{error}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_two_lobby_pictures_are_written_at_their_sizes() {
        let dir = folder("lobby");
        RgbImage::from_pixel(512, 256, Rgb([0, 200, 0]))
            .save(dir.join("mine.png"))
            .unwrap();
        let opts = opts("texture.png", Some("mine.png"));
        check_lobby_pictures(&opts, &dir).unwrap();
        write_lobby_pictures(&opts, &dir).unwrap();
        for (name, side) in [("m.jpg", 1024), ("m.png", 128)] {
            let made = image::open(dir.join(name)).unwrap().into_rgb8();
            assert_eq!(made.dimensions(), (side, side), "{name}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn with_no_minimap_chosen_the_lobby_pictures_show_the_texture() {
        let dir = folder("lobby-default");
        RgbImage::from_pixel(2048, 1024, Rgb([0, 0, 250]))
            .save(dir.join("texture.png"))
            .unwrap();
        let opts = apply(opts("texture.png", None), None, None, &dir).unwrap();
        write_lobby_pictures(&opts, &dir).unwrap();
        let small = image::open(dir.join("m.png")).unwrap().into_rgb8();
        assert_eq!(*small.get_pixel(64, 64), Rgb([0, 0, 250]));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_lobby_picture_is_never_written_over_a_source_file() {
        let dir = folder("lobby-source");
        for name in ["m.png", "m.jpg"] {
            RgbImage::from_pixel(8, 8, Rgb([1, 2, 3]))
                .save(dir.join(name))
                .unwrap();
            assert!(check_lobby_pictures(&opts(name, None), &dir).is_err());
        }
        assert!(check_lobby_pictures(&opts("t.png", Some("m.png")), &dir).is_err());
        // A minimap that is already `<name>.jpg` stays as it is.
        let opts = opts("t.png", Some("m.jpg"));
        check_lobby_pictures(&opts, &dir).unwrap();
        let before = std::fs::read(dir.join("m.jpg")).unwrap();
        write_lobby_pictures(&opts, &dir).unwrap();
        assert_eq!(std::fs::read(dir.join("m.jpg")).unwrap(), before);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_rendered_minimap_is_saved_only_at_1024_square() {
        let dir = folder("rendered");
        let png = |side| {
            let mut bytes = std::io::Cursor::new(Vec::new());
            RgbImage::from_pixel(side, side, Rgb([9, 9, 9]))
                .write_to(&mut bytes, ImageFormat::Png)
                .unwrap();
            bytes.into_inner()
        };
        assert!(write_rendered(&dir, &png(512)).is_err());
        assert!(!dir.join(RENDERED_FILE).exists());
        assert_eq!(
            write_rendered(&dir, &png(1024)).unwrap(),
            dir.join(RENDERED_FILE)
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_authors_texture_is_never_written_over() {
        let dir = folder("itself");
        RgbImage::from_pixel(2048, 2048, Rgb([0, 255, 0]))
            .save(dir.join(WRITTEN_FILE))
            .unwrap();
        assert!(apply(opts(WRITTEN_FILE, None), None, None, &dir).is_err());
        let kept = image::open(dir.join(WRITTEN_FILE)).unwrap();
        assert_eq!(kept.into_rgb8().dimensions(), (2048, 2048));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_where_a_minimap_or_lobby_picture_goes_is_replaced() {
        use crate::project_files::links::Outside;
        let dir = folder("links");
        let picture = RgbImage::from_pixel(1024, 1024, Rgb([9, 9, 9]));
        picture.save(dir.join("texture.png")).unwrap();
        let names = [WRITTEN_FILE, RENDERED_FILE, "m.jpg", "m.png"];
        let outside = Outside::new();
        outside.link(&dir, &names);
        write_rendered(&dir, &std::fs::read(dir.join("texture.png")).unwrap()).unwrap();
        let opts = apply(opts("texture.png", None), None, None, &dir).unwrap();
        write_lobby_pictures(&opts, &dir).unwrap();
        outside.is_replaced(&dir, &names);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
