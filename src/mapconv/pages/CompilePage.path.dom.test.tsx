// @vitest-environment happy-dom
/**
 * The Path tool on the Compile page (issue #7357): what a click and a drag show and do to the
 * document, the fields of the panel, and what Compile is given.
 *
 * The gestures are replaced by a stand-in that keeps what the page gives it, and have a test
 * of their own.
 */

import { memoryStorage, PersistentStoreProvider } from "@picoframe/frame";
import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { NO_PAINT, type Painted, PLANE } from "../groundPaint";
import type { HeightWords } from "../heightGrid";
import type { LiveHeights } from "../liveHeights";
import type { Landform, MapDoc, Path } from "../mapDoc";
import type { ShownMaterials } from "../materialLayers";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";
import type { PathEditing } from "./components/usePathEditing";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  doc: null as object | null,
  saved: [] as string[],
  compile: vi.fn(),
  write: vi.fn(),
  read: vi.fn(),
  tool: null as null | PathEditing,
  /** What the 3D view is given. */
  view: {} as {
    heightWords?: HeightWords | null;
    minHeight?: number;
    maxHeight?: number;
    liveHeights?: LiveHeights;
    landformPaint?: Painted | null;
    materials?: ShownMaterials | null;
  },
  images: vi.fn(),
  heightFile: vi.fn(async (_: { tiles: object }) => ({
    path: "/m/coilbox-tiles-view.png",
    minHeight: 0,
    maxHeight: 1,
  })),
}));

vi.mock("./components/TestPlayButton", () => ({ TestPlayButton: () => null }));
vi.mock("../bindings", () => ({
  mcInspectProject: () => Promise.reject(new Error("not mocked")),
  mcProbe: async () => ({ available: true, compile: true, decompile: true }),
  mcReadMapinfo: async () => ({}),
  mcReadMapinfoForm: async () => ({ form: null }),
  mcReadMapinfoSettings: async () => ({ settings: [] }),
  mcFileStamps: async () => ({ stamps: [] }),
  mcWriteTileHeights: m.heightFile,
  mcCompile: m.compile,
  mcReadSkybox: async () => ({ dataUrl: null }),
  mcSuggestSources: async () => ({}),
  mcReadTeams: async () => ({ teams: [] }),
  mcReadMapDoc: async () => ({ text: m.doc && JSON.stringify(m.doc) }),
  mcWriteMapDoc: async ({ text }: { text: string }) => {
    m.saved.push(text);
  },
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcPackageList: async () => ({ files: [], missing: [] }),
  mcListTileSets: async () => ({ sets: [] }),
  mcProjectTiles: async () => ({ sets: [] }),
  mcGroundTextures: async () => ({ layers: [], closeUp: null, foreign: [] }),
  mcGroundWeights: async () => ({ dataUrl: null }),
  mcAddMaterial: async ({ builtIn }: { builtIn: string }) => ({
    ...{ picture: `.materials/${builtIn}.png`, width: 9, height: 9 },
  }),
  mcCleanMaterials: async () => ({ removed: [] }),
  mcBuiltInMaterials: async () => ({
    pictures: new Proxy({}, { get: (_, kind) => `${String(kind)}.png` }),
  }),
  mcCleanPatches: async () => ({ removed: [] }),
  mcCleanStrokes: async () => ({ removed: [] }),
  mcReadStrokes: m.read,
  mcWriteStrokes: m.write,
  mcMirrorPreview: async () => ({
    ...{ picture: "p.png", heights: "mirror-hf.bin" },
    ...{ width: 129, height: 129 },
  }),
  mcMirrorImages: m.images,
}));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage = () => {};
  },
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn() }));
vi.mock("../config", () => ({
  useMapconvConfig: () => [
    { defaultCompressionType: 1, lastTextureDir: "", lastTaFolder: "" },
    () => {},
  ],
}));
vi.mock("../useCompileFeatures", () => {
  const none = {
    ...{ placed: [], errors: [], loading: false, games: [], gameName: "" },
    ...{ chooseGame: () => {}, set: null, unmodelled: [], fromFiles: [] },
    ...{ types: [], typesLoading: false, source: null, custom: [] },
    ...{ customErrors: [], gameNames: [] },
  };
  return { useCompileFeatures: () => none };
});
vi.mock("../drafts", () => ({ useCompileDraft: () => [m.draft, () => {}] }));
vi.mock("../projects", () => ({
  useMapProjects: () => ({ projects: [], upsertProject: () => {} }),
}));
// Ground in the middle of its range.
vi.mock("../sourceHeights", async (original) => {
  const words = new Uint16Array(129 * 129).fill(32768);
  const read = { heights: null, error: null, words };
  return { ...(await original<object>()), useSourceHeights: () => read };
});
vi.mock("../useReadPictures", async (original) => ({
  ...(await original<object>()),
  readPicture: async (_: string, path: string) => ({
    ...{ image: { src: path }, width: 512, height: 512 },
  }),
}));
vi.mock("@/downloads/config", () => ({
  useWriteRoot: () => ({ path: "/spring/maps" }),
}));
vi.mock("./components/MapPreview3D", () => ({
  MapPreview3D: (props: typeof m.view) => {
    m.view = props;
    return null;
  },
}));
vi.mock("./components/usePathEditing", async (original) => ({
  ...(await original<object>()),
  usePathEditing: (opts: PathEditing) => {
    m.tool = opts;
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
      label,
      onInfo,
    }: {
      label: string;
      onInfo?: (info: { width: number; height: number }) => void;
    }) => {
      useEffect(() => onInfo?.({ width: 1024, height: 1024 }), []);
      return <input aria-label={label} readOnly />;
    },
  };
});

