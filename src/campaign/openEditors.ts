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

/** The page that has each campaign open. */
const editors = new Map<string, Editor>();
/** Waits for the writes of the last page that had each campaign open. */
const written = new Map<string, () => Promise<void> | undefined>();
/** The changes to each campaign that no page has open, one after another. */
const queues = new Map<string, Promise<void>>();

/**
 * Take the changes to one campaign, until the returned function is called.
 * `settled` resolves once the writes the page has asked for have finished.
 */
export function openEditor(
  id: string,
  editor: Editor,
  settled: () => Promise<void> | undefined,
): () => void {
  editors.set(id, editor);
  written.set(id, settled);
  return () => {
    if (editors.get(id) === editor) editors.delete(id);
  };
}

/**
 * Change a campaign through the page that has it open, or on disk when none
 * does. `base` is the campaign as the caller last had it, which says what file
 * the change brings when the campaign has been deleted since.
 */
export async function changeCampaign(
  id: string,
  change: CampaignChange,
  base: Campaign,
): Promise<void> {
  const editor = editors.get(id);
  if (editor) return editor(change);
  // Each change reads the document that the one before it wrote.
  const queue = (queues.get(id) ?? Promise.resolve())
    .then(() => changeOnDisk(id, change, base))
    .catch((e) => {
      // There is no page left to show this on. The files stay on disk.
      console.error("could not store a change to a closed campaign", id, e);
    });
  queues.set(id, queue);
  await queue;
  if (queues.get(id) === queue) queues.delete(id);
}

/** Change a campaign that no page has open, unless one opens meanwhile. */
async function changeOnDisk(
  id: string,
  change: CampaignChange,
  base: Campaign,
): Promise<void> {
  await written.get(id)?.();
  const stored = (await refreshCampaigns()).find(
    (l) => l.source === "local" && l.campaign.id === id,
  )?.campaign;
  const opened = editors.get(id);
  if (opened) return opened(change);
  if (!stored) {
    // Deleted since, so nothing will name the file this brings.
    await deleteDroppedMedia(id, change.apply(base), base);
    return;
  }
  const next = { ...change.apply(stored), updatedAt: new Date().toISOString() };
  await campaignSave({ id, json: JSON.stringify(next) });
  await refreshCampaigns();
  // A page that opened during the write may hold the document from before it.
  // It takes the change too, and deletes what that drops itself.
  const reopened = editors.get(id);
  if (reopened) return reopened(change);
  await deleteDroppedMedia(id, stored, next);
}
