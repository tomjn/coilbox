// @vitest-environment happy-dom
/**
 * The two irreversible things a mission row offers: removing the mission
 * (issue #2192) and re-copying its scenario (issue #2199).
 *
 * The trash button used to remove the mission on the first click, and delete
 * its panorama from disk with it, so a misclick on the row next to Edit threw
 * away a briefing, objectives and an attached scenario. The half of that worth
 * pinning is the cancel: the mission has to survive, and so does the file,
 * because the file is the part nothing can bring back.
 *
 * Updating the scenario is the same shape of loss in a quieter form. A mission
 * plays its own copy, and once the builder's document has moved on the copy is
 * the only one of itself, so the case worth pinning is which document ends up
 * saved and when the action is offered at all.
 *
 * Copying a mission is the reverse of both (issue #2196), and it changes what
 * removal can promise: two missions in one campaign read one media folder, so
 * the copy plays the original's files and neither one's removal takes them.
 *
 * The next thing here is what the page says about its own writes (issue
 * #2198). It saves as you go and never asks, so the case that has to hold is
 * the refused write: an indicator that can only ever say "Saved" is worse than
 * no indicator, because it is believed.
 *
 * And because it saves as you go, two writes can be asked for close enough
 * together to be in flight at once (issue #2221). Every one of them writes the
 * whole document, so the order they land in decides what the file is left
 * holding, and the last one asked for has to be the last one written.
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
import {
  createMemoryRouter,
  MemoryRouter,
  Route,
  type RouteObject,
  RouterProvider,
  Routes,
  useParams,
} from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The drawer is the app shell's, and nothing opened in it bears on removal.
// `open` is a spy, not a no-op, because the end-of-list add row (issue #2268)
// has to be shown calling the very same picker as the section header.
const { drawerOpen } = vi.hoisted(() => ({ drawerOpen: vi.fn() }));
vi.mock("@picoframe/frame", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
  useDrawer: () => ({ open: drawerOpen, close: () => {}, isOpen: false }),
}));

// The campaign comes off disk through the plugin, and the writes go back the
// same way. Both stand in, so what is asserted is what the page asked for.
const {
  campaignSave,
  campaignMediaDelete,
  useCampaigns,
  useScenarios,
  refreshCampaigns,
  useUnitsyncThumbnails,
} = vi.hoisted(() => ({
  campaignSave: vi.fn(async (_args: { id: string; json: string }) => ({})),
  campaignMediaDelete: vi.fn(
    async (_args: { campaignId: string; file: string }) => ({
      deleted: true,
      from: "media" as const,
    }),
  ),
  useCampaigns: vi.fn(),
  useScenarios: vi.fn(),
  refreshCampaigns: vi.fn(async () => []),
  useUnitsyncThumbnails: vi.fn(() => ({ thumbs: new Map() })),
}));
vi.mock("../bindings", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("../bindings")),
  campaignSave,
  campaignMediaDelete,
}));
const { getCachedCampaign } = vi.hoisted(() => ({
  getCachedCampaign: vi.fn((_id: string): unknown => undefined),
}));
vi.mock("../campaigns", () => ({
  useCampaigns,
  refreshCampaigns,
  getCachedCampaign,
}));
// What the scenario builder holds, which is the other half of every staleness
// question this page asks.
vi.mock("@/scenario/scenarios", () => ({ useScenarios }));
vi.mock("@/play/presets", () => ({
  useSkirmishPresets: () => ({ presets: [] }),
}));
vi.mock("@/play/config", () => ({ usePreferredTarget: () => ({}) }));
vi.mock("@/content/config", () => ({
  useUnitsyncThumbnails,
  useUnitsyncScan: () => ({ data: undefined }),
}));
// Both reach for stored media through the coilbox:// protocol, which a test has
// no business standing up, and neither is part of removing a mission.
// The field itself reaches for stored media through the coilbox:// protocol,
// which a test has no business standing up. It still renders its label, because
// whether the icon and background pickers are on the page at all is the whole
// of issue #2194.
// What each picker calls when its import ends, as the render that is on screen
// handed it over.
const { pickers } = vi.hoisted(() => ({
  pickers: new Map<string, (ref: { kind: "file"; file: string }) => void>(),
}));
vi.mock("./components/CampaignImage", () => ({
  CampaignImage: () => null,
  CampaignImageField: ({
    label,
    gameName,
    onChange,
  }: {
    label: string;
    gameName?: string;
    onChange: (ref: { kind: "file"; file: string }) => void;
  }) => {
    pickers.set(label, onChange);
    return <div data-game={gameName}>{label} picker</div>;
  },
}));
vi.mock("./components/PanoramaScroller", () => ({
  PanoramaScroller: () => null,
}));
// Reads the unit builder's library and the workshop's settings, neither of
// which these tests are about. `CampaignUnits.dom.test.tsx` covers it.
vi.mock("./components/CampaignUnits", () => ({
  CampaignUnits: () => null,
}));

// The Map section's selects, as native ones, which take the same props.
vi.mock("@/components/OptionSelect", () => ({
  OptionSelect: ({
    value,
    onValueChange,
    options,
  }: {
    value: string;
    onValueChange: (v: string) => void;
    options: { value: string; label: string; disabled?: boolean }[];
  }) => (
    <select value={value} onChange={(e) => onValueChange(e.target.value)}>
      {options.map((o) => (
        <option key={o.value} value={o.value} disabled={o.disabled}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));
// The hand-made library is the plugin's folders and the installed games.
const { handmade, loadHandmadeMap, importHandmadeMap, openDialog } = vi.hoisted(
  () => ({
    handmade: {
      id: "isles",
      title: "The Isles",
      handmade: { mapId: "isles", fingerprint: "abc" },
      nodes: [],
    },
    loadHandmadeMap: vi.fn(),
    importHandmadeMap: vi.fn(),
    openDialog: vi.fn(),
  }),
);
vi.mock("../../conquest/handmade/useHandmadeMaps", () => ({
  refreshHandmadeMaps: async () => {},
  useHandmadeMaps: () => ({
    maps: [
      { id: "isles", title: "The Isles", source: "imported" },
      { id: "fens", title: "The Fens", source: "game" },
    ],
    loading: false,
    savedLoading: false,
  }),
  useHandmadeMap: (id: string | undefined) => ({
    loading: false,
    result: id ? { ok: true, doc: handmade } : undefined,
  }),
}));
vi.mock("../../conquest/handmade/library", async () => ({
  ...(await vi.importActual<Record<string, unknown>>(
    "../../conquest/handmade/library",
  )),
  loadHandmadeMap,
  importHandmadeMap,
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: openDialog }));

// The 3D map, which needs WebGL. `CampaignMapView.dom.test.tsx` covers it.
// Each location is a button here, to click as a player of the real map would.
vi.mock("../map/CampaignMapView", () => ({
  CampaignMapView: ({
    doc,
    mode,
    selectedId,
    onSelect,
  }: {
    doc: { nodes: { id: string; name: string }[] };
    mode: string;
    selectedId: string | null;
    onSelect: (id: string | null) => void;
  }) => (
    <>
      <div data-testid="campaign-map">
        {mode} {doc.nodes.length}
      </div>
      {doc.nodes.map((node) => (
        <button
          type="button"
          key={node.id}
          aria-pressed={node.id === selectedId}
          onClick={() => onSelect(node.id)}
        >
          on the map: {node.name}
        </button>
      ))}
    </>
  ),
}));

import { choose, chosenValueOf } from "@/components/pictureChoiceTestkit";
import { newScenario } from "@/scenario/create";
import type { Scenario } from "@/scenario/model";
import { resetCampaignDocuments } from "../campaignDocuments";
import { resolveCampaignMap } from "../map/resolve";
import { attachScenario } from "../missionScenario";
import type { Campaign, CampaignMission } from "../model";
import CampaignEditPage, { duplicateMission } from "./CampaignEditPage";

const source = { ...newScenario("Beachhead"), id: "beachhead" };

/** A mission with real authoring on it, including an imported panorama. */
function mission(): CampaignMission {
  return attachScenario(
    {
      id: "m1",
      title: "Beachhead",
      briefing: "Take the shore before dawn.",
      objectives: ["Hold the beach"],
      panorama: { kind: "file", file: "shore.jpg" },
      snapshot: source.setup,
      disabledUnits: ["armbrtha"],
      skippable: false,
    },
    source,
  );
}

/** A mission with nothing on it but an id and a title, for order questions. */
function plain(id: string, title: string): CampaignMission {
  return {
    id,
    title,
    briefing: "",
    objectives: [],
    snapshot: source.setup,
    disabledUnits: [],
    skippable: false,
  };
}

function campaign(
  missions: CampaignMission[],
  art: Partial<Campaign> = {},
): Campaign {
  return {
    schemaVersion: 1,
    id: "c1",
    type: "ta",
    title: "Landfall",
    description: "",
    missions,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...art,
  };
}

