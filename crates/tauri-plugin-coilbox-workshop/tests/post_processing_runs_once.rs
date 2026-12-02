//! A copy goes through the game's post-processing once, like its source
//! (issue #3054).
//!
//! The unit page reads every definition after the game's post files have run,
//! and a copy is made from that read. The copy then goes back into the game as
//! a definition of its own, and the post files run over it again. Balanced
//! Annihilation V15.9.8 multiplies every weapon's `cratermult` by 0.3 there,
//! and does it twice for a weapon a unit carries, so a copy that kept the
//! values the page showed would load with its crater multiplier cut a second
//! time.
//!
//! Each test here loads a game the way the engine's own `gamedata/unitdefs.lua`
//! and `gamedata/weapondefs.lua` do: the unit files, then the game's
//! `unitdefs_post.lua` with `UnitDefs` in scope, then the weapon files, then
//! its `weapondefs_post.lua`. It loads it once alone, which is what the
//! unitsync worker reads, and works out what the post files changed with the
//! worker's own code. It makes the copies the page would, from those values,
//! compiles the project, and loads the game again with the mutator's files on
//! top. The copy has to come out of that second load equal to its source.
//!
//! Two games. A small one written here, whose post files have Balanced
//! Annihilation's shape, runs everywhere. Balanced Annihilation itself runs
//! wherever V15.9.8 is installed, reading its real post files out of the
//! archive: its code is GPL and this repository is MIT, so none of it is
//! copied in.

use std::collections::BTreeMap;
use std::io::Read;
use std::path::PathBuf;

use coilbox_springlua::SpringLua;
use serde_json::{json, Map, Value};
use tauri_plugin_coilbox_workshop::loads_as::{
    compile_written, settle, DefTable, Outcome, Precision, ProbeReading, ProbeResult, ProbeRun,
    TypedField,
};
use tauri_plugin_coilbox_workshop::{compile, ModProject};

#[allow(dead_code)]
#[path = "../../coilbox-unitsync-worker/src/beforepost.rs"]
mod beforepost;

use beforepost::BeforePost;

/// A game's files, by path, and which of them are unit and weapon files.
struct Game {
    files: BTreeMap<String, String>,
    units: Vec<String>,
    weapons: Vec<String>,
}

/// One load of a game: the unit and weapon tables after post-processing, and
/// what the post files changed in them.
struct Loaded {
    units: Map<String, Value>,
    weapons: Map<String, Value>,
    before_post: BeforePost,
}

/// Load `game`, with `mutator`'s files on top of it, the way the engine's own
/// def loaders do. A mutator file of the same name as a game file takes its
/// place, which is what an archive depending on the game does.
fn load(game: &Game, mutator: &[(String, String)]) -> Loaded {
    let root = tempfile::tempdir().expect("tempdir");
    let mut files: BTreeMap<PathBuf, String> = game
        .files
        .iter()
        .map(|(path, text)| (root.path().join(path), text.clone()))
        .collect();
    let mut units = game.units.clone();
    let mut weapons = game.weapons.clone();
    for (path, text) in mutator {
        files.insert(root.path().join(path), text.clone());
        if path.starts_with("units/") && !units.contains(path) {
            units.push(path.clone());
        }
        // The weapon files an equipped weapon brings (issue #3068).
        if path.starts_with("weapons/") && !weapons.contains(path) {
            weapons.push(path.clone());
        }
    }
    let list = |paths: &[String]| {
        paths
            .iter()
            .map(|p| format!("{p:?}"))
            .collect::<Vec<_>>()
            .join(", ")
    };
    let source = format!(
        r#"(function()
  Spring.GetModOptions = function() return {{}} end
  Spring.Echo = function() end
  local function copy(v, seen)
    if type(v) ~= 'table' then return v end
    if seen[v] then return seen[v] end
    local out = {{}}
    seen[v] = out
    for k, x in pairs(v) do out[copy(k, seen)] = copy(x, seen) end
    return out
  end
  local function read(files)
    local out = {{}}
    for _, file in ipairs(files) do
      for name, def in pairs(VFS.Include(file)) do out[name] = def end
    end
    return out
  end
  DEFS = {{}}
  UnitDefs = read({{ {units} }})
  local rawUnits = copy(UnitDefs, {{}})
  VFS.Include('gamedata/unitdefs_post.lua')
  DEFS.unitDefs = UnitDefs
  UnitDefs = nil
  WeaponDefs = read({{ {weapons} }})
  local rawWeapons = copy(WeaponDefs, {{}})
  VFS.Include('gamedata/weapondefs_post.lua')
  return {{ units = DEFS.unitDefs, weapons = WeaponDefs, rawUnits = rawUnits, rawWeapons = rawWeapons }}
end)()"#,
        units = list(&units),
        weapons = list(&weapons),
    );
    let vm = SpringLua::with_files(root.path(), files).expect("vm");
    let out = vm
        .eval_expr_value(&source, "load.lua")
        .unwrap_or_else(|e| panic!("{e}"));
    let table = |key: &str| -> Map<String, Value> {
        out[key]
            .as_object()
            .cloned()
            .unwrap_or_else(|| panic!("{key} is not a table"))
    };
    let (units, weapons) = (table("units"), table("weapons"));
    let before_post = BeforePost::read(&units, &weapons, &table("rawUnits"), &table("rawWeapons"));
    Loaded {
        units,
        weapons,
        before_post,
    }
}

