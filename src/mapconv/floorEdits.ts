/**
 * Changes to what lies on the floor of a room or a hall (issue #7505): its zones, its markings and
 * the lights that the author put there. Each gives a whole document and is one step for undo, and
 * mirrored copies get the mirrored result, as with all edits of `roomEdits.ts`.
 *
 * The first change to a zone or a marking saves both lists as they lie there, so that nothing else
 * in the room moves, then or later. Turning one of the two off saves only that. Automatic gives
 * both back, because the plates under parking bays are zones and the bays are a marking.
 */

import { type Cover, isCovered } from "./floorCovers";
import type { MarkKind } from "./floorPaint";
import { isSimple } from "./floorSnap";
import type {
  FloorLight,
  FloorMark,
  FloorZone,
  Hall,
  MapDoc,
  MapPoint,
  Room,
  RoomShape,
} from "./mapDoc";
import type { MapSides } from "./patchEdits";
import { editShape, middleOfShape } from "./roomEdits";
import {
  along,
  circle,
  insetBy,
  outlineOfMark,
  placedZone,
  platesOf,
  type RoomFloor,
  STRIP,
  toLine,
  type ZoneKind,
} from "./roomFloors";
import { FLOOR, isInside, laidBy } from "./roomGrid";
import type { LightColour } from "./roomLights";
import { boundsOf, isHall, isRoom, outlineOf, placeOn } from "./roomShapes";

/** Something on a floor. The id is one of its shape. */
export interface FloorItem {
  kind: "zone" | "mark" | "light";
  id: string;
}

/** What the view shows on the floor of a shape, saved or not. */
export type Shown = Pick<RoomFloor, "zones" | "marks">;
type Laid = Room | Hall;
interface Floor extends Shown {
  lights: FloorLight[];
}

/** A marking goes to steps of this, in elmos. */
export const MARK_STEP = 8;

const whole = (n: number) => Math.round(n) + 0;
const toWhole = <T extends MapPoint>(at: T): T => ({
  ...at,
  ...{ x: whole(at.x), z: whole(at.z) },
});

export const floorOf = (shape: Laid, shown: Shown): Floor => ({
  zones: shape.zones ?? shown.zones,
  marks: shape.marks ?? shown.marks,
  lights: shape.lights ?? [],
});

function changeFloor(
  doc: MapDoc,
  shape: string,
  map: MapSides,
  shown: Shown,
  change: (floor: Floor, shape: Laid) => Floor,
): MapDoc {
  return editShape(doc, shape, map, (own) => {
    const was = floorOf(own, shown);
    const { zones, marks, lights } = change(was, own);
    const { lights: _, ...rest } = own;
    const made = {
      ...rest,
      ...((zones !== was.zones || marks !== was.marks) && { zones, marks }),
      ...(lights.length > 0 && { lights }),
    } as Laid;
    const isSame =
      zones === was.zones && marks === was.marks && lights === was.lights;
    return isSame ? null : made;
  });
}

/** The marking that a zone lies under and moves with. */
const leadOf = ({ zones, marks }: Floor, { kind, id }: FloorItem) => {
  if (kind !== "zone") return undefined;
  const lead = zones.find((one) => one.id === id)?.with;
  return marks.find((one) => one.id === lead);
};

/** A zone or a marking with all of its places put through `at`. */
function put<T extends FloorZone | FloorMark | FloorLight>(
  one: T,
  at: (place: MapPoint) => MapPoint,
): T {
  const { x, z, corners } = one as Partial<MapPoint> & {
    corners?: MapPoint[];
  };
  return {
    ...one,
    ...(x !== undefined && z !== undefined && toWhole(at({ x, z }))),
    ...(corners && { corners: corners.map((one) => toWhole(at(one))) }),
  };
}

/** Whether a zone can be moved. One along a side goes with that. */
export const isMovable = (zone: FloorZone) =>
  zone.kind === "outline" || zone.kind === "ring";

