/**
 * Which start positions aircraft can leave (issue #7516). No aircraft crosses solid ground in a
 * match, so one that is built in a room gets out by its doors or not at all.
 */

import type { MapPoint } from "./mapDoc";
import {
  type DoorPlace,
  FLOOR,
  quarterAt,
  type RoomGrid,
  SOLID,
} from "./roomGrid";
import { besides } from "./roomQuarters";
import { SQUARE } from "./roomShapes";

/** How far the middle of a large aircraft keeps from a wall: half of its wings and 4 elmos, as
 *  `coilbox_walls_air.lua` has it. The widest ones of Splinter Faction have wings of 131. They go
 *  through doors of 192, and those with wings of 88 or less through 96 too. */
const LARGE = 70;
/** How far apart the places are that a large one is tried at. Halls have their middle on one. */
const APART = SQUARE / 2;

const AROUND = Array.from({ length: 16 }, (_, n) => {
  const turn = (n * Math.PI) / 8;
  return { x: Math.cos(turn), z: Math.sin(turn) };
});

export interface AirWays<Start> {
  /** The start positions in rooms that no aircraft can leave, and those that large ones cannot. */
  shutIn: Start[];
  largeShutIn: Start[];
  /** Two that no aircraft gets from one to the other of, though it can leave both. */
  apart?: [Start, Start];
}

/** On which side of the line of a door a place is, or 0 on it. */
const sideOf = ({ from, to }: DoorPlace, { x, z }: MapPoint) => {
  const side = (to.x - from.x) * (z - from.z) - (to.z - from.z) * (x - from.x);
  return Math.abs(side) < 1 ? 0 : Math.sign(side);
};

/** Whether a step from one place to the next touches the line of a door. */
function crosses(door: DoorPlace, a: MapPoint, b: MapPoint): boolean {
  const step = { from: a, to: b } as DoorPlace;
  return (
    sideOf(door, a) * sideOf(door, b) <= 0 &&
    sideOf(step, door.from) * sideOf(step, door.to) <= 0
  );
}

/** A door with its line through its frame, where the gadget has it. */
function onFrame(door: DoorPlace): DoorPlace {
  const { from, to, middle } = door;
  const x = middle.x - (from.x + to.x) / 2;
  const z = middle.z - (from.z + to.z) / 2;
  const moved = (at: MapPoint) => ({ x: at.x + x, z: at.z + z });
  return { ...door, from: moved(from), to: moved(to) };
}

const isShut = ({ state }: DoorPlace) =>
  state === "shut" || state === "barrier";

/** The middle of a quarter. */
function placeOf({ across }: RoomGrid, n: number): MapPoint {
  const square = n >> 2;
  const third = SQUARE / 3;
  const [dx, dz] = [
    [0, -third],
    [third, 0],
    [0, third],
    [-third, 0],
  ][n & 3];
  const i = square % across;
  return {
    x: (i + 0.5) * SQUARE + dx,
    z: ((square - i) / across + 0.5) * SQUARE + dz,
  };
}

