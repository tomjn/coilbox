import { plural, t } from "@lingui/core/macro";
import type {
  GameItem,
  Side,
  UnitDatasetEntry,
  UnitIconsResult,
} from "@/content/bindings";
import {
  unitsyncFactionLogos,
  unitsyncGameInfo,
  unitsyncScan,
  unitsyncUnitBuildpics,
  unitsyncUnitDataset,
  unitsyncUnitIcons,
  unitsyncUnitRenderKeys,
} from "@/content/bindings";
import { loadBrandingCatalog } from "@/content/branding";
import { dlRapidReleaseArchives } from "@/downloads/bindings";
import { describeError } from "@/i18n/uiError";
import {
  type DownloadCatalog,
  loadDownloadCatalog,
} from "../games/downloadSources";
import { publishGameFacts } from "../games/facts";
import {
  factsFor,
  type GameSkipReason,
  gameIcons,
  gamesToSend,
  type Sendable,
  type SkippedGame,
} from "../games/factsSweep";
import {
  createSweptAtTracker,
  type HubSweepProgress,
  type HubSweepReport,
  type HubSweepTarget,
} from "../sweepFrame";
import { hubHolds, whyNotHeld } from "../uploadOutcomes";
import {
  type BackfillTools,
  type BackfillUnit,
  backfillBlueprintUnits,
  buildpicUploads,
  liveBackfillTools,
  namePlansAsDrawn,
  pictureId,
  picturesWanted,
  renderKeysToAsk,
} from "./blueprintBackfill";
import {
  recordBackfillWrites,
  unitsAffordableNow,
  writesLeftNow,
} from "./budget";
import { sendFactionLogos } from "./factionLogos";
import { type AssetKey, assetsTheHubWants } from "./have";
import { sendIconPictures } from "./iconPictures";
import { type AssetUpload, uploadAssetsToHub } from "./upload";
import { RENDER_VERSION } from "./vocabulary";

