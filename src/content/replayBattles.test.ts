import { describe, expect, it } from "vitest";
import {
  battleAt,
  battleSpans,
  listBattles,
  NO_SIDE,
  zoomToBox,
} from "./replayBattles";
import { battlesFile } from "./replayBattles.testhelper";

const SIDES = new Map([
  [0, 0],
  [1, 1],
]);

describe("listBattles", () => {
  it("lists each battle in time order with its sides' losses", () => {
    const [first, second] = listBattles(battlesFile(), SIDES);
    expect(first.start).toBe(4500);
    expect(first.end).toBe(7199);
    expect(first.wreckMetal).toBe(12);
    expect(first.sides.map((s) => [s.side, s.lost, s.lostMetal])).toEqual([
      [0, 13, 1254],
      [1, 10, 906],
    ]);
    expect(second.start).toBe(8100);
  });

  it("says the side that lost less metal lost less", () => {
    const [first, second] = listBattles(battlesFile(), SIDES);
    expect(first.least).toBe(1);
    expect(second.least).toBe(0);
  });

  it("puts a team on no side last, with nothing there, and leaves it out of who lost less", () => {
    const second = listBattles(battlesFile(), SIDES)[1];
    const loose = second.sides[second.sides.length - 1];
    expect(loose.side).toBe(NO_SIDE);
    expect(loose.present).toBe(0);
    expect(loose.types).toEqual([]);
    expect(second.least).toBe(0);
  });

  it("has no winner when the sides lost the same", () => {
    const file = battlesFile();
    file.battles?.teams.lostMetal.splice(0, 2, 500, 500);
    expect(listBattles(file, SIDES)[0].least).toBeNull();
  });

  it("orders unit types by most brought, then most lost", () => {
    const first = listBattles(battlesFile(), SIDES)[0];
    expect(first.sides[0].types).toEqual([
      { type: 2, present: 4, lost: 3 },
      { type: 1, present: 3, lost: 3 },
    ]);
    expect(first.sides[1].types.map((t) => t.type)).toEqual([1, 0]);
  });

  it("has no battles for a file from before they were found", () => {
    const file = battlesFile();
    delete file.battles;
    expect(listBattles(file, SIDES)).toEqual([]);
    expect(battleSpans(file)).toEqual([]);
  });

  it("keeps a missing wreck value missing", () => {
    const file = battlesFile();
    if (file.battles) file.battles.wreckMetal = [null, null];
    expect(listBattles(file, SIDES)[0].wreckMetal).toBeNull();
  });
});

describe("battleSpans", () => {
  it("widens each area by the rules' margin", () => {
    const [first] = battleSpans(battlesFile());
    expect(first.box).toEqual({
      minX: 1600,
      minZ: 1904,
      maxX: 2288,
      maxZ: 2400,
    });
    expect(first.area).toEqual({
      minX: 1344,
      minZ: 1648,
      maxX: 2544,
      maxZ: 2656,
    });
  });
});

describe("battleAt", () => {
  const spans = battleSpans(battlesFile());

  it("finds the battle a frame is inside, ends included", () => {
    expect(battleAt(spans, 4499)).toBeNull();
    expect(battleAt(spans, 4500)).toBe(0);
    expect(battleAt(spans, 7199)).toBe(0);
    expect(battleAt(spans, 7200)).toBeNull();
    expect(battleAt(spans, 9000)).toBe(1);
  });

  it("takes the one that started last where two overlap", () => {
    const long = [
      { ...spans[0], index: 0, start: 0, end: 20000 },
      { ...spans[1], index: 1 },
    ];
    expect(battleAt(long, 100)).toBe(0);
    expect(battleAt(long, 9000)).toBe(1);
  });
});

describe("zoomToBox", () => {
  it("shows the box whole and centred", () => {
    const view = zoomToBox(
      { minX: 1024, minZ: 1024, maxX: 2048, maxZ: 2048 },
      8192,
      8192,
    );
    expect(view.zoom).toBe(8);
    expect(view.x).toBeCloseTo(0.125);
    expect(view.y).toBeCloseTo(0.125);
  });

  it("is held inside the map at its edge", () => {
    const view = zoomToBox(
      { minX: -100, minZ: -100, maxX: 500, maxZ: 500 },
      8192,
      8192,
    );
    expect(view.x).toBe(0);
    expect(view.y).toBe(0);
  });

  it("shows the whole map for a box as big as it", () => {
    expect(
      zoomToBox({ minX: 0, minZ: 0, maxX: 8192, maxZ: 4096 }, 8192, 4096),
    ).toEqual({ zoom: 1, x: 0, y: 0, aspect: 1 });
  });
});
