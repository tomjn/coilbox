import { describe, expect, it } from "vitest";
import {
  CLAMP_AT as KIT_CLAMP_AT,
  HEADS as KIT_HEADS,
  STACKS as KIT_STACKS,
  // @ts-expect-error The code of the mockup has no types.
} from "../../scripts/indoor-kit/resource-pieces.js";
import { featuresOfPieces } from "./indoorFeatures";
import { indoorSpotProblems } from "./indoorSpotProblems";
import {
  AROUND_SPOT,
  CLAMP_AT,
  groundSpots,
  HEADS,
  indoorSpots,
  lookFor,
  outdoorDoc,
  reachOf,
  STACKS,
  spotPieces,
} from "./indoorSpots";
import { box, hall } from "./layoutRooms";
import {
  emptyMapDoc,
  type IndoorLook,
  type MapDoc,
  type MapFeature,
  type MetalSpot,
  parseMapDoc,
  type RoomShape,
  serializeMapDoc,
} from "./mapDoc";
import { deleteSpot, moveSpot, placeSpot, withIndoor } from "./metalEdits";
import { FLOOR, roomGrid, stateAt } from "./roomGrid";
import { roomProblems } from "./roomProblems";
import { SQUARE } from "./roomShapes";
import type { Symmetry } from "./symmetry";

const SIZE = { width: 40 * SQUARE, height: 40 * SQUARE };
const DOOR = { id: "d", from: "c2", at: 10, width: 192, state: "open" };
/** From 512 to 1536 on both axes, with a door in its east wall. */
const ROOM = box("a", [8, 8, 24, 24], { border: 128, doors: [DOOR] });

const docOf = (
  metalSpots: MetalSpot[],
  over: Partial<MapDoc> = {},
  shapes: RoomShape[] = [ROOM],
): MapDoc => ({
  ...emptyMapDoc(),
  ...{ rooms: { height: 100, shapes }, metalSpots },
  ...over,
});
const vent = (x: number, z: number, indoor?: IndoorLook): MapFeature => ({
  ...{ name: "GeoVent", x, z, rot: 0 },
  ...(indoor && { indoor }),
});
const spot = (x: number, z: number, more: Partial<MetalSpot> = {}) => ({
  ...{ x, z, metal: 2 },
  ...more,
});
const inside = (doc: MapDoc) => indoorSpots(doc, SIZE);
const piecesOf = (doc: MapDoc) => spotPieces(inside(doc), doc, SIZE);
const kinds = (doc: MapDoc) => inside(doc).map(({ kind }) => kind);
const count = (doc: MapDoc, start: string) =>
  piecesOf(doc).filter(({ piece }) => piece.startsWith(start)).length;

describe("the look of a metal spot", () => {
  it("is normal where all are alike", () => {
    expect(kinds(docOf([700, 900, 1100].map((x) => spot(x, 800))))).toEqual([
      ...["normal", "normal", "normal"],
    ]);
  });

  it("goes by the middle amount of the map, outdoors too", () => {
    const doc = docOf([
      ...[spot(700, 800, { metal: 1.2 }), spot(900, 800, { metal: 1.8 })],
      ...[spot(1100, 800, { metal: 2.7 }), spot(100, 100, { metal: 1.8 })],
    ]);
    expect(kinds(doc)).toEqual(["poor", "normal", "rich"]);
    expect(lookFor(1.25, 1.8)).toBe("normal");
    expect(lookFor(2.65, 1.8)).toBe("normal");
    expect(lookFor(0, 0)).toBe("normal");
  });

  it("is what the author chose", () => {
    const own = spot(700, 800, { indoor: { look: "rich" } });
    expect(kinds(docOf([own, spot(1000, 800)]))).toEqual(["rich", "normal"]);
  });
});

