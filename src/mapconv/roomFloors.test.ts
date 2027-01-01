import { describe, expect, it } from "vitest";
import { type FloorPaint, LINE, paintFor, THIN } from "./floorPaint";
import { furniture } from "./furnish";
import { withBlocks } from "./indoorFeatures";
import { box, hall } from "./layoutRooms";
import {
  emptyMapDoc,
  type FloorMark,
  type MapDoc,
  type MapFeature,
  type MapPoint,
  parseMapDoc,
  type RoomShape,
  serializeMapDoc,
} from "./mapDoc";
import { symmetryCopies } from "./placedCopies";
import { foldedShape, movedShape, withNewIds } from "./roomEdits";
import {
  outlineOfMark,
  placedFloors,
  placedZone,
  type RoomFloor,
  roomFloors,
} from "./roomFloors";
import { FLOOR, quarterAt, roomGrid } from "./roomGrid";
import { DARK, LIGHT, ROOM_STYLES } from "./roomGround";
import { ROOM_USES } from "./roomMixes";
import { isHall, isRoom, SQUARE } from "./roomShapes";

const WIDE = 40;
const SIZE = { width: WIDE * SQUARE, height: WIDE * SQUARE };
const door = (from: string, at: number, width = 96) => ({
  ...{ id: `${from} ${at}`, from, at, width, state: "open" },
});
const usedRoom = (use?: string, over: object = {}): RoomShape => ({
  ...box("room", [8, 6, 22, 17], { border: 128, cut: 2 }),
  ...{ use, doors: [door("c2", 10), door("c3", 14, 192)] },
  ...over,
});
const docOf = (shapes: RoomShape[], more: Partial<MapDoc> = {}): MapDoc => ({
  ...emptyMapDoc(),
  rooms: { height: 100, shapes },
  ...more,
});
const floorsOf = (doc: MapDoc, style?: string, seed?: number): RoomFloor[] => {
  const rooms = { ...{ height: 0, shapes: [] }, ...doc.rooms, style, seed };
  return roomFloors(roomGrid(rooms, SIZE), rooms, doc);
};
const floorOf = (doc: MapDoc, style?: string, seed?: number, id = "room") => {
  const found = floorsOf(doc, style, seed).find(({ shape }) => shape === id);
  if (!found) throw new Error(`no floor for ${id}`);
  return found;
};
const placesOf = (paint: FloorPaint) =>
  ("fill" in paint ? paint.fill : paint.line).map(([x, z]) => ({ x, z }));
const markPlaces = (floor: RoomFloor) =>
  floor.marks.flatMap((mark) => paintFor(mark).flatMap(placesOf));
const kindsOf = (floor: RoomFloor) => [
  ...new Set(floor.marks.map(({ is }) => is)),
];

const readBack = (doc: MapDoc): MapDoc => {
  const read = parseMapDoc(serializeMapDoc(doc));
  if (!("doc" in read)) throw new Error(read.error);
  return read.doc;
};

const USES = [...ROOM_USES, undefined];

