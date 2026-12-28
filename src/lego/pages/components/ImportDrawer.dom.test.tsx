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
const pick = vi.hoisted(() =>
  vi.fn(async (_options: unknown) => "/x/tank.dae"),
);

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: pick }));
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

/** What a read of an Assimp format reports, with nothing out of the ordinary. */
function imported(file?: object) {
  return {
    state: "imported",
    refused: "Not made here.",
    ...(file ? { file } : {}),
    imported: {
      project: PROJECT,
      meshes: 1,
      vertices: 0,
      triangles: 0,
      converted: 0,
      bytes: 0,
    },
  };
}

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

  it("asks for every format, the two only a file off disk can be included", async () => {
    read.mockResolvedValue(imported());
    render(<ImportDrawer open onOpenChange={() => {}} onOpened={() => {}} />);
    await screen.findByLabelText("Scale", { selector: "input" });
    const asked = pick.mock.lastCall?.[0] as {
      filters: { extensions: string[] }[];
    };
    expect(asked.filters[0].extensions).toEqual(
      "s3o 3do 3ds dae lwo obj blend glb fbx stl".split(" "),
    );
  });

  it("starts an .fbx at centimetres and says its animations are left out", async () => {
    pick.mockResolvedValueOnce("/x/tank.fbx");
    read.mockResolvedValue(
      imported({ unit: null, animations: 2, unmapped: false }),
    );
    render(<ImportDrawer open onOpenChange={() => {}} onOpened={() => {}} />);
    const scale = await screen.findByLabelText("Scale", { selector: "input" });
    expect((scale as HTMLInputElement).value).toBe("0.08");
    expect(screen.getByText("2 left out")).toBeTruthy();
    expect(screen.queryByText("Unit in the file")).toBeNull();
  });

  it("starts an .stl at z up and says it has no texture mapping", async () => {
    pick.mockResolvedValueOnce("/x/tank.stl");
    read.mockResolvedValue(
      imported({ unit: null, animations: 0, unmapped: true }),
    );
    render(<ImportDrawer open onOpenChange={() => {}} onOpened={() => {}} />);
    const up = await screen.findByRole("radio", { name: "Z" });
    expect(up.getAttribute("aria-checked")).toBe("true");
    expect(
      screen.getByText("No texture mapping, so it opens untextured"),
    ).toBeTruthy();
    expect(screen.queryByText("Animations")).toBeNull();
  });

  it("shows the unit a .dae states without scaling by it", async () => {
    read.mockResolvedValue(
      imported({ unit: 0.0254, animations: 0, unmapped: false }),
    );
    render(<ImportDrawer open onOpenChange={() => {}} onOpened={() => {}} />);
    expect(await screen.findByText("0.0254 m")).toBeTruthy();
    const scale = screen.getByLabelText("Scale", { selector: "input" });
    expect((scale as HTMLInputElement).value).toBe("1");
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