/**
 * Filling in the pictures the hub has none of, for the games on this computer
 * (issues #1952 and #1953).
 *
 * ## Why this exists next to the lazy path
 *
 * `./blueprintBackfill.ts` is the only thing in coilbox that has ever sent a
 * picture, and it runs when somebody opens a blueprint. That is deliberately
 * lazy and stays that way: it spends a shared allowance on units somebody was
 * actually looking at.
 *
 * What it cannot do is fill a gap nobody has walked into. Evolution RTS is on the
 * hub with no pictures at all, and it will stay that way until somebody opens a
 * layout naming an Evolution RTS unit, because nothing else offers the hub
 * anything. Meanwhile the switch in Settings that permits all of this says
 * coilbox "makes pictures of the units and maps inside them, and sends those
 * pictures to the hub", and the two buttons under it both say they send no
 * pictures. So somebody who agreed to the thing the switch describes had no way
 * to do it.
 *
 * This is that way: a button, over the whole roster of every released game.
 *
 * ## Ask first, then spend
 *
 * The order is the whole of what makes pressing it twice do anything.
 *
 * The lazy path takes its allowance off the top, before it reads: a layout of
 * thirty units with four left in the hour reads four. That is right for a
 * layout, where the units are the ones on the screen and cutting early saves
 * reading models nobody asked about.
 *
 * It is wrong for a roster. Cutting first takes the first sixteen units of the
 * game every time, so the second run asks about the same sixteen, hears that the
 * hub has them, writes nothing, and stops. It would never reach the seventeenth.
 * So the survey covers the whole roster and the allowance is spent on what came
 * back missing, which means every run makes progress and a game gets covered over
 * however many goes it takes.
 *
 * The survey is not free and is not meant to be: reading a game's models is
 * seconds, and asking about Beyond All Reason's 564 units is about 13 CPU seconds
 * of digesting. It costs no upload allowance, though, which is the allowance that
 * is shared, and it is what makes the answer to "what is missing" real rather
 * than a guess.
 *
 * ## Build pics before renders (issue #1953)
 *
 * Both classes are rationed the same way, out of one hourly allowance of writes a game, and
 * that is what decides the order rather than which is cheaper to make.
 *
 * Eighty writes spent on build pics is eighty units that now have a picture on
 * the hub. The same eighty spent on renders is sixteen units with five pictures
 * each and three hundred and sixty three units still blank. For anybody reading a
 * game's unit list the first is most of a catalog and the second is a rounding
 * error, so the build pics go first and the renders get whatever is left.
 *
 * ## Whether a roster walk belongs in the client at all
 *
 * It was worth asking, because the map corpus answers the same question the
 * other way: map pictures reach the hub only through the seed export, run offline
 * by somebody who has the archives, on the grounds that the map set is bounded
 * and has no long tail.
 *
 * A game's roster is bounded in exactly that way, so a maintainer seed would
 * work. What decides it against is coverage rather than cost. A seed only ever
 * holds the games that maintainer has installed, at the versions they had, and a
 * unit's picture is keyed on the model's digest so a balance patch that changes a
 * model needs the picture made again. The client is the only thing that is
 * already sitting next to every installed game, including the ones nobody
 * maintaining a seed has heard of. So: both, eventually, and the client is the
 * one that does not need anybody to remember to run it.
 *
 * ## Faction logos (issue #4387)
 *
 * Each game's facts go to the hub first, then its faction logos. The hub makes a
 * faction's row from the facts and answers a logo for a faction it has no row
 * for with a 404, so the order is not a courtesy. Sending the facts here costs
 * one request that the hub answers `unchanged` when the Game facts button has
 * already run, and it means this button works on a machine that never pressed
 * that one.
 *
 * ## Map icons (issue #5636)
 *
 * The same facts carry each unit's map icon type and the game's list of icon
 * types, and each type's picture follows them, for the same reason: the hub
 * refuses a picture for an icon type the facts did not list. A unit gaining an
 * icon type changes its facts, so a game shared before this existed gets its
 * icon types the next time this runs, and its pictures straight after.
 *
 * ## Which games
 *
 * `gamesToSend` decides, which is the same rule the game facts sweep uses:
 * released games only, one install per shortname. A loose `.sdd` folder is
 * somebody's working copy and does not belong in a public catalog, and two
 * installs of one game would be two sets of pictures of the same units under one
 * shortname.
 *
 * ## Reported to the person who pressed it
 *
 * A refusal from a run coilbox started on its own goes quietly into the bell,
 * because #1690 ruled that a backfill nobody asked for must not interrupt
 * somebody reading a layout. That reasoning inverts here. Somebody pressing a
 * button is watching it, and a refusal they are never shown is a run that looks
 * like it worked, so this one reports as `user`.
 */

/** Why a game the machine has was not swept. The reasons are the game facts
 *  sweep's, because the rule about which games are ours to publish is one rule. */
export type PictureSkipReason = GameSkipReason;

/**
 * How far along a sweep is, for a progress line. `reading` covers the
 * survey, which is the models and the question to the hub. `filling` is the
 * drawing and the sending, which is the part that takes minutes. `done` and
 * `total` count games, and `game` is the one being read or filled.
 */
export type PictureSweepProgress = HubSweepProgress<
  "scanning" | "reading" | "filling"
>;

/** What one game's sweep came to. */
export interface GamePictures {
  /** The game as unitsync names it, which is what a person recognises. */
  game: string;
  /** The modinfo shortname, which is what the hub files the pictures under. */
  shortname: string;
  /** Units in the game's roster. */
  units: number;
  /** Units the hub was missing at least one picture of, before this run. */
  wanted: number;
  /**
   * Of the wanted units, the ones the hub now holds every picture of.
   *
   * A unit the hub refused a picture of is not here, and neither is one whose
   * build pic went and whose renders did not (issue #6721). Pressing the button
   * again still has work to do on both.
   */
  covered: number;
  /** Pictures the hub took. */
  written: number;
  /** Faction logos the hub took. Left off when there were none, and kept apart
   *  from {@link written} because the hub counts them against their own hourly
   *  allowance. */
  logos?: number;
  /** Why some factions got no logo or some map icons did not go: the game ships
   *  none for a faction, or reading or sending them failed. Left off when there
   *  was nothing to say. */
  logoNotes?: string[];
  /** Map icons the hub took (issue #5636). Left off when there were none, and
   *  kept apart from {@link written} because they are not unit pictures. */
  icons?: number;
  /** Why the run did less than the whole game, when it did. What the hub said
   *  comes before the hour running out. */
  stopped?: string;
}

