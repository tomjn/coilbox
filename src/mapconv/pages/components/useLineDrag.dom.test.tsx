// @vitest-environment happy-dom
/**
 * Turning a mirror line by its ends (issue #7372). The layer, the rays and the camera are the
 * real ones. Only the renderer is missing.
 */

import { renderHook } from "@testing-library/react";
import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MapScene3D } from "@/lib/mapScene";
import { worldToScene } from "@/placement/scene";
import { axisOf, type Line, type Symmetry } from "../../symmetry";
import { useStartPositionDrag } from "./useStartPositionDrag";
import type { StartPos } from "./useStartPositionMarkers";
import { useSymmetryLayer } from "./useSymmetryLayer";

const SCALE = 0.01;
const SIZE = 1000;
const WIDTH = 4096;
const HEIGHT = 2048;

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
  camera.position.set(0, 45, 30);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  handle = {
    scene,
    renderer: { domElement: dom },
    camera,
    controls: { enabled: true },
    scale: SCALE,
    render: () => scene.updateMatrixWorld(true),
  } as unknown as MapScene3D;
});

afterEach(() => {
  document.body.innerHTML = "";
});

const GROUND = 100;

/** The pixel where a place is drawn. */
function pixel(at: StartPos, up = GROUND) {
  const { x, z } = worldToScene(at, WIDTH, HEIGHT, SCALE);
  const p = new THREE.Vector3(x, up * SCALE, z).project(handle.camera);
  return { x: ((p.x + 1) / 2) * SIZE, y: ((1 - p.y) / 2) * SIZE };
}
/** The ends of a line, the one at its angle first. */
const ends = (line: Symmetry) => axisOf(line, WIDTH, HEIGHT).lines[0];

function pointer(type: string, at: { x: number; y: number }) {
  dom.dispatchEvent(
    new PointerEvent(type, {
      ...{ clientX: at.x, clientY: at.y, button: 0, pointerId: 1 },
      ...{ bubbles: true, cancelable: true },
    }),
  );
}

const NO_STARTS: StartPos[] = [];

function setup(symmetry: Symmetry, starts = NO_STARTS) {
  const onTurn = vi.fn<(line: Line) => void>();
  const props = {
    ...{ handle, worldWidth: WIDTH, worldHeight: HEIGHT, symmetry, starts },
    groundAt: () => GROUND,
    onMove: () => {},
    onTurn: onTurn as typeof onTurn | undefined,
  };
  const view = renderHook(
    (p) => {
      useStartPositionDrag(p);
      useSymmetryLayer(p);
    },
    { initialProps: props },
  );
  handle.scene.updateMatrixWorld(true);
  return { ...view, props, onTurn };
}

/** Where the handles are drawn, in elmos. */
function handles() {
  const found: StartPos[] = [];
  handle.scene.traverse(({ name, position }) => {
    if (name === "symmetry-handle")
      found.push({ x: position.x + WIDTH / 2, z: position.z + HEIGHT / 2 });
  });
  return found;
}
const expectAt = (line: Symmetry) =>
  handles().forEach(({ x, z }, n) => {
    expect(x).toBeCloseTo(ends(line)[n].x, 3);
    expect(z).toBeCloseTo(ends(line)[n].z, 3);
  });

describe("the handles", () => {
  it("are at both ends of a line that can be turned, and of no other kind", () => {
    const { rerender, props } = setup("line30");
    expect(handles()).toHaveLength(2);
    expectAt("line30");
    rerender({ ...props, onTurn: undefined });
    expect(handles()).toEqual([]);
    for (const symmetry of ["eastWest", "ring5", "none"] as const) {
      rerender({ ...props, symmetry });
      expect(handles()).toEqual([]);
    }
  });
});

