// @vitest-environment happy-dom
/**
 * A scenario location on a hand-made map, driven through the conquest battle
 * hook (issue #3515).
 *
 * The map is the sample in `docs/examples/handmade-map/`, read by the real
 * reader, so the scenario is the one an author would ship. The engine, the
 * disk and the replay reader are stubbed. What is pinned here is which launch
 * the hook makes, what it hands that launch, which signal it takes the result
 * from, and what it saves.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  detectBattleResult,
  engineLaunch,
  launchScenario,
  mediaWrite,
  saveFor,
  scanGames,
  store,
} = vi.hoisted(() => ({
  store: { state: undefined as unknown },
  detectBattleResult: vi.fn(),
  engineLaunch: vi.fn(),
  launchScenario: vi.fn(),
  mediaWrite: vi.fn(async () => ({})),
  saveFor: vi.fn(async () => {}),
  scanGames: {
    list: [] as {
      name: string;
      info: Record<string, string>;
      primaryArchive: { name: string };
    }[],
  },
}));

// No game has its compatibility switch on here (issue #4664).
vi.mock("../content/compatSettings", () => ({
  useCompatSettings: () => [{}],
}));
vi.mock("../scenario/launch", () => ({ launchScenario }));
vi.mock("../scenario/bindings", () => ({ scenarioMediaWrite: mediaWrite }));
vi.mock("./conquests", () => ({
  useConquestState: () => ({ saveFor }),
  getCachedConquestState: () => store.state,
}));

vi.mock("../content/bindings", () => ({
  contentListReplays: vi.fn(async () => ({ replays: [] })),
}));
vi.mock("../content/branding", () => ({ useBrandingEntry: () => undefined }));
vi.mock("../content/config", () => ({
  primeScan: vi.fn(async () => ({ games: scanGames.list })),
  useUnitsyncScan: () => ({
    data: {
      games: scanGames.list,
      maps: [{ name: "AcidicQuarry 5.17" }, { name: "MapA" }],
    },
    error: null,
    loading: false,
    run: vi.fn(),
  }),
}));
vi.mock("../content/replayUserState", () => ({
  useReplayUserState: () => ({ setProvenance: vi.fn() }),
}));
vi.mock("../profile/profile", () => ({ getProfile: () => ({}) }));
vi.mock("../play/config", () => ({
  applyRestrictions: (config: unknown) => config,
  toBattleConfig: vi.fn(() => ({ myPlayerName: "You" })),
  usePreferredTarget: () => ({
    target: {
      enginePath: "/engine",
      dataDir: "/data",
      executable: "/engine/spring",
    },
    loading: false,
  }),
  useSkirmishAis: () => ({
    ais: [{ kind: "native", shortName: "NullAI", name: "NullAI" }],
  }),
}));
vi.mock("../play/detect", async (original) => ({
  ...(await original<typeof import("../play/detect")>()),
  detectBattleResult,
}));
vi.mock("../play/PlayProvider", () => ({
  usePlay: () => ({ running: false, launch: engineLaunch }),
}));

import { newHandmadeConquest } from "./handmade/conquest";
import { decodePng } from "./handmade/png.testhelper";
import { readHandmadeMap } from "./handmade/read";
import type { ConquestState, GalaxyDoc } from "./model";
import { advanceTurn } from "./rules";
import { useConquestBattleRun } from "./run";

// Tests run from the repo root. `import.meta.url` is not a file URL here.
const SAMPLE = `${resolve("docs/examples/handmade-map")}/`;
const provinces = decodePng(readFileSync(`${SAMPLE}provinces.png`));

function sampleMap(): GalaxyDoc {
  const result = readHandmadeMap({
    manifest: readFileSync(`${SAMPLE}map.json`, "utf8"),
    provinces,
    picture: { width: provinces.width, height: provinces.height },
    urlFor: (name) => `asset://map/${name}`,
    scenarios: {
      "ironcoast-siege.json": readFileSync(
        `${SAMPLE}ironcoast-siege.json`,
        "utf8",
      ),
    },
  });
  if (!result.ok) throw new Error("the sample map did not read");
  return result.doc;
}

const galaxy = sampleMap();
const ironcoast = galaxy.nodes.find((n) => n.id === "ironcoast");
if (!ironcoast) throw new Error("the sample has no Ironcoast");

/** A new conquest on the sample, already settled on `pinnedGame`, so the only
 * save a test sees is the one a battle makes. */
