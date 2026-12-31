/**
 * The pieces that the drawn rooms of a map come to (issue #7504): walls, deck edges, hulls,
 * corners, posts, doors and roof parts. None of them is saved. They are worked out from the grid
 * that the ground is made from, so a piece is where its wall is.
 *
 * A corner takes one step of each edge that meets there, and a bay two. So whole bays and at most
 * one half bay fill what is between two corners.
 */

import { hashString } from "@/conquest/rng";
import {
  DOOR_STATE_NAMES,
  DOOR_WIDTHS,
  doorPieces,
  type PlacedFeature,
  placedPiece,
} from "@/lego/indoorPieces";
import type { MapPoint, RoomDoor, RoomShape, Rooms } from "./mapDoc";
import { roofParts } from "./roofParts";
import {
  type Corner,
  cornerOf,
  joinedChains,
  placeAt,
  placeKey,
  stepLength,
  turnOf,
  wayOf,
} from "./roomChains";
import {
  type Chain,
  type DoorPlace,
  edgeKind,
  FLOOR,
  isRampart,
  passageWidth,
  quarterAt,
  type RoomGrid,
  type Run,
  type RunSide,
  roomRuns,
  SOLID,
  thinSolid,
} from "./roomGrid";
import { bayPiece, FAMILY, mixFor, type PieceKind } from "./roomMixes";
import { isHall, isRoom, outlineOf, sameSide, signedArea } from "./roomShapes";

/** The steps of a side of a shape that a bay is on. */
export type BaySide = Pick<RunSide, "shape" | "from" | "on" | "at" | "steps">;

export interface RoomPiece {
  /** Its name in `indoorPieces.json`. */
  piece: string;
  /** Its origin and its turn in degrees, as `placedPiece` takes them. */
  x: number;
  z: number;
  rot: number;
  as: "bay" | "half" | "corner" | "end" | "buttress" | "door" | "roof";
  /** What an author changes with a click on it. A bay on the far side of solid is on none. */
  side?: BaySide;
  /** The shape that laid what is on its inner side. */
  shape?: string;
}

/** A bay that an author took away, for a click to find. */
export interface NoBay extends MapPoint {
  side: BaySide;
  rot: number;
}

/** Four corners of a rectangle, in order. */
export type Corners = [MapPoint, MapPoint, MapPoint, MapPoint];

/** What the gadgets of a map have to know of a door (issues #7498 and #7510). */
export interface DoorMade {
  id: string;
  name?: string;
  /** One of `DOOR_STATES`, and `open` for one that this version does not know. */
  state: string;
  /** How wide the way through is, and how high, in elmos. */
  clear: number;
  top: number;
  /** Its line from one end of the opening to the other, through the middle of its frame. */
  from: MapPoint;
  to: MapPoint;
  /** The ground that a leaf or a barrier hides, which is up while the door is shut. */
  leaf: Corners;
  /** Every part that a state of it can show, as features. A mission that shuts a door needs a
   *  leaf that was there all the time, under the floor. Of these, `pieces` has only what the
   *  author's own state shows. */
  parts: {
    leaf: PlacedFeature;
    bar: PlacedFeature;
    lamps: Record<"open" | "shut" | "broken", PlacedFeature>;
  };
}

export interface RoomPieces {
  pieces: RoomPiece[];
  /** The doors that have a place and a frame. */
  doors: DoorMade[];
  noBays: NoBay[];
  /** Ground under what fills a doorway, as high as solid. Where one ends and the next starts, no
   *  sample of the ground is in both, so a leaf that opens takes nothing from beside it. */
  raised: { corners: Corners; as: "filler" | "leaf"; door: string }[];
  /** The doors that no piece fits. */
  missing: { door: string; why: "width" }[];
}

