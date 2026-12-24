//! The shapes of a statue and of rubble (#6577).

use super::upright::{between, evened};
use super::{bulge, Mask, Picture, Through};

/// How far the front of a statue stands out for each pixel in from the outline, as a
/// height on the line of sight. More, and its edges would be stretched when seen from
/// the side.
const RELIEF: f32 = 0.6;

/// How far a statue goes back at its thickest, for each pixel that it is wide there.
const DEEP: f32 = 0.55;

/// How steep the sides are at the outline, for [`bulge`].
const SIDES: f32 = 2.2;

/// How much lower each row near a top is than a flat front would have it. TA looks down
/// on a round top, so half of what it shows there is depth. A flat one would be twice as
/// tall, and come to an edge.
const TOP: f32 = 1.5;

/// How many rows of a part are its top, for each pixel of half its width, and the most.
const TOP_ROWS: f32 = 1.1;
const MOST_TOP: f32 = 15.0;

/// How many times as many it is for the head of something wider than it is tall, such as a
/// figure that kneels. TA looks right down on that, so its picture is mostly depth. The
/// head starts in this part of its rows.
const SQUAT: f32 = 1.8;
const HEAD: f32 = 0.2;

/// How far back it goes for each pixel across where it is a side and not the back.
const STEEP: f32 = 1.5;

/// How many pixels in from the outline the picture on its sides starts.
const EDGE: f32 = 2.0;

/// A statue: a figure that is as thick at each place as it is wide there, so that legs
/// are thin and a chest is thick. Its front is almost flat, and its sides go back from
/// the outline.
pub struct Figure {
    width: usize,
    height: usize,
    /// The row of the ground, and how tall it is for each row above that.
    foot: f32,
    rise: f32,
    /// How far it stands out to the south and goes back to the north, as heights on
    /// the line of sight.
    front: Vec<f32>,
    back: Vec<f32>,
    /// How much lower it is than a flat front, near its top.
    drop: Vec<f32>,
}

impl Figure {
    /// The one in `mask`, which stands at row `foot` and leans to the north as far as
    /// `upright` is less than 1.
    pub fn of(mask: &Mask, foot: f32, upright: f32) -> Self {
        let whole = mask.closed(1);
        let depths = whole.depths();
        let inside = evened(&whole, evened(&whole, depths.clone(), 2), 2);
        let half = halves(&whole, &depths);
        let half = evened(&whole, evened(&whole, half, 3), 3);
        let back = depths
            .iter()
            .zip(&half)
            // Twice as high as it goes back.
            .map(|(depth, half)| 4.0 * DEEP * half * bulge(1.0 - depth / half.max(1.0), SIDES))
            .collect();
        // Going by the top of a part, and not of each tooth of a wheel.
        let [left, top, right, foot_row] = mask.edges();
        let head = if right - left > 1.3 * (foot_row - top) {
            top + HEAD * (foot_row - top)
        } else {
            0.0
        };
        let blunt = mask.closed(6);
        let wide = halves(&blunt, &blunt.depths());
        let mut drop = vec![0.0; half.len()];
        for x in 0..mask.width {
            for [top, foot] in blunt.rows(x) {
                let squat = if (top as f32) < head { SQUAT } else { 1.0 };
                for at in (top..foot).map(|y| y * mask.width + x) {
                    let rows = squat * (TOP_ROWS * wide[at]).min(MOST_TOP);
                    drop[at] = TOP * (rows - (at / mask.width - top) as f32).max(0.0);
                }
            }
        }
        let drop = (0..2).fold(drop, |drop, _| mean(&whole, &drop, 3));
        Self {
            width: mask.width,
            height: mask.height,
            foot,
            rise: 2.0 * upright,
            front: inside.iter().map(|inside| RELIEF * inside).collect(),
            back: evened(&whole, back, 1),
            drop,
        }
    }

    pub fn through(&self, on: [f32; 2]) -> Through {
        let at = |of: &[f32]| between(of, self.width, self.height, on);
        let up = self.rise * (self.foot - on[1]) - at(&self.drop);
        (
            up.max(0.0) + at(&self.front),
            (up - at(&self.back)).max(0.0),
        )
    }
}

impl Figure {
    /// How far the back goes north at the column `x` of the picture and `up` from the
    /// ground, if it stood straight.
    pub fn deep(&self, x: f32, up: f32) -> f32 {
        let on = [x, self.foot - up / self.rise];
        between(&self.back, self.width, self.height, on) / 2.0
    }
}

/// Each drawn pixel's mean with those up to `reach` away.
fn mean(mask: &Mask, of: &[f32], reach: i32) -> Vec<f32> {
    let around = |at: usize| {
        let (x, y) = ((at % mask.width) as i32, (at / mask.width) as i32);
        let near = (y - reach..=y + reach)
            .flat_map(|y| (x - reach..=x + reach).map(move |x| (x, y)))
            .filter(|&(x, y)| mask.get(x, y))
            .map(|(x, y)| of[y as usize * mask.width + x as usize]);
        near.clone().sum::<f32>() / near.count().max(1) as f32
    };
    (0..of.len()).map(around).collect()
}

/// For each drawn pixel, half the width of the part it is in: how far inside the middle
/// is of the largest disc in the outline that covers it.
fn halves(mask: &Mask, depths: &[f32]) -> Vec<f32> {
    let mut halves = depths.to_vec();
    for (at, &depth) in depths.iter().enumerate().filter(|(_, &depth)| depth > 1.0) {
        let (x, y) = ((at % mask.width) as i32, (at / mask.width) as i32);
        let reach = depth as i32;
        for (dx, dy) in (-reach..=reach).flat_map(|dy| (-reach..=reach).map(move |dx| (dx, dy))) {
            let near = (dx * dx + dy * dy) as f32 <= depth * depth;
            if near && mask.get(x + dx, y + dy) {
                let to = (y + dy) as usize * mask.width + (x + dx) as usize;
                halves[to] = halves[to].max(depth);
            }
        }
    }
    halves
}

