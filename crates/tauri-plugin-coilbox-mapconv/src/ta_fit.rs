//! Fits a Total Annihilation map's ground to a size the map compiler takes.
//!
//! A side of the ground picture must be a multiple of 1024 pixels. A side that
//! is not is cropped to the multiple below or padded to the one above by
//! mirroring, each axis by itself. The strip at the north with no art is
//! filled the same way.

use serde::Deserialize;

/// Pixels of a side of the ground picture that the compiler takes.
const STEP: usize = 1024;
/// Ground picture pixels in one map size unit.
const UNIT: usize = 512;
/// TA never shows this much of the right edge.
const HIDDEN_ACROSS: usize = 32;
/// Nor this much of the bottom edge.
const HIDDEN_DOWN: usize = 128;

/// What to do with a side that is not a multiple of 1024 pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Fit {
    Crop,
    Pad,
}

/// One side of the fitted ground.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Axis {
    /// The new length in pixels, a multiple of 1024.
    pub size: usize,
    /// What to add to a place in the TA map to get its place in the new one.
    /// Negative for a crop.
    pub offset: isize,
    /// The part of the TA map, in pixels, that is kept and mirrored: from
    /// `first` up to `end`.
    first: usize,
    end: usize,
}

impl Axis {
    /// The TA pixel that pixel `at` of the new side shows.
    pub fn pixel(&self, at: usize) -> usize {
        let length = (self.end - self.first) as isize;
        let into = (at as isize - self.offset - self.first as isize).rem_euclid(2 * length);
        self.first
            + if into < length {
                into
            } else {
                2 * length - 1 - into
            } as usize
    }

    /// The new place of the TA place `at`, or nothing when it falls outside
    /// the new side.
    pub fn place(&self, at: f64) -> Option<f64> {
        let placed = at + self.offset as f64;
        (0.0..self.size as f64).contains(&placed).then_some(placed)
    }

    /// Whether the new side's ground at the TA place `at` is the TA map's own,
    /// and not a mirrored fill over it.
    pub fn shows(&self, at: f64) -> bool {
        (self.first as f64..=self.end as f64).contains(&at)
    }

    /// The places in padded or mirrored ground that show the TA place `at`
    /// again, not counting its own.
    pub fn mirrored(&self, at: f64) -> Vec<f64> {
        let (first, end) = (self.first as f64, self.end as f64);
        if !(first..end).contains(&at) {
            return Vec::new();
        }
        let length = end - first;
        let start = first + self.offset as f64;
        let size = self.size as f64;
        // Only a made up map is small enough to be mirrored more than once.
        let times = (size / (2.0 * length)) as i32 + 2;
        (-times..=times)
            .flat_map(|turn| {
                let line = start + 2.0 * length * f64::from(turn);
                [line + (at - first), line - (at - first)]
            })
            .filter(|place| (0.0..size).contains(place))
            .filter(|place| !(start..start + length).contains(place))
            .collect()
    }

    /// The same for a height sample. Samples are on the lines between cells, so
    /// they mirror about a line and not between two pixels.
    pub fn sample(&self, at: usize, spacing: usize) -> usize {
        let length = ((self.end - self.first) / spacing) as isize;
        let first = (self.first / spacing) as isize;
        let into = (at as isize - self.offset / spacing as isize - first).rem_euclid(2 * length);
        (first
            + if into <= length {
                into
            } else {
                2 * length - into
            }) as usize
    }
}

/// Both sides of the fitted ground.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Fitted {
    pub across: Axis,
    pub down: Axis,
}

impl Fitted {
    /// The new width and height in map size units.
    pub fn units(&self) -> (u32, u32) {
        (
            (self.across.size / UNIT) as u32,
            (self.down.size / UNIT) as u32,
        )
    }
}

/// Fits ground of `width` by `height` pixels, whose top `north` pixels have no
/// art. `None` if `fit` is Crop and a side is too short to crop.
pub fn fit(width: usize, height: usize, north: usize, fit: Fit) -> Option<Fitted> {
    // Sides are multiples of 32, so a strip that is one too leaves every offset
    // a multiple of 16, in line with the heights and the cells.
    let north = north.next_multiple_of(32);
    Some(Fitted {
        across: axis(width, HIDDEN_ACROSS, 0, fit)?,
        down: axis(height, HIDDEN_DOWN, north, fit)?,
    })
}

/// Whether either side needs the author to choose Crop or Pad.
pub fn needs_fit(width: usize, height: usize) -> bool {
    needs(width, HIDDEN_ACROSS) || needs(height, HIDDEN_DOWN)
}

fn needs(length: usize, hidden: usize) -> bool {
    let over = length % STEP;
    over != 0 && (over > hidden || length < STEP)
}

