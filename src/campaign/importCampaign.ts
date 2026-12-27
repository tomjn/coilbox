import { t } from "@lingui/core/macro";
import { describeError } from "@/i18n/uiError";
import { campaignDelete, campaignSave } from "./bindings";
import { deleteCampaign, saveCampaign } from "./campaignDocuments";
import { refreshCampaigns } from "./campaigns";
import { materializeCampaignImages, type UnstoredFile } from "./images";
import { type Campaign, type ProgressFile, UNIT_FILE } from "./model";
import { copyCampaignProgress } from "./playthroughs";
import { recordEarlierFinishes } from "./results";
import {
  dropUnavailableDialogueMedia,
  referencedClips,
  restoreCampaignScenarioMedia,
} from "./scenarioMedia";
import { asImported, type CampaignExportContents } from "./transfer";
import { removeUnitsGame } from "./units";

/**
 * Importing a campaign file, and replacing an earlier copy of it.
 *
 * An import that replaces nothing stores the file under a new id, as it always
 * has. Replacing keeps that new id and copies the old copy's progress to it,
 * because a unit from the unit builder is stored by its name under the
 * campaign's id. Importing under the old id would write over the old copy's
 * units before the new campaign was saved.
 *
 * The old copy is not changed until the new one is saved with its progress,
 * and is the last thing to go. Every step before that can fail and leave the
 * player what they had. Every step after it leaves a whole copy with the
 * progress, so a stop part way never loses anything.
 */

/** What replacing needs from the page, which holds the hooks. */
export interface ReplaceOptions {
  /** The stored copy to replace, as the player was shown it. */
  copy: Campaign;
  /** `update` from `useCampaignProgress`. It throws when progress is damaged. */
  update: (change: (file: ProgressFile) => ProgressFile) => Promise<void>;
  /** Whether a game is starting or running on the copy, or saving its result. */
  launching: () => boolean;
  /** The content root holding the copy's units game, if there is one. */
  dataDir: string | undefined;
  /** Link the old copy's replays to the new id. */
  moveReplays: (fromId: string, toId: string) => void;
}

export interface ImportResult {
  /** The id the file was stored under. */
  id: string;
  /** Why the old copy was kept after the new one was saved, when it was. */
  keptOld?: string;
}

/**
 * Store the file's pictures, clips and units under `id`, as an import has always
 * done, and return the campaign to save with the clips that landed.
 *
 * Clips are kept by the scenario's id, which both versions share, so they can
 * land on the old copy's. A write that fails leaves the earlier clip. A newer
 * file with a different clip under the same name replaces it, even if the import
 * fails later: a game's campaign can name clips `kesh.png`, and this is accepted.
 */
async function store(parsed: CampaignExportContents, id: string) {
  const unstored: UnstoredFile[] = [];
  const materialized = await materializeCampaignImages(
    parsed.campaign,
    id,
    (file) => unstored.push(file),
  );
  const landed = parsed.media
    ? await restoreCampaignScenarioMedia(parsed.media)
    : null;
  const withMedia = landed
    ? dropUnavailableDialogueMedia(materialized, landed)
    : materialized;
  return { campaign: asImported(withMedia, id), unstored, landed };
}

/** The units the file names and does not carry, which it cannot replace. */
function unitsMissingFromFile(parsed: CampaignExportContents): string[] {
  return (parsed.campaign.units ?? [])
    .filter((u) => u.files?.[UNIT_FILE]?.kind !== "data")
    .map((u) => u.name || u.unitName);
}

/**
 * Stop unless everything the file held is stored. Materializing drops a picture
 * or a unit it cannot write and says nothing, which is harmless for a new copy
 * and not for one that is about to replace the player's.
 *
 * It believes the writes that failed and not the folders: a write that fails
 * part way can leave a cut short file, which a folder listing counts as stored.
 */
function requireEverythingStored(
  parsed: CampaignExportContents,
  stored: Awaited<ReturnType<typeof store>>,
): void {
  const missing: string[] = [];
  if (stored.unstored.some((f) => f.kind === "media")) {
    missing.push(t`a picture or file`);
  }
  for (const file of stored.unstored) {
    if (file.kind !== "unit") continue;
    const unit = parsed.campaign.units?.find(
      (u) => u.unitName === file.unitName,
    );
    const name = unit?.name || file.unitName;
    missing.push(t`the unit ${name}`);
  }

  for (const [scenarioId, files] of referencedClips(parsed.campaign)) {
    const held = parsed.media?.[scenarioId];
    for (const file of files) {
      if (held?.[file] && !stored.landed?.get(scenarioId)?.has(file)) {
        missing.push(t`a dialogue clip`);
      }
    }
  }

  if (missing.length > 0) {
    const what = [...new Set(missing)].join(", ");
    throw new Error(
      t`Could not store everything in the file (${what}), so the copy you have was not replaced. Nothing has changed.`,
    );
  }
}

