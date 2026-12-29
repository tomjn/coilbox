// @vitest-environment happy-dom
/**
 * The Paint tool's brush on the 3D view (issue #7360). The camera looks straight down at a
 * map of 1024 by 1024, as `gestures.testhelper.ts` has it. Frames are run by hand.
 */
import { renderHook } from "@testing-library/react";
import * as THREE from "three";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MapScene3D } from "@/lib/mapScene";
import {
  featuresOffAs,
  NO_PAINT,
  type Painted,
  type PaintMoves,
  PLANE,
  withPaint,
} from "../../groundPaint";
import {
  pixel,
  pointer,
  SCALE,
  topDownView,
  WORLD,
} from "./gestures.testhelper";
import { type PaintBrush, usePaintBrush } from "./usePaintBrush";

let next: FrameRequestCallback | null = null;
const frame = () => {
  const run = next;
  next = null;
  run?.(performance.now());
};

beforeEach(() => {
  next = null;
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => {
    next = run;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {
    next = null;
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

function mount(change: Partial<PaintBrush> = {}) {
  const { dom, camera } = topDownView();
  const controls = { enabled: true };
  const [show, drop] = [vi.fn(), vi.fn()];
  const handle = {
    renderer: { domElement: dom, getSize: (v: THREE.Vector2) => v.set(1, 1) },
    ...{ camera, controls, scene: new THREE.Scene(), scale: SCALE },
    ...{ render: vi.fn(), paint: { show, drop } },
  } as unknown as MapScene3D;
  const onStroke = vi.fn((_: PaintMoves) => {});
  const props: PaintBrush = {
    ...{ handle, active: true, worldWidth: WORLD, worldHeight: WORLD },
    ...{ symmetry: "none", groundAt: null, painted: NO_PAINT, ready: true },
    ...{ material: "sand", radius: 40, strength: 1, onStroke },
    shape: { shape: "disc", angle: 0, angleWay: "fixed" },
    ...change,
  };
  const hook = renderHook((p: PaintBrush) => usePaintBrush(p), {
    initialProps: props,
  });
  const send = (type: string, x: number, z: number) =>
    dom.dispatchEvent(pointer(type, pixel(x), pixel(z)));
  /** How much there is of the one stroke's material at a place in elmos. */
  const at = (x: number, z: number) => {
    expect(onStroke).toHaveBeenCalledTimes(1);
    const { squares } = withPaint(props.painted, onStroke.mock.calls[0][0]);
    const square = squares.get(`${Math.floor(x / 512)},${Math.floor(z / 512)}`);
    const [i, j] = [Math.floor((x % 512) / 4), Math.floor((z % 512) / 4)];
    return square?.[j * 128 + i] ?? 0;
  };
  return { ...{ hook, props, controls, show, drop, onStroke, send, at } };
}

it("paints at once with a click, also on a map with no heights", () => {
  const { send, controls, onStroke, at } = mount();
  send("pointerdown", 300, 300);
  expect(controls.enabled).toBe(false);
  send("pointerup", 300, 300);
  expect(controls.enabled).toBe(true);
  expect(onStroke.mock.calls[0][0].material).toBe("sand");
  expect(at(300, 300)).toBe(255);
  expect(at(300, 360)).toBe(0);
});

it("leaves no gap where the pointer went far in one frame, and draws each frame", () => {
  const { send, show, at } = mount({ radius: 24 });
  send("pointerdown", 100, 200);
  frame();
  send("pointermove", 900, 700);
  frame();
  expect(show).toHaveBeenCalledTimes(2);
  // Nothing more is drawn while the pointer is still.
  frame();
  expect(show).toHaveBeenCalledTimes(2);
  send("pointerup", 900, 700);
  for (let x = 100; x <= 900; x += 20)
    expect(at(x, 200 + ((x - 100) * 5) / 8)).toBe(255);
});

it("does not grow while it is held, at a part of its strength", () => {
  const { send, at } = mount({ strength: 0.5 });
  send("pointerdown", 300, 300);
  for (let n = 0; n < 20; n++) frame();
  send("pointerup", 300, 300);
  expect(at(300, 300)).toBe(128);
});

it("paints the copies, for a shape too", () => {
  const { send, at, show } = mount({ symmetry: "eastWest" });
  send("pointerdown", 200, 304);
  frame();
  // The two are far apart, so each is drawn by itself.
  expect(show).toHaveBeenCalledTimes(2);
  send("pointerup", 200, 304);
  expect(at(823, 304)).toBe(255);
  const ring = mount({
    ...{ symmetry: "ring3", radius: 90 },
    shape: { shape: "mesa", angle: 30, angleWay: "fixed" },
  });
  ring.send("pointerdown", 512, 200);
  frame();
  ring.send("pointermove", 512, 420);
  ring.send("pointerup", 512, 420);
  // 312 elmos north of the middle, turned by a third.
  expect(ring.at(512 + 270, 512 + 156)).toBeGreaterThan(200);
  expect(ring.at(512 - 270, 512 + 156)).toBeGreaterThan(200);
});

it("follows the drag with a shape that does", () => {
  const { send, at } = mount({
    ...{ radius: 160, shape: { shape: "ridge", angle: 0, angleWay: "follow" } },
  });
  send("pointerdown", 512, 400);
  frame();
  send("pointermove", 512, 600);
  frame();
  send("pointerup", 512, 600);
  expect(at(512, 496)).toBeGreaterThan(200);
  expect(at(624, 496)).toBeLessThan(60);
});

it("takes paint away, and makes no stroke where there is none", () => {
  const square = new Uint8Array(128 * 128).fill(200);
  const painted: Painted = {
    order: ["sand"],
    squares: new Map([["0,0", square]]),
  };
  const { send, at, onStroke } = mount({ painted, material: null });
  send("pointerdown", 800, 800);
  send("pointerup", 800, 800);
  expect(onStroke).not.toHaveBeenCalled();
  send("pointerdown", 300, 300);
  send("pointerup", 300, 300);
  expect(at(300, 300)).toBe(0);
  expect(at(100, 100)).toBe(200);
});

it("is given up with Escape, and when other paint comes in", () => {
  const { send, drop, onStroke, hook, props } = mount();
  send("pointerdown", 300, 300);
  frame();
  document.body.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
  );
  expect(drop).toHaveBeenCalledTimes(1);
  send("pointerup", 300, 300);
  send("pointerdown", 300, 300);
  frame();
  hook.rerender({ ...props, painted: { ...NO_PAINT } });
  expect(drop).toHaveBeenCalledTimes(2);
  send("pointerup", 300, 300);
  expect(onStroke).not.toHaveBeenCalled();
});

it("holds the camera still, and paints nothing, with a loaded shape that has not been read", () => {
  const { send, controls, onStroke } = mount({
    shape: { shape: "e".repeat(32), angle: 0, angleWay: "fixed" },
  });
  send("pointerdown", 300, 300);
  frame();
  expect(controls.enabled).toBe(false);
  send("pointerup", 300, 300);
  expect(controls.enabled).toBe(true);
  expect(onStroke).not.toHaveBeenCalled();
});

it("keeps a stroke until its material can be laid down, and holds the camera still", () => {
  const { send, controls, show, onStroke, hook, props, at } = mount({
    ready: false,
  });
  send("pointerdown", 300, 300);
  expect(controls.enabled).toBe(false);
  frame();
  send("pointerup", 300, 300);
  expect(controls.enabled).toBe(true);
  // The first is not laid down yet, so another would not have it on the ground.
  send("pointerdown", 600, 600);
  expect(controls.enabled).toBe(false);
  frame();
  send("pointerup", 600, 600);
  expect(show).not.toHaveBeenCalled();
  expect(onStroke).not.toHaveBeenCalled();
  hook.rerender({ ...props, ready: true });
  expect(at(300, 300)).toBe(255);
  expect(at(600, 600)).toBe(0);
  hook.rerender({ ...props, ready: true });
  expect(onStroke).toHaveBeenCalledTimes(1);
});

it("shows all of a stroke once its material is there while it is made", () => {
  const { send, show, hook, props, at } = mount({ ready: false });
  send("pointerdown", 300, 300);
  frame();
  expect(show).not.toHaveBeenCalled();
  hook.rerender({ ...props, ready: true });
  frame();
  expect(show).toHaveBeenCalledTimes(1);
  send("pointerup", 300, 300);
  expect(at(300, 300)).toBe(255);
});

it("gives up a stroke that waits when the ground, the material or the tool is another", () => {
  for (const change of [
    { painted: { ...NO_PAINT } },
    { material: "rock" },
    { active: false },
  ]) {
    const { send, onStroke, hook, props } = mount({ ready: false });
    send("pointerdown", 300, 300);
    send("pointerup", 300, 300);
    hook.rerender({ ...props, ...change });
    hook.rerender({ ...props, ready: true });
    expect(onStroke).not.toHaveBeenCalled();
    hook.unmount();
  }
});

it("draws on the tint in place of the ground where it has one", () => {
  const tint = { show: vi.fn(), drop: vi.fn() };
  const { send, show, drop, onStroke } = mount({
    ...{ tint, alone: "add", material: "features" },
    painted: featuresOffAs(new Map()),
  });
  send("pointerdown", 100, 100);
  frame();
  expect(tint.show).toHaveBeenCalled();
  const [squares] = tint.show.mock.calls[0];
  expect(squares.get("0,0")).toHaveLength(PLANE);
  send("pointerup", 100, 100);
  expect(onStroke.mock.calls[0][0]).toMatchObject({
    ...{ material: "features", alone: "add" },
  });
  expect(show).not.toHaveBeenCalled();
  expect(drop).not.toHaveBeenCalled();
});
