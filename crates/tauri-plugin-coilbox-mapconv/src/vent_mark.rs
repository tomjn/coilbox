//! The mark stamped on the ground texture at each geothermal vent (issue
//! #6087), as PyMapConv paints one: one picture pixel for each texture pixel,
//! centred on the vent, pure white left out and the rest blended by alpha.

use std::path::{Path, PathBuf};

use image::{imageops, DynamicImage, ImageBuffer, Pixel, RgbaImage};
use serde::{Deserialize, Serialize};

use crate::sidecar::CompileOpts;

/// The stamped texture Compile writes, in the project's folder. The author's
/// own texture is never touched.
pub const WRITTEN_FILE: &str = "coilbox-texture.png";

/// The longest side of the picture sent to the 3D view. A vent mark is far
/// smaller, so only a picture that is probably the wrong file is scaled down.
const PREVIEW_MAX: u32 = 1024;

/// A vent's place in elmos, which are also the texture's pixels.
#[derive(Debug, Clone, Deserialize)]
pub struct Vent {
    pub x: f64,
    pub z: f64,
}

/// What Compile stamps.
#[derive(Debug, Clone, Deserialize)]
pub struct Stamp {
    /// The project's folder, which the stamped texture is written to.
    pub folder: String,
    /// The vent picture's path.
    pub picture: String,
    pub vents: Vec<Vent>,
}

/// The picture as the 3D view draws it.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    /// The picture's own size, which is the ground it covers in elmos.
    pub width: u32,
    pub height: u32,
    pub preview_width: u32,
    pub preview_height: u32,
    /// RGBA with the colour already multiplied by the alpha, the top row first.
    #[serde(skip)]
    pub pixels: Vec<u8>,
}

fn read(path: &Path) -> Result<DynamicImage, String> {
    crate::open_image(path).map_err(|e| format!("could not read {}: {e}", path.display()))
}

/// The picture with its pure white pixels made clear.
fn load_picture(path: &Path) -> Result<RgbaImage, String> {
    let mut picture = read(path)?.into_rgba8();
    for pixel in picture.pixels_mut() {
        if pixel.0[..3] == [255, 255, 255] {
            pixel.0 = [0; 4];
        }
    }
    Ok(picture)
}

/// Read the picture for the 3D view.
pub fn preview(path: &Path) -> Result<Preview, String> {
    let mut picture = load_picture(path)?;
    let (width, height) = picture.dimensions();
    // Multiplied before scaling, so a clear pixel adds no colour to its
    // neighbours.
    for pixel in picture.pixels_mut() {
        let alpha = u16::from(pixel[3]);
        for channel in 0..3 {
            pixel[channel] = ((u16::from(pixel[channel]) * alpha + 127) / 255) as u8;
        }
    }
    let longest = width.max(height);
    if longest > PREVIEW_MAX {
        let side = |n: u32| (n * PREVIEW_MAX / longest).max(1);
        picture = imageops::thumbnail(&picture, side(width), side(height));
    }
    Ok(Preview {
        width,
        height,
        preview_width: picture.width(),
        preview_height: picture.height(),
        pixels: picture.into_raw(),
    })
}

/// Blend `picture` onto `texture` with its centre on `vent`, leaving out what
/// falls outside. Only the colour changes, so a hole in the texture stays one.
fn stamp<P: Pixel<Subpixel = u8>>(
    texture: &mut ImageBuffer<P, Vec<u8>>,
    picture: &RgbaImage,
    vent: &Vent,
) {
    let left = (vent.x - f64::from(picture.width()) / 2.0).round() as i64;
    let top = (vent.z - f64::from(picture.height()) / 2.0).round() as i64;
    for (px, py, over) in picture.enumerate_pixels() {
        let alpha = u16::from(over[3]);
        let (Ok(x), Ok(y)) = (
            u32::try_from(left + i64::from(px)),
            u32::try_from(top + i64::from(py)),
        ) else {
            continue;
        };
        if alpha == 0 || x >= texture.width() || y >= texture.height() {
            continue;
        }
        let under = texture.get_pixel_mut(x, y).channels_mut();
        for channel in 0..3 {
            let mixed =
                u16::from(over[channel]) * alpha + u16::from(under[channel]) * (255 - alpha);
            under[channel] = ((mixed + 127) / 255) as u8;
        }
    }
}

