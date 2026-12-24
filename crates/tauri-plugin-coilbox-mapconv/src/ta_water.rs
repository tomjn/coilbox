//! The water of a Total Annihilation map (#6440, #6480). TA has no water of its
//! own to draw: the picture on the floor of a sea is the sea, shallows and all.
//! What it does draw is a tint, on whatever a unit has under water. Recoil's
//! water tints the floor with the rest, so the floor is painted here to come out
//! as TA's art once it is under that tint. `taProject.ts` turns off everything
//! else the engine's water does to it.

use coilbox_tdf::Document;
use serde::{Deserialize, Serialize};

/// The colour TA blends half and half into what is under water, the same on
/// every world. Measured in Open Annihilation from one unit on land and in water.
const TINT: [f32; 3] = [0.0, 28.0, 92.0];
/// How much of what is under water TA's tint covers.
const TINT_COVER: f32 = 0.5;
/// The greys of a dark, a middling and a bright unit, to compare tints with.
const UNITS: [f32; 3] = [60.0, 120.0, 200.0];
/// The least and most of what is under water the engine's surface may cover, in
/// hundredths. Above 20 its `surfaceAlpha` is above 1, by which coilbox's preview
/// knows the floor is painted already.
const COVER: std::ops::RangeInclusive<u32> = 21..=50;
/// What the engine's surface covers whatever its `surfaceAlpha`, and what each 1
/// of that adds (`BumpWaterFS.glsl`).
const COVER_STEP: f32 = 0.1;
/// Elmos of depth over which what `surfaceAlpha` adds comes in. The shader says 3, but
/// it reads the depth buffer as if it ran from -1 to 1. Where the engine has clip
/// control it runs from 0 to 1, which halves every distance. Measured in the
/// engine as 6.
const SURFACE_DEPTH: f32 = 6.0;
/// Elmos of depth over which the engine goes from the light of the ground to
/// `baseColor` (`SMF_SHALLOW_WATER_DEPTH` in `SMFFragProg.glsl`).
const LIGHT_DEPTH: f32 = 10.0;
/// How bright the engine draws a `baseColor` of 1 (`SMF_INTENSITY_MULT`).
const INTENSITY: f32 = 210.0 / 255.0;

/// TA's maps only say how much water hurts where it does. Lava hurts without
/// being told to, by this where its `.ota` has no amount: the value of most of
/// TA's own lava `.ota` files.
const LAVA_DAMAGE: f64 = 100.0;

/// `mapconfig/lava.lua` for a lava map (#6476, #6530). Beyond All Reason draws
/// green acid over water that hurts unless the map ships it, and lava of its own
/// if it does. This puts that lava at the level the game has for none, which every
/// part of it that draws or hurts leaves alone, so what shows is the art on the
/// floor. The gadget beside it turns the engine's water back on, whose tint the art
/// is painted for. `tideRhythm` has to be there, or BAR's lava gadget fails as it
/// starts. Its speed is 0, or the lava would leave that level.
pub const BAR_LAVA: &str = r#"-- Puts away the lava of Beyond All Reason, for the map's own to show. Without
-- this file the game draws acid.
return {
    level = -99999,
    grow = 0,
    damage = 0,
    tideRhythm = { { -99999, 0, 5 * 6000 } },
    tideAmplitude = 0,
    fogEnabled = false,
}
"#;

/// The water of an imported map.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Water {
    /// The average colour of the art under water.
    pub colour: [u8; 3],
    /// What the engine's surface has to add, at full strength.
    pub tint: [f32; 3],
    /// The engine's `baseColor`, the light on the floor. It can be above 1.
    pub base: [f32; 3],
    /// The engine's `surfaceAlpha`.
    pub alpha: f32,
    pub lava: bool,
    /// Damage to a unit in it.
    pub damage: Option<f64>,
}

