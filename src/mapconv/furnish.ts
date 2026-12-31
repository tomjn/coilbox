/**
 * The props that Furnish puts in a room for its use (issue #7500). They become ordinary features
 * of the map, so an author moves or deletes them like any other. Nothing is furnished unasked.
 *
 * Props stand in groups along the walls and deck edges, each group at a slot of its side. What is
 * at a slot hangs on the seed, the shape and the side, so the same room gets the same props, and
 * a slot that has something on it stays as it is.
 */

import { hashString } from "@/conquest/rng";
import {
  type IndoorPiece,
  indoorPiece,
  pieceOfFeature,
} from "@/lego/indoorPieces";
import { isVent } from "./featureEdits";
import { placeOf, withBlocks } from "./indoorFeatures";
import { AROUND_SPOT } from "./indoorSpots";
import type { MapDoc, MapFeature, MapPoint } from "./mapDoc";
import { joinedChains, placeAt, turnOf, wayOf } from "./roomChains";
import { gridOf } from "./roomDraw";
import { middleOfShape } from "./roomEdits";
import {
  edgeKind,
  FLOOR,
  LAND,
  quarterAt,
  type RoomGrid,
  type Run,
  roomRuns,
  stateAt,
} from "./roomGrid";
import { type RoomStyle, styleOf } from "./roomGround";
import { ROOM_USES, type RoomUse } from "./roomMixes";
import { isHall, isRoom } from "./roomShapes";
import {
  isOwnImage,
  mirrored,
  mirroredFeature,
  type Symmetry,
} from "./symmetry";

/** One kind of prop, and how many of it stand side by side. */
type Group = readonly [piece: string, count: number];

const GROUPS: Record<RoomUse, readonly Group[]> = {
  command: [
    ["console", 3],
    ["server", 2],
    ["console", 2],
    ["light-post", 1],
  ],
  hangar: [
    ["crates", 2],
    ["ammo-rack", 2],
    ["lamp-mast", 1],
    ["crates", 1],
  ],
  lab: [
    ["tank-big", 2],
    ["server", 2],
    ["tank-pair", 2],
    ["console", 2],
    ["lab-panel", 1],
  ],
  storage: [
    ["crates", 3],
    ["crates", 2],
    ["light-post", 1],
    ["ammo-rack", 2],
  ],
  hall: [["light-post", 1]],
};

/** What a style has in place of a prop that does not suit it. */
const INSTEAD: Record<RoomStyle, Readonly<Record<string, string>>> = {
  military: {},
  flagship: {
    ...{ "ammo-rack": "stasis-cell", "lamp-mast": "light-post" },
    ...{ "tank-big": "stasis-cell", "tank-pair": "stasis-cell" },
  },
  research: { "ammo-rack": "server", "lamp-mast": "light-post" },
  dim: { "light-post": "emergency-lamp", "lamp-mast": "emergency-lamp" },
};
/** A dim base has wreckage in place of some of its props. */
const WRECKS = [
  ...["toppled-crates", "fallen-plates", "wrecked-machine", "fallen-girder"],
];

/** From the middle of one group to that of the next, in elmos. */
const SLOT = 224;
/** From an edge to the back of a prop. The foot of a wall reaches 10. */
const BEHIND = 14;
/** Between two props, and between paint and what is not painted. */
export const APART = 8;
/** How wide the way for a commander is. */
const WAY = 96;
const CELL = 16;
/** How far props keep from a start position, where a player builds first. */
const FROM_START = 192;
/** How far props keep from the line of a door, and from each side of its way. */
const FROM_DOOR = 144;
const BESIDE_DOOR = 32;
/** The least room for a table in the middle. */
const FOR_TABLE = 448;

/** A rectangle along the axes of the map. */
export interface Box {
  x: number;
  z: number;
  wide: number;
  deep: number;
}

export const boxesOf = (features: readonly MapFeature[]): Box[] =>
  withBlocks(features).flatMap(({ name, x, z, rot }): Box[] => {
    const block = /^cbi_block_(\d+)x(\d+)$/.exec(name);
    const piece = pieceOfFeature(name);
    const across = Math.round(rot / 90) % 2 === 1;
    const box = (size: readonly [number, number]) => {
      const [wide, deep] = across ? [size[1], size[0]] : size;
      return [{ x, z, wide: wide * CELL, deep: deep * CELL }];
    };
    if (block) return box([Number(block[1]), Number(block[2])]);
    // The slanted form of a piece blocks nothing itself.
    if (piece && name.endsWith("_slanted")) return [];
    if (piece?.blocks?.length === 1) return box(piece.blocks[0].size);
    // A piece with several rectangles has them as features beside it.
    if (piece?.blocks) return [];
    // Nobody knows here how large another feature is. A plate on the floor is kept free too.
    return [{ x, z, wide: 96, deep: 96 }];
  });

