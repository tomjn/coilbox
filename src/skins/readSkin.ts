import { t } from "@lingui/core/macro";
import Markdown from "react-markdown";
import type { HomeConfig, HomeZoneConfig } from "../home/config";
import { AUDIO_EXTS, markdownFilePath, VIDEO_EXTS } from "../lib/assetUrl";
import { GFM_PLUGINS } from "../lib/markdownGfm";
import { describeJsonError } from "../profile/jsonError";
import { parseFrontmatter } from "../profile/pages";
import type { Profile, ProfileLayout } from "../profile/profile";
import {
  type CssAddresses,
  cssValueAddresses,
  stylesheetAddresses,
} from "./cssUrls";

/**
 * Reads a skin's `skin.json` and decides whether Coilbox may install it.
 *
 * A skin comes from a stranger, so it is held to the presentation fields in
 * `docs/superpowers/specs/2026-12-08-skins-design.md` and may not name an address
 * outside its own folder. {@link readSkin} is the whole check: the install from a
 * zip and the install prompt both call it, and nothing else decides.
 *
 * The fields a skin shares with a distribution profile are carried through as
 * `Profile` reads them, which is verbatim, and checked later by the same code
 * that checks a profile's. This module only removes what a skin may not carry
 * and refuses what would reach outside the package.
 */

/** The settings section a skin may never hide, because it is the way back out. */
export const SKINS_SETTINGS_SECTION = "skins";

/** A skin's `welcome`, a panel in place of the home page. */
export interface SkinPanel {
  /** Path of the panel's HTML file, relative to the skin's folder. */
  panel: string;
}

/** A custom block in a skin's `home.zones`: a panel drawn between zones. */
export interface SkinHomePanel extends HomeZoneConfig {
  panel: string;
  /** Height in CSS pixels. */
  height?: number;
}

/** A skin as Coilbox keeps it, after every field it may not use is dropped. */
export interface Skin
  extends Pick<
    Profile,
    | "title"
    | "mode"
    | "accent"
    | "base"
    | "theme"
    | "background"
    | "onboarding"
    | "splash"
    | "sound"
    | "quit"
    | "hide"
    | "hideSettings"
  > {
  version: 1;
  name: string;
  description?: string;
  author?: string;
  licence?: string;
  /** Path of a stylesheet applied to Coilbox's own page. */
  css?: string;
  /** As in a profile, without `sidebarCollapsed` or a logo's `href`. */
  layout?: Omit<ProfileLayout, "sidebarCollapsed">;
  welcome?: SkinPanel;
  /** As in a profile, without a zone entry's `html`, `before` or `after`. */
  home?: HomeConfig;
  /** A panel drawn across the whole window behind the app. */
  backdrop?: SkinPanel;
}

/** Which rule a refusal broke. */
export type SkinRule =
  /** `skin.json` is not a JSON object. */
  | "json"
  /** `version` is not `1`. */
  | "version"
  /** `name` is missing or blank. */
  | "name"
  /** A path is absolute, or an address with a scheme Coilbox does not fetch. */
  | "path-absolute"
  /** A path climbs out of the skin's folder, or names another folder's `@` files. */
  | "path-outside"
  /** A path names a file the package does not have. */
  | "path-missing"
  /** A path is a `data:`, `http:` or `https:` address. */
  | "path-remote"
  /** `css` names a file that is not a `.css` file. */
  | "css-type"
  /** A stylesheet has an `@import`. */
  | "css-import"
  /** A `url()` in CSS names something that is not a file in the package. */
  | "css-url"
  /** A Markdown page shows an image that is not a file in the package. */
  | "markdown-image";

/** One reason Coilbox will not install a skin. */
export interface SkinRefusal {
  /** The package file the problem is in, such as `skin.json` or `skin.css`. */
  file: string;
  rule: SkinRule;
  /** A sentence for the player, naming the file, the field and the value. */
  message: string;
}

