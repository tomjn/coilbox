## Before Creating PRs

 - ensure any new GUIs are actually wired into the GUI and can be reached by the user
 - This is not a website so the chrome MCP will not be useful to you. There is a Tauri MCP

## PR's

Before pushing, run only the checks for what you changed. CI runs the rest, and nothing merges before every CI check is green. Do not run `bun run check` or a whole test suite for an ordinary change, because several agents doing that at once overload this machine. This replaces the full local run that `CONTRIBUTING.md` asks of people.

- Any file biome reads: `bunx biome ci <the files you changed>`
- TypeScript: `bun run typecheck` once, and `bun run test <files>` with the test files of what you changed and of what uses it
- Text on screen: `bun run i18n:extract`, with the catalogs committed
- Rust: `cargo fmt --all --check`, `cargo clippy -p <crate> --all-targets -- -D warnings` and `cargo nextest run -p <crate> -E '<filter>'` for each crate you changed
- Lua: `luajit lua/<folder>/tests/<name>_test.lua` for each suite in the folder you changed

A red CI run sends the owner an email, so do not push something you have not checked at all. Say in your report which checks you ran. The runs below that need an engine or a game still apply, because CI cannot do them.

CI (`.github/workflows/lint.yml`) runs **seven commands** split across parallel jobs:

- Frontend and vitest jobs: `bunx biome ci .`, `bun run typecheck`, `bun run test`
- Lua job: `scripts/mission-tests.sh`
- Rust lint and test jobs: `cargo fmt --all --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test --workspace`

`bun run check` (`scripts/check.sh`) runs all seven, or the four that are not Rust when no change since `origin/main` can affect Rust, as CI does. It prints a `skip` line when it leaves them out. It writes each one's output to `check-output/`. It runs two lanes side by side, the cargo commands in order in one and biome, typecheck, vitest and the Lua tests in the other, a layout that took 307s where one after another took 453s when #3745 timed them. Use it when a change reaches so much that you cannot name the tests it affects, such as a dependency update. Do not split it into more lanes: the cargo commands share one target lock, and nine lanes at once has pushed this machine's load past 300 and timed tests out. It needs `cargo-nextest` on PATH (`brew install cargo-nextest`).

The Lua job is a job of its own with no lint in it at all: the mission runtime and the blueprint widget are Lua the engine runs, so none of the other jobs compiles them and a break would otherwise reach a game. The Rust tests have their own job because clippy compiles `#[cfg(test)]` modules but never runs them, so a wrong Rust test would otherwise pass forever. CI runs them as `cargo nextest run --workspace`, which skips doctests. The workspace has none. `scripts/check.sh` runs nextest too, then `scripts/doctests.mjs`, which runs `cargo test --workspace --doc` once a doc comment holds a doctest, so any that get added still run locally. Either `cargo test --workspace` or the nextest pair is a full run of the Rust tests, and they build the same artefacts, so switching between them rebuilds nothing.

Tests marked `#[ignore = "needs ..."]` need a game, an engine or a corpus folder that CI does not have, so a normal run reports them as skipped. After changing the workshop crate, run `cargo nextest run -p tauri-plugin-coilbox-workshop --run-ignored only` on a machine that has the games. Two of them, the ones ending `_in_splinterfaction`, take about four minutes each, and `-E 'test(<name>)'` selects one. The sweeps in `coilbox-3do`, `coilbox-bos2lua`, `coilbox-springlua`, `coilbox-ta` and `tauri-plugin-coilbox-anim` also need the environment variable named in their ignore reason. Seven ignored tests in `tauri-plugin-coilbox-content` play a scripted match in `spring-headless` and check it. Each plays its own match, so they need an engine, the games, the map Tumult, `luajit` and a built unitsync worker, and CI and `scripts/mission-tests.sh` do not run them. Each has a script that runs it, and an agent can run either, since the engine starts from Rust. Run them one at a time, because two engines at once cause memory problems.

