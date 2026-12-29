//! The marks stamped on the ground texture: the author's picture at each
//! geothermal vent (issue #6087), and the pictures that metal spots and vents
//! carry with them (#6497). One picture pixel is one texture pixel, blended by
//! alpha. The author's picture is left out where it is pure white, as PyMapConv
//! does. The others are not, because Total Annihilation's have white in them.
//!
//! The floor of an imported map's sea is painted for the engine's water to change
//! (`ta_water.rs`), so a mark there is painted for it too (#6538).

use std::collections::{BTreeSet, HashMap};
use std::ops::DerefMut;
use std::path::{Component, Path, PathBuf};

use image::{imageops, DynamicImage, ImageBuffer, Pixel, Rgb, RgbImage, Rgba, RgbaImage};
use serde::{Deserialize, Serialize};

use crate::ground_pass::{Keys, Layer};
use crate::ground_picture::Ground;
use crate::heightmap::{self, Words};
use crate::patch_ground::origin;
use crate::sidecar::CompileOpts;
use crate::ta_blend::Blend;
use crate::ta_marks::{self, SeaMarks};
use crate::ta_water::{Paint, Shows};
use crate::tile_ground::SLOPE_REACH;

/// The longest side of the picture sent to the 3D view. A vent mark is far
/// smaller, so only a picture that is probably the wrong file is scaled down.
const PREVIEW_MAX: u32 = 1024;

/// The middle of a mark in elmos, which are also the texture's pixels.
#[derive(Debug, Clone, Copy, Deserialize)]
pub struct Vent {
    pub x: f64,
    pub z: f64,
}

/// A mark with a picture of its own.
#[derive(Debug, Clone, Deserialize)]
pub struct Mark {
    /// The picture's path inside the project's folder.
    pub picture: String,
    #[serde(flatten)]
    pub at: Vent,
}

/// What Compile stamps.
#[derive(Debug, Clone, Deserialize)]
pub struct Stamp {
    /// The project's folder.
    pub folder: String,
    /// The path of the picture for `vents`.
    pub picture: Option<String>,
    pub vents: Vec<Vent>,
    /// In the order they are drawn, so a later one is on top.
    #[serde(default)]
    pub marks: Vec<Mark>,
    /// What the floor of the map's sea is painted for, in place of what an import wrote.
    #[serde(default)]
    pub paint: Option<Paint>,
}

impl Stamp {
    /// Its pictures.
    pub fn files(&self) -> impl Iterator<Item = PathBuf> + '_ {
        let folder = Path::new(&self.folder);
        let marks = self.marks.iter().map(|mark| folder.join(&mark.picture));
        self.picture.iter().map(PathBuf::from).chain(marks)
    }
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

pub(crate) fn read(path: &Path) -> Result<DynamicImage, String> {
    crate::open_image(path).map_err(|e| format!("could not read {}: {e}", path.display()))
}

/// The file at `path` in the project's `folder`. The path is in the project's
/// document, which can come from someone else, so one that leaves the folder is
/// refused.
pub(crate) fn inside(folder: &Path, path: &str) -> Result<PathBuf, String> {
    let refuse = || format!("the picture {path} is not in the project's folder");
    let parts = |part| matches!(part, Component::Normal(_));
    // A backslash is part of a name on some systems and a folder on others.
    if path.is_empty() || path.contains('\\') || !Path::new(path).components().all(parts) {
        return Err(refuse());
    }
    let whole = |path: &Path| {
        std::fs::canonicalize(path).map_err(|e| format!("could not read {}: {e}", path.display()))
    };
    let file = whole(&folder.join(path))?;
    // A link can leave it too.
    if file.starts_with(whole(folder)?) {
        Ok(file)
    } else {
        Err(refuse())
    }
}

/// The author's vent picture, with its pure white pixels made clear.
fn load_picture(path: &Path) -> Result<RgbaImage, String> {
    let mut picture = read(path)?.into_rgba8();
    for pixel in picture.pixels_mut() {
        if pixel.0[..3] == [255, 255, 255] {
            pixel.0 = [0; 4];
        }
    }
    Ok(picture)
}

