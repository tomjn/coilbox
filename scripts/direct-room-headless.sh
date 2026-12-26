#!/usr/bin/env bash
# Play a direct room's game in a real headless engine, and check that a guest
# gets into it, and back in after a restart.
#
# The checks are the ignored test
# a_guest_gets_into_the_game_and_back_in_after_a_restart in
# crates/tauri-plugin-coilbox-multiplayer/src/battle_config/headless.rs, which
# says what it does and names its variables. This runs it.
#
# Needs a headless engine, Metal Factions v2.58, the map Tumult, luajit and
# cargo-nextest. CI has no engine and does not run it. Run it after changing how
# a room hands out script passwords or how the start script is written, and
# after installing a new engine.
#
# Usage: scripts/direct-room-headless.sh
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
exec cargo nextest run -p tauri-plugin-coilbox-multiplayer --run-ignored only --no-capture \
  -E 'test(a_guest_gets_into_the_game_and_back_in_after_a_restart)'
