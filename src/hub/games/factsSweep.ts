import { plural, t } from "@lingui/core/macro";
import type {
  GameItem,
  Side,
  UnitDatasetEntry,
  UnitIconsResult,
} from "@/content/bindings";
import {
  unitsyncGameInfo,
  unitsyncScan,
  unitsyncUnitDataset,
  unitsyncUnitIcons,
} from "@/content/bindings";
import { loadBrandingCatalog, resolveBranding } from "@/content/branding";
import { isSddName, isSdpName } from "@/content/format";
import { baseGames } from "@/content/library";
import { buildTechForest } from "@/content/techForest";
import { dlRapidReleaseArchives } from "@/downloads/bindings";
import { describeError } from "@/i18n/uiError";
import type {
  HubSweepProgress,
  HubSweepReport,
  HubSweepTarget,
} from "../sweepFrame";
import {
  type DownloadCatalog,
  gameDownloads,
  loadDownloadCatalog,
} from "./downloadSources";
import {
  type GameFaction,
  type GameFacts,
  type GameFactsResult,
  type GameIconType,
  type GameUnitFacts,
  publishGameFacts,
} from "./facts";

/**
 * Reading the installed games and telling the hub what is in each one (issue
 * #1875).
 *
 * ## What gets sent, and what does not
 *
 * A packaged release, and nothing else. A game installed as a loose `.sdd`
 * folder is development content - somebody's work in progress, coilbox's own
 * scratch game, the scenario test mutator - and none of it belongs in a public
 * catalog (issue #1890). The test is `isSddName` on the primary archive, which
 * is the one the picture backfill and the seed corpus already use, and coilbox's
 * own generated folders are `.sdd` so the same test takes them out.
 *
 * A rapid pool install is a `.sdp` and needs its own test, because rapid carries
 * both. Rapid publishes a tag per commit as `<repo>:git:<sha>` alongside named
 * ones like `ba:stable`, and a package only a commit tag reaches is somebody's
 * snapshot rather than what the game is (issue #1923). The pool names an archive
 * after its md5 and `versions.gz` records the md5 each tag points at, so
 * `dlRapidReleaseArchives` answers with the released ones and anything else is
 * skipped. Reading the tag is the whole point: `ba:test` names the released
 * V15.9.8 while the build called `test-7183-001edc3` is the snapshot, so a rule
 * that matched on the word would get both backwards.
 *
 * Two other things stop a game. A game with no modinfo shortname has nothing for
 * the hub to file it under, which is the reason the picture seed skips one too.
 * A game with no version string cannot be sent at all: `release` is required and
 * a submission without one is a 400 for the whole game, so it is skipped with a
 * reason rather than sent to be refused.
 *
 * ## One install per game
 *
 * The hub holds one set of current facts per shortname, and a release names
 * which install they came from. Four installed BAR releases posted in one run
 * would leave the current facts pointing at whichever went last, and the next
 * run would move them again, so nothing would ever settle. One install per
 * shortname is sent instead, the greatest game name, so that the same library
 * chooses the same install every time. That is a stable pick rather than a claim
 * about which release is newer: a version is whatever the game's author typed,
 * and an ordering invented for it would be a guess dressed up as a rule.
 *
 * That only holds because it is choosing between releases. It used to choose
 * between a release and a snapshot, and it always chose the snapshot, since a
 * name holding `test-` beats a tagged version under a string comparison.
 *
 * ## Why it is a button and not something that happens
 *
 * A sweep mounts each game's archive set three times, once for its sides, once
 * for its unit graph and once for its map icons, which is seconds a game. Nothing about opening a settings page
 * says that is wanted now, which is the reason the map catalog sweep is a button
 * too.
 */

/** Why a game the machine has was not sent. */
export type GameSkipReason =
  /** A loose `.sdd` working folder, or one coilbox generated for itself. */
  | "development-folder"
  /** A rapid commit snapshot, which is a private build rather than a release. */
  | "snapshot-build"
  /** No modinfo shortname, so the hub has nothing to file it under. */
  | "no-shortname"
  /** No modinfo version, and the hub requires one. */
  | "no-release"
  /** Another install of the same game is being sent instead. */
  | "another-install"
  /** Its archives mounted, and no units came out. */
  | "no-units";

/** One game that was not sent, by the name unitsync reports for it. */
export interface SkippedGame {
  game: string;
  reason: GameSkipReason;
}

