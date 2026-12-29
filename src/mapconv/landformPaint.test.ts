import { describe, expect, it } from "vitest";
import { extendDoc } from "./extendPlaced";
import { type Painted, PLANE } from "./groundPaint";
import { addLandform, makeLandformOf } from "./landformEdits";
import {
  LandformPaint,
  landformMaterials,
  onlyMaterials,
  planesWith,
  withUnder,
} from "./landformPaint";
import { emptyMapDoc, type Landform, type Path, type Ramp } from "./mapDoc";
import { resizeDoc } from "./resizePlaced";

const MAP = { width: 1024, height: 1024 };
const RAMP: Ramp = {
  ...{ id: "r", kind: "ramp", width: 64, side: 32, runIn: 48, runOut: 48 },
  from: { x: 100, z: 300, height: 0 },
  to: { x: 900, z: 300, height: 100 },
};
const ROAD: Path = {
  ...{ id: "p", kind: "path", curved: false, mode: "none" },
  points: [
    { x: 100, z: 300, height: 0 },
    { x: 900, z: 300, height: 0 },
  ],
  ...{ amount: 0, height: 0, width: 64, side: 32 },
  rough: { strength: 0, size: 64, seed: 1 },
};
const MATERIALS = { material: "sand", sideMaterial: "soil" };

const of = (...landforms: Landform[]) =>
  new LandformPaint(MAP).update(landforms);
/** The amounts at the value of this column and row, in the order of `kinds`. */
const at = (paint: Painted, column: number, row: number, ...kinds: string[]) =>
  kinds.map((kind) => {
    const square = paint.squares.get(`${column >> 7},${row >> 7}`);
    const plane = paint.order.indexOf(kind);
    if (plane < 0 || !square) return 0;
    return square[plane * PLANE + (row & 127) * 128 + (column & 127)] ?? 0;
  });
/** Those at a place `d` beside the line of a landform that goes along `z` = 300, halfway. The
 *  landform is moved so that the place is on a value. */
function beside(landform: Landform, d: number) {
  // The value of row 80 is at 322.
  const by = 322 - 300 - d;
  const move = <T extends { z: number }>(p: T): T => ({ ...p, z: p.z + by });
  const moved =
    landform.kind === "ramp"
      ? { ...landform, from: move(landform.from), to: move(landform.to) }
      : { ...landform, points: landform.points.map(move) };
  return at(of(moved), 125, 80, "sand", "soil");
}

describe("the amounts of a landform", () => {
  // From the contract, by hand: a half goes to 127 and 128, 0.989 to 252.
  it.each([
    [0, [255, 0]],
    [30, [255, 0]],
    [32, [127, 128]],
    [34, [0, 252]],
    [48, [0, 128]],
    [64, [0, 0]],
  ])("%d elmos from the line", (d, amounts) => {
    expect(beside({ ...RAMP, ...MATERIALS }, d)).toEqual(amounts);
    expect(beside({ ...ROAD, ...MATERIALS }, d)).toEqual(amounts);
    expect(beside({ ...ROAD, ...MATERIALS }, -d)).toEqual(amounts);
  });

  it("have no gap where the middle and the sides are alike", () => {
    const sand = { material: "sand", sideMaterial: "sand" };
    expect(beside({ ...RAMP, ...sand }, 32)).toEqual([255, 0]);
  });

  it("have the middle of a ramp end at its ends, and the sides go on", () => {
    const ramp = { ...RAMP, from: { x: 102, z: 300, height: 0 } };
    const paint = of({ ...ramp, ...MATERIALS });
    // The value of column 25 is at 102, and that of column 19 at 78, half of the run in.
    expect(at(paint, 25, 75, "sand", "soil")).toEqual([127, 128]);
    expect(at(paint, 26, 75, "sand", "soil")).toEqual([255, 0]);
    expect(at(paint, 19, 75, "sand", "soil")).toEqual([0, 128]);
  });

  it("have a hard edge that is part of the material", () => {
    const hard = { ...ROAD, side: 0, material: "sand" };
    expect([31, 33, 35].map((d) => beside(hard, d)[0])).toEqual([191, 64, 0]);
  });

  it("are none for one without a material, or without two places", () => {
    expect(of(RAMP, ROAD).squares.size).toBe(0);
    const [point] = ROAD.points;
    const one = { ...ROAD, ...MATERIALS, points: [point] };
    expect(of(one).squares.size).toBe(0);
    const still = { ...RAMP, ...MATERIALS, to: RAMP.from };
    expect(of(still).squares.size).toBe(0);
  });

  it("go along with a rough edge", () => {
    const rough = { strength: 20, size: 64, seed: 1 };
    const paint = of({ ...ROAD, rough, material: "sand" });
    const edges = [40, 60, 80, 100, 120].map((column) => {
      let row = 75;
      while (at(paint, column, row, "sand")[0] > 0) row++;
      return row;
    });
    expect(new Set(edges).size).toBeGreaterThan(2);
  });
});

