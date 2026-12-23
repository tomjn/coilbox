//! The solid shapes that Total Annihilation's scenery pictures are laid on
//! (#6496).
//!
//! TA draws a point `y` above the ground and `z` south of a feature's place at
//! `y / 2 - z` pixels above the picture's anchor. Every point of every shape
//! here shows the pixel at just that place, so from TA's camera a model is its
//! picture, pixel for pixel, whatever the shape. The shape decides only what is
//! seen from other sides and the shadow the engine casts.

use std::collections::HashMap;
use std::f32::consts::{FRAC_PI_2, TAU};

use coilbox_ta::Frame;

use super::form::Form;

mod kingdoms;

pub use kingdoms::tree;

/// How far TA's painted shadows fall to the east for each pixel of height. Its
/// upright lamps and gas plants, which say their true height, give 0.36 to 0.47.
const SHADOW_EAST: f32 = 0.4;

/// How much lower than the thing itself the picture shows the shadow of its top,
/// for each pixel of height: half the height, less the 0.28 that the shadow
/// falls to the north. It gives most of TA's intact buildings the height that
/// their files do, such as 209 for 200 and 290 for 280. Its ruins, whose files
/// keep the height the building had, come out as low as they look.
const SHADOW_BELOW: f32 = 0.22;
const LOWEST_BUILDING: f32 = 15.0;

/// The most cells along a side of a picture, and of each picture that a gas
/// plant plays, as it has 20.
const CELLS: usize = 40;
const PLAYED_CELLS: usize = 8;

/// How far apart in height the corners of a face can be before they are taken
/// for two things one behind the other. An upright wall rises 2 for each of the
/// `step` pixels that a face is wide. Lower than this, and tall buildings get
/// holes where one part stands before another.
fn jump(step: usize) -> f32 {
    16.0 * step as f32
}

/// How high low plants lie, so that uneven ground does not cover them, and how
/// much higher their middle is.
const HUG: f32 = 2.0;
const HUG_RISE: f32 = 3.0;

/// The top of a rail's deck, and how thick it is. TA shows 38 pixels of the
/// pillar's front under the deck, which is half its height, and the middle of
/// the deck some 50 above the middle of the pillar's foot. The 200 its files
/// give would hide the foot.
const RAIL: f32 = 100.0;
const RAIL_DEPTH: f32 = 8.0;

/// How far a tree's cards are from straight up. TA drew its trees face on, so
/// one that stood straight would be twice as tall as it looks. This one is 1.4
/// times as tall and leans a little to the north.
const TREE: f32 = 0.7;

/// The longest step along a back from one pixel to the next that is not a leap
/// to another part.
const LEAP: f32 = 8.0;

/// The rows of faces on the back of something.
const BACK_ROWS: usize = 8;

/// One corner of a face.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Corner {
    /// East, up and south of the feature's place.
    pub at: [f32; 3],
    /// Pixels from the top left corner of the picture.
    pub on: [f32; 2],
}

/// Triangles, seen from the side they turn anticlockwise on.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Mesh {
    pub corners: Vec<Corner>,
    pub indices: Vec<u32>,
}

impl Mesh {
    /// Adds a face of a back, unless TA's camera could see it. That is a fold,
    /// and would show past the outline.
    fn turned_away(&mut self, face: [u32; 3]) {
        let [a, b, c] = face.map(|n| {
            let [x, y, z] = self.corners[n as usize].at;
            [x, z - y / 2.0]
        });
        if (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) >= -0.01 {
            self.indices.extend(face);
        }
    }

    fn face(&mut self, corners: &[Corner; 4], both: bool) {
        let from = self.corners.len() as u32;
        self.corners.extend(corners);
        self.indices.extend([0, 1, 2, 0, 2, 3].map(|n| from + n));
        if both {
            self.indices.extend([0, 2, 1, 0, 3, 2].map(|n| from + n));
        }
    }
}

/// Which pixels of a picture are drawn.
#[derive(Clone)]
struct Mask {
    width: usize,
    height: usize,
    drawn: Vec<bool>,
}

impl Mask {
    fn of(frame: &Frame) -> Self {
        Self {
            width: frame.width,
            height: frame.height,
            drawn: frame.pixels.iter().map(Option::is_some).collect(),
        }
    }

    /// The middle of pixel number `at`.
    fn middle(&self, at: usize) -> [f32; 2] {
        [at % self.width, at / self.width].map(|at| at as f32 + 0.5)
    }

    /// The edges of what is drawn, from the left and top to past the right and
    /// bottom.
    fn edges(&self) -> [f32; 4] {
        let on = || (0..self.drawn.len()).filter(|&at| self.drawn[at]);
        let (xs, ys) = (
            || on().map(|at| at % self.width),
            || on().map(|at| at / self.width),
        );
        let past = |at: Option<usize>| at.map_or(0.0, |at| at as f32 + 1.0);
        [
            xs().min().unwrap_or(0) as f32,
            ys().min().unwrap_or(0) as f32,
            past(xs().max()),
            past(ys().max()),
        ]
    }

    fn get(&self, x: i32, y: i32) -> bool {
        x >= 0
            && y >= 0
            && (x as usize) < self.width
            && (y as usize) < self.height
            && self.drawn[y as usize * self.width + x as usize]
    }

    /// The nearest pixel to each that is `drawn`, or is not, as its number.
    /// Every pixel past the edge is not drawn, and none of those is answered.
    fn nearest(&self, drawn: bool) -> Vec<Option<usize>> {
        let (width, height) = (self.width as i32, self.height as i32);
        let mut found: Vec<Option<usize>> = (0..self.drawn.len())
            .map(|at| (self.drawn[at] == drawn).then_some(at))
            .collect();
        let away = |from: usize, to: usize| {
            let x = (from % self.width).abs_diff(to % self.width);
            let y = (from / self.width).abs_diff(to / self.width);
            x * x + y * y
        };
        // Twice each way, which settles all but a pixel here and there.
        for _ in 0..2 {
            for (forward, steps) in [
                (true, [(-1, 0), (-1, -1), (0, -1), (1, -1)]),
                (false, [(1, 0), (1, 1), (0, 1), (-1, 1)]),
            ] {
                for n in 0..width * height {
                    let at = if forward { n } else { width * height - 1 - n };
                    let (x, y) = (at % width, at / width);
                    let at = at as usize;
                    for (dx, dy) in steps {
                        let (x, y) = (x + dx, y + dy);
                        if x < 0 || y < 0 || x >= width || y >= height {
                            continue;
                        }
                        let Some(other) = found[(y * width + x) as usize] else {
                            continue;
                        };
                        if found[at].is_none_or(|held| away(at, other) < away(at, held)) {
                            found[at] = Some(other);
                        }
                    }
                }
            }
        }
        found
    }

    /// How far each drawn pixel is inside the outline.
    fn depths(&self) -> Vec<f32> {
        let clear = self.nearest(false);
        (0..self.drawn.len())
            .map(|at| {
                if !self.drawn[at] {
                    return 0.0;
                }
                let (x, y) = (at % self.width, at / self.width);
                let edge = (x.min(self.width - 1 - x)).min(y.min(self.height - 1 - y)) + 1;
                let inside = clear[at].map_or(f32::MAX, |to| {
                    let across = x.abs_diff(to % self.width) as f32;
                    across.hypot(y.abs_diff(to / self.width) as f32)
                });
                inside.min(edge as f32)
            })
            .collect()
    }

    /// The mask with gaps of up to about twice `reach` filled, so that a frame
    /// of girders is one thing.
    fn closed(&self, reach: i32) -> Self {
        let pass = |from: &Self, grow: bool| {
            // One way and then the other, which makes a square.
            let line = |from: &Self, dx: i32, dy: i32| Self {
                drawn: (0..from.drawn.len() as i32)
                    .map(|at| {
                        let (x, y) = (at % from.width as i32, at / from.width as i32);
                        let mut near = (-reach..=reach).map(|n| {
                            let (x, y) = (x + n * dx, y + n * dy);
                            let past =
                                x < 0 || y < 0 || x >= from.width as i32 || y >= from.height as i32;
                            // Shrinking does not start at the picture's edge.
                            from.get(x, y) || (past && !grow)
                        });
                        if grow {
                            near.any(|on| on)
                        } else {
                            near.all(|on| on)
                        }
                    })
                    .collect(),
                ..*from
            };
            line(&line(from, 1, 0), 0, 1)
        };
        pass(&pass(self, true), false)
    }

