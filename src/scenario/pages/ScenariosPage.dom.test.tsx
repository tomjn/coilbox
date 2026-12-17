// @vitest-environment happy-dom

/**
 * The Scenarios page offers a download for a row it cannot play because the
 * game or map is missing (issue #3367), reads its own scan again once the shared
 * launch check says everything is installed, and leaves a reason a download
 * cannot fix as text.
 */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ScenariosPage from "./ScenariosPage";

const mocks = vi.hoisted(() => ({
  scenarios: [] as unknown[],
  target: { enginePath: "/e", dataDir: "/d" } as unknown,
  refreshTarget: vi.fn(async () => {}),
  scan: {
    data: null as unknown,
    error: null as string | null,
    run: vi.fn(async () => null),
  },
  running: false,
  writeRoot: { loading: false, path: "/content" as string | undefined },
  ensureContent: vi.fn(),
  open: vi.fn(),
  notify: vi.fn(),
  openId: null as string | null,
  imported: null as unknown,
  builderOn: false,
  campaigns: [] as unknown[],
}));

vi.mock("@/general/features", () => ({ useFeature: () => mocks.builderOn }));
vi.mock("@/campaign/campaigns", () => ({
  useCampaigns: () => ({ campaigns: mocks.campaigns, loading: false }),
}));
vi.mock("@/play/config", () => ({
  usePreferredTarget: () => ({
    target: mocks.target,
    loading: false,
    refresh: mocks.refreshTarget,
  }),
}));
vi.mock("@/content/config", () => ({ useUnitsyncScan: () => mocks.scan }));
vi.mock("@/play/PlayProvider", () => ({
  usePlay: () => ({ running: mocks.running }),
}));
vi.mock("@/play/LaunchContentProvider", () => ({
  useLaunchContent: () => ({ ensureContent: mocks.ensureContent }),
}));
vi.mock("@/downloads/config", () => ({ useWriteRoot: () => mocks.writeRoot }));
vi.mock("@/downloads/engineInstall", () => ({
  fetchNewestRecoil: async () => ({
    release: { version: "2025.06.12" },
    platform: "test",
  }),
}));
vi.mock("@picoframe/frame", async (importActual) => ({
  ...(await importActual<object>()),
  useDrawer: () => ({ open: mocks.open }),
}));
vi.mock("@/deeplink/useImportParam", () => ({
  useImportParam: () => ({ code: null, hubItemId: null }),
}));
vi.mock("@/deeplink/useOneShotParam", () => ({
  useOneShotParam: () => mocks.openId,
}));
vi.mock("@/hub/imports", () => ({ useRecordHubImport: () => vi.fn() }));
vi.mock("@/notify/notify", () => ({ notify: mocks.notify }));
vi.mock("../scenarios", () => ({
  useScenarios: () => ({
    scenarios: mocks.scenarios,
    loading: false,
    error: null,
  }),
  scenarioRoute: () => "/",
}));
vi.mock("./components/ScenarioImportButton", () => ({
  ScenarioImportButton: ({
    onImported,
  }: {
    onImported: (s: unknown) => void;
  }) => (
    <button type="button" onClick={() => onImported(mocks.imported)}>
      Import
    </button>
  ),
}));
vi.mock("./components/ScenarioTestDrawer", () => ({
  ScenarioTestDrawer: () => null,
}));

const scenario = {
  id: "s1",
  name: "Hold the line",
  description: "",
  actors: [],
  groups: [],
  zones: [],
  triggers: [],
  objectives: [],
  setup: {
    gameName: "Game 1.0",
    mapName: "Some Map",
    participants: [],
  },
};

const scanOf = (games: string[], maps: string[]) => ({
  games: games.map((name) => ({ name })),
  maps: maps.map((name) => ({ name })),
});

const play = () =>
  screen.getByRole("button", { name: /Play/ }) as HTMLButtonElement;

beforeEach(() => {
  mocks.scenarios = [{ scenario, source: "local" }];
  mocks.target = { enginePath: "/e", dataDir: "/d" };
  mocks.scan.data = scanOf([], ["Some Map"]);
  mocks.scan.error = null;
  mocks.scan.run.mockClear();
  mocks.refreshTarget.mockClear();
  mocks.running = false;
  mocks.writeRoot = { loading: false, path: "/content" };
  mocks.ensureContent.mockReset();
  mocks.open.mockClear();
  mocks.notify.mockClear();
  mocks.openId = null;
  mocks.imported = null;
  mocks.builderOn = false;
  mocks.campaigns = [];
});
afterEach(cleanup);

// Issue #6214: a campaign's scenarios are played through the campaign, and one
// behind an unfinished mission must not turn up here.
describe("ScenariosPage and campaign scenarios", () => {
  it.each([
    ["a player", false],
    ["its author", true],
  ])("lists none that a campaign mission uses, to %s", (_, builderOn) => {
    mocks.builderOn = builderOn;
    mocks.campaigns = [
      { campaign: { missions: [{ scenario: { id: "s1" } }] } },
    ];
    render(<ScenariosPage />);

    expect(screen.queryByText("Hold the line")).toBeNull();
    expect(screen.getByText(/No scenarios are ready to play/)).toBeTruthy();
  });
});

