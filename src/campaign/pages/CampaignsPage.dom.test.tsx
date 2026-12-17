// @vitest-environment happy-dom
/**
 * The Campaigns page (issue #6032): what the stage offers for each state a
 * campaign can be in, the switcher, and moving the selection by pointer, by
 * keyboard and through the address.
 */

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LoadedCampaign } from "../campaigns";
import type { Campaign, CampaignMission, ProgressFile } from "../model";
import { readProgressFile } from "../progress";

// Stored campaigns, progress and art all come off disk through the plugin.
const h = vi.hoisted(() => ({
  campaigns: [] as unknown[],
  progress: {} as object,
  listeners: new Set<() => void>(),
  builderOn: false,
  progressError: null as string | null,
  reduceMotion: false,
  art: undefined as unknown,
  saves: 0,
  saveFails: false,
  loading: false,
  progressLoading: false,
}));
vi.mock("../campaigns", () => ({
  useCampaigns: () => ({
    campaigns: h.campaigns,
    loading: h.loading,
    error: null,
  }),
  // Shared, so a change made in the drawer shows on the page behind it.
  useCampaignProgress: () => {
    useSyncExternalStore(
      (onChange) => {
        h.listeners.add(onChange);
        return () => h.listeners.delete(onChange);
      },
      () => h.progress,
    );
    return {
      progress: readProgressFile(JSON.stringify(h.progress)),
      loading: h.progressLoading,
      error: h.progressError,
      update: async (change: (file: ProgressFile) => ProgressFile) => {
        h.saves += 1;
        const before = h.progress;
        h.progress = change(readProgressFile(JSON.stringify(h.progress)));
        for (const listener of h.listeners) listener();
        if (h.saveFails) {
          // As the real store does: the old file comes back.
          await Promise.resolve();
          h.progress = before;
          for (const listener of h.listeners) listener();
          throw new Error("disk full");
        }
      },
    };
  },
}));
vi.mock("../run", () => ({ useCampaignLaunching: () => false }));
vi.mock("../../play/PlayProvider", () => ({
  usePlay: () => ({ running: false, starting: false }),
}));
vi.mock("../useCampaignArt", () => ({ useCampaignArt: () => h.art }));
vi.mock("../../content/config", () => ({
  useUnitsyncMinimap: () => ({ url: null }),
}));
vi.mock("../../hub/imports", () => ({ useRecordHubImport: () => () => {} }));
vi.mock("@picoframe/frame", async (importActual) => ({
  ...(await importActual<object>()),
  useDrawer: () => ({ open: () => {}, close: () => {} }),
}));
// Standalone scenarios are tested in `CampaignsPage.scenarios.dom.test.tsx`.
vi.mock("../../scenario/useListedScenarios", () => ({
  useListedScenarios: () => ({
    scenarios: [],
    listed: [],
    loading: false,
    error: null,
  }),
}));
vi.mock("../../scenario/useMapArt", () => ({
  useMapArt: () => ({ art: undefined, missingMap: undefined }),
}));
vi.mock("../../scenario/wins", () => ({
  useScenarioWins: () => ({ wins: {} }),
}));
vi.mock("../../play/config", () => ({
  usePreferredTarget: () => ({ target: null, loading: false }),
}));
vi.mock("../../general/display", () => ({
  useReduceMotion: () => h.reduceMotion,
}));
vi.mock("../../general/features", () => ({ useFeature: () => h.builderOn }));
vi.mock("../../profile/hidden", () => ({ isProfileHidden: () => false }));
vi.mock("@/components/GameIcon", () => ({
  GameIcon: ({ name }: { name: string }) => (
    <span data-testid="game-icon" data-name={name} />
  ),
}));

import CampaignsPage from "./CampaignsPage";
import { CampaignLockNotice } from "./components/CampaignLockNotice";

function mission(
  id: string,
  title: string,
  gameName = "BAR",
  mapName = "Comet Catcher",
): CampaignMission {
  return {
    id,
    title,
    briefing: "",
    objectives: [],
    snapshot: { gameName, mapName } as CampaignMission["snapshot"],
    disabledUnits: [],
    skippable: false,
  };
}

