//! The solid that a thing with a front and a back is made as, such as a
//! building, a dish or a lamp (#6496).
//!
//! It stands on one line from west to east. Its front goes straight up from
//! where it meets the ground, and its top is flat. Its back is the same the
//! other way round, so it can show the front's picture as large as the front
//! does. No place on it is far from the one shown next to it, so no pixel is
//! stretched over a side.

use super::{Mask, Through};

/// How much thicker it gets for each pixel in from the outline, as a height on
/// the line of sight. 2 makes a corner that is cut off at 45 degrees.
const BEVEL: f32 = 2.0;

/// The least it is thick, for each pixel it is wide.
const THIN: f32 = 0.12;

/// What is less than one part in this many of its width is a mast or a horn.
const MAST: usize = 8;

/// The same for a tall building that ends in two of them side by side, for at least
/// one part in [`FORK`] of its height. Closing the back from the tips of those to
/// the foot would hang a sheet from them, so each has a back of its own.
/// TA has one, with two in 7 of 100 rows. The next tall building has them in 4.
const HORN: usize = 5;
const FORK: usize = 16;

pub struct Upright {
    width: usize,
    height: usize,
    /// How far each pixel is inside the outline, evened out.
    inside: Vec<f32>,
    /// The row of the line it stands on.
    line: f32,
    /// How far it goes south and north of the line at each column.
    south: Vec<f32>,
    north: Vec<f32>,
    tall: f32,
    forked: bool,
}

impl Upright {
    /// The thing in `mask`, at most `most` tall.
    pub fn of(mask: &Mask, most: f32) -> Self {
        Self::made(mask, most, false)
    }

    /// The same for a building, which can have [`HORN`]s.
    pub fn building(mask: &Mask, most: f32) -> Self {
        Self::made(mask, most, true)
    }

    fn made(mask: &Mask, most: f32, building: bool) -> Self {
        let feet: Vec<Option<f32>> = (0..mask.width)
            .map(|x| Some(mask.column(x)?.1 as f32 + 1.0))
            .collect();
        let foot = feet.iter().flatten().copied().fold(0.0, f32::max);
        let wide = feet.iter().flatten().count() as f32;
        // The top of each column, but for a mast or a horn that sticks up.
        let wider = |part: usize| (wide as usize / part).max(1);
        let forks = (0..mask.height).filter(|&y| {
            let runs = mask.runs(y).into_iter().map(|(from, to)| to - from);
            let runs: Vec<usize> = runs.filter(|&run| run >= wider(MAST)).collect();
            runs.len() > 1 && runs.iter().all(|&run| run < wider(HORN))
        });
        let rows = (0..mask.height).filter(|&y| !mask.runs(y).is_empty());
        let forked = building && most > wide && forks.count() * FORK >= rows.count();
        let mast = wider(if forked { HORN } else { MAST });
        let mut tops: Vec<Option<f32>> = vec![None; mask.width];
        for y in 0..mask.height {
            for (from, to) in mask.runs(y) {
                if to - from >= mast {
                    for top in &mut tops[from..to] {
                        top.get_or_insert(y as f32);
                    }
                }
            }
        }
        let top = tops.iter().flatten().copied().fold(foot, f32::min);
        let shown = (foot - top).max(1.0);
        // The picture shows half its height and then all of its depth.
        let least = (THIN * wide).min(shown / 4.0);
        let tall = most.min(2.0 * (shown - 2.0 * least)).max(1.0);
        let half = (shown - tall / 2.0) / 2.0;
        let line = foot - half;
        let south: Vec<f32> = hull(&feet)
            .into_iter()
            .map(|at| (half - (foot - at)).max(least.min(half)))
            .collect();
        // Its flat top goes as far north as the picture shows it.
        let north: Vec<f32> = (0..mask.width)
            .map(|x| south[x].max(line - tops[x].unwrap_or(line) - tall / 2.0))
            .collect();
        let north = (0..mask.width)
            .map(|x| {
                let near = &north[x.saturating_sub(3)..(x + 4).min(mask.width)];
                near.iter().sum::<f32>() / near.len() as f32
            })
            .collect();
        Self {
            width: mask.width,
            height: mask.height,
            inside: evened(mask, mask.depths(), 2),
            line,
            south,
            north,
            tall,
            forked,
        }
    }

