# Campaigns page

## Goal

The Campaigns page shows each campaign as a picture, grouped by game, and takes a player from the page to their next mission in two clicks. A campaign can stay locked until other campaigns are finished. A player can keep more than one playthrough of a campaign.

Today the page is a flat list of rows with a 48px icon. Three of the four campaigns on the owner's machine show the placeholder icon. A campaign has one progress record, so a second run on a different difficulty overwrites the first.

Success means:

- the page opens on the campaign the player last played, with its art filling the page and Continue opening the next briefing
- one game's campaigns sit on a shelf of portrait cards, and a switcher appears when more than one game has campaigns
- a campaign with no art of its own still gets a picture
- an author gives a campaign a cover, and names the campaigns that must be finished first, in the builder
- a locked campaign shows greyed with a padlock and says what to finish
- a player starts a second playthrough without losing the first, and can switch between them and delete one
- existing progress carries over as each campaign's first playthrough

Out of scope:

- the mission briefing. It gets its own spec and milestone.
- story or character choices that carry between missions. A playthrough is where they will be stored.
- the layout of the campaign detail page, which `2026-12-13-campaign-map-design.md` covers
- unlock rules other than finishing named campaigns, such as finishing on Hard
- naming a playthrough
- publishing campaigns to the hub

## What exists

- `CampaignsPage` (`src/campaign/pages/CampaignsPage.tsx`) lists every campaign as a row. `CampaignIconBox` draws the row's 48px icon or a glyph. One row, the most recently played, gets a Continue link to its briefing.
- A campaign (`src/campaign/model.ts`) has `icon`, `background`, `accent`, `title` and `description`. It records no game, no cover and no requirements. `parseCampaignJson` lists every field it keeps.
- A campaign's game is only on each mission, as `snapshot.gameName`. `campaignGameLabel` (`src/campaign/listing.ts`) answers with the game's name, or "N games" when the missions disagree.
- Campaigns come from three places, merged by `useCampaigns` (`src/campaign/campaigns.ts`): the player's own, those bundled with a distribution, and those inside a game archive. A game's campaign knows its game through `CampaignGameOrigin`.
- Importing a campaign gives it a new id (`finishImport` in `CampaignBuilderPage.tsx`). Bundled and game campaigns keep the id in their file.
- Progress is one JSON file keyed by campaign id (`ProgressFile`). Each `CampaignProgress` holds the missions won, the last mission played, the difficulty and the variables carried between missions. The Rust plugin stores it without reading it.
- These files read a campaign's progress record: the three campaign pages, `run.ts`, `results.ts`, `persistentVars.ts`, `src/home/continue.ts`, `src/home/contentArt.ts` and `src/career/career.ts`.
- Game art already has a resolution order. `GameHeader.tsx` picks a banner from the hub, then the branding catalog, then the game's own loading picture. `GameIcon` does the same for a logo.
- `proceduralCardArt` (`src/home/proceduralArt.ts`) draws a generated picture from a colour, for Home cards with no art.
- `sameGameFamily` and `stripVersionSuffix` (`src/content/resolveContent.ts`) treat two versions of one game as the same game.
- The builder is on when `useFeature("missions")` is on and the profile does not hide `campaign.builder` (`src/campaign/index.ts`).

## Design

### 1. The campaign document

Three optional additions. `schemaVersion` stays at 1, as it did for earlier optional fields.

```ts
interface CampaignRequirement {
  id: string      // the required campaign's lineage id
  title: string   // its title when the author picked it
}

interface Campaign {
  // existing fields
  cover?: ImageRef
  requires?: CampaignRequirement[]
  lineageId?: string
}
```

A lineage id is the id a campaign was first created with. It stays the same when the campaign is exported and imported, which the campaign's own `id` does not. `campaignLineage(campaign)` returns `lineageId`, or `id` when there is none. That covers every campaign that exists today, and every bundled or game campaign.

- Import sets `lineageId` to the imported document's lineage before it gives the campaign a new id.
- Duplicate clears `lineageId`, because a copy is a new campaign. It keeps `requires`.
- `cover` is stored and exported like `icon` and `background`, so `media.ts` and `materializeCampaignImages` gain it.
- `parseCampaignJson` adds the three fields. A `requires` entry without a text `id` is dropped.

The requirement keeps a title so a locked card can name a campaign that is not installed.

### 2. Which game a campaign belongs to

`campaignGame(loaded)` in `src/campaign/listing.ts` returns a game name or null.

1. A game's own campaign belongs to that game.
2. Otherwise, a campaign whose missions all name one game belongs to it. Two versions of one game count as one, using `sameGameFamily`.
3. Otherwise it has no game. That is a campaign with no missions, or one that spans games.

