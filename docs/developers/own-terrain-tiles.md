# Change the tiles that ship with coilbox

Coilbox has a set of temperate terrain tiles of its own, for people who do not own Total Annihilation. A script draws every tile from numbers, so no picture is painted by hand. This page is for people working on the coilbox code, who want to change one of those tiles or add one. To make a set of your own, read [Make a tile set](make-a-tile-set.md). To use the tiles in a map, read [Build a map from terrain tiles](map-from-tiles.md). The files of a set are described in [Terrain tile format](../reference/terrain-tiles.md).

The set is under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/), so anybody can use the tiles for anything and share a map made of them.

## Make the set

```
bun run tiles:own
```

This writes three things to `dist/own-tiles`:

- `coilbox-temperate/`, the set as a folder
- `coilbox-temperate.zip`, which the Tiles panel can add
- `sheet.png`, a picture of every piece at half size

A development build of Coilbox shows this set in the Tiles panel, and not the one that ships. If you have added the zip as well, the one you added is used.

Give a folder after the command to write somewhere else. The same code gives the same bytes on every computer.

The script then measures the set and compares it with the hashes in `src/mapconv/ownTiles/fixtures/hashes.txt`. It fails if the set passes a limit or is not the stored one.

## Ship the set

The set that every player gets is in `src-tauri/tilesets/`. Put a new version there with:

```
bun run tiles:own --bundle
```

It copies the set only when every measurement passes and the set is the stored one. The set is 8.7 MB, and each version of it stays in the repository's history for good. So do this once, when you are finished.

`scripts/check-bundled-tiles.ts` runs at the start of each release build. It stops the build in these cases:

- the set is missing, or is not the one the script makes
- a tile has another licence than `LICENCE` in `set.ts`, or the set has no `LICENCE.txt`
- there is anything else in the folder, because only the hash of this set is stored

## Where things are

The code is in `src/mapconv/ownTiles/`.

| File | What it decides |
|---|---|
| `pieces.ts` | Which pieces there are, their names and their bare patches |
| `names.ts` | The names in the app's language. The set and the map projects store the English ones, so a new piece needs an entry here |
| `shape.ts` | The heights of each kind of piece, and where its rock, ramps, worn earth and beaches are |
| `paint.ts` | Which material each pixel is, and the colours of the materials |
| `marks.ts` | How a blade of grass, a stone and a slab are drawn |
| `field.ts` | Noise, and how it is pulled to a line that tiles share at their sides |
| `set.ts` | The licence, the files, `tileset.json` and the zip |
| `bundled.ts` | Whether the set may ship |

## Ground detail

Each tile also has a picture that says which ground detail texture shows where, described in [Terrain tile format](../reference/terrain-tiles.md#ground-detail). `distribution` in `paint.ts` makes it from the materials of the pixels.

| Material | Channel |
|---|---|
| Rock | Red, rock |
| Earth | Green, pebbles |
| Grass, dry grass | Blue, ground |
| Sand, seabed | Alpha, shore |

## Rules

- Use only add, subtract, multiply, divide and `Math.sqrt`. Functions such as `Math.sin` can give another last digit on another computer.
- The heights along a side come from `profile` in `shape.ts`, and nothing else may move them.
- A mark that crosses a side has to look the same in a tile that is turned or mirrored. The slabs there lean along the side and not across it.
- Paint no light. Tone comes from the form of a mark, or from height. A tile can then lie any way.
- Put nothing on a level tile that stands out. On a map filled with that tile the eye finds it on every copy.
- Keep the set at 64 colours or fewer. Compile keeps the speckle of a picture with few colours.

## After a change

1. Look at `sheet.png`, and at the pieces you changed at full size.
2. Put the zip on a map, with the piece beside others and turned, and look at the joins.
3. Read what the script says of the colour across the sides. It compares every pair of sides that fit, in all 8 ways. The limit is 15, and the worst pair of the set is close to it.
4. If only the hashes differ and you meant the change, store new ones with `bun run tiles:own --update --bundle`. CI fails until the set that ships is the new one.
5. Run `bun run test ownTiles`, which checks the heights of every piece and the pictures of a few, and `scripts/vitest-v8.sh`, which does the pictures under Node.
