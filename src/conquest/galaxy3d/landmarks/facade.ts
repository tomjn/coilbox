/**
 * The sizes of the patterns drawn on a town's buildings, in elmos, as the
 * Persepolis map measures them. The app's shader (`material.ts`) and the
 * bake (`scripts/town-models/townkit.ts`) both read them from here, so the
 * two draw the same walls.
 */

/** One elmo in world units: 512 to a unit. */
export const ELMO = 1 / 512;
/** A storey: the Persepolis map lays a floor inside each building this far apart. */
export const STOREY = 48 * ELMO;

/** `n` elmos in world units. */
export const elmos = (n: number): number => n * ELMO;

export const FACADE = {
  /** A cast panel on a wall, wide then tall, and on a roof. */
  panel: [87.04, 184.32],
  roofPanel: [158.72, 158.72],
  /** A rib course, and the share of it the groove takes. */
  ribPeriod: 56.32,
  ribGroove: 0.34,
  /** A brick, a masonry block and a painted sheet, wide then tall. */
  brick: [9.216, 3.584],
  masonry: [66.56, 33.28],
  plate: [46.08, 38.4],
  /** An open town's glass pane, wide then tall. */
  pane: [8, 12],
  /** Standing seams on clad glass, apart along the face. */
  seamStep: 6,
  /** A hazard stripe's period along the surface. */
  stripe: 30.72,
} as const;
