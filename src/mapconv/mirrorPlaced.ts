/**
 * Make what is placed on a map symmetric (issue #6103): what stands on the kept
 * side stays, the rest goes, and mirrored copies of the kept ones take its
 * place. `keptSide` ranks a point the way `mirror.rs` ranks a pixel, so a thing
 * and the ground under it are on the same side.
 *
 * A terrain tile or a patch goes by its middle (issue #6643). One that reaches over the axis
 * stays as it is, without the copies that would cover part of it.
 *
 * In a ring one slice is kept (issue #7371), and of a line at any angle one side (issue
 * #7372). What stands where nothing of that comes, because its source would be outside the
 * map, stays without copies.
 */

import type { MirrorKeep } from "./bindings";
import { leavesMap, near, onMap, sameShape, sideNames } from "./boxEdits";
import {
  landformCopies,
  middleOf,
  sameLandform,
  withLandforms,
  withNames,
} from "./landformEdits";
import { withLandformMaterials } from "./landformPaint";
import type {
  Landform,
  MapDoc,
  MapFeature,
  MapPatch,
  MapPoint,
  Mark,
  PlacedTile,
  RoomShape,
  StartBox,
} from "./mapDoc";
import type { MirrorRule } from "./metalEdits";
import { insideHalf, type LineSide } from "./mirrorLine";
import { foldedPatch, overlap as patchesOverlap } from "./patchEdits";
import {
  clearCopies,
  copiedArea,
  copiedPoint,
  copiedThing,
  type PlacedCopy,
  symmetryCopies,
} from "./placedCopies";
import { insideOf, sliceAt } from "./ringSlices";
import {
  middleOfShape,
  sameShape as sameRoom,
  shapeCopies,
  withNewIds,
  withRoomShapes,
} from "./roomEdits";
import { isHall, isRoom } from "./roomShapes";
import {
  copiesTiles,
  copyFolds,
  copyPlaces,
  isAnyAngle,
  isLeftOut,
  isOwnImage,
  type Line,
  lineAngle,
  mirrored,
  type NamedSymmetry,
  type Ring,
  ringSides,
} from "./symmetry";
import {
  isWithin,
  laid,
  newIds,
  overlap,
  sameKey,
  type TileWorld,
  withTiles,
} from "./tileEdits";
import { TILE_GRID, type TileArea } from "./tileGround";
import { combined, wayOf } from "./tileTurn";

/** The sides, halves or quarters each kind can keep, the default first. A ring keeps one of
 *  its slices, and a line one of its two sides. */
export function sidesOf(symmetry: NamedSymmetry): readonly MirrorKeep[] {
  switch (symmetry) {
    case "none":
      return [];
    case "eastWest":
      return ["west", "east"];
    case "northSouth":
      return ["north", "south"];
    case "diagonal":
      return ["northEast", "southWest"];
    case "otherDiagonal":
      return ["northWest", "southEast"];
    case "centre":
      return ["west", "east", "north", "south"];
    case "bothMirrors":
    case "quarterTurn":
      return ["northWest", "northEast", "southEast", "southWest"];
  }
}

interface WorldSides {
  worldWidth: number;
  worldHeight: number;
}

export interface KeepSide extends WorldSides {
  symmetry: NamedSymmetry;
  keep: MirrorKeep;
}

export interface KeepSlice extends WorldSides {
  symmetry: Ring;
  /** Clockwise from north, from 0. */
  slice: number;
}

export interface KeepHalf extends WorldSides {
  symmetry: Line;
  side: LineSide;
}

/** What is kept of a kind that turns or mirrors by any angle, as `isAnyAngle` has them. */
export type KeepAnyAngle = KeepSlice | KeepHalf;

export type KeepRule = KeepSide | KeepAnyAngle;

export const isAnyAngleRule = (rule: KeepRule): rule is KeepAnyAngle =>
  !("keep" in rule);

/** How many parts of the map are copies of each other. */
export const partsOf = ({ symmetry }: KeepAnyAngle): number =>
  ringSides(symmetry) ?? 2;

/** How far a place is inside the part that is kept, in elmos. Below 0 outside it. */
export function insideKept(rule: KeepAnyAngle): (p: MapPoint) => number {
  const inside =
    "slice" in rule
      ? insideOf({ sides: partsOf(rule), slice: rule.slice })
      : insideHalf({ angle: lineAngle(rule.symmetry) ?? 0, side: rule.side });
  const { worldWidth, worldHeight } = rule;
  return ({ x, z }) => inside(x - worldWidth / 2, z - worldHeight / 2);
}

