import { describe, expect, it } from "vitest";
import { type OffShoreBand, offShorePlaces } from "./offShore";
import { createTerrainSurface } from "./terrain";
import type { TerrainExtension } from "./terrainMesh";

/** 80 map pixels across 160 map units and 80 world units: 1 pixel is 1 unit. */
const SIDE = 80;
const MARGIN = 10;
const surface = createTerrainSurface({ width: 160, height: 160 }, SIDE);

/** Land wherever `land` is above 0, as map pixels from the water line. */
function extension(
  land: (x: number, y: number) => number,
): Pick<TerrainExtension, "margin" | "shore"> {
  const size = SIDE + 2 * MARGIN;
  const distance = Float32Array.from({ length: size * size }, (_, i) =>
    land((i % size) - MARGIN + 0.5, Math.floor(i / size) - MARGIN + 0.5),
  );
  return {
    margin: MARGIN,
    shore: { distance, depth: distance, width: size, height: size },
  };
}

/** A round island of radius 20 in the middle of the map. */
const island = extension((x, y) => 20 - Math.hypot(x - 40, y - 40));
const band: OffShoreBand = { count: 12, clear: 2, within: 8 };
const away = ([x, y]: readonly [number, number]) =>
  Math.hypot(x / 2 - 40, y / 2 - 40) - 20;

describe("offShorePlaces", () => {
  it("keeps every place clear of the land and near the shore", () => {
    const places = offShorePlaces("shores", surface, island, band);
    expect(places).toHaveLength(12);
    for (const place of places) {
      expect(away(place)).toBeGreaterThan(2);
      expect(away(place)).toBeLessThanOrEqual(8);
    }
  });

  it("gives the same map the same places, and another map others", () => {
    const places = offShorePlaces("shores", surface, island, band);
    expect(offShorePlaces("shores", surface, island, band)).toEqual(places);
    expect(offShorePlaces("other", surface, island, band)).not.toEqual(places);
  });

  it("spreads the places along the shore", () => {
    const places = offShorePlaces("shores", surface, island, band);
    const quarters = new Set(places.map(([x, y]) => `${x > 80} ${y > 80}`));
    expect(quarters.size).toBe(4);
  });

  it("finds the shore of a lake", () => {
    const lake = extension((x, y) => Math.hypot(x - 20, y - 60) - 9);
    const places = offShorePlaces("shores", surface, lake, band);
    expect(places.length).toBeGreaterThan(0);
    for (const [x, y] of places)
      expect(Math.hypot(x / 2 - 20, y / 2 - 60)).toBeLessThan(7);
  });

  it("keeps clear of the map's edge, past which it cannot see the land", () => {
    // Sea all along the west edge, with land past it.
    const coast = extension((x) => (x < 0 ? -x : x - 5));
    for (const [x] of offShorePlaces("shores", surface, coast, band))
      expect(x / 2).toBeGreaterThan(2);
  });

  it("gives none without a shore to measure from", () => {
    expect(offShorePlaces("shores", surface, undefined, band)).toEqual([]);
    expect(offShorePlaces("shores", surface, { margin: 0 }, band)).toEqual([]);
    const dry = extension(() => 5);
    expect(offShorePlaces("shores", surface, dry, band)).toEqual([]);
  });
});
