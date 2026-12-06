//! Print the economy part the match stats file finds in one stored analysis,
//! with what is needed to judge it: each team's totals, its stretches, and a
//! check of each stall against the engine's own sign of one, an expense
//! below the pull on the team's next economy update.
//!
//! ```sh
//! cargo run --release -p coilbox-match-stats --example economy -- \
//!   <analysis.jsonl.gz> <unit-def-set.json.gz> <track.cbtrack>
//! ```
//!
//! Work on copies of the files, never on a real profile.

use std::collections::BTreeSet;
use std::fs::File;
use std::io::{BufReader, Read};

use coilbox_replay::analysis::log::parse_log;
use coilbox_replay::unit_def::UnitDef;
use coilbox_track::{value_at, value_code, TrackReader};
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

const NAMES: [&str; 5] = [
    "metal stall",
    "energy stall",
    "metal excess",
    "energy excess",
    "idle factory",
];

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [analysis, defs, track] = args.as_slice() else {
        return Err(
            "usage: economy <analysis.jsonl.gz> <unit-def-set.json.gz> <track.cbtrack>".into(),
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
    let secs = |frames: u32| frames / fps;
    let e = stats.economy.as_ref().ok_or("no economy")?;
    println!("rules    {:?}", stats.economy_rules);
    println!("missing  {:?}", stats.missing);
    println!(
        "match    {} long, recorder {}",
        time(stats.last_frame - stats.first_frame, fps),
        stats.recorder_version
    );

    for (t, team) in e.teams.iter().enumerate() {
        println!();
        println!("team {team}");
        if let (Some(stall), Some(excess), Some(excess_frames)) =
            (&e.stall_frames, &e.excess, &e.excess_frames)
        {
            println!(
                "  stalled      metal {} s, energy {} s",
                secs(stall.metal[t]),
                secs(stall.energy[t])
            );
            println!(
                "  lost to full storage  metal {} over {} s, energy {} over {} s",
                excess.metal[t],
                secs(excess_frames.metal[t]),
                excess.energy[t],
                secs(excess_frames.energy[t])
            );
        }
        println!(
            "  factories    {} factory s, idle {} factory s",
            secs(e.factory_frames[t]),
            secs(e.idle_factory_frames[t])
        );
        println!(
            "  builders     {} builder s, idle {} builder s",
            secs(e.builder_frames[t]),
            secs(e.idle_builder_frames[t])
        );
        let shares: Vec<String> = e.idle_builders[t]
            .iter()
            .step_by(12)
            .map(|s| s.map_or("-".into(), |s| format!("{}", s / 100)))
            .collect();
        println!("  idle builder % every minute: {}", shares.join(" "));
        for k in 0..5u8 {
            let rows: Vec<usize> = (0..e.stretches.team.len())
                .filter(|&r| e.stretches.team[r] == *team && e.stretches.kind[r] == k)
                .collect();
            let lengths: Vec<i32> = rows
                .iter()
                .map(|&r| e.stretches.end[r] - e.stretches.start[r])
                .collect();
            let longest = lengths.iter().max().copied().unwrap_or(0);
            println!(
                "  {:<13} {} stretches, longest {} s",
                NAMES[k as usize],
                rows.len(),
                longest / fps as i32
            );
            for &r in rows.iter().take(8) {
                let amount = e.stretches.amount[r].map_or(String::new(), |a| format!(" lost {a}"));
                let unit = e.stretches.unit[r].map_or(String::new(), |u| format!(" unit {u}"));
                println!(
                    "      {} to {}{amount}{unit}",
                    time(e.stretches.start[r], fps),
                    time(e.stretches.end[r], fps)
                );
            }
        }
    }

    // The engine's own sign of a stall: on its next economy update, a team's
    // expense is below its pull, because it could not pay what was asked.
    println!();
    let header = reader.header().clone();
    let mut agree = [0u32; 2];
    let mut stalls = [0u32; 2];
    let mut engine_only = [0u32; 2];
    let step = stats.economy_rules.as_ref().map_or(30, |r| r.step) as i32;
    let stalled_at = |team: i32, k: u8, frame: i32| {
        (0..e.stretches.team.len()).any(|r| {
            e.stretches.team[r] == team
                && e.stretches.kind[r] == k
                && e.stretches.start[r] <= frame
                && frame < e.stretches.end[r]
        })
    };
    if header.recorder_version >= 4 {
        let mut start = stats.first_frame;
        let mut window = reader.window(0)?;
        while start + 2 * step <= stats.last_frame.min(header.last_frame as i32) {
            for &team in &e.teams {
                for (r, base) in [0u16, value_code::ENERGY].into_iter().enumerate() {
                    // Any frame of the step after this one.
                    let mut short = false;
                    for f in start + step..start + 2 * step {
                        let f = f as u32;
                        let k = header.window_of_frame(f) as usize;
                        if window.index != k {
                            window = reader.window(k)?;
                        }
                        let v = |code: u16| {
                            window
                                .values
                                .iter()
                                .find(|v| i32::from(v.team) == team && v.code == base + code)
                                .and_then(|v| value_at(&v.keys, f))
                                .unwrap_or(0.0)
                        };
                        if v(value_code::EXPENSE) < v(value_code::PULL) - 1.0 {
                            short = true;
                        }
                    }
                    let ours = stalled_at(team, r as u8, start);
                    if ours {
                        stalls[r] += 1;
                        if short {
                            agree[r] += 1;
                        }
                    } else if short {
                        engine_only[r] += 1;
                    }
                }
            }
            start += step;
        }
        for (r, name) in ["metal", "energy"].iter().enumerate() {
            println!(
                "{name} stall steps {}, of them the engine paid short on the next update {}; steps the engine paid short that are not a stall {}",
                stalls[r], agree[r], engine_only[r]
            );
        }
    }

    // Whether the track has builder work for every builder.
    let info = reader.info()?;
    let builders: BTreeSet<&str> = defs
        .units
        .iter()
        .filter(|d| d.class() == UnitClass::Builder)
        .map(|d| d.name.as_str())
        .collect();
    let mut seen = BTreeSet::new();
    let mut working = BTreeSet::new();
    for k in 0..header.window_count as usize {
        let w = reader.window(k)?;
        for u in w.units.iter().map(|wu| &wu.unit) {
            let name = info
                .unit_defs
                .get(u.unit_def as usize)
                .map_or("", String::as_str);
            if !builders.contains(name) {
                continue;
            }
            seen.insert(u.serial);
            if u.targets.iter().any(|t| t.weapon == 0) {
                working.insert(u.serial);
            }
        }
    }
    println!(
        "builders in the track {}, with any builder work {}",
        seen.len(),
        working.len()
    );
    Ok(())
}
