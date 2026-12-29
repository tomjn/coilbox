// @vitest-environment happy-dom
/**
 * Make symmetric on the Compile page (issue #6103): the 3D view shows the
 * mirrored map before anything is written, Cancel writes nothing, and Keep
 * points the form at the copies and mirrors what is placed, as one undo step.
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useEffect } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import CompilePage from "./CompilePage";
import { defaultAdvanced } from "./components/AdvancedOptions";

const m = vi.hoisted(() => ({
  draft: {} as Record<string, unknown>,
  view: {} as { texturePath?: string; textureSrc?: string },
  writes: [] as { text: string }[],
  drafts: [] as Record<string, unknown>[],
  images: vi.fn(),
  preview: vi.fn(),
  symmetry: "eastWest",
}));

vi.mock("./components/TestPlayButton", () => ({ TestPlayButton: () => null }));
vi.mock("@picoframe/frame", async () => {
  const { useState } = await import("react");
  return {
    ...(await vi.importActual<Record<string, unknown>>("@picoframe/frame")),
    useSetting: (_key: string, fallback: unknown) => useState(fallback),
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
  mcCancel: async () => {},
  mcReadMapDoc: async () => ({
    text: JSON.stringify({
      symmetry: m.symmetry,
      metalSpots: [{ x: 100, z: 200, metal: 2 }],
    }),
  }),
  mcReadMetalLayout: async () => ({ spots: [] }),
  mcWriteMapDoc: async (write: { text: string }) => {
    m.writes.push(write);
  },
  mcMirrorPreview: m.preview,
  mcMirrorImages: m.images,
}));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage = () => {};
  },
}));
vi.mock("../../lib/assetUrl", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("../../lib/assetUrl")),
  mapconvThumbUrl: (file: string) => `thumb:${file}`,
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
  useCompileDraft: () => [
    m.draft,
    (next: Record<string, unknown>) => m.drafts.push(next),
  ],
}));
vi.mock("../projects", () => ({
  useMapProjects: () => ({ projects: [], upsertProject: () => {} }),
}));
vi.mock("../metalGrid", () => ({
  useImageMetalGrid: () => ({ grid: null, error: null, settled: false }),
}));
vi.mock("../heightSource", () => {
  const source = { path: "/m/heightmap.png", revision: "", error: null };
  return { useHeightSource: () => source, isRawHeightmap: () => false };
});
vi.mock("../sourceHeights", () => ({
  useSourceHeights: () => ({ heights: null, error: null }),
  compiledHeightGrid: (grid: unknown) => grid,
}));
vi.mock("@/downloads/config", () => ({
  useWriteRoot: () => ({ path: "/spring/maps" }),
}));
vi.mock("./components/MapPreview3D", () => ({
  MapPreview3D: (props: { texturePath?: string; textureSrc?: string }) => {
    m.view = props;
    return null;
  },
}));
vi.mock("./components/useMetalLayer", () => ({ useMetalLayer: () => {} }));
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
    onInfo,
  }: {
    onInfo?: (info: { width: number; height: number }) => void;
  }) => {
    // biome-ignore lint/correctness/useExhaustiveDependencies: once on mount
    useEffect(() => onInfo?.({ width: 1024, height: 1024 }), []);
    return null;
  },
}));
vi.mock("./components/useStartPositionDrag", () => ({
  useStartPositionDrag: () => {},
}));

async function preview(advanced = {}, form = {}, slice = "") {
  m.draft = {
    maintexture: "/m/texture.png",
    // The field says how large the texture is.
    openSections: ["mapinfo", "texture", "output", "playability"],
    outDir: "/m",
    outSuffix: "m",
    advanced: {
      ...defaultAdvanced,
      heightmap: "/m/heightmap.png",
      metalmap: "/m/metalmap.png",
      ...advanced,
    },
    mapinfo: { startRows: [] },
    ...form,
  };
  m.preview.mockResolvedValue({
    picture: "mirror.png",
    width: 1,
    height: 1,
    heights: "mirror-hf.bin",
  });
  vi.stubGlobal("fetch", async () => new Response(new Uint16Array([1])));
  render(
    <MemoryRouter>
      <CompilePage />
    </MemoryRouter>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Symmetry" }));
  if (slice) {
    const list = await screen.findByRole("combobox", { name: "Slice to keep" });
    fireEvent.keyDown(list, { key: "ArrowDown" });
    fireEvent.click(await screen.findByRole("option", { name: slice }));
  }
  const start = await screen.findByRole("button", { name: "Make symmetric" });
  await waitFor(() => expect(start).toHaveProperty("disabled", false));
  fireEvent.click(start);
  await screen.findByRole("button", { name: "Keep" });
}

const draft = () =>
  m.drafts.at(-1) as
    | { advanced: typeof defaultAdvanced; noclampFor: string | null }
    | undefined;
const saved = () => JSON.parse(m.writes[m.writes.length - 1].text);

afterEach(() => {
  cleanup();
  m.writes = [];
  m.drafts = [];
  m.view = {};
  m.symmetry = "eastWest";
  m.images.mockReset();
  m.preview.mockReset();
  vi.unstubAllGlobals();
});

describe("Make symmetric", () => {
  it("shows the preview before any write, and Cancel writes nothing", async () => {
    await preview();
    expect(m.view.textureSrc).toBe("thumb:mirror.png");
    expect(m.images).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("button", { name: "Keep" })).toBeNull();
    expect(m.view.textureSrc).toBeUndefined();
    expect(m.images).not.toHaveBeenCalled();
    expect(m.writes).toEqual([]);
  });

  // happy-dom lays nothing out, so this holds the bar to what fits one row.
  it("puts the preview in place of the buttons that build the map", async () => {
    const builds = ["Compile", "Write", "Package", "Package options"];
    const button = (name: string) => screen.queryByRole("button", { name });
    await preview();
    for (const name of builds) {
      expect(button(name)).toBeNull();
    }
    expect(screen.getByText("Symmetry preview")).toBeTruthy();
    expect(button("Keep")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    for (const name of builds) {
      expect(button(name)).toBeTruthy();
    }
  });

  it("points the form at the copies and mirrors what is placed, in one step", async () => {
    m.images.mockResolvedValue({
      files: ["/m/texture-sym.png", "/m/metalmap-sym.png", "/m/height-sym.png"],
    });
    await preview();
    const output = () => document.getElementById("compile-output");
    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    // Its progress is in the output, which has nothing more to say after it.
    expect(output()).not.toBeNull();

    await waitFor(() => expect(m.view.texturePath).toBe("/m/texture-sym.png"));
    expect(output()).toBeNull();
    expect(m.images.mock.lastCall?.[0]).toMatchObject({
      rule: { symmetry: "eastWest", keep: "west" },
      sources: [
        { path: "/m/texture.png", heights: false },
        { path: "/m/metalmap.png", heights: false },
        { path: "/m/heightmap.png", heights: true },
      ],
    });
    await waitFor(() => expect(saved().metalSpots).toHaveLength(2));

    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    await waitFor(() => expect(saved().metalSpots).toHaveLength(1));
    expect(m.view.texturePath).toBe("/m/texture.png");
  });

  it("keeps the slice of a ring that the author chose, by its number in the view", async () => {
    m.symmetry = "ring3";
    m.images.mockResolvedValue({
      files: ["/m/texture-sym.png", "/m/vegmap-sym.png", "/m/height-sym.png"],
    });
    await preview({ metalmap: "", vegmap: "/m/vegmap.png" }, {}, "3");
    expect(screen.queryByText("Side to keep")).toBeNull();
    expect(screen.getByText("Terrain tiles stay as they are.")).toBeTruthy();
    const rule = { sides: 3, slice: 2 };
    expect(m.preview.mock.lastCall?.[0].rule).toEqual(rule);
    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    await waitFor(() => expect(m.images).toHaveBeenCalled());
    expect(m.images.mock.lastCall?.[0]).toMatchObject({
      rule,
      sources: [
        { path: "/m/texture.png", heights: false },
        { path: "/m/vegmap.png", heights: false, kinds: true },
        { path: "/m/heightmap.png", heights: true },
      ],
    });
    // The spot is in the third slice, and one of its copies would be outside the map.
    await waitFor(() => expect(saved().metalSpots.length).toBeGreaterThan(1));
    expect(saved().metalSpots[0]).toEqual({ x: 100, z: 200, metal: 2 });
  });

  it("leaves No clamp on for a decompiled map when a height is typed later", async () => {
    m.images.mockResolvedValue({
      files: ["/m/texture-sym.png", "/m/metalmap-sym.png", "/m/height-sym.png"],
    });
    await preview(
      { noclamp: true, maxh: "100" },
      { noclampFor: "/m/heightmap.png" },
    );
    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    await waitFor(() => expect(m.view.texturePath).toBe("/m/texture-sym.png"));
    fireEvent.click(screen.getByRole("button", { name: "Terrain" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: /Max height/ }), {
      target: { value: "120" },
    });
    await waitFor(() =>
      expect(draft()?.advanced).toMatchObject({
        heightmap: "/m/height-sym.png",
        maxh: "120",
        noclamp: true,
      }),
    );
    expect(draft()?.noclampFor).toBe("/m/height-sym.png");
    // The height is a step of its own.
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    await waitFor(() => expect(draft()?.noclampFor).toBe("/m/heightmap.png"));
    expect(draft()?.advanced.noclamp).toBe(true);
  });

  it("takes back what is typed since before it takes back the copies", async () => {
    m.images.mockResolvedValue({
      files: ["/m/texture-sym.png", "/m/metalmap-sym.png", "/m/height-sym.png"],
    });
    await preview({ minh: "0", maxh: "150" });
    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    await waitFor(() => expect(m.view.texturePath).toBe("/m/texture-sym.png"));
    fireEvent.click(screen.getByRole("button", { name: "Terrain" }));
    fireEvent.click(screen.getByRole("button", { name: "Compression tuning" }));
    const type = (name: RegExp, value: string) =>
      fireEvent.change(screen.getByRole("spinbutton", { name }), {
        target: { value },
      });
    type(/Max height/, "16");
    type(/Max height/, "160");
    type(/Min height/, "-5");
    // Make symmetric changes no such field, so its undo leaves this one alone.
    type(/Threshold/, "0.5");
    const has = (heightmap: string, minh: string, maxh: string) =>
      waitFor(() =>
        expect(draft()?.advanced).toMatchObject({
          heightmap,
          minh,
          maxh,
          th: "0.5",
        }),
      );
    const press = (shiftKey: boolean) =>
      fireEvent.keyDown(window, { key: "z", ctrlKey: true, shiftKey });
    await has("/m/height-sym.png", "-5", "160");
    press(false);
    await has("/m/height-sym.png", "0", "160");
    press(false);
    await has("/m/height-sym.png", "0", "150");
    press(false);
    await has("/m/heightmap.png", "0", "150");
    for (let n = 0; n < 3; n++) press(true);
    await has("/m/height-sym.png", "-5", "160");
  });

  it("mirrors a features file as a list of places", async () => {
    m.images.mockResolvedValue({
      files: [
        "/m/texture-sym.png",
        "/m/metalmap-sym.png",
        "/m/height-sym.png",
        "/m/features-sym.txt",
      ],
    });
    await preview({ features: "/m/features.txt" });
    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    await waitFor(() => expect(m.view.texturePath).toBe("/m/texture-sym.png"));
    expect(m.images.mock.lastCall?.[0].sources.slice(2)).toEqual([
      { path: "/m/heightmap.png", heights: true },
      { path: "/m/features.txt", heights: false, features: true },
    ]);
    await waitFor(() =>
      expect(draft()?.advanced.features).toBe("/m/features-sym.txt"),
    );
  });
});
