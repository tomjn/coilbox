//! A monument that is a column on a wide flat base (#6577). TA has one.

use super::{levels, Back, Corner, Level, Mask, Mesh, Picture, Through, FINE_CELLS};

/// How high the base is, and how far in from its outline it gets there. TA shows a grey
/// edge this wide all round it.
const HIGH: f32 = 12.0;
const EDGE: f32 = 10.0;

/// How wide the core of the column is, as a part of the column.
const CORE: f32 = 0.9;

/// How far the column goes south, as a part of half its width. In the south it is no true
/// circle, whose sides would stretch the ragged outline of the coils into shreds.
const SOUTH: f32 = 0.5;

/// The base and the column of a picture.
pub struct Pedestal {
    /// The middle of the base on the ground.
    middle: [f32; 2],
    base: Mask,
    column: Mask,
    /// How far each pixel is inside the outline of the whole base, and of what the column
    /// hides of that too.
    inside: Vec<f32>,
}

impl Pedestal {
    /// The ones in `mask`, if it is something tall that is wide only at its foot.
    pub fn of(mask: &Mask) -> Option<Self> {
        let ends: Vec<Option<[usize; 2]>> = (0..mask.height)
            .map(|y| {
                let runs = mask.runs(y);
                Some([runs.first()?.0, runs.last()?.1])
            })
            .collect();
        let wide = |y: usize| ends[y].map_or(0, |[from, to]| to - from);
        let first = (0..mask.height).find(|&y| wide(y) > 0)?;
        let last = (0..mask.height).rfind(|&y| wide(y) > 0)?;
        let most = (first..=last).map(wide).max()?;
        let rows = last + 1 - first;
        // The row of its sides, which is the middle of the base from front to back.
        let widest: Vec<usize> = (first..=last).filter(|&y| wide(y) + 1 >= most).collect();
        let middle = (widest.first()? + widest.last()?).div_ceil(2);
        let deep = last + 1 - middle;
        let above = first..middle.saturating_sub(deep).max(first);
        let is_column = !above.is_empty() && above.clone().all(|y| wide(y) * 10 < most * 7);
        if rows * 10 < most * 13 || wide(last - rows / 20) * 5 < most * 2 || !is_column {
            return None;
        }
        let [left, right] = ends[middle]?;
        let across = (left + right) as f32 / 2.0;
        // The half in front is all there, and the other is the same turned round.
        let in_base = |x: f32, y: f32| {
            let away = y - middle as f32;
            let (x, row) = if away < 0.0 {
                (2.0 * across - x, middle as f32 - away)
            } else {
                (x, y)
            };
            let ends = ends.get(row as usize).copied().flatten();
            ends.is_some_and(|[from, to]| x >= from as f32 && x < to as f32)
        };
        let whole = Mask {
            drawn: (0..mask.drawn.len())
                .map(|at| mask.middle(at))
                .map(|[x, y]| in_base(x, y))
                .collect(),
            ..*mask
        };
        // The column goes straight down to a round foot in the middle of the base.
        let end = above.end;
        let near = above.start.max(end.saturating_sub(deep))..end;
        let near: Vec<[usize; 2]> = near.filter_map(|y| ends[y]).collect();
        let mean = |n: usize| near.iter().map(|at| at[n]).sum::<usize>() as f32 / near.len() as f32;
        let (centre, half) = ((mean(0) + mean(1)) / 2.0, (mean(1) - mean(0)) / 2.0);
        let foot = middle as f32 - HIGH / 2.0;
        let is_column = |at: usize| {
            let [x, y] = mask.middle(at);
            let out = (x - centre) / half;
            y < end as f32 || (out.abs() <= 1.0 && y <= foot + half * (1.0 - out * out).sqrt())
        };
        let part = |of_column: bool| Mask {
            drawn: (0..mask.drawn.len())
                .map(|at| mask.drawn[at] && is_column(at) == of_column)
                .collect(),
            ..*mask
        };
        Some(Self {
            middle: [across, middle as f32],
            base: part(false),
            column: part(true),
            inside: whole.depths(),
        })
    }

