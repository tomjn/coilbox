import { plural, t } from "@lingui/core/macro";
import type { BundleReport } from "../content/bindings";
import { bundleProblemText } from "../content/bundle";
import type { PackFailure } from "../i18n/packs";
import { formatList } from "../lib/format";
import type { OnlyOwnMapsResolution } from "./onlyOwnMaps";
import type { GameFilter, ProfileSource } from "./profile";
import { canonicalProfileId } from "./renamedIds";
import type { StartResolution } from "./start";

export type HealthStatus = "ok" | "warn" | "error" | "unknown";

export interface HealthCheck {
  id: string;
  label: string;
  status: HealthStatus;
  /** Short human explanation / next step, rendered as prose. */
  hint?: string;
  /** Verbatim technical detail (e.g. a JSON source excerpt), rendered monospace. */
  detail?: string;
}

/**
 * One bundled or local document that failed to load, with enough to find and fix
 * it. Campaigns and scenarios both fail this way: the reader skips the file with
 * a console warning, so it simply is not there and nobody sees why.
 */
export interface LoadFailure {
  source: "bundled" | "local";
  /** The document's own `name`, or a placeholder when the JSON won't parse. */
  name: string;
  /** The parse or schema error explaining why it was rejected. */
  error: string;
}

/** One campaign that failed to load. */
export type CampaignFailure = LoadFailure;

/** One scenario that failed to load (issue #962). */
export type ScenarioFailure = LoadFailure;

/**
 * What a profile's `home` key resolved to, as the home resolvers themselves
 * report it. `null` when the profile has no `home` key, which is most of them.
 *
 * Both fields come out of the resolvers rather than from a second reading of the
 * profile, so this describes the page Coilbox drew (issue #1080).
 */
export interface HomeHealth {
  /** One line: which layout, how many zones, pinned or tracking the default. */
  summary: string;
  /** Everything the resolvers dropped or could not read, in their own words. */
  issues: string[];
}

/** The skins a distribution bundles, and what its `skin` field names. */
export interface BundledSkinsHealth {
  /** How many folders are under `.coilbox/skins/`. */
  count: number;
  /** Each one that fails its checks, and why. */
  failures: { id: string; error: string }[];
  /** The profile's `skin` as written, which is `undefined` for most. */
  named: unknown;
  /** The ids of the folders, usable or not. */
  ids: string[];
}

/** A writability probe result for one folder (from `dlPathWritable`). */
export interface WritableResult {
  writable: boolean;
  error?: string | null;
}

/** A content root reduced to what the checks need. */
export interface RootInput {
  path: string;
  portable: boolean;
  engineCount: number;
}