- After changing `lua/rewind-recorder`, `coilbox-track`, `coilbox-track-thin`, `coilbox-match-stats` or the analysis game, run `scripts/rewind-headless.sh`, which runs `the_rewind_recorder_records_its_fixture_match`. It records a Splinter Faction 0.2.08 match with the real recorder and checks the counts it knows.
- After changing `lua/rewind-player` or the playback game, run `scripts/rewind-playback-headless.sh`, which runs `the_rewind_player_plays_its_fixture_match`. It records a match, plays the track back with the real player gadget and checks what the engine then holds.
- After changing how `lua/replay-logger` follows a start unit, run `scripts/replay-logger-headless.sh`, which runs `the_replay_logger_follows_its_fixtures_in_the_engine`. It plays the fixtures in `lua/replay-logger/tests/headless/` on Splinter Faction and Metal Factions, reads each replay back through the analysis game and checks the logger's lines. No ordinary replay reaches those rules.
- After changing how coilbox saves, lists or resumes a game, or after installing a new engine, run `scripts/save-games-headless.sh`, which runs `a_headless_match_saves_and_resumes`. It plays a match on Metal Factions and on Splinter Faction on the newest engine installed, saves it in both formats, resumes each save and checks what came back. It needs both games and NullAI in the engine's `AI/` folder.
- After changing `lua/point-overlays` or what coilbox writes in an overlay file (`crates/tauri-plugin-coilbox-mapconv/src/overlays.rs`), or after installing a new engine, run `scripts/point-overlays-headless.sh`, which runs `the_point_overlay_gadget_reads_its_fixture_map`. It plays a match on a map with two overlays on the newest engine installed, and checks what the engine gives the example gadget and which features stand on the ground. It needs Metal Factions v2.58 and the map Tumult.
- After changing `lua/indoor-walls` or how the mission runtime works doors, or after installing a new engine, run `scripts/mission-doors-headless.sh`, which runs `a_mission_opens_and_shuts_the_doors_of_its_map`. A mission opens a door when a bot stands on a pad and shuts another behind it, on three rooms that the test makes. It needs Metal Factions v2.58 and the map Tumult.
- After changing how a direct room hands out script passwords or how the start script is written, or after installing a new engine, run `scripts/direct-room-headless.sh`, which runs `a_guest_gets_into_the_game_and_back_in_after_a_restart` in `tauri-plugin-coilbox-multiplayer`. It hosts four matches on loopback and reads in the host's log who the engine let in. It needs Metal Factions v2.58, the map Tumult and `luajit`. The engine is the one `scripts/mission-engine.sh` pins, and `COILBOX_SPRING_HEADLESS` names another.
- After changing how the start script of a game hosted on a lobby server is written, or how coilbox talks to a running game, or after installing a new engine, run `scripts/lobby-game-headless.sh`, which runs `a_player_of_a_lobby_game_gets_in_and_back_in_after_joining_again` in the same crate. It hosts seven matches on loopback, contacts no lobby server, and needs what `scripts/direct-room-headless.sh` does.
- After changing `lua/rewind-player/adapters/zero_k.lua`, run `the_zero_k_adapter_records_its_fixture_match_s_unit_states` with `cargo nextest run -p tauri-plugin-coilbox-content --run-ignored only -E 'test(the_zero_k_adapter_records_its_fixture_match_s_unit_states)'`. It plays a scripted Zero-K fight and checks the four unit rules parameters in the track. It needs Zero-K v1.14.10.3 installed through rapid, and has no script of its own.

After changing `lua/compat`, `crates/coilbox-compat` or `crates/tauri-plugin-coilbox-compat`, run `scripts/compat-proof.sh`. It builds each fixture game's mutator from the latest manifest, plays it headless to frame 3000 with and without the mutator, and writes the error counts to `docs/reports/compat-proof/<date>-<time>.md`. It exits 1 if any game is worse on its mutator. If the base game reaches frame 3000, the mutator must reach it too with at most as many errors. If only the mutator reaches it, that is better whatever the counts, because a game that dies while loading stops logging. If neither does, the mutator must have at most as many errors. By default it links the engine's `LuaUI/`, `luaui.lua`, `fonts/`, `cmdcolors.txt` and `ctrlpanel.txt` into its scratch data folder, as a player's install has them, and `COILBOX_COMPAT_PROOF_ENGINE_LUAUI=0` leaves them out. It needs the engine, the five fixture games in `~/.spring/games` and a built unitsync worker.

Both Lua suites need `luajit` on PATH (`brew install luajit`), as do two vitest files that shell out to it to check the Lua they generate compiles. Without the binary they fail on the missing dependency rather than on a real error.

`scripts/check.sh` also runs the generator's golden units under Node with `scripts/vitest-v8.sh`, because `bun run test` is JavaScriptCore and Windows' webview is V8. CI runs the same script as the "Generator under V8" step of the vitest job, so it is an eighth command beyond the seven above. It needs `node` on PATH and fails with a message saying so if there is none.

