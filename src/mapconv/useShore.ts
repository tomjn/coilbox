import { useEffect, useMemo, useState } from "react";
import { type Heights, sentHeights } from "./playability";
import { shoreOffThread } from "./playabilityJobs";

/**
 * How close the waterline is on the map, by {@link shoreNear}, for the 3D view's Shore rule.
 * Null while the rule is off, or until it is first worked out. The last one stays until the
 * next is there, so the sand moves once the ground has sat still.
 */
export function useShore({
  folder,
  heights,
  shore,
}: {
  /** The project's folder. */
  folder: string;
  /** The ground once it has sat still, or null while it is not known. */
  heights: Heights | null;
  /** Null where the rule is off. */
  shore: { land: number; water: number } | null;
}): Uint8Array | null {
  const [made, setMade] = useState<{ of: string; near: Uint8Array } | null>(
    null,
  );
  const land = shore?.land;
  const water = shore?.water;
  const of = useMemo(
    () => heights && `${folder}|${heights.width}x${heights.height}`,
    [folder, heights],
  );
  useEffect(() => {
    if (!heights || !of || land === undefined || water === undefined) return;
    const abort = new AbortController();
    shoreOffThread({ heights: sentHeights(heights), land, water }, abort.signal)
      .then((near) => {
        if (!abort.signal.aborted) setMade({ of, near });
      })
      // The sand stays where it was.
      .catch(() => {});
    return () => abort.abort();
  }, [heights, of, land, water]);
  return land !== undefined && made && (!of || made.of === of)
    ? made.near
    : null;
}
