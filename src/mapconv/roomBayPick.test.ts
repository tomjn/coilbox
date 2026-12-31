import { describe, expect, it } from "vitest";
import { box, hall } from "./layoutRooms";
import { emptyMapDoc, type RoomShape } from "./mapDoc";
import {
  awayFrom,
  bayOn,
  baysIn,
  chosenFor,
  outlineOfBay,
} from "./roomBayPick";
import { chooseBay } from "./roomEdits";
import { piecesOf } from "./roomGround";
import { SQUARE } from "./roomShapes";

const size = { width: 16 * SQUARE, height: 16 * SQUARE };
const docOf = (...shapes: RoomShape[]) => ({
  ...{ ...emptyMapDoc(), rooms: { height: 64, shapes } },
});
const baysOf = ({ rooms }: ReturnType<typeof docOf>) =>
  baysIn(piecesOf(rooms, size));
const A = box("a", [2, 2, 8, 8], { border: SQUARE });
/** The bay with its middle over the north wall of A. */
const northOf = (doc: ReturnType<typeof docOf>) => {
  const at = { x: 5 * SQUARE, z: 2 * SQUARE };
  return baysOf(doc).toSorted((a, b) => awayFrom(a, at) - awayFrom(b, at))[0];
};

describe("the bays that a click finds", () => {
  it("are all on a side, and as long as their piece", () => {
    const bays = baysOf(docOf(A));
    // Six squares on each side, with half a square at each end for the corner.
    expect(bays).toHaveLength(20);
    for (const { from, to, half, kind } of bays) {
      expect(kind).toBe("wall");
      const long = Math.hypot(to.x - from.x, to.z - from.z);
      expect(long).toBeCloseTo(half ? SQUARE / 2 : SQUARE);
    }
  });

  it("know which one the author chose", () => {
    const doc = docOf(A);
    const bay = northOf(doc);
    expect(chosenFor([A], bay)).toBeUndefined();
    const map = { ...size, symmetry: "none" as const };
    const next = chooseBay(doc, "a", map, bay.side, "vent") as typeof doc;
    const now = bayOn(baysOf(next), bay.side);
    expect(now?.piece).toBe("vent");
    expect(now && chosenFor(next.rooms.shapes, now)).toBe("vent");
  });

  it("have the one that is taken away still, where it was", () => {
    const doc = docOf(A);
    const bay = northOf(doc);
    const map = { ...size, symmetry: "none" as const };
    const next = chooseBay(doc, "a", map, bay.side, "none") as typeof doc;
    const gone = bayOn(baysOf(next), bay.side);
    expect(gone).toMatchObject({ piece: null, kind: "wall" });
    for (const end of ["from", "to"] as const) {
      expect(gone?.[end].x).toBeCloseTo(bay[end].x);
      expect(gone?.[end].z).toBeCloseTo(bay[end].z);
    }
  });

  it("can be slanted, and those of a deck are edges", () => {
    const deck = hall("h", [
      [3, 3],
      [9, 9],
    ]);
    const drop = box("d", [0, 0, 16, 16], { is: "drop" });
    const bays = baysOf(docOf(drop, deck));
    expect(new Set(bays.map(({ kind }) => kind))).toEqual(new Set(["deck"]));
    expect(bays.some(({ slanted }) => slanted)).toBe(true);
  });

  it("have an outline round their line", () => {
    const corners = outlineOfBay(northOf(docOf(A)));
    expect(corners).toHaveLength(5);
    expect(corners[4]).toEqual(corners[0]);
    const deep = corners.map(({ z }) => z);
    expect(Math.max(...deep) - Math.min(...deep)).toBeCloseTo(28);
  });
});
