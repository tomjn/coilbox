// @vitest-environment happy-dom
/**
 * A campaign does not store whether its map is drawn flat or on a globe, so the
 * Map section offers no World field (issue #5950). It also makes and edits the
 * campaign's own map in the map editor (issue #5980).
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { type ReactElement, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chosenValueOf, valuesOf } from "@/components/pictureChoiceTestkit";
import type { Campaign } from "../../model";
import { CampaignMapSection } from "./CampaignMapSection";

const h = vi.hoisted(() => ({
  open: vi.fn(),
  close: vi.fn(),
  hidden: new Set<string>(),
  maps: [] as { id: string; source: string }[],
  games: [
    { name: "Test Game 1.0", info: { shortname: "TG", version: "1.0" } },
  ] as { name: string; info: Record<string, string> }[],
  editor: vi.fn(),
}));

vi.mock("@picoframe/frame", async (orig) => ({
  ...(await orig<typeof import("@picoframe/frame")>()),
  useDrawer: () => ({ open: h.open, close: h.close }),
}));
vi.mock("./presentationOpen", () => ({
  presentationOpen: () => true,
  useStoredMapOpen: () => [true, () => {}],
}));
vi.mock("./CampaignMapStage", () => ({ CampaignMapStage: () => null }));
vi.mock("./HandmadeMapPicker", () => ({
  HandmadeMapPicker: ({ onCustomMap }: { onCustomMap?: () => void }) =>
    onCustomMap ? (
      <button type="button" onClick={onCustomMap}>
        Picker custom map
      </button>
    ) : null,
}));
vi.mock("../../../conquest/mapEditor/NewMapForm", () => ({
  NewMapForm: (props: {
    initialGame?: unknown;
    onCreated: (id: string, title: string) => void;
  }) => (
    <div data-testid="form" data-game={JSON.stringify(props.initialGame)}>
      <button type="button" onClick={() => props.onCreated("made", "Made")}>
        Make it
      </button>
    </div>
  ),
}));
vi.mock("../../../conquest/handmade/useHandmadeMaps", () => ({
  useHandmadeMaps: () => ({ maps: h.maps }),
}));
vi.mock("../../../content/config", () => ({
  useUnitsyncScan: () => ({ data: { games: h.games } }),
}));
vi.mock("../../../play/config", () => ({
  usePreferredTarget: () => ({
    target: { enginePath: "/engine", dataDir: "/data" },
  }),
}));
vi.mock("../../../profile/hidden", () => ({
  isProfileHidden: (key: string) => h.hidden.has(key),
}));

beforeEach(() => {
  h.open.mockReset();
  h.close.mockReset();
  h.editor.mockReset();
  h.hidden.clear();
  h.maps = [];
});
afterEach(cleanup);

const mission = (id: string, gameName: string, location?: string) => ({
  id,
  title: id,
  snapshot: { gameName },
  ...(location ? { location } : {}),
});

const imported = (id: string) => ({
  source: "handmade" as const,
  id,
  title: "Old title",
});

/** The section on a campaign it edits in state, as the page does. */
function Harness({
  initial,
  map = { state: "none" },
  presetGame,
  seen,
}: {
  initial: object;
  map?: unknown;
  presetGame?: string;
  seen: { campaign: Campaign };
}) {
  const [campaign, setCampaign] = useState(initial as unknown as Campaign);
  seen.campaign = campaign;
  return (
    <CampaignMapSection
      campaign={campaign}
      map={map as never}
      presetGame={presetGame}
      onChange={async (change) => {
        setCampaign((c) => {
          const next = change(c);
          seen.campaign = next;
          return next;
        });
      }}
      onOpenEditor={async (id) => {
        h.editor(id, seen.campaign.map);
      }}
    />
  );
}

function renderSection(
  initial: object,
  extra: { map?: unknown; presetGame?: string } = {},
) {
  const seen = { campaign: initial as Campaign };
  render(<Harness initial={initial} seen={seen} {...extra} />);
  return seen;
}

/** The drawer the last button press asked for. */
function lastDrawer(): { title: string; content: ReactElement } {
  return h.open.mock.calls[h.open.mock.calls.length - 1][0];
}

/** Show the content of the drawer the last button press asked for. */
const showDrawer = () => render(lastDrawer().content);

