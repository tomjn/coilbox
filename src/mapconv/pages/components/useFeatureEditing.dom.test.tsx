// @vitest-environment happy-dom
/**
 * The Features tool's gestures on the 3D view (issue #6081): a click on the
 * ground places the chosen feature, a press on a feature selects it and picks it
 * up and the drop is one move, a drag on bare ground draws a box that selects
 * what is inside it, or turns the feature in hand before it is placed, the keys act on the selection unless a field has focus, and
 * a press something else took is not a click.
 *
 * The camera and the rays are real three.js, looking straight down at a 1024 by
 * 1024 map from 10 scene units up, so the centre of a 100 pixel canvas is
 * (512, 512) and one pixel is a little under 8.3 elmos. Only the renderer is a
 * stand-in.
 */
import { renderHook } from "@testing-library/react";
import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapScene3D } from "@/lib/mapScene";
import type { MapFeature } from "../../mapDoc";
import {
  pixel,
  pointer,
  SCALE,
  topDownView,
  WORLD,
} from "./gestures.testhelper";
import { type FeatureEditing, useFeatureEditing } from "./useFeatureEditing";

function scene() {
  const { dom, camera } = topDownView();
  const controls = { enabled: true };
  const handle = {
    renderer: { domElement: dom },
    camera,
    controls,
    scale: SCALE,
    render: vi.fn(),
  } as unknown as MapScene3D;
  return { dom, handle, controls };
}

const tree = (x: number, z: number): MapFeature => ({
  name: "treetype0",
  x,
  z,
  rot: 0,
});

let features: MapFeature[];
let calls: {
  onSelect: ReturnType<typeof vi.fn>;
  onPlace: ReturnType<typeof vi.fn>;
  onHold: ReturnType<typeof vi.fn>;
  onMove: ReturnType<typeof vi.fn>;
  onDelete: ReturnType<typeof vi.fn>;
  onTurn: ReturnType<typeof vi.fn>;
  onPreview: ReturnType<typeof vi.fn>;
  onEscape: ReturnType<typeof vi.fn>;
};

function mount(opts: Partial<FeatureEditing> = {}) {
  const s = scene();
  const hook = renderHook((props: FeatureEditing) => useFeatureEditing(props), {
    initialProps: {
      handle: s.handle,
      active: true,
      worldWidth: WORLD,
      worldHeight: WORLD,
      groundAt: null,
      features,
      selected: [],
      placing: true,
      ...(calls as unknown as Pick<
        FeatureEditing,
        | "onSelect"
        | "onPlace"
        | "onHold"
        | "onMove"
        | "onDelete"
        | "onTurn"
        | "onPreview"
        | "onEscape"
      >),
      ...opts,
    },
  });
  return { ...s, hook };
}

beforeEach(() => {
  features = [tree(256, 256), tree(768, 256), tree(256, 768)];
  calls = {
    onSelect: vi.fn(),
    onPlace: vi.fn(),
    onHold: vi.fn(),
    onMove: vi.fn(),
    onDelete: vi.fn(),
    onTurn: vi.fn(),
    onPreview: vi.fn(),
    onEscape: vi.fn(() => false),
  };
});

afterEach(() => {
  document.body.innerHTML = "";
});

describe("a click on the ground", () => {
  it("places a feature, on a whole elmo", () => {
    const { dom } = mount();
    dom.dispatchEvent(pointer("pointerdown", pixel(600), 50));
    dom.dispatchEvent(pointer("pointerup", pixel(600), 50));
    expect(calls.onPlace).toHaveBeenCalledTimes(1);
    const at = calls.onPlace.mock.calls[0][0];
    expect(Number.isInteger(at.x)).toBe(true);
    expect(Number.isInteger(at.z)).toBe(true);
    expect(Math.abs(at.x - 600)).toBeLessThanOrEqual(10);
    expect(at.z).toBe(512);
  });

  it("places nothing with no feature chosen, and lets go of the selection", () => {
    const { dom } = mount({ placing: false, selected: [0] });
    dom.dispatchEvent(pointer("pointerdown", 50, 50));
    dom.dispatchEvent(pointer("pointerup", 50, 50));
    expect(calls.onPlace).not.toHaveBeenCalled();
    expect(calls.onSelect).toHaveBeenCalledWith([]);
  });

  it("is not a click when another handler took the press", () => {
    const { dom } = mount();
    // Added first, so it runs first, as the start positions' drag does.
    dom.addEventListener("pointerdown", (e) => e.preventDefault(), {
      capture: true,
    });
    dom.dispatchEvent(pointer("pointerdown", 50, 50));
    dom.dispatchEvent(pointer("pointerup", 50, 50));
    expect(calls.onPlace).not.toHaveBeenCalled();
  });

  it("does nothing when the tool is off", () => {
    const { dom } = mount({ active: false });
    dom.dispatchEvent(pointer("pointerdown", 50, 50));
    dom.dispatchEvent(pointer("pointerup", 50, 50));
    expect(calls.onPlace).not.toHaveBeenCalled();
  });
});

