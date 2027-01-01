/**
 * What lies on the floors of rooms and halls (issue #7505): their zones and markings. An author
 * can choose them. Where nothing is chosen, coilbox picks them by the style of the map, the use of
 * the room and the seed, and saves none of that.
 *
 * The props of `furnish.ts` stand along the walls. So zones and markings leave a strip of
 * {@link STRIP} there, and a sign in front of a door lies where Furnish puts nothing.
 *
 * Nothing that is painted here lies under a piece. A row of bays moves along its wall, then to
 * another wall, and only then has fewer bays. A sign goes to another door. A lane and a border may go
 * on under something small, and a zone may have a piece on it but not over its edge.

 *
 * Ties go by the ids of corners, which a mirrored copy has from its original. So both get the same
 * floor, mirrored.
 */

import { hashString } from "@/conquest/rng";
import { isVent } from "./featureEdits";
import { type Cover, coversOf, isCovered, isCrossed } from "./floorCovers";
import { BAY_GAP, LINE, markSize, paintFor, THIN } from "./floorPaint";
import { AROUND_SPOT } from "./indoorSpots";
import type {
  FloorMark,
  FloorZone,
  Hall,
  MapDoc,
  MapPoint,
  Room,
  Rooms,
} from "./mapDoc";
import { gridOf } from "./roomDraw";
import { FLOOR, isInside, laidBy, quarterAt, type RoomGrid } from "./roomGrid";
import { DARK, LIGHT, type RoomStyle, styleOf } from "./roomGround";
import { ROOM_USES, type RoomUse } from "./roomMixes";
import {
  boundsOf,
  directionOf,
  isHall,
  isRoom,
  isSlanted,
  outlineOf,
  placeOn,
  sameSide,
  signedArea,
} from "./roomShapes";

/** What a zone can be laid with. One that this version does not know lays nothing. */
export const ZONES = ["metal", "hexagons", "grate", "inlay"] as const;
export type ZoneKind = (typeof ZONES)[number];

/** A zone as Rust takes it, in places of the map. */
export type PlacedZone = { is: ZoneKind } & (
  | { outline: [number, number][] }
  | { middle: [number, number]; outer: number; inner: number }
);

export interface RoomFloor {
  /** The id of the shape. */
  shape: string;
  /** The floor under everything else. */
  floor: "light" | "dark";
  /** From the bottom to the top. */
  zones: FloorZone[];
  marks: FloorMark[];
}

/** How far zones and markings keep from walls, in elmos: the props of Furnish and what is between
 *  them and the wall are less deep. */
export const STRIP = 96;
/** How far signs reach from a door. Furnish keeps 144 free there. */
const BEFORE_DOOR = 60;
/** The least size of a room that gets anything. */
const LEAST = 256;

/** How much paint each style has. The flagship has none, and research has thin lines and signs only. */
const PAINT: Record<RoomStyle, "all" | "clean" | "none"> = {
  ...{ military: "all", dim: "all", research: "clean", flagship: "none" },
};
const CLEAN = new Set(["bays", "lane", "arrows", "code", "border"]);

/** The uses whose rooms have a dark floor in each style, as in the mockups of #7487. `decks` says
 *  whether every open deck has one too. */
const DARK_FLOORS: Record<
  RoomStyle,
  { rooms: ReadonlySet<RoomUse>; decks: boolean }
> = {
  military: { rooms: new Set(["command", "storage"]), decks: true },
  research: { rooms: new Set(["command", "storage"]), decks: true },
  dim: { rooms: new Set(["command", "storage"]), decks: true },
  flagship: { rooms: new Set(["command", "hangar"]), decks: false },
};

/** The letter of the signs of a room. */
const LETTERS: Record<RoomUse | "deck", string> = {
  ...{ command: "C", hangar: "H", lab: "L", storage: "S", hall: "P" },
  deck: "D",
};

const plus = (a: MapPoint, b: MapPoint, times = 1): MapPoint => ({
  x: a.x + b.x * times,
  z: a.z + b.z * times,
});
const awayFrom = (a: MapPoint, b: MapPoint) => Math.hypot(a.x - b.x, a.z - b.z);
const unit = ({ x, z }: MapPoint): MapPoint => {
  const long = Math.hypot(x, z) || 1;
  return { x: x / long, z: z / long };
};
/** Clockwise by a quarter on the map. */
const rightOf = ({ x, z }: MapPoint): MapPoint => ({ x: 0 - z, z: x });

/** The turn of a marking whose text starts at a wall and goes away from it, along `inward`. */
const turnFrom = (inward: MapPoint) =>
  (Math.round((Math.atan2(-inward.x, inward.z) * 180) / Math.PI) + 360) % 360;

export function toLine(at: MapPoint, a: MapPoint, b: MapPoint): number {
  const [x, z] = [b.x - a.x, b.z - a.z];
  const long = x * x + z * z || 1;
  const t = ((at.x - a.x) * x + (at.z - a.z) * z) / long;
  return awayFrom(at, plus(a, { x, z }, Math.min(1, Math.max(0, t))));
}

/** How far a place is from the edge of a polygon. Below 0 outside of it. */
function depthIn(polygon: readonly MapPoint[], at: MapPoint): number {
  const edge = Math.min(
    ...polygon.map((a, n) => toLine(at, a, polygon[(n + 1) % polygon.length])),
  );
  return isInside(polygon, at) ? edge : -edge;
}

