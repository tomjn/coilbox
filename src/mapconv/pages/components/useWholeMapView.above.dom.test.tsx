// @vitest-environment happy-dom
/** The buttons that show the whole map and look from above (issue #7364). */
import { act, cleanup, renderHook } from "@testing-library/react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapScene3D } from "@/lib/mapScene";
import { seesAll } from "./fitView";
import { groundPlaces } from "./mapView";
import { useNewMapView } from "./useNewMapView";
import type { SizeOutline } from "./useSizeOutline";
import { useWholeMapView } from "./useWholeMapView";

const SIDE = 1024;
const SCALE = 100 / SIDE;
const flat = () => 0;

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
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function stage(aspect = 1.4, worldHeight = SIDE) {
  const camera = new THREE.PerspectiveCamera(45, aspect, 0.5, 10000);
  camera.position.set(0, 70, 100);
  const canvas = document.createElement("canvas");
  document.body.appendChild(canvas);
  Object.defineProperties(canvas, {
    clientWidth: { value: 1000 },
    clientHeight: { value: 1000 },
  });
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, 1000, 1000);
  canvas.setPointerCapture = () => {};
  canvas.releasePointerCapture = () => {};
  const controls = new OrbitControls(camera, canvas);
  controls.maxDistance = 300;
  controls.minDistance = 12;
  controls.maxPolarAngle = Math.PI * 0.49;
  controls.zoomToCursor = true;
  controls.mouseButtons = {
    LEFT: THREE.MOUSE.ROTATE,
    MIDDLE: THREE.MOUSE.PAN,
    RIGHT: THREE.MOUSE.PAN,
  };
  controls.update();
  const handle = {
    ...{ camera, controls, scale: SCALE, renderer: { domElement: canvas } },
    ...{ planeWidth: 100, planeDepth: worldHeight * SCALE },
    render: vi.fn(),
  } as unknown as MapScene3D;
  return { handle, camera, controls, canvas };
}

const mapPoints = (height = SIDE, east = 0) =>
  groundPlaces(
    { x: 0, z: 0 },
    { x: SIDE + east, z: height },
    { width: SIDE, height },
    SCALE,
    flat,
  ).points;

type Props = {
  handle: MapScene3D | null;
  worldHeight?: number;
  /** Map size units to add in the east. */
  east?: number;
};
const wider = new Map<number, SizeOutline>();
/** One outline for each size, as the page makes a new one only for a new size. */
function outlineOf(east: number): SizeOutline {
  const added = { west: 0, east, north: 0, south: 0 };
  const heights = { west: null, east: null, north: null, south: null };
  const made = wider.get(east) ?? { added, heights, extension: null };
  wider.set(east, made);
  return made;
}

/** The stage and the page's Map size together. */
const open = (handle: MapScene3D, worldHeight = SIDE) =>
  renderHook(
    (props: Props) => {
      const size = {
        worldWidth: SIDE,
        worldHeight: props.worldHeight ?? worldHeight,
      };
      const view = useWholeMapView({
        ...{ handle: props.handle, groundAt: flat, ...size },
      });
      useNewMapView({
        ...{ handle: props.handle, groundAt: flat, ...size },
        outline: props.east ? outlineOf(props.east) : null,
        cleared: !props.east,
      });
      return view;
    },
    { initialProps: { handle } as Props },
  );

const places = ({ handle }: { handle: MapScene3D }) => [
  ...handle.camera.position.toArray(),
  ...handle.controls.target.toArray(),
];
function expectSame(now: number[], then: number[]) {
  now.forEach((value, n) => {
    expect(value).toBeCloseTo(then[n], 6);
  });
}

function look(at: ReturnType<typeof stage>, position: number[], to: number[]) {
  at.camera.position.fromArray(position);
  at.controls.target.fromArray(to);
  at.controls.update();
}

function expectAbove({ camera, controls }: ReturnType<typeof stage>) {
  camera.updateMatrixWorld();
  const axis = (x: number, y: number, z: number) =>
    new THREE.Vector3(x, y, z).applyQuaternion(camera.quaternion);
  expect(axis(0, 0, -1).y).toBeCloseTo(-1, 6);
  // North is up in the picture, and east is right.
  expect(axis(0, 1, 0).z).toBeCloseTo(-1, 6);
  expect(axis(1, 0, 0).x).toBeCloseTo(1, 6);
  expect(camera.position.x).toBeCloseTo(controls.target.x, 2);
  expect(camera.position.z).toBeCloseTo(controls.target.z, 2);
}

