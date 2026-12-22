# Multiplayer crate split

Issue: #2450

## Goal

Move the parts of `tauri-plugin-coilbox-multiplayer` that do not need a live connection into their own crates. Each one can then be read and tested alone, and the compiler stops it from reaching back into the plugin.

The crate is 42,415 lines, counting its tests. This moves up to 15,106 of them.

Success means:

- the Tachyon and relay client code builds and passes its tests without the plugin
- `Registry`, `Outbound`, `LobbyEvent` and `ServerConn` are still private to the plugin
- the app behaves as it did before, with the same commands, permissions and events
- no test is lost on the way

Out of scope:

- shrinking `lib.rs`. It is 6,538 lines, and most of its commands choose between protocols, so they belong to none of the new crates.
- a Zero-K crate. Most of the `zerok_*` modules could move the same way, but the issue leaves them in the plugin.
- moving `BattleConfig` out of the play plugin
- any change to behaviour, or any tidying of code that moves
- faster builds. Nobody has timed them, so this makes no claim about them.

## What the code allows

The issue proposed moving the registry types from `conn.rs` into a small connection crate, with the Tachyon and relay crates above it. That would be circular:

- `ServerConn` holds a `TachyonClient`, a `RelayHost` and the relay credential slots. `Outbound` and `TachyonAction` hold action types from five Tachyon modules and from `zerok_conn`.
- `relay_host`, `turn` and `tachyon_conn` take the registry as an argument.

Most modules are on only one side of that. The Tachyon modules that parse messages and update state never name a connection type, and neither do `relay_agent` or `relay_sidecar`. The exceptions are 14 thin commands in `tachyon_room`, `tachyon_parties` and `tachyon_matchmaking`, which take the registry and pass an action to it.

So the new crates go below the connection code. The plugin depends on them, and they know nothing about it.

## Approaches

1. Move only the modules that sit below the connection code. Chosen. The registry stays private and every step is a move. The cost is that `tachyon_conn`, `relay_host` and `turn` stay in the plugin, so it keeps some Tachyon and relay code.
2. The full split in the issue. It would also move those three modules. It needs public registry types, and the circular dependency has to be designed away first, which means changing code that hosts and runs live battles.
3. Leave the crate alone. The modules are already separate files. Nothing would then stop a new reference from a protocol module back to the registry.

## The crates

| Crate | Modules | Lines |
|---|---|---|
| `coilbox-lobby-tls` | `tls` | 332 |
| `coilbox-tachyon-client` | `tachyon_auth`, `tachyon_friends`, `tachyon_lobbies`, `tachyon_matchmaking`, `tachyon_messaging`, `tachyon_parties`, `tachyon_room`, `tachyon_rpc`, `tachyon_transcript`, `tachyon_users`, `tachyon_ws` | up to 11,164 |
| `coilbox-relay-client` | `relay_agent`, `relay_sidecar`, `tests/relay_spawn.rs`, `tests/relayed_battle.rs` | up to 3,610 |

The two "up to" figures include the commands and the one function that stay behind.

```
tauri-plugin-coilbox-multiplayer
  -> coilbox-tachyon-client -> coilbox-lobby-tls
  -> coilbox-relay-client
  -> coilbox-lobby-tls
```

`tls` has its own crate because the plugin's TASServer and Zero-K connections use it as well as the Tachyon WebSocket.

These stay in the plugin: `lib`, `conn`, `tachyon_conn`, `tachyon_debug`, `relay_host`, `turn`, `firewall`, `uberserver`, `admin_command`, `dmlog`, `probe`, `direct_loopback` and every `zerok_*` module.

## Details at the boundary

- Commands. 17 commands stay in the plugin, in a new `tachyon_commands.rs`: the 14 above and the three in `tachyon_auth`. Their names do not change, so `build.rs`, `permissions/` and the frontend do not either.
- `run_file_path` moves from `relay_sidecar` to the plugin's `lib.rs`, where all its callers are. It is the only function in the two relay modules that needs Tauri.
- `lock_or_recover` stays in the plugin. `tachyon_rpc` is the only moving module that uses it, and gets a private copy of its one line body.
- Visibility. An item becomes `pub` only if the plugin uses it. In `relay_agent` that is `stopped_because` and `CLOSED_WITHOUT_A_REASON`.
- `VoteChoice` moves with `tachyon_room`. `lib.rs` and `zerok_room` import it from the new crate.
- `coilbox-tachyon-client` still compiles Tauri. It depends on `tauri-plugin-coilbox-play` for `BattleConfig`, and on `coilbox-oauth`, which depends on `tauri-plugin-coilbox-lobby-servers`. Moving `BattleConfig` alone would not change that.
- Module names stay the same, so git shows each move as a rename and most callers change only their `use` lines.
- No new outside dependency. Each crate takes the versions the plugin already uses, and the plugin drops any dependency it no longer uses.

## Order of work

Size: M. Each step is one pull request, merged before the next one starts.

1. Move the 17 commands into `tachyon_commands.rs`, and extract `coilbox-lobby-tls`.
2. Extract `coilbox-tachyon-client`. This is most of the work, because its items need their visibility checked.
3. Extract `coilbox-relay-client`, with `run_file_path` moved first.

Each step also adds its crate to the workspace and corrects the comments and docs that name a moved path. Those include `docs/internal/tachyon-protocol.md`, the comments in `coilbox-relay-agent` and `coilbox-relay-protocol`, and the `cargo test -p` commands written in the tests.

## Checking each step

- `bun run check` passes.
- `cargo nextest list --workspace` shows the same number of tests before and after, ignored ones included.
- `permissions/` and `COMMANDS` in `build.rs` have no diff.
- `git diff -M` shows the moved files as renames, with changes only to imports, visibility and paths.
- After step 3, the ignored tests in `relayed_battle.rs` run from their new crate on a machine with coturn. CI does not run them. If coturn is not available, the pull request says they were not run.
- After step 2, the app connects to a Tachyon server from a portable test profile, if the user has an account to sign in with. An agent does not sign in. Otherwise the pull request says it was not checked.

## Left to the builder

- which modules' items need `pub`, beyond the two named above. The compiler lists them.
- the exact dependency features of each new crate
- how to split the commits inside a pull request
