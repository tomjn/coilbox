#!/usr/bin/env bash
# Play a mission that opens and shuts the doors of its map in a real headless
# engine (issue #7510).
#
# The checks are the ignored test a_mission_opens_and_shuts_the_doors_of_its_map
# in crates/tauri-plugin-coilbox-content/src/mission_doors.rs, which says what it
# does and what it knows. This runs it.
#
# Needs a headless engine, Metal Factions v2.58, the map Tumult, luajit,
# cargo-nextest and a built unitsync worker (cargo build -p
# coilbox-unitsync-worker). CI has none of these and does not run it. Run it
# after changing lua/indoor-walls or how the mission runtime works doors, and
# after installing a new engine.
#
# Usage: scripts/mission-doors-headless.sh
#
#   COILBOX_SPRING_HEADLESS     a spring-headless binary. Default is the newest
#                               installed for the platform
#                               scripts/mission-engine.sh names.
#   COILBOX_SPRING_DATA         where games/, maps/ and engine/ are. Default
#                               ~/.spring.
#   COILBOX_MISSION_DOORS_KEEP  a file to copy the match's log to.
#   UNITSYNC_WORKER             the unitsync worker. Default
#                               target/debug/coilbox-unitsync-worker.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
exec cargo nextest run -p tauri-plugin-coilbox-content --run-ignored only --no-capture \
  --test-threads 1 -E 'test(a_mission_opens_and_shuts_the_doors_of_its_map)'
