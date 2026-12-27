import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { particleGround } from "./particleGround";
import { createTerrainSurface, type HeightGrid } from "./terrain";

/** Land that climbs from the west edge to 20 world units at the east. */
const SIDE = 41;
const slope: HeightGrid = {
  data: Float32Array.from(
    { length: SIDE * SIDE },
    (_, i) => (i % SIDE) / (SIDE - 1),
  ),
  width: SIDE,
  height: SIDE,
};
const surface = createTerrainSurface(
  { width: 100, height: 100, heightScale: 10 },
  200,
  slope,
);

/** The height and the distance from the sea in the texel at a world place. */
function read(
  { texture, rect }: ReturnType<typeof particleGround>,
  x: number,
  z: number,
) {
  const { data, width, height } = texture.image;
  const i = Math.floor(((x - rect.x) / rect.z) * width);
  const j = Math.floor(((z - rect.y) / rect.w) * height);
  return [0, 1].map((k) =>
    THREE.DataUtils.fromHalfFloat(
      (data as Uint16Array)[(j * width + i) * 2 + k],
    ),
  );
}

describe("particleGround", () => {
  it("holds the ground's height, and calls a map with no shore all land", () => {
    const ground = particleGround(surface);
    expect(ground.rect.toArray()).toEqual([-100, -100, 200, 200]);
    for (const x of [-90, 0, 70]) {
      const [height, shore] = read(ground, x, 30);
      expect(height).toBeCloseTo(surface.groundHeightAtWorld(x, 30), 0);
      expect(shore).toBeGreaterThan(100);
    }
  });

  it("reaches over the land past the map's edge, and knows its shore", () => {
    const margin = 10;
    const wide = SIDE + 2 * margin;
    // The map's slope carries on past its edges, and the west half is sea.
    const column = (i: number) => (i % wide) - margin;
    const heights: HeightGrid = {
      data: Float32Array.from({ length: wide * wide }, (_, i) =>
        Math.min(1, Math.max(0, column(i) / (SIDE - 1))),
      ),
      width: wide,
      height: wide,
    };
    const distance = Float32Array.from(
      { length: wide * wide },
      (_, i) => column(i) + 0.5 - SIDE / 2,
    );
    const ground = particleGround(surface, {
      heights,
      margin,
      shore: { distance, depth: distance, width: wide, height: wide },
    });
    expect(ground.rect.x).toBeCloseTo(-150, 5);
    expect(ground.rect.z).toBeCloseTo(300, 5);
    for (const x of [-90, -30, 40, 90]) {
      const [height, shore] = read(ground, x, -20);
      // The land drawn is the surface's, so the particles have to agree.
      expect(height).toBeCloseTo(surface.groundHeightAtWorld(x, -20), 0);
      expect(Math.abs(shore - x)).toBeLessThan(6);
    }
    expect(read(ground, 140, 0)[0]).toBeCloseTo(20, 1);
  });
});
