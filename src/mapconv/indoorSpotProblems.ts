/**
 * What is wrong with the metal spots and vents that are in rooms (issue #7518). All of it is a
 * warning, as with the rooms themselves.
 */

import { t } from "@lingui/core/macro";
import { pieceOfFeature } from "@/lego/indoorPieces";
import { formatList } from "@/lib/format";
import { isVent } from "./featureEdits";
import { type Box, boxesOf, meet } from "./furnish";
import {
  AROUND_SPOT,
  type IndoorSpot,
  indoorSpots,
  type MapSize,
  reachOf,
  spotPieces,
  turnedTo,
} from "./indoorSpots";
import type { MapDoc, MapPoint } from "./mapDoc";
import type { Problem } from "./problems";
import { gridOf } from "./roomDraw";
import { FLOOR, LAND, quarterAt, type RoomGrid, stateAt } from "./roomGrid";
import { hasLaidRooms } from "./roomGround";
import { isHall } from "./roomShapes";

/** Half the side of the largest building on a spot, and 8 for how far off the middle it can be. */
const BUILDING = 80;
/** How wide the way for a builder is. */
const WAY = 64;
const CELL = 16;
/** The width from which a hall has room for a building and a way past it. */
const WIDE_HALL = 2 * AROUND_SPOT;

/** What is in the way of others at a spot: its building, and the pieces that block. */
const boxesAt = (doc: MapDoc, spot: IndoorSpot, size: MapSize): Box[] => [
  { ...{ x: spot.x, z: spot.z }, wide: 2 * BUILDING, deep: 2 * BUILDING },
  ...spotPieces([spot], doc, size).flatMap(({ piece, x, z }): Box[] => {
    const side = 2 * reachOf(piece);
    return side > 0 ? [{ x, z, wide: side, deep: side }] : [];
  }),
];

/** The features that stand in the way, but for the vents. Nobody knows here how large one is that
 *  is no indoor piece, so that counts as its middle alone. */
const propsOf = ({ features }: MapDoc): Box[] =>
  features.flatMap((feature): Box[] => {
    const { name, x, z } = feature;
    if (isVent(name)) return [];
    const piece = pieceOfFeature(name);
    if (!piece) return [{ x, z, wide: CELL, deep: CELL }];
    return piece.blocks ? boxesOf([feature]) : [];
  });

/** Places over all the floor that a spot needs, and along its edge. */
const placesRound = ({ x, z }: MapPoint): MapPoint[] => {
  const side = AROUND_SPOT - 1;
  const steps = Array.from({ length: 17 }, (_, n) => (n / 8 - 1) * side);
  return steps.flatMap((a) => steps.map((b) => ({ x: x + a, z: z + b })));
};

/** Which places a way of 64 elmos hangs together over, round what is in the way. */
class Ways {
  private readonly across: number;
  private readonly down: number;
  private readonly part: Int32Array;
  /** The lowest and the highest shape that each part is on. */
  private readonly shapes: [number, number][] = [];

  constructor(grid: RoomGrid, boxes: readonly Box[]) {
    const across = grid.across * 4;
    const down = grid.down * 4;
    this.across = across;
    this.down = down;
    const free = new Uint8Array(across * down);
    const shapes = new Int16Array(across * down);
    // Half an elmo aside, as the middle of a cell can be on the line between two quarters.
    const middle = (n: number) => (n + 0.5) * CELL;
    for (let j = 0; j < down; j++)
      for (let i = 0; i < across; i++) {
        const n = quarterAt(grid, { x: middle(i) + 0.5, z: middle(j) });
        const state = grid.state[n];
        shapes[j * across + i] = grid.shape[n];
        free[j * across + i] = state === FLOOR || state === LAND ? 1 : 0;
      }
    for (const { x, z, wide, deep } of boxes) {
      const first = (at: number) => Math.max(0, Math.ceil(at / CELL - 0.5));
      for (let j = first(z - deep / 2); middle(j) < z + deep / 2; j++)
        for (let i = first(x - wide / 2); middle(i) < x + wide / 2; i++)
          if (i < across && j < down) free[j * across + i] = 0;
    }
    // A place is a corner of cells, and has a way where the four by four cells round it are free.
    const half = WAY / 2 / CELL;
    this.part = new Int32Array(across * down).fill(-1);
    const fits = new Uint8Array(across * down);
    for (let j = half; j + half <= down; j++)
      for (let i = half; i + half <= across; i++) {
        let isFree = 1;
        for (let b = j - half; b < j + half && isFree; b++)
          for (let a = i - half; a < i + half && isFree; a++)
            isFree = free[b * across + a];
        fits[j * across + i] = isFree;
      }
    for (let start = 0; start < fits.length; start++) {
      if (!fits[start] || this.part[start] >= 0) continue;
      const own = this.shapes.length;
      const range: [number, number] = [Number.POSITIVE_INFINITY, -1];
      const open = [start];
      this.part[start] = own;
      for (let at = open.pop(); at !== undefined; at = open.pop()) {
        range[0] = Math.min(range[0], shapes[at]);
        range[1] = Math.max(range[1], shapes[at]);
        for (const next of [at + 1, at - 1, at + across, at - across])
          if (fits[next] && this.part[next] < 0) {
            this.part[next] = own;
            open.push(next);
          }
      }
      this.shapes.push(range);
    }
  }

