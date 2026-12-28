# Terrain tile format

A terrain tile is a square or oblong piece of ground, with heights and a picture, that a map can be built from. Tiles are kept in tile sets. The format is not tied to one game, so anyone can make a set.

This page is the format of the files. You need it only to write a set with a program or by hand. To make a set in coilbox, read [Make a tile set](../developers/make-a-tile-set.md). To use the tiles, read [Build a map from terrain tiles](../developers/map-from-tiles.md).

## Layout

A tile set is a folder, or a zip of one.

```
archipelago/
  tileset.json                       the set and its tiles
  caldera-caldera-c04.height.png     a tile's heights
  caldera-caldera-c04.png            the same tile's picture
  caldera-caldera-c04.distribution.png  optional, the same tile's ground detail
  marks/vent.png                     a picture drawn on the ground at a vent
  objects3d/oak_1f3a9c02.s3o         the model of a feature that no game has
  unittextures/bark_77b0e41d.png     a picture on that model
  LICENCE.txt                        optional
```

Coilbox names the files after the tile's id, as here. A set made elsewhere can use other names and folders.

- Installed sets are in `<data_dir>/mapconv/tile-sets/<set id>/`.
- A project has its own copy of each tile it uses, in `.tiles/<set id>/` in the project's folder. The copy is a tile set of its own that holds only those tiles, so the project opens on a computer without the set. Installing a newer set does not change the copy. Package leaves `.tiles` out of the map.

## Example

The numbers here are made up.

```json
{
  "version": 1,
  "id": "ta-archipelago",
  "name": "Archipelago",
  "markPictures": { "vent": "marks/vent.png" },
  "tiles": [
    {
      "id": "caldera-caldera-c04",
      "name": "caldera-c04",
      "world": "Archipelago",
      "sizeX": 512,
      "sizeZ": 512,
      "heights": "caldera-caldera-c04.height.png",
      "picture": "caldera-caldera-c04.png",
      "distribution": "caldera-caldera-c04.distribution.png",
      "baseHeight": 2,
      "lowest": -54,
      "highest": 165,
      "sea": "water",
      "paintedLight": true,
      "features": [
        {
          "name": "GeoVent",
          "x": 100,
          "z": 220,
          "rot": 0,
          "marks": [{ "picture": "vent", "x": 0, "z": 0 }]
        }
      ],
      "source": "Total Annihilation, sections/archipelago/caldera/caldera-c04.sct",
      "licence": ""
    }
  ]
}
```

## The set

