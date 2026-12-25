// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { NewProject } from "./components/NewProjectDrawer";
import ProjectsPage from "./ProjectsPage";

const upsertProject = vi.fn();
const extra = vi.hoisted(() => ({
  project: {} as Record<string, unknown>,
}));

vi.mock("../projects", () => ({
  useMapProjects: () => ({
    projects: [],
    upsertProject,
    removeProject: vi.fn(),
  }),
}));
vi.mock("../projectMapinfo", () => ({ useHasKeptForm: () => () => false }));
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