describe("one over another", () => {
  const over: Ramp = {
    ...{ ...RAMP, id: "o", from: { x: 500, z: 100, height: 0 } },
    to: { x: 500, z: 500, height: 0 },
  };
  const road = { ...ROAD, ...MATERIALS };

  it("has its own material, and its sides too", () => {
    const rock = { ...over, material: "rock", sideMaterial: "snow" };
    const paint = of(road, rock);
    const all = ["sand", "soil", "rock", "snow"];
    expect(at(paint, 125, 75, ...all)).toEqual([0, 0, 255, 0]);
    // The value of column 136 is at 546, 46 from its line.
    const [sand, , , snow] = at(paint, 136, 75, ...all);
    expect(snow).toBeGreaterThan(100);
    expect(sand + snow).toBe(255);
  });

  it("takes away what is under it where it is plain", () => {
    const paint = of(road, over);
    expect(at(paint, 125, 75, "sand")).toEqual([0]);
    expect(at(paint, 60, 75, "sand")).toEqual([255]);
    // Under the road it does nothing.
    expect(at(of(over, road), 125, 75, "sand")).toEqual([255]);
  });

  it("is laid as one with a copy that crosses it", () => {
    const pair = { ...MATERIALS, group: "g" };
    const paint = of({ ...road, ...pair }, { ...over, ...pair });
    // Where the side of the one goes over the middle of the other.
    expect(at(paint, 136, 75, "sand", "soil")).toEqual([255, 0]);
    expect(at(paint, 125, 64, "sand", "soil")).toEqual([255, 0]);
  });
});

describe("a change", () => {
  const road = { ...ROAD, ...MATERIALS };
  const other = {
    ...{ ...road, id: "q", material: "rock" },
    points: road.points.map((p) => ({ ...p, z: 700 })),
  };
  const moved = {
    ...road,
    points: road.points.map((p) => ({ ...p, z: p.z + 100 })),
  };

  it("leaves what was there before, and the squares it does not touch", () => {
    const paint = new LandformPaint(MAP);
    const before = paint.update([road, other]);
    const after = paint.update([moved, other]);
    expect(at(after, 125, 75, "sand", "soil")).toEqual([0, 0]);
    expect(at(after, 125, 100, "sand")).toEqual([255]);
    expect(after.squares.get("0,1")).toBe(before.squares.get("0,1"));
    expect(after).toEqual(of(moved, other));
    expect(paint.update([road, other])).toEqual(before);
    expect(paint.update([other])).toEqual(of(other));
    expect(paint.update([]).squares.size).toBe(0);
  });

  it("shows another material on the same place", () => {
    const paint = new LandformPaint(MAP);
    paint.update([road, other]);
    const next = { ...road, sideMaterial: "rock" };
    expect(paint.update([next, other])).toEqual(of(next, other));
  });

  it("puts the rough edge right that a drag left behind", () => {
    const points = [100, 300, 500, 700, 900].map((x) => ({
      ...{ x, z: 300, height: 0 },
    }));
    const rough = { strength: 30, size: 64, seed: 3 };
    const long = { ...road, rough, points };
    const paint = new LandformPaint(MAP);
    paint.update([long]);
    const next = {
      ...long,
      points: points.with(0, { x: 100, z: 400, height: 0 }),
    };
    paint.update([next]);
    expect(paint.isBehind).toBe(true);
    expect(paint.catchUp()).toEqual(of(next));
    expect(paint.isBehind).toBe(false);
  });
});

