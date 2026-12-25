// @vitest-environment happy-dom
/**
 * The Tiles tool's gestures on the 3D view (issue #6445). The camera and the rays are
 * real three.js, set up as in `useFeatureEditing.dom.test.tsx`: straight down at a 1024
 * by 1024 map whose middle is the middle of a 100 pixel canvas.
 */
import { cleanup, renderHook } from "@testing-library/react";
import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MapScene3D } from "@/lib/mapScene";
import { turnFor } from "../../featureEdits";
import type { PlacedTile } from "../../mapDoc";
import { ANTICLOCKWISE, CLOCKWISE, headingOf } from "../../tileTurn";
import { type TileEditing, useTileEditing } from "./useTileEditing";

const WORLD = 1024;
const SCALE = 0.01;
const SIZE = 100;

function scene() {
  const dom = document.createElement("canvas");
  document.body.appendChild(dom);
  dom.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: SIZE, height: SIZE }) as DOMRect;
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
  camera.up.set(0, 0, -1);
  camera.position.set(0, 10, 0);
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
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

/** The pixel where a map position lies, from the camera set up above. */
const pixel = (elmos: number) =>
  SIZE / 2 +
  ((elmos - WORLD / 2) * SCALE * (SIZE / 2)) / (10 * Math.tan(Math.PI / 8));

/** A pointer event at a place on the map. */
const pointer = (
  type: string,
  x: number,
  z: number,
  more: PointerEventInit = {},
) =>
  new PointerEvent(type, {
    clientX: pixel(x),
    clientY: pixel(z),
    button: 0,
    pointerId: 1,
    bubbles: true,
    cancelable: true,
    ...more,
  });

const tile = (id: string, x: number, z: number): PlacedTile => ({
  id,
  set: "demo",
  tile: "flat",
  x,
  z,
  height: 0,
});

// The last lies over a corner of the first.
const tiles = [tile("a", 128, 128), tile("b", 640, 128), tile("c", 256, 256)];

const spies = () => ({
  onSelect: vi.fn<TileEditing["onSelect"]>(),
  onHover: vi.fn<TileEditing["onHover"]>(),
  onPlace: vi.fn<TileEditing["onPlace"]>(),
  onMark: vi.fn<TileEditing["onMark"]>(),
  onDrag: vi.fn<TileEditing["onDrag"]>(),
  onMove: vi.fn<TileEditing["onMove"]>(),
  onDelete: vi.fn<TileEditing["onDelete"]>(),
  onTurn: vi.fn<TileEditing["onTurn"]>(),
  onClear: vi.fn<TileEditing["onClear"]>(),
});
let calls: ReturnType<typeof spies>;

function mount(opts: Partial<TileEditing> = {}) {
  const s = scene();
  renderHook((props: TileEditing) => useTileEditing(props), {
    initialProps: {
      handle: s.handle,
      active: true,
      worldWidth: WORLD,
      worldHeight: WORLD,
      groundAt: null,
      tiles,
      sizeOf: () => ({ sizeX: 256, sizeZ: 256 }),
      selected: new Set<string>(),
      placing: false,
      marked: false,
      ...calls,
      ...opts,
    },
  });
  const drag = (
    from: [number, number],
    to: [number, number],
    more?: PointerEventInit,
  ) => {
    s.dom.dispatchEvent(pointer("pointerdown", ...from, more));
    s.dom.dispatchEvent(pointer("pointermove", ...to, more));
    s.dom.dispatchEvent(pointer("pointerup", ...to, more));
  };
  const click = (x: number, z: number) => drag([x, z], [x, z]);
  return { ...s, drag, click };
}

