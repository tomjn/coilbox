# Town facades at storey scale Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give every open-town wall finish storey-scale windows and marks, and add close-range geometry, so the buildings hold up in the model package and on Recoil maps.

**Architecture:** Pattern sizes move into one shared module that the app shader (`material.ts`) and the bake (`townkit.ts`) both read. A new per-vertex `openings` attribute says whether a wall has punched or ribbon windows, set per finish by the open-town tools and overridable per livery. Part levels snap to the storey grid. Close-only geometry goes in `buildingDetail.ts`.

**Tech Stack:** TypeScript, three.js, GLSL in template strings, vitest (`bun run test` for `src/`, `scripts/town-models/vitest.config.ts` for the bake).

**Spec:** `docs/superpowers/specs/2026-12-10-town-facade-scale-design.md`

## Global Constraints

- 1 world unit = 512 elmos. `STOREY` = 48 elmos.
- Every pattern cell is at least 8 elmos and every line at least 2 elmos. Sizes are even elmos.
- No pattern size is a numeric literal in `material.ts` or `townkit.ts`. Both read `facade.ts`.
- Outposts, fillers, street furniture and ruins draw exactly as today. Kind 0 masonry is unchanged.
- Geometry added in `buildingDetail.ts` is `"close"` detail only.
- Persepolis is not rebuilt. The package is rebaked once at the end.
- Run commands for the bake from `scripts/town-models/`. Bake outputs go to `docs/reports/town-models/`.
- Never commit into `~/dev/coilbox-town-assets` without asking the owner. It is published.

## Review Focus

1. Angled faces (chamfers at 45 degrees): windows must be measured along the face, as `paneAt` does, not along x or z, or they stretch. Owned by Task 5.
2. Pale liveries (`WHITE` tint 1.12) with the wall brightened to keep the average: the wall between windows must not clip to white. Owned by Task 5.
3. A thin plate sitting on a part whose top snaps to the storey grid must still touch it, and no part may turn inside out. Owned by Task 3.
4. Merged town geometry in the app: every geometry drawn with `landmarkMaterial` must carry `openings`, or `mergeGeometries` throws. Owned by Task 4.
5. Models whose atlas drops below 512 texels a unit: windows must stay at least 8 texels wide. Owned by Task 7.

---

### Task 1: Shared pattern sizes

**Files:**
- Create: `src/conquest/galaxy3d/landmarks/facade.ts`
- Modify: `src/conquest/galaxy3d/landmarks/material.ts:51-70` and every size literal in `FRAGMENT`
- Modify: `scripts/town-models/townkit.ts:285-290`, `361`, and every size literal in `pattern` and `relief`
- Modify: `src/conquest/galaxy3d/towns3d/buildingDetail.ts:27-29` (import `ELMO` and `STOREY` from `facade.ts` and re-export `STOREY`)
- Test: `src/conquest/galaxy3d/landmarks/material.test.ts`

**Interfaces:**
- Produces: `ELMO = 1 / 512`, `STOREY = 48 * ELMO`, `elmos(n: number): number` (n elmos in world units), and `FACADE`, an `as const` object of sizes in elmos. In this task it holds today's sizes: `panel: [87.04, 184.32]`, `roofPanel: [158.72, 158.72]`, `ribPeriod: 56.32`, `ribGroove: 0.34`, `brick: [9.216, 3.584]`, `masonry: [66.56, 33.28]`, `plate: [46.08, 38.4]`, `pane: [8, 12]`, `seamStep: 6`, `stripe: 30.72`. These are today's world-unit literals times 512. Task 5 replaces them.

- [ ] **Step 1: Write the failing test** in `material.test.ts`

