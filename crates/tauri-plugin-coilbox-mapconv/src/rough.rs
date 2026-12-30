//! How a rough material lies on the ground (issue #7483), which Rock and Soil are. On steep
//! ground its picture is laid on from the side, so that it is not pulled into strips, and layers
//! of stone run along the slope. Where a rule of automatic ground lays it, its edge goes in and
//! out, and what is above a cliff lies on its ledges too.
//!
//! `src/mapconv/roughGround.ts` has the same for the 3D view, and `shared/ground-materials.json`
//! tests both. All of it goes by the place on the map and the height there, in elmos.

use crate::splat::{hash, smooth, smoothstep, unit};

/// The number of this rule. Raise it when ground would be drawn another way than before, so that
/// what was drawn by an earlier one is drawn again.
pub(crate) const RULE: u32 = 3;

/// Noise from 0 to 1, whose shapes are about `side` elmos wide.
pub(crate) fn noise(x: f64, z: f64, side: f64, seed: u32) -> f64 {
    let (x, z) = (x / side, z / side);
    let (column, row) = (x.floor(), z.floor());
    let (across, down) = (smooth(x - column), smooth(z - row));
    let at = |i: i64, j: i64| unit(hash(column as i64 + i, row as i64 + j, seed));
    let north = at(0, 0) + (at(1, 0) - at(0, 0)) * across;
    let south = at(0, 1) + (at(1, 1) - at(0, 1)) * across;
    north + (south - north) * down
}

/// The elmos between two places where one layer can end and the next start, and how many of
/// those have no layer that ends.
const THICK: f64 = 27.0;
const WHOLE: f64 = 0.4;
/// The most of them that one layer goes over.
const MOST: usize = 4;
/// How high a thin bed in a layer is.
const BED: f64 = 9.0;
/// The sides of the blocks that the layers are broken into, and how far those have slipped.
const BLOCK: f64 = 190.0;
const SLIP: f64 = 40.0;

/// A place in the layers of stone.
pub(crate) struct Layer {
    /// The elmos down to the foot of the layer, and up to its top.
    pub below: f64,
    pub above: f64,
    /// How many elmos of its top are a ledge.
    pub wide: f64,
    /// How much of that ledge there is, from 0 to 1.
    pub ledge: f64,
    /// How light the stone is, from 0 to 1.
    pub own: f64,
    /// From 0 at the side of its block to 1 further in.
    pub inside: f64,
}

pub(crate) fn layer(x: f64, z: f64, height: f64) -> Layer {
    let near = noise(x, z, 37.0, 12) - 0.5;
    let push = 90.0 * (noise(x, z, 83.0, 13) - 0.5);
    let rag = 34.0 * near + 9.0 * noise(x, z, 9.0, 19);
    let (across, down) = ((x + push + rag) / BLOCK, (z - push + rag) / BLOCK);
    let slip = unit(hash(across.floor() as i64, down.floor() as i64, 14));
    // A ledge gets thin before it ends at the next block.
    let side = |at: f64| (at - at.floor()).min(at.ceil() - at);
    let inside = smoothstep(0.02, 0.17, side(across).min(side(down)));
    // They dip to one side of the map, and bend.
    let bent = height
        + 0.09 * x
        + 0.05 * z
        + 100.0 * (noise(x, z, 310.0, 11) - 0.5)
        + 9.0 * near
        + SLIP * slip;
    let at = bent / THICK;
    // Where the layer that starts at a number does so, and whether there is one.
    let foot = |n: i64| n as f64 + 0.8 * (unit(hash(n, 0, 15)) - 0.5);
    let is_foot = |n: i64| unit(hash(n, 1, 15)) >= WHOLE;
    let mut first = at.floor() as i64 + 1;
    if at < foot(first) {
        first -= 1;
    }
    if at < foot(first) {
        first -= 1;
    }
    let mut last = first + 1;
    for _ in 1..MOST {
        first -= i64::from(!is_foot(first));
        last += i64::from(!is_foot(last));
    }
    let ledge = noise(x + 71.0 * (last & 63) as f64, z, 88.0, 17);
    let bed = ((bent + 5.0 * near) / BED).floor() as i64;
    Layer {
        below: (at - foot(first)) * THICK,
        above: (foot(last) - at) * THICK,
        wide: 4.0 + 13.0 * unit(hash(last, 2, 15)),
        ledge: smoothstep(0.38, 0.62, ledge) * inside,
        inside,
        own: 0.6 * unit(hash(first, 0, 16)) + 0.4 * unit(hash(bed, 0, 18)),
    }
}

/// How steep ground is for the layers to show, at a slope in elmos up for each elmo.
pub(crate) fn steep(slope: f64) -> f64 {
    smoothstep(0.5, 0.9, slope)
}

/// What the layers make of a colour, where 1 leaves it.
pub(crate) fn shade(layer: &Layer) -> f64 {
    let lip = (1.0 - smoothstep(0.5 * layer.wide, layer.wide, layer.above)) * layer.ledge;
    let foot = (1.0 - smoothstep(0.0, 11.0, layer.below)) * (0.3 + 0.7 * layer.ledge);
    0.8 + 0.4 * layer.own + 0.18 * lip - 0.26 * foot
}

