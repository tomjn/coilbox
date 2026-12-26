// @vitest-environment happy-dom
/**
 * The scatter brush's gestures on the 3D view (issue #6084): a drag sweeps one
 * stroke and commits it once on release, Shift makes it a removing one, and a
 * press something else took starts none. The Tauri MCP sends no pointer events,
 * so this is where the drag is checked.
 *
 * The camera and the rays are real three.js, looking straight down at a 1024 by
 * 1024 map, so the centre of a 100 pixel canvas is (512, 512). Only the renderer
 * is a stand-in.
 */
import { renderHook } from "@testing-library/react";
import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { MapScene3D } from "@/lib/mapScene";
import { type Stroke, scatterStroke } from "../../scatter";
import { type ScatterBrush, useScatterBrush } from "./useScatterBrush";

const WORLD = 1024;
const SIZE = 100;

function scene3d() {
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
  const scene = new THREE.Scene();
  const handle = {
    renderer: { domElement: dom, getSize: (v: THREE.Vector2) => v.set(1, 1) },
    camera,
    controls,
    scene,
    scale: 0.01,
    render: vi.fn(),
  } as unknown as MapScene3D;
  return { dom, handle, controls, scene };
}

function pointer(type: string, x: number, y: number, shiftKey = false) {
  return new PointerEvent(type, {
    clientX: x,
    clientY: y,
    button: 0,
    pointerId: 1,
    shiftKey,
    bubbles: true,
    cancelable: true,
  });
}

function mount(change: Partial<ScatterBrush> = {}) {
  const s = scene3d();
  const strokes: Stroke[] = [];
  const begin = vi.fn((erase: boolean) => {
    const stroke = scatterStroke(
      erase ? [{ name: "pine", x: 512, z: 512, rot: 0 }] : [],
      {
        seed: 3,
        erase,
        settings: {
          types: ["pine"],
          radius: 100,
          spacing: 40,
          maxSlope: null,
          keepDry: false,
          metalDistance: 0,
          startDistance: 0,
        },
        ground: { heights: null, metal: [], starts: [] },
        mirror: {
          symmetry: "none",
          worldWidth: WORLD,
          worldHeight: WORLD,
          on: false,
        },
      },
    );
    strokes.push(stroke);
    return stroke;
  });
  const commit = vi.fn();
  const props: ScatterBrush = {
    handle: s.handle,
    active: true,
    worldWidth: WORLD,
    worldHeight: WORLD,
    groundAt: null,
    radius: 100,
    begin,
    commit,
    ...change,
  };
  const rendered = renderHook((p: ScatterBrush) => useScatterBrush(p), {
    initialProps: props,
  });
  const hook = { ...rendered, props };
  const overlay = () => s.scene.getObjectByName("map-scatter-brush");
  return { ...s, hook, strokes, begin, commit, overlay };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("a drag with the brush", () => {
  it("sweeps one stroke and commits it once, on release", () => {
    const { dom, controls, begin, commit, strokes, overlay } = mount();
    dom.dispatchEvent(pointer("pointerdown", 30, 50));
    expect(controls.enabled).toBe(false);
    dom.dispatchEvent(pointer("pointermove", 50, 50));
    dom.dispatchEvent(pointer("pointermove", 70, 50));
    expect(commit).not.toHaveBeenCalled();
    // The circle that adds and the one that takes away, and the dots for what the drag
    // will add.
    expect(overlay()?.children).toHaveLength(3);
    dom.dispatchEvent(pointer("pointerup", 70, 50));
    expect(begin).toHaveBeenCalledTimes(1);
    expect(begin).toHaveBeenCalledWith(false);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledWith(strokes[0]);
    const xs = strokes[0].added.map((f) => f.x);
    expect(Math.min(...xs)).toBeLessThan(300);
    expect(Math.max(...xs)).toBeGreaterThan(700);
    expect(controls.enabled).toBe(true);
    expect(overlay()?.children).toHaveLength(2);
  });

  it("removes when Shift is held", () => {
    const { dom, begin, commit, strokes, overlay } = mount();
    const [adds, removes] = overlay()?.children ?? [];
    dom.dispatchEvent(pointer("pointermove", 50, 50));
    expect([adds.visible, removes.visible]).toEqual([true, false]);
    dom.dispatchEvent(pointer("pointerdown", 50, 50, true));
    expect([adds.visible, removes.visible]).toEqual([false, true]);
    dom.dispatchEvent(pointer("pointerup", 50, 50));
    expect(begin).toHaveBeenCalledWith(true);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(strokes[0].removed.size).toBe(1);
  });

  it("starts no stroke when another handler took the press", () => {
    const { dom, controls, begin, commit } = mount();
    dom.addEventListener("pointerdown", (e) => e.preventDefault(), {
      capture: true,
    });
    // As a start position's drag does, ahead of the brush's own listeners.
    dom.dispatchEvent(pointer("pointerdown", 50, 50));
    dom.dispatchEvent(pointer("pointerup", 50, 50));
    expect(begin).not.toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();
    expect(controls.enabled).toBe(true);
  });

  // A start position's drag is registered before the brush and holds the camera.
  it("leaves the camera with a handler that took the press first", () => {
    const { dom, controls, begin, hook } = mount({ active: false });
    dom.addEventListener(
      "pointerdown",
      (e) => {
        e.preventDefault();
        controls.enabled = false;
      },
      { capture: true },
    );
    hook.rerender({ ...hook.props, active: true });
    dom.dispatchEvent(pointer("pointerdown", 50, 50));
    expect(begin).not.toHaveBeenCalled();
    expect(controls.enabled).toBe(false);
  });

  it("commits nothing when the drag is cancelled", () => {
    const { dom, controls, commit } = mount();
    dom.dispatchEvent(pointer("pointerdown", 50, 50));
    dom.dispatchEvent(pointer("pointercancel", 50, 50));
    dom.dispatchEvent(pointer("pointerup", 50, 50));
    expect(commit).not.toHaveBeenCalled();
    expect(controls.enabled).toBe(true);
  });

  it("drops the stroke under way when it is asked to, and says so", () => {
    const { dom, controls, commit, hook } = mount();
    dom.dispatchEvent(pointer("pointerdown", 30, 50));
    dom.dispatchEvent(pointer("pointermove", 50, 50));
    expect(hook.result.current()).toBe(true);
    dom.dispatchEvent(pointer("pointerup", 50, 50));
    expect(commit).not.toHaveBeenCalled();
    expect(controls.enabled).toBe(true);
    expect(hook.result.current()).toBe(false);
  });

  it("shows the circle under the pointer, and takes it away with the tool", () => {
    const { dom, begin, overlay, hook } = mount();
    const ring = () => overlay()?.children[0];
    expect(ring()?.visible).toBe(false);
    dom.dispatchEvent(pointer("pointermove", 50, 50));
    expect(ring()?.visible).toBe(true);
    expect(begin).not.toHaveBeenCalled();
    dom.dispatchEvent(pointer("pointerleave", 50, 50));
    expect(ring()?.visible).toBe(false);
    hook.unmount();
    expect(overlay()).toBeUndefined();
  });

  it("is not heard when off", () => {
    const { dom, begin, overlay } = mount({ active: false });
    dom.dispatchEvent(pointer("pointerdown", 50, 50));
    dom.dispatchEvent(pointer("pointerup", 50, 50));
    expect(begin).not.toHaveBeenCalled();
    expect(overlay()).toBeUndefined();
  });
});
