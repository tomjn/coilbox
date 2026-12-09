import type { Accent, Base, ThemeMode } from "@picoframe/frame";
import { defineCommand } from "@picoframe/plugin-sdk";
import { describeError } from "@/i18n/uiError";
import type { ConquestNames } from "../conquest/names";
import type { MapExclusion, SuggestedMapList } from "../content/branding";
import type { Feature } from "../general/features";
import type { HomeConfig } from "../home/config";
import type { GameAiConfig } from "../play/gameAi";
import {
  type FileSource,
  filePath,
  fileUrl,
  hasSourceFile,
  PROFILE_FILES,
  presentationFiles,
} from "./fileSource";
import { describeJsonError } from "./jsonError";
import { type OnboardingPlacement, onboardingPlacement } from "./onboarding";
import { readProfileFile, resolveFileRef } from "./refs";
import type { StartConfig } from "./start";

/**
 * Distribution profile: a `profile.json` a bundler drops into the portable
 * `.coilbox/` folder to reskin/narrow Coilbox at runtime — without forking or a
 * separate build. Read once at startup by the Rust `coilbox-profile` plugin (which
 * stays schema-agnostic); this module owns the schema and applies it.
 *
 * An absent file (or a non-portable install) yields an empty `{ version: 1 }`
 * profile, so vanilla Coilbox behaves exactly as before.
 */

/** Match a game by case-insensitive regex and/or exact names (mirrors branding). */
export interface GameFilter {
  regex?: string;
  names?: string[];
}

/** Declarative branded welcome screen. Trusted, bundler-authored; no JS by design. */
export interface WelcomeConfig {
  /**
   * Raw HTML rendered into the welcome page body. Either an inline fragment, or a
   * `@.coilbox/<path>.html` reference resolved to the file's contents at startup
   * (issue #274) — the file's raw HTML is the sole sanctioned exception to the
   * otherwise script-free, markdown-safe content model.
   */
  html?: string;
  /**
   * CSS injected alongside the welcome HTML. Inline, or a `@.coilbox/<path>.css`
   * file reference (resolved like {@link WelcomeConfig.html}).
   */
  css?: string;
  /**
   * A skin's welcome, the path of a panel in its folder. Only a skin sets it,
   * and a skin sets nothing else here.
   */
  panel?: string;
}

/** An external link a profile adds to the sidebar (and home launcher). */
export interface LinkConfig {
  /** Sidebar label, e.g. "Discord". */
  label: string;
  /** External URL, opened in the system browser. Must be http(s)/mailto/tel. */
  href: string;
  /** Curated lucide icon name (see docs); unknown or omitted → ExternalLink. */
  icon?: string;
  /** Display label of the sidebar group; omitted → the default "Links" group. */
  group?: string;
}

/** Startup brand splash: a centered image over a solid backdrop, fade in/out. */
export interface SplashConfig {
  /**
   * Image to show centered. Either a path relative to the portable `.coilbox/`
   * folder (read by the Rust plugin into a data URI so it works offline), or an
   * inline `data:` / `http(s):` URL used verbatim.
   */
  image: string;
  /**
   * Solid backdrop CSS colour. Defaults to the profile's {@link Profile.background}
   * (if set), else the theme background token.
   */
  background?: string;
  /** Total duration in ms (fade in + hold + fade out). Defaults to 3000. */
  duration?: number;
}

/**
 * Background music for a distribution that ships its own soundtrack.
 *
 * Coilbox bundles no audio, so with no `tracks` there is nothing to play and the
 * music controls stay hidden. A player who has tracks gets the Music group in
 * Sound settings to turn them down or off.
 */
export interface SoundConfig {
  /**
   * Paths relative to the portable `.coilbox/` folder, e.g. `sounds/theme.ogg`.
   * Streamed through the asset protocol rather than inlined, because a track is
   * minutes long and a data URI would hold all of it in memory.
   */
  tracks?: string[];
  /** Start playing on launch. Defaults to false, so music is opt-in. */
  enabled?: boolean;
  /** Starting volume for the music group, 0 to 100. Defaults to 50. */
  volume?: number;
  /** Play the list in a random order rather than as written. */
  shuffle?: boolean;
}

/** Text and/or logo image for a top-bar slot; `href` makes it a link. */
export interface ProfileLogo {
  /** Text shown when no image resolves. */
  text?: string;
  /**
   * `.coilbox`-relative path (or inline `data:`/`http(s):`) to a logo image,
   * resolved to a data URI. Wins over `text` when it resolves.
   */
  image?: string;
  /**
   * URL opened in the system browser (http(s)/mailto/tel). When set and valid,
   * the logo/text becomes a clickable link.
   */
  href?: string;
}

/**
 * App-frame chrome the profile controls (picoframe `LayoutConfig` knobs + top-bar
 * slots, exposed as JSON). Mostly locks (authoritative, not user-overridable);
 * `sidebarCollapsed` is a seed. Menu branding only shows in popover mode.
 */