export const meet = (a: Box, b: Box, apart: number) =>
  Math.abs(a.x - b.x) < (a.wide + b.wide) / 2 + apart &&
  Math.abs(a.z - b.z) < (a.deep + b.deep) / 2 + apart;

const awayFrom = (box: Box, { x, z }: MapPoint) =>
  Math.hypot(
    Math.max(0, Math.abs(x - box.x) - box.wide / 2),
    Math.max(0, Math.abs(z - box.z) - box.deep / 2),
  );

/** How far a prop reaches along its wall and out from it. */
function sizeOf({ blocks = [] }: IndoorPiece) {
  const reach = (k: 0 | 1) =>
    Math.max(...blocks.map(({ at, size }) => Math.abs(at[k]) + size[k] * 8));
  return { along: 2 * reach(0), deep: 2 * reach(1) };
}

const isWalkable = (state: number) => state === FLOOR || state === LAND;

/** Where a square as wide as a commander's way fits, and which of those places hang together. */
class Ways {
  private readonly across: number;
  private readonly down: number;
  private readonly free: Uint8Array;
  /** 1 for places beside the room, from where one comes into it. */
  private readonly outside: Uint8Array;
  private readonly from: MapPoint;

  constructor(
    grid: RoomGrid,
    own: { low: MapPoint; high: MapPoint; isIn: (at: MapPoint) => boolean },
    boxes: readonly Box[],
  ) {
    const edge = 2 * WAY;
    this.from = { x: own.low.x - edge, z: own.low.z - edge };
    this.across = Math.ceil((own.high.x + edge - this.from.x) / CELL) + 1;
    this.down = Math.ceil((own.high.z + edge - this.from.z) / CELL) + 1;
    const { across, down } = this;
    const floor = new Uint8Array(across * down);
    for (let j = 0; j < down; j++)
      for (let i = 0; i < across; i++) {
        const at = {
          x: this.from.x + (i + 0.5) * CELL,
          z: this.from.z + (j + 0.5) * CELL,
        };
        floor[j * across + i] = isWalkable(stateAt(grid, at)) ? 1 : 0;
      }
    this.free = new Uint8Array(across * down);
    this.outside = new Uint8Array(across * down);
    const half = WAY / 2 / CELL;
    for (let j = half; j + half <= down; j++)
      for (let i = half; i + half <= across; i++) {
        let fits = 1;
        for (let b = j - half; b < j + half && fits; b++)
          for (let a = i - half; a < i + half && fits; a++)
            fits = floor[b * across + a];
        this.free[j * across + i] = fits;
        this.outside[j * across + i] = own.isIn(this.placeOf(i, j)) ? 0 : 1;
      }
    for (const box of boxes) this.block(box);
  }

  private placeOf = (i: number, j: number): MapPoint => ({
    x: this.from.x + i * CELL,
    z: this.from.z + j * CELL,
  });

  block({ x, z, wide, deep }: Box) {
    const range = (middle: number, size: number, from: number, end: number) => {
      const reach = (size + WAY) / 2 - 0.5;
      return [
        Math.max(0, Math.ceil((middle - reach - from) / CELL)),
        Math.min(end - 1, Math.floor((middle + reach - from) / CELL)),
      ];
    };
    const [west, east] = range(x, wide, this.from.x, this.across);
    const [north, south] = range(z, deep, this.from.z, this.down);
    for (let j = north; j <= south; j++)
      for (let i = west; i <= east; i++) this.free[j * this.across + i] = 0;
  }

  copy(): Ways {
    return Object.assign(Object.create(Ways.prototype), this, {
      free: this.free.slice(),
    });
  }

  /** Which places outside hang together through the room, as a text. */
  joins(): string {
    const part = new Int32Array(this.free.length).fill(-1);
    const names: number[] = [];
    let count = 0;
    for (let start = 0; start < part.length; start++) {
      if (!this.free[start] || part[start] >= 0) continue;
      const open = [start];
      part[start] = count;
      for (let at = open.pop(); at !== undefined; at = open.pop())
        for (const by of [1, -1, this.across, -this.across]) {
          const next = at + by;
          if (!this.free[next] || part[next] >= 0) continue;
          part[next] = count;
          open.push(next);
        }
      count++;
    }
    // By the first place of each part, so that the names do not hang on what else is there.
    const first = new Map<number, number>();
    for (const [at, own] of part.entries())
      if (own >= 0 && this.outside[at]) {
        if (!first.has(own)) first.set(own, at);
        names.push(at, first.get(own) ?? 0);
      }
    return names.join();
  }
}

