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
use crate::ta_water::DEEPEST;

mod cast;
mod crossed;
mod cut;
mod dish;
mod few;
mod figure;
mod kingdoms;
mod net;
mod pedestal;
mod stone;
mod upright;

use cast::fitted;
pub use cast::SUN;
use crossed::{cards, leaning};
use cut::CLOSE;
pub use dish::Dish;
use figure::{Figure, Rubble};
pub use kingdoms::tree;
use pedestal::Pedestal;
pub use stone::{Painted, Stone};
use upright::Upright;

/// How far TA's painted shadows fall to the east for each pixel of height. Its
/// upright lamps and gas plants, which say their true height, give 0.36 to 0.47.
const SHADOW_EAST: f32 = SUN[0];

/// How much lower than the thing itself the picture shows the shadow of its top,
/// for each pixel of height: half the height, less the 0.28 that the shadow
/// falls to the north. It gives most of TA's intact buildings the height that
/// their files do, such as 209 for 200 and 290 for 280. The files give ruins up to
/// twice what their shadows show, so those go by the shadow too, some of them by
/// [`by_outline`].
const SHADOW_BELOW: f32 = 0.22;
const LOWEST_BUILDING: f32 = 15.0;

/// The most cells along a side of a picture, and of each picture that a gas
/// plant plays, as it has 20.
const CELLS: usize = 40;
const PLAYED_CELLS: usize = 8;

/// The same for rubble, whose blocks are 10 to 16 pixels wide, and for a statue.
const FINE_CELLS: usize = 80;

/// How tall a statue can be, in twentieths of what it is when it stands straight. Its
/// shadow says which.
const STATUE_LEANS: std::ops::RangeInclusive<u8> = 14..=20;

/// The same where the shadow cannot be matched. Those of TA's two commanders fit this as
/// well as a height of 1, which looks stretched from the side.
const STATUE: f32 = 0.85;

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
/// times as tall and leans a little to the north. TA's shadow says how far each
/// tree leans, unless less than [`TREE_ALIKE`] of it can be matched. The shadows of
/// trees are ragged, and no two flat cards match one well.
///
/// The leans are in twentieths. The shadows of pines say that they stand straight,
/// but a wood of trees twice as tall as TA shows them looks like a field of spears.
const TREE: f32 = 0.7;
const TREE_LEANS: std::ops::RangeInclusive<u8> = 10..=17;
const TREE_ALIKE: f32 = 0.2;

/// The most that kelp is tall, so that it stays under water where the sea is deepest.
const KELP: f32 = 0.9 * DEEPEST as f32;

/// How tall a barrier or a vehicle can be, as a part of the narrow side of its
/// picture. The picture of one that runs north to south does not say how much of
/// it is height, and TA's files give some of them four times what their shadows
/// show (#6571).
const BARRIER: f32 = 0.9;
const VEHICLE: f32 = 0.8;

/// How many pixels a vehicle shows from top to bottom, roof and front, for each
/// pixel that counts as its narrow side.
const VEHICLE_SHOWN: f32 = 1.4;

/// How much of the shadow of a barrier or a vehicle has to match TA's for its height
/// to be the one that matched.
const SOLID_ALIKE: f32 = 0.5;

/// How many pixels in from the outline the picture on a back starts. TA draws a
/// dark or a white line there, which belongs to the front.
const RIM: f32 = 1.5;

/// How steep the edges of the front and the back of a rock are, for [`bulge`]. TA
/// draws the far edge dark, and a steep front would spread that over the north.
const FRONT_STEEP: f32 = 1.8;
const STEEP: f32 = 2.5;

/// How far the back of a rock goes from the deepest place in its picture, as a part
/// of the way to the outline. The rest is the dark side that TA painted.
const LIT: f32 = 0.55;

/// How far to the west of there it starts from, as the same part. Both games light
/// their pictures from the west.
const WEST: f32 = 0.25;

/// How far the picture on the back of a rock is turned, in radians. Upright, the
/// places where it turns round would make the two halves of the back a pair.
const TURN: f32 = 0.5;

/// TA draws the far edge of a rock dark, and a ball would show that from the north
/// as a black band. So a rock's front is only this much as thick as a ball's.
const FLAT: f32 = 0.8;

/// From this far out, the north of the front no longer falls away to the edge, but
/// goes up by at least [`RISE`] for each pixel, which a camera 40 degrees up in the north
/// sees almost edge on.
const LEVEL: f32 = 0.55;
const RISE: f32 = 0.55;