configure({ asyncUtilTimeout: 15_000 });

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

async function setup(advanced: object = {}) {
  m.draft = {
    maintexture: "/m/texture.png",
    // The field says how large the texture is.
    openSections: ["mapinfo", "texture", "output", "playability"],
    outDir: "/m",
    outSuffix: "m",
    advanced: {
      ...defaultAdvanced,
      heightmap: "/m/heightmap.png",
      minh: "0",
      maxh: "100",
      ...advanced,
    },
    mapinfo: { startRows: [] },
  };
  render(
    <PersistentStoreProvider storage={memoryStorage()}>
      <MemoryRouter>
        <CompilePage />
      </MemoryRouter>
    </PersistentStoreProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Path" }));
  await waitFor(() =>
    expect(document.getElementById("compile-tool")).toBeTruthy(),
  );
}

const button = (name: string | RegExp) =>
  screen.getByRole<HTMLButtonElement>("button", { name });
const panel = () =>
  within(document.getElementById("compile-tool") as HTMLElement);
const field = (name: string, group?: string) => {
  const all = group
    ? within(panel().getByRole("group", { name: group }))
    : panel();
  return all.getAllByRole("textbox", { name })[0];
};
/** The document as it was last saved. */
const saved = (): MapDoc | undefined => {
  const text = m.saved.at(-1);
  return text ? JSON.parse(text) : undefined;
};
const savedPaths = () => (saved()?.landforms ?? []) as Path[];
const tool = () => m.tool as PathEditing;
const ready = () => waitFor(() => expect(m.tool?.active).toBe(true));
const add = async (...places: [number, number][]) => {
  await ready();
  for (const [x, z] of places) await act(async () => tool().onAdd({ x, z }));
};
/** The height that the 3D view shows at a sample of row 20. */
const shownAt = (column: number) => {
  const { liveHeights, minHeight = 0, maxHeight = 0 } = m.view;
  const now = liveHeights?.get() ?? m.view.heightWords;
  const word = now?.words[20 * 129 + column] ?? Number.NaN;
  return minHeight + (word / 65535) * (maxHeight - minHeight);
};
const type = (field: HTMLElement, text: string) => {
  fireEvent.change(field, { target: { value: text } });
  fireEvent.keyDown(field, { key: "Enter" });
};
const path = (over: Partial<Path> = {}): Path => ({
  ...{ id: "a", kind: "path", curved: false, mode: "change", amount: 20 },
  points: [
    { x: 160, z: 160, height: 50 },
    { x: 360, z: 160, height: 50 },
    { x: 560, z: 160, height: 50 },
  ],
  ...{ height: 0, width: 128, side: 0 },
  rough: { strength: 0, size: 64, seed: 1 },
  ...over,
});
const open = async (...landforms: Landform[]) => {
  m.doc = { landforms };
  await setup();
  await ready();
};

afterEach(() => {
  cleanup();
  localStorage.clear();
  Object.assign(m, { doc: null, saved: [], tool: null });
  m.compile.mockReset();
  m.heightFile.mockClear();
});

describe("drawing", () => {
  it("puts down a point with each click, each one step", async () => {
    await setup();
    await add([160, 160]);
    // One point changes nothing.
    expect(m.saved).toEqual([]);
    expect(tool()).toMatchObject({ adding: true, last: { x: 160, z: 160 } });
    await add([360.4, 160], [560, 200]);
    await waitFor(() => expect(savedPaths()[0]?.points).toHaveLength(3));
    expect(savedPaths()[0]).toMatchObject({
      ...{ kind: "path", curved: true, mode: "change", amount: 0 },
      ...{ name: "Path 1", width: 160, side: 64 },
      rough: { strength: 0, size: 160 },
      points: [
        { x: 160, z: 160, height: 50 },
        { x: 360, z: 160, height: 50 },
        { x: 560, z: 200, height: 50 },
      ],
    });
    expect(Number.isInteger(savedPaths()[0].rough.seed)).toBe(true);
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(savedPaths()[0]?.points).toHaveLength(2));
    expect(tool()).toMatchObject({ adding: true, last: { x: 360, z: 160 } });
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(saved()?.landforms).toBeUndefined());
    expect(tool().adding).toBe(false);
    expect(button("Undo").disabled).toBe(true);
  });

  it("shows the ground with the point that hangs on the pointer", async () => {
    await open(path());
    act(() => tool().onSelect("a", null));
    fireEvent.click(panel().getByRole("button", { name: "Add points" }));
    act(() => tool().onHang({ x: 800, z: 160 }));
    expect(shownAt(95)).toBeCloseTo(70, 1);
    expect(m.saved).toEqual([]);
    act(() => expect(tool().onEscape()).toBe(true));
    // It goes, and the path stays selected until the next one.
    expect(shownAt(95)).toBeCloseTo(50, 1);
    expect(tool()).toMatchObject({ adding: false, selected: "a" });
    act(() => expect(tool().onEscape()).toBe(true));
    expect(tool().selected).toBeNull();
    act(() => expect(tool().onEscape()).toBe(false));
  });

  it("takes points back until none is left", async () => {
    await setup();
    await add([160, 160], [360, 160]);
    await waitFor(() => expect(savedPaths()).toHaveLength(1));
    await act(async () => tool().onTakeBack());
    await waitFor(() => expect(saved()?.landforms).toBeUndefined());
    expect(tool()).toMatchObject({ adding: true, last: { x: 160, z: 160 } });
    await add([460, 160]);
    await waitFor(() => expect(savedPaths()[0]?.points[1].x).toBe(460));
  });

  it("draws the copy on the other side", async () => {
    m.doc = { symmetry: "eastWest" };
    await setup();
    await add([160, 160], [360, 160], [360, 300]);
    await waitFor(() => expect(savedPaths()[1]?.points).toHaveLength(3));
    const [own, copy] = savedPaths();
    expect(copy).toMatchObject({ group: own.group, flip: true });
    expect(copy.points[2]).toMatchObject({ x: 1024 - 360, z: 300 });
    await act(async () => tool().onFinish());
    fireEvent.click(panel().getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(saved()?.landforms).toBeUndefined());
  });
});

