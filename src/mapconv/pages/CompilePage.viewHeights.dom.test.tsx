// @vitest-environment happy-dom
/**
 * The Compile page's 3D view stands the ground at the heights the compile will
 * write (issue #6130).
 */
import { memoryStorage, PersistentStoreProvider } from "@picoframe/frame";
import { cleanup, render, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

interface ViewProps {
  heightmapPath?: string;
  heightWords?: { words: Uint16Array; width: number; height: number } | null;
  minHeight: number;
  maxHeight: number;
}

const m = vi.hoisted(() => ({ view: [] as unknown[] }));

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
  mcReadTeams: async () => ({ teams: [] }),
  mcReadMapDoc: async () => ({ text: null }),
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcWriteMapDoc: async () => {},
}));
// A flat mid grey 129 by 129 heightmap.
vi.mock("../imageCache", () => ({
  getImageInfo: async (path: string) =>
    path.endsWith("texture.png")
      ? { width: 1024, height: 1024, thumb: "" }
      : { width: 129, height: 129, thumb: "" },
  getHeightWords: async () => ({
    words: new Uint16Array(129 * 129).fill(32768),
    width: 129,
    height: 129,
  }),
  invalidateImage: () => {},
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
          minh: "-100",
          maxh: "300",
        },
      };
      return [draft, () => {}];
    },
  };
});
vi.mock("../metalGrid", () => {
  const metal = { grid: null, error: null, settled: true };
  return {
    useImageMetalGrid: () => metal,
    readMetalGrid: async () => null,
  };
});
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
  const selection = { selected: null };
  const scan = { data: null, loading: false, error: null };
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
  const idle = { defs: null, defsFor: null, status: "idle", error: null };
  return { useUnitDefs: () => idle };
});
vi.mock("@/play/pages/components/GamePickerButton", () => ({
  GamePickerField: () => null,
}));
vi.mock("./components/MapPreview3D", () => ({
  MapPreview3D: (props: unknown) => {
    m.view.push(props);
    return null;
  },
}));
vi.mock("./components/useMetalLayer", () => ({ useMetalLayer: () => {} }));
vi.mock("./components/mapDetailTexture", () => ({
  useFolderDetailTexture: () => undefined,
  useFolderSplats: () => undefined,
}));
vi.mock("./components/AssetPreview", () => ({ AssetThumb: () => null }));
// The texture field is what tells the page the map is 1024 elmos square.
vi.mock("./components/PathField", () => ({
  PathField: ({
    onInfo,
  }: {
    onInfo?: (info: { width: number; height: number }) => void;
  }) => {
    // biome-ignore lint/correctness/useExhaustiveDependencies: once is enough
    useEffect(() => onInfo?.({ width: 1024, height: 1024 }), []);
    return null;
  },
}));

afterEach(cleanup);

describe("the Compile page's 3D view", () => {
  it("stands a flat heightmap at Min height while clamping is on", async () => {
    render(
      <PersistentStoreProvider storage={memoryStorage()}>
        <MemoryRouter>
          <CompilePage />
        </MemoryRouter>
      </PersistentStoreProvider>,
    );
    await waitFor(() => {
      const view = m.view.at(-1) as ViewProps;
      expect(view.heightWords).toBeTruthy();
    });
    const view = m.view.at(-1) as ViewProps;
    expect(view.minHeight).toBe(-100);
    expect(view.maxHeight).toBe(300);
    expect(view.heightWords?.width).toBe(129);
    expect(view.heightWords?.words.every((word) => word === 0)).toBe(true);
    // The raw mid grey is never drawn on the way there.
    for (const props of m.view as ViewProps[]) {
      if (props.heightmapPath) expect(props.heightWords).toBeTruthy();
    }
  });
});
