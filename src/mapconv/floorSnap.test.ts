import { describe, expect, it } from "vitest";
import {
  isSimple,
  middlesOf,
  snapEdges,
  snapMove,
  snapPoint,
  toMiddle,
} from "./floorSnap";
import { box } from "./layoutRooms";
import type { FloorZone, MapPoint, RoomShape } from "./mapDoc";
import type { RoomFloor } from "./roomFloors";

/** From 512 to 1152 each way, with cut corners. */
const ROOM = box("room", [8, 8, 18, 18], { border: 64, cut: 2 }) as RoomShape;
const ZONE: FloorZone = {
  ...{ id: "z", is: "metal", kind: "outline" },
  corners: [
    { x: 700, z: 700 },
    { x: 905, z: 700 },
    { x: 905, z: 811 },
    { x: 700, z: 811 },
  ],
};
const floorsWith = (...zones: FloorZone[]): RoomFloor[] => [
  { shape: "room", floor: "light", zones, marks: [] },
];
const EDGES = snapEdges({ shapes: [ROOM] }, floorsWith(ZONE));

describe("a corner of a zone", () => {
  const at = (x: number, z: number, isFree = false) => {
    const to = snapPoint({ x, z }, EDGES, isFree);
    return [to.x, to.z];
  };

  it("goes to the grid where nothing else is near", () => {
    expect(at(619, 1003)).toEqual([608, 992]);
  });

  it("goes to a wall, and along it to the grid", () => {
    expect(at(850, 521)).toEqual([864, 512]);
    expect(at(1145, 850)).toEqual([1152, 864]);
  });

  it("goes to the edge and to the corner of another zone", () => {
    expect(at(800, 819)).toEqual([800, 811]);
    expect(at(912, 805)).toEqual([905, 811]);
  });

  it("goes onto a slanted wall", () => {
    const [x, z] = at(570, 585);
    // The cut runs from 640, 512 to 512, 640.
    expect(Math.abs(x + z - 1152)).toBeLessThanOrEqual(1);
  });

  it("stays where it is while Shift is down", () => {
    expect(at(850.4, 521.2, true)).toEqual([850, 521]);
  });

  it("goes to no edge that ends far from it", () => {
    expect(at(911, 1003)).toEqual([896, 992]);
  });
});

describe("a zone in hand", () => {
  const corners: MapPoint[] = [
    { x: 600, z: 900 },
    { x: 660, z: 900 },
    { x: 660, z: 950 },
    { x: 600, z: 950 },
  ];
  const move = (x: number, z: number, isFree = false) =>
    snapMove(corners, { x, z }, EDGES, { step: 8, isFree });

  it("goes with its nearest side to a wall", () => {
    expect(move(-95, 13)).toEqual({ x: -88, z: 16 });
    expect(move(485, 0)).toEqual({ x: 492, z: 0 });
  });

  it("goes in steps where no edge is near, and freely with Shift", () => {
    expect(move(21, 21)).toEqual({ x: 24, z: 24 });
    expect(move(-95.4, 13, true)).toEqual({ x: -95, z: 13 });
  });
});

it("knows an outline that crosses itself or goes back on itself", () => {
  const of = (...all: [number, number][]) =>
    isSimple(all.map(([x, z]) => ({ x, z })));
  expect(of([0, 0], [10, 0], [10, 10], [0, 10])).toBe(true);
  expect(of([0, 0], [5, 0], [10, 0], [10, 10])).toBe(true);
  expect(of([0, 0], [10, 10], [10, 0], [0, 10])).toBe(false);
  expect(of([0, 0], [10, 0], [5, 0], [5, 10])).toBe(false);
  expect(of([0, 0], [10, 0], [10, 0], [0, 10])).toBe(false);
  expect(of([0, 0], [10, 0])).toBe(false);
});

describe("the middle that a medallion goes to", () => {
  const plate: FloorZone = { ...ZONE, id: "p", with: "bays" };
  const round: FloorZone = {
    ...{ id: "r", is: "inlay", kind: "ring", x: 960, z: 640, outer: 90 },
  };
  const middles = middlesOf({ shapes: [ROOM] }, floorsWith(round, plate));

  it("is that of a room or a zone, and not of the plate of a marking", () => {
    expect(middles).toEqual([
      { x: 832, z: 832 },
      { x: 960, z: 640 },
    ]);
  });

  it("takes only what belongs in a middle, from close by", () => {
    const by = (piece: string, x: number, z: number) =>
      toMiddle(
        { name: `cbi_${piece.replaceAll("-", "_")}`, x, z, rot: 0 },
        middles,
      );
    expect(by("medallion-round", 848, 824)).toEqual({ x: -16, z: 8 });
    expect(by("medallion-round", 872, 832)).toBeNull();
    expect(by("crate", 848, 824)).toBeNull();
    expect(by("hatch", 968, 648)).toEqual({ x: -8, z: -8 });
  });
});
