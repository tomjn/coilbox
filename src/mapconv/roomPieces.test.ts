import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  featureName,
  INDOOR_PIECES,
  indoorPiece,
  placedPiece,
} from "@/lego/indoorPieces";
import {
  BORDER,
  box,
  DROP_ALL,
  flagshipShapes,
  hall,
  LAYOUTS,
  militaryShapes,
  type Pair,
  randomBase,
  room,
} from "./layoutRooms";
import type { MapPoint, Room, RoomDoor, RoomShape, Rooms } from "./mapDoc";
import { randomRooms } from "./randomRooms";
import { ROOF_BOXES } from "./roofParts";
import { joinedChains, placeAt, wayOf } from "./roomChains";
import {
  type Chain,
  edgeKind,
  FLOOR,
  isRampart,
  passageWidth,
  roomGrid,
  roomRuns,
  SOLID,
  stateAt,
  thinSolid,
} from "./roomGrid";
import { bayPiece, baysOf, mixFor, ROOM_USES } from "./roomMixes";
import { fillRun, type RoomPiece, roomPieces } from "./roomPieces";
import { SQUARE } from "./roomShapes";

const squares = (across: number, down = across) => ({
  width: across * SQUARE,
  height: down * SQUARE,
});
function dress(
  shapes: RoomShape[],
  size = squares(16),
  more: Partial<Rooms> = {},
) {
  const rooms: Rooms = { height: 64, shapes, ...more };
  const grid = roomGrid(rooms, size);
  return {
    rooms,
    grid,
    chains: roomRuns(grid, rooms),
    ...roomPieces(grid, rooms),
  };
}
type Dressed = ReturnType<typeof dress>;
const door = (over: Partial<RoomDoor>): RoomDoor => ({
  ...{ id: "d", from: "c2", at: 6, width: 96, state: "open" },
  ...over,
});

const FAMILY = {
  ...{ wall: "wall", edge: "deck", hull: "hull", rampart: "rampart" },
} as const;
const kindOf = (run: Chain["runs"][number]) =>
  isRampart(run) ? "rampart" : edgeKind(run);
const LONG = [SQUARE / 2, SQUARE * Math.SQRT1_2];
const wayOfTurn = (rot: number) => (8 - Math.round(rot / 45)) % 8;
const isOnEdge = ({ as, piece }: RoomPiece) =>
  as === "bay" ||
  as === "half" ||
  piece.includes("-corner-") ||
  /^(hull|rampart)-(start|end)-/.test(piece);

const near = ({ x, z }: MapPoint) =>
  [x, z].map((v) => Math.round(v * 10) / 10 + 0).join();

/** The steps of edges that a piece is on: the middle of each, and its way. */
function stepsUnder({ piece, x, z, rot, as }: RoomPiece) {
  const way = wayOfTurn(rot);
  const step = (at: number, own = way, name = piece) => {
    const long = LONG[own & 1];
    const middle = placeAt({ x, z }, own, at * long);
    const kind = FAMILY[name.split("-")[0] as keyof typeof FAMILY];
    return `${kind} ${own} ${near(middle)}`;
  };
  if (as === "half") return [step(0.5)];
  if (as === "bay") return [step(0.5), step(1.5)];
  if (/^\w+-start-/.test(piece)) return [step(0.5)];
  if (/^\w+-end-/.test(piece)) return [step(-0.5)];
  const [, io, turn] = piece.match(/-corner-(in|out)-[od]+(\d+)$/) ?? [];
  const by = (Number(turn) / 45) * (io === "in" ? 1 : -1);
  return [step(-0.5), step(0.5, (way + by + 8) % 8)];
}

const stepsOf = (chains: readonly Chain[]) =>
  chains.flatMap(({ runs }) =>
    runs.flatMap((run) => {
      const kind = kindOf(run);
      if (kind === "open" || kind === "cliff") return [];
      const way = wayOf(run);
      return Array.from({ length: run.steps }, (_, n) => {
        const at = placeAt(run.from, way, (n + 0.5) * LONG[way & 1]);
        return `${kind} ${way} ${near(at)}`;
      });
    }),
  );

/** Each step of a wall, a deck edge and a hull has one piece, and nothing else has any. */
function expectCovered({ pieces, chains }: Dressed, name: string) {
  const covered = pieces.filter(isOnEdge).flatMap(stepsUnder);
  expect(covered.toSorted(), name).toEqual(stepsOf(chains).toSorted());
}

const LAYS: [string, () => Dressed][] = [
  ["military", () => dress(militaryShapes(), squares(72, 46))],
  [
    "flagship",
    () =>
      dress(
        flagshipShapes(),
        squares(...(LAYOUTS.flagship.size as [number, number])),
      ),
  ],
];

describe("the pieces of the two layouts", () => {
  it.each(LAYS)("leave no step of the %s without one", (name, made) => {
    const dressed = made();
    expectCovered(dressed, name);
    expect(dressed.missing).toEqual([]);
  });

  it.each(LAYS)(
    "of the %s have their origin on the floor or on a line",
    (_, made) => {
      const { pieces, grid } = made();
      for (const { piece, x, z, rot } of pieces) {
        const [at] = placedPiece(piece, { x, z }, rot);
        const round = [-1, 1].flatMap((a) =>
          [-1, 1].map((b) => stateAt(grid, { x: at.x + a, z: at.z + b * 2 })),
        );
        const isTop = indoorPiece(piece).category === "Roof";
        expect(round, `${piece} at ${at.x},${at.z}`).toContain(
          isTop || /^(hull|rampart)-/.test(piece) ? SOLID : FLOOR,
        );
      }
    },
  );
});