export interface ProfileLayout {
  /** Hide the breadcrumb region entirely. */
  hideBreadcrumb?: boolean;
  /** Lock the top-bar back/forward buttons on (true) or off (false). */
  historyButtons?: boolean;
  /**
   * Force the sidebar into popover mode (true) or a persistent rail (false).
   * A lock — no user toggle. Omitted → persistent sidebar (the vanilla default).
   */
  popover?: boolean;
  /**
   * Start with the sidebar collapsed. A seed, not a lock: applies only until the
   * user expands/collapses it, after which their choice persists. Only meaningful
   * when the sidebar is a persistent rail (popover off).
   */
  sidebarCollapsed?: boolean;
  /**
   * Show the top-bar fullscreen button (default true). When false the button is
   * hidden and F11 is inert (but fullscreen is not forced — see `fullscreenLocked`).
   */
  fullscreenButton?: boolean;
  /** Popover menu-button branding. */
  menu?: {
    /** Accessible name + tooltip for the menu button. */
    label?: string;
    /**
     * Show the label/logo beside the icon. Defaulted to true when `label` or
     * `image` is set (the frame only renders either while this is true); set
     * false explicitly for an icon-only button with a custom tooltip.
     */
    labelVisible?: boolean;
    /** Curated lucide icon name (see docs) for the closed state. */
    icon?: string;
    /** Curated lucide icon name for the open state. */
    iconOpen?: string;
    /**
     * `.coilbox`-relative path (or inline `data:`/`http(s):`) to a logo image,
     * resolved to a data URI and shown in place of the label text. Wins over
     * `label` as the visible content; `label` stays the accessible name.
     */
    image?: string;
  };
  /** Logo/text in the left top-bar slot. */
  left?: ProfileLogo;
  /** Logo/text centered in the top bar. */
  center?: ProfileLogo;
  /** Logo/text in the right top-bar slot. */
  right?: ProfileLogo;
}

/** A lobby server the profile defines inline (no id — the app assigns a stable one). */
export interface ProfileLobbyServer {
  /** Display name; defaults to the host when omitted. */
  name?: string;
  /** Hostname, e.g. "lobby.example.org". Required. */
  host: string;
  /** TCP port. Defaults to 8200 (the TASServer convention). */
  port?: number;
  /** Connect over TLS. Defaults to false. */
  tls?: boolean;
  /**
   * How TLS starts: "stls" for uberserver's in-band upgrade, "direct" for a port
   * that is TLS from the first byte (teiserver's 8201). Defaults to "stls".
   */
  tlsStyle?: "stls" | "direct";
  /** Accept a self-signed server cert (uberserver ships one). Defaults to false. */
  allowSelfSigned?: boolean;
}

/** A channel the profile auto-joins on first connect to the official server. */
export interface ProfileChannel {
  name: string;
  /** Optional channel key/password sent with `JOIN <chan> <key>`. */
  key?: string;
}

/**
 * Lobby-server presets a distribution controls. Lets a bundler ship a single
 * "official" server (badged, non-removable, listed first), narrow which stock
 * presets appear, and seed the channels a player joins on login — without stopping
 * the player adding their own servers or removing their own logins.
 */
export interface ProfileLobby {
  /**
   * The preferred/"official" server: either a built-in id (e.g. "recoil-official")
   * to promote an existing preset, or an inline {@link ProfileLobbyServer}. Shown
   * with an "Official" badge, sorted first, and not removable (like the built-ins).
   */
  official?: string | ProfileLobbyServer;
  /**
   * Allow-list of built-in server ids to keep in the catalog. Omitted → all
   * built-ins are shown (vanilla behaviour). Present → only these appear (plus the
   * `official` server); `[]` hides every stock preset, leaving just the official one.
   * Never restricts the player's own custom servers.
   */
  presets?: string[];
  /**
   * Channels seeded into the auto-join list the first time a login connects to the
   * official server. A seed, not a lock: the player can leave them afterwards and
   * they stay gone (matching the per-user "remembered channels" list).
   */
  channels?: (string | ProfileChannel)[];
}

