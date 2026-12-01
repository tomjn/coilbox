// @vitest-environment happy-dom
/**
 * Issue #1143. The roster beside the chart: a checkbox per team and per side that
 * narrow the chart, a column per registry metric, APM and rating per player, and
 * sorting by a column. Rendered with the real chart so the property that matters
 * is checked where it happens: unchecking a team removes its line and repaints
 * nobody. recharts is replaced by a stub that prints each real line, because it
 * draws nothing without a measured container.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/i18n";
import type {
  DemoInfo,
  DemoTrailer,
  Metric,
  MetricKey,
  TeamStatSample,
} from "../../bindings";
import { METRIC_LABEL } from "../../metricLabels";

let HIDE: string[] = [];
const trailerRead = vi.fn();
let TRAILER: DemoTrailer;
let METRICS: Metric[] = [];

vi.mock("../../../profile/profile", async (orig) => ({
  ...(await orig<typeof import("../../../profile/profile")>()),
  getProfile: () => ({ version: 1, hide: HIDE }),
}));
vi.mock("../../bindings", async () => {
  const actual =
    await vi.importActual<Record<string, unknown>>("../../bindings");
  return {
    ...actual,
    contentReplayTrailer: (a: unknown) => {
      trailerRead(a);
      return Promise.resolve({ trailer: TRAILER });
    },
    contentMetricRegistry: () => Promise.resolve({ metrics: METRICS }),
  };
});
vi.mock("@picoframe/frame", async (orig) => ({
  ...(await orig<typeof import("@picoframe/frame")>()),
  useTheme: () => ({ resolved: "dark" }),
}));
vi.mock("../../usePrimaryPlayer", () => ({ usePrimaryPlayer: () => "" }));
let HUB_URL: string | null = "https://hub.test";
let ON_HUB: Record<string, unknown> = {};
const opened = vi.hoisted(() => vi.fn());
vi.mock("@/hub/config", async (orig) => ({
  ...(await orig<typeof import("@/hub/config")>()),
  useTrustedHubUrl: () => HUB_URL,
}));
vi.mock("@/hub/replaysOnHub", async (orig) => ({
  ...(await orig<typeof import("@/hub/replaysOnHub")>()),
  useReplaysOnHub: () => ON_HUB,
}));
vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: (url: string) => {
    opened(url);
    return Promise.resolve();
  },
}));
// Each cell of a render formats one figure, so these calls count renders.
const figureCalls = vi.hoisted(() => ({ count: 0 }));
vi.mock("../../replayMatchFigures", async (orig) => {
  const actual = await orig<typeof import("../../replayMatchFigures")>();
  return {
    ...actual,
    formatFigure: (value: number | undefined) => {
      figureCalls.count++;
      return actual.formatFigure(value);
    },
  };
});
vi.mock("recharts", () => {
  const Wrap = ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  );
  const Nothing = () => null;
  return {
    ResponsiveContainer: Wrap,
    LineChart: Wrap,
    // Only a real line has a name. The halo and the hit lines do not.
    Line: (p: { dataKey: string; stroke: string; name?: string }) =>
      p.name ? (
        <i data-line={p.dataKey} data-stroke={p.stroke} data-name={p.name} />
      ) : null,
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

const { ReplayRoster } = await import("./ReplayRoster");
const { MatchStatsSection } = await import("./MatchStatsSection");
const { SeriesEmphasisProvider } = await import("../../useSeriesEmphasis");
const { MatchClockProvider, useMatchClock } = await import(
  "../../useMatchClock"
);
type MatchClock = ReturnType<typeof useMatchClock>;
const { isProfileHidden } = await import("../../../profile/hidden");
const { REPLAY_SOURCE_NOTES } = await import("../../replaySources");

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
const [ROSTER_A, ROSTER_B, NOT_ROSTER] = KEYS;

function metric(key: MetricKey, over: Partial<Metric> = {}): Metric {
  return {
    key,
    label: `Metric ${KEYS.indexOf(key)}`,
    group: "military",
    unit: "count",
    roster: true,
    headline: false,
    surfaced: true,
    ...over,
  };
}
const LABEL_A = i18n._(METRIC_LABEL[ROSTER_A]);
const LABEL_B = i18n._(METRIC_LABEL[ROSTER_B]);
const LABEL_NOT_ROSTER = i18n._(METRIC_LABEL[NOT_ROSTER]);

/** Team figures at the end of the match, for the first roster metric. */
function trailerWith(finals: number[], samples = true): DemoTrailer {
  return {
    winningAllyTeams: [],
    teamStatPeriodSec: 15,
    teams: finals.map((final, team) => ({
      team,
      samples: samples
        ? [sample(0), { ...sample(450), [ROSTER_A]: final }]
        : [],
    })),
  };
}

