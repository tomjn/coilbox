/**
 * Where `<audio>` and `<video>` load local media from (issue #5814).
 *
 * On Linux, WebKitGTK cannot play media from the `coilbox://` scheme, so the
 * backend serves the same files on a loopback address and
 * {@link playableMediaUrl} moves a media address onto it. Everywhere else the
 * base is null and addresses pass through, so macOS and Windows keep streaming
 * over `coilbox://`. See `src-tauri/src/media_stream.rs`.
 */

import { invoke } from "@tauri-apps/api/core";

let base: string | null = null;

/** Ask the backend for the loopback base once, before first render. */
export async function loadMediaStreamBase(): Promise<void> {
  try {
    base = await invoke<string | null>("media_stream_base");
  } catch (e) {
    console.error("media: could not read the media stream address", e);
    base = null;
  }
}

/** For tests: set the base the backend would have answered. */
export function setMediaStreamBase(value: string | null): void {
  base = value;
}

/**
 * The address a media element should load `url` from. A `coilbox://localhost`
 * address moves onto the loopback base on Linux. Anything else, and every
 * address on macOS and Windows, comes back unchanged.
 */
export function playableMediaUrl(url: string): string;
export function playableMediaUrl(url: string | undefined): string | undefined;
export function playableMediaUrl(url: string | undefined): string | undefined {
  if (!base || !url) return url;
  const match = /^coilbox:\/\/localhost(\/.*)$/i.exec(url);
  return match ? `${base}${match[1]}` : url;
}
