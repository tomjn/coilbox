import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { MatchStats } from "./bindings";
import { peakOf, type ValueRow, valueRows } from "./matchStatsValue";

/**
 * A real stored analysis: the 45 minute Beyond All Reason benchmark. `stats` is
 * its version 8 stats file, cut down to the parts read here. `before` is what
 * the old chart module, which added the analysis's events up in TypeScript,
 * gave for it each 16 seconds, kept before that module was deleted (#5646).
 */
const FIXTURE: {
  stats: MatchStats;
  before: {
    periodSec: number;
    endSec: number;
    awards: unknown;
    rows: Record<string, ValueRow[]>;
  };
} = JSON.parse(
  gunzipSync(
    readFileSync(
      new URL(
        "./fixtures/bar-benchmark-awards-and-value.json.gz",
        import.meta.url,
      ),
    ),
  ).toString(),
);

/** Team 0 has a 100 metal tank from frame 30 and a 50 metal mex from frame
 *  60. Team 1 has a 10 metal radar throughout. Samples run every 30 frames
 *  from frame 30. */
const stats = {
  framesPerSecond: 30,
  firstFrame: 30,
  value: {
    step: 30,
    classes: ["economy", "offence", "intelligence"],
    teams: [0, 1],
    alive: {
      metal: [
        [
          [0, 50, 50, 50],
          [100, 100, 100, 0],
          [0, 0, 0, 0],
        ],
        [
          [0, 0, 0, 0],
          [0, 0, 0, 0],
          [10, 10, 10, 10],
        ],
      ],
      energy: [
        [
          [0, 5, 5, 5],
          [1, 1, 1, 0],
          [0, 0, 0, 0],
        ],
        [
          [0, 0, 0, 0],
          [0, 0, 0, 0],
          [2, 2, 2, 2],
        ],
      ],
    },
    production: { metal: [], energy: [] },
  },
} as unknown as MatchStats;

const row = (timeSec: number, over: Partial<ValueRow> = {}): ValueRow => ({
  timeSec,
  economy: 0,
  defence: 0,
  offence: 0,
  other: 0,
  unclassified: 0,
  ...over,
});

describe("the rows of a chart", () => {
  it("fall on the period from zero, each the sample at or before its time", () => {
    expect(valueRows(stats, [0], "metal", 2, 6)).toEqual([
      // Before the file's first sample nothing was alive.
      row(0),
      row(2, { economy: 50, offence: 100 }),
      row(4, { economy: 50 }),
      row(6, { economy: 50 }),
    ]);
  });

  it("add a line's teams together and put each class in its kind", () => {
    expect(valueRows(stats, [0, 1], "energy", 1, 2)).toEqual([
      row(0),
      row(1, { offence: 1, other: 2 }),
      row(2, { economy: 5, offence: 1, other: 2 }),
    ]);
  });

  it("are zero for a team the file never mentions", () => {
    expect(valueRows(stats, [7], "metal", 1, 1)).toEqual([row(0), row(1)]);
  });

  it("are none without a period or a value part", () => {
    expect(valueRows(stats, [0], "metal", 0, 6)).toEqual([]);
    expect(
      valueRows({ ...stats, value: undefined }, [0], "metal", 1, 6),
    ).toEqual([]);
  });

  it("give the tallest stack, for a scale every panel shares", () => {
    expect(peakOf(valueRows(stats, [0, 1], "metal", 1, 3))).toBe(160);
  });
});

describe("a real stored analysis", () => {
  it("gives the rows the old module gave for every team and resource", () => {
    const { periodSec, endSec, rows } = FIXTURE.before;
    expect(Object.keys(rows)).toHaveLength(4);
    for (const [key, expected] of Object.entries(rows)) {
      const [team, resource] = key.split(":");
      expect(
        valueRows(
          FIXTURE.stats,
          [Number(team)],
          resource as "metal" | "energy",
          periodSec,
          endSec,
        ),
        key,
      ).toEqual(expected);
    }
  });
});