It also runs `scripts/licences/check.mjs` after the cargo commands, as CI's Rust lint job does. That fails when a crate has no licence text for the "Open source licences" page. `scripts/licences/licences.test.mjs` does the same for npm packages, bundled programs, pictures and sounds. `docs/developers/licences.md` says how to add an entry.

Let rustfmt own formatting. Run `cargo fmt --all` rather than hand-formatting. CI's clippy compiles the Tauri app crate, so the externalBin sidecars must exist. CI builds the unitsync worker and the relay agent before clippy, and `bun run sidecar:all` does the same locally.

Both `apt-get install` steps in CI fail from time to time on the runner rather than on your diff. A red job whose failing step is `Install LuaJIT` or `Linux build dependencies` is an infrastructure flake, so re-run the job rather than changing code.

## Driving the app

Verifying a change on screen is expected for anything visual. Read this before starting an instance.

**Run your own instance in portable mode, and prove it is portable before you touch it.** Portable mode keeps the instance out of the user's app data. Keep your test profile at `~/.coilbox-dev/<name>`, with a `<name>` of your own, and start the app with `COILBOX_DEV_PORTABLE_ROOT` set to that folder. It is outside the repo, so vite does not watch it. Never put anything under `target/`: mbx manages the build folders and deletes them.

Only debug builds read the variable (`portable_root()` in `crates/coilbox-portable/src/lib.rs`). The folder must be an absolute path that holds a file named `profile.json`. The `data` and `cache` folders alone do nothing: without `profile.json` the app runs on the real profile in `~/Library/Application Support/com.tomjn.coilbox`, and that has already put test imports into the user's unit builder library.

A fresh portable profile has no content folders, so the game picker comes up empty. Seed it with a copy of the user's profile. Then turn off everything in the copy that acts as the user, before the first launch, because the lobby connects and the hub sends at startup:

```sh
mkdir -p ~/.coilbox-dev/<name>/data ~/.coilbox-dev/<name>/cache
echo '{}' > ~/.coilbox-dev/<name>/profile.json
cp -R "$HOME/Library/Application Support/com.tomjn.coilbox/." ~/.coilbox-dev/<name>/data/
jq '. + {"multiplayer.autoConnect":"false","lobbyServers.accounts":"{\"accounts\":[]}","lobbyServers.lastLogin":"null","hub.autoSendReplays":"false","hub.assetUploads":"false","hub.usageReport.enabled":"false"}' ~/.coilbox-dev/<name>/data/uberstress/settings.json > ~/.coilbox-dev/<name>/data/uberstress/settings.new.json
mv ~/.coilbox-dev/<name>/data/uberstress/settings.new.json ~/.coilbox-dev/<name>/data/uberstress/settings.json
```

The settings file maps each key to a JSON-encoded string, which is why `false` is written as `"false"`. Clearing the saved accounts and the last login leaves the lobby nothing to connect at startup. The two hub switches stop it sending finished matches and pictures without a button press. The usage report switch stops the daily report.

Before you do anything else in the app, prove it is portable:

1. Check `~/.coilbox-dev/<name>/profile.json` exists before you launch.
2. After launch, call `plugin:coilbox-profile|profile_load` with the Tauri MCP's `ipc_execute_command`. Its `root` must be your folder, as an absolute path. An empty `root` means the app is on the real profile. Stop it at once and fix the folder.

Four things the copy still shares with the user:

- Content folders. The copy lists the user's real ones, such as `~/.spring`. Anything that writes into a content folder, such as Write skeletons, a download or an engine install, writes into the real folder.
- The hub sign-in and lobby passwords. These live in the macOS keychain, which portable mode does not redirect, so the instance is signed in to the hub as the user. Do not press a send, publish or upload button.
- Their existing projects. Delete only what you create.
- The engine's settings file. A game started from the instance reads and rewrites `springsettings.cfg` in the engine's own folder under `~/.spring/engine`, not one in your profile, because `exclusive_config` names the engine's write folder. So it starts full screen if the user plays full screen, covering their screen, and setting `Fullscreen=0` in your profile changes nothing. Do not start a game from a test instance unless the task needs one.

