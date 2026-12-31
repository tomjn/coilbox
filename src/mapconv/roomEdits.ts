/**
 * Changes to the rooms of a map (issue #7502). Each gives a whole document, so that each is one
 * step for undo. One that cannot be made gives the document that it got, such as one after which
 * an outline would cross itself.
 *
 * Copies of a symmetry are shapes of their own, as those of ramps are (`landformEdits.ts`). Each
 * comes right after its original in the list, so that a cut above them is over all.
 */

import { isRecord } from "@/lib/isRecord";
import type {
  FloorMark,
  Hall,
  MapDoc,
  MapPoint,
  Room,
  RoomCorner,
  RoomDoor,
  RoomShape,
  Rooms,
} from "./mapDoc";
import type { MapSides } from "./patchEdits";
import { type PlacedCopy, symmetryCopies } from "./placedCopies";
import { mirroredBays, splitBays, withBay, withBaysAlong } from "./roomBays";
import {
  boundsOf,
  cross,
  directionOf,
  doorPoint,
  doorSides,
  isHall,
  isRoom,
  isSlanted,
  isSound,
  leftOf,
  placeOn,
  pointsOf,
  type Side,
  type SideName,
  SQUARE,
  STEP,
  sameSide,
  squareCorners,
} from "./roomShapes";
import { copiesTiles, isLeftOut } from "./symmetry";

export const roomShapesOf = (doc: MapDoc): RoomShape[] =>
  doc.rooms?.shapes ?? [];

type Laid = Room | Hall;
const isLaid = (shape: RoomShape | undefined): shape is Laid =>
  shape !== undefined && (isRoom(shape) || isHall(shape));

/** The shape without fields that are undefined. */
const tidy = <T extends object>(from: T): T =>
  Object.fromEntries(
    Object.entries(from).filter(([, value]) => value !== undefined),
  ) as T;

/** The document with these shapes. A group with one member left is none. */
export function withRoomShapes(
  doc: MapDoc,
  shapes: readonly RoomShape[],
  height = 0,
): MapDoc {
  const rooms = doc.rooms ?? { height, shapes: [] };
  if (shapes.length === 0) {
    const { height: _, shapes: __, ...others } = rooms;
    const { rooms: ___, ...rest } = doc;
    // What a later version keeps there stays.
    if (Object.keys(others).length === 0) return rest as MapDoc;
  }
  const count = new Map<string, number>();
  for (const { group } of shapes)
    if (group !== undefined) count.set(group, (count.get(group) ?? 0) + 1);
  return {
    ...doc,
    rooms: {
      ...rooms,
      shapes: shapes.map((one) => {
        // One of a later version may have its others somewhere that this one does not see.
        const isKept = !isLaid(one) || count.get(one.group ?? "") !== 1;
        if (one.group === undefined || isKept) return one;
        const { group: _, ...alone } = one;
        return alone as RoomShape;
      }),
    },
  };
}

/** The document with another style for the floors and pieces of its rooms, another seed for the
 *  bays that coilbox picks, something else under its drops, or the weather in them. */
export const withRoomLook = (
  doc: MapDoc,
  look: Partial<Pick<Rooms, "style" | "seed" | "below" | "weather">>,
): MapDoc =>
  doc.rooms ? { ...doc, rooms: tidy({ ...doc.rooms, ...look }) } : doc;

/** The document with a drop over the whole map, under all that is there. */
export function withDropAround(
  doc: MapDoc,
  { width, height }: Pick<MapSides, "width" | "height">,
): MapDoc {
  const drop = roomFromRect(
    { x: 0, z: 0 },
    { x: width, z: height },
    { is: "drop" },
  );
  return doc.rooms && drop
    ? withRoomShapes(doc, [drop, ...roomShapesOf(doc)])
    : doc;
}

/** The document with all floors at a height, in elmos above the water. */
export const withFloorHeight = (doc: MapDoc, height: number): MapDoc =>
  doc.rooms ? { ...doc, rooms: { ...doc.rooms, height } } : doc;

// ---------------------------------------------------------------------------
// Copies

/** Adding 0 takes the sign off a negative zero. A turn leaves a rounding. */
const wholePlace = ({ x, z }: MapPoint): MapPoint => ({
  x: Math.round(x) + 0,
  z: Math.round(z) + 0,
});

/** What lies on the floor of a shape, put through `at` as the shape is. One of a later version goes
 *  along if it has its places as these do. */
