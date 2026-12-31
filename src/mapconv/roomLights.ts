/**
 * The light on the floors of rooms (issue #7505). A light on open floor with no lamp near it looks
 * like a painted disc, so each one starts at a lamp that is there: a light bay of a wall, a post
 * of a deck, or a prop. A lamp counts by the name of its feature, so one that an author placed, moved or
 * deleted counts as one of Furnish does.
 *
 * `room_ground.rs` draws them: how light falls off, and that it stops at walls. In a room with
 * `lamps: false` the lamps light nothing. The `lights` of a room are there beside those of its lamps.
 */

import { indoorPiece, pieceOfFeature } from "@/lego/indoorPieces";
import { originOf } from "./indoorFeatures";
import type { MapFeature, MapPoint, Rooms } from "./mapDoc";
import { FLOOR, laidBy, quarterAt, type RoomGrid, stateAt } from "./roomGrid";
import type { RoomPieces } from "./roomPieces";
import { isHall, isRoom } from "./roomShapes";

/** Ordinary and energy are the two light colours of a style, and alarm is red in all of them. Edge is
 *  that of the posts of a deck. */
export const LIGHTS = ["ordinary", "energy", "alarm", "edge"] as const;
export type LightColour = (typeof LIGHTS)[number];

/** A light as Rust takes it, in elmos. */
export interface PlacedLight {
  from: [number, number];
  /** The other end of a line of light. Absent for one that is round. */
  to?: [number, number];
  /** Above the floor. */
  height: number;
  reach: number;
  /** 1 for the strongest lamp. */
  strength: number;
  colour: LightColour;
}

interface Lamp {
  /** What the id of its lit part starts with. The height of the lamp is that of the part. */
  part: string;
  /** The least height, where the part starts at the floor. */
  high?: number;
  /** Half the length of a light bay. */
  half?: number;
  /** How far in front of the line of a wall it lights from, where that is not at its part. */
  front?: number;
  reach: number;
  strength: number;
  colour: LightColour;
}

const POST = { front: 0, reach: 150, strength: 0.8, colour: "edge" } as const;
const SMALL = { reach: 130, strength: 0.3, colour: "energy" } as const;

/** What gives light, from the mockups. A door gives none, because a mission can change it. */
const LAMPS: Readonly<Record<string, Lamp>> = {
  "wall-light": {
    ...{ part: "wall-panel-light", half: 23, front: 11 },
    ...{ reach: 330, strength: 0.5, colour: "ordinary" },
  },
  "wall-d-light": {
    ...{ part: "wall-panel-light", half: 34, front: 11 },
    ...{ reach: 330, strength: 0.5, colour: "ordinary" },
  },
  "wall-alarm": {
    ...{ part: "light-plate", half: 23, front: 11 },
    ...{ reach: 360, strength: 1, colour: "alarm" },
  },
  "wall-d-alarm": {
    ...{ part: "light-plate", half: 34, front: 11 },
    ...{ reach: 360, strength: 1, colour: "alarm" },
  },
  "wall-screen": {
    ...{ part: "wall-panel-screen", half: 17, front: 11 },
    ...{ reach: 110, strength: 0.12, colour: "energy" },
  },
  "edge-low": {
    ...{ part: "light-strip-56", half: 28 },
    ...{ reach: 90, strength: 0.5, colour: "edge" },
  },
  "edge-d-low": {
    ...{ part: "light-strip-80", half: 40 },
    ...{ reach: 90, strength: 0.5, colour: "edge" },
  },
  "edge-mast": { ...POST, part: "lamp-head" },
  "edge-post": { ...POST, part: "lens" },
  "edge-tower": { ...POST, part: "lamp-cap" },
  bollard: { ...POST, part: "lens" },
  ...Object.fromEntries(
    ["o90", "d90", "od45", "do45"].flatMap((turn) => [
      [`edge-corner-in-${turn}`, { ...POST, part: "lens" }],
      [`edge-corner-out-${turn}`, { ...POST, part: "lamp-cap" }],
    ]),
  ),
  "light-post": {
    ...{ part: "lamp-post", reach: 230, strength: 0.5, colour: "ordinary" },
  },
  "lamp-mast": {
    ...{ part: "lamp-head", front: 26 },
    ...{ reach: 330, strength: 0.6, colour: "ordinary" },
  },
  pylon: {
    ...{ part: "lamp-head", reach: 200, strength: 0.4, colour: "ordinary" },
  },
  "emergency-lamp": {
    ...{ part: "lamp-post", reach: 230, strength: 0.5, colour: "alarm" },
  },
  console: { ...SMALL, part: "screen-panel", front: 14 },
  server: { ...SMALL, part: "", front: 14, reach: 110 },
  "tank-big": { ...SMALL, part: "" },
  "tank-pair": { ...SMALL, part: "" },
  "stasis-cell": { ...SMALL, part: "", reach: 120 },
  pad: { ...SMALL, part: "", reach: 110, strength: 0.25 },
  "holo-table": { ...SMALL, part: "", reach: 170, strength: 0.4 },
  "ring-set": { ...SMALL, part: "", reach: 300, strength: 0.4 },
  core: { ...SMALL, part: "crystal", high: 30, reach: 400, strength: 0.6 },
};

