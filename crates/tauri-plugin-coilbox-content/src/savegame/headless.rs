//! A real match saved and resumed in `spring-headless` (issue #6375).
//!
//! The Save games page rests on how the engine saves and resumes a game, and
//! all of that was read from the engine's source. This plays it. For each of
//! Metal Factions and Splinter Faction it plays a match two NullAIs fight and
//! the player only watches. The fixture gadget in
//! `fixtures/save-games/fixture_save.lua` gives each team three units, saves
//! with `save` and then `luasave`, and quits. Then the test resumes the `.ssf`
//! from the engine's `Saves/`, the `.slsf` the same way, and a copy of the
//! `.ssf` outside the engine's folders by its full path. Each resumed game is
//! played a little, saved again and ended.
//!
//! `scripts/save-games-headless.sh` runs it. It plays on the newest engine
//! installed, unless `COILBOX_SPRING_HEADLESS` names one.
//! `COILBOX_SAVE_SF` and `COILBOX_SAVE_MF` name the games' archives under
//! `games/`, by default the newest `SplinterFaction_<version>.sdz` and
//! `metal_factions-v2.58.sdz`, and `COILBOX_SAVE_MAP` the map's, by default
//! `Tumult.sd7`.

use crate::demo::fixture_match::{self, root, FixtureGame, Played, Setup};
use std::path::{Path, PathBuf};

fn var(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|v| !v.is_empty())
}

/// The fixture files.
fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("fixtures/save-games")
}

/// Points the harness at the newest `spring-headless` installed, for the
/// platform `scripts/mission-engine.sh` names, unless one is named already.
fn use_newest_engine() {
    if var("COILBOX_SPRING_HEADLESS").is_some() {
        return;
    }
    let data_dir = var("COILBOX_SPRING_DATA").map_or_else(
        || PathBuf::from(var("HOME").expect("HOME")).join(".spring"),
        PathBuf::from,
    );
    let pins = std::fs::read_to_string(root().join("scripts/mission-engine.sh"))
        .expect("scripts/mission-engine.sh");
    let platform = pins
        .lines()
        .find_map(|l| l.strip_prefix("ENGINE_PLATFORM=\""))
        .and_then(|rest| rest.strip_suffix('"'))
        .expect("no ENGINE_PLATFORM in scripts/mission-engine.sh");
    let folder = data_dir.join("engine").join(platform);
    let mut found: Vec<(Vec<u32>, PathBuf)> = std::fs::read_dir(&folder)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let version = entry
                .file_name()
                .to_string_lossy()
                .split('.')
                .map(|part| part.parse().ok())
                .collect::<Option<Vec<u32>>>()?;
            let engine = entry.path().join("spring-headless");
            engine.is_file().then_some((version, engine))
        })
        .collect();
    found.sort();
    let (_, engine) = found
        .pop()
        .unwrap_or_else(|| panic!("no engine with spring-headless in {}", folder.display()));
    // Each test runs in a process of its own under nextest, so nothing else
    // reads the environment while this is written.
    std::env::set_var("COILBOX_SPRING_HEADLESS", engine);
}

/// The game frame a log line was written on, from the engine's
/// `[t=hh:mm:ss.uuuuuu][f=NNNNNNN]` prefix.
fn frame_of(line: &str) -> Option<i64> {
    let rest = &line[line.find("[f=")? + 3..];
    rest[..rest.find(']')?].trim().parse().ok()
}

/// The lines of a log that say what the fixture and the save handlers did.
fn telling(log: &str) -> Vec<&str> {
    log.lines()
        .filter(|l| {
            l.contains("FIXTURE ")
                || l.contains("LoadSaveHandler")
                || l.contains("[LSH::")
                || l.contains("PreGame::")
                || l.contains("save-file")
                || l.contains("Error")
        })
        .collect()
}

/// Copies a run's log into the folder `COILBOX_SAVE_KEEP` names, if it names
/// one, for reading after the scratch folders are gone.
fn keep(archive: &str, run: &str, log: &str) {
    if let Some(dir) = var("COILBOX_SAVE_KEEP") {
        let dir = PathBuf::from(dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(format!("{archive}-{run}.log")), log).unwrap();
    }
}

/// One resumed run: what the engine printed, its `infolog.txt`, and whether
/// it exited cleanly.
struct Resumed {
    ok: bool,
    log: String,
    infolog: String,
}

/// Resumes `save` as `start_save` in the play plugin does, with the save's
/// path as the engine's one argument, under the phase `resume <tag>`.
fn resume(
    setup: &Setup,
    played: &Played,
    tag: &str,
    save: &Path,
    config: Option<&Path>,
) -> Resumed {
    std::fs::write(
        played.write().join("coilbox-save-fixture.txt"),
        format!("resume {tag}\n"),
    )
    .unwrap();
    let log = played.dir.path().join(format!("{tag}.log"));
    let mut args = Vec::new();
    if let Some(config) = config {
        args.extend(["--config", config.to_str().unwrap()]);
    }
    args.push(save.to_str().unwrap());
    let (ok, log) = fixture_match::run_again(setup, played, &args, &log);
    let infolog = std::fs::read_to_string(played.write().join("infolog.txt")).unwrap_or_default();
    Resumed { ok, log, infolog }
}

