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
/// control it runs from 0 to 1, which about halves every distance, and less so the
/// further off the camera is. Measured in engine 2026.11.08 on slopes under a camera
/// straight above: 5.9 from 260 elmos up, 5.3 from 866 and 4.3 from 2598. This is for
/// 866, a height to play at.
const SURFACE_DEPTH: f32 = 5.3;
/// Elmos of depth over which the engine goes from the light of the ground to
/// `baseColor` (`SMF_SHALLOW_WATER_DEPTH` in `SMFFragProg.glsl`).
const LIGHT_DEPTH: f32 = 10.0;
/// How bright the engine draws a `baseColor` of 1 (`SMF_INTENSITY_MULT`).
const INTENSITY: f32 = 210.0 / 255.0;
/// The sun, and its ambient and diffuse light, of `taProject.ts`.
const SUN: [f32; 3] = [-0.4, 1.0, 0.3];
const AMBIENT: f32 = 186.0 / 255.0;
const DIFFUSE: f32 = 138.0 / 255.0;

/// The most elmos the floor drops for each one along (#6580). The engine darkens a
/// floor that leans more than 46 degrees from the sun of `taProject.ts`. This is 42
/// degrees, and up to 44 between two of the eight ways a slope is measured.
const STEEPEST: f32 = 0.9;
/// The deepest the floor is left, in elmos (#6573). The deeper it is, the darker the
/// engine draws a shadow on it, down to black. Most submarines of Metal Factions
/// v2.58 and Beyond All Reason test-32317 reach no further down than this. The rest
/// lie on the floor, as they do in any shallow sea.
pub const DEEPEST: u16 = 52;
/// Elmos between the samples of a heightmap, and what one elmo is in them.
const SPACING: f32 = 8.0;
pub const ELMO: u16 = 257;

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

/// Whether the samples along the edges of some ground may be raised.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Edges {
    /// Yes, as those of a whole map.
    Free,
    /// No, because the ground is a tile whose edges have to meet those of others.
    /// Only a change that comes out the same for two equal edges is made to them.
    Held,
}

impl Edges {
    /// Whether the sample `at` has to stay, of `count` in rows of `columns`.
    pub fn hold(self, columns: usize, count: usize, at: usize) -> bool {
        let (x, last) = (at % columns, count - columns);
        self == Self::Held && (x == 0 || x + 1 == columns || at < columns || at >= last)
    }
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
    /// Refuses one that cannot be painted for, because it divides by these.
    pub fn check(&self) -> Result<(), String> {
        let refused = if !self
            .light
            .iter()
            .all(|&light| light.is_finite() && light > 0.0)
        {
            "light has to be above 0"
        } else if !(0.0..1.0).contains(&self.cover) {
            "cover has to be 0 or more and under 1"
        } else if !self.tint.iter().all(|tint| tint.is_finite()) {
            "tint has to be a colour"
        } else {
            return Ok(());
        };
        Err(format!(
            "The sea floor cannot be painted for the map's water, whose {refused}."
        ))
    }

    /// The colour to put on the floor at `depth` for `colour` to be drawn there.
    pub fn put(&self, shows: Shows, depth: f32, colour: [u8; 3]) -> [u8; 3] {
        self.put_on(1.0, shows, depth, colour)
    }

    /// The same for a floor with a slope. `slope` gives the light on it from
    /// [`slope_light`], and is asked for only where that counts.
    pub fn put_on_slope(
        &self,
        shows: Shows,
        depth: f32,
        slope: impl FnOnce() -> f32,
        colour: [u8; 3],
    ) -> [u8; 3] {
        let slope = if depth < LIGHT_DEPTH { slope() } else { 1.0 };
        self.put_on(slope, shows, depth, colour)
    }

