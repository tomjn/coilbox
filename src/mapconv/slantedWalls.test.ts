/** Where Ribbed metal is turned (issue #7471), with the cases that Compile is tested with too. */
import { describe, expect, it } from "vitest";
import shared from "../../shared/ground-materials.json";
import { isSlanted } from "./slantedWalls";
import { heightOn } from "./strokeHeights";

const COUNT = 65;

/** The heights of a map with sides of 512 elmos, which are read between the samples. */
function map(height: (x: number, z: number) => number) {
  const words = Uint16Array.from({ length: COUNT * COUNT }, (_, n) =>
    Math.round(height((n % COUNT) * 8, Math.floor(n / COUNT) * 8) * 100),
  );
  const size = { width: COUNT, height: COUNT, minHeight: 0, maxHeight: 655.35 };
  return (x: number, z: number) => heightOn(words, size, { x, z });
}

describe("a slanted wall", () => {
  it.each(shared.walls.cases)("is where the shared cases say: $name", (one) => {
    const heightAt = map((x, z) =>
      Math.max(
        0,
        Math.min(
          100,
          ...one.faces.map(([east, south, at]) => east * x + south * z + at),
        ),
      ),
    );
    for (const [x, z, want] of one.places)
      expect(isSlanted(heightAt, Number(x), Number(z))).toBe(want);
  });

  it("is nowhere on a round hill", () => {
    const heightAt = map((x, z) => 600 - 1.2 * Math.hypot(x - 256, z - 256));
    // At the edge of the map the heights stay level past it.
    for (let z = 48; z < 464; z += 5)
      for (let x = 48; x < 464; x += 5)
        expect(isSlanted(heightAt, x, z)).toBe(false);
  });
});
