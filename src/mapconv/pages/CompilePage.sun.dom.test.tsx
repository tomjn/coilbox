// @vitest-environment happy-dom
/**
 * The Sun tool on the Compile page (issue #6073).
 */
import { memoryStorage, PersistentStoreProvider } from "@picoframe/frame";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  writes: [] as string[],
  light: null as null | { position: { x: number; y: number; z: number } },
  controls: { enableRotate: true, enabled: true },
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
  mcCompile: async () => {},
  mcInstallMap: async () => ({ installed: true }),
  mcOpenPath: async () => {},
  mcPackMap: async () => {},
  mcPackageList: async () => ({ files: [] }),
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
// The draft is saved a moment after each change, so what is saved once the
// timers have run says how often the sun was written.
vi.mock("../drafts", () => ({
  useCompileDraft: () => [
    m.draft,
    (next: { mapinfo?: { sunDir: string[] } }) => {
      const sun = next.mapinfo?.sunDir.join();
      if (sun !== undefined && sun !== (m.writes.at(-1) ?? ",,")) {
        m.writes.push(sun);
      }
    },
  ],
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
vi.mock("./components/MapPreview3D", async () => {
  const { useEffect, useRef } = await import("react");
  const THREE = await import("three");
  return {
    MapPreview3D: ({ onScene }: { onScene?: (handle: unknown) => void }) => {
      const canvas = useRef<HTMLCanvasElement>(null);
      useEffect(() => {
        const sun = new THREE.DirectionalLight();
        m.light = sun;
        onScene?.({
          scene: new THREE.Scene(),
          camera: new THREE.PerspectiveCamera(),
          controls: m.controls,
          render: () => {},
          renderer: { domElement: canvas.current, getSize: () => {} },
          scale: 1,
          sun,
        });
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

/** Let the page save its draft. */
const settle = () => act(() => void vi.runAllTimers());

function setup() {
  vi.useFakeTimers();
  m.draft = {
    maintexture: "/m/texture.png",
    // The field says how large the texture is.
    openSections: ["mapinfo", "texture", "output", "playability"],
    outDir: "/m",
    outSuffix: "m",
    advanced: { ...defaultAdvanced, heightmap: "/m/heightmap.png" },
    // Due east, 45 degrees up.
    mapinfo: { sunDir: ["1", "1", "0"] },
  };
  m.writes = ["1,1,0"];
  render(
    <PersistentStoreProvider storage={memoryStorage()}>
      <MemoryRouter>
        <CompilePage />
      </MemoryRouter>
    </PersistentStoreProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: /^Sun$/ }));
}

const panel = () => within(screen.getByRole("complementary"));
const field = (name: RegExp) =>
  panel().getByRole("textbox", { name }) as HTMLInputElement;

/** A drag on the map, in pixels, at two pixels to the degree. */
function drag(dx: number, dy: number) {
  const map = screen.getByTestId("map");
  const at = (x: number, y: number) => ({
    button: 0,
    pointerId: 1,
    clientX: x,
    clientY: y,
  });
  fireEvent.pointerDown(map, at(500, 500));
  fireEvent.pointerMove(map, at(500 + dx / 2, 500 + dy / 2));
  settle();
  fireEvent.pointerMove(map, at(500 + dx, 500 + dy));
  settle();
  return () => {
    fireEvent.pointerUp(map, at(500 + dx, 500 + dy));
    settle();
  };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  m.light = null;
  m.controls.enableRotate = true;
});

describe("the Sun tool", () => {
  it("moves the light during a drag and writes sunDir once, on release", () => {
    setup();
    expect(m.controls.enableRotate).toBe(false);
    expect(field(/Direction/).value).toBe("90");
    expect(field(/Height/).value).toBe("45");
    // 180 pixels right is 90 degrees round, and 90 down is 45 lower.
    const release = drag(180, 90);
    // From above, the left button moves the map.
    expect(m.controls.enabled).toBe(false);
    expect(m.writes).toEqual(["1,1,0"]);
    expect(m.light?.position.z).toBeCloseTo(100);
    expect(m.light?.position.y).toBeCloseTo(0);
    release();
    expect(m.controls.enabled).toBe(true);
    expect(m.writes).toEqual(["1,1,0", "0,0,1"]);
    expect(field(/Direction/).value).toBe("180");
    expect(field(/Height/).value).toBe("0");
  });

  it("writes typed degrees, and keeps the direction of a sun overhead", () => {
    setup();
    const type = (name: RegExp, value: string) => {
      fireEvent.change(field(name), { target: { value } });
      fireEvent.keyDown(field(name), { key: "Enter" });
      settle();
    };
    type(/Height/, "90");
    expect(m.writes.at(-1)).toBe("0,1,0");
    expect(field(/Direction/).value).toBe("90");
    type(/Direction/, "270");
    type(/Height/, "0");
    expect(m.writes.at(-1)).toBe("-1,0,0");
  });

  it("gives the view back its turning when the tool is left", () => {
    setup();
    drag(20, 20);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(m.controls).toEqual({ enableRotate: true, enabled: true });
    expect(m.writes).toEqual(["1,1,0"]);
    expect(m.light).toBeInstanceOf(THREE.DirectionalLight);
  });
});