  /** Whether one gets out of a shape from any of these places. */
  leaves(shape: number, from: readonly MapPoint[]): boolean {
    return from.some(({ x, z }) => {
      const [i, j] = [Math.round(x / CELL), Math.round(z / CELL)];
      if (i < 0 || j < 0 || i >= this.across || j >= this.down) return false;
      const part = this.part[j * this.across + i];
      if (part < 0) return false;
      const [low, high] = this.shapes[part];
      return low !== shape || high !== shape;
    });
  }
}

const known = new WeakMap<RoomGrid, { key: string; ways: Ways }>();

/** The ways of a map, kept until something else is in the way. Any edit asks for the problems. */
function waysOf(grid: RoomGrid, boxes: readonly Box[]): Ways {
  const key = JSON.stringify(boxes);
  const before = known.get(grid);
  if (before?.key === key) return before.ways;
  const ways = new Ways(grid, boxes);
  known.set(grid, { key, ways });
  return ways;
}

export function indoorSpotProblems(
  doc: MapDoc,
  size: MapSize | null,
  /** Whether the map gets any metal. */
  hasMetal: boolean,
): Problem[] {
  const { rooms } = doc;
  if (!rooms || !size || !hasLaidRooms(rooms)) return [];
  const out: Problem[] = [];
  if (!hasMetal)
    out.push({
      level: "warning",
      text: t`The map has rooms and no metal. Metal Factions leaves out its rules for the ground on a map without metal.`,
      where: { tool: "metal" },
    });
  const spots = indoorSpots(doc, size);
  if (spots.length === 0) return out;
  const grid = gridOf(rooms, size);
  const nameOf = ({ kind, number }: IndoorSpot) =>
    kind === "vent" ? t`vent ${number}` : t`metal spot ${number}`;
  const warn = (
    found: readonly IndoorSpot[],
    textOf: (names: string) => string,
  ) => {
    const [first] = found;
    if (!first) return;
    out.push({
      level: "warning",
      text: textOf(formatList(found.map(nameOf), "conjunction")),
      where: {
        tool: first.kind === "vent" ? "features" : "metal",
        at: { x: first.x, z: first.z },
      },
    });
  };

  // One that is in a doorway has too little floor as well, and only one of the two is said.
  const narrow = new Set(
    rooms.shapes.flatMap((shape, n) =>
      isHall(shape) && shape.width < WIDE_HALL ? [n] : [],
    ),
  );
  const isInWay = (spot: IndoorSpot) =>
    grid.doors.some(({ from, to }) =>
      [0, 0.25, 0.5, 0.75, 1].some(
        (n) =>
          Math.abs(from.x + (to.x - from.x) * n - spot.x) < AROUND_SPOT &&
          Math.abs(from.z + (to.z - from.z) * n - spot.z) < AROUND_SPOT,
      ),
    ) ||
    placesRound(spot).some((at) => {
      const n = quarterAt(grid, at);
      return n >= 0 && grid.state[n] === FLOOR && narrow.has(grid.shape[n]);
    });
  const inWay = spots.filter(isInWay);
  warn(
    inWay,
    (names) =>
      t`In a hall or a doorway, where a building closes the way: ${names}.`,
  );
  const tight = spots.filter(
    (spot) =>
      !inWay.includes(spot) &&
      placesRound(spot).some((at) => stateAt(grid, at) !== FLOOR),
  );
  warn(
    tight,
    (names) =>
      t`Too close to a wall or an edge: ${names}. A spot needs ${AROUND_SPOT} elmos of floor to each side.`,
  );

  const props = propsOf(doc);
  const boxes = spots.map((spot) => boxesAt(doc, spot, size));
  const isOver = (own: readonly Box[], others: readonly Box[]) =>
    own.some((a) => others.some((b) => meet(a, b, 0)));
  const covered = spots.filter(
    (_, n) =>
      isOver(boxes[n], props) ||
      boxes.some((others, k) => k !== n && isOver(boxes[n], others)),
  );
  warn(
    covered,
    (names) => t`A feature or another spot is in the way at ${names}.`,
  );

  const before = (spot: IndoorSpot) =>
    [112, 120, 128].flatMap((z) =>
      [-8, 0, 8].map((x) => {
        const by = turnedTo(spot.open, { x, z });
        return { x: spot.x + by.x, z: spot.z + by.z };
      }),
    );
  const shapeOf = (spot: IndoorSpot) => grid.shape[quarterAt(grid, spot)];
  const ways = waysOf(grid, [...boxes.flat(), ...props]);
  const shut = spots.filter(
    (spot) =>
      !inWay.includes(spot) &&
      !tight.includes(spot) &&
      !covered.includes(spot) &&
      !ways.leaves(shapeOf(spot), before(spot)),
  );
  // A room without a way in is a problem of its own.
  const bare = shut.length > 0 ? new Ways(grid, []) : null;
  warn(
    shut.filter((spot) => bare?.leaves(shapeOf(spot), before(spot))),
    (names) => t`Units cannot get to the open side of ${names}.`,
  );
  return out;
}
