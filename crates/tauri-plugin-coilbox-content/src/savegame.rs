//! Local singleplayer savegames: list the engine's `Saves/` folder and read each
//! save's map/game metadata. Two formats (confirmed against RecoilEngine's
//! `LoadSaveHandler`):
//!
//! - `.ssf` (Creg): gzip stream that opens with four NUL-terminated strings —
//!   sync-version, the start-script, the mod name, the map name.
//! - `.slsf` (Lua): zip archive whose `Spring/startscript.0` member is the
//!   start-script.
//!
//! Both ultimately carry the same start-script TDF that replays do, so map/game
//! extraction reuses [`crate::demo::script_map_and_game`]. The engine resumes a
//! save the same way it plays a replay: the save path is passed as the positional
//! launch argument (it dispatches on the `.ssf`/`.slsf` extension), so launching
//! lives in the play plugin, not here.

use coilbox_replay::demofile::{find_game, index_suffix, parse_tdf};
use flate2::read::GzDecoder;
use picoframe_core::CliResult;
use serde::Serialize;
use serde_json::json;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

/// The engine's savegame folder, relative to a content root's write dir.
const SAVE_DIR: &str = "Saves";
const SAVE_EXTS: &[&str] = &[".ssf", ".slsf"];

/// How many decompressed/zip bytes of a save to scan for the start-script prefix.
/// Start-scripts are a few KB; this bounds the read so a multi-MB save isn't fully
/// decompressed just to read its header strings.
const META_SCAN_CAP: usize = 256 * 1024;

/// The `Spring/startscript.0` member of a `.slsf` zip (RecoilEngine `PREFIX`).
const SLSF_SCRIPT_MEMBER: &str = "Spring/startscript.0";

/// Which engine format a save is in.
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SaveFormat {
    Ssf,
    Slsf,
}

/// One player or AI in a save, with the team it plays on.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SaveSide {
    pub name: String,
    pub ai: bool,
    pub team: i32,
    pub ally_team: i32,
    /// The faction name the script gives, unrenamed.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub side: Option<String>,
    /// Normalised 0..1, as the replay roster gives it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rgb_color: Option<[f32; 3]>,
}

/// One savegame on disk, with best-effort map/game metadata. `modifiedMs` (the file
/// mtime) is the save's date.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveFile {
    pub filename: String,
    pub path: String,
    pub size_bytes: u64,
    pub modified_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub map_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub game_type: Option<String>,
    pub format: SaveFormat,
    /// The first string of a `.ssf`. A `.slsf` holds none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub engine_version: Option<String>,
    /// Every player and AI that has a team. Empty when the script can't be read.
    pub sides: Vec<SaveSide>,
    /// The team of the player `MyPlayerName` names. Absent for a spectator.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub you_team: Option<i32>,
}

/// What a save's header and start-script give.
#[derive(Default)]
struct SaveMeta {
    map_name: Option<String>,
    game_type: Option<String>,
    engine_version: Option<String>,
    sides: Vec<SaveSide>,
    you_team: Option<i32>,
}

impl SaveMeta {
    /// Read the map, game, sides and your team from a start-script. The
    /// explicit map and game strings of a `.ssf` win over the script's.
    fn from_script(
        script: Option<&str>,
        map_name: Option<String>,
        game_type: Option<String>,
        engine_version: Option<String>,
    ) -> Self {
        let (script_map, script_game) = script
            .map(crate::demo::script_map_and_game)
            .unwrap_or((None, None));
        let (sides, you_team) = script.map(script_sides).unwrap_or_default();
        SaveMeta {
            map_name: map_name.or(script_map),
            game_type: game_type.or(script_game),
            engine_version,
            sides,
            you_team,
        }
    }
}

/// List savegames under `<root>/Saves`, newest first. A read only root also
/// lists the `Saves/` its engine writes to instead. Metadata is best-effort: a
/// save whose format can't be read still appears (name + date only).
pub fn list_saves(root: &Path) -> Vec<SaveFile> {
    let mut out: Vec<SaveFile> = Vec::new();
    let folders = std::iter::once(root.to_path_buf()).chain(coilbox_proc::save_dir(root));
    for e in folders
        .filter_map(|f| std::fs::read_dir(f.join(SAVE_DIR)).ok())
        .flat_map(|rd| rd.flatten())
    {
        let name = e.file_name().to_string_lossy().to_string();
        let lower = name.to_lowercase();
        if !SAVE_EXTS.iter().any(|ext| lower.ends_with(ext)) {
            continue;
        }
        let format = if lower.ends_with(".slsf") {
            SaveFormat::Slsf
        } else {
            SaveFormat::Ssf
        };
        let path = e.path();
        let md = e.metadata().ok();
        let size_bytes = md.as_ref().map(|m| m.len()).unwrap_or(0);
        let modified_ms = md
            .as_ref()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        let meta = match format {
            SaveFormat::Ssf => read_ssf(&path),
            SaveFormat::Slsf => read_slsf(&path),
        }
        .unwrap_or_default();
        out.push(SaveFile {
            filename: name,
            path: path.to_string_lossy().into_owned(),
            size_bytes,
            modified_ms,
            map_name: meta.map_name,
            game_type: meta.game_type,
            format,
            engine_version: meta.engine_version,
            sides: meta.sides,
            you_team: meta.you_team,
        });
    }
    out.sort_by_key(|s| std::cmp::Reverse(s.modified_ms));
    out
}

