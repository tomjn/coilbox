//! Integration tests over the public `SpringLua` API, driven by checked-in
//! fixtures under `tests/fixtures/`.

use std::path::PathBuf;

use coilbox_springlua::SpringLua;
use serde::Deserialize;

fn fixture(sub: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures")
        .join(sub)
}

fn read(sub: &str, file: &str) -> String {
    std::fs::read_to_string(fixture(sub).join(file)).expect("fixture readable")
}

// Mirrors the lowercase, nested shape Spring config deserializes into.
#[derive(Deserialize, Default, Debug)]
#[serde(default)]
struct Info {
    name: Option<String>,
    version: Option<String>,
    voidwater: Option<bool>,
    smf: Smf,
    water: Water,
    atmosphere: Atmosphere,
    lighting: Lighting,
}

#[derive(Deserialize, Default, Debug)]
#[serde(default)]
struct Smf {
    minheight: Option<f64>,
    maxheight: Option<f64>,
}

#[derive(Deserialize, Default, Debug)]
#[serde(default)]
struct Water {
    surfacecolor: Option<[f32; 3]>,
    surfacealpha: Option<f32>,
}

#[derive(Deserialize, Default, Debug)]
#[serde(default)]
struct Atmosphere {
    skycolor: Option<[f32; 3]>,
    fogcolor: Option<[f32; 3]>,
    suncolor: Option<[f32; 3]>,
}

#[derive(Deserialize, Default, Debug)]
#[serde(default)]
struct Lighting {
    sundir: Option<[f32; 3]>,
}

#[test]
fn self_contained_mapinfo() {
    let dir = fixture("selfcontained");
    let lua = SpringLua::new(&dir).unwrap();
    let info: Info = lua
        .eval_to(&read("selfcontained", "mapinfo.lua"), "mapinfo.lua")
        .unwrap();

    // Mixed-case source keys come through lowercased.
    assert_eq!(info.name.as_deref(), Some("Self Contained"));
    assert_eq!(info.version.as_deref(), Some("2.1"));
    assert_eq!(info.voidwater, Some(true));
    assert_eq!(info.smf.minheight, Some(-300.0));
    assert_eq!(info.smf.maxheight, Some(1150.0));
    // {r,g,b} colour survives as a 3-element array.
    assert_eq!(info.water.surfacecolor, Some([0.75, 0.8, 0.85]));
    assert_eq!(info.water.surfacealpha, Some(0.55));
    assert_eq!(info.atmosphere.skycolor, Some([0.64, 0.55, 0.43]));
    assert_eq!(info.atmosphere.fogcolor, Some([0.07, 0.06, 0.05]));
    assert_eq!(info.lighting.sundir, Some([-0.5, 0.53, -0.79]));
}

#[test]
fn mapinfo_via_vfs_include() {
    // The height range lives in a sibling file reached through VFS.Include —
    // the case the literal scanner fundamentally could not resolve.
    let dir = fixture("withinclude");
    let lua = SpringLua::new(&dir).unwrap();
    let info: Info = lua
        .eval_to(&read("withinclude", "mapinfo.lua"), "mapinfo.lua")
        .unwrap();

    assert_eq!(info.name.as_deref(), Some("With Include"));
    assert_eq!(info.voidwater, Some(false));
    assert_eq!(info.smf.minheight, Some(100.0));
    assert_eq!(info.smf.maxheight, Some(800.0));
}

/// Text handed in for a file is what `VFS` reads, for an edit not yet written
/// (issue #3021). The key is spelled as the disk spells it, whatever the Lua
/// asks for, and a file that does not exist yet can be handed in too.
#[test]
fn files_handed_in_are_read_in_place_of_the_disk() {
    let dir = fixture("withinclude");
    let files = [
        (
            dir.join("sub/extra.lua"),
            "return { minh = 5, maxh = 900 }".to_string(),
        ),
        (dir.join("sub/new.lua"), "return 7".to_string()),
    ];
    let lua = SpringLua::with_files(&dir, files.into_iter().collect()).unwrap();
    let info: Info = lua
        .eval_to(&read("withinclude", "mapinfo.lua"), "mapinfo.lua")
        .unwrap();
    assert_eq!(info.smf.minheight, Some(5.0));
    assert_eq!(info.smf.maxheight, Some(900.0));

    let found: serde_json::Value = lua
        .eval_value_raw(
            "return { VFS.FileExists('SUB/new.lua'), VFS.Include('sub/NEW.lua'), VFS.LoadFile('Sub/Extra.lua') }",
            "probe",
        )
        .unwrap();
    assert_eq!(
        found,
        serde_json::json!([true, 7, "return { minh = 5, maxh = 900 }"])
    );
}

#[test]
fn modinfo_generalises() {
    #[derive(Deserialize, Debug)]
    struct Mod {
        name: String,
        version: String,
        modtype: i64,
    }
    let dir = fixture("modinfo");
    let lua = SpringLua::new(&dir).unwrap();
    let m: Mod = lua
        .eval_to(&read("modinfo", "modinfo.lua"), "modinfo.lua")
        .unwrap();
    assert_eq!(m.name, "Test Game");
    assert_eq!(m.version, "1.0");
    assert_eq!(m.modtype, 1);
}

