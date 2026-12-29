/**
 * The heights of the map with its patches, what was sculpted and its ramps and paths, for the
 * 3D view and what measures the map (issue #6655).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { mapconvThumbUrl } from "@/lib/assetUrl";
import { errorText } from "@/lib/helpers";
import { mcReadPatchHeights } from "./bindings";
import { HEIGHTS_DELAY_MS } from "./heightsDelay";
import { LandformHeights } from "./landforms";
import { createLiveHeights, type LiveHeights } from "./liveHeights";
import type { Landform, MapPatch } from "./mapDoc";
import {
  type LaidPatch,
  type PatchAlpha,
  PatchHeights,
  type PatchRelief,
} from "./patchHeights";
import type { Heights } from "./playability";
import type { PatchFault } from "./usePatchArt";

/** What was sculpted on the map, or is about to be. */
export interface Sculpted {
  /** Whether there are heights to answer for it, without any patch. */
  on: boolean;
  /** How far each height is changed, or null for not at all. */
  changes: Int32Array | null;
  /** Whether the changes have been read. */
  ready: boolean;
  /** Whether some of them are not in the document yet. */
  saving: boolean;
}

const NO_LANDFORMS: Landform[] = [];

const NOT_SCULPTED: Sculpted = {
  ...{ on: false, changes: null, ready: true, saving: false },
};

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
  sculpted = NOT_SCULPTED,
  landforms = NO_LANDFORMS,
}: {
  folder: string;
  /** Moves when the project's files may have changed. */
  revision: string;
  patches: readonly MapPatch[];
  /** What has been read of the patches' pictures, by path. */
  pictures: ReadonlyMap<string, HTMLImageElement | string>;
  /** The map without patches, or null while it is not known. */
  ground: Heights | null;
  sculpted?: Sculpted;
  /** The ramps and paths, from the bottom to the top. */
  landforms?: readonly Landform[];
}): {
  /** Null while nothing changes the ground, or there is no ground. */
  heights: Heights | null;
  /** Those without the ramps and paths, on the same range. */
  bare: Heights | null;
  /** Those without what was sculpted, on the same range. */
  under: Heights | null;
  /** The same once they have sat still. */
  settled: Heights | null;
  /** Those of a drag in progress, which only the 3D view follows. */
  live: LiveHeights;
  /** Have the 3D view show these patches in place of the document's, or those again with
   *  null. Renders nothing else. */
  drag: (patches: readonly MapPatch[] | null) => void;
  /** The same for the ramps and paths. */
  dragLandforms: (landforms: readonly Landform[] | null) => void;
  faults: PatchFault[];
  /** Whether a heightmap is still to be read. */
  reading: boolean;
} {
  const of = `${folder}|${revision}`;
  const [reliefs, setReliefs] = useState<
    ReadonlyMap<string, PatchRelief | string>
  >(new Map());
  /** The revision that each was read at. */
  const [at, setAt] = useState<ReadonlyMap<string, string>>(new Map());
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
          if (asked.current.of !== of) return;
          setReliefs((last) => new Map(last).set(heights, found));
          setAt((last) => new Map(last).set(heights, of));
        });
    }
  }, [folder, of, patches]);

  const { changes, ready, saving } = sculpted;
  const any =
    sculpted.on ||
    landforms.length > 0 ||
    patches.some(({ heights }) => heights !== undefined);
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
  const engine = useMemo(
    () => (ground && ready ? new PatchHeights(ground, changes) : null),
    [ground, ready, changes],
  );
  const laid = useMemo(
    () => (any && engine ? engine.stages(lay(patches), landforms) : null),
    [any, engine, lay, patches, landforms],
  );
  const heights = laid?.heights ?? null;
  const [live] = useState(createLiveHeights);
  const drag = useCallback(
    (dragged: readonly MapPatch[] | null) =>
      live.set(
        dragged && engine ? engine.update(lay(dragged), landforms) : null,
      ),
    [live, engine, lay, landforms],
  );
  const bare = laid?.bare ?? null;
  const dragging = useRef<{ on: Heights; heights: LandformHeights } | null>(
    null,
  );
  const catchUp = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(catchUp.current), []);
  const dragLandforms = useCallback(
    (dragged: readonly Landform[] | null) => {
      clearTimeout(catchUp.current);
      if (!dragged || !bare) {
        dragging.current = null;
        live.set(null);
        return;
      }
      if (dragging.current?.on !== bare)
        dragging.current = { on: bare, heights: new LandformHeights(bare) };
      const { heights } = dragging.current;
      live.set(heights.update(dragged));
      // The rough edge of the rest of a long path, once the pointer sits still.
      if (heights.isBehind)
        catchUp.current = setTimeout(
          () => live.set(heights.catchUp()),
          HEIGHTS_DELAY_MS,
        );
    },
    [live, bare],
  );

  const [settled, setSettled] = useState<Heights | null>(null);
  useEffect(() => {
    // What is made of the settled heights reads the document's strokes.
    if (saving) return;
    const timer = setTimeout(() => setSettled(heights), HEIGHTS_DELAY_MS);
    return () => clearTimeout(timer);
  }, [heights, saving]);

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
  return {
    ...{ heights, bare },
    under: laid?.under ?? null,
    settled: any ? settled : null,
    ...{ live, drag, dragLandforms, faults },
    reading:
      folder !== "" &&
      patches.some(
        ({ heights }) => heights !== undefined && at.get(heights) !== of,
      ),
  };
}
