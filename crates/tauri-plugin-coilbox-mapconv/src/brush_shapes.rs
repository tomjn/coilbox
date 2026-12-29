//! The brush shapes that the author loaded, which every project has (issue #7355). Each is
//! a grey PNG named by the source picture, with the shape's name in a text chunk, so that
//! one file holds all of it.

use std::fs;
use std::io::{BufReader, ErrorKind};
use std::path::Path;

use image::{DynamicImage, GrayImage, ImageBuffer, ImageDecoder, ImageFormat, ImageReader, Luma};
use serde::Serialize;

use crate::strokes::name_of;

/// The side of a shape's square.
const SIDE: u32 = 256;

/// The most pixels along a side of a picture that is read. It is the most samples along a
/// side that coilbox uses of a heightmap (`patch_heights.rs`).
const MOST: u32 = 4097;

/// The keyword of the text chunk that holds the name.
const NAME_KEY: &str = "coilbox-name";

/// A shape as the page is told of it.
#[derive(Debug, Serialize)]
pub struct BrushShape {
    pub id: String,
    pub name: String,
    /// Its name in the thumbnail cache.
    pub file: String,
}

/// Whether `id` can be a shape's, so that it names no other file.
fn is_id(id: &str) -> bool {
    (32..=64).contains(&id.len()) && id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// `name` without the characters that would change how the text around it reads.
fn shown(name: &str) -> String {
    let kept: String = name
        .chars()
        .filter(|&c| {
            !c.is_control()
                && !matches!(c, '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
        })
        .collect();
    match kept.trim() {
        "" => "Shape".to_string(),
        name => name.to_string(),
    }
}

/// The amounts in `picture`, which is brightness times alpha, scaled to [`SIDE`] on its
/// longer side and centred on black.
fn amounts(picture: &DynamicImage) -> GrayImage {
    let read = picture.to_luma_alpha16();
    let (width, height) = read.dimensions();
    let full = u32::from(u16::MAX);
    let flat = ImageBuffer::from_fn(width, height, |x, y| {
        let [luma, alpha] = read.get_pixel(x, y).0;
        Luma([((u32::from(luma) * u32::from(alpha) + full / 2) / full) as u16])
    });
    let longest = width.max(height);
    let side = |n: u32| (u64::from(n) * u64::from(SIDE) / u64::from(longest)).max(1) as u32;
    let (across, down) = (side(width), side(height));
    let small = image::imageops::resize(&flat, across, down, image::imageops::FilterType::Triangle);
    let (left, top) = ((SIDE - across) / 2, (SIDE - down) / 2);
    let mut out = GrayImage::new(SIDE, SIDE);
    for (x, y, pixel) in small.enumerate_pixels() {
        let amount = ((u32::from(pixel[0]) * 255 + full / 2) / full) as u8;
        out.put_pixel(left + x, top + y, Luma([amount]));
    }
    out
}

/// The shape that the picture at `source` draws.
///
/// # Errors
///
/// Says what is wrong with a picture that no shape can be made of.
fn read_picture(source: &Path) -> Result<GrayImage, String> {
    let shown_name = source.file_name().unwrap_or_default().to_string_lossy();
    let could_not = |e: &dyn std::fmt::Display| format!("Could not read {shown_name}: {e}");
    // Not `ImageReader::open`, which would take a file's ending for what is in it.
    let mut reader = fs::File::open(source)
        .and_then(|file| ImageReader::new(BufReader::new(file)).with_guessed_format())
        .map_err(|e| could_not(&e))?;
    if reader.format() != Some(ImageFormat::Png) {
        return Err(format!("{shown_name} is not a PNG picture."));
    }
    // The size is checked below, and a large one must still be told of it.
    reader.no_limits();
    let decoder = reader.into_decoder().map_err(|e| could_not(&e))?;
    let (width, height) = decoder.dimensions();
    if width.max(height) > MOST {
        return Err(format!(
            "{shown_name} is {width} × {height}px. A shape can be at most {MOST}px on a side. Make the picture smaller first."
        ));
    }
    let picture = DynamicImage::from_decoder(decoder).map_err(|e| could_not(&e))?;
    if picture.color().has_alpha() && picture.to_rgba8().pixels().all(|pixel| pixel[3] == 0) {
        return Err(format!(
            "{shown_name} is transparent all over, so a brush of this shape would do nothing."
        ));
    }
    let shape = amounts(&picture);
    if shape.pixels().all(|pixel| pixel[0] == 0) {
        return Err(format!(
            "{shown_name} is black all over, so a brush of this shape would do nothing."
        ));
    }
    Ok(shape)
}

/// The bytes of the file that keeps `shape` under `name`.
fn encoded(shape: &GrayImage, name: &str) -> Result<Vec<u8>, png::EncodingError> {
    let mut bytes = Vec::new();
    let mut encoder = png::Encoder::new(&mut bytes, SIDE, SIDE);
    encoder.set_color(png::ColorType::Grayscale);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.add_itxt_chunk(NAME_KEY.to_string(), name.to_string())?;
    let mut writer = encoder.write_header()?;
    writer.write_image_data(shape.as_raw())?;
    writer.finish()?;
    Ok(bytes)
}

/// The name kept in `bytes`, when they are a whole shape.
fn name_in(bytes: &[u8]) -> Option<String> {
    let mut reader = png::Decoder::new(BufReader::new(std::io::Cursor::new(bytes)))
        .read_info()
        .ok()?;
    let info = reader.info();
    let right = (info.width, info.height) == (SIDE, SIDE)
        && info.color_type == png::ColorType::Grayscale
        && info.bit_depth == png::BitDepth::Eight;
    if !right {
        return None;
    }
    let name = info
        .utf8_text
        .iter()
        .find(|chunk| chunk.keyword == NAME_KEY)?
        .get_text()
        .ok()?;
    let mut pixels = vec![0; (SIDE * SIDE) as usize];
    reader.next_frame(&mut pixels).ok()?;
    reader.finish().ok()?;
    Some(shown(&name))
}

/// Writes `bytes` to `path`, so that a stop halfway leaves no part of a file there.
#[expect(clippy::disallowed_methods, reason = "these folders are coilbox's own")]
fn write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    path.parent()
        .map_or(Ok(()), fs::create_dir_all)
        .and_then(|()| coilbox_portable::write_replacing(path, bytes))
        .map_err(|e| format!("could not write {}: {e}", path.display()))
}

/// Puts the shape's picture in the thumbnail cache and answers its name there.
fn cached(cache: &Path, id: &str, bytes: &[u8]) -> Result<String, String> {
    let file = format!("{id}-brush.png");
    let path = cache.join(&file);
    if fs::read(&path).is_ok_and(|have| have == bytes) {
        coilbox_thumb_cache::touch(&path);
    } else {
        write(&path, bytes)?;
    }
    Ok(file)
}

/// Keeps the shape of the picture at `source` in `folder`. A picture that is there already
/// keeps the name that it has.
///
/// # Errors
///
/// Refuses what is no PNG, is too large, or would make a brush that does nothing.
pub fn add(folder: &Path, source: &Path, cache: &Path) -> Result<BrushShape, String> {
    let shape = read_picture(source)?;
    let id = name_of(
        &fs::read(source).map_err(|e| format!("could not read {}: {e}", source.display()))?,
    );
    let path = folder.join(format!("{id}.png"));
    let kept = fs::read(&path)
        .ok()
        .and_then(|bytes| Some((name_in(&bytes)?, bytes)));
    let (name, bytes) = match kept {
        Some(kept) => kept,
        None => {
            let name = shown(&source.file_stem().unwrap_or_default().to_string_lossy());
            let bytes = encoded(&shape, &name).map_err(|e| e.to_string())?;
            write(&path, &bytes)?;
            (name, bytes)
        }
    };
    let file = cached(cache, &id, &bytes)?;
    crate::sweep_cache(cache, &[&file]);
    Ok(BrushShape { id, name, file })
}

/// The shapes in `folder`, by name without regard to capitals. A file that is no shape is
/// left out.
///
/// # Errors
///
/// When the folder is there and cannot be read, or the cache cannot be written.
pub fn list(folder: &Path, cache: &Path) -> Result<Vec<BrushShape>, String> {
    let could_not = |e: std::io::Error| format!("could not read {}: {e}", folder.display());
    let entries = match fs::read_dir(folder) {
        Ok(entries) => entries,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(could_not(e)),
    };
    let mut shapes = Vec::new();
    for entry in entries {
        let file_name = entry.map_err(could_not)?.file_name();
        let Some(id) = file_name
            .to_str()
            .and_then(|name| name.strip_suffix(".png"))
            .filter(|id| is_id(id))
        else {
            continue;
        };
        let Ok(bytes) = fs::read(folder.join(&file_name)) else {
            continue;
        };
        let Some(name) = name_in(&bytes) else {
            continue;
        };
        shapes.push(BrushShape {
            id: id.to_string(),
            name,
            file: cached(cache, id, &bytes)?,
        });
    }
    shapes.sort_by_cached_key(|shape| (shape.name.to_lowercase(), shape.id.clone()));
    let keep: Vec<&str> = shapes.iter().map(|shape| shape.file.as_str()).collect();
    crate::sweep_cache(cache, &keep);
    Ok(shapes)
}

/// Takes the shape `id` out of `folder`. One that is not there is no error.
///
/// # Errors
///
/// Refuses an `id` that no shape can have.
pub fn remove(folder: &Path, id: &str) -> Result<(), String> {
    if !is_id(id) {
        return Err("That is not the name of a brush shape.".to_string());
    }
    match fs::remove_file(folder.join(format!("{id}.png"))) {
        Err(e) if e.kind() != ErrorKind::NotFound => {
            Err(format!("could not remove the brush shape: {e}"))
        }
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests;