describe("the pieces of random rooms", () => {
  it("cover every step once", () => {
    const size = squares(24, 20);
    for (let seed = 1; seed <= 200; seed++) {
      const rooms = randomRooms(seed, size);
      expectCovered(dress(rooms.shapes, size), `seed ${seed}`);
    }
    for (let seed = 1; seed <= 100; seed++)
      for (const borders of [
        [64, 64],
        [128, 64],
      ] as Pair[])
        expectCovered(
          dress(randomBase(seed, borders), squares(40)),
          `base ${seed}`,
        );
  });

  it("are all pieces that there are, and none is on an open edge", () => {
    const known = new Set(INDOOR_PIECES.map(({ name }) => name));
    for (let seed = 1; seed <= 100; seed++) {
      const size = squares(24, 20);
      const { pieces } = dress(randomRooms(seed, size).shapes, size);
      for (const { piece } of pieces) expect(known, piece).toContain(piece);
    }
  });
});

/** The part of the plan that a piece takes, as strips along each of its edges: from `front` on
 *  the inner side to `back` on the other. */
const DEPTH = {
  ...{ wall: [10, 14.5], deck: [6, 39], hull: [15, 44], rampart: [15, 24] },
} as const;
function stripsOf(run: Chain["runs"][number]) {
  const kind = kindOf(run) as keyof typeof DEPTH;
  const way = wayOf(run);
  const [front, back] = DEPTH[kind];
  const long = run.steps * LONG[way & 1];
  return [
    placeAt(run.from, way, 0.5, front - 0.5),
    placeAt(run.from, way, long - 0.5, front - 0.5),
    placeAt(run.from, way, long - 0.5, 0.5 - back),
    placeAt(run.from, way, 0.5, 0.5 - back),
  ];
}
function meet(a: MapPoint[], b: MapPoint[]): boolean {
  return [a, b].every((outline) =>
    outline.every((p, n) => {
      const q = outline[(n + 1) % outline.length];
      const reach = (all: MapPoint[]) => {
        const on = all.map((at) => at.x * (q.z - p.z) - at.z * (q.x - p.x));
        return [Math.min(...on), Math.max(...on)];
      };
      const [[low, high], [from, to]] = [reach(a), reach(b)];
      return high > from && to > low;
    }),
  );
}

describe("two edges", () => {
  it("do not go through each other in random bases, away from their ends", () => {
    const found: string[] = [];
    for (let seed = 1; seed <= 200; seed++) {
      const { chains, grid } = dress(randomBase(seed, [64, 64]), squares(40));
      const all = joinedChains(chains, thinSolid(grid)).flatMap((chain, c) =>
        chain.runs.flatMap((run, n) => {
          const kind = edgeKind(run);
          return kind === "open" || kind === "cliff"
            ? []
            : [{ c, n, count: chain.runs.length, run, strip: stripsOf(run) }];
        }),
      );
      for (const [k, a] of all.entries())
        for (const b of all.slice(k + 1)) {
          const apart = Math.abs(a.n - b.n);
          if (a.c === b.c && (apart <= 1 || apart === a.count - 1)) continue;
          // Two that meet in a point have a corner piece each there, whose pillars are one.
          const ends = [a.run.from, a.run.to].map(near);
          if ([b.run.from, b.run.to].some((at) => ends.includes(near(at))))
            continue;
          if (!meet(a.strip, b.strip)) continue;
          found.push(
            `${seed}: ${edgeKind(a.run)} ${a.run.from.x / 64},${a.run.from.z / 64} ${a.run.steps} and ${edgeKind(b.run)} ${b.run.from.x / 64},${b.run.from.z / 64} ${b.run.steps}`,
          );
        }
    }
    expect(found).toEqual([]);
  });
});

const rectAt = (x: number, z: number, x1: number, z1: number): Pair[] => [
  [x, z],
  [x1, z],
  [x1, z1],
  [x, z1],
];

/** The one piece at a corner, by its place in squares. */
const cornerAt = ({ pieces }: Dressed, x: number, z: number) =>
  pieces
    .filter((one) => one.as === "corner")
    .filter((one) => one.x === x * SQUARE && one.z === z * SQUARE)
    .map(({ piece, rot }) => `${piece} ${rot}`);

