import { ShaderChunk } from "three";
import { describe, expect, it } from "vitest";
import { drawFogByDistance, mapFog, sightRange } from "./mapFog";
import { defaultMapinfoDraft } from "./mapinfoForm";
import { mapLook } from "./tileLook";

const MAP = { width: 6144, height: 4096, lowest: 100 };
const middle = { x: 3072, z: 2048 };

describe("how far a game sees", () => {
  it("is twice the height over the lowest ground from far above", () => {
    expect(sightRange({ ...middle, y: 9100, down: 1 }, MAP)).toBe(18000);
    // The sea is the lowest where the ground goes under it.
    const sunk = { ...MAP, lowest: -500 };
    expect(sightRange({ ...middle, y: 9100, down: 1 }, sunk)).toBe(18200);
  });

  it("is the way to the furthest corner from low down, and up to twice that", () => {
    const corner = Math.hypot(3072, 2048);
    const low = { ...middle, y: 300 };
    expect(sightRange({ ...low, down: 0 }, MAP)).toBeCloseTo(corner);
    expect(sightRange({ ...low, down: 0.5 }, MAP)).toBeCloseTo(corner * 1.5);
    // From south of the map the north corners are the furthest.
    const south = { x: 3072, z: 5000, y: 300, down: 0 };
    expect(sightRange(south, MAP)).toBeCloseTo(Math.hypot(3072, 5000));
  });

  it("stops at 32768", () => {
    expect(sightRange({ ...middle, y: 20000, down: 1 }, MAP)).toBe(32768);
  });
});

describe("the fog of a map", () => {
  it("is what a game takes where the map sets none", () => {
    expect(mapFog({})).toEqual({ colour: [0.7, 0.7, 0.8], start: 0.1, end: 1 });
  });

  it("is what the map sets", () => {
    const set = { fogColor: [1, 0, 0] as [number, number, number] };
    expect(mapFog({ ...set, fogStart: 0, fogEnd: 0.4 })).toEqual({
      colour: [1, 0, 0],
      start: 0,
      end: 0.4,
    });
  });

  it("is none from a start of 1, and for a map with nothing known of it", () => {
    expect(mapFog({ fogStart: 0.99 })).not.toBeNull();
    expect(mapFog({ fogStart: 1, fogEnd: 2 })).toBeNull();
    expect(mapFog(null)).toBeNull();
  });

  it("comes from the form, and from the file where the form has none", () => {
    const file = { fogStart: 0.3, fogEnd: 0.8 };
    const ends = (fogEnd: string) =>
      mapFog(mapLook({}, { ...defaultMapinfoDraft, fogEnd }, file));
    expect(ends("")).toMatchObject({ start: 0.3, end: 0.8 });
    expect(ends("0.6")).toMatchObject({ start: 0.3, end: 0.6 });
  });
});

it("replaces fog in three's shaders by name, so a new three must still have them", () => {
  const names = [
    "fog_pars_vertex",
    "fog_vertex",
    "fog_pars_fragment",
    "fog_fragment",
  ] as const;
  for (const name of names) expect(ShaderChunk[name]).toContain("USE_FOG");
  drawFogByDistance();
  for (const name of names) expect(ShaderChunk[name]).toContain("vFogPlace");
});