const seat = (
  name: string,
  team: number,
  allyTeam: number,
  over: Record<string, unknown> = {},
) => ({
  name,
  team,
  allyTeam,
  spectator: false,
  rgbColor: [team / 4, 0.5, 0.5],
  ...over,
});

/** Two sides of two: Ann and Ben against Cat and Dan. */
function twoVTwo(over: Partial<DemoInfo> = {}): DemoInfo {
  return {
    players: [
      seat("Ann", 0, 0, { apm: 120, skill: "[µ=25.0, σ=8.3]" }),
      seat("Ben", 1, 0, { apm: 60 }),
      seat("Cat", 2, 1, { apm: 200 }),
      // Dan has no apm: the decoder gives none for uninitialised statistics.
      seat("Dan", 3, 1),
    ],
    ais: [],
    winnersKnown: false,
    winningAllyTeams: [],
    mapName: "Map",
    ...over,
  } as unknown as DemoInfo;
}

let clock: MatchClock;
function ClockProbe() {
  clock = useMatchClock();
  return null;
}

let path = 0;
function mount(info: DemoInfo, withSection = true) {
  const replayPath = `/replays/${++path}.sdfz`;
  const section = withSection && !isProfileHidden("analytics.matchStats");
  return render(
    <MemoryRouter>
      <MatchClockProvider durationSec={info.durationSec}>
        <ClockProbe />
        <SeriesEmphasisProvider>
          <ReplayRoster info={info} replayPath={replayPath} />
          {section && (
            <MatchStatsSection
              info={info}
              replayPath={replayPath}
              part="chart"
            />
          )}
        </SeriesEmphasisProvider>
      </MatchClockProvider>
    </MemoryRouter>,
  );
}

const lines = () =>
  [...document.querySelectorAll<HTMLElement>("[data-line]")].map((l) => ({
    id: l.dataset.line,
    stroke: l.dataset.stroke,
    name: l.dataset.name,
  }));
const names = () => screen.getAllByRole("link").map((a) => a.textContent);
const box = (label: string) => screen.getByRole("checkbox", { name: label });

beforeEach(() => {
  localStorage.clear();
  METRICS = [
    metric(ROSTER_A, { headline: true }),
    metric(ROSTER_B),
    metric(NOT_ROSTER, { roster: false }),
  ];
  TRAILER = trailerWith([100, 900, 300, 50]);
});
afterEach(() => {
  cleanup();
  HIDE = [];
  HUB_URL = "https://hub.test";
  ON_HUB = {};
  vi.clearAllMocks();
});