/// How much of what lies above a cliff is on its ledges.
pub(crate) fn dust(layer: &Layer, x: f64, z: f64, slope: f64) -> f64 {
    let on = 1.0 - smoothstep(0.45 * layer.wide, 0.8 * layer.wide, layer.above);
    let here = smoothstep(0.35, 0.6, noise(x, z, 21.0, 26));
    0.9 * on * layer.ledge * here * (1.0 - smoothstep(1.2, 2.2, slope))
}

/// How far the ground stands out by the layers, in elmos.
pub(crate) fn relief(layer: &Layer) -> f64 {
    let face = smoothstep(0.0, 14.0, layer.below);
    let ledge = 1.0 - smoothstep(0.0, layer.wide, layer.above);
    (2.5 * layer.inside + 7.0 * layer.ledge) * (face - ledge)
}

/// How much of a slope that starts at `from` degrees and is whole at `to` there is, at `angle`.
pub(crate) fn slope_amount((from, to): (f64, f64), angle: f64, x: f64, z: f64) -> f64 {
    let bays = 0.65 * noise(x, z, 110.0, 21) + 0.35 * noise(x, z, 27.0, 22) - 0.5;
    smoothstep(from, to.max(from + 0.01), angle + 16.0 * bays)
}

/// The least that a shore goes up, in elmos, for one that ends at the water.
const LOWEST: f64 = 0.001;

/// How much of a shore there is that ends `top` elmos above the water. `near` is how close the
/// waterline is, from 0 to 1, and `gaps` about how much of the shore is not there at all.
pub(crate) fn shore_amount(
    (near, height): (f64, f64),
    (top, gaps): (f64, f64),
    x: f64,
    z: f64,
) -> f64 {
    let bays = 1.7 * noise(x, z, 190.0, 23);
    let small = 0.6 * noise(x, z, 41.0, 24) + 0.3 * noise(x, z, 11.0, 25);
    let wide = (top * (bays + small - 0.75).clamp(0.05, 1.0)).max(LOWEST);
    let there = if gaps > 0.0 {
        let own = 0.6 * noise(x, z, 95.0, 27) + 0.25 * noise(x, z, 29.0, 28);
        let own = own + 0.15 * noise(x, z, 9.0, 29);
        let from = 0.25 + 0.5 * gaps;
        smoothstep(from - 0.07, from + 0.07, own)
    } else {
        1.0
    };
    near * there * (1.0 - smoothstep(0.3 * wide, wide, height))
}

/// What a material with tones multiplies its colour by at a place: something between the first
/// and the second, and the third on slopes that are too gentle for rock. The first is for low
/// ground and the second for high, and noise mixes them in patches many units wide.
pub(crate) fn tone(tones: &[[f64; 3]; 3], x: f64, z: f64, height: f64, slope: f64) -> [f64; 3] {
    let large = noise(x, z, 640.0, 31);
    let small = noise(x, z, 170.0, 32);
    let fine = noise(x, z, 48.0, 33);
    let patches = 0.55 * large + 0.3 * small + 0.15 * fine;
    let up = smoothstep(20.0, 260.0, height) - 0.3;
    let light = smoothstep(0.28, 0.72, patches + 0.25 * up);
    let bare = smoothstep(0.3, 0.52, slope + 0.5 * (0.6 * small + 0.4 * fine - 0.5));
    std::array::from_fn(|n| {
        let [low, high, steep] = tones.map(|tone| tone[n]);
        let flat = low + (high - low) * light;
        flat + (steep - flat) * 0.75 * bare
    })
}

/// How much of a picture is laid on from the side at a slope.
pub(crate) fn from_side(slope: f64) -> f64 {
    smoothstep(0.75, 1.15, slope)
}

/// How much of what is laid on from the side is so from the east or the west. The rest is from
/// the north or the south.
pub(crate) fn from_east(east: f64, south: f64) -> f64 {
    let (east, south) = (east * east, south * south);
    smoothstep(0.35, 0.65, east / (east + south).max(1e-6))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Reads the numbers of each case under `name`, the last of which is what `own` answers.
    fn agrees(name: &str, own: impl Fn(&[f64]) -> f64) {
        let shared: serde_json::Value =
            serde_json::from_str(include_str!("../../../shared/ground-materials.json")).unwrap();
        let cases: Vec<Vec<f64>> = serde_json::from_value(shared[name]["cases"].clone()).unwrap();
        assert!(!cases.is_empty());
        for case in cases {
            let (wanted, given) = case.split_last().unwrap();
            let own = own(given);
            assert!((own - wanted).abs() < 1e-8, "{name} {case:?} {own}");
        }
    }

    #[test]
    fn the_rules_are_those_of_the_3d_view() {
        agrees("roughNoise", |n| noise(n[0], n[1], n[2], n[3] as u32));
        agrees("roughSlope", |n| {
            slope_amount((n[0], n[1]), n[2], n[3], n[4])
        });
        agrees("roughShore", |n| {
            shore_amount((n[0], n[1]), (n[2], n[3]), n[4], n[5])
        });
    }
}