describe("the floor that coilbox picks", () => {
  it("has zones for each use in each style, of at most two kinds", () => {
    for (const style of ROOM_STYLES)
      for (const use of USES) {
        const { zones } = floorOf(docOf([usedRoom(use)]), style);
        const kinds = new Set(zones.map(({ is }) => is));
        expect(kinds.size).toBeLessThanOrEqual(2);
        expect(zones.length).toBeGreaterThan(0);
      }
  });

  it("has the paint of its style", () => {
    const paintOf = (style: string) =>
      new Set(
        USES.flatMap((use) => kindsOf(floorOf(docOf([usedRoom(use)]), style))),
      );
    expect(paintOf("flagship").size).toBe(0);
    for (const style of ["military", "dim"])
      for (const is of ["bays", "arrows", "stripes", "code", "emblem"])
        expect(paintOf(style)).toContain(is);
    expect(paintOf("research")).toContain("code");
    for (const is of ["stripes", "chevrons", "emblem", "landing"])
      expect(paintOf("research")).not.toContain(is);
  });

  it("stays on the floor of its room", () => {
    for (const use of USES)
      for (const seed of [1, 2, 3, 4]) {
        const doc = docOf([usedRoom(use)]);
        const grid = roomGrid(doc.rooms ?? { shapes: [] }, SIZE);
        const floor = floorOf(doc, "military", seed);
        for (const at of markPlaces(floor)) {
          const n = quarterAt(grid, at);
          expect([use, grid.state[n], grid.shape[n]]).toEqual([use, FLOOR, 0]);
        }
      }
  });

  it("has nothing in a doorway", () => {
    for (const use of USES) {
      const doc = docOf([usedRoom(use)]);
      const grid = roomGrid(doc.rooms ?? { shapes: [] }, SIZE);
      expect(grid.doors).toHaveLength(2);
      for (const { middle } of grid.doors)
        for (const at of markPlaces(floorOf(doc)))
          expect(Math.hypot(at.x - middle.x, at.z - middle.z)).toBeGreaterThan(
            48,
          );
    }
  });

  it("has nothing in a small room", () => {
    const small = {
      ...box("room", [8, 6, 11, 17], { border: 128 }),
      use: "hangar",
    };
    expect(floorOf(docOf([small]))).toMatchObject({ zones: [], marks: [] });
  });

  it("goes round metal spots", () => {
    for (const use of USES) {
      const spots = [
        { x: 960, z: 730, metal: 2 },
        { x: 740, z: 560, metal: 2 },
      ];
      const doc = docOf([usedRoom(use)], { metalSpots: spots });
      for (const at of markPlaces(floorOf(doc)))
        for (const spot of spots)
          expect(
            Math.max(Math.abs(at.x - spot.x), Math.abs(at.z - spot.z)),
          ).toBeGreaterThan(112);
    }
  });

  it("is the same for the same seed, and another for some other", () => {
    const doc = docOf([usedRoom()]);
    expect(floorOf(doc, "military", 5)).toEqual(floorOf(doc, "military", 5));
    const all = [1, 2, 3, 4, 5, 6].map((seed) =>
      JSON.stringify(floorOf(doc, "military", seed)),
    );
    expect(new Set(all).size).toBeGreaterThan(1);
  });

  it("is light or dark by what the room is for, in each style", () => {
    const dark = Object.fromEntries(
      ROOM_STYLES.map((style) => [
        style,
        ROOM_USES.filter(
          (use) => floorOf(docOf([usedRoom(use)]), style).floor === "dark",
        ).toSorted(),
      ]),
    );
    expect(dark).toEqual({
      military: ["command", "storage"],
      research: ["command", "storage"],
      dim: ["command", "storage"],
      flagship: ["command", "hangar"],
    });
  });

  it("is dark on every deck but those of the flagship, which go by their use", () => {
    for (const style of ROOM_STYLES)
      for (const use of USES) {
        const deck = usedRoom(use, { border: undefined, doors: [] });
        expect([style, use, floorOf(docOf([deck]), style).floor]).toEqual([
          ...[style, use],
          style !== "flagship" || use === "command" || use === "hangar"
            ? "dark"
            : "light",
        ]);
      }
  });

  it("is dark in halls, and what the author chose anywhere", () => {
    const passage = hall("hall", [
      [22, 11],
      [30, 11],
    ]);
    const doc = docOf([usedRoom("hangar"), passage]);
    expect(floorOf(doc, "military", 1, "hall").floor).toBe("dark");
    for (const floor of ["light", "dark"])
      for (const use of USES)
        for (const border of [128, undefined]) {
          const own = docOf([usedRoom(use, { floor, border })]);
          expect(floorOf(own).floor).toBe(floor);
        }
  });

  describe("with a plate and paint", () => {
    const inside = (plate: readonly MapPoint[], { x, z }: MapPoint) =>
      plate.reduce((isIn, a, n) => {
        const b = plate[(n + 1) % plate.length];
        const isCrossed =
          a.z > z !== b.z > z &&
          x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x;
        return isCrossed ? !isIn : isIn;
      }, false);
    /** The lanes and signs that lie over the edge of a plate that is not their own. */
    const overEdges = ({ zones, marks }: RoomFloor) =>
      marks
        .filter(({ is }) => is === "lane" || is === "code")
        .filter((mark) => {
          const corners = outlineOfMark(mark);
          const on = corners.flatMap((a, n) => {
            const b = corners[(n + 1) % corners.length];
            return [0, 0.25, 0.5, 0.75].map((part) => ({
              x: a.x + (b.x - a.x) * part,
              z: a.z + (b.z - a.z) * part,
            }));
          });
          return zones.some(({ is, with: lead, corners: plate }) => {
            if (is !== "metal" || lead || !plate) return false;
            const count = on.filter((at) => inside(plate, at)).length;
            return count > 0 && count < on.length;
          });
        });
    const spots = [
      [],
      [{ x: 740, z: 560, metal: 2 }],
      [{ x: 800, z: 736, metal: 2 }],
      [{ x: 1160, z: 900, metal: 2 }],
    ];
    const everyRoom = (check: (floor: RoomFloor, name: string) => void) => {
      for (const style of ROOM_STYLES)
        for (const use of USES)
          for (const border of [128, undefined])
            for (const [n, metalSpots] of spots.entries())
              for (const seed of [1, 2, 3]) {
                const doc = docOf([usedRoom(use, { border })], { metalSpots });
                check(
                  floorOf(doc, style, seed),
                  `${style} ${use} ${border} spots ${n} seed ${seed}`,
                );
              }
    };

    it("has every lane and sign wholly on it or wholly beside it", () => {
      let both = 0;
      everyRoom((floor, name) => {
        expect(overEdges(floor), name).toEqual([]);
        const has = (is: string) => floor.marks.some((one) => one.is === is);
        if (has("lane") && floor.zones.some(({ id }) => id === "plate"))
          both += 1;
      });
      expect(both).toBeGreaterThan(0);
    });

    const lane = {
      id: "l",
      is: "lane",
      x: 960,
      turn: 90,
      long: 304,
      wide: 128,
    };
    const sign = { id: "s", is: "code", turn: 0, wide: 64, text: "F1" };

    it("lays its own plate so that paint of the author is whole", () => {
      for (const style of ROOM_STYLES)
        for (const x of [820, 900, 960, 1040, 1100]) {
          const marks = [
            { ...lane, z: 736 },
            { ...sign, x, z: 560 },
          ];
          const deck = { border: undefined, doors: [], marks };
          for (const use of ["storage", undefined])
            expect(
              overEdges(floorOf(docOf([usedRoom(use, deck)]), style)),
            ).toEqual([]);
        }
    });

    it("picks no lane or sign that a plate of the author would cut", () => {
      const own = [
        {
          ...{ id: "z", is: "metal", kind: "outline" },
          corners: [
            { x: 700, z: 600 },
            { x: 900, z: 600 },
            { x: 900, z: 900 },
            { x: 700, z: 900 },
          ],
        },
      ];
      for (const style of ROOM_STYLES)
        for (const use of USES)
          expect(
            overEdges(
              floorOf(
                docOf([usedRoom(use, { zones: own, border: undefined })]),
                style,
              ),
            ),
          ).toEqual([]);
    });
  });

  /** Rooms in a row, each with a hall to the next. */
  const row = (rooms: object[]) =>
    docOf(
      rooms.flatMap((own, n) => [
        {
          ...box(`r${n}`, [2 + 10 * n, 4, 8 + 10 * n, 10], { border: 64 }),
          ...own,
        } as RoomShape,
        ...(n > 0
          ? [
              hall(`h${n}`, [
                [10 * n - 3, 7],
                [10 * n + 3, 7],
              ]),
            ]
          : []),
      ]),
    );
  const floorsIn = (doc: MapDoc, style = "military") =>
    floorsOf(doc, style)
      .filter(({ shape }) => shape.startsWith("r"))
      .map(({ floor }) => floor);

  it("is not that of the rooms beside it in a room that is for nothing", () => {
    for (const style of ROOM_STYLES) {
      const all = floorsIn(row([{}, {}, {}, {}]), style);
      for (let n = 1; n < all.length; n++) expect(all[n]).not.toBe(all[n - 1]);
    }
    expect(floorsIn(row([{ use: "hangar" }, {}, { use: "hall" }]))).toEqual([
      ...["light", "dark", "light"],
    ]);
    expect(floorsIn(row([{ use: "storage" }, {}, { floor: "dark" }]))).toEqual([
      ...["dark", "light", "dark"],
    ]);
  });

  it("is the same in both rooms of a pair, whatever is beside them", () => {
    const pair = { group: "pair" };
    const all = floorsIn(row([pair, { use: "hangar" }, {}, pair]));
    expect(all[0]).toBe(all[3]);
  });

  it("has a plate on one of two dark decks and hexagons on the next", () => {
    const deck = { border: undefined };
    const kinds = floorsOf(row([deck, deck, deck]), "military")
      .filter(({ shape }) => shape.startsWith("r"))
      .map(({ zones }) => zones[0]?.is);
    expect(kinds).toEqual(["metal", "hexagons", "metal"]);
  });

  it("keeps half of the plate of a deck where a metal spot is in the way", () => {
    const deck = usedRoom(undefined, { border: undefined, doors: [] });
    const area = (doc: MapDoc) => {
      const corners =
        floorOf(doc).zones.find(({ id }) => id === "plate")?.corners ?? [];
      return Math.abs(
        corners.reduce((sum, one, n) => {
          const next = corners[(n + 1) % corners.length];
          return sum + (one.x * next.z - next.x * one.z) / 2;
        }, 0),
      );
    };
    const whole = area(docOf([deck]));
    const spot = { x: 800, z: 736, metal: 2 };
    const half = area(docOf([deck], { metalSpots: [spot] }));
    expect(whole).toBeGreaterThan(0);
    expect(half / whole).toBeGreaterThan(0.3);
    expect(half / whole).toBeLessThan(0.6);
  });

  it("gives way to what the author chose, also to nothing", () => {
    const own = [
      { id: "z", is: "grate", kind: "ring", x: 900, z: 700, outer: 90 },
    ];
    const chosen = floorOf(docOf([usedRoom("hangar", { zones: own })]));
    expect(chosen.zones).toEqual(own);
    expect(kindsOf(chosen)).toContain("bays");
    const none = floorOf(docOf([usedRoom("hangar", { zones: [], marks: [] })]));
    expect(none).toMatchObject({ zones: [], marks: [] });
  });

  it("is mirrored in a mirrored copy", () => {
    const [copy] = symmetryCopies("eastWest", SIZE.width, SIZE.height);
    for (const use of USES)
      for (const seed of [1, 2, 3]) {
        const own = usedRoom(use, {
          ...box("room", [4, 6, 16, 17], { border: 128, cut: 2 }),
          ...{ use, doors: [door("c2", 10)], group: "g" },
        });
        const other = { ...foldedShape(own, copy), id: "other" };
        const doc = docOf([own, other]);
        const spots = (id: string, at = (place: MapPoint) => place) =>
          floorOf(doc, "military", seed, id)
            .marks.filter(({ is }) => is !== "code")
            .map(({ is, x, z }) => {
              const to = at({ x, z });
              return `${is} ${Math.round(to.x)} ${Math.round(to.z)}`;
            })
            .toSorted();
        expect(spots("other")).toEqual(spots("room", copy.at));
      }
  });

  it("has no paint under the props that Furnish puts there", () => {
    const boxesOf = (features: readonly MapFeature[]) =>
      withBlocks(features).filter(({ name }) => name.startsWith("cbi_"));
    for (const style of ROOM_STYLES)
      for (const use of ROOM_USES) {
        const doc = docOf([usedRoom(use)]);
        const styled = {
          ...doc,
          rooms: { ...{ height: 0, shapes: [] }, ...doc.rooms, style },
        };
        const features = furniture(styled, "room", {
          ...{ ...SIZE, symmetry: "none", starts: [] },
        });
        expect(features.length).toBeGreaterThan(0);
        const floor = floorOf({ ...styled, features }, style);
        for (const at of markPlaces(floor))
          for (const prop of boxesOf(features))
            expect([
              style,
              use,
              prop.name,
              Math.hypot(at.x - prop.x, at.z - prop.z),
            ]).toSatisfy((all: unknown[]) => Number(all[3]) > 24);
      }
  });
});

