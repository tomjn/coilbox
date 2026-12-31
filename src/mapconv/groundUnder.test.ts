import { expect, it } from "vitest";
import { type PaintSquares, protectedAs, withPaint } from "./groundPaint";
import { groundUnder } from "./groundUnder";
import type { Footprint } from "./turnedFeatures";

const MAP = { width: 1024, height: 1024 };
const type = (name: string, footprintX: number, footprintZ: number) =>
  [name, { name, footprintX, footprintZ, blocking: true }] as const;
const TYPES = new Map<string, Footprint>([
  type("hall", 8, 2),
  type("hut", 1, 1),
]);
/** The first and the last column and row of the squares of 16 elmos that are protected. */
function boundsOf(squares: PaintSquares) {
  const found: [number, number][] = [];
  for (const [key, square] of squares) {
    const [column, row] = key.split(",").map(Number);
    square.forEach((value, at) => {
      if (value === 255)
        found.push([
          column * 32 + ((at % 128) >> 2),
          row * 32 + (Math.floor(at / 128) >> 2),
        ]);
    });
  }
  const [xs, zs] = [found.map(([x]) => x), found.map(([, z]) => z)];
  return [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
}
const under = (features: object[], before: PaintSquares = new Map()) => {
  const list = features.map((f) => ({
    ...{ name: "Hall", x: 512, z: 512, rot: 0 },
    ...f,
  }));
  const { moves, unknown } = groundUnder(list, TYPES, MAP, before);
  const after = moves
    ? withPaint(protectedAs(before), moves).squares
    : undefined;
  return { after, unknown };
};
const bounds = (features: object[]) =>
  boundsOf(under(features).after ?? new Map());

it("takes the footprint with 16 elmos round it", () => {
  // 128 by 32 elmos, so 160 by 64.
  expect(bounds([{}])).toEqual([27, 36, 30, 33]);
  expect(bounds([{ name: "hut", x: 520, z: 520 }])).toEqual([31, 33, 31, 33]);
});

it("turns with the feature", () => {
  expect(bounds([{ rot: 90 }])).toEqual([30, 33, 27, 36]);
  expect(bounds([{ rot: -180 }])).toEqual([27, 36, 30, 33]);
  // Facing between south and east, the west end of a long one is to the south.
  const { after } = under([{ rot: 45 }]);
  const at = (x: number, z: number) =>
    after?.get(`${x >> 9},${z >> 9}`)?.[
      ((z % 512) >> 2) * 128 + ((x % 512) >> 2)
    ] ?? 0;
  expect([at(470, 554), at(554, 470)]).toEqual([255, 255]);
  expect([at(470, 470), at(554, 554)]).toEqual([0, 0]);
});

it("says which have no size, and takes a vent as one square", () => {
  const both = under([{ name: "hut" }, { name: "Ruin" }, { name: "ruin2" }]);
  expect(both.unknown).toEqual(["Ruin", "ruin2"]);
  expect(both.after?.size).toBeGreaterThan(0);
  expect(under([{ name: "ruin" }]).after).toBeUndefined();
  expect(under([{ name: "geovent" }]).unknown).toEqual([]);
});

it("is no stroke where all of it is protected, and keeps to the map", () => {
  const { after } = under([{}]);
  expect(under([{}], after).after).toBeUndefined();
  expect(bounds([{ name: "hut", x: 4, z: 1020 }])).toEqual([0, 1, 62, 63]);
});