describe("a spot in a room", () => {
  it("has a socket, four clamps and its lumps, all on the floor", () => {
    const doc = docOf([spot(1024, 1024, { indoor: { look: "rich" } })]);
    const pieces = piecesOf(doc);
    expect(pieces).toHaveLength(1 + 4 + HEADS.rich.length);
    expect(pieces[0]).toMatchObject({
      ...{ piece: "metal-socket-rich", x: 1024, z: 1024, shape: "a" },
    });
    expect(count(doc, "metal-clamp-3")).toBe(4);
  });

  it("has nothing outdoors, on a map without rooms and before the size is known", () => {
    expect(inside(docOf([spot(100, 100)]))).toEqual([]);
    expect(inside(docOf([spot(1024, 1024)], { rooms: undefined }))).toEqual([]);
    expect(indoorSpots(docOf([spot(1024, 1024)]), null)).toEqual([]);
  });

  it("goes along when it is moved out of the room and back", () => {
    const rule = {
      ...{ symmetry: "none" as Symmetry, on: true },
      ...{ worldWidth: SIZE.width, worldHeight: SIZE.height },
    };
    const own = spot(1024, 1024, {
      ...{ indoor: { look: "rich" as const, open: 3 as const } },
      marks: [{ picture: "ore", x: 0, z: 0 }],
    });
    const out = docOf(moveSpot([own], 0, { x: 64, z: 64 }, rule).spots);
    expect(inside(out)).toEqual([]);
    expect(outdoorDoc(out, SIZE)).toBe(out);
    expect(out.metalSpots[0].marks).toEqual(own.marks);
    const back = docOf(
      moveSpot(out.metalSpots, 0, { x: 800, z: 800 }, rule).spots,
    );
    expect(inside(back)).toMatchObject([{ kind: "rich", open: 3 }]);
    expect(outdoorDoc(back, SIZE).metalSpots).toEqual([]);
  });

  it("opens away from the nearest wall, or else to the south", () => {
    const opens = (x: number, z: number) => inside(docOf([spot(x, z)]))[0].open;
    expect(opens(1024, 700)).toBe(0);
    expect(opens(1300, 900)).toBe(1);
    expect(opens(1024, 1300)).toBe(2);
    expect(opens(700, 900)).toBe(3);
    const closed = box("a", [8, 8, 24, 24], { border: 128 });
    expect(inside(docOf([spot(1024, 1024)], {}, [closed]))[0].open).toBe(0);
    // Not to a wall that is close too.
    const low = box("a", [8, 8, 40, 13], { border: 128 });
    expect(inside(docOf([spot(1024, 672)], {}, [low]))[0].open).toBe(3);
  });

  it("has nothing that blocks on its open side", () => {
    const front = [
      ...[(p: { x: number; z: number }) => p.z > 1100 && p.x === 1024 + 32],
      ...[(p: { x: number; z: number }) => p.x < 948 && p.z === 1024 + 32],
      ...[(p: { x: number; z: number }) => p.z < 948 && p.x === 1024 + 32],
      ...[(p: { x: number; z: number }) => p.x > 1100 && p.z === 1024 + 32],
    ];
    for (const open of [0, 1, 2, 3] as const) {
      const pieces = piecesOf(
        docOf([spot(1024, 1024, { indoor: { look: "rich", open } })]),
      ).filter(({ piece }) => piece.startsWith("metal-lump"));
      expect(pieces).toHaveLength(6);
      expect(pieces.some(front[open])).toBe(false);
    }
  });

  it("does not close a narrow hall", () => {
    const narrow = hall("h", [
      [4, 20],
      [30, 20],
    ]);
    const doc = docOf([spot(1024, 1280)], {}, [narrow]);
    expect(piecesOf(doc).map(({ piece }) => piece)).toEqual([
      "metal-socket-normal",
    ]);
  });

  it("has a cable that ends at the wall behind it", () => {
    const doc = docOf([spot(1024, 800, { indoor: { open: 0, trunk: true } })]);
    const cables = piecesOf(doc).filter(({ piece }) => piece === "metal-trunk");
    const [end] = piecesOf(doc).filter(({ piece }) => /trunk-end/.test(piece));
    // The wall is at 512, and its foot 10 in front of it.
    expect(end).toMatchObject({ x: 1024, z: 512 + 21 });
    expect(cables).toHaveLength(2);
    const ends = cables.flatMap(({ z }) => [z - 32, z + 32]);
    expect(Math.min(...ends)).toBe(512 + 27);
    expect(Math.max(...ends)).toBeLessThanOrEqual(800 - 76);
    // Too close to the wall for one.
    const near = docOf([spot(1024, 660, { indoor: { open: 0, trunk: true } })]);
    expect(inside(near)[0].trunkFits).toBe(0);
    expect(count(near, "metal-trunk")).toBe(0);
    // Another spot is in the way.
    const behind = docOf([
      ...[spot(1024, 1100, { indoor: { open: 0, trunk: true } })],
      spot(1056, 720),
    ]);
    expect(inside(behind)[0].trunkFits).toBe(0);
    expect(count(behind, "metal-trunk")).toBe(0);
  });
});

