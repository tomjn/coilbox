// @vitest-environment happy-dom
/**
 * The Sea level control on the Compile page (issue #6074).
 */
import { memoryStorage, PersistentStoreProvider } from "@picoframe/frame";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  writes: [] as string[],
  view: { minHeight: 0, maxHeight: 0 },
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
// timers have run says how often the heights were written.
vi.mock("../drafts", () => ({
  useCompileDraft: () => [
    m.draft,
    (next: { advanced?: { minh: string; maxh: string } }) => {
      const range =
        next.advanced && `${next.advanced.minh},${next.advanced.maxh}`;
      if (range !== undefined && range !== m.writes.at(-1))
        m.writes.push(range);
    },
  ],
}));
// Every word once, so half the field is below a height range's middle.
vi.mock("../sourceHeights", () => {
  const read = {
    heights: null,
    error: null,
    words: Uint16Array.from({ length: 65536 }, (_, i) => i),
  };
  return { useSourceHeights: () => read };
});
vi.mock("../layers", () => ({
  useCompileLayers: () => [new Set<string>(), () => {}],
}));
vi.mock("../projects", () => ({
  useMapProjects: () => ({ projects: [], upsertProject: () => {} }),
}));
vi.mock("@/downloads/config", () => ({
  useWriteRoot: () => ({ path: "/spring/maps" }),
}));
vi.mock("./components/MapPreview3D", () => ({
  MapPreview3D: (props: { minHeight: number; maxHeight: number }) => {
    m.view = props;
    return null;
  },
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

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

function setup() {
  vi.useFakeTimers();
  m.draft = {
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
  m.writes = ["-100,300"];
  render(
    <PersistentStoreProvider storage={memoryStorage()}>
      <MemoryRouter>
        <CompilePage />
      </MemoryRouter>
    </PersistentStoreProvider>,
  );
  const [terrain] = screen.getAllByRole("button", { name: /^Terrain/ });
  fireEvent.click(terrain);
}

const thumb = () => screen.getByRole("slider", { name: "Sea level" });
const field = (name: RegExp) =>
  screen.getByRole("spinbutton", { name }) as HTMLInputElement;

/** A drag along the slider, whose track is taken to be 402 pixels wide. */
function drag(...stops: number[]) {
  const root = thumb().closest("[data-slot=slider]") as HTMLElement;
  root.getBoundingClientRect = () => ({ left: 0, width: 402 }) as DOMRect;
  root.setPointerCapture = () => {};
  root.releasePointerCapture = () => {};
  root.hasPointerCapture = () => true;
  const at = (clientX: number) => ({ button: 0, pointerId: 1, clientX });
  const [from, ...rest] = stops;
  fireEvent.pointerDown(root, at(from));
  for (const x of rest) {
    fireEvent.pointerMove(root, at(x));
    settle();
  }
  return () => {
    fireEvent.pointerUp(root, at(stops[stops.length - 1]));
    settle();
  };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the Sea level control", () => {
  it("shows a drag on the view and writes the two heights once, on release", () => {
    setup();
    // The land is 400 tall, so the sea runs from -1 to 401 above its foot.
    expect(thumb().getAttribute("aria-valuenow")).toBe("100");
    expect(screen.getByText("25.0% of the map is under water")).toBeTruthy();
    const release = drag(101, 151, 201);
    expect(m.writes).toEqual(["-100,300"]);
    expect(m.view).toMatchObject({ minHeight: -200, maxHeight: 200 });
    expect(screen.getByText("50.0% of the map is under water")).toBeTruthy();
    expect(field(/Min height/).value).toBe("-100");
    release();
    expect(m.writes).toEqual(["-100,300", "-200,200"]);
    expect(field(/Min height/).value).toBe("-200");
    expect(field(/Max height/).value).toBe("200");
    expect(m.view).toMatchObject({ minHeight: -200, maxHeight: 200 });
  });

  it("follows what is typed in the height fields", () => {
    setup();
    fireEvent.change(field(/Min height/), { target: { value: "-300" } });
    fireEvent.change(field(/Max height/), { target: { value: "100" } });
    settle();
    expect(thumb().getAttribute("aria-valuenow")).toBe("300");
    expect(screen.getByText("75.0% of the map is under water")).toBeTruthy();
  });
});
