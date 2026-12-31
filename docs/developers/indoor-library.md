# Change the library of indoor and starship parts

The unit builder's second parts library holds walls, deck edges, doors, pipes, lamps, floor plates and the outside of ships. A script makes the parts from a table, so no part is modelled by hand. This page is for people working on the coilbox code, who want to add or change a part. To build something from the parts and put it on a map, read [Make your own piece for an indoor map](make-an-indoor-piece.md). The parts take their surfaces from the [indoor texture sheet](indoor-sheet.md), which there is in four styles.

The library is under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).

## Make the library

```
bun run indoor:library
```

This writes `pack.json` and `parts.bin.gz` to `src-tauri/legoparts/packs/indoor/`, in the [parts pack format](../reference/lego-parts-pack.md). The same code gives the same parts on every computer.

| Option | What it does |
|---|---|
| `--kit` | Writes the pieces of the mockups, built from these parts, to `scripts/indoor-kit/data/`, and nothing else |
| `--unlock` | Accepts changes to parts that units may already use. See the rules below |

## Where things are

The code is in `scripts/indoor-library/`.

| File | What it holds |
|---|---|
| `parts.ts` | The table: every part with its id, name, category, colourway, tags, shape and panels |
| `generators.ts` | The shapes: a strip, a prism, a turned profile, a flat plane and a lump of raw metal |
| `connectors.ts` | Where parts join |
| `library.ts` | Makes the meshes, the swatches and the round panels |
| `ids.lock.json` | What units hold of each part |
| `mockup.json`, `mockup.ts` | Which parts make each piece of the mockups, and where they go |
| `pieces.ts`, `writeS3o.ts` | Make the models and definitions of the pieces |
| `holes.ts` | Finds faces that a model leaves out and a player could see |
| `examples.ts` | A wall bay, a lamp and a small building, which the tests export |

## Ids and sizes

An id is a family and its sizes in elmos: across, high, deep. `block-64x8x32-hull` is a hull block 64 across, 8 high and 32 deep. In `wall-rim-d64`, `d64` is the diagonal of a square of 64, which a wall at 45 degrees needs.

Someone who drags a side of a part gets the nearest size of the same family. So give a new part the `shape` of its family, and the same size on its other two sides.

## Rules

- Once a release has the library, a part's id, box, colourway, family and connectors can never change. Units save the id, and work out places and joins from the rest. The script and a test both stop when one of them differs from `ids.lock.json`.
- If a part turns out wrong, leave it, give it the tag `old`, and add a new part. `--unlock` is only for the time before the first release with the library.
- Name, tags, category, chamfer, panels and the shape inside the box may change at any time.
- Close every part all round, because people turn parts any way they like.
- A corner of a wall is one mitred part and the same part mirrored. Join the `+x` ends of the two. [Joins](lego-builder.md#joins) says how to do that in the builder.
- Use `portableSin` and `portableCos` from `src/lego/portableAngles.ts`. `Math.sin` can give another last digit on another computer.
- Only parts of the colourway `team` may use the panels `team` and `strip-team`.

## Add a part

1. Add it to `parts.ts`, in the family it belongs to.
2. Run `bun run indoor:library`. It adds a line to `ids.lock.json`.
3. Run `bun run test scripts/indoor-library` and `scripts/vitest-v8.sh`.
4. Look at the part on the Lego parts page, with **Library** set to Indoor.

To see parts in a whole room, run `bun scripts/indoor-library/build.ts --kit` and draw a mockup with `&library=1` in its address, as `scripts/indoor-kit/README.md` says.

## The pieces

A piece is a small assembly of these parts, such as a wall bay, a door or a console. `src/lego/indoorPieces.json` describes each one once. From that come a map feature, which is a model with a definition, and a built in compound part in the unit builder.

To change a piece:

1. Edit `src/lego/indoorPieces.json`. `src/lego/indoorPieces.ts` says what each field means.
2. Run `bun run indoor:pieces`. It writes the models and definitions to `src-tauri/indoorpieces/`. Commit them.
3. Run `bun run test scripts/indoor-library src/lego/indoor`. A test fails if the models do not match the description.

Rules for a piece:

- Never change its name once a release has it, because maps hold it.
- `at` is the middle of a part. A piece of a wall, a deck edge or a hull runs along x, with its inner side at +z. A bay starts at x = 0, and a corner has its turn there.
- `along` and `forward` say where the feature has its origin. It is in the middle of a bay and on the floor in front of the wall. The box that shots hit is in the wrong place if the origin is at one end.
- A wall, a deck edge and a hull need a corner for each turn that `src/mapconv/roomChains.ts` can name, or `src/mapconv/roomPieces.ts` puts a post there. A deck edge and a hull have none for 135 degrees.
- A `rampart` piece is for the outside of solid that faces land, and a `hull` piece for the outside that faces a drop. Units walk beside a rampart, so it reaches 25 elmos out at most. A hull reaches 44. They share one rim on top. `hull-post` is deep enough for the end of both, and stands where one goes over into the other.
- The engine and the fins have their origin on the solid, 24 inside its edge, because a feature goes to the height of the ground at its origin. The parts hang from there: the solid is 48 above the floor. The docking arm has its origin on a deck, and the dome on the solid. Give a piece like these `open`. Some games have the box that shots hit round the origin, and that of an engine would cover the roof.
- A set piece fills the middle of a room. Nothing of it is over 1 elmo where units walk, and `blocks` covers the rest, also turned by 45 degrees. A test checks both. Two tops at the same height may not lie over each other, because they flicker.
- A deck edge has a skirt that goes down to 52 under the floor, and a girder behind it down to 98, with struts, ducts and lamps. The ground under a deck falls from 2 to 26 outside its line. So put what should show in every map further out than 26, and close it from below, because over space there is no ground behind it. A strut ends at 120, however deep the drop is.
- Each part of a `label` between two commas has a text of its own in `src/mapconv/indoorNames.ts`. A test fails if one is missing.
- `hide` names the sides of a part that nobody sees in a map. The feature has no faces there. The compound part keeps them, because people can turn it round. A test looks at each piece from above and from the floor, and at a deck edge and a hull from below, and fails if a hidden side shows.
- `blocks` lists rectangles in squares of 16 elmos. Each middle is a multiple of 8, because the engine moves it there otherwise. One rectangle in the middle of the feature is its own footprint. Any others become features without a model.
- The engine cannot turn a rectangle by 45 degrees. `blocksSlanted` lists the squares that block in its place. A prop needs it unless it is round or as wide as it is deep. A test compares what a prop blocks with its shape at both angles. The engine does not turn the footprint of a unit either, so on a slant a unit needs room for its diagonal. The posts of a slanted door are 1.41 times as far apart as those of a straight one, and both let the same units through.
- The parts of a door share one origin, 32 in front of its line. A leaf goes into the floor by 56, so it is at most 54 high. A leaf hides ground that is 48 high and 40 deep, and the foot of a barrier hides ground of 16.
- The door of 320 has towers that reach 63 in front of its line and block where they stand, also on a slant. A slanted one keeps out units with a footprint of 16 or more.
- Set `open` where units can stand inside the box round a piece, such as in a doorway. In some games shots hit that box even if the feature does not block.
- To put a piece on a map, use `placedPiece`. It gives the feature in its right place and those that block beside it.

All models name the pictures `cbi_color.dds`, `cbi_other.dds` and `cbi_normal.dds`. They do not ship with the models. Compile makes them from the pictures of the style that the rooms have, in `crates/tauri-plugin-coilbox-mapconv/src/indoor_pieces.rs`, and keeps those of each style in the cache. They have the same names in every style, so a map changes its style without other models.
