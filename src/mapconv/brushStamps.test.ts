import { describe, expect, it } from "vitest";
import { brushPlaces, STAMP_EVERY, StampTrail } from "./brushStamps";

const RADIUS = 100;
const EVERY = RADIUS * STAMP_EVERY;

describe("the stamps of a stroke", () => {
  it("are one while the pointer is still, or not far from it", () => {
    const trail = new StampTrail(() => 30);
    const at = { x: 500, z: 500 };
    for (const x of [500, 500, 500 + EVERY - 1])
      expect(trail.work({ x, z: 500 }, EVERY, 0.1)).toEqual([
        { at, angle: 30, time: 0.1 },
      ]);
  });

  it.each([1, 7, 64])("are nine over four radiuses, in %d steps", (steps) => {
    const trail = new StampTrail(() => 0);
    const places = new Set<string>();
    let time = 0;
    for (let n = 0; n <= steps; n++) {
      const along = (n / steps) * 4 * RADIUS;
      const to = { x: 200 + along * 0.6, z: 300 + along * 0.8 };
      for (const stamp of trail.work(to, EVERY, 0.02)) {
        places.add(`${stamp.at.x.toFixed(3)},${stamp.at.z.toFixed(3)}`);
        time += stamp.time;
      }
    }
    expect(places.size).toBe(9);
    // No time is lost, or how fast the ground moves would go by the frames.
    expect(time).toBeCloseTo((steps + 1) * 0.02);
  });

  it("take an angle each", () => {
    const angles = [10, 200, 35, 90];
    const trail = new StampTrail(() => angles.shift() ?? null);
    trail.work({ x: 0, z: 0 }, EVERY, 0.1);
    trail.work({ x: 10, z: 0 }, EVERY, 0.1);
    const added = trail.work({ x: 2 * EVERY, z: 0 }, EVERY, 0.1);
    expect(added.map(({ angle }) => angle)).toEqual([200, 35]);
  });

  it("follow the drag, and the first waits for its way", () => {
    const trail = new StampTrail(() => null);
    const from = { x: 100, z: 100 };
    expect(trail.work(from, EVERY, 0.1)).toEqual([]);
    expect(trail.work({ x: 100, z: 120 }, EVERY, 0.1)).toEqual([]);
    expect(trail.now({ x: 100, z: 120 }, 7)?.angle).toBe(90);
    const down = { x: 100, z: 100 + EVERY };
    expect(trail.work(down, EVERY, 0.1)).toMatchObject([
      { at: from, angle: 90 },
      { at: down, angle: 90 },
    ]);
    // To the west and then north.
    const west = trail.work({ x: 100 - EVERY, z: down.z }, EVERY, 0.1);
    expect(west).toMatchObject([{ angle: 180 }]);
    const north = trail.work({ x: 100 - EVERY, z: 100 }, EVERY, 0.1);
    expect(north).toMatchObject([{ angle: 270 }]);
    expect(trail.waiting(7)).toEqual([]);
  });

  it("give the first no more for a pointer that was held before the drag", () => {
    const first = (held: number) => {
      const trail = new StampTrail(() => null);
      for (let n = 0; n <= held; n++) trail.work({ x: 0, z: 0 }, EVERY, 0.02);
      const steps = 10;
      for (let n = 1; n < steps; n++)
        trail.work({ x: (n / steps) * EVERY, z: 0 }, EVERY, 0.02);
      return trail.work({ x: EVERY, z: 0 }, EVERY, 0.02)[0].time;
    };
    expect(first(50)).toBe(first(0));
    // Nine steps, and half of the one that puts the second down.
    expect(first(0)).toBeCloseTo(0.19);
  });

  it("give the first some time where one step is the whole drag", () => {
    const trail = new StampTrail(() => null);
    trail.work({ x: 0, z: 0 }, EVERY, 0.1);
    const stamps = trail.work({ x: 2 * EVERY, z: 0 }, EVERY, 0.3);
    expect(stamps.map(({ time }) => time.toFixed(3))).toEqual([
      "0.100",
      "0.100",
      "0.100",
    ]);
  });

  it("put the first down at the end of a press with no drag", () => {
    const trail = new StampTrail(() => null);
    const at = { x: 100, z: 100 };
    trail.work(at, EVERY, 0.1);
    trail.work(at, EVERY, 0.1);
    expect(trail.waiting(7)).toEqual([{ at, angle: 7, time: 0.2 }]);
  });
});

describe("the places of a brush", () => {
  it("have the copy of one on the axis, which can lie another way", () => {
    expect(brushPlaces({ x: 512, z: 100 }, "eastWest", 1024, 1024)).toEqual([
      { x: 512, z: 100 },
      { x: 512, z: 100, way: { turn: 0, mirror: true } },
    ]);
  });

  it("leave out what a ring takes off the map", () => {
    const all = brushPlaces({ x: 1000, z: 1000 }, "ring8", 1024, 1024);
    expect(all.length).toBeLessThan(8);
    for (const { x, z } of all)
      expect(x >= 0 && z >= 0 && x <= 1024 && z <= 1024).toBe(true);
  });
});
