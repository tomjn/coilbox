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
  /** Whether the view is told that Escape does not end full screen. */
  keepExpanded: false,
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
  mcInspectProject: () => Promise.reject(new Error("not mocked")),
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
  mcReadOverlays: async () => ({ files: [] }),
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
    MapPreview3D: ({
      onScene,
      keepExpanded,
    }: {
      onScene: (scene: unknown) => void;
      keepExpanded: boolean;
    }) => {
      m.keepExpanded = keepExpanded;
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
    controls: Object.assign(new THREE.EventDispatcher(), {
      enabled: true,
      target: new THREE.Vector3(),
      update: () => {},
    }),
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
  overlays: [
    {
      ...{ key: "oil", color: "#38bdf8", kinds: [] },
      points: [
        { x: 400, z: 896, rot: 0 },
        { x: 624, z: 896, rot: 0 },
      ],
    },
  ],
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
    ...{ name: "Points", at: { x: 400, z: 896 }, step: 16 },
    places: (doc) => xs(doc.overlays?.[0].points),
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
/** One press that is held down for this many more. */
const hold = (name: string, repeats: number) => {
  key(name);
  for (let n = 0; n < repeats; n++)
    fireEvent.keyDown(document.body, { key: name, repeat: true });
  fireEvent.keyUp(document.body, { key: name });
};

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

const pointer = (type: string, { x, z }: MapPoint) =>
  act(() => {
    dom.dispatchEvent(
      new PointerEvent(type, {
        ...{ clientX: pixel(x), clientY: pixel(z), button: 0, pointerId: 1 },
        ...{ bubbles: true, cancelable: true },
      }),
    );
  });
function click(at: MapPoint) {
  pointer("pointerdown", at);
  pointer("pointerup", at);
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

  it("makes one step of a key held down, and two of two presses", async () => {
    await setup(name);
    click(at);
    hold("ArrowLeft", 1);
    await saved([west - 2 * step, east + 2 * step]);
    hold("ArrowRight", 1);
    await saved([west, east]);
    fireEvent.click(button("Undo"));
    await saved([west - 2 * step, east + 2 * step]);
    fireEvent.click(button("Undo"));
    await saved([west, east]);
    expect(button("Undo").disabled).toBe(true);
    fireEvent.click(button("Redo"));
    await saved([west - 2 * step, east + 2 * step]);
    fireEvent.click(button("Redo"));
    await saved([west, east]);
    expect(button("Redo").disabled).toBe(true);
  });

  it("takes an Escape held down for one", async () => {
    await setup(name);
    click(at);
    hold("Escape", 3);
    expect(selection()).toBeNull();
    expect(isOn(name)).toBe("true");
    hold("Escape", 3);
    expect(isOn(name)).toBe("false");
  });

  it("keeps full screen until the tool is left", async () => {
    await setup(name);
    expect(m.keepExpanded).toBe(true);
    key("Escape");
    expect(m.keepExpanded).toBe(false);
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

it("keeps the steps before a key that is held for long", async () => {
  await setup("Metal");
  click({ x: 160, z: 160 });
  key("Delete");
  click({ x: 700, z: 900 });
  // More than either history keeps.
  hold("ArrowUp", 110);
  const spots = () =>
    (JSON.parse(m.saved.at(-1) ?? "{}") as MapDoc).metalSpots?.length;
  for (const left of [2, 0, 2]) {
    fireEvent.click(button("Undo"));
    await waitFor(() => expect(spots()).toBe(left));
  }
  expect(button("Undo").disabled).toBe(true);
});

it.each([
  ["Metal", null],
  ["Start boxes", "Add box"],
])(
  "%s: Escape with the button down is no click after it",
  async (name, add) => {
    await setup(name);
    if (add) {
      fireEvent.click(button(add));
      click({ x: 300, z: 300 });
    }
    pointer("pointerdown", { x: 700, z: 900 });
    key("Escape");
    // The first Escape leaves Metal, which has nothing selected.
    if (!add) fireEvent.click(rail(name));
    pointer("pointerup", { x: 700, z: 900 });
    await act(async () => new Promise((done) => setTimeout(done, 450)));
    expect(m.saved).toEqual([]);
  },
);

it("stops adding start points with the button down, and adds none", async () => {
  await setup("Start boxes");
  click({ x: 192, z: 704 });
  fireEvent.click(button("Add start point"));
  pointer("pointerdown", { x: 170, z: 700 });
  key("Escape");
  pointer("pointerup", { x: 170, z: 700 });
  expect(panel().queryByRole("list", { name: "Start points" })).toBeNull();
  // The box was not picked again by the click.
  key("Escape");
  expect(isOn("Start boxes")).toBe("false");
});

it("drops a scatter stroke first, and then what is selected", async () => {
  await setup("Features");
  fireEvent.click(panel().getByRole("radio", { name: "Scatter" }));
  fireEvent.click(panel().getByRole("button", { name: "Pick a feature" }));
  fireEvent.click(
    within(await screen.findByRole("dialog")).getByRole("button", {
      name: /rock/,
    }),
  );
  fireEvent.click(panel().getByRole("switch", { name: "Keep out of water" }));
  fireEvent.click(panel().getByRole("button", { name: /^rock\s*2$/ }));
  expect(selection()).toBeTruthy();
  pointer("pointerdown", { x: 400, z: 400 });
  pointer("pointermove", { x: 600, z: 400 });
  key("Escape");
  expect(selection()).toBeTruthy();
  pointer("pointerup", { x: 600, z: 400 });
  expect(selection()).toBeTruthy();
  key("Escape");
  expect(selection()).toBeNull();
  expect(isOn("Features")).toBe("true");
  key("Escape");
  expect(isOn("Features")).toBe("false");
  expect(m.saved).toEqual([]);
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

  /** One that is changed after it is put down is dropped like any other. */
  const dropped = (name: string) => {
    key("Escape");
    expect(selection()).toBeTruthy();
    key("ArrowRight");
    key("Escape");
    expect(selection()).toBeNull();
    expect(isOn(name)).toBe("true");
    key("Escape");
    expect(isOn(name)).toBe("false");
  };

  it("drops a feature that was moved since it was put down", async () => {
    await setup("Features");
    fireEvent.click(panel().getByRole("button", { name: "Pick a feature" }));
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: /rock/,
      }),
    );
    click({ x: 300, z: 900 });
    dropped("Features");
  });

  it("drops a tile that was moved since it was put down", async () => {
    await setup("Tiles");
    fireEvent.click(await panel().findByRole("button", { name: /flat-01/ }));
    await act(async () => {});
    click({ x: 64, z: 960 });
    await waitFor(() => expect(m.saved).toHaveLength(1));
    dropped("Tiles");
  });

  it("drops a start point that was moved since the adding was stopped", async () => {
    await setup("Start boxes");
    click({ x: 192, z: 704 });
    fireEvent.click(button("Add start point"));
    click({ x: 170, z: 700 });
    dropped("Start boxes");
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

describe("a key for each tool", () => {
  const picked = async (letter: string, init: object = {}) => {
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: letter,
      ...init,
    });
    await act(async () => {});
  };
  const holdOn = (type: string, buttons: number, on: EventTarget = dom) =>
    act(() => {
      on.dispatchEvent(
        new PointerEvent(type, {
          ...{ button: 0, buttons, pointerId: 1, bubbles: true },
        }),
      );
    });
  const add = (html: string) => {
    const host = document.createElement("div");
    host.innerHTML = html;
    document.body.appendChild(host);
    return host.firstElementChild as HTMLElement;
  };

  it("picks every tool, with Shift or Caps Lock too", async () => {
    await setup("Select");
    for (const [letter, name] of [
      ["t", "Tiles"],
      ["P", "Patches"],
      ["m", "Metal"],
      ["o", "Points"],
      ["f", "Features"],
      ["b", "Start boxes"],
      ["r", "Measure"],
      ["l", "Sun"],
      ["v", "Select"],
    ]) {
      await picked(letter);
      expect(isOn(name)).toBe("true");
    }
  });

  it.each([
    { ctrlKey: true },
    { metaKey: true },
    { altKey: true },
    { repeat: true },
  ])("leaves %o alone", async (init) => {
    await setup("Select");
    await picked("m", init);
    expect(isOn("Select")).toBe("true");
  });

  it("gives the letters to a field and to a closed list", async () => {
    await setup("Select");
    for (const html of [
      "<input />",
      "<textarea></textarea>",
      '<button role="combobox">List</button>',
    ]) {
      const at = add(html);
      act(() => at.focus());
      await picked("m");
      expect(isOn("Select")).toBe("true");
      at.parentElement?.remove();
    }
  });

  it.each(["radio", "slider", "separator"])(
    "works with the focus on a %s",
    async (role) => {
      await setup("Select");
      const at = add(`<div role="${role}group"><button></button></div>`);
      at.setAttribute("role", role === "radio" ? "radiogroup" : role);
      act(() => (at.firstElementChild as HTMLElement).focus());
      await picked("m");
      expect(isOn("Metal")).toBe("true");
    },
  );

  it.each([
    '<div role="dialog"></div>',
    '<div role="alertdialog"></div>',
    '<div role="listbox"></div>',
    '<div role="menu"></div>',
    '<div data-slot="sidebar-popover"></div>',
    '<div data-slot="sidebar-reveal-panel"></div>',
  ])("does nothing while %s is open", async (html) => {
    await setup("Select");
    const open = add(html);
    await picked("m");
    expect(isOn("Select")).toBe("true");
    open.parentElement?.remove();
    await picked("m");
    expect(isOn("Metal")).toBe("true");
  });

  it("works with the sidebar that is put away", async () => {
    await setup("Select");
    add('<div data-slot="sidebar-reveal-panel" inert></div>');
    await picked("m");
    expect(isOn("Metal")).toBe("true");
  });

  it.each([
    ["pointerup", () => holdOn("pointerup", 0, window)],
    ["pointercancel", () => holdOn("pointercancel", 0, window)],
    ["a move with no button", () => holdOn("pointermove", 0, window)],
    ["leaving the window", () => fireEvent.blur(window)],
  ])("waits for a drag, which ends with %s", async (_, end) => {
    await setup("Select");
    holdOn("pointerdown", 1);
    holdOn("pointermove", 1);
    await picked("m");
    expect(isOn("Select")).toBe("true");
    end();
    await picked("m");
    expect(isOn("Metal")).toBe("true");
  });
});
