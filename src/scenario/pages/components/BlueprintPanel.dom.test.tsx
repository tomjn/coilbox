// @vitest-environment happy-dom
/**
 * The Blueprints panel's status line, and the link beside it (issue #6841).
 *
 * "Open it" opens the library blueprint the last save made, so it belongs to
 * that message and to no later one.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newScenario } from "../../create";
import type { Scenario } from "../../model";
import { BlueprintPanel } from "./BlueprintPanel";

const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  save: vi.fn(),
  read: vi.fn(),
  write: vi.fn(async () => {}),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: mocks.open,
  save: mocks.save,
}));
vi.mock("@/blueprint/fileIO", () => ({
  appFileIO: { read: mocks.read, write: mocks.write },
}));
vi.mock("@/blueprint/store", () => ({
  blueprintRoute: (id: string) => `/blueprints/${id}`,
  saveBlueprint: vi.fn(async (record: object) => record),
  useBlueprintLibrary: () => ({ records: [] }),
}));
vi.mock("@/content/config", () => ({
  useUnitsyncEngineConfig: () => ({ data: undefined }),
  useUnitsyncScan: () => ({ data: undefined }),
}));
vi.mock("@/play/config", () => ({
  usePreferredTarget: () => ({ target: undefined }),
}));
vi.mock("@/play/PlayProvider", () => ({
  usePlay: () => ({ running: false }),
}));
vi.mock("@/placement/BlueprintEditor", () => ({
  BlueprintEditor: () => null,
}));

/** A game's own file with one layout in it, as Beyond All Reason writes it. */
const GAME_FILE = JSON.stringify({
  savedBlueprints: [
    {
      name: "Outpost",
      spacing: 0,
      facing: 0,
      ordered: true,
      units: [{ unitName: "armsolar", position: [0, 0, 0], facing: 0 }],
    },
  ],
});

function withLayout(): Scenario {
  return {
    ...newScenario("Test"),
    blueprints: [
      {
        id: "b1",
        name: "Forward base",
        buildings: [
          { id: "u1", def: "armsolar", offset: { x: 0, z: 0 }, facing: 0 },
        ],
      },
    ] as unknown as Scenario["blueprints"],
  };
}

function Harness() {
  const [scenario, setScenario] = useState(withLayout);
  return (
    <MemoryRouter>
      <BlueprintPanel scenario={scenario} onChange={setScenario} units={[]} />
    </MemoryRouter>
  );
}

/** The panel, open, with its one layout already saved to the library. */
async function saved() {
  render(<Harness />);
  fireEvent.click(screen.getByRole("button", { name: /^Blueprints in/ }));
  fireEvent.click(screen.getByRole("button", { name: "Save to your library" }));
  const link = await screen.findByRole("link", { name: "Open it" });
  expect(link.getAttribute("href")).toContain("/blueprints/");
}

beforeEach(() => {
  mocks.open.mockResolvedValue("/game/blueprints.json");
  mocks.save.mockResolvedValue("/game/blueprints.json");
  mocks.read.mockResolvedValue(GAME_FILE);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("the link to a saved blueprint", () => {
  it("goes when a layout is sent to a game", async () => {
    await saved();

    fireEvent.click(screen.getByRole("button", { name: "Send to a game" }));

    await screen.findByText(/^Added "Forward base"/);
    expect(screen.queryByRole("link", { name: "Open it" })).toBeNull();
  });

  it("goes when a layout is added from a game's file", async () => {
    await saved();

    fireEvent.click(screen.getByRole("button", { name: "Open a game's file" }));
    fireEvent.click(
      await screen.findByRole("button", { name: /^Add (it anyway|to this)/ }),
    );

    await screen.findByText(/^"Outpost" is in this scenario/);
    expect(screen.queryByRole("link", { name: "Open it" })).toBeNull();
  });
});
