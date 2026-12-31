import { describe, expect, it } from "vitest";
import { box, DROP_ALL, hall } from "./layoutRooms";
import {
  emptyMapDoc,
  type Hall,
  type MapDoc,
  type MapPoint,
  parseMapDoc,
  type Room,
  type RoomShape,
  serializeMapDoc,
} from "./mapDoc";
import { placeAt } from "./roomChains";
import {
  addShape,
  chooseBay,
  cutCorners,
  deleteCorner,
  insertCorner,
  moveCorner,
  moveShape,
  moveSide,
  roomShapesOf,
  withRoomLook,
} from "./roomEdits";
import { roomGrid } from "./roomGrid";
import { roomPieces } from "./roomPieces";
import { SQUARE } from "./roomShapes";
import type { Symmetry } from "./symmetry";

const SIDE = 32;
const map = (symmetry: Symmetry = "none") => ({
  ...{ width: SIDE * SQUARE, height: SIDE * SQUARE, symmetry },
});
const docOf = (...shapes: RoomShape[]): MapDoc => ({
  ...emptyMapDoc(),
  rooms: { height: 0, shapes: [DROP_ALL(SIDE, SIDE), ...shapes] },
});
const at = (x: number, z: number): MapPoint => ({
  ...{ x: x * SQUARE, z: z * SQUARE },
});
const own = (doc: MapDoc, id = "a") =>
  roomShapesOf(doc).find((one) => one.id === id) as Room | Hall;

/** The middle of each vent on the map, in squares. */
function vents(doc: MapDoc) {
  const rooms = { height: 0, shapes: roomShapesOf(doc) };
  const grid = roomGrid(rooms, map());
  return roomPieces(grid, { ...rooms, style: "none", seed: 1 })
    .pieces.filter(({ piece }) => piece === "wall-vent")
    .map(({ x, z, rot }) => {
      const { x: a, z: b } = placeAt({ x, z }, (8 - rot / 45) % 8, 32);
      return `${Math.round(a) / SQUARE},${Math.round(b) / SQUARE}`;
    })
    .toSorted();
}
/** The same, of those that the author chose alone: all others are taken away. */
const quiet = (shape: RoomShape): RoomShape => ({ ...shape, use: "hall" });

const start = () => docOf(quiet(box("a", [6, 6, 16, 16], { border: SQUARE })));
const side = (from: string, step: number, on?: string) => ({
  ...{ from, at: step, steps: 2, ...(on && { on }) },
});

describe("a chosen bay", () => {
  it("is there, takes the place of the one before, and goes away again", () => {
    const one = chooseBay(start(), "a", map(), side("c1", 5), "vent");
    expect(vents(one)).toEqual(["9,6"]);
    const other = chooseBay(one, "a", map(), side("c1", 5), "screen");
    expect(own(other).bays).toEqual([{ from: "c1", at: 5, piece: "screen" }]);
    const none = chooseBay(other, "a", map(), side("c1", 5), undefined);
    expect(own(none)).not.toHaveProperty("bays");
    expect(chooseBay(one, "nothing", map(), side("c1", 5), "vent")).toBe(one);
  });

  it("is on all copies of a mirrored room and a mirrored hall", () => {
    const west = map("eastWest");
    let doc = docOf();
    for (const shape of [
      box("a", [2, 2, 9, 9], { border: SQUARE }),
      hall(
        "h",
        [
          [3, 16],
          [12, 16],
        ],
        { border: SQUARE },
      ),
    ])
      doc = addShape(doc, quiet(shape), west);
    expect(roomShapesOf(doc)).toHaveLength(5);
    doc = chooseBay(doc, "a", west, side("c1", 5), "vent");
    doc = chooseBay(doc, "h", west, side("c1", 5, "left"), "vent");
    expect(vents(doc)).toEqual(["26,15", "27,2", "5,2", "6,15"].toSorted());
  });

  it("keeps its place when a side, a corner or the room moves", () => {
    const doc = chooseBay(start(), "a", map(), side("c1", 9), "vent");
    expect(vents(doc)).toEqual(["11,6"]);
    const moved = moveSide(doc, "a", map(), { from: "c1" }, at(0, -2));
    expect(vents(moved)).toEqual(["11,4"]);
    const wider = moveCorner(doc, "a", map(), "c1", at(-2, 0));
    expect(own(wider).bays?.[0].at).toBe(13);
    expect(vents(wider)).toEqual(["11,6"]);
    expect(vents(moveShape(doc, "a", map(), at(3, 1), map()))).toEqual([
      "14,7",
    ]);
  });

  it("comes back when its side is as long again", () => {
    const doc = chooseBay(start(), "a", map(), side("c1", 17), "vent");
    expect(vents(doc)).toEqual(["15,6"]);
    const short = moveCorner(doc, "a", map(), "c2", at(-5, 0));
    expect(vents(short)).toEqual([]);
    expect(own(short).bays).toHaveLength(1);
    expect(vents(moveCorner(short, "a", map(), "c2", at(5, 0)))).toEqual([
      "15,6",
    ]);
  });

  it("goes to the right half where its side gets a corner, and back", () => {
    let doc = chooseBay(start(), "a", map(), side("c1", 3), "vent");
    doc = chooseBay(doc, "a", map(), side("c1", 13), "vent");
    const before = vents(doc);
    const more = insertCorner(doc, "a", map(), { from: "c1", at: 8 });
    expect(own(more).bays?.map(({ from, at: step }) => [from, step])).toEqual([
      ["c1", 3],
      ["c5", 5],
    ]);
    expect(vents(more)).toEqual(before);
    const less = deleteCorner(more, "a", map(), "c5");
    expect(vents(less)).toEqual(before);
  });

  it("on the side of a cut stays in the file when the cut goes", () => {
    const cut = cutCorners(start(), "a", map(), ["c2"], 128);
    const chosen = chooseBay(cut, "a", map(), side("c2", 1, "cut"), "light");
    const square = cutCorners(chosen, "a", map(), ["c2"], 0);
    // The cut can come back, and then has its bay.
    expect(own(square).bays).toEqual(own(chosen).bays);
  });

  it("is the same after a save", () => {
    const doc = withRoomLook(
      chooseBay(start(), "a", map(), side("c2", 5), "none"),
      { style: "dim", seed: 7 },
    );
    expect(doc.rooms).toMatchObject({ style: "dim", seed: 7 });
    expect(parseMapDoc(serializeMapDoc(doc))).toEqual({ doc });
    expect(withRoomLook(doc, { seed: undefined }).rooms).not.toHaveProperty(
      "seed",
    );
  });
});
