//! Battles: deaths and damage close together in place and time, joined into
//! fights, with what each team lost there and what it had there.
//!
//! The map is cut into square cells of [`BattleRules::cell`] elmos and time
//! into the log's damage stretches. A cell in one stretch is active when the
//! damage done in it reaches [`BattleRules::min_cell_damage`] or a unit was
//! killed in it by another team. Active cells that touch, side or corner, and
//! whose stretches start at most [`BattleRules::quiet_frames`] apart join into
//! one group. A group with at least [`BattleRules::min_deaths`] kills is a
//! battle.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::io::{Read, Seek};

use coilbox_replay::analysis::log::{EventLog, LogLine};
use coilbox_track::{status_at, transform_at, TrackReader};

use crate::composition::Death;
use crate::{BattleRules, Battles, Kills, StatsError, UnitTypes};

/// The rules this version finds battles with. They were chosen by reading the
/// battles found in the two benchmark matches the format page measures.
/// `damage_frames` is the log's own, which is 450 from every logger so far.
pub const RULES: BattleRules = BattleRules {
    damage_frames: 450,
    cell: 384,
    quiet_frames: 900,
    min_cell_damage: 2000.0,
    min_deaths: 2,
    margin: 256,
    presence_frames: 150,
    sample_step: 30,
};

/// The first recorder version whose features hold their metal.
const FEATURE_METAL_RECORDER: u16 = 8;

/// One cell in one stretch.
type Key = (i32, i32, i32);

#[derive(Default)]
struct Node {
    damage: f64,
    deaths: Vec<usize>,
    first: i32,
    last: i32,
    min: [f64; 2],
    max: [f64; 2],
    dealt: BTreeMap<i32, f64>,
    taken: BTreeMap<i32, f64>,
}

impl Node {
    fn new(first: i32, last: i32) -> Self {
        Node {
            first,
            last,
            min: [f64::INFINITY; 2],
            max: [f64::NEG_INFINITY; 2],
            ..Node::default()
        }
    }

    fn cover(&mut self, min: [f64; 2], max: [f64; 2]) {
        for i in 0..2 {
            self.min[i] = self.min[i].min(min[i]);
            self.max[i] = self.max[i].max(max[i]);
        }
    }
}

/// One battle before the track is read.
pub(crate) struct Found {
    pub start: i32,
    pub end: i32,
    pub min: [f64; 2],
    pub max: [f64; 2],
    /// Indices into the deaths, in frame order.
    pub deaths: Vec<usize>,
    pub dealt: BTreeMap<i32, f64>,
    pub taken: BTreeMap<i32, f64>,
}

impl Found {
    fn holds(&self, x: f64, z: f64, margin: f64) -> bool {
        x >= self.min[0] - margin
            && x <= self.max[0] + margin
            && z >= self.min[1] - margin
            && z <= self.max[1] + margin
    }
}

/// Whether a death counts as fighting: a unit killed by another team's.
fn fought(death: &Death) -> bool {
    death.killer_team.is_some_and(|team| team != death.team)
}

fn find_root(parent: &mut [usize], mut i: usize) -> usize {
    while parent[i] != i {
        parent[i] = parent[parent[i]];
        i = parent[i];
    }
    i
}

