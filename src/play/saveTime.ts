import { plural, t } from "@lingui/core/macro";

/** Seconds as whole minutes, rounded, and the hours and minutes they make. */
function split(seconds: number): { hours: number; minutes: number } {
  const total = Math.round(Math.max(0, seconds) / 60);
  return { hours: Math.floor(total / 60), minutes: total % 60 };
}

/**
 * How far into the game a save is, for the stage: "40 minutes in". Rounds to
 * whole minutes, and past an hour says hours and minutes.
 */
export function timeInLong(seconds: number): string {
  const { hours, minutes } = split(seconds);
  if (hours === 0 && minutes === 0) return t`Under a minute in`;
  if (hours === 0) {
    return plural(minutes, { one: "# minute in", other: "# minutes in" });
  }
  if (minutes === 0) {
    return plural(hours, { one: "# hour in", other: "# hours in" });
  }
  const hoursText = plural(hours, { one: "# hour", other: "# hours" });
  const minutesText = plural(minutes, { one: "# minute", other: "# minutes" });
  return t`${hoursText} ${minutesText} in`;
}

/** The same for a card, which has less room: "40 min". */
export function timeInShort(seconds: number): string {
  const { hours, minutes } = split(seconds);
  if (hours === 0 && minutes === 0) return t`Under 1 min`;
  if (hours === 0) return t`${minutes} min`;
  if (minutes === 0) return t`${hours} h`;
  return t`${hours} h ${minutes} min`;
}
