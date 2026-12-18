// @vitest-environment happy-dom

/**
 * A list of maps draws each picture as the worker finishes it, not all at the
 * end (issue #6293). The batch of thumbnails is one call that answers for every
 * installed map, so its pictures arrive on a channel while it runs.
 *
 * Every test uses its own target, because a finished read is remembered.
 */

import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const bindings = vi.hoisted(() => ({
  unitsyncScan: vi.fn(),
  unitsyncThumbnails: vi.fn(),
}));

vi.mock("./bindings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./bindings")>()),
  ...bindings,
}));

const { primeScan, useUnitsyncThumbnails } = await import("./config");

type Drawn = { name: string; file: string };
type Read = {
  /** What the worker prints for each map it finishes. */
  draw: (thumbnail: Drawn) => void;
  /** The answer, with every map. */
  finish: (thumbnails: Drawn[]) => void;
};

let n = 0;
let dir = "";
/** One entry for each call the page made, in order. */
let reads: Read[] = [];

beforeEach(() => {
  for (const fn of Object.values(bindings)) fn.mockReset();
  bindings.unitsyncScan.mockImplementation(async () => ({
    maps: [],
    games: [],
    errors: [],
  }));
  reads = [];
  bindings.unitsyncThumbnails.mockImplementation(
    (args: { onThumbnail?: (t: Drawn) => void }) =>
      new Promise((resolve) => {
        reads.push({
          draw: (t) => args.onThumbnail?.(t),
          finish: (thumbnails) => resolve({ thumbnails, errors: [] }),
        });
      }),
  );
  n += 1;
  dir = `/data-${n}`;
});

afterEach(cleanup);

const urls = (thumbs: Map<string, { url: string }>) =>
  [...thumbs].map(([name, { url }]) => `${name}=${url}`);

describe("a list of maps", () => {
  it("has a map's picture before the last map is drawn", async () => {
    const { result } = renderHook(() => useUnitsyncThumbnails("/engine", dir));
    await waitFor(() => expect(reads).toHaveLength(1));
    expect(result.current.thumbs.size).toBe(0);

    reads[0].draw({ name: "Comet Catcher", file: "comet.png" });
    await waitFor(() => expect(result.current.thumbs.size).toBe(1));
    expect(urls(result.current.thumbs)).toEqual([
      expect.stringMatching(/^Comet Catcher=.*comet\.png$/),
    ]);
    // The batch is still open, so the other maps are still being drawn.
    expect(result.current.loading).toBe(true);

    reads[0].finish([
      { name: "Comet Catcher", file: "comet.png" },
      { name: "Tumult", file: "tumult.png" },
    ]);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect([...result.current.thumbs.keys()]).toEqual([
      "Comet Catcher",
      "Tumult",
    ]);
  });

  it("keeps adding to the maps drawn so far", async () => {
    const { result } = renderHook(() => useUnitsyncThumbnails("/engine", dir));
    await waitFor(() => expect(reads).toHaveLength(1));
    reads[0].draw({ name: "A", file: "a.png" });
    await waitFor(() => expect(result.current.thumbs.size).toBe(1));
    reads[0].draw({ name: "B", file: "b.png" });
    await waitFor(() => expect(result.current.thumbs.size).toBe(2));
    expect([...result.current.thumbs.keys()]).toEqual(["A", "B"]);
    reads[0].finish([]);
    await waitFor(() => expect(result.current.loading).toBe(false));
  });

  it("is given the same pictures by two hooks that share one batch", async () => {
    const first = renderHook(() => useUnitsyncThumbnails("/engine", dir));
    const second = renderHook(() => useUnitsyncThumbnails("/engine", dir));
    await waitFor(() => expect(reads).toHaveLength(1));
    reads[0].draw({ name: "Comet Catcher", file: "comet.png" });
    await waitFor(() => expect(first.result.current.thumbs.size).toBe(1));
    await waitFor(() => expect(second.result.current.thumbs.size).toBe(1));
    expect(bindings.unitsyncThumbnails).toHaveBeenCalledTimes(1);
    reads[0].finish([]);
    await waitFor(() => expect(second.result.current.loading).toBe(false));
  });

  it("starts from the pictures already drawn when it opens mid-batch", async () => {
    const early = renderHook(() => useUnitsyncThumbnails("/engine", dir));
    await waitFor(() => expect(reads).toHaveLength(1));
    reads[0].draw({ name: "Comet Catcher", file: "comet.png" });
    await waitFor(() => expect(early.result.current.thumbs.size).toBe(1));

    const late = renderHook(() => useUnitsyncThumbnails("/engine", dir));
    await waitFor(() => expect(late.result.current.thumbs.size).toBe(1));
    expect(bindings.unitsyncThumbnails).toHaveBeenCalledTimes(1);
    reads[0].finish([]);
    await waitFor(() => expect(late.result.current.loading).toBe(false));
  });

  it("does not mix a rescan's pictures with those of the batch before it", async () => {
    const { result } = renderHook(() => useUnitsyncThumbnails("/engine", dir));
    await waitFor(() => expect(reads).toHaveLength(1));
    reads[0].draw({ name: "Old", file: "old.png" });
    await waitFor(() => expect(result.current.thumbs.has("Old")).toBe(true));

    await primeScan("/engine", dir, true);
    await waitFor(() => expect(reads).toHaveLength(2));
    // The first batch is still running, and draws one more after the rescan.
    reads[0].draw({ name: "Stale", file: "stale.png" });
    reads[1].draw({ name: "New", file: "new.png" });
    await waitFor(() => expect(result.current.thumbs.has("New")).toBe(true));
    expect([...result.current.thumbs.keys()]).toEqual(["New"]);

    reads[0].finish([]);
    reads[1].finish([{ name: "New", file: "new.png" }]);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect([...result.current.thumbs.keys()]).toEqual(["New"]);
  });
});
