// @vitest-environment happy-dom
/**
 * The warpath run page when the run file could not be read. It has to give the
 * reason and say nothing was changed, not "No active warpath", which reads as if
 * the run were gone.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  error: null as string | null,
  run: null as import("../model").RogueliteRun | null,
  units: null as unknown[] | null,
  picture: vi.fn(),
  handle: { capture: vi.fn() },
  save: vi.fn(),
  /** What the stand-in note calls once the named map is installed. */
  restore: undefined as (() => Promise<void>) | undefined,
}));

vi.mock("@picoframe/frame", async (orig) => ({
  ...(await orig<typeof import("@picoframe/frame")>()),
  useHideSidebar: () => {},
  useDrawer: () => ({ open: vi.fn(), close: vi.fn() }),
}));
vi.mock("@/factions/logos", () => ({ useFactionLogo: () => null }));
// Records live in the frame's settings store, which this page is rendered without.
vi.mock("../../challenge/useChallengeRecords", () => ({
  useRecordChallengeRun: vi.fn(),
}));
vi.mock("../../challenge/ChallengeRecordLine", () => ({
  ChallengeRecordLine: () => null,
}));
vi.mock("../../content/config", () => ({
  useUnitsyncScan: () => ({ data: null, error: null, run: vi.fn() }),
  useUnitsyncUnitDataset: () => ({
    dataset: h.units ? { units: h.units } : null,
  }),
  useUnitsyncUnitBuildpics: () => null,
  useScanEpoch: () => 0,
}));
vi.mock("../../content/mapEligibility", () => ({
  useMapEligibility: () => ({ isExcluded: () => false }),
}));
vi.mock("../../play/config", () => ({
  usePreferredTarget: () => ({
    target: null,
    loading: false,
    refresh: vi.fn(),
  }),
}));
vi.mock("../../play/useGameCatalog", () => ({ useGameCatalog: () => [] }));
vi.mock("../../play/gameOffer", async (orig) => ({
  ...(await orig<typeof import("../../play/gameOffer")>()),
  resolveGameDownload: () => null,
}));
// The map hands back its way to take a picture, as it does once it is drawn.
vi.mock("../RunMapView", async () => {
  const { useEffect } = await import("react");
  return {
    RunMapView: ({
      captureRef,
    }: {
      captureRef?: (handle: typeof h.handle | null) => void;
    }) => {
      useEffect(() => {
        captureRef?.(h.handle);
        return () => captureRef?.(null);
      }, [captureRef]);
      return null;
    },
  };
});
vi.mock("../../operations/useOperationPictureCapture", () => ({
  useOperationPictureCapture: h.picture,
}));
vi.mock("./components/RunContentNotice", () => ({
  RunContentNotice: () => null,
}));
vi.mock("../useAwardFinishedRuns", () => ({
  useAwardFinishedRuns: vi.fn(),
}));
vi.mock("../runs", () => ({
  useRun: () => ({
    run: h.run,
    loading: false,
    error: h.error,
    refresh: vi.fn(),
    save: h.save,
  }),
  getCachedRun: () => h.run ?? undefined,
}));
vi.mock("../../content/pages/components/ReplayHistoryList", () => ({
  ReplayHistoryList: () => null,
}));
vi.mock("../../challenge/SubstitutedMapNote", () => ({
  SubstitutedMapNote: ({ onRestore }: { onRestore: () => Promise<void> }) => {
    h.restore ??= onRestore;
    return null;
  },
}));

import { generateRun } from "../generate";
import { nextChoices } from "../progress";
import RunPage from "./RunPage";

afterEach(() => {
  cleanup();
  h.error = null;
  h.run = null;
  h.units = null;
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/warpath/r1"]}>
      <RunPage />
    </MemoryRouter>,
  );
}

describe("RunPage with an active run", () => {
  function activeRun() {
    return generateRun({
      seed: 777,
      length: "standard",
      difficulty: 3,
      ascension: 2,
      game: { shortname: "ba" },
      factionId: "player",
      side: "ARM",
      skin: "galaxy",
      maps: [
        { name: "Small", size: 64 },
        { name: "Medium", size: 256 },
      ],
      now: "2026-07-18T00:00:00.000Z",
    });
  }

  it("lists the nodes the player can move to in a Next strip", () => {
    const run = activeRun();
    h.run = run;
    renderPage();
    const strip = screen.getByRole("navigation", { name: "Next" });
    expect(strip.textContent).toContain("Next:");
    const choices = nextChoices(run);
    expect(choices.length).toBeGreaterThan(0);
    expect(strip.querySelectorAll("button").length).toBe(choices.length);
  });

  it("shows difficulty as a stat card with its ascension", () => {
    h.run = activeRun();
    renderPage();
    expect(screen.getByText("Difficulty")).toBeTruthy();
    expect(screen.getByText("Veteran")).toBeTruthy();
    expect(screen.getByText("A2")).toBeTruthy();
    expect(screen.getByRole("img", { name: "Difficulty 3 of 5" })).toBeTruthy();
  });
});

