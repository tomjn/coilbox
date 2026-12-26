// @vitest-environment happy-dom
/** New project in the folder of a project that is still listed, over the real list. */
import { memoryStorage, PersistentStoreProvider } from "@picoframe/frame";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { act } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { type ProjectInput, useMapProjects } from "../projects";
import type { NewProject } from "./components/NewProjectDrawer";
import ProjectsPage from "./ProjectsPage";

const m = vi.hoisted(() => ({
  asked: [] as string[][],
  upsert: (_: object) => {},
}));

vi.mock("../bindings", () => ({
  mcCardPicture: async ({ paths }: { paths: string[] }) => {
    m.asked.push(paths);
    return { thumbFile: null, thumb: null, width: 0, height: 0 };
  },
  mcOpenPath: vi.fn(),
  mcReadMapDoc: vi.fn(),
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
          name: "Isle",
          folder: "/maps/Isle",
          texture: "/maps/Isle/texture.png",
        } as NewProject)
      }
    >
      make Isle
    </button>
  ),
}));

/** Lends the test the list that the page shows. */
function List() {
  const { upsertProject } = useMapProjects();
  m.upsert = (p) => upsertProject(p as ProjectInput);
  return null;
}

afterEach(cleanup);

it("does not show the map that an earlier project there was compiled to", async () => {
  const upsert = (p: ProjectInput) => m.upsert(p);
  render(
    <PersistentStoreProvider storage={memoryStorage()}>
      <MemoryRouter>
        <List />
        <ProjectsPage />
      </MemoryRouter>
    </PersistentStoreProvider>,
  );
  const isle: ProjectInput = {
    folderPath: "/maps/Isle",
    name: "Isle",
    kind: "compile",
    outDir: "/maps/Isle/maps",
  };
  await act(async () =>
    upsert({ ...isle, compiledPicture: "/elsewhere/Isle.jpg" }),
  );
  expect(m.asked.at(-1)?.[0]).toBe("/elsewhere/Isle.jpg");
  // One that says nothing of it keeps it, as Open from folder does.
  await act(async () => upsert({ ...isle, name: "Isle 2" }));
  expect(m.asked.at(-1)?.[0]).toBe("/elsewhere/Isle.jpg");

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "make Isle" }));
  });
  expect(m.asked.at(-1)).toEqual([
    "/maps/Isle/maps/Isle.jpg",
    "/maps/Isle/texture.png",
    "/maps/Isle/minimap.png",
  ]);
});