describe("each corner", () => {
  type Family = keyof typeof FAMILY;
  const INNER: Record<Family, string> = {
    ...{ wall: "floor", edge: "floor", hull: "solid", rampart: "solid" },
  };
  const OUTER: Record<Family, string> = {
    ...{ wall: "solid", edge: "drop", hull: "drop", rampart: "land" },
  };
  const solidAll = room(
    "solid",
    [
      [0, 0],
      [16, 0],
      [16, 16],
      [0, 16],
    ],
    { is: "solid" },
  );
  const diamond: Pair[] = [
    [8, 4],
    [12, 8],
    [8, 12],
    [4, 8],
  ];
  const cut: Pair[] = [
    [6, 4],
    [10, 4],
    [12, 6],
    [12, 12],
    [4, 12],
    [4, 6],
  ];
  const wedge: Pair[] = [
    [4, 4],
    [12, 4],
    [12, 12],
  ];
  // A shape of floor in solid has the inward corners, and one of solid in a floor the outward.
  const inwards = (is: Family, corners: Pair[]) =>
    dress([
      { ...solidAll, is: OUTER[is] },
      room("a", corners, { is: INNER[is] }),
    ]);
  const outwards = (is: Family, corners: Pair[]) =>
    dress([
      { ...solidAll, is: INNER[is] },
      room("a", corners, { is: OUTER[is] }),
    ]);

  it.each(["wall", "edge", "hull", "rampart"] as const)(
    "of a %s has its own piece and turn",
    (is) => {
      const square = cut.slice(3, 5);
      expect(square).toHaveLength(2);
      const [a, b] = [inwards(is, cut), inwards(is, diamond)];
      expect(cornerAt(a, 10, 4)).toEqual([`${is}-corner-in-od45 0`]);
      expect(cornerAt(a, 12, 6)).toEqual([`${is}-corner-in-do45 315`]);
      expect(cornerAt(a, 12, 12)).toEqual([`${is}-corner-in-o90 270`]);
      expect(cornerAt(b, 12, 8)).toEqual([`${is}-corner-in-d90 315`]);
      // The same shapes from outside go the other way round.
      const [c, d] = [outwards(is, cut), outwards(is, diamond)];
      expect(cornerAt(c, 10, 4)).toEqual([`${is}-corner-out-do45 135`]);
      expect(cornerAt(c, 12, 6)).toEqual([`${is}-corner-out-od45 90`]);
      expect(cornerAt(c, 12, 12)).toEqual([`${is}-corner-out-o90 0`]);
      expect(cornerAt(d, 12, 8)).toEqual([`${is}-corner-out-d90 45`]);
    },
  );

  it("of 135 degrees has a piece in a wall, and a post in a deck edge", () => {
    expect(cornerAt(inwards("wall", wedge), 4, 4)).toEqual([
      "wall-corner-in-do135 135",
    ]);
    expect(cornerAt(inwards("wall", wedge), 12, 12)).toEqual([
      "wall-corner-in-od135 270",
    ]);
    expect(cornerAt(outwards("wall", wedge), 4, 4)).toEqual([
      "wall-corner-out-od135 180",
    ]);
    expect(cornerAt(outwards("wall", wedge), 12, 12)).toEqual([
      "wall-corner-out-do135 315",
    ]);
    expect(cornerAt(inwards("edge", wedge), 4, 4)).toEqual(["edge-post 67.5"]);
  });

  it("gets a post where the run between two is too short for both", () => {
    // A notch whose sides are one step each.
    const { pieces } = inwards("wall", [
      [4, 4],
      [8, 4],
      [8.5, 4.5],
      [9, 4],
      [12, 4],
      [12, 12],
      [4, 12],
    ]);
    const posts = pieces.filter(({ piece }) => piece === "pier");
    expect(posts.length).toBeGreaterThan(0);
  });
});

describe("a mirrored room", () => {
  const mirrored = (shapes: RoomShape[]): RoomShape[] =>
    shapes.map((shape) => {
      const turned = (at: MapPoint) => ({ ...at, x: 16 * SQUARE - at.x });
      const own = shape as Record<"corners" | "points", MapPoint[]> & RoomShape;
      return {
        ...{ ...own, id: `${own.id}-copy`, group: own.id },
        ...(own.corners && { corners: own.corners.map(turned) }),
        ...(own.points && { points: own.points.map(turned) }),
      } as RoomShape;
    });
  const other = (piece: string) =>
    piece.replace(/(od|do)(?=45|135)/, (one) => (one === "od" ? "do" : "od"));

  it("has the mirrored pieces, with the same bay at each step", () => {
    const shapes: RoomShape[] = [
      { ...DROP_ALL(16, 16), group: "drop" },
      { ...box("a", [2, 2, 9, 8], { border: SQUARE, cut: 1 }), group: "a" },
      {
        ...hall(
          "b",
          [
            [6, 6],
            [10, 10],
            [14, 10],
          ],
          { border: SQUARE },
        ),
        group: "b",
      },
      { ...box("deck", [2, 12, 7, 15]), group: "deck" },
    ];
    const list = (made: Dressed, isMirror: boolean) =>
      made.pieces
        .filter(({ as }) => as !== "roof")
        .map(({ piece, side, as, x, z, rot }) => {
          const steps = as === "bay" ? 1 : as === "half" ? 0.5 : 0;
          const way = wayOfTurn(rot);
          const at =
            as === "corner" || steps === 0
              ? { x, z }
              : placeAt({ x, z }, way, steps * LONG[way & 1]);
          const place = near({ x: isMirror ? 1024 - at.x : at.x, z: at.z });
          // The bays of a hull on the far side of a hall have no side to count from.
          const name = as === "bay" && !side ? "bay" : piece;
          return `${isMirror ? other(name) : name} ${place}`;
        })
        .toSorted();
    for (const style of ["military", "dim"])
      expect(list(dress(mirrored(shapes), undefined, { style }), true)).toEqual(
        list(dress(shapes, undefined, { style }), false),
      );
  });
});

