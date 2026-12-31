// @vitest-environment happy-dom
/**
 * The kinds of points on the Compile page (issue #7241): the features on the
 * view are those written in the overlay files, and are no part of the project's
 * own features.
 *
 * The 3D view, the file pickers and the reading of features are stand-ins.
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
import { useEffect } from "react";
import { MemoryRouter } from "react-router";
import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { box } from "../layoutRooms";
import type { MapDoc, MapFeature } from "../mapDoc";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  settings: {} as Record<string, unknown>,
  docText: null as string | null,
  saved: [] as string[],
  written: [] as { folder: string; features: unknown[] }[],
  writeError: null as string | null,
  compiled: [] as {
    opts: { features?: string };
    tileFeatures?: { names: string[] };
  }[],
  placed: [] as { outDir: string; features: unknown[] }[],
  removed: [] as string[],
  kept: null as string | null,
  overlays: [] as { overlays: { points: object[] }[] }[],
  onPoints: [] as MapFeature[],
  minimap: vi.fn(),
  roomGround: vi.fn(async () => ({ ground: null })),
  set: null as unknown,
  handle: null as unknown,
  skipped: [] as unknown[],
  reads: 0,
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
  mcCompile: async (args: (typeof m.compiled)[number]) => {
    m.compiled.push(args);
    return { smfPath: "/m/m.smf", outSuffix: "m" };
  },
  mcWriteFeatures: async (args: { folder: string; features: unknown[] }) => {
    m.written.push(args);
    if (m.writeError) throw new Error(m.writeError);
    return { path: `${args.folder}/coilbox-features.txt` };
  },
  mcWriteFeaturePlacer: async (args: {
    outDir: string;
    features: unknown[];
  }) => {
    m.placed.push(args);
    return {
      written: m.kept ? [] : ["mapconfig/featureplacer/set.lua"],
      removed: [],
      kept: m.kept,
    };
  },
  mcRemoveFeaturePlacer: async ({ outDir }: { outDir: string }) => {
    m.removed.push(outDir);
    return { written: [], removed: [], kept: null };
  },
  mcWriteOverlays: async (args: unknown) => {
    m.overlays.push(args as (typeof m.overlays)[number]);
    return {
      written: ["mapconfig/overlays/oil.lua"],
      removed: [],
      skipped: m.skipped,
    };
  },
  mcInstallMap: async () => ({ installed: true }),
  mcOpenPath: async () => {},
  mcPackMap: async () => ({}),
  mcReadTeams: async () => ({ teams: [] }),
  mcWriteMapinfo: async () => ({}),
  mcRoomGround: m.roomGround,
  mcReadMapDoc: async () => {
    m.reads += 1;
    return { text: m.docText };
  },
  mcWriteMapDoc: async ({ text }: { text: string }) => {
    m.saved.push(text);
  },
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcReadOverlays: async () => ({ files: [] }),
  mcFileStamps: async ({ paths }: { paths: string[] }) => ({
    stamps: paths.map(() => null),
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
  useCompileFeatures: ({ pointFeatures }: { pointFeatures: MapFeature[] }) => {
    m.onPoints = pointFeatures;
    return {
      placed: [{ type: "rock" }],
      errors: [],
      loading: false,
      games: [],
      gameName: "",
      chooseGame: () => {},
      set: m.set,
      pointSet: null,
      unmodelled: [],
      fromFiles: [],
      types: [],
      custom: [],
      customErrors: [],
      gameNames: [],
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
vi.mock("./components/MapPreview3D", () => ({
  MapPreview3D: ({ onScene }: { onScene: (h: unknown) => void }) => {
    // biome-ignore lint/correctness/useExhaustiveDependencies: once on mount
    useEffect(() => onScene(m.handle), []);
    return null;
  },
}));
vi.mock("../featureModels", () => ({
  readPieceModels: async (...of: unknown[]) => of,
}));
vi.mock("../minimapRender", () => ({
  makeMinimap: async (_handle: unknown, rooms: unknown, set: unknown) => {
    m.minimap(set, rooms);
    return null;
  },
}));
vi.mock("./components/useSymmetryLayer", () => ({
  useSymmetryLayer: () => {},
}));
vi.mock("./components/usePointLayer", () => ({ usePointLayer: () => ({}) }));
vi.mock("./components/usePointEditing", () => ({
  usePointEditing: () => {},
}));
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
vi.mock("./components/AssetPreview", () => ({ AssetThumb: () => null }));
vi.mock("./components/PathField", () => ({
  PathField: ({
    label,
    value,
    placeholder,
    disabled,
    onInfo,
  }: {
    label: string;
    value: string;
    placeholder?: string;
    disabled?: boolean;
    onInfo?: (info: { width: number; height: number }) => void;
  }) => {
    // The page learns the map's size from the texture it decodes.
    // biome-ignore lint/correctness/useExhaustiveDependencies: once on mount
    useEffect(() => onInfo?.({ width: 1024, height: 1024 }), []);
    return (
      <input
        aria-label={label}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        readOnly
      />
    );
  },
}));
vi.mock("./components/useStartPositionDrag", () => ({
  useStartPositionDrag: () => {},
}));

const READY = {
  maintexture: "/m/texture.png",
  openSections: ["texture"],
  outDir: "/m",
  outSuffix: "m",
  advanced: { ...defaultAdvanced, heightmap: "/m/heightmap.png" },
  mapinfo: { startRows: [] },
};

const DOC = {
  features: [{ name: "rock", x: 100, z: 200, rot: 0 }],
  overlays: [
    {
      key: "oil",
      color: "#123456",
      kinds: [
        { id: "a", feature: "seep_a" },
        { id: "b", feature: "seep_b" },
      ],
      points: [
        { x: 1, z: 2, rot: 90, kind: "a" },
        { x: 3, z: 4, rot: 0, kind: "a" },
        { x: 5, z: 6, rot: 180, kind: "a" },
      ],
    },
  ],
};

const panel = () => within(screen.getByRole("complementary"));

async function setup(doc: object = DOC) {
  m.draft = READY;
  m.docText = JSON.stringify(doc);
  render(
    <MemoryRouter>
      <CompilePage />
    </MemoryRouter>,
  );
  await waitFor(() => expect(m.reads).toBeGreaterThan(0));
  await act(async () => {});
  const rail = screen
    .getAllByRole("button", { name: "Points" })
    .find((b) => b.closest("[data-slot=button-group]")) as HTMLElement;
  fireEvent.click(rail);
  await act(async () => {});
}

async function compile(times: number) {
  const button = screen.getByRole<HTMLButtonElement>("button", {
    name: /^Compile$/,
  });
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
  await waitFor(() => expect(m.overlays).toHaveLength(times));
  await act(async () => {});
}

/** The features of the last written overlays, as the view takes them. */
const written = () =>
  (
    m.overlays[m.overlays.length - 1].overlays[0].points as {
      x: number;
      z: number;
      rot: number;
      feature: string;
    }[]
  ).map(({ feature, x, z, rot }) => ({ name: feature, x, z, rot }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  m.settings = {};
  m.saved = [];
  m.written = [];
  m.compiled = [];
  m.placed = [];
  m.overlays = [];
  m.set = null;
  m.handle = null;
  m.minimap.mockClear();
  m.reads = 0;
});