/**
 * Import `parsed` under a new id and save it. With `replace`, give it the old
 * copy's progress first and remove the old copy last.
 *
 * Throws, with the old copy untouched, when anything before the new copy is
 * saved fails. Once it is saved, a problem with removing the old copy comes back
 * as `keptOld` rather than a throw, because both copies exist and have the
 * progress, and the new one is what the player wants to open.
 */
export async function importCampaign(
  parsed: CampaignExportContents,
  replace?: ReplaceOptions,
): Promise<ImportResult> {
  const id = crypto.randomUUID();
  if (!replace) {
    const { campaign } = await store(parsed, id);
    await campaignSave({ id, json: JSON.stringify(campaign) });
    await refreshCampaigns();
    return { id };
  }

  const old = replace.copy;
  if (replace.launching()) {
    const title = old.title;
    throw new Error(
      t`A game is starting or running on ${title}. Wait for it to finish, then update.`,
    );
  }
  // Before anything is written: the file cannot give the unit back whatever
  // happens next, and the old copy may be the only one that has it.
  const absent = unitsMissingFromFile(parsed);
  if (absent.length > 0) {
    const names = absent.join(", ");
    throw new Error(
      t`The file is missing the unit ${names}, so the copy you have was not replaced. Nothing has changed.`,
    );
  }
  try {
    const stored = await store(parsed, id);
    requireEverythingStored(parsed, stored);
    // The finishes first, with the old copy: the new one may have a mission the
    // player never won, and their finish would not be recorded.
    await replace.update((file) =>
      copyCampaignProgress(recordEarlierFinishes(file, [old]), old.id, id),
    );
    await campaignSave({ id, json: JSON.stringify(stored.campaign) });
  } catch (e) {
    await campaignDelete({ id }).catch(() => {});
    throw e;
  }
  return { id, keptOld: await removeOld(old, id, replace) };
}

/**
 * Remove the old copy once the new one is saved with its progress. Answers why
 * it was kept, or undefined when it is gone.
 */
async function removeOld(
  old: Campaign,
  newId: string,
  replace: ReplaceOptions,
): Promise<string | undefined> {
  const title = old.title;
  // A change to the old copy that could not be written counts as one below.
  const saved = await saveCampaign(old.id);
  let stored: Awaited<ReturnType<typeof refreshCampaigns>>;
  try {
    stored = await refreshCampaigns();
  } catch (e) {
    const reason = describeError(e);
    return t`The new copy of ${title} is saved with your progress. The old copy was kept because the list of campaigns could not be read: ${reason}`;
  }

  // The last point where the old copy can be saved. A file that cannot be read
  // back is left out of the list, and the old copy would then be the only one.
  if (!stored.some((l) => l.source === "local" && l.campaign.id === newId)) {
    return t`The new copy of ${title} is saved with your progress. The old copy was kept because the new copy was not in the list of campaigns when it was read.`;
  }

  const now = stored.find(
    (l) => l.source === "local" && l.campaign.id === old.id,
  )?.campaign;
  if (!saved || (now && JSON.stringify(now) !== JSON.stringify(old))) {
    return t`The new copy of ${title} is saved with your progress. The old copy was kept because it changed while the file was being imported.`;
  }
  if (replace.launching()) {
    return t`The new copy of ${title} is saved with your progress. The old copy was kept because a game started while the file was being imported.`;
  }

  try {
    replace.moveReplays(old.id, newId);
    if (!now) return undefined;
    // Units game first, so a folder that cannot be removed leaves the campaign
    // to retry, as deleting one does.
    if (replace.dataDir) await removeUnitsGame(old.id, replace.dataDir);
    await deleteCampaign(old.id);
  } catch (e) {
    const reason = describeError(e);
    return t`The new copy of ${title} is saved with your progress. The old copy could not be removed (${reason}). You can delete it from the list.`;
  }
  await refreshCampaigns().catch(() => {});
  return undefined;
}