it("a vent in a room is a socket with stacks, and one outdoors stays as it is", () => {
  const doc = docOf([], { features: [vent(1000, 1000), vent(64, 64)] });
  expect(count(doc, "metal-socket-vent")).toBe(1);
  expect(count(doc, "metal-clamp-vent")).toBe(4);
  expect(count(doc, "metal-vent-stack")).toBe(2);
  expect(groundSpots(inside(doc))).toEqual([
    { x: 1000, z: 1000, kind: "vent" },
  ]);
  expect(outdoorDoc(doc, SIZE).features).toEqual([vent(64, 64)]);
});

describe("what blocks round a spot", () => {
  /** The first square of a footprint, as the engine's `Pos2BuildPos` has it: an even side has its
   *  middle on a multiple of 16, and an odd one 8 beside that. */
  const snapped = (at: number, squares: number) =>
    squares % 2 === 0
      ? Math.floor((at + 8) / 16) * 16
      : Math.floor(at / 16) * 16 + 8;
  const all = (["poor", "normal", "rich"] as const).flatMap((look) =>
    ([0, 1, 2, 3] as const).map((open) => ({ look, open })),
  );
  const places = [1024, 1032, 1035, 1040];

  it("is a square on a multiple of 8, at least 80 from the middle", () => {
    for (const indoor of all) {
      const doc = docOf([spot(1027, 1024, { indoor })], {
        features: [vent(1027, 1400, indoor)],
      });
      for (const { x, z, piece } of piecesOf(doc)) {
        const reach = reachOf(piece);
        if (reach === 0) continue;
        expect([x % 8, z % 8]).toEqual([0, 0]);
        const middle = z > 1210 ? 1400 : 1024;
        const far = Math.max(Math.abs(x - 1024), Math.abs(z - middle)) - reach;
        expect(far).toBeGreaterThanOrEqual(80);
        expect(far + 2 * reach).toBeLessThanOrEqual(AROUND_SPOT);
      }
    }
  });

  it("leaves room for every building of the installed games", () => {
    const buildings = [
      ...[[2, 2] as const, [3, 3] as const, [4, 4] as const, [5, 5] as const],
      ...[[7, 7] as const, [8, 8] as const, [9, 9] as const],
    ];
    // An extractor, and the Metal tool puts its spots on multiples of 16.
    const extractors = [[10, 8] as const, [8, 10] as const];
    for (const indoor of all)
      for (const x of places)
        for (const z of places) {
          const pieces = piecesOf(docOf([spot(x, z, { indoor })]));
          const isOnCell = x % 16 === 0 && z % 16 === 0;
          for (const [wide, deep] of [
            ...buildings,
            ...(isOnCell ? extractors : []),
          ]) {
            const at = { x: snapped(x, wide), z: snapped(z, deep) };
            const hit = pieces.filter((one) => {
              const reach = reachOf(one.piece);
              return (
                reach > 0 &&
                Math.abs(one.x - at.x) < wide * 8 + reach &&
                Math.abs(one.z - at.z) < deep * 8 + reach
              );
            });
            expect(hit, `${wide}x${deep} at ${x}, ${z}`).toEqual([]);
          }
        }
  });

  it("goes into a map as one feature for each piece", () => {
    const pieces = piecesOf(docOf([spot(1024, 1024)]));
    expect(featuresOfPieces(pieces)).toHaveLength(pieces.length);
  });

  it("stands where the mockup has it", () => {
    const names = { s: "small", m: "medium", l: "large" } as const;
    const kit = Object.values(
      KIT_HEADS as Record<string, [keyof typeof names, ...number[]][]>,
    ).map((heads) => heads.map(([size, ...rest]) => [names[size], ...rest]));
    expect(kit).toEqual(Object.values(HEADS));
    expect(KIT_STACKS).toEqual(STACKS);
    expect(KIT_CLAMP_AT).toBe(CLAMP_AT);
  });
});

