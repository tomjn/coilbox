//! One replay's build orders reduced to totals by who gave them and which unit
//! they asked for, for a count across a library of replays (#1167).
//!
//! A player's dossier adds up what they ordered over every replay they are in.
//! Sending each replay's orders to the frontend would mean walking every demo on
//! every visit, so each replay is walked here, once, and what leaves is a short
//! table: for each seat and each unit definition id, how many orders placed a
//! building, how many went to a factory queue, and how many units they asked
//! for.
//!
//! The ids mean something only against the unit list of the build the match was
//! played on (#1176). Nothing here names a unit. [`with_lists`] hands over the
//! list the unit definition store keeps for each replay, and the frontend
//! decides whether a replay can be named at all.
//!
//! For a match with a stored analysis the table gains what the simulation did:
//! how many of each unit a team finished, how many of those died, and the damage
//! they dealt.
//!
//! A replay file does not change, so its totals are kept in the app's cache
//! directory, one small file per replay, the way `map_grids` keeps its counts.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use flate2::Compression;
use picoframe_core::CliResult;
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Runtime};

use super::analysis::log::UNIT_DAMAGE_SINCE;
use super::analysis::store::{self, AnalysisState};
use super::build_orders::{build_orders_from_stream, player_teams};
use super::def_sets::{self, Ids, Link, UnitDef};
use super::match_setup::MatchSetup;
use super::{build_demo_info, find_game, parse_tdf, player_names, read_header_and_script, stream};
use crate::model::CommandOrigin;

/// Raised whenever a kept file would no longer be what this code writes: the
/// shape of [`ReplayUnitOrders`], which orders are counted, how a seat is told
/// from another, or which events count as finished and died. A file kept under
/// another version is not read, and the replay is walked again.
///
/// 2: a replay carries its match's setup, which the unit list it is read
/// against is now read with (#3847).
/// 3: a unit's events carry the damage it dealt (#3895).
pub const UNIT_ORDERS_VERSION: u32 = 3;

/// The folder under the app's cache directory that holds the kept files. It is
/// in `caches::CACHE_SUBDIRS`, so the storage screen sizes it and clears it.
pub(crate) const CACHE_DIR: &str = "coilbox-replay-unit-orders";

const CACHE_EXTENSION: &str = ".json.gz";

/// What one seat ordered of one unit definition.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DefOrders {
    /// The unit definition id, as the recorded game's engine numbered it.
    pub def: u32,
    /// Orders that placed a building: the ones with a position.
    pub placed: u32,
    /// Orders to a factory queue: the ones with none.
    pub queued: u32,
    /// Units asked for, the sum of each order's count. Queue removals are not
    /// orders and are not taken off.
    pub units: u32,
}

/// One seat's orders: a player's own, or those of a skirmish AI, which the
/// player hosting it sends.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Seat {
    /// The player number the orders arrived from.
    pub player: u8,
    /// The player's name, where the start script or the stream gives one.
    /// Absent for an AI's seat.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// The team of the skirmish AI the orders were for. Absent for a player's
    /// own orders.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ai_team: Option<i32>,
    /// In id order.
    pub defs: Vec<DefOrders>,
}

/// What the simulation did with one unit definition for one team.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DefEvents {
    /// The unit definition id, as the analysis run's engine numbered it.
    pub def: u32,
    /// Units the team finished building.
    pub finished: u32,
    /// Finished units that were destroyed while the team had them.
    pub died: u32,
    /// The damage the units the team finished dealt while it held them. Only
    /// means something when [`ReplayUnitOrders::events_damage`] is true.
    pub dealt: f64,
}

/// One team's finished and destroyed units in a stored analysis.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TeamEvents {
    pub team: i32,
    /// In id order.
    pub defs: Vec<DefEvents>,
}

/// One replay, reduced.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReplayUnitOrders {
    pub path: String,
    /// The match's id, which the unit definition store and the analysis store
    /// file a match under. Absent for a remix, which carries its original's
    /// id, and for a header with none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub game_id: Option<String>,
    pub remixed: bool,
    /// The game and version whose build numbered the ids in `seats`. For a
    /// remix that is the game it was recorded on, not the one it points at.
    pub game_type: String,
    /// The match's setup as the engine held it, which the game's unit list is
    /// read with (#3847). Absent for a start script the engine would have
    /// refused.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub match_setup: Option<MatchSetup>,
    /// The last frame the stream reached. 30 frames are one second.
    pub last_frame: i32,
    /// True when the walk stopped early, so later orders are missing.
    pub incomplete: bool,
    /// Factory queue orders that took units off a queue. Not in `seats`.
    pub removals: u32,
    /// Players first by number, then AIs by team.
    pub seats: Vec<Seat>,
    /// What each team finished and lost. Absent when the match has no stored
    /// analysis with events, which is a different thing from an analysis in
    /// which nothing was finished.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub events: Option<Vec<TeamEvents>>,
    /// True when the analysis behind `events` is from a logger that recorded
    /// damage for each unit. Otherwise `dealt` is nought for want of a record,
    /// not because nothing was dealt.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub events_damage: bool,
    /// Whether the orders came from a kept file and not from a walk. Never
    /// true in a kept file itself.
    #[serde(default)]
    pub from_cache: bool,
}

/// Walk one replay and total its build orders. The whole file is read and held
/// while it is walked, so call this for one replay at a time.
pub fn reduce_replay(demo: &Path) -> Result<ReplayUnitOrders, String> {
    let raw = read_header_and_script(demo)?;
    let game = find_game(&parse_tdf(&raw.script));
    let names = player_names(&game);
    let teams = player_teams(&game);
    let info = build_demo_info(raw, &game, None, None);
    let walked = stream::read_stream(demo)?;
    let read = build_orders_from_stream(&walked, names, teams);

    let named: HashMap<u8, &str> = read
        .players
        .iter()
        .map(|p| (p.player, p.name.as_str()))
        .collect();
    // An AI's seat sorts after every player's: `None` is less than `Some`.
    let mut seats: BTreeMap<(Option<i32>, u8), BTreeMap<u32, DefOrders>> = BTreeMap::new();
    for order in &read.orders {
        let ai_team = match order.origin {
            CommandOrigin::Ai { team, .. } => Some(i32::from(team)),
            _ => None,
        };
        // An id that is not a positive number names nothing in any list, and
        // 0 is one no list answers for.
        let def = u32::try_from(order.unit_def_id).unwrap_or(0);
        let entry = seats
            .entry((ai_team, order.player))
            .or_default()
            .entry(def)
            .or_insert(DefOrders {
                def,
                placed: 0,
                queued: 0,
                units: 0,
            });
        if order.position.is_some() {
            entry.placed += 1;
        } else {
            entry.queued += 1;
        }
        entry.units = entry.units.saturating_add(order.count);
    }

    Ok(ReplayUnitOrders {
        path: demo.to_string_lossy().into_owned(),
        game_id: info
            .game_id
            .as_deref()
            .filter(|_| !info.remixed)
            .and_then(|id| store::valid_game_id(id).ok()),
        remixed: info.remixed,
        game_type: info
            .source_gametype
            .filter(|_| info.remixed)
            .unwrap_or(info.game_type),
        match_setup: info.match_setup,
        last_frame: read.last_frame,
        incomplete: read.incomplete,
        removals: read.removals,
        seats: seats
            .into_iter()
            .map(|((ai_team, player), defs)| Seat {
                player,
                name: ai_team
                    .is_none()
                    .then(|| named.get(&player).map(|n| n.to_string()))
                    .flatten(),
                ai_team,
                defs: defs.into_values().collect(),
            })
            .collect(),
        events: None,
        events_damage: false,
        from_cache: false,
    })
}

