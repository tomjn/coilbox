# Make your own piece for an indoor map

You can build a machine, a statue or a wreck from LEGO parts and put it in a [map of rooms](make-an-indoor-map.md). The unit builder has a library of parts for this, called Indoor. Its parts have the same surfaces as the walls and floors that the Rooms tool makes, so your piece fits in with them.

Look at what ships first. In Mapping tools, the Features tool has a group called Indoor pieces with consoles, tanks, crates, engines and more. Those need none of the steps below.

You need two sets of tools. Open Settings, then General, and under Tools turn on Unit tools and Mapping tools.

## 1. Build the piece

1. Open unit builder > Models and select New model.
2. Under Library, choose Indoor. Then choose Blank.
3. Type a name at the top left. The export name below it becomes the name of the file.
4. Add parts from the Inventory tab along the bottom. [Build a unit](lego-builder.md#build-a-unit) says how to place, turn and resize them.
5. Select the arrow button on the left that puts the piece on the ground.

A piece that ships is the quickest start. In the inventory, choose Compound parts. Built in compound parts has the pieces of rooms and ships, such as a console. Add one, then change it.

One elmo in the builder is one elmo on the map. A wall is 57 elmos high, and a bay of it is 64 wide.

## 2. Choose the style

The library comes in four styles. Choose one under atlas, beside the export name:

| atlas | Style in the Rooms tool |
|---|---|
| coilbox-indoor | Military base |
| coilbox-indoor-flagship | Flagship |
| coilbox-indoor-research | Research outpost |
| coilbox-indoor-dim | Dim base |

Choose the style that your map has. The pieces that ship change with the style of the map, but one of your own keeps the style that you exported it in.

## 3. Export the model

1. Make an empty folder anywhere on your computer. Do not use your map's folder, because an export also writes files for a unit.
2. Select Export, and choose that folder under Game folder.
3. Turn off Write the unit script. Leave Also place the texture on.
4. Select Export.

The model is now in `objects3d` in that folder, and its texture in `unittextures`.

## 4. Put it on the map

1. Open your map in Mapping tools and select the Features tool.
2. Select Add your own.
3. Under Model, choose the `.s3o` file from `objects3d`. Do not choose the one in the `coilbox` folder, which is the wreck of a unit. Coilbox finds the texture and fills in the name and the height.
4. Set Footprint X and Footprint Z. One is 16 elmos on the map, so a machine that is 48 by 32 has 3 and 2.
5. Leave Blocks units on for something that units should walk round. Turn Reclaimable off, or players can take it apart for metal.
6. Select Add feature.

The piece is in your hand. Click the floor of a room to place it, and drag before you let go to turn it. From now on it is in the list of features under This map, and it goes into the map when you compile.

To change it later, export it again and select Edit beside Add your own.

## What a piece of your own does not have

- Its lamps do not glow and its metal does not shine as those of the pieces that ship do. An export has only the colour of the parts ([issue 7491](https://github.com/tomjn/coilbox/issues/7491)).
- Its lamps throw no light on the floor. Put a light there yourself: select the room with the Rooms tool, then Add to the floor and Light.
- Splinter Faction lets units walk through features of a map once the match has started. The pieces that ship are protected from that, and yours are not.
- Furnish does not use it.

The people who work on coilbox can add a piece that has all of this, and that everybody gets. [Change the library of indoor and starship parts](indoor-library.md) says how.