/** One game the hub would not take, and what it said. */
export interface FailedGame {
  game: string;
  said: string;
}

/** How far along a sweep is, for a progress line. `done` and `total` count
 *  games, and `game` is the one being read or sent. */
export type GameSweepProgress = HubSweepProgress<
  "scanning" | "reading" | "sending"
>;

/** What a sweep did, in counts rather than in words. `skipped` is the games
 *  that were never sent, and why. */
export interface GameSweepReport extends HubSweepReport<SkippedGame> {
  /** Games the machine has installed, before anything was ruled out. */
  found: number;
  /** Games whose units the hub now holds. */
  sent: number;
  /** Games the hub would not take, and what it said about each. */
  failed: FailedGame[];
  /** Units the hub refused inside an otherwise fine submission. */
  refused: GameFactsResult[];
}

/** Everything this reaches outside itself, so a test can count the calls. */
export interface GameSweepTools {
  scan: typeof unitsyncScan;
  info: typeof unitsyncGameInfo;
  dataset: typeof unitsyncUnitDataset;
  /** Each unit's map icon type and the game's icon types (issue #5636). */
  icons: typeof unitsyncUnitIcons;
  send: typeof publishGameFacts;
  releases: typeof dlRapidReleaseArchives;
  /** The branding catalog links are matched against (issue #1950), read once
   *  per sweep the way the release md5 set is. */
  branding: typeof loadBrandingCatalog;
  /** The sources the same catalog curates (issue #2954). */
  downloads: typeof loadDownloadCatalog;
}

export const liveGameSweepTools: GameSweepTools = {
  scan: unitsyncScan,
  info: unitsyncGameInfo,
  dataset: unitsyncUnitDataset,
  icons: unitsyncUnitIcons,
  send: publishGameFacts,
  releases: dlRapidReleaseArchives,
  branding: loadBrandingCatalog,
  downloads: loadDownloadCatalog,
};

export type GameSweepTarget = HubSweepTarget;

/** A game that will be sent, with the two modinfo fields already read off it. */
export interface Sendable {
  game: GameItem;
  shortname: string;
  release: string;
  /** The modinfo shortname of the game this one is a mutator of. Unset for a
   *  game with no installed parent, so nothing is sent for it. */
  baseGame?: string;
}

/**
 * Which installed games are worth sending, and why each of the others is not.
 *
 * Exported for its own test: the rules here are the whole of what keeps somebody
 * else's working folder out of a public catalog, and they are worth asserting
 * without a hub.
 */
export function gamesToSend(
  games: readonly GameItem[],
  releaseMd5s: ReadonlySet<string>,
): {
  sendable: Sendable[];
  skipped: SkippedGame[];
} {
  const skipped: SkippedGame[] = [];
  const best = new Map<string, Sendable>();
  // The same parent rule the library uses, so the hub and the games list agree.
  const bases = baseGames(games);

  for (const game of games) {
    if (isSddName(game.primaryArchive?.name)) {
      skipped.push({ game: game.name, reason: "development-folder" });
      continue;
    }
    const shortname = game.info?.shortname?.trim();
    if (!shortname) {
      skipped.push({ game: game.name, reason: "no-shortname" });
      continue;
    }
    const release = game.info?.version?.trim();
    if (!release) {
      skipped.push({ game: game.name, reason: "no-release" });
      continue;
    }

    // A rapid package is a release only when a named tag points at it. Rapid
    // publishes one tag per commit, and a package only a commit tag reaches is
    // somebody's snapshot rather than what the game is. Reading the tag is the
    // point: `ba:test` names the released V15.9.8 while the build called
    // `test-7183-001edc3` is the snapshot.
    const archive = game.primaryArchive?.name ?? "";
    if (
      isSdpName(archive) &&
      !releaseMd5s.has(archive.slice(0, -4).toLowerCase())
    ) {
      skipped.push({ game: game.name, reason: "snapshot-build" });
      continue;
    }

    // One install per shortname. The choice is on the archive name so that a
    // library that has not changed makes the same choice every run, which is
    // what stops the hub's current facts moving between two installs for ever.
    const key = shortname.toLowerCase();
    // The hub refuses a game that names itself as its base, so a parent that
    // shares the mutator's shortname is left off.
    const base = bases.get(game.name)?.info?.shortname?.trim();
    const baseGame = base && base.toLowerCase() !== key ? base : undefined;
    const entry: Sendable = {
      game,
      shortname,
      release,
      ...(baseGame ? { baseGame } : {}),
    };
    const held = best.get(key);
    if (!held) {
      best.set(key, entry);
    } else if (game.name > held.game.name) {
      best.set(key, entry);
      skipped.push({ game: held.game.name, reason: "another-install" });
    } else {
      skipped.push({ game: game.name, reason: "another-install" });
    }
  }

  return { sendable: [...best.values()], skipped };
}

