// @vitest-environment happy-dom
/** Decompiling a folder of maps: the result list and Cancel (issue #6094). */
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
  mcListMaps: async () => ({
    maps: ["/in/a.sd7", "/in/b.sdz", "/in/c.smf"],
  }),
  mcDecompile: m.decompile,
  mcOpenPath: async () => {},
}));
vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: async () => null }));
vi.mock("@/lib/fileDropClaim", () => ({ useClaimFileDrop: () => {} }));
vi.mock("../config", () => ({
  useMapconvConfig: () => [{ lastSmfDir: "" }, () => {}],
}));
vi.mock("../drafts", () => ({
  useDecompileDraft: () => [
    {
      inputPath: "/in",
      result: null,
      take: "noTexture",
      outputFolder: "/out",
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

const written = (name: string) => ({
  directory: `/out/${name}/maps`,
  smfPath: `/out/${name}/maps/${name}.smf`,
  exitCode: 0,
});

async function start() {
  render(
    <MemoryRouter>
      <DecompilePage />
    </MemoryRouter>,
  );
  // The output folder field shows once the folder has been listed.
  await waitFor(() =>
    expect(screen.getByRole("button", { name: /^Decompile$/ })).toHaveProperty(
      "disabled",
      false,
    ),
  );
  await new Promise((r) => setTimeout(r));
  fireEvent.click(screen.getByRole("button", { name: /^Decompile$/ }));
}

const summary = () => screen.getByRole("status").textContent;

beforeEach(() => {
  m.decompile.mockReset();
  m.cancel.mockClear();
  m.upsert.mockClear();
});
afterEach(cleanup);

describe("Decompiling a folder of maps", () => {
  it("lists each map's result, carries on past a failure and adds projects", async () => {
    m.decompile
      .mockResolvedValueOnce(written("a"))
      .mockRejectedValueOnce(new Error("the SMF ends before its minimap does"))
      .mockResolvedValueOnce(written("c"));
    await start();

    await waitFor(() =>
      expect(summary()).toBe("2 of 3 maps decompiled, 1 failed"),
    );
    expect(
      screen.getByText("the SMF ends before its minimap does"),
    ).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Show" })).toHaveLength(2);
    expect(m.decompile.mock.calls[0][0]).toMatchObject({
      inputPath: "/in/a.sd7",
      outputFolder: "/out",
      take: "noTexture",
    });
    expect(m.upsert.mock.calls.map(([p]) => p.folderPath)).toEqual([
      "/out/a/maps",
      "/out/c/maps",
    ]);
  });

  it("stops after the map in progress on Cancel", async () => {
    let finish: (v: unknown) => void = () => {};
    m.decompile.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    await start();
    await waitFor(() => expect(m.decompile).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    finish(written("a"));

    await waitFor(() =>
      expect(screen.getAllByText("not started")).toHaveLength(2),
    );
    expect(summary()).toBe("1 of 3 maps decompiled, 0 failed");
    expect(m.decompile).toHaveBeenCalledTimes(1);
    // The map in progress is left to finish.
    expect(m.cancel).not.toHaveBeenCalled();
  });
});
