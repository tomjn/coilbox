//! Awards (issue #5646): which teams destroyed, produced, took and waited the
//! most, by the rules the replay page used before the stats file had them.
//!
//! Every amount is in metal. No exchange rate between metal and energy is
//! agreed across games, so the two are never added.

use std::collections::{BTreeMap, HashMap, HashSet};

use coilbox_replay::analysis::log::{EventLog, LogLine, LoggedGameOver, UnitEvent};
use coilbox_unit_class::UnitClass;

use crate::{Awards, Defs};

/// The awards in the order the file lists them.
pub const IDS: [&str; 7] = [
    "economyKilled",
    "fightingKilled",
    "efficiency",
    "produced",
    "damageTaken",
    "noKill",
    "everything",
];

/// How many places the three kill awards give.
const PODIUM: u32 = 3;

/// The order two lines on one frame are read in. A unit has to exist before it
/// can be given away or destroyed.
fn rank(line: &LogLine) -> Option<(u8, &UnitEvent)> {
    match line {
        LogLine::UnitCreated(e) => Some((0, e)),
        LogLine::UnitFinished(e) => Some((1, e)),
        LogLine::UnitGiven(e) => Some((2, e)),
        LogLine::UnitDestroyed(e) => Some((3, e)),
        _ => None,
    }
}

/// One place in one award.
struct Place {
    place: u32,
    team: i32,
    score: f64,
}

/// The teams with a score above nothing, best first, down to `places`. Teams
/// with the same score share a place.
fn ranked(scores: &BTreeMap<i32, f64>, places: u32) -> Vec<Place> {
    let mut earned: Vec<(i32, f64)> = scores
        .iter()
        .map(|(&team, &score)| (team, score))
        .filter(|&(_, score)| score > 0.0)
        .collect();
    earned.sort_by(|a, b| b.1.total_cmp(&a.1).then(a.0.cmp(&b.0)));
    earned
        .iter()
        .map(|&(team, score)| Place {
            place: 1 + earned.iter().filter(|(_, other)| *other > score).count() as u32,
            team,
            score,
        })
        .filter(|p| p.place <= places)
        .collect()
}

/// A team's wait for a kill.
struct Watch {
    /// The frame of the team's last kill, or the start of the game.
    since: i32,
    /// The longest stretch with no kill so far.
    longest: i32,
    /// Units the team holds now.
    held: i64,
    /// The frame it last lost every unit, or `None` while it has one.
    emptied: Option<i32>,
}

/// Every team's wait for a kill.
struct Watches {
    first_frame: i32,
    teams: BTreeMap<i32, Watch>,
}

impl Watches {
    fn of(&mut self, team: i32) -> &mut Watch {
        self.teams.entry(team).or_insert(Watch {
            since: self.first_frame,
            longest: 0,
            held: 0,
            emptied: None,
        })
    }

    /// `team` no longer holds a unit it held.
    fn release(&mut self, team: i32, frame: i32) {
        let held = self.of(team);
        held.held -= 1;
        if held.held == 0 {
            held.emptied = Some(frame);
        }
    }
}

