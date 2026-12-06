//! Advantage and key moments (issue #5655): each side's share of all sides'
//! army value, economy value and income over time, and the stretches where a
//! side's share of army value rose the most.

use std::collections::BTreeMap;
use std::io::{Read, Seek};

use coilbox_track::{value_at, value_code, TrackReader};
use coilbox_unit_class::UnitClass;

use crate::{Advantage, AdvantageRules, Battles, KeyMoments, StatsError, Value, VALUE_STEP};

/// The rules the advantage and the key moments are worked out with.
pub const RULES: AdvantageRules = AdvantageRules {
    step: 150,
    stretch: 1800,
    moments: 5,
    min_swing: 500,
    min_army: 2000,
};

/// A whole share. Shares are counted in ten thousandths.
pub const WHOLE: i64 = 10_000;

/// The first recorder version whose tracks hold the team numbers.
const TEAM_NUMBERS_RECORDER: u16 = 4;

/// Energy codes are the metal ones plus this.
const ENERGY: u16 = 16;

/// Each side's part of `amounts`, in ten thousandths that add up to
/// [`WHOLE`]. Each side gets the floor of its exact share, and the ten
/// thousandths left over go one each to the sides with the largest remainders,
/// the earlier side first on a tie. When every amount is 0 the sides share
/// equally, as no side is ahead.
pub(crate) fn shares(amounts: &[f64]) -> Vec<i64> {
    let n = amounts.len();
    if n == 0 {
        return Vec::new();
    }
    let amounts: Vec<f64> = amounts.iter().map(|a| a.max(0.0)).collect();
    let total: f64 = amounts.iter().sum();
    let exact: Vec<f64> = if total > 0.0 {
        amounts.iter().map(|a| a / total * WHOLE as f64).collect()
    } else {
        vec![WHOLE as f64 / n as f64; n]
    };
    let mut out: Vec<i64> = exact.iter().map(|e| e.floor() as i64).collect();
    let left = WHOLE - out.iter().sum::<i64>();
    let mut order: Vec<usize> = (0..n).collect();
    order.sort_by(|&a, &b| {
        let ra = exact[a] - exact[a].floor();
        let rb = exact[b] - exact[b].floor();
        rb.total_cmp(&ra).then(a.cmp(&b))
    });
    for &i in order.iter().take(left.max(0) as usize) {
        out[i] += 1;
    }
    out
}

/// The sides of the match: each ally team and its teams, in rising order of
/// ally team. Gaia's team is no side.
pub(crate) fn sides<R: Read + Seek>(
    track: &mut TrackReader<R>,
    gaia_team: Option<i32>,
) -> Result<BTreeMap<i32, Vec<i32>>, StatsError> {
    let mut sides: BTreeMap<i32, Vec<i32>> = BTreeMap::new();
    for team in track.info()?.teams {
        let id = i32::from(team.id);
        if Some(id) == gaia_team {
            continue;
        }
        sides.entry(i32::from(team.ally_team)).or_default().push(id);
    }
    for teams in sides.values_mut() {
        teams.sort_unstable();
    }
    Ok(sides)
}

/// Each team's series of one team number, by team and code.
type Income = BTreeMap<(i32, u16), Vec<f64>>;

/// Each team's metal and energy income at each of `frames`, from the track's
/// team numbers. `None` for a track from before recorder version 4, which has
/// none.
fn income<R: Read + Seek>(
    track: &mut TrackReader<R>,
    frames: &[i32],
) -> Result<Option<Income>, StatsError> {
    let header = track.header().clone();
    if header.recorder_version < TEAM_NUMBERS_RECORDER {
        return Ok(None);
    }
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
    let mut out = Income::new();
    for (k, samples) in by_window {
        let window = track.window(k as usize)?;
        for v in &window.values {
            let code = v.code;
            if code != value_code::INCOME && code != value_code::INCOME + ENERGY {
                continue;
            }
            let series = out
                .entry((i32::from(v.team), code))
                .or_insert_with(|| vec![0.0; frames.len()]);
            for &(i, frame) in &samples {
                series[i] = value_at(&v.keys, frame).unwrap_or(0.0).max(0.0);
            }
        }
    }
    Ok(Some(out))
}

/// Each side's share of `amount` at each sample: side, then sample.
fn share_series(
    sides: &[Vec<i32>],
    samples: usize,
    amount: impl Fn(i32, usize) -> f64,
) -> Vec<Vec<i64>> {
    let mut out = vec![Vec::with_capacity(samples); sides.len()];
    for i in 0..samples {
        let amounts: Vec<f64> = sides
            .iter()
            .map(|teams| teams.iter().map(|&t| amount(t, i)).sum())
            .collect();
        for (s, share) in shares(&amounts).into_iter().enumerate() {
            out[s].push(share);
        }
    }
    out
}

