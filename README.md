<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/public/coil-mark-dark.svg">
    <img src="docs/public/coil-mark-light.svg" alt="Coilbox" width="112" height="112">
  </picture>
</p>

<h1 align="center">Coilbox</h1>

<p align="center">
  <a href="https://hub.coilbox.org">Coilbox Hub</a> ·
  <a href="https://discord.gg/GUpRg6Wz3e">Discord</a> ·
  <a href="https://coilbox.org/">Documentation</a>
</p>

<p align="center">
  A desktop app for playing and building games on the
  <a href="https://github.com/beyond-all-reason/RecoilEngine">Recoil</a> and Spring RTS engines.
</p>

- Get games, maps and engines from the rapid repositories and springfiles, through a
  bundled `pr-downloader` sidecar, including curated map packs in one click.
- Play: a lobby client with chat channels, battle rooms, self-hosting and moderation
  tools, plus singleplayer skirmish, campaigns, roguelite runs and galactic conquest.
- Make: scenarios and missions, battle presets, base blueprints, unit tweaks, a unit
  builder, and map compiling and decompiling.
- Share what you make through the hub, and import anyone else's in one click.
- Reskin and narrow the app for your own game with a distribution profile, or run it
  portable from a folder.

Coilbox is a [Tauri](https://tauri.app) v2 app that composes
[picoframe](https://github.com/tomjn/picoframe) plugins.

## Install

Download the build for your OS from [Releases](https://github.com/tomjn/coilbox/releases).

**macOS:** Coilbox needs macOS 15 or later on Apple Silicon. The app is ad-hoc signed but **not notarized** (no Apple Developer
account), so Gatekeeper blocks it on first launch. After copying Coilbox to
Applications, clear the download quarantine:

```sh
xattr -dr com.apple.quarantine /Applications/Coilbox.app
```

(or right-click the app → Open, then confirm in System Settings → Privacy &
Security). This is a one-time step per download.

## Develop

```sh
bun install
bun run tauri dev
```

Requires [Bun](https://bun.sh), a Rust toolchain, and the Tauri system
dependencies for your OS.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, the plugin layout, the lint/test
suite CI runs, and PR conventions. Branding a game is a single-file edit that needs
no build — see [Branding catalog](#branding-catalog). All participation is under our
[Code of Conduct](CODE_OF_CONDUCT.md).

## Architecture

- `src/` — the React frontend. `app.plugins.ts` lists the picoframe plugins.
- `src/prdownloader/` — the pr-downloader plugin's frontend (nav, routes, the
  rapid explorer view, typed IPC bindings).
- `crates/tauri-plugin-coilbox-prdownloader/` — the plugin's Rust half: shells out
  to the bundled `pr-downloader` sidecar and fetches/parses the rapid index. ACL
  identifier `coilbox-prdownloader`.
- `src-tauri/binaries/` — the `pr-downloader` sidecar binaries, one per target
  triple (Tauri `externalBin`).

The frame, CLI, and plugin contract come from the published `@picoframe/*` packages.

## The pr-downloader sidecar

`pr-downloader` is sourced from the
[RecoilEngine](https://github.com/beyond-all-reason/RecoilEngine) releases
(Linux/Windows) and built from source for macOS (no official macOS build exists).
The binaries are committed under `src-tauri/binaries/pr-downloader-<target-triple>`.

It is bundled as a Tauri **resource folder** (`prdownloader/`), not an
`externalBin`: the Windows build is MinGW and loads `libcurl.dll` / `zlib1.dll` /
`libwinpthread-1.dll` from its own directory, so those DLLs (committed under
`src-tauri/binaries/pr-downloader-win-dll/`, a matched set from one engine
release) must ship beside it. `scripts/assemble-prdownloader.sh` builds the
per-platform folder from the committed prebuilts (run automatically by
`bun tauri dev` and in CI); the assembled folder is gitignored. For dev, set
`PRD_SIDECAR` if the sidecar isn't found via the resource dir.

> **Note:** macOS is arm64-only (Apple Silicon) by design. The committed
> `aarch64-apple-darwin` binary links only `/usr/lib` libraries, with minizip and
> jsoncpp built in. `scripts/build-prdownloader-macos.sh` rebuilds it from a
> pinned pr-downloader commit and fails if the result links anything from
> Homebrew. Check with `otool -L src-tauri/binaries/pr-downloader-aarch64-apple-darwin`.

## Branding catalog

Coilbox brands game detail/grid views (banners, logos, screenshots, external
links) from a community-maintainable catalog, overriding the game's own
loading-screen art when an entry matches. Games increasingly ship a Lua-rendered
loading screen (or dead `modinfo` links), so the catalog is how you supply
current art/links without touching already-published game archives.

**The catalog is a single file:** `catalog.json` at the repo root. That one
file is both the source the app fetches at runtime (from the `main`-branch raw
URL) and the copy bundled into the app as an offline/first-run seed. Because it's
fetched at runtime, catalog edits merged to `main` reach users **without an app
release** — no version bump, no rebuild. The fetch URL is currently fixed to
this repo's `main` copy (`DEFAULT_BRANDING_CATALOG_URL` in
`src/content/branding.ts`).

### Editing it

Edit `catalog.json` and open a PR against `main`. Validate the JSON before
pushing (`jq . catalog.json`). Each `entries[]` item brands exactly one game:

```jsonc
{
  "id": "splinter-faction",                 // required, unique slug
  "match": { "regex": "^Splinter *Faction" }, // required, see below
  "title": "Splinter Faction",              // optional display-name override
  "banner": ["https://.../banner.png"],     // ordered URL fallbacks
  "logo":   ["https://.../logo.webp"],
  "screenshots": [{ "urls": ["https://..."], "caption": "…" }],
  "videos": [{ "kind": "youtube", "id": "…", "title": "…" }],
  "links":  [{ "label": "Website", "url": "https://…" }]
}
```

- Everything except `id` and `match` is optional — an entry can be pure link
  backfill (only `links`) for a game whose `modinfo` site is dead.
- `banner`, `logo`, and each screenshot's `urls` are **ordered fallback arrays**:
  candidates are tried in order until one fetches. Image URLs must be **https**.
  URLs may point anywhere (project sites, itch.io, imgur, GitHub) — the catalog
  stores only URLs, hosts no binaries, and the app proxies images so no CSP
  host-allowlisting is needed.

### Matching (narrow, per-project)

`match` is tested against the installed game's identity (`game.name`, with
`game.info.shortname` as a secondary target for `names`):

- `regex` — case-insensitive, tested against `game.name`.
- `names` — case-insensitive exact matches against `game.name` /
  `game.info.shortname`; these take precedence over `regex` within an entry.
- Entries are evaluated top-to-bottom and the **first** match wins, so order
  most-specific first.
- An invalid regex skips only that entry, not the whole catalog.

Keep matchers tight and per-project: games that share ancestry (e.g. Balanced
Annihilation, Beyond All Reason, Splinter Faction) are **distinct** projects, and
a broad ancestral pattern would misbrand siblings. Verify every pattern against
the real installed `game.name` (which usually embeds a version) before landing
it.

### Caches

Resolved catalog and images are cached under the app cache dir
(`coilbox-branding/catalog.json` and `coilbox-branding-images/`). On network
failure the app falls back to that disk cache, then the bundled seed, so branding
degrades gracefully rather than hard-failing.

### Suggested content and map packs

Besides `entries[]`, the catalog carries a `suggested` block of curated content
offered to users who have none yet (or from the Maps download page):

```jsonc
{
  "suggested": {
    "games": [
      { "id": "metal-factions", "title": "Metal Factions",
        "download": { "kind": "rapid", "tag": "metalfactions:stable" } }
    ],
    "maps": [
      { "id": "supreme-isthmus", "title": "Supreme Isthmus v2.1",
        "filename": "supreme_isthmus_v2.1.sd7",
        "download": { "kind": "map", "springName": "Supreme Isthmus v2.1" } }
    ],
    "mapLists": [
      { "id": "starter-pack", "title": "Starter pack",
        "blurb": "A handful of well-rounded maps to get a first game going.",
        "maps": [
          { "id": "supreme-isthmus", "title": "Supreme Isthmus v2.1",
            "filename": "supreme_isthmus_v2.1.sd7",
            "download": { "kind": "map", "springName": "Supreme Isthmus v2.1" } }
        ] }
    ]
  }
}
```

- A `download` is one of `{ "kind": "rapid", "tag", "masterUrl"? }`,
  `{ "kind": "map", "springName", "searchUrl"? }`, or
  `{ "kind": "url", "url", "filename", "subdir"? }`.
- **`mapLists[]`** are curated **map packs** shown on the Maps download page. Each
  has an `id`, `title`, optional `blurb`, and a `maps[]` array of the same map
  shape used in `suggested.maps`. "Download all" queues the whole pack through the
  normal download queue (already-present maps are skipped).
- A distribution profile can ship its own packs too, via `mapLists` in
  `.coilbox/profile.json` — see
  [Distribution profile](docs/developers/distribution-profile.md). Catalog packs are listed
  first, then profile packs, deduped by `id`.

## Licensing

Coilbox's own code is MIT. The Lua under `lua/`, which runs inside the engine, is
offered under the MIT licence or the GNU General Public License version 2 or any
later version, at your choice. See [lua/LICENSE.md](lua/LICENSE.md). The installed app carries the notice and both licence texts in a `coilbox-licence` folder beside the Lua it ships, and coilbox writes the same folder when it installs the blueprint widget into a content folder.

The app lists the code, programs and art that other people made, with their licence texts. Open Settings, General, and then "Open source licences" under About Coilbox. [Licences of what ships](docs/developers/licences.md) says where that list comes from and how to add to it.

Two of the programs that ship beside the app are GPL. Coilbox runs each as a separate process, and its source is public:

| Program | Licence | Source |
| --- | --- | --- |
| `pr-downloader` | GPL-2.0-or-later | <https://github.com/beyond-all-reason/pr-downloader> |
| `mapcompile` and `mapdecompile` | GPL-2.0-or-later | <https://github.com/tomjn/SpringMapConvNG> |

The third is [`uberstress`](https://github.com/tomjn/uberstress), which holds Go's standard library.

### Bundled third-party assets

Art and data in the repository are not covered by the MIT licence on the code. Each keeps its own terms:

| Asset | By | Licence |
| --- | --- | --- |
| `src/lego/reference/armsolar.json`, the unit builder's reference model, converted from [Beyond All Reason](https://github.com/beyond-all-reason/Beyond-All-Reason)'s `objects3d/Units/armsolar.s3o` | Cremuss | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), and so is anything derived from it |
| `src-tauri/legoparts/`, apart from `packs/`, the bundled unit builder parts pack, from KaiserJ's original [lego parts library](https://springrts.com/phpbb/viewtopic.php?t=22283) | KaiserJ | "do whatever the heck you'd like with these" |
| `src-tauri/tilesets/coilbox-temperate/`, the terrain tiles that ship with coilbox, drawn by `bun run tiles:own` | Coilbox | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `src-tauri/legoparts/packs/`, the indoor LEGO parts and their texture sheets, made by `bun run indoor:library` and `bun run indoor:sheet` | Coilbox | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `src/content/engineKeybinds.generated.ts`, `src/content/engineUnitFields.generated.ts`, `src/data/engineLuaCompat.json` and `src/data/engineMapInfoKeys.json`, engine reference data from [RecoilEngine](https://github.com/beyond-all-reason/RecoilEngine): key names and default values, with field descriptions in `engineUnitFields` and changelog lines in `engineLuaCompat`. Also the command and game numbers in `crates/coilbox-springlua/src/unitscript_game.rs` | RecoilEngine | GPL-2.0-or-later |
| The public lobby servers in `src/lobby-servers/config.ts`, from [SkyLobby](https://github.com/skynet-gh/skylobby)'s list | skynet | MIT |
| `crates/coilbox-tachyon-protocol/schema/compiled.json`, the [Tachyon](https://github.com/beyond-all-reason/tachyon) protocol schema | Beyond All Reason | MIT |
| `src/conquest/realstars/catalogue.json`, made from [The One Hundred Nearest Star Systems](http://www.recons.org/TOP100.posted.htm) | RECONS | None given |
