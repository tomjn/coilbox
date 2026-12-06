//! What a unit is for, worked out from the numbers its definition declares
//! (issues #3848 and #5623).
//!
//! One rule, so the app, the replay runner and the hub agree on what counts as
//! army and what counts as economy. It reads only what a unit definition
//! declares and names no unit and no game.
//!
//! Where the definition cannot say, the answer is [`UnitClass::Unclassified`].
//! Many games leave the engine's economy keys at zero and make their income in
//! a Lua gadget or under `customParams`, and a generic reader cannot see that.
//! Such a unit is reported as unclassified, not guessed at.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

/// What a unit is for. A unit can be several things, and gets the first that
/// [`classify`] finds.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
#[serde(rename_all = "lowercase")]
pub enum UnitClass {
    Economy,
    Defence,
    Offence,
    Factory,
    Builder,
    Intelligence,
    Transport,
    Unclassified,
}

/// The parts of a unit definition [`classify`] reads.
///
/// The field names are the ones a stored unit definition uses, so a stored
/// list reads straight into this. A number that is absent reads as zero, which
/// the rule treats the same: only a number above zero, or an upkeep below it,
/// says anything.
#[derive(Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct UnitTraits {
    /// Whether it moves. A building does not.
    pub mobile: bool,
    /// Whether the definition says it builds.
    pub builder: bool,
    /// Whether it has a build menu.
    pub builds: bool,
    /// Whether it has a weapon.
    pub armed: bool,
    pub transport_capacity: f64,
    pub metal_make: f64,
    pub energy_make: f64,
    pub makes_metal: f64,
    pub extracts_metal: f64,
    /// Income the game's own Lua pays, from the definition's `customParams`,
    /// as Zero-K declares it.
    pub income_energy: f64,
    pub income_metal: f64,
    pub metal_extractor_mult: f64,
    pub wind_generator: f64,
    pub tidal_generator: f64,
    pub metal_upkeep: f64,
    pub energy_upkeep: f64,
    pub metal_storage: f64,
    pub energy_storage: f64,
    pub radar_distance: f64,
    pub sonar_distance: f64,
    pub radar_distance_jam: f64,
    pub sonar_distance_jam: f64,
    pub seismic_distance: f64,
}

impl UnitTraits {
    /// The traits of one unit of a unit dataset, the shape the unitsync worker
    /// writes: `mobile`, `buildOptions` and a `stats` object under the engine's
    /// own key names. A value of the wrong type reads as absent.
    pub fn from_dataset_entry(unit: &Value) -> UnitTraits {
        let empty = Map::new();
        let stats = unit
            .get("stats")
            .and_then(Value::as_object)
            .unwrap_or(&empty);
        let number = |key: &str| stats.get(key).and_then(Value::as_f64).unwrap_or(0.0);
        UnitTraits {
            mobile: unit.get("mobile").and_then(Value::as_bool).unwrap_or(false),
            builder: stats.get("builder") == Some(&Value::Bool(true)),
            builds: unit
                .get("buildOptions")
                .and_then(Value::as_array)
                .is_some_and(|options| !options.is_empty()),
            armed: stats
                .get("weapons")
                .and_then(Value::as_array)
                .is_some_and(|weapons| !weapons.is_empty()),
            transport_capacity: number("transportCapacity"),
            metal_make: number("metalMake"),
            energy_make: number("energyMake"),
            makes_metal: number("makesMetal"),
            extracts_metal: number("extractsMetal"),
            income_energy: number("incomeEnergy"),
            income_metal: number("incomeMetal"),
            metal_extractor_mult: number("metalExtractorMult"),
            wind_generator: number("windGenerator"),
            tidal_generator: number("tidalGenerator"),
            metal_upkeep: number("metalUpkeep"),
            energy_upkeep: number("energyUpkeep"),
            metal_storage: number("metalStorage"),
            energy_storage: number("energyStorage"),
            radar_distance: number("radarDistance"),
            sonar_distance: number("sonarDistance"),
            radar_distance_jam: number("radarDistanceJam"),
            sonar_distance_jam: number("sonarDistanceJam"),
            seismic_distance: number("seismicDistance"),
        }
    }
}

