// @vitest-environment happy-dom
/**
 * The Match statistics and Match figures headings in another language. The name
 * of each help button, which a screen reader reads out, is translated whole.
 * Also the tiles' counts, which read as one or as many.
 */
import { msg } from "@lingui/core/macro";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { i18n } from "@/i18n";
import type { DemoInfo } from "../../bindings";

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

describe("the players tile", () => {
  it("counts one bot in the singular", () => {
    render(<MatchStatsSection info={info(1)} replayPath="/a" part="tiles" />);
    expect(screen.getByText("1 of them a bot")).toBeTruthy();
    cleanup();
    render(<MatchStatsSection info={info(2)} replayPath="/a" part="tiles" />);
    expect(screen.getByText("2 of them bots")).toBeTruthy();
  });
});
