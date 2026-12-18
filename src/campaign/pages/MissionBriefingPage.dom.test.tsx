// @vitest-environment happy-dom
/**
 * What stands behind a mission's briefing (issue #5932): the battle map, the
 * unit, the panorama, the campaign's map on the mission's location, the
 * campaign's background, a picture of the mission's map, then the home page's
 * drawing, in that order. The campaign's map is not drawn behind a gate, and a
 * picture that fails to load gives way to the next.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type { ComponentProps } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReplayProvenance } from "../../content/replayUserState";
import type { CampaignMapView } from "../map/CampaignMapView";
import type { CampaignMapState } from "../map/useCampaignMap";
import { readProgressFile } from "../progress";

/** A progress file holding these records, one playthrough each. */
function progressOf(campaigns: object) {
  return readProgressFile(JSON.stringify({ campaigns }));
}

const h = vi.hoisted(() => ({
  mission: {} as Record<string, unknown>,
  /** Missions listed before and after the one opened. */
  before: [] as Record<string, unknown>[],
  after: [] as Record<string, unknown>[],
  map: { state: "none" } as unknown,
  run: {} as Record<string, unknown>,
  unitUnavailable: false,
  views: [] as unknown[],
  builderOn: false,
  progressError: null as string | null,
  match: undefined as ((p: ReplayProvenance) => boolean) | undefined,
  requires: undefined as { id: string; title: string }[] | undefined,
  source: "local",
  background: undefined as unknown,
  /** The refs whose file cannot be read or loaded. */
  failed: new Set<unknown>(),
  mapArt: { art: undefined, missingMap: undefined } as Record<string, unknown>,
  mapArtAsked: [] as (string | undefined)[],
  mapArtError: vi.fn(),
}));

const stub =
  (id: string) =>
  ({ children }: { children?: React.ReactNode }) => (
    <div data-testid={id}>{children}</div>
  );

vi.mock("@picoframe/frame", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
  useHideSidebar: () => {},
}));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (s: TemplateStringsArray) => s[0] }),
  Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("../campaigns", () => ({
  useCampaigns: () => ({
    campaigns: [
      {
        campaign: {
          id: "c1",
          title: "The long road",
          missions: [...h.before, h.mission, ...h.after],
          map: { source: { source: "handmade", id: "reach" } },
          requires: h.requires,
          background: h.background,
        },
        source: h.source,
      },
    ],
    loading: false,
  }),
  useCampaignProgress: () => ({
    progress: progressOf({ c1: { completedMissionIds: [], updatedAt: "" } }),
    error: h.progressError,
  }),
}));
vi.mock("../run", () => ({ useMissionRun: () => h.run }));
vi.mock("../../general/features", () => ({ useFeature: () => h.builderOn }));
vi.mock("../../profile/hidden", () => ({ isProfileHidden: () => false }));
vi.mock("./components/useMissionUnit", () => ({
  useMissionUnit: () => ({ unavailable: h.unitUnavailable }),
}));
vi.mock("../map/useCampaignMap", () => ({ useCampaignMap: () => h.map }));
vi.mock("../map/CampaignMapView", () => ({
  CampaignMapView: (props: unknown) => {
    h.views.push(props);
    return <div data-testid="campaign-map" />;
  },
}));
vi.mock("./components/MissionMapPreview", () => ({
  MissionMapBackground: stub("battle-map"),
  MissionMapSideGraphic: stub("side"),
}));
vi.mock("./components/MissionUnitPreview", () => ({
  MissionUnitBackground: stub("unit"),
  MissionUnitSideGraphic: stub("side"),
}));
vi.mock("./components/PanoramaScroller", () => ({
  PanoramaScroller: stub("panorama"),
}));
vi.mock("./components/MissionUnfinishedGate", () => ({
  MissionUnfinishedGate: stub("unfinished-gate"),
}));
vi.mock("./components/MissionNeedsPanel", () => ({
  MissionNeedsPanel: stub("needs-gate"),
}));
vi.mock("./components/RunDifficulty", () => ({
  RunDifficulty: ({ disabled }: { disabled?: boolean }) => (
    <button type="button" data-testid="difficulty" disabled={disabled} />
  ),
}));
vi.mock("./components/PhaseCard", () => ({ PhaseCard: stub("phase") }));
vi.mock("./components/Briefing", () => ({ BriefingProse: stub("prose") }));
vi.mock("./components/CampaignImage", () => ({ CampaignImage: stub("img") }));
vi.mock("../../content/pages/components/ReplayHistoryList", () => ({
  ReplayHistoryList: (props: { match: (p: ReplayProvenance) => boolean }) => {
    h.match = props.match;
    return <div data-testid="history-list" />;
  },
}));
vi.mock("../../play/config", () => ({
  usePreferredTarget: () => ({ target: undefined }),
}));
vi.mock("../../content/config", () => ({ invalidateMapPreview: () => {} }));
vi.mock("../mediaProbe", () => ({
  useCampaignMediaFailed: (_id: string, ref: unknown) => h.failed.has(ref),
}));
vi.mock("../../scenario/useMapArt", () => ({
  useMapArt: (name: string | undefined) => {
    h.mapArtAsked.push(name);
    return name === undefined
      ? { art: undefined, missingMap: undefined, onError: h.mapArtError }
      : { ...h.mapArt, onError: h.mapArtError };
  },
}));
vi.mock("../../home/useHomeBackdropStyle", () => ({
  useHomeBackdropStyle: () => ({ opacity: 0.15 }),
}));
vi.mock("./components/StageBackdrop", () => ({ SharpMap: stub("sharp-map") }));

