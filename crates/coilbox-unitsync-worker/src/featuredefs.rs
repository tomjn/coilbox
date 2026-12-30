//! Lazy `--feature-defs` mode: every feature type the engine would load for a
//! game, and for that game on a map (issue #5836).
//!
//! The engine builds the list in `gamedata/featuredefs.lua`: the `features/`
//! folder of every mounted archive, then the game's own `featuredefs_post.lua`,
//! which in the engine's copy adds each unit's `featuredefs` table (its corpse
//! and heap) as `<unit>_<name>`. Scanning those folders would miss the units' and
//! would miss whatever a game's own post file does, so this runs the game's
//! `gamedata/defs.lua` through unitsync's Lua parser, as [`crate::unitdefs`]
//! does, and reads the `featuredefs` table it returns.
//!
//! The map's archive is mounted after the game's when a map is named, because
//! its `features/` folder is part of what the engine reads once the match has a
//! map.

use crate::ffi::Unitsync;
use crate::infocache;
use crate::model::{FeatureDefsOutput, FeatureTypeDef};
use serde::Deserialize;
use serde_json::{Map, Value};
use std::path::Path;

/// The same VFS modes [`crate::unitdefs`] uses, so `VFS.DirList('features/')`
/// reaches the game's folder, the map's and the base content's.
const VFS_ALL_MODES: &str = "rmMbe";

/// The Lua that [`defs_via_shim`] runs, with [`crate::lua::CHUNKED_RESULT`],
/// [`crate::lua::DEFS_ENV_SHIM`] and [`crate::unitdefs::JSON_ENCODER`]
/// prepended.
///
/// It hands back only the keys `READ_KEYS` names, each as the value the def
/// holds, and leaves what to make of the value to [`read_feature`]. A game's
/// features carry `customparams` and collision volumes that nothing here needs,
/// and a map or a game can ship thousands of them.
const FEATURE_DEFS_SHIM_SCRIPT: &str = r#"
local ok, defs = pcall(VFS.Include, 'gamedata/defs.lua')
if not ok then return __cb_with_logged({ __error = tostring(defs) }) end
local fd = (type(defs) == 'table') and defs.featuredefs or nil
if type(fd) ~= 'table' then
  return __cb_with_logged({ __error = 'defs.lua produced no featuredefs table' })
end

-- The keys of a def the engine reads for what `FeatureTypeDef` answers.
-- Lowercase, because the engine lowercases a def's keys when it loads them.
local READ_KEYS = {
  object = true, footprintx = true, footprintz = true, metal = true,
  energy = true, reclaimable = true, blocking = true, indestructible = true,
  geothermal = true,
}

