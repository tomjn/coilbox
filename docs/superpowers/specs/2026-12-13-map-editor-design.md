# Map editor design

Date: 13 December 2026

An author can build a strategic map in the app and use it for a campaign, a Conquest or a Warpath run. Today a custom map is a folder of files written by hand, described in `docs/developers/hand-made-maps.md`. This design adds a page that makes and edits that folder.

It follows the campaign maps design in `2026-12-13-campaign-map-design.md`, which lists the map editor as follow-on work.

## What the author gets

- A new map in one of two kinds: a land map built on a picture, or a starmap. A land map can take a height image, which gives it 3D terrain. Without one it is a flat picture.
- Tools to place, move, name and link locations.
- Tools to place models: files the author brings, or units from the game.
- A live 3D preview drawn by the same renderer the player sees.
- A map that works in a campaign, in Conquest and in Warpath, and that travels inside a campaign export.

## Decisions

The user decided two things on 13 December 2026:

- On a land map the author places locations and the app draws each location's region. There are no paint tools.
- 3D terrain comes from an imported height image. There is no sculpting.

The rest are design calls made here:

- The editor's document is `map.json`. There is no second format.
- A map the editor makes is a hand-made map in the player's library. A campaign names it, as milestone 120 already does, and a campaign export carries a copy.
- The author edits on a flat top-down view. The 3D view is a preview.
- A starmap is laid out on a plane.
- The editor never saves a manifest that `parseManifest` refuses.
- A map that was painted by hand and imported keeps its painted regions. The editor can rename its locations, change its links and place models on it, but cannot add, move or delete a painted province.

## Approaches considered

For the document:

1. The editor reads and writes `map.json`, chosen. The library, `HandmadeMapRef`, the fingerprint, Conquest, Warpath and milestone 120 all work with no change.
2. A separate editor document that is converted to a map on export, rejected. It gives two formats to keep in step.
3. A map stored inside a campaign's own folder, rejected. Conquest and Warpath could not use it.

For the editing view:

1. A flat top-down view of the picture with markers drawn over it, and a separate 3D preview, chosen. Placing points, links and models is flat work, since a `PlacedModel` turns only about the vertical. One view serves both kinds of map.
2. Editing inside `GalaxyView`, rejected. It has no ground point, hover or drag props, it is 2265 lines of play code, and it plays intros and rescales positions.
3. Reusing the scenario editor's `PlacementSurface`, rejected. It works in a game map's units and is built around scenario objects.

## Design

### 1. The manifest gains three optional fields

`formatVersion` stays 1. Each field is optional, so every existing map reads as before.

```ts
interface MapManifest {
  kind?: "land" | "space"
  regions?: { mode: "auto", reach?: number }
  lanes?: [string, string][]
}
```

- `kind` absent means `"land"`.
- `regions` says coilbox paints `files.provinces` itself. See section 3.
- `lanes` are the links of a starmap.

A point location also gains an optional `star: { spectral: string[] }`, the same shape as `GalaxyNode.star`.

### 2. The starmap form

A manifest with `kind: "space"`:

- has no `files.picture` and no `files.provinces`. `files` may be absent.
- lists its stars in `locations`, each with a `pos` inside `size`. `provinces` must be empty.
- lists its links in `lanes`. Both ids of a pair must exist and must differ.
- may carry `models`, `factions`, owners, capitals, difficulty, battles, scenarios and `warpath`, with the same rules as a land map.
- is refused with a `manifest-field` error if it has `crossings`, `roads`, `blockedBorders`, `heightScale`, `towns`, `regions`, `background`, a `surround`, or any of `files.picture`, `files.provinces` and `files.heightmap`.

`files.picture` and `files.provinces` are required in the types today and read in several places in `library.ts`. They become optional, and each of those places handles a map without them.

