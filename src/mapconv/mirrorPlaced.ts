/**
 * Make what is placed on a map symmetric (issue #6103): what stands on the kept
 * side stays, the rest goes, and mirrored copies of the kept ones take its
 * place. `keptSide` ranks a point the way `mirror.rs` ranks a pixel, so a thing
 * and the ground under it are on the same side.
 *
 * A terrain tile or a patch goes by its middle (issue #6643). One that reaches over the axis
 * stays as it is, without the copies that would cover part of it.
 */

import type { MirrorKeep } from "./bindings";
import { near, sameShape, sideNames } from "./boxEdits";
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
  StartBox,
} from "./mapDoc";
import type { MirrorRule } from "./metalEdits";
import { foldedPatch, overlap as patchesOverlap } from "./patchEdits";
import {
  clearCopies,
  copiedArea,
  copiedPoint,
  copiedThing,
  type PlacedCopy,
  symmetryCopies,
} from "./placedCopies";
import {
  copyFolds,
  isRing,
  mirrored,
  placesOf,
  type Symmetry,
} from "./symmetry";
import {
  laid,
  newIds,
  overlap,
  sameKey,
  type TileWorld,
  withTiles,
} from "./tileEdits";
import { TILE_GRID, type TileArea } from "./tileGround";
import { combined, wayOf } from "./tileTurn";

/** The sides, halves or quarters each kind can keep, the default first. Make symmetric is
 *  not there for a ring, which has none. */
export function sidesOf(symmetry: Symmetry): readonly MirrorKeep[] {
  if (isRing(symmetry)) return [];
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

export interface KeepRule {
  symmetry: Symmetry;
  keep: MirrorKeep;
  worldWidth: number;
  worldHeight: number;
}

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
  { keep, worldWidth, worldHeight }: KeepRule,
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

/** {@link keptSide} for many places. */
export function keptBy(rule: KeepRule): (p: MapPoint) => boolean {
  const { symmetry, worldWidth, worldHeight } = rule;
  const folds = copyFolds(symmetry, worldWidth, worldHeight);
  return (p) =>
    outranks(
      p,
      folds.map((fold) => fold(p)),
      rule,
    );
}

/** The number of the one that is kept, of a place and all its copies. The first of those that
 *  are the same place. */
export function keptOf(places: readonly MapPoint[], rule: KeepRule): number {
  let kept = 0;
  for (let n = 1; n < places.length; n++)
    if (!outranks(places[kept], [places[n]], rule)) kept = n;
  return kept;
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
 * that would lie over it or over another copy.
 */
function copiesOfKept<T extends MapPoint>(
  own: T,
  rule: KeepRule,
  copied: (own: T, copy: PlacedCopy) => T,
  middleOf: (one: T) => MapPoint,
  overlap: (a: T, b: T) => boolean,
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
 */
export function mirroredTiles(
  tiles: readonly PlacedTile[],
  rule: KeepRule,
  sizeOf: TileWorld["sizeOf"],
  id: () => string,
): { tiles: PlacedTile[]; copies: Map<string, TileCopy[]> } {
  const copies = new Map<string, TileCopy[]>();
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
    if (!outranks(middleOf(one), copies.map(middleOf), rule)) continue;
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

/** The kept entries of `list` and the copies of each, as `copies` makes them. */
function mirroredList<T extends MapPoint>(
  list: T[],
  rule: KeepRule,
  copies: (item: T) => T[],
): T[] {
  const kept = list.filter((item) => keptSide(item, rule));
  return [...kept, ...kept.flatMap(copies)];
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
  const next: (StartBox | null)[] = [];
  const slots: number[] = [];
  const kept: StartBox[] = [];
  for (const box of boxes) {
    const shapes = box.boxes.filter((s) => keptSide(middle(s), rule));
    const points = box.startPoints.filter((p) => keptSide(p, rule));
    const emptied =
      shapes.length + points.length === 0 &&
      box.boxes.length + box.startPoints.length > 0;
    if (emptied) {
      slots.push(next.length);
      next.push(null);
    } else {
      const stays = { ...box, boxes: shapes, startPoints: points };
      next.push(stays);
      kept.push(stays);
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
        .map((s) => s.map((c) => whole(fold(c))))
        .filter(
          (s) => !taken.some((b) => b.boxes.some((o) => sameShape(o, s))),
        );
      const points = box.startPoints
        .map((p) => whole(fold(p)))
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
  const copies = symmetryCopies(
    rule.symmetry,
    rule.worldWidth,
    rule.worldHeight,
  );
  const copy = <T extends MapPoint & { rot?: number; marks?: Mark[] }>(
    thing: T,
  ): T[] =>
    placesOf(thing, copies, (one) => one.at(thing)).map(({ fold }) =>
      copiedThing(thing, fold),
    );
  // As `copy`, for a point of an overlay, whose `marks` is not read.
  const copyPoint = <T extends MapPoint & { rot?: number }>(point: T): T[] =>
    placesOf(point, copies, (one) => one.at(point)).map(({ fold }) =>
      copiedPoint(point, fold),
    );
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
  const next = doc.landforms
    ? withLandforms(mirroredDoc, mirroredLandforms(doc.landforms, rule))
    : mirroredDoc;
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
 * replaced in order by copies of those on it. A row with no position stays.
 */
export function mirrorStartRows(rows: StartRow[], rule: KeepRule): StartRow[] {
  const next: (StartRow | null)[] = [...rows];
  const slots: number[] = [];
  const copies: StartRow[] = [];
  rows.forEach((row, i) => {
    const p = rowPoint(row);
    if (!p) return;
    if (!keptSide(p, rule)) {
      slots.push(i);
      next[i] = null;
      return;
    }
    for (const copy of mirrored(
      p,
      rule.symmetry,
      rule.worldWidth,
      rule.worldHeight,
    )) {
      copies.push({ x: String(copy.x), z: String(copy.z) });
    }
  });
  copies.forEach((copy, i) => {
    if (i < slots.length) next[slots[i]] = copy;
    else next.push(copy);
  });
  return next.filter((r): r is StartRow => r !== null);
}
