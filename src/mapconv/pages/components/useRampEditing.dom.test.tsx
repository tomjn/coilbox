// @vitest-environment happy-dom
/**
 * The Ramp tool's gestures on the 3D view (issue #7356). The camera looks straight down at a
 * map of 1024 by 1024, as `gestures.testhelper.ts` has it.
 */
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapScene3D } from "@/lib/mapScene";
import type { Ramp } from "../../mapDoc";
import { heightsOf } from "../../playability";
import {
  pixel,
  pointer,
  SCALE,
  topDownView,
  WORLD,
} from "./gestures.testhelper";
import { type RampEditing, rampPartAt, useRampEditing } from "./useRampEditing";

const ramp = (id: string, z: number): Ramp => ({
  ...{ id, kind: "ramp", width: 120, side: 0, runIn: 0, runOut: 0 },
  from: { x: 200, z, height: 0 },
  to: { x: 600, z, height: 0 },
});
const spies = () => ({
  onSelect: vi.fn<RampEditing["onSelect"]>(),
  onDrag: vi.fn<RampEditing["onDrag"]>(),
  onDrop: vi.fn<RampEditing["onDrop"]>(),
  onMove: vi.fn<RampEditing["onMove"]>(),
  onDelete: vi.fn<RampEditing["onDelete"]>(),
  onEscape: vi.fn<RampEditing["onEscape"]>(() => false),
});
let calls: ReturnType<typeof spies>;
beforeEach(() => {
  calls = spies();
});
afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

const ground = heightsOf(
  { words: new Uint16Array(129 * 129).fill(32768), width: 129, height: 129 },
  -100,
  100,
);

function mount(opts: Partial<RampEditing> = {}) {
  const { dom, camera } = topDownView();
  const controls = { enabled: true };
  const handle = {
    ...{ renderer: { domElement: dom }, camera, controls, scale: SCALE },
  } as unknown as MapScene3D;
  renderHook(() =>
    useRampEditing({
      ...{ handle, active: true, worldWidth: WORLD, worldHeight: WORLD },
      ...{ heights: ground, ramps: [ramp("a", 300), ramp("b", 340)] },
      ...{ selected: null, ...calls, ...opts },
    }),
  );
  const send = (type: string, x: number, z: number) =>
    dom.dispatchEvent(pointer(type, pixel(x), pixel(z)));
  return { dom, controls, send };
}
const near = (n: number) => expect.closeTo(n, -1) as number;
const key = (name: string) => {
  const event = new KeyboardEvent("keydown", {
    ...{ key: name, bubbles: true, cancelable: true },
  });
  document.body.dispatchEvent(event);
  return event;
};

it("finds the ends of the selected ramp first, and then the top one", () => {
  const ramps = [ramp("a", 300), ramp("b", 340)];
  // Close up, where a pixel is less than an elmo.
  const at = (x: number, z: number, selected: string | null = null) =>
    rampPartAt(
      ramps,
      selected,
      { x, z },
      (end) => 2 * Math.hypot(end.x - x, end.z - z),
    );
  expect(at(200, 320)).toEqual({ id: "b", part: "from" });
  expect(at(200, 320, "a")).toEqual({ id: "a", part: "from" });
  expect(at(600, 275)).toEqual({ id: "a", part: "to" });
  expect(at(400, 320, "a")).toEqual({ id: "b", part: "middle" });
  expect(at(400, 250)).toEqual({ id: "a", part: "middle" });
  expect(at(400, 500)).toBeNull();
});

