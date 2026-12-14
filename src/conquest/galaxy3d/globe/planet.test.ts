import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GalaxyDoc } from "../../model";
import { PLANETS, planetOf } from "../../planets";
import { GENERATED_TERRITORIES_IMAGE } from "../../territories";
import { createBend, globeRadius } from "./bend";
import {
  ATMOSPHERE_THICKNESS,
  buildAtmosphere,
  buildPlanet,
  buildPlanetSurface,
  forgetKeptNoise,
  NOISE_SIZE,
  type PlanetSurface,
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
    const sphere = buildPlanetSurface(scene, [], 100, look, edge).mesh;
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
    ).mesh;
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
    ).mesh;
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

/**
 * A renderer that counts what it is asked to draw. The cube camera draws the
 * noise through `render`, once for each of a cube's six faces.
 */
function countingRenderer() {
  let target: THREE.RenderTarget | null = null;
  const renderer = {
    renders: 0,
    coordinateSystem: THREE.WebGLCoordinateSystem,
    isWebGLRenderer: false,
    reversedDepthBuffer: false,
    autoClear: true,
    xr: { enabled: false },
    getContext: () => ({ isContextLost: () => false }),
    getRenderTarget: () => target,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    setRenderTarget(next: THREE.RenderTarget | null) {
      target = next;
    },
    render() {
      renderer.renders++;
    },
  };
  return renderer;
}
const asRenderer = (r: ReturnType<typeof countingRenderer>) =>
  r as unknown as THREE.WebGLRenderer;

describe("the planet's noise", () => {
  beforeEach(() => forgetKeptNoise());
  afterEach(() => forgetKeptNoise());

  const view = (
    renderer: ReturnType<typeof countingRenderer>,
    id = "a",
    performanceMode = false,
  ) => {
    const disposables: { dispose(): void }[] = [];
    const surface = buildPlanetSurface(
      new THREE.Scene(),
      disposables,
      100,
      planetLook(generated(id, "temperate")),
      new THREE.Color(),
      performanceMode,
    );
    return {
      surface,
      close: () => {
        for (const d of disposables) d.dispose();
      },
    };
  };
  const noiseOf = (surface: PlanetSurface) =>
    uniformsOf(surface.mesh).uNoise.value as THREE.CubeTexture | null;

  it("is drawn once, before the first frame, and not every frame", () => {
    const renderer = countingRenderer();
    const { surface } = view(renderer);
    expect(surface.mesh.visible).toBe(false);
    for (let frame = 0; frame < 5; frame++) {
      surface.prepare(asRenderer(renderer));
    }
    expect(renderer.renders).toBe(6);
    expect(surface.mesh.visible).toBe(true);
    const noise = noiseOf(surface);
    const faces = noise?.image as { width: number }[] | undefined;
    expect(faces).toHaveLength(6);
    expect(faces?.[0].width).toBe(NOISE_SIZE);
    // The sphere looks the noise up rather than working it out per pixel.
    const shader = (surface.mesh.material as THREE.ShaderMaterial)
      .fragmentShader;
    expect(shader).toContain("textureCube(uNoise");
    expect(shader).not.toContain("fbm");
  });

  it("is kept for the next view of the same planet", () => {
    const renderer = countingRenderer();
    const first = view(renderer);
    first.surface.prepare(asRenderer(renderer));
    first.close();
    const second = view(renderer);
    second.surface.prepare(asRenderer(renderer));
    expect(renderer.renders).toBe(6);
    expect(noiseOf(second.surface)).toBe(noiseOf(first.surface));
  });

  it("is drawn again on another renderer or for another planet", () => {
    const renderer = countingRenderer();
    const first = view(renderer);
    first.surface.prepare(asRenderer(renderer));
    first.close();
    const other = countingRenderer();
    view(other).surface.prepare(asRenderer(other));
    expect(other.renders).toBe(6);
    view(renderer, "b").surface.prepare(asRenderer(renderer));
    expect(renderer.renders).toBe(12);
  });

  it("frees a replaced bake only once no view shows it", () => {
    const renderer = countingRenderer();
    const shown = view(renderer);
    shown.surface.prepare(asRenderer(renderer));
    const texture = noiseOf(shown.surface);
    const dispose = vi.spyOn(THREE.RenderTarget.prototype, "dispose");
    const freedCount = () =>
      dispose.mock.contexts.filter(
        (target) => (target as THREE.RenderTarget).texture === texture,
      ).length;
    // Another planet is kept in its place while the first is still on show.
    const next = view(renderer, "b");
    next.surface.prepare(asRenderer(renderer));
    expect(freedCount()).toBe(0);
    shown.close();
    expect(freedCount()).toBe(1);
    // The kept one stays for the next view after its own closes.
    next.close();
    const again = view(renderer, "b");
    again.surface.prepare(asRenderer(renderer));
    expect(renderer.renders).toBe(12);
    dispose.mockRestore();
  });

  it("is not drawn in performance mode, which keeps the flat planet", () => {
    const renderer = countingRenderer();
    const { surface } = view(renderer, "a", true);
    expect(surface.mesh.visible).toBe(true);
    surface.prepare(asRenderer(renderer));
    expect(renderer.renders).toBe(0);
    expect(noiseOf(surface)).toBeNull();
    expect(uniformsOf(surface.mesh).uFlat.value).toBe(1);
  });
});
