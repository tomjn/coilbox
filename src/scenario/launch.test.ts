import { beforeEach, describe, expect, it, vi } from "vitest";

const runtimeStatusMock = vi.fn();
const writeMissionMock = vi.fn();
const testMutatorMock = vi.fn();
const readMissionMock = vi.fn();
const gameRuntimeMock = vi.fn();
const gameMissionFileMock = vi.fn();
const writeGameMissionMock = vi.fn();
const evalMissionMock = vi.fn();
const mediaWriteMock = vi.fn();

// launch.ts reaches the plugin through bindings.ts, whose plugin-sdk import
// Vitest's node resolver cannot load from the published dist. Stubbed the way
// mutator.test.ts stubs it.
vi.mock("./bindings", () => ({
  scenarioRuntimeStatus: (...args: unknown[]) => runtimeStatusMock(...args),
  scenarioWriteMission: (...args: unknown[]) => writeMissionMock(...args),
  scenarioTestMutator: (...args: unknown[]) => testMutatorMock(...args),
  scenarioReadMission: (...args: unknown[]) => readMissionMock(...args),
  scenarioGameRuntime: (...args: unknown[]) => gameRuntimeMock(...args),
  scenarioGameMissionFile: (...args: unknown[]) => gameMissionFileMock(...args),
  scenarioWriteGameMission: (...args: unknown[]) =>
    writeGameMissionMock(...args),
  scenarioEvalMission: (...args: unknown[]) => evalMissionMock(...args),
  scenarioMediaWrite: (...args: unknown[]) => mediaWriteMock(...args),
}));

const mapMetalMock = vi.fn();
vi.mock("../play/mapMetal", () => ({
  mapMetalAtLaunch: (...args: unknown[]) => mapMetalMock(...args),
}));

import type { GameItem } from "../content/bindings";
import { MUTATOR_FOLDER } from "../lib/generatedGames";
import type { Participant } from "../play/participants";
import { compileScenario } from "./compile";
import {
  CAMPAIGN_RUN_MODOPTION,
  CAMPAIGN_VARS_MODOPTION,
  DIFFICULTY_MODOPTION,
  encodeCampaignVars,
  launchScenario,
  MISSION_MODOPTION,
  missionIssueMessage,
  scenarioLaunchBlock,
  scenarioLaunchBlocker,
  scenarioRoute,
} from "./launch";
import { parseScenario, type Scenario } from "./model";
import type { GameOrigin } from "./storage";
import { missionDriftedFromDocument } from "./wording";

const you: Participant = {
  id: "you",
  kind: "you",
  name: "Player",
  side: "",
  color: [1, 0, 0],
  allyTeam: 0,
  spectator: false,
};

function build(overrides: Record<string, unknown> = {}): Scenario {
  const scenario = parseScenario({
    id: "s1",
    name: "Scenario",
    runtimeVersion: 1,
    setup: {
      gameName: "Splinter Faction test",
      mapName: "Comet Catcher Redux",
      startPosType: 0,
      modOptionValues: { deathmode: "com" },
      participants: [you],
    },
    teams: { you: {} },
    ...overrides,
  });
  if (!scenario) throw new Error("fixture is not a valid scenario");
  return scenario;
}

/** A game as the content scan reports it. */
function game(name: string, archive: string, path?: string): GameItem {
  return {
    name,
    primaryArchive: { name: archive, path },
    dependencyArchives: [],
    info: {},
  };
}

const LOOSE = game("Splinter Faction test", "sf.sdd", "/games/sf.sdd");
const PACKAGED = game("Splinter Faction test", "sf.sdz");
/** The same packaged game, at the path a real content scan reports for it. */
const PACKAGED_AT = game("Splinter Faction test", "sf.sdz", "/games/sf.sdz");
const MUTATOR = game("Coilbox mission test test", MUTATOR_FOLDER, "/m");

/** A mission the packaged game ships in its own archive (issue #2160). */
const SHIPPED: GameOrigin = {
  gameName: "Splinter Faction test",
  archivePath: "/games/sf.sdz",
  folder: "first-contact",
  loose: false,
};

/** The same mission, in a loose game coilbox can write back into. */
const SHIPPED_LOOSE: GameOrigin = {
  gameName: "Splinter Faction test",
  archivePath: "/games/sf.sdd",
  folder: "first-contact",
  loose: true,
};

/**
 * What that mission's `mission.lua` holds, as the archive hands it over.
 *
 * Nothing compiled this, so it has drifted from every document: the tests that
 * care about a mission still matching its document ship
 * `compileScenario(build())` instead.
 */
const SHIPPED_LUA = "return { schemaVersion = 1 }";

/** The archive handing a file over, as `scenario_game_mission_file` does. */
const archived = (text: string) => ({
  base64: Buffer.from(text).toString("base64"),
});

