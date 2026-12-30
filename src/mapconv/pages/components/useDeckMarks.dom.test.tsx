// @vitest-environment happy-dom
/** The line round decks that tanks cannot reach, on the 3D view (issue #7467). */
import { renderHook } from "@testing-library/react";
import * as THREE from "three";
import { expect, it, vi } from "vitest";
import type { MapScene3D } from "@/lib/mapScene";
import { heightsOf } from "../../playability";
import { useDeckMarks } from "./useDeckMarks";

const ground = heightsOf(
  { words: new Uint16Array(65 * 65).fill(65535), width: 65, height: 65 },
  0,
  100,
);
const EDGES = [
  [
    { x: 128, z: 128 },
    { x: 256, z: 128 },
  ],
];

it("is there while the preview is, and goes with it", () => {
  const scene = new THREE.Scene();
  const render = vi.fn();
  const handle = {
    ...{ scene, scale: 0.5, render },
  } as unknown as MapScene3D;
  const props = {
    ...{ handle, worldWidth: 512, worldHeight: 512, edges: EDGES },
    heights: ground as typeof ground | null,
  };
  const hook = renderHook((all: typeof props) => useDeckMarks(all), {
    initialProps: props,
  });
  const line = () => scene.getObjectByName("deck-marks");
  expect(line()).toBeDefined();
  const { min, max } = new THREE.Box3().setFromObject(line() as THREE.Object3D);
  // On the ground at 100, a little over it. The middle of the map is at 0.
  expect(min.x).toBeCloseTo((128 - 256) * 0.5, 3);
  expect(max.x).toBeCloseTo(0, 3);
  expect(min.y).toBeCloseTo(108 * 0.5, 3);
  render.mockClear();
  hook.rerender({ ...props, heights: null });
  expect(line()).toBeUndefined();
  expect(render).toHaveBeenCalled();
  hook.rerender(props);
  expect(line()).toBeDefined();
  hook.rerender({ ...props, edges: [] });
  expect(line()).toBeUndefined();
  hook.rerender(props);
  expect(line()).toBeDefined();
  hook.unmount();
  expect(line()).toBeUndefined();
});
