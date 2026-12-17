// @vitest-environment happy-dom
/** When the Campaigns sidebar item shows (issue #6240). */
import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ campaigns: false, scenarios: false }));
vi.mock("./campaigns", () => ({ useHasCampaigns: () => h.campaigns }));
vi.mock("../scenario/useListedScenarios", () => ({
  useHasScenarios: () => h.scenarios,
}));

import { useHasMissions } from "./useHasMissions";

it.each([
  ["only a campaign", true, false, true],
  ["only a scenario", false, true, true],
  ["neither", false, false, false],
])("with %s", (_, campaigns, scenarios, shows) => {
  h.campaigns = campaigns;
  h.scenarios = scenarios;
  expect(renderHook(() => useHasMissions()).result.current).toBe(shows);
});
