/**
 * Random rooms, halls and doors for tests: the same ones for the same seed. Everything is on
 * the grid, and shapes lie over each other and over the edge of the map as they come.
 */

import type { Hall, Room, RoomDoor, RoomShape, Rooms } from "./mapDoc";
import { doorSides, isSound, SQUARE } from "./roomShapes";

/** Numbers from 0 up to 1 (mulberry32). */
export function randomFrom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

type Random = () => number;

const pick = <T>(random: Random, from: readonly T[]): T =>
  from[Math.floor(random() * from.length)];
const whole = (random: Random, low: number, high: number) =>
  low + Math.floor(random() * (high - low + 1));

interface Size {
  width: number;
  height: number;
}

function randomPlace(random: Random, { width, height }: Size) {
  return {
    x: whole(random, -1, width / SQUARE) * SQUARE,
    z: whole(random, -1, height / SQUARE) * SQUARE,
  };
}

/** A rectangle, one with a notch, or a square on its corner. Some corners are cut. */
function randomRoom(random: Random, size: Size): Room["corners"] {
  const { x, z } = randomPlace(random, size);
  const [w, h] = [whole(random, 1, 9), whole(random, 1, 9)];
  const [u, v] = [whole(random, 1, 5), whole(random, 1, 5)];
  // A square on its corner can also have its corners in the middles of squares.
  const half = pick(random, [0, SQUARE / 2]);
  const places = pick(random, [
    [
      [0, 0],
      [w, 0],
      [w, h],
      [0, h],
    ],
    [
      [0, 0],
      [w, 0],
      [w, h],
      [w + u, h],
      [w + u, h + v],
      [0, h + v],
    ],
    [
      [0, 0],
      [u, u],
      [u - v, u + v],
      [-v, v],
    ],
  ]);
  const isTurned = places[1][1] !== 0;
  return places.map(([i, j], n) => ({
    id: `c${n + 1}`,
    x: x + i * SQUARE + (isTurned ? half : 0),
    z: z + j * SQUARE + (isTurned ? half : 0),
    ...(random() < 0.4 && { cut: whole(random, 1, 4) * SQUARE }),
  }));
}

function randomHall(random: Random, size: Size): Hall["points"] {
  const at = randomPlace(random, size);
  const points = [{ id: "c1", ...at }];
  const count = whole(random, 1, 4);
  for (let n = 0; n < count; n++) {
    const steps = whole(random, 1, 8) * SQUARE;
    at.x += whole(random, -1, 1) * steps;
    at.z += whole(random, -1, 1) * steps;
    points.push({ id: `c${n + 2}`, ...at });
  }
  return points;
}

/** One shape with no doors. */
export function randomShape(random: Random, id: string, size: Size): RoomShape {
  for (;;) {
    const is = pick(random, [
      ...["floor", "floor", "floor", "floor", "floor"],
      ...["solid", "drop", "land"],
    ]);
    const base = {
      ...{ id, is },
      ...(is === "floor" &&
        random() < 0.7 && { border: whole(random, 1, 2) * SQUARE }),
    };
    const shape: RoomShape =
      random() < 0.4
        ? {
            ...{ ...base, kind: "hall", points: randomHall(random, size) },
            width: pick(random, [128, 256, 384]),
          }
        : { ...base, kind: "room", corners: randomRoom(random, size) };
    if (isSound(shape)) return shape;
  }
}

/** Rooms that lie over each other, and with `doors` about one door for each. */
export function randomRooms(
  seed: number,
  size: Size,
  { count = 12, doors = true } = {},
): Rooms {
  const random = randomFrom(seed);
  const shapes = Array.from({ length: count }, (_, n) => {
    const shape = randomShape(random, `s${n + 1}`, size);
    const sides = doorSides(shape);
    if (!doors) return shape;
    const all = Array.from(
      { length: whole(random, 0, 2) },
      (_, m): RoomDoor => {
        const { from, on, end } = pick(random, sides);
        return {
          ...{ id: `s${n + 1}d${m + 1}`, from, ...(on && { on }) },
          ...{ at: whole(random, 0, end), width: pick(random, [96, 192, 320]) },
          state: pick(random, ["open", "shut", "barrier", "broken"]),
        };
      },
    );
    return all.length > 0 ? { ...shape, doors: all } : shape;
  });
  return { height: 64, shapes };
}