/// Read the picture for the 3D view: the author's vent picture at `path`, or
/// with a `folder` the picture of a mark at `path` in that project.
pub fn preview(path: &str, folder: Option<&Path>) -> Result<Preview, String> {
    let mut picture = match folder {
        Some(folder) => read(&inside(folder, path)?)?.into_rgba8(),
        None => load_picture(Path::new(path))?,
    };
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

/// The pixel of the texture that the first pixel of a picture of `size` goes on,
/// with the picture's centre on `at`.
pub(crate) fn corner(size: (u32, u32), at: Vent) -> (i64, i64) {
    let side = |at: f64, size: u32| (at - f64::from(size) / 2.0).round() as i64;
    (side(at.x, size.0), side(at.z, size.1))
}

/// The sea of a map whose sea floor is painted, for the marks in it.
pub(crate) struct Sea {
    paint: Paint,
    /// As [`SeaMarks`] has it.
    of_sea: BTreeSet<String>,
    heights: Words,
    /// The heights in elmos of the darkest and the brightest sample. The sea is
    /// at 0.
    range: (f64, f64),
    texture: (u32, u32),
}

/// What an import wrote of the sea of the project in `folder`, or `None` for one with no
/// such file.
pub(crate) fn read_sea(folder: &Path) -> Result<Option<SeaMarks>, String> {
    let path = format!("{}/{}", ta_marks::FOLDER, ta_marks::SEA_FILE);
    if !folder.join(&path).is_file() {
        return Ok(None);
    }
    let file = inside(folder, &path)?;
    std::fs::read(&file)
        .map_err(|e| e.to_string())
        .and_then(|bytes| serde_json::from_slice(&bytes).map_err(|e| e.to_string()))
        .map(Some)
        .map_err(|e| format!("could not read {}: {e}", file.display()))
}

impl Sea {
    /// How many pixels the texture has from west to east.
    pub(crate) fn across(&self) -> u32 {
        self.texture.0
    }

    /// The sea of a map with these `heights`, for a texture of `texture` pixels.
    pub(crate) fn new(
        paint: Paint,
        of_sea: BTreeSet<String>,
        heights: Words,
        range: (f64, f64),
        texture: (u32, u32),
    ) -> Self {
        Self {
            paint,
            of_sea,
            heights,
            range,
            texture,
        }
    }

    /// The sea of the project in `folder`, for a texture of `texture` pixels. It is
    /// painted for `paint`, or without that for what an import wrote.
    /// `None` where it has none, or where its heights are not known. A heightmap
    /// that will not read is left for `mapcompile` to say why.
    fn read(
        folder: &Path,
        opts: &CompileOpts,
        out_dir: &Path,
        texture: (u32, u32),
        paint: Option<&Paint>,
    ) -> Result<Option<Self>, String> {
        let path = format!("{}/{}", ta_marks::FOLDER, ta_marks::SEA_FILE);
        let imported = folder.join(&path).is_file();
        if !imported && paint.is_none() {
            return Ok(None);
        }
        let (Some(low), Some(high), Some(source)) = (opts.minh, opts.maxh, &opts.heightmap) else {
            return Ok(None);
        };
        let Ok(heights) = heightmap::read(&out_dir.join(source), texture) else {
            return Ok(None);
        };
        let (own, of_sea) = match read_sea(folder)? {
            Some(marks) => (Some(marks.paint), marks.of_sea),
            None => (None, BTreeSet::new()),
        };
        let Some(paint) = paint.cloned().or(own) else {
            return Ok(None);
        };
        let range = (low, high);
        Ok(Some(Self::new(paint, of_sea, heights, range, texture)))
    }

    /// How deep the ground is at a pixel of the texture, or `None` on land.
    pub(crate) fn depth(&self, x: u32, y: u32) -> Option<f32> {
        let along = |at: u32, pixels: u32, samples: u32| {
            let at = f64::from(at) / f64::from(pixels) * f64::from(samples - 1);
            let next = (at as u32 + 1).min(samples - 1);
            (at as u32, next, at.fract())
        };
        let (west, east, across) = along(x, self.texture.0, self.heights.width());
        let (north, south, down) = along(y, self.texture.1, self.heights.height());
        let sample = |x, y| f64::from(self.heights.get_pixel(x, y).0[0]);
        let row = |y| sample(west, y) * (1.0 - across) + sample(east, y) * across;
        let height = row(north) * (1.0 - down) + row(south) * down;
        let (low, high) = self.range;
        let depth = -(low + height / 65535.0 * (high - low));
        (depth >= 0.0).then_some(depth as f32)
    }

    fn shows(&self, picture: &str) -> Shows {
        if self.of_sea.contains(picture) {
            Shows::Sea
        } else {
            Shows::Land
        }
    }
}

/// The water over a mark: its paint, what the mark's picture shows, and how deep
/// a pixel of the map is, `None` for one on land.
pub(crate) struct Water<'a> {
    paint: &'a Paint,
    shows: Shows,
    depth: &'a dyn Fn(u32, u32) -> Option<f32>,
}

