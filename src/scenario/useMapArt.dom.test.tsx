// @vitest-environment happy-dom
/**
 * A scenario's map picture when the hub cannot be reached (issue #6255). The
 * hub's own request code runs here, against a `fetch` that fails, so this is
 * what a player offline sees rather than what a stub says.
 */

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("../content/config", () => ({
  THUMB_MINIMAP_MIP: 3,
  currentScan: async () => ({ maps: [], games: [], errors: [] }),
  loadUnitsyncMinimap: async () => ({}),
  primeThumbnails: async () => new Map(),
  useUnitsyncThumbnails: () => ({ thumbs: new Map() }),
}));
vi.mock("../play/config", () => ({
  usePreferredTarget: () => ({
    target: { enginePath: "/e", dataDir: "/d" },
    loading: false,
  }),
}));
vi.mock("../hub/config", async (importActual) => ({
  ...(await importActual<typeof import("../hub/config")>()),
  useHubUrl: () => "https://hub.test",
}));

import { forgetHeldPictures } from "../hub/assets/heldPictures";
import { forgetKnownMaps } from "../hub/maps/knownMaps";
import { useMapArt } from "./useMapArt";

beforeEach(() => {
  forgetHeldPictures();
  forgetKnownMaps();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("draws the map's outline when the hub cannot be reached", async () => {
  const fetch = vi.fn(async () => {
    throw new TypeError("offline");
  });
  vi.stubGlobal("fetch", fetch);
  const { result } = renderHook(() => useMapArt("Faraway"));
  await act(async () => {});
  await act(async () => {});
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(result.current.art).toBeUndefined();
  expect(result.current.missingMap).toEqual({ name: "Faraway", size: null });
});
