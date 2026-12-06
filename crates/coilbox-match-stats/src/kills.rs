//! Kills: each unit lost, what killed it and what it was worth, and what each
//! team did with each unit type.

use std::collections::BTreeMap;
use std::io::{Read, Seek};

use coilbox_track::{status_at, TrackReader};

use crate::composition::{why, Death, TypeDamage};
use crate::{Composition, Kills, Matchups, StatsError, TeamUnitTypes, UnitTypes};

/// How much of each death's unit had been built when it died, as a fraction.
/// A finished unit is 1. An unfinished one is its build progress in the track
/// at its death, and 0 when the track does not hold it.
pub(crate) fn progress<R: Read + Seek>(
    track: &mut TrackReader<R>,
    deaths: &[Death],
) -> Result<Vec<f64>, StatsError> {
    let header = track.header().clone();
    let mut out: Vec<f64> = deaths
        .iter()
        .map(|d| if d.built { 1.0 } else { 0.0 })
        .collect();
    if header.window_count == 0 {
        return Ok(out);
    }

    // A unit's last frame in the track can be the frame before its death, and
    // that frame can be in the window before the death's.
    let mut by_window: BTreeMap<u32, Vec<usize>> = BTreeMap::new();
    for (i, death) in deaths.iter().enumerate() {
        let Ok(frame) = u32::try_from(death.frame) else {
            continue;
        };
        if death.built {
            continue;
        }
        for f in [frame.saturating_sub(1), frame] {
            let list = by_window.entry(header.window_of_frame(f)).or_default();
            if list.last() != Some(&i) {
                list.push(i);
            }
        }
    }

    // The last frame of the track unit each death was read from.
    let mut found: Vec<Option<u32>> = vec![None; deaths.len()];
    for (k, list) in by_window {
        let window = track.window(k as usize)?;
        for i in list {
            let death = &deaths[i];
            let (Ok(id), Ok(frame)) = (u16::try_from(death.unit), u32::try_from(death.frame))
            else {
                continue;
            };
            // The engine hands a unit's id out again after it dies, so the unit
            // is the one with the id that lasted up to its death.
            for unit in window.units.iter().map(|wu| &wu.unit) {
                let lasted = unit.first_frame <= frame && unit.last_frame + 1 >= frame;
                if unit.engine_id != id || !lasted {
                    continue;
                }
                if found[i].is_some_and(|last| last >= unit.last_frame) {
                    continue;
                }
                if let Some(status) = status_at(&unit.status, frame.min(unit.last_frame)) {
                    out[i] = status.build.clamp(0.0, 1.0);
                    found[i] = Some(unit.last_frame);
                }
            }
        }
    }
    Ok(out)
}

/// The kills list, from the deaths and how much of each had been built.
pub(crate) fn kills(deaths: &[Death], progress: &[f64], types: &UnitTypes) -> Kills {
    let mut out = Kills::default();
    for (death, &built) in deaths.iter().zip(progress) {
        let t = death.unit_type as usize;
        out.frame.push(death.frame);
        out.unit.push(death.unit);
        out.unit_type.push(death.unit_type);
        out.team.push(death.team);
        out.killer.push(death.killer);
        out.killer_type.push(death.killer_type);
        out.killer_team.push(death.killer_team);
        out.metal
            .push((built * types.metal[t].unwrap_or(0.0)).round() as i64);
        out.energy
            .push((built * types.energy[t].unwrap_or(0.0)).round() as i64);
    }
    out
}

#[derive(Default)]
struct Row {
    built: u32,
    lost: u32,
    kills: u32,
    killed_metal: i64,
    killed_energy: i64,
    dealt: f64,
    taken: f64,
}

/// What each team did with each unit type. A kill counts for the killer's
/// team and unit type when the engine named both and the unit killed was
/// another team's.
pub(crate) fn team_unit_types(
    composition: &Composition,
    kills: &Kills,
    damage: &BTreeMap<(i32, u32), (f64, f64)>,
) -> TeamUnitTypes {
    let mut rows: BTreeMap<(i32, u32), Row> = BTreeMap::new();
    for i in 0..composition.len() {
        let key = (composition.team[i], composition.unit_type[i]);
        match composition.why[i] {
            why::FINISHED => rows.entry(key).or_default().built += 1,
            why::LOST => rows.entry(key).or_default().lost += 1,
            _ => {}
        }
    }
    for i in 0..kills.frame.len() {
        let (Some(team), Some(unit_type)) = (kills.killer_team[i], kills.killer_type[i]) else {
            continue;
        };
        if team == kills.team[i] {
            continue;
        }
        let row = rows.entry((team, unit_type)).or_default();
        row.kills += 1;
        row.killed_metal += kills.metal[i];
        row.killed_energy += kills.energy[i];
    }
    for (&key, &(dealt, taken)) in damage {
        let row = rows.entry(key).or_default();
        row.dealt += dealt;
        row.taken += taken;
    }

    let mut out = TeamUnitTypes::default();
    for ((team, unit_type), row) in rows {
        out.team.push(team);
        out.unit_type.push(unit_type);
        out.built.push(row.built);
        out.lost.push(row.lost);
        out.kills.push(row.kills);
        out.killed_metal.push(row.killed_metal);
        out.killed_energy.push(row.killed_energy);
        out.damage_dealt.push(row.dealt.round() as i64);
        out.damage_taken.push(row.taken.round() as i64);
    }
    out
}

#[derive(Default)]
struct Matchup {
    damage: f64,
    kills: u32,
    killed_metal: i64,
    killed_energy: i64,
}

/// What each team and unit type did to each other team and unit type. Kills
/// and value killed come from the kills list by the rule
/// [`team_unit_types`] counts kills by, so a team and type's kills here add
/// up to its kills there. Damage comes from the log's `unit_type_damage` line,
/// and is `None` when the log has none.
pub(crate) fn matchups(kills: &Kills, type_damage: Option<&TypeDamage>) -> Matchups {
    let mut rows: BTreeMap<(i32, u32, i32, u32), Matchup> = BTreeMap::new();
    for i in 0..kills.frame.len() {
        let (Some(team), Some(unit_type)) = (kills.killer_team[i], kills.killer_type[i]) else {
            continue;
        };
        if team == kills.team[i] {
            continue;
        }
        let row = rows
            .entry((team, unit_type, kills.team[i], kills.unit_type[i]))
            .or_default();
        row.kills += 1;
        row.killed_metal += kills.metal[i];
        row.killed_energy += kills.energy[i];
    }
    for (&key, &damage) in type_damage.into_iter().flatten() {
        rows.entry(key).or_default().damage += damage;
    }

    let mut out = Matchups {
        damage: type_damage.map(|_| Vec::new()),
        ..Matchups::default()
    };
    for ((team, unit_type, target_team, target_type), row) in rows {
        out.team.push(team);
        out.unit_type.push(unit_type);
        out.target_team.push(target_team);
        out.target_type.push(target_type);
        if let Some(damage) = &mut out.damage {
            damage.push(row.damage.round() as i64);
        }
        out.kills.push(row.kills);
        out.killed_metal.push(row.killed_metal);
        out.killed_energy.push(row.killed_energy);
    }
    out
}
