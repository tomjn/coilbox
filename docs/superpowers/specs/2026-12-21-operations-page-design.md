# Operations page

## Goal

Conquest and Warpath become one page, Operations, at `/operations`. It shows every conquest, warpath run and playable map as a card with a picture of its own map, grouped by game, and takes a player back into their latest one in one click. Setting up a new one happens on a full page where the choices are pictures and the map redraws as they are made.

Today the two modes have a page each. Both are lists of text rows with a 40px game icon. Every generated conquest is named after its game, so a list reads "SF Conquest" six times and the rows differ only by a line of grey text. Neither page shows a map, although the strategic map is the best looking thing in either mode. Setup is a form in a drawer, with 12 options for a conquest and 10 for a warpath, where map style, planet, shape and globe are chosen from dropdowns and the preview is a small flat drawing at the bottom.

The Campaigns page was rebuilt in December 2026 as a stage with a shelf of picture cards. Operations follows it, so the three Play pages look like one product.

Success means:

- the sidebar has one Operations item in Play, where Conquest and Warpath were
- the page opens on the operation played most recently, with a picture of its map filling the page and Continue opening that map
- each card shows a picture taken from the real 3D map or star chart, and a conquest's card shows who holds what
- a switcher appears when more than one game has operations, as on Campaigns
- a generated conquest is named after its capital, not after its game
- New operation opens a page that asks where the map comes from, then offers the choices as pictures beside a 3D preview
- a map the player drew or imported is a card, and its stage has Edit map
- `/conquest`, `/warpath`, `/conquest/:id` and `/warpath/:runId` redirect to their new addresses with the query string kept
- Home has one Operations card and one resume card for the two modes
- a distribution that hides Conquest or Warpath today still hides it

Out of scope:

- the strategic maps themselves and their HUDs. `GalaxyPage` and `RunPage` only move to new addresses.
- the map editor's own page. Only the ways into it and back out change.
- the rules of either mode, and their save files. Conquests stay in `conquest/state.json` and runs in `runlite/run.json`.
- one map that holds a conquest and a warpath at once. See Approaches.
- renaming an operation by hand
- more than one conquest on a hand-made map
- publishing operations to the hub

Anti-goals:

- a page that needs every picture before it is useful. A card with no picture yet still shows a generated one.
- a setup page with fewer options than the two drawers have today. Every option stays reachable.
- a broken link. Nothing that points at an old address today may land on Home or a blank page.

## What exists

