// @vitest-environment happy-dom
/**
 * The Decompile page shares the Compile page's layout (issue #6044): its
 * buttons in the header, the preview in its own column, and two dividers.
 */
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import DecompilePage from "./DecompilePage";

const m = vi.hoisted(() => ({
  draft: { inputPath: "", result: null as unknown },
}));

vi.mock("../bindings", () => ({
  mcProbe: async () => ({ available: true, compile: true, decompile: true }),
  mcReadMapinfo: async () => ({}),
  mcReadMapinfoForm: async () => ({ form: null }),
  mcReadSkybox: async () => ({ dataUrl: null }),
  mcCancel: async () => {},
  mcListMaps: async () => ({ maps: [] }),
  mcDecompile: async () => {},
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
  useDecompileDraft: () => [m.draft, () => {}],
}));
vi.mock("../projects", () => ({
  useMapProjects: () => ({ upsertProject: () => {} }),
}));
vi.mock("./components/MapPreview3D", () => ({ MapPreview3D: () => null }));
vi.mock("./components/mapDetailTexture", () => ({
  useFolderDetailTexture: () => undefined,
  useFolderSplats: () => undefined,
}));
vi.mock("./components/PathField", () => ({ PathField: () => null }));

const RESULT = {
  directory: "/maps/hbh",
  mapInfo: {
    mapx: 128,
    mapy: 128,
    worldWidth: 1024,
    worldHeight: 1024,
    minHeight: 0,
    maxHeight: 100,
  },
  minimap: null,
  appearance: null,
  skyboxSrc: null,
};

function setup(result: unknown) {
  m.draft = { inputPath: "/maps/hbh.smf", result };
  render(
    <MemoryRouter>
      <DecompilePage />
    </MemoryRouter>,
  );
}

const dividers = () =>
  screen.queryAllByRole("separator").map((s) => s.getAttribute("aria-label"));

afterEach(cleanup);

describe("Decompile page layout", () => {
  it("has Decompile in the header and both dividers once a map is taken apart", () => {
    setup(RESULT);
    const header = screen.getByRole("banner");
    expect(
      within(header).getByRole("button", { name: /^Decompile$/ }),
    ).toBeTruthy();
    expect(dividers()).toEqual([
      "Resize the preview column",
      "Resize the decompile output",
    ]);
  });

  it("has no divider under a preview that is not there yet", () => {
    setup(null);
    expect(dividers()).toEqual(["Resize the preview column"]);
  });
});
