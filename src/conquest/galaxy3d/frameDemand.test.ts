// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createFrameScheduler,
  EFFECT_FRAME_REFRESHES,
  type FrameActivity,
  LOST_FRAME_CHECK_MS,
  needsAnotherFrame,
  onlyAmbient,
  onlyOverPicture,
  refreshesUntilNext,
} from "./frameDemand";

const still: FrameActivity = {
  alwaysMoving: false,
  intro: false,
  focusEase: false,
  headingEase: false,
  cameraMoved: false,
  burst: false,
  selectionPulse: false,
  combatFlashes: false,
  routeChevrons: false,
  ambient: false,
  effects: true,
  reducedResolution: false,
};

describe("needsAnotherFrame", () => {
  it("stops when nothing moves", () => {
    expect(needsAnotherFrame(still)).toBe(false);
  });

  it.each([
    "alwaysMoving",
    "intro",
    "focusEase",
    "headingEase",
    "cameraMoved",
    "burst",
    "selectionPulse",
    "combatFlashes",
    "routeChevrons",
    "ambient",
    "reducedResolution",
  ] as const)("keeps drawing while %s", (key) => {
    expect(needsAnotherFrame({ ...still, [key]: true })).toBe(true);
  });

  it("lets the pulse, the flashes and the particles rest with effects off", () => {
    const off = { ...still, effects: false };
    expect(needsAnotherFrame({ ...off, selectionPulse: true })).toBe(false);
    expect(needsAnotherFrame({ ...off, combatFlashes: true })).toBe(false);
    expect(needsAnotherFrame({ ...off, routeChevrons: true })).toBe(false);
    expect(needsAnotherFrame({ ...off, ambient: true })).toBe(false);
  });

  it("keeps the camera, bursts and Galaxy maps moving with effects off", () => {
    const off = { ...still, effects: false };
    expect(needsAnotherFrame({ ...off, reducedResolution: true })).toBe(true);
    expect(needsAnotherFrame({ ...off, cameraMoved: true })).toBe(true);
    expect(needsAnotherFrame({ ...off, burst: true })).toBe(true);
    expect(needsAnotherFrame({ ...off, alwaysMoving: true })).toBe(true);
  });
});

describe("onlyAmbient", () => {
  const ambient = { ...still, ambient: true };

  it("is true while the effects alone move", () => {
    expect(onlyAmbient(ambient)).toBe(true);
  });

  it("is false when nothing moves, and with effects off", () => {
    expect(onlyAmbient(still)).toBe(false);
    expect(onlyAmbient({ ...ambient, effects: false })).toBe(false);
  });

  it.each([
    "alwaysMoving",
    "intro",
    "focusEase",
    "headingEase",
    "cameraMoved",
    "burst",
    "selectionPulse",
    "combatFlashes",
    "routeChevrons",
    "reducedResolution",
  ] as const)("is false while %s as well", (key) => {
    expect(onlyAmbient({ ...ambient, [key]: true })).toBe(false);
  });
});

describe("onlyOverPicture", () => {
  it.each([[["ambient"]], [["routeChevrons"]], [["ambient", "routeChevrons"]]])(
    "is true while %s alone move",
    (keys) => {
      const moving = Object.fromEntries(keys.map((key) => [key, true]));
      expect(onlyOverPicture({ ...still, ...moving })).toBe(true);
    },
  );

  const all = { ...still, ambient: true, routeChevrons: true };

  it("is false when nothing moves, and with effects off", () => {
    expect(onlyOverPicture(still)).toBe(false);
    expect(onlyOverPicture({ ...all, effects: false })).toBe(false);
  });

  it.each([
    "alwaysMoving",
    "intro",
    "focusEase",
    "headingEase",
    "cameraMoved",
    "burst",
    "selectionPulse",
    "combatFlashes",
    "reducedResolution",
  ] as const)("is false while %s as well", (key) => {
    expect(onlyOverPicture({ ...all, [key]: true })).toBe(false);
  });
});