export function airWays<Start extends MapPoint>(
  grid: RoomGrid,
  starts: readonly Start[],
): AirWays<Start> {
  const { state, roofed } = grid;
  const doors = grid.doors
    .filter(({ trouble }) => trouble !== "nowhere")
    .map(onFrame);
  const isSky = (n: number) => state[n] !== FLOOR || !roofed[n];

  /** The number of the part of the map that each quarter is in, with no way between two parts. */
  function partsWith(barred: readonly DoorPlace[]): Int32Array {
    const near = new Map<number, DoorPlace[]>();
    for (const door of barred) {
      const reach = SQUARE * 1.5;
      const [w, e] = [door.from.x, door.to.x].sort((a, b) => a - b);
      const [n, s] = [door.from.z, door.to.z].sort((a, b) => a - b);
      for (let z = n - reach; z <= s + reach; z += SQUARE)
        for (let x = w - reach; x <= e + reach; x += SQUARE) {
          const at = quarterAt(grid, { x, z });
          if (at >= 0) near.set(at >> 2, [...(near.get(at >> 2) ?? []), door]);
        }
    }
    const part = new Int32Array(state.length).fill(-1);
    for (let first = 0, own = 0; first < state.length; first++) {
      if (state[first] === SOLID || part[first] >= 0) continue;
      part[first] = own;
      const open = [first];
      for (let k = 0; k < open.length; k++) {
        const inWay = near.get(open[k] >> 2);
        for (const next of besides(grid, open[k])) {
          if (next < 0 || state[next] === SOLID || part[next] >= 0) continue;
          if (inWay) {
            const step = [placeOf(grid, open[k]), placeOf(grid, next)] as const;
            if (inWay.some((door) => crosses(door, ...step))) continue;
          }
          part[next] = own;
          open.push(next);
        }
      }
      own++;
    }
    return part;
  }

  const placed = starts
    .map((at) => ({ at, quarter: quarterAt(grid, at) }))
    .filter(({ quarter }) => quarter >= 0 && state[quarter] !== SOLID);
  const out: AirWays<Start> = { shutIn: [], largeShutIn: [] };
  if (placed.length === 0) return out;

  const part = partsWith(doors.filter(isShut));
  const underSky = new Set<number>();
  for (let n = 0; n < part.length; n++)
    if (part[n] >= 0 && isSky(n)) underSky.add(part[n]);
  const free = placed.filter(({ quarter }) => underSky.has(part[quarter]));
  out.shutIn = placed.filter((one) => !free.includes(one)).map(({ at }) => at);
  const other = free.find(
    ({ quarter }) => part[quarter] !== part[free[0].quarter],
  );
  if (other) out.apart = [free[0].at, other.at];

  const inRoom = free.filter(({ quarter }) => !isSky(quarter));
  if (inRoom.length === 0) return out;
  const room = partsWith(doors);
  const tight = doors.filter((one) => isShut(one) || one.clear < 2 * LARGE);
  const hasRoom = (at: MapPoint) =>
    [LARGE, LARGE / 2].every((far) =>
      AROUND.every(({ x, z }) => {
        const n = quarterAt(grid, { x: at.x + x * far, z: at.z + z * far });
        return n < 0 || state[n] !== SOLID;
      }),
    );
  const columns = (grid.across * SQUARE) / APART;
  const rows = (grid.down * SQUARE) / APART;
  /** Whether a large aircraft gets out that starts anywhere in the shape that a quarter is of, and
   *  not past a door of it. */
  function getsOut(start: number): boolean {
    const isIn = (n: number) =>
      room[n] === room[start] && grid.shape[n] === grid.shape[start];
    const seen = new Uint8Array((columns + 1) * (rows + 1));
    const open: MapPoint[] = [];
    const visit = (at: MapPoint) => {
      const key = (at.z / APART) * (columns + 1) + at.x / APART;
      if (seen[key]) return;
      seen[key] = 1;
      if (hasRoom(at)) open.push(at);
    };
    for (let n = 0; n < room.length; n += 4)
      for (let q = 0; q < 4; q++)
        if (isIn(n + q)) {
          const middle = placeOf(grid, n);
          const x = middle.x - (middle.x % SQUARE);
          const z = middle.z - (middle.z % SQUARE);
          // The corner of a square can be past a door, in the next room.
          for (const at of [
            { x, z },
            { x: x + APART, z: z + APART },
          ])
            if (isIn(quarterAt(grid, at))) visit(at);
          break;
        }
    for (let k = 0; k < open.length; k++) {
      const at = open[k];
      const quarter = quarterAt(grid, at);
      if (quarter < 0) continue;
      if (isSky(quarter)) return true;
      for (const [dx, dz] of [
        [APART, 0],
        [-APART, 0],
        [0, APART],
        [0, -APART],
      ]) {
        const next = { x: at.x + dx, z: at.z + dz };
        if (next.x < 0 || next.z < 0) continue;
        if (next.x > columns * APART || next.z > rows * APART) continue;
        if (!tight.some((door) => crosses(door, at, next))) visit(next);
      }
    }
    return false;
  }
  const known = new Map<string, boolean>();
  for (const { at, quarter } of inRoom) {
    const own = `${room[quarter]} ${grid.shape[quarter]}`;
    const gets = known.get(own) ?? getsOut(quarter);
    known.set(own, gets);
    if (!gets) out.largeShutIn.push(at);
  }
  return out;
}
