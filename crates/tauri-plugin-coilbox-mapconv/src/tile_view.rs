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

/// Why there is no view of a tile.
#[derive(Debug)]
pub enum Fault {
    /// One of the tile's pictures cannot be read.
    Damaged(Part),
    Other(String),
}

impl From<String> for Fault {
    fn from(why: String) -> Self {
        Self::Other(why)
    }
}

/// The elmos to a pixel, near `wanted`. A square of the grid is always whole pixels.
fn step(size: (u32, u32), wanted: u32) -> u32 {
    let mut step = wanted.clamp(1, GRID).next_power_of_two();
    while step < GRID && size.0.max(size.1) / step > LONGEST {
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
#[expect(clippy::disallowed_methods, reason = "these folders are the app's own")]
pub fn view(set: &OwnSet, tile: &Tile, wanted: u32, cache: &Path) -> Result<View, Fault> {
    let step = step((tile.size_x, tile.size_z), wanted);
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
            Ok(())
        })
        .map_err(|_| Fault::Damaged(Part::Heights))?;
        save(&view.heights, &words)?;
    }
    if !kept(&view.picture) {
        // A row at a time, because a small file can claim to be huge.
        let rows = |each: &mut EachRow| set.rows(tile, Part::Picture, each);
        let picture = small_picture((tile.size_x, tile.size_z), step, rows)?;
        save(&view.picture, &picture)?;
    }
    crate::sweep_cache(cache, &[&view.picture, &view.heights]);
    Ok(view)
}

/// Writes the view of a piece of ground that is in no set. `name` tells it from every other
/// piece. `words` are its heights, and `pixels` its picture of `size`, three bytes a pixel.
///
/// # Errors
///
/// Fails where the cache cannot be written.
#[expect(clippy::disallowed_methods, reason = "this folder is the app's own")]
pub fn view_piece(
    name: &str,
    size: (u32, u32),
    words: &[u16],
    pixels: &[u8],
    wanted: u32,
    cache: &Path,
) -> Result<View, String> {
    let step = step(size, wanted);
    let view = View {
        picture: format!("{name}-{step}-cut.png"),
        heights: format!("{name}-cut.bin"),
        columns: size.0 / 8 + 1,
        rows: size.1 / 8 + 1,
    };
    fs::create_dir_all(cache).map_err(|e| format!("Could not make the cache folder: {e}"))?;
    let save = |name: &str, bytes: &[u8]| {
        write_replacing(&cache.join(name), bytes)
            .map_err(|e| format!("Could not write {name} to the cache: {e}"))
    };
    let bytes: Vec<u8> = words.iter().flat_map(|word| word.to_le_bytes()).collect();
    save(&view.heights, &bytes)?;
    let rows = |each: &mut EachRow| {
        let mut rows = pixels.chunks_exact(size.0 as usize * 3).enumerate();
        rows.try_for_each(|(y, row)| each(y, row))
    };
    let picture = small_picture(size, step, rows).map_err(|fault| match fault {
        Fault::Damaged(_) => "The small picture could not be made.".to_string(),
        Fault::Other(why) => why,
    })?;
    save(&view.picture, &picture)?;
    Ok(view)
}

/// What takes a row of a picture, with its number from the north.
type EachRow<'a> = dyn FnMut(usize, &[u8]) -> Result<(), String> + 'a;

/// The picture of `size` that `rows` gives a row at a time, with `step` by `step` pixels
/// averaged into one, as a PNG.
fn small_picture(
    size: (u32, u32),
    step: u32,
    rows: impl FnOnce(&mut EachRow) -> Result<(), String>,
) -> Result<Vec<u8>, Fault> {
    let (width, height) = (size.0 / step, size.1 / step);
    let step = step as usize;
    let mut sums = vec![[0u32; 3]; width as usize];
    let mut pixels = Vec::with_capacity(width as usize * height as usize * 3);
    let count = (step * step) as u32;
    rows(&mut |y, row| {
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
        Ok(())
    })
    .map_err(|_| Fault::Damaged(Part::Picture))?;
    let picture =
        image::RgbImage::from_raw(width, height, pixels).ok_or(Fault::Damaged(Part::Picture))?;
    let mut png = std::io::Cursor::new(Vec::new());
    picture
        .write_to(&mut png, image::ImageFormat::Png)
        .map_err(|e| format!("Could not encode the small picture: {e}"))?;
    Ok(png.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::temp_dir;
    use crate::tile_set::{self, TileSet};
    use serde_json::json;

    /// A set in a folder with one tile of 256 by 128 elmos, whose picture is 100 on the
    /// even columns and 201 on the others.
    fn demo() -> OwnSet {
        let folder = temp_dir("tile-view");
        let tile: Tile = serde_json::from_value(json!({
            "id": "hill", "name": "Hill", "world": "Demo", "sizeX": 256, "sizeZ": 128,
            "heights": "", "picture": "", "baseHeight": 0, "lowest": 0, "highest": 9,
        }))
        .unwrap();
        let heights: Vec<u16> = (0..33 * 17).collect();
        let mut set = TileSet::new("demo", "Demo");
        tile_set::add_tile(&folder, &mut set, tile, &heights, |_, row| {
            for (x, pixel) in row.as_chunks_mut::<3>().0.iter_mut().enumerate() {
                *pixel = [if x % 2 == 0 { 100 } else { 201 }; 3];
            }
            Ok(())
        })
        .unwrap();
        tile_set::read_tile(folder, "hill").unwrap()
    }

    #[test]
    fn a_view_has_the_average_colours_and_every_height() {
        let set = demo();
        let cache = temp_dir("tile-view-cache");
        let tile = set.tile("hill").unwrap();
        let view = view(&set, tile, 8, &cache).unwrap();
        assert_eq!((view.columns, view.rows), (33, 17));
        let picture = image::open(cache.join(&view.picture)).unwrap().into_rgb8();
        assert_eq!(picture.dimensions(), (32, 16));
        assert!(picture.pixels().all(|pixel| pixel.0 == [151; 3]));
        let bytes = fs::read(cache.join(&view.heights)).unwrap();
        let words: Vec<u16> = bytes
            .as_chunks::<2>()
            .0
            .iter()
            .map(|&pair| u16::from_le_bytes(pair))
            .collect();
        assert_eq!(words, (0..33 * 17).collect::<Vec<u16>>());
    }

    #[test]
    fn a_picture_cut_short_is_an_error() {
        let set = demo();
        let path = set.folder.join("hill.png");
        let bytes = fs::read(&path).unwrap();
        fs::write(&path, &bytes[..bytes.len() / 2]).unwrap();
        let cache = temp_dir("tile-view-cache");
        let error = view(&set, set.tile("hill").unwrap(), 1, &cache).unwrap_err();
        assert!(matches!(error, Fault::Damaged(Part::Picture)), "{error:?}");
    }

    #[test]
    fn a_square_of_the_grid_is_whole_pixels_even_on_a_huge_tile() {
        assert_eq!(step((256, 128), 5), 8);
        assert_eq!(step((256, 128), 4000), 128);
        assert_eq!(step((128 * 1024, 128), 1), 64);
    }
}
