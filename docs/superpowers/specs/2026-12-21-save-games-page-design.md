# Save games page

## Goal

The Save games page becomes a stage and a shelf, as Campaigns is and Operations will be. Each match a player saved is a card with its map on it. The card says which faction they played, in their colour, and how far into the game the save is. The newest save fills the page, with Resume one click away.

Today the page is a list of text rows. A row shows the map, the date, the file size and the game. It cannot say who the player was, how long the game had run, or whether the save can be resumed at all. Resume uses whichever engine is preferred, and the engine refuses a `.ssf` save written by any other version, so an older save fails with only an exit code. The engine's own save key does nothing, so a player can only save by typing a command into chat.

Success means:

- the page opens on the newest save, with its map filling the page and Resume starting it
- a card shows the map, the player's faction and colour, the time played and when it was saved
- a game the player only watched says Watching and shows every side's colour
- saves from one match share a card, and the earlier ones open in a drawer
- a save that cannot be resumed says what it needs, and offers the download when there is one
- Resume starts the engine version that wrote the save
- a switcher appears when more than one game has saves, as on Campaigns
- pressing Ctrl+Shift+F8 in a game saves it, once the player has added coilbox's save widget
- Home's resume row offers the newest save when it is the newest thing the player left

Out of scope:

- a screenshot taken at the moment of saving. The picture is the map's own.
- resuming a multiplayer save with its other players. Such a save is listed and resumed as today.
- counting a resumed campaign mission, conquest battle or warpath battle towards its campaign, conquest or run. A resumed game is a save run, as today. Whether today's code records its result has not been checked.
- renaming a save
- a search box, a sort list or filters. The switcher narrows by game, and stacking by match keeps a shelf short.
- changing how a game's own save menu works. Its saves land in the same folder and show on the page.

Anti-goals:

- a page that needs coilbox's own record of a save before it can show it. A save made any other way is still a card, without the time played.
- a guess shown as a fact. A save with no recorded time shows no time, and a save with no faction in its start script shows none.
- starting a save on an engine that will refuse it

## What exists

