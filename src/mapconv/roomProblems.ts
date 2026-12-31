/**
 * What the drawn rooms of a map have wrong (issue #7502). All of it is a warning, because an
 * author can want it.
 */

import { plural, t } from "@lingui/core/macro";
import { indoorSpotProblems } from "./indoorSpotProblems";
import {
  DOOR_STATES,
  type MapDoc,
  type MapPoint,
  type RoomShape,
} from "./mapDoc";
import type { Problem, ProblemPlace } from "./problems";
import { airWays } from "./roomAir";
import { floorsForLowerDecks, gridOf, layOf, shapeNames } from "./roomDraw";
import { middleOfShape } from "./roomEdits";
import {
  type Chain,
  type DoorPlace,
  DROP,
  edgeKind,
  FLOOR,
  LAND,
  quarterAt,
  type RoomGrid,
  roomRuns,
  SOLID,
  sharpCorners,
  thinSolid,
} from "./roomGrid";
import { chosenBelow, hasDrop, piecesOf } from "./roomGround";
import { besides } from "./roomQuarters";
import { boundsOf, isHall, isRoom, leftOf, SQUARE, STEP } from "./roomShapes";

/** The widest unit that a side of the chosen game starts with. */
export interface StartUnit {
  name: string;
  side: string;
  /** In elmos. */
  width: number;
}

/** A place in each floor that no way leads to: from the land, or with no floor at the land from the
 *  largest one. */
export function closedFloors(grid: RoomGrid): MapPoint[] {
  const { state, across } = grid;
  const seen = new Uint8Array(state.length);
  const areas: { size: number; isOut: boolean; at: MapPoint }[] = [];
  for (let first = 0; first < state.length; first++) {
    if (state[first] !== FLOOR || seen[first]) continue;
    seen[first] = 1;
    const open = [first];
    let isOut = false;
    for (let k = 0; k < open.length; k++)
      for (const next of besides(grid, open[k])) {
        if (next < 0) continue;
        if (state[next] === LAND) isOut = true;
        if (state[next] !== FLOOR || seen[next]) continue;
        seen[next] = 1;
        open.push(next);
      }
    const middle = open[open.length >> 1] >> 2;
    const i = middle % across;
    areas.push({
      size: open.length,
      isOut,
      at: {
        x: (i + 0.5) * SQUARE,
        z: ((middle - i) / across + 0.5) * SQUARE,
      },
    });
  }
  const largest = areas.toSorted((a, b) => b.size - a.size)[0];
  const hasWayOut = areas.some(({ isOut }) => isOut);
  return areas
    .filter((one) => !one.isOut && (hasWayOut || one !== largest))
    .map(({ at }) => at);
}

/** The doors that stand in the same place as one before them. */
const doubled = (doors: readonly DoorPlace[]) =>
  doors.filter((door, n) =>
    doors.slice(0, n).some((other) => {
      const [a, b] = [middleOf(door), middleOf(other)];
      return Math.hypot(a.x - b.x, a.z - b.z) < STEP;
    }),
  );

const middleOf = ({ from, to }: DoorPlace): MapPoint => ({
  x: (from.x + to.x) / 2,
  z: (from.z + to.z) / 2,
});

/** How much higher than the floor the ground has to be beside a deck edge. Floors go by steps of 8,
 *  so flat ground can be up to half of one above the floor that was laid on it. */
const HIGHER = 8;

/** How far below the floors the bottom of a drop is at least, as `heights.rs` has it. Units walk
 *  down into one that is not so deep. */
const LEAST_DROP = 48;
/** The lowest floors that have the bottom of such a drop above the water. */
const LEAST_FLOOR = LEAST_DROP + 8;

/** The place beside the first deck edge that has a drop, or undefined where there is none. */
const dropAt = (chains: readonly Chain[]): MapPoint | undefined =>
  chains
    .flatMap(({ runs }) => runs)
    .find((run) => edgeKind(run) === "deck" && run.outer === DROP)?.from;

/** Where the ground beside a deck edge is higher than the floor. */
function highGround(
  chains: readonly Chain[],
  floor: number,
  groundAt: (at: MapPoint) => number,
): MapPoint[] {
  return chains
    .flatMap(({ runs }) => runs)
    .filter((run) => edgeKind(run) === "deck" && run.outer === DROP)
    .flatMap(({ from, to, steps }) => {
      const way = { x: (to.x - from.x) / steps, z: (to.z - from.z) / steps };
      const out = leftOf(way);
      const places = Array.from({ length: steps }, (_, n) => ({
        x: from.x + way.x * (n + 0.5) + out.x,
        z: from.z + way.z * (n + 0.5) + out.z,
      }));
      const high = places.find((at) => groundAt(at) > floor + HIGHER);
      return high ? [high] : [];
    });
}

