// @vitest-environment happy-dom
/**
 * Choosing a piece of the map with Cut a tile (issue #6447). The camera is set up as in
 * `useTileEditing.dom.test.tsx`: straight down at a 1024 by 1024 map whose middle is the
 * middle of a 100 pixel canvas.
 */
import { act, cleanup, renderHook } from "@testing-library/react";
import * as THREE from "three";
import { afterEach, expect, it, vi } from "vitest";

import type { MapScene3D } from "@/lib/mapScene";
import type { CutMap } from "../../tileCut";
import { useTileCut } from "./useTileCut";

const WORLD = 1024;
const SCALE = 0.01;
const SIZE = 100;
const MAP = { name: "Lush" } as CutMap;

function scene() {
  const dom = document.createElement("canvas");
  document.body.appendChild(dom);
  dom.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: SIZE, height: SIZE }) as DOMRect;
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
  camera.up.set(0, 0, -1);
  camera.position.set(0, 10, 0);
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  const controls = { enabled: true };
  const handle = {
    renderer: { domElement: dom },
    camera,
    controls,
    scale: SCALE,
    render: vi.fn(),
  } as unknown as MapScene3D;
  return { dom, handle, controls };
}

/** The pixel where a map position lies, from the camera set up above. */
const pixel = (elmos: number) =>
  SIZE / 2 +
  ((elmos - WORLD / 2) * SCALE * (SIZE / 2)) / (10 * Math.tan(Math.PI / 8));

function mount({ can = true } = {}) {
  const { dom, handle, controls } = scene();
  const refresh = vi.fn(async () => {});
  const hook = renderHook(
    ({ active }: { active: boolean }) =>
      useTileCut({
        handle,
        active,
        worldWidth: WORLD,
        worldHeight: WORLD,
        groundAt: null,
        mapNow: can ? () => MAP : null,
        refresh,
      }),
    { initialProps: { active: true } },
  );
  const cut = () => hook.result.current.cut;
  const send = (type: string, [x, z]: [number, number]) => {
    const event = new PointerEvent(type, {
      clientX: pixel(x),
      clientY: pixel(z),
      button: 0,
      pointerId: 1,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      dom.dispatchEvent(event);
    });
  };
  const drag = (from: [number, number], to: [number, number]) => {
    send("pointerdown", from);
    send("pointermove", to);
    send("pointerup", to);
  };
  const line = () => {
    const [one] = hook.result.current.outline;
    return one && [one.x, one.z, one.size.sizeX, one.size.sizeZ];
  };
  return { ...hook, controls, refresh, cut, send, drag, line };
}

const pressEscape = () => {
  const event = new KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
    cancelable: true,
  });
  const seen = vi.fn();
  // The page's own listener.
  window.addEventListener("keydown", seen);
  act(() => {
    document.body.dispatchEvent(event);
  });
  window.removeEventListener("keydown", seen);
  return { reachedPage: seen.mock.calls.length > 0 };
};

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

it("chooses the squares from corner to corner, and holds the camera while it does", () => {
  const { cut, send, line, controls } = mount();
  act(() => cut().setOn(true));
  send("pointermove", [300, 300]);
  expect(line()).toEqual([256, 256, 128, 128]);
  send("pointerdown", [600, 600]);
  expect(controls.enabled).toBe(false);
  send("pointermove", [300, 200]);
  expect(line()).toEqual([256, 128, 384, 512]);
  expect(cut().piece).toBeNull();
  send("pointerup", [300, 200]);
  expect(controls.enabled).toBe(true);
  expect(cut().piece).toEqual({
    area: { x: 256, z: 128, sizeX: 384, sizeZ: 512 },
    map: MAP,
  });
  // The line stays while the drawer is open, and the pointer no longer moves it.
  send("pointermove", [900, 900]);
  expect(line()).toEqual([256, 128, 384, 512]);
});

it("chooses nothing on a click, and nothing while it is off", () => {
  const { cut, drag } = mount();
  drag([200, 200], [600, 600]);
  expect(cut().piece).toBeNull();
  act(() => cut().setOn(true));
  drag([200, 200], [200, 200]);
  expect(cut().piece).toBeNull();
});

it("lets go of a drag on Escape, then of itself, then leaves the key to the page", () => {
  const { cut, send, controls } = mount();
  act(() => cut().setOn(true));
  send("pointerdown", [200, 200]);
  send("pointermove", [600, 600]);
  expect(pressEscape().reachedPage).toBe(false);
  expect(controls.enabled).toBe(true);
  send("pointerup", [600, 600]);
  expect(cut()).toMatchObject({ on: true, piece: null });
  expect(pressEscape().reachedPage).toBe(false);
  expect(cut().on).toBe(false);
  expect(pressEscape().reachedPage).toBe(true);
});

it("is put down with the Tiles tool, and is not on when that is picked again", () => {
  const { cut, drag, rerender, line } = mount();
  act(() => cut().setOn(true));
  drag([200, 200], [600, 600]);
  expect(cut().piece).not.toBeNull();
  rerender({ active: false });
  rerender({ active: true });
  expect(cut()).toMatchObject({ on: false, piece: null });
  expect(line()).toBeUndefined();
});

it("reads the sets again before it says which one has the new tile", async () => {
  const { cut, drag, refresh } = mount();
  act(() => cut().setOn(true));
  drag([200, 200], [600, 600]);
  await act(() => cut().saved("mine"));
  expect(refresh).toHaveBeenCalledOnce();
  expect(cut()).toMatchObject({
    on: false,
    piece: null,
    last: { set: "mine" },
  });
});

it("cannot be turned on for a map with no ground to cut", () => {
  const { cut, drag } = mount({ can: false });
  act(() => cut().setOn(true));
  expect(cut()).toMatchObject({ can: false, on: false });
  drag([200, 200], [600, 600]);
  expect(cut().piece).toBeNull();
});
