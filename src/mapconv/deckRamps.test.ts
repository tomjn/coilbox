import { describe, expect, test } from "vitest";
import type { DeckRamp } from "./deckRamps";
import { type DecksJob, decks } from "./decks";
import { NO_PAINT } from "./groundPaint";
import { layLandforms, rampAngle } from "./landforms";
import type { MapPoint, Ramp } from "./mapDoc";
import {
  areas,
  type Heights,
  heightsOf,
  maxSlopeValue,
  slopeMap,
} from "./playability";
import { layChanges, STEP } from "./strokeHeights";

const LOW = -300;
const HIGH = 700;
const SIDE = 257;
const SPAN = (SIDE - 1) * STEP;
/** The steepest that a class with a `maxSlope` of 15 climbs, in the engine's degrees. */
const LIMIT = maxSlopeValue(15);

const mapOf = (heightAt: (x: number, z: number) => number) => {
  const words = new Uint16Array(SIDE * SIDE);
  for (let at = 0; at < words.length; at++) {
    const own = heightAt((at % SIDE) * STEP, Math.floor(at / SIDE) * STEP);
    words[at] = Math.round(((own - LOW) / (HIGH - LOW)) * 65535);
  }
  return heightsOf({ words, width: SIDE, height: SIDE }, LOW, HIGH);
};
const hill = (x: number, z: number, radius: number, high: number) => {
  return (atX: number, atZ: number) => {
    const away = ((atX - x) ** 2 + (atZ - z) ** 2) / radius ** 2;
    return away < 1 ? high * (1 - away) ** 2 : 0;
  };
};
const jobOf = (heights: Heights, more: Partial<DecksJob> = {}): DecksJob => ({
  ...{ heights, tiles: null, symmetry: "none", places: [], landforms: [] },
  ...{ step: 116, angle: 57, addRamps: true, climb: 22 },
  materials: {
    ...{ cover: "metal", rulesOff: new Map(), floorIsPainted: false },
    ...{ patches: [], landforms: NO_PAINT, paint: NO_PAINT },
  },
  ...more,
});
const asLandform = (ramp: DeckRamp, n: number): Ramp => ({
  ...{ id: `${n}`, kind: "ramp", ...ramp, side: 0, runIn: 0, runOut: 0 },
});
/** The ground with the decks and the ramps. */
function built(map: Heights, more: Partial<DecksJob> = {}) {
  const result = decks(jobOf(map, more));
  const words = layChanges(map.words, result.moves, LOW, HIGH);
  const bare = heightsOf({ ...map, words }, LOW, HIGH);
  const landforms = result.ramps.map(asLandform);
  const own = words.slice();
  layLandforms(own, bare, { low: LOW, high: HIGH }, landforms);
  const ground = heightsOf({ ...map, words: own }, LOW, HIGH);
  return { ...result, bare, landforms, ground };
}
/** Whether a unit can drive from one place to another. */
function drives(ground: Heights, from: MapPoint, to: MapPoint) {
  const { slope, cellsX, cellsZ } = slopeMap(ground);
  const free = Uint8Array.from(slope, (own) => (own <= LIMIT ? 1 : 0));
  const { labels } = areas(free, cellsX, cellsZ);
  const at = ({ x, z }: MapPoint) =>
    labels[Math.floor(z / 16) * cellsX + Math.floor(x / 16)];
  return at(from) >= 0 && at(from) === at(to);
}

/** One wide hill of three steps. */
const HILL = mapOf((x, z) => 60 + hill(1024, 1024, 900, 420)(x, z));
const TOP = { x: 1024, z: 1024 };
const FOOT = { x: 100, z: 100 };

