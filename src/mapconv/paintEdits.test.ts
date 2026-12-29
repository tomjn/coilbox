import { describe, expect, it } from "vitest";
import type { Extension, MirrorKeep } from "./bindings";
import { PAINT_SQUARE, type PaintSquares, PLANE } from "./groundPaint";
import type { MapPoint } from "./mapDoc";
import { type KeepRule, keptBy, sidesOf } from "./mirrorPlaced";
import { copiedPaint, mirroredPaint, movedPaint } from "./paintEdits";
import { symmetryCopies } from "./placedCopies";
import { resizedBy } from "./resizePlaced";
import type { Side } from "./resizeSides";
import { mirrored, type NamedSymmetry, ringOf, SYMMETRIES } from "./symmetry";

const NONE = { west: 0, east: 0, north: 0, south: 0 };
/** The elmos of a map of so many units. */
const mapOf = (columns: number, rows: number) => ({
  width: columns * 512,
  height: rows * 512,
});
type Sides = ReturnType<typeof mapOf>;

/** Calls `each` with the place of every value of a map. */
function eachValue(map: Sides, each: (x: number, z: number) => void) {
  for (let z = 0; z < map.height / 4; z++)
    for (let x = 0; x < map.width / 4; x++) each(x, z);
}
const placeOf = (x: number, z: number) => ({
  key: `${Math.floor(x / PAINT_SQUARE)},${Math.floor(z / PAINT_SQUARE)}`,
  at: (z % PAINT_SQUARE) * PAINT_SQUARE + (x % PAINT_SQUARE),
});

/** Squares with `value` at each value of the map. Those with nothing in them are left out. */
function fill(
  map: Sides,
  planes: number,
  value: (x: number, z: number, plane: number) => number,
): PaintSquares {
  const squares = new Map<string, Uint8Array>();
  eachValue(map, (x, z) => {
    const { key, at } = placeOf(x, z);
    for (let plane = 0; plane < planes; plane++) {
      const one = value(x, z, plane);
      if (one === 0) continue;
      const square = squares.get(key) ?? new Uint8Array(planes * PLANE);
      squares.set(key, square);
      square[plane * PLANE + at] = one;
    }
  });
  return squares;
}
const valueAt = (squares: PaintSquares, x: number, z: number, plane = 0) => {
  const { key, at } = placeOf(x, z);
  return squares.get(key)?.[plane * PLANE + at] ?? 0;
};
/** Another value than at the places round it, in two planes. */
const varied = (x: number, z: number, plane: number) =>
  ((x * 31 + z * 17 + plane * 7) % 120) + 1;

/** How many values are not the same on two maps. */
function differ(a: PaintSquares, b: PaintSquares, map: Sides) {
  let count = 0;
  eachValue(map, (x, z) => {
    for (const plane of [0, 1])
      if (valueAt(a, x, z, plane) !== valueAt(b, x, z, plane)) count++;
  });
  return count;
}

describe("the paint on a map of another size", () => {
  const FROM = mapOf(3, 2);
  const before = fill(FROM, 2, varied);

  it.each<Partial<Record<Side, number>>>([
    { west: 2 },
    { east: 2 },
    { north: 2 },
    { west: -1 },
    { east: -1 },
    { south: -1 },
    { west: 1, east: -2, north: -1, south: 3 },
  ])("has its squares on the same ground and nowhere else with %o", (units) => {
    const all = { ...NONE, ...units };
    const after = movedPaint(before, resizedBy(FROM, all));
    const wanted = new Map<string, Uint8Array | undefined>();
    for (let row = 0; row < 2 + all.north + all.south; row++)
      for (let column = 0; column < 3 + all.west + all.east; column++) {
        const own = before.get(`${column - all.west},${row - all.north}`);
        if (own) wanted.set(`${column},${row}`, own);
      }
    expect([...after.keys()].sort()).toEqual([...wanted.keys()].sort());
    for (const [key, square] of after) expect(square).toBe(wanted.get(key));
  });

  it("does not come back when the ground that was cut off is added again", () => {
    const cut = movedPaint(before, resizedBy(FROM, { ...NONE, west: -1 }));
    const again = movedPaint(cut, resizedBy(mapOf(2, 2), { ...NONE, west: 1 }));
    expect(again.has("0,0")).toBe(false);
    expect(again.get("1,0")).toBe(before.get("1,0"));
  });
});

