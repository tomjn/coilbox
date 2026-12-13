// @vitest-environment happy-dom
/**
 * The campaign's map view (issue #5928): what it hands `GalaxyView` in each
 * mode, what it shows while the land is built, and which installed game a
 * hand-made map's models are read from.
 */
import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GalaxyView } from "../../conquest/galaxy3d/GalaxyView";
import type { GalaxyDoc } from "../../conquest/model";
import { RUN_DIM } from "../../runlite/galaxyAdapter";
import type { Campaign } from "../model";
import { missionStates } from "../progress";
import {
  CAMPAIGN_ENEMY,
  CAMPAIGN_PLAYER,
  type CampaignMapMode,
} from "./overlay";

const h = vi.hoisted(() => ({
  views: [] as unknown[],
  terrain: {} as { pending: boolean; error?: string },
  scan: vi.fn(),
  games: [] as unknown[],
}));

vi.mock("../../conquest/galaxy3d/GalaxyView", () => ({
  GalaxyView: (props: unknown) => {
    h.views.push(props);
    return null;
  },
}));
vi.mock("../../conquest/useGeneratedTerrainPixels", () => ({
  useGeneratedTerrainPixels: () => h.terrain,
}));
vi.mock("../../content/config", () => ({
  useUnitsyncScan: (enginePath?: string, dataDir?: string) => {
    h.scan(enginePath, dataDir);
    return { data: { games: h.games }, error: null, cancelled: false };
  },
}));
vi.mock("../../play/config", () => ({
  usePreferredTarget: () => ({
    target: { enginePath: "/engine", dataDir: "/data" },
    loading: false,
  }),
}));
vi.mock("../../play/useYieldToGame", () => ({ useYieldToGame: () => true }));
vi.mock("../../general/display", () => ({
  useEffectsEnabled: () => true,
  usePerformanceMode: () => false,
  useReduceMotion: () => true,
}));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (s: TemplateStringsArray) => s[0] }),
}));

const { CampaignMapView } = await import("./CampaignMapView");

const doc = {
  game: { shortname: "tg" },
  playerFactionId: "red",
  factions: [{ id: "red", name: "Red", color: "#ff0000" }],
  nodes: ["a", "b", "c", "d"].map((id) => ({ id, owner: "red" })),
  links: [
    ["a", "b"],
    ["b", "c"],
    ["c", "d"],
  ],
} as unknown as GalaxyDoc;

const campaign = {
  missions: [
    { id: "m0", location: "a" },
    { id: "m1", location: "b" },
    { id: "m2", location: "c" },
  ],
} as Campaign;

const states = (...completedMissionIds: string[]) =>
  missionStates(campaign, { completedMissionIds, updatedAt: "" });

function view(
  props: Partial<ComponentProps<typeof CampaignMapView>> & {
    mode?: CampaignMapMode;
  } = {},
) {
  return (
    <CampaignMapView
      doc={doc}
      campaign={campaign}
      states={states("m0")}
      mode="play"
      selectedId={null}
      onSelect={() => {}}
      focusId={null}
      {...props}
    />
  );
}

const shown = () => h.views.at(-1) as ComponentProps<typeof GalaxyView>;

beforeEach(() => {
  h.views.length = 0;
  h.terrain = { pending: false };
  h.games = [];
  h.scan.mockReset();
});
afterEach(cleanup);