/// Every player and AI in a start-script that has a team, ordered by team, and
/// the team of the player `MyPlayerName` names. A spectator has no team, so is
/// not a side, and leaves `youTeam` absent. A seat whose `[teamN]` section is
/// missing is left out too, because it has no ally team.
///
/// The roster reads the same sections `build_demo_info` does, through
/// [`crate::demo::seat_team`].
fn script_sides(script: &str) -> (Vec<SaveSide>, Option<i32>) {
    let game = find_game(&parse_tdf(script));
    let teams = crate::demo::team_sections(&game);
    let my_name = game.get("myplayername");
    let mut sides: Vec<SaveSide> = Vec::new();
    let mut you_team = None;
    for (section, seat) in &game.children {
        let ai = index_suffix(section, "ai").is_some();
        if !ai && index_suffix(section, "player").is_none() {
            continue;
        }
        let name = seat.get("name").unwrap_or("").to_string();
        if seat.get("spectator") == Some("1") {
            continue;
        }
        let resolved = crate::demo::seat_team(seat, &teams);
        let (Some(team), Some(ally_team)) = (resolved.team, resolved.ally_team) else {
            continue;
        };
        if !ai && you_team.is_none() && my_name == Some(name.as_str()) {
            you_team = Some(team);
        }
        sides.push(SaveSide {
            name,
            ai,
            team,
            ally_team,
            side: resolved.side,
            rgb_color: resolved.rgb_color,
        });
    }
    sides.sort_by_key(|s| s.team);
    (sides, you_team)
}

/// `.ssf`: gunzip the prefix and read the leading NUL-terminated strings —
/// `[0]` sync-version, `[1]` start-script, `[2]` mod name, `[3]` map name.
fn read_ssf(path: &Path) -> Option<SaveMeta> {
    let file = std::fs::File::open(path).ok()?;
    let mut buf = vec![0u8; META_SCAN_CAP];
    let n = read_up_to(&mut GzDecoder::new(file), &mut buf)?;
    buf.truncate(n);
    let text = |s: &[u8]| String::from_utf8_lossy(s).into_owned();
    let mut parts = buf.split(|&b| b == 0);
    let engine_version = parts.next().map(text).filter(|s| !s.is_empty());
    let script = parts.next().map(text);
    let mod_name = parts.next().map(text).filter(|s| !s.is_empty());
    let map_name = parts.next().map(text).filter(|s| !s.is_empty());
    // The explicit mod/map strings are authoritative; fall back to the embedded
    // start-script's `[GAME]` block if either is missing.
    Some(SaveMeta::from_script(
        script.as_deref(),
        map_name,
        mod_name,
        engine_version,
    ))
}

/// `.slsf`: read the zip's `Spring/startscript.0` member and parse its start-script.
fn read_slsf(path: &Path) -> Option<SaveMeta> {
    let file = std::fs::File::open(path).ok()?;
    let mut zip = zip::ZipArchive::new(file).ok()?;
    let member = zip.by_name(SLSF_SCRIPT_MEMBER).ok()?;
    let mut script = String::new();
    member
        .take(META_SCAN_CAP as u64)
        .read_to_string(&mut script)
        .ok()?;
    Some(SaveMeta::from_script(Some(&script), None, None, None))
}

/// Read up to `buf.len()` bytes (as many as available), returning the count. `None`
/// only on the first-read IO error.
fn read_up_to<R: Read>(rdr: &mut R, buf: &mut [u8]) -> Option<usize> {
    let mut filled = 0;
    while filled < buf.len() {
        match rdr.read(&mut buf[filled..]) {
            Ok(0) => break,
            Ok(n) => filled += n,
            Err(_) => break,
        }
    }
    (filled > 0).then_some(filled)
}

