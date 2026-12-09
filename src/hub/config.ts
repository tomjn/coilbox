import { useSetting } from "@picoframe/frame";
import { isProfileHidden } from "../profile/hidden";
import { getProfile, isHubEnabled } from "../profile/profile";

/**
 * The Coilbox hub base URL: three layers, the same shape as
 * `src/lobby-servers/config.ts`. A built-in default in code, a profile-supplied
 * override for a distributor running their own hub, and a user setting on top of
 * that. Kept to one address, the API paths (`/api/v1/items`, etc.) hang off it and
 * are not independently configurable.
 *
 * Consumed by the browse screen, the hub settings section and the deep-link
 * handler, all of which take the address from here rather than a literal.
 */

/** The public hub, live at this address. */
export const DEFAULT_HUB_URL = "https://hub.coilbox.org";

/** The user's hub URL override, persisted under `hub.url`. Empty means unset. */
export function useHubUrlSetting() {
  return useSetting<string>("hub.url", "");
}

/**
 * Resolve the effective hub base URL: a non-blank user setting wins, then the
 * profile's `hubUrl` override, then {@link DEFAULT_HUB_URL}. Pure, so it's
 * unit-testable without a live settings store or profile singleton.
 */
export function resolveHubUrl(userUrl: string, profileUrl?: string): string {
  const user = userUrl.trim();
  if (user) return user;
  return profileUrl?.trim() || DEFAULT_HUB_URL;
}

/**
 * Is this an address the hub setting should accept? Blank (and whitespace-only)
 * is valid, meaning unset per {@link resolveHubUrl}, so only a non-blank value
 * has to parse as an http or https URL. Used by the settings control (issue
 * #1353) to reject something that would just fail on every request with a
 * confusing error instead.
 */
