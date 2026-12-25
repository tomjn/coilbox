/**
 * Changes to the patches of a map: the author's own pictures on part of its ground
 * (issue #6655). Each answers a whole document, so that each is one step for undo.
 *
 * Where the map has a symmetry, a new patch gets its copies, and a change to a patch is made
 * to its copies too. The document has no link between a patch and its copies. They are found
 * by where they are and how they lie, as `tileEdits.ts` finds those of a tile.
 */

import { normalRot } from "./featureEdits";
import type { MapDoc, MapPatch, MapPoint } from "./mapDoc";
import { clearCopies } from "./placedCopies";
import { copyFolds, type Symmetry } from "./symmetry";
import { SYMMETRY_WAYS, type TileWay } from "./tileTurn";

/** How far in from its edges a new patch fades, in elmos. As the joins of tiles. */
export const PATCH_BLEND = 32;

/** The smallest side of a patch, in elmos, which is one pixel of the ground picture. */
const LEAST_SIDE = 1;

/** The elmos between two height samples. */
const HEIGHT_STEP = 8;

/** Closer than this, in elmos or degrees, two patches lie alike. A copy adds up fractions in
 *  another order than its patch does. */
const ALIKE = 0.01;

/** The map's sides in elmos. */
export interface MapSides {
  width: number;
  height: number;
  /** What adding and changing keep both sides alike by. */
  symmetry?: Symmetry;
}

/** The longest side of a patch that is of use on a map. A square one of this size, twice the
 *  map's diagonal, covers all of the map from any place on it and at any angle. */
export const largestSide = ({
  width,
  height,
}: Pick<MapSides, "width" | "height">): number => 2 * Math.hypot(width, height);

export const patchesOf = (doc: MapDoc): MapPatch[] => doc.patches ?? [];

function withPatches(doc: MapDoc, patches: MapPatch[]): MapDoc {
  if (patches.length > 0) return { ...doc, patches };
  const { patches: _, ...rest } = doc;
  return rest as MapDoc;
}

/** The cosine and the sine of a patch's angle, with those of a quarter turn exact. */
export function turnOf(angle: number): { cos: number; sin: number } {
  const turned = normalRot(angle);
  if (turned % 90 === 0) {
    const [cos, sin] = [
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
    ][turned / 90];
    return { cos, sin };
  }
  const radians = (turned * Math.PI) / 180;
  return { cos: Math.cos(radians), sin: Math.sin(radians) };
}

/** Half the sides of the box round a patch as it lies. */
export function halfBox({
  sizeX,
  sizeZ,
  angle,
}: Pick<MapPatch, "sizeX" | "sizeZ" | "angle">): MapPoint {
  const { cos, sin } = turnOf(angle);
  return {
    x: (sizeX * Math.abs(cos) + sizeZ * Math.abs(sin)) / 2,
    z: (sizeX * Math.abs(sin) + sizeZ * Math.abs(cos)) / 2,
  };
}

/**
 * The patch on whole elmos, so that Compile can copy the pixels of one at its own size.
 * That is its corner while it lies along the map, and its middle at any other angle. One
 * with heights is on a sample of the map's, which are 8 elmos apart.
 */
function snapped(patch: MapPatch): MapPatch {
  const half =
    normalRot(patch.angle) % 90 === 0 ? halfBox(patch) : { x: 0, z: 0 };
  const step = patch.heights === undefined ? 1 : HEIGHT_STEP;
  const snap = (at: number, half: number) =>
    Math.round((at - half) / step) * step + half;
  return { ...patch, x: snap(patch.x, half.x), z: snap(patch.z, half.z) };
}

/** The changes that put a patch on whole elmos again. */
const SNAPS = ["x", "z", "sizeX", "sizeZ", "heights"] as const;

const held = (at: number, side: number) => Math.min(side, Math.max(0, at));

/** What can be changed about a patch. */
export type PatchChange = Partial<
  Pick<
    MapPatch,
    | "x"
    | "z"
    | "sizeX"
    | "sizeZ"
    | "angle"
    | "blend"
    | "heights"
    | "low"
    | "high"
  >
>;

