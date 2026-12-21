/**
 * The read half of the Coilbox Hub API (issue #1347), as the browse screen uses
 * it, plus the widget listing an import link names (issue #5552). All anonymous:
 * `/api/v1/items` lists and searches,
 * `/api/v1/items/{id}` adds the `container_url` an import needs,
 * `/api/v1/widgets/{id}` says where a widget's file is, and
 * `/api/v1/games` lists every game the hub holds, with its ordered download
 * sources (issue #2951). The base address always comes from `useHubUrl()`
 * (see `./config`), never from a literal here.
 *
 * Two things the hub does deliberately, which this module has to honour:
 *
 * - An unrecognised query parameter, or a `kind` the gallery does not carry, is
 *   a 400 rather than a filter quietly not applying. So only the names in
 *   {@link HubFilters} are ever sent, and a filter is dropped from the query
 *   string when it is blank rather than sent empty.
 * - Every response carries `format` and `version`, except a widget listing,
 *   which is a bare object. A shipped desktop build sits
 *   on disk for months, so those are checked before anything else is read and a
 *   newer service is named as such instead of being rendered as nonsense.
 *
 * The fetch runs in the webview rather than through the Rust `dl_fetch_text`
 * command: the hub sends `access-control-allow-origin: *`, so CORS is not in the
 * way, and this is a plain read of a JSON API rather than the trust boundary
 * that route exists for. Importing an item still goes through the deep-link
 * handler and its two confirmations.
 */

import { i18n, type MessageDescriptor } from "@lingui/core";
import { msg, select, t } from "@lingui/core/macro";
import type { SuggestedMap } from "@/content/branding";

/** Response envelopes, from `lib/api/items.ts` in tomjn/coilbox-hub. */
const ITEMS_FORMAT = "coilbox-hub-items";
const ITEM_FORMAT = "coilbox-hub-item";
/** From `lib/api/gameList.ts` in tomjn/coilbox-hub. */
const GAMES_FORMAT = "coilbox-hub-games";
/** `GET /api/v1/games/{shortname}/factions`. */
const FACTIONS_FORMAT = "coilbox-hub-factions";
/** `GET /api/v1/lobby-servers`, documented in `docs/lobby-servers.md` in tomjn/coilbox-hub. */
const LOBBY_SERVERS_FORMAT = "coilbox-hub-lobby-servers";
/** `GET /api/v1/map-packs` (issue #3143), proposed but not yet built on the hub -
 * see `./maps/mapPacks.ts` for how a missing route is handled until it exists. */
const MAP_PACKS_FORMAT = "coilbox-hub-map-packs";

/** The API version this build was written against. A higher one is refused. */
export const HUB_API_VERSION = 1;

/**
 * Kinds the gallery carries, from `GALLERY_KINDS` in tomjn/coilbox-hub.
 * Campaigns are absent on purpose: they inline images and audio as data URIs and
 * blow past the import size ceiling.
 *
 * `blueprint` was here before the hub had it, and it had to be: the hub vendors
 * coilbox's container code pinned by blob hash, so the kind exists on this side
 * first and the hub builds on it afterwards (issue #1417, and
 * tomjn/coilbox-hub#84). Until that shipped, filtering by Blueprints asked the
 * hub for a kind it did not carry and got its 400 back, worded as the hub words
 * it. `mod-project` followed the same order: the kind waited here unlisted
 * until tomjn/coilbox-hub#323 taught the hub to accept it (issue #2727).
 * `module` waited the same way, on tomjn/coilbox-hub#507 (issue #3272).
 */
export const HUB_KINDS = [
  "preset",
  "challenge",
  "setup-pack",
  "scenario",
  "blueprint",
  "mod-project",
  "module",
] as const;

export type HubKind = (typeof HUB_KINDS)[number];

/** The kind a widget listing has in the hub's list. Not a container kind, so
 * it is never published from here and has no item page. */
export const HUB_WIDGET_KIND = "widget";

/** Every kind the browse screen lists and offers a chip for. */
export const HUB_LIST_KINDS = [...HUB_KINDS, HUB_WIDGET_KIND] as const;

export type HubListKind = (typeof HUB_LIST_KINDS)[number];

