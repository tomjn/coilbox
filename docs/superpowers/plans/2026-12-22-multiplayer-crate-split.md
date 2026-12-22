# Multiplayer crate split implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move the Tachyon, relay and TLS code that needs no live connection out of `tauri-plugin-coilbox-multiplayer` into three crates, with no change in behaviour.

**Architecture:** The new crates sit below the plugin. The plugin's connection code calls them, and they know nothing about `Registry`, `Outbound`, `LobbyEvent` or `ServerConn`. Tauri commands stay in the plugin.

**Tech Stack:** Rust 2021, Cargo workspace, Tauri 2, tokio, cargo-nextest 0.9.154.

**Spec:** [2026-12-22-multiplayer-crate-split-design.md](../specs/2026-12-22-multiplayer-crate-split-design.md)

## Global Constraints

- Every change is a move. Do not reword, reorder or tidy code that moves. The only edits allowed are imports, visibility, paths in comments, and what clippy demands of an item that has become public.
- `Registry`, `Outbound`, `LobbyEvent` and `ServerConn` stay private to the plugin.
- Command names do not change. `build.rs` and `permissions/` have no diff.
- Module names do not change. Move files with `git mv`, so git records renames.
- An item becomes `pub` only if the plugin uses it, or the compiler requires it because a `pub` item exposes it.
- No new outside dependency. Copy each version and feature from the plugin's `Cargo.toml`, with its comment where the comment still applies.
- Commit `Cargo.lock` with the crate that changes it.
- Each pull request is merged before the next branch is cut from `origin/main`. Do not stack them.
- File pull requests with the `file-pr` skill and wait on CI with the `watch-pr` skill.

## Review Focus

A move has no new inputs, so these are the ways this one could break the app while still compiling. Each has a check in the task named.

- A command left out of `generate_handler!`. The app builds, then the button that calls it fails. Tasks 1 and 3 compare the handler list with `build.rs`.
- Tests that stop running because a `mod` line was missed. All 766 must still be listed. Tasks 2, 3 and 4 count them.
- The TLS certificate check weakened in the move. `NoVerify` must stay private and `client_config(false)` must still verify. Task 2 checks the diff.
- `lock_or_recover` copied as a plain `unwrap`. One panic would then disable a Tachyon connection until restart. Task 3 gives the exact body.
- The run file path changing. A reopened coilbox would not find a relay still carrying a game. Task 4 moves the function unedited.

## Where the 766 tests go

Counted on 22 December 2026 with `cargo nextest list -p tauri-plugin-coilbox-multiplayer --run-ignored all --message-format oneline`. That was 761, and #6424 added five that stay in the plugin.

| After task | Plugin | TLS | Tachyon | Relay |
|---|---|---|---|---|
| 1 | 766 | | | |
| 2 | 761 | 5 | | |
| 3 | 516 | 5 | 245 | |
| 4 | 470 | 5 | 245 | 46 |

If `main` has changed the crate since then, take a new count before Task 1 and before cutting each later branch, and work from that.

## Commands used in every task

`PLUGIN` below means `crates/tauri-plugin-coilbox-multiplayer`. Write the path out when running git, because git-safe refuses shell variables.

Handler check, run from the repo root. It prints nothing when every command is registered, and both lists have 97 entries today:

```bash
diff <(grep -oE '"mp_[a-z_]+"' crates/tauri-plugin-coilbox-multiplayer/build.rs | tr -d '"' | sort) \
     <(grep -oE '^            ([a-z_]+::)?mp_[a-z_]+,?$' crates/tauri-plugin-coilbox-multiplayer/src/lib.rs | grep -oE 'mp_[a-z_]+' | sort)
```

Test count for one crate:

```bash
cargo nextest list -p <crate> --run-ignored all --message-format oneline | wc -l
```

While working, check only the crates you touched. Run `bun run check` once per pull request, before pushing. Do not run other cargo commands beside it, because they share one target lock.

---

### Task 1: Gather the Tachyon commands in one plugin file

Branch: `refactor/2450-multiplayer-crate-split`, which already holds the spec and this plan.

**Files:**
- Create: `PLUGIN/src/tachyon_commands.rs`
- Modify: `PLUGIN/src/lib.rs`, `PLUGIN/src/tachyon_auth.rs`, `PLUGIN/src/tachyon_room.rs`, `PLUGIN/src/tachyon_parties.rs`, `PLUGIN/src/tachyon_matchmaking.rs`

