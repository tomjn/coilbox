/** The pieces of coilbox's own temperate set. */

import type { Kind } from "./shape";

export const SET_ID = "coilbox-temperate";
export const SET_NAME = "Temperate";

export interface Piece {
  id: string;
  /** In English, as the set stores it. `names.ts` has it in the app's language. */
  name: string;
  kind: Kind;
  size: number;
  /** The bare patches, as half their width in elmos. */
  patches: readonly number[];
}
const several = (
  count: number,
  id: string,
  name: string,
  kind: Kind,
  size = 512,
  patches: readonly number[] = [8, 5],
): Piece[] => {
  // A piece with no others of its kind has no number.
  const one = count === 1;
  return Array.from({ length: count }, (_, i) => ({
    id: one ? id : `${id}-${i + 1}`,
    name: one ? name : `${name} ${i + 1}`,
    kind,
    size,
    patches,
  }));
};

export const PIECES: readonly Piece[] = [
  ...several(6, "level", "Level ground", "level").map((piece, i) => ({
    ...piece,
    patches: [
      [10, 6, 5],
      [9, 7, 6],
      [6, 6, 5, 5],
      [11, 5],
      [8, 5, 5],
      [10, 8, 5],
    ][i],
  })),
  ...several(3, "level-small", "Level ground, small", "level", 256, [6]),
  ...several(3, "slope", "Slope, straight", "slope"),
  ...several(2, "slope-outer", "Slope, outer corner", "slopeOuter"),
  ...several(2, "slope-inner", "Slope, inner corner", "slopeInner"),
  ...several(
    1,
    "slope-opposite",
    "Slope, two opposite corners",
    "slopeOpposite",
  ),
  ...several(2, "cliff", "Cliff, straight", "cliff"),
  ...several(1, "cliff-outer", "Cliff, outer corner", "cliffOuter"),
  ...several(1, "cliff-inner", "Cliff, inner corner", "cliffInner"),
  {
    id: "cliff-ramp-1",
    name: "Cliff with a ramp 1",
    kind: "cliffRamp",
    size: 512,
    patches: [5],
  },
  {
    id: "cliff-ramp-2",
    name: "Cliff with a ramp 2",
    kind: "cliffRampBent",
    size: 512,
    patches: [5],
  },
  ...several(1, "slope-cliff", "Slope into cliff", "slopeIntoCliff"),
  ...several(3, "coast", "Coast, straight", "coast"),
  ...several(2, "coast-outer", "Coast, bay", "coastOuter"),
  ...several(2, "coast-inner", "Coast, headland", "coastInner"),
  ...several(
    1,
    "coast-opposite",
    "Coast, two opposite corners",
    "coastOpposite",
  ),
  ...several(1, "sea", "Open sea", "sea"),
  ...several(2, "river", "River, straight", "river"),
  ...several(2, "river-bend", "River, bend", "riverBend"),
  ...several(1, "river-fork", "River, fork", "riverFork"),
  ...several(1, "river-spring", "River, spring", "riverSpring"),
  ...several(1, "river-ford", "River, ford", "riverFord"),
  ...several(1, "river-mouth", "River, mouth", "riverMouth"),
  ...several(2, "hill", "Hill", "hill"),
  ...several(1, "ridge", "Ridge", "ridge"),
  ...several(2, "crater", "Crater", "crater", 512, [5]).map((piece, i) =>
    i === 1 ? { ...piece, kind: "craterRagged" as const } : piece,
  ),
  ...several(1, "pond", "Pond", "pond"),
  ...several(
    1,
    "plateau-1",
    "Plateau with one ramp",
    "plateau",
    1024,
    [9, 6, 6, 5],
  ),
  ...several(
    1,
    "plateau-2",
    "Plateau with two ramps",
    "plateauTwo",
    1024,
    [9, 6, 6, 5],
  ),
];
