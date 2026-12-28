// @vitest-environment happy-dom
/**
 * A picture changed in another program is read again (issue #7288). The real image cache,
 * and a stand-in for what is on disk.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { imageMoved } from "../imageFiles";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

const m = vi.hoisted(() => {
  const disk = { texture: { side: 1024, stamp: "1" }, heightmap: 129 };
  return {
    draft: {} as Record<string, unknown>,
    disk,
    heightStamp: "1",
    imageInfo: vi.fn(async ({ path }: { path: string }) => {
      const side = path.endsWith("texture.png")
        ? disk.texture.side
        : disk.heightmap;
      return { width: side, height: side, thumb: "" };
    }),
    inspect: vi.fn(async () => ({
      images: {
        "/m/heightmap.png": [disk.heightmap, disk.heightmap],
      },
      mapinfo: { entries: [], teams: [] },
      mirroredMetal: null,
      longFeatureNames: [],
    })),
  };
});

vi.mock("./components/TestPlayButton", () => ({ TestPlayButton: () => null }));
vi.mock("@picoframe/frame", async () => {
  const { useState } = await import("react");
  return {
    ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
    useSetting: (_key: string, fallback: unknown) => {
      const [value, set] = useState(fallback);
      return [value, set];
    },
  };
});
vi.mock("../bindings", () => ({
  mcProbe: async () => ({ available: true, compile: true, decompile: true }),
  mcReadMapinfo: async () => ({}),
  mcReadMapinfoForm: async () => ({ form: null }),
  mcReadMapinfoSettings: async () => ({ settings: [] }),
  mcReadSkybox: async () => ({ dataUrl: null }),
  mcCompile: async () => ({ smfPath: "/m/m.smf", outSuffix: "m" }),
  mcReadTeams: async () => ({ teams: [] }),
  mcWriteFeatures: async () => ({ path: "/m/coilbox-features.txt" }),
  mcRemoveFeaturePlacer: async () => ({ written: [], removed: [] }),
  mcReadMapDoc: async () => ({ text: null }),
  mcWriteMapDoc: async () => {},
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcInspectProject: m.inspect,
  mcImageInfo: m.imageInfo,
  mcFileStamps: async ({ paths }: { paths: string[] }) => ({
    stamps: paths.map((p) =>
      p.endsWith("texture.png") ? m.disk.texture.stamp : m.heightStamp,
    ),
  }),
  mcPackageList: async () => ({
    files: [],
    missing: [],
    compiled: true,
  }),
}));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage = () => {};
  },
}));
vi.mock("../config", () => ({
  useMapconvConfig: () => [
    { defaultCompressionType: 1, lastTextureDir: "" },
    () => {},
  ],
}));
vi.mock("../useCompileFeatures", () => ({
  useCompileFeatures: () => ({
    placed: [],
    errors: [],
    loading: false,
    games: ["Alpha"],
    gameName: "Alpha",
    chooseGame: () => {},
    set: null,
    unmodelled: [],
    fromFiles: [],
    types: [],
    custom: [],
    customErrors: [],
    gameNames: [],
    typesLoading: false,
    source: null,
  }),
}));
vi.mock("@/content/useGameUnits", () => ({
  useGameUnits: () => ({ units: [] }),
}));
vi.mock("../drafts", () => ({
  useCompileDraft: () => [m.draft, () => {}],
}));
vi.mock("../projects", () => ({
  useMapProjects: () => ({ projects: [], upsertProject: () => {} }),
}));
vi.mock("../metalGrid", () => ({
  useImageMetalGrid: () => ({ grid: null, error: null, settled: false }),
}));
vi.mock("../sourceHeights", () => ({
  useSourceHeights: () => ({ heights: null, error: null }),
}));
vi.mock("@/downloads/config", () => ({
  useWriteRoot: () => ({ path: "/spring/maps" }),
}));
vi.mock("./components/MapPreview3D", () => ({ MapPreview3D: () => null }));
vi.mock("./components/useFeatureEditing", () => ({
  useFeatureEditing: () => {},
}));
vi.mock("./components/useFeatureSelectionLayer", () => ({
  useFeatureSelectionLayer: () => ({ preview: () => {} }),
}));
vi.mock("./components/mapDetailTexture", () => ({
  useFolderDetailTexture: () => undefined,
  useFolderSplats: () => undefined,
}));
vi.mock("./components/PlayabilityPanel", () => ({
  CompiledPlayability: () => null,
  PlayabilityPanel: () => null,
}));
vi.mock("./components/AssetPreview", () => ({ AssetThumb: () => null }));
vi.mock("./components/PathField", () => ({ PathField: () => null }));
vi.mock("./components/useStartPositionDrag", () => ({
  useStartPositionDrag: () => {},
}));

const GOOD = {
  maintexture: "/m/texture.png",
  openSections: ["output"],
  outDir: "/m",
  outSuffix: "m",
  advanced: { ...defaultAdvanced, heightmap: "/m/heightmap.png" },
  mapinfo: {
    name: "Tumbledown",
    version: "1",
    startRows: [
      { x: "100", z: "100" },
      { x: "900", z: "900" },
    ],
  },
};

function show(draft: Record<string, unknown> = GOOD) {
  m.draft = draft;
  render(
    <MemoryRouter>
      <CompilePage />
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  m.disk.texture = { side: 1024, stamp: "1" };
  m.disk.heightmap = 129;
  m.heightStamp = "1";
  // The cache outlives a test.
  imageMoved("/m/texture.png");
  imageMoved("/m/heightmap.png");
});

const back = () => fireEvent(window, new Event("focus"));
const problems = () =>
  screen.findByRole("button", { name: /^Problems/ }, { timeout: 3000 });

/** The page, once it has read the project's pictures and files. */
async function opened() {
  show();
  await waitFor(() => expect(m.inspect).toHaveBeenCalled(), { timeout: 3000 });
  await new Promise((r) => setTimeout(r, 1200));
  expect(screen.queryByRole("button", { name: /^Problems/ })).toBeNull();
  m.imageInfo.mockClear();
  m.inspect.mockClear();
}

describe("a picture changed in another program", () => {
  it("is measured again when the window gets focus, for the texture", async () => {
    await opened();
    m.disk.texture = { side: 1000, stamp: "2" };
    back();
    fireEvent.click(await problems());
    expect(await screen.findByText(/Texture is 1000 × 1000px/)).toBeTruthy();
  });

  it("is measured again when the window gets focus, for the heightmap", async () => {
    await opened();
    m.disk.heightmap = 100;
    m.heightStamp = "2";
    back();
    fireEvent.click(await problems());
    expect(await screen.findByText(/100 × 100/)).toBeTruthy();
  });

  it("is not read again while the files are the same", async () => {
    await opened();
    back();
    await new Promise((r) => setTimeout(r, 1200));
    expect(m.imageInfo).not.toHaveBeenCalled();
    expect(m.inspect).not.toHaveBeenCalled();
  });

  it("is read again by Compile without the focus", async () => {
    await opened();
    m.disk.texture = { side: 1000, stamp: "2" };
    const button = screen.getByRole("button", { name: "Compile" });
    await waitFor(() =>
      expect(button.getAttribute("aria-disabled")).toBeNull(),
    );
    fireEvent.click(button);
    await waitFor(() =>
      expect(m.imageInfo).toHaveBeenCalledWith(
        expect.objectContaining({ path: "/m/texture.png" }),
      ),
    );
  });
});
