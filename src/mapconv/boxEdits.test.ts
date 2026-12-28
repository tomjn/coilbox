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
  moveBox,
  moveCorner,
  moveStartPoint,
  rectangle,
  sideNames,
  spadsCommands,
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

  it("deletes only the boxes that mirror every shape", () => {
    const other = [p(64, 500), p(256, 500), p(256, 600), p(64, 600)];
    const across = (shape: MapPoint[]) => shape.map((c) => p(1024 - c.x, c.z));
    const box = (nameLong: string, ...boxes: MapPoint[][]): StartBox => ({
      nameLong,
      nameShort: "",
      startPoints: [],
      boxes,
    });
    const a = box("A", NW, other);
    const partly = box("B", across(NW), [
      p(700, 900),
      p(800, 900),
      p(800, 950),
    ]);
    const whole = box("C", across(other), across(NW));
    const eastWest = rule("eastWest");
    expect(deleteBox([a, partly], 0, eastWest).boxes).toEqual([partly]);
    expect(deleteBox([a, partly, whole], 0, eastWest).boxes).toEqual([partly]);
    expect(deleteBox([a, whole], 1, eastWest).boxes).toEqual([]);
  });

  it("keeps a box that mirrors each shape another way", () => {
    // One shape across the middle column, the other across the middle row.
    const other = [p(300, 200), p(400, 200), p(400, 300), p(300, 300)];
    const boxes: StartBox[] = [
      { ...mirrored[0], boxes: [NW, other] },
      {
        ...mirrored[0],
        boxes: [
          NW.map((c) => p(1024 - c.x, c.z)),
          other.map((c) => p(c.x, 1024 - c.z)),
        ],
      },
    ];
    expect(deleteBox(boxes, 0, rule("bothMirrors")).boxes).toEqual([boxes[1]]);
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

describe("moving a box", () => {
  const drawn = addBox([], NW, rule("eastWest")).boxes;
  const boxes =
    addStartPoint(drawn, 0, p(100, 100), rule("eastWest"))?.boxes ?? [];
  const west = (all: StartBox[]) =>
    all.map((b) => [
      Math.min(...b.boxes[0].map(({ x }) => x)),
      b.startPoints[0].x,
    ]);

  it("takes its start points and its copy along", () => {
    const edit = moveBox(boxes, 0, p(16, 32), rule("eastWest"));
    expect(west(edit.boxes)).toEqual([
      [80, 116],
      [752, 908],
    ]);
    expect(edit.boxes[1].boxes[0][0]).toEqual(p(944, 96));
    expect(edit.boxes[1].startPoints).toEqual([p(908, 132)]);
    expect(edit.selected).toEqual({ kind: "box", box: 0 });
    // The copy is as good a one to move.
    expect(moveBox(edit.boxes, 1, p(16, -32), rule("eastWest")).boxes).toEqual(
      boxes,
    );
  });

  it("leaves the copy alone with the switch off", () => {
    const edit = moveBox(boxes, 0, p(16, 0), rule("eastWest", false));
    expect(edit.boxes[1]).toEqual(boxes[1]);
  });

  it("keeps its shape at the edge of the map", () => {
    const edit = moveBox(boxes, 0, p(-500, 5000), rule("eastWest"));
    expect(edit.boxes[0].boxes[0]).toEqual([
      ...[p(0, 960), p(192, 960), p(192, 1024), p(0, 1024)],
    ]);
  });

  it("moves two shapes that mirror each other the same way", () => {
    const both = [
      { ...drawn[0], boxes: [drawn[0].boxes[0], drawn[1].boxes[0]] },
    ];
    const edit = moveBox(both, 0, p(16, 0), rule("eastWest"));
    expect(edit.boxes[0].boxes.map(([first]) => first.x)).toEqual([80, 976]);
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

describe("spadsCommands", () => {
  const box = (...shapes: [number, number][][]): StartBox => ({
    nameLong: "",
    nameShort: "",
    startPoints: [],
    boxes: shapes.map((s) => s.map(([x, z]) => ({ x, z }))),
  });
  const square: [number, number][] = [
    [0, 0],
    [1000, 0],
    [1000, 1000],
    [0, 1000],
  ];

  it("clears, then adds a rectangle on the 0 to 200 grid", () => {
    expect(spadsCommands([box(square)], 4000, 2000)).toEqual({
      lines: ["!clearbox", "!addbox 0 0 50 100 1"],
      reshaped: 0,
    });
  });

  it("gives a five cornered box the rectangle round it, rounded outward", () => {
    const five = box([
      [1001, 1001],
      [2001, 1001],
      [2500, 1500],
      [2001, 2001],
      [1001, 2001],
    ]);
    expect(spadsCommands([five], 4000, 4000)).toEqual({
      lines: ["!clearbox", "!addbox 50 50 125 101 1"],
      reshaped: 1,
    });
  });

  it("gives 200 for a box touching the east edge", () => {
    const east = box([
      [7000, 0],
      [8192, 0],
      [8192, 8192],
      [7000, 8192],
    ]);
    expect(spadsCommands([east], 8192, 8192).lines[1]).toBe(
      "!addbox 170 0 200 200 1",
    );
  });

  it("holds both shapes of a box, and counts teams in list order", () => {
    const two = box(square, [
      [3000, 3000],
      [4000, 3000],
      [4000, 4000],
      [3000, 4000],
    ]);
    expect(spadsCommands([box(square), two], 4000, 4000)).toEqual({
      lines: ["!clearbox", "!addbox 0 0 50 50 1", "!addbox 0 0 200 200 2"],
      reshaped: 1,
    });
  });
});

describe("boxes in a ring", () => {
  const RING = rule("ring3");
  const BOX = [p(480, 200), p(560, 200), p(560, 260), p(480, 260)];
  const inside = (boxes: StartBox[]) =>
    boxes
      .flatMap((b) => b.boxes.flat())
      .every((c) => c.x >= 0 && c.z >= 0 && c.x <= 1024 && c.z <= 1024);

  it("change with a copy of a copy", () => {
    let { boxes } = addBox([], BOX, RING);
    expect(boxes).toHaveLength(3);
    boxes = addStartPoint(boxes, 0, p(520, 230), RING)?.boxes ?? [];
    expect(boxes.map((b) => b.startPoints.length)).toEqual([1, 1, 1]);
    // Each time from another one, whose corners are rounded.
    for (const box of [1, 2, 0, 2, 1]) {
      const from = boxes[box].boxes[0][0];
      const to = p(from.x + 11, from.z - 7);
      const next = moveCorner(boxes, { box, shape: 0, corner: 0 }, to, RING);
      for (const [n, one] of next.boxes.entries())
        expect(shapes([one])).not.toEqual(shapes([boxes[n]]));
      boxes = moveBox(next.boxes, box, p(3, 5), RING).boxes;
      expect(boxes).toHaveLength(3);
      const at = boxes[box].startPoints[0];
      boxes =
        moveStartPoint(boxes, { box, point: 0 }, p(at.x + 1, at.z + 1), RING)
          ?.boxes ?? [];
      expect(boxes.map((b) => b.startPoints.length)).toEqual([1, 1, 1]);
    }
    expect(deleteBox(boxes, 1, RING).boxes).toEqual([]);
  });

  it("find each other however their corners are rounded", () => {
    const ring = rule("ring9");
    for (let n = 0; n < 200; n++) {
      const at = p(530 + (n % 20), 180 + Math.floor(n / 20));
      const shape = [at, p(at.x + 60, at.z), p(at.x + 60, at.z + 40)];
      const { boxes } = addBox([], shape, ring);
      expect(boxes).toHaveLength(9);
      for (let box = 0; box < 9; box++)
        expect(deleteBox(boxes, box, ring).boxes).toEqual([]);
    }
  });

  it("have no copy with a corner outside the map", () => {
    const corner = [p(0, 0), p(200, 0), p(200, 200), p(0, 200)];
    const { boxes } = addBox([], corner, RING);
    expect(boxes).toHaveLength(1);
  });

  it("lose a copy that leaves the map, and get it back with its start", () => {
    const placed = addBox([], BOX, RING).boxes;
    const made = addStartPoint(placed, 0, p(520, 230), RING)?.boxes ?? [];
    const out = moveBox(made, 0, p(-480, -200), RING);
    expect(out.boxes.length).toBeLessThan(3);
    expect(inside(out.boxes)).toBe(true);
    expect(out.selected).toEqual({ kind: "box", box: 0 });
    const back = moveBox(out.boxes, 0, p(480, 200), RING);
    expect(back.boxes).toHaveLength(3);
    expect(back.boxes.map((b) => b.startPoints.length)).toEqual([1, 1, 1]);
  });

  it("lose a copy when a corner takes it off the map", () => {
    const { boxes } = addBox([], BOX, RING);
    const last = boxes.length - 1;
    const to = p(0, 0);
    const at = { box: last, shape: 0, corner: 0 };
    const out = moveCorner(boxes, at, to, RING);
    expect(out.boxes.length).toBeLessThan(3);
    expect(inside(out.boxes)).toBe(true);
    const { selected } = out;
    expect(selected?.kind).toBe("corner");
    if (selected?.kind === "corner")
      expect(out.boxes[selected.box].boxes[0][selected.corner]).toEqual(to);
  });

  it("stay whole at the edge of the map", () => {
    const wide = [p(0, 480), p(60, 480), p(60, 540), p(0, 540)];
    const ring = rule("ring8");
    const { boxes } = addBox([], wide, ring);
    const count = boxes.length;
    expect(count).toBeGreaterThan(1);
    // From each in turn: a rounded corner does not count as off the map.
    for (let box = 0; box < count; box++)
      expect(moveBox(boxes, box, p(0, 0), ring).boxes).toHaveLength(count);
  });

  it("puts a start point in no box when its copy is off the map", () => {
    const west = [p(0, 400), p(100, 400), p(100, 700), p(0, 700)];
    const corner = [p(900, 0), p(1024, 0), p(1024, 200), p(900, 200)];
    const off = rule("none");
    const both = addBox(addBox([], corner, off).boxes, west, off).boxes;
    // A third of a turn takes the corner's point past the west or south edge.
    const next = addStartPoint(both, 0, p(1000, 20), RING)?.boxes ?? [];
    expect(next.map((b) => b.startPoints.length)).toEqual([1, 0]);
  });
});
