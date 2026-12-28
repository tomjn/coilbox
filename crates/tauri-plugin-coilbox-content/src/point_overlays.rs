//! The point overlay gadget in a real headless match (issue #7247).
//!
//! `docs/reference/point-overlays.md` tells game developers how the engine finds
//! a map's overlay files and offers them a gadget that reads them. This plays a
//! match on a map with two overlays, in Metal Factions with that gadget, and
//! checks what the engine gave and what stands on the ground.
//!
//! The overlays under `fixtures/point-overlays/map` are what coilbox writes. The
//! test `the_fixtures_of_the_point_overlay_match_are_what_is_written` in the
//! mapconv crate holds them to it.
//!
//! `scripts/point-overlays-headless.sh` runs it. It plays on the newest engine
//! installed, unless `COILBOX_SPRING_HEADLESS` names one.

use crate::demo::fixture_match::{self, root, FixtureGame, Setup};
use std::path::Path;

/// What the probe says, in order, up to the features.
const READ: [&str; 11] = [
    // The names are in small letters and sorted, and the game's own file is not
    // among them. It is when no mode is given.
    "map lists mapconfig/overlays/gas.lua mapconfig/overlays/oil.lua",
    "all lists mapconfig/overlays/decoy.lua mapconfig/overlays/gas.lua mapconfig/overlays/oil.lua",
    "overlay key=gas name=nil valueName=nil description=nil",
    "point gas 1 x=3328 z=4864 value=0.125 feature=treetype0 heading=8192",
    "point gas 2 x=2816 z=3840 value=nil feature=nosuchfeature heading=0",
    "overlay key=oil name=Oil valueName=Barrels description=Where derricks stand",
    "point oil 1 x=2560 z=3584 value=2.5 feature=treetype0 heading=16384",
    "point oil 2 x=4608 z=3328 value=-4 feature=nil heading=nil",
    "point oil 3 x=4353 z=1027 value=nil feature=treetype1 heading=-16384",
    "point oil 4 x=2560 z=3840 value=nil feature=nosuchfeature heading=0",
    "point oil 5 x=5120 z=2304 value=nil feature=nil heading=nil",
];

/// The features on the map, sorted. The decoy's would be a `treetype2`.
const FEATURES: [&str; 3] = [
    "feature treetype0 x=2560 z=3584 heading=16384 above=0.0",
    "feature treetype0 x=3328 z=4864 heading=8192 above=0.0",
    "feature treetype1 x=4353 z=1027 heading=-16384 above=0.0",
];

#[test]
#[ignore = "needs spring-headless, Metal Factions v2.58, the map Tumult, luajit and a built unitsync worker"]
fn the_point_overlay_gadget_reads_its_fixture_map() {
    let setup = Setup::find_newest();
    let fixtures = Path::new(env!("CARGO_MANIFEST_DIR")).join("fixtures");
    let ours = fixtures.join("point-overlays");
    let overlays = ours.join("map/mapconfig/overlays");
    let played = fixture_match::play(
        &setup,
        "metal_factions-v2.58.sdz",
        "Tumult.sd7",
        &FixtureGame {
            folder: "coilbox-overlay-fixture.sdd",
            modinfo: &ours.join("modinfo.lua"),
            modinfo_words: &[],
            gadgets: &[
                (
                    root().join("lua/point-overlays/luarules/gadgets/point_overlays.lua"),
                    "point_overlays.lua".into(),
                ),
                (
                    ours.join("fixture_probe.lua"),
                    "coilbox_overlay_probe.lua".into(),
                ),
            ],
            files: &[(ours.join("decoy.lua"), "mapconfig/overlays/decoy.lua")],
            map: Some((
                "coilbox-overlay-fixture-map.sdd",
                &[
                    (ours.join("map/mapinfo.lua"), "mapinfo.lua"),
                    (overlays.join("oil.lua"), "mapconfig/overlays/oil.lua"),
                    // Capitals, as a map made by hand can have.
                    (overlays.join("gas.lua"), "MapConfig/Overlays/Gas.lua"),
                ],
            )),
            // The save game match, in which two NullAIs do nothing.
            script: Some(&fixtures.join("save-games/start-script.tdf")),
            script_words: &[("@SIDE0@", "Aven"), ("@SIDE1@", "Gear")],
            known: None,
        },
    );
    if let Ok(keep) = std::env::var("COILBOX_OVERLAYS_KEEP") {
        std::fs::write(keep, &played.log).unwrap();
    }

    let mut said: Vec<&str> = played
        .log
        .lines()
        .filter_map(|line| Some(line.split_once("FIXTURE ")?.1))
        .collect();
    assert_eq!(said.pop(), Some("done"), "the probe's report: {said:#?}");
    let mut features = said.split_off(said.len().min(READ.len()));
    features.sort_unstable();
    assert_eq!(said, READ);
    assert_eq!(features, FEATURES);

    // Two overlays name the feature that the game does not have.
    assert_eq!(
        played.said("Point overlays: this game has no feature named nosuchfeature"),
        1
    );
    // Nothing else, such as a file that could not be read.
    assert_eq!(played.said("Point overlays: "), 1);
    // How the engine reports an error in a gadget.
    assert_eq!(played.said("[LuaRules::RunCallInTraceback]"), 0);
}
