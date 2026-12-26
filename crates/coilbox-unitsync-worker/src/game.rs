//! Lazy per-game detail: a game's sides (with their start units) and unit count.
//!
//! Unlike the bulk scan, this loads the game's whole archive set into the VFS
//! (`AddAllArchives`) so its sidedata and units are queryable, then resets it
//! (`RemoveAllArchives`). It's fetched on demand when a game detail page opens.

use crate::ffi::Unitsync;
use crate::infocache;
use crate::model::{GameInfoOutput, Side, UnitEntry};
use std::collections::HashMap;
use std::path::Path;

/// Safety cap on the `ProcessUnits` drain loop.
const PROCESS_UNITS_MAX_ITERS: i32 = 100_000;

/// Load `game_archive` (a game's primary archive) and read its sides + unit count.
/// Disk-cached under `cache_dir` (keyed on the archive's file identity) — a hit
/// skips the costly `AddAllArchives` + `GetArchiveChecksum` whole-archive hash.
pub fn render(lib: &str, game_archive: &str, cache_dir: Option<&Path>) -> GameInfoOutput {
    let us = match unsafe { Unitsync::load(Path::new(lib)) } {
        Ok(u) => u,
        Err(e) => {
            return GameInfoOutput {
                errors: vec![e],
                ..Default::default()
            }
        }
    };
    us.init_game(game_archive);
    let mut errors = us.drain_errors();

    // Cheap file-identity cache: a hit returns before mounting the archive set.
    let key = infocache::game_key(&us, game_archive);
    let cache = cache_dir.zip(key.as_deref());
    if let Some((dir, key)) = cache {
        if let Some(hit) = infocache::read::<GameInfoOutput>(dir, key) {
            us.uninit();
            return hit;
        }
    }

    if !us.add_all_archives(game_archive) {
        errors.push("this engine's libunitsync can't load game archives".into());
        us.uninit();
        return GameInfoOutput {
            errors,
            ..Default::default()
        };
    }
    errors.extend(us.drain_errors());

    // Units must be processed before they can be enumerated; ProcessUnits returns
    // the number still pending, so drain it to zero (bounded).
    let mut iters = 0;
    while us.process_units() > 0 && iters < PROCESS_UNITS_MAX_ITERS {
        iters += 1;
    }

    // Native enumeration first, and our own Lua route when it comes back empty.
    //
    // The Lua route is not a stopgap for old engines. For Beyond All Reason it is
    // the only route, on every unitsync ever built: `LuaVFS::PushCommon` sits
    // behind `#if (!defined(UNITSYNC) && !defined(DEDICATED))` in
    // `rts/Lua/LuaParser.cpp`, so `VFS.MOD` and its siblings are nil and BAR's
    // `gamedata/defs.lua` raises on `VFS.MAP .. VFS.MOD .. VFS.BASE` before it
    // loads a single def. That reads back here as zero units and a "root unitdef
    // table invalid" error. Only an engine change fixes it, so nothing about this
    // path ages out (issue #1664).
    //
    // The other cause is a libunitsync whose `Spring.TimeCheck` stub never runs
    // its callback, so `gamedata/defs.lua` loads nothing. Either way, drop the
    // native error and read the list through the Lua parser instead, shimming in
    // the game environment unitsync omits. An engine whose native path works keeps
    // it and never runs the second pass.
    let mut units = collect_units_native(&us);
    let mut redirects = Redirects::new();
    let mut logged = Vec::new();
    let unit_errors = us.drain_errors();
    if units.is_empty() {
        let (shimmed, definition_errors) = units_via_shim(&us);
        logged = definition_errors;
        let _ = us.drain_errors();
        match shimmed {
            Ok((shimmed, borrowed)) if !shimmed.is_empty() => {
                units = shimmed;
                redirects = borrowed;
            }
            Ok(_) => errors.extend(unit_errors),
            Err(e) => {
                errors.extend(unit_errors);
                errors.push(format!("could not read this game's units: {}", e.trim()));
            }
        }
    } else {
        errors.extend(unit_errors);
    }
    units.sort_by(|a, b| a.name.cmp(&b.name));

    // A game that names its units in a localisation file rather than in its
    // unitdefs (issue #1925), following the same `i18nfromunit` redirect
    // `dataset::render` follows (issue #2686). This read used to do neither, so
    // Beyond All Reason arrived here with no names at all: every `full_name`
    // null, and with them every side's `start_unit_name`, which is what put
    // `corcom` on the faction list where Cortex Commander belongs (issue #2690).
    // Only worth opening the archive when something is actually missing a name,
    // which for every game but BAR is nothing.
    if units.iter().any(|u| u.full_name.is_none()) {
        let named = crate::dataset::base_language_names(&us, game_archive);
        crate::dataset::fill_missing_names(
            units.iter_mut().map(|u| {
                let key = redirects
                    .get(&u.name.to_lowercase())
                    .map(String::as_str)
                    .unwrap_or(u.name.as_str());
                (key, &mut u.full_name)
            }),
            &named,
        );
        let _ = us.drain_errors();
    }

    let unit_count = units.len() as u32;

    let full_by_name = full_names(&units);

    let mut sides = Vec::new();
    for s in 0..us.side_count() {
        let start_unit = us.side_start_unit(s);
        let start_unit_name = start_unit
            .as_ref()
            .and_then(|u| full_by_name.get(&u.to_lowercase()).cloned());
        sides.push(Side {
            name: us.side_name(s).unwrap_or_default(),
            start_unit,
            start_unit_name,
        });
    }

    let options = crate::read_options(&us, us.mod_option_count());

    // Prefer the full primary-mod sync checksum (archive + all dependencies) — the
    // value joiners verify against — over the single-archive `GetArchiveChecksum`,
    // which many engine builds leave 0 for a game's primary archive. Look the mod
    // up by index (games are "primary mods" in unitsync), falling back to the
    // single-archive checksum on builds that lack `GetPrimaryModChecksum`.
    let mod_index =
        (0..us.mod_count()).find(|&i| us.mod_archive(i).as_deref() == Some(game_archive));
    let checksum = mod_index
        .and_then(|i| us.mod_checksum(i))
        .or_else(|| us.archive_checksum(game_archive))
        // A zero CRC means "unknown", so omit it rather than show a misleading 0.
        .filter(|&c| c != 0)
        .map(|c| format!("{c:08x}"));
    if checksum.is_none() {
        errors.push(format!(
            "no sync checksum for {game_archive} (primary-mod index {mod_index:?}): GetPrimaryModChecksum / GetArchiveChecksum returned 0 or are unavailable in this engine build"
        ));
    }

    errors.extend(us.drain_errors());
    // Last, so a reader that shows only the first error still shows the one
    // that stopped the read, and not a definition script's (#4928).
    errors.extend(logged);
    us.remove_all_archives();
    us.uninit();

    let out = GameInfoOutput {
        sides,
        unit_count,
        units,
        options,
        checksum,
        errors,
    };
    if let Some((dir, key)) = cache {
        if worth_caching(&out) {
            infocache::write(dir, key, &out);
        }
    }
    out
}

