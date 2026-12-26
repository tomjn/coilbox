//! Lazy `--unit-dataset` mode: a game's reusable unit graph — every unit plus the
//! internal names of the units it can build (`buildoptions`).
//!
//! Like `game::render` this loads the game's whole archive set into the VFS
//! (`AddAllArchives`) so its unitdefs are queryable, then resets it. It's a
//! general, cacheable dataset (not a build-tree-specific payload): the build-tree
//! viewer, unit include/exclude settings, and the campaign unit restrictions can
//! all read from it. Fetched on demand when a game detail page opens — never
//! during the enumeration scan.
//!
//! `buildoptions` is only reachable through the Lua parser (native FFI unit
//! enumeration doesn't expose it), so, mirroring `game::units_via_shim`, we run
//! `gamedata/defs.lua` through the parser with [`crate::lua::DEFS_ENV_SHIM`]
//! supplying the game environment unitsync omits, and read back
//! `name\tfullname\topt1,opt2,...` per unit.

use crate::ffi::Unitsync;
use crate::infocache;
use crate::model::{LanguageUnitText, UnitDatasetEntry, UnitDatasetOutput};
use coilbox_unitsync_worker::defsenv::ONE_MATCH_READ;
use coilbox_unitsync_worker::matchsetup::{MatchFacts, MatchListEntry, MatchSetup, OptionDefault};
use coilbox_unitsync_worker::{cached, cachekey};
use serde_json::{Map, Value};
use std::collections::BTreeMap;
use std::path::Path;

/// VFS modes for the parser: raw + map + mod + base — the same set `game.rs`, the
/// Lua console and the buildpic resolver use, so `VFS.Include` reaches both the
/// game's own files and the base `springcontent` def scripts.
const VFS_ALL_MODES: &str = "rmMbe";

/// What a read for one match puts between the two halves of the script: the
/// definitions the engine gives an id to, in id order, in place of every key of
/// the table. `__cb_engine_keeps` is a local the match's prelude defines
/// (`lua/match-unit-list/match_unit_list.lua`).
const ENGINE_KEEPS: &str = "\nud, names = __cb_engine_keeps(defs, ud)\n";

/// The Lua that [`units_via_shim`] runs, with [`crate::lua::CHUNKED_RESULT`] and
/// [`crate::lua::DEFS_ENV_SHIM`] prepended, in two halves. This one loads the
/// definitions and sorts their keys. It mirrors `game.rs`'s unit-list shim
/// but also collects each unit's `buildoptions`. Keys and buildoptions are
/// lowercased so the graph's edges match its node names.
///
/// The last column is different from the rest: it is a JSON object of the stats
/// the unitdef declares (issue #1876), rather than one more scalar. A unit's
/// weapons are a list of objects, and a tab-separated line can only carry one by
/// inventing a third delimiter that some game's weapon name will eventually
/// contain. `shared/unitdef-stats.json` writes down what goes in it.
const UNIT_DATASET_SHIM_HEAD: &str = r#"
local ok, defs = pcall(VFS.Include, 'gamedata/defs.lua')
if not ok then return __cb_with_logged({ __error = tostring(defs) }) end
local ud = (type(defs) == 'table') and defs.unitdefs or nil
if type(ud) ~= 'table' then return __cb_with_logged({ __error = 'defs.lua produced no unitdefs table' }) end

