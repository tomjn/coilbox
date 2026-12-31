import { describe, expect, it } from "vitest";
// @ts-expect-error The code of the mockup has no types.
import { LAYOUTS } from "../../scripts/indoor-kit/layouts.js";
import {
  findChains,
  grow,
  makeGrid,
  oct,
  rect,
  // @ts-expect-error The code of the mockup has no types.
} from "../../scripts/indoor-kit/world.js";
import type { Hall, MapPoint, Room, RoomDoor, RoomShape } from "./mapDoc";
import { randomRooms } from "./randomRooms";
import {
  type Chain,
  DROP,
  END,
  edgeKind,
  FLOOR,
  LAND,
  LEAST_SOLID,
  type RoomGrid,
  type Run,
  roomGrid,
  roomRuns,
  SOLID,
  sharpCorners,
  stateAt,
  thinSolid,
} from "./roomGrid";
import { isSound, outlineOf, SQUARE, STEP } from "./roomShapes";

type Pair = [number, number];

/** A room from corners in squares. */
const room = (id: string, corners: Pair[], over: Partial<Room> = {}): Room => ({
  ...{ id, kind: "room", is: "floor" },
  corners: corners.map(([x, z], n) => ({
    ...{ id: `c${n + 1}`, x: x * SQUARE, z: z * SQUARE },
  })),
  ...over,
});
const box = (
  id: string,
  [x, z, x1, z1]: number[],
  over: Partial<Room> & { cut?: number } = {},
): Room => {
  const { cut, ...rest } = over;
  const made = room(id, rect(x, z, x1, z1), rest);
  if (!cut) return made;
  return {
    ...made,
    corners: made.corners.map((one) => ({ ...one, cut: cut * SQUARE })),
  };
};
const hall = (id: string, points: Pair[], over: Partial<Hall> = {}): Hall => ({
  ...{ id, kind: "hall", is: "floor", width: 128 },
  points: points.map(([x, z], n) => ({
    ...{ id: `c${n + 1}`, x: x * SQUARE, z: z * SQUARE },
  })),
  ...over,
});
const door = (over: Partial<RoomDoor>): RoomDoor => ({
  ...{ id: "d", from: "c1", at: 0, width: 96, state: "open" },
  ...over,
});

const SIZE = { width: 16 * SQUARE, height: 16 * SQUARE };
const lay = (...shapes: RoomShape[]) => {
  const grid = roomGrid({ shapes }, SIZE);
  return { grid, chains: roomRuns(grid, { shapes }) };
};
const at = (grid: RoomGrid, x: number, z: number) =>
  stateAt(grid, { x: x * SQUARE, z: z * SQUARE });
const squares = ({ x, z }: MapPoint) => `${x / SQUARE},${z / SQUARE}`;
/** Where each run starts and ends, in squares. */
const placesOf = ({ runs }: Chain) =>
  runs.map(({ from, to }) => `${squares(from)} ${squares(to)}`);

const BORDER = 2 * SQUARE;
const DROP_ALL = (across: number, down: number) =>
  box("drop", [0, 0, across, down], { is: "drop" });

/** The rooms of the mockup's military base, with its cut corners as cuts. */
function militaryShapes(): RoomShape[] {
  const cutBox = (id: string, [x, z, w, h, cut]: number[], over = {}) =>
    box(id, [x - w, z - h, x + w, z + h], { cut, ...over });
  const inside = { border: BORDER };
  return [
    DROP_ALL(72, 46),
    box("top", [22, 13, 34, 16], { is: "solid" }),
    cutBox("bay", [27, 22, 7, 5, 2], inside),
    cutBox("mag", [28, 9, 4, 3, 1], inside),
    hall(
      "neck",
      [
        [28, 12],
        [28, 17],
      ],
      inside,
    ),
    box("gate", [16, 20, 20, 24], inside),
    hall(
      "east",
      [
        [34, 23],
        [36, 23],
      ],
      inside,
    ),
    box("sdoor", [30, 27, 32, 29]),
    cutBox("hub", [45, 23, 5, 4, 1]),
    cutBox("command", [46, 10, 6, 4, 2]),
    cutBox("gen", [58, 25, 4, 4, 2]),
    cutBox("south", [45, 36, 6, 4, 2]),
    cutBox("pad", [8, 14, 4, 4, 2]),
    cutBox("comms", [58, 10, 3, 3, 1]),
    cutBox("fuel", [31, 36, 4, 3, 1]),
    box("b1", [36, 22, 40, 24]),
    box("b2", [45, 14, 47, 19]),
    hall("b3", [
      [50, 24],
      [54, 24],
    ]),
    box("b4", [44, 27, 46, 32]),
    hall("b5", [
      [55, 28],
      [50, 33],
    ]),
    box("b6", [52, 9, 55, 11]),
    box("b7", [35, 35, 39, 37]),
    box("b8", [30, 29, 32, 33]),
    box("rock", [14, 19, 16, 25], { is: "land" }),
  ];
}

