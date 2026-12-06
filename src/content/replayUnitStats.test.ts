/**
 * Issue #5660. The Units tab's rows and matchups, against a cut of a real
 * Splinter Faction stats file (its unit types, kills, team unit types and
 * matchups, unchanged) and small files made by hand.
 */
import { describe, expect, it } from "vitest";
import type { MatchStats } from "./bindings";
import ALTAIR from "./fixtures/altair-crossing-unit-stats.json";
import {
  DEFAULT_UNIT_STAT_SORT,
  matchupDamageRecorded,
  nextUnitStatSort,
  sortUnitStatRows,
  unitDamageRecorded,
  unitMatchups,
  unitStatRows,
} from "./replayUnitStats";

const altair = ALTAIR as unknown as MatchStats;
const typeOf = (name: string) => altair.unitTypes?.name.indexOf(name) as number;

/** A file with two teams on two sides and a third team allied to the first. */
function handFile(): MatchStats {
  return {
    statsVersion: 8,
    gameId: "g",
    loggerVersion: 10,
    recorderVersion: 8,
    framesPerSecond: 30,
    firstFrame: 0,
    lastFrame: 9000,
    missing: [],
    unitTypes: {
      name: ["tank", "bot", "mex", "commander"],
      class: ["offence", "offence", "economy", "builder"],
      metal: [100, 50, 50, null],
      energy: [1000, 500, 500, null],
      icon: [null, null, null, null],
      mobile: [true, true, false, true],
    },
    kills: {
      frame: [100, 200, 300],
      unit: [1, 2, 3],
      type: [1, 1, 0],
      team: [1, 1, 0],
      killer: [10, 10, 20],
      killerType: [0, 0, 1],
      killerTeam: [0, 0, 1],
      metal: [50, 50, 100],
      energy: [500, 500, 1000],
    },
    teamUnitTypes: {
      team: [0, 0, 0, 1, 2],
      type: [0, 2, 3, 1, 0],
      built: [3, 2, 0, 4, 1],
      lost: [1, 0, 0, 2, 0],
      kills: [2, 0, 0, 1, 0],
      killedMetal: [100, 0, 0, 100, 0],
      killedEnergy: [1000, 0, 0, 1000, 0],
      damageDealt: [900, 0, 0, 400, 0],
      damageTaken: [400, 0, 0, 900, 0],
    },
    matchups: {
      team: [0, 1],
      type: [0, 1],
      targetTeam: [1, 0],
      targetType: [1, 0],
      damage: [900, 400],
      kills: [2, 1],
      killedMetal: [100, 100],
      killedEnergy: [1000, 1000],
    },
  };
}

describe("unitStatRows", () => {
  it("gives each row the kills of its matchup rows", () => {
    const table = altair.teamUnitTypes;
    if (!table) throw new Error("the fixture has team unit types");
    let checked = 0;
    for (let i = 0; i < table.team.length; i++) {
      const teams = new Set([table.team[i]]);
      const row = unitStatRows(altair, teams)?.find(
        (r) => r.type === table.type[i],
      );
      const lists = unitMatchups(altair, teams, table.type[i]);
      const sum = (lists?.killed ?? []).reduce((n, m) => n + m.kills, 0);
      const metal = (lists?.killed ?? []).reduce(
        (n, m) => n + m.killedMetal,
        0,
      );
      expect(row?.kills).toBe(sum);
      expect(row?.killedMetal).toBe(metal);
      if (sum > 0) checked++;
    }
    // Team 0's fedak, fedstorm, fedthud, fedmenlo and fedavalanche, and team
    // 1's fedstorm, fedthud and fedmenlo made kills.
    expect(checked).toBe(8);
  });

  it("reads a real row's figures and works out value killed for each metal", () => {
    const storm = unitStatRows(altair, new Set([0]))?.find(
      (r) => r.type === typeOf("fedstorm"),
    );
    expect(storm).toMatchObject({
      built: 45,
      lost: 30,
      kills: 79,
      killedMetal: 9347,
      damageDealt: 50029,
      damageTaken: 11351,
    });
    // 45 built at 95 metal each.
    expect(storm?.perMetal).toBeCloseTo(9347 / (45 * 95));
    // Value lost is the metal of team 0's fedstorms in the kills list.
    const kills = altair.kills;
    if (!kills) throw new Error("the fixture has kills");
    let lost = 0;
    for (let i = 0; i < kills.team.length; i++)
      if (kills.team[i] === 0 && kills.type[i] === typeOf("fedstorm"))
        lost += kills.metal[i];
    expect(storm?.lostMetal).toBe(lost);
    expect(lost).toBeGreaterThan(0);
  });

  it("shows zeros for a type that was built and did nothing", () => {
    const fission = unitStatRows(altair, new Set([0]))?.find(
      (r) => r.type === typeOf("fissionpowerplant"),
    );
    expect(fission).toEqual({
      type: typeOf("fissionpowerplant"),
      built: 9,
      lost: 0,
      kills: 0,
      killedMetal: 0,
      lostMetal: 0,
      damageDealt: 0,
      damageTaken: 0,
      perMetal: 0,
    });
  });

  it("keeps a type the team had without building it, with no figure for each metal", () => {
    const phalanx = unitStatRows(altair, new Set([0]))?.find(
      (r) => r.type === typeOf("fedphalanx"),
    );
    expect(phalanx?.built).toBe(0);
    expect(phalanx?.lost).toBe(1);
    expect(phalanx?.perMetal).toBeNull();
  });

  it("has no figure for each metal for a type that costs no metal", () => {
    const commander = unitStatRows(handFile(), new Set([0]))?.find(
      (r) => r.type === 3,
    );
    expect(commander?.perMetal).toBeNull();
  });

  it("adds up a whole side's teams by type", () => {
    const rows = unitStatRows(handFile(), new Set([0, 2])) ?? [];
    expect(rows.map((r) => r.type)).toEqual([0, 2, 3]);
    const tank = rows[0];
    expect(tank.built).toBe(4);
    expect(tank.kills).toBe(2);
    expect(tank.lostMetal).toBe(100);
    expect(tank.perMetal).toBeCloseTo(100 / 400);
  });

  it("is null for a file with no team unit types", () => {
    const file = handFile();
    delete file.teamUnitTypes;
    expect(unitStatRows(file, new Set([0]))).toBeNull();
  });
});