describe("a saved floor", () => {
  const marks: FloorMark[] = [
    { id: "m1", is: "code", x: 640, z: 640, turn: 0, text: "A7" },
    { id: "m2", is: "bays", x: 900, z: 700, turn: 90, count: 2 },
  ];
  const zones = [
    {
      ...{ id: "z1", is: "metal", kind: "outline" },
      corners: [
        { x: 600, z: 600 },
        { x: 700, z: 600 },
        { x: 700, z: 700 },
      ],
    },
    { id: "z2", is: "grate", kind: "ring", x: 900, z: 700, outer: 90 },
    { id: "z3", is: "metal", kind: "side", from: "c1", width: 96 },
  ];
  const lights = [
    { id: "l1", x: 700, z: 800, reach: 200, strength: 1, colour: "alarm" },
  ];
  const own = () =>
    usedRoom("lab", { floor: "dark", zones, marks, lights }) as RoomShape;

  it("comes back from the file, with kinds of a later version", () => {
    const later = {
      zones: [...zones, { id: "z9", is: "moss", kind: "blob", size: 4 }],
      marks: [...marks, { ...marks[0], id: "m9", is: "later", size: 4 }],
    };
    const doc = docOf([{ ...own(), ...later } as RoomShape]);
    const back = readBack(doc);
    expect(back.rooms?.shapes[0]).toEqual(doc.rooms?.shapes[0]);
    const floor = floorOf(back);
    expect(floor.zones).toHaveLength(4);
    const shape = back.rooms?.shapes[0];
    if (!shape || !isRoom(shape)) throw new Error("no room");
    expect(floor.zones.map((one) => placedZone(shape, one) !== null)).toEqual([
      ...[true, true, true, false],
    ]);
    expect(paintFor(floor.marks[2])).toEqual([]);
  });

  it("moves with its room", () => {
    const moved = movedShape(own(), { x: 64, z: -128 });
    expect(moved).toMatchObject({
      marks: [
        { x: 704, z: 512, turn: 0 },
        { x: 964, z: 572, turn: 90 },
      ],
      zones: [
        { corners: [{ x: 664, z: 472 }, {}, {}] },
        { x: 964, z: 572 },
        {},
      ],
      lights: [{ x: 764, z: 672 }],
    });
  });

  it("turns and mirrors with its room, and its text can still be read", () => {
    const [mirror] = symmetryCopies("eastWest", SIZE.width, SIZE.height);
    const [turn] = symmetryCopies("centre", SIZE.width, SIZE.height);
    expect(foldedShape(own(), mirror)).toMatchObject({
      marks: [{ x: 1920, z: 640, turn: 180, flip: true }, { turn: 90 }],
    });
    expect(foldedShape(own(), turn)).toMatchObject({
      marks: [{ x: 1920, z: 1920, turn: 180 }, { turn: 270 }],
    });
    const text = (mark: FloorMark) =>
      paintFor(mark).map((one) =>
        placesOf(one).map(({ x, z }) =>
          [x - mark.x, z - mark.z].map((n) => Math.round(n) + 0),
        ),
      );
    for (const copy of [mirror, turn]) {
      const made = foldedShape(own(), copy);
      if (!isRoom(made) || !made.marks) throw new Error("no marks");
      expect(text(made.marks[0])).toEqual(text(marks[0]));
    }
  });

  it("goes to the other side of a mirrored hall", () => {
    const [mirror] = symmetryCopies("eastWest", SIZE.width, SIZE.height);
    const passage = {
      ...hall("hall", [
        [6, 11],
        [16, 11],
      ]),
      zones: [
        {
          id: "z",
          is: "metal",
          kind: "side",
          from: "c1",
          on: "left",
          width: 40,
        },
      ],
    } as RoomShape;
    const made = foldedShape(passage, mirror);
    if (!isHall(passage) || !isHall(made) || !made.zones || !passage.zones)
      throw new Error("no hall");
    const [a, b] = [
      placedZone(passage, passage.zones[0]),
      placedZone(made, made.zones[0]),
    ];
    if (!a || !b || !("outline" in a) || !("outline" in b))
      throw new Error("no zone");
    const rows = (all: [number, number][]) =>
      [...new Set(all.map(([, z]) => z))].toSorted();
    expect(rows(b.outline)).toEqual(rows(a.outline));
  });

  it("gets ids of its own in a copy", () => {
    const made = withNewIds(own());
    if (!isRoom(made)) throw new Error("no room");
    expect(made.marks?.[0].id).not.toBe("m1");
    expect(made.zones?.[0].id).not.toBe("z1");
    expect(made.lights?.[0].id).not.toBe("l1");
  });
});