function campaign(
  id: string,
  title: string,
  more: Partial<Campaign> = {},
  source: LoadedCampaign["source"] = "local",
): LoadedCampaign {
  return {
    source,
    campaign: {
      schemaVersion: 1,
      id,
      type: "ta",
      title,
      description: `About ${title}`,
      missions: [mission("m1", "Landfall"), mission("m2", "The ford")],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      ...more,
    },
  };
}

/** One playthrough, with these missions won and the last one played. */
function run(won: string[], last = won[0], updatedAt = "2026-02-01T00:00:00Z") {
  return { completedMissionIds: won, lastPlayedMissionId: last, updatedAt };
}

function Address() {
  const { pathname, search } = useLocation();
  return <output data-testid="address">{pathname + search}</output>;
}

function show(campaigns: LoadedCampaign[], at = "/campaign") {
  h.campaigns = campaigns;
  return render(
    <MemoryRouter initialEntries={[at]}>
      <Address />
      <Routes>
        <Route path="/campaign" element={<CampaignsPage />} />
        <Route path="*" element={null} />
      </Routes>
    </MemoryRouter>,
  );
}

const address = () => screen.getByTestId("address").textContent;
const stage = () =>
  within(screen.getByRole("heading", { level: 2 }).closest("section") as never);
const stageTitle = () => screen.getByRole("heading", { level: 2 }).textContent;
const href = (name: string) =>
  stage().queryByRole("link", { name })?.getAttribute("href");
const card = (name: string | RegExp) =>
  within(screen.getByRole("list", { name: "Campaigns" })).getByRole("button", {
    name,
  });

beforeEach(() => {
  h.progress = {};
  h.saves = 0;
  h.saveFails = false;
  h.loading = false;
  h.progressLoading = false;
  h.builderOn = false;
  h.progressError = null;
  h.reduceMotion = false;
  h.art = { from: "cover", url: "a.png", video: false, onError: () => {} };
});
afterEach(cleanup);

describe("progress that cannot be read", () => {
  it("shows why, and nothing that reads as unplayed", () => {
    h.progressError = "progress.json is not valid JSON";
    show([campaign("a", "Beachhead")]);

    expect(screen.getByRole("alert").textContent).toMatch(
      /could not be read.*progress\.json is not valid JSON/,
    );
    expect(screen.queryByText("Beachhead")).toBeNull();
  });
});