describe("RunPage with an encounter on a stand-in map", () => {
  const standIn = () => {
    const run = generateRun({
      seed: 777,
      length: "standard",
      difficulty: 3,
      ascension: 0,
      game: { shortname: "ba" },
      factionId: "player",
      side: "ARM",
      skin: "galaxy",
      maps: [{ name: "Small", size: 64 }],
      now: "2026-07-18T00:00:00.000Z",
    });
    const at = run.nodes.findIndex((n) => n.battle);
    const nodes = run.nodes.map((n, i) =>
      i === at && n.battle
        ? { ...n, battle: { ...n.battle, mapSubstitutedFrom: "Named" } }
        : n,
    );
    return { run: { ...run, nodes }, id: nodes[at].id };
  };
  const open = (id: string) => {
    h.restore = undefined;
    h.save.mockReset();
    return render(
      <MemoryRouter initialEntries={[`/warpath/r1?node=${id}`]}>
        <Routes>
          <Route path="/warpath/:runId" element={<RunPage />} />
        </Routes>
      </MemoryRouter>,
    );
  };

  it("puts the named map on the run as it is when the download ends", async () => {
    const { run, id } = standIn();
    h.run = run;
    const view = open(id);
    // More of the run is played, and the page is left.
    h.run = { ...run, progress: { ...run.progress, salvage: 999 } };
    view.unmount();
    await act(async () => h.restore?.());
    expect(h.save).toHaveBeenCalledTimes(1);
    const next = h.save.mock.calls[0][0];
    expect(next.progress.salvage).toBe(999);
    expect(
      next.nodes.find((n: { id: string }) => n.id === id).battle.mapName,
    ).toBe("Named");
  });

  it("does not bring back a run that was abandoned", async () => {
    const { run, id } = standIn();
    h.run = run;
    open(id).unmount();
    h.run = null;
    expect(h.restore).toBeDefined();
    await act(async () => h.restore?.());
    expect(h.save).not.toHaveBeenCalled();
  });
});

// Issue #6363. The run's picture is taken from the map once it is drawn, and
// again each time the run is saved.
describe("RunPage picture", () => {
  const page = () => (
    <MemoryRouter initialEntries={["/warpath/r1"]}>
      <Routes>
        <Route path="/warpath/:runId" element={<RunPage />} />
      </Routes>
    </MemoryRouter>
  );
  const run = (updatedAt: string) =>
    generateRun({
      seed: 777,
      length: "standard",
      difficulty: 3,
      ascension: 0,
      game: { shortname: "ba" },
      factionId: "player",
      side: "ARM",
      skin: "galaxy",
      maps: [{ name: "Small", size: 64 }],
      now: updatedAt,
    });

  it("is asked for under the run's key, from the map, with the run's save time", () => {
    h.picture.mockClear();
    h.run = run("2026-07-18T00:00:00.000Z");
    render(page());
    const last = h.picture.mock.calls.at(-1);
    expect(last).toEqual(["warpath:r1", h.handle, "2026-07-18T00:00:00.000Z"]);
  });

  it("is asked for again with a new version when a node's result is saved", () => {
    h.picture.mockClear();
    h.run = run("2026-07-18T00:00:00.000Z");
    const view = render(page());
    h.run = { ...h.run, updatedAt: "2026-07-18T00:05:00.000Z" };
    view.rerender(page());
    expect(h.picture.mock.calls.at(-1)?.[2]).toBe("2026-07-18T00:05:00.000Z");
  });

  it("is not asked for without a run", () => {
    h.picture.mockClear();
    render(page());
    expect(h.picture.mock.calls.every(([key]) => key === null)).toBe(true);
  });
});

describe("RunPage arsenal", () => {
  function runWithArsenal() {
    const base = generateRun({
      seed: 777,
      length: "standard",
      difficulty: 3,
      ascension: 0,
      game: { shortname: "ba" },
      factionId: "player",
      side: "ARM",
      skin: "galaxy",
      maps: [{ name: "Small", size: 64 }],
      now: "2026-07-18T00:00:00.000Z",
    });
    return {
      ...base,
      startUnit: "armcom",
      progress: { ...base.progress, unlockedUnits: ["armcom", "armsolar"] },
    };
  }

  it("opens a panel of full unit names, not internal ones, from one Arsenal button", () => {
    h.run = runWithArsenal();
    h.units = [
      {
        name: "armcom",
        fullName: "Commander",
        mobile: true,
        buildOptions: ["armsolar", "armlocked"],
        class: "builder",
        stats: { builder: true },
      },
      {
        name: "armsolar",
        fullName: "Solar Collector",
        mobile: false,
        buildOptions: [],
        class: "economy",
        stats: { energyMake: 20 },
      },
      {
        name: "armlocked",
        fullName: "Locked Thing",
        mobile: false,
        buildOptions: [],
        class: "defence",
        stats: { weapons: [{}] },
      },
    ];
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Open arsenal" }));
    const panel = screen.getByRole("dialog", { name: "Arsenal" });
    expect(panel.textContent).toContain("Commander");
    expect(panel.textContent).toContain("Solar Collector");
    expect(panel.textContent).toContain("Economy (1)");
    expect(panel.textContent).not.toContain("armcom");
    expect(panel.textContent).not.toContain("armsolar");
    expect(panel.textContent).not.toContain("Locked Thing");
    expect(panel.textContent).toContain("2 / 3");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Arsenal" })).toBeNull();
  });
});

describe("RunPage with no run", () => {
  it("gives the reason and says nothing was changed when the file could not be read", () => {
    h.error = "run.json is not valid JSON";
    renderPage();
    expect(
      screen.getByText(
        "Your warpath runs could not be read. Nothing has been changed. run.json is not valid JSON",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/No active warpath/)).toBeNull();
  });

  it("says there is no active warpath when the file read and has no such run", () => {
    renderPage();
    expect(screen.getByText(/No active warpath/)).toBeTruthy();
    expect(screen.queryByText(/could not be read/)).toBeNull();
  });
});
