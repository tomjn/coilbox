import { describe, expect, it } from "vitest";

import { clampToMap } from "@/placement/pointer";

import type { MetalSpot } from "./mapDoc";
import {
  amountText,
  copiesOfSpot,
  deleteSpot,
  docSpots,
  evenOut,
  keepMarks,
  type MirrorRule,
  medianMetal,
  moveSpot,
  NUDGE,
  nearestStart,
  nudgeFor,
  placeSpot,
  sameMetal,
  setMetal,
  snapToCell,
  withMarks,
} from "./metalEdits";
import { findSpots } from "./metalSpots";

const SIZE = { worldWidth: 1024, worldHeight: 1024 };
const OFF: MirrorRule = { symmetry: "none", ...SIZE, on: true };
const EAST_WEST: MirrorRule = { symmetry: "eastWest", ...SIZE, on: true };
const QUARTER: MirrorRule = { symmetry: "quarterTurn", ...SIZE, on: true };
const spot = (x: number, z: number, metal = 2): MetalSpot => ({ x, z, metal });

describe("snapping and clamping", () => {
  it("snaps to the nearest 16 elmos", () => {
    expect(snapToCell({ x: 107, z: 120 }, 1024, 1024)).toEqual({
      x: 112,
      z: 128,
    });
    expect(snapToCell({ x: 8, z: 7.9 }, 1024, 1024)).toEqual({ x: 16, z: 0 });
  });

  it("holds a point on the map", () => {
    expect(clampToMap({ x: -5, z: 2000 }, 1024, 512)).toEqual({
      x: 0,
      z: 512,
    });
    expect(snapToCell({ x: 1030, z: -3 }, 1024, 1024)).toEqual({
      x: 1024,
      z: 0,
    });
  });
});

describe("amountText", () => {
  it("has two decimals, or two digits under 1", () => {
    const amounts = [2, 2.349, 12.3456, 0.5, 0.0025490196, 0];
    expect(amounts.map(amountText)).toEqual([
      "2",
      "2.35",
      "12.35",
      "0.5",
      "0.0025",
      "0",
    ]);
  });
});

describe("docSpots", () => {
  it("keeps a found spot's position and amount and drops the rest", () => {
    const bytes = new Uint8Array(8 * 8);
    bytes[2 * 8 + 2] = 100;
    bytes[2 * 8 + 3] = 50;
    bytes[6 * 8 + 6] = 255;
    const spots = docSpots(findSpots({ bytes, width: 8, height: 8 }), 1);
    expect(spots).toHaveLength(2);
    expect(spots[0].metal).toBe(0.15);
    expect(spots[1]).toEqual({ x: 6.5 * 16, z: 6.5 * 16, metal: 0.255 });
    expect(Object.keys(spots[0]).sort()).toEqual(["metal", "x", "z"]);
  });

  it("gives metal a second at the map's Max metal", () => {
    const bytes = new Uint8Array(8 * 8);
    bytes[2 * 8 + 2] = 100;
    const found = findSpots({ bytes, width: 8, height: 8 });
    // 0.001 x 20 x 100.
    expect(docSpots(found, 20)[0].metal).toBe(2);
  });
});

describe("placeSpot", () => {
  it("adds one spot and selects it with no symmetry", () => {
    const edit = placeSpot([spot(1, 1)], { x: 256, z: 512 }, 3, OFF);
    expect(edit.spots).toEqual([spot(1, 1), spot(256, 512, 3)]);
    expect(edit.selected).toBe(1);
  });

  it("adds a copy across an east west axis and selects the original", () => {
    const edit = placeSpot([], { x: 256, z: 512 }, 3, EAST_WEST);
    expect(edit.spots).toEqual([spot(256, 512, 3), spot(768, 512, 3)]);
    expect(edit.selected).toBe(0);
  });

  it("adds three copies for a quarter turn", () => {
    const edit = placeSpot([], { x: 256, z: 128 }, 3, QUARTER);
    expect(edit.spots).toHaveLength(4);
  });

  it("gives no copy for a spot on the axis", () => {
    const edit = placeSpot([], { x: 512, z: 300 }, 3, EAST_WEST);
    expect(edit.spots).toEqual([spot(512, 300, 3)]);
  });

  it("adds no copy with the switch off", () => {
    const edit = placeSpot([], { x: 256, z: 512 }, 3, {
      ...EAST_WEST,
      on: false,
    });
    expect(edit.spots).toHaveLength(1);
  });

  it("does not put a copy where a spot already stands", () => {
    const edit = placeSpot(
      [spot(768, 512, 9)],
      { x: 256, z: 512 },
      3,
      EAST_WEST,
    );
    expect(edit.spots).toEqual([spot(768, 512, 9), spot(256, 512, 3)]);
  });
});

