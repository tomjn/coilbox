//! Composition: each change to a team's count of a unit type, from the log's
//! unit lines, and the check of those changes against the engine's totals.

use std::collections::{BTreeMap, HashMap, HashSet};

use crate::{Composition, CountDifference, Defs, StatsError, TeamCounts, UnitTypes};
use coilbox_replay::analysis::log::{EventLog, LogLine, LoggedGameOver, UnitEvent};

/// Why a team's count changed: the codes of [`Composition::why`].
pub mod why {
    /// A unit was created and is being built.
    pub const STARTED: u8 = 0;
    /// A unit was finished.
    pub const FINISHED: u8 = 1;
    /// A unit was destroyed: killed, cancelled, reclaimed or self destructed.
    pub const LOST: u8 = 2;
    /// A unit went to another team, as a gift or a capture.
    pub const GIVEN: u8 = 3;
    /// A unit came from another team.
    pub const RECEIVED: u8 = 4;
    /// A start unit the game's own script swapped for another, which is no
    /// death. The unit that replaced it has its own `STARTED` change.
    pub const REPLACED: u8 = 5;
}

pub(crate) struct Composed {
    pub types: UnitTypes,
    pub composition: Composition,
    pub tally: Tally,
    /// Every `lost` row, in the composition's order.
    pub deaths: Vec<Death>,
    /// Damage dealt and taken by each team and unit type.
    pub damage: BTreeMap<(i32, u32), (f64, f64)>,
    /// Damage each team and unit type dealt to each other team and unit type,
    /// from the log's `unit_type_damage` line. `None` for a log without one,
    /// which is any log from before logger version 10.
    pub type_damage: Option<TypeDamage>,
}

/// Damage by attacker team and type, then victim team and type.
pub(crate) type TypeDamage = BTreeMap<(i32, u32, i32, u32), f64>;

/// One unit that was lost, and what the log says killed it.
pub(crate) struct Death {
    pub frame: i32,
    pub unit: i32,
    pub unit_type: u32,
    pub team: i32,
    /// Whether it had been finished.
    pub built: bool,
    pub killer: Option<i32>,
    pub killer_type: Option<u32>,
    pub killer_team: Option<i32>,
    /// Where it died, in elmos.
    pub x: f32,
    pub z: f32,
    /// Its row in the composition.
    row: usize,
}

/// What the composition counted, for the check.
#[derive(Default)]
pub(crate) struct Tally {
    pub created: TeamCounts,
    pub destroyed: TeamCounts,
}

struct Living {
    team: i32,
    unit_type: u32,
    built: bool,
}

/// The unit types the match used, each added the first time a unit of it is
/// created.
struct Types<'a> {
    defs: &'a Defs,
    index: HashMap<i32, u32>,
    columns: UnitTypes,
}

impl Types<'_> {
    fn of(&mut self, def: i32) -> Result<u32, StatsError> {
        if let Some(&index) = self.index.get(&def) {
            return Ok(index);
        }
        let unit = self.defs.get(&def).ok_or(StatsError::UnknownUnitDef(def))?;
        let index = self.columns.name.len() as u32;
        self.columns.name.push(unit.name.clone());
        self.columns.class.push(unit.class());
        self.columns.metal.push(unit.metal_cost);
        self.columns.energy.push(unit.energy_cost);
        self.columns.icon.push(unit.icon_type.clone());
        self.columns
            .mobile
            .get_or_insert_default()
            .push(unit.mobile);
        self.index.insert(def, index);
        Ok(index)
    }
}

impl Composition {
    fn push(&mut self, frame: i32, team: i32, unit_type: u32, why: u8, built: i8, building: i8) {
        self.frame.push(frame);
        self.team.push(team);
        self.unit_type.push(unit_type);
        self.why.push(why);
        self.built.push(built);
        self.building.push(building);
    }

    pub(crate) fn len(&self) -> usize {
        self.frame.len()
    }
}