- `SavegamesPage` (`src/play/pages/SavegamesPage.tsx`) lists `useSaves(selected?.rootPath)`, where `selected` comes from `useScanTargetSelection()` and is the preferred engine's content folder. It has a filter box, a sort list, Resume and a delete with an inline confirm. Resume calls `launchSave({ savePath, executable, dataDir })` with the preferred engine's executable.
- `list_saves` (`crates/tauri-plugin-coilbox-content/src/savegame.rs`) reads `<root>/Saves` and, for a read only root, the folder `coilbox_proc::save_dir(root)` names. It returns `SaveFile { filename, path, sizeBytes, modifiedMs, mapName?, gameType? }`.
- A `.ssf` save is a gzip stream that opens with four NUL-terminated strings: the engine's sync version, the start script, and then the map name twice. The source names the third string the game, but `ILoadSaveHandler::CreateSave` passes the map's name for both, and a real save on 2026.11.08 holds `Tumult` in each. The game's name is only in the start script. `read_ssf` reads the first 256 KiB (`META_SCAN_CAP`) and throws the version away. A `.slsf` save is a zip whose `Spring/startscript.0` is the start script. It holds no engine version.
- The engine loads a `.ssf` only when the version in it equals its own. `CCregLoadSaveHandler::LoadGameStartInfo` in `rts/System/LoadSave/CregLoadSaveHandler.cpp` returns `saveVersion == syncVersion`. The newest installed engine reports `2026.11.08`, the same as its folder name.
- A `.slsf` load restores the heightmap and calls the game's own Lua (`CLuaLoadSaveHandler::LoadGame`). A game with no save and load gadgets gets nothing else back.
- Neither format holds the game time in anything coilbox can read cheaply.
- The engine logs `[ILoadSaveHandler::CreateSave] saved game to file "<path>"` after every save, of either format (`rts/System/LoadSave/LoadSaveHandler.cpp`). Every log line starts `[t=hh:mm:ss.uuuuuu][f=NNNNNNN]`, where `f` is the game frame (`rts/System/Log/FramePrefixer.cpp`). The engine runs 30 frames a second (`GAME_SPEED` in `rts/Sim/Misc/GlobalConstants.h`).
- The commands that save are `/save <name>` for a `.ssf` and `/luasave <name>` for a `.slsf`. Both refuse to overwrite a file without `-y` (`SaveActionExecutor` in `rts/Game/UnsyncedGameCommands.cpp`).
- The engine binds Ctrl+Shift+F8 to an action named `savegame` (`rts/Game/UI/KeyBindings.cpp`). No engine code handles that action, so the key does nothing unless a game's Lua takes it.
- A start script names each team's faction (`Side`) and colour (`RgbColor`), each AI's team, each player's team and whether a player is a spectator. coilbox writes all of these (`crates/tauri-plugin-coilbox-play/src/script.rs`). A spectator's block has `Spectator=1` and no `Team`.
- `build_demo_info` (`crates/tauri-plugin-coilbox-content/src/demo.rs`) already reads players, AIs, sides, colours and spectators from a replay's start script, with `team_color` falling back to the engine's default colours. Nothing reads them from a save.
- Every launch goes through `start` in `src/play/PlayProvider.tsx`, which knows the run's `RunKind` (`skirmish`, `battle`, `replay`, `save`, `campaign`, `conquest`, `runlite`) and its `RunAbout` (`screen`, `game`, `map`). It awaits the engine's exit. The play plugin writes no record of a finished run.
- `play_infolog` finds and reads the engine's newest `infolog.txt`. The engine's own output is also kept in `engine-output.log` in the cache folder, overwritten at each launch.
- Each installed engine stores the version it reports, `Engine.syncVersion`, read by running it once. `replayEngineDecision` (`src/content/replayEngine.ts`), `concludeEngine` (`src/play/engineConfirmation.ts`) and `compareEngineVersions` decide which engine a replay needs and whether it is installed, can be downloaded or cannot.
- `useLaunchContent().ensureContent({ requirements, title })` (`src/play/LaunchContentProvider.tsx`) opens a drawer listing what a launch is missing, downloads it and returns the target to launch on. `engineVersionRequirement`, `exactGameRequirement` and `exactMapRequirement` are in `src/content/resolveContent.ts`.
- `useMapMinimap(mapName)` (`src/home/useContentCardArt.ts`) returns a map's picture, 1024 pixels square for the maps checked. `useFactionLogo(ctx, sideName)` (`src/factions/logos.ts`) returns a faction's emblem. A side has no display name beyond its name in the game.
- The Campaigns page (`src/campaign/pages/CampaignsPage.tsx`) is a stage, a `GameSwitcher` and a shelf, with Left, Right and Enter handled by `onKey`. `GameSwitcher` and `StageBackdrop` are written against campaign types. Issue #6364 makes both generic for the Operations page.
- `coilbox` ships widgets a player adds with a button. `Widget` in `crates/tauri-plugin-coilbox-content/src/widget.rs` lists `Blueprints`, `Skeleton` and `Xray`, with `status`, `install` and `remove`. The blueprint widget binds keys and adds actions through the game's widget handler (`lua/blueprint-widget/luaui/widgets/coilbox_blueprints.lua`). Lua that runs in the engine is offered as MIT or GPL v2 or later (`lua/LICENSE.md`).
- Home's resume row (`src/home/continue.ts`) has no save source. `ResumeKind` has no kind for one. `rankCandidates` puts the newest `touchedAt` first.
- The route is `play/savegames` and the sidebar item is `play.savegames` (`src/play/index.ts`). The route has no forced appearance. `src/theme/routeAppearance.test.ts` lists every route that has one. The item is not in a profile's hide list.
- `docs/players/singleplayer.md` has a section, Load a saved game. It tells the player to type `/save` and a name, and describes the list, the filter box and Rescan.

