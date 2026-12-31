// @vitest-environment happy-dom
/**
 * What a campaign mission's launch says about difficulty (issue #2220).
 *
 * The mission goes through `launchScenario`, the same function the play
 * drawer and the editor's Test in game call, so the level reaches the engine as
 * the `coilbox_difficulty` modoption by that one route and no other. What is
 * worth pinning here is the input that function is handed: the run's level for a
 * mission that varies by it, and nothing at all otherwise, because "nothing at
 * all" is what every campaign authored before this feature launches with today.
 *
 * No engine and no disk. The launch is stubbed, and it reports a cancelled run
 * (`exitCode: null`), which is the one outcome that ends the flow immediately:
 * nothing is detected, nothing is saved, and the test is left looking at the
 * launch input.
 */

import { act, renderHook, waitFor } from "@testing-library/react";
import { useCallback, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SkirmishDraft } from "../play/drafts";

const {
  composeUnits,
  detectBattleResult,
  installedAtlases,
  varsRead,
  launchScenario,
  loadUnitCopies,
  playLaunch,
  playState,
  progressState,
  resolveCompatTarget,
  saved,
  scanState,
  setProvenance,
} = vi.hoisted(() => ({
  composeUnits: vi.fn(),
  detectBattleResult: vi.fn(),
  // What the runtime's vars file says after a launch, null for no file.
  varsRead: vi.fn(),
  // The folders of the atlas packs installed, set per test.
  installedAtlases: { folders: [] as string[], later: [] as string[] },
  launchScenario: vi.fn(),
  loadUnitCopies: vi.fn(),
  playLaunch: vi.fn(),
  // What `usePlay` says about a launch, set per test.
  playState: { starting: false, running: false },
  resolveCompatTarget: vi.fn(),
  // Dependency archives the scanned game lacks, set per test.
  scanState: { missingDependencies: undefined as string[] | undefined },
  setProvenance: vi.fn(),
  // The stored progress document each render starts from, set per test.
  progressState: {
    file: { schemaVersion: 2, campaigns: {}, finished: {} } as unknown,
  },
  saved: [] as unknown[],
}));

vi.mock("../scenario/launch", () => ({ launchScenario }));
vi.mock("../content/compatSettings", () => ({
  useCompatSettings: () => [{}],
}));
vi.mock("../play/compatTarget", () => ({ resolveCompatTarget }));
vi.mock("../play/detect", async (importActual) => ({
  ...(await importActual<typeof import("../play/detect")>()),
  detectBattleResult,
}));
vi.mock("./bindings", async (importActual) => ({
  ...(await importActual<typeof import("./bindings")>()),
  campaignMissionVarsRead: varsRead,
}));
vi.mock("./units", async (importActual) => ({
  ...(await importActual<typeof import("./units")>()),
  composeUnits,
  loadUnitCopies,
}));
vi.mock("../lego/pack", () => ({
  loadLibraries: async () => ({
    all: [
      {
        library: {
          atlases: [
            {
              tex1: "atlas.png",
              packId: "base",
              file: { name: "atlas.png", folder: null },
            },
            ...installedAtlases.folders.map((folder) => ({
              tex1: "camo.png",
              packId: folder,
              file: { name: "camo.png", folder },
            })),
          ],
        },
      },
      {
        library: {
          atlases: installedAtlases.later.map((folder) => ({
            tex1: "camo.png",
            packId: folder,
            file: { name: "camo.png", folder },
          })),
        },
      },
    ],
  }),
}));

// The progress store, with the plugin taken out of it. `progressState.file` is
// the stored file, and real React state re-renders the hook under test after an
// update exactly as the app's own store does.
vi.mock("./campaigns", () => ({
  useCampaignProgress: () => {
    const [progress, setProgress] = useState(progressState.file);
    const update = useCallback(async (change: (file: unknown) => unknown) => {
      progressState.file = change(progressState.file);
      saved.push(progressState.file);
      setProgress(progressState.file);
    }, []);
    return { progress, update, loading: false, error: null, refresh: vi.fn() };
  },
}));

vi.mock("./scenarioMedia", () => ({
  ensureCampaignScenarioMedia: vi.fn(async () => {}),
}));

vi.mock("../content/bindings", () => ({
  contentDemoInfo: vi.fn(),
  contentListReplays: vi.fn(async () => ({ replays: [] })),
}));

