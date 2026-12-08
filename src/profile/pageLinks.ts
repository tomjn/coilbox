import { assetUrl, isLocalRef } from "../lib/assetUrl";
import { type FileSource, filePath, PROFILE_FILES } from "./fileSource";
import { pageRoot, slugFromPath } from "./pages";
import { parseRef } from "./refs";

/**
 * Where a markdown link in a custom page points, once the `@`-reference scheme and the
 * ".md links resolve to their page route" convention (issue #274) are applied. Pure and
 * unit-tested here. The `a` renderer in CustomPage turns each kind into the right action:
 * a system-browser open, in-app navigation, or a scroll down the page.
 */
export type LinkTarget =
  | { kind: "external"; url: string }
  | { kind: "route"; to: string }
  // `path` is the same `.coilbox`-relative path `url` was built from, kept so a
  // click can point the file manager at the file. The `coilbox://` URL is not a
  // filesystem path and nothing outside the webview can follow it.
  | { kind: "asset"; url: string; path: string }
  | { kind: "anchor"; href: string }
  | { kind: "inert" };

/**
 * Classify a markdown link `href`:
 * - `http(s)/mailto/tel` → external (opened in the system browser, never the webview).
 * - `#frag` → an in-page anchor, which the click scrolls to (issue #1805).
 * - `@route/<path>` → an in-app route.
 * - `@.coilbox/<f>.md` or a plain `*.md` link → the page route `pages/<slug>` (slug from
 *   the filename, so `intro.md` → `/pages/intro`; a nested page links via `@route/...`).
 * - an app-absolute `/path` → an in-app route (a desktop SPA has no external `/` links,
 *   and a raw `<a href="/x">` would blow away the app).
 * - `@.coilbox/<other>` or a plain local ref → a `coilbox://` asset URL.
 * - a `@widget/...`/malformed ref, or anything else → inert (rendered without a link).
 *
 * `fileName` turns a target that names a file into that file's name. A link that came
 * through Markdown needs `markdownFilePath`. One read straight from HTML is already
 * spelled as written. Routes and URLs never go through it.
 *
 * A link on a skin's page goes only to places inside Coilbox. A skin comes from a
 * stranger, so a web, mail or phone address is shown as text, and so is a link to
 * a file, which the system would open in another program.
 */
export function classifyMarkdownLink(
  href: string | undefined,
  fileName: (written: string) => string = (written) => written,
  source: FileSource = PROFILE_FILES,
): LinkTarget {
  const h = href?.trim();
  if (!h) return { kind: "inert" };
  if (source.kind === "skin") return classifySkinLink(h, fileName, source);
  if (/^(https?:|mailto:|tel:)/i.test(h)) return { kind: "external", url: h };
  if (h.startsWith("#")) return { kind: "anchor", href: h };

  const name = fileName(h);
  if (h.startsWith("@")) {
    if (h.startsWith("@route/")) {
      const route = parseRef(h);
      return route?.kind === "route"
        ? { kind: "route", to: route.to }
        : { kind: "inert" };
    }
    // Parsed after decoding, so the safety check sees the path that gets used.
    const ref = parseRef(name);
    if (ref?.kind === "file") {
      return /\.md$/i.test(ref.path)
        ? { kind: "route", to: `/pages/${slugFromPath(ref.path)}` }
        : { kind: "asset", url: assetUrl(ref.path), path: ref.path };
    }
    return { kind: "inert" };
  }

  if (/\.md$/i.test(name))
    return { kind: "route", to: `/pages/${slugFromPath(name)}` };
  if (h.startsWith("/")) return { kind: "route", to: h };
  if (isLocalRef(name))
    return { kind: "asset", url: assetUrl(name), path: name };
  return { kind: "inert" };
}

/** {@link classifyMarkdownLink} for a link on a skin's page. */
function classifySkinLink(
  h: string,
  fileName: (written: string) => string,
  source: FileSource,
): LinkTarget {
  if (h.startsWith("#")) return { kind: "anchor", href: h };
  if (h.startsWith("@route/")) {
    const route = parseRef(h);
    return route?.kind === "route"
      ? { kind: "route", to: route.to }
      : { kind: "inert" };
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(h) || h.startsWith("//"))
    return { kind: "inert" };
  const name = fileName(h);
  if (/\.md$/i.test(name)) {
    const path = filePath(source, name);
    return path === null
      ? { kind: "inert" }
      : { kind: "route", to: `/${pageRoot(source)}/${slugFromPath(path)}` };
  }
  return h.startsWith("/") ? { kind: "route", to: h } : { kind: "inert" };
}
