//! The shapes of TA: Kingdoms' scenery (#6507). TA:K drew its things from above,
//! as its camera sees them, and painted the whole shadow of most of them. The
//! shadow is a second view of the thing, which says how its branches go.

use coilbox_ta::Frame;

use super::super::form::Form;
use super::crossed::cards_cut;
use super::cut::LEAVES;
use super::{
    cards, leaning, levels, stalk, through_levels, Back, Ball, Mask, Mesh, Picture, Upright, CELLS,
    CLOSE, FRONT_STEEP, HUG, STEEP,
};
use crate::ta_catalogue::upright;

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
    } else if fill > 0.44 && (deep >= 0.45 || (deep >= 0.33 && foot >= 0.73)) {
        // A bare tree with a thick trunk is as deep, but fills less.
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
        picture.wrap(mesh, part, Back::Round, CELLS, &|on| {
            ball.through(round, on)
        });
    }
}

/// Two crossed cards that stand on the lower edge of the picture, `height` tall.
/// One that stands straight up is twice as tall as it looks, and less leans to
/// the north.
pub(super) fn slim(picture: &Picture, mesh: &mut Mesh, height: f32) {
    let edges = picture.mask.edges();
    let lean = (height / (2.0 * (edges[3] - edges[1]))).clamp(0.5, 1.0);
    let trunk = picture.anchor[0].clamp(edges[0], edges[2]);
    cards(
        picture,
        mesh,
        picture.mask,
        trunk,
        &leaning(picture, edges[3], lean),
    );
}

/// Crossed cards that stand up straight at the anchor. What the picture shows below
/// it is in front, on the ground.
pub(super) fn rooted(picture: &Picture, mesh: &mut Mesh) {
    let mask = picture.mask;
    let [left, top, right, bottom] = mask.edges();
    let foot = picture.anchor[1].clamp(top, bottom);
    let (above, below) = split(mask, foot as usize);
    let trunk = picture.anchor[0].clamp(left, right);
    cards(picture, mesh, &above, trunk, &leaning(picture, foot, 1.0));
    // Above uneven ground.
    let up = |row: f32| if row > foot { HUG } else { 0.0 };
    picture.cut(mesh, &below, CLOSE, false, &|on| {
        picture.place(on, up(on[1]))
    });
}