`readHandmadeMap` builds a `GalaxyDoc` with no `terrain`, `theme.skin` of `"galaxy"`, `links` from `lanes`, and each star's `star` copied across. It decodes no images. `drawsAsGalaxy` is true for it, so `GalaxyView` and the 2D previews draw it as space with no change. `findUnreachable` checks it as it checks a land map.

The fingerprint needs no change. It hashes the document, and `fingerprintText` already takes `doc.links` when a document has no `linkKinds`. `fingerprintGolden.test.ts` must pass with no change.

`GalaxyView` draws `models` only inside its terrain branch today. It gains a space branch: a model's `pos` goes through the same layout as the stars (`layoutNodes`), `height` is added on the world's up axis, and one unit of the model is one map unit after that layout's scale. This is the land rule in `docs/developers/hand-made-maps.md`, carried over. Two things follow:

- `layoutNodes` does not expose its centre and scale, so they move into a pure function it shares with the model layer. With one star the scale is 0 and no models are drawn.
- `usePlacedModelSources` finds a map's folder from its terrain picture, which a starmap does not have. It gains a lookup by `handmade.mapId`.

### 3. Automatic regions

On a land map with `regions.mode` of `"auto"`:

- every location is a province with an `anchor`, which is the point the author placed, and a `color` the editor assigned.
- coilbox paints `files.provinces` on every save. The image is the picture's size in pixels, a PNG, with exact colours.
- a pixel takes the colour of the province whose anchor is nearest in a straight line. A tie goes to the province listed first.
- if `reach` is set, a pixel further than `reach` map units from every anchor is left transparent. This keeps regions off open sea.

The paint is done in Rust, in the conquest plugin, with the `image` crate. That crate is already a workspace dependency, used by the campaign plugin, and its `png` and `jpeg` features add nothing to `Cargo.lock`. Its `webp` feature would add a crate, so the editor takes PNG and JPEG pictures only. A height image may still be WebP, because Rust never reads it.

Each paint writes a new file, `regions-<token>.png`, sets `files.provinces` to that name and deletes the old image. The reader loads the image by URL, and a webview may hand back one it has already loaded under the same URL. So `conquest_map_save` answers with the manifest text as written, and the editor copies `files.provinces` from it. A map with `regions` may leave `files.provinces` out until its first paint.

Nothing else changes: `traceProvinces` reads the painted image as it reads a hand-painted one, so borders, outlines and links come from one place.

The editor assigns a new province the first unused colour from a fixed sequence, skipping `background`. A province keeps its colour for life.

A new land map starts with `regions.mode` of `"auto"`. An imported map with no `regions` field keeps its painted image and the editor never repaints it.

Nobody has timed the paint or the trace on a large picture. The issue for this section times both on the sample map and on a 4096 pixel picture and records the results. 4096 is a test size I picked, not a limit.

### 4. Storing a map

New commands in `tauri-plugin-coilbox-conquest`, beside the import commands in `maps.rs`. Each works only on `<data_dir>/conquest/maps/<id>/` and refuses a bundled map or a game's map.

| Command | What it does |
| --- | --- |
| `conquest_map_create {json}` | Makes the folder and writes `map.json`. Refuses an id that is taken. |
| `conquest_map_save {id, json}` | Replaces `map.json`. Repaints the regions image when the map is a land map with automatic regions. Answers `{ json }`, the text as written. |
| `conquest_map_file_import {id, srcPath, role}` | Copies a picked file into the folder and returns its stored name. `role` is `picture`, `heightmap` or `model`. |
| `conquest_map_file_remove {id, name}` | Deletes one file. Never `map.json`. |
| `conquest_map_export {id, dest, names}` | Writes a zip of `map.json` and the named files, in the form `conquest_map_stage` imports. `dest` matches `campaign_export`. The `zip` crate is a dev-dependency of this plugin today and moves to its dependencies. |
| `conquest_map_files_read {id, names}` | Returns the named files as data URIs, for a campaign export. |
| `conquest_map_stage_files {files}` | Writes files from data URIs into `map-staging/<token>/` and returns the same `Staged` answer as `conquest_map_stage`. |

