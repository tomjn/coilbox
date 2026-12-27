/**
 * What is sent to write the point overlays into the map, and what is said about
 * those that were not written (issue #7239).
 */

import { t } from "@lingui/core/macro";

import type { OverlayToWrite, SkippedOverlay } from "./bindings";
import type { PointOverlay } from "./mapDoc";
import { LONGEST_KEY } from "./overlayEdits";

/** The overlays as `mcWriteOverlays` takes them, with the feature of each point's
 *  kind in place of the kind. */
export const overlaysToWrite = (
  overlays: readonly PointOverlay[],
): OverlayToWrite[] =>
  overlays.map(({ key, name, description, valueName, kinds, points }) => ({
    key,
    name,
    description,
    valueName,
    points: points.map(({ x, z, rot, value, kind }) => ({
      x,
      z,
      rot,
      value,
      feature: kinds.find((one) => one.id === kind)?.feature,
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
