// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const read = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: async () => "/x/tank.dae",
}));
vi.mock("./ImportResult", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./ImportResult")>()),
  readModel: read,
}));
vi.mock("../../rawGeometry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../rawGeometry")>()),
  loadRawGeometry: async () => ({
    byId: new Map(),
    vertices: new Float32Array(),
    indices: new Uint32Array(),
  }),
}));

import { ImportDrawer } from "./ImportDrawer";

const PROJECT = { id: "u", name: "tank", rootPieceId: "root", pieces: [] };

afterEach(cleanup);

describe("ImportDrawer", () => {
  it("offers the options for an imported model and opens it unchanged", async () => {
    read.mockResolvedValue({
      state: "imported",
      refused: "Not made here.",
      imported: {
        project: PROJECT,
        meshes: 0,
        vertices: 0,
        triangles: 0,
        converted: 0,
        bytes: 0,
      },
    });
    const opened = vi.fn();
    render(<ImportDrawer open onOpenChange={() => {}} onOpened={opened} />);
    expect(await screen.findByLabelText("Scale", { selector: "input" }));
    fireEvent.click(screen.getByRole("button", { name: "Open tank" }));
    await waitFor(() => expect(opened).toHaveBeenCalledWith(PROJECT));
  });

  it("offers none for a model coilbox exported", async () => {
    read.mockResolvedValue({
      state: "recovered",
      recovery: { project: PROJECT, matched: 0, empty: 0 },
      texture: "a.png",
      named: null,
      atlases: [],
      atlas: null,
    });
    render(<ImportDrawer open onOpenChange={() => {}} onOpened={() => {}} />);
    await screen.findByRole("button", { name: "Recover tank" });
    expect(screen.queryByLabelText("Scale")).toBeNull();
    expect(screen.queryByText("Up in the file")).toBeNull();
  });
});
