// @vitest-environment happy-dom

/**
 * What the session keeps of a game's unit reads: never a failed one (issue
 * #6768).
 */

import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const bindings = vi.hoisted(() => ({
  unitsyncGameInfo: vi.fn(),
}));

vi.mock("./bindings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./bindings")>()),
  ...bindings,
}));

const { primeGameInfo, useUnitsyncGameInfo } = await import("./config");

const ENGINE = "/engine";
const GAME = "Foo.sdd";
const failed = {
  sides: [],
  unitCount: 0,
  units: [],
  options: [],
  checksum: "deadbeef",
  errors: ["could not read this game's units: missing archive"],
};
const answered = {
  ...failed,
  unitCount: 1,
  units: [{ name: "armcom" }],
  errors: [],
};

let n = 0;
let dir = "";

beforeEach(() => {
  for (const fn of Object.values(bindings)) fn.mockReset();
  n += 1;
  dir = `/unit-reads-${n}`;
});

afterEach(cleanup);

describe("a read that found no units and says why", () => {
  it("is read again by the next caller", async () => {
    bindings.unitsyncGameInfo
      .mockResolvedValueOnce(failed)
      .mockResolvedValueOnce(answered);
    expect(await primeGameInfo(ENGINE, dir, GAME)).toBe(failed);
    expect(await primeGameInfo(ENGINE, dir, GAME)).toBe(answered);
    expect(await primeGameInfo(ENGINE, dir, GAME)).toBe(answered);
    expect(bindings.unitsyncGameInfo).toHaveBeenCalledTimes(2);
  });

  it("is read again on reload and not on a render", async () => {
    bindings.unitsyncGameInfo
      .mockResolvedValueOnce(failed)
      .mockResolvedValueOnce(answered);
    const { result, rerender } = renderHook(() =>
      useUnitsyncGameInfo(ENGINE, dir, GAME),
    );
    await waitFor(() => expect(result.current.info).toBe(failed));
    // The checksum and options are still good, so the game stays syncable.
    expect(result.current.status).toBe("ready");
    for (let i = 0; i < 5; i += 1) rerender();
    expect(bindings.unitsyncGameInfo).toHaveBeenCalledTimes(1);

    act(() => result.current.reload());
    await waitFor(() => expect(result.current.info).toBe(answered));
    expect(bindings.unitsyncGameInfo).toHaveBeenCalledTimes(2);
  });

  it("is one read for two parts of a page that ask together", async () => {
    bindings.unitsyncGameInfo.mockResolvedValue(failed);
    const { result } = renderHook(() => [
      useUnitsyncGameInfo(ENGINE, dir, GAME).info,
      useUnitsyncGameInfo(ENGINE, dir, GAME).info,
    ]);
    await waitFor(() => expect(result.current).toEqual([failed, failed]));
    expect(bindings.unitsyncGameInfo).toHaveBeenCalledTimes(1);
  });
});