/** A polygon with every side `by` elmos further in, or null where nothing is left of it. */
export function insetBy(
  polygon: readonly MapPoint[],
  by: number,
): MapPoint[] | null {
  const way = signedArea(polygon) > 0 ? 1 : -1;
  let sides = polygon.flatMap((a, n) => {
    const b = polygon[(n + 1) % polygon.length];
    if (a.x === b.x && a.z === b.z) return [];
    const along = unit({ x: b.x - a.x, z: b.z - a.z });
    return [{ along, on: plus(a, rightOf(along), by * way) }];
  });
  // A short side can be gone further in. Then the ones beside it meet.
  while (sides.length >= 3) {
    const corners = sides.map((side, n) => {
      const before = sides.at(n - 1) ?? side;
      const turn =
        before.along.x * side.along.z - before.along.z * side.along.x;
      if (Math.abs(turn) < 1e-6) return side.on;
      const [x, z] = [side.on.x - before.on.x, side.on.z - before.on.z];
      return plus(
        before.on,
        before.along,
        (x * side.along.z - z * side.along.x) / turn,
      );
    });
    const kept = sides.filter(({ along }, n) => {
      const [a, b] = [corners[n], corners[(n + 1) % corners.length]];
      return (b.x - a.x) * along.x + (b.z - a.z) * along.z > 1;
    });
    if (kept.length === sides.length)
      return corners.every((at) => depthIn(polygon, at) > by - 1)
        ? corners
        : null;
    sides = kept;
  }
  return null;
}

/** Places along a closed line, at most 32 elmos apart. */
export const along = (corners: readonly MapPoint[]): MapPoint[] =>
  corners.flatMap((a, n) => {
    const b = corners[(n + 1) % corners.length];
    const parts = Math.max(1, Math.ceil(awayFrom(a, b) / 32));
    return Array.from({ length: parts }, (_, k) => ({
      x: a.x + ((b.x - a.x) * k) / parts,
      z: a.z + ((b.z - a.z) * k) / parts,
    }));
  });

export const circle = (middle: MapPoint, radius: number): MapPoint[] =>
  Array.from({ length: 24 }, (_, n) => ({
    x: middle.x + radius * Math.cos((n * Math.PI) / 12),
    z: middle.z + radius * Math.sin((n * Math.PI) / 12),
  }));

/** What stands or lies on the map that the floors go round. */
export type OnMap = Pick<MapDoc, "features" | "metalSpots">;

interface Size {
  width: number;
  height: number;
}

/** One room or hall while its floor is worked out. */
interface Place {
  shape: Room | Hall;
  style: RoomStyle;
  use?: RoomUse;
  isRoofed: boolean;
  /** Whether a place is on the floor that this shape laid. */
  isOwn: (at: MapPoint) => boolean;
  /** Whether nothing lies there that paint keeps clear of. */
  isFree: (at: MapPoint) => boolean;
  /** What stands or lies on the floors. */
  covers: readonly Cover[];
  /** Those of them that a lane or a border cannot go under. */
  large: readonly Cover[];
  /** Where one comes in through a door: on the edge of the floor, and the way in from there. */
  doors: { at: MapPoint; inward: MapPoint; clear: number; name: string }[];
  /** From 0 to 1, by the seed. */
  chance: (what: string) => number;
  /** The sign of the room, such as S2. */
  sign: string;
  /** The markings that the author chose. Absent where coilbox picks them. */
  given?: readonly FloorMark[];
  /** Whether hexagons lie at its corners where another dark deck beside it has a plate. */
  hasHexagons: boolean;
}

type Found = { zones: FloorZone[]; marks: FloorMark[] };

const zoneOf = (
  is: ZoneKind,
  corners: readonly MapPoint[],
  id: string,
): FloorZone => ({ id, is, kind: "outline", corners: [...corners] });

export const turnedBox = (
  middle: MapPoint,
  way: MapPoint,
  long: number,
  wide: number,
): MapPoint[] => {
  const right = rightOf(way);
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([a, b]) =>
    plus(plus(middle, way, (a * long) / 2), right, (b * wide) / 2),
  );
};

/** The outline of a room, clockwise or not, and its sides with the way in from each. */
function sidesOf(shape: Room) {
  const { polygons, sides } = outlineOf(shape);
  const isClockwise = signedArea(shape.corners) > 0;
  return {
    outline: polygons[0] ?? [],
    isClockwise,
    sides: sides.map((side) => {
      const [from, to] = [placeOn(side, side.start), placeOn(side, side.end)];
      const right = unit(rightOf(side.dir));
      return {
        ...{ from, to, name: `${side.from} ${side.on ?? ""}` },
        ...{ long: awayFrom(from, to), isStraight: !isSlanted(side.dir) },
        inward: isClockwise ? right : { x: 0 - right.x, z: 0 - right.z },
      };
    }),
  };
}

/** A place with paint that also stays away from what lies in front of the doors. */
const offDoors = (place: Place): Place => ({
  ...place,
  isFree: (at) =>
    place.isFree(at) &&
    place.doors.every((door) => awayFrom(door.at, at) > 100),
});

/** How far a band can go on from a place, `half` to each side of its middle, before it comes to the
 *  strip along the next wall. */
function reach(
  { isOwn, isFree, large }: Place,
  from: MapPoint,
  way: MapPoint,
  half: number,
): number {
  const right = rightOf(way);
  const isOn = (far: number) =>
    [0.5 - half, 0, half - 0.5].every((side) => {
      const at = plus(plus(from, way, far), right, side);
      return isOwn(at) && isFree(at);
    });
  let far = 0;
  // Half an elmo short, as a place on the line between two shapes counts for one of them only.
  while (far < 4096 && isOn(far + STRIP + 15.5)) far += 16;
  // It stops before what is too large to go under.
  while (
    far > 0 &&
    isCovered(large, turnedBox(plus(from, way, far / 2), way, far, half * 2))
  )
    far -= 16;
  return Math.max(0, far);
}

