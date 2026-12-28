// @vitest-environment happy-dom
/**
 * The metal, type and grass map layers read their picture again once its file
 * is changed in another program (issue #7335).
 */
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  /** Moves when the picture is saved again. */
  saved: 1,
  grid: vi.fn(),
  /** The first byte of what each scene layer drew last, in order of making. */
  drawn: [] as (number | null)[],
}));

vi.mock("./bindings", () => ({
  mcImageGrid: m.grid,
  mcFileStamps: async ({ paths }: { paths: string[] }) => ({
    stamps: paths.map(() => String(m.saved)),
  }),
}));
// The first byte stands for the grid, so what a layer draws can be told apart.
vi.mock("./groundMaps", () => {
  const paint = (grid: { bytes: Uint8Array }) => grid.bytes.slice(0, 1);
  return {
    TYPE_CELL: 16,
    GRASS_CELL: 32,
    paintTypeMap: paint,
    paintGrass: paint,
    typeColours: () => [],
  };
});
vi.mock("@/lib/useHeatmapLayer", async () => {
  const { useState } = await import("react");
  return {
    useHeatmapSceneLayer: () =>
      useState(() => {
        const at = m.drawn.push(null) - 1;
        return {
          drawPixels: (pixels: Uint8Array | null) => {
            m.drawn[at] = pixels?.[0] ?? null;
          },
        };
      })[0],
  };
});

const { refreshImages } = await import("./imageFiles");
const { useImageMetalGrid } = await import("./metalGrid");
const { useGroundMapSwitches } = await import(
  "./pages/components/useGroundMapSwitches"
);

afterEach(() => {
  cleanup();
  m.saved = 1;
  m.drawn = [];
  m.grid.mockReset();
  vi.unstubAllGlobals();
});

/** A worker whose every cell holds the number of the save it read. */
function worker() {
  m.grid.mockImplementation(async ({ width, height }) => ({
    width,
    height,
    file: `${m.saved}-${width}x${height}.bin`,
  }));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const name = url.slice(url.lastIndexOf("/") + 1);
      const [, saved, w, h] = /(\d+)-(\d+)x(\d+)/.exec(name) ?? [];
      const bytes = new Uint8Array(Number(w) * Number(h)).fill(Number(saved));
      return { ok: true, arrayBuffer: async () => bytes.buffer };
    }),
  );
}

async function saveElsewhere() {
  m.saved = 2;
  await act(async () => {
    await refreshImages();
  });
}

describe("after a picture is saved in another program", () => {
  it("shows the new metal map, and the old one until then", async () => {
    worker();
    const seen: (number | undefined)[] = [];
    const { result } = renderHook(() => {
      const read = useImageMetalGrid("/m/metalmap.png", 4, 3);
      seen.push(read.grid?.bytes[0]);
      return read;
    });
    await waitFor(() => expect(result.current.grid?.bytes[0]).toBe(1));
    const shown = seen.length;
    await saveElsewhere();
    await waitFor(() => expect(result.current.grid?.bytes[0]).toBe(2));
    expect(seen.slice(shown)).not.toContain(undefined);
  });

  it.each([
    ["type", { typemap: "/m/typemap.png", vegmap: "" }, 0],
    ["grass", { typemap: "", vegmap: "/m/grassmap.png" }, 1],
  ])("draws the new %s map", async (_name, paths, layer) => {
    worker();
    const texture = { width: 64, height: 64 };
    const on = new Set(["typemap", "grass"]);
    renderHook(() =>
      useGroundMapSwitches({
        handle: null,
        texture,
        terrainRows: null,
        on,
        ...paths,
      }),
    );
    await waitFor(() => expect(m.drawn[layer]).toBe(1));
    await saveElsewhere();
    await waitFor(() => expect(m.drawn[layer]).toBe(2));
  });
});