/** A row as the listing hands it out. The container itself is not on it. */
export interface HubItem {
  id: string;
  kind: HubListKind;
  /** Only challenges have one: "conquest" or "warpath". */
  mode: string | null;
  title: string;
  description: string;
  game_name: string | null;
  /** The version-independent key the hub filters `game` by, e.g. "BA" or "SF".
   * Null when the hub could not derive one, which means no game filter can
   * ever reach this item (issue #2587). Never send `game_name` as a filter
   * value: it is a display string and the server matches nothing against it. */
  game_key: string | null;
  map_name: string | null;
  tags: string[];
  author_name: string;
  created_at: string;
  /** Only widgets have one: the full address of the listing's picture, or null
   * when it has none. */
  image_url?: string | null;
}

/** An item fetched on its own, which adds where its container lives. */
export interface HubItemDetail extends HubItem {
  kind: HubKind;
  container_url: string;
}

/** One page of results, plus what the server says the whole set looks like. */
export interface HubItemsPage {
  page: number;
  pageSize: number;
  total: number;
  items: HubItem[];
}

/** How the hub orders a listing. `newest` is the default and what the hub has
 * always done, so it is left off the query string rather than sent explicitly
 * - the same "blank means don't send it" rule the other filters follow. */
export type HubSort = "newest" | "title";

/**
 * Everything the API will accept. Anything else is a 400, so this list is the
 * whole of it: there is no room for a client-side filter the server has not been
 * told about.
 *
 * `kind`, `author` and `tag` take several values, sent as a repeated query
 * parameter and OR'd together by the hub (e.g. `kind=preset&kind=blueprint`).
 * `game`, `map`, `q` and `sort` take exactly one: the hub 400s on a second
 * `game` or `sort`, worded as "game takes one value, not several", so these
 * stay plain strings rather than arrays and there is no way to construct a
 * request that repeats one.
 */
export interface HubFilters {
  /** Zero or more of {@link HUB_LIST_KINDS}. Typed as `string[]` rather than
   * `HubKind[]` because an unknown kind is the server's 400 to give, not
   * something to model here. */
  kind?: string[];
  game?: string;
  map?: string;
  tag?: string[];
  author?: string[];
  q?: string;
  sort?: HubSort;
  page?: number;
}

/** Either a value or a sentence meant to be shown to the reader as-is. */
export type HubResult<T> =
  | { ok: true; value: T }
  | { ok: false; reason: string };

/** The filters that take exactly one value, in the order they go on the query
 * string. */
const TEXT_FILTERS = ["game", "map", "q"] as const;

/** The filters that take several values, sent as a repeated parameter. */
const MULTI_FILTERS = ["kind", "author", "tag"] as const;

/**
 * Join a path onto the configured base. Concatenated rather than resolved
 * against the origin, so a hub served under a path prefix works - the same thing
 * `ChallengeCodeView` does with `/publish`.
 */
function hubUrl(base: string, path: string): URL {
  return new URL(`${base.replace(/\/+$/, "")}${path}`);
}

/** Build a listing URL. Blank filters are left off entirely. */
export function hubItemsUrl(base: string, filters: HubFilters = {}): string {
  const url = hubUrl(base, "/api/v1/items");
  for (const key of TEXT_FILTERS) {
    const value = filters[key]?.trim();
    if (value) url.searchParams.set(key, value);
  }
  for (const key of MULTI_FILTERS) {
    for (const value of filters[key] ?? []) {
      const trimmed = value.trim();
      if (trimmed) url.searchParams.append(key, trimmed);
    }
  }
  // Asks for widgets beside items. The hub leaves them out for a request
  // without it, because older copies open every row as an item.
  url.searchParams.set("widgets", "1");
  if (filters.sort) url.searchParams.set("sort", filters.sort);
  if (filters.page && filters.page > 1) {
    url.searchParams.set("page", String(filters.page));
  }
  return url.toString();
}

/** Build the URL of a single item. */
export function hubItemUrl(base: string, id: string): string {
  return hubUrl(base, `/api/v1/items/${encodeURIComponent(id)}`).toString();
}

/** The `{"error": "..."}` an unhappy response carries, when it has one.
 * Exported for `./publish`, which reads the same errors off the write route. */