const { default: MissionBriefingPage } = await import("./MissionBriefingPage");
const { cameFromMission } = await import("../returnState");

const ready: CampaignMapState = {
  state: "ready",
  doc: {
    nodes: [{ id: "a" }, { id: "b" }],
  } as Extract<CampaignMapState, { state: "ready" }>["doc"],
};

const BACKDROPS = [
  "battle-map",
  "unit",
  "panorama",
  "campaign-map",
  "campaign-backdrop",
  "map-backdrop",
];

function CampaignProbe() {
  return <p data-testid="state">{JSON.stringify(useLocation().state)}</p>;
}

/** The backdrop drawn, or "drawing" when only the home page's drawing is. */
function open(
  mission: Record<string, unknown>,
  map: CampaignMapState,
  state?: { frameLeft: number },
) {
  h.mission = {
    id: "m1",
    title: "Second",
    objectives: [],
    snapshot: { gameName: "Game 1", mapName: "Map" },
    ...mission,
  };
  h.map = map;
  render(
    <MemoryRouter initialEntries={[{ pathname: "/campaign/c1/m1", state }]}>
      <Routes>
        <Route
          path="/campaign/:id/:missionId"
          element={<MissionBriefingPage />}
        />
        <Route path="/campaign/:id" element={<CampaignProbe />} />
      </Routes>
    </MemoryRouter>,
  );
  const shown = BACKDROPS.filter((id) => screen.queryByTestId(id));
  if (shown.length > 0) return shown.join(" ");
  return screen.queryByTestId("generic-backdrop") ? "drawing" : "blank";
}

const panoramaMap = { spin: 1 };
const panoramaUnit = { unitDef: "tank" };
const panorama = "sky.png";
const mapArt = {
  from: "map",
  url: "map.png",
  video: false,
  mapName: "Map",
  width: 512,
  height: 512,
  notInstalled: false,
};
const view = () => h.views.at(-1) as ComponentProps<typeof CampaignMapView>;

beforeEach(() => {
  h.views.length = 0;
  h.before = [];
  h.after = [];
  h.match = undefined;
  h.unitUnavailable = false;
  h.builderOn = false;
  h.progressError = null;
  h.requires = undefined;
  h.source = "local";
  h.run = { needs: [], unfinished: null, phase: "briefing", leftOut: [] };
  h.background = undefined;
  h.failed = new Set();
  h.mapArt = { art: undefined, missingMap: undefined };
  h.mapArtAsked = [];
  h.mapArtError.mockClear();
});
afterEach(cleanup);