impl Picture<'_> {
    /// What a face of the back of something thick shows. Its `on` are places on the
    /// front, and `down` how many pixels further down the front is as high. The picture
    /// goes round the side from the outline as it goes along the front, and back again
    /// where it gets to the other side, so it is not stretched.
    pub(super) fn wound(
        &self,
        mine: &Mask,
        on: [[f32; 2]; 3],
        down: [f32; 3],
        through: &dyn Fn([f32; 2]) -> Through,
    ) -> [[f32; 2]; 3] {
        let mean = |of: [f32; 3]| of.iter().sum::<f32>() / 3.0;
        let middle = [0, 1].map(|n| mean(on.map(|on| on[n])));
        let rows = [0, 1, 2].map(|n| on[n][1] + down[n]);
        let deep = |on: [f32; 2]| {
            let (front, back) = through(on);
            (front - back) / 2.0
        };
        const NEAR: f32 = 3.0;
        let [x, y] = middle;
        let across = (deep([x + NEAR, y]) - deep([x - NEAR, y])) / (2.0 * NEAR);
        let along = (deep([x, y + NEAR]) - deep([x, y - NEAR])) / (2.0 * NEAR);
        // What shows between the ends of the run nearest to `at`, for places that go
        // `along` it. It turns round at each end, the whole face at once.
        let fold = |ends: Vec<[usize; 2]>, at: f32, along: [f32; 3]| {
            let away = |&[from, to]: &[usize; 2]| (from as f32 - at).max(at - to as f32).max(0.0);
            let nearest = ends.into_iter().min_by(|a, b| away(a).total_cmp(&away(b)));
            let [from, to] = nearest?.map(|end| end as f32);
            let (from, to) = (from + EDGE, to - EDGE);
            let wide = to - from;
            (wide >= 2.0).then(|| {
                let past = ((mean(along) - from) / wide).floor() * wide;
                let is_back = (past / wide).round().rem_euclid(2.0) == 1.0;
                along.map(|at| {
                    let at = at - from - past;
                    let on = if is_back { to - at } else { from + at };
                    on.clamp(from - 1.0, to + 1.0)
                })
            })
        };
        // The back has what is right in front of it. Only a side and what hangs over
        // need their own.
        let own = [0, 1, 2].map(|n| [on[n][0], rows[n]]);
        if -along > across.abs().max(STEEP) {
            let column = (x.max(0.0) as usize).min(mine.width - 1);
            let up = on.map(|on| on[1] - deep(on));
            return fold(mine.rows(column), y, up)
                .map_or(own, |rows| [0, 1, 2].map(|n| [on[n][0], rows[n]]));
        }
        if across.abs() < STEEP {
            return own;
        }
        let row = (mean(rows).max(0.0) as usize).min(mine.height - 1);
        let runs = mine.runs(row).into_iter().map(|(from, to)| [from, to]);
        let round = on.map(|on| on[0] + across.signum() * deep(on));
        fold(runs.collect(), x, round)
            .map_or(own, |columns| [0, 1, 2].map(|n| [columns[n], rows[n]]))
    }
}

/// How high above the ground the outline of rubble is, so that ground which is not level
/// does not cover it, and how far below the ground its sides go. In The Desert Triad 99
/// of 100 places under a ruin are at most 5.2 higher than the ruin's own.
const CLEAR_OF_GROUND: f32 = 6.0;

/// How much higher the middle of a block is, and how far in from its outline.
const RUBBLE: f32 = 4.0;
const RUBBLE_EDGE: f32 = 5.0;

/// How far in from the outline its sides are.
const RUBBLE_SIDE: f32 = 2.0;

/// Rubble: low blocks with sides that go into the ground. Its outline is on the line of
/// sight to where TA shows it.
pub struct Rubble {
    width: usize,
    height: usize,
    inside: Vec<f32>,
    /// How high its outline is. Crumbs are lower.
    edge: Vec<f32>,
}

impl Rubble {
    pub fn of(mask: &Mask) -> Self {
        let depths = mask.depths();
        let edge = halves(mask, &depths)
            .iter()
            .map(|half| (2.0 * half).min(CLEAR_OF_GROUND))
            .collect();
        Self {
            width: mask.width,
            height: mask.height,
            inside: evened(mask, depths, 1),
            edge,
        }
    }

    pub fn through(&self, on: [f32; 2]) -> Through {
        let inside = between(&self.inside, self.width, self.height, on);
        let column = (on[0].max(0.0) as usize).min(self.width - 1);
        let row = (on[1].max(0.0) as usize).min(self.height - 1);
        // One that is just past the outline has its nearest neighbour's.
        let edge = (-1..=1)
            .flat_map(|down| (-1..=1).map(move |across| (across, down)))
            .filter_map(|(across, down)| {
                let x = column
                    .checked_add_signed(across)
                    .filter(|&x| x < self.width)?;
                let y = row.checked_add_signed(down).filter(|&y| y < self.height)?;
                Some(self.edge[y * self.width + x])
            })
            .fold(0.0, f32::max);
        let part = (inside / RUBBLE_EDGE).clamp(0.0, 1.0);
        let side = (inside / RUBBLE_SIDE).clamp(0.0, 1.0);
        (
            edge + RUBBLE * part * part * (3.0 - 2.0 * part),
            edge - (edge + CLEAR_OF_GROUND) * side,
        )
    }
}
