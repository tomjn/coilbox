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

use std::collections::{BTreeMap, HashMap};
use std::fmt;
use std::io::{Read, Seek, Write};

use coilbox_replay::analysis::log::{EventLog, LogLine};
use coilbox_replay::unit_def::UnitDef;
use coilbox_track::{Info, TrackError, TrackReader};
use coilbox_unit_class::UnitClass;
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use flate2::Compression;
use serde::{Deserialize, Serialize};

mod advantage;
mod awards;
mod battles;
mod composition;
mod economy;
mod kills;
mod scouting;
mod value;

pub use advantage::{RULES as ADVANTAGE_RULES, WHOLE as WHOLE_SHARE};
pub use awards::IDS as AWARD_IDS;
pub use battles::RULES as BATTLE_RULES;
pub use composition::why;
pub use economy::{kind as economy_kind, RULES as ECONOMY_RULES};

/// The version of the file's format. Raised whenever a part is added or a
/// part's meaning changes, so a reader can tell a file made before the change.
pub const STATS_VERSION: u32 = 9;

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
    /// The rules [`MatchStats::battles`] was found with. Added in version 4,
    /// and present whenever `battles` is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub battle_rules: Option<BattleRules>,
    /// Added in version 4.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub battles: Option<Battles>,
    /// The rules [`MatchStats::advantage`] and [`MatchStats::key_moments`]
    /// were worked out with. Added in version 5, and present whenever
    /// `advantage` is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub advantage_rules: Option<AdvantageRules>,
    /// Added in version 5.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub advantage: Option<Advantage>,
    /// Added in version 5.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub key_moments: Option<KeyMoments>,
    /// The rules [`MatchStats::economy`] was worked out with. Added in version
    /// 6, and present whenever `economy` is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub economy_rules: Option<EconomyRules>,
    /// Added in version 6.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub economy: Option<Economy>,
    /// Added in version 7.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub matchups: Option<Matchups>,
    /// Added in version 8.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub awards: Option<Awards>,
    /// Added in version 9.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scouting: Option<Scouting>,
}

/// When each side first saw what its enemies had, from the sight the track
/// holds. Frames are `None` where the side never saw it.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Scouting {
    pub types: ScoutingTypes,
    pub teams: ScoutingTeams,
}

/// Each side and each unit type a team of another side had, ordered by side
/// and then type, as columns.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScoutingTypes {
    /// The ally team that saw it.
    pub side: Vec<i32>,
    /// An index into [`UnitTypes`].
    #[serde(rename = "type")]
    pub unit_type: Vec<u32>,
    /// The first frame the side had an enemy unit of the type in line of
    /// sight, and the first it had one on radar. The engine puts a unit in
    /// line of sight on radar too, so `radar` is never later than `seen`.
    pub seen: Vec<Option<i32>>,
    pub radar: Vec<Option<i32>>,
}

/// Each side and each team of another side, ordered by side and then team, as
/// columns.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScoutingTeams {
    /// The ally team that saw it.
    pub side: Vec<i32>,
    /// The enemy team.
    pub team: Vec<i32>,
    /// The first frame the side had the team's start unit in line of sight,
    /// and the first it had any of the team's buildings there.
    pub start_unit: Vec<Option<i32>>,
    pub building: Vec<Option<i32>>,
}

/// Each place in each award, in the order of [`AWARD_IDS`] and then best
/// first, as columns. An award nobody earned has no row.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Awards {
    /// The award's id. See [`AWARD_IDS`].
    pub award: Vec<String>,
    /// 1 is first. Teams with the same score share a place.
    pub place: Vec<u32>,
    pub team: Vec<i32>,
    /// Metal for the two kill awards and for metal produced, metal destroyed
    /// for each metal spent for efficiency, damage for damage taken and
    /// seconds for the time without a kill. `None` for winning everything.
    pub score: Vec<Option<f64>>,
    /// Finished units of another side destroyed whose type has no metal cost,
    /// which count nothing.
    pub unpriced: u32,
}

/// What each team's unit type did to each other team's unit type, one row for
/// each pair that made a kill or, by the log's `unit_type_damage` line, did
/// damage, ordered by attacking team and type and then by victim team and
/// type, as columns.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Matchups {
    /// The attacker's team, and an index into [`UnitTypes`].
    pub team: Vec<i32>,
    #[serde(rename = "type")]
    pub unit_type: Vec<u32>,
    /// The victim's team, and an index into [`UnitTypes`].
    pub target_team: Vec<i32>,
    pub target_type: Vec<u32>,
    /// Damage dealt, rounded. `None` for a log from before logger version 10,
    /// which has no `unit_type_damage` line.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub damage: Option<Vec<i64>>,
    /// Rows of [`Kills`] with this killer and victim, and the value of the
    /// units they killed.
    pub kills: Vec<u32>,
    pub killed_metal: Vec<i64>,
    pub killed_energy: Vec<i64>,
}

