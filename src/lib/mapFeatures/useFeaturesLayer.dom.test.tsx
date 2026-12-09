// @vitest-environment happy-dom

import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { MapScene3D } from "@/lib/mapScene";
import type { FeatureGround, MapFeatureSet } from "./featuresLayer";

const made = vi.hoisted(() => [] as FakeLayer[]);

interface FakeLayer {
  root: { visible: boolean };
  draw: ReturnType<typeof vi.fn>;
  setVisible: ReturnType<typeof vi.fn>;
  dispose: ReturnType<typeof vi.fn>;
}

vi.mock("./featuresLayer", () => ({
  createFeaturesLayer: () => {
    const layer: FakeLayer = {
      root: { visible: true },
      draw: vi.fn(() => Promise.resolve()),
      setVisible: vi.fn(),
      dispose: vi.fn(),
    };
    made.push(layer);
    return layer;
  },
}));

import { useFeaturesLayer } from "./useFeaturesLayer";

const handle = { render: vi.fn() } as unknown as MapScene3D;
const set: MapFeatureSet = { placed: [], types: new Map(), models: new Map() };
const ground: FeatureGround = {
  field: { width: 1, height: 1, samples: new Float32Array(1) },
  minHeight: 0,
  maxHeight: 1,
  worldWidth: 512,
  worldHeight: 512,
};

beforeEach(() => {
  made.length = 0;
});

describe("useFeaturesLayer", () => {
  it("draws nothing until the scene, the features and the ground are all there", () => {
    const view = renderHook((p) => useFeaturesLayer(p.h, p.s, p.g, true), {
      initialProps: {
        h: null as MapScene3D | null,
        s: null as MapFeatureSet | null,
        g: null as FeatureGround | null,
      },
    });
    expect(made).toHaveLength(0);
    view.rerender({ h: handle, s: set, g: null });
    expect(made).toHaveLength(0);
    view.rerender({ h: handle, s: set, g: ground });
    expect(made).toHaveLength(1);
    expect(made[0].draw).toHaveBeenCalledWith(set);
  });

  it("starts hidden when the preference says so, and shows without a rebuild", () => {
    const view = renderHook(
      (p) => useFeaturesLayer(handle, set, ground, p.on),
      {
        initialProps: { on: false },
      },
    );
    expect(made).toHaveLength(1);
    expect(made[0].root.visible).toBe(false);
    view.rerender({ on: true });
    expect(made).toHaveLength(1);
    expect(made[0].setVisible).toHaveBeenLastCalledWith(true);
  });

  it("disposes the layer when the scene goes", () => {
    const view = renderHook(() => useFeaturesLayer(handle, set, ground, true));
    view.unmount();
    expect(made[0].dispose).toHaveBeenCalledTimes(1);
  });
});
