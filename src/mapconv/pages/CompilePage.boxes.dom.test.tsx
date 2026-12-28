// @vitest-environment happy-dom
/**
 * The Start boxes tool on the Compile page (issue #6078): a box drawn by clicks
 * or by a drag, its mirrored copy, start points, the offer to take the map's own
 * boxes, the start positions filled from start points, undo, and the file
 * written on Compile.
 *
 * The tool is the real one, gestures and layer included. The 3D view is a
 * stand-in that hands the page a camera looking straight down at a 1024 by 1024
 * map, so a press lands where `pixel` says. Only the renderer is missing.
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
import type { MapScene3D } from "@/lib/mapScene";
import type { StartBox } from "../mapDoc";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  settings: {} as Record<string, unknown>,
  docText: null as string | null,
  written: null as string | null,
  mapBoxes: null as unknown[] | null,
  writeBoxes: vi.fn(),
  removeBoxes: vi.fn(),
  handle: null as unknown,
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
  mcCompile: async () => ({ smfPath: "/m/m.smf", outSuffix: "m" }),
  mcInstallMap: async () => ({ installed: true }),
  mcOpenPath: async () => {},
  mcPackMap: async () => ({}),
  mcReadTeams: async () => ({ teams: [] }),
  mcWriteMapinfo: async () => ({}),
  mcReadMapDoc: async () => ({ text: m.docText }),
  mcWriteMapDoc: async ({ text }: { text: string }) => {
    m.written = text;
  },
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcReadStartBoxes: async () => ({ boxes: m.mapBoxes }),
  mcWriteStartBoxes: async (args: unknown) => {
    m.writeBoxes(args);
    return { written: [], removed: [], kept: null };
  },
  mcRemoveStartBoxes: async (args: unknown) => {
    m.removeBoxes(args);
    return { written: [], removed: [], kept: null };
  },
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
vi.mock("./components/useMetalLayer", () => ({ useMetalLayer: () => null }));
vi.mock("./components/useSymmetryLayer", () => ({
  useSymmetryLayer: () => {},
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
    onInfo,
  }: {
    label: string;
    value: string;
    onInfo?: (info: { width: number; height: number }) => void;
  }) => {
    // The page learns the map's size from the texture it decodes.
    // biome-ignore lint/correctness/useExhaustiveDependencies: once on mount
    useEffect(() => onInfo?.({ width: 1024, height: 1024 }), []);
    return <input aria-label={label} value={value} readOnly />;
  },
}));
vi.mock("./components/useStartPositionDrag", () => ({
  useStartPositionDrag: () => {},
}));

const WORLD = 1024;
const SCALE = 0.01;
const SIZE = 1000;
const HEIGHT = 15;

/** The pixel where a map position lies, from the camera `scene` sets up. */
const pixel = (elmos: number) =>
  SIZE / 2 +
  ((elmos - WORLD / 2) * SCALE * (SIZE / 2)) / (HEIGHT * Math.tan(Math.PI / 8));

function scene() {
  const dom = document.createElement("canvas");
  document.body.appendChild(dom);
  dom.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: SIZE, height: SIZE }) as DOMRect;
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
  camera.up.set(0, 0, -1);
  camera.position.set(0, HEIGHT, 0);
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  const handle = {
    scene: new THREE.Scene(),
    renderer: {
      domElement: dom,
      getSize: (v: THREE.Vector2) => v.set(SIZE, SIZE),
    },
    camera,
    controls: { enabled: true },
    scale: SCALE,
    planeWidth: WORLD * SCALE,
    planeDepth: WORLD * SCALE,
    render: () => {},
  } as unknown as MapScene3D;
  return { dom, handle };
}

const READY = {
  maintexture: "/m/texture.png",
  // The field says how large the texture is.
  openSections: ["mapinfo", "texture", "output", "playability"],
  outDir: "/m",
  outSuffix: "m",
  advanced: { ...defaultAdvanced, heightmap: "/m/heightmap.png" },
  mapinfo: { startRows: [{ x: "1", z: "2" }] },
};

const panel = () => within(screen.getByRole("complementary"));
const button = (name: string | RegExp) =>
  panel().getByRole("button", { name }) as HTMLButtonElement;
const undo = () => screen.getByRole("button", { name: /^Undo$/ });
const boxNames = () =>
  panel()
    .queryAllByRole("list", { name: "Start boxes" })
    .flatMap((list) => within(list).getAllByRole("listitem"))
    .map((li) => li.textContent);

let dom: HTMLCanvasElement;

