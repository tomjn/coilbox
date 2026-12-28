import { t } from "@lingui/core/macro";
import type { NavGroup, NavItem } from "@picoframe/plugin-sdk";
import { defineCommand } from "@picoframe/plugin-sdk";
import {
  type FileSource,
  filePath,
  PROFILE_FILES,
  presentationFiles,
  readSourceFile,
} from "./fileSource";
import { resolveLinkIcon } from "./links";
import { parseRef } from "./refs";

/**
 * Custom distribution pages (issue #255): a bundler drops Markdown files into the
 * portable `.coilbox/pages/` folder and each becomes an in-app screen. Frontmatter at
 * the top of each file sets its route, breadcrumb title, sidebar icon/group and an
 * optional background image. The Rust `coilbox-profile` plugin only lists + reads the
 * files (schema-agnostic, like the rest of the profile); this module owns the
 * frontmatter schema and turns the files into frame routes + nav items.
 */

/** One markdown file as returned by the `profile_pages` command. */
export interface PageFile {
  /** `.coilbox`-relative path, e.g. `pages/about.md`. */
  path: string;
  /** Raw file text (frontmatter + body). */
  content: string;
}

/** Parsed frontmatter values — flat scalars only (strings, booleans, numbers). */
export type Frontmatter = Record<string, string | number | boolean>;

/** A resolved custom page: a route, its nav presentation, and the markdown body. */
export interface ProfilePage {
  /** Route path (no leading slash), always under `pages/`, e.g. `pages/about`. */
  route: string;
  /**
   * The file name's address, for a page whose `path` is a number. Coilbox used to
   * ignore such a `path`, so an author's links may still go here. Absent when
   * another page has the address.
   */
  fileRoute?: string;
  /** Breadcrumb + nav label. */
  title: string;
  /** Curated lucide icon name for the sidebar item (see docs). */
  icon?: string;
  /** `.coilbox`-relative (or `data:`/`http(s):`) background image for the page. */
  background?: string;
  /** Whether to show a sidebar item for this page (frontmatter `nav`, default true). */
  nav: boolean;
  /** Sidebar group heading; omitted → a top-level (unlabelled) group. */
  group?: string;
  /** Sort order within its nav group and among routes. */
  order: number;
  /** Markdown body (frontmatter stripped). */
  body: string;
  /** Whose folder the page's files are in. Absent for the distribution's own. */
  source?: FileSource;
}

const pagesLoadCmd = defineCommand<
  Record<string, never>,
  { pages: PageFile[] }
>("coilbox-profile", "profile_pages");

const skinPagesCmd = defineCommand<{ id: string }, { pages: PageFile[] }>(
  "coilbox-skins",
  "skin_pages",
);

/**
 * The file a line includes: `undefined` when the line is not an include, `null`
 * when it is one a skin may not follow.
 */
function includePath(
  line: string,
  source: FileSource,
): string | null | undefined {
  if (source.kind === "profile") {
    const ref = parseRef(line);
    return ref?.kind === "file" && /\.md$/i.test(ref.path)
      ? ref.path
      : undefined;
  }
  if (!/^@(skin|\.coilbox)\/.*\.md$/i.test(line)) return undefined;
  return filePath(source, line);
}

/** Keys that name something, so a bare number in one is kept as it was typed. */
const TEXT_KEYS = new Set(["path", "title", "group"]);

/**
 * Parse a leading `---`-delimited YAML-ish frontmatter block into flat scalars and
 * return it with the remaining body. Deliberately tiny (no YAML dependency): one
 * `key: value` per line, `#` comments and blank lines skipped, surrounding quotes
 * stripped, `true`/`false` → boolean and bare numbers → number, except in
 * {@link TEXT_KEYS}. Nested structures
 * aren't supported — the page schema only needs scalars. A file with no frontmatter
 * yields `{ data: {}, body: <whole file> }`.
 */
export function parseFrontmatter(raw: string): {
  data: Frontmatter;
  body: string;
} {
  const m = /^﻿?---\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n?/.exec(raw);
  if (!m) return { data: {}, body: raw };
  const data: Frontmatter = {};
  for (const line of m[1].split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const idx = t.indexOf(":");
    if (idx <= 0) continue;
    const key = t.slice(0, idx).trim();
    const val = t.slice(idx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      data[key] = val.slice(1, -1);
    } else if (val === "true" || val === "false") {
      data[key] = val === "true";
    } else if (!TEXT_KEYS.has(key) && isNumeric(val)) {
      data[key] = Number(val);
    } else {
      data[key] = val;
    }
  }
  return { data, body: raw.slice(m[0].length) };
}

function isNumeric(val: string): boolean {
  return val !== "" && !Number.isNaN(Number(val));
}

