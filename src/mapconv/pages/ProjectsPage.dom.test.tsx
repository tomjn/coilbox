// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { NewProject } from "./components/NewProjectDrawer";
import ProjectsPage from "./ProjectsPage";

const upsertProject = vi.fn();
const extra = vi.hoisted(() => ({
  project: {} as Record<string, unknown>,
  listed: [] as { id: string; previewPath: string }[],
  cardPicture: vi.fn(),
  /** What is on disk: each path's stamp. */
  disk: {} as Record<string, string>,
}));

vi.mock("../projects", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useMapProjects: () => ({
    projects: extra.listed,
    upsertProject,
    removeProject: vi.fn(),
  }),
}));
vi.mock("../bindings", () => ({
  mcCardPicture: extra.cardPicture,
  mcFileStamps: async ({ paths }: { paths: string[] }) => ({
    stamps: paths.map((p) => extra.disk[p] ?? null),
  }),
  mcOpenPath: vi.fn(),
  mcReadMapDoc: vi.fn(),
}));
vi.mock("../projectMapinfo", () => ({
  useKeptForm: () => () => undefined,
}));
vi.mock("@/content/bindings", () => ({ unitsyncArchiveTree: vi.fn() }));
vi.mock("@/content/config", () => ({
  useUnitsyncScan: () => ({ data: null, loading: false, error: null }),
  useUnitsyncThumbnails: () => ({ thumbs: {} }),
}));
vi.mock("@/play/config", () => ({
  usePreferredTarget: () => ({ target: null }),
}));
vi.mock("@/play/pages/components/MapPickerDrawer", () => ({
  MapPickerDrawer: () => null,
}));
vi.mock("./components/NewProjectDrawer", () => ({
  NewProjectDrawer: ({ onCreated }: { onCreated: (p: NewProject) => void }) => (
    <button
      type="button"
      onClick={() =>
        onCreated({
          name: "Flat",
          folder: "/maps/Flat",
          texture: "/maps/Flat/texture.png",
          heightmap: "/maps/Flat/heightmap.png",
          minHeight: 0,
          maxHeight: 200,
          ...extra.project,
        })
      }
    >
      make blank
    </button>
  ),
}));

function Compile() {
  return <output>{JSON.stringify(useLocation().state)}</output>;
}

afterEach(() => {
  cleanup();
  extra.project = {};
  extra.listed = [];
  extra.cardPicture.mockReset();
  extra.disk = {};
});

