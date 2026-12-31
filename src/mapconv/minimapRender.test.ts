import * as THREE from "three";
import { describe, expect, it } from "vitest";

import type { MapScene3D } from "@/lib/mapScene";
import { minimapCamera, renderMinimap, WATER_NAME } from "./minimapRender";

/** Where a ground point lands in the picture, -1 to 1 with y up. */
function onPicture(camera: THREE.Camera, x: number, z: number): number[] {
  const at = new THREE.Vector3(x, 0, z).project(camera);
  return [at.x, at.y].map((v) => Math.round(v * 1000) / 1000 + 0);
}

describe("minimapCamera", () => {
  it.each([
    ["a square map", 100, 100],
    ["a wide map", 100, 50],
  ])("frames %s to its edges, north at the top", (_, width, depth) => {
    const camera = minimapCamera(width, depth);
    expect(camera).toBeInstanceOf(THREE.OrthographicCamera);
    const [w, d] = [width / 2, depth / 2];
    expect(onPicture(camera, -w, -d)).toEqual([-1, 1]);
    expect(onPicture(camera, w, -d)).toEqual([1, 1]);
    expect(onPicture(camera, -w, d)).toEqual([-1, -1]);
    expect(onPicture(camera, w, d)).toEqual([1, -1]);
  });
});

/** A scene like the preview's, with a start marker and a layer on it, and a
 *  renderer that records what each frame would show. */
function scene() {
  const scene = new THREE.Scene();
  const named = (name: string, object: THREE.Object3D) => {
    object.name = name;
    scene.add(object);
    return object;
  };
  const terrain = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshStandardMaterial({ wireframe: true }),
  );
  named("terrain", terrain);
  const water = named(WATER_NAME, new THREE.Mesh());
  water.visible = false;
  water.userData.onMap = true;
  named("sun", new THREE.DirectionalLight());
  named("clouds", new THREE.Mesh());
  named("start-marker", new THREE.Group());
  const features = named("features", new THREE.Group());
  features.visible = false;
  const sky = new THREE.Texture();
  scene.background = sky;

  const drawn: {
    names: string[];
    width: number;
    height: number;
    wireframe: boolean;
  }[] = [];
  let target: THREE.WebGLRenderTarget | null = null;
  const renderer = {
    getRenderTarget: () => null,
    setRenderTarget: (to: THREE.WebGLRenderTarget | null) => {
      target = to;
    },
    render: () =>
      drawn.push({
        names: scene.children.filter((c) => c.visible).map((c) => c.name),
        width: target?.width ?? 0,
        height: target?.height ?? 0,
        wireframe: terrain.material.wireframe,
      }),
    readRenderTargetPixels: (
      _t: unknown,
      _x: number,
      _y: number,
      width: number,
      _height: number,
      into: Uint8Array,
    ) => {
      // The bottom row, which GL reads first.
      into.fill(7, 0, width * 4);
    },
  };
  const handle = {
    scene,
    renderer,
    terrain,
    planeWidth: 100,
    planeDepth: 100,
  } as unknown as MapScene3D;
  const visible = () => scene.children.map((c) => c.visible);
  return { handle, drawn, features, sky, terrain, visible };
}

describe("renderMinimap", () => {
  it("draws 1024 square without the start marker or other additions", () => {
    const { handle, drawn } = scene();
    const out = renderMinimap(handle);
    expect([out.width, out.height]).toEqual([1024, 1024]);
    expect(out.rgba.length).toBe(1024 * 1024 * 4);
    expect(drawn).toEqual([
      {
        names: ["terrain", WATER_NAME, "sun"],
        width: 1024,
        height: 1024,
        wireframe: false,
      },
    ]);
    // Turned the right way up, and opaque.
    const lastRow = 1023 * 1024 * 4;
    expect(out.rgba[lastRow]).toBe(7);
    expect(out.rgba[0]).toBe(0);
    expect(out.rgba[3]).toBe(255);
  });

  it("draws the features given and puts the scene back", () => {
    const { handle, drawn, features, sky, terrain, visible } = scene();
    const before = visible();
    renderMinimap(handle, [features]);
    expect(drawn[0].names).toContain("features");
    expect(visible()).toEqual(before);
    expect(handle.scene.background).toBe(sky);
    expect(terrain.material.wireframe).toBe(true);
  });

  it("has metal mirror the minimap's own sky for the picture only", () => {
    const { handle, drawn } = scene();
    const order: string[] = [];
    handle.reflections = {
      add: () => () => {},
      forMinimap: () => {
        order.push(`on, ${drawn.length} drawn`);
        return () => order.push(`off, ${drawn.length} drawn`);
      },
    };
    renderMinimap(handle);
    expect(order).toEqual(["on, 0 drawn", "off, 1 drawn"]);
  });
});