function mapFloor(shape: Laid, { at, way }: PlacedCopy) {
  const isPlace = (one: unknown): one is MapPoint =>
    isRecord(one) && typeof one.x === "number" && typeof one.z === "number";
  /** So far that the rounding of a copy to whole elmos turns nothing. */
  const FAR = 4096;
  const turned = (turn: number) => {
    const angle = (turn * Math.PI) / 180;
    const from = at({ x: 0, z: 0 });
    const to = at({ x: FAR * Math.cos(angle), z: FAR * Math.sin(angle) });
    const degrees =
      (Math.atan2(to.z - from.z, to.x - from.x) * 180) / Math.PI + 360;
    return (Math.round(degrees * 10) / 10) % 360;
  };
  const to = <T extends object>(one: T): T => {
    const made = { ...one } as Record<string, unknown>;
    if (isPlace(made)) Object.assign(made, at({ x: made.x, z: made.z }));
    if (Array.isArray(made.corners) && made.corners.every(isPlace))
      made.corners = made.corners.map(({ x, z, ...rest }) => ({
        ...rest,
        ...at({ x, z }),
      }));
    return made as T;
  };
  const other: Record<string, string> = { left: "right", right: "left" };
  const { zones, marks, lights } = shape;
  return {
    ...(zones && {
      zones: zones.map((zone) => {
        const made = to(zone);
        const on = way.mirror && isHall(shape) && other[zone.on ?? ""];
        return on ? { ...made, on } : made;
      }),
    }),
    ...(marks && {
      marks: marks.map((mark) => {
        const { flip, ...made } = to(mark);
        const isFlipped = way.mirror ? !flip : flip;
        return {
          ...{ ...made, turn: turned(mark.turn) },
          ...(isFlipped && { flip: true }),
        } as FloorMark;
      }),
    }),
    ...(lights && { lights: lights.map(to) }),
  };
}

/**
 * A shape with every place in it put through `at`, for a move or a copy. A place that a later
 * issue adds to a shape goes through here too, and what lies some way goes by `way`.
 */
export function mapShape(shape: RoomShape, { at, way }: PlacedCopy): RoomShape {
  const to = <T extends MapPoint>(place: T): T => ({
    ...place,
    ...at({ x: place.x, z: place.z }),
  });
  if (isRoom(shape))
    return {
      ...{ ...shape, corners: shape.corners.map(to) },
      ...mapFloor(shape, { at, way }),
    };
  if (isHall(shape)) {
    const bays = way.mirror ? mirroredBays(shape) : shape.bays;
    return {
      ...{ ...shape, points: shape.points.map(to) },
      ...(bays && { bays }),
      ...mapFloor(shape, { at, way }),
    };
  }
  // One of a later version goes along if it has its places as these do.
  const isPlace = (one: unknown): one is MapPoint =>
    isRecord(one) && typeof one.x === "number" && typeof one.z === "number";
  const moved = { ...shape };
  for (const key of ["corners", "points"]) {
    const all = shape[key];
    if (Array.isArray(all) && all.every(isPlace)) moved[key] = all.map(to);
  }
  return moved;
}

export const movedShape = (shape: RoomShape, by: MapPoint): RoomShape =>
  mapShape(shape, {
    at: ({ x, z }) => ({ x: x + by.x, z: z + by.z }),
    way: { turn: 0, mirror: false },
  });

/** A shape as a copy of the map has it, still with its own ids. */
export const foldedShape = (shape: RoomShape, copy: PlacedCopy): RoomShape =>
  mapShape(shape, { ...copy, at: (place) => wholePlace(copy.at(place)) });

/** A shape with ids of its own for itself, its doors and what lies on its floor. */
export function withNewIds(shape: RoomShape): RoomShape {
  const id = () => crypto.randomUUID();
  if (!isLaid(shape)) return { ...shape, id: id() };
  const given = new Map<string, string>();
  const renamed = <T extends { id: string }>(all: T[] | undefined) =>
    all?.map((one) => {
      const made = { ...one, id: id() };
      given.set(one.id, made.id);
      return made;
    });
  /** What moves with a marking goes with the same one in the copy. */
  const joined = <T extends { with?: string }>(all: T[] | undefined) =>
    all?.map((one) =>
      one.with === undefined
        ? one
        : { ...one, with: given.get(one.with) ?? one.with },
    );
  const [zones, marks] = [renamed(shape.zones), renamed(shape.marks)];
  return tidy({
    ...{ ...shape, id: id(), doors: renamed(shape.doors) },
    ...{ zones: joined(zones), marks: joined(marks) },
    lights: renamed(shape.lights),
  });
}

export const middleOfShape = (shape: RoomShape): MapPoint => {
  const { west, east, north, south } = boundsOf(shape) ?? {
    ...{ west: 0, east: 0, north: 0, south: 0 },
  };
  return { x: (west + east) / 2, z: (north + south) / 2 };
};

/** Whether two shapes lay the same on the same ground and have the same doors, whichever corner
 *  each of them starts at. */
export function sameShape(a: RoomShape, b: RoomShape): boolean {
  if (a.kind !== b.kind) return false;
  if (!isLaid(a) || !isLaid(b)) return !isLaid(a) && !isLaid(b);
  if (a.is !== b.is || (a.border ?? 0) !== (b.border ?? 0)) return false;
  if (isHall(a) && isHall(b) && a.width !== b.width) return false;
  const placesOf = (shape: Laid) =>
    pointsOf(shape).map((at: MapPoint & { cut?: number }) =>
      [at.x, at.z, at.cut ?? 0].join(" "),
    );
  const [ours, theirs] = [placesOf(a), placesOf(b)];
  const alike = (others: string[]) => ours.every((at, n) => at === others[n]);
  const turns = isHall(a) ? 1 : theirs.length;
  const isAlike =
    ours.length === theirs.length &&
    [theirs, theirs.toReversed()].some((one) =>
      Array.from({ length: turns }, (_, n) => [
        ...one.slice(n),
        ...one.slice(0, n),
      ]).some(alike),
    );
  const doorsOf = (shape: Laid) =>
    (shape.doors ?? [])
      .map((door) => {
        const at = doorPoint(shape, door);
        return [at?.x, at?.z, door.width, door.state].join(" ");
      })
      .toSorted()
      .join(",");
  return isAlike && doorsOf(a) === doorsOf(b);
}