```ts
it("takes every pattern size from facade.ts", () => {
  const src = landmarkMaterial({ relief: true }).fragmentShader;
  for (const n of [elmos(FACADE.pane[0]), elmos(FACADE.pane[1]), elmos(FACADE.ribPeriod), elmos(FACADE.panel[0]), elmos(FACADE.panel[1]), elmos(FACADE.plate[0])])
    expect(src).toContain(n.toFixed(5));
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `bunx vitest run src/conquest/galaxy3d/landmarks/material.test.ts`
Expected: FAIL, the shader still has its own literals, such as `0.035` for the pane width.

- [ ] **Step 3: Write `facade.ts`, then make `material.ts` and `townkit.ts` read it**

Interpolate every size into the GLSL with `.toFixed(5)`. The shader pane becomes 8 x 12 elmos, the bake's. Keep `TOWN_PANE` and `OUTPOST_PANE` in `townkit.ts` as names, built from `FACADE` and `STOREY`.

- [ ] **Step 4: Run the test and see it pass**

Run: `bunx vitest run src/conquest/galaxy3d/landmarks/`
Expected: PASS.

- [ ] **Step 5: Check the bake did not change**

Run from `scripts/town-models/`: `ONLY=tower BAKE=1 bunx vitest run bake.test.ts --testTimeout=0`, then `ONLY=tower REF=$HOME/dev/coilbox-town-assets bunx vitest run compare.test.ts`
Expected: PASS, with no `differs` lines in `docs/reports/town-models/out/compare.txt`. If the clone was baked from older code, first bake `ONLY=tower` on `origin/main` into a second folder and compare against that instead.

- [ ] **Step 6: Commit**

```bash
git add src/conquest/galaxy3d/landmarks/facade.ts src/conquest/galaxy3d/landmarks/material.ts src/conquest/galaxy3d/landmarks/material.test.ts scripts/town-models/townkit.ts src/conquest/galaxy3d/towns3d/buildingDetail.ts
git commit -m "Take the town pattern sizes from one module"
```

### Task 2: Charts on whole texels

**Files:**
- Modify: `scripts/town-models/townkit.ts:182-244` (`unwrap`)
- Test: create `scripts/town-models/unwrap.test.ts`

**Interfaces:**
- Consumes: `unwrap(g, maxSide?, minSide?): Unwrap` as today.
- Produces: the same `Unwrap`. Charts are placed so that, at an unreduced density, a world coordinate that is a whole number of texels lands on a whole atlas position.

- [ ] **Step 1: Write the failing test**

```ts
test("a wall's storey lines land on texel edges", () => {
  // A box from x 0.013 to 0.213, so its chart does not start on a texel.
  const g = built((b) => b.add(box(0.2, 0.5, 0.2), [200, 200, 200], at(0.113, 0, 0.1)));
  const u = unwrap(g);
  // For each vertex, uv minus its projected world coordinate times density is a whole number.
  // Assert that for every vertex of every +z-facing triangle.
});
```

Write the loop that reads `u.uv` and the vertex positions for faces whose normal is +z, and `expect(Math.abs(frac)).toBeLessThan(1e-4)` where `frac` is the offset's distance from the nearest integer. Run it only at `u.density === DENSITY`, and assert that too.

- [ ] **Step 2: Run it and see it fail**

Run from `scripts/town-models/`: `bunx vitest run unwrap.test.ts`
Expected: FAIL on the fraction.

- [ ] **Step 3: Offset each chart by `Math.floor(c.min[d] * density)` texels rather than `c.min[d] * density`**, and size it `Math.ceil(c.max[d] * density) - Math.floor(c.min[d] * density) + 2 * PAD + 1`.

- [ ] **Step 4: Run it and see it pass**

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/town-models/townkit.ts scripts/town-models/unwrap.test.ts
git commit -m "Place each bake chart on whole texels"
```

### Task 3: Snap a model's levels to storeys

**Files:**
- Create: `src/conquest/galaxy3d/towns3d/storeys.ts`
- Modify: `src/conquest/galaxy3d/towns3d/openTown.ts:78-93` (`model().build`)
- Test: create `src/conquest/galaxy3d/towns3d/storeys.test.ts`

**Interfaces:**
- Consumes: `Placed` from `buildingDetail.ts`, `STOREY` from `facade.ts`.
- Produces: `storeyLevels(placed: readonly Placed[]): (y: number) => number`, and `snapToStoreys(placed: Placed[]): void`, which applies it to every vertex of every part in place.

The remap is piecewise linear in y. Its anchors are y = 0 and the bottom and top of each part on `wall`, `alt` or `ribs` that is at least `STOREY` tall, each moved to the nearest multiple of `STOREY`. Walk the anchors from the bottom. Drop an anchor whose target is not above the last kept target. Levels between two kept anchors are interpolated. Levels above the highest kept anchor move by that anchor's shift.

