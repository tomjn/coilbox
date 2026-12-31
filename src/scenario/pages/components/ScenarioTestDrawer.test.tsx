// @vitest-environment happy-dom
/**
 * What the drawer says about a run that has finished (issue #2165).
 *
 * The case this exists for is a mission that spawned nothing: it exits with code
 * 0 and reads exactly like a mission that worked, so nothing about the exit
 * status can tell them apart. Only the runtime's own lines in the engine log
 * can, which is why the panel is not gated on an abnormal exit and why every
 * test here runs with `exitCode: 0`.
 *
 * `runLog.test.ts` covers which lines belong to a run. This covers the wiring:
 * that the log is read at all, that it is read for the author and not the
 * player, and that a quiet run is told apart from a log that could not be read.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  launchScenario,
  playInfolog,
  scanState,
  primeScan,
  contentListReplays,
  detectBattleResult,
  recordWin,
  resolveCompatTarget,
} = vi.hoisted(() => ({
  resolveCompatTarget: vi.fn(),
  launchScenario: vi.fn(),
  playInfolog: vi.fn(),
  contentListReplays: vi.fn(),
  detectBattleResult: vi.fn(),
  recordWin: vi.fn(),
  // Set by the tests where the scan failed: the hook answers `data: null`
  // with the engine's reason.
  scanState: { error: null as string | null, games: [] as unknown[] },
  primeScan: vi.fn(async () => ({ games: [] as unknown[] })),
}));

// The launch itself is `launch.test.ts`'s. What is under test is what the drawer
// does once one has come back, so it is stubbed down to the callback it makes
// and the result it returns.
vi.mock("../../launch", () => ({
  launchScenario,
  scenarioLaunchBlocker: () => null,
  missionIssueSummary: () => "",
}));
vi.mock("@/play/bindings", () => ({ playInfolog }));
// How the run ended is `detect.test.ts`'s. Stubbed to the verdict it hands back.
vi.mock("@/content/bindings", () => ({ contentListReplays }));
vi.mock("@/play/detect", () => ({ detectBattleResult }));
vi.mock("../../wins", () => ({
  useScenarioWins: () => ({ wins: {}, recordWin }),
}));
vi.mock("@/play/config", () => ({
  usePreferredTarget: () => ({
    target: {
      dataDir: "/data",
      enginePath: "/engine",
      executable: "/engine/spring",
    },
    loading: false,
  }),
}));
vi.mock("@/content/config", () => ({
  useUnitsyncScan: () => ({
    data: scanState.error ? null : { games: scanState.games },
    error: scanState.error,
    loading: false,
  }),
  primeScan,
}));
vi.mock("@/content/compatSettings", () => ({
  useCompatSettings: () => [{}],
}));
vi.mock("@/play/compatTarget", () => ({ resolveCompatTarget }));
const { useGameFeatures } = vi.hoisted(() => ({
  useGameFeatures: vi.fn(),
}));
vi.mock("@/lib/mapFeatures/useGameFeatures", () => ({ useGameFeatures }));
vi.mock("@/content/useGameUnits", () => ({
  useGameUnits: () => ({ units: [], archive: null }),
}));
const playLaunch = vi.hoisted(() =>
  vi.fn(async (_kind: string, _opts: unknown) => ({})),
);
vi.mock("@/play/PlayProvider", () => ({
  usePlay: () => ({ running: false, launch: playLaunch }),
}));
// The adopted route, so the mutator's offer is not part of what is on screen.
vi.mock("./useScenarioGate", () => ({
  useScenarioGate: () => ({ route: "adopted", reason: null, available: null }),
}));
const { useMapRooms } = vi.hoisted(() => ({
  useMapRooms: vi.fn((_map: string | undefined) => ({
    rooms: null as unknown,
    ...{ reading: false, failed: false },
  })),
}));
vi.mock("./useMapRooms", () => ({ useMapRooms }));
vi.mock("./useScenarioMapExtent", () => ({
  useScenarioMapExtent: () => null,
}));
vi.mock("../../storage", () => ({
  ensureBundledScenarioMedia: async () => {},
}));

import { newScenario } from "../../create";
import type { Scenario } from "../../model";
import { ScenarioTestDrawer } from "./ScenarioTestDrawer";

/** A refusal the runtime logs, in the shape Spring's formatter writes it. */
const REFUSED =
  "[t=00:00:25.001200][f=0000030] [coilbox-mission] Error: the engine refused to spawn corkrog for team 1 at 900,800, so it is not on the map";
