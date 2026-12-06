//! Value: what each team's finished units were worth by class, from the
//! composition, and what its unfinished ones were worth, from the build
//! progress the track holds.

use std::collections::{BTreeMap, HashMap};
use std::io::{Read, Seek};

use coilbox_replay::unit_def::UnitDef;
use coilbox_track::{status_at, TrackReader};

use crate::{Composition, Resources, StatsError, UnitTypes, Value, CLASSES, VALUE_STEP};

/// The frames the value series is sampled on.
pub(crate) fn sample_frames(first: i32, last: i32, step: u32) -> Vec<i32> {
    let step = step as usize;
    (first..=last).step_by(step).collect()
}

/// Metal and energy of the units still being built, for each team that had
/// any, one entry for each of `frames`.
pub(crate) type Production = BTreeMap<i32, Resources<Vec<f64>>>;

/// Each team's units still being built at each of `frames`, each counted as
/// its build progress times its cost.
pub(crate) fn production<R: Read + Seek>(
    track: &mut TrackReader<R>,
    defs: &[UnitDef],
    frames: &[i32],
) -> Result<Production, StatsError> {
    let costs: HashMap<&str, (f64, f64)> = defs
        .iter()
        .map(|d| {
            (
                d.name.as_str(),
                (d.metal_cost.unwrap_or(0.0), d.energy_cost.unwrap_or(0.0)),
            )
        })
        .collect();
    let names = track.info()?.unit_defs;
    let header = track.header().clone();

    // The samples each window holds. A frame on the edge of two windows is in
    // both, and is read from the later one, as the reader does.
    let mut by_window: BTreeMap<u32, Vec<(usize, u32)>> = BTreeMap::new();
    for (i, &frame) in frames.iter().enumerate() {
        let Ok(frame) = u32::try_from(frame) else {
            continue;
        };
        if frame < header.first_frame || frame > header.last_frame {
            continue;
        }
        by_window
            .entry(header.window_of_frame(frame))
            .or_default()
            .push((i, frame));
    }

    let mut out = Production::new();
    for (k, samples) in by_window {
        let window = track.window(k as usize)?;
        for unit in window.units.iter().map(|wu| &wu.unit) {
            let name = names
                .get(unit.unit_def as usize)
                .map(String::as_str)
                .unwrap_or_default();
            let &(metal, energy) = costs
                .get(name)
                .ok_or_else(|| StatsError::TrackUnitDefUnknown(name.to_string()))?;
            for &(i, frame) in &samples {
                if frame < unit.first_frame || frame > unit.last_frame {
                    continue;
                }
                let Some((_, progress, _)) = status_at(&unit.status, frame) else {
                    continue;
                };
                if progress >= 1.0 {
                    continue;
                }
                let team = out
                    .entry(i32::from(unit.team_at(frame)))
                    .or_insert_with(|| Resources {
                        metal: vec![0.0; frames.len()],
                        energy: vec![0.0; frames.len()],
                    });
                team.metal[i] += metal * progress;
                team.energy[i] += energy * progress;
            }
        }
    }
    Ok(out)
}

/// The value series of every team that owned anything.
pub(crate) fn value(
    composition: &Composition,
    types: &UnitTypes,
    frames: &[i32],
    production: Production,
) -> Value {
    let mut teams: Vec<i32> = composition
        .team
        .iter()
        .copied()
        .chain(production.keys().copied())
        .collect();
    teams.sort_unstable();
    teams.dedup();
    let slot: HashMap<i32, usize> = teams.iter().enumerate().map(|(i, &t)| (t, i)).collect();
    let class_slot = |i: usize| {
        CLASSES
            .iter()
            .position(|c| *c == types.class[i])
            .expect("every class is in CLASSES")
    };

    // Running sums for each team and class.
    let mut metal = vec![[0.0f64; CLASSES.len()]; teams.len()];
    let mut energy = vec![[0.0f64; CLASSES.len()]; teams.len()];
    let empty = || vec![vec![Vec::with_capacity(frames.len()); CLASSES.len()]; teams.len()];
    let mut alive = Resources {
        metal: empty(),
        energy: empty(),
    };

    let mut next = 0;
    for &frame in frames {
        while next < composition.len() && composition.frame[next] <= frame {
            let built = f64::from(composition.built[next]);
            if built != 0.0 {
                let unit_type = composition.unit_type[next] as usize;
                let team = slot[&composition.team[next]];
                let class = class_slot(unit_type);
                metal[team][class] += built * types.metal[unit_type].unwrap_or(0.0);
                energy[team][class] += built * types.energy[unit_type].unwrap_or(0.0);
            }
            next += 1;
        }
        for team in 0..teams.len() {
            for class in 0..CLASSES.len() {
                alive.metal[team][class].push(metal[team][class].round() as i64);
                alive.energy[team][class].push(energy[team][class].round() as i64);
            }
        }
    }

    let rounded = |series: &[f64]| series.iter().map(|v| v.round() as i64).collect::<Vec<_>>();
    let mut in_production = Resources {
        metal: vec![vec![0; frames.len()]; teams.len()],
        energy: vec![vec![0; frames.len()]; teams.len()],
    };
    for (team, series) in &production {
        let at = slot[team];
        in_production.metal[at] = rounded(&series.metal);
        in_production.energy[at] = rounded(&series.energy);
    }

    Value {
        step: VALUE_STEP,
        classes: CLASSES.to_vec(),
        teams,
        alive,
        production: in_production,
    }
}
