//! The indoor test room in a real engine (issue #7488). `scripts/indoor-spike/README.md` says
//! what it is and how to run it. This is a spike: it stays on its branch.
//!
//! The probe judges each result itself and says so in the log. These tests fail only when the
//! probe did not get to its end, or when Lua failed on the way. A result that is not as expected
//! is what the spike is for, so it is printed and fails nothing.

use crate::demo::fixture_match::{self, root, FixtureGame, Played, Setup};
use std::path::{Path, PathBuf};

const MAP: &str = "coilbox-indoor-spike.sdd";

/// The engine opens a window only where these say so. Without them it covers the screen and
/// takes the mouse. `SFInitialSettingsVersion` is Splinter Faction's mark that it has written its
/// own settings. Without it the game turns on loading in a second thread, which has crashed the
/// graphics driver, sets the sound to 200, and loads the match twice.
const WINDOW_SETTINGS: &str = "Fullscreen = 0
WindowBorderless = 0
XResolutionWindowed = 1280
YResolutionWindowed = 720
WindowPosX = 40
WindowPosY = 60
WindowedEdgeMove = 0
FullscreenEdgeMove = 0
HardwareCursor = 1
Sound = 0
SFInitialSettingsVersion = 1
snd_volmaster = 0
snd_volmusic = 0
snd_volbattle = 0
snd_volgeneral = 0
snd_volui = 0
snd_volunitreply = 0
VSync = 0
Shadows = 1
ShadowMapSize = 4096
MSAALevel = 4
AdvModelShading = 1
AllowDeferredMapRendering = 1
AllowDeferredModelRendering = 1
MaxTextureAtlasSizeX = 8192
MaxTextureAtlasSizeY = 8192
SMFTexAniso = 16
GroundDetail = 120
UnitIconDist = 10000
";

/// Both teams belong to an AI that does nothing, because the one person only watches.
const AIS: &str = "
	[ai0] { name=N0; shortname=NullAI; version=0.1; team=0; host=0; }
	[ai1] { name=N1; shortname=NullAI; version=0.1; team=1; host=0; }
";

fn out() -> PathBuf {
    root().join("docs/reports/indoor-spike")
}

/// Every file under `folder`, with its path in it.
fn files_in(folder: &Path) -> Vec<(PathBuf, String)> {
    let mut found = Vec::new();
    let mut folders = vec![folder.to_path_buf()];
    while let Some(next) = folders.pop() {
        for entry in std::fs::read_dir(&next).unwrap().flatten() {
            let path = entry.path();
            if path.is_dir() {
                folders.push(path);
            } else {
                let rel = path.strip_prefix(folder).unwrap();
                let rel = rel.to_str().unwrap().to_string();
                found.push((path, rel));
            }
        }
    }
    found.sort();
    found
}

fn play(setup: &Setup, mode: &str) -> Played {
    let map = out().join(MAP);
    assert!(
        map.join("mapinfo.lua").is_file(),
        "no map at {}. Write it with: node scripts/indoor-kit/tools/sheet.mjs && \
         node scripts/indoor-spike/build.mjs",
        map.display()
    );
    let files = files_in(&map);
    let files: Vec<(PathBuf, &str)> = files
        .iter()
        .map(|(path, rel)| (path.clone(), rel.as_str()))
        .collect();
    let ours = root().join("scripts/indoor-spike");
    let only = std::env::var("COILBOX_SPIKE_ONLY").unwrap_or_default();
    let only = if only.is_empty() {
        "all"
    } else {
        only.as_str()
    };
    let game = setup.newest_splinter_faction();
    let played = fixture_match::play(
        setup,
        &game,
        // The harness wants an installed map beside the one of the test.
        "Tumult.sd7",
        &FixtureGame {
            folder: "coilbox-indoor-spike-game.sdd",
            modinfo: &ours.join("modinfo.lua"),
            modinfo_words: &[],
            gadgets: &[(
                ours.join("probe.lua"),
                "coilbox_indoor_spike_probe.lua".into(),
            )],
            files: &[],
            map: Some((MAP, files.as_slice())),
            script: Some(&ours.join("start-script.tdf")),
            script_words: &[
                ("@MODE@", mode),
                ("@ONLY@", only),
                ("@WATCHES@", if mode == "window" { "1" } else { "0" }),
                ("@AIS@", if mode == "window" { AIS } else { "" }),
            ],
            known: None,
        },
    );
    std::fs::write(out().join(format!("run-{mode}.log")), &played.log).unwrap();
    for line in played.log.lines() {
        if let Some((_, said)) = line.split_once("FIXTURE ") {
            eprintln!("{said}");
        }
    }
    played
}

fn check(played: &Played) {
    assert_eq!(played.said("FIXTURE ERROR"), 0, "the probe failed");
    assert_eq!(played.said("FIXTURE done"), 1, "the probe did not end");
    // How the engine reports an error in a gadget of the game and of the map.
    // Splinter Faction's shader gadget fails on every unit when nothing is drawn.
    let failed = played.log.lines().filter(|line| {
        (line.contains("[LuaRules::RunCallInTraceback]")
            || line.contains("[LuaGaia::RunCallInTraceback]"))
            && !line.contains("cus_gl4.lua")
    });
    assert_eq!(failed.count(), 0, "Lua failed on the way");
}

#[test]
#[ignore = "needs spring-headless, Splinter Faction, the map Tumult, luajit, a built unitsync worker and the map of scripts/indoor-spike"]
fn indoor_spike_headless() {
    let setup = Setup::find_newest();
    check(&play(&setup, "headless"));
}

/// Takes the pictures. It opens a window, so ask the person at the machine first.
#[test]
#[ignore = "opens a window, and needs what indoor_spike_headless does"]
fn indoor_spike_window() {
    let setup = Setup::find_newest();
    // Each test runs in a process of its own under nextest, so nothing else reads the
    // environment while this is written.
    std::env::set_var("COILBOX_FIXTURE_SETTINGS", WINDOW_SETTINGS);
    std::env::set_var("COILBOX_FIXTURE_WINDOW", "1");
    let played = play(&setup, "window");

    // The pictures, before the scratch folder goes. The probe names each in the log, in the
    // order that it takes them, and the engine names the files by the time.
    let names: Vec<&str> = played
        .log
        .lines()
        .filter_map(|line| Some(line.split_once("FIXTURE picture ")?.1.trim()))
        .collect();
    let mut taken: Vec<PathBuf> = std::fs::read_dir(played.write().join("screenshots"))
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.path())
        .collect();
    taken.sort();
    let shots = out().join("shots");
    std::fs::create_dir_all(&shots).unwrap();
    let named = names.len() == taken.len();
    for (n, path) in taken.iter().enumerate() {
        let name = if named {
            format!("{}.png", names[n])
        } else {
            path.file_name().unwrap().to_string_lossy().into_owned()
        };
        std::fs::copy(path, shots.join(name)).unwrap();
    }
    eprintln!(
        "{} pictures of {} in {}",
        taken.len(),
        names.len(),
        shots.display()
    );
    check(&played);
    assert!(
        named,
        "a picture is missing, so they keep the engine's names"
    );
}