/** Everything the checks derive from. Assembled by `useHealthChecks`. */
export interface HealthInputs {
  /** `<app_dir>/.coilbox`, or "" when not portable. */
  portableRoot: string;
  profileSource: ProfileSource;
  profileError: string | null;
  /** Monospace source excerpt pinpointing the parse error, when locatable. */
  profileErrorSnippet: string | null;
  gameFilter: GameFilter | undefined;
  roots: RootInput[];
  /**
   * The games a unitsync scan found, by the name a `gameFilter` matches, or null
   * when no scan has answered yet: no engine to scan with, or one that failed.
   *
   * Null rather than an empty list, because "nothing is installed" and "nobody
   * looked" are different answers and the panel exists to tell them apart
   * (issue #959).
   */
  installedGames: string[] | null;
  /** The engine's reason when the scan failed, so the checks that need the
   *  games say that instead of waiting for a scan that has already answered. */
  scanError?: string | null;
  writeRootPath: string | undefined;
  campaignFailures: CampaignFailure[];
  /** Bundled and local scenarios the reader skipped, and why. */
  scenarioFailures: ScenarioFailure[];
  /** `gamesRoot` and `mapsRoot` are set only when that kind has a download
   *  folder of its own, so the default is not probed three times. */
  writable: {
    writeRoot?: WritableResult;
    gamesRoot?: WritableResult;
    mapsRoot?: WritableResult;
    dataDir?: WritableResult;
  };
  /** The profile's `hide` list (nav ids the bundler wants hidden). */
  hide: string[];
  /** Nav ids that actually opt into hiding — the set `hide` can affect. */
  hideableNavIds: string[];
  /** The profile's `hideSettings` list (settings-section ids to hide). */
  hideSettings: string[];
  /** Every settings-section id present in the app — the set `hideSettings` can affect. */
  settingsIds: string[];
  /**
   * The profile's `icon` and why it was not applied at startup, with an empty
   * `error` when it was. Null when the profile names no icon.
   */
  appIcon: { path: string; error: string } | null;
  /** Non-empty `icon` names configured on the profile's links. */
  linkIcons: string[];
  /** The curated icon names links resolve against; others fall back to a generic glyph. */
  validIconNames: string[];
  /** The resolved `home` key, or null when the profile has none. */
  home: HomeHealth | null;
  /**
   * What the profile's `start` key resolved to against the bundled campaigns
   * and scenarios.
   */
  start: StartResolution;
  /** What the profile's `onlyOwnMaps` key resolved to. */
  onlyOwnMaps: OnlyOwnMapsResolution;
  /**
   * The distribution's bundled content folder, `.coilbox/content` (issue
   * #3668), or null when there is none or it could not be read.
   */
  bundle: BundleReport | null;
  /** The skins under `.coilbox/skins/` and the `skin` field. */
  bundledSkins: BundledSkinsHealth;
  /**
   * The game and map the `start` key leads to that a unitsync scan did not
   * find, by name. Empty when both are there. Null when nothing has been
   * checked: no `start`, nothing it leads to, or no scan yet.
   */
  startMissing: string[] | null;
  /**
   * The language packs under `.coilbox/locales/`: the codes that loaded, the
   * folders that did not and why, and the profile's `defaultLocale` with
   * whether it names a language coilbox has.
   */
  languagePacks: {
    loaded: string[];
    failures: PackFailure[];
    defaultLocale?: string;
    defaultKnown: boolean;
  };
}

/** Strip the trailing `.coilbox` segment to get the app dir the package sits in. */
function appDirOf(portableRoot: string): string {
  return portableRoot.replace(/[/\\]\.coilbox\/?$/, "");
}

function countFilterMatches(
  filter: GameFilter,
  games: string[],
): { count: number; regexError?: string } {
  let re: RegExp | undefined;
  if (filter.regex) {
    try {
      re = new RegExp(filter.regex, "i");
    } catch (e) {
      return {
        count: 0,
        regexError: e instanceof Error ? e.message : String(e),
      };
    }
  }
  const names = filter.names?.map((n) => n.toLowerCase()) ?? [];
  const count = games.filter((g) => {
    const lower = g.toLowerCase();
    return names.includes(lower) || (re?.test(g) ?? false);
  }).length;
  return { count };
}

/**
 * Warn when a `hide` id matches no hideable nav item. Hiding is opt-in per nav item
 * (`isProfileHidden(id)`), so any other id — a typo, or a real-but-not-hideable item —
 * silently does nothing. Returns `null` when the profile hides nothing (no row, no
 * noise); "ok" when every id is hideable; "warn" naming each id that matches nothing.
 */
export function checkHideIds(
  hide: string[],
  hideable: string[],
): HealthCheck | null {
  if (hide.length === 0) return null;
  const unknown = hide.filter(
    (id) => !hideable.includes(canonicalProfileId(id)),
  );
  if (unknown.length === 0) {
    return {
      id: "hide",
      status: "ok",
      label: plural(hide.length, {
        one: "Hide list: # id, which matches a hideable feature",
        other: "Hide list: # ids, all match a hideable feature",
      }),
      hint: renamedHint(hide),
    };
  }
  const unmatched = unknown
    .map((id) => t`hide id ''${id}'' matches nothing`)
    .join("; ");
  const hideableIds = hideable.join(", ");
  return {
    id: "hide",
    status: "warn",
    label: plural(unknown.length, {
      one: "# hide id matches nothing",
      other: "# hide ids match nothing",
    }),
    hint: t`${unmatched}. Hideable ids: ${hideableIds}.`,
  };
}