const mapRead = vi.hoisted(() => ({ rooms: false }));
vi.mock("../content/config", () => ({
  primeGameInfo: async () => ({
    options: [
      {
        key: "placementalgo",
        type: "list",
        default: "stratified_random",
        listItems: [{ key: "stratified_random" }, { key: "map_defined" }],
      },
    ],
  }),
  primeMapInfo: async () => ({
    hasRooms: mapRead.rooms,
    hasMetal: mapRead.rooms,
  }),
  primeScan: vi.fn(async () => ({ games: [] })),
  useUnitsyncScan: () => ({
    data: {
      games: [
        {
          name: "BA",
          primaryArchive: { name: "ba.sdz" },
          missingDependencies: scanState.missingDependencies,
        },
      ],
      maps: [{ name: "Comet" }],
    },
    loading: false,
    run: vi.fn(),
  }),
}));

vi.mock("../content/replayUserState", () => ({
  useReplayUserState: () => ({ setProvenance }),
}));

vi.mock("../play/config", () => ({
  toBattleConfig: vi.fn(() => ({ myPlayerName: "Player" })),
  usePreferredTarget: () => ({
    target: {
      enginePath: "/engine",
      dataDir: "/data",
      executable: "/engine/spring",
    },
    loading: false,
  }),
}));

vi.mock("../play/PlayProvider", () => ({
  usePlay: () => ({ ...playState, launch: playLaunch }),
}));

import { primeScan } from "../content/config";
import { toBattleConfig } from "../play/config";
import { newScenario } from "../scenario/create";
import type { Difficulty, Scenario } from "../scenario/model";
import type { Campaign, CampaignMission, ProgressFile } from "./model";
import {
  activePlaythrough,
  campaignPlaythroughs,
  readProgressFile,
} from "./progress";
import { useMissionRun } from "./run";

/** A progress file holding these records, one playthrough each. */
function progressOf(campaigns: object) {
  return readProgressFile(JSON.stringify({ campaigns }));
}

