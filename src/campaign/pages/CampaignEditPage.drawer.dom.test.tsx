// @vitest-environment happy-dom
/**
 * What becomes of the mission drawer, and the files it holds, when its page
 * goes (issue #6716). The frame draws the drawer outside the routes, so the
 * back button takes the page away and not the drawer. The app closes it, which
 * lets go of the files that Revert could still put back. This test uses the
 * frame's own drawer and the app's own closing of it, because the rest of the
 * page's tests stand in for both.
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
import { createMemoryRouter, Outlet, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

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
      from: "images" as const,
    }),
  ),
  useCampaigns: vi.fn(),
  useScenarios: vi.fn(),
  refreshCampaigns: vi.fn(async (): Promise<unknown[]> => []),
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

vi.mock("../panorama", () => ({ useCampaignImage: () => null }));
vi.mock("./components/MissionScenarioField", () => ({
  MissionScenarioField: () => null,
}));
vi.mock("./components/ArchiveMediaImportButton", () => ({
  ArchiveMediaImportButton: () => null,
}));
vi.mock("./components/UnitRestrictions", () => ({
  UnitRestrictions: () => null,
}));
vi.mock("./components/useMissionUnit", () => ({ useMissionUnit: () => ({}) }));

import { DrawerHost, DrawerProvider } from "@picoframe/frame";
import { CloseDrawerOnNavigate } from "@/general/drawer";
import { resetCampaignDocuments } from "../campaignDocuments";
import type { Campaign } from "../model";
import CampaignEditPage from "./CampaignEditPage";

const panorama = { kind: "file" as const, file: "shore.jpg" };
const stored: Campaign = {
  schemaVersion: 1,
  id: "c1",
  type: "ta",
  title: "Landfall",
  description: "",
  missions: [
    {
      id: "m1",
      title: "Beachhead",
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
      panorama,
    },
  ],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

/** The campaign as it was last written. */
const onDisk = (): Campaign => {
  const last = campaignSave.mock.calls.at(-1)?.[0];
  return last ? JSON.parse(last.json) : stored;
};
const deleted = () => campaignMediaDelete.mock.calls.map(([a]) => a.file);
const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));

/** Open the mission's drawer on the campaign page, as the app frames both. */
function openMission() {
  const router = createMemoryRouter(
    [
      {
        element: (
          <DrawerProvider>
            <CloseDrawerOnNavigate>
              <Outlet />
              <DrawerHost />
            </CloseDrawerOnNavigate>
          </DrawerProvider>
        ),
        children: [
          { path: "/campaign-builder", element: <p>All campaigns</p> },
          { path: "/campaign-builder/:id", element: <CampaignEditPage /> },
        ],
      },
    ],
    {
      initialEntries: ["/campaign-builder", "/campaign-builder/c1"],
      initialIndex: 1,
    },
  );
  render(<RouterProvider router={router} />);
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  const group = screen
    .getAllByRole("button", { name: /^Presentation/ })
    .find((b) => b.closest("[role=dialog]"));
  if (group?.dataset.state === "closed") fireEvent.click(group);
  return router;
}

async function removePanorama() {
  const field = screen.getByText("Panorama").parentElement;
  const remove = [...(field?.querySelectorAll("button") ?? [])].find((b) =>
    /Remove/.test(b.textContent ?? ""),
  );
  if (!remove) throw new Error("no Remove on the panorama");
  fireEvent.click(remove);
  await settle();
}

beforeEach(() => {
  resetCampaignDocuments();
  campaignSave.mockClear();
  campaignMediaDelete.mockClear();
  localStorage.clear();
  useCampaigns.mockReturnValue({
    campaigns: [{ campaign: stored, source: "local" }],
    loading: false,
    error: null,
  });
  refreshCampaigns.mockImplementation(async () => [
    { campaign: onDisk(), source: "local" },
  ]);
  useScenarios.mockReturnValue({ scenarios: [], loading: false });
});

afterEach(cleanup);

it("goes with its page, and then lets go of the file it removed", async () => {
  const router = openMission();
  await removePanorama();
  expect(deleted()).toEqual([]);

  await act(() => router.navigate(-1));
  expect(screen.getByText("All campaigns")).toBeTruthy();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await settle();

  expect(onDisk().missions[0].panorama).toBeUndefined();
  expect(deleted()).toEqual(["shore.jpg"]);
});

it("keeps the file that Revert put back when its page goes", async () => {
  const router = openMission();
  await removePanorama();
  fireEvent.click(screen.getByRole("button", { name: "Revert" }));
  const confirm = screen
    .getAllByRole("button", { name: "Revert" })
    .find((b) => b.closest("[data-slot=popover-content]"));
  if (!confirm) throw new Error("Revert did not ask");
  fireEvent.click(confirm);
  await settle();

  await act(() => router.navigate(-1));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await settle();

  expect(onDisk().missions[0].panorama).toEqual(panorama);
  expect(deleted()).toEqual([]);
});

it("says in the drawer that a refused write was not saved, until a retry lands", async () => {
  campaignSave.mockRejectedValueOnce(new Error("disk full"));
  openMission();
  await removePanorama();
  const drawer = within(screen.getByRole("dialog"));
  expect(drawer.getByText(/^Not saved/)).toBeTruthy();
  expect(drawer.getByText("disk full")).toBeTruthy();
  expect(deleted()).toEqual([]);

  fireEvent.click(drawer.getByRole("button", { name: "Retry" }));
  await settle();
  expect(drawer.queryByText(/^Not saved/)).toBeNull();
  expect(onDisk().missions[0].panorama).toBeUndefined();
});