/**
 * A note naming each id this profile writes under an old name, or nothing when
 * it writes none.
 *
 * A renamed id still works, so this is not a warning. It is the only place a
 * profile author finds out the name moved, because the check they would
 * otherwise fail is the one the rename map stops from firing.
 */
function renamedHint(ids: string[]): string | undefined {
  const renamed = ids.filter((id) => canonicalProfileId(id) !== id);
  if (renamed.length === 0) return undefined;
  const renames = renamed
    .map((id) => {
      const current = canonicalProfileId(id);
      return t`''${id}'' is now ''${current}''`;
    })
    .join("; ");
  return t`${renames}. The old names still work.`;
}

/**
 * Warn when a `hideSettings` id matches no settings section. Every section id is
 * hideable, so this only catches typos / stale ids. Same shape as {@link checkHideIds}.
 */
export function checkHideSettingsIds(
  hideSettings: string[],
  settingsIds: string[],
): HealthCheck | null {
  if (hideSettings.length === 0) return null;
  const unknown = hideSettings.filter(
    (id) => !settingsIds.includes(canonicalProfileId(id)),
  );
  if (unknown.length === 0) {
    return {
      id: "hideSettings",
      status: "ok",
      label: plural(hideSettings.length, {
        one: "Hide settings: # id, which matches a section",
        other: "Hide settings: # ids, all match a section",
      }),
      hint: renamedHint(hideSettings),
    };
  }
  const unmatched = unknown
    .map((id) => t`hideSettings id ''${id}'' matches nothing`)
    .join("; ");
  const sectionIds = settingsIds.join(", ");
  return {
    id: "hideSettings",
    status: "warn",
    label: plural(unknown.length, {
      one: "# hideSettings id matches nothing",
      other: "# hideSettings ids match nothing",
    }),
    hint: t`${unmatched}. Section ids: ${sectionIds}.`,
  };
}

/**
 * Say whether the profile's `icon` became the app's icon. A file that is missing or
 * is not a PNG leaves the Coilbox icon in place and says nothing, so this is the one
 * place the reason shows. `null` when the profile names no icon.
 */
export function checkAppIcon(
  appIcon: HealthInputs["appIcon"],
): HealthCheck | null {
  if (!appIcon) return null;
  const iconPath = appIcon.path;
  const iconError = appIcon.error;
  if (appIcon.error === "") {
    return {
      id: "appIcon",
      status: "ok",
      label: t`App icon: ${iconPath}`,
    };
  }
  return {
    id: "appIcon",
    status: "warn",
    label: t`The profile's \`icon\` was not applied`,
    hint: t`${iconError}. \`icon\` is a PNG file, by its path relative to the .coilbox folder.`,
  };
}

/**
 * Say which language packs loaded, and why any did not. A pack that fails is
 * skipped, so its language is missing from the picker with no other sign. Also
 * an error when `defaultLocale` names a language coilbox has no catalog or pack
 * for, since the player then starts in the system language. `null` when the
 * profile ships no packs and sets no `defaultLocale`.
 */
export function checkLanguagePacks(
  packs: HealthInputs["languagePacks"],
): HealthCheck | null {
  const { loaded, failures, defaultLocale, defaultKnown } = packs;
  if (loaded.length === 0 && failures.length === 0 && !defaultLocale) {
    return null;
  }
  const loadedList = loaded.join(", ");
  if (defaultLocale && !defaultKnown) {
    return {
      id: "languagePacks",
      status: "error",
      label: t`\`defaultLocale\` names a language coilbox does not have`,
      hint: t`"${defaultLocale}" is neither a bundled language nor a pack under .coilbox/locales/, so players start in the system language.`,
    };
  }
  if (failures.length > 0) {
    const failureCount = failures.length;
    return {
      id: "languagePacks",
      status: "warn",
      label: plural(failureCount, {
        one: "# language pack was not used",
        other: "# language packs were not used",
      }),
      hint: t`Fix the files in .coilbox/locales/<code>/. A pack is pack.json and the messages.json that lingui compile --namespace json writes.`,
      detail: failures.map((f) => `${f.dir}: ${f.error}`).join("\n"),
    };
  }
  return {
    id: "languagePacks",
    status: "ok",
    label: loaded.length
      ? t`Language packs loaded: ${loadedList}`
      : t`No language packs`,
  };
}

