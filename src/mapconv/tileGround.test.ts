import { describe, expect, it } from "vitest";
import layouts from "../../shared/tile-layouts.json";
import {
  fillTrenches,
  NO_TILE,
  sampleOwner,
  squareOwners,
  TILE_GRID,
} from "./tileGround";

/** The squares of a side of the map in the layouts. */
const SIDE = 8;
const SAMPLES = (SIDE * TILE_GRID) / 8 + 1;

describe("the layouts that Compile is tested with too", () => {
  it.each(layouts.layouts)("$name", ({ ground, tiles, owners, samples }) => {
    const found = squareOwners(SIDE, SIDE, tiles);
    const text = Array.from({ length: SIDE }, (_, row) =>
      Array.from(
        found.squares.subarray(row * SIDE, (row + 1) * SIDE),
        (tile) => (tile === NO_TILE ? "." : String(tile)),
      ).join(""),
    );
    expect(text).toEqual(owners);

    const heights = new Float64Array(SAMPLES * SAMPLES);
    for (let z = 0; z < SAMPLES; z++) {
      for (let x = 0; x < SAMPLES; x++) {
        const tile = tiles[sampleOwner(found, x, z)];
        const edge =
          tile &&
          (x * 8 === tile.x ||
            z * 8 === tile.z ||
            x * 8 === tile.x + tile.sizeX ||
            z * 8 === tile.z + tile.sizeZ);
        heights[z * SAMPLES + x] = !tile
          ? ground
          : edge
            ? tile.edge
            : tile.inside;
      }
    }
    fillTrenches(found, heights);
    const answers = samples.map(([x, z]) => [
      x,
      z,
      sampleOwner(found, x / 8, z / 8),
      heights[(z / 8) * SAMPLES + x / 8],
    ]);
    expect(answers).toEqual(samples);
  });
});
