// @vitest-environment happy-dom
/**
 * Issue #5660. The Units tab: a row for each unit type of the chosen player or
 * side, sorted by any column, and what a type killed and what killed it under
 * its row.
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
    units: [{ name: "tank", fullName: "Heavy Tank" }],
  }),
}));
vi.mock("../../config", () => ({ useUnitsyncUnitBuildpics: () => null }));

const { ReplayUnitStats } = await import("./ReplayUnitStats");

afterEach(() => {
  cleanup();
  STATS = null;
});

const info = {
  durationSec: 300,
  players: [
    { name: "Ann", team: 0, allyTeam: 0, spectator: false },
    { name: "Cat", team: 2, allyTeam: 0, spectator: false },
    { name: "Ben", team: 1, allyTeam: 1, spectator: false },
  ],
  ais: [],
  winnersKnown: false,
  winningAllyTeams: [],
  mapName: "Map",
} as unknown as DemoInfo;

function file(): MatchStats {
  return {
    statsVersion: 8,
    gameId: "g",
    loggerVersion: 10,
    recorderVersion: 8,
    framesPerSecond: 30,
    firstFrame: 0,
    lastFrame: 9000,
    missing: [],
    unitTypes: {
      name: ["tank", "bot", "mex"],
      class: ["offence", "offence", "economy"],
      metal: [100, 50, 50],
      energy: [1000, 500, 500],
      icon: [null, null, null],
      mobile: [true, true, false],
    },
    kills: {
      frame: [100, 200, 300],
      unit: [1, 2, 3],
      type: [1, 1, 0],
      team: [1, 1, 0],
      killer: [10, 10, 20],
      killerType: [0, 0, 1],
      killerTeam: [0, 0, 1],
      metal: [50, 50, 100],
      energy: [500, 500, 1000],
    },
    teamUnitTypes: {
      team: [0, 0, 1, 2],
      type: [0, 2, 1, 0],
      built: [3, 2, 4, 1],
      lost: [1, 0, 2, 0],
      kills: [2, 0, 1, 0],
      killedMetal: [100, 0, 100, 0],
      killedEnergy: [1000, 0, 1000, 0],
      damageDealt: [900, 0, 400, 0],
      damageTaken: [400, 0, 900, 0],
    },
    matchups: {
      team: [0, 1],
      type: [0, 1],
      targetTeam: [1, 0],
      targetType: [1, 0],
      damage: [900, 400],
      kills: [2, 1],
      killedMetal: [100, 100],
      killedEnergy: [1000, 1000],
    },
  };
}

let n = 0;
async function mount() {
  const gameId = `u${String(++n).padStart(31, "0")}`;
  render(
    <MemoryRouter>
      <ReplayUnitStats info={{ ...info, gameId }} />
    </MemoryRouter>,
  );
  await act(async () => {});
}

const bodyRows = () =>
  [...document.querySelectorAll<HTMLElement>("tbody tr[data-type]")].filter(
    (tr) => tr.closest("[data-matchups]") === null,
  );
const cell = (row: HTMLElement, column: string) =>
  row.querySelector(`[data-column="${column}"]`)?.textContent;

describe("ReplayUnitStats", () => {
  it("lists the first player's unit types, most value killed first", async () => {
    STATS = file();
    await mount();
    const rows = bodyRows();
    expect(rows.map((r) => r.dataset.type)).toEqual(["0", "2"]);
    const tank = rows[0];
    expect(tank.textContent).toContain("Heavy Tank");
    expect(cell(tank, "built")).toBe("3");
    expect(cell(tank, "kills")).toBe("2");
    expect(cell(tank, "killedMetal")).toBe("100");
    expect(cell(tank, "lostMetal")).toBe("100");
    expect(cell(tank, "dealt")).toBe("900");
    // 100 metal killed for 300 spent.
    expect(cell(tank, "perMetal")).toBe("0.33");
  });

  it("shows zeros, not blanks, for a type that was built and did nothing", async () => {
    STATS = file();
    await mount();
    const mex = bodyRows()[1];
    for (const column of [
      "lost",
      "kills",
      "killedMetal",
      "lostMetal",
      "dealt",
      "taken",
    ])
      expect(cell(mex, column)).toBe("0");
    expect(cell(mex, "perMetal")).toBe("0.00");
  });

  it("sorts by a column when its heading is pressed", async () => {
    STATS = file();
    await mount();
    const built = screen.getByRole("button", { name: /^Built/ });
    act(() => fireEvent.click(built));
    expect(bodyRows().map((r) => r.dataset.type)).toEqual(["0", "2"]);
    act(() => fireEvent.click(built));
    expect(bodyRows().map((r) => r.dataset.type)).toEqual(["2", "0"]);
    expect(built.closest("th")?.getAttribute("aria-sort")).toBe("ascending");
  });

  it("opens what a type killed and what killed it under its row", async () => {
    STATS = file();
    await mount();
    const open = screen.getByRole("button", { name: /Heavy Tank/ });
    act(() => fireEvent.click(open));
    expect(open.getAttribute("aria-expanded")).toBe("true");
    const killed = document.querySelector(
      '[data-matchups="killed"]',
    ) as HTMLElement;
    const bot = killed.querySelector('tr[data-type="1"]') as HTMLElement;
    expect(cell(bot, "kills")).toBe("2");
    expect(cell(bot, "damage")).toBe("900");
    const by = document.querySelector(
      '[data-matchups="killedBy"]',
    ) as HTMLElement;
    expect(within(by).getByText("bot")).toBeTruthy();
  });

  it("gives a name cut short its full name on hover (#5728)", async () => {
    STATS = file();
    await mount();
    const open = screen.getByRole("button", { name: /Heavy Tank/ });
    const name = within(open).getByText("Heavy Tank");
    expect(name.getAttribute("title")).toBe("Heavy Tank");
  });

  it("hides the damage columns for a log from before damage was recorded", async () => {
    const stats = file();
    stats.loggerVersion = 4;
    delete stats.matchups?.damage;
    stats.missing = ["matchups.damage"];
    STATS = stats;
    await mount();
    expect(document.querySelector('[data-column="dealt"]')).toBeNull();
    act(() =>
      fireEvent.click(screen.getByRole("button", { name: /Heavy Tank/ })),
    );
    expect(document.querySelector('[data-column="damage"]')).toBeNull();
    expect(
      document.querySelector('[data-matchups="killed"] [data-column="kills"]')
        ?.textContent,
    ).toBe("2");
  });

  it("says why when the replay has no stats file", async () => {
    await mount();
    expect(screen.getByText("Not analysed")).toBeTruthy();
  });
});
