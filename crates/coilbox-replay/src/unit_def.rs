//! The unit definition a replay was read against, and the bounds on what one may
//! hold. The store that keeps lists of them is in the app.

use serde::{Deserialize, Serialize};

/// The most definitions a list may hold.
///
/// A bound on what a caller may hand over, and not a measurement of any game.
/// The largest list measured is Beyond All Reason test-30922 at 564
/// definitions. The engine itself sets no limit. This only stops a malformed
/// call writing a file of any size.
pub const MAX_UNITS: usize = 65_536;

/// The longest a definition's key or name may be, in bytes. A bound of the
/// same kind as [`MAX_UNITS`].
pub const MAX_NAME_BYTES: usize = 256;

fn is_false(value: &bool) -> bool {
    !*value
}

/// One unit definition: what the replay page reads of it and no more.
///
/// The field order is the canonical form's, so it is part of every digest. A
/// new field goes at the end and is left out when it has nothing to say, which
/// keeps the digest of every list that does not use it.
///
/// A number that is absent is one the source did not give. A cost of zero is a
/// claim and is kept apart from that.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UnitDef {
    /// The definition's key, which is what the game's files call the unit.
    pub name: String,
    /// What a player calls it. Absent when the source gave none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub human_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub metal_cost: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub energy_cost: Option<f64>,
    /// Whether it moves. A building does not.
    #[serde(default, skip_serializing_if = "is_false")]
    pub mobile: bool,
    /// Whether the definition says it builds.
    #[serde(default, skip_serializing_if = "is_false")]
    pub builder: bool,
    /// Whether it has a build menu.
    #[serde(default, skip_serializing_if = "is_false")]
    pub builds: bool,
    /// Whether it has a weapon.
    #[serde(default, skip_serializing_if = "is_false")]
    pub armed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transport_capacity: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub metal_make: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub energy_make: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub makes_metal: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub extracts_metal: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wind_generator: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tidal_generator: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub metal_upkeep: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub energy_upkeep: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub metal_storage: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub energy_storage: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub radar_distance: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sonar_distance: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub radar_distance_jam: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sonar_distance_jam: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seismic_distance: Option<f64>,
    /// The map icon the engine drew the unit with in the match, which `default`
    /// is when the definition names none. Absent from a list that did not come
    /// from the engine's own run.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon_type: Option<String>,
    /// Energy a second the game's own Lua pays, from the definition's
    /// `customParams.income_energy`, as Zero-K declares it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub income_energy: Option<f64>,
    /// The same for metal, from `customParams.income_metal`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub income_metal: Option<f64>,
    /// From `customParams.metal_extractor_mult`, which marks a Zero-K metal
    /// extractor.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub metal_extractor_mult: Option<f64>,
}

impl UnitDef {
    pub fn numbers(&self) -> [Option<f64>; 21] {
        [
            self.metal_cost,
            self.energy_cost,
            self.transport_capacity,
            self.metal_make,
            self.energy_make,
            self.makes_metal,
            self.extracts_metal,
            self.wind_generator,
            self.tidal_generator,
            self.metal_upkeep,
            self.energy_upkeep,
            self.metal_storage,
            self.energy_storage,
            self.radar_distance,
            self.sonar_distance,
            self.radar_distance_jam,
            self.sonar_distance_jam,
            self.seismic_distance,
            self.income_energy,
            self.income_metal,
            self.metal_extractor_mult,
        ]
    }
}

/// Whether text can be a definition's key or name: no longer than
/// [`MAX_NAME_BYTES`] and with no control characters.
pub fn usable_text(text: &str) -> bool {
    text.len() <= MAX_NAME_BYTES && !text.chars().any(char::is_control)
}