/// Compile `edits` and hand back the mutator's files.
fn mutator(edits: Value) -> Vec<(String, String)> {
    let project: ModProject = serde_json::from_value(json!({
        "name": "TEST post-processing (delete me)",
        "gameName": "Balanced Annihilation V15.9.8",
        "edits": edits,
    }))
    .expect("parse");
    compile(&project)
        .files
        .into_iter()
        .map(|file| (file.path, file.contents))
        .collect()
}

/// A copy of `source` under `key`, as the unit page makes one: the unit as the
/// worker read it, with a name of its own and what the post files changed.
fn copied_unit(game: &Loaded, source: &str, key: &str) -> Value {
    let mut def = game.units[source].clone();
    def["humanName"] = json!(format!("{source} copy"));
    json!({
        "key": key,
        "source": source,
        "replacesGameUnit": false,
        "def": def,
        "beforePost": game.before_post.units.get(source),
    })
}

/// A copy of the game weapon `source` into the library under `key`.
fn copied_weapon(game: &Loaded, source: &str, key: &str) -> Value {
    json!({
        "key": key,
        "source": source,
        "def": game.weapons[source],
        "beforePost": game.before_post.weapon_defs.get(source),
    })
}

/// A game with Balanced Annihilation V15.9.8's post-processing, cut down to
/// what matters here. `unitdefs_post.lua` runs `WeaponDef_Post` over each
/// weapon a unit carries, and `weapondefs_post.lua` puts those weapons into the
/// shared table, points each slot at one by full name, and runs
/// `WeaponDef_Post` over them again. So a weapon a unit carries has its crater
/// multiplier scaled twice and one out of `weapons/` once, as in the real game.
fn model_game() -> Game {
    let files: BTreeMap<String, String> = [
        (
            "gamedata/alldefs_post.lua",
            r#"
function UnitDef_Post(name, ud) end
function WeaponDef_Post(name, wd)
  wd.cratermult = (wd.cratermult or 1) * 0.3
end
"#,
        ),
        (
            "gamedata/unitdefs_post.lua",
            r#"
VFS.Include("gamedata/alldefs_post.lua")
for name, ud in pairs(UnitDefs) do
  UnitDef_Post(name, ud)
  if ud.weapondefs then
    for wname, wd in pairs(ud.weapondefs) do WeaponDef_Post(wname, wd) end
  end
end
"#,
        ),
        (
            "gamedata/weapondefs_post.lua",
            r#"
VFS.Include("gamedata/alldefs_post.lua")
for name, wd in pairs(WeaponDefs) do WeaponDef_Post(name, wd) end
for udName, ud in pairs(DEFS.unitDefs) do
  if type(ud.weapondefs) == 'table' then
    for wdName, wd in pairs(ud.weapondefs) do
      local fullName = udName .. '_' .. wdName
      WeaponDefs[fullName] = wd
      WeaponDef_Post(fullName, wd)
    end
  end
  if type(ud.weapons) == 'table' then
    for i = 1, 32 do
      local w = ud.weapons[i]
      if type(w) == 'table' then
        if type(w.def) == 'string' then
          local fullName = udName .. '_' .. string.lower(w.def)
          if type(WeaponDefs[fullName]) == 'table' then w.name = fullName end
        end
        w.def = nil
      end
    end
  end
  for _, f in ipairs({ 'explodeas', 'selfdestructas' }) do
    if type(ud[f]) == 'string' and WeaponDefs[udName .. '_' .. ud[f]] then
      ud[f] = udName .. '_' .. ud[f]
    end
  end
end
"#,
        ),
        (
            "units/armbrtha.lua",
            r#"return { armbrtha = {
  humanName = "Big Bertha",
  weapons = { [1] = { def = "ARM_BERTHACANNON", onlytargetcategory = "SURFACE" } },
  weapondefs = { arm_berthacannon = { cratermult = 0.1, range = 4650 } },
} }"#,
        ),
        (
            "units/armcom.lua",
            r#"return { armcom = {
  humanName = "Commander",
  explodeas = "COMMANDER_BLAST",
  selfdestructas = "COMMANDER_BLAST",
  weapons = {
    [1] = { def = "ARMCOMLASER", onlytargetcategory = "NOTSUB" },
    [2] = { def = "ARMCOMSEALASER" },
  },
  weapondefs = {
    armcomlaser = { range = 300 },
    armcomsealaser = { cratermult = 0, range = 260 },
  },
} }"#,
        ),
        (
            "weapons/commander_blast.lua",
            r#"return { commander_blast = { cratermult = 3, areaofeffect = 720 } }"#,
        ),
    ]
    .into_iter()
    .map(|(path, text)| (path.to_string(), text.to_string()))
    .collect();
    Game {
        files,
        units: vec!["units/armbrtha.lua".into(), "units/armcom.lua".into()],
        weapons: vec!["weapons/commander_blast.lua".into()],
    }
}

