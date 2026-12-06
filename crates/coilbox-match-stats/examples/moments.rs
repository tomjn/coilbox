//! Print the key moments the match stats file finds in one stored analysis,
//! with what is needed to judge them: each side's army value and share at
//! both ends of the stretch, the metal each side lost in it, and the battle.
//!
//! ```sh
//! cargo run --release -p coilbox-match-stats --example moments -- \
//!   <analysis.jsonl.gz> <unit-def-set.json.gz> <track.cbtrack>
//! ```
//!
//! Work on copies of the files, never on a real profile.

use std::fs::File;
use std::io::{BufReader, Read};

use coilbox_replay::analysis::log::parse_log;
use coilbox_replay::unit_def::UnitDef;
use coilbox_track::TrackReader;
use coilbox_unit_class::UnitClass;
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
            "usage: moments <analysis.jsonl.gz> <unit-def-set.json.gz> <track.cbtrack>".into(),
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
    let rules = stats.advantage_rules.as_ref().ok_or("no rules")?;
    let advantage = stats.advantage.as_ref().ok_or("no advantage")?;
    let moments = stats.key_moments.as_ref().ok_or("no key moments")?;
    let value = stats.value.as_ref().ok_or("no value")?;
    let kills = stats.kills.as_ref().ok_or("no kills")?;
    println!("rules          {rules:?}");
    println!("missing        {:?}", stats.missing);
    println!(
        "sides          {:?} teams {:?}",
        advantage.sides, advantage.teams
    );

    let samples = advantage.army.first().map_or(0, Vec::len);
    for (s, shares) in advantage.army.iter().enumerate() {
        let sum_ok = (0..samples).all(|i| {
            advantage.army.iter().map(|x| x[i]).sum::<i64>() == coilbox_match_stats::WHOLE_SHARE
        });
        println!(
            "side {} army share at the end {}  shares add up at every sample {sum_ok}",
            advantage.sides[s],
            shares.last().copied().unwrap_or(0)
        );
    }

    // A side's army value in metal at a frame.
    let army = |side: usize, frame: i32| -> i64 {
        let i = ((frame - stats.first_frame) / value.step as i32) as usize;
        advantage.teams[side]
            .iter()
            .filter_map(|t| value.teams.iter().position(|x| x == t))
            .map(|t| {
                value
                    .classes
                    .iter()
                    .enumerate()
                    .filter(|(_, c)| matches!(c, UnitClass::Offence | UnitClass::Defence))
                    .map(|(c, _)| value.alive.metal[t][c].get(i).copied().unwrap_or(0))
                    .sum::<i64>()
            })
            .sum()
    };
    let lost = |side: usize, from: i32, to: i32| -> i64 {
        (0..kills.frame.len())
            .filter(|&r| {
                kills.frame[r] > from
                    && kills.frame[r] <= to
                    && advantage.teams[side].contains(&kills.team[r])
            })
            .map(|r| kills.metal[r])
            .sum()
    };
    let at = |frame: i32| ((frame - stats.first_frame) / rules.step as i32) as usize;

    println!();
    for m in 0..moments.frame.len() {
        let battle = match moments.battle[m] {
            Some(b) => {
                let battles = stats.battles.as_ref().ok_or("no battles")?;
                let b = b as usize;
                format!(
                    "battle #{} {} to {}",
                    b + 1,
                    time(battles.start[b], fps),
                    time(battles.end[b], fps)
                )
            }
            None => "no battle".to_string(),
        };
        println!(
            "{}. {} side {} +{} over {} to {}, {battle}",
            m + 1,
            time(moments.frame[m], fps),
            moments.side[m],
            moments.swing[m],
            time(moments.start[m], fps),
            time(moments.end[m], fps)
        );
        for s in 0..advantage.sides.len() {
            println!(
                "     side {} army {} -> {} metal, share {} -> {}, lost {} metal",
                advantage.sides[s],
                army(s, moments.start[m]),
                army(s, moments.end[m]),
                advantage.army[s][at(moments.start[m])],
                advantage.army[s][at(moments.end[m])],
                lost(s, moments.start[m], moments.end[m])
            );
        }
    }
    Ok(())
}