/** A place this near to a mirror line, in elmos, is on it and so on the kept side. */
const ON_LINE = 1e-6;

const SIDE: Record<MirrorKeep, (a: number, b: number) => number> = {
  west: (a) => -a,
  east: (a) => a,
  north: (_a, b) => -b,
  south: (_a, b) => b,
  northEast: (a, b) => a - b,
  southWest: (a, b) => b - a,
  northWest: (a, b) => -a - b,
  southEast: (a, b) => a + b,
};

/** Whether `p` is kept and not one of `others`, which are the places of its copies. */
function outranks(
  p: MapPoint,
  others: readonly MapPoint[],
  { keep, worldWidth, worldHeight }: KeepSide,
): boolean {
  const side = SIDE[keep];
  const a = p.x - worldWidth / 2;
  const b = p.z - worldHeight / 2;
  const mine = side(a, b);
  return others.every(({ x, z }) => {
    const c = x - worldWidth / 2;
    const d = z - worldHeight / 2;
    const other = side(c, d);
    // Level ones go by the north, and then by the west.
    if (other !== mine) return other < mine;
    return d !== b ? d > b : c >= a;
  });
}

/**
 * The number of the source of a place: 0 where that is the place itself, which is so on the
 * kept side, and otherwise that of the copy in `symmetryCopies` that takes the place there,
 * from 1.
 */
export function sourceNumberBy(rule: KeepRule): (p: MapPoint) => number {
  const { worldWidth, worldHeight } = rule;
  if ("side" in rule) {
    const inside = insideKept(rule);
    return (p) => (inside(p) >= -ON_LINE ? 0 : 1);
  }
  if ("slice" in rule) {
    const sides = partsOf(rule);
    return ({ x, z }) => {
      const own = sliceAt(x - worldWidth / 2, z - worldHeight / 2, sides);
      return own === null ? 0 : (rule.slice - own + sides) % sides;
    };
  }
  const folds = copyFolds(rule.symmetry, worldWidth, worldHeight);
  return (p) => {
    let kept = p;
    let number = 0;
    for (const [n, fold] of folds.entries()) {
      const place = fold(p);
      if (outranks(kept, [place], rule)) continue;
      kept = place;
      number = n + 1;
    }
    return number;
  };
}

/** {@link keptSide} for many places. */
export function keptBy(rule: KeepRule): (p: MapPoint) => boolean {
  const numberOf = sourceNumberBy(rule);
  return (p) => numberOf(p) === 0;
}

/** The place on the kept side that a place has its ground from, or null where that is outside
 *  the map. */
export function sourceBy(rule: KeepRule): (p: MapPoint) => MapPoint | null {
  const { symmetry, worldWidth, worldHeight } = rule;
  const numberOf = sourceNumberBy(rule);
  const folds = copyFolds(symmetry, worldWidth, worldHeight);
  return (p) => {
    const number = numberOf(p);
    if (number === 0) return p;
    const source = folds[number - 1](p);
    return isLeftOut(source, symmetry, worldWidth, worldHeight) ? null : source;
  };
}

/** What becomes of something by its place: it is copied to the others, it stays as it is
 *  because nothing comes in its place, or it goes. */
function fateBy(rule: KeepRule): (p: MapPoint) => "copied" | "stays" | "goes" {
  const isKept = keptBy(rule);
  const sourceOf = sourceBy(rule);
  return (p) => (isKept(p) ? "copied" : sourceOf(p) ? "goes" : "stays");
}

/** {@link fateBy} for what is only a point. One on a line at any angle is kept with both
 *  sides, and `copyPlaces` gives it no copy. */
function pointFateBy(rule: KeepRule): ReturnType<typeof fateBy> {
  const fateOf = fateBy(rule);
  if (!("side" in rule)) return fateOf;
  const [fold] = copyFolds(rule.symmetry, rule.worldWidth, rule.worldHeight);
  return (p) => (isOwnImage(p, fold(p)) ? "copied" : fateOf(p));
}

/** Whether `p` is the member of its own orbit that is kept. */
export const keptSide = (p: MapPoint, rule: KeepRule): boolean =>
  keptBy(rule)(p);

interface Copied<T> {
  thing: T;
  copy: PlacedCopy;
}