/** Whether rooms get copies. A ring and a line at another angle leave the grid. */
const copiesOf = ({ symmetry = "none", width, height }: MapSides) =>
  copiesTiles(symmetry) ? symmetryCopies(symmetry, width, height) : [];

/** A shape as each copy of the map has it, all with its own ids. Null for one that is there
 *  already, or whose middle is outside the map. */
export function shapeCopies(
  shape: RoomShape,
  map: MapSides,
): (RoomShape | null)[] {
  const { symmetry = "none", width, height } = map;
  const made = [shape];
  return copiesOf(map).map((copy) => {
    const one = foldedShape(shape, copy);
    if (!isLaid(one)) return null;
    if (isLeftOut(middleOfShape(one), symmetry, width, height)) return null;
    if (made.some((other) => sameShape(other, one))) return null;
    made.push(one);
    return one;
  });
}

/** The ids of the group's others that change with a shape, in the order of its copies. If none
 *  is where a copy would be, as after another symmetry was chosen, all of them do. */
function followersOf(
  shapes: readonly RoomShape[],
  shape: RoomShape,
  map: MapSides,
): (string | null)[] {
  const { group, id } = shape;
  if (group === undefined || copiesOf(map).length === 0) return [];
  const others = shapes.filter((one) => one.group === group && one.id !== id);
  const taken = new Set<string>();
  const found = shapeCopies(shape, map).map((copy) => {
    const there =
      copy && others.find((one) => !taken.has(one.id) && sameShape(one, copy));
    if (there) taken.add(there.id);
    return there ? there.id : null;
  });
  return taken.size > 0 ? found : others.map((one) => one.id);
}

/** The shapes that change with one. */
export function shapeFollowers(
  doc: MapDoc,
  id: string,
  map: MapSides,
): RoomShape[] {
  const all = roomShapesOf(doc);
  const own = all.find((one) => one.id === id);
  const ids = own ? followersOf(all, own, map) : [];
  return all.filter((one) => ids.includes(one.id));
}

/** `copy` with the ids and names of `was`, the same copy before a change of `own`. A door that
 *  was in both keeps those that it had in the copy. */
function asBefore(
  copy: RoomShape,
  was: RoomShape | undefined,
  own: RoomShape | undefined,
): RoomShape {
  const { name: _, ...rest } = withNewIds(copy);
  if (!was) return rest as RoomShape;
  const before = isLaid(was) && isLaid(own) ? (was.doors ?? []) : [];
  const places = new Map(
    (isLaid(own) ? (own.doors ?? []) : []).map(({ id }, n) => [id, n]),
  );
  return tidy({
    ...rest,
    ...{ id: was.id, name: was.name },
    ...(isLaid(copy) &&
      copy.doors && {
        doors: copy.doors.map((door) => {
          const known = before[places.get(door.id) ?? -1];
          const id = known?.id ?? crypto.randomUUID();
          return tidy({ ...door, id, name: known?.name });
        }),
      }),
  }) as RoomShape;
}

/** The shapes that a changed one and its copies come to, by the ids of those that were there,
 *  and the copies that are new. */
function withCopies(
  all: readonly RoomShape[],
  { was, shape }: { was?: RoomShape; shape: RoomShape },
  map: MapSides,
  known: readonly (string | null)[],
) {
  const copies = shapeCopies(shape, map);
  const some = copies.some((copy, n) => copy !== null && known[n]);
  // Those of another symmetry are not in the order of the copies.
  const spare = some ? [] : known.filter((id) => id !== null);
  return copies.flatMap((copy, n) => {
    if (!copy) return [];
    const id = some ? known[n] : spare.shift();
    return [
      asBefore(
        copy,
        all.find((one) => one.id === id),
        was,
      ),
    ];
  });
}

/**
 * The document with one of its shapes changed, and its copies made again from it. With no
 * symmetry it goes out of its group. One that was put down without copies stays alone, but one
 * that was its own copy gets them once it is not. A change that gives null, or that spoils a
 * shape that was sound, is not made.
 */
