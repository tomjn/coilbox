// @vitest-environment happy-dom
/**
 * A click on the ground with a hand that is not steady, with the camera's own controls (issue
 * #7357). It is for the place that was pressed, and the view does not turn under it.
 */
import { cleanup, renderHook } from "@testing-library/react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { MapScene3D } from "@/lib/mapScene";
import type { MapPoint } from "../../mapDoc";
import { snapToCell } from "../../metalEdits";
import { heightsOf } from "../../playability";
import { pointer, SCALE, WORLD } from "./gestures.testhelper";
import { pointerOnGround } from "./groundCast";
import type { PointLayer } from "./pointLayer";
import { type BoxEditing, useBoxEditing } from "./useBoxEditing";
import { type PathEditing, usePathEditing } from "./usePathEditing";
import { type PointEditing, usePointEditing } from "./usePointEditing";

const SIZE = 500;
const PRESS = { x: 200, y: 260 };
const heights = heightsOf(
  { words: new Uint16Array(129 * 129).fill(32768), width: 129, height: 129 },
  -100,
  100,
);

/** A camera that looks down at a slant, which a drag turns as it does in the app. */
function view() {
  const dom = document.createElement("canvas");
  document.body.appendChild(dom);
  Object.defineProperty(dom, "clientHeight", { value: SIZE });
  dom.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: SIZE, height: SIZE }) as DOMRect;
  dom.setPointerCapture = () => {};
  dom.releasePointerCapture = () => {};
  dom.hasPointerCapture = () => false;
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
  camera.position.set(0, 10, 6);
  const controls = new OrbitControls(camera, dom);
  controls.update();
  camera.updateMatrixWorld(true);
  const handle = {
    ...{ renderer: { domElement: dom }, camera, controls, scale: SCALE },
    render: () => {},
  } as unknown as MapScene3D;
  return { dom, camera, controls, handle };
}

const onMap = { active: true, worldWidth: WORLD, worldHeight: WORLD };
const TOOLS: Record<
  string,
  (handle: MapScene3D, put: (at: MapPoint) => void) => void
> = {
  Path: (handle, onAdd) =>
    usePathEditing({
      ...{ handle, ...onMap, heights, paths: [], selected: null },
      ...{ adding: true, last: null, onAdd, onHang: vi.fn() },
    } as unknown as PathEditing),
  Points: (handle, onPlace) =>
    usePointEditing({
      ...{ handle, ...onMap, groundAt: () => 0, points: [], selected: null },
      ...{ layer: { discs: () => [] } as unknown as PointLayer },
      ...{ canPlace: true, onPlace },
    } as unknown as PointEditing),
  "Start boxes": (handle, onDraftCorner) =>
    useBoxEditing({
      ...{ handle, ...onMap, groundAt: () => 0, boxes: [], selected: null },
      ...{ drawing: true, addingPoint: false, onDraftCorner },
      onPreview: vi.fn(),
      draft: [{ x: 900, z: 900 }],
    } as unknown as BoxEditing),
};

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe.each(Object.keys(TOOLS))("the %s tool", (name) => {
  function start() {
    const { dom, camera, controls, handle } = view();
    const put = vi.fn<(at: MapPoint) => void>();
    renderHook(() => TOOLS[name](handle, put));
    const pressed = pointerOnGround(
      ...[{ clientX: PRESS.x, clientY: PRESS.y }, handle],
      ...[new THREE.Raycaster(), WORLD, WORLD, () => 0],
    ) as MapPoint;
    const before = camera.position.clone();
    const send = (type: string, dx: number, dy: number) =>
      dom.dispatchEvent(pointer(type, PRESS.x + dx, PRESS.y + dy));
    const turned = () => camera.position.distanceTo(before);
    return { controls, put, pressed, send, turned };
  }

  it("puts a click that moves 4 pixels where it was pressed, in a view that stands still", () => {
    const { controls, put, pressed, send, turned } = start();
    send("pointerdown", 0, 0);
    send("pointermove", 2, 1);
    send("pointermove", 4, 0);
    expect(turned()).toBe(0);
    send("pointerup", 4, 0);
    const [at] = put.mock.lastCall ?? [];
    const cell = snapToCell(pressed, WORLD, WORLD);
    expect(at).toEqual(
      name === "Points"
        ? cell
        : {
            x: expect.closeTo(pressed.x, -0.3),
            z: expect.closeTo(pressed.z, -0.3),
          },
    );
    expect(controls.enabled).toBe(true);
  });

  it("turns the view with a drag that goes further, and puts nothing, also back where it began", () => {
    const { controls, put, send, turned } = start();
    send("pointerdown", 0, 0);
    send("pointermove", 4, 0);
    send("pointermove", 40, 0);
    expect(turned()).toBeGreaterThan(1);
    send("pointermove", 1, 0);
    send("pointerup", 1, 0);
    expect(put).not.toHaveBeenCalled();
    expect(controls.enabled).toBe(true);
  });

  it("gives the view back when the press is cancelled or given up", () => {
    const { controls, send } = start();
    send("pointerdown", 0, 0);
    send("pointercancel", 0, 0);
    expect(controls.enabled).toBe(true);
  });
});
