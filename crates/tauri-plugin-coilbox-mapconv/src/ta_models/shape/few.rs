//! The round trees of TA: Kingdoms in few faces (#6639). A tree is placed by the
//! hundred, so it cannot have the thousands of faces that a lone rock can. TA's camera
//! sees the same picture whatever the faces are, as each pixel stays on its line of
//! sight. So the fine edge of the leaves is on flat cards, and what is under them can be
//! coarse.

use std::collections::HashMap;
use std::f32::consts::TAU;

use super::{Ball, Corner, Level, Mask, Mesh, Picture, Through};

/// How many sides a ball and a cone have.
const SIDES: usize = 14;

/// Where the rings of a ball are, from its edge to its middle. The edge is a little inside
/// the outline, as the leaves have notches there.
const RINGS: [f32; 3] = [0.9, 0.7, 0.4];

/// How wide a cone is, as a part of the outline, for the same reason. And how many pixels
/// inside the outline it stays on its far side.
const WIDE: f32 = 0.93;
const INSIDE: f32 = 3.0;

/// How far past the camera's line of sight the far side of a cone is drawn in, in elmos,
/// so that none of it is seen almost edge on.
const PULL: f32 = 2.0;

/// Where the levels of a cone are, from its foot up to its point.
const LEVELS: [f32; 5] = [0.0, 0.25, 0.5, 0.75, 0.92];

/// Adds faces, some to the side that TA's camera sees and some to the other. Those of one
/// side share their corners, so that the light on them has no edges.
pub(super) struct Sides<'a> {
    mesh: &'a mut Mesh,
    held: HashMap<([u32; 5], bool), u32>,
}

impl<'a> Sides<'a> {
    pub(super) fn of(mesh: &'a mut Mesh) -> Self {
        let held = HashMap::new();
        Self { mesh, held }
    }

    pub(super) fn add(&mut self, face: [Corner; 3], shows: bool) {
        for corner in face {
            let ([x, y, z], [u, v]) = (corner.at, corner.on);
            let key = ([x, y, z, u, v].map(f32::to_bits), shows);
            let next = self.mesh.corners.len() as u32;
            let number = *self.held.entry(key).or_insert(next);
            if number == next {
                self.mesh.corners.push(corner);
            }
            self.mesh.indices.push(number);
        }
    }
}

