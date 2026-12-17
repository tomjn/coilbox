// @vitest-environment happy-dom
/**
 * Whether the Campaigns page lists a standalone scenario, which shows its sidebar
 * item to a player with no campaigns. A Coming soon scenario counts for its
 * author and nobody else (issue #6214).
 */
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useScenarios } from "./scenarios";
import { useHasScenarios } from "./useListedScenarios";

const h = vi.hoisted(() => ({
  builderOn: false,
  campaigns: [] as unknown[],
}));

vi.mock("../general/features", () => ({ useFeature: () => h.builderOn }));
vi.mock("../campaign/campaigns", () => ({
  useCampaigns: () => ({ campaigns: h.campaigns, loading: false }),
}));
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
        id: "s1",
        setup: { gameName: "", mapName: "" },
        release: { status: "soon", players: "locked" },
        updatedAt: "",
      },
    },
  ],
}));

beforeEach(() => {
  h.builderOn = false;
  h.campaigns = [];
});

it("shows no item when a campaign uses the only scenario", async () => {
  h.builderOn = true;
  h.campaigns = [{ campaign: { missions: [{ scenario: { id: "s1" } }] } }];
  const { result } = renderHook(() => ({
    has: useHasScenarios(),
    list: useScenarios(),
  }));

  await waitFor(() => expect(result.current.list.scenarios).toHaveLength(1));
  expect(result.current.has).toBe(false);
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
