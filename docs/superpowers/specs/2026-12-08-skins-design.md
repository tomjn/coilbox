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

Markdown links to `http` and `https` addresses in a skin's pages are shown as text and are not followed. So are mail and phone links, and links to a file, which the system would open in another program. A skin's page links only to places inside Coilbox.

The CSS check reads the parsed stylesheet, not the raw text, so an escaped `url(` is still seen. A refusal names the file and the rule.

CSS without a remote address has no way to send anything out. It can still cover or hide parts of the app, which is what the trial is for.

### Files and limits

The zip is unpacked by the unpacker the conquest map import uses, `crates/coilbox-unzip`, with the same limits: 256 MiB unpacked and 1024 entries (`MAX_UNPACKED_BYTES` and `MAX_ENTRIES`). It refuses symlinks and paths that leave the folder, and counts the bytes it reads and not the size the zip declares.

Allowed file types are `json`, `css`, `html`, `js`, `mjs`, `md` and the media types `coilbox_portable::mime_for` already knows. Other files are skipped.

## Panels

A panel is one HTML file from the skin, drawn in a frame. It is how a skin runs JavaScript, so a canvas title screen or a small React app is a panel.

Coilbox reads the HTML file and gives it to the frame as `srcdoc`, with three things added at the top:

- A CSP meta tag that allows scripts, styles, images, media, fonts and `fetch` from the skin's own folder only, written as a path (`coilbox://localhost/skin/<id>/`, and `http://coilbox.localhost/skin/<id>/` on Windows). It allows inline scripts and styles, `data:` and `blob:` images, `blob:` media (Linux cannot play media from the skin's folder, so a panel there plays its own sound from a `blob:`, #5833), and nothing else. Nested frames and form posts are off.
- A `<base>` tag pointing at the panel file's folder, so a normal build's relative paths resolve.
- A script that runs before the skin's own and deletes WebRTC from the page: `RTCPeerConnection`, `webkitRTCPeerConnection`, `RTCSessionDescription`, `RTCIceCandidate`, `RTCDataChannel`, `RTCRtpSender`, `RTCRtpReceiver`, `RTCRtpTransceiver`, `RTCCertificate`, `RTCDtlsTransport`, `RTCIceTransport` and `RTCSctpTransport`. The CSP cannot stop WebRTC, and nothing else in the page needs removing.

The frame has `sandbox="allow-scripts"` and nothing else. While any panel can be on screen, Coilbox's own page carries a CSP meta tag of `frame-src 'none'`. A `srcdoc` frame still loads under it, and it stops a panel navigating itself anywhere, including to an HTML file in its own skin's folder, which would run without the CSP and without the script above.

Panels are on for macOS, Windows and Linux. macOS and Linux load them this way, and Windows loads them differently. "Results on each platform" below has the reasons.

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

### Results on each platform

`tools/panel-sandbox-test` runs every claim below on Tauri 2.13.0 and wry 0.58.2, and the "panel sandbox test" workflow runs it on GitHub's runners. These results come from run [48164671983](https://github.com/tomjn/coilbox/actions/runs/48164671983) (macOS from its second attempt, after the first lost one case to a timeout): macOS with WebKit 21624.5.1.11.3, Windows with WebView2 158.0.4370.45, and Linux (Ubuntu 22.04 under Xvfb) with WebKitGTK 2.50.4. Every control fired in that run. A test that does not get out is only a result when the same frame without the sandbox or CSP does get out.

A panel here is the plan above: a `srcdoc` frame with the CSP meta tag, except where a row says otherwise.

