import { expect, it } from "vitest";
import { box } from "../../layoutRooms";
import { roomGrid } from "../../roomGrid";
import { SQUARE } from "../../roomShapes";
import { roomPicture } from "./roomLayer";

const size = { width: 8 * SQUARE, height: 8 * SQUARE };
/** How many colours the picture has, those of what is not painted among them. */
const coloursOf = (
  shapes: Parameters<typeof roomGrid>[0]["shapes"],
  isUnder: boolean,
) => {
  const { rgba } = roomPicture(roomGrid({ shapes }, size), 1, isUnder);
  return new Set(new Uint32Array(rgba.buffer)).size;
};

it("paints a drop under the floors that are on the view, and rooms on land as before", () => {
  const drop = box("d", [0, 0, 8, 8], { is: "drop" });
  const deck = box("a", [2, 2, 6, 6]);
  expect(coloursOf([drop, deck], false)).toBe(2);
  expect(coloursOf([drop, deck], true)).toBe(1);
  expect(coloursOf([deck], true)).toBe(2);
});
