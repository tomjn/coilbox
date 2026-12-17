# Standalone scenarios on the Campaigns page

## Goal

Standalone scenarios move onto the Campaigns page as the last card on a game's shelf. The Scenarios page, its sidebar item and its Home card go away.

A scenario is a mission with no campaign around it, so a player looks for both in one place. Today they are two sidebar items, and the Scenarios page is a list of text rows.

Success means:

- each game's shelf ends with a Standalone scenarios card when that game has scenarios
- that card fills the right of the stage with every scenario's map, and choosing a map shows the scenario with Play next to it
- a game with scenarios and no campaigns has a place on the page
- everything the Scenarios page could do still works: play, download what is missing, import, and links to one scenario
- Scenarios is gone from the Play group in the sidebar and from Home

Out of scope:

- the Scenario builder, including its sidebar item and its Home card, which is also titled Scenarios
- the play drawer (`ScenarioTestDrawer`), which still handles difficulty, launch and result
- art, a briefing or a difficulty setting for a scenario beyond what its file holds now
- scenarios used by a campaign. They are played through the campaign and are not listed, as now.

## What exists

- `CampaignsPage` draws a `GameSwitcher`, a `CampaignStage` with its `StageBackdrop`, and a `CampaignShelf`. The selection is the `selected` search parameter. `groupCampaigns` makes one group per game.
- `ScenariosPage` lists `useListedScenarios().listed`. It owns the launch check (`scenarioLaunchBlock`), the download of a missing engine, game or map, the import, and opening one scenario by address.
- `scenarioRoute(id)` in `src/scenario/scenarios.ts` is `/scenarios?scenario=<id>`. Home's start card, a blueprint's page and saved hub imports use it. A scenario import link goes to `/scenarios?import=<code>`.
- `useScenarioWins` records which scenarios have been won. Only a distribution's start card reads it.
- Home builds its tool cards from the sidebar items, so the Scenarios card comes from the `scenario.list` item. `contentArt.ts` and `bundledArt.ts` hold its pictures.
- `makeLegacyRedirect` sends an old route to a new one and keeps the query string.

## Approaches

Three were mocked up. The mock-ups are in `docs/reports/scenarios-in-campaigns/mockups.html`, which is gitignored.

| Approach | For | Against |
| --- | --- | --- |
| Map wall: the stage's empty half shows every scenario's map | Campaigns stay in view, any scenario is one click away, and it works from one scenario to dozens | Needs its own layout |
| Map table: one map at a time, laid out in 3D | The best looking with a few scenarios | Slow to step through many, and the largest to build |
| Shelf swap: the last card replaces the campaigns with scenario cards | The least to build | Hides the campaigns and adds a level to go back from |

The owner picked the map wall.

## Design

### 1. Groups

`CampaignGroup` gains `scenarios: LoadedScenario[]`, and `groupCampaigns` takes the listed scenarios as well.

- A scenario belongs to the game it came out of, or else to `setup.gameName`, matched with `sameGameFamily`. One with no game goes in Other. That can only be an author's own unreleased scenario.
- Scenarios keep the order `useListedScenarios` gives them, newest edit first.
- Games with campaigns keep the order they have now. Games with only scenarios come after them, by name. Other stays last.

`groupCampaigns` and `GameSwitcher` both assume a group has a campaign. The first takes a maximum over the group's campaigns and the second selects `campaigns[0]`, so both need a path for an empty list.

### 2. Address and selection

The page has two selection parameters. `selected=<campaign id>` is as now. `scenario=<scenario id>` selects a scenario, and wins when both are present. Each replaces the other, and selecting never adds to the history.

- With neither, the page opens as it does now. If there are no campaigns, it opens on the first scenario.
- Pressing the Standalone scenarios card selects the group's first scenario that has not been won, or the first one when all have been.
- A link to a scenario selects it on the stage. It no longer opens the play drawer, because Play and any download button are already in view. This removes the special case in Home's `StartScenarioHero`, which sends a player to the page without the drawer when something is missing.
- An id that is not listed shows the warning `ScenariosPage` shows today: deleted, not released, or no game and map. The page then opens as if no id had been given.

`scenarioRoute(id)` becomes `/campaign?scenario=<id>`. The `scenarios` route stays as a `makeLegacyRedirect` to `/campaign`, so saved hub imports and old links still work.

### 3. Loading and errors

A game's own scenarios are known only after the content scan, so they can arrive later than the campaigns.

- The page does not wait for them. Campaigns show as now, and the card appears when the list is ready.
- It does wait when the address names a scenario, or when there are no campaigns. It shows `SkeletonList` until then.
- If scenarios fail to load, the page shows an `ErrorBanner` above the campaigns.
- If the progress file cannot be read, the page shows today's error and hides the campaigns. Scenarios still show, because their wins are not in that file.

### 4. The shelf card

`ScenarioShelfCard` is last on the shelf. It is the size of a campaign card and is drawn as a pile of up to three of the group's maps, so it does not read as one more campaign.