/** What is there in place of a bay that an author took away. A wall has nothing then. */
const NO_BAY = {
  ...{ wall: "plain-a", deck: "rail", hull: "plain", rampart: "plain" },
} as const;
const POST = {
  ...{ wall: "pier", deck: "edge-post" },
  ...{ hull: "hull-post", rampart: "rampart-post" },
} as const;
/** What stands where an edge ends, and how far in from there. */
const END = {
  wall: { piece: "buttress", inset: 10 },
  deck: { piece: "edge-post", inset: 14 },
  hull: { piece: "hull-post", inset: 10 },
  rampart: { piece: "rampart-post", inset: 10 },
} as const;

/** Half the depth of the raised ground under a leaf or a filler. They are 40 deep, and the ground
 *  falls off over the 8 elmos to its next sample. */
const RAISED = 12;

const kindOf = (run: Run): PieceKind | null => {
  const kind = edgeKind(run);
  if (kind === "open" || kind === "cliff") return null;
  return isRampart(run) ? "rampart" : kind;
};

/** The ways that the open edges of floors go from each place where one starts or ends: over a drop,
 *  to land or to the end of the map. */
function openWays(chains: readonly Chain[]): Map<string, number[]> {
  const ways = new Map<string, number[]>();
  for (const run of chains.flatMap(({ runs }) => runs)) {
    if (run.inner !== FLOOR || run.outer === SOLID) continue;
    const way = wayOf(run);
    for (const [at, own] of [
      [run.from, way],
      [run.to, (way + 4) % 8],
    ] as const)
      ways.set(placeKey(at), [...(ways.get(placeKey(at)) ?? []), own]);
  }
  return ways;
}

/** Whether a hull ends at an edge of a floor that is only 45 degrees from it, on its outer side.
 *  A square end would stand on the floor there, so it is cut along the edge. */
function isCutEnd(ways: Map<string, number[]>, run: Run, isStart: boolean) {
  const way = wayOf(run);
  const beside = isStart ? way + 7 : way + 5;
  const at = placeKey(isStart ? run.from : run.to);
  return !!ways.get(at)?.includes(beside % 8);
}

/** Which corners of a chain get a post, because the run between two of them is too short for both.
 *  The least bend goes first: two walls cover a post there best. */
function postsOf(
  { closed, runs }: Chain,
  corners: readonly (Corner | null)[],
): Set<number> {
  const posts = new Set<number>();
  const count = runs.length;
  for (const [n, run] of runs.entries()) {
    const after = (n + 1) % count;
    if (!closed && (n === 0 || n === count - 1)) continue;
    if (run.steps > 1 || posts.has(n) || posts.has(after)) continue;
    const [a, b] = [corners[n], corners[after]];
    if (!a || !b) continue;
    const weight = ({ turn, isInward }: Corner) => turn * 2 + Number(isInward);
    const isLower = weight(a) < weight(b);
    // Two alike: the one at the lower end of the side, so that a mirrored room has the same.
    const isAlike = weight(a) === weight(b);
    posts.add(isLower || (isAlike && !run.sides[0]?.back) ? n : after);
  }
  return posts;
}

/** Room for one bay on a run. */
interface Slot {
  at: number;
  steps: 1 | 2;
}

/** Whole bays between two steps of a run, and one half bay at `halfAt` if they do not fill it. */
export function fillRun(
  start: number,
  end: number,
  halfAt: "start" | "end",
): Slot[] {
  const slots: Slot[] = [];
  let at = start;
  const isOdd = (end - start) % 2 === 1;
  if (isOdd && halfAt === "start") slots.push({ at: at++, steps: 1 });
  for (; at + 2 <= end; at += 2) slots.push({ at, steps: 2 });
  if (at < end) slots.push({ at, steps: 1 });
  return slots;
}

/** What a side is called in the hash. The left of a hall is the right of its mirrored copy, so the
 *  two sides of a hall have the same bays. */
const sideLook = ({ from, on = "" }: Pick<RunSide, "from" | "on">) =>
  `${from} ${on === "right" ? "left" : on}`;

/** What a shape is called in the hash: copies that a symmetry made are called the same. */
const lookOf = (shape: RoomShape | undefined) => shape?.group ?? shape?.id;

