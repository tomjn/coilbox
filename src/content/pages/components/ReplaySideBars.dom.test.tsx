// @vitest-environment happy-dom
/**
 * Issue #5658. Side against side at the match clock's time: each side's amount
 * and share of total value, army value, production and value killed.
 */
import { act, cleanup, render, screen } from "@testing-library/react";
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

const { ReplaySideBars } = await import("./ReplaySideBars");
const { MatchClockProvider, useMatchClock } = await import(
  "../../useMatchClock"
);

afterEach(() => {
  cleanup();
  STATS = null;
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
/** Stand in for metal and energy produced: picked by their unit. */
const METAL_KEY = KEYS[0];
const ENERGY_KEY = KEYS[1];

const SAMPLES = 121;
const statsFile = (): MatchStats => ({
  statsVersion: 3,
  gameId: "a".repeat(32),
  loggerVersion: 1,
  recorderVersion: 1,
  framesPerSecond: 30,
  firstFrame: 0,
  lastFrame: 3600,
  missing: [],
  composition: undefined,
  value: {
    step: 30,
    classes: ["offence", "economy"],
    teams: [0, 1, 2],
    alive: {
      // Team 0 has 100 of army, team 1 100 then 200, team 2 50 of economy.
      metal: [
        [Array(SAMPLES).fill(100), Array(SAMPLES).fill(0)],
        [
          Array.from({ length: SAMPLES }, (_, i) => (i < 60 ? 100 : 200)),
          Array(SAMPLES).fill(0),
        ],
        [Array(SAMPLES).fill(0), Array(SAMPLES).fill(50)],
      ],
      energy: [
        [[], []],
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
  durationSec: 120,
  players: [
    { name: "Ann", team: 0, allyTeam: 0, spectator: false },
    { name: "Ben", team: 1, allyTeam: 1, spectator: false },
    { name: "Cat", team: 2, allyTeam: 2, spectator: false },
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
  const replayPath = `/replays/sides-${++path}.sdfz`;
  const match = { ...info, gameId: `s${String(path).padStart(31, "0")}` };
  // Team t makes (t + 1) * 10 metal a second, sampled every 30 seconds, and
  // no energy.
  TRAILER = {
    winningAllyTeams: [],
    teamStatPeriodSec: 30,
    teams: [0, 1, 2].map((team) => ({
      team,
      samples: [0, 900, 1800, 2700, 3600].map((frame) => ({
        ...sample(frame),
        [METAL_KEY]: ((team + 1) * 10 * frame) / 30,
      })),
    })),
  };
  METRICS = [
    {
      key: METAL_KEY,
      label: "Metal",
      group: "economy",
      unit: "metal",
      roster: true,
      headline: false,
      surfaced: true,
    },
    {
      key: ENERGY_KEY,
      label: "Energy",
      group: "economy",
      unit: "energy",
      roster: true,
      headline: false,
      surfaced: true,
    },
  ];
  return render(
    <MemoryRouter initialEntries={[url]}>
      <MatchClockProvider durationSec={info.durationSec}>
        <ClockProbe />
        <ReplaySideBars info={match} replayPath={replayPath} />
      </MatchClockProvider>
    </MemoryRouter>,
  );
}

const row = (name: string) =>
  document.querySelector<HTMLElement>(`[data-row="${name}"]`);
const sharesOf = (name: string) =>
  [...(row(name)?.querySelectorAll("[data-share]") ?? [])].map(
    (s) => s.textContent,
  );
const widths = (name: string) =>
  [...(row(name)?.querySelectorAll<HTMLElement>("[data-segment]") ?? [])].map(
    (s) => s.style.width,
  );

describe("ReplaySideBars", () => {
  it("shares each figure out between three sides at the end of the match", async () => {
    STATS = statsFile();
    mount();
    await screen.findByRole("heading", { name: "Sides at 2:00" });
    expect(row("total")?.querySelector("[data-total]")?.textContent).toBe(
      "350",
    );
    expect(sharesOf("total")).toEqual(["28.57%", "57.14%", "14.29%"]);
    expect(widths("total")).toEqual(["28.57%", "57.14%", "14.29%"]);
    // Army leaves out team 2's economy, so side 2 has no segment.
    expect(sharesOf("army")).toEqual(["33.33%", "66.67%", "0%"]);
    expect(widths("army")).toEqual(["33.33%", "66.67%"]);
    expect(await screen.findByText("Metal produced a minute")).toBeTruthy();
    expect(sharesOf("metal")).toEqual(["16.67%", "33.33%", "50%"]);
    expect(row("metal")?.querySelector("[data-total]")?.textContent).toBe(
      "3,600",
    );
    expect(sharesOf("valueKilled")).toEqual(["0%", "100%", "0%"]);
  });

  it("draws an empty bar and no percentages for a row whose total is zero", async () => {
    STATS = statsFile();
    mount();
    await screen.findByText("Energy produced a minute");
    expect(row("energy")?.querySelector("[data-total]")?.textContent).toBe("0");
    expect(widths("energy")).toEqual([]);
    expect(sharesOf("energy")).toEqual([]);
  });

  it("follows the clock", async () => {
    STATS = statsFile();
    mount("/?frame=900");
    await screen.findByRole("heading", { name: "Sides at 0:30" });
    expect(sharesOf("total")).toEqual(["40%", "40%", "20%"]);
    expect(sharesOf("valueKilled")).toEqual([]);
    act(() => clock.playback.seek(2400));
    await screen.findByRole("heading", { name: "Sides at 1:20" });
    expect(sharesOf("total")).toEqual(["28.57%", "57.14%", "14.29%"]);
    expect(sharesOf("valueKilled")).toEqual(["0%", "100%", "0%"]);
  });

  it("leaves value killed out for a file with no kills", async () => {
    STATS = { ...statsFile(), kills: undefined };
    mount();
    await screen.findByRole("heading", { name: "Sides at 2:00" });
    expect(row("total")).not.toBeNull();
    expect(row("valueKilled")).toBeNull();
  });

  it("draws nothing without a stats file", async () => {
    mount();
    await act(async () => {});
    expect(screen.queryByRole("heading", { name: /^Sides/ })).toBeNull();
  });
});