describe("CampaignMapSection", () => {
  it("offers a land map its planet and no world", () => {
    const campaign = {
      missions: [],
      map: {
        source: {
          source: "generated",
          style: "territories",
          seed: 1,
          nodeCount: 18,
        },
      },
    } as unknown as Campaign;
    render(
      <CampaignMapSection
        campaign={campaign}
        map={{ status: "loading" } as never}
        onChange={async () => {}}
        onOpenEditor={async () => {}}
      />,
    );
    expect(screen.getByText("Planet")).toBeTruthy();
    expect(screen.queryByText("World")).toBeNull();
  });

  describe("a generated map's pictures", () => {
    const group = (name: string) => screen.getByRole("radiogroup", { name });
    const pick = (name: string, value: string) => {
      const radio = group(name).querySelector(`[value="${value}"]`);
      if (!radio) throw new Error(`no ${value} under ${name}`);
      fireEvent.click(radio);
    };
    const saved = {
      source: "generated",
      style: "territories",
      seed: 7,
      nodeCount: 160,
      layout: "coast",
      planet: "moon",
    };

    it("shows a saved map's choices and changes nothing by opening", () => {
      const onChange = vi.fn(async () => {});
      render(
        <CampaignMapSection
          campaign={{ id: "c1", missions: [], map: { source: saved } } as never}
          map={{ state: "none" } as never}
          onChange={onChange}
          onOpenEditor={async () => {}}
        />,
      );
      expect(chosenValueOf(group("Map style"))).toBe("territories");
      expect(chosenValueOf(group("Planet"))).toBe("moon");
      expect(chosenValueOf(group("Shape"))).toBe("coast");
      expect(chosenValueOf(group("Map size"))).toBe("160");
      expect(onChange).not.toHaveBeenCalled();
    });

    it("offers every size, with nothing locked", () => {
      renderSection({ id: "c1", missions: [], map: { source: saved } });
      expect(valuesOf(group("Map size"))).toEqual([
        "12",
        "18",
        "28",
        "40",
        "56",
        "80",
        "120",
        "160",
      ]);
      expect(document.querySelector("[role=radio][disabled]")).toBeNull();
      expect(document.body.textContent).not.toContain("Locked");
    });

    it("saves the choice pressed and keeps the others", async () => {
      const seen = renderSection({
        id: "c1",
        missions: [],
        map: { source: saved },
      });
      pick("Shape", "archipelago");
      await waitFor(() =>
        expect(seen.campaign.map?.source).toEqual({
          ...saved,
          layout: "archipelago",
        }),
      );
      expect(screen.queryByText("Change the map?")).toBeNull();
    });

    it("asks before a choice takes missions off the map", async () => {
      const seen = renderSection({
        id: "c1",
        missions: [mission("m1", "Test Game 1.0", "loc-a")],
        map: { source: saved },
      });
      pick("Map size", "28");
      expect(await screen.findByText("Change the map?")).toBeTruthy();
      expect(seen.campaign.map?.source).toEqual(saved);
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(seen.campaign.missions[0]).toMatchObject({ location: "loc-a" });
      expect(chosenValueOf(group("Map size"))).toBe("160");
      // The keyboard goes on from the size that was pressed.
      await waitFor(() =>
        expect(document.activeElement?.getAttribute("value")).toBe("28"),
      );

      pick("Map size", "28");
      fireEvent.click(
        await screen.findByRole("button", { name: "Change map" }),
      );
      await waitFor(() =>
        expect(seen.campaign.map?.source).toEqual({ ...saved, nodeCount: 28 }),
      );
      expect(seen.campaign.missions[0]).not.toHaveProperty("location");
    });
  });

  describe("Custom map", () => {
    it("writes the reference without a fingerprint, then opens the editor", async () => {
      const seen = renderSection({ id: "c1", missions: [] });
      fireEvent.click(screen.getByRole("button", { name: "Custom map" }));
      expect(lastDrawer().title).toBe("Custom map");
      showDrawer();
      fireEvent.click(screen.getByRole("button", { name: "Make it" }));
      await waitFor(() =>
        expect(h.editor).toHaveBeenCalledWith("made", expect.anything()),
      );
      expect(seen.campaign.map).toEqual({
        source: { source: "handmade", id: "made", title: "Made" },
      });
      // The campaign is changed before the editor opens, not after.
      expect(h.editor.mock.calls[0][1]).toEqual(seen.campaign.map);
    });

    it("is offered in the hand-made map drawer too", () => {
      renderSection({ id: "c1", missions: [] });
      fireEvent.click(
        screen.getByRole("button", { name: "Use a hand-made map" }),
      );
      showDrawer();
      fireEvent.click(
        screen.getByRole("button", { name: "Picker custom map" }),
      );
      expect(lastDrawer().title).toBe("Custom map");
    });

    /** A campaign on another map with a mission placed, which a new map would
     * take the placement from. The author reaches Custom map through Change. */
    const placed = () =>
      renderSection({
        id: "c1",
        missions: [mission("m1", "Test Game 1.0", "loc-a")],
        map: { source: imported("old") },
      });
    const makeFromPicker = () => {
      fireEvent.click(screen.getByRole("button", { name: "Change" }));
      showDrawer();
      fireEvent.click(
        screen.getByRole("button", { name: "Picker custom map" }),
      );
      showDrawer();
      fireEvent.click(screen.getByRole("button", { name: "Make it" }));
    };

    it("asks before clearing placements, and cancelling changes nothing", async () => {
      const seen = placed();
      makeFromPicker();
      expect(await screen.findByText("Change the map?")).toBeTruthy();
      expect(h.editor).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(h.editor).not.toHaveBeenCalled();
      expect(seen.campaign.map?.source).toEqual(imported("old"));
      expect(seen.campaign.missions[0]).toMatchObject({ location: "loc-a" });
    });

    it("clears the placements and opens the editor once confirmed", async () => {
      const seen = placed();
      makeFromPicker();
      fireEvent.click(
        await screen.findByRole("button", { name: "Change map" }),
      );
      await waitFor(() =>
        expect(h.editor).toHaveBeenCalledWith("made", expect.anything()),
      );
      expect(seen.campaign.missions[0]).not.toHaveProperty("location");
      expect(seen.campaign.map?.source).toEqual({
        source: "handmade",
        id: "made",
        title: "Made",
      });
    });

    it("starts the drawer on the game the missions agree on", () => {
      renderSection({
        id: "c1",
        missions: [
          mission("m1", "Test Game 1.0"),
          mission("m2", "Test Game 1.0"),
        ],
      });
      fireEvent.click(screen.getByRole("button", { name: "Custom map" }));
      showDrawer();
      expect(
        JSON.parse(screen.getByTestId("form").getAttribute("data-game") ?? ""),
      ).toEqual({ name: "Test Game 1.0", shortname: "TG" });
    });

    it("starts the drawer on no game when the missions disagree", () => {
      renderSection({
        id: "c1",
        missions: [mission("m1", "Test Game 1.0"), mission("m2", "Other 2.0")],
      });
      fireEvent.click(screen.getByRole("button", { name: "Custom map" }));
      showDrawer();
      expect(screen.getByTestId("form").getAttribute("data-game")).toBeNull();
    });

    it("starts a campaign with no missions on the game it was started from", () => {
      renderSection(
        { id: "c1", missions: [] },
        { presetGame: "Test Game 1.0" },
      );
      fireEvent.click(screen.getByRole("button", { name: "Custom map" }));
      showDrawer();
      expect(
        JSON.parse(screen.getByTestId("form").getAttribute("data-game") ?? ""),
      ).toEqual({ name: "Test Game 1.0", shortname: "TG" });
    });
  });

  describe("Edit map", () => {
    const withMap = {
      id: "c1",
      missions: [],
      map: { source: imported("mine") },
    };

    it("shows for an imported map and opens the editor on it", async () => {
      h.maps = [{ id: "mine", source: "imported" }];
      renderSection(withMap);
      fireEvent.click(screen.getByRole("button", { name: "Edit map" }));
      await waitFor(() =>
        expect(h.editor).toHaveBeenCalledWith("mine", expect.anything()),
      );
    });

    it.each(["bundled", "game"])("is not offered for a %s map", (source) => {
      h.maps = [{ id: "mine", source }];
      renderSection(withMap);
      expect(screen.queryByRole("button", { name: "Edit map" })).toBeNull();
      expect(screen.getByRole("button", { name: "Change" })).toBeTruthy();
    });
  });

  it("shows neither button when the map editor is hidden", () => {
    h.hidden.add("conquest.mapEditor");
    h.maps = [{ id: "mine", source: "imported" }];
    const { unmount } = render(
      <CampaignMapSection
        campaign={{ id: "c1", missions: [] } as unknown as Campaign}
        map={{ state: "none" } as never}
        onChange={async () => {}}
        onOpenEditor={async () => {}}
      />,
    );
    expect(screen.queryByRole("button", { name: "Custom map" })).toBeNull();
    unmount();
    render(
      <CampaignMapSection
        campaign={
          {
            id: "c1",
            missions: [],
            map: { source: imported("mine") },
          } as unknown as Campaign
        }
        map={{ state: "none" } as never}
        onChange={async () => {}}
        onOpenEditor={async () => {}}
      />,
    );
    expect(screen.queryByRole("button", { name: "Edit map" })).toBeNull();
  });

  it("writes a changed map title back to the reference", async () => {
    const seen = renderSection(
      { id: "c1", missions: [], map: { source: imported("mine") } },
      {
        map: {
          state: "ready",
          doc: { id: "mine", title: "New title", handmade: { mapId: "mine" } },
        },
      },
    );
    await waitFor(() =>
      expect(seen.campaign.map?.source).toEqual({
        source: "handmade",
        id: "mine",
        title: "New title",
      }),
    );
  });
});