describe("moveSpot", () => {
  const pair = [spot(256, 512, 3), spot(768, 512, 5)];

  it("moves a spot alone with no symmetry", () => {
    const edit = moveSpot(pair, 0, { x: 300, z: 400 }, OFF);
    expect(edit.spots).toEqual([spot(300, 400, 3), spot(768, 512, 5)]);
    expect(edit.selected).toBe(0);
  });

  it("moves the copy to the new mirrored place and keeps its amount", () => {
    const edit = moveSpot(pair, 0, { x: 300, z: 400 }, EAST_WEST);
    expect(edit.spots).toEqual([spot(300, 400, 3), spot(724, 400, 5)]);
    expect(edit.selected).toBe(0);
  });

  it("finds a copy from either of the pair", () => {
    const edit = moveSpot(pair, 1, { x: 700, z: 600 }, EAST_WEST);
    expect(edit.spots).toEqual([spot(324, 600, 3), spot(700, 600, 5)]);
    expect(edit.selected).toBe(1);
  });

  it("leaves a spot whose copy was deleted without one", () => {
    const edit = moveSpot([spot(256, 512)], 0, { x: 300, z: 512 }, EAST_WEST);
    expect(edit.spots).toEqual([spot(300, 512)]);
  });

  it("does not move an unrelated spot", () => {
    const spots = [...pair, spot(100, 100, 7)];
    const edit = moveSpot(spots, 0, { x: 300, z: 400 }, EAST_WEST);
    expect(edit.spots[2]).toEqual(spot(100, 100, 7));
  });

  it("holds the spot on the map", () => {
    const edit = moveSpot(pair, 0, { x: -50, z: 5000 }, OFF);
    expect(edit.spots[0]).toEqual(spot(0, 1024, 3));
  });

  it("moves all three copies of a quarter turn", () => {
    const placed = placeSpot([], { x: 256, z: 128 }, 4, QUARTER).spots;
    const edit = moveSpot(placed, 0, { x: 272, z: 128 }, QUARTER);
    const again = placeSpot([], { x: 272, z: 128 }, 4, QUARTER).spots;
    const key = (s: MetalSpot) => `${s.x},${s.z}`;
    expect(edit.spots.map(key).sort()).toEqual(again.map(key).sort());
  });

  it("drops the old copy and adds the new one when the spot moves off an axis", () => {
    const edit = moveSpot(
      [spot(512, 300, 4)],
      0,
      { x: 400, z: 300 },
      EAST_WEST,
    );
    expect(edit.spots).toEqual([spot(400, 300, 4), spot(624, 300, 4)]);
    expect(edit.selected).toBe(0);
  });

  it("drops the copy when the spot moves onto the axis", () => {
    const edit = moveSpot(pair, 0, { x: 512, z: 512 }, EAST_WEST);
    expect(edit.spots).toEqual([spot(512, 512, 3)]);
    expect(edit.selected).toBe(0);
  });

  it("answers an unknown index with the list as it was", () => {
    expect(moveSpot(pair, 5, { x: 1, z: 1 }, OFF).spots).toBe(pair);
  });
});

describe("deleteSpot", () => {
  it("removes one spot with no symmetry and selects nothing", () => {
    const edit = deleteSpot([spot(1, 1), spot(2, 2)], 0, OFF);
    expect(edit.spots).toEqual([spot(2, 2)]);
    expect(edit.selected).toBeNull();
  });

  it("removes the copies too", () => {
    const spots = [spot(256, 512), spot(768, 512), spot(100, 100)];
    expect(deleteSpot(spots, 1, EAST_WEST).spots).toEqual([spot(100, 100)]);
  });

  it("keeps the copies with the switch off", () => {
    const spots = [spot(256, 512), spot(768, 512)];
    expect(deleteSpot(spots, 0, { ...EAST_WEST, on: false }).spots).toEqual([
      spot(768, 512),
    ]);
  });

  it("removes all three copies of a quarter turn", () => {
    const spots = placeSpot([], { x: 256, z: 128 }, 2, QUARTER).spots;
    expect(deleteSpot(spots, 0, QUARTER).spots).toEqual([]);
  });
});

describe("setMetal", () => {
  it("changes one spot's amount", () => {
    expect(setMetal([spot(1, 1), spot(2, 2)], 1, 9)).toEqual([
      spot(1, 1),
      spot(2, 2, 9),
    ]);
  });
});