/// `content_list_saves`, list singleplayer savegames under `<root>/Saves` (fast
/// fs metadata + a best-effort map/game read). `root` is a `ContentRoot.path`.
#[tauri::command]
pub(crate) async fn content_list_saves(root: String) -> CliResult {
    let p = PathBuf::from(&root);
    match tauri::async_runtime::spawn_blocking(move || list_saves(&p)).await {
        Ok(saves) => CliResult::ok(json!({ "saves": saves })),
        Err(e) => CliResult::err(format!("list saves task failed: {e}")),
    }
}

/// `content_delete_save`, delete one savegame file. `path` must be a `.ssf`/`.slsf`
/// path from `content_list_saves` (guarded against deleting anything else).
#[tauri::command]
pub(crate) async fn content_delete_save(path: String) -> CliResult {
    let p = PathBuf::from(&path);
    if let Err(e) = coilbox_portable::refuse_read_only(&p) {
        return CliResult::err(e);
    }
    let ok_ext = p
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("ssf") || e.eq_ignore_ascii_case("slsf"))
        .unwrap_or(false);
    if !ok_ext {
        return CliResult::err("not a savegame file".to_string());
    }
    match std::fs::remove_file(&p) {
        Ok(()) => CliResult::ok(json!({ "ok": true })),
        Err(e) => CliResult::err(format!("delete failed: {e}")),
    }
}

