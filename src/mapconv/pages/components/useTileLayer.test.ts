import { describe, expect, it } from "vitest";
import { alongGround } from "./useTileLayer";

const MAP = { width: 1024, height: 512 };
/** The places of the pieces of a line, without the one that each shares with the last. */
const places = (from: [number, number], to: [number, number]) => {
  const at = ([x, z]: [number, number]) => ({ x, z });
  const line = { from: at(from), to: at(to) };
  const all = alongGround(line, ({ x, z }) => [x, 0, z], MAP);
  const points: [number, number][] = [];
  for (let n = 0; n < all.length; n += 6) points.push([all[n], all[n + 2]]);
  return [...points, [all[all.length - 3], all[all.length - 1]]];
};

describe("a line along the ground", () => {
  it("has a place at each height sample of the map", () => {
    expect(places([0, 64], [32, 64])).toEqual(
      [0, 8, 16, 24, 32].map((x) => [x, 64]),
    );
  });

  it("is one piece where it is off the map", () => {
    expect(places([-160, 64], [16, 64])).toEqual(
      [-160, 0, 8, 16].map((x) => [x, 64]),
    );
    expect(places([-160, -8], [1600, -8])).toEqual([
      [-160, -8],
      [1600, -8],
    ]);
  });

  it("has no more places than the map has samples, however long it is", () => {
    const far = 5e7;
    const across = places([-far, 256], [far, 256]);
    // Those on the map, one past each of its edges, and the two ends.
    expect(across.length).toBeLessThanOrEqual(1024 / 8 + 1 + 4);
    expect(across[0]).toEqual([-far, 256]);
    expect(across.at(-1)).toEqual([far, 256]);
    expect(places([-far, -far], [far, far]).length).toBeLessThan(100);
  });

  it("has a place at each sample off the map too, where no map is given", () => {
    const line = { from: { x: -32, z: 64 }, to: { x: -8, z: 64 } };
    const all = alongGround(line, ({ x, z }) => [x, 0, z]);
    expect(all.filter((_, n) => n % 6 === 0)).toEqual([-32, -24, -16]);
  });
});
