/** Where the hues start and how far they go round, which leaves out the blue of
 *  a hovered piece and the violet of a selected one. */
const FIRST_HUE = 310;
const HUE_SPAN = 210;
/** Stepping by this fraction keeps the hues of the first groups far apart. */
const GOLDEN = 0.618034;

/** The hue of one group of a mesh in degrees, the same in the view and in the
 *  list beside it (#7280). */
export function groupHue(group: number): number {
  return (FIRST_HUE + ((group * GOLDEN) % 1) * HUE_SPAN) % 360;
}
