# Make a tile set

A tile set is a collection of terrain tiles, squares of ready made ground that people build maps from. You can make a set in coilbox, save it as one zip and give it to anybody. You do not write any code.

This page is for making tiles. To build a map with tiles that exist already, read [Build a map from terrain tiles](map-from-tiles.md).

## Choose where the ground comes from

| You have | Do this |
|---|---|
| A map project in coilbox | [Cut a tile from a map](#cut-a-tile-from-a-map) |
| Ground you painted in an image editor | [Start from your own pictures](#start-from-your-own-pictures) |
| Total Annihilation, or a pack of terrain sections for it | [Make tiles from Total Annihilation](#make-tiles-from-total-annihilation) |
| A program that writes heights and pictures | [Write the files yourself](#write-the-files-yourself) |

Mapping tools is hidden until you turn it on. Open Settings, then General, and under Tools turn on Mapping tools.

## Cut a tile from a map

You can make a tile from a square of any map project, such as generated land or a map you built.

1. Open Mapping tools > Projects, and open the project.
2. Select the Tiles tool on the left.
3. Select Cut a tile, the button with the scissors.
4. Drag on the map from one corner of the piece to the other. It snaps to squares of 128 elmos, the engine's unit of length. A panel opens with the piece in 3D.
5. Type a Name for the tile.
6. Under Tile set, choose New set and type a name for it.
7. Under World, type the kind of land, such as Temperate or Desert. Coilbox fills this in when it knows.
8. Select Save tile.

![The Cut a tile panel with a hill in it, named Rocky hill, for a new set named My tiles.](/screenshots/map-from-tiles/08-cut-a-tile.jpg)

The tile is now in the list in the Tiles panel, in its own set. Cut the next one the same way, and under Tile set pick the set you made.

If Cut a tile is greyed out, the map has no heightmap, Min height or Max height. Set them under Terrain in the panel.

[Cut a tile](mapping-tools.md#cut-a-tile) says what each field in the panel does.

## Start from your own pictures

Paint many tiles on one large picture, then cut them out of it.

1. Paint the ground as seen from straight above. One pixel is one elmo, and each side of the picture must be a multiple of 1024 pixels. A picture of 4096 by 4096 has room for 64 tiles of 512 by 512.
2. Paint a heightmap of the same ground. It is a grey picture where darker is lower and brighter is higher. A 16-bit PNG gives smoother slopes than an 8-bit one.
3. In Mapping tools > Projects, select Start a new project.
4. Under Start from, choose Image files. Pick the ground under Texture and the other picture under Heightmap.
5. Type a Map name and select Create project.
6. Open Terrain in the panel. Set Min height to the height of the darkest ground and Max height to the height of the brightest, in elmos. Below 0 is under water.
7. Cut each tile out, as in [Cut a tile from a map](#cut-a-tile-from-a-map).

Line your tiles up with the squares of 128 pixels, counted from the top left corner of the picture. Cut a tile only cuts along those lines.

## Make tiles from Total Annihilation

1. With the Tiles tool on, select the button with three dots, then Make tiles from Total Annihilation.
2. Under Game folder, pick your copy of the game.
3. Under Terrain sections, choose The game's own, or a pack that somebody made for the game.
4. Select Make tiles.

You get one set for each world. The tiles contain Cavedog's art, and so does every map made with them. If you publish the map or share a tile cut from it, you share that art too. Coilbox does not save these sets as a zip.

## Make tiles that fit together

- Keep the edges level. The Cut a tile panel says Edges level when they are. If they are not, turn on Level the edges.
- Give all level ground in a set the same Base height.
- If the edges cannot be level, as on a coast, cut each tile where the ground has the same shape as at the edge of the others.
- Keep the colours along the edges alike.
- Paint no sun or shadow, so that a tile looks right whichever way it is turned. If the picture has shadows in it, turn on Light painted into the picture. Coilbox then warns people when they turn the tile so that its shadows fall the wrong way.
- Keep a tile that people fill a map with plain. The eye finds anything that stands out, on every copy.

To test the set, start a blank map and place the tiles beside each other. A pink line marks two that do not fit. [Tiles that fit](mapping-tools.md#tiles-that-fit) says more.

## Share the set

1. In the Tiles panel, choose your set in the list at the top.
2. Select the button with three dots beside it, then Save set as a zip.
3. Send the zip to somebody.

They select the same button, then Add tile set, and pick the zip. The set is then there for all their map projects.

Share only art that you may share. A tile cut from another person's map contains that person's art.

To send a newer version, save the set again. Coilbox asks before it replaces the one they have. Maps they made already keep the tiles they were made with.

## Write the files yourself

A set is a folder with a file named `tileset.json` and two or three PNG pictures for each tile, so a script or another program can write one. [Terrain tile format](../reference/terrain-tiles.md) lists every field, the size and kind of each picture, and what coilbox refuses.

A tile can also have its own [ground detail](../reference/terrain-tiles.md#ground-detail), which says where rock, pebbles, plain ground and shore detail show. Cut a tile keeps it, from your own Detail distribution or from the tiles in the piece. To make one by hand, save an 8-bit RGBA PNG with one pixel for each 8 elmos, and name it in the tile's `distribution`. Red is rock, green pebbles, blue plain ground and alpha shore. An image editor may show such a picture as see-through, because alpha is shore and not transparency.

The format can do three things that the Cut a tile panel cannot:

- Put tiles in a `group`, so that Fill the map mixes them.
- Give a tile a `licence`, which the Tiles panel shows.
- Change or remove one tile of a set.

You do not have to start from nothing. Save a set as a zip, unpack it, change the files and zip them again. Then add the zip with Add tile set.