/**
 * Warn when a link's `icon` isn't a curated name. An unknown icon silently falls back
 * to a generic glyph, so a typo looks like it worked. Compared case-insensitively, to
 * match how `resolveLinkIcon` looks the name up. `null` when no link sets an icon.
 */
export function checkLinkIcons(
  icons: string[],
  valid: string[],
): HealthCheck | null {
  if (icons.length === 0) return null;
  const validLower = valid.map((n) => n.toLowerCase());
  const unknown = icons.filter((n) => !validLower.includes(n.toLowerCase()));
  if (unknown.length === 0) {
    return {
      id: "linkIcons",
      status: "ok",
      label: plural(icons.length, {
        one: "Link icons: # set, and it is recognised",
        other: "Link icons: # set, all recognised",
      }),
    };
  }
  const unrecognised = unknown
    .map((n) => t`link icon ''${n}'' is unknown — falls back to a generic icon`)
    .join("; ");
  return {
    id: "linkIcons",
    status: "warn",
    label: plural(unknown.length, {
      one: "# link icon unknown",
      other: "# link icons unknown",
    }),
    hint: t`${unrecognised}.`,
  };
}

/**
 * Report what a profile's `home` key actually did (issue #1080).
 *
 * The zone list is the one part of a profile with no readout at all: a dropped
 * entry, a repeated zone and a markup file that is not there each warn on the
 * webview console, which a release build does not expose. So this is the only
 * place the author of a shipped distribution can find out.
 *
 * It reports rather than validates. Everything named here was already decided by
 * the resolvers while they built the page, and passed in verbatim, so the row
 * cannot describe a page the app did not draw.
 *
 * `null` when the profile has no `home` key, in the shape of {@link checkHideIds}:
 * most distributions have none, and a panel that starts talking at them about a
 * key they never wrote is worse than no panel.
 */
export function checkHome(home: HomeHealth | null): HealthCheck | null {
  if (!home) return null;
  const homeSummary = home.summary;
  if (home.issues.length === 0) {
    return { id: "home", status: "ok", label: t`Home page — ${homeSummary}` };
  }
  return {
    id: "home",
    status: "warn",
    label: plural(home.issues.length, {
      one: "# problem in `home`",
      other: "# problems in `home`",
    }),
    hint: t`Coilbox drew the page anyway: ${homeSummary}. Each line below is one thing it ignored or could not read.`,
    detail: home.issues.join("\n"),
  };
}

/**
 * Report what a profile's `start` key resolved to (issue #3378).
 *
 * A `start` naming a campaign, mission or scenario that is not bundled draws no
 * card on the home page, which on the author's screen looks the same as a card the
 * player has already finished. This row is where the difference shows.
 *
 * `null` when the profile has no `start` key, in the shape of {@link checkHideIds}.
 */
export function checkStart(start: StartResolution): HealthCheck | null {
  if (start.status === "none") return null;
  if (start.status === "ok") {
    const missionTitle = start.mission.title;
    const campaignTitle = start.campaign.title;
    return {
      id: "start",
      status: "ok",
      label: t`Start: ''${missionTitle}'' in campaign ''${campaignTitle}''`,
    };
  }
  if (start.status === "scenario") {
    const scenarioName = start.scenario.name;
    return {
      id: "start",
      status: "ok",
      label: t`Start: scenario ''${scenarioName}''`,
    };
  }
  const startIssue = start.issue;
  return {
    id: "start",
    status: "warn",
    label: t`\`start\` names nothing playable`,
    hint: t`The home page shows no start card: ${startIssue}.`,
  };
}

/**
 * Report the profile's `onlyOwnMaps` key (issue #3604).
 *
 * A value that is not `true` or `false` leaves the generated map styles on, which
 * looks the same on screen as a key that was never written. This row is where
 * the difference shows. `null` when the key is absent or false, in the shape of
 * {@link checkHideIds}.
 */