describe("the bays", () => {
  const plain = [
    DROP_ALL(24, 24),
    box("a", [3, 3, 20, 12], { border: BORDER }),
  ];

  it("go round the mix of the style, with no two alike side by side", () => {
    for (const style of ["military", "flagship", "research", "dim", "later"])
      for (const use of [undefined, ...ROOM_USES]) {
        const [drop, own] = plain;
        const { pieces } = dress([drop, { ...own, use }], squares(24), {
          style,
        });
        const wall = pieces.filter(
          ({ as, side }) => as === "bay" && side?.from === "c1",
        );
        expect(wall.length).toBe(16);
        const names = wall.map(({ piece }) => piece);
        const mix = mixFor("wall", false, style, use);
        for (const [n, name] of names.entries()) {
          expect(name).not.toBe(names[n + 1]);
          // A dim base has red lights in place of some.
          expect(mix).toContain(
            name.replace("wall-", "").replace("alarm", "light"),
          );
        }
      }
    for (const kind of ["wall", "deck", "hull", "rampart"] as const)
      for (const slanted of [false, true])
        for (const use of [undefined, ...ROOM_USES])
          for (const bay of mixFor(kind, slanted, "research", use))
            expect(baysOf(kind, slanted)).toContain(bay);
  });

  it("have a red light only in a dim base, and there on half of the walls at most", () => {
    const [drop, own] = plain;
    const redOf = (style: string, seed: number) =>
      dress([drop, { ...own, use: "command" }], squares(24), {
        ...{ style, seed },
      }).pieces.filter(({ piece }) => piece.endsWith("-alarm"));
    for (const style of ["military", "flagship", "research"])
      expect(redOf(style, 1)).toEqual([]);
    const sides = new Set<string>();
    for (let seed = 1; seed <= 12; seed++) {
      const red = new Set(redOf("dim", seed).map(({ side }) => side?.from));
      expect(red.size).toBeGreaterThan(0);
      // Two sides that follow each other are half of the way round.
      expect(red.size).toBeLessThanOrEqual(2);
      for (const from of red) sides.add(String(from));
    }
    expect(sides.size).toBe(4);
  });

  it("are others with another seed, and the same with the same", () => {
    const names = (seed?: number) =>
      dress(plain, squares(24), { seed })
        .pieces.map(({ piece, x, z }) => `${piece} ${x} ${z}`)
        .join();
    expect(names()).toBe(names(1));
    expect(names(2)).not.toBe(names(1));
  });

  it("of a room stay when another room moves", () => {
    const at = (x: number) =>
      dress(
        [
          DROP_ALL(32, 16),
          box("a", [3, 3, 10, 12], { border: SQUARE }),
          box("b", [x, 3, x + 6, 12], { border: SQUARE }),
        ],
        squares(32, 16),
      ).pieces;
    const own = (pieces: RoomPiece[]) =>
      pieces.filter(({ shape }) => shape === "a");
    expect(own(at(20)).length).toBeGreaterThan(30);
    expect(own(at(21))).toEqual(own(at(20)));
  });

  it("that an author chose stay where they are when the wall moves or gets longer", () => {
    const chosen = (corners: number[], bays: { at: number; piece: string }[]) =>
      dress([
        DROP_ALL(16, 16),
        {
          ...box("a", corners, { border: SQUARE }),
          bays: bays.map((bay) => ({ from: "c1", ...bay })),
        },
      ]);
    const bayAt = ({ pieces }: Dressed, step: number) =>
      pieces.find(
        ({ side, as }) =>
          as === "bay" && side?.from === "c1" && side.at === step,
      )?.piece;
    for (const corners of [
      [3, 3, 9, 9],
      [3, 5, 9, 9],
      [3, 3, 13, 9],
    ])
      expect(bayAt(chosen(corners, [{ at: 6, piece: "vent" }]), 5)).toBe(
        "wall-vent",
      );
    const none = chosen([3, 3, 9, 9], [{ at: 5, piece: "none" }]);
    expect(bayAt(none, 5)).toBeUndefined();
    expect(none.noBays).toHaveLength(1);
    expect(none.noBays[0]).toMatchObject({
      x: 6 * SQUARE,
      z: 3 * SQUARE,
      rot: 0,
    });
    const ends = none.pieces.filter(({ as }) => as === "end");
    expect(ends.map(({ piece, x }) => [piece, x])).toEqual([
      ["buttress", 5.5 * SQUARE - 10],
      ["buttress", 6.5 * SQUARE + 10],
    ]);
  });

  it("of a deck are at least a rail", () => {
    const { pieces, noBays } = dress([
      DROP_ALL(16, 16),
      {
        ...box("a", [3, 3, 9, 9]),
        bays: [{ from: "c1", at: 5, piece: "none" }],
      },
    ]);
    const bay = pieces.find(({ side }) => side?.from === "c1" && side.at === 5);
    expect(bay?.piece).toBe("edge-rail");
    expect(noBays).toEqual([]);
  });

  it("have a plain one on a slant for a bay that is not made for it", () => {
    expect(bayPiece("wall", true, "vent")).toBe("wall-d-plain");
    expect(bayPiece("wall", true, "plain-b")).toBe("wall-d-plain");
    expect(bayPiece("deck", true, "crates")).toBe("edge-d-rail");
    expect(bayPiece("hull", false, "later")).toBe("hull-plain");
  });

  it("fill a run with whole ones and one half", () => {
    expect(fillRun(1, 6, "start")).toEqual([
      { at: 1, steps: 1 },
      { at: 2, steps: 2 },
      { at: 4, steps: 2 },
    ]);
    expect(fillRun(1, 6, "end").at(-1)).toEqual({ at: 5, steps: 1 });
    expect(fillRun(1, 1, "end")).toEqual([]);
  });
});

it("changes only the bay that the author chose", () => {
  const own = box("a", [2, 2, 14, 14], { border: SQUARE });
  const all = (bays?: Room["bays"]) =>
    dress([{ ...own, bays }]).pieces.filter(({ as }) => as === "bay");
  const before = all();
  for (const piece of ["vent", "screen", "light", "locker"]) {
    const after = all([{ from: "c1", at: 8, piece }]);
    const others = after.filter((one, n) => one.piece !== before[n].piece);
    expect(others.length, piece).toBeLessThanOrEqual(1);
    expect(after.some((one) => one.side?.at === 7 || one.side?.at === 8)).toBe(
      true,
    );
  }
  // Nothing moves up for a bay that is not there.
  const names = (list: RoomPiece[]) =>
    new Map(list.map(({ piece, x, z }) => [near({ x, z }), piece]));
  const [was, now] = [
    names(before),
    names(all([{ from: "c1", at: 8, piece: "none" }])),
  ];
  expect(now.size).toBe(was.size - 1);
  for (const [at, piece] of now) expect(was.get(at)).toBe(piece);
});

