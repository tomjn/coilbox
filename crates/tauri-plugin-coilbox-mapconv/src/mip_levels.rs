//! The author's smaller pictures of the ground, for a ground that Compile drew on (#7419).
//!
//! A map keeps each square of 32 by 32 pixels at a half, a quarter and an eighth of its size
//! too, for a camera that is far away. A square that nothing was drawn on keeps the author's
//! own, and one that changed gets what `mapcompile` would make of it.

use std::fs::File;
use std::io::BufReader;
use std::path::Path;

use image::{imageops::FilterType, DynamicImage, RgbImage, RgbaImage};

use crate::archive::archive_root;
use crate::ground_picture::{Ground, SOLID};
use crate::project_files;
use crate::sidecar::CompileOpts;
use crate::Cancel;

/// The side of a square of the ground in pixels.
const SQUARE: usize = 32;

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

/// The squares of the picture at `drawn` that are not as in the `author`'s, by their place in
/// the rows from the north west, with their smaller pictures. The drawn picture is read by the
/// row, because two pictures of a large map do not fit in memory.
fn changed(author: &Ground, drawn: &Path, cancel: &Cancel) -> Result<Vec<(usize, Levels)>, String> {
    let fail = |e: &dyn std::fmt::Display| format!("could not read {}: {e}", drawn.display());
    let file = File::open(drawn).map_err(|e| fail(&e))?;
    let decoder = png::Decoder::new(BufReader::new(file));
    let mut reader = decoder.read_info().map_err(|e| fail(&e))?;
    let info = reader.info();
    let channels = info.color_type.samples();
    if (info.width, info.height) != author.size || info.bit_depth != png::BitDepth::Eight {
        return Err(fail(&"it is not the picture that Compile wrote"));
    }
    let width = author.size.0 as usize;
    let mut found = Vec::new();
    let mut band = Vec::with_capacity(SQUARE * width * channels);
    for row in 0..author.size.1 as usize / SQUARE {
        cancel.check()?;
        band.clear();
        for _ in 0..SQUARE {
            let line = reader.next_row().map_err(|e| fail(&e))?;
            band.extend_from_slice(line.ok_or_else(|| fail(&"it ends early"))?.data());
        }
        let above = &author.pixels[row * SQUARE * width * author.channels..];
        // Without a hole in the author's there is none, whatever the alpha says.
        let pixel = |from: &[u8], channels: usize, at: usize| {
            let pixel = &from[at * channels..][..channels];
            let solid = author.channels == 3 || channels == 3 || pixel[3] >= SOLID;
            solid.then(|| [pixel[0], pixel[1], pixel[2]])
        };
        for column in 0..width / SQUARE {
            let places =
                (0..SQUARE * SQUARE).map(|at| at / SQUARE * width + column * SQUARE + at % SQUARE);
            let same = |at| pixel(&band, channels, at) == pixel(above, author.channels, at);
            if places.clone().all(same) {
                continue;
            }
            let square: Vec<u8> = places
                .flat_map(|at| match pixel(&band, channels, at) {
                    Some([red, green, blue]) => [red, green, blue, 255],
                    None => [0; 4],
                })
                .collect();
            let half = halve(&square, SQUARE);
            let quarter = halve(&half, SQUARE / 2);
            let eighth = halve(&quarter, SQUARE / 4);
            found.push((row * width / SQUARE + column, [half, quarter, eighth]));
        }
    }
    Ok(found)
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
        channels,
        mut pixels,
        ..
    } = Ground::new(picture);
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

/// The options with smaller pictures that show what was drawn on the ground. `author` is the
/// main texture from before that. The files of the author are kept: these are copies in
/// `out_dir`. Where every square changed there is nothing of the author's left, and
/// `mapcompile` makes the same pictures itself, as it does of a level that the author has not.
///
/// # Errors
///
/// Says which picture cannot be read or written, and stops when the run is cancelled.
pub fn apply(
    mut opts: CompileOpts,
    author: &str,
    out_dir: &Path,
    cancel: &Cancel,
) -> Result<CompileOpts, String> {
    let mips = [&mut opts.mip1, &mut opts.mip2, &mut opts.mip3];
    if opts.maintexture == author || mips.iter().all(|mip| mip.is_none()) {
        return Ok(opts);
    }
    // `mapcompile` runs in `out_dir`, so a relative path starts there.
    let source = out_dir.join(author);
    let picture = crate::open_image(&source)
        .map_err(|e| format!("could not read {}: {e}", source.display()))?;
    let author = Ground::new(picture);
    let size = author.size;
    // `mapcompile` says why it will not take a picture of such a size.
    if [size.0, size.1]
        .iter()
        .any(|side| side % SQUARE as u32 != 0)
    {
        return Ok(opts);
    }
    let changed = changed(&author, &out_dir.join(&opts.maintexture), cancel)?;
    drop(author);
    let squares = (size.0 as usize / SQUARE) * (size.1 as usize / SQUARE);
    for (level, mip) in mips.into_iter().enumerate() {
        cancel.check()?;
        if changed.len() == squares {
            *mip = None;
        }
        let Some(source) = mip.as_deref() else {
            continue;
        };
        let size = (size.0 >> (level + 1), size.1 >> (level + 1));
        let picture = follow(&out_dir.join(source), size, level, &changed)?;
        let path = out_dir.join(format!("coilbox-mip{}.png", level + 1));
        project_files::save_picture(archive_root(out_dir), &path, picture)?;
        *mip = Some(path.to_string_lossy().into_owned());
    }
    Ok(opts)
}

#[cfg(test)]
pub(crate) mod tests;
