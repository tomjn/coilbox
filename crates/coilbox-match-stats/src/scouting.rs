//! Scouting (issue #5747): when each side first had each enemy unit type in
//! line of sight and on radar, and when it first saw each enemy team's start
//! unit and any of its buildings, from the sight the track's status keys hold.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::io::{Read, Seek};

use coilbox_replay::analysis::log::{EventLog, LogLine};
use coilbox_track::{sight_flag, TrackReader};

use crate::{Composition, Scouting, StatsError, UnitTypes};

/// The first recorder version whose tracks always hold sight.
pub(crate) const SIGHT_RECORDER: u16 = 11;

/// The first frame something was in line of sight, and the first it was on
/// radar.
type Firsts = [Option<i32>; 2];

fn earliest(slot: &mut Option<i32>, frame: i32) {
    if slot.is_none_or(|f| frame < f) {
        *slot = Some(frame);
    }
}

/// One track unit, across every window it is in.
struct Seen {
    engine_id: u16,
    unit_def: u16,
    first_frame: u32,
    /// By the side that saw it and the enemy team that held it then.
    by: BTreeMap<(i32, i32), Firsts>,
}

/// The scouting part, or `None` for a track from before recorder version 11,
/// which may hold no sight. `sides` gives each team's side, Gaia's left out.
pub(crate) fn scouting<R: Read + Seek>(
    log: &EventLog,
    track: &mut TrackReader<R>,
    sides: &HashMap<i32, i32>,
    composition: &Composition,
    types: &UnitTypes,
) -> Result<Option<Scouting>, StatsError> {
    let header = track.header().clone();
    if header.recorder_version < SIGHT_RECORDER {
        return Ok(None);
    }
    let names = track.info()?.unit_defs;
    let all_sides: BTreeSet<i32> = sides.values().copied().collect();

    let mut units: BTreeMap<u32, Seen> = BTreeMap::new();
    for k in 0..header.window_count as usize {
        let window = track.window(k)?;
        for unit in window.units.iter().map(|wu| &wu.unit) {
            let seen = units.entry(unit.serial).or_insert_with(|| Seen {
                engine_id: unit.engine_id,
                unit_def: unit.unit_def,
                first_frame: unit.first_frame,
                by: BTreeMap::new(),
            });
            seen.first_frame = seen.first_frame.min(unit.first_frame);
            for key in &unit.status {
                let team = i32::from(unit.team_at(key.frame));
                let Some(&owner) = sides.get(&team) else {
                    continue;
                };
                let frame = key.frame as i32;
                for s in &key.sight {
                    let side = i32::from(s.ally_team);
                    if side == owner || !all_sides.contains(&side) {
                        continue;
                    }
                    let firsts = seen.by.entry((side, team)).or_default();
                    if s.flags & sight_flag::LOS != 0 {
                        earliest(&mut firsts[0], frame);
                    }
                    if s.flags & sight_flag::RADAR != 0 {
                        earliest(&mut firsts[1], frame);
                    }
                }
            }
        }
    }

    let type_of: HashMap<&str, u32> = types
        .name
        .iter()
        .enumerate()
        .map(|(i, n)| (n.as_str(), i as u32))
        .collect();
    let building = |t: u32| {
        types
            .mobile
            .as_ref()
            .and_then(|m| m.get(t as usize))
            .is_some_and(|mobile| !mobile)
    };

    // Every enemy unit type of each side, seen or not.
    let mut by_type: BTreeMap<(i32, u32), Firsts> = BTreeMap::new();
    for i in 0..composition.len() {
        let Some(&owner) = sides.get(&composition.team[i]) else {
            continue;
        };
        for &side in all_sides.iter().filter(|&&s| s != owner) {
            by_type.entry((side, composition.unit_type[i])).or_default();
        }
    }
    let mut by_team: BTreeMap<(i32, i32), [Option<i32>; 2]> = BTreeMap::new();
    for (&team, &owner) in sides {
        for &side in all_sides.iter().filter(|&&s| s != owner) {
            by_team.entry((side, team)).or_default();
        }
    }

    // The track units that were start units, matched from the log by the
    // engine's id and the frame each was made on, as the engine hands a dead
    // unit's id out again.
    let mut start_units: BTreeSet<u32> = BTreeSet::new();
    for line in &log.lines {
        let (id, frame) = match line {
            LogLine::UnitCreated(e) if e.start_unit == Some(true) => (e.unit, e.frame),
            LogLine::StartUnitReplaced(r) => (r.by, r.frame),
            _ => continue,
        };
        let matched = units
            .iter()
            .filter(|(_, u)| i32::from(u.engine_id) == id)
            .min_by_key(|(_, u)| (i64::from(u.first_frame) - i64::from(frame)).abs());
        if let Some((&serial, _)) = matched {
            start_units.insert(serial);
        }
    }

    for (serial, unit) in &units {
        let name = names
            .get(unit.unit_def as usize)
            .map(String::as_str)
            .unwrap_or_default();
        let Some(&t) = type_of.get(name) else {
            continue;
        };
        let start = start_units.contains(serial);
        for (&(side, team), firsts) in &unit.by {
            let row = by_type.entry((side, t)).or_default();
            for (slot, first) in row.iter_mut().zip(firsts) {
                if let Some(frame) = *first {
                    earliest(slot, frame);
                }
            }
            let Some(los) = firsts[0] else {
                continue;
            };
            let row = by_team.entry((side, team)).or_default();
            if start {
                earliest(&mut row[0], los);
            }
            if building(t) {
                earliest(&mut row[1], los);
            }
        }
    }

    let mut out = Scouting::default();
    for ((side, t), [seen, radar]) in by_type {
        out.types.side.push(side);
        out.types.unit_type.push(t);
        out.types.seen.push(seen);
        out.types.radar.push(radar);
    }
    for ((side, team), [start, building]) in by_team {
        out.teams.side.push(side);
        out.teams.team.push(team);
        out.teams.start_unit.push(start);
        out.teams.building.push(building);
    }
    Ok(Some(out))
}
