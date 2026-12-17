// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapProject } from "../../projects";
import { NewProjectDrawer } from "./NewProjectDrawer";

const create = vi.fn(
  async (_args: {
    parent: string;
    name: string;
    width: number;
    height: number;
    colour: [number, number, number];
  }) => ({
    folder: "/maps/Flat",
    texture: "/maps/Flat/texture.png",
    heightmap: "/maps/Flat/heightmap.png",
  }),
);

const m = vi.hoisted(() => ({
  config: {} as Record<string, unknown>,
  setConfig: vi.fn(),
  picker: "",
}));

const generated = vi.fn(async (_args: unknown) => ({
  folder: "/maps/Land",
  texture: "/maps/Land/texture.png",
  heightmap: "/maps/Land/heightmap.png",
}));

vi.mock("./MapPreview3D", () => ({
  MapPreview3D: (p: { heightWords: { words: Uint16Array } }) => (
    <div data-testid="preview">
      {p.heightWords.words.reduce((sum, w) => sum + w, 0)}
    </div>
  ),
}));

vi.mock("../../bindings", () => ({
  mcCreateProject: vi.fn(),
  mcReadMapDoc: async () => ({ text: null }),
  mcCreateGeneratedProject: (args: unknown) => generated(args),
  mcCreateBlankProject: (args: Parameters<typeof create>[0]) => create(args),
}));
vi.mock("../../config", () => ({
  useMapconvConfig: () => [m.config, m.setConfig],
}));
vi.mock("./PathField", () => ({
  PathField: ({ label, value }: { label: string; value: string }) => {
    if (label === "Location") m.picker = value;
    return null;
  },
}));

window.HTMLElement.prototype.scrollIntoView = () => {};
window.HTMLElement.prototype.hasPointerCapture = () => false;

beforeEach(() => {
  m.config = { lastOutDir: "/maps", rememberDirs: true };
  m.setConfig.mockClear();
});
afterEach(cleanup);

function openBlank(onCreated = vi.fn(), projects: MapProject[] = []) {
  render(
    <NewProjectDrawer
      open
      projects={projects}
      onOpenChange={vi.fn()}
      onCreated={onCreated}
    />,
  );
  fireEvent.click(screen.getByRole("radio", { name: "Blank map" }));
  return onCreated;
}

describe("NewProjectDrawer blank map", () => {
  it("offers even sizes from 2 to 32", () => {
    openBlank();
    fireEvent.keyDown(screen.getByRole("combobox", { name: /Width/ }), {
      key: "ArrowDown",
    });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(
      Array.from({ length: 16 }, (_, i) => String((i + 1) * 2)),
    );
  });

  it("makes the map and hands back its heightmap and ground height", async () => {
    const onCreated = openBlank();
    await vi.waitFor(() => expect(m.picker).toBe("/maps"));
    fireEvent.change(screen.getByRole("textbox", { name: /Map name/ }), {
      target: { value: "Flat" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create project" }));
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(create).toHaveBeenCalledWith({
      parent: "/maps",
      name: "Flat",
      width: 8,
      height: 8,
      colour: [111, 106, 79],
    });
    expect(onCreated).toHaveBeenCalledWith({
      name: "Flat",
      folder: "/maps/Flat",
      texture: "/maps/Flat/texture.png",
      heightmap: "/maps/Flat/heightmap.png",
      minHeight: 0,
      maxHeight: 200,
    });
  });

  it("remembers the folder the project was made in", async () => {
    const onCreated = openBlank();
    await vi.waitFor(() => expect(m.picker).toBe("/maps"));
    fireEvent.change(screen.getByRole("textbox", { name: /Map name/ }), {
      target: { value: "Flat" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create project" }));
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(m.setConfig).toHaveBeenCalledWith({
      ...m.config,
      lastProjectParent: "/maps",
    });
  });

  it("suggests that folder over the last compile output", async () => {
    m.config = { lastOutDir: "/maps/Flat/maps", lastProjectParent: "/mine" };
    openBlank();
    await vi.waitFor(() => expect(m.picker).toBe("/mine"));
  });

  it("suggests nothing inside a project when none is remembered", async () => {
    m.config = { lastOutDir: "/maps/Flat/maps" };
    openBlank(vi.fn(), [
      { folderPath: "/maps/Flat", kind: "compile", outDir: "/maps/Flat/maps" },
    ] as MapProject[]);
    await vi.waitFor(() => expect(m.picker).toBe("/maps"));
  });

  it("needs a ground height above the sea", () => {
    openBlank();
    fireEvent.change(screen.getByRole("textbox", { name: /Map name/ }), {
      target: { value: "Flat" },
    });
    fireEvent.change(
      screen.getByRole("spinbutton", { name: /Ground height/ }),
      {
        target: { value: "0" },
      },
    );
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Create project" })
        .disabled,
    ).toBe(true);
  });
});

describe("NewProjectDrawer generated land", () => {
  function openGenerated(onCreated = vi.fn()) {
    render(
      <NewProjectDrawer
        open
        projects={[]}
        onOpenChange={vi.fn()}
        onCreated={onCreated}
      />,
    );
    fireEvent.click(screen.getByRole("radio", { name: "Generated land" }));
    return onCreated;
  }
  const seed = (value: string) =>
    fireEvent.change(screen.getByRole("spinbutton", { name: /Seed/ }), {
      target: { value },
    });
  const preview = () => screen.getByTestId("preview").textContent;

  it("updates the preview when the seed changes", async () => {
    openGenerated();
    seed("1");
    const first = await vi.waitFor(() => {
      expect(screen.queryByRole("status")).toBeNull();
      return preview();
    });
    seed("2");
    await vi.waitFor(() => expect(preview()).not.toBe(first));
  });

  it("makes the map between the deepest sea and the highest ground", async () => {
    const onCreated = openGenerated();
    await vi.waitFor(() => expect(m.picker).toBe("/maps"));
    fireEvent.change(screen.getByRole("textbox", { name: /Map name/ }), {
      target: { value: "Land" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create project" }));
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalled(), 5000);
    expect(generated).toHaveBeenCalledWith(
      expect.objectContaining({ width: 8, height: 8, side: 512 }),
    );
    expect(onCreated).toHaveBeenCalledWith(
      expect.objectContaining({
        minHeight: -100,
        maxHeight: 400,
        groundDetail: true,
      }),
    );
  });
});
