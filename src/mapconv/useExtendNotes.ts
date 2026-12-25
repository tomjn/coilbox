/** What to say before Apply about the copies that a map is to be extended with
 *  (issue #6675). */

import { useMemo } from "react";
import type { Extension } from "./bindings";
import { extendDoc, extendStartRows } from "./extendPlaced";
import { extended } from "./extendSides";
import type { MapDoc, MapPoint } from "./mapDoc";
import type { MapinfoDraft } from "./mapinfoForm";
import type { TileWorld } from "./tileEdits";
import { wrongLight } from "./tileTurn";

export function useExtendNotes({
  extension,
  size,
  doc,
  library,
  startRows,
  inFile,
  paintedLight,
}: {
  extension: Extension | null;
  size: { width: number; height: number } | null;
  doc: MapDoc;
  library: Pick<TileWorld, "find" | "sizeOf">;
  startRows: MapinfoDraft["startRows"];
  /** The start positions of mapinfo.lua. */
  inFile: readonly (MapPoint | null)[] | undefined;
  /** Whether light is painted in the map's own ground. */
  paintedLight: boolean;
}) {
  return useMemo(() => {
    if (!extension || !size) return null;
    const { notes } = extendDoc(doc, extension, size, library);
    const rows = extendStartRows(startRows, inFile ?? [], extension, size);
    const { copies } = extended(extension, size);
    return {
      ...notes,
      wrongLight:
        notes.wrongLight ||
        copies.some(({ way }) => wrongLight({ paintedLight }, way)),
      teams: rows?.length ?? 0,
    };
  }, [extension, size, doc, library, startRows, inFile, paintedLight]);
}