/// Balanced Annihilation V15.9.8's own post files, the two units the checks
/// use and every weapon out of its `weapons/` folder, read out of the
/// installed archive. `None` where it is not installed.
fn balanced_annihilation() -> Option<Game> {
    let path = std::env::var_os("COILBOX_BA_ARCHIVE")
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("HOME").map(|home| {
                PathBuf::from(home).join(".spring/games/balanced_annihilation-v15.9.8.sdz")
            })
        })?;
    let file = std::fs::File::open(&path).ok()?;
    let mut archive = zip::ZipArchive::new(file).expect("a zip");
    let wanted = [
        "gamedata/alldefs_post.lua",
        "gamedata/unitdefs_post.lua",
        "gamedata/weapondefs_post.lua",
        "gamedata/post_save_to_customparams.lua",
        "units/armbrtha.lua",
        "units/armcom.lua",
    ];
    let mut files = BTreeMap::new();
    let mut weapons = Vec::new();
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).expect("an entry");
        let name = entry.name().expect("a name").into_owned();
        let weapon = name.starts_with("weapons/") && name.ends_with(".lua");
        if !wanted.contains(&name.as_str()) && !weapon {
            continue;
        }
        let mut text = String::new();
        entry.read_to_string(&mut text).expect("utf-8 Lua");
        if weapon {
            weapons.push(name.clone());
        }
        files.insert(name, text);
    }
    assert_eq!(
        files.len() - weapons.len(),
        wanted.len(),
        "{} is missing a file this test reads",
        path.display()
    );
    weapons.sort();
    Some(Game {
        files,
        units: vec!["units/armbrtha.lua".into(), "units/armcom.lua".into()],
        weapons,
    })
}