export function serverError(body: unknown): string | null {
  if (typeof body !== "object" || body === null) return null;
  const { error } = body as { error?: unknown };
  return typeof error === "string" && error.trim() ? error.trim() : null;
}

/**
 * A hub that is up but cannot read its database. The service sits on a free tier
 * that pauses after a week without traffic, and waking it is the most likely
 * reason a read fails, so say so rather than leaving a bare 503 to be guessed at.
 */
export function coldStart(): string {
  return t`The hub may be waking up after a quiet spell, which takes a few seconds. Try again in a moment.`;
}

/** What to say instead, once a refusal is known to be permanent. */
export function willNotAccept(): string {
  return t`The hub will not accept it as it stands, so trying again will not help.`;
}

/**
 * Whether the hub's own words describe a database refusing the row rather
 * than a database it could not reach (issue #2959).
 *
 * The hub folds every write failure that is not the rate limit into one
 * status and passes PostgreSQL's message through verbatim, so a permanent no
 * and a transient outage arrive identically: a 5xx carrying a sentence. The
 * difference is only in that sentence. A constraint violation is the
 * permanent kind, and PostgreSQL words all four of them the same way, which
 * is what this matches: a check, unique, foreign key or not-null constraint.
 *
 * Deliberately narrow. Anything this does not recognise keeps the cold start
 * advice, because the hub's genuine wake-up 503 carries a body too ("The
 * gallery could not be read just now."), so treating every explained 5xx as
 * permanent would strip that advice from the case it was written for.
 */
export function isPermanentRefusal(said: string | null): boolean {
  return said !== null && /\bviolates\b.*\bconstraint\b/i.test(said);
}

/** Turn a non-2xx response into a sentence. `missing` words a 404. */
function statusMessage(
  status: number,
  body: unknown,
  missing?: string,
): string {
  const said = serverError(body);
  if (status >= 500) {
    if (isPermanentRefusal(said)) return `${said} ${willNotAccept()}`;
    return `${said ?? t`The hub could not answer.`} ${coldStart()}`;
  }
  if (status === 404)
    return missing ?? t`The hub has no such item. It may have been taken down.`;
  return said ?? t`The hub refused that request (HTTP ${status}).`;
}

/** Check the envelope both routes share, before any field is read. */
function readEnvelope(
  body: unknown,
  format: string,
): { ok: true; body: Record<string, unknown> } | { ok: false; reason: string } {
  if (typeof body !== "object" || body === null) {
    return {
      ok: false,
      reason: t`The hub sent something coilbox could not read.`,
    };
  }
  const shape = body as Record<string, unknown>;
  if (shape.format !== format) {
    return {
      ok: false,
      reason: t`That address answered, but it is not a coilbox hub. Check the hub address in Settings.`,
    };
  }
  if (typeof shape.version !== "number" || shape.version > HUB_API_VERSION) {
    return {
      ok: false,
      reason: t`This hub is newer than this copy of coilbox understands. Update coilbox to browse it.`,
    };
  }
  return { ok: true, body: shape };
}

/** Read a listing response that already came back 2xx. */
export function readItemsBody(body: unknown): HubResult<HubItemsPage> {
  const envelope = readEnvelope(body, ITEMS_FORMAT);
  if (!envelope.ok) return { ok: false, reason: envelope.reason };
  const { items, page, page_size, total } = envelope.body;
  if (!Array.isArray(items)) {
    return {
      ok: false,
      reason: t`The hub sent a listing with no items in it.`,
    };
  }
  return {
    ok: true,
    value: {
      page: typeof page === "number" ? page : 1,
      pageSize: typeof page_size === "number" ? page_size : items.length,
      total: typeof total === "number" ? total : items.length,
      items: items as HubItem[],
    },
  };
}

/** Read a single-item response that already came back 2xx. */
export function readItemBody(body: unknown): HubResult<HubItemDetail> {
  const envelope = readEnvelope(body, ITEM_FORMAT);
  if (!envelope.ok) return { ok: false, reason: envelope.reason };
  const item = envelope.body.item as HubItemDetail | undefined;
  if (!item || typeof item.container_url !== "string") {
    return {
      ok: false,
      reason: t`The hub gave no address for that item's contents.`,
    };
  }
  return { ok: true, value: item };
}

