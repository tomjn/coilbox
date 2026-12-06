//! Make the match stats file of one run twice, once with the unit definitions
//! from the log's `unit_def` lines and once with those from the track's info
//! chunk, and say whether the two agree. For `scripts/rewind-headless.sh`
//! (issue #5634).
//!
//! ```sh
//! cargo run -p coilbox-match-stats --example track_unit_types -- <events.jsonl> <track>
//! ```
//!
//! The log and the track must come from the same run. It prints `name value`
//! lines.

use std::fs::File;
use std::io::BufReader;
use std::process::ExitCode;

use coilbox_match_stats::{compute, compute_from_track};
use coilbox_replay::analysis::log::{parse_log, unit_defs_of};
use coilbox_track::TrackReader;

fn run() -> Result<(), String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [events, track] = args.as_slice() else {
        return Err("usage: track_unit_types <events.jsonl> <track>".into());
    };
    let log = parse_log(&std::fs::read_to_string(events).map_err(|e| e.to_string())?);
    let defs = unit_defs_of(&log.lines).ok_or("the log has no whole list of unit_def lines")?;
    let open = || -> Result<_, String> {
        TrackReader::open(BufReader::new(
            File::open(track).map_err(|e| e.to_string())?,
        ))
        .map_err(|e| e.to_string())
    };
    let from_log = compute(&log, &defs, 0, &mut open()?).map_err(|e| e.to_string())?;
    let from_track = compute_from_track(&log, 0, &mut open()?).map_err(|e| e.to_string())?;
    let count = |stats: &coilbox_match_stats::MatchStats| {
        stats.unit_types.as_ref().map_or(0, |t| t.name.len())
    };
    let yes = |same: bool| if same { "yes" } else { "no" };
    println!("log_unit_defs {}", defs.len());
    println!("unit_types_from_log {}", count(&from_log));
    println!("unit_types_from_track {}", count(&from_track));
    println!(
        "same_unit_types {}",
        yes(from_log.unit_types == from_track.unit_types)
    );
    println!("same_file {}", yes(from_log == from_track));
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}