- `ConquestListPage` (`src/conquest/pages/ConquestListPage.tsx`) lists generated and bundled maps (`GalaxyCard`) and hand-made maps (`HandmadeMapCard`) under In progress and Ready to start, a conquest whose map is gone (`LostMapCard`), and maps that could not be listed. Its header has Custom map, Import map, Import challenge and Generate a map. The same file holds `GenerateGalaxyForm` and the conquest `ImportChallengeForm`, neither exported.
- `RunListPage` (`src/runlite/pages/RunListPage.tsx`) lists runs as `RunCard` rows, with Import challenge and New warpath. `RunSetupForm` is the setup drawer.
- Both pages share their empty states through `usePlayReadiness` (`src/play/config`): looking for an engine, scanning, no engine, games unreadable, no games.
- A generated map is a `GalaxyDoc` (`src/conquest/model.ts`) in `conquest/galaxies/<id>.json`. Its conquest is a `ConquestState` in `conquest/state.json`, keyed by the map's id, and exists only once the conquest is started. `newConquestState(galaxy, ...)` makes one.
- `GenerateGalaxyForm` sets a new map's title to `${shortname} Conquest`. The generator's fallback in `src/conquest/generate.ts` is the same. `capitalOf(galaxy, factionId)` in `src/conquest/rules.ts` finds a faction's capital, which has a `name`.
- After Generate a map, the player opens the map and meets a second panel, `RunSetupPanel` in `GalaxyPage.tsx`, with Play as, Side, Units from the builder, Regenerate map and Start conquest.
- A warpath run is a `RogueliteRun` (`src/runlite/model.ts`) in `runlite/run.json`. Its `name` comes from `sectorNameForSeed`.
- A hand-made map is a folder under `conquest/maps/<id>/`, listed by `useHandmadeMaps` as a `HandmadeMapSummary` with a `source` of `imported`, `bundled` or `game` and a `warpath` flag. A map made in the campaign builder is made by the same `NewMapForm` and carries no mark. The link is on the campaign, in `Campaign.map.source.id`.
- A new map from `NewMapForm` has one faction and one location. It is listed as playable, but a conquest on it can never be won, because `evaluateStatus` in `rules.ts` needs an enemy capital.
- One component, `GalaxyView` (`src/conquest/galaxy3d/GalaxyView.tsx`), draws the strategic map for Conquest, Warpath (`RunMapView`), campaigns (`CampaignMapView`) and the editor's preview. Its renderer comes from the pool in `src/lib/keptRenderer.ts` and does not keep its drawing buffer. Labels are a separate DOM layer.
- Nothing captures `GalaxyView` as an image. Reading its canvas from outside its own draw gives a black picture, measured on the running app on 21 December 2026, where every pixel read back as 0. `src/lego/candidatePictures.ts` and `src/mapconv/minimapRender.ts` each show a working way to capture a three.js draw.
- `GalaxyPreview2D` is the wizard's preview. It is a flat SVG over a picture from a worker, redrawn 300 ms after the options stop changing (`LAND_PREVIEW_DELAY_MS`).
- The Campaigns page (`src/campaign/pages/CampaignsPage.tsx`) is a stage, a game switcher and a shelf. `CampaignStage`, `CampaignShelf`, `GameSwitcher` and `groupCampaigns` are written against campaign types. `StageBackdrop` is the nearest to generic and fades between pictures.
- The campaign crate stores a campaign's pictures under `campaign/images/<campaignId>/`, scaled down and encoded again. A background is stored as a JPEG of up to 2560 by 1440 at quality 82 (`images.rs`). The conquest and runlite crates store no picture for a generated map or a run.
- A plugin route can only be `lazy` (`FrameRoute` in `@picoframe/plugin-sdk`). `makeLegacyRedirect(template)` in `src/content/pages/LegacyRedirect.tsx` is the app's redirect. It fills `:param` parts and keeps the query string.
- A distribution hides a mode with `conquest.list` or `runlite.list` in its profile's `hide` list (`src/profile/hidden.tsx`). `conquest.mapEditor` hides the editor. `hidden.test.ts` fails when an id is listed but nothing is gated on it.
- Home draws one card per sidebar item (`src/home/zones/ToolCards.tsx`). A card's art is keyed by the item's id, through `DRAWINGS` in `bundledArt.ts`, `GALAXY_ART_TOOLS` in `contentArt.ts` and a profile's `art` map.
- Home's resume row (`src/home/continue.ts`) takes one candidate from each source, so a warpath card and a conquest card can both show.
- These hold a literal `/conquest` or `/warpath` outside the two plugins: `src/home/continue.ts`, `src/career/pages/CareerPage.tsx`, `src/campaign/pages/CampaignDetailPage.tsx`, `src/content/replayProvenanceLink.ts`, `src/content/pages/components/StartModeActions.tsx`, `src/deeplink/parse.ts` and `src/deeplink/actions.ts`.
- The hub's record of an imported challenge (`src/hub/importRecord.ts`) stores the route it opened, such as `/conquest/<id>`, and uses it as written later.
- A replay stores ids and a mode, not a route. `provenanceLink` builds the route when it is read.
- A challenge code names its mode in `payload.mode`. `challengeMode` in `src/deeplink/actions.ts` reads it.
- `src/routesDoc.test.ts` needs every route path in `docs/reference/routes.md`. `src/theme/routeAppearance.test.ts` lists every route with a forced appearance.

## Approaches

Three ways of merging the pages were drawn as mockups.

| Approach | What it is | Cost |
| --- | --- | --- |
| A. Stage and shelf | One card per conquest, run or map, with the selected one filling the page, as Campaigns works | Reuses the Campaigns layout. No change to either mode's data. |
| B. Atlas | The page is a collection of worlds, and each world can hold a conquest and a warpath | A generated map stores its factions, and a warpath run builds its own route, so a world both modes share does not exist in the data. Both save formats would change. |
| C. Two doors | The page is split in two halves, one per mode, each with its latest save | Explains the modes well, but shows one save per mode and hides the rest. |