describe("ScenariosPage download offer", () => {
  it("offers the missing game and asks for the game, never the generated archive", async () => {
    mocks.ensureContent.mockResolvedValue({ ready: true, target: {} });
    render(<ScenariosPage />);

    expect(play().disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Download game" }));

    await waitFor(() => expect(mocks.ensureContent).toHaveBeenCalledTimes(1));
    const request = mocks.ensureContent.mock.calls[0][0];
    expect(
      request.requirements.map((r: { kind: string; label: string }) => [
        r.kind,
        r.label,
      ]),
    ).toEqual([["game", "Game 1.0"]]);
  });

  it("reads the engines and the scan again once the check says it is ready", async () => {
    mocks.ensureContent.mockResolvedValue({ ready: true, target: {} });
    render(<ScenariosPage />);

    fireEvent.click(screen.getByRole("button", { name: "Download game" }));

    await waitFor(() => expect(mocks.scan.run).toHaveBeenCalledWith(true));
    expect(mocks.refreshTarget).toHaveBeenCalledTimes(1);
  });

  it("reads nothing again when the player cancels", async () => {
    mocks.ensureContent.mockResolvedValue({
      ready: false,
      reason: "cancelled",
    });
    render(<ScenariosPage />);

    fireEvent.click(screen.getByRole("button", { name: "Download game" }));

    await waitFor(() => expect(mocks.ensureContent).toHaveBeenCalled());
    await waitFor(() =>
      expect(
        (
          screen.getByRole("button", {
            name: "Download game",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false),
    );
    expect(mocks.scan.run).not.toHaveBeenCalled();
  });

  it("offers the map when only the map is missing", () => {
    mocks.scan.data = scanOf(["Game 1.0"], []);
    render(<ScenariosPage />);

    expect(screen.getByRole("button", { name: "Download map" })).toBeTruthy();
  });

  it("offers an engine when none is installed", async () => {
    mocks.target = null;
    mocks.scan.data = null;
    mocks.ensureContent.mockResolvedValue({ ready: true, target: {} });
    render(<ScenariosPage />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Download engine" }),
    );

    await waitFor(() => expect(mocks.ensureContent).toHaveBeenCalled());
    const request = mocks.ensureContent.mock.calls[0][0];
    expect(
      request.requirements.map((r: { kind: string; label: string }) => [
        r.kind,
        r.label,
      ]),
    ).toEqual([["engine", "2025.06.12"]]);
  });

  it("offers nothing for a game that is already running", () => {
    mocks.scan.data = scanOf(["Game 1.0"], ["Some Map"]);
    mocks.running = true;
    render(<ScenariosPage />);

    expect(screen.getByText("A game is already running.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Download/ })).toBeNull();
  });

  it("offers nothing after a failed content scan", () => {
    mocks.scan.data = null;
    mocks.scan.error = "Init failed";
    render(<ScenariosPage />);

    expect(
      screen.getByText("The content scan failed: Init failed"),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Download/ })).toBeNull();
  });

  it("keeps Play off and claims nothing is missing after a failed content scan", () => {
    mocks.scan.data = null;
    mocks.scan.error = "no space left on device";
    render(<ScenariosPage />);

    expect(play().disabled).toBe(true);
    expect(
      screen.getByText("The content scan failed: no space left on device"),
    ).toBeTruthy();
    expect(document.body.textContent).not.toMatch(
      /not installed|No game is installed|Download/,
    );
  });
});

describe("ScenariosPage unreleased scenarios (issue #6214)", () => {
  const locked = {
    ...scenario,
    release: { status: "soon", players: "locked" },
  };
  const hidden = {
    ...scenario,
    release: { status: "draft", players: "hidden" },
  };
  const show = (document: unknown, source = "local") => {
    mocks.scenarios = [{ scenario: document, source }];
    render(<ScenariosPage />);
  };
  // The author: it is theirs to edit, with the mission builders on.
  beforeEach(() => {
    mocks.builderOn = true;
  });

  it.each([
    ["with the builder off", false, "local"],
    ["that shipped with coilbox", true, "bundled"],
  ])("lists no unreleased one %s", (_, builderOn, source) => {
    mocks.builderOn = builderOn;
    show(locked, source);

    expect(screen.queryByText("Hold the line")).toBeNull();
    expect(screen.getByText(/No scenarios are ready to play/)).toBeTruthy();
  });

  it("lists a Locked one to its author, with nothing to press", () => {
    show(locked);

    expect(screen.getByText("Hold the line")).toBeTruthy();
    expect(screen.getByText("Coming soon")).toBeTruthy();
    expect(screen.getByText("Game 1.0 · Some Map")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Play|Download/ })).toBeNull();
  });

  it("lists a Locked one with no game or map, without that line", () => {
    show({ ...locked, setup: { gameName: "", mapName: "", participants: [] } });

    expect(screen.getByText("Hold the line")).toBeTruthy();
    expect(screen.queryByText("·")).toBeNull();
  });

  it("leaves a Hidden one out", () => {
    show(hidden);

    expect(screen.queryByText("Hold the line")).toBeNull();
    expect(screen.getByText(/No scenarios are ready to play/)).toBeTruthy();
  });

  it.each([
    ["Locked", locked],
    ["Hidden", hidden],
  ])("says a %s one opened by address is not released", (_, document) => {
    mocks.openId = "s1";
    show(document);

    expect(mocks.notify).toHaveBeenCalledWith({
      title: "That scenario is not released yet.",
      level: "warning",
    });
    expect(mocks.open).not.toHaveBeenCalled();
  });

  it("says an imported one is not released, not that it is ready", () => {
    mocks.imported = hidden;
    show(hidden);
    fireEvent.click(screen.getByRole("button", { name: "Import" }));

    expect(mocks.notify).toHaveBeenCalledWith({
      title: "Hold the line was imported, but it is not released yet.",
      level: "warning",
    });
    expect(mocks.notify).toHaveBeenCalledTimes(1);
  });
});
