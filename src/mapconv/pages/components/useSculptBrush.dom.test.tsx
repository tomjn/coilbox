// @vitest-environment happy-dom
/**
 * The Sculpt tool's brush on the 3D view (issue #7354). The camera looks straight down at a
 * map of 1024 by 1024, as `gestures.testhelper.ts` has it. Frames are run by hand.
 */
import { renderHook } from "@testing-library/react";
import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapScene3D } from "@/lib/mapScene";
import { NO_PAINT, type PaintMoves } from "../../groundPaint";
import { layLandforms } from "../../landforms";
import type { Path, Ramp } from "../../mapDoc";
import { heightsOf } from "../../playability";
import type { StrokeMoves } from "../../strokeHeights";
import { heightOn, layChanges, withMoves } from "../../strokeHeights";
import {
  pixel,
  pointer,
  SCALE,
  topDownView,
  WORLD,
} from "./gestures.testhelper";
import { type SculptBrush, useSculptBrush } from "./useSculptBrush";

let now = 0;
let next: FrameRequestCallback | null = null;
/** Runs a frame this many milliseconds after the last one. */
const frame = (after: number) => {
  now += after;
  const run = next;
  next = null;
  run?.(now);
};

beforeEach(() => {
  now = 1000;
  next = null;
  vi.spyOn(performance, "now").mockImplementation(() => now);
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
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

const level = (word = 32768) =>
  heightsOf(
    { words: new Uint16Array(129 * 129).fill(word), width: 129, height: 129 },
    -100,
    100,
  );

function mount(change: Partial<SculptBrush> = {}) {
  const { dom, camera } = topDownView();
  const controls = { enabled: true };
  const scene = new THREE.Scene();
  const show = vi.fn();
  const near = vi.fn();
  const showPaint = vi.fn();
  const dropPaint = vi.fn();
  const render = vi.fn();
  const handle = {
    renderer: { domElement: dom, getSize: (v: THREE.Vector2) => v.set(1, 1) },
    ...{ camera, controls, scene, scale: SCALE, render },
    heights: { width: 129, height: 129, show, near },
    paint: { show: showPaint, drop: dropPaint },
  } as unknown as MapScene3D;
  const ground = level();
  const onStroke = vi.fn((_: StrokeMoves, _paint: PaintMoves | null) => {});
  const props: SculptBrush = {
    ...{ handle, active: true, worldWidth: WORLD, worldHeight: WORLD },
    ...{ symmetry: "none", heights: ground, under: ground, changes: null },
    ...{ paint: null, weathering: null, wear: 1 },
    deck: { step: 48, angle: 45 },
    ...{ radius: 80, speed: 64, way: "raise", passes: 30, levelHeight: null },
    ...{ onStroke, onReached: vi.fn(), onPickHeight: vi.fn() },
    ...{ bare: change.heights ?? ground, landforms: [], onCovered: vi.fn() },
    shape: { shape: "round", angle: 0, angleWay: "fixed" },
    ...change,
  };
  const hook = renderHook((p: SculptBrush) => useSculptBrush(p), {
    initialProps: props,
  });
  const send = (type: string, x: number, z: number) =>
    dom.dispatchEvent(pointer(type, pixel(x), pixel(z)));
  /** How far the one stroke moved a sample, in elmos. */
  const moved = (x: number, z: number) => {
    expect(onStroke).toHaveBeenCalledTimes(1);
    const all = withMoves(null, [onStroke.mock.calls[0][0]], ground);
    return (all?.[(z / 8) * 129 + x / 8] ?? 0) / 64;
  };
  return {
    ...{ hook, props, dom, controls, show, near, render, onStroke, ground },
    ...{ send, moved, scene, camera, showPaint, dropPaint },
  };
}

describe("a press that is held", () => {
  it("raises the ground for as long as it is held, and keeps it as one stroke", () => {
    const { send, controls, moved, show, onStroke, near } = mount();
    send("pointerdown", 512, 512);
    expect(controls.enabled).toBe(false);
    frame(50);
    frame(50);
    expect(onStroke).not.toHaveBeenCalled();
    expect(show).toHaveBeenCalledTimes(2);
    expect(near).toHaveBeenLastCalledWith({
      x: expect.closeTo(512, -1),
      z: expect.closeTo(512, -1),
    });
    now += 25;
    send("pointerup", 512, 512);
    // 64 elmos a second for an eighth of one.
    expect(moved(512, 512)).toBe(8);
    expect(moved(512, 592)).toBe(0);
    expect(controls.enabled).toBe(true);
    expect(next).toBeNull();
  });

  it("lowers it below 0 a second", () => {
    const { send, moved } = mount({ way: "lower" });
    send("pointerdown", 512, 512);
    now += 100;
    send("pointerup", 512, 512);
    expect(moved(512, 512)).toBeCloseTo(-6.4, 1);
  });

  it("does not make a spike of a pause of the page", () => {
    const { send, moved } = mount();
    send("pointerdown", 512, 512);
    frame(5000);
    send("pointerup", 512, 512);
    expect(moved(512, 512)).toBeCloseTo(6.4, 1);
  });

  it("leaves no gap where the pointer went far in one frame", () => {
    const { send, moved } = mount({ radius: 40 });
    send("pointerdown", 200, 512);
    frame(10);
    send("pointermove", 800, 512);
    frame(100);
    send("pointerup", 800, 512);
    const along = [240, 320, 400, 480, 560, 640, 720];
    const heights = along.map((x) => moved(x, 512));
    expect(Math.min(...heights)).toBeGreaterThan(0);
    expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(0.05);
  });

  it("does the same on the other side of a symmetry", () => {
    const { send, moved, show } = mount({ symmetry: "eastWest" });
    send("pointerdown", 200, 304);
    frame(100);
    // The two are far apart, so each is drawn by itself.
    expect(show).toHaveBeenCalledTimes(2);
    send("pointerup", 200, 304);
    expect(moved(200, 304)).toBeGreaterThan(6);
    expect(moved(824, 304)).toBe(moved(200, 304));
  });
});

describe("Deck", () => {
  const DECK = {
    shape: { shape: "deck", angle: 0, angleWay: "fixed" },
    // Two cells of 128.
    radius: 128,
  } as const;

  it("sets a square of cells one step higher at once, with straight walls", () => {
    const { send, moved } = mount(DECK);
    send("pointerdown", 540, 490);
    // Without a frame, as for a quick click, and then for long.
    send("pointerup", 540, 490);
    // From 384 to 640 each way.
    for (const [x, z] of [
      [384, 384],
      [512, 512],
      [640, 640],
    ])
      expect(moved(x, z)).toBeCloseTo(48, 1);
    // At 45 degrees it falls by 8 for each 8, and a corner by the further of the two.
    expect(moved(664, 512)).toBeCloseTo(24, 1);
    expect(moved(664, 656)).toBeCloseTo(24, 1);
    expect(moved(688, 512)).toBe(0);
  });

  it("does no more however long it is held", () => {
    const { send, moved } = mount(DECK);
    send("pointerdown", 512, 512);
    for (let n = 0; n < 20; n++) frame(50);
    send("pointerup", 512, 512);
    expect(moved(512, 512)).toBeCloseTo(48, 1);
  });

  it("stays on its cells when the ground leaps up under a hand that shakes", () => {
    const { send, moved, camera } = mount({
      ...{ ...DECK, radius: 64 },
      deck: { step: 96, angle: 80 },
    });
    // From the south at 45 degrees on 576, 560, where 96 higher is 96 further south.
    const [x, z] = [(576 - 512) * SCALE, (560 - 512) * SCALE];
    camera.position.set(x, 1000 * SCALE, z + 1000 * SCALE);
    camera.lookAt(x, 0, z);
    camera.updateMatrixWorld();
    send("pointerdown", 512, 512);
    frame(16);
    send("pointermove", 513, 512);
    frame(16);
    send("pointerup", 513, 512);
    expect(moved(576, 576)).toBeCloseTo(96, 1);
    expect(moved(576, 704)).toBe(0);
    expect(moved(576, 448)).toBe(0);
  });

  it("cuts one step down with Lower, and goes to the height of Level both ways", () => {
    const low = mount({ ...DECK, way: "lower" });
    low.send("pointerdown", 512, 512);
    low.send("pointerup", 512, 512);
    expect(low.moved(512, 512)).toBeCloseTo(-48, 1);
    expect(low.moved(664, 512)).toBeCloseTo(-24, 1);
    for (const levelHeight of [-30, 30]) {
      const { send, moved } = mount({ ...DECK, way: "level", levelHeight });
      send("pointerdown", 512, 512);
      send("pointerup", 512, 512);
      expect(moved(512, 512)).toBeCloseTo(levelHeight, 1);
    }
  });

  it("has walls at the angle with Level, whatever the step", () => {
    // Raise with a step of 10 has a wall that is one sample wide, which is 51 degrees.
    const deck = { step: 10, angle: 30 };
    const { send, moved } = mount({
      ...{ ...DECK, deck, way: "level", levelHeight: 40 },
    });
    send("pointerdown", 512, 512);
    send("pointerup", 512, 512);
    const fall = Math.tan(Math.PI / 6);
    expect(moved(640, 512)).toBeCloseTo(40, 1);
    expect(moved(664, 512)).toBeCloseTo(40 - 24 * fall, 1);
    expect(moved(688, 512)).toBeCloseTo(40 - 48 * fall, 1);
  });

  it("makes the same ground of a drag, whichever way and at whatever speed", () => {
    const drag = (places: [number, number][]) => {
      const { send, onStroke, ground } = mount(DECK);
      send("pointerdown", ...places[0]);
      for (const place of places) {
        send("pointermove", ...place);
        frame(16);
      }
      send("pointerup", ...places[places.length - 1]);
      return withMoves(null, [onStroke.mock.calls[0][0]], ground);
    };
    const slow = Array.from({ length: 40 }, (_, n): [number, number] => [
      256 + n * 13,
      512,
    ]);
    const once = drag(slow);
    expect(drag(slow.toReversed())).toEqual(once);
    expect(
      drag([
        [256, 512],
        [763, 512],
      ]),
    ).toEqual(once);
    // At a slant, where the way is in each second cell for 12 elmos only.
    const slanted = Array.from({ length: 40 }, (_, n): [number, number] => [
      250 + n * 13,
      238 + n * 13,
    ]);
    const both = drag([slanted[0], slanted[39]]);
    expect(drag(slanted)).toEqual(both);
    expect(drag(slanted.toReversed())).toEqual(both);
  });

  it("is on the cells of the other side too", () => {
    const { send, moved } = mount({ ...DECK, symmetry: "eastWest" });
    send("pointerdown", 200, 304);
    send("pointerup", 200, 304);
    for (const x of [128, 256, 280])
      expect(moved(1024 - x, 256)).toBe(moved(x, 256));
    expect(moved(1024 - 256, 256)).toBeCloseTo(48, 1);
  });

  it("has straight walls at a slant on both sides, up and down", () => {
    for (const [way, by] of [
      ["raise", 48],
      ["lower", -48],
    ] as const) {
      const { send, moved, show, onStroke, ground } = mount({
        ...{ ...DECK, radius: 64, way, symmetry: "northSouth" },
      });
      send("pointerdown", 200, 180);
      for (let n = 1; n <= 3; n++) {
        send("pointermove", 200 + n * 128, 180 + n * 128);
        frame(16);
      }
      const last = show.mock.calls.at(-1)?.[0].slice();
      send("pointerup", 584, 564);
      // In the middle of two notches of the stair, on the edge of the wall that fills them.
      for (const [x, z] of [
        [448, 192],
        [576, 320],
      ])
        for (const at of [z, 1024 - z]) expect(moved(x, at)).toBeCloseTo(by, 1);
      // What was shown last is what is kept.
      const all = withMoves(null, [onStroke.mock.calls[0][0]], ground);
      expect(all && layChanges(ground.words, all, -100, 100)).toEqual(last);
    }
  });

  it("shows the square that it will set", () => {
    const { send, scene } = mount(DECK);
    send("pointermove", 540, 490);
    const box = new THREE.Box3().setFromObject(
      scene.getObjectByName("map-sculpt-brush") as THREE.Object3D,
    );
    expect(box.max.x - box.min.x).toBeCloseTo(256 * SCALE, 1);
    expect(box.max.z - box.min.z).toBeCloseTo(256 * SCALE, 1);
  });

  it("lays its material down on the square", () => {
    const onStroke = vi.fn((_: StrokeMoves, __: PaintMoves | null) => {});
    const { send } = mount({
      ...{ ...DECK, onStroke },
      paint: { painted: NO_PAINT, material: "a", strength: 1, ready: true },
    });
    send("pointerdown", 512, 512);
    send("pointerup", 512, 512);
    const amounts = onStroke.mock.calls[0][1]?.amounts.get("0,0");
    // Values are 4 elmos apart, and the square starts at 384.
    const at = (x: number, z: number) =>
      amounts?.[Math.floor(z / 4) * 128 + Math.floor(x / 4)] ?? 0;
    expect(at(390, 390)).toBeGreaterThan(0);
    expect(at(376, 450)).toBe(0);
  });
});

describe("Weather", () => {
  const moves = new Int32Array(129 * 129).fill(-5 * 64);

  it("starts no stroke and turns no camera while it is worked out", () => {
    const { send, controls, show, onStroke } = mount({ way: "weather" });
    send("pointerdown", 512, 512);
    expect(controls.enabled).toBe(false);
    frame(100);
    send("pointerup", 512, 512);
    expect(show).not.toHaveBeenCalled();
    expect(onStroke).not.toHaveBeenCalled();
    expect(controls.enabled).toBe(true);
  });

  it("goes to where it leads and no further", () => {
    const { send, moved } = mount({
      ...{ way: "weather", weathering: { moves, from: null } },
    });
    send("pointerdown", 512, 512);
    for (let n = 0; n < 40; n++) frame(50);
    send("pointerup", 512, 512);
    expect(moved(512, 512)).toBe(-5);
  });

  it("goes only the rest of the way where an earlier stroke has been", () => {
    const { send, moved } = mount({
      ...{ way: "weather", weathering: { moves, from: null } },
      changes: new Int32Array(129 * 129).fill(-4 * 64),
      // 4 elmos lower than the ground under it.
      heights: level(32768 - Math.round((4 / 200) * 65535)),
    });
    send("pointerdown", 512, 512);
    for (let n = 0; n < 40; n++) frame(50);
    send("pointerup", 512, 512);
    expect(moved(512, 512)).toBe(-1);
  });
});

describe("a stroke that is given up", () => {
  const start = () => {
    const all = mount();
    all.send("pointerdown", 512, 512);
    frame(100);
    all.show.mockClear();
    return all;
  };

  it("puts the ground back on Escape, which the page does not hear", () => {
    const { show, ground, onStroke, controls, send } = start();
    const page = vi.fn();
    window.addEventListener("keydown", page);
    const pressEscape = () =>
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    pressEscape();
    expect(page).not.toHaveBeenCalled();
    expect(show).toHaveBeenCalledTimes(1);
    expect(show.mock.calls[0][0]).toBe(ground.words);
    expect(controls.enabled).toBe(true);
    send("pointerup", 512, 512);
    expect(onStroke).not.toHaveBeenCalled();
    // With no stroke it is the page's, which leaves the tool.
    pressEscape();
    expect(page).toHaveBeenCalledTimes(1);
    window.removeEventListener("keydown", page);
  });

  it("ends when other ground comes in", () => {
    const { hook, props, show, send, onStroke } = start();
    const other = level(40000);
    hook.rerender({ ...props, heights: other, bare: other, under: other });
    expect(show.mock.calls[0][0]).toBe(other.words);
    send("pointerup", 512, 512);
    expect(onStroke).not.toHaveBeenCalled();
  });

  it("ends with the tool, which gives the view back", () => {
    const { hook, props, near, onStroke, scene, controls } = start();
    hook.rerender({ ...props, active: false });
    expect(near).toHaveBeenLastCalledWith(null);
    expect(scene.getObjectByName("map-sculpt-brush")).toBeUndefined();
    expect(controls.enabled).toBe(true);
    expect(onStroke).not.toHaveBeenCalled();
  });
});

describe("Paint as well", () => {
  const paint = {
    ...{ painted: NO_PAINT, material: "rock", strength: 0.5, ready: true },
  };
  /** How much of the paint there is in the middle of a value. */
  const laid = (moves: PaintMoves | null, x: number, z: number) => {
    const [column, row] = [Math.floor(x / 4), Math.floor(z / 4)];
    const key = `${Math.floor(column / 128)},${Math.floor(row / 128)}`;
    const all = moves?.amounts.get(key);
    return all?.[(row % 128) * 128 + (column % 128)] ?? 0;
  };

  it("lays down its largest share by Strength, however long the press is", () => {
    const { send, moved, onStroke, showPaint } = mount({
      ...{ paint, symmetry: "eastWest" },
    });
    send("pointerdown", 200, 304);
    frame(50);
    expect(showPaint).toHaveBeenCalled();
    showPaint.mockClear();
    for (let n = 0; n < 10; n++) frame(100);
    // The ground goes on and the paint does not.
    expect(showPaint).not.toHaveBeenCalled();
    send("pointerup", 200, 304);
    expect(moved(200, 304)).toBeGreaterThan(60);
    const [, moves] = onStroke.mock.calls[0];
    expect(moves?.material).toBe("rock");
    expect(laid(moves, 200, 304)).toBeCloseTo(0.5, 1);
    expect(laid(moves, 200, 304)).toBeLessThanOrEqual(0.5);
    expect(laid(moves, 823, 304)).toBe(laid(moves, 200, 304));
    expect(laid(moves, 200, 392)).toBe(0);
  });

  it("turns no camera and starts no stroke while its material is copied", () => {
    const { send, controls, show, onStroke, hook, props } = mount({
      paint: { ...paint, ready: false },
    });
    send("pointerdown", 200, 304);
    expect(controls.enabled).toBe(false);
    frame(100);
    send("pointerup", 200, 304);
    expect(controls.enabled).toBe(true);
    expect(show).not.toHaveBeenCalled();
    expect(onStroke).not.toHaveBeenCalled();
    hook.rerender({ ...props, paint });
    send("pointerdown", 200, 304);
    frame(100);
    send("pointerup", 200, 304);
    expect(onStroke).toHaveBeenCalledTimes(1);
  });

  it("is a stroke where the ground does not move, and goes on Escape", () => {
    const { send, onStroke, dropPaint } = mount({
      ...{ paint, way: "level", levelHeight: 0 },
    });
    send("pointerdown", 512, 512);
    frame(100);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(dropPaint).toHaveBeenCalledTimes(1);
    send("pointerup", 512, 512);
    expect(onStroke).not.toHaveBeenCalled();
    send("pointerdown", 512, 512);
    frame(100);
    send("pointerup", 512, 512);
    expect(onStroke.mock.calls[0][1]?.amounts.size).toBe(4);
  });
});

it("starts nothing with a press that something else took", () => {
  const { dom, send, onStroke, controls } = mount();
  dom.addEventListener("pointerdown", (e) => e.preventDefault(), {
    capture: true,
  });
  send("pointerdown", 512, 512);
  expect(controls.enabled).toBe(true);
  frame(100);
  send("pointerup", 512, 512);
  expect(onStroke).not.toHaveBeenCalled();
});

it("gives the fine grid back when the pointer leaves the view", () => {
  const { send, near, dom } = mount();
  send("pointermove", 512, 512);
  dom.dispatchEvent(pointer("pointerleave", 0, 0));
  expect(near).toHaveBeenLastCalledWith(null);
});

describe("Level", () => {
  /** A press with Shift held, or not. */
  const press = (dom: HTMLElement, type: string, shiftKey: boolean) =>
    dom.dispatchEvent(pointer(type, pixel(512), pixel(512), shiftKey));

  it("takes the height of the ground with Shift and a click, and makes no stroke", () => {
    const { dom, controls, props, onStroke } = mount({ way: "level" });
    press(dom, "pointerdown", true);
    expect(controls.enabled).toBe(true);
    frame(100);
    press(dom, "pointerup", true);
    expect(props.onPickHeight).toHaveBeenCalledWith(
      expect.closeTo(0, 1) as number,
    );
    expect(onStroke).not.toHaveBeenCalled();
  });

  it("goes to the typed height", () => {
    const { send, moved, props } = mount({ way: "level", levelHeight: 3 });
    send("pointerdown", 512, 512);
    for (let n = 0; n < 10; n++) frame(100);
    send("pointerup", 512, 512);
    expect(moved(512, 512)).toBeCloseTo(3, 1);
    expect(props.onPickHeight).not.toHaveBeenCalled();
  });

  it("with no height yet takes that of the ground where the stroke starts", () => {
    const { send, props, onStroke } = mount({ way: "level" });
    send("pointerdown", 512, 512);
    frame(100);
    send("pointerup", 512, 512);
    expect(props.onPickHeight).toHaveBeenCalledWith(
      expect.closeTo(0, 1) as number,
    );
    // The ground is level there, so nothing moves.
    expect(onStroke).not.toHaveBeenCalled();
  });

  it("shows on the ring that Shift is held", () => {
    const { scene, send } = mount({ way: "level" });
    const ring = () => {
      const group = scene.getObjectByName("map-sculpt-brush");
      const line = group?.children[0].children[0] as THREE.Object3D & {
        geometry: THREE.BufferGeometry;
      };
      line.geometry.computeBoundingBox();
      return line.geometry.boundingBox?.getSize(new THREE.Vector3()).x;
    };
    const shift = (type: string) =>
      window.dispatchEvent(new KeyboardEvent(type, { key: "Shift" }));
    send("pointermove", 512, 512);
    const whole = ring() ?? 0;
    shift("keydown");
    expect(ring()).toBeLessThan(whole / 2);
    shift("keyup");
    expect(ring()).toBe(whole);
  });
});

it("says which end of the range a stroke reached, also when it changed nothing", () => {
  const ground = level(0);
  const { send, props, onStroke } = mount({
    way: "lower",
    heights: ground,
    under: ground,
  });
  send("pointerdown", 512, 512);
  frame(100);
  send("pointerup", 512, 512);
  expect(onStroke).not.toHaveBeenCalled();
  expect(props.onReached).toHaveBeenCalledWith("min");
});

it("smooths as fast at any rate of frames", () => {
  const ground = level();
  for (let z = 0; z < 129; z++)
    for (let x = 0; x < 129; x++)
      ground.words[z * 129 + x] = x < 64 ? 10000 : 55000;
  const after = (frames: number) => {
    const { send, moved } = mount({
      way: "smooth",
      radius: 200,
      heights: ground,
      under: ground,
    });
    send("pointerdown", 512, 512);
    for (let n = 0; n < frames; n++) frame(480 / frames);
    send("pointerup", 512, 512);
    return moved(504, 512);
  };
  const slow = after(8);
  expect(slow).toBeGreaterThan(10);
  expect(after(48) / slow).toBeCloseTo(1, 1);
});

describe("a shape that is not round", () => {
  const ridge = (angleWay: "fixed" | "random" | "follow", angle = 0) => ({
    shape: { shape: "ridge", angle, angleWay } as const,
    radius: 160,
  });

  it("stays where it was put down until the pointer is half a radius on", () => {
    const { send, onStroke, ground } = mount(ridge("fixed"));
    send("pointerdown", 400, 512);
    frame(50);
    send("pointermove", 470, 512);
    frame(50);
    send("pointerup", 470, 512);
    const all = withMoves(null, [onStroke.mock.calls[0][0]], ground);
    // Past the edge of the first, and within a radius of the pointer.
    const row = all?.subarray(64 * 129, 65 * 129) ?? [];
    expect(row[50]).toBeGreaterThan(64);
    for (let x = 71; x < 129; x++) expect(row[x]).toBe(0);
  });

  it("starts at the angle that the line showed, at Random too", () => {
    vi.spyOn(Math, "random").mockReturnValue(0.37);
    const { send, scene } = mount(ridge("random"));
    const line = () => {
      const group = scene.getObjectByName("map-sculpt-brush");
      const mark = group?.children[0].children[0] as THREE.Object3D & {
        geometry: THREE.BufferGeometry;
      };
      mark.geometry.computeBoundingBox();
      return mark.geometry.boundingBox?.getSize(new THREE.Vector3());
    };
    send("pointermove", 512, 512);
    const before = line();
    send("pointerdown", 512, 512);
    frame(16);
    expect(line()?.x).toBeCloseTo(before?.x ?? 0);
    expect(line()?.z).toBeCloseTo(before?.z ?? 0);
  });

  it("follows the drag, and is put down where the pointer never moved", () => {
    const drag = mount(ridge("follow"));
    drag.send("pointerdown", 512, 400);
    frame(100);
    expect(drag.show).not.toHaveBeenCalled();
    drag.send("pointermove", 512, 600);
    frame(100);
    drag.send("pointerup", 512, 600);
    // Along the drag, to the south, and not beside it.
    expect(drag.moved(512, 496)).toBeGreaterThan(3 * drag.moved(624, 496));

    const press = mount(ridge("follow"));
    press.send("pointerdown", 512, 512);
    frame(100);
    press.send("pointerup", 512, 512);
    expect(press.moved(512, 512)).toBeGreaterThan(3);
  });
});

describe("a stroke on a ramp", () => {
  const ramp: Ramp = {
    ...{ id: "a", kind: "ramp", width: 64, side: 0, runIn: 0, runOut: 0 },
    from: { x: 400, z: 512, height: 10 },
    to: { x: 624, z: 512, height: 60 },
  };
  const withRamp = () => {
    const bare = level();
    const words = bare.words.slice();
    layLandforms(words, bare, { low: -100, high: 100 }, [ramp]);
    const heights = heightsOf({ words, width: 129, height: 129 }, -100, 100);
    return { bare, heights, under: bare, landforms: [ramp] };
  };

  it("shows the ramp over the brush, and changes the ground under it", () => {
    const { send, show, moved, props, ground } = mount(withRamp());
    send("pointerdown", 512, 512);
    frame(100);
    const at = (z: number) =>
      heightOn(show.mock.calls[0][0], ground, { x: 512, z });
    expect(at(512)).toBeCloseTo(35, 1);
    expect(at(560)).toBeGreaterThan(1);
    send("pointerup", 512, 512);
    expect(moved(512, 512)).toBeGreaterThan(6);
    expect(props.onCovered).toHaveBeenCalledWith("ramp");
  });

  it.each([
    ["change", null],
    ["level", "path"],
    ["follow", "path"],
    ["none", null],
  ] as const)("says of a path that is on %s: %s", (mode, said) => {
    const over: Path = {
      ...{ id: "p", kind: "path", curved: false, mode, width: 64, side: 0 },
      points: [ramp.from, ramp.to],
      ...{ amount: 20, height: 30, rough: { strength: 0, size: 64, seed: 1 } },
    };
    const { send, props } = mount({ ...withRamp(), landforms: [over] });
    send("pointerdown", 512, 512);
    frame(100);
    send("pointerup", 512, 512);
    expect(props.onCovered).toHaveBeenCalledWith(said);
  });

  it("says nothing of a ramp that is elsewhere", () => {
    const { send, props } = mount(withRamp());
    send("pointerdown", 512, 800);
    frame(100);
    send("pointerup", 512, 800);
    expect(props.onCovered).toHaveBeenCalledWith(null);
  });
});
