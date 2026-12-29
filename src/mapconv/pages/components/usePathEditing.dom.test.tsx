// @vitest-environment happy-dom
/**
 * The Path tool's gestures on the 3D view (issue #7357). The camera looks straight down at a
 * map of 1024 by 1024, as `gestures.testhelper.ts` has it. A pixel is about 8 elmos there.
 */
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapScene3D } from "@/lib/mapScene";
import type { Path } from "../../mapDoc";
import { heightsOf } from "../../playability";
import {
  pixel,
  pointer,
  SCALE,
  topDownView,
  WORLD,
} from "./gestures.testhelper";
import { type PathEditing, usePathEditing } from "./usePathEditing";

const path = (id: string, z: number): Path => ({
  ...{ id, kind: "path", curved: false, mode: "change", width: 300, side: 0 },
  points: [200, 500, 800].map((x) => ({ x, z, height: 0 })),
  ...{ amount: 0, height: 0 },
  rough: { strength: 0, size: 64, seed: 1 },
});
const spies = () => ({
  onSelect: vi.fn<PathEditing["onSelect"]>(),
  onAdd: vi.fn<PathEditing["onAdd"]>(),
  onHang: vi.fn<PathEditing["onHang"]>(),
  onTakeBack: vi.fn<PathEditing["onTakeBack"]>(),
  onFinish: vi.fn<PathEditing["onFinish"]>(),
  onInsert: vi.fn<PathEditing["onInsert"]>(),
  onDrag: vi.fn<PathEditing["onDrag"]>(),
  onDrop: vi.fn<PathEditing["onDrop"]>(),
  onMove: vi.fn<PathEditing["onMove"]>(),
  onDelete: vi.fn<PathEditing["onDelete"]>(),
  onEscape: vi.fn<PathEditing["onEscape"]>(() => false),
});
let calls: ReturnType<typeof spies>;
beforeEach(() => {
  calls = spies();
});
afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

const heights = heightsOf(
  { words: new Uint16Array(129 * 129).fill(32768), width: 129, height: 129 },
  -100,
  100,
);

function mount(opts: Partial<PathEditing> = {}) {
  const { dom, camera } = topDownView();
  const controls = { enabled: true };
  const handle = {
    ...{ renderer: { domElement: dom }, camera, controls, scale: SCALE },
  } as unknown as MapScene3D;
  renderHook(() =>
    usePathEditing({
      ...{ handle, active: true, worldWidth: WORLD, worldHeight: WORLD },
      ...{ heights, paths: [path("a", 400)], selected: null },
      ...{ adding: false, last: null, ...calls, ...opts },
    }),
  );
  const send = (type: string, x: number, z: number) =>
    dom.dispatchEvent(pointer(type, pixel(x), pixel(z)));
  const click = (x: number, z: number) => {
    send("pointerdown", x, z);
    send("pointerup", x, z);
  };
  return { dom, controls, send, click };
}
const near = (n: number) => expect.closeTo(n, -1) as number;
const place = (x: number, z: number) => ({ x: near(x), z: near(z) });
const key = (name: string, repeat = false) => {
  const event = new KeyboardEvent("keydown", {
    ...{ key: name, repeat, bubbles: true, cancelable: true },
  });
  document.body.dispatchEvent(event);
  return event;
};

describe("a point of a path", () => {
  /** Close up, where 32 elmos are 40 pixels. */
  const close = (opts: Partial<PathEditing>) => {
    const { dom, camera } = topDownView();
    camera.position.y = 0.97;
    camera.updateMatrixWorld(true);
    const controls = { enabled: true };
    const handle = {
      ...{ renderer: { domElement: dom }, camera, controls, scale: SCALE },
    } as unknown as MapScene3D;
    const points = [512, 900].map((x) => ({ x, z: 512, height: 0 }));
    renderHook(() =>
      usePathEditing({
        ...{ handle, active: true, worldWidth: WORLD, worldHeight: WORLD },
        ...{ heights, paths: [{ ...path("a", 512), points }], selected: "a" },
        ...{ adding: false, last: null, ...calls, ...opts },
      }),
    );
    dom.dispatchEvent(pointer("pointerdown", 80, 50));
    dom.dispatchEvent(pointer("pointerup", 80, 50));
  };

  it("is taken anywhere on its disc close up", () => {
    close({});
    expect(calls.onSelect).toHaveBeenCalledWith("a", 0);
    expect(calls.onInsert).not.toHaveBeenCalled();
    close({ adding: true, last: { x: 512, z: 512 } });
    expect(calls.onFinish).toHaveBeenCalledTimes(1);
    expect(calls.onAdd).not.toHaveBeenCalled();
  });

  it("selects its path from 14 pixels away", () => {
    const thin = { ...path("a", 400), width: 10 };
    const { dom } = mount({ paths: [thin] });
    const at = [pixel(800) + 13, pixel(400)] as const;
    dom.dispatchEvent(pointer("pointerdown", ...at));
    dom.dispatchEvent(pointer("pointerup", ...at));
    expect(calls.onSelect).toHaveBeenCalledWith("a", null);
    expect(calls.onAdd).not.toHaveBeenCalled();
  });
});