export interface Profile {
  version: number;
  /** Window + in-app title, e.g. "Splinter Faction - Coilbox". */
  title?: string;
  /**
   * The running app's icon in the dock or taskbar: a PNG, by its path relative to
   * the `.coilbox` folder. Applied by the Rust plugin at startup, not from here.
   */
  icon?: string;
  /** App-frame chrome (breadcrumb/history/popover/fullscreen/menu/logos). */
  layout?: ProfileLayout;
  /** Nav item ids to hide from the sidebar/launcher, e.g. ["library.games"]. */
  hide?: string[];
  /** Settings section ids to hide from the settings nav, e.g. ["uberstress"]. */
  hideSettings?: string[];
  /** Preset filter narrowing battle/game lists to one game. */
  gameFilter?: GameFilter;
  /**
   * Faction emblems, keyed by side name (case-insensitive, e.g. `arm`, `Armada`).
   * Each value is a `.coilbox`-relative path, `data:` URI, or `http(s)` URL. A hard
   * override: a distributor's faction art here wins over the game's own sidepics
   * and the branding catalog, so a white-label build fully controls faction art.
   */
  factionLogos?: Record<string, string>;
  /**
   * The picture behind "You're ready" on the setup wizard's last page, in place
   * of the home page's backdrop. A `.coilbox`-relative path, `data:` URI, or
   * `http(s)` URL. The backdrop stays when it does not load. `false` shows no
   * picture.
   */
  setupImage?: string | false;
  /** Branded landing page shown in place of the default launcher. */
  welcome?: WelcomeConfig;
  /**
   * Coilbox's own home page: which layout, what backdrop, and which zones in
   * what order (see `../home/config`). Omitted gives the stock home, so every
   * profile written before this key existed is unaffected. Ignored when
   * {@link Profile.welcome} is set, because that replaces the page wholesale.
   */
  home?: HomeConfig;
  /**
   * Where the first-run onboarding (the "Set up Coilbox" + get-started download
   * suggestion cards) sits on the branded home. The {@link welcome} is always
   * rendered and never replaced by the onboarding — this only positions the cards
   * relative to it:
   * - `"below"` (default): under the welcome.
   * - `"above"`: over the welcome.
   * - `"off"`: hidden entirely, leaving the welcome as the whole home.
   *
   * `"off"` also hides the cards on a build with no `welcome`, where they sit at the
   * top of Coilbox's own home page. `"above"` and `"below"` have nothing to position
   * against there, so both leave them where they are. An omitted/unknown value is
   * treated as `"below"`.
   */
  onboarding?: OnboardingPlacement;
  /**
   * Where a new player starts: a campaign this distribution bundles, and
   * optionally one mission in it (see `./start`). The home page's continue card
   * offers it until the player finishes that mission, or the campaign's first
   * mission when only a campaign is named. It can name a scenario bundled on its
   * own instead, offered until the player wins it. Omitted leaves the home page
   * as it is.
   */
  start?: StartConfig;
  /**
   * Offer only hand-made maps in Conquest and Warpath: the generated map
   * styles (Galaxy, Theatre, Cities, Territories) are hidden. It does for the
   * whole distribution what `onlyOwnMaps` in a game archive's
   * `coilbox/maps/index.json` does for one game, and either is enough. A game
   * with no hand-made map to offer keeps the generated styles. Omitted or
   * false leaves them on.
   */
  onlyOwnMaps?: boolean;
  /** External links added to the sidebar/launcher, e.g. a Discord invite. */
  links?: LinkConfig[];
  /** Lobby-server presets: an official server, a preset allow-list, seed channels. */
  lobby?: ProfileLobby;
  /** Brand splash shown over the whole window at startup. */
  splash?: SplashConfig;
  /**
   * The language a player who has never picked one starts in: a bundled locale
   * code, or the code of a pack under `.coilbox/locales/`. A seed, not a lock,
   * so the Language picker still changes it. Unset follows the system language.
   */
  defaultLocale?: string;
  /** Background music, off unless a distribution ships tracks to play. */
  sound?: SoundConfig;
  /**
   * Solid CSS colour painted behind everything from the first frame until the app
   * has rendered — kills the white flash a dark distribution otherwise shows while
   * it loads. Cached to localStorage so subsequent launches apply it before first
   * paint (see `main.tsx` and the boot script in `index.html`). Also the splash's
   * default backdrop, so one colour covers boot + splash.
   */
  background?: string;
  /**
   * The bundled skin, by its folder name under `.coilbox/skins/`, that a player
   * who has picked nothing starts with (see `../skins/activeSkin`).
   */
  skin?: string;
  /**
   * Whether the player may choose a skin. Defaults to true. A lock: false removes
   * the Skins settings section and refuses every way of adding a skin, and
   * {@link Profile.skin} still applies (see `../skins/offer`).
   */
  skinPicker?: boolean;
  /** picoframe CSS variable overrides, e.g. { "--primary": "24 90% 50%" }. */
  theme?: Record<string, string>;
  /** Force an accent (blue, green, rose, ... or Coilbox's own phosphor) each launch. */
  accent?: Accent | (string & {});
  /** Force a base (the neutral tint: zinc, slate, stone, ... or phosphor) each launch. */
  base?: Base | (string & {});
  /** Force the colour scheme each launch: "light" | "dark" | "system". */
  mode?: ThemeMode;
  /**
   * A stylesheet for Coilbox's own page, by its path in the skin's folder. Only
   * an active skin's is applied (see `../skins/activeSkin`).
   */
  css?: string;
  /** A panel drawn behind the whole app. Only a skin sets it. */
  backdrop?: { panel: string };
  /**
   * Seed the initial fullscreen state. A default, not a force: it applies only
   * until the user toggles fullscreen (F11 / top-bar button / setting), after
   * which their persisted choice wins on every subsequent launch.
   */
  fullscreen?: boolean;
  /**
   * Kiosk lock: force fullscreen every launch and remove the ways out — the
   * top-bar button and General-settings toggle are hidden and F11 is inert.
   * Overrides both {@link fullscreen} and any stored user choice while set.
   */
  fullscreenLocked?: boolean;
  /**
   * Show a Quit button in the sidebar footer. An intentional escape hatch for
   * fullscreen/kiosk builds where a player may have no other obvious way out, so
   * it is deliberately not suppressed by {@link fullscreenLocked}. Independent of
   * the `data-coilbox-action="quit"` welcome-HTML marker (see `BrandedWelcome`).
   */
  quit?: boolean;
  /**
   * Seed every feature toggle (the making and developer tools) on or off at
   * once. Kept from when there was one "Advanced mode" switch, so `true` still
   * means every tool. {@link features} overrides it per feature. Same
   * default-not-force semantics as {@link fullscreen}: a player's toggle in
   * General settings persists over the profile seed.
   */
  advanced?: boolean;
  /**
   * Seed individual feature toggles, keyed by feature (see `FEATURES` in
   * `general/features`). Each key set here overrides {@link advanced} for that
   * feature. A seed, not a force, like {@link advanced}.
   */
  features?: Partial<Record<Feature, boolean>>;
  /**
   * Whether the profile authoring tools appear in the Distribution profile settings
   * section: "Reload profile" (re-reads this file and re-applies it without an app
   * restart) and, when no profile is loaded yet, "Create profile.json". Defaults to
   * true, so authoring a profile needs no opt-in. Set false in a shipped build so a
   * player can't reload or replace the distribution's branding by accident. A lock,
   * not a seed, for the same reason as {@link Profile.updater}.
   */
  authoring?: boolean;
  /**
   * Whether Coilbox checks for new releases of itself. Defaults to true. Set false
   * in a build whose Coilbox binary the distributor ships and updates themselves:
   * no launch check runs, so no "Update available" pill or toast appears, and the
   * Updates settings section drops its check/install controls. Independent of
   * {@link Profile.release}, so the game archive a distribution delivers keeps
   * updating either way.
   */
  updater?: boolean;
  /**
   * Whether the Coilbox hub is offered. Defaults to true. Set false in a
   * profile for a modded game whose distributor doesn't want a button pointing
   * players at a public gallery of other people's content.
   */
  hub?: boolean;
  /**
   * Base URL of the Coilbox hub a distributor runs themselves, in place of the
   * built-in `DEFAULT_HUB_URL`. A separate concern from {@link
   * Profile.hub}, which only turns the feature on or off. Read through
   * `useHubUrl` (see `../hub/config`), which layers a user setting on top of this.
   */
  hubUrl?: string;
  /**
   * Base URL the hub's own pictures are served from, in place of the built-in
   * `https://tomjn.github.io/coilbox-assets/`. Goes with {@link Profile.hubUrl}:
   * a distributor pointing Coilbox at their own hub is pointing it at a hub
   * whose assets are theirs too, and without this it would draw their items
   * using somebody else's pictures. Read through `assetCdnBase` (see
   * `../hub/assets/tier`).
   */
  hubAssetsUrl?: string;
  /**
   * Whether Coilbox tells the hub that an import from a hub link finished, so
   * the hub can show an import count (issue #1361). Defaults to true. The
   * request carries the item id and nothing else, so there is no per-player
   * switch for it. Set this false to switch it off for a distribution.
   */
  hubImportCounts?: boolean;
  /**
   * Whether a player may switch on sending pictures made from their local game
   * and map archives to the hub (issue #1635). Defaults to true, which only means
   * the switch is offered: the setting behind it is off until the player turns it
   * on, so a silent profile changes nothing on its own.
   *
   * Set this false in a distribution that does not want its game's assets
   * published, and the switch goes with it. {@link Profile.hub} being false
   * already covers this, since there is then no hub at all.
   */
  hubAssetUploads?: boolean;
  /**
   * The hosts a player may follow a preset pack from, in place of the built-in
   * `raw.githubusercontent.com` and `gist.githubusercontent.com`. `[]` refuses every
   * host. A lock: the Rust fetch reads this key from the file itself and applies it
   * to every redirect, so it is declared here only as part of the schema.
   */
  presetPackHosts?: string[];
  /** GitHub repo ("owner/name") whose latest release ships this game's archive. */
  release?: { repo: string };
  /**
   * Curated map packs offered for bulk download on the maps download page.
   * Same shape as the branding catalog's; a distribution can ship its own
   * (e.g. a tournament map set) alongside — or instead of — the catalog's.
   */
  mapLists?: SuggestedMapList[];
  /**
   * Extra maps kept out of warpath and galactic conquest, on top of the branding
   * catalog's own list. Additive only: a distribution can exclude more maps than
   * the catalog does, never fewer. Same shape as the catalog's `excludedMaps`.
   */
  excludedMaps?: MapExclusion[];
  /**
   * Galactic-conquest naming: star/faction name pools and lore faction presets
   * for generated galaxies. Overrides the branding catalog's per-game defaults
   * (see `../conquest/names`).
   */
  conquest?: ConquestNames;
  /**
   * This game's AI catalogue: which AIs are hardest, which is standard, which
   * must never play, which are mini-games, and which garrison a neutral
   * conquest world. Overrides the branding catalog's per-game entry field by
   * field (see `../play/gameAi`).
   */
  ai?: GameAiConfig;
}

