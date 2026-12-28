// @vitest-environment happy-dom
/**
 * The value by kind charts under the match chart (#1174): what they say with
 * no analysis, that nothing is read until asked, and what each state of the
 * analysis and of its match stats file says (#5646).
 *
 * Nothing is plotted. The test environment gives a chart no size, so this
 * asserts the DOM round the plots: reasons, warnings, the legend, the toggle
 * and one panel for each line.
 */
import { msg } from "@lingui/core/macro";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { i18n } from "@/i18n";
import type {
  DemoInfo,
  MatchStats,
  StoredReplayAnalysis,
} from "../../bindings";
import type { ChartSeries } from "../../matchStats";

let HIDE: string[] = [];
let STATS: MatchStats | null = null;
let FAILURE: Error | null = null;
const statsRead = vi.fn();

vi.mock("../../../profile/profile", async (orig) => ({
  ...(await orig<typeof import("../../../profile/profile")>()),
  getProfile: () => ({ version: 1, hide: HIDE }),
}));
vi.mock("../../bindings", async (original) => ({
  ...(await original<typeof import("../../bindings")>()),
  contentReplayMatchStats: async (args: { gameId: string }) => {
    statsRead(args);
    if (FAILURE) throw FAILURE;
    return STATS
      ? { stats: STATS, unavailable: null }
      : {
          stats: null,
          unavailable: { reason: "noTrack", message: "No track was kept." },
        };
  },
}));
vi.mock("@picoframe/frame", async (orig) => ({
  ...(await orig<typeof import("@picoframe/frame")>()),
  useTheme: () => ({ resolved: "dark" }),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));

const { LivingValueChart } = await import("./LivingValueChart");
const { resetReplayAnalysisForTests, seedReplayAnalysisForTests } =
  await import("../../replayAnalysis");
const { SeriesEmphasisProvider } = await import("../../useSeriesEmphasis");

/** Each test reads its own game id, as answers are kept for the session. */
let n = 0;
let INFO: DemoInfo;
const info = () =>
  ({
    gameId: `game-${++n}`,
    gameType: "Some Game 1.0",
    remixed: false,
    durationSec: 60,
    players: [
      { name: "Alice", team: 0, allyTeam: 0, spectator: false },
      { name: "Bob", team: 1, allyTeam: 1, spectator: false },
    ],
    ais: [],
    allyTeams: [],
  }) as unknown as DemoInfo;

const SERIES = [
  { id: "team0", label: "Alice", color: "#ff0000", samples: [] },
  { id: "team1", label: "Bob", color: "#0000ff", samples: [] },
] as ChartSeries[];

/** Alice finishes a 50 metal, 500 energy mex at 10 seconds. A sample every
 *  second for a minute. */
const file = (): MatchStats =>
  ({
    statsVersion: 8,
    framesPerSecond: 30,
    firstFrame: 0,
    lastFrame: 1800,
    missing: [],
    value: {
      step: 30,
      classes: ["economy"],
      teams: [0, 1],
      alive: {
        metal: [
          [Array.from({ length: 61 }, (_, i) => (i >= 10 ? 50 : 0))],
          [Array(61).fill(0)],
        ],
        energy: [
          [Array.from({ length: 61 }, (_, i) => (i >= 10 ? 500 : 0))],
          [Array(61).fill(0)],
        ],
      },
      production: { metal: [], energy: [] },
    },
  }) as unknown as MatchStats;

const analysed = (over: Partial<StoredReplayAnalysis> = {}) =>
  seedReplayAnalysisForTests({
    analyses: [
      {
        state: "current",
        sizeBytes: 10,
        kind: "analysis",
        gameId: INFO.gameId,
        analysedAtMs: 5,
        loggerVersion: 2,
        map: "Some Map",
        counts: {},
        disagreements: [],
        ...over,
      } as StoredReplayAnalysis,
    ],
  });

function show(info: DemoInfo = INFO) {
  return render(
    <SeriesEmphasisProvider>
      <LivingValueChart
        info={info}
        series={SERIES}
        endSec={60}
        periodSec={15}
      />
    </SeriesEmphasisProvider>,
  );
}

const text = () => screen.getByTestId("living-value").textContent ?? "";
/** The chart's help entry, opened. The method is said there. */
const help = () => {
  fireEvent.click(
    screen.getByRole("button", {
      name: "About the value of living units by kind",
    }),
  );
  return screen.getByRole("dialog").textContent ?? "";
};

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

beforeEach(() => {
  INFO = info();
});

afterEach(() => {
  cleanup();
  i18n.loadAndActivate({ locale: "en", messages: {} });
  resetReplayAnalysisForTests();
  statsRead.mockClear();
  HIDE = [];
  STATS = null;
  FAILURE = null;
});

describe("a replay the charts cannot be drawn for", () => {
  it("says a replay with no analysis needs one, and why the replay alone cannot say", () => {
    show();
    expect(text()).toMatch(/Value of living units by kind/);
    expect(text()).toMatch(
      /This needs an analysis, and this replay has not been analysed\./,
    );
    expect(text()).not.toMatch(/The replay itself records/);
    expect(help()).toMatch(
      /The replay itself records what was produced and lost, not what a player owned at any moment/,
    );
    expect(statsRead).not.toHaveBeenCalled();
  });

  it("says when this copy of coilbox cannot analyse", () => {
    HIDE = ["analytics.run"];
    show();
    expect(text()).toMatch(/This copy of coilbox cannot analyse replays/);
  });

  it("says a diverged playback left nothing to add up", () => {
    analysed({ state: "diverged" });
    show();
    expect(text()).toMatch(/did not reproduce the recorded match/);
  });

  it("says a remix has no analysis of its own", () => {
    analysed();
    show({ ...INFO, remixed: true } as DemoInfo);
    expect(text()).toMatch(/a remix has no analysis of its own/);
  });

  it("says why an analysed replay has no stats file", async () => {
    analysed();
    show();
    await waitFor(() => expect(text()).toMatch(/No track was kept\./));
    expect(document.querySelector("[data-value-panel]")).toBeNull();
  });

  it("says when the stats file cannot be made", async () => {
    analysed();
    FAILURE = new Error("The track could not be read.");
    show();
    await waitFor(() => expect(text()).toMatch(/The track could not be read/));
  });
});

describe("an analysed replay", () => {
  it("reads the replay's stats file, and says so while it is being made", async () => {
    analysed();
    STATS = file();
    show();
    expect(text()).toMatch(/Working out the figures…/);
    await waitFor(() =>
      expect(statsRead).toHaveBeenCalledWith({ gameId: INFO.gameId }),
    );
    await screen.findByRole("radio", { name: "Metal cost" });
  });

  it("draws one panel for each line, with a legend that names every kind", async () => {
    analysed();
    STATS = file();
    show();
    await waitFor(() =>
      expect(document.querySelectorAll("[data-value-panel]")).toHaveLength(2),
    );
    expect(
      [...document.querySelectorAll("[data-value-panel] figcaption")].map(
        (f) => f.textContent,
      ),
    ).toEqual(["Alice", "Bob"]);
    const legend = screen.getByRole("list", { name: "Kinds of unit" });
    expect(legend.textContent).toMatch(
      /Economy.*Defence.*Offence.*Builders, factories, sensors and transports.*Unclassified/,
    );
  });

  it("keeps metal and energy as two views and says they are never added", async () => {
    analysed();
    STATS = file();
    show();
    await screen.findByRole("radio", { name: "Metal cost" });
    expect(text()).not.toMatch(/never added together/);
    const said = help();
    expect(said).toMatch(
      /The metal cost of each line's finished, living units every 15 seconds/,
    );
    expect(said).toMatch(/Metal and energy are never added together/);
    fireEvent.click(screen.getByRole("radio", { name: "Energy cost" }));
    await waitFor(() =>
      expect(screen.getByRole("dialog").textContent).toMatch(
        /The energy cost of each line's/,
      ),
    );
  });

  it("says what an analysis from an older logger gets wrong", async () => {
    analysed({ state: "outdated", loggerVersion: 1 });
    STATS = file();
    show();
    await waitFor(() =>
      expect(text()).toMatch(
        /It did not record a unit changing hands, so a unit that was given away or captured is counted for its first owner throughout/,
      ),
    );
  });
});

describe("in another language", () => {
  it("gives the help button a wholly translated name", () => {
    i18n.loadAndActivate({
      locale: "de",
      messages: {
        [msg`About the value of living units by kind`.id]: "Übersetzt",
      },
    });
    show();
    expect(screen.getByRole("button", { name: "Übersetzt" })).toBeTruthy();
  });

  it("translates the note about an older logger", async () => {
    i18n.loadAndActivate({
      locale: "de",
      messages: {
        [msg`This analysis was recorded by an older logger and may lack newer kinds of event.`
          .id]: "Übersetzt",
      },
    });
    analysed({ state: "outdated", loggerVersion: 1 });
    STATS = file();
    show();
    await waitFor(() => expect(text()).toMatch(/Übersetzt/));
    expect(text()).not.toMatch(/older logger/);
  });
});
