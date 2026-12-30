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
  listed: [] as {
    id: string;
    previewPath: string;
    kind?: string;
    compiledPicture?: string;
  }[],
  cardPicture: vi.fn(),
  imageInfo: vi.fn(),
  keep: vi.fn(),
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
  mcImageInfo: extra.imageInfo,
  mcFileStamps: async ({ paths }: { paths: string[] }) => ({
    stamps: paths.map((p) => extra.disk[p] ?? null),
  }),
  mcOpenPath: vi.fn(),
  mcReadMapDoc: vi.fn(),
}));
vi.mock("../projectMapinfo", () => ({
  useKeptForm: () => () => undefined,
  useKeepNewProject: () => extra.keep,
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
  extra.imageInfo.mockReset();
  extra.keep.mockReset();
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

  /** A command that reads no picture over 2048 pixels: it answers from the copy
   *  `mcImageInfo` leaves, and passes over a file with none. */
  function largeFiles(...small: string[]) {
    const copies = new Map<string, string>(
      Object.entries(extra.disk).map(([path, stamp]) => [path, stamp]),
    );
    const reads: { path: string; done: () => void; fail: () => void }[] = [];
    extra.cardPicture.mockImplementation(
      async ({ paths }: { paths: string[] }) => {
        for (const path of paths) {
          const stamp = extra.disk[path];
          if (!stamp) continue;
          if (small.includes(path)) return answer(`${path}-${stamp}`);
          if (copies.get(path) === stamp) return answer(`${path}-${stamp}`);
        }
        return answer(null);
      },
    );
    extra.imageInfo.mockImplementation(
      ({ path }: { path: string }) =>
        new Promise((resolve, reject) => {
          reads.push({
            path,
            done: () => {
              copies.set(path, extra.disk[path]);
              resolve({ width: 8, height: 8, thumb: "data:," });
            },
            fail: () => reject(new Error("no")),
          });
        }),
    );
    return reads;
  }
  const shown = async (name: string) =>
    (await screen.findByLabelText(`${name} preview`)).innerHTML;

  it("make the 3D view's copy of a changed large texture", async () => {
    extra.listed = [listed("Huge")];
    extra.disk["/Huge/ground.png"] = "1";
    const reads = largeFiles();
    show();
    expect(await shown("Huge")).toContain("ground.png-1");
    expect(extra.imageInfo).not.toHaveBeenCalled();

    extra.disk["/Huge/ground.png"] = "2";
    await comeBack();
    await waitFor(() => expect(reads).toHaveLength(1));
    expect(extra.imageInfo).toHaveBeenCalledWith({
      path: "/Huge/ground.png",
      max: 2048,
    });
    expect(await shown("Huge")).toContain("ground.png-1");
    await act(async () => reads[0].done());
    await waitFor(async () =>
      expect(await shown("Huge")).toContain("ground.png-2"),
    );
  });

  it("read nothing large when the page is opened", async () => {
    extra.listed = [listed("Unread")];
    extra.disk["/Unread/ground.png"] = "1";
    largeFiles();
    extra.cardPicture.mockResolvedValue(answer(null));
    show();
    await waitFor(() =>
      expect(document.querySelector(".animate-spin")).toBeNull(),
    );
    await comeBack();
    expect(extra.imageInfo).not.toHaveBeenCalled();
  });

  it("make no copy for a changed texture that is small", async () => {
    extra.listed = [listed("Small")];
    extra.disk["/Small/ground.png"] = "1";
    largeFiles("/Small/ground.png");
    show();
    await screen.findByLabelText("Small preview");
    extra.disk["/Small/ground.png"] = "2";
    await comeBack();
    await waitFor(async () =>
      expect(await shown("Small")).toContain("ground.png-2"),
    );
    expect(extra.imageInfo).not.toHaveBeenCalled();
  });

  it("make no copy of a compiled project's ground texture", async () => {
    extra.listed = [
      { ...listed("Done"), kind: "compile", compiledPicture: "/Done/map.jpg" },
    ];
    extra.disk["/Done/map.jpg"] = "1";
    extra.disk["/Done/ground.png"] = "1";
    largeFiles("/Done/map.jpg");
    show();
    await screen.findByLabelText("Done preview");
    extra.disk["/Done/ground.png"] = "2";
    await comeBack();
    await waitFor(() => expect(extra.cardPicture).toHaveBeenCalledTimes(2));
    expect(await shown("Done")).toContain("map.jpg-1");
    expect(extra.imageInfo).not.toHaveBeenCalled();
  });

  it("make one copy at a time, and none once the page has closed", async () => {
    extra.listed = [listed("One"), listed("Two"), listed("Three")];
    for (const name of ["One", "Two", "Three"])
      extra.disk[`/${name}/ground.png`] = "1";
    const reads = largeFiles();
    show();
    await screen.findByLabelText("Three preview");
    for (const name of ["One", "Two", "Three"])
      extra.disk[`/${name}/ground.png`] = "2";
    await comeBack();
    await waitFor(() => expect(reads).toHaveLength(1));
    await act(async () => reads[0].done());
    await waitFor(() => expect(reads).toHaveLength(2));
    cleanup();
    await act(async () => reads[1].done());
    expect(reads).toHaveLength(2);
  });

  it("keep the old picture when the copy cannot be made", async () => {
    extra.listed = [
      { ...listed("Torn"), previewPath: "/Torn/texture.png" },
      listed("After"),
    ];
    extra.disk["/Torn/texture.png"] = "1";
    extra.disk["/Torn/minimap.png"] = "1";
    extra.disk["/After/ground.png"] = "1";
    const reads = largeFiles("/Torn/minimap.png");
    show();
    await screen.findByLabelText("After preview");
    extra.disk["/Torn/texture.png"] = "2";
    extra.disk["/After/ground.png"] = "2";
    await comeBack();
    await waitFor(() => expect(reads).toHaveLength(1));
    await act(async () => reads[0].fail());
    // Not the minimap, and the next card still gets its turn.
    expect(await shown("Torn")).toContain("texture.png-1");
    await waitFor(() => expect(reads).toHaveLength(2));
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
      openProject: true,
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

  it("keeps a new map's info for its project", () => {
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
    expect(extra.keep).toHaveBeenCalledWith(
      "/maps/Flat/maps",
      { name: "Flat", description: "Old sand." },
      expect.objectContaining({ maintexture: "/maps/Flat/texture.png" }),
    );
  });
});