/** What a sweep did. `skipped` is the games that were never looked at, and
 *  `errors` is anything the worker reported while reading. */
export interface PictureSweepReport extends HubSweepReport<SkippedGame> {
  /** Games the machine has, before anything was ruled out. */
  found: number;
  /** One entry per game the sweep looked at. */
  games: GamePictures[];
  /** Games that fell over, and what they said. */
  failed: { game: string; said: string }[];
}

/** Everything this reaches outside itself, so a test can count the calls. */
export interface PictureSweepTools {
  scan: typeof unitsyncScan;
  dataset: typeof unitsyncUnitDataset;
  /** A game's sides, which its faction keys are made from. */
  info: typeof unitsyncGameInfo;
  /** The branding catalog the game facts' links are matched against. */
  branding: typeof loadBrandingCatalog;
  /** And the download sources they carry. */
  downloads: typeof loadDownloadCatalog;
  /** Send a game's facts, which the hub needs before it takes a faction logo. */
  publishFacts: typeof publishGameFacts;
  /** Every faction logo in a game, extracted and encoded ready to offer. */
  factionLogos: typeof unitsyncFactionLogos;
  /** A game's map icon types, with each picture encoded ready to offer. */
  icons: typeof unitsyncUnitIcons;
  renderKeys: typeof unitsyncUnitRenderKeys;
  ask: typeof assetsTheHubWants;
  releases: typeof dlRapidReleaseArchives;
  /** Every build pic in a game, extracted and encoded ready to offer. */
  buildpics: typeof unitsyncUnitBuildpics;
  /** Send a set of pictures. Used directly for the build pic pass, which is a
   *  batch of ready bytes rather than anything that needs drawing. */
  upload: typeof uploadAssetsToHub;
  /** How much of the hour is left for one game, so a test can hand out its own. */
  affordable: typeof unitsAffordableNow;
  /** The same allowance in pictures rather than in units, which is what a pass
   *  sending one picture a unit counts in. */
  writesLeft: typeof writesLeftNow;
  /** What the fill itself uses. Handed down whole rather than reimplemented,
   *  because the drawing, the local render index and the upload are the lazy
   *  path's and this is the same work over a different unit list. */
  fill: typeof backfillBlueprintUnits;
  backfill: BackfillTools;
  record: typeof recordBackfillWrites;
}

export const livePictureSweepTools: PictureSweepTools = {
  scan: unitsyncScan,
  dataset: unitsyncUnitDataset,
  info: unitsyncGameInfo,
  branding: loadBrandingCatalog,
  downloads: loadDownloadCatalog,
  publishFacts: publishGameFacts,
  factionLogos: unitsyncFactionLogos,
  icons: unitsyncUnitIcons,
  renderKeys: unitsyncUnitRenderKeys,
  ask: assetsTheHubWants,
  releases: dlRapidReleaseArchives,
  buildpics: unitsyncUnitBuildpics,
  upload: uploadAssetsToHub,
  affordable: unitsAffordableNow,
  writesLeft: writesLeftNow,
  fill: backfillBlueprintUnits,
  backfill: liveBackfillTools,
  record: recordBackfillWrites,
};

export type PictureSweepTarget = HubSweepTarget & {
  /** A game's shortname, to sweep that game alone. Without it the sweep covers
   *  every released game, so somebody after one game is not left waiting on the
   *  rest. */
  only?: string;
};

/**
 * Every unit in a game's roster that a picture can be made of.
 *
 * The roster equivalent of `blueprintBackfillUnits`, and the one place that says
 * a sweep is over a whole game. A unit with no `objectname` is dropped for the
 * reason the layout path drops one: it would mint a key naming a picture nobody
 * can make. The footprints fall back to one square, which is the floor the engine
 * applies.
 *
 * Exported for its own test, since this is what makes a roster walk a roster
 * walk.
 */