    pub fn through(&self, [x, y]: [f32; 2]) -> Through {
        let at = (x as usize).min(self.width - 1);
        let up = self.line - y;
        // A mast goes straight up from the back edge of the top.
        let back = (2.0 * (up - self.north[at])).max(0.0);
        let front = (2.0 * (up + self.south[at]))
            .clamp(0.0, self.tall)
            .max(back);
        let thick = BEVEL * between(&self.inside, self.width, self.height, [x, y]);
        let middle = (front + back) / 2.0;
        // A horn is as thick as it is wide.
        let least = if self.forked && back >= self.tall {
            thick
        } else {
            1.0
        };
        let half = ((front - back) / 2.0).max(least).min(thick);
        ((middle + half).max(0.0), (middle - half).max(0.0))
    }
}

/// The value at a place between the middles of pixels.
pub fn between(of: &[f32], width: usize, height: usize, [x, y]: [f32; 2]) -> f32 {
    let split = |at: f32, side: usize| {
        let at = (at - 0.5).clamp(0.0, side as f32 - 1.0);
        let first = at as usize;
        (first, (first + 1).min(side - 1), at - first as f32)
    };
    let ((x0, x1, across), (y0, y1, down)) = (split(x, width), split(y, height));
    let row = |y: usize| of[y * width + x0] * (1.0 - across) + of[y * width + x1] * across;
    row(y0) * (1.0 - down) + row(y1) * down
}

/// Each drawn pixel's value, or the mean of those up to `reach` away where that
/// is less, so that an edge stays an edge.
pub fn evened(mask: &Mask, of: Vec<f32>, reach: i32) -> Vec<f32> {
    (0..of.len())
        .map(|at| {
            if !mask.drawn[at] {
                return 0.0;
            }
            let (x, y) = ((at % mask.width) as i32, (at / mask.width) as i32);
            let (mut sum, mut count) = (0.0, 0.0);
            for (x, y) in (y - reach..=y + reach)
                .flat_map(|y| (x - reach..=x + reach).map(move |x| (x, y)))
                .filter(|&(x, y)| mask.get(x, y))
            {
                sum += of[y as usize * mask.width + x as usize];
                count += 1.0;
            }
            of[at].min(sum / count)
        })
        .collect()
}

/// The line round the lowest of `feet` that never bends inwards, at every
/// column. What hangs in the air beside a foot, such as a dish, is above it.
fn hull(feet: &[Option<f32>]) -> Vec<f32> {
    let mut line: Vec<[f32; 2]> = Vec::new();
    for (x, foot) in feet.iter().enumerate() {
        let Some(foot) = foot else { continue };
        let next = [x as f32, *foot];
        while let [.., a, b] = line[..] {
            let turn = (b[0] - a[0]) * (next[1] - a[1]) - (b[1] - a[1]) * (next[0] - a[0]);
            // Down the picture is larger, so a bend outwards turns up.
            if turn < 0.0 {
                break;
            }
            line.pop();
        }
        line.push(next);
    }
    (0..feet.len())
        .map(|x| {
            let x = x as f32;
            let after = line.iter().position(|at| at[0] >= x);
            match after {
                Some(0) => line[0][1],
                Some(n) => {
                    let ([x0, y0], [x1, y1]) = (line[n - 1], line[n]);
                    y0 + (y1 - y0) * (x - x0) / (x1 - x0)
                }
                None => line.last().map_or(0.0, |at| at[1]),
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_horn_beside_another_has_its_own_back() {
        // A body 100 wide, with parts 16 wide that stick up from it.
        let of = |horns: &[usize]| {
            let drawn = (0..100 * 200).map(|at| {
                let (x, y) = (at % 100, at / 100);
                y >= 90 || horns.iter().any(|&from| (from..from + 16).contains(&x))
            });
            Mask {
                width: 100,
                height: 200,
                drawn: drawn.collect(),
            }
        };
        let thick = |horns: &[usize]| {
            let (front, back) = Upright::building(&of(horns), 150.0).through([18.0, 60.0]);
            front - back
        };
        let (alone, beside) = (thick(&[10]), thick(&[10, 74]));
        assert!(beside > 10.0 && beside <= 2.0 * BEVEL * 9.0, "{beside}");
        assert!(alone > beside, "{alone} {beside}");
    }
}