/// `north` is the strip at the start of the side with no art.
fn axis(length: usize, hidden: usize, north: usize, fit: Fit) -> Option<Axis> {
    let over = length % STEP;
    let (size, offset, end) = if !needs(length, hidden) {
        let size = length - over;
        (size, 0, size)
    } else if fit == Fit::Crop {
        if length < STEP {
            return None;
        }
        // The hidden edge goes first, then the north strip, then both ends.
        let rest = over - hidden;
        let strip = rest.min(north);
        let start = strip + (rest - strip) / 2;
        let size = length - over;
        (size, -(start as isize), start + size)
    } else {
        let size = length - over + STEP;
        let shown = length.saturating_sub(hidden);
        (size, ((size - length) / 2) as isize, shown)
    };
    // Only a made up map is so small that this leaves nothing to mirror.
    let (first, end) = if north < end {
        (north, end)
    } else {
        (0, length)
    };
    Some(Axis {
        size,
        offset,
        first,
        end,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_side_that_fits_is_left_alone() {
        let fitted = fit(2048, 4096, 0, Fit::Pad).unwrap();
        assert_eq!((fitted.across.size, fitted.across.offset), (2048, 0));
        assert_eq!(fitted.units(), (4, 8));
        assert!(!needs_fit(2048, 4096));
        assert_eq!(fitted.down.pixel(4095), 4095);
    }

    #[test]
    fn a_little_over_is_cut_from_the_hidden_edge() {
        assert!(!needs_fit(2048 + 32, 2048 + 128));
        for choice in [Fit::Crop, Fit::Pad] {
            let fitted = fit(2048 + 32, 2048 + 128, 0, choice).unwrap();
            assert_eq!((fitted.across.size, fitted.across.offset), (2048, 0));
            assert_eq!((fitted.down.size, fitted.down.offset), (2048, 0));
        }
        assert!(needs_fit(2048 + 64, 2048));
        assert!(needs_fit(2048, 2048 + 160));
    }

    #[test]
    fn crop_takes_the_hidden_edge_then_the_north_strip_then_both_ends() {
        // 512 over: 128 hidden, 64 strip, 160 from each end.
        let down = fit(2048, 2560, 64, Fit::Crop).unwrap().down;
        assert_eq!((down.size, down.offset), (2048, -224));
        assert_eq!(down.pixel(0), 224);
        assert_eq!(down.pixel(2047), 2271);
        // A strip longer than what is left to take is mirrored for the rest.
        let down = fit(2048, 2048 + 160, 128, Fit::Crop).unwrap().down;
        assert_eq!((down.size, down.offset), (2048, -32));
        assert_eq!((down.pixel(0), down.pixel(96)), (223, 128));
    }

    #[test]
    fn pad_adds_to_both_ends_by_mirroring_what_is_shown() {
        let fitted = fit(2560, 2560, 0, Fit::Pad).unwrap();
        assert_eq!((fitted.across.size, fitted.across.offset), (3072, 256));
        assert_eq!((fitted.down.size, fitted.down.offset), (3072, 256));
        // The first pixel of the TA map, and its reflection before it.
        assert_eq!(fitted.across.pixel(256), 0);
        assert_eq!(fitted.across.pixel(255), 0);
        assert_eq!(fitted.across.pixel(254), 1);
        // The hidden edge is not copied: 2560 - 32 is the end.
        assert_eq!(fitted.across.pixel(256 + 2527), 2527);
        assert_eq!(fitted.across.pixel(256 + 2528), 2527);
    }

    #[test]
    fn heights_mirror_about_the_same_line_as_the_art() {
        let across = fit(2560, 2560, 0, Fit::Pad).unwrap().across;
        // Sample 32 is the line at pixel 256, the TA map's west edge.
        assert_eq!(across.sample(32, 8), 0);
        assert_eq!(across.sample(31, 8), 1);
        assert_eq!(across.sample(33, 8), 1);
        let down = fit(2048, 2048, 64, Fit::Pad).unwrap().down;
        assert_eq!(down.sample(8, 8), 8);
        assert_eq!(down.sample(7, 8), 9);
        assert_eq!(down.pixel(63), 64);
        assert_eq!(down.pixel(64), 64);
    }

    #[test]
    fn every_offset_is_a_multiple_of_16() {
        for length in (1024..=4096).step_by(32) {
            for north in 0..=128 {
                for choice in [Fit::Crop, Fit::Pad] {
                    let fitted = fit(length, length, north, choice).unwrap();
                    for side in [fitted.across, fitted.down] {
                        assert_eq!(side.size % STEP, 0, "{length} {north}");
                        assert_eq!(side.offset % 16, 0, "{length} {north}");
                    }
                }
            }
        }
    }

    #[test]
    fn a_new_place_shows_the_pixel_it_came_from() {
        for length in [512, 1024 + 512, 2560, 3072 + 160] {
            for north in [0, 64] {
                for choice in [Fit::Crop, Fit::Pad] {
                    let Some(fitted) = fit(length, length, north, choice) else {
                        continue;
                    };
                    let side = fitted.down;
                    // Every new pixel of the kept or mirrored ground is found,
                    // and shows the pixel that was asked about.
                    let mut found = vec![false; side.size];
                    for pixel in side.first..side.end {
                        let at = pixel as f64 + 0.5;
                        for place in side.place(at).into_iter().chain(side.mirrored(at)) {
                            assert_eq!(side.pixel(place as usize), pixel, "{length} {north}");
                            found[place as usize] = true;
                        }
                    }
                    assert!(found.iter().all(|&shown| shown), "{length} {north}");
                }
            }
        }
    }

    #[test]
    fn a_side_under_1024_can_only_be_padded() {
        assert!(needs_fit(512, 2048));
        assert_eq!(fit(512, 2048, 0, Fit::Crop), None);
        assert_eq!(fit(512, 2048, 0, Fit::Pad).unwrap().across.size, 1024);
    }
}