export function editShape(
  doc: MapDoc,
  id: string,
  map: MapSides,
  change: (shape: Laid) => RoomShape | null,
): MapDoc {
  const all = roomShapesOf(doc);
  const own = all.find((one) => one.id === id);
  if (!isLaid(own)) return doc;
  const next = change(own);
  if (!next || next === own || (isSound(own) && !isSound(next))) return doc;
  const hasCopies = copiesOf(map).length > 0;
  const isOwnCopy = shapeCopies(own, map).every((copy) => copy === null);
  if (!hasCopies || (own.group === undefined && !isOwnCopy)) {
    const { group: _, ...alone } = next;
    return withRoomShapes(
      doc,
      all.map((one) => (one.id === id ? (alone as RoomShape) : one)),
    );
  }
  const known = followersOf(all, own, map);
  const shape = { ...next, group: own.group ?? crypto.randomUUID() };
  const made = withCopies(all, { was: own, shape }, map, known);
  const isThere = (one: RoomShape) => all.some(({ id }) => id === one.id);
  const list = all.flatMap((one) => {
    if (one.id === id) return [shape, ...made.filter((copy) => !isThere(copy))];
    if (!known.includes(one.id)) return [one];
    return made.find((copy) => copy.id === one.id) ?? [];
  });
  return withRoomShapes(doc, list);
}

/** The document with a new shape and its copies on top. `height` is that of the floors where it
 *  is the first. */
export function addShape(
  doc: MapDoc,
  shape: RoomShape,
  map: MapSides,
  height = 0,
): MapDoc {
  const all = roomShapesOf(doc);
  const own = { ...shape, group: crypto.randomUUID() };
  const copies = withCopies(all, { shape: own }, map, []);
  return withRoomShapes(doc, [...all, own, ...copies], height);
}

export function deleteShape(doc: MapDoc, id: string, map: MapSides): MapDoc {
  const gone = [id, ...shapeFollowers(doc, id, map).map((one) => one.id)];
  return withRoomShapes(
    doc,
    roomShapesOf(doc).filter((one) => !gone.includes(one.id)),
  );
}

/** The document with a copy of a shape on top, `by` elmos from it, held to the grid and the
 *  map. */
export function copyShape(
  doc: MapDoc,
  id: string,
  map: MapSides,
  by: MapPoint,
): MapDoc {
  const own = roomShapesOf(doc).find((one) => one.id === id);
  if (!isLaid(own)) return doc;
  const { name: _, ...copy } = withNewIds(heldMove(own, by, map));
  return addShape(doc, copy as RoomShape, map);
}

/** The document with a shape past the next one up, or down for -1. All of its group goes past
 *  all of the other's. */
export function reorderShape(doc: MapDoc, id: string, by: 1 | -1): MapDoc {
  const all = roomShapesOf(doc);
  const from = all.findIndex((one) => one.id === id);
  if (from < 0) return doc;
  const together = (a: RoomShape, b: RoomShape) =>
    a.id === b.id || (a.group !== undefined && a.group === b.group);
  const isOwn = (one: RoomShape) => together(one, all[from]);
  const past =
    by > 0
      ? all.slice(from + 1).find((one) => !isOwn(one))
      : all.slice(0, from).findLast((one) => !isOwn(one));
  if (!past) return doc;
  const rest = all.filter((one) => !isOwn(one));
  const isPast = (one: RoomShape) => together(one, past);
  const to = by > 0 ? rest.findLastIndex(isPast) + 1 : rest.findIndex(isPast);
  return withRoomShapes(doc, [
    ...rest.slice(0, to),
    ...all.filter(isOwn),
    ...rest.slice(to),
  ]);
}

// ---------------------------------------------------------------------------
// New shapes

const toSquare = (at: number) => Math.round(at / SQUARE) * SQUARE + 0;

type NewShape = Pick<Laid, "is" | "border" | "name">;

const cornersFrom = (places: readonly MapPoint[]) =>
  places.map(({ x, z }, n) => ({ id: `c${n + 1}`, x, z }));

const soundOr = <T extends RoomShape>(shape: T): T | null =>
  isSound(shape) ? shape : null;

/** A rectangle between two places, on the squares that are nearest. Null for one that is less
 *  than a square. */
export function roomFromRect(a: MapPoint, b: MapPoint, over: NewShape) {
  const [west, east] = [a.x, b.x].map(toSquare).toSorted((p, q) => p - q);
  const [north, south] = [a.z, b.z].map(toSquare).toSorted((p, q) => p - q);
  const corners = cornersFrom([
    { x: west, z: north },
    { x: east, z: north },
    { x: east, z: south },
    { x: west, z: south },
  ]);
  return soundOr<Room>({
    ...{ ...tidy(over), id: crypto.randomUUID(), kind: "room", corners },
  });
}

/**
 * A room from its corners in order, or null for one that cannot be. Where no side fits between
 * the last corner and the first, one more corner goes there.
 */
export function roomFromCorners(places: readonly MapPoint[], over: NewShape) {
  const roomOf = (all: readonly MapPoint[]) =>
    soundOr<Room>({
      ...{ ...tidy(over), id: crypto.randomUUID(), kind: "room" },
      corners: cornersFrom(all),
    });
  const [first, last] = [places[0], places.at(-1)];
  if (!first || !last) return null;
  const whole = roomOf(places);
  if (whole) return whole;
  const [dx, dz] = [first.x - last.x, first.z - last.z];
  const slant = Math.min(Math.abs(dx), Math.abs(dz));
  const by = { x: Math.sign(dx) * slant, z: Math.sign(dz) * slant };
  const between = [
    { x: last.x + by.x, z: last.z + by.z },
    { x: first.x - by.x, z: first.z - by.z },
    { x: first.x, z: last.z },
    { x: last.x, z: first.z },
  ];
  for (const corner of between) {
    const made = roomOf([...places, corner]);
    if (made) return made;
  }
  return null;
}