/// What a map's `.ota` says about its water, and the art found in it so far.
pub struct Sea {
    level: f32,
    lava: bool,
    damage: Option<f64>,
    /// How many pixels under water have each value, for red, green and blue.
    seen: [[u64; 256]; 3],
    pixels: u64,
    deep: bool,
    paint: Paint,
}

/// The water and light that the floor is painted for.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Paint {
    /// How much the surface covers in deep water.
    cover: f32,
    tint: [f32; 3],
    /// The light deep under water, where 1 is that of level ground.
    light: [f32; 3],
}

/// What a picture on the floor of a sea shows.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Shows {
    /// The sea with it, as the game's own art of the floor does. It has TA's tint
    /// already.
    Sea,
    /// A thing as it is on land, for the water to tint.
    Land,
}

impl Paint {
    /// The colour to put on the floor at `depth` for `colour` to be drawn there.
    pub fn put(&self, shows: Shows, depth: f32, colour: [u8; 3]) -> [u8; 3] {
        let cover = cover(self.cover, depth);
        let wanted: [f32; 3] = std::array::from_fn(|channel| {
            let colour = f32::from(colour[channel]);
            let lit = match shows {
                Shows::Sea => (colour - cover * self.tint[channel]) / (1.0 - cover),
                Shows::Land => colour,
            };
            lit / self.light(channel, depth)
        });
        // White is the most the floor can be, and a dark sea leaves little blue
        // light. Cut short, white ore is olive. Darkened as a whole to fit, it is
        // lost in the rock around it. Half way between, it is still pale ore.
        let most = wanted.into_iter().fold(255.0, f32::max);
        let scale = match shows {
            Shows::Sea => 1.0,
            Shows::Land => (255.0 / most).sqrt(),
        };
        wanted.map(|value| (value * scale).round() as u8)
    }

    /// The colour that [`Paint::put`] made `floor` of.
    pub fn shown(&self, shows: Shows, depth: f32, floor: [u8; 3]) -> [u8; 3] {
        let cover = cover(self.cover, depth);
        std::array::from_fn(|channel| {
            let lit = f32::from(floor[channel]) * self.light(channel, depth);
            let shown = match shows {
                Shows::Sea => lit * (1.0 - cover) + cover * self.tint[channel],
                Shows::Land => lit,
            };
            shown.round() as u8
        })
    }

    /// The light on the floor at `depth`, where 1 is that of level ground.
    fn light(&self, channel: usize, depth: f32) -> f32 {
        1.0 + (self.light[channel] - 1.0) * (depth / LIGHT_DEPTH).min(1.0)
    }
}

impl Sea {
    pub fn new(level: u32, ota: Option<&Document>) -> Self {
        let value = |key| {
            let pair = ota?.lookup(&["GlobalHeader", key]).ok().flatten()?;
            Some(pair.value.trim().to_string())
        };
        let flag = |key| value(key).is_some_and(|v| v != "0" && !v.is_empty());
        let amount = value("waterdamage")
            .and_then(|v| v.parse::<f64>().ok())
            .filter(|&v| v > 0.0);
        let lava = flag("lavaworld");
        let damage = if flag("waterdoesdamage") {
            amount
        } else {
            lava.then(|| amount.unwrap_or(LAVA_DAMAGE))
        };
        Self {
            level: level as f32,
            lava,
            damage,
            seen: [[0; 256]; 3],
            pixels: 0,
            deep: false,
            paint: Paint {
                cover: TINT_COVER,
                tint: TINT,
                light: [1.0; 3],
            },
        }
    }

    fn depth(&self, height: f32) -> Option<f32> {
        let depth = self.level - height;
        (self.level > 0.0 && depth >= 0.0).then_some(depth)
    }

    /// Counts the colour of a pixel of ground `height` high, from 0 to 255, if it
    /// is under water. A sea level of 0 is a map with no sea.
    pub fn count(&mut self, height: f32, pixel: [u8; 3]) {
        let Some(depth) = self.depth(height) else {
            return;
        };
        for (seen, value) in self.seen.iter_mut().zip(pixel) {
            seen[usize::from(value)] += 1;
        }
        self.pixels += 1;
        self.deep |= depth > 0.0;
    }

