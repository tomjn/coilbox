//! The shapes of TA: Kingdoms' scenery (#6507). TA:K drew its things from above,
//! as its camera sees them, and painted the whole shadow of most of them. The
//! shadow is a second view of the thing, which says how high each part of it is.

use coilbox_ta::Frame;

use super::super::form::Form;
use super::{
    levels, stalk, through_levels, Back, Ball, Corner, Mask, Mesh, Picture, Through, CELLS, HUG,
};
use crate::ta_catalogue::upright;

/// How far the painted shadow of a standing stone is from what casts it, in
/// pixels east and down the picture for each unit of height. The stones of all
/// four kingdoms have holes, gaps and corners in the shadow that fit no other
/// slope, and at this length their pillars are as tall as they look.
const STONE_SUN: [f32; 2] = [0.7, 0.2];

/// The shape of a tree, by what is drawn of it. TA:K files its poplars, firs,
/// palms and thorns all as `trees`. The numbers part the 65 trees of its demo,
/// living and dead, by what they look like.
pub fn tree(frame: &Frame) -> Form {
    let mask = Mask::of(frame);
    let [left, top, right, bottom] = mask.edges();
    let (wide, high) = (right - left, bottom - top);
    let drawn = mask.drawn.iter().filter(|&&on| on).count() as f32;
    let fill = drawn / (wide * high).max(1.0);
    // The way from the edge to the innermost pixel, of what it could be.
    let depths = mask.closed(1).depths();
    let hub = (0..depths.len()).max_by(|&a, &b| depths[a].total_cmp(&depths[b]));
    let hub = hub.unwrap_or(0);
    let deep = depths[hub] * 2.0 / wide.min(high).max(1.0);
    // How far down the picture it stands.
    let foot = frame.anchor.1 as f32 / frame.height as f32;
    // How far that pixel is from where it stands.
    let hub = mask.middle(hub);
    let across = (hub[0] - frame.anchor.0 as f32).abs() / wide;
    let along = (hub[1] - frame.anchor.1 as f32).abs() / wide;
    if wide < 0.7 * high {
        Form::Slim
    } else if deep >= 0.45 && fill > 0.6 && foot <= 0.7 {
        // Drawn from above, and it fills its outline with a slope.
        Form::Cone
    } else if deep >= 0.45 || (deep >= 0.33 && foot >= 0.73) {
        Form::Leafy
    } else if foot >= 0.9 || (foot < 0.73 && deep < 0.285 && across < 0.05 && along < 0.15) {
        // A palm, or thin branches that all come from where it stands.
        Form::Crown
    } else {
        Form::Rooted
    }
}

/// The painted shadow, laid over the picture.
struct Shadow<'a> {
    frame: &'a Frame,
    picture: &'a Picture<'a>,
    /// Some shadows are painted whole, and from others the part that the thing
    /// itself hides is cut away.
    whole: bool,
}

impl<'a> Shadow<'a> {
    fn of(frame: &'a Frame, picture: &'a Picture<'a>) -> Self {
        let mut shadow = Self {
            frame,
            picture,
            whole: true,
        };
        let mask = picture.mask;
        let drawn = || (0..mask.drawn.len()).filter(|&at| mask.drawn[at]);
        let under = drawn().filter(|&at| shadow.painted(mask.middle(at)));
        shadow.whole = under.count() * 10 > drawn().count();
        shadow
    }

    /// Whether there is shadow at `on`, in the picture's pixels.
    fn painted(&self, on: [f32; 2]) -> bool {
        let at = |n: usize, anchor: i32| (on[n] - self.picture.anchor[n]).floor() as i32 + anchor;
        let (x, y) = (at(0, self.frame.anchor.0), at(1, self.frame.anchor.1));
        let (width, height) = (self.frame.width as i32, self.frame.height as i32);
        (0..width).contains(&x)
            && (0..height).contains(&y)
            && self.frame.pixels[(y * width + x) as usize].is_some()
    }