/**
 * The patch with a change. One that is moved has its middle held to the map, so that it
 * cannot be lost. One that a smaller map left with its middle off it stays there until
 * then. A turn keeps the middle where it is, off whole elmos too, because a snap at each
 * step would move the patch as it turns.
 */
export function changedPatch(
  patch: MapPatch,
  change: PatchChange,
  map: MapSides,
): MapPatch {
  const next = { ...patch, ...change };
  const changed = {
    ...next,
    x: change.x === undefined ? patch.x : held(change.x, map.width),
    z: change.z === undefined ? patch.z : held(change.z, map.height),
    sizeX: Math.max(LEAST_SIDE, next.sizeX),
    sizeZ: Math.max(LEAST_SIDE, next.sizeZ),
    angle: normalRot(next.angle),
    blend: Math.max(0, next.blend),
  };
  return SNAPS.some((key) => key in change) ? snapped(changed) : changed;
}

/** Whether two patches cover some of the same ground. Two that only touch do not. */
export function overlap(a: MapPatch, b: MapPatch): boolean {
  const [ours, theirs] = [patchCorners(a), patchCorners(b)];
  // They are apart where a line along a side of one has nothing of both on it.
  return [a, b].every(({ angle }) => {
    const { cos, sin } = turnOf(angle);
    return [
      [cos, sin],
      [-sin, cos],
    ].every(([x, z]) => {
      const along = (corners: MapPoint[]) =>
        corners.map((corner) => corner.x * x + corner.z * z);
      const [mine, other] = [along(ours), along(theirs)];
      return (
        Math.max(...mine) > Math.min(...other) + ALIKE &&
        Math.max(...other) > Math.min(...mine) + ALIKE
      );
    });
  });
}

/** A patch taken to where `fold` puts its middle, and turned and mirrored as `way` does a
 *  tile. For a symmetry they are one of `copyFolds` and the same one of `SYMMETRY_WAYS`. */
export function foldedPatch(
  patch: MapPatch,
  fold: (at: MapPoint) => MapPoint,
  way: TileWay,
): MapPatch {
  const { mirror = false, ...rest } = patch;
  // A patch is mirrored first and then turned, so a mirror turns its angle round.
  const angle = way.mirror ? -patch.angle : patch.angle;
  return {
    ...rest,
    ...fold({ x: patch.x, z: patch.z }),
    angle: normalRot(angle + 90 * way.turn),
    ...(mirror !== way.mirror && { mirror: true }),
  };
}

/**
 * A patch as each of its copies is to be, in the order of `copyFolds` and all with its own
 * id, without those that `clearCopies` leaves out for one that reaches over an axis.
 */
function copiesOf(
  patch: MapPatch,
  { symmetry = "none", width, height }: MapSides,
): MapPatch[] {
  const copies = copyFolds(symmetry, width, height).map((fold, n) =>
    foldedPatch(patch, fold, SYMMETRY_WAYS[symmetry][n]),
  );
  return clearCopies(patch, copies, symmetry, overlap);
}

/** Whether two patches put the same on the same ground. */
function alike(a: MapPatch, b: MapPatch): boolean {
  const near = (a = 0, b = 0) => Math.abs(a - b) < ALIKE;
  const turned = normalRot(a.angle - b.angle);
  return (
    a.picture === b.picture &&
    a.heights === b.heights &&
    (a.mirror ?? false) === (b.mirror ?? false) &&
    near(Math.min(turned, 360 - turned)) &&
    near(a.x, b.x) &&
    near(a.z, b.z) &&
    near(a.sizeX, b.sizeX) &&
    near(a.sizeZ, b.sizeZ) &&
    near(a.blend, b.blend) &&
    near(a.low, b.low) &&
    near(a.high, b.high)
  );
}

/** The ids of a patch's copies in the order of `copyFolds`, with null where there is none. */
function foundCopies(
  patches: readonly MapPatch[],
  patch: MapPatch,
  map: MapSides,
): (string | null)[] {
  const taken = new Set([patch.id]);
  return copiesOf(patch, map).map((copy) => {
    const found = patches.findLast(
      (one) => !taken.has(one.id) && alike(one, copy),
    );
    if (found) taken.add(found.id);
    return found?.id ?? null;
  });
}