Start the instance with `COILBOX_DEV_PORTABLE_ROOT=$HOME/.coilbox-dev/<name> bun tauri dev`, and delete the folder when you are done with it. git-safe refuses to launch a built coilbox binary directly. Never run `bun tauri dev` or cargo with `HOME` set to a throwaway folder. In the main checkout `target/` is a link into `~/Library/Caches/mbx/targets/v1/`, so the whole build folder moves into that `HOME`.

**Connect to your own instance by port.** The Tauri MCP is `@hypothesi/tauri-mcp-server` talking to the `tauri-plugin-mcp-bridge` crate. Each dev instance takes the first free port from 9223 on `127.0.0.1` and logs it at startup, as `MCP Bridge plugin initialized for 'Coilbox' (...) on 127.0.0.1:<port>`. Every instance has the same bundle ID, so start the session with `driver_session` and that port rather than letting it pick the newest app. Another agent's instance or the user's may hold 9223. Confirm which app you are driving before believing what you see. The MCP often times out while unit pictures render. Stop and start the driver session, then wait again. The crate version in `src-tauri/Cargo.toml` and the server version in `.mcp.json` move together.

**A window nobody can see still paints, but does not animate.** If the user is full screen in another app your window stays occluded and `document.visibilityState` is `hidden`. Screenshots are genuine, but CSS transitions never run, so anything that slides in sits at its start position and appears in no shot. Read the DOM for those and say so, rather than taking the screen off the user for a prettier picture.

**Use `webview_execute_js` to read, or to send input events, never to patch the app.** Dispatching synthetic events, such as pointer events on the WebGL canvas to drive a drag, works on the current bridge. With the previous MCP plugin, monkey-patching renderer internals and setting `window.location.hash` both took the app down with a SIGTERM. Nobody has tested whether the bridge does the same, so do neither, and navigate by clicking through the UI with `webview_interact`.

**Native file dialogs can be driven.** An open or save dialog runs in its own `openAndSavePanelService` process, which the Tauri MCP cannot reach. Post key events with CGEvent to that process's PID, such as Cmd+Shift+G, a path and Return.

**Anchor any `pkill` to your own path.** `pkill -f "tauri dev"` matches every checkout on the machine, not yours. Use the absolute path of your own binary and your own vite.

**Stop the instances you start when you are finished with them.** In a worktree, stop every app instance, each relaunch after a fix, your vite and any engine. In the main checkout, one app instance may stay open, because the user often starts it themselves. Stop any beyond that. An agent's thread ending does not stop them. In the milestone 117 and 118 run, workers left over 30 coilbox windows in the user's dock. Check with `pgrep -fl <your checkout path>` and stop yours by PID.

**A `tauri dev` app runs the release sidecar, not a `cargo build` one.** A dev app resolves `target/debug/coilbox-unitsync-worker`, but that file is a copy of `src-tauri/binaries/coilbox-unitsync-worker-<triple>`, the release build `bun run sidecar:unitsync` writes. tauri-build copies it across whenever the app's build script reruns, which a changed sidecar triggers. After changing the worker, run `bun run sidecar:unitsync` and let the app rebuild. Restarting `bun tauri dev` does both, because it runs `sidecar:all` first. A bare `cargo build -p coilbox-unitsync-worker` writes a debug worker to the same path, which lasts only until that build script next reruns. Check the flag directly rather than trusting the build's success message.

## Worktrees and branches

**Do not `git rebase`.** The `git-safe` hook blocks it and offers `allow: rebase` in `.git-safe` as the escape. Do not take it: editing the guard configuration is the user's call. Update a conflicting branch by merging `origin/main` into it, which needs no force push either.

**The `git-safe` hook also refuses git commands that contain a shell variable or `HEAD`, and shell scripts that use variables.** Write the branch name or full SHA out in the command. Delete a merged local branch with `git branch -d`, because `-D` is refused too.

## Engine launches and translations

