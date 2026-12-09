/**
 * What a skin's panel is given and what it may send back (issue #5798). The
 * rules are "Panels" in `docs/superpowers/specs/2026-12-08-skins-design.md`.
 *
 * A panel is one HTML file from the skin in an `<iframe sandbox="allow-scripts">`.
 * On macOS and Linux Coilbox reads the file and gives it to the frame as
 * `srcdoc`, with a policy, a `<base>` and a script added at the top ({@link buildPanelDocument}).
 * On Windows a `srcdoc` frame cannot load its own files, so the frame loads the
 * file from the skin's folder and the `coilbox://` protocol adds the same policy
 * and script (`src-tauri/src/asset_protocol.rs`).
 */

import { skinAssetUrl } from "../lib/assetUrl";
import { skinFiles } from "../profile/fileSource";
import { classifyMarkdownLink } from "../profile/pageLinks";
import { folderOf } from "./skinPath";

/** How this platform loads a panel. */
export type PanelLoading = "srcdoc" | "page";

/** Windows loads a panel as a page from the skin's folder, every other platform as `srcdoc`. */
export function panelLoading(): PanelLoading {
  return /windows/i.test(navigator.userAgent) ? "page" : "srcdoc";
}

/** The address of a skin's folder, ending in `/`, as the webview spells it. */
export function skinFolderUrl(id: string): string {
  return `${skinAssetUrl(id, "")}/`;
}

/**
 * The policy Coilbox's own page carries while a skin with panels is active. It
 * stops a panel navigating its frame anywhere it would run without the panel
 * policy. A `srcdoc` frame still loads under `'none'`. On Windows the panel is
 * a page from the skin's folder, so the folder is allowed, and the protocol
 * holds every HTML file there the same way.
 */
export function pageFrameSrc(id: string, loading: PanelLoading): string {
  return loading === "page"
    ? `frame-src ${skinFolderUrl(id)}`
    : "frame-src 'none'";
}

/**
 * The policy a panel runs under. It loads scripts, styles, images, media, fonts
 * and `fetch` from its skin's folder only, and inline scripts and styles,
 * `data:` and `blob:` images and `blob:` media. Linux cannot play media from the
 * folder's address, so a panel there plays its own sound from a `blob:` (issue
 * #5833). Nested frames, workers and form posts are off. The folder and not the
 * scheme, because the same protocol serves the player's data folder in portable
 * mode. The same policy as `skin_panel_csp` in
 * `src-tauri/src/asset_protocol.rs`.
 */
export function panelCsp(folder: string): string {
  return (
    `default-src 'none'; script-src 'unsafe-inline' ${folder}; ` +
    `style-src 'unsafe-inline' ${folder}; img-src data: blob: ${folder}; ` +
    `font-src ${folder}; media-src blob: ${folder}; connect-src ${folder}; ` +
    "frame-src 'none'; worker-src 'none'; form-action 'none'; " +
    `base-uri ${folder}`
  );
}

/**
 * Deletes WebRTC from the panel before the skin's own scripts run, since the
 * policy cannot stop it. The same list as `RTC_DELETE_SCRIPT` in
 * `src-tauri/src/asset_protocol.rs`.
 */
export const RTC_DELETE_SCRIPT =
  "for (const k of ['RTCPeerConnection','webkitRTCPeerConnection'," +
  "'RTCSessionDescription','RTCIceCandidate','RTCDataChannel','RTCRtpSender','RTCRtpReceiver'," +
  "'RTCRtpTransceiver','RTCCertificate','RTCDtlsTransport','RTCIceTransport','RTCSctpTransport']) " +
  "{ try { delete window[k] } catch (_) {} }";

/** Escape a value for a double-quoted HTML attribute. */
function attr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
}

/** Where to add text so it comes first in the head: after `<head>`, else after the doctype, else at the start. */
function headStart(html: string): number {
  const head = /<head(?=[\s>/])[^>]*>/i.exec(html);
  if (head) return head.index + head[0].length;
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  return doctype ? doctype[0].length : 0;
}

/**
 * The `srcdoc` for a panel: the skin's HTML file with the policy, a `<base>` at
 * the file's folder and {@link RTC_DELETE_SCRIPT} as the first things in its
 * head. `path` is the file's path in the skin's folder.
 */
export function buildPanelDocument(
  id: string,
  path: string,
  html: string,
): string {
  const folder = skinFolderUrl(id);
  const dir = folderOf(path);
  const base = dir ? `${skinAssetUrl(id, dir)}/` : folder;
  const added =
    `<meta http-equiv="Content-Security-Policy" content="${attr(panelCsp(folder))}">` +
    `<base href="${attr(base)}">` +
    `<script>${RTC_DELETE_SCRIPT}</script>`;
  const at = headStart(html);
  return html.slice(0, at) + added + html.slice(at);
}

/** What a panel asked for, once checked. */
export type PanelRequest = { kind: "navigate"; to: string } | { kind: "quit" };

/** A route written bare, such as `battles` or `play/skirmish`. */
const BARE_ROUTE = /^[a-z0-9][a-z0-9_\-/]*$/i;

/**
 * Read a message from a panel of skin `id`, or null when it is not one Coilbox
 * acts on. `navigate` takes the spellings `data-coilbox-action="navigate"` takes
 * on a skin's page (`@route/battles`, `/battles`, `guide.md`), and a bare
 * `battles` as well. Only a route inside Coilbox counts.
 */
export function readPanelMessage(
  id: string,
  data: unknown,
): PanelRequest | null {
  if (typeof data !== "object" || data === null) return null;
  const msg = data as Record<string, unknown>;
  if (msg.coilbox !== 1) return null;
  if (msg.action === "quit") return { kind: "quit" };
  if (msg.action !== "navigate" || typeof msg.route !== "string") return null;
  const route = msg.route.trim();
  const written =
    BARE_ROUTE.test(route) && !/\.md$/i.test(route) ? `@route/${route}` : route;
  const target = classifyMarkdownLink(written, undefined, skinFiles(id));
  return target.kind === "route" ? { kind: "navigate", to: target.to } : null;
}

/** The theme's colours as a panel is told them. */
export interface PanelThemeMessage {
  coilbox: 1;
  type: "theme";
  mode: "light" | "dark";
  colors: Record<string, string>;
}

/** The CSS variables a panel is told, by name. */
export const PANEL_THEME_VARIABLES = [
  "--background",
  "--foreground",
  "--card",
  "--card-foreground",
  "--popover",
  "--popover-foreground",
  "--primary",
  "--primary-foreground",
  "--secondary",
  "--secondary-foreground",
  "--muted",
  "--muted-foreground",
  "--accent",
  "--accent-foreground",
  "--destructive",
  "--destructive-foreground",
  "--border",
  "--input",
  "--ring",
] as const;

/** The theme message for the page's current colours. A variable the page does not set is left out. */
export function themeMessage(
  mode: "light" | "dark",
  read: (name: string) => string,
): PanelThemeMessage {
  const colors: Record<string, string> = {};
  for (const name of PANEL_THEME_VARIABLES) {
    const value = read(name).trim();
    if (value) colors[name] = value;
  }
  return { coilbox: 1, type: "theme", mode, colors };
}
