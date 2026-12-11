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

/**
 * A town building's walls with windows in them, in elmos, a storey at a
 * time. Windows are measured along the face, so an angled face has them the
 * same size. The patterns above are for everything without windows.
 */
export const WINDOWS = {
  /** A joint between panels, a mullion or a frame. */
  joint: 2,
  /**
   * The glazing bars in a punched or brick window: a mullion up its middle
   * and a transom this far up it, each this wide.
   */
  bars: { width: 1, transom: 0.7 },
  /**
   * Cast panels a storey tall, each with a window, its sill this far up. A
   * face too narrow for a panel takes one window if it has `margin` of wall
   * either side of it.
   */
  punched: { panel: [32, 48], w: 20, h: 24, sill: 14, margin: 4 },
  /**
   * A ribbon of glass from its sill to its head, a mullion every so far. It
   * sits as a punched window does, so every kind of window leaves the same
   * band of wall round each floor line for a band or a ring to cover.
   */
  ribbon: { sill: 14, h: 24, mullion: 16 },
  /** Ribs: the spandrel fluted, a groove this wide every period. */
  flute: { period: 8, groove: 3 },
  /** Brick: a bay a window wide, a stone lintel and sill, a course at each floor. */
  brick: {
    bay: 24,
    w: 12,
    h: 22,
    sill: 14,
    lintel: 4,
    sillBand: 2,
    floorCourse: 4,
    course: [10, 4],
  },
  /**
   * Glass: panes this big, this many rows to a storey. The `spandrel` rows
   * from `phase` under each floor line are darker spandrel glass, the same
   * band other walls leave solid.
   */
  glass: { pane: [8, 12], rows: 4, spandrel: 2, phase: 10 },
  /** The ground storey: a plinth, then glass to a head, a mullion every so far, a solid pier at each corner. */
  storefront: { plinth: 4, head: 8, mullion: 16, pier: 8 },
} as const;

/**
 * How far a wall may lean back, as the upward part of its normal, and still
 * take windows, and how far glass may.
 */
export const WINDOW_LEAN = 0.2;
export const GLASS_LEAN = 0.5;

/** A storey in elmos. */
export const STOREY_ELMOS = 48;

/** What a window does to its wall's colour, and the dark glass of a spandrel. */
export const WINDOW_SHADE = 0.3;
export const SPANDREL_SHADE = 0.8;
/** A blind drawn down inside a window, pale against the glass. */
export const BLIND_SHADE = 0.7;

/** How much of each kind of wall is window, by area. */
const mullioned = 1 - WINDOWS.joint / WINDOWS.ribbon.mullion;
export const COVER = {
  punched:
    (WINDOWS.punched.w * WINDOWS.punched.h) /
    (WINDOWS.punched.panel[0] * WINDOWS.punched.panel[1]),
  ribbon: (WINDOWS.ribbon.h / STOREY_ELMOS) * mullioned,
  brick:
    (WINDOWS.brick.w * WINDOWS.brick.h) / (WINDOWS.brick.bay * STOREY_ELMOS),
} as const;

/**
 * How much brighter a wall is drawn between its windows, so a wall with
 * windows is on average the colour it would be without them.
 */
export const lift = (cover: number): number =>
  (1 - cover * WINDOW_SHADE) / (1 - cover);

/**
 * How much brighter glass's vision panes are drawn, so its darker spandrel
 * rows and its one-elmo frames leave glass on average its own colour.
 */
const [paneW, paneH] = WINDOWS.glass.pane;
const frameShare = 1 - (1 - 1 / paneW) * (1 - 1 / paneH);
const { rows: glassRows, spandrel: spandrelRows } = WINDOWS.glass;
export const GLASS_LIFT =
  (glassRows / (1 - 0.4 * frameShare) - spandrelRows * SPANDREL_SHADE) /
  (glassRows - spandrelRows);

/**
 * How many whole bays of `module` fit across a face `width` wide, inside a
 * `margin` at each end, and where the first starts, so they are centred. A
 * face too narrow for one bay still takes one if it is at least `least` wide
 * inside its margins.
 */
export function bays(
  width: number,
  module: number,
  margin = 0,
  least = module,
): { count: number; start: number } {
  const room = width - 2 * margin;
  let count = Math.max(0, Math.floor(room / module));
  if (count === 0 && room >= least) count = 1;
  return { count, start: (width - count * module) / 2 };
}
