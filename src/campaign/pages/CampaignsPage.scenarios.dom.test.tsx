// @vitest-environment happy-dom
/**
 * Standalone scenarios on the Campaigns page (issue #6240): the shelf's last
 * card, the stage and the wall of maps, what an address opens, and what stops a
 * scenario from being played.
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
import { useSyncExternalStore } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Scenario, ScenarioObjective } from "../../scenario/model";
import type { LoadedScenario } from "../../scenario/storage";
import type { LoadedCampaign } from "../campaigns";
import type { CampaignMission } from "../model";
import { readProgressFile } from "../progress";

const h = vi.hoisted(() => ({
  campaigns: [] as unknown[],
  campaignsLoading: false,
  progress: {} as object,
  progressError: null as string | null,
  scenarios: [] as unknown[],
  scenariosLoading: false,
  scenariosError: null as string | null,
  builderOn: false,
  wins: {} as Record<string, string>,
  listeners: new Set<() => void>(),
  target: null as unknown,
  refreshTarget: vi.fn(async () => {}),
  scan: { data: null as unknown, error: null as string | null, run: vi.fn() },
  running: false,
  writeRoot: { loading: false, path: "/content" as string | undefined },
  newest: { version: "2025.06.12" } as { version: string } | null,
  ensureContent: vi.fn(),
  open: vi.fn(),
  notify: vi.fn(),
}));
vi.mock("../campaigns", () => ({
  useCampaigns: () => ({
    campaigns: h.campaigns,
    loading: h.campaignsLoading,
    error: null,
  }),
  useCampaignProgress: () => ({
    progress: readProgressFile(JSON.stringify(h.progress)),
    loading: false,
    error: h.progressError,
    update: async () => {},
  }),
}));
vi.mock("../../scenario/scenarios", () => ({
  useScenarios: () => ({
    scenarios: h.scenarios,
    loading: h.scenariosLoading,
    error: h.scenariosError,
  }),
}));
vi.mock("../../scenario/wins", () => ({
  useScenarioWins: () => ({
    wins: useSyncExternalStore(
      (onChange) => {
        h.listeners.add(onChange);
        return () => h.listeners.delete(onChange);
      },
      () => h.wins,
    ),
  }),
}));
vi.mock("../../scenario/useMapArt", () => ({
  useMapArt: (map?: string) => ({
    art: map && { from: "map", url: `${map}.png`, video: false },
    missingMap: undefined,
    onError: () => {},
  }),
  useMapShapes: (maps: string[]) => maps.map(() => 1),
}));
vi.mock("../run", () => ({ useCampaignLaunching: () => false }));
vi.mock("../../play/PlayProvider", () => ({
  usePlay: () => ({ running: h.running, starting: false }),
}));
vi.mock("../../play/LaunchContentProvider", () => ({
  useLaunchContent: () => ({ ensureContent: h.ensureContent }),
}));
vi.mock("../../downloads/config", () => ({
  useWriteRoot: () => h.writeRoot,
}));
vi.mock("../../downloads/engineInstall", () => ({
  fetchNewestRecoil: async () => ({ release: h.newest, platform: "test" }),
}));
vi.mock("../useCampaignArt", () => ({
  useCampaignArt: (loaded?: LoadedCampaign) =>
    loaded && { from: "cover", url: "cover.png", video: false },
}));
vi.mock("../../content/config", () => ({
  useUnitsyncMinimap: () => ({ url: null }),
  useUnitsyncScan: () => h.scan,
}));
vi.mock("../../play/config", () => ({
  usePreferredTarget: () => ({
    target: h.target,
    loading: false,
    refresh: h.refreshTarget,
  }),
}));
vi.mock("../../hub/imports", () => ({ useRecordHubImport: () => () => {} }));
vi.mock("../../general/display", () => ({ useReduceMotion: () => true }));
vi.mock("../../general/features", () => ({ useFeature: () => h.builderOn }));
vi.mock("../../profile/hidden", () => ({ isProfileHidden: () => false }));
vi.mock("../../notify/notify", () => ({ notify: h.notify }));
vi.mock("../../scenario/pages/components/ScenarioTestDrawer", () => ({
  ScenarioTestDrawer: () => null,
}));
vi.mock("@/components/GameIcon", () => ({ GameIcon: () => null }));
vi.mock("@picoframe/frame", async (importActual) => ({
  ...(await importActual<object>()),
  useDrawer: () => ({ open: h.open }),
}));

import CampaignsPage from "./CampaignsPage";

const GAME = "SplinterFaction 0.2.08";

function scenario(
  name: string,
  more: Partial<Scenario> & { game?: string; map?: string } = {},
  loaded: Partial<LoadedScenario> = {},
): LoadedScenario {
  const { game = GAME, map = "Tumult", ...rest } = more;
  return {
    source: "local",
    ...loaded,
    scenario: {
      id: name.toLowerCase(),
      name,
      description: `About ${name}`,
      objectives: [],
      setup: { gameName: game, mapName: map },
      ...rest,
    } as Scenario,
  };
}

function campaign(
  title: string,
  uses?: LoadedScenario,
  release?: CampaignMission["release"],
  game = GAME,
): LoadedCampaign {
  return {
    source: "local",
    campaign: {
      schemaVersion: 1,
      id: title.toLowerCase(),
      type: "ta",
      title,
      description: "",
      missions: [
        {
          id: "m1",
          title: "Landfall",
          briefing: "",
          objectives: [],
          snapshot: { gameName: game, mapName: "Tumult" },
          scenario: uses?.scenario,
          release,
          disabledUnits: [],
          skippable: false,
        } as unknown as CampaignMission,
      ],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  };
}

const objective = (
  id: string,
  more: Partial<ScenarioObjective> = {},
): ScenarioObjective => ({
  id,
  kind: "primary",
  text: `Do ${id}`,
  hidden: false,
  ...more,
});

function Address() {
  const { pathname, search } = useLocation();
  return <output data-testid="address">{pathname + search}</output>;
}

const page = (at: string) => (
  <MemoryRouter initialEntries={[at]}>
    <Address />
    <Routes>
      <Route path="/campaign" element={<CampaignsPage />} />
      <Route path="*" element={null} />
    </Routes>
  </MemoryRouter>
);

/** Renders, and lets the lookup of the newest engine finish. */
async function show(
  scenarios: LoadedScenario[],
  at = "/campaign",
  campaigns = [campaign("Beachhead")],
) {
  h.scenarios = scenarios;
  h.campaigns = campaigns;
  const view = render(page(at));
  await act(async () => {});
  return view;
}

