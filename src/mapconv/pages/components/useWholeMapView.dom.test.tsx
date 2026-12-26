// @vitest-environment happy-dom
/** The view that a map opens with (issue #6700). */
import { act, cleanup, renderHook } from "@testing-library/react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapScene3D } from "@/lib/mapScene";
import type { MapPoint } from "../../mapDoc";
import { seesAll } from "./fitView";
import { groundPlaces } from "./mapView";
import { useWholeMapView } from "./useWholeMapView";

const SIDE = 1024;
const SCALE = 100 / SIDE;
const hills = ({ x }: MapPoint) => x / 4;

const resized = new Set<() => void>();
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private heard: () => void) {}
      observe() {
        resized.add(this.heard);
      }
      disconnect() {
        resized.delete(this.heard);
      }
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stage(aspect: number, planeDepth = 100) {
  const camera = new THREE.PerspectiveCamera(45, aspect, 0.5, 10000);
  camera.position.set(0, 70, 100);
  const canvas = document.createElement("canvas");
  const controls = new OrbitControls(camera, canvas);
  controls.maxDistance = 300;
  controls.update();
  const handle = {
    ...{ camera, controls, scale: SCALE, renderer: { domElement: canvas } },
    ...{ planeWidth: 100, planeDepth },
    render: vi.fn(),
  } as unknown as MapScene3D;
  return { handle, camera, controls };
}

const { points } = groundPlaces(
  { x: 0, z: 0 },
  { x: SIDE, z: SIDE },
  { width: SIDE, height: SIDE },
  SCALE,
  hills,
);

type Ground = ((at: MapPoint) => number) | null;
type Props = { groundAt: Ground; handle?: MapScene3D | null };
const open = (first: MapScene3D, firstGround: Ground = hills) =>
  renderHook(
    ({ groundAt, handle = first }: Props) =>
      useWholeMapView({
        ...{ handle, worldWidth: SIDE, worldHeight: SIDE, groundAt },
      }),
    { initialProps: { groundAt: firstGround } as Props },
  );

function resize(camera: THREE.PerspectiveCamera, aspect: number) {
  camera.aspect = aspect;
  camera.updateProjectionMatrix();
  act(() => {
    for (const heard of resized) heard();
  });
}

describe("the view that a map opens with", () => {
  it.each([0.4, 1, 1.4])("has all of the map in it at %d", (aspect) => {
    const { handle, camera } = stage(aspect);
    expect(seesAll(camera, points)).toBe(false);
    open(handle);
    expect(seesAll(camera, points)).toBe(true);
  });

  it("stays where it is when that sees the map", () => {
    const { handle, camera } = stage(3);
    expect(seesAll(camera, points)).toBe(true);
    open(handle);
    expect(camera.position.toArray()).toEqual([0, 70, 100]);
  });

  it("waits for the ground, and does not follow an edit of it", () => {
    const { handle, camera } = stage(1);
    const hook = open(handle, null);
    expect(camera.position.toArray()).toEqual([0, 70, 100]);
    hook.rerender({ groundAt: hills });
    expect(seesAll(camera, points)).toBe(true);
    const at = camera.position.toArray();
    hook.rerender({ groundAt: (place) => hills(place) * 4 });
    expect(camera.position.toArray()).toEqual(at);
  });

  it("keeps the map in it when the stage changes size, and comes back", () => {
    const { handle, camera } = stage(3);
    open(handle);
    resize(camera, 0.5);
    expect(seesAll(camera, points)).toBe(true);
    resize(camera, 3);
    expect(camera.position.z).toBeCloseTo(100, 6);
  });

  it("leaves a view alone that the author has moved", () => {
    const { handle, camera, controls } = stage(1.4);
    open(handle);
    camera.position.multiplyScalar(0.5);
    controls.update();
    const at = camera.position.toArray();
    resize(camera, 0.5);
    expect(camera.position.toArray()).toEqual(at);
  });

  it("does not move a view that was turned before the ground was there", () => {
    const { handle, camera, controls } = stage(1);
    const hook = open(handle, null);
    camera.position.set(60, 60, 60);
    controls.update();
    hook.rerender({ groundAt: hills });
    expect(camera.position.x).toBeCloseTo(60, 6);
  });

  it("goes over to a new scene of the same map when the author has moved it", () => {
    const { handle, camera, controls } = stage(1);
    const hook = open(handle);
    camera.position.set(20, 30, 40);
    controls.target.set(20, 0, 10);
    controls.maxDistance = 400;
    controls.update();
    const next = stage(1);
    // The old scene goes first, and the new one has no ground at once.
    hook.rerender({ groundAt: null, handle: null });
    hook.rerender({ groundAt: null, handle: next.handle });
    expect(next.camera.position.distanceTo(camera.position)).toBeCloseTo(0);
    expect(next.controls.target.toArray()).toEqual([20, 0, 10]);
    expect(next.controls.maxDistance).toBe(400);
    hook.rerender({ groundAt: hills, handle: next.handle });
    resize(next.camera, 0.5);
    expect(next.camera.position.distanceTo(camera.position)).toBeCloseTo(0);
  });

  it("still follows the size of the stage in a new scene when nobody has moved it", () => {
    const { handle } = stage(3);
    const hook = open(handle);
    const next = stage(3);
    hook.rerender({ groundAt: hills, handle: next.handle });
    expect(next.camera.position.z).toBeCloseTo(100, 6);
    resize(next.camera, 0.5);
    expect(seesAll(next.camera, points)).toBe(true);
    resize(next.camera, 3);
    expect(next.camera.position.z).toBeCloseTo(100, 6);
  });

  it("starts anew on a map of another size", () => {
    const { handle, camera, controls } = stage(3);
    const hook = open(handle);
    camera.position.set(20, 30, 40);
    controls.update();
    const next = stage(3, 50);
    hook.rerender({ groundAt: hills, handle: next.handle });
    expect(next.camera.position.toArray()).toEqual([0, 70, 100]);
  });
});
