// @vitest-environment happy-dom
/**
 * The Points tool on the Compile page (issue #7240): points placed, dragged,
 * nudged and deleted on the view, the overlay that is asked for first, and the
 * layer switch. The tool, its gestures and its layer are the real ones, over the
 * stand-in 3D view of `CompilePage.boxes.dom.test.tsx`.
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
import type { MapDoc } from "../mapDoc";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  settings: {} as Record<string, unknown>,
  docText: null as string | null,
  written: null as string | null,
  files: [] as object[],
  readError: null as string | null,
  writeOverlays: vi.fn(),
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
  mcReadStartBoxes: async () => ({ boxes: null }),
  mcReadOverlays: async () => {
    if (m.readError) throw new Error(m.readError);
    return { files: m.files };
  },
  mcWriteOverlays: async (args: unknown) => {
    m.writeOverlays(args);
    return { written: [], removed: [], skipped: [] };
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
  const all = new THREE.Scene();
  const handle = {
    scene: all,
    renderer: {
      domElement: dom,
      getSize: (v: THREE.Vector2) => v.set(SIZE, SIZE),
    },
    camera,
    controls: { enabled: true },
    scale: SCALE,
    planeWidth: WORLD * SCALE,
    planeDepth: WORLD * SCALE,
    // The discs are picked where they stand, as after a frame.
    render: () => {
      all.updateMatrixWorld(true);
      camera.updateMatrixWorld(true);
    },
  } as unknown as MapScene3D;
  return { dom, handle };
}

const READY = {
  maintexture: "/m/texture.png",
  // The field says how large the texture is.
  openSections: ["texture"],
  outDir: "/m",
  outSuffix: "m",
  advanced: { ...defaultAdvanced, heightmap: "/m/heightmap.png" },
  mapinfo: { startRows: [{ x: "1", z: "2" }] },
};

const panel = () => within(screen.getByRole("complementary"));
const undo = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: /^Undo$/ });
const rail = () =>
  screen
    .getAllByRole("button", { name: "Points" })
    .find((b) => b.closest("[data-slot=button-group]")) as HTMLElement;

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
  // The document is read before the tool can change anything.
  await act(async () => {});
  fireEvent.click(rail());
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

const places = () => {
  const doc = JSON.parse(m.written ?? "{}") as MapDoc;
  return (doc.overlays ?? []).map(({ points }) =>
    points.map(({ x, z, value }) => [x, z, value]),
  );
};
const saved = (want: unknown) =>
  waitFor(() => expect(places()).toEqual(want), { timeout: 3000 });

const overlay = (name: string, x: number) => ({
  ...{ key: name, color: "#38bdf8", kinds: [] },
  points: [{ x, z: 256, rot: 0 }],
});
const TWO = { overlays: [overlay("oil", 256), overlay("gas", 768)] };
const START = [[[256, 256, undefined]], [[768, 256, undefined]]];
const oil = (...at: [number, number][]) => [
  at.map(([x, z]) => [x, z, undefined]),
  START[1],
];

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  m.settings = {};
  m.written = null;
  m.files = [];
  m.readError = null;
  m.writeOverlays.mockReset();
});

describe("editing points on the map", () => {
  it("places, drags, nudges and deletes, each as one undo step", async () => {
    await setup(TWO);
    click(512, 640);
    await saved(oil([256, 256], [512, 640]));
    drag([512, 640], [640, 768]);
    await saved(oil([256, 256], [640, 768]));
    key("ArrowRight");
    await saved(oil([256, 256], [656, 768]));
    key("Delete");
    await saved(oil([256, 256]));
    for (const before of [
      oil([256, 256], [656, 768]),
      oil([256, 256], [640, 768]),
      oil([256, 256], [512, 640]),
      START,
    ]) {
      fireEvent.click(undo());
      await saved(before);
    }
    expect(undo().disabled).toBe(true);
  });

  it("picks up no point of an overlay that is not selected", async () => {
    await setup(TWO);
    drag([768, 256], [768, 768]);
    expect(
      panel().queryByRole("button", { name: "Clear selection" }),
    ).toBeNull();
    expect(m.written).toBeNull();
    // Once it is selected, its point is picked up.
    fireEvent.click(panel().getByRole("button", { name: /gas/ }));
    drag([768, 256], [768, 768]);
    await saved([START[0], [[768, 768, undefined]]]);
  });

  it("gives a new point the next value, and leaves the others", async () => {
    await setup(TWO);
    const next = panel().getByRole("textbox", { name: "Next value" });
    fireEvent.change(next, { target: { value: "150" } });
    fireEvent.blur(next);
    click(512, 640);
    await saved([
      [
        [256, 256, undefined],
        [512, 640, 150],
      ],
      START[1],
    ]);
  });

  it("keeps the next value through a rename", async () => {
    await setup(TWO);
    const next = panel().getByRole("textbox", { name: "Next value" });
    fireEvent.change(next, { target: { value: "150" } });
    fireEvent.blur(next);
    const field = panel().getByRole("textbox", { name: "Key" });
    fireEvent.change(field, { target: { value: "tar" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await act(async () => {});
    click(512, 640);
    await saved([
      [
        [256, 256, undefined],
        [512, 640, 150],
      ],
      START[1],
    ]);
  });
});

describe("an undo that changes which overlay is selected", () => {
  const selection = () =>
    panel().queryByRole("button", { name: "Clear selection" });

  it("drops the selected point, so Delete takes nothing", async () => {
    await setup(TWO);
    fireEvent.click(panel().getByRole("button", { name: "Delete overlay" }));
    click(768, 256);
    expect(selection()).toBeTruthy();
    fireEvent.click(undo());
    expect(selection()).toBeNull();
    key("Delete");
    await saved(START);
  });

  it("keeps the point selected through a rename", async () => {
    await setup(TWO);
    click(256, 256);
    const field = panel().getByRole("textbox", { name: "Key" });
    fireEvent.change(field, { target: { value: "tar" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(selection()).toBeTruthy();
    // Waited for, so that the save does not land in the next test.
    await waitFor(() => expect(m.written).toContain("tar"), { timeout: 3000 });
  });
});

describe("with no overlay", () => {
  it("makes nothing of a click, and asks for a key", async () => {
    await setup();
    expect(panel().queryByRole("textbox", { name: "Key" })).toBeNull();
    click(512, 640);
    const field = panel().getByRole("textbox", { name: "Key" });
    expect(document.activeElement).toBe(field);
    expect(m.written).toBeNull();
    // The first Escape closes the field, and the next leaves the tool.
    fireEvent.keyDown(field, { key: "Escape" });
    expect(panel().queryByRole("textbox", { name: "Key" })).toBeNull();
    expect(rail().getAttribute("aria-pressed")).toBe("true");
    key("Escape");
    expect(rail().getAttribute("aria-pressed")).toBe("false");
  });

  it("refuses the key of a file in the folder, and makes an overlay of another", async () => {
    m.files = [{ key: "oil", own: false, overlay: null, error: null }];
    await setup();
    fireEvent.click(panel().getByRole("button", { name: "Add overlay" }));
    const field = panel().getByRole("textbox", { name: "Key" });
    fireEvent.change(field, { target: { value: "oil" } });
    expect(
      panel().getByText("This map already has an overlay file called oil.lua."),
    ).toBeTruthy();
    fireEvent.change(field, { target: { value: "gas" } });
    fireEvent.keyDown(field, { key: "Enter" });
    click(512, 640);
    await saved([[[512, 640, undefined]]]);
  });
});

describe("the colour picker", () => {
  const colour = () => screen.getByLabelText<HTMLInputElement>("Colour");
  const pick = (value: string) =>
    fireEvent.change(colour(), { target: { value } });

  it("makes one undo step of each use, however many colours it sends", async () => {
    await setup(TWO);
    fireEvent.click(colour());
    for (const value of ["#111111", "#222222", "#333333"]) pick(value);
    fireEvent.click(colour());
    pick("#444444");
    pick("#555555");
    expect(colour().value).toBe("#555555");
    fireEvent.click(undo());
    expect(colour().value).toBe("#333333");
    fireEvent.click(undo());
    expect(colour().value).toBe("#38bdf8");
    expect(undo().disabled).toBe(true);
  });

  // The macOS colour panel stays open while the author works.
  it("starts a new step after other work, with no new press on the swatch", async () => {
    await setup(TWO);
    fireEvent.click(colour());
    pick("#111111");
    click(512, 640);
    pick("#222222");
    fireEvent.click(undo());
    expect(colour().value).toBe("#111111");
    await saved(oil([256, 256], [512, 640]));
    fireEvent.click(undo());
    expect(colour().value).toBe("#111111");
    await saved(START);
    fireEvent.click(undo());
    expect(colour().value).toBe("#38bdf8");
    expect(undo().disabled).toBe(true);
  });
});

describe("compiling after an undo", () => {
  const compile = () =>
    act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Compile$/ }));
    });

  it("sends the key of an overlay that was added and undone as removed", async () => {
    await setup();
    fireEvent.click(panel().getByRole("button", { name: "Add overlay" }));
    const field = panel().getByRole("textbox", { name: "Key" });
    fireEvent.change(field, { target: { value: "oil" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await compile();
    expect(m.writeOverlays).toHaveBeenLastCalledWith(
      expect.objectContaining({ removed: ["oil"] }),
    );
    expect(m.writeOverlays.mock.lastCall?.[0].overlays).toHaveLength(1);
    fireEvent.click(undo());
    await compile();
    expect(m.writeOverlays).toHaveBeenLastCalledWith(
      expect.objectContaining({ overlays: [], removed: ["oil"] }),
    );
    expect(m.writeOverlays).toHaveBeenCalledTimes(2);
  });
});

describe("a folder that cannot be read", () => {
  const why = "mapconfig/overlays is a link out of the map";
  const type = (field: HTMLElement, value: string) => {
    fireEvent.change(field, { target: { value } });
    fireEvent.keyDown(field, { key: "Enter" });
  };

  it("says why, and takes no new key and no rename until a read works", async () => {
    m.readError = why;
    await setup(TWO);
    expect(panel().getByText(why)).toBeTruthy();
    const rename = panel().getByRole<HTMLInputElement>("textbox", {
      name: "Key",
    });
    type(rename, "tar");
    fireEvent.blur(rename);
    expect(rename.value).toBe("oil");

    fireEvent.click(panel().getByRole("button", { name: "Add overlay" }));
    const added = () =>
      panel()
        .getAllByRole<HTMLInputElement>("textbox", { name: "Key" })
        .find((field) => field.value !== "oil") as HTMLInputElement;
    type(added(), "ore");
    expect(
      panel().getByRole<HTMLButtonElement>("button", { name: "Add" }).disabled,
    ).toBe(true);
    expect(panel().queryByRole("button", { name: /ore/ })).toBeNull();
    expect(m.written ?? "").not.toMatch(/"(tar|ore)"/);

    // Coming back to the window reads the folder again.
    m.readError = null;
    await act(async () => {
      fireEvent.focus(window);
    });
    expect(panel().queryByText(why)).toBeNull();
    fireEvent.keyDown(added(), { key: "Enter" });
    expect(panel().getByRole("button", { name: /ore/ })).toBeTruthy();
    await waitFor(() => expect(m.written).toContain("ore"), { timeout: 3000 });
  });
});

describe("the layer switch", () => {
  /** The chip in the row over the view, and not the tool's button. */
  const chip = () =>
    screen
      .getAllByRole("button", { name: /^Points/ })
      .find((b) => !b.closest("[data-slot=button-group]")) as HTMLElement;

  it("is off without points", async () => {
    await setup();
    expect(chip().getAttribute("aria-disabled")).toBe("true");
  });

  it("is turned on by the tool", async () => {
    await setup(TWO);
    expect(chip().getAttribute("aria-pressed")).toBe("true");
    expect(chip().textContent).toContain("Points 2");
  });
});
