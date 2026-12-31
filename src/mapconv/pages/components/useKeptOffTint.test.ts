import { expect, it } from "vitest";
import { PLANE } from "../../groundPaint";
import { KeptOffPicture, PROTECTED_LOOK } from "./useKeptOffTint";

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

it("shows a stroke that is smaller than a pixel, and one at the last edge", () => {
  // Three values along each side of a pixel, and one is left over at the edges.
  const picture = new KeptOffPicture({ width: 8704, height: 8704 });
  expect([picture.width, picture.height]).toEqual([726, 726]);
  const [small, last] = [square(0), square(0)];
  small[5 * 128 + 3] = 255;
  last[PLANE - 1] = 255;
  const squares = new Map([
    ["0,0", small],
    ["16,16", last],
  ]);
  picture.draw(squares);
  expect([at(picture, 1, 1), at(picture, 725, 725)]).toEqual([130, 130]);
  expect([at(picture, 0, 1), at(picture, 724, 725)]).toEqual([0, 0]);
  // A part has whole pixels too.
  small.fill(0);
  picture.draw(squares, { x0: 5, z0: 5, x1: 6, z1: 6 });
  expect(at(picture, 1, 1)).toBe(0);
});

it("has no pixel that is part protected, on a map of any size", () => {
  for (const side of [1024, 8192, 8704, 12288, 16384]) {
    const map = { width: side, height: side };
    const picture = new KeptOffPicture(map, PROTECTED_LOOK);
    const cells = picture.width / (side / 16);
    expect(Number.isInteger(cells) && picture.width <= 1024).toBe(true);
    // The square of 16 elmos that is second from the west.
    const own = square(0);
    for (let row = 0; row < 4; row++)
      own.fill(255, row * 128 + 4, row * 128 + 8);
    picture.draw(new Map([["0,0", own]]));
    const edges = [cells - 1, cells, 2 * cells - 1, 2 * cells];
    expect(edges.map((x) => at(picture, x, 0))).toEqual([0, 130, 130, 0]);
  }
});

it("draws what a stroke has changed again once it ends, whether it was kept or not", () => {
  const picture = new KeptOffPicture({ width: 8704, height: 8704 });
  const before = new Map([
    ["0,0", square(255)],
    ["1,0", square(255)],
  ]);
  picture.draw(before);
  const solid = picture.pixels.slice();
  // The stroke writes to a square of its own, past the part that is drawn.
  const own = square(255).fill(0, 0, 128 * 64);
  const during = new Map([...before, ["0,0", own]]);
  picture.draw(during, { x0: 0, z0: 0, x1: 128, z1: 32 });
  expect([at(picture, 5, 5), at(picture, 5, 15)]).toEqual([0, 130]);
  picture.draw(new Map([...before, ["0,0", own.slice()]]));
  expect([at(picture, 5, 15), at(picture, 5, 30)]).toEqual([0, 130]);
  picture.draw(during, { x0: 0, z0: 0, x1: 128, z1: 32 });
  picture.draw(before);
  expect(picture.pixels).toEqual(solid);
  picture.draw(new Map());
  expect(at(picture, 5, 5) + at(picture, 60, 5)).toBe(0);
});
