import { expect, test } from "vitest";
import { townPalette } from "../../src/conquest/galaxy3d/landmarks/palettes";
import { BUILDINGS } from "../../src/conquest/galaxy3d/towns3d/buildings";
import {
  footprint,
  OPEN_GRID,
  OUTPOST_GRID,
} from "../../src/conquest/galaxy3d/towns3d/layout";
import {
  OUTPOST_COLOURWAYS,
  outpostPaint,
} from "../../src/conquest/galaxy3d/towns3d/outpostColourways";
import { OUTPOSTS } from "../../src/conquest/galaxy3d/towns3d/outposts";
import { packageWindowsKey, windowsKey } from "./bake-keys";
import { lampModel, postsAlong, rowModel } from "./furniture";
import { built } from "./townkit";

test("an edit to the window code rebakes no outpost or street furniture", () => {
  const [c] = OUTPOST_COLOURWAYS.red;
  for (const m of OUTPOSTS) {
    const [w, d] = footprint(m, OUTPOST_GRID);
    const g = built((b) => m.build(b, w, d, outpostPaint("red", c)));
    expect(windowsKey([g], true), m.id).toBe("");
    expect(packageWindowsKey([g], true), m.id).toBe("");
  }
  const furniture = [
    lampModel(1, 0),
    rowModel(
      { alongX: true, len: 256, style: "bollards", yellow: false },
      postsAlong(256, false),
    ),
  ];
  expect(windowsKey(furniture, false)).toBe("");
  expect(packageWindowsKey(furniture, false)).toBe("");
});

test("open town buildings with windows key on the window code", () => {
  const keyed = BUILDINGS.filter((m) => {
    const [w, d] = footprint(m, OPEN_GRID);
    const g = built((b) => m.build(b, w, d, townPalette("temperate"), "close"));
    expect(packageWindowsKey([g], false) !== "").toBe(
      windowsKey([g], false) !== "",
    );
    return windowsKey([g], false) !== "";
  }).map((m) => m.id);
  expect(keyed).toContain("supertall");
  expect(keyed).toContain("tower");
});
