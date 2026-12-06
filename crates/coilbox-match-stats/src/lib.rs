//! The match stats file (issue #5632): figures worked out once from a replay's
//! event log and its track, so the app, the replay runner and the hub read the
//! same numbers without reading the log or the track again.
//!
//! `docs/reference/match-stats-format.md` is the format, and it is the contract
//! with the hub. A part is added to the file by adding a field to
//! [`MatchStats`] and raising [`STATS_VERSION`]. A part this crate cannot make
//! from what it was given is left out and named in [`MatchStats::missing`].
//!
//! The file is checked before it is made. Its count of units created and
//! destroyed for each team must equal the totals the engine reported on the
//! log's game over line, and [`compute`] returns an error rather than a file
//! when they differ.

use std::collections::BTreeMap;
use std::fmt;
use std::io::{Read, Seek, Write};

use coilbox_replay::analysis::log::{EventLog, LogLine};
use coilbox_replay::unit_def::UnitDef;
use coilbox_track::{TrackError, TrackReader};
use coilbox_unit_class::UnitClass;
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use flate2::Compression;
use serde::{Deserialize, Serialize};

mod composition;
mod kills;
mod value;

pub use composition::why;

/// The version of the file's format. Raised whenever a part is added or a
/// part's meaning changes, so a reader can tell a file made before the change.
pub const STATS_VERSION: u32 = 3;

/// Frames between two samples of [`Value`].
pub const VALUE_STEP: u32 = 30;

/// The unit classes in the order [`Value::alive`] holds them.
pub const CLASSES: [UnitClass; 8] = [
    UnitClass::Economy,
    UnitClass::Defence,
    UnitClass::Offence,
    UnitClass::Factory,
    UnitClass::Builder,
    UnitClass::Intelligence,
    UnitClass::Transport,
    UnitClass::Unclassified,
];

/// One match stats file.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MatchStats {
    pub stats_version: u32,
    /// The replay's game id as 32 lowercase hex digits, from the track.
    pub game_id: String,
    /// The logger and recorder that wrote the log and the track.
    pub logger_version: u32,
    pub recorder_version: u32,
    /// Simulation frames a second, from the track.
    pub frames_per_second: u32,
    /// The frame of the log's `game_start` line, or 0 when it has none.
    pub first_frame: i32,
    /// The frame of the log's `game_over` line.
    pub last_frame: i32,
    /// The parts a reader of this version would expect that this file does
    /// not hold, by their key in the file.
    pub missing: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unit_types: Option<UnitTypes>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub composition: Option<Composition>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<Value>,
    /// Added in version 2.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kills: Option<Kills>,
    /// Added in version 2.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub team_unit_types: Option<TeamUnitTypes>,
}

/// Every unit type a unit of the match was made from, as columns. A unit type
/// is found elsewhere in the file by its index in these columns.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UnitTypes {
    /// The definition's key, such as `armpw`.
    pub name: Vec<String>,
    pub class: Vec<UnitClass>,
    /// Metal and energy cost. `null` when the definition gave none.
    pub metal: Vec<Option<f64>>,
    pub energy: Vec<Option<f64>>,
    /// The map icon type. `null` when the definition gave none.
    pub icon: Vec<Option<String>>,
    /// Whether the definition can move. False for a building. Added in
    /// version 3, so `None` in an older file.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mobile: Option<Vec<bool>>,
}

/// Each change to a team's count of one unit type, in frame order, as
/// columns. What a team owned at a frame is the sum of `built` and of
/// `building` over its changes up to and including that frame.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Composition {
    pub frame: Vec<i32>,
    pub team: Vec<i32>,
    /// An index into [`UnitTypes`].
    #[serde(rename = "type")]
    pub unit_type: Vec<u32>,
    /// Why the count changed. See [`why`].
    pub why: Vec<u8>,
    /// The change to the count of finished units: -1, 0 or 1.
    pub built: Vec<i8>,
    /// The change to the count of units still being built: -1, 0 or 1.
    pub building: Vec<i8>,
}

/// Every unit lost, in the composition's order, as columns. A unit given to
/// another team or replaced by its game's script is not lost.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Kills {
    pub frame: Vec<i32>,
    /// The engine's id of the unit that died.
    pub unit: Vec<i32>,
    /// An index into [`UnitTypes`].
    #[serde(rename = "type")]
    pub unit_type: Vec<u32>,
    pub team: Vec<i32>,
    /// The engine's id of the unit that killed it, its type and its team.
    /// `null` where the engine named none.
    pub killer: Vec<Option<i32>>,
    pub killer_type: Vec<Option<u32>>,
    pub killer_team: Vec<Option<i32>>,
    /// What had been built of it: its cost times its build progress, rounded.
    pub metal: Vec<i64>,
    pub energy: Vec<i64>,
}

/// What each team did with each unit type, one row for each pair that had a
/// composition row, a kill or any damage, ordered by team and then type.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TeamUnitTypes {
    pub team: Vec<i32>,
    /// An index into [`UnitTypes`].
    #[serde(rename = "type")]
    pub unit_type: Vec<u32>,
    /// Units the team finished.
    pub built: Vec<u32>,
    /// The team's rows in [`Kills`].
    pub lost: Vec<u32>,
    /// Kills of another team's units, and the value of what they killed.
    pub kills: Vec<u32>,
    pub killed_metal: Vec<i64>,
    pub killed_energy: Vec<i64>,
    /// From the log's `unit_damage` lines, rounded.
    pub damage_dealt: Vec<i64>,
    pub damage_taken: Vec<i64>,
}

/// A pair of series, one for metal and one for energy.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct Resources<T> {
    pub metal: T,
    pub energy: T,
}

