// @vitest-environment happy-dom
/**
 * The Compile page's Ground detail section (#6089): a change reaches the 3D
 * view without a write, and the choices come back from the draft.
 */
import {
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultGroundDetail } from "../groundDetail";
import type { PlacedTile } from "../mapDoc";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";
import type { MapSplats } from "./components/mapDetailTexture";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  settings: {} as Record<string, unknown>,
  splats: undefined as unknown,
  writes: 0,
  written: [] as { tiles?: unknown }[],
  tiles: undefined as PlacedTile[] | undefined,
  /** The project's own copy of the tile the tests place. */
  set: {
    id: "demo",
    set: {
      ...{ id: "demo", name: "Demo" },
      tiles: [
        {
          ...{ id: "hill", name: "hill-01", world: "Demo" },
          ...{ sizeX: 128, sizeZ: 128, baseHeight: 10, lowest: 0, highest: 20 },
          ...{ features: [], source: "", licence: "" },
        },
      ],
    },
    damaged: {},
  },
}));

vi.mock("./components/MapPreview3D", () => ({
  MapPreview3D: ({ splats }: { splats: unknown }) => {
    m.splats = splats;
    return null;
  },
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
    width: path.endsWith("/texture.png") ? 512 : 65,
    height: path.endsWith("/texture.png") ? 512 : 65,
    thumb: `data:${path}`,
  }),
  mcHeightField: async () => {
    throw new Error("no backend");
  },
  mcCompile: async () => ({ smfPath: "/m/m.smf", outSuffix: "m" }),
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
  mcCleanPatches: async () => ({ removed: [] }),
  mcProjectTiles: async () => ({ sets: [m.set] }),
  mcListTileSets: async () => ({ sets: [] }),
  mcFileStamps: async ({ paths }: { paths: string[] }) => ({
    stamps: paths.map(() => "1"),
  }),
  mcWriteTileHeights: async () => ({
    path: "/m/coilbox-tiles-view.png",
    minHeight: 0,
    maxHeight: 100,
  }),
  mcWriteSplats: async (args: { tiles?: unknown }) => {
    m.written.push(args);
    m.writes += 1;
    return { files: [], mapinfoChanged: true };
  },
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
  return { useCompileDraft: () => useState(m.draft) };
});
vi.mock("../useMapDoc", async () => {
  const real =
    await vi.importActual<typeof import("../useMapDoc")>("../useMapDoc");
  return {
    useMapDoc: (folder: string | undefined) => {
      const held = real.useMapDoc(folder);
      return m.tiles ? { ...held, doc: { ...held.doc, tiles: m.tiles } } : held;
    },
  };
});
vi.mock("../tilePictures", async (original) => ({
  ...(await original<object>()),
  tilePicture: async () => "data:,",
  tileEdges: async () => null,
  tileView: async () => ({
    image: {},
    relief: {
      ...{ words: new Uint16Array(17 * 17), columns: 17 },
      ...{ lowest: 0, highest: 1 },
    },
  }),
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

const DRAFT = {
  maintexture: "/m/texture.png",
  // The field says how large the texture is.
  openSections: ["mapinfo", "texture", "output", "playability"],
  outDir: "/m",
  outSuffix: "m",
  advanced: { ...defaultAdvanced, heightmap: "/m/heightmap.png" },
  mapinfo: { startRows: [] },
};

function setup(draft: Record<string, unknown> = DRAFT) {
  m.draft = draft;
  render(
    <MemoryRouter>
      <CompilePage />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("button", { name: /^Ground detail/ }));
}

const red = () => within(screen.getByRole("group", { name: "Red channel" }));
const tileSize = () => red().getByLabelText(/^Tile size/) as HTMLInputElement;
const scales = () =>
  (m.splats as MapSplats | undefined)?.normals?.distribution.texScales;

// The longest wait here took 0.11 seconds on a free machine and 4.5 at macOS's background
// priority, where the slowest of the Compile page's tests took 5.3. Testing Library gives
// up after 1. This is what the page's other tests use.
configure({ asyncUtilTimeout: 15_000 });

afterEach(() => {
  cleanup();
  m.settings = {};
  m.splats = undefined;
  m.writes = 0;
  m.written = [];
  m.tiles = undefined;
});

describe("the Ground detail section on the Compile page", () => {
  it("writes itself after a new generated map's first compile only", async () => {
    setup({ ...DRAFT, groundAfterCompile: "/m" });
    const compile = () =>
      screen.getByRole("button", { name: "Compile" }) as HTMLButtonElement;
    await waitFor(() =>
      expect(compile().getAttribute("aria-disabled")).toBeNull(),
    );
    fireEvent.click(compile());
    await waitFor(() => expect(m.writes).toBe(1));
    await waitFor(() =>
      expect(compile().getAttribute("aria-disabled")).toBeNull(),
    );
    fireEvent.click(compile());
    await waitFor(() =>
      expect(compile().getAttribute("aria-disabled")).toBeNull(),
    );
    expect(m.writes).toBe(1);
  });

  it("shows a tile size in the view as it changes, writing nothing", async () => {
    setup();
    expect(tileSize().value).toBe("100");
    expect(m.splats).toBeUndefined();
    fireEvent.change(tileSize(), { target: { value: "50" } });
    await waitFor(() => expect(scales()).toEqual([0.02, 0.01, 0.01, 0.01]));
    fireEvent.change(tileSize(), { target: { value: "200" } });
    await waitFor(() => expect(scales()?.[0]).toBe(0.005));
    expect(m.writes).toBe(0);
  });

  it("restores the choices from the draft", async () => {
    const [first, ...rest] = defaultGroundDetail.layers;
    setup({
      ...DRAFT,
      ground: {
        layers: [{ ...first, tileSize: "250", strength: "0.5" }, ...rest],
        closeUp: "",
      },
    });
    expect(tileSize().value).toBe("250");
    await waitFor(() => expect(scales()?.[0]).toBe(0.004));
    expect((m.splats as MapSplats).normals?.distribution.texMults).toEqual([
      0.5, 1, 1, 1,
    ]);
  });

  it("shows the author's distribution and normal map in place of its own", async () => {
    setup({
      ...DRAFT,
      ground: {
        ...defaultGroundDetail,
        distribution: { file: "/m/dist.png", shrink: "half" },
        detailNormals: { file: "/m/stripes.png", shrink: "full" },
      },
    });
    await waitFor(() =>
      expect((m.splats as MapSplats | undefined)?.detailNormalSrc).toBe(
        "data:/m/stripes.png",
      ),
    );
    expect((m.splats as MapSplats).normals?.distribution.src).toBe(
      "data:/m/dist.png",
    );
    expect(m.writes).toBe(0);
  });

  const tile = { id: "t1", set: "demo", tile: "hill", z: 0, height: 2 };
  const own = {
    ...defaultGroundDetail,
    distribution: { file: "/m/dist.png", shrink: "half" },
  };

  async function compileThenWrite(draft: Record<string, unknown>) {
    const page = () => (
      <MemoryRouter>
        <CompilePage />
      </MemoryRouter>
    );
    m.draft = draft;
    const { rerender } = render(page());
    const compile = screen.getByRole("button", {
      name: "Compile",
    }) as HTMLButtonElement;
    await waitFor(() =>
      expect(compile.getAttribute("aria-disabled")).toBeNull(),
    );
    fireEvent.click(compile);
    // The first write follows the compile by itself.
    await waitFor(() => expect(m.writes).toBe(1));
    await waitFor(() =>
      expect(compile.getAttribute("aria-disabled")).toBeNull(),
    );
    return async (moved?: PlacedTile[]) => {
      if (moved) m.tiles = moved;
      rerender(page());
      fireEvent.click(screen.getByRole("button", { name: "Write" }));
      fireEvent.click(
        await screen.findByRole("button", { name: "Write ground detail" }),
      );
      await waitFor(() => expect(m.writes).toBe(2));
    };
  }

  it("writes for the tiles of the compile, also after one has moved", async () => {
    m.tiles = [{ ...tile, x: 128 }];
    const write = await compileThenWrite({
      ...DRAFT,
      groundAfterCompile: "/m",
    });
    const compiled = { folder: "/m", tiles: m.tiles, blend: 32 };
    expect(m.written[0].tiles).toEqual(compiled);
    await write([{ ...tile, x: 256 }]);
    expect(m.written[1].tiles).toEqual(compiled);
  });

  it.each([
    ["no tiles", undefined, undefined],
    ["a distribution of the author's", [{ ...tile, x: 128 }], own],
  ])("sends no tiles with %s", async (_, tiles, ground) => {
    m.tiles = tiles;
    await compileThenWrite({ ...DRAFT, groundAfterCompile: "/m", ground });
    expect(m.written[0].tiles).toBeUndefined();
  });
});
