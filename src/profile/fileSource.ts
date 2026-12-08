/**
 * Whose folder a file field is read from: the distribution's `.coilbox/`, or a
 * skin's folder (issue #5794).
 *
 * Every presentation field comes from one supplier (see "How a skin combines
 * with a distribution profile" in the skins design), so one value held here
 * answers for all of them. Fields only a distribution has, such as `setupImage`,
 * `factionLogos` and its own pages, are always read from {@link PROFILE_FILES}.
 */

import { assetUrl, skinAssetUrl } from "../lib/assetUrl";
import { resolveSkinPath } from "../skins/skinPath";
import { parseRef, readProfileFile } from "./refs";

export type FileSource = { kind: "profile" } | { kind: "skin"; id: string };

/** The distribution's own `.coilbox/` folder. */
export const PROFILE_FILES: FileSource = { kind: "profile" };

/** The folder of the installed skin `id`. */
export function skinFiles(id: string): FileSource {
  return { kind: "skin", id };
}

let presentation: FileSource = PROFILE_FILES;

/**
 * Name the supplier of the presentation fields. Call before the boot reads in
 * `main.tsx`, which keep what they find.
 */
export function setPresentationFiles(source: FileSource): void {
  presentation = source;
}

/** Whose folder the presentation fields are read from. */
export function presentationFiles(): FileSource {
  return presentation;
}

/**
 * The file a path field such as `splash.image` or a sound track names. A
 * profile's is taken as written, and Rust checks it. A skin's is `null` when it
 * names anything outside the skin's folder.
 */
export function filePath(source: FileSource, value: string): string | null {
  if (source.kind === "profile") return value;
  const result = resolveSkinPath(value);
  return result.ok && result.path !== "" ? result.path : null;
}

/**
 * The file `home.background` or card art names. A profile writes
 * `@.coilbox/<path>` there. A skin writes a path, or `@skin/<path>`.
 */
export function referencedPath(
  source: FileSource,
  value: string,
): string | null {
  if (source.kind === "skin") return filePath(source, value);
  const ref = parseRef(value);
  return ref?.kind === "file" ? ref.path : null;
}

/** The `coilbox://` URL of a file in the source's folder. */
export function fileUrl(source: FileSource, path: string): string {
  return source.kind === "skin"
    ? skinAssetUrl(source.id, path)
    : assetUrl(path);
}

/** A text file in the source's folder. */
export async function readSourceFile(
  source: FileSource,
  path: string,
): Promise<{ text: string; ok: boolean }> {
  if (source.kind === "profile") return readProfileFile(path);
  try {
    const res = await fetch(fileUrl(source, path));
    return res.ok
      ? { text: await res.text(), ok: true }
      : { text: "", ok: false };
  } catch {
    return { text: "", ok: false };
  }
}

/**
 * Ask the asset protocol whether a file is there, without reading it. A one byte
 * range, so a large file is not pulled into memory to answer a yes or no
 * question, and any failure at all reads as "not there".
 */
export async function hasSourceFile(
  source: FileSource,
  path: string,
): Promise<boolean> {
  try {
    const res = await fetch(fileUrl(source, path), {
      headers: { Range: "bytes=0-0" },
    });
    await res.body?.cancel();
    return res.ok;
  } catch {
    return false;
  }
}
