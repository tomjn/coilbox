// @vitest-environment happy-dom
/**
 * Issue #5649. What each player owned at the match clock's time: a block for
 * each player, a value bar and a tile for each unit type.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DemoInfo, MatchStats } from "../../bindings";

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
vi.mock("../../useReplayUnits", () => ({
  useReplayUnits: () => ({
    selected: null,
    source: null,
    picturesArchive: undefined,
    units: [{ name: "tank", fullName: "Light Tank" }],
  }),
}));
vi.mock("../../config", () => ({ useUnitsyncUnitBuildpics: () => null }));

const { ReplayArmies } = await import("./ReplayArmies");
const { MatchClockProvider, useMatchClock } = await import(
  "../../useMatchClock"
);

afterEach(() => {
  cleanup();
  STATS = null;
});

// Ann (team 0) starts a commander and builds a tank at frame 300. She gives
// the tank to Ben (team 1) at frame 1800, and Ben loses his commander at 2400.
const statsFile = (): MatchStats => ({
  statsVersion: 3,
  gameId: "a".repeat(32),
  loggerVersion: 1,
  recorderVersion: 1,
  framesPerSecond: 30,
  firstFrame: 0,
  lastFrame: 3600,
  missing: [],
  unitTypes: {
    name: ["commander", "tank"],
    class: ["builder", "offence"],
    metal: [1000, 100],
    energy: [2000, 500],
    icon: [null, null],
    mobile: [true, true],
  },
  composition: {
    frame: [0, 0, 0, 0, 150, 300, 1800, 1800, 2400],
    team: [0, 0, 1, 1, 0, 0, 0, 1, 1],
    type: [0, 0, 0, 0, 1, 1, 1, 1, 0],
    why: [0, 1, 0, 1, 0, 1, 3, 4, 2],
    built: [0, 1, 0, 1, 0, 1, -1, 1, -1],
    building: [1, -1, 1, -1, 1, -1, 0, 0, 0],
  },
  value: {
    step: 30,
    classes: ["builder", "offence"],
    teams: [0, 1],
    alive: {
      metal: [
        [Array(121).fill(1000), Array(121).fill(0)],
        [Array(121).fill(1000), Array(121).fill(0)],
      ],
      energy: [
        [[], []],
        [[], []],
      ],
    },
    production: {
      metal: [Array(121).fill(0), Array(121).fill(0)],
      energy: [[], []],
    },
  },
});

const info = {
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

let n = 0;
function mount(url = "/") {
  const match = { ...info, gameId: `r${String(++n).padStart(31, "0")}` };
  return render(
    <MemoryRouter initialEntries={[url]}>
      <MatchClockProvider durationSec={info.durationSec}>
        <ClockProbe />
        <ReplayArmies info={match} />
      </MatchClockProvider>
    </MemoryRouter>,
  );
}

/** Each tile of a team's block: its label and its counts. */
const tilesOf = (team: number) =>
  [
    ...document.querySelectorAll<HTMLElement>(
      `article[data-team="${team}"] li[data-type]`,
    ),
  ].map((li) => ({
    type: Number(li.dataset.type),
    alive: li.querySelector('[data-count="alive"]')?.textContent,
    building: li.querySelector('[data-count="building"]')?.textContent ?? "0",
    lost: li.querySelector('[data-count="lost"]')?.textContent ?? "0",
  }));

describe("ReplayArmies", () => {
  it("counts each player's units at the clock's time", async () => {
    STATS = statsFile();
    mount("/?frame=200");
    await screen.findByRole("heading", { name: "Armies at 0:06" });
    expect(tilesOf(0)).toEqual([
      { type: 0, alive: "1", building: "0", lost: "0" },
      { type: 1, alive: "0", building: "1", lost: "0" },
    ]);
    expect(screen.getByText("Light Tank")).toBeTruthy();
  });

  it("moves a given unit to the receiver's block at the frame it was given", async () => {
    STATS = statsFile();
    mount("/?frame=1770");
    await screen.findByRole("heading", { name: "Armies at 0:59" });
    expect(tilesOf(0).find((t) => t.type === 1)?.alive).toBe("1");
    expect(tilesOf(1).find((t) => t.type === 1)).toBeUndefined();
    act(() => clock.playback.seek(1800));
    await screen.findByRole("heading", { name: "Armies at 1:00" });
    expect(tilesOf(0).find((t) => t.type === 1)).toEqual({
      type: 1,
      alive: "0",
      building: "0",
      lost: "0",
    });
    expect(tilesOf(1).find((t) => t.type === 1)?.alive).toBe("1");
  });

  it("hides unit types a player no longer has any of", async () => {
    STATS = statsFile();
    mount();
    await screen.findByRole("heading", { name: "Armies at 2:00" });
    expect(tilesOf(1).map((t) => t.type)).toEqual([0, 1]);
    expect(tilesOf(1)[0].lost).toBe("1");
    fireEvent.click(screen.getByRole("switch"));
    expect(tilesOf(1).map((t) => t.type)).toEqual([1]);
    expect(tilesOf(0).map((t) => t.type)).toEqual([0]);
  });

  it("splits a player's value in the bar", async () => {
    STATS = statsFile();
    mount();
    await screen.findByRole("heading", { name: "Armies at 2:00" });
    const block = document.querySelector('article[data-team="0"]');
    expect(block?.querySelector('[data-amount="other"]')?.textContent).toBe(
      "1,000",
    );
    expect(block?.querySelector("[data-total]")?.textContent).toBe("1,000");
  });

  it("says why there is nothing without a stats file", async () => {
    mount();
    expect(await screen.findByText("Not analysed")).toBeTruthy();
  });
});