    /// The runs of drawn pixels of row `y`, each from its first to past its last.
    fn runs(&self, y: usize) -> Vec<(usize, usize)> {
        let row = &self.drawn[y * self.width..][..self.width];
        let mut runs = Vec::new();
        let mut start = None;
        for (x, &on) in row.iter().chain([&false]).enumerate() {
            match (on, start) {
                (true, None) => start = Some(x),
                (false, Some(from)) => {
                    runs.push((from, x));
                    start = None;
                }
                _ => {}
            }
        }
        runs
    }

    /// The place on the picture that the back shows behind `on`, going by the
    /// rows of [`Picture::turned`].
    fn on_back(&self, turned: Option<&[f32]>, [x, y]: [f32; 2]) -> [f32; 2] {
        let Some(turned) = turned else {
            return [x, y];
        };
        let [column, row] = [(x, self.width), (y, self.height)]
            .map(|(at, side)| (at.max(0.0) as usize).min(side - 1));
        [x, turned[row * self.width + column]]
    }

    /// Every pixel well inside the outline, or what there is of a thin thing.
    fn inner(&self) -> Vec<Option<usize>> {
        let inside = Self {
            drawn: self.depths().iter().map(|&depth| depth > 1.5).collect(),
            ..*self
        };
        let mut inner = inside.nearest(true);
        for (inner, own) in inner.iter_mut().zip(self.nearest(true)) {
            *inner = inner.or(own);
        }
        inner
    }

    /// The outer edges of what is drawn, each a loop of the corners of pixels
    /// with the inside on its left.
    fn outlines(&self) -> Vec<Vec<[i32; 2]>> {
        let mut edges: HashMap<[i32; 2], Vec<[i32; 2]>> = HashMap::new();
        let mut starts = Vec::new();
        for at in (0..self.drawn.len()).filter(|&at| self.drawn[at]) {
            let (x, y) = ((at % self.width) as i32, (at / self.width) as i32);
            for (out, from, to) in [
                ((x, y - 1), [x + 1, y], [x, y]),
                ((x - 1, y), [x, y], [x, y + 1]),
                ((x, y + 1), [x, y + 1], [x + 1, y + 1]),
                ((x + 1, y), [x + 1, y + 1], [x + 1, y]),
            ] {
                if !self.get(out.0, out.1) {
                    edges.entry(from).or_default().push(to);
                    starts.push(from);
                }
            }
        }
        let mut loops = Vec::new();
        for start in starts {
            let mut path = Vec::new();
            let mut at = start;
            while let Some(next) = edges.get_mut(&at).and_then(Vec::pop) {
                path.push(at);
                at = next;
            }
            // The edge of a hole turns the other way.
            let area: i32 = (0..path.len())
                .map(|n| (path[n], path[(n + 1) % path.len()]))
                .map(|(a, b)| a[0] * b[1] - b[0] * a[1])
                .sum();
            if area < 0 {
                loops.push(path);
            }
        }
        loops
    }

    /// The runs of drawn pixels of column `x`, each from its first to past its
    /// last.
    fn rows(&self, x: usize) -> Vec<[usize; 2]> {
        let mut runs: Vec<[usize; 2]> = Vec::new();
        for y in (0..self.height).filter(|y| self.drawn[y * self.width + x]) {
            match runs.last_mut() {
                Some(run) if run[1] == y => run[1] = y + 1,
                _ => runs.push([y, y + 1]),
            }
        }
        runs
    }

    /// The first and last drawn rows of column `x`.
    fn column(&self, x: usize) -> Option<(usize, usize)> {
        let on = |y: &usize| self.drawn[y * self.width + x];
        Some(((0..self.height).find(on)?, (0..self.height).rfind(on)?))
    }

    /// The number of the separate thing each drawn pixel is part of, and how many
    /// there are. One of under `least` pixels joins the nearest other.
    fn parts(&self, least: usize) -> (Vec<Option<usize>>, usize) {
        let mut part = vec![None; self.drawn.len()];
        let mut sizes = Vec::new();
        for first in 0..self.drawn.len() {
            if !self.drawn[first] || part[first].is_some() {
                continue;
            }
            let number = sizes.len();
            let mut size = 0;
            let mut left = vec![first];
            part[first] = Some(number);
            while let Some(at) = left.pop() {
                size += 1;
                let (x, y) = ((at % self.width) as i32, (at / self.width) as i32);
                for (dx, dy) in (-1..=1).flat_map(|dy| (-1..=1).map(move |dx| (dx, dy))) {
                    let (x, y) = (x + dx, y + dy);
                    if !self.get(x, y) {
                        continue;
                    }
                    let next = y as usize * self.width + x as usize;
                    if part[next].is_none() {
                        part[next] = Some(number);
                        left.push(next);
                    }
                }
            }
            sizes.push(size);
        }
        let most = sizes.iter().copied().max().unwrap_or(0);
        let kept = |number: usize| sizes[number] >= least.min(most);
        let mut names = vec![None; sizes.len()];
        let mut count = 0;
        for (number, name) in names.iter_mut().enumerate() {
            if kept(number) {
                *name = Some(count);
                count += 1;
            }
        }
        let large = Self {
            drawn: part.iter().map(|p| p.is_some_and(kept)).collect(),
            ..*self
        };
        let nearest = large.nearest(true);
        let part = (0..part.len())
            .map(|at| {
                part[at]?;
                names[part[nearest[at]?]?]
            })
            .collect();
        (part, count)
    }
}

/// A shape as the two heights at which the line of sight through a pixel goes
/// into it and comes out.
type Through = (f32, f32);

/// What a shape has on the side TA's camera does not see.
#[derive(Clone, Copy, PartialEq)]
enum Back {
    None,
    /// The other side of a thing that is off the ground, with the same pixels.
    Same,
    /// The back of a thing that stands on the ground. TA never drew it, so at
    /// each height it shows what the front has there.
    Standing,
    /// The back of a solid thing, with the picture turned round and spread evenly
    /// over it from its top edge to its foot, so that no part is smeared.
    Turned,
}

impl Back {
    /// Whether the back is the far side of the line of sight through each pixel.
    fn is_far_side(self) -> bool {
        matches!(self, Self::Same | Self::Turned)
    }
}

/// Where the picture is to be laid.
struct Picture<'a> {
    mask: &'a Mask,
    /// The anchor, in pixels from the top left corner.
    anchor: [f32; 2],
}