/** The copies of a patch, which change with it. */
export function patchCopies(
  doc: MapDoc,
  id: string,
  map: MapSides,
): MapPatch[] {
  const patches = patchesOf(doc);
  const patch = patches.find((one) => one.id === id);
  const ids = patch ? foundCopies(patches, patch, map) : [];
  return patches.filter((one) => ids.includes(one.id));
}

/** New copies of a patch, but for those that are there already. */
function newCopies(
  patches: readonly MapPatch[],
  patch: MapPatch,
  map: MapSides,
): MapPatch[] {
  return copiesOf(patch, map).flatMap((copy, n) => {
    if (patches.some((one) => one.id !== patch.id && alike(one, copy)))
      return [];
    // The same at each move of a drag, so that the view can keep what it drew.
    const id = `${patch.id}-${n + 1}`;
    const free = patches.every((one) => one.id !== id);
    return [{ ...copy, id: free ? id : crypto.randomUUID() }];
  });
}

/**
 * The document with one of its patches changed, and its copies to match. A patch that comes
 * to reach over an axis loses the copies that it cannot have there, and one that no longer
 * does gets them.
 */
function editPatch(
  doc: MapDoc,
  id: string,
  map: MapSides,
  change: (patch: MapPatch) => MapPatch,
): MapDoc {
  const patches = patchesOf(doc);
  const patch = patches.find((one) => one.id === id);
  if (!patch) return doc;
  const next = change(patch);
  const found = foundCopies(patches, patch, map);
  const copies = copiesOf(next, map);
  if (found.length === copies.length)
    return withPatches(
      doc,
      patches.map((one) => {
        if (one.id === id) return next;
        const at = found.indexOf(one.id);
        return at < 0 ? one : { ...copies[at], id: one.id, name: one.name };
      }),
    );
  const kept = patches.filter((one) => !found.includes(one.id));
  return withPatches(
    doc,
    kept.flatMap((one) =>
      one.id === id ? [next, ...newCopies(kept, next, map)] : [one],
    ),
  );
}

/** The document with one of its patches changed. */
export const changePatch = (
  doc: MapDoc,
  id: string,
  change: PatchChange,
  map: MapSides,
): MapDoc =>
  editPatch(doc, id, map, (patch) => changedPatch(patch, change, map));

/** A patch turned or mirrored as it lies, about its middle and then on whole elmos, or on
 *  the map's samples with heights, so that Compile can copy its pixels.
 *
 *  Sides that differ by an odd number put the corner of a turned patch halfway between two
 *  places. It goes up from there onto its side and down again off it, so that two quarter
 *  turns end where they began. */
export function turnedPatch(patch: MapPatch, way: TileWay): MapPatch {
  const next = foldedPatch(patch, (at) => at, way);
  if (next.angle % 90 !== 0) return next;
  const half = halfBox(next);
  const step = next.heights === undefined ? 1 : HEIGHT_STEP;
  const round = (n: number) =>
    next.angle % 180 === 0 ? Math.ceil(n - 0.5) : Math.floor(n + 0.5);
  const snap = (at: number, half: number) =>
    round((at - half) / step) * step + half;
  return { ...next, x: snap(next.x, half.x), z: snap(next.z, half.z) };
}

/** The document with one of its patches turned or mirrored. */
export const turnPatch = (
  doc: MapDoc,
  id: string,
  way: TileWay,
  map: MapSides,
): MapDoc => editPatch(doc, id, map, (patch) => turnedPatch(patch, way));

/** What a new patch is of. */
export interface PatchPicture {
  name: string;
  /** Its path in the project's folder. */
  picture: string;
  width: number;
  height: number;
}

/** The document with a new patch and its copies on top, its middle at a place. It has the size of its
 *  picture, or less where that is larger than the map. */
