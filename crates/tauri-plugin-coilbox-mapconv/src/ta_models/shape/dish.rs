//! The radar dishes of TA's metal world (#6496), which it shows from three sides.
//! Each is a thin plate with an antenna, on a stand.
//!
//! A round plate is an ellipse on the picture, and the ellipse's size and slant
//! say how far the plate leans and which way. The three were measured by
//! themselves and all give a plate about 51 in radius.

use coilbox_ta::Frame;

use super::{through_levels, Back, Level, Mask, Mesh, Picture, CELLS};
use crate::ta_place::FeatureDef;

/// How far the plate's middle is above the ground, which puts the plates of all
/// three straight above their stands.
const UP: f32 = 86.0;

/// Half how thick the plate and the antenna are.
const THICK: f32 = 1.0;

/// How far it is out from the middle of the stand at some heights. The stand is
/// the same in all three, and is hidden behind the plate above about 50.
const STAND: [(f32, f32); 5] = [
    (0.0, 38.0),
    (12.0, 38.0),
    (24.0, 26.0),
    (50.0, 26.0),
    (80.0, 10.0),
];

/// What was measured on a picture, in pixels.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Dish {
    sequence: &'static str,
    size: (usize, usize),
    middle: [f32; 2],
    /// Half the ellipse's length and half its width.
    long: f32,
    wide: f32,
    /// How far its length is turned clockwise from level.
    turn: f32,
    /// The far end of the antenna, which goes out from the plate's middle.
    tip: [f32; 2],
    /// A pixel of the stand's dark drum, for the part that the plate hides.
    plain: [f32; 2],
}

/// TA has a fourth, seen from the side, which is a solid like any building.
pub(super) const DISHES: [Dish; 3] = [
    Dish {
        sequence: "tower01",
        size: (101, 139),
        middle: [58.3, 52.1],
        long: 55.2,
        wide: 36.8,
        turn: 1.028,
        tip: [0.0, 90.0],
        plain: [44.5, 103.5],
    },
    Dish {
        sequence: "tower13",
        size: (165, 139),
        middle: [45.3, 53.0],
        long: 54.8,
        wide: 36.0,
        turn: -1.185,
        tip: [114.5, 77.5],
        plain: [60.5, 104.5],
    },
    Dish {
        sequence: "tower14",
        size: (97, 151),
        middle: [50.8, 75.1],
        long: 52.6,
        wide: 20.2,
        turn: -0.593,
        tip: [0.0, 0.0],
        plain: [50.5, 108.5],
    },
];

impl Dish {
    /// The one that `picture` is, unless the player's game has another picture in
    /// its place.
    pub fn of(def: &FeatureDef, picture: &Frame) -> Option<Self> {
        DISHES.into_iter().find(|dish| {
            def.seqname.eq_ignore_ascii_case(dish.sequence)
                && dish.size == (picture.width, picture.height)
        })
    }

    #[cfg(test)]
    pub(super) fn size(&self) -> (usize, usize) {
        self.size
    }

    /// How far out `on` is from the plate's middle, where its edge is 1.
    pub(super) fn out(&self, on: [f32; 2]) -> f32 {
        let [x, y] = [0, 1].map(|n| on[n] - self.middle[n]);
        let (sin, cos) = self.turn.sin_cos();
        ((x * cos + y * sin) / self.long).hypot((y * cos - x * sin) / self.wide)
    }

    /// How far `on` is along the antenna from the plate's middle, and from its line.
    pub(super) fn along(&self, on: [f32; 2]) -> [f32; 2] {
        let [x, y] = [0, 1].map(|n| on[n] - self.middle[n]);
        let [u, v] = [0, 1].map(|n| self.tip[n] - self.middle[n]);
        let long = u.hypot(v);
        [(x * u + y * v) / long, (x * v - y * u).abs() / long]
    }