/// Write [`WRITTEN_FILE`] from `source` and answer its path. The texture is
/// read and written once however many vents there are.
fn write(wanted: &Stamp, source: &Path) -> Result<PathBuf, String> {
    let folder = Path::new(&wanted.folder);
    coilbox_portable::refuse_read_only(folder)?;
    let path = folder.join(WRITTEN_FILE);
    let same = |p: &Path| std::fs::canonicalize(p).ok();
    if same(&path).is_some_and(|p| Some(p) == same(source)) {
        return Err(format!(
            "the main texture is {WRITTEN_FILE}, which the vent marks are written to. Choose your own texture."
        ));
    }
    let picture = load_picture(Path::new(&wanted.picture))?;
    let source = read(source)?;
    // Transparent pixels are holes in the ground, so they are written back.
    let texture = if source.color().has_alpha() {
        let mut texture = source.into_rgba8();
        for vent in &wanted.vents {
            stamp(&mut texture, &picture, vent);
        }
        DynamicImage::from(texture)
    } else {
        let mut texture = source.into_rgb8();
        for vent in &wanted.vents {
            stamp(&mut texture, &picture, vent);
        }
        DynamicImage::from(texture)
    };
    texture
        .save(&path)
        .map_err(|e| format!("could not write {}: {e}", path.display()))?;
    Ok(path)
}