/** One of the engine's own, which every run has and none of which is the news. */
const DEPRECATED =
  '[t=00:00:22.144642][f=-000001] Error: [SetConfigString] key "UsePBO" is deprecated';

/** A run that ends cleanly, which is the only kind this panel is for. */
function clean() {
  launchScenario.mockImplementation(
    async (input: { launch: (config: unknown) => Promise<unknown> }) => {
      await input.launch({});
      return {
        ok: true,
        route: "adopted",
        reason: "",
        dir: "/games/Example",
        mission: "missions/demo/mission.lua",
        gameType: "Example",
        config: {},
        exitCode: 0,
        warnings: [],
      };
    },
  );
}

function withLog(lines: string[]) {
  playInfolog.mockResolvedValue({
    log: {
      path: "/data/infolog.txt",
      // Comfortably after the launch, so the tail belongs to this run.
      modifiedMs: Date.now() + 60_000,
      totalLines: lines.length,
      lines,
      truncated: false,
    },
  });
}

async function press(mode: "test" | "play") {
  render(<ScenarioTestDrawer scenario={newScenario("Demo")} mode={mode} />);
  const label = mode === "test" ? "Test in game" : "Play";
  screen.getByRole("button", { name: label }).click();
}

beforeEach(() => {
  vi.clearAllMocks();
  scanState.error = null;
  scanState.games = [];
  resolveCompatTarget.mockResolvedValue({ kind: "off" });
  useGameFeatures.mockReturnValue({ features: [], loading: false });
  clean();
  contentListReplays.mockResolvedValue({ replays: [{ path: "/old.sdfz" }] });
  detectBattleResult.mockResolvedValue({ outcome: "ambiguous", replay: null });
});
afterEach(cleanup);

describe("the engine log after a scenario test run", () => {
  it("shows what the runtime refused, on a run that exited with code 0", async () => {
    withLog([REFUSED, DEPRECATED]);
    await press("test");

    expect(
      await screen.findByText(/reported 1 problem while it played/),
    ).toBeTruthy();
    expect(screen.getByText(REFUSED)).toBeTruthy();
    expect(playInfolog).toHaveBeenCalledWith({
      dataDir: "/data",
      maxLines: 500,
    });
  });

  it("folds the engine's own errors away rather than burying the runtime's", async () => {
    withLog([REFUSED, DEPRECATED]);
    await press("test");

    // The count is offered, and the line itself is behind the trigger: an
    // author looking for their own mistake should not have to read past the
    // engine's routine deprecation notices to find it.
    expect(
      await screen.findByText(/logged one error or warning of its own/),
    ).toBeTruthy();
    expect(screen.queryByText(DEPRECATED)).toBeNull();
  });

  it("says a quiet runtime means everything reached the map", async () => {
    withLog([DEPRECATED]);
    await press("test");

    expect(
      await screen.findByText(/reported nothing, so everything/),
    ).toBeTruthy();
  });

  it("says so when the log could not be read at all", async () => {
    playInfolog.mockRejectedValue(new Error("no infolog anywhere"));
    await press("test");

    expect(
      await screen.findByText(/log could not be read for this run/),
    ).toBeTruthy();
  });

  it("says so when the newest log predates the run", async () => {
    playInfolog.mockResolvedValue({
      log: {
        path: "/data/infolog.txt",
        modifiedMs: Date.now() - 60_000,
        totalLines: 1,
        lines: [REFUSED],
        truncated: false,
      },
    });
    await press("test");

    // Yesterday's refusal is not this run's evidence, and showing it would read
    // as though it were.
    expect(
      await screen.findByText(/log could not be read for this run/),
    ).toBeTruthy();
    expect(screen.queryByText(REFUSED)).toBeNull();
  });

  it("reads no log for a player, who has nothing to debug", async () => {
    withLog([REFUSED]);
    await press("play");

    expect(
      await screen.findByText(/The game has closed. Play it again from here./),
    ).toBeTruthy();
    expect(playInfolog).not.toHaveBeenCalled();
    expect(screen.queryByText(REFUSED)).toBeNull();
  });
});

