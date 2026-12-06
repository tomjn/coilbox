//! Print the battles the match stats file finds in one stored analysis, and
//! check them against the kills in the same log: how many of the units killed
//! by another team fell in a battle, and which did not.
//!
//! ```sh
//! cargo run --release -p coilbox-match-stats --example battles -- \
//!   <analysis.jsonl.gz> <unit-def-set.json.gz> <track.cbtrack>
//! ```
//!
//! Work on copies of the files, never on a real profile.

use std::collections::BTreeMap;
use std::fs::File;
use std::io::{BufReader, Read};

use coilbox_replay::analysis::log::{parse_log, LogLine};
use coilbox_replay::unit_def::UnitDef;
use coilbox_track::TrackReader;
use flate2::read::GzDecoder;
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Stored {
    logger_version: u32,
}

#[derive(Deserialize)]
struct DefSet {
    units: Vec<UnitDef>,
}

fn gunzip(path: &str) -> Result<String, Box<dyn std::error::Error>> {
    let mut text = String::new();
    GzDecoder::new(File::open(path)?).read_to_string(&mut text)?;
    Ok(text)
}

fn time(frame: i32, fps: u32) -> String {
    let s = frame / fps as i32;
    format!("{}:{:02}", s / 60, s % 60)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [analysis, defs, track] = args.as_slice() else {
        return Err(
            "usage: battles <analysis.jsonl.gz> <unit-def-set.json.gz> <track.cbtrack>".into(),
        );
    };
    let text = gunzip(analysis)?;
    let stored: Stored = serde_json::from_str(text.lines().next().unwrap_or("{}"))?;
    let log = parse_log(&text);
    let defs: DefSet = serde_json::from_str(&gunzip(defs)?)?;
    let mut reader = TrackReader::open(BufReader::new(File::open(track)?))?;
    let stats =
        coilbox_match_stats::compute(&log, &defs.units, stored.logger_version, &mut reader)?;
    let fps = stats.frames_per_second;
    let json = serde_json::to_vec(&stats)?;
    let file = coilbox_match_stats::encode(&stats)?;
    println!("rules          {:?}", stats.battle_rules);
    println!("missing        {:?}", stats.missing);
    println!("json bytes     {}", json.len());
    println!("gzip bytes     {}", file.len());
    let Some(battles) = &stats.battles else {
        return Ok(());
    };
    let types = stats.unit_types.as_ref().ok_or("no unit types")?;
    println!("battles        {}", battles.start.len());
    println!();

    for b in 0..battles.start.len() {
        let wreck = battles.wreck_metal[b].map_or("none".to_string(), |m| m.to_string());
        println!(
            "#{:<3} {} to {}  x {}..{} z {}..{}  wrecks {}",
            b + 1,
            time(battles.start[b], fps),
            time(battles.end[b], fps),
            battles.min_x[b],
            battles.max_x[b],
            battles.min_z[b],
            battles.max_z[b],
            wreck
        );
        let t = &battles.teams;
        for i in (0..t.battle.len()).filter(|&i| t.battle[i] as usize == b) {
            let lost: Vec<String> = (0..battles.types.battle.len())
                .filter(|&j| {
                    battles.types.battle[j] as usize == b
                        && battles.types.team[j] == t.team[i]
                        && battles.types.lost[j] > 0
                })
                .map(|j| {
                    format!(
                        "{} {}",
                        battles.types.lost[j], types.name[battles.types.unit_type[j] as usize]
                    )
                })
                .collect();
            println!(
                "     team {} lost {} ({} metal)  had {} ({} metal)  dealt {} took {}  {}",
                t.team[i],
                t.lost[i],
                t.lost_metal[i],
                t.present[i],
                t.present_metal[i],
                t.damage_dealt[i],
                t.damage_taken[i],
                lost.join(", ")
            );
        }
    }

    // Each unit killed by another team, and whether a battle holds it.
    let margin = stats.battle_rules.as_ref().map_or(0, |r| r.margin) as f32;
    let mut fought = 0;
    let mut outside: Vec<String> = Vec::new();
    let mut in_battles = 0;
    let mut by_battle: BTreeMap<usize, u32> = BTreeMap::new();
    for line in &log.lines {
        let LogLine::UnitDestroyed(e) = line else {
            continue;
        };
        if e.attacker_team.is_none_or(|t| t == e.team) {
            continue;
        }
        fought += 1;
        let holder = (0..battles.start.len()).find(|&b| {
            e.frame >= battles.start[b]
                && e.frame <= battles.end[b]
                && e.x >= battles.min_x[b] as f32 - margin
                && e.x <= battles.max_x[b] as f32 + margin
                && e.z >= battles.min_z[b] as f32 - margin
                && e.z <= battles.max_z[b] as f32 + margin
        });
        match holder {
            Some(b) => {
                in_battles += 1;
                *by_battle.entry(b).or_default() += 1;
            }
            None => outside.push(format!(
                "{} team {} at {:.0},{:.0}",
                time(e.frame, fps),
                e.team,
                e.x,
                e.z
            )),
        }
    }
    let lost: u32 = battles.teams.lost.iter().sum();
    println!();
    println!("units killed by another team   {fought}");
    println!("lost in battles                {lost}");
    println!("killed inside a battle's box   {in_battles}");
    println!("left out                       {}", outside.len());
    for o in outside {
        println!("  {o}");
    }
    Ok(())
}
