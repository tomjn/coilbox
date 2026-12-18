// @vitest-environment happy-dom
/**
 * The launching panel that takes the briefing's place from Start until the
 * launch ends, and the author's debrief on the victory card (issue #6275).
 */
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readProgressFile } from "../progress";

const h = vi.hoisted(() => ({
  mission: {} as Record<string, unknown>,
  run: {} as Record<string, unknown>,
  /** What each BriefingProse was given, in render order. */
  prose: [] as {
    text: string;
    campaignId?: string;
    gameOrigin?: unknown;
    files?: unknown;
  }[],
}));

vi.mock("@picoframe/frame", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
  useHideSidebar: () => {},
}));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (s: TemplateStringsArray, ...values: unknown[]) =>
      s.reduce(
        (out, part, i) => out + part + (i < values.length ? values[i] : ""),
        "",
      ),
  }),
  Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("../campaigns", () => ({
  useCampaigns: () => ({
    campaigns: [
      {
        campaign: {
          id: "c1",
          title: "The long road",
          missions: [h.mission],
          briefingFiles: [{ name: "map.png" }],
        },
        source: "local",
        origin: { game: "Game 1" },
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
vi.mock("../run", () => ({ useMissionRun: () => h.run }));
vi.mock("../../general/features", () => ({ useFeature: () => false }));
vi.mock("../../profile/hidden", () => ({ isProfileHidden: () => false }));
vi.mock("./components/useMissionUnit", () => ({
  useMissionUnit: () => ({ unavailable: false }),
}));
vi.mock("../map/useCampaignMap", () => ({
  useCampaignMap: () => ({ state: "none" }),
}));
vi.mock("../panorama", () => ({
  useCampaignImage: (_id: string, ref?: { file?: string }) =>
    ref?.file ? `url:${ref.file}` : undefined,
}));
vi.mock("../mediaProbe", () => ({ useCampaignMediaFailed: () => false }));
vi.mock("./components/BriefingFallbackBackdrop", () => ({
  BriefingFallbackBackdrop: () => null,
  LIGHT_SCRIM: "",
  PICTURE_SCRIM: "",
}));
vi.mock("./components/Briefing", () => ({
  BriefingProse: (props: {
    children: string;
    campaignId?: string;
    gameOrigin?: unknown;
    files?: unknown;
  }) => {
    h.prose.push({
      text: props.children,
      campaignId: props.campaignId,
      gameOrigin: props.gameOrigin,
      files: props.files,
    });
    return <div data-testid="prose">{props.children}</div>;
  },
}));
vi.mock("./components/PhaseCard", () => ({
  PhaseCard: ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock("./components/RunDifficulty", () => ({
  RunDifficulty: ({ disabled }: { disabled?: boolean }) => (
    <button type="button" data-testid="difficulty" disabled={disabled} />
  ),
}));
vi.mock("../../content/pages/components/ReplayHistoryList", () => ({
  ReplayHistoryList: () => <div />,
}));
vi.mock("../../play/config", () => ({
  usePreferredTarget: () => ({ target: undefined }),
}));
vi.mock("../../content/config", () => ({ invalidateMapPreview: () => {} }));

const { default: MissionBriefingPage } = await import("./MissionBriefingPage");

function page() {
  return (
    <MemoryRouter initialEntries={["/campaign/c1/m1"]}>
      <Routes>
        <Route
          path="/campaign/:id/:missionId"
          element={<MissionBriefingPage />}
        />
      </Routes>
    </MemoryRouter>
  );
}

function open(mission: Record<string, unknown> = {}) {
  h.mission = {
    id: "m1",
    title: "Second",
    briefing: "Defend the pass.",
    objectives: [],
    snapshot: { gameName: "Game 1", mapName: "Map" },
    ...mission,
  };
  return render(page());
}

/** Change what the run reports and draw the page again. */
function runNow(
  view: ReturnType<typeof render>,
  changes: Record<string, unknown>,
) {
  h.run = { ...h.run, ...changes };
  view.rerender(page());
}

const panel = () => screen.queryByTestId("launching-panel");
const status = () => screen.getByRole("status").textContent;
const start = () => screen.getByRole("button", { name: /Start mission|Game/ });

beforeEach(() => {
  h.prose = [];
  h.run = {
    needs: [],
    unfinished: null,
    phase: "briefing",
    leftOut: [],
    canStart: true,
    launching: false,
    running: false,
    stage: undefined,
    variesByDifficulty: true,
    start: () => {},
  };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("the launching panel", () => {
  it("is not there before Start, and the briefing is", () => {
    open();
    expect(panel()).toBeNull();
    expect(screen.getByTestId("prose")).toBeTruthy();
  });

  it.each([
    ["preparing", false, "Preparing the mission"],
    ["engine", false, "Starting the game"],
    ["engine", true, "Game running"],
    ["finishing", false, "Saving the result"],
  ])("at the %s stage (running: %s) says %j", (stage, running, line) => {
    h.run = { ...h.run, launching: true, running, stage };
    open();
    expect(status()).toBe(line);
    expect(
      within(screen.getByTestId("launching-panel")).getByRole("heading", {
        name: "Second",
      }),
    ).toBeTruthy();
  });

  it("says a game is running when this page did not record the launch", () => {
    h.run = { ...h.run, running: true, stage: undefined };
    open();
    expect(status()).toBe("Game running");
  });

  it("takes the briefing's place", () => {
    h.run = { ...h.run, launching: true, stage: "preparing" };
    open();
    expect(screen.queryByTestId("prose")).toBeNull();
  });

  it("changes its line as the launch moves on", () => {
    h.run = { ...h.run, launching: true, stage: "preparing" };
    const view = open();
    expect(status()).toBe("Preparing the mission");
    runNow(view, { stage: "engine" });
    expect(status()).toBe("Starting the game");
    runNow(view, { running: true });
    expect(status()).toBe("Game running");
    runNow(view, { running: false, stage: "finishing" });
    expect(status()).toBe("Saving the result");
  });

  it("disables the start bar's controls while it shows", () => {
    h.run = { ...h.run, launching: true, stage: "preparing" };
    open();
    expect((start() as HTMLButtonElement).disabled).toBe(true);
    expect(
      (
        screen.getByRole("button", {
          name: "Battle history",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      (screen.getByTestId("difficulty") as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("leaves them enabled before Start", () => {
    open();
    expect((start() as HTMLButtonElement).disabled).toBe(false);
    expect(
      (
        screen.getByRole("button", {
          name: "Battle history",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
    expect(
      (screen.getByTestId("difficulty") as HTMLButtonElement).disabled,
    ).toBe(false);
  });
});

describe("focus around a launch", () => {
  it("moves from Start to the panel, and back to Start when the launch fails", () => {
    const view = open();
    start().focus();
    expect(document.activeElement).toBe(start());

    runNow(view, { launching: true, stage: "preparing", canStart: false });
    expect(document.activeElement).toBe(screen.getByTestId("launching-panel"));

    runNow(view, {
      launching: false,
      stage: undefined,
      canStart: true,
      error: "The engine would not start",
    });
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(start());
  });
});

describe("a failed launch", () => {
  it("returns the briefing, with the error above the start bar", () => {
    h.run = { ...h.run, launching: true, stage: "preparing" };
    const view = open();
    expect(panel()).toBeTruthy();

    runNow(view, {
      launching: false,
      stage: undefined,
      error: "The engine would not start",
    });
    expect(panel()).toBeNull();
    expect(screen.getByTestId("prose").textContent).toBe("Defend the pass.");
    const error = screen.getByText("The engine would not start");
    const bar = screen.getByTestId("start-bar");
    expect(
      error.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect((start() as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("the voiceover", () => {
  it("pauses when the launch starts, and its audio stays on the page", () => {
    const pause = vi
      .spyOn(HTMLMediaElement.prototype, "pause")
      .mockImplementation(() => {});
    const view = open({ voiceover: { kind: "file", file: "vo.mp3" } });
    expect(document.querySelector("audio")).toBeTruthy();
    pause.mockClear();

    runNow(view, { launching: true, stage: "preparing" });
    expect(pause).toHaveBeenCalled();
    expect(document.querySelector("audio")).toBeTruthy();
  });
});

describe("the debrief", () => {
  const won = { phase: "victory", nextMission: null };

  it("is drawn on the victory card with the briefing's campaign, origin and files", () => {
    h.run = { ...h.run, ...won };
    open({ debrief: "You held the pass." });
    const card = screen.getByTestId("prose");
    expect(card.textContent).toBe("You held the pass.");
    expect(h.prose.at(-1)).toEqual({
      text: "You held the pass.",
      campaignId: "c1",
      gameOrigin: { game: "Game 1" },
      files: [{ name: "map.png" }],
    });
  });

  it("sits between the heading and the buttons", () => {
    h.run = { ...h.run, ...won };
    open({ debrief: "You held the pass." });
    const heading = screen.getByRole("heading", { name: "Victory" });
    const prose = screen.getByTestId("prose");
    const back = screen.getByRole("link", { name: "Back to campaign" });
    expect(
      heading.compareDocumentPosition(prose) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      prose.compareDocumentPosition(back) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("is not shown on a defeat", () => {
    h.run = { ...h.run, phase: "defeat" };
    open({ debrief: "You held the pass." });
    expect(screen.getByRole("heading", { name: "Defeat" })).toBeTruthy();
    expect(screen.queryByTestId("prose")).toBeNull();
    expect(screen.queryByText("You held the pass.")).toBeNull();
  });

  it("is not shown at the result prompt", () => {
    h.run = { ...h.run, phase: "result" };
    open({ debrief: "You held the pass." });
    expect(screen.queryByText("You held the pass.")).toBeNull();
  });

  it("leaves the victory card as it was for a mission with none", () => {
    h.run = { ...h.run, ...won };
    open();
    expect(screen.getByRole("heading", { name: "Victory" })).toBeTruthy();
    expect(screen.queryByTestId("prose")).toBeNull();
  });

  it("leaves the card as it was for a blank debrief", () => {
    h.run = { ...h.run, ...won };
    open({ debrief: "  \n " });
    expect(screen.queryByTestId("prose")).toBeNull();
  });

  it("keeps the Continue and Back buttons", () => {
    h.run = {
      ...h.run,
      ...won,
      nextMission: { id: "m2" },
    };
    open({ debrief: "You held the pass." });
    expect(
      screen.getByRole("link", { name: "Continue" }).getAttribute("href"),
    ).toBe("/campaign/c1/m2");
    expect(screen.getByRole("link", { name: "Back to campaign" })).toBeTruthy();
  });
});
