/** The problem of features that block the wrong ground and that Lua cannot place (issue #7489). */

import { plural } from "@lingui/core/macro";
import { useEffect, useState } from "react";
import type { MapFeature } from "./mapDoc";
import type { Problem } from "./problems";
import {
  blocksWrongGround,
  type Footprint,
  facesSideways,
  whyNoLua,
} from "./turnedFeatures";
import { PROBLEMS_DELAY_MS } from "./useProblems";

export function useWrongGround({
  features,
  outDir,
  folder,
  readTypes,
  version,
}: {
  /** What goes in the map file, or null when nothing does. */
  features: MapFeature[] | null;
  outDir: string;
  folder: string;
  readTypes: () => Promise<ReadonlyMap<string, Footprint>>;
  /** Changes when something was written into the map's folder. */
  version: number;
}): Problem | null {
  const [problem, setProblem] = useState<Problem | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: version is the trigger to look again
  useEffect(() => {
    if (!features || outDir === "") {
      setProblem(null);
      return;
    }
    let live = true;
    const id = setTimeout(async () => {
      // Asked first, because the types can take a scan of the installed games.
      const why = features.some((f) => facesSideways(f.rot))
        ? await whyNoLua(outDir, folder)
        : null;
      const wrong =
        why === null
          ? []
          : await readTypes().then(
              (types) => blocksWrongGround(features, types),
              () => [],
            );
      if (!live) return;
      setProblem(
        wrong.length === 0
          ? null
          : {
              level: "warning",
              text: plural(wrong.length, {
                one: `# feature that is turned sideways blocks the wrong ground, because the map file holds it. Coilbox cannot place it with Lua: ${why}.`,
                other: `# features that are turned sideways block the wrong ground, because the map file holds them. Coilbox cannot place them with Lua: ${why}.`,
              }),
              where: {
                tool: "features",
                at: { x: wrong[0].x, z: wrong[0].z },
              },
            },
      );
    }, PROBLEMS_DELAY_MS);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [features, outDir, folder, readTypes, version]);
  return problem;
}
