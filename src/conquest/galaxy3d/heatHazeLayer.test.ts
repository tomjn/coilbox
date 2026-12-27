// @vitest-environment happy-dom
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { buildHeatHazeLayer, HAZE_FADE, INLAND } from "./heatHazeLayer";
import { createTerrainSurface, type HeightGrid } from "./terrain";
import type { TerrainExtension } from "./terrainMesh";

const SIDE = 101;
/** World units along each side of the map. */
const WORLD = 200;
const grid = (at: (x: number) => number): HeightGrid => ({
  data: Float32Array.from({ length: SIDE * SIDE }, (_, i) => at(i % SIDE)),
  width: SIDE,
  height: SIDE,
});
/** Lava in the west, and land that climbs from the middle to the east. */
const heights = grid((x) => Math.max(0, x - 50) / 50);
const surface = createTerrainSurface(
  { width: 100, height: 100, heightScale: 10 },
  WORLD,
  heights,
);
const extension = (off: (x: number) => number): TerrainExtension => ({
  image: { data: new Uint8ClampedArray(0), width: SIDE, height: SIDE },
  heights,
  margin: 0,
  shore: {
    distance: grid(off).data as Float32Array,
    depth: new Float32Array(SIDE * SIDE),
    width: SIDE,
    height: SIDE,
  },
});
const lavaInTheWest = extension((x) => x - 50);

function build(land: TerrainExtension | undefined = lavaInTheWest) {
  const scene = new THREE.Scene();
  const disposables: { dispose(): void }[] = [];
  return {
    scene,
    disposables,
    layer: buildHeatHazeLayer(scene, disposables, surface, land),
  };
}
function built() {
  const { layer } = build();
  if (!layer) throw new Error("no haze");
  const { uniforms } = layer.object.material as THREE.ShaderMaterial;
  return { layer, bend: () => uniforms.uStrength.value as number };
}

describe("buildHeatHazeLayer", () => {
  it("is full over the lava and gone a short way inland", () => {
    const { geometry } = built().layer.object;
    const position = geometry.getAttribute("position");
    const haze = geometry.getAttribute("aHaze");
    let partly = 0;
    let furthest = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i);
      const amount = haze.getX(i);
      furthest = Math.max(furthest, x);
      if (x < -2) expect(amount).toBe(1);
      if (x > INLAND + 2) expect(amount).toBe(0);
      if (amount > 0 && amount < 1) partly++;
      // Clear of the ground, and close to it.
      const lift = position.getY(i) - surface.groundHeightAtWorld(x, 0);
      expect(lift).toBeGreaterThan(0.1);
      expect(lift).toBeLessThan(1);
    }
    expect(partly).toBeGreaterThan(0);
    // The land further in has no mesh over it at all.
    expect(furthest).toBeLessThan(INLAND + 4);
  });

  it("is not there on a map with no lava, or with no shore", () => {
    for (const land of [
      extension(() => 100),
      { ...lavaInTheWest, shore: undefined },
    ]) {
      const { scene, disposables, layer } = build(land);
      expect(layer).toBeUndefined();
      expect(scene.children).toHaveLength(0);
      expect(disposables).toHaveLength(0);
    }
  });

  it("is left out of an ordinary draw", () => {
    expect(built().layer.object.layers.test(new THREE.Layers())).toBe(false);
  });

  it("comes in slowly, and is cut at once", () => {
    const { layer, bend } = built();
    layer.follow(25);
    layer.waver(100);
    expect(bend()).toBe(0);
    layer.waver(100.5);
    const early = bend();
    expect(early).toBeGreaterThan(0);
    layer.waver(110);
    expect(bend()).toBeGreaterThan(early);
    layer.cut();
    expect(bend()).toBe(0);
    layer.waver(111);
    expect(bend()).toBe(0);
  });

  it("goes as the camera pulls back", () => {
    const { layer, bend } = built();
    const from = (distance: number) => {
      layer.follow(distance);
      layer.waver(0);
      layer.waver(100);
      return { bend: bend(), visible: layer.object.visible };
    };
    const [start, gone] = HAZE_FADE;
    const near = from(start);
    const far = from((start + gone) / 2);
    expect(far.bend).toBeLessThan(near.bend);
    expect(far.visible).toBe(true);
    expect(from(gone)).toEqual({ bend: 0, visible: false });
  });
});
