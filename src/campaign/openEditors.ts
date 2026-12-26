import { campaignSave } from "./bindings";
import { refreshCampaigns } from "./campaigns";
import { deleteDroppedMedia } from "./media";
import type { Campaign, CampaignMission, CastMember } from "./model";

/**
 * Where a change to a campaign goes when it was asked for some time ago.
 *
 * Importing a file takes as long as copying it. By the time it ends, the page
 * or the drawer it was started from may have closed, and the campaign may have
 * been edited since, in the same page or in another one. A whole document held
 * from the start would undo that and take the newer files off disk with it. So
 * an import hands over a change, and whoever has the campaign open now applies
 * it to the document as it is now (issue #6716).
 */
export interface CampaignChange {
  /** The change, made to the campaign as it is when the change arrives. */
  apply: (campaign: Campaign) => Campaign;
  /** The same change for a drawer that has the mission open (issue #7018). */
  mission?: MissionImport;
}

/** What an import puts into one mission, and the speakers it adds. */
export interface MissionImport {
  id: string;
  change: Partial<CampaignMission>;
  added: CastMember[];
}

type Editor = (change: CampaignChange) => Promise<void>;

const editors = new Map<string, Editor>();

/** Take the changes to one campaign, until the returned function is called. */
export function openEditor(id: string, editor: Editor): () => void {
  editors.set(id, editor);
  return () => {
    if (editors.get(id) === editor) editors.delete(id);
  };
}

/**
 * Change a campaign through the page that has it open, or on disk when none
 * does. `written` resolves once the caller's own writes have finished, so the
 * document read back holds them. A campaign deleted since stays deleted.
 */
export async function changeCampaign(
  id: string,
  change: CampaignChange,
  written: () => Promise<void> | undefined,
): Promise<void> {
  const editor = editors.get(id);
  if (editor) return editor(change);
  try {
    await written();
    const stored = (await refreshCampaigns()).find(
      (l) => l.source === "local" && l.campaign.id === id,
    )?.campaign;
    const reopened = editors.get(id);
    if (reopened) return reopened(change);
    if (!stored) return;
    const next = {
      ...change.apply(stored),
      updatedAt: new Date().toISOString(),
    };
    await campaignSave({ id, json: JSON.stringify(next) });
    await deleteDroppedMedia(id, stored, next);
    await refreshCampaigns();
  } catch (e) {
    // There is no page left to show this on. The file stays on disk.
    console.error("could not store a finished import", id, e);
  }
}
