/**
 * Where a brush with a shape puts it down along a drag, and at which angle (issue #7355).
 * Worked on at every frame, as a round brush is, the shape would be smeared along the drag. So
 * it is put down as stamps: one grows where it is until the pointer is far enough from it for
 * the next.
 */

import type { PaintShape, ShapeName } from "./brushShapes";
import type { MapPoint } from "./mapDoc";
import { symmetryCopies } from "./placedCopies";
import { isLeftOut, normalRot, type Symmetry } from "./symmetry";
import type { TileWay } from "./tileTurn";

export const ANGLE_WAYS = ["fixed", "random", "follow"] as const;
/** The same angle for each stamp, any angle, or the way from the last stamp. */
export type AngleWay = (typeof ANGLE_WAYS)[number];

/** The shape of a brush as an author chooses it. */
export interface ShapeChoice<Shape extends PaintShape = ShapeName> {
  shape: Shape;
  /** Clockwise from above, in degrees. */
  angle: number;
  angleWay: AngleWay;
}

/** How far apart two stamps are, as a share of the radius. */
export const STAMP_EVERY = 0.5;
/** Less than this is rounding, in elmos. */
const ROUNDING = 1e-6;

export interface Stamp {
  at: MapPoint;
  angle: number;
}

/** A place of the brush, or that of a copy with how the brush lies there. */
export interface BrushPlace extends MapPoint {
  way?: TileWay;
}

/** The way from one place to another, clockwise from east in degrees. */
const wayTo = (from: MapPoint, to: MapPoint) =>
  normalRot((Math.atan2(to.z - from.z, to.x - from.x) * 180) / Math.PI);

/** The stamp that grows now. Its angle is null while it waits for the way of the drag. */
interface Growing {
  at: MapPoint;
  angle: number | null;
}

/** The stamps of one stroke. */
export class StampTrail {
  private last: Growing | null = null;
  /** How long the first one has waited, and how much of that the pointer moved. */
  private waited = 0;
  private moved = 0;
  private pointer: MapPoint | null = null;

  /** `next` gives the angle of each stamp, or null for the way of the drag. */
  constructor(private readonly next: () => number | null) {}

  /**
   * The stamps to work on after the pointer was moved to a place, and how much of the time
   * each gets. There are none while the first one waits. It gets the time in which the pointer
   * moved, so that a crest has no lump where the pointer was held before the drag.
   */
  work(
    to: MapPoint,
    spacing: number,
    time: number,
  ): (Stamp & { time: number })[] {
    let last: Growing = this.last ?? { at: to, angle: this.next() };
    const added: Stamp[] = [];
    let first: Stamp | null = null;
    for (;;) {
      const { at, angle } = last;
      const away = Math.hypot(to.x - at.x, to.z - at.z);
      if (away < spacing - ROUNDING) break;
      const way = wayTo(at, to);
      if (angle === null) first = { at, angle: way };
      const share = spacing / away;
      const stamp: Stamp = {
        at: {
          x: at.x + (to.x - at.x) * share,
          z: at.z + (to.z - at.z) * share,
        },
        angle: this.next() ?? way,
      };
      added.push(stamp);
      last = stamp;
    }
    this.last = last;
    const { x, z } = this.pointer ?? to;
    this.pointer = to;
    const { at, angle } = last;
    if (angle === null) {
      this.waited += time;
      if (to.x !== x || to.z !== z) this.moved += time;
      return [];
    }
    const now = added.length > 0 ? added : [{ at, angle }];
    // The way to the second one began in this time too.
    const share = time / (now.length + (first ? 1 : 0));
    return [
      ...(first ? [{ ...first, time: this.moved + share }] : []),
      ...now.map((stamp) => ({ ...stamp, time: share })),
    ];
  }

  /** The stamp that still waits as the stroke ends, at `angle` as the drag had no way. */
  waiting(angle: number): (Stamp & { time: number })[] {
    return this.last && this.last.angle === null
      ? [{ at: this.last.at, angle, time: this.waited }]
      : [];
  }

  /** The stamp that grows now. One that waits turns with the pointer, from `angle`. */
  now(pointer: MapPoint, angle: number): Stamp | null {
    if (!this.last) return null;
    const { at } = this.last;
    const moved = at.x !== pointer.x || at.z !== pointer.z;
    return {
      at,
      angle: this.last.angle ?? (moved ? wayTo(at, pointer) : angle),
    };
  }
}

/** A place of the brush with its copies on the map. One on an axis has its copies there too,
 *  because its shape need not be its own mirror image. */
export const brushPlaces = (
  at: MapPoint,
  symmetry: Symmetry,
  worldWidth: number,
  worldHeight: number,
): BrushPlace[] => [
  at,
  ...symmetryCopies(symmetry, worldWidth, worldHeight)
    .map((copy) => ({ ...copy.at(at), way: copy.way }))
    .filter((copy) => !isLeftOut(copy, symmetry, worldWidth, worldHeight)),
];
