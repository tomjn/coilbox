//! A flat picture as something that stands up, such as a tree or a strand of kelp
//! (#6496). It has a card for each side it can be seen from, and each card shows on
//! one side only.
//!
//! The first faces south and has the picture as TA shows it. A card that ran from
//! north to south would show a camera in the south its edge: a thin pale line down
//! the middle of a crown, or a spike above it (#6575, #6586). So the two for the east
//! and the west are turned, with their backs to the south.
//!
//! The one for the south would show its own edge to the east and the west. TA's camera
//! sees the same picture wherever on its line of sight a pixel is, so this card is
//! made of upright strips, each with its outer end nearer to that camera. They turn
//! their backs to a camera in the east or the west. The card for the north is bent in
//! the middle to do the same.

use super::cut::{CLEAR, COARSE};
use super::{Corner, Mask, Mesh, Picture};

/// How far the cards for the east and the west are turned, in degrees. A camera up to
/// 37 degrees round from the south sees neither, as [`LEVEL`] tilts them a little.
const TURN: f32 = 42.0;

/// Turned, a card would seem to slope to a camera in the east that looks down on it.
/// So it is this much higher for each elmo nearer to there.
const LEVEL: f32 = 0.8;

/// How far to the north each half of the card for the north goes, for each elmo out
/// from the middle.
const BEND: f32 = 0.36;

/// The most strips that the card for the south has and the least that each is wide,
/// how far each goes on behind the one further in so that no gap shows between them,
/// and how much nearer it gets for each pixel out. All are in pixels of the picture.
const STRIPS: usize = 12;
const NARROWEST: usize = 4;
const BEHIND: usize = 14;
const NEARER: f32 = 0.25;

/// How far from the trunk the cards can cross, as a part of the width of the
/// picture, and how many pixels taller a column has to be for each pixel that it
/// is away.
const ASIDE: f32 = 0.35;
const WORTH: f32 = 0.5;

/// How far to the east and to the south a place `along` the card for the east is, or
/// with -1 for `east` the one for the west.
pub(super) fn turned(east: f32, along: f32) -> [f32; 2] {
    let (sin, cos) = TURN.to_radians().sin_cos();
    [east * along * sin, along * cos]
}

/// The most that any card goes above the height that `stand` gives, for something
/// `wide` pixels across.
pub(super) fn above(wide: f32) -> f32 {
    let strip = (wide / STRIPS as f32).max(BEHIND as f32);
    (LEVEL * TURN.to_radians().sin() * wide).max(2.0 * NEARER * strip)
}

/// Adds the part `mine` of the picture on its cards. `stand` says how high a row of
/// the picture is and how far south, for the cards that cross at the column `middle`.
/// The first card shows each row at just its height, wherever that is.
pub(super) fn cards(
    picture: &Picture,
    mesh: &mut Mesh,
    mine: &Mask,
    middle: f32,
    stand: &dyn Fn(f32) -> [f32; 2],
) {
    let crossing = middle - picture.anchor[0];
    let part = |of: &dyn Fn(usize) -> bool| Mask {
        drawn: (0..mine.drawn.len())
            .map(|at| mine.drawn[at] && of(at % mine.width))
            .collect(),
        ..*mine
    };
    let [left, _, right, _] = mine.edges().map(|at| at as usize);
    let centre = (middle.round().max(0.0) as usize).clamp(left, right);
    let wide = ((right - left) / STRIPS).max(NARROWEST);
    // The part of each strip that shows starts at the plane that `stand` gives.
    let west = (left..centre).rev().step_by(wide).map(|last| {
        let from = (last + 1).saturating_sub(wide);
        (from..(last + 1 + BEHIND).min(centre), last + 1, -1.0)
    });
    let east = (centre..right).step_by(wide).map(|first| {
        let from = first.saturating_sub(BEHIND).max(centre);
        (from..first + wide, first, 1.0)
    });
    for (strip, start, out) in west.chain(east) {
        mesh.cut(&part(&|x| strip.contains(&x)), CLEAR, false, &|on| {
            let nearer = NEARER * out * (on[0] - start as f32);
            picture.place(on, (stand(on[1])[0] + 2.0 * nearer).max(0.0))
        });
    }
    for east in [1.0, -1.0] {
        mesh.cut(mine, COARSE, false, &|on| {
            let ([up, south], [x, z]) = (stand(on[1]), turned(east, east * (middle - on[0])));
            Corner {
                at: [crossing + x, up + LEVEL * east * x, south + z],
                on,
            }
        });
    }
    for west in [true, false] {
        mesh.cut(&part(&|x| (x < centre) == west), COARSE, true, &|on| {
            let [up, south] = stand(on[1]);
            Corner {
                at: [
                    on[0] - picture.anchor[0],
                    up,
                    south - BEND * (on[0] - centre as f32).abs(),
                ],
                on,
            }
        });
    }
}

/// Where something flat has each row of the picture, if it stands at the row `foot`
/// and is as tall as `lean` times what would show as its height if it stood straight.
/// The rest leans back to the north.
pub(super) fn leaning(picture: &Picture, foot: f32, lean: f32) -> impl Fn(f32) -> [f32; 2] {
    let anchor = picture.anchor[1];
    move |row| {
        let up = (2.0 * lean * (foot - row)).max(0.0);
        [up, up / 2.0 + row - anchor]
    }
}

/// All of the picture on one card that leans, to compare its shadow with TA's.
pub(super) fn flat(picture: &Picture, lean: f32) -> Mesh {
    let [left, top, right, bottom] = picture.mask.edges();
    let stand = leaning(picture, bottom, lean);
    let mut mesh = Mesh::default();
    let corners = [[left, top], [left, bottom], [right, bottom], [right, top]];
    mesh.face(&corners.map(|on| picture.place(on, stand(on[1])[0])));
    mesh
}

/// A tree whose cards cross near its trunk.
pub(super) fn tree(picture: &Picture, mesh: &mut Mesh, lean: f32) {
    let mask = picture.mask;
    let [left, _, right, bottom] = mask.edges();
    // Where the first card is seen edge on, its top is that of the tallest column.
    let trunk = picture.anchor[0].clamp(left, right);
    let away = |x: usize| (x as f32 - trunk).abs();
    let middle = (left as usize..right as usize)
        .filter(|&x| away(x) <= ASIDE * (right - left))
        .filter_map(|x| Some((mask.column(x)?.0 as f32 + WORTH * away(x), x as f32)))
        .min_by(|a, b| a.0.total_cmp(&b.0))
        .map_or(trunk.round(), |(_, x)| x);
    cards(picture, mesh, mask, middle, &leaning(picture, bottom, lean));
}
