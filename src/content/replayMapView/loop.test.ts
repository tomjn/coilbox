/** When the map view draws and when it does not (#3807). */
import { describe, expect, it, vi } from "vitest";
import { createReplayClock } from "./clock";
import type { UnitIcons } from "./icons";
import { createMapView, type MapViewStatus } from "./loop";
import { type MapViewport, teamStyles } from "./paint";
import { fixtureHeader, recordingContext, testTrack } from "./testTrack";

/** Animation frames, run by hand. */
function frames() {
  const waiting = new Map<number, () => void>();
  let next = 1;
  return {
    env: {
      requestFrame: vi.fn((cb: () => void) => {
        waiting.set(next, cb);
        return next++;
      }),
      cancelFrame: vi.fn((id: number) => {
        waiting.delete(id);
      }),
    },
    waiting: () => waiting.size,
    /** Runs the frames asked for so far. */
    run() {
      const due = [...waiting.values()];
      waiting.clear();
      for (const cb of due) cb();
    },
  };
}

function setup(frame = 45, explosions = false) {
  const track = testTrack();
  const clock = createReplayClock(frame);
  const raf = frames();
  const ctx = recordingContext();
  const statuses: MapViewStatus[] = [];
  const painted: { frame: number; units: number }[] = [];
  const blasts: number[] = [];
  const lost = vi.fn();
  let viewport: MapViewport = {
    width: 1024,
    height: 768,
    scale: 1024 / 8192,
    pixelRatio: 1,
    originX: 0,
    originZ: 0,
    zoom: 1,
  };
  const view = createMapView({
    handle: track.handle,
    clock,
    teams: teamStyles(fixtureHeader.teams),
    explosions,
    surface: () => ({ ctx, view: viewport }),
    env: raf.env,
    onStatus: (s) => statuses.push(s),
    onPainted: (f, counts) => {
      painted.push({ frame: f, units: counts.units });
      blasts.push(counts.explosions);
    },
    onHighlightLost: lost,
  });
  const pictures = () => ctx.count("clearRect");
  /** Answers every window asked for, then runs the frame that follows. */
  const load = async () => {
    for (const k of track.waiting()) await track.arrive(k);
    raf.run();
  };
  return {
    track,
    clock,
    raf,
    ctx,
    view,
    statuses,
    painted,
    blasts,
    pictures,
    load,
    lost,
    /** Draws from the next picture at this zoom, with this world point in
     *  the canvas's top left corner, as the page does. */
    zoomTo(zoom: number, originX: number, originZ: number) {
      viewport = {
        ...viewport,
        scale: (1024 / 8192) * zoom,
        originX,
        originZ,
        zoom,
      };
      view.invalidate();
      raf.run();
    },
  };
}

describe("the explosions of a map view (#5317)", () => {
  it("marks them when it is made to, and not otherwise", async () => {
    // Frame 56 is six frames after shot 0 landed.
    const on = setup(56, true);
    on.view.setShown(true);
    on.raf.run();
    await on.load();
    expect(on.blasts).toEqual([1]);

    const off = setup(56);
    off.view.setShown(true);
    off.raf.run();
    await off.load();
    expect(off.blasts).toEqual([0]);
  });

  it("draws again when switched, and not when set to what it already is", async () => {
    const s = setup(56, true);
    s.view.setShown(true);
    s.raf.run();
    await s.load();
    s.view.setExplosions(true);
    expect(s.raf.waiting()).toBe(0);
    s.view.setExplosions(false);
    s.raf.run();
    s.view.setExplosions(true);
    s.raf.run();
    expect(s.blasts).toEqual([1, 0, 1]);
  });
});