    /// How much higher the plate is for each pixel across and down the picture,
    /// and the antenna for each pixel along it.
    fn slopes(&self) -> ([f32; 2], f32) {
        // A place on the plate `x` across and `y` down the picture from its middle
        // is `x`, `a x + b y` and `y + (a x + b y) / 2` east, up and south of it. The
        // edge is as far away all round, which has two answers: the plate faces
        // the antenna's way or straight away from it.
        let (sin, cos) = self.turn.sin_cos();
        let [long, wide] = [self.long, self.wide].map(|half| 1.0 / (half * half));
        let across = cos * cos * long + sin * sin * wide;
        let down = sin * sin * long + cos * cos * wide;
        let both = cos * sin * (long - wide);
        let (whole, sum) = (across * down - both * both, 0.8 * across + down);
        let radius = (sum + (sum * sum - 3.2 * whole).sqrt()) / (2.0 * whole);
        let a = ((radius * across - 1.0) / 1.25).sqrt();
        let c = radius * both / (1.25 * a);
        let [u, v] = [0, 1].map(|n| self.tip[n] - self.middle[n]);
        let way = if -a * u - 1.25 * c * v > 0.0 {
            1.0
        } else {
            -1.0
        };
        let (a, c) = (way * a, way * c);
        // Straight out from the plate is `-a`, `1 + b / 2` and `-b`.
        let rise = (0.8 + c / 2.0) / a.hypot(1.25 * c);
        ([a, c - 0.4], rise)
    }