function flagshipShapes(): RoomShape[] {
  const { OX, OY } = LAYOUTS.flagship;
  const by = ([x, z]: Pair): Pair => [x + OX, z + OY];
  const poly = (id: string, corners: Pair[], over: Partial<Room> = {}) =>
    room(id, corners.map(by), over);
  const solid = { is: "solid" };
  const inside = { border: BORDER };
  const cutBox = (id: string, [x, z, w, h, cut]: number[]) =>
    box(id, [...by([x - w, z - h]), ...by([x + w, z + h])], { cut, ...inside });
  const passage = (id: string, points: Pair[], over = {}) =>
    hall(id, points.map(by), over);
  // The mockup makes the solid round a slanted hall in a way of its own.
  const [spine, bow] = [
    [
      [11.5, 29.5],
      [13.5, 31.5],
      [20.5, 24.5],
      [18.5, 22.5],
    ],
    [
      [44, 14],
      [46, 16],
      [49, 13],
      [47, 11],
    ],
  ].map((corners) => grow(corners, 2) as Pair[]);
  return [
    DROP_ALL(72, 46),
    poly("spine solid", spine, solid),
    poly("bow solid", bow, solid),
    poly(
      "nose",
      [
        [58, 4],
        [62, 7],
        [62, 11],
        [58, 14],
      ],
      solid,
    ),
    poly("tail", rect(0, 28, 3, 38), solid),
    poly(
      "fin",
      [
        [30, 2],
        [36, 2],
        [40, 6],
        [40, 12],
        [32, 12],
      ],
      solid,
    ),
    poly(
      "keel",
      [
        [4, 21],
        [9, 21],
        [9, 27],
        [6, 27],
      ],
      solid,
    ),
    cutBox("engine", [9, 33, 5, 4, 2]),
    passage("spine", [
      [12.5, 30.5],
      [19.5, 23.5],
    ]),
    cutBox("atrium", [24, 19, 6, 6, 3]),
    cutBox("gallery", [24, 7, 6, 3, 1]),
    passage(
      "neck",
      [
        [24, 10],
        [24, 13],
      ],
      inside,
    ),
    passage(
      "east",
      [
        [30, 19],
        [36, 19],
      ],
      inside,
    ),
    cutBox("reactor", [41, 19, 5, 5, 2]),
    passage("bow", [
      [45, 15],
      [48, 12],
    ]),
    cutBox("bridge", [52, 9, 5, 4, 2]),
    passage(
      "south",
      [
        [24, 25],
        [24, 31],
      ],
      inside,
    ),
    cutBox("stasis", [24, 34, 7, 3, 1]),
    cutBox("hangar", [44, 33, 6, 4, 2]),
    passage(
      "drop",
      [
        [41, 24],
        [41, 29],
      ],
      inside,
    ),
    cutBox("armoury", [13, 17, 3, 3, 1]),
    passage(
      "west",
      [
        [16, 19],
        [18, 19],
      ],
      inside,
    ),
    passage(
      "link",
      [
        [31, 34],
        [38, 34],
      ],
      inside,
    ),
    passage(
      "aft",
      [
        [14, 34],
        [17, 34],
      ],
      inside,
    ),
    poly("shaft", oct(41, 19, 2, 2, 1), { is: "drop" }),
    poly("mouth", rect(50, 31, 54, 35), { is: "drop" }),
  ];
}

