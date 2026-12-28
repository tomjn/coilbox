// @vitest-environment happy-dom
/**
 * A new project starts the Compile page with empty map info and default ground
 * detail, whatever map was open before (#6190).
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes, useNavigate } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultGroundDetail } from "../groundDetail";
import { defaultMapinfoDraft } from "../mapinfoForm";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";
import type { NewProject } from "./components/NewProjectDrawer";
import ProjectsPage from "./ProjectsPage";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  project: {} as Record<string, unknown>,
}));

vi.mock("./components/MapPreview3D", () => ({ MapPreview3D: () => null }));
vi.mock("./components/TestPlayButton", () => ({ TestPlayButton: () => null }));
vi.mock("@picoframe/frame", async () => {
  const { useState } = await import("react");
  return {
    ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
    useSetting: (_key: string, fallback: unknown) => useState(fallback),
  };
});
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
vi.mock("../projects", () => ({
  useMapProjects: () => ({
    projects: [],
    upsertProject: () => {},
    removeProject: () => {},
  }),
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
  NewProjectDrawer: ({ onCreated }: { onCreated: (p: NewProject) => void }) => (
    <button
      type="button"
      onClick={() =>
        onCreated({
          name: "Flat",
          folder: "/maps/Flat",
          texture: "/maps/Flat/texture.png",
          heightmap: "/maps/Flat/heightmap.png",
          minHeight: 0,
          maxHeight: 200,
          ...m.project,
        })
      }
    >
      make blank
    </button>
  ),
}));

const OLD = {
  maintexture: "/old/texture.png",
  outDir: "/old",
  outSuffix: "old",
  advanced: { ...defaultAdvanced, heightmap: "/old/heightmap.png" },
  mapinfo: {
    ...defaultMapinfoDraft,
    name: "Old Map",
    startRows: [{ x: "100", z: "200" }],
  },
  ground: defaultGroundDetail,
};

/**
 * Runs the debounced draft write. The timers are faked, so a busy machine
 * cannot make the test read the draft before it is written.
 */
const settle = () => act(() => vi.advanceTimersByTimeAsync(500));

/** The browser's Back button. */
function Back() {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate(-1)}>
      back
    </button>
  );
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  m.project = {};
});

describe("starting a new project after another map", () => {
  it("drops the old name, start positions and ground detail", async () => {
    m.draft = OLD;
    render(
      <MemoryRouter initialEntries={["/mapconv/compile"]}>
        <Link to="/">projects</Link>
        <Routes>
          <Route path="/" element={<ProjectsPage />} />
          <Route path="/mapconv/compile" element={<CompilePage />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("link", { name: "projects" }));
    fireEvent.click(screen.getByRole("button", { name: "make blank" }));
    await settle();
    expect(m.draft.outSuffix).toBe("Flat");
    expect(m.draft.mapinfo).toEqual(defaultMapinfoDraft);
    expect(m.draft.ground).toBeUndefined();
  });

  it("has Map info open alone, whatever the old one had open", async () => {
    m.draft = { ...OLD, openSections: ["terrain", "output"] };
    render(
      <MemoryRouter initialEntries={["/mapconv/compile"]}>
        <Link to="/">projects</Link>
        <Routes>
          <Route path="/" element={<ProjectsPage />} />
          <Route path="/mapconv/compile" element={<CompilePage />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("link", { name: "projects" }));
    fireEvent.click(screen.getByRole("button", { name: "make blank" }));
    await settle();
    expect(m.draft.openSections).toEqual(["mapinfo"]);
  });

  it("starts with the new project's name and description", async () => {
    m.draft = OLD;
    m.project = { mapinfo: { name: "Flat", description: "Old sand." } };
    render(
      <MemoryRouter initialEntries={["/"]}>
        <Routes>
          <Route path="/" element={<ProjectsPage />} />
          <Route path="/mapconv/compile" element={<CompilePage />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "make blank" }));
    await settle();
    expect(m.draft.mapinfo).toEqual({
      ...defaultMapinfoDraft,
      name: "Flat",
      description: "Old sand.",
    });
  });

  it("keeps the new map info when the page is left and reopened within the pause (#6237)", async () => {
    m.draft = OLD;
    render(
      <MemoryRouter initialEntries={["/mapconv/compile"]}>
        <Link to="/">projects</Link>
        <Back />
        <Routes>
          <Route path="/" element={<ProjectsPage />} />
          <Route path="/mapconv/compile" element={<CompilePage />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("link", { name: "projects" }));
    fireEvent.click(screen.getByRole("button", { name: "make blank" }));
    // Leave before the 400ms draft write.
    await act(() => vi.advanceTimersByTimeAsync(200));
    fireEvent.click(screen.getByRole("link", { name: "projects" }));
    expect(m.draft.mapinfo).toEqual(defaultMapinfoDraft);
    expect(m.draft.outSuffix).toBe("Flat");
    fireEvent.click(screen.getByRole("button", { name: "back" }));
    await settle();
    expect(m.draft.mapinfo).toEqual(defaultMapinfoDraft);
    expect(m.draft.ground).toBeUndefined();
    expect(m.draft.outSuffix).toBe("Flat");
  });
});
