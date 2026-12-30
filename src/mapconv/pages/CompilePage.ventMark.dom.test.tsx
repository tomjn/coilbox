// @vitest-environment happy-dom
/**
 * The vent mark (issue #6087): the Features tool's field is kept in the
 * project, the 3D view draws the picture at each geothermal vent and Compile is
 * given it to stamp. The stamping is tested in Rust.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import type { Object3D, Scene } from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";
import { VENT_MARK_ROOT_NAME } from "./components/ventMarkLayer";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  settings: {} as Record<string, unknown>,
  docText: null as string | null,
  saved: [] as string[],
  compiled: [] as { ventMark?: unknown }[],
  read: [] as string[],
  stamped: [] as string[][],
  size: 64,
  reads: 0,
  scene: null as Scene | null,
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
  mcReadVentMark: async ({
    path,
    folder,
  }: {
    path: string;
    folder?: string;
  }) => {
    m.read.push(folder ? `${folder}|${path}` : path);
    return {
      width: m.size,
      height: m.size,
      previewWidth: 1,
      previewHeight: 1,
      rgba: btoa("\x00\x00\x00\x00"),
    };
  },
  mcProbe: async () => ({ available: true, compile: true, decompile: true }),
  mcReadMapinfo: async () => ({}),
  mcReadMapinfoForm: async () => ({ form: null }),
  mcReadSkybox: async () => ({ dataUrl: null }),
  mcSuggestSources: async () => ({}),
  mcCancel: async () => {},
  mcCompile: async (args: { ventMark?: unknown }) => {
    m.compiled.push(args);
    return { smfPath: "/m/m.smf", outSuffix: "m" };
  },
  mcWriteFeatures: async () => ({ path: "/m/coilbox-features.txt" }),
  mcFileStamps: async ({ paths }: { paths: string[] }) => ({
    ...(m.stamped.push(paths) && {}),
    stamps: paths.map(() => "1"),
  }),
  mcRemoveFeaturePlacer: async () => ({
    written: [],
    removed: [],
    kept: null,
  }),
  mcInstallMap: async () => ({ installed: true }),
  mcOpenPath: async () => {},
  mcPackMap: async () => ({}),
  mcReadTeams: async () => ({ teams: [] }),
  mcWriteMapinfo: async () => ({}),
  mcReadMapDoc: async () => {
    m.reads += 1;
    return { text: m.docText };
  },
  mcWriteMapDoc: async ({ text }: { text: string }) => {
    m.saved.push(text);
  },
  mcReadMetalLayout: async () => ({ spots: [] }),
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
    readTypes: async () => new Map(),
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
// Stands on a flat terrain of 8 by 8 cells, one scene unit to the elmo.
vi.mock("./components/MapPreview3D", async () => {
  const { useEffect } = await import("react");
  const THREE = await import("three");
  return {
    MapPreview3D: ({ onScene }: { onScene?: (handle: unknown) => void }) => {
      // biome-ignore lint/correctness/useExhaustiveDependencies: once
      useEffect(() => {
        const geometry = new THREE.PlaneGeometry(1024, 1024, 8, 8);
        geometry.rotateX(-Math.PI / 2);
        m.scene = new THREE.Scene();
        onScene?.({
          scene: m.scene,
          render: () => {},
          renderer: { getSize: () => {} },
          scale: 1,
          planeWidth: 1024,
          planeDepth: 1024,
          terrain: new THREE.Mesh(geometry, new THREE.MeshStandardMaterial()),
        });
      }, []);
      return null;
    },
  };
});
vi.mock("./components/useSymmetryLayer", () => ({
  useSymmetryLayer: () => {},
}));
vi.mock("./components/useMetalLayer", () => ({ useMetalLayer: () => null }));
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
vi.mock("../imageCache", () => ({
  getImageInfo: async () => ({ width: 1024, height: 1024, thumb: "" }),
  invalidateImage: () => {},
}));
vi.mock("./components/AssetPreview", () => ({ AssetThumb: () => null }));
// Browse is a native dialog, so the stand-in picks a set path. The texture's
// field reports its size, as the real one does from its thumbnail.
vi.mock("./components/PathField", async () => {
  const { useEffect } = await import("react");
  return {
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
      // biome-ignore lint/correctness/useExhaustiveDependencies: once a value
      useEffect(() => {
        if (value) onInfo?.({ width: 1024, height: 1024 });
      }, [value]);
      return (
        <>
          <input aria-label={label} value={value} readOnly />
          <button type="button" onClick={() => onChange("/m/vent.png")}>
            Pick {label}
          </button>
          <button type="button" onClick={() => onChange("")}>
            Clear {label}
          </button>
        </>
      );
    },
  };
});
vi.mock("./components/useStartPositionDrag", () => ({
  useStartPositionDrag: () => {},
}));

const READY = {
  maintexture: "/m/texture.png",
  // The field says how large the texture is.
  openSections: ["mapinfo", "texture", "output", "playability"],
  outDir: "/m",
  outSuffix: "m",
  advanced: {
    ...defaultAdvanced,
    heightmap: "/m/heightmap.png",
    features: "/m/own-features.txt",
  },
  mapinfo: { startRows: [] },
};

const vent = (x: number, z: number) => ({ name: "GeoVent", x, z, rot: 0 });
const features = [
  vent(200, 300),
  { name: "geovent", x: 700, z: 800, rot: 0 },
  { name: "rock", x: 500, z: 500, rot: 0 },
];

async function setup(doc: object) {
  m.draft = {
    maintexture: "/m/texture.png",
    // The field says how large the texture is.
    openSections: ["mapinfo", "texture", "output", "playability"],
    outDir: "/m",
    outSuffix: "m",
    advanced: { ...defaultAdvanced, heightmap: "/m/heightmap.png" },
    mapinfo: { startRows: [] },
  };
  m.docText = JSON.stringify(doc);
  render(
    <MemoryRouter>
      <CompilePage />
    </MemoryRouter>,
  );
  await waitFor(() => expect(m.reads).toBeGreaterThan(0));
  await act(async () => {});
  // The texture's field, which gives the map its size.
  fireEvent.click(screen.getByRole("heading", { name: /^Source maps$/ }));
  const tool = screen
    .getAllByRole("button", { name: /^Features$/ })
    .find((b) => b.closest("[data-slot=button-group]")) as HTMLButtonElement;
  fireEvent.click(tool);
}

const panel = () => within(screen.getByRole("complementary"));
const patches = (): Object3D[] =>
  m.scene?.getObjectByName(VENT_MARK_ROOT_NAME)?.children ?? [];
const lastSaved = () => JSON.parse(m.saved[m.saved.length - 1]);
const press = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));

afterEach(() => {
  cleanup();
  m.settings = {};
  m.saved = [];
  m.compiled = [];
  m.read = [];
  m.stamped = [];
  m.size = 64;
  m.reads = 0;
  m.scene = null;
});

describe("the Vent mark field", () => {
  it("starts empty and draws and stamps nothing", async () => {
    await setup({ features });
    expect(patches()).toEqual([]);
    press(/^Compile$/);
    await waitFor(() => expect(m.compiled).toHaveLength(1));
    expect(m.compiled[0].ventMark).toBeUndefined();
    expect(m.read).toEqual([]);
  });

  it("is saved, draws a patch at each vent and is stamped on Compile", async () => {
    await setup({ features });
    press("Pick Vent mark");
    await waitFor(() => expect(patches()).toHaveLength(2));
    await waitFor(() => expect(lastSaved().ventMark).toBe("/m/vent.png"));
    press(/^Compile$/);
    await waitFor(() => expect(m.compiled).toHaveLength(1));
    expect(m.compiled[0].ventMark).toEqual({
      folder: "/m",
      picture: "/m/vent.png",
      vents: [
        { x: 200, z: 300 },
        { x: 700, z: 800 },
      ],
      marks: [],
    });
  });

  it("is taken back by clearing it or by undo", async () => {
    await setup({ features });
    press("Pick Vent mark");
    await waitFor(() => expect(patches()).toHaveLength(2));
    press("Clear Vent mark");
    await waitFor(() => expect(patches()).toEqual([]));
    await waitFor(() => expect("ventMark" in lastSaved()).toBe(false));
    press(/^Undo$/);
    await waitFor(() => expect(patches()).toHaveLength(2));
  });

  it("warns about a picture whose sides add to more than 1000 pixels", async () => {
    m.size = 501;
    await setup({ features, ventMark: "/m/vent.png" });
    expect(await panel().findByText(/501 by 501 pixels/)).toBeTruthy();
  });

  it("does not warn at 1000", async () => {
    m.size = 500;
    await setup({ features, ventMark: "/m/vent.png" });
    await waitFor(() => expect(patches()).toHaveLength(2));
    expect(panel().queryByText(/by 500 pixels/)).toBeNull();
  });
});

describe("the marks that spots and vents carry", () => {
  const doc = {
    metalSpots: [
      { x: 100, z: 100, metal: 2, marks: [{ picture: "ore", x: 3, z: -2 }] },
      { x: 400, z: 400, metal: 2 },
    ],
    features: [
      { ...vent(200, 300), marks: [{ picture: "vent", x: 0, z: 15 }] },
      vent(700, 800),
    ],
    // The spots' metal is not what is compiled here.
    outputs: { metalImage: false },
    ventMark: "/m/vent.png",
    markPictures: { ore: "marks/ore.png", vent: "marks/vent.png" },
  };

  it("are drawn and stamped, and only the plain vent takes the vent mark", async () => {
    await setup(doc);
    await waitFor(() => expect(patches()).toHaveLength(3));
    expect([...m.read].sort()).toEqual([
      "/m/vent.png",
      "/m|marks/ore.png",
      "/m|marks/vent.png",
    ]);
    press(/^Compile$/);
    await waitFor(() => expect(m.compiled).toHaveLength(1));
    expect(m.compiled[0].ventMark).toEqual({
      folder: "/m",
      picture: "/m/vent.png",
      vents: [{ x: 700, z: 800 }],
      marks: [
        { picture: "marks/ore.png", x: 103, z: 98 },
        { picture: "marks/vent.png", x: 200, z: 315 },
      ],
    });
    // A repainted picture is compiled again.
    expect(m.stamped.flat()).toContain("/m/marks/ore.png");
  });

  it("are stamped with no vent mark picked", async () => {
    await setup({ ...doc, ventMark: undefined });
    press(/^Compile$/);
    await waitFor(() => expect(m.compiled).toHaveLength(1));
    expect(m.compiled[0].ventMark).toMatchObject({ vents: [] });
  });
});
