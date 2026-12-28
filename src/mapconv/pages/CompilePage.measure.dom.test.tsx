// @vitest-environment happy-dom
/**
 * The Measure tool on the Compile page (issue #6071).
 */
import { memoryStorage, PersistentStoreProvider } from "@picoframe/frame";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

const m = vi.hoisted(() => ({
  compile: vi.fn(),
  pack: vi.fn(),
  list: vi.fn(),
  draft: {} as Record<string, unknown>,
  drag: null as null | {
    onMove: (team: number, pos: { x: number; z: number }) => void;
    draggable?: boolean;
  },
}));

vi.mock("./components/TestPlayButton", () => ({ TestPlayButton: () => null }));
vi.mock("../bindings", () => ({
  mcInspectProject: () => Promise.reject(new Error("not mocked")),
  mcReadMapinfoSettings: () => Promise.reject(new Error("not mocked")),
  mcProbe: async () => ({ available: true, compile: true, decompile: true }),
  mcReadMapinfo: async () => ({}),
  mcReadMapinfoForm: async () => ({ form: null }),
  mcReadSkybox: async () => ({ dataUrl: null }),
  mcSuggestSources: async () => ({}),
  mcCancel: async () => {},
  mcCompile: m.compile,
  mcInstallMap: async () => ({ installed: true }),
  mcOpenPath: async () => {},
  mcPackMap: m.pack,
  mcPackageList: m.list,
  mcReadTeams: async () => ({ teams: [] }),
  mcWriteMapinfo: async () => ({ path: "/m/mapinfo.lua", created: true }),
  mcReadMapDoc: async () => ({ text: null }),
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcWriteMapDoc: async () => {},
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
vi.mock("../drafts", () => ({
  useCompileDraft: () => [m.draft, () => {}],
}));
vi.mock("../sourceHeights", () => ({
  useSourceHeights: () => ({ heights: null, error: null }),
}));
vi.mock("../layers", () => ({
  useCompileLayers: () => [new Set<string>(), () => {}],
}));
vi.mock("../projects", () => ({
  useMapProjects: () => ({ projects: [], upsertProject: () => {} }),
}));
vi.mock("@/downloads/config", () => ({
  useWriteRoot: () => ({ path: "/spring/maps" }),
}));
// A level map of 1024 by 1024 elmos seen from straight above, one scene unit
// to the elmo, on a canvas 100 pixels square.
vi.mock("./components/MapPreview3D", async () => {
  const { useEffect, useRef } = await import("react");
  const THREE = await import("three");
  return {
    MapPreview3D: ({
      onScene,
      onGround,
    }: {
      onScene?: (handle: unknown) => void;
      onGround?: (groundAt: () => number) => void;
    }) => {
      const canvas = useRef<HTMLCanvasElement>(null);
      useEffect(() => {
        const dom = canvas.current as HTMLCanvasElement;
        dom.getBoundingClientRect = () =>
          ({ left: 0, top: 0, width: 100, height: 100 }) as DOMRect;
        const camera = new THREE.PerspectiveCamera(90, 1, 1, 5000);
        camera.position.set(0, 500, 0);
        camera.lookAt(0, 0, 0);
        camera.updateMatrixWorld();
        onScene?.({
          scene: new THREE.Scene(),
          camera,
          render: () => {},
          renderer: { domElement: dom, getSize: () => {} },
          scale: 1,
        });
        onGround?.(() => 0);
      }, []);
      return <canvas ref={canvas} data-testid="map" />;
    },
  };
});
vi.mock("./components/mapDetailTexture", () => ({
  useFolderDetailTexture: () => undefined,
  useFolderSplats: () => undefined,
}));
vi.mock("./components/PlayabilityPanel", () => ({
  CompiledPlayability: () => null,
  PlayabilityPanel: () => null,
}));
vi.mock("./components/AssetPreview", () => ({ AssetThumb: () => null }));
vi.mock("./components/PathField", async () => {
  const { useEffect } = await import("react");
  return {
    PathField: ({
      onInfo,
    }: {
      onInfo?: (info: { width: number; height: number }) => void;
    }) => {
      useEffect(() => onInfo?.({ width: 1024, height: 1024 }), []);
      return null;
    },
  };
});
vi.mock("./components/useStartPositionDrag", () => ({
  useStartPositionDrag: (opts: NonNullable<typeof m.drag>) => {
    m.drag = opts;
  },
}));
const READY = {
  maintexture: "/m/texture.png",
  // The field says how large the texture is.
  openSections: ["mapinfo", "texture", "output", "playability"],
  outDir: "/m",
  outSuffix: "m",
  advanced: { ...defaultAdvanced, heightmap: "/m/heightmap.png" },
  mapinfo: { startRows: [{ x: "100", z: "200" }] },
};

function setup(draft: Record<string, unknown> = READY) {
  m.draft = draft;
  render(
    <PersistentStoreProvider storage={memoryStorage()}>
      <MemoryRouter>
        <CompilePage />
      </MemoryRouter>
    </PersistentStoreProvider>,
  );
}

const click = (clientX: number, clientY: number) => {
  const map = screen.getByTestId("map");
  const at = { button: 0, clientX, clientY };
  fireEvent.pointerDown(map, at);
  fireEvent.pointerUp(map, at);
};

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  m.drag = null;
});

describe("the Measure tool", () => {
  it("shows the distance between two clicks, restarts on a third and clears on Escape", () => {
    setup();
    const panel = () => within(screen.getByRole("complementary"));
    fireEvent.click(screen.getByRole("button", { name: /^Measure$/ }));
    // A start marker's press is the tool's while it is on.
    expect(m.drag?.draggable).toBe(false);
    panel().getByText("Click the ground to set the first point.");
    // 500 up with a 90 degree view, a quarter of the canvas is 250 elmos.
    click(25, 50);
    panel().getByText("Click the ground to set the second point.");
    click(75, 50);
    panel().getByText("500 elmos");
    panel().getByText("0 elmos");
    panel().getByText("0°");
    click(50, 50);
    panel().getByText("Click the ground to set the second point.");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(
      screen
        .getByRole("button", { name: /^Select$/ })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(m.drag?.draggable).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /^Measure$/ }));
    panel().getByText("Click the ground to set the first point.");
  });
});
