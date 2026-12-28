// @vitest-environment happy-dom
/**
 * The Water toggle on the Compile page's 3D view (issue #6124): on by default,
 * saved as the author leaves it, and not moved by Min height.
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
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  settings: {} as Record<string, unknown>,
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
  mcImageInfo: async () => ({ width: 512, height: 512 }),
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
}));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage = () => {};
  },
  invoke: async () => {
    throw new Error("no backend");
  },
}));
// The preview shows its switches once the scene is built. There is no WebGL
// here, so the build runs against a stand-in renderer, and again when what it
// reads changes, as the map's size arrives after the first render.
vi.mock("@/lib/useCanvas3D", async () => {
  const { useLayoutEffect } = await import("react");
  const { WebGLCoordinateSystem } = await import("three");
  return {
    useCanvas3D: (
      hostRef: { current: HTMLElement | null },
      build: (canvas: unknown) => { dispose(): void } | undefined,
      deps: unknown[],
    ) => {
      useLayoutEffect(() => {
        const host = hostRef.current;
        if (!host) return;
        const domElement = document.createElement("canvas");
        const renderer = new Proxy(
          {
            domElement,
            coordinateSystem: WebGLCoordinateSystem,
            extensions: { has: () => false },
            capabilities: { maxTextureSize: 4096 },
          } as Record<string | symbol, unknown>,
          {
            get: (target, key) => (key in target ? target[key] : () => {}),
            set: () => true,
          },
        );
        const scene = build({
          renderer,
          host,
          render: () => {},
          resize: () => {},
        });
        return () => scene?.dispose();
      }, deps);
    },
  };
});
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
  outDir: "/m",
  outSuffix: "m",
  advanced: { ...defaultAdvanced, heightmap: "/m/heightmap.png" },
  mapinfo: { startRows: [] },
};

function setup() {
  m.draft = DRAFT;
  render(
    <MemoryRouter>
      <CompilePage />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("button", { name: /^Terrain(?! types)/ }));
}

const water = () => screen.getByRole("checkbox", { name: "Water" });
const checked = () => water().getAttribute("aria-checked");
const minHeight = (value: string) => {
  const field = screen.getByLabelText(/Min height/, { selector: "input" });
  fireEvent.change(field, { target: { value } });
  fireEvent.blur(field);
  expect((field as HTMLInputElement).value).toBe(value);
};

afterEach(() => {
  cleanup();
  m.settings = {};
});

describe("the Water toggle on the Compile page", () => {
  it("starts on with a blank Min height, and Min height leaves it on", async () => {
    setup();
    await waitFor(() => expect(checked()).toBe("true"));
    minHeight("50");
    expect(checked()).toBe("true");
  });

  it("is saved when turned off, and stays off", async () => {
    setup();
    await waitFor(() => expect(checked()).toBe("true"));
    fireEvent.click(water());
    expect(m.settings["mapconv.compile.water"]).toBe(false);
    minHeight("-50");
    expect(checked()).toBe("false");
    cleanup();
    setup();
    await waitFor(() => expect(checked()).toBe("false"));
  });
});
