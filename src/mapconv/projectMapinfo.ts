import { useSetting } from "@picoframe/frame";
import { useEffect, useRef } from "react";
import { type GroundDetail, readSavedGroundDetail } from "./groundDetail";
import {
  defaultMapinfoDraft,
  type MapinfoDraft,
  readSavedMapinfo,
} from "./mapinfoForm";

interface Saved {
  mapinfo: MapinfoDraft;
  ground?: GroundDetail;
}

interface Pending {
  outDir: string;
  mapinfo: MapinfoDraft;
  ground: GroundDetail | undefined;
}

/**
 * The Compile page's map info and ground detail, kept for each output folder,
 * so opening a project brings back its own (issue #6193). The draft holds only
 * the map last worked on. Returns what was kept for a folder.
 */
export function useProjectMapinfo(
  outDir: string,
  mapinfo: MapinfoDraft,
  ground: GroundDetail | undefined,
) {
  const [saved, setSaved] = useSetting<Record<string, Saved>>(
    "mapconv.projectMapinfo",
    {},
  );
  const latest = useRef(saved);
  latest.current = saved;
  const store = useRef(setSaved);
  store.current = setSaved;
  // The change waiting for its 400ms, with the folder it was made for.
  const pending = useRef<Pending | null>(null);

  const keep = (held: Pending) => {
    pending.current = null;
    const { [held.outDir]: _, ...rest } = latest.current;
    // Nothing set is not kept, so the folder's mapinfo.lua is read instead.
    const empty =
      held.ground === undefined &&
      JSON.stringify(held.mapinfo) === JSON.stringify(defaultMapinfoDraft);
    latest.current = empty
      ? rest
      : {
          ...rest,
          [held.outDir]: { mapinfo: held.mapinfo, ground: held.ground },
        };
    store.current(latest.current);
  };
  const keepRef = useRef(keep);
  keepRef.current = keep;

  useEffect(() => {
    // Switching folders writes the old folder's change into the old folder.
    const held = pending.current;
    if (held && held.outDir !== outDir) keepRef.current(held);
    if (!outDir) return;
    const next = { outDir, mapinfo, ground };
    pending.current = next;
    const id = setTimeout(() => keepRef.current(next), 400);
    return () => clearTimeout(id);
  }, [outDir, mapinfo, ground]);

  // Leaving the page writes a change that is still waiting, as useMapDoc does.
  useEffect(
    () => () => {
      if (pending.current) keepRef.current(pending.current);
    },
    [],
  );

  return (dir: string) => {
    const own = latest.current[dir];
    return (
      own && {
        mapinfo: readSavedMapinfo(own.mapinfo),
        ground: readSavedGroundDetail(own.ground),
      }
    );
  };
}
