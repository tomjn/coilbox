#!/usr/bin/env bash
# Play a game hosted on a lobby server in a real headless engine, and check that
# a guest gets into it, and back in after joining the battle again. No lobby
# server is contacted. The lines one sends are in the test.
#
# The checks are the ignored test
# a_player_of_a_lobby_game_gets_in_and_back_in_after_joining_again in
# crates/tauri-plugin-coilbox-multiplayer/src/battle_config/headless.rs, which
# says what it does and names its variables. This runs it.
#
# Needs a headless engine, Metal Factions v2.58, the map Tumult, luajit and
# cargo-nextest. CI has no engine and does not run it. Run it after changing how
# the start script is written or how coilbox talks to a running game, and after
# installing a new engine.
#
# Usage: scripts/lobby-game-headless.sh
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
exec cargo nextest run -p tauri-plugin-coilbox-multiplayer --run-ignored only --no-capture \
  -E 'test(a_player_of_a_lobby_game_gets_in_and_back_in_after_joining_again)'