/** Where the profile came from. "seed" is reserved for a future bundled default. */
export type ProfileSource = "file" | "seed" | "default";

interface ProfileResult {
  json: string;
  source: string;
  /** Portable root (`<app_dir>/.coilbox`), or "" when not portable. */
  root: string;
  /** Why the profile's `icon` was not applied, or "" when it was or there is none. */
  iconError: string;
}

const profileLoadCmd = defineCommand<Record<string, never>, ProfileResult>(
  "coilbox-profile",
  "profile_load",
);

const profileAssetCmd = defineCommand<{ path: string }, { dataUri: string }>(
  "coilbox-profile",
  "profile_asset",
);

/**
 * Resolve the splash `image` to a value usable as an `<img src>`, from the folder
 * of whoever supplied it (see {@link resolveProfileImage}). `null` when there's no
 * splash or the file couldn't be read, so callers skip it. Awaited during startup
 * (before first paint) so the image is ready immediately.
 */
export function resolveSplashSrc(): Promise<string | null> {
  return resolveProfileImage(loaded.splash?.image, presentationFiles());
}

/**
 * Resolve an image reference to an `<img src>` value.
 *
 * In a profile, a `data:`/`http(s):` string is used verbatim, and anything else is
 * a `.coilbox`-relative path the Rust plugin reads into a data URI. In a skin it
 * is a file in the skin's folder, served by the `coilbox://` protocol, and
 * nothing else is accepted. Returns `null` for an absent path or a failed read,
 * so callers omit the image.
 */