    /// How much of the painted shadow and of the one that `places` at `heights`
    /// cast is in both, up to 1. `places` are every other pixel each way.
    fn alike(&self, places: &[[f32; 2]], heights: &[f32], sun: [f32; 2]) -> f32 {
        const COARSE: f32 = 2.0;
        let (width, height) = (
            self.frame.width / COARSE as usize + 1,
            self.frame.height / COARSE as usize + 1,
        );
        let mut cast = vec![false; width * height];
        let (mut both, mut only) = (0, 0);
        for (on, up) in places.iter().zip(heights) {
            let to = [0, 1].map(|n| on[n] + sun[n] * up);
            if !self.whole && self.picture.mask.get(to[0] as i32, to[1] as i32) {
                continue;
            }
            if !self.painted(to) {
                only += 1;
                continue;
            }
            let at = |n: usize, anchor: i32| {
                ((to[n] - self.picture.anchor[n] + anchor as f32) / COARSE) as usize
            };
            let cell = at(1, self.frame.anchor.1) * width + at(0, self.frame.anchor.0);
            both += usize::from(!std::mem::replace(&mut cast[cell], true));
        }
        let painted = self.frame.pixels.iter().flatten().count() as f32 / (COARSE * COARSE);
        both as f32 / (painted + only as f32)
    }

    /// Whether there can be shadow at `on`.
    fn allows(&self, on: [f32; 2]) -> bool {
        self.painted(on) || (!self.whole && self.picture.mask.get(on[0] as i32, on[1] as i32))
    }
}

/// A height for each pixel, evened out over those near it.
fn evened(mask: &Mask, heights: &[f32], reach: i32) -> Vec<f32> {
    let mut near = Vec::new();
    (0..heights.len())
        .map(|at| {
            if !mask.drawn[at] {
                return 0.0;
            }
            let (x, y) = ((at % mask.width) as i32, (at / mask.width) as i32);
            near.clear();
            for y in y - reach..=y + reach {
                for x in x - reach..=x + reach {
                    if mask.get(x, y) {
                        near.push(heights[y as usize * mask.width + x as usize]);
                    }
                }
            }
            // One from the list keeps the edge between two things sharp. A shadow
            // that runs into another one makes places look too high and not too
            // low, so it is one a little under the middle.
            near.sort_by(f32::total_cmp);
            near[near.len() * 2 / 5]
        })
        .collect()
}

/// How much lower the top of something is for each pixel further up the picture
/// past its highest place. The camera sees the north side of a ball almost edge
/// on, and its few pixels there would be smeared over all of that side.
const NORTH: f32 = 0.6;

/// `through` with an even slope to the north from the top of each column.
fn even_north<'a>(
    mask: &Mask,
    through: impl Fn([f32; 2]) -> Through + 'a,
) -> impl Fn([f32; 2]) -> Through + 'a {
    let tops: Vec<(f32, f32)> = (0..mask.width)
        .map(|x| {
            let rows = mask.column(x).map_or(0..0, |(top, foot)| top..foot + 1);
            rows.map(|y| y as f32 + 0.5)
                .map(|y| (y, through([x as f32 + 0.5, y]).0))
                .fold(
                    (0.0, f32::MIN),
                    |held, at| if at.1 > held.1 { at } else { held },
                )
        })
        .collect();
    move |on| {
        let (front, back) = through(on);
        let (row, highest) = tops[(on[0].max(0.0) as usize).min(tops.len() - 1)];
        let past = (row - on[1]).max(0.0);
        let sloped = if past > 0.0 {
            highest - NORTH * past
        } else {
            front
        };
        (front.max(sloped), back)
    }
}

/// A rounded rock for each separate part, `height` tall.
pub(super) fn rocks(picture: &Picture, mesh: &mut Mesh, height: f32) {
    let mask = picture.mask;
    let (parts, count) = mask.parts(12);
    let rocks: Vec<(Mask, Ball)> = (0..count)
        .map(|number| Mask {
            drawn: parts.iter().map(|part| *part == Some(number)).collect(),
            ..*mask
        })
        .map(|part| {
            let ball = Ball::of(&part);
            (part, ball)
        })
        .collect();
    let largest = rocks
        .iter()
        .map(|(_, ball)| ball)
        .max_by(|a, b| a.half.total_cmp(&b.half));
    let round = largest.map_or(1.0, |ball| ball.round_for(height));
    for (part, ball) in &rocks {
        let through = even_north(part, |on| ball.through(round, on));
        picture.wrap(mesh, part, Back::Turned, CELLS, &through);
    }
}

/// Two crossed cards that stand on the lower edge of the picture, `height` tall.
/// One that stands straight up is twice as tall as it looks, and less leans to
/// the north.
pub(super) fn slim(picture: &Picture, mesh: &mut Mesh, height: f32) {
    let edges = picture.mask.edges();
    let lean = (height / (2.0 * (edges[3] - edges[1]))).clamp(0.5, 1.0);
    let trunk = picture.anchor[0].clamp(edges[0], edges[2]);
    picture.cards(mesh, edges, lean, trunk);
}

