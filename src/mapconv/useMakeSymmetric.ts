/**
 * Make symmetric on the Compile page (issue #6103): a preview of the mirrored
 * ground and heights for the 3D view, then the run that writes the `-sym`
 * copies. A preview belongs to the form it was drawn from, so changing the form
 * drops it.
 */

import { Channel } from "@tauri-apps/api/core";
import { useMemo, useRef, useState } from "react";
import { mapconvThumbUrl } from "../lib/assetUrl";
import { errorText } from "../lib/helpers";
import {
  type MirrorImageRule,
  type MirrorKeep,
  type MirrorProgress,
  mcCancel,
  mcMirrorImages,
  mcMirrorPreview,
} from "./bindings";
import type { HeightWords } from "./heightGrid";
import type { LineSide } from "./mirrorLine";
import { type KeepRule, sidesOf } from "./mirrorPlaced";
import {
  copiesTiles,
  isLine,
  isRing,
  lineAngle,
  ringSides,
  type Symmetry,
} from "./symmetry";
import { lineSides } from "./symmetryText";

/** The longest edges of the preview, as the 3D view loads its own. */
const TEXTURE_MAX = 2048;
const HEIGHT_MAX = 513;
/** The elmos between two height samples. */
const SAMPLE = 8;

export interface SymmetrySources {
  texture: string;
  /** The heightmap the compile reads, converted if need be. */
  heightmap: string | undefined;
  /** Moves when a converted heightmap is written again. */
  revision: string;
  /** The other images the form names. */
  others: string[];
  /** Those of them whose numbers stand for kinds of ground. */
  kinds: string[];
  /** The features file, empty for none. */
  features: string;
}

export interface Mirrored<T> {
  /** Each source path and the copy written for it. */
  copies: Map<string, string>;
  rule: KeepRule;
  /** What was written of the project's own. */
  own: T;
}

