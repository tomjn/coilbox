import { describe, expect, it } from "vitest";
import { pieceOfFeature } from "@/lego/indoorPieces";
import { furniture } from "./furnish";
import { withBlocks } from "./indoorFeatures";
import { box, DROP_ALL, hall, randomBase } from "./layoutRooms";
import type { MapDoc, MapFeature, MapPoint, RoomShape } from "./mapDoc";
import { emptyMapDoc } from "./mapDoc";
import { FLOOR, quarterAt, roomGrid, stateAt } from "./roomGrid";
import { ROOM_STYLES } from "./roomGround";
import { ROOM_USES } from "./roomMixes";
import { SQUARE } from "./roomShapes";
import type { Symmetry } from "./symmetry";

const WIDE = 40;
const SIZE = { width: WIDE * SQUARE, height: WIDE * SQUARE };
const DOOR = { from: "c2", at: 10, width: 96, state: "open" };

const docOf = (shapes: RoomShape[], more: Partial<MapDoc> = {}): MapDoc => ({
  ...emptyMapDoc(),
  rooms: { height: 100, shapes },
  ...more,
});
const furnish = (
  doc: MapDoc,
  id: string,
  { symmetry = "none" as Symmetry, starts = [] as MapPoint[] } = {},
) => furniture(doc, id, { ...SIZE, symmetry, starts });

const lab = (over: object = {}) => ({
  ...box("lab", [8, 6, 20, 16], { border: 128, cut: 2 }),
  ...{ use: "lab", doors: [{ id: "d1", ...DOOR }] },
  ...over,
});
const BASE = [DROP_ALL(WIDE, WIDE), lab()];

/** The rectangles that a feature blocks: the middle and half of its size. */
const blocked = (features: readonly MapFeature[]) =>
  withBlocks(features).flatMap(({ name, x, z, rot }) => {
    const sizes = /^cbi_block_(\d+)x(\d+)$/.exec(name);
    const own = pieceOfFeature(name)?.blocks;
    const size =
      sizes?.slice(1).map(Number) ??
      (own?.length === 1 && !name.endsWith("_slanted") ? own[0].size : null);
    if (!size) return [];
    const [a, b] = rot % 180 === 0 ? size : [size[1], size[0]];
    return [{ x, z, wide: a * 8, deep: b * 8 }];
  });

/** Whether a square of 96 gets from one place to another over the floors. */
function canWalk(
  doc: MapDoc,
  features: readonly MapFeature[],
  from: MapPoint,
  to: MapPoint,
) {
  const grid = roomGrid(doc.rooms ?? { shapes: [] }, SIZE);
  const boxes = blocked(features);
  const fits = (x: number, z: number) => {
    for (let a = -44; a <= 44; a += 11)
      for (let b = -44; b <= 44; b += 11)
        if (stateAt(grid, { x: x + a, z: z + b }) !== FLOOR) return false;
    return !boxes.some(
      (one) =>
        Math.abs(one.x - x) < one.wide + 47 &&
        Math.abs(one.z - z) < one.deep + 47,
    );
  };
  const seen = new Set([`${from.x},${from.z}`]);
  const open = [from];
  for (let at = open.pop(); at; at = open.pop()) {
    if (at.x === to.x && at.z === to.z) return true;
    for (const [dx, dz] of [
      [16, 0],
      [-16, 0],
      [0, 16],
      [0, -16],
    ]) {
      const next = { x: at.x + dx, z: at.z + dz };
      const key = `${next.x},${next.z}`;
      if (seen.has(key) || !fits(next.x, next.z)) continue;
      seen.add(key);
      open.push(next);
    }
  }
  return false;
}