- [ ] **Step 1: Write the failing tests**

```ts
it("puts a storey-tall part's top on the storey grid", () => {
  // A wall from 0 to 0.6 * 0.375 and a thin plate from there to 0.62 * 0.375.
  const map = storeyLevels(parts);
  expect(map(0.6 * 0.375) / STOREY).toBeCloseTo(Math.round((0.6 * 0.375) / STOREY), 6);
});
it("keeps a thin plate on the part it sits on", () => {
  // The plate's bottom maps to the same y as the wall's top.
});
it("never turns a part inside out", () => {
  // For every model in OPEN_TOWN, OPEN_TOWN_TALL and OPEN_TOWN_DETAIL, after snapToStoreys, each part's max y is above its min y,
  // and the remap is increasing at 200 sample levels from 0 to the model's height.
});
it("leaves a model with no storey-tall part alone", () => {});
```

Build the parts with `column(rect(...), y0, y1)` from `parts.ts`, wrapped as `{ g, finish }`.

- [ ] **Step 2: Run them and see them fail**

Run: `bunx vitest run src/conquest/galaxy3d/towns3d/storeys.test.ts`
Expected: FAIL, the module does not exist.

- [ ] **Step 3: Implement `storeys.ts`, then change `model().build`** to collect every part into `placed` first, call `snapToStoreys(placed)`, then add each part through `t[finish]`, then call `addDetail` as now.

- [ ] **Step 4: Run them, and the town tests, and see them pass**

Run: `bunx vitest run src/conquest/galaxy3d/towns3d/`
Expected: PASS. If `layout.test.ts` or `townModelLayer.test.ts` pin a height that has moved, update the pinned value only after checking the new one is the snapped level.

- [ ] **Step 5: Commit**

```bash
git add src/conquest/galaxy3d/towns3d/storeys.ts src/conquest/galaxy3d/towns3d/storeys.test.ts src/conquest/galaxy3d/towns3d/openTown.ts
git commit -m "Snap an open-town model's levels to whole storeys"
```

### Task 4: The openings attribute

**Files:**
- Modify: `src/conquest/galaxy3d/landmarks/kit.ts` (`Paint`, `Builder.add`)
- Modify: `src/conquest/galaxy3d/towns3d/openTown.ts:44-62` (`tools`)
- Modify: `src/conquest/galaxy3d/towns3d/liveries.ts` (`Finish`, `dress`)
- Modify: `scripts/town-models/townkit.ts:28-54` (`built`)
- Modify: `src/conquest/galaxy3d/landmarks/material.ts` `VERTEX` (pass `openings` to the fragment as `vOpenings`)
- Test: `src/conquest/galaxy3d/landmarks/kit.test.ts`, `src/conquest/galaxy3d/towns3d/liveries.test.ts`

**Interfaces:**
- Produces: `export type Openings = 0 | 1 | 2` in `kit.ts` (0 none, 1 punched, 2 ribbon). `Paint.openings?: Openings`. Every geometry `Builder` makes has a float attribute `openings`, item size 1. `built()` carries it, 0 for glow. `Finish.openings?: Openings`.
- `tools()`: `wall` and `alt` are 1, `ribs` is 2, `dark`, `accent` and `green` are 0. The parts `buildingDetail.ts` adds go through the same `Tools`, so give `addDetail` a second `Tools` built with every `openings` at 0, and use it for every part `addDetail` adds.
- `dress()`: where a vertex's `openings` is above 0, not a roof, and the finish sets `openings`, it takes the finish's value.

- [ ] **Step 1: Write the failing tests**

```ts
// kit.test.ts
it("carries each part's openings, 0 when the paint has none", () => {
  const b = new Builder();
  b.add(box(1, 1, 1), [100, 100, 100], at(0, 0, 0), { openings: 2 });
  b.add(box(1, 1, 1), [100, 100, 100], at(2, 0, 0));
  const o = b.build().solid.getAttribute("openings");
  // first box's vertices 2, second's 0
});
// liveries.test.ts
it("gives a wall the livery's openings and never puts windows on plant", () => {
  // A copy with one vertex at openings 1 and one at 0, dressed with a livery whose wall has openings 2:
  // the first becomes 2, the second stays 0.
});
it("puts punched windows on an open-town wall and ribbons on its ribs, and none on its plant", () => {
  // Build model "block" at "close". Every vertex of kind 8 above the top part's roof (the plant) has openings 0;
  // the wall's side faces have 1.
});
```