function show(
  missions: CampaignMission[],
  stored: Scenario[] = [],
  art: Partial<Campaign> = {},
  storedSource?: "local",
) {
  useCampaigns.mockReturnValue({
    campaigns: [{ campaign: campaign(missions, art), source: "local" }],
    loading: false,
    error: null,
  });
  useScenarios.mockReturnValue({
    scenarios: stored.map((scenario) => ({ scenario, source: storedSource })),
    loading: false,
  });
  render(
    <MemoryRouter initialEntries={["/campaign-builder/c1"]}>
      <Routes>
        <Route path="/campaign-builder/:id" element={<CampaignEditPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

/** The missions the page last asked the plugin to store. */
function savedMissions(): CampaignMission[] {
  const last = campaignSave.mock.calls.at(-1)?.[0];
  if (!last) throw new Error("nothing was saved");
  return (JSON.parse(last.json) as Campaign).missions;
}

beforeEach(() => {
  resetCampaignDocuments();
  campaignSave.mockClear();
  campaignMediaDelete.mockClear();
  refreshCampaigns.mockClear();
  drawerOpen.mockClear();
  useUnitsyncThumbnails.mockReturnValue({ thumbs: new Map() });
  // The Presentation disclosure remembers itself in localStorage, which
  // outlives a render, so each test starts from "never chosen".
  localStorage.clear();
});

afterEach(() => {
  cleanup();
});

/**
 * The open confirmation popover. The row behind it now says what the mission
 * holds too (issue #2195), in the same words, so a count asked for here has to
 * be asked for inside the popover or it matches twice.
 */
function confirmation(): HTMLElement {
  const heading = screen.getByText(/^Remove .+\?$/);
  const content = heading.closest("[data-slot='popover-content']");
  if (!content) throw new Error("the confirmation is not open");
  return content as HTMLElement;
}

describe("removing a campaign mission", () => {
  it("asks first, and says what the mission holds", () => {
    show([mission()]);

    fireEvent.click(screen.getByRole("button", { name: "Remove Beachhead" }));

    expect(screen.getByText("Remove Beachhead?")).toBeTruthy();
    expect(screen.getByText("its briefing")).toBeTruthy();
    expect(within(confirmation()).getByText("1 objective")).toBeTruthy();
    expect(within(confirmation()).getByText("1 unit restriction")).toBeTruthy();
    expect(screen.getByText("its panorama, deleted from disk")).toBeTruthy();
    expect(screen.getByText(/copy of the scenario "Beachhead"/)).toBeTruthy();
    // Nothing has happened yet: the mission is still in the list, and the
    // panorama is still on disk.
    expect(screen.getByText("1. Beachhead")).toBeTruthy();
    expect(campaignSave).not.toHaveBeenCalled();
    expect(campaignMediaDelete).not.toHaveBeenCalled();
  });

  it("leaves the mission and its panorama alone when the answer is no", () => {
    show([mission()]);

    fireEvent.click(screen.getByRole("button", { name: "Remove Beachhead" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByText("Remove Beachhead?")).toBeNull();
    expect(screen.getByText("1. Beachhead")).toBeTruthy();
    expect(campaignMediaDelete).not.toHaveBeenCalled();
    expect(campaignSave).not.toHaveBeenCalled();
  });

  it("removes the mission and deletes its panorama once confirmed", async () => {
    show([mission()]);

    fireEvent.click(screen.getByRole("button", { name: "Remove Beachhead" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    // The panorama goes once the document that stops naming it is on disk, so
    // the delete is what there is to wait for (issue #2232).
    await vi.waitFor(() =>
      expect(campaignMediaDelete).toHaveBeenCalledWith({
        campaignId: "c1",
        file: "shore.jpg",
      }),
    );

    expect(savedMissions()).toEqual([]);
    expect(screen.queryByText("1. Beachhead")).toBeNull();
  });

  /**
   * The panorama was the only slot the removal ever cleaned up, and the command
   * it used could not reach the folder audio and video go into, so a voiceover
   * or a cutscene stayed on disk with nothing left naming it (issue #2210).
   */
  it("takes the side graphic, voiceover and cutscene with it", async () => {
    show([
      {
        ...mission(),
        sideGraphic: { kind: "file", file: "emblem.png" },
        voiceover: { kind: "file", file: "brief.ogg" },
        cutscene: { kind: "file", file: "intro.mp4" },
      },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Remove Beachhead" }));
    // The confirmation has to name them, or it is quietly deleting more than
    // it said it would.
    expect(
      screen.getByText(
        "its panorama, side graphic, briefing voiceover and intro cutscene, deleted from disk",
      ),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await vi.waitFor(() =>
      expect(campaignMediaDelete).toHaveBeenCalledTimes(4),
    );

    expect(campaignMediaDelete.mock.calls.map(([a]) => a.file)).toEqual([
      "shore.jpg",
      "emblem.png",
      "brief.ogg",
      "intro.mp4",
    ]);
  });

  it("does not claim a mission holds what it does not", () => {
    show([
      {
        id: "m2",
        title: "Empty",
        briefing: "",
        objectives: [],
        snapshot: source.setup,
        disabledUnits: [],
        skippable: false,
      },
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Remove Empty" }));

    expect(
      screen.getByText(/nothing has been written on this mission/),
    ).toBeTruthy();
  });
});

const ATTACHED_AT = "2026-01-01T00:00:00.000Z";
const STORED_AT = "2026-06-01T00:00:00.000Z";

/** The scenario as the mission copied it: one zone, on Comet Catcher. */
const asAttached: Scenario = {
  ...source,
  updatedAt: ATTACHED_AT,
  setup: { ...source.setup, gameName: "BAR 1.0", mapName: "Comet Catcher" },
  zones: [
    {
      id: "landing",
      name: "Landing",
      shape: "circle",
      center: { x: 512, z: 512 },
      radius: 300,
    },
  ],
};

/** The same scenario after the builder went on editing it: the zone is gone. */
const asStored: Scenario = { ...asAttached, updatedAt: STORED_AT, zones: [] };

/** A mission carrying a copy of `scenario`, with authoring of its own on top. */
function scenarioMission(scenario: Scenario): CampaignMission {
  return attachScenario(
    {
      id: "m1",
      title: "Beachhead",
      briefing: "Take the shore before dawn.",
      objectives: ["Hold the beach"],
      snapshot: scenario.setup,
      disabledUnits: [],
      skippable: false,
    },
    scenario,
  );
}

const STALE = "The scenario has been edited since this copy was attached.";
const UPDATE = "Update to latest: Beachhead";

describe("re-copying a mission's scenario", () => {
  it("offers the update beside the warning that says it is needed", () => {
    show([scenarioMission(asAttached)], [asStored]);

    expect(screen.getByText(STALE)).toBeTruthy();
    expect(screen.getByRole("button", { name: UPDATE })).toBeTruthy();
  });

  it("offers nothing when the copy is the scenario the builder holds", () => {
    show([scenarioMission(asAttached)], [asAttached]);

    expect(screen.queryByText(STALE)).toBeNull();
    expect(screen.queryByRole("button", { name: UPDATE })).toBeNull();
  });

  it("offers nothing when the source scenario is gone", () => {
    // Nothing to copy from, so a button here could only fail. The mission plays
    // its own copy and that is the whole of the story.
    show([scenarioMission(asAttached)], []);

    expect(screen.queryByText(STALE)).toBeNull();
    expect(screen.queryByRole("button", { name: UPDATE })).toBeNull();
  });

  it("says what the copy loses before anything is written", () => {
    show([scenarioMission(asAttached)], [asStored]);

    fireEvent.click(screen.getByRole("button", { name: UPDATE }));

    expect(
      screen.getByText(/no other copy of what the mission is playing/),
    ).toBeTruthy();
    // The counts are the concrete part: one zone now, none afterwards.
    expect(
      screen.getByText(/0 unit placements · 1 zone · 0 triggers/),
    ).toBeTruthy();
    expect(
      screen.getByText(/0 unit placements · 0 zones · 0 triggers/),
    ).toBeTruthy();
    expect(campaignSave).not.toHaveBeenCalled();
  });

  it("keeps the mission's own copy when the answer is no", () => {
    show([scenarioMission(asAttached)], [asStored]);

    fireEvent.click(screen.getByRole("button", { name: UPDATE }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.getByText(STALE)).toBeTruthy();
    expect(campaignSave).not.toHaveBeenCalled();
  });

  it("replaces the copy once confirmed, keeping the mission's own fields", async () => {
    show([scenarioMission(asAttached)], [asStored]);

    fireEvent.click(screen.getByRole("button", { name: UPDATE }));
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    await vi.waitFor(() => expect(campaignSave).toHaveBeenCalled());

    const saved = savedMissions()[0];
    expect(saved.scenario?.updatedAt).toBe(STORED_AT);
    expect(saved.scenario?.zones).toEqual([]);
    expect(saved.title).toBe("Beachhead");
    expect(saved.briefing).toBe("Take the shore before dawn.");
    expect(saved.objectives).toEqual(["Hold the beach"]);
    // The row has caught up, so there is nothing left to warn about.
    expect(screen.queryByText(STALE)).toBeNull();
  });

  it("warns when the update moves the mission to another map", () => {
    const moved: Scenario = {
      ...asStored,
      setup: { ...asStored.setup, mapName: "Red Comet" },
    };
    show([scenarioMission(asAttached)], [moved]);

    fireEvent.click(screen.getByRole("button", { name: UPDATE }));

    expect(
      screen.getByText(
        /The mission's map changes from Comet Catcher to Red Comet\./,
      ),
    ).toBeTruthy();
  });
});

/**
 * Copying a mission (issue #2196). A variant of a mission, an easier one or one
 * on another map, used to mean going back to the picker and re-typing the
 * briefing, the objectives and the restrictions.
 *
 * Three things decide whether the copy is any use. Where it lands, because
 * array order is play order. What it shares with the original, because the two
 * sit in one campaign and so in one media folder. And what it does not share,
 * because a scenario document held by two missions at once is one in-place edit
 * away from changing a mission nobody was editing.
 */
describe("duplicating a campaign mission", () => {
  it("puts the copy directly after the original, not at the end", async () => {
    show([plain("m1", "Beachhead"), plain("m2", "Ridge"), plain("m3", "Dam")]);

    fireEvent.click(screen.getByRole("button", { name: "Duplicate Ridge" }));
    await vi.waitFor(() => expect(campaignSave).toHaveBeenCalled());

    expect(savedMissions().map((m) => m.title)).toEqual([
      "Beachhead",
      "Ridge",
      "Copy of Ridge",
      "Dam",
    ]);
    // And the list on screen agrees about the numbering, which is what an
    // author reads the play order off.
    expect(screen.getByText("3. Copy of Ridge")).toBeTruthy();
    expect(screen.getByText("4. Dam")).toBeTruthy();
  });

  it("counts up rather than making two rows read the same", async () => {
    show([plain("m1", "Ridge")]);

    fireEvent.click(screen.getByRole("button", { name: "Duplicate Ridge" }));
    await vi.waitFor(() => expect(campaignSave).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Duplicate Ridge" }));
    await vi.waitFor(() => expect(savedMissions()).toHaveLength(3));

    expect(savedMissions().map((m) => m.title)).toEqual([
      "Ridge",
      "Copy of Ridge (2)",
      "Copy of Ridge",
    ]);
  });

  it("carries the authoring over and leaves the original alone", async () => {
    show([mission()]);

    fireEvent.click(
      screen.getByRole("button", { name: "Duplicate Beachhead" }),
    );
    await vi.waitFor(() => expect(campaignSave).toHaveBeenCalled());

    const [original, copy] = savedMissions();
    expect(original).toEqual(mission());
    expect(copy.briefing).toBe("Take the shore before dawn.");
    expect(copy.objectives).toEqual(["Hold the beach"]);
    expect(copy.disabledUnits).toEqual(["armbrtha"]);
    expect(copy.scenario?.id).toBe("beachhead");
    // A fresh id, or the document will not parse back off disk at all.
    expect(copy.id).not.toBe(original.id);
  });

  /**
   * Both missions live in one campaign, so both read one `images/<id>/` folder.
   * Sharing the file is what makes the copy show the original's panorama
   * without a second set of bytes, and removing either mission afterwards is
   * safe because the delete asks what the whole document still names.
   */
  it("shares the original's stored files rather than writing them again", async () => {
    show([mission()]);

    fireEvent.click(
      screen.getByRole("button", { name: "Duplicate Beachhead" }),
    );
    await vi.waitFor(() => expect(campaignSave).toHaveBeenCalled());

    expect(savedMissions().map((m) => m.panorama)).toEqual([
      { kind: "file", file: "shore.jpg" },
      { kind: "file", file: "shore.jpg" },
    ]);
    expect(campaignMediaDelete).not.toHaveBeenCalled();
  });

  it("says a shared file stays when one of the two is removed", async () => {
    show([mission()]);

    fireEvent.click(
      screen.getByRole("button", { name: "Duplicate Beachhead" }),
    );
    await vi.waitFor(() => expect(campaignSave).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Remove Beachhead" }));

    // The old wording promised the panorama went off disk, which the copy makes
    // untrue: it still plays the same file.
    expect(
      screen.getByText(
        "its panorama, kept on disk because another mission uses the same file",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("its panorama, deleted from disk")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await vi.waitFor(() => expect(savedMissions()).toHaveLength(1));
    expect(campaignMediaDelete).not.toHaveBeenCalled();
  });

  it("stops calling an orphaned scenario the only copy once it is not", async () => {
    // Nothing in the scenario builder, so the mission's own copy is the last
    // one there is, until a second mission carries it too.
    show([scenarioMission(asAttached)], []);

    fireEvent.click(screen.getByRole("button", { name: "Remove Beachhead" }));
    expect(screen.getByText(/the only copy of the scenario/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    fireEvent.click(
      screen.getByRole("button", { name: "Duplicate Beachhead" }),
    );
    await vi.waitFor(() => expect(campaignSave).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "Remove Beachhead" }));

    expect(screen.queryByText(/the only copy of the scenario/)).toBeNull();
    expect(screen.getByText(/which another mission also carries/)).toBeTruthy();
  });

  /**
   * The scenario is the one thing that must not be shared. It is a whole
   * document, and two missions holding the same object means an edit made in
   * place on one lands on both.
   */
  it("gives the copy a scenario of its own", () => {
    const original = mission();
    const copy = duplicateMission(original, [original.title]);

    expect(copy.scenario).toEqual(original.scenario);
    expect(copy.scenario).not.toBe(original.scenario);
    expect(copy.snapshot).not.toBe(original.snapshot);
    expect(copy.objectives).not.toBe(original.objectives);
  });
});

const SAVED = /^Saved \d{1,2}:\d{2}/;
const NOT_SAVED = "Not saved. Closing coilbox could lose the change.";
const REFUSED = "the campaign folder is read-only";

/** The title box, which edits as it is typed in and writes on blur. */
function titleBox(): HTMLElement {
  return screen.getByLabelText("Campaign title");
}

/** Type into the title box and leave it, which writes the change. */
function typeTitleAndLeave() {
  fireEvent.change(titleBox(), { target: { value: "Landfall II" } });
  fireEvent.blur(titleBox());
}

describe("saying whether an edit reached disk", () => {
  it("says nothing until something has been written", () => {
    show([]);

    expect(screen.queryByText(SAVED)).toBeNull();
    expect(screen.queryByText("Saving…")).toBeNull();
    expect(screen.queryByText("Unsaved changes")).toBeNull();
  });

  it("calls a typed-in title unsaved until the box is left", () => {
    show([]);

    fireEvent.change(titleBox(), { target: { value: "Landfall II" } });

    expect(screen.getByText("Unsaved changes")).toBeTruthy();
    expect(campaignSave).not.toHaveBeenCalled();
  });

  it("says it is saving while the write is in flight, then names the time", async () => {
    let finish: (() => void) | undefined;
    campaignSave.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({});
        }),
    );
    show([]);

    fireEvent.change(titleBox(), { target: { value: "Landfall II" } });
    fireEvent.blur(titleBox());

    expect(await screen.findByText("Saving…")).toBeTruthy();
    expect(screen.queryByText(SAVED)).toBeNull();

    finish?.();
    expect(await screen.findByText(SAVED)).toBeTruthy();
    expect(screen.queryByText("Saving…")).toBeNull();
  });

  // Opening an imported campaign puts the cursor in this box, and an author
  // who clicks in and out would otherwise stamp it as edited (issue #6216).
  it("writes nothing when the title box is left with nothing typed", async () => {
    show([]);

    fireEvent.blur(titleBox());
    fireEvent.blur(screen.getByLabelText("Description"));
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(campaignSave).not.toHaveBeenCalled();
    expect(screen.queryByText(SAVED)).toBeNull();
  });

  it("writes once for a typed title, and not again when the box is left a second time", async () => {
    show([]);

    typeTitleAndLeave();
    await screen.findByText(SAVED);
    fireEvent.blur(titleBox());
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(campaignSave).toHaveBeenCalledTimes(1);
  });

  // Any write that finishes used to say Saved, even when the text was typed
  // after it started, and leaving the box then wrote nothing.
  it("saves a title typed while another write was open, once that write is done", async () => {
    let finish: (() => void) | undefined;
    campaignSave.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({});
        }),
    );
    show([mission()]);
    fireEvent.click(screen.getByRole("button", { name: "Remove Beachhead" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await screen.findByText("Saving…");

    fireEvent.change(titleBox(), { target: { value: "Landfall II" } });
    finish?.();
    await waitFor(() => expect(screen.queryByText("Saving…")).toBeNull());
    expect(screen.queryByText(SAVED)).toBeNull();
    expect(screen.getByText("Unsaved changes")).toBeTruthy();

    fireEvent.blur(titleBox());

    expect(await screen.findByText(SAVED)).toBeTruthy();
    expect(campaignSave).toHaveBeenCalledTimes(2);
    const written = campaignSave.mock.calls.at(-1)?.[0];
    expect(JSON.parse(written?.json ?? "{}").title).toBe("Landfall II");
  });

  it("still tries a failed write again when the box is left", async () => {
    campaignSave.mockRejectedValueOnce(new Error(REFUSED));
    show([]);
    typeTitleAndLeave();
    await screen.findByText(NOT_SAVED);

    fireEvent.blur(titleBox());

    expect(await screen.findByText(SAVED)).toBeTruthy();
    expect(campaignSave).toHaveBeenCalledTimes(2);
  });

  it("does not claim a refused write saved, and says what it costs", async () => {
    campaignSave.mockRejectedValueOnce(new Error(REFUSED));
    show([]);

    typeTitleAndLeave();

    expect(await screen.findByText(NOT_SAVED)).toBeTruthy();
    expect(screen.queryByText(SAVED)).toBeNull();
    // The reason the plugin gave, which the indicator has no room for.
    expect(screen.getByText(REFUSED)).toBeTruthy();
  });

  it("writes the document again on retry, and says so once it lands", async () => {
    campaignSave.mockRejectedValueOnce(new Error(REFUSED));
    show([]);

    fireEvent.change(titleBox(), { target: { value: "Landfall II" } });
    fireEvent.blur(titleBox());
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));

    expect(await screen.findByText(SAVED)).toBeTruthy();
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
    // The retry carries the edit that failed, not the document as stored.
    const written = campaignSave.mock.calls.at(-1)?.[0];
    expect(JSON.parse(written?.json ?? "{}").title).toBe("Landfall II");
    // And the reason for the failed write is gone with it.
    expect(screen.queryByText(REFUSED)).toBeNull();
  });

  it("keeps the failure up while the write that failed is the last one", async () => {
    campaignSave.mockRejectedValueOnce(new Error(REFUSED));
    show([]);

    typeTitleAndLeave();
    await screen.findByText(NOT_SAVED);

    // Nothing else has been asked for, so nothing may quietly clear this.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByText(NOT_SAVED)).toBeTruthy();
  });

  it("reports the save, not the list refresh that failed after it", async () => {
    // The campaign list is a separate read. Failing it leaves other views
    // stale, and telling the author their edit did not save would be a lie
    // that sends them to retry a write that worked.
    refreshCampaigns.mockRejectedValueOnce(new Error("list read failed"));
    show([]);

    typeTitleAndLeave();

    expect(await screen.findByText(SAVED)).toBeTruthy();
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
  });

  it("reports a mission change too, not only the text boxes", async () => {
    show([mission()]);

    fireEvent.click(screen.getByRole("button", { name: "Remove Beachhead" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));

    expect(await screen.findByText(SAVED)).toBeTruthy();
  });
});

/**
 * Which comes first, the delete or the write (issue #2232).
 *
 * The page used to take the file off disk and then write the document that
 * stops naming it. A refused write left the campaign on disk still pointing at
 * a panorama, voiceover or cutscene that was already gone, and reopening it
 * showed a mission that had lost its media with nothing to say why. Writing
 * first leaves the opposite failure: a file nothing names, which costs disk
 * space and no authoring.
 */
describe("dropping media an edit stops naming", () => {
  /** Confirm the removal of the only mission, which drops its panorama. */
  function removeTheMission() {
    fireEvent.click(screen.getByRole("button", { name: "Remove Beachhead" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  }

  it("keeps the file while the write is still in flight", async () => {
    let finish: (() => void) | undefined;
    campaignSave.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({});
        }),
    );
    show([mission()]);

    removeTheMission();

    // The document that stops naming the panorama has not landed, so the
    // panorama is the only copy of itself and stays where it is.
    expect(await screen.findByText("Saving…")).toBeTruthy();
    expect(campaignMediaDelete).not.toHaveBeenCalled();

    finish?.();
    await screen.findByText(SAVED);
    await waitFor(() =>
      expect(campaignMediaDelete).toHaveBeenCalledWith({
        campaignId: "c1",
        file: "shore.jpg",
      }),
    );
  });

  it("keeps the file when the write is refused", async () => {
    campaignSave.mockRejectedValueOnce(new Error(REFUSED));
    show([mission()]);

    removeTheMission();
    await screen.findByText(NOT_SAVED);

    // The campaign on disk is the one that still has the mission in it, and
    // that mission's panorama has to still be there to be shown.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(campaignMediaDelete).not.toHaveBeenCalled();
  });

  it("takes the file once a retry lands", async () => {
    campaignSave.mockRejectedValueOnce(new Error(REFUSED));
    show([mission()]);

    removeTheMission();
    const retry = await screen.findByRole("button", { name: "Retry" });
    expect(campaignMediaDelete).not.toHaveBeenCalled();

    fireEvent.click(retry);
    await screen.findByText(SAVED);

    // The delete the failed write held back is owed by whichever write lands,
    // or the file is left behind for good.
    await waitFor(() =>
      expect(campaignMediaDelete.mock.calls.map(([a]) => a.file)).toEqual([
        "shore.jpg",
      ]),
    );
  });
});

/**
 * Record the documents in the order they land, which is the order that decides
 * what the file keeps, and hold one of the two writes open until `release`.
 * Holding the first is what a page without a queue trips over: it starts the
 * second write anyway, and the two land the wrong way round.
 */
function twoWrites(hold: 1 | 2): { onDisk: Campaign[]; release: () => void } {
  const onDisk: Campaign[] = [];
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const record = async ({ json }: { json: string }) => {
    onDisk.push(JSON.parse(json));
    return {};
  };
  const wait = async (args: { json: string }) => {
    await held;
    return record(args);
  };
  campaignSave.mockImplementationOnce(hold === 1 ? wait : record);
  campaignSave.mockImplementationOnce(hold === 2 ? wait : record);
  return { onDisk, release: () => release() };
}

/**
 * Rename the campaign and then remove its only mission, without waiting in
 * between. This is the click the issue describes: leaving a text box writes,
 * and the button that took the focus writes again on top of it.
 */
async function renameThenRemove() {
  fireEvent.change(titleBox(), { target: { value: "Landfall II" } });
  fireEvent.blur(titleBox());
  fireEvent.click(screen.getByRole("button", { name: "Remove Beachhead" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  // Both writes have been asked for once the row is off the page. The panorama
  // is still on disk: it goes when the write that stops naming it lands.
  await waitFor(() => expect(screen.queryByText("1. Beachhead")).toBeNull());
}

describe("two edits made close together", () => {
  it("leaves the document the author asked for last on disk", async () => {
    const { onDisk, release } = twoWrites(1);
    show([mission()]);

    await renameThenRemove();
    release();
    await waitFor(() => expect(onDisk).toHaveLength(2));

    // The removal was asked for second, so it is written second and is what
    // the file is left holding. The other way round and the mission is back on
    // disk while the author is looking at a page without it.
    expect(onDisk.map((c) => c.missions.length)).toEqual([1, 0]);
    expect(onDisk.at(-1)?.title).toBe("Landfall II");
  });

  it("does not call the campaign saved while an older write is still to land", async () => {
    const { onDisk, release } = twoWrites(1);
    show([mission()]);

    await renameThenRemove();
    // Long enough for anything already finished to have said so. The first
    // write is still open, so nothing has reached disk yet and the removal is
    // not on it, which makes "Saved" a lie the author would act on.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText(SAVED)).toBeNull();
    expect(screen.getByText("Saving…")).toBeTruthy();

    release();
    await waitFor(() => expect(onDisk).toHaveLength(2));

    expect(await screen.findByText(SAVED)).toBeTruthy();
  });

  it("does not call the campaign saved on a write another has superseded", async () => {
    const { onDisk, release } = twoWrites(2);
    show([mission()]);

    await renameThenRemove();
    // The rename is on disk and the removal is not. The rename is the older of
    // the two documents, so its landing says nothing about where the campaign
    // has got to, and reporting it would leave a tick over a page whose last
    // edit is still unwritten.
    await waitFor(() => expect(onDisk).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText(SAVED)).toBeNull();
    expect(screen.getByText("Saving…")).toBeTruthy();

    release();
    await waitFor(() => expect(onDisk).toHaveLength(2));

    expect(await screen.findByText(SAVED)).toBeTruthy();
  });
});

/**
 * A file imported and then replaced inside one unwritten save window used to
 * leak (issue #2374). The clean-up compared the document from before the
 * window against the one that landed, and a file that arrived and left again
 * in between was named by neither, so nothing ever deleted it.
 *
 * The drawer's `onSave` is grabbed straight off the mocked `drawer.open` call
 * and invoked directly, rather than through a rendered drawer: the real
 * drawer waits for the save to finish before it would let a second edit fire,
 * which is exactly the race this needs to skip past.
 */
describe("importing and replacing a mission file before either write lands", () => {
  /** The `onSave` the last Edit click handed the drawer, callable on its own. */
  function missionOnSave(): (updated: CampaignMission) => Promise<void> {
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const opened = drawerOpen.mock.calls.at(-1)?.[0] as
      | {
          content: {
            props: { onSave: (m: CampaignMission) => Promise<void> };
          };
        }
      | undefined;
    if (!opened) throw new Error("the drawer was never opened");
    return opened.content.props.onSave;
  }

  it("still deletes a file imported and then cleared before either write lands", async () => {
    const { onDisk, release } = twoWrites(1);
    show([mission()]);
    const onSave = missionOnSave();
    const base = mission();

    // Import a cutscene, then clear the slot again before the import's own
    // write has landed: the likelier route the issue describes, since picking
    // media goes through an OS dialog and two imports in a row will not
    // normally beat the write.
    void onSave({ ...base, cutscene: { kind: "file", file: "intro.mp4" } });
    void onSave({ ...base, cutscene: undefined });
    release();

    await waitFor(() => expect(onDisk).toHaveLength(2));
    await waitFor(() =>
      expect(campaignMediaDelete).toHaveBeenCalledWith({
        campaignId: "c1",
        file: "intro.mp4",
      }),
    );
  });

  it("keeps a file cleared and then named again inside the same window", async () => {
    const { onDisk, release } = twoWrites(1);
    show([mission()]);
    const onSave = missionOnSave();
    const base = mission();

    // Clear the panorama the mission already had on disk, then put the same
    // file back before either write lands. It passes through an unwritten
    // document that does not name it, but the document that actually lands
    // does, so it must survive: gathering files across the window must not
    // turn into deleting anything that was ever in transit.
    void onSave({ ...base, panorama: undefined });
    void onSave({ ...base, panorama: { kind: "file", file: "shore.jpg" } });
    release();

    await waitFor(() => expect(onDisk).toHaveLength(2));
    await waitFor(() =>
      expect(onDisk.at(-1)?.missions[0].panorama).toEqual({
        kind: "file",
        file: "shore.jpg",
      }),
    );
    // Long enough for a wrongful delete to have shown up if the fix over-reaches.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(campaignMediaDelete).not.toHaveBeenCalled();
  });

  it("still cleans up a file replaced after its own save has already landed", async () => {
    show([mission()]);
    const base = mission();

    // Wrapped in `act` because it calls straight through to `onSave` rather
    // than going through `fireEvent`, and this test needs React to have
    // actually applied the resulting state before it reopens the drawer for
    // the second edit, the way a real second edit would find it.
    await act(() =>
      missionOnSave()({
        ...base,
        cutscene: { kind: "file", file: "act1.mp4" },
      }),
    );
    campaignMediaDelete.mockClear();

    // Not a race this time: the first import's write has fully landed,
    // delete included, before the replacement is asked for. Reopening the
    // drawer picks up a fresh `onSave` bound to the state that write left
    // behind, the way a real second edit would.
    await act(() =>
      missionOnSave()({
        ...base,
        cutscene: { kind: "file", file: "act2.mp4" },
      }),
    );

    expect(campaignMediaDelete).toHaveBeenCalledWith({
      campaignId: "c1",
      file: "act1.mp4",
    });
    expect(campaignMediaDelete).not.toHaveBeenCalledWith({
      campaignId: "c1",
      file: "act2.mp4",
    });
  });
});

/**
 * Revert puts back the files a mission had when its drawer opened, so they stay
 * on disk until it closes (issue #6716). The drawer says when that is, through
 * `onHold`.
 */
describe("a mission file that Revert can still put back", () => {
  /** What the last Edit click handed the drawer. */
  function openMission(): {
    mission: CampaignMission;
    onSave: (m: CampaignMission) => Promise<void>;
    onHold: (m: CampaignMission) => () => Promise<void>;
  } {
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    return drawerOpen.mock.calls.at(-1)?.[0].content.props;
  }

  const deleted = () => campaignMediaDelete.mock.calls.map(([a]) => a.file);
  const cutscene = (file: string) => ({ kind: "file" as const, file });

  it("stays while the drawer is open, and after a revert", async () => {
    show([mission()]);
    const { mission: opened, onSave, onHold } = openMission();
    const letGo = onHold(opened);

    await act(() => onSave({ ...opened, panorama: undefined }));
    expect(deleted()).toEqual([]);

    await act(() => onSave(opened));
    await act(letGo);
    expect(savedMissions()[0].panorama).toEqual(opened.panorama);
    expect(deleted()).toEqual([]);
  });

  it("goes when the drawer closes without a revert", async () => {
    show([mission()]);
    const { mission: opened, onSave, onHold } = openMission();
    const letGo = onHold(opened);

    await act(() => onSave({ ...opened, panorama: undefined }));
    expect(deleted()).toEqual([]);

    await act(letGo);
    expect(deleted()).toEqual(["shore.jpg"]);
  });

  it("goes when the drawer closes with its last write still to land", async () => {
    const { onDisk, release } = twoWrites(1);
    show([mission()]);
    const { mission: opened, onSave, onHold } = openMission();
    const letGo = onHold(opened);

    let gone: Promise<void> | undefined;
    await act(async () => {
      void onSave({ ...opened, panorama: undefined });
      gone = letGo();
    });
    expect(onDisk).toEqual([]);
    expect(deleted()).toEqual([]);

    release();
    await act(async () => gone);
    expect(deleted()).toEqual(["shore.jpg"]);
  });

  it("goes when leaving the page closes the drawer", async () => {
    show([mission()]);
    const { mission: opened, onSave, onHold } = openMission();
    const letGo = onHold(opened);
    await act(() => onSave({ ...opened, panorama: undefined }));

    cleanup();
    await letGo();

    expect(deleted()).toEqual(["shore.jpg"]);
  });

  it("stays when the last write was refused, and goes once a retry lands", async () => {
    show([mission()]);
    const { mission: opened, onSave, onHold } = openMission();
    const letGo = onHold(opened);

    campaignSave.mockRejectedValueOnce(new Error(REFUSED));
    await act(() => onSave({ ...opened, panorama: undefined }));
    await act(letGo);
    expect(deleted()).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(deleted()).toEqual(["shore.jpg"]));
  });

  it("is kept through StrictMode's extra mount", async () => {
    show([mission()]);
    const { mission: opened, onSave, onHold } = openMission();
    const first = onHold(opened);
    const gone = first();
    onHold(opened);

    await act(() => onSave({ ...opened, panorama: undefined }));
    await act(() => gone);
    expect(deleted()).toEqual([]);
  });

  it("does not keep a file imported and replaced in the same drawer", async () => {
    show([mission()]);
    // One `onSave` for both, because the drawer keeps the one it opened with.
    const { mission: opened, onSave, onHold } = openMission();
    onHold(opened);

    await act(() => onSave({ ...opened, cutscene: cutscene("act1.mp4") }));
    expect(deleted()).toEqual([]);
    await act(() => onSave({ ...opened, cutscene: cutscene("act2.mp4") }));

    expect(deleted()).toEqual(["act1.mp4"]);
  });
});

/**
 * An import takes as long as copying the file does, and the campaign may be
 * edited meanwhile. What it brings goes into its own slot of the campaign as it
 * is by then, and takes nothing else with it (issues #6716 and #7018).
 */
describe("an import that ends after the campaign was edited", () => {
  interface DrawerProps {
    mission: CampaignMission;
    onSave: (m: CampaignMission) => Promise<void>;
    onHold: (
      m: CampaignMission,
      take?: (change: Partial<CampaignMission>) => void,
    ) => () => Promise<void>;
    onImport: (
      id: string,
      change: Partial<CampaignMission>,
      added: { id: string; name: string }[],
    ) => void;
  }
  function openMission(): DrawerProps {
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    return drawerOpen.mock.calls.at(-1)?.[0].content.props;
  }
  const deleted = () => campaignMediaDelete.mock.calls.map(([a]) => a.file);
  const file = (name: string) => ({ kind: "file" as const, file: name });
  const saved = () =>
    JSON.parse(campaignSave.mock.calls.at(-1)?.[0].json ?? "{}") as Campaign;
  /** Long enough for a write and its deletes to have finished. */
  const settle = () =>
    act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

  /** Open the mission, give it another panorama, and close it. */
  async function replacePanorama(name: string) {
    const drawer = openMission();
    const letGo = drawer.onHold(drawer.mission);
    await act(() => drawer.onSave({ ...drawer.mission, panorama: file(name) }));
    await act(letGo);
  }

  /** Have a read of the disk give back what was last written there. */
  function readBack(first: Campaign) {
    refreshCampaigns.mockImplementation((async () => [
      {
        campaign: campaignSave.mock.calls.length > 0 ? saved() : first,
        source: "local",
      },
    ]) as unknown as () => Promise<never[]>);
  }

  afterEach(() => {
    refreshCampaigns.mockReset().mockResolvedValue([]);
  });

  it("keeps the panorama chosen since in the same mission", async () => {
    show([mission()]);
    const first = openMission();
    await act(first.onHold(first.mission));
    await replacePanorama("new.jpg");
    expect(deleted()).toEqual(["shore.jpg"]);

    first.onImport("m1", { cutscene: file("intro.mp4") }, []);
    await settle();

    expect(savedMissions()[0].panorama).toEqual(file("new.jpg"));
    expect(savedMissions()[0].cutscene).toEqual(file("intro.mp4"));
    expect(deleted()).toEqual(["shore.jpg"]);
  });

  it("goes to the drawer that has the mission open now", async () => {
    show([mission()]);
    const first = openMission();
    await act(first.onHold(first.mission));
    const second = openMission();
    const take = vi.fn();
    second.onHold(second.mission, take);

    first.onImport("m1", { cutscene: file("intro.mp4") }, []);
    await settle();

    expect(take).toHaveBeenCalledWith({ cutscene: file("intro.mp4") }, []);
    expect(campaignSave).not.toHaveBeenCalled();
  });

  it("adds the speakers it brings to the cast", async () => {
    show([mission()]);
    const first = openMission();
    await act(first.onHold(first.mission));

    first.onImport("m1", { script: [] }, [{ id: "s1", name: "Kerr" }]);
    await settle();

    expect(saved().cast).toEqual([{ id: "s1", name: "Kerr" }]);
  });

  for (const [label, slot] of [
    ["Icon", "icon"],
    ["Background", "background"],
    ["Cover", "cover"],
  ] as const) {
    it(`keeps a mission's new panorama when it is the campaign's ${slot}`, async () => {
      show([mission()], [], { icon: file("old-icon.png") });
      if (!screen.queryByText(`${label} picker`)) {
        fireEvent.click(screen.getByRole("button", { name: /^Presentation/ }));
      }
      const finish = pickers.get(label);

      await replacePanorama("new.jpg");
      finish?.(file("art.jpg"));
      await settle();

      expect(saved()[slot]).toEqual(file("art.jpg"));
      expect(savedMissions()[0].panorama).toEqual(file("new.jpg"));
      expect(deleted()).not.toContain("new.jpg");
    });
  }

  it("keeps a mission's new panorama when it is a cast portrait", async () => {
    show([mission()], [], { cast: [{ id: "s1", name: "Kerr" }] });
    const finish = pickers.get("Portrait");

    await replacePanorama("new.jpg");
    finish?.(file("face.png"));
    await settle();

    expect(saved().cast).toEqual([
      { id: "s1", name: "Kerr", portrait: file("face.png") },
    ]);
    expect(savedMissions()[0].panorama).toEqual(file("new.jpg"));
    expect(deleted()).not.toContain("new.jpg");
  });

  it("is stored in the campaign on disk when the page has closed", async () => {
    show([mission()], [], { cast: [{ id: "s1", name: "Kerr" }] });
    const finish = pickers.get("Portrait");
    readBack(campaign([mission()]));
    await replacePanorama("new.jpg");
    cleanup();

    finish?.(file("face.png"));
    await settle();

    expect(saved().cast?.[0].portrait).toEqual(file("face.png"));
    expect(savedMissions()[0].panorama).toEqual(file("new.jpg"));
    expect(deleted()).toEqual(["shore.jpg"]);
  });

  it("goes through the page when it was closed and opened again", async () => {
    const cast = [{ id: "s1", name: "Kerr" }];
    show([mission()], [], { cast });
    const finish = pickers.get("Portrait");
    cleanup();
    show([mission()], [], { cast });
    await replacePanorama("new.jpg");

    finish?.(file("face.png"));
    await settle();
    expect(savedMissions()[0].panorama).toEqual(file("new.jpg"));

    // The page now on screen holds the portrait too, so its next write keeps it.
    fireEvent.change(titleBox(), { target: { value: "Landfall II" } });
    fireEvent.blur(titleBox());
    await settle();
    expect(saved().title).toBe("Landfall II");
    expect(saved().cast?.[0].portrait).toEqual(file("face.png"));
  });

  it("does not bring back a campaign deleted since, and leaves no file behind", async () => {
    show([mission()], [], { cast: [{ id: "s1", name: "Kerr" }] });
    const finish = pickers.get("Portrait");
    cleanup();

    finish?.(file("face.png"));
    await settle();

    expect(campaignSave).not.toHaveBeenCalled();
    expect(deleted()).toEqual(["face.png"]);
  });

  /** Two speakers, so that two portraits can be imported at once. */
  const cast = [
    { id: "s1", name: "Kerr", portrait: file("old.png") },
    { id: "s2", name: "Voss" },
  ];
  const portraits = () =>
    (saved().cast ?? []).map((m) =>
      m.portrait?.kind === "file" ? m.portrait.file : undefined,
    );
  /** The portrait picker of each speaker, in the order they are listed. */
  function portraitPickers() {
    const seen: ((ref: { kind: "file"; file: string }) => void)[] = [];
    const set = vi.spyOn(pickers, "set").mockImplementation((label, change) => {
      if (label === "Portrait") seen.push(change);
      return pickers;
    });
    show([mission()], [], { cast });
    set.mockRestore();
    return seen.slice(-2);
  }

  for (const [from, slot] of [
    ["preset", "From preset"],
    ["scenario", "From scenario"],
  ] as const) {
    it(`keeps the cover when it ends with the ${from} picker open`, async () => {
      show([mission()], [], { cover: file("old-cover.jpg") });
      if (!pickers.has("Cover") || !screen.queryByText("Cover picker")) {
        fireEvent.click(screen.getByRole("button", { name: /^Presentation/ }));
      }
      const finish = pickers.get("Cover");
      fireEvent.click(screen.getAllByRole("button", { name: slot })[0]);
      const { onPick } = drawerOpen.mock.calls[0][0].content.props;

      finish?.(file("cover.jpg"));
      await settle();
      onPick(
        from === "scenario" ? source : { name: "Quick game", ...source.setup },
      );
      await settle();

      expect(saved().missions).toHaveLength(2);
      expect(saved().cover).toEqual(file("cover.jpg"));
      expect(deleted()).toEqual(["old-cover.jpg"]);
    });
  }

  it("keeps both of two that end together with the page closed", async () => {
    const [kerr, voss] = portraitPickers();
    readBack(campaign([mission()], { cast }));
    cleanup();

    kerr(file("kerr.png"));
    voss(file("voss.png"));
    await settle();

    expect(portraits()).toEqual(["kerr.png", "voss.png"]);
    expect(deleted()).toEqual(["old.png"]);
  });

  it("reaches a page that opens while it is being written", async () => {
    const [kerr] = portraitPickers();
    readBack(campaign([mission()], { cast }));
    cleanup();
    const { release } = twoWrites(1);

    kerr(file("kerr.png"));
    await settle();
    show([mission()], [], { cast });
    expect(deleted()).toEqual([]);
    release();
    await settle();

    fireEvent.change(titleBox(), { target: { value: "Landfall II" } });
    fireEvent.blur(titleBox());
    await settle();
    expect(saved().title).toBe("Landfall II");
    expect(portraits()).toEqual(["kerr.png", undefined]);
    expect(deleted()).toEqual(["old.png"]);
  });

  it("is in a page that opens just after it was written, from the newest list", async () => {
    const renewed = campaign([mission()], {
      cast: [{ ...cast[0], portrait: file("kerr.png") }],
    });
    getCachedCampaign.mockReturnValueOnce({
      campaign: renewed,
      source: "local",
    });
    show([mission()], [], { cast });

    fireEvent.change(titleBox(), { target: { value: "Landfall II" } });
    fireEvent.blur(titleBox());
    await settle();

    expect(portraits()).toEqual(["kerr.png"]);
  });

  it("waits for the last page that had the campaign open", async () => {
    const [kerr] = portraitPickers();
    cleanup();
    show([mission()], [], { cast });
    const { onDisk, release } = twoWrites(1);
    // The disk holds a write only once it has landed.
    refreshCampaigns.mockImplementation((async () => [
      {
        campaign: onDisk.at(-1) ?? campaign([mission()], { cast }),
        source: "local",
      },
    ]) as unknown as () => Promise<never[]>);
    fireEvent.change(titleBox(), { target: { value: "Landfall II" } });
    fireEvent.blur(titleBox());
    cleanup();

    kerr(file("kerr.png"));
    await settle();
    release();
    await settle();

    expect(onDisk.at(-1)?.title).toBe("Landfall II");
    expect(onDisk.at(-1)?.cast?.[0].portrait).toEqual(file("kerr.png"));
  });
});

/**
 * The campaign has one owner for as long as anything is being written or can
 * still be put back, so neither a page nor a drawer that closes takes the
 * newest document with it (issue #7027).
 */
describe("a campaign whose page closes before its work is done", () => {
  const settle = () =>
    act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
  const deleted = () => campaignMediaDelete.mock.calls.map(([a]) => a.file);
  const named = (c: Campaign) => c.missions.map((m) => m.panorama);
  function openMission() {
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    return drawerOpen.mock.calls.at(-1)?.[0].content.props;
  }
  function rename(title: string) {
    fireEvent.change(titleBox(), { target: { value: title } });
    fireEvent.blur(titleBox());
  }

  it("is opened again as it was left, with its write still to land", async () => {
    const { onDisk, release } = twoWrites(1);
    show([mission()]);
    fireEvent.click(screen.getByRole("button", { name: "Remove Beachhead" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    cleanup();

    show([mission()]);
    expect(screen.queryByText("1. Beachhead")).toBeNull();
    expect(screen.getByText("Saving…")).toBeTruthy();
    release();
    await settle();
    rename("Landfall II");
    await settle();

    const last = onDisk.at(-1) as Campaign;
    expect(last.title).toBe("Landfall II");
    expect(last.missions).toEqual([]);
    expect(deleted()).toEqual(["shore.jpg"]);
  });

  it("keeps the file that Revert puts back after the page has gone", async () => {
    show([mission()]);
    const { mission: opened, onSave, onHold } = openMission();
    const letGo = onHold(opened);
    refreshCampaigns.mockImplementation((async () => [
      {
        campaign: JSON.parse(
          campaignSave.mock.calls.at(-1)?.[0].json ??
            JSON.stringify(campaign([mission()])),
        ),
        source: "local",
      },
    ]) as unknown as () => Promise<never[]>);
    cleanup();

    await onSave({ ...opened, panorama: undefined });
    expect(savedMissions()[0].panorama).toBeUndefined();
    await onSave(opened);
    await letGo();
    refreshCampaigns.mockReset().mockResolvedValue([]);

    expect(savedMissions()[0].panorama).toEqual(opened.panorama);
    expect(deleted()).toEqual([]);
  });

  it("tries a refused write again on leaving, and keeps the change if that fails too", async () => {
    campaignSave
      .mockRejectedValueOnce(new Error(REFUSED))
      .mockRejectedValueOnce(new Error(REFUSED));
    show([mission()]);
    rename("Landfall II");
    await screen.findByText(NOT_SAVED);
    cleanup();
    await settle();
    expect(campaignSave).toHaveBeenCalledTimes(2);

    show([mission()]);
    expect((titleBox() as HTMLInputElement).value).toBe("Landfall II");
    expect(screen.getByText(NOT_SAVED)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText(SAVED);
    expect(
      JSON.parse(campaignSave.mock.calls.at(-1)?.[0].json ?? "{}").title,
    ).toBe("Landfall II");
    expect(named(campaign(savedMissions()))).toEqual([
      { kind: "file", file: "shore.jpg" },
    ]);
  });
});

/**
 * Switching to another campaign while a write for the first is still in
 * flight (issue #2385). Every in-app link to the editor goes through the
 * campaign list, which unmounts the page, so this needs a route change that
 * lands on two edit URLs without unmounting: `createMemoryRouter` plus an
 * imperative `navigate`, the same shape `OpenFromArchivePage.dom.test.tsx`
 * uses for the sibling case in issue #1906.
 *
 * `undeleted` is keyed to one campaign id, but it only ever initialised when
 * it was empty, so it never noticed the id underneath it had changed. A drop
 * made on the newly opened campaign was folded into the old campaign's
 * pending clean-up instead of its own.
 */
describe("switching to another campaign while a write is still in flight", () => {
  const ROUTES: RouteObject[] = [
    { path: "/campaign-builder/:id", element: <CampaignEditPage /> },
  ];

  /** Two campaigns, each with one mission holding one imported panorama, so
   *  a drop on either is a file the other must never be handed. */
  function showTwoCampaigns() {
    useCampaigns.mockReturnValue({
      campaigns: [
        {
          campaign: {
            ...campaign([
              {
                ...plain("m1", "Alpha"),
                panorama: { kind: "file", file: "shore.jpg" },
              },
            ]),
            id: "c1",
          },
          source: "local",
        },
        {
          campaign: {
            ...campaign([
              {
                ...plain("m2", "Bravo"),
                panorama: { kind: "file", file: "beach.jpg" },
              },
            ]),
            id: "c2",
            title: "Second campaign",
          },
          source: "local",
        },
      ],
      loading: false,
      error: null,
    });
    useScenarios.mockReturnValue({ scenarios: [], loading: false });
    const router = createMemoryRouter(ROUTES, {
      initialEntries: ["/campaign-builder/c1"],
    });
    render(<RouterProvider router={router} />);
    return router;
  }

  /** Hold the first write to `campaignSave` open until `release()`, so every
   *  edit asked for while it is still in flight queues up behind it rather
   *  than landing before the next one is even asked for. Later calls fall
   *  back to the default mock, which resolves at once. */
  function holdFirstSave(): { release: () => void } {
    let resolve = () => {};
    const gate = new Promise<void>((r) => {
      resolve = r;
    });
    campaignSave.mockImplementationOnce(async () => {
      await gate;
      return {};
    });
    return { release: () => resolve() };
  }

  function removeMission(title: string) {
    fireEvent.click(screen.getByRole("button", { name: `Remove ${title}` }));
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  }

  it("deletes nothing from either campaign when the first one's drawer closes after the switch", async () => {
    const router = showTwoCampaigns();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const { mission, onSave, onHold } =
      drawerOpen.mock.calls[0][0].content.props;
    const letGo = onHold(mission);
    await act(() => onSave({ ...mission, panorama: undefined }));

    await act(() => router.navigate("/campaign-builder/c2"));
    await act(letGo);

    expect(campaignMediaDelete).not.toHaveBeenCalled();
  });

  it("still deletes the newly opened campaign's own dropped file, rather than leaving it untracked", async () => {
    const { release } = holdFirstSave();
    const router = showTwoCampaigns();

    // Drop c1's panorama. The write is held, so nothing has landed yet.
    removeMission("Alpha");

    await act(async () => {
      await router.navigate("/campaign-builder/c2");
    });
    await screen.findByText("1. Bravo");

    // Drop c2's own panorama, while c1's write from before the switch is
    // still unwritten.
    removeMission("Bravo");
    release();

    await waitFor(() =>
      expect(campaignMediaDelete).toHaveBeenCalledWith({
        campaignId: "c2",
        file: "beach.jpg",
      }),
    );
  });

  it("never hands campaign B's file to campaign A's delete pass", async () => {
    const { release } = holdFirstSave();
    const router = showTwoCampaigns();

    // c1: drop the panorama, write held.
    removeMission("Alpha");

    await act(async () => {
      await router.navigate("/campaign-builder/c2");
    });
    await screen.findByText("1. Bravo");

    // c2: drop its own panorama while c1's write is still unwritten.
    removeMission("Bravo");

    await act(async () => {
      await router.navigate("/campaign-builder/c1");
    });

    // c1 again, with its write still held: as it was left, without Alpha
    // (issue #7027). A second edit becomes the last write asked for, and so the
    // only one whose clean-up runs.
    expect((titleBox() as HTMLInputElement).value).toBe("Landfall");
    expect(screen.queryByText("1. Alpha")).toBeNull();
    typeTitleAndLeave();
    release();

    await waitFor(() => expect(campaignMediaDelete).toHaveBeenCalled());
    // Long enough for a call using the wrong campaign id to have shown up.
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(campaignMediaDelete).not.toHaveBeenCalledWith({
      campaignId: "c1",
      file: "beach.jpg",
    });
  });
});

/**
 * The save indicator, error banner and Preview button after a campaign switch
 * (issue #2386). None of `writeFailed`, `error` or `save` carry a campaign
 * id, so a write refused for campaign A used to still be on screen once the
 * route swapped to campaign B under the same component instance: B's own
 * page opened already showing "Not saved", A's error message, and a Preview
 * button `writeFailed.current` was still holding disabled.
 *
 * Nothing here is data-destructive, no file is touched and no write is lost.
 * So the fix is a reset next to the one the seeding effect already does for
 * `undeleted` (issue #2385), not a redesign of the save machinery. The reset
 * has to be keyed to the campaign id changing, not to a render: a genuine
 * failure on the campaign still being edited must stay on screen.
 */
describe("save status after switching to another campaign (issue #2386)", () => {
  const ROUTES: RouteObject[] = [
    { path: "/campaign-builder/:id", element: <CampaignEditPage /> },
  ];

  function showTwoCampaigns() {
    useCampaigns.mockReturnValue({
      campaigns: [
        { campaign: campaign([plain("m1", "Alpha")]), source: "local" },
        {
          campaign: { ...campaign([plain("m2", "Bravo")]), id: "c2" },
          source: "local",
        },
      ],
      loading: false,
      error: null,
    });
    useScenarios.mockReturnValue({ scenarios: [], loading: false });
    const router = createMemoryRouter(ROUTES, {
      initialEntries: ["/campaign-builder/c1"],
    });
    render(<RouterProvider router={router} />);
    return router;
  }

  it("does not carry campaign A's failed save onto campaign B", async () => {
    campaignSave.mockRejectedValueOnce(new Error(REFUSED));
    const router = showTwoCampaigns();

    typeTitleAndLeave();
    await screen.findByText(NOT_SAVED);
    expect(screen.getByText(REFUSED)).toBeTruthy();

    await act(async () => {
      await router.navigate("/campaign-builder/c2");
    });
    await screen.findByText("1. Bravo");

    expect(screen.queryByText(NOT_SAVED)).toBeNull();
    expect(screen.queryByText(REFUSED)).toBeNull();
    expect(
      screen.getByRole("button", { name: "Preview" }).hasAttribute("disabled"),
    ).toBe(false);
  });

  it("keeps a genuine failure on the campaign now being edited", async () => {
    const router = showTwoCampaigns();

    await act(async () => {
      await router.navigate("/campaign-builder/c2");
    });
    await screen.findByText("1. Bravo");

    campaignSave.mockRejectedValueOnce(new Error(REFUSED));
    typeTitleAndLeave();
    await screen.findByText(NOT_SAVED);
    expect(screen.getByText(REFUSED)).toBeTruthy();

    // Nothing else has been asked for, so nothing may quietly clear this.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByText(NOT_SAVED)).toBeTruthy();
    expect(screen.getByText(REFUSED)).toBeTruthy();
  });
});

/**
 * What a mission row says about the mission (issue #2195).
 *
 * It used to say all of it in one string joined by dots, subtitle first and
 * skippable last, on a line that truncates. So on a narrow window the row lost
 * the end of itself, and what it lost was the part nothing else on the page
 * says: whether a scenario is attached and whether the mission can be skipped.
 *
 * What is pinned here is the split: each fact keeps its own kind, the counts
 * hold their place whether or not there is anything to count, and none of it
 * is a sentence any more. Issue #2263 then merged the split facts back onto
 * one muted row beneath the title, so scanning a list reads bold titles first
 * and drops into a fact only when the title alone is not enough.
 */
describe("what a mission row says", () => {
  /** The column of lines beside a row's move buttons: the title, then the
   * one metadata row every fact below it shares. */
  const columnOf = (title: string) =>
    screen.getByText(title).parentElement as HTMLElement;

  /** The single muted row a row's subtitle, setup and facts share. */
  const metadataRowOf = (title: string) =>
    columnOf(title).children[1] as HTMLElement;

  /** Every chip in a row, by the phrase it carries. */
  const chipsOf = (title: string) =>
    [
      ...columnOf(title).querySelectorAll(
        'span[title]:not([data-slot="badge"])',
      ),
    ].map((el) => el.getAttribute("title"));

  it("puts the subtitle, the setup and the facts on one metadata row", () => {
    show([{ ...plain("m1", "Ridge"), subtitle: "Northern Isles" }]);

    // One row beside the title, not one each: subtitle, setup and facts all
    // land inside it rather than as siblings of their own.
    expect(columnOf("1. Ridge").children).toHaveLength(2);
    const row = metadataRowOf("1. Ridge");
    expect(row.textContent).toContain("Northern Isles");
    expect(row.textContent).toContain("No game · No map");
    expect(row.querySelector("svg")).toBeTruthy();
  });

  it("gives a mission with no subtitle the same row, minus the subtitle", () => {
    show([plain("m1", "Ridge")]);

    expect(columnOf("1. Ridge").children).toHaveLength(2);
    const row = metadataRowOf("1. Ridge");
    expect(row.textContent).not.toContain("Northern Isles");
    expect(row.textContent).toContain("No game · No map");
    expect(row.querySelector("svg")).toBeTruthy();
  });

  it("stops packing the facts into one line joined by dots", () => {
    show([{ ...mission(), subtitle: "Northern Isles", skippable: true }]);

    expect(screen.queryByText(/Northern Isles ·/)).toBeNull();
    expect(screen.queryByText(/· scenario:/)).toBeNull();
    expect(screen.queryByText(/· skippable/)).toBeNull();
  });

  it("draws what the author wrote into the mission as chips", () => {
    show([mission()]);

    expect(chipsOf("1. Beachhead")).toEqual([
      "Briefing written",
      "1 objective",
      "1 unit restriction",
    ]);
  });

  /**
   * A count of nothing is dimmed, not dropped. Dropping one slides the rest
   * along, so no kind sits in the same place twice down the list, and a gap
   * makes no claim where "0 objectives" does.
   */
  it("keeps a chip for what the mission has none of, dimmed", () => {
    show([plain("m1", "Ridge")]);

    expect(chipsOf("1. Ridge")).toEqual([
      "No briefing",
      "0 objectives",
      "0 unit restrictions",
    ]);
    expect(screen.getByTitle("0 objectives").className).toMatch(/opacity-40/);
    expect(screen.getByTitle("No briefing").className).toMatch(/opacity-40/);
  });

  it("leaves a chip that has something to say undimmed", () => {
    show([mission()]);

    expect(screen.getByTitle("1 objective").className).not.toMatch(
      /opacity-40/,
    );
    expect(screen.getByTitle("Briefing written").className).not.toMatch(
      /opacity-40/,
    );
  });

  // An icon beside a digit says nothing to a screen reader, so the phrase is
  // the only text the chip is given and the drawing is hidden from it.
  it("gives every chip its phrase in text, and hides the drawing", () => {
    show([mission()]);

    const objectives = screen.getByTitle("1 objective");
    expect(objectives.querySelector("span.sr-only")?.textContent).toBe(
      "1 objective",
    );
    expect(
      objectives.querySelector("span[aria-hidden='true']")?.textContent,
    ).toBe("1");
    expect(objectives.querySelector("svg")?.getAttribute("aria-hidden")).toBe(
      "true",
    );
  });

  // A briefing is written or it is not, so its chip is the icon alone. "1
  // briefing" would be a count of something nobody counts.
  it("gives the briefing chip no digit to read", () => {
    show([mission()]);

    const briefing = screen.getByTitle("Briefing written");
    expect(briefing.querySelector("span[aria-hidden='true']")).toBeNull();
    expect(briefing.querySelector("span.sr-only")?.textContent).toBe(
      "Briefing written",
    );
  });

  // The mission is titled after the scenario when it is built from one, but it
  // can be renamed afterwards, and then this badge is the only thing naming the
  // document the mission actually plays.
  it("names the attached scenario in a badge", () => {
    show([{ ...mission(), title: "Landing" }]);

    expect(screen.getByText("Scenario: Beachhead")).toBeTruthy();
  });

  it("gives a preset-only mission no scenario badge", () => {
    show([plain("m1", "Ridge")]);

    expect(screen.queryByText(/^Scenario:/)).toBeNull();
  });

  it("badges only the mission that can be skipped", () => {
    show([{ ...plain("m1", "Ridge"), skippable: true }, plain("m2", "Dam")]);

    expect(columnOf("1. Ridge").textContent).toContain("Skippable");
    expect(columnOf("2. Dam").textContent).not.toContain("Skippable");
  });

  /**
   * A mission naming no game or no map cannot launch, and play order is array
   * order, so it blocks every mission after it (`campaignUnplayableReason`). It
   * used to read exactly like a game name, at the end of the line that
   * truncates.
   */
  it("marks a missing game or map rather than printing it like a name", () => {
    show([plain("m1", "Ridge")]);

    expect(screen.getByText("No game").className).toMatch(/amber/);
    expect(screen.getByText("No map").className).toMatch(/amber/);
  });

  it("leaves a game and a map the mission has as plain text", () => {
    show([scenarioMission(asAttached)], [asAttached]);

    expect(screen.getByText("BAR 1.0").className).not.toMatch(/amber/);
    expect(screen.getByText("Comet Catcher").className).not.toMatch(/amber/);
  });

  /**
   * Each "·" used to be its own flex item between two others, free to land
   * alone on a wrapped line when the row ran out of width (issue #2401). It
   * now shares a flex item with the text it introduces, so the two can only
   * ever wrap together.
   */
  it("keeps each separator dot in the same flex item as the text it introduces", () => {
    show([{ ...plain("m1", "Ridge"), subtitle: "Northern Isles" }]);

    const row = metadataRowOf("1. Ridge");
    const dots = [...row.querySelectorAll('[aria-hidden="true"]')].filter(
      (el) => el.textContent === "·",
    );
    expect(dots).toHaveLength(2);
    // The dot before the game/map line: not a sibling of the row's other
    // top-level items, but sharing a parent with the text it introduces.
    expect(dots[0].parentElement).not.toBe(row);
    expect(dots[0].parentElement?.textContent).toContain("No game");
    // The dot before the fact chips, the same way.
    expect(dots[1].parentElement).not.toBe(row);
    expect(dots[1].parentElement?.querySelector("span[title]")).toBeTruthy();
  });

  /**
   * jsdom does no layout, so this pins the classes that let a long game, map
   * or scenario name give way on a narrow row (issue #2403). A flex item that
   * cannot shrink holds the whole row open instead of truncating, and the
   * row's rounded corners then clip it.
   */
  it("lets the setup text and the scenario badge shrink on a narrow row", () => {
    show([{ ...mission(), title: "Landing" }]);

    const row = metadataRowOf("1. Landing");
    const setup = screen
      .getByText(/No game/)
      .closest("span.flex") as HTMLElement;
    expect(setup.parentElement).toBe(row);
    expect(setup.className).toContain("min-w-0");
    expect(setup.className).not.toContain("shrink-0");

    const badge = screen
      .getByText("Scenario: Beachhead")
      .closest('[data-slot="badge"]') as HTMLElement;
    expect(badge.className).toContain("min-w-0");
    expect(badge.className).not.toContain("shrink-0");
    expect(badge.getAttribute("title")).toBe("Beachhead");
  });

  it("drops the first separator along with the subtitle when there is none", () => {
    show([plain("m1", "Ridge")]);

    const row = metadataRowOf("1. Ridge");
    const dots = [...row.querySelectorAll('[aria-hidden="true"]')].filter(
      (el) => el.textContent === "·",
    );
    // Only the one before the fact chips: nothing introduces the game/map
    // line when there is no subtitle ahead of it.
    expect(dots).toHaveLength(1);
  });
});

/**
 * Every other control on the row (the drag handle, the arrow pair, the
 * position box, the four action buttons) is a fixed width, so the title and
 * metadata column used to be the only thing that could give: on a narrow
 * window it gave everything, down to the mission number alone (issue #2400).
 * The column now carries a real minimum width instead of `min-w-0`, and the
 * row wraps once the fixed controls and that floor no longer fit one line,
 * rather than the title losing its name.
 */
describe("the mission row's title column at narrow widths (issue #2400)", () => {
  it("gives the title/metadata column a real minimum width instead of min-w-0", () => {
    show([plain("m1", "Ridge")]);

    const column = screen.getByText("1. Ridge").parentElement as HTMLElement;
    expect(column.className).not.toContain("min-w-0");
    expect(column.className).toMatch(/\bmin-w-32\b/);
  });

  it("lets the row wrap instead of leaving the title as the only item that can shrink", () => {
    show([plain("m1", "Ridge")]);

    const column = screen.getByText("1. Ridge").parentElement as HTMLElement;
    const row = column.parentElement as HTMLElement;
    expect(row.className).toContain("flex-wrap");
  });
});

/**
 * A mission with no panorama used to reserve the same full-width 80px strip
 * as one that had art, just to caption the absence with "No panorama" (issue
 * #2266). The map thumbnail is the mission's real identity in that case, so
 * it now fills a slimmer band instead, and the strip disappears entirely when
 * there is no thumbnail either rather than sitting empty.
 */
describe("a mission card's header strip with no panorama", () => {
  it("skips the strip entirely when there is neither panorama nor thumbnail", () => {
    show([plain("m1", "Ridge")]);

    expect(screen.queryByText("No panorama")).toBeNull();
    const li = screen.getByText("1. Ridge").closest("li") as HTMLElement;
    expect(li.querySelector("img")).toBeNull();
    // Nothing precedes the row content: the strip contributes no element.
    expect(li.firstElementChild?.className).toContain("p-3");
  });

  it("promotes the map thumbnail to a slim full-width band", () => {
    useUnitsyncThumbnails.mockReturnValue({
      thumbs: new Map([["Comet Catcher", { url: "thumb://comet-catcher" }]]),
    });
    show([
      {
        ...plain("m1", "Ridge"),
        snapshot: { ...source.setup, mapName: "Comet Catcher" },
      },
    ]);

    expect(screen.queryByText("No panorama")).toBeNull();
    const li = screen.getByText("1. Ridge").closest("li") as HTMLElement;
    const img = li.querySelector("img") as HTMLImageElement;
    expect(img).toBeTruthy();
    expect(img.src).toBe("thumb://comet-catcher");
    expect(img.className).toContain("h-10");
    expect(img.className).toContain("w-full");
    expect(img.className).toContain("object-cover");
    // Slimmer than the 80px band a panorama gets, and not the small cornered
    // overlay that band uses to show the same thumbnail alongside art.
    expect(img.className).not.toContain("size-16");
    expect(img.className).not.toContain("absolute");
  });
});

/**
 * The strip used to ask only `m.panorama`, so a mission whose panorama slot
 * held a live map or unit preview instead of an imported image or video read
 * as having no panorama at all: the same slim 40px band a mission with
 * nothing configured gets, while its own drawer summary already said "Map
 * panorama" (issue #2402). The row now asks the same question the drawer
 * summary and the briefing page do, whether any of `panorama`,
 * `panoramaMap` or `panoramaUnit` is set, and gets the same answer.
 */
describe("a mission card's header strip with a map or unit panorama", () => {
  it("gives a map panorama the 80px band and the corner thumbnail", () => {
    useUnitsyncThumbnails.mockReturnValue({
      thumbs: new Map([["Comet Catcher", { url: "thumb://comet-catcher" }]]),
    });
    show([
      {
        ...plain("m1", "Ridge"),
        panoramaMap: { style: "textured" },
        snapshot: { ...source.setup, mapName: "Comet Catcher" },
      },
    ]);

    const li = screen.getByText("1. Ridge").closest("li") as HTMLElement;
    const strip = li.firstElementChild as HTMLElement;
    expect(strip.className).toContain("h-20");
    const img = li.querySelector("img") as HTMLImageElement;
    expect(img.src).toBe("thumb://comet-catcher");
    expect(img.className).toContain("size-16");
    expect(img.className).toContain("absolute");
  });

  it("gives a unit panorama the same 80px band and corner thumbnail", () => {
    useUnitsyncThumbnails.mockReturnValue({
      thumbs: new Map([["Comet Catcher", { url: "thumb://comet-catcher" }]]),
    });
    show([
      {
        ...plain("m1", "Ridge"),
        panoramaUnit: { unitDef: "armbrtha" },
        snapshot: { ...source.setup, mapName: "Comet Catcher" },
      },
    ]);

    const li = screen.getByText("1. Ridge").closest("li") as HTMLElement;
    const strip = li.firstElementChild as HTMLElement;
    expect(strip.className).toContain("h-20");
    const img = li.querySelector("img") as HTMLImageElement;
    expect(img.className).toContain("size-16");
    expect(img.className).toContain("absolute");
  });

  it("still shows the 80px band for a map panorama with no map thumbnail to overlay", () => {
    show([{ ...plain("m1", "Ridge"), panoramaMap: { style: "textured" } }]);

    const li = screen.getByText("1. Ridge").closest("li") as HTMLElement;
    const strip = li.firstElementChild as HTMLElement;
    expect(strip.className).toContain("h-20");
    // No thumbnail for this map, so no corner overlay and no 40px band image
    // either: a map or unit panorama has no static image of its own to fill
    // the main area with.
    expect(li.querySelector("img")).toBeNull();
  });
});

/**
 * Reaching the two pickers without a round trip up the page (issue #2268).
 *
 * The header's "From preset" and "From scenario" buttons scroll out of view
 * on a long campaign, so adding mission 11 meant scrolling back up to the
 * header and down again to see it land. The fix repeats both buttons in a
 * row at the end of the list, wired to the very same handlers the header
 * uses, so what is worth pinning is that the end row calls the same picker
 * the header does, not a second implementation of it.
 */
describe("adding another mission from the end of the list", () => {
  it("repeats both pickers after the last mission", () => {
    show([mission()]);

    expect(screen.getAllByRole("button", { name: "From preset" })).toHaveLength(
      2,
    );
    expect(
      screen.getAllByRole("button", { name: "From scenario" }),
    ).toHaveLength(2);
  });

  it("does not repeat the pickers when there are no missions to scroll past", () => {
    show([]);

    expect(screen.getAllByRole("button", { name: "From preset" })).toHaveLength(
      1,
    );
    expect(
      screen.getAllByRole("button", { name: "From scenario" }),
    ).toHaveLength(1);
  });

  it("opens the same preset picker the header button opens", () => {
    show([mission()]);
    const buttons = screen.getAllByRole("button", { name: "From preset" });

    fireEvent.click(buttons[buttons.length - 1]);

    expect(drawerOpen).toHaveBeenCalledTimes(1);
    expect(drawerOpen.mock.calls[0][0]).toMatchObject({
      title: "Add mission from preset",
    });
  });

  // Issue #6260. This drawer adds a mission, so its empty list says to attach.
  it("tells the Add mission drawer to attach a preset as a mission", () => {
    show([mission()]);
    const buttons = screen.getAllByRole("button", { name: "From preset" });
    fireEvent.click(buttons[buttons.length - 1]);

    const { content } = drawerOpen.mock.calls[0][0] as {
      content: Parameters<typeof render>[0];
    };
    cleanup();
    render(<MemoryRouter>{content}</MemoryRouter>);

    expect(
      screen.getByText(/^No skirmish presets yet\./, { selector: "p" })
        .textContent,
    ).toMatch(/then attach it here as a mission\.$/);
  });

  it("opens the same scenario picker the header button opens", () => {
    show([mission()]);
    const buttons = screen.getAllByRole("button", { name: "From scenario" });

    fireEvent.click(buttons[buttons.length - 1]);

    expect(drawerOpen).toHaveBeenCalledTimes(1);
    expect(drawerOpen.mock.calls[0][0]).toMatchObject({
      title: "Add mission from scenario",
    });
  });

  // Issue #6214. `show` gives the stored scenarios no source, so they stand for
  // shipped ones here, which the author cannot edit.
  it("hands the picker no unreleased shipped scenario", () => {
    show(
      [mission()],
      [
        source,
        {
          ...newScenario("Secret"),
          id: "secret",
          release: { status: "draft", players: "hidden" },
        },
      ],
    );
    fireEvent.click(
      screen.getAllByRole("button", { name: "From scenario" })[0],
    );

    const { content } = drawerOpen.mock.calls[0][0];
    expect(content.props.scenarios.map((s: Scenario) => s.id)).toEqual([
      "beachhead",
    ]);
  });
});

/**
 * Where the icon and background pickers sit (issue #2194).
 *
 * They were the first thing under the title, so opening a campaign with three
 * missions put one and a bit of them on screen at the default window size and
 * the rest below the fold. The art is set once and the missions are edited
 * constantly, so the section is now a disclosure that starts shut.
 *
 * The thing a disclosure can get wrong is discovery: a shut section that shows
 * nothing leaves a new author never learning there is an icon to set. So the
 * cases worth pinning are what the shut row says, and that a campaign with
 * nothing in it yet gets the section open without asking.
 */
describe("the campaign editor's presentation section", () => {
  const trigger = () => screen.getByRole("button", { name: /Presentation/ });

  it("starts shut on a campaign that has missions", () => {
    show([mission()]);

    expect(trigger().getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Icon picker")).toBeNull();
    expect(screen.queryByText("Background picker")).toBeNull();
  });

  it("starts open on a campaign with no missions", () => {
    // Nothing below it to be in the way of, and a campaign with no missions is
    // still being set up (issue #2190 calls it a Draft).
    show([]);

    expect(trigger().getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Icon picker")).toBeTruthy();
    expect(screen.getByText("Background picker")).toBeTruthy();
  });

  it("says nothing is set yet, so a shut section is still an invitation", () => {
    show([mission()]);

    expect(
      screen.getByText("No icon or background yet · No cover"),
    ).toBeTruthy();
  });

  it("says which of the two is set", () => {
    show([mission()], [], { icon: { kind: "file", file: "emblem.png" } });

    expect(screen.getByText("Icon set, no background · No cover")).toBeTruthy();
  });

  it("opens on click, putting the pickers back", () => {
    show([mission()]);

    fireEvent.click(trigger());

    expect(trigger().getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Icon picker")).toBeTruthy();
  });

  it("remembers being opened, so the next campaign opened is open too", () => {
    show([mission()]);
    fireEvent.click(trigger());
    cleanup();

    // A different campaign, with missions, so nothing but the remembered
    // choice can be holding it open.
    show([plain("m9", "Second")]);

    expect(trigger().getAttribute("aria-expanded")).toBe("true");
  });

  it("remembers being shut, even where it would have opened itself", () => {
    show([]);
    fireEvent.click(trigger());
    cleanup();

    show([]);

    expect(trigger().getAttribute("aria-expanded")).toBe("false");
  });

  /**
   * Opening a disclosure is a view preference, not an edit. Storing it on the
   * campaign would queue a write and stamp `updatedAt`, so a click that changed
   * nothing would move the campaign to the top of a list sorted by when it was
   * last touched.
   */
  it("never writes the campaign document", () => {
    show([mission()]);

    fireEvent.click(trigger());
    fireEvent.click(trigger());

    expect(campaignSave).not.toHaveBeenCalled();
  });
});

/**
 * Reordering by dragging a row (issue #2262).
 *
 * The arrows move a mission one place per click, so mission 2 reaching
 * position 9 was seven of them. Dragging is the addition, and the thing it
 * must not cost is the arrows: they are named, they are in the tab order, and
 * they are the only reorder path that works without a pointer.
 *
 * happy-dom lays nothing out, so every box is at 0,0 until it is told
 * otherwise. Where a dragged mission lands is decided entirely by where the
 * rows are on screen, so each test stacks the cards itself and then drags
 * against those positions.
 */
const ROW_HEIGHT = 100;

/** Stack the mission cards down the page, and hand them back in order. */
function stackRows(): HTMLElement[] {
  const rows = Array.from(
    document.querySelectorAll<HTMLElement>("[data-mission-row]"),
  );
  rows.forEach((row, i) => {
    row.getBoundingClientRect = () =>
      ({
        top: i * ROW_HEIGHT,
        bottom: (i + 1) * ROW_HEIGHT,
        height: ROW_HEIGHT,
        left: 0,
        right: 400,
        width: 400,
        x: 0,
        y: i * ROW_HEIGHT,
        toJSON: () => ({}),
      }) as DOMRect;
  });
  return rows;
}

/** The middle of row `i`, in the same coordinates `stackRows` hands out. */
function middleOf(i: number): number {
  return i * ROW_HEIGHT + ROW_HEIGHT / 2;
}

function handleOf(row: HTMLElement): HTMLElement {
  return row.querySelector("[data-drag-handle]") as HTMLElement;
}

/** Press `on`, and report where the pointer went down. */
function press(on: HTMLElement, y: number) {
  fireEvent.pointerDown(on, { pointerId: 1, clientX: 10, clientY: y });
  return { pointerId: 1, clientX: 10, clientY: y };
}

/** The whole gesture: press a row's handle, drag to `y`, let go. */
function dragRowTo(from: number, y: number) {
  const rows = stackRows();
  const handle = handleOf(rows[from]);
  press(handle, middleOf(from));
  fireEvent.pointerMove(handle, { pointerId: 1, clientX: 10, clientY: y });
  fireEvent.pointerUp(handle, { pointerId: 1, clientX: 10, clientY: y });
}

/** The card the drop line is currently drawn on, and which edge it is on. */
function dropLine(): { row: number; edge: string } | null {
  const line = document.querySelector("[data-drop-line]");
  if (!line) return null;
  const row = line.closest<HTMLElement>("[data-mission-row]");
  return {
    row: Number(row?.dataset.missionRow),
    edge: line.getAttribute("data-drop-line") as string,
  };
}

const four = () => [
  plain("m1", "First"),
  plain("m2", "Second"),
  plain("m3", "Third"),
  plain("m4", "Fourth"),
];

/** The order the page last wrote, once the write has been asked for. */
async function savedTitles(): Promise<string[]> {
  await vi.waitFor(() => expect(campaignSave).toHaveBeenCalled());
  return savedMissions().map((m) => m.title);
}

/** Long enough for a write the page did ask for to reach the plugin, so
 *  "nothing was written" is a claim about the queue having drained rather
 *  than about having looked too early. */
async function nothingWritten() {
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(campaignSave).not.toHaveBeenCalled();
}

describe("dragging a mission to a new position", () => {
  it("moves it the whole way in one gesture, not one place at a time", async () => {
    show(four());

    // Down past the middle of the last card: seven arrow clicks' worth of
    // travel in the campaign the issue describes, one gesture here.
    dragRowTo(0, middleOf(3) + 10);

    expect(await savedTitles()).toEqual(["Second", "Third", "Fourth", "First"]);
    expect(campaignSave).toHaveBeenCalledTimes(1);
  });

  it("moves a mission up the list as well as down", async () => {
    show(four());

    dragRowTo(3, middleOf(1) - 10);

    expect(await savedTitles()).toEqual(["First", "Fourth", "Second", "Third"]);
  });

  it("says where the mission will land before it is let go", () => {
    show(four());
    const rows = stackRows();
    const handle = handleOf(rows[0]);

    press(handle, middleOf(0));
    fireEvent.pointerMove(handle, {
      pointerId: 1,
      clientX: 10,
      clientY: middleOf(2) - 10,
    });

    // Above the third card's midpoint, so it lands between Second and Third,
    // and the line is drawn on the card it would land above.
    expect(dropLine()).toEqual({ row: 2, edge: "before" });
    // And nothing is written until the author lets go.
    expect(campaignSave).not.toHaveBeenCalled();
  });

  it("draws the line under the last card when the drop is past the end", () => {
    show(four());
    const rows = stackRows();
    const handle = handleOf(rows[0]);

    press(handle, middleOf(0));
    fireEvent.pointerMove(handle, {
      pointerId: 1,
      clientX: 10,
      clientY: middleOf(3) + 20,
    });

    expect(dropLine()).toEqual({ row: 3, edge: "end" });
  });

  it("takes the line away once the mission has landed", () => {
    show(four());

    dragRowTo(0, middleOf(2));

    expect(dropLine()).toBeNull();
  });

  it("marks the card being carried, so it is clear which one is moving", () => {
    show(four());
    const rows = stackRows();

    press(handleOf(rows[1]), middleOf(1));
    fireEvent.pointerMove(handleOf(rows[1]), {
      pointerId: 1,
      clientX: 10,
      clientY: middleOf(3),
    });

    expect(stackRows()[1].className).toContain("opacity-50");
    expect(stackRows()[0].className).not.toContain("opacity-50");
  });

  it("writes nothing when the mission is dropped where it started", async () => {
    show(four());

    dragRowTo(1, middleOf(1));

    await nothingWritten();
  });

  it("does not treat a press that barely moves as a drag", async () => {
    show(four());
    const rows = stackRows();
    const handle = handleOf(rows[0]);

    press(handle, middleOf(0));
    fireEvent.pointerMove(handle, {
      pointerId: 1,
      clientX: 11,
      clientY: middleOf(0) + 2,
    });

    expect(dropLine()).toBeNull();

    fireEvent.pointerUp(handle, {
      pointerId: 1,
      clientX: 11,
      clientY: middleOf(0) + 2,
    });

    await nothingWritten();
  });

  it("puts the mission back when the drag is abandoned with Escape", async () => {
    show(four());
    const rows = stackRows();
    const handle = handleOf(rows[0]);

    press(handle, middleOf(0));
    fireEvent.pointerMove(handle, {
      pointerId: 1,
      clientX: 10,
      clientY: middleOf(3),
    });
    fireEvent.keyDown(window, { key: "Escape" });

    expect(dropLine()).toBeNull();

    fireEvent.pointerUp(handle, {
      pointerId: 1,
      clientX: 10,
      clientY: middleOf(3),
    });

    await nothingWritten();
    expect(screen.getByText("1. First")).toBeTruthy();
  });

  it("writes nothing when the system takes the gesture away", async () => {
    show(four());
    const rows = stackRows();
    const handle = handleOf(rows[0]);

    press(handle, middleOf(0));
    fireEvent.pointerMove(handle, {
      pointerId: 1,
      clientX: 10,
      clientY: middleOf(3),
    });
    fireEvent.pointerCancel(handle, { pointerId: 1 });

    expect(dropLine()).toBeNull();
    await nothingWritten();
  });
});

/**
 * What a drag must not cost. Only the handle carries the gesture, so every
 * other control on the row still does what it did, and the arrows stay the
 * reorder path for anyone not using a pointer.
 */
describe("the mission row's other controls, now a row can be dragged", () => {
  it("keeps both arrows, named after the mission they move", () => {
    show(four());

    expect(screen.getByRole("button", { name: "Move Second up" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Move Second down" }),
    ).toBeTruthy();
    // The ends of the list still have nowhere to go.
    expect(
      screen
        .getByRole("button", { name: "Move First up" })
        .hasAttribute("disabled"),
    ).toBe(true);
    expect(
      screen
        .getByRole("button", { name: "Move Fourth down" })
        .hasAttribute("disabled"),
    ).toBe(true);
  });

  it("still moves a mission one place per arrow click", async () => {
    show(four());

    fireEvent.click(screen.getByRole("button", { name: "Move Third up" }));

    expect(await savedTitles()).toEqual(["First", "Third", "Second", "Fourth"]);
  });

  it("moves a mission down from the arrow too", async () => {
    show(four());

    fireEvent.click(screen.getByRole("button", { name: "Move First down" }));

    expect(await savedTitles()).toEqual(["Second", "First", "Third", "Fourth"]);
  });

  it("never starts a drag from an arrow button", async () => {
    show(four());
    stackRows();
    const arrow = screen.getByRole("button", { name: "Move First down" });

    press(arrow, middleOf(0));
    fireEvent.pointerMove(arrow, {
      pointerId: 1,
      clientX: 10,
      clientY: middleOf(3),
    });

    expect(dropLine()).toBeNull();

    fireEvent.pointerUp(arrow, {
      pointerId: 1,
      clientX: 10,
      clientY: middleOf(3),
    });

    await nothingWritten();
  });

  it("never starts a drag from the row's own actions", async () => {
    show(four());
    stackRows();

    for (const name of ["Edit", "Preview First", "Duplicate First"]) {
      const button = screen.getAllByRole("button", { name })[0];
      press(button, middleOf(0));
      fireEvent.pointerMove(button, {
        pointerId: 1,
        clientX: 10,
        clientY: middleOf(3),
      });
      expect(dropLine()).toBeNull();
      fireEvent.pointerUp(button, {
        pointerId: 1,
        clientX: 10,
        clientY: middleOf(3),
      });
    }

    await nothingWritten();
  });

  it("hides the drag handle from a screen reader and from the tab order", () => {
    show(four());
    const handle = handleOf(stackRows()[0]);

    // The arrows say the same thing and can be reached without a pointer, so
    // a handle in the tab order would only be a stop that does nothing.
    expect(handle.getAttribute("aria-hidden")).toBe("true");
    expect(handle.tagName).toBe("SPAN");
    expect(handle.hasAttribute("tabindex")).toBe(false);
  });
});

/**
 * Where the keyboard focus lands when an arrow press reaches the end of the
 * list (issue #2397).
 *
 * Each arrow is switched off once its mission is already at that end, and a
 * disabled control cannot hold focus in any engine. Measured live on macOS,
 * the press that lands a mission at the top or the bottom drops the focus
 * to `document.body`. happy-dom does not reproduce that part on its own,
 * since it leaves `activeElement` on a button after disabling it, unlike a
 * real browser, so what these tests pin is the page's own redirect: the
 * row's other arrow, still enabled, takes the focus.
 */
const pair = () => [plain("m1", "First"), plain("m2", "Second")];

describe("keyboard focus at the ends of the mission list (issue #2397)", () => {
  it("moves focus to the down arrow when the up press reaches the top", async () => {
    show(pair());

    const upSecond = screen.getByRole("button", { name: "Move Second up" });
    upSecond.focus();
    fireEvent.click(upSecond);
    await savedTitles();

    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Move Second down" }),
    );
  });

  it("moves focus to the up arrow when the down press reaches the bottom", async () => {
    show(pair());

    const downFirst = screen.getByRole("button", { name: "Move First down" });
    downFirst.focus();
    fireEvent.click(downFirst);
    await savedTitles();

    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Move First up" }),
    );
  });

  it("leaves focus on the same arrow for a press that is not at the end", async () => {
    show(four());

    const upThird = screen.getByRole("button", { name: "Move Third up" });
    upThird.focus();
    fireEvent.click(upThird);
    await savedTitles();

    // Third moved to second place, which disables nothing on its row, so
    // there is no reason to move the focus off the button the author is
    // still pressing.
    expect(document.activeElement).toBe(upThird);
  });
});

/**
 * Reordering by typing a position (issue #2394).
 *
 * Dragging answered the seven-clicks complaint for anyone holding a pointer
 * and for nobody else. This is the reorder that costs one action from a
 * keyboard, so what has to hold is the pair the issue names: the mission that
 * moved keeps the focus, and the move is said out loud. And because the box
 * takes a number typed by hand, the answers to a bad one are as much a part of
 * it as the answers to a good one.
 */
function positionBox(title: string): HTMLInputElement {
  return screen.getByLabelText(`Move ${title} to position`) as HTMLInputElement;
}

/** Focus a mission's position box, type `value`, and press Enter. */
function typePosition(title: string, value: string) {
  const box = positionBox(title);
  box.focus();
  fireEvent.change(box, { target: { value } });
  fireEvent.keyDown(box, { key: "Enter" });
}

/** What the mission list's live region is saying. */
function said(): string {
  const regions = document.querySelectorAll("[aria-live='polite']");
  if (regions.length !== 1) {
    throw new Error(`${regions.length} live regions, expected one`);
  }
  return regions[0].textContent ?? "";
}

describe("moving a mission to a position typed in", () => {
  it("moves it the whole way in one go, not one press per place", async () => {
    show(four());

    typePosition("First", "4");

    expect(await savedTitles()).toEqual(["Second", "Third", "Fourth", "First"]);
    expect(campaignSave).toHaveBeenCalledTimes(1);
  });

  it("moves a mission up the list as well as down", async () => {
    show(four());

    typePosition("Fourth", "2");

    expect(await savedTitles()).toEqual(["First", "Fourth", "Second", "Third"]);
  });

  it("leaves the focus on the mission that moved", async () => {
    show(four());

    typePosition("First", "4");
    await savedTitles();

    // The same box, now the last row's. A reorder that dropped the author back
    // on the document body would leave them nowhere in a list that has just
    // changed shape.
    //
    // This pins the requirement rather than the code that meets it. Both
    // happy-dom and the macOS webview keep the focus on a node React moves, so
    // it passes with the page's own refocus taken out, which is what makes the
    // refocus a guard against the engines neither of those two stands in for.
    expect(document.activeElement).toBe(positionBox("First"));
    expect(
      positionBox("First").closest<HTMLElement>("[data-mission-row]")?.dataset
        .missionRow,
    ).toBe("3");
  });

  it("says where the mission went", async () => {
    show(four());

    typePosition("First", "4");
    await savedTitles();

    expect(said()).toBe("Moved First to position 4 of 4.");
  });

  it("shows the position the mission is at, and follows it when it moves", () => {
    show(four());

    expect(positionBox("Second").value).toBe("2");

    // Moved by something else entirely, so the box has to follow rather than
    // keep showing the place the mission has left.
    fireEvent.click(screen.getByRole("button", { name: "Move Second up" }));

    expect(positionBox("Second").value).toBe("1");
  });

  it("refuses a position past the end of the list", async () => {
    show(four());

    typePosition("First", "9");

    await nothingWritten();
    expect(positionBox("First").value).toBe("1");
    expect(said()).toBe("Give First a position between 1 and 4.");
  });

  it("refuses a position before the first", async () => {
    show(four());

    typePosition("Third", "0");

    await nothingWritten();
    expect(positionBox("Third").value).toBe("3");
    expect(said()).toBe("Give Third a position between 1 and 4.");
  });

  it("refuses a position that is not a whole place in the list", async () => {
    show(four());

    typePosition("First", "2.5");

    await nothingWritten();
    expect(positionBox("First").value).toBe("1");
    expect(said()).toBe("Give First a position between 1 and 4.");
  });

  it("refuses an empty box", async () => {
    show(four());

    typePosition("First", "");

    await nothingWritten();
    expect(positionBox("First").value).toBe("1");
    expect(said()).toBe("Give First a position between 1 and 4.");
  });

  it("refuses a word, which the box will not hold in the first place", async () => {
    show(four());
    const box = positionBox("First");

    // A number box keeps nothing it cannot read as a number, so a typed word
    // never reaches the value at all and arrives here as an empty box. The
    // press still has to be answered, and answered the same way.
    fireEvent.change(box, { target: { value: "last" } });
    expect(box.value).toBe("");

    fireEvent.keyDown(box, { key: "Enter" });

    await nothingWritten();
    expect(positionBox("First").value).toBe("1");
    expect(said()).toBe("Give First a position between 1 and 4.");
  });

  it("writes nothing for the position the mission is already in, and says so", async () => {
    show(four());

    typePosition("Second", "2");

    await nothingWritten();
    expect(said()).toBe("Second is already at position 2.");
  });

  it("abandons what was typed when the box is left without pressing Enter", async () => {
    show(four());
    const box = positionBox("First");

    // A 1 on the way to 10 must not move anything when Tab takes the focus
    // away before the second digit.
    fireEvent.change(box, { target: { value: "3" } });
    fireEvent.blur(box);

    await nothingWritten();
    expect(positionBox("First").value).toBe("1");
    expect(said()).toBe("");
  });

  it("has nothing to offer a campaign of one mission", () => {
    show([plain("m1", "First")]);

    // The only position it could be given is the one it is in, which is why
    // both of its arrows are dead too.
    expect(positionBox("First").hasAttribute("disabled")).toBe(true);
  });

  it("says an arrow move and a dropped row too, in the same words", async () => {
    show(four());

    fireEvent.click(screen.getByRole("button", { name: "Move Third up" }));
    await vi.waitFor(() =>
      expect(said()).toBe("Moved Third to position 2 of 4."),
    );

    dragRowTo(0, middleOf(3) + 10);
    await vi.waitFor(() =>
      expect(said()).toBe("Moved First to position 4 of 4."),
    );
  });

  it("never starts a drag from the position box", async () => {
    show(four());
    stackRows();
    const box = positionBox("First");

    press(box, middleOf(0));
    fireEvent.pointerMove(box, {
      pointerId: 1,
      clientX: 10,
      clientY: middleOf(3),
    });

    expect(dropLine()).toBeNull();

    fireEvent.pointerUp(box, {
      pointerId: 1,
      clientX: 10,
      clientY: middleOf(3),
    });

    await nothingWritten();
  });
});

/** Stands in for the mission briefing, naming the mission it was asked for. */
function PlayerBriefing() {
  const { missionId } = useParams();
  return <div>{`the briefing for ${missionId}`}</div>;
}

/**
 * The editor with the two player-facing routes mounted alongside it, so a
 * Preview click can be read as the navigation it is. The real pages are not
 * rendered: what is being asserted is which page the author is sent to, and
 * both of those pages have their own tests.
 */
function showWithPlayerPages(missions: CampaignMission[]) {
  useCampaigns.mockReturnValue({
    campaigns: [{ campaign: campaign(missions), source: "local" }],
    loading: false,
    error: null,
  });
  useScenarios.mockReturnValue({ scenarios: [], loading: false });
  render(
    <MemoryRouter initialEntries={["/campaign-builder/c1"]}>
      <Routes>
        <Route path="/campaign-builder/:id" element={<CampaignEditPage />} />
        <Route
          path="/campaign/:id"
          element={<div>the campaign as a player sees it</div>}
        />
        <Route path="/campaign/:id/:missionId" element={<PlayerBriefing />} />
      </Routes>
    </MemoryRouter>,
  );
}

/**
 * Looking at what the player will see (issue #2197).
 *
 * The editor sends the author to the player's own pages rather than drawing a
 * copy of them, so most of what could go wrong is not reachable from here. Two
 * things are, and both would show the author something untrue.
 *
 * The first is timing. The title and description write on blur, so the click
 * that opens the preview is racing the write its own blur asked for, and
 * arriving a keystroke early shows a page built from the previous document.
 *
 * The second is a campaign with no missions. The play list drops that
 * campaign's link outright (issue #2219), so offering the author a page no
 * player can open would be the preview lying about the one thing it is for.
 */
describe("previewing a campaign as a player", () => {
  const previewButton = () => screen.getByRole("button", { name: "Preview" });

  it("opens the campaign's own player-facing page", async () => {
    showWithPlayerPages([mission()]);

    fireEvent.click(previewButton());

    expect(
      await screen.findByText("the campaign as a player sees it"),
    ).toBeTruthy();
  });

  it("opens a mission's briefing straight from its row", async () => {
    // The detail page locks every mission the player has not reached, so
    // going through it would not get the author to a later briefing at all.
    showWithPlayerPages([plain("m1", "First"), plain("m2", "Second")]);

    fireEvent.click(screen.getByRole("button", { name: "Preview Second" }));

    expect(await screen.findByText("the briefing for m2")).toBeTruthy();
  });

  it("offers nothing to preview on a campaign with no missions, and says why", () => {
    showWithPlayerPages([]);

    expect(previewButton().hasAttribute("disabled")).toBe(true);
    // The play list's own words for this campaign, so an author who read them
    // there reads the same ones here.
    expect(screen.getByText("No missions yet")).toBeTruthy();
  });

  it("waits for a pending write, so the page opened is not a keystroke behind", async () => {
    let finish: (() => void) | undefined;
    campaignSave.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({});
        }),
    );
    showWithPlayerPages([mission()]);

    fireEvent.change(titleBox(), { target: { value: "Landfall II" } });
    fireEvent.blur(titleBox());
    fireEvent.click(previewButton());

    // The write is still in flight, so the author is still in the editor.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText("the campaign as a player sees it")).toBeNull();

    finish?.();
    expect(
      await screen.findByText("the campaign as a player sees it"),
    ).toBeTruthy();
    expect(
      JSON.parse(campaignSave.mock.calls.at(-1)?.[0].json ?? "{}").title,
    ).toBe("Landfall II");
  });

  it("stays put when the write was refused, keeping the retry on screen", async () => {
    campaignSave.mockRejectedValueOnce(new Error(REFUSED));
    showWithPlayerPages([mission()]);

    fireEvent.change(titleBox(), { target: { value: "Landfall II" } });
    fireEvent.blur(titleBox());
    fireEvent.click(previewButton());

    expect(await screen.findByText(NOT_SAVED)).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy(),
    );
    expect(screen.queryByText("the campaign as a player sees it")).toBeNull();
  });
});

/**
 * How the top of the page reads (issue #2193).
 *
 * It opened on two bare bordered boxes with no labels on them, and a lone
 * bordered box across the top of a page is the shape of a search field, so the
 * campaign's own name read as something to type a query into.
 *
 * The title is the page's heading now and is edited where it sits, so what has
 * to hold is that it is still only a text box underneath: reachable and
 * writable without a mouse, and writing through the same queued save as
 * everything else on the page. An editable heading that needs a click to enter
 * an edit mode would have taken renaming away from the keyboard entirely.
 */
describe("the top of the campaign editor", () => {
  it("draws the campaign's title as the page's heading", () => {
    show([]);

    // The heading is the box, not a copy of the title printed beside one.
    const heading = titleBox().closest("h1");
    expect(heading).not.toBeNull();
    expect(within(heading as HTMLElement).getByRole("textbox")).toBe(
      titleBox(),
    );
    expect((titleBox() as HTMLInputElement).value).toBe("Landfall");
  });

  it("says on the page what the description box is for", () => {
    show([]);

    // A visible label, rather than an aria-label only a screen reader reaches.
    expect(screen.getByText("Description").tagName).toBe("LABEL");
    expect(screen.getByLabelText("Description").tagName).toBe("TEXTAREA");
  });

  it("renames the campaign from the keyboard alone", async () => {
    show([]);

    // No click anywhere. The box takes focus by itself, which is what being an
    // input rather than a click-to-edit heading buys, and Enter leaves it.
    titleBox().focus();
    expect(document.activeElement).toBe(titleBox());
    fireEvent.change(titleBox(), { target: { value: "Landfall II" } });
    fireEvent.keyDown(titleBox(), { key: "Enter" });

    expect(await screen.findByText(SAVED)).toBeTruthy();
    expect(
      JSON.parse(campaignSave.mock.calls.at(-1)?.[0].json ?? "{}").title,
    ).toBe("Landfall II");
  });

  it("keeps a rename committed with Enter when the author leaves at once", async () => {
    // The same race the Preview button already waits out for a click-away
    // blur (issue #2197). Enter is a second way to reach it, and an author who
    // presses Enter and then goes straight to Preview must not be shown a page
    // built from the name they just replaced.
    let finish: (() => void) | undefined;
    campaignSave.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({});
        }),
    );
    showWithPlayerPages([mission()]);

    titleBox().focus();
    fireEvent.change(titleBox(), { target: { value: "Landfall II" } });
    fireEvent.keyDown(titleBox(), { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Preview" }));

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText("the campaign as a player sees it")).toBeNull();

    finish?.();
    expect(
      await screen.findByText("the campaign as a player sees it"),
    ).toBeTruthy();
    expect(
      JSON.parse(campaignSave.mock.calls.at(-1)?.[0].json ?? "{}").title,
    ).toBe("Landfall II");
  });
});

/**
 * The campaign's map (issue #5929). A change of map, field or seed makes the
 * location ids mean nothing, so it takes the placements with it, and asks first
 * when there are any to lose.
 */
describe("the campaign's map", () => {
  const GENERATED = {
    source: "generated",
    style: "galaxy",
    seed: 7,
    nodeCount: 18,
    layout: "random",
  } as const;

  /** A campaign with a map and two of its three missions placed on it. */
  function showPlaced() {
    show(
      [
        { ...plain("m1", "Alpha"), location: "n1" },
        { ...plain("m2", "Bravo"), location: "n2" },
        plain("m3", "Charlie"),
      ],
      [],
      { map: { source: GENERATED, names: { n1: "Home" } } },
    );
    openSection();
  }

  const openSection = () =>
    fireEvent.click(screen.getByRole("button", { name: /^Map/ }));

  const click = (name: string) =>
    fireEvent.click(screen.getByRole("button", { name }));

  function saved(): Campaign {
    const last = campaignSave.mock.calls.at(-1)?.[0];
    if (!last) throw new Error("nothing was saved");
    return JSON.parse(last.json) as Campaign;
  }

  const field = (name: string) => screen.getByRole("radiogroup", { name });

  const LOST = "This can't be undone. 2 mission placements will be lost.";

  /** Open the hand-made drawer and draw what it was given. */
  function openPicker(button: string) {
    click(button);
    const opened = drawerOpen.mock.calls.at(-1)?.[0] as {
      content: React.ReactElement;
    };
    return within(render(opened.content).container);
  }

  beforeEach(() => {
    loadHandmadeMap.mockReset();
    loadHandmadeMap.mockResolvedValue({ ok: true, doc: handmade });
  });

  it("offers both kinds of map to a campaign with none", () => {
    show([]);

    expect(screen.getByRole("button", { name: "Generate a map" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Use a hand-made map" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove map" })).toBeNull();
  });

  it("starts shut once there are missions", () => {
    show([plain("m1", "Alpha")]);

    expect(screen.queryByRole("button", { name: "Generate a map" })).toBeNull();
  });

  it("generates a galaxy of the wizard's size", async () => {
    show([]);

    click("Generate a map");

    await waitFor(() => expect(campaignSave).toHaveBeenCalled());
    expect(saved().map).toEqual({
      source: {
        source: "generated",
        style: "galaxy",
        seed: expect.any(Number),
        nodeCount: 18,
        layout: "random",
      },
    });
    expect(chosenValueOf(field("Map style"))).toBe("galaxy");
    expect(chosenValueOf(field("Map size"))).toBe("18");
    expect(screen.getByTestId("campaign-map").textContent).toBe("edit 18");
  });

  it("stores the field that was changed and keeps the seed", async () => {
    show([], [], { map: { source: GENERATED } });

    choose(field("Map style"), "territories");

    await waitFor(() => expect(campaignSave).toHaveBeenCalled());
    expect(saved().map?.source).toEqual({ ...GENERATED, style: "territories" });
  });

  it("leaves the planet out again for Surprise me", async () => {
    show([], [], {
      map: {
        source: { ...GENERATED, style: "territories", planet: "temperate" },
      },
    });

    choose(field("Planet"), "random");

    await waitFor(() => expect(campaignSave).toHaveBeenCalled());
    expect(saved().map?.source).not.toHaveProperty("planet");
  });

  it("rerolls to another seed", async () => {
    show([], [], { map: { source: GENERATED } });

    click("Reroll");

    await waitFor(() => expect(campaignSave).toHaveBeenCalled());
    const source = saved().map?.source;
    expect(source).toEqual({ ...GENERATED, seed: expect.any(Number) });
    expect(source).not.toEqual(GENERATED);
  });

  it("removes the map without asking when nothing is placed", async () => {
    show([], [], { map: { source: GENERATED } });

    click("Remove map");

    await waitFor(() => expect(campaignSave).toHaveBeenCalled());
    expect(saved()).not.toHaveProperty("map");
  });

  it("says how many placements a reroll loses, and clears them once agreed", async () => {
    showPlaced();

    click("Reroll");
    expect(screen.getByText(LOST)).toBeTruthy();
    expect(campaignSave).not.toHaveBeenCalled();
    click("Change map");

    await waitFor(() => expect(campaignSave).toHaveBeenCalled());
    expect(saved().map).toEqual({
      source: { ...GENERATED, seed: expect.any(Number) },
    });
    for (const mission of saved().missions) {
      expect(mission).not.toHaveProperty("location");
    }
  });

  it("asks before a field change, and leaves everything on Cancel", () => {
    showPlaced();

    choose(field("Map size"), "28");
    expect(screen.getByText(LOST)).toBeTruthy();
    click("Cancel");

    expect(screen.queryByText(LOST)).toBeNull();
    expect(chosenValueOf(field("Map size"))).toBe("18");
    expect(campaignSave).not.toHaveBeenCalled();
  });

  it("asks before removing the map", async () => {
    showPlaced();

    click("Remove map");
    expect(screen.getByText("Remove the map?")).toBeTruthy();
    const confirm = screen
      .getByText(LOST)
      .closest("[data-slot='popover-content']");
    fireEvent.click(
      within(confirm as HTMLElement).getByRole("button", {
        name: "Remove map",
      }),
    );

    await waitFor(() => expect(campaignSave).toHaveBeenCalled());
    expect(saved()).not.toHaveProperty("map");
    expect(saved().missions.filter((m) => "location" in m)).toEqual([]);
  });

  it("lists the hand-made maps with where each comes from, and takes one", async () => {
    show([]);
    const drawer = openPicker("Use a hand-made map");

    expect(
      drawer.getByRole("button", { name: /The Fens/ }).textContent,
    ).toContain("From the game");
    fireEvent.click(drawer.getByRole("button", { name: /The Isles/ }));

    await waitFor(() => expect(campaignSave).toHaveBeenCalled());
    expect(saved().map).toEqual({
      source: {
        source: "handmade",
        id: "isles",
        fingerprint: "abc",
        title: "The Isles",
      },
    });
    expect(loadHandmadeMap).toHaveBeenCalledWith("isles");
    expect(screen.getByRole("button", { name: "Change" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reroll" })).toBeNull();
  });

  it("asks before a hand-made map takes the place of a placed one", async () => {
    show([{ ...plain("m1", "Alpha"), location: "n1" }], [], {
      map: { source: { source: "handmade", id: "fens" } },
    });
    openSection();
    const drawer = openPicker("Change");

    fireEvent.click(drawer.getByRole("button", { name: /The Isles/ }));

    expect(
      await screen.findByText(
        "This can't be undone. 1 mission placement will be lost.",
      ),
    ).toBeTruthy();
    expect(campaignSave).not.toHaveBeenCalled();
  });

  it("imports a zip from the drawer and uses the map", async () => {
    openDialog.mockResolvedValue("/tmp/isles.zip");
    importHandmadeMap.mockResolvedValue({
      status: "imported",
      id: "isles",
      doc: handmade,
      skipped: 0,
    });
    show([]);
    const drawer = openPicker("Use a hand-made map");

    fireEvent.click(drawer.getByRole("button", { name: "Import map" }));
    fireEvent.click(
      await drawer.findByRole("button", { name: "Use this map" }),
    );

    await waitFor(() => expect(campaignSave).toHaveBeenCalled());
    expect(saved().map?.source).toMatchObject({ id: "isles" });
  });

  /** The generated map's own locations. */
  const nodes =
    resolveCampaignMap(
      { source: GENERATED },
      { id: "c1", title: "Landfall" },
      () => null,
    )?.nodes ?? [];
  const [first, second] = nodes;

  const onMap = (name: string) => click(`on the map: ${name}`);

  /** The mission's row in the list beside the map. */
  const row = (title: RegExp) =>
    within(screen.getByRole("list", { name: "Missions to place" })).getByRole(
      "button",
      { name: title },
    );

  function showUnplaced(art: Partial<Campaign> = {}) {
    show([plain("m1", "Alpha"), plain("m2", "Bravo")], [], {
      map: { source: GENERATED },
      ...art,
    });
    openSection();
  }

  const locations = () => saved().missions.map((m) => m.location);

  it("places the selected mission on the location clicked", async () => {
    showUnplaced();

    fireEvent.click(row(/Alpha/));
    onMap(first.name);

    await waitFor(() => expect(campaignSave).toHaveBeenCalled());
    expect(locations()).toEqual([first.id, undefined]);
    expect(row(/Alpha/).textContent).toContain(first.name);
    expect(row(/Alpha/).getAttribute("aria-pressed")).toBe("true");
    expect(
      screen
        .getByRole("button", { name: `on the map: ${first.name}` })
        .getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("clears the mission when its own location is clicked again", async () => {
    showUnplaced();

    fireEvent.click(row(/Alpha/));
    onMap(first.name);
    onMap(first.name);

    await waitFor(() => expect(campaignSave).toHaveBeenCalledTimes(2));
    expect(saved().missions[0]).not.toHaveProperty("location");
    expect(row(/Alpha/).textContent).toContain("Not placed");
  });

  it("puts two missions on one location", async () => {
    showUnplaced();

    fireEvent.click(row(/Alpha/));
    onMap(first.name);
    fireEvent.click(row(/Bravo/));
    onMap(first.name);

    await waitFor(() => expect(campaignSave).toHaveBeenCalledTimes(2));
    expect(locations()).toEqual([first.id, first.id]);
  });

  it("renames a location picked with no mission selected", async () => {
    showUnplaced();

    onMap(second.name);
    const box = screen.getByLabelText("Location name") as HTMLInputElement;
    expect(box.value).toBe(second.name);
    fireEvent.change(box, { target: { value: "Gull Point" } });
    fireEvent.blur(box);

    await waitFor(() => expect(campaignSave).toHaveBeenCalled());
    expect(saved().map?.names).toEqual({ [second.id]: "Gull Point" });
    expect(box.value).toBe("Gull Point");
    expect(
      screen.getByRole("button", { name: "on the map: Gull Point" }),
    ).toBeTruthy();
  });

  it("drops the entry for a blank name", async () => {
    showUnplaced({
      map: { source: GENERATED, names: { [second.id]: "Gull Point" } },
    });

    onMap("Gull Point");
    const box = screen.getByLabelText("Location name") as HTMLInputElement;
    fireEvent.change(box, { target: { value: "  " } });
    fireEvent.blur(box);

    await waitFor(() => expect(campaignSave).toHaveBeenCalled());
    expect(saved().map).toEqual({ source: GENERATED });
    expect(box.value).toBe(second.name);
  });

  it("writes nothing for a name left as it was", () => {
    showUnplaced();

    onMap(second.name);
    fireEvent.blur(screen.getByLabelText("Location name"));

    expect(campaignSave).not.toHaveBeenCalled();
  });

  it("offers no name field while a mission is selected", () => {
    showUnplaced();

    onMap(second.name);
    fireEvent.click(row(/Alpha/));

    expect(screen.queryByLabelText("Location name")).toBeNull();
  });

  const card = (index: number) =>
    document.querySelector(`[data-mission-row="${index}"]`)?.textContent ?? "";

  it("names each mission's location on its card, or marks it not placed", () => {
    show(
      [
        { ...plain("m1", "Alpha"), location: first.id },
        plain("m2", "Bravo"),
        { ...plain("m3", "Charlie"), location: "gone" },
      ],
      [],
      { map: { source: GENERATED, names: { [first.id]: "Home" } } },
    );

    expect(card(0)).toContain("Home");
    expect(card(0)).not.toContain("Not placed");
    expect(card(1)).toContain("Not placed");
    expect(card(2)).toContain("Not placed");
  });

  it("marks nothing on a campaign with no map", () => {
    show([plain("m1", "Alpha")]);

    expect(card(0)).not.toContain("Not placed");
  });
});

describe("a mission that is not Ready, in the editor (issue #6214)", () => {
  const soon = { status: "soon", players: "locked" } as const;

  /** Press From scenario and pick from the drawer it opens. */
  function addFromScenario(scenario: Scenario) {
    fireEvent.click(
      screen.getAllByRole("button", { name: "From scenario" })[0],
    );
    const picker = drawerOpen.mock.calls.at(-1)?.[0].content;
    act(() => picker.props.onPick(scenario));
  }

  it("says on the row what the status is and whether players see it", () => {
    show([
      { ...plain("m1", "Ridge"), release: soon },
      {
        ...plain("m2", "Dam"),
        release: { status: "draft", players: "hidden" },
      },
    ]);

    const [ridge, dam] = screen.getAllByRole("listitem");
    expect(within(ridge).getByText("Coming soon")).toBeTruthy();
    expect(within(ridge).queryByText("Hidden")).toBeNull();
    expect(within(dam).getByText("Draft")).toBeTruthy();
    expect(within(dam).getByText("Hidden")).toBeTruthy();
  });

  it("adds a blank mission, Coming soon and with no game or map", async () => {
    show([]);

    fireEvent.click(screen.getByRole("button", { name: "Blank mission" }));
    await vi.waitFor(() => expect(campaignSave).toHaveBeenCalled());

    const [added] = savedMissions();
    expect(added.release).toEqual(soon);
    expect(added.snapshot.gameName).toBe("");
    expect(added.snapshot.mapName).toBe("");
    expect(screen.getByText("1. New mission")).toBeTruthy();
    // Nothing is wrong with it, so neither gap is tinted as a problem.
    expect(screen.getByText("No game").className).not.toContain("amber");
    expect(screen.getByText("No map").className).not.toContain("amber");
    // The row after the list offers it too.
    expect(
      screen.getAllByRole("button", { name: "Blank mission" }),
    ).toHaveLength(2);
  });

  it("still tints the missing game and map of a Ready mission", () => {
    const blank = plain("m1", "Ridge");
    show([
      { ...blank, snapshot: { ...blank.snapshot, gameName: "", mapName: "" } },
    ]);

    expect(screen.getByText("No game").className).toContain("amber");
    expect(screen.getByText("No map").className).toContain("amber");
  });

  it("copies the scenario's status to a mission added from it", async () => {
    show([]);

    addFromScenario({ ...source, release: soon });
    await vi.waitFor(() => expect(campaignSave).toHaveBeenCalled());

    expect(savedMissions()[0].release).toEqual(soon);
  });

  it("leaves the mission's status alone when its copy is updated", async () => {
    show(
      [{ ...scenarioMission(asAttached), release: soon }],
      [{ ...asStored, release: { status: "draft", players: "hidden" } }],
      {},
      // The author's own, which is offered for a new copy however unfinished.
      "local",
    );

    fireEvent.click(screen.getByRole("button", { name: UPDATE }));
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    await vi.waitFor(() => expect(campaignSave).toHaveBeenCalled());

    expect(savedMissions()[0].scenario?.updatedAt).toBe(STORED_AT);
    expect(savedMissions()[0].release).toEqual(soon);
  });
});

describe("picking the campaign's art from game files", () => {
  it("uses the first mission that names a game, past a blank one", () => {
    const blank = plain("m1", "Ridge");
    const named = plain("m2", "Dam");
    show([
      {
        ...blank,
        release: { status: "soon", players: "locked" },
        snapshot: { ...blank.snapshot, gameName: "", mapName: "" },
      },
      { ...named, snapshot: { ...named.snapshot, gameName: "BAR 1.0" } },
    ]);

    // An empty campaign opens the group itself, and this one has missions.
    fireEvent.click(screen.getByRole("button", { name: /^Presentation/ }));

    for (const slot of ["Icon", "Background", "Cover"]) {
      expect(screen.getByText(`${slot} picker`).getAttribute("data-game")).toBe(
        "BAR 1.0",
      );
    }
  });
});
