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
import { afterEach, expect, it, vi } from "vitest";
import { SHAPES } from "../../brushShapes";
import type { ShapeChoice } from "../../brushStamps";
import { NO_PAINT } from "../../groundPaint";
import { BrushShapeFields } from "./BrushShapeFields";
import { useSculptToolState } from "./useSculptToolState";

vi.mock("./useSculptBrush", () => ({ useSculptBrush: () => {} }));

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
  const materials = { brush: null, brushError: null, pictures: new Map() };
  const map = { worldWidth: 1024, worldHeight: 1024, handle: null };
  return renderHook(
    () =>
      useSculptToolState({
        ...{ ground, sculpted, ...map, whyNot: null, flat: false },
        ...{ active: false, symmetry: "none", paint, materials },
      }),
    {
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

it("is Round where the shape that was kept is not known", () => {
  const storage = memoryStorage();
  const first = mount(storage);
  const mine = { shape: "mine", angle: 45, angleWay: "fixed" } as never;
  act(() => first.result.current.setShape(mine));
  first.unmount();
  expect(mount(storage).result.current.shape.shape).toBe("round");
});
