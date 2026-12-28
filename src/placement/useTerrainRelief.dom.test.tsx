// @vitest-environment happy-dom
/**
 * When the blueprint editor's ground eases to its new height and when it is
 * drawn there at once (issue #6855).
 */

import { cleanup, renderHook } from "@testing-library/react";
import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TerrainStep } from "@/blueprint/model";
import type { MapScene3D } from "@/lib/mapScene";
import { GRID_RELIEF } from "./ground";
import { drawRelief, easeRelief } from "./reliefSurface";
import { flatSource } from "./terrainRelief";
import { useTerrainRelief } from "./useTerrainRelief";

const layer = { draw: () => {}, follow: () => {}, dispose: () => {} };
vi.mock("./terrainLayer", async (original) => ({
  ...(await original<typeof import("./terrainLayer")>()),
  createTerrainLayer: () => layer,
}));
vi.mock("./reliefSurface", async (original) => {
  const real = await original<typeof import("./reliefSurface")>();
  return {
    ...real,
    drawRelief: vi.fn(real.drawRelief),
    easeRelief: vi.fn(real.easeRelief),
  };
});

const SIDE = 65;
const FLOOR = (0 - GRID_RELIEF.min) / (GRID_RELIEF.max - GRID_RELIEF.min);
const SOURCE = flatSource(SIDE, SIDE);
const PLACEMENT = { at: { x: 256, z: 256 }, quarters: 0 } as const;

beforeEach(() => {
  vi.mocked(drawRelief).mockClear();
  vi.mocked(easeRelief).mockClear();
});
afterEach(cleanup);

/** A scene whose ground is at the floor, as the editor's grid builds it. */
function scene() {
  const data = new Float32Array(SIDE * SIDE).fill(FLOOR);
  const displacementMap = new THREE.DataTexture(
    data,
    SIDE,
    SIDE,
    THREE.RedFormat,
    THREE.FloatType,
  );
  const handle = {
    terrain: { material: new THREE.MeshStandardMaterial({ displacementMap }) },
    render: () => {},
  } as unknown as MapScene3D;
  /** The height drawn at a map position, in elmos. */
  const heightAt = (x: number, z: number) => {
    const row = SIDE - 1 - Math.round(z / 8);
    return (
      data[row * SIDE + Math.round(x / 8)] *
        (GRID_RELIEF.max - GRID_RELIEF.min) +
      GRID_RELIEF.min
    );
  };
  return { handle, heightAt };
}

const wall = (z: number, before = 0): TerrainStep => ({
  kind: "raise",
  shape: "wall",
  points: [
    { x: -64, z },
    { x: 64, z },
  ],
  height: 60,
  before,
});

const NONE: TerrainStep[] = [];
const ONE = [wall(-128)];
const TWO = [...ONE, wall(128)];

type Props = {
  steps: TerrainStep[];
  watching: boolean;
  reduceMotion?: boolean;
};

function show(first: Props) {
  const { handle, heightAt } = scene();
  const view = renderHook(
    ({ steps, watching, reduceMotion = false }: Props) =>
      useTerrainRelief({
        handle,
        source: SOURCE,
        range: GRID_RELIEF,
        steps,
        placement: PLACEMENT,
        footprints: [],
        enabled: true,
        selected: null,
        watching,
        reduceMotion,
      }),
    { initialProps: first },
  );
  return { ...view, heightAt };
}

describe("the ground while a build order is watched", () => {
  it("eases to its new height when the next step is reached", () => {
    const { rerender } = show({ steps: ONE, watching: true });
    expect(easeRelief).not.toHaveBeenCalled();
    rerender({ steps: TWO, watching: true });
    expect(easeRelief).toHaveBeenCalledTimes(1);
  });

  it("changes at once with Reduce motion on", () => {
    const { rerender, heightAt } = show({
      steps: ONE,
      watching: true,
      reduceMotion: true,
    });
    rerender({ steps: TWO, watching: true, reduceMotion: true });
    expect(easeRelief).not.toHaveBeenCalled();
    expect(heightAt(256, 384)).toBeCloseTo(60, 3);
  });

  it("is bare at once when the watching starts", () => {
    const { rerender, heightAt } = show({ steps: TWO, watching: false });
    expect(heightAt(256, 384)).toBeCloseTo(60, 3);
    rerender({ steps: NONE, watching: true });
    expect(easeRelief).not.toHaveBeenCalled();
    expect(heightAt(256, 384)).toBeCloseTo(0, 3);
  });

  it("is finished at once when the watching stops", () => {
    const { rerender, heightAt } = show({ steps: ONE, watching: true });
    rerender({ steps: TWO, watching: false });
    expect(easeRelief).not.toHaveBeenCalled();
    expect(heightAt(256, 384)).toBeCloseTo(60, 3);
  });

  it("holds every step it is given, wherever that is in the build order", () => {
    const late = [wall(0, 3)];
    const { result, heightAt } = show({ steps: late, watching: true });
    expect(heightAt(256, 256)).toBeCloseTo(60, 3);
    expect(result.current.results).toHaveLength(1);
  });
});

describe("the ground while a layout is edited", () => {
  it("changes at once", () => {
    const { rerender, heightAt } = show({ steps: ONE, watching: false });
    rerender({ steps: TWO, watching: false });
    expect(easeRelief).not.toHaveBeenCalled();
    expect(heightAt(256, 384)).toBeCloseTo(60, 3);
  });
});