fn cratermult(weapons: &Map<String, Value>, name: &str) -> Value {
    weapons
        .get(name)
        .unwrap_or_else(|| panic!("no weapon {name}"))
        .get("cratermult")
        .cloned()
        .unwrap_or(Value::Null)
}

/// A copied unit loads with the weapon its source has. With nothing else in
/// the project the mutator has no post file, so the game's own
/// `unitdefs_post.lua` runs over the copy, as it does over the source.
fn a_copied_unit_loads_like_its_source(game: &Game) {
    let alone = load(game, &[]);
    let files = mutator(json!({
        "clones": { "armbrtha2": copied_unit(&alone, "armbrtha", "armbrtha2") }
    }));
    assert!(
        files
            .iter()
            .all(|(path, _)| path != "gamedata/unitdefs_post.lua"),
        "a copy on its own needs no post file"
    );
    let modded = load(game, &files);
    let source = "armbrtha_arm_berthacannon";
    let copy = "armbrtha2_arm_berthacannon";
    assert_eq!(
        cratermult(&modded.weapons, copy),
        cratermult(&alone.weapons, source),
        "the copy's crater multiplier against the game's own"
    );
    assert_eq!(modded.weapons[copy], modded.weapons[source]);
    assert_eq!(
        modded.units["armbrtha2"]["weapons"][0]["name"],
        json!(copy),
        "the copy's slot fires its own weapon"
    );
    // The whole unit, not only the weapon, apart from its name and the prefix
    // on the weapons it carries.
    let unnamed = |unit: &Value, prefix: &str| {
        let text = serde_json::to_string(unit)
            .expect("json")
            .replace(prefix, "UNIT_");
        let mut unit: Map<String, Value> = serde_json::from_str(&text).expect("json");
        unit.retain(|k, _| !matches!(k.to_lowercase().as_str(), "name" | "humanname"));
        unit
    };
    assert_eq!(
        unnamed(&modded.units["armbrtha2"], "armbrtha2_"),
        unnamed(&alone.units["armbrtha"], "armbrtha_"),
    );
}

/// Library weapons equipped into a game unit load equal to the weapons they
/// were copied from. The equip is a block in the mutator's post file, which
/// takes the place of the game's own, so both the copies and their sources
/// miss the game's `unitdefs_post.lua` and are compared within one load.
fn library_weapons_load_like_their_sources(game: &Game) {
    let alone = load(game, &[]);
    let files = mutator(json!({
        "weapons": {
            "berthacannon_copy": copied_weapon(&alone, "armbrtha_arm_berthacannon", "berthacannon_copy"),
            "armcomlaser_copy": copied_weapon(&alone, "armcom_armcomlaser", "armcomlaser_copy"),
        },
        "equipped": { "armcom": { "0": "berthacannon_copy", "1": "armcomlaser_copy" } }
    }));
    let modded = load(game, &files);
    for (copy, source) in [
        ("armcom_berthacannon_copy", "armbrtha_arm_berthacannon"),
        ("armcom_armcomlaser_copy", "armcom_armcomlaser"),
    ] {
        assert_eq!(
            modded.weapons[copy], modded.weapons[source],
            "{copy} against {source}"
        );
    }
    assert_eq!(
        modded.units["armcom"]["weapons"][0]["name"],
        json!("armcom_berthacannon_copy")
    );
}

/// A copy of a shared explosion out of `weapons/`, made one unit's death
/// explosion (issue #2642), loads equal to the explosion it was copied from,
/// and that unit dies as it. Its self-destruct still names the game's own. As
/// with the weapons above, the equip is a block in the mutator's post file,
/// so the copy and its source are compared within one load.
fn a_death_explosion_loads_like_its_source(game: &Game) {
    let alone = load(game, &[]);
    let files = mutator(json!({
        "weapons": {
            "commander_blast_copy": copied_weapon(&alone, "commander_blast", "commander_blast_copy"),
        },
        "equipped": { "armcom": { "explodeas": "commander_blast_copy" } }
    }));
    let modded = load(game, &files);
    let copy = "armcom_commander_blast_copy";
    assert_eq!(modded.units["armcom"]["explodeas"], json!(copy));
    assert_eq!(
        modded.units["armcom"]["selfdestructas"],
        alone.units["armcom"]["selfdestructas"]
    );
    assert_eq!(modded.weapons[copy], modded.weapons["commander_blast"]);
    assert_eq!(
        modded.weapons["commander_blast"],
        alone.weapons["commander_blast"]
    );
}