describe("a point", () => {
  it("is dragged with the ground behind it, and its height is that of the ground", async () => {
    const level = path({
      ...{ id: "l", mode: "level", height: 90 },
      points: [500, 700].map((x) => ({ x, z: 400, height: 50 })),
    });
    await open(level, path());
    const drag = { id: "a", point: 2, by: { x: 40, z: 240 } };
    act(() => tool().onDrag(drag));
    expect(shownAt(70)).toBeCloseTo(50, 1);
    expect(m.saved).toEqual([]);
    act(() => tool().onDrag(null));
    expect(shownAt(70)).toBeCloseTo(70, 1);
    await act(async () => tool().onDrop(drag));
    await waitFor(() =>
      expect(savedPaths()[1]?.points[2]).toEqual({
        x: 600,
        z: 400,
        height: 90,
      }),
    );
  });

  it("keeps its height where the path goes by it", async () => {
    await open(path({ mode: "follow" }));
    await act(async () =>
      tool().onDrop({ id: "a", point: 0, by: { x: 0, z: 40 } }),
    );
    await waitFor(() =>
      expect(savedPaths()[0]?.points[0]).toEqual({
        x: 160,
        z: 200,
        height: 50,
      }),
    );
  });

  it("put in on the line is chosen, and can be deleted", async () => {
    await open(path());
    act(() => tool().onSelect("a", null));
    await act(async () => tool().onInsert({ x: 260, z: 170 }));
    // The ground there without the path.
    await waitFor(() =>
      expect(savedPaths()[0]?.points[1]).toEqual({
        x: 260,
        z: 160,
        height: 50,
      }),
    );
    expect(panel().getByRole("group", { name: "Point 2" })).toBeTruthy();
    await act(async () => tool().onDelete());
    await waitFor(() => expect(savedPaths()[0]?.points).toHaveLength(3));
    // Now it is the path that is selected.
    await act(async () => tool().onDelete());
    await waitFor(() => expect(saved()?.landforms).toBeUndefined());
  });

  it("has its own place, height and width in the panel", async () => {
    await open(path());
    act(() => tool().onSelect("a", 1));
    const point = () => within(panel().getByRole("group", { name: "Point 2" }));
    expect(point().queryByRole("textbox", { name: "Height" })).toBeNull();
    fireEvent.click(
      panel().getByRole("radio", { name: "Height of each point" }),
    );
    await waitFor(() => type(field("Height", "Point 2"), "80"));
    type(field("Width", "Point 2"), "200");
    type(field("Z", "Point 2"), "300");
    await waitFor(() =>
      expect(savedPaths()[0]?.points[1]).toEqual({
        ...{ x: 360, z: 300, height: 80, width: 200 },
      }),
    );
    type(field("Width", "Point 2"), "");
    await waitFor(() =>
      expect(savedPaths()[0].points[1]).toEqual({ x: 360, z: 300, height: 80 }),
    );
  });
});