/** What the install prompt says the skin contains. */
export interface SkinContents {
  /** The skin has a `css` stylesheet for Coilbox's own page. */
  css: boolean;
  /** The skin has a panel: a `welcome`, a `backdrop`, a home block or a page line. */
  panel: boolean;
  /** The skin has `sound.tracks`, or any audio or video file. */
  sound: boolean;
}

/** What {@link readSkin} found. */
export interface SkinReadResult {
  /** The skin to keep, or null when `skin.json` is unusable. */
  skin: Skin | null;
  /**
   * Keys the skin wrote and Coilbox dropped, as paths such as `lobby`,
   * `layout.left.href`, `home.zones[0].html` or `hideSettings[2]`. A skin with
   * dropped keys still installs.
   */
  dropped: string[];
  /** Every reason to refuse the skin. Empty means it may be installed. */
  refusals: SkinRefusal[];
  contains: SkinContents;
}

/** What {@link readSkin} reads. */
export interface SkinReadInput {
  /** The text of `skin.json`. */
  json: string;
  /**
   * Every file in the package, as paths relative to the folder holding
   * `skin.json`, with `/` between folders.
   */
  files: readonly string[];
  /**
   * The text of the package's `.css` and `.md` files, keyed by the same paths.
   * Every `.md` here is checked as a page. Only the stylesheet `css` names is
   * checked as CSS, since any other runs inside a panel's frame.
   */
  texts: Readonly<Record<string, string>>;
}

const SKIN_JSON = "skin.json";

/** Top-level keys a skin may use. Every other one is dropped. */
const ALLOWED = new Set([
  "version",
  "name",
  "description",
  "author",
  "licence",
  "title",
  "mode",
  "accent",
  "base",
  "theme",
  "background",
  "onboarding",
  "splash",
  "sound",
  "quit",
  "css",
  "layout",
  "hide",
  "hideSettings",
  "welcome",
  "home",
  "backdrop",
]);

/** Fields copied as `Profile` reads them. */
const VERBATIM = [
  "title",
  "mode",
  "accent",
  "base",
  "theme",
  "background",
  "onboarding",
  "splash",
  "sound",
  "quit",
  "hide",
] as const;

const LOGO_SLOTS = ["left", "center", "right"] as const;

/** Keys a home zone entry may not carry, because their value is HTML. */
const ZONE_MARKUP = ["html", "before", "after"] as const;

const SKIN_REF = "@skin/";

type Json = Record<string, unknown>;

function asObject(value: unknown): Json | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Json)
    : null;
}

const extOf = (path: string) => {
  const dot = path.lastIndexOf(".");
  return dot === -1 ? "" : path.slice(dot + 1).toLowerCase();
};

/** A path in the package's own spelling: `/` between folders, no `./` segments. */
function normalise(path: string): string {
  return path
    .replace(/\\/g, "/")
    .split("/")
    .filter((seg) => seg !== ".")
    .join("/");
}

/** Where a path points, once checked against the package. */
type PathCheck =
  | { ok: true; path: string }
  | {
      ok: false;
      rule: "path-absolute" | "path-outside" | "path-missing" | "path-remote";
    };

/**
 * Resolve a reference against the package.
 *
 * `base` is the folder a relative reference starts from, "" for the skin's own
 * folder. A `@skin/` reference always starts from the skin's folder. A `#`
 * reference names a part of the same document and is passed by the callers that
 * allow it, not here.
 */
function checkPath(
  raw: string,
  files: ReadonlySet<string>,
  base = "",
): PathCheck {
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
  for (const seg of normalise(value).split("/")) {
    if (seg === "..") {
      if (parts.length === 0) return { ok: false, rule: "path-outside" };
      parts.pop();
    } else {
      parts.push(seg);
    }
  }
  const path = parts.join("/");
  return files.has(path)
    ? { ok: true, path }
    : { ok: false, rule: "path-missing" };
}

/** `a/b/c.css` gives `a/b`, `c.css` gives "". */
function folderOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "" : path.slice(0, slash);
}

