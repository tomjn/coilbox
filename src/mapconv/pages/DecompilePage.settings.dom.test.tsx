// @vitest-environment happy-dom
/**
 * The decompiled map's settings on the Decompile page, in the Compile page's
 * sections and read only (issue #6046).
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapinfoRead } from "../bindings";
import type { DecompileDraft } from "../drafts";
import DecompilePage from "./DecompilePage";

const m = vi.hoisted(() => ({
  draft: { inputPath: "", result: null } as unknown,
  saved: vi.fn(),
  readForm: vi.fn(),
  markers: vi.fn(),
}));

const MAP_INFO = {
  mapx: 512,
  mapy: 256,
  squareSize: 8,
  worldWidth: 4096,
  worldHeight: 2048,
  minHeight: 0,
  maxHeight: 100,
};

vi.mock("../bindings", () => ({
  mcProbe: async () => ({ available: true, compile: true, decompile: true }),
  mcListMaps: async () => ({ maps: [] }),
  mcDecompile: async () => ({
    directory: "/maps/coast.sdd/maps",
    smfPath: "/maps/coast.sdd/maps/coast.smf",
    exitCode: 0,
    mapInfo: MAP_INFO,
    minimap: null,
  }),
  mcReadMapinfo: async () => ({ minHeight: -50, maxHeight: 300 }),
  mcReadMapinfoForm: m.readForm,
  mcReadSkybox: async () => ({ dataUrl: null }),
  mcCancel: async () => {},
  mcOpenPath: async () => {},
}));
vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: async () => null }));
vi.mock("@/lib/fileDropClaim", () => ({ useClaimFileDrop: () => {} }));
vi.mock("../config", () => ({
  useMapconvConfig: () => [{ lastSmfDir: "" }, () => {}],
}));
vi.mock("../drafts", () => ({
  useDecompileDraft: () => [m.draft, m.saved],
}));
vi.mock("../projects", () => ({
  useMapProjects: () => ({ upsertProject: () => {} }),
}));
vi.mock("./components/MapPreview3D", () => ({ MapPreview3D: () => null }));
vi.mock("./components/mapDetailTexture", () => ({
  useFolderDetailTexture: () => undefined,
  useFolderSplats: () => undefined,
}));
vi.mock("./components/PathField", () => ({ PathField: () => null }));
vi.mock("./components/PlayabilityPanel", () => ({
  CompiledPlayability: (props: unknown) => (
    <output data-testid="playability">{JSON.stringify(props)}</output>
  ),
}));
vi.mock("./components/useStartPositionMarkers", () => ({
  useStartPositionMarkers: m.markers,
}));

const FORM: MapinfoRead = {
  name: "Coast",
  author: "Mapper",
  skyColor: [0.1, 0.2, 0.3],
  waterDamage: 4,
  gravity: 90,
  maxMetal: 0.03,
  notDeformable: true,
  terrainHardness: 2,
  terrainTypes: [{ index: 0, name: "Ground", tank: 0.5 }],
  startPositions: [
    { x: 100, z: 200 },
    { x: 300, z: 400 },
  ],
};

function setup(draft: DecompileDraft) {
  m.draft = draft;
  render(
    <MemoryRouter>
      <DecompilePage />
    </MemoryRouter>,
  );
}

const decompile = async () => {
  setup({ inputPath: "/maps/coast.sd7", result: null });
  const button = screen.getByRole<HTMLButtonElement>("button", {
    name: /^Decompile$/,
  });
  // The page asks first whether the input is a folder of maps.
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
};

/** Each section's title in page order. */
const headings = () =>
  screen
    .queryAllByRole("heading", { level: 2 })
    .filter((h) => h.closest("button"))
    .map((h) => h.textContent);

const openSection = async (name: RegExp) =>
  fireEvent.click(await screen.findByRole("heading", { name }));

const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement;

