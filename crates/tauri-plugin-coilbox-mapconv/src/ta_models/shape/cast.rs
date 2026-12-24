//! Chooses between shapes by the shadow that TA painted for a thing (#6571,
//! #6573). From TA's camera all of them are the same picture, but the engine
//! casts a different shadow for each.

use coilbox_ta::Frame;

use super::{Mesh, Picture};

/// How far the import's sun throws a shadow to the east and to the north for each
/// elmo of height, which is as far as TA painted them. `LIGHT` in
/// `src/mapconv/taProject.ts` sets the same sun.
pub const SUN: [f32; 2] = [0.4, 0.3];

/// The mesh that `make` makes of the one of `choices` whose shadow is most like the
/// painted one, or of `usual` where at best less than `least` of the two is the same.
pub(super) fn fitted(
    picture: &Picture,
    shadow: Option<&Frame>,
    choices: impl Iterator<Item = f32>,
    (usual, least): (f32, f32),
    make: &dyn Fn(f32) -> Mesh,
) -> Mesh {
    shadow
        .and_then(|shadow| {
            choices
                .map(make)
                .map(|mesh| (alike(&mesh, picture, shadow), mesh))
                .max_by(|(a, _), (b, _)| a.total_cmp(b))
        })
        .filter(|(like, _)| *like >= least)
        .map_or_else(|| make(usual), |(_, mesh)| mesh)
}

/// How much of the painted shadow and of the one that `mesh` casts is in both, up to
/// 1. It leaves out what the picture covers, as TA cut that away from most shadows.
fn alike(mesh: &Mesh, picture: &Picture, shadow: &Frame) -> f32 {
    let [left, top] = [0, 1].map(|n| picture.anchor[n] as i32);
    let painted = |x: i32, y: i32| {
        let (x, y) = (x - left + shadow.anchor.0, y - top + shadow.anchor.1);
        (0..shadow.width as i32).contains(&x)
            && (0..shadow.height as i32).contains(&y)
            && shadow.pixels[y as usize * shadow.width + x as usize].is_some()
    };
    // Where each corner's shadow falls, in the picture's pixels.
    let falls: Vec<[f32; 2]> = mesh
        .corners
        .iter()
        .map(|corner| {
            let [x, y, z] = corner.at;
            [
                x + SUN[0] * y + picture.anchor[0],
                z - SUN[1] * y + picture.anchor[1],
            ]
        })
        .collect();
    // From the first to past the last pixel that either can reach, each way.
    let reach = |n: usize, from: i32, side: usize| {
        let own = falls.iter().map(|at| at[n]);
        let low = own.clone().fold(f32::MAX, f32::min).floor() as i32;
        let high = own.fold(f32::MIN, f32::max).ceil() as i32;
        low.min(from)..high.max(from + side as i32)
    };
    let across = reach(0, left - shadow.anchor.0, shadow.width);
    let down = reach(1, top - shadow.anchor.1, shadow.height);
    let width = across.len();
    let number = |x: i32, y: i32| (y - down.start) as usize * width + (x - across.start) as usize;

    let mut cast = vec![false; width * down.len()];
    for face in mesh.indices.as_chunks::<3>().0 {
        let [a, b, c] = face.map(|n| falls[n as usize]);
        let side = |p: [f32; 2], q: [f32; 2], r: [f32; 2]| {
            (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
        };
        let area = side(a, b, c);
        if area.abs() < 1e-3 {
            continue;
        }
        let ends = |n: usize| {
            let low = a[n].min(b[n]).min(c[n]).floor() as i32;
            low..a[n].max(b[n]).max(c[n]).ceil() as i32
        };
        for (x, y) in ends(1).flat_map(|y| ends(0).map(move |x| (x, y))) {
            let here = [x as f32 + 0.5, y as f32 + 0.5];
            let parts = [side(b, c, here), side(c, a, here), side(a, b, here)];
            let parts = parts.map(|part| part / area);
            if parts.iter().any(|&part| part < 0.0) {
                continue;
            }
            let on = [0, 1].map(|n| {
                let along = |part: usize| mesh.corners[face[part] as usize].on[n] * parts[part];
                (0..3).map(along).sum::<f32>().floor() as i32
            });
            cast[number(x, y)] |= picture.mask.get(on[0], on[1]);
        }
    }
    let (mut both, mut either) = (0, 0);
    for (x, y) in down
        .clone()
        .flat_map(|y| across.clone().map(move |x| (x, y)))
    {
        if picture.mask.get(x, y) {
            continue;
        }
        let (cast, painted) = (cast[number(x, y)], painted(x, y));
        both += usize::from(cast && painted);
        either += usize::from(cast || painted);
    }
    both as f32 / either.max(1) as f32
}
