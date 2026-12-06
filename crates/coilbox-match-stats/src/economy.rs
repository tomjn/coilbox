//! Economy (issue #5645): when each team stalled on metal or energy, what it
//! lost to full storage, when its factories stood idle and how much of its
//! build power had no work.

use std::collections::{BTreeMap, HashMap};
use std::io::{Read, Seek};

use coilbox_replay::analysis::log::{EventLog, LogLine};
use coilbox_track::{status_at, value_at, value_code, TrackReader, ValueKey, Window};
use coilbox_unit_class::UnitClass;

use crate::{Defs, Economy, EconomyRules, EconomyStretches, Resources, StatsError};

/// The rules the economy part is worked out with.
pub const RULES: EconomyRules = EconomyRules {
    step: 30,
    stall_pull_frames: 1,
    min_excess: 1,
    min_factory_idle: 90,
    builder_step: 150,
};

/// The codes of [`EconomyStretches::kind`].
pub mod kind {
    pub const METAL_STALL: u8 = 0;
    pub const ENERGY_STALL: u8 = 1;
    pub const METAL_EXCESS: u8 = 2;
    pub const ENERGY_EXCESS: u8 = 3;
    pub const IDLE_FACTORY: u8 = 4;
}

/// The first recorder version whose tracks hold the team numbers.
const TEAM_NUMBERS_RECORDER: u16 = 4;

/// The frames the engine's pull, income and excess are each a sum over
/// (`TEAM_SLOWUPDATE_RATE`).
const SLOW_UPDATE: f64 = 30.0;

/// A share of the whole, in ten thousandths.
const WHOLE: i64 = 10_000;

/// One stretch before it goes into the columns.
struct Stretch {
    team: i32,
    kind: u8,
    start: i32,
    end: i32,
    unit: Option<i32>,
    amount: Option<i64>,
}

/// The economy part, and whether the track held the team numbers that the
/// stalls and the excess need.
pub(crate) fn economy<R: Read + Seek>(
    log: &EventLog,
    track: &mut TrackReader<R>,
    defs: &Defs,
    teams: &[i32],
    first_frame: i32,
    last_frame: i32,
    rules: &EconomyRules,
) -> Result<(Economy, bool), StatsError> {
    let slot: HashMap<i32, usize> = teams.iter().enumerate().map(|(i, &t)| (t, i)).collect();
    let mut stretches = Vec::new();

    let numbers = team_numbers(track, teams, first_frame, last_frame, rules, &mut stretches)?;
    let (factory_frames, idle_factory_frames) =
        factories(log, defs, &slot, last_frame, rules, &mut stretches);
    let builders = builders(track, defs, &slot, first_frame, last_frame, rules)?;

    stretches.sort_by_key(|s| (s.start, s.team, s.kind, s.unit));
    let mut columns = EconomyStretches::default();
    for s in stretches {
        columns.team.push(s.team);
        columns.kind.push(s.kind);
        columns.start.push(s.start);
        columns.end.push(s.end);
        columns.unit.push(s.unit);
        columns.amount.push(s.amount);
    }
    let has_numbers = numbers.is_some();
    let (stall_frames, excess, excess_frames) = match numbers {
        Some(n) => (Some(n.stall_frames), Some(n.excess), Some(n.excess_frames)),
        None => (None, None, None),
    };
    Ok((
        Economy {
            teams: teams.to_vec(),
            stall_frames,
            excess,
            excess_frames,
            factory_frames,
            idle_factory_frames,
            builder_frames: builders.frames,
            idle_builder_frames: builders.idle_frames,
            idle_builders: builders.idle_share,
            stretches: columns,
        },
        has_numbers,
    ))
}

/// The totals the team numbers give, each team in the order of `teams`.
struct Numbers {
    stall_frames: Resources<Vec<u32>>,
    excess: Resources<Vec<i64>>,
    excess_frames: Resources<Vec<u32>>,
}

/// One team's run of steps of one kind that is still open.
#[derive(Default)]
struct Run {
    start: Option<i32>,
    amount: f64,
}

/// The codes of one resource that a step is judged on.
const HELD: usize = 0;
const PULL: usize = 1;
const INCOME: usize = 2;
const EXCESS: usize = 3;
const CODES: [u16; 4] = [
    value_code::HELD,
    value_code::PULL,
    value_code::INCOME,
    value_code::EXCESS,
];