**Interfaces:**
- Consumes: `crate::tachyon_action(&Registry, &str, TachyonAction) -> Option<CliResult>` in `lib.rs`, unchanged.
- Produces: module `tachyon_commands` with 17 `pub(crate)` commands. After this task the four source modules name nothing from `crate::conn`, `tauri` or `picoframe_core`, and `tauri_plugin_opener` only in the `live_sign_in` test.

- [ ] **Step 1: Confirm the baseline**

Run the test count for `tauri-plugin-coilbox-multiplayer`. Expected: 766. Run the handler check. Expected: no output.

- [ ] **Step 2: Move the commands, with their doc comments and signatures unchanged**

| From | Items |
|---|---|
| `tachyon_auth` | `mp_tachyon_sign_in`, `mp_tachyon_sign_out`, `mp_tachyon_signed_in` |
| `tachyon_room` | `mp_create_lobby`, `mp_appoint_boss`, `mp_unboss` |
| `tachyon_parties` | `party_action`, `mp_party_create`, `mp_party_leave`, `mp_party_invite`, `mp_party_cancel_invite`, `mp_party_kick_member`, `mp_party_accept_invite`, `mp_party_decline_invite` |
| `tachyon_matchmaking` | `matchmaking_action`, `mp_matchmaking_list`, `mp_matchmaking_queue`, `mp_matchmaking_ready`, `mp_matchmaking_cancel` |

Give the new file a short `//!` comment saying why these are together: they take the registry or the frontend's arguments, and the modules they call do not.

- [ ] **Step 3: Register them**

In `lib.rs`, add `mod tachyon_commands;` and change the 17 `generate_handler!` paths to `tachyon_commands::`. Remove the imports the four source modules no longer use.

- [ ] **Step 4: Confirm the four modules are free of the plugin**

```bash
grep -nE "crate::(conn|tachyon_action)|tauri::|picoframe_core|tauri_plugin_opener" crates/tauri-plugin-coilbox-multiplayer/src/tachyon_auth.rs crates/tauri-plugin-coilbox-multiplayer/src/tachyon_room.rs crates/tauri-plugin-coilbox-multiplayer/src/tachyon_parties.rs crates/tauri-plugin-coilbox-multiplayer/src/tachyon_matchmaking.rs
```

Expected: one line, the `open_url` call in the `live_sign_in` test.

- [ ] **Step 5: Verify**

Run `cargo fmt --all`, `cargo clippy -p tauri-plugin-coilbox-multiplayer --all-targets -- -D warnings`, `cargo build -p coilbox-relay-agent`, then `cargo nextest run -p tauri-plugin-coilbox-multiplayer`. Expected: no warnings, no failures. The relay agent is built first because `relay_spawn.rs` starts the real binary.

Run the handler check. Expected: no output. Run the test count. Expected: 766.

- [ ] **Step 6: Commit**

`git add` the six files by name. Message: `Gather the Tachyon commands in one file (#2450)`

---

### Task 2: Extract `coilbox-lobby-tls`

Same branch as Task 1. Ends pull request 1.

**Files:**
- Create: `crates/coilbox-lobby-tls/Cargo.toml`
- Move: `PLUGIN/src/tls.rs` to `crates/coilbox-lobby-tls/src/lib.rs`
- Modify: root `Cargo.toml`, `Cargo.lock`, `PLUGIN/Cargo.toml`, `PLUGIN/src/lib.rs`, `PLUGIN/src/conn.rs`, `PLUGIN/src/zerok_conn.rs`, `PLUGIN/src/tachyon_ws.rs`, `docs/internal/tachyon-protocol.md` (line 33), `crates/coilbox-lobby-protocol/src/lib.rs` (line 5)

**Interfaces:**
- Produces: crate `coilbox_lobby_tls` with these at its root:
  - `pub enum TlsMode`, `pub enum ConnectError`, `pub trait AsyncReadWrite`
  - `pub async fn connect_stream(..)` and `pub async fn connect_stream_cancellable(..)`, signatures unchanged
  - `pub fn client_config(allow_self_signed: bool) -> Result<rustls::ClientConfig, String>`, which was `pub(crate)`

- [ ] **Step 1: Create the crate**

Add it to `members` after `crates/coilbox-oauth`. Use version `0.0.0`, edition `2021`, licence `MIT`, and a one sentence description. Dependencies: `serde` from the workspace, `tokio` with `net`, `io-util`, `macros`, `time`, `tokio-util` 0.7, `tokio-rustls`, `rustls` and `webpki-roots`. Dev-dependency: `tokio` with `rt` and `macros`.

