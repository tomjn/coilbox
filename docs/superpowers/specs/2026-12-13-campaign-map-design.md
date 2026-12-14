# Campaign maps

## Goal

A campaign author can lay a campaign out on a map. They pick a map, put each mission on a location, and the player sees that map as the campaign screen and behind each mission briefing.

Today a campaign is an ordered list of missions. Conquest and Warpath both draw a map of locations, but neither plays authored missions in a fixed order. This joins the two.

Success means:

- an author gives a campaign a generated map or a hand-made one from the campaign builder, without editing JSON
- an author places every mission on a location and can rename locations
- the player's campaign page shows the map with the route drawn, and the player opens a mission by clicking its location
- a mission briefing shows the map with the camera on the mission's location, unless the author gave the mission its own backdrop
- a campaign with no map looks and plays as it does today
- a campaign with a generated map exports, imports and duplicates with its map

Out of scope:

- branching routes, optional missions and unlock rules other than list order. `docs/ideas-nonlinear-campaign-map.md` keeps that idea.
- a map editor. See [Follow-on work](#follow-on-work).
- carrying a hand-made map inside a campaign export
- publishing campaigns to the hub, which is still excluded for size

## What exists

- `GalaxyView` (`src/conquest/galaxy3d/GalaxyView.tsx`) draws every Conquest and Warpath map. It takes a `GalaxyDoc`, an owner per location, and optional route styling (`pathLinks`, `choiceIds`, `inertIds`, `emphasis`). `focusNodeId` eases the camera in on one location and locks the controls.
- `RunMapView` (`src/runlite/RunMapView.tsx`) is the template. It turns a Warpath run into those props and handles generated land and hand-made maps.
- `generateMap` (`src/conquest/mapStyle.ts`) builds a map in any of the four styles from a seed and a few settings. The same settings give the same map every time, and golden tests hold the generators to that. Warpath and challenge codes already store a map as its settings.
- Hand-made maps are read from the library by id (`useHandmadeMap` in `src/conquest/handmade/useHandmadeMaps.ts`). The library holds imported maps, maps bundled with a distribution and maps inside a game archive. `HandmadeMapRef` (`src/challenge/mapRef.ts`) is the existing way to name one.
- A campaign is one JSON document (`src/campaign/model.ts`). `missions` is an array whose order is the play order. `parseCampaignJson` lists every field it keeps, so a new field has to be added there or it is dropped on load.
- The briefing (`src/campaign/pages/MissionBriefingPage.tsx`) picks its backdrop in this order: the 3D battle map, a 3D unit, a panorama image or video, a gradient.
- The campaign page and the briefing are separate lazy routes (`src/campaign/index.ts`), so a map view on one is torn down before the other mounts.

## Design

### 1. The document

Two optional additions. `schemaVersion` stays at 1, as it did for earlier optional fields. A build from before this drops both and shows the list.

```ts
type CampaignMapSource = GeneratedMapSource | HandmadeMapRef

interface GeneratedMapSource {
  source: "generated"
  style: MapSkin            // galaxy, theatre, cities or territories
  seed: number
  nodeCount: number
  layout?: string           // a galaxy shape, a land layout or "realstars"
  planet?: PlanetId         // land styles only
  radiusLy?: number         // real stars only
}

interface CampaignMap {
  source: CampaignMapSource
  names?: Record<string, string>   // location id to the author's name for it
}

interface Campaign {
  // existing fields
  map?: CampaignMap
}

interface CampaignMission {
  // existing fields
  location?: string   // a location id on the campaign's map
}
```

The types and their parser live in `src/campaign/map/source.ts`. `parseCampaignJson` calls the parser and adds `map` and `location` to its field lists. A `map` that does not parse is dropped, and the campaign still loads as a list. A `location` that is not text is dropped.

A `location` that names no location on the map is treated as not placed. Nothing rejects the campaign for it, because a hand-made map can change under a campaign.

### 2. Building the map

`resolveCampaignMap(map, campaign, handmade)` in `src/campaign/map/resolve.ts` returns a `GalaxyDoc` or null.

- A generated source calls `generateMap` with the stored settings, one faction, no battle maps, a blank game and a fixed date. It passes no naming pools, so location names depend on the seed alone and are the same on every machine. The document id is made from the campaign id, which keeps the sky the same for one campaign.
- A hand-made source asks the library for the map by id.
- `names` is then laid over the document's location names.

`useCampaignMap(campaign)` wraps this for pages. It answers one of four states: no map, loading, ready with the document, or missing with the map's title. A hand-made map that is not installed is missing. A generated source whose style this version cannot build is missing too.

A hand-made map's own factions, owners, battles, scenarios and Warpath markings are not used. The mission decides what is played.

### 3. Route and mission states

The route is worked out, never stored. `src/campaign/map/route.ts` does it.

- Missions are taken in list order. Those with a valid `location` are placed.
- Between two consecutive placed missions, the route is the shortest path along the map's links. Two missions on one location add no links.
- Two missions may share a location. Clicking it opens the first one there that is not complete, or the last one when all are complete.

`src/campaign/map/overlay.ts` turns the route and `missionStates()` into what `GalaxyView` takes.

| Location | Drawn as |
| --- | --- |
| Every mission here is complete | Owned by the player faction, in the campaign's accent colour |
| Holds an available mission | Lit as a choice |
| Holds only locked missions | Owned by the enemy faction, and ignores the pointer |
| Holds no mission | Neutral scenery, and ignores the pointer |

The route's links up to the last complete mission go in `pathLinks`. The document's factions are replaced by these two, so a hand-made map's colours do not leak in.

Progress rules do not change. `missionStates()`, `applyVictory` and `applyDefeat` are untouched.

### 4. The map view

`CampaignMapView` in `src/campaign/map/CampaignMapView.tsx` is the one place a campaign draws its map. It follows `RunMapView`: it builds generated land off the main thread with `useGeneratedTerrainPixels`, loads placed models with `usePlacedModelSources`, reads the display settings, and renders `GalaxyView`.

Props: the document, the campaign, the mission states, `selectedId`, `onSelect`, `focusId`, a `mode` of `play` or `edit`, and `className`. In `edit` mode every location takes the pointer, because any of them can receive a mission, and no location is drawn as locked.

A hand-made map's placed game models need the installed game. The view finds it from the map's `game.shortname`, as the Warpath page does.

### 5. The builder: choosing a map

`CampaignEditPage` gets a collapsible Map section between Presentation and Missions.

- With no map, it offers two buttons: generate one, or use a hand-made one.
- Generate shows the map fields the Conquest wizard has: style, shape, size, planet for land styles, radius for real stars, and Reroll. These fields are lifted out of `GenerateGalaxyForm` in `ConquestListPage.tsx` into a shared `MapShapeFields` component, which Conquest then uses too. Warpath's `RunSetupForm.tsx` keeps its own fields.
- Use a hand-made map opens a drawer that lists the library's maps with their source, and can import a zip with the existing `importHandmadeMap`.
- Remove map clears `map`.

Changing the source, any generation field or the seed clears every mission's `location` and the `names` map, because the location ids no longer mean anything. When at least one mission is placed, the builder asks first and says how many placements will be lost, in the way `MissionRemoveButton` confirms with what the mission holds.

### 6. The builder: placing missions

Below the fields, the Map section shows `CampaignMapView` in `edit` mode beside a compact list of the missions.

1. The author selects a mission in the compact list.
2. They click a location. The mission's `location` is set and the route redraws.
3. Clicking the mission's own location again clears it.

The mission drawer's Content group gets a Location select listing every location by name. This is the keyboard route, and the only route when the map cannot be drawn.

Selecting a location with no mission selected opens a rename field for it. A blank name removes the entry from `names`.

Each mission card in the main list shows its location name, or a not placed mark while the campaign has a map. The drawer's panorama source says Campaign map in place of None when the campaign has a map and the mission is placed.

Every change saves through the page's existing `persist()`.

### 7. The player's campaign page

When `useCampaignMap` is ready, `CampaignDetailPage` draws `CampaignMapView` as the stage, full bleed behind the side panel. The side panel keeps the icon, title, description and progress bar, and holds the mission list as a narrow rail. The rail is the keyboard route and shows missions that are not placed.

- Selecting an available or complete mission, by its location or its rail row, eases the camera in on the location for `FOCUS_MS` (the constant in `src/conquest/galaxy3d/focus.ts`) and then opens the briefing route. With reduced motion on, it opens at once.
- A locked location or row does nothing, as now.
- The side panel sits over the map as Conquest's cards do, with `HUD_CARD_CLASS`, so it reads on the light and the dark theme.

When the state is no map, the page is today's list. When it is missing, the page is today's list with a notice naming the map, using the wording pattern of `RunContentNotice`.

### 8. The briefing

`MissionStage` gains a fifth backdrop. The order becomes:

1. the 3D battle map, when `panoramaMap` is set
2. the 3D unit, when `panoramaUnit` is set and resolves
3. the `panorama` image or video
4. the campaign map with the camera on the mission's location, when the map is ready and the mission is placed
5. the gradient

So an author's own backdrop wins, and no new field is needed per mission.

The map backdrop follows the existing rules for 3D backdrops. It takes the lighter scrim, and it is not drawn while the install gate or the unfinished gate is showing. It takes no pointer input, and `focusBiasX` shifts the location clear of the briefing card.

The briefing mounts its own map view, because it is a separate route. Two things keep that from showing:

- the view opens already on the location, with no fly-in from the overview. `GalaxyView` plays an intro on mount today, so this needs a way to start focused.
- generated land is not built twice. `useGeneratedTerrainPixels` builds it on every mount today, so it gets a cache of the last result keyed by `generatedLandKey`.

### 9. Sharing

- `map` and `location` are part of the document, so export, import, duplicate, bundled campaigns and game campaigns carry them with no change of container version.
- A generated map is a few numbers, so it always travels.
- A hand-made map is named, not carried. It reaches the player beside the campaign: in the same game archive under `coilbox/maps`, in a distribution's bundled maps, or as a zip the player imports. A player without it gets the list and the notice.
- No new files are stored for a campaign, so `media.ts` does not change.

### 10. Docs

- `docs/developers/campaigns.md` gets a section on maps: choosing one, placing missions, renaming, how the route is drawn, and how a hand-made map ships with a campaign.
- `docs/players/campaigns-and-scenarios.md` describes the map page.
- `docs/developers/hand-made-maps.md` says a campaign can use a map, and that its factions and battles are ignored there.
- `docs/ideas-nonlinear-campaign-map.md` is cut down to what is left, which is branching.

## Testing

- Unit tests beside each new module: the parser (round trip, bad input dropped, old campaigns unchanged), `resolveCampaignMap` (one fixed set of settings per style gives the same location ids), the route (shortest path, shared locations, unplaced missions) and the overlay (each row of the table above).
- DOM tests for the builder (generate, reroll with the confirm, place, clear, rename, the Location select), the campaign page (map, list and missing states) and the briefing's backdrop order.
- `transfer.test.ts` and `duplicate.test.ts` gain a campaign with a map.
- Each visual issue is checked on screen in a portable instance through the Tauri MCP, as `CLAUDE.md` describes.

## Issues

Each is one pull request against `main`. The order is the build order.

1. The campaign document carries a map and mission locations. Size S.
2. Move the Conquest wizard's map fields into a shared component. Size S. Needs nothing.
3. Build a campaign's map from its settings or the hand-made library. Size M. Needs 1.
4. Work out the route and the map's mission states. Size S. Needs 3.
5. `CampaignMapView`. Size M. Needs 4.
6. Builder: choose and remove a campaign's map. Size M. Needs 1, 2 and 5.
7. Builder: place missions on locations and rename locations. Size M. Needs 6.
8. The player's campaign page on the map, with the missing map notice. Size M. Needs 5.
9. The briefing backdrop on the map, with the focused start and the land cache. Size M. Needs 5.
10. A campaign with a map inside a game archive and a distribution: a fixture for each and a check that both load. Size S. Needs 8.
11. Docs. Size S. Needs 7, 8 and 9.

## Follow-on work

A map editor is its own milestone with its own spec. An author should be able to build a map inside the campaign builder as one of three kinds:

- a starmap, by placing and linking stars. Hand-made maps are land only today, so `map.json` needs a starmap form first.
- a 2D image map, from an imported picture with locations on it
- a 3D terrain map, from a picture and a heightmap

It should also cover placing models, a map that belongs to a campaign and travels in its export, and using the same maps in Conquest and Warpath. The design above leaves room for it: a campaign names its map through `CampaignMapSource`, so a map the editor makes is one more source.