function freshState(pinnedGame = "SplinterFaction 2.0"): ConquestState {
  return {
    ...newHandmadeConquest(
      galaxy,
      { seed: 7, fogOfWar: false, threatLevel: 0, playerFactionId: "west" },
      [{ name: "MapA", width: 8, height: 8 }],
      "2026-10-05T00:00:00.000Z",
    ),
    pinnedGame,
  };
}

/** The launch as `launchScenario` answers it once the engine has closed. */
const played = (exitCode: number | null = 0) => ({
  ok: true,
  route: "mutator",
  reason: "",
  dir: "/data/games/coilbox-mission-test.sdd",
  mission: "missions/siege/mission.lua",
  gameType: "Coilbox Mission Test",
  config: { myPlayerName: "Commander" },
  exitCode,
  warnings: [],
});

function mount(
  state: ConquestState = freshState(),
  mode: "attack" | "defend" = "attack",
) {
  store.state = state;
  return renderHook(() => useConquestBattleRun(galaxy, state, ironcoast, mode));
}

beforeEach(() => {
  for (const mock of [
    detectBattleResult,
    engineLaunch,
    launchScenario,
    mediaWrite,
    saveFor,
  ]) {
    mock.mockClear();
  }
  scanGames.list = [
    {
      name: "SplinterFaction 2.0",
      info: { shortname: "SF", version: "2.0" },
      primaryArchive: { name: "tg.sdz" },
    },
  ];
  launchScenario.mockResolvedValue(played());
  engineLaunch.mockResolvedValue({ exitCode: 0 });
  detectBattleResult.mockResolvedValue({ outcome: "victory", replay: null });
});

afterEach(cleanup);