function hangar(place: Place): Found {
  const { doors, isOwn, isFree, covers, large, chance } = place;
  const { outline, sides, isClockwise } = sidesOf(place.shape as Room);
  const out: Found = { zones: [], marks: [] };
  const flip = isClockwise ? {} : { flip: true as const };
  const { long: bay } = markSize({ is: "bays" } as FloorMark);
  const isBehindDoor = (side: (typeof sides)[number]) =>
    doors.some(({ at }) => toLine(at, side.from, side.to) < 40);
  // The longest wall without a door. Two that are as long go by the seed.
  const walls = sides
    .filter((side) => !isBehindDoor(side))
    .toSorted(
      (a, b) =>
        Number(b.isStraight) - Number(a.isStraight) ||
        b.long - a.long ||
        chance(a.name) - chance(b.name),
    );
  /** The bays that a wall has room for by its length. */
  const most = ({ long }: (typeof sides)[number]) =>
    Math.min(6, Math.floor((long - 2 * 48 + BAY_GAP) / (bay + BAY_GAP)));
  const rowOf = (count: number) => count * (bay + BAY_GAP) - BAY_GAP;
  /** The middle of a row of whole bays along a wall that nothing covers, as near to the middle of
   *  the wall as there is one. */
  const rowAt = (side: (typeof sides)[number], count: number) => {
    const way = { x: side.inward.z, z: 0 - side.inward.x };
    const middle = plus(side.from, {
      x: (side.to.x - side.from.x) / 2,
      z: (side.to.z - side.from.z) / 2,
    });
    const long = rowOf(count);
    const room = Math.max(0, (side.long - 2 * 48 - long) / 2);
    // Both ways are the other way round in a mirrored copy.
    const first = isClockwise ? 1 : -1;
    for (let step = 0; step * 16 <= room; step += 1)
      for (const by of step ? [first * step, -first * step] : [0]) {
        const at = plus(
          plus(middle, side.inward, STRIP + bay / 2),
          way,
          by * 16,
        );
        // Room to drive in has to be left in front of them.
        const isHome = along(
          turnedBox(plus(at, side.inward, 48), way, long, bay + 96),
        ).every(
          (one) =>
            isOwn(one) &&
            isFree(one) &&
            depthIn(outline, one) > 40 &&
            (by === 0 || offDoors(place).isFree(one)),
        );
        if (isHome && !isCovered(covers, turnedBox(at, way, long, bay)))
          return { at, way };
      }
    return null;
  };
  /** Rather another place along the wall or another wall than fewer bays. */
  const findRow = () => {
    for (let count = Math.max(0, ...walls.map(most)); count > 0; count -= 1)
      for (const side of walls) {
        const row = most(side) >= count ? rowAt(side, count) : null;
        if (row) return { side, count, ...row };
      }
    return null;
  };
  const row = findRow();
  if (row) {
    const { side, count, at, way } = row;
    const turn = turnFrom(side.inward);
    out.marks.push({
      ...{ id: "bays", is: "bays", ...at, turn, count, text: "1" },
    });
    for (let n = 0; n < count; n++)
      out.zones.push({
        ...zoneOf(
          "metal",
          turnedBox(
            plus(at, way, (n - (count - 1) / 2) * (bay + BAY_GAP)),
            way,
            bay,
            bay,
          ),
          `bay${n + 1}`,
        ),
        with: "bays",
      });
    const wide = 96;
    const start = plus(at, side.inward, bay / 2 + 40 + wide / 2);
    const back = { x: 0 - way.x, z: 0 - way.z };
    const [on, off] = [way, back].map((one) =>
      reach(offDoors(place), start, one, wide / 2),
    );
    const isClear = !isCovered(
      large,
      turnedBox(plus(start, way, (on - off) / 2), way, on + off, wide),
    );
    if (on + off >= 256 && isClear) {
      const lane = {
        ...{ ...plus(start, way, (on - off) / 2), turn, ...flip },
        long: on + off,
      };
      // As many arrows as nothing covers, at even distances.
      let count = Math.max(1, Math.floor((on + off) / 256));
      const isHidden = () =>
        Array.from({ length: count }, (_, n) =>
          plus(lane, way, ((n + 0.5) / count - 0.5) * lane.long),
        ).some((one) => isCovered(covers, turnedBox(one, way, 60, 40)));
      while (count > 0 && isHidden()) count -= 1;
      out.zones.push({
        ...zoneOf("metal", turnedBox(lane, way, on + off, wide), "lane"),
        with: "lane",
      });
      out.marks.push(
        { id: "lane", is: "lane", ...lane, wide },
        ...(count > 0
          ? [
              {
                ...{ id: "arrows", is: "arrows", with: "lane", ...lane, count },
                // They go the other way round in a mirrored copy.
                ...(!isClockwise && { turn: (turn + 180) % 360 }),
              },
            ]
          : []),
      );
    }
  }
  for (const { at, inward, clear, name } of doors) {
    const middle = plus(at, inward, 48);
    if (isCovered(covers, turnedBox(middle, rightOf(inward), clear, 40)))
      continue;
    out.marks.push({
      ...{ id: `stripes ${name}`, is: "stripes", ...middle },
      ...{ turn: turnFrom(inward), long: clear, wide: 40, ...flip },
    });
  }
  return out;
}

/** A sign in front of a door. */
const signAt = (
  { at, inward, name }: Place["doors"][number],
  text: string,
  /** White is hard to see on a light floor. */
  colour = "yellow",
): FloorMark => ({
  ...{ id: `code ${name}`, is: "code", ...plus(at, inward, BEFORE_DOOR) },
  ...{ turn: turnFrom(inward), wide: 48, text, colour },
});

const wayOf = (turn: number): MapPoint => {
  const angle = (turn * Math.PI) / 180;
  return { x: Math.cos(angle), z: Math.sin(angle) };
};

/** The box round a sign of two letters. A letter is nearly as wide as it is high. */
const boxOfSign = ({ x, z, turn, wide = 48 }: FloorMark) =>
  turnedBox({ x, z }, wayOf(turn), wide * 1.9, wide);

/** The outline of all that a marking paints. */
export function outlineOfMark(mark: FloorMark): MapPoint[] {
  const { is, x, z, turn, count = 1, text = "" } = mark;
  const { long, wide } = markSize(mark);
  if (is === "border") return mark.corners ?? [];
  if (is === "emblem" || is === "landing") return circle({ x, z }, long / 2);
  if (is === "code")
    return turnedBox({ x, z }, wayOf(turn), wide * 0.95 * text.length, wide);
  const all = is === "bays" ? count * (long + BAY_GAP) - BAY_GAP : long;
  return turnedBox({ x, z }, wayOf(turn), all, wide);
}

