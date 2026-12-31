# Change the library of indoor and starship parts

The unit builder's second parts library holds walls, deck edges, doors, pipes, lamps, floor plates and the outside of ships. A script makes the parts from a table, so no part is modelled by hand. This page is for people working on the coilbox code, who want to add or change a part. The parts take their surfaces from the [indoor texture sheet](indoor-sheet.md).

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
