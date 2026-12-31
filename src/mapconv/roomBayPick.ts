/**
 * The bays of the rooms as a click finds them (issue #7504), those that the author took away
 * among them.
 */

import type { MapPoint, RoomShape } from "./mapDoc";
import { placeAt } from "./roomChains";
import { FAMILY, type PieceKind } from "./roomMixes";
import { type BaySide, choiceFor, type RoomPieces } from "./roomPieces";
import { SQUARE, sameSide } from "./roomShapes";

export interface Bay {
  side: BaySide;
  kind: PieceKind;
  slanted: boolean;
  /** It takes one step, and has only one form. */
  half: boolean;
  /** Its short name, such as `vent`, or null for one that was taken away. */
  piece: string | null;
  /** The two ends of its line, with its inner side on the right of the way. */
  from: MapPoint;
  to: MapPoint;
}

const wayOf = (rot: number) => (8 - Math.round(rot / 45)) % 8;
const LONG = [SQUARE, SQUARE * Math.SQRT2];

function bayAt(
  start: MapPoint,
  rot: number,
  side: BaySide,
  rest: Pick<Bay, "kind" | "piece" | "half">,
): Bay {
  const way = wayOf(rot);
  const long = LONG[way & 1] / (rest.half ? 2 : 1);
  return {
    ...{ ...rest, side, slanted: (way & 1) === 1 },
    ...{ from: { x: start.x, z: start.z }, to: placeAt(start, way, long) },
  };
}

/** The bays that are on a side of a shape, which are those that an author can change. */
export function baysIn({
  pieces,
  noBays,
}: Pick<RoomPieces, "pieces" | "noBays">): Bay[] {
  const kinds = Object.entries(FAMILY) as [PieceKind, string][];
  const there = pieces.flatMap(({ piece, side, as, rot, x, z }): Bay[] => {
    if (!side || (as !== "bay" && as !== "half")) return [];
    const [family, ...words] = piece.split("-");
    const kind = kinds.find(([, name]) => name === family)?.[0];
    if (!kind) return [];
    const short = words.filter((one, n) => n > 0 || one !== "d").join("-");
    return [
      bayAt({ x, z }, rot, side, { kind, piece: short, half: as === "half" }),
    ];
  });
  const gone = noBays.map(({ x, z, rot, side }) => {
    const half = side.steps === 1;
    const way = wayOf(rot);
    const back = LONG[way & 1] / (half ? 4 : 2);
    const start = placeAt({ x, z }, way, -back);
    return bayAt(start, rot, side, { kind: "wall", piece: null, half });
  });
  return [...there, ...gone];
}

/** How far a place is from the line of a bay, in elmos. */
export function awayFrom({ from, to }: Bay, { x, z }: MapPoint): number {
  const [dx, dz] = [to.x - from.x, to.z - from.z];
  const share = ((x - from.x) * dx + (z - from.z) * dz) / (dx * dx + dz * dz);
  const t = Math.min(1, Math.max(0, share));
  return Math.hypot(x - from.x - dx * t, z - from.z - dz * t);
}

/** The bay that is on a step of a side now. */
export const bayOn = (
  bays: readonly Bay[],
  side: Pick<BaySide, "shape" | "from" | "on" | "at">,
): Bay | undefined =>
  bays.find(
    (one) =>
      one.side.shape === side.shape &&
      sameSide(one.side, side) &&
      side.at >= one.side.at &&
      side.at < one.side.at + one.side.steps,
  );

/** What the author chose for a bay, or undefined where coilbox picked it. */
export const chosenFor = (
  shapes: readonly RoomShape[],
  { side }: Bay,
): string | undefined =>
  choiceFor(
    shapes.find(({ id }) => id === side.shape),
    side,
  );

/** How far the pieces of a bay reach to its inner side and to the other, in elmos. */
const REACH = {
  ...{ wall: [12, 16], deck: [8, 40], hull: [16, 40], rampart: [16, 24] },
} as const;

/** The corners of the ground that a bay is on. */
export function outlineOfBay({ from, to, kind }: Bay): MapPoint[] {
  const way =
    (Math.round((Math.atan2(to.z - from.z, to.x - from.x) * 4) / Math.PI) + 8) %
    8;
  const [front, back] = REACH[kind];
  return [
    placeAt(from, way, 0, front),
    placeAt(to, way, 0, front),
    placeAt(to, way, 0, -back),
    placeAt(from, way, 0, -back),
    placeAt(from, way, 0, front),
  ];
}