- The title is Standalone scenarios, with "2 of 5 won" under it. An unreleased scenario is not counted.
- It takes part in the shelf's Left and Right keys and has the same selected ring.
- A group with no scenarios has no card. A group with no campaigns has no shelf, and the stage takes its space.

### 5. The stage

With a scenario selected, its map is the backdrop and the text column shows:

1. the game's icon, the scenario's name, a From badge when a game ships it, and its release badge when it has one
2. the description
3. its objectives, primary first, with secondary ones marked optional. An objective marked `hidden` is left out. With none to show, the heading goes too.
4. the map's name
5. the reason it cannot be played, when there is one
6. one button: Play, Play again once won, or today's download button when something is missing

An unreleased scenario has no button. The counts of zones and triggers are dropped, because they tell a player nothing.

`StageBackdrop` takes a picture and its playback settings instead of a campaign, so both kinds can use it. The launch check and the download move from `ScenariosPage` into a hook, `useScenarioPlay`, unchanged.

### 6. The map wall

`ScenarioWall` fills the stage to the right of the text. Its header has the title Standalone scenarios and the Import button. Below are the tiles, one per scenario.

A tile is a button showing the map in its true proportions with the scenario's name over the bottom edge.

| State | Tile |
| --- | --- |
| Selected | the shelf's ring |
| Won | the shelf's green tick |
| Something missing | dimmed, with a download icon |
| Not released | its release badge |

Every state is also in the tile's accessible name.

Layout:

- All tiles share one height, as tall as lets every row fit. `wallLayout(shapes, width, height)` works it out as a plain function.
- Tiles never go below 96px tall or 92px wide, the limits used in the mock-up. A map narrower than that is cropped. Once tiles are at the minimum height, the wall scrolls.
- When the page is too narrow for the text column and three of the narrowest tiles, the wall moves under the text as one row that scrolls sideways. The window can be as narrow as 600px.

Pictures:

- An installed map uses its thumbnail, with the full size picture over it once loaded, as `SharpMap` in `StageBackdrop` does.
- A map that is not installed goes through `useMapPictureLadder`, which tries the hub and ends in a drawn placeholder. The backdrop uses the same picture.

Keys: one tile is a tab stop, and the arrow keys move between tiles and select. Enter presses Play, as Enter on the shelf presses Continue. Up and Down go to the nearest tile in the next row.

### 7. Import

The page handles an import code itself, because the wall may not be on screen when a link arrives.

- `useImportParam` moves to the page. The drawer opens whichever game is showing.
- After an import the page selects the new scenario and shows the messages used today.
- The hook and the page both rewrite the query string, and two edits from one render lose one of them. The page must not write its selection until the import code has been read, and must keep any parameter it does not own.
- With no campaigns and no scenarios, the empty state has an Import button. Only a link leads there, because the sidebar item is hidden.

### 8. Sidebar and Home

- The `scenario.list` item is removed. That removes both the sidebar row and the Home card.
- The Campaigns item shows when there is a campaign or a listed scenario.
- The code that only served the Home card goes: the `scenario.list` entries in `contentArt.ts` and `bundledArt.ts`, `scenarioPicks`, and the scenario list `useContentCardArt` reads for it.
- A distribution's start card that names a scenario stays. It is in Home's Continue area and is not the Scenarios card.
- A distribution that gave `scenario.list` its own card picture loses nothing but that picture. `scenario.list` was never on the list of items a profile can hide.

### 9. Docs

- `docs/players/campaigns-and-scenarios.md`: where scenarios are, how to play one and how to import one, with a new screenshot.
- `docs/reference/routes.md`: the `scenario.list` row goes and note 1 changes.
- `docs/developers/scenarios.md`, `distribution-profile.md` and `teaching-your-game.md`: each mention of the Scenarios page.

## Testing

- Unit: grouping (a game with only scenarios, two versions of one game, no game), the opening choice, and `wallLayout` with 1, 5 and 14 maps and with one very wide and one very tall map.
- DOM, carried over from `ScenariosPage.dom.test.tsx`: each reason a scenario cannot be played, the download, the import messages, and links to a missing or unreleased scenario.
- DOM, new: the card is last and absent with no scenarios, hidden objectives never appear, keys on the shelf and the wall, an unreadable progress file still shows scenarios, and an import link with nothing installed.
- Routes: `/scenarios`, `/scenarios?scenario=` and `/scenarios?import=` each end in the right place.
- On screen in a portable instance: 1, 5 and 14 scenarios, a map that is not installed, a game with no campaigns, a 600px window, and Home without the card.
- New strings go through `bun run i18n:extract`. No existing English string is reworded.

## Build order

Size M overall. Each is one pull request against `main`.

1. Grouping, selection, the shelf card, the stage and the wall on the Campaigns page. The Scenarios page still works beside it. Size M.
2. Import on the Campaigns page, the redirect, and removal of the Scenarios page, its sidebar item and its Home card, with the docs. Size S. Needs 1.