    /// The same for a floor whose slope has `slope` of the light of level ground.
    fn put_on(&self, slope: f32, shows: Shows, depth: f32, colour: [u8; 3]) -> [u8; 3] {
        let cover = cover(self.cover, depth);
        let wanted: [f32; 3] = std::array::from_fn(|channel| {
            let colour = f32::from(colour[channel]);
            let lit = match shows {
                Shows::Sea => (colour - cover * self.tint[channel]) / (1.0 - cover),
                Shows::Land => colour,
            };
            lit / self.light(channel, depth, slope)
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
        self.shown_on(1.0, shows, depth, floor)
    }

    /// The colour that [`Paint::put_on_slope`] made `floor` of.
    pub fn shown_on_slope(
        &self,
        shows: Shows,
        depth: f32,
        slope: impl FnOnce() -> f32,
        floor: [u8; 3],
    ) -> [u8; 3] {
        let slope = if depth < LIGHT_DEPTH { slope() } else { 1.0 };
        self.shown_on(slope, shows, depth, floor)
    }

    fn shown_on(&self, slope: f32, shows: Shows, depth: f32, floor: [u8; 3]) -> [u8; 3] {
        let cover = cover(self.cover, depth);
        std::array::from_fn(|channel| {
            let lit = f32::from(floor[channel]) * self.light(channel, depth, slope);
            let shown = match shows {
                Shows::Sea => lit * (1.0 - cover) + cover * self.tint[channel],
                Shows::Land => lit,
            };
            shown.round() as u8
        })
    }

    /// The light on the floor at `depth`, where 1 is that of level ground. The slope
    /// of a floor counts for less the deeper it is.
    fn light(&self, channel: usize, depth: f32, slope: f32) -> f32 {
        slope + (self.light[channel] - slope) * (depth / LIGHT_DEPTH).min(1.0)
    }

    /// The engine's water that this is the paint for, over art whose mean is `colour`.
    pub fn water(&self, colour: [u8; 3], lava: bool, damage: Option<f64>) -> Water {
        Water {
            colour,
            tint: self.tint,
            base: self.light.map(|light| light / INTENSITY),
            alpha: (self.cover - COVER_STEP) / COVER_STEP,
            lava,
            damage,
        }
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
            damage,
            ..Self::at(level, lava)
        }
    }

    /// The sea of ground that has no `.ota`.
    pub fn at(level: u32, lava: bool) -> Self {
        Self {
            level: level as f32,
            lava,
            damage: lava.then_some(LAVA_DAMAGE),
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

    /// Paints a pixel of floor `height` high. `slope` gives the light on its slope
    /// from [`slope_light`], and is asked for only where that counts.
    pub fn paint(&self, height: f32, slope: impl FnOnce() -> f32, pixel: &mut [u8; 3]) {
        if let Some(depth) = self.depth(height) {
            *pixel = self.paint.put_on_slope(Shows::Sea, depth, slope, *pixel);
        }
    }

    /// Raises the floor where it is steeper than [`STEEPEST`] or deeper than
    /// [`DEEPEST`], in the samples of a heightmap `columns` wide. TA's sea hides the
    /// shape of its floor, so nothing is lost. Land is not touched, and no sample
    /// comes out of the water.
    ///
    /// Each held edge is made less steep along itself, with its corners left where they
    /// are, because a corner is part of another edge too. Floor inside that is too
    /// steep next to the edge is raised, and floor that is deeper on the edge stays so.
    pub fn level_floor(&self, columns: usize, heights: &mut [u16], edges: Edges) {
        let level = self.level as u16 * ELMO;
        let mut depths: Vec<u16> = heights
            .iter()
            .map(|&height| level.saturating_sub(self.limit_depth(height)))
            .collect();
        let count = depths.len();
        if edges == Edges::Held {
            let (east, south) = (columns - 1, count - columns);
            for (first, step, long) in [
                (0, 1, columns),
                (south, 1, columns),
                (0, columns, count / columns),
                (east, columns, count / columns),
            ] {
                let place = |n: usize| first + n * step;
                let mut along: Vec<u16> = (0..long).map(|n| depths[place(n)]).collect();
                limit_slope(long, &mut along, |n| n == 0 || n + 1 == long);
                for (n, depth) in along.into_iter().enumerate() {
                    depths[place(n)] = depth;
                }
            }
        }
        limit_slope(columns, &mut depths, |at| edges.hold(columns, count, at));
        for (height, depth) in heights.iter_mut().zip(depths) {
            if depth > 0 {
                *height = level - depth;
            }
        }
    }

    /// `height`, or the height of floor that is [`DEEPEST`] under water if that is
    /// higher.
    pub fn limit_depth(&self, height: u16) -> u16 {
        height.max((self.level as u16 * ELMO).saturating_sub(DEEPEST * ELMO))
    }

    /// How far from `pixel` the engine draws floor `height` high at best, from 0
    /// to 255, because no paint is darker than black or brighter than white.
    pub fn off(&self, height: f32, pixel: [u8; 3]) -> u8 {
        let shown = self.shown_at_best(height, pixel).into_iter();
        let off = shown.zip(pixel).map(|(shown, own)| shown.abs_diff(own));
        off.max().unwrap_or(0)
    }

    /// The same, counting only what is drawn darker than `pixel`.
    pub fn too_dark(&self, height: f32, pixel: [u8; 3]) -> u8 {
        let shown = self.shown_at_best(height, pixel).into_iter();
        let off = shown
            .zip(pixel)
            .map(|(shown, own)| own.saturating_sub(shown));
        off.max().unwrap_or(0)
    }

    fn shown_at_best(&self, height: f32, pixel: [u8; 3]) -> [u8; 3] {
        self.depth(height).map_or(pixel, |depth| {
            let put = self.paint.put(Shows::Sea, depth, pixel);
            self.paint.shown(Shows::Sea, depth, put)
        })
    }

    pub fn lava(&self) -> bool {
        self.lava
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
        self.deep.then(|| {
            let colour = [0, 1, 2].map(|channel| self.mean(channel).round() as u8);
            self.paint.water(colour, self.lava, self.damage)
        })
    }
}

/// Raises each of `depths`, in rows of `columns`, to where the floor from there to the
/// others is no steeper than [`STEEPEST`], but for those that are `held`.
fn limit_slope(columns: usize, depths: &mut [u16], held: impl Fn(usize) -> bool) {
    let step = SPACING * STEEPEST * f32::from(ELMO);
    let (side, corner) = (step as u16, (step * std::f32::consts::SQRT_2) as u16);
    let count = depths.len();
    let mut limit = |at: usize, from: usize, step: u16| {
        if !held(at) {
            depths[at] = depths[at].min(depths[from] + step);
        }
    };
    // Each pass brings the limits from the samples it has been to.
    for at in 0..count {
        let (x, below_first) = (at % columns, at >= columns);
        if x > 0 {
            limit(at, at - 1, side);
        }
        if below_first {
            limit(at, at - columns, side);
            if x > 0 {
                limit(at, at - columns - 1, corner);
            }
            if x + 1 < columns {
                limit(at, at - columns + 1, corner);
            }
        }
    }
    for at in (0..count).rev() {
        let (x, above_last) = (at % columns, at + columns < count);
        if x + 1 < columns {
            limit(at, at + 1, side);
        }
        if above_last {
            limit(at, at + columns, side);
            if x > 0 {
                limit(at, at + columns - 1, corner);
            }
            if x + 1 < columns {
                limit(at, at + columns + 1, corner);
            }
        }
    }
}

/// The light the sun of an imported map gives the ground at each of its `heights`, which
/// are in elmos and in rows of `columns`, where 1 is that of level ground.
pub fn slope_light(columns: usize, heights: &[f32]) -> Vec<f32> {
    let rows = heights.len() / columns;
    let height = |x: usize, z: usize| heights[z * columns + x];
    // How far the ground drops for each elmo, from the samples on both sides.
    let fall = |before: f32, after: f32, apart: usize| (before - after) / (apart as f32 * SPACING);
    (0..heights.len())
        .map(|at| {
            let (x, z) = (at % columns, at / columns);
            let (west, east) = (x.saturating_sub(1), (x + 1).min(columns - 1));
            let (north, south) = (z.saturating_sub(1), (z + 1).min(rows - 1));
            lit([
                fall(height(west, z), height(east, z), east - west),
                fall(height(x, north), height(x, south), south - north),
            ])
        })
        .collect()
}

/// The light on ground that drops by `fall` for each elmo east and south, where 1 is
/// that of level ground.
fn lit(fall: [f32; 2]) -> f32 {
    let light = |[east, south]: [f32; 2]| {
        let dot = SUN[0] * east + SUN[1] + SUN[2] * south;
        let sun = SUN.iter().map(|part| part * part).sum::<f32>();
        let normal = east * east + 1.0 + south * south;
        AMBIENT + DIFFUSE * (dot / (sun * normal).sqrt()).max(0.0)
    };
    light(fall) / light([0.0; 2])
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
pub(crate) mod tests {
    use super::*;

    /// The shadow density of `taProject.ts`.
    const DENSITY: f32 = 1.0;

    /// What the engine draws of a painted pixel on a level floor in the sun.
    fn drawn(sea: &Sea, depth: f32, painted: [u8; 3]) -> [f32; 3] {
        drawn_on(sea, depth, painted, [0.0, 0.0], 0.0)
    }

    fn drawn_on(sea: &Sea, depth: f32, painted: [u8; 3], fall: [f32; 2], shadow: f32) -> [f32; 3] {
        drawn_in(&sea.water().unwrap(), depth, painted, fall, shadow)
    }

    /// What the engine draws of a painted pixel, by `SMFFragProg.glsl` and then
    /// `BumpWaterFS.glsl`. `fall` is how far the floor drops for each elmo east and
    /// south, and `shadow` is 1 in full shadow.
    pub(crate) fn drawn_in(
        water: &Water,
        depth: f32,
        painted: [u8; 3],
        fall: [f32; 2],
        shadow: f32,
    ) -> [f32; 3] {
        let cover = 0.1 + 0.1 * water.alpha * (depth / 5.3).min(1.0);
        let length = |v: [f32; 3]| v.map(|part| part * part).iter().sum::<f32>().sqrt();
        let normal = [fall[0], 1.0, fall[1]];
        let dot: f32 = SUN.iter().zip(normal).map(|(a, b)| a * b).sum();
        let cosine = (dot / length(SUN) / length(normal)).max(0.0);
        let land = (AMBIENT + DIFFUSE * cosine * (1.0 - DENSITY * shadow)) * INTENSITY;
        let lit = (cosine * 2.0 + 0.4).min(1.0) * (1.0 - (0.2 + 0.01 * depth) * DENSITY * shadow);
        [0, 1, 2].map(|c| {
            let deep = water.base[c] * INTENSITY * lit;
            let light = land + (deep - land) * (depth / 10.0).min(1.0);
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
                    sea.paint(100.0 - depth, || 1.0, &mut painted);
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
            sea.paint(100.0 - depth, || 1.0, &mut painted);
            for (drawn, art) in drawn(&sea, depth, painted).into_iter().zip(shallow) {
                assert!(
                    (drawn - f32::from(art)).abs() <= 1.0,
                    "{depth}: {drawn} for {art}"
                );
            }
        }
    }

    #[test]
    fn a_shallow_slope_is_drawn_as_the_art_was() {
        let shallow = [98, 58, 121];
        let sea = settled(&[([63, 36, 101], 9), (shallow, 1)]);
        // A slope down to each side, 9 samples wide and as many deep.
        for fall in [[0.4_f32, 0.0], [-0.4, 0.0], [0.0, 0.4], [0.0, -0.4]] {
            let height = |at: usize| {
                let (x, z) = ((at % 9) as f32, (at / 9) as f32);
                100.0 - (fall[0] * x + fall[1] * z) * SPACING
            };
            let heights: Vec<f32> = (0..81).map(height).collect();
            let slopes = slope_light(9, &heights);
            for depth in [0.5, 2.0, 4.0, 9.0] {
                for at in [0, 40, 80] {
                    let mut painted = shallow;
                    sea.paint(100.0 - depth, || slopes[at], &mut painted);
                    let drawn = drawn_on(&sea, depth, painted, fall, 0.0);
                    for (drawn, art) in drawn.into_iter().zip(shallow) {
                        assert!(
                            (drawn - f32::from(art)).abs() <= 1.0,
                            "{fall:?} at {depth}: {drawn} for {art}"
                        );
                    }
                }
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
        let cover = 0.1 + 0.1 * water.alpha * (depth / 5.3).min(1.0);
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
        sea.paint(50.0, || 1.0, &mut deep);
        sea.paint(101.0, || 1.0, &mut land);
        assert_eq!((deep, land), ([63, 36, 101], [63, 36, 101]));
    }

    /// The depths [`Sea::level_floor`] leaves of `depths`, which are `columns` wide.
    fn levelled(columns: usize, depths: &[f32]) -> Vec<f32> {
        let heights = |depth: &f32| ((100.0 - depth) * 257.0) as u16;
        let before: Vec<_> = depths.iter().map(heights).collect();
        let mut after = before.clone();
        Sea::new(100, None).level_floor(columns, &mut after, Edges::Free);
        for (&before, &after) in before.iter().zip(&after) {
            if before >= 100 * 257 {
                assert_eq!(after, before, "land moved");
            } else {
                assert!((before..100 * 257).contains(&after), "{before} to {after}");
            }
        }
        let depth = |&height: &u16| 100.0 - f32::from(height) / 257.0;
        after.iter().map(depth).collect()
    }

    /// An island in the middle of a sea 87 deep, its cliffs straight down.
    fn island() -> Vec<f32> {
        let land = |at: usize| (8..14).contains(&(at % 40)) && (10..13).contains(&(at / 40));
        let depth = |at| if land(at) { -60.0 } else { 87.0 };
        (0..40 * 30).map(depth).collect()
    }

    #[test]
    fn a_floor_is_neither_steep_nor_deep() {
        let depths = levelled(40, &island());
        let deepest = depths.iter().copied().fold(0.0, f32::max);
        assert!((deepest - 52.0).abs() < 0.01, "{deepest}");
        let wet = |at: usize| depths[at].max(0.0);
        for at in 0..depths.len() - 40 {
            for (to, along) in [(at + 1, 8.0), (at + 40, 8.0), (at + 41, 8.0 * 2f32.sqrt())] {
                if to % 40 != 0 {
                    let drop = (wet(at) - wet(to)).abs();
                    assert!(drop <= along * 0.9 + 0.01, "{at} to {to}: {drop}");
                }
            }
        }
        // As deep as it can be, east of the island.
        assert!((depths[11 * 40 + 15] - 14.4).abs() < 0.02);
    }

    #[test]
    fn a_held_edge_changes_by_its_own_heights_alone() {
        let level = |columns: usize, depth: &dyn Fn(usize, usize) -> u16| {
            let mut heights: Vec<u16> = (0..columns * 20)
                .map(|at| (100 - depth(at % columns, at / columns)) * 257)
                .collect();
            Sea::at(100, false).level_floor(columns, &mut heights, Edges::Held);
            let depth = |&height: &u16| 100.0 - f32::from(height) / 257.0;
            heights.iter().map(depth).collect::<Vec<_>>()
        };
        // A shore along the west edge. Inside, one is all floor and one is all land.
        let edge = |z: usize| if z < 6 { 0 } else { 87 };
        let floor = level(16, &|x, z| if x == 0 { edge(z) } else { 87 });
        let land = level(24, &|x, z| if x == 0 { edge(z) } else { 0 });
        for z in 0..20 {
            assert_eq!(floor[z * 16], land[z * 24], "{z}");
        }
        // No deeper than any floor, down a slope from the shore.
        let near = |a: f32, b: f32| assert!((a - b).abs() < 0.05, "{a} for {b}");
        near(floor[6 * 16], 7.2);
        near(floor[12 * 16], 50.4);
        near(floor[15 * 16], 52.0);
        // The corner has the depth limit only.
        near(land[19 * 24], 52.0);
        near(land[19 * 24 + 1], 0.0);
        // Inside, the floor is as steep as it can be from the shore.
        near(floor[3 * 16 + 1], 7.2);
    }

    #[test]
    fn a_gentle_floor_and_a_map_with_no_sea_stay_as_they_are() {
        let gentle: Vec<f32> = (0..200).map(|at| (at % 20) as f32 * 2.5 - 5.0).collect();
        for (after, before) in levelled(20, &gentle).into_iter().zip(gentle) {
            assert!((after - before).abs() < 0.01, "{after} for {before}");
        }
        let mut heights = vec![0, 40_000, 0, 65_535];
        Sea::new(0, None).level_floor(2, &mut heights, Edges::Free);
        assert_eq!(heights, [0, 40_000, 0, 65_535]);
    }

    #[test]
    fn the_steepest_floor_is_drawn_as_a_level_one_is() {
        let pixel = [5, 60, 120];
        let sea = settled(&[(pixel, 1)]);
        // The steepest that the eight ways allow, all round.
        let steepest = [[0.9, 0.0], [0.9, 0.9 * (2f32.sqrt() - 1.0)]];
        for [a, b] in steepest {
            for fall in [
                [a, b],
                [a, -b],
                [-a, b],
                [-a, -b],
                [b, a],
                [b, -a],
                [-b, a],
                [-b, -a],
            ] {
                for depth in [10.0, 52.0] {
                    let level = drawn(&sea, depth, pixel);
                    assert_eq!(drawn_on(&sea, depth, pixel, fall, 0.0), level, "{fall:?}");
                }
            }
        }
        // A cliff that leans north east is what the limit is for.
        let level = drawn(&sea, 52.0, pixel);
        assert!(drawn_on(&sea, 52.0, pixel, [3.0, -3.0], 0.0)[2] < level[2] * 0.9);
    }

    #[test]
    fn a_shadow_on_the_deepest_floor_is_not_black() {
        let pixel = [20, 78, 124];
        let sea = settled(&[(pixel, 1)]);
        let lit = drawn(&sea, 52.0, pixel);
        let dark = drawn_on(&sea, 52.0, pixel, [0.0; 2], 1.0);
        let (lit, dark): (f32, f32) = (lit.iter().sum(), dark.iter().sum());
        assert!((0.45..0.65).contains(&(dark / lit)), "{}", dark / lit);
    }
}