/// What counted as a stall, as a loss to full storage and as an idle factory.
/// Times are in frames.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EconomyRules {
    /// Frames in one step. Stalls and losses to full storage are judged a
    /// step at a time, from the file's first frame.
    pub step: u32,
    /// How near to nothing counts as a stall. A team stalled on a resource in
    /// a step when, on a frame of it, its pull was above its income and it
    /// held less than its units asked for in this many frames.
    pub stall_pull_frames: u32,
    /// The least a team must lose to full storage in a step, in whole metal
    /// or energy, for the step to count.
    pub min_excess: u32,
    /// The shortest time a factory has to stand idle to count.
    pub min_factory_idle: u32,
    /// Frames between two samples of [`Economy::idle_builders`].
    pub builder_step: u32,
}

/// Each team's stalls, losses to full storage, idle factories and idle
/// builders. The totals are columns with one entry for each of `teams`.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Economy {
    /// Every team but Gaia's, in rising order.
    pub teams: Vec<i32>,
    /// Frames the team was stalled on each resource. `None` for a track with
    /// no team numbers.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stall_frames: Option<Resources<Vec<u32>>>,
    /// Whole metal and energy lost because storage was full.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub excess: Option<Resources<Vec<i64>>>,
    /// Frames in which it lost any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub excess_frames: Option<Resources<Vec<u32>>>,
    /// Frames of finished factories, added up over the team's factories.
    pub factory_frames: Vec<u32>,
    /// Frames of those in which a factory stood idle, added up the same way.
    pub idle_factory_frames: Vec<u32>,
    /// Frames of finished builders, added up over the team's builders, as the
    /// samples of `idle_builders` stand for them.
    pub builder_frames: Vec<u32>,
    pub idle_builder_frames: Vec<u32>,
    /// The share of the team's finished builders with no work, in ten
    /// thousandths, at every [`EconomyRules::builder_step`] frames from the
    /// file's first frame: team, then sample. `None` where it had none.
    pub idle_builders: Vec<Vec<Option<i64>>>,
    pub stretches: EconomyStretches,
}

/// Each stretch of a stall, a loss to full storage or an idle factory, in
/// order of start, as columns.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EconomyStretches {
    pub team: Vec<i32>,
    /// What it is. See [`economy_kind`].
    pub kind: Vec<u8>,
    /// Its first frame, and the first frame after it.
    pub start: Vec<i32>,
    pub end: Vec<i32>,
    /// The engine's id of the idle factory. `None` for any other kind.
    pub unit: Vec<Option<i32>>,
    /// Whole metal or energy lost to full storage. `None` for any other kind.
    pub amount: Vec<Option<i64>>,
}

/// How the advantage was sampled and what counted as a key moment. Shares
/// and swings are in ten thousandths of a whole.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AdvantageRules {
    /// Frames between two samples of [`Advantage`], a whole number of
    /// [`VALUE_STEP`]s.
    pub step: u32,
    /// The frames a swing is measured over, a whole number of steps.
    pub stretch: u32,
    /// The most key moments kept.
    pub moments: u32,
    /// The least rise in a side's share of army value that is a key moment.
    pub min_swing: i64,
    /// The least army value all sides together must have at both ends of a
    /// stretch for it to hold a key moment, as a part of the most they had
    /// at any sample of the match.
    pub min_army: i64,
}

/// Each side's share of what all sides had, sampled every
/// [`AdvantageRules::step`] frames from the file's first frame. A share is in
/// ten thousandths, and the sides' shares add up to 10,000 at every sample.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Advantage {
    /// Each side's ally team, in rising order.
    pub sides: Vec<i32>,
    /// The teams on each side.
    pub teams: Vec<Vec<i32>>,
    /// Side, then sample.
    pub army: Vec<Vec<i64>>,
    pub economy: Vec<Vec<i64>>,
    /// `None` for a track with no team numbers.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub metal_income: Option<Vec<Vec<i64>>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub energy_income: Option<Vec<Vec<i64>>>,
}

/// The largest swings in a side's share of army value, largest first, as
/// columns.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct KeyMoments {
    /// The sample in the stretch where the side's share rose most.
    pub frame: Vec<i32>,
    /// The stretch the swing was measured over.
    pub start: Vec<i32>,
    pub end: Vec<i32>,
    /// The ally team of the side that gained.
    pub side: Vec<i32>,
    /// How much its share of army value rose over the stretch.
    pub swing: Vec<i64>,
    /// A row of [`Battles`], or `None` where no battle was being fought.
    pub battle: Vec<Option<u32>>,
}