export async function resolveProfileImage(
  path: string | undefined,
  source: FileSource = PROFILE_FILES,
): Promise<string | null> {
  if (!path) return null;
  if (source.kind === "skin") {
    const file = filePath(source, path);
    return file !== null && (await hasSourceFile(source, file))
      ? fileUrl(source, file)
      : null;
  }
  if (/^(data:|https?:)/i.test(path)) return path;
  try {
    const { dataUri } = await profileAssetCmd({ path });
    return dataUri || null;
  } catch (e) {
    console.warn("profile: image asset load failed", e);
    return null;
  }
}

/** The welcome's html/css after `@.coilbox/...` file references are resolved to text. */
export interface ResolvedWelcome {
  html?: string;
  css?: string;
  /** A visible message when a referenced file couldn't be read (fail-loud). */
  error?: string;
}

// Populated by resolveWelcome() at startup (main.tsx awaits it before render) so
// BrandedWelcome can read the resolved html/css synchronously. Null when the profile
// has no welcome.
let resolvedWelcome: ResolvedWelcome | null = null;

/**
 * Resolve the welcome's `html`/`css`, following any `@.coilbox/<path>` file references
 * to the referenced file's contents (issue #274). Inline fragments pass through
 * unchanged, so existing profiles are untouched. A bad reference surfaces a visible
 * `error` rather than silently blanking the welcome. Idempotent; a no-op (leaves the
 * resolved welcome null) when the profile ships no welcome.
 */
export async function resolveWelcome(): Promise<void> {
  const w = loaded.welcome;
  if (!w) {
    resolvedWelcome = null;
    return;
  }
  const html = w.html
    ? await resolveFileRef(w.html, readProfileFile)
    : undefined;
  const css = w.css ? await resolveFileRef(w.css, readProfileFile) : undefined;
  resolvedWelcome = {
    html: html?.text,
    css: css?.text,
    error: html?.error ?? css?.error,
  };
}

/** The welcome after file-reference resolution (null until resolveWelcome() runs). */
export function getResolvedWelcome(): ResolvedWelcome | null {
  return resolvedWelcome;
}

const EMPTY_PROFILE: Profile = { version: 1 };

// Module singletons: populated by loadProfile() before first render (main.tsx
// awaits it), so getProfile()/getProfileSource() can be read synchronously
// anywhere afterwards — the same pattern the settings cache uses.
let loaded: Profile = EMPTY_PROFILE;
/** The distribution's own profile, before any skin is combined with it. */
let distribution: Profile = EMPTY_PROFILE;
let loadedSource: ProfileSource = "default";
let loadedRoot = "";
let loadedIconError = "";
let loadedError: string | null = null;
/** A monospace source excerpt pinpointing a parse error, when one was locatable. */
let loadedErrorSnippet: string | null = null;
let loadPromise: Promise<{ profile: Profile; source: ProfileSource }> | null =
  null;

