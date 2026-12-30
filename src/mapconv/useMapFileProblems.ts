/** The problems of features that the map file holds and that Lua cannot place: those that block
 *  the wrong ground (issue #7489), and vents that a game deletes (issue #7520). */

import { plural, t } from "@lingui/core/macro";
import { useEffect, useState } from "react";
import type { MapFeature } from "./mapDoc";
import type { Problem } from "./problems";
import {
  blocksWrongGround,
  type Footprint,
  facesSideways,
  readMapLua,
  ventsOf,
} from "./turnedFeatures";
import { PROBLEMS_DELAY_MS } from "./useProblems";

const NONE: Problem[] = [];
const NO_FEATURES: MapFeature[] = [];

export function useMapFileProblems({
  features = NO_FEATURES,
  own,
  outDir,
  folder,
  readTypes,
  version,
}: {
  /** What goes in the map file. */
  features?: MapFeature[];
  /** Whether that is the author's own features file, of which Compile takes nothing out. */
  own: boolean;
  outDir: string;
  folder: string;
  readTypes: () => Promise<ReadonlyMap<string, Footprint>>;
  /** Changes when something was written into the map's folder. */
  version: number;
}): Problem[] {
  const [problems, setProblems] = useState(NONE);
  // biome-ignore lint/correctness/useExhaustiveDependencies: version is the trigger to look again
  useEffect(() => {
    if (features.length === 0 || outDir === "") {
      setProblems(NONE);
      return;
    }
    let live = true;
    const id = setTimeout(async () => {
      const { why: luaWhy, runsGaia } = await readMapLua(outDir, folder);
      const why = own ? t`they come from a features file of your own` : luaWhy;
      // The types can take a scan of the installed games.
      const types =
        why !== null &&
        (runsGaia || (!own && features.some((f) => facesSideways(f.rot))))
          ? await readTypes().catch(() => null)
          : null;
      if (!live) return;
      if (types === null) {
        setProblems(NONE);
        return;
      }
      const wrong = own ? [] : blocksWrongGround(features, types);
      const lost = runsGaia ? ventsOf(features, types) : [];
      const at = ({ x, z }: MapFeature): Problem["where"] => ({
        tool: "features",
        at: { x, z },
      });
      const found: Problem[] = [];
      if (wrong.length > 0)
        found.push({
          level: "warning",
          text: plural(wrong.length, {
            one: `# feature that is turned sideways blocks the wrong ground, because the map file holds it. Coilbox cannot place it with Lua: ${why}.`,
            other: `# features that are turned sideways block the wrong ground, because the map file holds them. Coilbox cannot place them with Lua: ${why}.`,
          }),
          where: at(wrong[0]),
        });
      if (lost.length > 0)
        found.push({
          level: "warning",
          text: plural(lost.length, {
            one: `# geothermal vent can be missing in some games, such as Splinter Faction. They delete the vents of the map file on a map with a LuaGaia/main.lua. Coilbox cannot place it with Lua: ${why}.`,
            other: `# geothermal vents can be missing in some games, such as Splinter Faction. They delete the vents of the map file on a map with a LuaGaia/main.lua. Coilbox cannot place them with Lua: ${why}.`,
          }),
          where: at(lost[0]),
        });
      setProblems(found.length > 0 ? found : NONE);
    }, PROBLEMS_DELAY_MS);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [features, own, outDir, folder, readTypes, version]);
  return problems;
}
