# Point overlays

A point overlay is a named list of places on a map, for a game to use as it likes. A game with oil can read the `oil` overlay of a map and let players build derricks on its points.

The engine does nothing with an overlay. A map's points have no effect until a gadget in your game reads them. There is [an example gadget](#an-example-gadget) below that you can copy.

This page is for game developers. Mapmakers place the points with the Points tool in Mapping tools, and [Points](../developers/mapping-tools.md#points) tells them how.

## Where the files are

Each overlay is one Lua file in the map, `mapconfig/overlays/<key>.lua`. The key is the name that your game looks for, such as `oil`. Tell mapmakers which keys your game reads, and what a point's value means in each.

A map with no overlays has no such folder. An overlay with no points has no file.

## Example

```lua
-- Written by coilbox from the map project. Edits here are overwritten.
-- project=6f1c0c52-54be-4f0c-9a51-0d8f3f6f7a10 overlay=b2a7f7de-3f0b-4a55-8a39-7d1f0a4f2c11 digest=<64 hex digits>
return {
	key = "oil",
	name = "Oil",
	valueName = "Barrels",
	points = {
		{ x = 2048, z = 3072, value = 2.5, feature = "oilpatch", heading = 16384 },
		{ x = 4096, z = 1024, value = 1 },
		{ x = 5120, z = 5120 },
	},
}
```

The two comment lines are coilbox's own. It uses them to tell whether somebody has changed the file since. Your game needs neither, because `VFS.Include` gives it only the table.

## The overlay

| Field | Type | Can be missing | What it is |
|---|---|---|---|
| `key` | text | No | The same as the file's name. It starts with a letter from a to z, and has only those letters, digits and underscores. |
| `name` | text | Yes | The name that the mapmaker sees. |
| `description` | text | Yes | The mapmaker's note on what the overlay is for. |
| `valueName` | text | Yes | What the values count, such as Barrels. |
| `points` | list | No | The points. |

## A point

| Field | Type | Can be missing | What it is |
|---|---|---|---|
| `x`, `z` | number | No | The place in elmos, from the north west corner of the map. Coilbox writes whole numbers. |
| `value` | number | Yes | How much is there, or whatever else your game takes it to mean. It can be negative or have a fraction. |
| `feature` | text | Yes | The name of a feature to stand on the point. Your game or the map has to define it. |
| `heading` | number | Yes | Which way the feature faces, as the engine's 16 bit angle. 0 is south, 16384 east, -32768 north and -16384 west. It is there only with `feature`. |

A point has no height. Get it from `Spring.GetGroundHeight`.

Numbers in the engine's Lua are 32 bit floats, which keep about seven digits. A value of 16777217 becomes 16777216.

"Can be missing" is about the files that coilbox writes. A mapmaker can also write a file by hand or change one, so check every field before you use it. The example gadget does.

## Reading the files

- Give `VFS.MAP` as the mode to `VFS.DirList`, `VFS.FileExists` and `VFS.Include`. Without it the engine also looks in your game's own `mapconfig/overlays/`, and takes your file before the map's.
- `VFS.Include` raises an error for a file that is not there and for one that does not run. Call it with `pcall`, so that one bad file does not stop your gadget.
- `VFS.DirList` gives the names in small letters and sorted.

## What was tested

The example gadget was run in a match on engine 2026.11.08, in Metal Factions v2.58. The map had two overlays with seven points between them, and the game had an overlay file of its own. The match showed that:

- with `VFS.MAP`, `VFS.DirList` gives the map's two files and not the game's. It gives their names in small letters, also for a file whose name has a capital. Without a mode it gives all three.
- `VFS.Include` gives every field as it is in the file, and `nil` for one that is not there
- the features stand on the ground at each point's `x` and `z`, with its `heading`, 90 frames into the match
- a feature that two overlays name and the game does not have is reported once

It did not test a loaded save or a reload of LuaRules. What this page says about those comes from the engine's source.

[scripts/point-overlays-headless.sh](https://github.com/tomjn/coilbox/blob/main/scripts/point-overlays-headless.sh) plays the match again.

## An example gadget

Put this file in `LuaRules/Gadgets/` in your game, not in the map. It is a synced gadget, because only synced code can create features. You can use it under the MIT licence or the GNU GPL, version 2 or later.

- `overlayKeys` lists every overlay of the map.
- `loadOverlay` reads one by its key. It gives `nil` when the map does not have it.
- `gadget:Initialize` is where your game's own work goes, at the comment in capitals.
- `gadget:GameStart` creates the features, once. The engine does not call it when a player loads a `.ssf` save. After a reload of LuaRules in a running match, the gadget reads the points again and creates nothing.

If your game does not have a feature that a point names, the gadget says so once in the log and goes on.

The file is [point_overlays.lua](https://github.com/tomjn/coilbox/blob/main/lua/point-overlays/luarules/gadgets/point_overlays.lua) in the coilbox repository.

<<< ../../lua/point-overlays/luarules/gadgets/point_overlays.lua