    pub(super) fn mesh(&self, picture: &Picture, mesh: &mut Mesh) {
        /// How far the antenna's rods are from its line, and how much of that is
        /// taken where the plate is behind them.
        const RODS: f32 = 5.0;
        const ROD: f32 = 1.5;
        /// The picture's outline is not quite an ellipse.
        const EDGE: f32 = 1.04;
        let whole = picture.mask;
        let on = |at: usize| [at % whole.width, at / whole.width].map(|at| at as f32 + 0.5);
        let part = |of: &dyn Fn([f32; 2]) -> bool| Mask {
            drawn: (0..whole.drawn.len())
                .map(|at| whole.drawn[at] && of(on(at)))
                .collect(),
            ..*whole
        };
        let end = self.along(self.tip)[0] + 1.0;
        let is_rod = |on: [f32; 2]| {
            let [along, away] = self.along(on);
            self.out(on) > EDGE && (0.0..end).contains(&along) && away < RODS
        };
        // The rest is in two parts at least: the stand, and what sticks out
        // behind the plate.
        let rest = part(&|on| self.out(on) > EDGE && !is_rod(on));
        let (parts, _) = rest.parts(12);
        let foot = rest.drawn.iter().rposition(|&drawn| drawn);
        let foot = foot.and_then(|at| parts[at]);
        let behind = |on: [f32; 2]| {
            let own = parts[whole.at(on)];
            own.is_some() && own != foot && self.out(on) < 1.5
        };
        let plate = part(&|on| self.out(on) <= EDGE || behind(on));
        let stand = part(&|on| self.out(on) > EDGE && !is_rod(on) && !behind(on));
        let antenna = part(&|on| {
            let [along, away] = self.along(on);
            is_rod(on) || (along >= 0.0 && away < ROD && self.out(on) <= EDGE)
        });

        let ([a, b], rise) = self.slopes();
        let thin = |height: f32| (height + THICK, height - THICK);
        let level = |[x, y]: [f32; 2]| UP + a * (x - self.middle[0]) + b * (y - self.middle[1]);
        picture.wrap(mesh, &plate, Back::Same, CELLS, &|on| thin(level(on)));
        picture.wrap(mesh, &antenna, Back::Same, CELLS, &|on| {
            thin(UP + THICK + rise * self.along(on)[0])
        });

        let levels: Vec<Level> = STAND
            .windows(2)
            .flat_map(|ends| {
                let ((low, from), (high, to)) = (ends[0], ends[1]);
                (low as usize..high as usize).step_by(2).map(move |up| {
                    let part = (up as f32 - low) / (high - low);
                    (up as f32, from + (to - from) * part)
                })
            })
            .map(|(height, half)| Level {
                height,
                middle: picture.anchor[0],
                half,
                south: half,
                north: half,
            })
            .collect();
        picture.wrap(mesh, &stand, Back::Inside, CELLS, &|on| {
            through_levels(&levels, picture.anchor, 2, on)
        });
        let from = mesh.corners.len();
        picture.hidden(mesh, &stand, whole, &levels, Some(self.plain));
        // The plate leans lower than the top of the stand, which would come through
        // it. Each corner goes down along the camera's line of sight, so TA's
        // camera sees no change.
        for corner in &mut mesh.corners[from..] {
            let [x, up, z] = corner.at;
            let on = [x + picture.anchor[0], z - up / 2.0 + picture.anchor[1]];
            if self.out(on) <= EDGE {
                let under = up.min(level(on) - 2.0 * THICK).max(0.0);
                corner.at = picture.place(on, under).at;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_three_pictures_are_of_one_round_plate_that_faces_its_antenna() {
        for dish in DISHES {
            let ([a, b], rise) = dish.slopes();
            // A place on the plate or on its antenna, from the plate's middle.
            let place = |[x, y]: [f32; 2], up: f32| [x, up, y + up / 2.0];
            let long = |at: [f32; 3]| at.iter().map(|n| n * n).sum::<f32>().sqrt();
            let (sin, cos) = dish.turn.sin_cos();
            let [u, v] = [0, 1].map(|n| dish.tip[n] - dish.middle[n]);
            let away = u.hypot(v);
            let antenna = place([u, v], rise * away);
            assert!(antenna[1] > 0.0, "{dish:?}");
            for n in 0..16 {
                let (up, along) = (std::f32::consts::TAU * n as f32 / 16.0).sin_cos();
                let (along, up) = (along * dish.long, up * dish.wide);
                let [x, y] = [along * cos - up * sin, along * sin + up * cos];
                let edge = place([x, y], a * x + b * y);
                assert!((long(edge) - 50.75).abs() < 1.0, "{dish:?} {}", long(edge));
                // The antenna as it was drawn is within some 20 degrees of straight out.
                let turned = (0..3).map(|n| edge[n] * antenna[n]).sum::<f32>()
                    / (long(edge) * long(antenna));
                assert!(turned.abs() < 0.35, "{dish:?} {turned}");
            }
        }
    }

    #[test]
    fn the_stand_does_not_come_through_the_plate() {
        for dish in DISHES {
            let (width, height) = dish.size;
            let mask = Mask {
                width,
                height,
                drawn: (0..width * height)
                    .map(|at| [at % width, at / width].map(|at| at as f32 + 0.5))
                    .map(|[x, y]| {
                        let stand = (x - 50.0).abs() < 38.0 && y > 85.0 && y < 135.0;
                        dish.out([x, y]) < 1.0 || stand
                    })
                    .collect(),
            };
            let anchor = [50.0, 100.0];
            let picture = Picture {
                mask: &mask,
                anchor,
                plain: false,
            };
            let mut mesh = Mesh::default();
            dish.mesh(&picture, &mut mesh);
            let ([a, b], _) = dish.slopes();
            for corner in &mesh.corners {
                let [x, up, z] = corner.at;
                let on = [x + anchor[0], z - up / 2.0 + anchor[1]];
                // The antenna starts inside the plate.
                if dish.out(on) > 0.85 || dish.along(on)[1] < 8.0 {
                    continue;
                }
                let plate = UP + a * (on[0] - dish.middle[0]) + b * (on[1] - dish.middle[1]);
                let above = up - plate;
                assert!(
                    (above.abs() - THICK).abs() < 0.01 || above < -THICK,
                    "{dish:?} {on:?} {above}"
                );
            }
        }
    }
}