describe("refreshesUntilNext", () => {
  it("is none at rest, one while the map moves, and more for effects alone", () => {
    expect(refreshesUntilNext(still)).toBe(0);
    expect(refreshesUntilNext({ ...still, burst: true })).toBe(1);
    const ambient = { ...still, ambient: true };
    expect(refreshesUntilNext(ambient)).toBe(EFFECT_FRAME_REFRESHES);
    expect(refreshesUntilNext({ ...ambient, cameraMoved: true })).toBe(1);
    expect(refreshesUntilNext({ ...ambient, routeChevrons: true })).toBe(1);
  });
});

// The scheduler checks for a lost frame on a timer. No test waits for a real one.
beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** A hand-cranked requestAnimationFrame. */
function fakeFrames() {
  let next = 1;
  const queued = new Map<number, () => void>();
  return {
    schedule: (cb: () => void) => {
      queued.set(next, cb);
      return next++;
    },
    unschedule: (handle: number) => {
      queued.delete(handle);
    },
    queued: () => queued.size,
    /** Run every callback queued before this call, as one vsync does. */
    tick: () => {
      const due = [...queued.values()];
      queued.clear();
      for (const cb of due) cb();
    },
  };
}

describe("createFrameScheduler", () => {
  it("draws nothing until asked", () => {
    const frames = fakeFrames();
    let drawn = 0;
    createFrameScheduler(
      () => {
        drawn++;
        return 0;
      },
      frames.schedule,
      frames.unschedule,
    );
    frames.tick();
    expect(drawn).toBe(0);
  });

  it("draws once for several requests in one frame", () => {
    const frames = fakeFrames();
    let drawn = 0;
    const s = createFrameScheduler(
      () => {
        drawn++;
        return 0;
      },
      frames.schedule,
      frames.unschedule,
    );
    s.request();
    s.request();
    s.request();
    expect(frames.queued()).toBe(1);
    frames.tick();
    expect(drawn).toBe(1);
    frames.tick();
    expect(drawn).toBe(1);
  });

  it("keeps drawing while the frame asks for more, then stops", () => {
    const frames = fakeFrames();
    let left = 3;
    let drawn = 0;
    const s = createFrameScheduler(
      () => {
        drawn++;
        left--;
        return left > 0 ? 1 : 0;
      },
      frames.schedule,
      frames.unschedule,
    );
    s.request();
    for (let t = 0; t < 10; t++) frames.tick();
    expect(drawn).toBe(3);
    expect(frames.queued()).toBe(0);
  });

  it("draws the next frame for a request made during a frame", () => {
    const frames = fakeFrames();
    let drawn = 0;
    const s = createFrameScheduler(
      () => {
        drawn++;
        if (drawn === 1) s.request();
        return 0;
      },
      frames.schedule,
      frames.unschedule,
    );
    s.request();
    frames.tick();
    frames.tick();
    frames.tick();
    expect(drawn).toBe(2);
  });

  it("tells a frame how long it waited", () => {
    const frames = fakeFrames();
    let time = 0;
    const waits: number[] = [];
    let left = 3;
    const s = createFrameScheduler(
      (waited) => {
        waits.push(waited);
        return --left > 0 ? 1 : 0;
      },
      frames.schedule,
      frames.unschedule,
      () => time,
    );
    // Asked for between frames: from the request.
    time = 10;
    s.request();
    time = 16;
    frames.tick();
    // Asked for by the frame before: from that frame's start.
    time = 50;
    frames.tick();
    time = 66;
    frames.tick();
    expect(waits).toEqual([6, 34, 16]);
  });

  it("times a request made during a frame from that frame's start", () => {
    const frames = fakeFrames();
    let time = 0;
    const waits: number[] = [];
    const s = createFrameScheduler(
      (waited) => {
        waits.push(waited);
        time += 5;
        if (waits.length === 1) s.request();
        return 0;
      },
      frames.schedule,
      frames.unschedule,
      () => time,
    );
    s.request();
    time = 16;
    frames.tick();
    time = 40;
    frames.tick();
    expect(waits).toEqual([16, 24]);
  });

  it("comes to rest after a frame that leaves nothing asked for", () => {
    const frames = fakeFrames();
    let rests = 0;
    let left = 2;
    const s = createFrameScheduler(
      () => (--left > 0 ? 1 : 0),
      frames.schedule,
      frames.unschedule,
      () => 0,
      () => rests++,
    );
    s.request();
    frames.tick();
    expect(rests).toBe(0);
    frames.tick();
    expect(rests).toBe(1);
    frames.tick();
    expect(rests).toBe(1);
  });

  it("drops a pending frame on cancel and can start again", () => {
    const frames = fakeFrames();
    let drawn = 0;
    const s = createFrameScheduler(
      () => {
        drawn++;
        return 0;
      },
      frames.schedule,
      frames.unschedule,
    );
    s.request();
    s.cancel();
    frames.tick();
    expect(drawn).toBe(0);
    s.request();
    frames.tick();
    expect(drawn).toBe(1);
  });

  it("draws nothing while held, then one frame on release", () => {
    const frames = fakeFrames();
    let drawn = 0;
    const s = createFrameScheduler(
      () => {
        drawn++;
        return 0;
      },
      frames.schedule,
      frames.unschedule,
    );
    s.hold(true);
    s.request();
    s.request();
    frames.tick();
    expect(drawn).toBe(0);
    expect(frames.queued()).toBe(0);
    s.hold(false);
    frames.tick();
    frames.tick();
    expect(drawn).toBe(1);
  });

  it("drops a pending frame when held and stops an animation", () => {
    const frames = fakeFrames();
    let drawn = 0;
    const s = createFrameScheduler(
      () => {
        drawn++;
        return 1;
      },
      frames.schedule,
      frames.unschedule,
    );
    s.request();
    frames.tick();
    expect(drawn).toBe(1);
    s.hold(true);
    for (let t = 0; t < 5; t++) frames.tick();
    expect(drawn).toBe(1);
    s.hold(false);
    frames.tick();
    frames.tick();
    expect(drawn).toBe(3);
  });

  it("draws nothing on release when nothing was asked for", () => {
    const frames = fakeFrames();
    let drawn = 0;
    const s = createFrameScheduler(
      () => {
        drawn++;
        return 0;
      },
      frames.schedule,
      frames.unschedule,
    );
    s.hold(true);
    s.hold(false);
    frames.tick();
    expect(drawn).toBe(0);
  });

  it("forgets a held request on cancel", () => {
    const frames = fakeFrames();
    let drawn = 0;
    const s = createFrameScheduler(
      () => {
        drawn++;
        return 0;
      },
      frames.schedule,
      frames.unschedule,
    );
    s.hold(true);
    s.request();
    s.cancel();
    s.hold(false);
    frames.tick();
    expect(drawn).toBe(0);
  });
});