## Not yet proven

Issue 1 (#6375) answered these with a real match. The ignored test `a_headless_match_saves_and_resumes` in `crates/tauri-plugin-coilbox-content/src/savegame/headless.rs` plays it, and `scripts/save-games-headless.sh` runs it. Each answer below is from engine 2026.11.08 with Metal Factions v2.58 and Splinter Faction 0.2.08 on Tumult, two NullAIs playing and the player watching. The test asserts every answer, so an engine that changes one fails it.

| Question | Answer | If yes | If no |
| --- | --- | --- | --- |
| Does `/save` write a `.ssf` that resumes, in Metal Factions and Splinter Faction on the newest engine? Resumes means the engine loads it, the game frame advances and each team has the units it had. | Yes, in both games, when the engine is given the save's player name (next row). Saved at frame 150, each loaded at frame 150 with the same unit count for each team, and played on to frame 240. | The milestone goes ahead. With one game of the two, it also goes ahead, and the docs name the game that does not resume. | If it resumes in neither game, stop after issue 1 and report. The page would list saves nobody can use. |
| Does a `.ssf` play on when the engine is started on it as coilbox starts it today, with the save's path and the player's own settings? | No, unless the engine's `name` setting equals the save's `MyPlayerName`. The engine names the player who resumes a save from its settings, not from the save. With any other name they join as a new spectator, and the loaded game stays paused at the saved frame: `pause 0` sent every second for 120 seconds left it at frame 150 in both games. | Nothing changes. | Resume must start the engine with `name` set to the save's `MyPlayerName`, or the game never leaves its pause. |
| Does an engine resume a save whose file is outside its own content folder, given the file's full path? | Yes. A copy outside every folder the engine reads loaded and played on exactly as the one in `Saves/`. | An engine in any content folder can resume the save. | Only an engine in the save's own content folder can. |
| Does the frame in the log carry on after a `.ssf` is resumed? | Yes. A save resumed at frame 150 and saved again logged that save at frame 240. | Time played is the frame divided by 30. | Time played is the resumed save's recorded time plus the frame divided by 30. When the resumed save has no record, the new save is recorded with no time. |
| Does a `.slsf` resume in either game, and does its frame carry on? | No. In Metal Factions the engine loads it, but the match starts again at frame 1 with no units on either team, and the game's `unit_morph.lua` errors every frame. In Splinter Faction the engine crashes before the first frame, with a segmentation fault in `CLuaHandle::RecvLuaMsg`. | As the row above, for that format. | A game where it does not resume is noted in the docs. Nothing in the app changes. |
| Does a match the player only watched save and resume, with the player still a spectator? | Yes. Every resumed run reported the player as a spectator with full view. | Nothing changes. | The Watching stage says the save cannot be resumed, and why. |
| Is the `saved game to file` line, with its frame, in `engine-output.log`, in `infolog.txt`, or both? | Both, with the same frame prefix, for saves of either format. `crates/tauri-plugin-coilbox-content/fixtures/save-games/` keeps the engine output of a match and of a resumed save from Metal Factions. | Issue 3 reads the one that has it, preferring `engine-output.log`. | |
| Does Splinter Faction's faction picker in the game keep the faction the start script names? | No, read from `LuaRules/Gadgets/game_spawn.lua` in 0.2.08. Unless the `skipfactionchooser` mod option is set, a player picks a faction in the game, which overrides the script's `side`. A player who does not pick in time, and every AI, gets a random faction. The faction played is only in the team rules parameter `faction`. | Nothing changes. | A Splinter Faction save shows no faction, only the colour. |

## Approaches

Three shapes for the page were considered.

| Approach | What it is | Cost |
| --- | --- | --- |
| A. Stage and shelf | One card per match, with the selected one filling the page, as Campaigns works | Reuses a layout the player already knows. Needs saves from one match to share a card, or quick saves flood the shelf. |
| B. A list with pictures | Rows grouped by day, each with a small map picture | Copes with any number of saves. Looks unlike the other Play pages, and gives the map no room. |
| C. No page of its own | A save shows where its game began: on the mission, the conquest or the skirmish setup | Needs every save tied to a place in the app. A save made outside coilbox has none. |

A was chosen from mockups on 21 December 2026. Pictures of them are on #6379, #6380, #6381 and #6382. Stacking by match answers B's strength. C's idea survives as a link on the stage back to where the game was started.

Two smaller choices follow from what a save file holds.

- Time played comes from the engine's log, read when a game coilbox launched ends. A widget could write the time into a file beside the save, but only for saves made with that widget. The log covers every save made in a game coilbox launched, whatever made it.
- Saves share a card when coilbox recorded them as one match. Comparing the start scripts inside two saves was the other way. Two matches set up the same way hold the same script, so yesterday's game and today's would share a card.

## Design

### 1. What a save says about itself

`SaveFile` gains what the file already holds.

```ts
interface SaveSide {
  name: string;
  ai: boolean;
  team: number;
  allyTeam: number;
  side?: string;
  rgbColor?: [number, number, number];
}

interface SaveFile {
  // filename, path, sizeBytes, modifiedMs, mapName, gameType, as today
  format: "ssf" | "slsf";
  /** The first string of a `.ssf`. Absent for a `.slsf`. */
  engineVersion?: string;
  /** Every player and AI that has a team. */
  sides: SaveSide[];
  /** The team of the player the script names in `MyPlayerName`. Absent when they are a spectator. */
  youTeam?: number;
}
```

- The script is read as `build_demo_info` reads a replay's: the same sections, and the same fall back to the engine's default colour for a team with no `RgbColor`. The part that reads players and AIs is shared, not copied.
- A save whose script cannot be read keeps `sides` empty, and is listed with its name and date as today.
- `side` is the name the script gives. Nothing renames it.

### 2. What coilbox records when a game ends

The play plugin keeps a record of each save a launched game made, in `<app data>/play/saves.json`.

```ts
interface SaveRecord {
  path: string;
  /** The file as it was when recorded. A record whose file has since changed is ignored. */
  sizeBytes: number;
  modifiedMs: number;
  /** Game time at the save, in seconds. Absent when it cannot be worked out. */
  seconds?: number;
  /** The run id of the launch the match began with. */
  matchId: string;
  /** Of the launch the match began with. */
  kind: RunKind;
  screen: string;
  title?: string;
  /** The engine that wrote the save. */
  engineVersion: string;
}
```

- After the engine exits, `start` in `PlayProvider.tsx` calls a new command, `play_record_saves`, with the run id, the content folder, when the run started, its kind, its `RunAbout`, the engine version it ran on, and the save it resumed if it was a save run.
- The command reads that run's log for `saved game to file` lines. For each it takes the frame from the line's prefix and the path from the line, finds the file as `list_saves` finds save folders, and keeps it if the file was written after the run started.
- A save run takes `matchId`, `kind`, `screen` and `title` from the record of the save it resumed. With no such record it begins a match of its own, with the kind `save`.
- `RunAbout` gains an optional `title`. A campaign launch sets it to the mission's title. No other launch sets it.
- `play_save_records` returns the records. It drops any whose file is gone.
- A run whose page reloaded before the engine exited is never recorded. Its saves show without a time.
- A new command needs an entry in the crate's `build.rs` command list and its `default.toml`.

### 3. Cards and games

`src/play/saves.ts` builds the page's list. It is pure, so it is tested without a page.

- Saves come from every content folder in the content state, not only the preferred engine's. Each save keeps the folder it was found in. A file two folders both list is one save, kept under the first folder that lists it.
- A record belongs to a save when its `path`, `sizeBytes` and `modifiedMs` all match the file.
- Saves whose records share a `matchId` are one card. A save with no record is a card of its own.
- A card shows its newest save. Its earlier saves are in the drawer, newest first.
- `groupSaves` returns one group per game, ordered by its newest save, as `groupCampaigns` does. Two versions of one game are one group, using `sameGameFamily`. Cards in a group are newest first.
- A card's title is the record's `title` when it has one, and the map's name otherwise. A save with no map name uses its file name.
- A card's tag comes from the record's `kind`: `skirmish` is Skirmish, `campaign` is Campaign, `conquest` is Conquest, `runlite` is Warpath and `battle` is Multiplayer. A save with no record, or one of kind `save` or `replay`, has no tag.

### 4. The page

`SavegamesPage` is a stage with a shelf, dark on either theme.

```
SavegamesPage
  SaveBackdrop       the selected save's map, blurred to fill the page and tilted at the right
  GameSwitcher       one chip per game
  Refresh            one icon button
  SaveStage          the selected save's title, tag, sides, time and buttons
  SaveShelf          the selected game's cards
    SaveCard
  EarlierSavesDrawer
```

The components live in `src/play/pages/components/saves/`.

- The route keeps its path. It gains `appearance: "dark"`, and `routeAppearance.test.ts` gets the line.
- `GameSwitcher` is the generic one from #6364. A chip needs a game and a name. The page does not use the In progress dot.
- `SaveBackdrop` is new. It draws the map's picture twice: once blurred and darkened to cover the page, and once sharp, tilted with a CSS transform, at the right. It fades between saves, and swaps at once with reduced motion on. A save whose map is not installed, or has no picture, shows `bundledBackdropSvg("play.savegames", ...)`.
- The page opens on the newest save of all. The query string holds the selected card as `save`, so a refresh and a link from Home both land on it.
- Clicking a card selects it. Choosing a game selects that game's first card. The switcher shows when there is more than one group.
- The shelf scrolls sideways and keeps the selected card in view. Left and Right move the selection, and Enter presses the stage's first button, as on Campaigns.
- The list is read when the page opens, when Refresh is pressed and when a game ends.

The stage, by what is selected:

| Selected | Shows | Buttons |
| --- | --- | --- |
| A game the player played | Their faction's emblem on their colour, the faction's name and the time played. Then the other sides, each a dot in its colour and its faction's name: allies after "with", the rest after "against". Then when it was saved. | Resume, Earlier saves, Delete |
| A game the player watched | Watching and the time played. Then every side, each a dot in its colour and its faction's name, with "against" between ally teams. Then when it was saved. | Resume, Earlier saves, Delete |
| A save that needs a download | The same, and a line naming what is missing | Download, Resume turned off, Delete |
| A save whose engine cannot be downloaded | The same, and a line saying so | Resume turned off, Delete |
| A save with no sides read | The title and when it was saved | Resume, Delete |

- Time played reads "40 minutes in" on the stage and "40 min" on a card, through `formatDuration`. A save with no recorded time shows none.
- A side with no faction in the script shows its player's or AI's name in place of the faction's.
- The emblem comes from `useFactionLogo`. With none, the stage shows a plain square in the player's colour.
- A record with a `screen` adds a link under the facts back to where the game was started.
- Earlier saves shows only on a card with more than one save, with the count of the others.
- Resume is turned off while a game is running, with today's reason.
- Delete removes the save on show, behind a `ConfirmPopover` with today's wording. On a card with several saves the next newest takes its place.

A shelf card:

- shows the map's picture, the title, the tag, and a count when it holds more than one save
- has a line with a dot in the player's colour, the faction and the time played. A watched game has a dot for each side and says Watching.
- shows when it was saved, or what it needs when it cannot be resumed
- has a strip along its bottom edge in the player's colour, or split between the sides of a watched game
- is greyed when it cannot be resumed
- is a `button` named by the title, the faction, the time played and the state

The loading, error and no engine states keep what the page shows today. The filter box, the sort list and the folder line at the top are removed.

With no saves, the stage says "No saved games yet" over the bundled drawing, with links to Singleplayer and Campaigns. What it says next depends on the save widget, in section 7.

### 5. Resuming

`src/play/saveResume.ts` decides what Resume does. It is pure.

- A `.ssf` runs on an installed engine whose reported version equals the save's `engineVersion`, compared with `compareEngineVersions`. It never runs on another. Only a version an engine has reported counts, as for a replay.
- An engine in the save's own content folder is chosen first. An engine in another content folder is chosen next, if issue 1 shows that works.
- An engine runs with its own content folder, as `useReplayTarget` pairs them for a replay. The save is passed by its full path, as today.
- A `.slsf` runs on the engine its record names, when that engine is installed. Otherwise it runs on the preferred engine, as today.
- A `.ssf` whose version could not be read runs on the preferred engine, as today.
- What a save needs is its engine version, its game and its map. The page works this out for the selected save before Resume is pressed, the way `replayEngineDecision` does for a replay. An engine that has not yet reported its version counts as not known, and the stage says it is checking.
- Download opens `ensureContent` with those requirements and the title "Download what this save needs". When it returns a target, the save resumes on it.
- The line on the stage names the first thing missing: "Saved with engine 2025.04.11, which is not installed.", "Needs the game Metal Factions v2.58." or "Needs the map Tumult." With more than one missing it names them all.
- A card that cannot be resumed says "Needs an engine", "Needs the game", "Needs the map" or "Needs downloads".
- An engine exit code other than 0 shows today's error.

### 6. Earlier saves

The drawer lists a card's saves, newest first.

- A row shows the time played, when it was saved and the file's name without its extension, with Resume and a delete button. A save with no record leads with when it was saved.
- The newest row's Resume is the primary button.
- A row that cannot be resumed says what it needs in place of Resume.
- Delete all removes every save on the card, behind a `ConfirmPopover` that gives the count.
- Show in folder reveals the newest save's file with `revealItemInDir`.
- Deleting the last save closes the drawer and selects the next card.

### 7. The save key

A new widget, `lua/save-widget/`, makes the engine's own save key work.

- It adds an action named `savegame`, the one the engine already binds to Ctrl+Shift+F8, through the game's widget handler as the blueprint widget adds its action. Typing `/savegame` in the game's console runs it too.
- A game can clear the engine's default keys. When no key is bound to `savegame` as the widget starts, it binds Ctrl+Shift+F8 itself and unbinds it on shutdown, as the blueprint widget does with its own defaults.
- The action sends `save <name>`, where the name is the map's name, the date and the time, with every character outside letters, digits, `-` and `_` replaced. A name is never reused, so `-y` is not sent.
- It echoes one line to the game's console saying the game was saved and the name.
- It does nothing in a replay.
- `Widget` in `widget.rs` gains `Save`, so `status`, `install` and `remove` cover it. Like the others it is installed only when the player presses a button.
- The Save games page has the button. With the widget missing from the content folder, the empty stage says "Type /save and a name in a game's chat to save it." and offers Add the save key as its first button. With it installed, the empty stage says "Press Ctrl Shift F8 in a game to save it."
- With saves on the page and the widget missing, Add the save key sits beside Refresh.
- A game whose widget handler refuses a player's widgets does not load it. The page does not try to tell.
- The widget is offered as MIT or GPL v2 or later, as `lua/LICENSE.md` says.

### 8. Home

- `ResumeKind` gains `save`, with the label "Saved game", the action "Resume" and an icon in `RESUME_KIND_COPY` and `RESUME_KIND_ICON`.
- `saveCandidate` offers the newest save that can be resumed. Its title is the card's title, its detail is the faction and the time played, its `mapName` is the save's map and its `touchedAt` is when the file was written.
- It links to `/play/savegames?save=<key>`. It does not start the engine from Home.
- `rankCandidates` is unchanged, so a save shows first only when it is newer than everything else.
- Home's Save games card keeps its bundled drawing.

### 9. Docs

- `docs/players/singleplayer.md`, Load a saved game: the page as it now is, the save key and how to add it, what Watching means, why a save can need a download, and that a save made outside coilbox shows no time played.
- `docs/players/widgets.md` or the page that lists coilbox's own widgets: the save widget.
- `docs/reference/routes.md`: the `save` query parameter.
- `CLAUDE.md`: the new headless test and its script, in the list of tests that need an engine.
- New screenshots of the page, a save that needs a download, the drawer and the empty page.

## Testing

- An ignored Rust test, with a script beside the other headless scripts, that plays a match, saves it both ways, resumes each save and checks what came back. It is issue 1, and it settles the table in Not yet proven.
- Rust tests for `savegame.rs`: the engine version of a `.ssf`, sides and colours, a spectator, a team with no colour, a `.slsf`, and a script that cannot be read.
- Rust tests for the record: a log with two saves, a save line for a file that is gone, a file written before the run started, a save run that inherits its match, and a record whose file has changed.
- Unit tests for `saves.ts`: one card per match, a save with no record, two games, two versions of one game, and the order.
- Unit tests for `saveResume.ts`: each row of section 5.
- DOM tests for the page: each row of the stage table, the switcher hidden with one group, keyboard selection, delete on a card with several saves, the drawer, and both empty states.
- The widget's Lua tests run in `scripts/mission-tests.sh`, as the blueprint widget's do. They cover the name it builds, the command it sends and the key it binds when none is bound.
- A headless match cannot press a key. Issue 1's test gains a case that sends the `savegame` command in a headless match with the widget installed and checks the file appears. The key press itself is checked once by hand in a windowed game of Splinter Faction, and the pull request says so with the console line and the file it wrote.
- Unit tests for `saveCandidate` and its place in the ranking.
- Each visual issue is checked on screen in a portable instance through the Tauri MCP, as `CLAUDE.md` describes. The test profile needs saves, which the headless test's output can supply.
- New strings go through `bun run i18n:extract`. The page's reworded strings have their translations copied to the new keys by hand.

## Issues

Each is one pull request against `main`, in milestone 131, Save games page. The order is the build order, and the app works after each one.

1. #6375. Prove that a game can be saved and resumed: a headless test that saves a match both ways, resumes each save and reports the frame, the log line and the sides. Size M.
2. #6376. Read the engine version, every side's faction and colour, and whether the player was watching, from a save. Size S.
3. #6377. Record the saves a launched game made: time played, match, where it was started and the engine. Size M. Needs 1.
4. #6378. Build the list of cards from every content folder's saves, grouped by match and by game. Size S. Needs 2 and 3.
5. #6379. The page: backdrop, stage, switcher and shelf, the dark route, keyboard selection, delete and the empty page. Until issue 6, Resume uses an engine from the save's own content folder: the preferred engine when it lives there, and that folder's newest otherwise. Size L. Needs 4 and #6364.
6. #6380. Resume on the engine that wrote the save, say what a save needs, and offer the download. Size M. Needs 1, 2 and 5.
7. #6381. The earlier saves drawer. Size S. Needs 5 and 6.
8. #6382. The save widget, its button on the page and the empty page's two lines. Size M. Needs 1 and 5.
9. #6383. Home's resume row offers the newest save. Size S. Needs 5 and 6, and goes after #6366, which changes the same file.
10. #6384. Docs and screenshots. Size S. Needs 5 to 9.

## Left to the builder

- whether the page asks for each content folder's saves in turn or through one new command
- what the `save` query parameter holds, as long as it survives a refresh
- which of the two logs `play_record_saves` reads, once issue 1 says which holds the line
- the angle of the tilted map and how much of it shows
- how many sides the stage lists before it says how many more there are
- the icon for the save kind on Home
- the wording of the widget's console line

## Follow-on work

- A picture of the game at the moment it was saved, taken by the widget.
- A resumed campaign mission, conquest battle or warpath battle counting towards what it belongs to.
- Renaming a save.
- An autosave from the widget.