- [ ] **Step 2: Run them and see them fail**

Run: `bunx vitest run src/conquest/galaxy3d/landmarks/kit.test.ts src/conquest/galaxy3d/towns3d/liveries.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement it.** Then set `openings` on the banded liveries: `banded` and `terracotta` ribs take 2. Every other finish keeps what the model built.

- [ ] **Step 4: Check every user of `landmarkMaterial` still merges**

Run: `grep -rn "landmarkMaterial\|mergeGeometries" src/conquest/galaxy3d`. For each merge of geometries drawn with `landmarkMaterial`, confirm every input comes from `Builder`, or add a 0-filled `openings` to the ones that do not.

- [ ] **Step 5: Run the galaxy tests and see them pass**

Run: `bunx vitest run src/conquest/galaxy3d/`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/conquest/galaxy3d/landmarks/kit.ts src/conquest/galaxy3d/landmarks/kit.test.ts src/conquest/galaxy3d/landmarks/material.ts src/conquest/galaxy3d/towns3d/openTown.ts src/conquest/galaxy3d/towns3d/buildingDetail.ts src/conquest/galaxy3d/towns3d/liveries.ts src/conquest/galaxy3d/towns3d/liveries.test.ts scripts/town-models/townkit.ts
git commit -m "Carry which walls have windows on every vertex"
```

### Task 5: Finishes at storey scale

**Files:**
- Modify: `src/conquest/galaxy3d/landmarks/facade.ts` (new sizes)
- Modify: `src/conquest/galaxy3d/landmarks/material.ts` `FRAGMENT` (`relief`, the pattern branches, a window term)
- Modify: `scripts/town-models/townkit.ts` (`pattern`, `relief`, `windowLit`, `paneAt`, `material`, and their callers in `bakeShape` and `bakeNormals`)
- Test: create `scripts/town-models/facade.test.ts`, and `material.test.ts`

**Interfaces:**
- Consumes: `vOpenings` and the `openings` attribute from Task 4. `FACADE` from Task 1.
- Produces: `FACADE` with the spec's sizes: `panel: [32, 48]`, `punched: { w: 20, h: 24, sill: 14 }`, `ribbon: { period: 48, spandrel: 28, mullion: 16 }`, `ribs: { period: 48, spandrel: 28, flute: 8 }`, `brick: { bay: 24, opening: [12, 22], lintel: 4, sill: 2, course: [10, 4], floorCourse: 4 }`, `pane: [8, 12]`, `paneRows: 4`, `plate: [24, 48]`, `roofPanel: [158.72, 158.72]`, `storefront: { mullion: 16, plinth: 4 }`, `joint: 2`, with `seamStep`, `stripe` and `masonry` unchanged. Also `PUNCHED_COVER = 20 * 24 / (32 * 48)` and `RIBBON_COVER = 20 / 48`, computed from `FACADE`, and `WINDOW_SHADE`, the shade a window multiplies its wall by. `WINDOW_SHADE` starts at 0.35 as a guess, and Step 6 tunes it.
- `pattern`, `relief` and `windowLit` in `townkit.ts` gain an `openings: number` parameter after `kind`, and are exported for the test.

Rules both ports follow:

- Windows on a non-glass wall are measured along the face, as `paneAt` does, and only on faces with `abs(n.y) < 0.2`.
- The storefront is any side face with `openings > 0` and model `y < STOREY`: glazing with a mullion every 16 and a 4-elmo plinth. It replaces the finish's own pattern there.
- Wall texels between windows are brightened by `(1 - cover * WINDOW_SHADE) / (1 - cover)`, and window texels take `WINDOW_SHADE`, so a module's average shade is 1. When the fade takes the pattern away, the shade goes to 1, which is the same average.
- Glass: 4 pane rows a storey. Row 0 of each storey is a spandrel, darker, and never lit. Rows 1 to 3 light together, in the existing runs of three panes along a floor.
- `windowLit` lights punched, ribbon and storefront windows in the same runs.
- `material()` gives a window texel on a non-glass wall glass's values.
- In the shader, a window texel takes glass's sky term scaled by the pattern's fade, so it is gone at conquest-map zoom.

