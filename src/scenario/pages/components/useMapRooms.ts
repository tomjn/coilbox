/**
 * The rooms and doors of the scenario's map (issue #7510), for the editor and the test drawer.
 *
 * Read again after each change of the library, because a map can be compiled again under its name.
 */

import { useEffect, useState } from "react";
import { useScanEpoch } from "@/content/config";
import { usePreferredTarget } from "@/play/config";
import type { MapRooms } from "../../mapRooms";
import { readMapRooms } from "../../readMapRooms";

export interface MapRoomsRead {
  /** Null for a map with no rooms. Undefined while it is not known, so that no check takes a door
   *  for one that is gone. */
  rooms: MapRooms | null | undefined;
  reading: boolean;
  failed: boolean;
}

/** The read of each map since the last change of the library, for the drawer over the editor. */
const reads = new Map<string, Promise<MapRooms | null>>();

export function useMapRooms(mapName: string | undefined): MapRoomsRead {
  const { target } = usePreferredTarget();
  const { enginePath, dataDir } = target ?? {};
  const epoch = useScanEpoch(enginePath, dataDir);
  const map =
    enginePath && dataDir && mapName
      ? `${dataDir}::${enginePath}::${mapName}::`
      : "";
  const key = map && `${map}${epoch}`;
  const [answer, setAnswer] = useState<{
    key: string;
    rooms?: MapRooms | null;
  } | null>(null);

  useEffect(() => {
    if (!enginePath || !dataDir || !mapName) return;
    let isOver = false;
    let read = reads.get(key);
    if (!read) {
      for (const old of reads.keys())
        if (old.startsWith(map)) reads.delete(old);
      read = readMapRooms({ enginePath, dataDir }, mapName);
      reads.set(key, read);
    }
    read.then(
      (rooms) => !isOver && setAnswer({ key, rooms }),
      (error) => {
        console.warn("could not read the rooms of the map", mapName, error);
        // Asked again the next time something wants it.
        reads.delete(key);
        if (!isOver) setAnswer({ key });
      },
    );
    return () => {
      isOver = true;
    };
  }, [enginePath, dataDir, mapName, map, key]);

  const now = key && answer?.key === key ? answer : null;
  return {
    rooms: now?.rooms,
    reading: !!key && !now,
    failed: !!now && now.rooms === undefined,
  };
}
