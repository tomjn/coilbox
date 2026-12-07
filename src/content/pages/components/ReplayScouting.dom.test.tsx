// @vitest-environment happy-dom
/**
 * Issue #5748. The Summary tab's Scouting block: each side's first sight of
 * each enemy unit type, earliest first, and choosing a row moves the match
 * clock to its frame. A file with no scouting part shows nothing.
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
import { battlesFile } from "../../replayBattles.testhelper";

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

const { ReplayScouting } = await import("./ReplayScouting");
const { MatchClockProvider, useMatchClock } = await import(
  "../../useMatchClock"
);

afterEach(() => {
  cleanup();
  STATS = null;
});

const info = {
  durationSec: 600,
  players: [
    { name: "Ann", team: 0, allyTeam: 0, spectator: false },
    { name: "Ben", team: 1, allyTeam: 1, spectator: false },
  ],
  ais: [],
  winnersKnown: false,
  winningAllyTeams: [],
  mapName: "Map",
} as unknown as DemoInfo;

/** The battles file, with side 0 seeing the tank at 5:00 and the raider at
 *  1:00, side 1 seeing the commander at 2:00, and the tank never seen by 1. */
function scoutedFile(): MatchStats {
  return {
    ...battlesFile(),
    statsVersion: 9,
    scouting: {
      types: {
        side: [0, 0, 0, 1, 1],
        type: [2, 1, 0, 0, 2],
        seen: [9000, 1800, null, 3600, null],
        radar: [9000, 1800, 600, 3600, null],
      },
      teams: {
        side: [0, 1],
        team: [1, 0],
        startUnit: [null, 3600],
        building: [null, null],
      },
    },
  };
}

let clock: ReturnType<typeof useMatchClock>;
function Probe() {
  clock = useMatchClock();
  return null;
}

let n = 0;
async function mount() {
  const gameId = `s${String(++n).padStart(31, "0")}`;
  render(
    <MemoryRouter>
      <MatchClockProvider durationSec={info.durationSec}>
        <Probe />
        <ReplayScouting info={{ ...info, gameId }} />
      </MatchClockProvider>
    </MemoryRouter>,
  );
  await act(async () => {});
}

describe("ReplayScouting", () => {
  it("lists each side's first sight of each enemy type, earliest first", async () => {
    STATS = scoutedFile();
    await mount();
    const side0 = screen.getByRole("region", { name: "Team 1" });
    const rows = within(side0).getAllByRole("button");
    expect(rows.map((r) => r.textContent)).toEqual([
      "1:00raider",
      "5:00Heavy Tank",
    ]);
    const side1 = screen.getByRole("region", { name: "Team 2" });
    expect(within(side1).getAllByRole("button")).toHaveLength(1);
  });

  it("moves the clock to a row's frame when it is chosen", async () => {
    STATS = scoutedFile();
    await mount();
    const side0 = screen.getByRole("region", { name: "Team 1" });
    fireEvent.click(within(side0).getByRole("button", { name: /Heavy Tank/ }));
    expect(clock.clock.frame).toBe(9000);
  });

  it("shows nothing for a file with no scouting part", async () => {
    STATS = battlesFile();
    await mount();
    expect(screen.queryByText("Scouting")).toBeNull();
  });
});
