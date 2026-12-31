import { describe, expect, it } from "vitest";
import { INDOOR_PIECES } from "@/lego/indoorPieces";
import { furniture } from "./furnish";
import { box, DROP_ALL, hall } from "./layoutRooms";
import {
  emptyMapDoc,
  type MapFeature,
  type MapPoint,
  type RoomShape,
  type Rooms,
} from "./mapDoc";
import { symmetryCopies } from "./placedCopies";
import { foldedShape } from "./roomEdits";
import { roomGrid } from "./roomGrid";
import { type PlacedLight, roomLights } from "./roomLights";
import { type RoomPiece, roomPieces } from "./roomPieces";
import { SQUARE } from "./roomShapes";

const WIDE = 32;
const SIZE = { width: WIDE * SQUARE, height: WIDE * SQUARE };
const ROOM = box("room", [6, 6, 20, 16], { border: 128 });

function lightsOf(
  shapes: RoomShape[],
  {
    pieces,
    features = [],
    ...more
  }: Partial<Rooms> & { pieces?: RoomPiece[]; features?: MapFeature[] } = {},
) {
  const rooms: Rooms = { height: 100, shapes, ...more };
  const grid = roomGrid(rooms, SIZE);
  const made = pieces ? { pieces } : roomPieces(grid, rooms);
  return roomLights(grid, rooms, made, features);
}
/** A light bay on the north wall of the room, by its square. */
const bay = (square: number, piece = "wall-light"): RoomPiece => ({
  ...{ piece, x: square * SQUARE, z: 6 * SQUARE, rot: 0, as: "bay" },
});
const lamp = (name: string, x: number, z: number): MapFeature => ({
  ...{ name: `cbi_${name}`, x, z, rot: 0 },
});
const endsOf = ({ from, to = from }: PlacedLight): MapPoint[] =>
  [from, to].map(([x, z]) => ({ x, z }));

