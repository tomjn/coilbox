// @vitest-environment happy-dom
/** What the 3D view draws of the selected ramp or path (issue #7356). */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { MapScene3D } from "@/lib/mapScene";
import { emptyMapDoc, type Ramp } from "../../mapDoc";
import type { LandformLayer } from "./landformLayer";
import {
  type PlacedLandformsOptions,
  usePlacedLandforms,
} from "./usePlacedLandforms";

const m = vi.hoisted(() => ({ draw: vi.fn() }));
vi.mock("./landformLayer", () => ({
  createLandformLayer: () => ({ draw: m.draw, dispose: () => {} }),
}));
beforeEach(() => m.draw.mockReset());
afterEach(cleanup);

const RAMP: Ramp = {
  ...{ id: "a", kind: "ramp", width: 160, side: 0, runIn: 0, runOut: 0 },
  from: { x: 440, z: 512, height: 0 },
  to: { x: 600, z: 512, height: 0 },
};
/** The ramp that is drawn now. */
const drawn = () =>
  (m.draw.mock.lastCall as Parameters<LandformLayer["draw"]>)[0];

it("is that of the preview of Make symmetric while there is one", () => {
  const opts = {
    ...{ handle: {} as MapScene3D, active: true, folder: "/m" },
    ...{ worldWidth: 1024, worldHeight: 1024, symmetry: "eastWest" },
    ...{ doc: { ...emptyMapDoc(), landforms: [RAMP] }, change: vi.fn() },
    ...{ heights: null, live: { get: () => null }, shown: null },
    ...{ dragLandforms: vi.fn(), focusOn: vi.fn() },
    ...{ materials: { pictures: new Map(), whyNot: null }, order: [] },
  } as unknown as PlacedLandformsOptions;
  const { result, rerender } = renderHook(
    (given: PlacedLandformsOptions) => usePlacedLandforms(given),
    { initialProps: opts },
  );
  act(() => result.current.select("a"));
  expect(drawn()).toEqual(RAMP);
  rerender({ ...opts, shown: { doc: emptyMapDoc(), heights: null } });
  expect(drawn()).toBeNull();
  // A drag that is given up.
  act(() => result.current.preview(null));
  expect(drawn()).toBeNull();
  rerender(opts);
  expect(drawn()).toEqual(RAMP);
});
