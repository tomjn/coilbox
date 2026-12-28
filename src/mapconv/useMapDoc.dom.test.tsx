// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapDoc } from "./mapDoc";

/** What the folder holds: the file's text, or null for no file. */
let FILE: string | null = null;
const reads = vi.fn();
const writes = vi.fn();

vi.mock("./bindings", async (original) => ({
  ...(await original<typeof import("./bindings")>()),
  mcReadMapDoc: async (args: { folder: string }) => {
    reads(args);
    return { text: FILE };
  },
  mcWriteMapDoc: async (args: { folder: string; text: string }) => {
    writes(args);
    FILE = args.text;
    return { path: `${args.folder}/coilbox-map.json` };
  },
}));

/** What runs when the app is asked to close. */
const closing = new Set<() => unknown>();
vi.mock("@/lib/beforeExit", () => ({
  onBeforeExit: (flush: () => unknown) => {
    closing.add(flush);
    return () => closing.delete(flush);
  },
}));

const { emptyMapDoc, parseMapDoc } = await import("./mapDoc");
const { useMapDoc } = await import("./useMapDoc");

const withSpot = (x: number): MapDoc => ({
  ...emptyMapDoc(),
  metalSpots: [{ x, z: 0, metal: 1 }],
});

/** The document the folder's file holds. */
const saved = () => {
  const parsed = parseMapDoc(FILE);
  if (!("doc" in parsed)) throw new Error(parsed.error);
  return parsed.doc;
};

beforeEach(() => {
  FILE = null;
  reads.mockClear();
  writes.mockClear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useMapDoc", () => {
  it("saves once, 400 ms after the last change", async () => {
    const { result } = renderHook(() => useMapDoc("/p"));
    await act(async () => {});
    expect(reads).toHaveBeenCalledTimes(1);
    vi.useFakeTimers();
    act(() => result.current.change(withSpot(1)));
    act(() => vi.advanceTimersByTime(300));
    act(() => result.current.change(withSpot(2)));
    act(() => vi.advanceTimersByTime(399));
    expect(writes).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(writes).toHaveBeenCalledTimes(1);
    expect(saved().metalSpots[0].x).toBe(2);
    expect(result.current.error).toBeNull();
  });

  it("saves a change made just before the app closes (#6637)", async () => {
    const { result } = renderHook(() => useMapDoc("/p"));
    await waitFor(() => expect(result.current.ready).toBe(true));
    act(() => {
      result.current.change(withSpot(1));
    });
    for (const flush of closing) await act(async () => flush());
    expect(saved().metalSpots[0].x).toBe(1);
  });

  it("undoes to the earlier document and redoes it, saving each", async () => {
    FILE = JSON.stringify(withSpot(1));
    const { result } = renderHook(() => useMapDoc("/p"));
    await waitFor(() => expect(result.current.doc.metalSpots).toHaveLength(1));
    expect(result.current.canUndo).toBe(false);

    vi.useFakeTimers();
    act(() => result.current.change(withSpot(2)));
    expect(result.current.canUndo).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(saved().metalSpots[0].x).toBe(2);

    act(() => result.current.undo());
    expect(result.current.doc.metalSpots[0].x).toBe(1);
    expect(result.current.canRedo).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(saved().metalSpots[0].x).toBe(1);

    act(() => result.current.redo());
    expect(result.current.doc.metalSpots[0].x).toBe(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(saved().metalSpots[0].x).toBe(2);
    expect(result.current.canRedo).toBe(false);
  });

  it("writes a pending change at once when the page goes away", async () => {
    const { result, unmount } = renderHook(() => useMapDoc("/p"));
    await act(async () => {});
    act(() => result.current.change(withSpot(5)));
    unmount();
    await waitFor(() => expect(writes).toHaveBeenCalledTimes(1));
    expect(saved().metalSpots[0].x).toBe(5);
  });

  it("takes no change once the page is gone, and still saves the one before", async () => {
    const { result, unmount } = renderHook(() => useMapDoc("/p"));
    await waitFor(() => expect(result.current.ready).toBe(true));
    act(() => result.current.change(withSpot(1)));
    act(() => result.current.change(withSpot(2)));
    const { change, undo, redo } = result.current;
    vi.useFakeTimers();
    unmount();
    expect(change(withSpot(3))).toBe(false);
    undo();
    redo();
    await vi.advanceTimersByTimeAsync(1000);
    expect(writes).toHaveBeenCalledTimes(1);
    expect(saved().metalSpots[0].x).toBe(2);
  });

  it("cannot be changed with no project folder", () => {
    const { result } = renderHook(() => useMapDoc(undefined));
    act(() => result.current.change(withSpot(1)));
    expect(result.current.doc).toEqual(emptyMapDoc());
    expect(result.current.canUndo).toBe(false);
    expect(reads).not.toHaveBeenCalled();
    expect(writes).not.toHaveBeenCalled();
  });

  it("leaves a file it cannot read as it is", async () => {
    FILE = '{"metalSpots":[{"x":"nope"}]}';
    const before = FILE;
    const { result } = renderHook(() => useMapDoc("/p"));
    await waitFor(() =>
      expect(result.current.error).toContain("metalSpots[0]"),
    );
    vi.useFakeTimers();
    act(() => result.current.change(withSpot(1)));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(writes).not.toHaveBeenCalled();
    expect(FILE).toBe(before);
  });

  it("reads a file again once the author has mended it", async () => {
    FILE = "{";
    const { result } = renderHook(() => useMapDoc("/p"));
    await waitFor(() => expect(result.current.error).toBeTruthy());
    FILE = JSON.stringify(withSpot(7));
    act(() => result.current.readAgain());
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.error).toBeNull();
    expect(result.current.doc.metalSpots[0].x).toBe(7);
  });

  it("says whether a change was a step", async () => {
    const { result } = renderHook(() => useMapDoc("/p"));
    const change = (x: number) => {
      let took = false;
      act(() => {
        took = result.current.change(withSpot(x));
      });
      return took;
    };
    expect(change(1)).toBe(false);
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect([change(1), change(1), change(2)]).toEqual([true, false, true]);
  });
});