/// The weapon files a mutator ships for its equipped weapons (issue #3068)
/// change nothing in a game whose `weapondefs_post.lua` adds a unit's own
/// weapons to the shared table itself: its post file writes the unit's entry
/// over each one under the same name. Every unit and weapon loads the same
/// with them as without them.
fn weapon_files_change_nothing(game: &Game) {
    let alone = load(game, &[]);
    let files = mutator(json!({
        "weapons": {
            "berthacannon_copy": copied_weapon(&alone, "armbrtha_arm_berthacannon", "berthacannon_copy"),
            "commander_blast_copy": copied_weapon(&alone, "commander_blast", "commander_blast_copy"),
        },
        "equipped": { "armcom": { "0": "berthacannon_copy", "explodeas": "commander_blast_copy" } }
    }));
    let without: Vec<(String, String)> = files
        .iter()
        .filter(|(path, _)| !path.starts_with("weapons/"))
        .cloned()
        .collect();
    assert_eq!(files.len() - without.len(), 2, "two weapon files");
    let with_them = load(game, &files);
    let without_them = load(game, &without);
    assert_eq!(with_them.units, without_them.units);
    assert_eq!(with_them.weapons, without_them.weapons);
    assert!(with_them.weapons.contains_key("armcom_berthacannon_copy"));
}

#[test]
fn weapon_files_change_nothing_in_a_game_that_adds_unit_weapons_itself() {
    weapon_files_change_nothing(&model_game());
}

#[test]
#[ignore = "needs Balanced Annihilation V15.9.8 in ~/.spring/games"]
fn weapon_files_change_nothing_in_balanced_annihilation() {
    let Some(game) = balanced_annihilation() else {
        eprintln!("Balanced Annihilation V15.9.8 is not installed, so this checks nothing");
        return;
    };
    weapon_files_change_nothing(&game);
}

/// What a crater multiplier typed on a copy of the Big Bertha loads as, once
/// with the copy alone in the project and once beside a field change on
/// another unit (issue #3057).
///
/// The field change makes the mutator ship `gamedata/unitdefs_post.lua`,
/// which covers the game's own (`src/workshop/postHook.ts`), so the game's
/// unit post-processing no longer runs over the copy. The same typed value
/// then loads as a different number. This is why coilbox writes a typed value
/// as typed and says beside the field that the game may change it, rather
/// than writing a value worked out to load as the typed one: what the game
/// does to it is not a fact about the game and the field alone.
fn typed_crater_multiplier(game: &Game) -> (f64, f64) {
    let alone = load(game, &[]);
    let mut clone = copied_unit(&alone, "armbrtha", "armbrtha2");
    clone["def"]["weapondefs"]["arm_berthacannon"]["cratermult"] = json!(0.5);
    let typed = json!({ "armbrtha2": { "weapondefs.arm_berthacannon.cratermult": 0.5 } });
    let read = |edits: Value| {
        let modded = load(game, &mutator(edits));
        cratermult(&modded.weapons, "armbrtha2_arm_berthacannon")
            .as_f64()
            .expect("a number")
    };
    let copy_alone = read(json!({
        "clones": { "armbrtha2": clone.clone() },
        "overrides": typed.clone(),
    }));
    let mut overrides = typed;
    overrides["armcom"] = json!({ "maxdamage": 3001 });
    let beside_a_change = read(json!({
        "clones": { "armbrtha2": clone },
        "overrides": overrides,
    }));
    (copy_alone, beside_a_change)
}

