// @vitest-environment happy-dom
/**
 * The outline over a blueprint's step while the ground under it rises or sinks
 * in Watch it go up (issue #7112).
 */

import { cleanup, renderHook } from "@testing-library/react";
import * as THREE from "three";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { TerrainStep } from "@/blueprint/model";
import type { MapScene3D } from "@/lib/mapScene";
import { GRID_RELIEF } from "./ground";
import { EASE_MS } from "./reliefSurface";
import { flatSource } from "./terrainRelief";
import { useTerrainRelief } from "./useTerrainRelief";

const SIDE = 65;
const SCALE = 0.01;
const SOURCE = flatSource(SIDE, SIDE);
const PLACEMENT = { at: { x: 256, z: 256 }, quarters: 0 } as const;

let now = 0;
let frames: FrameRequestCallback[] = [];

beforeEach(() => {
  now = 1000;
  frames = [];
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) =>
    frames.push(run),
  );
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    frames[id - 1] = () => {};
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Let `ms` go by and draw the frame that is due. */
function wait(ms: number) {
  now += ms;
  const due = frames;
  frames = [];
  for (const run of due) run(now);
}

const step = (z: number, height: number): TerrainStep => ({
  kind: "raise",
  shape: "wall",
  points: [
    { x: -64, z },
    { x: 64, z },
  ],
  height,
  before: 0,
});
const FIRST = step(-128, 60);
const WALL = step(128, 60);
const TRENCH = step(128, -30);

type Props = {
  steps: TerrainStep[];
  selected?: number | null;
  reduceMotion?: boolean;
};

function watch(steps: TerrainStep[], reduceMotion = false) {
  const scene = new THREE.Scene();
  const displacementMap = new THREE.DataTexture(
    new Float32Array(SIDE * SIDE),
    SIDE,
    SIDE,
    THREE.RedFormat,
    THREE.FloatType,
  );
  const handle = {
    scene,
    scale: SCALE,
    terrain: { material: new THREE.MeshStandardMaterial({ displacementMap }) },
    render: () => {},
  } as unknown as MapScene3D;
  const view = renderHook(
    ({ steps, selected = null, reduceMotion = false }: Props) =>
      useTerrainRelief({
        handle,
        source: SOURCE,
        range: GRID_RELIEF,
        steps,
        placement: PLACEMENT,
        footprints: [],
        enabled: true,
        selected,
        watching: true,
        reduceMotion,
      }),
    { initialProps: { steps, reduceMotion } as Props },
  );
  /** The heights in elmos of the outline south of the middle, where the second
   *  step is, without the grid that lies on the ground. */
  const heights = () => {
    const out: number[] = [];
    scene.traverse((one) => {
      if (!(one instanceof THREE.Mesh || one instanceof THREE.LineSegments))
        return;
      if (one.material.color.getHex() === 0x00b3b3) return;
      const at = one.geometry.getAttribute("position");
      for (let i = 0; i < at.count; i++) {
        if (at.getZ(i) > 0.5) out.push(at.getY(i) / SCALE);
      }
    });
    return out;
  };
  return {
    rerender: view.rerender,
    top: () => Math.max(...heights()),
    bottom: () => Math.min(...heights()),
  };
}

it("rises with a wall", () => {
  const { rerender, top } = watch([FIRST]);
  rerender({ steps: [FIRST, WALL] });
  expect(top()).toBeCloseTo(0, 3);
  wait(EASE_MS / 2);
  expect(top()).toBeCloseTo(30, 3);
  wait(EASE_MS / 2);
  expect(top()).toBeCloseTo(60, 3);
});

it("sinks with a trench", () => {
  const { rerender, bottom } = watch([FIRST]);
  rerender({ steps: [FIRST, TRENCH] });
  expect(bottom()).toBeCloseTo(0, 3);
  wait(EASE_MS / 2);
  expect(bottom()).toBeCloseTo(-15, 3);
  wait(EASE_MS / 2);
  expect(bottom()).toBeCloseTo(-30, 3);
});

it("stays with the ground when it is drawn again part way", () => {
  const { rerender, top } = watch([FIRST]);
  const steps = [FIRST, WALL];
  rerender({ steps });
  wait(EASE_MS / 2);
  rerender({ steps, selected: 1 });
  expect(top()).toBeCloseTo(30, 3);
});

it("is at its full height at once with Reduce motion on", () => {
  const { rerender, top } = watch([FIRST], true);
  rerender({ steps: [FIRST, WALL], reduceMotion: true });
  expect(top()).toBeCloseTo(60, 3);
});
