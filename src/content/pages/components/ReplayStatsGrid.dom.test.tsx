// @vitest-environment happy-dom
/**
 * Issue #5648. The stats grid under the roster: each team's figures from the
 * match stats file at the match clock's time, shaded against the other teams,
 * and dimmed when the roster hides the team from the chart.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  DemoInfo,
  DemoTrailer,
  MatchStats,
  Metric,
  MetricKey,
  TeamStatSample,
} from "../../bindings";

let STATS: MatchStats | null = null;
let PENDING = false;
let TRAILER: DemoTrailer;
let METRICS: Metric[] = [];

vi.mock("../../bindings", async () => {
  const actual =
    await vi.importActual<Record<string, unknown>>("../../bindings");
  return {
    ...actual,
    contentReplayTrailer: () => Promise.resolve({ trailer: TRAILER }),
    contentMetricRegistry: () => Promise.resolve({ metrics: METRICS }),
    contentReplayMatchStats: () =>
      PENDING
        ? new Promise(() => {})
        : Promise.resolve(
            STATS
              ? { stats: STATS, unavailable: null }
              : {
                  stats: null,
                  unavailable: {
                    reason: "noAnalysis",
                    message: "Not analysed yet",
                  },
                },
          ),
  };
});
vi.mock("@picoframe/frame", async (orig) => ({
  ...(await orig<typeof import("@picoframe/frame")>()),
  useTheme: () => ({ resolved: "dark" }),
}));
vi.mock("../../usePrimaryPlayer", () => ({ usePrimaryPlayer: () => "" }));
vi.mock("@/hub/config", async (orig) => ({
  ...(await orig<typeof import("@/hub/config")>()),
  useTrustedHubUrl: () => null,
}));
vi.mock("@/hub/replaysOnHub", async (orig) => ({
  ...(await orig<typeof import("@/hub/replaysOnHub")>()),
  useReplaysOnHub: () => ({}),
}));
vi.mock("recharts", () => {
  const Wrap = ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  );
  const Nothing = () => null;
  return {
    ResponsiveContainer: Wrap,
    LineChart: Wrap,
    Line: Nothing,
    CartesianGrid: Nothing,
    Legend: Nothing,
    Tooltip: Nothing,
    XAxis: Nothing,
    YAxis: Nothing,
    usePlotArea: () => undefined,
    useXAxisScale: () => undefined,
    useXAxisInverseScale: () => undefined,
    useYAxisScale: () => undefined,
  };
});

const { ReplayStatsGrid } = await import("./ReplayStatsGrid");
const { ReplayRoster } = await import("./ReplayRoster");
const { MatchStatsSection } = await import("./MatchStatsSection");
const { SeriesEmphasisProvider } = await import("../../useSeriesEmphasis");
const { MatchClockProvider, useMatchClock } = await import(
  "../../useMatchClock"
);

afterEach(() => {
  cleanup();
  STATS = null;
  PENDING = false;
});

/** No metric is named here: `metricRegistry.test.ts` forbids it. */
function sample(frame: number): TeamStatSample {
  return {
    frame,
    metalUsed: 0,
    energyUsed: 0,
    metalProduced: 0,
    energyProduced: 0,
    metalExcess: 0,
    energyExcess: 0,
    metalReceived: 0,
    energyReceived: 0,
    metalSent: 0,
    energySent: 0,
    damageDealt: 0,
    damageReceived: 0,
    unitsProduced: 0,
    unitsDied: 0,
    unitsReceived: 0,
    unitsSent: 0,
    unitsCaptured: 0,
    unitsOutCaptured: 0,
    unitsKilled: 0,
  };
}
const KEYS = Object.keys(sample(0)).filter((k) => k !== "frame") as MetricKey[];
/** Stands in for damage dealt: the grid picks it as the damage headline. */
const DAMAGE_KEY = KEYS[0];

const statsFile = (): MatchStats => ({
  statsVersion: 3,
  gameId: "a".repeat(32),
  loggerVersion: 1,
  recorderVersion: 1,
  framesPerSecond: 30,
  firstFrame: 0,
  lastFrame: 3600,
  missing: [],
  composition: {
    frame: [0, 0, 1800],
    team: [0, 1, 1],
    type: [0, 0, 0],
    why: [1, 1, 1],
    built: [1, 1, 1],
    building: [0, 0, 0],
  },
  value: {
    step: 30,
    classes: ["offence", "economy"],
    teams: [0, 1],
    alive: {
      // 121 samples, team 0 worth 100 throughout, team 1 worth 100 then 200.
      metal: [
        [Array(121).fill(100), Array(121).fill(0)],
        [
          Array.from({ length: 121 }, (_, i) => (i < 60 ? 100 : 200)),
          Array(121).fill(0),
        ],
      ],
      energy: [
        [[], []],
        [[], []],
      ],
    },
    production: { metal: [[], []], energy: [[], []] },
  },
  kills: {
    frame: [2400],
    unit: [3],
    type: [0],
    team: [0],
    killer: [4],
    killerType: [0],
    killerTeam: [1],
    metal: [100],
    energy: [0],
  },
});