describe("copies", () => {
  const long: Path = {
    ...{ ...ROAD, ...MATERIALS, id: "r", curved: true },
    points: [
      { x: 60, z: 200, height: 0 },
      { x: 420, z: 260, height: 0 },
      { x: 700, z: 90, height: 0 },
    ],
    rough: { strength: 24, size: 64, seed: 3 },
  };
  /** The largest difference of an amount and that in the other half of the map. */
  const difference = ({ order, squares }: Painted, width = 1024) => {
    const paint = { order, squares };
    let most = 0;
    for (let row = 0; row < 256; row++)
      for (let column = 0; column < width / 4; column++) {
        const there = width / 4 - 1 - column;
        const [a, b] = [column, there].map((x) => at(paint, x, row, ...order));
        for (const [n, amount] of a.entries())
          most = Math.max(most, Math.abs(amount - b[n]));
      }
    return most;
  };
  const map = { ...MAP, symmetry: "eastWest" } as const;

  it("have the same amounts on the other side, also where they cross", () => {
    const plain = { ...long, material: undefined };
    const doc = addLandform(emptyMapDoc(), plain, map);
    const { landforms = [] } = makeLandformOf(doc, "r", map, "material", {
      ...{ id: "rock", picture: "p", tileSize: 512, angle: 0, detail: "rock" },
    });
    expect(landforms.map(({ material }) => material)).toEqual(["rock", "rock"]);
    expect(difference(of(...landforms))).toBeLessThanOrEqual(1);
  });

  it("go along with a map that is mirrored beside itself", () => {
    const doc = { ...emptyMapDoc(), landforms: [long] };
    const library = {
      find: () => undefined,
      sizeOf: () => ({ sizeX: 0, sizeZ: 0 }),
    };
    const across = { side: "east", way: "mirrored", gap: 0 } as const;
    const wide = extendDoc(doc, { across, down: null }, MAP, library).doc;
    const paint = new LandformPaint({ width: 2048, height: 1024 });
    const made = paint.update(wide.landforms ?? []);
    expect(made.order).toEqual(["sand", "soil"]);
    expect(at(made, 105, 65, "sand")).toEqual([255]);
    expect(difference(made, 2048)).toBeLessThanOrEqual(1);
    const to = { width: 2048, height: 1024 };
    const moved = { by: { x: 1024, z: 0 }, from: MAP, to };
    expect(resizeDoc(doc, moved, library).doc.landforms?.[0]).toMatchObject(
      MATERIALS,
    );
  });
});

it("has room in the view for the paint's planes and no more than 16", () => {
  const order = ["a", "b", "a"];
  expect(planesWith(order, ["b", "c"])).toEqual(["a", "b", "a", "c"]);
  expect(planesWith(order, ["b"])).toBe(order);
  const many = Array.from({ length: 15 }, (_, n) => `m${n}`);
  expect(planesWith(many, ["c", "d"])).toEqual([...many, "c"]);
  expect(onlyMaterials(many, ["m1"])).toBeNull();
  expect(onlyMaterials(many, ["c"])).toEqual([...many, "c"]);
  expect(onlyMaterials([...many, "m1"])).toEqual(many);
});

it("names each material once", () => {
  const road = { ...ROAD, ...MATERIALS };
  const ramp = { ...RAMP, material: "soil" };
  expect(landformMaterials([ramp, road, ROAD])).toEqual(["soil", "sand"]);
  expect(landformMaterials()).toEqual([]);
});

describe("paint over it", () => {
  const whole = { at: 0, width: 128, height: 128 };
  const square = (...planes: number[]) => {
    const values = new Uint8Array(planes.length * PLANE);
    for (const [n, amount] of planes.entries()) values[n * PLANE + 5] = amount;
    return values;
  };
  const amounts = (values: Uint8Array) =>
    Array.from(
      { length: values.length / PLANE },
      (_, n) => values[n * PLANE + 5],
    );

  it.each([
    // What is left of the paint goes to the road.
    [[100, 0], [255], [2], [100, 0, 155]],
    [[255], [200], [0], [255]],
    // Its material is one that is painted too.
    [
      [55, 100],
      [128, 127],
      [1, 2],
      [55, 150, 50],
    ],
    // One that cannot be shown.
    [[0], [100, 155], [-1, 1], [0, 155]],
  ])("%j over %j", (paint, under, planes, all) => {
    const made = withUnder(square(...paint), square(...under), planes, whole);
    expect(amounts(made)).toEqual(all);
  });

  it("is what is there without paint", () => {
    const made = withUnder(undefined, square(9), [1], whole);
    expect(amounts(made)).toEqual([0, 9]);
  });

  it("is only worked out where it is asked for", () => {
    const part = { at: 128, width: 128, height: 1 };
    expect(withUnder(square(0), square(9), [0], part)[5]).toBe(0);
  });
});
