// @vitest-environment happy-dom
/**
 * Which document a campaign mission shows as its mission Lua (issue #2163).
 *
 * Attaching copies the whole scenario into the mission, so from that moment
 * there are two documents with the same id: the copy the campaign plays, and
 * the one the author went on editing in the builder. The difference between
 * them is the thing somebody opens this to see, so the case worth pinning is
 * the stale one.
 */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// The stored scenarios come off disk through the plugin, which a test has no
// business standing up. What matters here is the comparison the field makes
// between what is stored and what the mission carries.
const { useScenarios } = vi.hoisted(() => ({ useScenarios: vi.fn() }));
vi.mock("@/scenario/scenarios", () => ({ useScenarios }));

const { useSkirmishPresets } = vi.hoisted(() => ({
  useSkirmishPresets: vi.fn(() => ({ presets: [] as unknown[] })),
}));
vi.mock("@/play/presets", () => ({ useSkirmishPresets }));
vi.mock("@picoframe/frame", async (original) => ({
  ...(await original<typeof import("@picoframe/frame")>()),
  useDrawer: () => ({ open: vi.fn(), close: vi.fn() }),
}));

import { MemoryRouter } from "react-router";
import { newScenario } from "@/scenario/create";
import type { Scenario } from "@/scenario/model";
import { attachScenario } from "../../missionScenario";
import type { CampaignMission } from "../../model";
import { MissionScenarioField } from "./MissionScenarioField";
import { PresetPickerDrawer } from "./PresetPickerDrawer";

/** A scenario with one zone whose name says which version of it this is. */
function versioned(zoneName: string, updatedAt: string): Scenario {
  return {
    ...newScenario("Beachhead"),
    id: "beachhead",
    updatedAt,
    zones: [
      {
        id: "landing",
        name: zoneName,
        shape: "circle",
        center: { x: 512, z: 512 },
        radius: 300,
      },
    ],
  };
}

const mission: CampaignMission = {
  id: "m1",
  title: "Beachhead",
  briefing: "",
  objectives: [],
  snapshot: newScenario("Beachhead").setup,
  disabledUnits: [],
  skippable: false,
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("a campaign mission's compiled scenario", () => {
  it("shows the copy attached to the mission, not the scenario edited since", () => {
    const attached = versioned("As attached", "2026-01-01T00:00:00.000Z");
    const editedSince = versioned("Renamed since", "2026-02-01T00:00:00.000Z");
    useScenarios.mockReturnValue({
      scenarios: [{ scenario: editedSince }],
      loading: false,
    });

    render(
      <MissionScenarioField
        mission={attachScenario(mission, attached)}
        onChange={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Mission Lua/ }));

    const lua = screen
      .getAllByTestId("mission-lua-line-text")
      .map((el) => el.textContent)
      .join("\n");
    expect(lua).toContain('"As attached"');
    expect(lua).not.toContain('"Renamed since"');
  });

  it("offers nothing to read when no scenario is attached", () => {
    useScenarios.mockReturnValue({ scenarios: [], loading: false });

    render(<MissionScenarioField mission={mission} onChange={() => {}} />);

    expect(screen.queryByRole("button", { name: /Mission Lua/ })).toBeNull();
  });
});

describe("unreleased scenarios (issue #6214)", () => {
  /** A scenario with a game and a map, so the picker would offer it. */
  function named(name: string, release?: Scenario["release"]): Scenario {
    const made = newScenario(name);
    return {
      ...made,
      id: name,
      setup: { ...made.setup, gameName: "Game 1", mapName: "Comet" },
      release,
    };
  }
  const draft = { status: "draft", players: "hidden" } as const;
  const stored = [
    { scenario: named("Own draft", draft), source: "local" },
    { scenario: named("Shipped", undefined), source: "bundled" },
    { scenario: named("Shipped draft", draft), source: "bundled" },
  ];

  it("offers the author's own, labelled, and only released shipped ones", () => {
    useScenarios.mockReturnValue({ scenarios: stored, loading: false });
    render(<MissionScenarioField mission={mission} onChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /Attach scenario/ }));

    const rows = screen.getAllByRole("listitem").map((li) => li.textContent);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatch(/^Own draftDraftHidden/);
    expect(rows[1]).toMatch(/^ShippedGame 1/);
  });

  it("still compares a copy with a shipped one, without offering its content", () => {
    const attached = {
      ...named("Shipped draft"),
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    useScenarios.mockReturnValue({
      scenarios: [
        {
          scenario: {
            ...named("Shipped draft", draft),
            updatedAt: "2026-02-01T00:00:00.000Z",
          },
          source: "bundled",
        },
      ],
      loading: false,
    });
    render(
      <MissionScenarioField
        mission={attachScenario(mission, attached)}
        onChange={() => {}}
      />,
    );

    expect(screen.getByText(/has been edited since/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Update/ })).toBeNull();
  });
});

