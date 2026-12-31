/**
 * Moves what is placed on a map with the ground under it when ground is added or cut off
 * at a side, and takes away what goes with the ground that is cut off (issue #6656).
 */

import { movedLandform, withLandforms } from "./landformEdits";
import { pathPieces, pathReach, rampCorners } from "./landforms";
import type {
  Landform,
  MapDoc,
  MapPatch,
  MapPoint,
  RoomShape,
  StartBox,
} from "./mapDoc";
import type { MapinfoDraft } from "./mapinfoForm";
import { patchCorners } from "./patchEdits";
import { eachSide, type Side, UNIT } from "./resizeSides";
import { movedShape, roomShapesOf, withRoomShapes } from "./roomEdits";
import { isHall, isRoom, outlineOf } from "./roomShapes";
import { type TileWorld, withTiles } from "./tileEdits";

export interface Resized {
  /** How far everything moves, in elmos. */
  by: MapPoint;
  /** The map's sides in elmos, before and after. */
  from: { width: number; height: number };
  to: { width: number; height: number };
}

/** The change of a map of `from` by a number of map size units at each side. */
export function resizedBy(
  from: Resized["from"],
  units: Record<Side, number>,
): Resized {
  const { west, east, north, south } = eachSide((side) => units[side] * UNIT);
  return {
    by: { x: west, z: north },
    from,
    to: {
      width: from.width + west + east,
      height: from.height + north + south,
    },
  };
}

/** How many of each kind of thing go with the ground that is cut off. */
export interface Lost {
  tiles: number;
  patches: number;
  ramps: number;
  paths: number;
  /** Rooms, halls and decks. */
  rooms: number;
  /** Those of the rooms that go. */
  doors: number;
  metalSpots: number;
  features: number;
  groundMarks: number;
  /** Those of all the overlays. */
  overlayPoints: number;
  /** Those of mapinfo.lua. */
  startPositions: number;
  /** Those of start boxes. */
  startPoints: number;
  startBoxes: number;
  /** Start boxes that are only made smaller. */
  boxesCut: number;
  /** Teams of the start boxes with nothing left. */
  teams: number;
}

export const NOTHING_LOST: Lost = {
  tiles: 0,
  patches: 0,
  ramps: 0,
  paths: 0,
  rooms: 0,
  doors: 0,
  metalSpots: 0,
  features: 0,
  groundMarks: 0,
  overlayPoints: 0,
  startPositions: 0,
  startPoints: 0,
  startBoxes: 0,
  boxesCut: 0,
  teams: 0,
};

export const isOn = (at: MapPoint, map: Resized["from"]) =>
  at.x >= 0 && at.z >= 0 && at.x <= map.width && at.z <= map.height;

const moved = <T extends MapPoint>(at: T, by: MapPoint): T => ({
  ...at,
  x: at.x + by.x,
  z: at.z + by.z,
});

/** Whether a place was on the map and is off it now. What was off it before is not on the
 *  ground that is cut off. */
export const isCutOff = (at: MapPoint, { by, from, to }: Resized): boolean =>
  isOn(at, from) && !isOn(moved(at, by), to);

/** A line along the map, with what is kept on the side of it that `sign` says. */
interface Edge {
  axis: "x" | "z";
  edge: number;
  sign: 1 | -1;
}

/** The part of a polygon inside all of these lines. */
const clipped = (polygon: readonly MapPoint[], edges: readonly Edge[]) =>
  edges.reduce<MapPoint[]>(
    (corners, { axis, edge, sign }) => {
      const inside = (at: MapPoint) => (at[axis] - edge) * sign >= 0;
      return corners.flatMap((at, n) => {
        const last = corners[(n + corners.length - 1) % corners.length];
        if (inside(at) === inside(last)) return inside(at) ? [at] : [];
        const share = (edge - last[axis]) / (at[axis] - last[axis]);
        const crossing = {
          x: last.x + (at.x - last.x) * share,
          z: last.z + (at.z - last.z) * share,
          [axis]: edge,
        };
        // A corner on the edge is the crossing itself.
        const isCorner = (one: MapPoint) => one[axis] === edge;
        if (inside(at)) return isCorner(at) ? [at] : [crossing, at];
        return isCorner(last) ? [] : [crossing];
      });
    },
    [...polygon],
  );

/** The part of a polygon that is not on the ground cut off, in the places of the new map.
 *  A side of the map where nothing is cut off cuts no polygon. */
export function keptPolygon(
  polygon: readonly MapPoint[],
  { by, from, to }: Resized,
): MapPoint[] {
  const sides: Edge[] = [];
  if (by.x < 0) sides.push({ axis: "x", edge: 0, sign: 1 });
  if (by.z < 0) sides.push({ axis: "z", edge: 0, sign: 1 });
  if (to.width < from.width + by.x)
    sides.push({ axis: "x", edge: to.width, sign: -1 });
  if (to.height < from.height + by.z)
    sides.push({ axis: "z", edge: to.height, sign: -1 });
  return clipped(
    polygon.map((at) => moved(at, by)),
    sides,
  );
}

