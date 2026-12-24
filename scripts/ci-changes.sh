#!/usr/bin/env bash
# Read a pull request's changed files on stdin and print which lint.yml jobs
# they can affect, as `rust=`, `lua=`, `compat=` and `golden=` lines of
# `true|false` for $GITHUB_OUTPUT. The frontend jobs always run, so they are
# not listed.
#
# The rules go by path, not file type. Rust embeds src/data, lua/ and its
# Markdown, and tauri-build reads the images in src-tauri/icons. Vitest reads
# Markdown under docs/ as well.
#
# rust: false when every file is in src/ outside src/data, in docs/, or a
#       Markdown file at the root. Anything else may reach a crate.
#       The installable widgets under lua/ are the exception, see below.
# lua:  true when a file is in lua/ or is the script that runs its suites.
# compat: true when a file is under a path scripts/ci-compat-paths.sh prints,
#       which can change the mutator compat-identical-builds compares.
# golden: true when a file changes how vitest runs at all. lint.yml also turns
#       it on when `vitest list --changed` finds a golden test the change
#       reaches through its imports, which needs the installed packages.
#
# A change to these scripts, to lint.yml or to an action it uses runs every
# job, so the filter is tested by the run it would otherwise skip.
set -uo pipefail

compat_paths="$(scripts/ci-compat-paths.sh)" || exit 1

rust=false
lua=false
compat=false
golden=false
while IFS= read -r file; do
  [ -n "$file" ] || continue
  # The widgets coilbox installs into a game. No crate embeds or compiles
  # them: the app bundles the folders as resources and finds them at run
  # time, and the compat mutator is built from lua/compat. Their Lua suites
  # are the lua job's, and vitest, which reads two of their files, always
  # runs.
  case "$file" in
    lua/blueprint-widget/* | lua/skeleton-widget/* | lua/xray-widget/* | lua/save-widget/*)
      lua=true
      continue
      ;;
  esac
  while IFS= read -r path; do
    case "$path" in
      */) [[ "$file" == "$path"* ]] && compat=true ;;
      *) [ "$file" = "$path" ] && compat=true ;;
    esac
  done <<<"$compat_paths"
  case "$file" in
    package.json | bun.lock | bunfig.toml | vitest.config.ts | vite.config.ts | tsconfig*.json)
      golden=true
      ;;
  esac
  case "$file" in
    .github/workflows/lint.yml | .github/actions/* | scripts/ci-changes.sh | scripts/ci-compat-paths.*)
      rust=true
      lua=true
      compat=true
      golden=true
      ;;
    lua/* | scripts/mission-tests.sh)
      rust=true
      lua=true
      ;;
    src/data/*) rust=true ;;
    src/* | docs/*) ;;
    */*) rust=true ;;
    *.md) ;;
    *) rust=true ;;
  esac
done

echo "rust=$rust"
echo "lua=$lua"
echo "compat=$compat"
echo "golden=$golden"
