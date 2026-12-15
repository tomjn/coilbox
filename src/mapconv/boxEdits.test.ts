import { describe, expect, it } from "vitest";
import {
  addBox,
  addStartPoint,
  deleteBox,
  deleteCorner,
  deleteStartPoint,
  fromMapBoxes,
  heldSelection,
  insertCorner,
  moveCorner,
  moveStartPoint,
  rectangle,
  sideNames,
} from "./boxEdits";
import type { MapPoint, StartBox } from "./mapDoc";
import type { MirrorRule } from "./metalEdits";
import type { Symmetry } from "./symmetry";

const rule = (symmetry: Symmetry = "none", on = true): MirrorRule => ({
  symmetry,
  worldWidth: 1024,
  worldHeight: 1024,
  on,
});

const p = (x: number, z: number): MapPoint => ({ x, z });

/** A rectangle well inside the north west quarter. */
const NW = [p(64, 64), p(256, 64), p(256, 128), p(64, 128)];

const shapes = (boxes: StartBox[]) => boxes.map((b) => b.boxes);
const names = (boxes: StartBox[]) => boxes.map((b) => b.nameLong);

/** A shape's corners in one order, so two ways round compare equal. */
const sorted = (shape: MapPoint[]) => shape.map((c) => `${c.x},${c.z}`).sort();

describe("closing a shape", () => {
  it("adds it as a box, in whole elmos and held on the map", () => {
    const edit = addBox([], [p(-5, 10.4), p(100.6, 0), p(50, 2000)], rule());
    expect(shapes(edit.boxes)).toEqual([[[p(0, 10), p(101, 0), p(50, 1024)]]]);
    expect(edit.boxes[0].startPoints).toEqual([]);
    expect(edit.selected).toEqual({ kind: "box", box: 0 });
  });

  it("changes nothing with fewer than three corners", () => {
    const boxes: StartBox[] = [];
    expect(addBox(boxes, [p(1, 1), p(2, 2)], rule()).boxes).toBe(boxes);
  });
});

describe("a rectangle drag", () => {
  it("gives the four corners whichever way it was dragged", () => {
    expect(rectangle(p(256, 128), p(64, 64))).toEqual(NW);
  });

  it("gives nothing without width or height", () => {
    expect(rectangle(p(64, 64), p(256, 64))).toBeNull();
    expect(rectangle(p(64, 64), p(64, 256))).toBeNull();
  });
});

describe("the names a box is given", () => {
  const named = (x: number, z: number, taken: StartBox[] = []) =>
    sideNames([p(x - 8, z - 8), p(x + 8, z - 8), p(x, z + 8)], taken, rule());

  it("is the direction from the middle of the map", () => {
    expect(named(100, 512)).toEqual({ nameLong: "West", nameShort: "W" });
    expect(named(900, 512).nameLong).toBe("East");
    expect(named(512, 100).nameLong).toBe("North");
    expect(named(512, 900).nameLong).toBe("South");
    expect(named(100, 100).nameShort).toBe("NW");
    expect(named(900, 900).nameShort).toBe("SE");
    // Slightly off the middle line is still that side.
    expect(named(100, 520).nameLong).toBe("West");
    expect(named(512, 512).nameLong).toBe("Box");
  });

  it("gets a number when taken", () => {
    const taken = [
      { nameLong: "West", nameShort: "W", startPoints: [], boxes: [] },
    ];
    expect(named(100, 512, taken)).toEqual({
      nameLong: "West 2",
      nameShort: "W2",
    });
  });
});

describe("the mirrored copy", () => {
  const cases: [Symmetry, MapPoint[][], string[]][] = [
    ["none", [], ["North west"]],
    [
      "eastWest",
      [[p(960, 64), p(768, 64), p(768, 128), p(960, 128)]],
      ["North west", "North east"],
    ],
    [
      "northSouth",
      [[p(64, 960), p(256, 960), p(256, 896), p(64, 896)]],
      ["North west", "South west"],
    ],
    [
      "centre",
      [[p(960, 960), p(768, 960), p(768, 896), p(960, 896)]],
      ["North west", "South east"],
    ],
    [
      "diagonal",
      [[p(64, 64), p(64, 256), p(128, 256), p(128, 64)]],
      ["North west", "North west 2"],
    ],
    [
      "otherDiagonal",
      [[p(960, 960), p(960, 768), p(896, 768), p(896, 960)]],
      ["North west", "South east"],
    ],
    [
      "quarterTurn",
      [
        [p(960, 64), p(960, 256), p(896, 256), p(896, 64)],
        [p(960, 960), p(768, 960), p(768, 896), p(960, 896)],
        [p(64, 960), p(64, 768), p(128, 768), p(128, 960)],
      ],
      ["North west", "North east", "South east", "South west"],
    ],
  ];

  it.each(cases)("is added under %s", (symmetry, copies, expected) => {
    const edit = addBox([], NW, rule(symmetry));
    expect(shapes(edit.boxes)).toEqual([[NW], ...copies.map((c) => [c])]);
    expect(names(edit.boxes)).toEqual(expected);
    // The one drawn is the one selected.
    expect(edit.selected).toEqual({ kind: "box", box: 0 });
  });

  it("is not added with the switch off", () => {
    expect(addBox([], NW, rule("eastWest", false)).boxes).toHaveLength(1);
  });

  it("is not added for a shape that lies across the axis onto itself", () => {
    const middle = [p(448, 64), p(576, 64), p(576, 128), p(448, 128)];
    expect(addBox([], middle, rule("eastWest")).boxes).toHaveLength(1);
  });
});