    /// Settles the tint and the light, once every pixel is counted.
    ///
    /// The floor comes first. It can be no darker than black under the tint, and
    /// no brighter than white, because the engine keeps it in 8 bits before it
    /// tints it. So bright blue water and lava cannot take TA's tint, nor can a
    /// black sea. This takes the tint that leaves units nearest to how TA draws
    /// them, of those the art allows.
    ///
    /// The light is what leaves the average colour of the painted floor as it was,
    /// so that the map's own picture and minimap keep TA's colours.
    pub fn settle(&mut self) {
        let dark = [0, 1, 2].map(|channel| self.value_at(channel, 2));
        let bright = [0, 1, 2].map(|channel| self.value_at(channel, 95));
        let (_, cover, tint) = COVER
            .map(|percent| {
                let cover = percent as f32 / 100.0;
                let (off, tint) = nearest_tint(cover, dark, bright);
                (off, cover, tint)
            })
            .min_by(|a, b| a.0.total_cmp(&b.0))
            .expect("there is a cover to try");
        let floor = |value: f32, channel: usize| (value - cover * tint[channel]) / (1.0 - cover);
        let light = [0, 1, 2].map(|channel| {
            let mean = self.mean(channel);
            let even = if mean > 0.0 {
                floor(mean, channel) / mean
            } else {
                1.0
            };
            even.max(floor(bright[channel], channel) / 255.0)
        });
        self.paint = Paint { cover, tint, light };
    }

    /// Paints a pixel of floor `height` high.
    pub fn paint(&self, height: f32, pixel: &mut [u8; 3]) {
        if let Some(depth) = self.depth(height) {
            *pixel = self.paint.put(Shows::Sea, depth, *pixel);
        }
    }

    /// How far from `pixel` the engine draws floor `height` high at best, from 0
    /// to 255, because no paint is darker than black or brighter than white.
    pub fn off(&self, height: f32, pixel: [u8; 3]) -> u8 {
        let Some(depth) = self.depth(height) else {
            return 0;
        };
        let put = self.paint.put(Shows::Sea, depth, pixel);
        let shown = self.paint.shown(Shows::Sea, depth, put);
        let off = shown.into_iter().zip(pixel).map(|(a, b)| a.abs_diff(b));
        off.max().unwrap_or(0)
    }

    /// What the floor is painted for, or `None` for a map with nothing under the
    /// sea level.
    pub fn painted_for(&self) -> Option<&Paint> {
        self.deep.then_some(&self.paint)
    }

    fn mean(&self, channel: usize) -> f32 {
        let sum: u64 = (0..).zip(self.seen[channel]).map(|(v, n)| v * n).sum();
        sum as f32 / self.pixels.max(1) as f32
    }

    /// The value that `percent` of the pixels are darker than.
    fn value_at(&self, channel: usize, percent: u64) -> f32 {
        let mut under = 0;
        let at = self.seen[channel].iter().position(|n| {
            under += n;
            under * 100 > self.pixels * percent
        });
        at.unwrap_or(0) as f32
    }

    /// The water, or `None` for a map with nothing under the sea level.
    pub fn water(&self) -> Option<Water> {
        self.deep.then(|| Water {
            colour: [0, 1, 2].map(|channel| self.mean(channel).round() as u8),
            tint: self.paint.tint,
            base: self.paint.light.map(|light| light / INTENSITY),
            alpha: (self.paint.cover - COVER_STEP) / COVER_STEP,
            lava: self.lava,
            damage: self.damage,
        })
    }
}