A was chosen. It makes the three Play pages consistent, it puts every save one click away, and it changes no save file. B's idea survives in one place: a hand-made map's stage offers both Start conquest and Start warpath. C's two lines of explanation are used on the empty page and on the setup page's mode choice.

The setup page was a separate choice, and applies whichever page was picked.

## Design

### 1. Routes

| Old | New | Page |
| --- | --- | --- |
| `/conquest`, `/warpath` | `/operations` | `OperationsPage` |
| the two setup drawers | `/operations/new` | `NewOperationPage` |
| `/conquest/:id` | `/operations/conquest/:id` | `GalaxyPage` |
| `/warpath/:runId` | `/operations/warpath/:runId` | `RunPage` |

- A new plugin, `src/operations/`, owns `/operations`, `/operations/new` and the sidebar item `operations.list`. The conquest and runlite plugins keep their map pages at the new addresses and drop their sidebar items.
- The four old paths stay registered as redirects that keep the query string, as `makeLegacyRedirect` does. `/warpath/:runId?node=x` arrives as `/operations/warpath/:runId?node=x`.
- The two old list paths also add their mode. `/conquest` arrives as `/operations?mode=conquest` and `/warpath` as `/operations?mode=warpath`, so an old bookmark opens on that mode's cards. `makeLegacyRedirect` appends the query string to its target as text, so it needs a way to add a parameter.
- `/map-editor/:id` does not move.
- All four new routes are dark, as the two map pages and Campaigns are today. `routeAppearance.test.ts` gets the new paths.
- The Operations page keeps three things in the query string: `op`, the selected card. `mode`, the filter, which is `conquest`, `warpath` or `maps`. `game`, a game to start an operation for.
- `/operations?game=<name>` goes on to `/operations/new?game=<name>`, replacing itself and keeping `mode`. That carries an old `/warpath?game=<name>` link through to a warpath setup. On `/operations/new`, `mode` chooses the mode and `map` chooses a hand-made map.
- `/operations?import=<code>` opens the import drawer with the code filled in, as both pages do today. `?hub=` is kept beside it.

### 2. Hiding a mode

The profile ids do not change, because distributions that already ship use them.

- `conquest.list` hidden: Operations shows no conquests and no way to start one. A hand-made map's card has no Start conquest, and the map is left off unless it can be played in Warpath. `/operations/conquest/:id` is gated on it as `/conquest/:id` is today.
- `runlite.list` hidden: the same for warpath. No run is a card, and no card has Start warpath.
- Both hidden: the sidebar item, the page, the setup page and Home's card are gone.
- One hidden: the Conquest and Warpath filter chips are not shown, and the setup page does not ask for a mode.
- `conquest.mapEditor` hidden: no Edit map, no Draw a map.
- `operations.list` is not added to the hide list. Hiding both modes is how the page is hidden.
- `gateProfileHidden` takes one id. `/operations` and `/operations/new` need a gate that closes only when every id it is given is hidden. `hidden.test.ts` must count that gate as a use of both ids.

### 3. What a card is

`src/operations/operations.ts` builds the list from four sources. It is pure, so it can be tested without a page.

```ts
type Operation =
  | { kind: "conquest"; key: string; galaxy: GalaxyDoc; source: "local" | "bundled"; state?: ConquestState }
  | { kind: "warpath"; key: string; id: string; run: RogueliteRun }
  | { kind: "map"; key: string; map: HandmadeMapSummary; state?: ConquestState }
  | { kind: "lost"; key: string; id: string; state: ConquestState }
```

- `key` is `conquest:<id>`, `warpath:<id>`, `map:<id>` or `lost:<id>`. It is what `op` holds.
- A generated or bundled map is one card, started or not.
- A warpath run is one card. A run on a hand-made map is its own card, separate from the map's.
- A hand-made map is one card. Its conquest, if it has one, is on the same card.
- A conquest whose map is gone is a `lost` card, as `LostMapCard` is today.
- Maps that could not be listed are not cards. The page shows a notice that opens the list in a drawer.

