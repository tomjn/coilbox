import { traceOffThread } from "../landJobs";
import type { ProvincePixels, TracedMap, TraceInput } from "./trace";

/** What tracing an image gave. Null for one with too much detail to trace. */
export type TraceResult = TracedMap | null;

/**
 * Where traced maps are kept so a map is traced once. The value is plain JSON
 * and holds no URLs, so a later store can write it to disk as it is.
 */
export interface TraceCache {
  get(key: string): TraceResult | undefined;
  set(key: string, value: TraceResult): void;
}

/** Trace an image off the main thread, unless `cache` has it already. */
export async function traceCached(
  manifest: string,
  input: TraceInput,
  cache: TraceCache,
): Promise<TraceResult> {
  const key = traceCacheKey(manifest, input.image);
  const kept = cache.get(key);
  if (kept !== undefined) return kept;
  const traced = await traceOffThread(input);
  cache.set(key, traced);
  return traced;
}

/** A cache that lasts as long as the app is open. */
export function memoryTraceCache(): TraceCache {
  const entries = new Map<string, TraceResult>();
  return {
    get: (key) => entries.get(key),
    set: (key, value) => {
      entries.set(key, value);
    },
  };
}

/**
 * A cache that keeps only the last map traced. The map editor traces the map
 * again after each change, and only the newest trace is any use to it.
 */
export function latestTraceCache(): TraceCache {
  let last: { key: string; value: TraceResult } | undefined;
  return {
    get: (key) => (last?.key === key ? last.value : undefined),
    set: (key, value) => {
      last = { key, value };
    },
  };
}

/**
 * Bump when the tracer's output changes for the same input, so results kept
 * by an older build are not served.
 */
export const TRACE_VERSION = 1;

/**
 * The cache key for a map: it changes when the manifest text or any pixel of
 * the province image does. The whole manifest is hashed, not only the colour
 * list, so a key never has to be reasoned about: any edit traces again.
 *
 * Two 32-bit hashes run side by side (FNV-1a and a multiply and rotate mix),
 * which is enough to tell versions of one folder apart. It is not a defence
 * against a file built to collide.
 */
export function traceCacheKey(manifest: string, image: ProvincePixels): string {
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  const feed = (byte: number) => {
    a = Math.imul(a ^ byte, 0x01000193);
    b = Math.imul((b << 5) | (b >>> 27), 0x85ebca6b) ^ byte;
  };
  for (let i = 0; i < manifest.length; i++) {
    const unit = manifest.charCodeAt(i);
    feed(unit & 255);
    feed(unit >> 8);
  }
  const { data } = image;
  for (let i = 0; i < data.length; i++) feed(data[i]);
  const hex = (v: number) => (v >>> 0).toString(16).padStart(8, "0");
  return `v${TRACE_VERSION}-${image.width}x${image.height}-${manifest.length}-${hex(a)}${hex(b)}`;
}