/**
 * The key the hub joins a unit to its faction on.
 *
 * One expression, called from both the places that need it, because a unit's
 * `factionKey` and the `factions[].key` it points at have to agree character for
 * character or the hub's join finds nothing. Two of these that happen to agree
 * today would drift apart the first time either changed.
 */
function keyOf(side: Side): string {
  return side.name.trim().toLowerCase();
}

/**
 * The sides that are factions: a name to call one and a start unit to reach its
 * units from. A side missing either contributes nothing, which is what
 * `UnitPicker` asks of a side too.
 */
function rootedSides(sides: readonly Side[]): (Side & { startUnit: string })[] {
  return sides.filter(
    (side): side is Side & { startUnit: string } =>
      !!side.startUnit?.trim() && !!side.name?.trim(),
  );
}

/**
 * The factions this game has, in the order its modinfo lists them (issue #1878).
 *
 * The name is the modinfo spelling with nothing done to it but a trim, because
 * it is what the game calls the faction and the hub prints it as it arrives.
 * Two sides whose names lowercase to one key are one faction, keeping the first
 * spelling: sending the key twice would be the same row written twice.
 *
 * Exported for its own test.
 */
export function gameFactions(sides: readonly Side[]): GameFaction[] {
  const factions = new Map<string, GameFaction>();
  for (const side of rootedSides(sides)) {
    const key = keyOf(side);
    if (!factions.has(key)) factions.set(key, { key, name: side.name.trim() });
  }
  return [...factions.values()];
}

/**
 * Which faction reaches each unit, by the key the hub joins on.
 *
 * The forest is built over the whole dataset from every side's start unit at
 * once, which is what `UnitPicker` does, so a unit two factions can build is
 * attributed to whichever side comes first rather than appearing twice.
 *
 * Exported for its own test.
 */
export function factionKeys(
  units: readonly UnitDatasetEntry[],
  sides: readonly Side[],
): Map<string, string> {
  const rooted = rootedSides(sides);
  const forest = buildTechForest(
    [...units],
    rooted.map((side) => side.startUnit),
  );

  // Which side each root belongs to. The forest keeps the first side to claim a
  // start unit and drops the rest, so this does the same, and two sides sharing
  // a commander agree on one key rather than disagreeing about it.
  const sideOfRoot = new Map<string, string>();
  for (const side of rooted) {
    const root = side.startUnit.toLowerCase();
    if (!sideOfRoot.has(root)) sideOfRoot.set(root, keyOf(side));
  }

  const keys = new Map<string, string>();
  for (const unit of units) {
    const id = unit.name.toLowerCase();
    const key = sideOfRoot.get(forest.factionOf.get(id) ?? "");
    if (key) keys.set(id, key);
  }
  return keys;
}

/** What a game says about its map icons, as the facts carry it. */
export interface GameIcons {
  iconTypes: GameIconType[];
  /** Each unit's icon type, under the unit's lowercase name. */
  unitTypes: Record<string, string>;
}

/**
 * The game's map icon types and each unit's, out of what unitsync read, or null
 * when the read cannot be trusted to be the whole game (issue #5636).
 *
 * Sending `iconTypes` replaces every icon type the hub holds for the game, so a
 * read that failed must not travel as a game with fewer of them. A read that
 * reported any error, or found no units, says nothing instead. A good read is
 * never empty: unitsync adds the engine's `default` type when a game defines
 * none, as the engine does.
 *
 * Exported for its own test.
 */
export function gameIcons(
  read: Pick<UnitIconsResult, "unitTypes" | "types" | "errors"> | null,
): GameIcons | null {
  if (!read || read.errors.length > 0) return null;
  const names = Object.keys(read.types);
  if (names.length === 0 || Object.keys(read.unitTypes).length === 0) {
    return null;
  }
  return {
    iconTypes: names.sort().map((name) => ({
      name,
      size: read.types[name]?.size ?? 1,
    })),
    unitTypes: read.unitTypes,
  };
}

