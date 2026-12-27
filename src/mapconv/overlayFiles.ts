/**
 * What is sent to write the point overlays into the map, what is said about those
 * that were not written (issue #7239), and the rules on the files that are in the
 * map's folder (issue #7240). The engine and most disks ignore case, so keys are
 * compared in small letters.
 */

import { t } from "@lingui/core/macro";

import type { OverlayFile, OverlayToWrite, SkippedOverlay } from "./bindings";
import type { PointOverlay } from "./mapDoc";
import { LONGEST_KEY } from "./overlayEdits";
import { kindOf } from "./pointKinds";

/** The overlays as `mcWriteOverlays` takes them, with the feature of each point's
 *  kind in place of the kind. */
export const overlaysToWrite = (
  overlays: readonly PointOverlay[],
): OverlayToWrite[] =>
  overlays.map((overlay) => ({
    key: overlay.key,
    name: overlay.name,
    description: overlay.description,
    valueName: overlay.valueName,
    points: overlay.points.map((point) => ({
      x: point.x,
      z: point.z,
      rot: point.rot,
      value: point.value,
      feature: kindOf(overlay, point)?.feature,
    })),
  }));

function whyText({ key, why }: SkippedOverlay): string {
  const file = `mapconfig/overlays/${key}.lua`;
  switch (why) {
    case "author":
      return t`The overlay ${key} was not written. ${file} was not written by coilbox, so it is left as it is. Move or delete it to write the overlay.`;
    case "repeated":
      return t`A second overlay with the key ${key} was not written. Each overlay needs a key of its own.`;
    case "badKey":
      return t`The overlay with the key "${key}" was not written. A key starts with a letter from a to z and has only lower case letters, numbers and underscores, ${LONGEST_KEY} characters at most. Names that Windows keeps for itself, such as con and aux, cannot be used.`;
  }
}

/** Why some overlays were not written, or null when all were. */
export const skippedText = (skipped: readonly SkippedOverlay[]) =>
  skipped.length === 0 ? null : skipped.map(whyText).join(" ");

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