/// The changes to the composition in frame order, and the unit types they
/// name. A line about a unit that was never created, or a second creation of
/// a living unit, changes nothing, and the check then fails.
pub(crate) fn compose(log: &EventLog, defs: &Defs) -> Result<Composed, StatsError> {
    let mut lines: Vec<(i32, &LogLine)> = log
        .lines
        .iter()
        .filter_map(|line| match line {
            LogLine::UnitCreated(e)
            | LogLine::UnitFinished(e)
            | LogLine::UnitDestroyed(e)
            | LogLine::UnitGiven(e) => Some((e.frame, line)),
            LogLine::StartUnitReplaced(r) => Some((r.frame, line)),
            LogLine::UnitDamage(d) => Some((d.frame, line)),
            LogLine::UnitTypeDamage(d) => Some((d.frame, line)),
            _ => None,
        })
        .collect();
    // Stable, so lines on one frame keep the order the logger wrote them in.
    lines.sort_by_key(|(frame, _)| *frame);

    let mut types = Types {
        defs,
        index: HashMap::new(),
        columns: UnitTypes {
            mobile: Some(Vec::new()),
            ..UnitTypes::default()
        },
    };
    let mut out = Composition::default();
    let mut living: HashMap<i32, Living> = HashMap::new();
    // The change that removed each unit id last, as the engine hands ids out
    // again.
    let mut destroyed_at: HashMap<i32, usize> = HashMap::new();
    let mut replaced_early: HashSet<i32> = HashSet::new();
    // A unit destroyed on the frame it was created can have its
    // `unit_destroyed` line before its `unit_created` line. The 45 minute
    // Beyond All Reason benchmark has one. Each such death, by unit.
    let mut died_unmade: HashMap<i32, &UnitEvent> = HashMap::new();
    let mut deaths = Vec::new();
    let mut damage: BTreeMap<(i32, u32), (f64, f64)> = BTreeMap::new();
    let mut type_damage: Option<TypeDamage> = None;

    for (_, line) in lines {
        match line {
            LogLine::UnitCreated(e) => {
                if living.contains_key(&e.unit) {
                    continue;
                }
                let unit_type = types.of(e.def)?;
                living.insert(
                    e.unit,
                    Living {
                        team: e.team,
                        unit_type,
                        built: false,
                    },
                );
                out.push(e.frame, e.team, unit_type, why::STARTED, 0, 1);
                if let Some(death) = died_unmade.remove(&e.unit).filter(|d| d.frame == e.frame) {
                    let unit = living.remove(&e.unit).expect("inserted above");
                    destroyed_at.insert(e.unit, out.len());
                    deaths.push(death_of(death, &unit, out.len(), &mut types)?);
                    out.push(e.frame, unit.team, unit.unit_type, why::LOST, 0, -1);
                }
            }
            LogLine::UnitFinished(e) => {
                if let Some(unit) = living.get_mut(&e.unit).filter(|u| !u.built) {
                    unit.built = true;
                    out.push(e.frame, unit.team, unit.unit_type, why::FINISHED, 1, -1);
                }
            }
            LogLine::UnitDestroyed(e) => {
                if let Some(unit) = living.remove(&e.unit) {
                    let reason = if replaced_early.remove(&e.unit) {
                        why::REPLACED
                    } else {
                        why::LOST
                    };
                    let (built, building) = counts(&unit, -1);
                    destroyed_at.insert(e.unit, out.len());
                    if reason == why::LOST {
                        deaths.push(death_of(e, &unit, out.len(), &mut types)?);
                    }
                    out.push(e.frame, unit.team, unit.unit_type, reason, built, building);
                } else {
                    died_unmade.insert(e.unit, e);
                }
            }
            LogLine::UnitGiven(e) => {
                if let Some(unit) = living.get_mut(&e.unit) {
                    let (built, building) = counts(unit, 1);
                    out.push(
                        e.frame,
                        unit.team,
                        unit.unit_type,
                        why::GIVEN,
                        -built,
                        -building,
                    );
                    unit.team = e.team;
                    out.push(
                        e.frame,
                        unit.team,
                        unit.unit_type,
                        why::RECEIVED,
                        built,
                        building,
                    );
                }
            }
            LogLine::StartUnitReplaced(r) => match destroyed_at.get(&r.unit) {
                Some(&at) if !living.contains_key(&r.unit) => out.why[at] = why::REPLACED,
                _ => {
                    replaced_early.insert(r.unit);
                }
            },
            LogLine::UnitDamage(d) => {
                let sum = damage.entry((d.team, types.of(d.def)?)).or_default();
                sum.0 += d.dealt.unwrap_or(0.0);
                sum.1 += d.taken.unwrap_or(0.0);
            }
            LogLine::UnitTypeDamage(d) => {
                let pairs = type_damage.get_or_insert_default();
                for e in d.entries() {
                    let key = (
                        e.team,
                        types.of(e.def)?,
                        e.target_team,
                        types.of(e.target_def)?,
                    );
                    *pairs.entry(key).or_default() += e.damage;
                }
            }
            _ => {}
        }
    }

    let mut tally = Tally::default();
    let dying: HashSet<usize> = log
        .game_over()
        .map(|over| {
            over.dying
                .iter()
                .filter_map(|unit| destroyed_at.get(unit).copied())
                .collect()
        })
        .unwrap_or_default();
    for i in 0..out.len() {
        let team = out.team[i];
        match out.why[i] {
            why::STARTED => *tally.created.entry(team).or_default() += 1,
            // The engine counts a unit as died only once it removes it, and the
            // game over line names those it still held.
            why::LOST | why::REPLACED if !dying.contains(&i) => {
                *tally.destroyed.entry(team).or_default() += 1
            }
            _ => {}
        }
    }

    // A death a later `start_unit_replaced` line turned into a replacement.
    deaths.retain(|death| out.why[death.row] == why::LOST);

    Ok(Composed {
        types: types.columns,
        composition: out,
        tally,
        deaths,
        damage,
        type_damage,
    })
}