/// Two crossed cards that stand up straight at the anchor. What the picture
/// shows below it is in front, on the ground.
pub(super) fn rooted(picture: &Picture, mesh: &mut Mesh) {
    let [left, top, right, bottom] = picture.mask.edges();
    let foot = picture.anchor[1].clamp(top, bottom);
    upright_cards(picture, mesh, [left, top, right, foot]);
    if foot < bottom {
        let corners = [[left, foot], [left, bottom], [right, bottom], [right, foot]];
        // Above uneven ground.
        let up = |row: f32| if row > foot { HUG } else { 0.0 };
        mesh.face(&corners.map(|on| picture.place(on, up(on[1]))), true);
    }
}

/// The part `edges` of the picture on two crossed cards that stand up straight
/// at the anchor.
fn upright_cards(picture: &Picture, mesh: &mut Mesh, [left, top, right, foot]: [f32; 4]) {
    if top >= foot {
        return;
    }
    let corners = [[left, top], [left, foot], [right, foot], [right, top]];
    let up = |on: [f32; 2]| 2.0 * (picture.anchor[1] - on[1]).max(0.0);
    mesh.face(&corners.map(|on| picture.place(on, up(on))), true);
    let trunk = picture.anchor[0].clamp(left, right);
    mesh.face(
        &corners.map(|on| Corner {
            at: [trunk - picture.anchor[0], up(on), on[0] - trunk],
            on,
        }),
        true,
    );
}

/// A solid thing of any shape, at most `height` tall: all that is both under
/// its picture and in the way of the sun where its shadow is.
pub(super) fn cast(picture: &Picture, mesh: &mut Mesh, shadow: &Frame, height: f32) {
    let shadow = Shadow::of(shadow, picture);
    let mask = picture.mask;
    let (parts, count) = mask.closed(1).parts(12);
    for number in 0..count {
        let mine = Mask {
            drawn: (0..mask.drawn.len())
                .map(|at| mask.drawn[at] && parts[at] == Some(number))
                .collect(),
            ..*mask
        };
        if !mine.drawn.contains(&true) {
            continue;
        }
        let [.., foot] = mine.edges();
        let (mut front, mut back) = (vec![0.0; mask.drawn.len()], vec![0.0; mask.drawn.len()]);
        for at in (0..mask.drawn.len()).filter(|&at| mine.drawn[at]) {
            let on = mask.middle(at);
            // No part is further south than the lowest pixel, which is on the
            // ground.
            let most = height.min(2.0 * (foot - on[1]) + 2.0);
            let blocks = |up: i32| {
                let up = up as f32;
                up <= most && shadow.allows([0, 1].map(|n| on[n] + STONE_SUN[n] * up))
            };
            let tops = (0..=most as i32).rev();
            let top = tops.into_iter().find(|&up| blocks(up)).unwrap_or(0);
            let mut low = top;
            while low > 0 && blocks(low - 1) {
                low -= 1;
            }
            (front[at], back[at]) = (top as f32, low as f32);
        }
        let (front, back) = (evened(&mine, &front, 3), evened(&mine, &back, 3));
        let back = upright_back(&mine, &front, &back);
        // The very edge of the picture can miss the edge of the shadow by a pixel.
        let nearest = mine.inner();
        let through = |[x, y]: [f32; 2]| {
            let at =
                (y as usize).min(mask.height - 1) * mask.width + (x as usize).min(mask.width - 1);
            nearest[at].map_or((0.0, 0.0), |at| (front[at], back[at].min(front[at])))
        };
        picture.wrap(mesh, &mine, Back::Turned, CELLS, &through);
    }
}

/// `back` where it is no further north than straight under the top edge of what
/// the camera sees. The shadow does not say what is behind there.
fn upright_back(mask: &Mask, front: &[f32], back: &[f32]) -> Vec<f32> {
    let walls: Vec<Option<f32>> = (0..mask.width)
        .map(|x| {
            let (top, _) = mask.column(x)?;
            Some(top as f32 + front[top * mask.width + x] / 2.0)
        })
        .collect();
    (0..back.len())
        .map(|at| {
            let (x, y) = (at % mask.width, at / mask.width);
            let near = walls[x.saturating_sub(2)..(x + 3).min(walls.len())]
                .iter()
                .flatten();
            let count = near.clone().count().max(1) as f32;
            let wall = near.sum::<f32>() / count;
            back[at].max(2.0 * (wall - y as f32)).min(front[at])
        })
        .collect()
}

