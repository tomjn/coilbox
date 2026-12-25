//! Thin branches as one sheet in few faces (#6639), with a top, an underside and sides.
//! It starts as small squares, and joins their corners as long as each pixel that TA
//! draws is still on it and its height is still about right.

use super::few::Sides;
use super::{Corner, Mask, Mesh, Picture, CELLS};

/// The most that a face can be above or below where it should be, in elmos.
const OFF: f32 = 4.0;

/// The most of the clear parts that it can show, for each drawn pixel. The squares it
/// starts as show about as much.
const CLEAR: f32 = 0.12;

/// How many clear pixels joining two corners may add, the cheapest first.
const COSTS: [i32; 6] = [0, 1, 2, 4, 8, 14];

/// How far around a place its thickness is looked for, in pixels, so that a branch is as
/// thick at its edges as in its middle.
const AROUND: i32 = 4;

/// Half of how thick the thinnest branch is, in elmos, and how much more a thicker one has
/// for the root of how far its middle is from its edges. The sides are upright, so it is
/// less than something round would be.
const THIN: f32 = 0.7;
const THICK: f32 = 0.3;

struct Net<'a> {
    mask: &'a Mask,
    height: &'a dyn Fn([f32; 2]) -> f32,
    /// The height at the middle of each pixel.
    heights: Vec<f32>,
    points: Vec<[f32; 2]>,
    /// One that is gone has the same corner twice.
    faces: Vec<[usize; 3]>,
    /// The numbers of the faces that each point has.
    around: Vec<Vec<usize>>,
}