describe("the project's id", () => {
  const open = async (folder = "/p") => {
    const hook = renderHook(({ at }) => useMapDoc(at), {
      initialProps: { at: folder },
    });
    await waitFor(() => expect(hook.result.current.ready).toBe(true));
    return hook;
  };
  const inFile = () => JSON.parse(FILE ?? "{}").projectId;

  it("is saved at once, and stays through undo, redo and opening again", async () => {
    const { result, unmount } = await open();
    expect(result.current.projectId).toBeUndefined();
    act(() => void result.current.change(withSpot(1)));
    let id = "";
    await act(async () => {
      id = await result.current.keepProjectId();
    });
    expect(inFile()).toBe(id);
    expect(saved().metalSpots).toHaveLength(1);
    expect(result.current.projectId).toBe(id);
    expect(result.current.doc).not.toHaveProperty("projectId");
    expect(await result.current.keepProjectId()).toBe(id);
    expect(writes).toHaveBeenCalledTimes(1);

    act(() => result.current.undo());
    expect(result.current.projectId).toBe(id);
    act(() => result.current.redo());
    expect(result.current.projectId).toBe(id);
    unmount();
    await waitFor(() => expect(writes).toHaveBeenCalledTimes(2));
    expect(inFile()).toBe(id);
    const again = await open();
    expect(again.result.current.projectId).toBe(id);
  });

  it("is a new one when the file has one that is not allowed", async () => {
    for (const projectId of ["a b", "", 4]) {
      FILE = JSON.stringify({ ...withSpot(1), projectId });
      const { result, unmount } = await open();
      expect(result.current.projectId).toBeUndefined();
      expect(result.current.doc).not.toHaveProperty("projectId");
      await act(async () => void (await result.current.keepProjectId()));
      expect(inFile()).toMatch(/^[0-9a-f-]{36}$/);
      unmount();
    }
  });

  it("is refused when it cannot be saved, and saved at the next call", async () => {
    const { result } = await open();
    writes.mockImplementationOnce(() => {
      throw new Error("full");
    });
    await act(async () => {
      await expect(result.current.keepProjectId()).rejects.toThrow("full");
    });
    expect(result.current.error).toBe("full");
    const made = result.current.projectId;
    await act(async () => {
      expect(await result.current.keepProjectId()).toBe(made);
    });
    expect(inFile()).toBe(made);
    expect(result.current.error).toBeNull();
  });

  it("is that of the folder it was asked for, also after the page has gone", async () => {
    const { result, rerender, unmount } = await open();
    const first = result.current;
    let id = "";
    await act(async () => {
      id = await first.keepProjectId();
    });
    FILE = null;
    rerender({ at: "/q" });
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.projectId).toBeUndefined();
    expect(await first.keepProjectId()).toBe(id);
    const second = result.current;
    unmount();
    expect(await first.keepProjectId()).toBe(id);
    await expect(second.keepProjectId()).rejects.toThrow(/is not open/);
    expect(FILE).toBeNull();
  });
});

describe("a change with no step", () => {
  it("is saved, and undo passes it by", async () => {
    const { result } = renderHook(() => useMapDoc("/p"));
    await waitFor(() => expect(result.current.ready).toBe(true));
    vi.useFakeTimers();
    act(() => void result.current.change(withSpot(1)));
    act(() =>
      result.current.amend((doc) => ({ ...doc, symmetry: "eastWest" })),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(saved()).toMatchObject({ symmetry: "eastWest" });
    act(() => result.current.undo());
    expect(result.current.doc.metalSpots).toEqual([]);
    expect(result.current.canUndo).toBe(false);
  });

  it("is not made in another folder or once the page has gone", async () => {
    const { result, rerender, unmount } = renderHook(
      ({ at }) => useMapDoc(at),
      { initialProps: { at: "/p" } },
    );
    await waitFor(() => expect(result.current.ready).toBe(true));
    const first = result.current.amend;
    rerender({ at: "/q" });
    await waitFor(() => expect(result.current.ready).toBe(true));
    act(() => first(() => withSpot(1)));
    expect(result.current.doc.metalSpots).toEqual([]);
    const { amend } = result.current;
    unmount();
    amend(() => withSpot(1));
    expect(writes).not.toHaveBeenCalled();
  });
});