local names = {}
for k in pairs(fd) do
  if type(k) == 'string' then names[#names + 1] = k end
end
table.sort(names)

local notes = {}
local parts = {}
for _, name in ipairs(names) do
  local picked = {}
  if type(fd[name]) == 'table' then
    for k, v in pairs(fd[name]) do
      if type(k) == 'string' and READ_KEYS[string.lower(k)] then
        picked[string.lower(k)] = v
      end
    end
  end
  local encoded_ok, encoded = pcall(json_value, picked, {}, 0)
  if encoded_ok and type(encoded) == 'string' then
    parts[#parts + 1] = json_string(string.lower(name)) .. ':' .. encoded
  else
    notes[#notes + 1] = json_string('feature ' .. name .. ': ' .. tostring(encoded))
  end
end

local doc = '{"features":{' .. table.concat(parts, ',')
  .. '},"notes":[' .. table.concat(notes, ',') .. ']}'
return __cb_with_logged(__cb_chunk(doc))
"#;

/// What [`FEATURE_DEFS_SHIM_SCRIPT`] writes.
#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct ShimDoc {
    /// Lowercased feature name to the keys the script kept.
    features: Map<String, Value>,
    /// Features the script could not write down.
    notes: Vec<String>,
}

/// Load `game_archive`, and `map` on top of it when one is named, and read every
/// feature type the engine would load.
///
/// Disk-cached under `cache_dir`, keyed on the game's sync checksum and the
/// map's identity, so a game update invalidates it and a cache hit returns before
/// any archive is mounted.
pub fn render(
    lib: &str,
    game_archive: &str,
    map: Option<&str>,
    cache_dir: Option<&Path>,
) -> FeatureDefsOutput {
    let us = match unsafe { Unitsync::load(Path::new(lib)) } {
        Ok(u) => u,
        Err(e) => {
            return FeatureDefsOutput {
                errors: vec![e],
                ..Default::default()
            }
        }
    };
    us.init_game(game_archive);
    let out = resolve(&us, game_archive, map, cache_dir);
    us.uninit();
    out
}

/// Read a game's feature types in a session the caller has already initialised,
/// mounting the archives and unmounting before it returns.
pub(crate) fn resolve(
    us: &Unitsync,
    game_archive: &str,
    map: Option<&str>,
    cache_dir: Option<&Path>,
) -> FeatureDefsOutput {
    let mut errors = us.drain_errors();

    // The map's identity and its archive come first, because a map the install
    // does not have is an answer too small to be worth mounting the game for.
    let map_archive = match map {
        Some(name) => match us.map_archives(name).into_iter().next() {
            Some(archive) => Some(archive),
            None => {
                errors.push(format!("no map named \"{name}\" is installed"));
                return FeatureDefsOutput {
                    errors,
                    ..Default::default()
                };
            }
        },
        None => None,
    };

    let checksum = crate::dataset::primary_mod_checksum(us, game_archive);
    let content = checksum
        .as_deref()
        .map(|c| infocache::content_identity(us, game_archive, c));
    let map_identity = map.map(|name| infocache::map_key(us, name));
    // A named map with no identity has no cache entry, rather than one shared
    // with the read of the game alone.
    let key = match (content.as_deref(), &map_identity) {
        (Some(content), None) => Some(infocache::feature_defs_key(game_archive, content, None)),
        (Some(content), Some(Some(identity))) => Some(infocache::feature_defs_key(
            game_archive,
            content,
            Some(identity),
        )),
        _ => None,
    };
    let cache = cache_dir.zip(key.as_deref());
    if let Some((dir, key)) = cache {
        if let Some(hit) = infocache::read::<FeatureDefsOutput>(dir, key) {
            return hit;
        }
    }

    if !us.add_all_archives(game_archive) {
        errors.push("this engine's libunitsync can't load game archives".into());
        return FeatureDefsOutput {
            checksum,
            errors,
            ..Default::default()
        };
    }
    errors.extend(us.drain_errors());
    // A map that would not mount leaves the answer without its features. That
    // is reported, and not remembered, or it would outlive the fix.
    let mut map_mounted = true;
    if let Some(archive) = &map_archive {
        us.add_all_archives(archive);
        let failed = us.drain_errors();
        map_mounted = failed.is_empty();
        errors.extend(failed);
    }

    let run = defs_via_shim(us);
    errors.extend(us.drain_errors());
    us.remove_all_archives();

    let doc = match run.0 {
        Ok(doc) => doc,
        Err(e) => {
            errors.push(format!(
                "could not read this game's feature defs: {}",
                e.trim()
            ));
            ShimDoc::default()
        }
    };
    errors.extend(run.1);
    errors.extend(doc.notes);

    let mut features: Vec<FeatureTypeDef> = doc
        .features
        .iter()
        .map(|(name, def)| read_feature(name, def))
        .collect();
    features.sort_by(|a, b| a.name.cmp(&b.name));
    let out = FeatureDefsOutput {
        features,
        checksum,
        errors,
    };
    if let Some((dir, key)) = cache {
        if map_mounted && worth_caching(&out) {
            infocache::write(dir, key, &out);
        }
    }
    out
}

/// Whether a read is an answer, and so worth remembering. The same test the unit
/// defs use: a read that failed outright stays out of the cache, or the failure
/// would outlive every retry, and a game that ships no features quietly is a
/// real answer.
fn worth_caching(out: &FeatureDefsOutput) -> bool {
    out.checksum.is_some() && !(out.features.is_empty() && !out.errors.is_empty())
}

/// Print a feature-defs error envelope to stdout (used on the panic path in main).
pub fn emit_error(msg: String) {
    let out = FeatureDefsOutput {
        errors: vec![msg],
        ..Default::default()
    };
    println!("{}", serde_json::to_string(&out).unwrap_or_default());
}

/// Run the game's `gamedata/defs.lua` through the parser, archives already
/// mounted by the caller. The failure is returned rather than swallowed, because
/// an empty list is indistinguishable from a game with no features. The lines the
/// game's def scripts logged at error level come back beside it, which is where a
/// `features/` file that failed to parse says so.
fn defs_via_shim(us: &Unitsync) -> (Result<ShimDoc, String>, Vec<String>) {
    let script = format!(
        "{}{}{}{}",
        crate::lua::CHUNKED_RESULT,
        crate::lua::DEFS_ENV_SHIM,
        crate::unitdefs::JSON_ENCODER,
        FEATURE_DEFS_SHIM_SCRIPT
    );
    let run = us.run_lua_source_logged(&script, VFS_ALL_MODES);
    (run.result.and_then(|raw| parse_shim_doc(&raw)), run.logged)
}

fn parse_shim_doc(raw: &str) -> Result<ShimDoc, String> {
    serde_json::from_str(raw).map_err(|e| {
        format!(
            "the feature defs came back as {} bytes this could not read: {e}",
            raw.len()
        )
    })
}

/// One feature type, read from the keys the shim kept as the engine reads them
/// in `CFeatureDefHandler::CreateFeatureDef`. A def that is not a table, or has
/// none of the keys, gets the engine's defaults.
fn read_feature(name: &str, def: &Value) -> FeatureTypeDef {
    let key = |wanted: &str| def.get(wanted);
    let indestructible = key("indestructible").and_then(lua_bool).unwrap_or(false);
    FeatureTypeDef {
        name: name.to_string(),
        object: key("object")
            .and_then(Value::as_str)
            .filter(|object| !object.is_empty())
            .map(str::to_string),
        footprint_x: footprint(key("footprintx")),
        footprint_z: footprint(key("footprintz")),
        metal: lua_float(key("metal")),
        energy: lua_float(key("energy")),
        reclaimable: key("reclaimable")
            .and_then(lua_bool)
            .unwrap_or(!indestructible),
        blocking: key("blocking").and_then(lua_bool).unwrap_or(true),
        geo_thermal: key("geothermal").and_then(lua_bool).unwrap_or(false),
    }
}

/// A number the way the engine's `LuaTable::Get(key, float)` takes it: a number
/// is itself, a string is its number or 0 when it is not one, and anything else
/// is the default.
fn lua_number(value: Option<&Value>) -> Option<f64> {
    match value? {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => Some(s.trim().parse().unwrap_or(0.0)),
        _ => None,
    }
}

/// A metal or energy value. The parser holds numbers as 32 bit floats, so a def
/// that says 8.6 reaches this as 8.60000038, and the shortest text the 32 bit
/// float prints as is the number the def said.
fn lua_float(value: Option<&Value>) -> f64 {
    let n = lua_number(value).unwrap_or(0.0);
    (n as f32).to_string().parse().unwrap_or(n)
}

/// A footprint in build squares: the number cut to a whole number, and at least
/// 1, as the engine's `std::max(1 * SPRING_FOOTPRINT_SCALE, GetInt(..) * ..)`
/// makes it.
fn footprint(value: Option<&Value>) -> u32 {
    lua_number(value).unwrap_or(1.0).trunc().max(1.0) as u32
}

/// A boolean the way the engine's `ParseBoolean` takes it: a boolean is itself,
/// a number is true unless it is 0, and a string is true for "1" and "true" and
/// false for "0" and "false". Any other string, and any other value, is no
/// answer, which leaves the default.
fn lua_bool(value: &Value) -> Option<bool> {
    match value {
        Value::Bool(b) => Some(*b),
        Value::Number(n) => Some(n.as_f64()? != 0.0),
        Value::String(s) => match s.to_lowercase().as_str() {
            "1" | "true" => Some(true),
            "0" | "false" => Some(false),
            // A string that is a number is a number to Lua, and so to the engine.
            other => other.trim().parse::<f64>().ok().map(|n| n != 0.0),
        },
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_feature_with_every_key_is_read_whole() {
        let f = read_feature(
            "armcom_dead",
            &json!({
                "object": "armcom_dead.s3o",
                "footprintx": 3,
                "footprintz": 4,
                "metal": 250,
                "energy": 25,
                "reclaimable": false,
                "blocking": false,
            }),
        );
        assert_eq!(
            f,
            FeatureTypeDef {
                name: "armcom_dead".into(),
                object: Some("armcom_dead.s3o".into()),
                footprint_x: 3,
                footprint_z: 4,
                metal: 250.0,
                energy: 25.0,
                reclaimable: false,
                blocking: false,
                geo_thermal: false,
            }
        );
    }

    #[test]
    fn a_vent_is_one_by_its_key_and_not_by_its_name() {
        assert!(read_feature("steam", &json!({ "geothermal": true })).geo_thermal);
        assert!(read_feature("steam", &json!({ "geothermal": "1" })).geo_thermal);
        assert!(!read_feature("geovent", &json!({})).geo_thermal);
    }

    /// What `CreateFeatureDef` does with a def that says nothing.
    #[test]
    fn a_def_with_no_keys_gets_the_engines_defaults() {
        let f = read_feature("rock", &json!({}));
        assert_eq!(f.object, None);
        assert_eq!((f.footprint_x, f.footprint_z), (1, 1));
        assert_eq!((f.metal, f.energy), (0.0, 0.0));
        assert!(f.reclaimable, "reclaimable follows !indestructible");
        assert!(f.blocking);
    }

    #[test]
    fn an_indestructible_feature_is_not_reclaimable_unless_it_says_so() {
        let plain = read_feature("a", &json!({ "indestructible": true }));
        assert!(!plain.reclaimable);
        let said = read_feature("b", &json!({ "indestructible": true, "reclaimable": true }));
        assert!(said.reclaimable);
    }

    #[test]
    fn a_footprint_below_one_is_one() {
        let f = read_feature("a", &json!({ "footprintx": 0, "footprintz": -3 }));
        assert_eq!((f.footprint_x, f.footprint_z), (1, 1));
        let g = read_feature("b", &json!({ "footprintx": 2.9 }));
        assert_eq!(g.footprint_x, 2, "the engine reads an int, which cuts");
    }

    /// TDF features hand over strings, and Lua reads a numeric string as a
    /// number, so the engine does too.
    #[test]
    fn strings_read_as_the_engine_reads_them() {
        let f = read_feature(
            "a",
            &json!({ "metal": "12.5", "footprintx": "2", "blocking": "0", "reclaimable": "true" }),
        );
        assert_eq!(f.metal, 12.5);
        assert_eq!(f.footprint_x, 2);
        assert!(!f.blocking);
        assert!(f.reclaimable);
        let junk = read_feature("b", &json!({ "metal": "lots", "blocking": "maybe" }));
        assert_eq!(junk.metal, 0.0, "a string that is no number is 0");
        assert!(
            junk.blocking,
            "a string that is no boolean leaves the default"
        );
    }

    #[test]
    fn a_number_is_a_boolean_unless_it_is_zero() {
        let f = read_feature("a", &json!({ "blocking": 0, "reclaimable": 1 }));
        assert!(!f.blocking);
        assert!(f.reclaimable);
    }

    #[test]
    fn a_value_the_shim_could_not_write_leaves_the_default() {
        let f = read_feature(
            "a",
            &json!({ "metal": null, "object": null, "blocking": null, "footprintx": [1] }),
        );
        assert_eq!(f.metal, 0.0);
        assert_eq!(f.object, None);
        assert!(f.blocking);
        assert_eq!(f.footprint_x, 1);
    }

    #[test]
    fn a_def_that_is_not_a_table_reads_as_an_empty_one() {
        assert_eq!(
            read_feature("a", &json!(null)),
            read_feature("a", &json!({}))
        );
    }

    /// A game that writes 8.6 gets the 32 bit float closest to it back from the
    /// parser, which is not a number the game wrote.
    #[test]
    fn a_metal_value_loses_the_parsers_float_noise() {
        let f = read_feature("a", &json!({ "metal": 8.60000038, "energy": 0.1 }));
        assert_eq!(f.metal, 8.6);
        assert_eq!(f.energy, 0.1);
    }

    #[test]
    fn a_document_that_will_not_parse_says_how_much_arrived() {
        let err = parse_shim_doc(r#"{"features":{"a":}"#).expect_err("invalid document");
        assert!(err.contains("18 bytes"), "got: {err}");
    }

    #[test]
    fn missing_sections_are_empty_rather_than_a_failure() {
        let doc = parse_shim_doc("{}").expect("an empty object is a valid document");
        assert!(doc.features.is_empty());
        assert!(doc.notes.is_empty());
    }

    #[test]
    fn a_read_that_failed_outright_is_not_cached() {
        let failed = FeatureDefsOutput {
            checksum: Some("deadbeef".into()),
            errors: vec!["could not read this game's feature defs".into()],
            ..Default::default()
        };
        assert!(!worth_caching(&failed));
    }

    #[test]
    fn a_game_with_no_features_that_complained_of_nothing_is_cached() {
        let empty = FeatureDefsOutput {
            checksum: Some("deadbeef".into()),
            ..Default::default()
        };
        assert!(worth_caching(&empty));
    }

    #[test]
    fn a_read_with_no_checksum_is_not_cached() {
        let unsyncable = FeatureDefsOutput {
            features: vec![FeatureTypeDef::default()],
            ..Default::default()
        };
        assert!(!worth_caching(&unsyncable));
    }

    /// The shim run in a plain Lua 5.1 with `defs.lua` stubbed out, so what
    /// reaches Rust is what the Lua wrote. The feature keys are written the way
    /// a TDF or a Lua file leaves them, in any case, and the shim has to find
    /// them and lowercase the name. A key the engine does not read for this
    /// answer is left behind.
    #[test]
    fn the_shim_hands_back_the_keys_it_reads_under_lowercase_names() {
        let lua = mlua::Lua::new();
        lua.load(
            r#"
            Spring = { Echo = function() end, Log = function() end }
            Engine = { gameSpeed = 30 }
            VFS = { Include = function(name)
              if name ~= 'gamedata/defs.lua' then return nil end
              return { featuredefs = {
                TreeOne = { Object = 'Trees/tree1.s3o', FootprintX = 2, metal = 4.5,
                            customparams = { huge = true } },
                [7] = { object = 'dropped_because_the_key_is_no_name.s3o' },
                rock = 'not a table',
              } }
            end }
            "#,
        )
        .exec()
        .unwrap();
        let script = format!(
            "{}{}{}{}",
            crate::lua::CHUNKED_RESULT,
            crate::lua::DEFS_ENV_SHIM,
            crate::unitdefs::JSON_ENCODER,
            FEATURE_DEFS_SHIM_SCRIPT
        );
        let out: mlua::Table = lua.load(script).eval().unwrap();
        let doc = parse_shim_doc(&out.get::<String>("result1").unwrap()).unwrap();
        assert_eq!(
            doc.features.keys().map(String::as_str).collect::<Vec<_>>(),
            ["rock", "treeone"]
        );
        assert_eq!(
            doc.features["treeone"],
            json!({ "object": "Trees/tree1.s3o", "footprintx": 2, "metal": 4.5 })
        );
        assert_eq!(doc.features["rock"], json!({}));
    }

    /// Copy `from` into `to`, folders and all.
    fn copy_tree(from: &Path, to: &Path) {
        std::fs::create_dir_all(to).expect("create the folder");
        for entry in std::fs::read_dir(from).expect("read the folder").flatten() {
            let target = to.join(entry.file_name());
            if entry.path().is_dir() {
                copy_tree(&entry.path(), &target);
            } else {
                std::fs::copy(entry.path(), &target).expect("copy the file");
            }
        }
    }

    /// The whole read against the real engine, on a fixture game and map in
    /// `tests/fixtures/feature_defs`. The game has a feature of its own in
    /// `features/` and a unit with a corpse and a heap, and the map has a
    /// feature of its own. The engine decides which of them it would load, so
    /// this is the one test that can say the read agrees.
    ///
    /// Needs an engine copy, so a normal run skips it. Run it with
    /// `COILBOX_FEATUREDEFS_LIB=<engine folder>/libunitsync.dylib cargo nextest
    /// run -p coilbox-unitsync-worker --run-ignored only -E
    /// 'test(the_fixture_game_and_map)'`.
    #[test]
    #[ignore = "needs an engine copy, named in COILBOX_FEATUREDEFS_LIB"]
    fn the_fixture_game_and_map_give_their_features_and_a_unit_corpse() {
        let Some(lib) = std::env::var("COILBOX_FEATUREDEFS_LIB")
            .ok()
            .filter(|v| !v.is_empty())
        else {
            eprintln!("did nothing: set COILBOX_FEATUREDEFS_LIB to a libunitsync to run it");
            return;
        };
        let scratch =
            std::env::temp_dir().join(format!("coilbox-featuredefs-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&scratch);
        copy_tree(
            &Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/feature_defs"),
            &scratch,
        );
        let cache = scratch.join("cache");

        // Unitsync reads the engine copy and the scratch content folder and
        // nothing else.
        let engine_dir = Path::new(&lib).parent().expect("the engine's folder");
        std::env::set_var("SPRING_ISOLATED", engine_dir);
        std::env::remove_var("COILBOX_EXTRA_DATADIRS");
        crate::enter_engine(&lib, scratch.to_str().expect("a UTF-8 path"));
        let us = unsafe { Unitsync::load(Path::new(&lib)) }.expect("unitsync");
        us.init_game("feature-fixture.sdd");

        let named = |out: &FeatureDefsOutput, name: &str| {
            out.features.iter().find(|f| f.name == name).cloned()
        };

        let game = resolve(&us, "feature-fixture.sdd", None, Some(&cache));
        assert!(game.errors.is_empty(), "errors: {:?}", game.errors);
        assert_eq!(
            named(&game, "fixture_rock"),
            Some(FeatureTypeDef {
                name: "fixture_rock".into(),
                object: Some("rocks/boulder.s3o".into()),
                footprint_x: 3,
                footprint_z: 2,
                metal: 12.0,
                energy: 4.5,
                reclaimable: false,
                blocking: true,
                geo_thermal: false,
            }),
            "the game's own feature, with its mixed case keys read"
        );
        assert_eq!(
            named(&game, "fixturetank_dead").map(|f| (f.object, f.metal, f.blocking)),
            Some((Some("fixturetank_dead.s3o".into()), 60.0, true)),
            "the unit's corpse is named <unit>_<entry>"
        );
        assert_eq!(
            named(&game, "fixturetank_heap").map(|f| f.blocking),
            Some(false),
            "the unit's heap"
        );
        assert!(
            game.features.iter().any(|f| f.name.starts_with("treetype")),
            "the base content's trees are features too"
        );
        assert_eq!(named(&game, "fixture_map_tree"), None, "no map was named");
        assert!(
            game.features
                .windows(2)
                .all(|pair| pair[0].name < pair[1].name),
            "the list is in name order"
        );

        let on_map = resolve(
            &us,
            "feature-fixture.sdd",
            Some("Feature Fixture Map 1"),
            Some(&cache),
        );
        assert!(on_map.errors.is_empty(), "errors: {:?}", on_map.errors);
        assert_eq!(
            named(&on_map, "fixture_map_tree").map(|f| (f.object, f.energy)),
            Some((Some("trees/fixture_pine.s3o".into()), 100.0)),
            "the map's feature comes with the map"
        );
        assert_eq!(on_map.features.len(), game.features.len() + 1);
        assert!(
            named(&on_map, "fixture_rock").is_some(),
            "the game's features are still there"
        );

        // Each of the two reads left an entry, and asking again is answered
        // from them.
        let entries = std::fs::read_dir(&cache).expect("the cache folder").count();
        assert_eq!(
            entries, 2,
            "one entry for the game and one for the game on the map"
        );
        let again = resolve(
            &us,
            "feature-fixture.sdd",
            Some("Feature Fixture Map 1"),
            Some(&cache),
        );
        assert_eq!(again.features, on_map.features);
        assert_eq!(
            std::fs::read_dir(&cache).expect("the cache folder").count(),
            entries
        );

        us.uninit();
        std::mem::forget(us);
        let _ = std::fs::remove_dir_all(&scratch);
    }

    /// A game that cannot read its own defs says so instead of returning an
    /// empty list that looks like a game with no features.
    #[test]
    fn the_shim_reports_a_defs_script_that_raises() {
        let lua = mlua::Lua::new();
        lua.load(
            r#"
            Spring = { Echo = function() end, Log = function() end }
            Engine = { gameSpeed = 30 }
            VFS = { Include = function() error('boom') end }
            "#,
        )
        .exec()
        .unwrap();
        let script = format!(
            "{}{}{}{}",
            crate::lua::CHUNKED_RESULT,
            crate::lua::DEFS_ENV_SHIM,
            crate::unitdefs::JSON_ENCODER,
            FEATURE_DEFS_SHIM_SCRIPT
        );
        let out: mlua::Table = lua.load(script).eval().unwrap();
        let error = out.get::<String>("__error").unwrap();
        assert!(error.contains("boom"), "got: {error}");
    }
}
