import { formatNumber } from "@/lib/format";
import type { MatchStats } from "./bindings";

/**
 * Which side was ahead over the match, and its key moments (#5659), from the
 * match stats file's `advantage` and `keyMoments` parts. Arithmetic on plain
 * values. `docs/reference/match-stats-format.md` says what each part holds.
 */

/** What a share is of. Income is absent from a file whose track has no team
 *  numbers. */
export type AdvantageMeasure =
  | "army"
  | "economy"
  | "metalIncome"
  | "energyIncome";

const MEASURES: readonly AdvantageMeasure[] = [
  "army",
  "economy",
  "metalIncome",
  "energyIncome",
];

/** Ten thousandths in one percentage point. */
const PER_POINT = 100;

/** The measures this file has shares for, in a fixed order. */
export function advantageMeasures(stats: MatchStats): AdvantageMeasure[] {
  const part = stats.advantage;
  if (!part || part.sides.length === 0) return [];
  return MEASURES.filter((m) => part[m] !== undefined);
}

/** The `dataKey` of a side's area. */
export const sideKey = (ally: number) => `side${ally}`;

/** One sample: its time in seconds from frame 0, as the other charts' axes
 *  are, and each side's share in percent under {@link sideKey}. */
export type AdvantageRow = { timeSec: number } & Record<string, number>;

/**
 * Each sample of one measure as a chart row. The shares are in percent, so a
 * stack of every side's area reaches 100 at every sample, as the file's ten
 * thousandths reach 10,000.
 */
export function advantageRows(
  stats: MatchStats,
  measure: AdvantageMeasure,
): AdvantageRow[] {
  const part = stats.advantage;
  const step = stats.advantageRules?.step;
  const shares = part?.[measure];
  if (!part || !shares || !step || stats.framesPerSecond <= 0) return [];
  const samples = Math.min(...shares.map((s) => s.length));
  const rows: AdvantageRow[] = [];
  for (let i = 0; i < samples; i++) {
    const frame = stats.firstFrame + i * step;
    const row: AdvantageRow = { timeSec: frame / stats.framesPerSecond };
    part.sides.forEach((ally, side) => {
      row[sideKey(ally)] = shares[side][i] / PER_POINT;
    });
    rows.push(row);
  }
  return rows;
}

export interface KeyMoment {
  /** Where the side's share rose fastest, which is where the mark goes. */
  frame: number;
  start: number;
  end: number;
  /** The ally team of the side that gained. */
  side: number;
  /** The engine teams on that side. */
  teams: number[];
  /** How far its army share rose, in percentage points. */
  points: number;
  /** A row of the file's `battles`, or null. */
  battle: number | null;
}

/** The file's key moments in time order. */
export function keyMoments(stats: MatchStats): KeyMoment[] {
  const part = stats.keyMoments;
  if (!part) return [];
  const sides = stats.advantage?.sides ?? [];
  const teams = stats.advantage?.teams ?? [];
  return part.frame
    .map((frame, i) => {
      const side = part.side[i];
      return {
        frame,
        start: part.start[i],
        end: part.end[i],
        side,
        teams: teams[sides.indexOf(side)] ?? [],
        points: part.swing[i] / PER_POINT,
        battle: part.battle[i] ?? null,
      };
    })
    .sort((a, b) => a.frame - b.frame);
}

/** A percentage or a number of points, to one place at most. */
export function formatPoints(points: number): string {
  return formatNumber(points, { maximumFractionDigits: 1 });
}
