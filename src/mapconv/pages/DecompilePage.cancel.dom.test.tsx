// @vitest-environment happy-dom
/** Cancel on a decompile of one map, leaving the page during it (issue #6720), and
 * an archive that was decompiled before (issue #7085). */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DecompilePage from "./DecompilePage";

const m = vi.hoisted(() => ({
  decompile: vi.fn(),
  ask: vi.fn(),
  cancel: vi.fn(async () => {}),
  upsert: vi.fn(),
  setDraft: () => {},
}));

vi.mock("../bindings", () => ({
  mcProbe: async () => ({ available: true, compile: true, decompile: true }),
  mcReadMapinfo: async () => ({}),
  mcReadMapinfoForm: async () => ({ form: null }),
  mcReadSkybox: async () => ({ dataUrl: null }),
  mcCancel: m.cancel,
  mcListMaps: async () => ({ maps: [] }),
  mcDecompile: m.decompile,
  mcOpenPath: async () => {},
}));
vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: async () => null,
  ask: m.ask,
}));
vi.mock("@/lib/fileDropClaim", () => ({ useClaimFileDrop: () => {} }));
vi.mock("../config", () => ({
  useMapconvConfig: () => [{ lastSmfDir: "" }, () => {}],
}));
vi.mock("../drafts", () => ({
  useDecompileDraft: () => [
    {
      inputPath: "/in/a.sd7",
      result: null,
      take: "noTexture",
    },
    m.setDraft,
  ],
}));
vi.mock("../projects", () => ({
  useMapProjects: () => ({ upsertProject: m.upsert }),
}));
vi.mock("./components/MapPreview3D", () => ({ MapPreview3D: () => null }));
vi.mock("./components/mapDetailTexture", () => ({
  useFolderDetailTexture: () => undefined,
  useFolderSplats: () => undefined,
}));
vi.mock("./components/PathField", () => ({ PathField: () => null }));

vi.mock("./components/PlayabilityPanel", () => ({
  CompiledPlayability: () => null,
}));

const written = {
  needsOverwrite: false,
  directory: "/in/a-edit.sdd/maps",
  smfPath: "/in/a-edit.sdd/maps/a.smf",
  exitCode: 0,
};

/** Runs that end when the test says so, in the order they were started. */
let runs: { finish: (v: unknown) => void; fail: (e: unknown) => void }[];

const page = () =>
  render(
    <MemoryRouter>
      <DecompilePage />
    </MemoryRouter>,
  );
const press = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));
const runId = (n: number) => m.decompile.mock.calls[n][0].runId;

beforeEach(() => {
  runs = [];
  m.decompile.mockReset();
  m.decompile.mockImplementation(
    () =>
      new Promise((finish, fail) => {
        runs.push({ finish, fail });
      }),
  );
  m.ask.mockReset();
  m.cancel.mockClear();
  m.upsert.mockClear();
});
afterEach(cleanup);

/** Presses Decompile once the page knows that the input is one map. */
async function decompile() {
  await waitFor(() =>
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Decompile" })
        .disabled,
    ).toBe(false),
  );
  press("Decompile");
}

describe("Cancelling a decompile", () => {
  it("stops the run, adds no project and lets another start", async () => {
    page();
    await decompile();
    press("Cancel");
    expect(m.cancel).toHaveBeenCalledExactlyOnceWith({ runId: runId(0) });
    runs[0].fail(new Error("run was cancelled"));
    await screen.findByText("run was cancelled");
    expect(m.upsert).not.toHaveBeenCalled();

    await decompile();
    expect(screen.queryByText("run was cancelled")).toBeNull();
    expect(runId(1)).not.toBe(runId(0));
    runs[1].finish(written);
    await screen.findByText("/in/a-edit.sdd/maps");
    expect(m.upsert).toHaveBeenCalledTimes(1);
  });

  it("shows the map when the run ended before the cancel reached it", async () => {
    page();
    await decompile();
    press("Cancel");
    runs[0].finish(written);
    await screen.findByText("/in/a-edit.sdd/maps");
    expect(m.upsert).toHaveBeenCalledTimes(1);
  });

  it("goes on when the page is left, and adds the project", async () => {
    const { unmount } = page();
    await decompile();
    unmount();
    runs[0].finish(written);
    await waitFor(() => expect(m.upsert).toHaveBeenCalledTimes(1));
    expect(m.cancel).not.toHaveBeenCalled();
  });
});

describe("Decompiling an archive that was decompiled before", () => {
  const there = { needsOverwrite: true, directory: "/in/a-edit.sdd" };

  it("asks, and replaces the files after a yes", async () => {
    m.ask.mockResolvedValue(true);
    page();
    await decompile();
    expect(m.decompile.mock.calls[0][0].overwrite).toBe(false);
    runs[0].finish(there);
    await waitFor(() => expect(m.decompile).toHaveBeenCalledTimes(2));
    expect(m.ask.mock.calls[0][0]).toContain("/in/a-edit.sdd already exists.");
    expect(m.decompile.mock.calls[1][0].overwrite).toBe(true);
    runs[1].finish(written);
    await screen.findByText("/in/a-edit.sdd/maps");
    expect(m.upsert).toHaveBeenCalledTimes(1);
  });

  it("keeps the files and what the page shows after a no", async () => {
    m.ask.mockResolvedValue(false);
    page();
    await decompile();
    runs[0].finish(written);
    await screen.findByText("/in/a-edit.sdd/maps");
    await decompile();
    runs[1].finish(there);
    await waitFor(() => expect(m.ask).toHaveBeenCalledTimes(1));
    await screen.findByText("/in/a-edit.sdd/maps");
    await screen.findByRole("button", { name: "Decompile" });
    expect(m.decompile).toHaveBeenCalledTimes(2);
    expect(m.upsert).toHaveBeenCalledTimes(1);
  });
});
