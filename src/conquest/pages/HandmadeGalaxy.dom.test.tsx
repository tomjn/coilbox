// @vitest-environment happy-dom
/**
 * The map page for a hand-made map (issue #3509): the setup offers the choices
 * a fixed map still leaves and no Regenerate, starting saves the map's id and
 * the battles picked for blank locations, a saved conquest resumes on a map
 * that changed, and a map that is gone or unreadable is said plainly.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HandmadeMapResult } from "../handmade/read";
import type { ConquestState, GalaxyDoc } from "../model";

const h = vi.hoisted(() => ({
  result: undefined as unknown,
  listed: [] as unknown[],
  conquests: {} as Record<string, unknown>,
  saveFor: vi.fn(),
  conquestSave: vi.fn(),
  /** What the Download button waits for. */
  start: vi.fn(),
  maps: [] as { name: string; width: number; height: number }[],
  /** The stored picture the page finds when it looks. */
  stored: null as string | null,
  savePicture: vi.fn(),
  capture: vi.fn(),
  /** The locations being fought over, as the map was last given them. */
  unrest: undefined as unknown,
}));

vi.mock("@picoframe/frame", async (orig) => ({
  ...(await orig<typeof import("@picoframe/frame")>()),
  useHideSidebar: () => {},
}));
vi.mock("../../content/config", () => ({
  useUnitsyncScan: () => ({
    data: { maps: h.maps, games: [], errors: [] },
    error: null,
    loading: false,
    cancelled: false,
    unvouched: null,
    run: vi.fn(),
    cancel: vi.fn(),
  }),
  useUnitsyncGameInfo: () => ({ info: null, loading: false }),
}));
vi.mock("../../content/branding", () => ({
  resolveBranding: () => null,
  useBrandingCatalog: () => [],
}));
vi.mock("../../content/mapEligibility", () => ({
  useMapEligibility: () => ({
    eligible: (m: unknown[]) => m,
    isExcluded: () => false,
  }),
}));
vi.mock("../../content/mapAppearanceCache", () => ({
  useKnownSpaceMaps: () => new Set(),
}));
vi.mock("../../content/pages/components/ReplayHistoryList", () => ({
  ReplayHistoryList: () => null,
}));
vi.mock("../../general/display", () => ({
  useEffectsEnabled: () => false,
  usePerformanceMode: () => false,
  useReduceMotion: () => true,
}));
vi.mock("../../challenge/useChallengeRecords", () => ({
  useRecordChallengeRun: () => {},
}));
vi.mock("../../challenge/ChallengeRecordLine", () => ({
  ChallengeRecordLine: () => null,
}));
vi.mock("../../play/config", () => ({
  usePreferredTarget: () => ({
    target: {
      enginePath: "/engine",
      executable: "/engine/spring",
      dataDir: "/data",
      engineVersion: "1",
    },
  }),
}));
vi.mock("../conquests", async () => {
  const { reconcileState } = await import("../model");
  return {
    refreshGalaxies: vi.fn(),
    useGalaxies: () => ({ galaxies: [], loading: false, error: null }),
    getCachedConquestState: (id: string) => h.conquests[id],
    getCachedGalaxy: () => undefined,
    useConquestState: () => ({
      file: { conquests: h.conquests },
      loading: false,
      error: null,
      saveFor: h.saveFor,
      stateFor: (galaxy: GalaxyDoc) => {
        const saved = h.conquests[galaxy.id] as ConquestState | undefined;
        return saved ? reconcileState(galaxy, saved) : undefined;
      },
    }),
  };
});
vi.mock("../handmade/useHandmadeMaps", () => ({
  useHandmadeMap: () => ({
    loading: false,
    result: h.result,
    failure: undefined,
  }),
  useHandmadeMaps: () => ({
    maps: h.listed,
    unreadable: [],
    loading: false,
    error: null,
  }),
}));
vi.mock("@/factions/logos", () => ({
  useFactionLogos: () => ({}),
  useFactionLogo: () => null,
}));
// The map hands back its way to take a picture, as it does once it is drawn.
vi.mock("../galaxy3d/GalaxyView", async () => {
  const { useEffect } = await import("react");
  return {
    GalaxyView: ({
      captureRef,
      unrest,
    }: {
      captureRef?: (handle: { capture: typeof h.capture } | null) => void;
      unrest?: unknown;
    }) => {
      h.unrest = unrest;
      useEffect(() => {
        captureRef?.({ capture: h.capture });
        return () => captureRef?.(null);
      }, [captureRef]);
      return null;
    },
    nodeBodyLabel: () => "",
  };
});
vi.mock("../bindings", async (orig) => ({
  ...(await orig<typeof import("../bindings")>()),
  operationPictureRead: async () => ({ picture: h.stored }),
  conquestSave: h.conquestSave,
}));
vi.mock("@/downloads/config", () => ({ useWriteRootPath: () => "/write" }));
vi.mock("@/downloads/useQueuedDownload", () => ({
  useQueuedDownload: () => ({ start: h.start, progress: null, busy: false }),
}));
vi.mock("../../operations/pictures", () => ({
  saveOperationPicture: h.savePicture,
  deleteOperationPicture: vi.fn(),
  deletesOf: () => 0,
  discardOperationPictures: vi.fn(),
}));
vi.mock("../useUnlocks", () => ({
  useConquestUnlocks: () => ({ unlocks: {}, award: vi.fn() }),
  useAwardFinishedConquest: () => {},
}));
vi.mock("./components/RunSetup", () => ({
  FactionDot: () => null,
  SidePicker: () => null,
}));
vi.mock("./components/BattleOverlay", () => ({ BattleOverlay: () => null }));

