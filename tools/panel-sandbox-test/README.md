# Panel sandbox test

A small Tauri app that checks the skins design's plan for panels on the platform it runs on. The plan is in `docs/superpowers/specs/2026-12-08-skins-design.md`, section "Panels". Issue #5790 asked for it.

It opens one small window per case, runs every case, writes `results.json` beside this file and exits. It pins `tauri` and `tauri-build` to the versions in Coilbox's `Cargo.lock`, and its own `Cargo.lock` started as a copy of Coilbox's, so `wry` and the webview crates match too. When Coilbox moves to a new Tauri or wry, move these pins with it. The workflow fails a pull request whose `Cargo.lock` has different `tauri` or `wry` versions from this folder's, and runs the test on any pull request that changes this folder.

It is its own cargo workspace and biome ignores the folder, so Coilbox's checks never build or lint it.

## Running it

The "panel sandbox test" workflow runs it on macOS, Windows and Linux and uploads each platform's `results.json` and `stderr.log`. It runs every Monday, because the runners' webviews update without any change here, on pull requests that change this folder, and from the Actions tab.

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

`verdict` says for each claim whether it holds or fails, and `failures` says why.

Every test has a control, a weaker frame that must show the thing the test looks for, such as the same frame without the CSP. A control that does not fire goes in `broken_controls`, and that claim's verdict says it holds only where its controls fired, because elsewhere the run could not have seen a failure either.

Some claims fail on some platforms by design, and some controls cannot fire there. `expected/<os>.json` holds the verdicts each platform gave when the plan was last checked. The app exits 0 when every verdict matches that file and 1 when any differs, and `differences_from_expected` lists the claims that changed. When a verdict changes, read why in `failures` and `broken_controls`, decide whether the plan still holds, then update the file to match.

A claim may list more than one verdict when the platform gives either from run to run. On Windows, `claim2_files` gave all three verdicts in three runs with the same WebView2, because the sandboxed `srcdoc` frames, test and control alike, sometimes cannot load files at all. Nothing outside the skin's folder loads in either case, and Windows panels are served pages, which `served_claim2_files` covers.

Results come from the trusted side only:

- a command that counts calls, for commands
- a TCP and a UDP listener on 127.0.0.1 per case, for the network
- the requests that reach the `coilbox` protocol handler, for files

The one exception is sound, where the frame's own report is the evidence, since whether `play()` resolves is what a panel can see.