it("goes with the sea level while it raises the ground", async () => {
  await open(path());
  const [terrain] = screen.getAllByRole("button", { name: /^Terrain/ });
  fireEvent.click(terrain);
  const sea = await screen.findByRole("slider", { name: "Sea level" });
  sea.focus();
  fireEvent.keyDown(sea, { key: "ArrowRight" });
  await waitFor(() => expect(saved()?.landforms).toBeTruthy());
  const by = m.view.minHeight ?? 0;
  expect(by).not.toBe(0);
  const heights = savedPaths()[0].points.map(({ height }) => height);
  expect(heights).toEqual([50 + by, 50 + by, 50 + by]);
  expect(savedPaths()[0].amount).toBe(path().amount);
  fireEvent.click(button("Undo"));
  await waitFor(() => expect(savedPaths()).toEqual([path()]));
});

it("has the numbers of the path in the panel", async () => {
  await open(path());
  fireEvent.click(await panel().findByRole("button", { name: "Path 1" }));
  type(field("Raise by"), "-30");
  type(field("Width"), "70");
  type(field("Width"), "0");
  type(field("Side slope width"), "20");
  type(field("Strength", "Rough edges"), "12");
  type(field("Size", "Rough edges"), "90");
  fireEvent.click(panel().getByRole("switch", { name: "Curved" }));
  await waitFor(() =>
    expect(savedPaths()).toEqual([
      path({
        ...{ amount: -30, width: 70, side: 20, curved: true },
        rough: { strength: 12, size: 90, seed: 1 },
      }),
    ]),
  );
  expect(shownAt(45)).toBeCloseTo(20, 1);
  expect(panel().queryByRole("status")).toBeNull();
  type(field("Raise by"), "-60");
  expect((await panel().findByRole("status")).textContent).toContain(
    "Min height",
  );
  fireEvent.click(panel().getByRole("radio", { name: "One height" }));
  await waitFor(() => type(field("Height"), "40"));
  await waitFor(() => expect(savedPaths()[0]).toMatchObject({ height: 40 }));
  expect(shownAt(45)).toBeCloseTo(40, 1);
});

