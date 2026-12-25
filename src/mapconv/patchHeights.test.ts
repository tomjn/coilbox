import { describe, expect, it } from "vitest";
import fixture from "../../shared/patch-heights.json";
import type { MapPatch } from "./mapDoc";
import { type LaidPatch, PatchHeights } from "./patchHeights";
import { type Heights, heightsOf } from "./playability";

const heightAt = ({ words, minHeight, maxHeight }: Heights, at: number) =>
  minHeight + (words[at] / 65535) * (maxHeight - minHeight);

/** Ground of 0 to 100 elmos, 33 samples a side, no two rows alike. */
function ground(minHeight = 0, maxHeight = 100): Heights {
  const words = Uint16Array.from(
    { length: 33 * 33 },
    (_, at) => (at * 1237) % 65536,
  );
  return heightsOf({ words, width: 33, height: 33 }, minHeight, maxHeight);
}

const relief = {
  words: Uint16Array.from([0, 20000, 40000, 65535]),
  columns: 2,
  rows: 2,
};
const lay = (over: Partial<MapPatch> = {}): LaidPatch => ({
  patch: {
    ...{ id: "p", name: "p", picture: "p.png", heights: "h.png" },
    ...{ x: 128, z: 96, sizeX: 64, sizeZ: 32, angle: 0, blend: 0 },
    ...{ low: 20, high: 60, ...over },
  },
  relief,
  alpha: null,
});
/** The samples where two grids differ, as column and row. */
const changed = (a: Heights, b: Heights) =>
  [...a.words.keys()]
    .filter((at) => a.words[at] !== b.words[at])
    .map((at) => [at % a.width, Math.floor(at / a.width)]);

/** `the_shared_cases_have_the_heights_they_should` in `patch_heights` has the same. */
describe("the shared cases", () => {
  for (const { name, ...one } of fixture.cases)
    it(name, () => {
      const [low, high] = one.range;
      const size = one.heights.length;
      const word = Math.round(((one.ground - low) / (high - low)) * 65535);
      const words = new Uint16Array(size * size).fill(word);
      const before = heightsOf({ words, width: size, height: size }, low, high);
      const laid = one.patches.map((patch, n): LaidPatch => {
        const { heightmap } = patch;
        const alpha = "alpha" in patch ? patch.alpha : undefined;
        return {
          patch: { ...patch, id: String(n), name: "", picture: "" },
          relief: {
            words: Uint16Array.from(heightmap.flat()),
            columns: heightmap[0].length,
            rows: heightmap.length,
          },
          alpha: alpha
            ? {
                values: alpha.flat(),
                columns: alpha[0].length,
                rows: alpha.length,
              }
            : null,
        };
      });
      const found = new PatchHeights(before).update(laid);
      expect([found.minHeight, found.maxHeight]).toEqual(one.newRange);
      // Each patch over another starts from words, so each can be half a step off.
      const step = (found.maxHeight - found.minHeight) / 65535;
      one.heights.flat().forEach((want, at) => {
        expect(Math.abs(heightAt(found, at) - want)).toBeLessThan(
          step * 2 + 1e-4,
        );
      });
    });
});

describe("PatchHeights", () => {
  it("keeps the words outside a patch that is in the range", () => {
    const before = ground();
    const found = new PatchHeights(before).update([lay()]);
    expect([found.minHeight, found.maxHeight]).toEqual([0, 100]);
    for (const [x, z] of changed(found, before)) {
      expect(x >= 12 && x <= 20).toBe(true);
      expect(z >= 10 && z <= 14).toBe(true);
    }
    // The words it was given are not written on.
    expect(before.words).toEqual(ground().words);
  });

  it("answers the same for a patch that was dragged there as for a new one", () => {
    const wide = { low: -300, high: 400 };
    const dragged = new PatchHeights(ground());
    dragged.update([lay(wide)]);
    dragged.update([lay({ ...wide, x: 64, angle: 20 })]);
    const now = dragged.update([lay({ ...wide, x: 200, z: 160 })]);
    const fresh = new PatchHeights(ground()).update([
      lay({ ...wide, x: 200, z: 160 }),
    ]);
    expect(now.words).toEqual(fresh.words);
    // The range is that of the heightmap, wherever the patch is on the map.
    expect([now.minHeight, now.maxHeight]).toEqual([-300, 400]);
  });

  it("is the ground again once the patch is gone or off the map", () => {
    const heights = new PatchHeights(ground());
    heights.update([lay({ low: -300 })]);
    for (const laid of [[], [lay({ x: -5000, low: -300 })]]) {
      const now = heights.update(laid);
      expect(now.words).toEqual(ground().words);
      expect([now.minHeight, now.maxHeight]).toEqual([0, 100]);
    }
  });

  it("has no height to give on ground that is all at 0", () => {
    const words = new Uint16Array(33 * 33);
    const level = heightsOf({ words, width: 33, height: 33 }, 0, 0);
    const found = new PatchHeights(level).update([lay({ low: 0, high: 0 })]);
    expect(found.words.every((word) => word === 0)).toBe(true);
  });
});