/** GET a URL and hand its JSON to `read`, turning every failure into a sentence. */
async function getJson<T>(
  url: string,
  read: (body: unknown) => HubResult<T>,
  signal?: AbortSignal,
  missing?: string,
): Promise<HubResult<T>> {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { accept: "application/json" },
      signal,
    });
  } catch {
    // A DNS failure, no route, or a refused connection. The host is worth naming
    // because it can be overridden, and it is often not the default one.
    const host = hostOf(url);
    return {
      ok: false,
      reason: `${t`Could not reach the hub at ${host}. Check your connection.`} ${coldStart()}`,
    };
  }

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    if (response.ok) {
      return {
        ok: false,
        reason: t`The hub sent something coilbox could not read.`,
      };
    }
  }

  if (!response.ok) {
    return { ok: false, reason: statusMessage(response.status, body, missing) };
  }
  return read(body);
}

/** The host of a URL, for a message, or the URL itself if it will not parse. */
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** Fetch one page of the gallery. Never throws. */
export function fetchHubItems(
  base: string,
  filters: HubFilters,
  signal?: AbortSignal,
): Promise<HubResult<HubItemsPage>> {
  return getJson(hubItemsUrl(base, filters), readItemsBody, signal);
}

/** Fetch one item, for its `container_url`. Never throws. */
export function fetchHubItem(
  base: string,
  id: string,
  signal?: AbortSignal,
): Promise<HubResult<HubItemDetail>> {
  return getJson(hubItemUrl(base, id), readItemBody, signal);
}

/** What a widget listing says that adding the widget shows or needs. */
export interface HubWidget {
  /** Where the widget's file is. The hub keeps no copy of it. */
  sourceUrl: string;
  title: string;
  author: string;
  /** Game shortnames. */
  games: string[];
}

function readWidgetBody(body: unknown): HubResult<HubWidget> {
  const { source_url, title, author, games } = (body ?? {}) as Record<
    string,
    unknown
  >;
  if (
    typeof source_url !== "string" ||
    !source_url.trim() ||
    typeof title !== "string"
  ) {
    return {
      ok: false,
      reason: t`The hub sent something coilbox could not read.`,
    };
  }
  return {
    ok: true,
    value: {
      sourceUrl: source_url.trim(),
      title,
      author: typeof author === "string" ? author : "",
      games: Array.isArray(games)
        ? games.filter((g): g is string => typeof g === "string")
        : [],
    },
  };
}

/** Fetch one widget listing. Never throws. */
export function fetchHubWidget(
  base: string,
  id: string,
  signal?: AbortSignal,
): Promise<HubResult<HubWidget>> {
  return getJson(
    hubUrl(base, `/api/v1/widgets/${encodeURIComponent(id)}`).toString(),
    readWidgetBody,
    signal,
    t`This widget is no longer on the hub.`,
  );
}

/**
 * One way to fetch a game, as the hub's `GameDownload` holds it. `value` is a
 * rapid tag, a direct address, or an `owner/repo` GitHub path depending on
 * `kind`. `asset` (github only) is a fragment of the release archive's
 * filename to pick. `filename` (url only) is what to save the download as.
 * `sha256` (url only, on a mirror's copy of an archive) is the hash the file
 * must have: 64 lowercase hex characters, which `readGamesBody` enforces.
 * See `hubGameDownloadRequest` in `./games/download` for how these turn into
 * an actual download.
 */
export interface HubGameDownload {
  kind: "rapid" | "url" | "github";
  value: string;
  asset?: string;
  filename?: string;
  sha256?: string;
}

/**
 * A download source that is a file or a GitHub repository, which is every kind a
 * map has: the hub has no rapid tag for a map (issue #5251).
 */
export type HubFileDownload = HubGameDownload & { kind: "url" | "github" };

/**
 * A game as `GET /api/v1/games` lists it (issue #2951). `downloads` is best
 * source first - the caller is expected to try the next one when a source
 * comes up empty, never to stop at the first entry.
 *
 * `logo`/`card`/`banner` can be a root-relative path (e.g. `/assets/games/...`) rather
 * than a full address, since the hub does not know its own public origin for a
 * picture still waiting for promotion. A caller that wants to show one has to
 * resolve it against the hub host it just called.
 */
