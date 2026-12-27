// @vitest-environment happy-dom
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  buildCloudShadowLayer,
  cloudShadowPixels,
  OVER_SHADOWS,
  PICTURE_SIZE,
  SHEET_LIFT,
  type Standing,
  UNDER_SHADOWS,
} from "./cloudShadowLayer";
import { mapWind } from "./particleLayer";
import { createTerrainSurface, type HeightGrid } from "./terrain";

const SIDE = 41;
/** Land that climbs from the west edge to 20 world units at the east. */
const slope: HeightGrid = {
  data: Float32Array.from(
    { length: SIDE * SIDE },
    (_, i) => (i % SIDE) / (SIDE - 1),
  ),
  width: SIDE,
  height: SIDE,
};
const surface = createTerrainSurface(
  { width: 100, height: 100, heightScale: 10 },
  200,
  slope,
);

describe("cloudShadowPixels", () => {
  const seeds = [1, 2, 3, 4, 5];
  const at = (pixels: Uint8Array, i: number, j: number) =>
    pixels[j * PICTURE_SIZE + i];

  it("leaves most of the sky clear", () => {
    for (const seed of seeds) {
      const pixels = cloudShadowPixels(228, seed);
      const share = (dark: (v: number) => boolean) =>
        pixels.filter(dark).length / pixels.length;
      expect(share((v) => v === 0)).toBeGreaterThan(0.5);
      // Patches dark enough to notice, and not a faint haze.
      expect(share((v) => v > 200)).toBeGreaterThan(0.05);
    }
  });

  it("is made of separate patches", () => {
    for (const seed of seeds) {
      const pixels = cloudShadowPixels(228, seed);
      const seen = new Uint8Array(pixels.length);
      const size = PICTURE_SIZE;
      let patches = 0;
      for (let start = 0; start < pixels.length; start++) {
        if (seen[start] || pixels[start] < 128) continue;
        patches++;
        const queue = [start];
        seen[start] = 1;
        while (queue.length > 0) {
          const k = queue.pop() as number;
          const [i, j] = [k % size, Math.floor(k / size)];
          for (const [di, dj] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ]) {
            const next =
              ((j + dj + size) % size) * size + ((i + di + size) % size);
            if (seen[next] || pixels[next] < 128) continue;
            seen[next] = 1;
            queue.push(next);
          }
        }
      }
      expect(patches).toBeGreaterThan(5);
    }
  });

  it("carries on across its edges, so no line shows where it repeats", () => {
    const pixels = cloudShadowPixels(228, 7);
    const last = PICTURE_SIZE - 1;
    // The most two neighbours inside the picture differ by.
    let most = 0;
    for (let j = 0; j < PICTURE_SIZE; j++)
      for (let i = 0; i < last; i++)
        most = Math.max(
          most,
          Math.abs(at(pixels, i, j) - at(pixels, i + 1, j)),
        );
    for (let k = 0; k < PICTURE_SIZE; k++) {
      for (const [a, b] of [
        [at(pixels, 0, k), at(pixels, last, k)],
        [at(pixels, k, 0), at(pixels, k, last)],
      ])
        expect(Math.abs(a - b)).toBeLessThanOrEqual(most);
    }
  });

  it("is the same for the same map, and differs between maps", () => {
    expect(cloudShadowPixels(228, 1)).toEqual(cloudShadowPixels(228, 1));
    expect(cloudShadowPixels(228, 1)).not.toEqual(cloudShadowPixels(228, 2));
  });
});

