// @vitest-environment happy-dom
/**
 * Pointing at and clicking units on the replay's 3D view (#5740). The real
 * dots layer draws the fixture track's units for a camera above the map, and a
 * click lands where its own projection puts a unit.
 */
import { cleanup, renderHook } from "@testing-library/react";
import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { MapScene3D } from "@/lib/mapScene";
import { fieldFromGrid } from "@/placement/terrain";
import { createReplayClock } from "./replayMapView/clock";
import { collectScene, createMapScene } from "./replayMapView/scene";
import { testTrack } from "./replayMapView/testTrack";
import {
  createUnitDotsLayer,
  type DotGround,
  projectToCanvas,
  writeDotPositions,
} from "./replayMapView/unitDots3d";
import { useUnitPicking3d } from "./useUnitPicking3d";

const SIZE = 400;

const ground: DotGround = {
  field: fieldFromGrid({ width: 2, height: 2, words: new Uint16Array(4) }),
  worldWidth: 1000,
  worldHeight: 1000,
  minHeight: 0,
  maxHeight: 100,
};

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

/** A view looking straight down on the map, on a canvas `SIZE` pixels square
 *  at the page's top left corner. */
function topView(): MapScene3D {
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
  camera.position.set(0, 20, 0);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const canvas = document.createElement("canvas");
  Object.defineProperty(canvas, "clientWidth", { value: SIZE });
  Object.defineProperty(canvas, "clientHeight", { value: SIZE });
  canvas.getBoundingClientRect = () => new DOMRect(0, 0, SIZE, SIZE);
  document.body.appendChild(canvas);
  return {
    scene: new THREE.Scene(),
    camera,
    controls: new THREE.EventDispatcher(),
    renderer: { domElement: canvas },
    render: () => {},
    scale: 0.01,
  } as unknown as MapScene3D;
}

async function setup() {
  const track = testTrack();
  await track.seek(0);
  const view = topView();
  const frames: (() => void)[] = [];
  const layer = createUnitDotsLayer({
    view,
    track: track.handle,
    clock: createReplayClock(0),
    teams: new Map(),
    ground,
    env: {
      requestFrame: (callback) => frames.push(callback),
      cancelFrame: () => {},
    },
  });
  layer.drawNow();
  // Where the layer's one unit at frame 0 is on the canvas.
  const scene = createMapScene();
  collectScene(track.handle, 0, scene, false, false);
  expect(scene.units).toBe(1);
  const positions = new Float32Array(3);
  writeDotPositions(scene, ground, view.scale, positions);
  const at = { x: 0, y: 0, reach: 0 };
  const [x, y, z] = positions;
  projectToCanvas(view.camera, x, y, z, SIZE, SIZE, at);
  const onPoint = vi.fn();
  const onChoose = vi.fn();
  renderHook(() => useUnitPicking3d(view, layer, onPoint, onChoose));
  return {
    view,
    unit: { x: at.x, y: at.y, serial: scene.unitSerial[0] },
    onPoint,
    onChoose,
  };
}

function pointer(
  view: MapScene3D,
  type: string,
  x: number,
  y: number,
  init: PointerEventInit = {},
) {
  view.renderer.domElement.dispatchEvent(
    new PointerEvent(type, {
      clientX: x,
      clientY: y,
      button: 0,
      pointerId: 1,
      bubbles: true,
      ...init,
    }),
  );
}

describe("picking units on the 3D view", () => {
  it("chooses the unit a click lands on", async () => {
    const { view, unit, onChoose } = await setup();
    pointer(view, "pointerdown", unit.x + 1, unit.y);
    pointer(view, "pointerup", unit.x + 1, unit.y);
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose.mock.calls[0][0]).toMatchObject({ serial: unit.serial });
  });

  it("clears the choice on a click on empty ground", async () => {
    const { view, unit, onChoose } = await setup();
    const x = unit.x > SIZE / 2 ? 10 : SIZE - 10;
    pointer(view, "pointerdown", x, unit.y);
    pointer(view, "pointerup", x, unit.y);
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenCalledWith(null);
  });

  it("neither chooses nor clears on a drag that orbits the camera", async () => {
    const { view, unit, onChoose } = await setup();
    pointer(view, "pointerdown", unit.x, unit.y);
    view.controls.dispatchEvent({ type: "change" });
    pointer(view, "pointerup", unit.x, unit.y);
    const x = unit.x > SIZE / 2 ? 10 : SIZE - 10;
    pointer(view, "pointerdown", x, unit.y);
    view.controls.dispatchEvent({ type: "change" });
    pointer(view, "pointerup", x, unit.y);
    expect(onChoose).not.toHaveBeenCalled();
  });

  it("leaves a Shift press and other buttons alone", async () => {
    const { view, unit, onChoose } = await setup();
    pointer(view, "pointerdown", unit.x, unit.y, { shiftKey: true });
    pointer(view, "pointerup", unit.x, unit.y, { shiftKey: true });
    pointer(view, "pointerdown", unit.x, unit.y, { button: 2 });
    pointer(view, "pointerup", unit.x, unit.y, { button: 2 });
    expect(onChoose).not.toHaveBeenCalled();
  });

  it("names the unit the pointer is on, and none off it", async () => {
    const { view, unit, onPoint } = await setup();
    pointer(view, "pointermove", unit.x, unit.y);
    expect(onPoint).toHaveBeenLastCalledWith(
      expect.objectContaining({ serial: unit.serial }),
    );
    pointer(view, "pointermove", unit.x + 20, unit.y);
    expect(onPoint).toHaveBeenLastCalledWith(null);
    pointer(view, "pointerleave", unit.x, unit.y);
    expect(onPoint).toHaveBeenLastCalledWith(null);
  });
});
