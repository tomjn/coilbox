import { describe, expect, it } from "vitest";

import { paintGrass, paintTypeMap, typeColours } from "./groundMaps";

const grid = (values: number[], width = values.length) => ({
  bytes: Uint8Array.from(values),
  width,
  height: values.length / width,
});

describe("the type colours", () => {
  it("gives two types two colours", () => {
    const [a, b] = typeColours(grid([0, 192]));
    expect(a.rgb).not.toEqual(b.rgb);
  });

  it("gives a type the same colour on every run", () => {
    expect(typeColours(grid([7, 3, 7]))).toEqual(typeColours(grid([3, 7])));
  });

  it("paints the south row first", () => {
    const rgba = paintTypeMap(grid([1, 2], 1));
    const [north, south] = typeColours(grid([1, 2]));
    expect([...rgba.slice(0, 3)]).toEqual(south.rgb);
    expect([...rgba.slice(4, 7)]).toEqual(north.rgb);
  });
});

describe("the grass tint", () => {
  it("leaves 0 bare and draws a higher value thicker", () => {
    const rgba = paintGrass(grid([0, 1, 255]));
    expect(rgba[3]).toBe(0);
    expect(rgba[7]).toBeGreaterThan(0);
    expect(rgba[11]).toBeGreaterThan(rgba[7]);
  });
});
