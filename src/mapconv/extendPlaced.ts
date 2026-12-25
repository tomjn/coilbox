/**
 * Puts a copy of what is placed on a map on the copy of its ground that the map is extended
 * with (issue #6675). Everything of the author's own stays, and comes before its copy, but
 * tiles and patches, which come after theirs because the last in the list is on top.
 */

import type { Extension } from "./bindings";
import { sideNames } from "./boxEdits";
import { extended, extendedSymmetry } from "./extendSides";
import type { MapDoc, MapPoint, StartBox } from "./mapDoc";
import type { MapinfoDraft } from "./mapinfoForm";
import { middle, near, sameShape } from "./mirrorPlaced";
import { foldedPatch } from "./patchEdits";
import { copiedArea, copiedThing } from "./placedCopies";
import {
  isOn,
  type Resized,
  resizeDoc,
  resizeStartRows,
  showsOn,
  startOf,
} from "./resizePlaced";
import { laid, newIds, overlap, type TileWorld, withTiles } from "./tileEdits";
import { combined, wayOf, wrongLight } from "./tileTurn";

/** The most teams that the engine reads starts for, as `MAX_TEAMS` in
 *  `mapinfo_write.rs`. */
export const MOST_TEAMS = 255;

export interface ExtendNotes {
  /** How many tiles and patches of the map lie on its copy too, or have a copy that lies on
   *  the map, because they reach over the edge. */
  over: { tiles: number; patches: number };
  /** How many tiles have no copy, because nothing says how large they are. */
  unread: number;
  /** Whether light that is painted in a tile falls the wrong way on the copy. */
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

/** The document of the map with its copy beside it. */
export function extendDoc(
  doc: MapDoc,
  extension: Extension,
  from: Resized["from"],
  world: Pick<TileWorld, "find" | "sizeOf">,
): { doc: MapDoc; notes: ExtendNotes } {
  const { resized, copy, own, other } = extended(extension, from);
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
  const joins = extension.gap === 0;
  const withCopies = <T extends MapPoint>(
    all: readonly T[],
    copied: (thing: T) => T | null,
    alike: (a: T, b: T) => boolean = () => true,
  ): T[] => {
    const copies = all.filter(onOwn).flatMap((thing) => copied(thing) ?? []);
    // Few of the author's own are where the copy is, and only those can meet one.
    const there = joins ? all.filter((one) => isBeside(one, other)) : [];
    const isThere = (thing: T) =>
      there.some((one) => near(one, thing) && alike(one, thing));
    return [...all, ...copies.filter((thing) => !isThere(thing))];
  };

  const tiles = moved.tiles ?? [];
  const id = newIds(moved);
  const area = ({ x, z, width, height }: typeof own) => ({
    x,
    z,
    sizeX: width,
    sizeZ: height,
  });
  // The ids of the copies, by those of their tiles.
  const ids = new Map<string, string>();
  const copiedTiles = tiles.flatMap((tile) => {
    const { sizeX, sizeZ, guessed } = world.sizeOf(tile);
    if (guessed && extension.way !== "repeated") {
      notes.unread++;
      return [];
    }
    const covers = { x: tile.x, z: tile.z, sizeX, sizeZ };
    if (!guessed && !overlap(covers, area(own))) return [];
    const lies = copiedArea(covers, copy);
    if (!guessed && (overlap(covers, area(other)) || overlap(lies, area(own))))
      notes.over.tiles++;
    notes.wrongLight ||= wrongLight(
      world.find(tile.set, tile.tile)?.tile,
      copy.way,
    );
    const copied = {
      ...laid(tile, {
        x: lies.x,
        z: lies.z,
        way: combined(wayOf(tile), copy.way),
      }),
      id: id(),
    };
    ids.set(tile.id, copied.id);
    return [copied];
  });

  const { patches = [] } = moved;
  const copiedPatches = patches
    .filter((patch) => showsOn(patch, own))
    .map((patch) => {
      const copied = foldedPatch(patch, copy.at, copy.way);
      if (showsOn(patch, other) || showsOn(copied, own)) notes.over.patches++;
      return { ...copied, id: crypto.randomUUID() };
    });

  const tileOf = new Map(tiles.map((tile) => [tile.id, tile]));
  const next: MapDoc = {
    ...moved,
    symmetry: extendedSymmetry(extension),
    metalSpots: withCopies(moved.metalSpots, (spot) => copiedThing(spot, copy)),
    features: withCopies(
      moved.features,
      (feature) => {
        const copied = copiedThing(feature, copy);
        const tile = tileOf.get(feature.tile ?? "");
        if (!tile) return copied;
        // A copied tile brings its features, but for those of a tile that cannot be read.
        const copiedId = ids.get(tile.id);
        return copiedId && !world.find(tile.set, tile.tile)
          ? { ...copied, tile: copiedId }
          : null;
      },
      (a, b) => a.name.toLowerCase() === b.name.toLowerCase(),
    ),
    ...(moved.groundMarks && {
      groundMarks: withCopies(
        moved.groundMarks,
        (mark) => copiedThing(mark, copy),
        (a, b) => a.picture === b.picture,
      ),
    }),
    startBoxes: withCopiedBoxes(moved.startBoxes),
    ...(patches.length > 0 && { patches: [...copiedPatches, ...patches] }),
  };

  function withCopiedBoxes(boxes: readonly StartBox[]): StartBox[] {
    const all = [...boxes];
    for (const box of boxes) {
      const shapes = box.boxes
        .filter((shape) => shape.length > 0)
        .filter((shape) => [...shape, middle(shape)].some(onOwn))
        .map((shape) => shape.map(copy.at))
        .filter(
          (shape) =>
            !joins ||
            !boxes.some((one) =>
              one.boxes.some((its) => sameShape(its, shape)),
            ),
        );
      const points = box.startPoints
        .filter(onOwn)
        .map(copy.at)
        .filter(
          (at) =>
            !joins ||
            !boxes.some((one) => one.startPoints.some((its) => near(its, at))),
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
    return all;
  }

  if (tiles.length === 0) return { doc: next, notes };
  // The copies are in the document already, for the features that have their ids.
  const wanted = [...copiedTiles, ...tiles];
  return {
    doc: withTiles({ ...next, tiles: wanted }, wanted, { ...world, ...to }),
    notes,
  };
}

/** The start positions, moved, and those of the copy after them. A row that says no place is
 *  left out, because the engine reads no team after the first without a position. `inFile` is
 *  as {@link resizeStartRows} takes it. */
export function extendStartRows(
  rows: MapinfoDraft["startRows"],
  inFile: readonly (MapPoint | null)[],
  extension: Extension,
  from: Resized["from"],
): MapinfoDraft["startRows"] {
  const { resized, copy, own } = extended(extension, from);
  const moved = resizeStartRows(rows, inFile, resized).rows;
  if (moved === null) return null;
  const starts = moved.flatMap((row) => startOf(row) ?? []);
  const copies = starts
    .filter((at) => isOn({ x: at.x - own.x, z: at.z - own.z }, own))
    .map(copy.at)
    .filter(
      (at) => extension.gap > 0 || !starts.some((start) => near(start, at)),
    );
  return [...starts, ...copies].map(({ x, z }) => ({
    x: String(x),
    z: String(z),
  }));
}
