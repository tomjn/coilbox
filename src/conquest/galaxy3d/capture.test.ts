import { describe, expect, it } from "vitest";
import { isUniform, uprightOpaque } from "./capture";

describe("isUniform", () => {
  it("is true for a picture that was never drawn", () => {
    expect(isUniform(new Uint8Array(4 * 4 * 4))).toBe(true);
  });

  it("is true for one colour all over", () => {
    const rgba = new Uint8Array(4 * 4 * 4);
    for (let at = 0; at < rgba.length; at += 4) {
      rgba.set([20, 40, 60, 255], at);
    }
    expect(isUniform(rgba)).toBe(true);
  });

  it("is false when one pixel differs", () => {
    const rgba = new Uint8Array(4 * 4 * 4);
    rgba.set([0, 0, 1, 0], 4 * 9);
    expect(isUniform(rgba)).toBe(false);
  });

  it("does not count alpha as colour", () => {
    const rgba = new Uint8Array(2 * 4);
    rgba.set([9, 9, 9, 255], 0);
    rgba.set([9, 9, 9, 0], 4);
    expect(isUniform(rgba)).toBe(true);
  });
});

describe("uprightOpaque", () => {
  it("turns the rows top to bottom and makes every pixel opaque", () => {
    // Two rows of two pixels, bottom row first as a read back gives them.
    const rgba = new Uint8Array([
      ...[1, 1, 1, 0, 2, 2, 2, 7],
      ...[3, 3, 3, 0, 4, 4, 4, 9],
    ]);
    uprightOpaque(rgba, 2, 2);
    expect([...rgba]).toEqual([
      ...[3, 3, 3, 255, 4, 4, 4, 255],
      ...[1, 1, 1, 255, 2, 2, 2, 255],
    ]);
  });

  it("keeps the middle row of an odd height where it is", () => {
    const rgba = new Uint8Array([
      ...[1, 0, 0, 255],
      ...[2, 0, 0, 255],
      ...[3, 0, 0, 255],
    ]);
    uprightOpaque(rgba, 1, 3);
    expect([rgba[0], rgba[4], rgba[8]]).toEqual([3, 2, 1]);
  });
});