export function checkOnlyOwnMaps(
  onlyOwnMaps: OnlyOwnMapsResolution,
): HealthCheck | null {
  if (onlyOwnMaps.status === "none" || onlyOwnMaps.status === "off") {
    return null;
  }
  if (onlyOwnMaps.status === "on") {
    return {
      id: "onlyOwnMaps",
      status: "ok",
      label: t`Only own maps: generated map styles are hidden`,
      hint: t`A game with no hand-made map to offer keeps them, so there is always something to pick.`,
    };
  }
  const mapsIssue = onlyOwnMaps.issue;
  return {
    id: "onlyOwnMaps",
    status: "warn",
    label: t`\`onlyOwnMaps\` is not true or false`,
    hint: t`The generated map styles stay on: ${mapsIssue}.`,
  };
}

/**
 * Report the distribution's bundled content folder (issue #3668).
 *
 * Every mistake here fails quietly for the player. A map in the wrong folder is
 * simply not there, and an engine for another platform means a download the
 * distribution meant to spare them. So this row is the only place the author
 * sees it. `null` when there is no bundle, in the shape of {@link checkHideIds},
 * so a distribution without one sees no new row.
 */
export function checkBundle(bundle: BundleReport | null): HealthCheck | null {
  if (!bundle) return null;
  const forHere = bundle.engines.filter((e) => e.forThisPlatform);
  const engineVersions = forHere.map((e) => e.version).join(", ");
  const engineText =
    forHere.length > 0
      ? t`engine ${engineVersions}`
      : t`no engine for this platform`;
  const gameCount = bundle.games;
  const mapCount = bundle.maps;
  const gameText = plural(gameCount, { one: "# game", other: "# games" });
  const mapText = plural(mapCount, { one: "# map", other: "# maps" });
  const summary = t`${gameText}, ${mapText}, ${engineText}`;
  const bundlePath = bundle.path;
  const lines = bundle.problems.map(bundleProblemText);
  // No engine at all is not a mistake the Rust side reports, because a bundle
  // may carry only games and maps on purpose. It still costs the player a
  // download, so the author is told.
  if (bundle.engines.length === 0 && bundle.problems.length === 0) {
    lines.push(
      t`There is no engine in engine/, so players download one on first run. Copy engine/<platform>/<version>/ from a working install to bundle it.`,
    );
  }
  if (lines.length === 0) {
    return {
      id: "bundle",
      status: "ok",
      label: t`Bundled content: ${summary}`,
      hint: t`Read in place from ${bundlePath}. Only the engine is copied, once, into the download folder.`,
    };
  }
  const problemCount = lines.length;
  return {
    id: "bundle",
    status: "warn",
    label: plural(problemCount, {
      one: "# problem in the bundled content",
      other: "# problems in the bundled content",
    }),
    hint: t`${bundlePath} has ${summary}. Each line below is one thing to fix.`,
    detail: lines.join("\n"),
  };
}

/**
 * Report whether the game and map the `start` key leads to are installed, when
 * the distribution bundles its content (issue #3668).
 *
 * The scan reads the bundle and the player's own folders together, so a name
 * it does not find is one the bundle does not carry and this machine does not
 * have. A player would be sent to download it on their first click. `null`
 * without a bundle or a `start` that leads somewhere, where the `start` row
 * already says what there is to say.
 */
export function checkBundleStart(
  bundle: BundleReport | null,
  start: StartResolution,
  missing: string[] | null,
): HealthCheck | null {
  if (!bundle) return null;
  if (start.status !== "ok" && start.status !== "scenario") return null;
  if (missing === null) {
    return {
      id: "bundleStart",
      status: "unknown",
      label: t`Start game and map not checked against the bundle`,
      hint: t`Nothing has scanned the content folders yet. Let the scan finish, then re-run this.`,
    };
  }
  if (missing.length === 0) {
    return {
      id: "bundleStart",
      status: "ok",
      label: t`The start's game and map are installed`,
    };
  }
  const missingNames = formatList(missing, "conjunction");
  return {
    id: "bundleStart",
    status: "warn",
    label: t`\`start\` needs content the bundle does not carry`,
    hint: t`A new player is asked to download ${missingNames} before the first lesson. Copy it into .coilbox/content/games/ or .coilbox/content/maps/.`,
  };
}