A hand-made map is left off when all of these are true: a campaign on this machine uses it, it cannot be played in either mode, and it has no conquest. Campaigns come from `useCampaigns`, and the map's id from `Campaign.map.source.id`.

- A map can be played in Conquest when a faction other than the player's has a capital on it. `HandmadeMapSummary` gains a `conquest` flag for this, beside `warpath`.
- A map that cannot be played but belongs to no campaign still shows, because the player has to be able to find a map they have just drawn. Its stage says what it needs.

`groupOperations(operations)` returns one group per game, ordered by most recent play, as `groupCampaigns` does. Two versions of one game are one group, using `sameGameFamily`.

Inside a group the order is: in progress by most recent first, then not started, then finished. A map with nothing in progress counts as not started.

Most recent means the latest `updatedAt` of a `ConquestState` or a `RogueliteRun`, which is what Home's resume row and both list pages rank by today. Operations and Home then agree on which operation is the latest. A map that has not been started is dated by its own `updatedAt`. A hand-made map with no conquest has no date, and comes after the dated ones in title order. A group is dated by the newest thing in it.

### 4. Names

- A new generated map's title is the name of the player's capital on it, such as "Wrenmoor". `GenerateGalaxyForm` builds the title before the map exists, so the title is set after generation, from `capitalOf(doc, doc.playerFactionId)`.
- `operationTitle(operation)` is the one place the page reads a title. For a conquest it calls `conquestTitle(galaxy, state)` in `src/conquest/`. For a map with `generated` set that returns the capital's name, whatever the stored title is. That renames every existing "SF Conquest" without touching its file. The map page's breadcrumb uses it too.
- The capital is the one of the faction the player is playing: the conquest's `playerFactionId` once it has started, and the map's before then.
- No stored title is lost by this. Nothing lets a player type a title for a generated map, so every one of them, an imported challenge included, holds the game's name.
- Two maps can share a name. A Real stars map starts at Sol, so each is named Sol, and two generated maps can draw the same capital name. The picture and the line of facts under the title tell them apart, and no suffix is added.
- A bundled map and a hand-made map keep their own titles. A warpath run keeps its sector name.

### 5. Pictures

Each operation has one picture, taken from the real map view.

**Capture.** `GalaxyView` gains a way to hand back a picture of what it draws, as a prop or a handle. It draws one frame at the size asked for and reads it in the same task, the way `candidatePictures.ts` does, or draws to an offscreen target as `minimapRender.ts` does.

- The picture has no labels, selection ring or HUD. The labels are a DOM layer, so they are not in the canvas to begin with.
- The camera is the view the map opens on.
- It must work while the window is hidden behind another app. A hidden window does not run animation frames, so the capture draws its own frame and waits for none.
- It must not change what the player sees. The size, camera and pixel ratio are put back before the next frame.

**Store.** A picture is a JPEG beside the operation's data, in `<data_dir>/operations/pictures/`, named by the operation's key. It is no larger than a campaign background is stored today, 2560 by 1440 at quality 82.

- Three commands: save, read and delete. They go in the conquest crate, which already stores files for maps. A new command needs an entry in the crate's `build.rs` command list and its `default.toml`.
- `useOperationPicture(key)` returns the picture or nothing.
- Deleting an operation deletes its picture.

**When.** A picture is taken:

1. when a map page has finished its first draw, if the operation has no picture
2. after each conquest turn and each warpath node, so a conquest's card shows the current front line
3. on the setup page, when Begin is pressed, from the preview

**What a picture shows.** A conquest's picture shows who holds what. A hand-made map's card has one picture, under `map:<id>`: the conquest's when it has one, and the bare map when it does not. A run on that map has its own picture.

**When a picture is out of date.** The picture is deleted, and the next section takes a new one, when any of these happens:

- Regenerate map or Start again, which make a different map or a new conquest
- a conquest is abandoned and its card stays, as it does for a bundled map, a generated map and a hand-made map
- a hand-made map is saved in the editor, or imported again over the same id

Deleting a picture is always safe, because a card with none is given one.

**Operations with no picture.** Everything a player has today has none. The Operations page takes them one at a time, in a `GalaxyView` kept off screen, starting with the selected card, and stops when the page closes. Until a picture arrives, the card and stage show `proceduralCardArt` in the planet's colour, or the game's banner. A hand-made land map shows its own flat picture, `pictureUrl`.