/** Whether a marking lies wholly on a plate or wholly beside it. One that runs out over the edge looks
 *  like a slip. */
function isWholeOn(
  mark: FloorMark,
  plate: readonly MapPoint[],
  inner: readonly MapPoint[] = [],
): boolean {
  const own = outlineOfMark(mark);
  if (own.length < 3 || plate.length < 3) return true;
  const isOn = (at: MapPoint) =>
    isInside(plate, at) && !(inner.length > 2 && isInside(inner, at));
  const first = isOn(own[0]);
  return (
    along(own).every((at) => isOn(at) === first) &&
    // None of a small plate, or of a hole, lies inside the marking either.
    ![...along(plate), ...along(inner)].some((at) => isInside(own, at))
  );
}

/** What has to lie wholly on a plate or wholly beside it. */
const WHOLE = new Set(["lane", "arrows", "code", "bays"]);

/** The plates under a row of bays or a lane. */
export function platesOf(mark: FloorMark, is: ZoneKind): FloorZone[] {
  const { id, x, z, turn } = mark;
  const { long, wide } = markSize(mark);
  const way = wayOf(turn);
  const count = mark.is === "bays" ? Math.max(1, mark.count ?? 1) : 1;
  return Array.from({ length: count }, (_, n) => ({
    ...zoneOf(
      is,
      turnedBox(
        plus({ x, z }, way, (n - (count - 1) / 2) * (long + BAY_GAP)),
        way,
        long,
        wide,
      ),
      `${id} ${n + 1}`,
    ),
    with: id,
  }));
}

/** The signs of a room in front of its doors, but for those that something covers. */
const signsOf = ({ doors, covers, sign }: Place) =>
  doors
    .map((door) => signAt(door, sign))
    .filter((mark) => !isCovered(covers, boxOfSign(mark)));

function command(place: Place, middle: MapPoint, depth: number): Found {
  const { isOwn, isFree, covers, large } = place;
  const out: Found = { zones: [], marks: [] };
  const outer = Math.min(208, depth - STRIP);
  // A medallion can lie inside the ring. What is large and partly on the ring would cut it.
  const isCut = large.some(
    ({ corners }) =>
      depthIn(corners, middle) > -outer &&
      corners.some((at) => awayFrom(at, middle) > outer - 32),
  );
  if (
    outer >= 128 &&
    !isCut &&
    circle(middle, outer).every((at) => isOwn(at) && isFree(at))
  ) {
    const inner = outer - 32;
    out.zones.push({
      ...{ id: "ring", is: "metal", kind: "ring" },
      ...{ x: middle.x, z: middle.z, outer, inner },
    });
    // The table of a furnished room stands there.
    if (!isCovered(covers, circle(middle, 72)))
      out.marks.push({
        ...{ id: "emblem", is: "emblem", x: middle.x, z: middle.z, turn: 0 },
        long: 144,
      });
  }
  out.marks.push(...signsOf(place).slice(0, 1));
  return out;
}

function lab(place: Place): Found {
  const { shape, isOwn, isFree, large } = place;
  const { outline } = sidesOf(shape as Room);
  const field = insetBy(outline, STRIP);
  const isClear =
    field &&
    !isCrossed(large, field) &&
    along(field).every((at) => isOwn(at) && isFree(at));
  return {
    zones: isClear ? [zoneOf("metal", field, "field")] : [],
    marks: signsOf(place).slice(0, 1),
  };
}

/** The longer way through a room, from its middle. */
function wayThrough(place: Place, middle: MapPoint, half: number) {
  const [across, down] = [
    { x: 1, z: 0 },
    { x: 0, z: 1 },
  ].map((way) => {
    const back = { x: 0 - way.x, z: 0 - way.z };
    const [on, off] = [way, back].map((one) => reach(place, middle, one, half));
    return { way, long: on + off, at: plus(middle, way, (on - off) / 2) };
  });
  return down.long > across.long ? down : across;
}

/** The longer way along a plate, a little in from its ends. */
function alongPlate(plate: readonly MapPoint[], wide: number) {
  const [xs, zs] = [plate.map(({ x }) => x), plate.map(({ z }) => z)];
  const middle = {
    x: (Math.min(...xs) + Math.max(...xs)) / 2,
    z: (Math.min(...zs) + Math.max(...zs)) / 2,
  };
  const isOn = (way: MapPoint, long: number) =>
    along(turnedBox(middle, way, long + 32, wide + 16)).every((at) =>
      isInside(plate, at),
    );
  const [across, down] = [
    { x: 1, z: 0 },
    { x: 0, z: 1 },
  ].map((way) => {
    let long = 0;
    while (long < 4096 && isOn(way, long + 16)) long += 16;
    return { way, long, at: middle };
  });
  return down.long > across.long ? down : across;
}

function storage(place: Place, middle: MapPoint, depth: number): Found {
  const wide = 128;
  const zones =
    place.isRoofed || place.hasHexagons ? [] : plateOf(place, middle, depth);
  const plate = zones[0]?.corners;
  const { way, long, at } = plate
    ? alongPlate(plate, wide)
    : wayThrough(offDoors(place), middle, wide / 2);
  return {
    zones,
    marks: [
      ...(long >= 256 && !isCovered(place.large, turnedBox(at, way, long, wide))
        ? [{ id: "lane", is: "lane", ...at, turn: way.x ? 0 : 90, long, wide }]
        : []),
      ...signsOf(place),
    ],
  };
}