impl Picture<'_> {
    /// The place that the camera sees at pixel `on` when it is `height` up.
    fn place(&self, on: [f32; 2], height: f32) -> Corner {
        Corner {
            at: [
                on[0] - self.anchor[0],
                height,
                height / 2.0 + on[1] - self.anchor[1],
            ],
            on,
        }
    }

    /// Two flat cards that cross, as tall as `lean` times what would show as the
    /// picture's height if they stood straight. The first faces south and leans
    /// back to make up the rest. The second goes through its middle, the column
    /// `middle`, where TA's camera sees only its edge.
    fn cards(&self, mesh: &mut Mesh, [left, top, right, bottom]: [f32; 4], lean: f32, middle: f32) {
        let height = |y: f32| 2.0 * lean * (bottom - y);
        mesh.face(
            &[[left, top], [left, bottom], [right, bottom], [right, top]]
                .map(|on| self.place(on, height(on[1]))),
            true,
        );
        mesh.face(
            &[[left, top], [left, bottom], [right, bottom], [right, top]].map(|on| Corner {
                at: [
                    middle - self.anchor[0],
                    height(on[1]),
                    self.place(on, height(on[1])).at[2] + on[0] - middle,
                ],
                on,
            }),
            true,
        );
    }

    /// Lays the pixels `mine` on the shape `through`, and gives it a `back`.
    fn wrap(
        &self,
        mesh: &mut Mesh,
        mine: &Mask,
        back: Back,
        cells: usize,
        through: &dyn Fn([f32; 2]) -> Through,
    ) {
        let (width, height) = (mine.width, mine.height);
        let step = (width.max(height).div_ceil(cells)).max(2);
        let lines = |side: usize| -> Vec<f32> {
            (0..side.div_ceil(step))
                .map(|n| (n * step) as f32)
                .chain([side as f32])
                .collect()
        };
        let (across, down) = (lines(width), lines(height));
        let used: Vec<(usize, usize)> = (0..down.len() - 1)
            .flat_map(|j| (0..across.len() - 1).map(move |i| (i, j)))
            .filter(|&(i, j)| {
                (j * step..((j + 1) * step).min(height)).any(|y| {
                    (i * step..((i + 1) * step).min(width)).any(|x| mine.drawn[y * width + x])
                })
            })
            .collect();
        let straight: Vec<[f32; 2]> = down
            .iter()
            .flat_map(|&y| across.iter().map(move |&x| [x, y]))
            .collect();
        // Corners past the outline are brought in to it, so that the front and
        // back meet at the edge the picture has. Where that would lose a pixel
        // the cell keeps its corners.
        let nearest = mine.nearest(true);
        let brought = |[x, y]: [f32; 2]| {
            let at = (y as usize).min(height - 1) * width + (x as usize).min(width - 1);
            let to = nearest[at].map(|to| [(to % width) as f32 + 0.5, (to / width) as f32 + 0.5]);
            let Some(to) = to else {
                return [x, y];
            };
            let (dx, dy) = (x - to[0], y - to[1]);
            let away = dx.hypot(dy);
            const PAST: f32 = 1.25;
            if away <= PAST {
                return [x, y];
            }
            [to[0] + dx / away * PAST, to[1] + dy / away * PAST]
        };
        let mut points: Vec<[f32; 2]> = straight.iter().copied().map(brought).collect();
        let row = across.len();
        let cell = |(i, j): (usize, usize)| {
            [
                j * row + i,
                (j + 1) * row + i,
                (j + 1) * row + i + 1,
                j * row + i + 1,
            ]
        };
        loop {
            let mut covered = vec![false; width * height];
            for &at in &used {
                let [a, b, c, d] = cell(at).map(|n| points[n]);
                cover(&mut covered, width, [a, b, c]);
                cover(&mut covered, width, [a, c, d]);
            }
            let mut moved = false;
            for &(i, j) in &used {
                let lost = (j * step..((j + 1) * step).min(height)).any(|y| {
                    (i * step..((i + 1) * step).min(width))
                        .any(|x| mine.drawn[y * width + x] && !covered[y * width + x])
                });
                if lost {
                    for n in cell((i, j)) {
                        moved |= points[n] != straight[n];
                        points[n] = straight[n];
                    }
                }
            }
            if !moved {
                break;
            }
        }

        let mut numbers = vec![None; points.len()];
        let from = mesh.corners.len() as u32;
        let mut heights: Vec<Through> = Vec::new();
        for &at in &used {
            for n in cell(at) {
                if numbers[n].is_none() {
                    numbers[n] = Some(heights.len() as u32);
                    heights.push(through(points[n]));
                    mesh.corners
                        .push(self.place(points[n], heights[heights.len() - 1].0));
                }
            }
        }
        let count = heights.len() as u32;
        let turned = (back == Back::Turned).then(|| self.turned(mine, through));
        if back.is_far_side() {
            // A little inside the outline, or its edge would be cut away.
            let inner = mine.inner();
            let to = |[x, y]: [f32; 2]| {
                let at = (y as usize).min(height - 1) * width + (x as usize).min(width - 1);
                let to = inner[at].unwrap_or(at);
                [(to % width) as f32 + 0.5, (to / width) as f32 + 0.5]
            };
            let backs: Vec<Corner> = mesh.corners[from as usize..]
                .iter()
                .zip(&heights)
                .map(|(front, &(_, back))| Corner {
                    on: to(mine.on_back(turned.as_deref(), front.on)),
                    ..self.place(front.on, back)
                })
                .collect();
            mesh.corners.extend(backs);
        }
        for &at in &used {
            let [a, b, c, d] = cell(at).map(|n| numbers[n].expect("every corner has a number"));
            let corners = [a, b, c, d];
            let tall = corners.map(|n| heights[n as usize].0);
            let low = tall.into_iter().fold(f32::MAX, f32::min);
            let high = tall.into_iter().fold(0.0, f32::max);
            if high - low > jump(step) {
                // One thing behind another. Each goes on level to the end of the
                // cell, so that neither is stretched to the other.
                let middle = (low + high) / 2.0;
                for near in [true, false] {
                    let own = || tall.into_iter().filter(|&t| (t > middle) == near);
                    let level = own().sum::<f32>() / own().count() as f32;
                    let face = [0, 1, 2, 3].map(|n| {
                        let own = (tall[n] > middle) == near;
                        let on = mesh.corners[(from + corners[n]) as usize].on;
                        self.place(on, if own { tall[n] } else { level })
                    });
                    mesh.face(&face, false);
                }
            } else {
                mesh.indices.extend([a, b, c, a, c, d].map(|n| from + n));
            }
            if back.is_far_side() {
                for turned in [[a, c, b], [a, d, c]] {
                    mesh.turned_away(turned.map(|n| from + count + n));
                }
            }
        }
        if back == Back::Standing {
            self.stand(mesh, mine, &across, through);
        }
        if back != Back::None {
            self.rim(mesh, mine, step, back.is_far_side(), turned, through);
        }
    }

    /// For each pixel, the row of the picture that the back shows where the line
    /// of sight through it comes out.
    fn turned(&self, mine: &Mask, through: &dyn Fn([f32; 2]) -> Through) -> Vec<f32> {
        let mut rows: Vec<f32> = (0..mine.drawn.len())
            .map(|at| (at / mine.width) as f32 + 0.5)
            .collect();
        for x in 0..mine.width {
            let Some((top, foot)) = mine.column(x) else {
                continue;
            };
            // How far each is from the top edge along the back. What is flat on
            // the ground is not seen.
            let mut far = Vec::with_capacity(foot + 1 - top);
            let on = [x as f32 + 0.5, top as f32 + 0.5];
            let (front, back) = through(on);
            let mut sum = (front - back).min(3.0 * LEAP);
            let mut before: Option<[f32; 3]> = None;
            for y in top..=foot {
                let on = [x as f32 + 0.5, y as f32 + 0.5];
                let at = self.place(on, through(on).1).at;
                if let Some(before) = before.filter(|before| before[1] > 0.0 || at[1] > 0.0) {
                    let step = (at[1] - before[1]).hypot(at[2] - before[2]);
                    sum += step.min(LEAP);
                }
                before = Some(at);
                far.push(sum);
            }
            let spread = ((foot - top) as f32 / sum.max(1.0)).min(1.0);
            for (n, far) in far.into_iter().enumerate() {
                rows[(top + n) * mine.width + x] = top as f32 + 0.5 + far * spread;
            }
        }
        rows
    }

    /// Closes the edge of the front, and with `both` of the back. A round side is
    /// steepest there, and each stops before it gets round to the other.
    fn rim(
        &self,
        mesh: &mut Mesh,
        mine: &Mask,
        step: usize,
        both: bool,
        turned: Option<Vec<f32>>,
        through: &dyn Fn([f32; 2]) -> Through,
    ) {
        let inner = mine.inner();
        for path in mine.outlines() {
            // Too small for a side.
            if path.len() < 12 {
                continue;
            }
            let count = path.len().div_ceil(step).max(4);
            let at = |n: usize| path[n * path.len() / count % path.len()].map(|at| at as f32);
            let sides: Vec<[Corner; 3]> = (0..count)
                .map(|n| {
                    let (before, here, after) = (at(n + count - 1), at(n), at(n + 1));
                    let (dx, dy) = (after[0] - before[0], after[1] - before[1]);
                    let long = dx.hypot(dy).max(0.01);
                    // To the left of the way it goes, as down is up here.
                    let inside = [here[0] + dy / long * 3.0, here[1] - dx / long * 3.0];
                    let inside = [
                        inside[0].clamp(0.0, mine.width as f32),
                        inside[1].clamp(0.0, mine.height as f32),
                    ];
                    let (front, back) = through(here);
                    // The camera looks almost along a side that goes down from the
                    // north edge, so a back with pixels of its own has all of it.
                    let north = turned.as_ref().map_or(0.0, |_| (-dx / long).max(0.0));
                    let middle = (front + back) / 2.0;
                    let edge = self.place(here, middle + (front - middle) * north);
                    let (front, back) = through(inside);
                    [edge, self.place(inside, front), self.place(inside, back)]
                })
                .collect();
            for n in 0..count {
                let ([a, b, e], [d, c, f]) = (sides[n], sides[(n + 1) % count]);
                // Not where it would hang between two things.
                let tall = [a, b, c, d].map(|corner| corner.at[1]);
                let low = tall.into_iter().fold(f32::MAX, f32::min);
                let high = tall.into_iter().fold(0.0, f32::max);
                if high - low <= 2.0 * jump(step) {
                    mesh.face(&[a, d, c, b], false);
                }
                if both {
                    let from = mesh.corners.len() as u32;
                    let sides = [(a, true), (e, false), (f, false), (d, true)];
                    mesh.corners.extend(sides.map(|(corner, is_edge)| {
                        let turned = turned.as_deref().filter(|_| !is_edge);
                        let on = mine.on_back(turned, corner.on);
                        let [x, y] = on.map(|at| at as usize);
                        let at = y.min(mine.height - 1) * mine.width + x.min(mine.width - 1);
                        let to = inner[at].unwrap_or(at);
                        let on = [to % mine.width, to / mine.width].map(|at| at as f32 + 0.5);
                        Corner { on, ..corner }
                    }));
                    for face in [[0, 1, 2], [0, 2, 3]] {
                        mesh.turned_away(face.map(|n| from + n));
                    }
                }
            }
        }
    }

    /// The back of what stands on the ground, at the columns `across`: rows of
    /// faces from the foot of each run of pixels up to the edge the camera sees.
    fn stand(
        &self,
        mesh: &mut Mesh,
        mine: &Mask,
        across: &[f32],
        through: &dyn Fn([f32; 2]) -> Through,
    ) {
        let whole = mine.closed(4);
        let columns = || (0..whole.width).filter(|&x| whole.column(x).is_some());
        let (Some(first), Some(last)) = (columns().next(), columns().next_back()) else {
            return;
        };
        // From the first column with a pixel to the last.
        let (left, right) = (first as f32, last as f32 + 1.0);
        let inside = across.iter().copied().filter(|&x| x > left && x < right);
        let lines = std::iter::once(left).chain(inside).chain([right]);
        let inner = mine.inner();
        // The runs of the last line: their rows, and the first of their corners.
        let mut before: Vec<([usize; 2], u32)> = Vec::new();
        for x in lines {
            let column = (x as usize).clamp(first, last);
            let mut runs = Vec::new();
            for [top, foot] in whole.rows(column) {
                let from = mesh.corners.len() as u32;
                self.wall(mesh, mine, &inner, x, column, [top, foot], through);
                for &(other, start) in &before {
                    // Side by side.
                    if other[0] < foot && top < other[1] {
                        for row in 0..BACK_ROWS as u32 {
                            let (a, b) = (start + row, from + row);
                            mesh.turned_away([a, a + 1, b + 1]);
                            mesh.turned_away([a, b + 1, b]);
                        }
                    }
                }
                runs.push(([top, foot], from));
            }
            before = runs;
        }
    }

    /// The corners of one run's back, at `x` in the `column`, from its foot up.
    #[allow(clippy::too_many_arguments)]
    fn wall(
        &self,
        mesh: &mut Mesh,
        mine: &Mask,
        inner: &[Option<usize>],
        x: f32,
        column: usize,
        [top, foot]: [usize; 2],
        through: &dyn Fn([f32; 2]) -> Through,
    ) {
        // What the camera sees there and where that ends.
        let steps: Vec<(f32, Through)> = (2 * top..=2 * foot)
            .rev()
            .map(|y| y as f32 / 2.0)
            .map(|y| (y, through([x, y])))
            .collect();
        let middle = |(_, (front, back)): (f32, Through)| (front + back) / 2.0;
        // Up to where the front's last pixels are, which is a little inside the
        // edge, or a gap shows between the two.
        let last = steps[steps.len() - 1];
        let highest = middle(last).max(through([x, last.0 + 0.75]).0);
        let lowest = middle(steps[0]).min(highest);
        let end = steps[steps.len() - 1].0;
        for row in 0..=BACK_ROWS {
            let height = lowest + (highest - lowest) * row as f32 / BACK_ROWS as f32;
            let out = steps
                .iter()
                .find(|(_, (_, back))| *back >= height && *back > 0.0)
                .map_or(end, |(y, _)| *y);
            let shown = steps
                .iter()
                .filter(|(y, _)| mine.get(column as i32, *y as i32))
                .find(|(_, (front, _))| *front >= height)
                .map_or(end, |(y, _)| *y);
            let shown = (shown as usize).min(mine.height - 1) * mine.width + column;
            let shown = inner[shown].unwrap_or(shown);
            mesh.corners.push(Corner {
                on: [
                    (shown % mine.width) as f32 + 0.5,
                    (shown / mine.width) as f32 + 0.5,
                ],
                ..self.place([x, out], height)
            });
        }
    }
}