describe("createFrameScheduler with only effects moving", () => {
  const refresh = 1000 / 60;

  /** A map with effects on, its first frame drawn, and a log of its frames. */
  function effectsMap() {
    const frames = fakeFrames();
    let time = 0;
    let tick = 0;
    let rests = 0;
    const activity = { ...still, ambient: true };
    const drawn: { tick: number; waited: number; asked: boolean }[] = [];
    const s = createFrameScheduler(
      (waited, asked) => {
        drawn.push({ tick, waited, asked });
        return refreshesUntilNext(activity);
      },
      frames.schedule,
      frames.unschedule,
      () => time,
      () => rests++,
    );
    const run = (ticks: number) => {
      for (let i = 0; i < ticks; i++) {
        tick++;
        time += refresh;
        frames.tick();
      }
    };
    s.request();
    run(1);
    return {
      s,
      activity,
      drawn,
      run,
      ticks: () => drawn.map((d) => d.tick),
      rests: () => rests,
    };
  }

  it("draws one frame for each few refreshes", () => {
    const map = effectsMap();
    map.run(EFFECT_FRAME_REFRESHES * 10);
    expect(map.ticks()).toEqual(
      Array.from({ length: 11 }, (_, i) => 1 + i * EFFECT_FRAME_REFRESHES),
    );
  });

  it("draws a camera move on the next refresh, and every one while it lasts", () => {
    const map = effectsMap();
    map.activity.cameraMoved = true;
    map.s.request();
    map.run(5);
    expect(map.ticks()).toEqual([1, 2, 3, 4, 5, 6]);
    map.activity.cameraMoved = false;
    map.run(1 + EFFECT_FRAME_REFRESHES);
    expect(map.ticks().slice(-2)).toEqual([7, 7 + EFFECT_FRAME_REFRESHES]);
  });

  it("says which frames were asked for", () => {
    const map = effectsMap();
    map.run(EFFECT_FRAME_REFRESHES);
    map.s.request();
    map.run(1);
    map.s.hold(true);
    map.run(5);
    map.s.hold(false);
    map.run(1);
    expect(map.drawn.map((d) => d.asked)).toEqual([true, false, true, true]);
  });

  it("counts a request made during a frame as asking for the next", () => {
    const frames = fakeFrames();
    const askedFor: boolean[] = [];
    const s = createFrameScheduler(
      (_, asked) => {
        askedFor.push(asked);
        if (askedFor.length === 1) s.request();
        return EFFECT_FRAME_REFRESHES;
      },
      frames.schedule,
      frames.unschedule,
    );
    s.request();
    frames.tick();
    frames.tick();
    expect(askedFor).toEqual([true, true]);
  });

  it("does not count the refreshes a frame was held back for as its wait", () => {
    const map = effectsMap();
    map.run(EFFECT_FRAME_REFRESHES);
    map.run(1);
    map.s.request();
    map.run(1);
    expect(map.drawn).toHaveLength(3);
    for (const { waited } of map.drawn.slice(1)) {
      expect(waited).toBeCloseTo(refresh, 6);
    }
  });

  it("comes to rest once, and again after a frame that was asked for", () => {
    const map = effectsMap();
    expect(map.rests()).toBe(1);
    map.run(EFFECT_FRAME_REFRESHES * 5);
    expect(map.rests()).toBe(1);
    map.s.request();
    map.run(EFFECT_FRAME_REFRESHES * 5);
    expect(map.rests()).toBe(2);
    map.activity.burst = true;
    map.s.request();
    map.run(5);
    expect(map.rests()).toBe(2);
    map.activity.burst = false;
    map.run(EFFECT_FRAME_REFRESHES * 5);
    expect(map.rests()).toBe(3);
  });

  it("draws nothing more once cancelled", () => {
    const map = effectsMap();
    map.s.cancel();
    map.run(10);
    expect(map.drawn).toHaveLength(1);
  });
});

