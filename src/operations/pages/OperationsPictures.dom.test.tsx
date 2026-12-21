// @vitest-environment happy-dom
/**
 * The Operations page takes the pictures operations lack, one at a time (issue
 * #6367): the selected card first, the page still usable meanwhile, and the walk
 * carrying on from where it was.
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
import { type ReactNode, useEffect } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  runs: {} as Record<string, unknown>,
  runsError: null as string | null,
  unreadableCount: 0,
  deleteRun: vi.fn(async (_id: string) => {}),
  readiness: {} as Record<string, unknown>,
  drawers: [] as { title: string; content: ReactNode }[],
  pictures: new Set<string>(),
  drawn: [] as string[],
  finish: new Map<string, (ok: boolean) => void>(),
}));

vi.mock("../../conquest/conquests", () => ({
  useGalaxies: () => ({
    galaxies: [],
    loading: false,
    error: null,
    refresh: () => {},
  }),
  useConquestState: () => ({
    file: { schemaVersion: 1, conquests: {} },
    loading: false,
    error: null,
    saveFor: vi.fn(async () => {}),
  }),
  refreshGalaxies: async () => {},
}));
vi.mock("../../runlite/runs", () => ({
  useRuns: () => ({
    runs: h.runs,
    loading: false,
    error: h.runsError,
    unreadableCount: h.unreadableCount,
    deleteRun: h.deleteRun,
  }),
}));
vi.mock("../../conquest/handmade/useHandmadeMaps", () => ({
  useHandmadeMaps: () => ({
    maps: [],
    unreadable: [],
    loading: false,
    savedLoading: false,
    error: null,
    archiveError: null,
  }),
  refreshHandmadeMaps: async () => {},
}));
vi.mock("../../conquest/handmade/library", () => ({
  removeHandmadeMap: async () => {},
}));
vi.mock("../../campaign/campaigns", () => ({
  useCampaigns: () => ({ campaigns: [], loading: false, error: null }),
}));
vi.mock("../../conquest/bindings", () => ({
  conquestDelete: async () => {},
  operationPictureRead: async ({ key }: { key: string }) => ({
    picture: h.pictures.has(key) ? "data:image/jpeg;base64,x" : null,
  }),
}));
vi.mock("../../conquest/challenge", () => ({
  encodeConquestChallenge: () => null,
}));
vi.mock("../../challenge/challengeMode", () => ({ challengeMode: () => null }));
vi.mock("../../notify/notify", () => ({ notify: async () => {} }));
vi.mock("../../profile/hidden", () => ({ isProfileHidden: () => false }));
vi.mock("../../play/config", () => ({
  usePlayReadiness: () => h.readiness,
  usePreferredTarget: () => ({ target: null, loading: false }),
}));
vi.mock("../../content/config", () => ({
  useUnitsyncScan: () => ({ data: { games: [] }, error: null }),
}));
vi.mock("../../play/useGameCatalog", () => ({ useGameCatalog: () => [] }));
vi.mock("../../play/gameOffer", () => ({ offerableGames: () => [] }));
vi.mock("../../play/pages/components/DownloadGameButton", () => ({
  DownloadGameButton: () => null,
}));
vi.mock("../../runlite/useAwardFinishedRuns", () => ({
  useAwardFinishedRuns: () => {},
}));
vi.mock("../../hub/imports", () => ({ useRecordHubImport: () => () => {} }));
vi.mock("../../general/display", () => ({ useReduceMotion: () => true }));
// The off-screen view draws a map, which needs a renderer. It is a stand-in
// here, and the test finishes each picture itself.
vi.mock("./components/OffscreenPicture", () => ({
  OffscreenPicture: ({
    op,
    onDone,
  }: {
    op: { key: string };
    onDone: (key: string, ok: boolean) => void;
  }) => {
    // biome-ignore lint/correctness/useExhaustiveDependencies: once, as the view is mounted
    useEffect(() => {
      h.drawn.push(op.key);
      h.finish.set(op.key, (ok) => {
        if (ok) h.pictures.add(op.key);
        onDone(op.key, ok);
      });
    }, []);
    return <div data-testid="offscreen" data-key={op.key} />;
  },
}));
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
vi.mock("@/components/GameIcon", () => ({ GameIcon: () => null }));
vi.mock("@picoframe/frame", async (importActual) => ({
  ...(await importActual<object>()),
  useDrawer: () => ({
    open: (o: { title: string; content: ReactNode }) => {
      h.drawers.push(o);
    },
    close: () => {},
  }),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
  save: vi.fn(),
}));
vi.mock("../../conquest/pages/components/MapExport", () => ({
  useMapExport: () => ({ run: () => {}, busy: false, failure: null }),
  MapExportFailureBanner: () => null,
}));
vi.mock("../../conquest/pages/components/ConquestShare", () => ({
  GalaxyChallengeShare: () => null,
  HandmadeChallengeShare: () => null,
}));
vi.mock("../../runlite/pages/components/RunShare", () => ({
  RunChallengeShare: () => <div data-testid="share-run" />,
}));
vi.mock("../../conquest/pages/components/ConquestImportChallengeForm", () => ({
  ConquestImportChallengeForm: () => null,
}));
vi.mock("../../runlite/pages/components/ImportChallengeForm", () => ({
  ImportChallengeForm: () => null,
}));
vi.mock("../../conquest/pages/components/ImportMapForm", () => ({
  ImportMapForm: () => null,
}));
vi.mock("../../conquest/mapEditor/NewMapForm", () => ({
  NewMapForm: () => null,
}));

const READY = {
  target: { enginePath: "/e", dataDir: "/d" },
  hasGames: true,
  state: "ready",
  scanErrors: [],
  scanFailure: null,
  refresh: async () => {},
};

function runNamed(name: string, updatedAt: string) {
  return {
    name,
    settings: { game: { shortname: "BA" }, side: "Armada" },
    nodes: [{ col: 0 }, { col: 3 }, { col: 6 }],
    progress: {
      status: "active",
      hull: 12,
      maxHull: 20,
      salvage: 5,
      visited: ["n0"],
    },
    updatedAt,
  };
}

/**
 * The keys whose picture failed are kept in the queue's module until the app
 * restarts, so each test loads the page afresh.
 */