**Where it is used.** The shelf card crops the picture to a portrait with `object-fit: cover`. The stage uses it whole, under a gradient. Home's card uses it too.

### 6. The page

`OperationsPage` is a stage with a shelf, dark on either theme.

```
OperationsPage
  OperationStage       the selected operation's picture, title, facts, progress and buttons
  GameSwitcher         one chip per game
  filter chips         All, Conquest, Warpath, Your maps
  Import               one button
  OperationShelf       New operation, then the selected game's cards
    OperationCard
```

The components live in `src/operations/pages/components/`.

- `GameSwitcher` and `StageBackdrop` are made generic and shared with Campaigns. A switcher chip needs a game, a name and whether anything is in progress. The stage and shelf are new, because the campaign ones are written against campaign types.
- The page opens on the operation played most recently that is still in progress. With none, it opens on the first card of the first group.
- Clicking a card selects it. Choosing a game selects that game's first card.
- The switcher shows when there is more than one group.
- The filter chips narrow the shelf and set `mode`. Your maps is `mode=maps` and shows maps with a `source` of `imported`.
- The first card on the shelf is New operation. It opens `/operations/new` with the selected game.
- The shelf scrolls sideways. Left and Right move the selection, and Enter presses the stage's first button.
- The stage's picture fades between operations. With reduced motion on it swaps at once.

The stage, by what is selected:

| Selected | Shows | Buttons |
| --- | --- | --- |
| Conquest, in progress | Turn, number of locations, planet or style. A bar of territory by faction. Any incursion and the turns left to answer it. | Continue, Share, Abandon |
| Conquest, not started | Number of locations, number of factions, planet or style | Start, Share, Delete |
| Conquest, won or lost | The result and the turn it ended on | View, Share, Delete |
| Warpath, in progress | Sector reached of the total, health as a bar, salvage | Continue, Share, Abandon |
| Warpath, won or lost | The result and the sector reached | View, Share, Abandon |
| Hand-made map | Its source, its description, and the conquest's progress if it has one | Start conquest or Continue, Start warpath, Edit map, Export, Remove |
| Lost map | Why the map cannot be opened | Abandon |

- The territory bar counts only what the player has seen, as the map's own tally does under fog of war.
- Share shows only when the operation has a challenge code. A bundled map has none.
- Delete shows only for a map with a `source` of `local`. Remove shows only for a hand-made map with a `source` of `imported`, and becomes Abandon while it has a conquest.
- Start warpath shows when the map's `warpath` flag is set. It opens `/operations/new?map=<id>&mode=warpath`.
- Start conquest is turned off on a map that cannot be played in Conquest, with a line saying it needs a second faction with a capital.
- Edit map and Export show for an `imported` map. Export lists the map's problems in place of exporting when it has any, as today.
- Every confirm keeps today's wording and its `ConfirmPopover`.

A shelf card:

- shows the picture, the title and a tag: Conquest, Warpath, Your map, Bundled or From the game
- shows a bar for an operation in progress: the player's share of territory, or health
- says Not started, Conquered, Defeated, or where a warpath ended, when nothing is in progress
- is a `button` named by the title and the state

The loading, error and empty states keep what both pages show today through `usePlayReadiness`, including the banners for runs and maps that could not be read. With games installed and nothing to show, the stage explains the two modes in a line each and offers New operation.

### 7. Import

One Import button opens a drawer with two ways in.

- Paste a challenge code, or choose a challenge file. The code's `payload.mode` picks the conquest or the warpath importer. A code for a hidden mode is refused with a message.
- Choose a map zip. This is today's Import map.

A challenge imported from the hub records its new route, `/operations/conquest/<id>` or `/operations/warpath/<id>`. Records made before this keep working through the redirects.

### 8. New operation

`/operations/new` is a page with the options on the left and a preview filling the rest.

**Where the map comes from.** The page first offers three sources as large tiles.

| Source | Leads to | Not offered when |
| --- | --- | --- |
| Generate a world | the options below | the game asks for its own maps only (`hidesGeneratedStyles`) |
| Play a map | a grid of the game's hand-made maps, as picture cards | the game has none |
| Draw a map | `NewMapForm` in a drawer, then the editor | `conquest.mapEditor` is hidden |