describe("a drag of a line's end", () => {
  it.each([
    [0, 60],
    [0, 150],
    [1, 75],
  ])("turns the line, by end %i to %i degrees", (end, to) => {
    const { onTurn } = setup("line30");
    const from = pixel(ends("line30")[end]);
    pointer("pointerdown", from);
    expect(handle.controls.enabled).toBe(false);
    pointer("pointermove", { x: from.x + 20, y: from.y + 20 });
    // The line has two ends, so the pointer can be at either.
    const drop = pixel(ends(`line${to}`)[end]);
    pointer("pointermove", drop);
    expect(dom.style.cursor).toBe("grabbing");
    expectAt(`line${to}`);
    expect(onTurn).not.toHaveBeenCalled();
    pointer("pointerup", drop);
    expect(onTurn.mock.calls).toEqual([[`line${to}`]]);
    expect(handle.controls.enabled).toBe(true);
  });

  it("begins where the handle is, wherever on it the press was", () => {
    const { onTurn } = setup("line30");
    const at = pixel(ends("line30")[0]);
    const press = { x: at.x + 8, y: at.y - 6 };
    pointer("pointerdown", press);
    pointer("pointermove", { x: press.x + 60, y: press.y });
    pointer("pointermove", press);
    pointer("pointerup", press);
    expect(onTurn).not.toHaveBeenCalled();
    expectAt("line30");
  });

  it("is a click until the pointer has moved", () => {
    const { onTurn } = setup("line22.5");
    const at = pixel(ends("line22.5")[0]);
    pointer("pointerdown", at);
    pointer("pointermove", { x: at.x + 2, y: at.y - 3 });
    pointer("pointerup", { x: at.x + 2, y: at.y - 3 });
    expect(onTurn).not.toHaveBeenCalled();
    expectAt("line22.5");
  });

  it.each([
    [
      "Escape",
      () =>
        document.body.dispatchEvent(
          new KeyboardEvent("keydown", {
            ...{ key: "Escape", bubbles: true, cancelable: true },
          }),
        ),
    ],
    ["the system", () => pointer("pointercancel", { x: 0, y: 0 })],
  ])("is given up by %s, and the line goes back", (_, giveUp) => {
    const { onTurn } = setup("line30");
    const page = vi.fn();
    window.addEventListener("keydown", page);
    pointer("pointerdown", pixel(ends("line30")[0]));
    const to = pixel(ends("line80")[0]);
    pointer("pointermove", to);
    expectAt("line80");
    giveUp();
    expectAt("line30");
    // The page leaves the full screen view and the tool on Escape.
    expect(page).not.toHaveBeenCalled();
    pointer("pointermove", to);
    pointer("pointerup", to);
    window.removeEventListener("keydown", page);
    expect(onTurn).not.toHaveBeenCalled();
    expectAt("line30");
    expect(handle.controls.enabled).toBe(true);
  });

  it("ends when an undo brings another symmetry", () => {
    const { onTurn, rerender, props } = setup("line30");
    pointer("pointerdown", pixel(ends("line30")[0]));
    const to = pixel(ends("line80")[0]);
    pointer("pointermove", to);
    rerender({ ...props, symmetry: "line10" });
    pointer("pointermove", to);
    pointer("pointerup", to);
    expect(onTurn).not.toHaveBeenCalled();
    expectAt("line10");
    expect(handle.controls.enabled).toBe(true);
  });

  it("leaves the press to a start position's marker on the same spot", () => {
    const [end] = ends("line30");
    const { onTurn } = setup("line30", [end]);
    const at = pixel(end);
    pointer("pointerdown", at);
    pointer("pointermove", { x: at.x + 50, y: at.y + 50 });
    expectAt("line30");
    pointer("pointerup", { x: at.x + 50, y: at.y + 50 });
    // The other end is free.
    const other = pixel(ends("line30")[1]);
    pointer("pointermove", other);
    expect(dom.style.cursor).toBe("grab");
    pointer("pointermove", { x: SIZE / 2, y: SIZE / 2 });
    expect(dom.style.cursor).toBe("");
    expect(onTurn).not.toHaveBeenCalled();
  });
});
