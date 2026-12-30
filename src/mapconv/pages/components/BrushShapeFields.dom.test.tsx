// @vitest-environment happy-dom
/** The shape of the Sculpt tool's brush: its fields, and that it is kept (issue #7355). */
import { memoryStorage, PersistentStoreProvider } from "@picoframe/frame";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SHAPES } from "../../brushShapes";
import type { ShapeChoice } from "../../brushStamps";
import { NO_PAINT } from "../../groundPaint";
import { forgetBrushShapes } from "../../useBrushShapes";
import { BrushShapeFields } from "./BrushShapeFields";
import { useSculptToolState } from "./useSculptToolState";

vi.mock("../../useClimb", () => ({ useClimb: () => 22 }));
vi.mock("./useSculptBrush", () => ({ useSculptBrush: () => {} }));
const commands = vi.hoisted(() => ({
  mcListBrushShapes: vi.fn(),
  mcAddBrushShape: vi.fn(),
  mcRemoveBrushShape: vi.fn(),
  open: vi.fn(),
}));
vi.mock("../../bindings", () => commands);
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: commands.open }));
vi.mock("@/lib/assetUrl", () => ({ mapconvThumbUrl: (file: string) => file }));

const ID = "a".repeat(32);
const mine = { id: ID, name: "Mine", file: "mine.png" };

beforeEach(() => {
  vi.resetAllMocks();
  forgetBrushShapes();
  commands.mcListBrushShapes.mockResolvedValue({ shapes: [] });
});
afterEach(cleanup);

const show = (value: ShapeChoice) => {
  const onChange = vi.fn();
  render(
    <BrushShapeFields shapes={SHAPES} value={value} onChange={onChange} />,
  );
  return onChange;
};

it("has an angle for each shape but Round", () => {
  show({ shape: "round", angle: 0, angleWay: "fixed" });
  expect(screen.getByRole("combobox", { name: "Shape" })).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: "Angle" })).toBeNull();
  cleanup();
  const onChange = show({ shape: "ridge", angle: 0, angleWay: "fixed" });
  const angle = screen.getByRole("textbox", { name: "Angle" });
  fireEvent.change(angle, { target: { value: "-90" } });
  fireEvent.keyDown(angle, { key: "Enter" });
  expect(onChange).toHaveBeenCalledWith({
    shape: "ridge",
    angle: 270,
    angleWay: "fixed",
  });
});

it("opens its list beside the field, so the chosen shape hides none", () => {
  show({ shape: "rock", angle: 0, angleWay: "fixed" });
  const field = screen.getByRole("combobox", { name: "Shape" });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(screen.getAllByRole("option")).toHaveLength(8);
  const list = screen.getByRole("listbox");
  expect(list.closest("[data-radix-popper-content-wrapper]")).toBeTruthy();
});

it("takes no angle where the typed one does not count", () => {
  show({ shape: "ridge", angle: 20, angleWay: "random" });
  const angle = screen.getByRole("textbox", { name: "Angle" });
  expect(angle).toHaveProperty("disabled", true);
});

const mount = (storage = memoryStorage()) => {
  const ground = { heights: null, bare: null, under: null };
  const sculpted = {
    ...{ changes: null, ready: true, error: null, painted: NO_PAINT },
  } as never;
  const paint = {
    ...{ on: false, setOn: () => {}, material: "sand" },
    setMaterial: () => {},
  };
  const madeOf = {
    ...{ rulesOff: NO_PAINT.squares, floorIsPainted: false, patches: [] },
    ...{ landforms: NO_PAINT, paint: NO_PAINT },
  };
  const materials = { brush: null, brushError: null, pictures: new Map() };
  const map = { worldWidth: 1024, worldHeight: 1024, handle: null };
  return renderHook(
    (props: { cover?: string }) =>
      useSculptToolState({
        ...{ ground, sculpted, ...map, whyNot: null, flat: false },
        ...{ active: false, symmetry: "none", paint, materials },
        ...{ game: { name: "", onChange: () => {} } },
        ...{ tiles: null, madeOf: { ...madeOf, ...props } },
      }),
    {
      initialProps: {},
      wrapper: ({ children }) => (
        <PersistentStoreProvider storage={storage}>
          {children}
        </PersistentStoreProvider>
      ),
    },
  );
};

