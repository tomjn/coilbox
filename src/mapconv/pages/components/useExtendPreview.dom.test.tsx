// @vitest-environment happy-dom
/** The copies of a map and the view on them while its size is typed (issue #6675). */
import { cleanup, renderHook } from "@testing-library/react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MapScene3D } from "@/lib/mapScene";
import type { Extension } from "../../bindings";
import { addedUnits } from "../../extendSides";
import type { MapPoint } from "../../mapDoc";
import { COPIES_NAME, WATER_NAME } from "../../minimapRender";
import { useExtendPreview } from "./useExtendPreview";
import { useNewMapView } from "./useNewMapView";

afterEach(cleanup);

const SIDE = 1024;
const SCALE = 100 / SIDE;
const SIZE = { width: SIDE, height: SIDE };

function stage() {
  const scene = new THREE.Scene();
  const geometry = new THREE.PlaneGeometry(100, 100);
  const terrain = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial());
  const water = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial());
  water.name = WATER_NAME;
  scene.add(terrain, water);
  const camera = new THREE.PerspectiveCamera(45, 1.4, 0.5, 10000);
  camera.position.set(0, 70, 100);
  camera.lookAt(0, 0, 0);
  const controls = new OrbitControls(camera, document.createElement("canvas"));
  controls.maxDistance = 300;
  const handle = {
    ...{ scene, terrain, camera, controls, scale: SCALE },
    renderer: { getSize: (to: THREE.Vector2) => to.set(1, 1) },
    render: vi.fn(),
    cover: vi.fn(),
  } as unknown as MapScene3D;
  return { handle, scene, terrain, water, camera, controls };
}

const slope = ({ x }: MapPoint) => x / 32;
const east = (way: "mirrored" | "turned" | "repeated", gap = 0): Extension => ({
  across: { side: "east", way, gap },
  down: null,
});

describe("the copies on the stage", () => {
  const draw = (handle: MapScene3D, first: Extension | null) =>
    renderHook(
      ({ extension }) =>
        useExtendPreview({
          ...{ handle, worldWidth: SIDE, worldHeight: SIDE },
          ...{ extension, groundAt: slope },
        }),
      { initialProps: { extension: first } },
    );

  it("are the terrain again, turned over, and go when there is no copy", () => {
    const { handle, scene, terrain, water } = stage();
    const hook = draw(handle, {
      ...east("mirrored"),
      down: { side: "north", way: "turned", gap: 0 },
    });
    const again =
      scene
        .getObjectByName(COPIES_NAME)
        ?.children.filter(
          (child) =>
            child instanceof THREE.Mesh && child.geometry === terrain.geometry,
        ) ?? [];
    expect(
      again.map(({ position, scale }) => [
        ...[position.x, position.z],
        ...[scale.x, scale.z],
      ]),
    ).toEqual([
      [100, 0, -1, 1],
      [0, -100, -1, -1],
      [100, -100, 1, -1],
    ]);
    expect(water.children).toHaveLength(3);
    expect(handle.cover).toHaveBeenLastCalledWith({
      ...{ x: 50, z: -50 },
      ...{ width: 200, depth: 200 },
    });
    hook.rerender({ extension: null });
    expect(scene.children).toEqual([terrain, water]);
    expect(water.children).toEqual([]);
    expect(handle.cover).toHaveBeenLastCalledWith(null);
  });

  it("have the fine grid of the terrain at its place in each copy", () => {
    const { handle, scene, terrain } = stage();
    const mesh = new THREE.Mesh<
      THREE.BufferGeometry,
      THREE.MeshStandardMaterial
    >(new THREE.PlaneGeometry(1, 1), terrain.material);
    handle.fineGrid = { mesh } as MapScene3D["fineGrid"];
    draw(handle, east("mirrored"));
    const copies = scene.getObjectByName(COPIES_NAME) as THREE.Group;
    const [ground, fine] = copies.children as THREE.Mesh[];
    expect(fine.geometry).toBe(mesh.geometry);
    expect(fine.matrix).toEqual(ground.matrix);
    expect([fine.position.x, fine.scale.x]).toEqual([100, -1]);
  });

  it("have ground in the gap that goes from one edge to the other", () => {
    const { handle, scene } = stage();
    expect(draw(handle, east("repeated", 2)).result.current).toBe(0);
    const copies = scene.getObjectByName(COPIES_NAME);
    const gap = copies?.children.at(-1) as THREE.Mesh;
    gap.geometry.computeBoundingBox();
    const { min, max } = gap.geometry.boundingBox as THREE.Box3;
    expect([min.x, max.x]).toEqual([50, 150]);
    expect(min.y).toBeCloseTo(0);
    expect(max.y).toBeCloseTo(32 * SCALE);
  });

  it("count the places where an edge steps", () => {
    const { handle } = stage();
    const hook = draw(handle, east("repeated"));
    expect(hook.result.current).toBe(8);
    hook.rerender({ extension: east("mirrored") });
    expect(hook.result.current).toBe(0);
  });
});

