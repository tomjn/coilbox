import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  cancelViewFrame,
  drawsHeld,
  drawWhileHeld,
  requestViewFrame,
  setViewsHeld,
  viewNow,
} from "./viewHold";

/** The browser's frames, run by hand, on a clock the test moves. */
let queued = new Map<number, FrameRequestCallback>();
let handles = 0;
let clock = 0;

function frame(ms: number) {
  clock += ms;
  const due = queued;
  queued = new Map();
  for (const callback of due.values()) callback(clock);
}

beforeEach(() => {
  queued = new Map();
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    queued.set(++handles, callback);
    return handles;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => queued.delete(id));
});

afterEach(() => {
  setViewsHeld(false);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("a frame asked for by a 3D view", () => {
  it("runs as the browser's do while nothing is held", () => {
    const run = vi.fn();
    requestViewFrame(run);
    frame(16);
    frame(16);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("waits for the hold to end, then runs once", () => {
    const run = vi.fn();
    setViewsHeld(true);
    requestViewFrame(run);
    expect(queued.size).toBe(0);
    frame(16);
    expect(run).not.toHaveBeenCalled();
    setViewsHeld(false);
    frame(16);
    frame(16);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("is taken back from the browser when a hold begins", () => {
    const run = vi.fn();
    requestViewFrame(run);
    setViewsHeld(true);
    expect(queued.size).toBe(0);
    frame(16);
    expect(run).not.toHaveBeenCalled();
    setViewsHeld(false);
    frame(16);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("never runs once cancelled, before, during or after a hold", () => {
    const run = vi.fn();
    cancelViewFrame(requestViewFrame(run));
    const waiting = requestViewFrame(run);
    setViewsHeld(true);
    cancelViewFrame(waiting);
    cancelViewFrame(requestViewFrame(run));
    const released = requestViewFrame(run);
    setViewsHeld(false);
    cancelViewFrame(released);
    frame(16);
    expect(run).not.toHaveBeenCalled();
  });

  it("is told a time that leaves out every hold", () => {
    const stamps: number[] = [];
    const loop = (now: number) => {
      stamps.push(now);
      requestViewFrame(loop);
    };
    const start = viewNow();
    requestViewFrame(loop);
    frame(10);
    for (let i = 0; i < 2; i++) {
      setViewsHeld(true);
      const at = viewNow();
      clock += 5000;
      expect(viewNow()).toBe(at);
      setViewsHeld(false);
      expect(viewNow()).toBe(at);
      frame(10);
    }
    expect(stamps.map((stamp) => stamp - start)).toEqual([10, 20, 30]);
  });
});

describe("drawWhileHeld", () => {
  it("lets draws through until the work is over, even when it throws", () => {
    setViewsHeld(true);
    expect(drawWhileHeld(drawsHeld)).toBe(false);
    expect(drawsHeld()).toBe(true);
    expect(() =>
      drawWhileHeld(() => {
        throw new Error("no picture");
      }),
    ).toThrow("no picture");
    expect(drawsHeld()).toBe(true);
  });
});
