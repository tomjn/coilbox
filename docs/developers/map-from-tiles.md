# Build a map from terrain tiles

Terrain tiles are squares of ready made ground, with a height and a picture. You place them side by side, like bricks, and they become a map. You do not paint anything, and you do not need any other program.

This guide builds one small map, Docs Shore, from an empty project to a match on it. It uses Temperate, the set of tiles that comes with coilbox. You need a game that coilbox can start, and nothing else.

Mapping tools is hidden until you turn it on. Open Settings, then General, and under Tools turn on Mapping tools.

## 1. Start a project

1. Open Mapping tools > Projects.
2. Select Start a new project.
3. Under Start from, choose Blank map.
4. Type a Map name. Under Location, pick the folder to keep the project in.
5. Leave Width and Height at 8.
6. Select Create project.

The map opens as a flat brown square in the 3D view, which is called the stage. Scroll to zoom out until you see all of it. The buttons down the left side are the tools, and the panel on the right holds the settings. Hold the pointer over a button to see its name.

## 2. Fill the ground

1. Select the Tiles tool on the left. The panel now shows the Temperate tiles.
2. Select Level ground 1.
3. Select Fill the map, at the bottom of the Tiles panel.

Grass covers the whole map. Fill the map mixes the six large level tiles and turns them, so that you do not see the same square repeated.

![The map covered in grass, with the Tiles tool on and Level ground 1 chosen in the panel.](/screenshots/map-from-tiles/01-fill.jpg)

## 3. Place a hill

Most maps give both sides the same ground, so set the symmetry first. Coilbox then copies each tile you place to the other side. If you placed some already, Make symmetric in the same section copies them too.

1. Scroll down in the panel, past the tiles and Map info. Open Symmetry and select Left to right. Leave Mirror what I place turned on. A dotted line shows the middle of the map.
2. Scroll back up to the tiles, and type hill in Search tiles.
3. Select Hill 1.
4. Move the pointer over the map. The hill follows it, and so does its copy.
5. Click near the front of the map, a little to the left of the middle.
6. Press Escape once to put the tile down. The hill you placed is now selected.

You have a map with a hill for each side, and you could already play on it.

![Two hills on the grass, one on each side of the dotted line. The panel shows the X, Z and Height of the hill that was placed.](/screenshots/map-from-tiles/02-hill.jpg)

A tile stays in your hand after you place it, so another click places another one. If you place one by mistake, select Undo at the top left. Pressing Escape a second time turns the Tiles tool off, and you select it again to go on.

## 4. Add a coast

The coast goes along the far side of the map, with the sea towards the outside.

1. Type coast in Search tiles and select Coast, straight 1. Its sea is already on the far side.
2. Click in the far left corner of the map. The copy goes in the far right corner.
3. Press Escape once, and clear Search tiles.
4. Click the grass right beside the coast tile, at the far edge of the map. A small blue square marks the place.

The panel now lists the tiles that match under Fits here. Grass from Fill the map counts as empty for this.

![A coast tile in the far corner, a blue mark on the grass beside it, and coast tiles under Fits here in the panel.](/screenshots/map-from-tiles/03-fits-here.jpg)

5. Select one of the other straight coasts. The tile shows on the map where it fits, and it is turned for you.
6. Click the blue mark to place it.

![The second coast tile shown in its place beside the first, before the click.](/screenshots/map-from-tiles/04-preview.jpg)

7. Repeat steps 3 to 6 until the coast reaches the dotted line. On this map that takes four tiles. Their copies make the other half.

While the coast is not finished, a pink line shows at its end. The sea there meets grass, which does not fit. The line goes when the next tile is in place.

## 5. Add high ground

1. Type plateau in Search tiles and select Plateau with one ramp.
2. Click between the hill and the coast, in the middle of the left half.
3. Press Escape once.

The plateau has cliffs round it and one ramp, on the side that faces you. To see where units can go, select Passable above the stage. Purple ground is too steep for the kind of unit you pick beside it. The cliffs are purple, and the ramp and the hills are not.

![The Passable layer on. The cliffs of both plateaus are purple, with a gap at each ramp.](/screenshots/map-from-tiles/05-passable.jpg)

Select Passable again to turn it off.

## 6. When tiles do not fit

A pink line marks two tiles that do not fit. Make one happen, to see what to do about it:

