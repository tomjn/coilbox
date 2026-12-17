import type { LoadedCampaign } from "./campaigns";
import {
  type Campaign,
  campaignLineage,
  campaignVersion,
  type ProgressFile,
} from "./model";
import { campaignPlaythroughs } from "./progress";

/**
 * Which stored campaigns an imported file could replace, and how the file stands
 * to each. Plain functions over documents, so every way of losing work here can
 * be tested without a screen.
 */

/** Whether the player changed a copy after importing it. */
export type CopyEdits = "unchanged" | "changed" | "unknown";

/** How old the file's version is next to a copy's. */
export type FileAge = "newer" | "same" | "older" | "unknown";

/**
 * The stored campaigns a file can replace, most recently played first.
 *
 * Only a campaign on this computer that carries a lineage, which only an import
 * sets, and the file's own. The author's original has none, so importing their
 * own export over it offers nothing. A bundled campaign or a game's is never
 * offered, nor is a duplicate, which has no lineage either.
 */
export function replaceableCopies(
  stored: readonly LoadedCampaign[],
  file: Campaign,
  progress: ProgressFile,
): Campaign[] {
  const lineage = campaignLineage(file);
  const playedAt = (c: Campaign) =>
    Math.max(
      0,
      ...campaignPlaythroughs(progress, c.id).map(
        (p) => Date.parse(p.updatedAt) || 0,
      ),
    );
  return stored
    .filter(
      (l) =>
        l.source === "local" &&
        l.campaign.lineageId !== undefined &&
        l.campaign.lineageId === lineage,
    )
    .map((l) => l.campaign)
    .sort((a, b) => playedAt(b) - playedAt(a));
}

/**
 * Whether a copy was changed since it was imported. A copy with no record of its
 * import, from before it was kept or saved by an older coilbox, is not known.
 *
 * Unequal rather than later, so a computer clock that was put back does not hide
 * an edit.
 */
export function copyEdits(copy: Campaign): CopyEdits {
  if (!copy.imported) return "unknown";
  return copy.updatedAt === copy.imported.at ? "unchanged" : "changed";
}

/**
 * How the file's version stands to a copy's. A date that does not parse is not
 * known.
 *
 * A copy that records its import is compared at the version it came from, also
 * when the player has changed it since. Their edit says nothing about which
 * release the file is, and an author's later release would otherwise read as
 * older than a copy edited after it came out.
 *
 * A copy with no record of its import has only `updatedAt`, which is the day it
 * was imported or a later edit. The file is newer than that or not known: an
 * older file might still be newer than the import it came from.
 */
export function fileAge(copy: Campaign, file: Campaign): FileAge {
  const fileAt = Date.parse(campaignVersion(file));
  const copyAt = Date.parse(copy.imported?.version ?? copy.updatedAt);
  if (Number.isNaN(fileAt) || Number.isNaN(copyAt)) return "unknown";
  if (fileAt > copyAt) return "newer";
  if (!copy.imported) return "unknown";
  return fileAt === copyAt ? "same" : "older";
}