describe("a click", () => {
  it("on bare ground starts a path, or lets go of the selected one", () => {
    mount().click(300, 800);
    expect(calls.onAdd).toHaveBeenCalledWith(place(300, 800));
    mount({ selected: "a" }).click(300, 800);
    expect(calls.onAdd).toHaveBeenCalledTimes(1);
    expect(calls.onSelect.mock.calls).toEqual([[null, null]]);
  });

  it("adds to the path that is being drawn, also on its own line", () => {
    const { click } = mount({
      ...{ adding: true, selected: "a", last: { x: 800, z: 400 } },
    });
    click(400, 400);
    expect(calls.onAdd).toHaveBeenCalledWith(place(400, 400));
    expect(calls.onSelect).not.toHaveBeenCalled();
    // On the last point, as the second of a double click is.
    click(800, 400);
    expect(calls.onAdd).toHaveBeenCalledTimes(1);
    expect(calls.onFinish).toHaveBeenCalledTimes(1);
  });

  it("on the line of the selected path puts a point in", () => {
    mount({ selected: "a" }).click(350, 400);
    expect(calls.onInsert).toHaveBeenCalledWith(place(350, 400));
  });

  it("on a point chooses it, and on a path that is not selected selects that", () => {
    mount({ selected: "a" }).click(500, 400);
    expect(calls.onSelect).toHaveBeenLastCalledWith("a", 1);
    mount().click(350, 400);
    expect(calls.onSelect).toHaveBeenLastCalledWith("a", null);
    expect(calls.onInsert).not.toHaveBeenCalled();
  });
});

describe("a drag", () => {
  it.each([
    ["a point", 500, 400, 1],
    ["the line", 350, 400, null],
    ["the rest", 350, 530, null],
  ])("of %s moves it, and the camera stands still", (_, x, z, point) => {
    const { send, controls } = mount({ selected: "a" });
    send("pointerdown", x, z);
    expect(controls.enabled).toBe(false);
    send("pointermove", x + 100, z + 60);
    expect(calls.onDrag).toHaveBeenCalledTimes(1);
    send("pointerup", x + 100, z + 60);
    expect(calls.onDrag).toHaveBeenLastCalledWith(null);
    expect(calls.onDrop.mock.calls).toEqual([
      [{ id: "a", point, by: place(100, 60) }],
    ]);
    expect(calls.onInsert).not.toHaveBeenCalled();
    expect(controls.enabled).toBe(true);
  });

  it("on bare ground is left to the camera, also while a path is drawn", () => {
    for (const adding of [false, true]) {
      const { send, controls } = mount({ adding });
      send("pointerdown", 300, 800);
      send("pointermove", 400, 900);
      expect(controls.enabled).toBe(true);
      send("pointerup", 400, 900);
    }
    expect(calls.onAdd).not.toHaveBeenCalled();
    expect(calls.onDrag).not.toHaveBeenCalled();
  });

  it("is given up with Escape", () => {
    const { send, controls } = mount({ selected: "a" });
    send("pointerdown", 500, 400);
    send("pointermove", 600, 500);
    expect(key("Escape").defaultPrevented).toBe(true);
    expect(calls.onDrag).toHaveBeenLastCalledWith(null);
    expect(controls.enabled).toBe(true);
    send("pointerup", 600, 500);
    expect(calls.onDrop).not.toHaveBeenCalled();
    expect(calls.onEscape).not.toHaveBeenCalled();
  });
});

it("shows where a click would add a point, and nothing past the view", () => {
  const { send } = mount({ adding: true, last: { x: 100, z: 100 } });
  send("pointermove", 600, 700);
  expect(calls.onHang).toHaveBeenLastCalledWith(place(600, 700));
  send("pointermove", 100, 100);
  expect(calls.onHang).toHaveBeenLastCalledWith(null);
  send("pointermove", 600, 700);
  send("pointerleave", 600, 700);
  expect(calls.onHang).toHaveBeenLastCalledWith(null);
});

it("leaves a press that something else took", () => {
  const { dom, click } = mount();
  dom.addEventListener("pointerdown", (event) => event.preventDefault(), {
    capture: true,
  });
  click(300, 800);
  expect(calls.onAdd).not.toHaveBeenCalled();
});

describe("a key", () => {
  it("ends the path or takes its last point back while it is drawn", () => {
    mount({ adding: true, selected: "a" });
    expect(key("Enter").defaultPrevented).toBe(true);
    expect(calls.onFinish).toHaveBeenCalledTimes(1);
    key("Backspace");
    expect(calls.onTakeBack).toHaveBeenCalledTimes(1);
    key("ArrowUp");
    expect(calls.onMove).not.toHaveBeenCalled();
    expect(calls.onDelete).not.toHaveBeenCalled();
  });

  it("moves and deletes what is selected, and takes no more when held", () => {
    mount({ selected: "a" });
    key("ArrowUp");
    expect(calls.onMove).toHaveBeenCalledWith({ x: 0, z: -8 });
    key("Delete");
    key("Delete", true);
    expect(calls.onDelete).toHaveBeenCalledTimes(1);
  });
});
