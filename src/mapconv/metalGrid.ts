import { useEffect, useState } from "react";
import { mapconvThumbUrl } from "../lib/assetUrl";
import { errorText } from "../lib/helpers";
import { mcImageGrid } from "./bindings";
import { noteImage, useImageVersion } from "./imageFiles";
import type { MetalGrid } from "./metalSpots";

/**
 * Fetch a map's metal map from the cache file the worker wrote, or `null` when
 * the file is not the size the map says. One byte per cell, so there is no
 * framing to do beyond checking the length.
 */
export async function readMetalGrid(
  src: string,
  width: number,
  height: number,
): Promise<MetalGrid | null> {
  const res = await fetch(src);
  if (!res.ok) throw new Error(`could not read the metal map (${res.status})`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  return bytes.length === width * height ? { bytes, width, height } : null;
}

const WRONG_SIZE = "the metal map file is not this map's size";

/**
 * {@link readMetalGrid} as a hook. The grid is only handed back for the `src`
 * it was read from, so a page that moves to another map never pairs the last
 * map's bytes with the next one's size. `settled` is false until the read for
 * the current `src` has finished either way.
 */
export function useMetalGrid(
  src?: string,
  width?: number,
  height?: number,
): { grid: MetalGrid | null; error: string | null; settled: boolean } {
  const [state, setState] = useState<{
    src: string;
    grid: MetalGrid | null;
    error: string | null;
  } | null>(null);
  useEffect(() => {
    if (!src || !width || !height) return;
    let cancelled = false;
    readMetalGrid(src, width, height)
      .then((grid) => {
        if (cancelled) return;
        setState({
          src,
          grid,
          error: grid ? null : WRONG_SIZE,
        });
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setState({ src, grid: null, error: String(e) });
      });
    return () => {
      cancelled = true;
    };
  }, [src, width, height]);
  if (!src || !width || !height) {
    return { grid: null, error: null, settled: false };
  }
  if (state?.src !== src) return { grid: null, error: null, settled: false };
  return { grid: state.grid, error: state.error, settled: true };
}

/**
 * A metal map from a source image, before it is compiled: the image's red
 * channel scaled to `width` by `height`, which is the texture's size divided by
 * 16 (`METAL_CELL`). The same shape as {@link useMetalGrid}. It reads again when
 * the image's file changes, and gives the last grid until the new one is read.
 *
 * The compiler reads the metal map at that size unscaled, so an image already
 * at it gives the bytes the `.smf` will hold. One of another size is scaled
 * bilinearly, which is a preview of what the compiler would make of it and not
 * a promise. The type and grass maps are read the same way at their own sizes,
 * with `nearest`, because their values are labels.
 */
export function useImageMetalGrid(
  path?: string,
  width?: number,
  height?: number,
  nearest = false,
): {
  grid: MetalGrid | null;
  error: string | null;
  settled: boolean;
  /** Whether the file as it is now is still to be read. */
  reading?: boolean;
} {
  const key =
    path && width && height ? `${path}|${width}|${height}|${nearest}` : null;
  const version = useImageVersion(path);
  const [state, setState] = useState<{
    key: string;
    version: number;
    grid: MetalGrid | null;
    error: string | null;
  } | null>(null);
  useEffect(() => {
    if (!key || !path || !width || !height) return;
    let cancelled = false;
    // Before the read, so a change during it is seen at the next look.
    void noteImage(path);
    mcImageGrid({
      path,
      width,
      height,
      channel: "red",
      ...(nearest && { nearest }),
    })
      .then((r) => readMetalGrid(mapconvThumbUrl(r.file), width, height))
      .then((grid) => {
        if (!cancelled)
          setState({ key, version, grid, error: grid ? null : WRONG_SIZE });
      })
      .catch((e: unknown) => {
        if (!cancelled)
          setState({ key, version, grid: null, error: errorText(e) });
      });
    return () => {
      cancelled = true;
    };
  }, [key, path, width, height, nearest, version]);
  const reading = key !== null && state?.version !== version;
  if (state?.key !== key || !state)
    return { grid: null, error: null, settled: false, reading: key !== null };
  return { grid: state.grid, error: state.error, settled: true, reading };
}
