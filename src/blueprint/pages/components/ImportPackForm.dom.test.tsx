// @vitest-environment happy-dom
/**
 * What the pack form says when a file cannot be read, and when the ticked
 * blueprints cannot be saved. Only the second one is "Not saved".
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const read = vi.hoisted(() => vi.fn());
const save = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: async () => "/tmp/pack.json",
}));
vi.mock("@/content/config", () => ({
  useUnitsyncScan: () => ({ data: { games: [] }, error: null, loading: false }),
  useUnitsyncGameHeaders: () => ({ headers: new Map() }),
}));
vi.mock("@/play/config", () => ({
  usePreferredTarget: () => ({ target: {} }),
}));
vi.mock("@/content/useGameUnits", () => ({
  useGameUnits: () => ({ units: [], archive: undefined }),
}));
vi.mock("../../useGameSides", () => ({ useGameSides: () => [] }));
vi.mock("../../useBuildingRoles", () => ({
  useBuildingRoles: () => undefined,
}));
vi.mock("../../fileIO", () => ({ appFileIO: { read } }));
vi.mock("../../store", () => ({
  saveBlueprints: save,
  useBlueprintLibrary: () => ({ records: [] }),
}));

import { ImportPackForm } from "./ImportPackForm";

const PACK = JSON.stringify({
  savedBlueprints: [
    {
      name: "One solar",
      spacing: 0,
      facing: 0,
      ordered: false,
      units: [{ unitName: "armsolar", position: [0, 0, 0], facing: 0 }],
    },
  ],
});

beforeEach(() => {
  read.mockReset();
  save.mockReset();
});
afterEach(cleanup);

describe("ImportPackForm", () => {
  it("does not say 'Not saved' about a file it could not read", async () => {
    read.mockResolvedValue(null);
    render(<ImportPackForm onImported={() => {}} />);
    fireEvent.click(screen.getByText("Open a file…"));
    await screen.findByText("There is no file there.");
    expect(screen.queryByText(/Not saved/)).toBeNull();
  });

  it("says 'Not saved' when the ticked blueprints could not be kept", async () => {
    read.mockResolvedValue(PACK);
    save.mockRejectedValue(new Error("disk full"));
    render(<ImportPackForm onImported={() => {}} />);
    fireEvent.click(screen.getByText("Open a file…"));
    fireEvent.click(await screen.findByLabelText("One solar"));
    fireEvent.click(await screen.findByText("Add 1 to my library"));
    await waitFor(() =>
      expect(screen.getByText("Not saved: disk full")).toBeTruthy(),
    );
  });
});