    pub(super) fn mesh(&self, picture: &Picture) -> Mesh {
        let mut mesh = Mesh::default();
        let (width, height) = (picture.mask.width, picture.mask.height);
        let high = |on: [f32; 2]| {
            let inside = super::upright::between(&self.inside, width, height, on);
            HIGH * (inside / EDGE).min(1.0)
        };
        picture.wrap(&mut mesh, &self.base, Back::None, FINE_CELLS, &|on| {
            (high(on), 0.0)
        });
        // What the column hides of the base shows the front of it, turned round.
        const STEP: usize = 2;
        for (x, y) in (0..height / STEP).flat_map(|y| (0..width / STEP).map(move |x| (x, y))) {
            let (x, y) = (x * STEP, y * STEP);
            let pixels = || (y..y + STEP).flat_map(|y| (x..x + STEP).map(move |x| y * width + x));
            if !pixels().all(|at| self.column.drawn[at] && self.inside[at] > 0.0) {
                continue;
            }
            let far = STEP as f32;
            let face = [[0.0, 0.0], [0.0, far], [far, far], [far, 0.0]].map(|[dx, dy]| {
                let on = [x as f32 + dx, y as f32 + dy];
                // A little nearer to the middle, or it would be past the outline.
                let turned = [0, 1].map(|n| self.middle[n] + 0.95 * (self.middle[n] - on[n]));
                let at = turned[1] as usize * width + turned[0] as usize;
                let shown = self.base.drawn.get(at).is_some_and(|&on| on);
                Corner {
                    on: if shown { turned } else { on },
                    // Behind the foot of the column, which is as high.
                    ..picture.place(on, (high(on) - 2.0).max(0.0))
                }
            });
            mesh.face(&face);
        }

        // The column, from the top of the base.
        let foot = [picture.anchor[0], self.middle[1] - HIGH / 2.0];
        let own = Picture {
            anchor: foot,
            ..*picture
        };
        let [left, top, right, _] = self.column.edges();
        // With the gaps between its coils, or their ends would be past every level.
        let levels = levels(
            &self.column.closed(3),
            [(left + right) / 2.0, foot[1]],
            2.0 * (foot[1] - top),
            false,
        );
        let mut column = Mesh::default();
        own.wrap(&mut column, &self.column, Back::Inside, FINE_CELLS, &|on| {
            round(&levels, foot[1], on)
        });
        own.north_half(&mut column, &self.column, &levels);
        // A plain core, so that no gap between two coils can be seen through.
        let core: Vec<Level> = levels
            .iter()
            .map(|level| Level {
                half: CORE * level.half,
                south: CORE * SOUTH * level.half,
                north: CORE * level.north,
                ..*level
            })
            .collect();
        let depths = self.column.depths();
        let deepest = (0..depths.len()).max_by(|&a, &b| depths[a].total_cmp(&depths[b]));
        let plain = self.column.middle(deepest.unwrap_or(0));
        own.hidden(&mut column, &self.column, &self.column, &core, Some(plain));
        let from = mesh.corners.len() as u32;
        mesh.corners.extend(column.corners.iter().map(|corner| {
            let [x, y, z] = corner.at;
            Corner {
                at: [x, y + HIGH, z + self.middle[1] - picture.anchor[1]],
                ..*corner
            }
        }));
        mesh.indices.extend(column.indices.iter().map(|n| from + n));
        mesh
    }
}

/// How high the line of sight through `on` meets the south of something round with these
/// `levels`, whose ground is at row `foot`. Past its side it goes on as at the side. Unlike
/// `through_levels`, it never goes from one level to another far from it, which would tear
/// the picture between two coils.
fn round(levels: &[Level], foot: f32, [x, y]: [f32; 2]) -> Through {
    let last = levels.len() - 1;
    // Where it is depends on how wide it is there, so a few steps nearer each time.
    let mut south = 0.0;
    for _ in 0..4 {
        let up = (foot - y + south).clamp(0.0, last as f32);
        let (low, part) = (up as usize, up.fract());
        let next = levels[(low + 1).min(last)];
        let mix = |a: f32, b: f32| a + (b - a) * part;
        let half = mix(levels[low].half, next.half);
        let out = ((x - mix(levels[low].middle, next.middle)) / half).clamp(-1.0, 1.0);
        south = (south + SOUTH * half * (1.0 - out * out)) / 2.0;
    }
    let height = (2.0 * (foot - y + south)).clamp(0.0, 2.0 * last as f32 + 2.0);
    (height, height)
}
