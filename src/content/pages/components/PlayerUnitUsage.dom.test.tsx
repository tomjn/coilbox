// @vitest-environment happy-dom
import { msg } from "@lingui/core/macro";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/i18n";
import type {
  ReplayUnitOrders,
  StatRecord,
  UnitDatasetEntry,
} from "../../bindings";
import type { PlayerGame } from "../../stats";
import type { UnitCategory } from "../../unitCategory";
import { foldUnitUsage, type ReplayLists } from "../../unitUsage";

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("@picoframe/frame", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
  useTheme: () => ({ resolved: "dark" }),
}));

/** What the hook answers. The section is given the real fold of it. */
let REPLAYS: ReplayUnitOrders[] = [];
let listsFor: (r: ReplayUnitOrders) => ReplayLists = () => ({
  stream: { kind: "none" },
  events: null,
});
let READING = false;
let ERROR: string | null = null;

vi.mock("../../useUnitUsage", () => ({
  useUnitUsage: (games: PlayerGame[], name: string) => ({
    usage: foldUnitUsage(
      games,
      name,
      new Map(REPLAYS.map((r) => [r.path, r])),
      new Set(),
      listsFor,
    ),
    reading: READING,
    error: ERROR,
  }),
}));

const { PlayerUnitUsage } = await import("./PlayerUnitUsage");

afterEach(() => {
  cleanup();
  i18n.loadAndActivate({ locale: "en", messages: {} });
  REPLAYS = [];
  READING = false;
  ERROR = null;
});

const unit = (
  name: string,
  cls: UnitCategory,
  mobile: boolean,
  stats: Record<string, unknown>,
): UnitDatasetEntry =>
  ({
    name,
    fullName: name[0].toUpperCase() + name.slice(1),
    mobile,
    buildOptions: [],
    class: cls,
    stats,
  }) as UnitDatasetEntry;

/** Ids: 1 mex, 2 tank. */
const UNITS = [
  unit("mex", "economy", false, { metalCost: 50, extractsMetal: 1 }),
  unit("tank", "offence", true, { metalCost: 100, weapons: [{}] }),
];

function record(path: string, startTimeMs: number, won?: boolean): StatRecord {
  return {
    filename: path,
    path,
    startTimeMs,
    remixed: false,
    winnersKnown: won !== undefined,
    players: [{ name: "Ann", team: 0, spectator: false, won }],
  } as unknown as StatRecord;
}

function replay(
  path: string,
  mexes: number,
  tanks: number,
  over: Partial<ReplayUnitOrders> = {},
): ReplayUnitOrders {
  return {
    path,
    gameId: path,
    remixed: false,
    gameType: "Game 1.0",
    lastFrame: 9000,
    incomplete: false,
    removals: 0,
    seats: [
      {
        player: 0,
        name: "Ann",
        defs: [
          { def: 1, placed: mexes, queued: 0, units: mexes },
          { def: 2, placed: 0, queued: 1, units: tanks },
        ],
      },
    ],
    fromCache: true,
    ...over,
  };
}

const NAMED: ReplayLists = {
  stream: { kind: "named", units: UNITS, engine: false },
  events: null,
};

function show(records: StatRecord[]) {
  render(
    <PlayerUnitUsage
      records={records}
      playerName="Ann"
      refightFilenames={new Set()}
    />,
  );
}

/** The table's body rows as the text of each cell. */
const body = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((r) => [...r.querySelectorAll("th,td")].map((c) => c.textContent));

