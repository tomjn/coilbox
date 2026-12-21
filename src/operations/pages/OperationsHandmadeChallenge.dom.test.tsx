// @vitest-environment happy-dom
/**
 * Challenge codes for a conquest on a hand-made map, on the Operations page
 * (issues #3512 and #6364): a conquest on a hand-made map can be shared as a
 * code that names the map and its version, and importing one starts on the
 * installed map, or stops and says which map is needed, and never generates a
 * map in its place.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  decodeConquestImport,
  encodeHandmadeChallenge,
  type HandmadeConquestChallengeSettings,
  isHandmadeChallenge,
} from "../../conquest/handmade/challenge";
import {
  heldHandmadeChallenge,
  releaseHandmadeChallenge,
} from "../../conquest/handmade/heldChallenge";
import type { HandmadeMapSummary } from "../../conquest/handmade/library";
import type { HandmadeMapResult } from "../../conquest/handmade/read";
import type { ConquestState, GalaxyDoc } from "../../conquest/model";

const h = vi.hoisted(() => ({
  /** The last drawer the page opened. */
  drawerContent: null as unknown,
  drawerClose: vi.fn(),
  loadMap: vi.fn(),
  conquestSave: vi.fn(),
  saveFor: vi.fn(),
  navigate: vi.fn(),
  maps: [] as unknown[],
  galaxies: [] as unknown[],
  conquests: {} as Record<string, unknown>,
  installedMaps: [] as { name: string; width: number; height: number }[],
  form: null as null | {
    finish: (settings: unknown) => Promise<{ id: string; doc: unknown }>;
    onImported: (id: string) => void;
    countSubstitutedMaps: (doc: unknown) => number;
    decode: (code: string) => unknown;
  },
}));