**Name the settings file on every engine or unitsync launch.** Pass the path from `coilbox_proc::exclusive_config`. Without it the engine rewrites `springsettings.cfg` in every data folder it reads, including read only BAR folders (#5896).

**`bun run i18n:extract` drops the translations of any English string you reword.** Every catalog loses that string. Copy each translation across to the new key by hand before you commit.

**Never run `git checkout` or `git pull` in a checkout somebody else is working in.** It switches the shared working tree out from under them, and a commit made in that window lands on the wrong branch. `gh pr merge` and `git fetch` do the job without touching the tree. If you must make changes, ask the user, ask the other agent, or use a worktree. Do not assume another agent is present but actually check.

**Don't instruct the user to run `bun tauri dev` to test if it's already running.** You might be tempted to suggest this and then follow it up with testing steps before opening a PR, but it may already be running. If it is running you can drive the app yourself using the tauri MCP.

## UI components

Prefer picoframe's components over native elements or hand-rolled ones. picoframe ships UI through **two channels**:

- **`@picoframe/frame` (npm)** exports only `Button`, `Input`, and `cn` - the primitives importable directly in plugin code. By design it will never export the other inputs.
- **`@picoframe` shadcn registry** provides everything else (`select`, `checkbox`, `textarea`, `label`, `radio-group`, `switch`, `slider`, `form`, `dialog`, `tooltip`, `popover`, `collapsible`). These are shadcn *source* components: pull them with `bunx shadcn@latest add @picoframe/<name>`, which copies the file into `src/components/ui/`. `components.json` is already wired to the registry; the `@/` alias resolves to `src/`.

So: import `Button`/`Input` from `@picoframe/frame`; add anything else from the registry. Don't reach for native `<select>`/`<input type=checkbox>`/`<textarea>` or restyle your own. `src/components/OptionSelect.tsx` is a thin wrapper that composes the registry `Select` for the simple options-list case, and `src/components/Field.tsx` is the shared labelled-form-row wrapper (plus `CheckField` for a checkbox and label row). Both live beside `src/components/ui/` rather than inside it, so a future `bunx shadcn@latest add @picoframe/<name>` can never overwrite them.

## Releases

To cut a release, run the `release` workflow from the Actions tab and give it the version (`N.N` or `N.N.N`, no leading `v`). It creates the tag and the draft release itself, builds all three platforms into that one draft, and publishes it as the last step. Pushing a bare version tag still works and joins the same path at `prepare-release`. No manual version bump is needed: CI writes the version into `tauri.conf.json` at build time via `jq`, and in source it stays a `0.0.0` placeholder. (`package.json` and Cargo versions are not used for the artifact version.)

**Do not create the release in the GitHub UI.** GitHub allows two releases on one tag, and when that happens `gh release upload` writes to the published one while tauri-action writes to the draft. That split is what broke 1.15.5: the portable zip and `latest.json` ended up on different releases and the publish job failed on the missing file. A release that already exists and is published now stops the run in `prepare-release` rather than being quietly demoted to a draft.

## Reports

Write reports to `docs/reports/`, never the repo root. That covers anything you produce to be read once and then thrown away: investigation write-ups, audit results, HTML summaries of a run. The folder is gitignored and excluded from the docs site, so nothing there ships or needs reviewing.

Working notes from the orchestrate-milestone skill stay in the root as `ORCHESTRATION-<n>.md` and are gitignored there.

## Disk Space

Be mindful that work trees can contain large amounts of data that can fill up the disk with build artefacts. Make sure that when work is done and a PR is created that you offer to clean up the build artefacts, and that the build folder does not inflate out of control to multiple tens of GB.

On this machine mbx manages the build folders. `cargo` on PATH is the mbx shim, and `target/` in each checkout or worktree is a link into `~/Library/Caches/mbx/targets/v1/`. Do not set `CARGO_TARGET_DIR` or link target folders for a worktree, because mbx already gives each one its own.

To free disk, run `mbx gc`. Preview it with `mbx gc --dry-run`. It removes the least recently used incremental state and build folders first and keeps anything a running build holds. Do not delete anything under `target/` by hand, and do not run `cargo clean` or `scripts/sweep-target.pl`, which throw away builds mbx is tracking.

mbx keeps 10% of the disk free by default, which is about 45 GiB here. Below that it deletes build folders as soon as no build is using them, as often as every five minutes, so nearly every build compiles all its dependencies again. Check `df -h ~` before a full Rust build or a new worktree that will build Rust. If less than that is free, tell the user, because `mbx gc` cannot fix it: it only deletes more build folders. Each checkout that builds the whole workspace needs over 20 GB of its own.

If cargo prints `RUSTC_WRAPPER is already set to sccache; deferring to it, so this build is not cached`, mbx is sharing no compiled work between checkouts. Tell the user rather than changing their shell setup.

mbx also runs `mbx gc --automatic` when the disk runs low, and it can delete a whole build folder while you work. A build that fails on missing files may be that, so check `pgrep -f "mbx gc"` before blaming the code.