#[test]
fn a_typed_value_loads_changed_and_by_how_much_depends_on_the_route() {
    let (alone, beside) = typed_crater_multiplier(&model_game());
    assert!((alone - 0.045).abs() < 1e-9, "alone: got {alone}");
    assert!(
        (beside - 0.15).abs() < 1e-9,
        "beside a change: got {beside}"
    );
}

#[test]
#[ignore = "needs Balanced Annihilation V15.9.8 in ~/.spring/games"]
fn a_typed_value_loads_changed_and_by_how_much_depends_on_the_route_in_balanced_annihilation() {
    let Some(game) = balanced_annihilation() else {
        eprintln!("Balanced Annihilation V15.9.8 is not installed, so this checks nothing");
        return;
    };
    let (alone, beside) = typed_crater_multiplier(&game);
    assert!((alone - 0.045).abs() < 1e-6, "alone: got {alone}");
    assert!(
        (beside - 0.15).abs() < 1e-6,
        "beside a change: got {beside}"
    );
}

/// A value at `path` inside `value`, the way the engine reads one: any
/// spelling of a key, and a step of digits as a position counted from zero
/// in a list.
fn read_path<'a>(value: &'a Value, path: &[String]) -> Option<&'a Value> {
    let mut at = value;
    for step in path {
        at = match at {
            Value::Array(items) => items.get(step.parse::<usize>().ok()?)?,
            Value::Object(map) => map.get(step).or_else(|| {
                map.iter()
                    .find(|(k, _)| k.eq_ignore_ascii_case(step))
                    .map(|(_, v)| v)
            })?,
            _ => return None,
        };
    }
    Some(at)
}

/// The loader `loads_as::settle` is handed in the app is the unitsync
/// worker, which runs the engine's own Lua. This one loads `game` the way
/// [`load`] does, in a stock Lua whose numbers are doubles.
fn loader(game: &Game) -> impl FnMut(&[ProbeRun]) -> Result<Vec<ProbeResult>, String> + '_ {
    move |runs: &[ProbeRun]| {
        Ok(runs
            .iter()
            .map(|run| {
                let files: Vec<(String, String)> = run
                    .files
                    .iter()
                    .map(|f| (f.path.clone(), f.contents.clone()))
                    .collect();
                let loaded = load(game, &files);
                let reads = run
                    .reads
                    .iter()
                    .map(|read| {
                        let table = match read.table {
                            DefTable::Units => &loaded.units,
                            DefTable::Weapons => &loaded.weapons,
                        };
                        let value = table
                            .iter()
                            .find(|(k, _)| k.eq_ignore_ascii_case(&read.key))
                            .and_then(|(_, def)| read_path(def, &read.path))
                            .and_then(Value::as_f64);
                        ProbeReading {
                            value,
                            equal: value == Some(read.expect),
                        }
                    })
                    .collect();
                ProbeResult { reads, error: None }
            })
            .collect())
    }
}