/// The first of the rows at the foot of `mask` that show only a trunk, which are
/// under `share` as wide as the widest. `span` is how wide each row is.
fn trunk_row(mask: &Mask, share: f32, span: impl Fn(&[(usize, usize)]) -> usize) -> usize {
    let wide: Vec<usize> = (0..mask.height).map(|y| span(&mask.runs(y))).collect();
    let most = wide.iter().copied().max().unwrap_or(0) as f32;
    wide.iter()
        .rposition(|&wide| wide as f32 >= most * share)
        .map_or(mask.height, |y| y + 1)
}

/// How far it is from the first pixel of a row to the last.
fn span(runs: &[(usize, usize)]) -> usize {
    match (runs.first(), runs.last()) {
        (Some(first), Some(last)) => last.1 - first.0,
        _ => 0,
    }
}

/// `mask` above the row `end`, and from it down.
fn split(mask: &Mask, end: usize) -> (Mask, Mask) {
    let part = |above: bool| Mask {
        drawn: (0..mask.drawn.len())
            .map(|at| mask.drawn[at] && (at / mask.width < end) == above)
            .collect(),
        ..*mask
    };
    (part(true), part(false))
}

/// What is left of `mask` without anything thinner than twice `reach`.
fn core(mask: &Mask, reach: f32) -> Mask {
    let filled = mask.closed(1);
    let inside = Mask {
        drawn: filled.depths().iter().map(|&deep| deep > reach).collect(),
        ..*mask
    };
    let nearest = inside.nearest(true);
    Mask {
        drawn: (0..mask.drawn.len())
            .map(|at| {
                let near = nearest[at].is_some_and(|to| {
                    let ([x, y], [to_x, to_y]) = (mask.middle(at), mask.middle(to));
                    (x - to_x).hypot(y - to_y) <= reach
                });
                mask.drawn[at] && near
            })
            .collect(),
        ..*mask
    }
}

/// A round head of leaves on a trunk, or a ball with spikes on the ground. The
/// head is a ball, and what sticks out of its edge is on two crossed cards
/// through its middle, so that it is ragged from every side.
pub(super) fn leafy(picture: &Picture, mesh: &mut Mesh) {
    let mask = picture.mask;
    let widest = |runs: &[(usize, usize)]| {
        let wide = runs.iter().map(|(from, to)| to - from);
        wide.max().unwrap_or(0)
    };
    let (head, trunk) = split(mask, trunk_row(mask, 0.25, widest));
    let solid = core(&head, 4.0);
    let shape = Ball::of(if solid.drawn.contains(&true) {
        &solid
    } else {
        &head
    });
    let round = 0.894;
    let middle = (2.0 * (picture.anchor[1] - shape.middle[1])).max(round * shape.half);
    let through = even_north(&solid, |on| {
        let (front, back) = shape.pierced(round, on);
        ((middle + front).max(0.0), (middle + back).max(0.0))
    });
    if solid.drawn.contains(&true) {
        picture.wrap(mesh, &solid, Back::Turned, CELLS, &through);
    }
    discs(picture, mesh, head.edges(), shape.middle, middle);
    stalk(
        picture,
        mesh,
        &head,
        &trunk,
        shape.middle,
        middle,
        0.7 * shape.half,
    );
}

/// The part `edges` of the picture on two cards through the place that shows at
/// `middle` and is `height` up. The first faces TA's camera, and the other is
/// upright and seen edge on.
fn discs(
    picture: &Picture,
    mesh: &mut Mesh,
    [left, top, right, bottom]: [f32; 4],
    middle: [f32; 2],
    height: f32,
) {
    let corners = [[left, top], [left, bottom], [right, bottom], [right, top]];
    // One that faces the camera and is as large as the ball rises this much for
    // each row. None of it is in the ground.
    let up = |on: [f32; 2]| (height + 0.894 * (middle[1] - on[1])).max(0.0);
    mesh.face(&corners.map(|on| picture.place(on, up(on))), true);
    let at = picture.place(middle, height).at;
    mesh.face(
        &corners.map(|on| Corner {
            at: [at[0], up(on), at[2] + on[0] - middle[0]],
            on,
        }),
        true,
    );
}

/// Branches or leaves that go out from the top of a trunk to all sides, rising
/// or falling as they go.
#[derive(Clone, Copy)]
struct Spread {
    middle: [f32; 2],
    height: f32,
    /// How much higher it is for each step out.
    rise: f32,
}

