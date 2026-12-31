/**
 * The bays that an author chose on the sides of a room or a hall (issue #7504), and where they go
 * when its outline changes. One keeps its place on the map while its side is there. Where its side
 * goes away for a while, as that of a cut corner can, the choice stays in the file.
 */

import type { BayChoice, Hall, Room } from "./mapDoc";
import {
  isHall,
  outlineOf,
  placeOn,
  type Side,
  type SideName,
  STEP,
  sameSide,
} from "./roomShapes";

type Laid = Room | Hall;

const sideNamed = (shape: Laid, name: SideName): Side | undefined =>
  outlineOf(shape).sides.find((side) => sameSide(side, name));

/** The changed shape with its bays where they were on the map. `joined` names the side to go to
 *  where that of a bay is gone with its corner, and one that is not on it is gone too. */
export function withBaysAlong<T extends Laid>(
  before: Laid,
  after: T,
  joined?: (bay: BayChoice) => SideName | undefined,
): T {
  if (!after.bays) return after;
  const bays = after.bays.flatMap((bay): BayChoice[] => {
    const was = sideNamed(before, bay);
    if (!was) return [bay];
    const other = joined?.(bay);
    // The side of a cut goes with its corner.
    if (other && bay.on === "cut") return [];
    const now = sideNamed(after, { ...bay, ...other });
    if (!now) return other ? [] : [bay];
    const { x, z } = placeOn(was, bay.at + 0.5);
    const along =
      (x - now.origin.x) * now.dir.x + (z - now.origin.z) * now.dir.z;
    const long = STEP * (now.dir.x ** 2 + now.dir.z ** 2);
    const at = Math.floor(along / long + 1e-6);
    // One that is past the end comes back when the side is as long again.
    if (!other) return at === bay.at ? [bay] : [{ ...bay, at }];
    const isOn = at >= now.start && at < now.end && now.dir.x === was.dir.x;
    return isOn && now.dir.z === was.dir.z
      ? [{ ...bay, from: other.from, at }]
      : [];
  });
  return { ...after, bays };
}

/** The bays of a side that got a new corner at a step. Those after it count from that corner. */
export const splitBays = (
  bays: readonly BayChoice[] | undefined,
  from: string,
  step: number,
  corner: string,
): BayChoice[] | undefined =>
  bays?.map((bay) =>
    bay.from === from && !isAcross(bay) && bay.at >= step
      ? { ...bay, from: corner, at: bay.at - step }
      : bay,
  );

/** Whether a bay is on a side that does not go along the one after its corner. */
const isAcross = ({ on }: SideName) =>
  on === "cut" || on === "start" || on === "end";

/** The bays of a mirrored copy. The left of a hall is on its right there, and its two ends count
 *  from the other side. A room has its corners, and its sides, in the same order. */
export function mirroredBays(shape: Laid): BayChoice[] | undefined {
  if (!isHall(shape)) return shape.bays;
  const other: Record<string, string> = { left: "right", right: "left" };
  return shape.bays?.map((bay) => {
    const { on = "" } = bay;
    if (other[on]) return { ...bay, on: other[on] };
    return { ...bay, at: shape.width / STEP - 1 - bay.at };
  });
}

/** The bays with one chosen for `steps` steps of a side, or with none chosen there. */
export function withBay(
  bays: readonly BayChoice[] | undefined,
  { from, on, at, steps }: SideName & { at: number; steps: number },
  piece: string | undefined,
): BayChoice[] | undefined {
  const others = (bays ?? []).filter(
    (bay) =>
      !sameSide(bay, { from, on }) || bay.at < at || bay.at >= at + steps,
  );
  const own = { from, ...(on !== undefined && { on }), at };
  const next = piece === undefined ? others : [...others, { ...own, piece }];
  return next.length > 0 ? next : undefined;
}
