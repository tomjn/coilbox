import { defineCommand } from "@picoframe/plugin-sdk";
import type { SkinContents } from "./readSkin";

/**
 * Typed bindings to the `coilbox-skins` plugin, apart from `skin_pages`, which
 * `src/profile/pages.ts` binds beside the profile's own pages.
 */

/** A zip unpacked into staging, waiting to be read and then committed. */
export interface StagedSkin {
  token: string;
  /** The text of `skin.json`. */
  json: string;
  /** Paths relative to the folder holding `skin.json`, with `/` separators. */
  files: string[];
  /** The text of each `.css` and `.md` file, keyed by its path in `files`. */
  texts: Record<string, string>;
  /** How many entries were left out: hidden files and unknown file types. */
  skipped: number;
}

/** Where an installed skin came from. */
export type SkinSource =
  | { type: "file" }
  | { type: "github"; repo: string; tag: string }
  /** A folder a person writing a skin picked, read where it is. */
  | { type: "folder"; path: string };

/** One installed skin, as `index.json` records it. */
export interface SkinEntry {
  /** A UUID, and the name of the skin's folder. */
  id: string;
  name: string;
  source: SkinSource;
  sha256: string;
  agreed: SkinContents & { atMs: number };
  autoUpdate: boolean;
  /** The skin this version is an update of, while that update is on trial. */
  replaces?: string;
  /** Tags whose trial ended without Keep, which auto-update leaves alone. */
  declined?: string[];
}

/** A folder a distribution put under `.coilbox/skins/`. */
export interface BundledFolder {
  /** The folder's name, which is the skin's id. */
  id: string;
  /** Why the folder cannot be a skin, when its name rules it out. */
  problem: string | null;
}

/** The installed skins, and the folders a distribution bundles. */
export const skinList = defineCommand<
  Record<string, never>,
  { items: SkinEntry[]; bundled: BundledFolder[] }
>("coilbox-skins", "skin_list");

/** Unpack the zip at `path` into staging. Replaces anything already waiting. */
export const skinStage = defineCommand<{ path: string }, StagedSkin>(
  "coilbox-skins",
  "skin_stage",
);

/**
 * Read the skin folder at `path` where it is, for the install drawer. Committing
 * its token records the folder as the skin's source and copies nothing.
 */
export const skinStageFolder = defineCommand<{ path: string }, StagedSkin>(
  "coilbox-skins",
  "skin_stage_folder",
);

/**
 * An empty folder to download a zip into, and the largest size a skin may be.
 * `skinStage` deletes a zip it reads from there.
 */
export const skinDownloadPrepare = defineCommand<
  Record<string, never>,
  { dir: string; maxBytes: number }
>("coilbox-skins", "skin_download_prepare");

/**
 * Install a staged skin, recording `agreed` as what the player agreed to and
 * `source` as where it came from. No `source` means a zip file.
 */
export const skinCommit = defineCommand<
  { token: string; agreed: SkinContents; source?: SkinSource },
  SkinEntry
>("coilbox-skins", "skin_commit");

/** Throw away a staged skin. */
export const skinDiscard = defineCommand<
  { token: string },
  Record<string, never>
>("coilbox-skins", "skin_discard");

/** Remove an installed skin. */
export const skinRemove = defineCommand<{ id: string }, Record<string, never>>(
  "coilbox-skins",
  "skin_remove",
);

/**
 * Install a staged skin as a new version of the skin `id`, under a new id.
 * `agreed` is null when it asks for nothing the player has not agreed to. With
 * `trial` the old version stays until {@link skinSettle}.
 */
export const skinUpdate = defineCommand<
  {
    token: string;
    id: string;
    agreed: SkinContents | null;
    source: SkinSource;
    trial: boolean;
  },
  SkinEntry
>("coilbox-skins", "skin_update");

/**
 * Finish each update that went on trial and is no longer on trial: the version
 * `kept` names stays and the other is deleted.
 */
export const skinSettle = defineCommand<
  { kept: string | null },
  Record<string, never>
>("coilbox-skins", "skin_settle");

/** Turn a skin's auto-update switch on or off. */
export const skinAutoUpdate = defineCommand<
  { id: string; on: boolean },
  SkinEntry
>("coilbox-skins", "skin_auto_update");

/** The files of an installed or bundled skin, as `readSkin` takes them. */
export const skinRead = defineCommand<
  { id: string },
  { json: string; files: string[]; texts: Record<string, string> }
>("coilbox-skins", "skin_read");

/**
 * Put a skin on trial, or end the trial with `null`. The id is held until
 * Coilbox quits and never saved. Reload the page to apply it.
 */
export const skinTrialSet = defineCommand<
  { id: string | null },
  Record<string, never>
>("coilbox-skins", "skin_trial_set");

/** The skin on trial, or `null` when none is. */
export const skinTrialGet = defineCommand<
  Record<string, never>,
  { id: string | null }
>("coilbox-skins", "skin_trial_get");