/// Stalls and excess from the track's team numbers, a step at a time. `None`
/// for a track from before recorder version 4, which has none.
fn team_numbers<R: Read + Seek>(
    track: &mut TrackReader<R>,
    teams: &[i32],
    first_frame: i32,
    last_frame: i32,
    rules: &EconomyRules,
    stretches: &mut Vec<Stretch>,
) -> Result<Option<Numbers>, StatsError> {
    let header = track.header().clone();
    if header.recorder_version < TEAM_NUMBERS_RECORDER {
        return Ok(None);
    }
    fn zeros<T: Clone + Default>(n: usize) -> Resources<Vec<T>> {
        Resources {
            metal: vec![T::default(); n],
            energy: vec![T::default(); n],
        }
    }
    let mut out = Numbers {
        stall_frames: zeros(teams.len()),
        excess: zeros(teams.len()),
        excess_frames: zeros(teams.len()),
    };
    // Team, then resource, then stall and excess.
    let mut runs: Vec<[[Run; 2]; 2]> = (0..teams.len()).map(|_| Default::default()).collect();

    let first = first_frame.max(header.first_frame as i32);
    let last = last_frame.min(header.last_frame as i32);
    let mut window: Option<Window> = None;
    // Where each team's codes are in the window's numbers: team, then
    // resource, then code.
    let mut found: Vec<[[Option<usize>; 4]; 2]> = Vec::new();
    let mut start = first;
    while start <= last {
        let end = (start + rules.step as i32).min(last + 1);
        // What the step holds for each team and resource: whether it stalled
        // and what was lost to full storage.
        let mut stalled = vec![[false; 2]; teams.len()];
        let mut lost = vec![[0.0f64; 2]; teams.len()];
        for frame in start..end {
            let f = frame as u32;
            let k = header.window_of_frame(f) as usize;
            if window.as_ref().is_none_or(|w| w.index != k) {
                let w = track.window(k)?;
                found = teams
                    .iter()
                    .map(|&team| {
                        [0, value_code::ENERGY].map(|base| CODES.map(|c| find(&w, team, base + c)))
                    })
                    .collect();
                window = Some(w);
            }
            let w = window.as_ref().expect("loaded above");
            for t in 0..teams.len() {
                for r in 0..2 {
                    let v = |i: usize| found[t][r][i].map_or(0.0, |n| at(&w.values[n].keys, f));
                    let (held, pull, income) = (v(HELD), v(PULL), v(INCOME));
                    let near_nothing = pull / SLOW_UPDATE * f64::from(rules.stall_pull_frames);
                    if pull > income && held < near_nothing {
                        stalled[t][r] = true;
                    }
                    lost[t][r] += v(EXCESS).max(0.0) / SLOW_UPDATE;
                }
            }
        }
        for (t, &team) in teams.iter().enumerate() {
            for r in 0..2 {
                let excess = lost[t][r] >= f64::from(rules.min_excess);
                for (which, on) in [stalled[t][r], excess].into_iter().enumerate() {
                    let run = &mut runs[t][r][which];
                    if on {
                        run.start.get_or_insert(start);
                        run.amount += lost[t][r];
                        let frames = (end - start) as u32;
                        if which == 0 {
                            pick(&mut out.stall_frames, r)[t] += frames;
                        } else {
                            pick(&mut out.excess_frames, r)[t] += frames;
                        }
                    } else {
                        pick(&mut out.excess, r)[t] += close(run, team, r, which, start, stretches);
                    }
                }
            }
        }
        start = end;
    }
    for (t, &team) in teams.iter().enumerate() {
        for (r, resource) in runs[t].iter_mut().enumerate() {
            for (which, run) in resource.iter_mut().enumerate() {
                pick(&mut out.excess, r)[t] += close(run, team, r, which, last + 1, stretches);
            }
        }
    }
    Ok(Some(out))
}

fn pick<T>(pair: &mut Resources<T>, resource: usize) -> &mut T {
    if resource == 0 {
        &mut pair.metal
    } else {
        &mut pair.energy
    }
}

/// End an open run of stalls (`which` 0) or excess (`which` 1) at `end`, and
/// give the whole metal or energy its stretch says was lost, so a team's total
/// is its stretches' amounts added up.
fn close(
    run: &mut Run,
    team: i32,
    resource: usize,
    which: usize,
    end: i32,
    out: &mut Vec<Stretch>,
) -> i64 {
    let Some(start) = run.start.take() else {
        return 0;
    };
    let amount = std::mem::take(&mut run.amount);
    let kind = match (which, resource) {
        (0, 0) => kind::METAL_STALL,
        (0, _) => kind::ENERGY_STALL,
        (_, 0) => kind::METAL_EXCESS,
        _ => kind::ENERGY_EXCESS,
    };
    out.push(Stretch {
        team,
        kind,
        start,
        end,
        unit: None,
        amount: (which == 1).then(|| amount.round() as i64),
    });
    out.last().and_then(|s| s.amount).unwrap_or(0)
}

