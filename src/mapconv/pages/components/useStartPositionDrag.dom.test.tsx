// @vitest-environment happy-dom
/**
 * Presses and drags on the start markers (issue #6719). The markers, the rays and
 * the camera are the real ones, with the camera tilted as the page leaves it. Only
 * the renderer is missing.
 */

import { renderHook } from "@testing-library/react";
import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MapScene3D } from "@/lib/mapScene";
import { worldToScene } from "@/placement/scene";
import { useStartPositionDrag } from "./useStartPositionDrag";
import type { StartPos } from "./useStartPositionMarkers";

const WORLD = 4096;
const SCALE = 0.01;
const SIZE = 1000;
/** The middle of a marker's post and of its label, in elmos over the ground. */
const POST = 200;
const LABEL = 534;

const flat = () => 0;
/** Ground that rises to the east. */
const slope = (pos: StartPos) => pos.x / 8;
/** A wall south of the middle that hides what is behind it from the camera. */
const wall = (pos: StartPos) => (pos.z > 2400 && pos.z < 2700 ? 900 : 0);

let dom: HTMLCanvasElement;
let handle: MapScene3D;

beforeEach(() => {
  dom = document.createElement("canvas");
  document.body.appendChild(dom);
  dom.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: SIZE, height: SIZE }) as DOMRect;
  dom.setPointerCapture = () => {};
  dom.hasPointerCapture = () => false;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
  handle = {
    scene,
    renderer: { domElement: dom },
    camera,
    controls: { enabled: true },
    scale: SCALE,
    render: () => scene.updateMatrixWorld(true),
  } as unknown as MapScene3D;
  look(25, 45);
});

afterEach(() => {
  document.body.innerHTML = "";
});

/** Puts the camera this high and this far south, looking at the map's middle. */
function look(up: number, south: number) {
  handle.camera.position.set(0, up, south);
  handle.camera.lookAt(0, 0, 0);
  handle.camera.updateMatrixWorld(true);
}

/** The pixel where a point `up` elmos over a map position is drawn. */
function pixel(pos: StartPos, up: number) {
  const { x, z } = worldToScene(pos, WORLD, WORLD, SCALE);
  const at = new THREE.Vector3(x, up * SCALE, z).project(handle.camera);
  return { x: ((at.x + 1) / 2) * SIZE, y: ((1 - at.y) / 2) * SIZE };
}

function pointer(type: string, at: { x: number; y: number }) {
  dom.dispatchEvent(
    new PointerEvent(type, {
      clientX: at.x,
      clientY: at.y,
      button: 0,
      pointerId: 1,
      bubbles: true,
      cancelable: true,
    }),
  );
}

function setup(
  starts: (StartPos | null)[],
  groundAt: (pos: StartPos) => number = flat,
) {
  const onMove = vi.fn<(team: number, pos: StartPos) => void>();
  const props = {
    handle: handle as MapScene3D | null,
    starts,
    worldWidth: WORLD,
    worldHeight: WORLD,
    groundAt: groundAt as ((pos: StartPos) => number) | null,
    onMove,
  };
  const view = renderHook((p) => useStartPositionDrag(p), {
    initialProps: props,
  });
  return { ...view, props, onMove };
}

/** Where the marker drawn `index`th stands, in elmos. */
function standsAt(index = 0): StartPos {
  const root = handle.scene.getObjectByName("scenario-start-positions");
  const { x, z } = (root as THREE.Object3D).children[index].position;
  return { x: x / SCALE + WORLD / 2, z: z / SCALE + WORLD / 2 };
}

function expectNear(at: StartPos | undefined, to: StartPos) {
  expect(Math.abs((at?.x ?? Number.NaN) - to.x)).toBeLessThanOrEqual(2);
  expect(Math.abs((at?.z ?? Number.NaN) - to.z)).toBeLessThanOrEqual(2);
}

const START = { x: 2000, z: 2100 };

describe("a click on a marker", () => {
  it.each([
    ["label", LABEL],
    ["post", POST],
  ])("leaves the start where it is, on the %s", (_, up) => {
    const { onMove } = setup([null, START]);
    const at = pixel(START, up);
    pointer("pointerdown", at);
    expect(handle.controls.enabled).toBe(false);
    pointer("pointermove", { x: at.x + 2, y: at.y - 3 });
    expectNear(standsAt(), START);
    pointer("pointerup", { x: at.x + 2, y: at.y - 3 });
    expect(onMove).not.toHaveBeenCalled();
    expectNear(standsAt(), START);
    expect(handle.controls.enabled).toBe(true);
  });
});

