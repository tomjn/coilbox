// @vitest-environment happy-dom
/**
 * What a campaign row does when it is clicked, and what it still offers when it
 * is not (issue #2188).
 *
 * The row became a link and the buttons became a menu, which is three ways to
 * lose an action: a menu a keyboard cannot open, a menu trigger nobody can see
 * until they hover it (issue #2203), and a bundled campaign offered an Edit it
 * must never have. All three are pinned here, against the real menu rather than
 * a stand-in for it.
 *
 * What the row says about the campaign is at the foot of the file (issue #2187).
 */

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The drawer is the app shell's, so it is stubbed down to what opened in it.
// The delete confirmation lands here.
const opened: { title: string; content: React.ReactNode }[] = [];
vi.mock("@picoframe/frame", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
  useDrawer: () => ({
    open: (o: { title: string; content: React.ReactNode }) => opened.push(o),
    close: () => {},
    isOpen: false,
  }),
}));

// Stored campaigns come off disk through the plugin. What is under test is the
// row built from them, not the read.
const {
  useCampaigns,
  campaignDelete,
  campaignExport,
  campaignImport,
  campaignSave,
  campaignImageRead,
} = vi.hoisted(() => ({
  useCampaigns: vi.fn(),
  campaignDelete: vi.fn(async (_args: { id: string }) => ({})),
  campaignExport: vi.fn(async (_args: { json: string; dest: string }) => ({})),
  campaignImport: vi.fn(async (_args: { src: string }) => ({ json: "" })),
  campaignSave: vi.fn(async (_args: { id: string; json: string }) => ({})),
  campaignImageRead: vi.fn(async () => ({ dataUrl: "data:image/png;base64," })),
}));
// What an import asks the install gate for, answered as all installed.
const { resolving } = vi.hoisted(() => ({
  resolving: { requirements: [] as { label: string }[] },
}));
vi.mock("../../content/useResolveContent", () => ({
  useResolveContent: (requirements: { label: string }[]) => {
    resolving.requirements = requirements;
    return { resolved: true, loading: false, missing: [] };
  },
}));
// The list an import reads back before it asks anything, and the progress it
// copies. `update` applies the change the way the real store does.
const { listed, progressNow, updateProgress, moveCampaign, game } = vi.hoisted(
  () => ({
    listed: { current: [] as unknown[] },
    progressNow: {
      current: { schemaVersion: 2, campaigns: {}, finished: {} } as unknown,
    },
    updateProgress: vi.fn(async (_change: (file: unknown) => unknown) => {}),
    moveCampaign: vi.fn((_from: string, _to: string) => {}),
    game: {
      running: false,
      starting: false,
      launching: false,
      listeners: new Set<() => void>(),
      subscribe(listener: () => void) {
        game.listeners.add(listener);
        return () => game.listeners.delete(listener);
      },
      /** A launch starting on the campaign, which the hook hears of. */
      launch() {
        game.launching = true;
        for (const listener of game.listeners) listener();
      },
    },
  }),
);
vi.mock("../campaigns", () => ({
  useCampaigns,
  // The list as the plugin would hold it: what the test started with, plus
  // what was saved since, less what was deleted.
  refreshCampaigns: async () => {
    const stored = new Map<string, unknown>();
    for (const l of listed.current as { campaign: { id: string } }[]) {
      stored.set(l.campaign.id, l);
    }
    for (const [{ id, json }] of campaignSave.mock.calls) {
      stored.set(id, { source: "local", campaign: JSON.parse(json) });
    }
    for (const [{ id }] of campaignDelete.mock.calls) stored.delete(id);
    return [...stored.values()];
  },
  useCampaignProgress: () => ({
    progress: progressNow.current,
    update: updateProgress,
  }),
}));
vi.mock("../../content/replayUserState", () => ({
  useReplayUserState: () => ({ moveCampaign }),
}));
vi.mock("../../play/PlayProvider", () => ({
  usePlay: () => ({ running: game.running, starting: game.starting }),
}));
vi.mock("../run", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useCampaignLaunching: () =>
      useSyncExternalStore(game.subscribe, () => game.launching),
    campaignHasLaunch: () => game.launching,
  };
});
// What an import says once the page it started on has gone.
const { notify } = vi.hoisted(() => ({ notify: vi.fn() }));
vi.mock("@/notify/notify", () => ({ notify }));
vi.mock("../bindings", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("../bindings")),
  campaignDelete,
  campaignExport,
  campaignImport,
  campaignSave,
  campaignImageRead,
}));

// Duplicating a bundled campaign puts its dialogue clips in the media store
// first, which reads the campaign list off disk. Not what is under test here.
vi.mock("../scenarioMedia", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("../scenarioMedia")),
  ensureCampaignScenarioMedia: vi.fn(async () => {}),
}));

// Export picks its destination with the OS file dialog.
const { save, open } = vi.hoisted(() => ({
  save: vi.fn(async () => "/tmp/Beachhead.json"),
  open: vi.fn(async () => ""),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save, open }));

const { preferredTarget, legoScratchRemove } = vi.hoisted(() => ({
  preferredTarget: {
    current: {} as { target?: { enginePath: string; dataDir: string } },
  },
  legoScratchRemove: vi.fn(async () => ({ removed: true })),
}));
vi.mock("../../play/config", () => ({
  usePreferredTarget: () => preferredTarget.current,
}));
vi.mock("../../lego/bindings", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("../../lego/bindings")),
  legoScratchRemove,
}));
// The rendered minimaps a row falls back to when a campaign has no emblem. The
// real batch comes off the unitsync worker, so the tests put maps in here
// directly and every row reads the same map the app would have handed it.
const { thumbs } = vi.hoisted(() => ({
  thumbs: new Map<string, { url: string; width: number; height: number }>(),
}));
vi.mock("../../content/config", () => ({
  useUnitsyncScan: () => ({}),
  useUnitsyncThumbnails: () => ({ thumbs, loading: false }),
}));
// The emblem resolves its image through the plugin, and bears on nothing here.
vi.mock("./components/CampaignImage", () => ({
  CampaignIconBox: () => <div data-testid="icon" />,
}));

