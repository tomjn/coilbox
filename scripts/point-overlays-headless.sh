#!/usr/bin/env bash
# Play a match in a real headless engine on a map with two point overlays, and
# check what the example gadget reads and places (issue #7247).
#
# The checks are the ignored test the_point_overlay_gadget_reads_its_fixture_map
# in crates/tauri-plugin-coilbox-content/src/point_overlays.rs, which says what it
# does and what it knows. This runs it.
#
# Needs a headless engine, Metal Factions v2.58, the map Tumult, luajit,
# cargo-nextest and a built unitsync worker (cargo build -p
# coilbox-unitsync-worker). CI has none of these and does not run it. Run it
# after changing lua/point-overlays or what coilbox writes in an overlay file,
# and after installing a new engine.
#
# Usage: scripts/point-overlays-headless.sh
#
#   COILBOX_SPRING_HEADLESS  a spring-headless binary. Default is the newest
#                            installed for the platform scripts/mission-engine.sh
#                            names.
#   COILBOX_SPRING_DATA      where games/, maps/ and engine/ are. Default ~/.spring.
#   COILBOX_OVERLAYS_KEEP    a file to copy the match's log to.
#   UNITSYNC_WORKER          the unitsync worker. Default
#                            target/debug/coilbox-unitsync-worker.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
exec cargo nextest run -p tauri-plugin-coilbox-content --run-ignored only --no-capture \
  --test-threads 1 -E 'test(the_point_overlay_gadget_reads_its_fixture_map)'
