// @vitest-environment happy-dom
/**
 * The player's campaign page (issue #5931): the list with no map, the map with
 * the list as a rail, the two states in between, and opening a mission.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { type ComponentProps, useSyncExternalStore } from "react";
import {
  Link,
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
} from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FOCUS_MS } from "../../conquest/galaxy3d/focus";
import type { Release } from "../../scenario/release";
import type { CampaignMapView } from "../map/CampaignMapView";
import type { CampaignMapState } from "../map/useCampaignMap";
import type { ProgressFile } from "../model";
import { readProgressFile } from "../progress";

/** A progress file holding these records, one playthrough each. */
function progressOf(campaigns: object) {
  return readProgressFile(JSON.stringify({ campaigns }));
}

const h = vi.hoisted(() => ({
  map: { state: "none" } as unknown,
  views: [] as unknown[],
  reduceMotion: false,
  briefingState: undefined as unknown,
  builderOn: false,
  progressError: null as string | null,
  source: "local",
  progress: undefined as unknown,
  listeners: new Set<() => void>(),
  requires: undefined as { id: string; title: string }[] | undefined,
  campaign: {
    id: "c1",
    title: "The long road",
    description: "Across the sector",
    background: "backdrop.png",
    missions: [
      { id: "m0", title: "First", location: "a" },
      { id: "m1", title: "Second", location: "b" },
      { id: "m2", title: "Third", location: "c" },
    ] as {
      id: string;
      title: string;
      location?: string;
      release?: Release;
    }[],
    map: { source: { source: "handmade", id: "reach" } },
    accent: undefined as string | undefined,
  },
}));

vi.mock("@picoframe/frame", async (importActual) => ({
  ...(await importActual<typeof import("@picoframe/frame")>()),
  useHideSidebar: () => {},
}));
vi.mock("../../play/PlayProvider", () => ({
  usePlay: () => ({ running: false, starting: false }),
}));
vi.mock("../run", () => ({ useCampaignLaunching: () => false }));
vi.mock("../campaigns", () => ({
  useCampaigns: () => ({
    campaigns: [
      { campaign: { ...h.campaign, requires: h.requires }, source: h.source },
    ],
    loading: false,
  }),
  useCampaignProgress: () => ({
    progress: useSyncExternalStore(
      (onChange) => {
        h.listeners.add(onChange);
        return () => h.listeners.delete(onChange);
      },
      () => h.progress as ProgressFile,
    ),
    error: h.progressError,
    update: async (change: (file: ProgressFile) => ProgressFile) => {
      h.progress = change(h.progress as ProgressFile);
      for (const listener of h.listeners) listener();
    },
  }),
}));
vi.mock("../listing", () => ({ campaignSourceBadge: () => null }));
vi.mock("../../general/features", () => ({ useFeature: () => h.builderOn }));
vi.mock("../../profile/hidden", () => ({ isProfileHidden: () => false }));
vi.mock("./components/CampaignImage", () => ({
  CampaignIconBox: () => null,
  CampaignImage: () => <span data-testid="background" />,
}));
vi.mock("../map/useCampaignMap", () => ({ useCampaignMap: () => h.map }));
vi.mock("../map/CampaignMapView", () => ({
  CampaignMapView: (props: unknown) => {
    h.views.push(props);
    return <div data-testid="map" />;
  },
}));
vi.mock("../../general/display", () => ({
  useReduceMotion: () => h.reduceMotion,
}));
vi.mock("@lingui/core/macro", () => ({
  plural: (_: number, forms: { other: string }) => forms.other,
}));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (s: TemplateStringsArray) => s[0] }),
  Trans: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const { default: CampaignDetailPage } = await import("./CampaignDetailPage");
const { cameFromMission } = await import("../returnState");

const ready: CampaignMapState = {
  state: "ready",
  doc: {
    nodes: ["a", "b", "c"].map((id) => ({ id })),
  } as Extract<CampaignMapState, { state: "ready" }>["doc"],
};