describe("the props of a room", () => {
  it("are there for each use in each style, and none without a use", () => {
    for (const style of ROOM_STYLES)
      for (const use of ROOM_USES) {
        const doc = docOf([DROP_ALL(WIDE, WIDE), lab({ use })]);
        const made = furnish(
          { ...doc, rooms: { height: 100, shapes: [], ...doc.rooms, style } },
          "lab",
        );
        expect(made.length, `${style} ${use}`).toBeGreaterThan(3);
        for (const { name } of made)
          expect(pieceOfFeature(name)?.category, name).toBe("Prop");
      }
    expect(furnish(docOf([lab({ use: undefined })]), "lab")).toEqual([]);
    expect(furnish(docOf([lab({ use: "later" })]), "lab")).toEqual([]);
    expect(furnish(docOf([]), "lab")).toEqual([]);
  });

  it("stand on the floor of their room and in nothing else, in random bases", () => {
    let count = 0;
    for (let seed = 1; seed <= 25; seed++) {
      const shapes = randomBase(seed, [64, 64]).map((shape, n) =>
        n === 0 ? shape : { ...shape, use: ROOM_USES[n % ROOM_USES.length] },
      );
      const doc = docOf(shapes);
      const grid = roomGrid({ shapes }, SIZE);
      for (const [n, { id }] of shapes.entries()) {
        const made = furnish(doc, id);
        const boxes = blocked(made);
        count += made.length;
        for (const [k, one] of boxes.entries()) {
          for (const a of [-1, 1])
            for (const b of [-1, 1]) {
              const at = { x: one.x + a * one.wide, z: one.z + b * one.deep };
              expect(grid.shape[quarterAt(grid, at)], `${seed} ${id}`).toBe(n);
              expect(stateAt(grid, at)).toBe(FLOOR);
            }
          expect(one.x % 8, `${seed} ${id}`).toBe(0);
          for (const other of boxes.slice(k + 1)) {
            const [x, z] = [one.x - other.x, one.z - other.z].map(Math.abs);
            // The squares of one prop lie side by side.
            expect(
              x >= one.wide + other.wide || z >= one.deep + other.deep,
              `${seed} ${id}`,
            ).toBe(true);
          }
        }
      }
    }
    expect(count).toBeGreaterThan(300);
  });

  it("leave the way from door to door and through a narrow hall", () => {
    const shapes = [
      DROP_ALL(WIDE, WIDE),
      lab({
        doors: [
          { id: "d1", ...DOOR },
          { id: "d2", ...DOOR, from: "c4", width: 192 },
        ],
      }),
      box("west", [2, 8, 6, 14], { border: 64 }),
      box("east", [22, 8, 26, 14], { border: 64 }),
      box("south", [11, 28, 17, 34], { border: 64 }),
      {
        ...hall(
          "way",
          [
            [14, 16],
            [14, 28],
          ],
          { border: 64 },
        ),
        use: "hall",
      },
    ];
    for (const use of ROOM_USES) {
      const doc = docOf(
        shapes.map((shape) =>
          shape.id === "lab" || shape.id === "way" ? { ...shape, use } : shape,
        ),
      );
      const features = [...furnish(doc, "lab"), ...furnish(doc, "way")];
      expect(features.length).toBeGreaterThan(4);
      const at = (x: number, z: number) => ({ x: x * SQUARE, z: z * SQUARE });
      const middle = at(14, 9);
      for (const end of [at(4, 11), at(24, 11), at(14, 31)]) {
        expect(canWalk(doc, [], middle, end), use).toBe(true);
        expect(canWalk(doc, features, middle, end), use).toBe(true);
      }
    }
  });

  it("keep off metal spots, start positions, doors and what is there", () => {
    const free = furnish(docOf(BASE), "lab");
    const [first, second] = free;
    const metalSpots = [{ x: first.x, z: first.z, metal: 2 }];
    const starts = [{ x: second.x, z: second.z }];
    const doc = docOf(BASE, { metalSpots } as Partial<MapDoc>);
    const made = furnish(doc, "lab", { starts });
    expect(made.length).toBeGreaterThan(0);
    const away = (at: MapPoint, one: MapPoint) =>
      Math.hypot(at.x - one.x, at.z - one.z);
    for (const one of made) {
      expect(away(one, starts[0])).toBeGreaterThan(192);
      const [door] = roomGrid({ shapes: BASE }, SIZE).doors;
      expect(away(one, door.middle)).toBeGreaterThan(96);
    }
    // Its clamps and lumps reach 128 to each side.
    for (const { x, z, wide, deep } of blocked(made)) {
      const [across, down] = [x - metalSpots[0].x, z - metalSpots[0].z];
      const apart = Math.max(Math.abs(across) - wide, Math.abs(down) - deep);
      expect(apart).toBeGreaterThanOrEqual(128);
    }
    // All of its places have something now.
    expect(furnish(docOf(BASE, { features: free }), "lab")).toEqual([]);
  });

  it("are the same whatever stands in another room", () => {
    const other = {
      ...box("store", [28, 6, 38, 16], { border: 64 }),
      use: "storage",
    };
    const doc = docOf([...BASE, other]);
    const store = furnish(doc, "store");
    expect(store.length).toBeGreaterThan(3);
    expect(furnish({ ...doc, features: store }, "lab")).toEqual(
      furnish(docOf(BASE), "lab"),
    );
  });

  it("stand in the mirrored room too, and in a room on the axis", () => {
    const group = "g";
    const twin = {
      ...box("twin", [20, 6, 32, 16], { border: 128, cut: 2 }),
      ...{ use: "lab", group },
    };
    const first = lab({ group, doors: undefined });
    const doc = docOf([DROP_ALL(WIDE, WIDE), first, twin]);
    const both = furnish(doc, "lab", { symmetry: "eastWest" });
    const sides = [0, 1].map((side) =>
      both
        .filter(({ x }) => x > SIZE.width / 2 === (side === 1))
        .map(({ name, x, z }) => [name, side ? SIZE.width - x : x, z].join())
        .toSorted(),
    );
    expect(sides[0].length).toBeGreaterThan(3);
    expect(sides[1]).toEqual(sides[0]);

    const middle = {
      ...box("mid", [12, 6, 28, 16], { border: 64 }),
      use: "storage",
    };
    const made = furnish(docOf([DROP_ALL(WIDE, WIDE), middle]), "mid", {
      symmetry: "eastWest",
    });
    expect(made.length).toBeGreaterThan(3);
    for (const { name, x, z } of made)
      expect(
        made.some(
          (one) =>
            one.name === name &&
            Math.abs(one.x - (SIZE.width - x)) < 1 &&
            Math.abs(one.z - z) < 1,
        ),
      ).toBe(true);
    // One that has no copy gets its own.
    expect(
      furnish(docOf(BASE), "lab", { symmetry: "eastWest" }).length,
    ).toBeGreaterThan(3);
  });
});