vi.mock("@picoframe/frame", async (orig) => ({
  ...(await orig<typeof import("@picoframe/frame")>()),
  useDrawer: () => ({
    open: (o: { content: unknown }) => {
      h.drawerContent = o.content;
    },
    close: h.drawerClose,
  }),
}));
vi.mock("react-router", async (orig) => ({
  ...(await orig<typeof import("react-router")>()),
  useNavigate: () => h.navigate,
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: vi.fn(), open: vi.fn() }));
vi.mock("../../challenge/ImportChallengeForm", () => ({
  ImportChallengeForm: (props: NonNullable<typeof h.form>) => {
    h.form = props;
    return null;
  },
}));
vi.mock("../../challenge/ChallengeShare", () => ({
  ChallengeShare: (props: {
    code: string;
    identity: string;
    helpText: string;
  }) => (
    <div>
      <output data-testid="code">{props.code}</output>
      <output data-testid="identity">{props.identity}</output>
      <p>{props.helpText}</p>
    </div>
  ),
}));
// The icon reads the scan target and the hub, which this page test has no use for.
vi.mock("@/components/GameIcon", () => ({ GameIcon: () => null }));
vi.mock("../../content/config", () => ({
  useUnitsyncGameHeaders: () => ({ headers: new Map() }),
  useUnitsyncScan: () => ({
    data: {
      maps: h.installedMaps,
      games: [
        {
          name: "Test Game 1",
          primaryArchive: { name: "test_game_1.sdz" },
          dependencyArchives: [],
          info: { shortname: "TG", version: "1" },
        },
      ],
      errors: [],
    },
    error: null,
    loading: false,
    cancelled: false,
    unvouched: null,
    run: vi.fn(),
    cancel: vi.fn(),
  }),
}));
vi.mock("../../content/branding", () => ({
  resolveBranding: () => null,
  useBrandingCatalog: () => [],
}));
vi.mock("../../content/mapEligibility", () => ({
  useMapEligibility: () => ({ eligible: (m: unknown[]) => m }),
}));
vi.mock("../../content/useGamePresetParam", () => ({
  useGamePresetParam: () => null,
}));
vi.mock("../../deeplink/useImportParam", () => ({
  useImportParam: () => ({ code: null, hubItemId: null }),
}));
vi.mock("../../hub/imports", () => ({ useRecordHubImport: () => vi.fn() }));
vi.mock("../../play/useGameCatalog", () => ({ useGameCatalog: () => [] }));
vi.mock("../../play/config", () => {
  const target = {
    enginePath: "/engine",
    executable: "/engine/spring",
    dataDir: "/data",
    engineVersion: "1",
  };
  return {
    usePlayReadiness: () => ({
      target,
      state: "ready",
      scanErrors: [],
      scanFailure: null,
      refresh: vi.fn(),
    }),
    usePreferredTarget: () => ({ target }),
    useSkirmishAis: () => ({ ais: [], loading: false, loaded: true }),
  };
});
vi.mock("../../conquest/bindings", () => ({
  conquestDelete: vi.fn(),
  conquestSave: h.conquestSave,
}));
vi.mock("../../conquest/conquests", () => ({
  refreshGalaxies: vi.fn(),
  useGalaxies: () => ({
    galaxies: h.galaxies,
    loading: false,
    error: null,
    refresh: vi.fn(),
  }),
  useConquestState: () => ({
    file: { schemaVersion: 1, conquests: h.conquests },
    loading: false,
    error: null,
    saveFor: h.saveFor,
  }),
}));
vi.mock("../../conquest/handmade/useHandmadeMaps", () => ({
  refreshHandmadeMaps: vi.fn(),
  useHandmadeMap: () => ({
    loading: false,
    result: h.loadMap(),
    failure: undefined,
  }),
  useHandmadeMaps: () => ({
    maps: h.maps,
    unreadable: [],
    loading: false,
    savedLoading: false,
    error: null,
  }),
}));
vi.mock("../../conquest/handmade/library", () => ({
  importHandmadeMap: vi.fn(),
  removeHandmadeMap: vi.fn(),
  loadHandmadeMap: async () => h.loadMap(),
}));
vi.mock("../../runlite/runs", () => ({
  useRuns: () => ({
    runs: {},
    loading: false,
    error: null,
    unreadableCount: 0,
    deleteRun: vi.fn(),
  }),
}));
vi.mock("../../campaign/campaigns", () => ({
  useCampaigns: () => ({ campaigns: [], loading: false, error: null }),
}));
vi.mock("../../runlite/useAwardFinishedRuns", () => ({
  useAwardFinishedRuns: () => {},
}));
vi.mock("../../general/display", () => ({ useReduceMotion: () => true }));
vi.mock("../useOperationArt", () => ({
  useOperationArt: () => ({
    from: "cover",
    url: "a.png",
    video: false,
    onError: () => {},
  }),
}));
vi.mock("../../campaign/pages/components/StageBackdrop", () => ({
  StageBackdrop: () => null,
}));
// The forms behind New operation are not under test here.
vi.mock("../../conquest/pages/components/GenerateGalaxyForm", () => ({
  GenerateGalaxyForm: () => null,
}));
vi.mock("../../conquest/mapEditor/NewMapForm", () => ({
  NewMapForm: () => null,
}));
vi.mock("../../runlite/pages/components/RunSetupForm", () => ({
  RunSetupForm: () => null,
}));
vi.mock("../../runlite/pages/components/ImportChallengeForm", () => ({
  ImportChallengeForm: () => null,
}));

import OperationsPage from "./OperationsPage";

const ID = "two-shores";
const FINGERPRINT = "00000000000000aa";

const TWO_SHORES: HandmadeMapSummary = {
  id: ID,
  title: "Two Shores",
  description: "Two land masses and a strait.",
  game: { shortname: "TG" },
  source: "imported",
  pictureUrl: "coilbox://localhost/conquestmap/two-shores/picture.png",
  kind: "land",
  warpath: false,
  conquest: true,
};

