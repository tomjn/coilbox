// @vitest-environment happy-dom
/**
 * The Compile page's Metal section holds the metal figures and no building
 * table. The table is in the Playability section, after a compile (issue #6118).
 */
import { memoryStorage, PersistentStoreProvider } from "@picoframe/frame";
import {
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyMapDoc } from "../mapDoc";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

const m = vi.hoisted(() => {
  // An 8 by 8 metal map with one spot.
  const bytes = new Uint8Array(64);
  bytes[9] = 100;
  return {
    bytes,
    /** The project's document, as the file holds it. */
    doc: null as string | null,
    metal: {
      grid: { bytes, width: 8, height: 8 },
      error: null,
      settled: true,
    },
    heights: {
      heights: {
        words: new Uint16Array(17 * 17).fill(32768),
        width: 17,
        height: 17,
        minHeight: 0,
        maxHeight: 100,
      },
      error: null,
    },
  };
});

vi.mock("./components/PublishButton", () => ({
  PublishItem: () => null,
  PublishPopover: () => null,
  PublishStatus: () => null,
}));
vi.mock("./components/TestPlayButton", () => ({ TestPlayButton: () => null }));
vi.mock("../bindings", () => ({
  mcInspectProject: () => Promise.reject(new Error("not mocked")),
  mcPackageList: () => Promise.reject(new Error("not mocked")),
  mcReadMapinfoSettings: () => Promise.reject(new Error("not mocked")),
  mcProbe: async () => ({ available: true, compile: true, decompile: true }),
  mcReadMapinfo: async () => ({}),
  mcReadMapinfoForm: async () => ({ form: null }),
  mcReadSkybox: async () => ({ dataUrl: null }),
  mcSuggestSources: async () => ({}),
  mcCancel: async () => {},
  mcCompile: async () => ({ smfPath: "/m/m.smf", outSuffix: "m" }),
  mcInstallMap: async () => ({}),
  mcOpenPath: async () => {},
  mcPackMap: async () => ({}),
  mcReadTeams: async () => ({ teams: [] }),
  mcWriteMapinfo: async () => ({}),
  mcReadMapDoc: async () => ({ text: m.doc }),
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcWriteMapDoc: async () => {},
  mcSmfHeights: async () => ({
    file: "h.bin",
    width: 17,
    height: 17,
    minHeight: 0,
    maxHeight: 100,
    metalFile: "m.bin",
    metalWidth: 8,
    metalHeight: 8,
  }),
}));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage = () => {};
  },
}));
vi.mock("../config", () => {
  const config = [{ defaultCompressionType: 1, lastTextureDir: "" }, () => {}];
  return { useMapconvConfig: () => config };
});
vi.mock("../useCompileFeatures", () => {
  const none = {
    placed: [],
    errors: [],
    loading: false,
    games: [],
    gameName: "",
    chooseGame: () => {},
    set: null,
    unmodelled: [],
    fromFiles: [],
    types: [],
    typesLoading: false,
    source: null,
  };
  return { useCompileFeatures: () => none };
});
vi.mock("../drafts", () => {
  let draft: unknown;
  return {
    useCompileDraft: () => {
      draft ??= {
        maintexture: "/m/texture.png",
        // The field says how large the texture is.
        openSections: ["mapinfo", "texture", "output", "playability"],
        outDir: "/m",
        outSuffix: "m",
        advanced: {
          ...defaultAdvanced,
          heightmap: "/m/heightmap.png",
          metalmap: "/m/metalmap.png",
        },
      };
      return [draft, () => {}];
    },
  };
});
vi.mock("../sourceHeights", () => ({ useSourceHeights: () => m.heights }));
vi.mock("../metalGrid", () => ({
  useImageMetalGrid: () => m.metal,
  readMetalGrid: async () => m.metal.grid,
}));
vi.mock("../layers", () => ({
  useCompileLayers: () => [new Set<string>(), () => {}],
}));
vi.mock("../projects", () => ({
  useMapProjects: () => ({ projects: [], upsertProject: () => {} }),
}));
vi.mock("@/downloads/config", () => ({
  useWriteRoot: () => ({ path: "" }),
}));
vi.mock("@/content/config", () => {
  // One object each, as the real hooks hand out between reads.
  const selection = { selected: { enginePath: "/engine", rootPath: "/data" } };
  const scan = {
    data: {
      games: [{ name: "Game 1", primaryArchive: { name: "game.sdz" } }],
      maps: [],
      errors: [],
    },
    loading: false,
    error: null,
  };
  const headers = { headers: new Map() };
  return {
    useScanTargetSelection: () => selection,
    useUnitsyncScan: () => scan,
    useUnitsyncGameHeaders: () => headers,
    useUnitsyncUnitDataset: () => ({ dataset: null }),
    useUnitsyncGameInfo: () => ({ info: null }),
  };
});
vi.mock("@/workshop/config", () => {
  const defs = {
    units: {
      mex: {
        name: "Metal Extractor",
        extractsmetal: 0.002,
        footprintx: 2,
        footprintz: 2,
        maxslope: 10,
      },
    },
    moveDefs: [],
  };
  return {
    useUnitDefs: (_e: string, _d: string, archive?: string) =>
      archive
        ? { defs, defsFor: archive, status: "ready", error: null }
        : { defs: null, defsFor: null, status: "idle", error: null },
  };
});
vi.mock("@/play/pages/components/GamePickerButton", () => ({
  GamePickerField: () => null,
}));
vi.mock("@/placement/terrain", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@/placement/terrain")),
  readHeightGrid: async () => m.heights.heights,
}));
vi.mock("./components/MapPreview3D", () => ({ MapPreview3D: () => null }));
vi.mock("./components/useMetalLayer", () => ({ useMetalLayer: () => {} }));
vi.mock("./components/mapDetailTexture", () => ({
  useFolderDetailTexture: () => undefined,
  useFolderSplats: () => undefined,
}));
vi.mock("./components/AssetPreview", () => ({ AssetThumb: () => null }));
vi.mock("./components/PathField", () => ({ PathField: () => null }));

