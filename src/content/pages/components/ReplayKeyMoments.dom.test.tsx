// @vitest-environment happy-dom
/**
 * Issue #5659. The timeline dock's Key moments lane: a mark at each moment's
 * frame that says which side gained and by how much, and moves the clock to
 * the moment when pressed. A moment in a battle picks that battle too.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DemoInfo, MatchStats } from "../../bindings";
import { advantageFile } from "../../replayAdvantage.testhelper";

let STATS: MatchStats | null = null;

vi.mock("../../bindings", async () => {
  const actual =
    await vi.importActual<Record<string, unknown>>("../../bindings");
  return {
    ...actual,
    contentReplayMatchStats: () =>
      Promise.resolve(
        STATS
          ? { stats: STATS, unavailable: null }
          : {
              stats: null,
              unavailable: { reason: "noAnalysis", message: "Not analysed" },
            },
      ),
  };
});
// The dock's other lanes and its engine button read sources this test has no
// use for.
vi.mock("../../useReplayTimelineMarks", () => ({
  useReplayTimelineMarks: () => ({
    marks: [],
    kills: { status: "ready", reason: null },
  }),
}));
vi.mock("./ReplayMetricLane", () => ({
  useMetricLane: () => null,
  MetricLaneLabel: () => null,
  MetricLanePlot: () => null,
}));
vi.mock("./ReplayHeatWindow", () => ({
  useHeatWindowLane: () => null,
  HeatWindowLabel: () => null,
  HeatWindowPlot: () => null,
}));
vi.mock("./OpenInEngineButton", () => ({ OpenInEngineButton: () => null }));

const { ReplayTimelineDock } = await import("./ReplayTimelineDock");
const { ReplayBattlesProvider, useReplayBattles } = await import(
  "../../useReplayBattles"
);
const { MatchClockProvider, useMatchClock } = await import(
  "../../useMatchClock"
);
const { SeriesEmphasisProvider } = await import("../../useSeriesEmphasis");

const info = {
  // 600 seconds, frames 0 to 18000, so the clock's range holds every moment.
  durationSec: 600,
  players: [
    { name: "Ann", team: 0, allyTeam: 0, spectator: false },
    { name: "Ben", team: 1, allyTeam: 1, spectator: false },
  ],
  ais: [],
  winnersKnown: false,
  winningAllyTeams: [],
  mapName: "Map",
  engineVersion: "2025.06.12",
} as unknown as DemoInfo;

let clock: ReturnType<typeof useMatchClock>;
let battles: ReturnType<typeof useReplayBattles>;
function Probe() {
  clock = useMatchClock();
  battles = useReplayBattles();
  return null;
}

let n = 0;
async function mount() {
  const gameId = `m${String(++n).padStart(31, "0")}`;
  const match = { ...info, gameId };
  render(
    <MemoryRouter>
      <SeriesEmphasisProvider>
        <MatchClockProvider durationSec={info.durationSec}>
          <ReplayBattlesProvider gameId={gameId}>
            <Probe />
            <ReplayTimelineDock
              info={match}
              replayPath="/replays/a.sdfz"
              showStats
              watch={{ kind: "recorded" }}
              dependencyBlock={null}
            />
          </ReplayBattlesProvider>
        </MatchClockProvider>
      </SeriesEmphasisProvider>
    </MemoryRouter>,
  );
  await act(async () => {});
}

const lane = () => screen.queryByRole("group", { name: "Key moments" });

beforeEach(() => {
  // Tall enough for every lane, and wide enough for a column per moment.
  vi.stubGlobal("innerHeight", 1000);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    left: 0,
    top: 0,
    right: 1000,
    bottom: 100,
    width: 1000,
    height: 100,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  STATS = null;
});

describe("the Key moments lane", () => {
  it("says which side gained and by how much at each moment", async () => {
    STATS = advantageFile();
    await mount();
    const marks = lane()?.querySelectorAll("button") ?? [];
    expect([...marks].map((b) => b.getAttribute("aria-label"))).toEqual([
      "Team 2 gained 5.5 points of army value share, 4:55",
      "Team 1 gained 17.6 points of army value share, 5:10",
    ]);
  });

  it("sets the clock to a moment's frame when it is pressed", async () => {
    STATS = advantageFile();
    await mount();
    act(() => {
      fireEvent.click(
        screen.getByRole("button", { name: /^Team 2 gained 5\.5 points/ }),
      );
    });
    expect(clock.clock.frame).toBe(8850);
    expect(battles?.chosen).toBeNull();
  });

  it("picks the battle a moment was in, and stays at the moment", async () => {
    STATS = advantageFile();
    await mount();
    act(() => {
      fireEvent.click(
        screen.getByRole("button", { name: /^Team 1 gained 17\.6 points/ }),
      );
    });
    expect(clock.clock.frame).toBe(9300);
    expect(battles?.chosen).toBe(1);
    expect(battles?.focus?.index).toBe(1);
  });

  it("is not there for a file with no key moments", async () => {
    const file = advantageFile();
    delete file.keyMoments;
    STATS = file;
    await mount();
    expect(lane()).toBeNull();
    expect(screen.queryByText("Key moments")).toBeNull();
  });
});
