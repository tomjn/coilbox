// @vitest-environment happy-dom
/**
 * The Match statistics and Match figures headings in another language. The name
 * of each help button, which a screen reader reads out, is translated whole.
 * Also the tiles' counts, which read as one or as many, and the names of figures inside a sentence, which German writes
 * with their capital.
 */
import { msg } from "@lingui/core/macro";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/i18n";
import type { DemoInfo, Metric, MetricRatio, StatRecord } from "../../bindings";
import { METRIC_LABEL } from "../../metricLabels";

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("./MatchStatsChart", () => ({ MatchStatsChart: () => null }));
vi.mock("../../useMatchStats", () => ({
  useMatchStats: () => ({
    data: {
      trailer: { teamStatPeriodSec: 15, teams: [{ team: 0, samples: [{}] }] },
      metrics: [],
    },
    loading: false,
    error: null,
  }),
}));

const { MatchStatsSection } = await import("./MatchStatsSection");
const { PlayerMatchFigures } = await import("./PlayerMatchFigures");

afterEach(() => {
  cleanup();
  i18n.loadAndActivate({ locale: "en", messages: {} });
});

const info = (bots: number) =>
  ({
    durationSec: 60,
    players: [{ name: "Ann", team: 0, allyTeam: 0, spectator: false }],
    ais: Array.from({ length: bots }, (_, i) => ({
      name: `Bot ${i}`,
      team: i + 1,
      allyTeam: 1,
    })),
    allyTeams: [{ id: 0 }],
    winningAllyTeams: [],
  }) as unknown as DemoInfo;

const translate = (id: string) =>
  i18n.loadAndActivate({ locale: "de", messages: { [id]: "Übersetzt" } });

describe("the help button's name", () => {
  it("is translated for the match statistics", () => {
    translate(msg`match statistics`.id);
    render(<MatchStatsSection info={info(0)} replayPath="/a" part="chart" />);
    expect(
      screen.getByRole("button", { name: "About Übersetzt" }),
    ).toBeTruthy();
  });

  it("is translated for the match figures", () => {
    translate(msg`match figures`.id);
    render(
      <PlayerMatchFigures
        records={[]}
        playerName="Ann"
        refightFilenames={new Set()}
        metrics={[]}
      />,
    );
    expect(
      screen.getByRole("button", { name: "About Übersetzt" }),
    ).toBeTruthy();
  });
});

describe("a ratio's cell and trend", () => {
  // Taken from the table: `metricRegistry.test.ts` forbids real keys here.
  const [ABOVE, BELOW] = Object.keys(METRIC_LABEL) as Metric["key"][];
  const metric = (key: Metric["key"]): Metric => ({
    key,
    label: key,
    group: "military",
    unit: "count",
    roster: true,
    headline: false,
    surfaced: true,
  });
  const ratio: MetricRatio = {
    key: "ratio",
    label: "Metall pro Einheit",
    numerator: ABOVE,
    denominator: BELOW,
  };
  const record = (filename: string, below: number) =>
    ({
      filename,
      path: filename,
      durationSec: 600,
      startTimeMs: 1000,
      statsKnown: true,
      ais: [],
      players: [{ name: "Ann", team: 0, spectator: false, won: true }],
      teamTotals: [{ team: 0, totals: { [ABOVE]: 5, [BELOW]: below } }],
    }) as unknown as StatRecord;
  const show = (locale: string) => {
    i18n.loadAndActivate({
      locale,
      messages: { [METRIC_LABEL[BELOW].id]: "Metall" },
    });
    render(
      <PlayerMatchFigures
        records={[record("a", 0), record("b", 2)]}
        playerName="Ann"
        refightFilenames={new Set()}
        metrics={[metric(ABOVE), metric(BELOW)]}
        ratios={[ratio]}
      />,
    );
  };

  it("keep the capital of a German noun", () => {
    show("de");
    expect(screen.getAllByText(/1 with no Metall/).length).toBeGreaterThan(0);
  });

  it("write the name small in English", () => {
    show("en");
    expect(screen.getAllByText(/1 with no metall/).length).toBeGreaterThan(0);
  });
});

describe("the players tile", () => {
  it("counts one bot in the singular", () => {
    render(<MatchStatsSection info={info(1)} replayPath="/a" part="tiles" />);
    expect(screen.getByText("1 of them a bot")).toBeTruthy();
    cleanup();
    render(<MatchStatsSection info={info(2)} replayPath="/a" part="tiles" />);
    expect(screen.getByText("2 of them bots")).toBeTruthy();
  });
});