describe("CampaignMapView", () => {
  it("hands the view the overlay in play mode", () => {
    const onSelect = vi.fn();
    render(
      view({
        onSelect,
        selectedId: "b",
        focusId: "a",
        focusBiasX: 0.2,
        className: "stage",
      }),
    );
    expect(shown()).toMatchObject({
      owners: { a: CAMPAIGN_PLAYER, b: CAMPAIGN_ENEMY, c: CAMPAIGN_ENEMY },
      pathLinks: new Set(),
      choiceIds: new Set(["b"]),
      inertIds: new Set(["c", "d"]),
      closedLinks: new Set(["b c", "c d"]),
      emphasis: new Map([
        ["c", { opacity: RUN_DIM.future }],
        ["d", { opacity: RUN_DIM.unreachable }],
      ]),
      laneFlow: true,
      playerFactionId: CAMPAIGN_PLAYER,
      selectedId: "b",
      focusNodeId: "a",
      focusBiasX: 0.2,
      className: "stage",
      paused: true,
      display: { reduceMotion: true, effects: true, performanceMode: false },
    });
    expect(shown().onSelect).toBe(onSelect);
    expect(shown().galaxy.playerFactionId).toBe(CAMPAIGN_PLAYER);
  });

  it("hands the view the overlay in edit mode", () => {
    render(view({ mode: "edit" }));
    expect(shown()).toMatchObject({
      owners: {
        a: CAMPAIGN_PLAYER,
        b: CAMPAIGN_PLAYER,
        c: CAMPAIGN_PLAYER,
        d: "neutral",
      },
      pathLinks: new Set(["a b", "b c"]),
      choiceIds: new Set(),
      inertIds: new Set(),
      closedLinks: new Set(["a b", "b c", "c d"]),
    });
  });

  it("keeps the document while missions are completed and picked", () => {
    const { rerender } = render(view());
    const first = shown();
    rerender(view({ states: states("m0", "m1"), selectedId: "c" }));
    expect(shown().galaxy).toBe(first.galaxy);
    expect(shown().owners).toMatchObject({
      b: CAMPAIGN_PLAYER,
      c: CAMPAIGN_ENEMY,
    });
    expect(shown().pathLinks).toEqual(new Set(["a b"]));
  });

  it("shows that the land is being built", () => {
    h.terrain = { pending: true };
    render(view());
    expect(screen.getByRole("status").textContent).toContain(
      "Building the land…",
    );
    expect(h.views).toHaveLength(0);
  });

  it("says why the land could not be built", () => {
    h.terrain = { pending: false, error: "out of memory" };
    render(view());
    expect(document.body.textContent).toContain(
      "The land of this map could not be built.",
    );
    expect(h.views).toHaveLength(0);
  });

  it("reads a hand-made map's game models from the installed game", () => {
    h.games = [
      {
        name: "Test Game 1.0",
        info: { shortname: "tg" },
        primaryArchive: { name: "tg.sdz" },
      },
    ];
    const models = [{ model: { game: "pinetree" }, pos: [1, 1] }];
    render(view({ doc: { ...doc, models } as unknown as GalaxyDoc }));
    expect(h.scan).toHaveBeenLastCalledWith("/engine", "/data");
    expect(shown().modelSources?.game).toEqual({
      enginePath: "/engine",
      dataDir: "/data",
      gameArchive: "tg.sdz",
    });
  });

  it("hands on opening at the location", () => {
    render(view({ focusId: "b", startFocused: true }));
    expect(shown()).toMatchObject({ focusNodeId: "b", startFocused: true });
  });

  it("draws a backdrop the pointer and the keyboard pass by", () => {
    const { container } = render(
      view({ inert: true, onSelect: undefined, className: "stage" }),
    );
    const wrapper = container.firstElementChild as HTMLElement;
    expect(wrapper.className).toBe("stage");
    expect(wrapper.hasAttribute("inert")).toBe(true);
    expect(shown().className).toBe("absolute inset-0");
    expect(shown().onSelect).toBeUndefined();
  });

  it("draws nothing as a backdrop whose land could not be built", () => {
    h.terrain = { pending: false, error: "out of memory" };
    const { container } = render(view({ inert: true }));
    expect(container.textContent).toBe("");
  });

  it("scans for no games on a map with no game models", () => {
    render(view());
    expect(h.scan).toHaveBeenLastCalledWith(undefined, undefined);
    expect(shown().modelSources).toBeUndefined();
  });
});