describe("the features of points", () => {
  it("are on the view as they are written, and nowhere else", async () => {
    await setup({ ...DOC, outputs: { features: "lua" } });
    expect(m.onPoints.map((f) => f.name)).toEqual([
      "seep_a",
      "seep_a",
      "seep_a",
    ]);
    await compile(1);
    expect(written()).toEqual(m.onPoints);

    vi.spyOn(Math, "random").mockReturnValue(0.99);
    fireEvent.click(panel().getByRole("button", { name: "Pick again" }));
    expect(m.onPoints.map((f) => f.name)).toEqual([
      "seep_b",
      "seep_b",
      "seep_b",
    ]);
    await compile(2);
    expect(written()).toEqual(m.onPoints);
    expect(m.placed.map((call) => call.features)).toEqual([
      DOC.features,
      DOC.features,
    ]);
  });

  it("are left out of the map file, and their definitions are asked for", async () => {
    await setup();
    await compile(1);
    expect(m.written).toEqual([{ folder: "/m", features: DOC.features }]);
    expect(m.compiled[0].tileFeatures?.names).toEqual(["rock", "seep_a"]);
  });

  it("are not counted as features, or drawn on the minimap", async () => {
    m.set = { placed: [], light: "engine" };
    // Only what the minimap and the layers that are on ask of a view.
    m.handle = {
      scene: new THREE.Scene(),
      render: () => {},
      scale: 1,
      terrain: { material: { map: {} } },
    };
    m.settings["mapconv.compile.minimapFeatures"] = true;
    await setup();
    const chip = screen
      .getAllByRole("button", { name: /^Features/ })
      .find((b) => !b.closest("[data-slot=button-group]")) as HTMLElement;
    expect(chip.textContent).toContain("Features 1");
    fireEvent.click(screen.getByRole("heading", { name: /^Source maps$/ }));
    fireEvent.click(
      screen.getByRole("button", { name: "Make from the 3D view" }),
    );
    await waitFor(() => expect(m.minimap).toHaveBeenCalled());
    // It is the same for every game, so it does not take the light of the chosen one.
    expect(m.minimap.mock.lastCall).toEqual([{ placed: [] }, null]);
  });

  it("are no rooms, which are on the minimap with every layer off", async () => {
    m.handle = {
      scene: new THREE.Scene(),
      render: () => {},
      scale: 1,
      terrain: { material: { map: {} } },
    };
    const shapes = [box("a", [2, 2, 8, 8], { border: 64 })];
    await setup({ rooms: { height: 64, shapes, style: "dim" } });
    fireEvent.click(screen.getByRole("heading", { name: /^Source maps$/ }));
    fireEvent.click(
      screen.getByRole("button", { name: "Make from the 3D view" }),
    );
    await waitFor(() => expect(m.minimap).toHaveBeenCalled());
    expect(m.minimap.mock.lastCall).toEqual([
      null,
      {
        view: expect.objectContaining({ height: 64, style: "dim" }),
        // The page has read none for the view.
        models: ["/m", "dim"],
        pictures: null,
        withFeatures: false,
      },
    ]);
    // Nor has it the ground, which is asked for only now.
    expect(m.roomGround).toHaveBeenCalledTimes(1);
  });

  it("stay the same list through an edit that moves and changes none", async () => {
    await setup();
    const before = m.onPoints;
    const name = panel().getByRole("textbox", { name: "Name" });
    fireEvent.change(name, { target: { value: "Oil seeps" } });
    fireEvent.blur(name);
    await act(async () => {});
    expect(panel().getByDisplayValue("Oil seeps")).toBeTruthy();
    expect(m.onPoints).toBe(before);
  });

  it("go with the Points switch", async () => {
    await setup();
    const chip = screen
      .getAllByRole("button", { name: /^Points/ })
      .find((b) => !b.closest("[data-slot=button-group]")) as HTMLElement;
    fireEvent.click(chip);
    expect(m.onPoints).toEqual([]);
  });

  it("say Placed by the game once a kind has a feature", async () => {
    await setup({ overlays: [{ ...DOC.overlays[0], kinds: [] }] });
    fireEvent.click(panel().getByRole("button", { name: "Add kind" }));
    expect(panel().queryByText("Placed by the game")).toBeNull();
    cleanup();
    await setup();
    expect(panel().getAllByText("Placed by the game")).toHaveLength(2);
  });
});
