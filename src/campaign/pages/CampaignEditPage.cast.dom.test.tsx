// @vitest-environment happy-dom
/**
 * The cast, briefing layout and briefing facts on the campaign edit page
 * (issue #6272). What is asserted is the document the page asked the plugin to
 * store, and that a campaign that touches none of these stores none of them.
 */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@picoframe/frame", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
  useDrawer: () => ({ open: vi.fn(), close: () => {}, isOpen: false }),
}));

const {
  campaignSave,
  campaignMediaDelete,
  useCampaigns,
  useScenarios,
  refreshCampaigns,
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
}));
vi.mock("../bindings", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("../bindings")),
  campaignSave,
  campaignMediaDelete,
}));
vi.mock("../campaigns", () => ({
  useCampaigns,
  refreshCampaigns,
  getCachedCampaign: () => undefined,
}));
vi.mock("@/scenario/scenarios", () => ({ useScenarios }));
vi.mock("@/play/presets", () => ({
  useSkirmishPresets: () => ({ presets: [] }),
}));
vi.mock("@/play/config", () => ({ usePreferredTarget: () => ({}) }));
vi.mock("@/content/config", () => ({
  useUnitsyncThumbnails: () => ({ thumbs: new Map() }),
  useUnitsyncScan: () => ({ data: undefined }),
}));
// Picking a file is the dialog's and the plugin's. Here a click on the field's
// button stands in for a picked portrait, so what is asserted is what the page
// does with the new reference.
vi.mock("./components/CampaignImage", () => ({
  CampaignImage: () => null,
  CampaignImageField: ({
    label,
    value,
    onChange,
  }: {
    label: string;
    value?: { kind: string; file?: string };
    onChange: (next: { kind: "file"; file: string } | undefined) => void;
  }) => (
    <div>
      <span>{label}</span>
      <span data-testid="held">{value?.file ?? "none"}</span>
      <button
        type="button"
        onClick={() => onChange({ kind: "file", file: "new.png" })}
      >
        Pick {label}
      </button>
    </div>
  ),
}));
vi.mock("./components/PanoramaScroller", () => ({
  PanoramaScroller: () => null,
}));
vi.mock("./components/CampaignUnits", () => ({ CampaignUnits: () => null }));
vi.mock("@/components/OptionSelect", () => ({
  OptionSelect: ({
    value,
    onValueChange,
    options,
  }: {
    value: string;
    onValueChange: (v: string) => void;
    options: { value: string; label: string }[];
  }) => (
    <select value={value} onChange={(e) => onValueChange(e.target.value)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));
vi.mock("../../conquest/handmade/useHandmadeMaps", () => ({
  refreshHandmadeMaps: async () => {},
  useHandmadeMaps: () => ({ maps: [], loading: false, savedLoading: false }),
  useHandmadeMap: () => ({ loading: false, result: undefined }),
}));
vi.mock("../map/CampaignMapView", () => ({ CampaignMapView: () => null }));

import { resetCampaignDocuments } from "../campaignDocuments";
import type { Campaign, CampaignMission } from "../model";
import CampaignEditPage from "./CampaignEditPage";

function mission(
  id: string,
  extra: Partial<CampaignMission> = {},
): CampaignMission {
  return {
    id,
    title: id,
    briefing: "",
    objectives: [],
    snapshot: {
      participants: [],
      gameName: "",
      mapName: "",
      startPosType: 0,
      modOptionValues: {},
    },
    disabledUnits: [],
    skippable: false,
    ...extra,
  };
}

function show(missions: CampaignMission[], extra: Partial<Campaign> = {}) {
  useCampaigns.mockReturnValue({
    campaigns: [
      {
        campaign: {
          schemaVersion: 1,
          id: "c1",
          type: "ta",
          title: "Landfall",
          description: "",
          missions,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
          ...extra,
        } satisfies Campaign,
        source: "local",
      },
    ],
    loading: false,
    error: null,
  });
  useScenarios.mockReturnValue({ scenarios: [], loading: false });
  render(
    <MemoryRouter initialEntries={["/campaign-builder/c1"]}>
      <Routes>
        <Route path="/campaign-builder/:id" element={<CampaignEditPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

/** The document the page last asked the plugin to store. */
function saved(): Campaign {
  const last = campaignSave.mock.calls.at(-1)?.[0];
  if (!last) throw new Error("nothing was saved");
  return JSON.parse(last.json) as Campaign;
}

const fleet = { id: "fleet", name: "Fleet Control", portrait: undefined };
const scout = { id: "scout", name: "Scout", colour: "120 50% 40%" };

beforeEach(() => {
  resetCampaignDocuments();
  campaignSave.mockClear();
  campaignMediaDelete.mockClear();
  refreshCampaigns.mockClear();
  localStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe("the cast", () => {
  it("adds a member with a new id and no name", async () => {
    show([mission("a")]);

    fireEvent.click(screen.getByRole("button", { name: "Add cast member" }));

    await vi.waitFor(() => expect(campaignSave).toHaveBeenCalled());
    const cast = saved().cast;
    expect(cast).toHaveLength(1);
    expect(cast?.[0].id).toMatch(/^[0-9a-f-]{36}$/);
    expect(cast?.[0].name).toBe("");
    expect(screen.getByLabelText("Name")).toBeTruthy();
  });

  it("renames a member and writes when the box loses focus", async () => {
    show([mission("a")], { cast: [{ id: "fleet", name: "" }] });

    const name = screen.getByLabelText("Name");
    fireEvent.change(name, { target: { value: "Fleet Control" } });
    expect(campaignSave).not.toHaveBeenCalled();
    fireEvent.blur(name);

    await vi.waitFor(() => expect(campaignSave).toHaveBeenCalled());
    expect(saved().cast).toEqual([{ id: "fleet", name: "Fleet Control" }]);
  });

  it("writes nothing when a name box is clicked into and out of again", () => {
    show([mission("a")], { cast: [{ ...fleet }] });

    fireEvent.focus(screen.getByLabelText("Name"));
    fireEvent.blur(screen.getByLabelText("Name"));

    expect(campaignSave).not.toHaveBeenCalled();
  });

  it("stores a picked colour as an H S% L% triple, after a pause", async () => {
    show([mission("a")], { cast: [{ id: "fleet", name: "Fleet Control" }] });

    const swatch = document.querySelector("input[type='color']");
    if (!swatch) throw new Error("no colour picker");
    fireEvent.change(swatch, { target: { value: "#00ff00" } });

    await vi.waitFor(() => expect(campaignSave).toHaveBeenCalled());
    expect(saved().cast?.[0].colour).toBe("120 100% 50%");
  });

  it("stores a picked portrait", async () => {
    show([mission("a")], { cast: [{ id: "fleet", name: "Fleet Control" }] });

    fireEvent.click(screen.getByRole("button", { name: "Pick Portrait" }));

    await vi.waitFor(() => expect(campaignSave).toHaveBeenCalled());
    expect(saved().cast?.[0].portrait).toEqual({
      kind: "file",
      file: "new.png",
    });
  });

  it("removes a member nothing names without asking, and deletes their portrait", async () => {
    show([mission("a")], {
      cast: [
        {
          id: "fleet",
          name: "Fleet Control",
          portrait: { kind: "file", file: "fleet.png" },
        },
        scout,
      ],
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Remove Fleet Control" }),
    );

    await vi.waitFor(() => expect(campaignSave).toHaveBeenCalled());
    expect(screen.queryByText("Remove Fleet Control?")).toBeNull();
    expect(saved().cast).toEqual([scout]);
    await vi.waitFor(() =>
      expect(campaignMediaDelete).toHaveBeenCalledWith({
        campaignId: "c1",
        file: "fleet.png",
      }),
    );
  });

  it("leaves no cast on the document when the last member goes", async () => {
    show([mission("a")], { cast: [{ id: "fleet", name: "Fleet Control" }] });

    fireEvent.click(
      screen.getByRole("button", { name: "Remove Fleet Control" }),
    );

    await vi.waitFor(() => expect(campaignSave).toHaveBeenCalled());
    expect("cast" in saved()).toBe(false);
  });

  describe("a member the scripts name", () => {
    const missions = () => [
      mission("a", {
        script: [
          { id: "1", text: "Welcome", speaker: "fleet" },
          { id: "2", text: "Careful", speaker: "scout" },
        ],
        cutsceneScript: [{ id: "3", text: "Look", speaker: "fleet" }],
      }),
      mission("b", {
        script: [{ id: "4", text: "Hello", speaker: "scout" }],
      }),
    ];
    const cast = [
      {
        id: "fleet",
        name: "Fleet Control",
        portrait: { kind: "file" as const, file: "fleet.png" },
      },
      scout,
    ];

    it("asks first and says how many lines name them", () => {
      show(missions(), { cast });

      fireEvent.click(
        screen.getByRole("button", { name: "Remove Fleet Control" }),
      );

      const heading = screen.getByText("Remove Fleet Control?");
      const popover = heading.closest("[data-slot='popover-content']");
      expect(
        within(popover as HTMLElement).getByText(
          "2 lines in mission scripts name them. They keep their text and lose their speaker.",
        ),
      ).toBeTruthy();
      expect(campaignSave).not.toHaveBeenCalled();
    });

    it("changes nothing when the answer is no", () => {
      show(missions(), { cast });

      fireEvent.click(
        screen.getByRole("button", { name: "Remove Fleet Control" }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

      expect(screen.queryByText("Remove Fleet Control?")).toBeNull();
      expect(screen.getAllByLabelText("Name")).toHaveLength(2);
      expect(campaignSave).not.toHaveBeenCalled();
      expect(campaignMediaDelete).not.toHaveBeenCalled();
    });

    it("takes the speaker off their lines only, once confirmed", async () => {
      show(missions(), { cast });

      fireEvent.click(
        screen.getByRole("button", { name: "Remove Fleet Control" }),
      );
      fireEvent.click(screen.getByRole("button", { name: "Remove" }));

      await vi.waitFor(() => expect(campaignSave).toHaveBeenCalled());
      const next = saved();
      expect(next.cast).toEqual([scout]);
      expect(next.missions[0].script).toEqual([
        { id: "1", text: "Welcome" },
        { id: "2", text: "Careful", speaker: "scout" },
      ]);
      expect(next.missions[0].cutsceneScript).toEqual([
        { id: "3", text: "Look" },
      ]);
      expect(next.missions[1].script).toEqual([
        { id: "4", text: "Hello", speaker: "scout" },
      ]);
      await vi.waitFor(() =>
        expect(campaignMediaDelete).toHaveBeenCalledWith({
          campaignId: "c1",
          file: "fleet.png",
        }),
      );
    });
  });
});

describe("the briefing layout and facts", () => {
  it("shows Dossier and no facts for a campaign that sets none", () => {
    show([mission("a")]);

    expect((screen.getByLabelText("Layout") as HTMLSelectElement).value).toBe(
      "dossier",
    );
    for (const name of [
      "Your side",
      "The opponents",
      "The map",
      "Withheld units",
    ]) {
      expect(
        screen.getByRole("checkbox", { name }).getAttribute("aria-checked"),
      ).toBe("false");
    }
  });

  it("saves a chosen layout, and Dossier as an absent field", async () => {
    show([mission("a")]);

    fireEvent.change(screen.getByLabelText("Layout"), {
      target: { value: "transmission" },
    });
    await vi.waitFor(() => expect(saved().briefingLayout).toBe("transmission"));

    fireEvent.change(screen.getByLabelText("Layout"), {
      target: { value: "dossier" },
    });
    await vi.waitFor(() => expect("briefingLayout" in saved()).toBe(false));
  });

  it("saves the ticked facts in a fixed order, and none as an absent field", async () => {
    show([mission("a")]);

    fireEvent.click(screen.getByRole("checkbox", { name: "The map" }));
    await vi.waitFor(() => expect(saved().briefingFacts).toEqual(["map"]));
    fireEvent.click(screen.getByRole("checkbox", { name: "Your side" }));
    await vi.waitFor(() =>
      expect(saved().briefingFacts).toEqual(["side", "map"]),
    );

    fireEvent.click(screen.getByRole("checkbox", { name: "The map" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Your side" }));
    await vi.waitFor(() => expect("briefingFacts" in saved()).toBe(false));
  });

  it("reads back a stored layout and facts", () => {
    show([mission("a")], {
      briefingLayout: "tactical",
      briefingFacts: ["opponents", "restrictions"],
    });

    expect((screen.getByLabelText("Layout") as HTMLSelectElement).value).toBe(
      "tactical",
    );
    expect(
      screen
        .getByRole("checkbox", { name: "The opponents" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    expect(
      screen
        .getByRole("checkbox", { name: "The map" })
        .getAttribute("aria-checked"),
    ).toBe("false");
  });
});

describe("a campaign that changes none of these", () => {
  it("saves with no cast, layout or facts", async () => {
    show([mission("a")]);

    const title = screen.getByLabelText("Campaign title");
    fireEvent.change(title, { target: { value: "Landfall II" } });
    fireEvent.blur(title);

    await vi.waitFor(() => expect(campaignSave).toHaveBeenCalled());
    const next = saved();
    expect(next.title).toBe("Landfall II");
    expect("cast" in next).toBe(false);
    expect("briefingLayout" in next).toBe(false);
    expect("briefingFacts" in next).toBe(false);
  });
});