/** Hexagons at one or two corners of a room, clear of the markings that are there. */
function hexagonsAt(
  { shape, isOwn, isFree, chance }: Place,
  marks: readonly FloorMark[] = [],
): FloorZone[] {
  const { corners } = shape as Room;
  const way = signedArea(corners) > 0 ? 1 : -1;
  const painted = marks
    .filter(({ is }) => is !== "border")
    .map((mark) => ({ corners: outlineOfMark(mark), isSmall: false }))
    .filter((one) => one.corners.length > 2);
  const fields = corners.flatMap((corner, n) => {
    const before = directionOf(corner, corners.at(n - 1) ?? corner);
    const after = directionOf(corner, corners[(n + 1) % corners.length]);
    if (!before || !after) return [];
    const [a, b] = [unit(after), unit(before)];
    // A corner that the floor goes round has none.
    if ((a.x * b.z - a.z * b.x) * way <= 0.1) return [];
    const radius = 128 + 48 * chance(`${corner.id} size`);
    const at = plus(corner, unit({ x: a.x + b.x, z: a.z + b.z }), 150);
    const isHome = circle(at, radius - 40).filter(isOwn).length >= 16;
    return isHome &&
      isOwn(at) &&
      isFree(at) &&
      !isCovered(painted, circle(at, radius - 24))
      ? [{ at, radius, order: chance(corner.id), name: corner.id }]
      : [];
  });
  const count = chance("corners") < 0.5 ? 1 : 2;
  return fields
    .toSorted((a, b) => a.order - b.order)
    .slice(0, count)
    .map(({ at, radius, name }) => ({
      ...{ id: `field ${name}`, is: "hexagons", kind: "ring" },
      ...{ x: at.x, z: at.z, outer: Math.round(radius), inner: 0 },
    }));
}

/** The part of a shape that is on the side of a line through `at` which `way` points to. */
function halfOf(
  corners: readonly MapPoint[],
  at: MapPoint,
  way: MapPoint,
): MapPoint[] {
  const far = (one: MapPoint) =>
    (one.x - at.x) * way.x + (one.z - at.z) * way.z;
  return corners.flatMap((one, n) => {
    const next = corners[(n + 1) % corners.length];
    const [a, b] = [far(one), far(next)];
    const kept = a >= 0 ? [one] : [];
    if (a >= 0 === b >= 0) return kept;
    const by = a / (a - b);
    return [
      ...kept,
      { x: one.x + (next.x - one.x) * by, z: one.z + (next.z - one.z) * by },
    ];
  });
}

/** The plate in the middle of a deck, or the half of it at one side where the whole would meet a
 *  metal spot or something large. */
function plateOf(
  { shape, isOwn, isFree, large, chance, given = [] }: Place,
  middle: MapPoint,
  depth: number,
): FloorZone[] {
  const { outline, sides } = sidesOf(shape as Room);
  const plate = insetBy(outline, Math.max(100, depth * 0.45));
  if (depth < 160 || !plate) return [];
  const halves = sides
    .filter(({ isStraight }) => isStraight)
    .toSorted((a, b) => chance(a.name) - chance(b.name))
    .map(({ inward }) =>
      halfOf(plate, middle, { x: 0 - inward.x, z: 0 - inward.z }),
    );
  const found = [plate, ...halves].find(
    (one) =>
      !isCrossed(large, one) &&
      along(one).every((at) => isOwn(at) && isFree(at)) &&
      given.every((mark) => !WHOLE.has(mark.is) || isWholeOn(mark, one)),
  );
  return found ? [zoneOf("metal", found, "plate")] : [];
}

function deck(place: Place, middle: MapPoint, depth: number): Found {
  const { shape, isOwn, isFree, chance, sign, style, doors } = place;
  const { covers, large } = place;
  const { outline, sides, isClockwise } = sidesOf(shape as Room);
  const out: Found = { zones: [], marks: [] };
  const isClear = (corners: MapPoint[] | null): corners is MapPoint[] =>
    !!corners &&
    !isCrossed(large, corners) &&
    along(corners).every((at) => isOwn(at) && isFree(at));
  const edge = insetBy(outline, 44);
  if (isClear(edge))
    out.marks.push({
      ...{ id: "border", is: "border", x: middle.x, z: middle.z, turn: 0 },
      corners: edge,
      // White is hard to see on a light floor.
      colour: style === "dim" && chance("border") < 0.5 ? "white" : "yellow",
    });
  const isPad =
    ["military", "dim"].includes(style) &&
    depth >= 192 &&
    chance("landing") < 0.5 &&
    !isCovered(covers, circle(middle, Math.min(192, depth - 64))) &&
    circle(middle, 128).every((at) => isOwn(at) && isFree(at));
  if (isPad) {
    out.marks.push({
      ...{ id: "landing", is: "landing", x: middle.x, z: middle.z, turn: 0 },
      ...{ long: Math.min(384, 2 * (depth - 64)), text: sign.slice(1) },
    });
    return out;
  }
  if (!place.hasHexagons) out.zones.push(...plateOf(place, middle, depth));
  // The sign lies between the edge line and the plate, at a side without a way in.
  const boxAt = (
    { at, inward }: { at: MapPoint; inward: MapPoint },
    wide = 36,
  ) => boxOfSign({ id: "", is: "code", ...at, turn: turnFrom(inward), wide });
  const places = sides
    .filter(
      ({ from, to, isStraight, long }) =>
        isStraight &&
        long >= 128 &&
        !doors.some(({ at }) => toLine(at, from, to) < 40),
    )
    .toSorted((a, b) => chance(a.name) - chance(b.name))
    .flatMap((one) =>
      [0.25, 0.75, 0.5].map((part) => {
        const by = isClockwise ? part : 1 - part;
        const on = {
          x: (one.to.x - one.from.x) * by,
          z: (one.to.z - one.from.z) * by,
        };
        return { ...one, at: plus(plus(one.from, on), one.inward, 78) };
      }),
    )
    .filter((one) => {
      const box = boxAt(one);
      return (
        !isCovered(covers, box) &&
        [one.at, ...along(box)].every((at) => isOwn(at) && isFree(at))
      );
    });
  // The camera looks from the side, so something high close to a sign hides part of it.
  const side =
    places.find((one) => !isCovered(covers, boxAt(one, 72))) ?? places[0];
  if (side)
    out.marks.push({
      ...{ id: "code", is: "code", ...side.at, turn: turnFrom(side.inward) },
      ...{ wide: 36, text: sign, colour: "yellow" },
    });
  return out;
}