/** A scenario with one actor that is only placed on hard. */
function varying(): Scenario {
  const scenario = newScenario("Beachhead");
  return {
    ...scenario,
    setup: { ...scenario.setup, gameName: "BA", mapName: "Comet" },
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

/** The same scenario with nothing in it that varies by difficulty. */
function flat(): Scenario {
  const scenario = newScenario("Beachhead");
  return {
    ...scenario,
    setup: { ...scenario.setup, gameName: "BA", mapName: "Comet" },
  };
}

function campaignWith(scenario: Scenario): {
  campaign: Campaign;
  mission: CampaignMission;
} {
  const mission: CampaignMission = {
    id: "m1",
    title: "Beachhead",
    briefing: "",
    objectives: [],
    snapshot: {
      gameName: "BA",
      mapName: "Comet",
      participants: [],
      startPosType: 2,
      modOptionValues: {},
    } as unknown as SkirmishDraft,
    scenario,
    disabledUnits: [],
    skippable: false,
  };
  return {
    campaign: {
      schemaVersion: 1,
      id: "c1",
      type: "ta",
      title: "A Campaign",
      description: "",
      missions: [mission],
      createdAt: "",
      updatedAt: "",
    },
    mission,
  };
}

/** A progress document with the run's difficulty already chosen, or not. */
function progressAt(difficulty?: Difficulty): ProgressFile {
  return progressOf({
    c1: {
      completedMissionIds: [],
      updatedAt: "",
      ...(difficulty ? { difficulty } : {}),
    },
  });
}

/** Start the mission and hand back what `launchScenario` was asked for. */
async function launchInput(scenario: Scenario) {
  const { campaign, mission } = campaignWith(scenario);
  const { result } = renderHook(() => useMissionRun(campaign, mission));
  await act(async () => {
    await result.current.start();
  });
  expect(launchScenario).toHaveBeenCalledTimes(1);
  return launchScenario.mock.calls[0][0];
}

beforeEach(() => {
  launchScenario.mockReset();
  launchScenario.mockResolvedValue({
    ok: true,
    config: { myPlayerName: "Player" },
    exitCode: null,
  });
  progressState.file = progressOf({});
  saved.length = 0;
  scanState.missingDependencies = undefined;
  composeUnits.mockReset();
  composeUnits.mockResolvedValue(null);
  loadUnitCopies.mockReset();
  loadUnitCopies.mockResolvedValue(new Map());
  installedAtlases.folders = [];
  installedAtlases.later = [];
  playLaunch.mockReset();
  playLaunch.mockResolvedValue({ exitCode: null });
  playState.starting = false;
  playState.running = false;
  resolveCompatTarget.mockReset();
  resolveCompatTarget.mockResolvedValue({ kind: "off" });
  detectBattleResult.mockReset();
  detectBattleResult.mockResolvedValue({ outcome: "ambiguous", replay: null });
  varsRead.mockReset();
  varsRead.mockResolvedValue({ json: null });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("a campaign mission's difficulty", () => {
  it("launches at the level the run chose", async () => {
    progressState.file = progressAt("easy");

    expect((await launchInput(varying())).difficulty).toBe("easy");
  });

  /**
   * The protection for every campaign already authored. A run nobody has picked
   * a level for launches saying nothing about difficulty, so the start script is
   * the one it has always been and the runtime plays at its own default.
   */
  it("says nothing about it when nobody has chosen", async () => {
    expect((await launchInput(varying())).difficulty).toBeUndefined();
  });

  // Same rule the scenario drawer follows: a mission that plays the same at
  // every level gets no modoption, whatever the run says.
  it("says nothing for a mission that plays the same at every level", async () => {
    progressState.file = progressAt("hard");

    expect((await launchInput(flat())).difficulty).toBeUndefined();
  });

  it("offers the choice only on a mission that varies by it", () => {
    const varies = campaignWith(varying());
    const same = campaignWith(flat());

    expect(
      renderHook(() => useMissionRun(varies.campaign, varies.mission)).result
        .current.variesByDifficulty,
    ).toBe(true);
    expect(
      renderHook(() => useMissionRun(same.campaign, same.mission)).result
        .current.variesByDifficulty,
    ).toBe(false);
  });

  it("keeps a chosen level on the run and launches the next mission at it", async () => {
    const { campaign, mission } = campaignWith(varying());
    const { result } = renderHook(() => useMissionRun(campaign, mission));

    await act(async () => {
      await result.current.setDifficulty("hard");
    });

    await waitFor(() => expect(result.current.difficulty).toBe("hard"));
    expect(activePlaythrough(saved[0] as ProgressFile, "c1")?.difficulty).toBe(
      "hard",
    );

    await act(async () => {
      await result.current.start();
    });
    expect(launchScenario.mock.calls[0][0].difficulty).toBe("hard");
  });
});

describe("a launch whose rescan fails", () => {
  it("shows the failure as the mission's error instead of throwing", async () => {
    vi.mocked(primeScan).mockRejectedValueOnce(
      new Error("no space left on device"),
    );
    launchScenario.mockImplementation(
      async (input: { rescan: () => Promise<unknown> }) => {
        await input.rescan();
        return { ok: true, config: { myPlayerName: "Player" }, exitCode: null };
      },
    );
    const { campaign, mission } = campaignWith(flat());
    const { result } = renderHook(() => useMissionRun(campaign, mission));

    await act(async () => {
      await result.current.start();
    });

    expect(result.current.error).toBe(
      "The content scan failed: no space left on device",
    );
  });
});

describe("a mission on a game with a missing dependency archive (issue #3489)", () => {
  it("cannot start, says which archive and which game, and does not launch", async () => {
    scanState.missingDependencies = ["zero-k v1.7.6.4"];
    const { campaign, mission } = campaignWith(flat());
    const { result } = renderHook(() => useMissionRun(campaign, mission));

    expect(result.current.canStart).toBe(false);
    expect(result.current.dependencyBlock).toBe(
      "Archive not installed: zero-k v1.7.6.4. BA depends on it.",
    );
    await act(async () => {
      await result.current.start();
    });
    expect(launchScenario).not.toHaveBeenCalled();
  });

  it("starts as before when the game lacks nothing", () => {
    scanState.missingDependencies = [];
    const { campaign, mission } = campaignWith(flat());
    const { result } = renderHook(() => useMissionRun(campaign, mission));

    expect(result.current.canStart).toBe(true);
    expect(result.current.dependencyBlock).toBeNull();
  });
});

// Issue #6249. A mission made from a preset plays with the preset's start boxes
// and map options.
describe("a preset mission with start boxes and map options", () => {
  it("hands both to the battle config", async () => {
    const startRects = { "0": { left: 0, top: 0, right: 100, bottom: 100 } };
    const { campaign, mission } = campaignWith(flat());
    const played: CampaignMission = {
      ...mission,
      scenario: undefined,
      snapshot: {
        ...mission.snapshot,
        startRects,
        mapOptionValues: { fog: "1" },
      },
    };
    const { result } = renderHook(() =>
      useMissionRun({ ...campaign, missions: [played] }, played),
    );

    await act(async () => {
      await result.current.start();
    });

    const opts = vi.mocked(toBattleConfig).mock.calls[0][0];
    expect(opts.startRects).toEqual(startRects);
    expect(opts.mapOptions).toEqual({ fog: "1" });
  });

  it.each([
    ["with rooms", true, { placementalgo: "map_defined" }],
    ["without rooms", false, {}],
  ])(
    "starts a map %s with the metal spots it should have",
    async (_, rooms, wanted) => {
      mapRead.rooms = rooms;
      const { campaign, mission } = campaignWith(flat());
      const played: CampaignMission = {
        ...mission,
        scenario: undefined,
        snapshot: { ...mission.snapshot, modOptionValues: {} },
      };
      const { result } = renderHook(() =>
        useMissionRun({ ...campaign, missions: [played] }, played),
      );
      await act(async () => {
        await result.current.start();
      });
      mapRead.rooms = false;

      const opts = vi.mocked(toBattleConfig).mock.calls[0][0];
      expect(opts.modOptions).toEqual(wanted);
    },
  );
});

// Issue #4516. The campaign's builder units reach the engine through a mutator
// written at launch against the game the install gate resolved.
describe("a campaign with units from the unit builder", () => {
  const tank = {
    unitName: "tank",
    projectId: "p-tank",
    name: "Tank",
    builtBy: ["armlab"],
    copiedAt: "",
  };

  function withUnits(scenario?: Scenario) {
    const { campaign, mission } = campaignWith(flat());
    const played = scenario ? mission : { ...mission, scenario: undefined };
    return {
      campaign: { ...campaign, units: [tank], missions: [played] },
      mission: played,
    };
  }

  it("launches a preset mission as the mutator over the resolved game", async () => {
    composeUnits.mockResolvedValue({
      name: "Coilbox campaign c1",
      leftOut: ["armlab is not in BA, so it does not build tank."],
    });
    const { campaign, mission } = withUnits();
    const { result } = renderHook(() => useMissionRun(campaign, mission));

    await act(async () => {
      await result.current.start();
    });

    expect(composeUnits).toHaveBeenCalledWith(
      campaign,
      { enginePath: "/engine", dataDir: "/data", executable: "/engine/spring" },
      { name: "BA", archive: "ba.sdz" },
      {
        game: expect.objectContaining({ name: "BA" }),
        installed: expect.any(Array),
      },
    );
    expect(vi.mocked(toBattleConfig).mock.calls[0][0].gameType).toBe(
      "Coilbox campaign c1",
    );
    expect(playLaunch).toHaveBeenCalledTimes(1);
    expect(result.current.leftOut).toEqual([
      "armlab is not in BA, so it does not build tank.",
    ]);
  });

  it("plays a scenario mission on top of the mutator", async () => {
    composeUnits.mockResolvedValue({
      name: "Coilbox campaign c1",
      leftOut: [],
    });
    const { campaign, mission } = withUnits(flat());
    const { result } = renderHook(() => useMissionRun(campaign, mission));

    await act(async () => {
      await result.current.start();
    });

    expect(launchScenario.mock.calls[0][0].unitsGame).toBe(
      "Coilbox campaign c1",
    );
  });

  it("shows why the mutator could not be written and launches nothing", async () => {
    composeUnits.mockRejectedValue(
      new Error("This campaign's copy of Tank is missing."),
    );
    const { campaign, mission } = withUnits();
    const { result } = renderHook(() => useMissionRun(campaign, mission));

    await act(async () => {
      await result.current.start();
    });

    expect(result.current.error).toBe(
      "This campaign's copy of Tank is missing.",
    );
    expect(playLaunch).not.toHaveBeenCalled();
  });

  it("launches as the game itself when no unit came back", async () => {
    const { campaign, mission } = withUnits();
    const { result } = renderHook(() => useMissionRun(campaign, mission));

    await act(async () => {
      await result.current.start();
    });

    expect(vi.mocked(toBattleConfig).mock.calls[0][0].gameType).toBe("BA");
  });
});

// Issue #4664. A game with its compatibility switch on plays over its mutator,
// and the campaign's units mutator depends on that mutator.
describe("a mission on a game with compatibility mode", () => {
  const USE = {
    kind: "use",
    gameType: "BA (compat 1)",
    gameArchive: "coilbox-compat-ba-1.sdd",
    baseName: "BA",
  };
  const tank = {
    unitName: "tank",
    projectId: "p-tank",
    name: "Tank",
    builtBy: ["armlab"],
    copiedAt: "",
  };

  async function start(withUnits: boolean, scenario = false) {
    const { campaign, mission } = campaignWith(flat());
    const played = scenario ? mission : { ...mission, scenario: undefined };
    const withUnitsCampaign = {
      ...campaign,
      ...(withUnits ? { units: [tank] } : {}),
      missions: [played],
    };
    const { result } = renderHook(() =>
      useMissionRun(withUnitsCampaign, played),
    );
    await act(async () => {
      await result.current.start();
    });
    return { result, campaign: withUnitsCampaign };
  }

  it("resolves the game the mission plays", async () => {
    await start(false);

    expect(resolveCompatTarget.mock.calls[0][0].game.name).toBe("BA");
  });

  it("launches a preset mission as the mutator and names the base game", async () => {
    resolveCompatTarget.mockResolvedValue(USE);
    await start(false);

    const config = vi.mocked(toBattleConfig).mock.calls[0][0];
    expect(config.gameType).toBe("BA (compat 1)");
    expect(config.compatBase).toBe("BA");
  });

  // Issue #6210. The topbar names the mission's game and links back to it.
  it("tells the run it is this mission, on the game and map as written", async () => {
    resolveCompatTarget.mockResolvedValue(USE);
    await start(false);

    expect(playLaunch).toHaveBeenCalledWith(
      "campaign",
      expect.objectContaining({
        about: {
          screen: "/campaign/c1/m1",
          game: "BA",
          map: "Comet",
          title: "Beachhead",
        },
      }),
    );
  });

  it("writes the units mutator over the compat mutator, not the game", async () => {
    resolveCompatTarget.mockResolvedValue(USE);
    composeUnits.mockResolvedValue({
      name: "Coilbox campaign c1",
      leftOut: [],
    });
    await start(true);

    expect(composeUnits.mock.calls[0][2]).toEqual({
      name: "BA (compat 1)",
      archive: "coilbox-compat-ba-1.sdd",
    });
    const config = vi.mocked(toBattleConfig).mock.calls[0][0];
    expect(config.gameType).toBe("Coilbox campaign c1");
    expect(config.compatBase).toBe("BA");
  });

  it("hands a scenario mission the mutator", async () => {
    resolveCompatTarget.mockResolvedValue(USE);
    await start(false, true);

    expect(launchScenario.mock.calls[0][0].compat).toEqual(USE);
  });

  it("launches the game itself and reads nothing more when the switch is off", async () => {
    composeUnits.mockResolvedValue({
      name: "Coilbox campaign c1",
      leftOut: [],
    });
    await start(true);

    expect(composeUnits.mock.calls[0][2]).toEqual({
      name: "BA",
      archive: "ba.sdz",
    });
    expect(
      vi.mocked(toBattleConfig).mock.calls[0][0].compatBase,
    ).toBeUndefined();
  });

  it.each([
    "its mutator has not been built.",
    "its mutator is out of date: the fixes changed.",
  ])("launches nothing and says why when %s", async (why) => {
    const message = `Compatibility mode is on for BA, but ${why} Open BA under Library > Games and choose Rebuild.`;
    resolveCompatTarget.mockResolvedValue({ kind: "blocked", message });
    const { result } = await start(true, true);

    expect(result.current.error).toBe(message);
    expect(composeUnits).not.toHaveBeenCalled();
    expect(launchScenario).not.toHaveBeenCalled();
    expect(playLaunch).not.toHaveBeenCalled();
  });
});

// Issue #4517. A copy that does not hold its atlas is read from the pack it was
// built from, so the gate asks for that pack the way it asks for a map.
describe("a campaign whose units need an atlas pack", () => {
  const camo = {
    unitName: "jeep",
    projectId: "p-jeep",
    name: "Jeep",
    builtBy: [],
    copiedAt: "",
  };

  function copyNeeding(files: string[]) {
    return new Map([
      [
        "jeep",
        {
          dir: "/app/campaign/units/c1/jeep",
          files,
          copy: {
            built: {
              payload: {
                textures: {
                  atlas: { name: "camo.png", pack: "camo-pack", writeAs: "x" },
                  stored: [],
                },
              },
            },
          },
        },
      ],
    ]);
  }

  function run() {
    const { campaign, mission } = campaignWith(flat());
    return renderHook(() =>
      useMissionRun({ ...campaign, units: [camo] }, mission),
    );
  }

  it("reports the pack as missing, like a map, and cannot start", async () => {
    loadUnitCopies.mockResolvedValue(copyNeeding([]));
    const { result } = run();

    await waitFor(() =>
      expect(result.current.missing).toEqual({
        kind: "atlas",
        name: "camo-pack",
      }),
    );
    expect(result.current.needs).toEqual([
      { kind: "atlas", name: "camo-pack" },
    ]);
    expect(result.current.canStart).toBe(false);
  });

  it.each(["folders", "later"] as const)(
    "starts once the pack is installed (%s)",
    async (library) => {
      loadUnitCopies.mockResolvedValue(copyNeeding([]));
      installedAtlases[library] = ["camo-pack"];
      const { result } = run();

      await waitFor(() => expect(loadUnitCopies).toHaveBeenCalled());
      await act(async () => {});
      expect(result.current.needs).toEqual([]);
      expect(result.current.canStart).toBe(true);
    },
  );

  it("asks for nothing when the copy carries its atlas", async () => {
    loadUnitCopies.mockResolvedValue(copyNeeding(["camo.png"]));
    const { result } = run();

    await waitFor(() => expect(loadUnitCopies).toHaveBeenCalled());
    await act(async () => {});
    expect(result.current.needs).toEqual([]);
    expect(result.current.canStart).toBe(true);
  });
});

/**
 * Issue #5294. A persistent var goes in as the campaign's saved value, comes
 * back out of the file the runtime wrote beside the replay, and is saved only
 * when the mission is won.
 */
describe("a campaign mission's persistent vars", () => {
  /** A scenario declaring two vars, of which only `rescued` is persistent. */
  function carrying(): Scenario {
    return {
      ...flat(),
      vars: { rescued: 0, wave: 0 },
      persistentVars: ["rescued"],
    };
  }

  function progressWithVars(vars: Record<string, number>): ProgressFile {
    return progressOf({ c1: { completedMissionIds: [], updatedAt: "", vars } });
  }

  /** The engine exits, the replay names `outcome`, and the vars file says `vars`. */
  async function play(
    outcome: "victory" | "defeat",
    file: (run: string) => unknown,
  ) {
    launchScenario.mockImplementation(async (input) => {
      varsRead.mockResolvedValue({
        json: JSON.stringify(file(input.campaignVars.run)),
      });
      return { ok: true, config: { myPlayerName: "Player" }, exitCode: 0 };
    });
    detectBattleResult.mockResolvedValue({
      outcome,
      replay: { path: "/w/demos/m1.sdfz", filename: "m1.sdfz" },
    });
    const { campaign, mission } = campaignWith(carrying());
    const { result } = renderHook(() => useMissionRun(campaign, mission));
    await act(async () => {
      await result.current.start();
    });
    await waitFor(() => expect(result.current.phase).toBe(outcome));
    expect(varsRead).toHaveBeenCalledWith({ replayPath: "/w/demos/m1.sdfz" });
    return saved.at(-1) as ProgressFile;
  }

  it("hands the mission the saved value of each persistent var, and no other", async () => {
    progressState.file = progressWithVars({ rescued: 4, wave: 9 });

    const input = await launchInput(carrying());
    expect(input.campaignVars.values).toEqual({ rescued: 4 });
    expect(input.campaignVars.run).toMatch(/.+/);
  });

  it("hands nothing over for a mission that marks no var persistent", async () => {
    progressState.file = progressWithVars({ rescued: 4 });

    expect((await launchInput(flat())).campaignVars).toBeUndefined();
  });

  it("saves what a won mission ended with, keeping other saved vars", async () => {
    progressState.file = progressWithVars({ rescued: 4, other: 1 });

    const next = await play("victory", (run) => ({
      run,
      vars: { rescued: 6, wave: 3 },
    }));
    // `wave` is not persistent in this mission, so it is not saved.
    expect(activePlaythrough(next, "c1")?.vars).toEqual({
      rescued: 6,
      other: 1,
    });
    expect(activePlaythrough(next, "c1")?.completedMissionIds).toEqual(["m1"]);
  });

  it("saves nothing from a lost mission", async () => {
    progressState.file = progressWithVars({ rescued: 4 });

    const next = await play("defeat", (run) => ({ run, vars: { rescued: 6 } }));
    expect(activePlaythrough(next, "c1")?.vars).toEqual({ rescued: 4 });
  });

  it("ignores a vars file an earlier launch left behind", async () => {
    progressState.file = progressWithVars({ rescued: 4 });

    const next = await play("victory", () => ({
      run: "an-earlier-launch",
      vars: { rescued: 99 },
    }));
    expect(activePlaythrough(next, "c1")?.vars).toEqual({ rescued: 4 });
  });
});

describe("the playthrough a mission was launched from", () => {
  const win = () => {
    launchScenario.mockResolvedValue({
      ok: true,
      config: { myPlayerName: "Player" },
      exitCode: 0,
    });
    detectBattleResult.mockResolvedValue({
      outcome: "victory",
      replay: { path: "/w/demos/m1.sdfz", filename: "m1.sdfz" },
    });
  };

  async function play() {
    const { campaign, mission } = campaignWith(flat());
    const two = {
      ...campaign,
      missions: [mission, { ...mission, id: "m2" }],
    };
    const { result } = renderHook(() => useMissionRun(two, mission));
    await act(async () => {
      await result.current.start();
    });
    await waitFor(() => expect(result.current.phase).toBe("victory"));
    // Read from the playthrough that was launched, which has `m1` won.
    expect(result.current.nextMission?.id).toBe("m2");
    return saved.at(-1) as ProgressFile;
  }

  it("tags a first attempt with the id the result is then saved under", async () => {
    win();

    const next = await play();
    const id = activePlaythrough(next, "c1")?.id;
    expect(id).toBeTruthy();
    expect(setProvenance).toHaveBeenCalledWith("m1.sdfz", {
      mode: "campaign",
      campaignId: "c1",
      missionId: "m1",
      playthroughId: id,
    });
  });

  it("takes the result, on top of what changed during the game", async () => {
    progressState.file = progressAt("easy");
    win();
    launchScenario.mockImplementation(async () => {
      // Another playthrough is started and another campaign finished while the
      // engine runs.
      const file = progressState.file as ProgressFile;
      progressState.file = {
        ...file,
        campaigns: {
          c1: {
            activeId: "new",
            playthroughs: [
              ...campaignPlaythroughs(file, "c1"),
              {
                id: "new",
                startedAt: "",
                updatedAt: "",
                completedMissionIds: [],
              },
            ],
          },
        },
        finished: { other: "then" },
      };
      return { ok: true, config: { myPlayerName: "Player" }, exitCode: 0 };
    });

    const next = await play();
    const [first, second] = campaignPlaythroughs(next, "c1");
    expect(first.completedMissionIds).toEqual(["m1"]);
    expect(second.completedMissionIds).toEqual([]);
    expect(activePlaythrough(next, "c1")?.id).toBe(second.id);
    expect(next.finished).toEqual({ other: "then" });
  });

  it("records the campaign as finished from a playthrough no longer active", async () => {
    progressState.file = progressAt("easy");
    win();
    launchScenario.mockImplementation(async () => {
      const file = progressState.file as ProgressFile;
      progressState.file = {
        ...file,
        campaigns: {
          c1: {
            activeId: "new",
            playthroughs: [
              ...campaignPlaythroughs(file, "c1"),
              {
                id: "new",
                startedAt: "",
                updatedAt: "",
                completedMissionIds: [],
              },
            ],
          },
        },
      };
      return { ok: true, config: { myPlayerName: "Player" }, exitCode: 0 };
    });
    const { campaign, mission } = campaignWith(flat());
    const { result } = renderHook(() => useMissionRun(campaign, mission));

    await act(async () => {
      await result.current.start();
    });

    expect((saved.at(-1) as ProgressFile).finished.c1).toBeTruthy();
  });
});

describe("while a mission is being launched", () => {
  it("takes no difficulty choice, so one playthrough gets the win", async () => {
    let exit: (result: unknown) => void = () => {};
    launchScenario.mockImplementation(
      () =>
        new Promise((resolve) => {
          exit = resolve;
        }),
    );
    detectBattleResult.mockResolvedValue({
      outcome: "victory",
      replay: { path: "/w/demos/m1.sdfz", filename: "m1.sdfz" },
    });
    const { campaign, mission } = campaignWith(varying());
    const { result } = renderHook(() => useMissionRun(campaign, mission));

    let started: Promise<void> | undefined;
    await act(async () => {
      started = result.current.start();
    });
    await waitFor(() => expect(launchScenario).toHaveBeenCalled());
    expect(result.current.launching).toBe(true);

    await act(async () => {
      await result.current.setDifficulty("hard");
    });
    await act(async () => {
      exit({ ok: true, config: { myPlayerName: "Player" }, exitCode: 0 });
      await started;
    });

    const next = saved.at(-1) as ProgressFile;
    expect(campaignPlaythroughs(next, "c1")).toHaveLength(1);
    expect(activePlaythrough(next, "c1")?.completedMissionIds).toEqual(["m1"]);
    expect(result.current.launching).toBe(false);
  });

  it("is still under way on a briefing opened again", async () => {
    let exit: (result: unknown) => void = () => {};
    launchScenario.mockImplementation(
      () =>
        new Promise((resolve) => {
          exit = resolve;
        }),
    );
    const { campaign, mission } = campaignWith(varying());
    const first = renderHook(() => useMissionRun(campaign, mission));

    let started: Promise<void> | undefined;
    await act(async () => {
      started = first.result.current.start();
    });
    await waitFor(() => expect(launchScenario).toHaveBeenCalled());
    first.unmount();
    const { result } = renderHook(() => useMissionRun(campaign, mission));

    expect(result.current.launching).toBe(true);
    expect(result.current.canStart).toBe(false);
    await act(async () => {
      await result.current.setDifficulty("hard");
    });
    expect(saved).toEqual([]);

    await act(async () => {
      exit({ ok: true, config: { myPlayerName: "Player" }, exitCode: null });
      await started;
    });
    expect(result.current.launching).toBe(false);
    expect(result.current.canStart).toBe(true);
  });

  it("is over once a launch is cancelled", async () => {
    const { campaign, mission } = campaignWith(varying());
    const { result } = renderHook(() => useMissionRun(campaign, mission));

    await act(async () => {
      await result.current.start();
    });

    expect(result.current.launching).toBe(false);
  });

  it("is over when the player cancels a launch that never settles", async () => {
    const exits: ((outcome: unknown) => void)[] = [];
    playLaunch.mockImplementation(
      () => new Promise((resolve) => exits.push(resolve)),
    );
    launchScenario.mockImplementation(
      async (input: { launch: (config: object) => Promise<object> }) => ({
        ...(await input.launch({})),
        ok: true,
        config: { myPlayerName: "Player" },
      }),
    );
    const { campaign, mission } = campaignWith(varying());
    const { result, rerender } = renderHook(() =>
      useMissionRun(campaign, mission),
    );

    let first: Promise<void> | undefined;
    await act(async () => {
      first = result.current.start();
    });
    await waitFor(() => expect(exits).toHaveLength(1));
    playState.starting = true;
    rerender();
    expect(result.current.launching).toBe(true);

    // The topbar X: `usePlay` lets go and the promise stays pending.
    playState.starting = false;
    rerender();
    expect(result.current.launching).toBe(false);
    expect(result.current.canStart).toBe(true);

    let second: Promise<void> | undefined;
    await act(async () => {
      second = result.current.start();
    });
    await waitFor(() => expect(exits).toHaveLength(2));
    playState.starting = true;

    // The cancelled launch settling late leaves the second one blocking.
    await act(async () => {
      exits[0]({ exitCode: null });
      await first;
    });
    rerender();
    expect(result.current.launching).toBe(true);
    expect(result.current.canStart).toBe(false);

    await act(async () => {
      exits[1]({ exitCode: null });
      await second;
    });
    expect(result.current.launching).toBe(false);
  });
});

describe("a mission that is not released (issue #6214)", () => {
  const started = (file: ProgressFile) => {
    progressState.file = file;
    const { campaign, mission } = campaignWith(varying());
    const draft: CampaignMission = {
      ...mission,
      release: { status: "draft", players: "locked" },
    };
    const two = {
      ...campaign,
      missions: [draft, { ...mission, id: "m2" }],
    };
    return renderHook(() => useMissionRun(two, draft)).result;
  };
  const ends = (outcome: "victory" | "ambiguous") => {
    launchScenario.mockResolvedValue({
      ok: true,
      config: { myPlayerName: "Player" },
      exitCode: 0,
    });
    detectBattleResult.mockResolvedValue({
      outcome,
      replay: { path: "/w/demos/m1.sdfz", filename: "m1.sdfz" },
    });
  };
  const files: [string, () => ProgressFile][] = [
    ["no playthrough", () => progressOf({})],
    ["a playthrough", () => progressAt("easy")],
  ];

  describe.each(files)("with %s", (_, file) => {
    it("saves nothing from a win", async () => {
      ends("victory");
      const result = started(file());
      await act(async () => {
        await result.current.start();
      });
      await waitFor(() => expect(result.current.phase).toBe("victory"));
      expect(result.current.nextMission).toBeNull();
      expect(saved).toEqual([]);
      // Still tagged, so it is not counted as a match against the AI.
      expect(setProvenance).toHaveBeenCalledWith(
        "m1.sdfz",
        expect.objectContaining({ mode: "campaign", missionId: "m1" }),
      );
    });

    it("saves nothing from a defeat", async () => {
      ends("ambiguous");
      const result = started(file());
      await act(async () => {
        await result.current.start();
      });
      await act(async () => {
        await result.current.recordDefeat();
      });
      expect(result.current.phase).toBe("defeat");
      expect(saved).toEqual([]);
    });

    it("launches at a chosen level without saving it", async () => {
      const result = started(file());
      await act(async () => {
        await result.current.setDifficulty("hard");
      });
      expect(result.current.difficulty).toBe("hard");
      await act(async () => {
        await result.current.start();
      });
      expect(launchScenario.mock.calls[0][0].difficulty).toBe("hard");
      expect(saved).toEqual([]);
    });
  });
});