/// Standing stones, each at most `height` tall. One that leans on another is one
/// thing with it.
pub(super) fn stones(picture: &Picture, mesh: &mut Mesh, height: f32) {
    let mask = picture.mask;
    let (parts, count) = mask.closed(1).parts(12);
    for number in 0..count {
        let mine = Mask {
            drawn: (0..mask.drawn.len())
                .map(|at| mask.drawn[at] && parts[at] == Some(number))
                .collect(),
            ..*mask
        };
        if mine.drawn.contains(&true) {
            let solid = Upright::of(&mine, height);
            picture.wrap(mesh, &mine, Back::Standing, CELLS, &|on| solid.through(on));
        }
    }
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
    let through = |on| {
        let (front, back) = shape.pierced_to(round, [FRONT_STEEP, STEEP], on);
        ((middle + front).max(0.0), (middle + back).max(0.0))
    };
    if solid.drawn.contains(&true) {
        picture.ball(mesh, &solid, &shape, &through);
    }
    // What sticks out faces the camera, and rises by this much for each row to be as
    // large as the ball. None of it is in the ground.
    let up = |row: f32| (middle + round * (shape.middle[1] - row)).max(0.0);
    let south = picture.place(shape.middle, middle).at[2];
    let stand = |row| [up(row), south];
    cards_cut(picture, mesh, &head, shape.middle[0], &stand, LEAVES);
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
    picture.branches(mesh, &head, &depths, &|on| shape.height(on));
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
    let [left, _, right, _] = mask.edges();
    let at = picture.anchor[0].clamp(left + half, right - half);
    let post = Mask {
        drawn: (0..mask.drawn.len())
            .map(|pixel| {
                let [x, y] = mask.middle(pixel);
                let within = (x - at).abs() <= half && y > shape.middle[1] && y < foot;
                mask.drawn[pixel] && within
            })
            .collect(),
        ..*mask
    };
    cards(picture, mesh, &post, at, &leaning(picture, foot, 1.0));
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

/// How far the tips of a cone's branches go in under it, in pixels.
const UNDER: f32 = 5.0;

/// The most that they go down for each pixel out.
const DROOP: f32 = 2.5;

/// Something round and dense that TA:K drew from above, such as a fir.
pub(super) fn cone(picture: &Picture, mesh: &mut Mesh, height: f32) {
    let mask = picture.mask;
    let whole = mask.closed(4);
    let levels = levels(&whole, picture.anchor, height, false);
    let through = |on| through_levels(&levels, picture.anchor, 2, on);
    picture.cone(mesh, mask, &levels);
    // The tips of its lowest branches, which stick out all round.
    let hidden = Mask {
        drawn: (picture.nearness(mesh, mask).iter())
            .map(|&near| near > f32::MIN)
            .collect(),
        ..*mask
    }
    .depths();
    let tips = Mask {
        drawn: (0..mask.drawn.len())
            .map(|at| mask.drawn[at] && hidden[at] <= UNDER)
            .collect(),
        ..*mask
    };
    // On the far side the cone is so steep to the line of sight that a tip which lay on it
    // would be stretched down it, so they stick out instead.
    let root = Mask {
        drawn: hidden.iter().map(|&deep| deep > UNDER).collect(),
        ..*mask
    }
    .nearest(true);
    let tip = |on: [f32; 2]| {
        let own = through(on).0;
        root[mask.at(on)].map_or(own, |root| {
            let root = mask.middle(root);
            let out = (on[0] - root[0]).hypot(on[1] - root[1]);
            own.max(through(root).0 - DROOP * out)
        })
    };
    // They are too thin to be plain rectangles.
    let picture = Picture {
        plain: false,
        ..*picture
    };
    for (turned, cut) in [false, true].into_iter().zip(LEAVES) {
        picture.cut(mesh, &tips, cut, turned, &|on| picture.place(on, tip(on)));
    }
}

#[cfg(test)]
mod tests {
    use super::super::{mesh, tests::front};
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
        // Bare branches over a trunk as thick as a small head of leaves.
        let bare = |x: f32, y: f32| star(x, y) || (x - 50.0).hypot(y - 70.0) < 20.0;
        assert_eq!(tree(&frame((100, 100), (50, 75), bare)), Form::Rooted);
    }

    #[test]
    fn a_standing_stone_has_the_same_carving_on_its_back() {
        // A slab 30 wide and 60 tall, whose top shows as 10 rows.
        let slab = frame((30, 40), (15, 40), |_, _| true);
        let made = mesh(Form::Stones, &slab, None, 60.0);
        let north = made.corners.iter().map(|c| c.at[2]);
        let north = north.fold(f32::MAX, f32::min);
        let mut wall = made
            .corners
            .iter()
            .filter(|c| c.at[2] < north + 1.0 && (10.0..50.0).contains(&c.at[1]))
            // Its corners are cut off.
            .filter(|c| (11.0..19.0).contains(&c.on[0]))
            .peekable();
        assert!(wall.peek().is_some());
        for corner in wall {
            let front = 40.0 - corner.at[1] / 2.0;
            assert!((corner.on[1] - front).abs() < 3.0, "{corner:?} {front}");
        }
    }

    #[test]
    fn a_standing_tree_is_as_tall_as_the_game_says() {
        let pole = frame((10, 50), (5, 50), |_, _| true);
        for height in [60.0, 100.0] {
            let made = mesh(Form::Slim, &pole, None, height);
            let tall = front(&made);
            assert!((0.0..5.0).contains(&(tall - height)), "{tall}");
        }
    }
}