const key = (name: string, target: EventTarget = window) => {
  const event = new KeyboardEvent("keydown", {
    key: name,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event;
};

beforeEach(() => {
  calls = spies();
});
afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("with a tile chosen in the tray", () => {
  it("carries it over the map, and a click places it over another tile", () => {
    const { dom, click } = mount({ placing: true });
    dom.dispatchEvent(pointer("pointermove", 700, 500));
    expect(calls.onHover.mock.lastCall?.[0]?.x).toBeCloseTo(700, 0);
    click(200, 200);
    expect(calls.onPlace.mock.lastCall?.[0]?.z).toBeCloseTo(200, 0);
    expect(calls.onSelect).not.toHaveBeenCalled();
    dom.dispatchEvent(new PointerEvent("pointerleave"));
    expect(calls.onHover).toHaveBeenLastCalledWith(null);
  });

  it("still moves a tile that is dragged", () => {
    const { drag } = mount({ placing: true });
    drag([200, 200], [330, 200]);
    expect(calls.onPlace).not.toHaveBeenCalled();
    expect([...(calls.onMove.mock.lastCall?.[1] ?? [])]).toEqual(["a"]);
  });

  it("puts it down with Escape, before the page sees the key", () => {
    const page = vi.fn();
    window.addEventListener("keydown", page);
    mount({ placing: true });
    key("Escape", document.body);
    expect(calls.onClear).toHaveBeenCalledTimes(1);
    expect(page).not.toHaveBeenCalled();
    window.removeEventListener("keydown", page);
  });
});

describe("with none chosen", () => {
  it("selects the tile on top, or none on bare ground", () => {
    const { click } = mount({ selected: new Set(["b"]) });
    click(300, 300);
    expect(calls.onSelect).toHaveBeenLastCalledWith(["c"]);
    click(900, 900);
    expect(calls.onSelect).toHaveBeenLastCalledWith([]);
    expect(calls.onPlace).not.toHaveBeenCalled();
  });

  it("drags the selection with a tile that is in it, once, on release", () => {
    const { dom } = mount({ selected: new Set(["a", "b"]) });
    dom.dispatchEvent(pointer("pointerdown", 200, 200));
    dom.dispatchEvent(pointer("pointermove", 260, 200));
    dom.dispatchEvent(pointer("pointermove", 330, 200));
    expect(calls.onDrag).toHaveBeenCalledTimes(2);
    expect(calls.onMove).not.toHaveBeenCalled();
    dom.dispatchEvent(pointer("pointerup", 330, 200));
    expect(calls.onMove).toHaveBeenCalledTimes(1);
    const [by, ids] = calls.onMove.mock.calls[0];
    expect(by.x).toBeCloseTo(130, 0);
    expect([...ids]).toEqual(["a", "b"]);
    expect(calls.onDrag.mock.lastCall?.[0]).toBeNull();
  });

  it("gives the camera back when Escape stops a drag or a box", () => {
    const { dom, controls } = mount();
    const release = vi.fn();
    Object.assign(dom, {
      setPointerCapture: () => {},
      hasPointerCapture: () => true,
      releasePointerCapture: release,
    });
    dom.dispatchEvent(pointer("pointerdown", 200, 200));
    dom.dispatchEvent(pointer("pointermove", 330, 200));
    expect(controls.enabled).toBe(false);
    key("Escape");
    expect(controls.enabled).toBe(true);
    expect(release).toHaveBeenCalledWith(1);
    dom.dispatchEvent(pointer("pointerup", 330, 200));
    expect(calls.onMove).not.toHaveBeenCalled();

    dom.dispatchEvent(pointer("pointerdown", 900, 900));
    dom.dispatchEvent(pointer("pointermove", 700, 700));
    expect(document.querySelector("[data-tile-box]")).toBeTruthy();
    dom.dispatchEvent(pointer("pointercancel", 700, 700));
    expect(document.querySelector("[data-tile-box]")).toBeNull();
    expect(controls.enabled).toBe(true);
  });

  it("selects the tiles in a box drawn from bare ground", () => {
    const { drag, controls } = mount();
    drag([60, 60], [600, 600]);
    expect(calls.onSelect).toHaveBeenLastCalledWith(["a", "c"]);
    expect(controls.enabled).toBe(true);
    expect(document.querySelector("[data-tile-box]")).toBeNull();
  });

  it("leaves the ground that Fill put down out of a box with other tiles", () => {
    const ground = { ...tile("g", 0, 0), fill: true };
    const { drag } = mount({ tiles: [ground, ...tiles] });
    drag([60, 60], [600, 600], { shiftKey: true });
    expect(calls.onSelect).toHaveBeenLastCalledWith(["a", "c"]);
    drag([60, 60], [200, 200], { shiftKey: true });
    expect(calls.onSelect).toHaveBeenLastCalledWith(["g"]);
  });

  it("draws a box from a tile with Shift", () => {
    const { drag } = mount();
    drag([200, 200], [900, 500], { shiftKey: true });
    expect(calls.onMove).not.toHaveBeenCalled();
    expect(calls.onSelect).toHaveBeenLastCalledWith(["a", "b", "c"]);
  });

  it("marks where a click was, after what it selects", () => {
    const { click, drag } = mount();
    click(900, 900);
    expect(calls.onMark.mock.lastCall?.[0]?.x).toBeCloseTo(900, 0);
    expect(calls.onSelect).not.toHaveBeenCalled();
    click(300, 300);
    expect(calls.onMark).toHaveBeenCalledTimes(2);
    expect(calls.onMark.mock.invocationCallOrder[1]).toBeGreaterThan(
      calls.onSelect.mock.invocationCallOrder[0],
    );
    drag([900, 900], [600, 600]);
    expect(calls.onMark).toHaveBeenCalledTimes(2);
  });

  it("clears a mark with Escape, before the page sees the key", () => {
    mount({ marked: true });
    expect(key("Escape", document.body).defaultPrevented).toBe(true);
    expect(calls.onClear).toHaveBeenCalledTimes(1);
  });

  it("leaves Escape to the page", () => {
    mount();
    expect(key("Escape", document.body).defaultPrevented).toBe(false);
  });
});

describe("the keys on a selection", () => {
  const selected = new Set(["a"]);

  it("move it by a square and delete it", () => {
    mount({ selected });
    key("ArrowLeft");
    expect(calls.onMove).toHaveBeenLastCalledWith({ x: -128, z: 0 }, selected);
    key("ArrowDown");
    expect(calls.onMove).toHaveBeenLastCalledWith({ x: 0, z: 128 }, selected);
    key("Backspace");
    expect(calls.onDelete).toHaveBeenCalledTimes(1);
  });

  it("turn it as they turn a feature, and turn a chosen tile first", () => {
    mount({ selected });
    expect(key("[").defaultPrevented).toBe(true);
    expect(calls.onTurn).toHaveBeenLastCalledWith(CLOCKWISE);
    key("]");
    expect(calls.onTurn).toHaveBeenLastCalledWith(ANTICLOCKWISE);
    // What a feature's heading of 0, to the south, becomes with the same key.
    expect(headingOf(0, ANTICLOCKWISE)).toBe(90);
    expect(turnFor("]")).toBeGreaterThan(0);
    cleanup();
    calls = spies();
    mount({ placing: true });
    key("]");
    expect(calls.onTurn).toHaveBeenCalledTimes(1);
    cleanup();
    calls = spies();
    const { dom } = mount();
    key("]");
    expect(calls.onTurn).not.toHaveBeenCalled();
    cleanup();
    const dragged = mount({ selected });
    dragged.dom.dispatchEvent(pointer("pointerdown", 200, 200));
    key("]");
    expect(calls.onTurn).not.toHaveBeenCalled();
    expect(dom).not.toBe(dragged.dom);
  });

  it("are left to a field and to an open drawer", () => {
    mount({ selected, placing: true });
    const field = document.body.appendChild(document.createElement("input"));
    key("Delete", field);
    const drawer = document.body.appendChild(document.createElement("div"));
    drawer.setAttribute("role", "dialog");
    key("Escape", drawer.appendChild(document.createElement("button")));
    const slider = document.body.appendChild(document.createElement("span"));
    slider.setAttribute("role", "slider");
    key("ArrowLeft", slider);
    // A closed list opens on an arrow key.
    const list = document.body.appendChild(document.createElement("button"));
    list.setAttribute("role", "combobox");
    key("ArrowDown", list);
    expect(calls.onMove).not.toHaveBeenCalled();
    expect(calls.onDelete).not.toHaveBeenCalled();
    expect(calls.onClear).not.toHaveBeenCalled();
  });
});

it("stands down when a start position's marker has the press", () => {
  const { dom, handle } = scene();
  // Added first, so it runs first, as the start positions' drag does.
  dom.addEventListener("pointerdown", (e) => e.preventDefault(), {
    capture: true,
  });
  mount({ placing: true, handle });
  dom.dispatchEvent(pointer("pointerdown", 200, 200));
  dom.dispatchEvent(pointer("pointerup", 200, 200));
  expect(calls.onPlace).not.toHaveBeenCalled();
  expect(handle.controls.enabled).toBe(true);
});