/// The awards of one match. `sides` gives each team that played its ally team.
/// A team not in it, such as Gaia, wins nothing, and destroying its units is no
/// kill.
pub(crate) fn awards(
    log: &EventLog,
    over: &LoggedGameOver,
    defs: &Defs,
    sides: &HashMap<i32, i32>,
    first_frame: i32,
    frames_per_second: f64,
) -> Awards {
    let mut economy = BTreeMap::new();
    let mut fighting = BTreeMap::new();
    let mut killed = BTreeMap::new();
    let bump = |map: &mut BTreeMap<i32, f64>, team: i32, by: f64| {
        *map.entry(team).or_insert(0.0) += by;
    };

    let mut watches = Watches {
        first_frame,
        teams: BTreeMap::new(),
    };
    let mut owner: HashMap<i32, i32> = HashMap::new();
    let mut finished: HashSet<i32> = HashSet::new();

    let mut lines: Vec<(i32, u8, &UnitEvent)> = log
        .lines
        .iter()
        .filter_map(rank)
        .map(|(rank, e)| (e.frame, rank, e))
        .collect();
    // Stable, so lines of one kind on one frame keep the logger's order.
    lines.sort_by_key(|&(frame, rank, _)| (frame, rank));

    let mut unpriced = 0;
    for (frame, rank, e) in lines {
        match rank {
            0..=2 => {
                if rank == 0 {
                    finished.remove(&e.unit);
                } else if rank == 1 {
                    finished.insert(e.unit);
                }
                if owner.get(&e.unit) == Some(&e.team) {
                    continue;
                }
                if let Some(team) = owner.insert(e.unit, e.team) {
                    watches.release(team, frame);
                }
                let held = watches.of(e.team);
                held.held += 1;
                held.emptied = None;
            }
            _ => {
                let was_finished = finished.remove(&e.unit);
                if let Some(team) = owner.remove(&e.unit) {
                    watches.release(team, frame);
                }
                let Some(by) = e.attacker_team else {
                    continue;
                };
                let (Some(side), Some(by_side)) = (sides.get(&e.team), sides.get(&by)) else {
                    continue;
                };
                if side == by_side {
                    continue;
                }
                // A shot that lands after a team is knocked out ends no wait.
                let killer = watches.of(by);
                if killer.emptied.is_none() {
                    killer.longest = killer.longest.max(frame - killer.since);
                    killer.since = frame;
                }
                // A unit still being built has not cost its price yet.
                if !was_finished {
                    continue;
                }
                let Some((def, cost)) = defs
                    .get(&e.def)
                    .and_then(|def| def.metal_cost.map(|cost| (def, cost)))
                else {
                    unpriced += 1;
                    continue;
                };
                bump(&mut killed, by, cost);
                let class = def.class();
                if class == UnitClass::Economy && !def.mobile {
                    bump(&mut economy, by, cost);
                }
                if matches!(class, UnitClass::Offence | UnitClass::Defence) {
                    bump(&mut fighting, by, cost);
                }
            }
        }
    }

    let mut produced = BTreeMap::new();
    let mut taken = BTreeMap::new();
    let mut efficiency = BTreeMap::new();
    for total in &over.teams {
        if !sides.contains_key(&total.team) {
            continue;
        }
        produced.insert(total.team, f64::from(total.metal_produced));
        taken.insert(total.team, f64::from(total.damage_received));
        let spent = f64::from(total.metal_used);
        if spent > 0.0 {
            efficiency.insert(
                total.team,
                killed.get(&total.team).copied().unwrap_or(0.0) / spent,
            );
        }
    }

    // A team that lost every unit stops waiting for a kill on that frame, or
    // the first team knocked out of a match would win by sitting out the rest.
    let mut quiet = BTreeMap::new();
    for (&team, w) in &watches.teams {
        if !sides.contains_key(&team) {
            continue;
        }
        let end = w.emptied.unwrap_or(over.frame);
        quiet.insert(
            team,
            f64::from(w.longest.max(end - w.since)) / frames_per_second,
        );
    }

    let every = [
        ranked(&economy, PODIUM),
        ranked(&fighting, PODIUM),
        ranked(&efficiency, PODIUM),
        ranked(&produced, 1),
        ranked(&taken, 1),
        ranked(&quiet, 1),
    ];
    let mut out = Awards {
        unpriced,
        ..Awards::default()
    };
    for (id, places) in IDS.iter().zip(&every) {
        for p in places {
            out.award.push((*id).to_string());
            out.place.push(p.place);
            out.team.push(p.team);
            out.score.push(Some(p.score));
        }
    }

    // Winning everything takes first place alone in all six.
    let firsts: Vec<Vec<&Place>> = every
        .iter()
        .map(|places| places.iter().filter(|p| p.place == 1).collect())
        .collect();
    if let Some(sweeper) = firsts[0].first().map(|p| p.team) {
        if firsts.iter().all(|f| f.len() == 1 && f[0].team == sweeper) {
            out.award.push(IDS[6].to_string());
            out.place.push(1);
            out.team.push(sweeper);
            out.score.push(None);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use coilbox_replay::analysis::log::parse_log;
    use coilbox_replay::unit_def::UnitDef;

    /// The log the logger's own tests record.
    const RECORDED: &str = include_str!("../../../lua/replay-logger/tests/fixtures/match.jsonl");

    fn unit(metal_cost: f64, kind: &str) -> UnitDef {
        UnitDef {
            name: format!("{kind}{metal_cost}"),
            metal_cost: Some(metal_cost),
            mobile: kind == "tank",
            armed: kind == "tank" || kind == "turret",
            extracts_metal: (kind == "mex").then_some(1.0),
            radar_distance: (kind == "radar").then_some(100.0),
            ..UnitDef::default()
        }
    }

    /// Definition 1 is a mex, 2 a tank, 3 a turret and 4 a radar, each
    /// costing 100 times its id.
    fn units() -> Defs {
        ["mex", "tank", "turret", "radar"]
            .iter()
            .enumerate()
            .map(|(i, kind)| (i as i32 + 1, unit(100.0 * (i as f64 + 1.0), kind)))
            .collect()
    }

    /// A unit list with the ids the recorded log uses.
    fn recorded_units() -> Defs {
        (1..=60)
            .map(|id| {
                let def = match id {
                    31 => unit(1000.0, "tank"),
                    50 => unit(200.0, "mex"),
                    _ => unit(10.0, "radar"),
                };
                (id, def)
            })
            .collect()
    }

    fn sides(allies: &[i32]) -> HashMap<i32, i32> {
        allies
            .iter()
            .enumerate()
            .map(|(team, &ally)| (team as i32, ally))
            .collect()
    }

    fn built(id: i32, def: i32, team: i32, frame: i32) -> String {
        ["unit_created", "unit_finished"]
            .iter()
            .map(|kind| {
                format!(r#"{{"kind":"{kind}","frame":{frame},"unit":{id},"def":{def},"team":{team},"x":0,"y":0,"z":0}}"#)
            })
            .collect::<Vec<_>>()
            .join("\n")
    }

    fn lost(id: i32, def: i32, team: i32, by: i32, frame: i32) -> String {
        format!(
            r#"{{"kind":"unit_destroyed","frame":{frame},"unit":{id},"def":{def},"team":{team},"x":0,"y":0,"z":0,"attackerTeam":{by}}}"#
        )
    }

    fn over(frame: i32, teams: &str) -> String {
        format!(r#"{{"kind":"game_over","frame":{frame},"teams":[{teams}]}}"#)
    }

    fn awards_of(log: &EventLog, defs: &Defs, sides: &HashMap<i32, i32>) -> Awards {
        let over = log.game_over().expect("a game over line");
        let start = log
            .lines
            .iter()
            .find_map(|l| match l {
                LogLine::GameStart { frame } => Some(*frame),
                _ => None,
            })
            .unwrap_or(0);
        awards(log, over, defs, sides, start, 30.0)
    }

    fn run(lines: &[String], defs: &Defs, allies: &[i32]) -> Awards {
        let text: String = lines.iter().map(|line| format!("{line}\n")).collect();
        awards_of(&parse_log(&text), defs, &sides(allies))
    }

    /// The places of one award: place, team and score.
    fn places(a: &Awards, id: &str) -> Vec<(u32, i32, Option<f64>)> {
        (0..a.award.len())
            .filter(|&i| a.award[i] == id)
            .map(|i| (a.place[i], a.team[i], a.score[i]))
            .collect()
    }

    fn ids(a: &Awards) -> Vec<&str> {
        let mut out: Vec<&str> = a.award.iter().map(String::as_str).collect();
        out.dedup();
        out
    }

    #[test]
    fn each_award_of_a_recorded_log_goes_to_the_team_that_earned_it() {
        let a = awards_of(&parse_log(RECORDED), &recorded_units(), &sides(&[0, 1]));
        assert_eq!(a.unpriced, 0);
        assert_eq!(ids(&a), IDS[..6]);
        assert_eq!(places(&a, "economyKilled"), [(1, 0, Some(200.0))]);
        assert_eq!(places(&a, "fightingKilled"), [(1, 0, Some(1000.0))]);
        // 1200 metal destroyed over the 1234.57 the log says was spent. The
        // Gaia unit team 0 also destroyed counts nothing.
        assert_eq!(
            places(&a, "efficiency"),
            [(1, 0, Some(1200.0 / f64::from(1234.5677_f32)))]
        );
        assert_eq!(places(&a, "produced"), [(1, 0, Some(1500.0))]);
        assert_eq!(places(&a, "damageTaken"), [(1, 1, Some(4100.0))]);
        // Team 1 never destroyed anything, and had no units from frame 1500.
        assert_eq!(places(&a, "noKill"), [(1, 1, Some(50.0))]);
    }

    #[test]
    fn lines_grouped_by_kind_give_the_same_awards() {
        let log = parse_log(RECORDED);
        let mut grouped = log.clone();
        let kind = |l: &LogLine| rank(l).map_or(9, |(r, _)| 3 - r);
        grouped.lines.sort_by_key(kind);
        let s = sides(&[0, 1]);
        assert_eq!(
            awards_of(&grouped, &recorded_units(), &s),
            awards_of(&log, &recorded_units(), &s)
        );
    }

    #[test]
    fn economy_buildings_and_armed_units_and_turrets_count_apart() {
        let a = run(
            &[
                built(1, 2, 0, 0),
                built(2, 1, 1, 0),
                built(3, 2, 1, 0),
                built(4, 3, 1, 0),
                built(5, 4, 1, 0),
                lost(2, 1, 1, 0, 30),
                lost(3, 2, 1, 0, 60),
                lost(4, 3, 1, 0, 90),
                lost(5, 4, 1, 0, 120),
                over(150, r#"{"team":0,"metalUsed":500}"#),
            ],
            &units(),
            &[0, 1],
        );
        assert_eq!(places(&a, "economyKilled"), [(1, 0, Some(100.0))]);
        assert_eq!(places(&a, "fightingKilled"), [(1, 0, Some(500.0))]);
        assert_eq!(places(&a, "efficiency"), [(1, 0, Some(2.0))]);
    }

    #[test]
    fn an_ally_itself_gaia_or_a_unit_still_being_built_counts_nothing() {
        let a = run(
            &[
                built(1, 2, 0, 0),
                built(2, 2, 1, 0),
                built(3, 2, 0, 0),
                built(4, 2, 3, 0),
                r#"{"kind":"unit_created","frame":0,"unit":5,"def":2,"team":2,"x":0,"y":0,"z":0}"#
                    .into(),
                lost(2, 2, 1, 0, 30),
                lost(3, 2, 0, 0, 40),
                lost(4, 2, 3, 0, 50),
                lost(5, 2, 2, 0, 60),
                over(90, ""),
            ],
            &units(),
            // Teams 0 and 1 are allies, team 2 is against them and team 3 is
            // Gaia.
            &[0, 0, 1],
        );
        assert!(places(&a, "fightingKilled").is_empty());
    }

    #[test]
    fn a_destroyed_unit_with_no_cost_is_counted() {
        let a = run(
            &[built(1, 99, 1, 0), lost(1, 99, 1, 0, 30), over(60, "")],
            &units(),
            &[0, 1],
        );
        assert_eq!(a.unpriced, 1);
    }

    #[test]
    fn three_places_equal_scores_share_one_and_nothing_wins_nothing() {
        let mut lines: Vec<String> = (1..=7).map(|id| built(id, 2, 5, 0)).collect();
        // Team 0 destroys three, teams 1 and 2 one each, team 3 one, and
        // team 4 none.
        lines.extend([
            lost(1, 2, 5, 0, 30),
            lost(2, 2, 5, 0, 30),
            lost(3, 2, 5, 0, 30),
            lost(4, 2, 5, 2, 30),
            lost(5, 2, 5, 1, 30),
            lost(6, 1, 5, 3, 30),
            over(60, ""),
        ]);
        let a = run(&lines, &units(), &[0, 0, 0, 0, 0, 1]);
        assert_eq!(
            places(&a, "fightingKilled"),
            [
                (1, 0, Some(600.0)),
                (2, 1, Some(200.0)),
                (2, 2, Some(200.0))
            ]
        );
    }

    #[test]
    fn the_wait_for_a_kill_stops_for_a_team_with_no_units_left() {
        let a = run(
            &[
                built(1, 2, 0, 0),
                built(2, 2, 1, 0),
                // Team 1 is knocked out after 10 seconds of a 100 second match.
                lost(2, 2, 1, 0, 300),
                // Its last shot lands afterwards and ends no wait.
                lost(1, 2, 0, 1, 330),
                built(3, 2, 0, 330),
                over(3000, ""),
            ],
            &units(),
            &[0, 1],
        );
        assert_eq!(places(&a, "noKill"), [(1, 0, Some(90.0))]);
    }

    #[test]
    fn a_unit_given_away_leaves_its_team() {
        let a = run(
            &[
                built(1, 2, 0, 0),
                built(2, 2, 1, 0),
                r#"{"kind":"unit_given","frame":150,"unit":2,"def":2,"team":0,"from":1,"x":0,"y":0,"z":0}"#.into(),
                over(600, ""),
            ],
            &units(),
            &[0, 1],
        );
        assert_eq!(places(&a, "noKill"), [(1, 0, Some(20.0))]);
    }

    fn sweep(damage_to_other: u32) -> Awards {
        run(
            &[
                built(1, 4, 0, 0),
                built(2, 1, 1, 0),
                built(3, 2, 1, 0),
                built(4, 4, 1, 0),
                // Team 0 destroys an economy building and a tank in the first
                // two seconds, and team 1 a radar much later.
                lost(2, 1, 1, 0, 30),
                lost(3, 2, 1, 0, 60),
                lost(1, 4, 0, 1, 2000),
                built(5, 4, 0, 2000),
                over(
                    3000,
                    &format!(
                        r#"{{"team":0,"metalUsed":100,"metalProduced":900,"damageReceived":50}},{{"team":1,"metalUsed":1000,"metalProduced":100,"damageReceived":{damage_to_other}}}"#
                    ),
                ),
            ],
            &units(),
            &[0, 1],
        )
    }

    #[test]
    fn a_team_alone_in_first_place_in_all_six_wins_everything() {
        // Team 1 waits 2000 frames and team 0 from frame 60 to the end.
        let a = sweep(10);
        assert_eq!(places(&a, "noKill"), [(1, 0, Some(98.0))]);
        assert_eq!(places(&a, "everything"), [(1, 0, None)]);
    }

    #[test]
    fn a_shared_or_missed_first_place_wins_not_everything() {
        assert!(places(&sweep(50), "everything").is_empty());
        assert!(places(&sweep(60), "everything").is_empty());
    }
}