/**
 * Whether a tile or a patch stays, which goes by its middle, and its copies. `over` are those
 * that would lie over it or over another copy. One that is not `isOnMap` is not made.
 */
function copiesOfKept<T extends MapPoint>(
  own: T,
  rule: KeepRule,
  copied: (own: T, copy: PlacedCopy) => T,
  middleOf: (one: T) => MapPoint,
  overlap: (a: T, b: T) => boolean,
  isOnMap: (one: T) => boolean,
): { stays: boolean; clear: Copied<T>[]; over: Copied<T>[] } {
  const { symmetry, worldWidth, worldHeight } = rule;
  const all = symmetryCopies(symmetry, worldWidth, worldHeight).map((copy) => ({
    thing: copied(own, copy),
    copy,
  }));
  const free = clearCopies(
    own,
    all.map(({ thing }) => thing),
    symmetry,
    overlap,
  );
  if (isAnyAngleRule(rule)) {
    const there = all.filter(({ thing }) => isOnMap(thing));
    const number = sourceNumberBy(rule)(middleOf(own));
    const isAlone = free.length === 0;
    return {
      // Nothing comes in the place of one whose source would be outside the map.
      stays: isAlone || number === 0 || !there.includes(all[number - 1]),
      clear: isAlone || number > 0 ? [] : there,
      over: there.filter(({ thing }) => !free.includes(thing)),
    };
  }
  return {
    stays: outranks(middleOf(own), free.map(middleOf), rule),
    clear: all.filter(({ thing }) => free.includes(thing)),
    over: all.filter(({ thing }) => !free.includes(thing)),
  };
}

/** Whether an area has some of the kept side of the map under it. */
function hasKept({ x, z, sizeX, sizeZ }: TileArea, rule: KeepRule): boolean {
  const middles = (from: number, size: number, side: number) =>
    Array.from(
      { length: size / TILE_GRID },
      (_, n) => from + (n + 0.5) * TILE_GRID,
    ).filter((at) => at > 0 && at < side);
  const rows = middles(z, sizeZ, rule.worldHeight);
  return middles(x, sizeX, rule.worldWidth).some((x) =>
    rows.some((z) => keptSide({ x, z }, rule)),
  );
}

const areaKey = ({ x, z, sizeX, sizeZ }: TileArea) =>
  `${x} ${z} ${sizeX} ${sizeZ}`;

/** The id of a copy of a tile, and what made it. */
interface TileCopy {
  id: string;
  copy: PlacedCopy;
}

/**
 * The tiles of the kept side, each with its copies right after it, and what those are by the
 * id of their tile. The ground of a Fill has no holes, so what its tiles have on the kept
 * side is copied where they reach over the axis too, under everything else. A copy that is
 * there already is not made again, so doing this twice is the same as once.
 *
 * A tile turns by quarter turns only. Where the symmetry has other angles, all of them stay.
 */
export function mirroredTiles(
  tiles: readonly PlacedTile[],
  rule: KeepRule,
  sizeOf: TileWorld["sizeOf"],
  id: () => string,
): { tiles: PlacedTile[]; copies: Map<string, TileCopy[]> } {
  const copies = new Map<string, TileCopy[]>();
  if (!copiesTiles(rule.symmetry)) return { tiles: [...tiles], copies };
  const { worldWidth, worldHeight } = rule;
  const under: PlacedTile[] = [];
  const next = tiles.flatMap((tile) => {
    const { sizeX, sizeZ, guessed } = sizeOf(tile);
    // Nothing says where it ends.
    if (guessed) return [tile];
    const area: TileArea = { x: tile.x, z: tile.z, sizeX, sizeZ };
    const found = copiesOfKept(
      area,
      rule,
      copiedArea,
      (one) => ({ x: one.x + one.sizeX / 2, z: one.z + one.sizeZ / 2 }),
      overlap,
      (one) => isWithin(one, worldWidth, worldHeight),
    );
    const fills = !!tile.fill && !found.stays && hasKept(area, rule);
    if (!found.stays && !fills) return [];
    const made: TileCopy[] = [];
    const put = ({ thing: { x, z }, copy }: Copied<TileArea>) => {
      const way = combined(wayOf(tile), copy.way);
      const other = { ...laid(tile, { x, z, way }), id: id() };
      made.push({ id: other.id, copy });
      return other;
    };
    const beside = found.clear.map(put);
    if (tile.fill)
      under.push(
        ...found.over
          .filter(({ thing }) => areaKey(thing) !== areaKey(area))
          .map(put),
      );
    copies.set(tile.id, made);
    if (fills) under.push(tile, ...beside);
    return fills ? [] : [tile, ...beside];
  });
  const all = [...under, ...next];
  const last = new Map(all.map((tile, at) => [sameKey(tile), at]));
  // Nobody would see one that has the same tile over it.
  const seen = all.filter(
    (tile, at) => at >= under.length || last.get(sameKey(tile)) === at,
  );
  const left = new Set(seen.map(({ id }) => id));
  for (const [of, made] of copies)
    copies.set(
      of,
      made.filter(({ id }) => left.has(id)),
    );
  return { tiles: seen, copies };
}