/// A crater multiplier typed on a copy of the Big Bertha loads as exactly the
/// typed value on the mutator route (issue #3059), both with the copy alone
/// in the project and beside a field change that makes the mutator cover the
/// game's `unitdefs_post.lua`. The two routes need different written values,
/// and each is checked by loading the game with the files the mutator would
/// carry, the same way it was worked out.
fn typed_crater_multiplier_loads_as_typed(game: &Game) {
    let alone = load(game, &[]);
    let mut clone = copied_unit(&alone, "armbrtha", "armbrtha2");
    clone["def"]["weapondefs"]["arm_berthacannon"]["cratermult"] = json!(0.5);
    let typed = json!({ "armbrtha2": { "weapondefs.arm_berthacannon.cratermult": 0.5 } });
    let mut beside = typed.clone();
    beside["armcom"] = json!({ "maxdamage": 3001 });
    let mut written_values = Vec::new();
    for overrides in [typed, beside] {
        let project: ModProject = serde_json::from_value(json!({
            "name": "TEST loads as typed (delete me)",
            "gameName": "Balanced Annihilation V15.9.8",
            "edits": { "clones": { "armbrtha2": clone.clone() }, "overrides": overrides },
        }))
        .expect("parse");
        let settled = settle(&project, Precision::F64, &mut loader(game)).expect("settle");
        let files: Vec<(String, String)> = compile_written(&project, &settled.written)
            .files
            .into_iter()
            .map(|file| (file.path, file.contents))
            .collect();
        let modded = load(game, &files);
        assert_eq!(
            cratermult(&modded.weapons, "armbrtha2_arm_berthacannon"),
            json!(0.5),
            "{:?}",
            settled.fields
        );
        let report = settled
            .fields
            .iter()
            .find(|f| matches!(&f.field, TypedField::Unit { unit, .. } if unit == "armbrtha2"))
            .expect("the crater multiplier");
        assert_eq!(report.outcome, Outcome::Written);
        written_values.push(report.written.expect("a written value"));
        // The unit field on the game's own unit needs nothing.
        assert!(settled
            .fields
            .iter()
            .filter(|f| matches!(&f.field, TypedField::Unit { unit, .. } if unit == "armcom"))
            .all(|f| f.outcome == Outcome::AsTyped));
    }
    assert_ne!(
        written_values[0], written_values[1],
        "the two routes need different values"
    );
}

#[test]
fn a_typed_value_loads_as_typed_on_the_mutator_route() {
    typed_crater_multiplier_loads_as_typed(&model_game());
}

#[test]
#[ignore = "needs Balanced Annihilation V15.9.8 in ~/.spring/games"]
fn a_typed_value_loads_as_typed_on_the_mutator_route_in_balanced_annihilation() {
    let Some(game) = balanced_annihilation() else {
        eprintln!("Balanced Annihilation V15.9.8 is not installed, so this checks nothing");
        return;
    };
    typed_crater_multiplier_loads_as_typed(&game);
}

#[test]
fn a_copied_unit_loads_like_its_source_in_a_game_that_scales_on_load() {
    a_copied_unit_loads_like_its_source(&model_game());
}

#[test]
fn library_weapons_load_like_their_sources_in_a_game_that_scales_on_load() {
    library_weapons_load_like_their_sources(&model_game());
}

/// The model game really does scale, so the two tests above could fail.
#[test]
fn the_model_game_scales_a_carried_weapon_twice() {
    let alone = load(&model_game(), &[]);
    let got = cratermult(&alone.weapons, "armbrtha_arm_berthacannon")
        .as_f64()
        .expect("a number");
    assert!((got - 0.009).abs() < 1e-9, "got {got}");
}

#[test]
#[ignore = "needs Balanced Annihilation V15.9.8 in ~/.spring/games"]
fn a_copied_unit_loads_like_its_source_in_balanced_annihilation() {
    let Some(game) = balanced_annihilation() else {
        eprintln!("Balanced Annihilation V15.9.8 is not installed, so this checks nothing");
        return;
    };
    a_copied_unit_loads_like_its_source(&game);
}

#[test]
#[ignore = "needs Balanced Annihilation V15.9.8 in ~/.spring/games"]
fn library_weapons_load_like_their_sources_in_balanced_annihilation() {
    let Some(game) = balanced_annihilation() else {
        eprintln!("Balanced Annihilation V15.9.8 is not installed, so this checks nothing");
        return;
    };
    library_weapons_load_like_their_sources(&game);
}

#[test]
fn a_death_explosion_loads_like_its_source_in_a_game_that_scales_on_load() {
    a_death_explosion_loads_like_its_source(&model_game());
}

#[test]
#[ignore = "needs Balanced Annihilation V15.9.8 in ~/.spring/games"]
fn a_death_explosion_loads_like_its_source_in_balanced_annihilation() {
    let Some(game) = balanced_annihilation() else {
        eprintln!("Balanced Annihilation V15.9.8 is not installed, so this checks nothing");
        return;
    };
    a_death_explosion_loads_like_its_source(&game);
}
