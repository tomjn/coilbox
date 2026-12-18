// @vitest-environment happy-dom
/**
 * Which layout a mission's briefing draws (issue #6270): the Tactical layout
 * when the mission or its campaign asks for it, and the card otherwise.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readProgressFile } from "../progress";

const h = vi.hoisted(() => ({
  mission: {} as Record<string, unknown>,
  campaign: {} as Record<string, unknown>,
}));

vi.mock("@picoframe/frame", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
  useHideSidebar: () => {},
}));
vi.mock("../campaigns", () => ({
  useCampaigns: () => ({
    campaigns: [
      {
        campaign: {
          id: "c1",
          title: "The long road",
          missions: [h.mission],
          ...h.campaign,
        },
        source: "local",
      },
    ],
    loading: false,
  }),
  useCampaignProgress: () => ({
    progress: readProgressFile(
      JSON.stringify({
        campaigns: { c1: { completedMissionIds: [], updatedAt: "" } },
      }),
    ),
    error: null,
  }),
}));
vi.mock("../run", () => ({
  useMissionRun: () => ({
    needs: [],
    unfinished: null,
    phase: "briefing",
    leftOut: [],
    canStart: true,
    start: () => {},
  }),
}));
vi.mock("../../general/features", () => ({ useFeature: () => false }));
vi.mock("../../profile/hidden", () => ({ isProfileHidden: () => false }));
vi.mock("./components/useMissionUnit", () => ({
  useMissionUnit: () => ({ unavailable: false }),
}));
vi.mock("../map/useCampaignMap", () => ({
  useCampaignMap: () => ({ state: "none" }),
}));
vi.mock("../panorama", () => ({ useCampaignImage: () => undefined }));
vi.mock("../mediaProbe", () => ({ useCampaignMediaFailed: () => false }));
vi.mock("./components/BriefingFallbackBackdrop", () => ({
  BriefingFallbackBackdrop: () => null,
  LIGHT_SCRIM: "",
  PICTURE_SCRIM: "",
}));
vi.mock("./components/Briefing", () => ({
  BriefingProse: ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock("../../content/pages/components/ReplayHistoryList", () => ({
  ReplayHistoryList: () => <div />,
}));
vi.mock("../../play/config", () => ({
  usePreferredTarget: () => ({ target: undefined }),
}));
vi.mock("../../content/config", () => ({ invalidateMapPreview: () => {} }));
vi.mock("./components/TacticalBriefing", () => ({
  TacticalBriefing: () => <div data-testid="tactical" />,
}));

const { default: MissionBriefingPage } = await import("./MissionBriefingPage");

afterEach(cleanup);

function open(
  mission: Record<string, unknown>,
  campaign: Record<string, unknown> = {},
) {
  h.mission = {
    id: "m1",
    title: "Second",
    briefing: "Defend the pass.",
    objectives: [],
    snapshot: { gameName: "Game 1", mapName: "Map", participants: [] },
    ...mission,
  };
  h.campaign = campaign;
  render(
    <MemoryRouter initialEntries={["/campaign/c1/m1"]}>
      <Routes>
        <Route
          path="/campaign/:id/:missionId"
          element={<MissionBriefingPage />}
        />
      </Routes>
    </MemoryRouter>,
  );
}

const card = () => screen.queryByText("Defend the pass.");

describe("the briefing's layout", () => {
  it("draws the Tactical layout for a mission that asks for it", () => {
    open({ briefingLayout: "tactical" });
    expect(screen.getByTestId("tactical")).toBeTruthy();
    expect(card()).toBeNull();
  });

  it("draws the Tactical layout for a mission whose campaign asks for it", () => {
    open({}, { briefingLayout: "tactical" });
    expect(screen.getByTestId("tactical")).toBeTruthy();
  });

  it("draws the card for a mission with another layout", () => {
    open({ briefingLayout: "dossier" }, { briefingLayout: "tactical" });
    expect(screen.queryByTestId("tactical")).toBeNull();
    expect(card()).toBeTruthy();
  });

  it("draws the card when no layout is chosen", () => {
    open({});
    expect(screen.queryByTestId("tactical")).toBeNull();
    expect(card()).toBeTruthy();
  });

  it("keeps the frame's start bar around the Tactical layout", () => {
    open({ briefingLayout: "tactical" });
    expect(screen.getByTestId("start-bar")).toBeTruthy();
  });
});