import {
  heldHandmadeChallenge,
  holdHandmadeChallenge,
  releaseHandmadeChallenge,
} from "../handmade/heldChallenge";
import GalaxyPage from "./GalaxyPage";

const ID = "two-shores";

/** A small map as the reader gives it: Midvale's battle is left blank. */
function mapDoc(change: Partial<GalaxyDoc> = {}): GalaxyDoc {
  return {
    schemaVersion: 1,
    id: ID,
    type: "conquest-galaxy",
    title: "Two Shores",
    description: "Two land masses and a strait.",
    game: { shortname: "TG" },
    playerFactionId: "west",
    playableFactionIds: ["west", "east"],
    factions: [
      { id: "west", name: "Western League", color: "#d9a441", side: "Arm" },
      { id: "east", name: "Eastern Crown", color: "#3fa374", side: "Core" },
    ],
    nodes: [
      {
        id: "westhaven",
        name: "Westhaven",
        pos: [0, 0],
        owner: "west",
        kind: "capital",
        difficulty: 1,
        battle: { mapName: "MapA" },
      },
      {
        id: "midvale",
        name: "Midvale",
        pos: [1, 0],
        owner: "neutral",
        difficulty: 2,
        battle: { mapName: "" },
      },
      {
        id: "farwatch",
        name: "Farwatch",
        pos: [2, 0],
        owner: "east",
        kind: "capital",
        difficulty: 5,
        battle: { mapName: "MapB" },
      },
    ],
    links: [
      ["westhaven", "midvale"],
      ["midvale", "farwatch"],
    ],
    terrain: {
      image: "coilbox://localhost/conquestmap/two-shores/picture.png",
      width: 100,
      height: 100,
    },
    theme: { skin: "theatre" },
    createdAt: "",
    updatedAt: "",
    ...change,
  };
}

const ok = (doc: GalaxyDoc): HandmadeMapResult => ({ ok: true, doc });

function saved(change: Partial<ConquestState> = {}): ConquestState {
  return {
    seed: 7,
    turn: 4,
    playerFactionId: "west",
    owners: { westhaven: "west", midvale: "west", farwatch: "east" },
    incursions: [],
    status: "active",
    history: [],
    updatedAt: "2026-10-01T00:00:00.000Z",
    handmade: {
      mapId: ID,
      title: "Two Shores",
      battles: { midvale: "Picked" },
    },
    ...change,
  };
}

const page = (query = "") => (
  <MemoryRouter initialEntries={[`/conquest/${ID}${query}`]}>
    <Routes>
      <Route path="/conquest/:id" element={<GalaxyPage />} />
    </Routes>
  </MemoryRouter>
);

function renderPage(query = "") {
  return render(page(query));
}