/**
 * Issue #6842. An author's test is refused over a feature the game does not
 * have, so the launch is handed the game's features. A player's is not.
 */
describe("the features a launch is checked against", () => {
  const features = [{ name: "rock" }];
  function withFeature(): Scenario {
    return {
      ...newScenario("Demo"),
      features: [
        { id: "f1", featureDef: "obelisk", pos: { x: 1, z: 1 }, heading: 0 },
      ],
    };
  }
  /** The read as the hook answers it: nothing unless it was asked for. */
  function reads(loading: boolean) {
    useGameFeatures.mockImplementation(
      (_game: string, _map: string, enabled: boolean) =>
        enabled && !loading
          ? { features, loading: false }
          : { features: [], loading: enabled && loading },
    );
  }

  it("are the game's own when an author tests", async () => {
    reads(false);
    render(<ScenarioTestDrawer scenario={withFeature()} />);
    fireEvent.click(screen.getByRole("button", { name: "Test in game" }));

    await vi.waitFor(() => expect(launchScenario).toHaveBeenCalled());
    expect(launchScenario.mock.calls[0][0].features).toEqual(features);
  });

  it("are waited for, so a quick press is not a launch without the check", () => {
    reads(true);
    const { rerender } = render(
      <ScenarioTestDrawer scenario={withFeature()} />,
    );
    const button = () => screen.getByRole<HTMLButtonElement>("button");
    expect(button().disabled).toBe(true);

    reads(false);
    rerender(<ScenarioTestDrawer scenario={withFeature()} />);
    expect(button().disabled).toBe(false);
  });

  it("are left out for a player, and never waited for", async () => {
    reads(true);
    render(<ScenarioTestDrawer scenario={withFeature()} mode="play" />);
    fireEvent.click(screen.getByRole("button", { name: "Play" }));

    await vi.waitFor(() => expect(launchScenario).toHaveBeenCalled());
    expect(launchScenario.mock.calls[0][0].features).toBeUndefined();
  });

  it("are not read for a scenario that places none", async () => {
    reads(true);
    render(<ScenarioTestDrawer scenario={newScenario("Demo")} />);
    fireEvent.click(screen.getByRole("button", { name: "Test in game" }));

    await vi.waitFor(() => expect(launchScenario).toHaveBeenCalled());
    expect(launchScenario.mock.calls[0][0].features).toBeUndefined();
  });
});

/** Issue #7510. The doors are checked for an author, as the features are. */
describe("the doors a launch is checked against", () => {
  const map = (mapName: string | undefined, reading: boolean) => ({
    rooms: mapName === undefined || reading ? undefined : null,
    ...{ reading: mapName !== undefined && reading, failed: false },
  });
  const withDoor = (): Scenario => {
    const made = newScenario("Demo");
    return {
      ...made,
      setup: { ...made.setup, mapName: "Base" },
      doors: [{ id: "gate", door: "d1" }],
    };
  };
  afterEach(() => {
    useMapRooms.mockImplementation((mapName) => map(mapName, false));
  });

  it("are waited for, and then given to the launch", async () => {
    useMapRooms.mockImplementation((mapName) => map(mapName, true));
    const { rerender } = render(<ScenarioTestDrawer scenario={withDoor()} />);
    const button = () => screen.getByRole<HTMLButtonElement>("button");
    expect(button().disabled).toBe(true);

    useMapRooms.mockImplementation((mapName) => map(mapName, false));
    rerender(<ScenarioTestDrawer scenario={withDoor()} />);
    fireEvent.click(button());
    await vi.waitFor(() => expect(launchScenario).toHaveBeenCalled());
    expect(launchScenario.mock.calls[0][0].rooms).toBeNull();
  });

  it("are neither read nor waited for when a player plays", async () => {
    useMapRooms.mockImplementation((mapName) => map(mapName, true));
    render(<ScenarioTestDrawer scenario={withDoor()} mode="play" />);
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    await vi.waitFor(() => expect(launchScenario).toHaveBeenCalled());
    expect(launchScenario.mock.calls[0][0].rooms).toBeUndefined();
  });
});

