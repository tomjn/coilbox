// @vitest-environment happy-dom
/** Decompiling a folder of maps: the result list and Cancel (issue #6094). */
import {
  act,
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
  listMaps: vi.fn(),
  setDraft: () => {},
  /** What else the draft holds. */
  draft: {} as Record<string, unknown>,
}));

vi.mock("../bindings", () => ({
  mcProbe: async () => ({ available: true, compile: true, decompile: true }),
  mcReadMapinfo: async () => ({}),
  mcReadMapinfoForm: async () => ({ form: null }),
  mcReadSkybox: async () => ({ dataUrl: null }),
  mcCancel: m.cancel,
  mcListMaps: m.listMaps,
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
      ...m.draft,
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

const FOLDER = { maps: ["/in/a.sd7", "/in/b.sdz", "/in/c.smf"] };

const show = () =>
  render(
    <MemoryRouter>
      <DecompilePage />
    </MemoryRouter>,
  );
const decompileButton = () =>
  screen.getByRole("button", { name: /^Decompile$/ }) as HTMLButtonElement;

async function start() {
  show();
  await waitFor(() => expect(decompileButton().disabled).toBe(false));
  fireEvent.click(decompileButton());
}

const summary = () => screen.getByRole("status").textContent;

beforeEach(() => {
  m.draft = {};
  m.decompile.mockReset();
  m.listMaps.mockReset().mockResolvedValue(FOLDER);
  m.cancel.mockClear();
  m.upsert.mockClear();
});
afterEach(cleanup);

describe("Decompiling a folder of maps", () => {
  it("waits until it is known whether the folder holds maps (issue #7125)", async () => {
    let answer: (listing: typeof FOLDER) => void = () => {};
    m.listMaps.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    show();
    expect(decompileButton().disabled).toBe(true);

    await act(async () => answer(FOLDER));
    expect(decompileButton().disabled).toBe(false);
  });

  it("does not wait for a folder that could not be read", async () => {
    m.listMaps.mockRejectedValue(new Error("no such folder"));
    show();
    await screen.findByText("no such folder");
    expect(decompileButton().disabled).toBe(false);
  });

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

describe("Extract mip levels", () => {
  const box = () =>
    screen.getByRole("checkbox", { name: "Extract mip levels" });
  const asked = async () => {
    await start();
    await waitFor(() => expect(m.decompile).toHaveBeenCalled());
    return m.decompile.mock.calls[0][0].mips;
  };

  it("is ticked at first, also with a draft from before that", async () => {
    m.decompile.mockResolvedValue(written("a"));
    m.draft = { take: "everything", mips: false };
    expect(await asked()).toBe(true);
    expect(box().getAttribute("aria-checked")).toBe("true");
  });

  it("stays as the author left it", async () => {
    m.decompile.mockResolvedValue(written("a"));
    m.draft = { take: "everything", extractMips: false };
    expect(await asked()).toBe(false);
  });
});
