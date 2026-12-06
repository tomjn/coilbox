import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { MatchStats } from "./bindings";
import { type Award, awardsOf, pickAwards } from "./matchStatsAwards";

/** The real stored analysis `matchStatsValue.test.ts` describes. `before` holds
 *  the awards the old TypeScript module worked out from its events. */
const FIXTURE: { stats: MatchStats; before: { awards: Award[] } } = JSON.parse(
  gunzipSync(
    readFileSync(
      new URL(
        "./fixtures/bar-benchmark-awards-and-value.json.gz",
        import.meta.url,
      ),
    ),
  ).toString(),
);

describe("the awards of a stats file", () => {
  it("are grouped by award in the file's order", () => {
    const stats = {
      awards: {
        award: ["fightingKilled", "fightingKilled", "noKill", "everything"],
        place: [1, 2, 1, 1],
        team: [0, 1, 0, 0],
        score: [600, 200, 98, null],
        unpriced: 2,
      },
    } as unknown as MatchStats;
    expect(awardsOf(stats)).toEqual({
      awards: [
        {
          id: "fightingKilled",
          places: [
            { place: 1, team: 0, score: 600 },
            { place: 2, team: 1, score: 200 },
          ],
        },
        { id: "noKill", places: [{ place: 1, team: 0, score: 98 }] },
        { id: "everything", places: [{ place: 1, team: 0, score: null }] },
      ],
      unpriced: 2,
    });
  });

  it("are none for a file with no awards part", () => {
    expect(awardsOf({} as MatchStats)).toBeNull();
  });

  it("are the ones the old module worked out for a real stored analysis", () => {
    expect(awardsOf(FIXTURE.stats)).toEqual({
      awards: FIXTURE.before.awards,
      unpriced: 0,
    });
    expect(FIXTURE.before.awards).toHaveLength(6);
  });
});

describe("which awards a replay shows", () => {
  const recorded: Award[] = [{ id: "produced", places: [] }];
  const analysed: Award[] = [{ id: "noKill", places: [] }];

  it("shows the recorded ones over the analysed ones", () => {
    expect(pickAwards({ recorded, analysed })).toEqual({
      source: "recorded",
      awards: recorded,
    });
  });

  it("shows the analysed ones when nothing was recorded", () => {
    expect(pickAwards({ recorded: null, analysed })?.source).toBe("analysis");
    expect(pickAwards({ recorded: [], analysed })?.source).toBe("analysis");
  });

  it("shows nothing when there are neither", () => {
    expect(pickAwards({ recorded: null, analysed: [] })).toBeNull();
  });
});