describe("a door", () => {
  const between = (over: Partial<RoomDoor>) =>
    dress([
      DROP_ALL(16, 16),
      { ...box("a", [2, 2, 7, 10], { border: SQUARE }), doors: [door(over)] },
      box("b", [8, 2, 14, 10], { border: SQUARE }),
    ]);
  const doors = ({ pieces }: Dressed) =>
    pieces
      .filter(({ as }) => as === "door")
      .map(({ piece, x, z, rot }) => [piece, x, z, rot]);

  it("stands in the opening, and faces the room that it is in", () => {
    const made = between({ at: 8 });
    const at = [7.5 * SQUARE, 6 * SQUARE, 270];
    expect(doors(made)).toEqual([
      ["door-96-frame", ...at],
      ["door-96-lamp-open", ...at],
    ]);
    expectCovered(made, "door");
    expect(made.raised).toEqual([]);
  });

  it("raises the ground under its leaf when it is shut", () => {
    const { raised } = between({ at: 8, state: "shut" });
    expect(raised).toHaveLength(1);
    expect(raised[0].as).toBe("leaf");
    const [xs, zs] = (["x", "z"] as const).map((axis) =>
      raised[0].corners.map((at) => Math.round(at[axis])),
    );
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([468, 492]);
    // From the first sample of the ground beside solid to the last.
    expect([Math.min(...zs), Math.max(...zs)]).toEqual([321, 447]);
  });

  it("has fillers from its frame to the walls in a wider or slanted hall", () => {
    const across = (points: Pair[], width: number, wide: number) => {
      const made = dress([
        DROP_ALL(16, 16),
        {
          ...hall("h", points, { width, border: SQUARE }),
          doors: [door({ from: "c1", at: 6, width: wide })],
        },
      ]);
      const all = made.pieces.filter(({ as }) => as === "door");
      const [frame] = all;
      const rest = all.filter(({ piece }) => piece.includes("filler"));
      const long = Math.max(
        ...rest.map(
          ({ piece, x, z }) =>
            Math.hypot(x - frame.x, z - frame.z) +
            (piece === "door-filler-64" ? 32 : 13.25),
        ),
      );
      const { from, to } = made.grid.doors[0];
      return [
        Math.round(long * 2),
        Math.round(Math.hypot(to.x - from.x, to.z - from.z)),
      ];
    };
    const [straight, slanted]: Pair[][] = [
      [
        [3, 8],
        [13, 8],
      ],
      [
        [3, 3],
        [11, 11],
      ],
    ];
    for (const [points, width, wide] of [
      [straight, 256, 96],
      [straight, 384, 96],
      [straight, 384, 192],
      [slanted, 128, 96],
      [slanted, 256, 96],
      [slanted, 256, 192],
    ] as const) {
      const [filled, open] = across(points, width, wide);
      expect(filled).toBe(open);
    }
  });

  /** The squares of 8 elmos that a unit can get to from one side of a door, as the engine sees it.
   *  A unit is a square along the axes of the map that is never turned. No post may be in it, and
   *  its middle may not be on a slope. `size` is its `footprintX`, and the engine takes one square
   *  less than that comes to. */
  function reached({ pieces, raised, grid }: Dressed, size: number) {
    const at = grid.doors[0].middle;
    const [frame] = pieces.filter(({ as }) => as === "door");
    const way = wayOfTurn(frame.rot);
    const isIn = (corners: readonly MapPoint[], { x, z }: MapPoint) =>
      corners.every((a, n) => {
        const b = corners[(n + 1) % 4];
        const side = (b.x - a.x) * (z - a.z) - (b.z - a.z) * (x - a.x);
        return side < 1e-6;
      });
    const near = 40;
    const key = (i: number, j: number) => `${i},${j}`;
    const posts = new Set<string>();
    for (const one of pieces.filter(({ as }) => as === "door"))
      for (const { name, x, z, rot } of placedPiece(one.piece, one, one.rot)) {
        const [, wide, deep] = name.match(/block_(\d+)x(\d+)/) ?? [];
        if (!wide) continue;
        const [w, d] = rot % 180 ? [+deep, +wide] : [+wide, +deep];
        for (let i = -w; i < w; i++)
          for (let j = -d; j < d; j++)
            posts.add(key((x - at.x) / 8 + i, (z - at.z) / 8 + j));
      }
    const place = (i: number, j: number) => ({
      x: at.x + i * 8,
      z: at.z + j * 8,
    });
    const canStand = (i: number, j: number) => {
      if (stateAt(grid, place(i + 0.5, j + 0.5)) !== FLOOR) return false;
      for (const corner of [0, 1, 2, 3]) {
        const point = place(i + (corner & 1), j + (corner >> 1));
        if (raised.some(({ corners }) => isIn(corners, point))) return false;
      }
      for (let di = 1 - size; di < size; di++)
        for (let dj = 1 - size; dj < size; dj++)
          if (posts.has(key(i + di, j + dj))) return false;
      return true;
    };
    /** Along the door and in front of it, in elmos. */
    const fromDoor = (i: number, j: number) => {
      const angle = (way * Math.PI) / 4;
      const [x, z] = [(i + 0.5) * 8, (j + 0.5) * 8];
      return {
        along: x * Math.cos(angle) + z * Math.sin(angle),
        front: z * Math.cos(angle) - x * Math.sin(angle),
      };
    };
    const seen = new Set<string>();
    const next: [number, number][] = [];
    const go = (i: number, j: number) => {
      if (Math.max(Math.abs(i), Math.abs(j)) > near) return;
      if (seen.has(key(i, j)) || !canStand(i, j)) return;
      seen.add(key(i, j));
      next.push([i, j]);
    };
    for (let i = -near; i <= near; i++)
      for (let j = -near; j <= near; j++) {
        const { along, front } = fromDoor(i, j);
        if (front > 180 && Math.abs(along) < 8) go(i, j);
      }
    const places: ReturnType<typeof fromDoor>[] = [];
    for (let own = next.pop(); own; own = next.pop()) {
      const [i, j] = own;
      places.push(fromDoor(i, j));
      go(i + 1, j);
      go(i - 1, j);
      go(i, j + 1);
      go(i, j - 1);
    }
    return places;
  }

  const WAYS: Pair[] = [
    ...([
      [1, 0],
      [1, 1],
      [0, 1],
      [-1, 1],
      [-1, 0],
      [-1, -1],
      [0, -1],
      [1, -1],
    ] as Pair[]),
  ];
  const inHall = ([x, z]: Pair, wide: number, state: string) => {
    const by = x && z ? 8 : 10;
    const from: Pair = [16 - x * by, 16 - z * by];
    const to: Pair = [16 + x * by, 16 + z * by];
    const at = by * 2;
    return dress(
      [
        DROP_ALL(32, 32),
        {
          ...hall("h", [from, to], {
            width: passageWidth(wide),
            border: SQUARE,
          }),
          doors: [door({ from: "c1", at, width: wide, state })],
        },
      ],
      squares(32),
    );
  };

  // The towers of the cargo door block where they stand. On a slant that keeps out units of a
  // footprint of 16 and more, and the largest that we know has 12.
  it.each([
    [96, 6, 6],
    [192, 12, 12],
    [320, 20, 15],
  ])(
    "of %i lets a footprint of %i through, and of %i on a slant, and none that is larger",
    (wide, straight, slanted) => {
      const turns = new Set<number>();
      for (const way of WAYS) {
        const fits = way[0] && way[1] ? slanted : straight;
        const made = inHall(way, wide, "open");
        turns.add(made.pieces.find(({ as }) => as === "door")?.rot ?? -1);
        const isThrough = (size: number) =>
          reached(made, size).some(({ front }) => front < -150);
        expect([1, fits, fits + 1].map(isThrough), `${way}`).toEqual([
          ...[true, true, false],
        ]);
        // Its middle stays out of what stands beside the way.
        for (const { along, front } of reached(made, 1))
          if (Math.abs(front) < 12)
            expect(Math.abs(along), `${way}`).toBeLessThan(wide / 2 + 4);
      }
      expect(turns.size).toBe(8);
    },
  );

  it("lets nothing through at any turn when it is shut", () => {
    for (const way of WAYS)
      for (const { front } of reached(inHall(way, 96, "shut"), 1))
        expect(front, `${way}`).toBeGreaterThan(0);
  });

  /** How much higher the ground at a place gets, with the points of the heightmap in `corners` up
   *  by 48. */
  function liftAt(corners: readonly MapPoint[], { x, z }: MapPoint) {
    const isUp = (px: number, pz: number) => {
      const turns = corners.map((a, n) => {
        const b = corners[(n + 1) % 4];
        return (b.x - a.x) * (pz - a.z) - (b.z - a.z) * (px - a.x);
      });
      return turns.every((t) => t > -1e-6) || turns.every((t) => t < 1e-6);
    };
    const [i, j] = [Math.floor(x / 8), Math.floor(z / 8)];
    const [u, v] = [x / 8 - i, z / 8 - j];
    let up = 0;
    for (const [a, b, share] of [
      [i, j, (1 - u) * (1 - v)],
      [i + 1, j, u * (1 - v)],
      [i, j + 1, (1 - u) * v],
      [i + 1, j + 1, u * v],
    ])
      if (isUp(a * 8, b * 8)) up += share * 48;
    return up;
  }

  /** What the ground of the doors would lift, whether they are shut or not. A piece on a roof is
   *  on ground of that height already. */
  function lifted({ pieces, raised, doors: made, grid }: Dressed) {
    const troubled = new Set(
      grid.doors.filter(({ trouble }) => trouble).map(({ id }) => id),
    );
    const grounds = [
      ...raised.map(({ corners, door }) => ({ corners, id: door })),
      ...made.map(({ leaf, id }) => ({ corners: leaf, id })),
    ].filter(({ id }) => !troubled.has(id));
    return pieces
      .filter(({ as }) => as !== "roof")
      .flatMap((one) => {
        const [at] = placedPiece(one.piece, one, one.rot);
        const up = grounds.map(({ corners }) => liftAt(corners, at));
        return Math.max(0, ...up) > 0.1 ? [`${one.piece} ${near(at)}`] : [];
      });
  }

  const wideMap = squares(48);
  const shutAt = (from: string, at: number, width: number) => [
    door({ from, at, width, state: "shut" }),
  ];

  it.each([96, 192, 320])(
    "of %i lifts no piece beside it, at any turn and place in a hall",
    (wide) => {
      let halves = 0;
      for (const [x, z] of WAYS)
        for (const width of [passageWidth(wide), 512])
          for (let at = 12; at < 24; at++) {
            const points: Pair[] = [
              [24 - x * 8, 24 - z * 8],
              [24 + x * 8, 24 + z * 8],
            ];
            const made = dress(
              [
                DROP_ALL(48, 48),
                {
                  ...hall("h", points, { width, border: SQUARE }),
                  doors: shutAt("c1", at, wide),
                },
              ],
              wideMap,
            );
            expect(made.grid.doors[0].trouble).toBeUndefined();
            expect(lifted(made), `${x},${z} ${width} ${at}`).toEqual([]);
            expectCovered(made, `${x},${z} ${width} ${at}`);
            halves += made.pieces.filter(({ as }) => as === "half").length;
          }
      expect(halves).toBeGreaterThan(0);
    },
  );

  it.each([96, 192, 320])(
    "of %i lifts no piece beside it near a corner, in a wall and on a deck edge",
    (wide) => {
      const all: [string, Dressed][] = [];
      for (let at = 2; at <= 24; at++) {
        for (const [x, z] of [
          [0, 1],
          [1, 1],
          [-1, 1],
        ]) {
          const points: Pair[] = [
            [14, 14],
            [24, 14],
            [24 + x * 10, 14 + z * 10],
          ];
          for (const from of ["c1", "c2"]) {
            const bent = {
              ...hall("h", points, {
                width: passageWidth(wide),
                border: SQUARE,
              }),
              doors: shutAt(from, at, wide),
            };
            all.push([
              `bend ${x},${z} ${from} ${at}`,
              dress([DROP_ALL(48, 48), bent], wideMap),
            ]);
          }
        }
        for (const from of ["c1", "c2", "c3", "c4"]) {
          const base = [
            DROP_ALL(48, 48),
            box("n", [16, 2, 32, 15], { border: SQUARE }),
            box("s", [16, 33, 32, 46], { border: SQUARE }),
            box("w", [2, 16, 15, 32], { border: SQUARE }),
            box("e", [33, 16, 46, 32], { border: SQUARE }),
          ];
          const cut: Pair[] = [
            ...([
              [19, 16],
              [29, 16],
              [32, 19],
              [32, 29],
              [29, 32],
              [19, 32],
              [16, 29],
              [16, 19],
            ] as Pair[]),
          ];
          const more = { border: SQUARE };
          for (const own of [
            box("a", [16, 16, 32, 32], more),
            room("a", cut, more),
          ])
            all.push([
              `room ${own.corners.length} ${from} ${at}`,
              dress(
                [...base, { ...own, doors: shutAt(from, at, wide) }],
                wideMap,
              ),
            ]);
        }
        for (const from of ["c1", "c2"])
          all.push([
            `deck ${from} ${at}`,
            dress(
              [
                DROP_ALL(48, 48),
                {
                  ...box("deck", [16, 16, 32, 32]),
                  doors: shutAt(from, at, wide),
                },
                box("east", [32, 20, 44, 28]),
                box("north", [20, 4, 28, 16]),
              ],
              wideMap,
            ),
          ]);
      }
      const sound = all.filter(([, { grid }]) => !grid.doors[0]?.trouble);
      expect(sound.length).toBeGreaterThan(100);
      for (const [name, made] of sound) expect(lifted(made), name).toEqual([]);
      // The half of the ground that always stays starts at the line of the door.
      for (const [name, made] of sound)
        for (const { along, front } of reached(made, 1)) {
          // The other arm of a bend is behind the line of the door too.
          const [{ from, to }] = made.doors;
          if (Math.abs(along) < Math.hypot(to.x - from.x, to.z - from.z) / 2)
            expect(front, name).toBeGreaterThan(-8);
        }
    },
  );

  it("shows the parts of its state, and names all that a mission can show", () => {
    const parts = {
      open: ["lamp-open"],
      shut: ["leaf", "lamp-shut"],
      barrier: ["bar", "lamp-shut"],
      broken: ["broken", "lamp-broken"],
      "of a later version": ["lamp-open"],
    };
    for (const [state, own] of Object.entries(parts)) {
      const made = between({ at: 8, state, name: "Gate" });
      expect(doors(made).map(([piece]) => piece)).toEqual(
        ["frame", ...own].map((part) => `door-96-${part}`),
      );
      const [{ leaf, parts: all, from, to, ...rest }] = made.doors;
      const known = state in parts && !state.includes(" ") ? state : "open";
      expect(rest).toEqual({
        ...{ id: "d", name: "Gate", state: known, clear: 96 },
        top: made.grid.doors[0].top,
      });
      const { lamps, ...others } = all;
      const place = { x: 448, z: 384, rot: 270 };
      expect({ ...others, ...lamps }).toEqual({
        leaf: { name: "cbi_door_96_leaf", ...place },
        bar: { name: "cbi_door_96_bar", ...place },
        open: { name: "cbi_door_96_lamp_open", ...place },
        shut: { name: "cbi_door_96_lamp_shut", ...place },
        broken: { name: "cbi_door_96_lamp_broken", ...place },
      });
      // Its line goes through its frame, which is behind the side of the room.
      expect([from.x, to.x]).toEqual([480, 480].map((x) => expect.closeTo(x)));
      expect(Math.abs(from.z - to.z)).toBeCloseTo(128);
      expect(leaf).toEqual(between({ at: 8, state: "shut" }).raised[0].corners);
    }
  });

  it("raises no ground further than 24 from its line, where units are held", () => {
    for (const way of WAYS) {
      const { doors: made } = inHall(way, 320, "shut");
      const [{ from, to, leaf }] = made;
      const long = Math.hypot(to.x - from.x, to.z - from.z);
      const far = ({ x, z }: MapPoint) =>
        Math.abs(
          (x - from.x) * (to.z - from.z) - (z - from.z) * (to.x - from.x),
        ) / long;
      // The ground falls off to the next sample, which is across a square at most.
      for (const corner of leaf) {
        expect(far(corner)).toBeCloseTo(12);
        expect(far(corner) + 8 * Math.SQRT2).toBeLessThan(24);
      }
    }
  });

  it("is named where no piece has its width, and stands nowhere without a way", () => {
    expect(between({ at: 8, width: 160 }).missing).toEqual([
      { door: "d", why: "width" },
    ]);
    const { pieces, grid } = between({ from: "c1", at: 5 });
    expect(grid.doors[0].trouble).toBe("nowhere");
    expect(pieces.some(({ as }) => as === "door")).toBe(false);
  });
});