/// Blend `picture` onto `texture` with its centre on `at`, leaving out what
/// falls outside. The first pixel of the texture is the map's at `origin`.
/// Only the colour changes, so a hole in the texture stays one.
/// With a `blend`, what is half see-through is mixed as Total Annihilation does.
/// What is under `water` is painted for it, and mixed with the ground as it is
/// seen there.
pub(crate) fn stamp<P: Pixel<Subpixel = u8>>(
    texture: &mut ImageBuffer<P, impl DerefMut<Target = [u8]>>,
    origin: (u32, u32),
    picture: &RgbaImage,
    at: Vent,
    blend: Option<&Blend>,
    water: Option<&Water>,
) {
    // Worked out on the map. From the corner of a part, a half could be rounded the other way.
    let (left, top) = corner(picture.dimensions(), at);
    // A mark can be further away than there are numbers for.
    let on_part = |first: i64, origin: u32, pixel: u32| {
        let at = first
            .checked_sub(origin.into())?
            .checked_add(pixel.into())?;
        u32::try_from(at).ok()
    };
    for (px, py, over) in picture.enumerate_pixels() {
        let alpha = u16::from(over[3]);
        let (Some(x), Some(y)) = (on_part(left, origin.0, px), on_part(top, origin.1, py)) else {
            continue;
        };
        if alpha == 0 || x >= texture.width() || y >= texture.height() {
            continue;
        }
        let under = texture.get_pixel_mut(x, y).channels_mut();
        let sunk =
            water.and_then(|water| Some((water, (water.depth)(x + origin.0, y + origin.1)?)));
        let mut ground = [under[0], under[1], under[2]];
        if let Some((water, depth)) = sunk {
            ground = water.paint.shown(water.shows, depth, ground);
        }
        let over = [over[0], over[1], over[2]];
        let mixed = blend
            .filter(|_| alpha == u16::from(ta_marks::HALF))
            .and_then(|blend| blend.mix(over, ground));
        let mut mixed = mixed.unwrap_or_else(|| {
            std::array::from_fn(|channel| {
                let sum =
                    u16::from(over[channel]) * alpha + u16::from(ground[channel]) * (255 - alpha);
                ((sum + 127) / 255) as u8
            })
        });
        if let Some((water, depth)) = sunk {
            mixed = water.paint.put(water.shows, depth, mixed);
        }
        under[..3].copy_from_slice(&mixed);
    }
}

