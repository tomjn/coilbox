/**
 * Changes to the patches of a map: the author's own pictures on part of its ground
 * (issue #6655). Each answers a whole document, so that each is one step for undo.
 */

import { normalRot } from "./featureEdits";
import type { MapDoc, MapPatch, MapPoint } from "./mapDoc";

/** How far in from its edges a new patch fades, in elmos. As the joins of tiles. */
export const PATCH_BLEND = 32;

/** The smallest side of a patch, in elmos, which is one pixel of the ground picture. */
const LEAST_SIDE = 1;

/** The elmos between two height samples. */
const HEIGHT_STEP = 8;

/** The map's sides in elmos. */
export interface MapSides {
  width: number;
  height: number;
}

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

/** The document with one of its patches changed. */
export const changePatch = (
  doc: MapDoc,
  id: string,
  change: PatchChange,
  map: MapSides,
): MapDoc =>
  withPatches(
    doc,
    patchesOf(doc).map((patch) =>
      patch.id === id ? changedPatch(patch, change, map) : patch,
    ),
  );

/** What a new patch is of. */
export interface PatchPicture {
  name: string;
  /** Its path in the project's folder. */
  picture: string;
  width: number;
  height: number;
}

/** The document with a new patch on top, its middle at a place. It has the size of its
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
  const patches = [...patchesOf(doc), changedPatch(patch, at, map)];
  return { doc: withPatches(doc, patches), id };
}

export const hasPatchHeights = (doc: MapDoc): boolean =>
  patchesOf(doc).some(({ heights }) => heights !== undefined);

/** The document with a patch that has no heightmap any more, so that the ground under it
 *  keeps its height. */
export const flattenPatch = (doc: MapDoc, id: string): MapDoc =>
  withPatches(
    doc,
    patchesOf(doc).map((patch) => {
      if (patch.id !== id) return patch;
      const { heights: _, low: _low, high: _high, ...rest } = patch;
      return rest;
    }),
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

export const deletePatch = (doc: MapDoc, id: string): MapDoc =>
  withPatches(
    doc,
    patchesOf(doc).filter((patch) => patch.id !== id),
  );

/** The document with a patch one place nearer the top, or the bottom for -1. */
export function reorderPatch(doc: MapDoc, id: string, by: 1 | -1): MapDoc {
  const patches = [...patchesOf(doc)];
  const from = patches.findIndex((patch) => patch.id === id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= patches.length) return doc;
  [patches[from], patches[to]] = [patches[to], patches[from]];
  return withPatches(doc, patches);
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