export function useMakeSymmetric({
  symmetry,
  sources,
  worldWidth,
  worldHeight,
  everyHeight,
}: {
  symmetry: Symmetry;
  sources: SymmetrySources;
  worldWidth: number;
  worldHeight: number;
  /** Whether the preview needs every height of the map, to lay tiles and patches on. */
  everyHeight: boolean;
}) {
  const [chosen, setChosen] = useState<MirrorKeep>("west");
  // By its number, because its name goes with the angle of the line.
  const [lineSide, setLineSide] = useState<LineSide>(0);
  const [chosenSlice, setSlice] = useState(0);
  const [blend, setBlend] = useState("0");
  const [preview, setPreview] = useState<{
    key: string;
    textureSrc: string;
    heightWords: HeightWords;
  } | null>(null);
  const [busy, setBusy] = useState<"preview" | "write" | null>(null);
  const [progress, setProgress] = useState<MirrorProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const runId = useRef("");

  const slices = ringSides(symmetry);
  const slice = chosenSlice < (slices ?? 0) ? chosenSlice : 0;
  const sides: readonly MirrorKeep[] = isRing(symmetry)
    ? []
    : isLine(symmetry)
      ? lineSides(symmetry)
      : sidesOf(symmetry);
  const angle = lineAngle(symmetry);
  const keep =
    angle !== null
      ? sides[lineSide]
      : sides.includes(chosen)
        ? chosen
        : (sides[0] ?? "west");
  const setKeep = (side: MirrorKeep) => {
    if (angle === null) setChosen(side);
    else setLineSide(side === sides[1] ? 1 : 0);
  };
  const width = Math.max(0, Number(blend) || 0);
  const { texture, heightmap, revision, others, kinds, features } = sources;
  const key = JSON.stringify([
    symmetry,
    slices === null ? keep : slice,
    width,
    texture,
    heightmap,
    revision,
    others,
    kinds,
    features,
    worldWidth,
    worldHeight,
  ]);
  const previewKey = `${key} ${everyHeight}`;
  const latest = useRef(key);
  latest.current = key;
  const latestEvery = useRef(everyHeight);
  latestEvery.current = everyHeight;
  const ready =
    (slices !== null || sides.length > 0) &&
    texture !== "" &&
    !!heightmap &&
    worldWidth > 0 &&
    worldHeight > 0;
  const rule = useMemo<KeepRule>(
    () =>
      isRing(symmetry)
        ? { symmetry, slice, worldWidth, worldHeight }
        : isLine(symmetry)
          ? { symmetry, side: lineSide, worldWidth, worldHeight }
          : { symmetry, keep, worldWidth, worldHeight },
    [symmetry, keep, slice, lineSide, worldWidth, worldHeight],
  );
  const imageRule: MirrorImageRule =
    slices !== null
      ? { sides: slices, slice }
      : angle !== null
        ? { line: angle, side: lineSide }
        : { symmetry, keep };
  const run = {
    rule: imageRule,
    blend: width,
    worldWidth,
    worldHeight,
  };

  async function show() {
    if (!ready || busy) return;
    setBusy("preview");
    setError(null);
    try {
      // The first stroke on a map can end while the preview is made, and then it needs every
      // height after all.
      for (let isDone = false; !isDone; ) {
        const every = latestEvery.current;
        const made = await mcMirrorPreview({
          ...run,
          texture,
          heightmap,
          textureMax: TEXTURE_MAX,
          heightMax: every
            ? Math.max(worldWidth, worldHeight) / SAMPLE + 1
            : HEIGHT_MAX,
          runId: crypto.randomUUID(),
        });
        const bytes = await (
          await fetch(mapconvThumbUrl(made.heights))
        ).arrayBuffer();
        if (latest.current !== key) return;
        isDone = latestEvery.current === every;
        if (!isDone) continue;
        setPreview({
          key: `${key} ${every}`,
          textureSrc: mapconvThumbUrl(made.picture),
          heightWords: {
            width: made.width,
            height: made.height,
            words: new Uint16Array(bytes),
          },
        });
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  /** Write the copies, and then what `writeOwn` writes. Null when the run failed or was
   *  cancelled, or when the form moved on while it ran. */
  async function write<T>(
    writeOwn: (rule: KeepRule, blend: number) => Promise<T>,
  ): Promise<Mirrored<T> | null> {
    if (!ready || busy) return null;
    setBusy("write");
    setError(null);
    setProgress(null);
    runId.current = crypto.randomUUID();
    const paths = [...new Set([texture, ...others])].filter(
      (p) => p !== "" && p !== heightmap,
    );
    const list = [
      ...paths.map((path) => ({
        ...{ path, heights: false },
        ...(kinds.includes(path) && { kinds: true }),
      })),
      { path: heightmap, heights: true },
      ...(features ? [{ path: features, heights: false, features: true }] : []),
    ];
    try {
      const onProgress = new Channel<MirrorProgress>();
      onProgress.onmessage = setProgress;
      const { files } = await mcMirrorImages({
        ...run,
        sources: list,
        runId: runId.current,
        onProgress,
      });
      if (latest.current !== key) return null;
      const own = await writeOwn(rule, width);
      if (latest.current !== key) return null;
      setPreview(null);
      return {
        copies: new Map(list.map((s, i) => [s.path, files[i]])),
        ...{ rule, own },
      };
    } catch (e) {
      const text = errorText(e);
      if (text !== "cancelled") setError(text);
      return null;
    } finally {
      setBusy(null);
      setProgress(null);
    }
  }

  return {
    rule,
    sides,
    keep,
    setKeep,
    /** How many slices a ring has, or null for any other kind. */
    slices,
    /** The slice of a ring to keep, clockwise from north and from 0. */
    slice,
    setSlice,
    /** Whether the terrain tiles stay where they are, as they cannot lie as the copies do. */
    keepsTiles: !copiesTiles(symmetry),
    blend,
    setBlend,
    /** `blend` in elmos. */
    blendWidth: width,
    ready,
    busy,
    progress,
    error,
    setError,
    preview: preview?.key === previewKey ? preview : null,
    show,
    write,
    /** Drop the preview, writing nothing. */
    discard: () => setPreview(null),
    cancelWrite: () => {
      void mcCancel({ runId: runId.current }).catch(() => {});
    },
  };
}

export type MakeSymmetric = ReturnType<typeof useMakeSymmetric>;