describe("the briefing's backdrop", () => {
  it("is the battle map first", () => {
    expect(
      open({ panoramaMap, panoramaUnit, panorama, location: "a" }, ready),
    ).toBe("battle-map");
  });

  it("is the unit second", () => {
    expect(open({ panoramaUnit, panorama, location: "a" }, ready)).toBe("unit");
  });

  it("is the panorama third, and when the unit cannot be drawn", () => {
    h.unitUnavailable = true;
    expect(open({ panoramaUnit, panorama, location: "a" }, ready)).toBe(
      "panorama",
    );
  });

  it("is the campaign's map on the mission's location fourth", () => {
    expect(open({ location: "b" }, ready)).toBe("campaign-map");
    expect(view()).toMatchObject({
      mode: "play",
      focusId: "b",
      selectedId: "b",
      startFocused: true,
      inert: true,
      focusBiasX: -0.13,
    });
    expect(view().onSelect).toBeUndefined();
  });

  it("frames the map as the campaign page did when it opened it", () => {
    open({ location: "b" }, ready, { frameLeft: 336 });
    expect(view()).toMatchObject({ frameLeft: 336, focusBiasX: 0 });
  });

  it("is the home page's drawing last", () => {
    expect(open({}, { state: "none" })).toBe("drawing");
  });

  it("is the drawing for a mission placed nowhere on the map", () => {
    expect(open({}, ready)).toBe("drawing");
    cleanup();
    expect(open({ location: "gone" }, ready)).toBe("drawing");
  });

  it("is the drawing while the map is loading", () => {
    expect(open({ location: "a" }, { state: "loading" })).toBe("drawing");
  });

  it("is not the campaign's map behind the install gate", () => {
    h.run = { ...h.run, needs: [{ kind: "map", name: "Map" }] };
    expect(open({ location: "a" }, ready)).toBe("drawing");
    expect(screen.getByTestId("needs-gate")).toBeTruthy();
  });

  it("is not the campaign's map behind the unfinished gate", () => {
    h.run = { ...h.run, unfinished: "no game" };
    expect(open({ location: "a" }, ready)).toBe("drawing");
    expect(screen.getByTestId("unfinished-gate")).toBeTruthy();
  });

  it("is the campaign's background fifth, over the drawing", () => {
    h.background = { kind: "file", file: "bg.png" };
    h.mapArt = { art: mapArt };
    expect(open({}, ready)).toBe("campaign-backdrop");
    expect(screen.getByTestId("generic-backdrop")).toBeTruthy();
    // The map's picture is not even looked for.
    expect(h.mapArtAsked.every((n) => n === undefined)).toBe(true);
  });

  it("is the campaign's background behind a gate", () => {
    h.background = { kind: "file", file: "bg.png" };
    h.run = { ...h.run, needs: [{ kind: "map", name: "Map" }] };
    expect(open({ location: "a" }, ready)).toBe("campaign-backdrop");
  });

  it("is a picture of the mission's map sixth", () => {
    h.mapArt = { art: mapArt };
    expect(open({}, ready)).toBe("map-backdrop");
    expect(h.mapArtAsked).toContain("Map");
    expect(screen.getByTestId("sharp-map")).toBeTruthy();
  });

  it("stripes the hub's picture of a map that is not installed", () => {
    h.mapArt = {
      art: { ...mapArt, mapName: undefined, notInstalled: true },
    };
    h.run = { ...h.run, needs: [{ kind: "map", name: "Map" }] };
    expect(open({}, ready)).toBe("map-backdrop");
    const backdrop = screen.getByTestId("map-backdrop");
    expect(backdrop.querySelector("[data-not-installed]")).toBeTruthy();
    expect(screen.queryByTestId("sharp-map")).toBeNull();
  });

  it("is the drawing when nothing has a picture of the map", () => {
    h.mapArt = { art: undefined, missingMap: { name: "Map" } };
    expect(open({}, ready)).toBe("drawing");
  });

  it("asks for no map picture when the mission names no map", () => {
    open({ snapshot: { gameName: "Game 1", mapName: "" } }, ready);
    expect(h.mapArtAsked.every((n) => n === undefined)).toBe(true);
  });
});

describe("a backdrop that fails to load", () => {
  it("gives the panorama's place to the campaign's map", () => {
    const sky = { kind: "file", file: "sky.png" };
    h.failed.add(sky);
    expect(open({ panorama: sky, location: "a" }, ready)).toBe("campaign-map");
  });

  it("gives the panorama's place to the fallbacks off the map", () => {
    const sky = { kind: "file", file: "sky.png" };
    h.failed.add(sky);
    h.mapArt = { art: mapArt };
    expect(open({ panorama: sky }, ready)).toBe("map-backdrop");
  });

  it("gives the campaign's background's place to the map's picture", () => {
    h.background = { kind: "file", file: "bg.png" };
    h.failed.add(h.background);
    h.mapArt = { art: mapArt };
    expect(open({}, ready)).toBe("map-backdrop");
  });

  it("asks for the map's next picture when one does not load", () => {
    h.mapArt = { art: mapArt };
    open({}, ready);
    const img = screen.getByTestId("map-backdrop").querySelector("img");
    if (!img) throw new Error("no map picture");
    fireEvent.error(img);
    expect(h.mapArtError).toHaveBeenCalled();
  });
});