/// What counted as a battle. Distances are in elmos.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BattleRules {
    /// Frames in one of the log's damage stretches, which time is cut into.
    pub damage_frames: u32,
    /// The side of the square cells the map is cut into.
    pub cell: u32,
    /// Two active cells that touch are in one battle when their stretches
    /// start at most this many frames apart, so a battle ends once its area
    /// has had no activity for this long.
    pub quiet_frames: u32,
    /// The damage in one cell in one stretch that makes it active. A kill by
    /// another team makes it active whatever the damage.
    pub min_cell_damage: f64,
    /// The kills a group of active cells needs to be a battle.
    pub min_deaths: u32,
    /// How far outside a battle's box a unit still counts as in its area.
    pub margin: u32,
    /// How long a unit has to be in the area to count as one its team had
    /// there.
    pub presence_frames: u32,
    /// Frames between two looks at where the units are.
    pub sample_step: u32,
}

/// The battles of the match, in order of their start, as columns. A battle is
/// found elsewhere in the part by its row here.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Battles {
    pub start: Vec<i32>,
    pub end: Vec<i32>,
    /// The box the battle's damage and kills fell in, in elmos.
    pub min_x: Vec<i32>,
    pub min_z: Vec<i32>,
    pub max_x: Vec<i32>,
    pub max_z: Vec<i32>,
    /// The metal of the wrecks made in the area during the battle that were
    /// still there at its end. `null` for a track with no feature metal.
    pub wreck_metal: Vec<Option<i64>>,
    pub teams: BattleTeams,
    pub types: BattleTypes,
}

/// Each team in each battle.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BattleTeams {
    /// A row of [`Battles`].
    pub battle: Vec<u32>,
    pub team: Vec<i32>,
    pub lost: Vec<u32>,
    pub lost_metal: Vec<i64>,
    pub lost_energy: Vec<i64>,
    pub damage_dealt: Vec<i64>,
    pub damage_taken: Vec<i64>,
    pub present: Vec<u32>,
    pub present_metal: Vec<i64>,
    pub present_energy: Vec<i64>,
}

