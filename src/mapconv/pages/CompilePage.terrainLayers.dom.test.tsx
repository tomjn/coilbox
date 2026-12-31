// @vitest-environment happy-dom
/**
 * The Slope and Passable layers on the Compile page (issue #6069): the picker
 * changes the kind of unit, and the heights are built again once the height
 * range has sat still.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TerrainJob } from "../terrainLayers";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

const m = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  paint: vi.fn(),
  draw: vi.fn(),
  panel: vi.fn(),
  draft: {
    maintexture: "/m/texture.png",
    // The field says how large the texture is.
    openSections: ["mapinfo", "texture", "output", "playability"],
    outDir: "/m",
    outSuffix: "m",
    advanced: {} as Record<string, unknown>,
    mapinfo: {},
  },
}));

vi.mock("./components/PublishButton", () => ({
  PublishItem: () => null,
  PublishPopover: () => null,
  PublishStatus: () => null,
}));
vi.mock("./components/TestPlayButton", () => ({ TestPlayButton: () => null }));
vi.mock("@picoframe/frame", async () => {
  const { useState } = await import("react");
  return {
    ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
    useSetting: (key: string, fallback: unknown) => {
      const [value, set] = useState(m.settings[key] ?? fallback);
      return [value, set];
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
  mcReadTeams: async () => ({ teams: [] }),
  mcReadMapDoc: async () => ({ text: null }),
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcWriteMapDoc: async () => {},
}));
vi.mock("../imageCache", () => ({
  getImageInfo: async (path: string) =>
    path === "/m/texture.png"
      ? { width: 512, height: 512, thumb: "" }
      : { width: 65, height: 65, thumb: "" },
  getHeightWords: async () => ({
    words: Uint16Array.from({ length: 65 * 65 }, (_, i) => i),
    width: 65,
    height: 65,
  }),
  invalidateImage: () => {},
}));
vi.mock("../playabilityJobs", () => ({
  paintOffThread: async (job: TerrainJob) => {
    m.paint(job);
    return { rgba: new Uint8ClampedArray(4), width: 1, height: 1 };
  },
}));
vi.mock("@/lib/heatmapLayer", () => ({
  createHeatmapLayer: () => ({ drawPixels: m.draw, dispose: () => {} }),
}));
vi.mock("@/content/config", () => ({
  useScanTargetSelection: () => ({
    selected: { enginePath: "/engine", rootPath: "/data" },
  }),
  useUnitsyncScan: () => SCAN,
  useUnitsyncUnitDataset: () => ({ dataset: null }),
  useUnitsyncGameInfo: () => ({ info: null }),
  useUnitsyncGameHeaders: () => ({ headers: new Map() }),
}));
const SCAN = vi.hoisted(() => ({
  data: {
    games: [{ name: "Game 1", primaryArchive: { name: "game.sdz" } }],
  },
  loading: false,
  error: null,
}));
const DRAFT = vi.hoisted(() => [{ gameName: "Game 1" }]);
vi.mock("@/play/drafts", () => ({ useSkirmishDraft: () => DRAFT }));
const DEFS = vi.hoisted(() => ({
  defs: {
    units: {},
    moveDefs: [
      { name: "TANK2", footprintx: 2, maxslope: 18 },
      { name: "KBOT2", footprintx: 2, maxslope: 36 },
    ],
  },
  defsFor: "game.sdz",
  status: "ready",
  error: null,
}));
vi.mock("@/workshop/config", () => ({ useUnitDefs: () => DEFS }));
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
vi.mock("../projects", () => ({
  useMapProjects: () => ({ projects: [], upsertProject: () => {} }),
}));
vi.mock("../metalGrid", () => ({
  useImageMetalGrid: () => ({ grid: null, error: null }),
}));
vi.mock("@/downloads/config", () => ({
  useWriteRoot: () => ({ path: "/spring/maps" }),
}));
/** Hands the page a scene, so the layers have something to draw on. */
vi.mock("./components/MapPreview3D", async () => {
  const { useEffect } = await import("react");
  const handle = { render: () => {} };
  return {
    MapPreview3D: ({ onScene }: { onScene?: (h: unknown) => void }) => {
      useEffect(() => onScene?.(handle), [onScene]);
      return null;
    },
  };
});
vi.mock("./components/useMetalLayer", () => ({ useMetalLayer: () => null }));
vi.mock("./components/useFeatureSelectionLayer", () => ({
  useFeatureSelectionLayer: () => LAYER,
}));
vi.mock("./components/useBoxLayer", () => ({ useBoxLayer: () => null }));
vi.mock("./components/useStartPositionMarkers", () => ({
  useStartPositionMarkers: () => {},
}));
vi.mock("./components/useSymmetryLayer", () => ({
  useSymmetryLayer: () => {},
}));
vi.mock("./components/mapDetailTexture", () => ({
  useFolderDetailTexture: () => undefined,
  useFolderSplats: () => undefined,
}));
vi.mock("./components/PlayabilityPanel", () => ({
  CompiledPlayability: () => null,
  PlayabilityPanel: (props: { part?: string }) => {
    m.panel(props);
    return null;
  },
}));
vi.mock("./components/AssetPreview", () => ({ AssetThumb: () => null }));
/** The texture's field is what tells the page the map's size. */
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