describe("the paint of a map with a copy beside it", () => {
  const SIZE = mapOf(2, 1);
  const before = fill(SIZE, 2, varied);
  const [w, h] = [256, 128];
  const run = (extension: Extension) => copiedPaint(before, extension, SIZE);

  it.each([
    ["mirrored", (x: number, z: number) => [w - 1 - x, z]],
    ["turned", (x: number, z: number) => [w - 1 - x, h - 1 - z]],
    ["repeated", (x: number, z: number) => [x, z]],
  ] as const)("is there %s, past the gap", (way, from) => {
    const map = mapOf(5, 1);
    const wanted = fill(map, 2, (x, z, plane) => {
      if (x < w) return varied(x, z, plane);
      if (x < w + 128) return 0;
      const [a, b] = from(x - w - 128, z);
      return varied(a, b, plane);
    });
    const after = run({ across: { side: "east", way, gap: 1 }, down: null });
    expect(differ(after, wanted, map)).toBe(0);
    expect(after.has("2,0")).toBe(false);
  });

  it("is in all four parts, with the map where it was", () => {
    const map = mapOf(4, 2);
    const after = run({
      across: { side: "west", way: "mirrored", gap: 0 },
      down: { side: "north", way: "mirrored", gap: 0 },
    });
    const wanted = fill(map, 2, (x, z, plane) =>
      varied(x < w ? w - 1 - x : x - w, z < h ? h - 1 - z : z - h, plane),
    );
    expect(differ(after, wanted, map)).toBe(0);
    expect(after.get("2,1")).toBe(before.get("0,0"));
  });
});

const SIDES = SYMMETRIES.flatMap((symmetry) =>
  sidesOf(symmetry).map((keep): [NamedSymmetry, MirrorKeep] => [
    symmetry,
    keep,
  ]),
);
const ruleOf = (
  symmetry: NamedSymmetry,
  keep: MirrorKeep,
  { width, height }: Sides,
): KeepRule => ({ symmetry, keep, worldWidth: width, worldHeight: height });
const sliceOf = (
  sides: number,
  slice: number,
  { width, height }: Sides,
): KeepRule => ({
  ...{ symmetry: ringOf(sides), slice },
  ...{ worldWidth: width, worldHeight: height },
});
const middle = (x: number, z: number): MapPoint => ({
  ...{ x: (x + 0.5) * 4, z: (z + 0.5) * 4 },
});
/** The place on the kept side that a value is from. */
function sourcesBy(rule: KeepRule) {
  const { symmetry, worldWidth, worldHeight } = rule;
  const copies = symmetryCopies(symmetry, worldWidth, worldHeight);
  const isKept = keptBy(rule);
  return (x: number, z: number) => {
    const p = middle(x, z);
    return [p, ...copies.map((copy) => copy.at(p))].find(isKept) ?? p;
  };
}
/** The same as {@link mirroredPaint} for copies of whole values, one after another. */
function byValue(before: PaintSquares, rule: KeepRule): PaintSquares {
  const sourceOf = sourcesBy(rule);
  const map = { width: rule.worldWidth, height: rule.worldHeight };
  return fill(map, 2, (x, z, plane) => {
    const from = sourceOf(x, z);
    return valueAt(
      before,
      Math.floor(from.x / 4),
      Math.floor(from.z / 4),
      plane,
    );
  });
}