describe("the cards", () => {
  const show = () =>
    render(
      <MemoryRouter>
        <ProjectsPage />
      </MemoryRouter>,
    );
  const listed = (name: string) => ({
    id: `/${name}`,
    name,
    folderPath: `/${name}`,
    kind: "decompiled",
    previewPath: `/${name}/ground.png`,
  });

  it("show the picture that each project has, or none", async () => {
    extra.listed = [listed("Isle"), listed("Bare"), listed("Broken")];
    extra.cardPicture.mockImplementation(
      async ({ paths: [path] }: { paths: string[] }) => {
        if (path.startsWith("/Broken")) throw new Error("no");
        return path.startsWith("/Isle")
          ? { thumbFile: "isle.png", thumb: null, width: 16, height: 8 }
          : { thumbFile: null, thumb: null, width: 0, height: 0 };
      },
    );
    show();
    const picture = await screen.findByLabelText("Isle preview");
    const image = picture.querySelector("image");
    expect(image?.getAttribute("href")).toContain("isle.png");
    // Drawn in the shape of its map, which the card then crops.
    expect(picture.getAttribute("viewBox")).toBe("0 0 16 8");
    expect(image?.getAttribute("width")).toBe("16");
    expect(image?.getAttribute("height")).toBe("8");
    expect(image?.getAttribute("preserveAspectRatio")).toBe("none");
    expect(screen.queryByLabelText("Bare preview")).toBeNull();
    await waitFor(() =>
      expect(document.querySelector(".animate-spin")).toBeNull(),
    );
    expect(screen.getByText("Broken")).toBeTruthy();
  });

  it("ask for the picture again when the page is opened again", async () => {
    extra.listed = [listed("Isle")];
    extra.cardPicture.mockResolvedValue({ thumbFile: "1.png", thumb: null });
    show();
    await screen.findByLabelText("Isle preview");
    cleanup();
    extra.cardPicture.mockResolvedValue({ thumbFile: "2.png", thumb: null });
    show();
    const picture = await screen.findByLabelText("Isle preview");
    expect(picture.innerHTML).toContain("2.png");
  });

  const answer = (thumbFile: string | null) => ({
    thumbFile,
    thumb: null,
    width: 8,
    height: 8,
  });
  const comeBack = () => act(async () => void fireEvent.focus(window));

  it("show a picture saved again once the window has the focus back", async () => {
    extra.listed = [listed("Repaint")];
    extra.disk["/Repaint/ground.png"] = "1";
    extra.cardPicture.mockResolvedValue(answer("old.png"));
    show();
    const picture = await screen.findByLabelText("Repaint preview");

    await comeBack();
    expect(extra.cardPicture).toHaveBeenCalledTimes(1);

    let read = (_: ReturnType<typeof answer>) => {};
    extra.cardPicture.mockReturnValue(
      new Promise<ReturnType<typeof answer>>((resolve) => {
        read = resolve;
      }),
    );
    extra.disk["/Repaint/ground.png"] = "2";
    await comeBack();
    await waitFor(() => expect(extra.cardPicture).toHaveBeenCalledTimes(2));
    // The old picture stays while the new one is read.
    expect(picture.innerHTML).toContain("old.png");
    expect(document.querySelector(".animate-spin")).toBeNull();

    await act(async () => read(answer("new.png")));
    expect(picture.innerHTML).toContain("new.png");
  });

  it("show a picture whose file was not there before", async () => {
    extra.listed = [listed("Later")];
    extra.cardPicture.mockResolvedValue(answer(null));
    show();
    await waitFor(() =>
      expect(document.querySelector(".animate-spin")).toBeNull(),
    );

    extra.cardPicture.mockResolvedValue(answer("first.png"));
    extra.disk["/Later/ground.png"] = "1";
    await comeBack();
    const picture = await screen.findByLabelText("Later preview");
    expect(picture.innerHTML).toContain("first.png");
  });

  it("keep the old picture when the changed file gives none", async () => {
    extra.listed = [listed("Large")];
    extra.disk["/Large/ground.png"] = "1";
    extra.cardPicture.mockResolvedValue(answer("old.png"));
    show();
    const picture = await screen.findByLabelText("Large preview");

    extra.cardPicture.mockResolvedValue(answer(null));
    extra.disk["/Large/ground.png"] = "2";
    await comeBack();
    await waitFor(() => expect(extra.cardPicture).toHaveBeenCalledTimes(2));
    expect(picture.isConnected).toBe(true);
    expect(picture.innerHTML).toContain("old.png");
  });
});

describe("starting a blank map", () => {
  it("opens the Compile page with both files and the heights set", () => {
    render(
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<ProjectsPage />} />
          <Route path="/mapconv/compile" element={<Compile />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "make blank" }));
    expect(JSON.parse(screen.getByRole("status").textContent ?? "")).toEqual({
      seedOutDir: "/maps/Flat/maps",
      newProject: true,
      seedOpts: {
        maintexture: "/maps/Flat/texture.png",
        heightmap: "/maps/Flat/heightmap.png",
        outSuffix: "Flat",
        minh: 0,
        maxh: 200,
        noclamp: true,
        smooth: false,
      },
    });
  });

  it("compiles with the metal and type maps a new map came with", () => {
    extra.project = {
      metalmap: "/maps/Flat/metalmap.png",
      typemap: "/maps/Flat/typemap.png",
    };
    render(
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<ProjectsPage />} />
          <Route path="/mapconv/compile" element={<Compile />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "make blank" }));
    expect(
      JSON.parse(screen.getByRole("status").textContent ?? "").seedOpts,
    ).toMatchObject(extra.project);
  });

  it("passes a new map's info on to the Compile page", () => {
    extra.project = { mapinfo: { name: "Flat", description: "Old sand." } };
    render(
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<ProjectsPage />} />
          <Route path="/mapconv/compile" element={<Compile />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: "make blank" }));
    expect(
      JSON.parse(screen.getByRole("status").textContent ?? "").mapinfo,
    ).toEqual({ name: "Flat", description: "Old sand." });
  });
});
