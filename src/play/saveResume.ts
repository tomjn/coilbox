/**
 * What Resume does for a save, and what a save needs before it can (issue
 * #6380). Pure, so every rule is a plain unit test.
 *
 * The engine only loads a `.ssf` written by its own version, so a `.ssf` runs
 * on an installed engine that reported exactly the version in the file, and on
 * no other. A folder name is not a version: only a version an engine reported
 * counts, as for a replay in `useReplayTarget`.
 */

import { t } from "@lingui/core/macro";
import type { SaveFile } from "../content/bindings";
import {
  compareEngineVersions,
  isRealEngineVersion,
} from "../content/engineVersion";
import {
  type ContentRequirement,
  engineVersionRequirement,
  exactGameRequirement,
  exactMapRequirement,
} from "../content/resolveContent";
import type { PlayTarget } from "./config";
import { saveFacts } from "./saveFacts";

/** The engine to run and the content folder to run it in. */
export type SaveEngine = PlayTarget;

/** What these functions read of a save. */
export type ResumeSave = Pick<
  SaveFile,
  "format" | "engineVersion" | "gameType" | "mapName" | "sides" | "youTeam"
>;

/** One thing a save needs that is not installed. */
export type SaveNeed =
  /** `elsewhere`: an engine of that version is installed, but not in the
   *  folder the save is in. */
  | { kind: "engine"; version: string; elsewhere?: boolean }
  | { kind: "game"; name: string }
  | { kind: "map"; name: string };

export type SaveResume =
  /** Resume starts the save on this engine. */
  | { kind: "ready"; engine: SaveEngine }
  /** Still reading what is installed, or asking an engine for its version. */
  | { kind: "checking" }
  /** The player only watched this game. */
  | { kind: "watched" }
  /** No engine can run the save, and it names no version to download. */
  | { kind: "noEngine" }
  /**
   * Something is missing. `engine` is the engine to run once the rest is
   * installed, when the save's own folder already has it. `canDownload` is false
   * when the engine cannot be had.
   */
  | {
      kind: "needs";
      needs: SaveNeed[];
      engine?: SaveEngine;
      canDownload: boolean;
    };

/** What is installed, read from a unitsync scan. */
export interface InstalledNames {
  games: readonly string[];
  maps: readonly string[];
}

export interface SaveResumeReadings {
  save: ResumeSave;
  /** The content folder the save was found in. */
  folder: string;
  /** The engine version coilbox recorded the save under, if it has a record. */
  recordEngine?: string;
  /** Every installed engine, each with the content folder it runs in. */
  targets: readonly PlayTarget[];
  preferred: PlayTarget | null;
  /** Null while the scan has not answered. Games and maps are then not asked. */
  installed: InstalledNames | null;
  /** An engine that may be the one has not reported its version yet. */
  engineChecking: boolean;
  /** Whether the engine can be downloaded. Null while the catalogs are read. */
  engineDownload: boolean | null;
}

/** The version a `.ssf` names, when it names one. */
function savedVersion(save: ResumeSave): string | undefined {
  if (save.format !== "ssf") return undefined;
  const version = save.engineVersion?.trim();
  return version ? version : undefined;
}

/** The engine, game and map a save needs, as requirements. */
export function saveRequirements(needs: readonly SaveNeed[]) {
  return needs.map((need): ContentRequirement => {
    if (need.kind === "engine") return engineVersionRequirement(need.version);
    if (need.kind === "game") return exactGameRequirement(need.name);
    return exactMapRequirement(need.name);
  });
}

/** The requirement for the engine a `.ssf` was written by, or none. */
export function saveEngineRequirements(save: ResumeSave): ContentRequirement[] {
  const version = savedVersion(save);
  return version ? [engineVersionRequirement(version)] : [];
}

/**
 * The engines a save may resume on. A save resumes only on an engine in its own
 * content folder. This is the safe default until it is proven that an engine
 * resumes a save whose file sits in another content folder (#6375). Every
 * choice of engine goes through here, so lifting the limit is this one change.
 */
function candidates(
  targets: readonly PlayTarget[],
  folder: string,
): PlayTarget[] {
  return targets.filter((target) => target.dataDir === folder);
}

