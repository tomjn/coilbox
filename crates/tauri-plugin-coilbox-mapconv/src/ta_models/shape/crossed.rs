//! A tree as two cards that cross (#6496). The first faces south and has the whole
//! picture. The second runs from north to south, so that the tree is not a board
//! from the side.
//!
//! From the south the second card shows only its edge. The south end of a level
//! line on it shows lower than the north end, so a deep card with straight sides
//! hangs out below the tree and sticks up above it, as a thin spike (#6575). This
//! one is less deep, tilts towards the camera, and is cut to what the first card
//! has where they cross.

use super::{Corner, Mask, Mesh, Picture};

/// How deep the second card is, as a part of the width of the picture.
const DEEP: f32 = 0.6;

/// How much higher the second card is for each elmo further south.
const TILT: f32 = 0.7;

/// How wide the strips of the second card are, in pixels. Each has its own cut.
const STRIP: usize = 4;

/// The lowest and the steepest camera that sees no spike, in degrees above the
/// ground. TA's own is at 63.
const CAMERAS: [f32; 2] = [35.0, 70.0];

/// How far from the trunk the cards can cross, as a part of the width of the
/// picture, and how many pixels taller a column has to be for each pixel that it
/// is away.
const ASIDE: f32 = 0.25;
const WORTH: f32 = 1.0;

/// The first and past the last drawn row at and beside the column `x`.
fn span(mask: &Mask, x: usize) -> Option<(f32, f32)> {
    let near = x.saturating_sub(2)..(x + 3).min(mask.width);
    let ends = near.filter_map(|x| mask.column(x));
    ends.map(|(first, last)| (first as f32, last as f32 + 1.0))
        .reduce(|a, b| (a.0.min(b.0), a.1.max(b.1)))
}

/// A tree that is as tall as `lean` times what would show as the picture's height if
/// it stood straight. The rest leans back to the north.
pub(super) fn tree(picture: &Picture, mesh: &mut Mesh, lean: f32) {
    let mask = picture.mask;
    let [left, top, right, bottom] = mask.edges();
    let height = |y: f32| 2.0 * lean * (bottom - y);
    mesh.face(
        &[[left, top], [left, bottom], [right, bottom], [right, top]]
            .map(|on| picture.place(on, height(on[1]))),
        true,
    );

    // Many crowns have a dip above the trunk, so the cards cross at the tallest
    // column near it.
    let trunk = picture.anchor[0].clamp(left, right);
    let away = |x: usize| (x as f32 + 0.5 - trunk).abs();
    let columns = (left as usize..right as usize).filter(|&x| away(x) <= ASIDE * (right - left));
    let tallest = columns
        .filter_map(|x| Some((x, span(mask, x)?)))
        .map(|(x, (first, end))| (end - first - WORTH * away(x), x as f32 + 0.5, first, end))
        .max_by(|a, b| a.0.total_cmp(&b.0));
    let Some((_, middle, first, end)) = tallest else {
        return;
    };
    // The rows that show between the ends of that column from every camera, on the
    // line `south` of the crossing.
    let rows = |south: f32| {
        CAMERAS.iter().fold((top, bottom), |(from, to), down| {
            let (sin, cos) = down.to_radians().sin_cos();
            let row = (1.0 - lean) * sin + 2.0 * lean * cos;
            let lower = south * (sin - TILT * cos) / row;
            (from.max(first - lower), to.min(end - lower))
        })
    };
    let south = |x: f32| DEEP * (x - middle);
    let place = |on: [f32; 2]| {
        let up = height(on[1]);
        Corner {
            at: [
                middle - picture.anchor[0],
                (up + TILT * south(on[0])).max(0.0),
                picture.place(on, up).at[2] + south(on[0]),
            ],
            on,
        }
    };
    strips(mesh, [left, right], &|x| rows(south(x)), &place);
}

/// The part of a card between two columns of the picture, in strips. `rows` says from
/// which row to which it goes at a column, and `place` where each place on the
/// picture is.
fn strips(
    mesh: &mut Mesh,
    [left, right]: [f32; 2],
    rows: &dyn Fn(f32) -> (f32, f32),
    place: &dyn Fn([f32; 2]) -> Corner,
) {
    for x in (left as usize..right as usize).step_by(STRIP) {
        let ends = [x as f32, ((x + STRIP) as f32).min(right)];
        let [(top, foot), (next_top, next_foot)] = ends.map(rows);
        if top < foot && next_top < next_foot {
            let [from, to] = ends;
            let corners = [[from, top], [from, foot], [to, next_foot], [to, next_top]];
            mesh.face(&corners.map(place), true);
        }
    }
}
