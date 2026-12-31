import { expect, it } from "vitest";
import { box } from "../../layoutRooms";
import { roomGrid } from "../../roomGrid";
import { SQUARE } from "../../roomShapes";
import { roomPicture } from "./roomLayer";

const size = { width: 8 * SQUARE, height: 8 * SQUARE };
/** How many colours the picture has, that of what is not painted among them. */
const coloursOf = (only?: ReadonlySet<number>) => {
  const drop = box("d", [0, 0, 8, 8], { is: "drop" });
  const deck = box("a", [2, 2, 6, 6]);
  const grid = roomGrid({ shapes: [drop, deck] }, size);
  const { rgba } = roomPicture(grid, 1, only);
  return new Set(new Uint32Array(rgba.buffer));
};

it("paints all rooms, or only those in hand", () => {
  expect(coloursOf().size).toBe(2);
  expect(coloursOf().has(0)).toBe(false);
  expect(coloursOf(new Set([1])).size).toBe(2);
  expect(coloursOf(new Set([1])).has(0)).toBe(true);
  expect([...coloursOf(new Set())]).toEqual([0]);
});