#[cfg(all(test, unix))]
mod headless;

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::{write::GzEncoder, Compression};
    use std::io::Write;

    const SCRIPT: &str = "[GAME]\n{\n  MapName=Test Map;\n  GameType=Test Game 1.0;\n}\n";

    fn write_ssf(path: &Path) {
        let mut enc = GzEncoder::new(Vec::new(), Compression::default());
        // version \0 script \0 modName \0 mapName \0
        enc.write_all(b"1.0\0").unwrap();
        enc.write_all(SCRIPT.as_bytes()).unwrap();
        enc.write_all(b"\0Test Game 1.0\0Test Map\0").unwrap();
        let bytes = enc.finish().unwrap();
        std::fs::write(path, bytes).unwrap();
    }

    #[test]
    fn lists_and_reads_ssf_metadata() {
        let dir = std::env::temp_dir().join(format!("cbx-saves-{}", std::process::id()));
        let saves = dir.join("Saves");
        std::fs::create_dir_all(&saves).unwrap();
        write_ssf(&saves.join("quicksave.ssf"));

        let list = list_saves(&dir);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].filename, "quicksave.ssf");
        assert_eq!(list[0].map_name.as_deref(), Some("Test Map"));
        assert_eq!(list[0].game_type.as_deref(), Some("Test Game 1.0"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A start-script with two teams, a bot, a spectator and a team that names no colour.
    const SIDES_SCRIPT: &str =
        "[GAME]\n{\n  MapName=Test Map;\n  GameType=Test Game 1.0;\n  MyPlayerName=Tom;\n\
        [PLAYER0]\n{\n  Name=Tom;\n  Team=0;\n}\n\
        [PLAYER1]\n{\n  Name=Watcher;\n  Spectator=1;\n}\n\
        [AI0]\n{\n  Name=Bot;\n  ShortName=NullAI;\n  Team=1;\n  Host=0;\n}\n\
        [TEAM0]\n{\n  AllyTeam=0;\n  Side=Armada;\n  RgbColor=0.5 0.25 1;\n}\n\
        [TEAM1]\n{\n  AllyTeam=1;\n  Side=Cortex;\n}\n\
        [ALLYTEAM0]\n{\n}\n[ALLYTEAM1]\n{\n}\n}\n";

    fn ssf_with(script: &str, version: &str) -> Vec<u8> {
        let mut enc = GzEncoder::new(Vec::new(), Compression::default());
        enc.write_all(version.as_bytes()).unwrap();
        enc.write_all(b"\0").unwrap();
        enc.write_all(script.as_bytes()).unwrap();
        enc.write_all(b"\0Test Game 1.0\0Test Map\0").unwrap();
        enc.finish().unwrap()
    }

    fn slsf_with(script: Option<&str>) -> Vec<u8> {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        let opts = zip::write::SimpleFileOptions::default();
        zip.start_file(script.map_or("Spring/other", |_| SLSF_SCRIPT_MEMBER), opts)
            .unwrap();
        zip.write_all(script.unwrap_or("nothing").as_bytes())
            .unwrap();
        zip.finish().unwrap().into_inner()
    }

    /// One save written into a fresh `Saves/` folder, then listed.
    fn list_one(tag: &str, filename: &str, bytes: &[u8]) -> SaveFile {
        let dir = std::env::temp_dir().join(format!("cbx-saves-{tag}-{}", std::process::id()));
        let saves = dir.join("Saves");
        std::fs::create_dir_all(&saves).unwrap();
        std::fs::write(saves.join(filename), bytes).unwrap();
        let mut list = list_saves(&dir);
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(list.len(), 1);
        list.remove(0)
    }

    #[test]
    fn an_ssf_keeps_its_engine_version() {
        let save = list_one(
            "version",
            "a.ssf",
            &ssf_with(SCRIPT, "105.1.1-2511-g0f5ba3e"),
        );
        assert_eq!(save.format, SaveFormat::Ssf);
        assert_eq!(
            save.engine_version.as_deref(),
            Some("105.1.1-2511-g0f5ba3e")
        );
    }

    #[test]
    fn two_sides_carry_their_factions_and_colours() {
        let save = list_one("sides", "a.ssf", &ssf_with(SIDES_SCRIPT, "105"));
        assert_eq!(
            save.sides,
            vec![
                SaveSide {
                    name: "Tom".into(),
                    ai: false,
                    team: 0,
                    ally_team: 0,
                    side: Some("Armada".into()),
                    rgb_color: Some([0.5, 0.25, 1.0]),
                },
                SaveSide {
                    name: "Bot".into(),
                    ai: true,
                    team: 1,
                    ally_team: 1,
                    side: Some("Cortex".into()),
                    // No `RgbColor`: the engine's default for team 1.
                    rgb_color: Some([200.0 / 255.0, 0.0, 0.0]),
                },
            ]
        );
        assert_eq!(save.you_team, Some(0));
    }

    #[test]
    fn a_spectator_is_no_side_and_has_no_team() {
        let script = SIDES_SCRIPT.replace("MyPlayerName=Tom", "MyPlayerName=Watcher");
        let save = list_one("spectator", "a.ssf", &ssf_with(&script, "105"));
        assert_eq!(save.sides.len(), 2);
        assert!(save.sides.iter().all(|s| s.name != "Watcher"));
        assert_eq!(save.you_team, None);
    }

    #[test]
    fn a_team_with_no_colour_takes_the_engines_default() {
        let script = "[GAME]\n{\n  MyPlayerName=Tom;\n\
            [PLAYER0]\n{\n  Name=Tom;\n  Team=2;\n}\n\
            [TEAM2]\n{\n  AllyTeam=0;\n}\n}\n";
        let save = list_one("colour", "a.ssf", &ssf_with(script, "105"));
        assert_eq!(save.sides.len(), 1);
        assert_eq!(save.sides[0].team, 2);
        assert_eq!(save.sides[0].side, None);
        assert_eq!(save.sides[0].rgb_color, Some([1.0, 1.0, 1.0]));
        assert_eq!(save.you_team, Some(2));
    }

    #[test]
    fn a_slsf_has_sides_and_no_engine_version() {
        let save = list_one("slsf", "a.slsf", &slsf_with(Some(SIDES_SCRIPT)));
        assert_eq!(save.format, SaveFormat::Slsf);
        assert_eq!(save.engine_version, None);
        assert_eq!(save.map_name.as_deref(), Some("Test Map"));
        assert_eq!(save.sides.len(), 2);
        assert_eq!(save.you_team, Some(0));
    }

    #[test]
    fn a_save_whose_script_cannot_be_read_is_still_listed() {
        for (filename, bytes) in [
            ("broken.ssf", b"not gzip".to_vec()),
            ("broken.slsf", b"not a zip".to_vec()),
            ("empty-script.slsf", slsf_with(None)),
        ] {
            let save = list_one("unreadable", filename, &bytes);
            assert_eq!(save.filename, filename);
            assert!(save.sides.is_empty(), "{filename}");
            assert_eq!(save.you_team, None, "{filename}");
            assert_eq!(save.engine_version, None, "{filename}");
            assert_eq!(save.map_name, None, "{filename}");
        }
    }

    #[test]
    fn a_save_serialises_in_the_shape_the_page_reads() {
        let save = list_one("json", "a.ssf", &ssf_with(SIDES_SCRIPT, "105"));
        let v = serde_json::to_value(&save).unwrap();
        assert_eq!(v["format"], "ssf");
        assert_eq!(v["engineVersion"], "105");
        assert_eq!(v["youTeam"], 0);
        assert_eq!(v["sides"][0]["allyTeam"], 0);
        assert_eq!(v["sides"][0]["rgbColor"].as_array().unwrap().len(), 3);
        assert!(v["sides"][1].get("rgbColor").is_some());
    }

    #[test]
    fn missing_saves_dir_is_empty() {
        let dir = std::env::temp_dir().join(format!("cbx-saves-none-{}", std::process::id()));
        assert!(list_saves(&dir).is_empty());
    }
}