describe("the layouts of the mockup", () => {
  // Its names in the order void, mass, floor, rock.
  const OURS = [DROP, SOLID, FLOOR, LAND];
  const { military } = LAYOUTS;
  const layouts = [
    ["flagship", LAYOUTS.flagship, flagshipShapes()],
    // The first is the irregular rock, which is no room.
    ["military", { ...military, ops: military.ops.slice(1) }, militaryShapes()],
  ] as const;

  it.each(layouts)("lays the %s as the mockup does", (_, layout, shapes) => {
    const [across, down] = layout.size;
    const size = { width: across * SQUARE, height: down * SQUARE };
    const grid = roomGrid({ shapes }, size);
    const theirs = makeGrid(layout);
    expect(grid).toMatchObject({ across, down });
    // Ours has no gaps that are too narrow for wall pieces, which the mockup leaves.
    const isFilled = (state: number, n: number) =>
      state === SOLID && [DROP, LAND].includes(OURS[theirs.S[n]]);
    const wrong = Array.from(grid.state).flatMap((state, n) =>
      state === OURS[theirs.S[n]] || isFilled(state, n)
        ? []
        : [`${(n >> 2) % across} ${n >> 2}`],
    );
    expect(wrong).toEqual([]);
  });

  it.each(layouts)(
    "finds the edges of the %s that it does",
    (_, layout, shapes) => {
      const [across, down] = layout.size;
      const size = { width: across * SQUARE, height: down * SQUARE };
      const chains = roomRuns(roomGrid({ shapes }, size), { shapes });
      // Step by step, because where two edges touch the mockup breaks a run in two.
      const line = (kind: string, a: MapPoint, b: MapPoint) => {
        const long = Math.max(Math.abs(b.x - a.x), Math.abs(b.z - a.z));
        const [x, z] = [(b.x - a.x) / long, (b.z - a.z) / long];
        return Array.from({ length: long / STEP }, (_, n) => {
          const at = { x: a.x + x * n * STEP, z: a.z + z * n * STEP };
          return `${kind} ${squares(at)} ${x} ${z}`;
        });
      };
      const names: Record<string, string> = { edge: "deck" };
      // The mockup has a wall between solid and rock, and nothing between floor and rock.
      // Ours has fewer hulls, because of the gaps that it fills.
      const isAlike = ({ inner, outer }: Run) =>
        inner !== SOLID && inner !== LAND && outer !== LAND;
      const ours = chains
        .flatMap(({ runs }) => runs)
        .filter(isAlike)
        .flatMap((run) => line(edgeKind(run), run.from, run.to));
      const isRock = (p: MapPoint) =>
        layout !== LAYOUTS.flagship &&
        p.x >= 14 * SQUARE &&
        p.x <= 16 * SQUARE &&
        p.z >= 19 * SQUARE &&
        p.z <= 25 * SQUARE;
      const theirs = findChains(makeGrid(layout)).flatMap(
        (chain: { cat: string; runs: { p: Pair; q: Pair }[] }) =>
          chain.runs.flatMap(({ p, q }) => {
            if (chain.cat === "hull") return [];
            const [a, b] = [p, q].map(([x, z]) => ({ x, z }));
            if (isRock(a) && isRock(b)) return [];
            return line(names[chain.cat] ?? chain.cat, a, b);
          }),
      );
      expect(ours.toSorted()).toEqual(theirs.toSorted());
      expect(ours.length).toBeGreaterThan(100);
      expect(sharpCorners(chains)).toEqual([]);
    },
  );

  it("closes the rooms of the base from above and leaves its decks open", () => {
    const shapes = militaryShapes();
    const grid = roomGrid(
      { shapes },
      { width: 72 * SQUARE, height: 46 * SQUARE },
    );
    const roofedAt = (x: number, z: number) =>
      grid.roofed[(Math.floor(z) * grid.across + Math.floor(x)) * 4];
    expect([roofedAt(27, 22), roofedAt(28, 9), roofedAt(35, 23)]).toEqual([
      1, 1, 1,
    ]);
    expect([roofedAt(45, 23), roofedAt(38, 23), roofedAt(8, 14)]).toEqual([
      0, 0, 0,
    ]);
  });
});

describe("the edges of one shape", () => {
  it("goes round a rectangle clockwise with the floor on the right", () => {
    const { chains } = lay(box("a", [2, 3, 6, 5]));
    expect(chains).toHaveLength(1);
    expect(chains[0].closed).toBe(true);
    expect(placesOf(chains[0])).toEqual([
      "2,3 6,3",
      "6,3 6,5",
      "6,5 2,5",
      "2,5 2,3",
    ]);
    expect(chains[0].runs[0]).toEqual({
      ...{ inner: FLOOR, outer: LAND, slanted: false, steps: 8 },
      ...{ from: { x: 128, z: 192 }, to: { x: 384, z: 192 } },
      sides: [{ shape: "a", from: "c1", at: 0, steps: 8 }],
    });
  });

  it("cuts corners back, and says which side is the cut one", () => {
    const { chains } = lay(box("a", [2, 2, 6, 6], { cut: 1 }));
    expect(placesOf(chains[0])).toEqual([
      ...["3,2 5,2", "5,2 6,3", "6,3 6,5", "6,5 5,6"],
      ...["5,6 3,6", "3,6 2,5", "2,5 2,3", "2,3 3,2"],
    ]);
    expect(
      chains[0].runs.map(({ sides, slanted }) => [slanted, sides]),
    ).toEqual(
      [2, 3, 4, 1].flatMap((next, n) => [
        [false, [{ shape: "a", from: `c${n + 1}`, at: 2, steps: 4 }]],
        [true, [{ shape: "a", from: `c${next}`, on: "cut", at: 0, steps: 2 }]],
      ]),
    );
  });

  it("lets two cuts that are too long meet", () => {
    const { chains } = lay(box("a", [2, 2, 6, 6], { cut: 9 }));
    expect(placesOf(chains[0])).toEqual([
      "4,2 6,4",
      "6,4 4,6",
      "4,6 2,4",
      "2,4 4,2",
    ]);
    const one = box("a", [2, 2, 5, 6]);
    one.corners[0].cut = 9 * SQUARE;
    one.corners[1].cut = SQUARE;
    expect(outlineOf(one).polygons[0].map(squares)).toEqual([
      ...["2,4", "4,2", "4,2", "5,3"],
      ...["5,6", "2,6"],
    ]);
  });

  it("lays a slanted hall 1.41 times as wide, through the middles of squares", () => {
    const { grid, chains } = lay(
      hall("a", [
        [3.5, 8.5],
        [7.5, 4.5],
      ]),
    );
    expect(placesOf(chains[0])).toEqual(
      [
        "6.5,3.5 8.5,5.5",
        "8.5,5.5 4.5,9.5",
        "4.5,9.5 2.5,7.5",
        "2.5,7.5 6.5,3.5",
      ].toSorted(
        (a, b) =>
          placesOf(chains[0]).indexOf(a) - placesOf(chains[0]).indexOf(b),
      ),
    );
    const [run] = chains[0].runs.filter(({ sides }) => sides[0].on === "right");
    expect(run.sides).toEqual([
      { shape: "a", from: "c1", on: "right", at: 0, steps: 8 },
    ]);
    expect(at(grid, 5.5, 6.4)).toBe(FLOOR);
  });

  it("fills the corners of a hall with bends", () => {
    const { chains } = lay(
      hall("a", [
        [2, 4],
        [8, 4],
        [8, 9],
        [12, 13],
      ]),
    );
    expect(chains).toHaveLength(1);
    const places = new Set(placesOf(chains[0]));
    expect(places).toEqual(
      new Set([
        ...["2,3 9,3", "9,3 9,8", "9,8 13,12", "13,12 11,14"],
        ...["11,14 7,10", "7,10 7,5", "7,5 2,5", "2,5 2,3"],
      ]),
    );
    const outer = chains[0].runs.find(({ from }) => squares(from) === "2,3");
    expect(outer?.sides).toEqual([
      { shape: "a", from: "c1", on: "left", at: 0, steps: 14 },
    ]);
    // The longer side of the bend is on the right of the second stretch.
    const right = chains[0].runs.find(({ from }) => squares(from) === "7,10");
    expect(right?.sides).toEqual([
      { shape: "a", from: "c2", on: "right", at: 2, steps: 10 },
    ]);
  });
});