export interface HubGame {
  shortname: string;
  title: string;
  description: string | null;
  featured: boolean;
  downloads: HubGameDownload[];
  logo: string | null;
  card: string | null;
  /** Absent from a hub that predates it. */
  banner?: string | null;
  /**
   * Unit renders the hub's own games page draws on a game with no card art,
   * start units first. Empty for a game with card art or no renders. Absent
   * from a hub that predates it. Each `url` resolves like `card`.
   */
  card_renders?: HubCardRender[];
  /** The modinfo shortname of the game this is a mutator of. Absent from a hub that predates it. */
  base_game?: string | null;
  /** Every release the hub holds facts for, newest first, verbatim as each
   *  game's modinfo spelled it. Absent from a hub that predates it. */
  releases?: string[];
  /** The links the game's owner listed, in their order. Absent from a hub
   *  that predates it (tomjn/coilbox-hub#884). */
  links?: HubGameLink[];
  faction_count: number;
  unit_count: number;
  item_count: number;
}

/** One of a game's {@link HubGame.links}. */
export interface HubGameLink {
  label: string;
  url: string;
}

/** A faction as `GET /api/v1/games/{shortname}/factions` lists it. */
export interface HubFaction {
  key: string;
  name: string;
  tagline: string | null;
  description: string | null;
}

/** One unit render in a game's {@link HubGame.card_renders}. */
export interface HubCardRender {
  url: string;
  width: number;
  height: number;
  label: string | null;
}

/** Build the games listing URL. */
export function hubGamesUrl(base: string): string {
  return hubUrl(base, "/api/v1/games").toString();
}

/** Read a games-listing response that already came back 2xx. */
export function readGamesBody(body: unknown): HubResult<HubGame[]> {
  const envelope = readEnvelope(body, GAMES_FORMAT);
  if (!envelope.ok) return { ok: false, reason: envelope.reason };
  const { games } = envelope.body;
  if (!Array.isArray(games)) {
    return {
      ok: false,
      reason: t`The hub sent a games list with no games in it.`,
    };
  }
  return { ok: true, value: (games as HubGame[]).map(withCheckedHashes) };
}

export const SHA256_HEX = /^[0-9a-f]{64}$/;

/**
 * The game with every download's `sha256` kept only when it is 64 lowercase
 * hex characters. The hub sends it that way, so anything else is not a hash a
 * file could be checked against, and the download goes ahead unchecked rather
 * than failing every time on a value nothing could match.
 */
function withCheckedHashes(game: HubGame): HubGame {
  if (!Array.isArray(game.downloads)) return game;
  return {
    ...game,
    downloads: game.downloads.map((d) => {
      if (!d || typeof d !== "object" || !("sha256" in d)) return d;
      const { sha256, ...rest } = d;
      return typeof sha256 === "string" && SHA256_HEX.test(sha256) ? d : rest;
    }),
  };
}

/**
 * Fetch every game the hub holds. Never throws.
 *
 * The hub deliberately answers 503 rather than an empty list when its own
 * catalog read fails, because an empty list is a claim ("the hub holds no
 * games") the hub could not actually make. `getJson` already turns a 5xx into
 * the same cold-start sentence `fetchHubItems` gives, so that distinction
 * reaches the caller unchanged. A 503 becomes a reason to show, never an
 * empty `HubGame[]`.
 */
export function fetchHubGames(
  base: string,
  signal?: AbortSignal,
): Promise<HubResult<HubGame[]>> {
  return getJson(hubGamesUrl(base), readGamesBody, signal);
}

/** Build the URL of one game's faction list. */
export function hubGameFactionsUrl(base: string, shortname: string): string {
  return hubUrl(
    base,
    `/api/v1/games/${encodeURIComponent(shortname)}/factions`,
  ).toString();
}

/**
 * Read a faction list that already came back 2xx. An entry with no name is
 * dropped, and a tagline or description that is not text is read as none.
 */