describe("scenarioRoute", () => {
  it("lets a game that vendors a new enough runtime play the scenario itself", () => {
    const choice = scenarioRoute({
      game: LOOSE,
      installed: 2,
      required: 1,
      reader: "author",
    });

    expect(choice.route).toBe("adopted");
    expect(choice.reason).toContain("version 2");
  });

  it("sends a packaged game to the mutator, because it cannot be written into", () => {
    const choice = scenarioRoute({
      game: PACKAGED,
      installed: 2,
      required: 1,
      reader: "author",
    });

    expect(choice.route).toBe("mutator");
    expect(choice.reason).toContain("packaged archive");
  });

  it("sends a game with no runtime to the mutator", () => {
    const choice = scenarioRoute({
      game: LOOSE,
      installed: null,
      required: 1,
      reader: "author",
    });

    expect(choice.route).toBe("mutator");
    expect(choice.reason).toContain("has not adopted");
  });

  it("tells a player what coilbox does rather than how it does it", () => {
    const choice = scenarioRoute({
      game: PACKAGED,
      installed: null,
      required: 1,
      reader: "player",
    });

    expect(choice.route).toBe("mutator");
    expect(choice.reason).not.toContain("mutator");
    expect(choice.reason).toContain("cannot play a scenario on its own");
  });

  it("sends a game whose runtime is older than the scenario to the mutator", () => {
    const choice = scenarioRoute({
      game: LOOSE,
      installed: 1,
      required: 3,
      reader: "author",
    });

    expect(choice.route).toBe("mutator");
    expect(choice.reason).toContain("needs version 3");
  });

  /**
   * Issue #2160. The `.sdd` test is really "can coilbox write the mission?",
   * and a game that ships the mission itself is never asked to be written into.
   */
  it("lets a packaged game play a mission it ships itself", () => {
    const choice = scenarioRoute({
      game: PACKAGED,
      installed: 3,
      required: 3,
      reader: "author",
      missionInGame: true,
    });

    expect(choice.route).toBe("adopted");
    expect(choice.reason).toContain("ships this mission");
  });

  it("still sends a packaged game to the mutator when the mission is not in it", () => {
    const choice = scenarioRoute({
      game: PACKAGED,
      installed: 3,
      required: 3,
      reader: "author",
      missionInGame: false,
    });

    expect(choice.route).toBe("mutator");
    expect(choice.reason).toContain("packaged archive");
  });

  it("sends a packaged game to the mutator when its runtime is too old", () => {
    const choice = scenarioRoute({
      game: PACKAGED,
      installed: 1,
      required: 3,
      reader: "author",
      missionInGame: true,
    });

    expect(choice.route).toBe("mutator");
    expect(choice.reason).toContain("needs version 3");
  });

  /**
   * The runtime question is asked before the write question, so a packaged game
   * with no runtime hears the one thing a maintainer can act on: adopt it.
   */
  it("tells a packaged game with no runtime to adopt one, not that it is packaged", () => {
    const choice = scenarioRoute({
      game: PACKAGED,
      installed: null,
      required: 1,
      reader: "author",
      missionInGame: false,
    });

    expect(choice.route).toBe("mutator");
    expect(choice.reason).toContain("has not adopted");
  });
});

