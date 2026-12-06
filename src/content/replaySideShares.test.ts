import { describe, expect, it } from "vitest";
import { perMinute, shares, sumBySide } from "./replaySideShares";

describe("shares", () => {
  it("adds each of three sides' shares to the whole", () => {
    const out = shares([100, 100, 100]);
    expect(out).toEqual([33.33, 33.33, 33.34]);
    expect(out.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 10);
  });

  it("gives a side with nothing no share", () => {
    expect(shares([0, 300, 100])).toEqual([0, 75, 25]);
  });

  it("gives every side 0 when the whole is 0", () => {
    expect(shares([0, 0, 0])).toEqual([0, 0, 0]);
  });
});

describe("sumBySide", () => {
  it("adds up each side's teams", () => {
    const sideOf = new Map([
      [0, 0],
      [1, 1],
      [2, 0],
      [3, 2],
    ]);
    const byTeam = new Map([
      [0, 10],
      [1, 5],
      [2, 20],
      [3, 1],
    ]);
    expect(sumBySide(byTeam, sideOf)).toEqual(
      new Map([
        [0, 30],
        [1, 5],
        [2, 1],
      ]),
    );
  });

  it("is null for a side with a team it cannot count", () => {
    const sideOf = new Map([
      [0, 0],
      [1, 0],
    ]);
    expect(sumBySide(new Map([[0, 10]]), sideOf).get(0)).toBeNull();
  });
});

describe("perMinute", () => {
  // A running total sampled every 30 seconds: 300 a minute, then 600.
  const samples = [
    { sec: 0, total: 0 },
    { sec: 30, total: 150 },
    { sec: 60, total: 300 },
    { sec: 90, total: 600 },
    { sec: 120, total: 900 },
  ];

  it("is 0 before the second sample", () => {
    expect(perMinute(samples, 10)).toBe(0);
    expect(perMinute([], 10)).toBe(0);
  });

  it("scales less than a minute of history up to a minute", () => {
    expect(perMinute(samples, 45)).toBe(300);
  });

  it("is the amount made over the minute before", () => {
    expect(perMinute(samples, 120)).toBe(600);
    expect(perMinute(samples, 100)).toBe(450);
  });
});
