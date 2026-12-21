// @vitest-environment happy-dom
/**
 * The Save games page's list (#6378): every content folder's saves joined with
 * the records, with loading, an error and refresh.
 */
import { renderHook, waitFor } from "@testing-library/react";
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  state: { roots: [{ path: "/one" }, { path: "/two" }] } as {
    roots: { path: string }[];
  } | null,
  contentListSaves: vi.fn(),
  playSaveRecords: vi.fn(),
}));

vi.mock("@/content/contentState", () => ({
  useContentState: () => ({ state: mocks.state }),
}));
vi.mock("@/content/bindings", () => ({
  contentListSaves: mocks.contentListSaves,
}));
vi.mock("./bindings", () => ({ playSaveRecords: mocks.playSaveRecords }));

import { useSaveCards } from "./useSaveCards";

const save = (path: string, modifiedMs: number) => ({
  filename: path.split("/").pop(),
  path,
  sizeBytes: 10,
  modifiedMs,
  mapName: "Tumult",
  gameType: "Metal Factions v2.58",
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.state = { roots: [{ path: "/one" }, { path: "/two" }] };
  mocks.contentListSaves.mockImplementation(
    async ({ root }: { root: string }) => ({
      saves: [save(`${root}/Saves/a.ssf`, root === "/one" ? 1000 : 2000)],
    }),
  );
  mocks.playSaveRecords.mockResolvedValue({ records: [] });
});

describe("useSaveCards", () => {
  it("lists every content folder, not one", async () => {
    const { result } = renderHook(() => useSaveCards());
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(mocks.contentListSaves).toHaveBeenCalledWith({ root: "/one" });
    expect(mocks.contentListSaves).toHaveBeenCalledWith({ root: "/two" });
    expect(result.current.groups).toHaveLength(1);
    expect(result.current.groups[0].cards.map((c) => c.newest.folder)).toEqual([
      "/two",
      "/one",
    ]);
    expect(result.current.error).toBeNull();
    expect(result.current.loading).toBe(false);
  });

  it("is not ready until the content state has been read", () => {
    mocks.state = null;
    const { result } = renderHook(() => useSaveCards());
    expect(result.current.ready).toBe(false);
    expect(mocks.contentListSaves).not.toHaveBeenCalled();
  });

  it("shows the other folders' saves and the error when one folder fails", async () => {
    mocks.contentListSaves.mockImplementation(
      async ({ root }: { root: string }) => {
        if (root === "/one") throw new Error("folder unreadable");
        return { saves: [save("/two/Saves/a.ssf", 2000)] };
      },
    );
    const { result } = renderHook(() => useSaveCards());
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.error).toContain("folder unreadable");
    expect(result.current.cards).toHaveLength(1);
  });

  it("is not an error when the records cannot be read", async () => {
    mocks.playSaveRecords.mockRejectedValue(new Error("no file"));
    const { result } = renderHook(() => useSaveCards());
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.error).toBeNull();
    expect(result.current.cards).toHaveLength(2);
  });

  it("reads again on refresh", async () => {
    const { result } = renderHook(() => useSaveCards());
    await waitFor(() => expect(result.current.ready).toBe(true));
    mocks.contentListSaves.mockImplementation(async () => ({ saves: [] }));
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.cards).toHaveLength(0);
  });
});
