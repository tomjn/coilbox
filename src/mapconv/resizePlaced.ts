/**
 * Moves what is placed on a map with the ground under it when ground is added at the west
 * or the north (issue #6656).
 */

import type { MapDoc, MapPoint } from "./mapDoc";
import type { MapinfoDraft } from "./mapinfoForm";
import { type TileWorld, withTiles } from "./tileEdits";

export interface Resized {
  /** How far everything moves, in elmos. */
  by: MapPoint;
  /** The map's sides in elmos, before and after. */
  from: { width: number; height: number };
  to: { width: number; height: number };
}

/** The document with everything placed at its new place. The marks of a spot or a vent are
 *  from their owner, so they stay as they are. */
export function resizeDoc(
  doc: MapDoc,
  { by, from, to }: Resized,
  world: Pick<TileWorld, "find" | "sizeOf">,
): MapDoc {
  const move = <T extends MapPoint>(at: T): T => ({
    ...at,
    x: at.x + by.x,
    z: at.z + by.z,
  });
  // First what the tiles' features are at the old size. One that is no longer its tile's is
  // then the author's, and moves as such.
  const before = doc.tiles?.length
    ? withTiles(doc, doc.tiles, { ...world, ...from })
    : doc;
  const next: MapDoc = {
    ...before,
    metalSpots: before.metalSpots.map(move),
    // A tile takes its own features along.
    features: before.features.map((feature) =>
      feature.tile === undefined ? move(feature) : feature,
    ),
    startBoxes: before.startBoxes.map((box) => ({
      ...box,
      startPoints: box.startPoints.map(move),
      boxes: box.boxes.map((polygon) => polygon.map(move)),
    })),
    ...(before.groundMarks && { groundMarks: before.groundMarks.map(move) }),
    ...(before.patches && { patches: before.patches.map(move) }),
  };
  return before.tiles?.length
    ? withTiles(next, before.tiles.map(move), { ...world, ...to })
    : next;
}

type StartRows = NonNullable<MapinfoDraft["startRows"]>;

/** The form's start positions, moved. A row with no position stays as it is typed. */
export function resizeStartRows(rows: StartRows, by: MapPoint): StartRows {
  const reads = (text: string) =>
    text.trim() !== "" && Number.isFinite(Number(text));
  return rows.map((row) =>
    reads(row.x) && reads(row.z)
      ? {
          ...row,
          x: String(Number(row.x) + by.x),
          z: String(Number(row.z) + by.z),
        }
      : row,
  );
}
