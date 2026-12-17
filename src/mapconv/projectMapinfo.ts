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

  // biome-ignore lint/correctness/useExhaustiveDependencies: a change to the form is the trigger
  useEffect(() => {
    if (!outDir) return;
    const id = setTimeout(() => {
      const { [outDir]: _, ...rest } = latest.current;
      // Nothing set is not kept, so the folder's mapinfo.lua is read instead.
      const empty =
        ground === undefined &&
        JSON.stringify(mapinfo) === JSON.stringify(defaultMapinfoDraft);
      latest.current = empty
        ? rest
        : { ...rest, [outDir]: { mapinfo, ground } };
      setSaved(latest.current);
    }, 400);
    return () => clearTimeout(id);
  }, [outDir, mapinfo, ground]);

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
