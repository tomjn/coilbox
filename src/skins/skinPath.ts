/**
 * What a path written in a skin names. The install check (`./readSkin`) and every
 * later read go through this, so the file that was checked is the file that is
 * loaded.
 */

import { markdownFilePath } from "../lib/assetUrl";

const SKIN_REF = "@skin/";

/** A path in the package's own spelling: `/` between folders, no `./` segments. */
export function normaliseSkinPath(path: string): string {
  return path
    .replace(/\\/g, "/")
    .split("/")
    .filter((seg) => seg !== ".")
    .join("/");
}

/** `a/b/c.css` gives `a/b`, `c.css` gives "". */
export function folderOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "" : path.slice(0, slash);
}

/**
 * An address from CSS or Markdown with its query and fragment removed and its
 * escapes decoded.
 */
export function fileOfUrl(url: string): string {
  return markdownFilePath(url.split(/[?#]/)[0]);
}

/** Where a reference points, relative to the skin's folder. */
export type SkinPathResult =
  | { ok: true; path: string }
  | { ok: false; rule: "path-absolute" | "path-outside" | "path-remote" };

/**
 * Resolve a reference without looking for the file.
 *
 * `base` is the folder a relative reference starts from, "" for the skin's own
 * folder. A `@skin/` reference always starts from the skin's folder. A `#`
 * reference names a part of the same document and is passed by the callers that
 * allow it, not here.
 */
export function resolveSkinPath(raw: string, base = ""): SkinPathResult {
  let value = raw.trim();
  if (value.startsWith(SKIN_REF)) {
    value = value.slice(SKIN_REF.length);
    base = "";
  } else if (value.startsWith("@")) {
    // `@.coilbox/` and every other namespace name files outside the skin.
    return { ok: false, rule: "path-outside" };
  }
  if (/^(data|https?):/i.test(value) || value.startsWith("//"))
    return { ok: false, rule: "path-remote" };
  if (
    /^[a-z][a-z0-9+.-]*:/i.test(value) ||
    value.startsWith("/") ||
    value.startsWith("\\")
  )
    return { ok: false, rule: "path-absolute" };
  const parts = base ? base.split("/") : [];
  for (const seg of normaliseSkinPath(value).split("/")) {
    if (seg === "..") {
      if (parts.length === 0) return { ok: false, rule: "path-outside" };
      parts.pop();
    } else {
      parts.push(seg);
    }
  }
  return { ok: true, path: parts.join("/") };
}