function moved(floor: Floor, item: FloorItem, by: MapPoint): Floor {
  if (by.x === 0 && by.z === 0) return floor;
  const lead = leadOf(floor, item);
  const { kind, id } = lead ? { kind: "mark", id: lead.id } : item;
  const to = <T extends FloorZone | FloorMark | FloorLight>(one: T): T =>
    put(one, ({ x, z }) => ({ x: x + by.x, z: z + by.z }));
  if (kind === "light")
    return {
      ...floor,
      lights: floor.lights.map((one) => (one.id === id ? to(one) : one)),
    };
  const goes = (one: FloorZone | FloorMark) =>
    kind === "mark" && one.with === id;
  return {
    ...floor,
    zones: floor.zones.map((one) =>
      goes(one) || (kind === "zone" && one.id === id && isMovable(one))
        ? to(one)
        : one,
    ),
    marks: floor.marks.map((one) =>
      goes(one) || (kind === "mark" && one.id === id) ? to(one) : one,
    ),
  };
}

export const moveItem = (
  doc: MapDoc,
  shape: string,
  map: MapSides,
  shown: Shown,
  item: FloorItem,
  by: MapPoint,
): MapDoc =>
  changeFloor(doc, shape, map, shown, (floor) => moved(floor, item, by));

/** What an author can change in a marking. */
export type MarkChange = Partial<
  Pick<FloorMark, "turn" | "text" | "colour" | "count" | "long" | "wide">
>;

function changed(floor: Floor, id: string, change: MarkChange): Floor {
  const was = floor.marks.find((one) => one.id === id);
  if (!was) return floor;
  const turn = (((change.turn ?? was.turn) % 360) + 360) % 360;
  const next: FloorMark = { ...was, ...change, turn };
  const angle = ((turn - was.turn) * Math.PI) / 180;
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const round = ({ x, z }: MapPoint): MapPoint => {
    const [u, v] = [x - was.x, z - was.z];
    return { x: was.x + u * c - v * s, z: was.z + u * s + v * c };
  };
  const isSized = [change.count, change.long, change.wide].some(
    (one) => one !== undefined,
  );
  const isWith = (one: FloorZone | FloorMark) => one.with === id;
  const plate = floor.zones.find(isWith);
  const plates =
    plate && isSized && (was.is === "bays" || was.is === "lane")
      ? platesOf(next, plate.is as ZoneKind)
      : null;
  const zones = plates
    ? floor.zones.flatMap((one) =>
        one === plate ? plates : isWith(one) ? [] : [one],
      )
    : floor.zones.map((one) => (isWith(one) && angle ? put(one, round) : one));
  const marks = floor.marks.map((one) => {
    if (one.id === id) return angle && one.corners ? put(next, round) : next;
    if (!isWith(one)) return one;
    const by = turn - was.turn;
    return {
      ...put(one, round),
      turn: (((one.turn + by) % 360) + 360) % 360,
      ...(change.long !== undefined && {
        long: change.long,
        count: Math.max(1, Math.floor(change.long / 256)),
      }),
    };
  });
  return { ...floor, zones, marks };
}

export const changeMark = (
  doc: MapDoc,
  shape: string,
  map: MapSides,
  shown: Shown,
  id: string,
  change: MarkChange,
): MapDoc =>
  changeFloor(doc, shape, map, shown, (floor) => changed(floor, id, change));

/** The zones that one stands for in the panel: all plates of a marking, or it alone. */
export const alikeZones = (
  zones: readonly FloorZone[],
  id: string,
): FloorZone[] => {
  const own = zones.find((one) => one.id === id);
  return zones.filter((one) =>
    own?.with === undefined ? one.id === id : one.with === own.with,
  );
};

export const changeZone = (
  doc: MapDoc,
  shape: string,
  map: MapSides,
  shown: Shown,
  id: string,
  is: ZoneKind,
): MapDoc =>
  changeFloor(doc, shape, map, shown, (floor) => {
    const all = new Set(alikeZones(floor.zones, id));
    if ([...all].every((one) => one.is === is)) return floor;
    return {
      ...floor,
      zones: floor.zones.map((one) => (all.has(one) ? { ...one, is } : one)),
    };
  });

/** The document with another size for a zone. */
export const sizeZone = (
  doc: MapDoc,
  shape: string,
  map: MapSides,
  shown: Shown,
  id: string,
  size: Partial<Pick<FloorZone, "outer" | "inner" | "width">>,
): MapDoc =>
  changeFloor(doc, shape, map, shown, (floor) => ({
    ...floor,
    zones: floor.zones.map((one) =>
      one.id === id ? { ...one, ...size } : one,
    ),
  }));