/// What each team's units were worth, sampled every `step` frames from the
/// file's first frame. Sample `i` is at frame `firstFrame + i * step` and holds
/// the state at the end of that frame. Values are whole units of metal or
/// energy, rounded to the nearest.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Value {
    pub step: u32,
    /// The class names in the order `alive` holds them.
    pub classes: Vec<UnitClass>,
    /// The team each entry of `alive` and `production` belongs to.
    pub teams: Vec<i32>,
    /// The cost of each team's finished, living units: team, then class, then
    /// sample.
    pub alive: Resources<Vec<Vec<Vec<i64>>>>,
    /// The cost of each team's units still being built, each counted as its
    /// build progress times its cost: team, then sample.
    pub production: Resources<Vec<Vec<i64>>>,
}

/// One team whose count of units disagrees with the engine's.
#[derive(Clone, Debug, PartialEq)]
pub struct CountDifference {
    pub team: i32,
    /// `created` or `destroyed`.
    pub figure: &'static str,
    /// What the log's game over line says.
    pub log: i64,
    /// What this crate counted.
    pub counted: i64,
}

#[derive(Debug)]
pub enum StatsError {
    /// The log has no game over line, so there is no total to check against
    /// and no last frame.
    NoGameOver,
    /// A unit line names a definition id that `unit_defs` has no entry for.
    UnknownUnitDef(i32),
    /// The track names a unit definition that `unit_defs` does not hold, so
    /// the track is not from the run the log is.
    TrackUnitDefUnknown(String),
    /// The counts of units created and destroyed differ from the log's.
    CountsDiffer(Vec<CountDifference>),
    Track(TrackError),
    Io(std::io::Error),
    Json(serde_json::Error),
}

impl fmt::Display for StatsError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            StatsError::NoGameOver => write!(f, "the log has no game over line"),
            StatsError::UnknownUnitDef(def) => {
                write!(
                    f,
                    "the log names unit definition {def}, which is not in the list"
                )
            }
            StatsError::TrackUnitDefUnknown(name) => write!(
                f,
                "the track names unit definition {name}, which is not in the log's list"
            ),
            StatsError::CountsDiffer(differences) => {
                write!(f, "the unit counts differ from the log's:")?;
                for d in differences {
                    write!(
                        f,
                        " team {} {} log {} counted {};",
                        d.team, d.figure, d.log, d.counted
                    )?;
                }
                Ok(())
            }
            StatsError::Track(e) => write!(f, "reading the track: {e}"),
            StatsError::Io(e) => write!(f, "{e}"),
            StatsError::Json(e) => write!(f, "{e}"),
        }
    }
}

impl std::error::Error for StatsError {}

impl From<TrackError> for StatsError {
    fn from(e: TrackError) -> Self {
        StatsError::Track(e)
    }
}

impl From<std::io::Error> for StatsError {
    fn from(e: std::io::Error) -> Self {
        StatsError::Io(e)
    }
}

impl From<serde_json::Error> for StatsError {
    fn from(e: serde_json::Error) -> Self {
        StatsError::Json(e)
    }
}

/// Work out the match stats of one analysed replay.
///
/// `unit_defs` is the run's own list of unit definitions in id order, which is
/// the log's `unit_def` lines or the stored set they went to.
/// `logger_version` is the version stamped on the stored analysis. The track
/// must be the one recorded in the same run as the log.
pub fn compute<R: Read + Seek>(
    log: &EventLog,
    unit_defs: &[UnitDef],
    logger_version: u32,
    track: &mut TrackReader<R>,
) -> Result<MatchStats, StatsError> {
    let over = log.game_over().ok_or(StatsError::NoGameOver)?;
    let composed = composition::compose(log, unit_defs)?;
    composition::check(over, &composed.tally)?;

    let first_frame = log
        .lines
        .iter()
        .find_map(|line| match line {
            LogLine::GameStart { frame } => Some(*frame),
            _ => None,
        })
        .unwrap_or(0);
    let last_frame = over.frame;
    let header = track.header().clone();
    let frames = value::sample_frames(first_frame, last_frame, VALUE_STEP);
    let production = value::production(track, unit_defs, &frames)?;
    let value = value::value(&composed.composition, &composed.types, &frames, production);
    let progress = kills::progress(track, &composed.deaths)?;
    let kills = kills::kills(&composed.deaths, &progress, &composed.types);
    let team_unit_types = kills::team_unit_types(&composed.composition, &kills, &composed.damage);

    Ok(MatchStats {
        stats_version: STATS_VERSION,
        game_id: header.game_id.iter().map(|b| format!("{b:02x}")).collect(),
        logger_version,
        recorder_version: header.recorder_version.into(),
        frames_per_second: header.frames_per_second.into(),
        first_frame,
        last_frame,
        missing: vec![],
        unit_types: Some(composed.types),
        composition: Some(composed.composition),
        value: Some(value),
        kills: Some(kills),
        team_unit_types: Some(team_unit_types),
    })
}

/// The file as it is stored and sent: JSON, compressed with gzip.
pub fn encode(stats: &MatchStats) -> Result<Vec<u8>, StatsError> {
    let mut out = GzEncoder::new(Vec::new(), Compression::best());
    serde_json::to_writer(&mut out, stats)?;
    out.flush()?;
    Ok(out.finish()?)
}

/// Read a file [`encode`] wrote.
pub fn decode(bytes: &[u8]) -> Result<MatchStats, StatsError> {
    let mut json = Vec::new();
    GzDecoder::new(bytes).read_to_end(&mut json)?;
    Ok(serde_json::from_slice(&json)?)
}

/// Each team's count of something, for the check.
pub(crate) type TeamCounts = BTreeMap<i32, i64>;
