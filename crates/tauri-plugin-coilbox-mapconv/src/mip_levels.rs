//! The author's smaller pictures of the ground, for a ground that Compile drew on (#7419).
//!
//! A map keeps each square of 32 by 32 pixels at a half, a quarter and an eighth of its size
//! too, for a camera that is far away. A square that nothing was drawn on keeps the author's
//! own, and one that changed gets what `mapcompile` would make of it.

use std::path::Path;
use std::thread;

use image::{imageops::FilterType, DynamicImage, RgbImage, RgbaImage};
use sha2::{Digest, Sha256};

use crate::archive::archive_root;
use crate::ground_picture::{Ground, SOLID};
use crate::project_files;
use crate::sidecar::CompileOpts;
use crate::Cancel;

/// The side of a square of the ground in pixels.
pub(crate) const SQUARE: usize = 32;

/// The smaller pictures of one square, four bytes a pixel, the largest first.
type Levels = [Vec<u8>; 3];

/// The next smaller picture of a square of `side` pixels, by the rule of `mapcompile`: the
/// mean of the solid ones of each four pixels, and a hole where under two of them are solid.
fn halve(above: &[u8], side: usize) -> Vec<u8> {
    let half = side / 2;
    let mut below = Vec::with_capacity(half * half * 4);
    for at in 0..half * half {
        let first = at / half * 2 * side + at % half * 2;
        let four = [first, first + 1, first + side, first + side + 1];
        let four = four.map(|at| &above[at * 4..][..4]);
        let solid: Vec<_> = four.iter().filter(|pixel| pixel[3] >= SOLID).collect();
        let count = solid.len() as u16;
        if count < 2 {
            below.extend([0; 4]);
            continue;
        }
        for channel in 0..3 {
            let sum: u16 = solid.iter().map(|pixel| u16::from(pixel[channel])).sum();
            below.push(((sum + count / 2) / count) as u8);
        }
        below.push(255);
    }
    below
}

/// A hash of each square of a ground picture, row by row from the north west. Two pictures of a
/// large map do not fit in memory, so the author's own is known by these once it is drawn on.
pub(crate) type Prints = Vec<[u8; 32]>;

/// The pixels of the square at `column`, four bytes each, and all 0 for a hole. `rows` are the
/// [`SQUARE`] rows of the ground that it is in.
fn square(rows: &[u8], channels: usize, column: usize) -> Vec<u8> {
    let stride = rows.len() / SQUARE;
    let across = column * SQUARE * channels..(column + 1) * SQUARE * channels;
    let mut square = Vec::with_capacity(SQUARE * SQUARE * 4);
    for line in rows.chunks_exact(stride) {
        for pixel in line[across.clone()].chunks_exact(channels) {
            // Without a hole in the author's there is none, and then there is no alpha.
            if pixel.get(3).is_none_or(|&alpha| alpha >= SOLID) {
                square.extend([pixel[0], pixel[1], pixel[2], 255]);
            } else {
                square.extend([0; 4]);
            }
        }
    }
    square
}

/// The rows of the ground that a line of squares is in, by its number.
fn rows_of<'a>(ground: &'a Ground, line: usize) -> &'a [u8] {
    let bytes = ground.size.0 as usize * ground.channels * SQUARE;
    &ground.pixels[line * bytes..][..bytes]
}

/// The hashes of a line of squares, which these [`SQUARE`] rows of the ground are.
pub(crate) fn prints_of(rows: &[u8], channels: usize) -> Prints {
    let across = rows.len() / SQUARE / channels / SQUARE;
    let print = |column| Sha256::digest(square(rows, channels, column)).into();
    (0..across).map(print).collect()
}

/// The hashes of the squares of `ground`, which is a whole map.
///
/// # Errors
///
/// Stops when the run is cancelled.
pub(crate) fn prints(ground: &Ground, cancel: &Cancel) -> Result<Prints, String> {
    let mut lines = vec![Vec::new(); ground.size.1 as usize / SQUARE];
    let cores = thread::available_parallelism().map_or(1, usize::from);
    let share = lines.len().div_ceil(cores).max(1);
    thread::scope(|scope| {
        for (n, lines) in lines.chunks_mut(share).enumerate() {
            scope.spawn(move || {
                for (at, line) in lines.iter_mut().enumerate() {
                    if cancel.check().is_err() {
                        return;
                    }
                    *line = prints_of(rows_of(ground, n * share + at), ground.channels);
                }
            });
        }
    });
    cancel.check()?;
    Ok(lines.concat())
}