it("draws the rough edge of the whole path once a drag sits still", async () => {
  const rough = { strength: 40, size: 64, seed: 1 };
  const points = [100, 300, 500, 700, 900].map((x, n) => ({
    ...{ x, z: n === 0 ? 100 : 160, height: 50 },
  }));
  await open(path({ rough, points, width: 100, side: 60 }));
  const drag = { id: "a", point: 0, by: { x: 0, z: 400 } };
  const now = () => m.view.liveHeights?.get()?.words.slice();
  // The first move lays all of it.
  act(() => tool().onDrag({ ...drag, by: { x: 0, z: 8 } }));
  act(() => tool().onDrag(drag));
  const first = now();
  await waitFor(() => expect(now()).not.toEqual(first));
  const whole = now();
  await act(async () => {
    tool().onDrag(null);
    tool().onDrop(drag);
  });
  await waitFor(() => expect(m.view.heightWords?.words).toEqual(whole));
});

it("gives Compile the path", async () => {
  await open(path());
  m.compile.mockResolvedValue({ smfPath: "/m/m.smf", outSuffix: "m" });
  await waitFor(() =>
    expect(button("Compile").getAttribute("aria-disabled")).not.toBe("true"),
  );
  fireEvent.click(button("Compile"));
  await waitFor(() => expect(m.compile).toHaveBeenCalled());
  expect(m.compile.mock.calls[0][0].patches).toMatchObject({
    ...{ folder: "/m", patches: [], landforms: [path()] },
  });
});

