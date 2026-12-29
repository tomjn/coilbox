import { expect, it } from "vitest";
import { PLANE } from "../../groundPaint";
import { KeptOffPicture } from "./useKeptOffTint";

/** How solid the tint is at a pixel, from the north west. */
const at = ({ pixels, width, height }: KeptOffPicture, x: number, z: number) =>
  pixels[((height - 1 - z) * width + x) * 4 + 3];
const square = (value: number) => new Uint8Array(PLANE).fill(value);

it("tints as much as the rules are kept off, with the south first", () => {
  const picture = new KeptOffPicture({ width: 1024, height: 2048 });
  expect([picture.width, picture.height]).toEqual([256, 512]);
  picture.draw(
    new Map([
      ["1,0", square(255)],
      ["0,3", square(51)],
    ]),
  );
  expect([at(picture, 128, 0), at(picture, 127, 0)]).toEqual([130, 0]);
  expect([at(picture, 0, 511), at(picture, 128, 511)]).toEqual([26, 0]);
  // Only the part that a stroke changed is drawn again.
  picture.draw(new Map(), { x0: 128, z0: 0, x1: 192, z1: 128 });
  expect([at(picture, 191, 5), at(picture, 192, 5)]).toEqual([0, 130]);
});

it("has a pixel for more of the ground on a large map", () => {
  const picture = new KeptOffPicture({ width: 16384, height: 8192 });
  expect([picture.width, picture.height]).toEqual([1024, 512]);
  picture.draw(new Map([["31,15", square(255)]]));
  expect([at(picture, 992, 480), at(picture, 991, 480)]).toEqual([130, 0]);
  expect(at(picture, 1023, 511)).toBe(130);
});