describe("a press on a feature", () => {
  const on = () => pixel(256);

  it("selects it and takes the pointer from the camera", () => {
    const { dom, controls } = mount();
    dom.dispatchEvent(pointer("pointerdown", on(), on()));
    expect(calls.onSelect).toHaveBeenCalledWith([0]);
    expect(controls.enabled).toBe(false);
    dom.dispatchEvent(pointer("pointerup", on(), on()));
    expect(controls.enabled).toBe(true);
    expect(calls.onPlace).not.toHaveBeenCalled();
    expect(calls.onMove).not.toHaveBeenCalled();
  });

  it("picks the feature nearest the pointer", () => {
    const { dom } = mount();
    dom.dispatchEvent(pointer("pointerdown", pixel(768), on()));
    expect(calls.onSelect).toHaveBeenCalledWith([1]);
  });

  it("moves once, on release, by a whole number of elmos", () => {
    const { dom } = mount();
    dom.dispatchEvent(pointer("pointerdown", on(), on()));
    for (const step of [10, 20, 30, 40]) {
      dom.dispatchEvent(pointer("pointermove", on() + step, on()));
    }
    // The selection's rings follow the pointer, and nothing is saved on the way.
    expect(calls.onPreview).toHaveBeenCalled();
    expect(calls.onMove).not.toHaveBeenCalled();
    dom.dispatchEvent(pointer("pointerup", on() + 40, on()));
    expect(calls.onMove).toHaveBeenCalledTimes(1);
    const [by, indices] = calls.onMove.mock.calls[0];
    expect(indices).toEqual([0]);
    expect(Number.isInteger(by.x)).toBe(true);
    expect(by.x).toBeGreaterThan(200);
    expect(by.z).toBe(0);
    expect(calls.onPreview.mock.lastCall).toEqual([null]);
  });

  it("moves the whole selection when the feature is in it", () => {
    const { dom } = mount({ selected: [0, 1] });
    dom.dispatchEvent(pointer("pointerdown", on(), on()));
    expect(calls.onSelect).not.toHaveBeenCalled();
    dom.dispatchEvent(pointer("pointermove", on(), on() + 20));
    dom.dispatchEvent(pointer("pointerup", on(), on() + 20));
    expect(calls.onMove.mock.calls[0][1]).toEqual([0, 1]);
  });

  it("narrows a selection of several to the one clicked", () => {
    const { dom } = mount({ selected: [0, 1] });
    dom.dispatchEvent(pointer("pointerdown", on(), on()));
    dom.dispatchEvent(pointer("pointerup", on(), on()));
    expect(calls.onSelect).toHaveBeenCalledWith([0]);
    expect(calls.onMove).not.toHaveBeenCalled();
  });

  it("holds the selection at the map's edge", () => {
    const { dom } = mount();
    dom.dispatchEvent(pointer("pointerdown", on(), on()));
    dom.dispatchEvent(pointer("pointermove", -20, on()));
    dom.dispatchEvent(pointer("pointerup", -20, on()));
    expect(calls.onMove.mock.calls[0][0].x).toBe(-256);
  });

  it("saves nothing when dropped where it began", () => {
    const { dom } = mount();
    dom.dispatchEvent(pointer("pointerdown", on(), on()));
    dom.dispatchEvent(pointer("pointermove", on() + 30, on()));
    dom.dispatchEvent(pointer("pointermove", on(), on()));
    dom.dispatchEvent(pointer("pointerup", on(), on()));
    expect(calls.onMove).not.toHaveBeenCalled();
    expect(calls.onPreview.mock.lastCall).toEqual([null]);
  });

  it("saves nothing when the drag is cancelled", () => {
    const { dom, controls } = mount();
    dom.dispatchEvent(pointer("pointerdown", on(), on()));
    dom.dispatchEvent(pointer("pointermove", on() + 30, on()));
    dom.dispatchEvent(pointer("pointercancel", on() + 30, on()));
    expect(calls.onMove).not.toHaveBeenCalled();
    expect(calls.onPreview.mock.lastCall).toEqual([null]);
    expect(controls.enabled).toBe(true);
  });
});

