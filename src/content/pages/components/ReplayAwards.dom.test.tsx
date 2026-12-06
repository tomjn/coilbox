// @vitest-environment happy-dom
/**
 * The awards on the replay page (#5492): nothing for a replay with no analysis,
 * and the awards part of its match stats file for one that has been analysed
 * (#5646).
 */
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  DemoInfo,
  MatchStats,
  StoredReplayAnalysis,
} from "../../bindings";
import type { Award } from "../../matchStatsAwards";

let RECORDED_AWARDS: Award[] = [];
let STATS: MatchStats | null = null;
let FAILURE: Error | null = null;
const statsRead = vi.fn();

vi.mock("../../bindings", async (original) => ({
  ...(await original<typeof import("../../bindings")>()),
  contentDemoChat: async () => ({
    messages: [],
    incomplete: false,
    events: [],
    awards: RECORDED_AWARDS,
  }),
  contentReplayMatchStats: async (args: { gameId: string }) => {
    statsRead(args);
    if (FAILURE) throw FAILURE;
    return STATS
      ? { stats: STATS, unavailable: null }
      : {
          stats: null,
          unavailable: { reason: "noAnalysis", message: "Not analysed" },
        };
  },
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));

const { ReplayAwards } = await import("./ReplayAwards");
const { resetReplayAnalysisForTests, seedReplayAnalysisForTests } =
  await import("../../replayAnalysis");

/** The awards part of the file Rust makes from the log the logger's own tests
 *  record. */
const AWARDS: NonNullable<MatchStats["awards"]> = {
  award: [
    "economyKilled",
    "fightingKilled",
    "efficiency",
    "produced",
    "damageTaken",
    "noKill",
  ],
  place: [1, 1, 1, 1, 1, 1],
  team: [0, 0, 0, 0, 1, 1],
  score: [200, 1000, 1200 / 1234.5677490234375, 1500, 4100, 50],
  unpriced: 0,
};

/** Each test reads its own game id, as answers are kept for the session. */
let n = 0;
let INFO: DemoInfo;
const info = () =>
  ({
    gameId: `game-${++n}`,
    gameType: "Test Game 1.0",
    remixed: false,
    durationSec: 50,
    players: [
      { name: "Alice", team: 0, allyTeam: 0, spectator: false },
      { name: "Carol", spectator: true },
    ],
    ais: [{ name: "AI 1", shortName: "Bot", team: 1, allyTeam: 1 }],
    allyTeams: [],
  }) as unknown as DemoInfo;

const analysed = (over: Partial<StoredReplayAnalysis> = {}) =>
  seedReplayAnalysisForTests({
    analyses: [
      {
        state: "current",
        sizeBytes: 10,
        kind: "analysis",
        gameId: INFO.gameId,
        analysedAtMs: 5,
        loggerVersion: 5,
        map: "Test Map",
        counts: {},
        disagreements: [],
        ...over,
      } as StoredReplayAnalysis,
    ],
  });

const file = (awards: MatchStats["awards"] = AWARDS) => {
  STATS = { statsVersion: 8, missing: [], awards } as unknown as MatchStats;
};

const rows = () =>
  [...document.querySelectorAll("[data-award]")].map((row) => [
    row.querySelector("dt")?.textContent,
    ...[...row.querySelectorAll("dd")].map((dd) =>
      [...dd.children].map((c) => c.textContent).join(" | "),
    ),
  ]);

beforeEach(() => {
  INFO = info();
});

afterEach(() => {
  cleanup();
  resetReplayAnalysisForTests();
  statsRead.mockClear();
  RECORDED_AWARDS = [];
  STATS = null;
  FAILURE = null;
});

describe("the awards section", () => {
  it("is not there for a replay with no analysis", () => {
    const { container } = render(<ReplayAwards info={INFO} />);
    expect(container.innerHTML).toBe("");
    expect(statsRead).not.toHaveBeenCalled();
  });

  it("is not there when the playback diverged, or for a remix", () => {
    analysed({ state: "diverged" });
    expect(render(<ReplayAwards info={INFO} />).container.innerHTML).toBe("");
    cleanup();
    analysed();
    expect(
      render(<ReplayAwards info={{ ...INFO, remixed: true }} />).container
        .innerHTML,
    ).toBe("");
  });

  it("names who won each award in the stats file, and by how much", async () => {
    analysed();
    file();
    render(<ReplayAwards info={INFO} />);
    await waitFor(() => expect(rows()).toHaveLength(6));
    expect(rows()).toEqual([
      ["Most enemy economy destroyed", "1 | Alice | 200 metal"],
      ["Most enemy fighting units destroyed", "1 | Alice | 1,000 metal"],
      [
        "Most efficient",
        "1 | Alice | 0.97 metal destroyed for each metal spent",
      ],
      ["Most metal produced", "1 | Alice | 1,500 metal"],
      ["Most damage taken", "1 | Bot | 4,100 damage"],
      ["Longest time without a kill", "1 | Bot | 0:50"],
    ]);
    expect(statsRead).toHaveBeenCalledWith({ gameId: INFO.gameId });
    within(screen.getByRole("region", { name: "Awards" })).getByRole("button", {
      name: "About awards",
    });
  });

  it("says so while the stats file is being made", async () => {
    analysed();
    file();
    render(<ReplayAwards info={INFO} />);
    screen.getByText("Working out the figures…");
    await waitFor(() => expect(rows()).toHaveLength(6));
  });

  it("says how many destroyed units had no cost", async () => {
    analysed();
    file({ ...AWARDS, unpriced: 2 });
    render(<ReplayAwards info={INFO} />);
    await screen.findByText(
      "2 destroyed units have no metal cost in this unit list and count nothing.",
    );
  });

  it("is not there when the file earns nobody anything", async () => {
    analysed();
    file({ award: [], place: [], team: [], score: [], unpriced: 0 });
    const { container } = render(<ReplayAwards info={INFO} />);
    await waitFor(() => expect(statsRead).toHaveBeenCalled());
    await waitFor(() => expect(container.innerHTML).toBe(""));
  });

  it("is not there for a stats file with no awards part", async () => {
    analysed();
    STATS = { statsVersion: 7, missing: [] } as unknown as MatchStats;
    const { container } = render(<ReplayAwards info={INFO} />);
    await waitFor(() => expect(statsRead).toHaveBeenCalled());
    await waitFor(() => expect(container.innerHTML).toBe(""));
  });

  it("is not there when the replay has no stats file", async () => {
    analysed();
    const { container } = render(<ReplayAwards info={INFO} />);
    await waitFor(() => expect(statsRead).toHaveBeenCalled());
    await waitFor(() => expect(container.innerHTML).toBe(""));
  });

  it("shows the awards the game recorded, with no analysis", async () => {
    RECORDED_AWARDS = [
      {
        id: "economyKilled",
        places: [
          { place: 1, team: 1, score: 97270 },
          { place: 2, team: 0, score: 29110 },
        ],
      },
      {
        id: "efficiency",
        places: [{ place: 1, team: 0, score: 0.03360242 }],
      },
      { id: "produced", places: [{ place: 1, team: 1, score: 1567704.13 }] },
      { id: "damageTaken", places: [{ place: 1, team: 1, score: 49397.7266 }] },
      { id: "noKill", places: [{ place: 1, team: 0, score: 3119.86694 }] },
      { id: "everything", places: [{ place: 1, team: 0, score: null }] },
    ];
    render(<ReplayAwards info={INFO} replayPath="/demos/a.sdfz" />);
    await waitFor(() => expect(rows()).toHaveLength(6));
    expect(rows()).toEqual([
      [
        "Most enemy economy destroyed",
        "1 | Bot | 97,270",
        "2 | Alice | 29,110",
      ],
      ["Most efficient", "1 | Alice | 0.034"],
      ["Most resources produced", "1 | Bot | 1,567,704"],
      ["Most damage taken", "1 | Bot | 49.4K damage"],
      ["Longest time without a kill", "1 | Alice | 52:00"],
      ["Golden cow", "1 | Alice"],
    ]);
    expect(statsRead).not.toHaveBeenCalled();
  });

  it("shows the recorded awards and not the worked out ones", async () => {
    analysed();
    file();
    RECORDED_AWARDS = [
      { id: "produced", places: [{ place: 1, team: 1, score: 7 }] },
    ];
    render(<ReplayAwards info={INFO} replayPath="/demos/a.sdfz" />);
    await waitFor(() =>
      expect(rows()).toEqual([["Most resources produced", "1 | Bot | 7"]]),
    );
    expect(statsRead).not.toHaveBeenCalled();
  });

  it("shows the worked out awards for a replay that recorded none", async () => {
    analysed();
    file();
    render(<ReplayAwards info={INFO} replayPath="/demos/a.sdfz" />);
    await waitFor(() => expect(rows().length).toBeGreaterThan(0));
    expect(rows().map((r) => r[0])).toContain("Most metal produced");
  });

  it("says when the stats file cannot be made", async () => {
    analysed();
    FAILURE = new Error("The track could not be read.");
    render(<ReplayAwards info={INFO} />);
    await screen.findByText(/The track could not be read/);
  });
});