describe("the lights of rooms", () => {
  it("are one line for light bays close together on a wall", () => {
    const lights = lightsOf([ROOM], { pieces: [bay(8), bay(10), bay(13)] });
    expect(lights).toHaveLength(1);
    expect(lights[0]).toMatchObject({
      from: [8 * SQUARE + 9, 6 * SQUARE + 11],
      to: [13 * SQUARE + 55, 6 * SQUARE + 11],
      colour: "ordinary",
    });
    // Three bays between them are too many.
    expect(lightsOf([ROOM], { pieces: [bay(8), bay(12)] })).toHaveLength(1);
    expect(lightsOf([ROOM], { pieces: [bay(8), bay(13)] })).toHaveLength(2);
  });

  it("are two lines at a corner, and for two colours", () => {
    const side = { ...bay(0), x: 20 * SQUARE, z: 8 * SQUARE, rot: 270 };
    expect(lightsOf([ROOM], { pieces: [bay(18), side] })).toHaveLength(2);
    const red = bay(9, "wall-alarm");
    const colours = lightsOf([ROOM], { pieces: [bay(8), red] }).map(
      ({ colour }) => colour,
    );
    expect(colours.toSorted()).toEqual(["alarm", "ordinary"]);
  });

  it("do not go on past a doorway", () => {
    const door = {
      ...{ id: "d", from: "c1", at: 8, width: 96, state: "open" },
    };
    const other = box("other", [6, 0, 20, 4]);
    const shapes = [other, { ...ROOM, doors: [door] }];
    const lights = lightsOf(shapes, { pieces: [bay(8), bay(11)] });
    expect(lights).toHaveLength(2);
  });

  it("leave out a weak lamp close to a stronger one of its colour", () => {
    const [x, z] = [10 * SQUARE, 6 * SQUARE + 40];
    const red = { pieces: [bay(9, "wall-alarm")] };
    const near = lightsOf([ROOM], {
      ...{ ...red, features: [lamp("emergency_lamp", x, z)] },
    });
    expect(near).toHaveLength(1);
    const far = lightsOf([ROOM], {
      ...{ ...red, features: [lamp("emergency_lamp", x, z + 300)] },
    });
    expect(far).toHaveLength(2);
    const other = lightsOf([ROOM], {
      ...{ ...red, features: [lamp("light_post", x, z)] },
    });
    expect(other).toHaveLength(2);
  });

  it("go away with a lamp that is deleted", () => {
    const post = lamp("light_post", 800, 700);
    expect(lightsOf([ROOM], { pieces: [], features: [post] })).toEqual([
      {
        ...{ from: [800, 700], height: 19, reach: 230 },
        ...{ strength: 0.5, colour: "ordinary" },
      },
    ]);
    expect(lightsOf([ROOM], { pieces: [], features: [] })).toEqual([]);
  });

  it("stand under the crystal of the core, which is beside its origin", () => {
    const core = lamp("core", 700, 700);
    const at = (rot: number) =>
      lightsOf([ROOM], { pieces: [], features: [{ ...core, rot }] })[0];
    expect(at(0)).toMatchObject({ from: [836, 700], height: 30, reach: 400 });
    const [x, z] = at(90).from;
    expect([Math.round(x), Math.round(z)]).toEqual([700, 564]);
  });

  it("come from no door, and from no lamp outside of the rooms", () => {
    const doors = INDOOR_PIECES.filter(({ name }) => name.startsWith("door-"));
    expect(doors.length).toBeGreaterThan(10);
    const features = doors.map(({ name }) =>
      lamp(name.replaceAll("-", "_"), 800, 700),
    );
    expect(lightsOf([ROOM], { pieces: [], features })).toEqual([]);
    const outside = lamp("light_post", 1800, 1800);
    expect(lightsOf([ROOM], { pieces: [], features: [outside] })).toEqual([]);
  });

  it("are mirrored on a mirrored map", () => {
    const [mirror] = symmetryCopies("eastWest", SIZE.width, SIZE.height);
    const own = {
      ...box("room", [3, 6, 13, 16], { border: 128, cut: 2 }),
      ...{ group: "g", use: "command" },
    };
    const deck = { ...box("deck", [3, 20, 13, 28]), group: "h" };
    const shapes = [
      ...[DROP_ALL(WIDE, WIDE), own, deck],
      ...[own, deck].map((one) => ({
        ...foldedShape(one, mirror),
        id: `${one.id} copy`,
      })),
    ];
    for (const style of ["military", "dim"]) {
      const lights = lightsOf(shapes, { style });
      expect(lights.length).toBeGreaterThan(10);
      // The lamp of a light bay is a little off its middle, and a model is not mirrored.
      for (const one of lights) {
        const ends = endsOf(one).map(mirror.at);
        const twin = lights.find(
          (other) =>
            other.colour === one.colour &&
            ends.every((end) =>
              endsOf(other).some(
                ({ x, z }) => Math.hypot(x - end.x, z - end.z) < 7,
              ),
            ),
        );
        expect(twin, JSON.stringify(one)).toBeDefined();
      }
    }
  });

  it("have a red lamp only in a dim base", () => {
    const room = { ...ROOM, use: "command" };
    const redOf = (style: string) =>
      lightsOf([room], { style }).filter(({ colour }) => colour === "alarm");
    expect(redOf("military")).toEqual([]);
    expect(redOf("dim").length).toBeGreaterThan(0);
  });

  it("come from the props of Furnish, in each style", () => {
    for (const style of ["military", "flagship", "research", "dim"]) {
      const room = { ...ROOM, use: "command" };
      const rooms = { height: 100, shapes: [room], style };
      const doc = { ...emptyMapDoc(), rooms };
      const features = furniture(doc, "room", {
        ...{ ...SIZE, symmetry: "none", starts: [] },
      });
      const lights = lightsOf([room], { style, pieces: [], features });
      expect(lights.length, style).toBeGreaterThan(1);
    }
  });

  it("light the edge of a deck and not its middle", () => {
    const deck = box("deck", [6, 6, 20, 16]);
    const lights = lightsOf([DROP_ALL(WIDE, WIDE), deck]);
    const edge = lights.filter(({ colour }) => colour === "edge");
    expect(edge.length).toBeGreaterThanOrEqual(4);
    for (const { from, reach } of edge)
      expect(Math.hypot(from[0] - 832, from[1] - 704)).toBeGreaterThan(reach);
  });

  it("are those that the author chose, also none", () => {
    const own = { id: "l", x: 800, z: 700, reach: 200, strength: 0.7 };
    const lights = [
      { ...own, colour: "energy" },
      { ...own, id: "m", colour: "of a later version" },
    ];
    expect(lightsOf([{ ...ROOM, lights, lamps: false }])).toEqual([
      {
        ...{ from: [800, 700], height: 40, reach: 200 },
        ...{ strength: 0.7, colour: "energy" },
      },
    ]);
    expect(lightsOf([{ ...ROOM, lamps: false }])).toEqual([]);
    const lamps = lightsOf([ROOM]);
    expect(lamps.length).toBeGreaterThan(0);
    expect(lightsOf([{ ...ROOM, lights }])).toHaveLength(lamps.length + 1);
  });

  it("are there in a hall", () => {
    const passage = hall(
      "hall",
      [
        [6, 10],
        [20, 10],
      ],
      { border: 64 },
    );
    expect(lightsOf([passage]).length).toBeGreaterThan(0);
  });
});