/// The compile's options with the texture `mapcompile` is to read: the stamped
/// copy when there is a vent to mark, and the author's own file otherwise.
pub fn apply(
    mut opts: CompileOpts,
    wanted: Option<Stamp>,
    out_dir: &Path,
) -> Result<CompileOpts, String> {
    let Some(wanted) = wanted.filter(|w| !w.vents.is_empty()) else {
        return Ok(opts);
    };
    // `mapcompile` runs in `out_dir`, so a relative path starts there.
    let path = write(&wanted, &out_dir.join(&opts.maintexture))?;
    opts.maintexture = path.to_string_lossy().into_owned();
    Ok(opts)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sidecar::build_compile_args;
    use image::{Rgb, RgbImage, Rgba};

    const GREEN: [u8; 3] = [0, 255, 0];
    const RED: [u8; 3] = [255, 0, 0];

    fn folder(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "coilbox-mapconv-vent-mark-{}-{tag}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// A green 16 by 16 texture, and a 6 by 4 red picture in a white border.
    fn sources(dir: &Path) {
        RgbImage::from_pixel(16, 16, Rgb(GREEN))
            .save(dir.join("texture.png"))
            .unwrap();
        RgbImage::from_fn(6, 4, |x, y| {
            let border = x == 0 || y == 0 || x == 5 || y == 3;
            Rgb(if border { [255, 255, 255] } else { RED })
        })
        .save(dir.join("vent.png"))
        .unwrap();
    }

    fn opts() -> CompileOpts {
        serde_json::from_value(serde_json::json!({
            "maintexture": "texture.png",
            "outSuffix": "m",
        }))
        .unwrap()
    }

    fn wanted(dir: &Path, vents: &[(f64, f64)]) -> Stamp {
        Stamp {
            folder: dir.to_string_lossy().into_owned(),
            picture: dir.join("vent.png").to_string_lossy().into_owned(),
            vents: vents.iter().map(|&(x, z)| Vent { x, z }).collect(),
        }
    }

    fn dash_t(opts: &CompileOpts) -> String {
        let args = build_compile_args(opts);
        let at = args.iter().position(|a| a == "-t").expect("a -t flag");
        args[at + 1].clone()
    }

    fn red_pixels(image: &RgbImage) -> Vec<(u32, u32)> {
        image
            .enumerate_pixels()
            .filter(|(_, _, p)| p.0 == RED)
            .map(|(x, y, _)| (x, y))
            .collect()
    }

    #[test]
    fn the_mark_is_centred_on_each_vent_and_its_white_border_stays_green() {
        let dir = folder("centred");
        sources(&dir);
        let out = apply(opts(), Some(wanted(&dir, &[(8.0, 8.0)])), &dir).unwrap();
        assert_eq!(dash_t(&out), dir.join(WRITTEN_FILE).to_string_lossy());

        let written = image::open(dir.join(WRITTEN_FILE)).unwrap().into_rgb8();
        // The picture covers columns 5 to 10 and rows 6 to 9, its border white.
        let red: Vec<_> = (7..9).flat_map(|y| (6..10).map(move |x| (x, y))).collect();
        assert_eq!(red_pixels(&written), red);
        assert!(written.pixels().all(|p| p.0 == RED || p.0 == GREEN));
        let source = image::open(dir.join("texture.png")).unwrap().into_rgb8();
        assert!(source.pixels().all(|p| p.0 == GREEN));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_vent_at_the_edge_or_off_the_map_is_clipped() {
        let dir = folder("edge");
        sources(&dir);
        let vents = [(0.0, 0.0), (16.0, 16.0), (-40.0, 8.0), (40.0, 8.0)];
        apply(opts(), Some(wanted(&dir, &vents)), &dir).unwrap();
        let written = image::open(dir.join(WRITTEN_FILE)).unwrap().into_rgb8();
        assert_eq!(written.dimensions(), (16, 16));
        assert_eq!(red_pixels(&written), [(0, 0), (1, 0), (14, 15), (15, 15)]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn alpha_blends_the_mark_into_the_texture() {
        let mut texture = RgbImage::from_pixel(1, 1, Rgb(GREEN));
        let picture = RgbaImage::from_pixel(1, 1, Rgba([255, 0, 0, 51]));
        stamp(&mut texture, &picture, &Vent { x: 0.5, z: 0.5 });
        assert_eq!(texture.get_pixel(0, 0).0, [51, 204, 0]);
    }

    #[test]
    fn a_mark_over_a_clear_square_leaves_it_clear() {
        let dir = folder("clear");
        sources(&dir);
        let clear = |x: u32, y: u32| x < 8 && y < 8;
        RgbaImage::from_fn(16, 16, |x, y| {
            Rgba([0, 255, 0, if clear(x, y) { 0 } else { 255 }])
        })
        .save(dir.join("texture.png"))
        .unwrap();
        apply(opts(), Some(wanted(&dir, &[(8.0, 8.0)])), &dir).unwrap();
        let written = image::open(dir.join(WRITTEN_FILE)).unwrap().into_rgba8();
        for (x, y, pixel) in written.enumerate_pixels() {
            assert_eq!(pixel[3], if clear(x, y) { 0 } else { 255 }, "{x},{y}");
        }
        assert_eq!(written.get_pixel(8, 8).0, [255, 0, 0, 255]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn without_a_vent_the_authors_texture_is_compiled() {
        let dir = folder("none");
        sources(&dir);
        for given in [None, Some(wanted(&dir, &[]))] {
            let out = apply(opts(), given, &dir).unwrap();
            assert_eq!(dash_t(&out), "texture.png");
        }
        assert!(!dir.join(WRITTEN_FILE).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_stamped_copy_is_never_stamped_over_itself() {
        let dir = folder("itself");
        sources(&dir);
        std::fs::copy(dir.join("texture.png"), dir.join(WRITTEN_FILE)).unwrap();
        let mut given = opts();
        given.maintexture = WRITTEN_FILE.into();
        assert!(apply(given, Some(wanted(&dir, &[(8.0, 8.0)])), &dir).is_err());
        let kept = image::open(dir.join(WRITTEN_FILE)).unwrap().into_rgb8();
        assert!(kept.pixels().all(|p| p.0 == GREEN));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_preview_is_clear_where_the_picture_is_white() {
        let dir = folder("preview");
        sources(&dir);
        let seen = preview(&dir.join("vent.png")).unwrap();
        assert_eq!((seen.width, seen.height), (6, 4));
        assert_eq!((seen.preview_width, seen.preview_height), (6, 4));
        assert_eq!(seen.pixels[0..4], [0, 0, 0, 0]);
        // Row 1, column 1.
        assert_eq!(seen.pixels[28..32], [255, 0, 0, 255]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_picture_too_large_to_draw_is_scaled_for_the_view_only() {
        let dir = folder("large");
        RgbImage::from_pixel(2048, 512, Rgb(RED))
            .save(dir.join("large.png"))
            .unwrap();
        let seen = preview(&dir.join("large.png")).unwrap();
        assert_eq!((seen.width, seen.height), (2048, 512));
        assert_eq!((seen.preview_width, seen.preview_height), (1024, 256));
        assert_eq!(seen.pixels.len(), 1024 * 256 * 4);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