describe("leaving the briefing for its campaign", () => {
  it.each([
    ["The long road", "briefing"],
    ["Back to campaign", "victory"],
    ["Back to campaign", "defeat"],
  ])("by %s after %s says which mission", (link, phase) => {
    h.run = { ...h.run, phase };
    open({}, { state: "none" });
    fireEvent.click(screen.getByRole("link", { name: link }));
    expect(screen.getByTestId("state").textContent).toBe(
      JSON.stringify(cameFromMission("m1")),
    );
  });
});

describe("a locked campaign's briefing", () => {
  const chapterOne = { id: "chapter-1", title: "Chapter one" };

  it("shows the notice in place of the briefing", () => {
    h.requires = [chapterOne];
    open({}, { state: "none" });
    expect(screen.getByText(/Finish these campaigns/)).toBeTruthy();
    expect(screen.getByText("Chapter one")).toBeTruthy();
    expect(screen.queryByText("Second")).toBeNull();
  });

  it("opens for its author while the builder is on", () => {
    h.requires = [chapterOne];
    h.builderOn = true;
    open({}, { state: "none" });
    expect(screen.queryByText(/Finish these campaigns/)).toBeNull();
    expect(screen.getByText("Second")).toBeTruthy();
  });

  it("is the normal briefing for an open campaign", () => {
    open({}, { state: "none" });
    expect(screen.queryByText(/Finish these campaigns/)).toBeNull();
    expect(screen.getByText("Second")).toBeTruthy();
  });
});

describe("the briefing's battle history", () => {
  it("lists the active playthrough's attempts and those with no id", () => {
    open({}, { state: "none" });
    fireEvent.click(screen.getByRole("button", { name: "Battle history" }));
    const attempt = { mode: "campaign", campaignId: "c1", missionId: "m1" };
    const listed = (playthroughId?: string) =>
      h.match?.({ ...attempt, playthroughId } as ReplayProvenance);

    // The record `progressOf` makes takes the campaign's id.
    expect(listed("c1")).toBe(true);
    expect(listed()).toBe(true);
    expect(listed("another")).toBe(false);
  });

  it("is in a drawer the start bar opens, and not on the card", () => {
    open({}, { state: "none" });
    expect(screen.queryByTestId("history-list")).toBeNull();

    const link = screen.getByRole("button", { name: "Battle history" });
    expect(screen.getByTestId("start-bar").contains(link)).toBe(true);
    fireEvent.click(link);

    const drawer = screen.getByRole("dialog");
    expect(within(drawer).getByText("Battle history")).toBeTruthy();
    expect(within(drawer).getByTestId("history-list")).toBeTruthy();
  });
});

describe("the briefing's top line", () => {
  const topic = (id: string, release?: object) => ({
    id,
    title: id,
    objectives: [],
    snapshot: {},
    release,
  });

  it("names the campaign on the way back", () => {
    open({}, { state: "none" });
    expect(screen.getByRole("link", { name: "The long road" })).toBeTruthy();
    expect(screen.queryByText("Back")).toBeNull();
  });

  it("counts the mission among those a player sees", () => {
    h.before = [topic("m0")];
    h.after = [topic("m2"), topic("hidden", { players: "hidden" })];
    open({}, { state: "none" });
    expect(screen.getByText("Mission 2 of 3")).toBeTruthy();
    expect(screen.getByTestId("campaign-progress")).toBeTruthy();
  });

  it("leaves the count out for a hidden mission its author opened", () => {
    h.builderOn = true;
    h.before = [topic("m0")];
    open(
      { release: { status: "draft", players: "hidden" } },
      { state: "none" },
    );
    expect(screen.getByRole("heading", { name: "Second" })).toBeTruthy();
    expect(screen.queryByText(/Mission \d+ of/)).toBeNull();
  });

  it("has no small campaign title above the mission's", () => {
    open({}, { state: "none" });
    expect(screen.getAllByText("The long road")).toHaveLength(1);
  });
});

