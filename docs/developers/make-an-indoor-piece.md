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

![A console with a dish beside it in the unit builder, and the built in consoles in the inventory below.](/screenshots/make-an-indoor-piece/01-build.jpg)

## 2. Choose the style

The library comes in four styles: Military base, Dim base, Flagship and Research outpost. Select the name of your piece at the top left and choose one under atlas. The Rooms tool has the same four.

Choose the style that your map has. The pieces that ship change with the style of the map, but one of your own keeps the style that you exported it in.

## 3. Export the model

1. Make an empty folder anywhere on your computer. Do not use your map's folder, because an export also writes files for a unit.
2. Select Export, and choose that folder under Game folder.
3. Turn off Write the unit script. Leave Also place the texture on.
4. Select Export.

The model is now in `objects3d` in that folder. Its three textures are in `unittextures`: the colours, what glows and shines, and the bumps.

## 4. Put it on the map

1. Open your map in Mapping tools and select the Features tool.
2. Select Add your own.
3. Under Model, choose the `.s3o` file from `objects3d`. Do not choose the one in the `coilbox` folder, which is the wreck of a unit. Coilbox finds the three textures and fills in the name and the height. It also turns on Glow and metal from the second texture, which Splinter Faction needs to light the piece. Leave it on.
4. Set Footprint X and Footprint Z. One is 16 elmos on the map, so a machine that is 48 by 32 has 3 and 2.
5. Leave Blocks units on for something that units should walk round. Turn Reclaimable off, or players can take it apart for metal.
6. Select Add feature.

![The settings of a piece, with its textures, the switch for glow and metal, its name and its footprint.](/screenshots/make-an-indoor-piece/02-settings.jpg)

The piece is in your hand. Click the floor of a room to place it, and drag before you let go to turn it. From now on it is in the list of features under This map, and it goes into the map when you compile.

![The console and its dish on the floor of a room, with the features of the map in the panel.](/screenshots/make-an-indoor-piece/03-placed.jpg)

To change it later, export it again. Pick it in the feature list of the Features tool, as if to place another one. Then select Edit beside Add your own, and choose the new model there.

## What a piece of your own does not have

- A part that you mirrored has its bumps lit from below in Splinter Faction, and the unit builder shows it so. Turn the part instead if you can.
- Its lamps throw no light on the floor. Put a light there yourself: select the room with the Rooms tool, then Add to the floor and Light.
- Splinter Faction lets units walk through features of a map once the match has started. The pieces that ship are protected from that, and yours are not.
- Furnish does not use it.

The people who work on coilbox can add a piece that has all of this, and that everybody gets. [Change the library of indoor and starship parts](indoor-library.md) says how.