/// Marks the pixels whose middles are in a triangle that faces the camera.
fn cover(covered: &mut [bool], width: usize, [a, b, c]: [[f32; 2]; 3]) {
    let side = |p: [f32; 2], q: [f32; 2], x: f32, y: f32| {
        (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0])
    };
    let height = covered.len() / width;
    let ends = |n: usize, most: usize| {
        let all = [a[n], b[n], c[n]];
        let low = all.into_iter().fold(f32::MAX, f32::min).max(0.0) as usize;
        let high = all.into_iter().fold(0.0, f32::max).ceil() as usize;
        low..high.min(most)
    };
    for y in ends(1, height) {
        for x in ends(0, width) {
            let (u, v) = (x as f32 + 0.5, y as f32 + 0.5);
            // Down the picture is up in these sums, so all are below 0.
            if side(a, b, u, v) <= 0.0 && side(b, c, u, v) <= 0.0 && side(c, a, u, v) <= 0.0 {
                covered[y * width + x] = true;
            }
        }
    }
}

/// How far `x` is along a quarter circle, for a rounded edge.
fn round(x: f32) -> f32 {
    let x = 1.0 - x.clamp(0.0, 1.0);
    (1.0 - x * x).sqrt()
}

/// A rock: a ball pressed to the outline of its part of the picture, whose
/// lowest edge is on the ground.
struct Ball {
    middle: [f32; 2],
    /// How far the outline is from the middle, in each of these directions.
    reach: [f32; 48],
    /// Half the height of the outline.
    half: f32,
}

impl Ball {
    fn of(mask: &Mask) -> Self {
        let on = || (0..mask.drawn.len()).filter(|&at| mask.drawn[at]);
        let place = |at: usize| {
            [
                (at % mask.width) as f32 + 0.5,
                (at / mask.width) as f32 + 0.5,
            ]
        };
        let ends = |n: usize| {
            on().map(|at| place(at)[n])
                .fold((f32::MAX, f32::MIN), |(low, high), at| {
                    (low.min(at - 0.5), high.max(at + 0.5))
                })
        };
        let ((left, right), (top, foot)) = (ends(0), ends(1));
        let middle = [(left + right) / 2.0, (top + foot) / 2.0];
        let mut reach = [0.0f32; 48];
        for at in on() {
            let [x, y] = place(at);
            let (dx, dy) = (x - middle[0], y - middle[1]);
            let turn = (dy.atan2(dx) / TAU).rem_euclid(1.0) * reach.len() as f32;
            let turn = turn as usize % reach.len();
            reach[turn] = reach[turn].max(dx.hypot(dy) + 0.7);
        }
        // A direction with no pixel in it takes its neighbour's, and all are
        // evened out a little.
        for _ in 0..2 {
            let held = reach;
            for (n, to) in reach.iter_mut().enumerate() {
                let (a, b) = (held[(n + 47) % 48], held[(n + 1) % 48]);
                *to = held[n].max((a + b) / 2.0).max(1.0);
            }
        }
        Self {
            middle,
            reach,
            half: ((foot - top) / 2.0).max(0.5),
        }
    }

