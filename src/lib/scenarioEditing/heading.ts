/**
 * Turning a thing to any angle rather than a quarter at a time (issue #5844).
 *
 * A heading is in radians, 0 facing +z (south) and positive toward +x (east),
 * which is how the scenario document stores a placed feature's turn and how
 * the runtime hands it to the engine. It agrees with the engine's four facings:
 * facing `f` is a heading of `f` quarter turns, so south is 0 and east is a
 * quarter turn, and {@link turnedBy} turns a point the same way round as
 * `turnedAbout` does for a quarter.
 *
 * An author reads and types degrees. The document keeps radians.
 *
 * Arithmetic on plain values, so all of it is tested without a GPU.
 */

import type { Point } from "@/scenario/model";

/** A whole turn, in radians. */
const TURN = Math.PI * 2;

/** A quarter turn, in radians: one step of the engine's four facings. */
export const QUARTER_TURN = Math.PI / 2;

/** The steps Shift snaps a turn to on the map, in degrees. */
export const HEADING_SNAP_DEGREES = 15;

/** A heading put inside one turn, from 0 up to but not including a whole one. */
export function normaliseHeading(heading: number): number {
  return ((heading % TURN) + TURN) % TURN;
}

/** A heading as an author reads it: degrees from 0 up to 360, to one decimal
 *  place, so a heading typed as 45 reads back as 45. */
export function headingDegrees(heading: number): number {
  const degrees = (normaliseHeading(heading) * 180) / Math.PI;
  const shown = Math.round(degrees * 10) / 10;
  return shown === 360 ? 0 : shown;
}

/** Degrees an author typed, as the heading the document stores. */
export function headingFromDegrees(degrees: number): number {
  return normaliseHeading((degrees * Math.PI) / 180);
}

/** A heading moved to the nearest whole step of `stepDegrees`. */
export function snapHeading(heading: number, stepDegrees: number): number {
  const step = (stepDegrees * Math.PI) / 180;
  return normaliseHeading(Math.round(heading / step) * step);
}

/** The heading a direction on the map points along. */
export function headingOf(direction: Point): number {
  return normaliseHeading(Math.atan2(direction.x, direction.z));
}

/**
 * A point turned `angle` radians about another point, the way a heading turns:
 * a point due south of the pivot turned a quarter turn ends up due east of it.
 */
export function turnedBy(pos: Point, pivot: Point, angle: number): Point {
  const dx = pos.x - pivot.x;
  const dz = pos.z - pivot.z;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return {
    x: pivot.x + dx * cos + dz * sin,
    z: pivot.z + dz * cos - dx * sin,
  };
}

/** The nearest whole number of quarter turns to an angle, which is how far a
 *  thing with only four facings turns when it is turned by that angle. */
export function quarterSteps(angle: number): number {
  return Math.round(angle / QUARTER_TURN);
}

/**
 * How far a drag round a pivot turns things, in radians.
 *
 * `from` is where the drag began and `to` where it has got to. `start` is the
 * heading the handle showed when the drag began. With `snap` the heading the
 * handle ends on is a whole step of {@link HEADING_SNAP_DEGREES}, so lining a
 * thing up to the map is turning it to a round number rather than turning it
 * by one.
 *
 * The answer is between half a turn either way. A turn and that turn less a
 * whole one put everything in the same place facing the same way.
 */
export function dragAngle(
  pivot: Point,
  from: Point,
  to: Point,
  start: number,
  snap: boolean,
): number {
  const began = headingOf({ x: from.x - pivot.x, z: from.z - pivot.z });
  const now = headingOf({ x: to.x - pivot.x, z: to.z - pivot.z });
  const angle = withinHalfTurn(now - began);
  if (!snap) return angle;
  const landed = snapHeading(start + angle, HEADING_SNAP_DEGREES);
  return withinHalfTurn(landed - normaliseHeading(start));
}

/** An angle moved by whole turns to lie between half a turn either way. */
function withinHalfTurn(angle: number): number {
  const turned = normaliseHeading(angle);
  return turned > Math.PI ? turned - TURN : turned;
}
