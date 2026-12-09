# Panel sandbox test

A small Tauri app that checks the skins design's plan for panels on the platform it runs on. The plan is in `docs/superpowers/specs/2026-12-08-skins-design.md`, section "Panels". Issue #5790 asked for it.

It opens one small window per case, runs every case, writes `results.json` beside this file and exits. It pins `tauri` and `tauri-build` to the versions in Coilbox's `Cargo.lock`, and its own `Cargo.lock` started as a copy of Coilbox's, so `wry` and the webview crates match too. When Coilbox moves to a new Tauri or wry, move these pins with it and run the workflow again.

It is its own cargo workspace and biome ignores the folder, so Coilbox's checks never build or lint it.

## Running it

On GitHub, run the "panel sandbox test" workflow from the Actions tab. It runs on macOS, Windows and Linux and uploads each platform's `results.json` and `stderr.log`.

Locally:

```sh
cd tools/panel-sandbox-test
cargo build
./target/debug/panel-sandbox-test
```

Set `PANEL_TEST_SHOW=1` to show every case window. Without it only the sound cases show, since a hidden window may not play sound. `PANEL_TEST_OUT` changes where the results go.

The `served-` cases test the Windows plan (#5798): the panel is a page served from the skin's folder, with the CSP as a header, the WebRTC deletion script added by the protocol and the parent's `frame-src` naming the skin's folder. Their verdicts are the `served_claim` keys, and `served_plan` has each case.

The `c7-` cases test sound. `c7-panel` (`c7-served-panel` on Windows) must play `tone.wav` from a `blob:`, and `c7-control-no-blob-media` (`c7-served-control-no-blob-media` on Windows) must be refused it (#5833). The `playlist` cases play HLS and DASH playlists that name the case's listener, and `claim3.media_playlists` says what arrived.

## Reading the results

`verdict` says for each claim whether it holds or fails, and `failures` says why. A claim that fails is a result, and the app still exits 0.

Every test has a control, a weaker frame that must show the thing the test looks for, such as the same frame without the CSP. A control that does not fire goes in `broken_controls` and the app exits 2, because then the run could not have seen a failure either.

Results come from the trusted side only:

- a command that counts calls, for commands
- a TCP and a UDP listener on 127.0.0.1 per case, for the network
- the requests that reach the `coilbox` protocol handler, for files

The one exception is sound, where the frame's own report is the evidence, since whether `play()` resolves is what a panel can see.