/** The map as the reader gives it: Midvale's battle is left blank. */
function mapDoc(fingerprint = FINGERPRINT): GalaxyDoc {
  return {
    schemaVersion: 1,
    id: ID,
    type: "conquest-galaxy",
    title: "Two Shores",
    description: "",
    game: { shortname: "TG" },
    playerFactionId: "west",
    factions: [
      { id: "west", name: "Western League", color: "#d9a441" },
      { id: "east", name: "Eastern Crown", color: "#3fa374" },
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
    theme: { skin: "theatre" },
    handmade: { mapId: ID, fingerprint },
    createdAt: "",
    updatedAt: "",
  };
}

const ok = (doc: GalaxyDoc): HandmadeMapResult => ({ ok: true, doc });

function conquest(): ConquestState {
  return {
    seed: 7,
    turn: 3,
    playerFactionId: "west",
    owners: { westhaven: "west", midvale: "west", farwatch: "east" },
    incursions: [],
    status: "active",
    history: [],
    updatedAt: "2026-10-01T00:00:00.000Z",
    handmade: {
      mapId: ID,
      title: "Two Shores",
      fogOfWar: true,
      threatLevel: 2,
      battles: { midvale: "Picked" },
    },
  };
}

const CHALLENGE: HandmadeConquestChallengeSettings = {
  game: { shortname: "TG" },
  title: "Two Shores",
  map: {
    source: "handmade",
    id: ID,
    fingerprint: FINGERPRINT,
    title: "Two Shores",
  },
  fogOfWar: true,
  threatLevel: 2,
  nodeMaps: { midvale: "Picked" },
};

function renderIn(node: ReactNode) {
  return render(<MemoryRouter>{node}</MemoryRouter>);
}

function show(at = "/operations") {
  return render(
    <MemoryRouter initialEntries={[at]}>
      <OperationsPage />
    </MemoryRouter>,
  );
}

const stageEl = () =>
  screen.getByRole("heading", { level: 2 }).closest("section") as HTMLElement;
const stage = () => within(stageEl());

/** Replace the page with the drawer it last opened, as the app shows it. */
function showDrawer() {
  cleanup();
  renderIn(h.drawerContent as ReactNode);
}

/**
 * Open the Import drawer, paste a code for a conquest on the hand-made map, and
 * hand back what the page gave the shared form once the drawer chose the
 * conquest importer for it.
 */
async function openImport() {
  show();
  fireEvent.click(screen.getByRole("button", { name: "Import" }));
  showDrawer();
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: encodeHandmadeChallenge(mapDoc()) },
  });
  fireEvent.click(screen.getByRole("button", { name: "Import challenge" }));
  await waitFor(() => expect(h.form).not.toBeNull());
  if (!h.form) throw new Error("the import form did not render");
  return h.form;
}

