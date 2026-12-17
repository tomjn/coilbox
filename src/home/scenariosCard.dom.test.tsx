// @vitest-environment happy-dom
/**
 * Home draws its cards from the sidebar's items. With a scenario to play and no
 * campaign, the Play group has a Campaigns card and no Scenarios card (issue
 * #6241). The items come from the app's own plugin list.
 */

import type { FramePlugin, NavGroup } from "@picoframe/plugin-sdk";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, it, vi } from "vitest";

const frame = vi.hoisted(() => ({ nav: [] as unknown[] }));
vi.mock("@picoframe/frame", async (importActual) => ({
  ...(await importActual<object>()),
  useFrame: () => frame,
  useTheme: () => ({ resolved: "dark" }),
  useSetting: (_key: string, initial: unknown) => [initial, () => {}],
}));
vi.mock("../campaign/campaigns", async (importActual) => ({
  ...(await importActual<object>()),
  useCampaigns: () => ({ campaigns: [], loading: false }),
  useHasCampaigns: () => false,
}));
vi.mock("../scenario/scenarios", async (importActual) => ({
  ...(await importActual<object>()),
  useScenarios: () => ({
    scenarios: [
      {
        source: "local",
        scenario: { id: "s1", setup: { gameName: "G", mapName: "M" } },
      },
    ],
    loading: false,
  }),
}));
vi.mock("./zones/OpenAnnihilationCard", () => ({
  default: () => null,
  OA_CARD_ID: "oa",
  useOpenAnnihilationOffer: () => ({ card: false, link: null }),
}));

import { plugins } from "../app.plugins";
import ToolCards from "./zones/ToolCards";

it("has no Scenarios card when there is a scenario to play", async () => {
  // The plugins that put something to play in the Play group for a mission.
  const items = (plugins as FramePlugin[])
    .flatMap((p) => p.nav ?? [])
    .filter((g: NavGroup) => g.id === "play")
    .flatMap((g) => g.items)
    .filter((i) => /^(campaign|scenario)\./.test(i.id));
  frame.nav = [{ id: "play", label: "Play", items }];
  render(
    <MemoryRouter>
      <ToolCards />
    </MemoryRouter>,
  );
  await waitFor(() => expect(screen.getAllByRole("link")).toHaveLength(1));
  expect(screen.getByRole("link").getAttribute("href")).toBe("/campaign");
});
