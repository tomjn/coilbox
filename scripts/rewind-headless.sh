#!/usr/bin/env bash
# Record a fixture match with the real rewind recorder, in a real engine, and
# check the dump, the track and the analysis queue against known counts.
#
# The checks are the ignored test the_rewind_recorder_records_its_fixture_match
# in crates/tauri-plugin-coilbox-content/src/demo/analysis/headless.rs, which
# says what it does and which values it knows. This runs it.
#
# Needs a headless engine, Splinter Faction 0.2.08, the map Tumult, luajit,
# cargo-nextest and a built unitsync worker (cargo build -p
# coilbox-unitsync-worker). CI has none of these and does not run it. Run it
# after changing lua/rewind-recorder, crates/coilbox-track,
# crates/coilbox-track-thin, crates/coilbox-match-stats or the analysis game.
#
# Usage: scripts/rewind-headless.sh
#
#   COILBOX_SPRING_HEADLESS  a spring-headless binary. Default is the engine
#                            scripts/mission-engine.sh pins.
#   COILBOX_SPRING_DATA      where games/, maps/ and engine/ are. Default ~/.spring.
#   COILBOX_REWIND_GAME      the Splinter Faction archive's filename under games/.
#   COILBOX_REWIND_MAP       the map archive's filename under maps/.
#   UNITSYNC_WORKER          the unitsync worker. Default
#                            target/debug/coilbox-unitsync-worker.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
exec cargo nextest run -p tauri-plugin-coilbox-content --run-ignored only --no-capture \
  --test-threads 1 -E 'test(the_rewind_recorder_records_its_fixture_match)'