/**
 * Load the distribution profile once per session. Fails soft: any transport or
 * parse error resolves to the empty profile so the app still starts unbranded.
 */
export function loadProfile(): Promise<{
  profile: Profile;
  source: ProfileSource;
}> {
  if (!loadPromise) {
    loadPromise = profileLoadCmd({})
      .then((res) => {
        try {
          loaded = JSON.parse(res.json) as Profile;
          distribution = loaded;
          loadedError = null;
          loadedErrorSnippet = null;
        } catch (e) {
          console.warn("profile: failed to parse profile.json", e);
          loaded = EMPTY_PROFILE;
          distribution = EMPTY_PROFILE;
          const detail = describeJsonError(res.json, e);
          loadedError = detail.message;
          loadedErrorSnippet = detail.snippet ?? null;
        }
        loadedSource = (res.source as ProfileSource) ?? "default";
        loadedRoot = res.root ?? "";
        loadedIconError = res.iconError ?? "";
        return { profile: loaded, source: loadedSource };
      })
      .catch((e) => {
        console.warn("profile: load failed", e);
        loadedError = describeError(e);
        loadedErrorSnippet = null;
        return { profile: EMPTY_PROFILE, source: "default" as ProfileSource };
      });
  }
  return loadPromise;
}

// picoframe persists the theme mode/accent/base in these localStorage keys; its
// `defaultMode`/`defaultAccent`/`defaultBase` only seed them when unset. localStorage is keyed by
// app identifier and is NOT redirected by portable mode, so a bundled build can
// inherit a player's existing vanilla-Coilbox theme. Pre-writing these keys before
// first render makes the profile's brand authoritative on every launch.
const THEME_MODE_KEY = "picoframe.theme";
const ACCENT_KEY = "picoframe.accent";
const BASE_KEY = "picoframe.base";

/**
 * Where the player's own colour scheme, accent and base wait while a distribution's brand
 * holds picoframe's keys, so an ordinary launch can hand them back (issue #1118).
 *
 * `coilbox.bootBackground` has the same shape and needs no such store, because
 * nothing but a profile ever writes it. An unbranded launch clears that key and the
 * theme's own colour returns. picoframe owns the two keys above and rewrites them
 * every time a player picks a colour in Appearance, so clearing those would throw
 * away the very choice this is protecting. Hence a copy, taken the launch a brand
 * first takes a key over, and put back the launch no profile asks for it.
 */
const THEME_BEFORE_PROFILE_KEY = "coilbox.theme.beforeProfile";

/** picoframe's stored theme, raw as `localStorage` holds it (null when unset). */
export interface StoredTheme {
  /** `picoframe.theme`. */
  mode: string | null;
  /** `picoframe.accent`. */
  accent: string | null;
  /** `picoframe.base`. */
  base: string | null;
  /** {@link THEME_BEFORE_PROFILE_KEY}, what the player had before a brand took over. */
  before: string | null;
}

/** One key a launch rewrites. A null `value` means remove the key. */
export interface ThemeWrite {
  key: string;
  value: string | null;
}

/** The put-aside values, one raw string (or an explicit null "was unset") per field. */
interface ThemeBeforeProfile {
  mode?: string | null;
  accent?: string | null;
  base?: string | null;
}

/** Read the put-aside values, treating anything unreadable as nothing put aside. */
function parseBeforeProfile(text: string | null): ThemeBeforeProfile {
  if (!text) return {};
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return {};
  }
  if (!raw || typeof raw !== "object") return {};
  const fields = raw as Record<string, unknown>;
  const out: ThemeBeforeProfile = {};
  for (const field of ["mode", "accent", "base"] as const) {
    if (!(field in fields)) continue;
    const value = fields[field];
    if (value === null || typeof value === "string") out[field] = value;
  }
  return out;
}

/**
 * Decide what a launch writes to the theme keys, given what is stored and what the
 * profile forces. Pure, so the sequence of launches is unit-testable. The storage
 * reads and writes live in {@link forceProfileTheme}.
 *
 * Per field, a profile that sets it wins, and the player's value is put aside the
 * first time that happens. Only the first time, so a second branded launch does not
 * record the first brand's colour as the player's. A profile that leaves the field
 * alone hands back whatever was put aside, and forgets it. With nothing put aside
 * and nothing forced there is no write at all, so a first ever launch keeps
 * picoframe's own default.
 */
