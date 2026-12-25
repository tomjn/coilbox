// @vitest-environment happy-dom
/**
 * Escape, the arrow keys, Delete and undo in the tools that place things (issue #6697),
 * which are the same in all of them. The tools are the real ones, gestures included. The 3D
 * view is a stand-in that hands the page a camera looking straight down at a 1024 by 1024
 * map, as in `CompilePage.boxes.dom.test.tsx`.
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
import * as THREE from "three";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { MapScene3D } from "@/lib/mapScene";
import type { MapDoc, MapPoint } from "../mapDoc";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  doc: null as object | null,
  saved: [] as string[],
  handle: null as unknown,
  types: [
    {
      ...{ name: "rock", footprintX: 1, footprintZ: 1, metal: 0, energy: 0 },
      ...{ reclaimable: false, blocking: false },
    },
  ],
  set: {
    id: "demo",
    set: {
      ...{ id: "demo", name: "Demo" },
      tiles: [
        {
          ...{ id: "flat", name: "flat-01", world: "Demo" },
          ...{ sizeX: 128, sizeZ: 128, baseHeight: 10, lowest: 0, highest: 20 },
          ...{ features: [], source: "", licence: "" },
        },
      ],
    },
    damaged: {},
  },
}));

vi.mock("./components/TestPlayButton", () => ({ TestPlayButton: () => null }));
vi.mock("../bindings", () => ({
  mcProbe: async () => ({ available: true, compile: true, decompile: true }),
  mcReadMapinfo: async () => ({}),
  mcReadMapinfoForm: async () => ({ form: null }),
  mcReadMapinfoSettings: async () => ({ settings: [] }),
  mcReadStartBoxes: async () => ({ boxes: null }),
  mcFileStamps: async () => ({ stamps: [] }),
  mcWriteTileHeights: async () => ({ path: "", minHeight: 0, maxHeight: 1 }),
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
  mcProjectTiles: async () => ({ sets: [m.set] }),
  mcGroundTextures: async () => ({ layers: [], closeUp: null, foreign: [] }),
  mcGroundWeights: async () => ({ dataUrl: null }),
  mcCleanPatches: async () => ({ removed: [] }),
}));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage = () => {};
  },
}));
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
    ...{ types: m.types, typesLoading: false, source: null, custom: [] },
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
vi.mock("../usePatchArt", () => {
  const art = { texture: null, pictures: new Map(), faults: [] };
  return { usePatchArt: () => ({ ...art, show: () => {} }) };
});
vi.mock("../tilePictures", async (original) => ({
  ...(await original<object>()),
  tilePicture: async () => "data:,",
  tileView: async () => ({
    image: {},
    relief: {
      ...{ words: new Uint16Array(17 * 17), columns: 17 },
      ...{ lowest: 0, highest: 1 },
    },
  }),
}));
vi.mock("./components/useTileLayer", () => ({
  useTileLayer: () => ({ loose: () => {} }),
}));
vi.mock("@/downloads/config", () => ({
  useWriteRoot: () => ({ path: "/spring/maps" }),
}));
vi.mock("./components/MapPreview3D", async () => {
  const { useEffect } = await import("react");
  return {
    MapPreview3D: ({ onScene }: { onScene: (scene: unknown) => void }) => {
      useEffect(() => onScene(m.handle), []);
      return null;
    },
  };
});
vi.mock("./components/useStartPositionDrag", () => ({
  useStartPositionDrag: () => {},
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

const WORLD = 1024;
const SCALE = 0.01;
const SIZE = 1000;
const HEIGHT = 15;

/** The pixel where a map position lies, from the camera `scene` sets up. */
const pixel = (elmos: number) =>
  SIZE / 2 +
  ((elmos - WORLD / 2) * SCALE * (SIZE / 2)) / (HEIGHT * Math.tan(Math.PI / 8));

let dom: HTMLCanvasElement;

function scene() {
  dom = document.createElement("canvas");
  document.body.appendChild(dom);
  dom.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: SIZE, height: SIZE }) as DOMRect;
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
  camera.up.set(0, 0, -1);
  camera.position.set(0, HEIGHT, 0);
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();
  const all = new THREE.Scene();
  return {
    scene: all,
    renderer: {
      domElement: dom,
      getSize: (v: THREE.Vector2) => v.set(SIZE, SIZE),
    },
    camera,
    controls: { enabled: true, target: new THREE.Vector3(), update: () => {} },
    scale: SCALE,
    planeWidth: WORLD * SCALE,
    planeDepth: WORLD * SCALE,
    render: () => {
      all.updateMatrixWorld(true);
      camera.updateMatrixWorld(true);
    },
  } as unknown as MapScene3D;
}