    /// Where the line of sight goes into it and comes out, from the height of its
    /// middle. `round` is half its height over half the picture's.
    fn pierced(&self, round: f32, [x, y]: [f32; 2]) -> Through {
        let (dx, dy) = (x - self.middle[0], y - self.middle[1]);
        let turn = (dy.atan2(dx) / TAU).rem_euclid(1.0) * 48.0 - 0.5;
        let (first, part) = (turn.floor(), turn - turn.floor());
        let reach = |n: f32| self.reach[n.rem_euclid(48.0) as usize % 48];
        let reach = reach(first) * (1.0 - part) + reach(first + 1.0) * part;
        let out = dx.hypot(dy) / reach;
        let up = -dy / reach.max(0.1);
        // Half the ball's height is `h`, and half its depth comes from `h` and
        // the outline: the outline of a ball seen from above is that of both.
        let h = round * self.half;
        let deep = (1.0 - round * round / 4.0).max(0.0).sqrt();
        let middle = up.clamp(-1.0, 1.0) * round * h / 2.0;
        let thick = deep * h * (1.0 - out * out).max(0.0).sqrt();
        (middle + thick, middle - thick)
    }

    /// The same for one with its outline's lowest edge on the ground.
    fn through(&self, round: f32, on: [f32; 2]) -> Through {
        let (front, back) = self.pierced(round, on);
        let middle = round * round * self.half / 2.0;
        ((middle + front).max(0.0), (middle + back).max(0.0))
    }

    /// The `round` that makes it `height` tall.
    fn round_for(&self, height: f32) -> f32 {
        // `height` is `h + h * h / (2 * half)`.
        let h = self.half * ((1.0 + 2.0 * height / self.half).sqrt() - 1.0);
        (h / self.half).clamp(0.3, 1.6)
    }
}

/// One level of something that stands on its foot: where the ground under it is
/// reached going straight down, and how far it goes each way from there.
#[derive(Clone, Copy)]
struct Level {
    height: f32,
    middle: f32,
    half: f32,
    south: f32,
    north: f32,
}

/// The levels of the thing in `mask`, `height` tall, that stands at the anchor.
/// TA shows the middle of each level at half its height above the anchor. One
/// that is `long` goes back as far as its roof does, and any other is round.
fn levels(mask: &Mask, anchor: [f32; 2], height: f32, long: bool) -> Vec<Level> {
    let row = |up: usize| (anchor[1] as i32 - up as i32).clamp(0, mask.height as i32 - 1) as usize;
    let most = ((height / 2.0) as usize).min(anchor[1].max(0.0) as usize);
    let mut ends: Vec<[f32; 2]> = Vec::new();
    let mut middle = anchor[0].clamp(0.0, mask.width as f32);
    for up in 0..=most {
        let runs = mask.runs(row(up));
        let away =
            |&(from, to): &(usize, usize)| (from as f32 - middle).max(middle - to as f32).max(0.0);
        let run = runs.into_iter().min_by(|a, b| away(a).total_cmp(&away(b)));
        match run {
            Some(run) => {
                ends.push([run.0 as f32, run.1 as f32]);
                middle = (run.0 + run.1) as f32 / 2.0;
            }
            None => match ends.last() {
                Some(&last) => ends.push(last),
                None => ends.push([middle - 1.0, middle + 1.0]),
            },
        }
    }
    let evened: Vec<[f32; 2]> = (0..ends.len())
        .map(|at| {
            let near = &ends[at.saturating_sub(3)..(at + 4).min(ends.len())];
            [0, 1].map(|n| near.iter().map(|e| e[n]).sum::<f32>() / near.len() as f32)
        })
        .collect();
    let mut ends = evened;

    let foot = ends[0];
    let half = ((foot[1] - foot[0]) / 2.0).max(1.0);
    let centre = (foot[0] + foot[1]) / 2.0;
    let near = |x: usize| (x as f32 - centre).abs() <= half / 2.0;
    let columns = || (0..mask.width).filter(|&x| near(x));
    let south = columns()
        .filter_map(|x| mask.column(x))
        .map(|(_, last)| last as f32 + 1.0 - anchor[1])
        .fold(1.0, f32::max);

    // The rows above the anchor also show the ground behind a wide foot. The
    // true width is seen only above that, so below it the width falls away from
    // the foot's to what is seen there.
    let clear = south as usize;
    if clear > 2 && clear * 10 < ends.len() * 6 {
        let above = ends[clear];
        for (up, end) in ends.iter_mut().enumerate().take(clear) {
            let left = (1.0 - up as f32 / clear as f32).powi(2);
            for n in 0..2 {
                let fallen = above[n] + (foot[n] - above[n]) * left;
                end[n] = if n == 0 {
                    end[n].max(fallen)
                } else {
                    end[n].min(fallen)
                };
            }
        }
    }

    ends.iter()
        .enumerate()
        .map(|(up, &[from, to])| {
            let middle = (from + to) / 2.0;
            let own = ((to - from) / 2.0).max(1.0);
            let share = (own / half).min(1.0);
            let column = (middle.max(0.0) as usize).min(mask.width - 1);
            let top = mask
                .column(column)
                .map_or(0.0, |(first, _)| anchor[1] - first as f32);
            Level {
                height: up as f32 * 2.0,
                middle,
                half: own,
                south: (south * share).max(1.0),
                north: if long {
                    // What shows above the front's own height is the roof.
                    (top - height / 2.0)
                        .max(south * share)
                        .min(top - up as f32)
                        .max(1.0)
                } else {
                    (south * share).min(top - up as f32).max(1.0)
                },
            }
        })
        .collect()
}

/// The line of sight through `on` and the `levels`. `square` is 2 for round
/// levels, and more for ones with corners.
fn through_levels(levels: &[Level], anchor: [f32; 2], square: i32, on: [f32; 2]) -> Through {
    let up = anchor[1] - on[1];
    let mut found: Option<Through> = None;
    let mut near = (f32::MAX, 0.0);
    let top = levels[levels.len() - 1].height;
    for level in levels {
        let across = (on[0] - level.middle).abs() / level.half;
        let from = up - level.height / 2.0;
        let along = if from < 0.0 {
            -from / level.south
        } else {
            from / level.north
        };
        let out = across.powi(square) + along.powi(square);
        if out <= 1.0 {
            let (front, back) = found.unwrap_or((0.0, f32::MAX));
            found = Some((front.max(level.height), back.min(level.height)));
            continue;
        }
        // Past the side, the nearest level, and of several as near the one whose
        // middle shows there.
        let off = out + 0.3 * (level.height - 2.0 * up).abs() / top.max(1.0);
        if off < near.0 {
            // What sticks up from the very top stands on its back edge.
            let last = level.height == top;
            let above = if last {
                (from - level.north).max(0.0)
            } else {
                0.0
            };
            near = (off, level.height + 2.0 * above);
        }
    }
    found.unwrap_or((near.1, near.1))
}