describe("the stage", () => {
  it("starts a campaign nobody has played", () => {
    show([campaign("a", "Beachhead")]);

    expect(stageTitle()).toBe("Beachhead");
    expect(stage().getByText("About Beachhead")).toBeTruthy();
    expect(stage().getByText("2 missions")).toBeTruthy();
    expect(href("Start")).toBe("/campaign/a/m1");
    expect(href("All missions")).toBe("/campaign/a");
    expect(card("Beachhead, Not started")).toBeTruthy();
  });

  it("continues one in progress at its next mission", () => {
    h.progress = { campaigns: { a: run(["m1"]) } };
    show([campaign("a", "Beachhead")]);

    expect(stage().getByText("1 of 2 missions")).toBeTruthy();
    expect(stage().getByText("Next: The ford")).toBeTruthy();
    expect(stage().getByTestId("campaign-progress")).toBeTruthy();
    expect(href("Continue")).toBe("/campaign/a/m2");
    expect(href("All missions")).toBe("/campaign/a");
    expect(card("Beachhead, 1 of 2 missions")).toBeTruthy();
  });

  it("continues at the mission left unfinished", () => {
    h.progress = { campaigns: { a: run([], "m2") } };
    show([campaign("a", "Beachhead")]);
    expect(href("Continue")).toBe("/campaign/a/m2");
  });

  it("marks a finished one complete", () => {
    h.progress = { campaigns: { a: run(["m1", "m2"]) } };
    show([campaign("a", "Beachhead")]);

    expect(stage().getByText("Complete")).toBeTruthy();
    expect(href("Continue")).toBeUndefined();
    expect(href("All missions")).toBe("/campaign/a");
    expect(card("Beachhead, Complete")).toBeTruthy();
  });

  it("keeps the tick when a second playthrough is under way", () => {
    h.progress = {
      campaigns: {
        a: {
          activeId: "2",
          playthroughs: [
            { id: "1", ...run(["m1", "m2"]) },
            { id: "2", ...run(["m1"]) },
          ],
        },
      },
    };
    show([campaign("a", "Beachhead")]);
    expect(href("Continue")).toBe("/campaign/a/m2");
    expect(card("Beachhead, Complete, 1 of 2 missions")).toBeTruthy();
  });

  it("ticks one that is only in the finished record", () => {
    h.progress = { finished: { a: "2026-02-01T00:00:00Z" } };
    show([campaign("a", "Beachhead")]);
    expect(card("Beachhead, Complete")).toBeTruthy();
  });

  it("says which mission stops one that cannot be played", () => {
    show([
      campaign("a", "Beachhead", {
        missions: [mission("m1", "One"), mission("m2", "Two", "BAR", "")],
      }),
    ]);

    expect(stage().getByText("Mission 2 has no map")).toBeTruthy();
    expect(href("Start")).toBeUndefined();
    expect(href("All missions")).toBe("/campaign/a");
    expect(card("Beachhead, Draft")).toBeTruthy();
  });

  it("offers nothing to open on one with no missions", () => {
    show([campaign("a", "Beachhead", { missions: [] })]);
    expect(stage().getByText("No missions yet")).toBeTruthy();
    expect(stage().queryAllByRole("link")).toEqual([]);
  });

  it("badges a campaign that came with coilbox", () => {
    show([campaign("a", "Beachhead", {}, "bundled")]);
    expect(stage().getByText("Bundled")).toBeTruthy();
  });
});

describe("a locked campaign", () => {
  const locked = (source?: LoadedCampaign["source"]) => [
    campaign("a", "Beachhead"),
    campaign(
      "b",
      "Last Light",
      {
        requires: [
          { id: "a", title: "Old name" },
          { id: "gone", title: "Embers" },
        ],
      },
      source,
    ),
  ];

  it("names what to finish, and selects one that is installed", () => {
    show(locked(), "/campaign?selected=b");

    expect(card("Last Light, Locked")).toBeTruthy();
    expect(stage().getByText("Embers")).toBeTruthy();
    expect(stage().queryByRole("button", { name: /Embers/ })).toBeNull();
    expect(stage().queryAllByRole("link")).toEqual([]);
    expect(stage().queryByText("About Last Light")).toBeNull();

    fireEvent.click(stage().getByRole("button", { name: "Beachhead" }));
    expect(stageTitle()).toBe("Beachhead");
  });

  // A game's author writes the `id` they see in the other file (issue #6035).
  const byId = () => [
    campaign("act-one", "Beachhead", { lineageId: "saga" }, "game"),
    campaign(
      "b",
      "Last Light",
      { requires: [{ id: "act-one", title: "Old name" }] },
      "game",
    ),
  ];

  it("selects a game's campaign named by the id in its file", () => {
    show(byId(), "/campaign?selected=b");

    expect(stage().queryByText("(not installed)")).toBeNull();
    fireEvent.click(stage().getByRole("button", { name: "Beachhead" }));
    expect(stageTitle()).toBe("Beachhead");
  });

  it("names it as installed in the lock notice", () => {
    const campaigns = byId();
    render(
      <MemoryRouter>
        <CampaignLockNotice
          unmet={[{ id: "act-one", title: "Old name" }]}
          campaigns={campaigns}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("Beachhead")).toBeTruthy();
    expect(screen.queryByText("(not installed)")).toBeNull();
  });

  it("opens anyway for its author while the builder is on", () => {
    h.builderOn = true;
    show(locked(), "/campaign?selected=b");
    fireEvent.click(stage().getByRole("link", { name: "Open anyway" }));
    expect(address()).toBe("/campaign/b");
  });

  it("stays shut when it came with coilbox", () => {
    h.builderOn = true;
    show(locked("bundled"), "/campaign?selected=b");
    expect(stage().queryByRole("link", { name: "Open anyway" })).toBeNull();
  });
});

