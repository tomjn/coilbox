// @vitest-environment happy-dom
/**
 * The Mission runtime section shows open on the game page, with no heading to
 * expand (issue #5749), and a packaged game shows the install button disabled
 * with the reason beside it. Everything scenarioRuntimeStatus and useScenarios
 * would otherwise reach for is stubbed, since this is about what shows rather
 * than any install flow.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GameItem } from "../../bindings";

vi.mock("@/scenario/bindings", () => ({
  scenarioListMissions: () => Promise.resolve({ missions: [] }),
  scenarioGameMissions: () => Promise.resolve({ missions: [], stamp: null }),
  scenarioRuntimeStatus: () =>
    Promise.resolve({
      installed: null,
      installedError: null,
      available: null,
      extensions: null,
      duplicates: [],
    }),
  scenarioRuntimeInstall: () => Promise.reject(new Error("not used")),
  scenarioRuntimeConsolidate: () => Promise.reject(new Error("not used")),
}));

vi.mock("@/scenario/scenarios", () => ({
  useScenarios: () => ({ scenarios: [], loading: false, error: null }),
}));

const { MissionRuntimeSection } = await import("./MissionRuntimeSection");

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
