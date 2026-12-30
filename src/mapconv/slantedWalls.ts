/**
 * Which ground is a flat wall that faces between the four directions (issue #7471). Ribbed metal
 * has ribs that run from north to south and ribs from west to east, so on such a wall they
 * would lie at a slant and make a zigzag. There it is turned by 45 degrees. In Rust it is
 * `walls.rs`, and `shared/ground-materials.json` has places to test each with.
 *
 * On such a wall the ground stays as high along one line at 45 degrees and rises along the
 * other. So for both lines through a place count how many places on it are as high, up to
 * {@link PLACES} on either side, and stop at the first that is not. The wall is slanted if one
 * line has {@link PLACES} of them and more than the other, and the ground goes up or down along
 * the other right beside the place.
 *
 * This goes by the wall and not by the slope at a place. So the picture turns right at the
 * corner of two walls. On round hills it does not turn at all, because there it would turn from
 * one patch of ground to the next.
 */

/** How far apart the places on a line are, in elmos to the east. */
const APART = 16;
const PLACES = 3;
/** Two heights that are less than this apart count as one, in elmos. */
const SAME = 0.2;
/** How much higher or lower the ground has to be so far along the other line, in elmos to the
 *  east. That is a slope of 15 degrees. It is close by, so that level ground beside a wall is no
 *  part of it. */
const BESIDE = 4;
const RISE = 1.5;

/** Whether a place is on such a wall. */
export function isSlanted(
  heightAt: (x: number, z: number) => number,
  x: number,
  z: number,
): boolean {
  const own = heightAt(x, z);
  const off = (along: number, south: number) =>
    Math.abs(heightAt(x + along, z + along * south) - own);
  const level = (south: number) => {
    let count = 0;
    for (const side of [APART, -APART])
      for (let n = 1; n <= PLACES && off(side * n, south) < SAME; n++) count++;
    return count;
  };
  const [southEast, northEast] = [level(1), level(-1)];
  if (southEast === northEast || Math.max(southEast, northEast) < PLACES)
    return false;
  const other = southEast > northEast ? -1 : 1;
  return Math.max(off(BESIDE, other), off(-BESIDE, other)) >= RISE;
}

/** The rule in the shader, where `ruleHeight` answers the height of a place. `slantedLie` is
 *  how a picture lies that is turned by 45 degrees more than by `lie`. */
export const SLANTED_CHUNK = `
uniform float wallLayer;
float slantedOff( vec2 place, float own, float along, float south ) {
  return abs( ruleHeight( place + vec2( along, along * south ) ) - own );
}
int slantedLevel( vec2 place, float own, float south ) {
  int count = 0;
  for ( int side = - 1; side <= 1; side += 2 )
    for ( int n = 1; n <= ${PLACES}; n ++ ) {
      if ( slantedOff( place, own, float( side * n ) * ${APART}.0, south ) >= ${SAME} ) break;
      count ++;
    }
  return count;
}
bool isSlanted( vec2 place ) {
  float own = ruleHeight( place );
  int southEast = slantedLevel( place, own, 1.0 );
  int northEast = slantedLevel( place, own, - 1.0 );
  if ( southEast == northEast || max( southEast, northEast ) < ${PLACES} ) return false;
  float other = southEast > northEast ? - 1.0 : 1.0;
  return max( slantedOff( place, own, ${BESIDE}.0, other ), slantedOff( place, own, - ${BESIDE}.0, other ) ) >= ${RISE};
}
mat2 slantedLie( mat2 lie ) {
  return lie * mat2( ${Math.SQRT1_2}, ${-Math.SQRT1_2}, ${Math.SQRT1_2}, ${Math.SQRT1_2} );
}`;