export function addPatch(
  doc: MapDoc,
  { name, picture, width, height }: PatchPicture,
  at: MapPoint,
  map: MapSides,
): { doc: MapDoc; id: string } {
  const share = Math.min(1, map.width / width, map.height / height);
  const id = crypto.randomUUID();
  const patch: MapPatch = {
    id,
    name,
    picture,
    x: at.x,
    z: at.z,
    sizeX: share < 1 ? Math.round(width * share) : width,
    sizeZ: share < 1 ? Math.round(height * share) : height,
    angle: 0,
    blend: PATCH_BLEND,
  };
  const patches = patchesOf(doc);
  const added = changedPatch(patch, at, map);
  const copies = newCopies(patches, added, map);
  return { doc: withPatches(doc, [...patches, added, ...copies]), id };
}

export const hasPatchHeights = (doc: MapDoc): boolean =>
  patchesOf(doc).some(({ heights }) => heights !== undefined);

/** The document with a patch that has no heightmap any more, so that the ground under it
 *  keeps its height. */
export const flattenPatch = (doc: MapDoc, id: string, map: MapSides): MapDoc =>
  editPatch(
    doc,
    id,
    map,
    ({ heights: _, low: _low, high: _high, ...rest }) => rest,
  );

/** The document with the patches that have heights raised, for a change of sea level. */
export const raisePatches = (doc: MapDoc, by: number): MapDoc =>
  hasPatchHeights(doc)
    ? withPatches(
        doc,
        patchesOf(doc).map((patch) =>
          patch.heights === undefined
            ? patch
            : {
                ...patch,
                low: (patch.low ?? 0) + by,
                high: (patch.high ?? 0) + by,
              },
        ),
      )
    : doc;

export function deletePatch(doc: MapDoc, id: string, map: MapSides): MapDoc {
  const patches = patchesOf(doc);
  const patch = patches.find((one) => one.id === id);
  if (!patch) return doc;
  const gone = [id, ...foundCopies(patches, patch, map)];
  return withPatches(
    doc,
    patches.filter((one) => !gone.includes(one.id)),
  );
}

/** The document with a patch past the next one up, or down for -1. It goes with its copies
 *  past all the copies of that one, and they end side by side. The next one can lie on the
 *  other side of the map, so past it alone the two sides would be stacked differently. It is
 *  `doc` itself where there is no such patch. */
export function reorderPatch(
  doc: MapDoc,
  id: string,
  by: 1 | -1,
  map: MapSides,
): MapDoc {
  const patches = patchesOf(doc);
  const from = patches.findIndex((patch) => patch.id === id);
  if (from < 0) return doc;
  const own = [id, ...foundCopies(patches, patches[from], map)];
  const other = (patch: MapPatch) => !own.includes(patch.id);
  const past =
    by > 0
      ? patches.slice(from + 1).find(other)
      : patches.slice(0, from).findLast(other);
  if (!past) return doc;
  const beside = [past.id, ...foundCopies(patches, past, map)];
  const rest = patches.filter(other);
  const isBeside = ({ id }: MapPatch) => beside.includes(id);
  const to =
    by > 0 ? rest.findLastIndex(isBeside) + 1 : rest.findIndex(isBeside);
  const moved = patches.filter((patch) => !other(patch));
  return withPatches(doc, [...rest.slice(0, to), ...moved, ...rest.slice(to)]);
}

/** The top patch at a place on the map. A clear part of its picture counts. */
export function patchAt(
  patches: readonly MapPatch[],
  at: MapPoint,
): MapPatch | undefined {
  return patches.findLast(({ x, z, sizeX, sizeZ, angle }) => {
    const { cos, sin } = turnOf(angle);
    const across = (at.x - x) * cos + (at.z - z) * sin;
    const down = (at.z - z) * cos - (at.x - x) * sin;
    return Math.abs(across) <= sizeX / 2 && Math.abs(down) <= sizeZ / 2;
  });
}

/** The four corners of a patch as it lies, going round it. */
export function patchCorners(patch: MapPatch): MapPoint[] {
  const { cos, sin } = turnOf(patch.angle);
  const [x, z] = [patch.sizeX / 2, patch.sizeZ / 2];
  return [
    [-x, -z],
    [x, -z],
    [x, z],
    [-x, z],
  ].map(([across, down]) => ({
    x: patch.x + across * cos - down * sin,
    z: patch.z + across * sin + down * cos,
  }));
}