| Field | Needed | What it is |
|---|---|---|
| `version` | Yes | The version of the format, a whole number. This page describes version 1. |
| `id` | Yes | Letters, digits and hyphens. It is also the name of the folder the set is installed in. |
| `name` | Yes | What the author sees. |
| `tiles` | Yes | The list of tiles. It can be empty. |
| `markPictures` | No | The pictures that marks use, by name. Each is the path of a PNG in the set. |
| `featureDefs` | No | The features on the tiles that no game has, by name. See [Features of its own](#features-of-its-own). |
| `settings` | No | What the tiles were made for. See below. |

### Settings

Tiles with a painted sea or painted light look right only under the map settings they were made for. `settings` says what those are. Coilbox writes it on the sets it makes from Total Annihilation, and on a set that you cut from a map with a painted sea. The Tiles panel offers Match map for a set that has it, which gives the map those settings.

| Field | What it is |
|---|---|
| `planet` | The world as that game's maps name it, in lower case, such as `green planet`. The light and sky follow from it. |
| `water` | The engine's water that goes with the sea in the pictures, in the form a map import gives it. `null` when no tile has ground under water. |
| `paint` | The tint and light that the water in `water` gives the seabed. `null` when `water` is. Coilbox does not read it, because Compile repaints the seabed for the water that the map has. |

## A tile

Lengths and heights are in elmos, the engine's unit of distance.

| Field | Needed | What it is |
|---|---|---|
| `id` | Yes | Letters, digits and hyphens. No two tiles in a set can have ids that differ only in letter case. |
| `name` | Yes | What the author sees. |
| `world` | Yes | The kind of land, such as Greenworld or Lava. |
| `sizeX`, `sizeZ` | Yes | The size from west to east and from north to south. Each is a multiple of 128, and they can differ. |
| `heights` | Yes | The path of the heights. |
| `picture` | Yes | The path of the picture. |
| `distribution` | No | The path of the tile's own [ground detail](#ground-detail). |
| `baseHeight` | Yes | How far the tile's base is above the engine's water, which is at 0. It is below 0 for a tile of deep sea. |
| `lowest`, `highest` | Yes | The heights that 0 and 65535 stand for, measured from the base. |
| `sea` | No | What the sea in the picture is: `water`, `acid`, `lava` or `cloud`. Leave it out when the picture shows the ground itself under the water, or when there is no sea. Compile then leaves the colours of that ground as they are, and the water changes them as it does your own ground. With Paint the sea floor on, Compile paints that ground in the colour of the map's sea, and your own ground too. A sea in the picture is never painted over. When you cut a tile from a map with a painted sea, choose None under Sea to leave it out. |
| `paintedLight` | No | `true` when sun and shadow are painted into the picture. The Tiles panel then shows a warning sign on a tile that is turned or mirrored so that the light comes from the wrong side. A mirror from north to south alone keeps the light right. |
| `group` | No | A word that tiles share when they can stand in for each other. Fill the map then mixes the tiles of the set that have the chosen tile's group, size and `baseHeight`. Give it only to tiles whose edges are all level, at one height above the base, and alike in colour, because Fill turns and mirrors them. Fill turns a tile with no group only when all its sides fit each other. |
| `features` | No | The features that belong to the tile, such as trees. |
| `source` | No | Where the tile came from, as text. Cut a tile writes the name of the map, and its author when the map names one. |
| `licence` | No | The tile's licence, as text. Cut a tile writes the licences of the tiles that show in the piece, and leaves it empty when there are none. |

A tile has no metal spots. How much metal a map has, and where, is for its author to decide.

### Base height

A tile with no other tile beside it is placed with its base at `baseHeight`. Beside other tiles, coilbox raises or lowers it so that the edges meet, as [Which tiles fit](#which-tiles-fit) says.

The base is the most common height along the tile's edges that is above the water. If no part of the edges is above the water, it is the most common height along them.

The seabed is not counted because two coasts that fit each other can have different amounts of it along their edges. They would then get different bases, and their shores would not meet.

### Heights

`heights` is a 16-bit greyscale PNG. It has one sample for each 8 elmos, plus one for the far edge, so it is `sizeX / 8 + 1` wide and `sizeZ / 8 + 1` high. A tile of 512 by 512 elmos has 65 by 65 samples.

A sample's height above the engine's water is:

```
baseHeight + lowest + sample / 65535 * (highest - lowest)
```

`highest` cannot be below `lowest`. For a flat tile they are equal, and every sample is 0.

Tiles that share one `lowest` and `highest` have equal samples where their heights are equal. Use one range for a whole set if its edges must match exactly.

Where the edges of two placed tiles do not match, coilbox blends their heights and colours across the join, unless Blend joins is off in the Tiles panel. Edges that match stay exactly as they are in the files.

### Which tiles fit

Coilbox says which tiles fit. Click an empty place on the map with the Tiles tool and no tile chosen, and the tray puts the tiles that fit there first. A join that does not fit has a line along it on the map and is counted in the problems list. Each side of 128 elmos is judged by the worse of two numbers:

| | Fits | Nearly fits |
|---|---|---|
| Largest difference in height along the side, in elmos | Up to 4 | Up to 16 |
| Mean difference in colour, of 255, in the channel that differs most | Under 15 | Under 30 |

Colour is compared 16 pixels at a time along the side, over the 8 pixels nearest to it.

A tile is judged at the height it would be placed at, which is one where every side fits the tile beside it in height. A tile keeps its `baseHeight` when there is no such height, or when the height would put any of its land under water or lift any of its seabed out. The check for water uses the heights along every line of 128 elmos, so it does not see a pond between those lines. A tile with a `sea` and any land therefore always keeps its `baseHeight`.

Where several heights fit, coilbox takes the first of these:

1. The height at which a side meets its neighbour with no gap at all.
2. The height that is as far from the tile's `baseHeight` as a neighbour of the same set is from its own. A row of coast tiles then stays at one height, although their edges differ by an elmo or two.
3. The middle of the heights that fit.

Ground from Fill the map counts only where no other tile is beside the new one, both for its height and for whether it fits. Otherwise no tile would fit beside a raised one on a filled map.

### Picture

`picture` is an 8-bit RGB PNG, with no transparency and one pixel for each elmo. It is `sizeX` by `sizeZ` pixels. Each pixel lies on the ground directly below it when the map is seen from above, so art drawn at an angle has to be straightened first.

Store the picture as it should look in the game. Two changes belong to compiling the map, and must not be made in the tile:

- Fitting the colours to the map file's compressed blocks. Each block is 4 by 4 pixels and must be fitted after all painting is done.
- Repainting the seabed to allow for the engine's tint. The tint depends on the map's water settings and on the depth.

Art from Total Annihilation is therefore stored as that game shows it, with its speckle.

### Ground detail

`distribution` says which of the four ground detail textures shows where on the tile. It is an 8-bit RGBA PNG that is not interlaced, with one pixel for each 8 elmos. It is `sizeX / 8` wide and `sizeZ / 8` high, with no extra row for the far edge. Rows go from the north and pixels from the west, for the tile as it is stored.

| Channel | Ground |
|---|---|
| Red | Rock |
| Green | Pebbles |
| Blue | Plain ground |
| Alpha | Shore |

Alpha is a weight and not transparency. An image editor can show such a picture as see-through, and one that removes the colour of see-through pixels spoils it. Coilbox makes the four add up to 255 in every pixel. A picture made elsewhere can add up to something else, and is used as it is, so less than 255 gives weaker detail.

A tile without the field gets its ground detail from the shape of the land, as the rest of the map does. A map whose author chose a Detail distribution of their own uses that instead.

### Features

A feature is written as in a project's `coilbox-map.json`. `name` is its definition name and `rot` is in degrees. `x` and `z` are its distance from the tile's north west corner. All four are needed.

A geothermal vent can have `marks`, the pictures drawn on the ground around it. In a mark, `picture` is a name in the set's `markPictures`, and `x` and `z` are the distance from the vent to the middle of the picture.

### Features of its own

A tile can have features that no game defines, such as a tree that the author of a map made. The set then holds what a map would hold for them:

- `featureDefs` in `tileset.json` has the definition of each, by name. A definition has the same keys as in a map's `features/` folder, in lower case. A value is a text, a number, `true`, `false`, or a table of those.
- `objects3d/` has the models. `object` in a definition is a path in it, and must be an `.s3o` file.
- `unittextures/` has the pictures, as `.png`, `.dds` or `.tga` files. They are the ones a model names, the ground picture in `buildinggrounddecaltype`, the one in `ta_ground`, and any in `customparams` whose path starts with `unittextures/`.

```json
"featureDefs": {
  "oak_1f3a9c02": {
    "description": "An oak",
    "object": "oak_8e21b6d4.s3o",
    "footprintx": 2,
    "footprintz": 2,
    "metal": 0,
    "energy": 250,
    "featuredead": "stump_0b77ac19"
  },
  "stump_0b77ac19": { "description": "A stump", "metal": 0 }
}
```

A feature on a tile names its definition, as it would name one of a game's. `featuredead` names the feature that it turns into when it is destroyed, in the set or in the game.

The set holds no Lua. When you place a tile, coilbox copies the definitions and files that it needs into the project's copy of the set. Compile writes them in the map's `features/`, `objects3d/` and `unittextures/`, and takes them away again when no feature on the map uses them. It never replaces a file of yours.

Coilbox ends each name with 8 digits made from the content, as in the example. The same oak in two sets is then one feature on the map, and two different oaks are two. A set made by hand can have plain names. Its features get the digits when a tile is placed.

#### Scenery from Total Annihilation

The features of a map imported from Total Annihilation or TA: Kingdoms have keys of their own in `customparams`, which start with `ta_`. The values are text. Numbers are whole numbers from 0 to 71,582,788.

| Key | What it is |
|---|---|
| `ta_model` | `solid` or `card` when each game gets the model that suits its light. The models then have one name, in `objects3d/`, `objects3d/ta_bar/` and `objects3d/ta_lit/`, and for `card` in `objects3d/ta_plain/` too. |
| `ta_burnt`, `ta_reclaimed` | The features it turns into when it has burnt and when it is reclaimed. |
| `ta_burn`, `ta_spark`, `ta_catches` | How many ticks it burns, how many seconds at most until it lights others, and the chance in 100 that another fire lights it. There are 30 ticks in a second. |
| `ta_frames`, `ta_ticks` | How many pictures its model plays, 256 at most, and the ticks each one shows. Each picture is a piece of the model, called `frame0`, `frame1` and so on, and the model can have one piece more. |
| `ta_ground` | A picture in `unittextures/` that lies on the ground under it, then its width and its length in steps of 16 elmos, such as `scar.png 3 4`. It turns with the feature. |
| `ta_flat` | Set when it is all in that picture, so the model shows only without it. |

Compile writes the gadgets that these need in `LuaGaia/Gadgets/`, and the choice of models in `mapconfig/`. They are coilbox's own and never come from the set. Compile takes them away again when no feature needs them, but not those that an import put there. A burning tree has no flames, which only an import has. A feature with another key that starts with `ta_` stays out of the map, because it can need something that coilbox does not know.

#### Sets from an older coilbox

An older coilbox leaves the models and pictures out when it installs a zip. The tiles of such a set can still be placed, but the map has none of the set's own features until you install the zip again with a newer coilbox and place the tile again.

## Fields coilbox does not know

Coilbox keeps a field it does not know when it saves a set, on the set and on each tile, feature and mark. It also keeps a `sea` it does not know and a `version` above 1. A set saved by a newer coilbox is not damaged by an older one.

## What coilbox refuses

Coilbox refuses the whole set when any part of it is wrong, and names the tile. It is less strict with a project's own copy. There, a damaged tile stops the map from compiling only while it is placed.

- A picture that is missing, is interlaced, or has the wrong size or kind.
- A size that is not a multiple of 128, or a picture of 1,073,741,824 pixels or more.
- A path that is not a file of the right kind inside the set. For a tile and a mark that is a `.png`. Paths use `/`, are relative to the set's folder, and cannot use `..`, a link that leads outside, or a name that starts with a dot.
- Two paths that differ only in letter case.
- A mark that uses a picture the set does not have.
- A definition in `featureDefs` whose name is not made of letters, digits and underscores, or that no feature on a tile leads to. A set can have 1,024 definitions.
- A model that is damaged, or that names a picture outside the set or of another kind.
- A key from [Scenery from Total Annihilation](#scenery-from-total-annihilation) with a value that is not as described there, or a `ta_frames` that is more than the pictures in the model.
- Models that take more than 67,108,864 bytes together once they are read. A vertex takes 32, an index 4 for each corner of the triangles it is drawn as, and a piece 112 and the length of its name. A model that several definitions name counts once.
- Pictures in `unittextures/` with more than 67,108,864 pixels together.

A zip can hold 1,024 files and 256 MB unpacked. Coilbox takes only `.json`, `.png`, `.txt`, `.s3o`, `.dds` and `.tga` files from it, and refuses a zip with a path that leads outside its folder. Save set as a zip writes the set's JSON, the pictures it names, the files of its own features and the text files beside `tileset.json`.