const address = () => screen.getByTestId("address").textContent;
const title = () => screen.getByRole("heading", { level: 2 }).textContent;
const stage = () =>
  within(screen.getByRole("heading", { level: 2 }).closest("section") as never);
const shelf = () => screen.queryByRole("list", { name: "Campaigns" });
const cards = () =>
  within(shelf() as HTMLElement)
    .getAllByRole("button")
    .map((b) => b.getAttribute("aria-label"));
const card = () =>
  within(shelf() as HTMLElement).getByRole("button", {
    name: /^Standalone scenarios/,
  });
const wall = () => screen.getByRole("list", { name: "Standalone scenarios" });
const tiles = () =>
  within(wall())
    .getAllByRole("button")
    .map((b) => b.getAttribute("aria-label"));
const tile = (name: string | RegExp) =>
  within(wall()).getByRole("button", { name });
const button = (name: string | RegExp) => stage().getByRole("button", { name });
const focused = () => document.activeElement?.getAttribute("aria-label");
const press = (key: string, on: Element = document.activeElement as Element) =>
  fireEvent.keyDown(on, { key });
const scanOf = (games: string[], maps: string[]) => ({
  games: games.map((name) => ({ name })),
  maps: maps.map((name) => ({ name })),
});
const win = (id: string) =>
  act(() => {
    h.wins = { ...h.wins, [id]: "2026-02-01T00:00:00Z" };
    for (const listener of h.listeners) listener();
  });

beforeEach(() => {
  h.campaignsLoading = false;
  h.progress = {};
  h.progressError = null;
  h.scenariosLoading = false;
  h.scenariosError = null;
  h.builderOn = false;
  h.wins = {};
  h.target = { enginePath: "/e", dataDir: "/d" };
  h.scan = { data: scanOf([GAME], ["Tumult"]), error: null, run: vi.fn() };
  h.running = false;
  h.writeRoot = { loading: false, path: "/content" };
  h.newest = { version: "2025.06.12" };
  h.refreshTarget.mockClear();
  h.ensureContent.mockReset();
  h.open.mockReset();
  h.notify.mockReset();
});
afterEach(cleanup);

