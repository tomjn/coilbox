// @vitest-environment happy-dom
/**
 * Issue #5657. The Economy tab's block for each player, with its stalls, losses
 * to full storage, idle factory time and idle build power, and the timeline
 * dock's Stalls lane, with a bar at each stall and idle factory of the player
 * or side picked that moves the clock to its start when pressed.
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
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DemoInfo, MatchStats } from "../../bindings";
import {
  altairEconomyFile,
  barEconomyFile,
} from "../../replayEconomy.testhelper";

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
const { ReplayEconomyHealth } = await import("./ReplayEconomyHealth");
const { MatchClockProvider, useMatchClock } = await import(
  "../../useMatchClock"
);
const { SeriesEmphasisProvider } = await import("../../useSeriesEmphasis");

/** Frames 0 to 18000 on the clock, which holds both files' stretches. */
const DURATION_SEC = 600;
const LAST_FRAME = DURATION_SEC * 30;

const info = {
  durationSec: DURATION_SEC,
  players: [
    { name: "Ann", team: 0, allyTeam: 0, spectator: false },
    { name: "Ben", team: 1, allyTeam: 0, spectator: false },
  ],
  ais: [],
  winnersKnown: false,
  winningAllyTeams: [],
  mapName: "Map",
  engineVersion: "2025.06.12",
} as unknown as DemoInfo;

let clock: ReturnType<typeof useMatchClock>;
function Probe() {
  clock = useMatchClock();
  return null;
}

let n = 0;
async function mount(
  what: "dock" | "block",
  players: DemoInfo["players"] = info.players,
) {
  const gameId = `s${String(++n).padStart(31, "0")}`;
  const match = { ...info, players, gameId };
  render(
    <MemoryRouter>
      <SeriesEmphasisProvider>
        <MatchClockProvider durationSec={DURATION_SEC}>
          <Probe />
          {what === "dock" ? (
            <ReplayTimelineDock
              info={match}
              replayPath="/replays/a.sdfz"
              showStats
              watch={{ kind: "recorded" }}
              dependencyBlock={null}
            />
          ) : (
            <ReplayEconomyHealth info={match} />
          )}
        </MatchClockProvider>
      </SeriesEmphasisProvider>
    </MemoryRouter>,
  );
  await act(async () => {});
}

const lane = () => screen.queryByTestId("stalls-lane");
const bars = () => [...(lane()?.querySelectorAll("button") ?? [])];