export const hallFrom = (
  places: readonly MapPoint[],
  width: number,
  over: NewShape,
) =>
  soundOr<Hall>({
    ...{ ...tidy(over), id: crypto.randomUUID(), kind: "hall", width },
    points: cornersFrom(places),
  });

// ---------------------------------------------------------------------------
// Doors and what else is saved at a place on a side

/** A place on a side of a shape, as a door has it. */
export interface OnSide extends SideName {
  at: number;
}

/** The nearest step of a side where a door can be saved: every second one of a straight side of a
 *  room, so that its opening is on the grid. Adding 0 takes the sign off a negative zero. */
function toDoorStep(shape: RoomShape, { dir }: Side, at: number) {
  const grid = isHall(shape) || isSlanted(dir) ? 1 : 2;
  return Math.round(at / grid) * grid + 0;
}

/** The place on the sides of a shape where a door can be that is nearest to one on the map. */
export function nearestOnSides(
  shape: RoomShape,
  place: MapPoint,
): (OnSide & { distance: number }) | null {
  let best: (OnSide & { distance: number }) | null = null;
  for (const side of doorSides(shape)) {
    const at = Math.min(side.end, Math.max(side.start, alongOf(side, place)));
    const on = placeOn(side, at);
    const distance = Math.hypot(on.x - place.x, on.z - place.z);
    if (best && best.distance <= distance) continue;
    const name = {
      from: side.from,
      ...(side.on !== undefined && { on: side.on }),
    };
    best = { ...name, at: toDoorStep(shape, side, at), distance };
  }
  return best;
}

/** How far along a side a place is, in steps, with parts of one. */
const alongOf = ({ origin, dir }: Side, { x, z }: MapPoint) =>
  ((x - origin.x) * dir.x + (z - origin.z) * dir.z) /
  (STEP * (dir.x * dir.x + dir.z * dir.z));

/**
 * What is saved at a place on a side, after its shape changed from `before` to `after`. It goes
 * along with its side, and stays where it was on the map when only the start of the side moves.
 * `joined` names the side to go to where its own is gone. Without that it is the nearest.
 */
export function movedAlong<T extends OnSide>(
  thing: T,
  before: RoomShape,
  after: RoomShape,
  joined?: SideName,
): T {
  const named = (shape: RoomShape, name: SideName) =>
    doorSides(shape).find((side) => sameSide(side, name));
  const was = named(before, thing);
  if (!was) return thing;
  const now = named(after, thing);
  if (now && thing.on === "cut") {
    // The middle of a cut stays its middle.
    const longer = (now.end - was.end) / 2;
    return longer === 0
      ? thing
      : { ...thing, at: Math.round(thing.at + longer) };
  }
  const place = placeOn(was, thing.at);
  const side = now ?? (joined && named(after, joined));
  if (side) {
    const { on: _, ...rest } = thing;
    const at = toDoorStep(after, side, alongOf(side, place));
    if (now) return at === thing.at ? thing : { ...thing, at };
    const held = Math.min(side.end, Math.max(side.start, at));
    return { ...rest, from: side.from, at: held } as T;
  }
  const near = nearestOnSides(after, place);
  if (!near) return thing;
  const { on: _, ...rest } = thing;
  const { distance: __, ...on } = near;
  return { ...rest, ...on } as T;
}

/** The changed shape with its doors and its bays where they were on the map. */
function withDoorsAlong<T extends Laid>(
  before: Laid,
  after: T | null,
  joined?: (on: SideName) => SideName | undefined,
): T | null {
  if (!after) return null;
  const made = withBaysAlong(before, after, joined);
  if (!made.doors) return made;
  const doors = made.doors.map((door) =>
    movedAlong(door, before, after, joined?.(door)),
  );
  return { ...made, doors };
}

/** Where on a side a door can be saved. */
function doorAt(shape: Laid, { from, on, at }: OnSide): OnSide | null {
  const side = doorSides(shape).find((one) => sameSide(one, { from, on }));
  if (!side) return null;
  const held = Math.min(side.end, Math.max(side.start, at));
  return {
    from,
    ...(on !== undefined && { on }),
    at: toDoorStep(shape, side, held),
  };
}

export type NewDoor = OnSide & Pick<RoomDoor, "width" | "state" | "name">;

/** The document with a door in one of its shapes. */
export const addDoor = (
  doc: MapDoc,
  shape: string,
  map: MapSides,
  door: NewDoor,
): MapDoc =>
  editShape(doc, shape, map, (own) => {
    const at = doorAt(own, door);
    if (!at) return null;
    const { on: _, ...rest } = door;
    const added = { ...rest, ...at, id: crypto.randomUUID() } as RoomDoor;
    return { ...own, doors: [...(own.doors ?? []), added] };
  });