export interface FurnishOptions {
  width: number;
  height: number;
  symmetry: Symmetry;
  /** Where players start. */
  starts: readonly MapPoint[];
}

/** The features that Furnish adds to the room or hall with this id, and to its mirrored copies. */
export function furniture(
  doc: MapDoc,
  id: string,
  { width, height, symmetry, starts }: FurnishOptions,
): MapFeature[] {
  const { rooms } = doc;
  const shape = rooms?.shapes.find((one) => one.id === id);
  if (!rooms || !shape || (!isRoom(shape) && !isHall(shape))) return [];
  const use = ROOM_USES.find((one) => one === shape.use);
  if (!use) return [];
  // A room without copies that is not on the axis has nothing on the other side.
  const middleOf = middleOfShape(shape);
  const isMirrored =
    rooms.shapes.some(
      (one) => one !== shape && one.group && one.group === shape.group,
    ) ||
    mirrored(middleOf, symmetry, width, height).every((at) =>
      isOwnImage(at, middleOf),
    );
  const folds = isMirrored ? symmetry : "none";
  const style = styleOf(rooms);
  const grid = gridOf(rooms, { width, height });
  const index = rooms.shapes.indexOf(shape);
  const look = `${rooms.seed ?? 1} props ${shape.group ?? shape.id}`;
  const chance = (name: string) => hashString(`${look} ${name}`) / 2 ** 32;

  const isOwn = (at: MapPoint, of = index) => {
    const n = quarterAt(grid, at);
    return n >= 0 && grid.state[n] === FLOOR && grid.shape[n] === of;
  };
  const runs = joinedChains(roomRuns(grid, rooms))
    .flatMap((chain) => chain.runs)
    .filter((run) => ["wall", "deck"].includes(edgeKind(run)));
  const ownerOf = (run: Run, along: number) =>
    grid.shape[quarterAt(grid, placeAt(run.from, wayOf(run), along, 4))];

  // Round a spot is what stands there by itself, and a way to its building has to stay as well.
  const spots = [
    ...doc.metalSpots,
    ...doc.features.filter(({ name }) => isVent(name)),
  ];
  const taken = [
    ...boxesOf(doc.features.filter(({ name }) => !isVent(name))),
    ...spots.map(({ x, z }) => ({
      ...{ x, z, wide: 2 * AROUND_SPOT, deep: 2 * AROUND_SPOT },
    })),
  ];
  const made: MapFeature[] = [];
  /** The ways through each shape that gets something, before and after. */
  const ways = new Map<number, { now: Ways; joins: string }>();
  const waysOf = (of: number) => {
    const known = ways.get(of);
    if (known) return known;
    const low = { x: Number.POSITIVE_INFINITY, z: Number.POSITIVE_INFINITY };
    const high = { x: 0, z: 0 };
    for (let n = 0; n < grid.shape.length; n += 1)
      if (grid.shape[n] === of && grid.state[n] === FLOOR) {
        const square = n >> 2;
        const x = (square % grid.across) * 64;
        const z = Math.floor(square / grid.across) * 64;
        low.x = Math.min(low.x, x);
        low.z = Math.min(low.z, z);
        high.x = Math.max(high.x, x + 64);
        high.z = Math.max(high.z, z + 64);
      }
    const now = new Ways(
      grid,
      { low, high, isIn: (at) => isOwn(at, of) },
      taken,
    );
    const one = { now, joins: now.joins() };
    ways.set(of, one);
    return one;
  };

  const isFree = (box: Box, of: number) => {
    for (const a of [-0.5, 0, 0.5])
      for (const b of [-0.5, 0, 0.5]) {
        const at = { x: box.x + a * box.wide, z: box.z + b * box.deep };
        if (!isOwn(at, of)) return false;
      }
    if (taken.some((other) => meet(box, other, APART))) return false;
    if (starts.some((start) => awayFrom(box, start) < FROM_START)) return false;
    return !grid.doors.some(({ from, to, clear }) => {
      const middle = { x: (from.x + to.x) / 2, z: (from.z + to.z) / 2 };
      const long = Math.hypot(to.x - from.x, to.z - from.z) || 1;
      const [dx, dz] = [(to.x - from.x) / long, (to.z - from.z) / long];
      return [-0.5, 0, 0.5].some((a) =>
        [-0.5, 0, 0.5].some((b) => {
          const x = box.x + a * box.wide - middle.x;
          const z = box.z + b * box.deep - middle.z;
          return (
            Math.abs(x * dx + z * dz) < clear / 2 + BESIDE_DOOR &&
            Math.abs(x * -dz + z * dx) < FROM_DOOR
          );
        }),
      );
    });
  };

  /** Puts a prop and its mirrored copies down, or none of them where one does not fit. */
  const put = (piece: string, at: MapPoint, rot: number): boolean => {
    const name = `cbi_${piece.replaceAll("-", "_")}`;
    const first = { name, ...placeOf(name, at, rot), rot };
    const all = [
      first,
      ...mirroredFeature(first, folds, width, height).map((copy) => ({
        name,
        ...copy,
      })),
    ];
    const boxes = all.map((one) => boxesOf([one]));
    // Two copies can meet on a mirror line.
    for (const [n, own] of boxes.entries())
      for (const other of boxes.slice(n + 1))
        if (own.some((a) => other.some((b) => meet(a, b, APART)))) return false;
    const after = new Map<number, Ways>();
    for (const [n, own] of boxes.entries()) {
      const of = grid.shape[quarterAt(grid, all[n])] ?? -1;
      if (of < 0 || !own.every((box) => isFree(box, of))) return false;
      const now = after.get(of) ?? waysOf(of).now.copy();
      for (const box of own) now.block(box);
      after.set(of, now);
    }
    for (const [of, now] of after)
      if (!keepsJoins(waysOf(of).joins, now)) return false;
    for (const [of, now] of after) waysOf(of).now = now;
    taken.push(...boxes.flat());
    made.push(...all);
    return true;
  };

  if (use === "command" || use === "lab") {
    const middle = middleOf;
    const isWide = [0, 90, 180, 270].every((turn) => {
      const angle = (turn * Math.PI) / 180;
      return isOwn({
        x: middle.x + (Math.cos(angle) * FOR_TABLE) / 2,
        z: middle.z + (Math.sin(angle) * FOR_TABLE) / 2,
      });
    });
    if (isWide && isRoom(shape)) put("holo-table", middle, 0);
  }

  const groups = GROUPS[use];
  for (const run of runs) {
    const way = wayOf(run);
    const long = Math.hypot(run.to.x - run.from.x, run.to.z - run.from.z);
    const slots = Math.floor(long / SLOT);
    const side = `${run.from.x},${run.from.z}`;
    const start = Math.floor(chance(side) * groups.length);
    for (let n = 0; n < Math.max(1, slots); n++) {
      const middle = slots > 0 ? ((n + 0.5) * long) / slots : long / 2;
      if (long < 128 || ownerOf(run, middle) !== index) continue;
      const [asked, count] = groups[(start + n) % groups.length];
      const isWreck = style === "dim" && chance(`${side} wreck ${n}`) < 0.35;
      // In turn, so that no two of a side are alike.
      const wreck = (start + n) % WRECKS.length;
      const piece = isWreck ? WRECKS[wreck] : (INSTEAD[style][asked] ?? asked);
      const { along, deep } = sizeOf(indoorPiece(piece));
      const step = along + APART + 4;
      const all = isWreck ? 1 : count;
      for (let k = 0; k < all; k++) {
        const at = middle + (k - (all - 1) / 2) * step;
        if (at < along / 2 + 24 || at > long - along / 2 - 24) continue;
        put(piece, placeAt(run.from, way, at, BEHIND + deep / 2), turnOf(way));
      }
    }
  }
  return made;
}

/** Whether all that hung together still does. A place that a prop took does not count. */
function keepsJoins(before: string, now: Ways): boolean {
  const was = before === "" ? [] : before.split(",").map(Number);
  const is = now.joins();
  const after = new Map<number, number>();
  const list = is === "" ? [] : is.split(",").map(Number);
  for (let n = 0; n < list.length; n += 2) after.set(list[n], list[n + 1]);
  const groups = new Map<number, number>();
  for (let n = 0; n < was.length; n += 2) {
    const [at, own] = [was[n], was[n + 1]];
    const part = after.get(at);
    if (part === undefined) return false;
    const known = groups.get(own);
    if (known === undefined) groups.set(own, part);
    else if (known !== part) return false;
  }
  return true;
}