/// Something with upright sides, at most `most` tall, that stands on the lower
/// edge of its picture. Each column of pixels is a wall and then a flat top.
fn walls(mask: &Mask, depths: &[f32], most: f32) -> impl Fn([f32; 2]) -> Through {
    let columns: Vec<Option<(f32, f32)>> = (0..mask.width)
        .map(|x| {
            let (first, last) = mask.column(x)?;
            Some((first as f32, last as f32 + 1.0))
        })
        .collect();
    let evened: Vec<Option<(f32, f32)>> = (0..mask.width)
        .map(|x| {
            columns[x]?;
            let near = columns[x.saturating_sub(2)..(x + 3).min(mask.width)]
                .iter()
                .flatten();
            let count = near.clone().count() as f32;
            let sum = near.fold((0.0, 0.0), |sum, c| (sum.0 + c.0, sum.1 + c.1));
            Some((sum.0 / count, sum.1 / count))
        })
        .collect();
    let (width, height) = (mask.width, mask.height);
    let depths = depths.to_vec();
    move |[x, y]| {
        let at = (x as usize).min(width - 1);
        let near = (0..width)
            .filter_map(|n| Some((n.abs_diff(at), evened[n]?)))
            .min_by_key(|&(away, _)| away);
        let Some((_, (top, foot))) = near else {
            return (0.0, 0.0);
        };
        let shown = foot - top;
        let tall = most.min(1.8 * shown);
        let deep = shown - tall / 2.0;
        let up = foot - y;
        let front = (2.0 * up).clamp(0.0, tall);
        let back = (2.0 * (up - deep)).clamp(0.0, front.max(0.0));
        // The ends are rounded shut.
        let inside = depths[(y as usize).min(height - 1) * width + at];
        let (middle, thick) = ((front + back) / 2.0, (front - back) / 2.0);
        let thick = thick * round(inside / 3.0);
        (middle + thick, middle - thick)
    }
}

/// The best of `choices` for the picture's painted shadow: the one whose own
/// shadow goes as far east. `usual` where TA painted none.
fn by_shadow(
    picture: &Picture,
    shadow: Option<&Frame>,
    (low, high): (f32, f32),
    usual: f32,
    through: &dyn Fn(f32, [f32; 2]) -> Through,
) -> f32 {
    let Some(shadow) = shadow else {
        return usual;
    };
    let painted = (shadow.width as i32 - shadow.anchor.0) as f32;
    let mask = picture.mask;
    let east = |choice: f32| {
        (0..mask.drawn.len())
            .filter(|&at| mask.drawn[at])
            .map(|at| {
                let on = [
                    (at % mask.width) as f32 + 0.5,
                    (at / mask.width) as f32 + 0.5,
                ];
                on[0] - picture.anchor[0] + SHADOW_EAST * through(choice, on).0
            })
            .fold(f32::MIN, f32::max)
    };
    (0..=16)
        .map(|n| low + (high - low) * n as f32 / 16.0)
        .min_by(|&a, &b| {
            let off = |choice| (east(choice) - painted).abs();
            off(a).total_cmp(&off(b))
        })
        .unwrap_or(usual)
}

/// The shape of `form` with `frame` laid on it, for something `height` tall in
/// TA whose painted shadow is `shadow`. Nothing for a frame with no pixels.
pub fn mesh(form: Form, frame: &Frame, shadow: Option<&Frame>, height: f32) -> Mesh {
    let mask = Mask::of(frame);
    let mut mesh = Mesh::default();
    if !mask.drawn.contains(&true) {
        return mesh;
    }
    let anchor = [frame.anchor.0 as f32, frame.anchor.1 as f32];
    let picture = Picture {
        mask: &mask,
        anchor,
    };
    let of = |parts: &[Option<usize>], number: usize| Mask {
        drawn: parts.iter().map(|part| *part == Some(number)).collect(),
        ..mask
    };
    // The middle of its pixels.
    let centre = |mask: &Mask| {
        let (sum, count) = (0..mask.drawn.len())
            .filter(|&at| mask.drawn[at])
            .fold((0, 0), |(sum, count), at| {
                (sum + at % mask.width, count + 1)
            });
        sum as f32 / count.max(1) as f32 + 0.5
    };

    match form {
        Form::Tree => {
            let edges = mask.edges();
            let trunk = anchor[0].clamp(edges[0], edges[2]);
            picture.cards(&mut mesh, edges, TREE, trunk);
        }
        Form::Balloon => balloon(&picture, &mut mesh),
        Form::Strands => {
            let (parts, count) = mask.parts(1);
            for number in 0..count {
                let strand = of(&parts, number);
                picture.cards(&mut mesh, strand.edges(), 1.0, centre(&strand));
            }
        }
        Form::Hug => {
            let [left, top, right, bottom] = mask.edges();
            let middle = [(left + right) / 2.0, (top + bottom) / 2.0];
            let reach = ((right - left).hypot(bottom - top) / 2.0).max(1.0);
            picture.wrap(&mut mesh, &mask, Back::None, CELLS, &|[x, y]| {
                let out = (x - middle[0]).hypot(y - middle[1]) / reach;
                let height = HUG + HUG_RISE * (out.min(1.0) * FRAC_PI_2).cos();
                (height, height)
            });
        }
        Form::Boulders => {
            let (parts, count) = mask.parts(12);
            let balls: Vec<(Mask, Ball)> = (0..count)
                .map(|number| of(&parts, number))
                .map(|part| {
                    let ball = Ball::of(&part);
                    (part, ball)
                })
                .collect();
            let largest = balls
                .iter()
                .map(|(_, ball)| ball)
                .max_by(|a, b| a.half.total_cmp(&b.half));
            let round = match largest {
                // TA gives small heights to rocks of any size, so only a larger
                // one is meant.
                Some(ball) if height > 10.0 => ball.round_for(height),
                _ => by_shadow(&picture, shadow, (0.4, 1.4), 0.9, &|round, on| {
                    let at = on[1] as usize * mask.width + on[0] as usize;
                    parts[at].map_or((0.0, 0.0), |part| balls[part].1.through(round, on))
                }),
            };
            for (part, ball) in &balls {
                picture.wrap(&mut mesh, part, Back::Standing, CELLS, &|on| {
                    ball.through(round, on)
                });
            }
        }
        Form::Tower | Form::Block => {
            let square = if form == Form::Block { 4 } else { 2 };
            let height = match shadow {
                Some(shadow) if form == Form::Block => {
                    let below = anchor[1] - shadow.anchor.1 as f32;
                    let most = (2.0 * anchor[1]).max(LOWEST_BUILDING);
                    (below / SHADOW_BELOW).clamp(LOWEST_BUILDING, most)
                }
                _ => height,
            };
            let closed = mask.closed(4);
            let (parts, count) = closed.parts(30);
            // The part that stands at the anchor is as tall as TA says. Others
            // around it, such as rubble, stand on their own feet.
            let near = |number: usize| {
                let part = of(&parts, number);
                let on = (0..part.drawn.len()).filter(|&at| part.drawn[at]);
                on.map(|at| {
                    let (x, y) = ((at % mask.width) as f32, (at / mask.width) as f32);
                    (x - anchor[0]).hypot(y - anchor[1])
                })
                .fold(f32::MAX, f32::min)
            };
            let main = (0..count).min_by(|&a, &b| near(a).total_cmp(&near(b)));
            for number in 0..count {
                let whole = of(&parts, number);
                let mine = Mask {
                    drawn: (0..mask.drawn.len())
                        .map(|at| mask.drawn[at] && whole.drawn[at])
                        .collect(),
                    ..mask
                };
                if !mine.drawn.contains(&true) {
                    continue;
                }
                if Some(number) == main {
                    let levels = levels(&whole, anchor, height, form == Form::Block);
                    picture.wrap(&mut mesh, &mine, Back::Standing, CELLS, &|on| {
                        through_levels(&levels, anchor, square, on)
                    });
                } else {
                    let through = walls(&whole, &whole.depths(), height);
                    picture.wrap(&mut mesh, &mine, Back::Standing, CELLS, &through);
                }
            }
        }
        Form::Vehicle => {
            let closed = mask.closed(4);
            let at = |height: f32| levels(&closed, anchor, height, true);
            // Their files give up to twice the height their pictures have.
            let choices: Vec<Vec<Level>> = (0..=16)
                .map(|n| at(height * (0.25 + 0.75 * n as f32 / 16.0)))
                .collect();
            let through = |share: f32, on: [f32; 2]| {
                through_levels(&choices[(share * 16.0) as usize], anchor, 4, on)
            };
            let share = by_shadow(&picture, shadow, (0.0, 1.0), 0.5, &through);
            picture.wrap(&mut mesh, &mask, Back::Standing, CELLS, &|on| {
                through(share, on)
            });
        }
        Form::Walls => {
            let closed = mask.closed(2);
            let through = walls(&closed, &closed.depths(), height);
            picture.wrap(&mut mesh, &mask, Back::Standing, CELLS, &through);
        }
        Form::Tubes => {
            let depths = mask.depths();
            picture.wrap(&mut mesh, &mask, Back::Same, CELLS, &|[x, y]| {
                let at = (y as usize).min(mask.height - 1) * mask.width
                    + (x as usize).min(mask.width - 1);
                (0.5 + 9.0 * round(depths[at] / 5.0), 0.0)
            });
        }
        Form::Coral => {
            let depths = mask.depths();
            let [.., bottom] = mask.edges();
            // Round branches on a slope that rises to the north.
            let through = |lean: f32, [x, y]: [f32; 2]| {
                let at = (y as usize).min(mask.height - 1) * mask.width
                    + (x as usize).min(mask.width - 1);
                let middle = 2.0 * lean * (bottom - y).max(0.0);
                let thick = (1.0 + lean) * 3.6 * depths[at].sqrt();
                (middle + thick, (middle - thick).max(0.0))
            };
            let lean = by_shadow(&picture, shadow, (0.2, 0.6), 0.4, &through);
            picture.wrap(&mut mesh, &mask, Back::Same, CELLS, &|on| through(lean, on));
        }
        Form::Rails => rails(&picture, &mut mesh),
        Form::Rocks => kingdoms::rocks(&picture, &mut mesh, height),
        Form::Slim => kingdoms::slim(&picture, &mut mesh, height),
        Form::Rooted => kingdoms::rooted(&picture, &mut mesh),
        Form::Leafy => kingdoms::leafy(&picture, &mut mesh),
        Form::Crown => kingdoms::crown(&picture, &mut mesh, frame, shadow),
        Form::Cone => kingdoms::cone(&picture, &mut mesh, height),
        Form::Cast => match shadow {
            Some(shadow) => kingdoms::cast(&picture, &mut mesh, shadow, height),
            None => kingdoms::cone(&picture, &mut mesh, height),
        },
    }
    mesh
}

