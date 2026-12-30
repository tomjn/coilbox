// @vitest-environment happy-dom
/**
 * The Ramp tool on the Compile page (issue #7356): what a drag shows and does to the
 * document, the fields of the panel, and what Compile and the 3D view are given.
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
import type { HeightWords } from "../heightGrid";
import type { LiveHeights } from "../liveHeights";
import type { MapDoc, Ramp } from "../mapDoc";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";
import type { PlacedLandformsOptions } from "./components/usePlacedLandforms";
import type { RampEditing } from "./components/useRampEditing";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  doc: null as object | null,
  saved: [] as string[],
  compile: vi.fn(),
  write: vi.fn(),
  read: vi.fn(),
  tool: null as null | RampEditing,
  placed: null as null | PlacedLandformsOptions,
  /** What the 3D view is given. */
  view: {} as {
    heightWords?: HeightWords | null;
    minHeight?: number;
    maxHeight?: number;
    liveHeights?: LiveHeights;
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
vi.mock("@/downloads/config", () => ({
  useWriteRoot: () => ({ path: "/spring/maps" }),
}));
vi.mock("./components/MapPreview3D", () => ({
  MapPreview3D: (props: typeof m.view) => {
    m.view = props;
    return null;
  },
}));
vi.mock("./components/useRampEditing", async (original) => ({
  ...(await original<object>()),
  useRampEditing: (opts: RampEditing) => {
    m.tool = opts;
  },
}));
vi.mock("./components/usePlacedLandforms", async (original) => {
  const { usePlacedLandforms } =
    await original<typeof import("./components/usePlacedLandforms")>();
  return {
    usePlacedLandforms: (...given: Parameters<typeof usePlacedLandforms>) => {
      m.placed = given[0];
      return usePlacedLandforms(...given);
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
  fireEvent.click(screen.getByRole("button", { name: "Ramp" }));
  await waitFor(() =>
    expect(document.getElementById("compile-tool")).toBeTruthy(),
  );
}

const button = (name: string | RegExp) =>
  screen.getByRole<HTMLButtonElement>("button", { name });
const panel = () =>
  within(document.getElementById("compile-tool") as HTMLElement);
/** The document as it was last saved. */
const saved = (): MapDoc | undefined => {
  const text = m.saved.at(-1);
  return text ? JSON.parse(text) : undefined;
};
const savedRamps = () => (saved()?.landforms ?? []) as Ramp[];
const tool = () => m.tool as RampEditing;
/** Draws a ramp from sample 20 to sample 45 of row 20, as a drag does. */
const draw = async (over = {}) => {
  await waitFor(() => expect(m.tool?.active).toBe(true));
  const { heights } = tool();
  if (!heights) throw new Error("no ground");
  const make = {
    ...{ from: { x: 160, z: 160 }, to: { x: 360.4, z: 160 }, ground: heights },
    ...over,
  };
  act(() => tool().onDrag({ make }));
  return { make };
};
const drop = (drag: Parameters<RampEditing["onDrop"]>[0]) =>
  act(async () => {
    tool().onDrag(null);
    tool().onDrop(drag);
  });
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
const ramp = (over: Partial<Ramp> = {}): Ramp => ({
  ...{ id: "a", kind: "ramp", width: 128, side: 0, runIn: 0, runOut: 0 },
  from: { x: 160, z: 160, height: 50 },
  to: { x: 360, z: 160, height: 90 },
  ...over,
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  Object.assign(m, { doc: null, saved: [], tool: null, placed: null });
  m.compile.mockReset();
  m.heightFile.mockClear();
});

it("shows the angle of the sides of a ramp between decks, and changes it", async () => {
  m.doc = { landforms: [ramp({ bank: 1 })] };
  await setup();
  await waitFor(() => expect(m.tool?.active).toBe(true));
  act(() => tool().onSelect("a"));
  const angle = screen.getByRole<HTMLInputElement>("textbox", {
    name: "Side angle",
  });
  expect(angle.value).toBe("45");
  expect(
    screen.queryByRole("textbox", { name: "Side slope width" }),
  ).toBeNull();
  type(angle, "90");
  expect(m.saved).toEqual([]);
  type(angle, "60");
  await waitFor(() => expect(saved()?.landforms).toHaveLength(1));
  expect(savedRamps()[0].bank).toBeCloseTo(Math.sqrt(3), 6);
});

describe("a drag", () => {
  it("on bare ground makes a ramp on the ground there, as one step", async () => {
    await setup();
    const drag = await draw();
    expect(m.saved).toEqual([]);
    await drop(drag);
    await waitFor(() => expect(saved()?.landforms).toHaveLength(1));
    expect(saved()?.landforms?.[0]).toMatchObject({
      ...{ kind: "ramp", name: "Ramp 1" },
      ...{ width: 160, side: 64, runIn: 64, runOut: 64 },
      from: { x: 160, z: 160, height: 50 },
      to: { x: 360, z: 160, height: 50 },
    });
    expect(tool().selected).toBe(saved()?.landforms?.[0].id);
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(saved()?.landforms).toBeUndefined());
    expect(button("Undo").disabled).toBe(true);
  });

  it("of an end shows the ground at once, and the document hears of it at the end", async () => {
    m.doc = { landforms: [ramp()] };
    await setup();
    await waitFor(() => expect(shownAt(45)).toBeCloseTo(90, 1));
    const drag = { id: "a", part: "to", by: { x: 200, z: 0 } } as const;
    act(() => tool().onDrag(drag));
    expect(shownAt(45)).toBeCloseTo(70, 1);
    expect(shownAt(70)).toBeCloseTo(90, 1);
    expect(m.saved).toEqual([]);
    // Given up.
    act(() => tool().onDrag(null));
    expect(shownAt(45)).toBeCloseTo(90, 1);
    expect(shownAt(70)).toBeCloseTo(50, 1);
    await drop(drag);
    expect(shownAt(70)).toBeCloseTo(90, 1);
    await waitFor(() =>
      expect(saved()?.landforms).toEqual([
        ramp({ to: { x: 560, z: 160, height: 90 } }),
      ]),
    );
  });

  it("does the same to the copy on the other side", async () => {
    m.doc = { symmetry: "eastWest" };
    await setup();
    await drop(await draw());
    await waitFor(() => expect(saved()?.landforms).toHaveLength(2));
    const [own, copy] = savedRamps();
    expect(copy.group).toBe(own.group);
    expect([own.name, copy.name]).toEqual(["Ramp 1", "Ramp 2"]);
    expect(copy.to).toEqual({ x: 1024 - 360, z: 160, height: 50 });
    act(() => tool().onSelect(copy.id));
    type(panel().getByRole("textbox", { name: "Width" }), "70");
    await waitFor(() =>
      expect(saved()?.landforms).toMatchObject([{ width: 70 }, { width: 70 }]),
    );
    fireEvent.click(panel().getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(saved()?.landforms).toBeUndefined());
  });
});

describe("the panel", () => {
  const select = async (...landforms: Ramp[]) => {
    m.doc = { landforms };
    await setup();
    fireEvent.click(
      await panel().findByRole("button", { name: `Ramp ${landforms.length}` }),
    );
  };

  it("has the sizes and the two ends of the selected ramp", async () => {
    await select(ramp());
    const field = (name: string) => panel().getByRole("textbox", { name });
    type(field("Side slope width"), "20");
    type(field("Run in"), "30");
    type(field("Run out"), "40");
    type(field("Width"), "0");
    const end = within(panel().getByRole("group", { name: "End" }));
    type(end.getByRole("textbox", { name: "Height" }), "80");
    type(end.getByRole("textbox", { name: "X" }), "5000");
    await waitFor(() =>
      expect(saved()?.landforms).toEqual([
        ramp({
          ...{ side: 20, runIn: 30, runOut: 40 },
          to: { x: 1024, z: 160, height: 80 },
        }),
      ]),
    );
  });

  it("says when the ramp goes past the range", async () => {
    await select(ramp());
    expect(panel().queryByRole("status")).toBeNull();
    const end = within(panel().getByRole("group", { name: "End" }));
    type(end.getByRole("textbox", { name: "Height" }), "120");
    expect((await panel().findByRole("status")).textContent).toContain(
      "Max height",
    );
  });

  it("puts one over another, the top one first", async () => {
    await select(ramp(), ramp({ id: "b" }));
    fireEvent.click(panel().getByRole("button", { name: "Move Ramp 2 down" }));
    await waitFor(() =>
      expect(saved()?.landforms?.map(({ id }) => id)).toEqual(["b", "a"]),
    );
  });

  it("has the names that the ramps have in the file", async () => {
    const second = ramp({ id: "b", name: "Ramp 1" });
    m.doc = { landforms: [ramp({ name: "Ramp 2" }), second] };
    await setup();
    const list = await panel().findByRole("list");
    const names = () =>
      within(list)
        .getAllByRole("listitem")
        .map((one) => one.textContent);
    expect(names()).toEqual(["Ramp 1", "Ramp 2"]);
    fireEvent.click(panel().getByRole("button", { name: "Move Ramp 1 down" }));
    expect(names()).toEqual(["Ramp 2", "Ramp 1"]);
  });

  it("says what is missing", async () => {
    await setup({ minh: "" });
    expect(
      await panel().findByText("Needs a Min height, under Terrain."),
    ).toBeTruthy();
    expect(m.tool?.active).toBe(false);
  });
});

it("draws the ramps of the preview of Make symmetric while there is one", async () => {
  const words = new Uint16Array(129 * 129).fill(32768);
  vi.stubGlobal("fetch", async () => ({
    arrayBuffer: async () => words.buffer,
  }));
  // Its middle is just east of the axis, so it goes.
  const across = ramp({
    from: { x: 440, z: 160, height: 50 },
    to: { x: 600, z: 160, height: 90 },
  });
  m.doc = { symmetry: "eastWest", landforms: [across] };
  await setup();
  await waitFor(() => expect(m.tool?.active).toBe(true));
  expect(m.placed?.shown).toBeNull();
  fireEvent.click(button("Symmetry"));
  const make = await screen.findByRole("button", { name: "Make symmetric" });
  await waitFor(() => expect(make).toHaveProperty("disabled", false));
  fireEvent.click(make);
  await screen.findByRole("button", { name: "Keep" });
  await waitFor(() => expect(m.placed?.shown).toBeTruthy());
  expect(m.placed?.shown?.doc.landforms).toBeUndefined();
  expect(m.placed?.doc.landforms).toHaveLength(1);
  fireEvent.click(button("Cancel"));
  await waitFor(() => expect(m.placed?.shown).toBeNull());
  vi.unstubAllGlobals();
});

describe("what the other parts are given", () => {
  const compile = async () => {
    m.compile.mockResolvedValue({ smfPath: "/m/m.smf", outSuffix: "m" });
    await waitFor(() =>
      expect(button("Compile").getAttribute("aria-disabled")).not.toBe("true"),
    );
    fireEvent.click(button("Compile"));
    await waitFor(() => expect(m.compile).toHaveBeenCalled());
    return m.compile.mock.calls[0][0].patches;
  };

  it("is the ramps for Compile, and nothing without any", async () => {
    m.doc = { landforms: [ramp()] };
    await setup();
    expect(await compile()).toMatchObject({
      ...{ folder: "/m", patches: [], landforms: [ramp()] },
    });
    cleanup();
    m.compile.mockReset();
    m.doc = null;
    await setup();
    expect(await compile()).toBeUndefined();
  });

  it("is the ramps for the file of heights", async () => {
    m.doc = { landforms: [ramp()] };
    await setup();
    await waitFor(() => expect(m.heightFile).toHaveBeenCalled());
    expect(m.heightFile.mock.calls[0][0]).toMatchObject({
      tiles: { patches: { folder: "/m", patches: [], landforms: [ramp()] } },
    });
  });

  it("is ramps as far up as the sea goes down", async () => {
    m.doc = { landforms: [ramp()] };
    await setup();
    const [terrain] = screen.getAllByRole("button", { name: /^Terrain/ });
    fireEvent.click(terrain);
    const sea = await screen.findByRole("slider", { name: "Sea level" });
    sea.focus();
    fireEvent.keyDown(sea, { key: "ArrowRight" });
    await waitFor(() => expect(saved()?.landforms).toBeTruthy());
    const [{ from, to }] = savedRamps();
    const by = m.view.minHeight ?? 0;
    expect(by).not.toBe(0);
    expect([from.height, to.height]).toEqual([50 + by, 90 + by]);
    expect(shownAt(45)).toBeCloseTo(90 + by, 1);
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(saved()?.landforms).toEqual([ramp()]));
  });
});
