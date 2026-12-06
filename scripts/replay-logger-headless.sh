#!/usr/bin/env bash
# Play the replay logger's fixtures in a real engine and check what the logger
# wrote.
#
# The checks are the ignored test
# the_replay_logger_follows_its_fixtures_in_the_engine in
# crates/tauri-plugin-coilbox-content/src/demo/analysis/headless.rs, which says
# what it plays and why. This runs it.
#
# Needs a headless engine, Splinter Faction, Metal Factions, the map Tumult,
# luajit, cargo-nextest and a built unitsync worker. CI has none of these and
# does not run it. Run it after changing how lua/replay-logger follows a start
# unit.
#
# Usage: scripts/replay-logger-headless.sh
#
#   COILBOX_SPRING_HEADLESS  a spring-headless binary. Default is the engine
#                            scripts/mission-engine.sh pins.
#   COILBOX_SPRING_DATA      where games/, maps/ and engine/ are. Default ~/.spring.
#   COILBOX_LOGGER_SF        Splinter Faction's archive under games/. Default is
#                            the newest SplinterFaction_<version>.sdz installed.
#   COILBOX_LOGGER_MF        Metal Factions' archive under games/.
#   COILBOX_LOGGER_MAP       the map's archive under maps/.
#   UNITSYNC_WORKER          the unitsync worker. Default
#                            target/debug/coilbox-unitsync-worker.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
exec cargo nextest run -p tauri-plugin-coilbox-content --run-ignored only --no-capture \
  --test-threads 1 -E 'test(the_replay_logger_follows_its_fixtures_in_the_engine)'