/** The side that decides at which end of a run the count of bays starts. */
function mainSide(run: Run, looks: ReadonlyMap<string, string | undefined>) {
  let best: RunSide | undefined;
  const rank = (side: RunSide) =>
    `${looks.get(side.shape)} ${sideLook(side)} ${String(side.at).padStart(6, "0")}`;
  for (const side of run.sides)
    if (
      !best ||
      side.steps > best.steps ||
      (side.steps === best.steps && rank(side) < rank(best))
    )
      best = side;
  return best;
}

/** The side that a step of a run is on, and which step of the side it is. */
function sideAt({ sides }: Run, step: number): BaySide | undefined {
  const side = sides.find(
    ({ into, steps }) => step >= into && step < into + steps,
  );
  if (!side) return undefined;
  const by = step - side.into;
  const at = side.back ? side.at + side.steps - 1 - by : side.at + by;
  const { shape, from, on } = side;
  return { shape, from, ...(on !== undefined && { on }), at, steps: 1 };
}

const isSameSide = (a: BaySide | undefined, b: BaySide | undefined) =>
  !!a && !!b && a.shape === b.shape && sameSide(a, b);

/** The side of a slot. Where two sides meet in it, that of its first step in the count. */
function sideOf(run: Run, { at, steps }: Slot, isBack: boolean) {
  const all = [sideAt(run, at), steps === 2 ? sideAt(run, at + 1) : undefined];
  const [a, b] = isBack && steps === 2 ? all.reverse() : all;
  if (isSameSide(a, b) && a && b)
    return { ...a, at: Math.min(a.at, b.at), steps: 2 };
  return a ?? b;
}

/** Whether a light on a side of a room is red. In a dim base it is on sides that follow each other,
 *  up to half of the way round. The rest of the room stays dark, so that a red unit is easy to
 *  find in it. A hall has none. */
function isRedSide(
  shape: RoomShape | undefined,
  { from, on }: BaySide,
  chance: number,
): boolean {
  if (!shape || !isRoom(shape)) return false;
  const { sides } = outlineOf(shape);
  const longs = sides.map(
    ({ start, end, dir }) => (end - start) * Math.hypot(dir.x, dir.z),
  );
  let left = longs.reduce((sum, long) => sum + long, 0) / 2;
  const first = Math.floor(chance * sides.length);
  for (let n = 0; n < sides.length; n++) {
    const at = (first + n) % sides.length;
    left -= longs[at];
    if (left < 0) return false;
    if (sameSide(sides[at], { from, on })) return true;
  }
  return false;
}

/** The sides of the ground that a door raises, each from the middle of the door to its end. */
interface DoorGround {
  /** Where the leaf ends and what fills the rest starts, and where that ends. */
  beside: number;
  long: number;
  place: (along: number, front: number) => MapPoint;
}

/** The ground of a door from `a` to `b` along its line, and how far it goes to the front and to
 *  the back of that. */
const acrossDoor = (
  { place }: DoorGround,
  [a, b]: readonly [number, number],
  [front, back]: readonly [number, number] = [RAISED, RAISED],
): Corners => [
  ...([place(a, front), place(b, front)] as const),
  ...([place(b, -back), place(a, -back)] as const),
];

/** Whether a feature at a place would stand higher when that ground is up. The engine takes the
 *  height at the feature's origin, between the four points of the heightmap round it. */
function isLifted(corners: Corners, { x, z }: MapPoint): boolean {
  // A map keeps two decimals of a place, so one on a line of points can be a little beside it.
  const beside = 0.02;
  const around = (v: number) => {
    const low = Math.floor((v + beside) / 8) * 8;
    return v - low > beside ? [low, low + 8] : [low];
  };
  return around(z).some((pz) =>
    around(x).some((px) => {
      const turns = corners.map((a, n) => {
        const b = corners[(n + 1) % 4];
        return (b.x - a.x) * (pz - a.z) - (b.z - a.z) * (px - a.x);
      });
      return turns.every((t) => t > -1e-3) || turns.every((t) => t < 1e-3);
    }),
  );
}