/// The squares of the ground that are not as in the author's, by their place in the rows from
/// the north west, with their smaller pictures.
pub(crate) enum Changed {
    Some(Vec<(usize, Levels)>),
    /// Nothing of the author's is left.
    All,
}

impl Changed {
    /// Compares `drawn` with what [`prints`] answered for the `author`'s.
    ///
    /// # Errors
    ///
    /// Stops when the run is cancelled.
    pub fn new(author: &Prints, drawn: &Ground, cancel: &Cancel) -> Result<Self, String> {
        let now = prints(drawn, cancel)?;
        let changed = (0..now.len()).filter(|&at| now[at] != author[at]);
        let changed: Vec<usize> = changed.collect();
        if changed.len() == now.len() {
            return Ok(Self::All);
        }
        let across = drawn.size.0 as usize / SQUARE;
        let mut squares = Vec::with_capacity(changed.len());
        for at in changed {
            cancel.check()?;
            let rows = rows_of(drawn, at / across);
            let half = halve(&square(rows, drawn.channels, at % across), SQUARE);
            let quarter = halve(&half, SQUARE / 2);
            let eighth = halve(&quarter, SQUARE / 4);
            squares.push((at, [half, quarter, eighth]));
        }
        Ok(Self::Some(squares))
    }
}

/// The author's picture at `source`, at `size`, with the changed squares put in. `level` is 0
/// for the largest.
fn follow(
    source: &Path,
    size: (u32, u32),
    level: usize,
    changed: &[(usize, Levels)],
) -> Result<DynamicImage, String> {
    let mut picture = crate::open_image(source)
        .map_err(|e| format!("could not read {}: {e}", source.display()))?;
    if (picture.width(), picture.height()) != size {
        picture = picture.resize_exact(size.0, size.1, FilterType::Triangle);
    }
    let Ground {
        channels, pixels, ..
    } = Ground::new(picture);
    let mut pixels = pixels.into_vec();
    let side = SQUARE >> (level + 1);
    let width = size.0 as usize;
    let across = width / side;
    for (at, levels) in changed {
        let first = at / across * side * width + at % across * side;
        for (n, pixel) in levels[level].as_chunks::<4>().0.iter().enumerate() {
            let to = (first + n / side * width + n % side) * channels;
            pixels[to..][..channels].copy_from_slice(&pixel[..channels]);
        }
    }
    let written: Option<DynamicImage> = if channels == 4 {
        RgbaImage::from_raw(size.0, size.1, pixels).map(Into::into)
    } else {
        RgbImage::from_raw(size.0, size.1, pixels).map(Into::into)
    };
    written.ok_or_else(|| format!("{} is the wrong size", source.display()))
}

/// Whether the author has smaller pictures of a ground of `size` to put the changes in.
pub(crate) fn has_any(opts: &CompileOpts, size: (u32, u32)) -> bool {
    let mips = [&opts.mip1, &opts.mip2, &opts.mip3];
    // `mapcompile` says why it will not take a picture of another size.
    let is_whole = |side: u32| side.is_multiple_of(SQUARE as u32);
    mips.iter().any(|mip| mip.is_some()) && is_whole(size.0) && is_whole(size.1)
}

/// The options with smaller pictures that show what was drawn on a ground of `size`. The files
/// of the author are kept: these are copies in `out_dir`. Where every square changed there is
/// nothing of the author's left, and `mapcompile` makes the same pictures itself, as it does of
/// a level that the author has not.
///
/// # Errors
///
/// Says which picture cannot be read or written, and stops when the run is cancelled.
pub fn apply(
    mut opts: CompileOpts,
    changed: &Changed,
    size: (u32, u32),
    out_dir: &Path,
    cancel: &Cancel,
) -> Result<CompileOpts, String> {
    let mips = [&mut opts.mip1, &mut opts.mip2, &mut opts.mip3];
    for (level, mip) in mips.into_iter().enumerate() {
        cancel.check()?;
        let Changed::Some(changed) = changed else {
            *mip = None;
            continue;
        };
        let Some(source) = mip.as_deref() else {
            continue;
        };
        let size = (size.0 >> (level + 1), size.1 >> (level + 1));
        // `mapcompile` runs in `out_dir`, so a relative path starts there.
        let picture = follow(&out_dir.join(source), size, level, changed)?;
        let path = out_dir.join(format!("coilbox-mip{}.png", level + 1));
        project_files::save_picture(archive_root(out_dir), &path, picture)?;
        *mip = Some(path.to_string_lossy().into_owned());
    }
    Ok(opts)
}

#[cfg(test)]
pub(crate) mod tests;
