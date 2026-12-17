// @vitest-environment happy-dom
/**
 * The Scenarios sidebar item follows what the page lists (issue #6214): a page
 * holding only Coming soon scenarios has it for their author and nobody else.
 */
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useHasScenarios, useScenarios } from "./scenarios";

const h = vi.hoisted(() => ({ builderOn: false }));

vi.mock("../general/features", () => ({ useFeature: () => h.builderOn }));
vi.mock("../content/config", () => ({
  useUnitsyncScan: () => ({ data: undefined }),
}));
vi.mock("../play/config", () => ({
  usePreferredTarget: () => ({ loading: false }),
}));
vi.mock("./storage", async (importActual) => ({
  ...(await importActual<object>()),
  listScenarios: async () => [
    {
      source: "local",
      scenario: {
        setup: { gameName: "", mapName: "" },
        release: { status: "soon", players: "locked" },
        updatedAt: "",
      },
    },
  ],
}));

beforeEach(() => {
  h.builderOn = false;
});

it("shows the author the item for a Locked scenario with no game or map", async () => {
  h.builderOn = true;
  const { result } = renderHook(() => useHasScenarios());

  await waitFor(() => expect(result.current).toBe(true));
});

it("shows anyone else no item for it", async () => {
  const { result } = renderHook(() => ({
    has: useHasScenarios(),
    list: useScenarios(),
  }));

  await waitFor(() => expect(result.current.list.scenarios).toHaveLength(1));
  expect(result.current.has).toBe(false);
});
