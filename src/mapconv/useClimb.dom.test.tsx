// @vitest-environment happy-dom
/** When the units of a game are read for the ramps between decks (issue #7467). */
import { renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { FIRST_CLIMB, useClimb } from "./useClimb";

const m = vi.hoisted(() => ({
  defs: { defs: null, defsFor: null, status: "idle" } as {
    defs: { moveDefs: unknown[] } | null;
    defsFor: string | null;
    status: string;
  },
  selected: { enginePath: "/e", rootPath: "/r" } as object | null,
  isScanning: false,
}));
vi.mock("@/workshop/config", () => ({ useUnitDefs: () => m.defs }));
vi.mock("./pages/components/usePlayabilityGame", () => ({
  usePlayabilityGame: () => ({
    ...{ selected: m.selected, scan: { loading: m.isScanning } },
    game: { primaryArchive: { name: "a.sdz" } },
  }),
}));
beforeEach(() => {
  m.defs = { defs: null, defsFor: null, status: "idle" };
  m.selected = { enginePath: "/e", rootPath: "/r" };
  m.isScanning = false;
});

const read = (on = true) =>
  renderHook(() => useClimb({ name: "A", onChange: () => {} }, on)).result
    .current;
const TANK = { name: "TANK3", footprintx: 3, maxslope: 10 };

it("says that it reads until the units of this game are there", () => {
  expect(read()).toEqual({ climb: FIRST_CLIMB, isReading: true });
  m.defs = { defs: null, defsFor: null, status: "loading" };
  expect(read().isReading).toBe(true);
  m.isScanning = true;
  m.selected = null;
  expect(read().isReading).toBe(true);
  expect(read(false).isReading).toBe(false);
  m.isScanning = false;
  m.selected = { enginePath: "/e", rootPath: "/r" };
  // Those of the game before.
  m.defs = { defs: { moveDefs: [TANK] }, defsFor: "b.sdz", status: "ready" };
  expect(read()).toEqual({ climb: FIRST_CLIMB, isReading: true });
  m.defs = { defs: { moveDefs: [TANK] }, defsFor: "a.sdz", status: "ready" };
  expect(read()).toEqual({ climb: 14.5, isReading: false });
});

it("goes on with what it has where nothing can be read", () => {
  m.defs = { defs: null, defsFor: null, status: "error" };
  expect(read()).toEqual({ climb: FIRST_CLIMB, isReading: false });
  m.defs = { defs: null, defsFor: null, status: "idle" };
  m.selected = null;
  expect(read().isReading).toBe(false);
  m.selected = { enginePath: "/e", rootPath: "/r" };
  expect(read(false).isReading).toBe(false);
});