describe("launchScenario", () => {
  const launch = vi.fn();
  const rescan = vi.fn();

  function run(
    scenario: Scenario,
    games: GameItem[],
    extra: Partial<Parameters<typeof launchScenario>[0]> = {},
  ) {
    return launchScenario({
      scenario,
      reader: "author",
      dataDir: "/data",
      games,
      rescan,
      launch,
      ...extra,
    });
  }

  beforeEach(() => {
    runtimeStatusMock.mockReset();
    writeMissionMock.mockReset();
    testMutatorMock.mockReset();
    readMissionMock.mockReset();
    gameRuntimeMock.mockReset();
    gameMissionFileMock.mockReset();
    writeGameMissionMock.mockReset();
    evalMissionMock.mockReset();
    mediaWriteMock.mockReset();
    launch.mockReset();
    rescan.mockReset();
    mediaWriteMock.mockResolvedValue({});

    gameRuntimeMock.mockResolvedValue({
      installed: { version: 1, schemaVersion: 1, conditions: [], actions: [] },
    });
    gameMissionFileMock.mockResolvedValue(archived(SHIPPED_LUA));
    writeGameMissionMock.mockResolvedValue({
      dir: "/games/sf.sdd/missions/first-contact",
    });
    evalMissionMock.mockResolvedValue({ mission: { schemaVersion: 1 } });
    runtimeStatusMock.mockResolvedValue({
      installed: { version: 1, schemaVersion: 1, conditions: [], actions: [] },
      available: { version: 1, schemaVersion: 1, conditions: [], actions: [] },
    });
    writeMissionMock.mockResolvedValue({
      dir: "/games/sf.sdd/missions/s1",
      media: [],
    });
    testMutatorMock.mockResolvedValue({
      dir: "/data/games/coilbox-mission-test.sdd",
      folder: MUTATOR_FOLDER,
      installed: { version: 1, schemaVersion: 1, conditions: [], actions: [] },
      files: [],
      media: [],
    });
    readMissionMock.mockResolvedValue({ mission: { schemaVersion: 1 } });
    rescan.mockResolvedValue([LOOSE, MUTATOR]);
    launch.mockResolvedValue({ exitCode: 0 });
  });

  it("writes the mission into a game that vendors the runtime, and plays it as itself", async () => {
    const result = await run(build(), [LOOSE]);

    expect(writeMissionMock).toHaveBeenCalledWith({
      root: "/games/sf.sdd",
      scenarioId: "s1",
      mission: expect.stringContaining("Compiled by coilbox"),
    });
    expect(testMutatorMock).not.toHaveBeenCalled();
    expect(result.ok && result.route).toBe("adopted");
    expect(result.ok && result.config.gameType).toBe("Splinter Faction test");
    expect(result.ok && result.mission).toBe("missions/s1/mission.lua");
  });

  it("plays with the map's own metal spots where the map and the game have them", async () => {
    mapMetalMock.mockImplementation(async (values: object) => ({
      ...values,
      placementalgo: "map_defined",
    }));
    const result = await run(build(), [LOOSE], { enginePath: "/engine" });

    expect(mapMetalMock).toHaveBeenCalledWith(
      { deathmode: "com" },
      {
        enginePath: "/engine",
        dataDir: "/data",
        gameArchive: "sf.sdd",
        mapName: "Comet Catcher Redux",
      },
    );
    expect(result.ok && result.config.modOptions).toEqual({
      deathmode: "com",
      placementalgo: "map_defined",
      [MISSION_MODOPTION]: "s1",
    });
  });

  it("arms the runtime with the scenario id, keeping the setup's own modoptions", async () => {
    const result = await run(build(), [LOOSE]);

    expect(result.ok && result.config.modOptions).toEqual({
      deathmode: "com",
      [MISSION_MODOPTION]: "s1",
    });
  });

  /**
   * Issue #2164. The difficulty is a property of this launch rather than of the
   * document, so it rides in a modoption. Left out entirely when nobody chose,
   * which is what keeps the start script of a scenario that gates nothing the
   * one it always was.
   */
  it("tells the runtime which difficulty to play, when one was chosen", async () => {
    const result = await run(build(), [LOOSE], { difficulty: "hard" });

    expect(result.ok && result.config.modOptions).toEqual({
      deathmode: "com",
      [MISSION_MODOPTION]: "s1",
      [DIFFICULTY_MODOPTION]: "hard",
    });
  });

  // Issue #5294.
  it("hands a campaign mission its run token and saved vars", async () => {
    const result = await run(build(), [LOOSE], {
      campaignVars: { run: "tok", values: { rescued: 2 } },
    });

    expect(result.ok && result.config.modOptions).toEqual({
      deathmode: "com",
      [MISSION_MODOPTION]: "s1",
      [CAMPAIGN_RUN_MODOPTION]: "tok",
      [CAMPAIGN_VARS_MODOPTION]: "rescued=2",
    });
  });

  it("sends the token without a vars modoption when nothing is saved yet", async () => {
    const result = await run(build(), [LOOSE], {
      campaignVars: { run: "tok", values: {} },
    });

    const options = result.ok ? (result.config.modOptions ?? {}) : {};
    expect(options[CAMPAIGN_RUN_MODOPTION]).toBe("tok");
    expect(CAMPAIGN_VARS_MODOPTION in options).toBe(false);
  });

  it("encodes a var name so it cannot end the start script line", () => {
    expect(encodeCampaignVars({ "b;x": 1, "a,=": -0.5 })).toBe(
      "a%2C%3D=-0.5,b%3Bx=1",
    );
  });

  it("says nothing about difficulty when none was chosen", async () => {
    const result = await run(build(), [LOOSE]);

    expect(
      result.ok && DIFFICULTY_MODOPTION in (result.config.modOptions ?? {}),
    ).toBe(false);
  });

  // The compiled mission does not carry it, which is what lets one already
  // written into a game be played at every level.
  it("does not put the difficulty in the compiled mission", async () => {
    await run(build(), [LOOSE], { difficulty: "hard" });

    expect(writeMissionMock.mock.calls[0][0].mission).not.toContain(
      "difficulty",
    );
  });

  it("plays the fight the captured preset described: restrict list, advantage and income", async () => {
    const scenario = build({
      setup: {
        gameName: "Splinter Faction test",
        mapName: "Comet Catcher Redux",
        startPosType: 0,
        modOptionValues: { deathmode: "com" },
        participants: [you],
        restrictions: {
          disabledUnits: ["armbrtha", "corbhmth"],
          advantage: 0.25,
          incomeMultiplier: 0.5,
        },
      },
    });

    const result = await run(scenario, [LOOSE]);

    expect(result.ok && result.config.restrictedUnits).toEqual({
      armbrtha: 0,
      corbhmth: 0,
    });
    expect(result.ok && result.config.teams[0].advantage).toBe(0.25);
    expect(result.ok && result.config.teams[0].incomeMultiplier).toBe(1.5);
  });

  it("adds a campaign mission's own disabled units to the setup's", async () => {
    const scenario = build({
      setup: {
        gameName: "Splinter Faction test",
        mapName: "Comet Catcher Redux",
        startPosType: 0,
        modOptionValues: {},
        participants: [you],
        restrictions: { disabledUnits: ["armbrtha"] },
      },
    });

    const result = await launchScenario({
      scenario,
      reader: "author",
      dataDir: "/data",
      games: [LOOSE],
      rescan,
      launch,
      disabledUnits: ["corbhmth"],
    });

    expect(result.ok && result.config.restrictedUnits).toEqual({
      armbrtha: 0,
      corbhmth: 0,
    });
  });

  // Issue #6249.
  it("plays with the setup's start boxes and map options", async () => {
    const rect = { left: 0, top: 0, right: 100, bottom: 100 };
    const scenario = build({
      setup: {
        gameName: "Splinter Faction test",
        mapName: "Comet Catcher Redux",
        startPosType: 2,
        modOptionValues: {},
        participants: [you],
        startRects: { "0": rect },
        mapOptionValues: { fog: "1" },
      },
    });

    const result = await run(scenario, [LOOSE]);

    expect(result.ok && result.config.mapOptions).toEqual({ fog: "1" });
    expect(result.ok && result.config.allyTeams[0].startRect).toEqual([
      0, 0, 0.5, 0.5,
    ]);
  });

  it("restricts nothing when the setup captured nothing", async () => {
    const result = await run(build(), [LOOSE]);

    expect(result.ok && result.config.restrictedUnits).toBeUndefined();
    expect(result.ok && result.config.teams[0].advantage).toBeUndefined();
  });

  it("validates what was written into the game, not the document", async () => {
    await run(build(), [LOOSE]);

    expect(readMissionMock).toHaveBeenCalledWith({
      root: "/games/sf.sdd",
      path: "missions/s1/mission.lua",
    });
  });

  it("plays a packaged game through the mutator, under the name the engine reports", async () => {
    const result = await run(build(), [PACKAGED]);

    expect(testMutatorMock).toHaveBeenCalled();
    expect(writeMissionMock).not.toHaveBeenCalled();
    expect(rescan).toHaveBeenCalled();
    expect(result.ok && result.route).toBe("mutator");
    expect(result.ok && result.config.gameType).toBe(
      "Coilbox mission test test",
    );
  });

  // Issue #4516. A campaign's builder units are a mutator over the game, so the
  // scenario plays on top of that mutator rather than the game alone.
  it("plays an adopted game as the campaign's units mutator", async () => {
    const result = await run(build(), [LOOSE], {
      unitsGame: "Coilbox campaign c1",
    });

    expect(result.ok && result.config.gameType).toBe("Coilbox campaign c1");
  });

  it("has the test mutator depend on the campaign's units mutator", async () => {
    const result = await run(build(), [PACKAGED], {
      unitsGame: "Coilbox campaign c1",
    });

    const { modinfo } = testMutatorMock.mock.calls[0][0] as {
      modinfo: string;
    };
    expect(modinfo).toContain('"Coilbox campaign c1"');
    expect(result.ok && result.config.gameType).toBe(
      "Coilbox mission test test",
    );
  });

  // Issue #4664. With the game's compatibility switch on, the scenario plays
  // on top of the compat mutator rather than the game.
  const COMPAT = {
    kind: "use",
    gameType: "Spring: 1944 (compat 2)",
    gameArchive: "coilbox-compat-s44-2.sdd",
    baseName: "Spring: 1944",
  } as const;

  it("plays an adopted game as its compat mutator and names the base game", async () => {
    const result = await run(build(), [LOOSE], { compat: COMPAT });

    expect(result.ok && result.config.gameType).toBe("Spring: 1944 (compat 2)");
    expect(result.ok && result.config.modOptions?.coilbox_compat_base).toBe(
      "Spring: 1944",
    );
  });

  it("has the test mutator depend on the compat mutator", async () => {
    const result = await run(build(), [PACKAGED], { compat: COMPAT });

    const { modinfo } = testMutatorMock.mock.calls[0][0] as {
      modinfo: string;
    };
    expect(modinfo).toContain('"Spring: 1944 (compat 2)"');
    expect(result.ok && result.config.gameType).toBe(
      "Coilbox mission test test",
    );
  });

  it("keeps the units mutator, which already depends on the compat mutator", async () => {
    const result = await run(build(), [LOOSE], {
      compat: COMPAT,
      unitsGame: "Coilbox campaign c1",
    });

    expect(result.ok && result.config.gameType).toBe("Coilbox campaign c1");
  });

  it("launches the game itself and writes no compat option when the switch is off", async () => {
    const result = await run(build(), [LOOSE]);

    expect(result.ok && result.config.modOptions?.coilbox_compat_base).toBe(
      undefined,
    );
  });

  /**
   * Issue #2160. The game brought the mission with it, so there is nothing to
   * write and nowhere to write it. The archive is read and the game plays as
   * itself, under the folder name its own archive uses.
   */
  it("plays a packaged game's own mission out of its archive, writing nothing", async () => {
    const result = await launchScenario({
      scenario: build(),
      reader: "author",
      dataDir: "/data",
      games: [PACKAGED_AT],
      rescan,
      launch,
      origin: SHIPPED,
    });

    expect(writeMissionMock).not.toHaveBeenCalled();
    expect(testMutatorMock).not.toHaveBeenCalled();
    expect(rescan).not.toHaveBeenCalled();
    expect(gameMissionFileMock).toHaveBeenCalledWith({
      root: "/games/sf.sdz",
      folder: "first-contact",
      file: "mission.lua",
    });
    expect(evalMissionMock).toHaveBeenCalledWith({ source: SHIPPED_LUA });
    expect(result.ok && result.route).toBe("adopted");
    expect(result.ok && result.config.gameType).toBe("Splinter Faction test");
    expect(result.ok && result.mission).toBe(
      "missions/first-contact/mission.lua",
    );
  });

  it("arms the runtime with the game's own folder, not the document id", async () => {
    const result = await launchScenario({
      scenario: build(),
      reader: "author",
      dataDir: "/data",
      games: [PACKAGED_AT],
      rescan,
      launch,
      origin: SHIPPED,
    });

    expect(result.ok && result.config.modOptions).toEqual({
      deathmode: "com",
      [MISSION_MODOPTION]: "first-contact",
    });
  });

  it("refuses a shipped mission that did not validate", async () => {
    evalMissionMock.mockResolvedValue({
      mission: {
        schemaVersion: 1,
        teams: { you: { team: 0 } },
        actors: [{ id: "boss", unitDef: "armcom", team: "nobody" }],
      },
    });

    const result = await launchScenario({
      scenario: build(),
      reader: "author",
      dataDir: "/data",
      games: [PACKAGED_AT],
      rescan,
      launch,
      origin: SHIPPED,
    });

    expect(launch).not.toHaveBeenCalled();
    expect(!result.ok && result.message).toContain('no team called "nobody"');
  });

  /**
   * A game can ship a mission without shipping a runtime new enough to play it.
   * That takes the mutator route, and the mission travels as the bytes the
   * archive holds rather than being recompiled from the document.
   */
  it("carries a game's own mission into the mutator when the game has no runtime", async () => {
    gameRuntimeMock.mockRejectedValue(new Error("no missions/runtime.lua"));

    const result = await launchScenario({
      scenario: build(),
      reader: "author",
      dataDir: "/data",
      games: [PACKAGED_AT],
      rescan,
      launch,
      origin: SHIPPED,
    });

    expect(testMutatorMock).toHaveBeenCalledWith(
      expect.objectContaining({ mission: SHIPPED_LUA }),
    );
    expect(result.ok && result.route).toBe("mutator");
    expect(result.ok && result.config.modOptions?.[MISSION_MODOPTION]).toBe(
      "s1",
    );
  });

  /**
   * The clips travel with the mission. A game keeps them inside its archive
   * beside `mission.lua`, and the mutator copies clips out of coilbox's own
   * media store, where a game's mission has nothing at all. So without this the
   * mission plays on this route with no portrait and no voice, on a machine
   * whose only sign of trouble is silence.
   */
  it("carries a game's own dialogue clips into the mutator, so it is not silent", async () => {
    gameRuntimeMock.mockRejectedValue(new Error("no missions/runtime.lua"));
    gameMissionFileMock.mockImplementation(async ({ file }: { file: string }) =>
      archived(file === "mission.lua" ? SHIPPED_LUA : `the ${file} bytes`),
    );

    const result = await launchScenario({
      scenario: build({
        dialogue: [
          {
            id: "d1",
            speaker: "Kesh",
            text: "Move.",
            portrait: "kesh.png",
            audio: "kesh.ogg",
          },
        ],
      }),
      reader: "author",
      dataDir: "/data",
      games: [PACKAGED_AT],
      rescan,
      launch,
      origin: SHIPPED,
    });

    expect(gameMissionFileMock).toHaveBeenCalledWith({
      root: "/games/sf.sdz",
      folder: "first-contact",
      file: "kesh.png",
    });
    expect(mediaWriteMock).toHaveBeenCalledWith({
      scenarioId: "s1",
      file: "kesh.png",
      dataUri: `data:application/octet-stream;base64,${Buffer.from("the kesh.png bytes").toString("base64")}`,
    });
    expect(mediaWriteMock).toHaveBeenCalledWith(
      expect.objectContaining({ file: "kesh.ogg" }),
    );
    expect(result.ok).toBe(true);
  });

  /** A clip that will not come out of the archive costs a line its picture, and
   * nothing more. Refusing the launch over it would be worse than the silence.
   */
  it("plays on when one of a game's clips cannot be read", async () => {
    gameRuntimeMock.mockRejectedValue(new Error("no missions/runtime.lua"));
    gameMissionFileMock.mockImplementation(
      async ({ file }: { file: string }) => {
        if (file === "mission.lua") return archived(SHIPPED_LUA);
        throw new Error(`no such member: ${file}`);
      },
    );

    const result = await launchScenario({
      scenario: build({
        dialogue: [
          { id: "d1", speaker: "Kesh", text: "…", portrait: "gone.png" },
        ],
      }),
      reader: "author",
      dataDir: "/data",
      games: [PACKAGED_AT],
      rescan,
      launch,
      origin: SHIPPED,
    });

    expect(result.ok).toBe(true);
    expect(launch).toHaveBeenCalled();
  });

  /**
   * Issue #2160. A game ships both the compiled mission and the document it was
   * built from, and the two can fall out of step. What happens next is decided
   * by whether coilbox can write into the game at all.
   */
  describe("when a game's mission has drifted from its document", () => {
    /** The scenario every drift test compiles, and its compiled mission. */
    const document = build();
    const compiled = compileScenario(document);

    function play(games: GameItem[], origin: GameOrigin, reader = "author") {
      return launchScenario({
        scenario: document,
        reader: reader as "author" | "player",
        dataDir: "/data",
        games,
        rescan,
        launch,
        origin,
      });
    }

    it("writes nothing when what the game ships still matches its document", async () => {
      gameMissionFileMock.mockResolvedValue(archived(compiled));

      const result = await play([LOOSE], SHIPPED_LOOSE);

      expect(writeGameMissionMock).not.toHaveBeenCalled();
      expect(evalMissionMock).toHaveBeenCalledWith({ source: compiled });
      expect(result.ok).toBe(true);
      expect(result.ok && result.warnings).toEqual([]);
    });

    it("recompiles a drifted loose game's mission and plays that one", async () => {
      const result = await play([LOOSE], SHIPPED_LOOSE);

      expect(writeGameMissionMock).toHaveBeenCalledWith({
        root: "/games/sf.sdd",
        folder: "first-contact",
        document: JSON.stringify(document),
        mission: compiled,
      });
      // Read back off disk, so what validated is the file that was just
      // written rather than the stale bytes the archive handed over.
      expect(readMissionMock).toHaveBeenCalledWith({
        root: "/games/sf.sdd",
        path: "missions/first-contact/mission.lua",
      });
      expect(evalMissionMock).not.toHaveBeenCalled();
      expect(result.ok && result.route).toBe("adopted");
      expect(result.ok && result.mission).toBe(
        "missions/first-contact/mission.lua",
      );
      expect(result.ok && result.warnings).toEqual([]);
    });

    it("refuses a loose game whose mission could not be rewritten", async () => {
      writeGameMissionMock.mockRejectedValue(
        new Error("read-only file system"),
      );

      const result = await play([LOOSE], SHIPPED_LOOSE);

      expect(launch).not.toHaveBeenCalled();
      expect(!result.ok && result.message).toContain("read-only file system");
    });

    it("plays a drifted packaged game's shipped mission and warns the author", async () => {
      const result = await play([PACKAGED_AT], SHIPPED);

      expect(writeGameMissionMock).not.toHaveBeenCalled();
      // The shipped bytes are what validated, and what played.
      expect(evalMissionMock).toHaveBeenCalledWith({ source: SHIPPED_LUA });
      expect(result.ok).toBe(true);
      expect(launch).toHaveBeenCalled();
      expect(result.ok && result.warnings.map((i) => i.message)).toEqual([
        missionDriftedFromDocument("author", "Splinter Faction test"),
      ]);
    });

    it("tells a player nothing about a drift they cannot act on", async () => {
      const result = await play([PACKAGED_AT], SHIPPED, "player");

      expect(result.ok).toBe(true);
      expect(result.ok && result.warnings).toEqual([]);
    });
  });

  it("refuses to launch a mission that did not validate", async () => {
    readMissionMock.mockResolvedValue({
      mission: {
        schemaVersion: 1,
        teams: { you: { team: 0 } },
        actors: [{ id: "boss", unitDef: "armcom", team: "nobody" }],
      },
    });

    const result = await run(build(), [LOOSE]);

    expect(launch).not.toHaveBeenCalled();
    expect(result.ok).toBe(false);
    expect(!result.ok && result.issues).toHaveLength(1);
    expect(!result.ok && result.message).toContain('no team called "nobody"');
  });

  /**
   * Issue #908. A unit def the game does not have spawns nothing and says
   * nothing, so the launch is refused. It takes the game's unit list to know,
   * and without one the same mission goes through.
   */
  it("refuses a mission naming a unit the game does not have", async () => {
    readMissionMock.mockResolvedValue({
      mission: {
        schemaVersion: 1,
        game: "Splinter Faction test",
        teams: { you: { team: 0, startUnits: ["ak", "liftr"] } },
      },
    });

    expect((await run(build(), [LOOSE])).ok).toBe(true);

    const result = await launchScenario({
      scenario: build(),
      reader: "author",
      dataDir: "/data",
      games: [LOOSE],
      rescan,
      launch,
      units: [{ name: "ak" }, { name: "lifter" }],
    });

    expect(result.ok).toBe(false);
    expect(!result.ok && result.issues.map((i) => i.path)).toEqual([
      'teams["you"].startUnits[1]',
    ]);
    expect(!result.ok && result.message).toContain(
      'no unit type called "liftr"',
    );
  });

  /**
   * Issue #6842. Every route reads the mission back in its own way, and each
   * has to check the features the caller read. A launch that passes none, which
   * is a player's, starts without the feature.
   */
  describe("a mission placing a feature the game does not have", () => {
    const features = [{ name: "rock" }, { name: "tree" }];
    const mission = {
      schemaVersion: 1,
      game: "Splinter Faction test",
      teams: { you: { team: 0 } },
      features: [
        { id: "f1", featureDef: "Rock", pos: { x: 1, z: 1 } },
        { id: "f2", featureDef: "obelisk", pos: { x: 1, z: 1 } },
      ],
    };
    const drifted = archived(SHIPPED_LUA);
    const matching = archived(compileScenario(build()));

    it.each([
      ["written into the game", LOOSE, undefined, matching],
      ["played through the mutator", PACKAGED, undefined, matching],
      ["shipped by the game", PACKAGED_AT, SHIPPED, matching],
      ["shipped and out of step", PACKAGED_AT, SHIPPED, drifted],
      ["shipped and written again", LOOSE, SHIPPED_LOOSE, drifted],
    ])("is refused when it is %s", async (_route, base, origin, file) => {
      readMissionMock.mockResolvedValue({ mission });
      evalMissionMock.mockResolvedValue({ mission });
      gameMissionFileMock.mockResolvedValue(file);

      const result = await run(build(), [base], { origin, features });

      expect(launch).not.toHaveBeenCalled();
      expect(!result.ok && result.issues.map((i) => i.path)).toEqual([
        'features["f2"].featureDef',
      ]);
      expect(!result.ok && result.message).toContain(
        'no feature type called "obelisk"',
      );
    });

    it("plays for a caller that did not read the features", async () => {
      readMissionMock.mockResolvedValue({ mission });

      const result = await run(build(), [LOOSE], { reader: "player" });

      expect(result.ok).toBe(true);
      expect(launch).toHaveBeenCalled();
    });
  });

  /**
   * Issue #853. A blank objective is a mission that plays, so it is carried out
   * with the result rather than being a reason to refuse the launch.
   */
  it("plays a mission that only warns, and hands the warnings back", async () => {
    readMissionMock.mockResolvedValue({
      mission: {
        schemaVersion: 1,
        teams: { you: { team: 0 } },
        objectives: [{ id: "hold", kind: "primary", text: "" }],
      },
    });

    const result = await run(build(), [LOOSE]);

    expect(launch).toHaveBeenCalled();
    expect(result.ok).toBe(true);
    expect(result.ok && result.warnings.map((i) => i.path)).toEqual([
      'objectives["hold"].text',
    ]);
  });

  it("refuses a mission the engine could not load at all", async () => {
    readMissionMock.mockRejectedValue(new Error("unexpected symbol near '}'"));

    const result = await run(build(), [LOOSE]);

    expect(launch).not.toHaveBeenCalled();
    expect(!result.ok && result.message).toContain("unexpected symbol");
  });

  it("does not even rescan when the mutator's mission is broken", async () => {
    readMissionMock.mockRejectedValue(new Error("no such file"));

    await run(build(), [PACKAGED]);

    expect(rescan).not.toHaveBeenCalled();
    expect(launch).not.toHaveBeenCalled();
  });

  it("refuses a scenario whose game is not installed", async () => {
    const result = await run(build(), []);

    expect(launch).not.toHaveBeenCalled();
    expect(!result.ok && result.message).toContain("Splinter Faction test");
  });

  it("refuses a scenario newer than the runtime coilbox itself ships", async () => {
    const result = await run(build({ runtimeVersion: 9 }), [PACKAGED]);

    expect(launch).not.toHaveBeenCalled();
    expect(!result.ok && result.message).toContain("ships version 1");
  });

  it("refuses when the engine did not pick the mutator up", async () => {
    rescan.mockResolvedValue([PACKAGED]);

    const result = await run(build(), [PACKAGED]);

    expect(launch).not.toHaveBeenCalled();
    expect(!result.ok && result.message).toContain("did not pick up");
  });
});