/// What a `.slsf` resume does in a game, on the engine this was proven on.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Slsf {
    /// The engine loads it, but the match starts again from frame 1 with none
    /// of the units, as a new game would.
    StartsOver,
    /// The engine crashes in `CLuaHandle::RecvLuaMsg` before the first frame.
    Crashes,
}

/// The first line of `log` that contains `text`. Panics with the end of the
/// log when there is none.
fn line_with<'a>(log: &'a str, text: &str, run: &str) -> &'a str {
    log.lines().find(|l| l.contains(text)).unwrap_or_else(|| {
        let lines: Vec<&str> = log.lines().collect();
        panic!(
            "{run} never said {text:?}. The end of its log:\n{}",
            lines[lines.len().saturating_sub(40)..].join("\n")
        )
    })
}

/// The value of `key=` in a fixture line.
fn field<'a>(line: &'a str, key: &str) -> &'a str {
    line.split_whitespace()
        .find_map(|word| word.strip_prefix(key)?.strip_prefix('='))
        .unwrap_or_else(|| panic!("no {key}= in {line}"))
}

/// Each team's unit count in a fixture line, as `team0=4 team1=4`.
fn units(line: &str) -> (String, String) {
    (field(line, "team0").into(), field(line, "team1").into())
}

/// The frame the fixture line says, as in `at frame 150` or `to frame 240`.
fn said_frame(line: &str) -> i64 {
    let rest = &line[line.find(" frame ").expect("a frame") + 7..];
    rest.split_whitespace().next().unwrap().parse().unwrap()
}

/// The frame of the engine's `saved game to file` line for `file`, from its
/// log prefix, or `None` when there is no such line.
fn saved_at(log: &str, file: &str) -> Option<i64> {
    log.lines()
        .find(|l| {
            l.contains("[ILoadSaveHandler::CreateSave] saved game to file")
                && l.contains(&format!("\"Saves/{file}\""))
        })
        .and_then(frame_of)
}

/// The version the engine prints for `--sync-version`.
fn sync_version(setup: &Setup) -> String {
    let out = std::process::Command::new(&setup.engine)
        .arg("--sync-version")
        .output()
        .expect("the engine");
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter(|l| !l.starts_with("[t="))
        .collect::<String>()
        .trim()
        .to_string()
}

