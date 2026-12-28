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
import { overlayDisk, overlayFile } from "../overlayDisk.testhelper";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  settings: {} as Record<string, unknown>,
  docText: null as string | null,
  written: null as string | null,
  /** The overlay files of each folder. */
  disk: null as unknown as ReturnType<typeof overlayDisk>,
  readError: null as string | null,
  /** Why the project's file cannot be saved. */
  saveError: null as string | null,
  writeOverlays: vi.fn(),
  compiling: undefined as Promise<void> | undefined,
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
  mcCompile: async () => {
    await m.compiling;
    return { smfPath: "/m/m.smf", outSuffix: "m" };
  },
  mcInstallMap: async () => ({ installed: true }),
  mcOpenPath: async () => {},
  mcPackMap: async () => ({}),
  mcReadTeams: async () => ({ teams: [] }),
  mcWriteMapinfo: async () => ({}),
  mcReadMapDoc: async () => ({ text: m.docText }),
  mcWriteMapDoc: async ({ text }: { text: string }) => {
    if (m.saveError) throw new Error(m.saveError);
    m.written = text;
  },
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcReadStartBoxes: async () => ({ boxes: null }),
  mcReadOverlays: async ({ outDir }: { outDir: string }) => {
    if (m.readError) throw new Error(m.readError);
    return { files: m.disk.read(outDir) };
  },
  mcWriteOverlays: async (args: Parameters<typeof m.disk.write>[0]) => {
    m.writeOverlays(args);
    return m.disk.write(args);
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
    onChange,
    onInfo,
  }: {
    label: string;
    value: string;
    onChange?: (value: string) => void;
    onInfo?: (info: { width: number; height: number }) => void;
  }) => {
    // The page learns the map's size from the texture it decodes.
    // biome-ignore lint/correctness/useExhaustiveDependencies: once on mount
    useEffect(() => onInfo?.({ width: 1024, height: 1024 }), []);
    return (
      <input
        aria-label={label}
        value={value}
        onChange={(e) => onChange?.(e.target.value)}
      />
    );
  },
}));
vi.mock("./components/useStartPositionDrag", () => ({
  useStartPositionDrag: () => {},
}));

m.disk = overlayDisk();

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
    controls: {
      enabled: true,
      target: new THREE.Vector3(),
      minDistance: 0,
      maxDistance: 1000,
      update: () => {},
    },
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
  openSections: ["texture", "output"],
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

