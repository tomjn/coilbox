/**
 * The sun as the Sun tool has it (issue #6073): a compass direction and a height
 * above the horizon, both in degrees, and the `sunDir` they stand for. World
 * axes are the engine's: x east, y up, z south.
 */

export type SunDir = [number, number, number];

export interface SunAngles {
  /** Where the sun is, clockwise from north: 90 is east, 0 to under 360. */
  direction: number;
  /** 0 at the horizon, 90 straight overhead. */
  height: number;
}

/** The preview's own sun, drawn when nothing sets `sunDir`. */
export const PREVIEW_SUN_DIR: SunDir = [0.5, 0.9, 0.35];

/** Degrees the sun moves for each pixel dragged. */
const DEGREES_PER_PIXEL = 0.5;

const RADIANS = Math.PI / 180;

const wrap = (degrees: number) => ((degrees % 360) + 360) % 360;
const clamp = (degrees: number) => Math.max(0, Math.min(90, degrees));
const tenth = (degrees: number) => Math.round(degrees * 10) / 10;

/** A unit vector to four decimals, which is what the form's fields hold. */
export function sunDirFromAngles({ direction, height }: SunAngles): SunDir {
  const b = wrap(direction) * RADIANS;
  const h = clamp(height) * RADIANS;
  const round = (n: number) => Math.round(n * 1e4) / 1e4 || 0;
  return [
    round(Math.cos(h) * Math.sin(b)),
    round(Math.sin(h)),
    round(-Math.cos(h) * Math.cos(b)),
  ];
}

/** The angles of a `sunDir` of any length. A sun below the horizon reads as on
 *  it, and one straight overhead has no direction, which reads as 0. */
export function anglesFromSunDir([x, y, z]: SunDir): SunAngles {
  const flat = Math.hypot(x, z);
  return {
    direction: flat === 0 ? 0 : wrap(tenth(Math.atan2(x, -z) / RADIANS)),
    height: clamp(tenth(Math.atan2(y, flat) / RADIANS)),
  };
}

/** Where a drag of `dx` and `dy` pixels takes the sun: right turns it
 *  clockwise, and up raises it. */
export function dragSun(from: SunAngles, dx: number, dy: number): SunAngles {
  return {
    direction: wrap(tenth(from.direction + dx * DEGREES_PER_PIXEL)),
    height: clamp(tenth(from.height - dy * DEGREES_PER_PIXEL)),
  };
}
