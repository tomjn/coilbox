// @vitest-environment happy-dom
/**
 * The Mission runtime section shows open on the game page, with no heading to
 * expand (issue #5749), and a packaged game shows the install button disabled
 * with the reason beside it. Everything scenarioRuntimeStatus and useScenarios
 * would otherwise reach for is stubbed, since this is about what shows rather
 * than any install flow.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GameItem } from "../../bindings";

const mocks = vi.hoisted(() => ({
  shipped: [] as { folder: string }[],
  scenarios: [] as unknown[],
  status: {} as Record<string, unknown>,
  install: vi.fn(),
  consolidate: vi.fn(),
  notify: vi.fn(),
}));

vi.mock("@/scenario/bindings", () => ({
  scenarioListMissions: () => Promise.resolve({ missions: [] }),
  scenarioGameMissions: () =>
    Promise.resolve({ missions: mocks.shipped, stamp: null }),
  scenarioRuntimeStatus: () =>
    Promise.resolve({
      installed: null,
      installedError: null,
      available: null,
      extensions: null,
      duplicates: [],
      ...mocks.status,
    }),
  scenarioRuntimeInstall: mocks.install,
  scenarioRuntimeConsolidate: mocks.consolidate,
}));

vi.mock("@/notify/notify", () => ({ notify: mocks.notify }));

vi.mock("@/scenario/scenarios", () => ({
  useScenarios: () => ({
    scenarios: mocks.scenarios,
    loading: false,
    error: null,
  }),
}));

const { MissionRuntimeSection } = await import("./MissionRuntimeSection");

beforeEach(() => {
  mocks.status = {};
  mocks.install.mockReset();
  mocks.consolidate.mockReset();
  mocks.notify.mockReset();
  mocks.shipped = [];
  mocks.scenarios = [];
});
afterEach(cleanup);

const GAME: GameItem = {
  name: "Test Game",
  primaryArchive: { name: "testgame.sdd", path: "/data/games/testgame.sdd" },
  dependencyArchives: [],
  info: {},
};

// This build of coilbox ships no runtime in the test environment, so
// scenarioRuntimeStatus resolves `available: null`, and that is the sentence
// `summary()` gives back for it - a stable string to assert on regardless of
// install state.
const BODY_TEXT = "This build of coilbox has no mission runtime to install.";

const PACKAGED: GameItem = {
  ...GAME,
  primaryArchive: { name: "testgame.sd7", path: "/data/games/testgame.sd7" },
};

describe("MissionRuntimeSection", () => {
  it("shows its body under a plain heading, with nothing to expand", async () => {
    render(<MissionRuntimeSection game={GAME} />);

    expect(await screen.findByText(BODY_TEXT)).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Mission runtime" }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: /Mission runtime/ }),
    ).toBeNull();
  });

  it("lists a Hidden shipped mission by folder, not by name (issue #6214)", async () => {
    const shipped = (folder: string, name: string, players: string) => ({
      scenario: { id: folder, name, release: { status: "draft", players } },
      origin: { archivePath: GAME.primaryArchive.path, folder },
    });
    mocks.shipped = [{ folder: "one" }, { folder: "two" }];
    mocks.scenarios = [
      shipped("one", "The secret", "hidden"),
      shipped("two", "The teaser", "locked"),
    ];
    render(<MissionRuntimeSection game={GAME} />);

    fireEvent.click(await screen.findByText("This game ships 2 missions"));

    expect(screen.getByText("The teaser")).toBeTruthy();
    expect(screen.getByText("one")).toBeTruthy();
    expect(screen.queryByText("The secret")).toBeNull();
  });

  it("shows a packaged game the install button, disabled, with why beside it", async () => {
    render(<MissionRuntimeSection game={PACKAGED} />);

    const button = await screen.findByRole("button", {
      name: "Install the mission runtime",
    });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    const note = document.getElementById(
      button.getAttribute("aria-describedby") ?? "",
    );
    expect(note?.textContent).toContain("is a packaged archive");
  });
});

describe("the notification after a change to the runtime's files", () => {
  const marker = { version: 1, irFormat: 1, conditions: [], actions: [] };

  it("counts one duplicate file in the singular after a merge", async () => {
    const file = "luarules/gadgets/mission.lua";
    mocks.status = { duplicates: [file] };
    mocks.consolidate.mockResolvedValue({ files: [file], applied: true });
    render(<MissionRuntimeSection game={GAME} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Merge the runtime folders" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Merge" }));
    await waitFor(() =>
      expect(mocks.notify).toHaveBeenCalledWith({
        title: "Merged the runtime folders, 1 duplicate file removed.",
        level: "success",
      }),
    );
  });

  it("counts one file in the singular after an install", async () => {
    mocks.status = { available: marker };
    mocks.install.mockResolvedValue({ installed: marker, files: ["a.lua"] });
    render(<MissionRuntimeSection game={GAME} />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Install the mission runtime",
      }),
    );
    await waitFor(() =>
      expect(mocks.notify).toHaveBeenCalledWith({
        title: "Mission runtime version 1 installed, 1 file.",
        level: "success",
      }),
    );
  });
});