describe("missionIssueMessage", () => {
  it("leads with the first problem and counts the rest", () => {
    const message = missionIssueMessage("author", [
      { path: 'actors["boss"].team', message: 'no team called "x"' },
      { path: 'actors["mate"].team', message: 'no team called "y"' },
    ]);

    expect(message).toContain("2 problems");
    expect(message).toContain('Actor "boss", team: no team called "x"');
    expect(message).toContain("(and 1 more)");
  });
});

describe("scenarioLaunchBlocker", () => {
  const blocker = (
    overrides: Partial<Parameters<typeof scenarioLaunchBlocker>[0]> = {},
  ) =>
    scenarioLaunchBlocker({
      scenario: build(),
      hasEngine: true,
      games: [LOOSE],
      running: false,
      reader: "author",
      ...overrides,
    });

  it("lets a scenario whose game is installed be tested", () => {
    expect(blocker()).toBeNull();
  });

  it("stops a scenario with no engine to run it", () => {
    expect(blocker({ hasEngine: false })).toContain("No engine");
  });

  it("stops a scenario that has no setup yet", () => {
    const scenario = build({
      setup: {
        gameName: "",
        mapName: "",
        startPosType: 0,
        modOptionValues: {},
        participants: [you],
      },
    });

    expect(blocker({ scenario })).toContain("no game and map");
  });

  it("stops a scenario set in a game that is not installed", () => {
    expect(blocker({ games: [] })).toContain("Splinter Faction test");
  });

  it("does not tell a player to set the scenario up on another game", () => {
    const said = blocker({ games: [], reader: "player" });

    expect(said).toContain("Install it from Content");
    expect(said).not.toContain("set the scenario up");
  });

  it("waits rather than blocking while the scan has not answered", () => {
    expect(blocker({ games: null })).toBeNull();
  });

  it("stops a second launch while a game is running", () => {
    expect(blocker({ running: true })).toContain("already running");
  });
});