export function isValidHubUrl(url: string): boolean {
  const trimmed = url.trim();
  if (trimmed === "") return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * The effective hub base URL for the running session. This is what every hub
 * consumer should call rather than hardcoding the address (the anti-pattern named
 * in issue #1351 is `DEFAULT_BRANDING_CATALOG_URL` in `src/content/branding.ts`,
 * which has no override at all).
 */
export function useHubUrl(): string {
  const [userUrl] = useHubUrlSetting();
  return resolveHubUrl(userUrl, getProfile().hubUrl);
}

/**
 * The hub this session actually trusts, or null when there isn't one. That is
 * {@link useHubUrl}, except a profile that switched the hub off (`isHubEnabled`)
 * has no configured hub at all, so a `coilbox://` link pointing at the address it
 * used to use is a stranger's link like any other.
 *
 * Callers that only need an address to fetch from want {@link useHubUrl}. This is
 * for the ones deciding how much to trust something, and it pairs with
 * {@link isHubOrigin} (issue #1367).
 */
export function useTrustedHubUrl(): string | null {
  const hubUrl = useHubUrl();
  return isHubEnabled() ? hubUrl : null;
}

/**
 * Is `url` served by `hubUrl`? Compares parsed origins - scheme, host and port -
 * never string prefixes, because a prefix test hands the hub's name to anybody who
 * can register a longer one. `https://hub.coilbox.org.evil.test/` is a
 * different host, `https://hub.coilbox.org@evil.test/` is `evil.test` with
 * the hub's name as a username, and `http://` is not `https://`. All three are a
 * different origin, so all three are false.
 *
 * A null or unparseable `hubUrl` means there is no configured hub, which trusts
 * nothing. Only http and https origins can match, so a `file:` or `data:` URL
 * (whose origin is the opaque string "null") can never pair up with another.
 */
export function isHubOrigin(
  url: string,
  hubUrl: string | null | undefined,
): boolean {
  if (!hubUrl) return false;
  try {
    const target = new URL(url);
    const hub = new URL(hubUrl);
    if (hub.protocol !== "http:" && hub.protocol !== "https:") return false;
    return target.origin === hub.origin;
  } catch {
    return false;
  }
}

/**
 * The hub's first address. Links to items were shared from it before the hub
 * moved to {@link DEFAULT_HUB_URL}, and item ids are the same on both. It now
 * answers 402, so an item has to load from the new address.
 */
export const LEGACY_HUB_ORIGIN = "https://coilbox-hub.vercel.app";

/**
 * `url` with the old Vercel address swapped for the hub's own, when `hubUrl` is
 * the default hub. A fixed alias of that one hub, matched on parsed origins like
 * {@link isHubOrigin}: a player or distribution that set its own hub address gets
 * `url` back unchanged, so the old address is never trusted there.
 *
 * Only {@link hubItemIdFromUrl} calls this. An item opens through the hub's own
 * route, which fetches from the configured hub, so nothing is ever requested from
 * the old address. Every other old link is left as it was, and {@link isHubOrigin}
 * still refuses it.
 */
function withLegacyHubOriginRewritten(url: string, hubUrl: string): string {
  try {
    const hub = new URL(hubUrl);
    if (hub.origin !== new URL(DEFAULT_HUB_URL).origin) return url;
    const target = new URL(url);
    if (target.origin !== LEGACY_HUB_ORIGIN) return url;
    return new URL(`${target.pathname}${target.search}${target.hash}`, hub)
      .href;
  } catch {
    return url;
  }
}

/**
 * Which hub item `url` is the share address of, or null when it is not one
 * (issue #1366). The website's Import button emits
 * `coilbox://import?url=<hub>/i/<id>`, and coilbox opens its own page for that
 * item rather than fetching blind, so this is how the link is recognised.
 *
 * Origin first, through {@link isHubOrigin}, so only the configured hub is read
 * this way. Then the path, which must be exactly `/i/<one segment>` or
 * `/item/<one segment>` under the configured base - a hub served under a path
 * prefix keeps that prefix, the same way `hubItemsUrl` builds its addresses.
 *
 * Both, because the two are the same item by different doors. `/i/` is the
 * container an import fetches. `/item/` is the page a person reads, which is
 * what the website's cards link to and what coilbox's own Copy link hands out,
 * so it is the address that actually gets pasted into a chat and then back into
 * coilbox.
 *
 * On the default hub, an item address on {@link LEGACY_HUB_ORIGIN} reads the
 * same way (issue #5214).
 *
 * Every other address on the hub, its home page, its gallery, its API, is not an
 * item address and gets null, which leaves the caller on the flow it would have
 * taken anyway.
 */
export function hubItemIdFromUrl(
  url: string,
  hubUrl: string | null | undefined,
): string | null {
  if (!hubUrl) return null;
  const address = withLegacyHubOriginRewritten(url, hubUrl);
  return idOnHub(address, hubUrl, ["/i/", "/item/"]);
}

/**
 * Which hub widget listing `url` is the address of, or null when it is not one
 * (issue #5552). The website's Import into Coilbox link carries
 * `<hub>/api/v1/widgets/<id>`, and `<hub>/widget/<id>` is the page a person
 * reads, so a pasted page address reads the same way.
 */
export function hubWidgetIdFromUrl(
  url: string,
  hubUrl: string | null | undefined,
): string | null {
  if (!hubUrl) return null;
  return idOnHub(url, hubUrl, ["/api/v1/widgets/", "/widget/"]);
}

/**
 * Which hub skin listing `url` is the address of, or null when it is not one
 * (issue #5805). Read the way {@link hubWidgetIdFromUrl} reads a widget's.
 */
export function hubSkinIdFromUrl(
  url: string,
  hubUrl: string | null | undefined,
): string | null {
  if (!hubUrl) return null;
  return idOnHub(url, hubUrl, ["/api/v1/skins/", "/skin/"]);
}

/** The one segment after any of `routes` under the configured hub, or null. */
function idOnHub(
  url: string,
  hubUrl: string,
  routes: readonly string[],
): string | null {
  if (!isHubOrigin(url, hubUrl)) return null;
  try {
    const target = new URL(url);
    const base = new URL(hubUrl).pathname.replace(/\/+$/, "");
    for (const route of routes) {
      const prefix = `${base}${route}`;
      if (!target.pathname.startsWith(prefix)) continue;
      const segment = target.pathname.slice(prefix.length);
      if (!segment || segment.includes("/")) return null;
      return decodeURIComponent(segment).trim() || null;
    }
    return null;
  } catch {
    return null;
  }
}

/** The query parameter that sends the Widgets page a hub listing to add. */
export const HUB_WIDGET_PARAM = "hubWidget";

/** The Widgets page, opening its Add a widget drawer on a hub listing. */
export function hubWidgetRoute(id: string): string {
  return `/library/widgets?${HUB_WIDGET_PARAM}=${encodeURIComponent(id)}`;
}

/** The query parameter that sends the Skins page a hub listing to show. */
export const HUB_SKIN_PARAM = "hubSkin";

/** The Skins page, opening its drawer on a hub listing. */
export function hubSkinRoute(id: string): string {
  return `/settings/skins?${HUB_SKIN_PARAM}=${encodeURIComponent(id)}`;
}

/**
 * The hub website's map listing filtered to one map author, for opening in a
 * browser. `/maps?author=<name>` is a real route on the hub (`app/maps/page.tsx`),
 * and it resolves the spelling to that person's author keys itself, so the name
 * as the map's own mapinfo spells it is what to hand it: somebody who signed two
 * maps differently still gets both.
 *
 * A page on the website rather than a screen in the app, because the app only
 * knows the maps this machine has and the question "what else did they make" is
 * about the ones it does not.
 */
export function hubAuthorMapsUrl(hubUrl: string, author: string): string {
  const base = hubUrl.replace(/\/+$/, "");
  return `${base}/maps?author=${encodeURIComponent(author)}`;
}

/**
 * The hub website's address for a lobby player, for opening in a browser. The
 * hub's `/players/lookup` route takes the lobby server's host and port and the
 * player's account id, and redirects to that player's page, or says it has no
 * replays of them.
 */
export function hubPlayerLookupUrl(
  hubUrl: string,
  player: { host: string; port: number; account: string },
): string {
  const base = hubUrl.replace(/\/+$/, "");
  const query = new URLSearchParams({
    host: player.host,
    port: String(player.port),
    account: player.account,
  });
  return `${base}/players/lookup?${query}`;
}

/** Where an item's page lives in the app. Here rather than in the plugin's
 * `index.tsx`, so the deep-link handler can address it without importing a
 * plugin definition to get at one string. */
export function hubItemRoute(id: string): string {
  return `/hub/${encodeURIComponent(id)}`;
}

/**
 * May a screen outside the hub offer to open {@link hubItemRoute}? (issue
 * #1487)
 *
 * Both gates the hub's own nav item applies, which `./index.tsx` takes from
 * here so the pair is written once. The route redirects home when either is
 * closed, so a link that read only `isHubEnabled` would be a button that throws
 * you out of the page you were on.
 *
 * A layout imported from the hub keeps that provenance whatever the profile
 * later says, so this is asked at the point of drawing the link rather than
 * baked into the record.
 */
export function isHubItemPageReachable(): boolean {
  return isHubEnabled() && !isProfileHidden("hub.browse");
}
