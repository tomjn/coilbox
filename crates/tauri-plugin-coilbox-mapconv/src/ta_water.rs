//! The water of a Total Annihilation map (#6440). TA painted it into the ground
//! art, and the engine draws its own on top. So the art below the sea level is
//! swapped for a bed, and the average of what was there becomes the colour of
//! the engine's water. Lava keeps its art: the engine has no lava to draw over
//! a bed, only tinted water.

use coilbox_tdf::Document;
use serde::Serialize;

/// Elmos of depth over which the art gives way to the bed.
const SHORE: f32 = 1.0;
/// Elmos of depth at which the bed is as dark as it gets.
const DEEP: f32 = 48.0;
/// How much of its brightness the deepest bed loses.
const DARKEN: f32 = 0.5;
/// TA's maps only say how much water hurts where it does. Lava hurts without
/// being told to, by this where its `.ota` has no amount: the value of most of
/// TA's own lava `.ota` files.
const LAVA_DAMAGE: f64 = 100.0;

/// `mapconfig/lava.lua` for a lava map (#6476). Beyond All Reason draws green
/// acid over water that hurts unless the map ships it. `damage` is 0 because
/// the engine already does the map's water damage, and BAR adds this on top.
/// `tideRhythm` has to be there, or BAR's lava gadget fails as it starts. The
/// colours are those of BAR's still red lava maps.
pub const BAR_LAVA: &str = r#"-- Lava for Beyond All Reason, which draws acid without this file.
return {
    level = 1,
    grow = 0,
    damage = 0,
    tideRhythm = { { 0, 9, 5 * 6000 } },
    tideAmplitude = 0.3,
    tidePeriod = 1000,
    coastColor = "vec3(1.0, 0.25, 0.0)",
    coastLightBoost = 0.3,
    fogColor = "vec3(1.5, 0.1, 0.0)",
    fogFactor = 0.01,
    fogHeight = 15,
    fogAbove = 4.0,
    fogDistortion = 2.0,
}
"#;

/// The water of an imported map.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Water {
    /// The average colour of the art that was under water.
    pub colour: [u8; 3],
    pub lava: bool,
    /// Damage to a unit in it.
    pub damage: Option<f64>,
}

/// What a map's `.ota` says about its water, and the art found in it so far.
pub struct Sea {
    level: f32,
    bed: [u8; 3],
    lava: bool,
    damage: Option<f64>,
    sum: [u64; 3],
    pixels: u64,
    deep: bool,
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
            // TA names a map's world `planet`, and TA:K `kingdom`.
            bed: bed(&value("planet")
                .or_else(|| value("kingdom"))
                .unwrap_or_default()),
            lava,
            damage,
            sum: [0; 3],
            pixels: 0,
            deep: false,
        }
    }

    /// Takes a pixel of ground `height` high, from 0 to 255: counts its colour
    /// if it is under water, and turns it into bed unless it is lava. A sea level of 0 is a map
    /// with no sea.
    pub fn take(&mut self, height: f32, pixel: &mut [u8; 3]) {
        let depth = self.level - height;
        if self.level == 0.0 || depth < 0.0 {
            return;
        }
        for (sum, &value) in self.sum.iter_mut().zip(pixel.iter()) {
            *sum += u64::from(value);
        }
        self.pixels += 1;
        self.deep |= depth > 0.0;
        if self.lava {
            return;
        }
        let blend = (depth / SHORE).min(1.0);
        let light = 1.0 - DARKEN * (depth / DEEP).min(1.0);
        for (value, bed) in pixel.iter_mut().zip(self.bed) {
            let art = f32::from(*value);
            *value = (art + (f32::from(bed) * light - art) * blend).round() as u8;
        }
    }

    /// The water, or `None` for a map with nothing under the sea level.
    pub fn water(&self) -> Option<Water> {
        self.deep.then(|| Water {
            colour: self
                .sum
                .map(|sum| ((sum + self.pixels / 2) / self.pixels) as u8),
            lava: self.lava,
            damage: self.damage,
        })
    }
}

/// The colour of the sea bed of a world, by the `.ota`'s `planet` or
/// `kingdom`. TA:K's four have not been tried in the engine.
fn bed(world: &str) -> [u8; 3] {
    match world.to_ascii_lowercase().as_str() {
        "aramon" => [110, 96, 68],
        "veruna" => [150, 134, 100],
        "zhon" => [92, 90, 62],
        "taros" => [84, 70, 64],
        "archipelago" | "water world" => [150, 134, 100],
        "desert" | "wet desert" => [156, 128, 88],
        "green planet" | "lush" => [110, 96, 68],
        "red planet" => [132, 78, 54],
        "acid" => [92, 90, 62],
        "ice" => [128, 138, 146],
        "crystal" => [112, 108, 128],
        "lunar" | "slate" | "metal" | "urban" => [100, 100, 100],
        _ => [112, 100, 80],
    }
}