describe("the roster as the chart's control", () => {
  it("unchecks a team: its line goes, nobody else is repainted", async () => {
    mount(twoVTwo());
    await waitFor(() => expect(lines()).toHaveLength(4));
    const before = lines();

    fireEvent.click(box("Show Ben on the chart"));

    await waitFor(() => expect(lines()).toHaveLength(3));
    const after = lines();
    expect(after.map((l) => l.name)).toEqual(["Ann", "Cat", "Dan"]);
    for (const l of after)
      expect(l.stroke).toBe(before.find((b) => b.id === l.id)?.stroke);
    expect(box("Show Ben on the chart").getAttribute("aria-checked")).toBe(
      "false",
    );
  });

  it("says in the export's tooltip that the file follows the checkboxes", async () => {
    mount(twoVTwo());
    await waitFor(() => expect(lines()).toHaveLength(4));
    const exportButton = () =>
      screen.getByRole("button", { name: /export csv/i });
    expect(exportButton().getAttribute("title")).toMatch(/nothing is hidden/i);
    fireEvent.click(box("Show Ben on the chart"));
    await waitFor(() =>
      expect(exportButton().getAttribute("title")).toMatch(/1 unchecked/),
    );
  });

  it("toggles every team of a side from the side's checkbox", async () => {
    mount(twoVTwo());
    await waitFor(() => expect(lines()).toHaveLength(4));
    const side = () => box("Show all of Team 1 on the chart");

    fireEvent.click(side());
    await waitFor(() =>
      expect(lines().map((l) => l.name)).toEqual(["Cat", "Dan"]),
    );
    expect(side().getAttribute("aria-checked")).toBe("false");

    fireEvent.click(side());
    await waitFor(() => expect(lines()).toHaveLength(4));
    expect(side().getAttribute("aria-checked")).toBe("true");
  });

  it("shows a side with only some of its teams on as indeterminate, and a press shows all", async () => {
    mount(twoVTwo());
    await waitFor(() => expect(lines()).toHaveLength(4));
    fireEvent.click(box("Show Ann on the chart"));
    const side = box("Show all of Team 1 on the chart");
    await waitFor(() =>
      expect(side.getAttribute("aria-checked")).toBe("mixed"),
    );

    fireEvent.click(side);
    await waitFor(() => expect(lines()).toHaveLength(4));
    expect(side.getAttribute("aria-checked")).toBe("true");
  });

  it("keeps a way back when every line is unchecked", async () => {
    mount(twoVTwo());
    await waitFor(() => expect(lines()).toHaveLength(4));
    fireEvent.click(box("Show all of Team 1 on the chart"));
    fireEvent.click(box("Show all of Team 2 on the chart"));
    await screen.findByText(/every line is unchecked/i);
    expect(lines()).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    await waitFor(() => expect(lines()).toHaveLength(4));
  });

  it("highlights a team on the chart from the roster, and not one with no line", async () => {
    mount(twoVTwo());
    await waitFor(() => expect(lines()).toHaveLength(4));
    const press = screen.getByRole("button", {
      name: "Highlight Cat on the chart",
    });
    fireEvent.click(press);
    expect(press.getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(box("Show Cat on the chart"));
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Highlight Cat on the chart" }),
      ).toBeNull(),
    );
  });
});