/// The tint nearest to TA's for a surface that covers `cover`, of those that a
/// floor from `dark` to `bright` can be painted for, and how far off it is.
fn nearest_tint(cover: f32, dark: [f32; 3], bright: [f32; 3]) -> (f32, [f32; 3]) {
    let ta = |unit: f32, channel: usize| unit + (TINT[channel] - unit) * TINT_COVER;
    let mut off = 0.0;
    let tint = [0, 1, 2].map(|channel| {
        let most = (dark[channel] / cover).min(255.0);
        let least = ((bright[channel] - (1.0 - cover) * 255.0) / cover).clamp(0.0, most);
        let wanted = |unit| (ta(unit, channel) - (1.0 - cover) * unit) / cover;
        let tint = (UNITS.map(wanted).iter().sum::<f32>() / 3.0).clamp(least, most);
        for unit in UNITS {
            off += ((1.0 - cover) * unit + cover * tint - ta(unit, channel)).powi(2);
        }
        tint
    });
    (off, tint)
}

/// How much of what is `depth` under water a surface covers, where it covers
/// `deep` of what is deep under it. The map stills the surface with a shader of
/// its own (`write_still_water` in `ta_import.rs`), so this holds all the time.
fn cover(deep: f32, depth: f32) -> f32 {
    COVER_STEP + (deep - COVER_STEP) * (depth / SURFACE_DEPTH).min(1.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What the engine draws of a painted pixel, by `SMFFragProg.glsl` and then
    /// `BumpWaterFS.glsl`.
    fn drawn(sea: &Sea, depth: f32, painted: [u8; 3]) -> [f32; 3] {
        let water = sea.water().unwrap();
        let cover = 0.1 + 0.1 * water.alpha * (depth / 6.0).min(1.0);
        [0, 1, 2].map(|c| {
            let deep = water.base[c] * INTENSITY;
            let light = 1.0 + (deep - 1.0) * (depth / 10.0).min(1.0);
            f32::from(painted[c]) * light * (1.0 - cover) + water.tint[c] * cover
        })
    }

    fn settled(art: &[([u8; 3], usize)]) -> Sea {
        let mut sea = Sea::new(100, None);
        for &(pixel, times) in art {
            (0..times).for_each(|_| sea.count(50.0, pixel));
        }
        sea.settle();
        sea
    }

    #[test]
    fn a_painted_floor_is_drawn_as_the_art_was() {
        // Deep and shallow art of Mars, a green world, Core Prime and lava.
        for [deep, shallow] in [
            [[63, 36, 101], [108, 70, 145]],
            [[40, 76, 226], [82, 117, 241]],
            [[5, 17, 6], [9, 22, 12]],
            [[179, 27, 0], [203, 33, 0]],
        ] {
            let sea = settled(&[(deep, 9), (shallow, 1)]);
            for pixel in [deep, shallow] {
                for depth in [10.0, 50.0] {
                    let mut painted = pixel;
                    sea.paint(100.0 - depth, &mut painted);
                    for (drawn, art) in drawn(&sea, depth, painted).into_iter().zip(pixel) {
                        assert!(
                            (drawn - f32::from(art)).abs() <= 1.0,
                            "{pixel:?} at {depth}: {drawn} for {art}"
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn a_shallow_floor_is_drawn_as_the_art_was() {
        let shallow = [98, 58, 121];
        let sea = settled(&[([63, 36, 101], 9), (shallow, 1)]);
        for depth in [0.0, 1.0, 2.0, 4.0, 5.5, 8.0] {
            let mut painted = shallow;
            sea.paint(100.0 - depth, &mut painted);
            for (drawn, art) in drawn(&sea, depth, painted).into_iter().zip(shallow) {
                assert!(
                    (drawn - f32::from(art)).abs() <= 1.0,
                    "{depth}: {drawn} for {art}"
                );
            }
        }
    }

    #[test]
    fn a_unit_is_tinted_as_ta_does_where_the_art_allows() {
        let water = |art: [[u8; 3]; 2]| settled(&[(art[0], 9), (art[1], 1)]).water().unwrap();
        let mars = water([[63, 36, 101], [108, 70, 145]]);
        assert_eq!(mars.alpha, 4.0);
        for (tint, ta) in mars.tint.into_iter().zip(TINT) {
            assert!((tint - ta).abs() < 0.1, "{:?}", mars.tint);
        }
        // Bright blue leaves no room for half a tint, and lava none for blue.
        let green = water([[40, 76, 226], [82, 117, 241]]);
        assert!(green.alpha > 1.0 && green.alpha < 3.0, "{}", green.alpha);
        assert!(green.tint[2] > TINT[2]);
        let lava = water([[179, 27, 0], [203, 33, 0]]);
        assert!(lava.alpha > 1.0 && lava.alpha < 2.0, "{}", lava.alpha);
        assert_eq!(lava.tint[2], 0.0);
    }

    /// What the engine draws of a unit whose colour is `colour`, which the light on
    /// the floor does not change.
    fn unit(sea: &Sea, depth: f32, colour: [u8; 3]) -> [f32; 3] {
        let water = sea.water().unwrap();
        let cover = 0.1 + 0.1 * water.alpha * (depth / 6.0).min(1.0);
        [0, 1, 2].map(|c| f32::from(colour[c]) * (1.0 - cover) + water.tint[c] * cover)
    }

    #[test]
    fn a_thing_from_land_is_tinted_as_a_unit_is() {
        for art in [
            [[63, 36, 101], [108, 70, 145]],
            [[40, 76, 226], [82, 117, 241]],
        ] {
            let sea = settled(&[(art[0], 9), (art[1], 1)]);
            let stone = [90, 80, 70];
            for depth in [0.0, 3.0, 8.0, 60.0] {
                let put = sea.paint.put(Shows::Land, depth, stone);
                let drawn = drawn(&sea, depth, put);
                for (drawn, unit) in drawn.into_iter().zip(unit(&sea, depth, stone)) {
                    assert!(
                        (drawn - unit).abs() <= 1.5,
                        "{art:?} {depth}: {drawn} {unit}"
                    );
                }
            }
        }
    }

    #[test]
    fn white_in_a_dark_sea_is_darkened_to_be_less_yellow() {
        // The sea of Crystal's maps has under half the blue light of land.
        let sea = settled(&[([25, 25, 49], 1)]);
        assert!(sea.paint.light[2] < 0.6, "{:?}", sea.paint.light);
        let put = sea.paint.put(Shows::Land, 50.0, [255; 3]);
        let [red, green, blue] = sea.paint.shown(Shows::Land, 50.0, put);
        // As blue as it can be, and half way there in the other two.
        assert_eq!(put[2], 255);
        let half = (255.0 * f32::from(blue)).sqrt();
        for other in [red, green] {
            assert!((f32::from(other) - half).abs() <= 2.0, "{other} for {half}");
        }
    }

    #[test]
    fn what_is_put_on_the_floor_is_shown() {
        let sea = settled(&[([63, 36, 101], 1)]);
        let colour = [90, 70, 120];
        for shows in [Shows::Sea, Shows::Land] {
            for depth in [0.0, 5.0, 40.0] {
                let put = sea.paint.put(shows, depth, colour);
                let shown = sea.paint.shown(shows, depth, put);
                for (shown, colour) in shown.into_iter().zip(colour) {
                    assert!(shown.abs_diff(colour) <= 1, "{shows:?} {depth}: {shown}");
                }
            }
        }
    }

    #[test]
    fn painting_leaves_the_average_colour_and_dry_land_alone() {
        let mut sea = Sea::new(100, None);
        sea.count(50.0, [63, 36, 101]);
        sea.settle();
        let (mut deep, mut land) = ([63, 36, 101], [63, 36, 101]);
        sea.paint(50.0, &mut deep);
        sea.paint(101.0, &mut land);
        assert_eq!((deep, land), ([63, 36, 101], [63, 36, 101]));
    }
}