`groupCampaigns(loaded, progress)` returns the groups in order: games by most recent play, then a last group for campaigns with no game. The page labels that group Other.

Inside a group, a campaign comes after every campaign it requires. Otherwise the order is `sortCampaigns`'s.

### 3. Art

`src/campaign/art.ts` picks the picture for a campaign in each place. Both orders stop at the first source that exists.

| Place | Order |
| --- | --- |
| Shelf card (portrait) | `cover`, `background` when it is an image, the first mission's `panorama` when it is an image, the first mission's map picture, the game's banner, a generated picture |
| Stage (page backdrop) | `background` image or video, `cover`, then the card's order from the first mission's panorama on |

- The map picture is the one `CampaignRowThumb` already draws through `MapThumb`.
- The game's banner comes through the order `GameHeader` uses.
- The generated picture is `proceduralCardArt` in the campaign's `accent`, or the theme colour when it has none.
- A source wider than the card is cropped to it with `object-fit: cover`.
- A video `background` plays muted on the stage and follows `backgroundPlayback`.

`useCampaignArt(loaded, place)` wraps this for components. Home's campaign card (`src/home/contentArt.ts`) uses the card order too, so the same campaign has the same picture in both places.

### 4. Playthroughs

The progress file moves to version 2.

```ts
interface Playthrough extends CampaignProgress {
  id: string
  startedAt: string
}

interface CampaignRuns {
  activeId: string
  playthroughs: Playthrough[]
}

interface ProgressFile {
  schemaVersion: 2
  campaigns: Record<string, CampaignRuns>   // by campaign id
  finished: Record<string, string>          // lineage id to the time it was first finished
}
```

`CampaignProgress` keeps its fields, so `missionStates`, `resumeMissionId` and `nextAvailableMission` do not change.

- `readProgressFile(json)` in `src/campaign/progress.ts` is the one place the file is parsed. A version 1 entry becomes a single active playthrough. An entry that already has `playthroughs` is read as version 2 whatever the file's version says, which covers a file an older build wrote to after an upgrade.
- `activePlaythrough(file, campaignId)` returns the playthrough that is played. Every reader listed in What exists moves to it. Nothing else reads `campaigns[id]`.
- `applyVictory`, `applyDefeat` and `chooseDifficulty` write to the active playthrough. Their callers do not change.
- A new `src/campaign/playthroughs.ts` holds `startPlaythrough`, `switchPlaythrough` and `deletePlaythrough`. Deleting the active playthrough makes the most recently played one active. Deleting the last one removes the campaign's entry.
- The plugin's default document becomes the empty version 2 file.

A campaign is finished in a playthrough when every mission that is not `skippable` is complete. `applyVictory` records the campaign's lineage in `finished` the first time that happens. Deleting a playthrough leaves `finished` alone, so an unlock a player earned stays earned.

There is no limit on playthroughs per campaign.

A replay's provenance (`setProvenance` in `run.ts`) gains `playthroughId`. The briefing's battle history lists the active playthrough's attempts, plus attempts recorded before this change, which carry no id.

Home and Career follow the active playthrough.

### 5. Unlocks

`campaignLock(campaign, loaded, progress)` in `src/campaign/unlock.ts` returns the requirements that are not met, or null when the campaign is open.

A requirement is met when either is true:

- `progress.finished` has its lineage id
- an installed campaign with that lineage has a playthrough that finishes it. This covers campaigns finished before `finished` existed.

Rules:

- A requirement that is part of a loop counts as met, so two campaigns that require each other are both open. The builder never writes one.
- A requirement on a campaign that is not installed stays unmet. The card names it by its stored title.
- A locked campaign's detail and briefing routes show the lock notice, so a link from elsewhere cannot open it.
- With the builder on, the player's own campaigns show an Open anyway button on a locked stage, and their routes open. An author has to be able to test chapter two without finishing chapter one. Bundled and game campaigns have no such button.

### 6. The page

`CampaignsPage` becomes a stage with a shelf. It is dark on either theme, as the briefing is.

```
CampaignsPage
  CampaignStage        the selected campaign's art, title, description, progress and buttons
  GameSwitcher         one chip per group
  CampaignShelf        the selected group's cards
    CampaignShelfCard
```

The new components live in `src/campaign/pages/components/`.

Selection:

- The page opens on the campaign whose active playthrough was played most recently and is not finished. With none, it opens on the first card of the first group.
- The selected campaign is kept in a search parameter, so Back from a detail page or a briefing returns to the same stage.
- Clicking a card selects it. Choosing a group selects that group's first card.

The switcher:

- It shows when there is more than one group.
- A chip has the game's logo through `GameIcon`, its name, and a dot when the group holds a playthrough in progress.

The stage, by the selected campaign's state:

| State | Shows | Buttons |
| --- | --- | --- |
| Not started | title, description, mission count | Start, All missions |
| In progress | the same, with "N of M missions", a progress bar and the next mission's title | Continue, All missions, Playthroughs |
| Finished | the same, marked complete | All missions, Playthroughs |
| Locked | title, and each unmet requirement by name | none, or Open anyway as section 5 says |
| Draft | title and `campaignUnplayableReason`'s text | All missions when it has missions |

- Start and Continue open the briefing of the mission to play: `resumeMissionId`'s answer, or the first available mission.
- All missions opens the detail page.
- An unmet requirement that is installed is a button that selects that campaign.
- The game and the source badge (`campaignSourceBadge`) sit beside the title as a logo and a badge. There is no small label above the title.

A shelf card:

- shows the art, the title and a progress bar for the active playthrough
- has a tick when the campaign's lineage is in `finished`
- is greyed with a padlock when locked, and dimmed with a Draft badge when it cannot be played
- is a `button` named by the campaign's title and state

The shelf scrolls sideways when the cards do not fit. Left and Right move the selection, and Enter presses the stage's first button.

The stage's art fades between campaigns. With reduced motion on it swaps at once.

Loading, error and empty states keep `SkeletonList`, `ErrorBanner` and `EmptyState`. The nav item still appears only once a campaign exists.

### 7. The playthrough drawer

Playthroughs on the stage opens a drawer. The detail page's `CampaignSummary` gets the same button, so the drawer is reachable from both.

- Each playthrough is a row: its difficulty when one was chosen, "N of M missions", and when it was last played. The active one is marked.
- Selecting a row makes it active.
- New playthrough adds one and makes it active. When a mission in the campaign plays differently by difficulty, it asks for the difficulty first with `RunDifficulty`.
- Delete asks first, in the way `MissionRemoveButton` does, and says how many missions the playthrough has won.

### 8. The builder

`CampaignEditPage`'s Presentation section gets two fields.

- Cover: an image field like icon and background, with a portrait preview.
- Requires: a list of campaigns that must be finished first. Add opens a drawer listing every other campaign with its game and source. It leaves out any campaign that already requires this one, directly or through others. Each entry can be removed.

The builder list (`CampaignBuilderPage`) shows a padlock on a campaign that has requirements.

### 9. Docs

- `docs/developers/campaigns.md` gets sections on the cover and its fallback order, on requirements and lineage ids, and on how a campaign's game is worked out.
- `docs/players/campaigns-and-scenarios.md` describes the new page, locked campaigns and playthroughs, with new screenshots.

## Testing

- Unit tests beside each new module: the parser (round trip, bad `requires` entries dropped, old campaigns unchanged), `campaignGame` and `groupCampaigns`, the art orders, `readProgressFile` (version 1 upgrade, a mixed file), the playthrough actions, `finished` on victory, and `campaignLock` (met by `finished`, met by an installed playthrough, a loop, a missing campaign).
- `transfer.test.ts` and `duplicate.test.ts` gain a campaign with a cover, requirements and a lineage id.
- DOM tests for the page (each row of the stage table, the switcher hidden with one group, keyboard selection), the drawer (new, switch, delete with its confirm) and the builder fields.
- Existing tests for Home's continue card and Career pass against a version 2 file.
- Each visual issue is checked on screen in a portable instance through the Tauri MCP, as `CLAUDE.md` describes.
- New strings go through `bun run i18n:extract`. No existing English string is reworded.

## Issues

Each is one pull request against `main`. The order is the build order.

1. The progress file holds playthroughs: version 2, the upgrade on read, `activePlaythrough`, and every reader moved to it. Size M.
2. Playthrough actions, the `finished` record and `playthroughId` on replays. Size M. Needs 1.
3. The campaign document carries a cover, requirements and a lineage id, through import, duplicate and export. Size S.
4. Unlock rules and the lock notice on the detail and briefing routes. Size S. Needs 2 and 3.
5. Work out a campaign's game, group campaigns, and pick a campaign's art, with Home's card on the same art. Size M. Needs 3.
6. The Campaigns page: stage, switcher and shelf. Size L. Needs 4 and 5.
7. The playthrough drawer, on the stage and the detail page. Size M. Needs 2 and 6.
8. Builder: the cover field and the requirements list. Size M. Needs 4.
9. A fixture game archive with two campaigns, the second requiring the first, and a check that both load and lock as expected. Size S. Needs 6.
10. Docs and screenshots. Size S. Needs 6, 7 and 8.

## Follow-on work

- The mission briefing: an improved default layout with a switchable facts row, two more layouts a campaign maker can choose, a full screen cutscene, a debrief on victory and a launching state. Its own spec.
- Choices that carry between missions. A playthrough already carries variables, so choices are more state on the same record.