it("shows no drag any more once the tool is left in the middle of one", () => {
  const { dom, controls, hook } = mount({ selected: [0] });
  dom.dispatchEvent(pointer("pointerdown", pixel(256), pixel(256)));
  dom.dispatchEvent(pointer("pointermove", pixel(400), pixel(256)));
  expect(calls.onPreview).toHaveBeenCalledTimes(1);
  expect(calls.onPreview).not.toHaveBeenCalledWith(null);
  hook.unmount();
  expect(calls.onPreview).toHaveBeenLastCalledWith(null);
  expect(calls.onMove).not.toHaveBeenCalled();
  expect(controls.enabled).toBe(true);
});

describe("a drag on bare ground with nothing in hand", () => {
  const box = () => document.querySelector("[data-feature-box]");

  it("draws a box and selects the features inside it", () => {
    const { dom, controls } = mount({ placing: false });
    // From the top left of the map to just past the middle: the first feature
    // is inside and the other two are not.
    dom.dispatchEvent(pointer("pointerdown", 5, 5));
    expect(controls.enabled).toBe(false);
    dom.dispatchEvent(pointer("pointermove", 30, 30));
    dom.dispatchEvent(pointer("pointermove", 50, 50));
    expect(box()).not.toBeNull();
    dom.dispatchEvent(pointer("pointerup", 50, 50));
    expect(calls.onSelect).toHaveBeenCalledWith([0]);
    expect(calls.onPlace).not.toHaveBeenCalled();
    expect(box()).toBeNull();
    expect(controls.enabled).toBe(true);
  });

  it("selects several from a wider box, whichever corner it starts at", () => {
    const { dom } = mount({ placing: false });
    dom.dispatchEvent(pointer("pointerdown", 95, 55));
    dom.dispatchEvent(pointer("pointermove", 60, 5));
    dom.dispatchEvent(pointer("pointermove", 5, 5));
    dom.dispatchEvent(pointer("pointerup", 5, 5));
    expect(calls.onSelect).toHaveBeenCalledWith([0, 1]);
  });

  it("selects nothing from a box with nothing in it", () => {
    const { dom } = mount({ placing: false });
    dom.dispatchEvent(pointer("pointerdown", 90, 90));
    dom.dispatchEvent(pointer("pointermove", 80, 80));
    dom.dispatchEvent(pointer("pointerup", 80, 80));
    expect(calls.onSelect).toHaveBeenCalledWith([]);
  });

  it("takes the box away when cancelled", () => {
    const { dom } = mount({ placing: false });
    dom.dispatchEvent(pointer("pointerdown", 5, 5));
    dom.dispatchEvent(pointer("pointermove", 50, 50));
    dom.dispatchEvent(pointer("pointercancel", 50, 50));
    expect(box()).toBeNull();
    expect(calls.onSelect).not.toHaveBeenCalled();
  });
});