describe("ramps between decks", () => {
  test("a unit drives up to the highest deck, and not without them", () => {
    const { bare, ground, cutOff, ramps } = built(HILL);
    expect(ramps.length).toBeGreaterThan(0);
    expect(cutOff).toBe(0);
    expect(drives(bare, FOOT, TOP)).toBe(false);
    expect(drives(ground, FOOT, TOP)).toBe(true);
    const without = decks(jobOf(HILL, { addRamps: false }));
    expect(without.ramps).toEqual([]);
    expect(without.cutOff).toBeGreaterThan(0);
  });

  test("they are wide, straight up a wall and no steeper than asked", () => {
    for (const climb of [22, 14]) {
      const { ramps, cutOff } = built(HILL, { climb });
      expect(cutOff).toBe(0);
      for (const ramp of ramps) {
        expect(ramp.width).toBeGreaterThanOrEqual(160);
        expect(rampAngle(ramp)).toBeLessThanOrEqual(climb);
        expect(rampAngle(ramp)).toBeGreaterThan(climb - 2);
        const { from, to } = ramp;
        const [far, side] = [Math.abs(to.x - from.x), Math.abs(to.z - from.z)];
        expect(Math.min(far, side, Math.abs(far - side))).toBeLessThan(0.01);
      }
    }
  });

  test("a start and a metal spot stay free of them", () => {
    const { ramps } = built(HILL);
    const [{ from, to }] = ramps;
    const place = { x: (from.x + to.x) / 2, z: (from.z + to.z) / 2 };
    const next = built(HILL, { places: [place] });
    expect(next.cutOff).toBe(0);
    for (const one of next.ramps) {
      const [dx, dz] = [one.to.x - one.from.x, one.to.z - one.from.z];
      const share =
        ((place.x - one.from.x) * dx + (place.z - one.from.z) * dz) /
        (dx ** 2 + dz ** 2);
      const near = Math.min(1, Math.max(0, share));
      const away = Math.hypot(
        place.x - one.from.x - near * dx,
        place.z - one.from.z - near * dz,
      );
      expect(away).toBeGreaterThan(one.width / 2 + 48);
    }
  });

  test("the copies of each fit too", () => {
    const map = mapOf((x, z) => {
      const own = hill(500, 1000, 480, 330);
      return 60 + own(x, z) + own(SPAN - x, z);
    });
    const { ramps, bare, cutOff } = built(map, { symmetry: "eastWest" });
    expect(cutOff).toBe(0);
    expect(ramps.length).toBeGreaterThan(0);
    const turn = <T extends MapPoint>(end: T) => ({ ...end, x: SPAN - end.x });
    const all = ramps.flatMap((ramp) => [
      ramp,
      { ...ramp, from: turn(ramp.from), to: turn(ramp.to) },
    ]);
    const words = bare.words.slice();
    const range = { low: LOW, high: HIGH };
    layLandforms(words, bare, range, all.map(asLandform));
    const ground = heightsOf({ ...bare, words }, LOW, HIGH);
    expect(drives(ground, FOOT, { x: 500, z: 1000 })).toBe(true);
    expect(drives(ground, FOOT, { x: SPAN - 500, z: 1000 })).toBe(true);
  });

  test("doing it again adds none", () => {
    const { bare, landforms } = built(HILL);
    const again = decks(jobOf(bare, { landforms }));
    expect(again.ramps).toEqual([]);
    expect(again).toMatchObject({ cutOff: 0, rampsOff: 0 });
  });

  test("a wall that is slanted all round gets one too", () => {
    // A hill that is a diamond.
    const map = mapOf((x, z) => {
      const away = Math.abs(x - 1024) + Math.abs(z - 1024);
      return away < 760 ? 176 : 60;
    });
    const { cutOff, ground } = built(map);
    expect(cutOff).toBe(0);
    expect(drives(ground, FOOT, TOP)).toBe(true);
  });

  test("a deck with no room for a ramp is counted", () => {
    // Water runs round it, too narrow for the foot of a ramp.
    const map = mapOf((x, z) => {
      const away = Math.max(Math.abs(x - 1024), Math.abs(z - 1024));
      return away < 320 ? 640 : away < 832 ? -120 : 60;
    });
    const { ramps, cutOff } = built(map);
    expect(ramps).toEqual([]);
    expect(cutOff).toBe(1);
  });
});