describe("the hull and the deck edge", () => {
  it("go on where a drop turns to land, and end at a wall", () => {
    const base = (over: RoomShape[]) =>
      dress([
        DROP_ALL(16, 16),
        box("land", [0, 8, 16, 16], { is: "land" }),
        box("a", [4, 4, 12, 12], { border: SQUARE }),
        ...over,
      ]);
    expect(base([]).pieces.filter(({ as }) => as === "end")).toEqual([]);
    const ends = base([box("way", [6, 11, 8, 13])])
      .pieces.filter(({ as }) => as === "end")
      .map(({ piece }) => piece);
    expect(ends.toSorted()).toEqual([
      ...["buttress", "buttress", "rampart-post", "rampart-post"],
    ]);
  });

  it("have armour beside land, and one post where it meets a hull", () => {
    // The drop turns to land halfway down the sides, and then at two corners.
    for (const [north, seams] of [
      [8, ["3,8", "13,8"]],
      [3, ["3,3", "13,3"]],
    ] as const) {
      const { pieces } = dress([
        DROP_ALL(16, 16),
        box("land", [0, north, 16, 16], { is: "land" }),
        box("a", [4, 4, 12, 12], { border: SQUARE }),
      ]);
      const posts = pieces.filter(({ piece }) => piece.endsWith("-post"));
      expect(
        posts.map(({ piece, x, z }) => `${piece} ${x / 64},${z / 64}`),
      ).toEqual(expect.arrayContaining(seams.map((at) => `hull-post ${at}`)));
      expect(posts).toHaveLength(2);
      for (const { piece, z } of pieces) {
        if (piece.startsWith("rampart-"))
          expect(z, piece).toBeGreaterThanOrEqual(north * SQUARE);
        if (/^hull-(?!post|plate)/.test(piece))
          expect(z, piece).toBeLessThanOrEqual(north * SQUARE);
      }
    }
  });

  it("go on from a drop to the end of the map", () => {
    const { pieces, chains } = dress([
      room("drop", rectAt(0, 0, 16, 8), { is: "drop" }),
      box("a", [0, 0, 8, 8]),
      box("land", [0, 8, 16, 16], { is: "land" }),
    ]);
    const outers = chains
      .filter(({ runs }) => edgeKind(runs[0]) === "deck")
      .map(({ runs }) => runs[0].outer);
    expect(new Set(outers).size).toBe(2);
    expect(cornerAt({ pieces } as Dressed, 8, 0)).toEqual([
      "edge-corner-in-o90 0",
    ]);
    // It ends where the deck meets land, on the west side and on the east side.
    expect(pieces.filter(({ as }) => as === "end")).toHaveLength(2);
  });

  it("cut the hull along a deck that is 45 degrees from it", () => {
    const { pieces } = dress(
      flagshipShapes(),
      squares(...(LAYOUTS.flagship.size as [number, number])),
    );
    const cut = pieces.filter(({ piece }) => /^hull-(start|end)-/.test(piece));
    expect(cut.length).toBeGreaterThan(0);
  });
});