describe("a drag on bare ground with a feature in hand", () => {
  const centre = { x: 512, z: 512 };
  /** Presses in the middle of the map and drags to each of these pixels. */
  const dragTo = (dom: HTMLElement, ...to: [number, number][]) => {
    dom.dispatchEvent(pointer("pointerdown", 50, 50));
    for (const [x, y] of to) dom.dispatchEvent(pointer("pointermove", x, y));
  };

  it.each([
    ["south", 50, 80, 0],
    ["south east", 80, 80, 45],
    ["east", 80, 50, 90],
    ["north", 50, 20, 180],
    ["west", 20, 50, 270],
  ])("faces it %s, towards the pointer", (_, x, y, rot) => {
    const { dom, controls } = mount();
    dragTo(dom, [x, y]);
    expect(controls.enabled).toBe(false);
    expect(calls.onHold).toHaveBeenLastCalledWith({ at: centre, rot });
    expect(calls.onPlace).not.toHaveBeenCalled();
    dom.dispatchEvent(pointer("pointerup", x, y));
    expect(calls.onHold).toHaveBeenLastCalledWith(null);
    expect(calls.onPlace.mock.calls).toEqual([[centre, rot]]);
    expect(calls.onSelect).not.toHaveBeenCalled();
    expect(document.querySelector("[data-feature-box]")).toBeNull();
    expect(controls.enabled).toBe(true);
  });

  it("is a click when it moves a few pixels", () => {
    const { dom } = mount();
    dragTo(dom, [54, 46]);
    dom.dispatchEvent(pointer("pointerup", 54, 46));
    expect(calls.onHold).not.toHaveBeenCalled();
    expect(calls.onPlace.mock.calls).toEqual([[centre, undefined]]);
  });

  it("keeps its angle when the pointer comes back to it", () => {
    const { dom } = mount();
    dragTo(dom, [80, 50], [51, 47], [50, 50]);
    dom.dispatchEvent(pointer("pointerup", 50, 50));
    expect(calls.onPlace.mock.calls).toEqual([[centre, 90]]);
  });

  it("faces a pointer that is off the map", () => {
    const { dom } = mount();
    // Nearly at the north edge, to a pointer above the map and as far east of it.
    dom.dispatchEvent(pointer("pointerdown", 50, 2));
    dom.dispatchEvent(pointer("pointermove", 70, -18));
    expect(calls.onHold.mock.lastCall?.[0].rot).toBe(135);
  });

  it.each(["Escape", "pointercancel"])("places nothing after %s", (how) => {
    const { dom, controls } = mount();
    dragTo(dom, [80, 50]);
    if (how === "Escape")
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: how, cancelable: true }),
      );
    else dom.dispatchEvent(pointer(how, 80, 50));
    expect(calls.onHold).toHaveBeenLastCalledWith(null);
    dom.dispatchEvent(pointer("pointermove", 80, 80));
    dom.dispatchEvent(pointer("pointerup", 80, 80));
    expect(calls.onHold).toHaveBeenCalledTimes(2);
    expect(calls.onPlace).not.toHaveBeenCalled();
    // The feature is still in hand.
    expect(calls.onEscape).not.toHaveBeenCalled();
    expect(controls.enabled).toBe(true);
  });

  it("moves a feature that the press was on", () => {
    const { dom } = mount();
    const at = pixel(256);
    dom.dispatchEvent(pointer("pointerdown", at, at));
    dom.dispatchEvent(pointer("pointermove", at + 20, at));
    dom.dispatchEvent(pointer("pointerup", at + 20, at));
    expect(calls.onMove).toHaveBeenCalledTimes(1);
    expect(calls.onHold).not.toHaveBeenCalled();
    expect(calls.onPlace).not.toHaveBeenCalled();
  });

  it("selects with a box with Shift held, also from a feature", () => {
    const { dom } = mount();
    const at = pixel(256);
    for (const from of [5, at - 3]) {
      calls.onSelect.mockClear();
      dom.dispatchEvent(pointer("pointerdown", from, from, true));
      dom.dispatchEvent(pointer("pointermove", 50, 50, true));
      expect(document.querySelector("[data-feature-box]")).not.toBeNull();
      dom.dispatchEvent(pointer("pointerup", 50, 50, true));
      expect(calls.onSelect.mock.calls).toEqual([[[0]]]);
    }
    expect(calls.onMove).not.toHaveBeenCalled();
    expect(calls.onHold).not.toHaveBeenCalled();
    expect(calls.onPlace).not.toHaveBeenCalled();
  });

  it("takes a click with Shift held as any other click", () => {
    const { dom } = mount();
    const at = pixel(256);
    dom.dispatchEvent(pointer("pointerdown", at, at, true));
    dom.dispatchEvent(pointer("pointerup", at, at, true));
    expect(calls.onSelect.mock.calls).toEqual([[[0]]]);
    dom.dispatchEvent(pointer("pointerdown", 50, 50, true));
    dom.dispatchEvent(pointer("pointerup", 50, 50, true));
    expect(calls.onPlace.mock.calls).toEqual([[centre]]);
  });
});