describe("the view while a size is typed", () => {
  const outlineOf = (extension: Extension) => ({
    added: addedUnits(extension, SIZE),
    heights: { west: null, east: null, north: null, south: null },
    extension,
  });
  type Props = {
    outline: ReturnType<typeof outlineOf> | null;
    cleared: boolean;
    groundAt?: (at: MapPoint) => number;
    handle?: MapScene3D;
  };
  const watch = (first: MapScene3D) =>
    renderHook(
      ({ groundAt = slope, handle = first, ...props }: Props) =>
        useNewMapView({
          ...{ handle, worldWidth: SIDE, worldHeight: SIDE },
          ...{ groundAt, ...props },
        }),
      { initialProps: { outline: null, cleared: true } as Props },
    );
  const at = ({ x, y, z }: THREE.Vector3) => [x, y, z];

  it("moves to show the new map, and goes back when the size is cleared", () => {
    const { handle, camera, controls } = stage();
    const hook = watch(handle);
    const own = at(camera.position);
    hook.rerender({ outline: outlineOf(east("mirrored", 4)), cleared: false });
    expect(camera.position.x).toBeGreaterThan(50);
    expect(controls.target.x).toBeCloseTo(150, 0);
    // Text that does not read yet.
    const fitted = at(camera.position);
    hook.rerender({ outline: null, cleared: false });
    expect(at(camera.position)).toEqual(fitted);
    hook.rerender({ outline: null, cleared: true });
    at(camera.position).forEach((value, n) => {
      expect(value).toBeCloseTo(own[n]);
    });
    expect(at(controls.target)).toEqual([0, 0, 0]);
    expect(controls.maxDistance).toBe(300);
  });

  it("leaves a view that the author has moved since, and gives that one back", () => {
    const { handle, camera, controls } = stage();
    const hook = watch(handle);
    const wide = { outline: outlineOf(east("mirrored", 4)), cleared: false };
    hook.rerender(wide);
    camera.position.set(100, 30, 40);
    controls.target.set(100, 0, 0);
    camera.lookAt(controls.target);
    camera.updateMatrixWorld();
    hook.rerender({ outline: null, cleared: true });
    expect(at(camera.position)).toEqual([100, 30, 40]);
    expect(controls.maxDistance).toBe(300);
    // One moved between two numbers comes back too.
    hook.rerender(wide);
    camera.position.set(100, 40, 30);
    camera.lookAt(controls.target);
    camera.updateMatrixWorld();
    const wider = outlineOf(east("mirrored", 8));
    const { x, z } = controls.target;
    hook.rerender({ outline: wider, cleared: false });
    expect(camera.position.y).toBeGreaterThan(100);
    hook.rerender({ outline: null, cleared: true });
    expect(camera.position.y).toBeCloseTo(40);
    expect(controls.target.x).toBeCloseTo(x);
    expect(controls.target.z).toBeCloseTo(z);
  });

  it("goes back in a new scene of the same map, which has the view of the last", () => {
    const { handle, camera, controls } = stage();
    const hook = watch(handle);
    const own = at(camera.position);
    const outline = outlineOf(east("mirrored", 4));
    hook.rerender({ outline, cleared: false });
    const next = stage();
    next.camera.position.copy(camera.position);
    next.controls.target.copy(controls.target);
    next.controls.maxDistance = controls.maxDistance;
    hook.rerender({ outline, cleared: false, handle: next.handle });
    hook.rerender({ outline: null, cleared: true, handle: next.handle });
    at(next.camera.position).forEach((value, n) => {
      expect(value).toBeCloseTo(own[n]);
    });
    expect(next.controls.maxDistance).toBe(300);
  });

  it("stays where it is when it shows all of the new map", () => {
    const { handle, camera } = stage();
    const hook = watch(handle);
    camera.position.multiplyScalar(4);
    camera.updateMatrixWorld();
    const own = at(camera.position);
    const outline = outlineOf(east("mirrored"));
    hook.rerender({ outline, cleared: false });
    expect(at(camera.position)).toEqual(own);
  });

  it("does not follow the author or an edit of the ground", () => {
    const { handle, camera } = stage();
    const hook = watch(handle);
    const outline = outlineOf(east("mirrored"));
    hook.rerender({ outline, cleared: false });
    camera.position.set(0, 20, 20);
    const flat = () => 0;
    hook.rerender({ outline, cleared: false, groundAt: flat });
    expect(at(camera.position)).toEqual([0, 20, 20]);
  });
});
