// @vitest-environment happy-dom
/**
 * The Patches tool's gestures on the 3D view (issue #6655). The camera and the rays are real
 * three.js, set up as in `useTileEditing.dom.test.tsx`: straight down at a 1024 by 1024 map
 * whose middle is the middle of a 100 pixel canvas.
 */
import { cleanup, renderHook } from "@testing-library/react";
import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MapScene3D } from "@/lib/mapScene";
import type { MapPatch } from "../../mapDoc";
import { type PatchEditing, usePatchEditing } from "./usePatchEditing";

const WORLD = 1024;
const SCALE = 0.01;
const SIZE = 100;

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

const pointer = (type: string, x: number, z: number) =>
  new PointerEvent(type, {
    clientX: pixel(x),
    clientY: pixel(z),
    button: 0,
    pointerId: 1,
    bubbles: true,
    cancelable: true,
  });

const patch = (id: string, x: number, z: number): MapPatch => ({
  id,
  name: id,
  picture: "p.png",
  x,
  z,
  sizeX: 200,
  sizeZ: 200,
  angle: 0,
  blend: 0,
});

const spies = () => ({
  onSelect: vi.fn<PatchEditing["onSelect"]>(),
  onDrag: vi.fn<PatchEditing["onDrag"]>(),
  onMove: vi.fn<PatchEditing["onMove"]>(),
  onTurn: vi.fn<PatchEditing["onTurn"]>(),
  onDelete: vi.fn<PatchEditing["onDelete"]>(),
  onEscape: vi.fn<PatchEditing["onEscape"]>(() => false),
});
let calls: ReturnType<typeof spies>;

function mount(opts: Partial<PatchEditing> = {}) {
  const s = scene();
  renderHook((props: PatchEditing) => usePatchEditing(props), {
    initialProps: {
      handle: s.handle,
      active: true,
      worldWidth: WORLD,
      worldHeight: WORLD,
      groundAt: null,
      patches: [patch("a", 300, 300), patch("b", 700, 300)],
      selected: null,
      ...calls,
      ...opts,
    },
  });
  return s;
}

const key = (name: string, target: EventTarget = window) => {
  const event = new KeyboardEvent("keydown", {
    key: name,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event;
};

beforeEach(() => {
  calls = spies();
});
afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("the pointer", () => {
  it("picks the patch it presses and moves it once, when it is let go", () => {
    const { dom, controls } = mount();
    dom.dispatchEvent(pointer("pointerdown", 300, 300));
    expect(calls.onSelect).toHaveBeenCalledWith("a");
    // The camera would turn with the drag.
    expect(controls.enabled).toBe(false);
    dom.dispatchEvent(pointer("pointermove", 400, 350));
    dom.dispatchEvent(pointer("pointermove", 500, 380));
    expect(calls.onDrag).toHaveBeenCalledTimes(2);
    expect(calls.onMove).not.toHaveBeenCalled();
    dom.dispatchEvent(pointer("pointerup", 500, 380));
    expect(calls.onDrag).toHaveBeenLastCalledWith("a", null);
    expect(calls.onMove).toHaveBeenCalledTimes(1);
    const [id, by] = calls.onMove.mock.calls[0];
    expect(id).toBe("a");
    expect(by.x).toBeCloseTo(200, 0);
    expect(by.z).toBeCloseTo(80, 0);
    expect(controls.enabled).toBe(true);
  });

  it("moves nothing for a click", () => {
    const { dom } = mount();
    dom.dispatchEvent(pointer("pointerdown", 300, 300));
    dom.dispatchEvent(pointer("pointerup", 300, 300));
    expect(calls.onSelect.mock.calls).toEqual([["a"]]);
    expect(calls.onMove).not.toHaveBeenCalled();
  });

  it("leaves a drag on bare ground to the camera, and lets go of a patch for a click", () => {
    const { dom, controls } = mount({ selected: "a" });
    dom.dispatchEvent(pointer("pointerdown", 300, 800));
    expect(controls.enabled).toBe(true);
    dom.dispatchEvent(pointer("pointermove", 500, 800));
    dom.dispatchEvent(pointer("pointerup", 500, 800));
    expect(calls.onSelect).not.toHaveBeenCalled();
    dom.dispatchEvent(pointer("pointerdown", 300, 800));
    dom.dispatchEvent(pointer("pointerup", 300, 800));
    expect(calls.onSelect.mock.calls).toEqual([[null]]);
  });

  it("drops a drag for Escape, and asks what the next one is for", () => {
    const { dom, controls } = mount();
    dom.dispatchEvent(pointer("pointerdown", 300, 300));
    dom.dispatchEvent(pointer("pointermove", 500, 380));
    expect(key("Escape").defaultPrevented).toBe(true);
    expect(calls.onDrag).toHaveBeenLastCalledWith("a", null);
    dom.dispatchEvent(pointer("pointerup", 500, 380));
    expect(calls.onMove).not.toHaveBeenCalled();
    expect(controls.enabled).toBe(true);
    expect(calls.onEscape).not.toHaveBeenCalled();
    calls.onEscape.mockReturnValueOnce(true);
    expect(key("Escape").defaultPrevented).toBe(true);
    expect(key("Escape").defaultPrevented).toBe(false);
  });

  it("does nothing while another tool is on", () => {
    const { dom } = mount({ active: false });
    dom.dispatchEvent(pointer("pointerdown", 300, 300));
    key("Delete");
    expect(calls.onSelect).not.toHaveBeenCalled();
    expect(calls.onDelete).not.toHaveBeenCalled();
  });
});

describe("the keys", () => {
  it("turn, move and delete the selected patch", () => {
    mount({ selected: "b" });
    key("[");
    key("]");
    // The first is clockwise, as for a tile and a feature.
    expect(calls.onTurn.mock.calls).toEqual([[15], [-15]]);
    key("ArrowLeft");
    expect(calls.onMove).toHaveBeenCalledWith("b", { x: -8, z: 0 });
    expect(key("Delete").defaultPrevented).toBe(true);
    expect(calls.onDelete).toHaveBeenCalledTimes(1);
  });

  it("do nothing with no patch selected, or in a field", () => {
    mount();
    for (const name of ["[", "Delete", "ArrowUp"]) key(name);
    cleanup();
    mount({ selected: "b" });
    const field = document.createElement("input");
    document.body.appendChild(field);
    for (const name of ["[", "Delete", "ArrowUp"]) key(name, field);
    expect(calls.onTurn).not.toHaveBeenCalled();
    expect(calls.onDelete).not.toHaveBeenCalled();
    expect(calls.onMove).not.toHaveBeenCalled();
  });
});