export function rosterUnits(
  dataset: readonly UnitDatasetEntry[],
): BackfillUnit[] {
  const units: BackfillUnit[] = [];
  const seen = new Set<string>();
  for (const unit of dataset) {
    const name = unit.name?.toLowerCase();
    if (!name || seen.has(name) || !unit.objectName) continue;
    seen.add(name);
    units.push({
      name: unit.name,
      objectName: unit.objectName,
      footprintX: Math.max(1, Math.trunc(unit.footprintX ?? 1)),
      footprintZ: Math.max(1, Math.trunc(unit.footprintZ ?? 1)),
    });
  }
  return units;
}

/**
 * The roster with each faction's start unit moved to the front, in the order of
 * the sides, and everything else after it in roster order.
 *
 * The hour's allowance is spent in roster order, so this is what makes sure the
 * units a player meets first get their pictures before the allowance runs out.
 *
 * Exported for its own test.
 */
export function startUnitsFirst(
  units: readonly BackfillUnit[],
  sides: readonly Side[],
): BackfillUnit[] {
  const starts = sides.flatMap((side) => {
    const name = side.startUnit?.trim().toLowerCase();
    return name ? [name] : [];
  });
  const first: BackfillUnit[] = [];
  for (const name of starts) {
    const unit = units.find((one) => one.name.toLowerCase() === name);
    if (unit && !first.includes(unit)) first.push(unit);
  }
  return [...first, ...units.filter((unit) => !first.includes(unit))];
}

/**
 * The units the hub is missing at least one picture of, in the roster's order.
 *
 * One missing angle is enough to make a unit worth working on, because the run
 * asks about every angle again on the way through and draws only what is still
 * wanted. A unit whose four pictures the hub holds is not here at all, which is
 * what stops a second run doing the first run's work again.
 *
 * Exported for its own test.
 */
export function unitsWithGaps(
  units: readonly BackfillUnit[],
  missing: readonly string[],
): BackfillUnit[] {
  const wanted = new Set(missing.map((id) => id.split("\n")[0]));
  return units.filter((unit) => wanted.has(unit.name));
}

const nothing: PictureSweepReport = {
  found: 0,
  games: [],
  skipped: [],
  failed: [],
  errors: [],
};

/**
 * Fill in the pictures the hub has none of, for every released game installed.
 *
 * `onProgress` is called as each phase moves, in games. A game that falls over is
 * recorded and the sweep carries on, the way the game facts sweep does: one game
 * says nothing about the next.
 */
export async function sweepGamePictures(
  target: PictureSweepTarget,
  onProgress: (progress: PictureSweepProgress) => void = () => {},
  tools: PictureSweepTools = livePictureSweepTools,
): Promise<PictureSweepReport> {
  const { hubUrl, enginePath, dataDir, only } = target;

  onProgress({ phase: "scanning", done: 0, total: 0 });
  const { md5s } = await tools.releases({ dataDir });
  const scanned = await tools.scan({ enginePath, dataDir });
  // Filtered after the release rules rather than before, so a game picked by
  // name still has to be a release to be sent.
  const released = gamesToSend(
    scanned.games,
    new Set(md5s.map((m) => m.toLowerCase())),
  );
  const picked = only?.toLowerCase();
  const sendable = picked
    ? released.sendable.filter(
        (entry) => entry.shortname.toLowerCase() === picked,
      )
    : released.sendable;
  const skipped = picked
    ? released.skipped.filter(
        (one) =>
          scanned.games
            .find((game) => game.name === one.game)
            ?.info?.shortname?.trim()
            .toLowerCase() === picked,
      )
    : released.skipped;
  const report: PictureSweepReport = {
    ...nothing,
    found: scanned.games.length,
    games: [],
    skipped,
    failed: [],
    errors: [...scanned.errors],
  };
  if (sendable.length === 0) return report;

  const brandingEntries = await tools.branding();
  const downloadCatalog = await tools.downloads();
  for (const [at, entry] of sendable.entries()) {
    const name = entry.game.name;
    try {
      const one = await sweepOneGame(
        { hubUrl, enginePath, dataDir },
        entry,
        at,
        sendable.length,
        onProgress,
        tools,
        report.errors,
        brandingEntries,
        downloadCatalog,
      );
      report.games.push(one);
    } catch (e) {
      report.failed.push({
        game: name,
        said: describeError(e),
      });
    }
  }

  onProgress({
    phase: "filling",
    done: sendable.length,
    total: sendable.length,
  });
  // Written down whatever the sweep found, including nothing, because what it
  // answers is whether this has ever run rather than whether it sent anything.
  rememberSweptAt();
  return report;
}

