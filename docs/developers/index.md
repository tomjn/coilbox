# Game developer guides

Guides for people who make a game, a campaign, a map or a unit, and want coilbox to carry it to players. Apart from Translate coilbox and Write on-screen text, these are not guides to working on coilbox itself.

Most of the tools here are hidden until you turn them on under Tools in Settings > General. Each set of tools has its own switch.

## Ship coilbox with your game

- [Package coilbox with your game](distributing.md). Lay out one zip per operating system with the engine, the game and maps inside, so a player unzips it and plays.
- [Distribution profiles](distribution-profile.md). The `profile.json` file that rebrands and narrows coilbox for your game without rebuilding it. Every field is listed, with examples.
- [Branding catalog](branding-catalog.md). Give your game its art, links and names for every coilbox user, including those who did not get a copy you packaged.
- [Map packs](map-packs.md). Offer a named list of maps as one download.

## Skins

- [Make a skin](skins.md). Change how Coilbox looks with colours, CSS, a title screen and scripted panels, then publish it on GitHub and list it on the hub.

## Campaigns and missions

- [Campaigns](campaigns.md). Put skirmish missions in order, with briefings, media and unit restrictions, then export or bundle them.
- [Scenarios](scenarios.md). Author what happens inside the game: where units start, triggers, objectives and dialogue.
- [Mission runtime](mission-runtime.md). What a game adds to its archive so it can play scenarios, and how the runtime is tested.
- [Make a tutorial campaign](teaching-your-game.md). Go from writing lessons to a new player being offered the first one on the home page.

## Conquest and Warpath

- [Set up conquest for your game](conquest-for-your-game.md). Supply system names, factions and AI rankings, or bundle a galaxy.
- [Hand-made maps](hand-made-maps.md). Paint provinces in an image editor, describe them in `map.json`, and ship the map for Conquest and Warpath.
- [Map editor](map-editor.md). Make a land map or a starmap inside coilbox, for Conquest, Warpath or a campaign.

## Maps

- [Compile and decompile maps](mapping-tools.md). What each part of Mapping tools is for: the 3D view, its tools and layers, the settings panel, the action bar, and taking an existing map apart.
- [Make a map from start to finish](make-a-map.md). Follow one small map from a new project through metal, start boxes and features to a test match and the hub.
- [Shape and paint the ground of a map](sculpt-and-paint.md). Make the ground of a two player map in coilbox, from a blank project: hills, a lake, ramps, a road and paint.
- [Make a map of rooms](make-an-indoor-map.md). Make a small station in space for two players: draw rooms, halls and decks, add doors, and play a match on it.
- [Make your own piece for an indoor map](make-an-indoor-piece.md). Build a machine or a statue from the indoor LEGO parts and place it in a room.
- [Turn a Total Annihilation map into a Recoil map](import-ta-map.md). Start a project from a map in your own copy of Total Annihilation or TA: Kingdoms, and see what comes across and what does not.
- [Coming from PyMapConv](from-pymapconv.md). Where each PyMapConv option and helper script is in coilbox, and which have no match.

## Terrain tiles

- [Build a map from terrain tiles](map-from-tiles.md). Place squares of ready made ground on a blank map, add a coast and high ground, and play a match on it.
- [Make a tile set](make-a-tile-set.md). Cut tiles out of a map or out of ground you painted, and share them as one zip.
- [Terrain tile format](../reference/terrain-tiles.md). The files in a tile set, for writing one with a program or by hand.
- [Change the tiles that ship with coilbox](own-terrain-tiles.md). For people working on the coilbox code: change a piece of the temperate set that a script draws, or add one.

## Units

- [Unit builder](lego-builder.md). Assemble a unit from textured parts, animate it from a preset and write it into a game.
- [Change the texture sheet of the indoor LEGO library](indoor-sheet.md). For people working on the coilbox code: change a panel that a script draws, or add one.
- [Change the library of indoor and starship parts](indoor-library.md). For people working on the coilbox code: add a part that a script makes, or change one.
- [What the engine reloads in a running game](engine-reload.md). Which parts of a unit the engine can swap while a game runs, how, and what a restart costs.
- [Unit tweaks](unit-tweaks.md). Change a game's units and weapons in a project, compare them in a table, test the result and package it as a game of its own or as tweak slot lines for a lobby.
- [Convert and compile unit scripts](animation-tools.md). Turn a BOS script into a Lua unit script, compile BOS to COB, and read a COB file back as source.

## Replays

- [Replay rewind for your game](replay-rewind.md). Write an adapter that switches off what fights a recording, bundle it in your archive, and read what the player logs.

## Old games

- [Compatibility mode fixes](compatibility-mode.md). What the generated game does to an old game, why a fix never changes once it ships, and how to add one.

## Widgets

- [Updatable widgets](updatable-widgets.md). Add an `@updateURL` line to a widget for any Recoil game, so players who have it are offered each new version.

## Tools

- [Browse archives and run Lua](archives.md). Look inside any game or map archive, save a file out of it, and run Lua with the archive loaded.

## Licences

- [Licences of what ships](licences.md). How coilbox lists everything in it that other people made, and how to add an entry when a check says one is missing.

## Words on screen

- [Translate coilbox](translating-coilbox.md). Where each language's catalog is, how to edit and check it, how to add a language, and which words stay in English.
- [Write on-screen text](on-screen-text.md). The rules for the words coilbox shows, starting with which of its two readers a sentence is for.

The [reference](../reference/index.md) section has the route list a profile points at and the file formats these tools read and write.