describe("unitMatchups", () => {
  it("lists what a type killed and what killed it, most value first", () => {
    const lists = unitMatchups(altair, new Set([0]), typeOf("fedstorm"));
    expect(lists?.killed.length).toBeGreaterThan(1);
    const values = lists?.killed.map((m) => m.killedMetal) ?? [];
    expect(values).toEqual([...values].sort((a, b) => b - a));
    expect(lists?.killed.every((m) => m.damage !== null)).toBe(true);
    expect(lists?.killedBy.length).toBeGreaterThan(0);
  });

  it("has no damage when the file names matchups.damage as missing", () => {
    const file = handFile();
    delete file.matchups?.damage;
    file.missing = ["matchups.damage"];
    expect(matchupDamageRecorded(file)).toBe(false);
    const lists = unitMatchups(file, new Set([0]), 0);
    expect(lists?.killed).toEqual([
      { type: 1, kills: 2, killedMetal: 100, damage: null },
    ]);
    expect(lists?.killedBy).toEqual([
      { type: 1, kills: 1, killedMetal: 100, damage: null },
    ]);
  });

  it("is null for a file with no matchups", () => {
    const file = handFile();
    delete file.matchups;
    expect(unitMatchups(file, new Set([0]), 0)).toBeNull();
  });
});

describe("damage by unit type", () => {
  it("counts as recorded from logger version 5", () => {
    expect(unitDamageRecorded({ ...handFile(), loggerVersion: 4 })).toBe(false);
    expect(unitDamageRecorded({ ...handFile(), loggerVersion: 5 })).toBe(true);
  });
});

describe("sorting", () => {
  const rows = unitStatRows(handFile(), new Set([0])) ?? [];
  const name = (type: number) => ["tank", "bot", "mex", "commander"][type];

  it("puts most value killed first by default, then names A to Z", () => {
    const sorted = sortUnitStatRows(rows, DEFAULT_UNIT_STAT_SORT, name);
    expect(sorted.map((r) => name(r.type))).toEqual([
      "tank",
      "commander",
      "mex",
    ]);
  });

  it("puts a row with no figure last whichever way it runs", () => {
    for (const dir of ["asc", "desc"] as const) {
      const sorted = sortUnitStatRows(rows, { column: "perMetal", dir }, name);
      expect(name(sorted[sorted.length - 1].type)).toBe("commander");
    }
  });

  it("starts a new column most first and names A to Z, and turns round on a second press", () => {
    expect(nextUnitStatSort(DEFAULT_UNIT_STAT_SORT, "built")).toEqual({
      column: "built",
      dir: "desc",
    });
    expect(nextUnitStatSort(DEFAULT_UNIT_STAT_SORT, "name")).toEqual({
      column: "name",
      dir: "asc",
    });
    expect(nextUnitStatSort({ column: "built", dir: "desc" }, "built")).toEqual(
      { column: "built", dir: "asc" },
    );
  });
});
