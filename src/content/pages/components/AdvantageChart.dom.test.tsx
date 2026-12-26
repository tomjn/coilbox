// @vitest-environment happy-dom
/**
 * Issue #5659. The Advantage entry of the match chart: each side's share as
 * stacked areas, in the colours of the chart's side lines, with a choice of
 * what the share is of. A choice the file has no data for is left out.
 */
import { msg } from "@lingui/core/macro";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/i18n";
import type { DemoInfo, MatchStats } from "../../bindings";
import type { ChartSeries } from "../../matchStats";
import {
  advantageFile,
  advantageFileWithoutIncome,
} from "../../replayAdvantage.testhelper";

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
vi.mock("recharts", () => {
  const Wrap = ({ children }: { children?: React.ReactNode }) => (
    <div>{children}</div>
  );
  const Nothing = () => null;
  return {
    ResponsiveContainer: Wrap,
    AreaChart: ({
      data,
      children,
    }: {
      data: Record<string, number>[];
      children?: React.ReactNode;
    }) => <div data-rows={JSON.stringify(data)}>{children}</div>,
    Area: (p: {
      dataKey: string;
      name: string;
      fill: string;
      stackId: string;
    }) => (
      <i
        data-area={p.dataKey}
        data-name={p.name}
        data-fill={p.fill}
        data-stack={p.stackId}
      />
    ),
    CartesianGrid: Nothing,
    Tooltip: Nothing,
    XAxis: Nothing,
    YAxis: Nothing,
    usePlotArea: () => undefined,
    useXAxisScale: () => undefined,
    useXAxisInverseScale: () => undefined,
  };
});

const { AdvantageChart } = await import("./AdvantageChart");
const { MatchClockProvider } = await import("../../useMatchClock");

const info = { durationSec: 600 } as unknown as DemoInfo;

/** The chart's side lines, as the Teams view paints them. */
const SIDES: ChartSeries[] = [
  { id: "ally0", label: "Team 1", color: "#112233", samples: [] },
  { id: "ally1", label: "Team 2 (won)", color: "#445566", samples: [] },
];

let n = 0;
async function mount() {
  const gameId = `c${String(++n).padStart(31, "0")}`;
  render(
    <MemoryRouter>
      <MatchClockProvider durationSec={info.durationSec}>
        <AdvantageChart info={{ ...info, gameId }} sides={SIDES} />
      </MatchClockProvider>
    </MemoryRouter>,
  );
  await act(async () => {});
}

const areas = () => [...document.querySelectorAll<HTMLElement>("[data-area]")];
const rows = (): Record<string, number>[] =>
  JSON.parse(
    document.querySelector<HTMLElement>("[data-rows]")?.dataset.rows ?? "[]",
  );
const choices = () =>
  screen.getAllByRole("radio").map((r) => r.textContent ?? "");

afterEach(() => {
  cleanup();
  i18n.loadAndActivate({ locale: "en", messages: {} });
  STATS = null;
});

describe("AdvantageChart", () => {
  it("stacks an area for each side in its side line's colour and name", async () => {
    STATS = advantageFile();
    await mount();
    expect(
      areas().map((a) => [a.dataset.name, a.dataset.fill, a.dataset.stack]),
    ).toEqual([
      ["Team 1", "#112233", "share"],
      ["Team 2 (won)", "#445566", "share"],
    ]);
    for (const row of rows()) expect(row.side0 + row.side1).toBeCloseTo(100, 9);
  });

  it("draws the share of the chosen measure", async () => {
    STATS = advantageFile();
    await mount();
    expect(choices()).toEqual([
      "Army value",
      "Economy value",
      "Metal income",
      "Energy income",
    ]);
    expect(rows()[0].side0).toBeCloseTo(53.97);
    act(() => {
      fireEvent.click(screen.getByRole("radio", { name: "Metal income" }));
    });
    expect(rows()[0].side0).toBeCloseTo(63.18);
  });

  it("leaves income out when the file has none", async () => {
    STATS = advantageFileWithoutIncome();
    await mount();
    expect(choices()).toEqual(["Army value", "Economy value"]);
  });

  it("says why when the replay has no stats file", async () => {
    await mount();
    expect(screen.getByText("Not analysed")).toBeTruthy();
    expect(areas()).toHaveLength(0);
  });
});

describe("in another language", () => {
  it("gives the help button a wholly translated name", async () => {
    i18n.loadAndActivate({
      locale: "de",
      messages: { [msg`the advantage`.id]: "Übersetzt" },
    });
    STATS = advantageFile();
    await mount();
    expect(
      screen.getByRole("button", { name: "About Übersetzt" }),
    ).toBeTruthy();
  });
});