/** The document with a corner of a zone at another place, or as it is where the outline would cross
 *  itself. */
export const moveZoneCorner = (
  doc: MapDoc,
  shape: string,
  map: MapSides,
  shown: Shown,
  { id, corner }: { id: string; corner: number },
  to: MapPoint,
): MapDoc =>
  changeFloor(doc, shape, map, shown, (floor) => {
    const own = floor.zones.find((one) => one.id === id);
    const was = own?.corners?.[corner];
    if (!own?.corners || !was || (was.x === to.x && was.z === to.z))
      return floor;
    const corners = own.corners.with(corner, { ...was, ...to });
    if (!isSimple(corners)) return floor;
    const zone = { ...own, corners };
    return {
      ...floor,
      zones: floor.zones.map((one) => (one === own ? zone : one)),
    };
  });

export const changeLight = (
  doc: MapDoc,
  shape: string,
  map: MapSides,
  shown: Shown,
  id: string,
  change: Partial<Pick<FloorLight, "colour" | "reach">>,
): MapDoc =>
  changeFloor(doc, shape, map, shown, (floor) => ({
    ...floor,
    lights: floor.lights.map((one) =>
      one.id === id ? { ...one, ...change } : one,
    ),
  }));

/** The document without something on a floor and without what goes with it. */
export const removeItem = (
  doc: MapDoc,
  shape: string,
  map: MapSides,
  shown: Shown,
  { kind, id }: FloorItem,
): MapDoc =>
  changeFloor(doc, shape, map, shown, (floor) => {
    if (kind === "light")
      return { ...floor, lights: floor.lights.filter((one) => one.id !== id) };
    if (kind === "zone") {
      const gone = alikeZones(floor.zones, id);
      return {
        ...floor,
        zones: floor.zones.filter((one) => !gone.includes(one)),
      };
    }
    return {
      ...floor,
      zones: floor.zones.filter((one) => one.with !== id),
      marks: floor.marks.filter((one) => one.id !== id && one.with !== id),
    };
  });

/** The document with the zones or the markings of a shape turned off, or both given back to
 *  coilbox. Ones that are off stay off when the others are given back. */
export const setFloorList = (
  doc: MapDoc,
  shape: string,
  map: MapSides,
  list: "zones" | "marks",
  to: "auto" | "none",
): MapDoc =>
  editShape(doc, shape, map, (own) => {
    if (to === "none") return { ...own, [list]: [] };
    const other = list === "zones" ? "marks" : "zones";
    const made = { ...own };
    delete made[list];
    if (made[other]?.length) delete made[other];
    return made;
  });

// ---------------------------------------------------------------------------
// New ones

/** What a new marking is like. */
const NEW: Record<Exclude<MarkKind, "border">, Partial<FloorMark>> = {
  bays: { count: 2, text: "1" },
  lane: { long: 256, wide: 96 },
  arrows: { long: 256, count: 1 },
  chevrons: { long: 56, wide: 96 },
  stripes: { long: 128, wide: 40 },
  code: { wide: 48, text: "A1", colour: "yellow" },
  emblem: { long: 144 },
  landing: { long: 256, text: "1" },
};

/** Where new ones can lie. */
export interface Ground {
  /** Whether a place is on the floor of the shape. */
  isOn: (at: MapPoint) => boolean;
  covers: readonly Cover[];
}

/** The place nearest to the middle of a shape where an outline lies on its floor and over nothing
 *  else, or the middle where there is none. */
function freePlace(
  shape: Laid,
  marks: readonly FloorMark[],
  { isOn, covers }: Ground,
  outlineAt: (at: MapPoint) => MapPoint[],
): MapPoint {
  const middle = toWhole(middleOfShape(shape));
  const box = boundsOf(shape);
  if (!box) return middle;
  const taken = [
    ...covers,
    ...marks.flatMap((one) =>
      one.is === "border"
        ? []
        : [{ corners: outlineOfMark(one), isSmall: true }],
    ),
  ];
  const [across, down] = [box.east - box.west, box.south - box.north].map(
    (one) => Math.floor(one / 2 / 32),
  );
  const places: MapPoint[] = [];
  for (let j = -down; j <= down; j++)
    for (let i = -across; i <= across; i++)
      places.push({ x: middle.x + i * 32, z: middle.z + j * 32 });
  const far = ({ x, z }: MapPoint) => Math.hypot(x - middle.x, z - middle.z);
  const found = places
    .toSorted((a, b) => far(a) - far(b))
    .find((at) => {
      if (!isOn(at)) return false;
      const outline = outlineAt(at);
      return along(outline).every(isOn) && !isCovered(taken, outline);
    });
  return found ?? middle;
}

