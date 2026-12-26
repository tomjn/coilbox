// @vitest-environment happy-dom
/**
 * The scenario map's ground as bases with terrain steps come and go (issue
 * #6773), read out of the texture the scene is displaced by.
 */

import { cleanup, renderHook } from "@testing-library/react";
import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { MapScene3D } from "@/lib/mapScene";
import { decimateHeights } from "@/mapconv/heightGrid";
import type { HeightGrid } from "./terrain";
import type { ReliefLayout } from "./terrainRelief";
import { useBasesRelief } from "./useBasesRelief";

const layer = { draw: () => {}, dispose: () => {} };
vi.mock("./terrainLayer", async (original) => ({
  ...(await original<typeof import("./terrainLayer")>()),
  createTerrainLayer: () => layer,
}));

afterEach(cleanup);

const SIDE = 65;
const RANGE = { min: -100, max: 300 };
const NONE: ReliefLayout[] = [];

/** A map that slopes, starting from `floor`. */
const map = (floor: number): HeightGrid => ({
  width: SIDE,
  height: SIDE,
  words: Uint16Array.from(
    { length: SIDE * SIDE },
    (_, i) => floor + (i % SIDE) * 64,
  ),
});

const pictureOf = (grid: HeightGrid) => decimateHeights(grid, SIDE).data;

/** A scene with a map's own ground on it, as the preview builds one. */
function scene(grid: HeightGrid) {
  const data = pictureOf(grid);
  const material = new THREE.MeshStandardMaterial({
    displacementMap: new THREE.DataTexture(
      data,
      SIDE,
      SIDE,
      THREE.RedFormat,
      THREE.FloatType,
    ),
  });
  const handle = {
    terrain: { material },
    render: vi.fn(),
  } as unknown as MapScene3D;
  return { handle, data };
}

const wall = (x: number): ReliefLayout[] => [
  {
    steps: [
      {
        kind: "raise",
        shape: "wall",
        points: [
          { x: -32, z: 0 },
          { x: 32, z: 0 },
        ],
        height: 60,
        before: 0,
      },
    ],
    placement: { at: { x, z: 256 }, quarters: 0 },
    footprints: [],
  },
];

type Props = {
  handle: MapScene3D | null;
  grid: HeightGrid | null;
  layouts: ReliefLayout[];
};
const show = (initialProps: Props) =>
  renderHook((props: Props) => useBasesRelief({ ...props, range: RANGE }), {
    initialProps,
  });

/** The furthest any sample is from the map's own ground. */
const offBy = (data: Float32Array, grid: HeightGrid) => {
  const own = pictureOf(grid);
  return data.reduce((most, v, i) => Math.max(most, Math.abs(v - own[i])), 0);
};

describe("the ground under a scenario's bases", () => {
  it("is the map's own again once the last base with steps goes", () => {
    const grid = map(20000);
    const { handle, data } = scene(grid);
    const view = show({ handle, grid, layouts: wall(256) });
    expect(offBy(data, grid)).toBeGreaterThan(0.1);

    view.rerender({ handle, grid, layouts: NONE });
    expect(view.result.current.relief).toBeNull();
    expect(offBy(data, grid)).toBeLessThan(1e-6);
  });

  it("rises again where the base is put back", () => {
    const grid = map(20000);
    const { handle, data } = scene(grid);
    const view = show({ handle, grid, layouts: wall(256) });
    const raised = data.slice();
    view.rerender({ handle, grid, layouts: NONE });
    view.rerender({ handle, grid, layouts: wall(256) });
    expect(data).toEqual(raised);
  });

  it("leaves the ground alone when no base ever had steps", () => {
    const grid = map(20000);
    const { handle } = scene(grid);
    show({ handle, grid, layouts: NONE });
    expect(handle.render).not.toHaveBeenCalled();
  });

  it("stays the map's own when the heights arrive after the base has gone", () => {
    const grid = map(20000);
    const { handle, data } = scene(grid);
    const view = show({ handle, grid: null, layouts: wall(256) });
    view.rerender({ handle, grid: null, layouts: NONE });
    view.rerender({ handle, grid, layouts: NONE });
    expect(view.result.current.relief).toBeNull();
    expect(offBy(data, grid)).toBe(0);
  });

  /** One scene can be handed the next map's heights in place, when both maps
   *  are one size. */
  it("never puts the last map's ground on the next one", () => {
    const first = map(20000);
    const next = map(5000);
    const { handle, data } = scene(first);
    const view = show({ handle, grid: first, layouts: wall(256) });
    data.set(pictureOf(next));
    view.rerender({ handle, grid: next, layouts: NONE });
    expect(offBy(data, next)).toBe(0);
  });

  it("never puts the last map's ground on a scene handed over again", () => {
    const first = map(20000);
    const next = map(5000);
    const { handle, data } = scene(first);
    const view = show({ handle, grid: first, layouts: wall(256) });
    view.rerender({ handle: null, grid: null, layouts: wall(256) });
    data.set(pictureOf(next));
    view.rerender({ handle, grid: next, layouts: NONE });
    expect(offBy(data, next)).toBe(0);
  });
});