- [ ] **Step 1: Write the failing tests** in `facade.test.ts`

```ts
for (const [name, kind, openings] of [["punched", 8, 1], ["ribbon", 8, 2], ["ribs", 6, 2], ["brick", 1, 1], ["glass", 3, 1]] as const)
  test(`${name} averages to 1 over a storey`, () => {
    // Sample pattern(kind, openings, p, n, step=1/4096, false) on a +z wall face over 96 by 96 elmos,
    // from y = STOREY so the storefront is not in it, on a 1-elmo grid. expect(mean).toBeCloseTo(1, 1).
  });
test("a window on a 45 degree face is as wide as on a square one", () => {
  // Count window texels across one module on n = (1, 0, 1)/sqrt2 and on n = (0, 0, 1); equal within one sample.
});
test("the ground storey is a storefront and the next is not", () => {});
test("the lowest pane row of each glass storey never lights", () => {
  // windowLit(3, 1, p, n, step, false) is 0 for every p with y in [k * STOREY, k * STOREY + 12 elmos).
});
test("glass shows four pane rows to a storey", () => {});
test("an outpost draws as before", () => {
  // pattern for kinds 3, 11, 12 with outpost true at 50 sample points equals a copy of today's values,
  // recorded before this task's change into a fixture by running the old pattern once.
});
```

In `material.test.ts`, update the Task 1 test for the new shape of `FACADE`: `ribPeriod` and `ribGroove` become `ribs`, and `brick` becomes an object. Add the new entries to it.

- [ ] **Step 2: Run them and see them fail**

Run from `scripts/town-models/`: `bunx vitest run facade.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the bake's port in `townkit.ts`.**

- [ ] **Step 4: Run them and see them pass.**

- [ ] **Step 5: Port the same rules into `material.ts`**, then run `bunx vitest run src/conquest/galaxy3d/landmarks/`. Expected: PASS.

- [ ] **Step 6: Tune on three models**

Run: `ONLY=tower BAKE=1 bunx vitest run bake.test.ts --testTimeout=0`, then the same for `fins` and `plaza`. Look at their `previews/` for `desert-pale`, `desert-banded`, `desert-ribbed-dark`, `temperate-red-brick`, `desert-blue-glass` and `ice-strip-glass`, beside the same files in `~/dev/coilbox-town-assets`. Check that pale walls between windows are not clipped white. Adjust `WINDOW_SHADE` and the sizes, but keep every size at or above the Global Constraints minimums. Show the owner the previews before Task 6.

- [ ] **Step 7: Commit**

```bash
git add src/conquest/galaxy3d/landmarks/facade.ts src/conquest/galaxy3d/landmarks/material.ts src/conquest/galaxy3d/landmarks/material.test.ts scripts/town-models/townkit.ts scripts/town-models/facade.test.ts
git commit -m "Draw town walls at storey scale, with windows"
```

### Task 6: Close geometry

**Files:**
- Modify: `src/conquest/galaxy3d/towns3d/buildingDetail.ts` (`addDetail`, `bands`, new `canopies`, `entrance`, `piers`)
- Test: create `src/conquest/galaxy3d/towns3d/buildingDetail.test.ts`

**Interfaces:**
- Consumes: `slice`, `offset`, `rim`, `inside` and `area`, already in `buildingDetail.ts`. `STOREY` and `elmos` from `facade.ts`.
- Produces: nothing other files call.

Sizes in elmos. These are design values from the spec, except where marked as a starting value to tune:
- Canopy: `CANOPY_PROUD = 6`, `CANOPY_THICK = 4`, its underside at `STOREY`, on the faces of any `wall`, `alt` or `ribs` part with `min` at 0, along edges at least `2 * STOREY` long. Built as `bands()` builds a ring, with a predicate that also checks edge length.
- Entrance: on the longest ground edge of the largest ground part, a dark plate 16 wide, 32 tall and 1 proud in `t.dark`, under a canopy 24 wide, 12 proud and 3 thick. The 16, 32, 24 and 3 are starting values.
- Piers: on `ribs` parts, along each straight face at least 32 long, a box 4 wide and 3 proud every 32, from the part's bottom to its top. Skip a face that leans, with the same test `bands()` uses.
- Bands: `BAND_HEIGHT` 6, `BAND_PROUD` 3, at each storey line as now. Delete them if Step 5 shows them fighting the windows.

- [ ] **Step 1: Write the failing tests**

```ts
it("hangs a canopy at the first floor of a close building and not a town one", () => {
  // Build "block" at "close" and at "town". Close has vertices with y within 1e-6 of STOREY + CANOPY_THICK
  // outside the wall's footprint by CANOPY_PROUD elmos. Town has none outside the footprint.
});
it("gives each building one entrance", () => {});
it("stands piers on a ribbed part", () => {
  // "drum" at close: count the boxes outside the ribbed part's slice at mid height.
});
it("adds no triangles at town detail", () => {
  // The triangle count at "town" for every model in OPEN_TOWN, OPEN_TOWN_TALL and OPEN_TOWN_DETAIL equals the count before this task, pinned in the test.
});
```

- [ ] **Step 2: Run them and see them fail**

Run: `bunx vitest run src/conquest/galaxy3d/towns3d/buildingDetail.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement canopies, the entrance and piers, and resize bands.**