// The hand-made map library, which a campaign's carried map goes through.
const maps = vi.hoisted(() => ({
  carriedMapFiles: vi.fn(),
  importHandmadeMapFiles: vi.fn(),
  listHandmadeMaps: vi.fn(),
  loadHandmadeMap: vi.fn(),
  removeHandmadeMap: vi.fn(async (_id: string) => {}),
}));
vi.mock("../../conquest/handmade/library", async () => ({
  ...(await vi.importActual<Record<string, unknown>>(
    "../../conquest/handmade/library",
  )),
  ...maps,
}));
vi.mock("../../conquest/handmade/useHandmadeMaps", async () => ({
  ...(await vi.importActual<Record<string, unknown>>(
    "../../conquest/handmade/useHandmadeMaps",
  )),
  refreshHandmadeMaps: vi.fn(async () => {}),
}));

import type { LoadedCampaign } from "../campaigns";
import type { Campaign, CampaignMission } from "../model";
import { parseCampaignExport, wrapCampaignForExport } from "../transfer";
import CampaignBuilderPage from "./CampaignBuilderPage";

function campaignNamed(
  id: string,
  title: string,
  extra: Partial<Campaign> = {},
): Campaign {
  return {
    schemaVersion: 1,
    id,
    type: "ta",
    title,
    description: "",
    missions: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...extra,
  };
}

/** A mission carrying only the snapshot fields a row reads. */
function mission(gameName: string, mapName: string): CampaignMission {
  return {
    id: `${gameName}-${mapName}`,
    title: "M",
    briefing: "",
    objectives: [],
    snapshot: { gameName, mapName } as CampaignMission["snapshot"],
    disabledUnits: [],
    skippable: false,
  };
}

/** An ISO stamp the row will read back as a relative time. */
const hoursAgo = (h: number) =>
  new Date(Date.now() - h * 60 * 60 * 1000).toISOString();

const local: LoadedCampaign = {
  campaign: campaignNamed("beachhead", "Beachhead"),
  source: "local",
};

const bundled: LoadedCampaign = {
  campaign: campaignNamed("tutorial", "Tutorial"),
  source: "bundled",
};

/** Takes the player off the page, as the mouse's back button does. */
function Leaver() {
  const navigate = useNavigate();
  return (
    <button
      type="button"
      aria-hidden="true"
      tabIndex={-1}
      data-testid="leave"
      onClick={() => navigate("/elsewhere")}
    />
  );
}

