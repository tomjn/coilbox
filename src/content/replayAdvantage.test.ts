import { describe, expect, it } from "vitest";
import {
  advantageMeasures,
  advantageRows,
  keyMoments,
  sideKey,
} from "./replayAdvantage";
import {
  advantageFile,
  advantageFileWithoutIncome,
} from "./replayAdvantage.testhelper";

describe("advantageMeasures", () => {
  it("offers every measure the file has", () => {
    expect(advantageMeasures(advantageFile())).toEqual([
      "army",
      "economy",
      "metalIncome",
      "energyIncome",
    ]);
  });

  it("leaves out income when the file has none", () => {
    expect(advantageMeasures(advantageFileWithoutIncome())).toEqual([
      "army",
      "economy",
    ]);
  });

  it("offers nothing for a file before the advantage part", () => {
    const file = advantageFile();
    delete file.advantage;
    expect(advantageMeasures(file)).toEqual([]);
  });
});

describe("advantageRows", () => {
  it("puts each sample at its step from the first frame", () => {
    const rows = advantageRows(advantageFile(), "army");
    expect(rows.map((r) => r.timeSec)).toEqual([290, 295, 300, 305, 310, 315]);
    expect(rows[4][sideKey(0)]).toBeCloseTo(57.75);
    expect(rows[4][sideKey(1)]).toBeCloseTo(42.25);
  });

  it("stacks the areas to the full height at every step", () => {
    const file = advantageFile();
    for (const measure of advantageMeasures(file)) {
      const rows = advantageRows(file, measure);
      expect(rows).toHaveLength(6);
      for (const row of rows) {
        const total = (file.advantage?.sides ?? []).reduce(
          (sum, ally) => sum + row[sideKey(ally)],
          0,
        );
        expect(total).toBeCloseTo(100, 9);
      }
    }
  });

  it("has no rows for a measure the file lacks", () => {
    expect(advantageRows(advantageFileWithoutIncome(), "metalIncome")).toEqual(
      [],
    );
  });
});

describe("keyMoments", () => {
  it("lists the moments in time order with their side's teams", () => {
    expect(keyMoments(advantageFile())).toEqual([
      {
        frame: 8850,
        start: 8700,
        end: 10500,
        side: 1,
        teams: [1],
        points: 5.5,
        battle: null,
      },
      {
        frame: 9300,
        start: 8850,
        end: 10650,
        side: 0,
        teams: [0],
        points: 17.56,
        battle: 1,
      },
    ]);
  });

  it("has none for a file before the part", () => {
    const file = advantageFile();
    delete file.keyMoments;
    expect(keyMoments(file)).toEqual([]);
  });
});