/** The factions, units and start units of one game, ready to send. Exported for
 *  the picture sweep, which sends a game's facts before its faction logos (issue
 *  #4387) and its map icons (issue #5636). `icons` is null for a game whose
 *  icons were not read, and then the facts say nothing about them. */
export function factsFor(
  { game, shortname, release, baseGame }: Sendable,
  units: readonly UnitDatasetEntry[],
  sides: readonly Side[],
  brandingEntries: Awaited<ReturnType<typeof loadBrandingCatalog>>,
  downloadCatalog: DownloadCatalog,
  icons: GameIcons | null = null,
): GameFacts {
  const keys = factionKeys(units, sides);

  // A game whose sides did not read is a game with nothing to say about its
  // factions, and the field is left off rather than sent empty. Sending it empty
  // would retire the ones the hub holds, which is what a game that really did
  // lose all of its factions looks like, and no read failure should be able to
  // claim that.
  const factions = gameFactions(sides);

  // What the game calls itself and what it says about itself, off its own
  // modinfo (issue #1950). `info.name` and never `game.name`: the latter falls
  // back to the archive filename, which carries a build number.
  const name = game.info?.name?.trim();
  const description = game.info?.description?.trim();

  // Starting links, matched out of coilbox's own branding catalog rather than
  // read from the archive: the game says nothing about a url in its modinfo.
  // Coverage is thin, so this is a starting value rather than a claim, which
  // is why the hub only ever fills it into a gap.
  const branding = resolveBranding(brandingEntries, game);
  const links = branding?.links;
  // A mutator's name can match its parent's entry, and fetching the parent
  // would not get the mutator.
  const downloads = baseGame
    ? []
    : gameDownloads(branding?.id, downloadCatalog);

  return {
    shortname,
    release,
    ...(name ? { name } : {}),
    ...(description ? { description } : {}),
    ...(links && links.length > 0 ? { links } : {}),
    ...(downloads.length > 0 ? { downloads } : {}),
    ...(baseGame ? { baseGame } : {}),
    startUnits: sides
      .map((side) => side.startUnit?.trim())
      .filter((start): start is string => !!start),
    ...(factions.length > 0 ? { factions } : {}),
    ...(icons ? { iconTypes: icons.iconTypes } : {}),
    units: units.map((unit): GameUnitFacts => {
      const key = keys.get(unit.name.toLowerCase());
      const iconType = icons?.unitTypes[unit.name.toLowerCase()];
      // The name a player reads, falling back to the name the game knows the
      // unit by. A unitdef that declares no `name`, or declares it as a space,
      // still has to print as something in a list, and `armcom` is the truest
      // thing coilbox can say about a unit whose author never wrote "Arm
      // Commander". Trimmed before it is judged, the way the game's own name
      // and description above are: an untrimmed test reads a space as a name,
      // which is how Journeywar's two blank unitdefs used to cost the game all
      // 314 of its units.
      const fullName = unit.fullName?.trim() || unit.name;
      return {
        name: unit.name,
        fullName,
        ...(key ? { factionKey: key } : {}),
        buildOptions: unit.buildOptions ?? [],
        // Passed through as the worker read them (issue #2063). A worker too
        // old to report morphs sends `[]`, the same shape as one that read the
        // unitdef and found no edges out.
        morphTargets: unit.morphTargets ?? [],
        // Passed through as the worker read them (issue #1876). Nothing here
        // decides which stats a unit has: the shim that reads the unitdef does,
        // and the hub renders whatever arrives. A worker too old to report any
        // sends `{}`, which is a unit page with no table rather than a refusal.
        stats: unit.stats ?? {},
        ...(iconType ? { iconType } : {}),
      };
    }),
  };
}

const nothing: GameSweepReport = {
  found: 0,
  sent: 0,
  skipped: [],
  failed: [],
  refused: [],
  errors: [],
};

/**
 * Read the installed games and tell the hub what is in each one.
 *
 * `onProgress` is called as each phase moves, in games. A game the hub will not
 * take is recorded and the sweep carries on: one game says nothing about the
 * next, and a run that stopped at the first refusal would never reach the rest
 * of a library. What is not caught is a failure to read the library at all,
 * which is the caller's to report.
 */
