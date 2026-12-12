#!/usr/bin/env bash
# Bakes the town model package in SHARDS vitest processes side by side, each
# into the package bake cache only, then runs the package export, which finds
# every model in the cache. With SHARDS=1 it runs the export alone, which bakes
# everything. Arguments go to that last vitest run.
#
#   ./bake-package.sh
#
# SHARDS defaults to 2. The bake tool uses every core and the GPU, which shards
# share, so 4 oversubscribe them and the GPU has returned passes unwritten. Each shard's output is in
# docs/reports/town-models/shard-logs/, and its time per model in
# out/timing-<shard>.txt.
set -euo pipefail
cd "$(dirname "$0")"
SHARDS=${SHARDS:-2}
export BAKE=1
export DENSITY=${DENSITY:-512}
LOGS=../../docs/reports/town-models/shard-logs
mkdir -p "$LOGS"
pids=()
for i in $(seq 0 $((SHARDS - 1))); do
  [ "$SHARDS" -gt 1 ] || break
  SHARD="$i/$SHARDS" bunx vitest run bake.test.ts --testTimeout=0 >"$LOGS/package-$i.log" 2>&1 &
  pids+=($!)
done
failed=0
for i in "${!pids[@]}"; do
  if ! wait "${pids[$i]}"; then
    echo "shard $i failed, see $LOGS/package-$i.log"
    failed=1
  fi
done
[ "$failed" = 0 ] || exit 1
bunx vitest run bake.test.ts --testTimeout=0 "$@"
