#!/usr/bin/env bash
# Print the paths a change to which can alter the compat mutator build that
# lint.yml's compat-identical-builds job compares between systems, one per
# line, each a folder ending in `/` or a file. scripts/ci-changes.sh reads them.
#
# The crates come from `cargo metadata`, so a new dependency of
# tauri-plugin-coilbox-compat is picked up without editing this. The rest are
# cargo's own configuration and files those crates read from outside their own
# folders. Run it from the
# repository root.
set -euo pipefail

cargo metadata --no-deps --format-version 1 | jq -r -f scripts/ci-compat-paths.jq

printf '%s\n' .cargo/ lua/ shared/ src/data/ Cargo.lock Cargo.toml LICENSE
