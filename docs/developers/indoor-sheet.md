# Change the texture sheet of the indoor LEGO library

The LEGO parts for bases, starships and research outposts take their surfaces from one texture sheet. A script draws the sheet from code, so no picture is painted by hand. This page is for people working on the coilbox code, who want to change a panel of the sheet or add one. The [design](https://github.com/tomjn/coilbox/blob/main/docs/superpowers/specs/2026-12-30-indoor-tile-set-design.md) says what the pieces look like and why.

The sheet is under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).

## Make the sheet

```
bun run indoor:sheet
```

This writes the military style to `dist/indoor-sheet` and compares every panel and picture with the hashes in `src/lego/indoor/fixtures/hashes.txt`. The same code gives the same bytes on every computer.

| Option | What it does |
|---|---|
| `--update` | Stores the new hashes |
| `--bundle` | Also puts the pictures in `src-tauri/legoparts/packs/indoor/`, from where they ship, if the hashes agree |
| `--kit` | Writes all four styles to `scripts/indoor-kit/data/`, for the mockups. Name styles after it to write only those |

The pictures that ship are 9.8 MB, and each version of them stays in the repository's history for good. So use `--bundle` once, when you are finished.

## The pictures

The sheet is 1,024 elmos a side.

| File | Pixels a side | What it holds |
|---|---|---|
| `indoor-military.png` | 4,096 | Colour. Its alpha is the team colour: 255 in the panel `team` and the band of `strip-team`, 0 everywhere else |
| `indoor-normal.png` | 2,048 | The normal map, the same for every style. Green is up |
| `indoor-military-tex2.png` | 2,048 | Glow in red, metal in green, roughness in blue. 0 is a mirror and 255 is dull. Its alpha is 255. The glow is a fifth of what the panels say, at most 51, so that lamps keep their colour in Splinter Faction: see `GLOW_IN_GAMES` in `sheet.ts` |
| `indoor-military-tex2-mips.png` | 1,536 x 1,024 | The smaller copies of the second texture, in one picture |

### Smaller copies

A game draws a smaller copy of a texture on what is far away. The engine makes these copies itself from a PNG. It then loses the small bumps of the normal map, and flat metal is left that sparkles in the sun. So coilbox makes the copies of the second texture: where bumps are lost, the surface gets rougher.

In `indoor-military-tex2-mips.png` the copy of 1,024 pixels is on the left. Those of 512, 256 and so on down to 1 are below each other on its right. A game gets them only from a `.dds` file, so whatever puts the sheet into a map or a game has to write one. The colour and the normal map need no copies of their own.

## Where things are

The code is in `src/lego/indoor/`.

| File | What it holds |
|---|---|
| `panels.ts` | The panels of walls, floors, doors, machines and hulls |
| `resourcePanels.ts` | The panels of metal spots and vents, and the two in the team colour |
| `letters.ts` | Letters, digits, the arrow and the chevrons |
| `layout.json` | Where each panel is, in elmos from the top left, and which part of the sheet is free |
| `styles.json` | The colour, metal and gloss of each material in each style |
| `canvas.ts`, `field.ts` | What a panel is drawn with |
| `sheet.ts` | Makes the pictures from the height of the panels |

## Rules

- A panel never moves and never changes its size. LEGO parts hold its place, and so do units that people have saved. A test fails if one of the first 140 does.
- Draw height, and not lines. The dark of a seam and the light of an edge come from the height. A test switches the height off and fails if a seam is still darker than what is beside it.
- Use no `Math.sin`, `Math.cos`, `Math.pow` or other function of that kind, because the last digit can differ on another computer. `src/lego/portableAngles.ts` has angles that do not. `Math.sqrt`, `Math.min`, `Math.floor` and the like are safe.
- Text is single letters, digits, arrows and chevrons, so that nothing needs translation.
- A panel made with `tiled` repeats from left to right. Draw what lies on its left end on its right end too.

## Add a panel

1. Draw it in `panels.ts`, or in `resourcePanels.ts` for metal spots and vents. Letters are in `letters.ts`.
2. Give it a place at the end of the list in `layout.json`, inside the free part. Leave 4 elmos to every other panel, and use even numbers. Then take that place out of `free`.
3. Run `bun run indoor:sheet --update` and look at the pictures at full size and at an eighth of it.
4. To see it on a piece, run `bun run indoor:sheet --kit` and draw one of the mockups, as `scripts/indoor-kit/README.md` says.
5. Run `bun run indoor:sheet --bundle`, then `bun run test indoor` and `scripts/vitest-v8.sh`.
