// @vitest-environment happy-dom
/**
 * What the page writes when the mission drawer hands it a mission and the
 * speakers a caption import added (issue #6273). The drawer keeps the handlers
 * it was opened with, so the page has to build every write from its latest
 * document, or a later save would take the new cast members off disk again.
 */

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  drawerOpen,
  campaignSave,
  campaignMediaDelete,
  useCampaigns,
  useScenarios,
  refreshCampaigns,
} = vi.hoisted(() => ({
  drawerOpen: vi.fn(),
  campaignSave: vi.fn(async (_args: { id: string; json: string }) => ({})),
  campaignMediaDelete: vi.fn(async () => ({
    deleted: true,
    from: "media" as const,
  })),
  useCampaigns: vi.fn(),
  useScenarios: vi.fn(),
  refreshCampaigns: vi.fn(async () => []),
}));
vi.mock("@picoframe/frame", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
  useDrawer: () => ({ open: drawerOpen, close: () => {}, isOpen: false }),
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
vi.mock("./components/CampaignImage", () => ({
  CampaignImage: () => null,
  CampaignImageField: () => null,
}));
vi.mock("./components/PanoramaScroller", () => ({
  PanoramaScroller: () => null,
}));
vi.mock("./components/CampaignUnits", () => ({ CampaignUnits: () => null }));
vi.mock("../../conquest/handmade/useHandmadeMaps", () => ({
  refreshHandmadeMaps: async () => {},
  useHandmadeMaps: () => ({ maps: [], loading: false, savedLoading: false }),
  useHandmadeMap: () => ({ loading: false, result: undefined }),
}));
vi.mock("../map/CampaignMapView", () => ({ CampaignMapView: () => null }));

import { resetCampaignDocuments } from "../campaignDocuments";
import type { Campaign, CampaignMission, CastMember } from "../model";
import CampaignEditPage from "./CampaignEditPage";

function mission(id: string): CampaignMission {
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
  };
}

/** The props the page gave the drawer it opened. */
interface DrawerProps {
  onSave: (mission: CampaignMission) => Promise<void>;
  onSaveCast: (mission: CampaignMission, added: CastMember[]) => Promise<void>;
}

function opened(): DrawerProps {
  const content = drawerOpen.mock.calls.at(-1)?.[0].content as ReactElement;
  return content.props as DrawerProps;
}

function saved(): Campaign {
  const last = campaignSave.mock.calls.at(-1)?.[0];
  if (!last) throw new Error("nothing was saved");
  return JSON.parse(last.json) as Campaign;
}

beforeEach(() => {
  resetCampaignDocuments();
  drawerOpen.mockClear();
  campaignSave.mockClear();
  localStorage.clear();
  useCampaigns.mockReturnValue({
    campaigns: [
      {
        campaign: {
          schemaVersion: 1,
          id: "c1",
          type: "ta",
          title: "Landfall",
          description: "",
          missions: [mission("a"), mission("b")],
          cast: [{ id: "old", name: "Old hand" }],
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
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
  fireEvent.click(screen.getAllByRole("button", { name: "Edit" })[0]);
});

afterEach(cleanup);

describe("a mission saved with new cast members", () => {
  const line = { id: "l1", text: "Hello", speaker: "ops", start: 1 };
  const ops = { id: "ops", name: "Ops" };

  it("writes the mission and the members in one save", async () => {
    const { onSaveCast } = opened();

    await act(async () => {
      await onSaveCast({ ...mission("a"), script: [line] }, [ops]);
    });

    expect(campaignSave).toHaveBeenCalledTimes(1);
    const doc = saved();
    expect(doc.cast).toEqual([{ id: "old", name: "Old hand" }, ops]);
    expect(doc.missions[0].script).toEqual([line]);
  });

  it("keeps the members on a later save from the same drawer", async () => {
    const { onSave, onSaveCast } = opened();

    await act(async () => {
      await onSaveCast({ ...mission("a"), script: [line] }, [ops]);
    });
    await act(async () => {
      await onSave({ ...mission("a"), script: [line], title: "Landfall" });
    });

    expect(campaignSave).toHaveBeenCalledTimes(2);
    const doc = saved();
    expect(doc.cast?.map((c) => c.id)).toEqual(["old", "ops"]);
    expect(doc.missions[0].title).toBe("Landfall");
  });

  it("does not add a member the cast already has", async () => {
    const { onSaveCast } = opened();

    await act(async () => {
      await onSaveCast({ ...mission("a"), script: [line] }, [ops]);
    });
    await act(async () => {
      await onSaveCast({ ...mission("a"), script: [line] }, [ops]);
    });

    expect(saved().cast?.filter((c) => c.id === "ops")).toHaveLength(1);
  });
});