describe("shapes over each other", () => {
  const inside = { border: SQUARE };

  it("does not shut a hall with the solid round the rooms at its ends", () => {
    const { grid, chains } = lay(
      hall(
        "h",
        [
          [4, 6],
          [12, 6],
        ],
        inside,
      ),
      box("a", [2, 4, 5, 8], inside),
      box("b", [10, 4, 13, 8], inside),
    );
    for (let x = 2.5; x < 13; x++) expect(at(grid, x, 5.5)).toBe(FLOOR);
    const walls = chains.filter(({ runs }) => edgeKind(runs[0]) === "wall");
    expect(walls).toHaveLength(1);
    expect(at(grid, 7.5, 4.5)).toBe(SOLID);
    expect(at(grid, 7.5, 3.5)).toBe(LAND);
    // The rooms were drawn last, so the wall across the mouth of the hall is on none.
    expect(grid.roofed[(5 * 16 + 7) * 4]).toBe(1);
  });

  it("cuts a hole with a drop and gives the ground back with land", () => {
    const { grid, chains } = lay(
      box("a", [2, 2, 12, 12], inside),
      box("b", [4, 4, 6, 6], { is: "drop" }),
      box("c", [8, 8, 10, 10], { is: "land" }),
    );
    expect([at(grid, 5.5, 5.2), at(grid, 9.5, 9.2)]).toEqual([DROP, LAND]);
    const decks = chains.filter(({ runs }) => edgeKind(runs[0]) === "deck");
    expect(decks.map(({ runs }) => runs[0].outer)).toEqual([DROP]);
    // The way out to land is open, and gets no rail.
    const open = chains.filter(({ runs }) => edgeKind(runs[0]) === "open");
    expect(open.map(({ runs }) => runs.length)).toEqual([4]);
    // Round a hole the floor is on the right, so it goes the other way.
    expect(placesOf(decks[0])).toHaveLength(4);
    expect(placesOf(decks[0])).toContain("6,4 4,4");
  });

  it("lays nothing for a kind or a word of a later version", () => {
    const ramp = { id: "r", kind: "ramp", level: 2 };
    const { grid } = lay(ramp, box("a", [2, 2, 4, 4], { is: "glass" }));
    expect(new Set(grid.state)).toEqual(new Set([LAND]));
  });

  it("gives a floor at the end of the map an edge there", () => {
    const { chains } = lay(box("a", [-2, 4, 3, 6]));
    expect(chains.map(({ closed, runs }) => [closed, runs[0].outer])).toEqual(
      expect.arrayContaining([
        [false, LAND],
        [false, END],
      ]),
    );
    expect(chains).toHaveLength(2);
  });

  it("names the upper of two shapes that have a side at one place", () => {
    const solid = box("s", [2, 1, 4, 2], { is: "solid" });
    const { chains } = lay(box("a", [2, 2, 8, 4]), solid);
    const wall = chains.find(({ runs }) => edgeKind(runs[0]) === "wall");
    expect(wall?.runs[0].sides).toEqual([
      { shape: "s", from: "c3", at: 0, steps: 4 },
    ]);
  });

  it("keeps the edges of two floors apart that touch at a corner", () => {
    const { grid, chains } = lay(
      box("s", [1, 1, 9, 9], { is: "solid" }),
      box("a", [3, 3, 5, 5]),
      box("b", [5, 5, 7, 7]),
    );
    const walls = chains.filter(({ runs }) => edgeKind(runs[0]) === "wall");
    expect(walls.map(({ closed, runs }) => [closed, runs.length])).toEqual([
      [true, 4],
      [true, 4],
    ]);
    expect(thinSolid(grid).map(squares)).toEqual(["5,5"]);
  });
});

