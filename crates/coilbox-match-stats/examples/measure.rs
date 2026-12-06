//! Make the match stats file for one stored analysis and print its size, as
//! the format page records for the benchmark matches.
//!
//! ```sh
//! cargo run --release -p coilbox-match-stats --example measure -- \
//!   <analysis.jsonl.gz> <unit-def-set.json.gz> <track.cbtrack> <out.json.gz>
//! ```
//!
//! The analysis and the unit definition set are the files the app keeps in
//! `content/replay-analyses/` and `content/replay-unit-def-sets/`. Work on
//! copies, never on a real profile.
//!
//! In place of a stored analysis it takes an event log as the logger wrote
//! it, a `.jsonl` file such as `COILBOX_UNIT_TYPES_KEEP_LOG` keeps, with `-`
//! for the unit definition set. The definitions then come from the log's
//! `unit_def` lines, and the logger version is this build's.
//!
//! It also checks each team's count of units lost in the file against the
//! log's `unit_destroyed` lines less its `start_unit_replaced` lines.

use std::collections::BTreeMap;
use std::fs::File;
use std::io::{BufReader, Read};

use coilbox_replay::analysis::log::{parse_log, unit_defs_of, LogLine, LOGGER_VERSION};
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

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [analysis, defs, track, out] = args.as_slice() else {
        return Err("usage: measure <analysis.jsonl.gz> <unit-def-set.json.gz | -> <track.cbtrack> <out.json.gz>".into());
    };
    let raw = defs == "-";
    let text = if raw {
        std::fs::read_to_string(analysis)?
    } else {
        gunzip(analysis)?
    };
    let log = parse_log(&text);
    let (units, logger_version) = if raw {
        let units = unit_defs_of(&log.lines).ok_or("the log has no unit_def lines")?;
        (units, LOGGER_VERSION)
    } else {
        let stored: Stored = serde_json::from_str(text.lines().next().unwrap_or("{}"))?;
        let defs: DefSet = serde_json::from_str(&gunzip(defs)?)?;
        (defs.units, stored.logger_version)
    };
    let mut reader = TrackReader::open(BufReader::new(File::open(track)?))?;

    let started = std::time::Instant::now();
    let stats = coilbox_match_stats::compute(&log, &units, logger_version, &mut reader)?;
    let took = started.elapsed();
    let json = serde_json::to_vec(&stats)?;
    let file = coilbox_match_stats::encode(&stats)?;
    std::fs::write(out, &file)?;

    let composition = stats.composition.as_ref().map_or(0, |c| c.frame.len());
    let value = stats.value.as_ref();
    println!("game id        {}", stats.game_id);
    println!(
        "frames         {} to {}",
        stats.first_frame, stats.last_frame
    );
    println!(
        "unit types     {}",
        stats.unit_types.as_ref().map_or(0, |t| t.name.len())
    );
    println!("changes        {composition}");
    println!("teams          {}", value.map_or(0, |v| v.teams.len()));
    println!(
        "samples        {}",
        value.map_or(0, |v| v.production.metal.first().map_or(0, Vec::len))
    );
    let kills = stats.kills.as_ref().map_or(0, |k| k.frame.len());
    println!("kills          {kills}");
    println!(
        "team types     {}",
        stats.team_unit_types.as_ref().map_or(0, |t| t.team.len())
    );
    println!(
        "battles        {}",
        stats.battles.as_ref().map_or(0, |b| b.start.len())
    );
    println!(
        "key moments    {}",
        stats.key_moments.as_ref().map_or(0, |m| m.frame.len())
    );
    println!(
        "economy rows   {}",
        stats.economy.as_ref().map_or(0, |e| e.stretches.team.len())
    );
    if let Some(m) = &stats.matchups {
        println!("matchup rows   {}", m.team.len());
    }
    if let Some(a) = &stats.awards {
        println!("award rows     {}", a.award.len());
    }
    println!("missing        {:?}", stats.missing);
    println!("json bytes     {}", json.len());
    println!("gzip bytes     {}", file.len());
    println!("computed in    {took:.2?}");

    let mut expected: BTreeMap<i32, i64> = BTreeMap::new();
    for line in &log.lines {
        match line {
            LogLine::UnitDestroyed(e) => *expected.entry(e.team).or_default() += 1,
            LogLine::StartUnitReplaced(r) => *expected.entry(r.team).or_default() -= 1,
            _ => {}
        }
    }
    let mut lost: BTreeMap<i32, i64> = BTreeMap::new();
    for &team in stats.kills.iter().flat_map(|k| &k.team) {
        *lost.entry(team).or_default() += 1;
    }
    expected.retain(|_, n| *n != 0);
    for (team, n) in &expected {
        println!(
            "team {team:<4}      lost {} in the file, {n} in the log",
            lost.get(team).copied().unwrap_or(0)
        );
    }
    if lost != expected {
        return Err("units lost in the file differ from the log".into());
    }
    Ok(())
}