/// The way on the picture to the middle of that edge: north, and a little to the
/// east, where TA's dark side is.
const FAR_SIDE: [f32; 2] = [0.4, -0.92];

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

    /// Drops the corners that no face has.
    fn trimmed(self) -> Self {
        let mut numbers = vec![None; self.corners.len()];
        let mut corners = Vec::new();
        let indices = self
            .indices
            .into_iter()
            .map(|n| {
                *numbers[n as usize].get_or_insert_with(|| {
                    corners.push(self.corners[n as usize]);
                    corners.len() as u32 - 1
                })
            })
            .collect();
        Self { corners, indices }
    }

    fn face(&mut self, corners: &[Corner; 4]) {
        let from = self.corners.len() as u32;
        self.corners.extend(corners);
        self.indices.extend([0, 1, 2, 0, 2, 3].map(|n| from + n));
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

    /// The number of the pixel at `on`, or of the nearest there is.
    fn at(&self, [x, y]: [f32; 2]) -> usize {
        let [column, row] = [(x, self.width), (y, self.height)]
            .map(|(at, side)| (at.max(0.0) as usize).min(side - 1));
        row * self.width + column
    }

    /// How many of some places spread over a face of the picture are clear.
    fn clear_in(&self, [a, b, c]: [[f32; 2]; 3]) -> usize {
        const PARTS: usize = 6;
        (0..=PARTS)
            .flat_map(|i| (0..=PARTS - i).map(move |j| (i, j)))
            .filter(|&(i, j)| {
                let (i, j) = (i as f32 / PARTS as f32, j as f32 / PARTS as f32);
                let on = [0, 1].map(|n| a[n] + (b[n] - a[n]) * i + (c[n] - a[n]) * j);
                !self.get(on[0].floor() as i32, on[1].floor() as i32)
            })
            .count()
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

    /// The drawn pixels in squares, `cells` of them along the longer side of the picture,
    /// whose corners are brought in to the outline.
    fn grid(&self, cells: usize) -> Grid {
        let (width, height) = (self.width, self.height);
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
                    (i * step..((i + 1) * step).min(width)).any(|x| self.drawn[y * width + x])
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
        let nearest = self.nearest(true);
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
        let cell = |at| Grid::corners(row, at);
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
                        .any(|x| self.drawn[y * width + x] && !covered[y * width + x])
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
        Grid {
            step,
            row,
            points,
            used,
        }
    }
}

/// A picture in squares.
struct Grid {
    /// How many pixels wide each is.
    step: usize,
    /// How many corners there are in a row.
    row: usize,
    points: Vec<[f32; 2]>,
    /// The squares with something drawn in them, by their column and row.
    used: Vec<(usize, usize)>,
}

impl Grid {
    /// The numbers of a square's corners, from its top left one round by its foot.
    fn corners(row: usize, (i, j): (usize, usize)) -> [usize; 4] {
        [
            j * row + i,
            (j + 1) * row + i,
            (j + 1) * row + i + 1,
            j * row + i + 1,
        ]
    }

    fn cell(&self, at: (usize, usize)) -> [usize; 4] {
        Self::corners(self.row, at)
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
    /// The back of a thing that stands on the ground. TA never drew it, so it is
    /// the front turned round: at each height it shows what the front has there,
    /// as large as the front does.
    Standing,
    /// The inside of the front, for a spire whose own back is made by
    /// [`Picture::north_half`]. It is what shows in any gap between the two.
    Inside,
    /// The back of a rock. It has the middle of the front's picture all over, as
    /// large as the front does.
    Round,
    /// The sides of rubble, with a picture that goes round them.
    Wound,
}

impl Back {
    /// Whether the back is the far side of the line of sight through each pixel.
    fn is_far_side(self) -> bool {
        !matches!(self, Self::None | Self::Inside)
    }
}

/// Where the picture is to be laid.
struct Picture<'a> {
    mask: &'a Mask,
    /// The anchor, in pixels from the top left corner.
    anchor: [f32; 2],
    /// Its cards are plain rectangles, and not cut to the outline.
    plain: bool,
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
        let grid = mine.grid(cells);
        let cell = |at| grid.cell(at);
        let Grid {
            step,
            ref points,
            ref used,
            ..
        } = grid;
        let mut numbers = vec![None; points.len()];
        let from = mesh.corners.len() as u32;
        let mut heights: Vec<Through> = Vec::new();
        for &at in used {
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
        let shown = match back {
            Back::Standing | Back::Wound => self.mirrored(mine, through),
            Back::Round => self.papered(mine, through),
            Back::None | Back::Inside | Back::Same => Vec::new(),
        };
        // What the back shows behind `on`, going by its pixel's.
        let behind = |on: [f32; 2]| {
            let at = mine.at(on);
            shown.get(at).map_or(on, |to| {
                let from = [at % width, at / width].map(|at| at as f32 + 0.5);
                [0, 1].map(|n| to[n] + on[n] - from[n])
            })
        };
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
                .map(|(front, &(_, far))| Corner {
                    on: match back {
                        // The same cut-out as the front, with its holes.
                        Back::Standing | Back::Wound => behind(front.on),
                        _ => to(behind(front.on)),
                    },
                    ..self.place(front.on, far)
                })
                .collect();
            mesh.corners.extend(backs);
        }
        if back == Back::Inside {
            // It has corners of its own, as which way a corner points in Beyond All Reason
            // goes by its faces, and two that face apart would leave it to chance.
            let fronts = mesh.corners[from as usize..].to_vec();
            mesh.corners.extend(fronts);
        }
        for &at in used {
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
                    mesh.face(&face);
                }
            } else {
                mesh.indices.extend([a, b, c, a, c, d].map(|n| from + n));
            }
            if back == Back::Inside && high - low <= jump(step) {
                mesh.indices
                    .extend([a, c, b, a, d, c].map(|n| from + count + n));
            }
            if back.is_far_side() {
                for turned in [[a, c, b], [a, d, c]] {
                    let own = turned.map(|n| mesh.corners[(from + n) as usize].on);
                    let mut face = turned.map(|n| from + count + n);
                    if back == Back::Wound {
                        let corners = face.map(|n| mesh.corners[n as usize]);
                        let down = [0, 1, 2].map(|n| corners[n].on[1] - own[n][1]);
                        let shown = self.wound(mine, own, down, through);
                        let next = mesh.corners.len() as u32;
                        for (corner, on) in corners.into_iter().zip(shown) {
                            mesh.corners.push(Corner { on, ..corner });
                        }
                        face = [next, next + 1, next + 2];
                    }
                    let shown = face.map(|n| mesh.corners[n as usize].on);
                    // One that goes past the outline would have a hole, so it has
                    // the front's own pixels.
                    if mine.clear_in(shown) <= mine.clear_in(own) {
                        mesh.turned_away(face);
                        continue;
                    }
                    let next = mesh.corners.len() as u32;
                    for (n, on) in face.into_iter().zip(own) {
                        let corner = mesh.corners[n as usize];
                        mesh.corners.push(Corner { on, ..corner });
                    }
                    mesh.turned_away([next, next + 1, next + 2]);
                }
            }
        }
        if back != Back::None {
            self.rim(mesh, mine, step, back, &behind, through);
        }
    }

    /// The side of a round thing that TA's camera does not see: at each of its
    /// `levels` the front's own edge and pixels, turned to the north.
    fn north_half(&self, mesh: &mut Mesh, mine: &Mask, levels: &[Level]) {
        self.hidden(mesh, mine, mine, levels, None);
    }

    /// The same for something that any of `over` can hide from the camera. One with
    /// a `plain` pixel is made all the way round, and has that pixel where its own
    /// picture `mine` has nothing near to show.
    fn hidden(
        &self,
        mesh: &mut Mesh,
        mine: &Mask,
        over: &Mask,
        levels: &[Level],
        plain: Option<[f32; 2]>,
    ) {
        const HALF: usize = 16;
        let round = HALF * if plain.is_some() { 2 } else { 1 };
        /// How wide the rings are. A face that cannot be used, such as one past a
        /// notch in the outline, is taken from the next. Each has another behind
        /// it, so that no gap between two can be seen through.
        const RINGS: &[f32] = &[1.0, 0.92, 0.8, 0.6, 0.4];
        /// How many pixels away its own picture can still be taken from.
        const FAR: usize = 12;
        let inner = mine.inner();
        let step = levels.len().div_ceil(CELLS).max(1);
        let last = levels.len() - 1;
        let rows: Vec<&Level> = (0..last)
            .step_by(step)
            .chain([last])
            .map(|n| &levels[n])
            .collect();
        let from = mesh.corners.len() as u32;
        let front = self.nearness(mesh, over);
        // The least height of the front at and around a place on the picture.
        let before = |[x, y]: [f32; 2]| {
            (-1..=1)
                .flat_map(|down| (-1..=1).map(move |across| (across, down)))
                .map(|(across, down)| (x.floor() as i32 + across, y.floor() as i32 + down))
                .filter(|&(x, y)| over.get(x, y))
                .map(|(x, y)| {
                    let near = front[y as usize * mine.width + x as usize];
                    (near - (y as f32 + 0.5 - self.anchor[1])) / 2.5
                })
                .fold(f32::MAX, f32::min)
        };
        for (ring, level) in RINGS
            .iter()
            .flat_map(|ring| rows.iter().map(move |level| (ring, level)))
        {
            for n in 0..=round {
                let (sin, cos) = (std::f32::consts::PI * n as f32 / HALF as f32).sin_cos();
                let (sin, x) = (ring * sin, level.middle + ring * level.half * cos);
                let foot = self.anchor[1] - level.height / 2.0;
                let at = mine.at([x, foot + level.south * if n <= HALF { sin } else { -sin }]);
                let to = inner[at].unwrap_or(at);
                let on = [to % mine.width, to / mine.width].map(|at| at as f32 + 0.5);
                let far = (at % mine.width)
                    .abs_diff(to % mine.width)
                    .max((at / mine.width).abs_diff(to / mine.width));
                let on = plain.filter(|_| far > FAR).unwrap_or(on);
                // No further than the picture shows in that column.
                let column = (x.max(0.0) as usize).min(mine.width - 1);
                let top = over
                    .column(column)
                    .map_or(foot, |(top, _)| top as f32 + 0.5);
                let y = if n <= HALF {
                    (foot - level.north * sin).max(top).min(foot)
                } else {
                    foot - level.south * sin
                };
                // Just behind the front, which then hides it. The top edge meets it.
                let height = if level.height == levels[last].height {
                    level.height
                } else {
                    level.height.min(before([x, y]) - 1.0).max(0.0)
                };
                mesh.corners.push(Corner {
                    on,
                    ..self.place([x, y], height)
                });
            }
        }
        let wide = round as u32 + 1;
        let whole = rows.len() as u32 * wide;
        let faces = (0..rows.len() as u32 - 1)
            .flat_map(|row| (0..round as u32).map(move |n| from + row * wide + n))
            .flat_map(|a| [[a, a + 1, a + wide + 1], [a, a + wide + 1, a + wide]]);
        for face in faces {
            let usable = (0..RINGS.len() as u32)
                .map(|ring| face.map(|n| n + ring * whole))
                .filter(|&face| {
                    let on = face.map(|n| mesh.corners[n as usize].on);
                    let seen = self.seen(mesh, face, over);
                    (plain.is_some() || mine.clear_in(on) == 0)
                        && seen
                            .into_iter()
                            .all(|(at, near)| over.drawn[at] && near < front[at])
                })
                .take(2);
            let usable: Vec<[u32; 3]> = usable.collect();
            for face in usable {
                let corners = face.map(|n| mesh.corners[n as usize]);
                match plain {
                    Some(on)
                        if corners.iter().any(|corner| corner.on == on)
                            || mine.clear_in(corners.map(|corner| corner.on)) > 0 =>
                    {
                        let next = mesh.corners.len() as u32;
                        mesh.corners
                            .extend(corners.map(|corner| Corner { on, ..corner }));
                        mesh.indices.extend([next, next + 1, next + 2]);
                    }
                    _ => mesh.indices.extend(face),
                }
            }
        }
    }

    /// The pixels whose middles TA's camera sees in a face, and how near to it the
    /// face is there. None where the face is turned away.
    fn seen(&self, mesh: &Mesh, face: [u32; 3], mine: &Mask) -> Vec<(usize, f32)> {
        let at = face.map(|n| {
            let [x, y, z] = mesh.corners[n as usize].at;
            let on = [x + self.anchor[0], z - y / 2.0 + self.anchor[1]];
            (on, 2.0 * y + z)
        });
        let side = |p: [f32; 2], q: [f32; 2], r: [f32; 2]| {
            (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
        };
        let [a, b, c] = at.map(|(on, _)| on);
        let area = side(a, b, c);
        if area >= 0.0 {
            return Vec::new();
        }
        let ends = |n: usize, most: usize| {
            let low = a[n].min(b[n]).min(c[n]).max(0.0) as usize;
            let high = a[n].max(b[n]).max(c[n]).max(0.0).ceil() as usize;
            low..high.min(most)
        };
        ends(1, mine.height)
            .flat_map(|y| ends(0, mine.width).map(move |x| (x, y)))
            .filter_map(|(x, y)| {
                let on = [x as f32 + 0.5, y as f32 + 0.5];
                let parts = [side(b, c, on), side(c, a, on), side(a, b, on)].map(|p| p / area);
                let inside = parts.iter().all(|&part| part >= -1e-3);
                let near = (0..3).map(|n| parts[n] * at[n].1).sum();
                inside.then_some((y * mine.width + x, near))
            })
            .collect()
    }

    /// How near to TA's camera the mesh is at each pixel.
    fn nearness(&self, mesh: &Mesh, mine: &Mask) -> Vec<f32> {
        let mut nearest = vec![f32::MIN; mine.drawn.len()];
        for &face in mesh.indices.as_chunks::<3>().0 {
            for (at, near) in self.seen(mesh, face, mine) {
                nearest[at] = nearest[at].max(near);
            }
        }
        nearest
    }

    /// For each pixel, the place on the picture that the front has at the height
    /// at which the line of sight through the pixel comes out of the back.
    fn mirrored(&self, mine: &Mask, through: &dyn Fn([f32; 2]) -> Through) -> Vec<[f32; 2]> {
        let whole = mine.closed(4);
        let nearest = whole.nearest(true);
        let mut down = vec![0.0; mine.drawn.len()];
        for x in 0..mine.width {
            for [top, end] in whole.rows(x) {
                let sights: Vec<Through> = (top..end)
                    .map(|y| through([x as f32 + 0.5, y as f32 + 0.5]))
                    .collect();
                let last = sights.len() - 1;
                for (n, &(_, back)) in sights.iter().enumerate() {
                    // The first row below that is as low, and not the line that TA
                    // draws round a thing.
                    let to = (n..=last).find(|&to| sights[to].0 <= back);
                    let to = to.unwrap_or(last) as f32;
                    let to = to.max(n as f32 + RIM).min(last as f32);
                    down[(top + n) * mine.width + x] = to - n as f32;
                }
            }
        }
        (0..down.len())
            .map(|at| {
                let [x, y] = [at % mine.width, at / mine.width].map(|at| at as f32 + 0.5);
                [x, y + nearest[at].map_or(0.0, |to| down[to])]
            })
            .collect()
    }

    /// For each pixel, the place on the picture that a round back shows where the
    /// line of sight through the pixel comes out. The back has the middle of the
    /// front all over, as large as the front does, turned round at each edge of it
    /// so that the pixels meet.
    fn papered(&self, mine: &Mask, through: &dyn Fn([f32; 2]) -> Through) -> Vec<[f32; 2]> {
        let ball = Ball::of(mine);
        let depths = mine.depths();
        let deepest = (0..depths.len()).max_by(|&a, &b| depths[a].total_cmp(&depths[b]));
        let deepest = deepest.unwrap_or(0);
        let mut lit = [deepest % mine.width, deepest / mine.width].map(|at| at as f32 + 0.5);
        lit[0] -= WEST * depths[deepest];
        let reach = (LIT * depths[deepest]).max(1.0);
        let (front, back) = through(ball.middle);
        let centre = self.place(ball.middle, (front + back) / 2.0).at;
        let places: Vec<[f32; 3]> = (0..mine.drawn.len())
            .map(|at| {
                let on = [at % mine.width, at / mine.width].map(|at| at as f32 + 0.5);
                let at = self.place(on, through(on).1).at;
                [0, 1, 2].map(|n| at[n] - centre[n])
            })
            .collect();
        let most = |n: usize| {
            let drawn = places.iter().zip(&mine.drawn).filter(|(_, &on)| on);
            drawn.map(|(at, _)| at[n].abs()).fold(1.0, f32::max)
        };
        let (wide, tall) = (most(0), most(1));
        // There and back again.
        let fold = |along: f32| {
            let along = (along / reach + 1.0).rem_euclid(4.0);
            if along < 2.0 {
                along - 1.0
            } else {
                3.0 - along
            }
        };
        places
            .iter()
            .map(|&[east, up, south]| {
                let round = wide * east.atan2(-south);
                let rise = tall * (up / tall).atan2(east.hypot(south) / wide);
                let (sin, cos) = TURN.sin_cos();
                let (x, y) = (
                    fold(round * cos - rise * sin),
                    fold(rise * cos + round * sin),
                );
                // The square drawn in to a disc, as its corners would reach what TA
                // painted dark, and four of them meet.
                [
                    lit[0] + reach * x * (1.0 - y * y / 2.0).sqrt(),
                    lit[1] - reach * y * (1.0 - x * x / 2.0).sqrt(),
                ]
            })
            .collect()
    }

    /// Closes the edge of the front, and with `both` of the back. A round side is
    /// steepest there, and each stops before it gets round to the other.
    fn rim(
        &self,
        mesh: &mut Mesh,
        mine: &Mask,
        step: usize,
        kind: Back,
        behind: &dyn Fn([f32; 2]) -> [f32; 2],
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
                    // north edge, so a back with a picture of its own has all of it.
                    let north = match kind {
                        Back::Standing | Back::Round | Back::Wound => (-dx / long).max(0.0),
                        Back::None | Back::Inside | Back::Same => 0.0,
                    };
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
                    mesh.face(&[a, d, c, b]);
                }
                if kind.is_far_side() {
                    let from = mesh.corners.len() as u32;
                    mesh.corners.extend([a, e, f, d].map(|corner| {
                        let at = mine.at(behind(corner.on));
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

/// How thick a ball is `out` from its middle, both as parts of the most. Its edge
/// is no steeper than `steep`, or the picture's last pixels would be smeared over
/// a wide band.
fn bulge(out: f32, steep: f32) -> f32 {
    let round = (1.0 - out * out).max(0.0).sqrt();
    round.min(steep * (1.0 - out).max(0.0))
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

    /// How far the outline is from the middle, the way `dx` and `dy` go.
    fn reach_to(&self, [dx, dy]: [f32; 2]) -> f32 {
        let turn = (dy.atan2(dx) / TAU).rem_euclid(1.0) * 48.0 - 0.5;
        let (first, part) = (turn.floor(), turn - turn.floor());
        let reach = |n: f32| self.reach[n.rem_euclid(48.0) as usize % 48];
        reach(first) * (1.0 - part) + reach(first + 1.0) * part
    }

    /// Where the line of sight goes into it and comes out, from the height of its
    /// middle. `round` is half its height over half the picture's, and `front` and
    /// `back` are for [`bulge`].
    fn pierced_to(&self, round: f32, [front, back]: [f32; 2], [x, y]: [f32; 2]) -> Through {
        let (dx, dy) = (x - self.middle[0], y - self.middle[1]);
        let reach = self.reach_to([dx, dy]);
        let out = dx.hypot(dy) / reach;
        let up = -dy / reach.max(0.1);
        // Half the ball's height is `h`, and half its depth comes from `h` and
        // the outline: the outline of a ball seen from above is that of both.
        let h = round * self.half;
        let deep = (1.0 - round * round / 4.0).max(0.0).sqrt();
        let middle = up.clamp(-1.0, 1.0) * round * h / 2.0;
        let thick = |steep: f32| deep * h * bulge(out, steep);
        (middle + thick(front), middle - thick(back))
    }

    /// The same for a whole ball.
    fn pierced(&self, round: f32, on: [f32; 2]) -> Through {
        self.pierced_to(round, [f32::MAX; 2], on)
    }

    /// The same for a rock with its outline's lowest edge on the ground.
    fn through(&self, round: f32, on: [f32; 2]) -> Through {
        let (front, back) = self.pierced_to(round, [FRONT_STEEP, STEEP], on);
        let away = [0, 1].map(|n| on[n] - self.middle[n]);
        let far = away[0].hypot(away[1]);
        let out = (far / self.reach_to(away)).min(1.0);
        let thick = (1.0 - round * round / 4.0).max(0.0).sqrt() * round * self.half;
        let north = (away[0] * FAR_SIDE[0] + away[1] * FAR_SIDE[1]) / far.max(0.1);
        let own = bulge(out, FRONT_STEEP);
        let kept = bulge(out.min(LEVEL), FRONT_STEEP);
        let rise = (RISE - round * round / 2.0).max(0.0) * (out - LEVEL).max(0.0) * self.half;
        let lean = (FLAT * thick * (kept - own) + rise) * (1.3 * north).clamp(0.0, 1.0);
        let front = front - (1.0 - FLAT) * thick * own;
        let middle = round * round * self.half / 2.0;
        (
            (middle + front + lean).max(0.0),
            (middle + back + lean).max(0.0),
        )
    }

    /// The `round` that makes it `height` tall.
    fn round_for(&self, height: f32) -> f32 {
        // Up the middle, where it is tallest or nearly so.
        let tall = |round: f32| {
            (0..=20)
                .map(|n| self.middle[1] - self.half * n as f32 / 20.0)
                .map(|y| self.through(round, [self.middle[0], y]).0)
                .fold(0.0, f32::max)
        };
        (30..=160)
            .map(|n| n as f32 / 100.0)
            .find(|&round| tall(round) >= height)
            .unwrap_or(1.6)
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

/// The number of pixels from the first to the last of each row that has any.
fn widths(mask: &Mask) -> Vec<usize> {
    (0..mask.height)
        .map(|y| mask.runs(y))
        .filter_map(|runs| Some(runs.last()?.1 - runs[0].0))
        .collect()
}

/// Whether it goes up from something wide and flat around the anchor, as a spire
/// of crystal does.
fn has_skirt(mask: &Mask, anchor: [f32; 2]) -> bool {
    let wide = widths(mask);
    let most = |rows: &[usize]| rows.iter().copied().max().unwrap_or(0);
    let last = (0..mask.height).rfind(|&y| !mask.runs(y).is_empty());
    let south = last.map_or(0.0, |last| last as f32 + 1.0 - anchor[1]);
    most(&wide) > 2 * most(&wide[..=wide.len() / 4]) && south * 5.0 > wide.len() as f32
}

/// Whether it is a broad cone that stands straight up from the anchor.
fn is_cone(mask: &Mask, anchor: [f32; 2]) -> bool {
    let all = widths(mask).into_iter().max().unwrap_or(0);
    let Some(first) = mask.drawn.iter().position(|&on| on) else {
        return false;
    };
    let aside = ((first % mask.width) as f32 - anchor[0]).abs();
    aside * 8.0 < all as f32
        && all * 2 > widths(mask).len()
        && (has_skirt(mask, anchor) || tapers(mask))
}

/// Whether it is taller than it is wide and comes to a point, as a stalagmite does.
fn tapers(mask: &Mask) -> bool {
    // Without the gaps between the parts of a group.
    let wide: Vec<usize> = (0..mask.height)
        .map(|y| mask.runs(y).iter().map(|(from, to)| to - from).sum())
        .filter(|&wide| wide > 0)
        .collect();
    let most = wide.iter().copied().max().unwrap_or(0);
    wide.len() > most && wide[wide.len() / 10] * 2 < most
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

/// How tall the picture is, going by where its top third would have to be for its
/// outline to fall on the painted shadow, or `None` where it never does. TA's
/// shadow leaves out what the picture covers, so its own top can be the shadow of
/// something low.
fn by_outline(picture: &Picture, shadow: &Frame, most: f32) -> Option<f32> {
    let mask = picture.mask;
    let rows = || (0..mask.height).filter(|&y| !mask.runs(y).is_empty());
    let (first, last) = (rows().next()?, rows().next_back()?);
    let end = first + (last + 1 - first) / 3;
    let (mut best, mut found) = (0.0, None);
    for tall in (10..=most as i32).step_by(5) {
        let tall = tall as f32;
        let [east, down] = [SHADOW_EAST, SHADOW_BELOW].map(|part| (part * tall).round() as i32);
        let (mut cast, mut painted) = (0.0f32, 0.0f32);
        for at in (first * mask.width..end * mask.width).filter(|&at| mask.drawn[at]) {
            let x = (at % mask.width) as i32 + east;
            let y = (at / mask.width) as i32 + down;
            if mask.get(x, y) {
                continue;
            }
            cast += 1.0;
            let x = x - picture.anchor[0] as i32 + shadow.anchor.0;
            let y = y - picture.anchor[1] as i32 + shadow.anchor.1;
            let on = x >= 0 && y >= 0 && x < shadow.width as i32 && y < shadow.height as i32;
            if on && shadow.pixels[y as usize * shadow.width + x as usize].is_some() {
                painted += 1.0;
            }
        }
        // As much of the shadow as can be, with little of it where TA has none.
        let fits = painted / cast.max(1.0) * painted.sqrt();
        if painted * 2.0 >= cast && fits > best {
            (best, found) = (fits, Some(tall));
        }
    }
    found
}

/// The shape of `form` with `frame` laid on it, for something `height` tall in
/// TA whose painted shadow is `shadow`. Nothing for a frame with no pixels.
pub fn mesh(form: Form, frame: &Frame, shadow: Option<&Frame>, height: f32) -> Mesh {
    laid(form, frame, shadow, height, false)
}

/// The same with each card as plain rectangles, for a shader that leaves out what is
/// clear. Every pixel is where [`mesh`] has it.
pub fn plain(form: Form, frame: &Frame, shadow: Option<&Frame>, height: f32) -> Mesh {
    laid(form, frame, shadow, height, true)
}

fn laid(form: Form, frame: &Frame, shadow: Option<&Frame>, height: f32, plain: bool) -> Mesh {
    let mask = Mask::of(frame);
    let mut mesh = Mesh::default();
    if !mask.drawn.contains(&true) {
        return mesh;
    }
    let anchor = [frame.anchor.0 as f32, frame.anchor.1 as f32];
    let picture = Picture {
        mask: &mask,
        anchor,
        plain,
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
            let leans = TREE_LEANS.map(|n| f32::from(n) / 20.0);
            let usual = (TREE, TREE_ALIKE);
            let lean = fitted(&picture, shadow, leans, usual, &|lean| {
                crossed::flat(&picture, lean)
            });
            crossed::tree(&picture, &mut mesh, lean);
        }
        Form::Balloon => balloon(&picture, &mut mesh),
        Form::Strands => {
            let (parts, count) = mask.parts(1);
            for number in 0..count {
                let strand = of(&parts, number);
                let [left, top, right, foot] = strand.edges();
                // One that is too tall leans, and shows TA's camera the same.
                let most = (KELP - crossed::above(right - left)).max(1.0);
                let lean = (most / (2.0 * (foot - top))).min(1.0);
                let stand = leaning(&picture, foot, lean);
                cards(&picture, &mut mesh, &strand, centre(&strand), &stand);
            }
        }
        Form::Hug => {
            let [left, top, right, bottom] = mask.edges();
            let middle = [(left + right) / 2.0, (top + bottom) / 2.0];
            let reach = ((right - left).hypot(bottom - top) / 2.0).max(1.0);
            picture.cut(&mut mesh, &mask, CLOSE, false, &|on| {
                let out = (on[0] - middle[0]).hypot(on[1] - middle[1]) / reach;
                let height = HUG + HUG_RISE * (out.min(1.0) * FRAC_PI_2).cos();
                picture.place(on, height)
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
                picture.wrap(&mut mesh, part, Back::Round, CELLS, &|on| {
                    ball.through(round, on)
                });
            }
        }
        Form::Tower | Form::Stalagmite | Form::Block => {
            let height = match shadow {
                Some(shadow) if form == Form::Block => {
                    let below = anchor[1] - shadow.anchor.1 as f32;
                    let most = (2.0 * anchor[1]).max(LOWEST_BUILDING);
                    let tall = (below / SHADOW_BELOW).clamp(LOWEST_BUILDING, most);
                    if tall * 2.0 < height {
                        by_outline(&picture, shadow, most).map_or(tall, |own| own.max(tall))
                    } else {
                        tall
                    }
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
                let is_round = match form {
                    Form::Stalagmite => tapers(&whole),
                    Form::Tower => is_cone(&whole, anchor),
                    _ => false,
                };
                if Some(number) == main && is_round {
                    // A point has no depth, so all that shows of it is height.
                    let height = if form == Form::Tower && has_skirt(&whole, anchor) {
                        height
                    } else {
                        height.max(2.0 * (anchor[1] - whole.edges()[1]))
                    };
                    let levels = levels(&whole, anchor, height, false);
                    picture.wrap(&mut mesh, &mine, Back::Inside, CELLS, &|on| {
                        through_levels(&levels, anchor, 2, on)
                    });
                    picture.north_half(&mut mesh, &mine, &levels);
                    continue;
                }
                // TA's files give rocks as little as half the height that they show,
                // and none is further from front to back than it is wide.
                let [left, top, right, bottom] = whole.edges();
                let round = 2.0 * (bottom - top - (right - left));
                let height = match form {
                    Form::Tower | Form::Stalagmite => height.max(round),
                    _ => height,
                };
                let solid = match form {
                    Form::Block => Upright::building(&whole, height),
                    _ => Upright::of(&whole, height),
                };
                picture.wrap(&mut mesh, &mine, Back::Standing, CELLS, &|on| {
                    solid.through(on)
                });
            }
        }
        Form::Vehicle | Form::Barrier => {
            let [left, top, right, bottom] = mask.edges();
            let (wide, shown) = (right - left, bottom - top);
            let most = match form {
                Form::Barrier => BARRIER * wide.min(shown),
                _ => VEHICLE * wide.min(shown / VEHICLE_SHOWN),
            };
            // TA's files never give one less than it has.
            let most = height.min(most).max(1.0);
            let heights = (4..=16).map(|n| most * n as f32 / 16.0);
            let closed = mask.closed(if form == Form::Barrier { 2 } else { 4 });
            let depths = closed.depths();
            let make = |tall: f32| {
                let mut mesh = Mesh::default();
                if form == Form::Barrier {
                    let through = walls(&closed, &depths, tall);
                    picture.wrap(&mut mesh, &mask, Back::Standing, CELLS, &through);
                } else {
                    let solid = Upright::of(&closed, tall);
                    let through = |on: [f32; 2]| solid.through(on);
                    picture.wrap(&mut mesh, &mask, Back::Standing, CELLS, &through);
                }
                mesh
            };
            let usual = (most, SOLID_ALIKE);
            mesh = make(fitted(&picture, shadow, heights, usual, &make));
        }
        Form::Walls => {
            let closed = mask.closed(2);
            let through = walls(&closed, &closed.depths(), height);
            picture.wrap(&mut mesh, &mask, Back::Standing, CELLS, &through);
        }
        Form::Rubble => {
            let rubble = Rubble::of(&mask);
            let through = |on: [f32; 2]| rubble.through(on);
            picture.wrap(&mut mesh, &mask, Back::Wound, FINE_CELLS, &through);
        }
        Form::Statue => mesh = statue(&picture, shadow).0,
        Form::Tubes => {
            let depths = mask.depths();
            picture.wrap(&mut mesh, &mask, Back::Same, CELLS, &|[x, y]| {
                let at = (y as usize).min(mask.height - 1) * mask.width
                    + (x as usize).min(mask.width - 1);
                // Round, and on the ground.
                let thick = 4.5 * round(depths[at] / 5.0);
                (5.0 + thick, 5.0 - thick)
            });
        }
        Form::Coral => {
            // As tall as half to 1.4 times what the picture shows of it.
            let [_, top, _, bottom] = mask.edges();
            let closed = mask.closed(1);
            let choices: Vec<Upright> = (0..=16)
                .map(|n| Upright::of(&closed, (bottom - top) * (0.5 + 0.9 * n as f32 / 16.0)))
                .collect();
            let through = |share: f32, on: [f32; 2]| choices[(share * 16.0) as usize].through(on);
            let share = by_shadow(&picture, shadow, (0.0, 1.0), 0.5, &through);
            picture.wrap(&mut mesh, &mask, Back::Standing, CELLS, &|on| {
                through(share, on)
            });
        }
        Form::Rails => rails(&picture, &mut mesh),
        Form::Dish(dish) => dish.mesh(&picture, &mut mesh),
        Form::Rocks => kingdoms::rocks(&picture, &mut mesh, height),
        Form::Slim => kingdoms::slim(&picture, &mut mesh, height),
        Form::Rooted => kingdoms::rooted(&picture, &mut mesh),
        Form::Leafy => kingdoms::leafy(&picture, &mut mesh),
        Form::Crown => kingdoms::crown(&picture, &mut mesh, frame, shadow),
        Form::Cone => kingdoms::cone(&picture, &mut mesh, height),
        Form::Stones => kingdoms::stones(&picture, &mut mesh, height),
    }
    mesh.trimmed()
}

/// The picture for the back of `frame`, if it is made with one. It goes below `frame`.
pub fn back(form: Form, frame: &Frame, shadow: Option<&Frame>) -> Option<Stone> {
    let mask = Mask::of(frame);
    if form != Form::Statue || !mask.drawn.contains(&true) {
        return None;
    }
    let picture = Picture {
        mask: &mask,
        anchor: [frame.anchor.0 as f32, frame.anchor.1 as f32],
        plain: false,
    };
    statue(&picture, shadow).1
}

/// A statue, and the picture for its back.
fn statue(picture: &Picture, shadow: Option<&Frame>) -> (Mesh, Option<Stone>) {
    let mask = picture.mask;
    if let Some(pedestal) = Pedestal::of(mask) {
        return (pedestal.mesh(picture), None);
    }
    let make = |upright: f32| {
        let mut mesh = Mesh::default();
        let figure = Figure::of(mask, picture.anchor[1], upright);
        let through = |on: [f32; 2]| figure.through(on);
        picture.wrap(&mut mesh, mask, Back::Standing, FINE_CELLS, &through);
        mesh
    };
    let choices = STATUE_LEANS.map(|n| f32::from(n) / 20.0);
    let usual = (STATUE, SOLID_ALIKE);
    let upright = fitted(picture, shadow, choices, usual, &make);
    let mut mesh = make(upright);
    let figure = Figure::of(mask, picture.anchor[1], upright);
    let stone = mesh.stone((mask.width, mask.height), &|[x, up]| {
        figure.deep(x + picture.anchor[0], up)
    });
    (mesh, Some(stone))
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
        let stand = leaning(picture, edges[3], 1.0);
        cards(picture, mesh, stalk, trunk, &stand);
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
            let shown = shown.ceil();
            let top = Mask {
                drawn: (0..stalk.drawn.len())
                    .map(|at| stalk.drawn[at] && at / mask.width < end + shown as usize)
                    .collect(),
                ..*stalk
            };
            // A post, with a side for each way that is turned from the south as those
            // of the stalk are. Its picture is upside down, and so its faces turned.
            let post = |on: [f32; 2], [east, south]: [f32; 2]| {
                let part = (on[1] - edges[1]) / shown;
                Corner {
                    at: [
                        trunk - picture.anchor[0] + east,
                        2.0 * (edges[3] - edges[1]) + part * rise,
                        edges[3] - picture.anchor[1] + south,
                    ],
                    on,
                }
            };
            // The front and the back go to the ball's middle.
            let front = |on: [f32; 2]| {
                let part = (on[1] - edges[1]) / shown;
                post(on, [wide * (on[0] - trunk) + part * (to - trunk), 0.0])
            };
            picture.cut(mesh, &top, CLOSE, true, &front);
            picture.cut(mesh, &top, CLOSE, false, &front);
            for east in [1.0, -1.0] {
                picture.cut(mesh, &top, CLOSE, true, &|on| {
                    let along = east * wide * (trunk - on[0]);
                    post(on, crossed::turned(east, along))
                });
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

    const FORMS: [Form; 23] = [
        Form::Rubble,
        Form::Statue,
        Form::Rocks,
        Form::Slim,
        Form::Rooted,
        Form::Leafy,
        Form::Crown,
        Form::Cone,
        Form::Stones,
        Form::Stalagmite,
        Form::Tree,
        Form::Balloon,
        Form::Strands,
        Form::Hug,
        Form::Boulders,
        Form::Coral,
        Form::Tower,
        Form::Block,
        Form::Vehicle,
        Form::Barrier,
        Form::Walls,
        Form::Tubes,
        Form::Rails,
    ];

    /// A shape with its cards cut to the outline, and with plain ones.
    type Of = fn(Form, &Frame, Option<&Frame>, f32) -> Mesh;
    const BOTH: [Of; 2] = [mesh, plain];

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
        let pictures = FORMS.map(|form| (form, odd(), [30.0, 70.0]));
        let spire = (Form::Tower, spire(), [40.0, 90.0]);
        let dishes = dish::DISHES.map(|dish| {
            let picture = frame(dish.size(), (50, 100), |x, y| {
                let [along, away] = dish.along([x, y]);
                let stand = (x - 50.0).abs() < 38.0 && y > 85.0 && y < 135.0;
                dish.out([x, y]) < 1.0 || (along > 0.0 && away < 1.5) || stand
            });
            (Form::Dish(dish), picture, [50.0, 100.0])
        });
        let pictures = pictures.into_iter().chain([spire]).chain(dishes);
        for ((form, frame, anchor), of) in pictures.flat_map(|one| BOTH.map(|of| (one.clone(), of)))
        {
            let mesh = of(form, &frame, None, 60.0);
            assert!(!mesh.indices.is_empty(), "{form:?}");
            let above = facing(&mesh, [0.0, TAS_CAMERA]);
            assert!(above.iter().flatten().all(|c| c.at[1] >= 0.0), "{form:?}");
            let seen = |corner: &Corner| {
                let [x, y, z] = corner.at;
                [x + anchor[0], anchor[1] + z - y / 2.0]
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
        for (form, of) in FORMS.into_iter().flat_map(|form| BOTH.map(|of| (form, of))) {
            let frame = odd();
            let mesh = of(form, &frame, None, 60.0);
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

    /// A tall cone on a wide flat foot, with its anchor under the top.
    fn spire() -> Frame {
        frame((80, 120), (40, 90), |x, y| {
            let foot = ((x - 40.0) / 38.0).hypot((y - 90.0) / 28.0) < 1.0;
            foot || (y < 90.0 && (x - 40.0).abs() < 1.0 + y / 9.0)
        })
    }

    #[test]
    fn a_back_shows_what_the_front_has_at_the_same_height() {
        // A box 30 wide and 80 tall, whose roof shows as 20 rows.
        let house = frame((30, 60), (15, 50), |_, _| true);
        let made = mesh(Form::Block, &house, None, 80.0);
        let north = made
            .corners
            .iter()
            .map(|c| c.at[2])
            .fold(f32::MAX, f32::min);
        let wall = made
            .corners
            .iter()
            .filter(|c| c.at[2] < north + 1.0 && (10.0..70.0).contains(&c.at[1]))
            // Its corners are cut off.
            .filter(|c| (11.0..19.0).contains(&c.on[0]));
        assert!(wall.clone().next().is_some());
        for corner in wall {
            let front = 60.0 - corner.at[1] / 2.0;
            assert!((corner.on[1] - front).abs() < 3.0, "{corner:?} {front}");
        }
    }

    #[test]
    fn a_rock_shows_little_of_its_dark_edge_from_the_north() {
        let away = |[x, y]: [f32; 2]| (x - 40.0).hypot(y - 40.0) / 40.0;
        let rock = frame((80, 80), (40, 40), |x, y| away([x, y]) < 1.0);
        for height in [30.0, 60.0, 90.0] {
            let made = mesh(Form::Boulders, &rock, None, height);
            // What a camera in the north, 40 degrees up, sees of it.
            let (sin, cos) = 40f32.to_radians().sin_cos();
            let mut seen = vec![(f32::MIN, 0.0); 200 * 200];
            for face in made.indices.as_chunks::<3>().0 {
                let face = face.map(|n| made.corners[n as usize]);
                let [a, b, c] = face.map(|corner| {
                    let [x, y, z] = corner.at;
                    [100.0 - x, 120.0 - z * sin - y * cos, y * sin - z * cos]
                });
                let side = |p: [f32; 3], q: [f32; 3], [x, y]: [f32; 2]| {
                    (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0])
                };
                let area = side(a, b, [c[0], c[1]]);
                if area >= -1e-3 {
                    continue;
                }
                let ends = |n: usize| {
                    let low = a[n].min(b[n]).min(c[n]) as usize;
                    low..a[n].max(b[n]).max(c[n]) as usize + 1
                };
                for (x, y) in ends(1).flat_map(|y| ends(0).map(move |x| (x, y))) {
                    let seen = &mut seen[y * 200 + x];
                    let here = [x, y].map(|at| at as f32 + 0.5);
                    let parts = [side(b, c, here), side(c, a, here), side(a, b, here)];
                    let parts = parts.map(|part| part / area);
                    let mix = |of: [f32; 3]| (0..3).map(|n| of[n] * parts[n]).sum::<f32>();
                    let near = mix([a[2], b[2], c[2]]);
                    if parts.iter().all(|&part| part >= 0.0) && near > seen.0 {
                        let on = [0, 1].map(|n| mix(face.map(|corner| corner.on[n])));
                        *seen = (near, away(on));
                    }
                }
            }
            let seen = || seen.iter().filter(|(near, _)| *near > f32::MIN);
            let (all, edge) = (seen().count(), seen().filter(|(_, out)| *out > 0.8).count());
            assert!(edge * 10 < all, "{height}: {edge} of {all}");
        }
    }

    #[test]
    fn a_spire_has_no_gap_in_its_back_and_looks_right_to_tas_camera() {
        let made = mesh(Form::Tower, &spire(), None, 150.0);
        // What a camera in the north, 40 degrees up, sees of it.
        let (sin, cos) = 40f32.to_radians().sin_cos();
        let mut covered = vec![false; 200 * 300];
        for face in made.indices.as_chunks::<3>().0 {
            let face = face.map(|n| {
                let [x, y, z] = made.corners[n as usize].at;
                [100.0 - x, 200.0 - z * sin - y * cos]
            });
            cover(&mut covered, 200, face);
        }
        let (mut gaps, mut seen) = (0, 0);
        for row in covered.chunks(200).filter(|row| row.contains(&true)) {
            let first = row.iter().position(|&on| on).unwrap_or(0);
            let last = row.iter().rposition(|&on| on).unwrap_or(0);
            seen += last + 1 - first;
            gaps += row[first..=last].iter().filter(|&&on| !on).count();
        }
        assert!(gaps * 100 < seen, "{gaps} of {seen}");
    }

    #[test]
    fn a_ruin_whose_shadow_starts_with_something_low_is_as_tall_as_its_outline_says() {
        let ruin = |x: f32, y: f32| x < 40.0 && y > 0.0 && y < 80.0;
        // TA's shadow of one 100 tall, without what the picture covers. A speck
        // beside it is as high on the picture as the ruin's own top.
        let speck = |x: f32, y: f32| x > 46.0 && x < 49.0 && y < 3.0;
        let picture = frame((60, 90), (20, 65), ruin);
        let shadow = frame((100, 110), (20, 65), |x, y| {
            (ruin(x - 40.0, y - 22.0) && !ruin(x, y)) || speck(x, y)
        });
        let made = tall(&mesh(Form::Block, &picture, Some(&shadow), 300.0));
        assert!((made - 100.0).abs() < 10.0, "{made}");
    }

    #[test]
    fn the_blocks_of_a_ruin_lie_on_the_ground() {
        // One right behind the other.
        let ruin = frame((40, 60), (20, 30), |x, y| {
            (x - 20.0).abs() < 8.0 && ((y - 12.0).abs() < 8.0 || (y - 45.0).abs() < 8.0)
        });
        let made = mesh(Form::Rubble, &ruin, None, 15.0);
        let blocks = [true, false].map(|north| {
            let own = made.corners.iter().filter(|c| (c.on[1] < 28.0) == north);
            own.map(|c| c.at[1])
                .fold((f32::MAX, 0.0f32), |(low, high), at| {
                    (low.min(at), high.max(at))
                })
        });
        for (low, high) in blocks {
            assert!(low < 0.5 && (6.0..12.0).contains(&high), "{low} {high}");
        }
        assert!((blocks[0].1 - blocks[1].1).abs() < 1.0, "{blocks:?}");
    }

    #[test]
    fn a_statue_is_as_deep_as_it_is_wide_and_its_legs_are_thinner() {
        // A body 60 wide on two legs 14 wide.
        let statue = frame((80, 100), (40, 96), |x, y| {
            let body = (x - 40.0).abs() < 30.0 && y < 50.0;
            let leg = ((x - 40.0).abs() - 18.0).abs() < 7.0 && y < 96.0;
            body || leg
        });
        let made = mesh(Form::Statue, &statue, None, 240.0);
        let deep = |low: f32, high: f32| {
            let at = made
                .corners
                .iter()
                .filter(|c| (low..high).contains(&c.at[1]));
            let at = at.map(|c| c.at[2]);
            at.clone().fold(f32::MIN, f32::max) - at.fold(f32::MAX, f32::min)
        };
        // The body's back slopes down to the legs, and ends a little over 20 up.
        let (body, legs) = (deep(80.0, 120.0), deep(2.0, 20.0));
        assert!(
            body > 30.0 && legs > 7.0 && legs * 1.5 < body,
            "{body} {legs}"
        );
        // Its picture is 96 rows, and the top 15 of those are mostly depth.
        let straight = 2.0 * 96.0 * STATUE;
        let tall = tall(&made);
        assert!(tall < straight && tall > straight - 30.0, "{tall}");
    }

    /// A body 60 wide on two legs, whose left half TA painted dark.
    fn half_dark() -> Frame {
        let mut statue = frame((80, 100), (40, 96), |x, y| {
            let leg = ((x - 40.0).abs() - 18.0).abs() < 7.0 && y < 96.0;
            ((x - 40.0).abs() < 30.0 && y < 50.0) || leg
        });
        for (at, pixel) in statue.pixels.iter_mut().enumerate() {
            *pixel = pixel.map(|_| if at % 80 < 40 { 0 } else { 1 });
        }
        statue
    }

    #[test]
    fn the_back_of_a_statue_is_plain_stone_without_the_shadows_of_its_front() {
        let statue = half_dark();
        let mut palette = coilbox_ta::Palette([[8; 3]; 256]);
        palette.0[1] = [150, 120, 100];
        let painted = |statue: &Frame| {
            let stone = back(Form::Statue, statue, None).unwrap();
            stone.under(&Painted::of(statue, &palette))
        };
        let whole = painted(&statue);
        // The same without the dark half. How bright the back is, side by side in parts.
        let mut lit = statue.clone();
        lit.pixels.iter_mut().flatten().for_each(|pixel| *pixel = 1);
        let lit = painted(&lit);
        let bright = |of: &Painted, part: usize| {
            let own = (of.width * 100..of.pixels.len()).filter(|at| at % of.width / 10 == part);
            let own = own.filter_map(|at| of.pixels[at]);
            let sum: f32 = own.clone().map(|[r, ..]| f32::from(r)).sum();
            sum / own.count().max(1) as f32
        };
        for part in 0..8 {
            let (own, usual) = (bright(&whole, part), bright(&lit, part));
            assert!(
                usual > 25.0 && (own / usual - 1.0).abs() < 0.2,
                "{part}: {own} {usual}"
            );
        }
        // Each face that a camera in the north sees shows that and nothing of the front.
        let made = mesh(Form::Statue, &statue, None, 240.0);
        let seen = facing(&made, [180.0, 0.0]);
        let backs = seen.iter().filter(|face| {
            let [a, b, c] = face.map(|c| [c.at[0], c.at[2] - c.at[1] / 2.0]);
            (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) >= 0.0
        });
        assert!(backs.clone().count() > 100);
        for corner in backs.flatten() {
            let at = corner.on[1] as usize * whole.width + corner.on[0] as usize;
            assert!(
                corner.on[1] > 100.0 && whole.pixels[at].is_some(),
                "{corner:?}"
            );
        }
    }

    #[test]
    fn no_corner_has_faces_on_both_sides_of_it() {
        // Beyond All Reason's models point each corner by the sum of its faces.
        let monument = frame((80, 125), (40, 118), |x, y| {
            let base = 37.0 - 0.6 * (y - 90.0).abs();
            ((y - 90.0).abs() < 28.0 && (x - 40.0).abs() < base)
                || ((x - 40.0).abs() < 17.0 && y > 2.0 && y < 90.0)
        });
        for made in [
            mesh(Form::Statue, &monument, None, 240.0),
            mesh(Form::Tower, &spire(), None, 150.0),
        ] {
            let mut faces = std::collections::HashSet::new();
            for &[a, b, c] in made.indices.as_chunks::<3>().0 {
                let turns = [[a, b, c], [b, c, a], [c, a, b]];
                let first = turns.into_iter().min().unwrap_or_default();
                faces.insert(first);
            }
            let both = faces
                .iter()
                .filter(|&&[a, b, c]| faces.contains(&[a, c, b]));
            assert_eq!(both.count(), 0);
        }
    }

    #[test]
    fn the_head_of_a_statue_that_kneels_is_round() {
        // A head 24 wide on a body 120 wide.
        let kneeling = frame((120, 70), (60, 65), |x, y| {
            (x - 60.0).hypot(y - 12.0) < 12.0 || (y > 22.0 && y < 65.0)
        });
        let made = mesh(Form::Statue, &kneeling, None, 240.0);
        // Its rows are mostly depth. With no more of that than for a figure that stands, it
        // would go up by 17.
        let head = facing(&made, [0.0, TAS_CAMERA]).into_iter().flatten();
        let head = head.filter(|c| c.on[1] < 22.0 && (c.on[0] - 60.0).abs() < 6.0);
        let (low, high) = head.fold((f32::MAX, 0.0f32), |(low, high), c| {
            (low.min(c.at[1]), high.max(c.at[1]))
        });
        assert!(high - low < 14.0, "{low} {high}");
    }

    #[test]
    fn a_monument_on_a_wide_base_has_the_same_base_from_the_north() {
        // Six sided and 74 wide, with a column 34 wide on it.
        let base = |x: f32, y: f32| {
            (y - 90.0).abs() < 28.0 && (x - 40.0).abs() < 37.0 - 0.6 * (y - 90.0).abs()
        };
        let monument = frame((80, 125), (40, 118), |x, y| {
            base(x, y) || ((x - 40.0).abs() < 17.0 && y > 2.0 && y < 90.0)
        });
        let made = mesh(Form::Statue, &monument, None, 240.0);
        let low = || made.corners.iter().filter(|c| c.at[1] < 4.0);
        let reach = |n: usize| {
            let at = low().map(|c| c.at[n]);
            (
                at.clone().fold(f32::MAX, f32::min),
                at.fold(f32::MIN, f32::max),
            )
        };
        let ((west, east), (north, south)) = (reach(0), reach(2));
        // The middle of the base is 28 north of the anchor.
        assert!((west + east).abs() < 4.0 && east > 34.0, "{west} {east}");
        assert!((north + south + 56.0).abs() < 5.0, "{north} {south}");
        assert!((150.0..190.0).contains(&tall(&made)), "{}", tall(&made));
        // The column is at least half as deep as it is wide.
        let column = made
            .corners
            .iter()
            .filter(|c| (60.0..120.0).contains(&c.at[1]));
        let at = column.map(|c| c.at[2]);
        let deep = at.clone().fold(f32::MIN, f32::max) - at.fold(f32::MAX, f32::min);
        assert!((17.0..40.0).contains(&deep), "{deep}");
    }

    #[test]
    fn a_coral_with_no_height_stands_up() {
        let coral = frame((40, 50), (20, 40), |x, y| {
            (x - 20.0).abs() < 4.0 || (y - 20.0).abs() < 4.0
        });
        let made = tall(&mesh(Form::Coral, &coral, None, 0.0));
        assert!(made > 30.0, "{made}");
    }

    /// How far a mesh goes from west to east, up, and from north to south.
    fn size(mesh: &Mesh) -> [f32; 3] {
        [0, 1, 2].map(|n| {
            let at = mesh.corners.iter().map(|c| c.at[n]);
            at.clone().fold(f32::MIN, f32::max) - at.fold(f32::MAX, f32::min)
        })
    }

    #[test]
    fn a_barrier_that_runs_north_to_south_lies_along_the_ground() {
        let barrier = frame((18, 84), (9, 42), |_, _| true);
        let [_, tall, long] = size(&mesh(Form::Barrier, &barrier, None, 80.0));
        assert!(tall < 20.0 && long > 60.0, "{tall} {long}");
    }

    #[test]
    fn a_car_or_a_truck_does_not_stand_on_end() {
        let car = frame((18, 12), (9, 6), |_, _| true);
        let [_, tall, deep] = size(&mesh(Form::Vehicle, &car, None, 14.0));
        assert!(tall <= deep, "{tall} {deep}");

        let truck = frame((35, 66), (17, 40), |_, _| true);
        // Of a box 42 tall, which is as tall as TA's file says.
        let shadow = frame((60, 66), (17, 40), |x, y| {
            let up = (x - 35.0).max(0.0) / SUN[0];
            up < 42.0 && y < 66.0 - SUN[1] * up
        });
        for shadow in [None, Some(&shadow)] {
            let [wide, tall, long] = size(&mesh(Form::Vehicle, &truck, shadow, 42.0));
            assert!(tall <= wide && tall < long, "{wide} {tall} {long}");
        }
    }

    #[test]
    fn a_vehicle_is_as_tall_as_its_shadow_says_where_that_is_lower() {
        let truck = frame((40, 60), (20, 40), |_, _| true);
        let shadow = |tall: f32| {
            frame((60, 60), (20, 40), move |x, y| {
                let up = (x - 40.0).max(0.0) / SUN[0];
                let north = SUN[1] * up;
                // Half of its height is what the picture shows of its front.
                x > 40.0 && up < tall && y > tall / 2.0 - north && y < 60.0 - north
            })
        };
        let made =
            |tall| super::tests::tall(&mesh(Form::Vehicle, &truck, Some(&shadow(tall)), 60.0));
        let (low, high) = (made(12.0), made(30.0));
        // The shape's corners are cut off, so its shadow is a little short, and most
        // for a low one.
        assert!((12.0..24.0).contains(&low), "{low}");
        assert!(
            (high - 30.0).abs() < 4.0 && low + 8.0 < high,
            "{low} {high}"
        );
    }

    /// A round crown with a dip above its trunk, which is not in the middle.
    fn crown() -> Frame {
        frame((100, 90), (45, 88), |x, y| {
            let left = (x - 28.0).hypot(y - 34.0) < 27.0;
            let right = (x - 68.0).hypot(y - 36.0) < 30.0;
            left || right || ((x - 45.0).abs() < 3.0 && y > 50.0 && y < 88.0)
        })
    }

    /// The drawn pixels of the faces turned to a camera, as where each shows
    /// across and down to a camera `turn` degrees round from the south and `down`
    /// degrees above the ground.
    fn shown(mesh: &Mesh, frame: &Frame, [turn, down]: [f32; 2]) -> Vec<[f32; 2]> {
        let mask = Mask::of(frame);
        let ((ts, tc), (ds, dc)) = (turn.to_radians().sin_cos(), down.to_radians().sin_cos());
        const PARTS: usize = 240;
        facing(mesh, [turn, down])
            .into_iter()
            .flat_map(|face| {
                let parts = (0..=PARTS).flat_map(|i| (0..=PARTS - i).map(move |j| (i, j)));
                parts.map(move |(i, j)| {
                    let (i, j) = (i as f32 / PARTS as f32, j as f32 / PARTS as f32);
                    let mix = |of: [f32; 3]| of[0] + (of[1] - of[0]) * i + (of[2] - of[0]) * j;
                    let at = [0, 1, 2].map(|n| mix(face.map(|corner| corner.at[n])));
                    (at, [0, 1].map(|n| mix(face.map(|corner| corner.on[n]))))
                })
            })
            .filter(|(_, on)| mask.get(on[0].floor() as i32, on[1].floor() as i32))
            .map(|([x, y, z], _)| {
                let (x, z) = (x * tc - z * ts, x * ts + z * tc);
                [x, z * ds - y * dc]
            })
            .collect()
    }

    /// How far above the ground TA's camera looks from, in degrees.
    const TAS_CAMERA: f32 = 63.43;

    /// The faces that are turned to a camera, as [`shown`] has it.
    fn facing(mesh: &Mesh, [turn, down]: [f32; 2]) -> Vec<[Corner; 3]> {
        let ((ts, tc), (ds, dc)) = (turn.to_radians().sin_cos(), down.to_radians().sin_cos());
        let to = [ts * dc, ds, tc * dc];
        let faces = mesh.indices.as_chunks::<3>().0.iter();
        faces
            .map(|face| face.map(|n| mesh.corners[n as usize]))
            .filter(|[a, b, c]| {
                let side = |p: &Corner| [0, 1, 2].map(|n| p.at[n] - a.at[n]);
                let (b, c) = (side(b), side(c));
                let out = [1, 2, 0].map(|n| b[n] * c[(n + 1) % 3] - b[(n + 1) % 3] * c[n]);
                // The parts of `out` are for the axes 0, 1 and 2 in turn.
                (0..3).map(|n| out[n] * to[n]).sum::<f32>() > 1e-3
            })
            .collect()
    }

    /// The height of what TA's camera sees. The strips of a card make it up to 5 more.
    pub(super) fn front(mesh: &Mesh) -> f32 {
        let faces = facing(mesh, [0.0, TAS_CAMERA]);
        faces.iter().flatten().map(|c| c.at[1]).fold(0.0, f32::max)
    }

    #[test]
    fn a_camera_in_the_south_sees_only_the_first_card_of_a_tree() {
        let tree = crown();
        let made = mesh(Form::Tree, &tree, None, 0.0);
        for turn in [-37.0, -15.0, 0.0, 15.0, 37.0] {
            for down in [15.0, 35.0, 55.0, TAS_CAMERA, 80.0] {
                let seen = facing(&made, [turn, down]);
                assert!(!seen.is_empty());
                let first = seen.iter().all(is_first);
                assert!(first, "{turn} {down}");
            }
        }
    }

    /// Whether a face of [`crown`] is on the card for the south, which has each pixel
    /// where TA's camera has it.
    fn is_first(face: &[Corner; 3]) -> bool {
        face.iter().all(|corner| {
            let [x, y, z] = corner.at;
            let on = [x + 45.0, z - y / 2.0 + 88.0];
            (on[0] - corner.on[0]).hypot(on[1] - corner.on[1]) < 0.01
        })
    }

    /// It would be a thin blade across the crown (#6586).
    #[test]
    fn a_camera_in_the_east_sees_no_card_of_a_tree_edge_on() {
        let made = mesh(Form::Tree, &crown(), None, 0.0);
        for down in [15.0, 30.0, 45.0] {
            for (turn, side) in [(90.0, 1.0), (100.0, 1.0), (-90.0, -1.0), (-100.0, -1.0)] {
                let seen = facing(&made, [turn, down]);
                assert!(!seen.is_empty());
                // The cards for the south and the north have each column where the
                // picture does. Their far half is behind the card for the east.
                let blade = |face: &&[Corner; 3]| {
                    let across = |c: &Corner| (c.at[0] + 45.0 - c.on[0]).abs() < 0.01;
                    face.iter().all(across) && face.iter().any(|c| side * c.at[0] > 36.0)
                };
                assert_eq!(seen.iter().find(blade), None, "{turn} {down}");
            }
        }
    }

    /// The part of the area of a mesh's faces where the picture is clear.
    fn clear(mesh: &Mesh, frame: &Frame) -> f32 {
        let mask = Mask::of(frame);
        let (mut clear, mut whole) = (0.0, 0.0);
        for face in mesh.indices.as_chunks::<3>().0 {
            let [a, b, c] = face.map(|n| mesh.corners[n as usize]);
            let side = |p: Corner| [0, 1, 2].map(|n| p.at[n] - a.at[n]);
            let (p, q) = (side(b), side(c));
            let out = [1, 2, 0].map(|n| p[n] * q[(n + 1) % 3] - p[(n + 1) % 3] * q[n]);
            let area = out.iter().map(|n| n * n).sum::<f32>().sqrt();
            const PARTS: usize = 30;
            let places = (0..PARTS).flat_map(|i| (0..PARTS - i).map(move |j| (i, j)));
            for (i, j) in places {
                let [i, j] = [i, j].map(|n| (n as f32 + 0.33) / PARTS as f32);
                let on =
                    [0, 1].map(|n| a.on[n] + (b.on[n] - a.on[n]) * i + (c.on[n] - a.on[n]) * j);
                whole += area;
                if !mask.get(on[0].floor() as i32, on[1].floor() as i32) {
                    clear += area;
                }
            }
        }
        clear / whole
    }

    /// Beyond All Reason draws what is clear as well, as a dark patch.
    #[test]
    fn plants_and_trees_are_cut_to_their_outline() {
        // Leaves of 3 by 2 pixels, none touching another.
        let leaves = frame((60, 40), (30, 20), |x, y| {
            let near = (x - 30.0).hypot(y - 20.0) < 19.0;
            near && (x + 2.0 * (y / 4.0).floor()) % 7.0 < 3.0 && y % 4.0 < 2.0
        });
        for form in [
            Form::Hug,
            Form::Tree,
            Form::Strands,
            Form::Slim,
            Form::Rooted,
        ] {
            for picture in [&leaves, &crown(), &odd()] {
                let clear = clear(&mesh(form, picture, None, 60.0), picture);
                assert!(clear < 0.12, "{form:?} {clear}");
            }
        }
    }

    /// Its south card was once of 12 strips, which looked like the teeth of a comb from
    /// the south east (#6586).
    #[test]
    fn a_plain_tree_is_one_rectangle_for_each_side_or_half() {
        let made = plain(Form::Tree, &crown(), None, 0.0);
        assert_eq!(made.indices.len(), 6 * 6);
        for form in FORMS {
            let [cut, plain] = BOTH.map(|of| of(form, &crown(), None, 60.0).indices.len());
            match form {
                // All that is flat of this one is its trunk, which is a rectangle.
                Form::Crown => assert_eq!(plain, cut),
                _ => assert_eq!(plain < cut, form.has_cards(), "{form:?}"),
            }
        }
    }

    #[test]
    fn a_plain_card_does_not_show_what_is_on_another() {
        // Two strands that slope past each other.
        let kelp = frame((40, 40), (20, 38), |x, y| {
            (y - x).abs() < 3.0 || y > x + 9.0
        });
        let mask = Mask::of(&kelp);
        let (parts, count) = mask.parts(1);
        assert_eq!(count, 2);
        let made = plain(Form::Strands, &kelp, None, 60.0);
        for face in made.indices.as_chunks::<3>().0 {
            let on = face.map(|n| made.corners[n as usize].on);
            let seen: std::collections::BTreeSet<_> = (0..40)
                .flat_map(|i| (0..40 - i).map(move |j| [i, j].map(|n| (n as f32 + 0.33) / 40.0)))
                .map(|[i, j]| {
                    [0, 1].map(|n| on[0][n] + (on[1][n] - on[0][n]) * i + (on[2][n] - on[0][n]) * j)
                })
                .filter_map(|on| parts[mask.at(on)])
                .collect();
            assert!(seen.len() < 2, "{on:?}");
        }
    }

    #[test]
    fn a_tree_is_not_a_board_from_the_side() {
        let tree = crown();
        let made = mesh(Form::Tree, &tree, None, 0.0);
        let wide = |turn: f32| {
            let shown = shown(&made, &tree, [turn, 30.0]);
            let across = shown.iter().map(|at| at[0]);
            across.clone().fold(f32::MIN, f32::max) - across.fold(f32::MAX, f32::min)
        };
        let (south, east) = (wide(0.0), wide(90.0));
        assert!(east >= 0.7 * south, "{south} {east}");
    }

    #[test]
    fn a_tree_leans_as_its_shadow_says() {
        let tree = frame((30, 60), (15, 58), |x, y| (x - 15.0).abs() < y / 5.0);
        // Of a flat tree that leans by `lean`, on the ground.
        let shadow = |lean: f32| {
            frame((120, 100), (15, 90), move |x, y| {
                (0..240).any(|n| {
                    let row = n as f32 / 4.0;
                    let up = 2.0 * lean * (60.0 - row);
                    let falls = 92.0 - (60.0 - row) + up / 2.0 - SUN[1] * up;
                    (falls - y).abs() < 0.5 && (x - SUN[0] * up - 15.0).abs() < row / 5.0
                })
            })
        };
        // Its first three rows are empty.
        let lean = |shadow: Option<&Frame>| front(&mesh(Form::Tree, &tree, shadow, 0.0)) / 114.0;
        let straight = lean(Some(&shadow(1.0)));
        // As straight as any can be.
        assert!((straight - 0.85).abs() < 0.04, "{straight}");
        let bent = lean(Some(&shadow(0.6)));
        assert!((bent - 0.6).abs() < 0.13, "{bent}");
        assert!((lean(None) - TREE).abs() < 0.04);
        // Nothing like the tree's own.
        let other = frame((8, 8), (60, 4), |_, _| true);
        assert!((lean(Some(&other)) - TREE).abs() < 0.04);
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
        // Each is on its own cards, and none hangs between the two.
        let between = |c: &Corner| (4.0..19.0).contains(&c.on[0]);
        assert!(!made.corners.iter().any(between));
        // Twice the pixels it shows, as it stands straight up.
        assert!((20.0..25.0).contains(&front(&made)));
        // A tall one leans, or it would stick out of the water.
        for wide in [3, 40] {
            let strand = frame((wide, 50), (1, 45), |x, y| (x - y).abs() < 9.0 || wide == 3);
            let tall = tall(&mesh(Form::Strands, &strand, None, 250.0));
            assert!(tall < f32::from(DEEPEST), "{wide} {tall}");
        }
    }
}