/** The shape that a door is in. */
export const shapeOfDoor = (doc: MapDoc, door: string) =>
  roomShapesOf(doc).find(
    (one) => isLaid(one) && one.doors?.some(({ id }) => id === door),
  );

export type DoorChange = Partial<Pick<RoomDoor, "width" | "state" | "name">>;

function editDoors(
  doc: MapDoc,
  door: string,
  map: MapSides,
  change: (door: RoomDoor, shape: Laid) => RoomDoor | null | undefined,
): MapDoc {
  const shape = shapeOfDoor(doc, door);
  if (!shape) return doc;
  return editShape(doc, shape.id, map, (own) => {
    let isRefused = false;
    const doors = (own.doors ?? []).flatMap((one) => {
      if (one.id !== door) return [one];
      const next = change(one, own);
      if (next === undefined) isRefused = true;
      return next ?? [];
    });
    if (isRefused) return null;
    return tidy({ ...own, doors: doors.length > 0 ? doors : undefined });
  });
}

/** The document with a change to a door and those of its copies. A field that is undefined
 *  goes. The names of the copies stay. */
export const changeDoor = (
  doc: MapDoc,
  door: string,
  map: MapSides,
  change: DoorChange,
): MapDoc => editDoors(doc, door, map, (one) => tidy({ ...one, ...change }));

/** The document with a door at another place on the sides of its shape. */
export const moveDoor = (
  doc: MapDoc,
  door: string,
  map: MapSides,
  to: OnSide,
): MapDoc =>
  editDoors(doc, door, map, ({ on: _, ...one }, shape) => {
    const at = doorAt(shape, to);
    return at ? ({ ...one, ...at } as RoomDoor) : undefined;
  });

export const deleteDoor = (doc: MapDoc, door: string, map: MapSides): MapDoc =>
  editDoors(doc, door, map, () => null);

// ---------------------------------------------------------------------------
// Outlines

type Point = MapPoint & { id: string };

const withPoints = (shape: Laid, points: Point[]): Laid =>
  isRoom(shape) ? { ...shape, corners: points } : { ...shape, points };

/** The id for a new corner: the highest number there plus 1. */
function newCornerId(points: readonly Point[]): string {
  const numbers = points.map(({ id }) => Number(/^c(\d+)$/.exec(id)?.[1] ?? 0));
  return `c${Math.max(0, ...numbers) + 1}`;
}

/** Where two lines cross, each given by a place on it and its direction. */
function crossing(
  a: MapPoint,
  d: MapPoint,
  b: MapPoint,
  e: MapPoint,
): MapPoint {
  const along = cross({ x: b.x - a.x, z: b.z - a.z }, e) / cross(d, e);
  return { x: a.x + d.x * along + 0, z: a.z + d.z * along + 0 };
}

/**
 * The points with the side after one of them moved to the side by `by`, to the nearest line of the
 * grid. The sides beside it get longer or shorter and keep their direction. One that goes on
 * straight cannot, and gets a new side between. Null where there is no such side.
 */
function withSideMoved(
  points: Point[],
  isClosed: boolean,
  from: string,
  by: MapPoint,
): Point[] | null {
  const n = points.findIndex(({ id }) => id === from);
  const count = points.length;
  const at = (n: number): Point | undefined =>
    isClosed ? points[(n + count) % count] : points[n];
  const [a, b] = [at(n), at(n + 1)];
  const dir = n >= 0 && a && b ? directionOf(a, b) : null;
  if (!a || !b || !dir) return null;
  const left = leftOf(dir);
  // A straight side goes by squares. One step of a slanted one is half a square along each axis.
  const lines = Math.round((by.x * left.x + by.z * left.z) / SQUARE);
  if (lines === 0) return points;
  const size = isSlanted(dir) ? STEP : SQUARE;
  const aside = ({ x, z }: MapPoint) => ({
    x: x + left.x * lines * size,
    z: z + left.z * lines * size,
  });
  const line = aside(a);
  const [before, after] = [at(n - 1), at(n + 2)];
  const comes = before && directionOf(before, a);
  const goes = after && directionOf(b, after);
  if ((before && !comes) || (after && !goes)) return null;
  const isOn = (way: MapPoint | null | undefined) =>
    way && cross(way, dir) === 0;
  const start: Point = {
    ...a,
    ...(comes && !isOn(comes) ? crossing(line, dir, a, comes) : line),
  };
  const end = goes && !isOn(goes) ? crossing(line, dir, b, goes) : aside(b);
  const next = points.flatMap((one): Point[] => {
    if (one === a) {
      if (!isOn(comes)) return [start];
      return [{ id: "start", x: a.x, z: a.z }, start];
    }
    if (one !== b) return [one];
    return isOn(goes) ? [{ id: "end", ...end }, b] : [{ ...b, ...end }];
  });
  for (const [m, one] of next.entries())
    if (one.id === "start" || one.id === "end")
      next[m] = { ...one, id: newCornerId(next) };
  // A side that is pushed past its neighbour turns that round.
  const turned = points.some((one, m) => {
    const other = at(m + 1);
    const now = next.findIndex(({ id }) => id === one.id);
    if (!other || now < 0) return false;
    const [was, is] = [
      directionOf(one, other),
      directionOf(next[now], next[(now + 1) % next.length]),
    ];
    return was?.x !== is?.x || was?.z !== is?.z;
  });
  return turned ? null : next;
}