function show(campaigns: LoadedCampaign[]) {
  useCampaigns.mockReturnValue({
    campaigns,
    loading: false,
    error: null,
    refresh: async () => {},
  });
  return render(
    <MemoryRouter initialEntries={["/campaign-builder"]}>
      <Leaver />
      <Routes>
        <Route path="/campaign-builder" element={<CampaignBuilderPage />} />
        <Route
          path="/campaign-builder/:id"
          element={<p>Editing this campaign</p>}
        />
        <Route path="/elsewhere" element={<p>Somewhere else</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

/** Open a row's menu the way a keyboard does, and hand back its items. */
function openMenuByKeyboard(name: string) {
  const trigger = screen.getByRole("button", { name: `Actions for ${name}` });
  trigger.focus();
  expect(document.activeElement).toBe(trigger);
  fireEvent.keyDown(trigger, { key: "Enter" });
  return screen.getAllByRole("menuitem").map((item) => item.textContent);
}

beforeEach(() => {
  maps.carriedMapFiles.mockResolvedValue({ ok: false, reason: "not-imported" });
  maps.listHandmadeMaps.mockResolvedValue({ maps: [] });
  updateProgress.mockImplementation(async (change) => {
    progressNow.current = change(progressNow.current);
  });
});

afterEach(() => {
  cleanup();
  opened.length = 0;
  thumbs.clear();
  vi.clearAllMocks();
  listed.current = [];
  progressNow.current = { schemaVersion: 2, campaigns: {}, finished: {} };
  game.running = false;
  game.starting = false;
  game.launching = false;
});

describe("a campaign row", () => {
  it("opens the campaign when the row itself is clicked", () => {
    show([local]);

    fireEvent.click(screen.getByRole("link", { name: /Beachhead/ }));

    expect(screen.getByText("Editing this campaign")).toBeTruthy();
  });

  it("reaches Edit, Duplicate, Export and Delete from the keyboard alone", () => {
    show([local]);

    expect(openMenuByKeyboard("Beachhead")).toEqual([
      expect.stringContaining("Edit"),
      expect.stringContaining("Duplicate"),
      expect.stringContaining("Export"),
      expect.stringContaining("Delete"),
    ]);
  });

  it("edits from the menu without a mouse", () => {
    show([local]);
    openMenuByKeyboard("Beachhead");

    fireEvent.keyDown(screen.getByRole("menuitem", { name: /Edit/ }), {
      key: "Enter",
    });

    expect(screen.getByText("Editing this campaign")).toBeTruthy();
  });

  it("exports from the menu without a mouse", async () => {
    show([local]);
    openMenuByKeyboard("Beachhead");

    fireEvent.keyDown(screen.getByRole("menuitem", { name: /Export/ }), {
      key: "Enter",
    });

    await vi.waitFor(() =>
      expect(campaignExport).toHaveBeenCalledWith(
        expect.objectContaining({ dest: "/tmp/Beachhead.json" }),
      ),
    );
  });

  it("asks before deleting, and deletes when the drawer says so", async () => {
    show([local]);
    openMenuByKeyboard("Beachhead");

    fireEvent.keyDown(screen.getByRole("menuitem", { name: /Delete/ }), {
      key: "Enter",
    });
    expect(opened.map((o) => o.title)).toEqual(["Delete Beachhead"]);

    // The drawer's content is the shell's to render, so it is rendered here.
    cleanup();
    render(opened[0].content);
    fireEvent.click(screen.getByRole("button", { name: /Delete/ }));

    await vi.waitFor(() =>
      expect(campaignDelete).toHaveBeenCalledWith({ id: "beachhead" }),
    );
  });

  // Issue #4543: a campaign with units from the builder leaves a generated game
  // folder in the content root, which goes with the campaign.
  it("removes the campaign's generated units game when it deletes the campaign", async () => {
    preferredTarget.current = {
      target: { enginePath: "/engine", dataDir: "/data" },
    };
    try {
      show([local]);
      openMenuByKeyboard("Beachhead");
      fireEvent.keyDown(screen.getByRole("menuitem", { name: /Delete/ }), {
        key: "Enter",
      });
      cleanup();
      render(opened[0].content);
      fireEvent.click(screen.getByRole("button", { name: /Delete/ }));

      await vi.waitFor(() =>
        expect(campaignDelete).toHaveBeenCalledWith({ id: "beachhead" }),
      );
      expect(legoScratchRemove).toHaveBeenCalledWith({
        dataDir: "/data",
        folder: "coilbox-lego-campaign-beachhead.sdd",
      });
    } finally {
      preferredTarget.current = {};
    }
  });

  // Issue #2203: the scenario list's version of this faded the trigger in on
  // hover, which leaves nothing to aim at on a touch screen and nothing to
  // notice at rest. Emphasis may change on hover. Existence may not.
  it("shows its menu trigger before anything is hovered", () => {
    show([local]);

    const trigger = screen.getByRole("button", {
      name: "Actions for Beachhead",
    });

    expect(trigger.className).not.toMatch(/(^|\s|:)opacity-0(\s|$)/);
    expect(trigger.className).toMatch(/group-hover:opacity-100/);
  });
});

// Issue #2191: the whole menu hung off `!bundled`, so a bundled campaign had no
// way out of the app at all while a bundled scenario kept its Share.
describe("a bundled campaign's row", () => {
  it("offers Duplicate and Export, and nothing it cannot do", () => {
    show([bundled]);

    expect(openMenuByKeyboard("Tutorial")).toEqual([
      expect.stringContaining("Duplicate"),
      expect.stringContaining("Export"),
    ]);
  });

  it("exports from the menu without a mouse", async () => {
    show([bundled]);
    openMenuByKeyboard("Tutorial");

    fireEvent.keyDown(screen.getByRole("menuitem", { name: /Export/ }), {
      key: "Enter",
    });

    await vi.waitFor(() =>
      expect(campaignExport).toHaveBeenCalledWith(
        expect.objectContaining({ dest: "/tmp/Beachhead.json" }),
      ),
    );
  });

  // `campaign_delete` only ever removes a document from the app's own campaign
  // folder, and treats a missing file as a success. Offering Delete here would
  // report that a bundled campaign had gone and leave it in the list.
  it("cannot reach a delete from its menu", () => {
    show([bundled]);
    openMenuByKeyboard("Tutorial");

    expect(screen.queryByRole("menuitem", { name: /Delete/ })).toBeNull();
    expect(opened).toEqual([]);
    expect(campaignDelete).not.toHaveBeenCalled();
  });

  it("still opens on a row click, which explains itself", () => {
    show([bundled]);

    expect(
      screen.getByRole("link", { name: /Tutorial/ }).getAttribute("href"),
    ).toBe("/campaign-builder/tutorial");
  });
});

/**
 * Duplicate (issue #2189). Every field that decides whether a campaign is
 * playable comes from a preset on this machine, so coilbox cannot ship a starter
 * template that is not a Draft on arrival. A campaign this install already has is
 * the only starter there is, and this is how an author takes one.
 *
 * What a copy carries is `duplicate.test.ts`. What is pinned here is that the
 * action is on the row, that it writes the copy, and that it lands the author in
 * the editor on it.
 */
describe("duplicating a campaign", () => {
  /** Take Duplicate from a row's menu, keyboard only, and hand back the saved
   *  document. */
  async function duplicateFromMenu(name: string): Promise<Campaign> {
    openMenuByKeyboard(name);
    fireEvent.keyDown(screen.getByRole("menuitem", { name: /Duplicate/ }), {
      key: "Enter",
    });
    await vi.waitFor(() => expect(campaignSave).toHaveBeenCalled());
    const [{ id, json }] = campaignSave.mock.calls[0] as unknown as [
      { id: string; json: string },
    ];
    const saved = JSON.parse(json) as Campaign;
    expect(saved.id).toBe(id);
    return saved;
  }

  it("writes a copy under a new id and opens the editor on it", async () => {
    show([local]);

    const saved = await duplicateFromMenu("Beachhead");

    expect(saved.id).not.toBe("beachhead");
    expect(saved.title).toBe("Copy of Beachhead");
    await vi.waitFor(() =>
      expect(screen.getByText("Editing this campaign")).toBeTruthy(),
    );
  });

  // Comparing two variants is a reason to duplicate at all, and two rows with
  // one title cannot be told apart in a list that shows the title.
  it("counts up when the copy's name is already on the list", async () => {
    show([
      local,
      {
        campaign: campaignNamed("copy1", "Copy of Beachhead"),
        source: "local",
      },
    ]);

    expect((await duplicateFromMenu("Beachhead")).title).toBe(
      "Copy of Beachhead (2)",
    );
  });

  // Issue #2224 wants a one-step way to make a bundled campaign editable, which
  // today is an export, a save dialog, an import and a resolve gate. A copy is
  // written to the app's own campaign folder, so it is local and editable
  // wherever it came from.
  it("makes a local campaign out of a bundled one", async () => {
    show([bundled]);

    const saved = await duplicateFromMenu("Tutorial");

    expect(saved.id).not.toBe("tutorial");
    expect(saved.title).toBe("Copy of Tutorial");
    await vi.waitFor(() =>
      expect(screen.getByText("Editing this campaign")).toBeTruthy(),
    );
  });

  // A copy that lost a picture stays on the list, because the banner saying so
  // is on the list. Opening the editor would put it behind the page nobody is
  // looking at any more.
  it("says what it could not copy, and stays put when something went", async () => {
    campaignImageRead.mockRejectedValue(new Error("no such file"));
    show([
      {
        campaign: campaignNamed("beachhead", "Beachhead", {
          icon: { kind: "file", file: "lost-emblem.png" },
        }),
        source: "local",
      },
    ]);

    await duplicateFromMenu("Beachhead");

    expect(
      screen.getByText(/1 media file could not be read and was left out/),
    ).toBeTruthy();
    expect(screen.queryByText("Editing this campaign")).toBeNull();
  });
});

/**
 * The order the rows are drawn in (issue #2213). The rule lives in
 * `listing.ts` and is loaded once in `campaigns.ts`, which is where its own
 * tests are. What this pins is the half that makes that order the one an author
 * sees: the page draws the list it was handed and does not re-sort it.
 */
describe("the order of the list", () => {
  it("draws the campaigns in the order the list gave them", () => {
    show([
      { campaign: campaignNamed("c", "Cold Start"), source: "local" },
      { campaign: campaignNamed("a", "Ashes"), source: "local" },
      { campaign: campaignNamed("b", "Beachhead"), source: "local" },
    ]);

    const titles = screen
      .getAllByRole("link")
      .map((link) => link.textContent?.split(" · ")[0]);
    expect(titles).toEqual([
      expect.stringContaining("Cold Start"),
      expect.stringContaining("Ashes"),
      expect.stringContaining("Beachhead"),
    ]);
  });
});

/**
 * What a row says about the campaign (issue #2187). The sentence itself is a
 * plain unit test in `listing.test.ts`. What is pinned here is that the row
 * shows it, that the description only takes a line when there is one, and that
 * none of it added a second thing to tab to.
 */
describe("what a campaign row says", () => {
  const beachhead: LoadedCampaign = {
    campaign: campaignNamed("beachhead", "Beachhead", {
      missions: [mission("BAR", "Comet Catcher"), mission("BAR", "Isis")],
      updatedAt: hoursAgo(2),
    }),
    source: "local",
  };

  it("names the game, the size and the last edit", () => {
    show([beachhead]);

    expect(screen.getByText("BAR · 2 missions · edited 2h ago")).toBeTruthy();
  });

  it("shows the description, on one truncated line", () => {
    show([
      {
        campaign: campaignNamed("beachhead", "Beachhead", {
          description: "Hold the landing zone until the second wave lands.",
        }),
        source: "local",
      },
    ]);

    const line = screen.getByText(
      "Hold the landing zone until the second wave lands.",
    );
    expect(line.className).toMatch(/truncate/);
  });

  it("gives a campaign with no description no line to hold it", () => {
    show([beachhead]);

    expect(screen.getByRole("link", { name: /Beachhead/ }).textContent).toBe(
      "BeachheadBAR · 2 missions · edited 2h ago",
    );
  });

  it("draws the first mission's map when there is no emblem", () => {
    thumbs.set("Comet Catcher", {
      url: "data:image/png;base64,comet",
      width: 8,
      height: 8,
    });
    const { container } = show([beachhead]);

    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      "data:image/png;base64,comet",
    );
    expect(screen.queryByTestId("icon")).toBeNull();
  });

  it("keeps the emblem when the campaign has one, map or no map", () => {
    thumbs.set("Comet Catcher", {
      url: "data:image/png;base64,comet",
      width: 8,
      height: 8,
    });
    show([
      {
        campaign: {
          ...beachhead.campaign,
          icon: { kind: "file", file: "icon.png" },
        },
        source: "local",
      },
    ]);

    expect(screen.getByTestId("icon")).toBeTruthy();
  });

  // A map this machine does not have renders nothing, so the row falls back to
  // the campaign glyph rather than showing an empty box where a picture was.
  it("falls back to the emblem box when the map cannot be drawn", () => {
    const { container } = show([beachhead]);

    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByTestId("icon")).toBeTruthy();
  });

  // Issue #2190: a campaign nobody can play looked exactly like a finished one,
  // and the only clue was reading "0 missions" and knowing what that implies.
  describe("the Draft badge", () => {
    it("marks a campaign with no missions", () => {
      show([local]);

      expect(screen.getByText("Draft")).toBeTruthy();
    });

    it("stays off a campaign whose missions all name a game and a map", () => {
      show([beachhead]);

      expect(screen.queryByText("Draft")).toBeNull();
    });

    // The preset picker offers a preset reading "No game · No map" as readily
    // as a complete one, so a campaign can hold missions and still launch none
    // of them. Play order is the array order, so the last one counts too.
    it("marks a campaign whose last mission names no map", () => {
      show([
        {
          campaign: campaignNamed("beachhead", "Beachhead", {
            missions: [mission("BAR", "Comet Catcher"), mission("BAR", "")],
          }),
          source: "local",
        },
      ]);

      expect(screen.getByText("Draft")).toBeTruthy();
    });

    // A mission with no attached scenario plays as an ordinary skirmish, which
    // is a supported campaign rather than an unfinished one.
    it("stays off a campaign of preset-only missions", () => {
      expect(beachhead.campaign.missions.map((m) => m.scenario)).toEqual([
        undefined,
        undefined,
      ]);
      show([beachhead]);

      expect(screen.queryByText("Draft")).toBeNull();
    });

    // The row is already a link into the editor, which is where the campaign
    // gets finished. A second link inside it is a click target nothing agrees
    // on, and a second tab stop on every unfinished row.
    it("is not a link, and adds no tab stop inside the row's link", () => {
      show([local]);

      const badge = screen.getByText("Draft");
      expect(badge.tagName).toBe("SPAN");
      expect(badge.closest("a")?.getAttribute("href")).toBe(
        "/campaign-builder/beachhead",
      );
    });
  });

  // Issue #6033: an author can see which campaigns start locked.
  it("puts a padlock on a campaign that has requirements, and no other", () => {
    show([
      {
        campaign: campaignNamed("two", "Chapter two", {
          requires: [{ id: "beachhead", title: "Beachhead" }],
        }),
        source: "local",
      },
      local,
    ]);

    expect(screen.getAllByTitle("Starts locked")).toHaveLength(1);
    expect(
      screen.getByTitle("Starts locked").closest("a")?.getAttribute("href"),
    ).toBe("/campaign-builder/two");
  });

  // Everything added here is text and a picture inside the row's own link. A
  // second tab stop in a row is a list a keyboard has to walk twice.
  it("adds nothing inside the row link that takes focus", () => {
    thumbs.set("Comet Catcher", {
      url: "data:image/png;base64,comet",
      width: 8,
      height: 8,
    });
    show([beachhead]);

    const link = screen.getByRole("link", { name: /Beachhead/ });
    expect(
      link.querySelectorAll("a, button, input, select, textarea, [tabindex]"),
    ).toHaveLength(0);
  });
});

describe("sharing missions that are not Ready (issue #6214)", () => {
  const soon = { status: "soon", players: "locked" } as const;

  /** A blank mission, as the editor's button adds one, between two others. */
  const half = campaignNamed("half", "Half made", {
    missions: [
      mission("BAR", "Comet Catcher"),
      {
        ...mission("", ""),
        id: "blank",
        release: soon,
        snapshot: {
          participants: [],
          gameName: "",
          mapName: "",
          startPosType: 0,
          modOptionValues: {},
        },
      },
      {
        ...mission("Unreleased", "Elsewhere"),
        release: { status: "draft", players: "hidden" },
      },
    ],
  });

  const exportFromMenu = (title: string) => {
    openMenuByKeyboard(title);
    fireEvent.keyDown(screen.getByRole("menuitem", { name: /Export/ }), {
      key: "Enter",
    });
  };

  it("says what the file holds before exporting, and keeps every mission", async () => {
    show([{ campaign: half, source: "local" }]);
    exportFromMenu("Half made");

    expect(opened.map((o) => o.title)).toEqual(["Export campaign"]);
    expect(save).not.toHaveBeenCalled();

    cleanup();
    render(opened[0].content);
    expect(screen.getByText(/^2 missions are not Ready\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Export" }));

    await vi.waitFor(() => expect(campaignExport).toHaveBeenCalled());
    const { json } = campaignExport.mock.calls[0][0];
    const read = parseCampaignExport(json);
    expect(read?.campaign.missions.map((m) => m.release)).toEqual([
      undefined,
      soon,
      { status: "draft", players: "hidden" },
    ]);
  });

  it("exports once, however often the drawer's button is pressed", async () => {
    show([{ campaign: half, source: "local" }]);
    exportFromMenu("Half made");

    cleanup();
    render(opened[0].content);
    const button = screen.getByRole("button", { name: "Export" });
    fireEvent.click(button);
    fireEvent.click(button);

    await vi.waitFor(() => expect(campaignExport).toHaveBeenCalled());
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("exports at once when every mission is Ready", async () => {
    show([local]);
    exportFromMenu("Beachhead");

    await vi.waitFor(() => expect(campaignExport).toHaveBeenCalled());
    expect(opened).toEqual([]);
  });

  it("imports a blank mission without asking for its game or map", async () => {
    open.mockResolvedValue("/tmp/half.json");
    campaignImport.mockResolvedValue({
      json: JSON.stringify(wrapCampaignForExport(half, undefined, [])),
    });
    show([]);

    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    await screen.findByText("Editing this campaign");

    // Only the Ready mission's game and map are asked for.
    expect(resolving.requirements.map((r) => r.label)).toEqual([
      "BAR",
      "Comet Catcher",
    ]);
    const stored = JSON.parse(campaignSave.mock.calls[0][0].json) as Campaign;
    expect(stored.missions.map((m) => m.snapshot.gameName)).toEqual([
      "BAR",
      "",
      "Unreleased",
    ]);
    expect(stored.missions[1].release).toEqual(soon);
  });
});

/**
 * Importing a file that is a newer copy of a campaign the player already has
 * (issue #6216). What a copy is offered for is `replace.test.ts`, and what
 * replacing does to the old copy is `importCampaign.test.ts`. What is pinned
 * here is what the player is asked, which button leads, and that nothing is
 * written until they answer.
 */
describe("importing a newer copy of a campaign", () => {
  const IMPORTED_AT = "2026-03-01T00:00:00.000Z";
  const OLD_VERSION = "2026-02-01T00:00:00.000Z";
  const NEW_VERSION = "2026-04-01T00:00:00.000Z";

  /** A campaign on this computer that was imported and not touched since. */
  function copy(
    id: string,
    title: string,
    extra: Partial<Campaign> = {},
  ): LoadedCampaign {
    return {
      source: "local",
      campaign: campaignNamed(id, title, {
        lineageId: "orig",
        imported: { at: IMPORTED_AT, version: OLD_VERSION },
        updatedAt: IMPORTED_AT,
        ...extra,
      }),
    };
  }

  /** Pick a file holding the author's campaign, and press Import. */
  async function importFileOf(
    title: string,
    updatedAt: string,
    stored: LoadedCampaign[],
  ) {
    listed.current = stored;
    open.mockResolvedValue("/tmp/orig.json");
    campaignImport.mockResolvedValue({
      json: JSON.stringify(
        wrapCampaignForExport(
          campaignNamed("orig", title, { updatedAt }),
          undefined,
          [],
        ),
      ),
    });
    show(stored);
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    await screen.findByText("Update this campaign?");
  }

  const button = (name: string) =>
    screen.getByRole("button", { name }) as HTMLButtonElement;
  const isMain = (name: string) =>
    /bg-primary(\s|$)/.test(button(name).className);
  const savedIds = () => campaignSave.mock.calls.map((c) => c[0].id);

  it("asks nothing when no copy can be replaced", async () => {
    // The author's own campaign has no lineage, so it is never offered.
    listed.current = [
      { source: "local", campaign: campaignNamed("orig", "Mine") },
    ];
    open.mockResolvedValue("/tmp/orig.json");
    campaignImport.mockResolvedValue({
      json: JSON.stringify(
        wrapCampaignForExport(campaignNamed("orig", "Mine"), undefined, []),
      ),
    });
    show(listed.current as LoadedCampaign[]);

    fireEvent.click(screen.getByRole("button", { name: "Import" }));

    await screen.findByText("Editing this campaign");
    expect(screen.queryByText("Update this campaign?")).toBeNull();
    expect(campaignSave).toHaveBeenCalledTimes(1);
    expect(updateProgress).not.toHaveBeenCalled();
  });

  it("names both campaigns and leads with Update for a copy nobody changed", async () => {
    await importFileOf("Beachhead 2", NEW_VERSION, [copy("c1", "Beachhead")]);

    const drawer = within(screen.getByRole("dialog"));
    expect(drawer.getByText("Beachhead 2")).toBeTruthy();
    expect(drawer.getByText("Beachhead")).toBeTruthy();
    expect(screen.getByText("You keep your progress.")).toBeTruthy();
    expect(isMain("Update")).toBe(true);
    expect(isMain("Add separately")).toBe(false);
    // Nothing is written until the player answers.
    expect(campaignSave).not.toHaveBeenCalled();
  });

  it("updates: saves the new copy, then removes the old one, and opens the new one", async () => {
    await importFileOf("Beachhead 2", NEW_VERSION, [copy("c1", "Beachhead")]);

    fireEvent.click(button("Update"));

    await screen.findByText("Editing this campaign");
    expect(campaignSave).toHaveBeenCalledTimes(1);
    const [newId] = savedIds();
    expect(newId).not.toBe("c1");
    expect(updateProgress).toHaveBeenCalledTimes(1);
    expect(moveCampaign).toHaveBeenCalledWith("c1", newId);
    expect(campaignDelete).toHaveBeenCalledWith({ id: "c1" });
    expect(campaignSave.mock.invocationCallOrder[0]).toBeLessThan(
      campaignDelete.mock.invocationCallOrder[0],
    );
  });

  // Row 18: both buttons are disabled once either is pressed.
  it("imports once, however often the buttons are pressed", async () => {
    await importFileOf("Beachhead 2", NEW_VERSION, [copy("c1", "Beachhead")]);

    fireEvent.click(button("Update"));
    fireEvent.click(button("Update"));
    fireEvent.click(button("Add separately"));

    await screen.findByText("Editing this campaign");
    expect(campaignSave).toHaveBeenCalledTimes(1);
    expect(campaignDelete).toHaveBeenCalledTimes(1);
  });

  it("warns about changes, and leads with adding it separately", async () => {
    await importFileOf("Beachhead 2", NEW_VERSION, [
      copy("c1", "Beachhead", { updatedAt: "2026-03-05T00:00:00.000Z" }),
    ]);

    expect(
      screen.getByText(
        "You have changed this campaign since you imported it. Updating replaces your changes.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("You keep your progress.")).toBeNull();
    expect(isMain("Add separately")).toBe(true);
    expect(isMain("Update")).toBe(false);

    fireEvent.click(button("Add separately"));

    await screen.findByText("Editing this campaign");
    expect(campaignSave).toHaveBeenCalledTimes(1);
    expect(campaignDelete).not.toHaveBeenCalled();
    expect(updateProgress).not.toHaveBeenCalled();
    expect(moveCampaign).not.toHaveBeenCalled();
  });

  // Row 6: a copy with no record of its import is not called unchanged.
  it("says a copy with no record of its import may have been changed", async () => {
    await importFileOf("Beachhead 2", NEW_VERSION, [
      copy("c1", "Beachhead", { imported: undefined }),
    ]);

    expect(
      screen.getByText(
        "You may have changed this campaign since you imported it. Updating replaces any changes.",
      ),
    ).toBeTruthy();
    expect(isMain("Add separately")).toBe(true);
  });

  it("says an older file is older, and leads with adding it separately", async () => {
    await importFileOf("Beachhead 2", "2026-01-01T00:00:00.000Z", [
      copy("c1", "Beachhead"),
    ]);

    expect(
      screen.getByText("This file is older than the copy you have."),
    ).toBeTruthy();
    expect(isMain("Add separately")).toBe(true);
  });

  it("says when the file is the version already held", async () => {
    await importFileOf("Beachhead", OLD_VERSION, [copy("c1", "Beachhead")]);

    expect(screen.getByText("You already have this version.")).toBeTruthy();
    expect(isMain("Add separately")).toBe(true);
    // Update still works, which repairs a copy with a picture missing.
    expect(button("Update").disabled).toBe(false);
  });

  it("does not call a changed copy the version already held", async () => {
    await importFileOf("Beachhead", OLD_VERSION, [
      copy("c1", "Beachhead", { updatedAt: "2026-03-05T00:00:00.000Z" }),
    ]);

    expect(
      screen.getByText(
        "You have changed this campaign since you imported it. Updating replaces your changes.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("You already have this version.")).toBeNull();
    expect(isMain("Add separately")).toBe(true);
  });

  // Rows 19 and 20: the player picks which copy, and only that one goes.
  describe("with several copies", () => {
    const two = () => [copy("c1", "Beachhead"), copy("c2", "Beachhead (mine)")];

    it("replaces nothing until one is chosen", async () => {
      await importFileOf("Beachhead 2", NEW_VERSION, two());

      expect(screen.getAllByRole("radio")).toHaveLength(2);
      expect(button("Update").disabled).toBe(true);
      expect(button("Add separately").disabled).toBe(false);
      expect(screen.queryByText("You keep your progress.")).toBeNull();
    });

    it("removes only the copy that was chosen", async () => {
      await importFileOf("Beachhead 2", NEW_VERSION, two());

      fireEvent.click(
        screen.getByRole("radio", { name: /Beachhead \(mine\)/ }),
      );
      expect(screen.getByText("You keep your progress.")).toBeTruthy();
      fireEvent.click(button("Update"));

      await screen.findByText("Editing this campaign");
      expect(campaignDelete).toHaveBeenCalledTimes(1);
      expect(campaignDelete).toHaveBeenCalledWith({ id: "c2" });
      expect(moveCampaign).toHaveBeenCalledWith("c2", savedIds()[0]);
    });
  });

  it("will not update while a game is running, and says why", async () => {
    game.running = true;
    await importFileOf("Beachhead 2", NEW_VERSION, [copy("c1", "Beachhead")]);

    expect(button("Update").disabled).toBe(true);
    expect(button("Add separately").disabled).toBe(false);
    expect(
      screen.getByText(
        "A game is starting or running. Update when it has finished.",
      ),
    ).toBeTruthy();
  });

  // The import asks twice whether a game is running, at the start and before the
  // old copy goes, so the second answer has to be the one at that moment.
  it("keeps the old copy when a game starts on it part way through", async () => {
    campaignSave.mockImplementationOnce(async () => {
      act(() => game.launch());
      return {};
    });
    await importFileOf("Beachhead 2", NEW_VERSION, [copy("c1", "Beachhead")]);

    fireEvent.click(button("Update"));

    await screen.findByText(/The old copy was kept because a game started/);
    expect(campaignSave).toHaveBeenCalledTimes(1);
    expect(campaignDelete).not.toHaveBeenCalled();
    expect(moveCampaign).not.toHaveBeenCalled();
    expect(screen.queryByText("Editing this campaign")).toBeNull();
  });

  // The mouse's back button leaves the page under the drawer. The drawer's own
  // state stops with it, so the second check reads the launches themselves.
  describe("when the player leaves the page during the import", () => {
    const leave = () => act(() => fireEvent.click(screen.getByTestId("leave")));

    it("keeps the old copy when a game starts after that, stays put and says so", async () => {
      campaignSave.mockImplementationOnce(async () => {
        leave();
        act(() => game.launch());
        return {};
      });
      await importFileOf("Beachhead 2", NEW_VERSION, [copy("c1", "Beachhead")]);

      fireEvent.click(button("Update"));

      await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
      expect(notify.mock.calls[0][0]).toMatchObject({
        level: "warning",
        body: expect.stringContaining("The old copy was kept"),
      });
      expect(campaignDelete).not.toHaveBeenCalled();
      expect(moveCampaign).not.toHaveBeenCalled();
      expect(screen.getByText("Somewhere else")).toBeTruthy();
    });

    it("stays put and says so when the import succeeds", async () => {
      campaignSave.mockImplementationOnce(async () => {
        leave();
        return {};
      });
      await importFileOf("Beachhead 2", NEW_VERSION, [copy("c1", "Beachhead")]);

      fireEvent.click(button("Update"));

      await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
      expect(notify.mock.calls[0][0]).toMatchObject({ level: "success" });
      expect(campaignDelete).toHaveBeenCalledWith({ id: "c1" });
      expect(screen.getByText("Somewhere else")).toBeTruthy();
      expect(screen.queryByText("Editing this campaign")).toBeNull();
    });

    it("says so when the import fails", async () => {
      campaignSave.mockImplementationOnce(async () => {
        leave();
        throw new Error("disk full");
      });
      await importFileOf("Beachhead 2", NEW_VERSION, [copy("c1", "Beachhead")]);

      fireEvent.click(button("Update"));

      await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
      expect(notify.mock.calls[0][0]).toMatchObject({
        level: "error",
        body: expect.stringContaining("disk full"),
      });
      expect(screen.getByText("Somewhere else")).toBeTruthy();
    });
  });

  it("imports nothing when the drawer is closed", async () => {
    await importFileOf("Beachhead 2", NEW_VERSION, [copy("c1", "Beachhead")]);

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });

    await vi.waitFor(() =>
      expect(screen.queryByText("Update this campaign?")).toBeNull(),
    );
    expect(campaignSave).not.toHaveBeenCalled();
    expect(campaignDelete).not.toHaveBeenCalled();
    expect(screen.queryByText("Editing this campaign")).toBeNull();
  });

  // The install check opens and closes between the button and the drawer, so
  // the drawer has no opener of its own to hand focus back to.
  it("puts focus back on the Import button when the drawer is closed", async () => {
    await importFileOf("Beachhead 2", NEW_VERSION, [copy("c1", "Beachhead")]);

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });

    await vi.waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Import" }),
      ),
    );
  });

  it("shows a failure in the drawer, leaves the old copy alone and lets the player try again", async () => {
    campaignSave.mockRejectedValueOnce(new Error("disk full"));
    await importFileOf("Beachhead 2", NEW_VERSION, [copy("c1", "Beachhead")]);

    fireEvent.click(button("Update"));

    await screen.findByText(/disk full/);
    expect(campaignDelete).not.toHaveBeenCalledWith({ id: "c1" });
    expect(moveCampaign).not.toHaveBeenCalled();
    expect(button("Update").disabled).toBe(false);
    expect(button("Add separately").disabled).toBe(false);

    fireEvent.click(button("Update"));
    await screen.findByText("Editing this campaign");
  });

  // The new copy is saved with the progress, so the list says why two are there
  // rather than opening the editor on one of them.
  it("stays on the list and says so when the old copy could not be removed", async () => {
    campaignDelete.mockRejectedValueOnce(new Error("in use"));
    await importFileOf("Beachhead 2", NEW_VERSION, [copy("c1", "Beachhead")]);

    fireEvent.click(button("Update"));

    await screen.findByText(
      /The old copy could not be removed \(.*in use\)\. You can delete it from the list\./,
    );
    expect(screen.queryByText("Editing this campaign")).toBeNull();
    expect(screen.queryByText("Update this campaign?")).toBeNull();
  });
});

/**
 * A campaign on a hand-made map carries the map in its export, and installs it
 * on import (issue #5981). What the library does with the files is
 * `library.test.ts` and `carriedMap.test.ts`. What is pinned here is what the
 * player is asked and told.
 */
describe("a campaign's hand-made map", () => {
  const FILES = { "map.json": "data:application/json;base64,e30=" };
  // The import runs several steps before it navigates, which take longer
  // than the default second when the whole suite shares the machine.
  const SLOW = { timeout: 5000 };
  const onMap = campaignNamed("orig", "Beachhead", {
    map: {
      source: { source: "handmade", id: "two-shores", title: "Two Shores" },
    },
  });

  async function importIt() {
    open.mockResolvedValue("/tmp/orig.json");
    campaignImport.mockResolvedValue({
      json: JSON.stringify(
        wrapCampaignForExport(onMap, undefined, [], {
          id: "two-shores",
          files: FILES,
        }),
      ),
    });
    show([]);
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
  }

  const installed = (fingerprint: string) => {
    maps.importHandmadeMapFiles.mockResolvedValueOnce({
      status: "exists",
      id: "two-shores",
      title: "Two Shores",
      fingerprint: "carried",
    });
    maps.loadHandmadeMap.mockResolvedValue({
      ok: true,
      doc: { handmade: { fingerprint } },
    });
  };

  it("installs the map before the campaign is saved", async () => {
    maps.importHandmadeMapFiles.mockResolvedValue({
      status: "imported",
      id: "two-shores",
    });
    await importIt();

    await screen.findByText("Editing this campaign", undefined, SLOW);
    expect(maps.importHandmadeMapFiles).toHaveBeenCalledWith(FILES);
    expect(
      maps.importHandmadeMapFiles.mock.invocationCallOrder[0],
    ).toBeLessThan(campaignSave.mock.invocationCallOrder[0]);
  });

  it("asks nothing when the installed map is the same map", async () => {
    installed("carried");
    await importIt();

    await screen.findByText("Editing this campaign", undefined, SLOW);
    expect(screen.queryByText("Replace the map?")).toBeNull();
    expect(maps.importHandmadeMapFiles).toHaveBeenCalledTimes(1);
    expect(campaignSave).toHaveBeenCalledTimes(1);
  });

  it("asks when the installed map differs, and Keep leaves it", async () => {
    installed("other");
    await importIt();

    await screen.findByText("Replace the map?");
    expect(campaignSave).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Keep the installed map" }),
    );

    await screen.findByText("Editing this campaign", undefined, SLOW);
    expect(maps.importHandmadeMapFiles).toHaveBeenCalledTimes(1);
    expect(campaignSave).toHaveBeenCalledTimes(1);
  });

  it("replaces the installed map when asked to", async () => {
    installed("other");
    maps.importHandmadeMapFiles.mockResolvedValueOnce({
      status: "imported",
      id: "two-shores",
    });
    await importIt();

    await screen.findByText("Replace the map?");
    fireEvent.click(screen.getByRole("button", { name: "Replace the map" }));

    await screen.findByText("Editing this campaign", undefined, SLOW);
    expect(maps.importHandmadeMapFiles).toHaveBeenLastCalledWith(FILES, {
      replace: true,
    });
  });

  it("keeps the installed map when the question is closed", async () => {
    installed("other");
    await importIt();

    await screen.findByText("Replace the map?");
    // The drawer listens for Escape from an effect that runs a render after
    // its text appears, so a key pressed the moment the text shows can be lost.
    // Press it until the drawer answers.
    await vi.waitFor(() => {
      const drawer = screen.queryByRole("dialog");
      if (drawer) fireEvent.keyDown(drawer, { key: "Escape" });
      expect(screen.queryByText("Replace the map?")).toBeNull();
    });

    await screen.findByText("Editing this campaign", undefined, SLOW);
    expect(maps.importHandmadeMapFiles).toHaveBeenCalledTimes(1);
  });

  it("still imports the campaign when the map is refused, and says why", async () => {
    maps.importHandmadeMapFiles.mockResolvedValue({
      status: "invalid",
      errors: [{ code: "file-missing", message: "picture.png is missing." }],
    });
    await importIt();

    await screen.findByText(/"Two Shores" was not installed/);
    expect(screen.getByText(/picture\.png is missing\./)).toBeTruthy();
    expect(campaignSave).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Editing this campaign")).toBeNull();
  });

  const exportIt = async () => {
    show([{ campaign: onMap, source: "local" }]);
    openMenuByKeyboard("Beachhead");
    fireEvent.keyDown(screen.getByRole("menuitem", { name: /Export/ }), {
      key: "Enter",
    });
    await vi.waitFor(() => expect(campaignExport).toHaveBeenCalled());
    return parseCampaignExport(campaignExport.mock.calls[0][0].json);
  };

  it("carries an imported map in the export", async () => {
    maps.carriedMapFiles.mockResolvedValue({
      ok: true,
      map: { id: "two-shores", files: FILES },
    });
    const read = await exportIt();

    expect(maps.carriedMapFiles).toHaveBeenCalledWith("two-shores");
    expect(read?.mapFiles).toEqual({ id: "two-shores", files: FILES });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("exports without the map, and names it, when it cannot be carried", async () => {
    maps.carriedMapFiles.mockResolvedValue({ ok: false, reason: "too-large" });
    const read = await exportIt();

    expect(read?.mapFiles).toBeNull();
    await screen.findByText(
      'Exported Beachhead without its map "Two Shores", because the map has more files or is larger than Import map takes.',
    );
  });

  it("says nothing about a map that reaches the player another way", async () => {
    const read = await exportIt();

    expect(read?.mapFiles).toBeNull();
    expect(screen.queryByText(/without its map/)).toBeNull();
  });

  describe("when the campaign import is then abandoned", () => {
    // A copy the file can update, so the import stops to ask about it.
    const earlier: LoadedCampaign = {
      source: "local",
      campaign: campaignNamed("c1", "Beachhead", {
        lineageId: "orig",
        imported: {
          at: "2026-03-01T00:00:00.000Z",
          version: "2026-02-01T00:00:00.000Z",
        },
        updatedAt: "2026-03-01T00:00:00.000Z",
      }),
    };

    async function importNewer(asks = "Update this campaign?") {
      listed.current = [earlier];
      open.mockResolvedValue("/tmp/orig.json");
      campaignImport.mockResolvedValue({
        json: JSON.stringify(
          wrapCampaignForExport(
            { ...onMap, updatedAt: "2026-04-01T00:00:00.000Z" },
            undefined,
            [],
            { id: "two-shores", files: FILES },
          ),
        ),
      });
      show([earlier]);
      fireEvent.click(screen.getByRole("button", { name: "Import" }));
      await screen.findByText(asks);
    }

    it("takes out a map it installed where none was", async () => {
      maps.importHandmadeMapFiles.mockResolvedValue({
        status: "imported",
        id: "two-shores",
      });
      await importNewer();

      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });

      await vi.waitFor(() =>
        expect(maps.removeHandmadeMap).toHaveBeenCalledWith("two-shores"),
      );
      expect(campaignSave).not.toHaveBeenCalled();
    });

    it("keeps a map the player chose to replace", async () => {
      installed("other");
      maps.importHandmadeMapFiles.mockResolvedValueOnce({
        status: "imported",
        id: "two-shores",
      });
      await importNewer("Replace the map?");
      fireEvent.click(screen.getByRole("button", { name: "Replace the map" }));
      await screen.findByText("Update this campaign?");

      fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });

      await vi.waitFor(() =>
        expect(screen.queryByText("Update this campaign?")).toBeNull(),
      );
      expect(maps.removeHandmadeMap).not.toHaveBeenCalled();
      expect(campaignSave).not.toHaveBeenCalled();
    });

    it("keeps the map once the campaign is imported", async () => {
      maps.importHandmadeMapFiles.mockResolvedValue({
        status: "imported",
        id: "two-shores",
      });
      await importNewer();

      fireEvent.click(screen.getByRole("button", { name: "Add separately" }));

      await screen.findByText("Editing this campaign", undefined, SLOW);
      expect(maps.removeHandmadeMap).not.toHaveBeenCalled();
    });
  });
});