beforeEach(() => {
  h.result = ok(mapDoc());
  h.listed = [{ id: ID, title: "Two Shores" }];
  h.conquests = {};
  h.maps = [{ name: "OnlyMap", width: 8, height: 8 }];
  h.saveFor.mockReset();
  h.saveFor.mockResolvedValue(undefined);
  h.conquestSave.mockReset().mockResolvedValue({});
  // A picture is already stored, unless a test says there is none.
  h.stored = "data:image/jpeg;base64,old";
  h.savePicture.mockReset().mockResolvedValue(undefined);
  h.capture.mockReset().mockResolvedValue(new Blob(["jpeg"]));
});
afterEach(cleanup);

describe("setting up a conquest on a hand-made map", () => {
  it("offers faction, fog, threat level and seed, and no Regenerate", () => {
    renderPage();
    expect(screen.getByText("Begin conquest")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Western League/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Eastern Crown/ })).toBeTruthy();
    expect(screen.getByText("Fog of war")).toBeTruthy();
    expect(screen.getByText("Threat level")).toBeTruthy();
    expect(screen.getByLabelText("Conquest seed")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Regenerate/ })).toBeNull();
  });

  it("saves the map's id, the choices and a battle for each blank location", async () => {
    renderPage();
    fireEvent.change(screen.getByLabelText("Conquest seed"), {
      target: { value: "4242" },
    });
    fireEvent.click(screen.getByRole("switch"));
    fireEvent.click(screen.getByRole("button", { name: /Eastern Crown/ }));
    fireEvent.click(screen.getByRole("button", { name: /Start conquest/ }));
    await waitFor(() => expect(h.saveFor).toHaveBeenCalled());
    const [id, state] = h.saveFor.mock.calls[0] as [string, ConquestState];
    expect(id).toBe(ID);
    expect(state.seed).toBe(4242);
    expect(state.playerFactionId).toBe("east");
    expect(state.owners).toEqual({
      westhaven: "west",
      midvale: "neutral",
      farwatch: "east",
    });
    expect(state.handmade).toEqual({
      mapId: ID,
      title: "Two Shores",
      fogOfWar: true,
      threatLevel: undefined,
      battles: { midvale: "OnlyMap" },
    });
    expect(state.revealed).toContain("farwatch");
    expect(JSON.stringify(state)).not.toContain("coilbox://");
  });

  it("says so when a blank battle has no installed map to draw from", () => {
    h.maps = [];
    renderPage();
    expect(
      screen.getByText(
        /This map leaves 1 of its battles for coilbox to choose/,
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Begin conquest")).toBeNull();
  });
});