- [ ] **Step 2: Move the file and point callers at it**

`git mv` the file, delete `mod tls;`, and replace `tls::` and `crate::tls::` paths with `coilbox_lobby_tls::`. That includes the two doc links in `tachyon_ws.rs`. Remove `webpki-roots` from the plugin's `Cargo.toml`. `rustls` and `tokio-rustls` stay until Task 3.

- [ ] **Step 3: Check the certificate code did not change**

Run `git diff --staged -M` on the moved file. Expected: a rename, where the only code change is `pub(crate) fn client_config` becoming `pub fn client_config`. `struct NoVerify` is still private.

- [ ] **Step 4: Correct the two references**

`tachyon-protocol.md` line 33 names `crates/coilbox-lobby-tls/src/lib.rs`. The `coilbox-lobby-protocol` comment says TLS lives in `coilbox-lobby-tls`, and the socket and Tauri IPC in the plugin.

- [ ] **Step 5: Verify and commit**

Run `cargo fmt --all`, then clippy and nextest as in Task 1 with `-p coilbox-lobby-tls -p tauri-plugin-coilbox-multiplayer`. Test counts: 5 and 761. Message: `Move the lobby TLS setup into its own crate (#2450)`

- [ ] **Step 6: Open and merge pull request 1**

Run `bun run check`. Expected: every line says `pass`. Confirm `git diff --stat origin/main -- crates/tauri-plugin-coilbox-multiplayer/build.rs crates/tauri-plugin-coilbox-multiplayer/permissions` prints nothing. The description says `Part of #2450`, with no closing keyword.

---

### Task 3: Extract `coilbox-tachyon-client`

Branch: `git switch -c refactor/2450-tachyon-client --no-track origin/main`, after pull request 1 merges. This task is pull request 2.

**Files:**
- Create: `crates/coilbox-tachyon-client/Cargo.toml`, `crates/coilbox-tachyon-client/src/lib.rs`
- Move from `PLUGIN/src/` to `crates/coilbox-tachyon-client/src/`: `tachyon_auth.rs`, `tachyon_friends.rs`, `tachyon_lobbies.rs`, `tachyon_matchmaking.rs`, `tachyon_messaging.rs`, `tachyon_parties.rs`, `tachyon_room.rs`, `tachyon_rpc.rs`, `tachyon_transcript.rs`, `tachyon_users.rs`, `tachyon_ws.rs`, and the folders `tachyon_friends/`, `tachyon_matchmaking/`, `tachyon_messaging/`, `tachyon_parties/`, `tachyon_room/`, which hold their tests
- Modify: root `Cargo.toml`, `Cargo.lock`, `PLUGIN/Cargo.toml`, and in `PLUGIN/src/`: `lib.rs`, `conn.rs`, `tachyon_commands.rs`, `tachyon_conn.rs`, `tachyon_debug.rs`, `zerok_room.rs`, and the doc links in `zerok_users.rs`, `zerok_chat.rs`, `zerok_battles.rs`
- Modify: `crates/coilbox-tachyon-protocol/src/merge_patch.rs` (line 14), which should name `coilbox-tachyon-client`

**Interfaces:**
- Consumes: `coilbox_lobby_tls::{client_config, AsyncReadWrite}` from Task 2.
- Produces: `coilbox_tachyon_client::<module>`, with each module name unchanged. The plugin uses these, so they are `pub`:

| Module | Items |
|---|---|
| `tachyon_auth` | `access_token`, `sign_in_and_store`, `sign_out`, `signed_in` (already `pub`) |
| `tachyon_friends` | `Friends`, `Request`, `Effect`, `FriendAction`, `reduce`, `applied`, `request_for`, `ids_to_subscribe` |
| `tachyon_lobbies` | `reduce` |
| `tachyon_matchmaking` | `Queues`, `Request`, `Effect`, `MatchmakingAction`, `reduce`, `applied`, `request_for` |
| `tachyon_messaging` | `Conversation`, `MESSAGE_LIMIT`, `Refusal` and its `text` method, `marker_of`, `record_sent`, `record_not_sent`, `reduce`, `rename_threads`, `send_request`, `sender_to_subscribe`, `subscribe_request` |
| `tachyon_parties` | `Parties`, `Request`, `Effect`, `PartyAction`, `reduce`, `applied`, `request_for`, `ids_to_subscribe` |
| `tachyon_room` | `Room`, `Request`, `RoomAction`, `VoteChoice`, `NewLobby`, `battle_config`, `battle_start`, `create_request`, `ids_to_subscribe`, `left`, `mark_leaving`, `match_running`, `reduce`, `requests_for` |
| `tachyon_rpc`, `tachyon_ws` | no change, their items are already `pub` |
| `tachyon_users` | `ids_to_subscribe`, `lobbies`, `reduce` |

