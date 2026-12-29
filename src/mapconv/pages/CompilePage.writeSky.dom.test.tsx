// @vitest-environment happy-dom
/**
 * The Compile page offers Write sky unless the map has a sky picture of its own
 * (issue #6521).
 */
import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  settings: {} as Record<string, unknown>,
  skyBox: undefined as string | undefined,
  /** The Other settings that each write of mapinfo.lua was given. */
  written: [] as { path: string[]; value: unknown }[][],
  skies: 0,
}));

vi.mock("./components/MapPreview3D", () => ({ MapPreview3D: () => null }));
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
  // Only the output folder's mapinfo.lua names the sky.
  mcReadMapinfo: async ({ path }: { path: string }) => ({
    skyBox: path === "/out" ? m.skyBox : undefined,
  }),
  mcReadMapinfoForm: async () => ({ form: null }),
  mcReadSkybox: async () => ({ dataUrl: null }),
  mcSuggestSources: async () => ({}),
  mcCancel: async () => {},
  mcImageInfo: async () => ({ width: 512, height: 512 }),
  mcHeightField: async () => {
    throw new Error("no backend");
  },
  mcCompile: async () => ({ smfPath: "/out/maps/m.smf", outSuffix: "m" }),
  mcInstallMap: async () => ({ installed: true }),
  mcOpenPath: async () => {},
  mcPackMap: async () => ({}),
  mcReadTeams: async () => ({ teams: [] }),
  mcWriteMapinfo: async ({ opts }: { opts: { other: never[] } }) => {
    m.written.push(opts.other);
    return {};
  },
  mcWriteSkybox: async () => {
    m.skies += 1;
    return { path: "/out/maps/generated_sky.dds" };
  },
  mcReadMapDoc: async () => ({ text: null }),
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcWriteMapDoc: async () => {},
}));
vi.mock("../skyPanorama", async (original) => ({
  ...(await original<object>()),
  panoramaJpeg: async () => new Uint8Array([1]),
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
  outDir: "/out",
  outSuffix: "m",
  advanced: { ...defaultAdvanced, heightmap: "/m/heightmap.png" },
  mapinfo: { startRows: [] },
};

// The longest wait here took 0.10 seconds on a free machine and 5.3 at macOS's background
// priority, where the slowest of the Compile page's tests took 5.3. Testing Library gives
// up after 1. This is what the page's other tests use.
configure({ asyncUtilTimeout: 15_000 });

afterEach(() => {
  cleanup();
  m.settings = {};
  m.written = [];
  m.skies = 0;
});

/** Compiles the map and opens the menu of files to write. */
async function writeMenu(skyBox?: string, draft: object = DRAFT) {
  m.draft = { ...draft };
  m.skyBox = skyBox;
  render(
    <MemoryRouter>
      <CompilePage />
    </MemoryRouter>,
  );
  const compile = screen.getByRole("button", { name: "Compile" });
  await waitFor(() => expect(compile.getAttribute("aria-disabled")).toBeNull());
  fireEvent.click(compile);
  fireEvent.click(await screen.findByRole("button", { name: /^Write$/ }));
  await screen.findByRole("button", { name: "Write mapinfo.lua" });
  // Lets the read of the sky's name finish.
  await act(async () => {});
}

const writeSky = () => screen.queryByRole("button", { name: "Write sky" });

describe("the Write sky button", () => {
  it.each([undefined, "generated_sky.dds", "skybox.jpg"])(
    "is there when the map's sky is %s",
    async (skyBox) => {
      await writeMenu(skyBox);
      expect(writeSky()).toBeTruthy();
    },
  );

  it("is not there when the map has a sky picture of its own", async () => {
    await writeMenu("spacey.dds");
    expect(writeSky()).toBeNull();
  });

  const row = (raw: string | null) => ({
    ...DRAFT,
    mapinfo: {
      startRows: [],
      other: [{ path: ["atmosphere", "skyBox"], kind: "text", raw }],
    },
  });

  it("is not there when a look brings a picture that no file names yet", async () => {
    await writeMenu(undefined, row("metal_space.dds"));
    expect(writeSky()).toBeNull();
  });

  it("is there when a look takes out the picture that the file names", async () => {
    await writeMenu("metal_space.dds", row(null));
    expect(writeSky()).toBeTruthy();
  });

  it("makes a sky that stays when mapinfo.lua is written again", async () => {
    // As a Look and a World have it, to take out the picture of another.
    const other = [
      { path: ["atmosphere", "skyBox"], kind: "text", raw: null },
      { path: ["water", "numTiles"], kind: "number", raw: "4" },
    ];
    await writeMenu(undefined, { ...DRAFT, mapinfo: { startRows: [], other } });
    const kept = { path: ["water", "numTiles"], value: 4 };
    const gone = { path: ["atmosphere", "skyBox"], value: null };
    fireEvent.click(screen.getByRole("button", { name: "Write sky" }));
    await waitFor(() => expect(m.written).toEqual([[gone, kept]]));
    await waitFor(() => expect(m.skies).toBe(1));

    fireEvent.click(screen.getByRole("button", { name: /^Write$/ }));
    const again = await screen.findByRole("button", {
      name: "Write mapinfo.lua",
    });
    await waitFor(() => expect(again.hasAttribute("disabled")).toBe(false));
    fireEvent.click(again);
    await waitFor(() => expect(m.written).toEqual([[gone, kept], [kept]]));
  });
});