function Briefing() {
  h.briefingState = useLocation().state;
  const navigate = useNavigate();
  const { missionId = "" } = useParams();
  return (
    <>
      <p>Briefing {missionId}</p>
      <button type="button" onClick={() => navigate(-1)}>
        browser back
      </button>
      <Link to="/campaign/c1" state={cameFromMission(missionId)}>
        Back
      </Link>
      <Link to="/campaign/c1">elsewhere</Link>
    </>
  );
}

function open(map: CampaignMapState) {
  h.map = map;
  return render(
    <MemoryRouter initialEntries={["/campaign/c1"]}>
      <Routes>
        <Route path="/campaign/:id" element={<CampaignDetailPage />} />
        <Route path="/campaign/:id/:missionId" element={<Briefing />} />
      </Routes>
    </MemoryRouter>,
  );
}

const view = () => h.views.at(-1) as ComponentProps<typeof CampaignMapView>;
const briefing = () => screen.queryByText(/^Briefing/)?.textContent;
const clickLocation = (id: string) => act(() => view().onSelect?.(id));
const clickRow = (title: string) => fireEvent.click(screen.getByText(title));
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

beforeEach(() => {
  vi.useFakeTimers();
  h.views.length = 0;
  h.reduceMotion = false;
  h.builderOn = false;
  h.progressError = null;
  h.source = "local";
  h.requires = undefined;
  h.progress = progressOf({
    c1: { completedMissionIds: ["m0"], updatedAt: "" },
  });
  h.campaign.accent = undefined;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("a campaign with no map", () => {
  it("is the list over its background, and a row opens at once", () => {
    open({ state: "none" });
    expect(screen.queryByTestId("map")).toBeNull();
    expect(screen.getByTestId("background")).toBeTruthy();
    clickRow("Second");
    expect(briefing()).toBe("Briefing m1");
  });
});

describe("a campaign with an accent", () => {
  const states: CampaignMapState[] = [{ state: "none" }, ready];
  it.each(states)("recolours its page with the map $state", (map) => {
    h.campaign.accent = "28 90% 55%";
    const { container } = open(map);
    const page = container.querySelector<HTMLElement>("[data-campaign-accent]");
    expect(page).toBe(container.firstElementChild);
    expect(page?.style.getPropertyValue("--color-primary")).toBe(
      "hsl(28 90% 55%)",
    );
  });
});

describe("a campaign with its map ready", () => {
  it("draws the map in play mode in place of the background", () => {
    open(ready);
    expect(screen.queryByTestId("background")).toBeNull();
    expect(view().mode).toBe("play");
    expect(view().focusId).toBeNull();
    expect(screen.getByText("The long road")).toBeTruthy();
    expect(screen.getByText("Third")).toBeTruthy();
  });

  it("tells the map how far the side panel reaches", () => {
    vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockReturnValue(16);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(320);
    open(ready);
    expect(view().frameLeft).toBe(336);
    clickLocation("b");
    wait(FOCUS_MS);
    expect(h.briefingState).toEqual({ frameLeft: 336 });
    vi.restoreAllMocks();
  });

  it("eases in on a clicked location, then opens its mission", () => {
    open(ready);
    clickLocation("b");
    expect(view().focusId).toBe("b");
    wait(FOCUS_MS - 1);
    expect(briefing()).toBeUndefined();
    wait(1);
    expect(briefing()).toBe("Briefing m1");
  });

  it("does the same from the rail, for a complete mission too", () => {
    open(ready);
    clickRow("First");
    expect(view().focusId).toBe("a");
    expect(briefing()).toBeUndefined();
    wait(FOCUS_MS);
    expect(briefing()).toBe("Briefing m0");
  });

  it("does nothing for a locked mission", () => {
    open(ready);
    clickLocation("c");
    clickRow("Third");
    wait(FOCUS_MS);
    expect(view().focusId).toBeNull();
    expect(briefing()).toBeUndefined();
  });

  it("opens at once with reduced motion", () => {
    h.reduceMotion = true;
    open(ready);
    clickLocation("b");
    expect(briefing()).toBe("Briefing m1");
  });

  it("opens a mission that is not placed at once", () => {
    const second = h.campaign.missions[1];
    second.location = "nowhere";
    try {
      open(ready);
      clickRow("Second");
      expect(briefing()).toBe("Briefing m1");
    } finally {
      second.location = "b";
    }
  });
});

describe("coming back from a briefing", () => {
  const leaveFor = (title: string) => {
    open(ready);
    clickRow(title);
    wait(FOCUS_MS);
    h.views.length = 0;
  };

  it.each(["browser back", "Back"])(
    "opens on the mission's location and eases out, by %s",
    (how) => {
      leaveFor("Second");
      clickRow(how);
      expect(view().easeOutFrom).toBe("b");
      expect(view().focusId).toBeNull();
    },
  );

  it("does the same when the briefing opened at once", () => {
    h.reduceMotion = true;
    open(ready);
    clickRow("Second");
    clickRow("browser back");
    expect(view().easeOutFrom).toBe("b");
  });

  it("opens any other way with the intro", () => {
    leaveFor("Second");
    clickRow("elsewhere");
    expect(view().easeOutFrom).toBeUndefined();
  });

  it("forgets the mission once it has shown it", () => {
    leaveFor("Second");
    clickRow("Back");
    clickRow("First");
    wait(FOCUS_MS);
    h.views.length = 0;
    clickRow("browser back");
    expect(view().easeOutFrom).toBe("a");
    // Back past that visit to the briefing, then forward onto the page again.
    clickRow("Second");
    wait(FOCUS_MS);
    clickRow("elsewhere");
    expect(view().easeOutFrom).toBeUndefined();
  });

  it("is not set on a first visit", () => {
    open(ready);
    expect(view().easeOutFrom).toBeUndefined();
  });
});

describe("a campaign whose map is not there yet", () => {
  it("lists the missions under a notice naming a missing map", () => {
    open({ state: "missing", title: "Iron Reach" });
    expect(screen.queryByTestId("map")).toBeNull();
    expect(screen.getByText("Iron Reach")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Operations" })).toBeTruthy();
    clickRow("Second");
    expect(briefing()).toBe("Briefing m1");
  });

  it("shows the side panel on an empty stage while the map loads", () => {
    open({ state: "loading" });
    expect(screen.queryByTestId("map")).toBeNull();
    expect(screen.queryByTestId("background")).toBeNull();
    expect(screen.getByText("The long road")).toBeTruthy();
  });
});

describe("a locked campaign", () => {
  const chapterOne = { id: "chapter-1", title: "Chapter one" };

  it("shows the notice in place of its page, naming what to finish", () => {
    h.requires = [chapterOne];
    open({ state: "none" });
    expect(
      screen.getByText("Finish these campaigns to unlock this one:"),
    ).toBeTruthy();
    expect(screen.getByText("Chapter one")).toBeTruthy();
    expect(screen.getByText("(not installed)")).toBeTruthy();
    expect(screen.queryByText("First")).toBeNull();
  });

  it("opens for its author while the builder is on", () => {
    h.requires = [chapterOne];
    h.builderOn = true;
    open({ state: "none" });
    expect(screen.queryByText(/Finish these campaigns/)).toBeNull();
    expect(screen.getByText("First")).toBeTruthy();
  });

  it("stays shut for a bundled campaign while the builder is on", () => {
    h.requires = [chapterOne];
    h.builderOn = true;
    h.source = "bundled";
    open({ state: "none" });
    expect(screen.getByText(/Finish these campaigns/)).toBeTruthy();
  });

  it("is the normal page for a campaign with no requirements", () => {
    open({ state: "none" });
    expect(screen.queryByText(/Finish these campaigns/)).toBeNull();
    expect(screen.getByText("First")).toBeTruthy();
  });
});

describe("progress that cannot be read", () => {
  it("shows why in place of the missions, even for a locked campaign", () => {
    h.progressError = "progress.json is not valid JSON";
    h.requires = [{ id: "c0", title: "The first road" }];
    open({ state: "none" });

    expect(screen.getByRole("alert").textContent).toMatch(
      /could not be read.*progress\.json is not valid JSON/,
    );
    expect(screen.queryByRole("list")).toBeNull();
  });
});

describe("the playthroughs drawer", () => {
  const button = () => screen.queryByRole("button", { name: "Playthroughs" });
  const locked = (title: string) =>
    screen.getByText(title).closest("li")?.getAttribute("aria-disabled");

  it.each([
    ["the list layout", { state: "none" } as CampaignMapState],
    ["the map layout", ready],
  ])("opens from %s", (_, map) => {
    open(map);
    fireEvent.click(button() as HTMLElement);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("changes the mission rows behind it on a switch", async () => {
    h.progress = progressOf({
      c1: {
        activeId: "1",
        playthroughs: [
          { id: "1", completedMissionIds: ["m0"], updatedAt: "" },
          { id: "2", completedMissionIds: [], updatedAt: "" },
        ],
      },
    });
    open({ state: "none" });
    expect(locked("Third")).toBe("true");
    expect(locked("Second")).toBeNull();

    fireEvent.click(button() as HTMLElement);
    const other = within(screen.getByRole("dialog"))
      .getAllByRole("listitem")[1]
      .querySelector("button") as HTMLElement;
    await act(async () => {
      fireEvent.click(other);
    });
    expect(locked("Second")).toBe("true");
  });

  it("has no button for a campaign nobody has played", () => {
    h.progress = progressOf({});
    open({ state: "none" });
    expect(button()).toBeNull();
  });
});

describe("missions that are not released", () => {
  const original = h.campaign.missions;
  const locations = ["a", "b", "c"];
  beforeEach(() => {
    h.campaign.missions = [
      { id: "m0", title: "First", location: "a" },
      {
        id: "m1",
        title: "Secret",
        location: "b",
        release: { status: "draft", players: "hidden" },
      },
      {
        id: "m2",
        title: "Later",
        location: locations[2],
        release: { status: "soon", players: "locked" },
      },
      { id: "m3", title: "Last" },
    ];
  });
  afterEach(() => {
    h.campaign.missions = original;
  });

  const row = (title: string) =>
    screen.getByText(title).closest("li") as HTMLElement;
  const layouts: [string, CampaignMapState][] = [
    ["the list", { state: "none" }],
    ["the map", ready],
  ];

  it.each(layouts)("shows a player no hidden one in %s", (_, map) => {
    open(map);
    expect(screen.queryByText("Secret")).toBeNull();
    // The count leaves out the hidden one and the locked one.
    expect(screen.getByText("1/2 missions complete")).toBeTruthy();
    expect(row("Later").getAttribute("aria-disabled")).toBe("true");
    expect(within(row("Later")).getByText("Coming soon")).toBeTruthy();
    expect(within(row("Later")).queryByText("Hidden")).toBeNull();
    expect(row("Later").textContent?.startsWith("2")).toBe(true);
    // The locked one does not block the mission after it.
    expect(row("Last").getAttribute("aria-disabled")).toBeNull();
    clickRow("Later");
    wait(FOCUS_MS);
    expect(briefing()).toBeUndefined();
  });

  it("draws the map without the hidden one", () => {
    open(ready);
    expect(view().campaign.missions.map((m) => m.id)).toEqual([
      "m0",
      "m2",
      "m3",
    ]);
    clickLocation("c");
    wait(FOCUS_MS);
    expect(briefing()).toBeUndefined();
  });

  it.each(layouts)("lets the author open either from %s", (_, map) => {
    h.builderOn = true;
    open(map);
    expect(screen.getByText("1/2 missions complete")).toBeTruthy();
    const secret = within(row("Secret"));
    expect(secret.getByText("Draft")).toBeTruthy();
    expect(secret.getByText("Hidden")).toBeTruthy();
    // No number, so the others read as they do for a player.
    expect(row("Secret").textContent?.startsWith("Secret")).toBe(true);
    expect(row("Later").textContent?.startsWith("2")).toBe(true);
    clickRow("Secret");
    wait(FOCUS_MS);
    expect(briefing()).toBe("Briefing m1");
  });

  it("opens a locked one for its author from the map", () => {
    h.builderOn = true;
    open(ready);
    clickLocation("c");
    wait(FOCUS_MS);
    expect(briefing()).toBe("Briefing m2");
  });

  it("gives no author's view of a game's campaign", () => {
    h.builderOn = true;
    h.source = "game";
    open({ state: "none" });
    expect(screen.queryByText("Secret")).toBeNull();
    expect(row("Later").getAttribute("aria-disabled")).toBe("true");
  });
});