describe("the keyboard", () => {
  const key = (name: string, target: EventTarget = window) =>
    target.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: name,
        bubbles: true,
        cancelable: true,
      }),
    );

  it("moves the selection 8 elmos a press", () => {
    mount({ selected: [0, 2] });
    key("ArrowRight");
    key("ArrowDown");
    key("ArrowLeft");
    key("ArrowUp");
    expect(calls.onMove.mock.calls).toEqual([
      [{ x: 8, z: 0 }, [0, 2], true],
      [{ x: 0, z: 8 }, [0, 2], true],
      [{ x: -8, z: 0 }, [0, 2], true],
      [{ x: 0, z: -8 }, [0, 2], true],
    ]);
  });

  it("removes the selection on Delete and Backspace", () => {
    mount({ selected: [0] });
    key("Delete");
    key("Backspace");
    expect(calls.onDelete).toHaveBeenCalledTimes(2);
  });

  it("turns the selection 15 degrees a bracket", () => {
    mount({ selected: [0], placing: false });
    key("]");
    key("[");
    expect(calls.onTurn.mock.calls).toEqual([[15], [-15]]);
  });

  it("turns with nothing selected while a feature is being placed", () => {
    mount({ selected: [], placing: true });
    key("]");
    expect(calls.onTurn).toHaveBeenCalledWith(15);
  });

  it("does nothing with nothing selected and nothing to place", () => {
    mount({ selected: [], placing: false });
    key("Delete");
    key("ArrowLeft");
    key("]");
    expect(calls.onDelete).not.toHaveBeenCalled();
    expect(calls.onMove).not.toHaveBeenCalled();
    expect(calls.onTurn).not.toHaveBeenCalled();
  });

  it("stops a drag or a box with Escape, and then has nothing to stop", () => {
    const { dom, controls } = mount({ selected: [0] });
    const at = pixel(256);
    dom.dispatchEvent(pointer("pointerdown", at, at));
    dom.dispatchEvent(pointer("pointermove", at + 20, at));
    key("Escape");
    expect(calls.onPreview).toHaveBeenLastCalledWith(null);
    dom.dispatchEvent(pointer("pointerup", at + 20, at));
    expect(calls.onMove).not.toHaveBeenCalled();
    dom.dispatchEvent(pointer("pointerdown", 5, 5, true));
    dom.dispatchEvent(pointer("pointermove", 50, 50));
    key("Escape");
    expect(document.querySelector("[data-feature-box]")).toBeNull();
    dom.dispatchEvent(pointer("pointerup", 50, 50));
    expect(calls.onSelect).not.toHaveBeenCalled();
    expect(calls.onPlace).not.toHaveBeenCalled();
    expect(controls.enabled).toBe(true);
    expect(calls.onEscape).not.toHaveBeenCalled();
    key("Escape");
    expect(calls.onEscape).toHaveBeenCalledTimes(1);
  });

  it("leaves a field its keys", () => {
    mount({ selected: [0] });
    const field = document.createElement("input");
    document.body.appendChild(field);
    field.focus();
    key("Backspace", field);
    key("ArrowLeft", field);
    key("]", field);
    expect(calls.onDelete).not.toHaveBeenCalled();
    expect(calls.onMove).not.toHaveBeenCalled();
    expect(calls.onTurn).not.toHaveBeenCalled();
  });

  it("is not heard when the tool is off", () => {
    mount({ selected: [0], active: false });
    key("Delete");
    key("ArrowLeft");
    key("]");
    expect(calls.onDelete).not.toHaveBeenCalled();
    expect(calls.onMove).not.toHaveBeenCalled();
    expect(calls.onTurn).not.toHaveBeenCalled();
  });
});