/** The patches of the kept side, each with its copies right after it. */
const mirroredPatches = (
  patches: readonly MapPatch[],
  rule: KeepRule,
): MapPatch[] =>
  patches.flatMap((patch) => {
    const found = copiesOfKept(
      patch,
      rule,
      (own, { at, way }) => foldedPatch(own, at, way),
      ({ x, z }) => ({ x, z }),
      patchesOverlap,
      (one) =>
        !isLeftOut(one, rule.symmetry, rule.worldWidth, rule.worldHeight),
    );
    if (!found.stays) return [];
    const copies = found.clear.map(({ thing }) => ({
      ...thing,
      id: crypto.randomUUID(),
    }));
    return [patch, ...copies];
  });

/** The ramps and paths of the kept side, each with its copies right after it and in one group
 *  with them. What is there already keeps its id. */
function mirroredLandforms(
  landforms: readonly Landform[],
  rule: KeepRule,
): Landform[] {
  const { symmetry, worldWidth: width, worldHeight: height } = rule;
  const fateOf = fateBy(rule);
  const next: Landform[] = [];
  const fresh = new Set<string>();
  for (const one of landforms) {
    // A copy with its middle on the axis is on the kept side too.
    const isThere = next.some(
      (other) => one.group !== undefined && other.id === one.id,
    );
    if (isThere) continue;
    const copies = landformCopies(one, { symmetry, width, height }).filter(
      (copy) => copy !== null,
    );
    const middle = middleOf(one);
    if (isAnyAngleRule(rule)) {
      const fate = fateOf(middle);
      if (fate === "stays") next.push(one);
      if (fate !== "copied") continue;
    } else if (!outranks(middle, copies.map(middleOf), rule)) continue;
    const group = one.group ?? one.id;
    const used = new Set(next.map(({ id }) => id));
    next.push(
      one.group === undefined ? { ...one, group } : one,
      ...copies.map((copy) => {
        const known = landforms.find(
          (other) =>
            other.group === group &&
            !used.has(other.id) &&
            sameLandform(other, copy),
        );
        if (known) {
          const { material, sideMaterial } = copy;
          const isAlike =
            known.material === material && known.sideMaterial === sideMaterial;
          return isAlike
            ? known
            : withLandformMaterials(known, { material, sideMaterial });
        }
        const id = crypto.randomUUID();
        fresh.add(id);
        return { ...copy, group, id };
      }),
    );
  }
  return withNames(next, ({ id }) => fresh.has(id));
}

/** The same for the rooms. Those that get no copies all stay. */
function mirroredRooms(
  shapes: readonly RoomShape[],
  rule: KeepRule,
): RoomShape[] {
  const { symmetry, worldWidth: width, worldHeight: height } = rule;
  if (!copiesTiles(symmetry)) return [...shapes];
  const fateOf = fateBy(rule);
  const next: RoomShape[] = [];
  const used = new Set<string>();
  const put = (shape: RoomShape) => {
    used.add(shape.id);
    next.push(shape);
  };
  for (const one of shapes) {
    if (used.has(one.id)) continue;
    if (!isRoom(one) && !isHall(one)) {
      put(one);
      continue;
    }
    const copies = shapeCopies(one, { symmetry, width, height }).filter(
      (copy) => copy !== null,
    );
    const middle = middleOfShape(one);
    if (isAnyAngleRule(rule)) {
      const fate = fateOf(middle);
      if (fate === "stays") put(one);
      if (fate !== "copied") continue;
    } else if (!outranks(middle, copies.map(middleOfShape), rule)) continue;
    const group = one.group ?? one.id;
    put({ ...one, group });
    for (const copy of copies) {
      const known = shapes.find(
        (other) =>
          other.group === group && !used.has(other.id) && sameRoom(other, copy),
      );
      const { name: _, ...fresh } = withNewIds(copy);
      put(known ?? ({ ...fresh, group } as RoomShape));
    }
  }
  return next;
}