const featureOf = ({ piece, x, z, rot }: RoomPiece) =>
  placedPiece(piece, { x, z }, rot)[0];

interface Base {
  rooms: Rooms;
  grid: RoomGrid;
  /** All ground that the doors raise. */
  raised: Corners[];
  ways: Map<string, number[]>;
  shapes: ReadonlyMap<string, RoomShape>;
  looks: ReadonlyMap<string, string | undefined>;
}

/** Adds the pieces of one chain. */
function dressChain(
  chain: Chain,
  { rooms, grid, raised, ways, shapes, looks }: Base,
  out: RoomPieces,
) {
  const { closed, runs } = chain;
  if (!kindOf(runs[0])) return;
  const seed = String(rooms.seed ?? 1);
  const chance = (name: string) => hashString(`${seed} ${name}`) / 2 ** 32;
  const corners = runs.map((run, n) => {
    const before = n > 0 ? runs[n - 1] : closed ? runs.at(-1) : undefined;
    return before ? cornerOf(before, run) : null;
  });
  const posts = postsOf(chain, corners);
  const isFit = (corner: Corner, run: Run) =>
    corner.turn <= (kindOf(run) === "wall" ? 135 : 90);
  /** Whether one kind of edge ends at the start of a run and another starts. */
  const isSeam = (n: number) =>
    !!corners[n] &&
    kindOf(runs[n]) !== kindOf(runs[(n + runs.length - 1) % runs.length]);
  for (const [n, corner] of corners.entries())
    if (corner && (!isFit(corner, runs[n]) || isSeam(n))) posts.add(n);
  const ownerAt = (run: Run, step: number) => {
    const at = placeAt(run.from, wayOf(run), step * stepLength(run), 1);
    const quarter = quarterAt(grid, at);
    return quarter < 0 ? undefined : rooms.shapes[grid.shape[quarter]]?.id;
  };

  for (const [n, run] of runs.entries()) {
    const kind = kindOf(run);
    if (!kind) continue;
    const way = wayOf(run);
    const rot = turnOf(way);
    const size = stepLength(run);
    const after = (n + 1) % runs.length;
    const hasNext = closed || n < runs.length - 1;
    const put = (
      piece: string,
      as: RoomPiece["as"],
      along: number,
      more: Partial<RoomPiece> = {},
    ) => {
      const shape = more.shape ?? ownerAt(run, along / size);
      const made: RoomPiece = {
        ...{ piece, ...placeAt(run.from, way, along), rot, as },
        ...(shape !== undefined && { shape }),
        ...more,
      };
      if (as === "bay" || as === "buttress") {
        const at = featureOf(made);
        if (raised.some((corners) => isLifted(corners, at))) return false;
      }
      out.pieces.push(made);
      return true;
    };

    const corner = corners[n];
    const before = runs[(n + runs.length - 1) % runs.length];
    if (corner) {
      const shape = ownerAt(before, before.steps - 0.5);
      const isPost = posts.has(n);
      // A post looks to the inner side from between its two edges.
      const half = ((corner.isInward ? 1 : -1) * corner.turn) / 2;
      put(
        // That of a hull is deep enough for the end of a rampart too.
        isPost
          ? isSeam(n)
            ? POST.hull
            : POST[kind]
          : `${FAMILY[kind]}-corner-${corner.name}`,
        "corner",
        0,
        {
          rot: turnOf(wayOf(before)) - (isPost ? half : 0),
          ...(shape !== undefined && { shape }),
        },
      );
    }
    let start = corner && !posts.has(n) ? 1 : 0;
    let end = run.steps - (hasNext && !posts.has(after) ? 1 : 0);
    const letter = run.slanted ? "d" : "o";
    const isCut = (isStart: boolean) =>
      (kind === "hull" || kind === "rampart") &&
      end > start &&
      isCutEnd(ways, run, isStart);
    if (!corner && isCut(true)) {
      put(`${FAMILY[kind]}-start-${letter}`, "end", 0);
      start++;
    } else if (!corner) put(END[kind].piece, "end", END[kind].inset);
    if (!hasNext && isCut(false)) {
      put(`${FAMILY[kind]}-end-${letter}`, "end", run.steps * size);
      end--;
    } else if (!hasNext)
      put(END[kind].piece, "end", run.steps * size - END[kind].inset);
    if (end <= start) continue;
    const main = mainSide(run, looks);
    const owner = shapes.get(ownerAt(run, run.steps / 2) ?? "");
    // Nothing says which way the far side of solid counts, but a mirrored room has its corners
    // the other way round.
    const isBack = main
      ? main.back === true
      : !!owner && isRoom(owner) && signedArea(owner.corners) < 0;
    const slots = fillRun(start, end, isBack ? "end" : "start");
    if (isBack) slots.reverse();

    const bays = slots.map((slot, order) => {
      const side = sideOf(run, slot, isBack);
      const own = side && shapes.get(side.shape);
      const choice = side && choiceFor(own, side);
      return { slot, side, own, choice, order };
    });
    // What coilbox picks, as if the author had chosen none. So a choice changes only its own bay.
    let last: string | undefined;
    const names = bays.map(({ slot, side, own: shape, choice, order }) => {
      const isGone = choice === "none" && kind === "wall";
      if (slot.steps === 1)
        return isGone ? null : `${FAMILY[kind]}-${run.slanted ? "d-" : ""}half`;
      const mix = mixFor(
        ...([kind, run.slanted, rooms.style] as const),
        roomUse(shape ?? owner),
      );
      const name = side
        ? `${looks.get(side.shape)} ${sideLook(side)}`
        : `${lookOf(owner)} ${run.steps}`;
      const count = side ? side.at >> 1 : order;
      const first = Math.floor(chance(name) * mix.length);
      // A side can have steps before its start, which count below 0.
      const next = mix.at((first + count) % mix.length);
      last = next === last ? mix.at((first + count + 1) % mix.length) : next;
      if (isGone) return null;
      const isRed =
        rooms.style === "dim" &&
        kind === "wall" &&
        last?.endsWith("light") &&
        side &&
        isRedSide(shape, side, chance(`${looks.get(side.shape)} red`));
      // Something has to hold on a deck edge.
      const own = choice === "none" ? NO_BAY[kind] : choice;
      return bayPiece(
        kind,
        run.slanted,
        own ?? (isRed ? "alarm" : last) ?? mix[0],
      );
    });

    for (const [k, { slot, side }] of bays.entries()) {
      const name = names[k];
      const as = slot.steps === 2 ? "bay" : "half";
      if (name) {
        const shape = ownerAt(run, slot.at + slot.steps / 2);
        const isPut = put(name, as, slot.at * size, {
          ...(side && { side }),
          ...(shape !== undefined && { shape }),
        });
        // A door hides the middle of this one, and its ground would lift it. Those of two halves
        // are beside that ground.
        if (!isPut)
          for (const at of [slot.at, slot.at + 1]) {
            const own = sideAt(run, at);
            const half = `${FAMILY[kind]}-${run.slanted ? "d-" : ""}half`;
            put(half, "half", at * size, { ...(own && { side: own }) });
          }
        continue;
      }
      if (side)
        out.noBays.push({
          ...placeAt(run.from, way, (slot.at + slot.steps / 2) * size),
          ...{ side, rot },
        });
      // The walls beside it have no face at their ends.
      const [low, high] = isBack ? [k + 1, k - 1] : [k - 1, k + 1];
      if (names[low] !== null)
        put("buttress", "end", slot.at * size - END.wall.inset);
      if (names[high] !== null)
        put(
          ...(["buttress", "end"] as const),
          (slot.at + slot.steps) * size + END.wall.inset,
        );
    }

    if (kind !== "wall" || run.slanted) continue;
    const whole = bays.filter(({ slot }) => slot.steps === 2);
    for (const [k, { slot, side }] of whole.entries()) {
      if (whole.length < 4 || k === 0 || k % 3 !== 0) continue;
      const at = bays.findIndex((bay) => bay.slot === slot);
      if (names[at] === null || names[at - 1] === null) continue;
      const name = side
        ? `${looks.get(side.shape)} ${sideLook(side)} ${side.at}`
        : `${run.from.x} ${run.from.z} ${k}`;
      // Some are left out, so that the row is not too even.
      if (chance(name) < 0.25) continue;
      put("buttress", "buttress", (slot.at + (isBack ? 2 : 0)) * size);
    }
  }
}