describe("the switcher", () => {
  const other = campaign("z", "Iron Harvest", {
    missions: [mission("m1", "One", "Metal Factions v2.58")],
  });
  const switcher = () => screen.queryByRole("group", { name: "Games" });

  it("is hidden with one game", () => {
    show([campaign("a", "Beachhead"), campaign("b", "Last Light")]);
    expect(switcher()).toBeNull();
  });

  it("selects the first campaign of the game chosen", () => {
    h.progress = { campaigns: { a: run(["m1"]) } };
    show([
      campaign("a", "Beachhead"),
      other,
      campaign("e", "Empty", { missions: [] }),
    ]);

    const chips = within(switcher() as HTMLElement).getAllByRole("button");
    expect(chips.map((c) => c.textContent)).toEqual([
      "BARIn progress",
      "Metal Factions",
      "Other",
    ]);
    expect(chips[0].getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(chips[1]);
    expect(stageTitle()).toBe("Iron Harvest");
    expect(screen.queryByRole("button", { name: /Beachhead/ })).toBeNull();
  });
});

describe("the selection", () => {
  const three = () => [
    campaign("a", "Alpha", { updatedAt: "2026-01-03T00:00:00Z" }),
    campaign("b", "Bravo", { updatedAt: "2026-01-02T00:00:00Z" }),
    campaign("c", "Charlie", { updatedAt: "2026-01-01T00:00:00Z" }),
  ];

  it("opens on the first card when nothing is in progress", () => {
    h.progress = { campaigns: { b: run(["m1", "m2"]) } };
    show(three());
    expect(stageTitle()).toBe("Alpha");
  });

  it("opens on the unfinished campaign played most recently", () => {
    h.progress = {
      campaigns: {
        a: run(["m1", "m2"], "m2", "2026-03-03T00:00:00Z"),
        b: run(["m1"], "m1", "2026-03-01T00:00:00Z"),
        c: run(["m1"], "m1", "2026-03-02T00:00:00Z"),
      },
    };
    show(three());
    expect(stageTitle()).toBe("Charlie");
    expect(address()).toBe("/campaign?selected=c");
  });

  it("is put in the address, and read back from it", () => {
    const view = show(three());
    fireEvent.click(card(/Bravo/));
    expect(stageTitle()).toBe("Bravo");
    expect(address()).toBe("/campaign?selected=b");

    view.unmount();
    show(three(), "/campaign?selected=b");
    expect(stageTitle()).toBe("Bravo");
    expect(card(/Bravo/).getAttribute("aria-current")).toBe("true");
  });

  it("keeps the rest of the address when the campaign changes", () => {
    show(three(), "/campaign?hub=x");
    expect(address()).toBe("/campaign?hub=x&selected=a");

    fireEvent.click(card(/Bravo/));
    expect(address()).toBe("/campaign?hub=x&selected=b");
  });

  it("falls back when the address names a campaign that is gone", () => {
    show(three(), "/campaign?selected=gone");
    expect(stageTitle()).toBe("Alpha");
    expect(address()).toBe("/campaign?selected=a");
  });

  it("moves with Left and Right, and stops at the ends", () => {
    show(three());
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(stageTitle()).toBe("Bravo");
    expect(document.activeElement).toBe(card(/Bravo/));

    fireEvent.keyDown(card(/Bravo/), { key: "ArrowRight" });
    fireEvent.keyDown(card(/Charlie/), { key: "ArrowRight" });
    expect(stageTitle()).toBe("Charlie");

    fireEvent.keyDown(card(/Charlie/), { key: "ArrowLeft" });
    expect(stageTitle()).toBe("Bravo");
  });

  it("opens the next mission with Enter", () => {
    show(three(), "/campaign?selected=b");
    fireEvent.keyDown(card(/Bravo/), { key: "Enter" });
    expect(address()).toBe("/campaign/b/m1");
  });

  it("leaves the keys alone while another control has focus", () => {
    show(three());
    const link = stage().getByRole("link", { name: "All missions" });
    link.focus();
    fireEvent.keyDown(link, { key: "ArrowRight" });
    fireEvent.keyDown(link, { key: "Enter" });
    expect(stageTitle()).toBe("Alpha");
  });
});

describe("the playthroughs drawer", () => {
  const open = () =>
    fireEvent.click(stage().getByRole("button", { name: "Playthroughs" }));
  const two = () => ({
    campaigns: {
      a: {
        activeId: "1",
        playthroughs: [
          { id: "1", ...run(["m1"], "m1", "2026-03-01T00:00:00Z") },
          { id: "2", ...run([], "m1", "2026-01-01T00:00:00Z") },
        ],
      },
      b: run(["m1"], "m1", "2026-02-01T00:00:00Z"),
    },
  });
  const rows = () =>
    within(screen.getByRole("dialog"))
      .getAllByRole("listitem")
      .map((li) => li.querySelector("button") as HTMLElement);
  const beachhead = (more?: Partial<Campaign>) => [
    campaign("a", "Beachhead", more),
    campaign("b", "Bravo"),
  ];

  it("opens from the stage", () => {
    h.progress = two();
    show(beachhead());
    open();
    expect(rows()).toHaveLength(2);
  });

  it("has no button with no playthrough, or on a locked campaign", () => {
    show(beachhead());
    expect(stage().queryByRole("button", { name: "Playthroughs" })).toBeNull();
    cleanup();

    h.progress = two();
    show(
      beachhead({ requires: [{ id: "gone", title: "Embers" }] }),
      "/campaign?selected=a",
    );
    expect(stage().queryByRole("button", { name: "Playthroughs" })).toBeNull();
  });

  it("leaves Enter on the page to Continue", () => {
    h.progress = two();
    show(beachhead());
    fireEvent.keyDown(document.body, { key: "Enter" });
    expect(address()).toBe("/campaign/a/m2");
  });

  it("stays on the campaign when a switch makes another more recent", async () => {
    h.progress = two();
    show(beachhead());
    open();
    await act(async () => {
      fireEvent.click(rows()[1]);
    });

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(stageTitle()).toBe("Beachhead");
    expect(stage().getByText("0 of 2 missions")).toBeTruthy();
  });

  it("keeps the arrow keys from the shelf", () => {
    h.progress = two();
    show(beachhead());
    open();
    fireEvent.keyDown(rows()[0], { key: "ArrowRight" });
    expect(address()).toBe("/campaign?selected=a");
  });
});

describe("the backdrop", () => {
  const two = [campaign("a", "Alpha"), campaign("b", "Bravo")];
  const layers = () => screen.getAllByTestId("stage-backdrop");
  const load = (layer: HTMLElement) =>
    fireEvent.load(layer.querySelector("img") as HTMLElement);

  it("keeps the old picture until the new one has faded in", () => {
    show(two);
    load(layers()[0]);
    fireEvent.click(card(/Bravo/));
    expect(layers()).toHaveLength(2);

    load(layers()[1]);
    expect(layers()[1].className).toContain("animate-");
    fireEvent.animationEnd(layers()[1]);
    expect(layers()).toHaveLength(1);
  });

  it("swaps at once with reduced motion on", () => {
    h.reduceMotion = true;
    show(two);
    load(layers()[0]);
    fireEvent.click(card(/Bravo/));
    load(layers()[1]);
    expect(layers()).toHaveLength(1);
    expect(layers()[0].className).not.toContain("animate-");
  });

  it("plays a video muted, as the campaign asks", () => {
    const play = vi
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockResolvedValue();
    h.art = { from: "background", url: "a.mp4", video: true };
    const playback = { muted: false, loop: false };
    const view = show([
      campaign("a", "Alpha", { backgroundPlayback: playback }),
    ]);
    const video = layers()[0].querySelector("video") as HTMLVideoElement;
    expect(play).toHaveBeenCalled();
    expect(video.muted).toBe(true);
    expect(video.loop).toBe(false);

    view.unmount();
    play.mockClear();
    show([campaign("a", "Alpha", { backgroundPlayback: { autoplay: false } })]);
    expect(play).not.toHaveBeenCalled();
    play.mockRestore();
  });
});

it("says so when there are no campaigns", () => {
  show([]);
  expect(screen.getByText("No campaigns yet.")).toBeTruthy();
});

describe("missions that are not released", () => {
  const soon = (id: string, title: string): CampaignMission => ({
    ...mission(id, title, "", ""),
    release: { status: "soon", players: "locked" },
  });

  it("shows a campaign with none ready as a draft", () => {
    show([campaign("a", "Beachhead", { missions: [soon("m1", "One")] })]);
    expect(stage().getByText("No missions are ready yet")).toBeTruthy();
    expect(href("All missions")).toBe("/campaign/a");
  });

  it("leaves them out of the count", () => {
    h.progress = { campaigns: { a: run(["m1"]) } };
    show([
      campaign("a", "Beachhead", {
        missions: [
          mission("m1", "One"),
          mission("m2", "Two"),
          soon("m3", "Three"),
        ],
      }),
    ]);
    expect(stage().getByText("1 of 2 missions")).toBeTruthy();
    expect(card("Beachhead, 1 of 2 missions")).toBeTruthy();
  });

  const hidden: CampaignMission = {
    ...mission("m1", "One", "", ""),
    release: { status: "draft", players: "hidden" },
  };

  it("offers a player no list when every mission is hidden", () => {
    show([campaign("a", "Beachhead", { missions: [hidden] })]);
    expect(href("All missions")).toBeUndefined();
  });

  it("offers it to the author", () => {
    h.builderOn = true;
    show([campaign("a", "Beachhead", { missions: [hidden] })]);
    expect(href("All missions")).toBe("/campaign/a");
  });
});

describe("finishes from before they were recorded", () => {
  const finished = () => readProgressFile(JSON.stringify(h.progress)).finished;

  it("are recorded once as the page opens", () => {
    h.progress = { campaigns: { a: run(["m1", "m2"]) } };
    show([campaign("a", "Beachhead")]);
    expect(Object.keys(finished())).toEqual(["a"]);
    expect(h.saves).toBe(1);
  });

  it("save nothing when there is none to record", () => {
    h.progress = { campaigns: { a: run(["m1"]) } };
    show([campaign("a", "Beachhead")]);
    expect(h.saves).toBe(0);
  });

  it.each(["loading", "progressLoading"] as const)(
    "wait while %s is true",
    (still) => {
      h[still] = true;
      h.progress = { campaigns: { a: run(["m1", "m2"]) } };
      const view = show([campaign("a", "Beachhead")]);
      expect(h.saves).toBe(0);

      h[still] = false;
      view.rerender(
        <MemoryRouter>
          <CampaignsPage />
        </MemoryRouter>,
      );
      expect(h.saves).toBe(1);
    },
  );

  it("are tried once when the save fails", async () => {
    h.saveFails = true;
    h.progress = { campaigns: { a: run(["m1", "m2"]) } };
    await act(async () => {
      show([campaign("a", "Beachhead")]);
    });

    expect(screen.getByRole("alert").textContent).toContain("disk full");
    expect(stageTitle()).toBe("Beachhead");
    expect(finished()).toEqual({});
    expect(h.saves).toBe(1);
  });

  it("are left alone when progress could not be read", () => {
    h.progressError = "progress.json is not valid JSON";
    h.progress = { campaigns: { a: run(["m1", "m2"]) } };
    show([campaign("a", "Beachhead")]);
    expect(h.saves).toBe(0);
  });
});