1. Clear Search tiles, select Level ground 1 and click an empty place near the front of the map.
2. Press Escape once. The tile you placed is now selected, and its fields are under the list of tiles.
3. Type 80 in Height and press Enter.

The tile now stands 64 elmos above the grass, with pink lines round it. An elmo is the engine's unit of length. The number beside the warning sign at the bottom also goes up. Select it for the list of problems. Coilbox counts each side that does not fit, on both halves of the map.

![A raised tile and its copy with pink lines round them, and the list of problems open. It says that 8 joins between terrain tiles do not fit.](/screenshots/map-from-tiles/06-does-not-fit.jpg)

There are two ways to mend it:

- Put the tile back. With the tile selected, select Match height, the button with two arrows that point at a line. The tile goes to the height of the ground beside it, and the lines go.
- Build a slope to it. Click the grass right beside the raised tile. The slopes and cliffs whose top meets it are under Fits here. Place them round all four sides, with corner pieces at the corners, and you have a plateau of your own shape.

For this map, select Match height, then Delete.

Some tiles nearly fit. Blend joins smooths those over, and is on from the start. Its button is the two circles beside the name of the set. It changes the ground only close to the join. It cannot hide a step as high as this one.

## 7. Add metal and start positions

The tiles have no metal and no start positions, so the map needs both.

1. Open Metal in the panel. Set Maximum metal to 1 and Extractor radius to 100. This map has those numbers, and your game may want others. If you lower only the radius, Compile refuses the spots.
2. Select the Metal tool on the left. Click the ground to place three spots near the front left corner. Add one on the plateau, and one between the plateau and the coast. Each gets a copy.
3. Select the Start boxes tool. Drag a box round the three spots in the corner.
4. Select Add start point and click inside the box, between the spots. Press Escape once to stop adding.
5. Select Use the start points as start positions. The markers 1 and 2 appear on the map.

Steps 5 and 6 of [Make a map from start to finish](make-a-map.md) say more about both.

## 8. Play it

1. Select the arrow beside Test play. Choose the Game and the AI to play Against.
2. Select Test play.

Coilbox compiles the map, installs it and starts a match. Send a tank up the ramp.

![Tanks driving up the ramp of the plateau in a match in Metal Factions, with cliffs on both sides of the ramp and the sea behind.](/screenshots/map-from-tiles/07-in-a-match.jpg)

[Make a map from start to finish](make-a-map.md) goes on from here, with the sky and sun, trees and rocks, and how to publish the map.

## Cut a tile from a map

You can make a tile from a square of any map project, such as this one or generated land.

1. With the Tiles tool on, select Cut a tile, the button with the scissors.
2. Drag a square on the map, from one corner to the other. A panel opens with the piece in 3D.
3. Type a Name. Under Tile set, choose New set and type a name for it, or pick a set you cut into before.
4. Select Save tile.

![The Cut a tile panel with a hill in it, named Rocky hill, for a new set named My tiles.](/screenshots/map-from-tiles/08-cut-a-tile.jpg)

The tile is now in the list, in its own set. To share the set, select the button with three dots beside its name, then Save set as a zip. The other person adds the zip with Add tile set, in the same menu.

## Make tiles that fit

- Keep the edges level. The Cut a tile panel says Edges level when they are. If they are not, turn on Level the edges.
- If the edges cannot be level, as on a coast, cut each tile where the ground has the same shape as at the edge of the others.
- Give all level ground in a set the same Base height.
- Turn on Light painted into the picture only if the picture has shadows in it. Coilbox then warns you when a tile is turned so that its shadows fall the wrong way.
- Keep a tile that you fill a map with plain. The eye finds anything that stands out, on every copy.

## Where to get more tiles

- Your own copy of Total Annihilation. Select the button with three dots, then Make tiles from Total Annihilation.
- A pack of terrain sections that somebody made for that game. The same panel takes one, under Terrain sections. It needs your copy of the game too.
- A zip that somebody shared. Select Add tile set.
- Any map project, with Cut a tile.

Tiles from Total Annihilation contain Cavedog's art, and so does a map made with them. So do a tile cut from an imported map, and a zip of such tiles. If you publish the map or share the zip, you share that art too.

## What you may do with coilbox's tiles

The Temperate tiles are under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). You can use, change and share them for anything, and sell what you make with them. You do not have to name coilbox. This covers the tiles. A map you make with them is yours, and you choose its licence.