/// Whether a read is an answer, and so worth remembering. The same rule as
/// `dataset::worth_caching`, which says why a checksum alone is not enough.
fn worth_caching(out: &GameInfoOutput) -> bool {
    out.checksum.is_some() && !(out.units.is_empty() && !out.errors.is_empty())
}

/// Print a game-info error envelope to stdout (used on panic).
pub fn emit_error(msg: String) {
    let out = GameInfoOutput {
        errors: vec![msg],
        ..Default::default()
    };
    println!("{}", serde_json::to_string(&out).unwrap_or_default());
}

/// VFS modes for the Lua parser: raw + map + mod + base (the same set the
/// Lua console and buildpic resolver use), so `VFS.Include` reaches both the
/// game's own files and the base `springcontent` def scripts.
const VFS_ALL_MODES: &str = "rmMbe";

/// The Lua that [`units_via_shim`] runs, with [`crate::lua::CHUNKED_RESULT`] and
/// [`crate::lua::DEFS_ENV_SHIM`] prepended. The shim supplies the game
/// environment unitsync leaves out, without which `gamedata/defs.lua` either
/// loads nothing or raises, and no units come back.
const UNIT_DEFS_SHIM_SCRIPT: &str = r#"
local ok, defs = pcall(VFS.Include, 'gamedata/defs.lua')
if not ok then return __cb_with_logged({ __error = tostring(defs) }) end
local ud = (type(defs) == 'table') and defs.unitdefs or nil
if type(ud) ~= 'table' then return __cb_with_logged({ __error = 'defs.lua produced no unitdefs table' }) end