describe("the figures", () => {
  it("has a column per roster metric and none for a metric the registry does not flag", async () => {
    mount(twoVTwo(), false);
    expect(
      await screen.findByRole("columnheader", { name: new RegExp(LABEL_A) }),
    ).toBeTruthy();
    expect(
      screen.getByRole("columnheader", { name: new RegExp(LABEL_B) }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("columnheader", {
        name: new RegExp(LABEL_NOT_ROSTER),
      }),
    ).toBeNull();
  });

  it("shows each team's final total once, even for a team two people share", async () => {
    const info = twoVTwo({
      players: [
        seat("Ann", 0, 0, { apm: 120 }),
        seat("Ben", 0, 0, { apm: 60 }),
        seat("Cat", 1, 1, { apm: 200 }),
      ] as unknown as DemoInfo["players"],
    });
    TRAILER = trailerWith([4321, 77]);
    mount(info, false);
    await screen.findAllByRole("columnheader", { name: new RegExp(LABEL_A) });
    expect(screen.getAllByText("4,321")).toHaveLength(1);
    // Both people are on the one row, each with their own APM.
    const row = screen.getByText("Ann").closest("tr") as HTMLElement;
    expect(within(row).getByText("Ben")).toBeTruthy();
    expect(within(row).getByText("120")).toBeTruthy();
    expect(within(row).getByText("60")).toBeTruthy();
  });

  it("shows no APM for a player the decoder gave none, and a dash for them", async () => {
    mount(twoVTwo(), false);
    await screen.findAllByRole("columnheader", { name: new RegExp(LABEL_A) });
    const dan = screen.getByText("Dan").closest("tr") as HTMLElement;
    // No checkboxes without the chart, so cells and headers line up.
    const at = screen
      .getAllByRole("columnheader")
      .findIndex((h) => /apm/i.test(h.textContent ?? ""));
    expect(within(dan).getAllByRole("cell")[at].textContent).toBe("—");
  });

  it("shows the rating with the file's own text and the caveat in its tooltip", async () => {
    mount(twoVTwo(), false);
    const badge = await screen.findByRole("img", { name: /rating 25/i });
    expect(badge.textContent).toBe("25");
    const tip = badge.getAttribute("title") ?? "";
    expect(tip).toMatch(
      /rating the lobby recorded for its declared game mode/i,
    );
    expect(tip).toContain("[µ=25.0, σ=8.3]");
    // A rating with no uncertainty in the file says nothing about one.
    expect(tip).not.toMatch(/uncertainty/i);
  });

  it("adds the uncertainty the file recorded, as written, to the tooltip", async () => {
    mount(
      twoVTwo({
        players: [
          seat("Ann", 0, 0, {
            skill: "[25.06]",
            skillUncertainty: 2.65,
          }),
          seat("Ben", 1, 0),
        ],
      } as Partial<DemoInfo>),
      false,
    );
    const badge = await screen.findByRole("img", { name: /rating 25/i });
    const tip = badge.getAttribute("title") ?? "";
    expect(tip).toContain("uncertainty of 2.65");
    expect(tip).toMatch(
      /rating the lobby recorded for its declared game mode/i,
    );
  });
});

describe("sorting", () => {
  it("orders the rows by a column and marks only that column", async () => {
    mount(twoVTwo(), false);
    const header = await screen.findByRole("columnheader", {
      name: new RegExp(LABEL_A),
    });
    expect(header.getAttribute("aria-sort")).toBe("none");
    expect(names()).toEqual(["Ann", "Ben", "Cat", "Dan"]);

    fireEvent.click(within(header).getByRole("button"));
    expect(header.getAttribute("aria-sort")).toBe("descending");
    expect(names()).toEqual(["Ben", "Cat", "Ann", "Dan"]);
    expect(
      screen
        .getByRole("columnheader", { name: new RegExp(LABEL_B) })
        .getAttribute("aria-sort"),
    ).toBe("none");
  });

  it("flips to smallest first, then restores the grouped order", async () => {
    mount(twoVTwo(), false);
    const header = await screen.findByRole("columnheader", {
      name: new RegExp(LABEL_A),
    });
    const press = () => fireEvent.click(within(header).getByRole("button"));
    press();
    press();
    expect(header.getAttribute("aria-sort")).toBe("ascending");
    expect(names()).toEqual(["Dan", "Ann", "Cat", "Ben"]);
    press();
    expect(header.getAttribute("aria-sort")).toBe("none");
    expect(names()).toEqual(["Ann", "Ben", "Cat", "Dan"]);
  });

  it("drops the side header rows while sorted, names the side on each row, and keeps a side checkbox", async () => {
    mount(twoVTwo());
    const header = await screen.findByRole("columnheader", {
      name: new RegExp(LABEL_A),
    });
    await waitFor(() => expect(lines()).toHaveLength(4));
    expect(screen.queryByRole("columnheader", { name: "Side" })).toBeNull();

    fireEvent.click(within(header).getByRole("button"));
    expect(screen.getByRole("columnheader", { name: "Side" })).toBeTruthy();
    const ben = screen.getByText("Ben").closest("tr") as HTMLElement;
    expect(within(ben).getByText("Team 1")).toBeTruthy();
    // The box that was in the side's header row is above the table now.
    fireEvent.click(screen.getByRole("checkbox", { name: "Team 1" }));
    await waitFor(() =>
      expect(lines().map((l) => l.name)).toEqual(["Cat", "Dan"]),
    );
  });

  it("puts a team with no value last whichever way it runs", async () => {
    // Team 3 has no samples, so no total.
    TRAILER = {
      ...trailerWith([100, 900, 300, 50]),
      teams: trailerWith([100, 900, 300, 50]).teams.map((t) =>
        t.team === 3 ? { ...t, samples: [] } : t,
      ),
    };
    mount(twoVTwo(), false);
    const header = await screen.findByRole("columnheader", {
      name: new RegExp(LABEL_A),
    });
    const press = () => fireEvent.click(within(header).getByRole("button"));
    press();
    expect(names().at(-1)).toBe("Dan");
    press();
    expect(names().at(-1)).toBe("Dan");
  });

  it("sorts by APM too, with a player who has none last", async () => {
    mount(twoVTwo(), false);
    const header = await screen.findByRole("columnheader", { name: /apm/i });
    fireEvent.click(within(header).getByRole("button"));
    expect(names()).toEqual(["Cat", "Ann", "Ben", "Dan"]);
  });
});

describe("the figures at the scrubber's time (#5319)", () => {
  /** Samples at 0, 15, 30 and 45 seconds, one list of A's figures per team. */
  function trailerOver(series: number[][]): DemoTrailer {
    return {
      winningAllyTeams: [],
      teamStatPeriodSec: 15,
      teams: series.map((values, team) => ({
        team,
        samples: values.map((v, i) => ({ ...sample(i * 450), [ROSTER_A]: v })),
      })),
    };
  }
  const SECONDS = 60;
  const FPS = 30;
  const frameOf = (sec: number) => sec * FPS;
  // Ann's final figure is the biggest, but at 15 seconds she is the smallest.
  const SERIES = [
    [0, 10, 200, 400],
    [0, 20, 150, 300],
    [0, 30, 100, 200],
    [0, 40, 50, 100],
  ];

  function open(over: Partial<DemoInfo> = {}) {
    TRAILER = trailerOver(SERIES);
    mount(
      twoVTwo({
        durationSec: SECONDS,
        winnersKnown: true,
        winningAllyTeams: [0],
        ...over,
      }),
      false,
    );
  }
  const seek = (sec: number) => act(() => clock.playback.seek(frameOf(sec)));
  const choose = (name: RegExp) =>
    fireEvent.click(screen.getByRole("radio", { name }));
  const column = (label: string) =>
    screen
      .getAllByRole("columnheader")
      .findIndex((h) => new RegExp(label).test(h.textContent ?? ""));
  /** A player's figure for the first roster metric, as printed. */
  const figure = (player: string) =>
    within(screen.getByText(player).closest("tr") as HTMLElement).getAllByRole(
      "cell",
    )[column(LABEL_A)].textContent;

  it("opens on the whole match, with the final figures and every column", async () => {
    open();
    await screen.findByRole("columnheader", { name: new RegExp(LABEL_A) });
    expect(
      screen
        .getByRole("radio", { name: "Whole match" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    expect(screen.getByRole("radio", { name: "At 0:00" })).toBeTruthy();
    expect(figure("Ann")).toBe("400");
    expect(screen.getByRole("columnheader", { name: /apm/i })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: /result/i })).toBeTruthy();
  });

  it("shows the last sample at or before the clock's time, named in the switch", async () => {
    open();
    await screen.findByRole("columnheader", { name: new RegExp(LABEL_A) });
    choose(/^At /);
    // Nothing is sampled before the first sample's frame, which is 0.
    expect(figure("Ann")).toBe("0");

    seek(15);
    await screen.findByRole("radio", { name: "At 0:15" });
    expect(figure("Ann")).toBe("10");
    expect(figure("Dan")).toBe("40");

    // A time between samples shows the sample before it.
    seek(29);
    await screen.findByRole("radio", { name: "At 0:29" });
    expect(figure("Ann")).toBe("10");
    seek(30);
    expect(figure("Ann")).toBe("200");
  });

  it("shows the whole match's figure at the end of the match", async () => {
    open();
    await screen.findByRole("columnheader", { name: new RegExp(LABEL_A) });
    const whole = [figure("Ann"), figure("Dan")];
    choose(/^At /);
    seek(SECONDS);
    expect([figure("Ann"), figure("Dan")]).toEqual(whole);
  });

  it("hides the columns with no history, and the winner, and brings them back", async () => {
    open();
    await screen.findByRole("columnheader", { name: new RegExp(LABEL_A) });
    expect(screen.queryAllByText("Winner")).toHaveLength(1);
    choose(/^At /);
    expect(screen.queryByRole("columnheader", { name: /apm/i })).toBeNull();
    expect(screen.queryByRole("columnheader", { name: /result/i })).toBeNull();
    expect(screen.queryAllByText("Won")).toHaveLength(0);
    expect(screen.queryAllByText("Winner")).toHaveLength(0);
    expect(
      screen.getByRole("columnheader", { name: new RegExp(LABEL_A) }),
    ).toBeTruthy();

    choose(/^Whole match$/);
    expect(screen.getByRole("columnheader", { name: /apm/i })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: /result/i })).toBeTruthy();
  });

  it("sorts on the figures shown, and re-sorts as the time moves", async () => {
    open();
    const header = await screen.findByRole("columnheader", {
      name: new RegExp(LABEL_A),
    });
    choose(/^At /);
    seek(15);
    fireEvent.click(within(header).getByRole("button"));
    // 40, 30, 20, 10.
    expect(names()).toEqual(["Dan", "Cat", "Ben", "Ann"]);
    seek(45);
    expect(names()).toEqual(["Ann", "Ben", "Cat", "Dan"]);
  });

  it("drops a sort by a column that is hidden, and sorts by it again when it is back", async () => {
    open();
    const apm = await screen.findByRole("columnheader", { name: /apm/i });
    fireEvent.click(within(apm).getByRole("button"));
    expect(names()).toEqual(["Cat", "Ann", "Ben", "Dan"]);

    choose(/^At /);
    expect(names()).toEqual(["Ann", "Ben", "Cat", "Dan"]);
    choose(/^Whole match$/);
    expect(names()).toEqual(["Cat", "Ann", "Ben", "Dan"]);
  });

  it("has no switch for a replay with no statistics", async () => {
    TRAILER = trailerWith([0, 0, 0, 0], false);
    mount(twoVTwo({ durationSec: SECONDS }), false);
    await screen.findByText("Ann");
    await waitFor(() => expect(trailerRead).toHaveBeenCalled());
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("follows a drag of the scrubber, and holds the settled figure when it ends", async () => {
    open();
    await screen.findByRole("columnheader", { name: new RegExp(LABEL_A) });
    choose(/^At /);
    seek(0);
    act(() => clock.playback.seek(frameOf(35), { settle: false, pause: true }));
    // Updates are at most one every 150 ms, so the figure may arrive late.
    await waitFor(() => expect(figure("Ann")).toBe("200"));
    act(() => clock.playback.settle());
    expect(figure("Ann")).toBe("200");
  });

  it("does not render the table on every frame of playback, only as a sample is passed", async () => {
    open();
    await screen.findByRole("columnheader", { name: new RegExp(LABEL_A) });
    choose(/^At /);
    seek(0);
    act(() => clock.playback.play());
    const before = figureCalls.count;
    // Every frame from 0:01 to 0:14, which is inside the first sample.
    for (let frame = 30; frame < frameOf(15); frame++)
      act(() => clock.clock.set(frame));
    expect(figureCalls.count).toBe(before);
    expect(figure("Ann")).toBe("0");

    // The next sample is passed: one render of the four rows.
    const settledAt = figureCalls.count;
    act(() => clock.clock.set(frameOf(15)));
    expect(figureCalls.count).toBeGreaterThan(settledAt);
    expect(figure("Ann")).toBe("10");
    act(() => clock.playback.pause());
  });
});

describe("hub pages for the players (#5579)", () => {
  const GAME = "game-1";
  const hubLinks = () =>
    screen.queryAllByRole("button", { name: /on the hub$/ });
  const withAccounts = () =>
    twoVTwo({
      gameId: GAME,
      players: [
        seat("Ann", 0, 0, { accountId: 1234 }),
        // A seat with no account number, which the hub has no page for.
        seat("Ben", 1, 0),
        seat("Cat", 2, 1, { accountId: 77 }),
        seat("Dan", 3, 1, { accountId: 9, spectator: true }),
      ] as unknown as DemoInfo["players"],
    });
  const listed = (lobby?: unknown) => ({
    [GAME]: {
      hubUrl: "https://hub.test/",
      url: "https://hub.test/replays/game-1",
      ...(lobby === undefined ? {} : { lobby }),
    },
  });

  it("links each seated player who has an account number, on the lobby server the hub settled", async () => {
    ON_HUB = listed({ host: "lobby.example", port: 8200 });
    mount(withAccounts());
    await screen.findByText("Ann");

    expect(hubLinks().map((b) => b.getAttribute("aria-label"))).toEqual([
      "Ann on the hub",
      "Cat on the hub",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Cat on the hub" }));
    expect(opened).toHaveBeenCalledWith(
      "https://hub.test/players/lookup?host=lobby.example&port=8200&account=77",
    );
    // The stats link beside it is still there.
    expect(names()).toContain("Ann");
  });

  it("has no links when the hub names no lobby server", async () => {
    ON_HUB = listed(null);
    mount(withAccounts());
    await screen.findByText("Ann");
    expect(hubLinks()).toHaveLength(0);
  });

  it("has no links when the hub's record has no lobby field, as one from before the hub said", async () => {
    ON_HUB = listed();
    mount(withAccounts());
    await screen.findByText("Ann");
    expect(hubLinks()).toHaveLength(0);
  });

  it("has no links for a replay this machine has not seen on the hub", async () => {
    ON_HUB = {};
    mount(withAccounts());
    await screen.findByText("Ann");
    expect(hubLinks()).toHaveLength(0);
  });

  it("has no links when the replay was listed on another hub", async () => {
    ON_HUB = {
      [GAME]: {
        hubUrl: "https://other.test",
        url: null,
        lobby: { host: "lobby.example", port: 8200 },
      },
    };
    mount(withAccounts());
    await screen.findByText("Ann");
    expect(hubLinks()).toHaveLength(0);
  });

  it("has no links when the session trusts no hub", async () => {
    HUB_URL = null;
    ON_HUB = listed({ host: "lobby.example", port: 8200 });
    mount(withAccounts());
    await screen.findByText("Ann");
    expect(hubLinks()).toHaveLength(0);
  });
});

describe("with nothing to show", () => {
  it("is the roster as it was for a replay with no samples: no metric columns, no checkboxes", async () => {
    TRAILER = trailerWith([0, 0, 0, 0], false);
    mount(twoVTwo());
    await waitFor(() => expect(trailerRead).toHaveBeenCalled());
    await screen.findByText(/this replay has no statistics/i);
    expect(
      screen.queryByRole("columnheader", { name: new RegExp(LABEL_A) }),
    ).toBeNull();
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    // The seats are all still there, with their APM and rating.
    expect(names()).toEqual(["Ann", "Ben", "Cat", "Dan"]);
    expect(screen.getByRole("columnheader", { name: /apm/i })).toBeTruthy();
    expect(screen.getByRole("img", { name: /rating 25/i })).toBeTruthy();
  });

  it("with the profile hiding match statistics: no checkboxes, columns or APM, and the rating stays", async () => {
    HIDE = ["analytics.matchStats"];
    mount(twoVTwo());
    await screen.findByText("Ann");
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    expect(
      screen.queryByRole("columnheader", { name: new RegExp(LABEL_A) }),
    ).toBeNull();
    expect(screen.queryByRole("columnheader", { name: /apm/i })).toBeNull();
    expect(screen.getByRole("img", { name: /rating 25/i })).toBeTruthy();
    // Nothing was asked of the replay file either.
    expect(trailerRead).not.toHaveBeenCalled();
    // So the roster claims the setup as its only source, in its help.
    expect(screen.queryByText(REPLAY_SOURCE_NOTES.setup)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "About the players" }));
    const said = within(screen.getByRole("dialog"));
    expect(said.getByText(REPLAY_SOURCE_NOTES.setup)).toBeTruthy();
    expect(said.queryByText(REPLAY_SOURCE_NOTES.players)).toBeNull();
  });

  it("says where the roster and the statistics section get their figures", async () => {
    mount(twoVTwo());
    await screen.findByText("Ann");
    // Neither section carries its source in the page.
    expect(screen.queryByText(REPLAY_SOURCE_NOTES.players)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "About the players" }));
    expect(
      within(screen.getByRole("dialog")).getByText(REPLAY_SOURCE_NOTES.players),
    ).toBeTruthy();
    cleanup();
    mount(twoVTwo());
    fireEvent.click(
      await screen.findByRole("button", { name: "About match statistics" }),
    );
    expect(
      within(screen.getByRole("dialog")).getByText(
        `${REPLAY_SOURCE_NOTES.trailer} Figures are sampled every 15 seconds.`,
      ),
    ).toBeTruthy();
  });
});