/**
 * The rows for the skins under `.coilbox/skins/`: one for the folders, saying
 * why any of them fails its checks, and one for a `skin` field that names none of
 * them. No rows for a profile with neither.
 */
export function checkBundledSkins(skins: BundledSkinsHealth): HealthCheck[] {
  const { count, failures, named, ids } = skins;
  const checks: HealthCheck[] = [];
  const failureCount = failures.length;
  if (failureCount > 0) {
    checks.push({
      id: "bundledSkins",
      status: "warn",
      label: plural(failureCount, {
        one: "# bundled skin fails its checks",
        other: "# bundled skins fail their checks",
      }),
      hint: t`Coilbox will not apply it. Fix the folder under .coilbox/skins/.`,
      detail: failures.map((f) => `${f.id}: ${f.error}`).join("\n"),
    });
  } else if (count > 0) {
    checks.push({
      id: "bundledSkins",
      status: "ok",
      label: plural(count, {
        one: "# bundled skin passes its checks",
        other: "# bundled skins pass their checks",
      }),
    });
  }
  if (named === undefined) return checks;
  const name = typeof named === "string" ? named : JSON.stringify(named);
  if (typeof named !== "string" || !ids.includes(named)) {
    checks.push({
      id: "skin",
      status: "warn",
      label: t`\`skin\` names no bundled skin`,
      hint: t`There is no folder called ${name} under .coilbox/skins/, so players start with the profile's own look.`,
    });
  } else if (!failures.some((f) => f.id === named)) {
    checks.push({
      id: "skin",
      status: "ok",
      label: t`Default skin: ${name}`,
    });
  }
  return checks;
}

/**
 * The row for one kind of bundled content that can fail to load. Campaigns and
 * scenarios read the same way and fail the same way, so they say the same thing
 * about it: what did not load, where the file is, and the reader's own reason.
 *
 * `where` is written into the hint, so it names the folders in the words the
 * person who built the package would search for.
 */
function loadFailureCheck(
  id: string,
  labels: { allLoaded: string; failed: string; hint: string },
  failures: LoadFailure[],
): HealthCheck {
  if (failures.length === 0) {
    return { id, status: "ok", label: labels.allLoaded };
  }
  return {
    id,
    status: "warn",
    label: labels.failed,
    hint: labels.hint,
    detail: failures
      .map((f) => `${f.name} [${f.source}]: ${f.error}`)
      .join("\n"),
  };
}