const LAYER = vi.hoisted(() => ({ preview: () => {} }));
const jobs = () => m.paint.mock.calls.map(([job]) => job as TerrainJob);
const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

async function setup() {
  m.draft.advanced = {
    ...defaultAdvanced,
    heightmap: "/m/heightmap.png",
    minh: "0",
    maxh: "100",
  };
  render(
    <MemoryRouter>
      <CompilePage />
    </MemoryRouter>,
  );
  // The texture's size, then the heights.
  for (let i = 0; i < 5; i++) await tick(400);
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  m.settings = {};
  m.paint.mockReset();
  m.draw.mockReset();
  m.panel.mockReset();
});

describe("the Passable layer", () => {
  it("paints the class the picker chooses", async () => {
    m.settings["mapconv.compile.layers"] = ["passable"];
    await setup();
    expect(jobs().at(-1)).toMatchObject({
      kind: "passable",
      spec: { name: "TANK2" },
    });
    const kinds = screen.getByRole("combobox", {
      name: "Kind of unit the Passable layer shows",
    });
    expect(kinds.textContent).toBe("TANK2");
    fireEvent.keyDown(kinds, { key: "Enter" });
    fireEvent.keyDown(screen.getByRole("option", { name: "KBOT2" }), {
      key: "Enter",
    });
    await tick(0);
    expect(jobs().at(-1)).toMatchObject({
      kind: "passable",
      spec: { name: "KBOT2", maxSlope: 36 },
    });
  });
});

describe("the heights before a compile", () => {
  it("are built once, after the delay, when max height changes", async () => {
    m.settings["mapconv.compile.layers"] = ["slope"];
    await setup();
    expect(jobs().at(-1)?.heights.maxHeight).toBe(100);
    m.paint.mockClear();

    // The Terrain section's header. The terrain types one has "types" after it.
    const header = screen
      .getAllByRole("button", { name: /^Terrain(?! types)/ })
      .find((b) => b.hasAttribute("aria-expanded"));
    fireEvent.click(header as HTMLElement);
    const field = screen.getByRole("spinbutton", { name: /Max height/ });
    fireEvent.change(field, { target: { value: "2" } });
    await tick(200);
    fireEvent.change(field, { target: { value: "25" } });
    await tick(200);
    fireEvent.change(field, { target: { value: "250" } });
    await tick(399);
    expect(m.paint).not.toHaveBeenCalled();
    await tick(1);
    expect(jobs().map((j) => j.heights.maxHeight)).toEqual([250]);
  });

  it("feed the movement figures in the Playability section", async () => {
    await setup();
    const movement = m.panel.mock.calls
      .map(([props]) => props)
      .filter((p) => p.part === "movement")
      .at(-1);
    expect(movement.heights).toMatchObject({ width: 65, maxHeight: 100 });
  });
});
