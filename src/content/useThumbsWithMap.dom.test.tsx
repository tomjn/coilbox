// @vitest-environment happy-dom
/**
 * One map's picture before the batch of every installed map's thumbnails has
 * finished (issue #6259). The batch is a render of every installed map when it
 * is not cached, so a page that shows one map renders that map on its own.
 */

import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MapThumbData } from "./config";

const loadUnitsyncMinimap = vi.hoisted(() => vi.fn());
const batch = vi.hoisted(() => ({
  release: (_: Map<string, unknown>) => {},
  pending: undefined as Promise<Map<string, unknown>> | undefined,
}));

vi.mock("./config", () => ({
  THUMB_MINIMAP_MIP: 3,
  currentScan: async () => ({
    maps: [{ name: "Comet Catcher" }],
    games: [],
    errors: [],
  }),
  loadUnitsyncMinimap,
  primeThumbnails: () => batch.pending,
}));

import { useThumbsWithMap } from "./useMapThumbs";

const ENGINE = "/e";
const DATA = "/d";
const EMPTY = new Map<string, MapThumbData>();

beforeEach(() => {
  batch.pending = new Promise((resolve) => {
    batch.release = resolve;
  });
  loadUnitsyncMinimap.mockReset();
  loadUnitsyncMinimap.mockResolvedValue({
    dataUrl: "data:image/png;base64,own",
    widthElmos: 8192,
    heightElmos: 4096,
  });
});
afterEach(cleanup);

it("has the map's own picture while the batch is still being drawn", async () => {
  const { result } = renderHook(() =>
    useThumbsWithMap(EMPTY, ENGINE, DATA, "Comet Catcher"),
  );
  await act(async () => {});
  expect(loadUnitsyncMinimap).toHaveBeenCalledWith(
    ENGINE,
    DATA,
    "Comet Catcher",
    3,
  );
  expect(result.current.get("Comet Catcher")).toEqual({
    url: "data:image/png;base64,own",
    width: 8192,
    height: 4096,
  });
});

it("renders nothing for a map the scan does not list", async () => {
  const { result } = renderHook(() =>
    useThumbsWithMap(EMPTY, ENGINE, DATA, "Not Installed"),
  );
  await act(async () => {});
  expect(loadUnitsyncMinimap).not.toHaveBeenCalled();
  expect(result.current.size).toBe(0);
});

it("hands back the batch itself once the batch has the map", async () => {
  const drawn = new Map<string, MapThumbData>([
    ["Comet Catcher", { url: "batch.png" }],
  ]);
  const { result, rerender } = renderHook(
    ({ thumbs }) => useThumbsWithMap(thumbs, ENGINE, DATA, "Comet Catcher"),
    { initialProps: { thumbs: EMPTY } },
  );
  await act(async () => {});
  expect(result.current.get("Comet Catcher")?.url).toContain("own");
  await act(async () => {
    batch.release(drawn);
  });
  rerender({ thumbs: drawn });
  expect(result.current).toBe(drawn);
  expect(result.current.get("Comet Catcher")?.url).toBe("batch.png");
});

it("does not render a map the batch already has", async () => {
  const drawn = new Map<string, MapThumbData>([
    ["Comet Catcher", { url: "batch.png" }],
  ]);
  const { result } = renderHook(() =>
    useThumbsWithMap(drawn, ENGINE, DATA, "Comet Catcher"),
  );
  await act(async () => {});
  expect(loadUnitsyncMinimap).not.toHaveBeenCalled();
  expect(result.current).toBe(drawn);
});

it("asks for nothing when no map is wanted", async () => {
  renderHook(() => useThumbsWithMap(EMPTY, ENGINE, DATA, undefined));
  await act(async () => {});
  expect(loadUnitsyncMinimap).not.toHaveBeenCalled();
});