describe("closed rooms and decks", () => {
  const roofs = (...shapes: RoomShape[]) => {
    const { grid } = lay(
      box("drop", [0, 0, 16, 16], { is: "drop" }),
      ...shapes,
    );
    return (x: number, z: number) =>
      grid.roofed[(Math.floor(z) * 16 + Math.floor(x)) * 4];
  };

  it("goes by the solid round a floor that has no border", () => {
    const solid = box("s", [1, 1, 9, 9], { is: "solid" });
    const roofed = roofs(
      solid,
      box("a", [2, 2, 8, 8]),
      box("b", [9, 9, 13, 13]),
    );
    expect([roofed(5, 5), roofed(11, 11)]).toEqual([1, 0]);
  });

  it("keeps a deck open that has a pillar of solid in it", () => {
    const roofed = roofs(
      box("a", [2, 2, 12, 12]),
      box("s", [5, 5, 7, 7], { is: "solid" }),
    );
    expect(roofed(3, 3)).toBe(0);
  });

  it("makes a floor that lies in another what that is", () => {
    const roofed = roofs(
      box("a", [1, 1, 7, 7], { border: SQUARE }),
      box("b", [3, 3, 5, 5]),
      box("c", [9, 9, 15, 15]),
      box("d", [11, 11, 13, 13]),
    );
    expect([roofed(4, 4), roofed(12, 12)]).toEqual([1, 0]);
  });
});