fn side(p: [f32; 2], q: [f32; 2], r: [f32; 2]) -> f32 {
    (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
}

impl Net<'_> {
    /// Calls `with` for each pixel whose middle is in a face, with how near it is to each
    /// corner. Down the picture is up in these sums, so the area of a face is below 0.
    fn pixels(&self, [a, b, c]: [[f32; 2]; 3], mut with: impl FnMut(usize, [f32; 3])) {
        let ends = |n: usize, most: usize| {
            let low = a[n].min(b[n]).min(c[n]).max(0.0) as usize;
            let high = a[n].max(b[n]).max(c[n]).max(0.0).ceil() as usize;
            low..high.min(most)
        };
        let area = side(a, b, c);
        for y in ends(1, self.mask.height) {
            for x in ends(0, self.mask.width) {
                let on = [x as f32 + 0.5, y as f32 + 0.5];
                let parts = [side(b, c, on), side(c, a, on), side(a, b, on)];
                if parts.iter().all(|&part| part <= 0.0) {
                    with(y * self.mask.width + x, parts.map(|part| part / area));
                }
            }
        }
    }

    /// The numbers of the points that `at` has a face with.
    fn neighbours(&self, at: usize) -> Vec<usize> {
        let mut near: Vec<usize> = (self.around[at].iter())
            .flat_map(|&n| self.faces[n])
            .filter(|&n| n != at)
            .collect();
        near.sort_unstable();
        near.dedup();
        near
    }

    /// Whether a point is on the edge of the sheet.
    fn is_edge(&self, at: usize) -> bool {
        self.around[at].len() != self.neighbours(at).len()
    }

    /// Joins the points `u` and `v` if that adds at most `cost` clear pixels, and answers
    /// how many it adds.
    fn join(&mut self, u: usize, v: usize, cost: i32) -> Option<i32> {
        let both: Vec<usize> = (self.around[u].iter())
            .copied()
            .filter(|n| self.around[v].contains(n))
            .collect();
        let (near_u, near_v) = (self.neighbours(u), self.neighbours(v));
        let shared = near_u.iter().filter(|n| near_v.contains(n)).count();
        // Else two parts of the sheet would be joined that are not side by side.
        let edges = [u, v].map(|at| self.is_edge(at));
        if both.is_empty() || shared != both.len() || (edges == [true; 2] && both.len() == 2) {
            return None;
        }
        let mut all: Vec<usize> = [&self.around[u][..], &self.around[v][..]].concat();
        all.sort_unstable();
        all.dedup();
        let (mut held, mut clear) = (Vec::new(), 0);
        for &n in &all {
            self.pixels(self.faces[n].map(|n| self.points[n]), |at, _| {
                if self.mask.drawn[at] {
                    held.push(at);
                } else {
                    clear += 1;
                }
            });
        }
        held.sort_unstable();
        held.dedup();
        let kept: Vec<usize> = all.iter().copied().filter(|n| !both.contains(n)).collect();
        if kept.is_empty() {
            return None;
        }

        let ([ux, uy], [vx, vy]) = (self.points[u], self.points[v]);
        let middle = [(ux + vx) / 2.0, (uy + vy) / 2.0];
        let mut places = match edges {
            [true, false] => vec![[ux, uy]],
            [false, true] => vec![[vx, vy]],
            _ => vec![middle, [ux, uy], [vx, vy]],
        };
        if edges.contains(&true) {
            // A little further out than either, to go round a bend.
            for out in [1.0, 2.0] {
                places.extend((0..8).map(|n| {
                    let (sin, cos) = (std::f32::consts::FRAC_PI_4 * n as f32).sin_cos();
                    [middle[0] + out * cos, middle[1] + out * sin]
                }));
            }
        }
        let best = places
            .into_iter()
            .filter_map(|to| Some((self.moved([u, v], to, &kept, &held)? - clear, to)))
            .min_by_key(|&(more, _)| more)
            .filter(|&(more, _)| more <= cost);
        let (more, to) = best?;
        self.points[u] = to;
        for n in both {
            for at in self.faces[n] {
                self.around[at].retain(|&held| held != n);
            }
            self.faces[n] = [0; 3];
        }
        for n in std::mem::take(&mut self.around[v]) {
            self.faces[n] = self.faces[n].map(|at| if at == v { u } else { at });
            self.around[u].push(n);
        }
        Some(more)
    }

    /// How many clear pixels the faces `kept` have if the points `from` are both at `to`.
    /// None if they lose one of `held`, turn over or are too far from the height there.
    fn moved(&self, from: [usize; 2], to: [f32; 2], kept: &[usize], held: &[usize]) -> Option<i32> {
        let (mut clear, mut is_right, mut found) = (0, true, Vec::with_capacity(held.len()));
        let own = (self.height)(to);
        for &n in kept {
            let face = self.faces[n];
            let on = face.map(|at| {
                if from.contains(&at) {
                    to
                } else {
                    self.points[at]
                }
            });
            let long = (0..3)
                .map(|n| (n, (n + 1) % 3))
                .map(|(a, b)| (on[a][0] - on[b][0]).hypot(on[a][1] - on[b][1]))
                .fold(0.0, f32::max);
            // Not turned over, and no thinner than a third of a pixel.
            if side(on[0], on[1], on[2]) > -0.3 * long {
                return None;
            }
            let tall = face.map(|at| {
                if from.contains(&at) {
                    own
                } else {
                    (self.height)(self.points[at])
                }
            });
            self.pixels(on, |at, parts| {
                if !self.mask.drawn[at] {
                    clear += 1;
                    return;
                }
                found.push(at);
                let height: f32 = (0..3).map(|n| parts[n] * tall[n]).sum();
                is_right &= (height - self.heights[at]).abs() <= OFF;
            });
            if !is_right {
                return None;
            }
        }
        found.sort_unstable();
        let has_all = held.iter().all(|at| found.binary_search(at).is_ok());
        has_all.then_some(clear)
    }

    fn join_all(&mut self) {
        let drawn = self.mask.drawn.iter().filter(|&&on| on).count() as f32;
        let mut clear = 0;
        for face in &self.faces {
            self.pixels(face.map(|n| self.points[n]), |at, _| {
                clear += i32::from(!self.mask.drawn[at]);
            });
        }
        let mut left = ((CLEAR * drawn) as i32 - clear).max(0);
        for cost in COSTS {
            loop {
                let mut joined = 0;
                for u in 0..self.points.len() {
                    for v in self.neighbours(u) {
                        if let Some(more) = self.join(u, v, cost.min(left)) {
                            left -= more;
                            joined += 1;
                        }
                    }
                }
                if joined == 0 {
                    break;
                }
            }
        }
    }
}

