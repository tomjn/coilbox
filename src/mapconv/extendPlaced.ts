/**
 * Puts a copy of what is placed on a map on each copy of its ground that the map is extended
 * with (issue #6675). Everything of the author's own stays, and comes before its copies, but
 * tiles and patches, which come after theirs because the last in the list is on top.
 */

import type { Extension } from "./bindings";
import { near, sameShape, sideNames } from "./boxEdits";
import { type ExtendedCopy, extended, extendedSymmetry } from "./extendSides";
import {
  foldedLandform,
  landformsOf,
  withLandforms,
  withNames,
} from "./landformEdits";
import type { Landform, MapDoc, MapPoint, RoomShape, StartBox } from "./mapDoc";
import type { MapinfoDraft } from "./mapinfoForm";
import { middle } from "./mirrorPlaced";
import { foldedPatch } from "./patchEdits";
import { copiedArea, copiedPoint, copiedThing } from "./placedCopies";
import {
  isOn,
  landformShowsOn,
  type Resized,
  resizeDoc,
  resizeStartRows,
  roomShowsOn,
  showsOn,
  startOf,
} from "./resizePlaced";
import {
  foldedShape,
  roomShapesOf,
  sameShape as sameRoom,
  withNewIds,
  withRoomShapes,
} from "./roomEdits";
import { laid, newIds, overlap, type TileWorld, withTiles } from "./tileEdits";
import { combined, UNTURNED, wayOf, wrongLight } from "./tileTurn";

/** The most teams that the engine reads starts for, as `MAX_TEAMS` in
 *  `mapinfo_write.rs`. */
export const MOST_TEAMS = 255;

export interface ExtendNotes {
  /** How many tiles and patches of the map reach over the edge onto another part of the new
   *  map, or have a copy that does. */
  over: { tiles: number; patches: number };
  /** How many tiles are without a copy, because nothing says how large they are. */
  unread: number;
  /** Whether light that is painted in a tile falls the wrong way on a copy. */
  wrongLight: boolean;
}

/** Whether a place is on a part of the map, or no more than an elmo from it. */
const isBeside = (
  at: MapPoint,
  { x, z, width, height }: MapPoint & Resized["from"],
) =>
  isOn(
    { x: at.x - x + 1, z: at.z - z + 1 },
    { width: width + 2, height: height + 2 },
  );

/** The copies from the bottom to the top. The one in the corner is under the other two, as
 *  each of those is under the author's own, so that both sides of a join are stacked alike. */
const stacked = <T>(layers: T[][]): T[] => layers.toReversed().flat();