const box = (west: number, name: string) => ({
  ...{ nameLong: name, nameShort: name[0], startPoints: [] },
  boxes: [
    [
      { x: west, z: 640 },
      { x: west + 128, z: 640 },
      { x: west + 128, z: 768 },
      { x: west, z: 768 },
    ],
  ],
});
const patch = { name: "Photo", picture: ".patches/a.png", z: 448, blend: 0 };
const tile = { set: "demo", tile: "flat", z: 256, height: 10 };

/** One of each on the west side, and its copy on the east side. */
const DOC = {
  symmetry: "eastWest",
  tiles: [
    { id: "t1", x: 256, ...tile },
    { id: "t2", x: 640, ...tile, mirror: true },
  ],
  patches: [
    { id: "p1", x: 200, ...patch, sizeX: 64, sizeZ: 64, angle: 0 },
    {
      id: "p2",
      x: 824,
      ...patch,
      sizeX: 64,
      sizeZ: 64,
      angle: 0,
      mirror: true,
    },
  ],
  metalSpots: [
    { x: 160, z: 160, metal: 2 },
    { x: 864, z: 160, metal: 2 },
  ],
  features: [
    { name: "rock", x: 100, z: 560, rot: 0 },
    { name: "rock", x: 924, z: 560, rot: 0 },
  ],
  startBoxes: [box(128, "West"), box(768, "East")],
};

interface Tool {
  name: string;
  /** Where to click the one on the west side. */
  at: MapPoint;
  /** How far an arrow key moves it. */
  step: number;
  /** How far from the west edge each of them is. */
  places: (doc: MapDoc) => number[];
}
const xs = (all: { x: number }[] | undefined) => (all ?? []).map(({ x }) => x);
const TOOLS: Tool[] = [
  {
    ...{ name: "Tiles", at: { x: 320, z: 320 }, step: 128 },
    places: (doc) => xs(doc.tiles),
  },
  {
    ...{ name: "Patches", at: { x: 200, z: 448 }, step: 8 },
    places: (doc) => xs(doc.patches),
  },
  {
    ...{ name: "Metal", at: { x: 160, z: 160 }, step: 16 },
    places: (doc) => xs(doc.metalSpots),
  },
  {
    ...{ name: "Features", at: { x: 100, z: 560 }, step: 8 },
    places: (doc) => xs(doc.features),
  },
  {
    ...{ name: "Start boxes", at: { x: 192, z: 704 }, step: 16 },
    places: (doc) =>
      doc.startBoxes.map(({ boxes }) => Math.min(...xs(boxes[0]))),
  },
];

configure({ asyncUtilTimeout: 15_000 });

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

const button = (name: string | RegExp) =>
  screen.getByRole<HTMLButtonElement>("button", { name });
const panel = () =>
  within(document.getElementById("compile-tool") as HTMLElement);
const rail = (name: string) =>
  screen
    .getAllByRole("button", { name })
    .find((one) => one.closest("[data-slot=button-group]")) as HTMLElement;
const isOn = (name: string) => rail(name).getAttribute("aria-pressed");
const key = (name: string, target: Element = document.body) =>
  fireEvent.keyDown(target, { key: name });

async function setup(tool: string, doc: object = DOC) {
  m.doc = doc;
  m.handle = scene();
  m.draft = {
    maintexture: "/m/texture.png",
    // The field says how large the texture is.
    openSections: ["texture", "symmetry"],
    outDir: "/m",
    outSuffix: "m",
    advanced: {
      ...defaultAdvanced,
      heightmap: "/m/heightmap.png",
      minh: "0",
      maxh: "100",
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
  // The document is read before a tool can change anything.
  await act(async () => {});
  fireEvent.click(rail(tool));
  await act(async () => new Promise((done) => setTimeout(done, 20)));
}

function click({ x, z }: MapPoint) {
  for (const type of ["pointerdown", "pointerup"])
    act(() => {
      dom.dispatchEvent(
        new PointerEvent(type, {
          ...{ clientX: pixel(x), clientY: pixel(z), button: 0, pointerId: 1 },
          ...{ bubbles: true, cancelable: true },
        }),
      );
    });
}

const selection = () =>
  panel().queryByRole("button", { name: "Clear selection" });

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  localStorage.clear();
  m.saved = [];
});