/** The middle line of a hall where it lies on its own floor, and the ways at its two ends. */
function ownLine({ shape, isOwn }: Place): MapPoint[] | null {
  const { points, width } = shape as Hall;
  const line = points.map(({ x, z }) => ({ x, z }));
  if (line.length < 2) return null;
  const into = (from: MapPoint, to: MapPoint): MapPoint | null => {
    const way = unit({ x: to.x - from.x, z: to.z - from.z });
    const right = rightOf(way);
    const long = awayFrom(from, to);
    for (let far = 0; far < long; far += 8) {
      const at = plus(from, way, far);
      if (
        [-0.35, 0, 0.35].every((side) => isOwn(plus(at, right, side * width)))
      )
        return far + 24 < long ? plus(at, way, 24) : null;
    }
    return null;
  };
  const first = into(line[0], line[1]);
  const last = into(line[line.length - 1], line[line.length - 2]);
  if (!first || !last) return null;
  return [first, ...line.slice(1, -1), last];
}

/** The outline of a band round a line, `inset` elmos in from the sides of a hall. */
function bandOf(
  line: readonly MapPoint[],
  width: number,
  inset: number,
): MapPoint[] {
  const ways = line.slice(1).map((at, n) => {
    const way = unit({ x: at.x - line[n].x, z: at.z - line[n].z });
    // A slanted stretch is 1.41 times as wide.
    const isSlant = Math.min(Math.abs(way.x), Math.abs(way.z)) > 0.01;
    return { way, half: (width / 2) * (isSlant ? Math.SQRT2 : 1) - inset };
  });
  const edge = (side: 1 | -1) =>
    line.map((at, n) => {
      const [before, after] = [ways[n - 1] ?? ways[n], ways[n] ?? ways[n - 1]];
      const [a, b] = [before, after].map(({ way, half }) =>
        plus(at, rightOf(way), half * side),
      );
      const turn = before.way.x * after.way.z - before.way.z * after.way.x;
      if (Math.abs(turn) < 1e-6) return b;
      const far =
        ((b.x - a.x) * after.way.z - (b.z - a.z) * after.way.x) / turn;
      return plus(a, before.way, far);
    });
  return [...edge(1), ...edge(-1).toReversed()];
}

function hallway(place: Place): Found {
  const { shape, isRoofed, isOwn, isFree, covers } = place;
  const line = ownLine(place);
  const out: Found = { zones: [], marks: [] };
  if (!line) return out;
  const { width } = shape as Hall;
  const band = bandOf(line, width, 34);
  if (along(band).every((at) => isOwn(at) && isFree(at)))
    out.zones.push(zoneOf("metal", band, "walkway"));
  if (isRoofed) return out;
  for (const [id, end, next] of [
    ["start", line[0], line[1]],
    ["end", line[line.length - 1], line[line.length - 2]],
  ] as const) {
    const inward = unit({ x: next.x - end.x, z: next.z - end.z });
    if (awayFrom(end, next) < 160) continue;
    const at = plus(end, inward, 40);
    const across = Math.min(width, 256) - 2 * 34 - 2 * LINE;
    if (isCovered(covers, turnedBox(at, inward, 80, across))) continue;
    out.marks.push({
      ...{ id: `chevrons ${id}`, is: "chevrons", ...at, long: 56 },
      // They point off the bridge.
      turn:
        (Math.round((Math.atan2(-inward.z, -inward.x) * 180) / Math.PI) + 360) %
        360,
      wide: across,
    });
  }
  return out;
}

/** A place well inside a room: its middle, or null where that is not on its floor. */
function middleOf(place: Place): { middle: MapPoint; depth: number } | null {
  const { shape, isOwn } = place;
  const box = boundsOf(shape);
  if (!box || !isRoom(shape)) return null;
  if (Math.min(box.east - box.west, box.south - box.north) < LEAST) return null;
  const middle = {
    x: (box.west + box.east) / 2,
    z: (box.north + box.south) / 2,
  };
  const { outline } = sidesOf(shape);
  if (!isOwn(middle)) return null;
  return { middle, depth: depthIn(outline, middle) };
}

/** What coilbox puts on a floor by itself. */
function automatic(place: Place): Found {
  const { shape, style, use, isRoofed } = place;
  const paint = PAINT[style];
  let found: Found = { zones: [], marks: [] };
  const at = middleOf(place);
  if (isHall(shape)) found = hallway(place);
  else if (at) {
    if (use === "hangar") found = hangar(place);
    else if (use === "lab") found = lab(place);
    else if (use === "command") found = command(place, at.middle, at.depth);
    else if (use === "storage") found = storage(place, at.middle, at.depth);
    else if (use === "hall") {
      const wide = Math.min(192, at.depth);
      const { way, long, at: on } = wayThrough(place, at.middle, wide / 2);
      if (long >= LEAST)
        found.zones = [
          zoneOf("metal", turnedBox(on, way, long, wide), "walkway"),
        ];
    } else if (!isRoofed) found = deck(place, at.middle, at.depth);
    // The field of a lab goes to all of its corners.
    if (use !== "lab" && found.zones.every(({ id }) => id !== "plate"))
      found.zones = [
        ...found.zones,
        ...hexagonsAt(place, place.given ?? found.marks),
      ];
  }
  return {
    zones: found.zones,
    marks: found.marks.filter(
      ({ is }) => paint === "all" || (paint === "clean" && CLEAN.has(is)),
    ),
  };
}

/** The rooms that one comes to from each room, straight or through one hall, by their places in the
 *  list of shapes. */
