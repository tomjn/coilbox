// @vitest-environment happy-dom
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const grid = vi.hoisted(() => vi.fn());
vi.mock("./bindings", () => ({ mcImageGrid: grid }));

const { useImageMetalGrid } = await import("./metalGrid");

afterEach(() => {
  grid.mockReset();
  vi.unstubAllGlobals();
});

/** The worker's cache files as the asset protocol would serve them. */
function served(files: Record<string, number[]>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const name = url.slice(url.lastIndexOf("/") + 1);
      const bytes = files[name];
      return {
        ok: bytes !== undefined,
        status: bytes ? 200 : 404,
        arrayBuffer: async () => Uint8Array.from(bytes ?? []).buffer,
      };
    }),
  );
}

// Two spots on a 4 by 3 grid: a pair of touching cells and a lone cell.
const METAL = [0, 90, 120, 0, 0, 0, 0, 0, 0, 0, 0, 200];

describe("useImageMetalGrid", () => {
  it("reads the red channel at the size asked and gives a grid", async () => {
    grid.mockResolvedValue({ width: 4, height: 3, file: "image.bin" });
    served({ "image.bin": METAL });
    const { result } = renderHook(() =>
      useImageMetalGrid("/m/metalmap.png", 4, 3),
    );
    await waitFor(() => expect(result.current.settled).toBe(true));
    expect(grid).toHaveBeenCalledWith({
      path: "/m/metalmap.png",
      width: 4,
      height: 3,
      channel: "red",
    });
    expect(result.current.error).toBeNull();
    expect(result.current.grid).toEqual({
      bytes: Uint8Array.from(METAL),
      width: 4,
      height: 3,
    });
  });

  it("does nothing without an image or a size", () => {
    const { result } = renderHook(() => useImageMetalGrid(undefined, 4, 3));
    expect(result.current).toMatchObject({
      grid: null,
      error: null,
      settled: false,
    });
    const sized = renderHook(() => useImageMetalGrid("/m/metalmap.png"));
    expect(sized.result.current.grid).toBeNull();
    expect(grid).not.toHaveBeenCalled();
  });

  it("says so when the image cannot be read", async () => {
    grid.mockRejectedValue(new Error("could not read image: bad png"));
    const { result } = renderHook(() =>
      useImageMetalGrid("/m/metalmap.png", 4, 3),
    );
    await waitFor(() => expect(result.current.settled).toBe(true));
    expect(result.current.grid).toBeNull();
    expect(result.current.error).toContain("bad png");
  });

  it("never pairs one image's grid with the next image's path", async () => {
    grid.mockImplementation(async ({ path }: { path: string }) => ({
      width: 4,
      height: 3,
      file: path.endsWith("a.png") ? "a.bin" : "b.bin",
    }));
    served({ "a.bin": METAL, "b.bin": new Array(12).fill(0) });
    const { result, rerender } = renderHook(
      ({ path }) => useImageMetalGrid(path, 4, 3),
      { initialProps: { path: "/m/a.png" } },
    );
    await waitFor(() => expect(result.current.grid?.bytes[1]).toBe(90));
    rerender({ path: "/m/b.png" });
    expect(result.current.grid).toBeNull();
    await waitFor(() => expect(result.current.grid?.bytes[1]).toBe(0));
  });
});