describe("editing corners", () => {
  const mirrored = addBox([], NW, rule("eastWest")).boxes;
  const corner = { box: 0, shape: 0, corner: 1 };

  it("moves a corner and its copy", () => {
    const edit = moveCorner(mirrored, corner, p(300, 32), rule("eastWest"));
    expect(edit.boxes[0].boxes[0][1]).toEqual(p(300, 32));
    expect(sorted(edit.boxes[1].boxes[0])).toEqual(
      sorted([p(960, 64), p(724, 32), p(768, 128), p(960, 128)]),
    );
  });

  it("leaves the copy alone with the switch off", () => {
    const edit = moveCorner(
      mirrored,
      corner,
      p(300, 32),
      rule("eastWest", false),
    );
    expect(edit.boxes[1]).toBe(mirrored[1]);
  });

  it("adds a corner on an edge and on the copy's edge", () => {
    const edit = insertCorner(
      mirrored,
      { box: 0, shape: 0, corner: 0 },
      p(160, 64),
      rule("eastWest"),
    );
    expect(edit.boxes[0].boxes[0].slice(0, 3)).toEqual([
      p(64, 64),
      p(160, 64),
      p(256, 64),
    ]);
    expect(edit.boxes[1].boxes[0]).toContainEqual(p(864, 64));
    expect(edit.boxes[1].boxes[0]).toHaveLength(5);
    expect(edit.selected).toEqual({ kind: "corner", ...corner });
  });

  it("removes a corner, then the shape below three, with its copy", () => {
    const once = deleteCorner(mirrored, corner, rule("eastWest"));
    expect(once.boxes.map((b) => b.boxes[0].length)).toEqual([3, 3]);
    const twice = deleteCorner(once.boxes, corner, rule("eastWest"));
    expect(twice).toEqual({ boxes: [], selected: null });
  });

  it("keeps a box that has another shape", () => {
    const two: StartBox[] = [
      {
        ...mirrored[0],
        boxes: [NW.slice(0, 3), [p(1, 500), p(9, 500), p(9, 600)]],
      },
    ];
    const edit = deleteCorner(two, corner, rule());
    expect(edit.boxes[0].boxes).toEqual([two[0].boxes[1]]);
    expect(edit.selected).toEqual({ kind: "box", box: 0 });
  });

  it("deletes a box and its copy", () => {
    expect(deleteBox(mirrored, 1, rule("eastWest")).boxes).toEqual([]);
    expect(deleteBox(mirrored, 1, rule()).boxes).toEqual([mirrored[0]]);
  });
});

describe("start points", () => {
  const mirrored = addBox([], NW, rule("eastWest")).boxes;

  it("adds one inside the box, and its copy inside the copy", () => {
    const edit = addStartPoint(mirrored, 0, p(100, 100), rule("eastWest"));
    expect(edit?.boxes.map((b) => b.startPoints)).toEqual([
      [p(100, 100)],
      [p(924, 100)],
    ]);
    expect(edit?.selected).toEqual({ kind: "point", box: 0, point: 0 });
  });

  it("refuses one outside the box", () => {
    expect(addStartPoint(mirrored, 0, p(500, 500), rule())).toBeNull();
  });

  it("moves and deletes a point with its copy, and not out of its box", () => {
    const placed = addStartPoint(mirrored, 0, p(100, 100), rule("eastWest"));
    const boxes = placed?.boxes ?? [];
    const ref = { box: 0, point: 0 };
    expect(moveStartPoint(boxes, ref, p(500, 500), rule())).toBeNull();
    const moved = moveStartPoint(boxes, ref, p(120, 90), rule("eastWest"));
    expect(moved?.boxes.map((b) => b.startPoints)).toEqual([
      [p(120, 90)],
      [p(904, 90)],
    ]);
    expect(
      deleteStartPoint(boxes, ref, rule("eastWest")).boxes.map(
        (b) => b.startPoints,
      ),
    ).toEqual([[], []]);
  });
});

describe("the map's own boxes", () => {
  it("are taken without the shapes that hold no ground", () => {
    expect(
      fromMapBoxes([
        {
          nameLong: "South",
          nameShort: null,
          startPoints: [[5, 8.5]],
          boxes: [
            [
              [0, 0],
              [10, 0],
              [10, 10],
            ],
            [
              [0, 0],
              [1, 1],
            ],
          ],
        },
        { nameLong: null, nameShort: null, startPoints: [], boxes: [] },
      ]),
    ).toEqual([
      {
        nameLong: "South",
        nameShort: "",
        startPoints: [p(5, 8.5)],
        boxes: [[p(0, 0), p(10, 0), p(10, 10)]],
      },
    ]);
  });
});

describe("a selection from before an undo", () => {
  const boxes = addBox([], NW, rule()).boxes;

  it("falls back to what is still there", () => {
    expect(heldSelection(boxes, { kind: "box", box: 3 })).toBeNull();
    expect(
      heldSelection(boxes, { kind: "corner", box: 0, shape: 0, corner: 9 }),
    ).toEqual({ kind: "box", box: 0 });
  });
});