/// Where one team's number is in a window's numbers.
fn find(window: &Window, team: i32, code: u16) -> Option<usize> {
    let team = u8::try_from(team).ok()?;
    window
        .values
        .iter()
        .position(|v| v.team == team && v.code == code)
}

fn at(keys: &[ValueKey], frame: u32) -> f64 {
    value_at(keys, frame).unwrap_or(0.0)
}

/// One finished factory while it lives.
struct Factory {
    team: i32,
    /// The frame it was finished or last changed team.
    owned_since: i32,
    /// The units it is building.
    building: u32,
    /// The frame it last had nothing to build, while it has nothing.
    idle_since: Option<i32>,
}

/// Each team's frames of finished factories and of idle ones, from the log,
/// adding each idle stretch at least `rules.min_factory_idle` long to
/// `stretches`. Only those stretches count towards the idle total.
fn factories(
    log: &EventLog,
    defs: &Defs,
    slot: &HashMap<i32, usize>,
    last_frame: i32,
    rules: &EconomyRules,
    stretches: &mut Vec<Stretch>,
) -> (Vec<u32>, Vec<u32>) {
    let is_factory = |def: i32| {
        defs.get(&def)
            .is_some_and(|d| d.class() == UnitClass::Factory)
    };
    let mut lines: Vec<&LogLine> = log
        .lines
        .iter()
        .filter(|line| {
            matches!(
                line,
                LogLine::UnitCreated(_)
                    | LogLine::UnitFinished(_)
                    | LogLine::UnitDestroyed(_)
                    | LogLine::UnitGiven(_)
            )
        })
        .collect();
    // Stable, so lines on one frame keep the order the logger wrote them in.
    lines.sort_by_key(|line| match line {
        LogLine::UnitCreated(e)
        | LogLine::UnitFinished(e)
        | LogLine::UnitDestroyed(e)
        | LogLine::UnitGiven(e) => e.frame,
        _ => 0,
    });

    let mut total = vec![0u32; slot.len()];
    let mut idle = vec![0u32; slot.len()];
    // Factories still being built, and finished ones.
    let mut unfinished: HashMap<i32, i32> = HashMap::new();
    let mut finished: BTreeMap<i32, Factory> = BTreeMap::new();
    // Each unit a factory is building, and the factory.
    let mut builds: HashMap<i32, i32> = HashMap::new();
    // A unit destroyed on the frame it was created can have its
    // `unit_destroyed` line before its `unit_created` line.
    let mut died_unmade: HashMap<i32, i32> = HashMap::new();

    let mut end_idle = |id: i32, f: &mut Factory, frame: i32, out: &mut Vec<Stretch>| {
        if let Some(start) = f.idle_since.take() {
            let frames = frame - start;
            if frames >= rules.min_factory_idle as i32 {
                if let Some(&t) = slot.get(&f.team) {
                    idle[t] += frames as u32;
                    out.push(Stretch {
                        team: f.team,
                        kind: kind::IDLE_FACTORY,
                        start,
                        end: frame,
                        unit: Some(id),
                        amount: None,
                    });
                }
            }
        }
    };
    let mut end_owned = |f: &Factory, frame: i32| {
        if let Some(&t) = slot.get(&f.team) {
            total[t] += (frame - f.owned_since).max(0) as u32;
        }
    };
    // A unit a factory was building is finished or gone.
    let build_over = |unit: i32,
                      frame: i32,
                      finished: &mut BTreeMap<i32, Factory>,
                      builds: &mut HashMap<i32, i32>| {
        if let Some(f) = builds.remove(&unit).and_then(|id| finished.get_mut(&id)) {
            f.building = f.building.saturating_sub(1);
            if f.building == 0 {
                f.idle_since = Some(frame);
            }
        }
    };

    for line in lines {
        match line {
            LogLine::UnitCreated(e) => {
                if died_unmade.remove(&e.unit) == Some(e.frame) {
                    continue;
                }
                if is_factory(e.def) {
                    unfinished.insert(e.unit, e.team);
                }
                if let Some(f) = e.builder.and_then(|b| finished.get_mut(&b).map(|f| (b, f))) {
                    let (id, f) = f;
                    end_idle(id, f, e.frame, stretches);
                    f.building += 1;
                    builds.insert(e.unit, id);
                }
            }
            LogLine::UnitFinished(e) => {
                if let Some(team) = unfinished.remove(&e.unit) {
                    finished.insert(
                        e.unit,
                        Factory {
                            team,
                            owned_since: e.frame,
                            building: 0,
                            idle_since: Some(e.frame),
                        },
                    );
                }
                build_over(e.unit, e.frame, &mut finished, &mut builds);
            }
            LogLine::UnitDestroyed(e) => {
                let known = unfinished.remove(&e.unit).is_some() || builds.contains_key(&e.unit);
                build_over(e.unit, e.frame, &mut finished, &mut builds);
                if let Some(mut f) = finished.remove(&e.unit) {
                    end_idle(e.unit, &mut f, e.frame, stretches);
                    end_owned(&f, e.frame);
                    builds.retain(|_, factory| *factory != e.unit);
                } else if !known {
                    died_unmade.insert(e.unit, e.frame);
                }
            }
            LogLine::UnitGiven(e) => {
                if let Some(team) = unfinished.get_mut(&e.unit) {
                    *team = e.team;
                }
                if let Some(f) = finished.get_mut(&e.unit) {
                    let was_idle = f.idle_since.is_some();
                    end_idle(e.unit, f, e.frame, stretches);
                    end_owned(f, e.frame);
                    f.team = e.team;
                    f.owned_since = e.frame;
                    if was_idle {
                        f.idle_since = Some(e.frame);
                    }
                }
            }
            _ => {}
        }
    }
    for (id, mut f) in finished {
        end_idle(id, &mut f, last_frame, stretches);
        end_owned(&f, last_frame);
    }
    (total, idle)
}

