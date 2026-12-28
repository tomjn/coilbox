import { describe, expect, it } from "vitest";

import {
  amountFor,
  extractorFootings,
  extractorsOf,
  incomeOf,
} from "./extractors";

describe("extractorsOf", () => {
  it("takes the still units that extract, the lowest first and then by name", () => {
    const units = {
      moho: { ExtractsMetal: "0.0033", name: "Moho" },
      mexb: { extractsmetal: 0.001, name: "Zinc Mine" },
      mexa: { extractsMetal: 0.001, humanName: "Alloy Mine" },
      crawler: { extractsmetal: 0.001, CanMove: 1, maxVelocity: "1.5" },
      kite: { extractsmetal: 0.001, canfly: true },
      solar: { energymake: 20 },
      off: { extractsmetal: 0 },
    };
    expect(extractorsOf(units)).toEqual([
      { id: "mexa", name: "Alloy Mine", extractsMetal: 0.001 },
      { id: "mexb", name: "Zinc Mine", extractsMetal: 0.001 },
      { id: "moho", name: "Moho", extractsMetal: 0.0033 },
    ]);
  });

  it("joins those of one name and one extractsMetal", () => {
    const units = {
      cormex: { name: "Extractor", extractsmetal: 0.001 },
      armmex: { name: "Extractor", extractsmetal: 0.001 },
      armmoho: { name: "Extractor", extractsmetal: 0.004 },
    };
    expect(extractorsOf(units).map((e) => e.id)).toEqual(["armmex", "armmoho"]);
  });

  it("names a unit from the dataset when its definition has no name", () => {
    expect(
      extractorsOf({ armmex: { extractsmetal: 0.001 } }, [
        { name: "armmex", fullName: "Metal Extractor", buildOptions: [] },
      ]).map((e) => e.name),
    ).toEqual(["Metal Extractor"]);
  });
});

describe("extractorFootings", () => {
  it("fills in what a def leaves out with the engine's own defaults", () => {
    expect(extractorFootings({ mex: { extractsMetal: "0.001" } })).toEqual([
      {
        footprint: { x: 1, z: 1 },
        limits: {
          tolerance: 0,
          floats: false,
          waterline: 0,
          minWaterDepth: -10e6,
          maxWaterDepth: 10e6,
          levelGround: true,
        },
      },
    ]);
  });

  it("reads the fields whatever their capitals, as text or as numbers", () => {
    const [{ footprint, limits }] = extractorFootings({
      mex: {
        ExtractsMetal: 0.001,
        FootprintX: "3",
        footprintz: 4,
        MaxSlope: "45",
        maxWaterDepth: "20",
        MINWATERDEPTH: 5,
        LevelGround: "0",
        movementClass: "",
      },
    });
    expect(footprint).toEqual({ x: 3, z: 4 });
    expect(limits.tolerance).toBeCloseTo(40, 6);
    expect(limits).toMatchObject({
      minWaterDepth: 5,
      maxWaterDepth: 20,
      levelGround: false,
    });
  });

  it("floats by `floater`, or else by whether there is a waterline", () => {
    const floats = (def: Record<string, unknown>) =>
      extractorFootings({ mex: { extractsmetal: 1, ...def } })[0].limits.floats;
    expect(floats({ Floater: true })).toBe(true);
    expect(floats({ waterLine: 0 })).toBe(true);
    expect(floats({ waterline: 3, floater: false })).toBe(false);
  });

  it("holds those of extractors that share a name, and each footing once", () => {
    const mex = { name: "Extractor", extractsmetal: 0.001 };
    expect(
      extractorFootings({
        a: { ...mex, maxwaterdepth: 0 },
        b: { ...mex, maxwaterdepth: 0 },
        c: { ...mex, minwaterdepth: 10 },
        solar: { footprintx: 5 },
      }),
    ).toHaveLength(2);
  });
});

describe("income", () => {
  it("is the amount at the extractor's extractsMetal, and back", () => {
    expect(incomeOf(2, 0.0025)).toBeCloseTo(5, 9);
    expect(amountFor(5, 0.0025)).toBe(2);
    expect(amountFor(2.7, 0.0033)).toBe(0.818181818);
  });
});