/// Plays the match on one game, resumes its saves, and checks what each run
/// did against what the first runs on 2026.11.08 found.
fn plays_on(setup: &Setup, archive: &str, map: &str, sides: (&str, &str), slsf_does: Slsf) {
    let fixtures = fixtures();
    let played = fixture_match::play(
        setup,
        archive,
        map,
        &FixtureGame {
            folder: "coilbox-save-fixture.sdd",
            modinfo: &fixtures.join("modinfo.lua"),
            modinfo_words: &[],
            gadgets: &[(
                fixtures.join("fixture_save.lua"),
                "coilbox_save_fixture.lua".into(),
            )],
            files: &[],
            script: Some(&fixtures.join("start-script.tdf")),
            script_words: &[("@SIDE0@", sides.0), ("@SIDE1@", sides.1)],
            known: None,
        },
    );
    let infolog = std::fs::read_to_string(played.write().join("infolog.txt")).unwrap_or_default();
    keep(archive, "match", &played.log);
    keep(archive, "match-infolog", &infolog);
    eprintln!("--- match on {archive}");
    for line in telling(&played.log) {
        eprintln!("  {line}");
    }

    // The match: both saves are written, at the frames the fixture sent them,
    // and the engine says so in its output and in infolog.txt alike.
    let at_save = units(line_with(
        &played.log,
        "FIXTURE units at frame 150",
        "the match",
    ));
    assert!(
        at_save.0 != "0" && at_save.1 != "0",
        "a team had no units at the save: {at_save:?}"
    );
    for log in [&played.log, &infolog] {
        assert_eq!(saved_at(log, "coilbox-ssf.ssf"), Some(150));
        assert_eq!(saved_at(log, "coilbox-slsf.slsf"), Some(210));
    }

    // The `.ssf` opens with the engine's version and then, despite the source's
    // own names for them, the map's name twice: `CreateSave` hands `SaveInfo`
    // the map for both.
    let saves = played.write().join("Saves");
    let ssf = saves.join("coilbox-ssf.ssf");
    let slsf = saves.join("coilbox-slsf.slsf");
    let meta = super::read_ssf(&ssf).expect("the .ssf's header");
    assert_eq!(meta.engine_version, Some(sync_version(setup)));
    assert_eq!(meta.map_name.as_deref(), Some("Tumult"));
    assert_eq!(meta.game_type.as_deref(), Some("Tumult"));

    let outside_dir = tempfile::tempdir().unwrap();
    let outside = outside_dir.path().join("coilbox-outside.ssf");
    std::fs::copy(&ssf, &outside).unwrap();

    // The engine names the player who resumes a save from its own settings,
    // not from the save. This settings file gives them the name of the save's
    // player, `probe`.
    let named = played.dir.path().join("named.cfg");
    std::fs::write(&named, "name = probe\n").unwrap();

    // Resumed as coilbox resumes it, with the engine's default name. The
    // player joins as a new spectator, `~UnnamedPlayer`, and the game loads
    // at the saved frame with every unit, paused, and never unpauses.
    let run = resume(setup, &played, "ssf", &ssf, None);
    keep(archive, "ssf", &run.log);
    assert!(run.ok, "the engine exited nonzero resuming the .ssf");
    line_with(
        &run.log,
        "added new player \"~UnnamedPlayer\"",
        "the unnamed resume",
    );
    let resumed = line_with(&run.log, "FIXTURE resumed ssf", "the unnamed resume");
    assert_eq!(said_frame(resumed), 150);
    assert_eq!(units(resumed), at_save);
    assert_eq!(field(resumed, "spectator"), "true");
    let gave_up = line_with(&run.log, "FIXTURE gave up", "the unnamed resume");
    assert_eq!(said_frame(gave_up), 150, "the unnamed resume played on");
    assert_eq!(saved_at(&run.log, "coilbox-ssf-again.ssf"), None);

    // Resumed with the save's own player's name, from the engine's `Saves/`
    // and from a folder outside every folder the engine reads. Each carries on
    // from the saved frame with every unit, the player still watching, and the
    // frame in the log carries on too.
    for (tag, save) in [("named", &ssf), ("outside", &outside)] {
        let run = resume(setup, &played, tag, save, Some(&named));
        keep(archive, tag, &run.log);
        let what = format!("the {tag} resume");
        assert!(run.ok, "the engine exited nonzero in {what}");
        assert!(
            !run.log.contains("added new player"),
            "{what} joined as a new player"
        );
        let resumed = line_with(&run.log, &format!("FIXTURE resumed {tag}"), &what);
        assert_eq!(said_frame(resumed), 150);
        assert_eq!(units(resumed), at_save);
        assert_eq!(field(resumed, "spectator"), "true");
        let advanced = line_with(&run.log, &format!("FIXTURE advanced {tag}"), &what);
        assert_eq!(said_frame(advanced), 240);
        let again = format!("coilbox-{tag}-again.ssf");
        assert_eq!(saved_at(&run.log, &again), Some(240));
        assert_eq!(saved_at(&run.infolog, &again), Some(240));
    }

    // Resumed from the `.slsf`.
    let run = resume(setup, &played, "slsf", &slsf, Some(&named));
    keep(archive, "slsf", &run.log);
    match slsf_does {
        Slsf::StartsOver => {
            assert!(run.ok, "the engine exited nonzero resuming the .slsf");
            let resumed = line_with(&run.log, "FIXTURE resumed slsf", "the .slsf resume");
            assert_eq!(said_frame(resumed), 1);
            assert_eq!(units(resumed), ("0".into(), "0".into()));
            assert_eq!(saved_at(&run.log, "coilbox-slsf-again.ssf"), Some(91));
        }
        Slsf::Crashes => {
            assert!(!run.ok, "the engine resumed the .slsf without crashing");
            line_with(&run.log, "Segmentation fault", "the .slsf resume");
            line_with(&run.log, "CLuaHandle::RecvLuaMsg", "the .slsf resume");
            assert!(!run.log.contains("FIXTURE resumed"));
        }
    }
}

/// Plays a match on each game, saves it in both formats and resumes the
/// saves (issue #6375). What each step asserts is what the first runs on
/// engine 2026.11.08 found, so an engine that changes one of them fails here.
#[test]
#[ignore = "needs spring-headless, Splinter Faction, Metal Factions, the map Tumult, luajit and a built unitsync worker"]
fn a_headless_match_saves_and_resumes() {
    use_newest_engine();
    let setup = Setup::find();
    let sf = var("COILBOX_SAVE_SF").unwrap_or_else(|| setup.newest_splinter_faction());
    let mf = var("COILBOX_SAVE_MF").unwrap_or_else(|| "metal_factions-v2.58.sdz".into());
    let map = var("COILBOX_SAVE_MAP").unwrap_or_else(|| "Tumult.sd7".into());
    eprintln!("engine: {}", setup.engine.display());
    fixture_match::steps(vec![
        (
            "Metal Factions",
            Box::new(|| plays_on(&setup, &mf, &map, ("Aven", "Gear"), Slsf::StartsOver)),
        ),
        (
            "Splinter Faction",
            Box::new(|| {
                plays_on(
                    &setup,
                    &sf,
                    &map,
                    ("Federation of Kala", "Loz Alliance"),
                    Slsf::Crashes,
                )
            }),
        ),
    ]);
}