/** Include-recursion cap: a runaway/deeply-nested include chain stops here. */
const MAX_INCLUDE_DEPTH = 8;

/**
 * Expand `@.coilbox/*.md` include directives (issue #274): a line whose sole content is
 * a markdown file reference is replaced by that file's text, recursively — Claude-style
 * transclusion so pages can share fragments. Only a *lone* `@.coilbox/....md` line is an
 * include (an inline `@`-ref mid-sentence is left as text); non-`.md` refs are ignored.
 *
 * Fails loud, never hangs: a missing/unsafe file or a cycle (A→B→A) becomes a visible
 * error/cycle marker line instead of a blank or an infinite loop. The `seen` set tracks
 * the current include chain — seeded by the caller with the host page's own path — and a
 * fresh copy is passed down each branch, so the same fragment included twice in different
 * places is fine; only genuine recursion is flagged. `read` is injected for testability.
 */
export async function expandIncludes(
  body: string,
  read: (path: string) => Promise<{ text: string; ok: boolean }>,
  seen: Set<string> = new Set(),
  depth = 0,
  source: FileSource = PROFILE_FILES,
): Promise<string> {
  const out: string[] = [];
  for (const line of body.split(/\r?\n/)) {
    const include = line.trim();
    const path = includePath(include, source);
    if (path === undefined) {
      out.push(line);
      continue;
    }
    if (path !== null && seen.has(path)) {
      out.push(t`> **Include error:** cycle detected at \`${include}\``);
      continue;
    }
    if (depth >= MAX_INCLUDE_DEPTH) {
      out.push(
        t`> **Include error:** include nesting too deep at \`${include}\``,
      );
      continue;
    }
    const { text, ok } =
      path === null ? { text: "", ok: false } : await read(path);
    if (path === null || !ok) {
      out.push(t`> **Include error:** could not read \`${include}\``);
      continue;
    }
    const nextSeen = new Set(seen).add(path);
    out.push(await expandIncludes(text, read, nextSeen, depth + 1, source));
  }
  return out.join("\n");
}

/** A route slug: lowercase segments of `[a-z0-9]`, joined by `-` or `/` (for nesting). */
const SLUG = /^[a-z0-9]+(?:[/-][a-z0-9]+)*$/;

/** The route a source's pages sit under. */
export function pageRoot(source: FileSource): string {
  return source.kind === "skin" ? "pages/skin" : "pages";
}