- [ ] **Step 4: Run the town tests and see them pass**

Run: `bunx vitest run src/conquest/galaxy3d/towns3d/`
Expected: PASS.

- [ ] **Step 5: Check the triangle cost and the look**

Run from `scripts/town-models/`: `bunx vitest run tris.test.ts zfight.test.ts`. Read `tris.txt` and `zfight-report.txt` in `docs/reports/town-models/`. The `close` total was 54,266 before this work. Record the new total for the PR. Fix any new coplanar overlaps the report lists. Rebake `tower`, `fins` and `plaza` as in Task 5 Step 6, and look at them.

- [ ] **Step 6: Commit**

```bash
git add src/conquest/galaxy3d/towns3d/buildingDetail.ts src/conquest/galaxy3d/towns3d/buildingDetail.test.ts
git commit -m "Give close town buildings canopies, an entrance and piers"
```

### Task 7: Full rebake, app check and PR

**Files:**
- No source changes, unless a check fails.

- [ ] **Step 1: Bake the whole package to a scratch folder**

Run from `scripts/town-models/`: `./bake-package.sh` (writes `docs/reports/town-models/out/coilbox-town-models/`). It runs in the background and needs the GPU.
Expected: completes. If the GPU returns unwritten passes, rerun with `SHARDS=2`.

- [ ] **Step 2: Check density**

Read the `density=` plan lines in the bake log. For every model below 512, check that `elmos(FACADE.punched.w) * density >= 8`. Any model that fails goes in the PR as a known limit.

- [ ] **Step 3: Look at the worst offenders**

`tower/desert-pale`, `supertall/temperate-charcoal`, `wall/temperate-banded`, `fins/desert-slate`, `fins/desert-banded`, `block/temperate-red-brick`, `slab/temperate-ribbed-pale`, `plaza/ice-strip-glass`. No blank wall taller than a storey should remain. Copy the before and after pairs into a gallery folder under `docs/reports/town-models/` for the PR.

- [ ] **Step 4: Check the conquest map in the app**

Start your own portable instance as `CLAUDE.md` describes. Use your own Tauri MCP socket, seed the profile, and turn off auto-connect and the hub uploads. Screenshot an open town at the usual zoom and at the closest zoom, before (on `origin/main`) and after. The colour at the usual zoom should match, and there should be no shimmer at the closest zoom.

- [ ] **Step 5: Run the full check suite**

Run: `bun run check`
Expected: all eight commands pass. Read `check-output/` for any that fail.

- [ ] **Step 6: Open the PR** through the `file-pr` skill, with the gallery and the triangle totals. Ask the owner before committing the rebake into `~/dev/coilbox-town-assets`.
