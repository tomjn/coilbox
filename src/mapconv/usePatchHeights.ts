/**
 * The heights of the map with its patches, for the 3D view and what measures the map
 * (issue #6655).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { mapconvThumbUrl } from "@/lib/assetUrl";
import { errorText } from "@/lib/helpers";
import { mcReadPatchHeights } from "./bindings";
import { HEIGHTS_DELAY_MS } from "./heightsDelay";
import { createLiveHeights, type LiveHeights } from "./liveHeights";
import type { MapPatch } from "./mapDoc";
import {
  type LaidPatch,
  type PatchAlpha,
  PatchHeights,
  type PatchRelief,
} from "./patchHeights";
import type { Heights } from "./playability";
import type { PatchFault } from "./usePatchArt";

async function loadRelief(
  folder: string,
  heights: string,
): Promise<PatchRelief> {
  const { file, columns, rows } = await mcReadPatchHeights({ folder, heights });
  const bytes = await (await fetch(mapconvThumbUrl(file))).arrayBuffer();
  if (bytes.byteLength !== columns * rows * 2)
    throw new Error("the heights in the cache are not those of the patch");
  return { words: new Uint16Array(bytes), columns, rows };
}

const alphas = new WeakMap<HTMLImageElement, PatchAlpha | null>();

/** How solid a picture is, or null where all of it is. */
function alphaOf(image: HTMLImageElement): PatchAlpha | null {
  const known = alphas.get(image);
  if (known !== undefined) return known;
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  let alpha: PatchAlpha | null = null;
  if (context) {
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const values = new Uint8Array(data.length / 4);
    for (let at = 0; at < values.length; at++) values[at] = data[at * 4 + 3];
    if (values.some((value) => value < 255))
      alpha = { values, columns: canvas.width, rows: canvas.height };
  }
  alphas.set(image, alpha);
  return alpha;
}

export function usePatchHeights({
  folder,
  revision,
  patches,
  pictures,
  ground,
}: {
  folder: string;
  /** Moves when the project's files may have changed. */
  revision: string;
  patches: readonly MapPatch[];
  /** What has been read of the patches' pictures, by path. */
  pictures: ReadonlyMap<string, HTMLImageElement | string>;
  /** The map without patches, or null while it is not known. */
  ground: Heights | null;
}): {
  /** Null while no patch has heights, or there is no ground. */
  heights: Heights | null;
  /** The same once they have sat still. */
  settled: Heights | null;
  /** Those of a drag in progress, which only the 3D view follows. */
  live: LiveHeights;
  /** Have the 3D view show these patches in place of the document's, or those again with
   *  null. Renders nothing else. */
  drag: (patches: readonly MapPatch[] | null) => void;
  faults: PatchFault[];
} {
  const of = `${folder}|${revision}`;
  const [reliefs, setReliefs] = useState<
    ReadonlyMap<string, PatchRelief | string>
  >(new Map());
  const asked = useRef({ of: "", paths: new Set<string>() });
  useEffect(() => {
    if (!folder) return;
    if (asked.current.of !== of) asked.current = { of, paths: new Set() };
    for (const { heights } of patches) {
      if (heights === undefined || asked.current.paths.has(heights)) continue;
      asked.current.paths.add(heights);
      loadRelief(folder, heights)
        .catch((e: unknown) => errorText(e))
        .then((found) => {
          if (asked.current.of === of)
            setReliefs((last) => new Map(last).set(heights, found));
        });
    }
  }, [folder, of, patches]);

  const any = patches.some(({ heights }) => heights !== undefined);
  const lay = useCallback(
    (patches: readonly MapPatch[]) =>
      patches.flatMap((patch): LaidPatch[] => {
        const relief = patch.heights && reliefs.get(patch.heights);
        const image = pictures.get(patch.picture);
        // Without its picture it is not known where the patch is clear.
        if (!relief || !image) return [];
        if (typeof relief === "string" || typeof image === "string") return [];
        return [{ patch, relief, alpha: alphaOf(image) }];
      }),
    [reliefs, pictures],
  );
  const engine = useMemo(() => ground && new PatchHeights(ground), [ground]);
  const heights = useMemo(
    () => (any && engine ? engine.update(lay(patches)) : null),
    [any, engine, lay, patches],
  );
  const [live] = useState(createLiveHeights);
  const drag = useCallback(
    (dragged: readonly MapPatch[] | null) =>
      live.set(dragged && engine ? engine.update(lay(dragged)) : null),
    [live, engine, lay],
  );

  const [settled, setSettled] = useState<Heights | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(heights), HEIGHTS_DELAY_MS);
    return () => clearTimeout(timer);
  }, [heights]);

  const faults = useMemo(
    () =>
      patches.flatMap((patch): PatchFault[] => {
        const why = patch.heights && reliefs.get(patch.heights);
        return typeof why === "string" && why !== ""
          ? [{ patch, part: "heights", why }]
          : [];
      }),
    [patches, reliefs],
  );
  return { heights, settled: any ? settled : null, live, drag, faults };
}