describe("resuming a conquest on a hand-made map", () => {
  it("opens the saved conquest on the map as it is now", () => {
    h.conquests = { [ID]: saved() };
    renderPage();
    expect(screen.getByText("Turn")).toBeTruthy();
    expect(screen.getByText("4")).toBeTruthy();
    expect(screen.queryByText("Begin conquest")).toBeNull();
    // Every blank location already has its battle, so nothing is written.
    expect(h.saveFor).not.toHaveBeenCalled();
  });

  it("shows the map where the fighting was", () => {
    renderPage();
    expect(h.unrest).toBeUndefined();
    cleanup();
    h.conquests = {
      [ID]: saved({
        history: [
          { turn: 3, nodeId: "midvale", mode: "attack", outcome: "defeat" },
        ],
      }),
    };
    renderPage();
    expect(h.unrest).toEqual(new Map([["midvale", "burning"]]));
  });

  it("opens when a province was removed and another's id changed", async () => {
    const base = mapDoc();
    h.result = ok(
      mapDoc({
        nodes: [
          base.nodes[0],
          { ...base.nodes[1], id: "midvale-new", name: "New Midvale" },
          base.nodes[2],
        ],
        links: [
          ["westhaven", "midvale-new"],
          ["midvale-new", "farwatch"],
        ],
      }),
    );
    h.conquests = {
      [ID]: saved({
        owners: {
          westhaven: "west",
          midvale: "west",
          gone: "west",
          farwatch: "east",
        },
      }),
    };
    renderPage();
    expect(screen.getByText("Turn")).toBeTruthy();
    // The location under its new id is blank, so it draws a battle, and the
    // battle is saved so it keeps it.
    await waitFor(() => expect(h.saveFor).toHaveBeenCalled());
    const [, state] = h.saveFor.mock.calls[0] as [string, ConquestState];
    expect(state.handmade?.battles).toEqual({ "midvale-new": "OnlyMap" });
    expect(state.turn).toBe(4);
  });

  // A refused save shows the conquest as it was again (issue #7041).
  it("does not try a refused save of a drawn battle again and again", async () => {
    const before = {
      [ID]: saved({
        handmade: { mapId: ID, title: "Two Shores", battles: {} },
      }),
    };
    h.conquests = before;
    h.saveFor.mockRejectedValue(new Error("disk full"));
    const { rerender } = renderPage();
    await waitFor(() => expect(h.saveFor).toHaveBeenCalledTimes(1));
    const [, shown] = h.saveFor.mock.calls[0] as [string, ConquestState];
    h.conquests = { [ID]: shown };
    rerender(page());
    h.conquests = before;
    rerender(page());
    expect(h.saveFor).toHaveBeenCalledTimes(1);
  });

  it("says the map is gone, and that the conquest is kept", () => {
    h.result = {
      ok: false,
      errors: [
        {
          code: "file-missing",
          file: "map.json",
          message: `No hand-made map with the id "${ID}" is installed.`,
        },
      ],
    } satisfies HandmadeMapResult;
    h.listed = [];
    h.conquests = { [ID]: saved() };
    renderPage();
    expect(
      screen.getByText('The map "Two Shores" is no longer installed.'),
    ).toBeTruthy();
    expect(
      screen.getByText(
        /Your conquest on it is saved and nothing has been changed/,
      ),
    ).toBeTruthy();
    expect(h.saveFor).not.toHaveBeenCalled();
  });

  it("says a game update may have removed a map a game carried", () => {
    h.result = {
      ok: false,
      errors: [
        {
          code: "file-missing",
          file: "map.json",
          message: `No hand-made map with the id "${ID}" is installed.`,
        },
      ],
    } satisfies HandmadeMapResult;
    h.listed = [];
    const conquest = saved();
    h.conquests = {
      [ID]: {
        ...conquest,
        handmade: {
          ...(conquest.handmade as NonNullable<ConquestState["handmade"]>),
          carriedBy: "Test Game 1.0",
        },
      },
    };
    renderPage();
    expect(
      screen.getByText(
        'The game Test Game 1.0 no longer carries the map "Two Shores". A game update may have removed it.',
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(/It carries on if a game carries the map again\./),
    ).toBeTruthy();
  });

  it("lists the reader's reasons when the map can no longer be read", () => {
    h.result = {
      ok: false,
      errors: [
        {
          code: "capital-count",
          factionId: "east",
          factionName: "Eastern Crown",
          capitals: [],
          message: 'The faction "Eastern Crown" has no capital.',
        },
      ],
    } satisfies HandmadeMapResult;
    h.conquests = { [ID]: saved() };
    renderPage();
    expect(screen.getByText("This map could not be read.")).toBeTruthy();
    expect(
      screen.getByText('The faction "Eastern Crown" has no capital.'),
    ).toBeTruthy();
    expect(
      screen.getByText(/It carries on once the map can be read again/),
    ).toBeTruthy();
  });

  it("says not found for an id that is neither a galaxy nor a map", () => {
    h.result = { ok: false, errors: [] } satisfies HandmadeMapResult;
    h.listed = [];
    renderPage();
    expect(screen.getByText("Map not found.")).toBeTruthy();
  });
});

describe("a battle on a stand-in map, once the named map is installed", () => {
  const standIn = () =>
    saved({
      handmade: {
        mapId: ID,
        title: "Two Shores",
        fogOfWar: true,
        battles: { midvale: "Picked" },
        substituted: { midvale: "Named", elsewhere: "Other" },
        scenariosWon: ["farwatch"],
      },
    });
  beforeEach(() => {
    h.maps = [
      { name: "Picked", width: 8, height: 8 },
      { name: "Named", width: 8, height: 8 },
    ];
    h.conquests = { [ID]: standIn() };
  });

  it("goes back to the named map in the saved conquest, and saves no copy of the map", async () => {
    renderPage("?node=midvale");
    fireEvent.click(screen.getByRole("button", { name: "Use Named" }));
    await waitFor(() =>
      expect(
        h.saveFor.mock.calls.length + h.conquestSave.mock.calls.length,
      ).toBeGreaterThan(0),
    );
    expect(h.conquestSave).not.toHaveBeenCalled();
    const [id, state] = h.saveFor.mock.calls[0] as [string, ConquestState];
    expect(id).toBe(ID);
    expect(state.handmade).toEqual({
      mapId: ID,
      title: "Two Shores",
      fogOfWar: true,
      battles: { midvale: "Named" },
      substituted: { elsewhere: "Other" },
      scenariosWon: ["farwatch"],
    });
    expect(state.turn).toBe(4);
    expect(state.owners).toEqual(standIn().owners);
  });

  describe("when its download ends after more turns", () => {
    /** Press Download, let `since` happen, and end the download. */
    async function downloadWhile(since: unknown, leave = false) {
      h.maps = [{ name: "Picked", width: 8, height: 8 }];
      let end = (_: unknown) => {};
      h.start.mockReturnValue(
        new Promise((resolve) => {
          end = resolve;
        }),
      );
      const view = renderPage("?node=midvale");
      fireEvent.click(screen.getByRole("button", { name: "Download Named" }));
      h.conquests = since ? { [ID]: since } : {};
      if (leave) view.unmount();
      await act(async () => end({ status: "done" }));
    }

    it("keeps the turns, on the page and after leaving it", async () => {
      for (const leave of [false, true]) {
        h.saveFor.mockClear();
        h.conquests = { [ID]: standIn() };
        await downloadWhile({ ...standIn(), turn: 9 }, leave);
        await waitFor(() => expect(h.saveFor).toHaveBeenCalledTimes(1));
        const [, state] = h.saveFor.mock.calls[0] as [string, ConquestState];
        expect(state.turn).toBe(9);
        expect(state.handmade?.battles.midvale).toBe("Named");
        cleanup();
      }
    });

    it("does not bring back a conquest that was given up", async () => {
      await downloadWhile(undefined, true);
      expect(h.saveFor).not.toHaveBeenCalled();
      expect(h.conquestSave).not.toHaveBeenCalled();
    });
  });

  it("gives the reason when that cannot be saved", async () => {
    h.saveFor.mockRejectedValue(new Error("disk full"));
    renderPage("?node=midvale");
    fireEvent.click(screen.getByRole("button", { name: "Use Named" }));
    await screen.findByText(/disk full/);
    expect(h.conquestSave).not.toHaveBeenCalled();
  });
});

describe("setting up a conquest from an imported challenge", () => {
  const FINGERPRINT = "00000000000000aa";
  const onMap = (fingerprint = FINGERPRINT) =>
    mapDoc({ handmade: { mapId: ID, fingerprint } });
  const hold = (nodeMaps?: Record<string, string>) =>
    holdHandmadeChallenge({
      game: { shortname: "TG" },
      title: "Two Shores",
      map: {
        source: "handmade",
        id: ID,
        fingerprint: FINGERPRINT,
        title: "Two Shores",
      },
      fogOfWar: true,
      threatLevel: 3,
      nodeMaps,
    });
  afterEach(() => releaseHandmadeChallenge(ID));

  it("shows the challenge's choices in place of the fields", () => {
    h.result = ok(onMap());
    hold();
    renderPage();
    expect(screen.getByText("Imported challenge")).toBeTruthy();
    expect(
      screen.getByText(/fog of war is on and the threat level is 3/),
    ).toBeTruthy();
    expect(screen.queryByLabelText("Conquest seed")).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("starts at the challenge's fog and threat level, above what is unlocked, on its battles", async () => {
    h.result = ok(onMap());
    h.maps = [
      { name: "OnlyMap", width: 8, height: 8 },
      { name: "Named", width: 8, height: 8 },
    ];
    hold({ midvale: "Named" });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Start conquest/ }));
    await waitFor(() => expect(h.saveFor).toHaveBeenCalled());
    const [, state] = h.saveFor.mock.calls[0] as [string, ConquestState];
    expect(state.handmade).toEqual({
      mapId: ID,
      title: "Two Shores",
      fogOfWar: true,
      threatLevel: 3,
      battles: { midvale: "Named" },
    });
    // The conquest holds the choices now, so nothing waits on the map.
    expect(heldHandmadeChallenge(ID)).toBeUndefined();
  });

  it("stands in for a named battle map this install lacks, and records it", async () => {
    h.result = ok(onMap());
    hold({ midvale: "NotInstalled" });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: /Start conquest/ }));
    await waitFor(() => expect(h.saveFor).toHaveBeenCalled());
    const [, state] = h.saveFor.mock.calls[0] as [string, ConquestState];
    expect(state.handmade?.battles).toEqual({ midvale: "OnlyMap" });
    expect(state.handmade?.substituted).toEqual({ midvale: "NotInstalled" });
  });

  it("gives the fields back when the player chooses their own settings", () => {
    h.result = ok(onMap());
    hold();
    renderPage();
    fireEvent.click(
      screen.getByRole("button", { name: "Choose my own settings" }),
    );
    expect(screen.queryByText("Imported challenge")).toBeNull();
    expect(screen.getByLabelText("Conquest seed")).toBeTruthy();
    expect(heldHandmadeChallenge(ID)).toBeUndefined();
  });

  it("does not apply a challenge made on another version of the map", () => {
    h.result = ok(onMap("00000000000000bb"));
    hold();
    renderPage();
    expect(screen.queryByText("Imported challenge")).toBeNull();
    expect(
      screen.getByText(/made on a different version of this map/),
    ).toBeTruthy();
    expect(screen.getByLabelText("Conquest seed")).toBeTruthy();
  });

  it("leaves a conquest already in progress as it is", () => {
    h.result = ok(onMap());
    h.conquests = { [ID]: saved() };
    hold();
    renderPage();
    expect(screen.queryByText("Imported challenge")).toBeNull();
    expect(screen.queryByText("Begin conquest")).toBeNull();
  });
});

