import { describe, expect, it } from "vitest";
import fixture from "../../shared/ring-places.json";
import { type KeepRule, keptBy, sourceBy } from "./mirrorPlaced";
import { insideOf } from "./ringSlices";
import { shareOf } from "./sculptedEdits";
import { ringOf } from "./symmetry";

const CASES = fixture.map((one) => {
  const { width, height, sides, slice } = one;
  const rule: KeepRule = {
    ...{ symmetry: ringOf(sides), slice },
    ...{ worldWidth: width, worldHeight: height },
  };
  return { ...one, rule };
});

// `mirror.rs` reads the same file.
describe("the places of a ring", () => {
  it("come from the kept slice, or from nowhere", () => {
    for (const { rule, place, source } of CASES) {
      const found = sourceBy(rule)(place);
      const hint = JSON.stringify({ rule, place });
      expect(found === null, hint).toBe(source === null);
      if (!found || !source) continue;
      expect(found.x, hint).toBeCloseTo(source.x, 6);
      expect(found.z, hint).toBeCloseTo(source.z, 6);
      if (source.x === place.x && source.z === place.z)
        expect(keptBy(rule)(place), hint).toBe(true);
    }
  });

  it("have a share of a blended join by how far they are from the slice", () => {
    const blended = CASES.filter(({ blend }) => blend !== undefined);
    expect(blended.length).toBeGreaterThan(20);
    for (const {
      width,
      height,
      place,
      weight,
      blend = 0,
      ...ring
    } of blended) {
      const far = insideOf(ring)(place.x - width / 2, place.z - height / 2);
      expect(shareOf(far, blend), JSON.stringify({ ring, place })).toBeCloseTo(
        weight ?? Number.NaN,
        9,
      );
    }
  });
});
