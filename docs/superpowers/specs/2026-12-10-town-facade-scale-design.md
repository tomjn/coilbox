# Town facades at storey scale

## Goal

The open-town buildings read as simplistic up close. Their non-glass walls are blank, and their patterns are sized for the conquest map, where a lot is about 10 pixels wide. On Persepolis and in the model package they are seen much closer, so every wall finish needs marks at the scale of a storey, and the buildings need some close-range geometry.

Success means:

- every wall finish on every open-town model shows storeys and windows at 48 elmos a storey
- glass towers and concrete towers of the same height show the same number of floors
- the conquest map looks as it does today at its usual zoom, with no new shimmer
- the `tower`, `fins`, `plaza`, `wall`, `supertall` and `block` previews no longer show any blank wall taller than a storey

Outposts, fillers and street furniture are out of scope. Their previews already hold up.

## Scale

One world unit is 512 elmos. `STOREY` is 48 elmos (`buildingDetail.ts:29`). Persepolis bakes at 256 texels a unit, so 2 elmos a texel and 24 texels a storey. The package bakes at 512 a unit unless a model's atlas forces it lower.

The bake fades a pattern by `1 - 1.6 * texel / cell`. So every cell is at least 8 elmos, which keeps 0.6 of its contrast on Persepolis, and every line is at least 2 elmos. Sizes below are in even elmos so they land on Persepolis texels.

Today's sizes, for comparison: cast panels 87 x 184, rib period 56, brick 9.2 x 3.6, plate 46 x 38, bake glass pane 8 x 12 with a lit floor every 2 rows (a 24-elmo floor), shader glass pane 18 x 26.

## Design

### 1. One source for pattern sizes

A new module, `src/conquest/galaxy3d/landmarks/facade.ts`, holds every pattern size in elmos, with `STOREY`, and converts them to world units. `material.ts` writes them into the GLSL from it, and `townkit.ts` reads them from it. No pattern size stays as a literal in either file. A test checks the fragment shader's source holds each size from `facade.ts`, and the bake imports them, so a size changed in one place changes in both.

The shader pane size moves from 18 x 26 to the bake's 8 x 12.

### 2. Storey grid

- Parts on an open-town model's `wall`, `alt` and `ribs` finishes that are at least a storey tall have their bottom and top snapped to the nearest multiple of `STOREY`, in the wrapper in `openTown.ts` `model()` before the part is added. Thinner parts, such as plates and bands, are left alone.
- `townkit.ts` `unwrap` offsets each chart by a whole number of texels (`floor(c.min * density)`), so world-space pattern lines fall on texel edges.

### 3. Openings

`Builder` gets a per-vertex `openings` attribute, from a new `Paint.openings`, default 0:

- 0 none
- 1 punched windows
- 2 ribbon windows

The open-town `tools()` set `wall` and `alt` to 1 and `ribs` to 2. Everything `buildingDetail.ts` adds is 0, so plant rooms, parapets and units stay blank. `Finish` in `liveries.ts` gets an optional `openings`, which `dress()` applies only to vertices that already have openings, so it never puts windows on plant. Glass ignores openings. Roof faces have none.

The ground storey is a storefront on any wall face below `STOREY` in model space, whatever its openings value: tall glazing with a mullion every 16 elmos and a 4-elmo plinth. It needs no attribute, because the pattern reads model `y`.

### 4. Finishes at storey scale

| Finish | Module, wide x tall in elmos | Drawn | Relief |
|---|---|---|---|
| Cast concrete, kinds 8 and 5, punched | Panel 32 x 48, window 20 x 24 with its sill 14 up | Window, 2-elmo joints, 2-elmo shadow under the head | Window set back `RECESS_DEPTH`, joints cut `SEAM_DEPTH` |
| Cast concrete, ribbon (banded liveries) | 48 period: 28 spandrel, 20 ribbon, mullion every 16 | Ribbon, mullions | Ribbon set back |
| Ribbed, kind 6 | 48 period: 28 fluted spandrel, 20 window strip | Strip, spandrel | Vertical flutes every 8 |
| Brick, kind 1 | Bay 24, opening 12 x 22, 4-elmo lintel, 2-elmo sill, a darker 4-elmo course at each floor | Openings, lintels, floor course | Opening set back. Brick courses 10 x 4, which fade out on Persepolis |
| Glass, kind 3 | Pane 8 x 12, 4 rows a storey. The lowest row is a dark spandrel, never lit. The other three light together | Spandrel tone, frames | As now |
| Painted plate, kind 11 | Sheet 24 x 48 | 2-elmo joints | Joints |

Roof panels keep 159 elmos square. Masonry, kind 0, is only used by ruins and is unchanged.

A window on a non-glass wall is drawn as dark glass that takes a little sky, as the glass kind does. In the app it fades to its area's average shade rather than to plain, as ribs already do (`mix(duty, groove, fade)`): punched windows cover 31% of a panel and ribbons 42%. Livery tints are lifted so a building's average colour at conquest-map zoom stays as it is today, checked by comparing mean colours of the previews before and after.

`windowLit` in `townkit.ts` lights punched, ribbon and storefront windows as well as glass, in the same per-floor runs, so lit buildings keep their night look.

### 5. Close geometry

Added in `buildingDetail.ts` at `"close"` detail only, so the conquest map draws nothing new:

1. A canopy slab 6 elmos proud and 4 thick at `STOREY`, along each straight ground-storey face at least 2 storeys wide.
2. One entrance per building, on its longest ground face: a door bay drawn dark under a canopy 12 elmos proud.
3. Piers on `ribs` parts: 4 wide, 3 proud, every 32 elmos along straight faces, full height of the part.
4. Storey bands grow from 4 x 2 to 6 tall and 3 proud, and sit on the spandrel line. They are dropped if the tuning previews show them fighting the windows.

The total for the 54 models at close is 54,266 triangles today (`tris.txt`). The new total is reported in the PR, with the per-model change.

No balconies, because one geometry serves every livery, glass included. No modelled window reveals, because the baked normals show that depth for far fewer triangles.

## Testing

- Unit tests for the `openings` attribute, the `dress()` override and its rule against plant, the storey snap, and the shared sizes.
- `ONLY=` bakes of `tower`, `fins` and `plaza` during tuning, with their previews looked at against today's.
- One full package bake and a Persepolis bake once tuned. Any change to `townkit.ts` or `material.ts` rebakes every model anyway.
- The conquest map in the app, screenshotted at its usual zoom and its closest, to check the average colour holds and the windows do not shimmer.
- `tris.txt` and `dims.txt` before and after.
- The full check suite before the PR.

Persepolis gets a new version for the change. Putting the map in the engine is a windowed run, so it waits for the owner.

## Order

1. Shared sizes module, with the shader and the bake reading it. The output should not change except for the shader pane, so `compare.test.ts` checks the package bake.
2. Storey snap and texel snap.
3. `openings` attribute and livery override.
4. Finishes rescaled, windows, fade to average, lit windows. Tune on three models.
5. Close geometry.
6. Full rebake, new Persepolis version, PR.
