//! Making a replay's match stats file (issue #5639), the file the hub keeps
//! beside the analysis and the track. `hub-php/docs/replay-stats.md` in
//! coilbox-hub is the hub's side.

use std::io::BufReader;
use std::path::Path;

use coilbox_match_stats::StatsError;
use coilbox_replay::analysis::log::parse_log;
use coilbox_replay::unit_def::UnitDef;
use coilbox_track::TrackReader;

/// Work out the stats file from a log and the track recorded in the same run,
/// and encode it as the hub takes it: gzip bytes.
///
/// `events` is the log as the hub's analysis route takes it. `unit_defs` is the
/// run's own list of unit definitions when the caller has the log's `unit_def`
/// lines, as after an engine run. With none, as for the hub's copy of a log,
/// they are read from the track, which needs recorder version 6 or later.
///
/// Reads the whole track, so call it off the async runtime.
pub fn make(
    events: &str,
    unit_defs: Option<&[UnitDef]>,
    logger_version: u32,
    track: &Path,
) -> Result<Vec<u8>, StatsError> {
    let mut reader = TrackReader::open(BufReader::new(std::fs::File::open(track)?))?;
    let log = parse_log(events);
    let stats = match unit_defs {
        Some(defs) => coilbox_match_stats::compute(&log, defs, logger_version, &mut reader)?,
        None => coilbox_match_stats::compute_from_track(&log, logger_version, &mut reader)?,
    };
    coilbox_match_stats::encode(&stats)
}

/// [`make`] on a blocking thread.
pub async fn make_off_runtime(
    events: String,
    unit_defs: Option<Vec<UnitDef>>,
    logger_version: u32,
    track: std::path::PathBuf,
) -> Result<Vec<u8>, StatsError> {
    tokio::task::spawn_blocking(move || make(&events, unit_defs.as_deref(), logger_version, &track))
        .await
        .map_err(|e| StatsError::Io(std::io::Error::other(e)))?
}
