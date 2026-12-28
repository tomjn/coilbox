/**
 * What is sent to write the point overlays into the map, what is said about those
 * that were not written (issue #7239), and the overlay that a file describes, for a
 * file whose points are taken into the project (issue #7245). Which files a write may
 * replace is in `overlayPlan.ts`.
 */

import { t } from "@lingui/core/macro";

import { formatList } from "@/lib/format";

import type {
  OverlayFile,
  OverlayFileContents,
  OverlayToWrite,
  SkippedOverlay,
} from "./bindings";
import type { OverlayPoint, PointKind, PointOverlay } from "./mapDoc";
import { LONGEST_KEY, overlayId } from "./overlayEdits";
import { canReplace, type OverlayPlan } from "./overlayPlan";
import { kindOf } from "./pointKinds";
import { normalRot } from "./symmetry";

/** An overlay that was not written, by the page's choice or by the writer's. */
export type LeftOverlay = Pick<SkippedOverlay, "key"> & {
  why: SkippedOverlay["why"] | ReturnType<typeof whyLeft>;
};

/** Why a file that is in the way of an overlay is left: it cannot be replaced from
 *  here, it is from elsewhere, or it is not as coilbox wrote it. */
export const whyLeft = (file: OverlayFile, files: readonly OverlayFile[]) =>
  !canReplace(file, files) ? "stuck" : file.stamp ? "notOurs" : "author";

/** Whether the author agreed to have `overlay` replace `file`, which waits until it has
 *  a point. */
export const isWaiting = (overlay: PointOverlay, file: OverlayFile) =>
  overlay.points.length === 0 &&
  overlay.over !== undefined &&
  overlay.over === file.digest;

/** The overlays of a plan as `mcWriteOverlays` takes them, with the feature of each point's
 *  kind in place of the kind. */
export const overlaysToWrite = (
  write: OverlayPlan["write"],
): OverlayToWrite[] =>
  write.map(({ overlay, replaces }) => ({
    id: overlayId(overlay),
    replaces,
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

function whyText({ key, why }: LeftOverlay): string {
  const file = `mapconfig/overlays/${key}.lua`;
  switch (why) {
    case "author":
      return t`The overlay ${key} was not written. ${file} was written or changed outside coilbox, so it is left as it is. Use its points or replace it in the Points tool.`;
    case "stuck":
      return t`The overlay ${key} was not written. ${file} cannot be replaced from here. Move or delete it.`;
    case "changed":
      return t`The overlay ${key} was not written. ${file} changed while the overlays were being written. Compile again.`;
    case "notOurs":
      return t`The overlay ${key} was not written. ${file} is not from this project, so it is left as it is. Use its points or replace it in the Points tool.`;
    case "repeated":
      return t`A second overlay with the key ${key} was not written. Each overlay needs a key of its own.`;
    // The page sends the key for an id that is not allowed.
    case "badId":
    case "badKey":
      return t`The overlay with the key "${key}" was not written. A key starts with a letter from a to z and has only lower case letters, numbers and underscores, ${LONGEST_KEY} characters at most. Names that Windows keeps for itself, such as con and aux, cannot be used.`;
  }
}

/** Why some overlays were not written, or null when all were. */
export const skippedText = (skipped: readonly LeftOverlay[]) =>
  skipped.length === 0 ? null : skipped.map(whyText).join(" ");

/** Names the files that a write took away, or null for none. */
export function removedText(removed: readonly string[]) {
  const what = formatList([...removed], "conjunction");
  return removed.length === 0 ? null : t`Removed ${what}.`;
}

const textOf = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const numberOf = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

/** A file's 16 bit heading in degrees, rounded as `featuresFromSpots` rounds. */
const degrees = (heading: number) =>
  // The remainder first, because a huge heading times 360 is Infinity.
  Math.round(normalRot(((heading % 65536) * 360) / 65536) * 1000) / 1000;

/** The points of a file that are taken in, which are those with a place. */
const placed = (contents: OverlayFileContents) =>
  contents.points.flatMap((point) => {
    const x = numberOf(point.x);
    const z = numberOf(point.z);
    if (x === undefined || z === undefined) return [];
    return {
      x,
      z,
      rot: degrees(numberOf(point.heading) ?? 0),
      value: numberOf(point.value),
      feature: textOf(point.feature),
    };
  });

/** The most points, and different features, that a file can have and be taken in.
 *  With more the Points tool takes about a second or longer to open (issue #7270). */
export const MOST_POINTS = 3000;
export const MOST_FEATURES = 32;

/** Which of the limits a file is over, if any. */
export function overLimit(
  contents: OverlayFileContents,
): "points" | "features" | undefined {
  const found = placed(contents);
  if (found.length > MOST_POINTS) return "points";
  const features = new Set(found.flatMap(({ feature }) => feature ?? []));
  return features.size > MOST_FEATURES ? "features" : undefined;
}

/**
 * The overlay that a file describes. The file can come from a stranger, so only
 * the fields named here are taken. Each different feature becomes a kind with no
 * From, and each point keeps its own, or None, as chosen by hand.
 */
export function overlayFromFile(
  key: string,
  contents: OverlayFileContents,
  color: string,
): PointOverlay {
  const found = placed(contents);
  const kinds = new Map<string, PointKind>();
  for (const { feature } of found)
    if (feature && !kinds.has(feature))
      kinds.set(feature, { id: crypto.randomUUID(), feature });
  const points = found.map(({ x, z, rot, value, feature }): OverlayPoint => {
    const kind = feature ? kinds.get(feature)?.id : undefined;
    return {
      x,
      z,
      rot,
      ...(value !== undefined && { value }),
      ...(kind !== undefined && { kind }),
      ...(kinds.size > 0 && { chosen: true }),
    };
  });
  const name = textOf(contents.name);
  const description = textOf(contents.description);
  const valueName = textOf(contents.valueName);
  return {
    key,
    ...(name && { name }),
    ...(description && { description }),
    color,
    ...(valueName && { valueName }),
    kinds: [...kinds.values()],
    points,
  };
}

/** The overlay that a file describes, with an id of its own, for points that are taken
 *  into the project. A file that is not as coilbox wrote it can hold Lua that is not
 *  taken in, so replacing that one needs its own yes. */
export const overlayTakenIn = (
  key: string,
  { digest, stamp, overlay }: OverlayFile,
  color: string,
): PointOverlay => ({
  ...overlayFromFile(key, overlay ?? { points: [] }, color),
  id: crypto.randomUUID(),
  ...(stamp && digest !== null && { from: digest }),
});