`names_in`, `SUBSCRIBE_LIMIT`, `handle_for` and `chat_channel` stay `pub(crate)`. If the compiler asks for an item not listed, make that item `pub` and nothing else.

- [ ] **Step 1: Create the crate**

Add it to `members` after `crates/coilbox-lobby-tls`. In `lib.rs`, declare the modules with their doc comments from the plugin's `lib.rs`: ten as `pub mod`, and `tachyon_transcript` as `#[cfg(test)] mod`.

Dependencies, by path: `coilbox-lobby-tls`, `coilbox-lobby-protocol`, `coilbox-tachyon-protocol`, `coilbox-oauth`, `coilbox-http`, `tauri-plugin-coilbox-play`. From the workspace: `serde`, `serde_json`, `reqwest`. As in the plugin: `url`, `rustls`, `tokio-rustls`, `tokio-tungstenite`, `futures-util`, `tokio` with `net`, `io-util`, `sync`, `rt`, `macros`, `time`, and `tokio-util` 0.7. Dev-dependencies: `tokio` with `test-util`, and `tauri-plugin-opener` for `live_sign_in`.

- [ ] **Step 2: Move the files**

`git mv` the 11 files and five folders. Remove their `mod` lines from the plugin's `lib.rs`.

- [ ] **Step 3: Give `tachyon_rpc` its own `lock_or_recover`**

Replace the `crate::lock_or_recover` import with a private function that has the plugin's exact body:

```rust
/// Lock a mutex, taking the guard back if a previous holder panicked, so one
/// panic does not end every later request on this connection.
fn lock_or_recover<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}
```

- [ ] **Step 4: Fix visibility and callers**

Apply the table above. In the plugin, change `crate::tachyon_*` and `tachyon_*` paths to `coilbox_tachyon_client::tachyon_*`. Files that import the modules by name, such as `tachyon_conn.rs`, change only that `use`. Do not re-export the modules from the plugin's `lib.rs`, because that would hide the boundary.

`tachyon_transcript.rs` has two doc links to `crate::tachyon_conn`. Make them plain text naming the plugin's `tachyon_conn`. The two `cargo test -p` comments in `tachyon_auth.rs` now name `coilbox-tachyon-client`.

- [ ] **Step 5: Drop what the plugin no longer uses**

Remove `coilbox-oauth`, `coilbox-http`, `reqwest`, `url`, `rustls` and `tokio-rustls` from `PLUGIN/Cargo.toml`. Move `tokio-tungstenite` to its dev-dependencies, because only the tests in `tachyon_conn.rs` still use it. Keep `tauri-plugin-opener`, which `mp_tachyon_sign_in` uses.

- [ ] **Step 6: Confirm the boundary**

```bash
grep -rnE "Registry|LobbyEvent|ServerConn|Outbound|tauri::|picoframe" crates/coilbox-tachyon-client/src
```

Expected: nothing outside comments.

- [ ] **Step 7: Verify and commit**

Run `cargo fmt --all`, then clippy and nextest with `-p coilbox-tachyon-client -p tauri-plugin-coilbox-multiplayer`, then the handler check. Test counts: 245 and 516. `git diff --staged -M --stat` shows the moved files as renames. Message: `Move the Tachyon client into its own crate (#2450)`

- [ ] **Step 8: Check a live connection, if the user can sign in**

Follow "Driving the app" in `CLAUDE.md` with a portable profile. The user signs in to a Tachyon server and connects. Expected: the battle list fills. If the user does not do this, the pull request says it was not checked.

- [ ] **Step 9: Open and merge pull request 2**

As in Task 2, Step 6, including `Part of #2450`.

---

### Task 4: Extract `coilbox-relay-client`

Branch: `git switch -c refactor/2450-relay-client --no-track origin/main`, after pull request 2 merges. This task is pull request 3.