afterEach(async () => {
  cleanup();
  // Leaving the page saves what waits, which must not land in the next test.
  await act(async () => {});
  document.body.innerHTML = "";
  m.settings = {};
  m.written = null;
  m.disk.clear();
  m.readError = null;
  m.saveError = null;
  m.compiling = undefined;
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

  it("asks about the key of a file in the folder, and takes another as it is", async () => {
    m.disk.set("/m", [overlayFile("oil", null)]);
    await setup();
    fireEvent.click(panel().getByRole("button", { name: "Add overlay" }));
    const field = panel().getByRole("textbox", { name: "Key" });
    fireEvent.change(field, { target: { value: "oil" } });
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

  it("leaves the file of an overlay that was added and undone, and offers it", async () => {
    await setup();
    fireEvent.click(panel().getByRole("button", { name: "Add overlay" }));
    const field = panel().getByRole("textbox", { name: "Key" });
    fireEvent.change(field, { target: { value: "oil" } });
    fireEvent.keyDown(field, { key: "Enter" });
    click(512, 640);
    await saved([[[512, 640, undefined]]]);
    await compile();
    expect(m.disk.read("/m").map((file) => file.key)).toEqual(["oil"]);
    fireEvent.click(undo());
    fireEvent.click(undo());
    await saved([]);
    await compile();
    expect(m.disk.read("/m").map((file) => file.key)).toEqual(["oil"]);
    expect(panel().getByText("oil.lua")).toBeTruthy();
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

describe("a file that the project does not use (issue #7245)", () => {
  const contents = {
    name: "Oil",
    description: "Seeps",
    valueName: "Barrels",
    points: [
      { x: 100, z: 200, value: 150, feature: "seep", heading: 16384 },
      { x: 300, z: 400 },
    ],
  };
  /** Another project's file, or one that is not as coilbox wrote it. */
  const oilFile = (stamped: boolean, extra = "") =>
    overlayFile(
      "oil",
      contents,
      stamped ? { project: "q", overlay: "theirs" } : null,
      extra,
    );
  const offers = () =>
    panel().queryByRole("list", { name: "Overlay files in this map" });
  const press = (name: string, within_ = screen) =>
    act(async () => {
      fireEvent.click(within_.getByRole("button", { name }));
    });
  const compile = () =>
    act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Compile$/ }));
    });
  const lastWrite = () => m.writeOverlays.mock.lastCall?.[0];
  const sent = {
    key: "oil",
    name: "Oil",
    description: "Seeps",
    valueName: "Barrels",
    points: [
      { x: 100, z: 200, rot: 90, value: 150, feature: "seep" },
      { x: 300, z: 400, rot: 0 },
    ],
  };
  const doc = () => JSON.parse(m.written ?? "{}") as MapDoc;
  const keys = () => (doc().overlays ?? []).map((one) => one.key);
  const pointsIn = (dir: string) =>
    Object.fromEntries(
      m.disk
        .read(dir)
        .map((file) => [file.key, file.overlay?.points.map(({ x }) => x)]),
    );
  const theirs = { oil: [100, 300] };

  it("takes a file of coilbox's in, and writes the same points", async () => {
    m.disk.set("/m", [oilFile(true)]);
    await setup();
    expect(m.written).toBeNull();
    await press("Use its points");
    expect(offers()).toBeNull();
    await compile();
    expect(JSON.parse(JSON.stringify(lastWrite()))).toMatchObject({
      overlays: [sent],
    });
    await press("Undo");
    await waitFor(() => expect(keys()).toEqual([]), { timeout: 3000 });
    expect(undo().disabled).toBe(true);
  });

  it("takes an author's file in, and does not change it at a write", async () => {
    m.disk.set("/m", [oilFile(false)]);
    await setup();
    await press("Use its points");
    expect(
      panel().getByText(/Changes made here do not reach the game/),
    ).toBeTruthy();
    expect(m.writeOverlays).not.toHaveBeenCalled();
    await compile();
    expect(lastWrite().overlays).toEqual([]);
    expect(m.disk.read("/m")).toEqual([oilFile(false)]);
    expect(
      screen.getByText(/oil was not written.*changed outside coilbox/),
    ).toBeTruthy();
    await waitFor(() => expect(keys()).toEqual(["oil"]), { timeout: 3000 });
  });

  it("names a file that did not run, and one whose name is no key", async () => {
    m.disk.set("/m", [
      { ...overlayFile("gas", null), error: "gas.lua: bad" },
      { ...oilFile(false), key: "Tar" },
    ]);
    await setup();
    expect(panel().getByText("gas.lua: bad")).toBeTruthy();
    expect(panel().getByText("Tar.lua")).toBeTruthy();
    expect(panel().getByText(/^Use small letters/)).toBeTruthy();
    expect(
      panel().queryByRole("button", { name: "Use its points" }),
    ).toBeNull();
  });

  it("replaces only when the button's question is answered with yes", async () => {
    m.disk.set("/m", [oilFile(false)]);
    await setup({ overlays: [overlay("oil", 256), overlay("gas", 768)] });
    for (const no of [
      () => press("Cancel"),
      async () => {
        fireEvent.keyDown(screen.getByRole("button", { name: "Cancel" }), {
          key: "Escape",
        });
      },
    ]) {
      await press("Replace the file");
      expect(
        screen.getByText(
          "Its points and any other Lua in the file will be lost when the overlays are next written.",
        ),
      ).toBeTruthy();
      await no();
      expect(screen.queryByRole("button", { name: "Replace" })).toBeNull();
    }
    expect(m.writeOverlays).not.toHaveBeenCalled();
    await press("Replace the file");
    await press("Replace");
    // The next compile replaces it, and undo takes the answer back until then.
    expect(m.writeOverlays).not.toHaveBeenCalled();
    expect(panel().queryByText(/do not reach the game/)).toBeNull();
    await press("Undo");
    await compile();
    expect(pointsIn("/m")).toEqual({ ...theirs, gas: [768] });
    await press("Replace the file");
    await press("Replace");
    await compile();
    expect(pointsIn("/m")).toEqual({ oil: [256], gas: [768] });
    // The answer is used up, and the same file put back is asked about.
    await waitFor(() => expect(doc().overlays?.[0].over).toBeUndefined(), {
      timeout: 3000,
    });
    m.disk.put("/m", oilFile(false));
    await compile();
    expect(pointsIn("/m")).toEqual({ ...theirs, gas: [768] });
  });

  const typeKey = async (field: HTMLElement, leave: boolean) => {
    fireEvent.change(field, { target: { value: "oil" } });
    await act(async () => {
      if (leave) fireEvent.blur(field);
      else fireEvent.keyDown(field, { key: "Enter" });
    });
  };
  const dialog = () => screen.queryByRole("dialog");
  const keyField = () =>
    panel().getByRole<HTMLInputElement>("textbox", { name: "Key" });

  for (const own of [true, false]) {
    const whose = own ? "coilbox's" : "the author's";

    it(`asks on a new overlay for ${whose} file`, async () => {
      m.disk.set("/m", [oilFile(own)]);
      await setup();
      await press("Add overlay");
      await typeKey(keyField(), false);
      expect(dialog()).toBeTruthy();
      await press("Cancel");
      expect(dialog()).toBeNull();
      expect(m.written).toBeNull();

      await typeKey(keyField(), false);
      await press("Use its points");
      await waitFor(() => expect(keys()).toEqual(["oil"]), { timeout: 3000 });
      expect(doc().overlays?.[0].points).toHaveLength(2);
      await press("Undo");
      await waitFor(() => expect(keys()).toEqual([]), { timeout: 3000 });
      expect(undo().disabled).toBe(true);
      expect(m.writeOverlays).not.toHaveBeenCalled();
    });

    it(`keeps a yes until a new overlay has a point, over ${whose} file`, async () => {
      m.disk.set("/m", [oilFile(own)]);
      await setup();
      await press("Add overlay");
      await typeKey(keyField(), false);
      expect(
        screen.getByText("The file stays until this overlay has a point."),
      ).toBeTruthy();
      await press("Replace the file");
      await compile();
      expect(pointsIn("/m")).toEqual(theirs);
      expect(screen.queryByText(/oil was not written/)).toBeNull();
      expect(panel().getByText(/^oil\.lua is replaced once/)).toBeTruthy();
      click(512, 640);
      await waitFor(() => expect(doc().overlays?.[0].points).toHaveLength(1), {
        timeout: 3000,
      });
      await compile();
      expect(pointsIn("/m")).toEqual({ oil: [512] });
    });

    it(`asks on a rename to ${whose} file`, async () => {
      m.disk.set("/m", [oilFile(own)]);
      await setup({ overlays: [overlay("tar", 256)] });
      for (const leave of [false, true]) {
        await typeKey(keyField(), leave);
        expect(dialog()).toBeTruthy();
        await press("Cancel");
        expect(keyField().value).toBe("tar");
      }
      expect(undo().disabled).toBe(true);

      await typeKey(keyField(), true);
      await press("Use its points");
      await waitFor(() => expect(keys()).toEqual(["oil"]), { timeout: 3000 });
      expect(doc().overlays?.[0].points).toHaveLength(2);
      expect(m.writeOverlays).not.toHaveBeenCalled();
      await press("Undo");
      await waitFor(() => expect(keys()).toEqual(["tar"]), { timeout: 3000 });
      expect(undo().disabled).toBe(true);

      await typeKey(keyField(), false);
      await press("Replace the file");
      await waitFor(() => expect(keys()).toEqual(["oil"]), { timeout: 3000 });
      expect(doc().overlays?.[0].points).toHaveLength(1);
      expect(m.writeOverlays).not.toHaveBeenCalled();
      await compile();
      expect(pointsIn("/m")).toEqual({ oil: [256] });
    });
  }

  const rename = async (to: string) => {
    fireEvent.change(keyField(), { target: { value: to } });
    await act(async () => {
      fireEvent.keyDown(keyField(), { key: "Enter" });
    });
  };
  const savedKeys = (want: string[]) =>
    waitFor(() => expect(keys()).toEqual(want), { timeout: 3000 });

  it("does not remove a taken in file when the taking is undone", async () => {
    m.disk.set("/m", [oilFile(true)]);
    await setup();
    await press("Use its points");
    await compile();
    await press("Undo");
    await savedKeys([]);
    await compile();
    expect(pointsIn("/m")).toEqual(theirs);
  });

  it("removes a taken in file when its overlay is deleted, and names it", async () => {
    m.disk.set("/m", [oilFile(true)]);
    await setup();
    await press("Use its points");
    await press("Delete overlay");
    await savedKeys([]);
    await compile();
    expect(pointsIn("/m")).toEqual({});
    // A compile that worked closes the drawer.
    fireEvent.click(
      document.querySelector('[aria-controls="compile-output"]') as Element,
    );
    expect(
      await screen.findByText("Removed mapconfig/overlays/oil.lua."),
    ).toBeTruthy();
  });

  for (const [how, giveUp, left] of [
    ["renamed back", () => rename("tar"), { tar: [256] }],
    ["deleted", () => press("Delete overlay"), {}],
    ["undone", () => press("Undo"), { tar: [256] }],
  ] as const) {
    it(`leaves the file of a yes whose overlay is ${how}`, async () => {
      m.disk.set("/m", [oilFile(true)]);
      await setup({ overlays: [overlay("tar", 256)] });
      await rename("oil");
      await press("Replace the file");
      await giveUp();
      await savedKeys(Object.keys(left));
      await compile();
      expect(pointsIn("/m")).toEqual({ ...theirs, ...left });
    });
  }

  it("removes a replaced file once its overlay has another key", async () => {
    m.disk.set("/m", [oilFile(true)]);
    await setup({ overlays: [overlay("tar", 256)] });
    await rename("oil");
    await press("Replace the file");
    await compile();
    await rename("tar");
    await savedKeys(["tar"]);
    await compile();
    expect(pointsIn("/m")).toEqual({ tar: [256] });
  });

  const writeTo = async (dir: string) => {
    fireEvent.change(screen.getByLabelText("Output folder"), {
      target: { value: dir },
    });
    await act(async () => {});
  };

  it("keeps a taken in file while another folder is written", async () => {
    m.disk.set("/m", [oilFile(true)]);
    await setup();
    await press("Use its points");
    await compile();
    await writeTo("/b");
    await compile();
    await writeTo("/m");
    await compile();
    for (let step = 0; step < 10 && !undo().disabled; step++)
      await press("Undo");
    await savedKeys([]);
    await compile();
    expect(pointsIn("/m")).toEqual(theirs);
  });

  it("keeps a yes for its own file while another folder is written", async () => {
    m.disk.set("/m", [oilFile(true)]);
    await setup({ overlays: [overlay("tar", 256)] });
    await rename("oil");
    await press("Replace the file");
    await writeTo("/b");
    await compile();
    expect(pointsIn("/b")).toEqual({ oil: [256] });
    await rename("tar");
    await savedKeys(["tar"]);
    await compile();
    expect(pointsIn("/b")).toEqual({ tar: [256] });
    await writeTo("/m");
    await compile();
    expect(pointsIn("/m")).toEqual({ ...theirs, tar: [256] });
  });

  /** Closes the page and opens it again, with what it saved or with `start`. */
  const reopen = async (start: object | undefined = doc()) => {
    cleanup();
    await act(async () => {});
    await setup(start);
  };
  const inTheWay = /oil\.lua in this map is not from this project/;

  it("leaves another project's file when the folder changes (issue #7271)", async () => {
    m.disk.set("/b", [oilFile(true)]);
    await setup({ overlays: [overlay("oil", 256)] });
    await compile();
    expect(pointsIn("/m")).toEqual({ oil: [256] });
    expect(panel().queryByText(inTheWay)).toBeNull();
    await writeTo("/b");
    expect(panel().getByText(inTheWay)).toBeTruthy();
    await compile();
    expect(pointsIn("/b")).toEqual(theirs);
    expect(
      screen.getByText(/The overlay oil was not written.*not from this/),
    ).toBeTruthy();

    await press("Replace the file");
    await press("Replace");
    expect(panel().queryByText(inTheWay)).toBeNull();
    await compile();
    expect(pointsIn("/b")).toEqual({ oil: [256] });
    await compile();
    expect(screen.queryByText(/was not written/)).toBeNull();
    await savedKeys(["oil"]);
  });

  it("leaves it for a project that has deleted its own (issue #7271)", async () => {
    m.disk.set("/b", [oilFile(true)]);
    await setup({ overlays: [overlay("oil", 256)] });
    await compile();
    await press("Delete overlay");
    await savedKeys([]);
    await writeTo("/b");
    await compile();
    expect(pointsIn("/b")).toEqual(theirs);
    expect(offers()).toBeTruthy();
  });

  it("takes the points of a file that the new folder has (issue #7271)", async () => {
    m.disk.set("/b", [oilFile(true)]);
    await setup({ overlays: [overlay("oil", 256)] });
    await writeTo("/b");
    await press("Use its points");
    expect(panel().queryByText(inTheWay)).toBeNull();
    await compile();
    expect(pointsIn("/b")).toEqual(theirs);
    await press("Undo");
    await savedKeys(["oil"]);
    expect(panel().getByText(inTheWay)).toBeTruthy();
  });

  it("writes over its own file after it is opened again (issue #7271)", async () => {
    await setup({ overlays: [overlay("oil", 256)] });
    click(512, 640);
    await waitFor(() => expect(doc().overlays?.[0].points).toHaveLength(2), {
      timeout: 3000,
    });
    await compile();
    await reopen();
    expect(panel().queryByText(inTheWay)).toBeNull();
    click(640, 768);
    await waitFor(() => expect(doc().overlays?.[0].points).toHaveLength(3), {
      timeout: 3000,
    });
    await compile();
    expect(pointsIn("/m")).toEqual({ oil: [256, 512, 640] });
    await press("Delete overlay");
    await savedKeys([]);
    await reopen();
    await compile();
    expect(pointsIn("/m")).toEqual({});
  });

  /** A file taken in, renamed and written. */
  const renamed = async () => {
    m.disk.set("/m", [oilFile(true)]);
    await setup();
    await press("Use its points");
    await rename("gas");
    await compile();
    expect(pointsIn("/m")).toEqual({ gas: theirs.oil });
  };

  it("keeps the points when a rename and the taking are undone (issue #7275)", async () => {
    await renamed();
    await press("Undo");
    await press("Undo");
    await savedKeys([]);
    await compile();
    expect(pointsIn("/m")).toEqual({ gas: theirs.oil });
    expect(within(offers() as HTMLElement).getByText("gas.lua")).toBeTruthy();
  });

  it("goes back to the first file when the rename is undone (issue #7275)", async () => {
    await renamed();
    await press("Undo");
    await savedKeys(["oil"]);
    await compile();
    expect(pointsIn("/m")).toEqual(theirs);
  });

  it("removes the renamed file when its overlay is deleted (issue #7275)", async () => {
    await renamed();
    await press("Delete overlay");
    await savedKeys([]);
    await compile();
    expect(pointsIn("/m")).toEqual({});
  });

  it("leaves an author's file that changed after the question", async () => {
    m.disk.set("/m", [oilFile(false)]);
    await setup({ overlays: [overlay("oil", 256)] });
    await press("Replace the file");
    await press("Replace");
    // Only a comment, which the reader does not give.
    m.disk.set("/m", [oilFile(false, "-- mine")]);
    await compile();
    expect(m.disk.read("/m")).toEqual([oilFile(false, "-- mine")]);
    expect(
      screen.getByText(/oil was not written.*changed outside coilbox/),
    ).toBeTruthy();
    await press("Replace the file");
    await press("Replace");
    await compile();
    expect(pointsIn("/m")).toEqual({ oil: [256] });
    await savedKeys(["oil"]);
  });

  it("leaves its own file once somebody has changed it", async () => {
    await setup({ overlays: [overlay("oil", 256)] });
    await compile();
    const [own] = m.disk.read("/m");
    const changed = overlayFile("oil", own.overlay, null, "-- mine");
    m.disk.set("/m", [changed]);
    await compile();
    expect(m.disk.read("/m")).toEqual([changed]);
    expect(
      screen.getByText(/oil was not written.*changed outside coilbox/),
    ).toBeTruthy();
    await press("Delete overlay");
    await savedKeys([]);
    await compile();
    expect(m.disk.read("/m")).toEqual([changed]);
  });

  for (const [what, older] of [
    ["is lost", () => ({})],
    ["is an older one", () => ({ projectId: doc().projectId })],
  ] as const) {
    it(`leaves the files when the project's file ${what}`, async () => {
      await setup({ overlays: [overlay("oil", 256)] });
      await compile();
      await reopen(older());
      await compile();
      expect(pointsIn("/m")).toEqual({ oil: [256] });
      expect(within(offers() as HTMLElement).getByText("oil.lua")).toBeTruthy();
    });
  }

  it("keeps the old file when the write after a rename fails", async () => {
    await setup({ overlays: [overlay("oil", 256)] });
    await compile();
    await rename("gas");
    await savedKeys(["gas"]);
    m.disk.failAfter(0);
    await compile();
    expect(pointsIn("/m")).toEqual({ oil: [256] });
    expect(screen.getAllByText(/The disk is full/)[0]).toBeTruthy();
    await compile();
    expect(pointsIn("/m")).toEqual({ gas: [256] });
  });

  it("saves the project's id before the first write, and keeps it", async () => {
    await setup({ overlays: [overlay("oil", 256)] });
    const ids: unknown[] = [];
    m.writeOverlays.mockImplementation(({ project }) =>
      ids.push([project, doc().projectId]),
    );
    click(512, 640);
    await compile();
    await press("Undo");
    await compile();
    const { projectId } = doc();
    expect(projectId).toMatch(/^[0-9a-f-]{36}$/);
    expect(ids).toEqual([
      [projectId, projectId],
      [projectId, projectId],
    ]);
    await saved([[[256, 256, undefined]]]);
  });

  it("writes nothing while the project's id cannot be saved", async () => {
    m.saveError = "The folder is read only";
    await setup({ overlays: [overlay("oil", 256)] });
    await compile();
    expect(m.writeOverlays).not.toHaveBeenCalled();
    expect(screen.getAllByText(/The folder is read only/)[0]).toBeTruthy();
    m.saveError = null;
    await compile();
    expect(pointsIn("/m")).toEqual({ oil: [256] });
  });

  it("writes the overlays of a first compile after the page is left", async () => {
    let finish = () => {};
    m.compiling = new Promise<void>((done) => {
      finish = done;
    });
    await setup({ overlays: [overlay("oil", 256)] });
    await compile();
    cleanup();
    await act(async () => finish());
    await waitFor(() => expect(pointsIn("/m")).toEqual({ oil: [256] }));
  });
});

describe("the problems list (issue #7246)", () => {
  it("selects the overlay and the point, and turns the camera to it", async () => {
    const gas = {
      ...overlay("gas", 768),
      points: [
        { x: 768, z: 256, rot: 0 },
        { x: 2048, z: 512, rot: 0 },
      ],
    };
    await setup({ overlays: [overlay("oil", 256), gas] });
    // Another tool, so that Show has to open this one.
    key("Escape");
    fireEvent.click(
      await screen.findByRole(
        "button",
        { name: /^Problems/ },
        { timeout: 3000 },
      ),
    );
    const list = within(screen.getByRole("dialog", { name: "Problems" }));
    const text = "1 point of the point overlay gas is outside the map.";
    const line = (await list.findByText(text, {}, { timeout: 3000 })).closest(
      "li",
    ) as HTMLElement;
    await act(async () => {
      fireEvent.click(within(line).getByRole("button", { name: /^Show / }));
    });

    expect(rail().getAttribute("aria-pressed")).toBe("true");
    expect(
      panel().getByRole<HTMLInputElement>("textbox", { name: "Key" }).value,
    ).toBe("gas");
    expect(
      panel().getByRole("button", { name: "Clear selection" }),
    ).toBeTruthy();
    const { target } = (m.handle as MapScene3D).controls;
    expect(target.x).toBeCloseTo((2048 - WORLD / 2) * SCALE);
    expect(target.z).toBeCloseTo((512 - WORLD / 2) * SCALE);
  });

  it("lists a file that the project does not use with the tool off", async () => {
    m.disk.set("/m", [
      overlayFile("old", null, { project: "q", overlay: "a" }),
    ]);
    m.draft = READY;
    m.handle = scene().handle;
    render(
      <MemoryRouter>
        <CompilePage />
      </MemoryRouter>,
    );
    fireEvent.click(
      await screen.findByRole(
        "button",
        { name: /^Problems/ },
        { timeout: 3000 },
      ),
    );
    const text = /uses mapconfig\/overlays\/old\.lua/;
    expect(await screen.findByText(text, {}, { timeout: 3000 })).toBeTruthy();
  });
});