describe("createFrameScheduler when a frame throws", () => {
  /** Serves 20 refreshes to a frame that always wants the next one. */
  function drawnWith(bad: (n: number) => boolean) {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const raf = fakeFrames();
    const asked: boolean[] = [];
    const s = createFrameScheduler(
      (_waited, wasAsked) => {
        asked.push(wasAsked);
        if (bad(asked.length)) throw new Error("one bad draw");
        return 1;
      },
      raf.schedule,
      raf.unschedule,
      () => 0,
    );
    s.request();
    for (let i = 0; i < 20; i++) raf.tick();
    return { asked, n: asked.length, logged: logged.mock.calls.length };
  }

  it("goes on after one frame that throws, and says so", () => {
    expect(drawnWith((n) => n === 5)).toMatchObject({ n: 20, logged: 1 });
  });

  it("stops after two in a row, so a broken map does not throw for ever", () => {
    expect(drawnWith((n) => n >= 5)).toMatchObject({ n: 6, logged: 2 });
  });

  it("tries an asked for frame again as one asked for", () => {
    expect(drawnWith((n) => n === 1).asked.slice(0, 3)).toEqual([
      true,
      true,
      false,
    ]);
  });
});

describe("createFrameScheduler when a frame never comes", () => {
  /** A map that always wants the next frame, with its first frame drawn. */
  function movingMap() {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    // Every callback is kept, so one can be lost, or come after it was dropped.
    const callbacks: (() => void)[] = [];
    const waits: number[] = [];
    const s = createFrameScheduler(
      (waited) => {
        waits.push(waited);
        return 1;
      },
      (cb) => callbacks.push(cb),
      () => {},
      () => Date.now(),
    );
    const come = (n: number) => {
      vi.advanceTimersByTime(16);
      callbacks[n]();
    };
    s.request();
    come(0);
    return { s, callbacks, waits, come, warned };
  }
  const wait = (checks: number) =>
    vi.advanceTimersByTime(checks * LOST_FRAME_CHECK_MS);
  const show = (state: DocumentVisibilityState) => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
    document.dispatchEvent(new Event("visibilitychange"));
  };

  it("asks again, goes on, and says so", () => {
    const map = movingMap();
    wait(2);
    expect(map.callbacks).toHaveLength(3);
    expect(map.waits).toHaveLength(1);
    map.come(2);
    map.come(3);
    expect(map.waits).toHaveLength(3);
    expect(map.warned).toHaveBeenCalledTimes(1);
  });

  it("draws for a request made after the loss", () => {
    const map = movingMap();
    map.s.request();
    expect(map.callbacks).toHaveLength(2);
    wait(2);
    map.come(2);
    expect(map.waits).toHaveLength(2);
  });

  it("does not count the time lost as the frame's wait", () => {
    const map = movingMap();
    wait(2);
    map.callbacks[2]();
    expect(map.waits[1]).toBeLessThan(LOST_FRAME_CHECK_MS);
  });

  it("draws nothing for the lost frame if it comes after all", () => {
    const map = movingMap();
    wait(2);
    map.come(1);
    expect(map.waits).toHaveLength(1);
    map.come(2);
    map.come(1);
    expect(map.waits).toHaveLength(2);
  });

  it("goes on asking while none comes, and says so once", () => {
    const map = movingMap();
    wait(6);
    expect(map.callbacks.length).toBeGreaterThan(3);
    expect(map.warned).toHaveBeenCalledTimes(1);
  });

  it("keeps one timer across frames that come, and none at rest", () => {
    const started = vi.spyOn(globalThis, "setInterval");
    const frames = fakeFrames();
    let left = 200;
    const s = createFrameScheduler(
      () => (--left > 0 ? 1 : 0),
      frames.schedule,
      frames.unschedule,
    );
    s.request();
    for (let i = 0; i < 200; i++) {
      vi.advanceTimersByTime(16);
      frames.tick();
    }
    expect(left).toBe(0);
    expect(started).toHaveBeenCalledTimes(1);
    wait(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each<[string, (s: ReturnType<typeof movingMap>["s"]) => void]>([
    ["a hold", (s) => s.hold(true)],
    ["a cancel", (s) => s.cancel()],
  ])(
    "leaves no timer after %s, and the frame dropped draws nothing",
    (_, stop) => {
      const map = movingMap();
      expect(vi.getTimerCount()).toBe(1);
      stop(map.s);
      expect(vi.getTimerCount()).toBe(0);
      map.come(1);
      expect(map.waits).toHaveLength(1);
    },
  );

  it("stops checking while the window is hidden, and starts again after", () => {
    const map = movingMap();
    show("hidden");
    wait(1);
    expect(vi.getTimerCount()).toBe(0);
    wait(5);
    expect(map.callbacks).toHaveLength(2);
    show("visible");
    wait(2);
    expect(map.callbacks).toHaveLength(3);
  });

  it("does not start again for a view cancelled while hidden", () => {
    const map = movingMap();
    show("hidden");
    wait(1);
    map.s.cancel();
    show("visible");
    expect(vi.getTimerCount()).toBe(0);
  });
});