beforeEach(() => {
  // Tall enough for every lane.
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

describe("the Stalls lane", () => {
  it("puts a bar at each stall's frames for the first player", async () => {
    STATS = altairEconomyFile();
    await mount("dock");
    const s = STATS.economy?.stretches;
    if (!s) throw new Error("no stretches");
    const expected = s.start
      .map((start, i) => ({ start, end: s.end[i], team: s.team[i] }))
      .filter((x, i) => x.team === 0 && s.kind[i] === 1);
    const drawn = bars();
    expect(drawn).toHaveLength(expected.length);
    expected.forEach(({ start, end }, i) => {
      const bar = drawn[i];
      expect(Number(bar.dataset.start)).toBe(start);
      expect(Number(bar.dataset.end)).toBe(end);
      expect(Number.parseFloat(bar.style.left)).toBeCloseTo(
        (start / LAST_FRAME) * 100,
        9,
      );
      expect(Number.parseFloat(bar.style.width)).toBeCloseTo(
        ((end - start) / LAST_FRAME) * 100,
        9,
      );
    });
    expect(bars()[0].getAttribute("aria-label")).toBe(
      "Stalled on energy, 5:54 to 6:08",
    );
  });

  it("moves the clock to a bar's start when it is pressed", async () => {
    STATS = altairEconomyFile();
    await mount("dock");
    act(() => {
      fireEvent.click(
        screen.getByRole("button", { name: "Stalled on energy, 7:11 to 8:07" }),
      );
    });
    expect(clock.clock.frame).toBe(12930);
  });

  it("draws idle factories in a row of their own", async () => {
    STATS = barEconomyFile();
    await mount("dock");
    // Ben is the only player in the file, so the lane opens on him.
    const kinds = bars().map((b) => b.dataset.kind);
    expect(kinds.filter((k) => k === "factory")).toHaveLength(20);
    expect(kinds.filter((k) => k === "energy")).toHaveLength(1);
  });

  it("names the player picked behind its label", async () => {
    STATS = altairEconomyFile();
    await mount("dock");
    expect(screen.getByRole("combobox", { name: "Stalls: Ann" })).toBeTruthy();
  });

  it("is not there for a file with no economy part", async () => {
    const file = altairEconomyFile();
    delete file.economy;
    STATS = file;
    await mount("dock");
    expect(lane()).toBeNull();
  });
});

describe("the Economy tab's block", () => {
  it("shows each player on a side with their totals", async () => {
    STATS = altairEconomyFile();
    await mount("block");
    const side = screen.getByRole("region", { name: "Team 1" });
    const ann = side.querySelector<HTMLElement>("[data-economy-team='0']");
    const ben = side.querySelector<HTMLElement>("[data-economy-team='1']");
    if (!ann || !ben) throw new Error("a player is missing");
    const figure = (el: HTMLElement, id: string) =>
      el.querySelector(`[data-figure='${id}'] dd`)?.textContent;
    expect(within(ann).getByRole("heading").textContent).toBe("Ann");
    // 3948 frames, the four energy stalls added up.
    expect(figure(ann, "stall-energy")).toBe("2:11");
    expect(figure(ann, "stall-metal")).toBe("0:00");
    expect(figure(ann, "lost-metal")).toBe("10,059");
    expect(figure(ann, "lost-energy")).toBe("42,564");
    expect(figure(ann, "idle-factory")).toBe("0:00 (0% of factory time)");
    expect(figure(ann, "idle-builders")).toBe("48%");
    expect(figure(ben, "stall-energy")).toBe("0:10");
  });

  it("puts one player per side in one row, each card naming its side (#5725)", async () => {
    STATS = altairEconomyFile();
    await mount("block", [
      { name: "Ann", team: 0, allyTeam: 0, spectator: false },
      { name: "Ben", team: 1, allyTeam: 1, spectator: false },
    ]);
    expect(screen.queryByRole("region", { name: "Team 1" })).toBeNull();
    const rows = document.querySelectorAll("[data-economy-cards]");
    expect(rows).toHaveLength(1);
    const cards = [
      ...rows[0].querySelectorAll<HTMLElement>(":scope > article"),
    ];
    expect(cards.map((c) => c.dataset.economyTeam)).toEqual(["0", "1"]);
    expect(cards[0].textContent).toContain("Team 1");
    expect(within(cards[0]).getByRole("heading").textContent).toBe("Ann");
    expect(cards[1].textContent).toContain("Team 2");
    expect(within(cards[1]).getByRole("heading").textContent).toBe("Ben");
  });

  it("keeps a side's players together in one grid", async () => {
    STATS = altairEconomyFile();
    await mount("block");
    const side = screen.getByRole("region", { name: "Team 1" });
    const grid = side.querySelector("[data-economy-cards]");
    expect(grid?.querySelectorAll(":scope > article")).toHaveLength(2);
  });

  it("gives idle factory time and its share", async () => {
    STATS = barEconomyFile();
    await mount("block");
    const ben = document.querySelector<HTMLElement>("[data-economy-team='1']");
    // 58732 frames is 1957 seconds, 27% of 216715 frames with a factory.
    expect(
      ben?.querySelector("[data-figure='idle-factory'] dd")?.textContent,
    ).toBe("32:37 (27% of factory time)");
  });

  it("leaves out the resource rows where the file names them missing", async () => {
    const file = altairEconomyFile();
    if (!file.economy) throw new Error("no economy part");
    delete file.economy.stallFrames;
    delete file.economy.excess;
    delete file.economy.excessFrames;
    file.missing = [
      "economy.stallFrames",
      "economy.excess",
      "economy.excessFrames",
    ];
    STATS = file;
    await mount("block");
    const ann = document.querySelector<HTMLElement>("[data-economy-team='0']");
    const figures = [...(ann?.querySelectorAll("[data-figure]") ?? [])].map(
      (el) => el.getAttribute("data-figure"),
    );
    expect(figures).toEqual(["idle-factory", "idle-builders"]);
  });
});