describe("from far away, where the map has 100 pixels", () => {
  /** Drags from this many pixels beside a place, and answers what that did. */
  const press = (
    x: number,
    z: number,
    ramps: Ramp[] = [ramp("a", 300)],
    end = { x: 600, z: 300 },
  ) => {
    const { dom } = mount({ ramps });
    const at = [pixel(end.x) + x, pixel(end.z) + z] as const;
    dom.dispatchEvent(pointer("pointerdown", ...at));
    dom.dispatchEvent(pointer("pointermove", at[0] + 10, at[1]));
    dom.dispatchEvent(pointer("pointerup", at[0] + 10, at[1]));
    return calls.onDrop.mock.lastCall?.[0];
  };

  it.each([
    [2, 0],
    [13, 0],
    [0, 13],
    [-8, 0],
  ])("takes an end from %d by %d pixels away", (x, z) => {
    expect(press(x, z)).toMatchObject({ id: "a", part: "to" });
  });

  it("draws a ramp past that", () => {
    expect(press(16, 0)).toHaveProperty("make");
  });

  it("takes the end at the edge of the map from beside it", () => {
    const to = { x: WORLD, z: 300, height: 0 };
    expect(press(5, 0, [{ ...ramp("a", 300), to }], to)).toMatchObject({
      part: "to",
    });
  });

  it("leaves room for the middle of a short ramp", () => {
    const short = { ...ramp("a", 300), from: { x: 500, z: 300, height: 0 } };
    expect(press(-6, 0, [short])).toMatchObject({ part: "middle" });
    expect(press(-1, 0, [short])).toMatchObject({ part: "to" });
  });

  it("takes the nearest end, and a ramp under the pointer before that", () => {
    const beside = {
      ...ramp("b", 300),
      from: { x: 720, z: 300, height: 0 },
      to: { x: 1000, z: 300, height: 0 },
    };
    const ramps = [ramp("a", 300), beside];
    expect(press(4, 0, ramps)).toMatchObject({ id: "a", part: "to" });
    expect(press(9, 0, ramps)).toMatchObject({ id: "b", part: "from" });
    const crossing = {
      ...ramp("c", 300),
      from: { x: 400, z: 400, height: 0 },
      to: { x: 800, z: 400, height: 0 },
    };
    // On the middle of `c`, and 9 pixels from the end of `a`.
    expect(press(0, 9, [crossing, ramp("a", 300)])).toMatchObject({
      ...{ id: "c", part: "middle" },
    });
  });
});

describe("a drag", () => {
  it("draws a ramp on bare ground, and the camera stands still", () => {
    const { send, controls } = mount();
    send("pointerdown", 300, 700);
    expect(controls.enabled).toBe(false);
    send("pointermove", 500, 800);
    send("pointermove", 700, 800);
    expect(calls.onDrag).toHaveBeenCalledTimes(2);
    expect(calls.onDrop).not.toHaveBeenCalled();
    send("pointerup", 700, 800);
    expect(calls.onDrag).toHaveBeenLastCalledWith(null);
    expect(calls.onDrop.mock.calls).toEqual([
      [
        {
          make: {
            from: { x: near(300), z: near(700) },
            to: { x: near(700), z: near(800) },
            ground,
          },
        },
      ],
    ]);
    expect(controls.enabled).toBe(true);
  });

  it.each([
    [200, "from"],
    [600, "to"],
    [400, "middle"],
  ])("from x %d moves the part %s", (x, part) => {
    const { send } = mount({ ramps: [ramp("a", 300)] });
    send("pointerdown", x, 300);
    expect(calls.onSelect).toHaveBeenCalledWith("a");
    send("pointermove", x + 100, 350);
    send("pointerup", x + 100, 350);
    expect(calls.onDrop).toHaveBeenCalledWith({
      ...{ id: "a", part, by: { x: near(100), z: near(50) } },
    });
  });

  it("is given up with Escape, which the page does not hear", () => {
    const { send, controls } = mount();
    const page = vi.fn();
    window.addEventListener("keydown", page);
    send("pointerdown", 300, 700);
    send("pointermove", 700, 800);
    key("Escape");
    expect(calls.onDrag).toHaveBeenLastCalledWith(null);
    expect(controls.enabled).toBe(true);
    send("pointerup", 700, 800);
    expect(calls.onDrop).not.toHaveBeenCalled();
    expect(calls.onEscape).not.toHaveBeenCalled();
    expect(page).not.toHaveBeenCalled();
    window.removeEventListener("keydown", page);
  });
});

it("makes nothing of a click, which lets go of the selected ramp", () => {
  const { send } = mount({ selected: "a" });
  send("pointerdown", 300, 700);
  send("pointerup", 300, 700);
  expect(calls.onSelect.mock.calls).toEqual([[null]]);
  expect(calls.onDrop).not.toHaveBeenCalled();
});

it("leaves a press that something else took", () => {
  const { dom, send } = mount();
  const take = (event: Event) => event.preventDefault();
  dom.addEventListener("pointerdown", take, { capture: true });
  send("pointerdown", 300, 700);
  send("pointermove", 700, 800);
  send("pointerup", 700, 800);
  expect(calls.onDrag).not.toHaveBeenCalled();
});

it("moves and deletes the selected ramp with the keys", () => {
  mount({ selected: "a" });
  key("ArrowUp");
  expect(calls.onMove).toHaveBeenCalledWith({ x: 0, z: -8 });
  expect(key("Delete").defaultPrevented).toBe(true);
  expect(calls.onDelete).toHaveBeenCalledTimes(1);
});