/// Stamps `marks` on `piece`, a part of the ground of the project in `folder` whose first
/// pixel is the map's at `origin`. A mark in the `sea` is painted for it where `painted`
/// says that the ground is, by a pixel of the map.
pub(crate) fn stamp_piece(
    piece: &mut RgbImage,
    origin: (u32, u32),
    folder: &Path,
    marks: &[Mark],
    sea: Option<&Sea>,
    painted: impl Fn(u32, u32) -> bool,
) -> Result<(), String> {
    if marks.is_empty() {
        return Ok(());
    }
    let blend = read_blend(folder)?;
    let depth = |x: u32, y: u32| sea.filter(|_| painted(x, y))?.depth(x, y);
    let mut pictures: HashMap<&str, RgbaImage> = HashMap::new();
    for mark in marks {
        if !pictures.contains_key(mark.picture.as_str()) {
            let picture = read(&inside(folder, &mark.picture)?)?.into_rgba8();
            pictures.insert(&mark.picture, picture);
        }
        let picture = &pictures[mark.picture.as_str()];
        let water = sea.map(|sea| Water {
            paint: &sea.paint,
            shows: sea.shows(&mark.picture),
            depth: &depth,
        });
        stamp(
            piece,
            origin,
            picture,
            mark.at,
            blend.as_ref(),
            water.as_ref(),
        );
    }
    Ok(())
}

/// How the pictures an import put in the project mix with the ground, where any
/// of them is half see-through.
fn read_blend(folder: &Path) -> Result<Option<Blend>, String> {
    let path = format!("{}/{}", ta_marks::FOLDER, ta_marks::BLEND_FILE);
    if !folder.join(&path).is_file() {
        return Ok(None);
    }
    Blend::read(&inside(folder, &path)?).map(Some)
}

/// The picture of a mark, with a hash of its pixels.
struct Art {
    picture: RgbaImage,
    hash: String,
}

impl Art {
    fn new(picture: RgbaImage) -> Self {
        let hash = crate::strokes::name_of(&picture);
        Self { picture, hash }
    }
}

/// The marks as the last layer on the ground.
pub(crate) struct Marked {
    folder: PathBuf,
    /// The author's picture for vents, and where those are.
    vent: Option<(Art, Vec<Vent>)>,
    marks: Vec<Mark>,
    /// The pictures of the marks by their paths.
    pictures: HashMap<String, Art>,
    blend: Option<Blend>,
    sea: Option<Sea>,
}

impl Marked {
    /// Reads what is `wanted` for a ground picture of `size`, or answers `None` for no marks.
    /// `opts` has the heightmap of the finished map.
    ///
    /// # Errors
    ///
    /// Names a picture that cannot be read.
    pub fn read(
        wanted: Stamp,
        opts: &CompileOpts,
        out_dir: &Path,
        size: (u32, u32),
    ) -> Result<Option<Self>, String> {
        let picture = wanted.picture.filter(|_| !wanted.vents.is_empty());
        if picture.is_none() && wanted.marks.is_empty() {
            return Ok(None);
        }
        if let Some(paint) = &wanted.paint {
            paint.check()?;
        }
        let folder = PathBuf::from(wanted.folder);
        let vent = match picture {
            Some(picture) => Some((Art::new(load_picture(Path::new(&picture))?), wanted.vents)),
            None => None,
        };
        let mut pictures = HashMap::new();
        for mark in &wanted.marks {
            if !pictures.contains_key(&mark.picture) {
                let picture = read(&inside(&folder, &mark.picture)?)?.into_rgba8();
                pictures.insert(mark.picture.clone(), Art::new(picture));
            }
        }
        let blend = if wanted.marks.is_empty() {
            None
        } else {
            read_blend(&folder)?
        };
        let sea = Sea::read(&folder, opts, out_dir, size, wanted.paint.as_ref())?;
        Ok(Some(Self {
            folder,
            vent,
            marks: wanted.marks,
            pictures,
            blend,
            sea,
        }))
    }