/// What [`builders`] found, each team in the order of `teams`.
struct Builders {
    /// Team, then sample.
    idle_share: Vec<Vec<Option<i64>>>,
    frames: Vec<u32>,
    idle_frames: Vec<u32>,
}

/// Each team's share of finished builders with no work at each sample, and
/// the frames of builders and of idle ones that the samples stand for. A
/// factory is not a builder here, as the factories have their own figures.
fn builders<R: Read + Seek>(
    track: &mut TrackReader<R>,
    defs: &Defs,
    slot: &HashMap<i32, usize>,
    first_frame: i32,
    last_frame: i32,
    rules: &EconomyRules,
) -> Result<Builders, StatsError> {
    let builder_names: std::collections::HashSet<&str> = defs
        .values()
        .filter(|d| d.class() == UnitClass::Builder)
        .map(|d| d.name.as_str())
        .collect();
    let names = track.info()?.unit_defs;
    let is_builder: Vec<bool> = names
        .iter()
        .map(|n| builder_names.contains(n.as_str()))
        .collect();
    let header = track.header().clone();
    let frames = crate::value::sample_frames(first_frame, last_frame, rules.builder_step);

    // Team, then sample: builders and idle builders.
    let mut counts = vec![vec![(0u32, 0u32); frames.len()]; slot.len()];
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
    for (k, samples) in by_window {
        let window = track.window(k as usize)?;
        for unit in window.units.iter().map(|wu| &wu.unit) {
            if !is_builder
                .get(unit.unit_def as usize)
                .copied()
                .unwrap_or(false)
            {
                continue;
            }
            for &(i, frame) in &samples {
                if frame < unit.first_frame || frame > unit.last_frame {
                    continue;
                }
                let Some(&t) = slot.get(&i32::from(unit.team_at(frame))) else {
                    continue;
                };
                if status_at(&unit.status, frame).is_none_or(|s| s.build < 1.0) {
                    continue;
                }
                let working = unit.targets.iter().filter(|t| t.weapon == 0).any(|t| {
                    let upto = t.keys.partition_point(|k| k.frame <= frame);
                    upto > 0 && t.keys[upto - 1].kind != 0
                });
                let c = &mut counts[t][i];
                c.0 += 1;
                if !working {
                    c.1 += 1;
                }
            }
        }
    }
    let shares = counts
        .iter()
        .map(|team| {
            team.iter()
                .map(|&(all, idle)| {
                    (all > 0)
                        .then(|| (i64::from(idle) * WHOLE + i64::from(all) / 2) / i64::from(all))
                })
                .collect()
        })
        .collect();
    let frames_of = |pick: fn(&(u32, u32)) -> u32| -> Vec<u32> {
        counts
            .iter()
            .map(|team| team.iter().map(|c| pick(c) * rules.builder_step).sum())
            .collect()
    };
    Ok(Builders {
        idle_share: shares,
        frames: frames_of(|c| c.0),
        idle_frames: frames_of(|c| c.1),
    })
}