impl Picture<'_> {
    /// Adds the branches `mine`, the middle of which is at `height`. `depths` is how far
    /// inside the outline each pixel is.
    pub(super) fn branches(
        &self,
        mesh: &mut Mesh,
        mine: &Mask,
        depths: &[f32],
        height: &dyn Fn([f32; 2]) -> f32,
    ) {
        // The pixel near each where the branch is thickest.
        let thickest: Vec<usize> = (0..mine.drawn.len())
            .map(|at| {
                let (x, y) = ((at % mine.width) as i32, (at / mine.width) as i32);
                (-AROUND..=AROUND)
                    .flat_map(|dy| (-AROUND..=AROUND).map(move |dx| (dx, dy)))
                    .filter(|(dx, dy)| dx * dx + dy * dy <= AROUND * AROUND)
                    .filter(|(dx, dy)| mine.get(x + dx, y + dy))
                    .map(|(dx, dy)| (y + dy) as usize * mine.width + (x + dx) as usize)
                    .max_by(|&a, &b| depths[a].total_cmp(&depths[b]))
                    .unwrap_or(at)
            })
            .collect();
        // A branch is as high all the way across as in its middle. The line of sight is
        // close to the slope of those in the north, and one that goes east would else be
        // a steep sheet.
        let height = &|on: [f32; 2]| height(mine.middle(thickest[mine.at(on)]));
        let grid = mine.grid(CELLS);
        let faces: Vec<[usize; 3]> = (grid.used.iter())
            .flat_map(|&at| {
                let [a, b, c, d] = grid.cell(at);
                [[a, b, c], [a, c, d]]
            })
            .filter(|face| {
                let [a, b, c] = face.map(|n| grid.points[n]);
                side(a, b, c) < 0.0
            })
            .collect();
        let mut around = vec![Vec::new(); grid.points.len()];
        for (number, face) in faces.iter().enumerate() {
            face.iter().for_each(|&at| around[at].push(number));
        }
        let heights = (0..mine.drawn.len()).map(|at| height(mine.middle(at)));
        let mut net = Net {
            mask: mine,
            height,
            heights: heights.collect(),
            points: grid.points,
            faces,
            around,
        };
        net.join_all();

        // Where each point is on the top and under it, and what its underside shows: the
        // nearest pixel that is well inside.
        let inner = mine.inner();
        let ends: Vec<([Corner; 2], [f32; 2])> = (net.points.iter())
            .map(|&on| {
                let at = mine.at(on);
                let near = inner[at].unwrap_or(at);
                let (middle, thick) = (height(on), THIN + THICK * depths[thickest[at]].sqrt());
                let heights = [middle + thick, (middle - thick).max(0.0)];
                (
                    heights.map(|height| self.place(on, height)),
                    mine.middle(near),
                )
            })
            .collect();
        let mut sides = Sides::of(mesh);
        for (number, &[a, b, c]) in net.faces.iter().enumerate() {
            if a == b {
                continue;
            }
            sides.add([a, b, c].map(|n| ends[n].0[0]), true);
            let mut hidden = |face: [(usize, usize); 3]| {
                // As much of the picture between the corners as has no gap.
                let near = face.map(|(at, _)| ends[at].1);
                let to = near[0];
                let on = [1.0, 0.75, 0.5, 0.25]
                    .map(|part| near.map(|on| [0, 1].map(|n| to[n] + (on[n] - to[n]) * part)))
                    .into_iter()
                    .min_by_key(|&on| mine.clear_in(on))
                    .unwrap_or(near);
                let corners = face.map(|(at, end)| ends[at].0[end]);
                let corners = [0, 1, 2].map(|n| Corner {
                    on: on[n],
                    ..corners[n]
                });
                sides.add(corners, false);
            };
            hidden([(a, 1), (c, 1), (b, 1)]);
            for (a, b) in [(a, b), (b, c), (c, a)] {
                let is_inside = (net.around[a].iter())
                    .any(|&other| other != number && net.around[b].contains(&other));
                if !is_inside {
                    hidden([(a, 1), (b, 1), (b, 0)]);
                    hidden([(a, 1), (b, 0), (a, 0)]);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn branches_have_few_faces_and_keep_each_pixel() {
        // Six branches from one place, each 5 pixels wide.
        let side = 120;
        let mask = Mask {
            width: side,
            height: side,
            drawn: (0..side * side)
                .map(|at| {
                    let (x, y) = ((at % side) as f32 - 59.5, (at / side) as f32 - 59.5);
                    let is_on = |turn: f32| {
                        let (sin, cos) = turn.to_radians().sin_cos();
                        (x * sin - y * cos).abs() < 2.5 && (x * cos + y * sin).abs() < 55.0
                    };
                    [10.0, 70.0, 130.0].into_iter().any(is_on)
                })
                .collect(),
        };
        let picture = Picture {
            mask: &mask,
            anchor: [60.0, 60.0],
            plain: false,
        };
        let height = |[x, y]: [f32; 2]| 10.0 + 0.4 * (x - 60.0).hypot(y - 60.0);
        let mut mesh = Mesh::default();
        picture.branches(&mut mesh, &mask, &mask.depths(), &height);

        let squares = mask.grid(CELLS).used.len();
        let faces = mesh.indices.len() / 3;
        assert!(faces < squares, "{faces} {squares}");
        let near = picture.nearness(&mesh, &mask);
        for at in (0..near.len()).filter(|&at| mask.drawn[at]) {
            // From how near it is and where on the picture, how high.
            let up = (near[at] - (mask.middle(at)[1] - 60.0)) / 2.5;
            let off = up - height(mask.middle(at));
            // The slope is 1 from the middle of a branch to its edge, and it is 1 thick.
            assert!(off.abs() < OFF + 2.0, "{off}");
        }
        // Nothing that TA's camera does not see has a gap in it.
        for face in mesh.indices.as_chunks::<3>().0 {
            if picture.seen(&mesh, *face, &mask).is_empty() {
                let on = face.map(|n| mesh.corners[n as usize].on);
                assert!(mask.clear_in(on) < 14, "{on:?}");
            }
        }
    }
}
