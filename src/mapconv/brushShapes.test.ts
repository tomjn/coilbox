import { describe, expect, it } from "vitest";
import {
  amountAt,
  amountsOf,
  asShape,
  outlineOf,
  SHAPE_SIDE,
  SHAPES,
} from "./brushShapes";

describe.each(SHAPES)("the shape %s", (name) => {
  const amounts = amountsOf(name);

  it("goes from 0 to 1, with 0 all along its edge", () => {
    expect(amounts).toHaveLength(SHAPE_SIDE * SHAPE_SIDE);
    expect(amounts.every((one) => one >= 0 && one <= 1)).toBe(true);
    expect(amounts.includes(1)).toBe(true);
    const last = SHAPE_SIDE - 1;
    for (let n = 0; n < SHAPE_SIDE; n++)
      for (const at of [
        n,
        last * SHAPE_SIDE + n,
        n * SHAPE_SIDE,
        n * SHAPE_SIDE + last,
      ])
        expect(amounts[at]).toBe(0);
  });

  it("has a line round it that closes", () => {
    const pieces = outlineOf(name);
    const ends = new Map<string, number>();
    for (let n = 0; n < pieces.length; n += 2) {
      const [x, z] = [pieces[n], pieces[n + 1]];
      expect(amountAt(amounts, x, z)).toBeLessThan(0.3);
      const key = `${x.toFixed(6)},${z.toFixed(6)}`;
      ends.set(key, (ends.get(key) ?? 0) + 1);
    }
    expect(ends.size).toBeGreaterThan(20);
    expect([...ends.values()].every((times) => times % 2 === 0)).toBe(true);
  });
});

it("is nothing past the edge of a shape", () => {
  const amounts = new Float32Array(SHAPE_SIDE * SHAPE_SIDE).fill(1);
  expect(amountAt(amounts, 1, -1)).toBe(1);
  expect(amountAt(amounts, 1.001, 0)).toBe(0);
  expect(amountAt(amounts, 0, -1.001)).toBe(0);
});

it("takes a name that it does not know as Round", () => {
  expect(asShape("rock")).toBe("rock");
  expect(asShape("a picture of another computer")).toBe("round");
});