describe("a drag of a marker", () => {
  it.each([
    ["label", LABEL],
    ["post", POST],
  ])("moves the start as far as the pointer moved, by the %s", (_, up) => {
    const { onMove } = setup([null, START]);
    const from = pixel(START, up);
    const to = { x: 2600, z: 1500 };
    const [a, b] = [pixel(START, 0), pixel(to, 0)];
    const drop = { x: from.x + b.x - a.x, y: from.y + b.y - a.y };
    pointer("pointerdown", from);
    pointer("pointermove", drop);
    expectNear(standsAt(), to);
    pointer("pointerup", drop);
    expect(onMove).toHaveBeenCalledTimes(1);
    expect(onMove.mock.calls[0][0]).toBe(1);
    expectNear(onMove.mock.calls[0][1], to);
  });

  it.each([
    ["on a slope", slope, START],
    ["behind a hill", wall, { x: 2000, z: 2300 }],
  ])("begins where the start is, %s", (_, ground, start) => {
    const { onMove } = setup([start], ground);
    const from = pixel(start, ground(start) + LABEL);
    const drop = { x: from.x + 6, y: from.y };
    pointer("pointerdown", from);
    pointer("pointermove", drop);
    pointer("pointerup", drop);
    expect(onMove).toHaveBeenCalledTimes(1);
    const [, to] = onMove.mock.calls[0];
    expect(Math.hypot(to.x - start.x, to.z - start.z)).toBeLessThan(60);
  });

  it("works by a label that stands against the sky", () => {
    look(4, 30);
    const start = { x: 2000, z: 900 };
    const { onMove } = setup([start]);
    const from = pixel(start, LABEL);
    const a = pixel(start, 0);
    const b = pixel({ x: 2300, z: 1200 }, 0);
    const drop = { x: from.x + b.x - a.x, y: from.y + b.y - a.y };
    pointer("pointerdown", from);
    pointer("pointermove", drop);
    pointer("pointerup", drop);
    expect(onMove).toHaveBeenCalledTimes(1);
    expectNear(onMove.mock.calls[0][1], { x: 2300, z: 1200 });
  });

  it("holds the start on the map", () => {
    const { onMove } = setup([START]);
    const from = pixel(START, LABEL);
    pointer("pointerdown", from);
    pointer("pointermove", { x: SIZE * 3, y: from.y });
    pointer("pointerup", { x: SIZE * 3, y: from.y });
    const [, to] = onMove.mock.calls[0];
    expect(to.x).toBe(WORLD);
    expect(to.z).toBeGreaterThanOrEqual(0);
    expect(to.z).toBeLessThanOrEqual(WORLD);
  });

  it("changes nothing when it ends where it began", () => {
    const { onMove } = setup([START]);
    const from = pixel(START, LABEL);
    pointer("pointerdown", from);
    pointer("pointermove", { x: from.x + 80, y: from.y });
    pointer("pointermove", from);
    pointer("pointerup", from);
    expect(onMove).not.toHaveBeenCalled();
    expectNear(standsAt(), START);
  });

  it("is given up when the system takes the pointer", () => {
    const { onMove } = setup([START]);
    const from = pixel(START, LABEL);
    pointer("pointerdown", from);
    pointer("pointermove", { x: from.x + 80, y: from.y });
    pointer("pointercancel", { x: 0, y: 0 });
    expect(onMove).not.toHaveBeenCalled();
    expectNear(standsAt(), START);
    expect(handle.controls.enabled).toBe(true);
  });
});

describe("a change while a marker is held", () => {
  const begin = () => {
    const view = setup([START, { x: 1000, z: 1000 }]);
    const from = pixel(START, LABEL);
    const drop = { x: from.x + 80, y: from.y };
    pointer("pointerdown", from);
    pointer("pointermove", drop);
    return { ...view, drop };
  };

  it("keeps the starts that an undo or another map brought", () => {
    const { rerender, props, onMove, drop } = begin();
    const undone = { x: 3000, z: 500 };
    rerender({ ...props, starts: [undone, { x: 1000, z: 1000 }] });
    pointer("pointermove", { x: drop.x + 10, y: drop.y });
    expectNear(standsAt(), undone);
    pointer("pointerup", drop);
    expect(onMove).not.toHaveBeenCalled();
    expectNear(standsAt(), undone);
    expect(handle.controls.enabled).toBe(true);
  });

  it("keeps the starts of a map that was given another size", () => {
    const { rerender, props, onMove, drop } = begin();
    rerender({ ...props, worldWidth: WORLD * 2 });
    pointer("pointermove", drop);
    pointer("pointerup", drop);
    expect(onMove).not.toHaveBeenCalled();
    expect(handle.controls.enabled).toBe(true);
  });

  it("goes on when the ground is read again", () => {
    const { rerender, props, onMove, drop } = begin();
    rerender({ ...props, groundAt: () => 0 });
    const further = { x: drop.x + 40, y: drop.y };
    pointer("pointermove", further);
    const held = standsAt();
    expect(held.x).toBeGreaterThan(START.x + 100);
    pointer("pointerup", further);
    expect(onMove).toHaveBeenCalledTimes(1);
    expectNear(onMove.mock.calls[0][1], held);
  });
});