    /// Each picture from the bottom to the top, with where it goes, how it is mixed, and what
    /// it shows in a sea.
    fn stamps(&self) -> impl Iterator<Item = (&Art, Vent, Option<&Blend>, Shows)> {
        let vents = self.vent.iter().flat_map(|(picture, vents)| {
            let vents = vents.iter();
            vents.map(move |&at| (picture, at, None, Shows::Land))
        });
        vents.chain(self.marks.iter().map(|mark| {
            let shows = self.sea.as_ref().map(|sea| sea.shows(&mark.picture));
            let shows = shows.unwrap_or(Shows::Land);
            let picture = &self.pictures[&mark.picture];
            (picture, mark.at, self.blend.as_ref(), shows)
        }))
    }
}

impl Layer for Marked {
    fn key(&self, keys: &mut Keys) -> Result<(), String> {
        let blend = self
            .folder
            .join(ta_marks::FOLDER)
            .join(ta_marks::BLEND_FILE);
        let blend = self.blend.as_ref().map(|_| crate::file_stamp(blend));
        keys.all(&("marks", blend, self.sea.as_ref().map(|sea| &sea.paint)))?;
        for (Art { picture, hash }, at, blend, shows) in self.stamps() {
            let size = picture.dimensions();
            let first = corner(size, at);
            let north = first.1 as f64;
            let what = (hash, size, first, blend.is_some(), shows == Shows::Sea);
            keys.between(north, north + f64::from(size.1), &what)?;
        }
        match &self.sea {
            Some(sea) => {
                let across = sea.heights.width() as usize;
                keys.words(&sea.heights, across, sea.range, SLOPE_REACH)
            }
            None => Ok(()),
        }
    }