/// Put a unit in one class. The rules run top to bottom and the first that
/// matches wins.
pub fn classify(unit: &UnitTraits) -> UnitClass {
    // Builder or factory. First, so a commander that also fights, makes metal
    // and stores it counts as the thing it is ordered for. The engine only lets
    // a unit build when its def says `builder`, so a build menu alone is not
    // enough. An armed unit with no build menu (a spy that can also reclaim)
    // falls through and is judged by its weapon. A static unit with a build
    // menu is a factory and everything else that builds is a builder, nano
    // turrets included.
    if unit.builder && (unit.builds || !unit.armed) {
        return if unit.builds && !unit.mobile {
            UnitClass::Factory
        } else {
            UnitClass::Builder
        };
    }

    // Transport. Before weapons, because a gunship that carries is a transport
    // first. A unit that can hold nothing is not one.
    if unit.transport_capacity > 0.0 {
        return UnitClass::Transport;
    }

    // Armed. A moving unit with a weapon is offence and a fixed one is defence.
    // Before economy, so a geothermal powered gun tower is a gun tower.
    if unit.armed {
        return if unit.mobile {
            UnitClass::Offence
        } else {
            UnitClass::Defence
        };
    }

    // Economy: anything the engine pays out for or stores. A negative upkeep is
    // income in the engine, which is how many games make conditional income.
    let pays = [
        unit.metal_make,
        unit.energy_make,
        unit.makes_metal,
        unit.extracts_metal,
        unit.income_energy,
        unit.income_metal,
        unit.metal_extractor_mult,
        unit.wind_generator,
        unit.tidal_generator,
        unit.metal_storage,
        unit.energy_storage,
    ];
    if pays.iter().any(|&n| n > 0.0) || unit.metal_upkeep < 0.0 || unit.energy_upkeep < 0.0 {
        return UnitClass::Economy;
    }

    // Intelligence: a radar, sonar, jammer or seismic detector. After weapons
    // and economy because plenty of fighting units carry a small sensor of
    // their own.
    let senses = [
        unit.radar_distance,
        unit.sonar_distance,
        unit.radar_distance_jam,
        unit.sonar_distance_jam,
        unit.seismic_distance,
    ];
    if senses.iter().any(|&n| n > 0.0) {
        return UnitClass::Intelligence;
    }

    UnitClass::Unclassified
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn traits(value: Value) -> UnitTraits {
        serde_json::from_value(value).unwrap()
    }

    #[test]
    fn one_unit_of_each_class() {
        let cases = [
            (
                json!({ "builder": true, "builds": true }),
                UnitClass::Factory,
            ),
            (
                json!({ "builder": true, "builds": true, "mobile": true, "armed": true }),
                UnitClass::Builder,
            ),
            (
                json!({ "transportCapacity": 4, "armed": true, "mobile": true }),
                UnitClass::Transport,
            ),
            (json!({ "armed": true, "mobile": true }), UnitClass::Offence),
            (
                json!({ "armed": true, "energyMake": 100 }),
                UnitClass::Defence,
            ),
            (json!({ "energyUpkeep": -20 }), UnitClass::Economy),
            (
                json!({ "energyStorage": 100, "radarDistance": 900 }),
                UnitClass::Economy,
            ),
            (json!({ "seismicDistance": 850 }), UnitClass::Intelligence),
            (json!({ "metalCost": 50 }), UnitClass::Unclassified),
        ];
        for (unit, class) in cases {
            assert_eq!(classify(&traits(unit.clone())), class, "{unit}");
        }
    }

    #[test]
    fn a_build_menu_without_the_builder_flag_builds_nothing() {
        assert_eq!(
            classify(&traits(json!({ "builds": true }))),
            UnitClass::Unclassified
        );
    }

    #[test]
    fn an_armed_builder_with_no_build_menu_is_judged_by_its_weapon() {
        let spy = json!({ "builder": true, "armed": true, "mobile": true });
        assert_eq!(classify(&traits(spy)), UnitClass::Offence);
    }

    #[test]
    fn zero_and_a_positive_upkeep_are_not_economy() {
        let unit = json!({ "energyMake": 0, "metalMake": 0, "energyUpkeep": 50 });
        assert_eq!(classify(&traits(unit)), UnitClass::Unclassified);
    }

    #[test]
    fn a_dataset_entry_reads_its_stats_and_build_menu() {
        let unit = json!({
            "name": "factory",
            "mobile": false,
            "buildOptions": ["tank"],
            "stats": { "builder": true, "weapons": [{}], "energyStorage": 10 },
        });
        assert_eq!(
            classify(&UnitTraits::from_dataset_entry(&unit)),
            UnitClass::Factory
        );
    }

    #[test]
    fn a_dataset_value_of_the_wrong_type_reads_as_absent() {
        let unit = json!({ "stats": { "energyMake": "20", "weapons": "gun", "builder": "yes" } });
        assert_eq!(
            classify(&UnitTraits::from_dataset_entry(&unit)),
            UnitClass::Unclassified
        );
    }

    #[test]
    fn a_class_is_written_in_lowercase() {
        assert_eq!(json!(UnitClass::Intelligence), json!("intelligence"));
    }

    /// The TypeScript rule in `src/content/unitCategoryRule.ts` wrote
    /// `fixtures/analysis-unit-classes.json` from the same list, and
    /// `unitCategoryRule.test.ts` checks it still does. So the two rules agree on
    /// every unit of a stored analysis while both exist.
    #[test]
    fn every_unit_of_a_stored_analysis_gets_the_class_the_typescript_rule_gives() {
        let defs: Value =
            serde_json::from_str(include_str!("../fixtures/analysis-unit-defs.json")).unwrap();
        let expected: Vec<UnitClass> =
            serde_json::from_str(include_str!("../fixtures/analysis-unit-classes.json")).unwrap();
        let units = defs["units"].as_array().unwrap();
        assert_eq!(units.len(), expected.len());
        let mut differ = Vec::new();
        for (unit, want) in units.iter().zip(&expected) {
            let got = classify(&traits(unit.clone()));
            if got != *want {
                differ.push(format!(
                    "{}: rust {got:?}, typescript {want:?}",
                    unit["name"]
                ));
            }
        }
        assert!(differ.is_empty(), "{differ:#?}");
        let kinds: std::collections::HashSet<_> = expected.iter().collect();
        assert!(kinds.len() > 5, "the list should not be all one class");
    }

    /// The unit dataset the frontend tests read holds each unit's class as
    /// `unitsync_unit_dataset` adds it, written by the TypeScript rule. The
    /// dataset reader has to give the same, unit by unit, and the counts are
    /// the ones `unitCategoryRule.test.ts` holds.
    #[test]
    fn every_unit_of_a_real_unit_dataset_gets_the_class_its_fixture_holds() {
        let dataset: Value = serde_json::from_str(include_str!(
            "../../../src/content/fixtures/splinter-faction-unit-dataset.json"
        ))
        .unwrap();
        let mut counts = std::collections::BTreeMap::new();
        for unit in dataset["units"].as_array().unwrap() {
            let class = classify(&UnitTraits::from_dataset_entry(unit));
            assert_eq!(json!(class), unit["class"], "{}", unit["name"]);
            *counts.entry(class).or_insert(0) += 1;
        }
        use UnitClass::*;
        let want = [
            (Economy, 29),
            (Defence, 25),
            (Offence, 53),
            (Factory, 6),
            (Builder, 24),
            (Intelligence, 5),
            (Transport, 5),
            (Unclassified, 7),
        ];
        for (class, n) in want {
            assert_eq!(counts.get(&class), Some(&n), "{class:?}");
        }
    }
}
