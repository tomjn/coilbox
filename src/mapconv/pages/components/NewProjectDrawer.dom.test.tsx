// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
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

vi.mock("../../bindings", () => ({
  mcCreateProject: vi.fn(),
  mcCreateBlankProject: (args: Parameters<typeof create>[0]) => create(args),
}));
vi.mock("../../config", () => ({
  useMapconvConfig: () => [{ lastOutDir: "/maps" }, vi.fn()],
}));
vi.mock("./PathField", () => ({ PathField: () => null }));

window.HTMLElement.prototype.scrollIntoView = () => {};
window.HTMLElement.prototype.hasPointerCapture = () => false;

afterEach(cleanup);

function openBlank(onCreated = vi.fn()) {
  render(
    <NewProjectDrawer open onOpenChange={vi.fn()} onCreated={onCreated} />,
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
      groundHeight: 100,
    });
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