/** A shape with one of its sides, or one stretch of a hall, moved to the side. A side that a cut
 *  corner makes changes the cut. */
export function withMovedSide(
  shape: Laid,
  side: SideName,
  by: MapPoint,
): Laid | null {
  if (side.on === "cut") {
    const cut = doorSides(shape).find((one) => sameSide(one, side));
    if (!isRoom(shape) || !cut) return null;
    const corner = shape.corners.find(({ id }) => id === side.from);
    if (!corner) return null;
    // Away from the corner is a deeper cut.
    const inwards = {
      x: Math.sign(cut.origin.x + cut.dir.x * cut.end * (STEP / 2) - corner.x),
      z: Math.sign(cut.origin.z + cut.dir.z * cut.end * (STEP / 2) - corner.z),
    };
    const squares = Math.round((by.x * inwards.x + by.z * inwards.z) / SQUARE);
    const deep = cut.end * STEP + squares * SQUARE;
    return squares === 0
      ? shape
      : withCuts(shape, [side.from], Math.max(0, deep));
  }
  const points = pointsOf(shape) as Point[];
  const next = withSideMoved(points, isRoom(shape), side.from, by);
  if (next === points) return shape;
  return withDoorsAlong(shape, next && withPoints(shape, next));
}

/** The nearest place of the grid to one. */
const toGrid = (at: MapPoint): MapPoint => {
  const near = [0, STEP].map((by) => ({
    x: toSquare(at.x - by) + by,
    z: toSquare(at.z - by) + by,
  }));
  const far = (one: MapPoint) => Math.hypot(one.x - at.x, one.z - at.z);
  return far(near[0]) <= far(near[1]) ? near[0] : near[1];
};

/** A shape with one of its corners moved. The sides on both sides of it move with it and keep
 *  their direction. A point of a hall goes there alone if its stretches can still follow the
 *  grid. */
export function withMovedCorner(
  shape: Laid,
  corner: string,
  by: MapPoint,
): Laid | null {
  const points = pointsOf(shape) as Point[];
  const n = points.findIndex(({ id }) => id === corner);
  const own = points[n];
  if (!own) return null;
  const isClosed = isRoom(shape);
  const before =
    points[isClosed ? (n + points.length - 1) % points.length : n - 1];
  const after = points[isClosed ? (n + 1) % points.length : n + 1];
  const [comes, goes] = [
    before && directionOf(before, own),
    after && directionOf(own, after),
  ];
  const isStraight = [comes, goes].some((dir) => dir && !isSlanted(dir));
  const place = { x: own.x + by.x, z: own.z + by.z };
  const to = isStraight
    ? { x: toSquare(place.x), z: toSquare(place.z) }
    : toGrid(place);
  const moved = { x: to.x - own.x, z: to.z - own.z };
  if (moved.x === 0 && moved.z === 0) return shape;
  if (isHall(shape)) {
    const alone = points.map((one) => (one === own ? { ...one, ...to } : one));
    const made = withPoints(shape, alone);
    if (isSound(made)) return withDoorsAlong(shape, made);
  }
  if (comes && goes && before && cross(comes, goes) === 0) {
    // In the middle of a wall, which moves as one.
    const rest = points.filter((one) => one !== own);
    const wall = withSideMoved(rest, isClosed, before.id, moved);
    const m = wall?.findIndex(({ id }) => id === before.id) ?? -1;
    if (!wall || m < 0) return null;
    const line = wall[m];
    const along = (to.x - line.x) * comes.x + (to.z - line.z) * comes.z;
    const long = comes.x * comes.x + comes.z * comes.z;
    const on = {
      x: line.x + (comes.x * along) / long,
      z: line.z + (comes.z * along) / long,
    };
    const all = wall.toSpliced(m + 1, 0, { ...own, ...on });
    // A new corner may have taken the id.
    const ids = new Set(all.map(({ id }) => id));
    if (ids.size < all.length) {
      const twin = all.findIndex((one, k) => one.id === own.id && k !== m + 1);
      all[twin] = { ...all[twin], id: newCornerId(all) };
    }
    return withDoorsAlong(shape, withPoints(shape, all));
  }
  let next: Point[] | null = points;
  if (comes && before) next = withSideMoved(next, isClosed, before.id, moved);
  if (next && goes) next = withSideMoved(next, isClosed, own.id, moved);
  return withDoorsAlong(shape, next && withPoints(shape, next));
}