describe("PlayerUnitUsage", () => {
  it("lists the units by metal, with games and wins as counts", () => {
    REPLAYS = [replay("a", 2, 5), replay("b", 1, 1), replay("c", 1, 0)];
    listsFor = () => NAMED;
    show([record("a", 1, true), record("b", 2, false), record("c", 3)]);

    expect(screen.getByText("From 3 of 3 games.")).toBeTruthy();
    expect(body()).toEqual([
      ["Tank", "Offence", "3", "6", "600", "1 of 2", "", "", ""],
      ["Mex", "Economy", "3", "4", "200", "1 of 2", "", "", ""],
    ]);
    // Counts with their sample, and no rate.
    expect(document.body.textContent).not.toContain("%");
  });

  it("sorts by a column when its header is pressed", () => {
    REPLAYS = [replay("a", 2, 5)];
    listsFor = () => NAMED;
    show([record("a", 1, true)]);
    const names = () => body().map((cells) => cells[0]);
    expect(names()).toEqual(["Tank", "Mex"]);
    fireEvent.click(screen.getByRole("button", { name: "Unit" }));
    expect(names()).toEqual(["Mex", "Tank"]);
    expect(
      screen
        .getByRole("columnheader", { name: "Unit" })
        .getAttribute("aria-sort"),
    ).toBe("ascending");
  });

  it("shows the metal by kind of unit", () => {
    REPLAYS = [replay("a", 2, 5)];
    listsFor = () => NAMED;
    show([record("a", 1, true)]);
    const split = within(screen.getByTestId("unit-usage-split"));
    expect(split.getByText("Economy")).toBeTruthy();
    expect(split.getByText("100 metal")).toBeTruthy();
    expect(split.getByText("Offence")).toBeTruthy();
    expect(split.getByText("500 metal")).toBeTruthy();
    expect(split.queryByText("Defence")).toBeNull();
  });

  it("says how many games are left out, and why in the help", () => {
    REPLAYS = [replay("a", 2, 5), replay("b", 1, 1)];
    listsFor = (r) =>
      r.path === "a" ? NAMED : { stream: { kind: "none" }, events: null };
    show([record("a", 1, true), record("b", 2, true)]);

    expect(screen.getByText("From 1 of 2 games. 1 left out.")).toBeTruthy();
    expect(screen.queryByText(/that build is not installed/)).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "About units ordered" }),
    );
    const help = within(screen.getByRole("dialog"));
    expect(
      help.getByText(
        "1 game left out with 2 orders: no unit list is kept and that build is not installed.",
      ),
    ).toBeTruthy();
    expect(help.getByText(/not a sign that the unit caused it/)).toBeTruthy();
  });

  it("fills finished and died only for a unit an analysed game covers", () => {
    REPLAYS = [
      replay("a", 2, 5, {
        events: [
          { team: 0, defs: [{ def: 2, finished: 4, died: 3, dealt: 0 }] },
        ],
      }),
      replay("b", 1, 0),
    ];
    listsFor = (r) => ({ ...NAMED, events: r.path === "a" ? UNITS : null });
    show([record("a", 1, true), record("b", 2, true)]);

    expect(
      screen.getByText(
        "From 2 of 2 games. Finished and died from 1 game analysed.",
      ),
    ).toBeTruthy();
    const [tank, mex] = body();
    expect(tank.slice(6)).toEqual(["45 ordered in 1 game", "3", ""]);
    // Ordered in the analysed game and never finished: nought, not blank.
    expect(mex.slice(6)).toEqual(["02 ordered in 1 game", "0", ""]);
  });

  it("shows damage per metal with its games, a dash with no metal, and nothing without a record", () => {
    REPLAYS = [
      replay("a", 2, 5, {
        eventsDamage: true,
        // Two tanks at 100 dealt 550.
        events: [
          { team: 0, defs: [{ def: 2, finished: 2, died: 0, dealt: 550 }] },
        ],
      }),
    ];
    listsFor = () => ({ ...NAMED, events: UNITS });
    show([record("a", 1, true)]);

    const [tank, mex] = body();
    expect(tank[8]).toBe("2.751 game");
    // The game covers the mex and finished none of them.
    expect(mex[8]).toBe("—1 game");

    cleanup();
    REPLAYS = [
      replay("a", 2, 5, {
        events: [
          { team: 0, defs: [{ def: 2, finished: 2, died: 0, dealt: 0 }] },
        ],
      }),
    ];
    show([record("a", 1, true)]);
    expect(body()[0][8]).toBe("");
    fireEvent.click(
      screen.getByRole("button", { name: "About units ordered" }),
    );
    expect(
      within(screen.getByRole("dialog")).getByText(
        "1 game analysed before the recorder kept damage for each unit, so they are not in damage per metal. Analysing them again adds them.",
      ),
    ).toBeTruthy();
  });

  it("says it is reading, and says when the read failed", () => {
    READING = true;
    show([record("a", 1, true)]);
    expect(screen.getByText("Reading 1 game.")).toBeTruthy();
    cleanup();
    READING = false;
    ERROR = "no such command";
    show([record("a", 1, true)]);
    expect(
      screen.getByText("The replays could not be read: no such command"),
    ).toBeTruthy();
  });

  it("says so when there are no build orders", () => {
    REPLAYS = [replay("a", 0, 0, { seats: [] })];
    listsFor = () => NAMED;
    show([record("a", 1, true)]);
    expect(screen.getByText("No build orders to show.")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });
});

describe("the help beside the units ordered table", () => {
  it("counts one unit with no metal cost in the singular", () => {
    REPLAYS = [replay("a", 2, 1)];
    listsFor = () => ({
      stream: {
        kind: "named",
        units: [UNITS[0], unit("tank", "offence", true, {})],
        engine: false,
      },
      events: null,
    });
    show([record("a", 1, true)]);
    fireEvent.click(
      screen.getByRole("button", { name: "About units ordered" }),
    );
    expect(
      within(screen.getByRole("dialog")).getByText(
        "1 unit ordered has no metal cost in its list and adds nothing to the metal.",
      ),
    ).toBeTruthy();
  });

  it("has a wholly translated name in another language", () => {
    i18n.loadAndActivate({
      locale: "de",
      messages: { [msg`units ordered`.id]: "Übersetzt" },
    });
    REPLAYS = [replay("a", 2, 5)];
    listsFor = () => NAMED;
    show([record("a", 1, true)]);
    expect(
      screen.getByRole("button", { name: "About Übersetzt" }),
    ).toBeTruthy();
  });
});
