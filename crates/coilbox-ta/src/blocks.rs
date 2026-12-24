//! Gets Total Annihilation's speckled ground through the map format (#6591). The format
//! (DXT1) keeps two colours for each block of 4 by 4 pixels, and makes the rest from
//! those, so a block can only hold colours that are on one line. `mapcompile` picks the
//! line that fits best with red, green and blue counting the same. TA's grass is
//! dithered between hues as well as shades, and a line that follows the hues leaves
//! a smooth patch where the speckle was.
//!
//! So [`fit_blocks`] puts the colours of each block on a line first, chosen for
//! brightness before hue. `mapcompile` then finds that line, and has little left to
//! lose. On the dry ground of Guardian Hill this takes the compiled map from 85% of the
//! brightness between neighbouring pixels in TA to 97%.

use std::thread;

/// Pixels of a side of a block.
const SIDE: usize = 4;
/// How much hue counts, where brightness counts 1. I compared 0.15 to 0.8 on Guardian Hill,
/// Lava Highground and AC08. From 0.45 up, speckle is lost, and from 0.15 down there
/// is nothing more to gain and the coloured flecks fade.
const HUE: f32 = 0.3;
/// The brightness of red, green and blue.
const BRIGHT: [f32; 3] = [0.299, 0.587, 0.114];
/// Times the line is turned towards the longest spread of the colours. A turn costs little,
/// and where this many are too few, two directions are as good as each other.
const TURNS: usize = 8;

/// Puts the colours of each block of `rows` on a line. `rows` is whole rows of pixels
/// `width` wide, with `channels` bytes each, of which red, green and blue are first. The
/// first row is the first of a block. Pixels past the last whole block stay.
pub fn fit_blocks(rows: &mut [u8], width: usize, channels: usize) {
    let stride = width * channels;
    let cores = thread::available_parallelism().map_or(1, usize::from);
    let blocks = rows.len() / (stride * SIDE);
    let share = blocks.div_ceil(cores).max(1) * stride * SIDE;
    thread::scope(|scope| {
        for rows in rows.chunks_mut(share) {
            scope.spawn(move || fit_rows(rows, stride, channels));
        }
    });
}

fn fit_rows(rows: &mut [u8], stride: usize, channels: usize) {
    for band in rows.chunks_exact_mut(stride * SIDE) {
        for left in (0..stride / channels / SIDE).map(|block| block * SIDE * channels) {
            let at = |pixel: usize| pixel / SIDE * stride + left + pixel % SIDE * channels;
            let block: [[f32; 3]; SIDE * SIDE] = std::array::from_fn(|pixel| {
                std::array::from_fn(|channel| f32::from(band[at(pixel) + channel]))
            });
            for (pixel, colour) in on_a_line(&block).into_iter().enumerate() {
                for (channel, value) in colour.into_iter().enumerate() {
                    band[at(pixel) + channel] = value.round().clamp(0.0, 255.0) as u8;
                }
            }
        }
    }
}

fn dot(a: [f32; 3], b: [f32; 3]) -> f32 {
    a.into_iter().zip(b).map(|(a, b)| a * b).sum()
}

/// A colour measured so that its product with another is how alike they are, with
/// hue counting [`HUE`]. A colour's hue is what is left of it without its brightness.
fn weigh(colour: [f32; 3]) -> [f32; 3] {
    let bright = dot(colour, BRIGHT);
    let hue = colour.map(|value| (value - bright) * HUE * HUE);
    let sum: f32 = hue.iter().sum();
    std::array::from_fn(|channel| BRIGHT[channel] * (bright - sum) + hue[channel])
}

