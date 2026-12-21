// @vitest-environment happy-dom
/**
 * The map editor's Preview (issue #5977): the page opens on Edit with no 3D
 * view, Preview waits for the saver and then reads the map as a player would,
 * the document reaches the view with every location inert, a starmap gets its
 * sky, a map with problems lists them, and Edit brings the tools back.
 */

import { DrawerProvider } from "@picoframe/frame";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HandmadeMapItem } from "../bindings";
import { manifestToJson } from "../handmade/manifest";
import type { HandmadeMapResult } from "../handmade/read";
import type { GalaxyDoc } from "../model";
import { mapSize, startingManifest } from "./newMap";

const h = vi.hoisted(() => ({
  calls: [] as string[],
  items: [] as unknown[],
  list: vi.fn(),
  save: vi.fn(),
  forEditing: vi.fn(),
  load: vi.fn(),
  views: [] as Record<string, unknown>[],
  mounted: 0,
}));

vi.mock("../bindings", () => ({
  conquestMapList: h.list,
  conquestMapSave: h.save,
  conquestMapFileImport: vi.fn(),
  conquestMapFileRemove: vi.fn(),
}));
vi.mock("../handmade/library", () => ({
  loadHandmadeMapForEditing: h.forEditing,
  loadHandmadeMap: h.load,
}));
vi.mock("../handmade/useHandmadeMaps", () => ({
  refreshHandmadeMaps: async () => {},
}));
vi.mock("@/lib/beforeExit", () => ({ onBeforeExit: () => () => {} }));
vi.mock("../../play/config", () => ({
  usePreferredTarget: () => ({
    target: { enginePath: "/engine", dataDir: "/data" },
  }),
}));
vi.mock("../../content/config", () => ({
  useUnitsyncScan: () => ({ data: { games: [] } }),
}));
vi.mock("../../content/mapAppearanceCache", () => ({
  useKnownSpaceMaps: () => new Set<string>(),
}));
vi.mock("../../general/display", () => ({
  useReduceMotion: () => false,
  useEffectsEnabled: () => true,
  usePerformanceMode: () => false,
}));
vi.mock("../../play/useYieldToGame", () => ({ useYieldToGame: () => false }));
vi.mock("../galaxy3d/MapLoading", () => ({
  MapLoading: ({ label }: { label: string }) => <p>{label}</p>,
}));
vi.mock("../galaxy3d/GalaxyView", async () => {
  const { useEffect } = await import("react");
  return {
    GalaxyView: (props: Record<string, unknown>) => {
      h.views.push(props);
      useEffect(() => {
        h.mounted++;
        return () => {
          h.mounted--;
        };
      }, []);
      return <div data-testid="galaxy-view" />;
    },
  };
});

import MapEditorPage from "./MapEditorPage";

const STARMAP = startingManifest({
  id: "deep",
  name: "Deep",
  game: "TG",
  kind: "space",
  size: mapSize("space"),
});

function folder(json: string): HandmadeMapItem {
  const id = JSON.parse(json).id as string;
  return { folder: id, source: "imported", manifest: json, files: [] };
}

/** A document as the reader gives it, with two locations. */
function doc(over: Partial<GalaxyDoc> = {}): GalaxyDoc {
  const battle = { mapName: "Some Map" };
  return {
    id: "deep",
    name: "Deep",
    game: { shortname: "TG" },
    playerFactionId: "red",
    factions: [],
    nodes: [
      { id: "a", name: "A", pos: [0, 0], owner: "red", battle },
      { id: "b", name: "B", pos: [1, 1], owner: "blue", battle },
    ],
    links: [],
    ...over,
  } as unknown as GalaxyDoc;
}

function renderEditor() {
  return render(
    <DrawerProvider>
      <MemoryRouter initialEntries={["/map-editor/deep"]}>
        <Routes>
          <Route path="/map-editor/:id" element={<MapEditorPage />} />
        </Routes>
      </MemoryRouter>
    </DrawerProvider>,
  );
}

const radio = (name: string) => screen.getByRole("radio", { name });
const lastView = () => h.views.at(-1) ?? {};

beforeEach(() => {
  h.calls = [];
  h.views = [];
  h.mounted = 0;
  for (const mock of [h.list, h.save, h.forEditing, h.load]) mock.mockReset();
  h.items = [folder(manifestToJson(STARMAP))];
  h.list.mockImplementation(async () => ({ items: h.items }));
  h.save.mockImplementation(async ({ json }: { json: string }) => {
    h.calls.push("save");
    h.items = [folder(json)];
    return { json };
  });
  h.forEditing.mockResolvedValue({
    parts: {
      nodes: [],
      links: [],
      blockedBorders: [],
      errors: [],
      warnings: [],
    },
  });
  h.load.mockImplementation(async (id: string): Promise<HandmadeMapResult> => {
    h.calls.push(`load ${id}`);
    return { ok: true, doc: doc() };
  });
});
afterEach(cleanup);