const roomUse = (shape: RoomShape | undefined) =>
  shape && (isRoom(shape) || isHall(shape)) ? shape.use : undefined;

/** The bay that an author chose for a place, or undefined for none. */
export function choiceFor(
  shape: RoomShape | undefined,
  side: BaySide,
): string | undefined {
  if (!shape || !(isRoom(shape) || isHall(shape))) return undefined;
  return shape.bays?.findLast(
    (one) =>
      sameSide(one, side) && one.at >= side.at && one.at < side.at + side.steps,
  )?.piece;
}

/** What fills the room beside a frame, in elmos. */
const FILLERS = [
  { piece: "door-filler-64", long: 64 },
  { piece: "door-filler", long: 64 * Math.SQRT2 - 64 },
];

/** The pieces that fill `gap` elmos, the narrow ones first. A straight gap is a number of whole
 *  squares, and a slanted one has two narrow ones for each square that its frame is short of. */
function fillersFor(gap: number): typeof FILLERS {
  const [wide, narrow] = FILLERS;
  for (let n = 0; n * narrow.long <= gap + 1; n++) {
    const rest = (gap - n * narrow.long) / wide.long;
    if (Math.abs(rest - Math.round(rest)) < 0.02)
      return [
        ...Array.from({ length: n }, () => narrow),
        ...Array.from({ length: Math.round(rest) }, () => wide),
      ];
  }
  return [];
}