describe("the numbers of a row of bays", () => {
  const WALLS = ["c1", "c2", "c3", "c4"];
  /** A hangar with a door in every wall but one. */
  const hangarAt = (wall: string): RoomShape => ({
    ...box("room", [8, 6, 24, 22], { border: 128 }),
    ...{ use: "hangar" },
    doors: WALLS.filter((one) => one !== wall).map((one) => door(one, 16)),
  });
  const middleOf = (paint: FloorPaint[]) => {
    const all = paint.flatMap(placesOf);
    const sum = (of: (at: MapPoint) => number) =>
      all.reduce((n, at) => n + of(at), 0) / all.length;
    return { x: sum(({ x }) => x), z: sum(({ z }) => z) };
  };
  const isLower = (from: MapPoint, to: MapPoint, way: MapPoint) =>
    (to.x - from.x) * way.x + (to.z - from.z) * way.z > 0;
  /** Checks that each number is further on than the one before it, in the direction from its 0 to
   *  the digit after that. */
  const readsUp = (mark: FloorMark) => {
    const alone = Array.from({ length: mark.count ?? 0 }, (_, n) =>
      paintFor({ ...mark, count: 1, text: String(1 + n) }),
    );
    // The outline first, and then the two digits.
    const [, zero, ...digit] = alone[0];
    const [from, to] = [middleOf([zero]), middleOf(digit)];
    const way = { x: to.x - from.x, z: to.z - from.z };
    const all = paintFor(mark);
    let at = 0;
    const rows = alone.map(({ length }) => {
      const own = all.slice(at, at + length);
      at += length;
      return middleOf(own.slice(0, 1));
    });
    expect(rows.length).toBeGreaterThan(1);
    for (const [n, one] of rows.slice(1).entries())
      expect(isLower(rows[n], one, way)).toBe(true);
  };
  const baysIn = (shape: RoomShape) => {
    const { marks } = floorOf(docOf([shape]), "military");
    const found = marks.find(({ is }) => is === "bays");
    if (!found) throw new Error("no bays");
    return found;
  };

  it("go up in the direction that they are read in, at each wall", () => {
    const turns = WALLS.map((wall) => {
      const bays = baysIn(hangarAt(wall));
      readsUp(bays);
      return bays.turn;
    });
    expect(new Set(turns)).toEqual(new Set([0, 90, 180, 270]));
  });

  it("do so in a mirrored room, from the same number", () => {
    for (const symmetry of ["eastWest", "northSouth", "centre"] as const) {
      const [copy] = symmetryCopies(symmetry, SIZE.width, SIZE.height);
      for (const wall of WALLS) {
        const made = foldedShape(hangarAt(wall), copy);
        readsUp(baysIn(made));
        // And one that the author changed, which has its marks from the original.
        const text = "4";
        const saved = {
          ...hangarAt(wall),
          marks: [{ ...baysIn(hangarAt(wall)), text }],
        } as RoomShape;
        const bays = baysIn(foldedShape(saved, copy));
        expect(bays.text).toBe(text);
        readsUp(bays);
      }
    }
  });
});