/**
 * Issue #2164. The choice is offered by the same drawer the Campaigns page
 * opens, so a player pressing Play and an author testing a change pick their
 * difficulty in one place.
 */
describe("choosing a difficulty before the launch", () => {
  /** A scenario with one thing in it that only exists on hard. */
  function varying(): Scenario {
    const scenario = newScenario("Demo");
    return {
      ...scenario,
      actors: [
        {
          id: "boss",
          unitDef: "corcom",
          team: "enemy",
          pos: { x: 500, z: 500 },
          facing: 0,
          difficulty: { atLeast: "hard" },
        },
      ],
    };
  }

  it("offers nothing for a scenario that plays the same either way", () => {
    render(<ScenarioTestDrawer scenario={newScenario("Demo")} mode="play" />);

    expect(screen.queryByText("How hard should it be?")).toBeNull();
    expect(screen.queryByRole("radio", { name: "Hard" })).toBeNull();
  });

  it("launches at the middle of the ladder without being touched", async () => {
    render(<ScenarioTestDrawer scenario={varying()} mode="play" />);
    screen.getByText("How hard should it be?");
    screen.getByRole("button", { name: "Play" }).click();

    await vi.waitFor(() =>
      expect(launchScenario.mock.calls[0][0].difficulty).toBe("normal"),
    );
  });

  it("launches at the one that was picked", async () => {
    render(<ScenarioTestDrawer scenario={varying()} mode="play" />);
    fireEvent.click(screen.getByRole("radio", { name: "Hard" }));
    fireEvent.click(screen.getByRole("button", { name: "Play" }));

    await vi.waitFor(() =>
      expect(launchScenario.mock.calls[0][0].difficulty).toBe("hard"),
    );
  });

  // The launch has to be told nothing rather than told the default, or a
  // scenario that gates nothing gets a modoption it never had.
  it("says nothing about difficulty for a scenario that does not vary", async () => {
    render(<ScenarioTestDrawer scenario={newScenario("Demo")} mode="play" />);
    screen.getByRole("button", { name: "Play" }).click();

    await vi.waitFor(() =>
      expect(launchScenario.mock.calls[0][0].difficulty).toBeUndefined(),
    );
  });
});

/**
 * Issue #3549. A scenario played on its own keeps a record of being won, which
 * is what tells a distribution's start card for it to go away.
 */
describe("recording a win when a player plays a scenario", () => {
  it("records a win the replay shows", async () => {
    detectBattleResult.mockResolvedValue({ outcome: "victory", replay: null });
    const scenario = newScenario("Demo");
    render(<ScenarioTestDrawer scenario={scenario} mode="play" />);
    screen.getByRole("button", { name: "Play" }).click();

    expect(await screen.findByText(/You won/)).toBeTruthy();
    expect(recordWin).toHaveBeenCalledWith(scenario.id);
    // Told from the replays that were already there before the launch.
    expect(detectBattleResult.mock.calls[0][0].beforePaths).toEqual(
      new Set(["/old.sdfz"]),
    );
  });

  it("records nothing for a defeat", async () => {
    detectBattleResult.mockResolvedValue({ outcome: "defeat", replay: null });
    await press("play");

    await screen.findByText(/The game has closed/);
    await vi.waitFor(() => expect(detectBattleResult).toHaveBeenCalled());
    expect(recordWin).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "I won" })).toBeNull();
  });

  it("asks the player when the replay does not say, and takes their word", async () => {
    const scenario = newScenario("Demo");
    render(<ScenarioTestDrawer scenario={scenario} mode="play" />);
    screen.getByRole("button", { name: "Play" }).click();

    fireEvent.click(await screen.findByRole("button", { name: "I won" }));
    expect(recordWin).toHaveBeenCalledWith(scenario.id);
    expect(screen.getByText(/You won/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "I won" })).toBeNull();
  });

  it("still asks when the replays could not be listed before the launch", async () => {
    contentListReplays.mockRejectedValue(new Error("unreadable"));
    await press("play");

    expect(await screen.findByRole("button", { name: "I won" })).toBeTruthy();
    expect(detectBattleResult).not.toHaveBeenCalled();
  });

  it("records nothing for an author's test run", async () => {
    withLog([]);
    detectBattleResult.mockResolvedValue({ outcome: "victory", replay: null });
    await press("test");

    await screen.findByText(/Test again to play a change/);
    expect(contentListReplays).not.toHaveBeenCalled();
    expect(detectBattleResult).not.toHaveBeenCalled();
    expect(recordWin).not.toHaveBeenCalled();
  });
});