export function readFactionsBody(body: unknown): HubResult<HubFaction[]> {
  const envelope = readEnvelope(body, FACTIONS_FORMAT);
  if (!envelope.ok) return { ok: false, reason: envelope.reason };
  const { factions } = envelope.body;
  if (!Array.isArray(factions)) {
    return {
      ok: false,
      reason: t`The hub sent a faction list with no factions in it.`,
    };
  }
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);
  return {
    ok: true,
    value: factions.flatMap((f) => {
      if (!f || typeof f !== "object") return [];
      const { key, name, tagline, description } = f as Record<string, unknown>;
      if (typeof name !== "string" || !name.trim()) return [];
      return [
        {
          key: typeof key === "string" ? key : name,
          name,
          tagline: text(tagline),
          description: text(description),
        },
      ];
    }),
  };
}

/** Fetch one game's factions with their taglines and descriptions. Never throws. */
export function fetchHubGameFactions(
  base: string,
  shortname: string,
  signal?: AbortSignal,
): Promise<HubResult<HubFaction[]>> {
  return getJson(hubGameFactionsUrl(base, shortname), readFactionsBody, signal);
}

/** How the hub says a lobby address starts TLS. Null when nobody has set it. */
export type HubLobbyTls = "none" | "stls" | "direct";

/** One place to connect to a lobby server the hub lists. */
export interface HubLobbyAddress {
  /** Lower case, with no trailing dot. */
  host: string;
  port: number;
  /**
   * `tasserver`, `tachyon` or `zerok`, or null when nobody has set it. Any other
   * word is kept as sent, so a protocol Coilbox does not speak is not mistaken
   * for one it does.
   */
  protocol: string | null;
  /** Null when nobody has set it. */
  tls: HubLobbyTls | null;
  /** The certificate is self-signed, which is `allowSelfSigned` on a server. */
  selfSigned: boolean;
}

/** A game the hub's replays show on a lobby server. */
export interface HubLobbyGame {
  name: string;
  /** Null when the hub shows no game by that name. */
  shortname: string | null;
}

/**
 * A lobby server as `GET /api/v1/lobby-servers` lists it (issues #5581 and
 * #5582). Only the fields coilbox reads are typed. `icon` is a full address on
 * the hub, which the caller still checks with `hubIconUrl` before fetching it,
 * and `page` is one the caller checks with `isHubOrigin` before opening it.
 */
export interface HubLobbyServer {
  slug: string;
  name: string;
  description: string | null;
  /** The server's page on the hub. */
  page: string | null;
  icon: string | null;
  /**
   * Where the server's maps can be downloaded: an API answering
   * `find?category=map&springname=<name>` the way springfiles does (issue
   * #6340). Null when the hub names none, or names something that is not an
   * http or https address.
   */
  mapServiceUrl: string | null;
  addresses: HubLobbyAddress[];
  games: HubLobbyGame[];
}

/**
 * A map service address as typed or sent: the trimmed text when it is an http or
 * https URL, otherwise null. Pure.
 */
export function readMapServiceUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  try {
    const { protocol } = new URL(text);
    return protocol === "http:" || protocol === "https:" ? text : null;
  } catch {
    return null;
  }
}

/** Build the lobby servers listing URL. */
export function hubLobbyServersUrl(base: string): string {
  return hubUrl(base, "/api/v1/lobby-servers").toString();
}

/**
 * Read a lobby-servers response that already came back 2xx. An entry with no
 * name or slug is dropped, and so is an address with no host or port, so one bad
 * row does not cost the rest of the list.
 */