- File types are held to `ALLOWED_EXTENSIONS` in `maps.rs`.
- An imported file gets a name no file in the folder has, so a replaced picture never shows a cached copy.
- A `.gltf` model brings its `.bin` and texture files, keeping their relative paths. A path that leaves the source folder is refused.
- `conquest_map_create` checks only the id. A new land map's manifest cannot be complete yet, because its picture is imported after the folder exists.
- `conquest_map_stage_files` runs under `coilbox_unzip::Limits::DEFAULT`, as a zip import does: `MAX_ENTRIES` of 1024 and `MAX_UNPACKED_BYTES` of 256 MB. It clears the staging folder first, as `stage` does.
- Each command needs its entry in the plugin's `build.rs` command list and its permission in `default.toml`.

On the TypeScript side, `manifestToJson(manifest)` in `src/conquest/handmade/manifest.ts` writes a `MapManifest` back to text. `parseManifest(manifestToJson(m))` must give `m` back for every field the parser keeps, including the ones the editor has no control for: battles, scenarios and blurbs.

### 5. The editor page

Route `map-editor/:id` in the conquest plugin, lazy, hidden by a new profile key `conquest.mapEditor` in the way `campaign.builder` hides the campaign builder. The key joins `HIDEABLE_NAV_IDS` in `src/profile/hidden.tsx`. Code lives in `src/conquest/mapEditor/`.

Layout:

- a header with Back, the title, the save status, and Undo and Redo. The Edit and Preview switch and Export arrive with their own issues.
- a tool rail: Select, Location, Link, Model
- the stage
- a side panel. With nothing selected it shows the map's settings and the Problems list. With something selected it shows that thing's fields.

The stage:

- a land map shows the picture with region outlines, links and markers drawn over it as SVG
- a starmap shows a dark plane with a grid
- dragging empty space pans. The wheel and two buttons zoom. A Fit button shows the whole map.

Saving follows the campaign builder. There is no Save button. Each finished change goes through `createDocumentSaver` to `conquest_map_save`. When a save settles, the editor reads the map again and redraws the regions and links from it. While a location is being dragged, the old regions stay and only the marker moves.

`readHandmadeMap` returns no document once there is one error, so it cannot draw an unfinished map. Its work moves into an exported `readHandmadeMapParts`, which returns the nodes, link kinds, touching pairs, errors and warnings whether or not there are errors. `loadHandmadeMapForEditing(id)` in `library.ts` calls it with a trace cache of one entry, because the session cache is keyed on the whole manifest text and never drops an entry.

Undo and redo use `recordEdit`, `undoEdit`, `redoEdit`, `isUndoKey` and `isRedoKey` from `src/lib/scenarioEditing/history.ts`, over whole manifests. An imported file stays in the folder through undo. When the author leaves the page, the editor removes the files it imported in that visit that the manifest no longer names.

The editor never saves a manifest the parser refuses. Before a change is applied it runs `parseManifest(manifestToJson(next))`. If that gives no manifest back, the change is dropped and the error is shown. Some mistakes come back beside a manifest: `capital-count`, `unknown-location`, `link-conflict` and the Warpath ones. Those go to the Problems list, and the controls are built so they cannot produce them.

The Problems list shows the reader's own errors and warnings, with the wording the library already uses. Choosing a problem that names a location selects it.

Keyboard:

- every marker and link is a focusable control
- arrow keys move the selected location or model by 1 map unit, or 10 with Shift
- Delete removes the selection
- the side panel has X and Y fields
- an Add button in the side panel places a location or the chosen model at the middle of the view

Map settings: title, description, picture, height image, height scale, background colour, region reach, and the towns switch. A starmap shows only title and description.

There is no sea level setting, because the format has none. Sea is wherever no region is painted.

### 6. A new map

A New map drawer asks for:

