import { describe, expect, it } from "vitest";
import type { MatchStats } from "./bindings";
import { economyFigures, economyStretches } from "./replayEconomy";
import { altairEconomyFile, barEconomyFile } from "./replayEconomy.testhelper";

/** Each team's stretches of one kind in the file, added up. */
function stretchSum(
  stats: MatchStats,
  team: number,
  kind: number,
  what: "frames" | "amount",
): number {
  const s = stats.economy?.stretches;
  if (!s) throw new Error("no economy part");
  let sum = 0;
  s.team.forEach((t, i) => {
    if (t !== team || s.kind[i] !== kind) return;
    sum += what === "frames" ? s.end[i] - s.start[i] : (s.amount[i] ?? 0);
  });
  return sum;
}

describe("economyFigures", () => {
  it.each([
    ["Splinter Faction", altairEconomyFile],
    ["Beyond All Reason", barEconomyFile],
  ])(
    "gives totals equal to the sums of the stretches in %s's file",
    (_, file) => {
      const stats = file();
      const figures = economyFigures(stats);
      expect(figures).not.toBeNull();
      for (const f of figures ?? []) {
        expect(f.stalled).toEqual({
          metal: stretchSum(stats, f.team, 0, "frames"),
          energy: stretchSum(stats, f.team, 1, "frames"),
        });
        expect(f.lost).toEqual({
          metal: stretchSum(stats, f.team, 2, "amount"),
          energy: stretchSum(stats, f.team, 3, "amount"),
        });
        expect(f.idleFactory?.frames).toBe(
          stretchSum(stats, f.team, 4, "frames"),
        );
      }
    },
  );

  it("reads the Altair Crossing match's figures", () => {
    const [first, second] = economyFigures(altairEconomyFile()) ?? [];
    // 131 seconds of energy stall at 30 frames a second.
    expect(first.stalled).toEqual({ metal: 0, energy: 3948 });
    expect(first.lost).toEqual({ metal: 10059, energy: 42564 });
    expect(first.idleFactory).toEqual({ frames: 0, share: 0 });
    expect(first.idleBuilders).toBeCloseTo(89400 / 184500);
    expect(second.stalled).toEqual({ metal: 0, energy: 300 });
  });

  it("gives idle factory time as a share of factory time", () => {
    const [team] = economyFigures(barEconomyFile()) ?? [];
    expect(team.team).toBe(1);
    expect(team.idleFactory).toEqual({
      frames: 58732,
      share: 58732 / 216715,
    });
  });

  it("has no resource figures where the file names them missing", () => {
    const stats = altairEconomyFile();
    if (!stats.economy) throw new Error("no economy part");
    delete stats.economy.stallFrames;
    delete stats.economy.excess;
    delete stats.economy.excessFrames;
    stats.missing = [
      "economy.stallFrames",
      "economy.excess",
      "economy.excessFrames",
    ];
    const [first] = economyFigures(stats) ?? [];
    expect(first.stalled).toBeNull();
    expect(first.lost).toBeNull();
    expect(first.idleFactory).not.toBeNull();
    expect(first.idleBuilders).not.toBeNull();
  });

  it("has no idle factory or builder share for a team that had none", () => {
    const stats = altairEconomyFile();
    if (!stats.economy) throw new Error("no economy part");
    stats.economy.factoryFrames = [0, 0];
    stats.economy.idleFactoryFrames = [0, 0];
    stats.economy.builderFrames = [0, 0];
    stats.economy.idleBuilderFrames = [0, 0];
    const [first] = economyFigures(stats) ?? [];
    expect(first.idleFactory).toBeNull();
    expect(first.idleBuilders).toBeNull();
  });

  it("is null for a file with no economy part", () => {
    const stats = altairEconomyFile();
    delete stats.economy;
    expect(economyFigures(stats)).toBeNull();
  });
});

describe("economyStretches", () => {
  it("gives a player's stalls by start and leaves out losses to full storage", () => {
    const stretches = economyStretches(altairEconomyFile(), new Set([0]));
    expect(stretches).toEqual([
      { kind: "energy", team: 0, start: 10620, end: 11040 },
      { kind: "energy", team: 0, start: 12090, end: 12300 },
      { kind: "energy", team: 0, start: 12930, end: 14610 },
      { kind: "energy", team: 0, start: 15480, end: 17118 },
    ]);
  });

  it("gives a whole side's stretches together", () => {
    const stretches = economyStretches(altairEconomyFile(), new Set([0, 1]));
    expect(stretches).toHaveLength(7);
    expect(new Set(stretches.map((s) => s.team))).toEqual(new Set([0, 1]));
    const starts = stretches.map((s) => s.start);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
  });

  it("gives idle factories, one for each factory", () => {
    const stretches = economyStretches(barEconomyFile(), new Set([1]));
    expect(stretches.filter((s) => s.kind === "factory")).toHaveLength(20);
    expect(stretches.filter((s) => s.kind === "energy")).toEqual([
      { kind: "energy", team: 1, start: 8490, end: 8520 },
    ]);
  });
});