describe("what Compile is given of the floors", () => {
  const placed = (doc: MapDoc, style: string) => {
    const rooms = { ...{ height: 0, shapes: [] }, ...doc.rooms, style };
    return { rooms, ...placedFloors(rooms, SIZE, doc) };
  };

  it("has the zones and the paint of every room", () => {
    const doc = docOf([usedRoom("hangar")]);
    const floor = floorOf(doc, "military");
    const { zones, paint, floors } = placed(doc, "military");
    expect(zones).toHaveLength(floor.zones.length);
    expect(zones.length).toBeGreaterThan(0);
    expect(paint).toEqual(floor.marks.flatMap((mark) => paintFor(mark)));
    expect(new Set(floors)).toEqual(new Set([LIGHT]));
  });

  it("is dark where the room is", () => {
    const doc = docOf([usedRoom("command")]);
    const { floors, rooms } = placed(doc, "flagship");
    const { state } = roomGrid(rooms, SIZE);
    for (const [n, floor] of floors.entries())
      expect(floor).toBe(state[n] === FLOOR ? DARK : LIGHT);
  });

  it("has thin lines in research", () => {
    const widest = (style: string) => {
      const { paint } = placed(docOf([usedRoom("storage")]), style);
      const lane = paint.find((one) => "line" in one && one.line.length === 2);
      return lane && "wide" in lane ? lane.wide : 0;
    };
    expect(widest("research")).toBe(THIN);
    expect(widest("military")).toBe(LINE);
  });
});