const three = () => [scenario("Alpha"), scenario("Bravo"), scenario("Charlie")];

describe("the card", () => {
  it("is last on the shelf, with how many are won", async () => {
    h.wins = { bravo: "2026-02-01T00:00:00Z" };
    await show(three());
    expect(cards()).toEqual([
      "Beachhead, Not started",
      "Standalone scenarios, 1 of 3 won",
    ]);
    expect(title()).toBe("Beachhead");
    expect(card().querySelectorAll("[data-testid=pile-map]")).toHaveLength(3);
  });

  it("is not there for a game with no scenarios", async () => {
    await show([scenario("Alpha", { game: "Metal Factions v2.58" })]);
    expect(cards()).toEqual(["Beachhead, Not started"]);
  });

  it("does not count an unreleased one", async () => {
    h.builderOn = true;
    await show([
      scenario("Alpha"),
      scenario("Bravo", { release: { status: "soon", players: "locked" } }),
    ]);
    expect(card().getAttribute("aria-label")).toBe(
      "Standalone scenarios, 0 of 1 won",
    );
  });

  it("opens the first scenario not won, and keeps the one on the stage", async () => {
    h.wins = { alpha: "2026-02-01T00:00:00Z" };
    await show(three());
    fireEvent.click(card());
    expect(title()).toBe("Bravo");
    expect(address()).toBe("/campaign?scenario=bravo");
    expect(card().getAttribute("aria-current")).toBe("true");

    fireEvent.click(tile("Charlie"));
    fireEvent.click(card());
    expect(title()).toBe("Charlie");
  });

  it("counts a win, and ticks its tile, while the page is open", async () => {
    await show(three(), "/campaign?scenario=alpha");
    expect(button("Play")).toBeTruthy();
    win("alpha");
    expect(title()).toBe("Alpha");
    expect(tiles()[0]).toBe("Alpha, Selected, Won");
    expect(card().getAttribute("aria-label")).toContain("1 of 3 won");
    expect(button("Play again")).toBeTruthy();
  });

  it("appears once the scenarios have loaded", async () => {
    h.scenariosLoading = true;
    const view = await show(three());
    expect(title()).toBe("Beachhead");
    expect(cards()).toEqual(["Beachhead, Not started"]);

    h.scenariosLoading = false;
    view.rerender(page("/campaign"));
    expect(cards()).toHaveLength(2);
  });
});

describe("the stage", () => {
  const at = "/campaign?scenario=alpha";

  it("shows the objectives, primary first, and never a hidden one", async () => {
    await show(
      [
        scenario("Alpha", {
          objectives: [
            objective("scout", { kind: "secondary" }),
            objective("ambush", { hidden: true }),
            objective("attack"),
          ],
        }),
      ],
      at,
    );
    expect(
      stage()
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["Do attack", "Do scout (optional)"]);
    expect(document.body.textContent).not.toContain("ambush");
    expect(stage().getByText("About Alpha")).toBeTruthy();
    expect(stage().getByText("Map: Tumult")).toBeTruthy();
  });

  it("has no Objectives heading with none to show", async () => {
    await show(
      [
        scenario("Alpha", {
          objectives: [objective("ambush", { hidden: true })],
        }),
      ],
      at,
    );
    expect(screen.queryByText("Objectives")).toBeNull();
    expect(document.body.textContent).not.toContain("ambush");
  });

  it("opens the play drawer", async () => {
    await show(three(), at);
    fireEvent.click(button("Play"));
    expect(h.open).toHaveBeenCalledTimes(1);
    expect(h.open.mock.calls[0][0].title).toBe("Play Alpha");
  });

  it("names the game that ships it", async () => {
    const origin = { gameName: GAME } as LoadedScenario["origin"];
    await show([scenario("Alpha", {}, { source: "game", origin })], at);
    expect(stage().getByText(`From ${GAME}`)).toBeTruthy();
  });

  it("has a badge and no button for an unreleased one", async () => {
    h.builderOn = true;
    await show(
      [scenario("Alpha", { release: { status: "soon", players: "locked" } })],
      at,
    );
    expect(stage().getByText("Coming soon")).toBeTruthy();
    expect(stage().queryByRole("button")).toBeNull();
  });
});