export function planProfileTheme(
  stored: StoredTheme,
  profile: Pick<Profile, "mode" | "accent" | "base">,
): ThemeWrite[] {
  const before = parseBeforeProfile(stored.before);
  const keep: ThemeBeforeProfile = {};
  const writes: ThemeWrite[] = [];
  const fields = [
    {
      name: "mode",
      key: THEME_MODE_KEY,
      stored: stored.mode,
      force: profile.mode,
    },
    {
      name: "accent",
      key: ACCENT_KEY,
      stored: stored.accent,
      force: profile.accent,
    },
    {
      name: "base",
      key: BASE_KEY,
      stored: stored.base,
      force: profile.base,
    },
  ] as const;
  for (const field of fields) {
    if (field.force) {
      keep[field.name] =
        field.name in before ? (before[field.name] ?? null) : field.stored;
      const branded = JSON.stringify(field.force);
      if (branded !== field.stored)
        writes.push({ key: field.key, value: branded });
    } else if (field.name in before) {
      const mine = before[field.name] ?? null;
      if (mine !== field.stored) writes.push({ key: field.key, value: mine });
    }
  }
  const kept = Object.keys(keep).length ? JSON.stringify(keep) : null;
  if (kept !== stored.before)
    writes.push({ key: THEME_BEFORE_PROFILE_KEY, value: kept });
  return writes;
}

/**
 * Force the profile's colour scheme (`mode`), accent (`accent`) and/or base (`base`) by seeding
 * picoframe's persisted theme keys before render, and hand the player's own values
 * back on a launch with no profile to force them. In-session changes via Appearance
 * still apply for that session. The next launch of the same distribution puts its
 * brand back, and the next ordinary launch restores what the player had before the
 * brand ever ran. See {@link planProfileTheme} for the rules.
 */
export function forceProfileTheme(): void {
  try {
    const writes = planProfileTheme(
      {
        mode: localStorage.getItem(THEME_MODE_KEY),
        accent: localStorage.getItem(ACCENT_KEY),
        base: localStorage.getItem(BASE_KEY),
        before: localStorage.getItem(THEME_BEFORE_PROFILE_KEY),
      },
      loaded,
    );
    for (const { key, value } of writes) {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    }
  } catch {
    // localStorage unavailable (private mode / quota), so nothing is forced.
  }
}

// The boot script in index.html reads this same localStorage key synchronously
// before first paint. Keep the string in sync with that inline script.
const BOOT_BACKGROUND_KEY = "coilbox.bootBackground";

/**
 * Apply the profile's {@link Profile.background} as the document background now (so
 * the current session stops showing white as soon as this runs) and cache it so the
 * `index.html` boot script can paint it before first paint on the next launch. When
 * the profile sets no background the cache is cleared, so a later unbranded run won't
 * inherit a stale colour.
 */
export function applyBootBackground(): void {
  const bg = loaded.background;
  try {
    if (bg) {
      document.documentElement.style.background = bg;
      localStorage.setItem(BOOT_BACKGROUND_KEY, bg);
    } else {
      localStorage.removeItem(BOOT_BACKGROUND_KEY);
    }
  } catch {
    // localStorage unavailable — the in-session background above still applied.
  }
}

// picoframe's AppLayout persists the sidebar-collapsed flag here (JSON boolean).
const SIDEBAR_COLLAPSED_KEY = "picoframe.sidebar.collapsed";

/**
 * Whether to seed the sidebar-collapsed flag: only when the profile asks for it
 * AND the user has no stored value yet. Pure so it's unit-testable; `existing` is
 * the raw `localStorage` string (or `null` when unset).
 */
export function shouldSeedCollapsed(
  existing: string | null,
  layout: ProfileLayout | undefined,
): boolean {
  return layout?.sidebarCollapsed === true && existing === null;
}

/**
 * Seed picoframe's sidebar-collapsed state from `layout.sidebarCollapsed` before
 * first render. A seed, not a lock: written only when the user has no stored value
 * (see {@link shouldSeedCollapsed}), so a returning user's choice persists. No-op
 * when the profile is silent or localStorage is unavailable.
 */
export function applyProfileSidebarSeed(): void {
  try {
    if (
      shouldSeedCollapsed(
        localStorage.getItem(SIDEBAR_COLLAPSED_KEY),
        loaded.layout,
      )
    )
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, "true");
  } catch {
    // localStorage unavailable — the sidebar simply starts in its default state.
  }
}

/**
 * The profile the app runs on: the distribution's, combined with the active
 * skin at startup (see `../skins/combineProfile`). Empty until `loadProfile()`
 * resolves.
 */
export function getProfile(): Profile {
  return loaded;
}

/** The distribution's own `profile.json`, without the active skin. */
export function getDistributionProfile(): Profile {
  return distribution;
}

/**
 * Replace the profile {@link getProfile} answers with the distribution's
 * combined with the active skin. Called once at startup, before anything reads
 * the profile.
 */
export function setCombinedProfile(profile: Profile): void {
  loaded = profile;
}

