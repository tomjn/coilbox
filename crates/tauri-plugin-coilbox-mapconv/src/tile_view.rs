//! A tile as the 3D view and the tray draw it: a small picture of its ground and its
//! heights, in the thumbnail cache, which the webview loads from (issue #6445).

use std::fs;
use std::path::Path;

use coilbox_portable::write_replacing;
use serde::Serialize;

use crate::tile_set::{OwnSet, Part, Tile, GRID};

/// The longest side of a small picture, unless a pixel would then stand for more than a
/// square of the grid.
const LONGEST: u32 = 2048;

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct View {
    /// The picture's file in the cache.
    pub picture: String,
    /// The heights' file, a 16 bit word for each sample, low byte first.
    pub heights: String,
    /// How many samples there are across and down.
    pub columns: u32,
    pub rows: u32,
}

/// The elmos to a pixel, near `wanted`. A square of the grid is always whole pixels.
fn step(tile: &Tile, wanted: u32) -> u32 {
    let mut step = wanted.clamp(1, GRID).next_power_of_two();
    while step < GRID && tile.size_x.max(tile.size_z) / step > LONGEST {
        step *= 2;
    }
    step
}

/// Writes the view of `tile` to `cache`, or answers the one there already. Each pixel of
/// the picture stands for `wanted` elmos, or more for a very large tile.
///
/// # Errors
///
/// Fails where one of the tile's pictures is damaged, or the cache cannot be written.
pub fn view(set: &OwnSet, tile: &Tile, wanted: u32, cache: &Path) -> Result<View, String> {
    let step = step(tile, wanted);
    let name = |part: Part, size: u32, end: &str| {
        let path = set.folder.join(tile.path(part));
        crate::thumb_cache_key(&path.to_string_lossy(), size)
            .map(|key| format!("{key}-{end}"))
            .ok_or_else(|| format!("{} could not be read.", tile.path(part)))
    };
    let (columns, rows) = tile.samples();
    let view = View {
        picture: name(Part::Picture, step, "tile.png")?,
        heights: name(Part::Heights, 0, "tile.bin")?,
        columns,
        rows,
    };
    fs::create_dir_all(cache).map_err(|e| format!("Could not make the cache folder: {e}"))?;
    let save = |name: &str, bytes: &[u8]| {
        write_replacing(&cache.join(name), bytes)
            .map_err(|e| format!("Could not write {name} to the cache: {e}"))
    };
    let kept = |name: &str| {
        let file = cache.join(name);
        let there = file.is_file();
        if there {
            coilbox_thumb_cache::touch(&file);
        }
        there
    };
    if !kept(&view.heights) {
        let mut words = Vec::with_capacity(columns as usize * rows as usize * 2);
        set.rows(tile, Part::Heights, |_, row| {
            // PNG holds a sample high byte first.
            let samples = row.as_chunks::<2>().0.iter();
            words.extend(samples.flat_map(|&[high, low]| [low, high]));
        })?;
        save(&view.heights, &words)?;
    }
    if !kept(&view.picture) {
        save(&view.picture, &small_picture(set, tile, step)?)?;
    }
    Ok(view)
}

/// The tile's picture with `step` by `step` pixels averaged into one, as a PNG. Read a
/// row at a time, because a small file can claim to be huge.
fn small_picture(set: &OwnSet, tile: &Tile, step: u32) -> Result<Vec<u8>, String> {
    let (width, height) = (tile.size_x / step, tile.size_z / step);
    let step = step as usize;
    let mut sums = vec![[0u32; 3]; width as usize];
    let mut pixels = Vec::with_capacity(width as usize * height as usize * 3);
    let count = (step * step) as u32;
    set.rows(tile, Part::Picture, |y, row| {
        for (sum, block) in sums.iter_mut().zip(row.chunks_exact(step * 3)) {
            for pixel in block.as_chunks::<3>().0 {
                for (sum, &value) in sum.iter_mut().zip(pixel) {
                    *sum += u32::from(value);
                }
            }
        }
        if (y + 1) % step == 0 {
            for sum in &mut sums {
                pixels.extend(sum.map(|sum| ((sum + count / 2) / count) as u8));
                *sum = [0; 3];
            }
        }
    })?;
    let picture = image::RgbImage::from_raw(width, height, pixels)
        .ok_or_else(|| "its picture ends too soon.".to_string())?;
    let mut png = std::io::Cursor::new(Vec::new());
    picture
        .write_to(&mut png, image::ImageFormat::Png)
        .map_err(|e| format!("Could not encode the small picture: {e}"))?;
    Ok(png.into_inner())
}