/** Light bays on one wall with at most two other bays between them make one line. A slanted bay
 *  is 90.5 long. */
const GAP = 2 * 64 * Math.SQRT2 + 40;
/** Of two lamps of one colour this close to each other, the weaker one gives no light. */
const NEAR = 128;

/** Something with a lamp: the name of a piece, and where the origin of that is. */
interface Stands extends MapPoint {
  piece: string;
  rot: number;
}

interface Found {
  from: MapPoint;
  to: MapPoint;
  height: number;
  lamp: Lamp;
  /** The place of its shape in the list. */
  shape: number;
  /** For a light bay: along its wall, and which line of all in that direction the wall is on. */
  wall?: { way: MapPoint; line: number };
}

const away = (a: MapPoint, b: MapPoint) => Math.hypot(a.x - b.x, a.z - b.z);

const middleOf = ({ from, to }: Found): MapPoint => ({
  x: (from.x + to.x) / 2,
  z: (from.z + to.z) / 2,
});

/** How far a place is from a line of light. */
function toLine(at: MapPoint, { from, to }: Found): number {
  const [x, z] = [to.x - from.x, to.z - from.z];
  const long = x * x + z * z || 1;
  const t = ((at.x - from.x) * x + (at.z - from.z) * z) / long;
  const n = Math.min(1, Math.max(0, t));
  return away(at, { x: from.x + x * n, z: from.z + z * n });
}

/** The height of the lit part, or of the middle of a piece that glows as a whole. */
function placeIn(piece: string, lamp: Lamp) {
  const { parts } = indoorPiece(piece);
  const lit = lamp.part
    ? parts.find(({ part }) => part.startsWith(lamp.part))
    : undefined;
  if (lamp.part && !lit) throw new Error(`${piece} has no part "${lamp.part}"`);
  const [x, y, z] = lit?.at ?? [0, 30, 0];
  // A post on a corner lights from the corner, whichever way it is turned.
  const isPost = lamp.colour === "edge" && lamp.half === undefined;
  const isMast = piece === "edge-mast";
  return {
    along: isPost && !isMast ? 0 : x,
    height: Math.max(lamp.high ?? 12, y),
    front: lamp.front ?? z,
  };
}