const areaOf = (polygon: readonly MapPoint[]) =>
  Math.abs(
    polygon.reduce((sum, at, n) => {
      const next = polygon[(n + 1) % polygon.length];
      return sum + at.x * next.z - next.x * at.z;
    }, 0),
  ) / 2;

/** Whether any of a patch as it lies is on a map, or on a part of one. The box round a turned one can be where the
 *  patch is not. */
export const showsOn = (
  patch: MapPatch,
  { x = 0, z = 0, width, height }: Resized["from"] & Partial<MapPoint>,
) =>
  areaOf(
    clipped(patchCorners(patch), [
      { axis: "x", edge: x, sign: 1 },
      { axis: "z", edge: z, sign: 1 },
      { axis: "x", edge: x + width, sign: -1 },
      { axis: "z", edge: z + height, sign: -1 },
    ]),
  ) > 0;

/** The same for a landform. For a path it goes by a box round each piece. */
export function landformShowsOn(
  landform: Landform,
  { x = 0, z = 0, width, height }: Resized["from"] & Partial<MapPoint>,
): boolean {
  const sides: Edge[] = [
    { axis: "x", edge: x, sign: 1 },
    { axis: "z", edge: z, sign: 1 },
    { axis: "x", edge: x + width, sign: -1 },
    { axis: "z", edge: z + height, sign: -1 },
  ];
  if (landform.kind === "ramp") {
    const corners = rampCorners(landform);
    // One whose ends are at one place does nothing, and stays with that.
    return corners.length === 0
      ? sides.every(
          ({ axis, edge, sign }) => (landform.from[axis] - edge) * sign >= 0,
        )
      : areaOf(clipped(corners, sides)) > 0;
  }
  const reach = pathReach(landform);
  const { pieces } = pathPieces(landform);
  const lines = pieces.map(({ from, to }) => [from, to]);
  if (lines.length === 0) lines.push(landform.points.slice(0, 1));
  return lines.some((ends) =>
    sides.every(({ axis, edge, sign }) =>
      ends.some((at) => (at[axis] - edge) * sign + reach > 0),
    ),
  );
}

/** The same for a room, a hall or a deck, without the solid round it. */
export const roomShowsOn = (
  shape: RoomShape,
  { x = 0, z = 0, width, height }: Resized["from"] & Partial<MapPoint>,
): boolean =>
  outlineOf(shape).polygons.some(
    (polygon) =>
      areaOf(
        clipped(polygon, [
          { axis: "x", edge: x, sign: 1 },
          { axis: "z", edge: z, sign: 1 },
          { axis: "x", edge: x + width, sign: -1 },
          { axis: "z", edge: z + height, sign: -1 },
        ]),
      ) > 0,
  );

/** The document with everything placed at its new place, without what is cut off. The
 *  marks of a spot or a vent are from their owner, so they stay as they are. */