/** One game, surveyed and then filled as far as the hour allows. */
async function sweepOneGame(
  target: PictureSweepTarget,
  entry: Sendable,
  at: number,
  total: number,
  onProgress: (progress: PictureSweepProgress) => void,
  tools: PictureSweepTools,
  errors: string[],
  brandingEntries: Awaited<ReturnType<typeof loadBrandingCatalog>>,
  downloadCatalog: DownloadCatalog,
): Promise<GamePictures> {
  const { hubUrl, enginePath, dataDir } = target;
  const { game, shortname } = entry;
  const archive = game.primaryArchive.name;
  const mount = { enginePath, dataDir, gameArchive: archive };

  onProgress({ phase: "reading", done: at, total, game: game.name });

  const dataset = await tools.dataset(mount);
  errors.push(...dataset.errors);

  // The sides, read once: the facts and the logos need them, and so does the
  // order the units are sent in.
  let sides: Side[] | null = null;
  let sidesFailed: string | null = null;
  if (dataset.units.length > 0) {
    try {
      const info = await tools.info(mount);
      errors.push(...info.errors);
      sides = info.sides;
    } catch (e) {
      sidesFailed = describeError(e);
    }
  }

  // The game's map icons, read with their pictures encoded for the hub (issue
  // #5636). A read that fails leaves the facts saying nothing about icons.
  let icons: UnitIconsResult | null = null;
  if (dataset.units.length > 0) {
    try {
      icons = await tools.icons({ ...mount, assets: true });
      errors.push(...icons.errors);
    } catch (e) {
      errors.push(describeError(e));
    }
  }

  // The game's facts, then its faction logos (issue #4387) and map icons.
  const logos = sidesFailed
    ? {
        written: 0,
        notes: [
          t`Coilbox could not read the factions, so no faction logos were sent. ${sidesFailed}`,
        ],
        icons: 0,
      }
    : await sendLogos(
        target,
        entry,
        dataset.units,
        sides ?? [],
        brandingEntries,
        downloadCatalog,
        tools,
        icons,
      );
  const blank: GamePictures = {
    game: game.name,
    shortname,
    units: 0,
    wanted: 0,
    covered: 0,
    written: 0,
    ...(logos.written > 0 ? { logos: logos.written } : {}),
    ...(logos.notes.length > 0 ? { logoNotes: logos.notes } : {}),
    ...(logos.icons > 0 ? { icons: logos.icons } : {}),
  };

  // Each faction's start unit first, so the hour's allowance reaches them.
  const units = startUnitsFirst(rosterUnits(dataset.units), sides ?? []);
  if (units.length === 0) return blank;

  // The build pics first, and the whole roster's worth (issue #1953). They are
  // read out of the archive rather than drawn, so eighty of them is eighty units
  // that have a picture where the same eighty writes spent on renders would be
  // sixteen units with five each.
  const pics = await sendBuildpics(target, game, shortname, units, tools);

  // Then the renders. What every picture of every unit would be called, and
  // which of them the hub has not got, in one mount however long the roster is.
  const keyed = await namePlansAsDrawn(
    shortname,
    units,
    await tools.renderKeys({
      ...mount,
      rendererVersion: RENDER_VERSION,
      units: units.map((unit) => ({
        unit: unit.name,
        object: unit.objectName,
        footprintX: unit.footprintX,
        footprintZ: unit.footprintZ,
      })),
    }),
    tools.backfill.held,
  );
  const keys = renderKeysToAsk(shortname, units, keyed);
  const missing = picturesWanted(keys, await tools.ask(hubUrl, keys));
  // A unit is wanted if any of its pictures is, which is what makes the count
  // the one somebody is really asking about: how much of this game is uncovered.
  const wanting = unitsWithGaps(units, [...missing, ...pics.wanted]);
  const covered = (held: readonly string[]): number => {
    const holds = new Set(held);
    const gaps = [...missing, ...pics.wanted].filter((id) => !holds.has(id));
    return wanting.length - unitsWithGaps(units, gaps).length;
  };
  const hourSpent = t`Coilbox has already sent this hour's pictures for ${shortname}.`;
  const picsStopped = pics.refused ?? (pics.cut ? hourSpent : undefined);
  const surveyed: GamePictures = {
    ...blank,
    units: units.length,
    wanted: wanting.length,
    written: pics.written,
    covered: covered(pics.held),
    ...(picsStopped ? { stopped: picsStopped } : {}),
  };
  const rendering = unitsWithGaps(units, missing);
  if (rendering.length === 0) return surveyed;

  // And the render fill, over what came back missing rather than over the
  // roster's first however many. Whatever the build pics left of the hour.
  const affordable = tools.affordable(shortname);
  if (affordable <= 0) {
    return { ...surveyed, stopped: pics.refused ?? hourSpent };
  }

  onProgress({ phase: "filling", done: at, total, game: game.name });
  const filled = await tools.fill(
    {
      hubUrl,
      game: shortname,
      archive,
      enginePath,
      dataDir,
      startedBy: "user",
      scope: "game",
      // Already done, a moment ago, over the whole roster rather than over this
      // narrowed list. Doing them again would be a mount and a few hundred
      // encodes to produce bytes the hub would answer `have` to.
      buildpics: false,
    },
    rendering,
    affordable,
    tools.backfill,
  );
  tools.record(shortname, filled.written);
  const stopped = pics.refused ?? filled.stopped ?? picsStopped;

  return {
    ...surveyed,
    covered: covered([...pics.held, ...filled.held]),
    written: surveyed.written + filled.written,
    ...(stopped ? { stopped } : {}),
  };
}

