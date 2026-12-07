/**
 * The way the next actor placed faces (issue #5750).
 *
 * The last facing an author placed an actor with or set on one, so a line of
 * units placed after turning the first faces the same way without turning each.
 * It lives for the session and is never saved: it is how this editor was last
 * used, not part of any scenario.
 */

import type { Facing } from "../../model";

let last: Facing = 0;

/** The facing a new actor is placed with. */
export function lastActorFacing(): Facing {
  return last;
}

/** Remember a facing an author has just set, for the next actor placed. */
export function rememberActorFacing(facing: Facing): void {
  last = facing;
}