describe("the materials", () => {
  const choose = async (label: string, option: string) => {
    const box = () =>
      panel().getByRole<HTMLButtonElement>("combobox", { name: label });
    await waitFor(() => expect(box().disabled).toBe(false));
    fireEvent.click(box());
    fireEvent.click(screen.getByRole("option", { name: option }));
  };
  /** How much there is of a material at a place, as the 3D view has it. */
  const amountAt = (id: string, x: number, z: number) => {
    const { order, squares } = m.view.landformPaint ?? NO_PAINT;
    const [column, row] = [x, z].map((at) => Math.floor(at / 4));
    const square = squares.get(`${column >> 7},${row >> 7}`);
    const plane = order.indexOf(id);
    if (!square || plane < 0) return 0;
    return square[plane * PLANE + (row & 127) * 128 + (column & 127)] ?? 0;
  };
  const select = async () => {
    fireEvent.click(await panel().findByRole("button", { name: "Path 1" }));
  };

  it("are copied into the project and used in one step, and go with the path", async () => {
    await open(path({ side: 64 }));
    await select();
    await choose("Material", "Sand");
    await waitFor(() => expect(savedPaths()[0]?.material).toBe("sand"));
    expect(saved()?.materials?.list).toMatchObject([
      { id: "sand", picture: ".materials/sand.png" },
    ]);
    expect(m.saved).toHaveLength(1);
    await choose("Side material", "Soil");
    await waitFor(() => expect(savedPaths()[0]?.sideMaterial).toBe("soil"));
    expect(amountAt("sand", 360, 160)).toBe(255);
    expect(amountAt("soil", 360, 230)).toBeGreaterThan(200);
    await waitFor(() =>
      expect(m.view.materials).toMatchObject({
        ...{ cover: -1, planes: [0, 1], names: ["sand", "soil"] },
      }),
    );
    // Moved, it is in the new place only.
    await act(async () =>
      tool().onDrop({ id: "a", point: null, by: { x: 0, z: 400 } }),
    );
    await waitFor(() => expect(amountAt("sand", 360, 560)).toBe(255));
    expect(amountAt("sand", 360, 160) + amountAt("soil", 360, 230)).toBe(0);
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(amountAt("sand", 360, 160)).toBe(255));
    expect(amountAt("sand", 360, 560)).toBe(0);
    fireEvent.click(button("Undo"));
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(savedPaths()).toEqual([path({ side: 64 })]));
    expect(saved()?.materials).toBeUndefined();
    expect(m.view.landformPaint?.squares.size).toBe(0);
  });

  it("are laid without a change of height, and taken off with None", async () => {
    await open(path());
    await select();
    fireEvent.click(panel().getByRole("radio", { name: "None" }));
    await waitFor(() => expect(savedPaths()[0]?.mode).toBe("none"));
    expect(shownAt(45)).toBeCloseTo(50, 1);
    await choose("Material", "Rock");
    await waitFor(() => expect(amountAt("rock", 360, 160)).toBe(255));
    await choose("Material", "None");
    await waitFor(() => expect(savedPaths()[0]).not.toHaveProperty("material"));
    expect(amountAt("rock", 360, 160)).toBe(0);
  });

  it("are given to Compile", async () => {
    await open(path());
    await select();
    await choose("Material", "Sand");
    await waitFor(() => expect(savedPaths()[0]?.material).toBe("sand"));
    m.compile.mockResolvedValue({ smfPath: "/m/m.smf", outSuffix: "m" });
    await waitFor(() =>
      expect(button("Compile").getAttribute("aria-disabled")).not.toBe("true"),
    );
    fireEvent.click(button("Compile"));
    await waitFor(() => expect(m.compile).toHaveBeenCalled());
    const [{ patches, materials }] = m.compile.mock.calls[0];
    expect(patches.landforms).toEqual([path({ material: "sand" })]);
    expect(patches.materials).toMatchObject([{ id: "sand", detail: "shore" }]);
    // Those are for what covers the whole ground.
    expect(materials).toBeUndefined();
  });

  it("are only those that there is room for", async () => {
    const list = Array.from({ length: 17 }, (_, n) => ({
      ...{ id: `clay${n}`, name: `Clay ${n}`, picture: "c.png" },
      ...{ tileSize: 256, angle: 0, detail: "ground" },
    }));
    const others = list.slice(0, 16).map(({ id }, n) => ({
      ...path({ material: id }),
      ...{ id: `p${n}`, name: `Path ${n + 2}` },
    }));
    m.doc = {
      materials: { list },
      landforms: [path({ name: "Path 1" }), ...others],
    };
    await setup();
    await ready();
    await select();
    expect(panel().getByText(/16 materials/)).toBeTruthy();
    fireEvent.click(panel().getByRole("combobox", { name: "Material" }));
    // With None.
    expect(screen.getAllByRole("option")).toHaveLength(17);
    expect(screen.queryByRole("option", { name: "Clay 16" })).toBeNull();
  });
});
