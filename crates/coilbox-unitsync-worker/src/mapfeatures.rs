//! Lazy `--map-features` mode: every feature a map places, with its rotation
//! (issues #5837 and #5849).
//!
//! The `.smf` file's block comes first, the same one [`crate::smf::features`]
//! reads for the catalog's geothermal vents, in full. The feature placer's
//! `objectlist` follows it. That is the Lua list the FeaturePlacer gadget reads
//! from `mapconfig/featureplacer/config.lua` when the match starts, and on a map
//! that uses it the list is most of what the map shows. It is read by running
//! `config.lua` with the map mounted, as [`crate::featuredefs`] reads the feature
//! defs, because a `set.lua` can be generated and `config.lua` can name another
//! file.
//!
//! A map can place thousands of trees, and reading them means decoding the map's
//! archive, which for a solid `.sd7` is the slow part (see [`crate::mapfile`]).
//! So the answer is disk-cached under the map's identity and a second ask never
//! opens the archive.
//!
//! Other Lua conventions a map can place features by, and the feature placer's
//! `unitlist` and `buildinglist`, are not read.

use crate::ffi::Unitsync;
use crate::infocache;
use crate::mapfile::MapFile;
use crate::model::{FeatureSource, MapFeaturesOutput, PlacedFeature};
use crate::smf::{self, MapFeature};
use serde::Deserialize;
use std::path::Path;

/// The same VFS modes [`crate::featuredefs`] uses, so the map's own files are
/// reachable whichever way it was mounted.
const VFS_ALL_MODES: &str = "rmMbe";

/// The Lua that [`placer_via_shim`] runs, with [`crate::lua::CHUNKED_RESULT`],
/// [`crate::lua::DEFS_ENV_SHIM`] and [`crate::unitdefs::JSON_ENCODER`]
/// prepended.
///
/// It runs `mapconfig/featureplacer/config.lua` and writes down the `objectlist`
/// the file returns as `[name, x, z, rot]` rows. A map without the file places
/// nothing this way, which is an empty list and not an error. A file that raises,
/// or returns something that is not a table, is an error, as is an `objectlist`
/// that is not one.
const FEATURE_PLACER_SCRIPT: &str = r#"
local CONFIG = 'mapconfig/featureplacer/config.lua'
if not VFS.FileExists(CONFIG) then
  return __cb_with_logged(__cb_chunk('{"features":[],"notes":[]}'))
end
local ok, config = pcall(VFS.Include, CONFIG)
if not ok then return __cb_with_logged({ __error = tostring(config) }) end
if type(config) ~= 'table' then
  return __cb_with_logged({ __error = CONFIG .. ' returned ' .. type(config) .. ', not a table' })
end
local list = config.objectlist
if list ~= nil and type(list) ~= 'table' then
  return __cb_with_logged({ __error = 'objectlist is a ' .. type(list) .. ', not a table' })
end

-- A number JSON can hold. Lua prints inf and nan as words JSON has none for.
local function finite(n)
  n = tonumber(n)
  if n == nil or n ~= n or n == math.huge or n == -math.huge then return nil end
  return n
end

