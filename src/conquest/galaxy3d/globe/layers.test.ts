// @vitest-environment happy-dom
import * as THREE from "three";
import { CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";
import { describe, expect, it } from "vitest";
import type { GalaxyDoc, GalaxyNode } from "../../model";
import { createWinBurst } from "../burst";
import { buildCityLayer } from "../cityLayer";
import { buildCloudShadowLayer, OVER_SHADOWS } from "../cloudShadowLayer";
import { buildCueLayer } from "../cueLayer";
import { buildEndMarkerLayer } from "../endMarkerLayer";
import { buildFerryLayer } from "../ferryLayer";
import { buildHomeRing } from "../homeRing";
import type { WorldPos } from "../layout";
import { buildParticleLayer } from "../particleLayer";
import { buildPlayLayer } from "../playLayer";
import { buildProvinceLayer } from "../provinceLayer";
import type { Ring } from "../provinces";
import { createSelection } from "../selection";
import { createTerrainSurface } from "../terrain";
import { createVisibility } from "../visibility";
import { createBend } from "./bend";
import { syncDrawingCamera } from "./camera";
import { bendMarks } from "./labels";
import { materialsOf, radiusOf } from "./radiusProbe";

const rect = (x: number, y: number, size: number): Ring => [
  [x, y],
  [x + size, y],
  [x + size, y + size],
  [x, y + size],
];

const node = (
  id: string,
  owner: string,
  pos: [number, number],
  extra: Partial<GalaxyNode> = {},
): GalaxyNode =>
  ({ id, name: id, pos, owner, difficulty: 1, ...extra }) as GalaxyNode;

// Two provinces with a border, a frontier and a capital, an island over the
// water, and two cities with a road.
const galaxy = {
  factions: [
    { id: "red", color: "#ff0000" },
    { id: "blue", color: "#0000ff" },
  ],
  nodes: [
    node("west", "red", [15, 15], {
      outline: [rect(0, 0, 30)],
      kind: "capital",
    }),
    node("mid", "blue", [45, 15], {
      outline: [rect(30, 0, 30)],
      kind: "capital",
    }),
    node("isle", "blue", [15, 85], { outline: [rect(0, 70, 30)] }),
    node("port", "red", [5, 50], { kind: "capital" }),
    node("fort", "blue", [95, 50]),
  ],
  links: [
    ["west", "mid"],
    ["west", "isle"],
    ["port", "fort"],
  ],
  linkKinds: [["west", "isle", "crossing"]],
  terrain: { image: "x", width: 100, height: 100 },
} as unknown as GalaxyDoc;

const surface = createTerrainSurface(
  { width: 100, height: 100, heightScale: 10 },
  200,
  { data: new Float32Array([0, 0, 0, 1, 1, 1, 0, 0, 0]), width: 3, height: 3 },
);

const ownerColor = () => new THREE.Color(0xffffff);
const owners = { current: {} as Record<string, string> };
const positions = new Map<string, WorldPos>(
  galaxy.nodes.map((n) => [n.id, surface.mapToWorld(n.pos[0], n.pos[1])]),
);
const hitTargets = () =>
  new THREE.InstancedMesh(
    new THREE.SphereGeometry(),
    new THREE.MeshBasicMaterial(),
    galaxy.nodes.length,
  );

type Radius = THREE.IUniform<number>;

function cityAndProvinces(scene: THREE.Scene, radius: Radius) {
  const provinces = buildProvinceLayer(
    scene,
    [],
    galaxy,
    surface,
    ownerColor,
    owners,
    [],
    undefined,
    // The west capital's star stands above a town, the other lies flat.
    new Map([[0, 20]]),
    radius,
  );
  const cities = buildCityLayer(
    scene,
    [],
    galaxy,
    surface,
    ownerColor,
    owners,
    () => 1,
    () => 1,
    [],
    hitTargets(),
    { setRoadStyle: () => {}, commit: () => {} },
    radius,
  );
  return { provinces, cities };
}

/** Each layer built into a scene of its own. */
const layers: Record<string, (scene: THREE.Scene, radius: Radius) => void> = {
  "city markers": (scene, radius) => {
    cityAndProvinces(new THREE.Scene(), { value: 0 });
    buildCityLayer(
      scene,
      [],
      galaxy,
      surface,
      ownerColor,
      owners,
      () => 1,
      () => 1,
      [],
      hitTargets(),
      { setRoadStyle: () => {}, commit: () => {} },
      radius,
    );
  },
  "province fills, borders and stars": (scene, radius) => {
    buildProvinceLayer(
      scene,
      [],
      galaxy,
      surface,
      ownerColor,
      owners,
      [],
      undefined,
      new Map([[0, 20]]),
      radius,
    );
  },
  "cue lines and crossings": (scene, radius) => {
    const other = new THREE.Scene();
    const { provinces, cities } = cityAndProvinces(other, radius);
    buildCueLayer(
      scene,
      [],
      galaxy,
      surface,
      ownerColor,
      () => 1,
      cities,
      provinces,
      () => ({ owners: owners.current, playerFactionId: "red" }),
      undefined,
      false,
      undefined,
      radius,
    ).apply();
    expect(scene.getObjectByName("map-cues")).toBeDefined();
    expect(scene.getObjectByName("map-crossings")).toBeDefined();
  },
  "start and goal markers": (scene, radius) => {
    buildEndMarkerLayer(
      scene,
      [],
      galaxy,
      surface,
      new Map([
        ["port", { end: "start" as const }],
        ["fort", { end: "goal" as const }],
      ]),
      ownerColor,
      undefined,
      undefined,
      [],
      radius,
    );
  },
  "home ring": (scene, radius) => {
    scene.add(
      buildHomeRing(surface, 0, 0, 2, 0, new THREE.Color(0xffffff), radius),
    );
  },
  "ferry piers": (scene, radius) => {
    buildFerryLayer(
      scene,
      [],
      surface,
      [
        {
          a: "west",
          b: "isle",
          x: 0,
          z: 0,
          facing: 0,
          reach: 1,
          seed: 0.5,
          landing: [0, 0],
        },
      ],
      undefined,
      { radius, eye: { value: new THREE.Vector3() } },
    );
  },
  "play layer": (scene, radius) => {
    const layer = buildPlayLayer(
      scene,
      [],
      galaxy,
      "galaxy",
      positions,
      false,
      true,
      false,
      true,
      undefined,
      undefined,
      ownerColor,
      // Read for every node, though a terrain map draws no star.
      () => ({ primary: { size: 1 } }) as never,
      () => undefined,
      owners,
      { current: undefined },
      { current: undefined },
      { current: undefined },
      { current: null },
      surface,
      // The red capital has a town, so its home ring lies on the ground, and
      // the blue one has none, so its ring is flat.
      new Map([[0, { radius: 2, x: 0, z: 0 }]]),
      radius,
    );
    layer.placeChevrons([{ x: 0, y: 0, z: 0, heading: 0, t: 0 }]);
    for (const faction of ["red", "blue"]) {
      layer.setHome(faction);
      for (const material of materialsOf(scene)) {
        expect(radiusOf(material)).toBeDefined();
      }
    }
  },
  particles: (scene, radius) => {
    buildParticleLayer(scene, [], surface, [1, 0], { value: 0 }, radius);
  },
  "cloud shadows": (scene, radius) => {
    buildCloudShadowLayer(
      scene,
      [],
      surface,
      "shores",
      [1, 0],
      { value: 0 },
      [],
      radius,
    );
  },
  "win burst": (scene, radius) => {
    createWinBurst(scene, [], positions, { current: null }, false, radius);
  },
  "done mark and combat flash": (scene, radius) => {
    createVisibility(
      scene,
      [],
      galaxy,
      positions,
      "galaxy",
      () => true,
      () => 1,
      { current: new Map([["port", { marker: "check", flash: true }]]) },
      new Set(),
      [],
      [],
      [],
      [],
      [],
      [],
      [],
      radius,
    ).apply();
  },
};

describe("globe bend on the marker and line layers", () => {
  for (const [name, buildLayer] of Object.entries(layers)) {
    it(`${name} draw with the planet's radius on a globe`, () => {
      const scene = new THREE.Scene();
      const radius = { value: 100 };
      buildLayer(scene, radius);
      const materials = materialsOf(scene);
      expect(materials.length).toBeGreaterThan(0);
      for (const material of materials) {
        expect(radiusOf(material)).toBe(radius);
      }
      scene.traverse((object) => {
        if ((object as THREE.Mesh).material) {
          expect(object.frustumCulled).toBe(false);
        }
      });
    });

    it(`${name} draw flat with a radius of 0`, () => {
      const scene = new THREE.Scene();
      buildLayer(scene, { value: 0 });
      const materials = materialsOf(scene);
      expect(materials.length).toBeGreaterThan(0);
      for (const material of materials) {
        expect(radiusOf(material)?.value).toBe(0);
      }
    });
  }
});

it("draws badges and end markers after the cloud shadows", () => {
  for (const name of ["city markers", "start and goal markers"]) {
    const scene = new THREE.Scene();
    layers[name](scene, { value: 0 });
    let parts = 0;
    scene.traverse((object) => {
      if (!(object as THREE.Mesh).material) return;
      parts++;
      expect(object.renderOrder).toBe(OVER_SHADOWS);
    });
    expect(parts).toBeGreaterThan(0);
    // three.js draws every solid material before the shadows, whatever its order.
    for (const material of materialsOf(scene))
      expect(material.transparent).toBe(true);
  }
});

describe("the incursion marker", () => {
  const views = () => {
    const flat = new THREE.PerspectiveCamera(45, 1.5, 0.1, 2000);
    flat.position.set(30, 80, 60);
    flat.lookAt(10, 0, 5);
    flat.updateMatrixWorld();
    const drawing = new THREE.PerspectiveCamera();
    syncDrawingCamera(drawing, flat, new THREE.Vector3(10, 0, 5), 100);
    return { flat, drawing };
  };
  const build = () => {
    const marker = new CSS2DObject(document.createElement("div"));
    const selection = createSelection(
      galaxy,
      galaxy.nodes.map((n) => n.id),
      { current: null },
      { current: { nodeId: "fort" } as never },
      positions,
      marker,
      [],
      [],
      ownerColor,
      owners,
      () => {},
    );
    selection.apply();
    return { marker, at: marker.position.clone() };
  };

  it("shows over its location where a globe draws it", () => {
    const { flat, drawing } = views();
    const { marker, at } = build();
    bendMarks([marker], 100, drawing.position);
    const seen = new THREE.Vector3()
      .setFromMatrixPosition(marker.matrixWorld)
      .project(drawing);
    const meant = createBend(100).bend(at).project(drawing);
    expect(seen.x).toBeCloseTo(meant.x, 6);
    expect(seen.y).toBeCloseTo(meant.y, 6);
    expect(marker.position).toEqual(at);
    expect(marker.layers.test(flat.layers)).toBe(true);
  });

  it("does not move on a flat map", () => {
    const { drawing } = views();
    const { marker, at } = build();
    bendMarks([marker], 0, drawing.position);
    marker.updateMatrixWorld();
    expect(marker.position).toEqual(at);
    expect(
      new THREE.Vector3().setFromMatrixPosition(marker.matrixWorld),
    ).toEqual(at);
  });
});