/** The shape whose solid is at a corner, one that was drawn as solid before any other. */
function solidAt(
  grid: RoomGrid,
  { x, z }: MapPoint,
  shapes: readonly RoomShape[],
): string | undefined {
  const all = [
    [8, 3],
    [3, 8],
    [-3, 8],
    [-8, 3],
    [-8, -3],
    [-3, -8],
    [3, -8],
    [8, -3],
  ].flatMap(([dx, dz]) => {
    const n = quarterAt(grid, { x: x + dx, z: z + dz });
    return n >= 0 && grid.state[n] === SOLID ? [shapes[grid.shape[n]]] : [];
  });
  return (all.find((one) => layOf(one) === "solid") ?? all[0])?.id;
}

export function roomProblems({
  doc,
  texture,
  groundAt,
  lowestGround = null,
  startUnit,
  starts = [],
  hasMetal = true,
}: {
  doc: MapDoc;
  texture: { width: number; height: number } | null;
  /** The height of the author's ground, or null while it is not known. */
  groundAt: ((at: MapPoint) => number) | null;
  /** How high the lowest ground is, or null while it is not known. */
  lowestGround?: number | null;
  startUnit?: StartUnit | null;
  /** Where the teams start, each with its number. */
  starts?: readonly (MapPoint & { team: number })[];
  /** Whether the map gets any metal. */
  hasMetal?: boolean;
}): Problem[] {
  const { rooms } = doc;
  if (!rooms || !texture) return [];
  const { shapes } = rooms;
  const grid = gridOf(rooms, texture);
  const chains = roomRuns(grid, rooms);
  const names = shapeNames(shapes);
  const nameOf = (id: string) =>
    names[shapes.findIndex((one) => one.id === id)];
  const out: Problem[] = [];
  const warn = (text: string, where: Omit<ProblemPlace, "tool"> = {}) =>
    out.push({ level: "warning", text, where: { tool: "rooms", ...where } });
  const atDoor = ({ id, shape, ...door }: DoorPlace) => ({
    ...{ room: shape, door: id, at: middleOf({ id, shape, ...door }) },
  });
  const known = shapes.filter((one) => isRoom(one) || isHall(one));

  // Rooms.
  const closed = closedFloors(grid);
  if (closed.length > 0)
    warn(
      plural(closed.length, {
        one: "# room has no way in. Join it with a hall or a door.",
        other: "# rooms have no way in. Join them with halls or doors.",
      }),
      { at: closed[0] },
    );
  const thin = thinSolid(grid);
  if (thin.length > 0)
    warn(
      plural(thin.length, {
        one: "Rooms touch at # corner, with no wall between them there. Units see through it.",
        other:
          "Rooms touch at # corners, with no wall between them there. Units see through them.",
      }),
      { at: thin[0] },
    );
  const sharp = sharpCorners(chains);
  if (sharp.length > 0)
    warn(
      plural(sharp.length, {
        one: "The solid has # corner that is too sharp for wall pieces.",
        other: "The solid has # corners that are too sharp for wall pieces.",
      }),
      { room: solidAt(grid, sharp[0], shapes), at: sharp[0] },
    );
  const outside = known.filter((one) => {
    const lay = layOf(one);
    const box = boundsOf(one);
    return (
      (lay === "walled" || lay === "deck") &&
      box !== null &&
      (box.west < 0 ||
        box.north < 0 ||
        box.east > texture.width ||
        box.south > texture.height)
    );
  });
  if (outside.length > 0)
    warn(
      plural(outside.length, {
        one: "# room or hall is partly outside the map.",
        other: "# rooms or halls are partly outside the map.",
      }),
      { room: outside[0].id, at: middleOfShape(outside[0]) },
    );
  if (startUnit) {
    const { name: unit, side } = startUnit;
    const width = Math.round(startUnit.width);
    const narrow = known.find(
      (one) => isHall(one) && one.is === "floor" && one.width < width,
    );
    if (narrow) {
      const room = nameOf(narrow.id);
      warn(
        t`${room} is too narrow for the ${unit} of ${side}, which is ${width} elmos wide.`,
        { room: narrow.id, at: middleOfShape(narrow) },
      );
    }
    const door = grid.doors.find(({ clear }) => clear < width);
    if (door) {
      const room = nameOf(door.shape);
      warn(
        t`A door of ${room} is too narrow for the ${unit} of ${side}, which is ${width} elmos wide.`,
        atDoor(door),
      );
    }
  }
  const drop = rooms.height < LEAST_FLOOR ? dropAt(chains) : undefined;
  if (drop)
    warn(
      t`The floors are too close to the water for a drop beside a deck. Raise them to ${LEAST_FLOOR} or higher.`,
      { at: drop },
    );
  const higher =
    lowestGround !== null && chosenBelow(rooms) === "decks" && hasDrop(grid)
      ? floorsForLowerDecks(rooms, lowestGround)
      : null;
  if (higher !== null)
    warn(
      t`The drops are too shallow for lower decks and get plain haze. Raise the floors to ${higher} or lower the land.`,
      { at: dropAt(chains) },
    );
  const high = groundAt ? highGround(chains, rooms.height, groundAt) : [];
  if (high.length > 0)
    warn(
      plural(high.length, {
        one: "The ground is higher than the floor at # deck edge.",
        other: "The ground is higher than the floor at # deck edges.",
      }),
      { at: high[0] },
    );

  // Aircraft.
  const { shutIn, largeShutIn, apart } = airWays(grid, starts);
  for (const { team, x, z } of shutIn)
    warn(
      t`Team ${team} starts in a room that no aircraft can leave. No door on the way out is open.`,
      { at: { x, z } },
    );
  for (const { team, x, z } of largeShutIn)
    warn(
      t`Team ${team} starts in a room that large aircraft cannot leave. They need open doors of 192 or wider, and halls of that width.`,
      { at: { x, z } },
    );
  if (apart) {
    const [{ team }, { team: other, x, z }] = apart;
    warn(
      t`Walls cut the map in two for aircraft. None can fly from team ${team} to team ${other}.`,
      { at: { x, z } },
    );
  }

  // Doors.
  const inTrouble = (trouble: DoorPlace["trouble"]) =>
    grid.doors.filter((door) => door.trouble === trouble);
  const twice = doubled(grid.doors);
  if (twice.length > 0)
    warn(
      plural(twice.length, {
        one: "# door is in the same place as another.",
        other: "# doors are in the same place as another.",
      }),
      atDoor(twice[0]),
    );
  const nowhere = inTrouble("nowhere");
  if (nowhere.length > 0)
    warn(
      plural(nowhere.length, {
        one: "# door leads nowhere. There is a drop, a wall or the end of the map behind it.",
        other:
          "# doors lead nowhere. There is a drop, a wall or the end of the map behind them.",
      }),
      atDoor(nowhere[0]),
    );
  const short = inTrouble("short");
  if (short.length > 0)
    warn(
      plural(short.length, {
        one: "# door is wider than its wall or hall.",
        other: "# doors are wider than their wall or hall.",
      }),
      atDoor(short[0]),
    );
  const { missing } = piecesOf(rooms, texture);
  const bare = grid.doors.find(({ id }) =>
    missing.some(({ door }) => door === id),
  );
  if (bare)
    warn(
      plural(missing.length, {
        one: "# door has no frame, because there is none of its width yet. It is an open way.",
        other:
          "# doors have no frame, because there is none of their width yet. They are open ways.",
      }),
      atDoor(bare),
    );
  const loose = inTrouble("loose").filter((door) => !twice.includes(door));
  if (loose.length > 0)
    warn(
      plural(loose.length, {
        one: "Units can get past # door. There is open floor or another door right beside it.",
        other:
          "Units can get past # doors. There is open floor or another door right beside each.",
      }),
      atDoor(loose[0]),
    );
  const lost = shapes.find(
    (one) =>
      (isRoom(one) || isHall(one)) &&
      one.doors?.some(({ id }) => grid.lostDoors.includes(id)),
  );
  if (lost)
    warn(
      plural(grid.lostDoors.length, {
        one: "# door has no wall to stand in.",
        other: "# doors have no wall to stand in.",
      }),
      { room: lost.id, door: grid.lostDoors[0], at: middleOfShape(lost) },
    );

  out.push(...indoorSpotProblems(doc, texture, hasMetal));

  // What a later version saved.
  const strange = shapes.find((one) => layOf(one) === null);
  if (strange) {
    const room = nameOf(strange.id);
    warn(t`${room} is from a newer coilbox, and this one leaves it out.`, {
      room: strange.id,
    });
  }
  const states: readonly string[] = DOOR_STATES;
  const odd = grid.doors.find(({ state }) => !states.includes(state));
  if (odd)
    warn(
      t`A door has a state of a newer coilbox. This one makes it an open door.`,
      atDoor(odd),
    );
  return out;
}