async function openEditor() {
  renderEditor();
  await screen.findByRole("button", { name: "Location 1" });
}

describe("the editor's preview", () => {
  it("opens on Edit with no 3D view mounted", async () => {
    await openEditor();
    expect(radio("Edit").getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByTestId("galaxy-view")).toBeNull();
    expect(h.mounted).toBe(0);
    expect(h.load).not.toHaveBeenCalled();
  });

  it("waits for the saver, then reads the map", async () => {
    await openEditor();
    let finish: () => void = () => {};
    h.save.mockImplementationOnce(
      ({ json }: { json: string }) =>
        new Promise((resolve) => {
          finish = () => {
            h.calls.push("save");
            h.items = [folder(json)];
            resolve({ json });
          };
        }),
    );
    fireEvent.click(radio("Location"));
    fireEvent.click(screen.getByRole("button", { name: "Add location" }));
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));

    fireEvent.click(radio("Preview"));
    expect(screen.getByText("Reading the map…")).toBeTruthy();
    await act(async () => {});
    expect(h.load).not.toHaveBeenCalled();

    await act(async () => finish());
    await screen.findByTestId("galaxy-view");
    expect(h.calls).toEqual(["save", "load deep"]);
  });

  it("hands the document to the view with every location inert", async () => {
    await openEditor();
    fireEvent.click(radio("Preview"));
    await screen.findByTestId("galaxy-view");
    const props = lastView();
    expect((props.galaxy as GalaxyDoc).nodes.map((n) => n.id)).toEqual([
      "a",
      "b",
    ]);
    expect([...(props.inertIds as Set<string>)]).toEqual(["a", "b"]);
    expect(props.onSelect).toBeUndefined();
    expect(props.owners).toEqual({ a: "red", b: "blue" });
    expect(props.playerFactionId).toBe("red");
    expect(props.terrainPixels).toBeUndefined();
    expect(props.paused).toBe(false);
    expect(props.display).toEqual({
      reduceMotion: false,
      effects: true,
      performanceMode: false,
    });
  });

  it("gives a starmap its sky", async () => {
    await openEditor();
    fireEvent.click(radio("Preview"));
    await screen.findByTestId("galaxy-view");
    const theme = (lastView().galaxy as GalaxyDoc).theme;
    expect(theme?.starPalette?.length).toBeGreaterThan(0);
    expect(theme?.nebulaColors?.length).toBeGreaterThan(0);
  });

  it("leaves a land map's theme alone", async () => {
    h.load.mockResolvedValueOnce({
      ok: true,
      doc: doc({ terrain: { image: "asset://picture.png" } } as never),
    });
    await openEditor();
    fireEvent.click(radio("Preview"));
    await screen.findByTestId("galaxy-view");
    expect((lastView().galaxy as GalaxyDoc).theme).toBeUndefined();
  });

  it("lists a failed read's problems in place of the view", async () => {
    h.load.mockResolvedValueOnce({
      ok: false,
      errors: [{ code: "lane-missing", message: "Star 2 has no lane." }],
    });
    await openEditor();
    fireEvent.click(radio("Preview"));
    expect(await screen.findByText(/Star 2 has no lane\./)).toBeTruthy();
    expect(screen.queryByTestId("galaxy-view")).toBeNull();
  });

  it("turns Undo and Redo off and hides the tools", async () => {
    await openEditor();
    fireEvent.click(radio("Preview"));
    await screen.findByTestId("galaxy-view");
    for (const name of ["Undo", "Redo"]) {
      expect(
        (screen.getByRole("button", { name }) as HTMLButtonElement).disabled,
      ).toBe(true);
    }
    for (const name of ["Location", "Link", "Model"]) {
      expect(screen.queryByRole("radio", { name })).toBeNull();
    }
    expect(screen.queryByRole("button", { name: "Location 1" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Play setup" })).toBeNull();
  });

  it("unmounts the view on Edit and brings the tools back", async () => {
    await openEditor();
    fireEvent.click(radio("Preview"));
    await screen.findByTestId("galaxy-view");
    // The count is kept by an effect, which can run after the view is found.
    await waitFor(() => expect(h.mounted).toBe(1));
    fireEvent.click(radio("Edit"));
    expect(screen.queryByTestId("galaxy-view")).toBeNull();
    expect(h.mounted).toBe(0);
    expect(radio("Location")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Location 1" })).toBeTruthy();
  });

  it("reads the map again each time Preview is chosen", async () => {
    await openEditor();
    fireEvent.click(radio("Preview"));
    await screen.findByTestId("galaxy-view");
    fireEvent.click(radio("Edit"));
    fireEvent.click(radio("Preview"));
    await screen.findByTestId("galaxy-view");
    await waitFor(() => expect(h.load).toHaveBeenCalledTimes(2));
  });
});