/// What says whether a match's stored analysis is the one a kept file counted:
/// when it was written. With it, which logger wrote it. `None` when there is no
/// analysis with events.
fn analysis_signature(analyses: &Path, game_id: &str) -> Option<(u64, u32)> {
    let stored = store::read(analyses, game_id).ok().flatten()?;
    (stored.state != AnalysisState::Diverged).then_some((
        stored.provenance.analysed_at_ms,
        stored.provenance.logger_version,
    ))
}

/// Total what each team finished and lost in a match's stored analysis.
///
/// A unit is finished on its `unit_finished` line, for the team that line
/// names. It died when a `unit_destroyed` line names a unit that had been
/// finished, for the team that had it then. A unit destroyed before it was
/// finished is a build that was cancelled or shot down, and is neither.
///
/// Damage dealt is the `unit_damage` lines of a unit the line's own team
/// finished. The metal it is set against is the cost of the units the team
/// finished, so a unit it was given or captured is on neither side. A dead unit's
/// line comes after its `unit_destroyed` line, because its death explosion does.
pub fn reduce_events(analyses: &Path, game_id: &str) -> Option<Vec<TeamEvents>> {
    let kinds = ["unit_finished", "unit_destroyed", "unit_damage"].map(String::from);
    let page = store::read_events(analyses, game_id, Some(&kinds), 0, None).ok()?;
    let mut teams: BTreeMap<i32, BTreeMap<u32, DefEvents>> = BTreeMap::new();
    // The engine gives a dead unit's id to a later one, so a finished unit is
    // forgotten when it dies.
    let mut alive: HashSet<i64> = HashSet::new();
    // Who finished each unit and what as. Kept after it dies, for the lines that
    // follow, until the id is given to a unit that is finished in turn.
    let mut finished_by: HashMap<i64, (i32, u32)> = HashMap::new();
    for event in &page.events {
        let whole = |key: &str| event.get(key).and_then(|v| v.as_i64());
        let (Some(unit), Some(def), Some(team)) = (whole("unit"), whole("def"), whole("team"))
        else {
            continue;
        };
        let (Ok(def), Ok(team)) = (u32::try_from(def), i32::try_from(team)) else {
            continue;
        };
        let (finished, died, dealt) = match event.get("kind").and_then(|k| k.as_str()) {
            Some("unit_finished") => {
                alive.insert(unit);
                finished_by.insert(unit, (team, def));
                (1, 0, 0.0)
            }
            Some("unit_destroyed") if alive.remove(&unit) => (0, 1, 0.0),
            Some("unit_damage") if finished_by.get(&unit) == Some(&(team, def)) => (
                0,
                0,
                event.get("dealt").and_then(|v| v.as_f64()).unwrap_or(0.0),
            ),
            _ => continue,
        };
        let entry = teams
            .entry(team)
            .or_default()
            .entry(def)
            .or_insert(DefEvents {
                def,
                finished: 0,
                died: 0,
                dealt: 0.0,
            });
        entry.finished += finished;
        entry.died += died;
        entry.dealt += dealt;
    }
    Some(
        teams
            .into_iter()
            .map(|(team, defs)| TeamEvents {
                team,
                defs: defs.into_values().collect(),
            })
            .collect(),
    )
}

/// A kept file: one replay's totals and what they were counted from.
#[derive(Serialize, Deserialize)]
struct Kept {
    version: u32,
    /// The replay file's size and modified time when it was walked.
    size_bytes: u64,
    modified_ms: u64,
    /// When the analysis the events were counted from was written, or `None`
    /// when there was none.
    events_from: Option<u64>,
    orders: ReplayUnitOrders,
}

/// The name of a replay's kept file. From the path, so two folders holding the
/// same file name do not share one.
fn kept_name(demo: &Path) -> String {
    format!(
        "{}{CACHE_EXTENSION}",
        crate::hash_id(&[&demo.to_string_lossy()])
    )
}

fn load_kept(path: &Path) -> Option<Kept> {
    let mut json = Vec::new();
    GzDecoder::new(std::fs::File::open(path).ok()?)
        .read_to_end(&mut json)
        .ok()?;
    serde_json::from_slice(&json).ok()
}

fn save_kept(path: &Path, kept: &Kept) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut gz = GzEncoder::new(Vec::new(), Compression::default());
    gz.write_all(&serde_json::to_vec(kept)?)?;
    coilbox_gamebackup::write_atomic(path, &gz.finish()?)
}

fn file_signature(demo: &Path) -> Result<(u64, u64), String> {
    let md = std::fs::metadata(demo).map_err(|e| format!("read demo: {e}"))?;
    let modified_ms = md
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    Ok((md.len(), modified_ms))
}