describe("the briefing's start bar", () => {
  const start = () => screen.getByRole("button", { name: "Start mission" });

  it("holds Start and the difficulty, beside the battle history", () => {
    h.run = { ...h.run, variesByDifficulty: true, canStart: true };
    open({}, { state: "none" });
    const bar = screen.getByTestId("start-bar");
    expect(bar.contains(start())).toBe(true);
    expect(bar.contains(screen.getByTestId("difficulty"))).toBe(true);
  });

  it("keeps Start out of the card when the briefing is long", () => {
    open(
      { briefing: "A very long briefing. ".repeat(500), objectives: ["Win"] },
      { state: "none" },
    );
    const card = screen.getByRole("heading", { name: "Second" }).parentElement
      ?.parentElement as HTMLElement;
    expect(card.contains(screen.getByTestId("prose"))).toBe(true);
    expect(card.contains(start())).toBe(false);
    expect(screen.getByTestId("start-bar").contains(start())).toBe(true);
    // The card scrolls on its own, and the text has no height of its own.
    expect(card.className).toContain("overflow-y-auto");
    expect(screen.getByTestId("prose").className).not.toContain("max-h");
    // Its height comes from a stretched column. A percentage would not apply
    // inside the row, which has only a maximum height (issue #6307).
    expect(card.parentElement?.className).toContain("self-stretch");
    expect(card.parentElement?.className).toContain("flex-col");
    expect(card.className).toContain("min-h-0");
    expect(card.className).not.toContain("max-h-full");
  });

  it("heads the objectives in sentence case", () => {
    open({ objectives: ["Win"] }, { state: "none" });
    expect(screen.getByRole("heading", { name: "Objectives" })).toBeTruthy();
  });
});

describe("what stops the briefing starting", () => {
  /** Whether `node` comes before the start bar in the page. */
  const aboveBar = (node: HTMLElement) =>
    !!(
      node.compareDocumentPosition(screen.getByTestId("start-bar")) &
      Node.DOCUMENT_POSITION_FOLLOWING
    );

  it("is drawn directly above the bar", () => {
    h.run = { ...h.run, error: "The engine would not start", leftOut: ["Ace"] };
    open({}, { state: "none" });
    const error = screen.getByRole("alert");
    expect(error.textContent).toBe("The engine would not start");
    expect(aboveBar(error)).toBe(true);
    expect(aboveBar(screen.getByText("Left out: Ace"))).toBe(true);
    expect(screen.getByTestId("start-bar").contains(error)).toBe(false);
  });
});

describe("the briefing's difficulty picker", () => {
  const picker = () => screen.getByTestId("difficulty") as HTMLButtonElement;

  it.each([
    ["launching", { launching: true }, true],
    ["running", { running: true }, true],
    ["waiting", {}, false],
  ])("is set for a %s mission", (_name, state, disabled) => {
    h.run = { ...h.run, variesByDifficulty: true, ...state };
    open({}, { state: "none" });
    expect(picker().disabled).toBe(disabled);
  });
});

describe("a mission that is not released", () => {
  const locked = { release: { status: "soon", players: "locked" } };
  const hidden = { release: { status: "draft", players: "hidden" } };

  it("says so in place of a locked one's briefing", () => {
    open(locked, { state: "none" });
    expect(screen.getByText("This mission is not released yet.")).toBeTruthy();
    expect(screen.queryByText("Second")).toBeNull();
    fireEvent.click(screen.getByRole("link", { name: "Back" }));
    expect(screen.getByTestId("state")).toBeTruthy();
  });

  it("goes to the campaign's page for a hidden one", () => {
    open(hidden, { state: "none" });
    expect(screen.getByTestId("state").textContent).toBe("null");
    expect(screen.queryByText("Second")).toBeNull();
  });

  it.each([locked, hidden])("is briefed to its author", (mission) => {
    h.builderOn = true;
    open(mission, { state: "none" });
    expect(screen.getByRole("heading", { name: "Second" })).toBeTruthy();
  });

  it("stays shut in a game's campaign with the builder on", () => {
    h.builderOn = true;
    h.source = "game";
    open(locked, { state: "none" });
    expect(screen.getByText("This mission is not released yet.")).toBeTruthy();
  });

  it("says a win was not saved", () => {
    h.builderOn = true;
    h.run = { ...h.run, phase: "victory", nextMission: null };
    open(locked, { state: "none" });
    expect(screen.getByText(/The win was not saved/)).toBeTruthy();
    expect(screen.queryByText(/You finished the campaign/)).toBeNull();
  });
});

describe("progress that cannot be read", () => {
  it("shows why in place of the briefing", () => {
    h.progressError = "progress.json is not valid JSON";
    open({}, { state: "none" });

    expect(screen.getByRole("alert").textContent).toMatch(
      /could not be read.*progress\.json is not valid JSON/,
    );
    expect(screen.queryByRole("heading", { name: "Second" })).toBeNull();
  });
});