/**
 * Send a game's facts and then its faction logos and map icons, and say how many
 * of each the hub took (issues #4387 and #5636).
 *
 * The facts go first because the hub makes a faction's row from them and refuses
 * a logo for one it has none for, and refuses an icon picture for an icon type
 * they did not list. A faction the hub refused inside the facts is left out of
 * the logos for the same reason. The icons are sent only when the facts carried
 * the icon types, which a read with errors does not.
 *
 * Nothing here stops the unit pictures. If the facts or the logos fail, the
 * reason comes back in `notes` and the game carries on to its units, since the
 * hub does not need the logos for those. A faction the game ships no logo for
 * is a note too, because otherwise a send looks like it skipped it.
 */
async function sendLogos(
  target: PictureSweepTarget,
  entry: Sendable,
  dataset: readonly UnitDatasetEntry[],
  sides: readonly Side[],
  brandingEntries: Awaited<ReturnType<typeof loadBrandingCatalog>>,
  downloadCatalog: DownloadCatalog,
  tools: PictureSweepTools,
  icons: UnitIconsResult | null,
): Promise<{ written: number; notes: string[]; icons: number }> {
  // A game with no units is not a game the hub could hold facts for, and the
  // facts sweep skips it for the same reason.
  if (dataset.length === 0) return { written: 0, notes: [], icons: 0 };
  const { hubUrl, enginePath, dataDir } = target;
  const gameArchive = entry.game.primaryArchive.name;
  const iconFacts = gameIcons(icons);
  try {
    const facts = factsFor(
      entry,
      dataset,
      sides,
      brandingEntries,
      downloadCatalog,
      iconFacts,
    );
    const results = await tools.publishFacts(hubUrl, facts);
    const refused = new Set(
      results
        .filter((one) => one.kind === "faction" && one.outcome === "refused")
        .map((one) => one.name),
    );
    const factions = (facts.factions ?? []).filter(
      (one) => !refused.has(one.key) && !refused.has(one.name),
    );
    const pass = await sendFactionLogos(
      { hubUrl, enginePath, dataDir, gameArchive },
      entry.shortname,
      factions,
      { logos: tools.factionLogos, ask: tools.ask, upload: tools.upload },
    );
    const notes = [...pass.errors];
    if (pass.notHeld.count > 0) {
      const said = plural(pass.notHeld.count, {
        one: "One faction logo was not sent.",
        other: "# faction logos were not sent.",
      });
      notes.push([said, pass.notHeld.why].filter(Boolean).join(" "));
    }
    let iconsWritten = 0;
    if (icons && iconFacts) {
      try {
        const sent = await sendIconPictures(hubUrl, entry.shortname, icons, {
          ask: tools.ask,
          upload: tools.upload,
        });
        iconsWritten = sent.written;
        if (sent.notHeld.count > 0) {
          const said = plural(sent.notHeld.count, {
            one: "One map icon was not sent.",
            other: "# map icons were not sent.",
          });
          notes.push([said, sent.notHeld.why].filter(Boolean).join(" "));
        }
      } catch (e) {
        notes.push(t`Map icons were not sent. ${describeError(e)}`);
      }
    }
    if (refused.size > 0) {
      const names = [...refused].join(", ");
      notes.push(
        t`The hub refused these factions, so they have no logo: ${names}.`,
      );
    }
    if (pass.unshipped.length > 0) {
      const names = pass.unshipped.join(", ");
      notes.push(t`The game has no logo for these factions: ${names}.`);
    }
    return { written: pass.written, notes, icons: iconsWritten };
  } catch (e) {
    return {
      written: 0,
      notes: [t`Faction logos were not sent. ${describeError(e)}`],
      icons: 0,
    };
  }
}