/** The document of the map with its copies beside it. */
export function extendDoc(
  doc: MapDoc,
  extension: Extension,
  from: Resized["from"],
  world: Pick<TileWorld, "find" | "sizeOf">,
): { doc: MapDoc; notes: ExtendNotes } {
  const { resized, own, copies } = extended(extension, from);
  const { to } = resized;
  const { doc: moved } = resizeDoc(doc, resized, world);
  const notes: ExtendNotes = {
    over: { tiles: 0, patches: 0 },
    unread: 0,
    wrongLight: false,
  };
  const onOwn = ({ x, z }: MapPoint) =>
    isOn({ x: x - own.x, z: z - own.z }, own);
  // Without a gap, a thing on the edge and its copy are one. What was off the map has no
  // copy, which could land on the author's own ground.
  const joins = extension.across?.gap === 0 || extension.down?.gap === 0;
  /** `all`, and after them those that `copied` gives for each copy of the map. */
  const withCopies = <T extends MapPoint>(
    all: readonly T[],
    copied: (thing: T, copy: ExtendedCopy) => T | null,
    alike: (a: T, b: T) => boolean = () => true,
  ): T[] => {
    const result = [...all];
    const sources = all.filter(onOwn);
    for (const copy of copies) {
      // Few of the others are where this copy is, and only those can meet one of its own.
      const there = joins
        ? result.filter((one) => isBeside(one, copy.part))
        : [];
      const isThere = (thing: T) =>
        there.some((one) => near(one, thing) && alike(one, thing));
      result.push(
        ...sources
          .flatMap((thing) => copied(thing, copy) ?? [])
          .filter((thing) => !isThere(thing)),
      );
    }
    return result;
  };
  const parts = [own, ...copies.map(({ part }) => part)];
  /** Whether what lies in each part, by `shows`, reaches onto another one. */
  const reaches = (shows: (nth: number, part: typeof own) => boolean) =>
    parts.some((_, nth) =>
      parts.some((part, other) => other !== nth && shows(nth, part)),
    );

  const tiles = moved.tiles ?? [];
  const id = newIds(moved);
  const area = ({ x, z, width, height }: typeof own) => ({
    x,
    z,
    sizeX: width,
    sizeZ: height,
  });
  // The ids of the copies in each part, by those of their tiles.
  const ids = copies.map(() => new Map<string, string>());
  const layers = copies.map((copy, nth) =>
    tiles.flatMap((tile) => {
      const { sizeX, sizeZ, guessed } = world.sizeOf(tile);
      const covers = { x: tile.x, z: tile.z, sizeX, sizeZ };
      if (guessed ? copy.way !== UNTURNED : !overlap(covers, area(own)))
        return [];
      const { x, z } = copiedArea(covers, copy);
      const way = combined(wayOf(tile), copy.way);
      const copied = { ...laid(tile, { x, z, way }), id: id() };
      ids[nth].set(tile.id, copied.id);
      return [copied];
    }),
  );
  for (const tile of tiles) {
    const { sizeX, sizeZ, guessed } = world.sizeOf(tile);
    const own = world.find(tile.set, tile.tile)?.tile;
    if (copies.some(({ way }) => wrongLight(own, way))) notes.wrongLight = true;
    if (guessed) {
      if (ids.some((all) => !all.has(tile.id))) notes.unread++;
      continue;
    }
    if (!ids.some((all) => all.has(tile.id))) continue;
    const covers = { x: tile.x, z: tile.z, sizeX, sizeZ };
    const lies = [covers, ...copies.map((copy) => copiedArea(covers, copy))];
    if (reaches((nth, part) => overlap(lies[nth], area(part))))
      notes.over.tiles++;
  }

  const { patches = [] } = moved;
  const shown = patches.filter((patch) => showsOn(patch, own));
  const patchLayers = copies.map((copy) =>
    shown.map((patch) => ({
      ...foldedPatch(patch, copy.at, copy.way),
      id: crypto.randomUUID(),
    })),
  );
  notes.over.patches = shown.filter((patch, at) => {
    const lies = [patch, ...patchLayers.map((layer) => layer[at])];
    return reaches((nth, part) => showsOn(lies[nth], part));
  }).length;

  const tileOf = new Map(tiles.map((tile) => [tile.id, tile]));
  const symmetry = extendedSymmetry(extension);
  const extendedDoc: MapDoc = {
    ...moved,
    symmetry,
    metalSpots: withCopies(moved.metalSpots, copiedThing),
    features: withCopies(
      moved.features,
      (feature, copy) => {
        const copied = copiedThing(feature, copy);
        const tile = tileOf.get(feature.tile ?? "");
        if (!tile) return copied;
        // A copied tile brings its features, but for those of a tile that cannot be read.
        const copiedId = ids[copies.indexOf(copy)].get(tile.id);
        return copiedId && !world.find(tile.set, tile.tile)
          ? { ...copied, tile: copiedId }
          : null;
      },
      (a, b) => a.name.toLowerCase() === b.name.toLowerCase(),
    ),
    ...(moved.groundMarks && {
      groundMarks: withCopies(
        moved.groundMarks,
        copiedThing,
        (a, b) => a.picture === b.picture,
      ),
    }),
    // Each overlay by itself, so that no point of one stands in the place of another's.
    ...(moved.overlays && {
      overlays: moved.overlays.map((overlay) => ({
        ...overlay,
        points: withCopies(overlay.points, copiedPoint),
      })),
    }),
    startBoxes: withCopiedBoxes(moved.startBoxes),
    landforms: withCopiedLandforms(landformsOf(moved)),
    ...(patches.length > 0 && {
      patches: [...stacked(patchLayers), ...patches],
    }),
  };

  const shapedDoc = withLandforms(extendedDoc, landformsOf(extendedDoc));
  const next = moved.rooms
    ? withRoomShapes(shapedDoc, withCopiedRooms(roomShapesOf(moved)))
    : shapedDoc;

  /** Each room with its copies right after it, so that what is cut out of rooms is cut out of
   *  their copies too. Groups are as those of landforms below. */
  function withCopiedRooms(all: readonly RoomShape[]): RoomShape[] {
    const groups = new Map<string, string>();
    const groupIn = (key: string) => {
      const known = groups.get(key) ?? crypto.randomUUID();
      groups.set(key, known);
      return known;
    };
    const isOne = symmetry !== "none";
    return all.flatMap((one) => {
      if (!roomShowsOn(one, own)) return [one];
      const group = one.group ?? (isOne ? one.id : undefined);
      const made: RoomShape[] = [group === undefined ? one : { ...one, group }];
      for (const [nth, copy] of copies.entries()) {
        const { group: _, name: __, ...copied } = foldedShape(one, copy);
        // One across a join can be its own copy, or that of another in its group.
        const isThere = (other: RoomShape) =>
          sameRoom(other, copied as RoomShape);
        if (made.some(isThere) || (joins && all.some(isThere))) continue;
        const its =
          group === undefined || isOne ? group : groupIn(`${nth} ${group}`);
        made.push({
          ...withNewIds(copied as RoomShape),
          ...(its !== undefined && { group: its }),
        });
      }
      return made;
    });
  }

  /** Each landform with its copies right under it, as the members of a group have to follow
   *  each other. With a symmetry the copies are of its group, and that joins them where they
   *  meet. Without one, each part of the map has groups of its own. */
  function withCopiedLandforms(all: readonly Landform[]): Landform[] {
    const groups = new Map<string, string>();
    const groupIn = (key: string) => {
      const known = groups.get(key) ?? crypto.randomUUID();
      groups.set(key, known);
      return known;
    };
    // Those of one group go together, and before them all that is copied of them.
    const units: Landform[][] = [];
    for (const one of all) {
      const unit = units.find(
        ([first]) => one.group !== undefined && first.group === one.group,
      );
      if (unit) unit.push(one);
      else units.push([one]);
    }
    const there = new Set(all.map(({ id }) => id));
    const every = units.flatMap((unit) => {
      const shown = unit.filter((one) => landformShowsOn(one, own));
      const isOne = symmetry !== "none";
      const group =
        unit[0].group ?? (isOne && shown.length > 0 ? unit[0].id : undefined);
      const copied = copies.map((copy, nth) =>
        shown.map((one): Landform => {
          const { group: _, ...rest } = foldedLandform(one, copy);
          const its =
            group === undefined || isOne ? group : groupIn(`${nth} ${group}`);
          return {
            ...rest,
            id: crypto.randomUUID(),
            ...(its !== undefined && { group: its }),
          } as Landform;
        }),
      );
      return [
        ...stacked(copied),
        ...unit.map((one) => (group === undefined ? one : { ...one, group })),
      ];
    });
    return withNames(every, ({ id }) => !there.has(id));
  }

  function withCopiedBoxes(boxes: readonly StartBox[]): StartBox[] {
    const all = [...boxes];
    for (const copy of copies) {
      const there = joins ? [...all] : [];
      for (const box of boxes) {
        const shapes = box.boxes
          .filter((shape) => shape.length > 0)
          .filter((shape) => [...shape, middle(shape)].some(onOwn))
          .map((shape) => shape.map(copy.at))
          .filter(
            (shape) =>
              !there.some((one) =>
                one.boxes.some((its) => sameShape(its, shape)),
              ),
          );
        const points = box.startPoints
          .filter(onOwn)
          .map(copy.at)
          .filter(
            (at) =>
              !there.some((one) =>
                one.startPoints.some((its) => near(its, at)),
              ),
          );
        if (shapes.length + points.length === 0) continue;
        const names = sideNames(shapes[0] ?? points, all, {
          symmetry: "none",
          on: false,
          worldWidth: to.width,
          worldHeight: to.height,
        });
        all.push({ ...box, ...names, startPoints: points, boxes: shapes });
      }
    }
    return all;
  }

  if (tiles.length === 0) return { doc: next, notes };
  // The copies are in the document already, for the features that have their ids.
  const wanted = [...stacked(layers), ...tiles];
  return {
    doc: withTiles({ ...next, tiles: wanted }, wanted, { ...world, ...to }),
    notes,
  };
}

/** The start positions, moved, and after them those of one copy after another. A row that says
 *  no place is left out, because the engine reads no team after the first without a position.
 *  `inFile` is as {@link resizeStartRows} takes it. */
export function extendStartRows(
  rows: MapinfoDraft["startRows"],
  inFile: readonly (MapPoint | null)[],
  extension: Extension,
  from: Resized["from"],
): MapinfoDraft["startRows"] {
  const { resized, own, copies } = extended(extension, from);
  const moved = resizeStartRows(rows, inFile, resized).rows;
  if (moved === null) return null;
  const starts = moved.flatMap((row) => startOf(row) ?? []);
  const sources = starts.filter((at) =>
    isOn({ x: at.x - own.x, z: at.z - own.z }, own),
  );
  const joins = extension.across?.gap === 0 || extension.down?.gap === 0;
  const all = [...starts];
  for (const copy of copies) {
    const there = joins ? [...all] : [];
    all.push(
      ...sources
        .map(copy.at)
        .filter((at) => !there.some((start) => near(start, at))),
    );
  }
  return all.map(({ x, z }) => ({ x: String(x), z: String(z) }));
}
