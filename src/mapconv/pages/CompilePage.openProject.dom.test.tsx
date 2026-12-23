// @vitest-environment happy-dom
/**
 * Opening a project from its card brings back that project's own map info and
 * ground detail, never the previous map's (#6193).
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultGroundDetail } from "../groundDetail";
import { defaultMapinfoDraft } from "../mapinfoForm";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";
import ProjectsPage from "./ProjectsPage";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  settings: {} as Record<string, unknown>,
}));

vi.mock("./components/MapPreview3D", () => ({
  MapPreview3D: (p: { skyboxSrc?: string | null }) => (
    <p>sky: {p.skyboxSrc ?? "generated"}</p>
  ),
}));
vi.mock("./components/TestPlayButton", () => ({ TestPlayButton: () => null }));
vi.mock("@picoframe/frame", async () => {
  const { useState } = await import("react");
  return {
    ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
    // The store the frame would keep, held in the test so a write can be read.
    useSetting: (key: string, fallback: unknown) => {
      const [value, set] = useState(m.settings[key] ?? fallback);
      return [
        value,
        (next: unknown) => {
          m.settings[key] = next;
          set(next);
        },
      ];
    },
  };
});
vi.mock("../bindings", () => ({
  mcProbe: async () => ({ available: true, compile: true, decompile: true }),
  mcReadMapinfo: async () => ({}),
  mcReadMapinfoForm: async () => ({ form: null }),
  mcReadMapinfoSettings: async () => ({ settings: [] }),
  // Only beside a mapinfo.lua, which a project has in its output folder.
  mcReadSkybox: async ({ path }: { path: string }) => ({
    dataUrl: path === ONE.outDir ? "data:one" : null,
  }),
  mcSuggestSources: async () => ({}),
  mcCancel: async () => {},
  mcImageInfo: async ({ path }: { path: string }) => ({
    width: 65,
    height: 65,
    thumb: `data:${path}`,
  }),
  mcHeightField: async () => {
    throw new Error("no backend");
  },
  mcCompile: async () => ({}),
  mcInstallMap: async () => ({ installed: true }),
  mcOpenPath: async () => {},
  mcPackMap: async () => ({}),
  mcReadTeams: async () => ({ teams: [] }),
  mcWriteMapinfo: async () => ({}),
  mcReadMapDoc: async () => ({ text: null }),
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcWriteMapDoc: async () => {},
  mcGroundTextures: async () => ({
    layers: [0, 1, 2, 3].map((i) => ({ url: `data:layer${i}` })),
    closeUp: null,
    foreign: [],
  }),
  mcGroundWeights: async () => ({
    distribution: "data:distribution",
    detailNormals: "data:normals",
  }),
}));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage = () => {};
  },
  invoke: async () => {
    throw new Error("no backend");
  },
}));
vi.mock("../config", () => ({
  useMapconvConfig: () => [
    { defaultCompressionType: 1, lastTextureDir: "" },
    () => {},
  ],
}));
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
vi.mock("../drafts", async () => {
  const { useState } = await import("react");
  return {
    // The stored draft outlives the page, so it is kept in the test.
    useCompileDraft: () => {
      const [draft, set] = useState(m.draft);
      return [
        draft,
        (next: Record<string, unknown>) => {
          m.draft = next;
          set(next);
        },
      ];
    },
  };
});
vi.mock("../projects", () => {
  const project = (name: string) => ({
    id: `/maps/${name}`,
    name,
    folderPath: `/maps/${name}`,
    kind: "compile",
    compileOpts: { maintexture: `/maps/${name}/t.png`, outSuffix: name },
  });
  return {
    useMapProjects: () => ({
      projects: [project("One"), project("Two")],
      upsertProject: () => {},
      removeProject: () => {},
    }),
  };
});
vi.mock("../metalGrid", () => ({
  useImageMetalGrid: () => ({ grid: null, error: null, settled: false }),
}));
vi.mock("../sourceHeights", () => ({
  useSourceHeights: () => ({ heights: null, error: null }),
}));
vi.mock("@/downloads/config", () => ({
  useWriteRoot: () => ({ path: "/spring/maps" }),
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
// The texture field reads the map's size, which the preview waits for.
vi.mock("./components/PathField", async () => {
  const { useEffect } = await import("react");
  return {
    PathField: ({
      onInfo,
    }: {
      onInfo?: (info: { width: number; height: number }) => void;
    }) => {
      useEffect(() => onInfo?.({ width: 512, height: 512 }), [onInfo]);
      return null;
    },
  };
});
vi.mock("./components/useStartPositionDrag", () => ({
  useStartPositionDrag: () => {},
}));

vi.mock("@/content/bindings", () => ({ unitsyncArchiveTree: vi.fn() }));
vi.mock("@/content/config", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@/content/config")),
  useUnitsyncScan: () => ({ data: null, loading: false, error: null }),
  useUnitsyncThumbnails: () => ({ thumbs: {} }),
}));
vi.mock("@/play/config", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("@/play/config")),
  usePreferredTarget: () => ({ target: null }),
}));
vi.mock("@/play/pages/components/MapPickerDrawer", () => ({
  MapPickerDrawer: () => null,
}));
vi.mock("./components/PublishButton", () => ({
  PublishItem: () => null,
  PublishPopover: () => null,
  PublishStatus: () => null,
}));
vi.mock("./components/NewProjectDrawer", () => ({
  NewProjectDrawer: () => null,
}));
vi.mock("../imageCache", () => ({ getImageInfo: async () => ({ thumb: "" }) }));

const ONE = {
  maintexture: "/maps/One/t.png",
  outDir: "/maps/One",
  outSuffix: "One",
  advanced: defaultAdvanced,
  mapinfo: {
    ...defaultMapinfoDraft,
    name: "First Map",
    startRows: [{ x: "100", z: "200" }],
  },
  ground: defaultGroundDetail,
};

/**
 * Runs the debounced writes. The timers are faked, so a busy machine cannot
 * make the test read the draft before it is written.
 */
const settle = () => act(() => vi.advanceTimersByTimeAsync(500));

async function open(name: string) {
  fireEvent.click(screen.getByRole("link", { name: "projects" }));
  fireEvent.click(screen.getByRole("link", { name }));
  await settle();
  expect(m.draft.outDir).toBe(`/maps/${name}`);
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  m.settings = {};
});

describe("opening a project after another", () => {
  it("shows its own map info, and brings the first one's back", async () => {
    m.draft = ONE;
    render(
      <MemoryRouter initialEntries={["/mapconv/compile"]}>
        <Link to="/">projects</Link>
        <Routes>
          <Route path="/" element={<ProjectsPage />} />
          <Route path="/mapconv/compile" element={<CompilePage />} />
        </Routes>
      </MemoryRouter>,
    );
    await settle();

    await open("Two");
    expect(m.draft.mapinfo).toEqual(defaultMapinfoDraft);
    expect(m.draft.ground).toBeUndefined();

    await open("One");
    expect(m.draft.mapinfo).toEqual(ONE.mapinfo);
    expect(m.draft.ground).toEqual(ONE.ground);
  });

  it("shows the sky named by the mapinfo.lua in its output folder", async () => {
    // The 3D view needs heights.
    m.draft = {
      ...ONE,
      advanced: { ...defaultAdvanced, heightmap: "/maps/One/h.png" },
    };
    render(
      <MemoryRouter>
        <CompilePage />
      </MemoryRouter>,
    );
    await settle();
    expect(screen.getByText("sky: data:one")).toBeTruthy();
  });
});
