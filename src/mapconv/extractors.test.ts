import { describe, expect, it } from "vitest";

import { amountFor, extractorsOf, incomeOf, incomeText } from "./extractors";

describe("extractorsOf", () => {
  it("takes the still units that extract, the lowest first and then by name", () => {
    const units = {
      moho: { ExtractsMetal: "0.0033", name: "Moho" },
      mexb: { extractsmetal: 0.001, name: "Zinc Mine" },
      mexa: { extractsMetal: 0.001, humanName: "Alloy Mine" },
      crawler: { extractsmetal: 0.001, movementClass: "TANK2" },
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

describe("income", () => {
  it("is the amount at the extractor's extractsMetal, and back", () => {
    expect(incomeOf(2, 0.0025)).toBeCloseTo(5, 9);
    expect(amountFor(5, 0.0025)).toBe(2);
    expect(amountFor(2.7, 0.0033)).toBe(0.818181818);
  });

  it("has two decimals, or two digits under 1", () => {
    expect([5, 2.699999, 0.5, 0.0025490196, 0].map(incomeText)).toEqual([
      "5",
      "2.7",
      "0.5",
      "0.0025",
      "0",
    ]);
  });
});