function drag(
  canvas: HTMLCanvasElement,
  button: number,
  pointerType = "mouse",
  keys: PointerEventInit = {},
) {
  const send = (type: string, x: number, y: number) => {
    const event = new PointerEvent(type, {
      ...{ button, pointerType, pointerId: 1, bubbles: true },
      ...{ clientX: x, clientY: y, ...keys },
    });
    // What the controls read of a touch, which happy-dom leaves out.
    Object.defineProperties(event, {
      pageX: { value: x },
      pageY: { value: y },
    });
    canvas.dispatchEvent(event);
  };
  send("pointerdown", 500, 500);
  send("pointermove", 560, 540);
  send("pointermove", 620, 590);
  send("pointerup", 620, 590);
}

function resize(camera: THREE.PerspectiveCamera, aspect: number) {
  camera.aspect = aspect;
  camera.updateProjectionMatrix();
  act(() => {
    for (const heard of resized) heard();
  });
}

const OWN = [
  [20, 30, 40],
  [10, 0, 5],
];

describe("looking from above", () => {
  it("looks down at the same place from as far away, and goes back", () => {
    const on = stage();
    const { result } = open(on.handle);
    look(on, OWN[0], OWN[1]);
    const before = places(on);
    const away = on.camera.position.distanceTo(on.controls.target);
    act(() => result.current.toggleAbove());
    expect(result.current.above).toBe(true);
    expectAbove(on);
    expect(on.controls.target.toArray()).toEqual(OWN[1]);
    expect(on.camera.position.distanceTo(on.controls.target)).toBeCloseTo(away);
    act(() => result.current.toggleAbove());
    expect(result.current.above).toBe(false);
    expectSame(places(on), before);
  });

  it("goes back to that view when the map was moved from above", () => {
    const on = stage();
    const { result } = open(on.handle);
    look(on, OWN[0], OWN[1]);
    const before = places(on);
    act(() => result.current.toggleAbove());
    drag(on.canvas, 0);
    act(() => result.current.showWhole());
    act(() => result.current.toggleAbove());
    expectSame(places(on), before);
  });

  it("goes back to a view from further off than the camera usually goes", () => {
    // Long and in a narrow window, so that all of it is far off.
    const on = stage(0.3);
    const { result } = open(on.handle);
    const before = places(on);
    expect(on.camera.position.distanceTo(on.controls.target)).toBeGreaterThan(
      300,
    );
    act(() => result.current.toggleAbove());
    expect(seesAll(on.camera, mapPoints())).toBe(true);
    look(on, [0, 50, 0], [0, 0, 0]);
    act(() => result.current.toggleAbove());
    expectSame(places(on), before);
  });

  it("moves the map with a drag, with north staying up, also after a zoom", () => {
    const on = stage();
    const { result } = open(on.handle);
    act(() => result.current.toggleAbove());
    for (const [button, kind] of [
      [0, "mouse"],
      [1, "mouse"],
      [2, "mouse"],
      [0, "touch"],
    ] as const) {
      const { x, z } = on.controls.target;
      drag(on.canvas, button, kind);
      // The ground follows the pointer, right and down.
      expect(on.controls.target.x).toBeLessThan(x - 1);
      expect(on.controls.target.z).toBeLessThan(z - 1);
      expectAbove(on);
      const near = on.camera.position.distanceTo(on.controls.target);
      const wheel = new WheelEvent("wheel", { deltaY: -120 });
      Object.defineProperties(wheel, {
        clientX: { value: 700 },
        clientY: { value: 200 },
      });
      on.canvas.dispatchEvent(wheel);
      expect(on.camera.position.distanceTo(on.controls.target)).toBeLessThan(
        near,
      );
      expectAbove(on);
    }
  });

  it("does not tilt with a key held", () => {
    const on = stage();
    const { result } = open(on.handle);
    act(() => result.current.toggleAbove());
    drag(on.canvas, 2, "mouse", { shiftKey: true });
    expectAbove(on);
  });

  it("turns with a drag again once it is off", () => {
    const on = stage();
    const { result } = open(on.handle);
    act(() => result.current.toggleAbove());
    act(() => result.current.toggleAbove());
    for (const kind of ["mouse", "touch"]) {
      const at = on.camera.position.clone();
      const to = on.controls.target.clone();
      drag(on.canvas, 0, kind);
      expect(on.controls.target.distanceTo(to)).toBeCloseTo(0);
      expect(on.camera.position.distanceTo(at)).toBeGreaterThan(1);
    }
  });

  it("leaves a drag to a tool that has the controls off", () => {
    const on = stage();
    const { result } = open(on.handle);
    act(() => result.current.toggleAbove());
    const before = places(on);
    on.controls.enabled = false;
    drag(on.canvas, 0);
    expectSame(places(on), before);
  });

  it("stays above when the page moves the view to a spot", () => {
    const on = stage();
    const { result } = open(on.handle);
    act(() => result.current.toggleAbove());
    // As Show on a problem does.
    look(on, [30, 40, 50], [30, 0, 10]);
    expectAbove(on);
    expectSame(on.controls.target.toArray(), [30, 0, 10]);
  });

  it("goes over to a new scene of the same map, with the way back", () => {
    const on = stage();
    const hook = open(on.handle);
    look(on, OWN[0], OWN[1]);
    const before = places(on);
    act(() => hook.result.current.toggleAbove());
    const next = stage();
    hook.rerender({ handle: null });
    hook.rerender({ handle: next.handle });
    expect(hook.result.current.above).toBe(true);
    expectAbove(next);
    expectSame(places(next), places(on));
    drag(next.canvas, 0);
    expectAbove(next);
    act(() => hook.result.current.toggleAbove());
    expectSame(places(next), before);
  });

  it("is off on a map of another size", () => {
    const on = stage();
    const hook = open(on.handle);
    act(() => hook.result.current.toggleAbove());
    const next = stage(3, SIDE / 2);
    hook.rerender({ handle: next.handle, worldHeight: SIDE / 2 });
    expect(hook.result.current.above).toBe(false);
    expect(next.camera.position.toArray()).toEqual([0, 70, 100]);
  });
});