/// The advantage part, whether the track held the income it needs, and all
/// sides' army value together at each sample.
pub(crate) fn advantage<R: Read + Seek>(
    track: &mut TrackReader<R>,
    value: &Value,
    first_frame: i32,
    last_frame: i32,
    gaia_team: Option<i32>,
    rules: &AdvantageRules,
) -> Result<(Advantage, bool, Vec<f64>), StatsError> {
    let sides = sides(track, gaia_team)?;
    let teams: Vec<Vec<i32>> = sides.values().cloned().collect();
    let frames = crate::value::sample_frames(first_frame, last_frame, rules.step);
    let every = (rules.step / VALUE_STEP) as usize;
    let slot: BTreeMap<i32, usize> = value
        .teams
        .iter()
        .enumerate()
        .map(|(i, &t)| (t, i))
        .collect();
    let class_value = |team: i32, i: usize, wanted: &[UnitClass]| -> f64 {
        let Some(&t) = slot.get(&team) else {
            return 0.0;
        };
        value
            .classes
            .iter()
            .enumerate()
            .filter(|(_, c)| wanted.contains(c))
            .map(|(c, _)| {
                let series = &value.alive.metal[t][c];
                series.get(i * every).copied().unwrap_or(0) as f64
            })
            .sum()
    };
    let army_of = |t: i32, i: usize| class_value(t, i, &[UnitClass::Offence, UnitClass::Defence]);
    let army = share_series(&teams, frames.len(), army_of);
    let army_totals: Vec<f64> = (0..frames.len())
        .map(|i| teams.iter().flatten().map(|&t| army_of(t, i)).sum())
        .collect();
    let economy = share_series(&teams, frames.len(), |t, i| {
        class_value(t, i, &[UnitClass::Economy])
    });
    let income = income(track, &frames)?;
    let (metal_income, energy_income) = match &income {
        Some(income) => {
            let of = |code: u16| {
                share_series(&teams, frames.len(), |t, i| {
                    income.get(&(t, code)).map_or(0.0, |s| s[i])
                })
            };
            (
                Some(of(value_code::INCOME)),
                Some(of(value_code::INCOME + ENERGY)),
            )
        }
        None => (None, None),
    };
    Ok((
        Advantage {
            sides: sides.keys().copied().collect(),
            teams,
            army,
            economy,
            metal_income,
            energy_income,
        },
        income.is_some(),
        army_totals,
    ))
}

/// The largest swings in a side's share of army value over `rules.stretch`
/// frames, largest first. No two moments' stretches overlap.
pub(crate) fn key_moments(
    advantage: &Advantage,
    army_totals: &[f64],
    battles: Option<&Battles>,
    first_frame: i32,
    rules: &AdvantageRules,
) -> KeyMoments {
    let samples = advantage.army.first().map_or(0, Vec::len);
    let k = (rules.stretch / rules.step) as usize;
    let peak = army_totals.iter().copied().fold(0.0, f64::max);
    let floor = peak * rules.min_army as f64 / WHOLE as f64;
    let frame_of = |i: usize| first_frame + (i as u32 * rules.step) as i32;

    // Every stretch in which a side's share rose, with both ends' armies big
    // enough to count.
    let mut candidates: Vec<(i64, usize, usize)> = Vec::new();
    for (s, share) in advantage.army.iter().enumerate() {
        for end in k..samples {
            let start = end - k;
            if army_totals[start] < floor || army_totals[end] < floor {
                continue;
            }
            let swing = share[end] - share[start];
            if swing >= rules.min_swing {
                candidates.push((swing, end, s));
            }
        }
    }
    candidates.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)).then(a.2.cmp(&b.2)));

    let mut chosen: Vec<(i64, usize, usize)> = Vec::new();
    for c in candidates {
        if chosen.len() >= rules.moments as usize {
            break;
        }
        if chosen.iter().any(|o| c.1.abs_diff(o.1) < k) {
            continue;
        }
        chosen.push(c);
    }

    let mut out = KeyMoments::default();
    for (swing, end, s) in chosen {
        let start = end - k;
        let share = &advantage.army[s];
        // The sample in the stretch where the side's share rose most since the
        // one before it, the earliest on a tie.
        let sharpest = (start + 1..=end)
            .max_by(|&a, &b| {
                (share[a] - share[a - 1])
                    .cmp(&(share[b] - share[b - 1]))
                    .then(b.cmp(&a))
            })
            .unwrap_or(end);
        let frame = frame_of(sharpest);
        let battle = battles.and_then(|b| battle_at(b, frame - rules.step as i32, frame));
        out.frame.push(frame);
        out.start.push(frame_of(start));
        out.end.push(frame_of(end));
        out.side.push(advantage.sides[s]);
        out.swing.push(swing);
        out.battle.push(battle);
    }
    out
}

/// The battle that was being fought between `from` and `to`, or the one in
/// which the most metal was lost where there were several, the earlier on a
/// tie.
fn battle_at(battles: &Battles, from: i32, to: i32) -> Option<u32> {
    let mut lost: BTreeMap<u32, i64> = BTreeMap::new();
    for i in 0..battles.teams.battle.len() {
        *lost.entry(battles.teams.battle[i]).or_default() += battles.teams.lost_metal[i];
    }
    (0..battles.start.len())
        .filter(|&b| battles.start[b] <= to && battles.end[b] >= from)
        .map(|b| b as u32)
        .max_by(|a, b| {
            let la = lost.get(a).copied().unwrap_or(0);
            let lb = lost.get(b).copied().unwrap_or(0);
            la.cmp(&lb).then(b.cmp(a))
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shares_add_to_a_whole() {
        for amounts in [
            vec![1.0, 1.0, 1.0],
            vec![0.0, 0.0],
            vec![2.0, 1.0],
            vec![0.0, 5.0, 0.0],
            vec![1e9, 1.0, 3.0, 7.0],
        ] {
            assert_eq!(shares(&amounts).iter().sum::<i64>(), WHOLE, "{amounts:?}");
        }
        assert_eq!(shares(&[0.0, 0.0]), vec![5000, 5000]);
        assert_eq!(shares(&[1.0, 1.0, 1.0]), vec![3334, 3333, 3333]);
        assert_eq!(shares(&[3.0, 1.0]), vec![7500, 2500]);
    }
}