describe("createMapView", () => {
  it("draws nothing until it is shown", () => {
    const { raf, view } = setup();
    expect(raf.env.requestFrame).not.toHaveBeenCalled();
    view.setShown(true);
    expect(raf.waiting()).toBe(1);
  });

  it("draws the clock's frame once its window has arrived", async () => {
    const s = setup(45);
    s.view.setShown(true);
    s.raf.run();
    // The window is still on its way: no picture yet.
    expect(s.pictures()).toBe(0);
    expect(s.statuses.at(-1)).toEqual({ kind: "loading" });
    await s.load();
    expect(s.pictures()).toBe(1);
    expect(s.painted).toEqual([{ frame: 45, units: 2 }]);
    expect(s.statuses.at(-1)).toEqual({ kind: "ready" });
  });

  it("asks for no frame while nothing has changed", async () => {
    const s = setup(45);
    s.view.setShown(true);
    s.raf.run();
    await s.load();
    const asked = s.raf.env.requestFrame.mock.calls.length;
    // A paused view: frames pass and it neither draws nor asks for another.
    s.raf.run();
    s.raf.run();
    expect(s.raf.waiting()).toBe(0);
    expect(s.raf.env.requestFrame.mock.calls.length).toBe(asked);
    expect(s.pictures()).toBe(1);
  });

  it("draws again when the time changes, once for each frame however many changes", async () => {
    const s = setup(45);
    s.view.setShown(true);
    s.raf.run();
    await s.load();
    s.clock.set(46);
    s.clock.set(47);
    s.clock.set(48.5);
    expect(s.raf.waiting()).toBe(1);
    s.raf.run();
    expect(s.pictures()).toBe(2);
    expect(s.painted.at(-1)).toEqual({ frame: 48.5, units: 2 });
  });

  it("draws again when the canvas changes size", async () => {
    const s = setup(45);
    s.view.setShown(true);
    s.raf.run();
    await s.load();
    s.view.invalidate();
    s.raf.run();
    expect(s.pictures()).toBe(2);
  });

  it("stops when it is hidden and draws the newest time when it comes back", async () => {
    const s = setup(45);
    s.view.setShown(true);
    s.raf.run();
    await s.load();
    s.clock.set(46);
    expect(s.raf.waiting()).toBe(1);
    s.view.setShown(false);
    // The frame it had asked for is taken back.
    expect(s.raf.env.cancelFrame).toHaveBeenCalledTimes(1);
    expect(s.raf.waiting()).toBe(0);
    s.clock.set(50);
    s.clock.set(52);
    expect(s.raf.waiting()).toBe(0);
    expect(s.pictures()).toBe(1);

    s.view.setShown(true);
    s.raf.run();
    expect(s.pictures()).toBe(2);
    expect(s.painted.at(-1)).toEqual({ frame: 52, units: 2 });
  });

  it("keeps the last picture while a window loads, and draws when it arrives", async () => {
    const s = setup(45);
    s.view.setShown(true);
    s.raf.run();
    await s.load();
    const calls = s.ctx.calls.length;
    // Frame 149 is in window 2, which is not held.
    s.clock.set(149);
    s.raf.run();
    expect(s.ctx.calls.length).toBe(calls);
    expect(s.statuses.at(-1)).toEqual({ kind: "loading" });
    expect(s.track.waiting()).toContain(2);
    await s.load();
    expect(s.pictures()).toBe(2);
    expect(s.painted.at(-1)).toEqual({ frame: 149, units: 2 });
    expect(s.statuses.at(-1)).toEqual({ kind: "ready" });
  });

  it("names a window that cannot be read, keeps the picture, and goes on drawing other times", async () => {
    const s = setup(45);
    s.view.setShown(true);
    s.raf.run();
    await s.load();
    s.clock.set(149);
    s.raf.run();
    const calls = s.ctx.calls.length;
    await s.track.fail(2);
    s.raf.run();
    const last = s.statuses.at(-1);
    expect(last?.kind).toBe("fault");
    expect(last?.kind === "fault" && last.error.kind).toBe("corruptWindow");
    expect(s.ctx.calls.length).toBe(calls);

    s.clock.set(45, -1);
    s.raf.run();
    await s.load();
    expect(s.statuses.at(-1)).toEqual({ kind: "ready" });
    expect(s.painted.at(-1)).toEqual({ frame: 45, units: 2 });
  });

  it("says a status once, not on every frame", async () => {
    const s = setup(45);
    s.view.setShown(true);
    s.raf.run();
    await s.load();
    s.clock.set(46);
    s.raf.run();
    s.clock.set(47);
    s.raf.run();
    expect(s.statuses.map((x) => x.kind)).toEqual(["loading", "ready"]);
  });

  it("finds the unit under a point of the canvas", async () => {
    const s = setup(30);
    s.view.setShown(true);
    s.raf.run();
    await s.load();
    // Unit 1 is at 3000, 2000 elmos, and the canvas is an eighth of that.
    expect(s.view.pick(375, 250)).toEqual({ serial: 1, def: 1, team: 1 });
    // A mark is at least 3 pixels, so 1 pixel off the middle still finds it.
    expect(s.view.pick(376, 251)?.serial).toBe(1);
    expect(s.view.pick(600, 600)).toBeNull();
  });

  it("finds the wreck under a point of the canvas and where it was drawn (#3967)", async () => {
    const s = setup(45);
    s.view.setShown(true);
    s.raf.run();
    await s.load();
    s.raf.run();
    // The wreck is at 1200.5, 300.25 elmos, an eighth of that on the canvas.
    expect(s.view.pickWreck(150, 37.5)).toEqual({
      feature: 0,
      def: 0,
      team: 1,
    });
    expect(s.view.pickWreck(160, 37.5)).toBeNull();
    const spot = s.view.wreckSpot(0);
    expect(spot?.x).toBeCloseTo(150.0625);
    expect(spot?.y).toBeCloseTo(37.53125);
    expect(s.view.wreckSpot(1)).toBeNull();
  });

  it("finds the same unit when zoomed in (#5624)", async () => {
    const s = setup(30);
    s.view.setShown(true);
    s.raf.run();
    await s.load();
    // Unit 1 is at 3000, 2000 elmos. At 4 times with 2000, 1000 in the top
    // left corner, it is 4 times 1000 by 1000 elmos an eighth, 500, 500.
    s.zoomTo(4, 2000, 1000);
    expect(s.view.pick(500, 500)).toEqual({ serial: 1, def: 1, team: 1 });
    // Where it was at the whole map is now another part of the ground.
    expect(s.view.pick(375, 250)).toBeNull();
    // Its footprint grows with the zoom, so at 16 times a point 5 pixels off
    // its middle is still on it and one 30 pixels off is not.
    s.zoomTo(16, 2800, 1900);
    expect(s.view.pick(400, 200)?.serial).toBe(1);
    expect(s.view.pick(405, 200)?.serial).toBe(1);
    expect(s.view.pick(430, 200)).toBeNull();
  });

  it("finds a unit by its icon's bounds while icons are on, and by its footprint after", async () => {
    const s = setup(30);
    s.view.setShown(true);
    s.raf.run();
    await s.load();
    // Unit 1 is at 3000, 2000 elmos, which is 375, 250 on the canvas.
    // Its icon is 40 pixels across, where its footprint is 2.
    const icons: UnitIcons = {
      edge: (def) => (def === 1 ? 40 : 0),
      sprite: () => null,
      type: () => null,
    };
    expect(s.view.pick(390, 250)).toBeNull();
    s.view.setIcons(icons);
    expect(s.view.pick(390, 250)?.serial).toBe(1);
    expect(s.view.pick(390, 280)).toBeNull();
    s.view.setIcons(null);
    expect(s.view.pick(390, 250)).toBeNull();
  });

  it("draws again when the icons change", async () => {
    const s = setup(45);
    s.view.setShown(true);
    s.raf.run();
    await s.load();
    expect(s.pictures()).toBe(1);
    s.view.setIcons({ edge: () => 0, sprite: () => null, type: () => null });
    expect(s.raf.waiting()).toBe(1);
    s.raf.run();
    expect(s.pictures()).toBe(2);
  });

  it("rings the unit it is told to, and says when that unit is gone", async () => {
    const s = setup(45);
    s.view.setShown(true);
    s.raf.run();
    await s.load();
    s.view.setHighlight(1);
    s.raf.run();
    expect(s.ctx.count("arc")).toBe(1);
    expect(s.lost).not.toHaveBeenCalled();
    // Unit 1 dies at frame 89.
    s.clock.set(100);
    s.raf.run();
    await s.load();
    expect(s.lost).toHaveBeenCalledTimes(1);
  });

  it("stops for good when it is disposed", async () => {
    const s = setup(45);
    s.view.setShown(true);
    s.raf.run();
    await s.load();
    s.view.dispose();
    s.clock.set(60);
    s.view.invalidate();
    expect(s.raf.waiting()).toBe(0);
    expect(s.pictures()).toBe(1);
  });
});

describe("createReplayClock", () => {
  it("tells its listeners when the time or the direction changes, and not when neither does", () => {
    const clock = createReplayClock(10);
    const heard = vi.fn();
    const stop = clock.subscribe(heard);
    expect([clock.frame, clock.direction]).toEqual([10, 1]);
    clock.set(10);
    expect(heard).not.toHaveBeenCalled();
    clock.set(12);
    clock.set(12, -1);
    expect(heard).toHaveBeenCalledTimes(2);
    expect([clock.frame, clock.direction]).toEqual([12, -1]);
    stop();
    clock.set(20);
    expect(heard).toHaveBeenCalledTimes(2);
  });
});