/** The entries of `list` that stay and the copies of those on the kept side, as `copies` makes
 *  them. */
function mirroredList<T extends MapPoint>(
  list: T[],
  rule: KeepRule,
  copies: (item: T) => T[],
): T[] {
  const fateOf = pointFateBy(rule);
  const kept = list.filter((item) => fateOf(item) === "copied");
  const stays = list.filter((item) => fateOf(item) !== "goes");
  return [...stays, ...kept.flatMap(copies)];
}

const whole = (p: MapPoint) => ({ x: Math.round(p.x), z: Math.round(p.z) });

export const middle = (shape: MapPoint[]) => ({
  x: shape.reduce((sum, c) => sum + c.x, 0) / shape.length,
  z: shape.reduce((sum, c) => sum + c.z, 0) / shape.length,
});

/**
 * The start boxes made symmetric. A box keeps its shapes and start points on
 * the kept side. A copy takes the name and place of a box that lost everything,
 * in order, so an East team stays East.
 */
function mirroredBoxes(boxes: StartBox[], rule: KeepRule): StartBox[] {
  const names: MirrorRule = { ...rule, on: true };
  const fateOf = fateBy(rule);
  const pointFateOf = pointFateBy(rule);
  // A turned place can be a rounding outside the map.
  const placed = (p: MapPoint) =>
    isAnyAngle(rule.symmetry) ? onMap(p, names) : whole(p);
  const next: (StartBox | null)[] = [];
  const slots: number[] = [];
  const kept: StartBox[] = [];
  for (const box of boxes) {
    const shapes = box.boxes.filter((s) => fateOf(middle(s)) !== "goes");
    const points = box.startPoints.filter((p) => pointFateOf(p) !== "goes");
    const emptied =
      shapes.length + points.length === 0 &&
      box.boxes.length + box.startPoints.length > 0;
    if (emptied) {
      slots.push(next.length);
      next.push(null);
    } else {
      next.push({ ...box, boxes: shapes, startPoints: points });
      kept.push({
        ...box,
        boxes: shapes.filter((s) => fateOf(middle(s)) === "copied"),
        startPoints: points.filter((p) => pointFateOf(p) === "copied"),
      });
    }
  }
  const emptiedBoxes = slots.map((i) => boxes[i]);
  let filled = 0;
  for (const box of kept) {
    for (const fold of copyFolds(
      rule.symmetry,
      rule.worldWidth,
      rule.worldHeight,
    )) {
      const taken = next.filter((b): b is StartBox => b !== null);
      const shapes = box.boxes
        .map((s) => s.map(fold))
        .filter((s) => !leavesMap(s, names))
        .map((s) => s.map(placed))
        .filter(
          (s) => !taken.some((b) => b.boxes.some((o) => sameShape(o, s))),
        );
      const points = box.startPoints
        .map(fold)
        .filter((p) => !leavesMap([p], names))
        .map(placed)
        .filter(
          (p) => !taken.some((b) => b.startPoints.some((o) => near(o, p))),
        );
      if (shapes.length + points.length === 0) continue;
      const slot = emptiedBoxes[filled];
      const copy = { boxes: shapes, startPoints: points };
      if (slot) {
        next[slots[filled]] = { ...slot, ...copy };
        filled++;
      } else {
        const shape = shapes[0] ?? points;
        next.push({ ...sideNames(shape, taken, names), ...copy });
      }
    }
  }
  return next.filter((b): b is StartBox => b !== null);
}

/** The document with everything placed made symmetric, or `doc` itself when
 *  that changes nothing. */