async function refusal(settings: unknown = CHALLENGE): Promise<string> {
  const form = await openImport();
  try {
    await form.finish(settings);
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
  return "";
}

beforeEach(() => {
  h.drawerContent = null;
  h.form = null;
  h.maps = [TWO_SHORES];
  h.galaxies = [];
  h.conquests = {};
  h.installedMaps = [{ name: "Picked", width: 8, height: 8 }];
  for (const mock of [h.loadMap, h.conquestSave, h.saveFor, h.navigate]) {
    mock.mockReset();
  }
  h.loadMap.mockReturnValue(ok(mapDoc()));
});
afterEach(() => {
  cleanup();
  releaseHandmadeChallenge(ID);
});

describe("sharing a conquest on a hand-made map", () => {
  it("offers no code for a map with no conquest on it", () => {
    show();
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(
      "Two Shores",
    );
    expect(stage().queryByRole("button", { name: "Share" })).toBeNull();
  });

  it("makes a code that names the map, its version and the conquest's choices", () => {
    h.conquests = { [ID]: conquest() };
    show();
    fireEvent.click(stage().getByRole("button", { name: "Share" }));
    showDrawer();

    const decoded = decodeConquestImport(
      screen.getByTestId("code").textContent ?? "",
    );
    if (!decoded.ok || !isHandmadeChallenge(decoded.settings)) {
      throw new Error("expected a challenge on a hand-made map");
    }
    expect(decoded.settings).toEqual(CHALLENGE);
    expect(screen.getByTestId("identity").textContent).toContain(FINGERPRINT);
    expect(screen.getByText(/The code does not carry the map/)).toBeTruthy();
  });

  it("says why when the map cannot be read", () => {
    h.conquests = { [ID]: conquest() };
    h.loadMap.mockReturnValue({ ok: false, errors: [] });
    show();
    fireEvent.click(stage().getByRole("button", { name: "Share" }));
    showDrawer();
    expect(screen.getByText(/No challenge code can be made/)).toBeTruthy();
    expect(screen.queryByTestId("code")).toBeNull();
  });
});

describe("importing a challenge made on a hand-made map", () => {
  it("opens the installed map with the challenge waiting on it, and saves no map", async () => {
    const form = await openImport();
    const { id, doc } = await form.finish(CHALLENGE);

    expect(id).toBe(ID);
    expect(heldHandmadeChallenge(ID)).toEqual(CHALLENGE);
    expect(form.countSubstitutedMaps(doc)).toBe(0);
    expect(h.conquestSave).not.toHaveBeenCalled();

    form.onImported(id);
    await waitFor(() =>
      expect(h.navigate).toHaveBeenCalledWith(
        "/operations?op=map%3Atwo-shores",
      ),
    );
  });

  it("counts a named battle map this install lacks as substituted", async () => {
    h.installedMaps = [{ name: "Another", width: 8, height: 8 }];
    const form = await openImport();
    const { doc } = await form.finish(CHALLENGE);
    expect(form.countSubstitutedMaps(doc)).toBe(1);
  });

  it("says which map and game are needed when the map is not installed, and generates nothing", async () => {
    h.loadMap.mockReturnValue({
      ok: false,
      errors: [
        {
          code: "file-missing",
          file: "map.json",
          message: 'No hand-made map with the id "two-shores" is installed.',
        },
      ],
    });

    const message = await refusal();

    expect(message).toContain('the hand-made map "Two Shores"');
    expect(message).toContain("made for Test Game 1");
    expect(message).toContain("not installed here");
    expect(message).not.toMatch(/galaxy/i);
    expect(h.conquestSave).not.toHaveBeenCalled();
    expect(heldHandmadeChallenge(ID)).toBeUndefined();
  });

  it("says so and does not start when the installed map is a different version", async () => {
    h.loadMap.mockReturnValue(ok(mapDoc("00000000000000bb")));

    const message = await refusal();

    expect(message).toContain(
      'a different version of the hand-made map "Two Shores"',
    );
    expect(message).toContain("was not started");
    expect(h.conquestSave).not.toHaveBeenCalled();
    expect(heldHandmadeChallenge(ID)).toBeUndefined();
  });

  it("leaves a conquest already on the map alone", async () => {
    h.conquests = { [ID]: conquest() };

    const message = await refusal();

    expect(message).toContain(
      'You already have a conquest on the hand-made map "Two Shores"',
    );
    expect(heldHandmadeChallenge(ID)).toBeUndefined();
    expect(h.saveFor).not.toHaveBeenCalled();
  });

  it("refuses when a stored map hides the hand-made one", async () => {
    h.galaxies = [
      { source: "local", galaxy: { ...mapDoc(), handmade: undefined } },
    ];

    const message = await refusal();

    expect(message).toContain("which another map in your list already uses");
    expect(heldHandmadeChallenge(ID)).toBeUndefined();
  });

  it("reads a code that names a hand-made map as one", async () => {
    const form = await openImport();
    expect(form.decode("not a code")).toMatchObject({ ok: false });
    expect(form.decode).toBe(decodeConquestImport);
  });
});
