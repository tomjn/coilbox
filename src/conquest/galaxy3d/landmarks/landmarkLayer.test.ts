import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { GalaxyDoc } from "../../model";
import { NEUTRAL } from "../../model";
import type { PlanetId } from "../../planets";
import { UNDER_SHADOWS } from "../cloudShadowLayer";
import { radiiOf } from "../globe/radiusProbe";
import {
  createTerrainSurface,
  type HeightGrid,
  type TerrainSurface,
} from "../terrain";
import type { RunLandmark } from "./kinds";
import {
  buildLandmarkLayer,
  landmarkNodes,
  placeLandmarks,
} from "./landmarkLayer";
import type { LandmarkGlobe } from "./material";
import {
  buildLandmarkModels,
  landmarkModelInput,
  terrainColourReader,
} from "./models";

const SIDE = 101;
const surfaceAt = (level: number) => {
  const grid: HeightGrid = {
    data: new Float32Array(SIDE * SIDE).fill(level),
    width: SIDE,
    height: SIDE,
  };
  return createTerrainSurface(
    { width: 100, height: 100, heightScale: 10 },
    200,
    grid,
  );
};

const node = (
  id: string,
  pos: [number, number],
  owner: string,
  kind?: "capital",
) =>
  ({ id, name: id, pos, owner, kind }) as unknown as GalaxyDoc["nodes"][number];
const galaxy: Pick<GalaxyDoc, "nodes" | "links"> = {
  nodes: [
    // Nobody holds it, so it keeps its town.
    node("home", [20, 50], NEUTRAL, "capital"),
    node("their", [80, 50], "foe", "capital"),
    node("field", [50, 50], "foe"),
  ],
  links: [
    ["home", "field"],
    ["field", "their"],
  ],
};

/** Place, make and stand the map's landmarks, as the view does. */
const stand = (
  scene: THREE.Scene,
  disposables: { dispose(): void }[],
  surface: TerrainSurface,
  identities?: ReadonlyMap<string, { landmark?: RunLandmark }>,
  planet?: PlanetId,
  globe?: LandmarkGlobe,
) => {
  const sites = placeLandmarks(surface, galaxy, identities, planet);
  const models = buildLandmarkModels(
    landmarkModelInput(surface, galaxy, identities, planet, undefined, sites),
  );
  return buildLandmarkLayer(scene, disposables, surface, sites, models, globe);
};

const build = (
  level = 0.5,
  identities?: ReadonlyMap<string, { landmark?: RunLandmark }>,
) => {
  const scene = new THREE.Scene();
  const disposables: { dispose(): void }[] = [];
  const layer = stand(scene, disposables, surfaceAt(level), identities);
  return { scene, disposables, layer };
};

const shaded = (scene: THREE.Scene) => {
  const out: THREE.ShaderMaterial[] = [];
  scene.traverse((o) => {
    const m = (o as THREE.Mesh).material;
    if (m instanceof THREE.ShaderMaterial && m.uniforms.uHidden) out.push(m);
  });
  return out;
};

