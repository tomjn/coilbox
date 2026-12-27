// @vitest-environment happy-dom
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  type AirEmitter,
  buildParticleLayer,
  mapWind,
  type PointEmitter,
} from "./particleLayer";
import { createTerrainSurface } from "./terrain";

/** A ridge across the middle of the map, 20 world units tall. */
const surface = createTerrainSurface(
  { width: 100, height: 100, heightScale: 10 },
  200,
  { data: new Float32Array([0, 0, 0, 1, 1, 1, 0, 0, 0]), width: 3, height: 3 },
);

const smoke = (
  pos: [number, number],
  extra: Partial<PointEmitter> = {},
): PointEmitter => ({
  kind: "point",
  pos,
  sprite: "puff",
  blend: "alpha",
  count: 8,
  life: 4,
  rise: 6,
  drift: 3,
  spread: 0,
  size: [1, 3],
  color: [0xff0000, 0x0000ff],
  opacity: 0.5,
  ...extra,
});

const snow = (extra: Partial<AirEmitter> = {}): AirEmitter => ({
  kind: "air",
  box: [40, 30],
  sprite: "flake",
  blend: "alpha",
  count: 50,
  fall: 2,
  drift: 1,
  size: [0.1, 0.3],
  color: 0xffffff,
  opacity: 0.5,
  ...extra,
});

function build(radius = 0) {
  const scene = new THREE.Scene();
  const disposables: { dispose(): void }[] = [];
  const layer = buildParticleLayer(
    scene,
    disposables,
    surface,
    [1, 0],
    { value: 0 },
    { value: radius },
  );
  const read = (name: string, i: number) => {
    const attr = layer.object.geometry.getAttribute(name);
    return Array.from({ length: attr.itemSize }, (_, k) =>
      attr.getComponent(i, k),
    );
  };
  /** Where each particle leaves the ground, in the order they draw. */
  const starts = () =>
    Array.from({ length: layer.count }, (_, i) => read("aStart", i));
  return { scene, disposables, layer, read, starts };
}