// Issue #6363. The map's picture is taken when the map opens without one, and
// again after the conquest changes.
describe("the picture of a conquest on a hand-made map", () => {
  it("is taken on opening when there is none, under the map's key", async () => {
    h.stored = null;
    renderPage();
    await waitFor(() => expect(h.savePicture).toHaveBeenCalledTimes(1));
    expect(h.savePicture.mock.calls[0][0]).toBe(`map:${ID}`);
    expect(h.savePicture.mock.calls[0][1]).toMatch(/^data:/);
  });

  it("is not taken on opening when there is one", async () => {
    h.conquests = { [ID]: saved() };
    const view = renderPage();
    await act(async () => {});
    expect(h.capture).not.toHaveBeenCalled();
    // Drawn again with nothing changed: still none.
    view.rerender(
      <MemoryRouter initialEntries={[`/conquest/${ID}`]}>
        <Routes>
          <Route path="/conquest/:id" element={<GalaxyPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await act(async () => {});
    expect(h.capture).not.toHaveBeenCalled();
  });

  it("is taken again after the conquest is saved, and not before", async () => {
    h.conquests = { [ID]: saved() };
    const view = renderPage();
    await act(async () => {});
    expect(h.capture).not.toHaveBeenCalled();
    h.conquests = {
      [ID]: saved({ turn: 5, updatedAt: "2026-10-02T00:00:00.000Z" }),
    };
    view.rerender(
      <MemoryRouter initialEntries={[`/conquest/${ID}`]}>
        <Routes>
          <Route path="/conquest/:id" element={<GalaxyPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await waitFor(() => expect(h.savePicture).toHaveBeenCalledTimes(1));
    expect(h.savePicture.mock.calls[0][0]).toBe(`map:${ID}`);
  });

  it("does not stop a turn when it cannot be saved", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    h.conquests = { [ID]: saved() };
    h.savePicture.mockRejectedValue(new Error("disk full"));
    const view = renderPage();
    fireEvent.click(screen.getByRole("button", { name: /End turn/ }));
    await waitFor(() => expect(h.saveFor).toHaveBeenCalledTimes(1));
    const [id, next] = h.saveFor.mock.calls[0] as [string, ConquestState];
    expect(id).toBe(ID);
    expect(next.turn).toBe(5);
    // The saved turn arrives, and its picture fails.
    h.conquests = { [ID]: next };
    view.rerender(
      <MemoryRouter initialEntries={[`/conquest/${ID}`]}>
        <Routes>
          <Route path="/conquest/:id" element={<GalaxyPage />} />
        </Routes>
      </MemoryRouter>,
    );
    await waitFor(() => expect(warn).toHaveBeenCalled());
    expect(warn.mock.calls[0][0]).toBe(`operations: no picture for map:${ID}`);
    expect(screen.getByText("5")).toBeTruthy();
    warn.mockRestore();
  });
});
