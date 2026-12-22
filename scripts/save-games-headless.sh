#!/usr/bin/env bash
# Play a match in a real headless engine, save it in both of the engine's
# formats, resume each save and check what came back (issue #6375).
#
# The checks are the ignored test a_headless_match_saves_and_resumes in
# crates/tauri-plugin-coilbox-content/src/savegame/headless.rs, which says what
# it does and what it knows. This runs it.
#
# Needs a headless engine, Metal Factions v2.58, Splinter Faction, the map
# Tumult, luajit, cargo-nextest and a built unitsync worker (cargo build -p
# coilbox-unitsync-worker). CI has none of these and does not run it. Run it
# after changing how coilbox saves, lists or resumes a game, and after
# installing a new engine.
#
# Usage: scripts/save-games-headless.sh
#
#   COILBOX_SPRING_HEADLESS  a spring-headless binary. Default is the newest
#                            installed for the platform scripts/mission-engine.sh
#                            names.
#   COILBOX_SPRING_DATA      where games/, maps/ and engine/ are. Default ~/.spring.
#   COILBOX_SAVE_SF          Splinter Faction's archive under games/. Default the
#                            newest SplinterFaction_<version>.sdz.
#   COILBOX_SAVE_MF          Metal Factions' archive under games/. Default
#                            metal_factions-v2.58.sdz.
#   COILBOX_SAVE_MAP         the map archive's filename under maps/. Default
#                            Tumult.sd7.
#   UNITSYNC_WORKER          the unitsync worker. Default
#                            target/debug/coilbox-unitsync-worker.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
exec cargo nextest run -p tauri-plugin-coilbox-content --run-ignored only --no-capture \
  --test-threads 1 -E 'test(a_headless_match_saves_and_resumes)'
