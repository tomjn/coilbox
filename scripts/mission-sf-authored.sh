#!/usr/bin/env bash
# Play the mission the scenario editor writes on Splinter Faction (issue #899).
#
# It is the mission scripts/mission-sf-proof.sh plays, and this runs that script.
# src/scenario/authoredTeams.test.ts makes the mission again with the editor's own
# code and fails when the two differ, so a run of one is a run of the other.
#
# Every argument is passed on to scripts/mission-sf-proof.sh, and so is every
# environment variable it reads.
#
# Usage: scripts/mission-sf-authored.sh [--keep-mission]
set -euo pipefail

exec "$(dirname "${BASH_SOURCE[0]}")/mission-sf-proof.sh" "$@"