/// The battles in a log, or `None` for a log with no damage lines to find them
/// from. `last_frame` is the match's last frame, which no battle runs past.
pub(crate) fn find(
    log: &EventLog,
    deaths: &[Death],
    rules: &BattleRules,
    last_frame: i32,
) -> Option<Vec<Found>> {
    let header = log.header()?;
    let stretch = header.damage_frames;
    if stretch <= 0 || header.grid_width == 0 || header.grid_height == 0 {
        return None;
    }
    let cell = f64::from(rules.cell);
    let cell_w = f64::from(header.map_size_x) / f64::from(header.grid_width);
    let cell_h = f64::from(header.map_size_z) / f64::from(header.grid_height);
    let bucket = |x: f64, z: f64| ((x / cell).floor() as i32, (z / cell).floor() as i32);

    let mut nodes: HashMap<Key, Node> = HashMap::new();
    for line in &log.lines {
        let LogLine::Damage(d) = line else {
            continue;
        };
        let Some(team) = d.team.filter(|&team| team != d.target) else {
            continue;
        };
        let s = d.frame.div_euclid(stretch);
        for &[c, amount] in d.at.as_chunks::<2>().0 {
            let c = c as u32;
            let (col, row) = (c % header.grid_width, c / header.grid_width);
            let min = [f64::from(col) * cell_w, f64::from(row) * cell_h];
            let max = [min[0] + cell_w, min[1] + cell_h];
            let (bx, bz) = bucket((min[0] + max[0]) / 2.0, (min[1] + max[1]) / 2.0);
            let node = nodes
                .entry((s, bx, bz))
                .or_insert_with(|| Node::new(s * stretch, s * stretch + stretch - 1));
            node.damage += amount;
            node.cover(min, max);
            *node.dealt.entry(team).or_default() += amount;
            *node.taken.entry(d.target).or_default() += amount;
        }
    }
    for (i, death) in deaths.iter().enumerate() {
        if !fought(death) {
            continue;
        }
        let (x, z) = (f64::from(death.x), f64::from(death.z));
        let s = death.frame.div_euclid(stretch);
        let (bx, bz) = bucket(x, z);
        let node = nodes
            .entry((s, bx, bz))
            .or_insert_with(|| Node::new(death.frame, death.frame));
        node.deaths.push(i);
        node.first = node.first.min(death.frame);
        node.last = node.last.max(death.frame);
        node.cover([x, z], [x, z]);
    }
    nodes.retain(|_, n| !n.deaths.is_empty() || n.damage >= rules.min_cell_damage);

    // Join the active cells that touch and follow each other in time.
    let mut keys: Vec<Key> = nodes.keys().copied().collect();
    keys.sort_unstable();
    let index: HashMap<Key, usize> = keys.iter().enumerate().map(|(i, &k)| (k, i)).collect();
    let mut parent: Vec<usize> = (0..keys.len()).collect();
    let gap = (rules.quiet_frames as i32 / stretch).max(1);
    for (i, &(s, bx, bz)) in keys.iter().enumerate() {
        for ds in 0..=gap {
            for dx in -1..=1 {
                for dz in -1..=1 {
                    if let Some(&j) = index.get(&(s - ds, bx + dx, bz + dz)) {
                        let (a, b) = (find_root(&mut parent, i), find_root(&mut parent, j));
                        parent[a.max(b)] = a.min(b);
                    }
                }
            }
        }
    }

    let mut groups: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
    for i in 0..keys.len() {
        let root = find_root(&mut parent, i);
        groups.entry(root).or_default().push(i);
    }
    let mut out: Vec<Found> = Vec::new();
    for members in groups.values() {
        let mut found = Found {
            start: i32::MAX,
            end: i32::MIN,
            min: [f64::INFINITY; 2],
            max: [f64::NEG_INFINITY; 2],
            deaths: Vec::new(),
            dealt: BTreeMap::new(),
            taken: BTreeMap::new(),
        };
        for &m in members {
            let node = &nodes[&keys[m]];
            found.start = found.start.min(node.first);
            found.end = found.end.max(node.last);
            for i in 0..2 {
                found.min[i] = found.min[i].min(node.min[i]);
                found.max[i] = found.max[i].max(node.max[i]);
            }
            found.deaths.extend(&node.deaths);
            for (&team, &v) in &node.dealt {
                *found.dealt.entry(team).or_default() += v;
            }
            for (&team, &v) in &node.taken {
                *found.taken.entry(team).or_default() += v;
            }
        }
        if (found.deaths.len() as u32) < rules.min_deaths {
            continue;
        }
        found.deaths.sort_unstable();
        found.end = found.end.min(last_frame);
        out.push(found);
    }
    out.sort_by_key(|f| (f.start, f.end));
    Some(out)
}

/// What one battle saw of one track unit.
struct Seen {
    team: i32,
    unit_type: u32,
    samples: u32,
    build: f64,
    lost: bool,
}

/// The track unit a death was matched to: its serial, last frame, and build
/// progress at the death.
type Match = (u32, u32, f64);

