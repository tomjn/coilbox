/**
 * Rules on the overlay files in a map's folder (issue #7240). The engine and
 * most disks ignore case, so keys are compared in small letters.
 */

import type { OverlayFile } from "./bindings";

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * The file that stops an overlay from taking `key`, because the next write could
 * replace it. A file is this project's to replace when coilbox wrote it and the
 * key is one of `removed`.
 */
export function fileTaking(
  key: string,
  files: readonly OverlayFile[],
  removed: readonly string[],
): OverlayFile | undefined {
  return files.find(
    (file) =>
      same(file.key, key) &&
      !(file.own && removed.some((old) => same(old, key))),
  );
}

/** The file of the author's where the overlay with `key` would be written. */
export function authorsFile(
  key: string,
  files: readonly OverlayFile[],
): OverlayFile | undefined {
  return files.find((file) => !file.own && same(file.key, key));
}