it("is kept with the radius and the strength for the next project", () => {
  const storage = memoryStorage();
  const first = mount(storage);
  const shape = { shape: "dunes", angle: 45, angleWay: "follow" } as const;
  act(() => first.result.current.setShape(shape));
  act(() => first.result.current.setRadius(400));
  act(() => first.result.current.setStrength(20));
  first.unmount();
  const next = mount(storage).result.current;
  expect(next).toMatchObject({ shape, radius: 400, strength: 20 });
});

it("goes from Decks to Raise with the last metal, and stays there", () => {
  const { result, rerender } = mount(memoryStorage());
  rerender({ cover: "metal" });
  act(() => result.current.setWay("decks"));
  expect(result.current.way).toBe("decks");
  rerender({ cover: "grass" });
  expect(result.current.way).toBe("raise");
  rerender({ cover: "metal" });
  expect(result.current.way).toBe("raise");
});

it("has Deck where decks can be, and is Round elsewhere without forgetting it", () => {
  const { result, rerender } = mount(memoryStorage());
  act(() =>
    result.current.setShape({ shape: "deck", angle: 0, angleWay: "fixed" }),
  );
  expect(result.current).toMatchObject({ hasDeck: false });
  expect(result.current.shape.shape).toBe("round");
  rerender({ cover: "metal" });
  expect(result.current).toMatchObject({ hasDeck: true });
  expect(result.current.shape.shape).toBe("deck");
  act(() => result.current.setWay("smooth"));
  expect(result.current.shape.shape).toBe("round");
  act(() => result.current.setWay("level"));
  expect(result.current.shape.shape).toBe("deck");
});

it("is Round where the shape that was kept is not known", () => {
  const storage = memoryStorage();
  const first = mount(storage);
  const mine = { shape: "mine", angle: 45, angleWay: "fixed" } as never;
  act(() => first.result.current.setShape(mine));
  first.unmount();
  expect(mount(storage).result.current.shape.shape).toBe("round");
});

const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });

it("adds a picture as a shape, which is then selected", async () => {
  const onChange = show({ shape: "round", angle: 30, angleWay: "fixed" });
  commands.open.mockResolvedValue("/pictures/Mine.png");
  commands.mcAddBrushShape.mockResolvedValue(mine);
  commands.mcListBrushShapes.mockResolvedValue({ shapes: [mine] });
  await press("Add shape");
  expect(commands.mcAddBrushShape).toHaveBeenCalledWith({
    source: "/pictures/Mine.png",
  });
  expect(onChange).toHaveBeenCalledWith({
    shape: ID,
    angle: 30,
    angleWay: "fixed",
  });
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Shape" }), {
    key: "Enter",
  });
  const options = screen.getAllByRole("option");
  expect(options).toHaveLength(9);
  expect(options[8].textContent).toBe("Mine");
});

it("says why a picture cannot be added", async () => {
  const onChange = show({ shape: "round", angle: 0, angleWay: "fixed" });
  commands.open.mockResolvedValue("/pictures/black.png");
  commands.mcAddBrushShape.mockRejectedValue(
    new Error("The picture is all black."),
  );
  await press("Add shape");
  expect(screen.getByRole("alert").textContent).toContain("all black");
  expect(onChange).not.toHaveBeenCalled();
});

it("removes a loaded shape and goes back to the first", async () => {
  commands.mcListBrushShapes.mockResolvedValue({ shapes: [mine] });
  commands.mcRemoveBrushShape.mockResolvedValue({});
  const onChange = show({ shape: ID, angle: 0, angleWay: "fixed" });
  await press("Remove");
  expect(commands.mcRemoveBrushShape).toHaveBeenCalledWith({ id: ID });
  expect(onChange).toHaveBeenCalledWith({
    shape: "round",
    angle: 0,
    angleWay: "fixed",
  });
});

it("has nothing to remove of coilbox's own", () => {
  show({ shape: "rock", angle: 0, angleWay: "fixed" });
  expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
});

it("keeps a loaded shape while the list is not there", async () => {
  let answer = (_: unknown) => {};
  commands.mcListBrushShapes.mockReturnValue(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  const storage = memoryStorage();
  const first = mount(storage);
  act(() =>
    first.result.current.setShape({ shape: ID, angle: 0, angleWay: "fixed" }),
  );
  expect(first.result.current.shape.shape).toBe(ID);
  await act(async () => answer({ shapes: [] }));
  expect(first.result.current.shape.shape).toBe("round");
});