describe("doors", () => {
  const inside = { border: SQUARE };
  const room1 = (doors: RoomDoor[]) =>
    box("a", [2, 4, 6, 10], { ...inside, doors });

  it("opens the solid between two rooms", () => {
    const east = door({ from: "c2", at: 6 });
    const { grid } = lay(room1([east]), box("b", [8, 4, 12, 10], inside));
    for (const x of [6.5, 7.5])
      expect([6.5, 7.5].map((z) => at(grid, x, z))).toEqual([FLOOR, FLOOR]);
    expect([5.5, 8.5].map((z) => at(grid, 7.5, z))).toEqual([SOLID, SOLID]);
    expect(grid.doors).toEqual([
      {
        ...{ id: "d", shape: "a", state: "open", slanted: false },
        ...{ from: { x: 384, z: 384 }, to: { x: 384, z: 512 } },
        ...{ clear: 96, top: 57 },
      },
    ]);
    expect(grid.roofed[(6 * 16 + 7) * 4]).toBe(1);
  });

  it.each([
    [192, 3, 3],
    [320, 2, 2],
  ])("opens a wider one of %i", (width, from) => {
    const tall = (id: string, x: number, doors: RoomDoor[] = []) =>
      box(id, [x, 1, x + 3, 13], { ...inside, doors });
    const { grid } = lay(
      tall("a", 2, [door({ from: "c2", at: 12, width })]),
      tall("b", 7, []),
    );
    const open = Array.from({ length: 14 }, (_, z) => at(grid, 5.5, z + 0.5));
    const squaresOpen = open.filter((state) => state === FLOOR).length;
    expect(squaresOpen).toBe({ 192: 4, 320: 6 }[width]);
    expect(at(grid, 5.5, 7.5 - from + 0.5)).toBe(FLOOR);
  });

  it("opens nothing towards a drop", () => {
    const east = door({ from: "c2", at: 6 });
    const { grid } = lay(
      box("x", [0, 0, 16, 16], { is: "drop" }),
      room1([east]),
    );
    expect(grid.doors[0].trouble).toBe("nowhere");
    expect(at(grid, 6.5, 7.2)).toBe(SOLID);
  });

  it("opens an outer wall to the land outside", () => {
    const wide = door({ from: "c2", at: 6 });
    const { grid, chains } = lay(room1([wide]));
    expect(grid.doors[0].trouble).toBeUndefined();
    expect([6.5, 7.5].map((z) => at(grid, 6.5, z))).toEqual([FLOOR, FLOOR]);
    expect(at(grid, 7.5, 6.5)).toBe(LAND);
    const open = chains
      .flatMap(({ runs }) => runs)
      .filter((run) => edgeKind(run) === "open");
    expect(open.map(({ from, to }) => [from, to].map(squares))).toEqual([
      ["7,6", "7,8"],
    ]);
  });

  it("opens nothing at the end of the map", () => {
    const { grid } = lay(
      box("a", [11, 4, 15, 10], {
        ...inside,
        doors: [door({ from: "c2", at: 6 })],
      }),
    );
    expect(grid.doors[0].trouble).toBe("nowhere");
    expect(at(grid, 15.5, 6.5)).toBe(SOLID);
  });

  it("is loose in a side that has no wall beside it", () => {
    const east = door({ from: "c2", at: 6 });
    const beside = lay(room1([east]), box("b", [6, 4, 12, 10]));
    expect(beside.grid.doors[0].trouble).toBe("loose");
    const { border: _, ...bare } = room1([east]);
    expect(lay(bare).grid.doors[0].trouble).toBe("loose");
    // The opening that a later door makes counts too.
    const two = lay(
      room1([
        door({ from: "c2", at: 4 }),
        door({ id: "e", from: "c2", at: 8 }),
      ]),
    );
    expect(two.grid.doors.map(({ trouble }) => trouble)).toEqual([
      "loose",
      "loose",
    ]);
  });

  it("stands at the end of a hall that leads to land", () => {
    const passage = hall(
      "h",
      [
        [2, 5],
        [9, 5],
      ],
      { doors: [door({ at: 14 })] },
    );
    const walls = [
      box("n", [2, 3, 10, 4], { is: "solid" }),
      box("s", [2, 6, 10, 7], { is: "solid" }),
    ];
    const { grid } = lay(...walls, passage);
    expect(grid.doors[0].trouble).toBeUndefined();
  });

  it("opens a slanted wall, and goes up to one", () => {
    const { grid } = lay(
      box("s", [0, 0, 16, 16], { is: "solid" }),
      {
        ...box("a", [2, 2, 8, 8], { cut: 3 }),
        doors: [door({ from: "c3", on: "cut", at: 3 })],
      },
      box("b", [9, 9, 15, 15], { cut: 2 }),
    );
    expect(grid.doors[0]).toMatchObject({ slanted: true, clear: 96 });
    expect(grid.doors[0].trouble).toBeUndefined();
    expect(squares(grid.doors[0].from)).toBe("7.5,5.5");
    expect(squares(grid.doors[0].to)).toBe("5.5,7.5");
    for (const by of [6.6, 7.4, 8.3, 9.4])
      expect(at(grid, by, by + 0.1)).toBe(FLOOR);
    expect(at(grid, 8.6, 6)).toBe(SOLID);
  });

  it("goes through the slanted part of the wall opposite", () => {
    const { grid } = lay(
      room1([door({ from: "c2", at: 8 })]),
      // Its cut corner is across from the door.
      {
        ...box("b", [8, 2, 14, 10], inside),
        corners: box("b", [8, 2, 14, 10], { cut: 2 }).corners,
      },
    );
    expect(grid.doors[0].trouble).toBeUndefined();
    expect(at(grid, 8.1, 8.8)).toBe(FLOOR);
  });

  it("does not make a hall wider that is behind a wider door", () => {
    const { grid } = lay(
      box("a", [1, 2, 4, 12], {
        ...inside,
        doors: [door({ from: "c2", at: 10, width: 320 })],
      }),
      hall(
        "h",
        [
          [5, 7],
          [12, 7],
        ],
        { border: BORDER },
      ),
      box("b", [12, 2, 15, 12], inside),
    );
    expect(grid.doors[0].trouble).toBeUndefined();
    expect(at(grid, 4.5, 4.5)).toBe(FLOOR);
    expect(at(grid, 8.5, 5.5)).toBe(SOLID);
  });

  it("holds a door in the middle of a side that is too short, and says so", () => {
    const { grid } = lay(
      box("a", [2, 4, 6, 7], {
        ...inside,
        doors: [door({ from: "c2", at: 40, width: 192 })],
      }),
      box("b", [7, 1, 12, 12], inside),
    );
    expect(grid.doors[0].trouble).toBe("short");
    expect(grid.doors[0].from).toEqual({ x: 384, z: 192 });
  });

  it("stands across a hall and opens nothing", () => {
    const across = door({ from: "c1", at: 5 });
    const passage = hall(
      "h",
      [
        [2, 5],
        [9, 5],
      ],
      { ...inside, doors: [across] },
    );
    const { grid } = lay(passage);
    expect(grid.doors).toEqual([
      {
        ...{ id: "d", shape: "h", state: "open", slanted: false },
        ...{ from: { x: 288, z: 256 }, to: { x: 288, z: 384 } },
        ...{ clear: 96, top: 57 },
      },
    ]);
    const plain = lay({ ...passage, doors: [] }).grid;
    expect(grid.state).toEqual(plain.state);
  });

  it.each([
    ["short", 192, []],
    ["loose", 96, [box("b", [3, 2, 8, 9])]],
    ["nowhere", 96, [box("b", [3, 2, 8, 9], { is: "drop" })]],
  ] as const)(
    "says that a door across a hall is %s",
    (trouble, width, over) => {
      const passage = hall(
        "h",
        [
          [2, 5],
          [9, 5],
        ],
        { ...inside, doors: [door({ at: 6, width })] },
      );
      expect(lay(passage, ...over).grid.doors[0].trouble).toBe(trouble);
    },
  );

  it("stands across a hall that crosses itself, and is loose where it does", () => {
    const loop = hall(
      "h",
      [
        [2, 6],
        [10, 6],
        [10, 12],
        [6, 12],
        [6, 2],
      ],
      {
        border: SQUARE,
        doors: [
          door({ id: "west", at: 4 }),
          door({ id: "south", from: "c4", at: 6 }),
          door({ id: "crossing", at: 8 }),
        ],
      },
    );
    expect(isSound(loop)).toBe(true);
    const { grid, chains } = lay(loop);
    expect(grid.doors.map(({ id, trouble }) => [id, trouble])).toEqual([
      ["west", undefined],
      ["south", undefined],
      ["crossing", "loose"],
    ]);
    // The solid that it goes round has the right side of each stretch on it.
    const round = chains.find((one) => placesOf(one).includes("9,7 7,7"));
    const sides = round?.runs.flatMap(({ sides }) => sides) ?? [];
    expect(sides.map(({ from, on, steps }) => [from, on, steps])).toEqual(
      expect.arrayContaining([
        ["c1", "right", 4],
        ["c2", "right", 8],
        ["c3", "right", 4],
        ["c4", "right", 8],
      ]),
    );
    expect(sides).toHaveLength(4);
  });

  it("has no side off the grid to be on", () => {
    const own = box("a", [2, 2, 8, 8], { doors: [door({ id: "a", at: 6 })] });
    const across = hall(
      "h",
      [
        [2, 11],
        [8, 11],
      ],
      { doors: [door({ id: "h", at: 6 })] },
    );
    expect(lay(own, across).grid.lostDoors).toEqual([]);
    const aside = <T extends MapPoint>(all: T[]) =>
      all.map((one) => ({ ...one, z: one.z + SQUARE / 4 }));
    const { grid } = lay(
      { ...own, corners: aside(own.corners) },
      { ...across, points: aside(across.points) },
    );
    expect([grid.doors, grid.lostDoors]).toEqual([[], ["a", "h"]]);
    expect(at(grid, 5, 5.2)).toBe(FLOOR);
  });

  it("names a door whose side is gone", () => {
    const { grid } = lay(room1([door({ from: "c9" })]));
    expect([grid.doors, grid.lostDoors]).toEqual([[], ["d"]]);
  });
});

