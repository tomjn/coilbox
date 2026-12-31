// @vitest-environment happy-dom
/**
 * Compile waits for the texture while the metal map is drawn from the placed
 * spots, which needs the map's size (#6535).
 */
import {
  act,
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
  docText: null as string | null,
  layout: [] as { x: number; z: number; metal: number }[],
  grid: null as null | { bytes: Uint8Array; width: number; height: number },
  editing: null as null | {
    active: boolean;
    spots: { x: number; z: number; metal: number; marks?: object[] }[];
    onSelect: (index: number | null) => void;
    selected: number | null;
    amount: number | null;
    onPlace: (at: { x: number; z: number }) => void;
    onMove: (index: number, to: { x: number; z: number }) => void;
    onDelete: (index: number) => void;
    onNeedAmount: () => void;
  },
  marks: vi.fn(),
  compile: vi.fn(async (_args: unknown) => ({})),
  wrote: vi.fn(
    (_args: { features: { name: string; x: number; z: number }[] }) => {},
  ),
  splats: vi.fn(async (_args: unknown) => ({ files: [] })),
  texture: (): Promise<{ width: number; height: number; thumb: string }> =>
    new Promise(() => {}),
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
  mcCompile: (args: unknown) => m.compile(args),
  mcWriteFeatures: async (args: Parameters<typeof m.wrote>[0]) => {
    m.wrote(args);
    return { path: "/m/coilbox-features.txt" };
  },
  mcInstallMap: async () => ({ installed: true }),
  mcOpenPath: async () => {},
  mcPackMap: async () => ({}),
  mcReadTeams: async () => ({ teams: [] }),
  mcWriteMapinfo: async () => ({}),
  mcWriteSplats: (args: unknown) => m.splats(args),
  mcGroundTextures: async () => ({ layers: [], closeUp: null, foreign: [] }),
  mcReadMapDoc: async () => ({ text: m.docText }),
  mcWriteMapDoc: async () => {},
  mcReadMetalLayout: async () => ({ spots: m.layout }),
  mcReadVentMark: async () => {
    throw new Error("not in this test");
  },
}));
vi.mock("../imageCache", () => ({
  getImageInfo: () => m.texture(),
  invalidateImage: () => {},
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
    fromFiles: [{ name: "fir", x: 900, z: 900, rot: 0 }],
    inFeaturesFile: [],
    pieceModels: new Map(),
    readTypes: async () => new Map(),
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
  useImageMetalGrid: () => ({
    grid: m.grid,
    error: null,
    settled: m.grid !== null,
  }),
}));
vi.mock("../sourceHeights", () => ({
  useSourceHeights: () => ({ heights: null, error: null }),
}));
vi.mock("@/downloads/config", () => ({
  useWriteRoot: () => ({ path: "/spring/maps" }),
}));
vi.mock("./components/MapPreview3D", () => ({ MapPreview3D: () => null }));
vi.mock("./components/useMetalLayer", () => ({
  useMetalLayer: (opts: unknown) => {
    m.marks(opts);
    return null;
  },
}));
vi.mock("./components/useSymmetryLayer", () => ({
  useSymmetryLayer: () => {},
}));
vi.mock("./components/useMetalSpotEditing", () => ({
  useMetalSpotEditing: (opts: NonNullable<typeof m.editing>) => {
    m.editing = opts;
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
// Never reports a size, as when the texture's section is shut.
vi.mock("./components/PathField", () => ({ PathField: () => null }));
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
    metalmap: "/m/metalmap.png",
  },
  mapinfo: { startRows: [{ x: "100", z: "100" }] },
};

afterEach(() => {
  cleanup();
  m.compile.mockClear();
  m.wrote.mockClear();
  m.splats.mockClear();
});

function open(
  doc: object = { metalSpots: [{ x: 512, z: 512, metal: 0.002 }] },
) {
  m.draft = READY;
  m.docText = JSON.stringify(doc);
  render(
    <MemoryRouter>
      <CompilePage />
    </MemoryRouter>,
  );
}

const compile = () =>
  screen.getByRole("button", { name: "Compile" }) as HTMLButtonElement;

describe("a project with placed metal spots", () => {
  it("cannot be compiled until the texture has been read", async () => {
    let read = () => {};
    const texture = new Promise<{
      width: number;
      height: number;
      thumb: string;
    }>((resolve) => {
      read = () => resolve({ width: 1024, height: 1024, thumb: "" });
    });
    m.texture = () => texture;
    open();
    // Let the map document load.
    await act(async () => {});
    expect(compile().getAttribute("aria-disabled")).toBe("true");
    await act(async () => read());
    expect(compile().getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(compile());
    await waitFor(() => expect(m.compile).toHaveBeenCalledTimes(1));
    expect(m.compile.mock.calls[0][0]).toMatchObject({
      metalImage: { width: 64, height: 64 },
    });
  });

  it("says so when the texture cannot be read", async () => {
    m.texture = () => Promise.reject(new Error("broken"));
    open();
    await waitFor(() =>
      expect(compile().getAttribute("aria-disabled")).toBeNull(),
    );
    fireEvent.click(compile());
    expect(
      await screen.findByText(/The texture has not been read yet/),
    ).toBeTruthy();
    expect(m.compile).not.toHaveBeenCalled();
  });
});

describe("a project with rooms", () => {
  const corners = [
    [128, 128],
    [512, 128],
    [512, 512],
    [128, 512],
  ].map(([x, z], n) => ({ id: `c${n}`, x, z }));
  const rooms = {
    height: 90,
    shapes: [{ id: "r", kind: "room", is: "floor", border: 64, corners }],
  };

  it("compiles them for the size of the texture", async () => {
    m.texture = async () => ({ width: 1024, height: 2048, thumb: "" });
    open({ rooms });
    await waitFor(() =>
      expect(compile().getAttribute("aria-disabled")).toBeNull(),
    );
    fireEvent.click(compile());
    await waitFor(() => expect(m.compile).toHaveBeenCalledTimes(1));
    expect(m.compile.mock.calls[0][0]).toMatchObject({
      rooms: {
        ...{ folder: "/m", across: 16, down: 32, height: 90 },
        ...{ style: "military", raised: [] },
      },
    });
    // The walls go into the map file beside what the project's own files place.
    const [{ features }] = m.wrote.mock.calls[0];
    const names = features.map(({ name }) => name);
    expect(names).toContain("fir");
    // Four corners, and five bays on each side.
    expect(names.filter((n) => n.startsWith("cbi_wall"))).toHaveLength(24);
  });

  it("puts pieces round the spots and vents in them, and tells the ground", async () => {
    m.texture = async () => ({ width: 1024, height: 1024, thumb: "" });
    const vent = { name: "GeoVent", rot: 0 };
    open({
      rooms: {
        ...rooms,
        shapes: [
          {
            ...rooms.shapes[0],
            corners: corners.map(({ id, x, z }) => ({
              ...{ id, x: x === 512 ? 896 : x, z },
            })),
          },
        ],
      },
      metalSpots: [
        { x: 320, z: 320, metal: 0.002 },
        { x: 960, z: 960, metal: 0.002 },
      ],
      features: [
        { ...vent, x: 704, z: 320 },
        { ...vent, x: 64, z: 960 },
      ],
    });
    await waitFor(() =>
      expect(compile().getAttribute("aria-disabled")).toBeNull(),
    );
    fireEvent.click(compile());
    await waitFor(() => expect(m.compile).toHaveBeenCalledTimes(1));
    expect(m.compile.mock.calls[0][0]).toMatchObject({
      rooms: {
        spots: [
          { x: 320, z: 320, kind: "normal" },
          { x: 704, z: 320, kind: "vent" },
        ],
      },
    });
    const [{ features }] = m.wrote.mock.calls[0];
    const at = (name: string) =>
      features.filter((one) => one.name === name).map(({ x, z }) => [x, z]);
    expect(at("cbi_metal_socket_normal")).toEqual([[320, 320]]);
    expect(at("cbi_metal_socket_vent")).toEqual([[704, 320]]);
    expect(at("cbi_metal_clamp_2")).toHaveLength(4);
    // Only the vent outdoors is one of the engine's own.
    expect(at("GeoVent")).toEqual([[64, 960]]);
  });

  it("writes their ground detail after each compile, though nobody asked", async () => {
    m.texture = async () => ({ width: 1024, height: 1024, thumb: "" });
    m.compile.mockResolvedValue({ smfPath: "/m/m.smf", outSuffix: "m" });
    open({ rooms });
    await waitFor(() =>
      expect(compile().getAttribute("aria-disabled")).toBeNull(),
    );
    fireEvent.click(compile());
    await waitFor(() => expect(m.splats).toHaveBeenCalledTimes(1));
    expect(m.splats.mock.calls[0][0]).toMatchObject({
      rooms: { across: 16, down: 16 },
    });
  });

  it("says so when the texture cannot be read", async () => {
    m.texture = () => Promise.reject(new Error("broken"));
    open({ rooms });
    await waitFor(() =>
      expect(compile().getAttribute("aria-disabled")).toBeNull(),
    );
    fireEvent.click(compile());
    expect(await screen.findByText(/the rooms cannot be laid/)).toBeTruthy();
    expect(m.compile).not.toHaveBeenCalled();
  });
});