local names = {}
for k in pairs(ud) do names[#names + 1] = k end
table.sort(names)

-- A def's field by its lowercase name, whatever case the game wrote it in. The
-- lowercase spelling wins when a def has both, as it does in the engine.
local function field(t, key)
  if type(t) ~= 'table' then return nil end
  if t[key] ~= nil then return t[key] end
  for k, v in pairs(t) do
    if type(k) == 'string' and string.lower(k) == key then return v end
  end
  return nil
end

-- The unit a def hands its name lookup to, lowercased, or '' for the ordinary
-- unit that names itself. Beyond All Reason's `luaui/i18nhelpers.lua` reads
-- `units.names.<customparams.i18nfromunit>` in place of the unit's own key,
-- which is how its commander variants borrow the name of the commander they are
-- made from (issue #2686). `dataset.rs` reads the same field the same way.
local function name_from(d)
  local from = field(field(d, 'customparams'), 'i18nfromunit')
  if type(from) ~= 'string' then return '' end
  local key = string.match(string.lower(from), '^%s*(.-)%s*$') or ''
  return (key:gsub('[\t\r\n]', ''))
end

local lines = {}
for _, k in ipairs(names) do
  local d = ud[k]
  local name = field(d, 'name')
  local full = (type(name) == 'string' and name ~= '') and name or k
  full = tostring(full):gsub('[\t\r\n]', ' ')
  lines[#lines + 1] = tostring(k) .. '\t' .. full .. '\t' .. name_from(d)
end
-- Sent back in pieces: a big game's list is longer than unitsync can return in
-- one string. The errors the definition scripts logged go back beside them
-- (#4928).
return __cb_with_logged(__cb_chunk(table.concat(lines, '\n')))
"#;

/// Native unit enumeration: `ProcessUnits` must have populated the unitdef table
/// first (the caller drives that). Returns empty when this engine's unitsync
/// couldn't build the table.
fn collect_units_native(us: &Unitsync) -> Vec<UnitEntry> {
    let count = us.unit_count().max(0);
    let mut units = Vec::with_capacity(count as usize);
    for i in 0..count {
        if let Some(name) = us.unit_name(i) {
            let full_name = us.full_unit_name(i);
            units.push(UnitEntry { name, full_name });
        }
    }
    units
}

/// The second unit loader, and for Beyond All Reason the only one that works: run
/// the game's `gamedata/defs.lua` through the Lua parser (archives already mounted
/// by the caller) with the missing game environment shimmed in, and read back
/// `name\tfullname\tnamefrom` per unit. The failure is returned so the caller can
/// report why a game has no units.
///
/// The second half of the answer is the errors the game's definition scripts
/// logged while the read ran (#4928). A definition file that fails this way
/// leaves no other trace than the units missing from the list.
fn units_via_shim(us: &Unitsync) -> (Result<ShimUnits, String>, Vec<String>) {
    let script = format!(
        "{}{}{UNIT_DEFS_SHIM_SCRIPT}",
        crate::lua::CHUNKED_RESULT,
        crate::lua::DEFS_ENV_SHIM
    );
    let run = us.run_lua_source_logged(&script, VFS_ALL_MODES);
    (run.result.map(|raw| parse_shim_units(&raw)), run.logged)
}

/// Def key (lowercased) to the def key its name is looked up under, for the
/// units that borrow one. Kept beside the unit list rather than on `UnitEntry`,
/// because it is how this read finds a name and not a fact about the game worth
/// putting in the output.
type Redirects = HashMap<String, String>;

/// The units [`units_via_shim`] read, and the redirects that go with them.
type ShimUnits = (Vec<UnitEntry>, Redirects);

/// Parse the `name\tfullname\tnamefrom` lines [`UNIT_DEFS_SHIM_SCRIPT`] returns.
/// A full name equal to the internal name (the script's fallback) or missing
/// collapses to `None`, matching the native path's `full_unit_name`.
fn parse_shim_units(raw: &str) -> (Vec<UnitEntry>, Redirects) {
    let mut units = Vec::new();
    let mut redirects = Redirects::new();
    for line in raw.lines() {
        let mut fields = line.splitn(3, '\t');
        let Some(name) = fields.next().filter(|n| !n.is_empty()) else {
            continue;
        };
        let Some(full) = fields.next() else {
            continue;
        };
        if let Some(from) = fields.next().filter(|f| !f.is_empty()) {
            redirects.insert(name.to_lowercase(), from.to_string());
        }
        units.push(UnitEntry {
            name: name.to_string(),
            full_name: Some(full.to_string()).filter(|s| !s.is_empty() && s != name),
        });
    }
    (units, redirects)
}

/// Map internal unit name to friendly full name, to resolve side start units.
/// Lowercased, because a side's `startUnit` and the def table need not agree on
/// case. A unit with no name is left out, so the caller falls back to the def
/// key rather than showing a blank.
fn full_names(units: &[UnitEntry]) -> HashMap<String, String> {
    units
        .iter()
        .filter_map(|u| {
            u.full_name
                .as_ref()
                .map(|full| (u.name.to_lowercase(), full.clone()))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;

    fn read(units: &[&str], checksum: Option<&str>, errors: &[&str]) -> GameInfoOutput {
        GameInfoOutput {
            unit_count: units.len() as u32,
            units: units
                .iter()
                .map(|name| UnitEntry {
                    name: name.to_string(),
                    full_name: None,
                })
                .collect(),
            checksum: checksum.map(str::to_string),
            errors: errors.iter().map(|e| e.to_string()).collect(),
            ..Default::default()
        }
    }

    /// Issue #6768: unitsync gives a checksum for a game it could not load, so
    /// the failure was kept and shown again after its cause was fixed.
    #[test]
    fn a_read_that_found_no_units_and_says_why_is_not_kept() {
        let failed = read(&[], Some("deadbeef"), &["could not read this game's units"]);
        assert!(!worth_caching(&failed));
    }

    #[test]
    fn a_read_that_answered_is_kept() {
        assert!(worth_caching(&read(&["armcom"], Some("deadbeef"), &[])));
        assert!(
            worth_caching(&read(&["armcom"], Some("deadbeef"), &["a warning"])),
            "games report harmless diagnostics beside their units"
        );
        assert!(
            worth_caching(&read(&[], Some("deadbeef"), &[])),
            "a game that ships no units is an answer"
        );
        assert!(!worth_caching(&read(&["armcom"], None, &[])));
    }

    /// Beyond All Reason names nothing in its unitdefs, so every row the shim
    /// returns collapses to `None` and a side's start unit had nothing to
    /// resolve against: the faction list showed `corcom` (issue #2690). The
    /// names come out of the game's `language/<code>/units.json` instead, the
    /// same file `dataset::render` reads.
    #[test]
    fn a_game_that_names_nothing_in_its_defs_still_names_its_start_unit() {
        let (mut units, redirects) = parse_shim_units("armcom\tarmcom\t\ncorcom\tcorcom\t");
        assert!(units.iter().all(|u| u.full_name.is_none()));
        assert!(full_names(&units).is_empty());

        let named = BTreeMap::from([
            ("armcom".to_string(), "Armada Commander".to_string()),
            ("corcom".to_string(), "Cortex Commander".to_string()),
        ]);
        fill(&mut units, &redirects, &named);

        assert_eq!(
            full_names(&units).get("corcom").map(String::as_str),
            Some("Cortex Commander")
        );
    }

    /// A game that answered the question keeps its own answer, and a start unit
    /// the localisation file never mentions stays a def key rather than an
    /// invention.
    #[test]
    fn the_defs_win_and_an_unnamed_unit_stays_a_def_key() {
        let (mut units, redirects) = parse_shim_units("armcom\tCommander\t\ndummycom\tdummycom\t");
        let named = BTreeMap::from([("armcom".to_string(), "Armada Commander".to_string())]);
        fill(&mut units, &redirects, &named);

        let full = full_names(&units);
        assert_eq!(full.get("armcom").map(String::as_str), Some("Commander"));
        assert_eq!(full.get("dummycom"), None);
    }

    /// The same redirect `dataset::render` follows (issue #2686). This read has
    /// to follow it too, or the two answers for one game differ by the 27 units
    /// Beyond All Reason names this way.
    #[test]
    fn a_unit_that_borrows_a_name_is_looked_up_under_the_unit_it_borrows_from() {
        let (mut units, redirects) = parse_shim_units("armcomlvl2\tarmcomlvl2\tarmcom");
        let named = BTreeMap::from([("armcom".to_string(), "Armada Commander".to_string())]);
        fill(&mut units, &redirects, &named);

        assert_eq!(units[0].full_name.as_deref(), Some("Armada Commander"));
    }

    /// Runs the shim itself over defs in an unusual case, in stock Lua 5.1. The
    /// dataset reads the same two fields the same way (#6837).
    #[test]
    fn a_def_s_name_is_read_whatever_case_its_author_typed() {
        let lua = mlua::Lua::new();
        let raw: String = lua
            .load(format!(
                "VFS = {{ Include = function() return {{ unitdefs = {{\n\
                   armcom = {{ Name = 'Commander' }},\n\
                   armcom2 = {{ CustomParams = {{ I18nFromUnit = 'armcom' }} }},\n\
                   armpw = {{ NAME = 'Old', name = 'Peewee' }},\n\
                 }} }} end }}\n\
                 __cb_chunk = function(s) return s end\n\
                 __cb_with_logged = function(out) return out end\n\
                 return (function()\n{UNIT_DEFS_SHIM_SCRIPT}\nend)()"
            ))
            .eval()
            .expect("the shim script did not run");
        let (units, redirects) = parse_shim_units(&raw);
        let full: Vec<_> = units.iter().map(|u| u.full_name.as_deref()).collect();
        assert_eq!(full, [Some("Commander"), None, Some("Peewee")]);
        assert_eq!(redirects.get("armcom2").map(String::as_str), Some("armcom"));
    }

    #[test]
    fn parses_tab_separated_shim_units() {
        let (units, redirects) =
            parse_shim_units("armcom\tArmada Commander\t\ncube\tcube\t\n\tskip\t\nlone\t");
        // Two usable rows: the empty-name row and the trailing-empty-name are dropped.
        assert_eq!(units.len(), 3);
        assert_eq!(units[0].name, "armcom");
        assert_eq!(units[0].full_name.as_deref(), Some("Armada Commander"));
        // Full name equal to the internal name collapses to None.
        assert_eq!(units[1].name, "cube");
        assert_eq!(units[1].full_name, None);
        // Missing full name is None, and so is a missing redirect column.
        assert_eq!(units[2].name, "lone");
        assert_eq!(units[2].full_name, None);
        assert!(redirects.is_empty());
    }

    /// Drives the shared fill the way `render` does, redirect and all.
    fn fill(units: &mut [UnitEntry], redirects: &Redirects, named: &BTreeMap<String, String>) {
        crate::dataset::fill_missing_names(
            units.iter_mut().map(|u| {
                let key = redirects
                    .get(&u.name.to_lowercase())
                    .map(String::as_str)
                    .unwrap_or(u.name.as_str());
                (key, &mut u.full_name)
            }),
            named,
        );
    }
}