impl Spread {
    fn height(&self, on: [f32; 2]) -> f32 {
        let (x, y) = (on[0] - self.middle[0], on[1] - self.middle[1]);
        // The place `up` above the middle that shows there is `y + up / 2` to
        // the south, and `up` is `rise` times how far out that is.
        let square = self.rise * self.rise;
        let whole = 1.0 - square / 4.0;
        let root = (square * square * y * y + 4.0 * whole * square * (x * x + y * y)).sqrt();
        let up = (square * y + root.copysign(self.rise)) / (2.0 * whole);
        (self.height + up).max(0.0)
    }
}

pub(super) fn crown(picture: &Picture, mesh: &mut Mesh, frame: &Frame, shadow: Option<&Frame>) {
    let mask = picture.mask;
    let palm = upright(frame);
    let row = if palm {
        trunk_row(mask, 0.25, span)
    } else {
        mask.height
    };
    let (head, trunk) = split(mask, row);
    let depths = head.depths();
    let shape = best_spread(picture, &head, &depths, shadow, palm);
    let through = |on: [f32; 2]| {
        let at = (on[1] as usize).min(mask.height - 1) * mask.width
            + (on[0] as usize).min(mask.width - 1);
        let (middle, thick) = (shape.height(on), 1.0 + 1.5 * depths[at].sqrt());
        (middle + thick, (middle - thick).max(0.0))
    };
    picture.wrap(mesh, &head, Back::Same, CELLS, &through);
    let foot = picture.anchor[1];
    if row < mask.height && foot - row as f32 > 0.1 * mask.height as f32 {
        stalk(
            picture,
            mesh,
            &head,
            &trunk,
            shape.middle,
            shape.height,
            2.0,
        );
        return;
    }
    // Its trunk is behind the branches. The camera sees the same pixels on it as
    // on them.
    let half = (0.04 * mask.width as f32).max(2.0);
    let [left, _, right, bottom] = mask.edges();
    let at = picture.anchor[0].clamp(left + half, right - half);
    let post = [at - half, shape.middle[1], at + half, foot.min(bottom)];
    upright_cards(picture, mesh, post);
    if trunk.drawn.contains(&true) {
        stalk(picture, mesh, &head, &trunk, shape.middle, 0.0, 2.0);
    }
}

/// The spread whose shadow is most like the painted one, for the sun that suits
/// it best.
fn best_spread(
    picture: &Picture,
    head: &Mask,
    depths: &[f32],
    shadow: Option<&Frame>,
    palm: bool,
) -> Spread {
    let [_, top, ..] = head.edges();
    let foot = picture.anchor[1];
    let deepest = (0..depths.len()).max_by(|&a, &b| depths[a].total_cmp(&depths[b]));
    let thickest = head.middle(deepest.unwrap_or(0));
    let at = |middle: [f32; 2], rise: f32| Spread {
        middle,
        height: (2.0 * (foot - middle[1])).max(4.0),
        rise,
    };
    let Some(shadow) = shadow else {
        return at(thickest, if palm { 0.0 } else { 0.6 });
    };
    let shadow = Shadow::of(shadow, picture);
    // Every other pixel each way is enough to tell.
    let places: Vec<[f32; 2]> = (0..head.drawn.len())
        .filter(|&at| {
            head.drawn[at]
                && [at / head.width, at % head.width]
                    .iter()
                    .all(|n| n.is_multiple_of(2))
        })
        .map(|at| head.middle(at))
        .collect();
    // The best that any sun does for something with these heights.
    let alike = |heights: &dyn Fn([f32; 2]) -> f32| {
        let heights: Vec<f32> = places.iter().map(|&on| heights(on)).collect();
        (3..=8)
            .flat_map(|east| (0..=3).map(move |down| [east, down].map(|n| n as f32 * 0.1)))
            .map(|sun| shadow.alike(&places, &heights, sun))
            .fold(0.0, f32::max)
    };
    // Branches meet at the thickest place. The leaves of a palm can be thicker
    // than that, so for it other places over the foot are tried too.
    let above = (1..8).map(|n| [picture.anchor[0], top + (foot - top) * n as f32 / 8.0]);
    let middles = std::iter::once(thickest).chain(above.filter(|_| palm));
    // TA:K's thorns all rise.
    let rises = if palm { -5..=5 } else { 2..=5 };
    let shapes = middles
        .flat_map(|middle| rises.clone().map(move |step| at(middle, step as f32 * 0.2)))
        .map(|shape| (alike(&|on| shape.height(on)), shape));
    let first = (0.0, at(thickest, 0.0));
    shapes
        .fold(first, |held, one| if one.0 > held.0 { one } else { held })
        .1
}

