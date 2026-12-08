# Skins

A skin is a package a player picks in Settings to change how Coilbox looks and how it is laid out. It can recolour the app, restyle it with CSS, hide pages, rearrange the home page, replace the home page with a title screen, add music and draw animated scenes with JavaScript. Players share skins as GitHub repos and the hub lists them.

A skin is not a distribution profile. A distribution profile is put on disk by whoever ships Coilbox with a game, and it also decides where data lives, which servers Coilbox talks to and who updates the app. A skin comes from a stranger, so it can change what the player sees and nothing else.

Tickets: coilbox milestone "Skins" (#5790 to #5806) and coilbox-hub milestone "Skin listings" (tomjn/coilbox-hub#974 to #978).

## Decisions

- The name is "skin".
- A skin uses a fixed list of presentation fields. Any other field is ignored and reported.
- A skin cannot make Coilbox load or open a remote address. Every file it uses is inside its own package.
- A skin puts no HTML into Coilbox's own page. Its config, its CSS and its Markdown pages reach that page. Its HTML and JavaScript run in sandboxed frames, called panels here.
- Coilbox asks before installing a skin, and says what the skin contains.
- Skins are stored under the data folder and the active one is a setting. Switching skins never moves settings or logins.
- A skin holds no seeds, so switching leaves no settings behind.
- A newly picked skin is on trial until the player keeps it. Restarting Coilbox without keeping it returns to the previous one.
- A skin is published as a GitHub repo whose latest release carries `skin.zip` and `skin.json`. Coilbox offers updates. Each skin has its own auto-update switch, off by default.
- A distribution can bundle skins, name one as its default and switch the picker off.
- Picking a skin never lifts a distribution's narrowing. A separate switch, "Show all of Coilbox", does.
- The hub lists a skin and stores none of its files.

## The package

```
skin.json
skin.css
panels/
  title/
    index.html
    app.js
art/
sounds/
pages/
  about.md
```

`skin.json` is the only required file, and it sits at the top level or inside a single top folder. Every path in it is relative to the skin's folder.

```json
{
  "version": 1,
  "name": "Core Prime",
  "description": "A dark red command console with an animated title screen.",
  "author": "someone",
  "licence": "MIT",
  "mode": "dark",
  "accent": "red",
  "css": "skin.css",
  "hide": ["conquest.list"],
  "welcome": { "panel": "panels/title/index.html" },
  "backdrop": { "panel": "panels/stars/index.html" },
  "sound": { "tracks": ["sounds/theme.ogg"] }
}
```

### Fields a skin may use

| Field | Meaning in a skin |
| --- | --- |
| `version` | Schema version, `1`. Required. |
| `name` | Shown in the picker and on the hub. Required. |
| `description`, `author`, `licence` | Shown in the picker, the install prompt and on the hub. |
| `title`, `mode`, `accent`, `base`, `theme`, `background` | As in a distribution profile. |
| `css` | A stylesheet applied to Coilbox's own page. New in skins. |
| `layout` | As in a profile, except `sidebarCollapsed` and each logo's `href` are ignored. |
| `hide`, `hideSettings` | As in a profile. The Skins settings section cannot be hidden. |
| `welcome` | `{ "panel": "<path>" }` only. The `html` and `css` keys are not read. |
| `home` | As in a profile, except a zone entry's `html`, `before` and `after` are not read. A custom block is `{ "panel": "<path>", "height": 320 }`, with the height in CSS pixels. |
| `onboarding`, `splash`, `sound`, `quit` | As in a profile. |
| `backdrop` | `{ "panel": "<path>" }`. A panel drawn across the whole window behind the app, which takes no clicks. New in skins. |

A `pages/` folder works as it does in a profile. A skin's pages are served under `#/pages/skin/<path>`, so they cannot collide with a distribution's own pages. A line holding only `@panel/<path>` embeds a panel in a page. In a skin, `@skin/<path>` means what `@.coilbox/<path>` means in a profile.

### What a skin cannot carry

Everything not in the table is ignored, and the skin's entry in the picker says which keys were dropped. The ones worth naming, with the reason:

- `lobby`, `hubUrl`, `hubAssetsUrl`, `presetPackHosts` and `release` change where Coilbox connects or downloads from. A login would be sent to whatever server `lobby.official` names.
- `updater`, `authoring`, `hub`, `fullscreenLocked` and `skinPicker` are locks.
- `features`, `advanced`, `fullscreen`, `defaultLocale` and `layout.sidebarCollapsed` are seeds. They write a setting once and it stays after the skin is gone.
- `links` and a logo's `href` open remote addresses.
- `gameFilter`, `mapLists`, `excludedMaps`, `conquest`, `ai`, `start`, `onlyOwnMaps`, `factionLogos`, `setupImage` and `icon` belong to a game, not to a look.
- Language packs. A pack only works against the Coilbox release it was compiled from, so a shared skin's pack would go stale.

A skin's `sound.enabled` and `sound.volume` apply while that skin is active and write no setting.

### No remote addresses

Coilbox refuses to install a skin when any of these names an address outside the skin's folder:

- a path in `skin.json`
- a `url()` in `skin.css`, in a `theme` value or in `background`
- an `@import` in `skin.css`
- an image in a Markdown page

Markdown links to `http` and `https` addresses in a skin's pages are shown as text and are not followed.

The CSS check reads the parsed stylesheet, not the raw text, so an escaped `url(` is still seen. A refusal names the file and the rule.

CSS without a remote address has no way to send anything out. It can still cover or hide parts of the app, which is what the trial is for.

### Files and limits

The zip is unpacked by the unpacker the conquest map import uses today, moved to a shared crate, with the same limits: 256 MiB unpacked and 1024 entries (`MAX_UNPACKED_BYTES` and `MAX_ENTRIES` in `crates/tauri-plugin-coilbox-conquest/src/maps.rs`). It refuses symlinks and paths that leave the folder, and counts the bytes it reads and not the size the zip declares.

Allowed file types are `json`, `css`, `html`, `js`, `mjs`, `md` and the media types `coilbox_portable::mime_for` already knows. Other files are skipped.

## Panels

A panel is one HTML file from the skin, drawn in a frame. It is how a skin runs JavaScript, so a canvas title screen or a small React app is a panel.

Coilbox reads the HTML file and gives it to the frame as `srcdoc`, with three things added at the top:

- A CSP meta tag that allows scripts, styles, images, media, fonts and `fetch` from the skin's own folder only, written as a path (`coilbox://localhost/skin/<id>/`, and `http://coilbox.localhost/skin/<id>/` on Windows). It allows inline scripts and styles, `data:` and `blob:` images, and nothing else. Nested frames and form posts are off.
- A `<base>` tag pointing at the panel file's folder, so a normal build's relative paths resolve.
- A script that runs before the skin's own, for whatever the sandbox spike finds must be removed from the page, such as `RTCPeerConnection`.

The frame has `sandbox="allow-scripts"` and nothing else. While any panel can be on screen, Coilbox's own page carries a CSP meta tag with `frame-src` limited to its own scheme, which stops a panel navigating itself to a remote page.

The reasons for each choice come from the macOS spike on Tauri 2.13.0:

- The page is `srcdoc` and not a `coilbox://` address because Tauri treats every registered custom scheme as a trusted local origin. A `srcdoc` frame counts as remote, and commands were refused there even when the test handed the frame the real invoke key.
- The CSP names the skin's folder and not the scheme because the `coilbox://` protocol also serves `.coilbox/` in portable mode, which holds the data folder, and it answers with `Access-Control-Allow-Origin: *`.
- `frame-src` on the parent is the navigation fix because wry does not hook frame navigation on Windows.

A sandboxed frame has no origin of its own, so a panel has no `localStorage`, cookies or IndexedDB.

### What a panel can ask for

A panel talks to Coilbox with `postMessage`. Coilbox accepts a message only from a frame it created.

| Message from the panel | Effect |
| --- | --- |
| `{ "coilbox": 1, "action": "navigate", "route": "battles" }` | Goes to that route. Takes the same spellings as `data-coilbox-action="navigate"`. |
| `{ "coilbox": 1, "action": "quit" }` | Closes Coilbox. |

| Message to the panel | When |
| --- | --- |
| `{ "coilbox": 1, "type": "theme", "mode": "dark", "colors": { ... } }` | Once when the panel loads, and again when the theme changes. `colors` holds the theme's CSS variables by name. |

A panel receives nothing else. It is not told the player's name, the installed games or anything about a match. Data for panels is added one item at a time when a skin needs it, because each item is data a stranger's script then holds.

### What the spike found and what is still open

On macOS, as run:

| Claim | Result |
| --- | --- |
| A sandboxed frame cannot call a Tauri command | Holds |
| The CSP stops every request leaving the frame | 16 request types blocked. WebRTC and preconnect get out. |
| The frame cannot navigate away | The frame can navigate itself. `frame-src` on the parent stops it. |

Still to run, on all three platforms where noted:

- Every claim on Windows and Linux. On Windows wry injects Tauri's scripts and the invoke key into every frame, so the sandbox and the CSP are the only barriers.
- That a panel cannot read `coilbox://localhost/portable/...` or another skin's folder.
- A fix for WebRTC that a script cannot undo.
- Whether preconnect can be stopped.
- That a CSP meta tag added by script at boot is enforced.
- That module scripts load with the `<base>` tag.
- Whether a panel can play sound before the player clicks.

The rule for a failed claim: if a panel can call a command or read a file outside its skin on a platform, panels are off on that platform and a skin shows without them. If a panel can only reach the network, panels stay on and the install prompt says so.

## Installing

A skin is installed from one of three places:

- A GitHub repo. The player gives `owner/name` or the repo's address. Coilbox reads the latest release through `dl_github_latest_release`, downloads the asset named `skin.zip` and checks it against the `digest` GitHub gives for the asset.
- A zip file on disk.
- A folder on disk, for someone writing a skin. Coilbox reads it in place, and a Reload button re-reads it.

A GitHub address pasted into Settings > Import, or opened as a `coilbox://import?url=` link, is offered as a skin when the repo's latest release has a `skin.zip`.

### The prompt

Before a skin is installed, a drawer shows its name, author, licence and where it came from, and lists what it contains:

- "Changes colours and layout", always.
- "Restyles Coilbox with its own CSS", when it has a `css` file.
- "Runs scripts in panels", when it has any panel.
- "Plays sound", when it has tracks or a panel has audio or video files.

It then says what a skin cannot do, in the words the spike supports for the platform. The list is built from the unpacked files, never from the `skin.json` in the release.

A skin a distribution bundles is not asked about, because the bundler put it on disk.

### Storage

```
<data>/skins/
  index.json
  <uuid>/
    skin.json
    ...
```

`index.json` records each skin's id, name, where it came from (`github` with repo and tag, `file`, or `folder` with its path), the sha256 of its zip, what the player agreed to, and its auto-update switch. The id is a UUID, because a repo name can hold characters `valid_id` refuses.

The `coilbox://` protocol gains a `skin` root: `coilbox://localhost/skin/<id>/<path>`.

## Picking a skin

Settings > Skins lists the distribution's own look when there is a distribution profile, "Standard Coilbox", any bundled skins and the installed ones, with Add, Update and Remove.

Picking one puts it on trial. Coilbox reloads its page, as "Reload profile" does, and shows a bar with Keep and Go back. Keep saves the choice as the `skins.active` setting. The trial id is held by the Rust side for the life of the process and is never written to disk, so quitting and starting Coilbox again without keeping returns to the kept skin. A skin that hides the bar or covers the app can therefore never be kept.

An update to the active skin goes on trial the same way.

### How a skin combines with a distribution profile

Coilbox works out one profile at boot from the distribution's profile, the active skin and the "Show all of Coilbox" switch.

1. Start from the distribution's profile, or the empty one on an ordinary install.
2. When a skin is active, or "Standard Coilbox" is picked, these fields come from the skin and from nowhere else: `title`, `layout`, `welcome`, `home`, `onboarding`, `splash`, `sound`, `background`, `theme`, `accent`, `base`, `mode`, `quit`, `css` and `backdrop`. "Standard Coilbox" sets none of them.
3. `hide` and `hideSettings` are the distribution's list plus the skin's.
4. Every other field stays the distribution's. That covers its bundled content, pages, links, game filter, lobby servers, hub settings and updater.
5. When "Show all of Coilbox" is on, the distribution's `hide`, `hideSettings`, `gameFilter` and `lobby.presets` are dropped. The skin's own `hide` and `hideSettings` stay.

The forced `mode`, `accent` and `base` use the put-aside copy `planProfileTheme` already keeps, fed with the worked-out profile.

Files a presentation field names are read from the folder of whoever supplied the field: `.coilbox/` for the distribution, the skin's folder for a skin.

## Distributions

A distribution bundles skins as folders:

```
.coilbox/
  profile.json
  skins/
    ironhold/
      skin.json
```

The folder name is the skin's id and must pass `valid_id`. Coilbox reads bundled skins in place and never writes to them.

Two profile fields:

- `"skin": "ironhold"` names the bundled skin a new player starts with. It gives a distribution JavaScript through the same sandboxed panels, so `welcome` and `home` markup in a profile stay as they are.
- `"skinPicker": false` is a lock. The Skins settings section is gone, a skin cannot be installed from a link, and the "Show all of Coilbox" switch is not offered. The bundled default still applies.

On a distribution the Skins section appears once there is something to choose: the player has installed a skin, or the distribution bundles more than one. "Show all of Coilbox" sits in that section. A stock install of a distribution therefore looks as it does today.

## The hub

The hub lists a skin by its repo and stores none of its files. It follows the widget listing (`docs/widget-listings.md` in coilbox-hub).

- A listing is added with the repo's `owner/name`. The hub fetches `https://github.com/{repo}/releases/latest/download/skin.json` through `SafeFetch` and takes the name, description, author and licence from it. It does not use the GitHub API. That address took two redirects when measured, inside `SafeFetch`'s limit of three.
- The hub refetches each listing daily and on request, so the text always matches the repo. An owner edits the text by editing the repo.
- The page shows the details, a link to the repo and an "Import into Coilbox" link, `coilbox://import?url=<hub>/api/v1/skins/<id>`.
- Ownership is claimed with the request flow widgets use. An owner can add one picture, under the limits a widget's picture has.
- A skin can be reported, and a moderator can remove a listing. Widgets have neither today. Skins run scripts, so they get both.

Coilbox has a "Show on the hub" button for a skin installed from GitHub, and opens the install drawer for a hub skin link without contacting GitHub until the player asks.

A removed listing does not reach into Coilbox. A player who installed the skin keeps it.

## Not in this design

- Data for panels beyond the theme: the player's name, installed games, match state.
- Storage for panels.
- Sounds tied to Coilbox's own buttons, which would need Coilbox to tell a panel about clicks.
- External links from a skin.
- Language packs in a skin.
- More than one picture on a hub listing, and proving ownership through GitHub sign-in.
- WebAssembly in panels.

## Testing

- The schema, the remote address checks and the profile combination are pure functions with unit tests. The JSON samples in the skin docs are resolved through the real schema, as `src/home/homeDocs.test.ts` does for profiles.
- The unpacker keeps the conquest import's tests when it moves.
- The sandbox claims are tested by a small Tauri app run on macOS, Windows and Linux runners. It reports from the trusted side: a Rust counter for commands and a local listener for requests, each with a control that shows the test can detect a positive.
- The picker, the trial and a panel are checked on screen in a seeded portable instance.