export function mirrorDoc(
  doc: MapDoc,
  rule: KeepRule,
  world: Pick<TileWorld, "find" | "sizeOf">,
): MapDoc {
  const { symmetry, worldWidth, worldHeight } = rule;
  const copies = symmetryCopies(symmetry, worldWidth, worldHeight);
  const copiesAt = (thing: MapPoint) =>
    copyPlaces(
      thing,
      copies,
      (one) => one.at(thing),
      symmetry,
      worldWidth,
      worldHeight,
    ).map(({ fold }) => fold);
  const copy = <T extends MapPoint & { rot?: number; marks?: Mark[] }>(
    thing: T,
  ): T[] => copiesAt(thing).map((fold) => copiedThing(thing, fold));
  // As `copy`, for a point of an overlay, whose `marks` is not read.
  const copyPoint = <T extends MapPoint & { rot?: number }>(point: T): T[] =>
    copiesAt(point).map((fold) => copiedPoint(point, fold));
  const placed = doc.tiles ?? [];
  const { tiles, copies: tileCopies } = mirroredTiles(
    placed,
    rule,
    world.sizeOf,
    newIds(doc),
  );
  const tileOf = new Map(placed.map((tile) => [tile.id, tile]));
  const kept = new Set(tiles.map(({ id }) => id));
  const isTiles = ({ tile }: MapFeature) =>
    tile !== undefined && tileOf.has(tile);
  // A copied tile brings its features, but for those of a tile that cannot be read.
  const ofTiles = doc.features.filter(isTiles).flatMap((feature) => {
    const tile = tileOf.get(feature.tile ?? "");
    if (!tile || !kept.has(tile.id)) return [];
    if (world.find(tile.set, tile.tile)) return [feature];
    const copied = (tileCopies.get(tile.id) ?? []).map(({ id, copy }) => ({
      ...copiedThing(feature, copy),
      tile: id,
    }));
    return [feature, ...copied];
  });
  const mirroredDoc: MapDoc = {
    ...doc,
    metalSpots: mirroredList(doc.metalSpots, rule, copy),
    features: [
      ...mirroredList(
        doc.features.filter((one) => !isTiles(one)),
        rule,
        copy,
      ),
      ...ofTiles,
    ],
    ...(doc.groundMarks && {
      groundMarks: mirroredList(doc.groundMarks, rule, copy),
    }),
    // Each overlay by itself, so that no point of one stands in the place of another's.
    ...(doc.overlays && {
      overlays: doc.overlays.map((overlay) => ({
        ...overlay,
        points: mirroredList(overlay.points, rule, copyPoint),
      })),
    }),
    startBoxes: mirroredBoxes(doc.startBoxes, rule),
    ...(doc.patches && { patches: mirroredPatches(doc.patches, rule) }),
  };
  const shapedDoc = doc.landforms
    ? withLandforms(mirroredDoc, mirroredLandforms(doc.landforms, rule))
    : mirroredDoc;
  const next = doc.rooms
    ? withRoomShapes(shapedDoc, mirroredRooms(doc.rooms.shapes, rule))
    : shapedDoc;
  if (placed.length > 0)
    return withTiles({ ...next, tiles }, tiles, {
      ...world,
      width: rule.worldWidth,
      height: rule.worldHeight,
    });
  return JSON.stringify(next) === JSON.stringify(doc) ? doc : next;
}

type StartRow = { x: string; z: string };

/** Where a start position row puts its team, or null for a row not filled in. */
export const rowPoint = (row: StartRow): MapPoint | null => {
  if (row.x.trim() === "" || row.z.trim() === "") return null;
  const p = { x: Number(row.x), z: Number(row.z) };
  return Number.isFinite(p.x) && Number.isFinite(p.z) ? p : null;
};

/**
 * The form's start positions, one row a team, with those off the kept side
 * replaced in order by copies of those on it. A row with no position stays. A ring or a line
 * puts copies between whole elmos, so those are rounded.
 */
export function mirrorStartRows(rows: StartRow[], rule: KeepRule): StartRow[] {
  const next: (StartRow | null)[] = [...rows];
  const slots: number[] = [];
  const copies: MapPoint[] = [];
  const { symmetry, worldWidth, worldHeight } = rule;
  const fateOf = pointFateBy(rule);
  const rounds = isAnyAngle(symmetry);
  rows.forEach((row, i) => {
    const p = rowPoint(row);
    if (!p) return;
    const fate = fateOf(p);
    if (fate === "stays") return;
    // Rounding can bring the copy of a place on a line into the kept slice.
    if (fate === "goes" || (rounds && copies.some((copy) => near(copy, p)))) {
      slots.push(i);
      next[i] = null;
      return;
    }
    const made = mirrored(p, symmetry, worldWidth, worldHeight);
    copies.push(...(rounds ? made.map(whole) : made));
  });
  copies.forEach(({ x, z }, i) => {
    const copy = { x: String(x), z: String(z) };
    if (i < slots.length) next[slots[i]] = copy;
    else next.push(copy);
  });
  return next.filter((r): r is StartRow => r !== null);
}
