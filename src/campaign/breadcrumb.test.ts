/** The briefing's breadcrumb, which is drawn before the page redirects. */
import { describe, expect, it, vi } from "vitest";

const missions = [
  { id: "open", title: "Landfall" },
  {
    id: "hidden",
    title: "Secret",
    release: { status: "draft", players: "hidden" },
  },
];
vi.mock("./campaigns", () => ({
  getCachedCampaign: () => ({ campaign: { missions } }),
  useHasCampaigns: () => true,
}));
vi.mock("@lingui/core/macro", () => ({
  msg: (s: TemplateStringsArray) => s[0],
  t: (s: TemplateStringsArray) => s[0],
}));

const { default: plugin } = await import("./index");

describe("the mission's breadcrumb", () => {
  const route = plugin.routes?.find(
    (r) => r.path === "campaign/:id/:missionId",
  );
  const crumb = (missionId: string) =>
    (route as { crumb: (c: unknown) => string }).crumb({
      params: { id: "c1", missionId },
    });

  it("names the mission, unless it is hidden", () => {
    expect(crumb("open")).toBe("Landfall");
    expect(crumb("hidden")).toBe("Mission");
  });
});