/** Derive a slug from a file path: `pages/About Us.md` → `about-us`. */
export function slugFromPath(path: string): string {
  const file = path.split("/").pop() ?? path;
  return file
    .normalize("NFC")
    .replace(/\.md$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** The slug a frontmatter `path` asks for: no leading slash and no `.md`. */
function slugFromSetting(path: string): string {
  return path.toLowerCase().replace(/^\/+/, "").replace(/\.md$/i, "");
}

/**
 * Turn the raw markdown files into resolved pages. Each page's route lives under
 * `pages/<slug>`, or `pages/skin/<slug>` for a skin's, namespaced so an
 * author-chosen path can never collide with a built-in route and break the app.
 * The slug is the frontmatter `path` (sans any leading slash / `.md`) or, failing
 * that, the filename. Invalid or duplicate slugs are dropped with a warning (fails
 * soft, like the rest of the profile). Sorted by `order` so nav + route order is
 * stable and author-controllable.
 *
 * A `path` that is a number was ignored before issue #6820. One that is no use as
 * an address, or that another page has, still leaves the page at its file name.
 */
export function buildProfilePages(
  files: PageFile[],
  source: FileSource = PROFILE_FILES,
): ProfilePage[] {
  const pages: ProfilePage[] = [];
  const seen = new Set<string>();
  const parsed = files.map((file) => {
    const { data, body } = parseFrontmatter(file.content);
    const path = typeof data.path === "string" ? data.path.trim() : "";
    const fileSlug = slugFromPath(file.path);
    const slug = path ? slugFromSetting(path) : fileSlug;
    return { file, data, body, path, fileSlug, slug, numeric: isNumeric(path) };
  });
  const claimed = new Set(parsed.filter((p) => !p.numeric).map((p) => p.slug));
  parsed.forEach((p, i) => {
    const { file, data, body, fileSlug } = p;
    let { slug } = p;
    if (
      p.numeric &&
      (!SLUG.test(slug) ||
        claimed.has(slug) ||
        seen.has(`${pageRoot(source)}/${slug}`))
    ) {
      console.warn(
        `profile: ignoring path "${p.path}", which is invalid or taken (${file.path})`,
      );
      slug = fileSlug;
    }
    if (!SLUG.test(slug)) {
      console.warn(
        `profile: skipping page with invalid path "${p.path || slug}" (${file.path})`,
      );
      return;
    }
    const route = `${pageRoot(source)}/${slug}`;
    if (seen.has(route)) {
      console.warn(
        `profile: skipping page with duplicate path "${slug}" (${file.path})`,
      );
      return;
    }
    seen.add(route);
    pages.push({
      route,
      ...(p.numeric &&
        slug !== fileSlug &&
        SLUG.test(fileSlug) && {
          fileRoute: `${pageRoot(source)}/${fileSlug}`,
        }),
      title:
        typeof data.title === "string" && data.title.trim()
          ? data.title.trim()
          : slug,
      icon: typeof data.icon === "string" ? data.icon : undefined,
      background:
        typeof data.background === "string" && data.background.trim()
          ? data.background.trim()
          : undefined,
      nav: data.nav !== false,
      group:
        typeof data.group === "string" && data.group.trim()
          ? data.group.trim()
          : undefined,
      order: typeof data.order === "number" ? data.order : 100 + i,
      body,
      ...(source.kind === "skin" && { source }),
    });
  });
  for (const page of pages) {
    if (page.fileRoute === undefined) continue;
    if (seen.has(page.fileRoute)) delete page.fileRoute;
    else seen.add(page.fileRoute);
  }
  return pages.sort((a, b) => a.order - b.order);
}

/** Base sort order for profile page nav groups — below feature nav, above links. */
const PAGES_GROUP_ORDER = 900;

/**
 * Build sidebar nav groups from the pages that opt in (frontmatter `nav` !== false).
 * Pages sharing a `group` label collect under one heading (first-seen order); those
 * without one sit in a single top-level (unlabelled) group. Returns [] when no page
 * wants a sidebar item, so a distribution can ship purely link-from-elsewhere pages.
 */
export function buildPageNav(pages: ProfilePage[]): NavGroup[] {
  const navPages = pages.filter((p) => p.nav);
  if (navPages.length === 0) return [];

  const order: string[] = [];
  const byGroup = new Map<string, { label?: string; items: NavItem[] }>();
  for (const page of navPages) {
    const key = page.group ?? "";
    let bucket = byGroup.get(key);
    if (!bucket) {
      bucket = { label: page.group, items: [] };
      byGroup.set(key, bucket);
      order.push(key);
    }
    bucket.items.push({
      id: `profile.page.${page.route}`,
      label: page.title,
      to: `/${page.route}`,
      icon: resolveLinkIcon(page.icon),
      order: page.order,
    });
  }

  return order.map((key, gi) => {
    const bucket = byGroup.get(key);
    return {
      id: `profile-pages-${gi}`,
      label: bucket?.label,
      order: PAGES_GROUP_ORDER + gi,
      items: bucket?.items ?? [],
    };
  });
}

// Module singleton: populated by loadProfilePages() in main.tsx before the plugin
// list is finalized, then read synchronously by applyProfilePages (same load-once
// pattern as the profile itself).
let loadedPages: ProfilePage[] = [];

/** Read one source's page files and build its pages, with includes expanded. */
async function loadPagesFrom(source: FileSource): Promise<ProfilePage[]> {
  try {
    const { pages } =
      source.kind === "skin"
        ? await skinPagesCmd({ id: source.id })
        : await pagesLoadCmd({});
    // Expand includes before building pages, so each page's body is fully resolved
    // and rendering stays synchronous. The cycle guard is seeded with the page's
    // own file path so a page that includes itself is caught immediately.
    const expanded = await Promise.all(
      (pages ?? []).map(async (f) => ({
        path: f.path,
        content: await expandIncludes(
          f.content,
          (path) => readSourceFile(source, path),
          new Set([f.path]),
          0,
          source,
        ),
      })),
    );
    return buildProfilePages(expanded, source);
  } catch (e) {
    console.warn(`${source.kind}: failed to load custom pages`, e);
    return [];
  }
}

/**
 * Load and resolve the custom pages once at startup: the distribution's, and the
 * skin's when one supplies the presentation. Where a distribution page took a
 * `skin/` path, it keeps it. Fails soft: any transport error leaves that source's
 * pages out, so vanilla Coilbox (and any non-portable install) is untouched.
 */
export async function loadProfilePages(): Promise<ProfilePage[]> {
  const own = await loadPagesFrom(PROFILE_FILES);
  const skin = presentationFiles();
  if (skin.kind !== "skin") {
    loadedPages = own;
    return loadedPages;
  }
  const taken = new Set(own.map((p) => p.route));
  const theirs = (await loadPagesFrom(skin)).filter((p) => !taken.has(p.route));
  loadedPages = [...own, ...theirs].sort((a, b) => a.order - b.order);
  return loadedPages;
}

/** The resolved custom pages (empty until `loadProfilePages()` resolves). */
export function getProfilePages(): ProfilePage[] {
  return loadedPages;
}
