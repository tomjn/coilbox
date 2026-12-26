// @vitest-environment happy-dom
/**
 * The page writes what this hook read, so it must never hold one folder's
 * keybinds while the page writes to another folder.
 */
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

interface File {
  path: string;
  exists: boolean;
  text: string;
  ours: boolean;
}

const h = vi.hoisted(() => ({
  reads: new Map<string, { resolve: (f: unknown) => void }>(),
  writes: [] as unknown[],
}));

vi.mock("./bindings", async (original) => ({
  ...(await original<typeof import("./bindings")>()),
  contentKeybindsRead: ({ configDir }: { configDir: string }) =>
    configDir === "/unreadable"
      ? Promise.reject(new Error("could not read it"))
      : new Promise((resolve) => h.reads.set(configDir, { resolve })),
  contentKeybindsWrite: (args: { configDir: string }) => {
    h.writes.push(args);
    return Promise.resolve({
      path: `${args.configDir}/uikeys.txt`,
      backedUp: false,
      text: "as it is on disk",
    });
  },
}));

import { useKeybinds } from "./config";

afterEach(cleanup);

const fileIn = (dir: string): File => ({
  path: `${dir}/uikeys.txt`,
  exists: true,
  text: `bind a ${dir}`,
  ours: false,
});

describe("useKeybinds", () => {
  it("drops the last folder's file when the next one cannot be read", async () => {
    const { result, rerender } = renderHook(({ dir }) => useKeybinds(dir), {
      initialProps: { dir: "/one" },
    });
    await act(async () => h.reads.get("/one")?.resolve(fileIn("/one")));
    expect(result.current.data?.path).toBe("/one/uikeys.txt");
    rerender({ dir: "/unreadable" });
    await waitFor(() => expect(result.current.error).toMatch(/could not read/));
    expect(result.current.data).toBeNull();
  });

  it("ignores a slow answer for the folder before", async () => {
    const { result, rerender } = renderHook(({ dir }) => useKeybinds(dir), {
      initialProps: { dir: "/slow" },
    });
    rerender({ dir: "/two" });
    await act(async () => h.reads.get("/two")?.resolve(fileIn("/two")));
    await act(async () => h.reads.get("/slow")?.resolve(fileIn("/slow")));
    expect(result.current.data?.path).toBe("/two/uikeys.txt");
  });

  it("sends back what it read, so a file that changed since is not lost", async () => {
    const { result } = renderHook(() => useKeybinds("/one"));
    await act(async () => h.reads.get("/one")?.resolve(fileIn("/one")));
    await act(async () => {
      await result.current.write("first");
    });
    await act(async () => {
      await result.current.write("second");
    });
    expect(h.writes).toEqual([
      { configDir: "/one", text: "first", previous: "bind a /one" },
      { configDir: "/one", text: "second", previous: "as it is on disk" },
    ]);
  });

  it("says there was no file when there was none", async () => {
    h.writes.length = 0;
    const { result } = renderHook(() => useKeybinds("/none"));
    await act(async () =>
      h.reads
        .get("/none")
        ?.resolve({ ...fileIn("/none"), exists: false, text: "" }),
    );
    await act(async () => {
      await result.current.write("first");
    });
    expect(h.writes).toEqual([
      { configDir: "/none", text: "first", previous: null },
    ]);
  });
});