/** The way that a door faces, and its ground. */
function doorGround({ from, to, middle, slanted }: DoorPlace, width: number) {
  let way = wayOf({ from, to });
  // The middle of the line from end to end is in front of a frame in an opening.
  const line = { x: (from.x + to.x) / 2, z: (from.z + to.z) / 2 };
  const right = placeAt({ x: 0, z: 0 }, way, 0, 1);
  const isBehind =
    (middle.x - line.x) * right.x + (middle.z - line.z) * right.z > 1;
  if (isBehind) way = (way + 4) % 8;
  const frame = passageWidth(width);
  const open = Math.hypot(to.x - from.x, to.z - from.z);
  const filled = fillersFor((open - frame) / 2).reduce(
    (sum, { long }) => sum + long,
    0,
  );
  const ground: DoorGround = {
    // The posts of a slanted door are behind its jambs, so ground keeps units out of those.
    beside: slanted ? width / 2 + 8 : frame / 2,
    long: frame / 2 + filled,
    place: (along, front) => placeAt(middle, way, along, front),
  };
  return { way, frame, open, ground };
}

function dressDoor(
  door: DoorPlace,
  { name, width }: Pick<RoomDoor, "name" | "width">,
  out: RoomPieces,
) {
  if (door.trouble === "nowhere") return;
  if (!DOOR_WIDTHS.includes(width)) {
    out.missing.push({ door: door.id, why: "width" });
    return;
  }
  const { middle } = door;
  const { way, frame, open, ground } = doorGround(door, width);
  const { beside, long } = ground;
  const features = out.pieces
    .map(featureOf)
    .filter(({ x, z }) => Math.hypot(x - middle.x, z - middle.z) < long + 32);
  /** The ground between two places on its line. A corner of the walls can be so close that it would
   *  be lifted, and then the ground on that side of the line ends before it. Half of it always
   *  stays, so that no way is left beside it. */
  const groundOf = (span: readonly [number, number]) => {
    const depth: [number, number] = [RAISED, RAISED];
    const line = ground.place(0, 0);
    const ahead = ground.place(0, 1);
    for (const at of features) {
      const front =
        (at.x - line.x) * (ahead.x - line.x) +
        (at.z - line.z) * (ahead.z - line.z);
      const side = front > 0 ? 0 : 1;
      while (depth[side] > 0 && isLifted(acrossDoor(ground, span, depth), at))
        depth[side]--;
    }
    return acrossDoor(ground, span, depth);
  };
  const rot = turnOf(way);
  const put = (piece: string, along: number) => {
    const at = placeAt(middle, way, along);
    out.pieces.push({ piece, ...at, rot, as: "door", shape: door.shape });
  };
  const raise = (corners: Corners, as: "filler" | "leaf") =>
    out.raised.push({ corners, as, door: door.id });
  const state =
    DOOR_STATE_NAMES.find((known) => known === door.state) ?? "open";
  for (const piece of doorPieces(width, state)) put(piece, 0);
  const leaf = groundOf([1 - beside, beside - 1]);
  if (state === "shut") raise(leaf, "leaf");
  const part = (kind: string) =>
    placedPiece(`door-${width}-${kind}`, middle, rot)[0];
  out.doors.push({
    ...{ id: door.id, ...(name !== undefined && { name }), state },
    ...{ clear: door.clear, top: door.top },
    from: placeAt(middle, way, -open / 2),
    to: placeAt(middle, way, open / 2),
    leaf,
    parts: {
      ...{ leaf: part("leaf"), bar: part("bar") },
      lamps: {
        open: part("lamp-open"),
        shut: part("lamp-shut"),
        broken: part("lamp-broken"),
      },
    },
  });
  let at = frame / 2;
  for (const { piece, long: own } of fillersFor((open - frame) / 2)) {
    for (const side of [-1, 1]) put(piece, side * (at + own / 2));
    at += own;
  }
  if (at === beside) return;
  raise(groundOf([-at, -beside]), "filler");
  raise(groundOf([beside, at]), "filler");
}

