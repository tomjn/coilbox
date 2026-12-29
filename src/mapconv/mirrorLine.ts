/**
 * The two sides of a mirror line at any angle (issue #7372), for Make symmetric. `mirror.rs`
 * has the same rules for the pictures, and `shared/line-places.json` tests both.
 *
 * `u` and `v` are how far east and south of the middle of the map a place is, in elmos.
 */

import { turnOf } from "./tileTurn";

/** 0 is the side to the left of the line as it goes from the middle at its angle, and 1 the
 *  one to its right. At 0 degrees those are west and east, and at 90 north and south. */
export type LineSide = 0 | 1;

export interface HalfPlane {
  /** Of the line, in degrees clockwise from north. */
  angle: number;
  side: LineSide;
}

/** The way that a line goes, with both numbers the same on a diagonal. */
function wayOf(angle: number) {
  if (angle % 90 !== 45) return turnOf(angle);
  const { cos, sin } = turnOf(angle);
  return {
    cos: Math.sign(cos) * Math.SQRT1_2,
    sin: Math.sign(sin) * Math.SQRT1_2,
  };
}

/** How far a place is inside a side, which is how far it is from the line. Below 0 on the
 *  other side. */
export function insideHalf({ angle, side }: HalfPlane) {
  const { cos, sin } = wayOf(angle);
  return (u: number, v: number): number => {
    const right = u * cos + v * sin;
    return side === 1 ? right : -right;
  };
}
