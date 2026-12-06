import { describe, expect, it } from "vitest";
import type { MatchStats } from "./bindings";
import { armyBars, armyOrder, armyTiles } from "./replayArmies";

// Types: 0 commander (start unit), 1 tank, 2 mex, 3 lab, 4 wall (a building
// with an "unclassified" class), 5 jet (cheaper than the tank).
const stats: MatchStats = {
  statsVersion: 3,
  gameId: "0".repeat(32),
  loggerVersion: 1,
  recorderVersion: 1,
  framesPerSecond: 30,
  firstFrame: 0,
  lastFrame: 120,
  missing: [],
  unitTypes: {
    name: ["commander", "tank", "mex", "lab", "wall", "jet"],
    class: [
      "builder",
      "offence",
      "economy",
      "factory",
      "unclassified",
      "offence",
    ],
    metal: [1000, 100, 50, 300, 10, 80],
    energy: [0, 0, 0, 0, 0, 0],
    icon: [null, null, null, null, null, null],
    mobile: [true, true, false, false, false, true],
  },
  // why: 0 started, 1 finished, 2 lost, 3 given, 4 received
  composition: {
    frame: [0, 0, 0, 0, 10, 20, 30, 40, 50, 60, 60, 70, 80, 90],
    team: [0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0],
    type: [0, 0, 0, 0, 3, 1, 1, 1, 2, 1, 1, 1, 4, 5],
    why: [0, 1, 0, 1, 1, 0, 1, 0, 1, 3, 4, 2, 1, 0],
    built: [0, 1, 0, 1, 1, 0, 1, 0, 1, -1, 1, -1, 1, 0],
    building: [1, -1, 1, -1, 0, 1, -1, 1, 0, 0, 0, 0, 0, 1],
  },
  value: {
    step: 30,
    classes: ["offence", "economy"],
    teams: [0, 1],
    alive: {
      metal: [
        [
          [0, 100, 0, 0, 0],
          [0, 0, 50, 50, 50],
        ],
        [
          [0, 0, 100, 0, 0],
          [0, 0, 0, 0, 0],
        ],
      ],
      energy: [
        [
          [0, 0, 0, 0, 0],
          [0, 0, 0, 0, 0],
        ],
        [
          [0, 0, 0, 0, 0],
          [0, 0, 0, 0, 0],
        ],
      ],
    },
    production: {
      metal: [
        [0, 40, 60, 20, 0],
        [0, 0, 0, 0, 0],
      ],
      energy: [
        [0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0],
      ],
    },
  },
};

/** The same counts, summed the slow way straight from the composition. */
function runningSum(frame: number, team: number) {
  const c = stats.composition;
  if (!c) throw new Error("no composition");
  const out = new Map<
    number,
    { alive: number; building: number; lost: number }
  >();
  c.frame.forEach((f, r) => {
    if (f > frame || c.team[r] !== team) return;
    const was = out.get(c.type[r]) ?? { alive: 0, building: 0, lost: 0 };
    out.set(c.type[r], {
      alive: was.alive + c.built[r],
      building: was.building + c.building[r],
      lost: was.lost + (c.why[r] === 2 ? 1 : 0),
    });
  });
  return out;
}

describe("armyTiles", () => {
  it("matches a running sum of the composition at every frame", () => {
    for (let frame = 0; frame <= stats.lastFrame; frame += 5) {
      const tiles = armyTiles(stats, frame, [0, 1]);
      for (const team of [0, 1])
        expect(tiles.get(team), `team ${team} at ${frame}`).toEqual(
          runningSum(frame, team),
        );
    }
  });

  it("counts a unit being built, then finished", () => {
    expect(armyTiles(stats, 25, [0]).get(0)?.get(1)).toEqual({
      alive: 0,
      building: 1,
      lost: 0,
    });
    expect(armyTiles(stats, 45, [0]).get(0)?.get(1)).toEqual({
      alive: 1,
      building: 1,
      lost: 0,
    });
  });

  it("moves a given unit to the receiver's block on the frame it was given", () => {
    const before = armyTiles(stats, 59, [0, 1]);
    expect(before.get(0)?.get(1)?.alive).toBe(1);
    expect(before.get(1)?.get(1)).toBeUndefined();
    const at = armyTiles(stats, 60, [0, 1]);
    expect(at.get(0)?.get(1)).toEqual({ alive: 0, building: 1, lost: 0 });
    expect(at.get(1)?.get(1)).toEqual({ alive: 1, building: 0, lost: 0 });
  });

  it("counts a loss once the unit dies, and a gift as no loss", () => {
    const tiles = armyTiles(stats, 70, [0, 1]);
    expect(tiles.get(0)?.get(1)?.lost).toBe(0);
    expect(tiles.get(1)?.get(1)).toEqual({ alive: 0, building: 0, lost: 1 });
  });

  it("leaves out teams not asked for", () => {
    expect([...armyTiles(stats, 120, [1]).keys()]).toEqual([1]);
  });
});

describe("armyOrder", () => {
  it("puts the start unit, factories, economy, other buildings, then units by cost", () => {
    expect(armyOrder(stats).get(0)).toEqual([0, 3, 2, 4, 5, 1]);
    expect(armyOrder(stats).get(1)).toEqual([0, 1]);
  });

  it("puts every other class with the units that move in a file without mobile", () => {
    const old: MatchStats = {
      ...stats,
      unitTypes: stats.unitTypes && { ...stats.unitTypes, mobile: undefined },
    };
    expect(armyOrder(old).get(0)).toEqual([0, 3, 2, 4, 5, 1]);
  });
});

describe("armyBars", () => {
  it("splits value by group and adds value in production", () => {
    expect(armyBars(stats, 65, [0, 1])?.get(0)).toEqual({
      army: 0,
      economy: 50,
      other: 0,
      production: 60,
    });
    expect(armyBars(stats, 65, [0, 1])?.get(1)).toEqual({
      army: 100,
      economy: 0,
      other: 0,
      production: 0,
    });
  });

  it("is null with no value part", () => {
    expect(armyBars({ ...stats, value: undefined }, 60, [0])).toBeNull();
  });
});