- a name. The id is a slug of it, with a number added if the id is taken.
- the game
- the kind: Land map or Starmap
- for a land map, the picture, and a height image if the author has one

`size` is set so the longer side is `TERRAIN_MAP_UNITS` map units, the size of generated land (`src/conquest/terrainGen.ts`), and the shorter side is in proportion to the picture. A starmap is `TERRAIN_MAP_UNITS` square.

A new map is valid from its first save. It has one playable faction named Player, and one location at the middle of the map that is the Player's capital.

A land map is made in four steps, because the picture's stored name and pixel size are not known until it is in the folder: create the folder, import the picture, read its size, then save the finished manifest. If a later step fails, the folder is removed.

### 7. Locations

- The Location tool places a location where the author clicks, named "Location" and a number.
- A location's id is `loc-` and the lowest unused number. Renaming never changes the id, because campaigns and saved conquests refer to it.
- Dragging a marker moves it.
- The side panel has Name, Blurb, X and Y. A star also has a Star class select with the eight looks `starTypeForSpectral` in `GalaxyView.tsx` knows. Left blank, the renderer picks the star's look from its id, as it does for generated maps.
- Deleting a location also removes every link and lane that names it. If it was a Warpath end, the whole `warpath` goes, because one end alone is an error.
- A location that is a faction's capital cannot be deleted. The author moves the capital first.
- The last location cannot be deleted.

On an imported map with painted regions, a painted province can be renamed and given a blurb, and nothing else. The Location tool adds point locations there, which the format already allows.

### 8. Links

On a land map, regions that touch are linked. The editor shows the links the reader worked out.

- Selecting a link shows its Kind. A touching pair offers Border, Crossing, Road and Blocked. A pair that does not touch offers Crossing and Road, and can be removed.
- The Link tool joins two locations: click one, then the other. A pair that does not touch becomes a crossing. A blocked pair is unblocked.
- A blocked border is drawn dashed so it can still be selected.

These write `crossings`, `roads` and `blockedBorders`. On a starmap the Link tool adds a lane and Delete removes it.

### 9. Models

- The Model tool's side panel lists the models the map uses. Add file opens a file picker for `.gltf` and `.glb`. Add from game opens `UnitPicker` and stores a `{ game }` reference.
- With a model chosen, a click on the stage places it.
- A placed model is drawn as a circle with a tick for its heading. Dragging moves it.
- The side panel has X, Y, Height, Rotation and Scale. A blank Height stands the model on the ground.

The model itself is seen in the preview.

### 10. Preview

The Preview switch swaps the stage for `GalaxyView`, wrapped as `RunMapView` wraps it, drawing the map as last saved. It loads through `loadHandmadeMap`, so the author sees what a player will see. It is not drawn while the Edit view is showing.

### 11. Factions and Warpath

A Play setup section in the side panel, for authors who want the map in Conquest or Warpath. A campaign ignores all of it.

- Factions: add, remove, name, colour, playable, aggression, AI and side, and which faction the player takes by default. Adding a faction asks for its capital in the same form.
- A location gains Owner, Capital, Difficulty and Warpath kind.
- The map gains Warpath start and goal.

Battles and scenarios on a location are not edited here. The editor keeps them as it finds them.

### 12. Getting to the editor

- The Conquest list, which already lists hand-made maps and imports them, gains New map. An imported map gains Edit and Export. The list shows a map from its manifest alone, so an unfinished map, such as a starmap with a star nothing links to, is listed as a normal card and can be reopened. Export is off while the map has an error, because the import would refuse the zip.
- The campaign builder's Map section, from issue #5929, gains New map and Edit map. New map makes the map for the campaign's game, sets it as the campaign's map and opens the editor. Back returns to the campaign.
- A bundled map and a game's map have no Edit.

A mission placed on a location that the author later deletes shows as not placed, which is milestone 120's rule for an unknown location.