/** What the build pic pass came to. */
interface BuildpicPass {
  /** Pictures the hub took. */
  written: number;
  /** The ones the hub was missing before this pass, in {@link picturesWanted}'s
   *  spelling, so they can be folded into the count of how much of the game is
   *  uncovered. */
  wanted: string[];
  /** Of those, the ones the hub holds after it. */
  held: string[];
  /** Why the ones that were sent and are not held did not go, when somebody
   *  said. */
  refused: string | null;
  /** The hour's allowance had no room for all of them. */
  cut: boolean;
}

/**
 * Send the build pics for a whole roster, before anything is drawn
 * (issue #1953).
 *
 * ## Why these go first
 *
 * A build pic is the icon the game already ships. Reading one out of the archive
 * is a mount and an encode, no GPU and no model, and it is 5 to 10 KB. A render
 * is seconds of drawing each and there are four of them a unit.
 *
 * Both are rationed the same way, out of one hourly allowance of writes a game, and that is
 * what decides the order. Eighty writes spent on build pics is eighty units that
 * now have a picture on the hub. The same eighty spent on renders is sixteen
 * units with five pictures each and three hundred and sixty three units still
 * blank. For somebody looking at a game's unit list, the first is most of a
 * catalog and the second is a rounding error.
 *
 * ## Why they are extracted before they are asked about
 *
 * A build pic's `source_hash` is over the archive member, and reading that out
 * is most of the work of extracting it, so unlike a render there is no way to
 * ask the hub about one without making it first. That is affordable here for the
 * same reason it is affordable in the lazy path: extracting costs this machine a
 * mount and some encodes and costs the shared allowance nothing.
 *
 * Asking before uploading is what makes a second run reach units the first one
 * did not, which is the same rule the roster survey follows and for the same
 * reason. Offering the first eighty every time would find the hub already had
 * them and write nothing for ever.
 */
