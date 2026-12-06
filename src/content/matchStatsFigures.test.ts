import { describe, expect, it } from "vitest";
import type { MatchStats } from "./bindings";
import { figuresAt, shadeColour, shades } from "./matchStatsFigures";

// Two teams and Gaia, two seconds of samples at 30 frames.
const stats: MatchStats = {
  statsVersion: 3,
  gameId: "0".repeat(32),
  loggerVersion: 1,
  recorderVersion: 1,
  framesPerSecond: 30,
  firstFrame: 0,
  lastFrame: 60,
  missing: [],
  unitTypes: {
    name: ["tank", "mex", "lab"],
    class: ["offence", "economy", "factory"],
    metal: [100, 50, 300],
    energy: [0, 0, 0],
    icon: [null, null, null],
    mobile: [true, false, false],
  },
  composition: {
    frame: [0, 0, 5, 10, 31, 40, 45, 59],
    team: [0, 0, 1, 0, 1, 0, 0, 1],
    type: [2, 2, 1, 0, 1, 0, 0, 0],
    why: [0, 1, 1, 1, 1, 2, 1, 1],
    built: [0, 1, 1, 1, 1, -1, 1, 1],
    building: [1, -1, 0, 0, 0, 0, 0, 0],
  },
  value: {
    step: 30,
    classes: ["offence", "economy", "factory"],
    teams: [0, 1],
    alive: {
      metal: [
        [
          [100, 0, 100],
          [0, 0, 0],
          [300, 300, 300],
        ],
        [
          [0, 0, 100],
          [50, 100, 100],
          [0, 0, 0],
        ],
      ],
      energy: [
        [
          [0, 0, 0],
          [0, 0, 0],
          [0, 0, 0],
        ],
        [
          [0, 0, 0],
          [0, 0, 0],
          [0, 0, 0],
        ],
      ],
    },
    production: { metal: [[], []], energy: [[], []] },
  },
  kills: {
    frame: [40, 50, 55],
    unit: [7, 8, 9],
    type: [0, 1, 0],
    team: [0, 1, 1],
    killer: [12, 13, null],
    killerType: [1, 0, null],
    killerTeam: [1, 0, null],
    metal: [100, 50, 40],
    energy: [0, 0, 0],
  },
};

/** The same figures, summed the slow way straight from the file's lists. */
function runningSum(frame: number, team: number) {
  const c = stats.composition;
  const k = stats.kills;
  const v = stats.value;
  if (!c || !k || !v) throw new Error("fixture lacks a part");
  const rows = (n: number, at: (i: number) => boolean) =>
    Array.from({ length: n }, (_, i) => i).filter(at);
  const units = rows(
    c.frame.length,
    (i) => c.frame[i] <= frame && c.team[i] === team,
  )
    .map((i) => c.built[i])
    .reduce((a, b) => a + b, 0);
  const lost = rows(
    k.frame.length,
    (i) => k.frame[i] <= frame && k.team[i] === team,
  );
  const killed = rows(
    k.frame.length,
    (i) =>
      k.frame[i] <= frame && k.killerTeam[i] === team && k.team[i] !== team,
  );
  const sample = Math.min(2, Math.floor(frame / v.step));
  const t = v.teams.indexOf(team);
  const worth = (c: number) => v.alive.metal[t][c][sample];
  return {
    total: worth(0) + worth(1) + worth(2),
    army: worth(0),
    economy: worth(1),
    other: worth(2),
    units,
    lost: lost.length,
    valueLost: lost.map((i) => k.metal[i]).reduce((a, b) => a + b, 0),
    killed: killed.length,
    valueKilled: killed.map((i) => k.metal[i]).reduce((a, b) => a + b, 0),
  };
}

describe("figuresAt", () => {
  it("equals a running sum of the file's lists at every frame", () => {
    for (let frame = 0; frame <= stats.lastFrame; frame++) {
      const at = figuresAt(stats, frame, [0, 1]);
      expect(at.get(0)).toEqual(runningSum(frame, 0));
      expect(at.get(1)).toEqual(runningSum(frame, 1));
    }
  });

  it("gives the figures at a chosen frame", () => {
    expect(figuresAt(stats, 50, [0, 1]).get(0)).toEqual({
      total: 300,
      army: 0,
      economy: 0,
      other: 300,
      units: 2,
      lost: 1,
      valueLost: 100,
      killed: 1,
      valueKilled: 50,
    });
  });

  it("counts a kill with no killer as a loss only", () => {
    const at = figuresAt(stats, 60, [0, 1]);
    expect(at.get(1)?.lost).toBe(2);
    expect(at.get(0)?.killed).toBe(1);
  });

  it("has zeros for a team the file never mentions", () => {
    expect(figuresAt(stats, 60, [5]).get(5)?.units).toBe(0);
  });

  it("has no loss or kill figures for a version 1 file", () => {
    const old = { ...stats, statsVersion: 1, kills: undefined };
    const row = figuresAt(old, 60, [0]).get(0);
    expect(row?.lost).toBeNull();
    expect(row?.valueKilled).toBeNull();
    expect(row?.units).toBe(2);
  });
});

describe("shades", () => {
  it("is 1 for the best and 0 for the worst", () => {
    expect(shades([10, 20, 30], false)).toEqual([0, 0.5, 1]);
  });

  it("turns over where fewer is better", () => {
    expect(shades([10, 20, 30], true)).toEqual([1, 0.5, 0]);
  });

  it("shades nothing when every value is the same, or unknown", () => {
    expect(shades([4, 4], false)).toEqual([0, 0]);
    expect(shades([null, 3, undefined], false)).toEqual([0, 0, 0]);
  });

  it("gives no colour to the worst", () => {
    expect(shadeColour(0)).toBeUndefined();
    expect(shadeColour(1)).toBe("rgb(16 185 129 / 0.35)");
  });
});
