/**
 * The way the next actor placed faces (issue #5750).
 *
 * The last heading an author placed an actor with or set on one, so a line of
 * units placed after turning the first faces the same way without turning each.
 * In radians, as an actor's heading is, so one turned to any angle is followed
 * by the next (issue #5845). It lives for the session and is never saved: it is
 * how this editor was last used, not part of any scenario.
 */

let last = 0;

/** The heading a new actor is placed with, in radians. */
export function lastActorHeading(): number {
  return last;
}

/** Remember a heading an author has just set, for the next actor placed. */
export function rememberActorHeading(heading: number): void {
  last = heading;
}