/// Each unit type each team lost or had in each battle.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BattleTypes {
    /// A row of [`Battles`].
    pub battle: Vec<u32>,
    pub team: Vec<i32>,
    /// An index into [`UnitTypes`].
    #[serde(rename = "type")]
    pub unit_type: Vec<u32>,
    pub lost: Vec<u32>,
    pub present: Vec<u32>,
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
    /// The track has no unit types to take in place of the log's `unit_def`
    /// lines: it was recorded before recorder version 6.
    TrackHasNoUnitTypes {
        recorder_version: u16,
    },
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
            StatsError::TrackHasNoUnitTypes { recorder_version } => write!(
                f,
                "the track is from recorder version {recorder_version}, which wrote no unit types"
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

/// The run's unit definitions by the id the engine gave each, which is the
/// `def` on the log's lines.
pub(crate) type Defs = BTreeMap<i32, UnitDef>;

/// A list in id order, as the log's `unit_def` lines give it. The engine
/// numbers definitions from 1.
pub(crate) fn by_id(unit_defs: &[UnitDef]) -> Defs {
    (1..).zip(unit_defs.iter().cloned()).collect()
}

/// A number of a track's unit type as the log's `unit_def` line writes the
/// same number: to four decimal places.
fn as_logged(value: f32) -> f64 {
    (f64::from(value) * 1e4).round() / 1e4
}

/// The unit definitions a track's info chunk gives, by the engine's id, read
/// as the log's `unit_def` lines would give them for the same run: costs
/// always, and any other number only when it is not 0. A track lists only the
/// definitions it uses.
pub fn unit_defs_of_track(info: &Info) -> BTreeMap<i32, UnitDef> {
    let other = |value: f32| Some(as_logged(value)).filter(|v| *v != 0.0);
    info.unit_defs
        .iter()
        .zip(&info.unit_types)
        .map(|(name, t)| {
            let def = UnitDef {
                name: name.clone(),
                metal_cost: Some(as_logged(t.metal_cost)),
                energy_cost: Some(as_logged(t.energy_cost)),
                mobile: t.mobile,
                builder: t.builder,
                builds: t.builds,
                armed: t.armed,
                transport_capacity: other(t.transport_capacity),
                metal_make: other(t.metal_make),
                energy_make: other(t.energy_make),
                makes_metal: other(t.makes_metal),
                extracts_metal: other(t.extracts_metal),
                wind_generator: other(t.wind_generator),
                tidal_generator: other(t.tidal_generator),
                metal_upkeep: other(t.metal_upkeep),
                energy_upkeep: other(t.energy_upkeep),
                metal_storage: other(t.metal_storage),
                energy_storage: other(t.energy_storage),
                radar_distance: other(t.radar_distance),
                sonar_distance: other(t.sonar_distance),
                radar_distance_jam: other(t.radar_distance_jam),
                sonar_distance_jam: other(t.sonar_distance_jam),
                seismic_distance: other(t.seismic_distance),
                icon_type: Some(t.icon_type.clone()).filter(|icon| !icon.is_empty()),
                income_energy: other(t.income_energy),
                income_metal: other(t.income_metal),
                metal_extractor_mult: other(t.metal_extractor_mult),
                ..UnitDef::default()
            };
            (i32::from(t.engine_id), def)
        })
        .collect()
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
    compute_with(log, &by_id(unit_defs), logger_version, track)
}

/// [`compute`] for a log that has no `unit_def` lines, such as the hub's copy
/// of one, taking the unit definitions from the track's info chunk instead. A
/// track from before recorder version 6 has none to give, and is an error.
pub fn compute_from_track<R: Read + Seek>(
    log: &EventLog,
    logger_version: u32,
    track: &mut TrackReader<R>,
) -> Result<MatchStats, StatsError> {
    let info = track.info()?;
    if info.unit_types.is_empty() {
        return Err(StatsError::TrackHasNoUnitTypes {
            recorder_version: track.header().recorder_version,
        });
    }
    compute_with(log, &unit_defs_of_track(&info), logger_version, track)
}

fn compute_with<R: Read + Seek>(
    log: &EventLog,
    unit_defs: &Defs,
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
    let mut missing = Vec::new();
    let (battle_rules, battles) =
        match battles::find(log, &composed.deaths, &BATTLE_RULES, last_frame) {
            Some(found) => {
                let (battles, wreck_metal) = battles::measure(
                    track,
                    &found,
                    &composed.deaths,
                    &kills,
                    &composed.types,
                    &BATTLE_RULES,
                )?;
                if !wreck_metal {
                    missing.push("battles.wreckMetal".to_string());
                }
                let rules = BattleRules {
                    damage_frames: log.header().map_or(0, |h| h.damage_frames as u32),
                    ..BATTLE_RULES
                };
                (Some(rules), Some(battles))
            }
            None => {
                missing.push("battles".to_string());
                (None, None)
            }
        };
    let gaia_team = log.header().map(|h| h.gaia_team);
    let (advantage, has_income, army_totals) = advantage::advantage(
        track,
        &value,
        first_frame,
        last_frame,
        gaia_team,
        &ADVANTAGE_RULES,
    )?;
    if !has_income {
        missing.push("advantage.metalIncome".to_string());
        missing.push("advantage.energyIncome".to_string());
    }
    let key_moments = advantage::key_moments(
        &advantage,
        &army_totals,
        battles.as_ref(),
        first_frame,
        &ADVANTAGE_RULES,
    );
    let teams: Vec<i32> = advantage.teams.iter().flatten().copied().collect();
    let (economy, has_numbers) = economy::economy(
        log,
        track,
        unit_defs,
        &teams,
        first_frame,
        last_frame,
        &ECONOMY_RULES,
    )?;
    if !has_numbers {
        for key in ["stallFrames", "excess", "excessFrames"] {
            missing.push(format!("economy.{key}"));
        }
    }
    let matchups = kills::matchups(&kills, composed.type_damage.as_ref());
    if matchups.damage.is_none() {
        missing.push("matchups.damage".to_string());
    }
    let sides: HashMap<i32, i32> = advantage
        .sides
        .iter()
        .zip(&advantage.teams)
        .flat_map(|(&side, teams)| teams.iter().map(move |&team| (team, side)))
        .collect();
    let awards = if sides.is_empty() {
        missing.push("awards".to_string());
        None
    } else {
        Some(awards::awards(
            log,
            over,
            unit_defs,
            &sides,
            first_frame,
            f64::from(header.frames_per_second),
        ))
    };
    let scouting = scouting::scouting(log, track, &sides, &composed.composition, &composed.types)?;
    if scouting.is_none() {
        missing.push("scouting".to_string());
    }

    Ok(MatchStats {
        stats_version: STATS_VERSION,
        game_id: header.game_id.iter().map(|b| format!("{b:02x}")).collect(),
        logger_version,
        recorder_version: header.recorder_version.into(),
        frames_per_second: header.frames_per_second.into(),
        first_frame,
        last_frame,
        missing,
        unit_types: Some(composed.types),
        composition: Some(composed.composition),
        value: Some(value),
        kills: Some(kills),
        team_unit_types: Some(team_unit_types),
        battle_rules,
        battles,
        advantage_rules: Some(ADVANTAGE_RULES),
        advantage: Some(advantage),
        key_moments: Some(key_moments),
        economy_rules: Some(ECONOMY_RULES),
        economy: Some(economy),
        matchups: Some(matchups),
        awards,
        scouting,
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
