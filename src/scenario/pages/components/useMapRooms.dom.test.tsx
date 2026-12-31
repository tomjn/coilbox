// @vitest-environment happy-dom
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

const { readMapRooms, epoch } = vi.hoisted(() => ({
  readMapRooms: vi.fn(),
  epoch: { now: 0 },
}));
vi.mock("../../readMapRooms", () => ({ readMapRooms }));
vi.mock("@/content/config", () => ({ useScanEpoch: () => epoch.now }));
vi.mock("@/play/config", () => ({
  usePreferredTarget: () => ({
    target: { enginePath: "/engine", dataDir: "/data" },
  }),
}));

import { useMapRooms } from "./useMapRooms";

/** Issue #7510. */
beforeEach(() => {
  readMapRooms.mockReset();
  epoch.now += 1;
});

it("does not know the rooms while it reads, and shares one read", async () => {
  let answer: (rooms: unknown) => void = () => {};
  readMapRooms.mockReturnValue(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  const first = renderHook(() => useMapRooms("Base"));
  const second = renderHook(() => useMapRooms("Base"));
  const unknown = { rooms: undefined, reading: true, failed: false };
  expect(first.result.current).toEqual(unknown);
  await act(async () => answer(null));
  const none = { rooms: null, reading: false, failed: false };
  expect(first.result.current).toEqual(none);
  expect(second.result.current).toEqual(none);
  expect(readMapRooms).toHaveBeenCalledTimes(1);
});

it("reads a map again after the library changed, and forgets what it had", async () => {
  const [old, next] = [{ doors: [1] }, { doors: [2] }];
  readMapRooms.mockResolvedValueOnce(old).mockResolvedValueOnce(next);
  const { result, rerender } = renderHook(() => useMapRooms("Base"));
  await waitFor(() => expect(result.current.rooms).toBe(old));
  epoch.now += 1;
  rerender();
  expect(result.current.rooms).toBeUndefined();
  await waitFor(() => expect(result.current.rooms).toBe(next));
});

it("says that it failed, and not that there are no rooms", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  readMapRooms.mockRejectedValue(new Error("no such map"));
  const { result } = renderHook(() => useMapRooms("Base"));
  await waitFor(() => expect(result.current.failed).toBe(true));
  expect(result.current.rooms).toBeUndefined();
  expect(warn).toHaveBeenCalled();
});

it("reads nothing without a map", () => {
  const { result } = renderHook(() => useMapRooms(undefined));
  expect(result.current.reading).toBe(false);
  expect(readMapRooms).not.toHaveBeenCalled();
});