export async function sweepGameFacts(
  target: GameSweepTarget,
  onProgress: (progress: GameSweepProgress) => void = () => {},
  tools: GameSweepTools = liveGameSweepTools,
): Promise<GameSweepReport> {
  const { hubUrl, enginePath, dataDir } = target;

  onProgress({ phase: "scanning", done: 0, total: 0 });
  const { md5s } = await tools.releases({ dataDir });
  const brandingEntries = await tools.branding();
  const downloadCatalog = await tools.downloads();
  const scanned = await tools.scan({ enginePath, dataDir });
  const { sendable, skipped } = gamesToSend(
    scanned.games,
    new Set(md5s.map((m) => m.toLowerCase())),
  );
  const report: GameSweepReport = {
    ...nothing,
    found: scanned.games.length,
    skipped,
    failed: [],
    refused: [],
    errors: [...scanned.errors],
  };
  if (sendable.length === 0) return report;

  for (const [at, entry] of sendable.entries()) {
    const name = entry.game.name;
    const gameArchive = entry.game.primaryArchive.name;
    onProgress({
      phase: "reading",
      done: at,
      total: sendable.length,
      game: name,
    });

    try {
      // Three mounts: the sides root the build graph, the dataset is the graph,
      // and the icons are each unit's map icon (issue #5636). A game whose icons
      // cannot be read still sends its units, saying nothing about icons.
      const [info, dataset, icons] = await Promise.all([
        tools.info({ enginePath, dataDir, gameArchive }),
        tools.dataset({ enginePath, dataDir, gameArchive }),
        tools.icons({ enginePath, dataDir, gameArchive }).catch(() => null),
      ]);
      report.errors.push(
        ...info.errors,
        ...dataset.errors,
        ...(icons?.errors ?? []),
      );

      // A complete submission with no units in it would retire everything the
      // hub holds for this game, so a read that came back empty is a skip.
      if (dataset.units.length === 0) {
        report.skipped.push({ game: name, reason: "no-units" });
        continue;
      }

      onProgress({
        phase: "sending",
        done: at,
        total: sendable.length,
        game: name,
      });
      const results = await tools.send(
        hubUrl,
        factsFor(
          entry,
          dataset.units,
          info.sides,
          brandingEntries,
          downloadCatalog,
          gameIcons(icons),
        ),
      );
      report.sent += 1;
      report.refused.push(
        ...results.filter((result) => result.outcome === "refused"),
      );
    } catch (e) {
      report.failed.push({
        game: name,
        said: describeError(e),
      });
    }
  }

  onProgress({
    phase: "sending",
    done: sendable.length,
    total: sendable.length,
  });
  return report;
}

/**
 * What to tell somebody a sweep did, in one sentence.
 *
 * The counts a person can act on are the games the hub would not take and the
 * factions and units inside a game it would not take. Everything else is the
 * hub deciding
 * about facts it already holds, which nobody can do anything with.
 */
export function gameSweepSummary(report: GameSweepReport): string {
  if (report.found === 0) return t`Coilbox found no games to read.`;
  if (report.sent === 0 && report.failed.length === 0) {
    return t`Coilbox found no games worth sending. Only released games are sent, not the ones you are working on.`;
  }
  const sentCount = report.sent;
  const sent = plural(sentCount, {
    one: "Sent what # game says about its units.",
    other: "Sent what # games say about their units.",
  });
  if (report.failed.length > 0) {
    const failedCount = report.failed.length;
    const would = plural(failedCount, {
      one: "The hub would not take one game.",
      other: "The hub would not take # games.",
    });
    return `${sent} ${would}`;
  }
  if (report.refused.length > 0) {
    // A result names the list it came from, so a refused faction is not reported
    // as a refused unit. They are fixed in different places.
    const units = report.refused.filter((r) => r.kind === "unit").length;
    const factions = report.refused.filter((r) => r.kind === "faction").length;
    const unitsSaid = plural(units, {
      one: "# unit",
      other: "# units",
    });
    const factionsSaid = plural(factions, {
      one: "# faction",
      other: "# factions",
    });
    const refusedSentence =
      units > 0 && factions > 0
        ? t`It would not take ${unitsSaid} and ${factionsSaid}.`
        : units > 0
          ? t`It would not take ${unitsSaid}.`
          : t`It would not take ${factionsSaid}.`;
    return `${sent} ${refusedSentence}`;
  }
  return sent;
}