describe("solid that is too thin to hide the ground in it", () => {
  const solid = box("s", [0, 0, 16, 16], { is: "solid" });
  const slanted = (id: string, x: number) =>
    room(id, [
      [x, 4],
      [x + 4, 8],
      [x + 2, 10],
      [x - 2, 6],
    ]);

  it("is not a straight wall, which has at least a whole square", () => {
    expect(LEAST_SOLID).toBeLessThanOrEqual(SQUARE);
    const { grid } = lay(solid, box("a", [2, 2, 5, 9]), box("b", [6, 2, 9, 9]));
    expect(thinSolid(grid)).toEqual([]);
  });

  it("is not the thinnest slanted wall either", () => {
    expect(LEAST_SOLID).toBeLessThanOrEqual(STEP * Math.SQRT2);
    const { grid } = lay(solid, slanted("a", 4), slanted("b", 9));
    expect(at(grid, 7.8, 7.3)).toBe(SOLID);
    expect(thinSolid(grid)).toEqual([]);
  });

  it("is not a corner where a floor touches land or a drop", () => {
    const { grid } = lay(
      solid,
      box("a", [3, 3, 5, 5]),
      box("b", [5, 5, 7, 7], { is: "land" }),
      box("c", [1, 5, 3, 7], { is: "drop" }),
    );
    expect(thinSolid(grid)).toEqual([]);
  });
});

/** Every edge of a grid between two places, worked out a quarter at a time. */
function edgesByHand({ across, down, state }: RoomGrid) {
  const found: string[] = [];
  const put = (a: number, b: number, p: Pair, q: Pair) => {
    if (a === b) return;
    const low = [FLOOR, SOLID, DROP, LAND, END].find((s) => s === a || s === b);
    if (a === END || b === END) if (low !== FLOOR) return;
    const ends = [p, q].map(([x, z]) => `${x},${z}`).toSorted();
    found.push(`${[a, b].toSorted()} ${ends.join(" ")}`);
  };
  const is = (i: number, j: number, q: number) =>
    i < 0 || j < 0 || i >= across || j >= down
      ? END
      : state[(j * across + i) * 4 + q];
  for (let j = 0; j <= down; j++)
    for (let i = 0; i <= across; i++) {
      const [x, z] = [2 * i, 2 * j];
      put(is(i, j, 0), is(i, j - 1, 2), [x, z], [x + 2, z]);
      put(is(i, j, 3), is(i - 1, j, 1), [x, z], [x, z + 2]);
      const corners: Pair[] = [
        [x + 2, z],
        [x + 2, z + 2],
        [x, z + 2],
        [x, z],
      ];
      for (let q = 0; q < 4; q++)
        put(is(i, j, q), is(i, j, (q + 1) % 4), [x + 1, z + 1], corners[q]);
    }
  return found.toSorted();
}

