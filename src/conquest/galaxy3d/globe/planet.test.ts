import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { GalaxyDoc } from "../../model";
import { PLANETS, planetOf } from "../../planets";
import { GENERATED_TERRITORIES_IMAGE } from "../../territories";
import { createBend, globeRadius } from "./bend";
import {
  ATMOSPHERE_THICKNESS,
  buildAtmosphere,
  buildPlanet,
  buildPlanetSurface,
  planetLook,
} from "./planet";

const generated = (id: string, planet: string) =>
  ({
    id,
    generated: { seed: 1, planet },
    terrain: { image: GENERATED_TERRITORIES_IMAGE },
  }) as unknown as GalaxyDoc;

const handMade = {
  id: "drawn",
  terrain: { image: "maps/drawn.png" },
} as unknown as GalaxyDoc;

const uniformsOf = (mesh: THREE.Mesh) =>
  (mesh.material as THREE.ShaderMaterial).uniforms;

describe("the rest of a globe map's planet", () => {
  it("gives every planet but the Moon an atmosphere", () => {
    for (const id of PLANETS) {
      const air = planetOf(id).atmosphere;
      if (id === "moon") {
        expect(air).toBeUndefined();
        continue;
      }
      expect(air, id).toBeDefined();
      expect(air?.strength).toBeGreaterThan(0);
      expect(air?.strength).toBeLessThanOrEqual(1);
    }
  });

  it("is the map's own planet, seeded from the document's id", () => {
    const look = planetLook(generated("a", "red"));
    expect(look.kind === "planet" && look.planet.id).toBe("red");
    const again = planetLook(generated("a", "red"));
    const other = planetLook(generated("b", "red"));
    expect(look.kind === "planet" && again.kind === "planet").toBe(true);
    if (look.kind !== "planet" || again.kind !== "planet") return;
    expect(again.seed).toBe(look.seed);
    expect(other.kind === "planet" && other.seed).not.toBe(look.seed);
  });

  it("is one flat colour, with no air, for a map with no planet", () => {
    const look = planetLook(handMade);
    expect(look).toEqual({ kind: "flat" });
    const scene = new THREE.Scene();
    const edge = new THREE.Color(0.2, 0.4, 0.6);
    const sphere = buildPlanetSurface(scene, [], 100, look, edge);
    expect(uniformsOf(sphere).uFlat.value).toBe(1);
    expect(uniformsOf(sphere).uFlatColour.value).toBe(edge);
    expect(buildAtmosphere(scene, [], 100, look)).toBeNull();
  });

  it("draws no air for a planet without one", () => {
    const look = planetLook(generated("a", "moon"));
    expect(buildAtmosphere(new THREE.Scene(), [], 100, look)).toBeNull();
  });

  it("is one flat colour with no noise in performance mode", () => {
    const look = planetLook(generated("a", "temperate"));
    const edge = new THREE.Color(0.2, 0.4, 0.6);
    const sphere = buildPlanetSurface(
      new THREE.Scene(),
      [],
      100,
      look,
      edge,
      true,
    );
    expect(uniformsOf(sphere).uFlat.value).toBe(1);
    expect(uniformsOf(sphere).uFlatColour.value).toBe(edge);
    expect(uniformsOf(sphere).uUnshaded.value).toBe(1);
  });

  it("has no air in performance mode", () => {
    const look = planetLook(generated("a", "temperate"));
    const names = (performanceMode: boolean) => {
      const scene = new THREE.Scene();
      buildPlanet(scene, [], 100, look, new THREE.Color(), performanceMode);
      return scene.children.map((child) => child.name);
    };
    expect(names(false)).toEqual(["globe-planet", "globe-atmosphere"]);
    expect(names(true)).toEqual(["globe-planet"]);
  });

  it("has the bend's radius and centre", () => {
    const radius = globeRadius(480);
    const scene = new THREE.Scene();
    const look = planetLook(generated("a", "temperate"));
    const sphere = buildPlanetSurface(
      scene,
      [],
      radius,
      look,
      new THREE.Color(),
    );
    const geometry = sphere.geometry as THREE.SphereGeometry;
    expect(geometry.parameters.radius).toBe(radius);
    expect(uniformsOf(sphere).uFlat.value).toBe(0);
    // Sea level, anywhere on the map or past it, lies on the sphere.
    const { bend } = createBend(radius);
    for (const flat of [
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(200, 0, -90),
      new THREE.Vector3(-400, 0, 350),
    ]) {
      expect(bend(flat).distanceTo(sphere.position)).toBeCloseTo(radius, 6);
    }
    expect(uniformsOf(sphere).uCentre.value.equals(sphere.position)).toBe(true);

    const air = buildAtmosphere(scene, [], radius, look);
    if (!air) throw new Error("temperate has an atmosphere");
    expect(air.position.equals(sphere.position)).toBe(true);
    expect(
      (air.geometry as THREE.SphereGeometry).parameters.radius,
    ).toBeCloseTo(radius * (1 + ATMOSPHERE_THICKNESS), 9);
  });
});