beforeEach(() => {
  m.readForm.mockResolvedValue({ form: FORM });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Decompile page settings", () => {
  it("shows the Compile page's sections after a decompile", async () => {
    await decompile();
    await screen.findByRole("heading", { name: "Map info" });
    expect(headings()).toEqual([
      "Map info",
      "Terrain",
      "Metal",
      "Start positions",
      "Sky and light",
      "Water",
      "Gameplay",
      "Terrain types",
    ]);
    expect(m.readForm).toHaveBeenCalledWith({ dir: "/maps/coast.sdd/maps" });
  });

  it("fills the fields from mapinfo.lua and lets none of them be edited", async () => {
    await decompile();
    for (const name of [
      /^Terrain$/,
      /^Map info/,
      /^Start positions/,
      /^Terrain types/,
      /^Gameplay/,
      /^Metal$/,
    ]) {
      await openSection(name);
    }
    expect(field("Terrain hardness").value).toBe("2");
    expect(field("Author").value).toBe("Mapper");
    expect(field("Team 2 X").value).toBe("300");
    expect(field("Gravity").value).toBe("90");
    expect(field("Maximum metal").value).toBe("0.03");
    const controls = [
      ...document.querySelectorAll<HTMLInputElement>("input"),
      ...screen.getAllByRole<HTMLInputElement>("combobox"),
      screen.getByRole<HTMLInputElement>("button", {
        name: "Add start position",
      }),
      screen.getByRole<HTMLInputElement>("button", { name: "Remove team 1" }),
      screen.getByRole<HTMLInputElement>("button", {
        name: "Add terrain type",
      }),
    ];
    // Take belongs to the next run, not to the map that was read.
    const read = controls.filter(
      (c) => c.getAttribute("aria-label") !== "Take",
    );
    expect(read.filter((c) => !c.disabled)).toEqual([]);
  });

  it("shows No fog for a map with none, and does not offer a world", async () => {
    m.readForm.mockResolvedValue({
      form: { ...FORM, fogStart: 10, fogEnd: 11 },
    });
    await decompile();
    await openSection(/^Sky and light/);
    const noFog = screen.getByRole<HTMLInputElement>("checkbox", {
      name: "No fog",
    });
    expect(noFog.getAttribute("aria-checked")).toBe("true");
    expect(noFog.disabled).toBe(true);
    expect(screen.queryByLabelText("Fog start")).toBeNull();
    expect(screen.queryByRole("combobox", { name: "World" })).toBeNull();
  });

  it("puts the height range and size in the Terrain section", async () => {
    await decompile();
    await openSection(/^Terrain$/);
    expect(screen.getByText("512 × 256 squares")).toBeTruthy();
    expect(screen.getByText("4096 × 2048 elmos")).toBeTruthy();
    // mapinfo.lua's range, which the engine uses over the header's.
    expect(screen.getByText("-50 → 300")).toBeTruthy();
  });

  it("gives the preview's markers the start positions the section shows", async () => {
    await decompile();
    await screen.findByRole("heading", { name: "Start positions" });
    expect(m.markers).toHaveBeenLastCalledWith(
      expect.objectContaining({
        starts: FORM.startPositions,
        worldWidth: 4096,
        worldHeight: 2048,
      }),
    );
  });

  it("shows only the Terrain section for a map with no mapinfo.lua", async () => {
    m.readForm.mockResolvedValue({ form: null });
    await decompile();
    await openSection(/^Terrain$/);
    expect(headings()).toEqual(["Terrain"]);
    expect(screen.getByText("512 × 256 squares")).toBeTruthy();
    expect(screen.queryByLabelText("Terrain hardness")).toBeNull();
  });

  it("says when mapinfo.lua cannot be read", async () => {
    m.readForm.mockRejectedValue(new Error("mapinfo.lua: syntax error"));
    await decompile();
    expect(await screen.findByText(/mapinfo\.lua: syntax error/)).toBeTruthy();
    expect(headings()).toEqual(["Terrain"]);
  });

  it("saves what it read in the decompile draft", async () => {
    await decompile();
    await waitFor(() =>
      expect(m.saved).toHaveBeenLastCalledWith(
        expect.objectContaining({
          result: expect.objectContaining({ settings: { form: FORM } }),
        }),
      ),
    );
  });

  it("shows a saved draft's sections without reading the file again", async () => {
    setup({
      inputPath: "/maps/coast.sd7",
      result: {
        directory: "/maps/coast.sdd/maps",
        mapInfo: MAP_INFO,
        settings: { form: { author: "Saved" } },
      },
    });
    await openSection(/^Map info$/);
    expect(field("Author").value).toBe("Saved");
    expect(m.readForm).not.toHaveBeenCalled();
  });

  it("reads the settings for a draft saved without them", async () => {
    setup({
      inputPath: "/maps/coast.sd7",
      result: { directory: "/maps/coast.sdd/maps", mapInfo: MAP_INFO },
    });
    await openSection(/^Map info$/);
    await waitFor(() => expect(field("Author").value).toBe("Mapper"));
  });
});

describe("Decompile page playability", () => {
  const shown = {
    smfPath: "/maps/coast.sdd/maps/coast.smf",
    outDir: "/maps/coast.sdd/maps",
    starts: FORM.startPositions,
  };
  const props = async () =>
    JSON.parse((await screen.findByTestId("playability")).textContent ?? "");

  it("shows the panel for the .smf and start positions after a decompile", async () => {
    await decompile();
    expect(await props()).toEqual(shown);
  });

  it("saves the .smf path in the decompile draft", async () => {
    await decompile();
    await waitFor(() =>
      expect(m.saved).toHaveBeenLastCalledWith(
        expect.objectContaining({
          result: expect.objectContaining({ smfPath: shown.smfPath }),
        }),
      ),
    );
  });

  it("shows the panel for a saved draft, leaving out unset teams", async () => {
    setup({
      inputPath: "/maps/coast.sd7",
      result: {
        directory: shown.outDir,
        smfPath: shown.smfPath,
        mapInfo: MAP_INFO,
        settings: {
          form: { startPositions: [null, ...(FORM.startPositions ?? [])] },
        },
      },
    });
    expect(await props()).toEqual(shown);
  });

  it("shows no panel for a draft saved without the .smf path", async () => {
    setup({
      inputPath: "/maps/coast.sd7",
      result: {
        directory: shown.outDir,
        mapInfo: MAP_INFO,
        settings: { form: FORM },
      },
    });
    await screen.findByRole("button", { name: /^Map info/ });
    expect(screen.queryByTestId("playability")).toBeNull();
  });
});