export function readLobbyServersBody(
  body: unknown,
): HubResult<HubLobbyServer[]> {
  const envelope = readEnvelope(body, LOBBY_SERVERS_FORMAT);
  if (!envelope.ok) return { ok: false, reason: envelope.reason };
  const { servers } = envelope.body;
  if (!Array.isArray(servers)) {
    return {
      ok: false,
      reason: t`The hub sent a lobby server list with no servers in it.`,
    };
  }
  const value: HubLobbyServer[] = [];
  for (const entry of servers) {
    if (typeof entry !== "object" || entry === null) continue;
    const {
      slug,
      name,
      description,
      page,
      icon,
      map_service_url,
      addresses,
      games,
    } = entry as Record<string, unknown>;
    if (typeof slug !== "string" || typeof name !== "string") continue;
    value.push({
      slug,
      name,
      description: typeof description === "string" ? description : null,
      page: typeof page === "string" ? page : null,
      icon: typeof icon === "string" ? icon : null,
      mapServiceUrl: readMapServiceUrl(map_service_url),
      addresses: Array.isArray(addresses)
        ? addresses.flatMap((a): HubLobbyAddress[] => {
            const { host, port, protocol, tls, self_signed } = (a ??
              {}) as Record<string, unknown>;
            if (typeof host !== "string" || typeof port !== "number") return [];
            // A TLS mode Coilbox does not know is not plain, so the address is
            // dropped rather than read as one.
            if (
              tls != null &&
              tls !== "none" &&
              tls !== "stls" &&
              tls !== "direct"
            ) {
              return [];
            }
            return [
              {
                host,
                port,
                protocol: typeof protocol === "string" ? protocol : null,
                tls: tls ?? null,
                selfSigned: self_signed === true,
              },
            ];
          })
        : [],
      games: Array.isArray(games)
        ? games.flatMap((g): HubLobbyGame[] => {
            const { name: gameName, shortname } = (g ?? {}) as Record<
              string,
              unknown
            >;
            return typeof gameName === "string"
              ? [
                  {
                    name: gameName,
                    shortname: typeof shortname === "string" ? shortname : null,
                  },
                ]
              : [];
          })
        : [],
    });
  }
  return { ok: true, value };
}

/**
 * Fetch every lobby server the hub lists. Never throws. A 503 is a reason to
 * show, never an empty list, the same as {@link fetchHubGames}.
 */
export function fetchHubLobbyServers(
  base: string,
  signal?: AbortSignal,
): Promise<HubResult<HubLobbyServer[]>> {
  return getJson(hubLobbyServersUrl(base), readLobbyServersBody, signal);
}

/**
 * A named pack of maps as `GET /api/v1/map-packs` would list it (issue #3143).
 * `maps` reuses {@link SuggestedMap} unchanged - the same shape a branding
 * catalog pack uses - so a hub pack drops into `mergeMapLists` and
 * `suggestedMapToInput` with no conversion beyond dropping `featured`. See
 * `./maps/mapPacks.ts`.
 *
 * This route does not exist on the hub yet (tomjn/coilbox-hub has no concept
 * of a map pack at all: individual maps carry a moderator `featured_at`, but
 * there is no grouping of maps into a pack and no public listing route for
 * maps). `fetchHubMapPacks` is written against this shape so featured hub
 * packs work the moment the hub grows the route, the same way `blueprint` and
 * `mod-project` waited here as {@link HubKind}s before the hub carried them.
 */
export interface HubMapPack {
  id: string;
  title: string;
  blurb?: string;
  featured: boolean;
  maps: SuggestedMap[];
}

/** Build the map packs listing URL. */
export function hubMapPacksUrl(base: string): string {
  return hubUrl(base, "/api/v1/map-packs").toString();
}

/** Read a map-packs response that already came back 2xx. */
export function readMapPacksBody(body: unknown): HubResult<HubMapPack[]> {
  const envelope = readEnvelope(body, MAP_PACKS_FORMAT);
  if (!envelope.ok) return { ok: false, reason: envelope.reason };
  const { packs } = envelope.body;
  if (!Array.isArray(packs)) {
    return {
      ok: false,
      reason: t`The hub sent a map pack list with no packs in it.`,
    };
  }
  return { ok: true, value: packs as HubMapPack[] };
}

/**
 * Fetch every map pack the hub holds. Never throws.
 *
 * Until the route exists this always resolves `ok: false` (a 404, read the
 * same way any other unrecognised route would be), which `useFeaturedHubMapPacks`
 * treats as "no hub packs today" rather than an error banner - see that
 * module for why silence is the right behaviour here and not for
 * {@link fetchHubGames}.
 */
export function fetchHubMapPacks(
  base: string,
  signal?: AbortSignal,
): Promise<HubResult<HubMapPack[]>> {
  return getJson(hubMapPacksUrl(base), readMapPacksBody, signal);
}