/** The line round a deck, or round what is inside the walls of a room. */
function newBorder(shape: Laid): Partial<FloorMark> | null {
  if (!isRoom(shape)) return null;
  const { polygons } = outlineOf(shape);
  const corners =
    polygons[0] && insetBy(polygons[0], shape.border ? STRIP : 44);
  return corners && { corners: corners.map(toWhole) };
}

/** A marking for a shape, at a free place. Null where it cannot have one. */
export function newMark(
  is: MarkKind,
  shape: Laid,
  marks: readonly FloorMark[],
  ground: Ground,
): FloorMark | null {
  const id = crypto.randomUUID();
  if (is === "border") {
    const border = newBorder(shape);
    const middle = toWhole(middleOfShape(shape));
    return border && { id, is, ...middle, turn: 0, ...border };
  }
  const at = (place: MapPoint): FloorMark => ({
    ...{ id, is, ...place, turn: 0, ...NEW[is] },
  });
  return at(
    freePlace(shape, marks, ground, (place) => outlineOfMark(at(place))),
  );
}

/** A zone from its corners in order. Null for one that has no inside. */
export function zoneFrom(
  is: ZoneKind,
  corners: readonly MapPoint[],
): FloorZone | null {
  if (!isSimple(corners)) return null;
  const id = crypto.randomUUID();
  return { id, is, kind: "outline", corners: corners.map(toWhole) };
}

/** The least radius of a round zone that can be drawn, in elmos. */
const LEAST_RADIUS = 24;

/** A round zone. */
export const zoneRound = (
  is: ZoneKind,
  middle: MapPoint,
  outer: number,
): FloorZone | null =>
  outer < LEAST_RADIUS
    ? null
    : {
        ...{ id: crypto.randomUUID(), is, kind: "ring" },
        ...{ ...toWhole(middle), outer: Math.round(outer) },
      };

/** How far from a side the pointer can be for a zone along it, in elmos. */
const TO_SIDE = 96;

/** A zone along the side of a floor that is nearest to a place, with its shape. */
export function zoneAlong(
  is: ZoneKind,
  shapes: readonly RoomShape[],
  at: MapPoint,
  width: number,
): { shape: Laid; zone: FloorZone } | null {
  let least = TO_SIDE;
  let best: { shape: Laid; zone: FloorZone } | null = null;
  for (const shape of shapes) {
    if ((!isRoom(shape) && !isHall(shape)) || laidBy(shape) !== FLOOR) continue;
    for (const side of outlineOf(shape).sides) {
      const far = toLine(
        at,
        placeOn(side, side.start),
        placeOn(side, side.end),
      );
      if (far >= least) continue;
      least = far;
      const { from, on } = side;
      const zone: FloorZone = {
        ...{ id: crypto.randomUUID(), is, kind: "side" },
        ...{ from, ...(on !== undefined && { on }), width },
      };
      best = { shape, zone };
    }
  }
  return best;
}

/** A light for a shape. */
export function newLight(shape: Laid, ground: Ground): FloorLight {
  const at = freePlace(shape, [], ground, (place) => circle(place, 32));
  return {
    ...{ id: crypto.randomUUID(), ...at },
    ...{ reach: 230, strength: 0.6, colour: "ordinary" satisfies LightColour },
  };
}

export const addItem = (
  doc: MapDoc,
  shape: string,
  map: MapSides,
  shown: Shown,
  made: { mark: FloorMark } | { light: FloorLight } | { zone: FloorZone },
): MapDoc =>
  changeFloor(doc, shape, map, shown, (floor) => {
    if ("zone" in made) return { ...floor, zones: [...floor.zones, made.zone] };
    return "mark" in made
      ? { ...floor, marks: [...floor.marks, made.mark] }
      : { ...floor, lights: [...floor.lights, made.light] };
  });