/** The engines that reported exactly this version. */
function reported(
  targets: readonly PlayTarget[],
  version: string,
): PlayTarget[] {
  return targets.filter(
    (target) =>
      isRealEngineVersion(target.syncVersion) &&
      compareEngineVersions(version, target.syncVersion as string) === 0,
  );
}

/**
 * The engine for a save that names no version to match: the preferred engine
 * when it is a candidate, and the newest candidate otherwise.
 */
function fallbackEngine(
  preferred: PlayTarget | null,
  own: readonly PlayTarget[],
): PlayTarget | null {
  if (preferred && own.some((x) => x.executable === preferred.executable)) {
    return preferred;
  }
  let newest: PlayTarget | null = null;
  for (const target of own) {
    if (
      !newest ||
      compareEngineVersions(target.engineVersion, newest.engineVersion) > 0
    ) {
      newest = target;
    }
  }
  return newest;
}

/**
 * What Resume does for a save, from what is installed.
 *
 * A `.ssf` with a version runs on an engine that reported that version, from
 * its own folder. A `.slsf` holds no version, so it runs on the engine coilbox
 * recorded when that engine is installed. Any other save runs on the preferred
 * engine, as before.
 */
export function decideResume(r: SaveResumeReadings): SaveResume {
  // A game the player only watched cannot be resumed, whatever is installed.
  if (saveFacts(r.save).kind === "watched") return { kind: "watched" };

  const own = candidates(r.targets, r.folder);
  const needs: SaveNeed[] = [];
  let engine: SaveEngine | null = null;
  const version = savedVersion(r.save);

  if (version) {
    const matching = reported(own, version);
    engine =
      matching.find((x) => x.executable === r.preferred?.executable) ??
      matching[0] ??
      null;
    if (!engine) {
      if (r.engineChecking) return { kind: "checking" };
      needs.push({
        kind: "engine",
        version,
        ...(reported(r.targets, version).length > 0 && { elsewhere: true }),
      });
    }
  } else {
    const recorded = r.recordEngine?.trim();
    const wanted =
      r.save.format === "slsf" && recorded ? reported(own, recorded) : [];
    engine = wanted[0] ?? fallbackEngine(r.preferred, own);
    if (!engine) return { kind: "noEngine" };
  }

  const { installed } = r;
  if (installed) {
    const game = r.save.gameType;
    if (game && !installed.games.includes(game)) {
      needs.push({ kind: "game", name: game });
    }
    const map = r.save.mapName;
    if (map && !installed.maps.includes(map)) {
      needs.push({ kind: "map", name: map });
    }
  }

  if (needs.length === 0 && engine) return { kind: "ready", engine };

  const engineNeed = needs.find((n) => n.kind === "engine");
  if (engineNeed && !engineNeed.elsewhere && r.engineDownload === null) {
    return { kind: "checking" };
  }
  return {
    kind: "needs",
    needs,
    ...(engine && { engine }),
    canDownload: !engineNeed || (!engineNeed.elsewhere && !!r.engineDownload),
  };
}

/** The line on the stage naming what is missing. */
export function needLine(resume: Extract<SaveResume, { kind: "needs" }>) {
  return resume.needs
    .map((need) => {
      if (need.kind === "game") {
        const name = need.name;
        return t`Needs the game ${name}.`;
      }
      if (need.kind === "map") {
        const name = need.name;
        return t`Needs the map ${name}.`;
      }
      const version = need.version;
      if (need.elsewhere) {
        return t`Saved with engine ${version}, which is installed in another content folder.`;
      }
      return resume.canDownload
        ? t`Saved with engine ${version}, which is not installed.`
        : t`Saved with engine ${version}, which is not installed and cannot be downloaded here.`;
    })
    .join(" ");
}

/** What a card says in place of its date when the save cannot be resumed. */
export function needsLabel(resume: SaveResume): string | undefined {
  if (resume.kind === "noEngine") return t`Needs an engine`;
  if (resume.kind !== "needs") return undefined;
  const kinds = new Set(resume.needs.map((n) => n.kind));
  if (kinds.size > 1) return t`Needs downloads`;
  if (kinds.has("engine")) return t`Needs an engine`;
  if (kinds.has("game")) return t`Needs the game`;
  return t`Needs the map`;
}

/** Whether Resume is off, so a card is greyed. */
export function cannotResume(resume: SaveResume): boolean {
  return resume.kind !== "ready" && resume.kind !== "checking";
}