#[test]
fn dangerous_stdlib_is_absent() {
    let dir = fixture("selfcontained");
    let lua = SpringLua::new(&dir).unwrap();
    #[derive(Deserialize, Debug)]
    struct Probe {
        os: bool,
        io: bool,
        package: bool,
        load: bool,
        dofile: bool,
    }
    let probe: Probe = lua
        .eval_to(
            r#"return {
                os = os ~= nil,
                io = io ~= nil,
                package = package ~= nil,
                load = load ~= nil,
                dofile = dofile ~= nil,
            }"#,
            "probe",
        )
        .unwrap();
    assert!(!probe.os, "os must be absent");
    assert!(!probe.io, "io must be absent");
    assert!(!probe.package, "package must be absent");
    assert!(!probe.load, "load must be absent");
    assert!(!probe.dofile, "dofile must be absent");
}

#[test]
fn vfs_cannot_escape_root() {
    // LoadFile of an escaping path resolves to nil (no read), and Include errors.
    let dir = fixture("withinclude").join("sub"); // root one level deep
    let lua = SpringLua::new(&dir).unwrap();

    #[derive(Deserialize, Debug)]
    struct R {
        escaped: bool,
    }
    let r: R = lua
        .eval_to(
            r#"return { escaped = VFS.LoadFile("../mapinfo.lua") ~= nil }"#,
            "escape-probe",
        )
        .unwrap();
    assert!(!r.escaped, "../ traversal must not read outside root");

    let err = lua.eval_value(r#"return VFS.Include("../mapinfo.lua")"#, "escape-include");
    assert!(err.is_err(), "Include must reject ../ traversal");
}

#[test]
fn infinite_loop_is_aborted() {
    let dir = fixture("selfcontained");
    let lua = SpringLua::new(&dir).unwrap();
    let res = lua.eval_value("while true do end return 1", "loop");
    assert!(res.is_err(), "runaway loop must hit the instruction cap");
}

/// The contract the scenario validator reads against: a compiled mission pulled
/// through `VFS.Include` the way the runtime's gadget pulls it, with its keys as
/// authored. The fixture is real emitter output (`compileScenario`), so this
/// test is what pins the Lua-to-JSON shape the TypeScript walker expects.
#[test]
fn include_value_reads_a_compiled_mission_as_authored() {
    let dir = fixture("mission");
    let lua = SpringLua::new(&dir).unwrap();
    let m = lua.include_value("missions/demo/mission.lua").unwrap();

    // Mixed-case keys survive: lowercasing them would rename author data.
    assert_eq!(m["schemaVersion"], serde_json::json!(1));
    assert_eq!(m["actors"][0]["unitDef"], serde_json::json!("armcom"));
    assert_eq!(
        m["teams"]["Enemy-1"]["noCommander"],
        serde_json::json!(true)
    );
    assert_eq!(m["vars"]["Alarm"], serde_json::json!(0));

    // Registries are arrays, author-keyed tables are objects.
    assert!(m["zones"].is_array());
    assert_eq!(m["zones"][0]["id"], serde_json::json!("gate"));
    assert!(m["teams"].is_object());
    assert_eq!(m["teams"]["player"]["team"], serde_json::json!(0));

    // A teams entry the launcher gives no slot keeps its key and carries no
    // `team`, which is what the validator reports. An empty Lua table has no
    // way to say whether it was a list or a record, so record what it becomes.
    assert_eq!(m["teams"]["ghost"], serde_json::json!({}));
    assert_eq!(m["restrictions"], serde_json::json!({}));

    // `repeat` is a Lua keyword, so it is emitted bracketed and reads back plain.
    assert_eq!(m["triggers"][0]["repeat"], serde_json::json!(false));
    assert_eq!(
        m["triggers"][0]["actions"][0]["params"]["group"],
        serde_json::json!("wave1")
    );
}

#[test]
fn include_value_rejects_a_path_outside_the_root() {
    let dir = fixture("mission").join("missions");
    let lua = SpringLua::new(&dir).unwrap();
    assert!(lua.include_value("../missions/demo/mission.lua").is_err());
}

#[test]
fn include_value_errors_on_a_missing_file() {
    let dir = fixture("mission");
    let lua = SpringLua::new(&dir).unwrap();
    assert!(lua.include_value("missions/nope/mission.lua").is_err());
}

/// A patch against one weapon of several, which is the shape that sent
/// coilbox's own preflight into a parse error (issue #2964). JSON has no
/// integer keys, so a table with `[2]` and no `[1]` only crosses once they
/// are numbered as strings.
#[test]
fn a_numbered_table_with_a_gap_crosses_as_string_keys() {
    let dir = fixture("selfcontained");
    let lua = SpringLua::new(&dir).unwrap();
    let value = lua
        .eval_expr_value(
            "{ armcom = { weapons = { [2] = { name = 'CANNON' } } } }",
            "patch",
        )
        .expect("eval");
    assert_eq!(
        value["armcom"]["weapons"]["2"]["name"],
        serde_json::json!("CANNON")
    );
}

/// A real sequence keeps its shape, so nothing that already read a decoded
/// array has to change.
#[test]
fn a_real_sequence_still_crosses_as_an_array() {
    let dir = fixture("selfcontained");
    let lua = SpringLua::new(&dir).unwrap();
    let value = lua
        .eval_expr_value("{ buildoptions = { 'armsolar', 'armlab' } }", "seq")
        .expect("eval");
    assert_eq!(
        value["buildoptions"],
        serde_json::json!(["armsolar", "armlab"])
    );
}

#[test]
fn non_returning_chunk_errors() {
    let dir = fixture("selfcontained");
    let lua = SpringLua::new(&dir).unwrap();
    let res: coilbox_springlua::Result<Info> = lua.eval_to("local x = 1", "noreturn");
    assert!(
        res.is_err(),
        "a chunk that returns nothing is an error (caller falls back)"
    );
}

/// `Game` is absent until a caller sets it, and then holds the map constants a
/// map file reads, under the engine's names.
#[test]
fn set_game_puts_the_map_constants_on_game() {
    let dir = fixture("selfcontained");
    let lua = SpringLua::new(&dir).unwrap();
    let before = lua
        .eval_value_raw("return { game = Game == nil }", "before")
        .expect("eval");
    assert_eq!(before["game"], serde_json::json!(true));

    lua.set_game(&coilbox_springlua::GameConstants {
        map_name: "Dockside v2".into(),
        map_size_x: 7168.0,
        map_size_z: 6144.0,
    })
    .unwrap();
    let after = lua
        .eval_value_raw(
            "return { name = Game.mapName, half = Game.mapSizeX / 2, z = Game.mapSizeZ }",
            "after",
        )
        .expect("eval");
    assert_eq!(
        after,
        serde_json::json!({ "name": "Dockside v2", "half": 3584, "z": 6144 })
    );
}

#[test]
fn a_syntax_check_runs_nothing() {
    let lua = SpringLua::new(fixture("selfcontained")).unwrap();
    lua.check_syntax("ran = true", "assignment").unwrap();
    let out = lua
        .eval_value_raw("return { ran = ran ~= nil }", "after")
        .unwrap();
    assert_eq!(out["ran"], serde_json::json!(false));
}

#[test]
fn a_syntax_error_names_the_file_and_its_line() {
    let lua = SpringLua::new(fixture("selfcontained")).unwrap();
    let error = lua
        .check_syntax("local x = 1\nlocal = 2", "units/a.lua")
        .unwrap_err()
        .to_string();
    assert!(error.contains("units/a.lua"), "{error}");
    assert!(error.contains(":2:"), "{error}");
}

#[test]
fn a_syntax_check_takes_only_source_text() {
    let lua = SpringLua::new(fixture("selfcontained")).unwrap();
    let error = lua
        .check_syntax("\u{1b}Lua", "compiled")
        .unwrap_err()
        .to_string();
    assert!(error.contains("binary"), "{error}");
}

#[test]
fn a_vm_over_its_memory_limit_fails_with_an_error() {
    let lua = SpringLua::new(fixture("selfcontained")).unwrap();
    let src = "return { text = string.rep('a', 4000000) }";
    lua.eval_value_raw(src, "no limit").unwrap();
    lua.set_memory_limit(2_000_000).unwrap();
    assert!(lua.eval_value_raw(src, "limited").is_err());
}

#[test]
fn a_vm_over_its_time_limit_fails_with_an_error() {
    let lua = SpringLua::new(fixture("selfcontained")).unwrap();
    let src = "local n = 0; for i = 1, 100000 do n = n + 1 end; return { n = n }";
    lua.eval_value_raw(src, "no limit").unwrap();
    lua.set_time_limit(std::time::Duration::ZERO);
    let error = lua.eval_value_raw(src, "limited").unwrap_err().to_string();
    assert!(error.contains("it ran for more than"), "{error}");
}

/// What a compiled Lua file starts with.
const COMPILED: &str = "\u{1b}Lua";

#[test]
fn every_eval_takes_only_source_text() {
    let lua = SpringLua::new(fixture("selfcontained")).unwrap();
    for result in [
        lua.eval_to::<serde_json::Value>(COMPILED, "compiled"),
        lua.eval_value(COMPILED, "compiled"),
        lua.eval_value_raw(COMPILED, "compiled"),
    ] {
        let error = result.unwrap_err().to_string();
        assert!(error.contains("binary chunk"), "{error}");
    }
}

#[test]
fn vfs_include_takes_only_source_text() {
    let dir = fixture("withinclude");
    let files = [(dir.join("compiled.lua"), COMPILED.to_string())];
    let lua = SpringLua::with_files(&dir, files.into_iter().collect()).unwrap();
    let error = lua.include_value("compiled.lua").unwrap_err().to_string();
    assert!(error.contains("binary chunk"), "{error}");
}