describe("the copies of a symmetric map", () => {
  const ruleOf = (symmetry: Symmetry) => ({
    ...{ symmetry, on: true },
    ...{ worldWidth: SIZE.width, worldHeight: SIZE.height },
  });
  const openOf = (symmetry: Symmetry, open: 0 | 1 | 2 | 3) => {
    const placed = placeSpot([], { x: 700, z: 900 }, 2, ruleOf(symmetry));
    const turned = withIndoor(placed.spots, 0, { open }, ruleOf(symmetry));
    return turned.map(({ indoor }) => indoor?.open);
  };

  it("open to the side that the symmetry puts it on", () => {
    expect(openOf("eastWest", 1)).toEqual([1, 3]);
    expect(openOf("eastWest", 0)).toEqual([0, 0]);
    expect(openOf("northSouth", 0)).toEqual([0, 2]);
    expect(openOf("centre", 1)).toEqual([1, 3]);
    expect(openOf("quarterTurn", 0)).toEqual([0, 1, 2, 3]);
    // From the north west corner to the south east one, so south is east there.
    expect(openOf("diagonal", 0)).toEqual([0, 3]);
    expect(openOf("none", 1)).toEqual([1]);
  });

  it("keep it when the spot moves, and a change to nothing takes it away", () => {
    const rule = ruleOf("eastWest");
    const placed = placeSpot([], { x: 700, z: 900 }, 2, rule).spots;
    const set = withIndoor(placed, 0, { open: 1, trunk: true }, rule);
    const moved = moveSpot(set, 0, { x: 720, z: 960 }, rule).spots;
    expect(moved.map(({ indoor }) => indoor)).toEqual([
      ...[
        { open: 1, trunk: true },
        { open: 3, trunk: true },
      ],
    ]);
    expect(
      withIndoor(set, 0, {}, rule).every(({ indoor }) => indoor === undefined),
    ).toBe(true);
    expect(deleteSpot(set, 0, rule).spots).toEqual([]);
  });

  it("are not other features at the same place", () => {
    const rock: MapFeature = {
      name: "rock",
      x: SIZE.width - 700,
      z: 900,
      rot: 0,
    };
    const list = [vent(700, 900), rock, vent(SIZE.width - 700, 900)];
    const set = withIndoor(
      ...([list, 0, { open: 1 }, ruleOf("eastWest")] as const),
      ({ name }) => name === "GeoVent",
    );
    expect(set.map(({ indoor }) => indoor?.open)).toEqual([1, undefined, 3]);
  });
});

describe("what is saved", () => {
  const written = (indoor: unknown) =>
    JSON.stringify({
      ...JSON.parse(serializeMapDoc(emptyMapDoc())),
      metalSpots: [{ x: 1, z: 2, metal: 3, indoor }],
      features: [{ name: "GeoVent", x: 1, z: 2, rot: 0, indoor }],
    });

  it("comes back, with a field that this version does not know", () => {
    const own = { look: "poor", open: 2, trunk: false, later: 1 };
    const read = parseMapDoc(written(own));
    if (!("doc" in read)) throw new Error(read.error);
    const { doc } = read;
    expect(doc.metalSpots[0].indoor).toEqual(own);
    expect(doc.features[0].indoor).toEqual(own);
    expect(parseMapDoc(serializeMapDoc(doc))).toEqual({ doc });
  });

  it.each([
    [{ look: "huge" }, "metalSpots[0].indoor.look"],
    [{ open: 4 }, "metalSpots[0].indoor.open"],
    [{ trunk: 1 }, "metalSpots[0].indoor.trunk"],
  ])("is refused where it is wrong: %o", (indoor, path) => {
    expect(parseMapDoc(written(indoor))).toEqual({
      error: expect.stringContaining(path),
    });
  });
});