/** Issue #3423: a scan whose unitsync Init failed has no games, not no game. */
describe("a scan that failed", () => {
  it("gives the reason, claims nothing is missing, and keeps the launch off", () => {
    scanState.error = "no space left on device";
    render(<ScenarioTestDrawer scenario={newScenario("Demo")} mode="test" />);

    expect(
      screen.getByText("The content scan failed: no space left on device"),
    ).toBeTruthy();
    expect(
      (
        screen.getByRole("button", {
          name: "Test in game",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(document.body.textContent).not.toMatch(
      /not installed|No game is installed|Download|Reading your installed games/,
    );
  });

  it("shows a rescan that throws during a launch as the failure", async () => {
    primeScan.mockRejectedValueOnce(new Error("no space left on device"));
    launchScenario.mockImplementation(
      async (input: { rescan: () => Promise<unknown> }) => {
        await input.rescan();
        return { ok: true };
      },
    );
    render(<ScenarioTestDrawer scenario={newScenario("Demo")} mode="test" />);
    screen.getByRole("button", { name: "Test in game" }).click();

    expect(await screen.findByText(/no space left on device/)).toBeTruthy();
  });
});

/** Issue #4664. The scenario's game's compatibility switch decides the launch. */
describe("a game with compatibility mode", () => {
  const GAME = {
    name: "Demo Game",
    primaryArchive: { name: "demo-game.sd7" },
  };
  function scenarioOnGame(): Scenario {
    const scenario = newScenario("Demo");
    return { ...scenario, setup: { ...scenario.setup, gameName: GAME.name } };
  }
  function press() {
    render(<ScenarioTestDrawer scenario={scenarioOnGame()} mode="play" />);
    screen.getByRole("button", { name: "Play" }).click();
  }

  beforeEach(() => {
    scanState.games = [GAME];
  });

  it("resolves the scenario's game and hands the mutator to the launch", async () => {
    const use = {
      kind: "use",
      gameType: "Demo Game (compat 1)",
      gameArchive: "coilbox-compat-demo-game-1.sdd",
      baseName: "Demo Game",
    };
    resolveCompatTarget.mockResolvedValue(use);
    press();

    await screen.findByText(/The game has closed/);
    expect(resolveCompatTarget.mock.calls[0][0].game).toBe(GAME);
    expect(launchScenario.mock.calls[0][0].compat).toEqual(use);
    expect(playLaunch.mock.calls[0]?.[1]).toMatchObject({
      about: { screen: "/", game: GAME.name },
    });
  });

  it("launches the game itself when the switch is off", async () => {
    press();

    await screen.findByText(/The game has closed/);
    expect(launchScenario.mock.calls[0][0].compat).toBeUndefined();
  });

  it.each([
    "its mutator has not been built.",
    "its mutator is out of date: the fixes changed.",
  ])("does not launch, and says why, when %s", async (why) => {
    const message = `Compatibility mode is on for Demo Game, but ${why} Open Demo Game under Library > Games and choose Rebuild.`;
    resolveCompatTarget.mockResolvedValue({ kind: "blocked", message });
    press();

    expect(await screen.findByText(message)).toBeTruthy();
    expect(launchScenario).not.toHaveBeenCalled();
  });
});