function neighboursOf(grid: RoomGrid, rooms: Rooms): Map<number, Set<number>> {
  const touching = new Map<number, Set<number>>();
  const join = (a: number, b: number) => {
    const there = touching.get(a);
    if (there) there.add(b);
    else touching.set(a, new Set([b]));
  };
  const { across, state, shape } = grid;
  for (let n = 0; n < shape.length; n++)
    for (const next of [(n + 1) % across ? n + 1 : -1, n + across]) {
      if (next < 0 || next >= shape.length || shape[n] === shape[next])
        continue;
      if (state[n] !== FLOOR || state[next] !== FLOOR) continue;
      join(shape[n], shape[next]);
      join(shape[next], shape[n]);
    }
  const isPassage = (n: number) => isHall(rooms.shapes[n]);
  return new Map(
    [...touching]
      .filter(([own]) => !isPassage(own))
      .map(([own, beside]) => {
        const near = [...beside].flatMap((n) =>
          isPassage(n) ? [...(touching.get(n) ?? [])] : n,
        );
        return [own, new Set(near.filter((n) => n !== own && !isPassage(n)))];
      }),
  );
}

/** One of two ways for each room, so that rooms beside each other have different ones as often as
 *  that can be. `given` says what is settled already. A mirrored copy has the way of its original. */
function takeTurns(
  list: readonly { index: number; group: string; first: boolean }[],
  neighbours: ReadonlyMap<number, ReadonlySet<number>>,
  given: ReadonlyMap<number, boolean> = new Map(),
): Map<number, boolean> {
  const ways = new Map(given);
  const groups = new Map<string, boolean>();
  for (const { index, group, first } of list) {
    if (ways.has(index)) continue;
    const beside = [...(neighbours.get(index) ?? [])].flatMap(
      (n) => ways.get(n) ?? [],
    );
    const yes = beside.filter(Boolean).length;
    const no = beside.length - yes;
    const way = groups.get(group) ?? (yes === no ? first : yes < no);
    groups.set(group, way);
    ways.set(index, way);
  }
  return ways;
}

const known = new WeakMap<Rooms, OnMap & Size & { made: RoomFloor[] }>();

/** What lies on each floor of a map, kept for as long as the rooms and the features are there. */
export function floorsOf(rooms: Rooms, size: Size, on: OnMap): RoomFloor[] {
  const before = known.get(rooms);
  if (
    before?.width === size.width &&
    before.height === size.height &&
    before.features === on.features &&
    before.metalSpots === on.metalSpots
  )
    return before.made;
  const made = roomFloors(gridOf(rooms, size), rooms, on);
  known.set(rooms, {
    ...size,
    ...{ features: on.features, metalSpots: on.metalSpots, made },
  });
  return made;
}