describe("a preset's setup for a mission already written (issue #6235)", () => {
  const preset = {
    id: "p1",
    name: "Island brawl",
    createdAt: "2026-01-01T00:00:00.000Z",
    lastUsedAt: "2026-01-01T00:00:00.000Z",
    participants: [{ id: "you", name: "You" }],
    gameName: "Game 2",
    mapName: "Islands",
    startPosType: 1,
    modOptionValues: { startmetal: "500" },
  };
  const written: CampaignMission = {
    ...mission,
    title: "Landfall",
    subtitle: "The coast",
    briefing: "Take the beach.",
    objectives: ["Hold the landing"],
    snapshot: {
      participants: [],
      gameName: "",
      mapName: "",
      startPosType: 0,
      modOptionValues: { old: "1" },
    },
    disabledUnits: ["armcom"],
    skippable: true,
    panorama: { kind: "file", file: "coast.jpg" },
    sideGraphic: { kind: "file", file: "tank.png" },
    release: { status: "soon", players: "locked" },
  };
  const setUp: CampaignMission = {
    ...written,
    snapshot: { ...written.snapshot, gameName: "Game 1", mapName: "Comet" },
  };

  function open(forMission: CampaignMission) {
    useScenarios.mockReturnValue({ scenarios: [], loading: false });
    useSkirmishPresets.mockReturnValue({ presets: [preset] });
    const onChange = vi.fn();
    render(<MissionScenarioField mission={forMission} onChange={onChange} />);
    const trigger = screen.getByRole("button", { name: "Use preset" });
    trigger.focus();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("button", { name: /Island brawl/ }));
    return { onChange, trigger };
  }

  /** The mission as it was, with nothing but the setup changed. */
  const given = (forMission: CampaignMission) => ({
    ...forMission,
    snapshot: {
      participants: preset.participants,
      gameName: "Game 2",
      mapName: "Islands",
      startPosType: 1,
      modOptionValues: { startmetal: "500" },
    },
  });

  it("gives a blank mission the setup without asking, and keeps the rest", async () => {
    const { onChange, trigger } = open(written);

    expect(onChange.mock.calls).toStrictEqual([[given(written)]]);
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(screen.queryByRole("button", { name: /Island brawl/ })).toBeNull();
  });

  it("asks before replacing a setup, and changes nothing on Cancel", () => {
    const { onChange } = open(setUp);

    expect(
      screen.getByRole("heading", {
        name: "Replace this mission's setup with Island brawl?",
      }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onChange).not.toHaveBeenCalled();
  });

  it("replaces the setup once confirmed", async () => {
    const { onChange, trigger } = open(setUp);
    fireEvent.click(screen.getByRole("button", { name: "Replace setup" }));

    await waitFor(() =>
      expect(onChange.mock.calls).toStrictEqual([[given(setUp)]]),
    );
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("is not offered for a mission with a scenario attached", () => {
    useScenarios.mockReturnValue({ scenarios: [], loading: false });
    render(
      <MissionScenarioField
        mission={attachScenario(written, newScenario("Beachhead"))}
        onChange={() => {}}
      />,
    );

    expect(screen.queryByRole("button", { name: "Use preset" })).toBeNull();
  });
});

describe("the empty preset list's wording (issue #6260)", () => {
  const sentence = (tail: string) => (_: string, el: Element | null) =>
    el?.tagName === "P" &&
    (el.textContent ?? "").startsWith("No skirmish presets yet.") &&
    (el.textContent ?? "").endsWith(tail);

  it("tells the mission editor to use the preset there", () => {
    useScenarios.mockReturnValue({ scenarios: [], loading: false });
    useSkirmishPresets.mockReturnValue({ presets: [] });
    render(
      <MemoryRouter>
        <MissionScenarioField mission={mission} onChange={() => {}} />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Use preset" }));

    expect(
      screen.getByText(sentence("save it as a preset, then use it here.")),
    ).toBeTruthy();
  });

  it("keeps telling the add mission drawer to attach it as a mission", () => {
    render(
      <MemoryRouter>
        <PresetPickerDrawer presets={[]} onPick={() => {}} asMission />
      </MemoryRouter>,
    );

    expect(
      screen.getByText(
        sentence("save it as a preset, then attach it here as a mission."),
      ),
    ).toBeTruthy();
  });
});