/// One replay's totals, from its kept file when that is still good.
///
/// `cache_dir` is where kept files live, and `None` keeps nothing. `analyses`
/// is the analysis store, and `None` gives no events.
///
/// A kept file answers for the orders when it was written by this
/// [`UNIT_ORDERS_VERSION`] from a file of this size and modified time, which
/// is the test the stats store and the replay list use for "this file has not
/// changed". Its events answer when the match's stored analysis is the one
/// they were counted from. An analysis that arrived, changed or went since
/// then costs a read of the analysis and no walk of the replay.
///
/// Failing to write a kept file is not an error: the next call walks again.
pub fn replay_unit_orders(
    demo: &Path,
    cache_dir: Option<&Path>,
    analyses: Option<&Path>,
) -> Result<ReplayUnitOrders, String> {
    let (size_bytes, modified_ms) = file_signature(demo)?;
    let kept_path = cache_dir.map(|dir| dir.join(kept_name(demo)));
    let kept = kept_path.as_deref().and_then(load_kept).filter(|k| {
        k.version == UNIT_ORDERS_VERSION
            && k.size_bytes == size_bytes
            && k.modified_ms == modified_ms
    });
    let (mut orders, walked, kept_events_from) = match kept {
        Some(k) => (k.orders, false, k.events_from),
        None => (reduce_replay(demo)?, true, None),
    };

    let game_id = orders.game_id.clone();
    let analysis = analyses
        .zip(game_id.as_deref())
        .and_then(|(dir, id)| analysis_signature(dir, id).map(|sig| (dir, id, sig)));
    let events_from = analysis.map(|(_, _, (at, _))| at);
    if walked || kept_events_from != events_from {
        orders.events = analysis.and_then(|(dir, id, _)| reduce_events(dir, id));
        orders.events_damage = orders.events.is_some()
            && analysis.is_some_and(|(_, _, (_, logger))| logger >= UNIT_DAMAGE_SINCE);
        if let Some(path) = &kept_path {
            let _ = save_kept(
                path,
                &Kept {
                    version: UNIT_ORDERS_VERSION,
                    size_bytes,
                    modified_ms,
                    events_from,
                    orders: ReplayUnitOrders {
                        from_cache: false,
                        ..orders.clone()
                    },
                },
            );
        }
    }
    orders.from_cache = !walked;
    Ok(orders)
}

/// A replay that was asked for and not reduced, and why.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Failure {
    pub path: String,
    pub error: String,
}

/// [`replay_unit_orders`] for paths the frontend handed over, one replay at a
/// time.
///
/// A path is input, so each must be a replay in a folder the Replays list
/// reads under `roots`, by the same test the delete commands apply
/// ([`super::is_listed_replay`]). One that is not is refused and nothing of it
/// is opened. A replay that will not read is a failure of its own and does not
/// stop the rest.
pub fn listed_unit_orders(
    paths: &[PathBuf],
    cache_dir: Option<&Path>,
    analyses: Option<&Path>,
    roots: &[PathBuf],
) -> (Vec<ReplayUnitOrders>, Vec<Failure>) {
    let mut replays = Vec::new();
    let mut failed = Vec::new();
    for demo in paths {
        let read = if super::is_listed_replay(demo, roots) {
            replay_unit_orders(demo, cache_dir, analyses)
        } else {
            Err("not in a folder the Replays list reads".to_string())
        };
        match read {
            Ok(orders) => replays.push(orders),
            Err(error) => failed.push(Failure {
                path: demo.to_string_lossy().into_owned(),
                error,
            }),
        }
    }
    (replays, failed)
}

/// A replay's totals with the unit lists that name its ids.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Listed {
    #[serde(flatten)]
    pub orders: ReplayUnitOrders,
    /// The kept list that names the ids in `seats`, if one is kept.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stream_list: Option<Link>,
    /// The kept list that names the ids in `events`, if one is kept. Only on a
    /// replay that has events.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub events_list: Option<Link>,
}

/// Attach to each replay the lists the unit definition store keeps for it, and
/// answer every list named, once, by digest.
///
/// Which list names which ids is the store's own rule ([`def_sets::chosen`]):
/// an engine's list answers for the stream only when its run used the recorded
/// game. A link whose list is gone or does not read is passed over for the
/// next best, as on the replay's own page. A replay with no game id has
/// nothing filed under it, and with no store (`lists` is `None`) no replay has
/// a list.
///
/// The lists are not in the kept file, because the store gains one whenever a
/// replay is read against its game or analysed.
pub fn with_lists(
    lists: Option<&Path>,
    replays: Vec<ReplayUnitOrders>,
) -> (Vec<Listed>, BTreeMap<String, Vec<UnitDef>>) {
    // Every digest looked at, with its list when it read.
    let mut read: HashMap<String, Option<Vec<UnitDef>>> = HashMap::new();
    let mut sets: BTreeMap<String, Vec<UnitDef>> = BTreeMap::new();
    let listed = replays
        .into_iter()
        .map(|orders| {
            let links = lists
                .zip(orders.game_id.as_deref())
                .and_then(|(dir, id)| def_sets::links_for(dir, id).ok())
                .unwrap_or_default();
            let readable: Vec<Link> = links
                .into_iter()
                .filter(|link| {
                    read.entry(link.digest.clone())
                        .or_insert_with(|| {
                            lists.and_then(|dir| {
                                def_sets::read_set(dir, &link.digest).ok().flatten()
                            })
                        })
                        .is_some()
                })
                .collect();
            let stream_list = def_sets::chosen(&readable, Ids::Stream).cloned();
            let events_list = orders
                .events
                .as_ref()
                .and_then(|_| def_sets::chosen(&readable, Ids::Events).cloned());
            for link in [&stream_list, &events_list].into_iter().flatten() {
                if let Some(Some(units)) = read.get(&link.digest) {
                    sets.entry(link.digest.clone())
                        .or_insert_with(|| units.clone());
                }
            }
            Listed {
                orders,
                stream_list,
                events_list,
            }
        })
        .collect();
    (listed, sets)
}

/// Delete every kept file that is not for one of `live`, and say how many
/// went. This is what bounds the folder: after it there is at most one file
/// for each replay in the library.
pub fn sweep(cache_dir: &Path, live: impl IntoIterator<Item = PathBuf>) -> usize {
    let wanted: HashSet<String> = live.into_iter().map(|p| kept_name(&p)).collect();
    let Ok(entries) = std::fs::read_dir(cache_dir) else {
        return 0;
    };
    entries
        .flatten()
        .filter(|e| !wanted.contains(e.file_name().to_string_lossy().as_ref()))
        .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
        .filter(|e| std::fs::remove_file(e.path()).is_ok())
        .count()
}

/// Drop the kept totals of replays that have left the library, once for each
/// run of the app. It needs a listing of every replay folder, which is too
/// much to do on every call and enough to do once.
fn sweep_once(cache: &Path, roots: &[PathBuf]) {
    static SWEPT: std::sync::Once = std::sync::Once::new();
    SWEPT.call_once(|| {
        let live = roots
            .iter()
            .flat_map(|root| super::demo_file_entries(root))
            .map(|entry| entry.path);
        sweep(cache, live);
    });
}