describe("evening out", () => {
  const metals = (spots: MetalSpot[]) => spots.map((s) => s.metal);

  it("finds the median of an odd and an even count", () => {
    expect(medianMetal([spot(0, 0, 3), spot(0, 0, 1), spot(0, 0, 2)])).toBe(2);
    expect(
      medianMetal([spot(0, 0, 4), spot(0, 0, 1), spot(0, 0, 2), spot(0, 0, 3)]),
    ).toBe(2.5);
    expect(medianMetal([])).toBe(0);
  });

  it("sets 1.7, 2.0 and 2.3 to 2.0 at 15 percent", () => {
    const spots = [spot(0, 0, 1.7), spot(0, 0, 2.0), spot(0, 0, 2.3)];
    expect(metals(evenOut(spots, 15))).toEqual([2.0, 2.0, 2.0]);
  });

  it("leaves a spot farther from the median than the percentage", () => {
    const spots = [spot(0, 0, 1.5), spot(0, 0, 2.0), spot(0, 0, 2.3)];
    expect(metals(evenOut(spots, 15))).toEqual([1.5, 2.0, 2.0]);
  });

  it("changes nothing at 0 percent but spots already at the median", () => {
    const spots = [spot(0, 0, 1.9), spot(0, 0, 2.0), spot(0, 0, 2.1)];
    expect(metals(evenOut(spots, 0))).toEqual([1.9, 2.0, 2.1]);
  });

  it("keeps each spot's position", () => {
    const spots = [spot(5, 6, 1.9), spot(7, 8, 2.0), spot(9, 10, 2.1)];
    expect(evenOut(spots, 10).map((s) => [s.x, s.z])).toEqual([
      [5, 6],
      [7, 8],
      [9, 10],
    ]);
  });

  it("ignores a percentage that is not a number", () => {
    const spots = [spot(0, 0, 1), spot(0, 0, 3)];
    expect(evenOut(spots, Number.NaN)).toBe(spots);
    expect(evenOut(spots, -5)).toBe(spots);
  });
});

describe("nearestStart", () => {
  it("measures to the closest start", () => {
    expect(
      nearestStart({ x: 0, z: 0 }, [
        { x: 300, z: 400 },
        { x: 30, z: 40 },
      ]),
    ).toBe(50);
  });

  it("is null with no starts", () => {
    expect(nearestStart({ x: 0, z: 0 }, [])).toBeNull();
  });
});

describe("nudgeFor", () => {
  it("moves 16 elmos a key, north being up", () => {
    expect(nudgeFor("ArrowLeft", NUDGE)).toEqual({ x: -16, z: 0 });
    expect(nudgeFor("ArrowRight", NUDGE)).toEqual({ x: 16, z: 0 });
    expect(nudgeFor("ArrowUp", NUDGE)).toEqual({ x: 0, z: -16 });
    expect(nudgeFor("ArrowDown", NUDGE)).toEqual({ x: 0, z: 16 });
    expect(nudgeFor("a", NUDGE)).toBeNull();
  });
});

describe("a spot's marks", () => {
  const left = { picture: "a", x: -30, z: 4 };
  const right = { picture: "b", x: 20, z: 0 };
  const joined = { ...spot(200, 300), marks: [left, right] };
  const mirroredMarks = [
    { ...left, x: 30 },
    { ...right, x: -20 },
  ];

  it("go with it when it moves, and its copy keeps its own", () => {
    const own = [{ picture: "c", x: 1, z: 1 }];
    const copy = { ...spot(824, 300), marks: own };
    const { spots } = moveSpot(
      [joined, copy],
      0,
      { x: 260, z: 320 },
      EAST_WEST,
    );
    expect(spots).toEqual([
      { ...joined, x: 260, z: 320 },
      { ...copy, x: 764, z: 320 },
    ]);
  });

  it("are mirrored on the copy it gets as it leaves the axis", () => {
    const onAxis = { ...joined, x: 512 };
    const { spots } = moveSpot([onAxis], 0, { x: 200, z: 300 }, EAST_WEST);
    expect(spots[1]).toEqual({ ...spot(824, 300), marks: mirroredMarks });
  });

  it("are given to a new spot and mirrored on its copies", () => {
    const { spots } = placeSpot([], { x: 200, z: 300 }, 2, EAST_WEST, [
      left,
      right,
    ]);
    expect(spots).toEqual([
      joined,
      { ...spot(824, 300), marks: mirroredMarks },
    ]);
    // A quarter turn takes west to north.
    const turned = placeSpot([], { x: 200, z: 300 }, 2, QUARTER, [left]);
    expect(turned.spots[1].marks).toEqual([{ picture: "a", x: -4, z: -30 }]);
  });

  it("can be replaced and taken away on one spot", () => {
    const spots = [joined, joined];
    const [first, second] = withMarks(spots, 1, [right]);
    expect(first).toBe(joined);
    expect(second.marks).toEqual([right]);
    expect("marks" in withMarks(spots, 0, undefined)[0]).toBe(false);
  });
});

