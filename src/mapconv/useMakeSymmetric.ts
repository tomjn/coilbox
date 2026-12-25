/**
 * Make symmetric on the Compile page (issue #6103): a preview of the mirrored
 * ground and heights for the 3D view, then the run that writes the `-sym`
 * copies. A preview belongs to the form it was drawn from, so changing the form
 * drops it.
 */

import { Channel } from "@tauri-apps/api/core";
import { useRef, useState } from "react";
import { mapconvThumbUrl } from "../lib/assetUrl";
import { errorText } from "../lib/helpers";
import {
  type MirrorKeep,
  type MirrorProgress,
  mcCancel,
  mcMirrorImages,
  mcMirrorPreview,
} from "./bindings";
import type { HeightWords } from "./heightGrid";
import { type KeepRule, sidesOf } from "./mirrorPlaced";
import type { Symmetry } from "./symmetry";

/** The longest edges of the preview, as the 3D view loads its own. */
const TEXTURE_MAX = 2048;
const HEIGHT_MAX = 513;

export interface SymmetrySources {
  texture: string;
  /** The heightmap the compile reads, converted if need be. */
  heightmap: string | undefined;
  /** Moves when a converted heightmap is written again. */
  revision: string;
  /** The other images the form names. */
  others: string[];
  /** The features file, empty for none. */
  features: string;
}

export interface Mirrored {
  /** Each source path and the copy written for it. */
  copies: Map<string, string>;
  rule: KeepRule;
}

export function useMakeSymmetric({
  symmetry,
  sources,
  worldWidth,
  worldHeight,
}: {
  symmetry: Symmetry;
  sources: SymmetrySources;
  worldWidth: number;
  worldHeight: number;
}) {
  const [chosen, setKeep] = useState<MirrorKeep>("west");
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

  const sides = sidesOf(symmetry);
  const keep = sides.includes(chosen) ? chosen : (sides[0] ?? "west");
  const width = Math.max(0, Number(blend) || 0);
  const { texture, heightmap, revision, others, features } = sources;
  const key = JSON.stringify([
    symmetry,
    keep,
    width,
    texture,
    heightmap,
    revision,
    others,
    features,
    worldWidth,
    worldHeight,
  ]);
  const latest = useRef(key);
  latest.current = key;
  const ready =
    symmetry !== "none" &&
    texture !== "" &&
    !!heightmap &&
    worldWidth > 0 &&
    worldHeight > 0;
  const run = {
    rule: { symmetry, keep },
    blend: width,
    worldWidth,
    worldHeight,
  };

  async function show() {
    if (!ready || busy) return;
    setBusy("preview");
    setError(null);
    try {
      const made = await mcMirrorPreview({
        ...run,
        texture,
        heightmap,
        textureMax: TEXTURE_MAX,
        heightMax: HEIGHT_MAX,
        runId: crypto.randomUUID(),
      });
      const bytes = await (
        await fetch(mapconvThumbUrl(made.heights))
      ).arrayBuffer();
      if (latest.current !== key) return;
      setPreview({
        key,
        textureSrc: mapconvThumbUrl(made.picture),
        heightWords: {
          width: made.width,
          height: made.height,
          words: new Uint16Array(bytes),
        },
      });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  /** Write the copies. Null when the run failed or was cancelled, or when the
   *  form moved on while it ran. `whyNot` says why the map cannot take them, and is
   *  asked again after the run, because the author can go on working. */
  async function write(
    whyNot: () => string | undefined,
  ): Promise<Mirrored | null> {
    if (!ready || busy || whyNot()) return null;
    setBusy("write");
    setError(null);
    setProgress(null);
    runId.current = crypto.randomUUID();
    const paths = [...new Set([texture, ...others])].filter(
      (p) => p !== "" && p !== heightmap,
    );
    const list = [
      ...paths.map((path) => ({ path, heights: false })),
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
      const reason = whyNot();
      if (reason) throw new Error(reason);
      setPreview(null);
      return {
        copies: new Map(list.map((s, i) => [s.path, files[i]])),
        rule: { symmetry, keep, worldWidth, worldHeight },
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
    sides,
    keep,
    setKeep,
    blend,
    setBlend,
    ready,
    busy,
    progress,
    error,
    preview: preview?.key === key ? preview : null,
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