/// `content_replay_unit_orders`, each replay in `paths` reduced to what every
/// seat ordered of every unit definition, for a count across many replays
/// (#1167). See [`ReplayUnitOrders`] for the totals and [`with_lists`] for the
/// unit lists that come with them.
///
/// Answers `{ replays, sets, failed }`. A path must be a replay in a folder
/// the Replays list reads, as the delete commands require, and one that is not
/// is answered in `failed` beside any that would not read.
#[tauri::command]
pub(crate) async fn content_replay_unit_orders<R: Runtime>(
    app: AppHandle<R>,
    paths: Vec<String>,
) -> CliResult {
    let cache = coilbox_portable::cache_dir(&app)
        .ok()
        .map(|dir| dir.join(CACHE_DIR));
    let analyses = store::app_store_dir(&app).ok();
    let lists = coilbox_portable::data_dir(&app)
        .ok()
        .map(|dir| def_sets::store_dir(&dir));
    match tauri::async_runtime::spawn_blocking(move || {
        let roots = super::library_roots();
        if let Some(cache) = &cache {
            sweep_once(cache, &roots);
        }
        let paths: Vec<PathBuf> = paths.iter().map(PathBuf::from).collect();
        let (replays, failed) =
            listed_unit_orders(&paths, cache.as_deref(), analyses.as_deref(), &roots);
        let (replays, sets) = with_lists(lists.as_deref(), replays);
        (replays, sets, failed)
    })
    .await
    {
        Ok((replays, sets, failed)) => CliResult::ok(json!({
            "replays": replays,
            "sets": def_sets::classed_sets(&sets),
            "failed": failed,
        })),
        Err(e) => CliResult::err(format!("replay unit orders task failed: {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::super::analysis::log::{LogLine, UnitDamageLine, UnitEvent};
    use super::super::def_sets::{Origin, Source};
    use super::super::stream::fixture::Packets;
    use super::*;
    use crate::model::Order;
    use coilbox_replay::demofile::fixture::DemoFixture;

    const SHIFT_KEY: u8 = 1 << 5;
    const NO_AI: u8 = 255;

    /// How many of a replay's build orders do not fit a unit list, the way the
    /// dossier counts it (`totalsMisfits` in `src/content/unitUsage.ts`): a
    /// placed order should name a unit that does not move, a factory order one
    /// that does, and no id should be past the end.
    fn misfits(replay: &ReplayUnitOrders, mobile: &[bool]) -> u32 {
        let mut count = 0;
        for def in replay.seats.iter().flat_map(|seat| &seat.defs) {
            match def.def.checked_sub(1).and_then(|i| mobile.get(i as usize)) {
                None => count += def.placed + def.queued,
                Some(true) => count += def.placed,
                Some(false) => count += def.queued,
            }
        }
        count
    }

    /// A game's name as the app compares two (`normalizeGameIdentity` in
    /// `src/content/resolveContent.ts`): lower case, no `v` ahead of a version
    /// number, and nothing but letters and digits.
    fn identity(name: &str) -> String {
        let lower: Vec<char> = name.to_lowercase().chars().collect();
        let mut out = String::new();
        for (i, c) in lower.iter().enumerate() {
            let starts_word = i == 0 || !lower[i - 1].is_ascii_alphanumeric();
            let before_digit = lower.get(i + 1).is_some_and(char::is_ascii_digit);
            if *c == 'v' && starts_word && before_digit {
                continue;
            }
            if c.is_ascii_alphanumeric() {
                out.push(*c);
            }
        }
        out
    }

    /// Over a library of real replays: how many have build orders that fit the
    /// unit list of the game installed under their exact name, read the old
    /// way and read with the match's own setup (#3847).
    ///
    /// Reads only. Nothing is asked of the unit definition store, so this is
    /// the unitsync read alone, not what a replay with a kept list shows.
    /// Reads what to run from the environment and does nothing without it:
    ///
    /// - `COILBOX_LIBRARY_DEMOS`: folders of replays, separated the way
    ///   `SPRING_DATADIR` is.
    /// - `COILBOX_LIBRARY_WORKER`: the unitsync worker binary.
    /// - `COILBOX_LIBRARY_UNITSYNC`: an engine's `libunitsync`.
    /// - `COILBOX_LIBRARY_DATADIR`: the content folder the games are in. The
    ///   worker reads it the way the app does.
    /// - `COILBOX_LIBRARY_CACHE`: an empty folder for the worker's cache.
    #[test]
    #[ignore = "needs a folder of replays, their games, an engine and the unitsync worker"]
    fn a_librarys_build_orders_fit_before_and_after_reading_with_the_setup() {
        let var = |name: &str| std::env::var(name).ok().filter(|v| !v.is_empty());
        let (Some(demos), Some(worker), Some(lib), Some(datadir), Some(cache)) = (
            var("COILBOX_LIBRARY_DEMOS"),
            var("COILBOX_LIBRARY_WORKER"),
            var("COILBOX_LIBRARY_UNITSYNC"),
            var("COILBOX_LIBRARY_DATADIR"),
            var("COILBOX_LIBRARY_CACHE"),
        ) else {
            eprintln!(
                "did nothing: set COILBOX_LIBRARY_DEMOS, COILBOX_LIBRARY_WORKER, \
                 COILBOX_LIBRARY_UNITSYNC, COILBOX_LIBRARY_DATADIR and COILBOX_LIBRARY_CACHE \
                 to run it"
            );
            return;
        };
        let run = |args: &[&str]| -> serde_json::Value {
            let out = std::process::Command::new(&worker)
                .args(["--lib", &lib, "--datadir", &datadir])
                .args(args)
                .output()
                .expect("the worker ran");
            serde_json::from_slice(&out.stdout).expect("the worker printed one JSON document")
        };
        // Whether each unit of a read moves, in id order, or None for a read
        // that gave no units.
        let mobile = |read: &serde_json::Value| -> Option<Vec<bool>> {
            let units = read["units"].as_array().filter(|u| !u.is_empty())?;
            Some(
                units
                    .iter()
                    .map(|u| u["mobile"].as_bool().unwrap_or(false))
                    .collect(),
            )
        };

        let scan = run(&[]);
        let games: Vec<(String, String)> = scan["games"]
            .as_array()
            .expect("the scan's games")
            .iter()
            .filter_map(|game| {
                Some((
                    identity(game["name"].as_str()?),
                    game["primaryArchive"]["name"].as_str()?.to_string(),
                ))
            })
            .collect();

        let mut paths: Vec<PathBuf> = Vec::new();
        for dir in demos.split(coilbox_proc::DATADIR_SEP) {
            let Ok(entries) = std::fs::read_dir(dir) else {
                continue;
            };
            paths.extend(
                entries
                    .filter_map(|entry| Some(entry.ok()?.path()))
                    .filter(|path| super::super::is_replay_path(path)),
            );
        }
        paths.sort();

        let setup_file = Path::new(&cache).join("setup.json");
        std::fs::create_dir_all(&cache).unwrap();
        let (mut unread, mut not_installed, mut no_orders, mut no_units) = (0, 0, 0, 0);
        let (mut checked, mut fit_before, mut fit_after) = (0, 0, 0);
        let (mut better, mut worse, mut same_list) = (0, 0, 0);
        let (mut orders_all, mut misfits_before, mut misfits_after) = (0u32, 0u32, 0u32);
        for path in &paths {
            let Ok(replay) = reduce_replay(path) else {
                unread += 1;
                continue;
            };
            let wanted = identity(&replay.game_type);
            let Some((_, archive)) = games.iter().find(|(name, _)| *name == wanted) else {
                not_installed += 1;
                continue;
            };
            let orders: u32 = replay
                .seats
                .iter()
                .flat_map(|seat| &seat.defs)
                .map(|def| def.placed + def.queued)
                .sum();
            if orders == 0 {
                no_orders += 1;
                continue;
            }
            let before = run(&["--unit-dataset", "--game", archive, "--cache-dir", &cache]);
            let after = match &replay.match_setup {
                Some(setup) => {
                    std::fs::write(&setup_file, serde_json::to_string(setup).unwrap()).unwrap();
                    run(&[
                        "--unit-dataset",
                        "--game",
                        archive,
                        "--cache-dir",
                        &cache,
                        "--match-setup-file",
                        &setup_file.to_string_lossy(),
                    ])
                }
                None => before.clone(),
            };
            let (Some(before), Some(after)) = (mobile(&before), mobile(&after)) else {
                no_units += 1;
                continue;
            };
            let (was, is) = (misfits(&replay, &before), misfits(&replay, &after));
            checked += 1;
            orders_all += orders;
            misfits_before += was;
            misfits_after += is;
            fit_before += u32::from(was == 0);
            fit_after += u32::from(is == 0);
            better += u32::from(is < was);
            worse += u32::from(is > was);
            same_list += u32::from(before == after);
        }
        let _ = std::fs::remove_file(&setup_file);
        eprintln!(
            "{} replays: {unread} would not read, {not_installed} name a game that is not \
             installed, {no_orders} hold no build orders, {no_units} name a game whose units \
             would not read, {checked} checked",
            paths.len()
        );
        eprintln!(
            "of {checked} checked, with {orders_all} build orders: {fit_before} fit before and \
             {fit_after} after, {misfits_before} orders did not fit before and {misfits_after} \
             after, {better} replays fit better, {worse} worse, and {same_list} are read \
             against a list that moves the same units"
        );
        assert_eq!(worse, 0, "a replay fits its list worse than it did");
    }

    fn order(id: i32, options: u8, params: &[f32]) -> Order {
        Order {
            id,
            options,
            params: params.to_vec(),
        }
    }

    /// A replay file in `dir` with these packets as its stream.
    fn replay(dir: &Path, name: &str, packets: Packets, game_id: u8) -> PathBuf {
        let path = dir.join(name);
        let fixture = DemoFixture {
            stream: packets.bytes(),
            game_id: [game_id; 16],
            ..Default::default()
        };
        std::fs::write(&path, fixture.gzipped()).unwrap();
        path
    }

    /// Player 0 places unit 42 twice and queues unit 30 once plain and once
    /// with shift, which is five. Player 1 places unit 42 once. A skirmish AI
    /// on team 5, hosted by player 0, places unit 7. One queue removal.
    fn short_match() -> Packets {
        Packets::default()
            .keyframe(0)
            .newframes(10)
            .command(0, &order(-42, 0, &[100.0, 0.0, 1000.0, 0.0]))
            .command(0, &order(-42, 0, &[200.0, 0.0, 1000.0, 0.0]))
            .command(0, &order(-30, 0, &[]))
            .command(0, &order(-30, SHIFT_KEY, &[]))
            .command(0, &order(-30, 1 << 4, &[]))
            .command(1, &order(-42, 0, &[300.0, 0.0, 1000.0, 0.0]))
            .unit_command(0, 2, 5, 41, &order(-7, 0, &[400.0, 0.0, 1000.0, 0.0]), None)
    }

    fn def(def: u32, placed: u32, queued: u32, units: u32) -> DefOrders {
        DefOrders {
            def,
            placed,
            queued,
            units,
        }
    }

    #[test]
    fn a_replay_reduces_to_each_seats_totals_by_unit() {
        let tmp = tempfile::tempdir().unwrap();
        let demo = replay(tmp.path(), "a.sdfz", short_match(), 7);
        let got = reduce_replay(&demo).unwrap();

        assert_eq!(got.game_id.as_deref(), Some("07".repeat(16).as_str()));
        assert_eq!(got.game_type, "Beyond All Reason test-30018");
        assert!(!got.remixed && !got.incomplete);
        assert_eq!(got.removals, 1);
        assert_eq!(
            got.seats,
            vec![
                Seat {
                    player: 0,
                    name: Some("Alice".into()),
                    ai_team: None,
                    defs: vec![def(30, 0, 2, 6), def(42, 2, 0, 2)],
                },
                Seat {
                    player: 1,
                    name: Some("Bob".into()),
                    ai_team: None,
                    defs: vec![def(42, 1, 0, 1)],
                },
                // The AI's orders are its own seat, not its host's.
                Seat {
                    player: 0,
                    name: None,
                    ai_team: Some(5),
                    defs: vec![def(7, 1, 0, 1)],
                },
            ]
        );
        assert_eq!(got.events, None);
    }

    #[test]
    fn a_widgets_orders_are_the_players_own() {
        let tmp = tempfile::tempdir().unwrap();
        let packets = Packets::default()
            .command(0, &order(-42, 0, &[100.0, 0.0, 1000.0, 0.0]))
            .unit_command(
                0,
                NO_AI,
                0,
                40,
                &order(-42, 0, &[500.0, 0.0, 1000.0, 0.0]),
                None,
            );
        let got = reduce_replay(&replay(tmp.path(), "a.sdfz", packets, 7)).unwrap();
        assert_eq!(got.seats.len(), 1);
        assert_eq!(got.seats[0].defs, vec![def(42, 2, 0, 2)]);
    }

    // ---- events --------------------------------------------------------

    fn provenance(game_id: &str, outcome: &str, analysed_at_ms: u64) -> store::Provenance {
        serde_json::from_value(serde_json::json!({
            "kind": "analysis",
            "storeFormat": store::STORE_FORMAT,
            "outcome": outcome,
            "gameId": game_id,
            "loggerFormat": super::super::analysis::log::FORMAT_VERSION,
            "loggerVersion": super::super::analysis::log::LOGGER_VERSION,
            "engine": "2025.06.19",
            "game": "Some Game 1.0",
            "map": "Some Map",
            "analysedAtMs": analysed_at_ms,
            "matchSeconds": 600,
            "wallSeconds": 12.0,
        }))
        .unwrap()
    }

    /// Lines as the logger writes them, which is what the store is handed.
    fn text(lines: &[LogLine]) -> Vec<String> {
        lines
            .iter()
            .map(|line| serde_json::to_string(line).unwrap())
            .collect()
    }

    fn event(unit: i32, def: i32, team: i32) -> UnitEvent {
        UnitEvent {
            unit,
            def,
            team,
            ..Default::default()
        }
    }

    #[test]
    fn finished_and_died_come_from_the_stored_analysis_by_team_and_unit() {
        let tmp = tempfile::tempdir().unwrap();
        let analyses = tmp.path().join("analyses");
        let id = "07".repeat(16);
        let events = [
            LogLine::UnitCreated(event(1, 42, 0)),
            LogLine::UnitFinished(event(1, 42, 0)),
            LogLine::UnitFinished(event(2, 42, 0)),
            LogLine::UnitFinished(event(3, 30, 1)),
            // Unit 1 dies. Unit 9 was never finished, so its end is a build
            // that was cancelled or shot down.
            LogLine::UnitDestroyed(event(1, 42, 0)),
            LogLine::UnitDestroyed(event(9, 42, 0)),
            // The engine hands unit 1's id to a new unit, which is finished
            // and dies too.
            LogLine::UnitFinished(event(1, 30, 0)),
            LogLine::UnitDestroyed(event(1, 30, 0)),
        ];
        store::write(
            &analyses,
            &provenance(&id, "reproduced", 5),
            Some(&text(&events)),
        )
        .unwrap();

        let demo = replay(tmp.path(), "a.sdfz", short_match(), 7);
        let got = replay_unit_orders(&demo, None, Some(&analyses)).unwrap();
        let ev = |def, finished, died| DefEvents {
            def,
            finished,
            died,
            dealt: 0.0,
        };
        assert_eq!(
            got.events,
            Some(vec![
                TeamEvents {
                    team: 0,
                    defs: vec![ev(30, 1, 1), ev(42, 2, 1)],
                },
                TeamEvents {
                    team: 1,
                    defs: vec![ev(30, 1, 0)],
                },
            ])
        );
    }

    fn dealt(unit: i32, def: i32, team: i32, dealt: f64) -> LogLine {
        LogLine::UnitDamage(UnitDamageLine {
            unit,
            def,
            team,
            dealt: Some(dealt),
            ..Default::default()
        })
    }

    #[test]
    fn damage_dealt_is_added_up_for_the_units_a_team_finished() {
        let tmp = tempfile::tempdir().unwrap();
        let analyses = tmp.path().join("analyses");
        let id = "07".repeat(16);
        let events = [
            // Alive at game over.
            LogLine::UnitFinished(event(1, 42, 0)),
            dealt(1, 42, 0, 100.0),
            // Dead, with a line after its death for its death explosion, and
            // another for a blast that landed later.
            LogLine::UnitFinished(event(2, 42, 0)),
            LogLine::UnitDestroyed(event(2, 42, 0)),
            dealt(2, 42, 0, 50.0),
            dealt(2, 42, 0, 5.5),
            // Took damage and dealt none.
            LogLine::UnitFinished(event(4, 42, 0)),
            LogLine::UnitDamage(UnitDamageLine {
                unit: 4,
                def: 42,
                team: 0,
                taken: Some(30.0),
                ..Default::default()
            }),
            // Never finished, so its metal is not counted and nor is this.
            dealt(9, 42, 0, 999.0),
            // Finished by team 1, then dealt damage for both teams. Team 0 has
            // no metal for it, and team 1's share is its own.
            LogLine::UnitFinished(event(3, 30, 1)),
            dealt(3, 30, 1, 7.0),
            LogLine::UnitGiven(event(3, 30, 0)),
            dealt(3, 30, 0, 800.0),
        ];
        store::write(
            &analyses,
            &provenance(&id, "reproduced", 5),
            Some(&text(&events)),
        )
        .unwrap();

        let demo = replay(tmp.path(), "a.sdfz", short_match(), 7);
        let got = replay_unit_orders(&demo, None, Some(&analyses)).unwrap();
        assert!(got.events_damage);
        let teams = got.events.unwrap();
        assert_eq!(
            teams,
            vec![
                TeamEvents {
                    team: 0,
                    defs: vec![DefEvents {
                        def: 42,
                        finished: 3,
                        died: 1,
                        dealt: 155.5,
                    }],
                },
                TeamEvents {
                    team: 1,
                    defs: vec![DefEvents {
                        def: 30,
                        finished: 1,
                        died: 0,
                        dealt: 7.0,
                    }],
                },
            ]
        );
    }

    /// An analysis from before the logger wrote `unit_damage` has events and no
    /// record of damage, so its noughts must not be read as nothing dealt.
    #[test]
    fn an_analysis_from_before_the_logger_recorded_each_units_damage_says_so() {
        let tmp = tempfile::tempdir().unwrap();
        let analyses = tmp.path().join("analyses");
        let id = "07".repeat(16);
        let older = store::Provenance {
            logger_version: UNIT_DAMAGE_SINCE - 1,
            ..provenance(&id, "reproduced", 5)
        };
        let one = [LogLine::UnitFinished(event(1, 42, 0))];
        store::write(&analyses, &older, Some(&text(&one))).unwrap();

        let demo = replay(tmp.path(), "a.sdfz", short_match(), 7);
        let got = replay_unit_orders(&demo, None, Some(&analyses)).unwrap();
        assert!(got.events.is_some());
        assert!(!got.events_damage);
        assert_eq!(
            store::read(&analyses, &id).unwrap().unwrap().state,
            AnalysisState::Outdated
        );
    }

    #[test]
    fn a_match_with_no_analysis_or_a_diverged_one_has_no_events() {
        let tmp = tempfile::tempdir().unwrap();
        let analyses = tmp.path().join("analyses");
        let demo = replay(tmp.path(), "a.sdfz", short_match(), 7);
        assert_eq!(
            replay_unit_orders(&demo, None, Some(&analyses))
                .unwrap()
                .events,
            None
        );
        store::write(
            &analyses,
            &provenance(&"07".repeat(16), "diverged", 5),
            None,
        )
        .unwrap();
        assert_eq!(
            replay_unit_orders(&demo, None, Some(&analyses))
                .unwrap()
                .events,
            None
        );
    }

    // ---- the kept file -------------------------------------------------

    #[test]
    fn a_second_read_comes_from_the_kept_file_and_is_the_same() {
        let tmp = tempfile::tempdir().unwrap();
        let cache = tmp.path().join("cache");
        let demo = replay(tmp.path(), "a.sdfz", short_match(), 7);
        let first = replay_unit_orders(&demo, Some(&cache), None).unwrap();
        assert!(!first.from_cache);
        let second = replay_unit_orders(&demo, Some(&cache), None).unwrap();
        assert!(second.from_cache);
        assert_eq!(
            ReplayUnitOrders {
                from_cache: false,
                ..second
            },
            first
        );
        assert_eq!(std::fs::read_dir(&cache).unwrap().count(), 1);
    }

    /// Rewrite a kept file with one field changed.
    fn edit_kept(cache: &Path, demo: &Path, edit: impl FnOnce(&mut Kept)) {
        let path = cache.join(kept_name(demo));
        let mut kept = load_kept(&path).unwrap();
        edit(&mut kept);
        save_kept(&path, &kept).unwrap();
    }

    /// A kept file from another version is not believed. The marker is a count
    /// no walk of this replay produces, so reading it back would show.
    #[test]
    fn a_kept_file_from_another_version_is_walked_again() {
        let tmp = tempfile::tempdir().unwrap();
        let cache = tmp.path().join("cache");
        let demo = replay(tmp.path(), "a.sdfz", short_match(), 7);
        replay_unit_orders(&demo, Some(&cache), None).unwrap();

        edit_kept(&cache, &demo, |k| k.orders.removals = 999);
        assert_eq!(
            replay_unit_orders(&demo, Some(&cache), None)
                .unwrap()
                .removals,
            999,
            "the edited file is read while its version is current"
        );

        edit_kept(&cache, &demo, |k| k.version = UNIT_ORDERS_VERSION + 1);
        let got = replay_unit_orders(&demo, Some(&cache), None).unwrap();
        assert!(!got.from_cache);
        assert_eq!(got.removals, 1);
        // And the walk replaced the file, so the next read is kept again.
        assert!(
            replay_unit_orders(&demo, Some(&cache), None)
                .unwrap()
                .from_cache
        );
    }

    #[test]
    fn a_changed_replay_file_is_walked_again() {
        let tmp = tempfile::tempdir().unwrap();
        let cache = tmp.path().join("cache");
        let demo = replay(tmp.path(), "a.sdfz", short_match(), 7);
        assert_eq!(
            replay_unit_orders(&demo, Some(&cache), None).unwrap().seats[1].defs,
            vec![def(42, 1, 0, 1)]
        );
        // One more order, so the file is a different size.
        let longer = short_match().command(1, &order(-42, 0, &[50.0, 0.0, 50.0, 0.0]));
        replay(tmp.path(), "a.sdfz", longer, 7);
        let got = replay_unit_orders(&demo, Some(&cache), None).unwrap();
        assert!(!got.from_cache);
        assert_eq!(got.seats[1].defs, vec![def(42, 2, 0, 2)]);
    }

    /// An analysis that lands after the orders were kept is read without
    /// walking the replay again, and so is one that is replaced or deleted.
    #[test]
    fn an_analysis_that_arrives_changes_or_goes_refreshes_only_the_events() {
        let tmp = tempfile::tempdir().unwrap();
        let cache = tmp.path().join("cache");
        let analyses = tmp.path().join("analyses");
        let id = "07".repeat(16);
        let demo = replay(tmp.path(), "a.sdfz", short_match(), 7);
        let read = || replay_unit_orders(&demo, Some(&cache), Some(&analyses)).unwrap();
        let finished =
            |got: &ReplayUnitOrders| got.events.as_ref().map(|teams| teams[0].defs[0].finished);
        assert_eq!(read().events, None);

        let one = [LogLine::UnitFinished(event(1, 42, 0))];
        store::write(
            &analyses,
            &provenance(&id, "reproduced", 5),
            Some(&text(&one)),
        )
        .unwrap();
        let got = read();
        assert!(got.from_cache, "the stream was not walked again");
        assert_eq!(finished(&got), Some(1));

        let two = [
            LogLine::UnitFinished(event(1, 42, 0)),
            LogLine::UnitFinished(event(2, 42, 0)),
        ];
        store::write(
            &analyses,
            &provenance(&id, "reproduced", 6),
            Some(&text(&two)),
        )
        .unwrap();
        assert_eq!(finished(&read()), Some(2));
        // Unchanged since, so the kept events answer.
        assert_eq!(finished(&read()), Some(2));

        store::delete(&analyses, &id).unwrap();
        assert_eq!(read().events, None);
    }

    /// The check the delete commands make: only a replay in a folder the list
    /// reads. A file elsewhere is refused before it is opened.
    #[test]
    fn a_path_outside_the_replay_folders_is_refused() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("root");
        let demos = root.join("demos");
        std::fs::create_dir_all(&demos).unwrap();
        let cache = tmp.path().join("cache");
        let inside = replay(&demos, "in.sdfz", short_match(), 7);
        let outside = replay(tmp.path(), "out.sdfz", short_match(), 8);

        let (replays, failed) = listed_unit_orders(
            &[inside.clone(), outside, demos.join("gone.sdfz")],
            Some(&cache),
            None,
            std::slice::from_ref(&root),
        );
        assert_eq!(replays.len(), 1);
        assert_eq!(replays[0].path, inside.to_string_lossy());
        assert_eq!(failed.len(), 2);
        assert_eq!(failed[0].error, "not in a folder the Replays list reads");
        // In the folder and missing: let through, and it fails to read.
        assert!(failed[1].error.starts_with("read demo"), "{:?}", failed[1]);
        // Nothing was kept for a refused path.
        assert_eq!(std::fs::read_dir(&cache).unwrap().count(), 1);
    }

    #[test]
    fn the_sweep_leaves_one_file_for_each_live_replay() {
        let tmp = tempfile::tempdir().unwrap();
        let cache = tmp.path().join("cache");
        let a = replay(tmp.path(), "a.sdfz", short_match(), 7);
        let b = replay(tmp.path(), "b.sdfz", short_match(), 8);
        replay_unit_orders(&a, Some(&cache), None).unwrap();
        replay_unit_orders(&b, Some(&cache), None).unwrap();
        assert_eq!(std::fs::read_dir(&cache).unwrap().count(), 2);

        assert_eq!(sweep(&cache, [a.clone()]), 1);
        assert!(cache.join(kept_name(&a)).is_file());
        assert!(!cache.join(kept_name(&b)).exists());
        // A folder that is not there is nothing to sweep.
        assert_eq!(sweep(&tmp.path().join("absent"), [a]), 0);
    }

    // ---- the unit lists ------------------------------------------------

    fn list(names: &[&str]) -> Vec<UnitDef> {
        names
            .iter()
            .map(|name| UnitDef {
                name: (*name).into(),
                ..Default::default()
            })
            .collect()
    }

    fn source(origin: Origin, game_differs: Option<bool>) -> Source<'static> {
        Source {
            origin,
            game: "Some Game 1.0",
            game_differs,
            taken_at_ms: 1,
            list_version: 0,
        }
    }

    /// Two replays that share a list get it once. One with nothing kept gets
    /// no list, and is still answered.
    #[test]
    fn each_replay_gets_the_list_the_store_keeps_for_it_and_a_shared_list_comes_once() {
        let tmp = tempfile::tempdir().unwrap();
        let lists = tmp.path().join("lists");
        let shared = list(&["alpha", "beta"]);
        for id in [7u8, 8] {
            let id = format!("{id:02x}").repeat(16);
            def_sets::record(&lists, &id, &shared, &source(Origin::Archive, None)).unwrap();
        }
        let replays = [7u8, 8, 9]
            .map(|id| {
                reduce_replay(&replay(
                    tmp.path(),
                    &format!("{id}.sdfz"),
                    short_match(),
                    id,
                ))
                .unwrap()
            })
            .to_vec();

        let (listed, sets) = with_lists(Some(&lists), replays);
        let digest = def_sets::digest(&shared);
        assert_eq!(sets.keys().collect::<Vec<_>>(), vec![&digest]);
        assert_eq!(sets[&digest], shared);
        let streams: Vec<_> = listed
            .iter()
            .map(|l| l.stream_list.as_ref().map(|link| link.digest.clone()))
            .collect();
        assert_eq!(streams, vec![Some(digest.clone()), Some(digest), None]);
        // No replay here has events, so none has a list for them.
        assert!(listed.iter().all(|l| l.events_list.is_none()));
    }

    /// An analysis run on another version of the game numbers its own events
    /// and not the replay's orders, so its list never names the stream.
    #[test]
    fn an_engine_list_from_another_game_version_names_the_events_and_not_the_orders() {
        let tmp = tempfile::tempdir().unwrap();
        let lists = tmp.path().join("lists");
        let analyses = tmp.path().join("analyses");
        let id = "07".repeat(16);
        let engines = list(&["alpha", "beta", "gamma"]);
        def_sets::record(&lists, &id, &engines, &source(Origin::Engine, Some(true))).unwrap();
        let one = [LogLine::UnitFinished(event(1, 2, 0))];
        store::write(
            &analyses,
            &provenance(&id, "reproduced", 5),
            Some(&text(&one)),
        )
        .unwrap();
        let demo = replay(tmp.path(), "a.sdfz", short_match(), 7);
        let orders = replay_unit_orders(&demo, None, Some(&analyses)).unwrap();

        let (listed, sets) = with_lists(Some(&lists), vec![orders]);
        assert_eq!(listed[0].stream_list, None);
        assert_eq!(
            listed[0].events_list.as_ref().map(|l| l.digest.clone()),
            Some(def_sets::digest(&engines))
        );
        assert_eq!(sets.len(), 1);
    }

    #[test]
    fn the_answer_serialises_camel_case_and_flat() {
        let tmp = tempfile::tempdir().unwrap();
        let demo = replay(tmp.path(), "a.sdfz", short_match(), 7);
        let (listed, _) = with_lists(None, vec![reduce_replay(&demo).unwrap()]);
        let json = serde_json::to_value(&listed[0]).unwrap();
        for key in [
            "path",
            "gameId",
            "remixed",
            "gameType",
            "lastFrame",
            "incomplete",
            "removals",
            "seats",
            "fromCache",
        ] {
            assert!(json.get(key).is_some(), "{key} is missing");
        }
        for absent in [
            "events",
            "eventsDamage",
            "streamList",
            "eventsList",
            "orders",
        ] {
            assert!(json.get(absent).is_none(), "{absent} should be left out");
        }
        assert_eq!(
            json["seats"][0],
            serde_json::json!({
                "player": 0,
                "name": "Alice",
                "defs": [
                    { "def": 30, "placed": 0, "queued": 2, "units": 6 },
                    { "def": 42, "placed": 2, "queued": 0, "units": 2 },
                ],
            })
        );
        assert_eq!(json["seats"][2]["aiTeam"], 5);
    }

    /// Every replay in `~/.spring/demos`, read only: what one costs to reduce
    /// and to keep. Run with
    /// `cargo nextest run -p tauri-plugin-coilbox-content real_replay_unit_orders --run-ignored only --no-capture`.
    /// Prints no names.
    #[test]
    #[ignore = "reads the replays on this machine"]
    fn real_replay_unit_orders() {
        let Some(home) = std::env::var_os("HOME") else {
            return;
        };
        let dir = Path::new(&home).join(".spring/demos");
        let mut files: Vec<PathBuf> = std::fs::read_dir(&dir)
            .map(|d| d.flatten().map(|e| e.path()).collect())
            .unwrap_or_default();
        files.retain(|f| super::super::is_replay_path(f));
        files.sort();
        let cache = tempfile::tempdir().unwrap();
        println!("bytes\twalk ms\tkept ms\tkept bytes\tseats\tunit rows\torders");
        for file in &files {
            let bytes = std::fs::metadata(file).map(|m| m.len()).unwrap_or(0);
            let started = std::time::Instant::now();
            let Ok(got) = replay_unit_orders(file, Some(cache.path()), None) else {
                println!("{bytes}\tdid not read");
                continue;
            };
            let walk = started.elapsed();
            let started = std::time::Instant::now();
            let again = replay_unit_orders(file, Some(cache.path()), None).unwrap();
            let kept = started.elapsed();
            assert!(again.from_cache);
            let kept_bytes = std::fs::metadata(cache.path().join(kept_name(file)))
                .map(|m| m.len())
                .unwrap_or(0);
            let rows: usize = got.seats.iter().map(|s| s.defs.len()).sum();
            let orders: u32 = got
                .seats
                .iter()
                .flat_map(|s| &s.defs)
                .map(|d| d.placed + d.queued)
                .sum();
            println!(
                "{bytes}\t{}\t{}\t{kept_bytes}\t{}\t{rows}\t{orders}",
                walk.as_millis(),
                kept.as_millis(),
                got.seats.len(),
            );
        }
    }
}