/**
 * What a filter chip calls a kind, in the plural.
 *
 * The same words the rest of coilbox uses (issue #1795), so a chip offers a
 * thing under the name the rest of coilbox gives it, with a capital because a
 * chip is not part of a sentence. Messages of their own rather than the
 * lowercase name raised, because not every language capitalises the same way.
 */
const KIND_LABELS_PLURAL: Record<HubListKind, MessageDescriptor> = {
  preset: msg`Presets`,
  challenge: msg`Challenges`,
  "setup-pack": msg`Setup packs`,
  scenario: msg`Scenarios`,
  blueprint: msg`Blueprints`,
  "mod-project": msg`Unit tweak projects`,
  module: msg`Unit builder compound parts`,
  widget: msg`Widgets`,
};

/** What a card's badge calls one item of a kind, with a capital. */
const KIND_LABELS: Record<HubListKind, MessageDescriptor> = {
  preset: msg`Preset`,
  challenge: msg`Challenge`,
  "setup-pack": msg`Setup pack`,
  scenario: msg`Scenario`,
  blueprint: msg`Blueprint`,
  "mod-project": msg`Unit tweak project`,
  module: msg`Unit builder compound part`,
  widget: msg`Widget`,
};

export function kindLabelPlural(kind: HubListKind): string {
  const label: MessageDescriptor | undefined = KIND_LABELS_PLURAL[kind];
  return label ? i18n._(label) : opened(kind);
}

/**
 * What the hub carries, to open a sentence with: "Presets,
 * challenges, ... and widgets".
 *
 * One message, so a translator sees the whole list. The test beside this file
 * checks every kind in {@link HUB_LIST_KINDS} is in it (issue #1502): the hand written
 * version once sat above a row of filter chips that had grown a fifth kind,
 * saying the hub carried four.
 */
export function kindsPlural(): string {
  return t`Presets, challenges, setup packs, scenarios, blueprints, unit tweak projects, unit builder compound parts and widgets`;
}

/** A label to start with a capital, since a badge is not part of a sentence. */
function opened(label: string): string {
  return `${label.charAt(0).toUpperCase()}${label.slice(1)}`;
}

/**
 * What a card calls an item. A challenge's `mode` says which of the two it is,
 * which is the difference between a galactic conquest and a warpath run and
 * worth more to a reader than the word "challenge" on its own.
 *
 * The words match the rest of coilbox (issue #1520), and the hub website uses
 * the same ones.
 *
 * A listing is read without checking each row's kind, so a hub carrying a kind
 * this build has never heard of reaches here as a string with no name. Fall back
 * to the kind itself: an ugly badge beats a card that throws.
 */
export function describeItem(kind: HubListKind, mode: string | null): string {
  if (kind === "challenge" && mode) {
    const label = opened(mode);
    return select(mode, {
      conquest: "Conquest challenge",
      warpath: "Warpath challenge",
      other: `${label} challenge`,
    });
  }
  const name: MessageDescriptor | undefined = KIND_LABELS[kind];
  return name ? i18n._(name) : opened(kind);
}

/** A skin listing, as the drawer for it shows it. */
export interface HubSkin {
  /** `owner/name` on GitHub. The hub keeps none of the skin's files. */
  repo: string;
  title: string;
  description: string;
  author: string;
  /** The listing's picture, or null. */
  imageUrl: string | null;
}

function readSkinBody(body: unknown): HubResult<HubSkin> {
  const { repo, title, description, author, image_url } = (body ??
    {}) as Record<string, unknown>;
  if (typeof repo !== "string" || !repo.trim() || typeof title !== "string") {
    return {
      ok: false,
      reason: t`The hub sent something coilbox could not read.`,
    };
  }
  return {
    ok: true,
    value: {
      repo: repo.trim(),
      title,
      description: typeof description === "string" ? description : "",
      author: typeof author === "string" ? author : "",
      imageUrl: typeof image_url === "string" ? image_url : null,
    },
  };
}

/** Fetch one skin listing. Never throws. */
export function fetchHubSkin(
  base: string,
  id: string,
  signal?: AbortSignal,
): Promise<HubResult<HubSkin>> {
  return getJson(
    hubUrl(base, `/api/v1/skins/${encodeURIComponent(id)}`).toString(),
    readSkinBody,
    signal,
    t`This skin is no longer on the hub.`,
  );
}
