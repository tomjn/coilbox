/** Reading the image an author scatters features from (issue #6085). */

import { useEffect, useState } from "react";

import { mapconvThumbUrl } from "../lib/assetUrl";
import { errorText } from "../lib/helpers";
import { mcImageGrid, mcImageInfo } from "./bindings";
import { readMetalGrid } from "./metalGrid";
import { type ImagePlanes, imageGridSize } from "./scatterImage";

async function readPlanes(
  path: string,
  worldWidth: number,
  worldHeight: number,
): Promise<ImagePlanes> {
  const info = await mcImageInfo({ path });
  const { width, height } = imageGridSize(info, worldWidth, worldHeight);
  const [red, green, blue, alpha] = await Promise.all(
    (["red", "green", "blue", "alpha"] as const).map(async (channel) => {
      const { file } = await mcImageGrid({ path, width, height, channel });
      const grid = await readMetalGrid(mapconvThumbUrl(file), width, height);
      if (!grid) throw new Error("the image could not be read");
      return grid.bytes;
    }),
  );
  return { width, height, red, green, blue, alpha };
}

/**
 * The picked image's channels at the size a map of this size takes. `picked` is
 * a new object for each pick, so choosing a file again reads it again.
 */
export function useImagePlanes(
  picked: { path: string } | null,
  worldWidth: number,
  worldHeight: number,
): { planes: ImagePlanes | null; error: string | null; reading: boolean } {
  const [read, setRead] = useState<{
    of: { path: string };
    planes: ImagePlanes | null;
    error: string | null;
  } | null>(null);
  const wanted = picked && worldWidth > 0 && worldHeight > 0 ? picked : null;

  useEffect(() => {
    if (!wanted) return;
    let cancelled = false;
    readPlanes(wanted.path, worldWidth, worldHeight)
      .then((planes) => {
        if (!cancelled) setRead({ of: wanted, planes, error: null });
      })
      .catch((e: unknown) => {
        if (!cancelled)
          setRead({ of: wanted, planes: null, error: errorText(e) });
      });
    return () => {
      cancelled = true;
    };
  }, [wanted, worldWidth, worldHeight]);

  const current = wanted && read?.of === wanted ? read : null;
  return {
    planes: current?.planes ?? null,
    error: current?.error ?? null,
    reading: !!wanted && !current,
  };
}
