// @vitest-environment happy-dom
/**
 * A compile keeps a new project as one project, so what was placed on it stays
 * on the page (issue #6146). The projects store and the map document are real,
 * over a stand-in for the settings and the files.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useEffect } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MapFeature } from "../mapDoc";
import type { MapProject } from "../projects";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  settings: {} as Record<string, unknown>,
  docs: {} as Record<string, string>,
  compiled: [] as (string | undefined)[],
  editing: null as null | { features: MapFeature[] },
}));

vi.mock("./components/TestPlayButton", () => ({ TestPlayButton: () => null }));
vi.mock("@picoframe/frame", async () => {
  const { useState } = await import("react");
  return {
    ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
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
  mcInspectProject: () => Promise.reject(new Error("not mocked")),
  mcPackageList: () => Promise.reject(new Error("not mocked")),
  mcReadMapinfoSettings: () => Promise.reject(new Error("not mocked")),
  mcProbe: async () => ({ available: true, compile: true, decompile: true }),
  mcReadMapinfo: async () => ({}),
  mcReadMapinfoForm: async () => ({ form: null }),
  mcReadSkybox: async () => ({ dataUrl: null }),
  mcSuggestSources: async () => ({}),
  mcCancel: async () => {},
  mcCompile: async ({ opts }: { opts: { features?: string } }) => {
    m.compiled.push(opts.features);
    return { smfPath: "/p/maps/m.smf", outSuffix: "m" };
  },
  mcWriteFeatures: async ({ folder }: { folder: string }) => ({
    path: `${folder}/coilbox-features.txt`,
  }),
  mcFileStamps: async ({ paths }: { paths: string[] }) => ({
    stamps: paths.map(() => "1"),
  }),
  mcInstallMap: async () => ({ installed: true }),
  mcOpenPath: async () => {},
  mcPackMap: async () => ({}),
  mcReadTeams: async () => ({ teams: [] }),
  mcWriteMapinfo: async () => ({}),
  mcReadMapDoc: async ({ folder }: { folder: string }) => ({
    text: m.docs[folder] ?? null,
  }),
  mcWriteMapDoc: async () => {},
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcImageInfo: async ({ path }: { path: string }) =>
    path.endsWith("/texture.png")
      ? { width: 1024, height: 1024 }
      : { width: 2, height: 2 },
  mcImageGrid: async ({ channel }: { channel: string }) => ({
    width: 2,
    height: 2,
    file: channel,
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
  useCompileFeatures: () => {
    return {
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
      readTypes: async () => new Map(),
      typesLoading: false,
      source: null,
    };
  },
}));
vi.mock("@/content/useGameUnits", () => ({
  useGameUnits: () => ({ units: [] }),
}));
vi.mock("../drafts", () => ({
  useCompileDraft: () => [m.draft, () => {}],
}));
vi.mock("../metalGrid", async (importOriginal) => ({
  ...(await importOriginal<object>()),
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
  useFeatureEditing: (opts: { features: MapFeature[] }) => {
    m.editing = opts;
  },
}));
vi.mock("./components/useScatterBrush", () => ({
  useScatterBrush: () => {},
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
vi.mock("./components/PathField", () => ({
  PathField: ({
    label,
    value,
    onChange,
    onInfo,
  }: {
    label: string;
    value: string;
    onChange: (path: string) => void;
    onInfo?: (info: { width: number; height: number }) => void;
  }) => {
    // The page learns the map's size from the texture it decodes.
    // biome-ignore lint/correctness/useExhaustiveDependencies: once on mount
    useEffect(() => onInfo?.({ width: 1024, height: 1024 }), []);
    return (
      <input
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  },
}));
vi.mock("./components/useStartPositionDrag", () => ({
  useStartPositionDrag: () => {},
}));

const rock: MapFeature = { name: "rock", x: 100, z: 200, rot: 0 };
const PLACED = JSON.stringify({ features: [rock] });

/** As New project saves it. */
const started: MapProject = {
  id: "/p",
  name: "m",
  folderPath: "/p",
  outDir: "/p/maps",
  kind: "compile",
  compileOpts: {
    maintexture: "/p/texture.png",
    outSuffix: "m",
    noclamp: false,
    smooth: false,
  },
  createdAt: "2026-01-01T00:00:00.000Z",
  lastUsedAt: "2026-01-01T00:00:00.000Z",
};

/** What a compile used to add beside it. */
const duplicate: MapProject = {
  id: "/p/maps",
  name: "m",
  folderPath: "/p/maps",
  kind: "compile",
  compileOpts: {
    maintexture: "/p/texture.png",
    outSuffix: "m",
    noclamp: true,
    smooth: false,
  },
  createdAt: "2026-01-02T00:00:00.000Z",
  lastUsedAt: "2026-01-02T00:00:00.000Z",
};

const projects = () => m.settings["mapconv.projects"] as MapProject[];

function open(saved: MapProject[], docs: Record<string, string>) {
  m.settings["mapconv.projects"] = saved;
  m.docs = docs;
  m.draft = {
    maintexture: "/p/texture.png",
    // The field says how large the texture is.
    openSections: ["mapinfo", "texture", "output", "playability"],
    outDir: "/p/maps",
    outSuffix: "m",
    advanced: { ...defaultAdvanced, heightmap: "/p/heightmap.png" },
    mapinfo: { startRows: [] },
  };
  render(
    <MemoryRouter>
      <CompilePage />
    </MemoryRouter>,
  );
}

async function compile() {
  const done = m.compiled.length + 1;
  const button = () =>
    screen.getByRole("button", { name: /^Compile$/ }) as HTMLButtonElement;
  await waitFor(() => expect(button().disabled).toBe(false));
  fireEvent.click(button());
  await waitFor(() => expect(m.compiled).toHaveLength(done));
  await waitFor(() => expect(button().disabled).toBe(false));
}

afterEach(() => {
  cleanup();
  m.settings = {};
  m.compiled = [];
  m.editing = null;
});

describe("compiling a new project", () => {
  it("keeps one project and what was placed on it", async () => {
    open([started], { "/p": PLACED });
    await waitFor(() => expect(m.editing?.features).toEqual([rock]));
    await compile();
    expect(projects().map((p) => [p.folderPath, p.outDir])).toEqual([
      ["/p", "/p/maps"],
    ]);
    expect(projects()[0].compiledPicture).toBe("/p/maps/m.jpg");
    expect(m.editing?.features).toEqual([rock]);
    await compile();
    expect(m.compiled).toEqual([
      "/p/coilbox-features.txt",
      "/p/coilbox-features.txt",
    ]);
  });
});

describe("a project an earlier compile duplicated", () => {
  it("is made one again, with what was placed and the last options", async () => {
    open([duplicate, started], { "/p": PLACED });
    await waitFor(() => expect(projects()).toHaveLength(1));
    expect(projects()[0]).toMatchObject({
      folderPath: "/p",
      outDir: "/p/maps",
      compileOpts: duplicate.compileOpts,
      lastUsedAt: duplicate.lastUsedAt,
    });
    await waitFor(() => expect(m.editing?.features).toEqual([rock]));
  });

  it("is left alone when the output folder has things placed in it", async () => {
    const later = JSON.stringify({ features: [{ ...rock, x: 300 }] });
    open([duplicate, started], { "/p": PLACED, "/p/maps": later });
    await waitFor(() => expect(m.editing?.features[0]?.x).toBe(300));
    await compile();
    expect(projects().map((p) => p.folderPath)).toEqual(["/p/maps", "/p"]);
    expect(m.editing?.features[0]?.x).toBe(300);
  });
});