async function sendBuildpics(
  target: PictureSweepTarget,
  game: GameItem,
  shortname: string,
  units: readonly BackfillUnit[],
  tools: PictureSweepTools,
): Promise<BuildpicPass> {
  const nothing: BuildpicPass = {
    written: 0,
    wanted: [],
    held: [],
    refused: null,
    cut: false,
  };

  const extracted = buildpicUploads(
    shortname,
    units,
    await tools.buildpics({
      enginePath: target.enginePath,
      dataDir: target.dataDir,
      gameArchive: game.primaryArchive.name,
      units: units.map((unit) => unit.name),
      assets: true,
    }),
  );
  if (extracted.length === 0) return nothing;

  const answers = await tools.ask(target.hubUrl, extracted.map(keyOf));
  const wanted = picturesWanted(extracted.map(keyOf), answers);
  if (wanted.length === 0) return nothing;

  // One write a picture here rather than a whole unit's worth, because that is
  // what this pass actually spends.
  const room = tools.writesLeft(shortname);
  if (room <= 0) return { ...nothing, wanted, cut: true };

  const missing = new Set(wanted);
  const sending = extracted
    .filter((asset) => missing.has(pictureId(asset)))
    .slice(0, room);
  const run = await tools.upload(target.hubUrl, sending, {
    startedBy: "user",
    opId: crypto.randomUUID(),
  });
  tools.record(shortname, run.written);

  return {
    written: run.written,
    wanted,
    held: sending.filter((_, at) => hubHolds(run.outcomes[at])).map(pictureId),
    refused: whyNotHeld(run),
    cut: sending.length < missing.size,
  };
}

/** The have check's question for one ready upload. */
function keyOf(asset: AssetUpload): AssetKey {
  switch (asset.keyed_on) {
    case "unit":
      return {
        keyed_on: "unit",
        game: asset.game,
        unit_name: asset.unit_name,
        variant: asset.variant,
        source_hash: asset.source_hash,
      };
    case "faction":
      return {
        keyed_on: "faction",
        game: asset.game,
        faction_key: asset.faction_key,
        variant: asset.variant,
        source_hash: asset.source_hash,
      };
    case "map":
      return {
        keyed_on: "map",
        map_name: asset.map_name,
        variant: asset.variant,
        source_hash: asset.source_hash,
      };
    case "icon":
      return {
        keyed_on: "icon",
        game: asset.game,
        icon_type: asset.icon_type,
        variant: asset.variant,
        source_hash: asset.source_hash,
      };
  }
}

/** Where the last sweep's finishing time is kept. */
export const LAST_SWEPT_KEY = "coilbox.hub.pictureSweptAt";

const sweptAt = createSweptAtTracker(LAST_SWEPT_KEY);

/** When a sweep last finished, or null for a machine that has never run one.
 *  See `createSweptAtTracker` in `../sweepFrame` for what this guards
 *  against. */
export const lastSweptAt = sweptAt.lastSweptAt;

/** Write down that a sweep has just finished. */
export const rememberSweptAt = sweptAt.rememberSweptAt;

/**
 * What to tell somebody a sweep did, in one sentence.
 *
 * The number that matters is how much of the library is still missing, because
 * that is the one that says whether pressing the button again is worth anything.
 */
export function pictureSweepSummary(report: PictureSweepReport): string {
  if (report.found === 0) return t`Coilbox found no games to draw.`;
  if (report.games.length === 0) {
    return t`Coilbox found no released games to draw. Only released games are sent, not the ones you are working on.`;
  }

  const written = report.games.reduce((sum, one) => sum + one.written, 0);
  const left = report.games.reduce(
    (sum, one) => sum + Math.max(0, one.wanted - one.covered),
    0,
  );
  const logos = report.games.reduce((sum, one) => sum + (one.logos ?? 0), 0);
  const icons = report.games.reduce((sum, one) => sum + (one.icons ?? 0), 0);
  const logoNote = `${
    logos === 0
      ? ""
      : ` ${plural(logos, {
          one: "Sent one faction logo.",
          other: "Sent # faction logos.",
        })}`
  }${
    icons === 0
      ? ""
      : ` ${plural(icons, {
          one: "Sent one map icon.",
          other: "Sent # map icons.",
        })}`
  }`;

  if (written === 0 && left === 0) {
    return `${t`The hub already has a picture of every unit in your games.`}${logoNote}`;
  }
  const sent = plural(written, {
    one: "Sent one picture.",
    other: "Sent # pictures.",
  });
  if (left === 0) {
    return `${sent}${logoNote} ${t`The hub now has every unit in your games.`}`;
  }
  const waiting = plural(left, {
    one: "# more unit is still waiting.",
    other: "# more units are still waiting.",
  });
  return `${sent}${logoNote} ${waiting} ${t`Press it again later to carry on.`}`;
}
