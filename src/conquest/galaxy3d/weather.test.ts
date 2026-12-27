// @vitest-environment happy-dom
import * as THREE from "three";
import { beforeAll, describe, expect, it } from "vitest";
import { generatedTerrainPixels, generateMap } from "../mapStyle";
import { PLANETS, type PlanetId } from "../planets";
import {
  type AirEmitter,
  buildParticleLayer,
  mapWind,
  type PointEmitter,
} from "./particleLayer";
import {
  heightGridFromPixels,
  layoutStrategicMap,
  type TerrainSurface,
} from "./terrain";
import type { TerrainExtension } from "./terrainMesh";
import { NO_WEATHER, WEATHER, weatherEmitters, weatherFor } from "./weather";

describe("WEATHER", () => {
  it("has an entry for every planet", () => {
    expect(Object.keys(WEATHER).sort()).toEqual([...PLANETS].sort());
  });

  it("leaves the Moon with none", () => {
    expect(weatherFor("moon")).toBe(NO_WEATHER);
    expect(NO_WEATHER.emitters).toEqual([]);
    expect(NO_WEATHER.offShore).toBeUndefined();
  });

  it("only shows weather from near", () => {
    for (const planet of PLANETS) {
      const { emitters, offShore = [] } = WEATHER[planet];
      for (const { fade } of [...emitters, ...offShore])
        expect(fade).toBeDefined();
    }
  });

  it("gives a map with no planet none", () => {
    expect(weatherFor(undefined)).toBe(NO_WEATHER);
  });

  it("drops less ash than snow, and drops it more slowly", () => {
    const { emitters: ash } = WEATHER.volcanic;
    const { emitters: snow } = WEATHER.ice;
    const flakes = (emitters: readonly AirEmitter[]) =>
      emitters.reduce((sum, e) => sum + e.count, 0);
    expect(flakes(ash)).toBeLessThan(flakes(snow));
    expect(Math.max(...ash.map((e) => e.fall))).toBeLessThan(
      Math.min(...snow.map((e) => e.fall)),
    );
  });
});

describe("weatherEmitters on a generated Volcanic map", () => {
  let id: string;
  let surface: TerrainSurface;
  let extension: TerrainExtension;

  // Building the land takes seconds, so the tests share one.
  beforeAll(() => {
    const doc = generateMap(
      {
        seed: 54785,
        // biome-ignore lint/suspicious/noExplicitAny: only the name is read
        game: { name: "g" } as any,
        maps: ["a", "b", "c"].map((name) => ({ name })),
        nodeCount: 28,
        factionCount: 2,
        layout: "continents",
        skin: "territories",
        planet: "volcanic",
      },
      "2026-12-27T00:00:00.000Z",
    );
    const pixels = generatedTerrainPixels(doc);
    if (!pixels?.extension || !pixels.height) throw new Error("no land");
    const map = layoutStrategicMap(doc, heightGridFromPixels(pixels.height));
    if (!map.surface) throw new Error("no surface");
    id = doc.id;
    surface = map.surface;
    extension = pixels.extension;
  }, 60_000);

  const on = (planet: PlanetId, land: TerrainExtension | undefined) =>
    weatherEmitters(weatherFor(planet), id, surface, land);
  const embers = (land: TerrainExtension | undefined = extension) =>
    on("volcanic", land).filter((e): e is PointEmitter => e.kind === "point");

  it("has ash in the air and embers off the lava", () => {
    const { emitters: ash } = WEATHER.volcanic;
    expect(ash.length).toBeGreaterThan(0);
    expect(on("volcanic", extension)).toEqual(expect.arrayContaining([...ash]));
    expect(embers().length).toBeGreaterThan(10);
  });

  it("has neither on an Ice map with the same land", () => {
    expect(on("ice", extension)).toEqual(WEATHER.ice.emitters);
    for (const ash of WEATHER.volcanic.emitters)
      expect(WEATHER.ice.emitters).not.toContain(ash);
  });

  it("starts every ember on lava", () => {
    const layer = buildParticleLayer(
      new THREE.Scene(),
      [],
      surface,
      mapWind(id),
      { value: 0 },
    );
    const places = embers();
    layer.setEmitters(places);
    expect(layer.count).toBe(places.reduce((sum, e) => sum + e.count, 0));
    const start = layer.object.geometry.getAttribute("aStart");
    const { shore, margin } = extension;
    if (!shore) throw new Error("no shore");
    const across = shore.width - 2 * margin;
    for (let i = 0; i < layer.count; i++) {
      const x = (start.getX(i) / surface.worldWidth + 0.5) * across;
      const y = (start.getZ(i) / surface.worldDepth + 0.5) * across;
      expect(Math.min(x, y)).toBeGreaterThan(0);
      expect(Math.max(x, y)).toBeLessThan(across);
      const at =
        (Math.floor(y) + margin) * shore.width + Math.floor(x) + margin;
      expect(shore.distance[at]).toBeLessThan(0);
    }
  });

  it("puts the embers in the same places every time", () => {
    expect(embers()).toEqual(embers());
  });

  it("has ash and no embers on a map that knows no shore", () => {
    for (const land of [undefined, { ...extension, shore: undefined }])
      expect(on("volcanic", land)).toEqual(WEATHER.volcanic.emitters);
  });
});
