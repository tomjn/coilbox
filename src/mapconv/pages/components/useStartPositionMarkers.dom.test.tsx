// @vitest-environment happy-dom

import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { MapScene3D } from "@/lib/mapScene";
import {
  type StartPos,
  useStartPositionMarkers,
} from "./useStartPositionMarkers";

const made = vi.hoisted(() => [] as FakeLayer[]);

interface FakeLayer {
  draw: ReturnType<typeof vi.fn>;
  dispose: ReturnType<typeof vi.fn>;
}

vi.mock("@/scenario/pages/components/startsLayer", () => ({
  createStartsLayer: () => {
    const layer: FakeLayer = { draw: vi.fn(), dispose: vi.fn() };
    made.push(layer);
    return layer;
  },
}));

const listen = vi.fn();
const handle = {
  render: vi.fn(),
  renderer: { domElement: { addEventListener: listen, style: {} } },
  controls: { enabled: true },
} as unknown as MapScene3D;

const starts: (StartPos | null)[] = [{ x: 100, z: 200 }, null, { x: 3, z: 4 }];
const flat = () => 0;

const draw = (
  initial: Partial<Parameters<typeof useStartPositionMarkers>[0]> = {},
) =>
  renderHook((p) => useStartPositionMarkers(p), {
    initialProps: {
      handle: handle as MapScene3D | null,
      starts,
      worldWidth: 512,
      worldHeight: 512,
      groundAt: null as ((pos: StartPos) => number) | null,
      ...initial,
    },
  });

beforeEach(() => {
  made.length = 0;
  vi.clearAllMocks();
});

describe("useStartPositionMarkers", () => {
  it("numbers each marker by its team and skips a team with no position", () => {
    draw();
    expect(made[0].draw).toHaveBeenLastCalledWith([
      { index: 0, pos: { x: 100, z: 200 }, spawn: null },
      { index: 2, pos: { x: 3, z: 4 }, spawn: null },
    ]);
  });

  it("leaves the pointer and the camera alone, so nothing can be dragged", () => {
    draw();
    expect(listen).not.toHaveBeenCalled();
    expect(handle.controls.enabled).toBe(true);
  });

  it("redraws when the ground arrives", () => {
    const view = draw();
    view.rerender({
      handle,
      starts,
      worldWidth: 512,
      worldHeight: 512,
      groundAt: flat,
    });
    expect(made).toHaveLength(1);
    expect(made[0].draw).toHaveBeenCalledTimes(2);
  });

  it("draws no marker for a map that sets no start positions", () => {
    draw({ starts: [] });
    expect(made[0].draw).toHaveBeenLastCalledWith([]);
  });

  it("draws nothing without a scene and disposes the layer with it", () => {
    draw({ handle: null });
    expect(made).toHaveLength(0);
    draw().unmount();
    expect(made[0].dispose).toHaveBeenCalledTimes(1);
  });
});
