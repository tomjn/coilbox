// @vitest-environment happy-dom
/**
 * Issue #5656. The Battles tab: a row for each battle, choosing one moves the
 * match clock to its start, and its units by type open under it. The timeline
 * lane's bars sit at the battles' frames.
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

const { ReplayBattles } = await import("./ReplayBattles");
const { BattlesLanePlot } = await import("./ReplayBattlesLane");
const { BattleArea } = await import("./ReplayBattleArea");
const { ReplayBattlesProvider, useReplayBattles } = await import(
  "../../useReplayBattles"
);
const { MatchClockProvider, useMatchClock } = await import(
  "../../useMatchClock"
);
const { performAction } = await import("./ReplayTimelineDock");

afterEach(() => {
  cleanup();
  STATS = null;
});

const info = {
  // 600 seconds, so the clock's range holds every battle.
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

let clock: ReturnType<typeof useMatchClock>;
let battles: ReturnType<typeof useReplayBattles>;
function Probe() {
  clock = useMatchClock();
  battles = useReplayBattles();
  return null;
}

/** The lane as the dock draws it, from the page's battles. */
function Lane() {
  const { range } = useMatchClock();
  const page = useReplayBattles();
  if (!page) return null;
  return (
    <BattlesLanePlot
      spans={page.spans}
      range={range}
      chosen={page.chosen}
      labelId="lane"
      onChoose={page.choose}
    />
  );
}

let n = 0;
async function mount() {
  const gameId = `b${String(++n).padStart(31, "0")}`;
  const match = { ...info, gameId };
  const view = render(
    <MemoryRouter>
      <MatchClockProvider durationSec={info.durationSec}>
        <ReplayBattlesProvider gameId={gameId}>
          <Probe />
          <ReplayBattles info={match} />
          <Lane />
          <BattleArea worldWidth={8192} worldHeight={8192} />
        </ReplayBattlesProvider>
      </MatchClockProvider>
    </MemoryRouter>,
  );
  await act(async () => {});
  return view;
}

describe("ReplayBattles", () => {
  it("lists each battle with its time, length, sides' losses and who lost less", async () => {
    STATS = battlesFile();
    await mount();
    const rows = screen.getAllByRole("listitem").filter((li) => {
      return li.hasAttribute("data-battle");
    });
    expect(rows).toHaveLength(2);
    const first = rows[0];
    expect(within(first).getByRole("button", { name: /Battle 1 at 2:30/ }));
    expect(first.textContent).toContain("Lasted");
    const sides = first.querySelectorAll("tr[data-side]");
    expect(sides).toHaveLength(2);
    expect(sides[0].querySelector("[data-lost]")?.textContent).toBe("13");
    expect(sides[0].textContent).toContain("Ann");
    expect(sides[1].querySelector("[data-present]")?.textContent).toBe("17");
    expect(first.querySelector("[data-least]")?.textContent).toContain(
      "Team 2",
    );
    expect(first.querySelector("[data-wrecks]")?.textContent).toContain("12");
  });

  it("moves the match clock to a battle's first frame when it is chosen", async () => {
    STATS = battlesFile();
    await mount();
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /Battle 2 at/ }));
    });
    expect(clock.clock.frame).toBe(8100);
    expect(battles?.chosen).toBe(1);
    expect(battles?.focus?.index).toBe(1);
    expect(
      document
        .querySelector('li[data-battle="1"]')
        ?.getAttribute("aria-current"),
    ).toBe("true");
  });

  it("labels the map's outline with the battle's number on the tab", async () => {
    STATS = battlesFile();
    await mount();
    for (const index of [0, 1]) {
      const row = document.querySelector(
        `li[data-battle="${index}"]`,
      ) as HTMLElement;
      const choose = within(row).getByRole("button", { name: /^Battle/ });
      const title = choose.textContent ?? "";
      act(() => {
        fireEvent.click(choose);
      });
      const outline = document.querySelector("[data-battle-area]");
      expect(outline?.getAttribute("data-battle-area")).toBe(String(index));
      const label = outline?.querySelector("[data-battle-label]")?.textContent;
      expect(label).toBe(`Battle ${index + 1}`);
      expect(title.startsWith(`${label} at`)).toBe(true);
    }
  });

  it("opens a battle's units by type with what each side brought and lost", async () => {
    STATS = battlesFile();
    await mount();
    const first = document.querySelector('li[data-battle="0"]') as HTMLElement;
    act(() => {
      fireEvent.click(within(first).getByRole("button", { name: /by type/ }));
    });
    const tank = within(first)
      .getByRole("list", { name: "Units of Team 1 in battle 1" })
      .querySelector('[data-type="2"]') as HTMLElement;
    expect(tank.textContent).toContain("Heavy Tank");
    expect(tank.querySelector('[data-count="present"]')?.textContent).toBe("4");
    expect(tank.querySelector('[data-count="lost"]')?.textContent).toBe("3");
  });

  it("asks for the match to be analysed again when the file has no battles", async () => {
    const file = battlesFile();
    delete file.battles;
    STATS = file;
    await mount();
    expect(
      screen.getByText("This match needs analysing again to find its battles."),
    ).toBeTruthy();
    expect(screen.queryByTestId("battles-lane")?.children.length ?? 0).toBe(0);
  });

  it("says why when the replay has no stats file", async () => {
    await mount();
    expect(screen.getByText("Not analysed")).toBeTruthy();
  });
});

describe("the Battles lane", () => {
  it("puts each bar at its battle's frames", async () => {
    STATS = battlesFile();
    await mount();
    // The clock runs over 600 seconds, frames 0 to 18000.
    const bars = screen
      .getByTestId("battles-lane")
      .querySelectorAll<HTMLElement>("button[data-battle]");
    expect(bars).toHaveLength(2);
    expect(bars[0].dataset.start).toBe("4500");
    expect(bars[0].dataset.end).toBe("7199");
    expect(Number.parseFloat(bars[0].style.left)).toBeCloseTo(
      (4500 / 18000) * 100,
    );
    expect(Number.parseFloat(bars[0].style.width)).toBeCloseTo(
      ((7199 - 4500) / 18000) * 100,
    );
    expect(Number.parseFloat(bars[1].style.left)).toBeCloseTo(
      (8100 / 18000) * 100,
    );
  });

  it("moves the clock to a battle's start when its bar is pressed", async () => {
    STATS = battlesFile();
    await mount();
    act(() => {
      fireEvent.click(
        screen.getByRole("button", { name: /Battle 1, 2:30 to/ }),
      );
    });
    expect(clock.clock.frame).toBe(4500);
    expect(battles?.chosen).toBe(0);
  });

  it("is stepped through by the keys that go to the next mark", async () => {
    STATS = battlesFile();
    await mount();
    const stops = (battles?.spans ?? []).map((s) => ({ frame: s.start }));
    const run = (direction: 1 | -1) =>
      act(() =>
        performAction(
          { type: "mark", direction },
          {
            playback: clock.playback,
            clock: clock.clock,
            range: clock.range,
            groups: stops,
          },
        ),
      );
    run(1);
    expect(clock.clock.frame).toBe(4500);
    run(1);
    expect(clock.clock.frame).toBe(8100);
    run(-1);
    expect(clock.clock.frame).toBe(4500);
  });
});