export function roomFloors(
  grid: RoomGrid,
  rooms: Rooms,
  { features, metalSpots }: OnMap,
): RoomFloor[] {
  const style = styleOf(rooms);
  const spots: MapPoint[] = [
    ...metalSpots,
    ...features.filter(({ name }) => isVent(name)),
  ];
  /** Whether nothing that stands round a spot is this close to a place. */
  const isOffSpots = ({ x, z }: MapPoint) =>
    spots.every(
      (spot) =>
        Math.max(Math.abs(spot.x - x), Math.abs(spot.z - z)) >= AROUND_SPOT,
    );
  const covers = coversOf({ features, metalSpots });
  const large = covers.filter(({ isSmall }) => !isSmall);
  const counts = new Map<string, number>();
  /** The number of each room by its group. A mirrored copy has the one of its original, or the
   *  sign of the copy would change once the author changes something in one of them. */
  const given = new Map<string, number>();
  const saved = new Map(
    rooms.shapes.flatMap((shape) =>
      isRoom(shape) || isHall(shape)
        ? (shape.doors ?? []).map((door) => [door.id, door] as const)
        : [],
    ),
  );
  const roofed = new Set<number>();
  for (const [n, one] of grid.shape.entries())
    if (one >= 0 && grid.roofed[n]) roofed.add(one);

  const neighbours = neighboursOf(grid, rooms);
  const laid = rooms.shapes.flatMap((shape, index) =>
    isRoom(shape) && laidBy(shape) === FLOOR
      ? [
          {
            ...{ shape, index, group: shape.group ?? shape.id },
            use: ROOM_USES.find((one) => one === shape.use),
            isRoofed: roofed.has(index),
          },
        ]
      : [],
  );
  const { rooms: darkUses, decks } = DARK_FLOORS[style];
  const settled = new Map<number, boolean>();
  for (const { shape, index, use, isRoofed } of laid)
    if (shape.floor === "light" || shape.floor === "dark")
      settled.set(index, shape.floor === "dark");
    else if (decks && !isRoofed) settled.set(index, true);
    else if (use) settled.set(index, darkUses.has(use));
  const dark = takeTurns(
    laid.map((one) => ({ ...one, first: false })),
    neighbours,
    settled,
  );
  // Of dark decks beside each other, one has a plate and the next has hexagons.
  const hexagons = takeTurns(
    laid
      .filter(({ index, isRoofed }) => !isRoofed && dark.get(index))
      .map((one) => ({ ...one, first: false })),
    neighbours,
  );

  return rooms.shapes.flatMap((shape, index): RoomFloor[] => {
    if ((!isRoom(shape) && !isHall(shape)) || laidBy(shape) !== FLOOR)
      return [];
    const use = ROOM_USES.find((one) => one === shape.use);
    const letter = LETTERS[use ?? "deck"];
    // A hall has no sign, and nor has a room without a use.
    const hasSign = isRoom(shape) && (use || !roofed.has(index));
    const pair = `${letter} ${shape.group ?? shape.id}`;
    const number =
      given.get(pair) ?? (counts.get(letter) ?? 0) + (hasSign ? 1 : 0);
    if (hasSign && !given.has(pair)) {
      counts.set(letter, number);
      given.set(pair, number);
    }
    const look = `${rooms.seed ?? 1} floor ${shape.group ?? shape.id}`;
    const isOwn = (at: MapPoint) => {
      const n = quarterAt(grid, at);
      return n >= 0 && grid.state[n] === FLOOR && grid.shape[n] === index;
    };
    const { polygons } = outlineOf(shape);
    const isIn = (at: MapPoint) =>
      isOwn(at) && polygons.some((polygon) => isInside(polygon, at));
    const chance = (what: string) => hashString(`${look} ${what}`) / 2 ** 32;
    const doors = grid.doors.flatMap((door) => {
      const line = unit({
        x: door.to.x - door.from.x,
        z: door.to.z - door.from.z,
      });
      const by = saved.get(door.id);
      return [rightOf(line), rightOf({ x: 0 - line.x, z: 0 - line.z })].flatMap(
        (inward) => {
          for (let far = 0; far <= 160; far += 4) {
            const at = plus(door.middle, inward, far);
            const n = quarterAt(grid, at);
            if (n < 0 || grid.state[n] !== FLOOR) return [];
            // The floor in a doorway belongs to the shape with the door, so its outline says where
            // the room starts.
            // Half an elmo further, as the line itself counts for one side only.
            if (!isIn(plus(at, inward, 0.5))) continue;
            if (!isIn(plus(at, inward, 96))) return [];
            const name = `${by?.from} ${by?.on ?? ""} ${by?.at}`;
            return [{ at, inward, clear: door.clear, name }];
          }
          return [];
        },
      );
    });
    const place: Place = {
      ...{ shape, style, use, isOwn, chance },
      isRoofed: roofed.has(index),
      isFree: (at) => isOffSpots(at),
      ...{ covers, large },
      doors: isRoom(shape)
        ? doors.toSorted((a, b) => chance(a.name) - chance(b.name))
        : [],
      sign: `${letter}${((Math.max(1, number) - 1) % 9) + 1}`,
      given: shape.marks,
      hasHexagons: hexagons.get(index) ?? false,
    };
    const own = automatic(place);
    // Plates that the author laid, which coilbox did not know of when it picked the paint.
    const plates = (shape.zones ?? [])
      .filter(({ is }) => is !== "hexagons")
      .flatMap((zone) => placedZone(shape, zone) ?? [])
      .map((zone) =>
        "outline" in zone
          ? { outer: zone.outline.map(([x, z]) => ({ x, z })), inner: [] }
          : {
              outer: circle(
                { x: zone.middle[0], z: zone.middle[1] },
                zone.outer,
              ),
              inner:
                zone.inner > 0
                  ? circle({ x: zone.middle[0], z: zone.middle[1] }, zone.inner)
                  : [],
            },
      );
    const isCut = (mark: FloorMark) =>
      (mark.is === "lane" || mark.is === "code") &&
      !plates.every(({ outer, inner }) => isWholeOn(mark, outer, inner));
    const cut = new Set(own.marks.filter(isCut).map(({ id }) => id));
    const isDark = isHall(shape)
      ? shape.floor !== "light"
      : (dark.get(index) ?? false);
    return [
      {
        shape: shape.id,
        floor: isDark ? "dark" : "light",
        zones: shape.zones ?? own.zones,
        marks:
          shape.marks ??
          own.marks.filter(({ id, with: lead }) => !cut.has(lead ?? id)),
      },
    ];
  });
}

const isZone = (is: string): is is ZoneKind => ZONES.some((one) => one === is);

/** A zone where it lies, or null for one that lays nothing. */
export function placedZone(
  shape: Room | Hall,
  zone: FloorZone,
): PlacedZone | null {
  const { is, kind } = zone;
  if (!isZone(is)) return null;
  const pair = ({ x, z }: MapPoint): [number, number] => [x, z];
  if (kind === "outline") {
    const { corners = [] } = zone;
    return corners.length < 3 ? null : { is, outline: corners.map(pair) };
  }
  if (kind === "ring") {
    const { x, z, outer, inner = 0 } = zone;
    if (x === undefined || z === undefined || !outer || inner >= outer)
      return null;
    return { is, middle: [x, z], outer, inner };
  }
  if (kind !== "side" || zone.from === undefined || !zone.width) return null;
  const { from, on, width } = zone;
  const side = outlineOf(shape).sides.find((one) =>
    sameSide(one, { from, on }),
  );
  if (!side) return null;
  const [a, b] = [placeOn(side, side.start), placeOn(side, side.end)];
  const right = unit(rightOf(side.dir));
  const middle = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
  const isRight = isInside(
    outlineOf(shape).polygons.find((one) =>
      [1, -1].some((n) => isInside(one, plus(middle, right, n))),
    ) ?? [],
    plus(middle, right),
  );
  const inward = plus({ x: 0, z: 0 }, right, isRight ? width : -width);
  return { is, outline: [a, b, plus(b, inward), plus(a, inward)].map(pair) };
}

/** What Compile is given of the floors, in place of the plain ones of `placedRooms`. */
export function placedFloors(rooms: Rooms, size: Size, on: OnMap) {
  const grid = gridOf(rooms, size);
  const made = new Map(
    floorsOf(rooms, size, on).map((one) => [one.shape, one] as const),
  );
  const isDark = rooms.shapes.map(({ id }) => made.get(id)?.floor === "dark");
  const wide = styleOf(rooms) === "research" ? THIN : LINE;
  return {
    floors: Array.from(grid.state, (state, n) =>
      state === FLOOR && isDark[grid.shape[n]] ? DARK : LIGHT,
    ),
    zones: rooms.shapes.flatMap((shape) =>
      isRoom(shape) || isHall(shape)
        ? (made.get(shape.id)?.zones ?? []).flatMap(
            (zone) => placedZone(shape, zone) ?? [],
          )
        : [],
    ),
    paint: [...made.values()].flatMap(({ marks }) =>
      marks.flatMap((mark) => paintFor(mark, wide)),
    ),
  };
}