// The longest wait here took 0.25 seconds on a free machine and 0.88 at macOS's background
// priority, where the slowest of the Compile page's tests took 5.3. Testing Library gives
// up after 1. This is what the page's other tests use.
configure({ asyncUtilTimeout: 15_000 });

afterEach(cleanup);

describe("the Compile page's Metal and Playability sections", () => {
  it("totals the placed spots and what they earn", async () => {
    m.doc = JSON.stringify({
      ...emptyMapDoc(),
      metalSpots: [
        { x: 16, z: 32, metal: 1 },
        { x: 48, z: 64, metal: 2.5 },
      ],
    });
    render(
      <PersistentStoreProvider storage={memoryStorage()}>
        <MemoryRouter>
          <CompilePage />
        </MemoryRouter>
      </PersistentStoreProvider>,
    );
    fireEvent.click(screen.getByRole("heading", { name: /^Metal/ }));
    expect(await screen.findByText("3.5 metal in 2 spots")).toBeTruthy();
    expect(
      screen.getByText(
        "7 metal a second from all of them with Metal Extractor",
      ),
    ).toBeTruthy();
    m.doc = null;
  });

  it("keeps the building table out of Metal and in Playability", async () => {
    render(
      <PersistentStoreProvider storage={memoryStorage()}>
        <MemoryRouter>
          <CompilePage />
        </MemoryRouter>
      </PersistentStoreProvider>,
    );
    fireEvent.click(screen.getByRole("heading", { name: /^Metal/ }));
    expect(
      await screen.findByText("1 metal spot, extractor radius is 500 elmos"),
    ).toBeTruthy();
    expect(screen.queryByRole("columnheader", { name: "Building" })).toBeNull();

    // Compile waits for the map document to be read.
    await waitFor(() =>
      expect(
        screen
          .getByRole("button", { name: /^Compile$/ })
          .getAttribute("aria-disabled"),
      ).toBeNull(),
    );
    fireEvent.click(screen.getByRole("button", { name: /^Compile$/ }));
    expect(await screen.findByRole("cell", { name: "mex" })).toBeTruthy();
    expect(
      screen.getAllByRole("columnheader", { name: "Building" }),
    ).toHaveLength(1);
  });
});