-- An indoor map that coilbox made has the parts of every state of its doors there, and a gadget
-- puts what does not show under the floor (issue #7510). Each state shows these:
local SHOWN = {
  open = { open = true }, shut = { leaf = true, shut = true },
  barrier = { bar = true, shut = true }, broken = { broken = true },
}
local ROOMS = 'mapconfig/coilbox_rooms.lua'
local hidden = {}
local hasRooms, rooms = false, nil
if VFS.FileExists(ROOMS) then hasRooms, rooms = pcall(VFS.Include, ROOMS) end
local function placeKey(name, x, z) return string.format('%s %.2f %.2f', string.lower(name), x, z) end
if hasRooms and type(rooms) == 'table' and type(rooms.doors) == 'table' then
  for _, door in ipairs(rooms.doors) do
    local shown = type(door) == 'table' and SHOWN[door.state]
    if shown and type(door.parts) == 'table' then
      for kind, part in pairs(door.parts) do
        local x = type(part) == 'table' and finite(part[2]) or nil
        local z = type(part) == 'table' and finite(part[3]) or nil
        if not shown[kind] and x and z and type(part[1]) == 'string' then
          hidden[placeKey(part[1], x, z)] = true
        end
      end
    end
  end
end

local rows = {}
local skipped = 0
for _, entry in ipairs(list or {}) do
  local name = type(entry) == 'table' and entry.name or nil
  local x = type(entry) == 'table' and finite(entry.x) or nil
  local z = type(entry) == 'table' and finite(entry.z) or nil
  if type(name) == 'string' and name ~= '' and x and z then
    local rot = finite(entry.rot) or 0
    if not hidden[placeKey(name, x, z)] then
      rows[#rows + 1] = '[' .. json_string(name) .. ',' .. string.format('%.9g,%.9g,%.9g', x, z, rot) .. ']'
    end
  else
    skipped = skipped + 1
  end
end

local notes = {}
if skipped > 0 then
  notes[1] = json_string('featureplacer: ' .. skipped .. ' objectlist entries have no name or no position and were left out')
end
local doc = '{"features":[' .. table.concat(rows, ',') .. '],"notes":[' .. table.concat(notes, ',') .. ']}'
return __cb_with_logged(__cb_chunk(doc))
"#;

/// What [`FEATURE_PLACER_SCRIPT`] writes.
#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct PlacerDoc {
    /// `[name, x, z, rot]`, with `rot` still in the heading unit the list uses.
    features: Vec<(String, f32, f32, f32)>,
    /// What the script left out and why.
    notes: Vec<String>,
}

/// Read the features `map_name` places, in a standalone unitsync session.
pub fn render(lib: &str, map_name: &str, cache_dir: Option<&Path>) -> MapFeaturesOutput {
    let us = match unsafe { Unitsync::load(Path::new(lib)) } {
        Ok(u) => u,
        Err(e) => {
            return MapFeaturesOutput {
                errors: vec![e],
                ..Default::default()
            }
        }
    };
    us.init(false, 0);
    let _ = us.drain_errors();
    let out = resolve(&us, map_name, cache_dir);
    us.uninit();
    out
}

/// Read a map's features in a session the caller has already initialised.
/// Answered from `cache_dir` when this map's identity has an entry there.
pub(crate) fn resolve(
    us: &Unitsync,
    map_name: &str,
    cache_dir: Option<&Path>,
) -> MapFeaturesOutput {
    let key = infocache::map_features_key(us, map_name);
    let cache = cache_dir.zip(key.as_deref());
    if let Some((dir, key)) = cache {
        if let Some(hit) = infocache::read::<MapFeaturesOutput>(dir, key) {
            return hit;
        }
    }

    let out = match read(us, map_name) {
        Ok(found) => {
            let mut features = placed(found, FeatureSource::Smf);
            let (listed, mut errors) = placer_features(us, map_name);
            features.extend(placed(listed, FeatureSource::FeaturePlacer));
            errors.extend(us.drain_errors());
            MapFeaturesOutput { features, errors }
        }
        Err(e) => MapFeaturesOutput {
            errors: std::iter::once(e).chain(us.drain_errors()).collect(),
            ..Default::default()
        },
    };
    // A map with no features is an answer and is remembered. A read that failed
    // is not, so a retry reads again.
    if let Some((dir, key)) = cache {
        if out.errors.is_empty() {
            infocache::write(dir, key, &out);
        }
    }
    out
}

/// The map's `.smf` feature block. An `.sd7` is read straight out of the archive
/// by [`MapFile`]. Every other kind of map, and an `.sd7` that read cannot take,
/// is mounted and read through the VFS, which is the one route that reaches a
/// folder map (`.sdd`) or a rapid package, neither of which `OpenArchive` opens.
fn read(us: &Unitsync, map_name: &str) -> Result<Vec<MapFeature>, String> {
    if let Some(found) = MapFile::read(us, map_name).and_then(|file| file.features().ok()) {
        return Ok(found);
    }
    let index = crate::minimap::map_index(us, map_name)
        .ok_or_else(|| format!("no map named \"{map_name}\" is installed"))?;
    let smf_name = us
        .map_file_name(index)
        .ok_or_else(|| format!("\"{map_name}\" names no map file"))?;
    let archive = us
        .map_archives(map_name)
        .into_iter()
        .next()
        .ok_or_else(|| format!("\"{map_name}\" has no archive"))?;
    if !us.add_all_archives(&archive) {
        return Err("this engine's libunitsync can't load map archives".into());
    }
    let bytes = us.read_vfs_file(&smf_name, smf::MAX_SMF_BYTES);
    us.remove_all_archives();
    let bytes = bytes.ok_or_else(|| format!("could not read {smf_name} out of {archive}"))?;
    smf::features(&bytes).map_err(|e| match e {
        smf::SmfError::NotAnSmf => format!("{smf_name} is not a map file"),
        smf::SmfError::Truncated => format!("{smf_name} is cut short or corrupt"),
    })
}

/// The features the map's feature placer lists, and what went wrong reading
/// them. A failure leaves the list empty and is reported beside the `.smf`
/// features rather than in place of them. The map's archive is mounted for the
/// run and unmounted before this returns.
fn placer_features(us: &Unitsync, map_name: &str) -> (Vec<MapFeature>, Vec<String>) {
    let Some(archive) = us.map_archives(map_name).into_iter().next() else {
        return (Vec::new(), vec![format!("\"{map_name}\" has no archive")]);
    };
    if !us.add_all_archives(&archive) {
        return (
            Vec::new(),
            vec!["this engine's libunitsync can't load map archives".into()],
        );
    }
    let mut errors = us.drain_errors();
    let run = placer_via_shim(us);
    errors.extend(us.drain_errors());
    us.remove_all_archives();
    errors.extend(run.1);

    match run.0 {
        Ok(doc) => {
            errors.extend(doc.notes);
            let found = doc
                .features
                .into_iter()
                .map(|(kind, x, z, rot)| MapFeature {
                    kind,
                    x,
                    // The gadget stands the feature on the ground plus 5. The
                    // viewer stands it on the ground as it does the `.smf`'s.
                    y: 0.0,
                    z,
                    rotation: smf::heading_to_radians(rot),
                })
                .collect();
            (found, errors)
        }
        Err(e) => {
            errors.push(format!(
                "could not read this map's feature placer list: {}",
                e.trim()
            ));
            (Vec::new(), errors)
        }
    }
}

/// Run the map's `mapconfig/featureplacer/config.lua` through the parser, the
/// archive already mounted by the caller. The lines the script logged at error
/// level come back beside the result.
fn placer_via_shim(us: &Unitsync) -> (Result<PlacerDoc, String>, Vec<String>) {
    let script = format!(
        "{}{}{}{}",
        crate::lua::CHUNKED_RESULT,
        crate::lua::DEFS_ENV_SHIM,
        crate::unitdefs::JSON_ENCODER,
        FEATURE_PLACER_SCRIPT
    );
    let run = us.run_lua_source_logged(&script, VFS_ALL_MODES);
    (
        run.result.and_then(|raw| parse_placer_doc(&raw)),
        run.logged,
    )
}

fn parse_placer_doc(raw: &str) -> Result<PlacerDoc, String> {
    serde_json::from_str(raw).map_err(|e| {
        format!(
            "the list came back as {} bytes this could not read: {e}",
            raw.len()
        )
    })
}

/// The read features as the frontend gets them. The type name is lowercased
/// because the engine lowercases it before it looks the feature def up, which
/// makes it the name the feature defs read answers under.
fn placed(found: Vec<MapFeature>, source: FeatureSource) -> Vec<PlacedFeature> {
    found
        .into_iter()
        .map(|feature| PlacedFeature {
            kind: feature.kind.to_lowercase(),
            x: feature.x,
            y: feature.y,
            z: feature.z,
            rotation: feature.rotation,
            source,
        })
        .collect()
}

/// Print a map-features error envelope to stdout (used on the panic path in main).
pub fn emit_error(msg: String) {
    let out = MapFeaturesOutput {
        errors: vec![msg],
        ..Default::default()
    };
    println!("{}", serde_json::to_string(&out).unwrap_or_default());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_type_name_is_lowercased_to_match_the_feature_defs() {
        let found = vec![MapFeature {
            kind: "TreeType0".into(),
            x: 1.0,
            y: 2.0,
            z: 3.0,
            rotation: 0.5,
        }];
        assert_eq!(
            placed(found, FeatureSource::Smf),
            vec![PlacedFeature {
                kind: "treetype0".into(),
                x: 1.0,
                y: 2.0,
                z: 3.0,
                rotation: 0.5,
                source: FeatureSource::Smf,
            }]
        );
    }

    fn fixture_dir() -> std::path::PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/map_features")
    }

    /// The fixture map's `.smf`: three types, one of them in mixed case, and
    /// four features with rotations from a quarter turn each way to the edge of
    /// the 16 bit range.
    fn expected_smf_features() -> Vec<PlacedFeature> {
        let at = |kind: &str, x, y, z, rotation| PlacedFeature {
            kind: kind.into(),
            x,
            y,
            z,
            rotation,
            source: FeatureSource::Smf,
        };
        vec![
            at("treetype0", 1024.0, 30.0, 2048.0, 0.0),
            at("geovent", 4096.0, 12.5, 512.0, std::f32::consts::FRAC_PI_2),
            at(
                "fixture_rock",
                100.0,
                0.0,
                200.0,
                -std::f32::consts::FRAC_PI_2,
            ),
            at(
                "treetype0",
                300.0,
                5.0,
                400.0,
                std::f32::consts::PI * 32767.0 / 32768.0,
            ),
        ]
    }

    /// The fixture map's `mapconfig/featureplacer/set.lua`: three objects, one
    /// named in mixed case and one with no `rot`, and a `unitlist` that is not
    /// read. The height is 0 because the list has none.
    fn expected_placer_features() -> Vec<PlacedFeature> {
        let at = |kind: &str, x, z, rotation| PlacedFeature {
            kind: kind.into(),
            x,
            y: 0.0,
            z,
            rotation,
            source: FeatureSource::FeaturePlacer,
        };
        vec![
            at("fixture_rock", 600.0, 700.0, std::f32::consts::FRAC_PI_2),
            at("treetype0", 800.0, 900.0, -std::f32::consts::FRAC_PI_2),
            at("fixture_rock", 1000.0, 1100.0, 0.0),
        ]
    }

    fn expected_fixture_features() -> Vec<PlacedFeature> {
        let mut all = expected_smf_features();
        all.extend(expected_placer_features());
        all
    }

    #[test]
    fn the_fixture_map_s_smf_gives_type_position_and_rotation_for_each_feature() {
        let bytes = std::fs::read(
            fixture_dir().join("maps/map-features-fixture.sdd/maps/placedfixture.smf"),
        )
        .expect("the fixture map file");
        let found = placed(
            smf::features(&bytes).expect("a readable feature block"),
            FeatureSource::Smf,
        );
        let expected = expected_smf_features();
        assert_eq!(found.len(), expected.len());
        for (got, want) in found.iter().zip(&expected) {
            assert_eq!(got.kind, want.kind);
            assert_eq!((got.x, got.y, got.z), (want.x, want.y, want.z));
            assert!(
                (got.rotation - want.rotation).abs() < 1e-5,
                "{} turned {} not {}",
                got.kind,
                got.rotation,
                want.rotation
            );
        }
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

    /// The whole read against the real engine, on the fixture map, which is a
    /// folder map (`.sdd`) and so goes through unitsync rather than the fast
    /// `.sd7` read. The second ask is answered from the cache.
    ///
    /// Needs an engine copy, so a normal run skips it. Run it with
    /// `COILBOX_MAPFEATURES_LIB=<engine folder>/libunitsync.dylib cargo nextest
    /// run -p coilbox-unitsync-worker --run-ignored only -E
    /// 'test(the_fixture_map_is_read_through_the_engine)'`.
    #[test]
    #[ignore = "needs an engine copy, named in COILBOX_MAPFEATURES_LIB"]
    fn the_fixture_map_is_read_through_the_engine() {
        let Some(lib) = std::env::var("COILBOX_MAPFEATURES_LIB")
            .ok()
            .filter(|v| !v.is_empty())
        else {
            eprintln!("did nothing: set COILBOX_MAPFEATURES_LIB to a libunitsync to run it");
            return;
        };
        let scratch =
            std::env::temp_dir().join(format!("coilbox-mapfeatures-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&scratch);
        copy_tree(&fixture_dir(), &scratch);
        let cache = scratch.join("cache");

        let engine_dir = Path::new(&lib).parent().expect("the engine's folder");
        std::env::set_var("SPRING_ISOLATED", engine_dir);
        std::env::remove_var("COILBOX_EXTRA_DATADIRS");
        crate::enter_engine(&lib, scratch.to_str().expect("a UTF-8 path"));
        let us = unsafe { Unitsync::load(Path::new(&lib)) }.expect("unitsync");
        us.init(false, 0);
        let _ = us.drain_errors();

        let first = resolve(&us, "Map Features Fixture 1", Some(&cache));
        assert!(first.errors.is_empty(), "errors: {:?}", first.errors);
        let expected = expected_fixture_features();
        assert_eq!(first.features.len(), expected.len());
        for (got, want) in first.features.iter().zip(&expected) {
            assert_eq!(got.kind, want.kind);
            assert_eq!((got.x, got.y, got.z), (want.x, want.y, want.z));
            assert!((got.rotation - want.rotation).abs() < 1e-5);
            assert_eq!(got.source, want.source, "{} came from", got.kind);
        }
        assert_eq!(
            std::fs::read_dir(&cache).expect("the cache folder").count(),
            1,
            "the read left one entry"
        );

        // Take the map away: only the cache can answer now.
        std::fs::remove_dir_all(scratch.join("maps/map-features-fixture.sdd/mapconfig"))
            .expect("remove the feature placer files");
        std::fs::remove_file(scratch.join("maps/map-features-fixture.sdd/maps/placedfixture.smf"))
            .expect("remove the map file");
        let again = resolve(&us, "Map Features Fixture 1", Some(&cache));
        assert_eq!(again.features, first.features);

        let missing = resolve(&us, "No Such Map 9", Some(&cache));
        assert!(missing.features.is_empty());
        assert_eq!(
            missing.errors,
            vec!["no map named \"No Such Map 9\" is installed".to_string()]
        );

        us.uninit();
        std::mem::forget(us);
        let _ = std::fs::remove_dir_all(&scratch);
    }

    #[test]
    fn the_frontend_gets_the_type_under_a_type_key() {
        let one = PlacedFeature {
            kind: "geovent".into(),
            x: 8.0,
            y: 0.0,
            z: 16.0,
            rotation: 0.0,
            source: FeatureSource::FeaturePlacer,
        };
        let json = serde_json::to_value(&one).unwrap();
        assert_eq!(json["type"], "geovent");
        assert!(json.get("kind").is_none());
        assert_eq!(json["source"], "featurePlacer");
        let smf = PlacedFeature::default();
        assert_eq!(serde_json::to_value(&smf).unwrap()["source"], "smf");
    }

    /// [`FEATURE_PLACER_SCRIPT`] run in a plain Lua 5.1 with `VFS` stubbed, so
    /// what reaches Rust is what the Lua wrote. `files` maps a path to the Lua
    /// value `VFS.Include` hands back for it, as Lua source.
    fn run_script(files: &[(&str, &str)]) -> ScriptOut {
        let lua = mlua::Lua::new();
        let entries: String = files
            .iter()
            .map(|(path, value)| format!("['{path}'] = function() {value} end,"))
            .collect();
        lua.load(format!(
            r#"
            Spring = {{ Echo = function() end, Log = function() end }}
            Engine = {{ gameSpeed = 30 }}
            local files = {{ {entries} }}
            VFS = {{
              FileExists = function(name) return files[name] ~= nil end,
              Include = function(name)
                if not files[name] then error(name .. ' is not in the archive') end
                return files[name]()
              end,
            }}
            "#
        ))
        .exec()
        .unwrap();
        let script = format!(
            "{}{}{}{}",
            crate::lua::CHUNKED_RESULT,
            crate::lua::DEFS_ENV_SHIM,
            crate::unitdefs::JSON_ENCODER,
            FEATURE_PLACER_SCRIPT
        );
        let out: mlua::Table = lua.load(script).eval().unwrap();
        ScriptOut {
            result: out.get::<String>("result1").ok(),
            error: out.get::<String>("__error").ok(),
        }
    }

    /// What the script's result table held.
    struct ScriptOut {
        result: Option<String>,
        error: Option<String>,
    }

    fn placer_doc(out: &ScriptOut) -> PlacerDoc {
        parse_placer_doc(out.result.as_deref().expect("a result")).unwrap()
    }

    #[test]
    fn the_script_follows_config_lua_to_the_file_it_names() {
        let out = run_script(&[
            (
                "mapconfig/featureplacer/config.lua",
                "return VFS.Include('mapconfig/featureplacer/set.lua')",
            ),
            (
                "mapconfig/featureplacer/set.lua",
                r#"return { unitlist = { { name = 'u', x = 1, z = 1 } },
                   objectlist = { { name = 'Rock', x = 103, z = 7850.5, rot = -11866 },
                                  { name = 'tree', x = 5, z = 6 } } }"#,
            ),
        ]);
        let doc = placer_doc(&out);
        assert_eq!(
            doc.features,
            vec![
                ("Rock".to_string(), 103.0, 7850.5, -11866.0),
                ("tree".to_string(), 5.0, 6.0, 0.0),
            ]
        );
        assert!(doc.notes.is_empty());
    }

    #[test]
    fn the_parts_of_a_door_that_its_state_does_not_show_are_left_out() {
        let set = r#"return { objectlist = {
            { name = 'cbi_door_96_frame', x = 45.25, z = 8 },
            { name = 'cbi_door_96_leaf', x = 45.25, z = 8 },
            { name = 'cbi_door_96_lamp_open', x = 45.25, z = 8 },
            { name = 'cbi_door_96_lamp_shut', x = 45.25, z = 8 },
            { name = 'cbi_door_96_leaf', x = 64, z = 8 } } }"#;
        let rooms = |state: &str| {
            format!(
                "return {{ doors = {{ {{ state = '{state}', parts = {{
                    leaf = {{ 'cbi_door_96_leaf', 45.25, 8 }},
                    open = {{ 'cbi_door_96_lamp_open', 45.25, 8 }},
                    shut = {{ 'cbi_door_96_lamp_shut', 45.25, 8 }} }} }} }} }}"
            )
        };
        let shown = |rooms: &str| -> Vec<String> {
            let out = run_script(&[
                ("mapconfig/featureplacer/config.lua", set),
                ("mapconfig/coilbox_rooms.lua", rooms),
            ]);
            let names = placer_doc(&out).features.into_iter().map(|row| row.0);
            names.map(|name| name.replace("cbi_door_96_", "")).collect()
        };
        // The last leaf is of another door, which no list has.
        let [frame, leaf, open, shut] =
            ["frame", "leaf", "lamp_open", "lamp_shut"].map(|part| format!("cbi_door_96_{part}"));
        assert_eq!(shown(&rooms("open")), ["frame", "lamp_open", "leaf"]);
        assert_eq!(
            shown(&rooms("shut")),
            ["frame", "leaf", "lamp_shut", "leaf"]
        );
        assert_eq!(shown(&rooms("barrier")), ["frame", "lamp_shut", "leaf"]);
        assert_eq!(shown("error('boom')").len(), 5);
        assert_eq!(
            shown("return { doors = { 7, { state = 'open' } } }").len(),
            5
        );
    }

    #[test]
    fn a_map_with_no_feature_placer_places_nothing_and_says_nothing() {
        let out = run_script(&[]);
        let doc = placer_doc(&out);
        assert!(doc.features.is_empty());
        assert!(doc.notes.is_empty());
        assert!(out.error.is_none());
    }

    #[test]
    fn a_config_with_no_objectlist_places_nothing() {
        let out = run_script(&[(
            "mapconfig/featureplacer/config.lua",
            "return { unitlist = {} }",
        )]);
        assert!(placer_doc(&out).features.is_empty());
    }

    #[test]
    fn entries_with_no_name_or_position_are_left_out_and_counted() {
        let out = run_script(&[(
            "mapconfig/featureplacer/config.lua",
            r#"return { objectlist = {
                 { name = 'ok', x = 1, z = 2, rot = 3 },
                 { x = 1, z = 2 },
                 { name = 'no_z', x = 1 },
                 { name = '', x = 1, z = 2 },
                 { name = 'far', x = 1 / 0, z = 2 },
                 'not a table',
               } }"#,
        )]);
        let doc = placer_doc(&out);
        assert_eq!(doc.features, vec![("ok".to_string(), 1.0, 2.0, 3.0)]);
        assert_eq!(doc.notes.len(), 1);
        assert!(
            doc.notes[0].contains("5 objectlist entries"),
            "{:?}",
            doc.notes
        );
    }

    #[test]
    fn a_config_that_raises_is_an_error_not_an_empty_list() {
        let out = run_script(&[("mapconfig/featureplacer/config.lua", "error('boom')")]);
        let error = out.error.expect("an error");
        assert!(error.contains("boom"), "got: {error}");
    }

    #[test]
    fn a_config_that_returns_no_table_or_a_bad_objectlist_is_an_error() {
        let out = run_script(&[("mapconfig/featureplacer/config.lua", "return 5")]);
        assert!(out.error.expect("an error").contains("not a table"));
        let out = run_script(&[(
            "mapconfig/featureplacer/config.lua",
            "return { objectlist = 'rocks' }",
        )]);
        assert!(out.error.expect("an error").contains("objectlist"));
    }
}