impl Picture<'_> {
    /// What a face that TA's camera does not see shows: what is as high on the south side
    /// of `middle`, so that a camera in the north sees the leaves that one in the south
    /// does, as large as they are there. It is drawn in to `to` until none of it is clear.
    fn turned_round(
        &self,
        mine: &Mask,
        face: [[f32; 3]; 3],
        middle: f32,
        to: [f32; 2],
    ) -> [[f32; 2]; 3] {
        let on = face.map(|[x, y, z]| {
            let south = middle + (z - middle).abs();
            [x + self.anchor[0], south - y / 2.0 + self.anchor[1]]
        });
        (0..=8)
            .map(|n| n as f32 / 10.0)
            .map(|part| on.map(|on| [0, 1].map(|n| on[n] + (to[n] - on[n]) * part)))
            .min_by_key(|&on| mine.clear_in(on))
            .unwrap_or(on)
    }

    /// A ball of the leaves `mine` on the outline of `shape`. `through` is where the line
    /// of sight goes into it and comes out.
    pub(super) fn ball(
        &self,
        mesh: &mut Mesh,
        mine: &Mask,
        shape: &Ball,
        through: &dyn Fn([f32; 2]) -> Through,
    ) {
        let on = |ring: usize, side: usize| {
            let (sin, cos) = (TAU * side as f32 / SIDES as f32).sin_cos();
            let out = RINGS[ring] * shape.reach_to([cos, sin]);
            [shape.middle[0] + out * cos, shape.middle[1] + out * sin]
        };
        let (front, back) = through(shape.middle);
        let middle = self.place(shape.middle, (front + back) / 2.0).at[2];
        // The front and the back meet at the edge.
        let ends = |(on, ring): ([f32; 2], usize)| {
            let (front, back) = through(on);
            match ring {
                0 => [(front + back) / 2.0; 2],
                _ => [front, back],
            }
            .map(|height| self.place(on, height))
        };
        let mut sides = Sides::of(mesh);
        let mut add = |face: [([f32; 2], usize); 3]| {
            let face = face.map(ends);
            sides.add(face.map(|[front, _]| front), true);
            let [a, b, c] = face.map(|[_, back]| back);
            let back = [a, c, b];
            let shown = self.turned_round(mine, back.map(|corner| corner.at), middle, shape.middle);
            let back = [0, 1, 2].map(|n| Corner {
                on: shown[n],
                ..back[n]
            });
            sides.add(back, false);
        };
        for side in 0..SIDES {
            for ring in 0..RINGS.len() - 1 {
                let [a, d] = [side, side + 1].map(|side| (on(ring, side), ring));
                let [b, c] = [side, side + 1].map(|side| (on(ring + 1, side), ring + 1));
                add([a, b, c]);
                add([a, c, d]);
            }
            let last = RINGS.len() - 1;
            let [a, b] = [side, side + 1].map(|side| (on(last, side), last));
            add([a, (shape.middle, last), b]);
        }
    }

    /// Something round that stands at the anchor, by its `levels`.
    pub(super) fn cone(&self, mesh: &mut Mesh, mine: &Mask, levels: &[Level]) {
        let last = levels.len() - 1;
        let rows = LEVELS.map(|part| &levels[(part * last as f32).round() as usize]);
        let inside = Mask {
            drawn: mine.depths().iter().map(|&deep| deep > INSIDE).collect(),
            ..*mine
        };
        let at = |level: &Level, side: usize| {
            let (sin, cos) = (TAU * side as f32 / SIDES as f32).sin_cos();
            let x = level.middle + WIDE * level.half * cos;
            // No further than the picture shows in that column.
            let column = (x.max(0.0) as usize).min(mine.width - 1);
            let foot = self.anchor[1] - level.height / 2.0;
            let top = inside
                .column(column)
                .map_or(foot, |(top, _)| top as f32 + 0.5);
            let deep = if sin > 0.0 {
                WIDE * level.south * sin
            } else {
                (level.north * sin).max(top - foot).min(0.0)
            };
            [x - self.anchor[0], level.height, deep]
        };
        let top = &levels[last];
        let point = [top.middle - self.anchor[0], top.height, 0.0];
        let mut sides = Sides::of(mesh);
        let mut add = |face: [[f32; 3]; 3]| {
            let on = face.map(|[x, y, z]| [x + self.anchor[0], z - y / 2.0 + self.anchor[1]]);
            let [a, b, c] = on;
            let shows = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) < 0.0;
            let on = if shows {
                on
            } else {
                let high = face.iter().map(|at| at[1]).fold(0.0, f32::max);
                let to = [self.anchor[0], self.anchor[1] - high / 2.0];
                self.turned_round(mine, face, 0.0, to)
            };
            let corners = [0, 1, 2].map(|n| Corner {
                at: face[n],
                on: on[n],
            });
            sides.add(corners, shows);
        };
        let mut places = rows.map(|level| [0; SIDES + 1].map(|_| at(level, 0)));
        for (places, level) in places.iter_mut().zip(rows) {
            *places = std::array::from_fn(|side| at(level, side));
        }
        // What the camera sees almost edge on would be stripes from the north, so it is
        // drawn in until the camera does not see it.
        for row in (0..rows.len() - 1).rev() {
            let highs = places[row + 1];
            for (low, high) in places[row].iter_mut().zip(highs) {
                if low[2] < 0.0 {
                    let line = high[2] - (high[1] - low[1]) / 2.0;
                    low[2] = low[2].max(line + PULL).min(0.0);
                }
            }
        }
        for side in 0..SIDES {
            for row in 0..rows.len() - 1 {
                let [a, b] = [side, side + 1].map(|side| places[row][side]);
                let [d, c] = [side, side + 1].map(|side| places[row + 1][side]);
                add([a, d, c]);
                add([a, c, b]);
            }
            let [a, b] = [side, side + 1].map(|side| places[rows.len() - 1][side]);
            add([a, point, b]);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::{mesh, Form};
    use super::*;
    use coilbox_ta::Frame;

    /// A round head of leaves on a trunk.
    fn tree() -> Frame {
        let is_on = |x: f32, y: f32| {
            let (east, south) = (x - 50.0, y - 48.0);
            let teeth = 4.0 * (12.0 * south.atan2(east)).sin();
            east.hypot(south) < 40.0 + teeth || (east.abs() < 4.0 && y > 48.0)
        };
        Frame {
            width: 100,
            height: 110,
            anchor: (50, 108),
            pixels: (0..100 * 110)
                .map(|at| is_on((at % 100) as f32 + 0.5, (at / 100) as f32 + 0.5).then_some(1))
                .collect(),
        }
    }

    #[test]
    fn a_round_tree_has_few_faces() {
        for form in [Form::Leafy, Form::Cone] {
            let made = mesh(form, &tree(), None, 90.0);
            let faces = made.indices.len() / 3;
            assert!((200..800).contains(&faces), "{form:?} {faces}");
        }
    }

    #[test]
    fn the_far_side_of_a_ball_shows_what_the_south_side_does() {
        let frame = tree();
        let mask = Mask::of(&frame);
        let picture = Picture {
            mask: &mask,
            anchor: [50.0, 108.0],
            plain: false,
        };
        let shape = Ball::of(&mask);
        let through = |on| {
            let (front, back) = shape.pierced(0.894, on);
            (120.0 + front, 120.0 + back)
        };
        let mut mesh = Mesh::default();
        picture.ball(&mut mesh, &mask, &shape, &through);
        let far = mesh.indices.as_chunks::<3>().0.iter().skip(1).step_by(2);
        for face in far {
            let on = face.map(|n| mesh.corners[n as usize].on);
            assert_eq!(mask.clear_in(on), 0, "{on:?}");
        }
    }
}