describe("spots from a layout file", () => {
  const marks = [{ picture: "ore", x: 1, z: 2 }];

  it("are the same as marked spots with the same places and amounts", () => {
    const placed = [{ ...spot(10, 20), marks }, spot(30, 40)];
    expect(sameMetal([spot(10, 20), spot(30, 40)], placed)).toBe(true);
    for (const other of [
      [spot(10, 20)],
      [spot(11, 20), spot(30, 40)],
      [spot(10, 21), spot(30, 40)],
      [spot(10, 20, 3), spot(30, 40)],
    ])
      expect(sameMetal(other, placed)).toBe(false);
  });

  it("take the marks of the spot at the same place, and no other", () => {
    const placed = [spot(30, 40), { ...spot(10, 20), marks }];
    expect(
      keepMarks([spot(10, 20, 5), spot(30, 40), spot(9, 9)], placed),
    ).toEqual([{ ...spot(10, 20, 5), marks }, spot(30, 40), spot(9, 9)]);
  });
});

describe("spots under both mirrors", () => {
  const rule: MirrorRule = { ...QUARTER, symmetry: "bothMirrors" };
  const at = (spots: { x: number; z: number }[]) =>
    spots.map(({ x, z }) => [x, z]);
  const middle = SIZE.worldWidth / 2;

  it("go with one that moves onto an axis, over it and off it again", () => {
    const { spots } = placeSpot([], { x: 100, z: 200 }, 2, rule);
    expect(spots).toHaveLength(4);
    const onAxis = moveSpot(spots, 0, { x: middle, z: 200 }, rule).spots;
    expect(at(onAxis)).toEqual([
      [middle, 200],
      [middle, SIZE.worldHeight - 200],
    ]);
    const off = moveSpot(onAxis, 0, { x: 300, z: 200 }, rule).spots;
    expect(off).toHaveLength(4);
    expect(deleteSpot(off, 0, rule).spots).toEqual([]);
  });

  it("turn the marks of the copy when one goes from one axis to the other", () => {
    const down = SIZE.worldHeight / 2;
    const marks = [{ picture: "p", x: 5, z: 7 }];
    const { spots } = placeSpot([], { x: middle, z: 200 }, 2, rule, marks);
    expect(spots[1].marks).toEqual([{ picture: "p", x: 5, z: -7 }]);
    // The author gave the copy a second mark of its own.
    const own = [...(spots[1].marks ?? []), { picture: "q", x: 1, z: 2 }];
    const both = [spots[0], { ...spots[1], metal: 9, marks: own }];
    const moved = moveSpot(both, 0, { x: 100, z: down }, rule).spots;
    expect(at(moved)).toEqual([
      [100, down],
      [SIZE.worldWidth - 100, down],
    ]);
    expect(moved[0].marks).toEqual(marks);
    expect(moved[1]).toMatchObject({
      metal: 9,
      marks: [
        { picture: "p", x: -5, z: 7 },
        { picture: "q", x: -1, z: -2 },
      ],
    });
    // And back, from the copy.
    const back = moveSpot(moved, 1, { x: middle, z: 300 }, rule).spots;
    expect(back[0].marks).toEqual([{ picture: "p", x: -5, z: -7 }]);
  });
});

describe("copiesOfSpot", () => {
  it("finds the copies that change with a spot, and none with Mirror off", () => {
    const spots = [spot(100, 100), spot(500, 100), spot(924, 100)];
    expect(copiesOfSpot(spots, 0, EAST_WEST)).toEqual([2]);
    expect(copiesOfSpot(spots, 0, { ...EAST_WEST, on: false })).toEqual([]);
    expect(copiesOfSpot(spots, 9, EAST_WEST)).toEqual([]);
  });
});

describe("spots in a ring", () => {
  const RING: MirrorRule = { symmetry: "ring5", ...SIZE, on: true };
  const onMap = ({ x, z }: MetalSpot) =>
    x >= 0 && z >= 0 && x <= 1024 && z <= 1024;

  it("move so that a copy leaves the map, and back", () => {
    const { spots } = placeSpot([], { x: 512, z: 200 }, 2, RING);
    expect(spots).toHaveLength(5);
    const out = moveSpot(spots, 0, { x: 40, z: 40 }, RING);
    expect(out.spots.length).toBeLessThan(5);
    expect(out.spots.every(onMap)).toBe(true);
    expect(out.spots[out.selected ?? -1]).toEqual(spot(40, 40));
    const back = moveSpot(out.spots, 0, { x: 512, z: 200 }, RING);
    expect(back.spots).toHaveLength(5);
    expect(deleteSpot(back.spots, 3, RING).spots).toEqual([]);
  });

  it("changes them all from any copy", () => {
    const { spots } = placeSpot([], { x: 512, z: 200 }, 2, RING);
    const moved = moveSpot(spots, 2, { x: 600, z: 700 }, RING);
    expect(moved.spots).toHaveLength(5);
    for (const { x, z } of moved.spots)
      expect(Math.hypot(x - 512, z - 512)).toBeCloseTo(Math.hypot(88, 188));
  });
});
