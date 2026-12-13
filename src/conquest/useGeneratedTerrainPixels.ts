import { useEffect, useState } from "react";
import type { TerrainPixels } from "./galaxy3d/terrainLoad";
import { terrainPixelsOffThread } from "./landJobs";
import type { GalaxyDoc } from "./model";
import { generatedLandKey } from "./territories";

type Built = { key: string; pixels?: TerrainPixels; error?: string };

/**
 * The last land built, so the next view of the same map draws at once. The
 * campaign page and the briefing behind it show the same map one after the
 * other. A failure is not kept, so it is tried again.
 */
let lastBuilt: Built | null = null;

/** Forgets the last land built. For tests. */
export function forgetGeneratedTerrain(): void {
  lastBuilt = null;
}

/**
 * The land of a generated Cities or Territories document, for the strategic
 * view. A generated map stores no pixels, so they are built again from the
 * document, off the main thread. `pending` is true until they are in, and the
 * view must not be drawn before then: it places every marker at ground height
 * as it builds. A document with no generated land is never pending.
 */
export function useGeneratedTerrainPixels(doc: GalaxyDoc | undefined): {
  pending: boolean;
  pixels?: TerrainPixels;
  /** Why the land could not be built. */
  error?: string;
} {
  const key = doc ? generatedLandKey(doc) : null;
  const [built, setBuilt] = useState<Built | null>(() =>
    key !== null && lastBuilt?.key === key ? lastBuilt : null,
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: the key is everything about the document the land is built from
  useEffect(() => {
    if (!doc || key === null) return;
    if (lastBuilt?.key === key) {
      setBuilt(lastBuilt);
      return;
    }
    let cancelled = false;
    terrainPixelsOffThread(doc).then(
      (pixels) => {
        lastBuilt = { key, pixels };
        if (!cancelled) setBuilt(lastBuilt);
      },
      (err) => {
        if (cancelled) return;
        setBuilt({
          key,
          error: err instanceof Error ? err.message : String(err),
        });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [key]);

  if (key === null) return { pending: false };
  if (built?.key !== key) return { pending: true };
  return { pending: false, pixels: built.pixels, error: built.error };
}