async function show() {
  const { default: OperationsPage } = await import("./OperationsPage");
  return render(
    <MemoryRouter initialEntries={["/operations"]}>
      <Routes>
        <Route path="/operations" element={<OperationsPage />} />
        <Route path="*" element={null} />
      </Routes>
    </MemoryRouter>,
  );
}

const stageTitle = () => screen.getByRole("heading", { level: 2 }).textContent;
const finish = (key: string, ok = true) =>
  act(async () => {
    h.finish.get(key)?.(ok);
  });

beforeEach(() => {
  vi.resetModules();
  h.runs = {
    a: runNamed("Alpha", "2026-01-01T00:00:00Z"),
    b: runNamed("Bravo", "2026-02-01T00:00:00Z"),
  };
  h.runsError = null;
  h.unreadableCount = 0;
  h.readiness = { ...READY };
  h.drawers = [];
  h.pictures.clear();
  h.drawn.length = 0;
  h.finish.clear();
});
afterEach(cleanup);

describe("Operations taking missing pictures", () => {
  it("draws the selected operation first, then the rest, each once", async () => {
    await show();
    await waitFor(() => expect(h.drawn).toEqual(["warpath:b"]));
    await finish("warpath:b");
    await waitFor(() => expect(h.drawn).toEqual(["warpath:b", "warpath:a"]));
    await finish("warpath:a");
    // Nothing is left, and nothing is drawn twice.
    await waitFor(() => expect(screen.queryByTestId("offscreen")).toBeNull());
    expect(h.drawn).toEqual(["warpath:b", "warpath:a"]);
  });

  it("draws only one operation at a time", async () => {
    await show();
    await waitFor(() => expect(h.drawn).toEqual(["warpath:b"]));
    expect(screen.getAllByTestId("offscreen")).toHaveLength(1);
  });

  it("draws nothing for an operation that has a picture", async () => {
    h.pictures.add("warpath:b");
    await show();
    await waitFor(() => expect(h.drawn).toEqual(["warpath:a"]));
  });

  it("carries on with the next when one fails, and does not draw it again", async () => {
    await show();
    await waitFor(() => expect(h.drawn).toEqual(["warpath:b"]));
    await finish("warpath:b", false);
    await waitFor(() => expect(h.drawn).toEqual(["warpath:b", "warpath:a"]));
    await finish("warpath:a");
    await waitFor(() => expect(screen.queryByTestId("offscreen")).toBeNull());
    expect(h.drawn).toEqual(["warpath:b", "warpath:a"]);
  });

  it("keeps the keyboard working while a picture is being taken", async () => {
    await show();
    await waitFor(() => expect(h.drawn).toEqual(["warpath:b"]));
    expect(stageTitle()).toBe("Bravo");
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    await waitFor(() => expect(stageTitle()).toBe("Alpha"));
    // The one being drawn is not dropped for the one just selected.
    expect(h.drawn).toEqual(["warpath:b"]);
    expect(screen.getByTestId("offscreen").getAttribute("data-key")).toBe(
      "warpath:b",
    );
    await finish("warpath:b");
    await waitFor(() => expect(h.drawn).toEqual(["warpath:b", "warpath:a"]));
  });

  it("takes only what is still missing when the page is opened again", async () => {
    const first = await show();
    await waitFor(() => expect(h.drawn).toEqual(["warpath:b"]));
    await finish("warpath:b");
    await waitFor(() => expect(h.drawn).toEqual(["warpath:b", "warpath:a"]));
    first.unmount();
    h.drawn.length = 0;

    await show();
    await waitFor(() => expect(h.drawn).toEqual(["warpath:a"]));
    expect(within(document.body).queryAllByTestId("offscreen")).toHaveLength(1);
  });
});