// ---------------------------------------------------------------------------
// What the panel and the view ask

/** The text that a marking gets from what was typed, or null for one that it cannot have. A code
 *  is a letter and a digit, and the first of a row of bays is a number of two digits. */
export function textFor(mark: FloorMark, typed: string): string | null {
  const text = typed.trim().toUpperCase();
  if (mark.is === "code") return /^[A-Z][0-9]$/.test(text) ? text : null;
  if (!/^[0-9]{1,2}$/.test(text)) return null;
  const n = Number(text);
  if (mark.is === "landing") return String(n);
  return n >= 1 && n + (mark.count ?? 1) - 1 <= 99 ? String(n) : null;
}

/** The text of a marking as it is painted, or undefined for one without. */
export function shownText({ is, text = "" }: FloorMark): string | undefined {
  if (is === "bays")
    return String(Number.parseInt(text, 10) || 1).padStart(2, "0");
  return is === "code" || is === "landing" ? text : undefined;
}

/** The outline of something on a floor, for the view. */
export function outlineOfItem(
  shape: Laid,
  floor: Floor,
  { kind, id }: FloorItem,
): MapPoint[][] {
  if (kind === "light")
    return floor.lights
      .filter((one) => one.id === id)
      .map((one) => circle(one, one.reach));
  if (kind === "mark")
    return floor.marks.filter((one) => one.id === id).map(outlineOfMark);
  return alikeZones(floor.zones, id).flatMap((zone) => {
    const placed = placedZone(shape, zone);
    if (!placed) return [];
    if ("outline" in placed)
      return [placed.outline.map(([x, z]): MapPoint => ({ x, z }))];
    const [x, z] = placed.middle;
    const { outer, inner } = placed;
    return [outer, inner]
      .filter((one) => one > 0)
      .map((r) => circle({ x, z }, r));
  });
}

/** How close a press has to be to the middle of a light, or to a line, to take it. */
const NEAR = 32;

/** What lies at a place: a marking or a light before a zone, and the smallest of those. */
export function itemAt(
  shape: Laid,
  floor: Floor,
  at: MapPoint,
): FloorItem | null {
  let best: FloorItem | null = null;
  let least = Number.POSITIVE_INFINITY;
  const take = (item: FloorItem, size: number) => {
    if (size > least) return;
    [best, least] = [item, size];
  };
  const sizeOf = (all: readonly MapPoint[]) => {
    const [x, z] = [all.map((one) => one.x), all.map((one) => one.z)];
    return (
      (Math.max(...x) - Math.min(...x)) * (Math.max(...z) - Math.min(...z))
    );
  };
  for (const { id, x, z } of floor.lights)
    if (Math.hypot(at.x - x, at.z - z) <= NEAR)
      take({ kind: "light", id }, NEAR * NEAR);
  for (const mark of floor.marks) {
    const outline = outlineOfMark(mark);
    if (outline.length < 3) continue;
    const isOn =
      mark.is === "border"
        ? outline.some(
            (a, n) =>
              toLine(at, a, outline[(n + 1) % outline.length]) <= NEAR / 2,
          )
        : isInside(outline, at);
    if (isOn) take({ kind: "mark", id: mark.id }, sizeOf(outline));
  }
  if (best) return best;
  for (const { id } of floor.zones) {
    const [outer, inner] = outlineOfItem(
      shape,
      { ...floor, zones: floor.zones.filter((one) => one.id === id) },
      { kind: "zone", id },
    );
    if (!outer || !isInside(outer, at)) continue;
    if (inner && isInside(inner, at)) continue;
    take({ kind: "zone", id }, sizeOf(outer));
  }
  return best;
}

/** Whether this one lies at a place, whatever else lies there. */
export function isItemAt(
  shape: Laid,
  floor: Floor,
  at: MapPoint,
  { kind, id }: FloorItem,
): boolean {
  const alone = {
    ...floor,
    zones: kind === "zone" ? alikeZones(floor.zones, id) : [],
    marks: kind === "mark" ? floor.marks.filter((one) => one.id === id) : [],
    lights: kind === "light" ? floor.lights.filter((one) => one.id === id) : [],
  };
  return itemAt(shape, alone, at) !== null;
}