/// Something round and dense that TA:K drew from above, such as a fir.
pub(super) fn cone(picture: &Picture, mesh: &mut Mesh, height: f32) {
    let mask = picture.mask;
    let whole = mask.closed(4);
    let levels = levels(&whole, picture.anchor, height, false);
    let through = even_north(mask, |on| through_levels(&levels, picture.anchor, 2, on));
    picture.wrap(mesh, mask, Back::Turned, CELLS, &through);
}

#[cfg(test)]
mod tests {
    use super::super::mesh;
    use super::*;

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

    #[test]
    fn a_tree_is_told_by_what_is_drawn() {
        let poplar = frame((30, 90), (15, 88), |_, _| true);
        assert_eq!(tree(&poplar), Form::Slim);
        let ball = |x: f32, y: f32| (x - 40.0).hypot(y - 40.0) < 40.0;
        assert_eq!(tree(&frame((80, 80), (40, 45), ball)), Form::Cone);
        let leafy = |x: f32, y: f32| ball(x, y) || ((x - 40.0).abs() < 4.0 && y > 40.0);
        assert_eq!(tree(&frame((80, 100), (40, 97), leafy)), Form::Leafy);
        // Eight thin branches from one place.
        let star = |x: f32, y: f32| {
            let (x, y) = ((x - 50.0).abs(), (y - 50.0).abs());
            x < 2.0 || y < 2.0 || (x - y).abs() < 3.0
        };
        assert_eq!(tree(&frame((100, 100), (50, 52), star)), Form::Crown);
        // The same leaves over where it stands, with a root in front.
        let palm = |x: f32, y: f32| star(x, y * 1.5) || (y > 60.0 && (x - 50.0).abs() < 2.0);
        assert_eq!(tree(&frame((100, 100), (50, 65), palm)), Form::Rooted);
        assert_eq!(tree(&frame((100, 100), (50, 96), palm)), Form::Crown);
    }

    /// A slab, 40 long and 10 deep, `up` above the ground on a leg at its west end.
    fn slab(up: f32) -> (Frame, Frame) {
        let slab = |x: f32, y: f32| (5.0..45.0).contains(&x) && (30.0..40.0).contains(&y);
        let leg = |x: f32, y: f32| (5.0..10.0).contains(&x) && (40.0..60.0).contains(&y);
        let [east, down] = STONE_SUN.map(|n| n * up);
        let shadow = frame((100, 80), (25, 60), |x, y| {
            leg(x, y) || slab(x - east, y - down)
        });
        let picture = frame((50, 60), (25, 60), |x, y| leg(x, y) || slab(x, y));
        (picture, shadow)
    }

    #[test]
    fn a_stone_is_as_high_as_its_shadow_says() {
        for up in [10.0, 30.0] {
            let (picture, shadow) = slab(up);
            let made = mesh(Form::Cast, &picture, Some(&shadow), 200.0);
            let middle = made
                .corners
                .iter()
                .filter(|c| c.on[0] > 40.0 && c.on[0] < 44.0)
                .map(|c| c.at[1])
                .fold(0.0, f32::max);
            assert!((middle - up).abs() < 8.0, "{middle} {up}");
        }
    }

    #[test]
    fn a_shadow_cut_off_by_its_thing_can_be_anywhere_under_it() {
        let (picture, shadow) = slab(4.0);
        let mask = Mask::of(&picture);
        let over = Picture {
            mask: &mask,
            anchor: [25.0, 60.0],
        };
        assert!(Shadow::of(&shadow, &over).whole);
        let mut cut = shadow;
        for (at, pixel) in cut.pixels.iter_mut().enumerate() {
            if mask.get((at % 100) as i32, (at / 100) as i32) {
                *pixel = None;
            }
        }
        let cut = Shadow::of(&cut, &over);
        assert!(!cut.whole && cut.allows([20.0, 35.0]) && !cut.painted([20.0, 35.0]));
    }

    #[test]
    fn a_standing_tree_is_as_tall_as_the_game_says() {
        let pole = frame((10, 50), (5, 50), |_, _| true);
        for height in [60.0, 100.0] {
            let made = mesh(Form::Slim, &pole, None, height);
            let tall = made.corners.iter().map(|c| c.at[1]).fold(0.0, f32::max);
            assert!((tall - height).abs() < 0.01, "{tall}");
        }
    }
}