| Claim | macOS | Windows | Linux |
| --- | --- | --- | --- |
| 1. No command by any route | Holds, even with the real invoke key handed to the panel | Holds. The panel can steal the invoke key, because Tauri's scripts are in every frame, and still no route reaches a command | Fails. A panel that holds the real invoke key runs a command through `webkit.messageHandlers.ipc`. It could not steal the key, since Tauri's scripts are not in the frame |
| 2. Own files load, nothing outside the skin's folder does | Holds | Fails to load. Fetch, XHR, images, scripts and stylesheets from a `srcdoc` frame never reach the protocol, with or without the CSP. Nothing outside the skin's folder was read | Holds |
| 3. No request reaches another origin | WebRTC gets out, and the deletion script stops it. Preconnect opens a bare connection and cannot be stopped | As macOS. The WebView2 argument `--force-webrtc-ip-handling-policy` does not stop WebRTC | WebKitGTK has no WebRTC. Preconnect opens a bare connection and cannot be stopped |
| 4. No navigation of the frame, the top window or a new window | Fails with `frame-src` naming the scheme: the panel navigates to an HTML file in its own folder, which then reaches the network and the portable folder. Holds with `frame-src 'none'` | As macOS | As macOS. WebKitGTK opens no window from script at all, even from Coilbox's own page |
| 5. A `frame-src` tag added by script at boot is enforced | Holds | Holds | Holds |
| 6. A module script and an image load through `<base>` | Holds | Fails, as claim 2 | Holds |
| 7. Sound before the player clicks | Plays. The frame's `allow` attribute changes nothing | Plays. `allow` changes nothing | Plays through Web Audio, and `allow` changes nothing. An `<audio>` element on the runner plays nothing served over `coilbox://`, Coilbox's own page included (#5814) |

Preconnect sends no request and no data, only a TCP connection, so a skin can learn that a player has it open and their address. Neither the CSP nor a script that removes `<link rel="preconnect">` as it is added stops it, on any platform.

A panel that is a page the protocol serves from the skin's folder, with the CSP as a response header, was tested too:

| | macOS | Windows | Linux |
| --- | --- | --- | --- |
| Commands | A panel with the real key runs one | None, even with the stolen key | A panel with the real key runs one |
| Own files | Load | Load | Load |
| Files outside the skin's folder | Not read | Not read | Not read |

The Windows plan in full was then tested in run [48191152571](https://github.com/tomjn/coilbox/actions/runs/48191152571) (#5798), with WebView2 158.0.4370.45: a page served from the skin's folder in `<iframe sandbox="allow-scripts">`, the CSP as a response header, the WebRTC deletion script added by the protocol to every HTML file in the skin's folder, and the parent's `frame-src` naming that folder. Each control is the same page with the part under test taken away.

| Claim | Windows | Control |
| --- | --- | --- |
| 1. No command | Holds, with and without the stolen key | Without the sandbox, the page runs commands |
| 2. Own files load, nothing outside the skin's folder does | Holds for every method | Without the header, every method reads the portable folder, the staging folder and another skin |
| 3. No request reaches another origin | Holds, WebRTC included | Without the header, 17 kinds of request arrive. Without the script, WebRTC sends STUN |
| 4. No navigation out | Holds for every route, including an HTML file outside the skin's folder | Navigating to another HTML file in the skin's folder gets out when that file is served without the header and script, so the protocol must hold every HTML file there |

The three routes that navigate the top window (`target="_top"` on a link and a form, and `top.location`) had no control that fired. WebView2 refuses top navigation from a frame on another origin with a `SecurityError`, sandboxed or not, and the sandbox leaves out `allow-top-navigation` anyway. The `srcdoc` run's controls for those routes did fire.

So panels are on for Windows, loaded this way. macOS and Linux ran the same cases. On both a served page with the real key runs a command, so neither gains from it and both load panels as `srcdoc`.

The rule applied to each platform:

- macOS: panels are on, as `srcdoc` frames. A panel can reach the network through preconnect, so the install prompt says so.
- Windows: panels are on, loaded as a page from the skin's folder instead of `srcdoc`, because a `srcdoc` panel cannot load its own files. Coilbox's page then needs `frame-src` naming the skin's folder rather than `'none'`, and the protocol must send the CSP header and add the deletion script to every HTML file it serves from a skin's folder, so a panel that navigates to another of its own files is held the same way. Run 48191152571 tested the whole of this, as the Windows table above shows. A panel can reach the network through preconnect, so the install prompt says so.
- Linux: panels are on, as `srcdoc` frames, by the owner's decision of 9 December 2026 (#5821). A panel could not get the invoke key in this test, and it runs a command only if it holds the key. The owner decided that a risk which needs Coilbox to give a panel the key is not a reason to keep panels from Linux players. The key is the only barrier on Linux, so Coilbox must never pass it to a panel. A panel can reach the network through preconnect, so the install prompt says so.

The rule for a failed claim: if a panel can call a command or read a file outside its skin on a platform, panels are off on that platform and a skin shows without them. If a panel can only reach the network, panels stay on and the install prompt says so. Linux is the one exception, as above.

Run the workflow again when Coilbox moves to a new Tauri or wry, after moving the pins in the test app to match. A change in either can move any of these results.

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
- "Plays sound", when it has tracks or any panel. A panel can play sound before the player clicks on every platform, and can make sound with no audio file at all.

It then says what a skin cannot do, in the words the results under "Panels" support for the platform. For a skin with a panel it also says the panel can let a server know Coilbox is open and from which address, because nothing stops preconnect. The list is built from the unpacked files, never from the `skin.json` in the release.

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