/// A gas plant: a ball on a stalk. TA drew it from its camera, where a ball is a
/// little taller than it is wide.
fn balloon(picture: &Picture, mesh: &mut Mesh) {
    let mask = picture.mask;
    let wide: Vec<usize> = (0..mask.height)
        .map(|y| mask.runs(y).iter().map(|(from, to)| to - from).max())
        .map(|most| most.unwrap_or(0))
        .collect();
    let most = wide.iter().copied().max().unwrap_or(0);
    // The ball ends where the picture narrows to the stalk.
    let end = wide
        .iter()
        .rposition(|&wide| wide * 5 >= most * 2)
        .map_or(mask.height, |y| y + 1);
    let part = |above: bool| Mask {
        drawn: (0..mask.drawn.len())
            .map(|at| mask.drawn[at] && (at / mask.width < end) == above)
            .collect(),
        ..*mask
    };
    let (ball, stalk_mask) = (part(true), part(false));
    let shape = Ball::of(&ball);
    let middle = 2.0 * (picture.anchor[1] - shape.middle[1]).max(0.0);
    let round = 0.894;
    let through = |on| {
        let (front, back) = shape.pierced(round, on);
        ((middle + front).max(0.0), (middle + back).max(0.0))
    };
    picture.wrap(mesh, &ball, Back::Same, PLAYED_CELLS, &through);
    stalk(
        picture,
        mesh,
        &ball,
        &stalk_mask,
        shape.middle,
        middle,
        0.7 * shape.half,
    );
}

/// What holds up `ball`, whose middle shows at `to` and is `middle` high: the
/// pixels of `stalk`, which are all below it, and the rest of the way to `short`
/// under the middle.
fn stalk(
    picture: &Picture,
    mesh: &mut Mesh,
    ball: &Mask,
    stalk: &Mask,
    to: [f32; 2],
    middle: f32,
    short: f32,
) {
    let mask = picture.mask;
    let rows = || (0..mask.height).filter(|&y| !stalk.runs(y).is_empty());
    let columns = || (0..mask.width).filter(|&x| stalk.column(x).is_some());
    if let (Some(left), Some(right), Some(foot)) =
        (columns().next(), columns().next_back(), rows().next_back())
    {
        let end = rows().next().unwrap_or(foot);
        let edges = [left, end, right + 1, foot + 1].map(|at| at as f32);
        let trunk = (edges[0] + edges[2]) / 2.0;
        picture.cards(mesh, edges, 1.0, trunk);
        // From TA's camera the ball hides where the stalk goes into it. The rest
        // of the way up shows the stalk's top again, upside down.
        let rise = middle - short - 2.0 * (edges[3] - edges[1]);
        let shown = (rise / 2.0).min(edges[3] - edges[1]);
        let to = to[0];
        // As wide as the ball can hide it, up to half the stalk.
        let hidden = |wide: f32| {
            (0..=rise as usize).all(|up| {
                let part = (up as f32 / rise).min(1.0);
                let y = edges[1] - part * rise / 2.0 - 0.5;
                let along = trunk + part * (to - trunk);
                let half = wide * (edges[2] - edges[0]) / 2.0;
                let ends = (along - half).floor() as i32..(along + half).ceil() as i32;
                ends.into_iter().all(|x| ball.get(x, y.floor() as i32))
            })
        };
        let wide = [0.5, 0.35, 0.2, 0.1].into_iter().find(|&wide| hidden(wide));
        if let Some(wide) = wide.filter(|_| shown > 0.0) {
            let from = mesh.corners.len();
            picture.cards(
                mesh,
                [edges[0], edges[1], edges[2], edges[1] + shown],
                1.0,
                trunk,
            );
            for (n, corner) in mesh.corners[from..].iter_mut().enumerate() {
                let part = (corner.on[1] - edges[1]) / shown;
                let south = corner.at[2] - corner.at[1] / 2.0 - corner.on[1];
                // To the ball's middle. The second card stays edge on.
                if n < 4 {
                    let middle = trunk - picture.anchor[0];
                    corner.at[0] = middle + wide * (corner.at[0] - middle);
                    corner.at[0] += part * (to - trunk);
                }
                corner.at[1] = 2.0 * (edges[3] - edges[1]) + part * rise;
                corner.at[2] = corner.at[1] / 2.0 + south + edges[1] - part * rise / 2.0;
            }
        }
    }
}