/** A shape with a new corner on one of its sides, `at` steps along it. */
export function withCornerOn(
  shape: Laid,
  { from, on, at }: OnSide,
): Laid | null {
  const points = pointsOf(shape) as Point[];
  const n = points.findIndex(({ id }) => id === from);
  const side = doorSides(shape).find((one) => sameSide(one, { from, on }));
  if (!side || on !== undefined) return null;
  const grid = isSlanted(side.dir) ? 1 : 2;
  const step = Math.round(at / grid) * grid;
  const place = placeOn(side, step);
  const next = points[(n + 1) % points.length];
  if (step <= 0 || alongOf(side, next) <= step) return null;
  const corner = { id: newCornerId(points), ...place };
  const bays = splitBays(shape.bays, from, step, corner.id);
  const made = withPoints(
    bays ? { ...shape, bays } : shape,
    points.toSpliced(n + 1, 0, corner),
  );
  if (!made.doors) return made;
  // Those of the second half count from the new corner. A cut can get less room.
  const doors = made.doors.map((door) =>
    door.from === from && door.on === undefined && door.at > step
      ? { ...door, from: corner.id, at: door.at - step }
      : movedAlong(door, shape, made),
  );
  return { ...made, doors };
}

/** A shape without one of its corners. Null where the sides beside it cannot be one. */
export function withoutCorner(shape: Laid, corner: string): Laid | null {
  const points = pointsOf(shape) as Point[];
  const n = points.findIndex(({ id }) => id === corner);
  if (n < 0 || points.length <= (isRoom(shape) ? 3 : 2)) return null;
  const before = isRoom(shape) ? points.at(n - 1) : points[n - 1];
  const made = withPoints(shape, points.toSpliced(n, 1));
  if (!isSound(made)) return null;
  return withDoorsAlong(shape, made, ({ from }) =>
    from === corner && before ? { from: before.id } : undefined,
  );
}

/** A room with some of its corners cut back by a length, or with every square corner for `all`.
 *  0 makes them square again. */
export function withCuts(
  shape: Laid,
  corners: readonly string[] | "all",
  cut: number,
): Laid | null {
  if (!isRoom(shape)) return null;
  const isSquare = squareCorners(shape);
  const next = shape.corners.map((corner, n): RoomCorner => {
    const isMeant =
      corners === "all" ? isSquare[n] : corners.includes(corner.id);
    return isMeant
      ? tidy({ ...corner, cut: toSquare(cut) || undefined })
      : corner;
  });
  return withDoorsAlong(shape, { ...shape, corners: next });
}

const outlineEdit =
  <A extends unknown[]>(change: (shape: Laid, ...args: A) => Laid | null) =>
  (doc: MapDoc, id: string, map: MapSides, ...args: A): MapDoc =>
    editShape(doc, id, map, (shape) => change(shape, ...args));

/** Each of these as a change to a shape of a document and its copies. */
export const moveSide = outlineEdit(withMovedSide);
export const moveCorner = outlineEdit(withMovedCorner);
export const insertCorner = outlineEdit(withCornerOn);
export const deleteCorner = outlineEdit(withoutCorner);
export const cutCorners = outlineEdit(withCuts);

/** The shape moved by whole squares, with at least one square of the box round it on the map, so
 *  that it cannot be lost. */
export function heldMove<T extends RoomShape>(
  shape: T,
  by: MapPoint,
  { width, height }: MapSides,
): T {
  const box = boundsOf(shape);
  if (!box) return shape;
  const held = (by: number, low: number, high: number, side: number) =>
    Math.min(
      Math.floor((side - SQUARE - low) / SQUARE) * SQUARE,
      Math.max(Math.ceil((SQUARE - high) / SQUARE) * SQUARE, toSquare(by)),
    ) + 0;
  return movedShape(shape, {
    x: held(by.x, box.west, box.east, width),
    z: held(by.z, box.north, box.south, height),
  }) as T;
}

export const moveShape = outlineEdit(
  (shape: Laid, by: MapPoint, map: MapSides): Laid => heldMove(shape, by, map),
);

export type ShapeChange = Partial<
  Pick<Laid, "is" | "border" | "name" | "use" | "floor" | "lamps"> &
    Pick<Hall, "width">
>;

/** The document with what a shape is changed. A field that is undefined goes, and so does a
 *  border of 0. A width is only that of a hall. */
export const changeShape = (
  doc: MapDoc,
  id: string,
  map: MapSides,
  { width, ...change }: ShapeChange,
): MapDoc =>
  editShape(doc, id, map, (shape) => {
    const next = {
      ...{ ...shape, ...change },
      ...(isHall(shape) && width !== undefined && { width }),
    };
    return tidy({ ...next, border: next.border || undefined }) as Laid;
  });

/** The document with a bay chosen for some steps of a side, on all copies of its shape. `none`
 *  takes the bay away, and undefined gives it back to coilbox. */
export const chooseBay = (
  doc: MapDoc,
  shape: string,
  map: MapSides,
  side: SideName & { at: number; steps: number },
  piece: string | undefined,
): MapDoc =>
  editShape(doc, shape, map, (own) =>
    tidy({ ...own, bays: withBay(own.bays, side, piece) }),
  );