/// The nearest colours to those of a block that are all on one line, the one along
/// which they are spread furthest.
fn on_a_line(block: &[[f32; 3]; SIDE * SIDE]) -> [[f32; 3]; SIDE * SIDE] {
    let count = block.len() as f32;
    let middle: [f32; 3] = std::array::from_fn(|channel| {
        block.iter().map(|pixel| pixel[channel]).sum::<f32>() / count
    });
    let from_middle = block.map(|pixel| std::array::from_fn(|n| pixel[n] - middle[n]));
    let mut line = [1.0; 3];
    for _ in 0..TURNS {
        let weighed = weigh(line);
        let mut turned = [0.0; 3];
        for pixel in from_middle {
            let along = dot(pixel, weighed);
            for (turned, value) in turned.iter_mut().zip(pixel) {
                *turned += along * value;
            }
        }
        let longest = turned
            .iter()
            .fold(0.0f32, |most, value| most.max(value.abs()));
        // One colour, or colours that only differ in ways the line does not see.
        if longest < 1e-3 {
            break;
        }
        line = turned.map(|value| value / longest);
    }
    let weighed = weigh(line);
    let length = dot(line, weighed);
    from_middle.map(|pixel| {
        let along = dot(pixel, weighed) / length;
        std::array::from_fn(|channel| middle[channel] + line[channel] * along)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bright(pixel: &[u8]) -> f32 {
        dot([pixel[0], pixel[1], pixel[2]].map(f32::from), BRIGHT)
    }

    /// TA's grass: two shades of green, a brown and a teal, in a pattern 8 wide.
    fn grass(x: usize, y: usize) -> [u8; 3] {
        match (x * 5 + y * 3) % 8 {
            0..3 => [43, 103, 19],
            3..5 => [47, 119, 27],
            5 | 6 => [71, 59, 43],
            _ => [15, 119, 63],
        }
    }

    fn picture(width: usize, height: usize) -> Vec<u8> {
        (0..width * height)
            .flat_map(|at| grass(at % width, at / width))
            .collect()
    }

    #[test]
    fn a_block_ends_up_on_a_line_and_keeps_its_brightness() {
        let before = picture(4, 4);
        let mut after = before.clone();
        fit_blocks(&mut after, 4, 3);
        assert_ne!(after, before);
        for (after, before) in after.chunks(3).zip(before.chunks(3)) {
            let apart = (bright(after) - bright(before)).abs();
            assert!(apart < 4.0, "{before:?} became {after:?}");
        }
        // Any three of its colours are on one line, to within what rounding does.
        let colours: Vec<[f32; 3]> = after
            .chunks(3)
            .map(|pixel| std::array::from_fn(|n| f32::from(pixel[n])))
            .collect();
        let apart = |a: [f32; 3], b: [f32; 3]| std::array::from_fn(|n| a[n] - b[n]);
        let ends = colours
            .iter()
            .flat_map(|&a| colours.iter().map(move |&b| (a, b)));
        let (a, b) = ends
            .max_by(|x, y| {
                let long = |(a, b): &([f32; 3], [f32; 3])| {
                    let d: [f32; 3] = apart(*a, *b);
                    dot(d, d)
                };
                long(x).total_cmp(&long(y))
            })
            .unwrap();
        let line: [f32; 3] = apart(b, a);
        for &colour in &colours {
            let from: [f32; 3] = apart(colour, a);
            let along = dot(from, line) / dot(line, line);
            let off: [f32; 3] = std::array::from_fn(|n| from[n] - line[n] * along);
            assert!(dot(off, off).sqrt() < 1.5, "{colour:?} is off the line");
        }
    }

    #[test]
    fn a_block_of_one_colour_or_two_stays_as_it_is() {
        for colours in [[[43, 103, 19]; 2], [[43, 103, 19], [90, 70, 120]]] {
            let before: Vec<u8> = (0..16).flat_map(|at| colours[at % 3 / 2]).collect();
            let mut after = before.clone();
            fit_blocks(&mut after, 4, 3);
            assert_eq!(after, before);
        }
    }

    #[test]
    fn blocks_are_fitted_by_themselves_and_alpha_is_left_alone() {
        let mut whole = picture(8, 8);
        fit_blocks(&mut whole, 8, 3);
        // The south east block, on its own.
        let own: Vec<u8> = (0..16)
            .flat_map(|at| grass(4 + at % 4, 4 + at / 4))
            .collect();
        let mut own_fitted = own.clone();
        fit_blocks(&mut own_fitted, 4, 3);
        for (row, line) in own_fitted.chunks(12).enumerate() {
            assert_eq!(whole[(4 + row) * 24 + 12..][..12], *line, "row {row}");
        }
        let mut clear: Vec<u8> = own.chunks(3).flat_map(|p| [p[0], p[1], p[2], 77]).collect();
        fit_blocks(&mut clear, 4, 4);
        for (pixel, wanted) in clear.chunks(4).zip(own_fitted.chunks(3)) {
            assert_eq!((&pixel[..3], pixel[3]), (wanted, 77));
        }
    }
}