Changing a map changes its fingerprint when locations, owners or links change. A challenge code made on the old version is then refused, and a saved conquest reads the new map by id. This is how an imported map behaves today when a newer zip replaces it.

### 13. Sharing

Export on the editor and on the Conquest list writes a zip. The zip holds `map.json` and the files the manifest names, with each `.gltf` model's extra files. It is the form the import already takes, and the form a game author puts under `coilbox/maps/`.

A campaign export carries its map when the map is an imported one:

- the export gains `mapFiles: { id, files }` at the top of its payload, where `files` maps each file name to a data URI, as campaign images are carried today. It cannot be called `map`, because at kind version 1 the payload is the campaign document itself, which has a `map` of its own.
- the campaign kind version does not go up. Today's reader ignores a member it does not know, so an older coilbox imports the campaign and shows the missing map notice.
- a map over the zip import limits in `coilbox_unzip::Limits::DEFAULT` is left out and named in the export's `leftOut` report, since an import would refuse it
- on import the files go through `conquest_map_stage_files` and the existing commit step. If a map with that id is installed and its fingerprint matches, the installed one is kept. If it differs, the player gets the replace or keep choice a zip import gives.
- a bundled map or a game's map is not carried. It ships beside the campaign, as milestone 120 says.
- duplicating a campaign keeps the same map reference and copies nothing

This replaces the line in the campaign maps design that says a hand-made map is named and not carried.

### 14. Docs

- `docs/developers/hand-made-maps.md`: the starmap form, `regions`, `lanes`, and a pointer to the editor
- a new `docs/developers/map-editor.md`: making a map, each tool, the preview, export
- `docs/developers/campaigns.md`: making a map from the campaign builder, and that an export carries it
- the hide table in `docs/developers/distribution-profile.md`, `docs/reference/routes.md`, `docs/players/conquest.md`, and the sidebar in `docs/.vitepress/config.mts`

## Testing

- Unit tests beside each module: the starmap parser and reader, the fingerprint with the golden file untouched, `manifestToJson` round trips over the sample map and a starmap, and the id and colour rules.
- Rust tests for each command: a refused bundled id, a refused file type, a `.gltf` with extra files, and the region paint checked pixel by pixel on a small picture, with and without `reach`.
- DOM tests for the editor: new map, place, move, rename, delete with its guards, link kinds, model placement, undo and redo, and a refused change.
- `transfer.test.ts` gains a campaign that carries a map.
- Each visual issue is checked on screen in a portable instance through the Tauri MCP, as `CLAUDE.md` describes.

## Issues

Each is one pull request against `main`. The order is the build order.

1. `map.json` and the reader take a starmap. Size M.
2. Write a manifest back to `map.json`, and read `regions`. Size S. Needs 1.
3. Commands to create a map, save it, and add or remove its files. Size M.
4. Paint a land map's regions from its locations on save. Size M. Needs 2 and 3.
5. Draw placed models on a starmap. Size M. Needs 1.
6. The editor page: new map, the stage, map settings, saving, undo and Problems, reached from the Conquest list. Size L. Needs 1, 2 and 3.
7. Place, move, rename and delete locations. Size M. Needs 4 and 6.
8. Edit links and lanes. Size M. Needs 7.
9. Place models. Size M. Needs 6.
10. The 3D preview. Size M. Needs 6.
11. Factions, owners and Warpath. Size M. Needs 7.
12. Export a map as a zip. Size S. Needs 3 and 6.
13. Make and edit a map from the campaign builder. Size S. Needs 6 and #5929.
14. A campaign export carries its map. Size M. Needs 12 and #5924.
15. Docs. Size S. Needs 7 to 14.

## Out of scope

- painting regions with a brush, and importing a region image through the editor
- sculpting terrain
- stars at different heights. `NodePos` allows a third number, but the editor places stars on a plane.
- editing a location's battle or scenario
- a surround
- editing a bundled map or a game's map, or copying one to edit
- publishing maps to the hub