describe("random rooms over each other", () => {
  const size = { width: 24 * SQUARE, height: 20 * SQUARE };
  const seeds = Array.from({ length: 1000 }, (_, n) => n + 1);
  const all = seeds.map((seed) => {
    const rooms = randomRooms(seed, size);
    const grid = roomGrid(rooms, size);
    return { seed, rooms, grid, chains: roomRuns(grid, rooms) };
  });
  const stepOf = ({ from, to, slanted }: Run) => {
    const long = slanted ? 1 : 2;
    return {
      long,
      x: Math.sign(to.x - from.x) * long,
      z: Math.sign(to.z - from.z) * long,
    };
  };

  it("has a run on every edge, and on nothing else", () => {
    for (const { seed, grid, chains } of all) {
      const found = chains.flatMap(({ runs }) =>
        runs.flatMap((run) => {
          const { long, x, z } = stepOf(run);
          return Array.from({ length: run.steps / long }, (_, n) => {
            const a = [run.from.x / STEP + n * x, run.from.z / STEP + n * z];
            const b = [a[0] + x, a[1] + z];
            const ends = [a, b].map((at) => at.join(",")).toSorted();
            return `${[run.inner, run.outer].toSorted()} ${ends.join(" ")}`;
          });
        }),
      );
      expect(found.toSorted(), `seed ${seed}`).toEqual(edgesByHand(grid));
    }
  });

  it("has the inner side on the right and the outer one on the left", () => {
    for (const { seed, grid, chains } of all)
      for (const run of chains.flatMap(({ runs }) => runs)) {
        const { long, x, z } = stepOf(run);
        const near = (side: number) =>
          stateAt(grid, {
            x: run.from.x + (x / long) * 20 - (z / long) * side * 5,
            z: run.from.z + (z / long) * 20 + (x / long) * side * 5,
          });
        expect([near(1), near(-1)], `seed ${seed}`).toEqual([
          run.inner,
          run.outer,
        ]);
      }
  });

  it("starts every run where another ends", () => {
    for (const { seed, chains } of all) {
      const ends = new Map<string, number>();
      const add = (at: MapPoint, by: number) =>
        ends.set(squares(at), (ends.get(squares(at)) ?? 0) + by);
      for (const { closed, runs } of chains) {
        for (const [n, run] of runs.entries()) {
          const next = runs[n + 1] ?? (closed ? runs[0] : undefined);
          if (next) expect(next.from, `seed ${seed}`).toEqual(run.to);
        }
        if (closed) continue;
        // An open chain ends where another starts or ends.
        add(runs[0].from, 1);
        add(runs[runs.length - 1].to, 1);
      }
      for (const [place, count] of ends) {
        const [x, z] = place.split(",").map(Number);
        const isAtEnd = x === 0 || z === 0 || x === 24 || z === 20;
        if (!isAtEnd)
          expect(count, `seed ${seed} at ${place}`).toBeGreaterThan(1);
      }
    }
  });

  it("names only sides that are where the run is", () => {
    for (const { seed, rooms, chains } of all)
      for (const run of chains.flatMap(({ runs }) => runs)) {
        const named = run.sides.reduce((sum, { steps }) => sum + steps, 0);
        expect(named, `seed ${seed}`).toBeLessThanOrEqual(run.steps);
        for (const one of run.sides) {
          const shape = rooms.shapes.find(({ id }) => id === one.shape);
          const side = outlineOf(shape as RoomShape).sides.find(
            ({ from, on }) => from === one.from && on === one.on,
          );
          expect(side, `seed ${seed}`).toBeDefined();
          if (!side) continue;
          const middle = one.at + one.steps / 2;
          const x = side.origin.x + side.dir.x * middle * STEP;
          const z = side.origin.z + side.dir.z * middle * STEP;
          const long = Math.hypot(run.to.x - run.from.x, run.to.z - run.from.z);
          const by =
            Math.hypot(x - run.from.x, z - run.from.z) +
            Math.hypot(x - run.to.x, z - run.to.z);
          expect(by, `seed ${seed}`).toBeCloseTo(long, 6);
        }
      }
  });

  it("has something at both ends of a door in order, and not of a loose one", () => {
    const counts = { order: 0, loose: 0 };
    for (const { seed, grid } of all)
      for (const { id, from, to, trouble } of grid.doors) {
        if (trouble && trouble !== "loose") continue;
        counts[trouble ?? "order"]++;
        const long = Math.hypot(to.x - from.x, to.z - from.z);
        /** Whether all is floor or land round an end, past the line of the door. */
        const isFree = (end: MapPoint, other: MapPoint) => {
          const on = {
            x: (end.x - other.x) / long,
            z: (end.z - other.z) / long,
          };
          return Array.from({ length: 32 }, (_, n) => {
            const angle = ((n + 0.5) / 32) * 2 * Math.PI;
            return { x: Math.cos(angle), z: Math.sin(angle) };
          })
            .filter(({ x, z }) => x * on.x + z * on.z > 0.05)
            .every(({ x, z }) =>
              [FLOOR, LAND].includes(
                stateAt(grid, { x: end.x + x * 6, z: end.z + z * 6 }),
              ),
            );
        };
        const isLoose = isFree(from, to) || isFree(to, from);
        expect(isLoose, `seed ${seed}, door ${id}`).toBe(trouble === "loose");
      }
    expect(Math.min(...Object.values(counts))).toBeGreaterThan(100);
  });
});
