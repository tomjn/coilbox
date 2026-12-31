// @vitest-environment happy-dom
/**
 * What the setup panel asks before it changes a scenario's map (issue #6776) or
 * fills it in from a preset (issue #6777).
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { act, isValidElement, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const MAPS = [
  { name: "Big", width: 512, height: 512, archives: [], info: {} },
  { name: "Small", width: 256, height: 256, archives: [], info: {} },
];

const { drawerOpen } = vi.hoisted(() => ({ drawerOpen: vi.fn() }));
vi.mock("@picoframe/frame", async (original) => ({
  ...(await original<typeof import("@picoframe/frame")>()),
  useDrawer: () => ({ open: drawerOpen, close: vi.fn() }),
}));
vi.mock("@/content/config", () => ({
  useUnitsyncGameHeaders: () => ({ headers: [] }),
  useUnitsyncGameInfo: () => ({ info: null }),
  useUnitsyncMapInfo: () => ({ info: null }),
  useUnitsyncMapMeta: () => ({ meta: new Map() }),
  useUnitsyncMinimap: () => ({}),
  useUnitsyncScan: () => ({
    data: { games: [], maps: MAPS, errors: [] },
    loading: false,
    error: null,
  }),
  useUnitsyncThumbnails: () => ({ thumbs: new Map() }),
}));
vi.mock("@/content/branding", () => ({ useBrandingEntry: () => undefined }));
vi.mock("@/content/useGameUnits", () => ({
  useGameUnits: () => ({ units: [] }),
}));
vi.mock("@/factions/logos", () => ({ useFactionLogos: () => ({}) }));
vi.mock("@/play/presets", () => ({
  useSkirmishPresets: () => ({ presets: [] }),
}));
vi.mock("@/play/config", async (original) => ({
  ...(await original<typeof import("@/play/config")>()),
  usePreferredTarget: () => ({ target: undefined }),
  useSkirmishAis: () => ({ ais: [] }),
  useLastAi: () => [undefined],
}));
vi.mock("@/play/pages/components/GameSelectCard", () => ({
  GameSelectCard: () => null,
}));
vi.mock("@/play/pages/components/MapCard", () => ({
  MapCard: ({ onSelectMap }: { onSelectMap: (name: string) => void }) => (
    <button type="button" onClick={() => onSelectMap("Small")}>
      pick Small
    </button>
  ),
}));
vi.mock("@/play/pages/components/ParticipantsTable", () => ({
  ParticipantsTable: () => null,
}));
vi.mock("@/play/pages/components/GameOptionsPanel", () => ({
  GameOptionsPanel: () => null,
}));
vi.mock("@/startbox/StartPosCard", () => ({ StartPosCard: () => null }));
vi.mock("./MissionHomeActions", () => ({ MissionHomeActions: () => null }));

import type { SkirmishPreset } from "@/play/presets";
import { newScenario } from "../../create";
import type { Scenario } from "../../model";
import { SetupPanel } from "./SetupPanel";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/** A scenario with one rock on it and nothing else. */
function withRock(): Scenario {
  const doc = newScenario("Beachhead");
  return {
    ...doc,
    setup: { ...doc.setup, mapName: "Big" },
    features: [
      {
        id: "rock",
        featureDef: "rock1",
        pos: { x: 6000, z: 1000 },
        heading: 0,
      },
    ],
  };
}

function panel(scenario: Scenario) {
  const onChange = vi.fn<(next: Scenario) => void>();
  render(<SetupPanel scenario={scenario} issues={[]} onChange={onChange} />);
  return onChange;
}

describe("changing the map of a scenario with only features on it", () => {
  it("asks first, and says what is placed and what would be off the map", () => {
    const onChange = panel(withRock());
    fireEvent.click(screen.getByText("pick Small"));
    expect(onChange).not.toHaveBeenCalled();
    screen.getByText(/1 feature stand/);
    screen.getByText(/1 coordinate would be off Small/);
  });

  it("moves them and changes the map in one edit", () => {
    const onChange = panel(withRock());
    fireEvent.click(screen.getByText("pick Small"));
    fireEvent.click(screen.getByRole("button", { name: /Rescale onto Small/ }));
    expect(onChange).toHaveBeenCalledTimes(1);
    const [next] = onChange.mock.calls[0];
    expect(next.setup.mapName).toBe("Small");
    expect(next.features?.[0].pos).toEqual({ x: 3000, z: 500 });
  });
});

describe("filling in a scenario from a preset", () => {
  const preset = (extra: Partial<SkirmishPreset>): SkirmishPreset =>
    ({
      ...newScenario("x").setup,
      id: "p",
      name: "Saved",
      gameName: "Game",
      mapName: "Small",
      ...extra,
    }) as SkirmishPreset;

  const pick = (chosen: SkirmishPreset) => {
    fireEvent.click(screen.getByRole("button", { name: /From preset/ }));
    const { content } = drawerOpen.mock.calls[0][0] as { content: unknown };
    if (!isValidElement(content)) throw new Error("no picker");
    const picker = content as ReactElement<{
      onPick: (preset: SkirmishPreset) => void;
    }>;
    act(() => picker.props.onPick(chosen));
  };

  it("says which of the boxes, map options and restrictions it replaces", () => {
    const doc = withRock();
    doc.setup.mapOptionValues = { dry: "1" };
    const onChange = panel(doc);
    pick(
      preset({
        startRects: { "0": { left: 0, top: 0, right: 40, bottom: 200 } },
      }),
    );
    expect(onChange).not.toHaveBeenCalled();
    screen.getByText(/It also replaces the start boxes and map options\./);
    fireEvent.click(screen.getByRole("button", { name: /Use "Saved"/ }));
    expect(onChange).toHaveBeenCalledTimes(1);
    const { setup } = onChange.mock.calls[0][0];
    expect(setup.startRects?.["0"].right).toBe(40);
    expect(setup.mapOptionValues).toBeUndefined();
  });

  it("does not mention them when neither has any", () => {
    panel(withRock());
    pick(preset({}));
    screen.getByText(/replaces the game, the map/);
    expect(screen.queryByText(/It also replaces/)).toBeNull();
  });
});