// Issue #6214: what is not for this reader to play has no tile.
describe("the wall", () => {
  const at = "/campaign?scenario=alpha";

  it.each([
    ["a player", false],
    ["its author", true],
  ])("has no tile for one a campaign uses, for %s", async (_, builderOn) => {
    h.builderOn = builderOn;
    const used = scenario("Bravo");
    await show([scenario("Alpha"), used], at, [campaign("Beachhead", used)]);
    expect(tiles()).toEqual(["Alpha, Selected"]);
  });

  it.each([
    ["with the builder off", false, "locked", "local"],
    ["that shipped with coilbox", true, "locked", "bundled"],
    ["that is Hidden", true, "hidden", "local"],
  ] as const)(
    "has no tile for an unreleased one %s",
    async (_, builderOn, players, source) => {
      h.builderOn = builderOn;
      const release = { status: "soon", players } as const;
      await show(
        [scenario("Alpha"), scenario("Bravo", { release }, { source })],
        at,
      );
      expect(tiles()).toEqual(["Alpha, Selected"]);
    },
  );
});

describe("a scenario that cannot be played", () => {
  const at = "/campaign?scenario=alpha";
  const asked = () =>
    h.ensureContent.mock.calls[0][0].requirements.map(
      (r: { kind: string; label: string }) => [r.kind, r.label],
    );

  it.each([
    ["game", [], ["Tumult"], "Download game", [["game", GAME]]],
    ["map", [GAME], [], "Download map", [["map", "Tumult"]]],
    [
      "game and map",
      [],
      [],
      "Download game and map",
      [
        ["game", GAME],
        ["map", "Tumult"],
      ],
    ],
  ])("offers the %s", async (_, games, maps, label, requirements) => {
    h.scan.data = scanOf(games, maps);
    h.ensureContent.mockResolvedValue({ ready: false });
    await show([scenario("Alpha")], at);

    expect(tiles()).toEqual(["Alpha, Selected, Needs a download"]);
    expect(stage().getAllByRole("button")).toHaveLength(1);
    await act(async () => {
      fireEvent.click(button(label));
    });
    expect(asked()).toEqual(requirements);
    expect(h.open).not.toHaveBeenCalled();
  });

  it("offers an engine when none is installed", async () => {
    h.target = null;
    h.scan.data = null;
    h.ensureContent.mockResolvedValue({ ready: false });
    await show([scenario("Alpha")], at);

    expect(stage().getByText(/^No engine is installed/)).toBeTruthy();
    await act(async () => {
      fireEvent.click(button("Download engine"));
    });
    expect(asked()).toEqual([["engine", "2025.06.12"]]);
  });

  it.each([
    ["reads the engines and the scan again after a download", true],
    ["reads neither after a cancelled one", false],
  ])("%s", async (_, ready) => {
    h.scan.data = scanOf([], ["Tumult"]);
    h.ensureContent.mockResolvedValue({ ready });
    await show([scenario("Alpha")], at);
    await act(async () => {
      fireEvent.click(button("Download game"));
    });
    expect(h.ensureContent).toHaveBeenCalledTimes(1);
    expect(h.refreshTarget).toHaveBeenCalledTimes(ready ? 1 : 0);
    expect(h.scan.run.mock.calls).toEqual(ready ? [[true]] : []);
  });

  it("marks the tile also when there is no engine to offer", async () => {
    h.target = null;
    h.scan.data = null;
    h.newest = null;
    await show([scenario("Alpha")], at);

    expect(tiles()).toEqual(["Alpha, Selected, Needs a download"]);
    expect(button("Play").getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(button("Play"));
    expect(h.open).not.toHaveBeenCalled();
  });

  it.each([
    [
      "a game is running",
      () => {
        h.running = true;
      },
      "A game is already running.",
    ],
    [
      "the scan failed",
      () => {
        h.scan = { ...h.scan, data: null, error: "Init failed" };
      },
      "The content scan failed: Init failed",
    ],
  ])("says so when %s, and marks no tile", async (_, set, reason) => {
    set();
    await show([scenario("Alpha")], at);
    expect(stage().getByText(reason)).toBeTruthy();
    expect(button("Play").getAttribute("aria-disabled")).toBe("true");
    expect(tiles()).toEqual(["Alpha, Selected"]);
  });

  it("keeps focus on the button through the download and on to Play", async () => {
    h.scan.data = scanOf([GAME], []);
    let finish = (_: object) => {};
    h.ensureContent.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    h.scan.run.mockImplementation(async () => {
      h.scan = { ...h.scan, data: scanOf([GAME], ["Tumult"]) };
    });
    await show([scenario("Alpha")], at);
    const download = button("Download map");
    download.focus();
    fireEvent.click(download);
    expect(button("Download map").getAttribute("aria-disabled")).toBe("true");
    expect(button("Download map").hasAttribute("disabled")).toBe(false);

    await act(async () => finish({ ready: true }));
    await waitFor(() => expect(button("Play")).toBe(download));
    expect(document.activeElement).toBe(download);
  });

  it.each([
    ["the button", () => button("Download map").focus()],
    ["a tile", () => tile(/^Alpha/).focus()],
  ])("gives focus back to %s when the drawer closes", async (_, focus) => {
    h.scan.data = scanOf([GAME], []);
    let cancel = () => {};
    h.ensureContent.mockReturnValue(
      new Promise((resolve) => {
        cancel = () => resolve({ ready: false });
      }),
    );
    await show([scenario("Alpha")], at);
    focus();
    const from = document.activeElement as HTMLElement;
    fireEvent.click(button("Download map"));
    // As the drawer leaves it, taking focus and then going away.
    from.blur();
    await act(async () => cancel());
    expect(document.activeElement).toBe(from);
  });
});

describe("the keys", () => {
  it("reach the card with Right and leave it with Left", async () => {
    await show(three());
    press("ArrowRight", document.body);
    expect(title()).toBe("Alpha");
    expect(document.activeElement).toBe(card());
    press("ArrowRight");
    expect(title()).toBe("Alpha");
    press("ArrowLeft");
    expect(title()).toBe("Beachhead");
    expect(focused()).toMatch(/^Beachhead/);
  });

  it("play with Enter from the card, from a tile and from nothing", async () => {
    await show(three());
    press("ArrowRight", document.body);
    press("Enter");
    expect(h.open).toHaveBeenCalledTimes(1);

    fireEvent.click(tile("Bravo"));
    press("Enter");
    expect(h.open.mock.calls[1][0].title).toBe("Play Bravo");
    press("Enter", document.body);
    expect(h.open).toHaveBeenCalledTimes(3);
  });

  it("move along the wall from a tile, and not along the shelf", async () => {
    await show(three(), "/campaign?scenario=alpha");
    tile(/^Alpha/).focus();
    press("ArrowRight");
    expect(title()).toBe("Bravo");
    expect(focused()).toBe("Bravo, Selected");
    press("ArrowLeft");
    press("ArrowLeft");
    expect(title()).toBe("Alpha");
  });

  it("move along the wall when there is no shelf", async () => {
    await show(three(), "/campaign", []);
    press("ArrowRight", document.body);
    expect(title()).toBe("Bravo");
    expect(focused()).toBe("Bravo, Selected");
  });
});

describe("the address", () => {
  it("opens the scenario it names, in place of a campaign", async () => {
    await show(three(), "/campaign?selected=beachhead&scenario=bravo&hub=x");
    expect(title()).toBe("Bravo");
    expect(h.notify).not.toHaveBeenCalled();

    fireEvent.click(tile("Charlie"));
    expect(address()).toBe("/campaign?hub=x&scenario=charlie");
  });

  it("waits for the scenarios when it names one", async () => {
    h.scenariosLoading = true;
    const at = "/campaign?scenario=bravo";
    const view = await show(three(), at);
    expect(screen.queryByRole("heading", { level: 2 })).toBeNull();
    expect(h.notify).not.toHaveBeenCalled();

    h.scenariosLoading = false;
    view.rerender(page(at));
    expect(title()).toBe("Bravo");
  });

  it("opens the campaign that uses the scenario, and says so", async () => {
    const used = scenario("Alpha");
    await show([used, scenario("Bravo")], "/campaign?scenario=alpha", [
      campaign("Beachhead"),
      campaign("Last Light", used),
    ]);
    expect(title()).toBe("Last Light");
    expect(address()).toBe("/campaign?selected=last+light");
    expect(h.notify.mock.calls).toEqual([
      [
        {
          title: "Alpha is part of Last Light, so it is played there.",
          level: "warning",
        },
      ],
    ]);
  });

  it("does not name one whose mission is hidden", async () => {
    const used = scenario("Alpha");
    await show([used], "/campaign?scenario=alpha", [
      campaign("Last Light", used, { status: "draft", players: "hidden" }),
    ]);
    expect(h.notify.mock.calls[0][0].title).toBe(
      "That scenario is not released yet.",
    );
  });

  const soon = { status: "soon", players: "locked" } as const;
  it.each([
    [
      "missing",
      "gone",
      "That scenario isn't here any more. It may have been deleted.",
    ],
    ["unreleased", "bravo", "That scenario is not released yet."],
    [
      "unfinished",
      "charlie",
      "That scenario names no game and map, so there is nothing to play yet.",
    ],
  ])("warns once about a %s one, then opens as usual", async (_, id, said) => {
    const all = [
      scenario("Alpha"),
      scenario("Bravo", { release: soon }),
      scenario("Charlie", { map: "" }),
    ];
    const view = await show(all, `/campaign?scenario=${id}`);
    view.rerender(page("/campaign"));
    expect(h.notify.mock.calls).toEqual([[{ title: said, level: "warning" }]]);
    expect(title()).toBe("Beachhead");
    expect(address()).toBe("/campaign?selected=beachhead");
  });

  it("warns when there is nothing else on the page", async () => {
    await show([], "/campaign?scenario=gone", []);
    expect(h.notify).toHaveBeenCalledTimes(1);
    expect(screen.getByText("No campaigns yet.")).toBeTruthy();
  });

  it("falls back to the campaign it names as well", async () => {
    await show([], "/campaign?selected=last&scenario=gone", [
      campaign("Beachhead"),
      campaign("Last"),
    ]);
    expect(title()).toBe("Last");
  });

  it("opens an author's own Locked one with no warning", async () => {
    h.builderOn = true;
    await show(
      [scenario("Alpha"), scenario("Bravo", { release: soon, map: "" })],
      "/campaign?scenario=bravo",
    );
    expect(title()).toBe("Bravo");
    expect(h.notify).not.toHaveBeenCalled();
  });
});

describe("a game with only scenarios", () => {
  it("has a wall and no shelf, and opens from the switcher", async () => {
    await show([
      scenario("Alpha"),
      scenario("Bravo", { game: "Metal Factions v2.58" }),
    ]);
    const games = within(screen.getByRole("group", { name: "Games" }));
    fireEvent.click(games.getByRole("button", { name: "Metal Factions" }));
    expect(title()).toBe("Bravo");
    expect(shelf()).toBeNull();
    expect(tiles()).toEqual(["Bravo, Selected, Needs a download"]);
  });

  it("opens on the first scenario not won, and stays there when it is", async () => {
    h.wins = { alpha: "2026-02-01T00:00:00Z" };
    await show(three(), "/campaign", []);
    expect(title()).toBe("Bravo");
    win("bravo");
    expect(title()).toBe("Bravo");
  });

  it("is waited for", async () => {
    h.scenariosLoading = true;
    const view = await show(three(), "/campaign", []);
    expect(screen.queryByText("No campaigns yet.")).toBeNull();
    h.scenariosLoading = false;
    view.rerender(page("/campaign"));
    expect(title()).toBe("Alpha");
  });
});

describe("a file that cannot be read", () => {
  it("leaves the scenarios when it is the campaign progress", async () => {
    h.progressError = "progress.json is not valid JSON";
    await show(three(), "/campaign?selected=beachhead");
    expect(screen.getByRole("alert").textContent).toContain(
      "progress.json is not valid JSON",
    );
    expect(title()).toBe("Alpha");
    expect(shelf()).toBeNull();
    // Still there for when the file has been repaired.
    expect(address()).toBe("/campaign?selected=beachhead");

    win("alpha");
    expect(title()).toBe("Alpha");
    fireEvent.click(tile("Bravo"));
    expect(title()).toBe("Bravo");
  });

  it("shows above the campaigns when it is the scenarios", async () => {
    h.scenariosLoading = true;
    h.scenariosError = "no such folder";
    await show([], "/campaign?scenario=alpha");
    expect(screen.getByRole("alert").textContent).toContain("no such folder");
    expect(title()).toBe("Beachhead");
    expect(h.notify).not.toHaveBeenCalled();
  });
});