/** A reference with its query and fragment removed and its escapes decoded. */
function fileOfUrl(url: string): string {
  return markdownFilePath(url.split(/[?#]/)[0]);
}

function pathMessage(
  rule: PathCheck & { ok: false },
  where: string,
  value: string,
): string {
  const shown = JSON.stringify(value);
  switch (rule.rule) {
    case "path-remote":
      return t`${where} is ${shown}, an address on the internet. A skin may only use its own files.`;
    case "path-absolute":
      return t`${where} is ${shown}, an absolute path. A skin's paths are relative to its folder.`;
    case "path-outside":
      return t`${where} is ${shown}, which is outside the skin's folder.`;
    case "path-missing":
      return t`${where} is ${shown}, which is not a file in the skin.`;
  }
}

/** Collects what one read finds. */
class Reader {
  readonly dropped: string[] = [];
  readonly refusals: SkinRefusal[] = [];
  readonly files: ReadonlySet<string>;
  private readonly seen = new Set<string>();

  constructor(files: ReadonlySet<string>) {
    this.files = files;
  }

  refuse(file: string, rule: SkinRule, message: string): void {
    const key = `${file}\n${rule}\n${message}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.refusals.push({ file, rule, message });
  }

  /** Check one path in `skin.json`, named in messages by `where`. */
  path(where: string, value: unknown): string | undefined {
    if (typeof value !== "string") return undefined;
    const result = checkPath(value, this.files);
    if (result.ok) return result.path;
    this.refuse(SKIN_JSON, result.rule, pathMessage(result, where, value));
    return undefined;
  }

  /**
   * Refuse each address in some CSS that is not a file in the package.
   * `base` is the folder relative addresses start from.
   */
  css(file: string, where: string, found: CssAddresses, base: string): void {
    if (found.imports > 0)
      this.refuse(
        file,
        "css-import",
        t`${where} has an @import. A skin's stylesheet must be one file.`,
      );
    if (found.hidden > 0)
      this.refuse(
        file,
        "css-url",
        t`${where} builds an address from var(), env() or attr(), so Coilbox cannot check it.`,
      );
    for (const url of found.urls) {
      const trimmed = url.trim();
      if (trimmed === "" || trimmed.startsWith("#")) continue;
      const result = checkPath(fileOfUrl(trimmed), this.files, base);
      if (result.ok) continue;
      const shown = JSON.stringify(trimmed);
      this.refuse(
        file,
        "css-url",
        t`${where} has url(${shown}), which is not a file in the skin.`,
      );
    }
  }
}

/** Read the panel object of `welcome` or `backdrop`, dropping every other key. */
function readPanel(
  reader: Reader,
  key: "welcome" | "backdrop",
  raw: unknown,
): SkinPanel | undefined {
  const obj = asObject(raw);
  if (!obj || typeof obj.panel !== "string") {
    reader.dropped.push(key);
    return undefined;
  }
  for (const k of Object.keys(obj))
    if (k !== "panel") reader.dropped.push(`${key}.${k}`);
  reader.path(`${key}.panel`, obj.panel);
  return { panel: obj.panel };
}

function readLayout(reader: Reader, raw: unknown): Skin["layout"] {
  const obj = asObject(raw);
  // Not an object: carried as a profile carries it, and ignored the same way.
  if (!obj) return raw as Skin["layout"];
  const layout: Json = { ...obj };
  if ("sidebarCollapsed" in layout) {
    delete layout.sidebarCollapsed;
    reader.dropped.push("layout.sidebarCollapsed");
  }
  for (const slot of LOGO_SLOTS) {
    const logo = asObject(layout[slot]);
    if (!logo) continue;
    const copy = { ...logo };
    if ("href" in copy) {
      delete copy.href;
      reader.dropped.push(`layout.${slot}.href`);
    }
    reader.path(`layout.${slot}.image`, copy.image);
    layout[slot] = copy;
  }
  reader.path("layout.menu.image", asObject(layout.menu)?.image);
  return layout as Skin["layout"];
}

function readHideSettings(reader: Reader, raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return raw as string[] | undefined;
  return raw.filter((id, i) => {
    if (id !== SKINS_SETTINGS_SECTION) return true;
    reader.dropped.push(`hideSettings[${i}]`);
    return false;
  });
}

function readHome(reader: Reader, raw: unknown): HomeConfig | undefined {
  const obj = asObject(raw);
  // Not an object: the home resolver reports it and draws the stock home.
  if (!obj) return raw as HomeConfig | undefined;
  const home: Json = { ...obj };
  if (typeof home.background === "string")
    reader.path("home.background", home.background);
  if (Array.isArray(home.zones)) {
    home.zones = home.zones.map((entry, i) => {
      const zone = asObject(entry);
      if (!zone) return entry;
      const where = `home.zones[${i}]`;
      const copy: Json = { ...zone };
      for (const key of ZONE_MARKUP) {
        if (!(key in copy)) continue;
        delete copy[key];
        reader.dropped.push(`${where}.${key}`);
      }
      if ("panel" in copy) {
        if (typeof copy.panel === "string") {
          reader.path(`${where}.panel`, copy.panel);
        } else {
          delete copy.panel;
          reader.dropped.push(`${where}.panel`);
        }
      }
      if (
        "height" in copy &&
        !(
          typeof copy.height === "number" &&
          Number.isFinite(copy.height) &&
          copy.height > 0
        )
      ) {
        delete copy.height;
        reader.dropped.push(`${where}.height`);
      }
      const art = asObject(copy.art);
      if (art)
        for (const [tool, value] of Object.entries(art))
          reader.path(`${where}.art.${tool}`, value);
      return copy;
    });
  }
  return home as HomeConfig;
}

/** Check a skin's sound tracks and splash image, which are paths. */
function checkMediaPaths(reader: Reader, skin: Json): void {
  const tracks = asObject(skin.sound)?.tracks;
  if (Array.isArray(tracks))
    tracks.forEach((track, i) => {
      reader.path(`sound.tracks[${i}]`, track);
    });
  reader.path("splash.image", asObject(skin.splash)?.image);
}

/** Refuse a `url()` in a CSS value from `skin.json`: `theme`, `background`. */
function checkCssValues(reader: Reader, skin: Json): void {
  const value = (where: string, property: string, v: unknown) => {
    if (typeof v !== "string") return;
    reader.css(SKIN_JSON, where, cssValueAddresses(property, v), "");
  };
  value("background", "background", skin.background);
  value("splash.background", "background", asObject(skin.splash)?.background);
  const theme = asObject(skin.theme);
  if (theme)
    for (const [name, v] of Object.entries(theme))
      value(`theme.${name}`, name, v);
}

/** A page line that embeds a panel, as `@panel/<path>` with nothing else. */
const PANEL_LINE = /^[ \t]*@panel\/\S+[ \t]*$/m;

/**
 * Refuse each image in a Markdown page that is not a file in the package, and
 * say whether the page embeds a panel.
 *
 * The page is parsed by react-markdown with the plugins a page is drawn with,
 * and every `src` it would put on an `<img>` is checked. That catches the
 * reference style `![a][ref]` as well as `![a](src)`. A skin's page paths start
 * from the skin's folder, as a profile's start from `.coilbox/`. The front
 * matter's `background` is an image too.
 */
function checkPage(reader: Reader, file: string, text: string): boolean {
  const { data, body } = parseFrontmatter(text);
  const check = (where: string, src: string) => {
    const trimmed = src.trim();
    if (trimmed === "") return;
    const result = checkPath(fileOfUrl(trimmed), reader.files);
    if (result.ok) return;
    const shown = JSON.stringify(trimmed);
    reader.refuse(
      file,
      "markdown-image",
      t`${where} ${shown} is not a file in the skin.`,
    );
  };
  if (typeof data.background === "string")
    check(t`The page background`, data.background);
  Markdown({
    children: body,
    remarkPlugins: GFM_PLUGINS,
    urlTransform(url, key, node) {
      if (key === "src" && node.tagName === "img") check(t`The image`, url);
      return url;
    },
  });
  return PANEL_LINE.test(body);
}

/**
 * Read a skin package and decide whether it may be installed.
 *
 * Never throws for anything a skin's author wrote. Needs a DOM, because the
 * stylesheet and the CSS values in `skin.json` are checked as the webview parses
 * them.
 */
export function readSkin(input: SkinReadInput): SkinReadResult {
  const files = new Set(input.files.map(normalise));
  const reader = new Reader(files);
  const sound = input.files.some((f) => {
    const ext = extOf(f);
    return AUDIO_EXTS.includes(ext) || VIDEO_EXTS.includes(ext);
  });
  const contents: SkinContents = { css: false, panel: false, sound };
  const result = (skin: Skin | null): SkinReadResult => ({
    skin,
    dropped: reader.dropped,
    refusals: reader.refusals,
    contains: contents,
  });

  let parsed: unknown;
  try {
    parsed = JSON.parse(input.json);
  } catch (e) {
    const detail = describeJsonError(input.json, e).message;
    reader.refuse(SKIN_JSON, "json", t`skin.json is not valid JSON. ${detail}`);
    return result(null);
  }
  const raw = asObject(parsed);
  if (!raw) {
    reader.refuse(SKIN_JSON, "json", t`skin.json must hold a JSON object.`);
    return result(null);
  }
  if (raw.version !== 1) {
    const shown = JSON.stringify(raw.version ?? null);
    reader.refuse(
      SKIN_JSON,
      "version",
      t`skin.json has version ${shown}. This Coilbox reads version 1.`,
    );
  }
  if (typeof raw.name !== "string" || raw.name.trim() === "")
    reader.refuse(SKIN_JSON, "name", t`skin.json has no name.`);
  if (reader.refusals.length > 0) return result(null);

  for (const key of Object.keys(raw))
    if (!ALLOWED.has(key)) reader.dropped.push(key);

  const skin: Skin = { version: 1, name: raw.name as string };
  for (const key of ["description", "author", "licence"] as const) {
    if (!(key in raw)) continue;
    if (typeof raw[key] === "string") skin[key] = raw[key];
    else reader.dropped.push(key);
  }
  for (const key of VERBATIM)
    if (key in raw) Object.assign(skin, { [key]: raw[key] });
  if ("hideSettings" in raw)
    skin.hideSettings = readHideSettings(reader, raw.hideSettings);
  if ("layout" in raw) skin.layout = readLayout(reader, raw.layout);
  if ("home" in raw) skin.home = readHome(reader, raw.home);
  for (const key of ["welcome", "backdrop"] as const) {
    if (!(key in raw)) continue;
    const panel = readPanel(reader, key, raw[key]);
    if (panel) skin[key] = panel;
  }
  checkMediaPaths(reader, raw);
  checkCssValues(reader, raw);

  if ("css" in raw) {
    if (typeof raw.css !== "string") {
      reader.dropped.push("css");
    } else {
      const path = reader.path("css", raw.css);
      if (path !== undefined && extOf(path) !== "css") {
        const shown = JSON.stringify(raw.css);
        reader.refuse(
          SKIN_JSON,
          "css-type",
          t`css is ${shown}, which is not a .css file.`,
        );
      } else if (path !== undefined) {
        skin.css = raw.css;
        const text = input.texts[path];
        // The caller's mistake, not the skin's, so it is not a refusal.
        if (text === undefined)
          throw new Error(`readSkin: no text passed for ${path}`);
        reader.css(path, path, stylesheetAddresses(text), folderOf(path));
      }
    }
  }

  let pagePanel = false;
  for (const [file, text] of Object.entries(input.texts))
    if (extOf(file) === "md" && checkPage(reader, normalise(file), text))
      pagePanel = true;

  contents.css = skin.css !== undefined;
  contents.panel =
    pagePanel ||
    skin.welcome !== undefined ||
    skin.backdrop !== undefined ||
    (skin.home?.zones ?? []).some(
      (zone) => typeof asObject(zone)?.panel === "string",
    );
  contents.sound ||= (skin.sound?.tracks?.length ?? 0) > 0;
  return result(skin);
}
