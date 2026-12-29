/**
 * The slices of a ring (issue #7371), for Make symmetric. `mirror.rs` has the same rules for
 * the pictures, and `shared/ring-places.json` tests both.
 *
 * `u` and `v` are how far east and south of the middle of the map a place is, in elmos. The
 * slices are counted clockwise from north, from 0. An author sees them counted from 1.
 */

export interface Slice {
  /** How many slices the ring has. */
  sides: number;
  slice: number;
}

/** A place this near to a line, in parts of a slice, is on it and so in the slice after it. A
 *  place on a line that was turned to another can be out by a rounding. */
const ON_LINE = 1e-9;
/** A place this near to the middle, in elmos, is at it. */
const AT_MIDDLE = 1e-6;

const WHOLE = 2 * Math.PI;

/** The slice that a place is in, or null at the middle, which is in all of them. */
export function sliceAt(u: number, v: number, sides: number): number | null {
  if (u * u + v * v < AT_MIDDLE * AT_MIDDLE) return null;
  const angle = Math.atan2(u, -v);
  const round = angle < 0 ? angle + WHOLE : angle;
  return Math.floor(round / (WHOLE / sides) + ON_LINE) % sides;
}

/** How far a place is inside a slice, which is how far it is from the nearer of its lines. Below
 *  0 outside it. The lines end at the middle, so what is behind that is as far off as it is
 *  from the middle. */
export function insideOf({ sides, slice }: Slice) {
  const half = Math.PI / sides;
  const middle = (2 * slice + 1) * half;
  const [sin, cos] = [Math.sin(middle), Math.cos(middle)];
  const [sinHalf, cosHalf] = [Math.sin(half), Math.cos(half)];
  return (u: number, v: number): number => {
    const along = u * sin - v * cos;
    const across = Math.abs(u * cos + v * sin);
    return along * cosHalf + across * sinHalf < 0
      ? -Math.sqrt(u * u + v * v)
      : along * sinHalf - across * cosHalf;
  };
}