describe("attacking a scenario location", () => {
  it("says which scenario the fight plays", () => {
    const { result } = mount();
    expect(result.current.scenario?.name).toBe("Hold Ironcoast");
    expect(result.current.canStart).toBe(true);
  });

  it("launches the scenario through the campaign's launch, on the conquest's game", async () => {
    const { result } = mount();
    await act(() => result.current.start());
    expect(launchScenario).toHaveBeenCalledTimes(1);
    const input = launchScenario.mock.calls[0][0];
    expect(input.reader).toBe("player");
    expect(input.dataDir).toBe("/data");
    expect(input.scenario.id).toBe("ironcoast-siege");
    // The scenario was made on "SplinterFaction". The conquest is on a later build
    // of the same game, and that is the one it plays on.
    expect(input.scenario.setup.gameName).toBe("SplinterFaction 2.0");
    // The runtime the scenario needs travels with it, for the launch to check.
    expect(input.scenario.runtimeVersion).toBe(
      ironcoast.scenario?.doc.runtimeVersion,
    );
    // No skirmish was started beside it.
    expect(engineLaunch).not.toHaveBeenCalled();
  });

  it("takes the location when the replay says the player won", async () => {
    const { result } = mount();
    await act(() => result.current.start());
    await waitFor(() => expect(result.current.phase).toBe("victory"));
    // The replay is asked about the name the scenario gave the player.
    expect(detectBattleResult.mock.calls[0][0].playerName).toBe("Commander");
    expect(result.current.autoDetected).toBe(true);
    expect(saveFor).toHaveBeenCalledTimes(1);
    const [mapId, saved] = saveFor.mock.calls[0] as unknown as [
      string,
      ConquestState,
    ];
    expect(mapId).toBe(galaxy.id);
    expect(saved.owners.ironcoast).toBe("west");
    expect(saved.handmade?.scenariosWon).toEqual(["ironcoast"]);
    expect(saved.history.at(-1)).toMatchObject({
      nodeId: "ironcoast",
      mode: "attack",
      outcome: "victory",
    });
  });

  it("counts the win on the conquest as it is when the battle ends", async () => {
    const { result } = mount();
    detectBattleResult.mockImplementation(async () => {
      // The player ended turns while the battle ran.
      store.state = { ...freshState(), turn: 9 };
      return { outcome: "victory", replay: null };
    });
    await act(() => result.current.start());
    await waitFor(() => expect(result.current.phase).toBe("victory"));
    const [, saved] = saveFor.mock.calls[0] as unknown as [
      string,
      ConquestState,
    ];
    expect(saved.turn).toBe(10);
    expect(saved.owners.ironcoast).toBe("west");
  });

  describe("when the result could not be written", () => {
    /** Win, with the store showing the result and the write failing. */
    async function winUnwritten() {
      saveFor.mockImplementationOnce((async (_: string, next: unknown) => {
        store.state = next;
        throw new Error("disk full");
      }) as never);
      const { result } = mount();
      await act(() => result.current.start());
      expect(result.current.phase).toBe("result");
      expect(result.current.error).toContain("disk full");
      saveFor.mockClear();
      return result;
    }
    const written = () => {
      expect(saveFor).toHaveBeenCalledTimes(1);
      return (saveFor.mock.calls[0] as unknown as [string, ConquestState])[1];
    };
    const battles = (s: ConquestState) =>
      s.history.filter((h) => h.nodeId === "ironcoast");

    it("writes the same battle on the next press, once and with one turn", async () => {
      const result = await winUnwritten();
      const counted = store.state as ConquestState;
      await act(() => result.current.recordVictory());
      expect(result.current.phase).toBe("victory");
      expect(result.current.error).toBeNull();
      expect(written()).toEqual(counted);
      expect(battles(counted)).toHaveLength(1);
      expect(counted.owners.ironcoast).toBe("west");
    });

    it("keeps what the player did in between", async () => {
      const result = await winUnwritten();
      const later = advanceTurn(galaxy, store.state as ConquestState);
      store.state = later;
      expect(battles(later)).toHaveLength(1);
      await act(() => result.current.recordVictory());
      expect(written()).toEqual(later);
    });

    it("counts the battle when the store never took it", async () => {
      saveFor.mockRejectedValueOnce(new Error("still loading"));
      const { result } = mount();
      await act(() => result.current.start());
      saveFor.mockClear();
      store.state = { ...freshState(), turn: 9 };
      await act(() => result.current.recordVictory());
      expect(written().turn).toBe(10);
      expect(battles(written())).toHaveLength(1);
    });
  });

  it("does not bring back a conquest that was given up during the battle", async () => {
    for (const since of [undefined, { ...freshState(), seed: 99 }]) {
      const { result } = mount();
      detectBattleResult.mockImplementation(async () => {
        store.state = since;
        return { outcome: "victory", replay: null };
      });
      await act(() => result.current.start());
      expect(result.current.error).toMatch(/This conquest is over/);
      expect(saveFor).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it("counts a defeat as a lost battle and leaves the scenario to try again", async () => {
    detectBattleResult.mockResolvedValue({ outcome: "defeat", replay: null });
    const { result } = mount();
    await act(() => result.current.start());
    await waitFor(() => expect(result.current.phase).toBe("defeat"));
    const [, saved] = saveFor.mock.calls[0] as unknown as [
      string,
      ConquestState,
    ];
    expect(saved.owners.ironcoast).not.toBe("west");
    expect(saved.handmade?.scenariosWon).toBeUndefined();
    expect(saved.history.at(-1)).toMatchObject({ outcome: "defeat" });
  });

  it("asks the player when the replay does not say who won, and saves nothing until they answer", async () => {
    detectBattleResult.mockResolvedValue({
      outcome: "ambiguous",
      replay: null,
    });
    const { result } = mount();
    await act(() => result.current.start());
    await waitFor(() => expect(result.current.phase).toBe("result"));
    expect(saveFor).not.toHaveBeenCalled();

    await act(() => result.current.recordVictory());
    expect(result.current.phase).toBe("victory");
    expect(result.current.autoDetected).toBe(false);
    const [, saved] = saveFor.mock.calls[0] as unknown as [
      string,
      ConquestState,
    ];
    expect(saved.owners.ironcoast).toBe("west");
    expect(saved.handmade?.scenariosWon).toEqual(["ironcoast"]);
  });

  it("shows a refusal and saves nothing when the scenario will not launch", async () => {
    launchScenario.mockResolvedValue({
      ok: false,
      message: "This scenario needs a newer coilbox.",
      issues: [],
    });
    const { result } = mount();
    await act(() => result.current.start());
    expect(result.current.error).toBe("This scenario needs a newer coilbox.");
    expect(result.current.phase).toBe("briefing");
    expect(detectBattleResult).not.toHaveBeenCalled();
    expect(saveFor).not.toHaveBeenCalled();
  });

  it("does nothing when the launch is cancelled", async () => {
    launchScenario.mockResolvedValue(played(null));
    const { result } = mount();
    await act(() => result.current.start());
    expect(result.current.phase).toBe("briefing");
    expect(detectBattleResult).not.toHaveBeenCalled();
    expect(saveFor).not.toHaveBeenCalled();
  });

  it("refuses to play the scenario on a different game", async () => {
    scanGames.list = [
      {
        name: "Other Game 1.0",
        info: { shortname: "SF", version: "1.0" },
        primaryArchive: { name: "other.sdz" },
      },
    ];
    const { result } = mount(freshState("Other Game 1.0"));
    await act(() => result.current.start());
    expect(result.current.error).toContain("different game");
    expect(launchScenario).not.toHaveBeenCalled();
    expect(saveFor).not.toHaveBeenCalled();
  });

  it("checks for the scenario's map, not one swapped in for the skirmish", () => {
    const swapped = {
      ...ironcoast,
      battle: { ...ironcoast.battle, mapName: "MapA" },
    };
    const { result } = renderHook(() =>
      useConquestBattleRun(galaxy, freshState(), swapped, "attack"),
    );
    expect(result.current.mapName).toBe("AcidicQuarry 5.17");
    const defending = renderHook(() =>
      useConquestBattleRun(galaxy, freshState(), swapped, "defend"),
    );
    expect(defending.result.current.mapName).toBe("MapA");
  });

  it("puts the clips the file carried in the media store first", async () => {
    const withClip: GalaxyDoc = {
      ...galaxy,
      nodes: galaxy.nodes.map((n) =>
        n.scenario
          ? {
              ...n,
              scenario: {
                ...n.scenario,
                media: { "radio.ogg": "data:audio/ogg;base64,AAAA" },
              },
            }
          : n,
      ),
    };
    const node = withClip.nodes.find((n) => n.id === "ironcoast");
    const { result } = renderHook(() =>
      useConquestBattleRun(withClip, freshState(), node, "attack"),
    );
    await act(() => result.current.start());
    expect(mediaWrite).toHaveBeenCalledWith({
      scenarioId: "ironcoast-siege",
      file: "radio.ogg",
      dataUri: "data:audio/ogg;base64,AAAA",
    });
    expect(mediaWrite.mock.invocationCallOrder[0]).toBeLessThan(
      launchScenario.mock.invocationCallOrder[0],
    );
  });
});

describe("a battle whose incursion expires while it is open", () => {
  const defending: ConquestState = {
    ...freshState(),
    owners: { ...freshState().owners, ironcoast: "west" },
    incursions: [{ nodeId: "ironcoast", factionId: "east", expiresOnTurn: 3 }],
  };
  // The incursion ran out and took the location.
  const expired: ConquestState = {
    ...defending,
    owners: { ...defending.owners, ironcoast: "east" },
    incursions: [],
  };
  function mountDefence() {
    store.state = defending;
    return renderHook(
      ({ state, mode }: { state: ConquestState; mode: "attack" | "defend" }) =>
        useConquestBattleRun(galaxy, state, ironcoast, mode),
      {
        initialProps: {
          state: defending,
          mode: "defend" as "attack" | "defend",
        },
      },
    );
  }

  it("settling a late defence by hand does not mark the scenario won", async () => {
    // Detection is held open so the incursion can expire mid-battle.
    let finish!: (value: unknown) => void;
    detectBattleResult.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const { result, rerender } = mountDefence();
    act(() => {
      void result.current.start();
    });
    await waitFor(() => expect(detectBattleResult).toHaveBeenCalled());

    // The caller now sees no incursion, so it derives "attack" from the page.
    store.state = expired;
    rerender({ state: expired, mode: "attack" });
    expect(result.current.mode).toBe("defend");
    // The replay does not say who won, so the player is asked.
    finish({ outcome: "ambiguous", replay: null });
    await waitFor(() => expect(result.current.phase).toBe("result"));
    expect(saveFor).not.toHaveBeenCalled();

    // The player settles the battle as a victory by hand.
    await act(() => result.current.recordVictory());
    expect(saveFor).toHaveBeenCalledTimes(1);
    const [, saved] = saveFor.mock.calls[0] as unknown as [
      string,
      ConquestState,
    ];
    expect(saved.owners.ironcoast).toBe("west");
    expect(saved.handmade?.scenariosWon).toBeUndefined();
    expect(saved.history.at(-1)).toMatchObject({
      nodeId: "ironcoast",
      mode: "defend",
      outcome: "victory",
    });
  });

  it("becomes an attack when the incursion expires before the battle starts", () => {
    const { result, rerender } = mountDefence();
    expect(result.current.mode).toBe("defend");
    expect(result.current.scenario).toBeUndefined();
    store.state = expired;
    rerender({ state: expired, mode: "attack" });
    expect(result.current.mode).toBe("attack");
    expect(result.current.scenario?.name).toBe("Hold Ironcoast");
  });
});

describe("who a battle was fought against", () => {
  /** Fight to a victory, then show the hook the conquest that win saved. */
  async function winAs(state: ConquestState, mode: "attack" | "defend") {
    store.state = state;
    const hook = renderHook(
      (props: { state: ConquestState; mode: "attack" | "defend" }) =>
        useConquestBattleRun(galaxy, props.state, ironcoast, props.mode),
      { initialProps: { state, mode } },
    );
    await act(() => hook.result.current.start());
    await waitFor(() => expect(hook.result.current.phase).toBe("victory"));
    const [, saved] = saveFor.mock.calls[0] as unknown as [
      string,
      ConquestState,
    ];
    expect(saved.owners.ironcoast).toBe("west");
    // The page passes "attack" once no incursion is left.
    hook.rerender({ state: saved, mode: "attack" });
    return hook.result;
  }
  const held = (owner: string): ConquestState => ({
    ...freshState(),
    owners: { ...freshState().owners, ironcoast: owner },
  });

  it("is still the faction attacked once the location is the player's", async () => {
    const result = await winAs(held("east"), "attack");
    expect(result.current.enemyFactionId).toBe("east");
  });

  it("is still the faction that invaded once a defence is won", async () => {
    const result = await winAs(
      {
        ...held("west"),
        incursions: [
          { nodeId: "ironcoast", factionId: "east", expiresOnTurn: 3 },
        ],
      },
      "defend",
    );
    expect(result.current.enemyFactionId).toBe("east");
  });

  it("is still nobody once a neutral location is taken", async () => {
    const result = await winAs(held("neutral"), "attack");
    expect(result.current.enemyFactionId).toBe("neutral");
  });

  it("follows the conquest until the battle starts", () => {
    const { result, rerender } = renderHook(
      (state: ConquestState) =>
        useConquestBattleRun(galaxy, state, ironcoast, "attack"),
      { initialProps: held("east") },
    );
    expect(result.current.enemyFactionId).toBe("east");
    rerender(held("neutral"));
    expect(result.current.enemyFactionId).toBe("neutral");
  });
});

describe("the other fights at a scenario location", () => {
  it("defends it as a skirmish on the scenario's map", async () => {
    const state: ConquestState = {
      ...freshState(),
      owners: { ...freshState().owners, ironcoast: "west" },
      incursions: [
        { nodeId: "ironcoast", factionId: "east", expiresOnTurn: 3 },
      ],
    };
    const { result } = mount(state, "defend");
    expect(result.current.scenario).toBeUndefined();
    expect(result.current.snapshot()?.mapName).toBe("AcidicQuarry 5.17");
    await act(() => result.current.start());
    expect(launchScenario).not.toHaveBeenCalled();
    expect(engineLaunch).toHaveBeenCalledTimes(1);
  });

  it("attacks it as a skirmish once the scenario has been won", async () => {
    const state: ConquestState = freshState();
    const won: ConquestState = {
      ...state,
      handmade: state.handmade && {
        ...state.handmade,
        scenariosWon: ["ironcoast"],
      },
    };
    const { result } = mount(won, "attack");
    expect(result.current.scenario).toBeUndefined();
    await act(() => result.current.start());
    expect(launchScenario).not.toHaveBeenCalled();
    expect(engineLaunch).toHaveBeenCalledTimes(1);
  });
});

describe("the difficulty a scenario location plays at", () => {
  /** Ironcoast with a scenario that has one unit only on hard, so the
   * scenario varies by difficulty, and the location difficulty given. */
  function varying(difficulty: number) {
    const base = ironcoast?.scenario;
    if (!base) throw new Error("the sample has no scenario");
    return {
      ...ironcoast,
      difficulty,
      scenario: {
        ...base,
        doc: {
          ...base.doc,
          actors: [
            ...base.doc.actors,
            {
              ...base.doc.actors[0],
              id: "hard-only",
              difficulty: { atLeast: "hard" as const },
            },
          ],
        },
      },
    } as typeof ironcoast;
  }

  /** A conquest on the sample started at `threatLevel`. */
  function stateAt(threatLevel: number): ConquestState {
    const fresh = freshState();
    return {
      ...fresh,
      handmade: fresh.handmade && { ...fresh.handmade, threatLevel },
    };
  }

  it("launches a scenario that does not vary by difficulty with none, as before", async () => {
    const { result } = mount(stateAt(3));
    expect(result.current.scenarioDifficulty).toBeUndefined();
    await act(() => result.current.start());
    expect(launchScenario.mock.calls[0][0].difficulty).toBeUndefined();
  });

  it("launches at the level the threat level and the location give", async () => {
    const node = varying(5);
    const { result } = renderHook(() =>
      useConquestBattleRun(galaxy, stateAt(3), node, "attack"),
    );
    expect(result.current.scenarioDifficulty).toBe("hard");
    await act(() => result.current.start());
    expect(launchScenario.mock.calls[0][0].difficulty).toBe("hard");
  });

  it("plays easy at the lowest threat level on the easiest location", async () => {
    const node = varying(1);
    const { result } = renderHook(() =>
      useConquestBattleRun(galaxy, stateAt(0), node, "attack"),
    );
    expect(result.current.scenarioDifficulty).toBe("easy");
    await act(() => result.current.start());
    expect(launchScenario.mock.calls[0][0].difficulty).toBe("easy");
  });

  it("reads a conquest saved without a threat level as level 0", () => {
    const fresh = freshState();
    const { threatLevel: _, ...old } = fresh.handmade ?? { mapId: "" };
    const node = varying(5);
    const { result } = renderHook(() =>
      useConquestBattleRun(
        galaxy,
        { ...fresh, handmade: old as ConquestState["handmade"] },
        node,
        "attack",
      ),
    );
    expect(result.current.scenarioDifficulty).toBe("normal");
  });
});