With one source left, the page skips the choice.

**The game** is a switcher at the top, as on Operations. It starts on the game Operations had selected, or the one in `?game=`.

**The mode** is two tiles, each with one line: Conquest, "Hold the map. Take every capital." Warpath, "Cross it once. No way back."

**Generate a world.** Every option the two drawers have today is on the page. The ones that change how the map looks are chosen by picture.

| Option | Control |
| --- | --- |
| Map style | four picture tiles: Galaxy, Theatre, Cities, Territories |
| Planet | seven spheres, with Surprise me |
| World | Flat or Globe |
| Shape | a silhouette for each shape the style and planet allow, with Surprise me |
| Map size, or Length for a warpath | a row of steps, with locked sizes shown locked |
| Seed | a field with Reroll |

- The rest keep their controls. For a conquest: Opposition, Threat level, Start position, Starting territory, Fog of war, Play as, Side and Units from the builder. For a warpath: Faction, Loadout, Difficulty, Ascension, Side trips to every town and Units from the builder.
- Which options show, and which are locked, follow today's rules: `levelChoices`, `startPositionUnlocked` and `sizeOptions` for a conquest, `unlocksFor` for a warpath.
- The less used options sit under More options, closed at first: Start position, Starting territory, Side trips and Units from the builder.
- The preview is a `GalaxyView` of the map the options make. It redraws once the options have stopped changing, after the delay the flat preview uses today. While it builds, the last map stays up under a "Building the map" note.
- The map is built off the main thread, as today. For a land style the worker's preview job (`landPreviewOffThread`) already returns the whole map with its picture, and the 3D preview draws that map.
- A warpath on the Galaxy or Theatre style crosses a map of columns that the run builds. If that map cannot be built for the preview without holding up the page, the preview for those two styles is the style's picture, and the map is first seen when the run opens.
- Seed and Reroll take the place of Regenerate map for a conquest set up here.
- `GalaxyPreview2D` is no longer used by setup.

**Begin.** Begin conquest builds the map from the options as Generate a map does today, starts the conquest with `newConquestState` and opens the map. The same options and seed always build the same map, so it is the map the preview showed. The player does not meet `RunSetupPanel` again. That panel stays for a map that is opened without having been set up here: a bundled map, an imported challenge, a hand-made map, and Start again.

Begin warpath creates the run and opens it, as `RunSetupForm` does today.

**Play a map.** Choosing a map and Conquest opens the map, where `RunSetupPanel` asks for the faction, side, fog, threat level and seed as today. Choosing Warpath shows the warpath options with the map fixed and no Length, as today.

**Draw a map.** The editor's Back link returns to `/operations?op=map:<id>`, so the player lands on the map they drew. A map opened from the campaign builder still goes back to the builder.

### 9. Links from elsewhere

| Place | Today | Becomes |
| --- | --- | --- |
| Sidebar, Play | Conquest, Warpath | Operations, with the Needs a game badge |
| Home, Play cards | one card each | one Operations card |
| Home, resume row | a conquest card and a warpath card can both show | one card, for the operation played most recently, of either mode |
| Home, Play description | names Warpath | "Start a skirmish, run a campaign, or pick up an operation." |
| A game's page | Start a conquest, Start a warpath run | Start an operation, to `/operations/new?game=<name>`, where the page asks for the mode |
| Career | Open Conquest, Open Warpath, and two start links | `/operations?mode=conquest` and `/operations?mode=warpath` |
| A campaign's page | a link to `/conquest` | `/operations` |
| A replay's back link | `/conquest/<id>`, `/warpath/<id>` | the new addresses. The wording stays. |
| `coilbox://` links | `screen=conquest`, `screen=warpath` | both still read, and open `/operations` with that filter. `screen=operations` is added. |
| A challenge link | `/conquest?import=`, `/warpath?import=` | `/operations?import=` |

