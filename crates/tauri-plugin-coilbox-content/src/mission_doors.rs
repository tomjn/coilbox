//! A mission that opens and shuts the doors of its map, in a real headless match (issue #7510).
//!
//! The mission runtime asks the map's own gadget to move a door, and `door_test.lua` and
//! `doors_test.lua` prove the two halves against stubs. This plays both in one engine: Metal
//! Factions with the runtime, on Tumult with three rooms in a row and a door between each two. The
//! probe in `fixtures/mission-doors` walks three bots through it.
//!
//! `scripts/mission-doors-headless.sh` runs it. It plays on the newest engine installed, unless
//! `COILBOX_SPRING_HEADLESS` names one.

use crate::demo::fixture_match::{self, root, FixtureGame, Setup};
use std::path::{Path, PathBuf};

/// What the probe says, in order.
const SAID: [&str; 14] = [
    "the match has begun",
    // The map has both open, and the mission starts with one shut.
    "at the start: behind open, ground 0. ahead shut, ground 48",
    "the second stands in the doorway",
    "before anyone is on the pad: behind open, ground 0. ahead shut, ground 48",
    "the door ahead has opened",
    "the first is in the last room",
    "the mission saw it: through = 1",
    // It waits for the bot in it.
    "while the second is in the way: behind open going shut, ground 0. ahead open, ground 0",
    "the door behind has shut",
    "the second is past it",
    "the third had its time",
    "the third is still in the first room",
    "at the end: behind shut, ground 48. ahead open, ground 0",
    "done",
];

/// Each file under `from`, with its path from there.
fn files_in(from: &Path) -> Vec<(PathBuf, String)> {
    let mut found = Vec::new();
    let mut folders = vec![from.to_path_buf()];
    while let Some(folder) = folders.pop() {
        for entry in std::fs::read_dir(&folder).unwrap().flatten() {
            let path = entry.path();
            if path.is_dir() {
                folders.push(path);
            } else {
                let name = path.strip_prefix(from).unwrap();
                found.push((path.clone(), name.to_string_lossy().into_owned()));
            }
        }
    }
    found
}

fn borrowed(files: &[(PathBuf, String)]) -> Vec<(PathBuf, &str)> {
    let files = files.iter();
    files
        .map(|(from, to)| (from.clone(), to.as_str()))
        .collect()
}

#[test]
#[ignore = "needs spring-headless, Metal Factions v2.58, the map Tumult, luajit and a built unitsync worker"]
fn a_mission_opens_and_shuts_the_doors_of_its_map() {
    let setup = Setup::find_newest();
    let fixtures = Path::new(env!("CARGO_MANIFEST_DIR")).join("fixtures");
    let ours = fixtures.join("mission-doors");
    let under = |folder: &str, to: &str| -> Vec<(PathBuf, String)> {
        let files = files_in(&root().join(folder)).into_iter();
        files
            .map(|(from, name)| (from, format!("{to}{name}")))
            .collect()
    };
    let game = [
        under("lua/mission-runtime/luarules", "luarules/"),
        under("lua/mission-runtime/missions", "missions/"),
        vec![(
            ours.join("missions/doors/mission.lua"),
            "missions/doors/mission.lua".into(),
        )],
    ]
    .concat();
    let map = [
        files_in(&ours.join("map")),
        under("lua/indoor-walls/luagaia/gadgets", "LuaGaia/Gadgets/"),
    ]
    .concat();
    let played = fixture_match::play(
        &setup,
        "metal_factions-v2.58.sdz",
        "Tumult.sd7",
        &FixtureGame {
            folder: "coilbox-mission-doors-fixture.sdd",
            modinfo: &ours.join("modinfo.lua"),
            modinfo_words: &[],
            gadgets: &[(ours.join("probe.lua"), "coilbox_mission_doors_probe.lua".into())],
            files: &borrowed(&game),
            map: Some(("coilbox-mission-doors-fixture-map.sdd", &borrowed(&map))),
            script: Some(&fixtures.join("save-games/start-script.tdf")),
            script_words: &[
                ("@SIDE0@", "Aven"),
                ("@SIDE1@", "Gear"),
                // The other team has nothing in this mission, and Metal Factions ends a match for that.
                (
                    "startpostype=1;",
                    "startpostype=1;\n[modoptions]\n{\ncoilbox_mission=doors;\nteamdeathmode=none;\n}",
                ),
            ],
            known: None,
        },
    );
    if let Ok(keep) = std::env::var("COILBOX_MISSION_DOORS_KEEP") {
        std::fs::write(keep, &played.log).unwrap();
    }

    let said: Vec<&str> = played
        .log
        .lines()
        .filter_map(|line| Some(line.split_once("FIXTURE ")?.1))
        .collect();
    assert_eq!(said, SAID);
    // The mission names a door that the map does not have, once at an action.
    assert_eq!(played.said("the map has no such door"), 1);
    // How the engine reports an error in a gadget.
    assert_eq!(played.said("[LuaRules::RunCallInTraceback]"), 0);
    assert_eq!(played.said("[LuaGaia::RunCallInTraceback]"), 0);
}