**Files:**
- Create: `crates/coilbox-relay-client/Cargo.toml`, `crates/coilbox-relay-client/src/lib.rs`
- Move to `crates/coilbox-relay-client/`: `PLUGIN/src/relay_agent.rs`, `PLUGIN/src/relay_sidecar.rs`, `PLUGIN/tests/relay_spawn.rs`, `PLUGIN/tests/relayed_battle.rs`
- Modify: root `Cargo.toml`, `Cargo.lock`, `PLUGIN/Cargo.toml`, and in `PLUGIN/src/`: `lib.rs`, `conn.rs`, `relay_host.rs`, `turn.rs`, `firewall.rs`, `direct_loopback.rs`
- Modify the comments listed in Step 5

**Interfaces:**
- Produces: `coilbox_relay_client::relay_agent` and `coilbox_relay_client::relay_sidecar`. In `relay_agent`, `CLOSED_WITHOUT_A_REASON` and `NotAllowed::stopped_because(&self) -> Option<String>` go from `pub(crate)` to `pub`. Everything else the plugin uses is `pub` already.
- Produces, in the plugin's `lib.rs`: `fn run_file_path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String>`

- [ ] **Step 1: Move `run_file_path` to the plugin's `lib.rs`**

Move it unedited with its doc comment, apart from dropping `pub`. The path it returns must still be `relay/agent.json` under `coilbox_portable::data_dir`. Update its five callers, all in `lib.rs`, and the doc link in `relay_host.rs`. Remove the `tauri` import from `relay_sidecar.rs`.

Run clippy and nextest for the plugin. Expected: no warnings, no failures. Commit: `Keep the relay run file's path with the commands that use it (#2450)`

- [ ] **Step 2: Create the crate**

Add it to `members` after `crates/coilbox-tachyon-client`. `lib.rs` declares both modules `pub`, with their doc comments from the plugin. Dependencies, by path: `coilbox-relay-protocol`, `coilbox-proc`. Dev-dependencies: `coilbox-lobby-protocol` by path, `serde_json`, `tempfile` and `base64` from the workspace, and `ring` 0.17.

- [ ] **Step 3: Move the four files and fix the callers**

`git mv` them. Change `crate::relay_agent` and `crate::relay_sidecar` in the plugin to `coilbox_relay_client::`, and `tauri_plugin_coilbox_multiplayer::` in both integration tests to the same. The two doc links in `relay_agent.rs` to `crate::relay_host` become plain text naming the plugin's `relay_host`.

- [ ] **Step 4: Drop what the plugin no longer uses**

Remove the dev-dependencies `ring` and `base64`. Keep `coilbox-proc` for `firewall.rs`, and `coilbox-relay-protocol` and `tempfile`, which other modules use.

- [ ] **Step 5: Correct the comments that name the old crate**

These should name `coilbox-relay-client`:

- `crates/coilbox-relay-agent/src/main.rs`, lines 310 and 825
- `crates/coilbox-relay-agent/src/allocation.rs`, lines 55, 127, 1200 and 1549
- `crates/coilbox-relay-agent/tests/control_channel.rs`, line 159
- `crates/coilbox-relay-protocol/src/lib.rs`, line 544
- `crates/tauri-plugin-coilbox-unitsync/src/sidecar.rs`, line 1773
- `relay_host.rs`, line 93, and the `cargo test -p` line in `relayed_battle.rs`

Leave line 384 of `coilbox-relay-agent/src/demux.rs`, because `direct_loopback.rs` stays in the plugin. Line numbers are from 22 December 2026, so search for `tauri-plugin-coilbox-multiplayer` if they have moved.

- [ ] **Step 6: Verify**

Run `cargo tree -p coilbox-relay-client -e normal --depth 1`. Expected: only `coilbox-proc` and `coilbox-relay-protocol`.

Run `cargo fmt --all` and `cargo build -p coilbox-relay-agent`, then clippy and nextest with `-p coilbox-relay-client -p tauri-plugin-coilbox-multiplayer`, then the handler check. Test counts: 46 and 470.

- [ ] **Step 7: Run the ignored coturn tests**

```bash
cargo nextest run -p coilbox-relay-client --test relayed_battle --run-ignored only
```

Expected: 10 passed. `turnserver` is installed on this machine. If one fails, run the same test on `origin/main` before deciding the move caused it.

- [ ] **Step 8: Commit**

Message: `Move the relay client into its own crate (#2450)`

- [ ] **Step 9: Open and merge pull request 3**

As in Task 2, Step 6, but the description says `Closes #2450`. It also says that `lib.rs`, the connection loops, `relay_host` and `turn` stay in the plugin on purpose, and links the spec.
