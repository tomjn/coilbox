# Map editor

The map editor makes a map for [Conquest](../players/conquest.md), [Warpath](../players/warpath.md) or a [campaign](campaigns.md#put-a-campaign-on-a-map) inside coilbox. You place locations on a picture or on a starfield, link them, stand models on the land, and look at the result in 3D as a player will see it.

What the editor makes is a [hand-made map](hand-made-maps.md): a folder with a `map.json` and the files it names. The hand-made maps guide is the reference for that format. Read it when you need something the editor cannot do.

## Make a map

1. Open Play > Operations in the sidebar and select New operation.
2. If you are asked, choose the game and the mode, Conquest or Warpath.
3. Under Map, select Draw a map. A drawer opens.
4. Type a Name. The map's id is made from it, with a number added if another map already has that id.
5. Choose the Game the map is for.
6. Choose the Kind: Land map or Starmap.
7. For a land map, choose a Picture. It can be a PNG or a JPEG.
8. For a land map, you can also choose a Height image, which gives the map 3D terrain. It can be a PNG, a JPEG or a WebP. Without one the land is flat.
9. Select Create. The editor opens on the new map.

The back link at the top of the editor takes you to Operations with your map's card selected. A map opened from the campaign builder goes back to the builder.

A starmap needs no picture. Its stars sit on a dark plane.

The map's size in map units is set for you. A starmap is square. A land map's longer side is the same length as a generated map's, the constant `TERRAIN_MAP_UNITS` in `src/conquest/terrainGen.ts`, and its shorter side keeps the picture's shape.

Every new map starts with one faction, Player, and one location in the middle, Location 1, which is the Player's capital. So the map can be played from the moment it is made.

A campaign can make a map too. See [Make a map for a campaign](campaigns.md#make-a-map-for-a-campaign).

## The editor page

The header has the map's title and these controls, from left to right:

- Edit and Preview, which switch between the flat view you edit on and the 3D [preview](#preview)
- the save status
- Problems, which says how many [problems](#problems) the map has
- Undo and Redo
- Export, which writes the map as a zip. See [Share a map](#share-a-map).

Below the header are the tool rail on the left, the stage in the middle, and the side panel on the right.

The tool rail has four tools: Select, Location, Link and Model.

The stage shows the map from above. A land map shows its picture with each region's outline, the links and a marker for each location. A starmap shows a dark plane with a grid.

- Drag empty space to pan.
- Click the map once, then turn the mouse wheel to zoom. Until you click, the wheel scrolls the page. A trackpad pinch always zooms.
- Zoom in, Zoom out and Fit are buttons on the stage. Fit shows the whole map. A double click does the same.

The side panel shows what is selected. With nothing selected it shows Map settings and [Play setup](#play-setup).

Map settings has the map's Title and Description. A land map also has:

- Picture, with Replace. A new picture must have the same shape as the old one.
- Height image, with Add, Replace and Remove
- Height scale, how high white is on the height image, in map units. Leave it blank for the default. See [The heightmap](hand-made-maps.md#the-heightmap).
- Region reach. See [Regions](#regions).
- Towns. See [Towns](hand-made-maps.md#towns).

### Saving and undo

There is no Save button. Each change is saved as soon as you make it, and text is saved when you leave the field. The save status in the header says when a save is in progress or has failed. A failed save has a button to try again.

Undo and Redo step through every change you have made since you opened the map. The keys are Cmd+Z and Cmd+Shift+Z on a Mac, and Ctrl+Z and Ctrl+Shift+Z elsewhere.

The editor never saves a map that coilbox could not read. A change that would break the map is not made, and a message at the top of the page says why.

When you leave the editor, it deletes any picture, height image or model file you brought in during that visit that the map no longer uses.

## Locations

1. Select the Location tool.
2. Click the stage where the location goes. It is named Location and a number, and it is selected.

With the Location tool chosen, Add location in the side panel places a location in the middle of the view.

To move a location, drag its marker. You can also select it and press the arrow keys, which move it 1 map unit at a time, or 10 with Shift held. The side panel has X and Y fields for an exact position.

The side panel for a selected location has:

- Name and Blurb, which the player sees
- X and Y
- on a starmap, Star class, which sets how the star looks. Automatic picks a look from the star's id.
- Owner, Capital, Difficulty and Warpath kind. See [Play setup](#play-setup).
- Delete

Delete, or the Delete key, removes the location with every link it has. If it was the Warpath start or goal, the map's Warpath start and goal are cleared, because Warpath needs both. Some locations cannot be deleted:

- a faction's capital. Make another location the capital first.
- the last location on the map

Renaming a location keeps its id, so campaigns and saved conquests still find it.

### Regions

On a land map made in the editor, coilbox draws each location's region for you. There are no paint tools. Each part of the picture belongs to the location nearest to it, so moving a location moves the borders around it. The regions are drawn again on every save.

Region reach, in Map settings, stops a region from spreading further than that many map units from its location. Leave it blank and the regions fill the whole picture. Set it to keep regions off open sea: any part of the picture further than the reach from every location belongs to no region.

A large picture takes longer to save, because the regions are drawn again on every save.

[Automatic regions](hand-made-maps.md#automatic-regions) in the hand-made maps guide says how this is written in `map.json`.

### A map with painted regions

A map whose regions were painted in an image editor and then imported keeps them. The editor does not paint over them.

On such a map, a painted province can be renamed and given a blurb and play setup fields. It cannot be moved or deleted. The Location tool adds point locations, which have no region. Join each one to the map with the Link tool.

## Links

Players move from one location to the next along links.

On a land map, two locations whose regions touch are linked by a border without you doing anything. On a starmap nothing is linked until you add a lane.

To add a link:

1. Select the Link tool.
2. Click one location, then another.

On a starmap this adds a lane. On a land map it adds a crossing between two locations whose regions do not touch. A border that was blocked is opened again.

Press Escape to drop the first location you chose.

Select a link with the Select tool to change it. On a land map the side panel has a Kind:

| Kind | What it is | Offered when |
| --- | --- | --- |
| Border | The link between two regions that touch. | The regions touch. |
| Crossing | A link between two places that do not touch, such as the two sides of a strait. | Always. |
| Road | A link drawn as a road. | Always. |
| Blocked | No link, such as across a mountain ridge. It is drawn dashed so you can still select it. | The regions touch. |

A crossing or a road between two regions that do not touch has a Remove button. A starmap's lane has a Remove button too. The Delete key removes a lane, a crossing or a road. On a link between two regions that touch, the Delete key sets it to Blocked.

## Models

Models are scenery that stands on the map. They have no effect on play.

1. Select the Model tool. The side panel lists the models the map already uses.
2. Select Add file to bring in a `.gltf` or `.glb` file, or Add from game to pick one of the game's units.
3. Select a model in the list.
4. Click the stage where it goes. You can also select Add model, which places it in the middle of the view.

A placed model is drawn on the stage as a circle with a tick that shows which way it faces. Drag it to move it, or select it and use the arrow keys as for a location.

The side panel for a selected model has:

- X and Y
- Height, in map units above zero. Leave it blank to stand the model on the ground.
- Rotation, in degrees. Blank is 0.
- Scale. Blank is 1, where one unit of the model is one map unit.
- Delete

The stage does not show the model itself. Use the preview to see it. [Placing models](hand-made-maps.md#placing-models) in the hand-made maps guide says how the game's models are found.

## Preview

Select Preview in the header to see the map in 3D, drawn the way a player sees it. It shows the map as last saved, with its terrain and models. Select Edit to go back to the stage.

Nothing can be changed while the preview shows, so the tools, Undo and Redo are not available there.

## Play setup

Play setup is for a map meant for Conquest or Warpath. A campaign uses none of it, so a campaign map can leave it as it is.

Play setup is under Map settings and is closed until you open it. It has:

- the list of factions, each with an edit button and a remove button
- Add faction
- Default faction, the faction the player is offered first. First in the list picks the first faction the player can pick.
- Warpath start and Warpath goal

Add faction and the edit button open a form with these fields:

| Field | What it is |
| --- | --- |
| Name | The name the player sees. |
| Colour | The faction's tint on the map and its team colour in battle. |
| Capital | The location the faction starts from. It owns it. |
| The player can pick this faction | Whether the player can play as it. At least one faction must stay pickable. |
| Aggression | From 0 to 1. How often the faction attacks when the computer plays it. Leave it blank for the default. |
| AI | The skirmish AI that plays the faction. Chosen by difficulty leaves it to the conquest. |
| Side | The in-game side the faction plays. Engine default leaves it to the engine. |

AI and Side list what the game offers, so they work only when the game is installed.

Removing a faction makes every location it owned neutral. The last faction cannot be removed, and neither can the last faction the player can pick.

A selected location has these play setup fields:

- Owner, a faction or Neutral. A capital's owner cannot be changed. Make another location the capital first.
- Capital, which makes the location its owner's capital. The faction's old capital stops being one and keeps its owner.
- Difficulty, from 1 to 5. How hard a battle there is in Conquest.
- Warpath kind: Battle, Elite, Shop, Event or Reward. Chosen by the run leaves it to the run. The Warpath start and goal cannot have a kind.

A map is offered in Warpath only when it has both a Warpath start and a Warpath goal. Choose both. The map keeps neither until both are chosen.

The editor cannot set the battle map or the scenario played at a location. A map that already has them keeps them. To add them, edit `map.json` by hand. See [Battle](hand-made-maps.md#battle) and [Giving a location a scenario](hand-made-maps.md#giving-a-location-a-scenario).

## Problems

The Problems button in the header says how many problems the map has. Select it to open a list of them. Select a problem that names a location to select that location on the stage.

Most problems use the words of [Error messages](hand-made-maps.md#error-messages) in the hand-made maps guide. A location that cannot be reached, and a Warpath goal that cannot be reached from the start, are worded for the editor and tell you to use the Link tool.

A map with a problem cannot be played or exported until it is fixed. Export in the header is turned off while the map has one.

## Share a map

Export in the editor's header writes the map as a zip. On Operations, a map you made or imported has an Export button when you select its card. On a map with a problem, that button lists the problems in place of exporting.

The zip holds `map.json` and every file the map uses. It is the zip that Import on Operations takes, through Import a map zip.

A map reaches players in three ways:

- as the zip, which a player imports from Import on Operations
- bundled with a distribution
- inside a game archive

[Ship a map](hand-made-maps.md#ship-a-map) in the hand-made maps guide covers each one.

A campaign export carries its map, so a campaign on a map you made needs nothing else. See [How the map travels](campaigns.md#how-the-map-travels).

## Open a map again

On Operations, select the card of a map you made or imported. Edit map opens it in the editor. Your maps narrows the cards to these maps. In the campaign builder's Map section, Edit map opens the campaign's map.

A bundled map and a map a game carries have no Edit map button. They come from a distribution or a game and cannot be changed in coilbox.

If coilbox cannot read the map's `map.json` at all, the editor lists why and has nothing to edit. Fix the file by hand, using [Error messages](hand-made-maps.md#error-messages).

A distribution can hide the map editor with the profile id `conquest.mapEditor`. See [`hide`](distribution-profile.md#hide-string).

## What the editor cannot do

These need the files edited by hand, as the [hand-made maps guide](hand-made-maps.md) describes:

- paint regions by hand
- shape the terrain. The height image is made outside coilbox.
- set a location's battle map or scenario
- add a surround, draw the map on a globe, or give it weather
- edit a bundled map or a map a game carries

## When a map changes

A conquest in progress on the map carries on with the new version, as it does when a player imports a newer zip. A challenge code names one version of the map, so a code made before a change does not work after it, if the change is one that makes a new version. Renaming a location does not. Adding a location, changing an owner or changing a link does. Moving a location on a land map can, because its region then touches other regions. [Versions and challenge codes](hand-made-maps.md#versions-and-challenge-codes) lists which changes make a new version.

A campaign mission placed on a location you delete shows as not placed.