/** The pieces for the rooms that a grid was made from. */
export function roomPieces(grid: RoomGrid, rooms: Rooms): RoomPieces {
  const out: RoomPieces = {
    ...{ pieces: [], doors: [], noBays: [], raised: [], missing: [] },
  };
  const chains = roomRuns(grid, rooms);
  const saved = new Map(
    rooms.shapes.flatMap((shape) =>
      isRoom(shape) || isHall(shape)
        ? (shape.doors ?? []).map((door) => [door.id, door] as const)
        : [],
    ),
  );
  const raised = grid.doors.flatMap((door) => {
    const width = saved.get(door.id)?.width ?? 0;
    if (door.trouble === "nowhere" || !DOOR_WIDTHS.includes(width)) return [];
    const { ground } = doorGround(door, width);
    return [acrossDoor(ground, [-ground.long, ground.long])];
  });
  const base: Base = {
    ...{ rooms, grid, raised, ways: openWays(chains) },
    shapes: new Map(rooms.shapes.map((shape) => [shape.id, shape])),
    looks: new Map(rooms.shapes.map((shape) => [shape.id, lookOf(shape)])),
  };
  for (const chain of joinedChains(chains, thinSolid(grid)))
    dressChain(chain, base, out);
  for (const door of grid.doors)
    dressDoor(door, saved.get(door.id) ?? { width: 0 }, out);
  const solid = chains
    .flatMap(({ runs }) => runs)
    .filter(({ inner, outer }) => inner === SOLID || outer === SOLID);
  out.pieces.push(
    ...roofParts(
      grid,
      solid,
      rooms.seed ?? 1,
      rooms.shapes.map(({ id }) => id),
    ),
  );
  return out;
}
