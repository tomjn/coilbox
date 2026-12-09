# Make a skin

A skin changes how Coilbox looks. It can recolour the app, restyle it with CSS, hide pages, rearrange the home page, put a title screen in place of the home page, play music and draw moving scenes with JavaScript. Players add skins in Settings > Skins, and share them as GitHub repos that the [Coilbox hub](https://hub.coilbox.org) lists.

A skin comes from a stranger, so it can change what the player sees and nothing else. It cannot change which servers Coilbox talks to, where it keeps data or how it updates. Those belong to a [distribution profile](distribution-profile.md), which a game's developer ships beside Coilbox. A distribution can also [bundle skins](distribution-profile.md#bundled-skins).

## Start from the example

The quickest way in is to copy the example skin, [`docs/examples/skin`](https://github.com/tomjn/coilbox/tree/main/docs/examples/skin), and change it. It has colours, a stylesheet, a title screen drawn on a canvas, a field of stars behind the app and one page.

1. Copy the `skin` folder somewhere of your own.
2. In Coilbox, go to Settings > Skins and press Add from a folder.
3. Pick the folder you copied, then press Install.
4. Press Try on the skin's row, then Keep on the bar at the bottom of the window.
5. Edit a file, then press Reload on the skin's row to see the change.

## The folder

```
skin.json
skin.css
panels/
  title/
    index.html
    title.css
    title.js
  stars/
    index.html
pages/
  about.md
```

`skin.json` is the only file a skin must have. Every path in it is relative to the folder `skin.json` is in.

Coilbox keeps these kinds of file and skips any other: `.json`, `.css`, `.html`, `.js`, `.mjs`, `.md`, and pictures, sound, video and fonts. A skin unpacks to at most 256 MiB and 1024 files.

## skin.json

This is the example's `skin.json`:

```json
{
  "version": 1,
  "name": "Night Watch",
  "description": "A dark amber look with a drawn title screen and stars behind the app.",
  "author": "Coilbox",
  "licence": "MIT",
  "mode": "dark",
  "accent": "amber",
  "base": "navy",
  "background": "hsl(230 35% 6%)",
  "theme": {
    "--color-background": "hsl(var(--background) / 0.6)",
    "--color-sidebar": "hsl(var(--sidebar) / 0.7)"
  },
  "css": "skin.css",
  "welcome": { "panel": "panels/title/index.html" },
  "backdrop": { "panel": "panels/stars/index.html" }
}
```

### The fields

| Field | What it does |
| --- | --- |
| `version` | Required. Always `1`. |
| `name` | Required. Shown in Settings > Skins, the install drawer and on the hub. |
| `description`, `author`, `licence` | Shown in Settings > Skins, the install drawer and on the hub. |
| `title` | The window title, as in a profile. |
| `mode`, `accent`, `base` | The colour scheme, accent and base, as in a profile's [`mode`](distribution-profile.md#mode-string), [`accent`](distribution-profile.md#accent-string) and [`base`](distribution-profile.md#base-string). |
| `theme` | Colour tokens, as in a profile's [`theme`](distribution-profile.md#theme-object). See [Colours](#colours). |
| `background` | The colour painted while Coilbox starts, as in a profile's [`background`](distribution-profile.md#background-string). |
| `css` | A stylesheet for Coilbox's own page. See [The stylesheet](#the-stylesheet). |
| `layout` | Logos and the menu, as in a profile's [`layout`](distribution-profile.md#layout-object), without `sidebarCollapsed` or a logo's `href`. |
| `hide`, `hideSettings` | Pages and settings sections to hide, as in a profile's [`hide`](distribution-profile.md#hide-string) and [`hideSettings`](distribution-profile.md#hidesettings-string). The Skins section cannot be hidden, because it is the way back out. |
| `welcome` | `{ "panel": "<path>" }`. A [panel](#panels) drawn in place of the home page. |
| `home` | The home page's zones, as in a profile's [`home`](distribution-profile.md#home-object), without a zone's `html`, `before` or `after`. A [panel](#panels) can sit between zones. |
| `backdrop` | `{ "panel": "<path>" }`. A [panel](#panels) drawn across the whole window behind the app. It takes no clicks. |
| `onboarding`, `splash`, `sound`, `quit` | As in a profile's [`onboarding`](distribution-profile.md#onboarding-string), [`splash`](distribution-profile.md#splash-object), [`sound`](distribution-profile.md#sound-object) and [`quit`](distribution-profile.md#quit-boolean). Paths are relative to the skin's folder. A skin's `sound.enabled` and `sound.volume` apply while the skin is in use and change no setting. |

### Fields a skin cannot use

Coilbox ignores every other field. The skin still installs, and the install drawer and the skin's row in Settings > Skins list the fields it ignored. These are the ones a profile has and a skin does not, with the reason:

- `lobby`, `hubUrl`, `hubAssetsUrl`, `presetPackHosts` and `release` change where Coilbox connects or downloads from. A skin that set `lobby` could send the player's login to its own server.
- `updater`, `authoring`, `hub`, `fullscreenLocked` and `skinPicker` lock parts of Coilbox.
- `features`, `advanced`, `fullscreen`, `defaultLocale` and `layout.sidebarCollapsed` write a setting once, and the setting would stay after the skin is gone.
- `links` and a logo's `href` open addresses on the internet.
- `gameFilter`, `mapLists`, `excludedMaps`, `conquest`, `ai`, `start`, `onlyOwnMaps`, `factionLogos`, `setupImage` and `icon` belong to a game, not to a look.
- A `welcome` with `html` or `css`, and a home zone's `html`, `before` and `after`, would put the skin's HTML in Coilbox's own page. A skin's HTML goes in a panel instead.

A skin cannot carry a language pack either. A pack only works with the Coilbox release it was made for, so a shared skin's pack would soon be out of date.

## Everything comes from the package

A skin can only use its own files. Coilbox will not install a skin that names anything outside its folder, and the install drawer says which file and which rule.

A path is either relative, such as `art/logo.png`, or starts with `@skin/`, such as `@skin/art/logo.png`, which always starts from the skin's folder. Coilbox refuses:

- an address that starts with `http:`, `https:`, `data:` or `//`
- an absolute path, or any other address with a scheme
- a path that climbs out of the folder with `..`
- `@.coilbox/` and any other `@` name except `@skin/`
- a path to a file the skin does not have

The same rules apply to:

- every path in `skin.json`
- every `url()` in the stylesheet, and in a `theme` or `background` value
- every image in a page, including a page's `background`
- every `@panel/` line in a page

The stylesheet cannot use `@import`, and cannot build a `url()` from `var()`, `env()` or `attr()`, because Coilbox could not check where it leads.

A link in a page to a web address, an email address, a phone number or a file is shown as text. A skin's page links only to places inside Coilbox.

## Colours

`mode`, `accent` and `base` pick from Coilbox's own colours, and are the simplest way to colour a skin. `theme` sets single colour tokens, and each value is an HSL triple, such as `"38 92% 50%"`, with no `hsl()` around it.

A [backdrop](#panels) sits behind the app, so the app has to be partly see-through for it to show. Set these three tokens in `theme`. The amounts of see-through are examples.

```json
{
  "version": 1,
  "name": "See-through",
  "theme": {
    "--color-background": "hsl(var(--background) / 0.5)",
    "--color-sidebar": "hsl(var(--sidebar) / 0.5)",
    "--color-card": "hsl(var(--card) / 0.7)"
  },
  "backdrop": { "panel": "panels/stars/index.html" }
}
```

- `--color-background` covers the page and the top bar. Without it the backdrop does not show at all.
- `--color-sidebar` covers the sidebar, which sits over the page.
- `--color-card` covers cards, and is optional.

Do not add a fourth number to the `--background` or `--card` triples. Parts of Coilbox add their own see-through to those, and their background disappears when the triple already has one.

## The stylesheet

`css` names one `.css` file, which applies to Coilbox's own page. A relative `url()` in it starts from the stylesheet's own folder. A relative `url()` in a `theme` or `background` value starts from the skin's folder.

CSS can cover or hide any part of Coilbox. That is why a player tries a skin before keeping it: the bar with Keep and Go back is outside the skin's reach, and a skin that hides the bar can never be kept.

## Panels

A panel is one HTML file from the skin, drawn in a sandboxed frame. It is the only way a skin runs JavaScript, so a canvas title screen or a small app built with a framework is a panel.

A panel can go in four places:

- `welcome`, in place of the home page
- `backdrop`, behind the whole app
- a block in `home.zones`, between the home page's zones
- a line in one of the skin's pages

A home block is `{ "panel": "<path>", "height": 320 }`, with the height in CSS pixels. Without `height` it is 320 pixels high.

```json
{
  "version": 1,
  "name": "Stars between the zones",
  "home": {
    "zones": [
      { "zone": "greeting" },
      { "panel": "panels/stars/index.html", "height": 200 },
      { "zone": "continue" },
      { "zone": "cards" }
    ]
  }
}
```

In a page, a line holding only `@panel/<path>` draws the panel, and `@panel/<path> 240` gives it a height in pixels. A panel that is the only thing on the page fills the page.

### What a panel can do

A panel runs in an `<iframe sandbox="allow-scripts">` under a content security policy. The policy lets it:

- run inline scripts and scripts from the skin's folder
- use inline styles and stylesheets from the skin's folder
- load pictures, sound, video and fonts from the skin's folder, `data:` and `blob:` pictures, and `blob:` sound and video
- `fetch` files from the skin's folder

Everything else is turned off. A panel cannot:

- call Coilbox's commands
- read files outside the skin's folder
- send a request to the internet, including through WebRTC, which Coilbox deletes from the page before the panel's own scripts run
- open a frame, a worker or a new window, post a form, or navigate its frame anywhere else
- keep anything between visits, because a sandboxed frame has no `localStorage`, cookies or IndexedDB

A panel can still open a bare connection to a server with `<link rel="preconnect">`. It sends no data, but it tells the server that Coilbox is open, and from which address. Nothing stops it on any platform, so the install drawer tells the player.

A panel can play sound before the player clicks, on every platform. Linux cannot play a file straight from the skin's folder, so `<audio src="click.wav">` and `new Audio("click.wav")` stay silent there. Fetch the file and play it from a `blob:` URL, which works on Linux, macOS and Windows:

```js
const response = await fetch("click.wav");
const sound = new Audio(URL.createObjectURL(await response.blob()));
sound.play();
```

A title screen, a home block or a page's panel is removed when the player leaves that screen, and starts again from the beginning on their next visit. The backdrop stays for as long as the skin is in use.

On macOS and Linux, Coilbox reads the HTML file and gives it to the frame with the policy, a `<base>` tag and the WebRTC script added at the top of `<head>`. The `<base>` points at the HTML file's folder, so relative paths work as they would on a web server. On Windows, the frame loads the file from the skin's folder, and the policy comes as a response header. Write relative paths and they work on all three.

While the Coilbox window is hidden behind another app, a panel's timers and animation frames do not run. Draw the first frame as soon as the page loads, as the example does, so the panel is never blank.

### Messages

A panel talks to Coilbox with `postMessage` to `parent`. Coilbox reads a message only from a frame it made.

| Message from the panel | What Coilbox does |
| --- | --- |
| `{ "coilbox": 1, "action": "navigate", "route": "battles" }` | Goes to that route. `route` is a route from the [routes reference](../reference/routes.md) without `#/`, such as `play/skirmish`, or one of the skin's pages, such as `pages/skin/about`. |
| `{ "coilbox": 1, "action": "quit" }` | Closes Coilbox. |

| Message to the panel | When |
| --- | --- |
| `{ "coilbox": 1, "type": "theme", "mode": "dark", "colors": { ... } }` | When the panel loads, and again when the player changes the colours. `colors` holds the theme's colour tokens by name, such as `"--primary": "38 92% 50%"`, so `hsl(${colors["--primary"]})` is the accent colour. |

A panel is told nothing else. It does not get the player's name, their games or anything about a match. Send messages to `parent` with `"*"` as the target, because a sandboxed frame has no origin to name.

```js
parent.postMessage({ coilbox: 1, action: "navigate", route: "play/skirmish" }, "*");

addEventListener("message", (event) => {
  if (event.data?.coilbox === 1 && event.data.type === "theme") {
    document.body.style.color = `hsl(${event.data.colors["--foreground"]})`;
  }
});
```

### Building a panel with a bundler

A panel built with Vite, esbuild or another bundler works as long as the build is a set of files in the skin's folder.

- Make the build's paths relative. In Vite that is `base: "./"`.
- Put the build's output inside the skin, such as `panels/title/`, and point `welcome.panel` at its `index.html`.
- Bundle every library. A script from a CDN is an address on the internet and will not load.
- Do not use web workers, which the policy turns off.
- Keep state in memory. Nothing is stored between visits.

## Pages

A skin's `pages/` folder works as a profile's [custom pages](distribution-profile.md#custom-pages) do. Each `.md` file is a page in the sidebar, at `#/pages/skin/<path>`, so it cannot clash with a distribution's own pages. Images and the front matter's `background` are relative to the skin's folder, or start with `@skin/`.

A page can link to a Coilbox screen with `@route/`, such as `[Settings](@route/settings/skins)`, and embed a [panel](#panels) with an `@panel/` line.

## Working from a folder

Add from a folder reads the skin where it is. Coilbox never copies or writes to the folder.

Every time the page loads, Coilbox reads the folder and checks it again. Press Reload on the skin's row after each edit. If an edit breaks a rule, the skin stops applying and its row says which file and why. Fix the file and press Reload.

Remove on a folder skin only makes Coilbox forget the folder. Your files stay where they are.

## Publishing

Players install a skin from the latest release of its GitHub repo. Each release needs two files attached to it:

- `skin.zip`, the skin's folder zipped, with `skin.json` either at the top of the zip or inside one folder at the top. Coilbox downloads this one.
- `skin.json`, a copy of the same file on its own. The hub reads this one.

GitHub's latest release leaves out drafts and pre-releases. Coilbox checks the download against the checksum GitHub gives for `skin.zip`.

The release's tag is the skin's version. Coilbox checks each skin's repo when it starts and when the player opens Settings > Skins, and offers a release with a different tag as an update. Coilbox asks the player again when an update adds something they have not agreed to, such as a first panel or a stylesheet. Otherwise the update installs when they press Update, or on its own if they turned on auto-update.

### Listing it on the hub

The hub lists a skin by its repo and keeps none of its files. It takes the name, description, author and licence from the `skin.json` in the latest release, and reads it again once a day. To change the listing's text, change `skin.json` and publish a new release.

The hub refuses a `skin.json` larger than 512 KiB, a name longer than 120 characters, a description longer than 2000, and an author or licence longer than 256.

You can add a listing in Coilbox or on the hub.

From Coilbox:

1. Install your skin from its GitHub repo, in Settings > Skins.
2. Press Show on the hub on its row.
3. Sign in to the hub if Coilbox asks you to.
4. Press Send to hub.

On the hub:

1. Sign in, then open [Add a skin](https://hub.coilbox.org/skins/new).
2. Enter the repo as `owner/name`, or its address on GitHub, then press Check the repo.
3. Check what the hub read from `skin.json`, then press Add the skin.

The listing's page has an Import into Coilbox link, which opens the skin in a player's Coilbox.