/** Where the loaded profile came from. */
export function getProfileSource(): ProfileSource {
  return loadedSource;
}

/**
 * Whether Coilbox's self-updater runs (profile `updater`, default true). Read by
 * the updater provider, which skips its launch check when this is false, and by the
 * Updates settings section. A lock, not a seed: there's no user toggle, because the
 * point is that the distributor owns the binary.
 */
export function isUpdaterEnabled(): boolean {
  return loaded.updater !== false;
}

/**
 * Whether the Coilbox hub is offered (profile `hub`, default true), so a
 * distributor shipping a modded game can withhold a button pointing at a
 * public gallery of other people's content.
 */
export function isHubEnabled(): boolean {
  return loaded.hub !== false;
}

/**
 * Whether Coilbox may tell the hub that an import finished (profile
 * `hubImportCounts`, default true). The only gate there is: the request names
 * an item and nobody, so there is nothing for a player to be asked about, and a
 * distribution that turns it off gets no request at all.
 */
export function isHubImportCountEnabled(): boolean {
  return loaded.hubImportCounts !== false;
}

/**
 * Whether this distribution offers the asset-upload switch at all (profile
 * `hubAssetUploads`, default true, and only while the hub itself is on). Not
 * permission to upload: that is the player's own setting, off until they turn it
 * on. See `../hub/assetUploads`.
 */
export function isHubAssetUploadOffered(): boolean {
  return isHubEnabled() && loaded.hubAssetUploads !== false;
}

/**
 * Whether the profile authoring tools are offered (profile `authoring`, default
 * true). Read by the Distribution profile settings section, which drops its reload
 * and scaffold controls when this is false.
 */
export function isProfileAuthoringEnabled(): boolean {
  return loaded.authoring !== false;
}

/** Curated map packs this profile ships (empty when it defines none). */
export function getProfileMapLists(): SuggestedMapList[] {
  return loaded.mapLists ?? [];
}

/** Background music this profile ships, or null when it ships none. */
export function getProfileSound(): SoundConfig | null {
  const sound = loaded.sound;
  if (!sound?.tracks?.length) return null;
  return sound;
}

/** Map-exclusion rules this profile adds on top of the catalog's (empty when it
 * defines none). See `../content/mapEligibility`. */
export function getProfileMapExclusions(): MapExclusion[] {
  return loaded.excludedMaps ?? [];
}

/** The active onboarding placement for the branded home (see `onboarding`). */
export function getOnboardingPlacement(): OnboardingPlacement {
  return onboardingPlacement(loaded.onboarding);
}

/**
 * The portable root (`<app_dir>/.coilbox`) the profile was loaded from, or "" for
 * a non-portable install. Used to write an updated `profile.json` back into the
 * portable folder when a game release ships one.
 */
export function getProfileRoot(): string {
  return loadedRoot;
}

/**
 * Why the profile's `icon` was not applied at startup, or "" when it was or the
 * profile names none. Surfaced by the health panel, because the only other sign
 * of a bad icon file is the Coilbox icon still being there.
 */
export function getProfileIconError(): string {
  return loadedIconError;
}

/**
 * The error from the last profile load, or `null` when it loaded (or was absent)
 * cleanly. A non-null value with source `"file"` means a `profile.json` was found
 * but couldn't be parsed — surfaced by the health panel so the failure isn't silent.
 */
export function getProfileError(): string | null {
  return loadedError;
}

/**
 * A monospace source excerpt (with a caret under the offending character) for the
 * last parse error, or `null` when there was no error or its location couldn't be
 * recovered from the engine's message. Rendered under the health panel's parse-error
 * row so a bundler can see exactly where the JSON broke.
 */
export function getProfileErrorSnippet(): string | null {
  return loadedErrorSnippet;
}

/**
 * Compile a {@link GameFilter} into a name predicate, or `null` when there's no
 * filter (callers then apply no scoping). Names are matched case-insensitively and
 * exactly; the regex is matched case-insensitively — same semantics the branding
 * catalog uses to key its Splinter Faction entry.
 */
export function makeGameMatcher(
  f?: GameFilter,
): ((name: string) => boolean) | null {
  if (!f || (!f.regex && !f.names?.length)) return null;
  let re: RegExp | undefined;
  if (f.regex) {
    try {
      re = new RegExp(f.regex, "i");
    } catch {
      console.warn("profile: gameFilter has an invalid regex, ignored");
    }
  }
  const names = f.names?.map((n) => n.toLowerCase());
  return (name: string) => {
    if (names?.includes(name.toLowerCase())) return true;
    return re?.test(name) ?? false;
  };
}

/**
 * The active game-name predicate from the profile's `gameFilter`, or `null` when
 * none is set. Stable for the session (the profile is loaded once), so it's safe to
 * call at module or render scope without memoization concerns.
 */
export function getGameMatcher(): ((name: string) => boolean) | null {
  return makeGameMatcher(loaded.gameFilter);
}