describe("scenarioLaunchBlocker and the map", () => {
  const blocker = (
    overrides: Partial<Parameters<typeof scenarioLaunchBlocker>[0]> = {},
  ) =>
    scenarioLaunchBlocker({
      scenario: build(),
      hasEngine: true,
      games: [LOOSE],
      maps: [{ name: "Comet Catcher Redux" }],
      running: false,
      reader: "player",
      ...overrides,
    });

  it("stops a scenario whose map is not installed", () => {
    expect(blocker({ maps: [{ name: "Other" }] })).toContain(
      "Comet Catcher Redux is not installed",
    );
  });

  it("lets a scenario whose game and map are installed start", () => {
    expect(blocker()).toBeNull();
  });

  it("waits rather than blocking while the scan has not answered the maps", () => {
    expect(blocker({ maps: null })).toBeNull();
  });
});

describe("scenarioLaunchBlock", () => {
  const block = (
    overrides: Partial<Parameters<typeof scenarioLaunchBlock>[0]> = {},
  ) =>
    scenarioLaunchBlock({
      scenario: build(),
      hasEngine: true,
      games: [LOOSE],
      maps: [{ name: "Comet Catcher Redux" }],
      running: false,
      reader: "player",
      ...overrides,
    });

  it("has nothing to say when the scenario can start", () => {
    expect(block()).toBeNull();
  });

  it("offers to download a game that is not installed", () => {
    expect(block({ games: [] })).toMatchObject({
      kind: "download",
      needs: { game: "Splinter Faction test" },
    });
  });

  it("offers to download a map that is not installed", () => {
    expect(block({ maps: [] })).toMatchObject({
      kind: "download",
      needs: { map: "Comet Catcher Redux" },
    });
  });

  it("stops on a dependency archive the game lacks and offers no download", () => {
    expect(
      block({
        games: [{ ...LOOSE, missingDependencies: ["zero-k v1.7.6.4"] }],
      }),
    ).toEqual({
      kind: "text",
      reason:
        "Archive not installed: zero-k v1.7.6.4. Splinter Faction test depends on it.",
    });
  });

  it("starts a game with an empty dependency list", () => {
    expect(
      block({ games: [{ ...LOOSE, missingDependencies: [] }] }),
    ).toBeNull();
  });

  it("offers both when the game and the map are missing", () => {
    expect(block({ games: [], maps: [] })).toMatchObject({
      kind: "download",
      needs: { game: "Splinter Faction test", map: "Comet Catcher Redux" },
    });
  });

  it("does not name a map to fetch when the scan has not read the maps", () => {
    const said = block({ games: [], maps: null });

    expect(said).toMatchObject({ kind: "download" });
    expect(said && said.kind === "download" && said.needs.map).toBeUndefined();
  });

  it("offers to download an engine when none is installed", () => {
    expect(block({ hasEngine: false, games: null, maps: null })).toMatchObject({
      kind: "download",
      needs: { engine: true },
    });
  });

  it("leaves a game already running as text", () => {
    expect(block({ running: true })).toMatchObject({
      kind: "text",
      reason: "A game is already running.",
    });
  });

  it("leaves a scenario with no setup as text", () => {
    const scenario = build({
      setup: {
        gameName: "",
        mapName: "",
        startPosType: 0,
        modOptionValues: {},
        participants: [you],
      },
    });

    expect(block({ scenario })).toMatchObject({ kind: "text" });
  });

  it("leaves a failed content scan as text, whatever else is missing", () => {
    expect(
      block({ scanError: "Init failed", games: null, maps: null }),
    ).toEqual({
      kind: "text",
      reason: "The content scan failed: Init failed",
    });
  });
});
