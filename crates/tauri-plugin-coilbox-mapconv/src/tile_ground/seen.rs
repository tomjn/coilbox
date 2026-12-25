//! The ground of the whole map as it is seen, tiles and all, for ground to be added beside
//! it (issue #6656).

use image::DynamicImage;

use super::*;
use crate::patch_ground::Water;

/// How many pixels in from a side its colour is taken.
const DEEP: usize = 8;

/// How high the ground is at each sample with its tiles and patches, in elmos above the
/// water. `words` are the
/// author's, as Compile reads them.
///
/// # Errors
///
/// As [`apply`].
pub(crate) fn heights(
    placed: &Placed,
    words: Vec<u16>,
    size: (u32, u32),
    range: (f64, f64),
    cancel: &Cancel,
) -> Result<Vec<f64>, String> {
    placed.check()?;
    let sets = read_sets(Path::new(&placed.folder), &placed.tiles)?;
    let found = find(&placed.tiles, &sets)?;
    let land = Land::new(&found, size)?;
    let (words, range) = combine(&land, placed.blend, &found, words, range, cancel)?;
    let (words, range) = placed.raise(words, &land, range, cancel)?;
    Ok(words.iter().map(|&word| height_of(word, range)).collect())
}

/// The mean colour along the west, east, north and south sides, as Compile writes them with
/// the tiles and the patches.
///
/// # Errors
///
/// As [`apply`].
pub(crate) fn side_colours(
    placed: &Placed,
    picture: DynamicImage,
    words: Vec<u16>,
    range: (f64, f64),
    cancel: &Cancel,
) -> Result<[[u8; 3]; 4], String> {
    placed.check()?;
    if let Some(paint) = &placed.paint {
        paint.check()?;
    }
    let sets = read_sets(Path::new(&placed.folder), &placed.tiles)?;
    let found = find(&placed.tiles, &sets)?;
    let land = Land::new(&found, (picture.width(), picture.height()))?;
    let (words, range) = combine(&land, placed.blend, &found, words, range, cancel)?;
    let (words, range) = placed.raise(words, &land, range, cancel)?;
    let patches = placed.patches.as_ref();
    let floor = placed.paint.as_ref();
    let floor = floor.map(|paint| Floor::new(paint, land.owners.columns(), &words, range));
    let water = patches
        .and_then(|patches| patches.paint.as_ref())
        .map(|paint| {
            paint.check()?;
            let size = (picture.width(), picture.height());
            Ok::<_, String>(Water::new(paint, words.clone(), range, size))
        })
        .transpose()?;
    let ground = Ground::new(picture);
    let (across, down) = (land.owners.across, land.owners.down);
    let side = |columns: Range<usize>, rows: Range<usize>, pixels: [Range<usize>; 2]| {
        let mut part = ground.part(&columns, &rows);
        cut::draw_tiles(
            &mut part,
            (&found, &land),
            (&columns, &rows),
            placed.blend,
            floor.as_ref(),
            cancel,
        )?;
        if let Some(patches) = patches {
            patches.draw(&mut part, water.as_ref(), cancel)?;
        }
        Ok::<_, String>(part.mean(pixels))
    };
    let (first, last) = (0..DEEP, SQUARE - DEEP..SQUARE);
    Ok([
        side(0..1, 0..down, [first.clone(), 0..down * SQUARE])?,
        side(
            across - 1..across,
            0..down,
            [last.clone(), 0..down * SQUARE],
        )?,
        side(0..across, 0..1, [0..across * SQUARE, first])?,
        side(0..across, down - 1..down, [0..across * SQUARE, last])?,
    ])
}

impl Ground {
    /// The mean of the pixels in these columns and rows, without those that are holes unless
    /// all are.
    fn mean(&self, [columns, rows]: [Range<usize>; 2]) -> [u8; 3] {
        let line = self.size.0 as usize * self.channels;
        let pixels = || {
            rows.clone().flat_map(|y| {
                self.pixels[y * line..][columns.start * self.channels..columns.end * self.channels]
                    .chunks_exact(self.channels)
            })
        };
        let solid = |pixel: &&[u8]| pixel.get(3).is_none_or(|&alpha| alpha >= SOLID);
        let any = pixels().any(|pixel| solid(&pixel));
        let (mut sums, mut count) = ([0u64; 3], 0u64);
        for pixel in pixels().filter(|pixel| !any || solid(pixel)) {
            for (sum, &part) in sums.iter_mut().zip(pixel) {
                *sum += u64::from(part);
            }
            count += 1;
        }
        sums.map(|sum| ((sum + count / 2) / count.max(1)) as u8)
    }
}
