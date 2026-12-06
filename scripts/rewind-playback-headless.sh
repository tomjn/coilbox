#!/usr/bin/env bash
# Play a recorded track back with the real player gadget, in a real engine.
#
# The checks are the ignored test the_rewind_player_plays_its_fixture_match in
# crates/tauri-plugin-coilbox-content/src/demo/playback.rs, which records a
# scripted match and runs the playback tests on it. This runs it.
#
# Needs a headless engine, Splinter Faction, the map Tumult, luajit,
# cargo-nextest and a built unitsync worker. CI has none of these and does not
# run it. Run it after changing lua/rewind-player or the playback game.
#
# Usage: scripts/rewind-playback-headless.sh
#
#   COILBOX_SPRING_HEADLESS  a spring-headless binary. Default is the engine
#                            scripts/mission-engine.sh pins.
#   COILBOX_SPRING_DATA      where games/, maps/ and engine/ are. Default ~/.spring.
#   COILBOX_REWIND_GAME      the Splinter Faction archive's filename under games/.
#                            Default is the newest SplinterFaction_<version>.sdz.
#   COILBOX_REWIND_MAP       the map archive's filename under maps/.
#   UNITSYNC_WORKER          the unitsync worker. Default
#                            target/debug/coilbox-unitsync-worker.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
exec cargo nextest run -p tauri-plugin-coilbox-content --run-ignored only --no-capture \
  --test-threads 1 -E 'test(the_rewind_player_plays_its_fixture_match)'
