import { describe, expect, it } from "vitest";
import { deathOf, type KillList, killsBy } from "./replayUnitKills";

/** A kill list from rows of victim, killer, frame and metal. */
function list(rows: [number, number | null, number, number][]): KillList {
  return {
    unit: rows.map((r) => r[0]),
    killer: rows.map((r) => r[1]),
    frame: rows.map((r) => r[2]),
    metal: rows.map((r) => r[3]),
    type: rows.map(() => 0),
    team: rows.map(() => 1),
    killerType: rows.map((r) => (r[1] === null ? null : 0)),
    killerTeam: rows.map((r) => (r[1] === null ? null : 0)),
    energy: rows.map(() => 0),
  };
}

describe("killsBy", () => {
  it("counts only the kills at or before the frame", () => {
    const kills = list([
      [20, 7, 100, 50],
      [21, 7, 200, 60],
      [22, 7, 300, 70],
    ]);
    const life = { engineId: 7, first: 0, last: 1000 };
    expect(killsBy(kills, life, 99)).toEqual({ count: 0, metal: 0 });
    expect(killsBy(kills, life, 200)).toEqual({ count: 2, metal: 110 });
    expect(killsBy(kills, life, 1000)).toEqual({ count: 3, metal: 180 });
  });

  it("gives two units that had the same engine id at different times their own kills", () => {
    const kills = list([
      // Unit 7 kills two, then dies at 150.
      [20, 7, 100, 50],
      [21, 7, 140, 60],
      [7, 30, 150, 10],
      // A new unit gets id 7 at 400 and kills one.
      [22, 7, 500, 70],
    ]);
    const before = { engineId: 7, first: 0, last: 150 };
    const after = { engineId: 7, first: 400, last: 1000 };
    expect(killsBy(kills, before, 1000)).toEqual({ count: 2, metal: 110 });
    expect(killsBy(kills, after, 1000)).toEqual({ count: 1, metal: 70 });
    expect(killsBy(kills, after, 450)).toEqual({ count: 0, metal: 0 });
  });
});

describe("deathOf", () => {
  const kills = list([
    [7, 30, 150, 10],
    [7, null, 900, 10],
  ]);

  it("finds the unit's own death and not an earlier holder's", () => {
    expect(deathOf(kills, { engineId: 7, first: 0, last: 150 }, 2000)).toBe(0);
    expect(deathOf(kills, { engineId: 7, first: 400, last: 900 }, 2000)).toBe(
      1,
    );
  });

  it("has none for a unit alive at the end of the match", () => {
    expect(deathOf(kills, { engineId: 7, first: 400, last: 2000 }, 2000)).toBe(
      -1,
    );
  });
});