- Links inside the two plugins move too: the map editor's Back (`BACK` in `MapEditorPage.tsx`), the back and Start again links in `GalaxyPage.tsx`, and the links in `RunPage.tsx` and `RunEndScreen.tsx`.
- The resume card keeps its kind, `conquest` or `warpath`, so its label and icon do not change.
- Career keeps Conquest and Warpath as two sections, because their records differ.
- Home's card shows the picture of the operation played most recently. With none it shows a bundled drawing under `operations.list`.
- A profile's `art` entry for `operations.list` is used for Home's card. Without one, an entry for `conquest.list` is used, then one for `runlite.list`, so a distribution's art keeps showing.

### 10. Docs

- `docs/players/operations.md` is new: the page, its cards, New operation and Import.
- `docs/players/conquest.md` and `docs/players/warpath.md` stay as guides to each mode. Their steps for starting and listing point at Operations.
- `docs/developers/map-editor.md`, `hand-made-maps.md` and `conquest-for-your-game.md` name the Conquest page as the way in. They name Operations.
- `docs/reference/routes.md` gets the new routes, the old paths under Old paths, and what the two hide ids now do.
- New screenshots of the page, a hand-made map's stage and the setup page.

## Testing

- Unit tests for `operations.ts`: one card per map, run and hand-made map, a conquest on a hand-made map sharing the map's card, a lost map, the campaign map rule in each of its three parts, the group order and the order inside a group.
- Unit tests for `operationTitle`: a generated map, a Real stars map, a bundled map, and an existing map titled "SF Conquest".
- A test that a captured picture is not blank. It reads the pixels back and fails if they are all one colour.
- Rust tests for the picture commands: save, read, delete, and a key that tries to leave the folder.
- DOM tests for the page: each row of the stage table, the switcher hidden with one group, each filter, keyboard selection, and each mode hidden.
- DOM tests for the setup page: each source hidden when it should be, the mode choice hidden with one mode, locked options, and Begin starting a conquest without a second panel.
- Redirect tests: each old path, with a query string.
- The existing tests that name the old routes are moved to the new ones: Home's resume row, Career, replay links, deep links and the hub import record.
- Each visual issue is checked on screen in a portable instance through the Tauri MCP, as `CLAUDE.md` describes.
- New strings go through `bun run i18n:extract`. Home's Play description is reworded, so its translations are copied to the new key by hand.

## Issues

Each is one pull request against `main`, in milestone 130. The order is the build order, and the app works after each one.

1. #6359. Build the list of operations from maps, conquests, runs and hand-made maps, with groups by game and the rule that leaves a campaign's map off. Size M.
2. #6360. Name a generated conquest after the player's capital. Size S.
3. #6361. Let the map view hand back a picture of what it draws. Size M.
4. #6362. Store a picture for each operation: save, read and delete. Size M.
5. #6363. Take an operation's picture when its map opens and after each turn or node. Size M. Needs 3 and 4.
6. #6364. The Operations page: stage, switcher, filters and shelf, the sidebar item, the two list routes redirected, and each mode hidden by its profile id. New operation opens today's two drawers. Size L. Needs 1, 2 and 4.
7. #6365. Move the two map pages under `/operations`, redirect the old addresses, and point every link at the new ones. Size M. Needs 6.
8. #6366. Home: one Operations card with the latest operation's picture, and one resume card. Size M. Needs 6.
9. #6367. Take pictures for operations that have none, from the Operations page. Size M. Needs 5 and 6.
10. #6368. One Import button for challenge codes of either mode and for map zips. Size S. Needs 6.
11. #6369. The New operation page: the source, game and mode choices, every option from the two drawers, a 3D preview, and Begin starting a conquest directly. Size L. Needs 3 and 6.
12. #6370. New operation: choose map style, planet, world, shape and size by picture. Size M. Needs 11.
13. #6371. Docs and screenshots. Size S. Needs 7 to 12.

## Left to the builder

- the sidebar icon, which must not be one the sidebar already uses
- whether capture reads the canvas after a draw or draws to an offscreen target
- the picture's pixel size, within the limit in section 5
- the pictures on the map style tiles and the shape silhouettes
- how the off screen `GalaxyView` in issue 9 is mounted

## Follow-on work

- One world that holds both a conquest and a warpath, approach B.
- Renaming an operation.
- Weather and fire on the map, milestone "Conquest map effects", will show in pictures taken after it lands. #5954 adds fixed camera poses for screenshots, which capture could reuse.