describe("roof parts", () => {
  it("have the boxes of their models", () => {
    const folder = `${process.cwd()}/src-tauri/indoorpieces/objects3d/`;
    const roofs = INDOOR_PIECES.filter(({ category }) => category === "Roof");
    expect(Object.keys(ROOF_BOXES).toSorted()).toEqual(
      roofs.map(({ name }) => name).toSorted(),
    );
    for (const { name } of roofs) {
      const bytes = readFileSync(`${folder}${featureName(name)}.s3o`);
      const [count, first] = [64, 68].map((at) => bytes.readUInt32LE(at));
      const along = (axis: number) =>
        Array.from({ length: count }, (_, n) =>
          bytes.readFloatLE(first + n * 32 + axis * 4),
        );
      const [xs, zs] = [along(0), along(2)];
      const box = [
        ...[-Math.min(...xs), Math.max(...xs)],
        ...[-Math.min(...zs), Math.max(...zs)],
      ];
      for (const [n, reach] of ROOF_BOXES[name].entries())
        expect(Math.abs(reach - box[n]), name).toBeLessThan(1);
    }
  });

  it("lie on solid with their whole box, and not on each other", () => {
    const { pieces, grid } = LAYS[1][1]();
    const roofs = pieces.filter(({ as }) => as === "roof");
    expect(roofs.length).toBeGreaterThan(40);
    const outline = ({ piece, x, z, rot }: RoomPiece) => {
      const [west, east, north, south] = ROOF_BOXES[piece];
      const way = wayOfTurn(rot);
      return [
        placeAt({ x, z }, way, -west, -north),
        placeAt({ x, z }, way, east, -north),
        placeAt({ x, z }, way, east, south),
        placeAt({ x, z }, way, -west, south),
      ];
    };
    const all = roofs.map(outline);
    for (const [n, own] of all.entries()) {
      for (const at of own) expect(stateAt(grid, at)).toBe(SOLID);
      for (const other of all.slice(n + 1))
        expect(meet(own, other)).toBe(false);
    }
  });
});