    fn draw(&self, ground: &mut Ground, _: &crate::Cancel) -> Result<(), String> {
        let origin = origin(ground);
        let (width, height) = ground.size;
        let depth = |x, y| self.sea.as_ref()?.depth(x, y);
        for (Art { picture, .. }, at, blend, shows) in self.stamps() {
            let water = self.sea.as_ref().map(|sea| Water {
                paint: &sea.paint,
                shows,
                depth: &depth,
            });
            let pixels = &mut *ground.pixels;
            let wrong = "there are pixels for the size of the ground";
            if ground.channels == 4 {
                let mut ground = ImageBuffer::<Rgba<u8>, _>::from_raw(width, height, pixels);
                let ground = ground.as_mut().expect(wrong);
                stamp(ground, origin, picture, at, blend, water.as_ref());
            } else {
                let mut ground = ImageBuffer::<Rgb<u8>, _>::from_raw(width, height, pixels);
                let ground = ground.as_mut().expect(wrong);
                stamp(ground, origin, picture, at, blend, water.as_ref());
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ground_pass::GROUND_FILE as WRITTEN_FILE;
    use crate::mip_levels::tests::nothing;
    use crate::sidecar::build_compile_args;
    use image::{Rgb, Rgba};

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
            picture: Some(dir.join("vent.png").to_string_lossy().into_owned()),
            vents: vents.iter().map(|&(x, z)| Vent { x, z }).collect(),
            marks: Vec::new(),
            paint: None,
        }
    }

    /// What a compile with only these marks on the ground answers.
    fn apply(opts: CompileOpts, wanted: Option<Stamp>, dir: &Path) -> Result<CompileOpts, String> {
        let made = crate::Made {
            vent_mark: wanted,
            ..nothing()
        };
        crate::prepare(opts, made, dir, &crate::Cancel::default())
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
        let at = Vent { x: 0.5, z: 0.5 };
        stamp(&mut texture, (0, 0), &picture, at, None, None);
        assert_eq!(texture.get_pixel(0, 0).0, [51, 204, 0]);
    }

    #[test]
    fn a_mark_that_is_too_far_away_for_a_number_is_left_out() {
        let picture = RgbaImage::from_pixel(2, 2, Rgba([255, 0, 0, 255]));
        for far in [-1e300, 1e300] {
            let mut texture = RgbImage::from_pixel(4, 4, Rgb(GREEN));
            let at = Vent { x: far, z: far };
            stamp(&mut texture, (128, 128), &picture, at, None, None);
            assert!(texture.pixels().all(|pixel| pixel.0 == GREEN));
        }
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
        let seen = preview(&dir.join("vent.png").to_string_lossy(), None).unwrap();
        assert_eq!((seen.width, seen.height), (6, 4));
        assert_eq!((seen.preview_width, seen.preview_height), (6, 4));
        assert_eq!(seen.pixels[0..4], [0, 0, 0, 0]);
        // Row 1, column 1.
        assert_eq!(seen.pixels[28..32], [255, 0, 0, 255]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// `marks` as Compile sends them, over vents with no picture.
    fn marked(dir: &Path, marks: &[(&str, f64, f64)]) -> Stamp {
        serde_json::from_value(serde_json::json!({
            "folder": dir.to_string_lossy(),
            "vents": [],
            "marks": marks
                .iter()
                .map(|(picture, x, z)| serde_json::json!({ "picture": picture, "x": x, "z": z }))
                .collect::<Vec<_>>(),
        }))
        .unwrap()
    }

    /// A square picture of one colour, in the project's `marks` folder.
    fn square(dir: &Path, name: &str, side: u32, colour: [u8; 3]) -> String {
        std::fs::create_dir_all(dir.join("marks")).unwrap();
        RgbImage::from_pixel(side, side, Rgb(colour))
            .save(dir.join("marks").join(name))
            .unwrap();
        format!("marks/{name}")
    }

    fn stamped(dir: &Path) -> RgbImage {
        image::open(dir.join(WRITTEN_FILE)).unwrap().into_rgb8()
    }

    #[test]
    fn each_mark_has_its_own_picture_and_a_move_takes_it_along() {
        let dir = folder("marks");
        sources(&dir);
        let red = square(&dir, "red.png", 2, RED);
        let blue = square(&dir, "blue.png", 2, [0, 0, 255]);
        let texture = std::fs::read(dir.join("texture.png")).unwrap();
        let given = marked(&dir, &[(&red, 3.0, 3.0), (&blue, 10.0, 5.0)]);
        let out = apply(opts(), Some(given), &dir).unwrap();
        assert_eq!(dash_t(&out), dir.join(WRITTEN_FILE).to_string_lossy());
        let first = stamped(&dir);
        assert_eq!(red_pixels(&first), [(2, 2), (3, 2), (2, 3), (3, 3)]);
        assert_eq!(first.get_pixel(9, 4).0, [0, 0, 255]);

        let given = marked(&dir, &[(&red, 13.0, 13.0), (&blue, 10.0, 5.0)]);
        apply(opts(), Some(given), &dir).unwrap();
        let moved = stamped(&dir);
        assert_eq!(red_pixels(&moved), [(12, 12), (13, 12), (12, 13), (13, 13)]);
        assert_eq!(moved.get_pixel(2, 2).0, GREEN);
        assert_eq!(texture, std::fs::read(dir.join("texture.png")).unwrap());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn white_is_stamped_in_a_mark_and_a_later_mark_is_on_top() {
        let dir = folder("white");
        sources(&dir);
        let white = square(&dir, "white.png", 2, [255; 3]);
        let red = square(&dir, "red.png", 2, RED);
        let mut given = marked(&dir, &[(&white, 5.0, 5.0), (&red, 5.0, 6.0)]);
        // The author's own vent picture goes in with them, its border clear.
        given.picture = Some(dir.join("vent.png").to_string_lossy().into_owned());
        given.vents = vec![Vent { x: 12.0, z: 12.0 }];
        apply(opts(), Some(given), &dir).unwrap();
        let written = stamped(&dir);
        assert_eq!(written.get_pixel(4, 4).0, [255; 3]);
        assert_eq!(written.get_pixel(4, 5).0, RED);
        assert_eq!(written.get_pixel(9, 10).0, GREEN);
        assert_eq!(written.get_pixel(11, 11).0, RED);
        let seen = preview(&white, Some(&dir)).unwrap();
        assert_eq!(seen.pixels[..4], [255; 4]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_half_see_through_mark_is_mixed_by_the_games_table() {
        let dir = folder("mixed");
        sources(&dir);
        let marks = dir.join(ta_marks::FOLDER);
        std::fs::create_dir_all(&marks).unwrap();
        // Red is colour 1 and the ground's green colour 2. Every mix is blue.
        let mut palette = coilbox_ta::Palette([[0; 3]; 256]);
        palette.0[1..4].copy_from_slice(&[RED, GREEN, [0, 0, 255]]);
        let path = format!("{}/vent.png", ta_marks::FOLDER);
        RgbaImage::from_fn(3, 1, |x, _| match x {
            0 => Rgba([255, 0, 0, ta_marks::HALF]),
            1 => Rgba([255, 0, 0, 255]),
            // Not a colour of the game's.
            _ => Rgba([200, 0, 0, ta_marks::HALF]),
        })
        .save(dir.join(&path))
        .unwrap();
        let stamp = || {
            apply(opts(), Some(marked(&dir, &[(&path, 8.5, 8.5)])), &dir).unwrap();
            let written = stamped(&dir);
            [7, 8, 9].map(|x| written.get_pixel(x, 8).0)
        };
        // Without the table it is an average.
        assert_eq!(stamp(), [[128, 127, 0], RED, [100, 127, 0]]);
        Blend::from_game(&palette, Some(&[3; 256 * 256]))
            .write(&marks.join(ta_marks::BLEND_FILE))
            .unwrap();
        assert_eq!(stamp(), [[0, 0, 255], RED, [100, 127, 0]]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A project with land in the west and sea 100 deep in the east.
    fn shore(dir: &Path) -> CompileOpts {
        sources(dir);
        image::ImageBuffer::from_fn(3, 3, |x, _| {
            image::Luma([if x == 0 { u16::MAX } else { 0u16 }])
        })
        .save(dir.join("height.png"))
        .unwrap();
        let sea = serde_json::json!({
            "paint": { "cover": 0.5, "tint": [0.0, 28.0, 92.0], "light": [2.0, 1.0, 0.5] },
            "of_sea": ["marks/aqua.png"],
        });
        let marks = dir.join(ta_marks::FOLDER);
        std::fs::create_dir_all(&marks).unwrap();
        std::fs::write(marks.join(ta_marks::SEA_FILE), sea.to_string()).unwrap();
        let mut opts = opts();
        opts.heightmap = Some("height.png".into());
        (opts.minh, opts.maxh) = (Some(-100.0), Some(20.0));
        opts
    }

    #[test]
    fn a_mark_in_the_sea_is_painted_for_the_water_and_one_on_land_is_not() {
        let dir = folder("sea");
        let opts = shore(&dir);
        let stone = square(&dir, "stone.png", 2, [100, 80, 60]);
        let aqua = square(&dir, "aqua.png", 2, [40, 60, 90]);
        let mut given = marked(
            &dir,
            &[
                (&stone, 1.0, 4.0),
                (&aqua, 1.0, 8.0),
                (&stone, 12.0, 4.0),
                (&aqua, 12.0, 8.0),
            ],
        );
        given.picture = Some(dir.join("vent.png").to_string_lossy().into_owned());
        given.vents = vec![Vent { x: 12.0, z: 13.0 }];
        apply(opts.clone(), Some(given.clone()), &dir).unwrap();
        let written = stamped(&dir);
        assert_eq!(written.get_pixel(1, 4).0, [100, 80, 60]);
        assert_eq!(written.get_pixel(1, 8).0, [40, 60, 90]);
        // Half the red light is needed, and twice the blue.
        assert_eq!(written.get_pixel(12, 4).0, [50, 80, 120]);
        // The tint is taken off first: 80, 92 and 88 are left.
        assert_eq!(written.get_pixel(12, 8).0, [40, 92, 176]);
        assert_eq!(written.get_pixel(12, 13).0, [128, 0, 0]);
        assert_eq!(written.get_pixel(15, 0).0, GREEN);

        // Raised out of the sea, they are as they were drawn.
        let mut raised = opts;
        raised.minh = Some(5.0);
        apply(raised, Some(given), &dir).unwrap();
        assert_eq!(stamped(&dir).get_pixel(12, 4).0, [100, 80, 60]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_mark_is_painted_for_the_water_the_map_has_now() {
        let paint = |red: f32| {
            let paint =
                serde_json::json!({ "cover": 0.5, "tint": [0, 28, 92], "light": [red, 1, 1] });
            Some(serde_json::from_value(paint).unwrap())
        };
        for imported in [true, false] {
            let dir = folder("sea-now");
            let opts = shore(&dir);
            if !imported {
                std::fs::remove_file(dir.join(ta_marks::FOLDER).join(ta_marks::SEA_FILE)).unwrap();
            }
            let stone = square(&dir, "stone.png", 2, [100, 80, 60]);
            let aqua = square(&dir, "aqua.png", 2, [40, 60, 90]);
            let mut given = marked(&dir, &[(&stone, 12.0, 4.0), (&aqua, 12.0, 8.0)]);
            given.paint = paint(0.5);
            apply(opts.clone(), Some(given.clone()), &dir).unwrap();
            assert_eq!(stamped(&dir).get_pixel(12, 4).0, [200, 80, 60]);
            // Only the import's file says that this one shows the sea.
            let aqua = if imported {
                [160, 92, 88]
            } else {
                [80, 60, 90]
            };
            assert_eq!(stamped(&dir).get_pixel(12, 8).0, aqua);
            given.paint = paint(0.0);
            assert!(apply(opts, Some(given), &dir).is_err());
            let _ = std::fs::remove_dir_all(&dir);
        }
    }

    #[test]
    fn a_see_through_mark_in_the_sea_is_mixed_with_what_is_seen_there() {
        let dir = folder("sea-mixed");
        let opts = shore(&dir);
        std::fs::create_dir_all(dir.join("marks")).unwrap();
        RgbaImage::from_pixel(2, 2, Rgba([100, 0, 0, 51]))
            .save(dir.join("marks/thin.png"))
            .unwrap();
        let given = marked(&dir, &[("marks/thin.png", 12.0, 8.0)]);
        apply(opts, Some(given), &dir).unwrap();
        // A fifth of 100 red, in twice the light.
        assert_eq!(stamped(&dir).get_pixel(12, 8).0, [10, 204, 0]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_picture_outside_the_project_is_refused() {
        let dir = folder("outside");
        sources(&dir);
        let project = dir.join("project");
        std::fs::create_dir_all(&project).unwrap();
        let whole = dir.join("vent.png").to_string_lossy().into_owned();
        for path in [
            "../vent.png",
            "marks/../../vent.png",
            "..\\vent.png",
            &whole,
            "",
        ] {
            let given = marked(&project, &[(path, 8.0, 8.0)]);
            let error = apply(opts(), Some(given), &dir).unwrap_err();
            assert!(error.contains("not in the project"), "{path}: {error}");
            assert!(preview(path, Some(&project)).is_err(), "{path}");
        }
        assert!(!project.join(WRITTEN_FILE).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_picture_too_large_to_draw_is_scaled_for_the_view_only() {
        let dir = folder("large");
        RgbImage::from_pixel(2048, 512, Rgb(RED))
            .save(dir.join("large.png"))
            .unwrap();
        let seen = preview(&dir.join("large.png").to_string_lossy(), None).unwrap();
        assert_eq!((seen.width, seen.height), (2048, 512));
        assert_eq!((seen.preview_width, seen.preview_height), (1024, 256));
        assert_eq!(seen.pixels.len(), 1024 * 256 * 4);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_where_the_marked_texture_goes_is_replaced() {
        use crate::project_files::links::Outside;
        let dir = folder("links");
        sources(&dir);
        let outside = Outside::new();
        outside.link(&dir, &[WRITTEN_FILE]);
        apply(opts(), Some(wanted(&dir, &[(8.0, 8.0)])), &dir).unwrap();
        outside.is_replaced(&dir, &[WRITTEN_FILE]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
