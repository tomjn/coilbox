// @vitest-environment happy-dom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  reads: new Map<string, (f: unknown) => void>(),
}));

vi.mock("./bindings", async (original) => ({
  ...(await original<typeof import("./bindings")>()),
  unitsyncArchiveFile: ({ archive }: { archive: string }) =>
    new Promise((resolve) => h.reads.set(archive, resolve)),
}));

import { useUnitsyncArchiveFile } from "./config";

afterEach(cleanup);

// The Keybinds page keeps Save off while this is loading.
it("stops loading when a file read before is picked again, or none is", async () => {
  const { result, rerender } = renderHook(
    ({ archive }: { archive?: string }) =>
      useUnitsyncArchiveFile("/engine", "/data", archive, "uikeys.txt"),
    { initialProps: { archive: "one.sdz" } as { archive?: string } },
  );
  await act(async () =>
    h.reads.get("one.sdz")?.({ kind: "text", text: "one", errors: [] }),
  );
  rerender({ archive: "two.sdz" });
  expect(result.current.loading).toBe(true);
  rerender({ archive: "one.sdz" });
  expect(result.current.data?.text).toBe("one");
  expect(result.current.loading).toBe(false);

  rerender({ archive: "two.sdz" });
  expect(result.current.loading).toBe(true);
  rerender({ archive: undefined });
  expect(result.current.loading).toBe(false);
});