local names = {}
for k in pairs(ud) do names[#names + 1] = k end
table.sort(names)
"#;

/// The rest of the script. A read for one match puts [`ENGINE_KEEPS`] between
/// the two halves.
const UNIT_DATASET_SHIM_TAIL: &str = r#"
-- Every `ld` below is a def as `lowered` returns it, so a field is named once,
-- in lower case, whatever case the game wrote it in.

-- A unit is mobile if its unitdef declares a non-zero speed, as the modern
-- `speed` or the legacy `maxvelocity`. A building leaves both nil/0.
local function speed_of(ld)
  return tonumber(ld.speed) or tonumber(ld.maxvelocity) or 0
end

-- How much ground a unit stands on, in build squares. The engine takes
-- max(1, floor(n)), so a missing or nonsense value is a single square rather
-- than a building of no size.
local function footprint(ld, key)
  local n = tonumber(ld[key]) or 1
  n = math.floor(n)
  if n < 1 then n = 1 end
  return n
end

-- How steep the ground under a building may be, in degrees. The engine reads
-- `maxSlope` and turns it into the height difference it will tolerate across
-- the footprint, clamping the angle to 0..89 first. A def that says nothing
-- gets 0, which is the engine's own default and means perfectly flat ground.
local function maxslope(ld)
  local n = tonumber(ld.maxslope) or 0
  if n < 0 then n = 0 end
  if n > 89 then n = 89 end
  return n
end

-- Whether the building sits on the water rather than on the seabed. The engine
-- takes `floater`, or the mere presence of a `waterline` key, and a floater is
-- exempt from the slope test wherever the ground is below sea level.
local function floats(ld)
  local v = ld.floater
  if v == nil then return ld.waterline ~= nil and '1' or '0' end
  if type(v) == 'number' then return v ~= 0 and '1' or '0' end
  return v and '1' or '0'
end

-- How deep the water under a building may be, in elmos. The engine demands the
-- ground under every square of the footprint lie in
-- [-maxWaterDepth, -minWaterDepth], which is how a naval yard is kept in the sea
-- and a land building out of it. A def that says nothing gets the engine's own
-- defaults of -10e6 and +10e6, a band nothing falls outside.
local function depth(ld, key, fallback)
  return tonumber(ld[key]) or fallback
end

-- How far below the water a floater sits. `GetBuildHeight` levels a floater to
-- -waterline rather than to the ground under it, so this is what a floating
-- building is measured against. The engine's default is 0.
local function waterline_of(ld)
  return tonumber(ld.waterline) or 0
end

-- A number as JSON, or nil for anything that is not one. An infinity or a NaN
-- is not JSON at all, and a def that wrote one has said nothing usable.
--
-- A whole number is printed whole, and everything else to the four decimal
-- places the rest of this shim writes, which is more precision than a unitdef's
-- numbers ever carry. Two things rule out the obvious `%g`: the parser this
-- runs in holds numbers as 32 bit floats, so a def declaring a reload of 8.6
-- hands over 8.600000381 and the noise has to be dropped, and its `%g` is not
-- C's - it prints fixed point and keeps every trailing zero, so `%.7g` of that
-- reload comes back as 8.6000004 rather than 8.6.
local function json_number(n)
  n = tonumber(n)
  if n == nil or n ~= n or n == math.huge or n == -math.huge then return nil end
  if n == math.floor(n) and math.abs(n) < 1e15 then return string.format('%d', n) end
  local s = string.format('%.4f', n):gsub('0+$', ''):gsub('%.$', '')
  -- A value too small to write in four places is one this cannot report, and
  -- no number is better than a zero the def never claimed.
  if tonumber(s) == 0 then return nil end
  return s
end

-- A string as JSON, with every control character escaped, so nothing a game
-- wrote can put a tab or a newline into the line this column sits in.
local function json_string(s)
  local escaped = tostring(s):gsub('[%c"\\]', function(c)
    if c == '"' then return '\\"' end
    if c == '\\' then return '\\\\' end
    return string.format('\\u%04x', string.byte(c))
  end)
  return '"' .. escaped .. '"'
end

-- A def's keys in whatever case its author typed them: a Lua def keeps them as
-- written, a legacy `.fbi` arrives lowercased from the TDF parser, and the
-- engine's own table lookups do not care either way. Reading a def by name has
-- to go through an index like this or it finds a field in one game and not in
-- the next. A key already in lower case wins over another spelling of it, as it
-- does in the engine.
local function lowered(t)
  local out = {}
  if type(t) ~= 'table' then return out end
  for k, v in pairs(t) do
    if type(k) == 'string' then
      local low = string.lower(k)
      if k == low or t[low] == nil then out[low] = v end
    end
  end
  return out
end

-- The first of these fields the def declares, as a finite number. nil when it
-- declares none of them, which is the whole point: zero is a claim about the
-- game and absence is a fact about the reader.
local function stat(t, ...)
  for _, key in ipairs({...}) do
    local n = tonumber(t[key])
    if n ~= nil and n == n and n ~= math.huge and n ~= -math.huge then return n end
  end
  return nil
end

-- What one of this weapon's shots does. A weapondef's `damage` is a table keyed
-- by armour class with a `default` for the classes it does not name, which is
-- the number a unit page shows. A game that names every class and no default
-- gets the largest of them, because that is the shot it advertises.
local function damage_of(wd)
  local dmg = lowered(wd['damage'])
  local declared = stat(dmg, 'default')
  if declared then return declared end
  local most = nil
  for _, v in pairs(dmg) do
    local n = tonumber(v)
    if n ~= nil and n == n and n ~= math.huge then
      if most == nil or n > most then most = n end
    end
  end
  return most
end

-- One unit's weapons as a JSON array, plus the longest range among them.
--
-- Each entry of a unitdef's `weapons` list names a weapondef, either as a bare
-- string or as a table `weapondefs_post` has already written a `name` onto, and
-- the def itself lives in the shared `defs.weapondefs` table. The engine reads
-- at most 32, so neither does this. A weapon the def says nothing measurable
-- about is left out: an empty object on a unit page is worse than one fewer row.
local function weapons_of(u, wdefs)
  local list = u['weapons']
  if type(list) ~= 'table' then return nil, nil end
  local out = {}
  local longest = nil
  for i = 1, 32 do
    local entry = list[i]
    local name = nil
    if type(entry) == 'string' then
      name = entry
    elseif type(entry) == 'table' then
      name = entry.name or entry.Name
    end
    local wd = (type(name) == 'string') and wdefs[string.lower(name)] or nil
    if wd then
      local parts = {}
      local damage = json_number(damage_of(wd))
      if damage then parts[#parts + 1] = '"damage":' .. damage end
      local reload = json_number(stat(wd, 'reloadtime'))
      if reload then parts[#parts + 1] = '"reload":' .. reload end
      local range = stat(wd, 'range')
      if range then
        parts[#parts + 1] = '"range":' .. json_number(range)
        if longest == nil or range > longest then longest = range end
      end
      local kind = wd['weapontype']
      if type(kind) == 'string' and kind ~= '' then
        parts[#parts + 1] = '"projectile":' .. json_string(kind)
      end
      if #parts > 0 then out[#out + 1] = '{' .. table.concat(parts, ',') .. '}' end
    end
  end
  if #out == 0 then return nil, nil end
  return '[' .. table.concat(out, ',') .. ']', longest
end

-- The first of these fields the def declares, as a boolean, or nil when it
-- declares none. The engine reads a flag from a boolean, a number (non-zero is
-- true) or the strings "true" and "false", so those are the spellings taken.
local function flag(t, ...)
  for _, key in ipairs({...}) do
    local v = t[key]
    if type(v) == 'boolean' then return v end
    if type(v) == 'number' and v == v then return v ~= 0 end
    if type(v) == 'string' then
      local s = string.lower(v)
      if s == 'true' or s == '1' then return true end
      if s == 'false' or s == '0' then return false end
    end
  end
  return nil
end

-- One unit's stats as a JSON object, in the order a unit page reads them.
local function stats_of(d, wdefs)
  local u = lowered(d)
  local parts = {}
  local function put(key, value)
    local n = (value ~= nil) and json_number(value) or nil
    if n then parts[#parts + 1] = '"' .. key .. '":' .. n end
  end
  local function put_flag(key, value)
    if value ~= nil then parts[#parts + 1] = '"' .. key .. '":' .. tostring(value) end
  end
  put('health', stat(u, 'health', 'maxdamage'))
  put('metalCost', stat(u, 'metalcost', 'buildcostmetal'))
  put('energyCost', stat(u, 'energycost', 'buildcostenergy'))
  put('buildTime', stat(u, 'buildtime'))
  put('sightDistance', stat(u, 'sightdistance'))
  -- Elmos a second, which is what modern `speed` is in. A def that spells its
  -- speed the legacy way is saying elmos a frame, and the engine multiplies by
  -- the 30 frames it runs a second to reach the other. Reporting the two as
  -- written would stand two units in one encyclopedia thirty times apart.
  local speed = stat(u, 'speed')
  if speed == nil then
    local legacy = stat(u, 'maxvelocity')
    if legacy then speed = legacy * 30 end
  end
  put('maxVelocity', speed)
  local weapons, longest = weapons_of(u, wdefs)
  -- How far the unit reaches, which is the longest of its weapons' ranges. A
  -- unitdef declares no range of its own, and this is how the engine works
  -- `maxWeaponRange` out too, so it is the game's own number rather than ours.
  put('range', longest)
  if weapons then parts[#parts + 1] = '"weapons":' .. weapons end
  -- What the unit makes, stores and senses, and whether it builds (issue #3848).
  -- Each is the engine's own key (rts/Sim/Units/UnitDef.cpp) and a def that does
  -- not declare it gets none, so the reader sees "not said" rather than zero.
  -- A negative upkeep is income in the engine, which is why the upkeeps are
  -- reported as written instead of being folded into a make.
  put('metalMake', stat(u, 'metalmake'))
  put('energyMake', stat(u, 'energymake'))
  put('makesMetal', stat(u, 'makesmetal'))
  put('extractsMetal', stat(u, 'extractsmetal'))
  put('windGenerator', stat(u, 'windgenerator'))
  put('tidalGenerator', stat(u, 'tidalgenerator'))
  put('metalUpkeep', stat(u, 'metalupkeep', 'metaluse'))
  put('energyUpkeep', stat(u, 'energyupkeep', 'energyuse'))
  put('metalStorage', stat(u, 'metalstorage'))
  put('energyStorage', stat(u, 'energystorage'))
  put('radarDistance', stat(u, 'radardistance'))
  put('sonarDistance', stat(u, 'sonardistance'))
  put('radarDistanceJam', stat(u, 'radardistancejam'))
  put('sonarDistanceJam', stat(u, 'sonardistancejam'))
  put('seismicDistance', stat(u, 'seismicdistance'))
  put('transportCapacity', stat(u, 'transportcapacity'))
  put_flag('builder', flag(u, 'builder'))
  -- What a warpath's starting build list is chosen by: an aircraft, a wall the
  -- engine turns into a feature, and a building that needs a geothermal vent.
  -- The engine sets `needGeo` from a `g` or `j` in a building's yardmap.
  put_flag('canFly', flag(u, 'canfly'))
  put_flag('isFeature', flag(u, 'isfeature'))
  local yard = u['yardmap']
  if type(yard) == 'string' and yard ~= '' then
    local cells = string.lower(yard):gsub('^h', '')
    put_flag('needGeo', cells:find('[gj]') ~= nil)
  end
  -- Zero-K pays income from a gadget: its unitdefs_post moves `energymake` and
  -- `metalmake` into these customparams and zeroes the engine's own, and marks
  -- an extractor with `metal_extractor_mult`.
  local cp = lowered(u['customparams'])
  put('incomeEnergy', stat(cp, 'income_energy'))
  put('incomeMetal', stat(cp, 'income_metal'))
  put('metalExtractorMult', stat(cp, 'metal_extractor_mult'))
  return '{' .. table.concat(parts, ',') .. '}'
end

-- What a unit turns into (issue #2063). Not a unitdef field: games arrange it
-- themselves, and two arrangements are both real. Zero-K writes the target onto
-- the def's own `customparams`. Metal Factions, Spring 1944, Expand and
-- Exterminate and SplinterFaction ship a config file that a gadget loads. Both
-- are read and a unit's edges are the union, because a game may do both and
-- taking both costs one table lookup.
--
-- Zero-K's own config file cannot stand in for its customparams: it loops over
-- `UnitDefs` and `UnitDefNames`, which this parser does not have, and wants
-- `Spring.Utilities.CMD` and `gadget:GetInfo()` besides.
local MORPH_CONFIGS = { 'luarules/configs/morph_defs.lua', 'gamedata/morph_defs.lua' }

-- The conditions Zero-K writes beside a customparams target, each carrying the
-- same suffix the target does.
local MORPH_PARAMS = { 'morphtime', 'morphcost', 'level', 'combatmorph' }

-- One morph edge as a target key and a JSON object. Everything the game wrote
-- beside `into` rides along under its own lowercased name, because no two games
-- name these the same. A table value is dropped rather than flattened: it
-- cannot be shown next to the edge, and guessing at it would put words in the
-- game's mouth.
local function morph_entry(e)
  if type(e) ~= 'table' then return nil end
  local low = lowered(e)
  local into = low['into']
  if type(into) ~= 'string' or into == '' then return nil end
  into = string.lower(into)
  local parts = { '"into":' .. json_string(into) }
  local keys = {}
  for k in pairs(low) do
    if k ~= 'into' then keys[#keys + 1] = k end
  end
  table.sort(keys)
  for _, k in ipairs(keys) do
    local v = low[k]
    if type(v) == 'number' then
      local n = json_number(v)
      if n then parts[#parts + 1] = json_string(k) .. ':' .. n end
    elseif type(v) == 'string' and v ~= '' then
      parts[#parts + 1] = json_string(k) .. ':' .. json_string(v)
    elseif type(v) == 'boolean' then
      parts[#parts + 1] = json_string(k) .. ':' .. tostring(v)
    end
  end
  return into, '{' .. table.concat(parts, ',') .. '}'
end

-- A config's value for one unit, as a list of entries. Spring 1944 writes one
-- table per unit and Metal Factions writes a list of them, so a value with a
-- table at [1] is a list and anything else is a single entry.
local function morph_list(v)
  if type(v) ~= 'table' then return {} end
  if type(v[1]) == 'table' then return v end
  return { v }
end

-- The game's morph config, keyed by lowercased source unit. The paths are tried
-- in order and the first that yields anything wins. Each `VFS.Include` is
-- pcall'd because it raises on a file the archive does not have, which is most
-- games: a game with no morph config is a game with no morphs, not a dataset
-- with no units.
local morphs = {}
for _, path in ipairs(MORPH_CONFIGS) do
  if next(morphs) == nil then
    local ok, cfg = pcall(VFS.Include, path)
    if ok and type(cfg) == 'table' then
      for k, v in pairs(cfg) do
        if type(k) == 'string' then
          local entries = {}
          for _, e in ipairs(morph_list(v)) do
            local into, json = morph_entry(e)
            if into then entries[#entries + 1] = { into = into, json = json } end
          end
          if #entries > 0 then morphs[string.lower(k)] = entries end
        end
      end
    end
  end
end

-- What a def says about morphing on its own customparams. Zero-K spells a
-- single target `morphto` and a list `morphto_1`, `morphto_2` and upwards, and
-- takes the list when both are present, which is the precedence its own config
-- applies.
local function morph_from_params(ld)
  local cp = lowered(ld.customparams)
  local out = {}
  local function add(suffix)
    local into = cp['morphto' .. suffix]
    if type(into) ~= 'string' or into == '' then return false end
    local e = { into = into }
    for _, p in ipairs(MORPH_PARAMS) do
      if cp[p .. suffix] ~= nil then e[p] = cp[p .. suffix] end
    end
    local key, json = morph_entry(e)
    if key then out[#out + 1] = { into = key, json = json } end
    return true
  end
  if cp['morphto_1'] ~= nil then
    local i = 1
    while add('_' .. i) do i = i + 1 end
  else
    add('')
  end
  -- Beyond All Reason's evolution (issue #2152). The unit changes by itself
  -- rather than on an order, so the edge says so. Its condition stays out,
  -- because `unitbasedefs/evocom.lua` writes the real one from modoptions and
  -- this read has none: every def here says `timer` and 99999 seconds.
  local key, json = morph_entry({ into = cp['evolution_target'], evolves = true })
  if key then out[#out + 1] = { into = key, json = json } end
  return out
end

-- One unit's edges, both sources merged, deduplicated by target and sorted by
-- it. A game that declares the same morph twice has said one thing, and the
-- order two sources happen to arrive in is not a fact worth a new digest.
local function morph_of(k, ld)
  local seen, picked = {}, {}
  for _, source in ipairs({ morphs[string.lower(tostring(k))] or {}, morph_from_params(ld) }) do
    for _, e in ipairs(source) do
      if not seen[e.into] then
        seen[e.into] = true
        picked[#picked + 1] = e
      end
    end
  end
  table.sort(picked, function(a, b) return a.into < b.into end)
  local out = {}
  for _, e in ipairs(picked) do out[#out + 1] = e.json end
  return '[' .. table.concat(out, ',') .. ']'
end

-- The unit a def hands its name lookup to, lowercased, or '' for the ordinary
-- unit that names itself. Beyond All Reason's `luaui/i18nhelpers.lua` reads
-- `units.names.<customparams.i18nfromunit>` in place of the unit's own key,
-- which is how its commander variants borrow the name of the commander they are
-- made from (issue #2686).
local function name_from(ld)
  local cp = lowered(ld.customparams)
  local from = cp['i18nfromunit']
  if type(from) ~= 'string' then return '' end
  local key = string.match(string.lower(from), '^%s*(.-)%s*$') or ''
  return (key:gsub('[\t\r\n]', ''))
end

-- The game's weapondefs once, indexed by lowercased name: that is how a
-- unitdef's weapons list points at them, and how the engine's own lookup
-- matches them.
local wdefs = {}
if type(defs.weapondefs) == 'table' then
  for k, v in pairs(defs.weapondefs) do
    if type(k) == 'string' and type(v) == 'table' then wdefs[string.lower(k)] = lowered(v) end
  end
end

local lines = {}
for _, k in ipairs(names) do
  local d = ud[k]
  local ld = lowered(d)
  local full = (type(ld.name) == 'string' and ld.name ~= '') and ld.name or k
  full = tostring(full):gsub('[\t\r\n]', ' ')
  local opts = {}
  if type(ld.buildoptions) == 'table' then
    -- Every numbered entry, in key order. Games comment entries out and leave
    -- gaps in the numbering, and the engine keeps what follows a gap.
    local keys = {}
    for i, o in pairs(ld.buildoptions) do
      if type(i) == 'number' and type(o) == 'string' and o ~= '' then keys[#keys + 1] = i end
    end
    table.sort(keys)
    for _, i in ipairs(keys) do opts[#opts + 1] = string.lower(ld.buildoptions[i]) end
  end
  local mobile = (speed_of(ld) > 0) and '1' or '0'
  -- The model file the engine draws the unit with. Often has no extension and
  -- often a different case from the archive member, so it is passed through as
  -- written and resolved against the archive listing later.
  local obj = type(ld.objectname) == 'string' and ld.objectname or ''
  obj = tostring(obj):gsub('[\t\r\n]', ' ')
  lines[#lines + 1] = string.lower(tostring(k)) .. '\t' .. full .. '\t'
    .. table.concat(opts, ',') .. '\t' .. mobile .. '\t' .. obj
    .. '\t' .. footprint(ld, 'footprintx')
    .. '\t' .. footprint(ld, 'footprintz')
    .. '\t' .. string.format('%.4f', maxslope(ld))
    .. '\t' .. floats(ld)
    .. '\t' .. string.format('%.4f', depth(ld, 'minwaterdepth', -10e6))
    .. '\t' .. string.format('%.4f', depth(ld, 'maxwaterdepth', 10e6))
    .. '\t' .. string.format('%.4f', waterline_of(ld))
    .. '\t' .. stats_of(d, wdefs)
    .. '\t' .. morph_of(k, ld)
    .. '\t' .. name_from(ld)
end
-- A big game's list runs to hundreds of kilobytes, far past what unitsync can
-- hand back in one string, so it goes back in pieces. The errors the definition
-- scripts logged go back beside them (#4928).
return __cb_with_logged(__cb_chunk(table.concat(lines, '\n')))
"#;

/// Load `game_archive` and read its unit graph (units + `buildoptions` edges).
/// Disk-cached under `cache_dir` (keyed on the archive's file identity) — a hit
/// skips the costly `AddAllArchives` + `GetPrimaryModChecksum` whole-archive hash.
pub fn render(lib: &str, game_archive: &str, cache_dir: Option<&Path>) -> UnitDatasetOutput {
    let us = match unsafe { Unitsync::load(Path::new(lib)) } {
        Ok(u) => u,
        Err(e) => {
            return UnitDatasetOutput {
                errors: vec![e],
                ..Default::default()
            }
        }
    };
    us.init_game(game_archive);
    let out = resolve(&us, game_archive, cache_dir);
    us.uninit();
    out
}

/// Read a game's unit graph in a session the caller has already initialised,
/// mounting the game's archive set and unmounting before it returns.
///
/// Split out for the seed walk (issue #1638), which reads every game's roster
/// over one `Init` to know which units to look for build pics for.
pub(crate) fn resolve(
    us: &Unitsync,
    game_archive: &str,
    cache_dir: Option<&Path>,
) -> UnitDatasetOutput {
    let mut errors = us.drain_errors();

    // Cheap file-identity cache: a hit returns before mounting the archive set.
    let key = infocache::dataset_key(us, game_archive);
    let cache = cache_dir.zip(key.as_deref());
    if let Some((dir, key)) = cache {
        if let Some(hit) = infocache::read::<UnitDatasetOutput>(dir, key) {
            return hit;
        }
    }

    if !us.add_all_archives(game_archive) {
        errors.push("this engine's libunitsync can't load game archives".into());
        return UnitDatasetOutput {
            errors,
            ..Default::default()
        };
    }
    errors.extend(us.drain_errors());

    let out = read_dataset(us, game_archive, errors);
    us.remove_all_archives();

    if let Some((dir, key)) = cache {
        if worth_caching(&out) {
            infocache::write(dir, key, &out);
        }
    }
    out
}

/// The mod option that turns on Beyond All Reason's evolving commanders.
/// `unitbasedefs/evocom.lua` only writes a commander's evolution settings
/// when it is set, and without it the starting commanders (`armcom`,
/// `corcom`) carry none, so the ladder starts one stage up at `armcomlvl2`.
const EVOLUTION_OPTION: &str = "evocom";

/// Whether a morph edge is one a unit takes by itself (see `morph_from_params`).
fn is_evolution_edge(edge: &Map<String, Value>) -> bool {
    edge.get("evolves") == Some(&Value::Bool(true))
}

/// A game's unit dataset: [`read_mounted`] on its own, plus the starting
/// stage of any evolution ladder it declares ([`add_evolution_stage`]).
fn read_dataset(us: &Unitsync, game_archive: &str, errors: Vec<String>) -> UnitDatasetOutput {
    let mut out = read_mounted(us, game_archive, None, errors);
    add_evolution_stage(us, &mut out);
    out
}

/// The Lua to read the definitions a second time with [`EVOLUTION_OPTION`]
/// on, or `None` when the game gets no second read.
///
/// A game gets one only when its first read found an evolution edge and the
/// game declares the option. `facts` is not called otherwise, so a game with
/// no evolving units never has its options read for this.
fn evolution_prelude(
    units: &[UnitDatasetEntry],
    facts: impl FnOnce() -> MatchFacts,
) -> Option<String> {
    let evolves = units
        .iter()
        .any(|u| u.morph_targets.iter().any(is_evolution_edge));
    if !evolves {
        return None;
    }
    let facts = facts();
    if !facts.options.contains_key(EVOLUTION_OPTION) {
        return None;
    }
    let setup = MatchSetup {
        mod_options: BTreeMap::from([(EVOLUTION_OPTION.to_string(), "1".to_string())]),
        ..Default::default()
    };
    Some(setup.prelude(&facts.lua_ais))
}

/// Put the starting stage of each evolution ladder into `out`.
///
/// The game only writes a ladder's first stage when evolution is on, and
/// turning it on changes other values on the commanders too. So the second
/// read contributes edges and nothing else ([`take_evolution_edges`]). It is a
/// second full load of the game's definitions, which is why
/// [`evolution_prelude`] decides whether to do it.
///
/// A second read that fails leaves the first read's edges as they were. It
/// says so on stderr rather than in the dataset's errors, because the dataset
/// is complete without it.
fn add_evolution_stage(us: &Unitsync, out: &mut UnitDatasetOutput) {
    let Some(prelude) = evolution_prelude(&out.units, || match_facts(us)) else {
        let _ = us.drain_errors();
        return;
    };
    let (read, _logged) = units_via_shim(us, Some(&prelude));
    let _ = us.drain_errors();
    match read {
        Ok(second) if !second.is_empty() => take_evolution_edges(&mut out.units, &second),
        Ok(_) => eprintln!(
            "unit dataset: reading the definitions with {EVOLUTION_OPTION} on found no units, \
             keeping the evolution edges of the first read"
        ),
        Err(e) => eprintln!(
            "unit dataset: reading the definitions with {EVOLUTION_OPTION} on failed ({}), \
             keeping the evolution edges of the first read",
            e.trim()
        ),
    }
}

/// Replace each unit's evolution edges with those the same unit has in
/// `second`. Everything else on the unit stays as the first read had it, as do
/// units `second` does not hold, and units only `second` holds are not added.
fn take_evolution_edges(units: &mut [UnitDatasetEntry], second: &[UnitDatasetEntry]) {
    let theirs: BTreeMap<&str, Vec<&Map<String, Value>>> = second
        .iter()
        .map(|u| {
            let edges = u
                .morph_targets
                .iter()
                .filter(|e| is_evolution_edge(e))
                .collect();
            (u.name.as_str(), edges)
        })
        .collect();
    for unit in units {
        let Some(edges) = theirs.get(unit.name.as_str()) else {
            continue;
        };
        unit.morph_targets.retain(|e| !is_evolution_edge(e));
        for edge in edges {
            // One edge to a target, as `morph_of` keeps it: an order and an
            // evolution to the same unit is the order.
            let into = edge.get("into");
            if !unit.morph_targets.iter().any(|e| e.get("into") == into) {
                unit.morph_targets.push((*edge).clone());
            }
        }
        unit.morph_targets.sort_by(|a, b| {
            let key =
                |e: &Map<String, Value>| e.get("into").and_then(Value::as_str).map(str::to_owned);
            key(a).cmp(&key(b))
        });
    }
}

/// Read the unit graph of a game whose archive set the caller has mounted, and
/// leave it mounted. `prelude` is as [`units_via_shim`] takes it, and `errors`
/// is what the caller has collected so far.
fn read_mounted(
    us: &Unitsync,
    game_archive: &str,
    prelude: Option<&str>,
    mut errors: Vec<String>,
) -> UnitDatasetOutput {
    // Read the whole unitdef table (with buildoptions) through the Lua parser.
    // A game that ships no gamedata/defs.lua (legacy TDF `.fbi` games) has no
    // units to give, and says which of the two it is rather than reading as a
    // game with nothing in it.
    let (read, logged) = units_via_shim(us, prelude);
    let mut units = match read {
        Ok(units) => units,
        Err(e) => {
            errors.push(format!("could not read this game's units: {}", e.trim()));
            Vec::new()
        }
    };
    let _ = us.drain_errors();
    units.sort_by(|a, b| a.name.cmp(&b.name));

    // A game that names its units in a localisation file rather than in its
    // unitdefs (issue #1925). Only worth opening the archive when something is
    // actually missing a name, which for every game but BAR is nothing.
    if units.iter().any(|u| u.full_name.is_none()) {
        let named = base_language_names(us, game_archive);
        fill_missing_names(
            units.iter_mut().map(|u| {
                let key = u.name_from.as_deref().unwrap_or(u.name.as_str());
                (key, &mut u.full_name)
            }),
            &named,
        );
        let _ = us.drain_errors();
    }

    let checksum = primary_mod_checksum(us, game_archive);

    errors.extend(us.drain_errors());
    // Last, so a reader that shows only the first error still shows the one
    // that stopped the read, and not a definition script's.
    errors.extend(logged);

    UnitDatasetOutput {
        units,
        checksum,
        errors,
    }
}

/// Load `game_archive` and read the unit list the engine built for one match
/// (issue #3847): the game's definitions run with that match's `setup`, less
/// the definitions the engine refuses. Entry `n - 1` is the unit a replay of
/// the match calls id `n`.
pub fn render_for_match(
    lib: &str,
    game_archive: &str,
    setup: &MatchSetup,
    cache_dir: Option<&Path>,
) -> UnitDatasetOutput {
    let us = match unsafe { Unitsync::load(Path::new(lib)) } {
        Ok(u) => u,
        Err(e) => {
            return UnitDatasetOutput {
                errors: vec![e],
                ..Default::default()
            }
        }
    };
    us.init_game(game_archive);
    let out = resolve_for_match(&us, game_archive, setup, cache_dir);
    us.uninit();
    out
}

/// [`render_for_match`] in a session the caller has initialised.
///
/// The cache answers first, without mounting anything. Past that the game is
/// mounted once, and what happens next depends on what the game says about the
/// setup ([`MatchSetup::reduced`]):
///
/// - A setup that changes nothing is read as the empty setup, which every such
///   replay of the game shares. The first one runs the definitions once to
///   learn whether the engine refuses any of them.
/// - Any other setup runs the definitions with it, once.
///
/// A list equal to the game's unit dataset is kept as a pointer to that blob
/// and not as a second copy. The dataset's own key and blob are never changed
/// from here: a missing one is read and written exactly as [`resolve`] would.
pub(crate) fn resolve_for_match(
    us: &Unitsync,
    game_archive: &str,
    setup: &MatchSetup,
    cache_dir: Option<&Path>,
) -> UnitDatasetOutput {
    let mut errors = us.drain_errors();
    let stamp = infocache::archive_stamp(us, game_archive);
    let cache = cache_dir.zip(stamp.as_ref());

    let kept = |setup: &MatchSetup| {
        cache
            .and_then(|(dir, stamp)| cached::match_unit_list_at(dir, stamp, setup))
            .and_then(|value| serde_json::from_value::<UnitDatasetOutput>(value).ok())
    };
    if let Some(hit) = kept(setup) {
        return hit;
    }

    if !us.add_all_archives(game_archive) {
        errors.push("this engine's libunitsync can't load game archives".into());
        return UnitDatasetOutput {
            errors,
            ..Default::default()
        };
    }
    errors.extend(us.drain_errors());

    let facts = match_facts(us);
    let _ = us.drain_errors();
    if let Some((dir, stamp)) = cache {
        infocache::write(dir, &cachekey::match_facts_key(stamp), &facts);
    }
    let reduced = setup.reduced(&facts);
    if reduced != *setup {
        if let Some(hit) = kept(&reduced) {
            us.remove_all_archives();
            return hit;
        }
    }

    // The game's own unit dataset, to tell a list that is the same from one
    // that is not. Read from its blob, or read and kept the way `resolve`
    // keeps it.
    let dataset_key = stamp.as_ref().map(cachekey::dataset_key);
    let default = cache_dir
        .zip(dataset_key.as_deref())
        .and_then(|(dir, key)| infocache::read::<UnitDatasetOutput>(dir, key))
        .unwrap_or_else(|| {
            let out = read_dataset(us, game_archive, Vec::new());
            if let Some((dir, key)) = cache_dir.zip(dataset_key.as_deref()) {
                if worth_caching(&out) {
                    infocache::write(dir, key, &out);
                }
            }
            out
        });

    let prelude = format!("{ONE_MATCH_READ}{}", reduced.prelude(&facts.lua_ais));
    let out = read_mounted(us, game_archive, Some(&prelude), errors);
    us.remove_all_archives();

    if let Some((dir, stamp)) = cache {
        if worth_caching(&out) && worth_caching(&default) {
            let key = cachekey::match_list_key(stamp, &reduced.canonical());
            if same_units(&out, &default) {
                infocache::write(
                    dir,
                    &key,
                    &MatchListEntry::<UnitDatasetOutput>::SameAsDefault,
                );
            } else {
                infocache::write(dir, &key, &MatchListEntry::List { dataset: &out });
            }
        }
    }
    out
}

/// Whether two reads hold the same units, field for field, in the same order.
///
/// `default` is the game's dataset, which can hold a unit's evolution edges
/// where a read for one match has none: the starting stage of a ladder
/// ([`add_evolution_stage`]). A unit `a` gives no such edge is compared
/// without the ones `default` gives it, so a match played on the game's
/// defaults still reads as the dataset.
fn same_units(a: &UnitDatasetOutput, default: &UnitDatasetOutput) -> bool {
    let (Ok(Value::Array(a)), Ok(Value::Array(mut default))) = (
        serde_json::to_value(&a.units),
        serde_json::to_value(&default.units),
    ) else {
        return false;
    };
    if a.len() != default.len() {
        return false;
    }
    for (mine, theirs) in a.iter().zip(default.iter_mut()) {
        if !has_evolution_edge(mine) {
            drop_evolution_edges(theirs);
        }
    }
    a == default
}

/// Whether a unit, as JSON, has an evolution edge.
fn has_evolution_edge(unit: &Value) -> bool {
    unit.get("morphTargets")
        .and_then(Value::as_array)
        .is_some_and(|edges| {
            edges
                .iter()
                .any(|e| e.get("evolves") == Some(&Value::Bool(true)))
        })
}

/// Remove a unit's evolution edges, and the list with them when they were all
/// it held, which is how an entry with none is written.
fn drop_evolution_edges(unit: &mut Value) {
    let Some(object) = unit.as_object_mut() else {
        return;
    };
    let empty = match object.get_mut("morphTargets").and_then(Value::as_array_mut) {
        Some(edges) => {
            edges.retain(|e| e.get("evolves") != Some(&Value::Bool(true)));
            edges.is_empty()
        }
        None => false,
    };
    if empty {
        object.remove("morphTargets");
    }
}

/// What the mounted game says that decides whether a setup changes its unit
/// list: each mod option's default, by the key a start script writes it under,
/// and the short names in its `LuaAI.lua`.
fn match_facts(us: &Unitsync) -> MatchFacts {
    let count = us.mod_option_count();
    let options = crate::read_options(us, count)
        .into_iter()
        .filter_map(|option| {
            let kind = option.kind.filter(|kind| kind != "section")?;
            Some((
                option.key.to_lowercase(),
                OptionDefault {
                    kind,
                    default: option.default.unwrap_or_default(),
                },
            ))
        })
        .collect();
    MatchFacts {
        options,
        lua_ais: us.lua_ais().into_iter().map(|(name, _)| name).collect(),
    }
}

/// A game's sync checksum as a hex string, or `None` when this engine build
/// will not say.
///
/// Prefer the full primary-mod checksum (archive + all dependencies), the value
/// joiners verify against, over the single-archive `GetArchiveChecksum`, which
/// many engine builds leave 0 for a game's primary archive. Games are "primary
/// mods" in unitsync, so the mod is looked up by index first, falling back to
/// the single-archive checksum on builds that lack `GetPrimaryModChecksum`.
///
/// Reads out of the archive scanner's own cache, which `Init` populates, so it
/// costs no archive read and can be called before the archive set is mounted.
/// `unitdefs::resolve` relies on that to key its cache on the checksum.
pub(crate) fn primary_mod_checksum(us: &Unitsync, game_archive: &str) -> Option<String> {
    let mod_index =
        (0..us.mod_count()).find(|&i| us.mod_archive(i).as_deref() == Some(game_archive));
    mod_index
        .and_then(|i| us.mod_checksum(i))
        .or_else(|| us.archive_checksum(game_archive))
        // A zero CRC means "unknown", so omit it rather than show a misleading 0.
        .filter(|&c| c != 0)
        .map(|c| format!("{c:08x}"))
}

/// Whether a read is an answer, and so worth remembering.
///
/// The cache is keyed on file identity plus a version, so a wrong entry
/// survives every retry, restart and rescan. The only ways out are a version
/// bump and deleting the file by hand, and a player finds neither. A read that
/// failed has to stay out of it.
///
/// A checksum alone is not enough to say a read worked, which is what let a
/// failure in first: unitsync still answers `GetArchiveChecksum` for an archive
/// it could not mount, so a read whose `Init` failed outright comes back
/// checksummed with nothing in it.
///
/// So the test is nothing found and something complained about. Games report
/// harmless diagnostics through the same list, `GetModOptionCount` warnings
/// among them, and refusing those would make every read of those games slow for
/// ever. A game that genuinely ships no units reports none of them.
fn worth_caching(out: &UnitDatasetOutput) -> bool {
    out.checksum.is_some() && !(out.units.is_empty() && !out.errors.is_empty())
}

/// Print a unit-dataset error envelope to stdout (used on the panic path in main).
pub fn emit_error(msg: String) {
    let out = UnitDatasetOutput {
        errors: vec![msg],
        ..Default::default()
    };
    println!("{}", serde_json::to_string(&out).unwrap_or_default());
}

/// Run the game's `gamedata/defs.lua` through the parser (archives already mounted
/// by the caller) with the missing game environment shimmed in, and parse back the
/// per-unit lines. The failure is returned rather than swallowed, because a game
/// whose units cannot be read has to say so: an empty list is indistinguishable
/// from a game that ships none.
///
/// `prelude` is the Lua a read for one match puts ahead of everything
/// ([`MatchSetup::prelude`]), or `None` for the game's own unit dataset, whose
/// script is then exactly what it was before a match could be read.
///
/// The second half of the answer is the errors the game's definition scripts
/// logged while the read ran (#4928). A definition file that fails this way
/// leaves no other trace than the units missing from the list.
fn units_via_shim(
    us: &Unitsync,
    prelude: Option<&str>,
) -> (Result<Vec<UnitDatasetEntry>, String>, Vec<String>) {
    let script = format!(
        "{}{}{}{UNIT_DATASET_SHIM_HEAD}{}{UNIT_DATASET_SHIM_TAIL}",
        crate::lua::CHUNKED_RESULT,
        prelude.unwrap_or(""),
        crate::lua::DEFS_ENV_SHIM,
        if prelude.is_some() { ENGINE_KEEPS } else { "" },
    );
    let run = us.run_lua_source_logged(&script, VFS_ALL_MODES);
    (run.result.map(|raw| parse_dataset_units(&raw)), run.logged)
}

/// One footprint field, in build squares. Anything missing, unreadable or below
/// a square is a single square, which is the floor the engine itself applies, so
/// a line written before the fields existed still describes a real building.
fn parse_footprint(field: Option<&str>) -> u32 {
    field
        .and_then(|s| s.trim().parse::<u32>().ok())
        .filter(|&n| n >= 1)
        .unwrap_or(1)
}

/// How steep the ground under a building may be, in degrees, or `None` when the
/// line does not carry it.
///
/// `None` and `Some(0.0)` are different answers and must stay that way. Zero is
/// the engine's own default and it means the ground has to be flat, which is a
/// strong claim. A line written before this field existed is making no claim at
/// all, and a reader that confused the two would call every building on a hill
/// unbuildable.
fn parse_max_slope(field: Option<&str>) -> Option<f32> {
    field
        .and_then(|s| s.trim().parse::<f32>().ok())
        .filter(|n| n.is_finite())
        .map(|n| n.clamp(0.0, 89.0))
}

/// One water field in elmos, or `None` when the line does not carry it.
///
/// Kept apart from a real value for the same reason [`parse_max_slope`] is: a
/// line written before these fields existed is making no claim, and a reader
/// that turned that into the engine's defaults would be putting words in its
/// mouth. Unlike the slope, a negative value is meaningful, because the
/// engine's own `minWaterDepth` default is -10e6.
fn parse_water(field: Option<&str>) -> Option<f32> {
    field
        .and_then(|s| s.trim().parse::<f32>().ok())
        .filter(|n| n.is_finite())
}

/// The stats the line's last column carries, as the shim wrote them.
///
/// A column that is missing, empty, or not a JSON object at all is no stats
/// rather than an error, for the reason [`parse_max_slope`] returns `None`: a
/// line written before the column existed is making no claim, and inventing
/// zeroes for it would put numbers in a game's mouth. What is inside the object
/// is deliberately not typed here - the hub stores stats as schemaless JSON and
/// renders what arrives, so a field added to the shim reaches it without a
/// change on this side.
fn parse_stats(field: Option<&str>) -> Map<String, Value> {
    field
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .and_then(|s| serde_json::from_str::<Value>(s).ok())
        .and_then(|value| match value {
            Value::Object(map) => Some(map),
            _ => None,
        })
        .unwrap_or_default()
}

/// The morph edges the line's last column carries.
///
/// An element with no `into` string names nothing and is dropped, and a column
/// that is missing, empty or not an array is no edges at all. None of it is an
/// error: a line written before the column existed still describes a real unit,
/// and one unreadable edge is not a reason to lose the unit that has it.
///
/// What sits beside `into` is deliberately not typed, for the reason
/// [`parse_stats`] does not type a stat.
fn parse_morph_targets(field: Option<&str>) -> Vec<Map<String, Value>> {
    field
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .and_then(|s| serde_json::from_str::<Value>(s).ok())
        .and_then(|value| match value {
            Value::Array(items) => Some(items),
            _ => None,
        })
        .unwrap_or_default()
        .into_iter()
        .filter_map(|item| match item {
            Value::Object(map) => Some(map),
            _ => None,
        })
        .filter(|map| {
            map.get("into")
                .and_then(Value::as_str)
                .is_some_and(|s| !s.is_empty())
        })
        .collect()
}

/// Parse the `name\tfullname\topt1,opt2,...` lines [`UNIT_DATASET_SHIM_TAIL`]
/// returns into `UnitDatasetEntry`s. A full name equal to the internal name (the
/// script's fallback) or missing collapses to `None`; an empty options field
/// yields no edges.
fn parse_dataset_units(raw: &str) -> Vec<UnitDatasetEntry> {
    raw.lines()
        .filter_map(|line| {
            let mut it = line.split('\t');
            let name = it.next()?;
            if name.is_empty() {
                return None;
            }
            let full = it.next().unwrap_or("");
            let opts = it.next().unwrap_or("");
            let mobile = it.next().unwrap_or("") == "1";
            let object_name = it.next().unwrap_or("").trim();
            let footprint_x = parse_footprint(it.next());
            let footprint_z = parse_footprint(it.next());
            let max_slope = parse_max_slope(it.next());
            let float_on_water = it.next().unwrap_or("") == "1";
            let min_water_depth = parse_water(it.next());
            let max_water_depth = parse_water(it.next());
            let waterline = parse_water(it.next());
            let stats = parse_stats(it.next());
            let morph_targets = parse_morph_targets(it.next());
            let name_from = it
                .next()
                .map(str::trim)
                .filter(|s| !s.is_empty() && *s != name)
                .map(str::to_string);
            let build_options = opts
                .split(',')
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string)
                .collect();
            Some(UnitDatasetEntry {
                name: name.to_string(),
                full_name: Some(full.to_string()).filter(|s| !s.is_empty() && s != name),
                build_options,
                mobile,
                object_name: Some(object_name.to_string()).filter(|s| !s.is_empty()),
                footprint_x,
                footprint_z,
                max_slope,
                float_on_water,
                min_water_depth,
                max_water_depth,
                waterline,
                stats,
                morph_targets,
                name_from,
            })
        })
        .collect()
}

/// Every `language/<code>/units.json` a game ships, keyed by language code.
pub(crate) type LanguageTexts = BTreeMap<String, LanguageUnitText>;

/// The locale a name is read in when nothing says otherwise: English if the
/// game ships it, else whichever it does ship, in code order.
///
/// The hub holds one name per unit and its pages are written in English, so
/// English is the catalog's column. A game that ships only Russian is better
/// read in Russian than as def keys.
pub(crate) fn base_language(texts: &LanguageTexts) -> Option<&LanguageUnitText> {
    texts.get("en").or_else(|| texts.values().next())
}

/// The unit names and descriptions a game keeps in a localisation file rather
/// than in its unitdefs (issue #1925), keyed by lowercased def key.
///
/// Beyond All Reason leaves every unitdef's `name` empty and names its units in
/// `language/en/units.json`, so without this every BAR unit reaches the hub as
/// its def key: `corcom` rather than Cortex Commander.
///
/// Only `units.names` and `units.descriptions` are read. The same file holds
/// `dead` and `scavenger`, which are templates like `"%{name} Wreckage"`
/// describing how to build a name out of another one, and `factions`, which
/// names sides rather than units.
///
/// Answers nothing rather than failing on a file that will not parse. A game
/// whose translations are broken still has units, and they are better read as
/// def keys than not at all.
fn text_from_language_json(text: &str) -> LanguageUnitText {
    let Ok(Value::Object(root)) = serde_json::from_str::<Value>(text) else {
        return LanguageUnitText::default();
    };
    let Some(units) = root.get("units").and_then(Value::as_object) else {
        return LanguageUnitText::default();
    };
    LanguageUnitText {
        names: string_table(units, "names"),
        descriptions: string_table(units, "descriptions"),
    }
}

/// One table of def key to string out of the `units` object, dropping anything
/// that is not a string and anything blank.
fn string_table(units: &Map<String, Value>, section: &str) -> BTreeMap<String, String> {
    let Some(Value::Object(table)) = units.get(section) else {
        return BTreeMap::new();
    };
    table
        .iter()
        .filter_map(|(key, value)| {
            let text = value.as_str()?.trim();
            (!text.is_empty()).then(|| (key.to_lowercase(), text.to_string()))
        })
        .collect()
}

/// The names a game keeps in its localisation file rather than in its unitdefs,
/// in the locale [`base_language`] picks, keyed by lowercased def key.
///
/// Empty for a game that names its units in its defs, which is every game but
/// Beyond All Reason. Shared with `game::render`, which reads the same list to
/// name its sides' start units (issue #2690).
pub(crate) fn base_language_names(us: &Unitsync, game_archive: &str) -> BTreeMap<String, String> {
    let texts = language_texts(us, game_archive);
    base_language(&texts)
        .map(|t| t.names.clone())
        .unwrap_or_default()
}

/// Give a name to every unit whose unitdef did not carry one.
///
/// A fallback and never an override: the unitdef is the game's own answer, and
/// a game that answered is left alone. A unit the file does not mention keeps
/// its def key, which reads badly and is at least true.
///
/// A def carrying `customparams.i18nfromunit` is looked up under the unit it
/// names rather than under its own key (issue #2686), which is what Beyond All
/// Reason's `luaui/i18nhelpers.lua` does and the only way `armcomcon` reads as
/// Armada Commander. One hop and no further, the same as the game: the redirect
/// names a unit, not another redirect. Which key that is belongs to the caller,
/// since it is the caller that read the def.
///
/// Takes each unit as that key plus a handle on its name, so the two readers
/// that need this share one implementation across their two entry types. They
/// used not to, and a game read through `game::render` came back with no names
/// at all while the same game read through this module had them (issue #2690).
pub(crate) fn fill_missing_names<'a>(
    units: impl IntoIterator<Item = (&'a str, &'a mut Option<String>)>,
    named: &BTreeMap<String, String>,
) {
    for (key, full_name) in units {
        if full_name.is_some() {
            continue;
        }
        if let Some(name) = named.get(&key.to_lowercase()) {
            *full_name = Some(name.clone());
        }
    }
}

/// Every `language/<code>/units.json` the game's own archive ships.
///
/// All of them rather than English alone, because a rename made against English
/// alone leaves a game's other translations saying the old thing (issue #2672).
/// Beyond All Reason ships ten `language/` directories and six of those carry a
/// `units.json`: de, en, es, fr, ru and zh, measured 8 September 2026 against
/// test-30922-8064a43.
///
/// The archive is opened once and its member list walked once, so the cost over
/// the old English-only read is the extra files' bytes: five more at BAR's
/// scale, which is 80 KB each.
///
/// A locale that said nothing about units is dropped rather than carried as an
/// empty entry, so a language picker built from these keys offers only locales
/// there is something to show.
pub(crate) fn language_texts(us: &Unitsync, game_archive: &str) -> LanguageTexts {
    // Generous next to an 80 KB file, and still a bound on a game that ships
    // something enormous under that name.
    const CAP: usize = 4 * 1024 * 1024;

    let Some(open_path) = crate::archive::resolve_open_path(us, game_archive) else {
        return LanguageTexts::new();
    };
    let Some(handle) = us.open_archive(&open_path) else {
        return LanguageTexts::new();
    };
    let members: Vec<(String, String)> = us
        .list_archive_files(handle)
        .into_iter()
        .filter_map(|(path, _)| {
            let code = language_code_of(&path)?;
            Some((code, path))
        })
        .collect();
    let mut texts = LanguageTexts::new();
    for (code, path) in members {
        let Some((_, bytes)) = us.read_archive_member(handle, &path, CAP) else {
            continue;
        };
        let text = text_from_language_json(&String::from_utf8_lossy(&bytes));
        if !text.is_empty() {
            texts.insert(code, text);
        }
    }
    us.close_archive(handle);
    texts
}

/// The language code in an archive member path, for the `units.json` files and
/// nothing else.
///
/// Case and slash direction are the archive's business rather than the game's,
/// so both are normalised before matching. A code with a slash left in it is a
/// deeper path than `language/<code>/units.json` and is not one of these.
fn language_code_of(path: &str) -> Option<String> {
    let normalised = path.replace('\\', "/").to_lowercase();
    let rest = normalised.strip_prefix("language/")?;
    let code = rest.strip_suffix("/units.json")?;
    (!code.is_empty() && !code.contains('/')).then(|| code.to_string())
}

#[cfg(test)]
mod language_name_tests {
    use super::*;

    const BAR_SHAPED: &str = r#"{
      "units": {
        "factions": { "arm": "Armada", "cor": "Cortex" },
        "dead": "%{name} Wreckage",
        "scavenger": "Scavenger %{name}",
        "names": {
          "corcom": "Cortex Commander",
          "CorAP": "Aircraft Plant"
        },
        "descriptions": {
          "corcom": "Commander",
          "CorAP": "Produces Aircraft"
        }
      }
    }"#;

    fn unit(name: &str, full: Option<&str>) -> UnitDatasetEntry {
        UnitDatasetEntry {
            name: name.to_string(),
            full_name: full.map(str::to_string),
            ..Default::default()
        }
    }

    /// A unit whose def hands its name lookup to another unit.
    fn borrowing(name: &str, from: &str) -> UnitDatasetEntry {
        UnitDatasetEntry {
            name_from: Some(from.to_string()),
            ..unit(name, None)
        }
    }

    /// Only `units.names` is a list of unit names. The keys beside it are
    /// templates describing how to build a name, not names themselves.
    #[test]
    fn reads_the_names_and_none_of_the_templates() {
        let named = text_from_language_json(BAR_SHAPED).names;

        assert_eq!(
            named.get("corcom").map(String::as_str),
            Some("Cortex Commander")
        );
        assert!(!named.contains_key("dead"));
        assert!(!named.contains_key("scavenger"));
        assert!(!named.contains_key("arm"));
    }

    /// The tooltip a player reads under the name, which for a game like BAR is
    /// in the same file and nowhere in the unitdef (issue #2650).
    #[test]
    fn reads_the_descriptions_beside_the_names() {
        let text = text_from_language_json(BAR_SHAPED);

        assert_eq!(
            text.descriptions.get("corap").map(String::as_str),
            Some("Produces Aircraft")
        );
        assert_eq!(
            text.descriptions.get("corcom").map(String::as_str),
            Some("Commander")
        );
    }

    /// Def keys arrive lowercased from the shim, and a game is free to spell
    /// them however it likes in its own file.
    #[test]
    fn keys_are_matched_however_the_file_spells_them() {
        let named = text_from_language_json(BAR_SHAPED).names;

        assert_eq!(
            named.get("corap").map(String::as_str),
            Some("Aircraft Plant")
        );
    }

    /// Which archive members are a translation of the unit names, out of the
    /// several thousand a game ships. Beyond All Reason keeps ten `language/`
    /// directories and puts other JSON beside `units.json` in them.
    #[test]
    fn picks_the_language_code_out_of_a_units_json_path() {
        assert_eq!(
            language_code_of("language/de/units.json").as_deref(),
            Some("de")
        );
        assert_eq!(
            language_code_of("LANGUAGE\\ZH\\Units.json").as_deref(),
            Some("zh")
        );
        assert_eq!(language_code_of("language/en/ui.json"), None);
        assert_eq!(language_code_of("language/units.json"), None);
        assert_eq!(language_code_of("language/en/extra/units.json"), None);
        assert_eq!(language_code_of("units.json"), None);
    }

    /// English is the catalog's column, but a game that ships no English at all
    /// is better read in whatever it does ship than as def keys.
    #[test]
    fn the_base_language_is_english_where_there_is_one() {
        let de = text_from_language_json(r#"{"units":{"names":{"corcom":"Kommandant"}}}"#);
        let en = text_from_language_json(BAR_SHAPED);

        let both = LanguageTexts::from([("de".into(), de.clone()), ("en".into(), en)]);
        assert_eq!(
            base_language(&both)
                .and_then(|t| t.names.get("corcom"))
                .map(String::as_str),
            Some("Cortex Commander")
        );

        let german_only = LanguageTexts::from([("de".into(), de)]);
        assert_eq!(
            base_language(&german_only)
                .and_then(|t| t.names.get("corcom"))
                .map(String::as_str),
            Some("Kommandant")
        );

        assert!(base_language(&LanguageTexts::new()).is_none());
    }

    #[test]
    fn a_file_that_is_not_json_names_nothing() {
        assert!(text_from_language_json("<html>404</html>").names.is_empty());
        let empty = text_from_language_json(r#"{"units":{}}"#);
        assert!(empty.names.is_empty());
        assert!(empty.descriptions.is_empty());
    }

    /// The unitdef is the game's own answer. This is only ever a fallback for
    /// a game that left the question blank.
    #[test]
    fn a_unit_that_names_itself_keeps_its_name() {
        let named = text_from_language_json(BAR_SHAPED).names;
        let mut units = vec![unit("corcom", Some("Commander"))];

        fill(&mut units, &named);

        assert_eq!(units[0].full_name.as_deref(), Some("Commander"));
    }

    #[test]
    fn a_unit_with_no_name_takes_the_one_the_file_holds() {
        let named = text_from_language_json(BAR_SHAPED).names;
        let mut units = vec![unit("corcom", None), unit("armsolar", None)];

        fill(&mut units, &named);

        assert_eq!(units[0].full_name.as_deref(), Some("Cortex Commander"));
        // Absent from the file, so it stays a def key rather than an invention.
        assert_eq!(units[1].full_name, None);
    }

    /// The file's keys are lowercased on the way in ("CorAP" in BAR's own
    /// English file), and a def key that is not lowercase still has to find
    /// them. `game::render` reads its unit list straight out of the def table
    /// without lowercasing, so this is its case rather than a hypothetical.
    #[test]
    fn a_def_key_finds_its_name_whatever_its_case() {
        let named = text_from_language_json(BAR_SHAPED).names;
        let mut units = vec![unit("CorAP", None)];

        fill(&mut units, &named);

        assert_eq!(units[0].full_name.as_deref(), Some("Aircraft Plant"));
    }

    /// Beyond All Reason's commander variants name themselves nowhere and point
    /// `customparams.i18nfromunit` at the commander they are made from, which is
    /// the only entry the file holds for them (issue #2686).
    #[test]
    fn a_unit_that_borrows_a_name_is_looked_up_under_the_unit_it_borrows_from() {
        let named = text_from_language_json(BAR_SHAPED).names;
        let mut units = vec![borrowing("corcomcon", "corcom")];

        fill(&mut units, &named);

        assert_eq!(units[0].full_name.as_deref(), Some("Cortex Commander"));
    }

    /// The def is still the game's own answer. A game like Balanced
    /// Annihilation, which names its units in the def, is not touched by any of
    /// this, redirect or no redirect.
    #[test]
    fn a_name_in_the_def_survives_a_redirect() {
        let named = text_from_language_json(BAR_SHAPED).names;
        let mut units = vec![UnitDatasetEntry {
            name_from: Some("corcom".into()),
            ..unit("corcomcon", Some("Cortex Commander Decoy"))
        }];

        fill(&mut units, &named);

        assert_eq!(
            units[0].full_name.as_deref(),
            Some("Cortex Commander Decoy")
        );
    }

    /// One hop, the same as the game: a redirect names a unit, and the name it
    /// asks for is whatever the file holds under that unit's key.
    #[test]
    fn a_redirect_at_a_unit_the_file_does_not_name_stays_a_def_key() {
        let named = text_from_language_json(BAR_SHAPED).names;
        let mut units = vec![borrowing("dummycom", "random")];

        fill(&mut units, &named);

        assert_eq!(units[0].full_name, None);
    }

    /// Both readers reach `fill_missing_names` through their own entry type, so
    /// the tests above drive it the way `dataset::render` does, redirect and all.
    fn fill(units: &mut [UnitDatasetEntry], named: &BTreeMap<String, String>) {
        fill_missing_names(
            units.iter_mut().map(|u| {
                let key = u.name_from.as_deref().unwrap_or(u.name.as_str());
                (key, &mut u.full_name)
            }),
            named,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dataset(units: usize, checksum: Option<&str>, errors: &[&str]) -> UnitDatasetOutput {
        UnitDatasetOutput {
            units: (0..units)
                .map(|i| UnitDatasetEntry {
                    name: format!("u{i}"),
                    ..Default::default()
                })
                .collect(),
            checksum: checksum.map(str::to_string),
            errors: errors.iter().map(|e| (*e).to_string()).collect(),
        }
    }

    #[test]
    fn caches_a_read_that_answered() {
        assert!(worth_caching(&dataset(40, Some("124c667d"), &[])));
    }

    /// The one that made a game look empty for good. Unitsync still answers
    /// `GetArchiveChecksum` for an archive it could not mount, so a read whose
    /// `Init` failed outright carries a checksum and used to be cached.
    #[test]
    fn refuses_a_read_that_failed_outright() {
        assert!(!worth_caching(&dataset(
            0,
            Some("124c667d"),
            &["unitsync Init returned 0 (failure)"]
        )));
    }

    /// Games report harmless diagnostics through the same list, and refusing
    /// those would make every read of those games slow for ever. A read that
    /// came back with units came back with units.
    #[test]
    fn caches_a_read_that_worked_and_grumbled() {
        assert!(worth_caching(&dataset(
            40,
            Some("124c667d"),
            &["GetModOptionCount returned nothing"]
        )));
    }

    /// A game that genuinely ships none says so without complaining, and the
    /// sweep already treats it as a skip rather than as facts.
    #[test]
    fn caches_a_game_that_really_has_no_units() {
        assert!(worth_caching(&dataset(0, Some("124c667d"), &[])));
    }

    /// The guard that was already there, for a game whose checksum could not be
    /// worked out at all.
    #[test]
    fn refuses_a_read_with_no_checksum() {
        assert!(!worth_caching(&dataset(40, None, &[])));
    }

    #[test]
    fn parses_tab_separated_dataset_units() {
        let units = parse_dataset_units(
            "armcom\tArmada Commander\tarmsolar,armwin\t1\tARMCOM\ncore\tcore\t\t0\n\tskip\tx\t1\nlone\t\tarmcom\t0",
        );
        // Three usable rows: the empty-name row is dropped.
        assert_eq!(units.len(), 3);
        assert_eq!(units[0].name, "armcom");
        assert_eq!(units[0].full_name.as_deref(), Some("Armada Commander"));
        assert_eq!(units[0].build_options, vec!["armsolar", "armwin"]);
        assert!(units[0].mobile);
        assert_eq!(units[0].object_name.as_deref(), Some("ARMCOM"));
        // Full name equal to the internal name collapses to None; empty options.
        assert_eq!(units[1].name, "core");
        assert_eq!(units[1].full_name, None);
        assert!(units[1].build_options.is_empty());
        assert!(!units[1].mobile);
        assert_eq!(units[1].object_name, None);
        // Missing full name is None; a single build option parses.
        assert_eq!(units[2].name, "lone");
        assert_eq!(units[2].full_name, None);
        assert_eq!(units[2].build_options, vec!["armcom"]);
        assert!(!units[2].mobile);
    }

    #[test]
    fn missing_mobile_field_defaults_to_false() {
        // Older lines without the 4th field parse as static (mobile = false).
        let units = parse_dataset_units("armsolar\tSolar\t");
        assert_eq!(units.len(), 1);
        assert!(!units[0].mobile);
    }

    #[test]
    fn reads_a_rectangular_footprint() {
        let units = parse_dataset_units("armlab\tLab\t\t0\tARMLAB\t5\t6");
        assert_eq!(units[0].footprint_x, 5);
        assert_eq!(units[0].footprint_z, 6);
    }

    #[test]
    fn missing_footprint_fields_default_to_one_square() {
        // Older lines stop after the model name. The engine floors a footprint at
        // one square, so that is what a line with nothing to say parses as, not a
        // building of no size.
        let units = parse_dataset_units("armsolar\tSolar\t\t0\tARMSOLAR");
        assert_eq!(units[0].footprint_x, 1);
        assert_eq!(units[0].footprint_z, 1);
    }

    #[test]
    fn a_footprint_of_nothing_is_one_square() {
        // The engine takes max(1, footprintX), so a def declaring 0 stands on a
        // square all the same.
        let units = parse_dataset_units("odd\tOdd\t\t0\t\t0\tx");
        assert_eq!(units[0].footprint_x, 1);
        assert_eq!(units[0].footprint_z, 1);
    }

    #[test]
    fn reads_the_slope_a_building_tolerates() {
        let units = parse_dataset_units("armsolar\tSolar\t\t0\tARMSOLAR\t2\t2\t10.0000\t0");
        assert_eq!(units[0].max_slope, Some(10.0));
        assert!(!units[0].float_on_water);
    }

    #[test]
    fn reads_a_floating_building() {
        let units = parse_dataset_units("armfsolar\tFloating Solar\t\t0\t\t2\t2\t20.0000\t1");
        assert!(units[0].float_on_water);
    }

    #[test]
    fn a_line_without_a_slope_claims_none() {
        // The distinction the whole terrain check rests on. An older line stops
        // after the footprint and is saying nothing, which must not read as the
        // engine's default of zero degrees, meaning flat ground only.
        let units = parse_dataset_units("armsolar\tSolar\t\t0\tARMSOLAR\t2\t2");
        assert_eq!(units[0].max_slope, None);
        let flat = parse_dataset_units("armsolar\tSolar\t\t0\tARMSOLAR\t2\t2\t0.0000\t0");
        assert_eq!(flat[0].max_slope, Some(0.0));
    }

    #[test]
    fn an_unreadable_slope_claims_none() {
        let units = parse_dataset_units("odd\tOdd\t\t0\t\t1\t1\tsteep\t0");
        assert_eq!(units[0].max_slope, None);
    }

    #[test]
    fn a_slope_outside_the_engines_range_is_clamped() {
        // The engine clamps `maxSlope` to 0..89 before it reaches the tangent,
        // which is what keeps the tolerance finite.
        let units = parse_dataset_units("wall\tWall\t\t0\t\t1\t1\t-5.0000\t0");
        assert_eq!(units[0].max_slope, Some(0.0));
        let steep = parse_dataset_units("wall\tWall\t\t0\t\t1\t1\t120.0000\t0");
        assert_eq!(steep[0].max_slope, Some(89.0));
    }

    #[test]
    fn reads_the_water_a_building_needs() {
        let units = parse_dataset_units(
            "armfsolar\tFloating Solar\t\t0\t\t2\t2\t20.0000\t1\t2.0000\t100.0000\t5.0000",
        );
        assert_eq!(units[0].min_water_depth, Some(2.0));
        assert_eq!(units[0].max_water_depth, Some(100.0));
        assert_eq!(units[0].waterline, Some(5.0));
    }

    #[test]
    fn a_line_without_water_fields_claims_none() {
        // Same reasoning as the slope. The engine's own defaults are a band so
        // wide it refuses nothing, and a line that predates the fields is not
        // claiming that band, it is claiming nothing.
        let units = parse_dataset_units("armsolar\tSolar\t\t0\tARMSOLAR\t2\t2\t10.0000\t0");
        assert_eq!(units[0].min_water_depth, None);
        assert_eq!(units[0].max_water_depth, None);
        assert_eq!(units[0].waterline, None);
    }

    #[test]
    fn a_land_building_keeps_its_negative_min_water_depth() {
        // The engine's default `minWaterDepth` is -10e6, so the sign has to
        // survive the round trip or every building would be required to be in
        // the sea.
        let units =
            parse_dataset_units("armsolar\tSolar\t\t0\t\t2\t2\t10.0000\t0\t-10000000\t0.0000\t0");
        assert_eq!(units[0].min_water_depth, Some(-10_000_000.0));
        assert_eq!(units[0].max_water_depth, Some(0.0));
    }

    #[test]
    fn an_unreadable_water_depth_claims_none() {
        let units = parse_dataset_units("odd\tOdd\t\t0\t\t1\t1\t0.0000\t0\tdeep\tdeeper\twet");
        assert_eq!(units[0].min_water_depth, None);
        assert_eq!(units[0].max_water_depth, None);
        assert_eq!(units[0].waterline, None);
    }

    /// The game's own unit dataset script, whole: the two halves with nothing
    /// between them.
    fn whole_script() -> String {
        format!("{UNIT_DATASET_SHIM_HEAD}{UNIT_DATASET_SHIM_TAIL}")
    }

    #[test]
    fn shim_script_reads_buildoptions_and_returns_result() {
        #[allow(non_snake_case)]
        let UNIT_DATASET_SHIM_SCRIPT = whole_script();
        assert!(UNIT_DATASET_SHIM_SCRIPT.contains("VFS.Include"));
        assert!(UNIT_DATASET_SHIM_SCRIPT.contains("buildoptions"));
        assert!(UNIT_DATASET_SHIM_SCRIPT.contains("speed_of"));
        assert!(UNIT_DATASET_SHIM_SCRIPT.contains("objectname"));
        assert!(UNIT_DATASET_SHIM_SCRIPT.contains("footprintx"));
        assert!(UNIT_DATASET_SHIM_SCRIPT.contains("footprintz"));
        assert!(UNIT_DATASET_SHIM_SCRIPT.contains("maxslope"));
        assert!(UNIT_DATASET_SHIM_SCRIPT.contains("waterline"));
        assert!(UNIT_DATASET_SHIM_SCRIPT.contains("minwaterdepth"));
        assert!(UNIT_DATASET_SHIM_SCRIPT.contains("maxwaterdepth"));
        assert!(UNIT_DATASET_SHIM_SCRIPT.contains("weapondefs"));
        assert!(UNIT_DATASET_SHIM_SCRIPT.contains("stats_of"));
        assert!(UNIT_DATASET_SHIM_SCRIPT.contains("i18nfromunit"));
        assert!(UNIT_DATASET_SHIM_SCRIPT.contains("return __cb_with_logged(__cb_chunk("));
    }

    /// The redirect rides the same tab-separated line as everything else, and a
    /// unit that declares none says so with an empty last column.
    #[test]
    fn reads_the_unit_a_def_borrows_its_name_from() {
        let units = parse_dataset_units(
            "corcomcon\t\t\t0\t\t1\t1\t0.0000\t0\t0\t0\t0\t{}\t[]\tcorcom\n\
             corcom\t\t\t0\t\t1\t1\t0.0000\t0\t0\t0\t0\t{}\t[]\t",
        );

        assert_eq!(units[0].name_from.as_deref(), Some("corcom"));
        assert_eq!(units[1].name_from, None);
    }

    /// A line written before the column existed borrows from nobody, the same
    /// as a unit that declares nothing.
    #[test]
    fn a_line_without_the_redirect_column_borrows_nothing() {
        let units = parse_dataset_units("armsolar\tSolar\t\t0\tARMSOLAR");
        assert_eq!(units[0].name_from, None);
    }

    /// A def pointing at itself, which BAR's `armscavengerbossv2` does, is not
    /// a redirect at all: the lookup it asks for is the one the unit would get
    /// anyway.
    #[test]
    fn a_def_that_points_at_itself_borrows_nothing() {
        let units =
            parse_dataset_units("corcom\t\t\t0\t\t1\t1\t0.0000\t0\t0\t0\t0\t{}\t[]\tcorcom");
        assert_eq!(units[0].name_from, None);
    }

    // ------------------------------------------------------------- stats column

    #[test]
    fn a_line_without_a_stats_column_carries_no_stats() {
        // The distinction the whole encyclopedia rests on. A line written before
        // the column existed says nothing about a unit's health, which must not
        // read as a unit with no health.
        let units = parse_dataset_units("armsolar\tSolar\t\t0\tARMSOLAR\t2\t2\t10.0000\t0");
        assert!(units[0].stats.is_empty());
    }

    #[test]
    fn a_stats_column_that_is_not_an_object_carries_no_stats() {
        let broken =
            parse_dataset_units("odd\tOdd\t\t0\t\t1\t1\t0.0000\t0\t0\t0\t0\t{not json at all");
        assert!(broken[0].stats.is_empty());
        let list = parse_dataset_units("odd\tOdd\t\t0\t\t1\t1\t0.0000\t0\t0\t0\t0\t[1,2,3]");
        assert!(list[0].stats.is_empty());
    }

    #[test]
    fn the_stats_column_is_read_as_the_object_the_shim_wrote() {
        let units = parse_dataset_units(
            "armcom\tCommander\t\t1\tARMCOM\t2\t2\t10.0000\t0\t0\t0\t0\t{\"health\":3000,\"weapons\":[{\"damage\":110}]}",
        );
        assert_eq!(units[0].stats["health"], serde_json::json!(3000));
        assert_eq!(
            units[0].stats["weapons"],
            serde_json::json!([{ "damage": 110 }])
        );
    }

    // ------------------------------------------------- extraction, in real Lua

    /// Run the unit dataset script over a fixture `defs` table, and
    /// optionally one morph config mounted at `path`, in stock Lua 5.1.
    ///
    /// `VFS.Include` answers by path and raises on anything else, the way the
    /// real one does: the shim asks for two config paths that most games do
    /// not have, and a stub that answered every path would hide a missing
    /// `pcall`.
    fn extract_with_config(defs_lua: &str, path: &str, config_lua: &str) -> Vec<UnitDatasetEntry> {
        let lua = mlua::Lua::new();
        let script = format!(
            "VFS = {{ Include = function(name)\n\
               if name == 'gamedata/defs.lua' then return {defs_lua} end\n\
               if name == '{path}' then return {config_lua} end\n\
               error(\"Include() file missing '\" .. name .. \"'\")\n\
             end }}\n\
             __cb_chunk = function(s) return s end\n\
             __cb_with_logged = function(out) return out end\n\
             return (function()\n{}\nend)()",
            whole_script()
        );
        let raw: String = lua
            .load(script)
            .eval()
            .expect("the shim script did not run");
        parse_dataset_units(&raw)
    }

    /// Run the read for one match over a `gamedata/defs.lua` body, in stock
    /// Lua 5.1: the match's prelude, the worker's own stand-in, and the two
    /// halves of the script with the engine's refusals between them. `Spring`
    /// starts empty, as it is for everything a match asks about under
    /// unitsync.
    fn extract_for_match(
        defs_body: &str,
        setup: &MatchSetup,
        lua_ais: &[String],
    ) -> Vec<UnitDatasetEntry> {
        let lua = mlua::Lua::new();
        let script = format!(
            "Spring = {{}}\n\
             VFS = {{ Include = function(name)\n\
               if name == 'gamedata/defs.lua' then return (function()\n{defs_body}\nend)() end\n\
               error(\"Include() file missing '\" .. name .. \"'\")\n\
             end }}\n\
             __cb_chunk = function(s) return s end\n\
             __cb_with_logged = function(out) return out end\n\
             return (function()\n{}{}{UNIT_DATASET_SHIM_HEAD}{ENGINE_KEEPS}{UNIT_DATASET_SHIM_TAIL}\nend)()",
            setup.prelude(lua_ais),
            crate::lua::DEFS_ENV_SHIM,
        );
        let raw: String = lua
            .load(script)
            .eval()
            .expect("the match script did not run");
        parse_dataset_units(&raw)
    }

    /// A game that adds a unit for a mod option and another for a kind of AI
    /// team, and ships one definition the engine refuses.
    const A_GAME_THAT_READS_ITS_MATCH: &str = r#"
      local units = {
        armcom = { name = 'Commander', canmove = true, speed = 30, movementclass = 'kbot' },
        armboat = { name = 'Boat', canmove = true, speed = 30, movementclass = 'smallboat' },
        armsolar = { name = 'Solar' },
      }
      if Spring.GetModOptions().unit_pack == '1' then
        units.armextra = { name = 'Extra' }
      end
      for _, team in ipairs(Spring.GetTeamList()) do
        local ai = Spring.GetTeamLuaAI(team)
        if ai and ai:find('Raptors') then units.raptor = { name = 'Raptor' } end
      end
      return { unitdefs = units, movedefs = { { name = 'KBOT' } } }
    "#;

    fn names(units: &[UnitDatasetEntry]) -> Vec<&str> {
        units.iter().map(|u| u.name.as_str()).collect()
    }

    /// The empty setup changes what the game sees in nothing, and still
    /// leaves out the definition the engine would refuse.
    #[test]
    fn the_empty_setup_drops_only_what_the_engine_refuses() {
        let units = extract_for_match(A_GAME_THAT_READS_ITS_MATCH, &MatchSetup::default(), &[]);
        assert_eq!(names(&units), ["armcom", "armsolar"]);
    }

    #[test]
    fn a_matchs_mod_option_reaches_the_games_definitions() {
        let setup = MatchSetup {
            mod_options: [("unit_pack".to_string(), "1".to_string())].into(),
            ..Default::default()
        };
        let units = extract_for_match(A_GAME_THAT_READS_ITS_MATCH, &setup, &[]);
        assert_eq!(names(&units), ["armcom", "armextra", "armsolar"]);
    }

    /// An AI is a Lua AI only when the game's own list names it, which is the
    /// engine's rule, so the same script seat adds the unit in one game and
    /// not in another.
    #[test]
    fn a_lua_ai_team_reaches_the_games_definitions() {
        let setup: MatchSetup =
            serde_json::from_str(include_str!("../tests/fixtures/match_setup.json")).unwrap();
        let listed = extract_for_match(
            A_GAME_THAT_READS_ITS_MATCH,
            &setup,
            &["RaptorsAI".to_string()],
        );
        assert_eq!(names(&listed), ["armcom", "armsolar", "raptor"]);
        let unlisted = extract_for_match(A_GAME_THAT_READS_ITS_MATCH, &setup, &[]);
        assert_eq!(names(&unlisted), ["armcom", "armsolar"]);
    }

    /// What `math.random` gives once a read's script has run as far as the end
    /// of the shim, with `prelude` ahead of it, in a parser whose own
    /// `math.random` returns no value, as unitsync's does (#4929). The last
    /// answer indexes a table with a draw the way Beyond All Reason's
    /// `lootboxnano` script does.
    fn draws_after(prelude: &str) -> String {
        let lua = mlua::Lua::new();
        let script = format!(
            "math.random = function() end\n\
             Spring = {{}}\n\
             return (function()\n{prelude}{}\n\
             local models = {{ 'one', 'two' }}\n\
             return table.concat({{ tostring(math.random()), tostring(math.random(6)),\n\
               tostring(math.random(3, 9)), models[math.random(1, #models)] }}, ',')\n\
             end)()",
            crate::lua::DEFS_ENV_SHIM,
        );
        lua.load(script)
            .eval()
            .expect("the draw script did not run")
    }

    /// The game's own read has no prelude and a match's read has one, and both
    /// run the same shim, so a definition script that draws a number gets the
    /// same answer in each. A copy kept in only one of them is what let the unit
    /// pages lose the 36 `lootboxnano` units while a replay's list kept them.
    #[test]
    fn the_games_own_read_and_a_match_read_draw_the_same_number() {
        let own = draws_after("");
        assert_eq!(own, "0,1,3,one");

        let setup: MatchSetup =
            serde_json::from_str(include_str!("../tests/fixtures/match_setup.json")).unwrap();
        assert_eq!(draws_after(&MatchSetup::default().prelude(&[])), own);
        assert_eq!(draws_after(&setup.prelude(&[])), own);
    }

    /// The game's own unit script over a `gamedata/defs.lua` body, in stock Lua
    /// 5.1 with the real chunking, and the three things a read hands back: the
    /// unit list, the errors the definition scripts logged and the failure, when
    /// there is one.
    fn read_logging(defs_body: &str) -> (Vec<UnitDatasetEntry>, Vec<String>, Option<String>) {
        let lua = mlua::Lua::new();
        let script = format!(
            "Spring = {{ Log = function() end }}\n\
             LOG = {{ WARNING = 40, ERROR = 50 }}\n\
             VFS = {{ Include = function(name)\n\
               if name == 'gamedata/defs.lua' then return (function()\n{defs_body}\nend)() end\n\
               error(\"Include() file missing '\" .. name .. \"'\")\n\
             end }}\n\
             return (function()\n{}{}{UNIT_DATASET_SHIM_HEAD}{UNIT_DATASET_SHIM_TAIL}\nend)()",
            crate::lua::CHUNKED_RESULT,
            crate::lua::DEFS_ENV_SHIM,
        );
        let table: mlua::Table = lua
            .load(script)
            .eval()
            .expect("the unit list script did not run");
        let piece = |prefix: &str| -> String {
            let count: usize = table
                .get::<String>(format!("{prefix}Chunks"))
                .map(|n| n.parse().unwrap())
                .unwrap_or(0);
            (1..=count)
                .map(|i| table.get::<String>(format!("{prefix}{i}")).unwrap())
                .collect()
        };
        let units = parse_dataset_units(&piece("result"));
        let logged = piece("logged").lines().map(str::to_string).collect();
        (
            units,
            logged,
            table.get::<Option<String>>("__error").unwrap(),
        )
    }

    /// Beyond All Reason loads each unit file in a `pcall`, logs the failure at
    /// error level and goes on without that file's units (#4926). The list that
    /// comes back is the other units, and the reason is what it says.
    #[test]
    fn a_definition_script_that_fails_leaves_its_reason_with_the_list() {
        let (units, logged, error) = read_logging(
            "Spring.Log('unitdefs', LOG.ERROR, 'Error loading units/lootbox.lua: boom')\n\
             Spring.Log('unitdefs', LOG.WARNING, 'a warning is not an error')\n\
             return { unitdefs = { armcom = { name = 'Commander' } } }",
        );
        assert_eq!(names(&units), ["armcom"]);
        assert_eq!(
            logged,
            ["a definitions script logged an error: [unitdefs] Error loading units/lootbox.lua: boom"]
        );
        assert_eq!(error, None);
    }

    #[test]
    fn a_read_where_nothing_fails_logs_nothing() {
        let (units, logged, _) =
            read_logging("return { unitdefs = { armcom = { name = 'Commander' } } }");
        assert_eq!(names(&units), ["armcom"]);
        assert!(logged.is_empty());
    }

    /// When `defs.lua` itself raises there is no list at all, and the errors
    /// logged on the way there are still sent.
    #[test]
    fn a_read_that_fails_still_sends_what_was_logged_before_it() {
        let (units, logged, error) = read_logging(
            "Spring.Log('unitdefs', LOG.ERROR, 'before the end')\n\
             error('defs.lua raised')",
        );
        assert!(units.is_empty());
        assert_eq!(
            logged,
            ["a definitions script logged an error: [unitdefs] before the end"]
        );
        assert!(error.unwrap().contains("defs.lua raised"));
    }

    /// The unit list read for one match's setup against the list the engine
    /// built for that match, id by id and name by name.
    ///
    /// The engine's list is the replay logger's `unit_def` lines, which the
    /// content plugin's `a_scratch_match_records_its_setup_and_the_engines_unit_list`
    /// writes beside the setup it read back out of the recorded replay. Reads
    /// what to compare from the environment and does nothing without it:
    ///
    /// - `COILBOX_UNITLIST_LIB`: `libunitsync` in a copy of the engine the
    ///   match ran on. Unitsync is told to read no folder but that copy and
    ///   the one below.
    /// - `COILBOX_UNITLIST_DATA_DIR`: a scratch content folder holding the
    ///   game. Unitsync may write its archive cache there.
    /// - `COILBOX_UNITLIST_ARCHIVE`: the game's archive, as unitsync names it.
    /// - `COILBOX_UNITLIST_SETUP`: the match's setup, as JSON.
    /// - `COILBOX_UNITLIST_ENGINE_LIST`: the logger's lines.
    /// - `COILBOX_UNITLIST_REFUSED`: for a game the engine cannot load far
    ///   enough to run the logger, in place of the logger's lines: the engine's
    ///   own log of the run. Every definition it names in a line
    ///   `Couldn't find a MoveClass named ... (used in UnitDef: ...)` must be
    ///   left out of the list, and nothing else may be.
    /// - `COILBOX_UNITLIST_LUA`: a copy of `match_unit_list.lua` to run in
    ///   place of the one compiled in, for proving the comparison notices a
    ///   rule that is wrong. The test is then expected to fail.
    /// - `COILBOX_UNITLIST_EXPECT`: `shared` when the match's list must be
    ///   kept as a pointer to the game's own dataset, `own` when it must not.
    #[test]
    #[ignore = "needs an engine copy, a game, and the engine's own unit list for one match"]
    fn the_list_read_for_a_match_is_the_engines() {
        let var = |name: &str| std::env::var(name).ok().filter(|v| !v.is_empty());
        let truth = var("COILBOX_UNITLIST_ENGINE_LIST").or(var("COILBOX_UNITLIST_REFUSED"));
        let (Some(lib), Some(data_dir), Some(archive), Some(setup), Some(_)) = (
            var("COILBOX_UNITLIST_LIB"),
            var("COILBOX_UNITLIST_DATA_DIR"),
            var("COILBOX_UNITLIST_ARCHIVE"),
            var("COILBOX_UNITLIST_SETUP"),
            truth,
        ) else {
            eprintln!(
                "did nothing: set COILBOX_UNITLIST_LIB, COILBOX_UNITLIST_DATA_DIR, \
                 COILBOX_UNITLIST_ARCHIVE, COILBOX_UNITLIST_SETUP and one of \
                 COILBOX_UNITLIST_ENGINE_LIST and COILBOX_UNITLIST_REFUSED to run it"
            );
            return;
        };
        let setup: MatchSetup =
            serde_json::from_str(&std::fs::read_to_string(&setup).expect("the setup"))
                .expect("the setup as JSON");
        // The engine's list: each line's id and name, in id order.
        let mut engine: Vec<(u64, String)> = var("COILBOX_UNITLIST_ENGINE_LIST")
            .map(|file| std::fs::read_to_string(file).expect("the engine's list"))
            .unwrap_or_default()
            .lines()
            .filter_map(|line| serde_json::from_str::<Value>(line).ok())
            .filter(|line| line["kind"] == "unit_def")
            .map(|line| {
                (
                    line["id"].as_u64().expect("an id"),
                    line["name"].as_str().expect("a name").to_string(),
                )
            })
            .collect();
        engine.sort();
        for (index, (id, _)) in engine.iter().enumerate() {
            assert_eq!(*id, index as u64 + 1, "the engine's ids have a gap");
        }
        // The definitions the engine's log says it refused.
        let refused: Option<std::collections::BTreeSet<String>> = var("COILBOX_UNITLIST_REFUSED")
            .map(|file| {
                std::fs::read_to_string(file)
                    .expect("the engine's log")
                    .lines()
                    .filter(|line| line.contains("Couldn't find a MoveClass named"))
                    .filter_map(|line| {
                        let name = line.split("(used in UnitDef: ").nth(1)?;
                        Some(name.trim_end().trim_end_matches(')').to_string())
                    })
                    .collect()
            });
        assert!(
            !engine.is_empty() || refused.is_some(),
            "the engine's list holds no unit_def line"
        );

        // Unitsync reads the engine copy and the scratch content folder and
        // nothing else.
        let engine_dir = Path::new(&lib).parent().expect("the engine's folder");
        std::env::set_var("SPRING_ISOLATED", engine_dir);
        std::env::remove_var("COILBOX_EXTRA_DATADIRS");
        crate::enter_engine(&lib, &data_dir);

        let us = unsafe { Unitsync::load(Path::new(&lib)) }.expect("unitsync");
        us.init_game(&archive);
        assert!(us.add_all_archives(&archive), "the game did not mount");
        let _ = us.drain_errors();
        let facts = match_facts(&us);
        let reduced = setup.reduced(&facts);
        let prelude = match var("COILBOX_UNITLIST_LUA") {
            Some(file) => reduced.prelude_with(
                &facts.lua_ais,
                &std::fs::read_to_string(file).expect("the Lua to run"),
            ),
            None => reduced.prelude(&facts.lua_ais),
        };
        let prelude = format!("{ONE_MATCH_READ}{prelude}");
        let own = read_mounted(&us, &archive, None, Vec::new());
        let read = read_mounted(&us, &archive, Some(&prelude), Vec::new());
        us.remove_all_archives();

        if let Some(refused) = refused {
            let kept: std::collections::BTreeSet<&str> =
                read.units.iter().map(|u| u.name.as_str()).collect();
            let left_out: std::collections::BTreeSet<String> = own
                .units
                .iter()
                .filter(|u| !kept.contains(u.name.as_str()))
                .map(|u| u.name.clone())
                .collect();
            eprintln!(
                "the engine's log refuses {} definitions, the read leaves out {} of the \
                 game's {}, and {} are in both",
                refused.len(),
                left_out.len(),
                own.units.len(),
                refused.intersection(&left_out).count(),
            );
            assert!(!refused.is_empty(), "the engine's log refuses nothing");
            assert_eq!(left_out, refused);
            assert_eq!(read.units.len() + refused.len(), own.units.len());
            us.uninit();
            std::mem::forget(us);
            return;
        }

        let matches = engine
            .iter()
            .zip(&read.units)
            .filter(|((_, name), unit)| *name == unit.name)
            .count();
        let own_matches = engine
            .iter()
            .zip(&own.units)
            .filter(|((_, name), unit)| *name == unit.name)
            .count();
        eprintln!(
            "engine {} definitions, read for the match {} ({} equal by id and name, {} not), \
             the game's own dataset {} ({} equal), setup {}, errors {:?}",
            engine.len(),
            read.units.len(),
            matches,
            engine.len().max(read.units.len()) - matches,
            own.units.len(),
            own_matches,
            if reduced == MatchSetup::default() {
                "read as the empty one"
            } else {
                "read whole"
            },
            read.errors,
        );
        if let Some(((id, name), unit)) = engine
            .iter()
            .zip(&read.units)
            .find(|((_, name), unit)| *name != unit.name)
        {
            eprintln!(
                "first difference: id {id} is {name} in the engine and {} here",
                unit.name
            );
        }
        assert_eq!(read.units.len(), engine.len(), "the lists differ in length");
        assert_eq!(matches, engine.len(), "the lists differ");

        // The same answer through the cache, twice, and what was kept for it.
        if var("COILBOX_UNITLIST_LUA").is_none() {
            let cache =
                std::env::temp_dir().join(format!("coilbox-unitlist-test-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&cache);
            let first = resolve_for_match(&us, &archive, &setup, Some(&cache));
            let files = std::fs::read_dir(&cache).unwrap().count();
            let second = resolve_for_match(&us, &archive, &setup, Some(&cache));
            assert!(same_units(&first, &read) && same_units(&second, &read));
            assert_eq!(
                std::fs::read_dir(&cache).unwrap().count(),
                files,
                "the second read wrote to the cache, so it was not answered from it"
            );
            let stamp = infocache::archive_stamp(&us, &archive).expect("the archive's stamp");
            let key = cachekey::match_list_key(&stamp, &reduced.canonical());
            let entry: MatchListEntry<Value> =
                infocache::read(&cache, &key).expect("an entry for the setup");
            let _ = std::fs::remove_dir_all(&cache);
            let shared = entry == MatchListEntry::SameAsDefault;
            eprintln!(
                "kept as {}",
                if shared {
                    "a pointer to the game's own dataset"
                } else {
                    "a list of its own"
                }
            );
            match var("COILBOX_UNITLIST_EXPECT").as_deref() {
                Some("shared") => assert!(shared, "the match's list was kept apart"),
                Some("own") => assert!(!shared, "the match's list was kept as the game's own"),
                _ => {}
            }
        }
        us.uninit();
        // Dropping the library here ended the test's process with a SIGSEGV
        // on macOS, after everything above had passed, so it is left loaded.
        std::mem::forget(us);
    }

    /// This is the extraction end to end rather than the parser on its own: the
    /// shim is where a stat is turned into a number or dropped, and a Lua `or 0`
    /// slipped into it would quietly turn every absent field into a claim of
    /// zero without any line-parsing test noticing.
    fn extract(defs_lua: &str) -> Vec<UnitDatasetEntry> {
        extract_with_config(defs_lua, "", "nil")
    }

    /// A commander whose two stages live in the config shape Metal Factions,
    /// SplinterFaction and Zero-K's own generated half all write: a list of
    /// entries per source unit.
    const A_MORPH_CONFIG: &str = r#"{
      fedcommander = {
        {
          into = 'fedcommander_up1',
          time = 3,
          research = 150,
          require = 'tech1',
          cmdname = 'Tech 1 Upgrade',
        },
      },
    }"#;

    /// The shape Spring 1944 writes: one entry per source unit, not a list.
    const A_SINGLE_MORPH_CONFIG: &str = r#"{
      swepontoontruck = { into = 'sweboatyard', time = 5, metal = 0 },
    }"#;

    const TWO_COMMANDERS: &str = r#"{
      unitdefs = {
        fedcommander = { name = 'Commander' },
        fedcommander_up1 = { name = 'Commander Tech 1' },
      },
    }"#;

    #[test]
    fn a_morph_config_names_what_a_unit_turns_into() {
        let units = extract_with_config(
            TWO_COMMANDERS,
            "luarules/configs/morph_defs.lua",
            A_MORPH_CONFIG,
        );
        let com = units.iter().find(|u| u.name == "fedcommander").unwrap();
        assert_eq!(com.morph_targets.len(), 1);
        assert_eq!(
            com.morph_targets[0]["into"],
            serde_json::json!("fedcommander_up1")
        );
    }

    #[test]
    fn a_morph_carries_the_conditions_the_game_wrote() {
        let units = extract_with_config(
            TWO_COMMANDERS,
            "luarules/configs/morph_defs.lua",
            A_MORPH_CONFIG,
        );
        let entry = &units
            .iter()
            .find(|u| u.name == "fedcommander")
            .unwrap()
            .morph_targets[0];
        assert_eq!(entry["research"], serde_json::json!(150));
        assert_eq!(entry["require"], serde_json::json!("tech1"));
        assert_eq!(entry["time"], serde_json::json!(3));
        assert_eq!(entry["cmdname"], serde_json::json!("Tech 1 Upgrade"));
    }

    #[test]
    fn a_config_that_writes_one_entry_rather_than_a_list_is_read_too() {
        let defs = r#"{
          unitdefs = {
            swepontoontruck = { name = 'Pontoon Truck' },
            sweboatyard = { name = 'Boatyard' },
          },
        }"#;
        let units = extract_with_config(
            defs,
            "luarules/configs/morph_defs.lua",
            A_SINGLE_MORPH_CONFIG,
        );
        let truck = units.iter().find(|u| u.name == "swepontoontruck").unwrap();
        assert_eq!(truck.morph_targets.len(), 1);
        assert_eq!(
            truck.morph_targets[0]["into"],
            serde_json::json!("sweboatyard")
        );
    }

    #[test]
    fn a_def_that_names_its_own_morph_in_customparams_is_read() {
        let defs = r#"{
          unitdefs = {
            armcom0 = {
              name = 'Commander',
              customparams = { morphto = 'ARMCOM1', morphtime = 10, level = 0 },
            },
            armcom1 = { name = 'Commander' },
          },
        }"#;
        let units = extract(defs);
        let com = units.iter().find(|u| u.name == "armcom0").unwrap();
        assert_eq!(com.morph_targets[0]["into"], serde_json::json!("armcom1"));
        assert_eq!(com.morph_targets[0]["morphtime"], serde_json::json!(10));
        assert_eq!(com.morph_targets[0]["level"], serde_json::json!(0));
    }

    #[test]
    fn a_def_that_lists_several_morphs_in_customparams_gets_all_of_them() {
        let defs = r#"{
          unitdefs = {
            factory = {
              name = 'Factory',
              customparams = {
                morphto_1 = 'gunyard',
                morphcost_1 = 250,
                morphto_2 = 'airyard',
                morphcost_2 = 400,
              },
            },
            gunyard = { name = 'Gun Yard' },
            airyard = { name = 'Air Yard' },
          },
        }"#;
        let units = extract(defs);
        let factory = units.iter().find(|u| u.name == "factory").unwrap();
        let into: Vec<&serde_json::Value> =
            factory.morph_targets.iter().map(|m| &m["into"]).collect();
        assert_eq!(
            into,
            vec![&serde_json::json!("airyard"), &serde_json::json!("gunyard")]
        );
    }

    /// Beyond All Reason's evolving commanders (issue #2152). The edge is read
    /// and marked, and the timer beside it stays out: 99999 is a placeholder
    /// `unitbasedefs/evocom.lua` replaces in any game that turns evolution on.
    #[test]
    fn a_def_that_evolves_names_its_next_stage_without_its_condition() {
        let defs = r#"{
          unitdefs = {
            armcomlvl2 = {
              name = 'Commander',
              customparams = {
                evolution_target = 'ARMCOMLVL3',
                evolution_condition = 'timer',
                evolution_timer = 99999,
                evolution_power_threshold = 22000,
              },
            },
            armcomlvl3 = { name = 'Commander' },
          },
        }"#;
        let units = extract(defs);
        let com = units.iter().find(|u| u.name == "armcomlvl2").unwrap();
        assert_eq!(com.morph_targets.len(), 1);
        assert_eq!(
            serde_json::Value::Object(com.morph_targets[0].clone()),
            serde_json::json!({ "into": "armcomlvl3", "evolves": true })
        );
    }

    #[test]
    fn a_unit_with_evolution_settings_and_no_target_evolves_nowhere() {
        let defs = r#"{
          unitdefs = {
            armdecomlvl2 = {
              name = 'Decoy',
              customparams = { evolution_condition = 'timer', evolution_timer = 99999 },
            },
          },
        }"#;
        assert!(extract(defs)[0].morph_targets.is_empty());
    }

    #[test]
    fn a_unit_that_both_morphs_and_evolves_into_one_target_has_one_edge() {
        let defs = r#"{
          unitdefs = {
            com = {
              name = 'Commander',
              customparams = { morphto = 'next', morphtime = 10, evolution_target = 'next' },
            },
            next = { name = 'Commander' },
          },
        }"#;
        let units = extract(defs);
        let com = units.iter().find(|u| u.name == "com").unwrap();
        assert_eq!(
            serde_json::Value::Object(com.morph_targets[0].clone()),
            serde_json::json!({ "into": "next", "morphtime": 10 })
        );
        assert_eq!(com.morph_targets.len(), 1);
    }

    #[test]
    fn a_unit_that_morphs_nowhere_claims_nothing() {
        let units = extract(TWO_COMMANDERS);
        assert!(units.iter().all(|u| u.morph_targets.is_empty()));
    }

    /// Tech Annihilation comments entries out of its build lists and leaves the
    /// numbered keys after them as they were. The engine keeps every numbered
    /// entry, so stopping at the first gap would hide most of a builder's menu.
    #[test]
    fn a_build_list_with_gaps_keeps_every_entry_after_them() {
        let defs = r#"{
          unitdefs = {
            armcom = {
              name = 'Commander',
              buildoptions = {
                [1] = 'armwin',
                [2] = 'armsolar',
                [4] = 'armgeo_mini',
                [6] = 'ARMMEX',
                [9] = 'armmstor',
                [10] = 7,
                label = 'armnotanoption',
              },
            },
          },
        }"#;
        let units = extract(defs);
        assert_eq!(
            units[0].build_options,
            vec!["armwin", "armsolar", "armgeo_mini", "armmex", "armmstor"]
        );
    }

    /// Voidborn writes `buildOptions` and `objectName`. The engine reads them
    /// whatever their case, so a lowercase-only read lost every build list and
    /// every model, leaving only the start units reachable.
    #[test]
    fn a_build_list_and_model_are_read_whatever_case_their_author_typed() {
        let units = extract(
            r#"{
              unitdefs = {
                ch_hierophant = {
                  objectName = 'ch_hierophant.s3o',
                  buildOptions = { 'ch_womb', 'CH_Siphon' },
                },
              },
            }"#,
        );
        assert_eq!(units[0].build_options, vec!["ch_womb", "ch_siphon"]);
        assert_eq!(units[0].object_name.as_deref(), Some("ch_hierophant.s3o"));
    }

    #[test]
    fn a_line_written_before_the_column_existed_claims_no_morphs() {
        let units = parse_dataset_units("armsolar\tSolar\t\t0\tARMSOLAR");
        assert!(units[0].morph_targets.is_empty());
    }

    #[test]
    fn a_morph_column_that_is_not_an_array_of_targets_is_dropped() {
        // A target with no `into` names nothing, and a column that is not an
        // array at all is a line this cannot read. Neither is an error: the
        // rest of the unit is still a unit.
        let units = parse_dataset_units(
            "armcom\tCommander\t\t1\tARMCOM\t2\t2\t0.0000\t0\t0\t0\t0\t{}\t[{\"time\":3},\"nonsense\"]",
        );
        assert!(units[0].morph_targets.is_empty());
    }

    /// One unit's stat as a number, or `None` when it does not carry one.
    fn stat(unit: &UnitDatasetEntry, key: &str) -> Option<f64> {
        unit.stats.get(key).and_then(Value::as_f64)
    }

    /// A modern def spelling every field, with one weapon.
    const A_MOBILE_UNIT: &str = r#"{
      unitdefs = {
        armflash = {
          name = 'Flash',
          health = 545,
          metalcost = 105,
          energycost = 1050,
          buildtime = 1500,
          sightdistance = 350,
          speed = 90,
          weapons = { { name = 'ARMFLASH_ARM_LASER' } },
        },
      },
      weapondefs = {
        ARMFLASH_ARM_LASER = {
          range = 230,
          reloadtime = 0.3,
          weapontype = 'LaserCannon',
          damage = { default = 32, vtol = 10 },
        },
      },
    }"#;

    #[test]
    fn a_mobile_unit_carries_the_stats_a_player_asks_for_first() {
        let units = extract(A_MOBILE_UNIT);

        assert_eq!(stat(&units[0], "health"), Some(545.0));
        assert_eq!(stat(&units[0], "metalCost"), Some(105.0));
        assert_eq!(stat(&units[0], "energyCost"), Some(1050.0));
        assert_eq!(stat(&units[0], "buildTime"), Some(1500.0));
        assert_eq!(stat(&units[0], "sightDistance"), Some(350.0));
        assert_eq!(stat(&units[0], "maxVelocity"), Some(90.0));
        assert!(units[0].mobile);
    }

    #[test]
    fn a_weapon_is_summarised_and_the_longest_range_is_the_units_reach() {
        let units = extract(A_MOBILE_UNIT);

        assert_eq!(
            units[0].stats["weapons"],
            serde_json::json!([{
                "damage": 32,
                "reload": 0.3,
                "range": 230,
                "projectile": "LaserCannon",
            }])
        );
        assert_eq!(stat(&units[0], "range"), Some(230.0));
    }

    /// A game that names every armour class and declares no default advertises
    /// its biggest number, which is the one a unit page shows.
    #[test]
    fn a_damage_table_with_no_default_reports_its_largest_shot() {
        let units = extract(
            r#"{
              unitdefs = {
                armham = { weapons = { { name = 'gun' } } },
              },
              weapondefs = {
                gun = { damage = { light = 60, heavy = 240, vtol = 15 } },
              },
            }"#,
        );

        assert_eq!(
            units[0].stats["weapons"],
            serde_json::json!([{ "damage": 240 }])
        );
    }

    /// A building declares no speed, and no speed must not read as a speed of
    /// zero: the two say different things about the game.
    #[test]
    fn a_static_building_carries_its_costs_and_no_speed() {
        let units = extract(
            r#"{
              unitdefs = {
                armsolar = {
                  name = 'Solar Collector',
                  health = 355,
                  metalcost = 155,
                  energycost = 0,
                  buildtime = 2600,
                  sightdistance = 273,
                },
              },
              weapondefs = {},
            }"#,
        );

        assert_eq!(stat(&units[0], "health"), Some(355.0));
        // Zero really is what the def says, so zero is what travels.
        assert_eq!(stat(&units[0], "energyCost"), Some(0.0));
        assert_eq!(stat(&units[0], "maxVelocity"), None);
        assert!(!units[0].stats.contains_key("maxVelocity"));
        assert!(!units[0].mobile);
    }

    #[test]
    fn a_weaponless_unit_carries_neither_weapons_nor_a_range() {
        let units = extract(
            r#"{
              unitdefs = {
                armmex = { name = 'Metal Extractor', health = 180, metalcost = 50 },
              },
              weapondefs = {},
            }"#,
        );

        assert!(!units[0].stats.contains_key("weapons"));
        assert!(!units[0].stats.contains_key("range"));
        assert_eq!(stat(&units[0], "health"), Some(180.0));
    }

    /// The case the whole "absent means absent" rule exists for. A def that
    /// declares two of the six fields reports two, not six with four zeroes in
    /// them, because a zero is a claim about the game.
    #[test]
    fn a_def_with_partial_stats_reports_only_what_it_declares() {
        let units = extract(
            r#"{
              unitdefs = {
                armodd = { name = 'Odd', health = 100, sightdistance = 200 },
              },
              weapondefs = {},
            }"#,
        );

        let mut keys: Vec<&String> = units[0].stats.keys().collect();
        keys.sort();
        assert_eq!(keys, vec!["health", "sightDistance"]);
    }

    /// The fields a classifier reads (issue #3848), under the engine's own keys.
    /// The radar jammer's radius is `radarDistanceJam` in a unitdef and there is
    /// no `jammerRadius`, and a flag arrives as a boolean, a number or a string.
    #[test]
    fn what_a_unit_makes_stores_and_senses_is_read_under_the_engines_keys() {
        let units = extract(
            r#"{
              unitdefs = {
                a = {
                  energymake = 25, metalmake = 1.5, makesmetal = 0.1, extractsmetal = 0.001,
                  windgenerator = 30, tidalgenerator = 20,
                  metalstorage = 100, energystorage = 200,
                  radardistance = 1800, sonardistance = 600, radardistancejam = 300,
                  sonardistancejam = 100, seismicdistance = 2000, transportcapacity = 8,
                  builder = true,
                },
              },
              weapondefs = {},
            }"#,
        );
        let s = &units[0].stats;

        assert_eq!(stat(&units[0], "energyMake"), Some(25.0));
        assert_eq!(stat(&units[0], "metalMake"), Some(1.5));
        assert_eq!(stat(&units[0], "makesMetal"), Some(0.1));
        assert_eq!(stat(&units[0], "extractsMetal"), Some(0.001));
        assert_eq!(stat(&units[0], "windGenerator"), Some(30.0));
        assert_eq!(stat(&units[0], "tidalGenerator"), Some(20.0));
        assert_eq!(stat(&units[0], "metalStorage"), Some(100.0));
        assert_eq!(stat(&units[0], "energyStorage"), Some(200.0));
        assert_eq!(stat(&units[0], "radarDistance"), Some(1800.0));
        assert_eq!(stat(&units[0], "sonarDistance"), Some(600.0));
        assert_eq!(stat(&units[0], "radarDistanceJam"), Some(300.0));
        assert_eq!(stat(&units[0], "sonarDistanceJam"), Some(100.0));
        assert_eq!(stat(&units[0], "seismicDistance"), Some(2000.0));
        assert_eq!(stat(&units[0], "transportCapacity"), Some(8.0));
        assert_eq!(s["builder"], serde_json::json!(true));
    }

    /// The flags a warpath's starting build list reads. `needGeo` is not a
    /// unitdef key: the engine sets it from a `g` or `j` in the yardmap, with a
    /// leading `h` marking a high resolution yardmap rather than a cell.
    #[test]
    fn flying_walls_and_geothermal_buildings_are_flagged() {
        let units = extract(
            r#"{
              unitdefs = {
                plane = { canfly = 1 },
                wall = { isfeature = 'true' },
                geo = { yardmap = 'oooo oGoo oooo' },
                hires = { yardmap = 'hoooo' },
                plain = { yardmap = 'oooo' },
              },
              weapondefs = {},
            }"#,
        );
        let by = |name: &str| {
            &units
                .iter()
                .find(|u| u.name == name)
                .expect("unit present")
                .stats
        };

        assert_eq!(by("plane")["canFly"], serde_json::json!(true));
        assert_eq!(by("wall")["isFeature"], serde_json::json!(true));
        assert_eq!(by("geo")["needGeo"], serde_json::json!(true));
        assert_eq!(by("hires")["needGeo"], serde_json::json!(false));
        assert_eq!(by("plain")["needGeo"], serde_json::json!(false));
        assert!(!by("plane").contains_key("needGeo"));
    }

    /// Zero-K's unitdefs_post moves a unit's income into customparams and
    /// zeroes the engine's keys, so the dataset reads it from there.
    #[test]
    fn zero_k_income_is_read_from_customparams() {
        let units = extract(
            r#"{
              unitdefs = {
                solar = { energymake = 0, customParams = { income_energy = 2 } },
                mex = { customparams = { metal_extractor_mult = '1', income_metal = 0.5 } },
              },
              weapondefs = {},
            }"#,
        );
        let by = |name: &str| units.iter().find(|u| u.name == name).expect("unit present");

        assert_eq!(stat(by("solar"), "incomeEnergy"), Some(2.0));
        assert_eq!(stat(by("mex"), "metalExtractorMult"), Some(1.0));
        assert_eq!(stat(by("mex"), "incomeMetal"), Some(0.5));
        assert_eq!(stat(by("solar"), "metalExtractorMult"), None);
    }

    /// A negative upkeep is income in the engine, so it travels as written
    /// rather than being clamped or folded into a make. `energyUse` is the
    /// engine's older spelling of the same key.
    #[test]
    fn an_upkeep_keeps_its_sign_and_its_older_spelling() {
        let units = extract(
            r#"{
              unitdefs = {
                a = { energyupkeep = -20, metaluse = 3 },
                b = { energyuse = -5 },
              },
              weapondefs = {},
            }"#,
        );

        assert_eq!(stat(&units[0], "energyUpkeep"), Some(-20.0));
        assert_eq!(stat(&units[0], "metalUpkeep"), Some(3.0));
        assert_eq!(stat(&units[1], "energyUpkeep"), Some(-5.0));
    }

    /// A flag the def writes as false is a claim and travels as false. One it
    /// does not write is absent, and a string is read the way the engine reads it.
    #[test]
    fn a_flag_is_false_when_declared_false_and_absent_when_not_declared() {
        let units = extract(
            r#"{
              unitdefs = {
                a = { builder = false },
                b = { name = 'B' },
                c = { builder = 'true' },
                d = { builder = 0 },
              },
              weapondefs = {},
            }"#,
        );

        assert_eq!(units[0].stats["builder"], serde_json::json!(false));
        assert!(!units[1].stats.contains_key("builder"));
        assert_eq!(units[2].stats["builder"], serde_json::json!(true));
        assert_eq!(units[3].stats["builder"], serde_json::json!(false));
    }

    /// A def that says nothing measurable at all gets an empty table on its
    /// page, not a table of zeroes.
    #[test]
    fn a_def_that_declares_nothing_reports_nothing() {
        let units = extract(
            r#"{
              unitdefs = { armnothing = { name = 'Nothing' } },
              weapondefs = {},
            }"#,
        );

        assert!(units[0].stats.is_empty());
    }

    /// The legacy spellings, and the one conversion in the whole extraction:
    /// `maxvelocity` is elmos a frame and `speed` is elmos a second, so the
    /// engine multiplies the legacy one by the 30 frames it runs a second.
    /// Reporting them as written would stand two units thirty times apart.
    #[test]
    fn a_legacy_def_is_read_in_the_same_units_as_a_modern_one() {
        let units = extract(
            r#"{
              unitdefs = {
                armpw = {
                  maxdamage = 220,
                  buildcostmetal = 46,
                  buildcostenergy = 720,
                  maxvelocity = 1.35,
                },
              },
              weapondefs = {},
            }"#,
        );

        assert_eq!(stat(&units[0], "health"), Some(220.0));
        assert_eq!(stat(&units[0], "metalCost"), Some(46.0));
        assert_eq!(stat(&units[0], "energyCost"), Some(720.0));
        assert_eq!(stat(&units[0], "maxVelocity"), Some(40.5));
    }

    /// A Lua def keeps whatever case its author typed, and the engine's own
    /// lookups do not care, so neither can this.
    #[test]
    fn a_def_is_read_whatever_case_its_author_typed() {
        let units = extract(
            r#"{
              unitdefs = {
                armcom = { MaxDamage = 3000, BuildCostMetal = 2600, SightDistance = 500 },
              },
              weapondefs = {},
            }"#,
        );

        assert_eq!(stat(&units[0], "health"), Some(3000.0));
        assert_eq!(stat(&units[0], "metalCost"), Some(2600.0));
        assert_eq!(stat(&units[0], "sightDistance"), Some(500.0));
    }

    /// Issue #6837: these were looked for under two or three fixed spellings, so
    /// a unit with a speed on its page was still laid out as a small building.
    #[test]
    fn a_unit_s_ground_and_water_are_read_whatever_case_their_author_typed() {
        let units = extract(
            r#"{
              unitdefs = {
                armcom = {
                  Name = 'Commander', MaxVelocity = 1.35, FootprintX = 4, FootPrintZ = 3,
                  MaxSlope = 20, MinWaterDepth = 5, MaxWaterDepth = 30, WATERLINE = 2,
                  CustomParams = { MorphTo = 'armcom2', I18nFromUnit = 'armbase' },
                },
                armraft = { FLOATER = true },
              },
              weapondefs = {},
            }"#,
        );

        let com = &units[0];
        assert_eq!(com.full_name.as_deref(), Some("Commander"));
        assert!(com.mobile);
        assert_eq!((com.footprint_x, com.footprint_z), (4, 3));
        assert_eq!(com.max_slope, Some(20.0));
        assert_eq!(com.min_water_depth, Some(5.0));
        assert_eq!(com.max_water_depth, Some(30.0));
        assert_eq!(com.waterline, Some(2.0));
        assert!(com.float_on_water);
        assert_eq!(com.morph_targets[0]["into"], "armcom2");
        assert_eq!(com.name_from.as_deref(), Some("armbase"));
        assert!(units[1].float_on_water);
    }

    /// The engine lowercases a def's keys and keeps the value already there under
    /// the lowercase one, which is how a game's post file overrides its units.
    #[test]
    fn the_lowercase_spelling_wins_when_a_def_has_both() {
        let units = extract(
            r#"{
              unitdefs = {
                armcom = {
                  MAXVELOCITY = 9, MaxVelocity = 9, maxVelocity = 9, maxvelocity = 0,
                  FOOTPRINTX = 9, FootprintX = 9, footprintX = 9, footprintx = 2,
                },
              },
              weapondefs = {},
            }"#,
        );
        assert!(!units[0].mobile);
        assert_eq!(units[0].footprint_x, 2);
    }

    /// A weapon slot pointing at a def the game does not ship is not a weapon
    /// with nothing in it, it is no weapon. The engine skips it too.
    #[test]
    fn a_weapon_naming_no_weapondef_is_left_out() {
        let units = extract(
            r#"{
              unitdefs = {
                armcom = {
                  weapons = {
                    { name = 'missing' },
                    { name = 'armcom_disintegrator' },
                  },
                },
              },
              weapondefs = {
                armcom_disintegrator = { range = 250, weapontype = 'DGun' },
              },
            }"#,
        );

        assert_eq!(
            units[0].stats["weapons"],
            serde_json::json!([{ "range": 250, "projectile": "DGun" }])
        );
        assert_eq!(stat(&units[0], "range"), Some(250.0));
    }

    /// The numbers arrive through a parser that holds them as 32 bit floats, so
    /// a def saying a weapon reloads in 0.4 seconds hands over
    /// 0.40000000596046. Four decimal places is where the game's number ends
    /// and that noise begins, and a whole number stays whole however big.
    #[test]
    fn a_number_is_printed_as_the_game_meant_it_rather_than_as_a_float() {
        let units = extract(
            r#"{
              unitdefs = {
                a = { buildtime = 1234567, health = 0.40000000596046448, speed = 8.600000381469727 },
              },
              weapondefs = {},
            }"#,
        );

        assert_eq!(units[0].stats["buildTime"].to_string(), "1234567");
        assert_eq!(units[0].stats["health"].to_string(), "0.4");
        assert_eq!(units[0].stats["maxVelocity"].to_string(), "8.6");
    }

    /// A number too small to write in four places is one the shim cannot
    /// report, and no key is better than a zero the def never claimed.
    #[test]
    fn a_number_too_small_to_write_is_left_out_rather_than_reported_as_zero() {
        let units = extract(
            r#"{
              unitdefs = { a = { health = 0.0000001, metalcost = 5 } },
              weapondefs = {},
            }"#,
        );

        assert!(!units[0].stats.contains_key("health"));
        assert_eq!(stat(&units[0], "metalCost"), Some(5.0));
    }

    /// Nothing a game wrote can break the line the stats sit in. The column is
    /// the last one, and a tab or a newline inside it would make the next unit
    /// unreadable.
    #[test]
    fn a_weapon_type_carrying_a_tab_cannot_break_the_line() {
        let units = extract(
            r#"{
              unitdefs = {
                a = { health = 1, weapons = { { name = 'odd' } } },
                b = { health = 2 },
              },
              weapondefs = { odd = { weapontype = 'Can\tnon\n"quoted"' } },
            }"#,
        );

        assert_eq!(units.len(), 2);
        assert_eq!(stat(&units[1], "health"), Some(2.0));
        assert_eq!(
            units[0].stats["weapons"][0]["projectile"],
            serde_json::json!("Can\tnon\n\"quoted\"")
        );
    }

    fn edge(into: &str, evolves: bool) -> Map<String, Value> {
        let mut e = Map::new();
        e.insert("into".into(), into.into());
        if evolves {
            e.insert("evolves".into(), true.into());
        }
        e
    }

    fn unit(name: &str, edges: Vec<Map<String, Value>>) -> UnitDatasetEntry {
        UnitDatasetEntry {
            name: name.into(),
            morph_targets: edges,
            ..Default::default()
        }
    }

    fn facts_declaring(option: Option<&str>) -> MatchFacts {
        MatchFacts {
            options: option
                .map(|key| {
                    (
                        key.to_string(),
                        OptionDefault {
                            kind: "bool".into(),
                            default: "0".into(),
                        },
                    )
                })
                .into_iter()
                .collect(),
            lua_ais: vec!["ScavengersAI".into()],
        }
    }

    #[test]
    fn a_game_with_no_evolution_edges_gets_no_second_read() {
        let units = vec![unit("a", vec![edge("b", false)]), unit("b", vec![])];
        // The closure panics: the game's options are not even looked at.
        let prelude = evolution_prelude(&units, || panic!("read the options"));
        assert_eq!(prelude, None);
    }

    #[test]
    fn a_game_that_does_not_declare_the_option_gets_no_second_read() {
        let units = vec![unit("a", vec![edge("b", true)])];
        assert_eq!(evolution_prelude(&units, || facts_declaring(None)), None);
        assert_eq!(
            evolution_prelude(&units, || facts_declaring(Some("evocomx"))),
            None
        );
    }

    #[test]
    fn a_game_with_evolution_edges_that_declares_the_option_reads_with_it_on() {
        let units = vec![unit("a", vec![edge("b", true)])];
        let prelude =
            evolution_prelude(&units, || facts_declaring(Some("evocom"))).expect("a second read");
        assert!(prelude.contains("[\"evocom\"] = \"1\""), "{prelude}");
    }

    /// The prelude the worker builds reaches the game's definitions as a mod
    /// option, and the starting commander then evolves, as in Beyond All Reason.
    #[test]
    fn the_second_reads_prelude_turns_the_option_on_for_the_definitions() {
        let defs = r#"
          local on = Spring.GetModOptions().evocom == '1'
          return { unitdefs = {
            armcom = { name = 'Commander',
              customparams = { evolution_target = on and 'armcomlvl2' or nil } },
            armcomlvl2 = { name = 'Commander', customparams = { evolution_target = 'armcomlvl3' } },
            armcomlvl3 = { name = 'Commander' },
          } }
        "#;
        let first = extract_for_match(defs, &MatchSetup::default(), &[]);
        assert!(first
            .iter()
            .find(|u| u.name == "armcom")
            .unwrap()
            .morph_targets
            .is_empty());

        let units = first;
        let prelude = evolution_prelude(&units, || facts_declaring(Some("evocom"))).unwrap();
        let lua = mlua::Lua::new();
        let script = format!(
            "Spring = {{}}\n\
             VFS = {{ Include = function(name)\n\
               if name == 'gamedata/defs.lua' then return (function()\n{defs}\nend)() end\n\
               error(\"Include() file missing '\" .. name .. \"'\")\n\
             end }}\n\
             __cb_chunk = function(s) return s end\n\
             __cb_with_logged = function(out) return out end\n\
             return (function()\n{prelude}{}{UNIT_DATASET_SHIM_HEAD}{ENGINE_KEEPS}{UNIT_DATASET_SHIM_TAIL}\nend)()",
            crate::lua::DEFS_ENV_SHIM
        );
        let raw: String = lua
            .load(script)
            .eval()
            .expect("the second read did not run");
        let second = parse_dataset_units(&raw);
        let com = second.iter().find(|u| u.name == "armcom").unwrap();
        assert_eq!(com.morph_targets, vec![edge("armcomlvl2", true)]);
    }

    #[test]
    fn the_second_read_gives_edges_and_nothing_else() {
        let mut first = vec![
            UnitDatasetEntry {
                name: "armcom".into(),
                build_options: vec!["armsolar".into()],
                ..Default::default()
            },
            UnitDatasetEntry {
                name: "armcomlvl2".into(),
                build_options: vec!["armsolar".into()],
                morph_targets: vec![edge("armcomlvl3", true)],
                ..Default::default()
            },
            unit("armcomlvl3", vec![]),
            unit("armfus", vec![edge("armafus", false)]),
        ];
        let second = vec![
            UnitDatasetEntry {
                name: "armcom".into(),
                // The second read changes other values too, and none of them
                // are wanted.
                build_options: vec!["armfus".into()],
                mobile: true,
                morph_targets: vec![edge("armcomlvl2", true)],
                ..Default::default()
            },
            unit("armcomlvl2", vec![edge("armcomlvl3", true)]),
            unit("armcomlvl10", vec![edge("armcomlvl11", true)]),
        ];

        take_evolution_edges(&mut first, &second);

        assert_eq!(first[0].morph_targets, vec![edge("armcomlvl2", true)]);
        assert_eq!(first[0].build_options, vec!["armsolar"]);
        assert!(!first[0].mobile);
        assert_eq!(first[1].morph_targets, vec![edge("armcomlvl3", true)]);
        assert_eq!(first[1].build_options, vec!["armsolar"]);
        // Not in the second read: as it was. Only in the second read: not added.
        assert_eq!(first[3].morph_targets, vec![edge("armafus", false)]);
        assert_eq!(first.len(), 4);
    }

    #[test]
    fn an_order_to_a_target_wins_over_an_evolution_to_it() {
        let mut first = vec![unit("a", vec![edge("b", false)])];
        let second = vec![unit("a", vec![edge("b", true), edge("a2", true)])];

        take_evolution_edges(&mut first, &second);

        assert_eq!(
            first[0].morph_targets,
            vec![edge("a2", true), edge("b", false)]
        );
    }

    #[test]
    fn a_unit_the_second_read_gives_no_evolution_loses_the_first_reads() {
        let mut first = vec![unit("a", vec![edge("b", true), edge("c", false)])];
        let second = vec![unit("a", vec![])];

        take_evolution_edges(&mut first, &second);

        assert_eq!(first[0].morph_targets, vec![edge("c", false)]);
    }

    fn output(units: Vec<UnitDatasetEntry>) -> UnitDatasetOutput {
        UnitDatasetOutput {
            units,
            ..Default::default()
        }
    }

    #[test]
    fn a_match_on_the_defaults_is_still_the_dataset_with_a_starting_stage_added() {
        let in_match = output(vec![
            unit("armcom", vec![]),
            unit("armcomlvl2", vec![edge("armcomlvl3", true)]),
        ]);
        let dataset = output(vec![
            unit("armcom", vec![edge("armcomlvl2", true)]),
            unit("armcomlvl2", vec![edge("armcomlvl3", true)]),
        ]);
        assert!(same_units(&in_match, &dataset));
    }

    #[test]
    fn a_match_whose_evolution_differs_is_not_the_dataset() {
        let in_match = output(vec![unit("armcomlvl2", vec![edge("armcomlvl4", true)])]);
        let dataset = output(vec![unit("armcomlvl2", vec![edge("armcomlvl3", true)])]);
        assert!(!same_units(&in_match, &dataset));
    }

    #[test]
    fn dropping_a_starting_stage_does_not_hide_another_difference() {
        let in_match = output(vec![UnitDatasetEntry {
            name: "armcom".into(),
            mobile: true,
            ..Default::default()
        }]);
        let dataset = output(vec![unit("armcom", vec![edge("armcomlvl2", true)])]);
        assert!(!same_units(&in_match, &dataset));
    }
}
