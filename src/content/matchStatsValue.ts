import type { MatchStats } from "./bindings";
import { SPLIT_BUCKETS, type SplitBucket, splitBucket } from "./replayOpening";

/**
 * What each player's living units were worth over a match, by kind of unit
 * (#1174), read from the `value` part of the match stats file (#5646).
 *
 * The part holds each team's finished, living units by class, a sample every
 * second. A unit counts from the frame it is finished until it is destroyed,
 * and moves with it when it is given away or captured. Metal and energy are
 * kept apart: no exchange rate between them is agreed across games.
 */

export type ValueResource = "metal" | "energy";

/** One row of a stacked chart: a time, and each kind's value at it. */
export type ValueRow = { timeSec: number } & Record<SplitBucket, number>;

/**
 * The value of `teams` added together, in one resource, every `periodSec`
 * seconds from the start of the game to `endSec`. Each row is the file's
 * sample at or before its time, and a time before the game started is worth
 * nothing.
 */
export function valueRows(
  stats: MatchStats,
  teams: readonly number[],
  resource: ValueResource,
  periodSec: number,
  endSec: number,
): ValueRow[] {
  const value = stats.value;
  if (!value || !(periodSec > 0)) return [];
  const slots = teams
    .map((team) => value.teams.indexOf(team))
    .filter((t) => t >= 0);
  const buckets = value.classes.map(splitBucket);
  const samples = value.alive[resource][0]?.[0]?.length ?? 0;
  const fps = stats.framesPerSecond;
  const periodFrames = periodSec * fps;
  const endFrame = endSec * fps;

  const rows: ValueRow[] = [];
  for (let frame = 0; frame <= endFrame; frame += periodFrames) {
    const row = { timeSec: frame / fps } as ValueRow;
    for (const bucket of SPLIT_BUCKETS) row[bucket] = 0;
    const i = Math.min(
      samples - 1,
      Math.floor((frame - stats.firstFrame) / value.step),
    );
    if (i >= 0)
      for (const t of slots)
        buckets.forEach((bucket, c) => {
          row[bucket] += value.alive[resource][t][c][i];
        });
    rows.push(row);
  }
  return rows;
}

/** The tallest stack any of `rows` reaches, so every panel shares one scale. */
export function peakOf(rows: readonly ValueRow[]): number {
  let peak = 0;
  for (const row of rows) {
    let total = 0;
    for (const bucket of SPLIT_BUCKETS) total += row[bucket];
    if (total > peak) peak = total;
  }
  return peak;
}