/// The battles part, from the battles found and the track: the units each
/// team had in each battle's area, and the wrecks left there.
pub(crate) fn measure<R: Read + Seek>(
    track: &mut TrackReader<R>,
    found: &[Found],
    deaths: &[Death],
    kills: &Kills,
    types: &UnitTypes,
    rules: &BattleRules,
) -> Result<(Battles, bool), StatsError> {
    let header = track.header().clone();
    let q = track.quantiser()?;
    let names = track.info()?.unit_defs;
    let type_of: HashMap<&str, u32> = types
        .name
        .iter()
        .enumerate()
        .map(|(i, n)| (n.as_str(), i as u32))
        .collect();
    let margin = f64::from(rules.margin);
    let step = rules.sample_step.max(1) as usize;

    // The samples and the deaths each window holds.
    let mut samples: BTreeMap<u32, Vec<(usize, u32)>> = BTreeMap::new();
    let mut losses: BTreeMap<u32, BTreeSet<(usize, usize)>> = BTreeMap::new();
    if header.window_count > 0 {
        for (b, battle) in found.iter().enumerate() {
            let from = u32::try_from(battle.start)
                .unwrap_or(0)
                .max(header.first_frame);
            let to = u32::try_from(battle.end)
                .unwrap_or(0)
                .min(header.last_frame);
            for frame in (from..=to).step_by(step) {
                samples
                    .entry(header.window_of_frame(frame))
                    .or_default()
                    .push((b, frame));
            }
            for &d in &battle.deaths {
                let Ok(frame) = u32::try_from(deaths[d].frame) else {
                    continue;
                };
                for f in [frame.saturating_sub(1), frame] {
                    if f >= header.first_frame && f <= header.last_frame {
                        losses
                            .entry(header.window_of_frame(f))
                            .or_default()
                            .insert((b, d));
                    }
                }
            }
        }
    }
    let windows: BTreeSet<u32> = samples.keys().chain(losses.keys()).copied().collect();

    let mut seen: Vec<HashMap<u32, Seen>> = found.iter().map(|_| HashMap::new()).collect();
    // The track unit each battle's death was, by the earliest last frame
    // that reaches the death, as the engine hands a dead unit's id out again.
    let mut matched: HashMap<(usize, usize), Match> = HashMap::new();
    for k in windows {
        let window = track.window(k as usize)?;
        let none = Vec::new();
        let here = samples.get(&k).unwrap_or(&none);
        let lost_here = losses.get(&k);
        for unit in window.units.iter().map(|wu| &wu.unit) {
            let name = names
                .get(unit.unit_def as usize)
                .map(String::as_str)
                .unwrap_or_default();
            let Some(&unit_type) = type_of.get(name) else {
                continue;
            };
            for &(b, frame) in here {
                if frame < unit.first_frame || frame > unit.last_frame {
                    continue;
                }
                let Some((pos, _)) = transform_at(&unit.transform, &q, frame) else {
                    continue;
                };
                if !found[b].holds(pos[0], pos[2], margin) {
                    continue;
                }
                let build = status_at(&unit.status, frame).map_or(1.0, |s| s.build);
                let entry = seen[b].entry(unit.serial).or_insert_with(|| Seen {
                    team: i32::from(unit.team_at(frame)),
                    unit_type,
                    samples: 0,
                    build,
                    lost: false,
                });
                entry.samples += 1;
                entry.build = build;
            }
            for &(b, d) in lost_here.into_iter().flatten() {
                let death = &deaths[d];
                let frame = death.frame as u32;
                let lasted = unit.first_frame <= frame && unit.last_frame + 1 >= frame;
                if i32::from(unit.engine_id) != death.unit || !lasted {
                    continue;
                }
                if matched
                    .get(&(b, d))
                    .is_some_and(|&(_, last, _)| last <= unit.last_frame)
                {
                    continue;
                }
                let build =
                    status_at(&unit.status, frame.min(unit.last_frame)).map_or(1.0, |s| s.build);
                matched.insert((b, d), (unit.serial, unit.last_frame, build));
            }
        }
    }

    let features = track.features()?;
    let has_metal = header.recorder_version >= FEATURE_METAL_RECORDER;
    let presence = rules.presence_frames.div_ceil(rules.sample_step.max(1));

    let mut out = Battles::default();
    for (b, battle) in found.iter().enumerate() {
        // Each lost unit is in the battle whatever its samples say.
        let mut unmatched: Vec<usize> = Vec::new();
        for &d in &battle.deaths {
            match matched.get(&(b, d)) {
                Some(&(serial, _, build)) => {
                    let death = &deaths[d];
                    let entry = seen[b].entry(serial).or_insert_with(|| Seen {
                        team: death.team,
                        unit_type: death.unit_type,
                        samples: 0,
                        build,
                        lost: true,
                    });
                    entry.lost = true;
                    entry.team = death.team;
                    entry.build = build;
                }
                None => unmatched.push(d),
            }
        }

        #[derive(Default)]
        struct TeamRow {
            lost: u32,
            lost_metal: i64,
            lost_energy: i64,
            present: u32,
            present_metal: f64,
            present_energy: f64,
        }
        let mut teams: BTreeMap<i32, TeamRow> = BTreeMap::new();
        let mut by_type: BTreeMap<(i32, u32), (u32, u32)> = BTreeMap::new();
        for &d in &battle.deaths {
            let death = &deaths[d];
            let row = teams.entry(death.team).or_default();
            row.lost += 1;
            row.lost_metal += kills.metal[d];
            row.lost_energy += kills.energy[d];
            by_type.entry((death.team, death.unit_type)).or_default().0 += 1;
        }
        let cost = |t: u32, build: f64| {
            let t = t as usize;
            let build = build.clamp(0.0, 1.0);
            (
                types.metal[t].unwrap_or(0.0) * build,
                types.energy[t].unwrap_or(0.0) * build,
            )
        };
        let present = seen[b]
            .values()
            .filter(|s| s.lost || s.samples >= presence)
            .map(|s| (s.team, s.unit_type, cost(s.unit_type, s.build)))
            .chain(unmatched.iter().map(|&d| {
                let death = &deaths[d];
                let value = (kills.metal[d] as f64, kills.energy[d] as f64);
                (death.team, death.unit_type, value)
            }));
        for (team, unit_type, (metal, energy)) in present {
            let row = teams.entry(team).or_default();
            row.present += 1;
            row.present_metal += metal;
            row.present_energy += energy;
            by_type.entry((team, unit_type)).or_default().1 += 1;
        }
        for &team in battle.dealt.keys().chain(battle.taken.keys()) {
            teams.entry(team).or_default();
        }

        let index = out.start.len() as u32;
        out.start.push(battle.start);
        out.end.push(battle.end);
        out.min_x.push(battle.min[0].floor() as i32);
        out.min_z.push(battle.min[1].floor() as i32);
        out.max_x.push(battle.max[0].ceil() as i32);
        out.max_z.push(battle.max[1].ceil() as i32);
        out.wreck_metal.push(has_metal.then(|| {
            features
                .iter()
                .filter(|f| {
                    i64::from(f.first_frame) >= i64::from(battle.start)
                        && i64::from(f.first_frame) <= i64::from(battle.end)
                        && i64::from(f.last_frame) >= i64::from(battle.end)
                        && battle.holds(
                            q.position_value(f.position[0]),
                            q.position_value(f.position[2]),
                            margin,
                        )
                })
                .map(|f| i64::from(f.metal.unwrap_or(0)))
                .sum()
        }));
        for (team, row) in teams {
            let t = &mut out.teams;
            t.battle.push(index);
            t.team.push(team);
            t.lost.push(row.lost);
            t.lost_metal.push(row.lost_metal);
            t.lost_energy.push(row.lost_energy);
            t.damage_dealt
                .push(battle.dealt.get(&team).copied().unwrap_or(0.0).round() as i64);
            t.damage_taken
                .push(battle.taken.get(&team).copied().unwrap_or(0.0).round() as i64);
            t.present.push(row.present);
            t.present_metal.push(row.present_metal.round() as i64);
            t.present_energy.push(row.present_energy.round() as i64);
        }
        for ((team, unit_type), (lost, present)) in by_type {
            let t = &mut out.types;
            t.battle.push(index);
            t.team.push(team);
            t.unit_type.push(unit_type);
            t.lost.push(lost);
            t.present.push(present);
        }
    }
    Ok((out, has_metal))
}