describe.each(TOOLS)("$name", ({ name, at, step, places }) => {
  const saved = (want: number[]) =>
    waitFor(() =>
      expect(places(JSON.parse(m.saved.at(-1) ?? "null") as MapDoc)).toEqual(
        want,
      ),
    );
  const [west, east] = places(DOC as unknown as MapDoc);

  it.each([true, false])(
    "moves and deletes with the keys, each as one step, with Mirror %s",
    async (mirror) => {
      await setup(name);
      if (!mirror)
        fireEvent.click(
          screen.getByRole("switch", { name: "Mirror what I place" }),
        );
      click(at);
      expect(selection()).toBeTruthy();
      key("ArrowRight");
      await saved([west + step, mirror ? east - step : east]);
      fireEvent.click(button("Undo"));
      await saved([west, east]);
      expect(button("Undo").disabled).toBe(true);
      key("ArrowLeft");
      await saved([west - step, mirror ? east + step : east]);
      fireEvent.click(button("Undo"));
      key("Delete");
      await saved(mirror ? [] : [east]);
      expect(selection()).toBeNull();
      fireEvent.click(button("Undo"));
      await saved([west, east]);
      expect(button("Undo").disabled).toBe(true);
      // The button does the same.
      click(at);
      fireEvent.click(panel().getByRole("button", { name: "Delete" }));
      await saved(mirror ? [] : [east]);
    },
  );

  it("drops the selection with one Escape, and leaves the tool with the next", async () => {
    await setup(name);
    click(at);
    expect(selection()).toBeTruthy();
    key("Escape");
    expect(isOn(name)).toBe("true");
    expect(selection()).toBeNull();
    key("Escape");
    expect(isOn(name)).toBe("false");
    expect(m.saved).toEqual([]);
  });

  it("leaves with one Escape when nothing is selected", async () => {
    await setup(name);
    key("Escape");
    expect(isOn(name)).toBe("false");
  });

  it("saves a field that Escape is pressed in, and drops the selection", async () => {
    await setup(name);
    click(at);
    const label = name === "Start boxes" ? "Long name" : "X";
    const field = panel().getByRole("textbox", { name: label });
    act(() => field.focus());
    fireEvent.change(field, { target: { value: "384" } });
    key("Escape", field);
    expect(isOn(name)).toBe("true");
    expect(selection()).toBeNull();
    await waitFor(() => expect(m.saved.at(-1)).toContain("384"));
  });
});

describe("with something in hand", () => {
  const twice = (name: string, label: string) => {
    expect(selection()).toBeNull();
    expect(panel().getByRole("button", { name: label })).toBeTruthy();
    key("Escape");
    expect(isOn(name)).toBe("true");
    expect(panel().queryByRole("button", { name: label })).toBeNull();
    key("Escape");
    expect(isOn(name)).toBe("false");
  };

  it("puts down a feature, with the one placed last selected", async () => {
    await setup("Features");
    fireEvent.click(panel().getByRole("button", { name: "Pick a feature" }));
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: /rock/,
      }),
    );
    click({ x: 300, z: 900 });
    // The keys are not for the one that was just placed.
    key("Delete");
    key("ArrowLeft");
    await waitFor(() =>
      expect(xs(JSON.parse(m.saved.at(-1) ?? "{}").features)).toEqual([
        100, 924, 300, 724,
      ]),
    );
    twice("Features", "Put down");
    // It is still selected when the tool is chosen again.
    fireEvent.click(rail("Features"));
    expect(
      panel().getByRole<HTMLInputElement>("textbox", { name: "X" }).value,
    ).toBe("300");
  });

  it("puts down a tile, with the one placed last selected", async () => {
    await setup("Tiles");
    fireEvent.click(await panel().findByRole("button", { name: /flat-01/ }));
    await act(async () => {});
    click({ x: 64, z: 960 });
    await waitFor(() =>
      expect(xs(JSON.parse(m.saved.at(-1) ?? "{}").tiles)).toEqual([
        256, 640, 0, 896,
      ]),
    );
    twice("Tiles", "Put down");
  });

  it("stops drawing a box, and the corners go", async () => {
    await setup("Start boxes");
    fireEvent.click(button("Add box"));
    click({ x: 300, z: 300 });
    expect(panel().getByText("1 corner")).toBeTruthy();
    twice("Start boxes", "Stop adding");
    expect(m.saved).toEqual([]);
  });

  it("stops adding start points, with the last one selected", async () => {
    await setup("Start boxes");
    click({ x: 192, z: 704 });
    fireEvent.click(button("Add start point"));
    click({ x: 170, z: 700 });
    // Neither moves nor deletes the box or the point.
    key("Delete");
    key("ArrowLeft");
    expect(
      panel().getByText("Start point 1: X 170, Z 700").closest("button"),
    ).toBeNull();
    key("Escape");
    expect(panel().getByText("West, start point 1")).toBeTruthy();
    key("Escape");
    expect(isOn("Start boxes")).toBe("false");
    fireEvent.click(rail("Start boxes"));
    key("ArrowRight");
    await waitFor(() =>
      expect(
        (JSON.parse(m.saved.at(-1) ?? "{}") as MapDoc).startBoxes.map(
          ({ startPoints }) => xs(startPoints),
        ),
      ).toEqual([[186], [838]]),
    );
  });
});