export function resizeDoc(
  doc: MapDoc,
  resized: Resized,
  world: Pick<TileWorld, "find" | "sizeOf">,
): { doc: MapDoc; lost: Lost } {
  const { by, from, to } = resized;
  const lost = { ...NOTHING_LOST };
  const move = <T extends MapPoint>(at: T): T => moved(at, by);
  const keep = <T extends MapPoint>(
    all: readonly T[],
    kind: "metalSpots" | "groundMarks" | "overlayPoints" | "startPoints",
  ): T[] => {
    const kept = all.filter((at) => !isCutOff(at, resized));
    lost[kind] += all.length - kept.length;
    return kept.map(move);
  };

  // First what the tiles' features are at the old size. One that is no longer its tile's is
  // then the author's, and moves as such.
  const before = doc.tiles?.length
    ? withTiles(doc, doc.tiles, { ...world, ...from })
    : doc;

  // A tile stays while a part of it is on the map, so that it is whole again on a map that
  // is made larger later.
  const covers = (
    { x, z }: MapPoint,
    { sizeX, sizeZ }: { sizeX: number; sizeZ: number },
    map: Resized["from"],
  ) => x < map.width && z < map.height && x + sizeX > 0 && z + sizeZ > 0;
  const gone = new Set<string>();
  for (const tile of before.tiles ?? []) {
    const size = world.sizeOf(tile);
    // Where its size is a guess, a part of it may still show.
    if (size.guessed) continue;
    if (covers(tile, size, from) && !covers(move(tile), size, to))
      gone.add(tile.id);
  }
  lost.tiles = gone.size;

  const cutBox = (box: StartBox): StartBox | null => {
    const startPoints = keep(box.startPoints, "startPoints");
    const boxes = box.boxes.flatMap((polygon) => {
      const kept = keptPolygon(polygon, resized);
      const whole = polygon.map(move);
      const lostArea = areaOf(whole) - areaOf(kept);
      if (polygon.length === 0) return [polygon];
      if (kept.length === 0 || (lostArea > 0 && areaOf(kept) === 0)) {
        lost.startBoxes++;
        return [];
      }
      if (lostArea <= 0) return [whole];
      lost.boxesCut++;
      return [kept];
    });
    const had = box.startPoints.length + box.boxes.length > 0;
    if (!had || startPoints.length + boxes.length > 0)
      return { ...box, startPoints, boxes };
    lost.teams++;
    return null;
  };

  lost.features = before.features.filter(
    (feature) =>
      (feature.tile !== undefined && gone.has(feature.tile)) ||
      isCutOff(feature, resized),
  ).length;
  const { patches: placed = [], landforms: shaped = [], ...rest } = before;
  // As a tile, and for the same reason.
  const patches = placed.filter(
    (patch) => !showsOn(patch, from) || showsOn(move(patch), to),
  );
  lost.patches = placed.length - patches.length;
  const landforms = shaped.filter((one) => {
    const stays =
      !landformShowsOn(one, from) ||
      landformShowsOn(movedLandform(one, by), to);
    if (!stays) lost[one.kind === "ramp" ? "ramps" : "paths"]++;
    return stays;
  });
  const rooms = roomShapesOf(before).filter((one) => {
    const moved = movedShape(one, by);
    if (!roomShowsOn(one, from) || roomShowsOn(moved, to)) return true;
    lost.rooms++;
    if (isRoom(one) || isHall(one)) lost.doors += one.doors?.length ?? 0;
    return false;
  });
  const others: MapDoc = {
    ...rest,
    metalSpots: keep(before.metalSpots, "metalSpots"),
    // A tile takes its own features along, and leaves out those that are off the map.
    features: before.features.flatMap((feature) => {
      if (feature.tile !== undefined) return [feature];
      return isCutOff(feature, resized) ? [] : [move(feature)];
    }),
    startBoxes: before.startBoxes.flatMap((box) => cutBox(box) ?? []),
    ...(before.groundMarks && {
      groundMarks: keep(before.groundMarks, "groundMarks"),
    }),
    ...(before.overlays && {
      overlays: before.overlays.map((overlay) => ({
        ...overlay,
        points: keep(overlay.points, "overlayPoints"),
      })),
    }),
    ...(patches.length > 0 && { patches: patches.map(move) }),
    // Or every feature that a rule makes would jump.
    ...(before.featureRules && {
      featureRules: before.featureRules.map((rule) => ({
        ...rule,
        origin: move(rule.origin),
      })),
    }),
  };
  const shapedDoc = withLandforms(
    others,
    landforms.map((one) => movedLandform(one, by)),
  );
  const next = before.rooms
    ? withRoomShapes(
        shapedDoc,
        rooms.map((one) => movedShape(one, by)),
      )
    : shapedDoc;
  if (!before.tiles?.length) return { doc: next, lost };
  const tiles = before.tiles.filter((tile) => !gone.has(tile.id)).map(move);
  return { doc: withTiles(next, tiles, { ...world, ...to }), lost };
}

type StartRows = NonNullable<MapinfoDraft["startRows"]>;

/** Where a row starts its team, or null where it leaves that to mapinfo.lua. */
export function startOf({ x, z }: StartRows[number]): MapPoint | null {
  const reads = (text: string) =>
    text.trim() !== "" && Number.isFinite(Number(text));
  return reads(x) && reads(z) ? { x: Number(x), z: Number(z) } : null;
}

/** Whether mapinfo.lua says where some team of the form starts. */
export const needsFileStarts = (rows: MapinfoDraft["startRows"]): boolean =>
  rows === null || rows.some((row) => startOf(row) === null);

/** The start positions, moved, without those that are cut off. The teams after one of those
 *  move up. A team that the form has no position for has that of `inFile`, the teams of
 *  mapinfo.lua, which would stay behind there. */
export function resizeStartRows(
  rows: MapinfoDraft["startRows"],
  inFile: readonly (MapPoint | null)[],
  resized: Resized,
): { rows: MapinfoDraft["startRows"]; lost: number } {
  if (rows === null && inFile.length === 0) return { rows, lost: 0 };
  let lost = 0;
  const kept = (rows ?? inFile.map(() => ({ x: "", z: "" }))).flatMap(
    (row, team) => {
      const at = startOf(row) ?? inFile[team];
      // With another number, it would take the place that the file has for that team.
      if (!at) return lost > 0 ? [] : [row];
      if (isCutOff(at, resized)) {
        lost++;
        return [];
      }
      const { x, z } = moved(at, resized.by);
      return [{ ...row, x: String(x), z: String(z) }];
    },
  );
  return { rows: kept, lost };
}