describe("showing the whole map", () => {
  it.each([
    [1.4, SIDE],
    [0.5, SIDE],
    [1.4, SIDE * 4],
    [1.4, SIDE / 4],
  ])("has all of it in view at %d with a map %d long", (aspect, height) => {
    for (const above of [false, true]) {
      const on = stage(aspect, height);
      const { result } = open(on.handle, height);
      const first = places(on);
      if (above) act(() => result.current.toggleAbove());
      look(on, [20, 15, 20], [20, 0, 10]);
      expect(seesAll(on.camera, mapPoints(height))).toBe(false);
      act(() => result.current.showWhole());
      expect(seesAll(on.camera, mapPoints(height))).toBe(true);
      if (above) expectAbove(on);
      else expectSame(places(on), first);
      // It follows the window again, until the author moves it.
      resize(on.camera, 0.3);
      expect(seesAll(on.camera, mapPoints(height))).toBe(true);
      look(on, [20, 15, 20], [20, 0, 10]);
      const own = places(on);
      resize(on.camera, 0.6);
      expectSame(places(on), own);
    }
  });

  it("keeps the whole map in view when the view is turned and turned back", () => {
    const on = stage(3);
    const { result } = open(on.handle);
    act(() => result.current.toggleAbove());
    expect(seesAll(on.camera, mapPoints())).toBe(true);
    resize(on.camera, 0.4);
    expect(seesAll(on.camera, mapPoints())).toBe(true);
    act(() => result.current.toggleAbove());
    expect(seesAll(on.camera, mapPoints())).toBe(true);
    resize(on.camera, 0.3);
    expect(seesAll(on.camera, mapPoints())).toBe(true);
  });
});

describe("with the preview of Map size", () => {
  const EAST = 4;
  const all = mapPoints(SIDE, EAST * 512);

  it("gives a view from above back, and the slanted one after it", () => {
    const on = stage();
    const hook = open(on.handle);
    look(on, OWN[0], OWN[1]);
    const slanted = places(on);
    act(() => hook.result.current.toggleAbove());
    const above = places(on);
    hook.rerender({ handle: on.handle, east: EAST });
    expect(seesAll(on.camera, all)).toBe(true);
    expectAbove(on);
    hook.rerender({ handle: on.handle });
    expectSame(places(on), above);
    act(() => hook.result.current.toggleAbove());
    expectSame(places(on), slanted);
  });

  it("keeps the new map in view when the view is turned", () => {
    const on = stage();
    const hook = open(on.handle);
    look(on, OWN[0], OWN[1]);
    const slanted = places(on);
    hook.rerender({ handle: on.handle, east: EAST });
    const preview = places(on);
    act(() => hook.result.current.toggleAbove());
    expectAbove(on);
    expect(seesAll(on.camera, all)).toBe(true);
    act(() => hook.result.current.toggleAbove());
    expectSame(places(on), preview);
    act(() => hook.result.current.toggleAbove());
    hook.rerender({ handle: on.handle });
    expectAbove(on);
    expect(on.controls.target.toArray()).toEqual(OWN[1]);
    act(() => hook.result.current.toggleAbove());
    expectSame(places(on), slanted);
  });

  it("gives back the whole map when that was asked for during it", () => {
    const on = stage();
    const hook = open(on.handle);
    const whole = places(on);
    look(on, OWN[0], OWN[1]);
    hook.rerender({ handle: on.handle, east: EAST });
    act(() => hook.result.current.showWhole());
    expect(seesAll(on.camera, all)).toBe(true);
    hook.rerender({ handle: on.handle });
    expectSame(places(on), whole);
  });
});