/// The death of `unit` on its `unit_destroyed` line, which is row `row` of the
/// composition.
fn death_of(
    line: &UnitEvent,
    unit: &Living,
    row: usize,
    types: &mut Types,
) -> Result<Death, StatsError> {
    Ok(Death {
        frame: line.frame,
        unit: line.unit,
        unit_type: unit.unit_type,
        team: unit.team,
        built: unit.built,
        killer: line.attacker,
        killer_type: line.attacker_def.map(|def| types.of(def)).transpose()?,
        killer_team: line.attacker_team,
        x: line.x,
        z: line.z,
        row,
    })
}

/// The changes to the built and building counts that one unit makes.
fn counts(unit: &Living, sign: i8) -> (i8, i8) {
    if unit.built {
        (sign, 0)
    } else {
        (0, sign)
    }
}

/// The counts of units created and destroyed for each team on the game over
/// line against what the composition counted.
pub(crate) fn check(over: &LoggedGameOver, tally: &Tally) -> Result<(), StatsError> {
    let mut differences = Vec::new();
    for team in &over.teams {
        let pairs = [
            ("created", team.units_produced, &tally.created),
            ("destroyed", team.units_died, &tally.destroyed),
        ];
        for (figure, log, counted) in pairs {
            let counted = counted.get(&team.team).copied().unwrap_or(0);
            if i64::from(log) != counted {
                differences.push(CountDifference {
                    team: team.team,
                    figure,
                    log: log.into(),
                    counted,
                });
            }
        }
    }
    if differences.is_empty() {
        Ok(())
    } else {
        Err(StatsError::CountsDiffer(differences))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::by_id;
    use coilbox_replay::unit_def::UnitDef;
    use coilbox_unit_class::UnitClass;

    #[test]
    fn a_building_and_a_unit_that_moves_of_one_class_differ_in_mobile() {
        let defs = [
            UnitDef {
                name: "nanotower".into(),
                builder: true,
                ..Default::default()
            },
            UnitDef {
                name: "conbot".into(),
                builder: true,
                builds: true,
                mobile: true,
                ..Default::default()
            },
        ];
        let defs = by_id(&defs);
        let mut types = Types {
            defs: &defs,
            index: HashMap::new(),
            columns: UnitTypes {
                mobile: Some(Vec::new()),
                ..UnitTypes::default()
            },
        };
        assert_eq!((types.of(1).unwrap(), types.of(2).unwrap()), (0, 1));
        assert_eq!(types.columns.class, vec![UnitClass::Builder; 2]);
        assert_eq!(types.columns.mobile, Some(vec![false, true]));
    }
}