function lampAt(grid: RoomGrid, { piece, x, z, rot }: Stands): Found | null {
  const lamp = Object.hasOwn(LAMPS, piece) ? LAMPS[piece] : undefined;
  if (!lamp) return null;
  const { along, height, front } = placeIn(piece, lamp);
  const angle = (rot * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const at = (u: number, v: number): MapPoint => ({
    x: x + u * cos + v * sin,
    z: z + v * cos - u * sin,
  });
  // The floor that it lights is in front of it. A post on a corner has it on some side.
  const isOn = [at(along, front + 8), at(along, front + 24)].concat(
    [0, 1, 2, 3].map((n) => ({
      x: x + (n % 2 ? 24 : -24),
      z: z + (n < 2 ? 24 : -24),
    })),
  );
  const floor = isOn.find((one) => stateAt(grid, one) === FLOOR);
  if (!floor) return null;
  const half = lamp.half ?? 0;
  return {
    from: at(along - half, front),
    to: at(along + half, front),
    ...{ height, lamp, shape: grid.shape[quarterAt(grid, floor)] },
    ...(half > 0 && {
      wall: { way: { x: cos, z: 0 - sin }, line: x * sin + z * cos },
    }),
  };
}

/** Whether the wall goes on between two light bays, with no doorway in it. */
function isWhole(grid: RoomGrid, a: MapPoint, b: MapPoint, way: MapPoint) {
  const long = away(a, b);
  for (let far = 8; far < long; far += 16) {
    const at = {
      // The line of the wall is 11 behind the lamps.
      x: a.x + way.x * far + way.z * 24,
      z: a.z + way.z * far - way.x * 24,
    };
    if (stateAt(grid, at) === FLOOR) return false;
  }
  return true;
}

/** The light bays of each wall as lines. */
function joined(grid: RoomGrid, bays: Found[]): Found[] {
  const on = (one: Found, at: MapPoint) =>
    at.x * (one.wall?.way.x ?? 0) + at.z * (one.wall?.way.z ?? 0);
  const walls = new Map<string, Found[]>();
  for (const bay of bays) {
    if (!bay.wall) continue;
    const { way, line } = bay.wall;
    const key = [
      ...[bay.shape, bay.lamp.colour, bay.lamp.strength],
      ...[Math.round(way.x * 4), Math.round(way.z * 4), Math.round(line)],
    ].join();
    walls.set(key, [...(walls.get(key) ?? []), bay]);
  }
  return [...walls.values()].flatMap((wall) => {
    const lines: Found[] = [];
    for (const bay of wall.toSorted((a, b) => on(a, a.from) - on(b, b.from))) {
      const last = lines.at(-1);
      const isNext =
        last?.wall &&
        on(bay, bay.from) - on(last, last.to) < GAP &&
        isWhole(grid, last.to, bay.from, last.wall.way);
      if (last && isNext) lines[lines.length - 1] = { ...last, to: bay.to };
      else lines.push(bay);
    }
    return lines;
  });
}

/** All lamps of a map, also those in a room whose lamps are off. */
function lampsOn(
  grid: RoomGrid,
  { pieces }: Pick<RoomPieces, "pieces">,
  features: readonly MapFeature[],
): Found[] {
  const stands: Stands[] = [
    ...pieces,
    ...features.flatMap((feature) => {
      const piece = pieceOfFeature(feature.name);
      if (!piece) return [];
      return [
        { ...originOf(feature, piece), piece: piece.name, rot: feature.rot },
      ];
    }),
  ];
  return stands.flatMap((one) => lampAt(grid, one) ?? []);
}

/** The places in the list of the shapes that have a lamp. */
export const shapesWithLamps = (
  ...of: Parameters<typeof lampsOn>
): ReadonlySet<number> => new Set(lampsOn(...of).map(({ shape }) => shape));

const whole = (n: number) => Math.round(n * 10) / 10 + 0;
const pair = ({ x, z }: MapPoint): [number, number] => [whole(x), whole(z)];

/** The lights of a map with rooms. */
export function roomLights(
  grid: RoomGrid,
  rooms: Rooms,
  pieces: Pick<RoomPieces, "pieces">,
  features: readonly MapFeature[],
): PlacedLight[] {
  const off = new Set(
    rooms.shapes.flatMap((shape, n) =>
      (isRoom(shape) || isHall(shape)) && shape.lamps === false ? [n] : [],
    ),
  );
  const found = lampsOn(grid, pieces, features).filter(
    ({ shape }) => !off.has(shape),
  );
  const lines = joined(
    grid,
    found.filter(({ wall }) => wall),
  );
  // The strongest first. Of two alike the order may not hang on which is first in a list, as a
  // mirrored map has its lamps in another one, so both stay.
  const kept = [...lines];
  const round = found
    .filter(({ wall }) => !wall)
    .toSorted((a, b) => b.lamp.strength - a.lamp.strength);
  for (const one of round) {
    const isOver = kept.some(
      (other) =>
        other.lamp.colour === one.lamp.colour &&
        other.lamp.strength > one.lamp.strength &&
        toLine(middleOf(one), other) < NEAR,
    );
    if (!isOver) kept.push(one);
  }
  const lamps = kept.map(
    ({ from, to, height, lamp, wall }): PlacedLight => ({
      from: pair(from),
      ...(wall && { to: pair(to) }),
      ...{ height, reach: lamp.reach, strength: lamp.strength },
      colour: lamp.colour,
    }),
  );
  const own = rooms.shapes.flatMap((shape): PlacedLight[] => {
    if ((!isRoom(shape) && !isHall(shape)) || laidBy(shape) !== FLOOR)
      return [];
    return (shape.lights ?? []).flatMap(({ x, z, reach, strength, colour }) => {
      const is = LIGHTS.find((one) => one === colour);
      return is
        ? [{ from: pair({ x, z }), height: 40, reach, strength, colour: is }]
        : [];
    });
  });
  return [...lamps, ...own];
}