const info = {
  gameId: "a".repeat(32),
  durationSec: 120,
  players: [
    { name: "Ann", team: 0, allyTeam: 0, spectator: false },
    { name: "Ben", team: 1, allyTeam: 1, spectator: false },
  ],
  ais: [],
  winnersKnown: false,
  winningAllyTeams: [],
  mapName: "Map",
} as unknown as DemoInfo;

let clock: ReturnType<typeof useMatchClock>;
function ClockProbe() {
  clock = useMatchClock();
  return null;
}

let path = 0;
function mount(url = "/") {
  const replayPath = `/replays/grid-${++path}.sdfz`;
  // The file is kept per game id, so each mount is a match of its own.
  const match = { ...info, gameId: String(path).padStart(32, "0") };
  TRAILER = {
    winningAllyTeams: [],
    teamStatPeriodSec: 60,
    teams: [0, 1].map((team) => ({
      team,
      samples: [
        sample(0),
        { ...sample(1800), [DAMAGE_KEY]: 10 + team },
        { ...sample(3600), [DAMAGE_KEY]: 50 + team },
      ],
    })),
  };
  METRICS = [
    {
      key: DAMAGE_KEY,
      label: "Damage",
      group: "military",
      unit: "damage",
      roster: true,
      headline: true,
      surfaced: true,
    },
  ];
  return render(
    <MemoryRouter initialEntries={[url]}>
      <MatchClockProvider durationSec={info.durationSec}>
        <ClockProbe />
        <SeriesEmphasisProvider>
          <ReplayRoster info={info} replayPath={replayPath} />
          <ReplayStatsGrid info={match} replayPath={replayPath} />
          <MatchStatsSection info={info} replayPath={replayPath} part="chart" />
        </SeriesEmphasisProvider>
      </MatchClockProvider>
    </MemoryRouter>,
  );
}

const grid = () =>
  screen.getByRole("heading", { name: /^Teams/ }).parentElement as HTMLElement;
const cell = (team: number, column: string) =>
  grid().querySelector<HTMLElement>(
    `tr[data-team="${team}"] td[data-column="${column}"]`,
  ) as HTMLElement;

describe("ReplayStatsGrid", () => {
  it("shows the end of the match before the clock has a time", async () => {
    STATS = statsFile();
    mount();
    await screen.findByRole("heading", { name: "Teams at 2:00" });
    expect(cell(1, "total").textContent).toBe("200");
    expect(cell(1, "units").textContent).toBe("2");
    expect(cell(0, "lost").textContent).toBe("1");
    expect(cell(1, "killed").textContent).toBe("1");
    expect(cell(1, "damage").textContent).toBe("51");
  });

  it("follows the clock", async () => {
    STATS = statsFile();
    mount("/?frame=900");
    await screen.findByRole("heading", { name: "Teams at 0:30" });
    expect(cell(1, "total").textContent).toBe("100");
    expect(cell(1, "units").textContent).toBe("1");
    expect(cell(1, "damage").textContent).toBe("0");
    act(() => clock.playback.seek(2000));
    await screen.findByRole("heading", { name: "Teams at 1:06" });
    expect(cell(1, "total").textContent).toBe("200");
    expect(cell(1, "units").textContent).toBe("2");
    expect(cell(0, "lost").textContent).toBe("0");
    expect(cell(1, "damage").textContent).toBe("11");
  });

  it("shades the best team in each column, where fewer is better for losses", async () => {
    STATS = statsFile();
    mount();
    await screen.findByRole("heading", { name: "Teams at 2:00" });
    expect(cell(1, "total").style.backgroundColor).not.toBe("");
    expect(cell(0, "total").style.backgroundColor).toBe("");
    expect(cell(1, "lost").style.backgroundColor).not.toBe("");
    expect(cell(0, "lost").style.backgroundColor).toBe("");
    // Equal figures shade nobody.
    expect(cell(0, "economy").style.backgroundColor).toBe("");
    expect(cell(1, "economy").style.backgroundColor).toBe("");
  });

  it("dims a team the roster hides from the chart", async () => {
    STATS = statsFile();
    mount();
    await screen.findByRole("heading", { name: "Teams at 2:00" });
    const box = await screen.findByRole("checkbox", {
      name: "Show Ann on the chart",
    });
    expect(grid().querySelector('tr[data-team="0"]')?.className).not.toContain(
      "opacity-60",
    );
    fireEvent.click(box);
    expect(grid().querySelector('tr[data-team="0"]')?.className).toContain(
      "opacity-60",
    );
  });

  it("says why there are no figures", async () => {
    mount();
    expect(await within(grid()).findByText("Not analysed yet")).toBeTruthy();
  });

  it("shows that it is working while the file is made", () => {
    PENDING = true;
    mount();
    expect(within(grid()).getByText("Working out the figures…")).toBeTruthy();
  });
});
