/**
 * What is sent to write the point overlays into the map, what is said about those
 * that were not written (issue #7239), and the rules on the files that are in the
 * map's folder (issue #7240). The engine and most disks ignore case, so keys are
 * compared in small letters. A file that the project does not use can be taken
 * into it (issue #7245).
 */

import { t } from "@lingui/core/macro";

import type {
  OverlayFile,
  OverlayFileContents,
  OverlayToWrite,
  SkippedOverlay,
} from "./bindings";
import type { OverlayPoint, PointKind, PointOverlay } from "./mapDoc";
import { LONGEST_KEY } from "./overlayEdits";
import { kindOf } from "./pointKinds";
import { normalRot } from "./symmetry";

/** What has happened to the overlay files since the page opened, for one project
 *  and folder, which `place` names. */
export const newOverlayMemory = (place: string) => ({
  place,
  /** The keys written, for undo: an overlay it takes back is not in the
   *  project's list of removed keys. */
  keys: new Set<string>(),
  /** The keys of files whose points were taken in. */
  taken: new Set<string>(),
  /** The keys of files the author chose to replace, which no write has yet. */
  claimed: new Set<string>(),
});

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

/** The files that no overlay of the project is written to, and whose points can
 *  be taken in. A file of coilbox's own for a key in `removed` is about to be
 *  removed, so it is not one. */
export function unusedFiles(
  files: readonly OverlayFile[],
  overlays: readonly PointOverlay[],
  removed: readonly string[],
): OverlayFile[] {
  return files.filter(
    (file) =>
      !overlays.some((one) => same(one.key, file.key)) &&
      fileTaking(file.key, [file], removed),
  );
}

const textOf = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const numberOf = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

/** A file's 16 bit heading in degrees, rounded as `featuresFromSpots` rounds. */
const degrees = (heading: number) =>
  // The remainder first, because a huge heading times 360 is Infinity.
  Math.round(normalRot(((heading % 65536) * 360) / 65536) * 1000) / 1000;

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
  const found = contents.points.flatMap((point) => {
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