export function deriveHealthChecks(i: HealthInputs): HealthCheck[] {
  const portable = i.portableRoot !== "";
  const portableRoot = i.portableRoot;
  const scanError = i.scanError ?? "";
  const checks: HealthCheck[] = [];

  // 1. Portable mode
  checks.push(
    portable
      ? {
          id: "portable",
          status: "ok",
          label: t`Portable mode active — ${portableRoot}`,
        }
      : {
          id: "portable",
          status: "unknown",
          label: t`Not portable (standard per-user install)`,
        },
  );

  // 2. Profile source / parse error
  const profileSource = i.profileSource;
  if (i.profileError && i.profileSource === "file") {
    checks.push({
      id: "profile",
      status: "error",
      label: t`profile.json failed to parse`,
      hint: i.profileError,
      detail: i.profileErrorSnippet ?? undefined,
    });
  } else if (i.profileError) {
    checks.push({
      id: "profile",
      status: "error",
      label: t`Profile failed to load`,
      hint: i.profileError,
    });
  } else {
    checks.push({
      id: "profile",
      status: i.profileSource === "default" ? "unknown" : "ok",
      label:
        i.profileSource === "default"
          ? t`No distribution profile loaded`
          : t`Profile loaded from ${profileSource}`,
    });
  }

  // 3. Content roots (portable coverage)
  if (i.roots.length === 0) {
    checks.push({
      id: "roots",
      status: "warn",
      label: t`No content folders configured`,
      hint: t`Add a Content Folder so Coilbox can find the game.`,
    });
  } else {
    const portableRoots = i.roots.filter((r) => r.portable).length;
    const rootCount = i.roots.length;
    const label = plural(rootCount, {
      one: `# content folder, ${portableRoots} portable`,
      other: `# content folders, ${portableRoots} portable`,
    });
    checks.push(
      portable && portableRoots === 0
        ? {
            id: "roots",
            status: "warn",
            label,
            hint: t`No content folder is portable — nothing would ship with the package. Tick Portable on the bundled folder.`,
          }
        : { id: "roots", status: "ok", label },
    );
  }

  // 4. Game filter reality check
  if (!i.gameFilter || (!i.gameFilter.regex && !i.gameFilter.names?.length)) {
    checks.push({
      id: "gameFilter",
      status: "unknown",
      label: t`No game filter set`,
    });
  } else if (i.installedGames === null) {
    checks.push({
      id: "gameFilter",
      status: "unknown",
      label: t`Game filter not checked against anything`,
      hint: i.scanError
        ? t`The games scan failed, so there is nothing to match the filter against. unitsync said: ${scanError}`
        : t`Nothing has scanned the content folders for games yet, so there is nothing to match the filter against. Install an engine, or open Content > Games and let the scan finish, then re-run this.`,
    });
  } else {
    const { count, regexError } = countFilterMatches(
      i.gameFilter,
      i.installedGames,
    );
    if (regexError) {
      checks.push({
        id: "gameFilter",
        status: "error",
        label: t`Game filter regex is invalid`,
        hint: t`Invalid regex: ${regexError}`,
      });
    } else {
      const installed = i.installedGames;
      const filterRegex = i.gameFilter.regex;
      const filterNames = i.gameFilter.names?.join(", ") ?? "";
      const filterDesc = filterRegex
        ? t`regex /${filterRegex}/i`
        : t`names [${filterNames}]`;
      const sample = installed.slice(0, 8).join(", ");
      const more = installed.length > 8 ? ", …" : "";
      const installedCount = installed.length;
      checks.push({
        id: "gameFilter",
        status: count === 0 ? "warn" : "ok",
        label: plural(count, {
          one: "Game filter matches # installed game",
          other: "Game filter matches # installed games",
        }),
        hint:
          count === 0
            ? installed.length
              ? plural(installedCount, {
                  one: `Filter (${filterDesc}) matched none of the # installed game: ${sample}${more}. Adjust it to match one of these.`,
                  other: `Filter (${filterDesc}) matched none of the # installed games: ${sample}${more}. Adjust it to match one of these.`,
                })
              : t`Filter (${filterDesc}) has nothing to match yet — no games are installed. Install the game, or check the filter.`
            : undefined,
      });
    }
  }

  // 5. Write root portable
  if (!portable) {
    checks.push({
      id: "writeRoot",
      status: "unknown",
      label: t`Download folder not checked, as this is not a portable install`,
    });
  } else if (i.writeRootPath === undefined) {
    checks.push({
      id: "writeRoot",
      status: "unknown",
      label: t`No download write root set`,
    });
  } else {
    const appDir = appDirOf(i.portableRoot);
    const writeRootPath = i.writeRootPath;
    const inside =
      i.writeRootPath === appDir ||
      i.writeRootPath.startsWith(`${appDir}/`) ||
      i.writeRootPath.startsWith(`${appDir}\\`);
    checks.push(
      inside
        ? {
            id: "writeRoot",
            status: "ok",
            label: t`Download write root is inside the package`,
          }
        : {
            id: "writeRoot",
            status: "warn",
            label: t`Download write root is outside the package`,
            hint: t`Write root "${writeRootPath}" is outside the package ("${appDir}"). Downloads and release updates would land there, not with the package. Point the write root at a folder under the package.`,
          },
    );
  }

  // 6. Bundled campaign and scenario load errors
  const campaignFailureCount = i.campaignFailures.length;
  const scenarioFailureCount = i.scenarioFailures.length;
  checks.push(
    loadFailureCheck(
      "campaigns",
      {
        allLoaded: t`All campaigns loaded`,
        failed: plural(campaignFailureCount, {
          one: "# campaign failed to load",
          other: "# campaigns failed to load",
        }),
        hint: t`Fix the JSON in .coilbox/campaigns/ (bundled) or the app data campaigns folder (local):`,
      },
      i.campaignFailures,
    ),
    loadFailureCheck(
      "scenarios",
      {
        allLoaded: t`All scenarios loaded`,
        failed: plural(scenarioFailureCount, {
          one: "# scenario failed to load",
          other: "# scenarios failed to load",
        }),
        hint: t`Fix the JSON in .coilbox/scenarios/ (bundled) or the app data scenarios folder (local):`,
      },
      i.scenarioFailures,
    ),
  );

  // 7. Playable content present
  {
    const engines = i.roots.reduce((n, r) => n + r.engineCount, 0);
    const games = i.installedGames?.length ?? 0;
    const scanRootCount = i.roots.length;
    const scanRootPaths = i.roots.map((r) => r.path).join(", ");
    const scanned = i.roots.length
      ? plural(scanRootCount, {
          one: `Scanned # content folder: ${scanRootPaths}.`,
          other: `Scanned # content folders: ${scanRootPaths}.`,
        })
      : t`No content folders are configured to scan.`;
    if (engines === 0) {
      checks.push({
        id: "content",
        status: "warn",
        label: t`No engine found`,
        hint: t`Install or bundle an engine — the game can't launch without one. ${scanned}`,
      });
    } else if (i.installedGames === null) {
      // An engine is there but no scan has answered. Counting the files in
      // `games/` instead would be the wrong answer twice over: an archive
      // unitsync refuses is not a game, and coilbox writes archives of its own.
      checks.push({
        id: "content",
        status: "unknown",
        label: i.scanError
          ? plural(engines, {
              one: "# engine found, games scan failed",
              other: "# engines found, games scan failed",
            })
          : plural(engines, {
              one: "# engine found, games not scanned yet",
              other: "# engines found, games not scanned yet",
            }),
        hint: i.scanError
          ? t`The games scan failed, so it is not known what is installed. unitsync said: ${scanError} ${scanned}`
          : t`Nothing has scanned for games yet. Open Content > Games and let the scan finish, then re-run this. ${scanned}`,
      });
    } else if (games === 0) {
      checks.push({
        id: "content",
        status: "warn",
        label: t`No games found`,
        hint: t`Bundle or download the game archive (.sdz/.sd7). ${scanned}`,
      });
    } else {
      const engineText = plural(engines, {
        one: "# engine",
        other: "# engines",
      });
      const gameText = t({
        message: plural(games, { one: "# game", other: "# games" }),
        context: "installed games",
      });
      checks.push({
        id: "content",
        status: "ok",
        label: t`${engineText}, ${gameText} found`,
      });
    }
  }

  // 8. Folders writable
  {
    const probes = [
      i.writable.writeRoot,
      i.writable.gamesRoot,
      i.writable.mapsRoot,
      i.writable.dataDir,
    ].filter((p): p is WritableResult => p !== undefined);
    if (probes.length === 0) {
      checks.push({
        id: "writable",
        status: "unknown",
        label: t`Folder writability not checked`,
      });
    } else {
      const bad = probes.find((p) => !p.writable);
      const badReason = bad?.error ?? t`not writable`;
      checks.push(
        bad
          ? {
              id: "writable",
              status: "error",
              label: t`A folder is read-only`,
              hint: t`Downloads and updates will fail — the folder is read-only (${badReason}). Move the package somewhere writable — not a mounted disk image or a protected system folder.`,
            }
          : {
              id: "writable",
              status: "ok",
              label: t`Download and data folders are writable`,
            },
      );
    }
  }

  // 9-13. Profile no-op advisories: configured values that silently do nothing.
  // Each returns null (no row) when its part of the profile is empty.
  for (const c of [
    checkHideIds(i.hide, i.hideableNavIds),
    checkHideSettingsIds(i.hideSettings, i.settingsIds),
    checkAppIcon(i.appIcon),
    checkLinkIcons(i.linkIcons, i.validIconNames),
    checkLanguagePacks(i.languagePacks),
    checkHome(i.home),
    checkStart(i.start),
    checkOnlyOwnMaps(i.onlyOwnMaps),
    checkBundle(i.bundle),
    checkBundleStart(i.bundle, i.start, i.startMissing),
  ]) {
    if (c) checks.push(c);
  }
  checks.push(...checkBundledSkins(i.bundledSkins));

  return checks;
}
