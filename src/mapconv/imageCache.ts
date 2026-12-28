import { thumbFileExists } from "../content/cachedFile";
import { mapconvThumbUrl } from "../lib/assetUrl";
import { mcHeightField, mcImageInfo } from "./bindings";
import type { HeightWords } from "./heightGrid";
import { imageMoved, noteImage, onImageMoved } from "./imageFiles";

/**
 * A process-lifetime cache for `mcImageInfo`, which saves the preview
 * components a round trip each time they mount.
 *
 * Keyed by `path|max`, it caches the in-flight promise (so concurrent callers —
 * e.g. the asset preview and the 3D preview — share one decode) and its result
 * until the file is seen to have changed (`imageFiles.ts`). Failures are evicted so they can be retried, and so
 * is an answer whose file has gone, because the cache is swept and can be cleared.
 *
 * In-memory only: the Rust side keeps the thumbnail itself on disk. Use
 * `invalidateImage` when a file at a known path has been rewritten.
 *
 * `thumb` here is a `src` either way. The command names a cache file the webview
 * loads over the asset protocol, and only inlines the picture where it had
 * nowhere to write it, so resolving the two into one string is done once here
 * rather than at every preview.
 */

type ImageInfo = {
  width: number;
  height: number;
  thumb: string;
  eightBit?: boolean;
  /** The cache file `thumb` points at, where it does. */
  file?: string;
};

const cache = new Map<string, Promise<ImageInfo>>();

export async function getImageInfo(
  path: string,
  max?: number,
): Promise<ImageInfo> {
  const key = `${path}|${max ?? ""}`;
  const hit = cache.get(key);
  if (hit) {
    const info = await hit;
    if (!info.file || (await thumbFileExists(info.file, mapconvThumbUrl)))
      return info;
    // Another caller may have asked again while this one looked.
    if (cache.get(key) === hit) cache.delete(key);
  }
  let p = cache.get(key);
  if (!p) {
    // Before the read, so a change during it is seen at the next look.
    void noteImage(path);
    p = mcImageInfo({ path, max }).then((info) => ({
      width: info.width,
      height: info.height,
      eightBit: info.eightBit,
      thumb: info.thumbFile
        ? mapconvThumbUrl(info.thumbFile)
        : (info.thumb ?? ""),
      file: info.thumbFile,
    }));
    p.catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return p;
}

/**
 * A heightmap's samples as the engine's own 16 bit words (issue #1730).
 *
 * Its own cache beside the thumbnails because it is a different read for a
 * different job: a thumbnail is a picture, and a browser flattens a picture to
 * eight bits a channel on the way in, so terrain displaced from one comes out as
 * contour rings rather than slopes.
 *
 * The words are little endian on disk, which is what a `Uint16Array` over the
 * buffer reads on every platform coilbox ships on.
 */
const grids = new Map<string, Promise<HeightWords>>();

export function getHeightWords(
  path: string,
  max: number,
): Promise<HeightWords> {
  const key = `${path}|${max}`;
  let p = grids.get(key);
  if (!p) {
    void noteImage(path);
    p = mcHeightField({ path, max }).then(async (grid) => {
      const bytes = await (
        await fetch(mapconvThumbUrl(grid.file))
      ).arrayBuffer();
      if (bytes.byteLength !== grid.width * grid.height * 2) {
        throw new Error("the heights on disk are not the grid they say");
      }
      return {
        width: grid.width,
        height: grid.height,
        words: new Uint16Array(bytes),
      };
    });
    p.catch(() => grids.delete(key));
    grids.set(key, p);
  }
  return p;
}

/** Drop every cached size for `path` (e.g. after the file is regenerated). */
export function invalidateImage(path: string) {
  imageMoved(path);
}

onImageMoved((path) => {
  for (const key of [...cache.keys()]) {
    if (key.startsWith(`${path}|`)) cache.delete(key);
  }
  for (const key of [...grids.keys()]) {
    if (key.startsWith(`${path}|`)) grids.delete(key);
  }
});
