import { describe, expect, it } from "vitest";
import { planTowns } from "../towns";
import { BUILDINGS } from "./buildings";
import { layoutTown, OPEN_GRID } from "./layout";
import { FULL, MODE_U, MODE_V, planStreets, slotAt } from "./streets";
import { streetTrees, TREES_A_LOT } from "./streetTrees";

const town = planTowns(
  [{ x: 3, z: -2, capital: true, roads: [0.4, 2.9] }],
  7,
)[0];
const { lots } = layoutTown(town, OPEN_GRID, BUILDINGS, {
  buildable: () => 1,
});
const streets = planStreets(lots, OPEN_GRID);
const everywhere = () => true;

/** A tree's place in the town's frame. */
const frame = (t: { x: number; z: number }) => {
  const dx = t.x - town.x;
  const dz = t.z - town.z;
  const c = Math.cos(town.axis);
  const s = Math.sin(town.axis);
  return [dx * c + dz * s, -dx * s + dz * c];
};

describe("streetTrees", () => {
  it("plants the same trees for the same town", () => {
    const a = streetTrees(town, OPEN_GRID, streets, everywhere);
    expect(a.length).toBeGreaterThan(50);
    expect(streetTrees(town, OPEN_GRID, streets, everywhere)).toEqual(a);
  });

  it("stands every tree down the middle of an avenue the town draws whole", () => {
    for (const t of streetTrees(town, OPEN_GRID, streets, everywhere)) {
      const [u, v] = frame(t);
      const su = slotAt(u, 0, OPEN_GRID, streets.count);
      const sv = slotAt(v, 1, OPEN_GRID, streets.count);
      if (!su || !sv) throw new Error("a tree past the grid");
      const cell = streets.cells[sv.slot * streets.slots[0] + su.slot];
      // In the middle of an avenue's gap, less the jitter, and drawn whole.
      const onU =
        su.gap &&
        su.width === OPEN_GRID.avenue &&
        Math.abs(su.within - su.width / 2) < 0.03 &&
        ((cell >> MODE_U) & 3) === FULL &&
        (cell & 1) !== 0;
      const onV =
        sv.gap &&
        sv.width === OPEN_GRID.avenue &&
        Math.abs(sv.within - sv.width / 2) < 0.03 &&
        ((cell >> MODE_V) & 3) === FULL &&
        (cell & 2) !== 0;
      expect(onU || onV).toBe(true);
    }
  });

  it("plants nothing where the ground is not free", () => {
    expect(streetTrees(town, OPEN_GRID, streets, () => false)).toEqual([]);
    const half = streetTrees(town, OPEN_GRID, streets, (x) => x > town.x);
    expect(half.length).toBeGreaterThan(0);
    // Less the jitter each tree is moved by.
    for (const t of half) expect(t.x).toBeGreaterThan(town.x - 0.03);
  });

  it(`plants about ${TREES_A_LOT} trees beside each lot of an avenue`, () => {
    const trees = streetTrees(town, OPEN_GRID, streets, everywhere);
    let close = 0;
    for (let a = 0; a < trees.length; a++)
      for (let b = a + 1; b < trees.length; b++)
        if (
          Math.hypot(trees[a].x - trees[b].x, trees[a].z - trees[b].z) <
          OPEN_GRID.lot / TREES_A_LOT / 2
        )
          close++;
    expect(close).toBe(0);
  });
});
