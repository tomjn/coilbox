// @vitest-environment happy-dom
/**
 * The Scenarios sidebar item appears for a page holding only Coming soon
 * scenarios, which have nothing to play but are listed (issue #6214).
 */
import { renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useHasScenarios } from "./scenarios";

vi.mock("../content/config", () => ({
  useUnitsyncScan: () => ({ data: undefined }),
}));
vi.mock("../play/config", () => ({
  usePreferredTarget: () => ({ loading: false }),
}));
vi.mock("./storage", () => ({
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

it("shows the item for a Locked scenario with no game or map", async () => {
  const { result } = renderHook(() => useHasScenarios());

  await waitFor(() => expect(result.current).toBe(true));
});
