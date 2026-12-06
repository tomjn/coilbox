/**
 * Side against side at one time on the match clock (#5658), by the rules of the
 * hub's side bars (`SideBars` and `side-shares.ts` in coilbox-hub, #910), so the
 * two panels agree on the same replay.
 */

/** Each side's sum of its teams' amounts, null when any of them is unknown. */
export function sumBySide(
  byTeam: ReadonlyMap<number, number | null>,
  sideOf: ReadonlyMap<number, number>,
): Map<number, number | null> {
  const out = new Map<number, number | null>();
  for (const [team, side] of sideOf) {
    const amount = byTeam.get(team) ?? null;
    const sum = out.has(side) ? (out.get(side) ?? null) : 0;
    out.set(side, amount === null || sum === null ? null : sum + amount);
  }
  return out;
}

/**
 * Each amount's part of the whole in percent, to two places and adding to
 * exactly 100. All 0 when the whole is 0.
 */
export function shares(amounts: readonly number[]): number[] {
  const whole = amounts.reduce((a, b) => a + b, 0);
  const out = amounts.map(() => 0);
  if (whole <= 0) return out;
  let last = -1;
  amounts.forEach((amount, i) => {
    if (amount > 0) {
      out[i] = Math.round((amount / whole) * 10000) / 100;
      last = i;
    }
  });
  // The last side with a share takes what rounding left over.
  const others = out.reduce((a, b, i) => (i === last ? a : a + b), 0);
  out[last] = Math.round((100 - others) * 100) / 100;
  return out;
}

/** One sample of a running total: its time in seconds and the total then. */
export interface TotalSample {
  sec: number;
  total: number;
}

/**
 * How much was made a minute over the minute before `atSec`, from samples of a
 * running total in time order: the total at the last sample at or before
 * `atSec`, less the total at the last sample a minute or more before that, over
 * the minutes between them. 0 before the second sample.
 */
export function perMinute(
  samples: readonly TotalSample[],
  atSec: number,
): number {
  let now = -1;
  for (let i = 0; i < samples.length && samples[i].sec <= atSec; i++) now = i;
  if (now < 0) return 0;
  let before = 0;
  for (
    let i = 0;
    i < samples.length && samples[i].sec <= samples[now].sec - 60;
    i++
  )
    before = i;
  const seconds = samples[now].sec - samples[before].sec;
  return seconds <= 0
    ? 0
    : (samples[now].total - samples[before].total) / (seconds / 60);
}