describe("the warnings", () => {
  const textsOf = (doc: MapDoc, hasMetal = true) =>
    indoorSpotProblems(doc, SIZE, hasMetal).map(({ text }) => text);

  it("has none for a spot with room round it", () => {
    const doc = docOf([spot(1024, 1024)], { features: [vent(1200, 1312)] });
    expect(textsOf(doc)).toEqual([]);
    // And the room has none because of it.
    const { text } = {
      text: roomProblems({ doc, texture: SIZE, groundAt: null }),
    };
    expect(text.filter(({ where }) => where.tool !== "rooms")).toEqual([]);
  });

  it("says that a map with rooms has no metal", () => {
    expect(textsOf(docOf([]), false)).toEqual([
      expect.stringMatching(/^The map has rooms and no metal\./),
    ]);
    expect(textsOf(docOf([], { rooms: undefined }), false)).toEqual([]);
  });

  it("names the spots that are too close to a wall", () => {
    const doc = docOf([spot(1024, 1024), spot(630, 1024)], {
      features: [vent(1024, 630)],
    });
    const [problem] = indoorSpotProblems(doc, SIZE, true);
    expect(textsOf(doc)).toEqual([
      "Too close to a wall or an edge: metal spot 2 and vent 1. A spot needs 128 elmos of floor to each side.",
    ]);
    expect(problem.where).toEqual({ tool: "metal", at: { x: 632, z: 1024 } });
    expect(textsOf(docOf([spot(640, 1024)]))).toEqual([]);
  });

  it("says that one is in a hall or a doorway", () => {
    const way = hall("h", [
      [24, 13],
      [36, 13],
    ]);
    const inHall = docOf([spot(1900, 832)], {}, [ROOM, way]);
    const atDoor = docOf([spot(1424, 832)]);
    for (const doc of [inHall, atDoor])
      expect(textsOf(doc)).toEqual([
        "In a hall or a doorway, where a building closes the way: metal spot 1.",
      ]);
  });

  it("says that something stands in the way", () => {
    const crates = (x: number, z: number, name = "cbi_crates") => ({
      features: [{ name, x, z, rot: 0 }],
    });
    const own = [spot(1024, 1024)];
    const said = "A feature or another spot is in the way at metal spot 1.";
    expect(textsOf(docOf(own, crates(1088, 1024)))).toEqual([said]);
    expect(textsOf(docOf(own, crates(1200, 1024)))).toEqual([]);
    expect(textsOf(docOf(own, crates(1040, 1024, "rock")))).toEqual([said]);
    // Units walk over it.
    expect(textsOf(docOf(own, crates(1024, 1024, "cbi_pad")))).toEqual([]);
    expect(textsOf(docOf([...own, spot(1200, 1024)]))).toEqual([
      "A feature or another spot is in the way at metal spot 1 and metal spot 2.",
    ]);
  });

  it("says that a builder cannot get to the open side", () => {
    // A row of crates across the room, with the door on the other side of it.
    const row = Array.from({ length: 16 }, (_, n) => ({
      ...{ name: "cbi_crates", x: 544 + 64 * n, z: 1152, rot: 0 },
    }));
    const doc = (features: MapFeature[]) =>
      docOf([spot(1024, 1344)], { features });
    expect(textsOf(doc(row))).toEqual([
      "Units cannot get to the open side of metal spot 1.",
    ]);
    expect(textsOf(doc(row.filter((_, n) => n !== 3 && n !== 4)))).toEqual([]);
  });
});

it("a room of the mockup's size has the spots of this test on its floor", () => {
  const grid = roomGrid({ shapes: [ROOM] }, SIZE);
  expect(stateAt(grid, { x: 1024, z: 1024 })).toBe(FLOOR);
});