describe("the paint made symmetric", () => {
  const MAP = mapOf(2, 2);
  const before = fill(MAP, 2, varied);

  it.each(SIDES)(
    "is that of the kept side by index, %s keeping %s",
    (symmetry, keep) => {
      const rule = ruleOf(symmetry, keep, MAP);
      const after = mirroredPaint(before, rule);
      expect(differ(after, byValue(before, rule), MAP)).toBe(0);
    },
  );

  it("works where the axis goes through a square of a map that is not square", () => {
    const map = mapOf(3, 1);
    const wide = fill(map, 2, varied);
    for (const symmetry of ["eastWest", "centre", "bothMirrors"] as const)
      for (const keep of sidesOf(symmetry)) {
        const rule = ruleOf(symmetry, keep, map);
        const after = mirroredPaint(wide, rule);
        expect(differ(after, byValue(wide, rule), map)).toBe(0);
      }
  });

  it("is by hand what a quarter turn makes of one value", () => {
    const one = fill(MAP, 2, (x, z, plane) =>
      x === 10 && z === 20 && plane === 1 ? 200 : 0,
    );
    const after = mirroredPaint(one, ruleOf("quarterTurn", "northWest", MAP));
    // Clockwise about the middle of 256 values.
    for (const [x, z] of [
      [10, 20],
      [235, 10],
      [245, 235],
      [20, 245],
    ])
      expect(valueAt(after, x, z, 1)).toBe(200);
    expect(after.size).toBe(4);
    expect(after.get("0,0")).toBe(one.get("0,0"));
  });

  it("takes away what the other side had, with a plane that then is empty", () => {
    const rule = ruleOf("eastWest", "west", MAP);
    const two = fill(MAP, 2, (x, _z, plane) =>
      x < 128 ? (plane === 0 ? 40 : 0) : plane === 1 ? 90 : 0,
    );
    // The planes at the end of the kept square are empty too.
    const west = two.get("0,0")?.slice(0, PLANE) ?? new Uint8Array();
    const after = mirroredPaint(
      new Map([...two, ["0,0", west], ["0,1", west]]),
      rule,
    );
    expect(after.get("1,0")).toEqual(new Uint8Array(PLANE).fill(40));
    const east = fill(MAP, 1, (x) => (x < 128 ? 0 : 90));
    expect(mirroredPaint(east, rule).size).toBe(0);
  });

  it("keeps the arrays of what is symmetric already", () => {
    const rule = ruleOf("diagonal", "northEast", MAP);
    const once = mirroredPaint(before, rule);
    const twice = mirroredPaint(once, rule);
    expect(twice.size).toBe(4);
    for (const [key, square] of once) expect(twice.get(key)).toBe(square);
  });
});

describe("the paint made symmetric in a ring", () => {
  const MAP = mapOf(2, 2);

  it("is at the place of each copy, with an edge as hard", () => {
    const rule = sliceOf(5, 0, MAP);
    const spot = { x: 696, z: 256 };
    const away = (p: MapPoint, to: MapPoint) =>
      Math.hypot(p.x - to.x, p.z - to.z);
    const before = fill(MAP, 1, (x, z) =>
      away(middle(x, z), spot) < 40 ? 255 : 0,
    );
    const after = mirroredPaint(before, rule);
    const spots = [spot, ...mirrored(spot, rule.symmetry, 1024, 1024)];
    expect(spots).toHaveLength(5);
    const wrong: string[] = [];
    eachValue(MAP, (x, z) => {
      const value = valueAt(after, x, z);
      const least = Math.min(...spots.map((one) => away(middle(x, z), one)));
      // The nearest value is half a place off each way at most, which is less than 3 elmos.
      const isRight =
        least < 37 ? value === 255 : least > 43 ? value === 0 : true;
      if (!isRight || (value !== 0 && value !== 255))
        wrong.push(`${value} at ${x},${z}`);
    });
    expect(wrong).toEqual([]);
  });

  it.each([3, 4, 7])(
    "has nothing of the other slices, also at the lines between them, with %i",
    (sides) => {
      const rule = sliceOf(sides, sides - 1, MAP);
      const isKept = keptBy(rule);
      const before = fill(MAP, 1, (x, z) => (isKept(middle(x, z)) ? 200 : 90));
      const sourceOf = sourcesBy(rule);
      // Ground whose source is outside the map keeps what it has.
      const wanted = fill(MAP, 1, (x, z) => {
        const from = sourceOf(x, z);
        const isOnMap =
          Math.min(from.x, from.z) >= 0 && Math.max(from.x, from.z) <= 1024;
        return isOnMap ? 200 : 90;
      });
      expect(differ(mirroredPaint(before, rule), wanted, MAP)).toBe(0);
    },
  );
});