describe("buildLandmarkLayer", () => {
  it("raises a stronghold on the capital a faction holds", () => {
    const { layer } = build();
    expect([...layer.nodes]).toEqual([1]);
    expect(layer.anchors).toHaveLength(1);
    // Its top is above the ground it stands on.
    expect(layer.tops.get(1)).toBeGreaterThan(0);
  });

  it("reports its ring round where it stands, not round its location", () => {
    const { layer, scene } = build();
    const ring = layer.rings.get(1);
    const group = scene.children.find((o) => o instanceof THREE.Group);
    expect(ring?.radius).toBeGreaterThan(0);
    expect(ring?.x).toBe(group?.position.x);
    expect(ring?.z).toBe(group?.position.z);
  });

  it("stands no bigger than its design, and is never picked", () => {
    const { scene } = build();
    const groups = scene.children.filter((o) => o instanceof THREE.Group);
    expect(groups).toHaveLength(1);
    expect(groups[0].scale.x).toBeLessThanOrEqual(1);
    const hits: THREE.Intersection[] = [];
    scene.traverse((o) => {
      if (o instanceof THREE.Mesh) o.raycast(new THREE.Raycaster(), hits);
    });
    expect(hits).toHaveLength(0);
  });

  it("bends every material it makes on a globe, and none on a flat map", () => {
    // A monolith has a solid, a soft and a glowing part.
    const identities = new Map([["field", { landmark: "monolith" as const }]]);
    const globe = {
      radius: { value: 100 },
      eye: { value: new THREE.Vector3() },
    };
    const scene = new THREE.Scene();
    stand(scene, [], surfaceAt(0.5), identities, undefined, globe);
    for (const r of radiiOf(scene)) expect(r).toBe(100);
    scene.traverse((o) => {
      if (o instanceof THREE.Mesh) expect(o.frustumCulled).toBe(false);
    });
    for (const r of radiiOf(build(0.5, identities).scene)) expect(r).toBe(0);
  });

  it("draws a see-through part before the cloud shadows, hiding what is behind", () => {
    const { scene } = build();
    // Its colours carry the opacity its edges fade by.
    const soft: THREE.Mesh[] = [];
    scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || !(o.parent instanceof THREE.Group))
        return;
      if (o.geometry.getAttribute("color")?.itemSize === 4) soft.push(o);
    });
    expect(soft).toHaveLength(1);
    expect(soft[0].renderOrder).toBe(UNDER_SHADOWS);
    expect((soft[0].material as THREE.Material).transparent).toBe(true);
    expect((soft[0].material as THREE.Material).depthWrite).toBe(true);
  });

  it("goes grey under fog, and ignores a location with no landmark", () => {
    const { scene, layer } = build();
    layer.setStyle(1, { hidden: true });
    for (const m of shaded(scene)) expect(m.uniforms.uHidden.value).toBe(1);
    expect(() => layer.setStyle(0, { hidden: true })).not.toThrow();
  });

  it("raises a ruin where a run asks for one", () => {
    const { layer } = build(
      0.5,
      new Map([["field", { landmark: "ruin" as const }]]),
    );
    expect([...layer.nodes].sort()).toEqual([1, 2]);
  });

  it("raises a depot where a run asks for one", () => {
    const { layer } = build(
      0.5,
      new Map([["field", { landmark: "depot" as const }]]),
    );
    expect([...layer.nodes].sort()).toEqual([1, 2]);
  });

  it("raises a landing pad where a run asks for one", () => {
    const { layer } = build(
      0.5,
      new Map([["field", { landmark: "landing" as const }]]),
    );
    expect([...layer.nodes].sort()).toEqual([1, 2]);
  });

  it("raises a spire in the stronghold's place where a run asks for one", () => {
    const stronghold = build();
    const spire = build(
      0.5,
      new Map([["their", { landmark: "spire" as const }]]),
    );
    expect([...spire.layer.nodes]).toEqual([1]);
    // The two stand on the same location and are not the same model.
    expect(spire.layer.tops.get(1)).not.toBe(stronghold.layer.tops.get(1));
  });

  it("raises no ruin on a moon, where the anomaly keeps its town", () => {
    const layer = stand(
      new THREE.Scene(),
      [],
      surfaceAt(0.5),
      new Map([["field", { landmark: "ruin" as const }]]),
      "moon",
    );
    expect([...layer.nodes]).toEqual([1]);
  });

  it("raises a standing anomaly on a moon, which a ruin is not", () => {
    const layer = stand(
      new THREE.Scene(),
      [],
      surfaceAt(0.5),
      new Map([["field", { landmark: "monolith" as const }]]),
      "moon",
    );
    expect([...layer.nodes].sort()).toEqual([1, 2]);
  });

  it("raises nothing where the capital is under the sea", () => {
    const { layer, scene } = build(0);
    expect(layer.nodes.size).toBe(0);
    expect(scene.children).toHaveLength(0);
  });

  it("leaves a location its town when its landmark could not be made", () => {
    const surface = surfaceAt(0.5);
    const sites = placeLandmarks(surface, galaxy, undefined, undefined);
    expect([...sites.keys()]).toEqual([1]);
    const scene = new THREE.Scene();
    const layer = buildLandmarkLayer(scene, [], surface, sites, []);
    expect(layer.nodes.size).toBe(0);
    expect(scene.children).toHaveLength(0);
  });

  it("makes the same landmarks from data a worker was sent", () => {
    const surface = surfaceAt(0.5);
    const identities = new Map([["field", { landmark: "monolith" as const }]]);
    const sites = placeLandmarks(surface, galaxy, identities, "ice");
    const data = new Uint8ClampedArray(16 * 16 * 4).map((_, i) => i % 251);
    const color = { data, width: 16, height: 16 };
    const input = landmarkModelInput(
      surface,
      galaxy,
      identities,
      "ice",
      color,
      sites,
    );
    const here = buildLandmarkModels(input);
    expect(here).toHaveLength(2);
    expect(buildLandmarkModels(structuredClone(input))).toEqual(here);
  });

  it("hands every render target it makes to the disposables", () => {
    const { disposables } = build();
    expect(
      disposables.filter((d) => d instanceof THREE.WebGLRenderTarget),
    ).toHaveLength(1);
    expect(
      disposables.filter((d) => d instanceof THREE.BufferGeometry).length,
    ).toBeGreaterThanOrEqual(4);
  });
});

describe("landmarkNodes", () => {
  it("names the capital a faction holds, whoever it is", () => {
    const held = galaxy.nodes.map((n) =>
      n.id === "home" ? { ...n, owner: "me" } : n,
    );
    expect([...landmarkNodes(held, undefined, undefined)]).toEqual([0, 1]);
  });

  it("leaves out a capital nobody holds", () => {
    expect([...landmarkNodes(galaxy.nodes, undefined, undefined)]).toEqual([1]);
  });

  it("leaves out a ruin on a moon", () => {
    const identities = new Map([["field", { landmark: "ruin" as const }]]);
    expect([...landmarkNodes(galaxy.nodes, identities, undefined)]).toEqual([
      1, 2,
    ]);
    expect([...landmarkNodes(galaxy.nodes, identities, "moon")]).toEqual([1]);
  });
});

describe("terrainColourReader", () => {
  const surface = surfaceAt(0.5);

  it("reads raw pixels, and leaves any other picture alone", () => {
    const data = new Uint8ClampedArray(4 * 4 * 4).fill(200);
    const read = terrainColourReader({ data, width: 4, height: 4 }, surface);
    expect(read?.(0, 0)).toEqual([200, 200, 200]);
    const canvas = { width: 4, height: 4 } as unknown as HTMLCanvasElement;
    expect(terrainColourReader(canvas, surface)).toBeUndefined();
    expect(terrainColourReader(undefined, surface)).toBeUndefined();
  });
});