describe("buildParticleLayer", () => {
  it("draws nothing without an emitter", () => {
    const { scene, layer } = build();
    expect(scene.getObjectByName("map-particles")).toBe(layer.object);
    expect(layer.count).toBe(0);
    expect(layer.object.visible).toBe(false);
  });

  it("draws the particles of the emitters it is given", () => {
    const { layer } = build();
    layer.setEmitters([smoke([10, 10]), smoke([90, 90], { count: 5 })]);
    expect(layer.count).toBe(13);
    expect(layer.object.visible).toBe(true);
    layer.setEmitters([smoke([10, 10])]);
    expect(layer.count).toBe(8);
    layer.setEmitters([]);
    expect(layer.count).toBe(0);
    expect(layer.object.visible).toBe(false);
  });

  it("stands an emitter on the ground at its place on the map", () => {
    const { layer, starts } = build();
    layer.setEmitters([smoke([25, 50])]);
    for (const [x, y, z] of starts()) {
      expect(x).toBeCloseTo(-50, 4);
      expect(y).toBeCloseTo(20, 4);
      expect(z).toBeCloseTo(0, 4);
    }
  });

  it("starts each particle on the ground inside the emitter's patch", () => {
    const { layer, starts } = build();
    layer.setEmitters([smoke([25, 40], { spread: 10, count: 40 })]);
    const [cx, cz] = surface.mapToWorldXZ(25, 40);
    const heights = new Set<number>();
    for (const [x, y, z] of starts()) {
      expect(Math.hypot(x - cx, z - cz)).toBeLessThanOrEqual(10.001);
      expect(y).toBeCloseTo(surface.groundHeightAtWorld(x, z), 3);
      heights.add(Math.round(y));
    }
    // The patch lies on the ridge's slope.
    expect(heights.size).toBeGreaterThan(1);
  });

  it("tells the shader how each particle is blended and which shape it is", () => {
    const { layer, read } = build();
    layer.setEmitters([
      smoke([10, 10], { count: 1 }),
      smoke([10, 10], {
        count: 1,
        blend: "add",
        sprite: "soft",
        opacity: 0.25,
      }),
    ]);
    expect(read("aLook", 0)).toEqual([0.5, 1, 0]);
    expect(read("aLook", 1)).toEqual([0.25, 0, 1]);
    expect(read("aColorStart", 0)).toEqual([1, 0, 0]);
    expect(read("aColorEnd", 0)).toEqual([0, 0, 1]);
  });

  it("carries an emitter on when the list around it changes", () => {
    const { layer, read } = build();
    layer.setEmitters([smoke([10, 10]), smoke([90, 90], { spread: 2 })]);
    const before = ["aStart", "aMotion", "aSize"].map((n) => read(n, 8));
    layer.setEmitters([smoke([90, 90], { spread: 2 })]);
    expect(["aStart", "aMotion", "aSize"].map((n) => read(n, 0))).toEqual(
      before,
    );
  });

  it("tells the shader how much each emitter grows and stands forward", () => {
    const { layer, read } = build();
    layer.setEmitters([
      smoke([10, 10], { count: 1, zoom: 0.5, front: 2 }),
      smoke([10, 10], { count: 1 }),
      snow({ count: 1 }),
    ]);
    expect([0, 1, 2].map((i) => read("aZoom", i)[0])).toEqual([0.5, 0, 0]);
    expect([0, 1, 2].map((i) => read("aFront", i)[0])).toEqual([2, 0, 0]);
  });

  it("tells the shader how much each emitter flickers", () => {
    const { layer, read } = build();
    layer.setEmitters([
      smoke([10, 10], { count: 1, flicker: 0.75 }),
      smoke([10, 10], { count: 1 }),
      snow({ count: 1 }),
    ]);
    expect([0, 1, 2].map((i) => read("aFlicker", i)[0])).toEqual([0.75, 0, 0]);
  });

  it("tells the shader how each particle lies and which side it keeps to", () => {
    const { layer, read } = build();
    layer.setEmitters([
      smoke([10, 10], { count: 1, flat: 2, keepTo: "sea" }),
      smoke([10, 10], { count: 1 }),
      snow({
        count: 1,
        streak: 12,
        low: true,
        keepTo: "land",
        gusts: [30, 20],
        drift: 7,
      }),
      snow({ count: 1 }),
    ]);
    expect([0, 1, 2, 3].map((i) => read("aLie", i))).toEqual([
      [-1, 0, -1],
      [0, 0, 0],
      [12, 1, 1],
      [0, 0, 0],
    ]);
    expect([0, 1, 2, 3].map((i) => read("aGust", i))).toEqual([
      [0, 0, 0],
      [0, 0, 0],
      [30, 20, 7],
      [0, 0, 0],
    ]);
  });

  it("raises a flat particle over the ground it stands on", () => {
    const { layer, starts } = build();
    layer.setEmitters([smoke([25, 50], { flat: 2 })]);
    for (const [, y] of starts()) expect(y).toBeCloseTo(22, 4);
  });

  it("reads the ground only once something needs it, and gives it back", () => {
    const { layer, disposables } = build();
    const { uGround } = (layer.object.material as THREE.ShaderMaterial)
      .uniforms;
    layer.setEmitters([snow(), smoke([10, 10])]);
    expect(uGround.value).toBeNull();
    layer.setEmitters([snow({ low: true })]);
    const ground = uGround.value;
    expect(ground).toBeInstanceOf(THREE.DataTexture);
    layer.setEmitters([smoke([10, 10], { keepTo: "sea" })]);
    expect(uGround.value).toBe(ground);
    expect(disposables).toContain(ground);
  });

  it("draws the emitters far to near as the camera moves", () => {
    const { layer, starts } = build();
    const west = smoke([0, 0], { count: 2 });
    const east = smoke([100, 0], { count: 3 });
    layer.setEmitters([west, east]);
    const xs = () => starts().map(([x]) => Math.round(x));
    layer.sortFor(new THREE.Vector3(200, 10, -100));
    expect(xs()).toEqual([-100, -100, 100, 100, 100]);
    layer.sortFor(new THREE.Vector3(-200, 10, -100));
    expect(xs()).toEqual([100, 100, 100, -100, -100]);
    // A new list is ordered again from the same place.
    layer.setEmitters([west, east]);
    layer.sortFor(new THREE.Vector3(-200, 10, -100));
    expect(xs()).toEqual([100, 100, 100, -100, -100]);
  });

  it("orders a globe's emitters by where the planet puts them", () => {
    // From far under the middle of the map. The corner is the further on a flat
    // sheet, and the nearer on a planet, which curves down to it.
    const eye = new THREE.Vector3(0, -400, 0);
    const middle = smoke([50, 0], { count: 1 });
    const corner = smoke([0, 0], { count: 1 });
    const firstOf = (radius: number) => {
      const { layer, starts } = build(radius);
      layer.setEmitters([middle, corner]);
      layer.sortFor(eye);
      return Math.round(starts()[0][0]);
    };
    expect(firstOf(0)).toBe(-100);
    expect(firstOf(127)).toBe(0);
  });

  it("fills an air emitter's box with particles of differing size and speed", () => {
    const { layer, read, starts } = build();
    layer.setEmitters([snow()]);
    expect(layer.count).toBe(50);
    const seen = { sizes: new Set<number>(), falls: new Set<number>() };
    starts().forEach(([x, y, z], i) => {
      for (const [at, side] of [
        [x, 40],
        [y, 30],
        [z, 40],
      ]) {
        expect(at).toBeGreaterThanOrEqual(0);
        expect(at).toBeLessThanOrEqual(side);
      }
      expect(read("aBox", i)).toEqual([40, 30]);
      const [size] = read("aSize", i);
      expect(size).toBeGreaterThanOrEqual(0.0999);
      expect(size).toBeLessThanOrEqual(0.3001);
      seen.sizes.add(size);
      const climb = read("aMotion", i)[2];
      expect(climb).toBeLessThan(0);
      seen.falls.add(climb);
    });
    expect(seen.sizes.size).toBeGreaterThan(10);
    expect(seen.falls.size).toBeGreaterThan(10);
  });

  it("keeps an air emitter's particles as the camera's target moves", () => {
    const { layer, starts } = build();
    layer.setEmitters([snow()]);
    const { geometry } = layer.object;
    const before = starts();
    const { uAim } = (layer.object.material as THREE.ShaderMaterial).uniforms;
    for (const x of [0, 55, -300]) {
      const aim = new THREE.Vector3(x, 3, -x);
      layer.follow(aim, 25);
      expect(uAim.value.toArray()).toEqual([x, 3, -x]);
      expect(layer.count).toBe(50);
    }
    expect(layer.object.geometry).toBe(geometry);
    expect(starts()).toEqual(before);
  });

  it("draws the air over every emitter on the ground", () => {
    const { layer, read } = build();
    layer.setEmitters([
      snow({ count: 1 }),
      smoke([0, 0], { count: 1 }),
      smoke([100, 0], { count: 1 }),
    ]);
    const boxes = () => [0, 1, 2].map((i) => read("aBox", i)[0]);
    expect(boxes()).toEqual([0, 0, 40]);
    layer.sortFor(new THREE.Vector3(200, 10, -100));
    layer.sortFor(new THREE.Vector3(-200, 10, -100));
    expect(boxes()).toEqual([0, 0, 40]);
  });

  it("draws nothing once the camera is past every emitter's fade", () => {
    const { layer } = build();
    const aim = new THREE.Vector3();
    layer.follow(aim, 100);
    layer.setEmitters([snow({ fade: [30, 50] }), snow({ fade: [70, 90] })]);
    expect(layer.object.visible).toBe(false);
    layer.follow(aim, 80);
    expect(layer.object.visible).toBe(true);
    // One on the ground fades too, and one with no fade shows from anywhere.
    layer.setEmitters([smoke([10, 10], { fade: [30, 50] })]);
    expect(layer.object.visible).toBe(false);
    layer.setEmitters([smoke([10, 10])]);
    expect(layer.object.visible).toBe(true);
  });

  it("tests against the scene's depth and writes none", () => {
    const material = build().layer.object.material as THREE.Material;
    expect(material.transparent).toBe(true);
    expect(material.depthTest).toBe(true);
    expect(material.depthWrite).toBe(false);
  });

  it("gives back what it made", () => {
    const { layer, disposables } = build();
    layer.setEmitters([smoke([10, 10])]);
    const gone: string[] = [];
    layer.object.geometry.addEventListener("dispose", () => gone.push("quads"));
    const material = layer.object.material as THREE.ShaderMaterial;
    material.addEventListener("dispose", () => gone.push("material"));
    (material.uniforms.uAtlas.value as THREE.Texture).addEventListener(
      "dispose",
      () => gone.push("atlas"),
    );
    for (const d of disposables) d.dispose();
    expect(gone.sort()).toEqual(["atlas", "material", "quads"]);
  });
});

describe("mapWind", () => {
  it("is the same for the same map, and one unit long", () => {
    expect(mapWind("shores")).toEqual(mapWind("shores"));
    expect(Math.hypot(...mapWind("shores"))).toBeCloseTo(1, 10);
  });

  it("differs from map to map", () => {
    const winds = ["a", "b", "shores", "galaxy-54785"].map((id) =>
      mapWind(id).join(),
    );
    expect(new Set(winds).size).toBe(4);
  });
});