async function setup(doc?: object) {
  const s = scene();
  dom = s.dom;
  m.handle = s.handle;
  m.draft = READY;
  m.docText = doc ? JSON.stringify(doc) : null;
  render(
    <MemoryRouter>
      <CompilePage />
    </MemoryRouter>,
  );
  const tool = screen
    .getAllByRole("button", { name: "Start boxes" })
    .find((b) => b.getAttribute("aria-pressed") !== null) as HTMLElement;
  // The document is read before the tool can change anything.
  await act(async () => {});
  fireEvent.click(tool);
  await act(async () => {});
}

function pointer(type: string, x: number, z: number) {
  act(() => {
    dom.dispatchEvent(
      new PointerEvent(type, {
        clientX: pixel(x),
        clientY: pixel(z),
        button: 0,
        pointerId: 1,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
}

function click(x: number, z: number) {
  pointer("pointerdown", x, z);
  pointer("pointerup", x, z);
}

function drag(from: [number, number], to: [number, number]) {
  pointer("pointerdown", ...from);
  pointer("pointermove", ...to);
  pointer("pointerup", ...to);
}

const key = (name: string) => fireEvent.keyDown(window, { key: name });

/** The boxes as last saved to `coilbox-map.json`, once they pass `check`. */
async function saved(check: (boxes: StartBox[]) => void) {
  await waitFor(() => check(JSON.parse(m.written ?? "{}").startBoxes ?? []), {
    timeout: 3000,
  });
}

const box = (over: Partial<StartBox> = {}): StartBox => ({
  nameLong: "West",
  nameShort: "W",
  startPoints: [],
  boxes: [
    [
      { x: 64, z: 64 },
      { x: 320, z: 64 },
      { x: 320, z: 320 },
      { x: 64, z: 320 },
    ],
  ],
  ...over,
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  m.settings = {};
  m.written = null;
  m.mapBoxes = null;
  m.writeBoxes.mockReset();
  m.removeBoxes.mockReset();
});

describe("drawing a box by clicks", () => {
  it("adds a corner a click and closes on Enter, as one undo step", async () => {
    await setup();
    fireEvent.click(button("Add box"));
    click(100, 100);
    click(300, 100);
    expect(panel().getByText("2 corners")).toBeTruthy();
    // Two corners are not yet a shape.
    key("Enter");
    expect(boxNames()).toEqual([]);
    click(300, 300);
    key("Enter");
    expect(boxNames()).toEqual(["North west"]);
    expect(button("Add box").getAttribute("aria-pressed")).toBe("false");
    await saved((boxes) =>
      expect(boxes[0]?.boxes).toEqual([
        [
          { x: 100, z: 100 },
          { x: 300, z: 100 },
          { x: 300, z: 300 },
        ],
      ]),
    );
    fireEvent.click(undo());
    expect(boxNames()).toEqual([]);
    expect((undo() as HTMLButtonElement).disabled).toBe(true);
  });

  it("closes on a click on the first corner", async () => {
    await setup();
    fireEvent.click(button("Add box"));
    click(100, 100);
    click(300, 100);
    click(300, 300);
    click(100, 100);
    expect(boxNames()).toEqual(["North west"]);
    expect(panel().getByText("3 corners")).toBeTruthy();
  });

  it("takes the last corner back with Backspace", async () => {
    await setup();
    fireEvent.click(button("Add box"));
    click(100, 100);
    click(300, 100);
    key("Backspace");
    expect(panel().getByText("1 corner")).toBeTruthy();
  });
});

describe("editing on the map", () => {
  it("draws a rectangle with one drag", async () => {
    await setup();
    drag([600, 600], [900, 800]);
    expect(boxNames()).toEqual(["South east"]);
    await saved((boxes) =>
      expect(boxes[0]?.boxes[0]).toEqual([
        { x: 600, z: 600 },
        { x: 900, z: 600 },
        { x: 900, z: 800 },
        { x: 600, z: 800 },
      ]),
    );
  });

  it("moves a dragged corner, adds one on an edge and deletes one", async () => {
    await setup({ startBoxes: [box()] });
    drag([320, 64], [400, 32]);
    await saved((boxes) =>
      expect(boxes[0]?.boxes[0][1]).toEqual({ x: 400, z: 32 }),
    );
    click(64, 192);
    expect(panel().getByText("5 corners")).toBeTruthy();
    key("Delete");
    expect(panel().getByText("4 corners")).toBeTruthy();
  });

  it("adds a start point inside the box and refuses one outside", async () => {
    await setup({ startBoxes: [box()] });
    click(192, 192);
    fireEvent.click(button("Add start point"));
    click(600, 600);
    expect(panel().getByText("That point is outside the box.")).toBeTruthy();
    expect(panel().queryByRole("list", { name: "Start points" })).toBeNull();
    click(128, 128);
    expect(panel().getByText("Start point 1: X 128, Z 128")).toBeTruthy();
    // A drag of what is there stops the adding.
    drag([128, 128], [256, 256]);
    expect(button("Start point 1: X 256, Z 256")).toBeTruthy();
    expect(button("Add start point")).toBeTruthy();
    key("Delete");
    expect(panel().queryByRole("list", { name: "Start points" })).toBeNull();
  });

  it("adds the mirrored copy of a box as a second one", async () => {
    await setup({ symmetry: "eastWest" });
    drag([64, 400], [320, 600]);
    expect(boxNames()).toEqual(["West", "East"]);
    fireEvent.click(undo());
    expect(boxNames()).toEqual([]);
  });
});

describe("the panel", () => {
  it("renames the selected box", async () => {
    await setup({ startBoxes: [box()] });
    fireEvent.click(button(/West/));
    const name = panel().getByRole("textbox", { name: "Long name" });
    fireEvent.change(name, { target: { value: "Delta" } });
    fireEvent.blur(name);
    expect(boxNames()).toEqual(["Delta"]);
    fireEvent.click(undo());
    expect(boxNames()).toEqual(["West"]);
  });

  it("offers the map's own boxes and takes none until asked", async () => {
    m.mapBoxes = [
      {
        id: 0,
        nameLong: "South",
        nameShort: "S",
        startPoints: [[500, 900]],
        boxes: [
          [
            [0, 800],
            [1024, 800],
            [1024, 1024],
          ],
        ],
      },
    ];
    await setup();
    const offer = await panel().findByRole("button", {
      name: "Use the box in map_startboxes.lua",
    });
    expect(boxNames()).toEqual([]);
    fireEvent.click(offer);
    expect(boxNames()).toEqual(["South"]);
    fireEvent.click(undo());
    expect(boxNames()).toEqual([]);
  });

  it("fills the start positions from the start points, and undoes", async () => {
    await setup({
      startBoxes: [
        box({ startPoints: [{ x: 128, z: 192 }] }),
        box({ nameLong: "East" }),
      ],
    });
    fireEvent.click(panel().getByRole("button", { name: "Start positions" }));
    const at = (name: string) =>
      (panel().getByRole("spinbutton", { name }) as HTMLInputElement).value;
    expect(at("Team 1 X")).toBe("1");
    fireEvent.click(button("Use the start points as start positions"));
    expect([at("Team 1 X"), at("Team 1 Z")]).toEqual(["128", "192"]);
    // A box with no start point leaves its team blank, keeping the order.
    expect([at("Team 2 X"), at("Team 2 Z")]).toEqual(["", ""]);
    fireEvent.click(undo());
    expect(at("Team 1 X")).toBe("1");
    expect(panel().queryByRole("spinbutton", { name: "Team 2 X" })).toBeNull();
  });
});

describe("writing the file", () => {
  it("writes the boxes on Compile while the switch is on", async () => {
    await setup({ startBoxes: [box()] });
    fireEvent.click(
      panel().getByRole("switch", {
        name: "Write the Zero-K start box file",
      }),
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Compile$/ }));
    });
    expect(m.writeBoxes).toHaveBeenCalledWith({
      outDir: "/m",
      boxes: [box()],
    });
  });

  it("removes coilbox's file when the switch goes off", async () => {
    await setup({ startBoxes: [box()], outputs: { startBoxes: true } });
    expect(m.removeBoxes).not.toHaveBeenCalled();
    fireEvent.click(
      panel().getByRole("switch", {
        name: "Write the Zero-K start box file",
      }),
    );
    expect(m.removeBoxes).toHaveBeenCalledWith({ outDir: "/m" });
  });

  it("says why the file could not be removed before any compile", async () => {
    m.removeBoxes.mockImplementation(() => {
      throw new Error("map_startboxes.lua is read-only");
    });
    await setup({ startBoxes: [box()], outputs: { startBoxes: true } });
    await act(async () => {
      fireEvent.click(
        panel().getByRole("switch", {
          name: "Write the Zero-K start box file",
        }),
      );
    });
    expect(screen.getByText("map_startboxes.lua is read-only")).toBeTruthy();
  });
});