/// A raised track. TA draws its two rails and what joins them level, on a
/// pillar whose middle is in the anchor's column.
fn rails(picture: &Picture, mesh: &mut Mesh) {
    let pillar = picture.anchor[0];
    let mask = picture.mask;
    let column = (pillar.max(0.0) as usize).min(mask.width - 1);
    let foot = mask.column(column).map_or(0, |(_, last)| last + 1);
    let shown = (RAIL / 2.0) as usize;
    // As wide as it is near its foot.
    let row = foot.saturating_sub(6).min(mask.height - 1);
    let (left, right) = mask
        .runs(row)
        .into_iter()
        .find(|&(from, to)| (from..to).contains(&column))
        .unwrap_or((column, column + 1));
    let is_pillar = |at: usize| {
        let (x, y) = (at % mask.width, at / mask.width);
        (left..right).contains(&x) && (foot.saturating_sub(shown)..foot).contains(&y)
    };
    let part = |of_pillar: bool| Mask {
        drawn: (0..mask.drawn.len())
            .map(|at| mask.drawn[at] && is_pillar(at) == of_pillar)
            .collect(),
        ..*mask
    };
    let deck = part(false);
    if deck.drawn.contains(&true) {
        picture.wrap(mesh, &deck, Back::Same, CELLS, &|_| {
            (RAIL, RAIL - RAIL_DEPTH)
        });
    }
    let stand = part(true);
    if stand.drawn.contains(&true) {
        let (foot, deep) = (foot as f32, (right - left) as f32);
        let middle = (left + right) as f32 / 2.0;
        picture.wrap(mesh, &stand, Back::Standing, CELLS, &|[x, y]| {
            let front = (2.0 * (foot - y)).clamp(0.0, RAIL);
            let back = (2.0 * (foot - y - deep)).clamp(0.0, front);
            // Shut at its sides.
            let inside = deep / 2.0 - (x - middle).abs();
            let (centre, thick) = ((front + back) / 2.0, (front - back) / 2.0);
            let thick = thick * round(inside / 2.0);
            (centre + thick, centre - thick)
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A picture filled where `fill` says, with its anchor at `anchor`.
    fn frame(
        (width, height): (usize, usize),
        anchor: (i32, i32),
        fill: impl Fn(f32, f32) -> bool,
    ) -> Frame {
        let pixels = (0..width * height)
            .map(|at| fill((at % width) as f32 + 0.5, (at / width) as f32 + 0.5).then_some(1))
            .collect();
        Frame {
            width,
            height,
            anchor,
            pixels,
        }
    }

    const FORMS: [Form; 19] = [
        Form::Tree,
        Form::Balloon,
        Form::Strands,
        Form::Hug,
        Form::Boulders,
        Form::Coral,
        Form::Tower,
        Form::Block,
        Form::Vehicle,
        Form::Walls,
        Form::Tubes,
        Form::Rails,
        Form::Rocks,
        Form::Slim,
        Form::Rooted,
        Form::Leafy,
        Form::Crown,
        Form::Cone,
        Form::Cast,
    ];

    /// A blob with an arm, a hole and a speck.
    fn odd() -> Frame {
        frame((61, 90), (30, 70), |x, y| {
            let blob = (x - 30.0).hypot((y - 60.0) * 0.8) < 22.0;
            let hole = (x - 34.0).hypot(y - 62.0) < 4.0;
            let arm = (y - x).abs() < 3.0 || ((x - 30.0).abs() < 2.0 && y < 60.0);
            let speck = x > 57.0 && y > 87.0;
            (blob && !hole) || arm || speck
        })
    }

    #[test]
    fn tas_camera_sees_the_picture_and_nothing_else() {
        for form in FORMS {
            let frame = odd();
            let mesh = mesh(form, &frame, None, 60.0);
            assert!(!mesh.indices.is_empty(), "{form:?}");
            assert!(mesh.corners.iter().all(|c| c.at[1] >= 0.0), "{form:?}");
            let seen = |corner: &Corner| {
                let [x, y, z] = corner.at;
                [x + 30.0, 70.0 + z - y / 2.0]
            };
            // What the camera sees at each pixel: the nearest face that is turned
            // to it, by how near that is.
            let mut near = vec![(f32::MIN, None); frame.pixels.len()];
            for face in mesh.indices.as_chunks::<3>().0 {
                let face = face.map(|n| mesh.corners[n as usize]);
                let at = face.map(|corner| seen(&corner));
                let side = |p: [f32; 2], q: [f32; 2], r: [f32; 2]| {
                    (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
                };
                let area = side(at[0], at[1], at[2]);
                if area >= -0.02 {
                    continue;
                }
                let rows = at.map(|p| p[1]);
                let (top, foot) = (
                    rows.into_iter().fold(f32::MAX, f32::min).max(0.0) as usize,
                    rows.into_iter().fold(0.0, f32::max).ceil() as usize,
                );
                for y in top..foot.min(frame.height) {
                    for x in 0..frame.width {
                        let here = [x as f32 + 0.5, y as f32 + 0.5];
                        let parts =
                            [(1, 2), (2, 0), (0, 1)].map(|(p, q)| side(at[p], at[q], here) / area);
                        if parts.iter().any(|&part| part < 0.0) {
                            continue;
                        }
                        let mix = |of: [f32; 3]| (0..3).map(|n| of[n] * parts[n]).sum::<f32>();
                        let on = [0, 1].map(|n| mix(face.map(|corner| corner.on[n])));
                        // Its picture is clear here, so it does not hide a thing.
                        let pixel = on[1] as usize * frame.width + on[0] as usize;
                        if frame.pixels.get(pixel).is_none_or(Option::is_none) {
                            continue;
                        }
                        let deep = mix(face.map(|corner| corner.at[1] * 2.0 + corner.at[2]));
                        let held = &mut near[y * frame.width + x];
                        if deep > held.0 {
                            *held = (deep, Some(on));
                        }
                    }
                }
            }
            for (at, (_, on)) in near.into_iter().enumerate() {
                let here = [at % frame.width, at / frame.width].map(|at| at as f32 + 0.5);
                assert_eq!(
                    on.is_some(),
                    frame.pixels[at].is_some(),
                    "{form:?} {here:?}"
                );
                if let Some(on) = on {
                    let off: f32 = (0..2).map(|n| (on[n] - here[n]).abs()).sum();
                    assert!(off < 0.1, "{form:?} {here:?} {on:?}");
                }
            }
        }
    }

    #[test]
    fn every_drawn_pixel_is_on_a_face_turned_to_tas_camera() {
        for form in FORMS {
            let frame = odd();
            let mesh = mesh(form, &frame, None, 60.0);
            let mut covered = vec![false; frame.pixels.len()];
            for face in mesh.indices.as_chunks::<3>().0 {
                let face = face.map(|n| {
                    let [x, y, z] = mesh.corners[n as usize].at;
                    [x + 30.0, 70.0 + z - y / 2.0]
                });
                // Cards seen edge on have no inside.
                let wide = (0..3).any(|n| (face[n][0] - face[0][0]).abs() > 0.01);
                if wide {
                    cover(&mut covered, frame.width, face);
                }
            }
            let lost = (0..covered.len()).filter(|&at| frame.pixels[at].is_some() && !covered[at]);
            assert_eq!(lost.count(), 0, "{form:?}");
        }
    }

    fn tall(mesh: &Mesh) -> f32 {
        mesh.corners.iter().map(|c| c.at[1]).fold(0.0, f32::max)
    }

    #[test]
    fn a_shape_is_as_tall_as_ta_says_or_as_its_shadow_does() {
        // A round tower 100 tall and 20 across: half its height shows.
        let tower = frame((20, 70), (10, 60), |x, y| {
            let end = (100.0 - (x - 10.0) * (x - 10.0)).max(0.0).sqrt();
            y > 10.0 - end && y < 60.0 + end
        });
        let made = mesh(Form::Tower, &tower, None, 100.0);
        assert!((tall(&made) - 100.0).abs() < 8.0, "{}", tall(&made));
        let deepest = made.corners.iter().map(|c| c.at[2]);
        let (south, north) = (
            deepest.clone().fold(f32::MIN, f32::max),
            deepest.fold(f32::MAX, f32::min),
        );
        assert!(
            (south - 10.0).abs() < 2.0 && north > -14.0,
            "{south} {north}"
        );

        let rock = frame((40, 40), (20, 20), |x, y| (x - 20.0).hypot(y - 20.0) < 20.0);
        let shadow = |east: usize| frame((20 + east, 30), (20, 15), |_, _| true);
        let low = tall(&mesh(Form::Boulders, &rock, Some(&shadow(22)), 5.0));
        let high = tall(&mesh(Form::Boulders, &rock, Some(&shadow(34)), 5.0));
        assert!(low < high && low > 5.0, "{low} {high}");
        let said = tall(&mesh(Form::Boulders, &rock, None, 30.0));
        assert!((said - 30.0).abs() < 4.0, "{said}");
    }

    #[test]
    fn low_plants_stay_low_and_a_frame_with_no_pixels_makes_nothing() {
        let plant = tall(&mesh(Form::Hug, &odd(), None, 0.0));
        assert!(plant <= HUG + HUG_RISE, "{plant}");
        let empty = frame((4, 4), (0, 0), |_, _| false);
        for form in FORMS {
            assert_eq!(mesh(form, &empty, None, 10.0), Mesh::default());
        }
    }

    #[test]
    fn separate_strands_stand_by_themselves() {
        let kelp = frame((30, 30), (15, 15), |x, y| {
            (x < 3.0 && y < 10.0) || (x > 20.0 && x < 22.0 && y > 12.0 && y < 20.0)
        });
        let made = mesh(Form::Strands, &kelp, None, 250.0);
        assert_eq!(made.corners.len(), 16);
        // Twice the pixels it shows, as it stands straight up.
        assert_eq!(tall(&made), 20.0);
    }
}
