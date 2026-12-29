//! The holes of a transparent ground texture, carried into the mip textures the
//! author supplies (issue #6478). `mapcompile` shrinks a level it is not given
//! from the one above, holes and all, but takes a given one as it is, so an
//! opaque file would fill the holes when the camera is far away.

use std::path::Path;

use image::{imageops, GrayImage, Luma};

use crate::archive::archive_root;
use crate::ground_picture::{Ground, SOLID};
use crate::project_files;
use crate::sidecar::CompileOpts;

/// The next level's holes, by the rule `mapcompile` shrinks a level with: a
/// pixel is solid when at least two of the four above it are.
fn halve(mask: &GrayImage) -> GrayImage {
    GrayImage::from_fn(mask.width() / 2, mask.height() / 2, |x, y| {
        let solid = [(0, 0), (1, 0), (0, 1), (1, 1)]
            .iter()
            .filter(|(dx, dy)| mask.get_pixel(x * 2 + dx, y * 2 + dy)[0] >= SOLID)
            .count();
        Luma([if solid < 2 { 0 } else { 255 }])
    })
}

/// The holes of the ground picture at `texture`, or `None` when it has none.
pub(crate) fn read(texture: &Path) -> Option<GrayImage> {
    // A format only `mapcompile` can read is left for it to read.
    let picture = crate::open_image(texture).ok()?;
    // A `Ground` would be a copy of one that has other than 8 bits of each colour.
    let can_have_holes = picture.color().has_alpha();
    can_have_holes
        .then(|| holes(&Ground::new(picture)))
        .flatten()
}

/// The holes of a ground picture, or `None` when it has none. A texture clear everywhere has an
/// unused alpha channel, which `mapcompile` reads as solid.
pub(crate) fn holes(ground: &Ground) -> Option<GrayImage> {
    if ground.channels != 4 {
        return None;
    }
    let solid = |pixel: &[u8; 4]| if pixel[3] < SOLID { 0 } else { 255 };
    let mask: Vec<u8> = ground.pixels.as_chunks::<4>().0.iter().map(solid).collect();
    let mask = mask.contains(&0).then_some(mask)?;
    GrayImage::from_raw(ground.size.0, ground.size.1, mask)
}

/// Whether the author supplies any mip texture.
pub(crate) fn has_mips(opts: &CompileOpts) -> bool {
    opts.mip1.is_some() || opts.mip2.is_some() || opts.mip3.is_some()
}

/// The compile's options with each supplied mip texture replaced by a copy in
/// `out_dir` that has the main texture's `holes`. The author's files are kept.
pub fn apply(
    mut opts: CompileOpts,
    holes: Option<GrayImage>,
    out_dir: &Path,
) -> Result<CompileOpts, String> {
    let mut mips = [&mut opts.mip1, &mut opts.mip2, &mut opts.mip3];
    let Some(mut mask) = holes else {
        return Ok(opts);
    };
    for (level, mip) in (1..).zip(&mut mips) {
        mask = halve(&mask);
        let Some(source) = mip.as_deref() else {
            continue;
        };
        // `mapcompile` runs in `out_dir`, so a relative path starts there.
        let source = out_dir.join(source);
        let mut picture = crate::open_image(&source)
            .map_err(|e| format!("could not read {}: {e}", source.display()))?
            .into_rgba8();
        if picture.dimensions() != mask.dimensions() {
            let (w, h) = mask.dimensions();
            picture = imageops::resize(&picture, w, h, imageops::FilterType::Triangle);
        }
        for (pixel, solid) in picture.pixels_mut().zip(mask.pixels()) {
            pixel[3] = solid[0];
        }
        let path = out_dir.join(format!("coilbox-mip{level}.png"));
        project_files::save_picture(archive_root(out_dir), &path, picture)?;
        **mip = Some(path.to_string_lossy().into_owned());
    }
    Ok(opts)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// As Compile does for a ground that nothing is drawn on.
    fn run(opts: CompileOpts, dir: &Path) -> Result<CompileOpts, String> {
        let holes = read(&dir.join(&opts.maintexture));
        apply(opts, holes, dir)
    }
    use image::{Rgb, RgbImage, Rgba, RgbaImage};

    fn opts() -> CompileOpts {
        serde_json::from_value(serde_json::json!({
            "maintexture": "texture.png",
            "outSuffix": "m",
            "mip2": "far.png",
        }))
        .unwrap()
    }

    #[test]
    fn a_supplied_mip_gets_the_main_textures_holes() {
        let dir = tempfile::tempdir().unwrap();
        let dir = dir.path();
        RgbaImage::from_fn(64, 64, |x, y| {
            Rgba([9, 9, 9, if x < 32 && y < 16 { 0 } else { 255 }])
        })
        .save(dir.join("texture.png"))
        .unwrap();
        RgbImage::from_pixel(16, 16, Rgb([200, 0, 0]))
            .save(dir.join("far.png"))
            .unwrap();
        let out = run(opts(), dir).unwrap();
        assert_eq!(out.mip1, None);
        let written = image::open(out.mip2.unwrap()).unwrap().into_rgba8();
        for (x, y, pixel) in written.enumerate_pixels() {
            let alpha = if x < 8 && y < 4 { 0 } else { 255 };
            assert_eq!(pixel.0, [200, 0, 0, alpha], "{x},{y}");
        }
    }

    #[test]
    fn a_texture_without_holes_leaves_the_mips_alone() {
        let dir = tempfile::tempdir().unwrap();
        let dir = dir.path();
        let clear = |alpha| RgbaImage::from_pixel(64, 64, Rgba([9, 9, 9, alpha])).into();
        // The last has no alpha, and more than 8 bits.
        let deep = image::ImageBuffer::from_pixel(64, 64, image::Luma([900u16]));
        let grounds: [image::DynamicImage; 3] = [clear(255), clear(0), deep.into()];
        for ground in grounds {
            ground.save(dir.join("texture.png")).unwrap();
            let out = run(opts(), dir).unwrap();
            assert_eq!(out.mip2.as_deref(), Some("far.png"));
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_link_where_a_mip_goes_is_replaced() {
        use crate::project_files::links::Outside;
        let dir = crate::test_dir::temp_dir("coilbox-mip-links");
        RgbaImage::from_fn(64, 64, |x, _| Rgba([9, 9, 9, if x < 32 { 0 } else { 255 }]))
            .save(dir.join("texture.png"))
            .unwrap();
        let mut opts = opts();
        (opts.mip1, opts.mip2, opts.mip3) = [(); 3].map(|()| Some("texture.png".into())).into();
        let names = ["coilbox-mip1.png", "coilbox-mip2.png", "coilbox-mip3.png"];
        let outside = Outside::new();
        outside.link(&dir, &names);
        run(opts, &dir).unwrap();
        outside.is_replaced(&dir, &names);
    }
}
