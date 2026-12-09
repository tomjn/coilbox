// @vitest-environment happy-dom

import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => {
  const games = ["Other 1.0", "Allowed 1.0"].map((name) => ({
    name,
    primaryArchive: { name: `${name}.sdz` },
    dependencyArchives: [],
    info: {},
  }));
  return { scan: { games, maps: [] }, allowed: [] as string[] };
});

vi.mock("@/content/config", () => ({
  useUnitsyncScan: () => ({ data: world.scan, loading: false, error: null }),
  useUnitsyncGameInfo: () => ({ info: null, status: "idle" }),
  useUnitsyncMapInfo: () => ({ info: null, status: "idle" }),
}));
vi.mock("@/play/config", () => ({
  usePreferredTarget: () => ({ target: null, targets: [], refresh: vi.fn() }),
}));
vi.mock("@/profile/profile", () => ({
  getGameMatcher: () => (name: string) => world.allowed.includes(name),
}));
vi.mock("../battle/config", () => ({ hexToI32: () => null }));

import { useHostContent } from "./useHostContent";

afterEach(cleanup);

describe("useHostContent under a game filter", () => {
  it("replaces a remembered game the filter excludes", () => {
    world.allowed = ["Allowed 1.0"];
    const { result } = renderHook(() => useHostContent("Other 1.0"));

    expect(result.current.gameName).toBe("Allowed 1.0");
    expect(result.current.games.map((g) => g.name)).toEqual(["Allowed 1.0"]);
  });

  it("picks no game when the filter allows nothing installed", () => {
    world.allowed = [];
    const { result } = renderHook(() => useHostContent("Other 1.0"));

    expect(result.current.gameName).toBe("");
  });
});
