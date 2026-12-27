import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { GalaxyDoc, GalaxyNode } from "../model";
import { NEUTRAL } from "../model";
import { UNDER_SHADOWS } from "./cloudShadowLayer";
import { buildProvinceLayer } from "./provinceLayer";
import type { Ring } from "./provinces";
import { createTerrainSurface } from "./terrain";

const square = (x: number, y: number, size: number): Ring => [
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

const terrain = { image: "x", width: 100, height: 100 };

/** Two provinces side by side, a city, and bare land to the south. */
const doc = (nodes: GalaxyNode[], withTerrain = true): GalaxyDoc =>
  ({
    nodes,
    links: [],
    factions: [],
    terrain: withTerrain ? terrain : undefined,
  }) as unknown as GalaxyDoc;

const nodes = [
  node("west", "red", [25, 25], {
    outline: [square(0, 0, 50)],
    kind: "capital",
  }),
  node("city", "red", [10, 10]),
  node("east", "blue", [75, 25], { outline: [square(50, 0, 50)] }),
];

const colors: Record<string, number> = { red: 0xff0000, blue: 0x0000ff };
const ownerColor = (owner: string | undefined) =>
  new THREE.Color(owner && owner in colors ? colors[owner] : 0x808080);

function build(
  galaxy: GalaxyDoc = doc(nodes),
  dims?: Record<string, number>,
  townTops?: ReadonlyMap<number, number>,
  landmarks?: ReadonlySet<number>,
) {
  const scene = new THREE.Scene();
  const ownersRef = { current: {} as Record<string, string> };
  const labels = galaxy.nodes.map(() => new THREE.Object3D());
  const layer = buildProvinceLayer(
    scene,
    [],
    galaxy,
    createTerrainSurface(terrain, 200),
    ownerColor,
    ownersRef,
    labels,
    dims && ((id) => dims[id] ?? 1),
    townTops,
    undefined,
    landmarks,
  );
  const fill = (id: string) =>
    (scene.getObjectByName(`province-fill:${id}`) as THREE.Mesh)
      .material as THREE.MeshBasicMaterial;
  const strongCount = () =>
    (scene.getObjectByName("province-borders-strong") as THREE.Mesh).geometry
      .index?.count ?? 0;
  return { scene, ownersRef, labels, layer, fill, strongCount };
}

/** A ray straight down onto a map point. */
const rayAt = (mapX: number, mapY: number) =>
  new THREE.Ray(
    new THREE.Vector3((mapX - 50) * 2, 100, (mapY - 50) * 2),
    new THREE.Vector3(0, -1, 0),
  );

describe("buildProvinceLayer", () => {
  it("builds nothing for a map with no provinces", () => {
    const { scene, layer } = build(
      doc([node("a", "red", [1, 1]), node("b", "blue", [2, 2])]),
    );
    expect(layer).toBeUndefined();
    expect(scene.children).toHaveLength(0);
  });

  it("builds nothing when the document has no terrain", () => {
    const { scene, layer } = build(doc(nodes, false));
    expect(layer).toBeUndefined();
    expect(scene.children).toHaveLength(0);
  });

  it("treats only nodes with an outline as provinces", () => {
    const { scene, layer } = build();
    expect(layer?.isProvince(0)).toBe(true);
    expect(layer?.isProvince(1)).toBe(false);
    expect(layer?.isProvince(2)).toBe(true);
    expect(scene.getObjectByName("province-fill:city")).toBeUndefined();
  });

  it("fills each province in its owner's colour", () => {
    const { fill } = build();
    expect(fill("west").color.getHex()).toBe(0xff0000);
    expect(fill("east").color.getHex()).toBe(0x0000ff);
    expect(fill("west").opacity).toBeLessThan(1);
  });

  it("recolours a province when its owner changes", () => {
    const { layer, ownersRef, fill, strongCount } = build();
    // Red and blue meet, so their border is the strong one.
    expect(strongCount()).toBeGreaterThan(0);
    ownersRef.current = { east: "red" };
    layer?.apply();
    expect(fill("east").color.getHex()).toBe(0xff0000);
    // One owner either side now: no strong border left.
    expect(strongCount()).toBe(0);
    ownersRef.current = { east: NEUTRAL };
    layer?.apply();
    expect(fill("east").color.getHex()).toBe(0x808080);
    expect(strongCount()).toBeGreaterThan(0);
  });

  it("picks a province anywhere inside its outline", () => {
    const { layer } = build();
    expect(layer?.pick(rayAt(3, 47))).toBe(0);
    expect(layer?.pick(rayAt(97, 2))).toBe(2);
  });

  it("picks nothing on land that belongs to no province", () => {
    const { layer } = build();
    expect(layer?.pick(rayAt(50, 80))).toBe(-1);
  });

  it("does not pick a hidden province, and picks it again once revealed", () => {
    const { layer } = build();
    layer?.setProvinceState("west", { hidden: true });
    expect(layer?.pick(rayAt(3, 47))).toBe(-1);
    expect(layer?.pick(rayAt(97, 2))).toBe(2);
    layer?.setProvinceState("west", undefined);
    expect(layer?.pick(rayAt(3, 47))).toBe(0);
  });

  it("highlights the hovered and the selected province as a whole", () => {
    const { layer, fill } = build();
    const plain = fill("west").opacity;
    layer?.hover("west");
    const hovered = fill("west").opacity;
    expect(hovered).toBeGreaterThan(plain);
    layer?.hover(null);
    expect(fill("west").opacity).toBe(plain);
    layer?.select("west");
    expect(fill("west").opacity).toBeGreaterThan(hovered);
    // A point location is not this layer's to highlight.
    layer?.select("city");
    expect(fill("west").opacity).toBe(plain);
  });

  it("keeps a highlight through an owner change", () => {
    const { layer, ownersRef, fill } = build();
    layer?.select("east");
    const selected = fill("east").opacity;
    ownersRef.current = { east: "red" };
    layer?.apply();
    expect(fill("east").opacity).toBe(selected);
  });

  it("hides owner colour, name and capital marker for a hidden province", () => {
    const { scene, layer, labels, fill, strongCount } = build();
    const star = scene.getObjectByName("province-capital:west");
    expect(star?.visible).toBe(true);
    layer?.setProvinceState("west", { hidden: true });
    // Nothing changes until the batch is applied.
    expect(fill("west").color.getHex()).toBe(0xff0000);
    layer?.apply();
    expect(fill("west").color.getHex()).toBe(0x808080);
    expect(labels[0].visible).toBe(false);
    expect(star?.visible).toBe(false);
    expect(strongCount()).toBe(0);
    // Revealing it puts everything back.
    layer?.setProvinceState("west", undefined);
    layer?.apply();
    expect(fill("west").color.getHex()).toBe(0xff0000);
    expect(labels[0].visible).toBe(true);
    expect(star?.visible).toBe(true);
    expect(strongCount()).toBeGreaterThan(0);
  });

  it("restyles for the attackable and emphasised states", () => {
    const { layer, fill } = build();
    const plain = fill("east").opacity;
    layer?.setProvinceState("east", { attackable: true });
    layer?.apply();
    expect(fill("east").opacity).toBeGreaterThan(plain);
    layer?.setProvinceState("east", { emphasised: true });
    layer?.apply();
    expect(fill("east").opacity).toBeGreaterThan(plain);
    layer?.setProvinceState("east", undefined);
    layer?.apply();
    expect(fill("east").opacity).toBe(plain);
  });

  it("tints an attackable province gold and one under incursion amber", () => {
    const { layer, fill } = build();
    const plain = fill("east").color.getHex();
    expect(plain).toBe(0x0000ff);
    layer?.setProvinceState("east", { attackable: true });
    layer?.apply();
    const attack = fill("east").color.clone();
    // Blue moves toward the gold: red and green come up.
    expect(attack.r).toBeGreaterThan(0);
    expect(attack.g).toBeGreaterThan(0);
    layer?.setProvinceState("east", { threatened: true });
    layer?.apply();
    expect(fill("east").color.getHex()).not.toBe(attack.getHex());
    expect(fill("east").color.getHex()).not.toBe(plain);
    layer?.setProvinceState("east", undefined);
    layer?.apply();
    expect(fill("east").color.getHex()).toBe(plain);
  });

  it("hands out the border pieces it draws", () => {
    const { layer } = build();
    const shared = layer?.borders.filter((p) => p.neighbour >= 0) ?? [];
    expect(shared.length).toBeGreaterThan(0);
    for (const p of shared) {
      expect([p.province, p.neighbour].sort()).toEqual([0, 2]);
      expect(p.a[0]).toBe(50);
    }
  });

  it("fades a province by its emphasis, and follows a change of it", () => {
    const plain = build().fill("east").opacity;
    const dims: Record<string, number> = { east: 0.25 };
    const { layer, fill } = build(doc(nodes), dims);
    expect(fill("east").opacity).toBeCloseTo(plain * 0.25);
    // West is not listed, so it is at full strength.
    expect(fill("west").opacity).toBe(build().fill("west").opacity);
    dims.east = 1;
    layer?.apply();
    expect(fill("east").opacity).toBe(plain);
  });

  it("ignores a state for a node that is not a province", () => {
    const { layer } = build();
    expect(layer?.has("west")).toBe(true);
    expect(layer?.has("city")).toBe(false);
    expect(() => {
      layer?.setProvinceState("city", { hidden: true });
      layer?.setProvinceState("nowhere", { hidden: true });
      layer?.apply();
    }).not.toThrow();
  });

  it("puts a province's name on its anchor", () => {
    const { labels } = build();
    // Map (75, 25) on a 100 unit map 200 world units across.
    expect(labels[2].position.toArray()).toEqual([50, 0, -50]);
    // A point location's label is left where it was.
    expect(labels[1].position.toArray()).toEqual([0, 0, 0]);
  });

  it("hangs a capital's name south of its star, never on it", () => {
    const { scene, labels } = build();
    const star = scene.getObjectByName("province-capital:west");
    const label = labels[0];
    // Same spot east to west, and past the star's southern edge.
    expect(label.position.x).toBe(star?.position.x);
    expect(label.position.z).toBeGreaterThan((star?.position.z ?? 0) + 1.3);
  });

  it("stands a capital's star above its town's tallest building", () => {
    const flat = build().scene.getObjectByName("province-capital:west");
    const lifted = build(doc(nodes), undefined, new Map([[0, 3]]));
    const star = lifted.scene.getObjectByName("province-capital:west");
    // The top, the star's radius of 1.3 and the lift of 0.15.
    expect(star?.position.y).toBeCloseTo(4.45, 6);
    // With no town tops the star sits on the ground plus the lift.
    expect(flat?.position.y).toBeCloseTo(0.15, 6);
    // A town lower than the ground the star clears leaves it where it was.
    const low = build(doc(nodes), undefined, new Map([[0, -5]]));
    expect(
      low.scene.getObjectByName("province-capital:west")?.position.y,
    ).toBeCloseTo(0.15, 6);
  });

  it("draws a star under a landmark before the ground round the landmark", () => {
    const star = (landmarks?: ReadonlySet<number>) =>
      build(doc(nodes), undefined, undefined, landmarks).scene.getObjectByName(
        "province-capital:west",
      )?.renderOrder;
    expect(star(new Set([0]))).toBeLessThan(UNDER_SHADOWS);
    // Any other is a marker, over the cloud shadows and the borders.
    expect(star()).toBe(-1);
  });

  it("turns a raised star to face the camera, top point up", () => {
    const { scene } = build(doc(nodes), undefined, new Map([[0, 3]]));
    const star = scene.getObjectByName("province-capital:west") as THREE.Mesh;
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(
      star.position.x + 20,
      star.position.y,
      star.position.z + 12,
    );
    camera.lookAt(star.position);
    camera.updateMatrixWorld();
    star.onBeforeRender(
      {} as THREE.WebGLRenderer,
      scene,
      camera,
      star.geometry,
      star.material as THREE.Material,
      {} as never,
    );
    // The face the ground star shows to the sky is its local +y.
    const normal = new THREE.Vector3(0, 1, 0).transformDirection(
      star.matrixWorld,
    );
    const toCamera = camera.position.clone().sub(star.position).normalize();
    expect(normal.dot(toCamera)).toBeGreaterThan(0.99);
    const position = star.geometry.getAttribute("position");
    let highest = Number.NEGATIVE_INFINITY;
    let topVertex = new THREE.Vector3();
    for (let k = 0; k < position.count; k++) {
      const v = new THREE.Vector3().fromBufferAttribute(position, k);
      const y = v.clone().applyMatrix4(star.matrixWorld).y;
      if (y > highest) {
        highest = y;
        topVertex = v;
      }
    }
    // The point that went to -z on the ground is the one now highest.
    expect(topVertex.z).toBeLessThan(-1.29);
    expect(topVertex.x).toBeCloseTo(0, 6);
  });

  it("leaves a star with no town top flat", () => {
    const { scene } = build();
    const star = scene.getObjectByName("province-capital:west") as THREE.Mesh;
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(20, 5, 12);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    star.onBeforeRender(
      {} as THREE.WebGLRenderer,
      scene,
      camera,
      star.geometry,
      star.material as THREE.Material,
      {} as never,
    );
    expect(star.quaternion.toArray()).toEqual([0, 0, 0, 1]);
  });

  it("hangs a CSS label below its point", () => {
    const galaxy = doc(nodes);
    const scene = new THREE.Scene();
    // A CSS2DObject without the element, which needs a document.
    const label = Object.assign(new THREE.Object3D(), {
      center: new THREE.Vector2(0.5, 0.5),
    });
    buildProvinceLayer(
      scene,
      [],
      galaxy,
      createTerrainSurface(terrain, 200),
      ownerColor,
      { current: {} },
      [label, undefined, undefined],
    );
    expect(label.center.toArray()).toEqual([0.5, 0]);
  });
});