describe("buildCloudShadowLayer", () => {
  const build = (
    standing: Standing[] = [],
    extension?: Parameters<typeof buildCloudShadowLayer>[8],
  ) => {
    const scene = new THREE.Scene();
    const disposables: { dispose(): void }[] = [];
    const uTime = { value: 0 };
    const radius = { value: 0 };
    const layer = buildCloudShadowLayer(
      scene,
      disposables,
      surface,
      "shores",
      mapWind("shores"),
      uTime,
      standing,
      radius,
      extension,
    );
    const [front] = layer.object.material as THREE.ShaderMaterial[];
    const { uniforms } = front;
    return { scene, disposables, uTime, radius, layer, uniforms };
  };
  /** Each vertex on the flat map, at its height with the towns cleared. */
  const vertices = (mesh: THREE.Mesh) => {
    const position = mesh.geometry.getAttribute("position");
    const lift = mesh.geometry.getAttribute("aLift");
    return Array.from({ length: position.count }, (_, i) => ({
      x: position.getX(i),
      y: position.getY(i) + lift.getX(i),
      z: position.getZ(i),
    }));
  };

  it("lies over the ground, and over what stands on it", () => {
    const town = { x: 30, z: -20, radius: 8, top: 25 };
    const all = vertices(build([town]).layer.object);
    let over = 0;
    for (const { x, y, z } of all) {
      const ground = surface.groundHeightAtWorld(x, z);
      expect(y).toBeGreaterThan(ground + SHEET_LIFT - 1e-3);
      if (Math.hypot(x - town.x, z - town.z) > town.radius) continue;
      over++;
      expect(y).toBeGreaterThan(town.top);
    }
    expect(over).toBeGreaterThan(10);
  });

  it("covers the land past the map's edge, as far as it is hazed", () => {
    const margin = 10;
    const wide = SIDE + 2 * margin;
    const { layer, uniforms } = build([], {
      heights: {
        data: new Float32Array(wide * wide),
        width: wide,
        height: wide,
      },
      margin,
    });
    const xs = vertices(layer.object).map((v) => v.x);
    expect(Math.max(...xs)).toBeCloseTo(150, 5);
    expect(Math.min(...xs)).toBeCloseTo(-150, 5);
    expect(uniforms.uHaze.value).toBeCloseTo(50 / 200, 5);
    // The picture is as wide as everything drawn, so it never repeats there.
    expect(uniforms.uPeriod.value).toBeCloseTo(300, 5);
  });

  it("moves with the map's wind, on the view's clock", () => {
    const { uniforms, uTime } = build();
    const [x, z] = mapWind("shores");
    const drift = uniforms.uDrift.value as THREE.Vector2;
    expect(drift.length()).toBeGreaterThan(0);
    expect(drift.x / drift.length()).toBeCloseTo(x, 6);
    expect(drift.y / drift.length()).toBeCloseTo(z, 6);
    expect(uniforms.uTime).toBe(uTime);
  });

  it("draws over what covers the ground, under the lines and markers", () => {
    const { object } = build().layer;
    const materials = object.material as THREE.Material[];
    // The province fills are at -3, a town's streets at -2.45 and a
    // landmark's shadow at -2.4. The home ring is at -2.3.
    const orders = [
      -2.4,
      UNDER_SHADOWS,
      object.renderOrder,
      OVER_SHADOWS,
      -2.3,
    ];
    expect(orders).toEqual([...orders].sort((a, b) => a - b));
    expect(new Set(orders).size).toBe(orders.length);
    for (const material of materials) {
      expect(material.transparent).toBe(true);
      expect(material.depthTest).toBe(true);
      expect(material.depthWrite).toBe(false);
    }
  });

  it("draws every front before any back", () => {
    const { geometry, material } = build().layer.object;
    const sides = geometry.groups.map(
      ({ materialIndex = 0 }) => (material as THREE.Material[])[materialIndex],
    );
    expect(sides.map((m) => m.side)).toEqual([THREE.FrontSide, THREE.BackSide]);
    // Only a back undoes the shade.
    expect(sides.map((m) => "BACK" in (m.defines ?? {}))).toEqual([
      false,
      true,
    ]);
    for (const { start, count } of geometry.groups) {
      expect(start).toBe(0);
      expect(count).toBeGreaterThanOrEqual(geometry.getIndex()?.count ?? 0);
    }
  });

  it("comes down over a town for a camera that is lower than its roofs", () => {
    const x = -90;
    const ground = surface.groundHeightAtWorld(x, 0);
    const { layer, uniforms } = build([
      { x, z: 0, radius: 8, top: ground + 6 },
    ]);
    const from = (height: number, at = x) => {
      layer.follow(new THREE.Vector3(at, ground + height, 0));
      return uniforms.uRaise.value as number;
    };
    expect(from(40)).toBe(1);
    const raise = from(4);
    const lift = SHEET_LIFT + raise * (6.3 - SHEET_LIFT);
    expect(lift).toBeLessThan(4);
    expect(raise).toBeGreaterThan(0);
    // Away from the town there is nothing to come down for.
    expect(from(4, x + 40)).toBe(1);
  });

  it("gives back what it made", () => {
    const { layer, disposables, uniforms } = build();
    const gone: string[] = [];
    const watch = (what: string, thing: THREE.EventDispatcher<never>) =>
      (thing as THREE.EventDispatcher<{ dispose: object }>).addEventListener(
        "dispose",
        () => gone.push(what),
      );
    watch("mesh", layer.object.geometry as never);
    for (const side of layer.object.material as THREE.Material[])
      watch("material", side as never);
    watch("shadows", uniforms.uShadows.value);
    watch("ground", uniforms.uGround.value);
    for (const d of disposables) d.dispose();
    expect(gone.sort()).toEqual([
      "ground",
      "material",
      "material",
      "mesh",
      "shadows",
    ]);
  });
});
