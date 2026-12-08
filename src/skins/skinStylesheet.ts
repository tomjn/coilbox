/**
 * A skin's CSS made ready for Coilbox's own page. The page is not in the skin's
 * folder, so each address has to be rewritten onto the `coilbox://` protocol.
 */

import {
  filePath,
  fileUrl,
  readSourceFile,
  skinFiles,
} from "../profile/fileSource";
import { rewriteCssAddresses, scanCss } from "./cssUrls";
import { fileOfUrl, folderOf, resolveSkinPath } from "./skinPath";

/**
 * Point each address in some of a skin's CSS at the skin's folder. `base` is the
 * folder a relative address starts from: the stylesheet's own folder for a
 * stylesheet, and "" for a `theme` or `background` value. An address outside the
 * skin is emptied, so it loads nothing.
 */
export function rewriteSkinCss(id: string, css: string, base: string): string {
  return rewriteCssAddresses(css, (address) => {
    const url = address.trim();
    if (url === "" || url.startsWith("#")) return null;
    const result = resolveSkinPath(fileOfUrl(url), base);
    if (!result.ok || result.path === "") return "";
    const hash = url.indexOf("#");
    const fragment = hash === -1 ? "" : url.slice(hash);
    return `${fileUrl(skinFiles(id), result.path)}${encodeURI(fragment)}`;
  });
}

/**
 * Read the stylesheet a skin's `css` names, with its addresses rewritten. `null`
 * when the file cannot be read, or when it holds something the install check
 * refuses and rewriting cannot make safe: an `@import`, or an address built from
 * `var()`.
 */
export async function loadSkinStylesheet(
  id: string,
  css: string,
): Promise<string | null> {
  const source = skinFiles(id);
  const path = filePath(source, css);
  if (path === null) return null;
  const { text, ok } = await readSourceFile(source, path);
  if (!ok) return null;
  const found = scanCss(text);
  if (found.imports > 0 || found.hidden > 0) return null;
  return rewriteSkinCss(id, text, folderOf(path));
}
